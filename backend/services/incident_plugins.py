"""
Registro extensible de plugins del centro de incidencias.

Cada plugin declara:
- los tipos de incidencia que puede reportar,
- la severidad y el título por defecto,
- las acciones de recuperación que el administrador puede ejecutar.

El frontend consume este registro desde /admin/incidents/plugins, de modo que
añadir un plugin nuevo no requiere tocar la interfaz: basta con registrar sus
tipos y acciones aquí y conectar su handler en services/incidents.py.
"""

from copy import deepcopy

PATIENT_CAPTURE_PLUGIN = {
    "key": "patient_capture",
    "label": "Capturas de paciente",
    "description": "Fallos al enviar o procesar imágenes del smartwatch.",
    "incident_types": {
        "upload_failed": {
            "label": "Imagen no enviada",
            "severity": "high",
            "title": "No se pudo enviar la imagen de la paciente",
        },
        "analysis_failed": {
            "label": "Análisis no completado",
            "severity": "medium",
            "title": "La imagen se guardó, pero su análisis falló",
        },
    },
    "actions": [
        {
            "key": "request_retry",
            "label": "Solicitar reintento",
            "kind": "simple",
            "description": (
                "Marca la incidencia para que la aplicación de la paciente reintente "
                "la subida en cuanto tenga conexión. No requiere que el administrador "
                "tenga el archivo original."
            ),
        },
        {
            "key": "manual_upload",
            "label": "Recargar imágenes",
            "kind": "files",
            "description": (
                "Sube manualmente los archivos originales de la paciente. "
                "Se guardan en su historial y se reencola su análisis."
            ),
        },
        {
            "key": "reprocess_analysis",
            "label": "Reintentar análisis",
            "kind": "simple",
            "description": (
                "Vuelve a encolar el análisis de las imágenes que sí quedaron "
                "guardadas en el historial de la paciente."
            ),
        },
    ],
}

REGISTRY = {
    PATIENT_CAPTURE_PLUGIN["key"]: PATIENT_CAPTURE_PLUGIN,
}


def get_plugin(plugin_key):
    return REGISTRY.get(str(plugin_key or "").strip())


def get_incident_type(plugin_key, type_key):
    plugin = get_plugin(plugin_key)
    if not plugin:
        return None
    return plugin["incident_types"].get(str(type_key or "").strip())


def get_action(plugin_key, action_key):
    plugin = get_plugin(plugin_key)
    if not plugin:
        return None
    for action in plugin["actions"]:
        if action["key"] == action_key:
            return action
    return None


def public_plugin(plugin):
    return {
        "key": plugin["key"],
        "label": plugin["label"],
        "description": plugin["description"],
        "incident_types": [
            {
                "key": type_key,
                "label": type_meta["label"],
                "severity": type_meta["severity"],
                "title": type_meta["title"],
            }
            for type_key, type_meta in plugin["incident_types"].items()
        ],
        "actions": deepcopy(plugin["actions"]),
    }


def list_plugins():
    return [public_plugin(plugin) for plugin in REGISTRY.values()]
