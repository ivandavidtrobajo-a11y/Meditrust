"""Extracción y recuperación de texto de documentos PDF del chatbot.

Los PDFs se guardan con su texto dividido por páginas para poder citar la
página exacta cuando el modelo responde. La búsqueda es deliberadamente simple
(solapamiento de términos) para no depender de un motor vectorial externo.
"""

import re
import unicodedata
from datetime import datetime, timezone

from pypdf import PdfReader

MAX_PAGES = 150
MAX_PAGE_CHARS = 4000
MAX_SEARCH_DOCS = 25
MAX_CONTEXT_PAGES = 4
MAX_CONTEXT_CHARS = 7000

STOPWORDS = {
    "para", "porque", "como", "cual", "cuales", "cuando", "donde", "quien",
    "quienes", "este", "esta", "estos", "estas", "esto", "esos", "esas",
    "ese", "esa", "aquel", "aquella", "sobre", "entre", "desde", "hasta",
    "hacia", "segun", "durante", "mediante", "tambien", "puede", "pueden",
    "tiene", "tienen", "hace", "hacen", "sido", "esta", "estan", "ser",
    "son", "fue", "fueron", "del", "las", "los", "una", "uno", "unos",
    "unas", "con", "sin", "que", "por", "mas", "pero", "sus", "les",
}


class PdfExtractionError(Exception):
    """Error controlado al abrir o extraer texto de un PDF."""


def _clean_text(text):
    text = (text or "").replace("\x00", " ")
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line)


def _normalize(text):
    normalized = unicodedata.normalize("NFKD", (text or "").lower())
    normalized = "".join(char for char in normalized if not unicodedata.combining(char))
    return normalized


def _question_terms(question):
    terms = re.findall(r"[a-z0-9]{3,}", _normalize(question))
    unique_terms = []
    for term in terms:
        if term in STOPWORDS or term in unique_terms:
            continue
        unique_terms.append(term)
    return unique_terms


def extract_pdf_pages(file_path):
    """Devuelve una lista de páginas con texto limpio o lanza PdfExtractionError."""
    try:
        reader = PdfReader(str(file_path))
    except Exception as exc:
        raise PdfExtractionError(
            "No se pudo abrir el PDF. Verifica que el archivo no esté dañado."
        ) from exc

    if getattr(reader, "is_encrypted", False):
        try:
            unlocked = reader.decrypt("")
        except Exception:
            unlocked = 0
        if not unlocked:
            raise PdfExtractionError(
                "El PDF está protegido con contraseña y no se puede procesar."
            )

    pages = []
    for index, page in enumerate(reader.pages):
        if index >= MAX_PAGES:
            break
        try:
            raw_text = page.extract_text() or ""
        except Exception:
            raw_text = ""
        cleaned = _clean_text(raw_text)
        if cleaned:
            pages.append({"page": index + 1, "text": cleaned[:MAX_PAGE_CHARS]})

    if not pages:
        raise PdfExtractionError(
            "No se pudo extraer texto del PDF. Si es un documento escaneado, "
            "necesitas una versión con texto seleccionable."
        )
    return pages


def save_pdf_document(database, *, filename, sha256, path, pages, uploaded_by):
    now = datetime.now(timezone.utc)
    database.pdf_documents.update_one(
        {"sha256": sha256},
        {"$setOnInsert": {
            "sha256": sha256,
            "filename": filename,
            "path": path,
            "pages": pages,
            "page_count": len(pages),
            "char_count": sum(len(item["text"]) for item in pages),
            "uploaded_by": uploaded_by,
            "created_at": now,
        }},
        upsert=True,
    )
    return database.pdf_documents.find_one(
        {"sha256": sha256},
        {"_id": 1, "page_count": 1},
    )


def _excerpt(text, terms, size=1400):
    flat = re.sub(r"\s+", " ", text).strip()
    normalized = _normalize(flat)
    positions = [normalized.find(term) for term in terms]
    positions = [position for position in positions if position >= 0]
    start = max(0, (min(positions) if positions else 0) - size // 3)
    excerpt = flat[start:start + size]
    if start > 0:
        excerpt = f"...{excerpt}"
    if start + size < len(flat):
        excerpt = f"{excerpt}..."
    return excerpt


def build_pdf_context(database, question):
    """Construye un bloque de contexto con las páginas más relevantes."""
    terms = _question_terms(question)
    documents = list(
        database.pdf_documents.find(
            {},
            {"filename": 1, "pages": 1},
        ).sort("created_at", -1).limit(MAX_SEARCH_DOCS)
    )
    if not documents:
        return ""

    ranked = []
    if terms:
        for document in documents:
            filename = document.get("filename") or "Documento PDF"
            for page in document.get("pages") or []:
                text = page.get("text") or ""
                normalized = _normalize(text)
                score = sum(normalized.count(term) for term in terms)
                if score:
                    ranked.append((score, filename, page.get("page") or 0, text))

    if not ranked:
        # Preguntas genéricas ("resume el PDF") no comparten términos con el
        # texto: se ofrece la primera página del documento más reciente.
        generic_terms = {"pdf", "documento", "archivo", "resumen", "resume", "adjunto"}
        if not generic_terms.intersection(terms):
            return ""
        latest = documents[0]
        pages = latest.get("pages") or []
        if pages:
            ranked = [(0, latest.get("filename") or "Documento PDF", pages[0]["page"], pages[0]["text"])]

    if not ranked:
        return ""

    ranked.sort(key=lambda item: item[0], reverse=True)
    lines = ["--- FRAGMENTOS DE DOCUMENTOS PDF CARGADOS ---"]
    used_chars = 0
    for _score, filename, page, text in ranked[:MAX_CONTEXT_PAGES]:
        block = f"Documento: {filename} | Página {page}\n{_excerpt(text, terms)}"
        if used_chars + len(block) > MAX_CONTEXT_CHARS:
            break
        lines.append(block)
        used_chars += len(block)

    if len(lines) == 1:
        return ""

    lines.append(
        "Si la pregunta se puede responder con estos fragmentos, úsalos y cita "
        "el nombre del documento y la página."
    )
    lines.append("--- FIN DE DOCUMENTOS PDF ---")
    return "\n\n".join(lines)
