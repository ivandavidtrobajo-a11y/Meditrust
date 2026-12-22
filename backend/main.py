from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env")

from fastapi import FastAPI, File, Form, UploadFile, HTTPException, Depends, status
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import os
import logging
import uuid
import threading
import re
import unicodedata
import json
import hashlib
import math
import stat
import time
from urllib.parse import urlencode, urlparse

from services.parser import ExcelParseError, parse_and_insert_consolidado
from services.prompt import build_prompt
from services.llm_service import LLMService
from services.periodo import extraer_mes_anio_del_nombre
from services.analytics import construir_contexto_dataset, responder_pregunta
from database.datasets_db import save_dataset, get_latest_dataset, save_document_node, list_document_nodes, delete_document_node
from database.mongodb import get_db
from services.auth_service import (
    verify_password, create_access_token, decode_token,
    get_user_by_email, get_user_by_id, create_user, update_user,
    update_user_by_id, save_reset_token, get_reset_token,
    delete_reset_token, hash_password, normalize_email,
    revoke_access_token,
)
from services.email_service import send_reset_email

import secrets
import pandas as pd
from datetime import datetime, timezone
from io import BytesIO
from starlette.concurrency import run_in_threadpool
from gridfs import GridFSBucket
from pymongo.errors import DuplicateKeyError
from bson import ObjectId
from bson.errors import InvalidId
from PIL import Image, UnidentifiedImageError
from services.authorization import (
    require_role,
    require_admin,
    require_patient_access,
    require_active_user,
    require_active_patient_assignment,
    get_current_user,
    normalize_role,
    security as bearer_security,
)
from services.clinical_workflow import router as clinical_workflow_router
from services.capture_analysis import (
    TRANSIENT_ERROR_CODES as TRANSIENT_ANALYSIS_ERROR_CODES,
    _analysis_error_message,
    manager as capture_analysis_manager,
)
from services.incident_plugins import list_plugins
from services.incidents import (
    IncidentError,
    auto_resolve_upload_incidents,
    create_incident,
    get_incident,
    incident_contains_file,
    incident_summary,
    list_incident_notifications,
    list_incidents,
    mark_incident_notifications_read,
    perform_incident_action,
    update_incident_status,
)

app = FastAPI()
frontend_build = Path(__file__).resolve().parent.parent / "frontend" / "build"



cors_origins = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "https://memedicconsult-frontend.onrender.com",
]
cors_origins.extend(
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "").split(",")
    if origin.strip()
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(dict.fromkeys(cors_origins)),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)



UPLOAD_DIR = os.path.abspath(os.getenv("UPLOAD_DIR", os.path.join(os.getcwd(), "uploads")))
os.makedirs(UPLOAD_DIR, exist_ok=True)

TASKS = {}
TASKS_LOCK = threading.Lock()

llm_service = LLMService()

# Optional admin bootstrap. Never commit default credentials.
db = get_db()
try:
    db["chat_preferences"].create_index(
        [("user_id", 1), ("conversation_id", 1)],
        unique=True,
        name="unique_user_conversation_model",
    )
except Exception:
    logging.exception("No se pudo crear el índice de preferencias del chat")

bootstrap_email = os.getenv("BOOTSTRAP_ADMIN_EMAIL", "").strip()
bootstrap_password = os.getenv("BOOTSTRAP_ADMIN_PASSWORD", "")
if bootstrap_email and bootstrap_password and not db.users.find_one({"email": bootstrap_email}):
    create_user(
        os.getenv("BOOTSTRAP_ADMIN_NAME", "Administrador"),
        bootstrap_email,
        bootstrap_password,
        role="admin",
    )
    logging.info("Bootstrap administrator created from environment configuration.")


def _iso_utc(value):
    """Fecha ISO 8601 con zona horaria explícita.

    PyMongo devuelve las fechas de MongoDB como UTC sin zona; si se envían así
    al navegador, `new Date(...)` las interpreta como hora local y las muestra
    desplazadas. Se marca siempre UTC para que el cliente las convierta.
    """
    if not isinstance(value, datetime):
        return value
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


def _restaurar_dataset_local():
    """Recupera el último Excel en modo mongomock.

    La base de desarrollo vive en memoria, así que al reiniciar el backend se
    perdería el índice del archivo. Como el Excel original queda en UPLOAD_DIR,
    se vuelve a procesar automáticamente al arrancar.
    """
    if os.getenv("MEDITRUST_MONGOMOCK") != "1":
        return

    try:
        dataset = get_latest_dataset()
        if dataset and dataset.get("schema_version") == 2:
            return

        archivos = [
            Path(entry.path)
            for entry in os.scandir(UPLOAD_DIR)
            if entry.is_file() and entry.name.lower().endswith((".xls", ".xlsx"))
        ]
        if not archivos:
            logging.info(
                "Mongomock activo sin Excel en %s; sube un archivo para consultar.",
                UPLOAD_DIR,
            )
            return

        archivo = max(archivos, key=lambda ruta: ruta.stat().st_mtime)
        contenido = archivo.read_bytes()
        sha256 = hashlib.sha256(contenido).hexdigest()

        nombre = archivo.name
        prefijo, _, resto = nombre.partition("_")
        if re.fullmatch(r"[0-9a-f]{12}", prefijo) and resto:
            nombre = resto

        parse_and_insert_consolidado(str(archivo), nombre, sha256, force=True)
        save_document_node(nombre, str(archivo), contenido="", sha256=sha256)
        logging.info("Dataset restaurado al iniciar desde %s.", archivo.name)
    except Exception:
        logging.exception("No se pudo restaurar el dataset local al iniciar.")


def _reindexar_dataset_antiguo(dataset=None) -> bool:
    """Regenera con el parser v2 un dataset guardado con el esquema antiguo.

    Devuelve True si el dataset ya estaba actualizado o si se pudo reindexar.
    En despliegues con disco efímero el Excel puede haber desaparecido; en ese
    caso devuelve False y el chat pide volver a subirlo.
    """
    try:
        dataset = dataset or get_latest_dataset()
        if not dataset:
            return False
        if dataset.get("schema_version", 1) >= 2:
            return True

        sha256 = dataset.get("sha256")
        if not sha256:
            return False

        documentos = get_db().documents
        documento = documentos.find_one({"sha256": sha256})
        ruta = (documento or {}).get("ruta")

        if not ruta or not os.path.isfile(ruta):
            logging.warning(
                "Dataset antiguo sin archivo disponible (sha256=%s); hay que "
                "volver a subir el Excel para actualizarlo.",
                sha256,
            )
            return False

        parse_and_insert_consolidado(
            ruta,
            (documento or {}).get("nombre", os.path.basename(ruta)),
            sha256,
            force=True,
        )
        logging.info("Dataset antiguo reindexado con el parser v2 desde %s.", ruta)
        return True
    except Exception:
        logging.exception("No se pudo reindexar el dataset antiguo.")
        return False




@app.on_event("startup")
def start_capture_analysis_worker():
    try:
        database = get_db()
        indexes = [
            (database.capture_analysis_jobs, [("status", 1), ("next_attempt_at", 1), ("created_at", 1)]),
            (database.capture_analysis_jobs, [("patient_id", 1), ("gridfs_id", 1)]),
            (database.capture_analysis_runs, [("patient_id", 1), ("gridfs_id", 1), ("started_at", -1)]),
            (database.capture_analysis_reviews, [("patient_id", 1), ("gridfs_id", 1), ("reviewed_at", -1)]),
        ]
        for collection, keys in indexes:
            try:
                collection.create_index(keys)
            except Exception:
                logging.exception("No se pudo crear un índice de análisis de capturas.")

        for keys in [
            [("status", 1), ("created_at", -1)],
            [("plugin", 1), ("type", 1), ("status", 1)],
            [("user.id", 1), ("created_at", -1)],
            [("updated_at", -1)],
            [("context.client_upload_id", 1)],
            [("context.gridfs_id", 1)],
        ]:
            try:
                database.incidents.create_index(keys)
            except Exception:
                logging.exception("No se pudo crear un índice del centro de incidencias.")

        for keys in [
            [("read", 1), ("created_at", -1)],
            [("incident_id", 1), ("type", 1)],
        ]:
            try:
                database["incident_notifications"].create_index(keys)
            except Exception:
                logging.exception("No se pudo crear un índice de notificaciones de incidencias.")

        try:
            database["patient_capture_upload_batches"].create_index(
                [("patient_id", 1), ("client_upload_id", 1)],
                unique=True,
                name="unique_capture_upload_batch",
            )
            database["patient_capture_records"].create_index(
                [("patient_id", 1), ("client_upload_id", 1), ("file_index", 1)],
                unique=True,
                partialFilterExpression={
                    "client_upload_id": {"$exists": True},
                    "file_index": {"$exists": True},
                },
                name="unique_capture_batch_file",
            )
        except Exception:
            logging.exception("No se pudieron crear los índices de lotes de captura.")

        # Índices únicos dispersos: los documentos históricos sin SHA-256 no se ven afectados.
        for collection, field, index_name in [
            (database.documents, "sha256", "unique_document_content_sha256"),
            (database.datasets, "sha256", "unique_dataset_content_sha256"),
        ]:
            try:
                collection.create_index(
                    [(field, 1)],
                    unique=True,
                    sparse=True,
                    name=index_name,
                )
            except Exception:
                logging.exception("No se pudo crear el índice de deduplicación %s.", index_name)

        try:
            database.users.create_index(
                [("email", 1)],
                unique=True,
                name="unique_user_email",
            )
        except Exception:
            logging.exception("No se pudo crear el índice único de correo de usuarios.")

        # Tokens de recuperación y revocación: MongoDB elimina los expirados.
        for collection, field, index_name in [
            (database.password_resets, "expires_at", "ttl_password_reset_expires_at"),
            (database.token_revocations, "expires_at", "ttl_token_revocation_expires_at"),
        ]:
            try:
                collection.create_index(
                    [(field, 1)],
                    expireAfterSeconds=0,
                    name=index_name,
                )
            except Exception:
                logging.exception("No se pudo crear el índice TTL %s.", index_name)
    except Exception:
        logging.exception("MongoDB no está disponible al iniciar el trabajador; se reintentará desde el proceso.")
    _restaurar_dataset_local()
    _reindexar_dataset_antiguo()
    capture_analysis_manager.start()
    try:
        requeued = capture_analysis_manager.requeue_failed_transient()
        if requeued:
            logging.info(
                "Se reencolaron %s análisis fallidos por errores transitorios del proveedor.",
                requeued,
            )
    except Exception:
        logging.exception("No se pudieron reencolar los análisis fallidos por errores transitorios.")


class QuestionRequest(BaseModel):
    question: str
    model: str = None
    conversation_id: str


class ChatPreferenceRequest(BaseModel):
    conversation_id: str
    model: str


class DoctorCreateRequest(BaseModel):
    name: str
    email: str
    password: str


class AdminUserUpdateRequest(BaseModel):
    name: str
    email: str


class AdminUserStatusRequest(BaseModel):
    is_active: bool


class IncidentReportRequest(BaseModel):
    plugin: str
    type: str
    title: str = ""
    error: dict = Field(default_factory=dict)
    context: dict = Field(default_factory=dict)
    patient: dict = Field(default_factory=dict)
    source: str = "api"


class IncidentStatusRequest(BaseModel):
    status: str
    note: str = ""


class IncidentNotificationsReadRequest(BaseModel):
    ids: list[str] = Field(default_factory=list)


class CaptureReanalysisRequest(BaseModel):
    provider: str
    model: str


class CaptureReviewRequest(BaseModel):
    corrected_readings: dict
    note: str = ""


# ── Auth models ─────────────────────────────────────

class AuthAttributes(BaseModel):
    email: str = None
    password: str = None
    name: str = None
    password_confirmation: str = None
    newPassword: str = None
    confirmPassword: str = None
    redirect_url: str = None
    token: str = None


class AuthData(BaseModel):
    type: str
    id: str = None
    attributes: AuthAttributes


class AuthRequest(BaseModel):
    data: AuthData


# ── Helpers ──────────────────────────────────────────

def _user_to_json(user) -> dict:
    return {
        "data": {
            "id": str(user["_id"]),
            "type": "users",
            "attributes": {
                "name": user.get("name", ""),
                "email": user.get("email", ""),
                "role": normalize_role(user.get("role")),
                "profile_image": user.get("profile_image"),
                "createdAt": user.get("created_at"),
                "updateAt": user.get("updated_at"),
            },
            "links": {
                "self": f"/users/{user['_id']}"
            }
        }
    }


# ── Auth endpoints ───────────────────────────────────

EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def _validate_email(value) -> str:
    email = normalize_email(value or "")
    if not email or len(email) > 254 or not EMAIL_PATTERN.fullmatch(email):
        raise HTTPException(status_code=400, detail="Introduce un correo electrónico válido.")
    return email


def _validate_password(value, label: str = "La contraseña") -> str:
    if not isinstance(value, str) or len(value) < 8 or len(value) > 128:
        raise HTTPException(status_code=400, detail=f"{label} debe tener entre 8 y 128 caracteres.")
    return value


def _auth_response(user: dict) -> dict:
    access_token = create_access_token({
        "id": str(user["_id"]),
        "email": user["email"],
        "role": normalize_role(user.get("role")),
    })
    return {
        "token_type": "Bearer",
        "access_token": access_token,
        # El refresh_token histórico es equivalente al access_token; se conserva el contrato.
        "refresh_token": access_token,
        "user": {
            "id": str(user["_id"]),
            "name": user.get("name", ""),
            "email": user["email"],
            "role": normalize_role(user.get("role")),
        },
    }


@app.post("/login")
def login(request: AuthRequest):
    attrs = request.data.attributes
    email = normalize_email(attrs.email or "")
    password = attrs.password
    if not email or not isinstance(password, str) or not password:
        raise HTTPException(status_code=400, detail="Credenciales inválidas")
    user = get_user_by_email(email)
    if not user or not verify_password(password, user.get("password")):
        raise HTTPException(status_code=400, detail="Credenciales inválidas")
    if user.get("is_active", True) is False:
        raise HTTPException(status_code=403, detail="Esta cuenta está desactivada. Contacta con un administrador.")
    return _auth_response(user)


@app.post("/register")
def register(request: AuthRequest):
    attrs = request.data.attributes
    name = (attrs.name or "").strip()
    if len(name) < 2 or len(name) > 120:
        raise HTTPException(status_code=400, detail="El nombre debe tener entre 2 y 120 caracteres.")
    email = _validate_email(attrs.email)
    password = _validate_password(attrs.password)
    if attrs.password_confirmation is not None and attrs.password_confirmation != password:
        raise HTTPException(status_code=400, detail="Las contraseñas no coinciden.")
    existing = get_user_by_email(email)
    if existing:
        raise HTTPException(status_code=400, detail="El correo ya está registrado")

    try:
        user = create_user(name, email, password)
    except DuplicateKeyError:
        raise HTTPException(status_code=400, detail="El correo ya está registrado")
    return _auth_response(user)


def _admin_relationship_map(users) -> dict:
    """Agrupa los vínculos activos de cada cuenta con su contraparte clínica.

    Un médico puede tener varias pacientes y una paciente varios médicos, por lo
    que cada entrada del mapa es una lista (posiblemente vacía desde la vista).
    """
    db = get_db()
    user_ids = {str(user["_id"]) for user in users}
    if not user_ids:
        return {}

    assignments = list(db.doctor_patient_assignments.find({
        "$and": [
            {"$or": [
                {"doctor_id": {"$in": list(user_ids)}},
                {"patient_id": {"$in": list(user_ids)}},
            ]},
            {"$or": [
                {"status": "active"},
                {"status": {"$exists": False}, "active": True},
            ]},
        ],
    }))

    counterpart_ids = set()
    for assignment in assignments:
        for key in ("doctor_id", "patient_id"):
            value = assignment.get(key)
            if value:
                counterpart_ids.add(str(value))

    object_ids = []
    for value in counterpart_ids:
        try:
            object_ids.append(ObjectId(value))
        except (InvalidId, TypeError):
            continue

    profiles = {}
    if object_ids:
        for profile in db.users.find(
            {"_id": {"$in": object_ids}},
            {"name": 1, "email": 1, "role": 1},
        ):
            profiles[str(profile["_id"])] = profile

    relationships = {}
    for assignment in assignments:
        doctor_id = str(assignment.get("doctor_id") or "")
        patient_id = str(assignment.get("patient_id") or "")
        linked_at = assignment.get("created_at")
        for owner_id, counterpart_id in ((doctor_id, patient_id), (patient_id, doctor_id)):
            if owner_id not in user_ids or not counterpart_id:
                continue
            profile = profiles.get(counterpart_id)
            if profile is None:
                continue
            relationships.setdefault(owner_id, []).append({
                "id": counterpart_id,
                "name": profile.get("name", ""),
                "email": profile.get("email", ""),
                "role": normalize_role(profile.get("role")),
                "linked_at": _iso_utc(linked_at) if linked_at else None,
            })

    for items in relationships.values():
        items.sort(key=lambda item: (item.get("name") or item.get("email") or "").lower())
    return relationships


def _admin_user_payload(user: dict, relationships=None) -> dict:
    created_at = user.get("created_at")
    updated_at = user.get("updated_at")
    return {
        "id": str(user["_id"]),
        "name": user.get("name", ""),
        "email": user.get("email", ""),
        "role": normalize_role(user.get("role")),
        "is_active": user.get("is_active", True) is not False,
        "created_at": _iso_utc(created_at) if created_at else None,
        "updated_at": _iso_utc(updated_at) if updated_at else None,
        "relationships": list(relationships or []),
    }


def _audit_admin_user_action(actor: dict, action: str, target: dict, details: dict = None):
    try:
        get_db().audit_logs.insert_one({
            "actor_id": str(actor["_id"]),
            "action": action,
            "resource_type": "user",
            "resource_id": target["_id"],
            "details": details or {},
            "created_at": datetime.now(timezone.utc),
        })
    except Exception:
        logging.exception("No se pudo registrar la auditoría de la operación administrativa.")


@app.get("/admin/users")
def admin_list_users(current_user=Depends(get_current_user)):
    """Lista cuentas sin exponer hashes ni credenciales; solo administradores."""
    require_admin(current_user)
    users = list(get_db().users.find({}, {"password": 0}).sort("created_at", -1))
    relationship_map = _admin_relationship_map(users)
    return {
        "users": [
            _admin_user_payload(user, relationship_map.get(str(user["_id"])))
            for user in users
        ]
    }


@app.get("/admin/users/{user_id}")
def admin_get_user(user_id: str, current_user=Depends(get_current_user)):
    """Devuelve los detalles de una cuenta, sin exponer credenciales."""
    require_admin(current_user)
    try:
        object_id = ObjectId(user_id)
    except (InvalidId, TypeError):
        raise HTTPException(status_code=404, detail="Cuenta no encontrada.")
    user = get_db().users.find_one({"_id": object_id}, {"password": 0})
    if user is None:
        raise HTTPException(status_code=404, detail="Cuenta no encontrada.")
    relationships = _admin_relationship_map([user]).get(str(user["_id"]))
    return {"user": _admin_user_payload(user, relationships)}


@app.patch("/admin/users/{user_id}")
def admin_update_user(
    user_id: str,
    request: AdminUserUpdateRequest,
    current_user=Depends(get_current_user),
):
    """Actualiza únicamente nombre y correo; el rol queda fuera de esta operación."""
    require_admin(current_user)
    try:
        object_id = ObjectId(user_id)
    except (InvalidId, TypeError):
        raise HTTPException(status_code=404, detail="Cuenta no encontrada.")

    target = get_db().users.find_one({"_id": object_id})
    if target is None:
        raise HTTPException(status_code=404, detail="Cuenta no encontrada.")

    name = request.name.strip()
    email = request.email.strip().lower()
    if len(name) < 2 or len(name) > 120:
        raise HTTPException(status_code=400, detail="El nombre debe tener entre 2 y 120 caracteres.")
    if len(email) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        raise HTTPException(status_code=400, detail="Introduce un correo electrónico válido.")

    duplicate = get_db().users.find_one({"email": email, "_id": {"$ne": object_id}})
    if duplicate:
        raise HTTPException(status_code=409, detail="Ya existe otra cuenta con ese correo.")

    get_db().users.update_one(
        {"_id": object_id},
        {"$set": {"name": name, "email": email, "updated_at": datetime.now(timezone.utc)}},
    )
    updated = get_db().users.find_one({"_id": object_id}, {"password": 0})
    _audit_admin_user_action(
        current_user, "user.updated", target,
        {"previous_email": target.get("email", ""), "new_email": email, "name": name},
    )
    return {"message": "Cuenta actualizada correctamente.", "user": _admin_user_payload(
        updated, _admin_relationship_map([updated]).get(str(updated["_id"]))
    )}


@app.patch("/admin/users/{user_id}/status")
def admin_update_user_status(
    user_id: str,
    request: AdminUserStatusRequest,
    current_user=Depends(get_current_user),
):
    """Activa o desactiva una cuenta sin eliminar sus datos."""
    require_admin(current_user)
    try:
        object_id = ObjectId(user_id)
    except (InvalidId, TypeError):
        raise HTTPException(status_code=404, detail="Cuenta no encontrada.")

    database = get_db()
    target = database.users.find_one({"_id": object_id})
    if target is None:
        raise HTTPException(status_code=404, detail="Cuenta no encontrada.")

    if request.is_active is False:
        if object_id == current_user["_id"]:
            raise HTTPException(status_code=400, detail="No puedes desactivar tu propia cuenta.")
        if normalize_role(target.get("role")) == "admin":
            active_admins = database.users.count_documents({
                "role": "admin",
                "is_active": {"$ne": False},
            })
            if active_admins <= 1:
                raise HTTPException(status_code=409, detail="No puedes desactivar al último administrador activo.")

    current_status = target.get("is_active", True) is not False
    if current_status == request.is_active:
        return {"message": "El estado de la cuenta ya estaba actualizado.", "user": _admin_user_payload(
            target, _admin_relationship_map([target]).get(str(target["_id"]))
        )}

    database.users.update_one(
        {"_id": object_id},
        {"$set": {"is_active": request.is_active, "updated_at": datetime.now(timezone.utc)}},
    )
    updated = database.users.find_one({"_id": object_id}, {"password": 0})
    action = "user.reactivated" if request.is_active else "user.deactivated"
    _audit_admin_user_action(current_user, action, target, {
        "email": target.get("email", ""),
        "is_active": request.is_active,
    })
    message = "Cuenta reactivada correctamente." if request.is_active else "Cuenta desactivada correctamente."
    return {"message": message, "user": _admin_user_payload(
        updated, _admin_relationship_map([updated]).get(str(updated["_id"]))
    )}


@app.post("/admin/doctors", status_code=201)
def admin_create_doctor(request: DoctorCreateRequest, current_user=Depends(get_current_user)):
    """Crea una cuenta médica; el rol nunca se acepta desde el cliente."""
    require_admin(current_user)
    name = request.name.strip()
    email = request.email.strip().lower()
    password = request.password
    if len(name) < 2 or len(name) > 120:
        raise HTTPException(status_code=400, detail="El nombre debe tener entre 2 y 120 caracteres.")
    if len(email) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        raise HTTPException(status_code=400, detail="Introduce un correo electrónico válido.")
    if len(password) < 8 or len(password) > 128:
        raise HTTPException(status_code=400, detail="La contraseña inicial debe tener entre 8 y 128 caracteres.")
    if get_user_by_email(email):
        raise HTTPException(status_code=409, detail="Ya existe una cuenta con ese correo.")
    doctor = create_user(name, email, password, role="medico")
    try:
        get_db().audit_logs.insert_one({
            "actor_id": str(current_user["_id"]),
            "action": "user.doctor_created",
            "resource_type": "user",
            "resource_id": doctor["_id"],
            "details": {"email": email, "role": "medico"},
            "created_at": datetime.now(timezone.utc),
        })
    except Exception:
        logging.exception("No se pudo registrar la auditoría del alta médica.")
    return {
        "message": "Cuenta médica creada correctamente.",
        "user": {
            "id": doctor["_id"],
            "name": doctor.get("name", ""),
            "email": doctor["email"],
            "role": "medico",
        },
    }


# ── Centro de incidencias ───────────────────────────

@app.post("/incidents/report", status_code=201)
def report_incident(payload: IncidentReportRequest, current_user=Depends(get_current_user)):
    """Registra una incidencia desde un cliente autenticado.

    El usuario se toma del token, nunca del cuerpo, para que las referencias
    mostradas al administrador sean fiables.
    """
    try:
        patient_payload = payload.patient
        if normalize_role(current_user.get("role")) == "embarazada":
            # Una paciente solo puede asociar incidencias a su propia cuenta.
            patient_payload = {
                "id": str(current_user["_id"]),
                "name": current_user.get("name", ""),
            }
        incident = create_incident(
            payload.plugin,
            payload.type,
            current_user,
            title=payload.title,
            error=payload.error,
            context=payload.context,
            patient=patient_payload,
            source=payload.source,
        )
    except IncidentError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))
    return {"message": "Incidencia registrada.", "incident": incident}


@app.get("/admin/incidents/plugins")
def admin_incident_plugins(current_user=Depends(get_current_user)):
    require_admin(current_user)
    return {"plugins": list_plugins()}


@app.get("/admin/incidents/summary")
def admin_incident_summary(current_user=Depends(get_current_user)):
    require_admin(current_user)
    return incident_summary()


@app.get("/admin/incidents/notifications")
def admin_incident_notifications(
    limit: int = 30,
    unread_only: bool = False,
    current_user=Depends(get_current_user),
):
    require_admin(current_user)
    return list_incident_notifications(limit=limit, unread_only=unread_only)


@app.post("/admin/incidents/notifications/read")
def admin_mark_incident_notifications_read(
    payload: IncidentNotificationsReadRequest,
    current_user=Depends(get_current_user),
):
    require_admin(current_user)
    updated = mark_incident_notifications_read(payload.ids)
    return {"message": "Notificaciones actualizadas.", "updated": updated}


@app.get("/admin/incidents")
def admin_list_incidents(
    status: str = None,
    plugin: str = None,
    q: str = None,
    limit: int = 100,
    offset: int = 0,
    current_user=Depends(get_current_user),
):
    require_admin(current_user)
    try:
        return list_incidents(
            status=status,
            plugin=plugin,
            query=q,
            limit=limit,
            offset=offset,
        )
    except IncidentError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))


@app.patch("/admin/incidents/{incident_id}/status")
def admin_update_incident_status(
    incident_id: str,
    payload: IncidentStatusRequest,
    current_user=Depends(get_current_user),
):
    require_admin(current_user)
    try:
        incident = update_incident_status(
            incident_id,
            payload.status,
            current_user,
            payload.note,
        )
    except IncidentError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))
    return {"message": "Incidencia actualizada.", "incident": incident}


@app.post("/admin/incidents/{incident_id}/actions/{action}")
async def admin_incident_action(
    incident_id: str,
    action: str,
    note: str = Form(""),
    files: list[UploadFile] | None = File(default=None),
    current_user=Depends(get_current_user),
):
    """Ejecuta una acción declarada por el plugin de la incidencia."""
    require_admin(current_user)
    uploads = files or []
    if len(uploads) > 5:
        raise HTTPException(status_code=422, detail="Puedes recargar como máximo 5 imágenes por operación.")

    payload_files = []
    for upload in uploads:
        content = await upload.read(8 * 1024 * 1024 + 1)
        payload_files.append({
            "content": content,
            "filename": Path(upload.filename or "captura").name[:180],
        })

    try:
        result = perform_incident_action(
            incident_id,
            action,
            current_user,
            files=payload_files,
            note=note,
        )
    except IncidentError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))
    except Exception:
        logging.exception("Error ejecutando la acción %s de la incidencia %s", action, incident_id)
        raise HTTPException(status_code=500, detail="No se pudo ejecutar la acción de recuperación.")
    return result


@app.get("/admin/incidents/{incident_id}/files/{gridfs_id}")
def admin_incident_file(
    incident_id: str,
    gridfs_id: str,
    current_user=Depends(get_current_user),
):
    """Permite al administrador revisar una imagen vinculada a la incidencia."""
    require_admin(current_user)
    database = get_db()
    try:
        incident = get_incident(incident_id)
    except IncidentError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))

    patient_id = str((incident.get("patient") or {}).get("id", ""))
    # El archivo debe estar vinculado a ESTA incidencia, aunque pertenezca a la paciente.
    if not incident_contains_file(incident, gridfs_id):
        raise HTTPException(status_code=404, detail="Archivo no vinculado a esta incidencia.")
    try:
        object_id = ObjectId(gridfs_id)
    except (InvalidId, TypeError):
        raise HTTPException(status_code=404, detail="Archivo no encontrado.")

    record = database["patient_capture_records"].find_one({
        "patient_id": patient_id,
        "gridfs_id": str(object_id),
    })

    bucket = GridFSBucket(database, bucket_name="patient_capture_images")
    try:
        stream = bucket.open_download_stream(object_id)
    except Exception:
        logging.exception("No se pudo recuperar el archivo de la incidencia desde GridFS")
        raise HTTPException(status_code=404, detail="Archivo no encontrado.")

    filename = Path(
        (record or {}).get("original_filename")
        or (stream.metadata or {}).get("original_filename")
        or "captura"
    ).name
    safe_filename = filename.replace('"', "").replace("\\", "_").replace("\r", "").replace("\n", "")

    def iter_gridfs_chunks():
        try:
            while True:
                chunk = stream.read(64 * 1024)
                if not chunk:
                    break
                yield chunk
        finally:
            stream.close()

    return StreamingResponse(
        iter_gridfs_chunks(),
        media_type=(record or {}).get("content_type")
        or (stream.metadata or {}).get("content_type", "application/octet-stream"),
        headers={
            "Content-Disposition": f'inline; filename="{safe_filename}"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@app.post("/logout")
def logout(credentials=Depends(bearer_security)):
    if credentials is None or not credentials.credentials:
        return None
    payload = decode_token(credentials.credentials)
    if isinstance(payload, dict):
        try:
            revoke_access_token(payload)
        except Exception:
            logging.exception("No se pudo revocar el token al cerrar sesión.")
    return None


@app.get("/me")
def get_profile(current_user=Depends(get_current_user)):
    return _user_to_json(current_user)


@app.patch("/me")
def patch_profile(request: AuthRequest, current_user=Depends(get_current_user)):
    attrs = request.data.attributes
    updates = {}
    old_email = normalize_email(current_user.get("email", ""))

    if attrs.name is not None:
        name = attrs.name.strip()
        if name:
            if len(name) < 2 or len(name) > 120:
                raise HTTPException(status_code=400, detail="El nombre debe tener entre 2 y 120 caracteres.")
            updates["name"] = name

    if attrs.email is not None and attrs.email.strip():
        new_email = _validate_email(attrs.email)
        if new_email != old_email:
            duplicate = get_db().users.find_one({
                "email": new_email,
                "_id": {"$ne": current_user["_id"]},
            })
            if duplicate:
                raise HTTPException(status_code=409, detail="Ya existe otra cuenta con ese correo.")
            updates["email"] = new_email

    if attrs.newPassword:
        new_password = attrs.newPassword
        if not isinstance(new_password, str) or len(new_password) < 8 or len(new_password) > 128:
            raise HTTPException(
                status_code=400,
                detail="La nueva contraseña debe tener entre 8 y 128 caracteres.",
            )
        if new_password != attrs.confirmPassword:
            raise HTTPException(status_code=400, detail="Las contraseñas no coinciden.")
        updates["password"] = hash_password(new_password)
    elif attrs.confirmPassword and not attrs.newPassword:
        raise HTTPException(status_code=400, detail="Indica la nueva contraseña.")

    if updates:
        if not update_user_by_id(current_user["_id"], updates):
            raise HTTPException(status_code=404, detail="Cuenta no encontrada.")
        if "email" in updates or "password" in updates:
            try:
                delete_reset_token(old_email)
            except Exception:
                logging.exception("No se pudieron invalidar los tokens de recuperación anteriores.")

    updated_user = get_user_by_id(str(current_user["_id"]))
    if updated_user is None:
        raise HTTPException(status_code=404, detail="Cuenta no encontrada.")
    return _user_to_json(updated_user)


def _sanitize_reset_redirect(value) -> str:
    default_base = (os.getenv("APP_URL_CLIENT") or "http://localhost:3000").rstrip("/")
    default_url = f"{default_base}/auth/reset-password"
    candidate = (value or "").strip()
    if not candidate or "undefined" in candidate.lower():
        return default_url
    parsed = urlparse(candidate)
    if parsed.scheme in ("http", "https") and parsed.netloc:
        return candidate
    return default_url


@app.post("/password-forgot")
def password_forgot(request: AuthRequest):
    attrs = request.data.attributes
    email = (attrs.email or "").strip().lower()
    if not email or not EMAIL_PATTERN.fullmatch(email):
        raise HTTPException(status_code=400, detail="Introduce un correo electrónico válido.")
    user = get_user_by_email(email)
    if not user:
        return None

    token = secrets.token_hex(20)
    save_reset_token(email, token)

    redirect_url = _sanitize_reset_redirect(attrs.redirect_url)
    reset_link = f"{redirect_url}?{urlencode({'token': token, 'email': email})}"
    send_reset_email(email, reset_link)

    return None


@app.post("/password-reset")
def password_reset(request: AuthRequest):
    attrs = request.data.attributes
    email = (attrs.email or "").strip().lower()
    if not email or not attrs.token:
        raise HTTPException(status_code=400, detail="Token inválido o expirado")
    found = get_reset_token(email, attrs.token)
    if not found:
        raise HTTPException(status_code=400, detail="Token inválido o expirado")

    password = attrs.password
    if not isinstance(password, str) or len(password) < 8 or len(password) > 128:
        raise HTTPException(
            status_code=400,
            detail="La contraseña debe tener al menos 8 caracteres y como máximo 128",
        )
    if password != attrs.password_confirmation:
        raise HTTPException(
            status_code=400,
            detail="La contraseña debe tener al menos 8 caracteres y coincidir",
        )

    user = get_user_by_email(email)
    if not user:
        delete_reset_token(email)
        raise HTTPException(status_code=400, detail="Token inválido o expirado")

    update_user_by_id(user["_id"], {"password": hash_password(password)})
    delete_reset_token(email)
    return None


# ── Medical endpoints ────────────────────────────────

@app.get("/")
def root():
    index_file = frontend_build / "index.html"
    if index_file.is_file():
        return FileResponse(index_file)
    return {"status": "API funcionando"}




@app.get("/health")
def health_check():
    """Comprobación básica del proceso API; no sustituye una prueba de conexión a cada servicio."""
    return {"status": "ok", "service": "meditrust-api"}


@app.get("/version")
def version_check():
    """Permite comprobar desde fuera qué revisión sirve el despliegue actual."""
    commit = (
        os.getenv("RENDER_GIT_COMMIT")
        or os.getenv("GIT_COMMIT")
        or os.getenv("COMMIT_SHA")
        or "local"
    )
    try:
        dataset = get_latest_dataset()
        dataset_loaded = bool(dataset)
        dataset_schema = dataset.get("schema_version", 1) if dataset else None
    except Exception:
        dataset_loaded = False
        dataset_schema = None
    return {
        "service": "meditrust-api",
        "commit": commit[:12],
        "dataset_loaded": dataset_loaded,
        "dataset_schema": dataset_schema,
        "storage_backend": "mongodb",
    }


CAPTURE_UPLOAD_ID_PATTERN = re.compile(r"^[A-Za-z0-9._:-]{8,120}$")


def _capture_public_payload(record):
    uploaded_at = record.get("uploaded_at")
    return {
        "id": record.get("gridfs_id", ""),
        "patient_id": record.get("patient_id", ""),
        "filename": record.get("original_filename", ""),
        "content_type": record.get("content_type", ""),
        "size_bytes": int(record.get("size_bytes", 0) or 0),
        "analysis_status": record.get("analysis_status", "queued"),
        "uploaded_at": _iso_utc(uploaded_at),
    }


def _capture_batch_captures(database, patient_id, client_upload_id):
    records = database["patient_capture_records"].find(
        {"patient_id": patient_id, "client_upload_id": client_upload_id}
    ).sort("file_index", 1)
    return [_capture_public_payload(record) for record in records]


@app.post("/patient-captures/")
async def upload_patient_captures(
    patient_id: str = Form(...),
    patient_name: str = Form(""),
    notes: str = Form(""),
    client_upload_id: str = Form(""),
    files: list[UploadFile] = File(...),
    current_user=Depends(get_current_user),
):
    """Guarda imágenes en GridFS de forma idempotente por lote.

    `client_upload_id` identifica el lote creado por la bandeja de salida del
    dispositivo. Si la respuesta se pierde, el reintento devuelve las capturas
    ya guardadas y continúa solo con los archivos que falten.
    """
    patient_id = patient_id.strip()
    require_role(current_user, "embarazada")
    if patient_id != str(current_user["_id"]):
        raise HTTPException(status_code=403, detail="El identificador debe corresponder a tu propia cuenta.")
    patient_name = str(current_user.get("name", ""))[:120]
    notes = notes.strip()[:1000]

    client_upload_id = client_upload_id.strip()
    if not client_upload_id:
        client_upload_id = f"cap-{uuid.uuid4().hex}"
    elif not CAPTURE_UPLOAD_ID_PATTERN.match(client_upload_id):
        raise HTTPException(status_code=400, detail="El identificador del lote no es válido.")

    if not patient_id or len(patient_id) > 100:
        raise HTTPException(status_code=400, detail="El identificador del paciente es obligatorio y debe tener como máximo 100 caracteres.")
    if not files or len(files) > 5:
        raise HTTPException(status_code=400, detail="Selecciona entre 1 y 5 imágenes por envío.")

    database = get_db()
    require_active_patient_assignment(patient_id, database)
    batches = database["patient_capture_upload_batches"]
    records = database["patient_capture_records"]

    existing_batch = batches.find_one(
        {"patient_id": patient_id, "client_upload_id": client_upload_id}
    )
    existing_total = int(existing_batch.get("total_files") or 0) if existing_batch else 0
    if existing_batch and existing_total and existing_total != len(files):
        raise HTTPException(
            status_code=409,
            detail=(
                "El lote ya existe con un número distinto de imágenes. "
                "No cambies la selección mientras haya un envío pendiente."
            ),
        )
    max_bytes = 8 * 1024 * 1024
    allowed_formats = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}
    validated = []

    # Validar todos los archivos antes de persistir ninguno.
    for upload in files:
        content = await upload.read(max_bytes + 1)
        if not content:
            raise HTTPException(status_code=400, detail="Uno de los archivos está vacío.")
        if len(content) > max_bytes:
            raise HTTPException(status_code=413, detail="Cada imagen debe pesar como máximo 8 MB.")

        try:
            with Image.open(BytesIO(content)) as image:
                image_format = image.format
                image.verify()
        except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
            raise HTTPException(status_code=415, detail="Uno de los archivos no es una imagen válida.")

        if image_format not in allowed_formats:
            raise HTTPException(status_code=415, detail="Solo se aceptan imágenes JPEG, PNG o WEBP.")

        validated.append({
            "content": content,
            "filename": Path(upload.filename or "captura").name[:180],
            "content_type": allowed_formats[image_format],
            "size": len(content),
            "sha256": hashlib.sha256(content).hexdigest(),
        })

    if existing_batch and existing_batch.get("status") == "completed":
        captures = _capture_batch_captures(database, patient_id, client_upload_id)
        if len(captures) >= (existing_total or len(captures)):
            stored_hashes = [
                entry.get("sha256") if isinstance(entry, dict) else None
                for entry in (existing_batch.get("files") or [])
            ]
            if any(stored_hashes) and len(stored_hashes) == len(validated):
                differs = any(
                    expected and expected != item["sha256"]
                    for expected, item in zip(stored_hashes, validated)
                )
                if differs:
                    raise HTTPException(
                        status_code=409,
                        detail=(
                            "El lote ya existe con imágenes distintas. "
                            "Usa un identificador de envío nuevo para una selección nueva."
                        ),
                    )
            try:
                auto_resolve_upload_incidents(patient_id, client_upload_id, current_user)
            except Exception:
                logging.exception("No se pudieron cerrar las incidencias del lote ya sincronizado.")
            return {
                "message": f"{len(captures)} imagen(es) ya estaban guardadas correctamente.",
                "captures": captures,
                "client_upload_id": client_upload_id,
                "already_synced": True,
            }
        # El lote figuraba como completo, pero faltan registros: se repara.
        batches.update_one(
            {"_id": existing_batch["_id"]},
            {"$set": {"status": "processing", "updated_at": datetime.now(timezone.utc)}},
        )

    # Revalidar justo antes de persistir: la vinculación pudo desactivarse
    # mientras se validaban los archivos.
    require_active_patient_assignment(patient_id, database)
    bucket = GridFSBucket(database, bucket_name="patient_capture_images")
    uploaded_at = datetime.now(timezone.utc)
    user_id = str(current_user.get("_id", current_user.get("id", "")))

    if existing_batch:
        attempt_number = int(existing_batch.get("attempts") or 0) + 1
        batches.update_one(
            {"_id": existing_batch["_id"]},
            {
                "$set": {
                    "status": "processing",
                    "updated_at": uploaded_at,
                    "last_attempt_at": uploaded_at,
                    "patient_name": patient_name,
                    "notes": notes,
                },
                "$inc": {"attempts": 1},
            },
        )
        batch_id = existing_batch["_id"]
    else:
        attempt_number = 1
        batch = {
            "patient_id": patient_id,
            "client_upload_id": client_upload_id,
            "patient_name": patient_name,
            "notes": notes,
            "status": "processing",
            "total_files": len(validated),
            "completed_files": 0,
            "files": [],
            "attempts": 1,
            "last_error": None,
            "created_at": uploaded_at,
            "updated_at": uploaded_at,
            "last_attempt_at": uploaded_at,
        }
        try:
            result = batches.insert_one(batch)
            batch_id = result.inserted_id
        except DuplicateKeyError:
            # Otra pestaña o solicitud creó el lote en paralelo.
            existing_batch = batches.find_one(
                {"patient_id": patient_id, "client_upload_id": client_upload_id}
            )
            if not existing_batch:
                raise HTTPException(
                    status_code=500,
                    detail="No se pudo registrar el lote de imágenes. Inténtalo de nuevo.",
                )
            if int(existing_batch.get("total_files") or 0) != len(validated):
                raise HTTPException(
                    status_code=409,
                    detail="El lote ya existe con un número distinto de imágenes.",
                )
            attempt_number = int(existing_batch.get("attempts") or 0) + 1
            batches.update_one(
                {"_id": existing_batch["_id"]},
                {
                    "$set": {"status": "processing", "updated_at": uploaded_at},
                    "$inc": {"attempts": 1},
                },
            )
            batch_id = existing_batch["_id"]

    stored = []
    stored_by_index = {}
    newly_uploaded = 0

    try:
        for index, item in enumerate(validated):
            existing_record = records.find_one(
                {
                    "patient_id": patient_id,
                    "client_upload_id": client_upload_id,
                    "file_index": index,
                }
            )
            if existing_record:
                stored_by_index[index] = existing_record
                stored.append(_capture_public_payload(existing_record))
                continue

            storage_name = f"{uuid.uuid4().hex}_{item['filename']}"
            gridfs_id = bucket.upload_from_stream(
                storage_name,
                item["content"],
                metadata={
                    "patient_id": patient_id,
                    "client_upload_id": client_upload_id,
                    "file_index": index,
                    "original_filename": item["filename"],
                    "content_type": item["content_type"],
                    "uploaded_by": user_id,
                    "uploaded_at": uploaded_at,
                },
            )
            record = {
                "gridfs_id": str(gridfs_id),
                "patient_id": patient_id,
                "patient_name": patient_name,
                "original_filename": item["filename"],
                "content_type": item["content_type"],
                "size_bytes": item["size"],
                "notes": notes,
                "uploaded_by": user_id,
                "uploaded_at": uploaded_at,
                "client_upload_id": client_upload_id,
                "file_index": index,
                "upload_batch_id": str(batch_id),
                "sha256": item["sha256"],
            }
            try:
                records.insert_one(record)
            except DuplicateKeyError:
                # Otra solicitud ya guardó este índice. Se descarta la copia
                # recién subida y se reutiliza el registro existente.
                try:
                    bucket.delete(gridfs_id)
                except Exception:
                    logging.exception("No se pudo eliminar una copia duplicada de GridFS.")
                existing_record = records.find_one(
                    {
                        "patient_id": patient_id,
                        "client_upload_id": client_upload_id,
                        "file_index": index,
                    }
                )
                if not existing_record:
                    raise
                stored_by_index[index] = existing_record
                stored.append(_capture_public_payload(existing_record))
                continue

            newly_uploaded += 1
            stored_by_index[index] = record
            stored.append(_capture_public_payload(record))
            try:
                capture_analysis_manager.enqueue(
                    patient_id, str(gridfs_id), item["filename"], actor_id=user_id
                )
            except Exception:
                # La imagen ya está a salvo. El análisis se puede reencolar
                # después sin volver a pedir el archivo a la paciente.
                logging.exception("No se pudo encolar el análisis de una captura.")
    except Exception as exc:
        logging.exception("Error guardando capturas de paciente")
        pending_count = max(0, len(validated) - len(stored_by_index))
        stored_files = []
        files_state = []
        for index, item in enumerate(validated):
            record = stored_by_index.get(index)
            files_state.append({
                "file_index": index,
                "filename": item["filename"],
                "size_bytes": item["size"],
                "content_type": item["content_type"],
                "sha256": item["sha256"],
                "status": "stored" if record else "pending",
                "gridfs_id": record.get("gridfs_id") if record else None,
            })
            if record:
                record_uploaded_at = record.get("uploaded_at")
                stored_files.append({
                    "gridfs_id": record.get("gridfs_id", ""),
                    "filename": record.get("original_filename", item["filename"]),
                    "content_type": record.get("content_type", item["content_type"]),
                    "size_bytes": record.get("size_bytes", item["size"]),
                    "uploaded_at": (
                        _iso_utc(record_uploaded_at)
                        if isinstance(record_uploaded_at, datetime)
                        else record_uploaded_at
                    ),
                })

        try:
            batches.update_one(
                {"_id": batch_id},
                {
                    "$set": {
                        "status": "failed",
                        "updated_at": datetime.now(timezone.utc),
                        "completed_files": len(stored_by_index),
                        "files": files_state,
                        "last_error": f"{type(exc).__name__}: {exc}"[:1500],
                    }
                },
            )
        except Exception:
            logging.exception("No se pudo actualizar el estado del lote de captura.")

        try:
            create_incident(
                "patient_capture",
                "upload_failed",
                current_user,
                error={
                    "message": (
                        "No se pudieron guardar todas las imágenes en el servidor. "
                        "La aplicación de la paciente las reintentará automáticamente."
                    ),
                    "detail": f"{type(exc).__name__}: {exc}",
                    "status": 500,
                },
                context={
                    "phase": "server_storage",
                    "client_upload_id": client_upload_id,
                    "auto_retry": True,
                    "attempts": attempt_number,
                    "notes": notes,
                    "files": [
                        {
                            "name": item["filename"],
                            "size": item["size"],
                            "content_type": item["content_type"],
                        }
                        for item in validated
                    ],
                    "stored_files": stored_files,
                    "stored_count": len(stored_by_index),
                    "pending_count": pending_count,
                    "total_count": len(validated),
                },
                patient={"id": patient_id, "name": patient_name},
                source="backend-patient-capture",
            )
        except Exception:
            logging.exception("No se pudo registrar la incidencia de la subida fallida.")
        raise HTTPException(
            status_code=500,
            detail=(
                "No se pudieron guardar todas las imágenes. "
                "Quedaron en tu dispositivo y se reintentará el envío automáticamente."
            ),
        )

    files_state = []
    for index, item in enumerate(validated):
        record = stored_by_index.get(index)
        files_state.append({
            "file_index": index,
            "filename": item["filename"],
            "size_bytes": item["size"],
            "content_type": item["content_type"],
            "sha256": item["sha256"],
            "status": "stored" if record else "pending",
            "gridfs_id": record.get("gridfs_id") if record else None,
        })

    try:
        batches.update_one(
            {"_id": batch_id},
            {
                "$set": {
                    "status": "completed",
                    "updated_at": datetime.now(timezone.utc),
                    "completed_at": datetime.now(timezone.utc),
                    "completed_files": len(stored_by_index),
                    "total_files": len(validated),
                    "files": files_state,
                    "last_error": None,
                }
            },
        )
    except Exception:
        logging.exception("No se pudo marcar el lote de captura como completado.")

    try:
        auto_resolve_upload_incidents(patient_id, client_upload_id, current_user)
    except Exception:
        logging.exception("No se pudieron cerrar las incidencias del lote sincronizado.")

    return {
        "message": f"{len(stored)} imagen(es) guardada(s) correctamente.",
        "captures": stored,
        "client_upload_id": client_upload_id,
        "newly_uploaded": newly_uploaded,
    }


@app.get("/patient-captures/{patient_id}")
def list_patient_captures(patient_id: str, current_user=Depends(get_current_user)):
    """Lista capturas propias o de un paciente con asignación médica activa."""
    database = get_db()
    require_patient_access(current_user, patient_id, database)
    records = database["patient_capture_records"]
    captures = list(
        records.find(
            {"patient_id": patient_id},
            {"_id": 0, "gridfs_id": 1, "patient_id": 1, "patient_name": 1,
             "original_filename": 1, "content_type": 1, "size_bytes": 1,
             "notes": 1, "uploaded_at": 1, "analysis_status": 1,
             "analysis_updated_at": 1, "latest_run_id": 1},
        ).sort("uploaded_at", -1).limit(100)
    )
    for item in captures:
        if item.get("uploaded_at"):
            item["uploaded_at"] = _iso_utc(item["uploaded_at"])
        if item.get("analysis_updated_at"):
            item["analysis_updated_at"] = _iso_utc(item["analysis_updated_at"])
        latest = database["capture_analysis_runs"].find_one(
            {"patient_id": patient_id, "gridfs_id": item["gridfs_id"]},
            {"raw_response": 0, "model_content": 0},
            sort=[("started_at", -1)],
        )
        if latest:
            classification = latest.get("classification", latest.get("status"))
            item["analysis"] = {
                "status": classification,
                "classification": classification,
                "readings": latest.get("readings", {}),
                "review_reasons": latest.get("review_reasons", []),
                "image_quality": latest.get("image_quality"),
                "started_at": _iso_utc(latest.get("started_at")) if latest.get("started_at") else None,
            }
            error_code = latest.get("error_code")
            if error_code or classification == "provider_error":
                error_code = error_code or "analysis_error"
                item["analysis"]["error_code"] = error_code
                item["analysis"]["error_message"] = _analysis_error_message(error_code)
            latest_review = database["capture_analysis_reviews"].find_one(
                {"patient_id": patient_id, "gridfs_id": item["gridfs_id"]},
                sort=[("reviewed_at", -1)],
            )
            if latest_review:
                item["analysis"]["readings"] = latest_review.get("corrected_readings", item["analysis"]["readings"])
                item["analysis"]["reviewed"] = True
                item["analysis"]["status"] = "reviewed"
                reviewed_at = latest_review.get("reviewed_at")
                if reviewed_at:
                    item["analysis"]["reviewed_at"] = (
                        _iso_utc(reviewed_at)
                    )
        else:
            item["analysis"] = None
        if item.get("analysis") is not None:
            item["analysis"]["can_retry"] = bool(
                item.get("analysis_status") == "analysis_failed"
                and item["analysis"].get("error_code") in TRANSIENT_ANALYSIS_ERROR_CODES
            )
            if item.get("analysis_status") == "retrying":
                pending_job = database["capture_analysis_jobs"].find_one(
                    {"patient_id": patient_id, "gridfs_id": item["gridfs_id"],
                     "status": {"$in": ["queued", "retry", "processing"]}},
                    {"next_attempt_at": 1, "status": 1},
                    sort=[("created_at", -1)],
                )
                next_attempt = (pending_job or {}).get("next_attempt_at")
                if isinstance(next_attempt, datetime):
                    item["analysis"]["next_retry_at"] = _iso_utc(next_attempt)
    return {"patient_id": patient_id, "captures": captures}


@app.post("/patient-captures/{patient_id}/{gridfs_id}/reanalyze", status_code=202)
def patient_reanalyze_capture(
    patient_id: str,
    gridfs_id: str,
    current_user=Depends(get_current_user),
):
    """Reintenta el análisis de una captura que falló por un error transitorio.

    La paciente puede recuperar sus propias capturas sin esperar al médico o
    al administrador; también lo puede usar un médico con asignación activa.
    """
    database = get_db()
    require_patient_access(current_user, patient_id, database)
    record = database.patient_capture_records.find_one(
        {"patient_id": patient_id, "gridfs_id": gridfs_id}
    )
    if record is None:
        raise HTTPException(status_code=404, detail="Captura no encontrada.")
    active = database.capture_analysis_jobs.find_one({
        "patient_id": patient_id,
        "gridfs_id": gridfs_id,
        "status": {"$in": ["queued", "retry", "processing"]},
    })
    if active:
        raise HTTPException(status_code=409, detail="El análisis de esta captura ya está en curso.")
    latest_run = database.capture_analysis_runs.find_one(
        {"patient_id": patient_id, "gridfs_id": gridfs_id},
        {"error_code": 1, "status": 1},
        sort=[("started_at", -1)],
    )
    if latest_run is not None and latest_run.get("error_code") not in TRANSIENT_ANALYSIS_ERROR_CODES:
        raise HTTPException(
            status_code=400,
            detail=(
                "Esta captura no se puede reintentar automáticamente porque la "
                "imagen no se pudo leer; vuelve a subir una captura más nítida."
            ),
        )
    try:
        job_id = capture_analysis_manager.enqueue(
            patient_id,
            gridfs_id,
            record.get("original_filename") or "reanálisis",
            actor_id=str(current_user["_id"]),
            job_type="manual_reanalysis",
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail="No se pudo encolar el análisis: " + str(exc))
    return {"job_id": job_id, "status": "queued"}




def _capture_model_catalog():
    configured = os.getenv("CAPTURE_MODELS_JSON", "").strip()
    if configured:
        try:
            values = json.loads(configured)
            return [item for item in values if isinstance(item, dict)
                    and item.get("provider") in {"openrouter", "gemini", "huggingface"}
                    and item.get("id")]
        except ValueError:
            logging.exception("CAPTURE_MODELS_JSON no es válido.")
    models = []
    if os.getenv("OPENROUTER_API_KEY"):
        models.append({"id": os.getenv("OPENROUTER_DEFAULT_MODEL", "openrouter/free"),
                       "name": "OpenRouter (predeterminado)", "provider": "openrouter"})
    if os.getenv("GEMINI_API_KEY"):
        models.append({"id": os.getenv("GEMINI_DEFAULT_MODEL", "gemini-3.5-flash"),
                       "name": "Gemini", "provider": "gemini"})
    if os.getenv("HF_API_TOKEN"):
        models.append({"id": os.getenv("HF_DEFAULT_MODEL", "Qwen/Qwen2.5-VL-7B-Instruct"),
                       "name": "Hugging Face", "provider": "huggingface"})
    return models


@app.get("/doctor/capture-models")
def doctor_capture_models(current_user=Depends(get_current_user)):
    require_role(current_user, "medico")
    return {"models": _capture_model_catalog()}


@app.post("/doctor/patient-captures/{patient_id}/{gridfs_id}/reanalyze", status_code=202)
def doctor_reanalyze_capture(patient_id: str, gridfs_id: str, request: CaptureReanalysisRequest,
                             current_user=Depends(get_current_user)):
    require_role(current_user, "medico")
    database = get_db()
    require_patient_access(current_user, patient_id, database)
    allowed = _capture_model_catalog()
    if not any(item.get("provider") == request.provider and item.get("id") == request.model for item in allowed):
        raise HTTPException(status_code=400, detail="El modelo no está configurado o permitido.")
    if database.patient_capture_records.find_one({"patient_id": patient_id, "gridfs_id": gridfs_id}) is None:
        raise HTTPException(status_code=404, detail="Captura no encontrada.")
    try:
        job_id = capture_analysis_manager.enqueue(
            patient_id, gridfs_id, "reanálisis", provider=request.provider,
            model=request.model, actor_id=str(current_user["_id"]), job_type="manual")
    except Exception as exc:
        raise HTTPException(status_code=404, detail="No se pudo crear el análisis: " + str(exc))
    return {"job_id": job_id, "status": "queued"}


@app.get("/patient-captures/{patient_id}/analysis-history")
def patient_capture_analysis_history(patient_id: str, gridfs_id: str = None,
                                      current_user=Depends(get_current_user)):
    database = get_db()
    require_patient_access(current_user, patient_id, database)
    include_raw = normalize_role(current_user.get("role")) == "medico"
    return {
        "runs": capture_analysis_manager.history(patient_id, gridfs_id, include_raw=include_raw),
        "reviews": capture_analysis_manager.reviews(patient_id, gridfs_id),
    }


_CORRECTED_READING_LIMITS = {
    "systolic_bp": (40.0, 300.0),
    "diastolic_bp": (20.0, 200.0),
    "heart_rate": (20.0, 300.0),
    "spo2": (50.0, 100.0),
}


def _validate_corrected_readings(value) -> dict:
    if not isinstance(value, dict):
        raise HTTPException(status_code=400, detail="Las mediciones corregidas deben ser un objeto.")
    allowed = set(_CORRECTED_READING_LIMITS) | {"measurement_time", "units"}
    unknown = sorted(str(key) for key in value if key not in allowed)
    if unknown:
        raise HTTPException(
            status_code=400,
            detail="Campos de medición no permitidos: " + ", ".join(unknown),
        )
    if not any(key in value for key in allowed):
        raise HTTPException(status_code=400, detail="Debes indicar al menos una medición corregida.")

    cleaned = {}
    for key, (low, high) in _CORRECTED_READING_LIMITS.items():
        if key not in value:
            continue
        raw = value.get(key)
        if raw is None:
            cleaned[key] = None
            continue
        if isinstance(raw, bool) or not isinstance(raw, (int, float)):
            raise HTTPException(status_code=400, detail=f"El campo {key} debe ser numérico o null.")
        number = float(raw)
        if not math.isfinite(number) or number < low or number > high:
            raise HTTPException(
                status_code=400,
                detail=f"El campo {key} debe estar entre {int(low)} y {int(high)}.",
            )
        cleaned[key] = raw

    if "measurement_time" in value:
        measurement_time = value.get("measurement_time")
        if measurement_time is not None:
            if not isinstance(measurement_time, str) or len(measurement_time) > 64:
                raise HTTPException(
                    status_code=400,
                    detail="measurement_time debe ser una fecha/hora ISO como texto o null.",
                )
        cleaned["measurement_time"] = measurement_time

    if "units" in value:
        units = value.get("units")
        if units is not None:
            if not isinstance(units, dict) or len(units) > 12:
                raise HTTPException(status_code=400, detail="units debe ser un objeto pequeño de unidades.")
            clean_units = {}
            for unit_key, unit_value in units.items():
                if (
                    not isinstance(unit_key, str)
                    or len(unit_key) > 32
                    or not isinstance(unit_value, str)
                    or len(unit_value) > 24
                ):
                    raise HTTPException(status_code=400, detail="units contiene valores no válidos.")
                clean_units[unit_key] = unit_value
            cleaned["units"] = clean_units
        else:
            cleaned["units"] = None
    return cleaned


@app.put("/doctor/patient-captures/{patient_id}/{gridfs_id}/review")
def doctor_review_capture(patient_id: str, gridfs_id: str, request: CaptureReviewRequest,
                          current_user=Depends(get_current_user)):
    require_role(current_user, "medico")
    database = get_db()
    require_patient_access(current_user, patient_id, database)
    record = database.patient_capture_records.find_one({"patient_id": patient_id, "gridfs_id": gridfs_id})
    if record is None:
        raise HTTPException(status_code=404, detail="Captura no encontrada.")
    corrected_readings = _validate_corrected_readings(request.corrected_readings)
    latest = database.capture_analysis_runs.find_one(
        {"patient_id": patient_id, "gridfs_id": gridfs_id}, sort=[("started_at", -1)])
    review = {
        "patient_id": patient_id, "gridfs_id": gridfs_id,
        "run_id": latest.get("_id") if latest else None,
        "original_readings": latest.get("readings", {}) if latest else {},
        "corrected_readings": corrected_readings,
        "note": request.note.strip()[:2000],
        "reviewed_by": str(current_user["_id"]),
        "reviewed_at": datetime.now(timezone.utc),
    }
    result = database.capture_analysis_reviews.insert_one(review)
    database.patient_capture_records.update_one(
        {"patient_id": patient_id, "gridfs_id": gridfs_id},
        {"$set": {"analysis_status": "reviewed", "latest_review_id": str(result.inserted_id)}})
    try:
        database.audit_logs.insert_one({
            "actor_id": str(current_user["_id"]), "action": "capture.reviewed",
            "resource_type": "patient_capture", "resource_id": gridfs_id,
            "details": {"patient_id": patient_id, "review_id": str(result.inserted_id)},
            "created_at": datetime.now(timezone.utc)})
    except Exception:
        logging.exception("No se pudo registrar la auditoría de revisión.")
    return {"review_id": str(result.inserted_id), "status": "reviewed"}


@app.get("/patient-captures/{patient_id}/{gridfs_id}/image")
def get_patient_capture_image(
    patient_id: str,
    gridfs_id: str,
    current_user=Depends(get_current_user),
):
    """Devuelve una imagen de GridFS solo si pertenece al usuario autenticado."""
    database = get_db()
    require_patient_access(current_user, patient_id, database)
    try:
        object_id = ObjectId(gridfs_id)
    except (InvalidId, TypeError):
        raise HTTPException(status_code=404, detail="Captura no encontrada.")

    record = database["patient_capture_records"].find_one({
        "patient_id": patient_id,
        "gridfs_id": str(object_id),
    })
    if record is None:
        # No revelar si existe una captura perteneciente a otro usuario.
        raise HTTPException(status_code=404, detail="Captura no encontrada.")

    bucket = GridFSBucket(database, bucket_name="patient_capture_images")
    try:
        stream = bucket.open_download_stream(object_id)
    except Exception:
        logging.exception("No se pudo recuperar la imagen de GridFS")
        raise HTTPException(status_code=404, detail="Archivo de captura no encontrado.")

    filename = Path(record.get("original_filename") or "captura").name
    safe_filename = filename.replace('"', "").replace("\\", "_").replace("\r", "").replace("\n", "")
    def iter_gridfs_chunks():
        try:
            while True:
                chunk = stream.read(64 * 1024)
                if not chunk:
                    break
                yield chunk
        finally:
            stream.close()

    return StreamingResponse(
        iter_gridfs_chunks(),
        media_type=record.get("content_type", "application/octet-stream"),
        headers={
            "Content-Disposition": f'inline; filename="{safe_filename}"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@app.get("/models")
def list_models(current_user=Depends(get_current_user)):
    require_role(current_user, "medico")
    return llm_service.get_available_models()


def _validate_conversation_id(conversation_id: str):
    value = (conversation_id or "").strip()
    if len(value) < 8 or len(value) > 128:
        raise HTTPException(status_code=400, detail="Identificador de conversación inválido")
    return value


@app.get("/chat/preferences/{conversation_id}")
def get_chat_preferences(
    conversation_id: str,
    current_user=Depends(get_current_user),
):
    require_role(current_user, "medico")
    conversation_id = _validate_conversation_id(conversation_id)
    user_id = str(current_user["_id"])
    preference = get_db()["chat_preferences"].find_one(
        {"user_id": user_id, "conversation_id": conversation_id},
        {"_id": 0, "model": 1},
    )
    model = preference.get("model") if preference else None
    if model and not llm_service.is_model_available(model):
        model = None
    return {"conversation_id": conversation_id, "model": model}


@app.put("/chat/preferences")
def save_chat_preferences(
    request: ChatPreferenceRequest,
    current_user=Depends(get_current_user),
):
    require_role(current_user, "medico")
    conversation_id = _validate_conversation_id(request.conversation_id)
    model = (request.model or "").strip()
    if not llm_service.is_model_available(model):
        raise HTTPException(status_code=400, detail="El modelo seleccionado no está disponible o no está configurado")

    user_id = str(current_user["_id"])
    get_db()["chat_preferences"].update_one(
        {"user_id": user_id, "conversation_id": conversation_id},
        {"$set": {
            "user_id": user_id,
            "conversation_id": conversation_id,
            "model": model,
            "updated_at": datetime.now(timezone.utc),
        }},
        upsert=True,
    )
    return {"saved": True, "conversation_id": conversation_id, "model": model}


@app.post("/ask/")
async def ask_question(
    request: QuestionRequest,
    current_user=Depends(get_current_user),
):
    require_role(current_user, "medico")
    question = request.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Pregunta vacía")

    conversation_id = _validate_conversation_id(request.conversation_id)
    user_id = str(current_user["_id"])
    preferences = get_db()["chat_preferences"]
    preference = preferences.find_one(
        {"user_id": user_id, "conversation_id": conversation_id},
        {"_id": 0, "model": 1},
    )
    preference_model = (preference or {}).get("model")
    if request.model:
        model = request.model.strip()
        if not llm_service.is_model_available(model):
            raise HTTPException(status_code=400, detail="El modelo seleccionado no está disponible o no está configurado")
    elif preference_model and llm_service.is_model_available(preference_model):
        model = preference_model
    else:
        # Una preferencia guardada de un proveedor retirado no bloquea el chat:
        # se usa el mejor modelo configurado en este momento (o el respaldo
        # determinista si no hay ninguno).
        model = llm_service.get_default_model()

    preferences.update_one(
        {"user_id": user_id, "conversation_id": conversation_id},
        {"$set": {
            "user_id": user_id,
            "conversation_id": conversation_id,
            "model": model,
            "updated_at": datetime.now(timezone.utc),
        }},
        upsert=True,
    )

    task_id = str(uuid.uuid4())
    TASKS[task_id] = {
        "status": "pending",
        "answer": None,
        "error": None,
        "user_id": user_id,
        "conversation_id": conversation_id,
        "cancel_event": threading.Event(),
    }

    thread = threading.Thread(
        target=_process_question_task,
        args=(task_id, question, model),
        daemon=True
    )
    thread.start()

    return {"task_id": task_id}


@app.get("/result/{task_id}")
async def get_result(task_id: str, current_user=Depends(get_current_user)):
    require_role(current_user, "medico")
    task = TASKS.get(task_id)
    if not task or task.get("user_id") != str(current_user["_id"]):
        return {"status": "not_found"}
    return {
        "status": task["status"],
        "answer": task.get("answer"),
        "error": task.get("error")
    }


@app.post("/cancel/{task_id}")
async def cancel_task(task_id: str, current_user=Depends(get_current_user)):
    require_role(current_user, "medico")
    task = TASKS.get(task_id)
    if not task or task.get("user_id") != str(current_user["_id"]):
        return {"status": "not_found", "message": "La tarea no existe o ya finalizó"}
    with TASKS_LOCK:
        if task["status"] in ("running", "pending"):
            cancel_event = task.get("cancel_event")
            if cancel_event is not None:
                cancel_event.set()
            task["status"] = "cancelled"
            task["answer"] = "Consulta cancelada por el usuario."
            task["error"] = None
            return {"status": "cancelled", "message": "Tarea cancelada correctamente"}
        return {"status": task["status"], "message": "La tarea ya ha finalizado"}


@app.get("/documents")
async def list_docs(current_user=Depends(get_current_user)):
    require_role(current_user, "medico", "admin")
    docs = list_document_nodes()
    return {"documentos": docs}


def _remove_upload_file_quietly(path) -> bool:
    """Elimina un archivo de subida; en Windows reintenta si está en solo lectura."""
    try:
        os.remove(path)
        return True
    except FileNotFoundError:
        return False
    except PermissionError:
        try:
            os.chmod(path, stat.S_IWRITE | stat.S_IREAD)
            os.remove(path)
            return True
        except OSError:
            logging.exception("No se pudo retirar el archivo %s", path)
            return False
    except OSError:
        logging.exception("No se pudo retirar el archivo %s", path)
        return False


def _is_inside_upload_dir(path_value) -> bool:
    if not path_value:
        return False
    try:
        upload_root = Path(UPLOAD_DIR).resolve()
        candidate = Path(path_value).resolve()
        return candidate.parent == upload_root
    except (OSError, ValueError):
        return False


@app.delete("/documents/{id}")
async def delete_doc(id: str, current_user=Depends(get_current_user)):
    require_role(current_user, "medico", "admin")
    try:
        object_id = ObjectId(id)
    except (InvalidId, TypeError):
        raise HTTPException(status_code=404, detail="Documento no encontrado.")

    database = get_db()
    document = delete_document_node(id)
    if not document:
        raise HTTPException(status_code=404, detail="Documento no encontrado.")

    datasets_removed = 0
    sha256 = document.get("sha256")
    if sha256:
        result = database.datasets.delete_many({"sha256": sha256})
        datasets_removed = int(getattr(result, "deleted_count", 0))

    file_removed = False
    raw_path = document.get("ruta")
    if _is_inside_upload_dir(raw_path):
        try:
            candidate = Path(raw_path).resolve()
            if candidate.is_file():
                file_removed = _remove_upload_file_quietly(candidate)
        except (OSError, ValueError):
            logging.exception("No se pudo eliminar el archivo del documento %s", id)

    return {
        "message": f"Documento con ID {id} eliminado correctamente",
        "datasets_removed": datasets_removed,
        "file_removed": file_removed,
    }


@app.delete("/admin/uploads/clear")
def clear_uploaded_files(current_user=Depends(get_current_user)):
    """Vacía /app/uploads y retira sus referencias de la lista de documentos.
    No elimina los datasets históricos de MongoDB.
    """
    require_admin(current_user)
    upload_root = Path(UPLOAD_DIR).resolve()
    upload_root.mkdir(parents=True, exist_ok=True)
    removed_files = 0
    failed_files = 0
    removed_records = 0

    for item in upload_root.iterdir():
        try:
            resolved = item.resolve()
            if resolved.parent != upload_root:
                continue
            if item.is_file() or item.is_symlink():
                if _remove_upload_file_quietly(item):
                    removed_files += 1
                elif item.exists():
                    failed_files += 1
        except OSError:
            failed_files += 1
            logging.exception("No se pudo eliminar el archivo %s durante la limpieza.", item)

    database = get_db()
    for record in database.documents.find({}, {"ruta": 1}):
        raw_path = record.get("ruta")
        if not raw_path:
            continue
        try:
            candidate = Path(raw_path).resolve()
            if candidate.parent == upload_root:
                result = database.documents.delete_one({"_id": record["_id"]})
                removed_records += result.deleted_count
        except (OSError, ValueError):
            logging.warning("Se omitió una ruta de documento no válida durante la limpieza.")

    return {
        "status": "cleaned",
        "directory": str(upload_root),
        "files_removed": removed_files,
        "files_failed": failed_files,
        "document_records_removed": removed_records,
        "historical_datasets_preserved": True,
        "message": "Carpeta de subidas vaciada. Los datasets históricos se conservaron.",
    }


@app.post("/upload/")
async def upload_file(file: UploadFile = File(...), current_user=Depends(get_current_user)):
    require_role(current_user, "medico", "admin")

    original_name = Path(file.filename or "documento.xlsx").name
    if not original_name.lower().endswith((".xls", ".xlsx")):
        raise HTTPException(status_code=415, detail="Solo se admiten archivos Excel .xls o .xlsx.")

    try:
        file_bytes = await file.read()
        if not file_bytes:
            raise HTTPException(status_code=400, detail="El archivo está vacío.")

        file_hash = hashlib.sha256(file_bytes).hexdigest()
        database = get_db()

        # La huella del contenido, no el nombre, identifica una subida repetida.
        existing = database.documents.find_one({"sha256": file_hash})
        if existing:
            dataset = database.datasets.find_one({"sha256": file_hash})
            needs_upgrade = not dataset or dataset.get("schema_version", 1) < 2
            stored_path = existing.get("ruta")

            # Un archivo ya subido con el parser antiguo se reindexa sin pedir
            # al usuario que vuelva a subirlo. En Render el disco es efímero,
            # así que si el Excel ya no existe se usa la copia que acaba de
            # llegar en esta misma petición.
            if needs_upgrade:
                ruta_indexado = (
                    stored_path
                    if stored_path and os.path.isfile(stored_path)
                    else None
                )

                if not ruta_indexado:
                    stored_name = f"{file_hash[:12]}_{original_name}"
                    file_path = os.path.abspath(
                        os.path.join(UPLOAD_DIR, stored_name)
                    )
                    if os.path.commonpath([UPLOAD_DIR, file_path]) != UPLOAD_DIR:
                        raise HTTPException(
                            status_code=400,
                            detail="Nombre de archivo no válido.",
                        )
                    with open(file_path, "wb") as output:
                        output.write(file_bytes)
                    database.documents.update_one(
                        {"_id": existing["_id"]},
                        {
                            "$set": {
                                "ruta": file_path,
                                "nombre": existing.get("nombre", original_name),
                            }
                        },
                    )
                    ruta_indexado = file_path

                try:
                    parse_success = await run_in_threadpool(
                        parse_and_insert_consolidado,
                        ruta_indexado,
                        existing.get("nombre", original_name),
                        file_hash,
                        True,
                    )
                except ExcelParseError as exc:
                    logging.warning(
                        "No se pudo reindexar el archivo existente %s: %s",
                        ruta_indexado,
                        exc,
                    )
                    parse_success = False
                except Exception:
                    logging.exception("Error reindexando el archivo existente.")
                    parse_success = False

                if parse_success:
                    return {
                        "status": "reindexed",
                        "duplicate": True,
                        "reindexed": True,
                        "filename": existing.get("nombre", original_name),
                        "sha256": file_hash,
                        "message": "El archivo ya existía; se regeneró el índice con el nuevo formato y se actualizaron los totales.",
                    }

            return {
                "status": "duplicate",
                "duplicate": True,
                "filename": existing.get("nombre", original_name),
                "sha256": file_hash,
                "message": "Este archivo ya fue recibido y registrado. No se volvió a procesar.",
            }

        # Nombre físico único para no sobrescribir archivos distintos con el mismo nombre.
        stored_name = f"{file_hash[:12]}_{original_name}"
        file_path = os.path.abspath(os.path.join(UPLOAD_DIR, stored_name))
        if os.path.commonpath([UPLOAD_DIR, file_path]) != UPLOAD_DIR:
            raise HTTPException(status_code=400, detail="Nombre de archivo no válido.")

        with open(file_path, "wb") as output:
            output.write(file_bytes)

        started_at = time.perf_counter()
        try:
            parse_success = await run_in_threadpool(
                parse_and_insert_consolidado,
                file_path,
                original_name,
                file_hash,
            )
        except ExcelParseError as exc:
            _remove_upload_file_quietly(file_path)
            raise HTTPException(status_code=422, detail=str(exc))
        except Exception:
            logging.exception("Error procesando el archivo Excel.")
            parse_success = False
        logging.info(
            "Procesamiento Excel finalizado | archivo=%s | bytes=%d | ok=%s | duracion=%.2fs",
            original_name,
            len(file_bytes),
            parse_success,
            time.perf_counter() - started_at,
        )

        if not parse_success:
            # No dejar archivos fallidos en la carpeta de documentos válidos.
            _remove_upload_file_quietly(file_path)
            raise HTTPException(
                status_code=422,
                detail="El archivo llegó al servidor, pero no pudo importarse correctamente. No se registró como documento válido.",
            )

        save_document_node(
            original_name,
            file_path,
            contenido="",
            sha256=file_hash,
        )

        return {
            "status": "processed",
            "duplicate": False,
            "stored": True,
            "parsed": True,
            "mongo_saved": True,
            "filename": original_name,
            "sha256": file_hash,
            "path": file_path,
            "message": "Archivo recibido, validado e importado correctamente. Los datos ya están disponibles para el chat.",
        }

    except HTTPException:
        raise
    except Exception as e:
        logging.exception("Error al subir/procesar el archivo.")
        raise HTTPException(status_code=500, detail="Error interno al guardar o procesar el archivo.")


# ── Dashboard ────────────────────────────────────────

@app.get("/dashboard")
def dashboard_data(current_user=Depends(get_current_user)):
    require_role(current_user, "medico", "admin")
    ds = get_latest_dataset()
    if not ds:
        return {"error": "No hay datos cargados"}

    periodo = ds.get("periodo") or {}
    mes_actual = periodo.get("mes") or extraer_mes_anio_del_nombre(ds.get("filename", ""))[0]
    anio_actual = periodo.get("anio") or extraer_mes_anio_del_nombre(ds.get("filename", ""))[1]

    CONCEPTOS_DASHBOARD = [
        "SÍNDROME FEBRIL", "RIESGO PRECONCEPCIONAL", "MUJER EDAD FERTIL",
        "CONSULTA MEDICINA", "ALTA INGRESO  HOGAR", "INGRESO HOGAR",
    ]

    dashboard = {}
    conceptos = ds.get("conceptos", [])

    if ds.get("schema_version") == 2:
        for nombre in CONCEPTOS_DASHBOARD:
            hits = [
                c for c in conceptos
                if c.get("nombre") == nombre and not c.get("es_subfila")
            ]
            if hits:
                principal = max(hits, key=lambda c: c.get("total_general") or 0)
                dashboard[nombre] = [{
                    "mes": mes_actual,
                    "anio": anio_actual,
                    "valor": principal.get("total_general") or 0,
                }]

        for etiqueta, valor in (
            ("Total general", ds.get("total_general")),
            ("Consulta", ds.get("total_cons")),
            ("Terreno", ds.get("total_terr")),
        ):
            dashboard[etiqueta] = [{
                "mes": mes_actual,
                "anio": anio_actual,
                "valor": valor or 0,
            }]

        dashboard["CMF"] = [{
            "mes": "Total",
            "anio": "Activos",
            "valor": len(ds.get("cmfs", [])),
        }]

        # El frontend consulta "SINDROME FEBRIL" sin tilde.
        if "SÍNDROME FEBRIL" in dashboard:
            dashboard["SINDROME FEBRIL"] = dashboard["SÍNDROME FEBRIL"]

        return dashboard

    # Compatibilidad con datasets del parser anterior.
    for c in conceptos:
        if c.get("nombre") in CONCEPTOS_DASHBOARD:
            total = sum(
                v for v in c.get("registros", {}).values()
                if isinstance(v, (int, float))
            )
            dashboard[c["nombre"]] = [{
                "mes": mes_actual,
                "anio": anio_actual,
                "valor": total,
            }]

    dashboard["CMF"] = [{
        "mes": "Total",
        "anio": "Activos",
        "valor": len(ds.get("cmfs", [])),
    }]

    if "SÍNDROME FEBRIL" in dashboard:
        dashboard["SINDROME FEBRIL"] = dashboard["SÍNDROME FEBRIL"]

    return dashboard

def _is_simple_greeting(question: str) -> bool:
    """Identifica saludos aislados sin confundirlos con preguntas que los acompañan."""
    normalized = unicodedata.normalize("NFKD", (question or "").strip().lower())
    normalized = "".join(char for char in normalized if not unicodedata.combining(char))
    normalized = re.sub(r"[^a-z0-9\s]", " ", normalized)
    normalized = " ".join(normalized.split())

    greetings = {
        "hola", "hola hola", "hey", "hi", "hello", "saludos",
        "buen dia", "buenos dias", "buenas tardes", "buenas noches",
        "que tal", "como estas", "como esta", "que hubo",
    }
    return normalized in greetings


# ── LLM question processing ──────────────────────────

def _task_cancelled(task: dict) -> bool:
    if task.get("status") == "cancelled":
        return True
    event = task.get("cancel_event")
    return bool(event is not None and event.is_set())


def _mark_task_running(task_id: str) -> bool:
    task = TASKS.get(task_id)
    if task is None:
        return False
    with TASKS_LOCK:
        if _task_cancelled(task):
            return False
        if task.get("status") == "pending":
            task["status"] = "running"
        return True


def _finish_question_task(task_id: str, *, answer=None, error=None, source=None) -> bool:
    task = TASKS.get(task_id)
    if task is None:
        return False
    with TASKS_LOCK:
        if _task_cancelled(task):
            return False
        task["status"] = "error" if error is not None else "finished"
        if answer is not None:
            task["answer"] = answer
        if error is not None:
            task["error"] = error
        if source is not None:
            task["source"] = source
        return True


def _process_question_task(task_id: str, question: str, model: str = None):
    if not _mark_task_running(task_id):
        return
    dataset = None

    try:
        # Los saludos simples no necesitan construir el contexto médico
        # completo. Se envían al modelo seleccionado como una interacción
        # conversacional breve.
        if _is_simple_greeting(question):
            prompt_text = (
                "Responde como un asistente conversacional en español. "
                "El usuario te está saludando. Contesta de forma breve, "
                "natural y profesional, e invítalo a realizar una consulta."
            )
            logging.info("Saludo simple detectado; se omite el contexto del dataset.")
        else:
            # =====================================================
            # 1. Responder con cálculo determinista si es posible
            # =====================================================
            #
            # Totales, porcentajes, rankings y conceptos se calculan en
            # Python sobre el dataset estructurado de MongoDB. Así el LLM
            # solo redacta cuando la pregunta no es una agregación conocida
            # y nunca tiene que inventar aritmética.

            dataset = get_latest_dataset()

            if not dataset:
                _finish_question_task(
                    task_id,
                    source="sin_dataset",
                    answer=(
                        "No hay datos cargados todavía. Sube el registro diario en "
                        "Excel para poder responder con las cifras del periodo."
                    ),
                )
                logging.info(
                    "Pregunta sin dataset cargado | tarea=%s", task_id
                )
                return

            if dataset.get("schema_version", 1) < 2:
                if _reindexar_dataset_antiguo(dataset):
                    dataset = get_latest_dataset()
                else:
                    _finish_question_task(
                        task_id,
                        source="dataset_antiguo",
                        answer=(
                            "Los datos cargados están en un formato anterior y no "
                            "puedo calcular las cifras con fiabilidad. Vuelve a "
                            "subir el mismo archivo Excel en la sección de carga: "
                            "se reindexará automáticamente y el chat responderá con "
                            "los totales correctos."
                        ),
                    )
                    logging.info(
                        "Dataset antiguo sin archivo disponible; se pide volver "
                        "a subir el Excel | tarea=%s",
                        task_id,
                    )
                    return

            decision = responder_pregunta(question, dataset=dataset)
            if decision:
                _finish_question_task(
                    task_id,
                    answer=decision["answer"],
                    source="analytics",
                )
                logging.info(
                    "Pregunta respondida por analítica | tarea=%s | intent=%s",
                    task_id,
                    decision.get("intent"),
                )
                return

            # =====================================================
            # 2. Construir el contexto con el dataset de MongoDB
            # =====================================================

            contexto = construir_contexto_dataset(dataset, question)
            if not contexto:
                contexto = "No hay datos adicionales que coincidan con la pregunta."

            # =====================================================
            # 3. Construir prompt médico
            # =====================================================

            prompt_text = build_prompt(
                question,
                contexto=contexto
            )

        # =====================================================
        # 4. Consultar modelo de lenguaje
        # =====================================================

        effective_model = model or llm_service.get_default_model()

        try:
            if not effective_model:
                raise RuntimeError("No hay ningún proveedor LLM configurado.")
            respuesta = llm_service.chat(
                effective_model,
                messages=[
                    {
                        "role": "user",
                        "content": prompt_text
                    }
                ]
            )
        except Exception:
            logging.exception(
                "El modelo de lenguaje no está disponible; se responde con "
                "el resumen determinista del dataset."
            )
            dataset = get_latest_dataset()
            fallback = (
                responder_pregunta("resumen general de los datos", dataset)
                if dataset
                else None
            )
            _finish_question_task(
                task_id,
                source="analytics_fallback",
                answer=(
                    fallback["answer"]
                    if fallback
                    else (
                        "No hay datos cargados todavía. Sube el registro diario "
                        "en Excel para poder responder con las cifras del periodo."
                    )
                ),
            )
            return

        # =====================================================
        # 5. Extraer respuesta
        # =====================================================

        answer_text = respuesta.get(
            "message",
            {}
        ).get(
            "content",
            str(respuesta)
        )

        # El modelo a veces ignora el contexto y contesta que no hay datos.
        # Si el dataset está cargado, se reemplaza por el resumen calculado.
        fallback_source = None
        texto_modelo = answer_text.lower()
        frases_sin_datos = (
            "no tengo informaci",
            "no dispongo de informaci",
            "no cuento con informaci",
            "no hay informaci",
        )
        if dataset and any(frase in texto_modelo for frase in frases_sin_datos):
            fallback = responder_pregunta("resumen general de los datos", dataset)
            if fallback:
                logging.info(
                    "El modelo dijo que no había datos; se usa el resumen "
                    "determinista del dataset."
                )
                answer_text = fallback["answer"]
                fallback_source = "analytics_fallback"

        # =====================================================
        # 6. Guardar resultado
        # =====================================================

        _finish_question_task(task_id, answer=answer_text, source=fallback_source)

        logging.info(
            "Pregunta procesada correctamente: %s",
            task_id
        )

    except Exception as e:
        logging.exception(
            f"Error procesando pregunta {task_id}: {e}"
        )

        task = TASKS.get(task_id)
        if task is not None:
            with TASKS_LOCK:
                if not _task_cancelled(task):
                    task["status"] = "error"
                    task["error"] = str(e)


# Register the clinical API before the SPA fallback so API paths are never shadowed.
app.include_router(clinical_workflow_router)


# Serve built frontend assets and let React Router resolve direct navigation/refreshes.
if (frontend_build / "index.html").is_file():
    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_frontend(full_path: str):
        build_root = frontend_build.resolve()
        requested_file = (build_root / full_path).resolve()
        if build_root in requested_file.parents and requested_file.is_file():
            return FileResponse(requested_file)
        return FileResponse(build_root / "index.html")
