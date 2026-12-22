"""Centro de incidencias: registro, consulta y acciones de recuperación.

El modelo es deliberadamente genérico para que nuevos plugins puedan reportar
incidencias sin cambiar la API ni la interfaz del administrador.
"""

import logging
import re
import uuid
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path

from bson import ObjectId
from bson.errors import InvalidId
from gridfs import GridFSBucket
from PIL import Image, UnidentifiedImageError

from database.mongodb import get_db
from services.capture_analysis import manager as capture_analysis_manager
from services.incident_plugins import (
    get_action,
    get_incident_type,
    get_plugin,
    list_plugins,
)

logger = logging.getLogger(__name__)

INCIDENT_STATUSES = ("open", "acknowledged", "resolved")
STATUS_LABELS = {
    "open": "Abierta",
    "acknowledged": "En revisión",
    "resolved": "Resuelta",
}
NOTIFICATION_COLLECTION = "incident_notifications"
MAX_ACTION_FILES = 5
MAX_ACTION_FILE_BYTES = 8 * 1024 * 1024
ALLOWED_IMAGE_FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}


class IncidentError(Exception):
    status_code = 400


class IncidentNotFound(IncidentError):
    status_code = 404


class IncidentActionError(IncidentError):
    status_code = 422


def _now():
    return datetime.now(timezone.utc)


def _str(value, limit=4000):
    if value is None:
        return ""
    return str(value).strip()[:limit]


def _user_ref(user):
    user = user or {}
    return {
        "id": _str(user.get("_id", user.get("id", "")), 120),
        "name": _str(user.get("name", ""), 160),
        "email": _str(user.get("email", ""), 254),
        "role": _str(user.get("role", ""), 40).lower(),
    }


def _patient_ref(patient):
    if isinstance(patient, str):
        return {"id": _str(patient, 120), "name": ""}
    patient = patient or {}
    return {
        "id": _str(patient.get("id", patient.get("_id", "")), 120),
        "name": _str(patient.get("name", ""), 160),
    }


def _clean(value, depth=0):
    """Limita el tamaño y los tipos de los datos que llegan desde el cliente."""
    if depth > 4:
        return _str(value, 500)
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, str):
        return value[:4000]
    if isinstance(value, dict):
        return {
            _str(key, 80): _clean(item, depth + 1)
            for key, item in list(value.items())[:60]
        }
    if isinstance(value, (list, tuple)):
        return [_clean(item, depth + 1) for item in value[:50]]
    return _str(value, 500)


def _json_safe(value):
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.isoformat()
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    return value


def _object_id(incident_id):
    try:
        return ObjectId(incident_id)
    except (InvalidId, TypeError):
        raise IncidentNotFound("Incidencia no encontrada.")


def _get_incident(incident_id):
    incident = get_db().incidents.find_one({"_id": _object_id(incident_id)})
    if incident is None:
        raise IncidentNotFound("Incidencia no encontrada.")
    return incident


def get_incident(incident_id):
    return _get_incident(incident_id)


def _event(action, actor=None, note="", details=None):
    actor = actor or {}
    return {
        "at": _now(),
        "action": _str(action, 80),
        "actor_id": _str(actor.get("_id", actor.get("id", "")), 120),
        "actor_role": _str(actor.get("role", ""), 40).lower(),
        "actor_name": _str(actor.get("name", ""), 160),
        "note": _str(note, 1500),
        "details": _clean(details or {}, 1),
    }


def _notification_document(
    incident,
    kind,
    *,
    title,
    message,
    automatic=False,
    actor=None,
    status=None,
):
    """Construye una notificación de administrador para una incidencia."""
    incident = incident or {}
    plugin = get_plugin(incident.get("plugin"))
    patient = incident.get("patient") or {}
    return {
        "type": _str(kind, 60),
        "incident_id": _str(incident.get("_id", incident.get("id", "")), 120),
        "title": _str(title, 240),
        "message": _str(message, 1500),
        "plugin": _str(incident.get("plugin", ""), 80),
        "plugin_label": plugin["label"] if plugin else _str(incident.get("plugin", ""), 80),
        "incident_type": _str(incident.get("type", ""), 80),
        "severity": _str(incident.get("severity", "medium"), 20),
        "status": _str(status or incident.get("status", "open"), 20),
        "patient": {
            "id": _str(patient.get("id", ""), 120),
            "name": _str(patient.get("name", ""), 160),
        },
        "automatic": bool(automatic),
        "actor": _user_ref(actor or {}),
        "read": False,
        "created_at": _now(),
    }


def _record_notification(incident, kind, **kwargs):
    document = _notification_document(incident, kind, **kwargs)
    try:
        get_db()[NOTIFICATION_COLLECTION].insert_one(document)
    except Exception:
        # La notificación es complementaria: nunca debe impedir que se
        # registre o resuelva la incidencia.
        logger.exception("No se pudo registrar la notificación de la incidencia %s", document.get("incident_id"))
    return document


def serialize_notification(document):
    return {
        "id": str(document.get("_id", "")),
        "type": document.get("type", ""),
        "incident_id": document.get("incident_id", ""),
        "title": document.get("title", ""),
        "message": document.get("message", ""),
        "plugin": document.get("plugin", ""),
        "plugin_label": document.get("plugin_label", ""),
        "incident_type": document.get("incident_type", ""),
        "severity": document.get("severity", "medium"),
        "status": document.get("status", ""),
        "patient": _json_safe(document.get("patient", {})),
        "automatic": bool(document.get("automatic")),
        "actor": _json_safe(document.get("actor", {})),
        "read": bool(document.get("read")),
        "created_at": _json_safe(document.get("created_at")),
    }


def create_incident(
    plugin_key,
    type_key,
    user,
    *,
    title=None,
    error=None,
    context=None,
    patient=None,
    source="api",
    dedupe_window_minutes=10,
):
    """Registra una incidencia y evita duplicados inmediatos del mismo origen.

    Si ya hay una incidencia abierta o en revisión del mismo usuario, paciente,
    plugin y tipo dentro de la ventana de deduplicación, se actualiza con el
    error más reciente y se incrementa el contador de ocurrencias.
    """
    plugin = get_plugin(plugin_key)
    if plugin is None:
        raise IncidentError("El plugin de la incidencia no está registrado.")
    type_meta = get_incident_type(plugin_key, type_key)
    if type_meta is None:
        raise IncidentError("El tipo de incidencia no está registrado para este plugin.")

    user_ref = _user_ref(user)
    patient_ref = _patient_ref(patient)
    now = _now()
    error_data = _clean(error or {})
    context_data = _clean(context or {})
    title_value = _str(title or type_meta["title"], 240)
    collection = get_db().incidents

    if dedupe_window_minutes:
        cutoff = now - timedelta(minutes=dedupe_window_minutes)
        dedupe_filter = {
            "plugin": plugin_key,
            "type": type_key,
            "user.id": user_ref["id"],
            "patient.id": patient_ref["id"],
            "status": {"$in": ["open", "acknowledged"]},
        }
        # Un mismo paciente puede tener varios lotes pendientes. El lote es
        # parte de la identidad de la incidencia para no mezclar archivos.
        batch_id = _str(
            context_data.get("client_upload_id", "")
            if isinstance(context_data, dict)
            else "",
            120,
        )
        gridfs_id = _str(
            context_data.get("gridfs_id", "")
            if isinstance(context_data, dict)
            else "",
            120,
        )
        if batch_id:
            dedupe_filter["context.client_upload_id"] = batch_id
        elif gridfs_id:
            # Cada imagen puede fallar por un motivo distinto; el archivo forma
            # parte de la identidad de la incidencia de análisis.
            dedupe_filter["context.gridfs_id"] = gridfs_id
        else:
            # Sin lote estable se mantiene la ventana temporal original.
            dedupe_filter["updated_at"] = {"$gte": cutoff}
        existing = collection.find_one(
            dedupe_filter,
            sort=[("updated_at", -1)],
        )
        if existing:
            previous_context = existing.get("context") or {}
            merged_context = dict(previous_context)
            merged_context.update(context_data if isinstance(context_data, dict) else {})
            # Las listas de archivos son acumulativas: un reporte posterior no
            # debe borrar las imágenes que ya se habían guardado.
            for accumulative_key in ("stored_files", "manual_uploads"):
                previous_items = previous_context.get(accumulative_key)
                new_items = merged_context.get(accumulative_key)
                if previous_items and not new_items:
                    merged_context[accumulative_key] = previous_items
            collection.update_one(
                {"_id": existing["_id"]},
                {
                    "$set": {
                        "title": title_value,
                        "error": error_data,
                        "context": merged_context,
                        "updated_at": now,
                        "last_seen_at": now,
                    },
                    "$inc": {"occurrences": 1},
                    "$push": {
                        "events": {
                            "$each": [
                                _event(
                                    "incident.repeated",
                                    user,
                                    error_data.get("message", "") if isinstance(error_data, dict) else "",
                                    {"source": source},
                                )
                            ],
                            "$slice": -60,
                        }
                    },
                },
            )
            existing.update({
                "title": title_value,
                "error": error_data,
                "context": merged_context,
                "updated_at": now,
                "last_seen_at": now,
            })
            existing["occurrences"] = int(existing.get("occurrences", 1)) + 1
            return serialize_incident(existing)

    document = {
        "plugin": plugin_key,
        "type": type_key,
        "status": "open",
        "severity": type_meta["severity"],
        "title": title_value,
        "error": error_data,
        "context": context_data,
        "user": user_ref,
        "patient": patient_ref,
        "source": _str(source, 80),
        "occurrences": 1,
        "created_at": now,
        "updated_at": now,
        "last_seen_at": now,
        "events": [
            _event(
                "incident.created",
                user,
                error_data.get("message", "") if isinstance(error_data, dict) else "",
                {"source": source},
            )
        ],
    }
    result = collection.insert_one(document)
    document["_id"] = result.inserted_id
    _record_notification(
        document,
        "incident_created",
        title=f"Nueva incidencia: {title_value}",
        message=_str(
            error_data.get("message", "") if isinstance(error_data, dict) else "",
            1500,
        ) or "Se registró una nueva incidencia que requiere revisión.",
        automatic=False,
        actor=user,
        status="open",
    )
    return serialize_incident(document)


def serialize_incident(document):
    plugin = get_plugin(document.get("plugin"))
    type_meta = get_incident_type(document.get("plugin"), document.get("type"))
    status = document.get("status", "open")
    return {
        "id": str(document.get("_id", "")),
        "plugin": document.get("plugin", ""),
        "plugin_label": plugin["label"] if plugin else document.get("plugin", ""),
        "type": document.get("type", ""),
        "type_label": type_meta["label"] if type_meta else document.get("type", ""),
        "status": status,
        "status_label": STATUS_LABELS.get(status, status),
        "severity": document.get("severity", "medium"),
        "title": document.get("title", ""),
        "error": _json_safe(document.get("error", {})),
        "context": _json_safe(document.get("context", {})),
        "user": _json_safe(document.get("user", {})),
        "patient": _json_safe(document.get("patient", {})),
        "source": document.get("source", ""),
        "occurrences": int(document.get("occurrences", 1)),
        "events": _json_safe(document.get("events", [])),
        "actions": plugin["actions"] if plugin else [],
        "created_at": _json_safe(document.get("created_at")),
        "updated_at": _json_safe(document.get("updated_at")),
        "last_seen_at": _json_safe(document.get("last_seen_at")),
        "acknowledged_at": _json_safe(document.get("acknowledged_at")),
        "resolved_at": _json_safe(document.get("resolved_at")),
        "resolved_by": _json_safe(document.get("resolved_by", {})),
        "resolved_automatically": bool(document.get("resolved_automatically")),
        "resolution_note": document.get("resolution_note", ""),
    }


def list_incidents(*, status=None, plugin=None, query=None, limit=100, offset=0):
    collection = get_db().incidents
    filters = {}
    if status is not None and str(status).strip() != "":
        normalized_status = str(status).strip()
        if normalized_status not in INCIDENT_STATUSES:
            raise IncidentError("Estado de incidencia no válido.")
        filters["status"] = normalized_status
    if plugin:
        filters["plugin"] = _str(plugin, 80)
    if query:
        pattern = re.escape(_str(query, 120))
        filters["$or"] = [
            {"title": {"$regex": pattern, "$options": "i"}},
            {"error.message": {"$regex": pattern, "$options": "i"}},
            {"user.name": {"$regex": pattern, "$options": "i"}},
            {"user.email": {"$regex": pattern, "$options": "i"}},
            {"patient.id": {"$regex": pattern, "$options": "i"}},
            {"patient.name": {"$regex": pattern, "$options": "i"}},
            {"plugin": {"$regex": pattern, "$options": "i"}},
            {"type": {"$regex": pattern, "$options": "i"}},
        ]

    total = collection.count_documents(filters)
    documents = (
        collection.find(filters)
        .sort("created_at", -1)
        .skip(max(0, int(offset)))
        .limit(min(max(1, int(limit)), 200))
    )
    return {
        "incidents": [serialize_incident(document) for document in documents],
        "total": total,
    }


def incident_summary():
    collection = get_db().incidents
    counts = {status: 0 for status in INCIDENT_STATUSES}
    for row in collection.aggregate([{"$group": {"_id": "$status", "count": {"$sum": 1}}}]):
        if row.get("_id") in counts:
            counts[row["_id"]] = int(row.get("count", 0))

    by_plugin = []
    for row in collection.aggregate(
        [
            {
                "$group": {
                    "_id": {"plugin": "$plugin", "status": "$status"},
                    "count": {"$sum": 1},
                }
            }
        ]
    ):
        plugin_key = (row.get("_id") or {}).get("plugin", "")
        plugin = get_plugin(plugin_key)
        entry = next((item for item in by_plugin if item["plugin"] == plugin_key), None)
        if entry is None:
            entry = {
                "plugin": plugin_key,
                "label": plugin["label"] if plugin else plugin_key,
                "open": 0,
                "acknowledged": 0,
                "resolved": 0,
                "total": 0,
            }
            by_plugin.append(entry)
        status = (row.get("_id") or {}).get("status", "")
        count = int(row.get("count", 0))
        if status in entry:
            entry[status] = count
        entry["total"] += count

    return {
        "counts": counts,
        "total": sum(counts.values()),
        "by_plugin": by_plugin,
        "plugins": list_plugins(),
        "generated_at": _now().isoformat(),
    }


def list_incident_notifications(*, limit=30, unread_only=False):
    collection = get_db()[NOTIFICATION_COLLECTION]
    filters = {"read": False} if unread_only else {}
    total = collection.count_documents(filters)
    documents = (
        collection.find(filters)
        .sort("created_at", -1)
        .limit(min(max(1, int(limit)), 100))
    )
    unread = collection.count_documents({"read": False})
    return {
        "notifications": [serialize_notification(document) for document in documents],
        "unread": unread,
        "total": total,
    }


def mark_incident_notifications_read(ids=None):
    collection = get_db()[NOTIFICATION_COLLECTION]
    query = {"read": False}
    if ids:
        object_ids = []
        for value in ids[:100]:
            try:
                object_ids.append(ObjectId(value))
            except (InvalidId, TypeError):
                continue
        if not object_ids:
            return 0
        query = {"_id": {"$in": object_ids}}
    result = collection.update_many(
        query,
        {"$set": {"read": True, "read_at": _now()}},
    )
    return int(getattr(result, "modified_count", 0))


def update_incident_status(incident_id, status, actor, note=""):
    if status not in INCIDENT_STATUSES:
        raise IncidentActionError("Estado de incidencia no válido.")
    incident = _get_incident(incident_id)
    previous_status = incident.get("status", "open")
    if previous_status == "resolved" and status == "acknowledged":
        raise IncidentActionError(
            "Una incidencia resuelta debe reabrirse antes de volver a marcarla en reconocimiento."
        )
    now = _now()
    updates = {
        "status": status,
        "updated_at": now,
        "last_status_note": _str(note, 1500),
    }
    unset = {}
    action = f"incident.{status}"
    if status == "acknowledged":
        updates["acknowledged_at"] = now
        updates["acknowledged_by"] = _user_ref(actor)
        # Si quedaron campos de una resolución previa, no deben sobrevivir.
        unset = {
            "resolved_at": "",
            "resolved_by": "",
            "resolution_note": "",
            "resolved_automatically": "",
        }
    elif status == "resolved":
        updates["resolved_at"] = now
        updates["resolved_by"] = _user_ref(actor)
        updates["resolution_note"] = _str(note, 1500)
        updates["resolved_automatically"] = False
    elif status == "open":
        if previous_status == "resolved":
            updates["reopened_at"] = now
            updates["reopened_by"] = _user_ref(actor)
        unset = {
            "resolved_at": "",
            "resolved_by": "",
            "resolution_note": "",
            "resolved_automatically": "",
        }

    operation = {
        "$set": updates,
        "$push": {"events": {"$each": [_event(action, actor, note)], "$slice": -60}},
    }
    if unset:
        operation["$unset"] = unset
    get_db().incidents.update_one({"_id": incident["_id"]}, operation)
    updated = _get_incident(incident_id)
    if status == "resolved" and previous_status != "resolved":
        actor_name = _str((actor or {}).get("name", ""), 160) or "el equipo administrador"
        _record_notification(
            updated,
            "incident_resolved",
            title=f"Incidencia resuelta: {updated.get('title', '')}",
            message=_str(note, 1500)
            or f"La incidencia fue marcada como resuelta por {actor_name}.",
            automatic=False,
            actor=actor,
            status="resolved",
        )
    return serialize_incident(updated)


def _validate_image_files(files):
    if not files:
        raise IncidentActionError("Selecciona al menos una imagen para recargarla.")
    if len(files) > MAX_ACTION_FILES:
        raise IncidentActionError(f"Puedes recargar como máximo {MAX_ACTION_FILES} imágenes por operación.")

    validated = []
    for item in files:
        content = item.get("content") or b""
        filename = _str(item.get("filename") or "captura", 180)
        if not content:
            raise IncidentActionError(f"El archivo {filename} está vacío.")
        if len(content) > MAX_ACTION_FILE_BYTES:
            raise IncidentActionError(f"La imagen {filename} supera el límite de 8 MB.")
        try:
            with Image.open(BytesIO(content)) as image:
                image_format = image.format
                image.verify()
        except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
            raise IncidentActionError(f"El archivo {filename} no es una imagen válida.")
        if image_format not in ALLOWED_IMAGE_FORMATS:
            raise IncidentActionError(f"El archivo {filename} no es JPEG, PNG ni WEBP.")
        validated.append(
            {
                "content": content,
                "filename": Path(filename).name,
                "content_type": ALLOWED_IMAGE_FORMATS[image_format],
                "size": len(content),
            }
        )
    return validated


def _mark_action(incident, actor, action_key, note="", details=None, context=None):
    database = get_db()
    now = _now()
    current = _get_incident(str(incident["_id"]))
    updates = {
        "updated_at": now,
        "context": context if context is not None else current.get("context", {}),
        "last_action": _str(action_key, 80),
        "last_action_at": now,
    }
    event = _event(f"action.{action_key}", actor, note, details)
    operation = {
        "$set": updates,
        "$push": {"events": {"$each": [event], "$slice": -60}},
    }
    if current.get("status") == "open":
        operation["$set"].update(
            {
                "status": "acknowledged",
                "acknowledged_at": now,
                "acknowledged_by": _user_ref(actor),
            }
        )
    database.incidents.update_one({"_id": current["_id"]}, operation)
    return serialize_incident(_get_incident(str(current["_id"])))


def _manual_upload(incident, actor, files, note):
    patient = incident.get("patient") or {}
    patient_id = _str(patient.get("id", ""), 120)
    if not patient_id:
        raise IncidentActionError("La incidencia no tiene una paciente asociada para recargar imágenes.")

    validated = _validate_image_files(files)
    database = get_db()
    bucket = GridFSBucket(database, bucket_name="patient_capture_images")
    records = database["patient_capture_records"]
    admin_id = _str(actor.get("_id", actor.get("id", "")), 120)
    patient_name = _str(patient.get("name", ""), 160)
    uploaded_at = _now()
    stored = []

    for item in validated:
        storage_name = f"{uuid.uuid4().hex}_{item['filename']}"
        try:
            gridfs_id = bucket.upload_from_stream(
                storage_name,
                item["content"],
                metadata={
                    "patient_id": patient_id,
                    "original_filename": item["filename"],
                    "content_type": item["content_type"],
                    "uploaded_by": admin_id,
                    "uploaded_at": uploaded_at,
                    "incident_id": str(incident["_id"]),
                    "manual_recovery": True,
                },
            )
            records.insert_one(
                {
                    "gridfs_id": str(gridfs_id),
                    "patient_id": patient_id,
                    "patient_name": patient_name,
                    "original_filename": item["filename"],
                    "content_type": item["content_type"],
                    "size_bytes": item["size"],
                    "notes": _str(note, 1000),
                    "uploaded_by": admin_id,
                    "uploaded_at": uploaded_at,
                    "incident_id": str(incident["_id"]),
                    "manual_recovery": True,
                }
            )
        except Exception as exc:
            logger.exception("No se pudo recargar manualmente una imagen de la incidencia %s", incident["_id"])
            raise IncidentActionError(
                f"No se pudieron guardar todas las imágenes. Guardadas {len(stored)} de {len(validated)}. Detalle: {exc}"
            ) from exc

        try:
            capture_analysis_manager.enqueue(
                patient_id,
                str(gridfs_id),
                item["filename"],
                actor_id=admin_id,
                job_type="incident_manual_upload",
            )
        except Exception:
            logger.exception("La imagen se guardó, pero no se pudo encolar su análisis.")

        stored.append(
            {
                "gridfs_id": str(gridfs_id),
                "filename": item["filename"],
                "content_type": item["content_type"],
                "size_bytes": item["size"],
                "uploaded_at": uploaded_at.isoformat(),
                "uploaded_by": admin_id,
                "manual_recovery": True,
            }
        )

    context = dict(incident.get("context") or {})
    stored_files = list(context.get("stored_files") or [])
    stored_files.extend(stored)
    context["stored_files"] = stored_files[-50:]
    context["manual_uploads"] = list(context.get("manual_uploads") or [])[-20:] + [
        {"at": uploaded_at.isoformat(), "count": len(stored), "actor_id": admin_id}
    ]
    return _mark_action(
        incident,
        actor,
        "manual_upload",
        note,
        {"count": len(stored), "gridfs_ids": [item["gridfs_id"] for item in stored]},
        context,
    )


def _reprocess_analysis(incident, actor, note):
    context = incident.get("context") or {}
    stored_files = context.get("stored_files") or []
    gridfs_ids = []
    for item in stored_files:
        gridfs_id = _str(item.get("gridfs_id", ""), 120) if isinstance(item, dict) else ""
        if gridfs_id and gridfs_id not in gridfs_ids:
            gridfs_ids.append(gridfs_id)

    if not gridfs_ids:
        raise IncidentActionError(
            "No hay imágenes guardadas en esta incidencia. Usa «Recargar imágenes» para subir los archivos originales."
        )

    patient_id = _str((incident.get("patient") or {}).get("id", ""), 120)
    database = get_db()
    records = database["patient_capture_records"]
    queued = []
    missing = []
    errors = []
    for gridfs_id in gridfs_ids:
        record = records.find_one({"patient_id": patient_id, "gridfs_id": gridfs_id})
        if record is None:
            missing.append(gridfs_id)
            continue
        try:
            capture_analysis_manager.enqueue(
                patient_id,
                gridfs_id,
                record.get("original_filename", "captura"),
                actor_id=_str(actor.get("_id", actor.get("id", "")), 120),
                job_type="incident_retry",
            )
            queued.append(gridfs_id)
        except Exception as exc:
            logger.exception("No se pudo reencolar el análisis de %s", gridfs_id)
            errors.append(f"{gridfs_id}: {exc}")

    if not queued:
        detail = f" Detalle: {errors[0]}" if errors else ""
        raise IncidentActionError(
            "No se pudo reencolar el análisis de las imágenes guardadas." + detail
        )

    context = dict(context)
    context["last_reprocess_at"] = _now().isoformat()
    context["last_reprocess_ids"] = queued
    return _mark_action(
        incident,
        actor,
        "reprocess_analysis",
        note,
        {"queued": queued, "missing": missing, "errors": errors[:5]},
        context,
    )


ACTION_HANDLERS = {
    "patient_capture": {
        "manual_upload": _manual_upload,
        "reprocess_analysis": _reprocess_analysis,
    }
}


def perform_incident_action(incident_id, action_key, actor, *, files=None, note=""):
    incident = _get_incident(incident_id)
    if incident.get("status") == "resolved":
        raise IncidentActionError("Reabre la incidencia antes de ejecutar una acción de recuperación.")
    action = get_action(incident.get("plugin"), action_key)
    if action is None:
        raise IncidentActionError("La acción no está disponible para esta incidencia.")
    handler = ACTION_HANDLERS.get(incident.get("plugin"), {}).get(action_key)
    if handler is None:
        raise IncidentActionError("La acción no tiene un controlador registrado.")
    if action.get("kind") == "files":
        updated = handler(incident, actor, files or [], note)
    else:
        updated = handler(incident, actor, note)
    return {
        "message": f"Acción «{action['label']}» ejecutada correctamente.",
        "incident": updated,
    }


def incident_contains_file(incident, gridfs_id):
    """Evita que un administrador descargue archivos ajenos a la incidencia."""
    target = _str(gridfs_id, 120)
    stack = [incident.get("context") or {}]
    while stack:
        current = stack.pop()
        if isinstance(current, dict):
            if _str(current.get("gridfs_id", ""), 120) == target:
                return True
            stack.extend(current.values())
        elif isinstance(current, list):
            stack.extend(current)
    return False


def auto_resolve_upload_incidents(patient_id, client_upload_id, actor=None):
    """Cierra las incidencias de un lote cuando la sincronización termina."""
    upload_id = _str(client_upload_id, 120)
    if not upload_id:
        return 0

    database = get_db()
    now = _now()
    incidents = list(
        database.incidents.find(
            {
                "plugin": "patient_capture",
                "type": "upload_failed",
                "patient.id": _str(patient_id, 120),
                "context.client_upload_id": upload_id,
                "status": {"$in": ["open", "acknowledged"]},
            }
        )
    )
    system_actor = {
        "id": "system",
        "name": "Sincronización automática",
        "role": "system",
    }
    for incident in incidents:
        database.incidents.update_one(
            {"_id": incident["_id"]},
            {
                "$set": {
                    "status": "resolved",
                    "updated_at": now,
                    "resolved_at": now,
                    "resolved_by": system_actor,
                    "resolved_automatically": True,
                    "resolution_note": (
                        "Sincronización automática completada: las imágenes pendientes "
                        "llegaron al servidor desde el dispositivo de la paciente."
                    ),
                    "last_status_note": "Resuelta automáticamente al completarse la subida.",
                },
                "$push": {
                    "events": {
                        "$each": [
                            _event(
                                "incident.auto_resolved",
                                actor,
                                "Sincronización automática completada.",
                                {"client_upload_id": upload_id},
                            )
                        ],
                        "$slice": -60,
                    }
                },
            },
        )
        resolved_document = dict(incident)
        resolved_document["status"] = "resolved"
        _record_notification(
            resolved_document,
            "incident_resolved",
            title=f"Resuelta automáticamente: {incident.get('title', '')}",
            message=(
                "Las imágenes pendientes llegaron al servidor desde el dispositivo "
                "de la paciente. No fue necesaria ninguna acción del administrador."
            ),
            automatic=True,
            actor=system_actor,
            status="resolved",
        )
    return len(incidents)


def auto_resolve_analysis_incidents(patient_id, gridfs_id, actor=None):
    """Cierra los fallos de análisis cuando la imagen vuelve a procesarse bien."""
    file_id = _str(gridfs_id, 120)
    if not file_id:
        return 0

    database = get_db()
    now = _now()
    incidents = list(
        database.incidents.find(
            {
                "plugin": "patient_capture",
                "type": "analysis_failed",
                "patient.id": _str(patient_id, 120),
                "context.gridfs_id": file_id,
                "status": {"$in": ["open", "acknowledged"]},
            }
        )
    )
    system_actor = {
        "id": "system",
        "name": "Análisis automático",
        "role": "system",
    }
    for incident in incidents:
        database.incidents.update_one(
            {"_id": incident["_id"]},
            {
                "$set": {
                    "status": "resolved",
                    "updated_at": now,
                    "resolved_at": now,
                    "resolved_by": system_actor,
                    "resolved_automatically": True,
                    "resolution_note": (
                        "El análisis de la imagen se completó correctamente en un "
                        "nuevo intento automático."
                    ),
                    "last_status_note": "Resuelta automáticamente al completarse el análisis.",
                },
                "$push": {
                    "events": {
                        "$each": [
                            _event(
                                "incident.auto_resolved",
                                actor,
                                "Análisis completado correctamente.",
                                {"gridfs_id": file_id},
                            )
                        ],
                        "$slice": -60,
                    }
                },
            },
        )
        resolved_document = dict(incident)
        resolved_document["status"] = "resolved"
        _record_notification(
            resolved_document,
            "incident_resolved",
            title=f"Análisis recuperado: {incident.get('title', '')}",
            message=(
                "El análisis de la imagen se completó correctamente en un nuevo "
                "intento automático. No fue necesaria ninguna acción del administrador."
            ),
            automatic=True,
            actor=system_actor,
            status="resolved",
        )
    return len(incidents)
