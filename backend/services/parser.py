import logging
import os
import re
import time

import pandas as pd

from database.datasets_db import save_dataset
from database.neo4j import neo4j_connection
from services.periodo import describir_periodo, extraer_mes_anio_del_nombre


class ExcelParseError(Exception):
    """El archivo llegó al servidor pero no tiene la estructura esperada."""


_DATA_SHEET = re.compile(r"^CMF\s*(\d+)\s*$", re.IGNORECASE)
_SUBFILA = re.compile(
    r"^(<\s*\d+|\d+\s*(-{1,2}|a)\s*\d+|\d+\s*y\s*m[aá]s|\d+\s*y\s*\+|\d+\s*\+|\d+)$",
    re.IGNORECASE,
)
_TRIMESTRE = re.compile(r"^\d+\s*(er|do|ro|to|er\.?)\s*trimestre", re.IGNORECASE)
_CONTROL = {
    "CONCEPTOS", "CONCEPTO", "TOTAL GENERAL", "TOTAL", "CONS", "TERR", "DR:", "",
}


def _limpiar_texto(valor):
    if valor is None:
        return ""
    try:
        if pd.isna(valor):
            return ""
    except (TypeError, ValueError):
        pass
    texto = str(valor).strip()
    return "" if texto.lower() == "nan" else texto


def _numero(valor):
    """Convierte un valor de celda a float sin aceptar encabezados ni textos."""
    if isinstance(valor, bool):
        return None
    if isinstance(valor, (int, float)):
        return float(valor) if valor == valor else None
    texto = _limpiar_texto(valor).replace(",", ".")
    if not texto:
        return None
    try:
        return float(texto)
    except ValueError:
        return None


def _es_subfila(nombre):
    """Filas de desagregación (edades, trimestres) que no son conceptos propios."""
    texto = _limpiar_texto(nombre).upper()
    return bool(_SUBFILA.match(texto)) or bool(_TRIMESTRE.match(texto))


def _fila_encabezado(df, limite=60):
    for fila in range(min(len(df), limite)):
        if _limpiar_texto(df.iloc[fila, 0]).upper() == "CONCEPTOS":
            return fila
    return None


def _columnas_cmf(df, fila_header):
    """Mapea columna -> número de CMF usando los encabezados numéricos 1..31."""
    columnas = {}
    for col in range(1, df.shape[1]):
        valor = _numero(df.iloc[fila_header, col])
        if valor is None:
            continue
        numero = int(valor)
        if 1 <= numero <= 31 and numero not in columnas.values():
            columnas[col] = numero
    return columnas


def _policlinico(df):
    for fila in range(min(len(df), 40)):
        texto = _limpiar_texto(df.iloc[fila, 0])
        if texto.upper().startswith("POL."):
            return texto
    return "Policlínico no identificado"


def _totales_cabecera(df):
    """Lee las etiquetas TOTAL / CONS / TERR de la primera fila y su valor."""
    etiquetas = {}
    for col in range(df.shape[1]):
        texto = _limpiar_texto(df.iloc[0, col]).upper()
        if texto not in {"TOTAL", "CONS", "TERR"}:
            continue
        valor = None
        for salto in range(1, 8):
            if col + salto < df.shape[1]:
                valor = _numero(df.iloc[0, col + salto])
                if valor is not None:
                    break
        if valor is None:
            for salto in range(1, 8):
                if col - salto >= 0:
                    valor = _numero(df.iloc[0, col - salto])
                    if valor is not None:
                        break
        etiquetas[texto] = valor
    return etiquetas.get("TOTAL"), etiquetas.get("CONS"), etiquetas.get("TERR")


def _parsear_hoja_gbt(df, hoja):
    """Extrae el total del GBT y la distribución por CMF de una hoja CMF n."""
    cabecera = _fila_encabezado(df)
    if cabecera is None or cabecera == 0:
        return None

    columnas = _columnas_cmf(df, cabecera)
    if not columnas:
        return None

    fila_totales = cabecera - 1
    cmf_totales = {}
    for col, numero in columnas.items():
        valor = _numero(df.iloc[fila_totales, col])
        if valor is not None:
            cmf_totales[str(numero)] = valor

    total, cons, terr = _totales_cabecera(df)
    if total is None:
        total = sum(cmf_totales.values())
    if cons is None:
        cons = 0.0
    if terr is None:
        terr = 0.0

    return {
        "numero": int(_DATA_SHEET.match(hoja.strip()).group(1)),
        "hoja": hoja.strip(),
        "policlinico": _policlinico(df),
        "total": total,
        "cons": cons,
        "terr": terr,
        "cmf_totales": cmf_totales,
    }


def _parsear_consolidado(df):
    """Lee la hoja CONSOLIDADO: una fila por concepto con su total y por GBT."""
    cabecera = _fila_encabezado(df)
    if cabecera is None:
        return []

    columnas_gbt = {}
    columna_total = None
    for col in range(1, df.shape[1]):
        texto = _limpiar_texto(df.iloc[cabecera, col]).upper()
        if texto in {"TTL / GRAL", "TTL/GRAL", "TTL /GRAL", "TOTAL"}:
            columna_total = col
            continue
        valor = _numero(df.iloc[cabecera, col])
        if valor is not None and 1 <= int(valor) <= 11:
            columnas_gbt[col] = int(valor)

    conceptos = []
    for fila in range(cabecera + 1, len(df)):
        nombre = _limpiar_texto(df.iloc[fila, 0])
        if not nombre or nombre.upper() in _CONTROL:
            continue
        if nombre.upper().startswith("POL."):
            continue

        total = _numero(df.iloc[fila, columna_total]) if columna_total is not None else None
        valores_gbt = {}
        for col, gbt in columnas_gbt.items():
            valor = _numero(df.iloc[fila, col])
            if valor is not None:
                valores_gbt[str(gbt)] = valor
        if total is None:
            total = sum(valores_gbt.values())

        conceptos.append({
            "nombre": nombre,
            "total_general": total,
            "gbt_valores": valores_gbt,
            "fila": fila,
            "es_subfila": _es_subfila(nombre),
        })

    return conceptos


def _formatear_numero(valor):
    if valor is None:
        return "S/D"
    if abs(valor - round(valor)) < 0.001:
        return f"{int(round(valor)):,}".replace(",", ".")
    return f"{valor:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


_RESUMEN_CONSOLIDADO = re.compile(
    r"^(total|en consulta|faltan|meta|%|grafico|indicador|dr\.?\b)",
    re.IGNORECASE,
)


def _generar_contexto(doc):
    """Resumen compacto y fiel del dataset para el prompt del LLM."""
    periodo = doc.get("periodo", {})
    lineas = [
        "--- RESUMEN DE DATOS MÉDICOS ---",
        f"Archivo: {doc.get('filename', 'S/D')}",
        f"Periodo: {periodo.get('texto', 'S/D')}",
        f"Policlínico: {doc.get('policlinico', 'S/D')}",
        (
            "Total general: "
            f"{_formatear_numero(doc.get('total_general'))} actividades "
            f"(consultorio {_formatear_numero(doc.get('total_cons'))}, "
            f"terreno {_formatear_numero(doc.get('total_terr'))})"
        ),
        "GBT: " + ", ".join(
            f"GBT {g['numero']} = {_formatear_numero(g.get('total'))}"
            for g in doc.get("gbts", [])
        ),
        "",
        "Conceptos y totales del consolidado:",
    ]

    for concepto in doc.get("conceptos", []):
        nombre = (concepto.get("nombre") or "").strip()
        if concepto.get("es_subfila") or not nombre:
            continue
        if len(nombre) > 90 or _RESUMEN_CONSOLIDADO.match(nombre):
            continue
        lineas.append(
            f"- {nombre} (fila {concepto.get('fila')}): "
            f"{_formatear_numero(concepto.get('total_general'))}"
        )

    ranking = doc.get("ranking_cmf", [])[:15]
    if ranking:
        lineas.append("")
        lineas.append("CMF con más actividades:")
        for item in ranking:
            lineas.append(
                f"- GBT {item['gbt']} / CMF {item['cmf']}: {_formatear_numero(item['total'])}"
            )

    lineas.append("")
    lineas.append("--- FIN DEL CONTEXTO ---")
    return "\n".join(lineas)


def _insertar_en_neo4j(doc, sha256):
    """Intento best-effort: el chat ya no depende de Neo4j para responder."""
    if os.getenv("MEDITRUST_MONGOMOCK") == "1":
        logging.info("Mongomock activo: se omite la escritura en Neo4j.")
        return
    try:
        neo4j_connection.insert_dataset_v2(
            policlinico=doc["policlinico"],
            periodo=doc["periodo"]["texto"],
            gbts=doc["gbts"],
            conceptos=[
                c for c in doc["conceptos"] if not c.get("es_subfila")
            ],
            filename=doc["filename"],
            sha256=sha256,
        )
    except Exception as exc:  # Neo4j es opcional para el funcionamiento del chat
        logging.warning(
            "No se pudo escribir el grafo Neo4j (el dataset queda en MongoDB): %s",
            exc,
        )


def parse_and_insert_consolidado(file_path, documento_nombre=None, sha256=None, force=False):
    """Lee el libro completo, guarda el dataset estructurado y siembra Neo4j."""
    started_at = time.perf_counter()
    nombre = documento_nombre or os.path.basename(file_path)

    try:
        extension = os.path.splitext(file_path)[1].lower()
        engine = "xlrd" if extension == ".xls" else "openpyxl"
        libro = pd.ExcelFile(file_path, engine=engine)

        hojas_datos = [
            hoja for hoja in libro.sheet_names
            if _DATA_SHEET.match(str(hoja).strip())
        ]
        if not hojas_datos:
            raise ExcelParseError(
                "No se encontraron hojas 'CMF n'. Verifica que el archivo sea el registro esperado."
            )

        gbts = []
        for hoja in hojas_datos:
            gbt = _parsear_hoja_gbt(libro.parse(hoja, header=None), hoja)
            if gbt is not None:
                gbts.append(gbt)

        if not gbts:
            raise ExcelParseError(
                "Las hojas 'CMF n' no contienen la fila 'CONCEPTOS' ni los totales por CMF."
            )

        conceptos = []
        if "CONSOLIDADO" in [str(h).strip() for h in libro.sheet_names]:
            hoja_consolidado = next(
                h for h in libro.sheet_names if str(h).strip() == "CONSOLIDADO"
            )
            conceptos = _parsear_consolidado(libro.parse(hoja_consolidado, header=None))

        if not conceptos and not any(g["cmf_totales"] for g in gbts):
            raise ExcelParseError(
                "No se pudieron extraer conceptos ni totales del libro. Revisa su estructura."
            )

        mes, anio = extraer_mes_anio_del_nombre(nombre)
        periodo = {
            "mes": mes,
            "anio": anio,
            "texto": describir_periodo(mes, anio),
        }

        policlinico = next(
            (g["policlinico"] for g in gbts if g["policlinico"] != "Policlínico no identificado"),
            "Policlínico no identificado",
        )

        total_general = sum(g["total"] for g in gbts)
        total_cons = sum(g["cons"] for g in gbts)
        total_terr = sum(g["terr"] for g in gbts)

        ranking = sorted(
            (
                {"gbt": g["numero"], "cmf": int(numero), "total": valor}
                for g in gbts
                for numero, valor in g["cmf_totales"].items()
            ),
            key=lambda item: item["total"],
            reverse=True,
        )

        doc = {
            "schema_version": 2,
            "filename": nombre,
            "sha256": sha256,
            "periodo": periodo,
            "policlinico": policlinico,
            "total_general": total_general,
            "total_cons": total_cons,
            "total_terr": total_terr,
            "gbts": [
                {
                    "numero": g["numero"],
                    "hoja": g["hoja"],
                    "total": g["total"],
                    "cons": g["cons"],
                    "terr": g["terr"],
                    "cmf_totales": g["cmf_totales"],
                }
                for g in gbts
            ],
            "ranking_cmf": ranking,
            "conceptos": conceptos,
            "cmfs": [f"CMF {n}" for n in sorted(
                {int(num) for g in gbts for num in g["cmf_totales"]}
            )],
        }
        doc["contexto"] = _generar_contexto(doc)

        save_dataset(doc, sha256=sha256, replace=force)
        _insertar_en_neo4j(doc, sha256)

        logging.info(
            "Dataset v2 guardado | archivo=%s | periodo=%s | gbts=%d | conceptos=%d | total=%s | duracion=%.2fs",
            nombre,
            periodo["texto"],
            len(gbts),
            len(conceptos),
            _formatear_numero(total_general),
            time.perf_counter() - started_at,
        )
        return True

    except ExcelParseError:
        raise
    except Exception as exc:
        logging.exception("Error parseando el Excel %s: %s", nombre, exc)
        raise ExcelParseError(
            "No se pudo leer el Excel. Verifica que no esté dañado y que sea un archivo .xls o .xlsx válido."
        ) from exc
