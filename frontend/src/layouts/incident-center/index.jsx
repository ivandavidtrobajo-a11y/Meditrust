import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  Alert, Box, Button, Card, CardActionArea, CardContent, Chip, CircularProgress,
  Collapse, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControl,
  Grid, InputLabel, MenuItem, Select, Snackbar, Stack, TextField, Typography,
} from "@mui/material";
import ReportProblemOutlinedIcon from "@mui/icons-material/ReportProblemOutlined";
import RefreshOutlinedIcon from "@mui/icons-material/Refresh";
import SearchOutlinedIcon from "@mui/icons-material/Search";
import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import CheckCircleOutlineOutlinedIcon from "@mui/icons-material/CheckCircleOutlineOutlined";
import BuildOutlinedIcon from "@mui/icons-material/BuildOutlined";
import PersonOutlineOutlinedIcon from "@mui/icons-material/PersonOutlineOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import ExpandMoreOutlinedIcon from "@mui/icons-material/ExpandMoreOutlined";
import ExpandLessOutlinedIcon from "@mui/icons-material/ExpandLessOutlined";
import WifiOffOutlinedIcon from "@mui/icons-material/WifiOffOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import ImageNotSupportedOutlinedIcon from "@mui/icons-material/ImageNotSupportedOutlined";
import StorageOutlinedIcon from "@mui/icons-material/StorageOutlined";
import SmartToyOutlinedIcon from "@mui/icons-material/SmartToyOutlined";
import ErrorOutlineOutlinedIcon from "@mui/icons-material/ErrorOutlineOutlined";
import AutorenewOutlinedIcon from "@mui/icons-material/AutorenewOutlined";
import DashboardLayout from "examples/LayoutContainers/DashboardLayout";
import DashboardNavbar from "examples/Navbars/DashboardNavbar";
import Footer from "examples/Footer";
import PageHeader from "components/PageHeader";
import { authenticatedFetch } from "services/api-client";

const API_BASE = import.meta.env.VITE_AI_API_URL || "http://127.0.0.1:8000";
const MAX_ACTION_FILES = 5;
const MAX_ACTION_FILE_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

const STATUS_PANELS = [
  {
    key: "open",
    label: "Abierto",
    description: "Incidencias nuevas que todavía requieren atención.",
    color: "error",
    icon: ReportProblemOutlinedIcon,
    empty: "No hay incidencias abiertas. Todo está bajo control.",
  },
  {
    key: "acknowledged",
    label: "En revisión",
    description: "Problemas que el equipo ya está gestionando.",
    color: "warning",
    icon: BuildOutlinedIcon,
    empty: "No hay incidencias en revisión ahora mismo.",
  },
  {
    key: "resolved",
    label: "Resueltas",
    description: "Problemas cerrados manual o automáticamente.",
    color: "success",
    icon: CheckCircleOutlineOutlinedIcon,
    empty: "Todavía no se ha resuelto ninguna incidencia.",
  },
];

const STATUS_META = {
  open: { label: "Abierta", color: "error" },
  acknowledged: { label: "En revisión", color: "warning" },
  resolved: { label: "Resuelta", color: "success" },
};

const SEVERITY_META = {
  high: { label: "Alta", color: "error" },
  medium: { label: "Media", color: "warning" },
  low: { label: "Baja", color: "info" },
};

const ERROR_CATEGORIES = {
  network: {
    label: "Sin conexión",
    color: "error",
    severity: "error",
    icon: WifiOffOutlinedIcon,
    hint: "El dispositivo no pudo contactar con el servidor. La bandeja de salida reintentará el envío automáticamente cuando vuelva la conexión.",
  },
  auth: {
    label: "Sesión o permisos",
    color: "warning",
    severity: "warning",
    icon: LockOutlinedIcon,
    hint: "La sesión expiró o la cuenta no tiene permisos para completar la operación.",
  },
  image: {
    label: "Archivo no válido",
    color: "warning",
    severity: "warning",
    icon: ImageNotSupportedOutlinedIcon,
    hint: "El archivo no es una imagen JPEG, PNG o WEBP válida, o llegó vacío.",
  },
  size: {
    label: "Archivo demasiado grande",
    color: "warning",
    severity: "warning",
    icon: ImageNotSupportedOutlinedIcon,
    hint: "Cada imagen debe pesar como máximo 8 MB.",
  },
  storage: {
    label: "Servidor o almacenamiento",
    color: "error",
    severity: "error",
    icon: StorageOutlinedIcon,
    hint: "El servidor no pudo guardar la imagen. La bandeja de salida la conserva para reintentarla.",
  },
  model: {
    label: "Modelo o análisis",
    color: "warning",
    severity: "warning",
    icon: SmartToyOutlinedIcon,
    hint: "El proveedor del modelo respondió con error o no devolvió datos interpretables. La imagen sí está guardada.",
  },
  request: {
    label: "Solicitud rechazada",
    color: "info",
    severity: "info",
    icon: ErrorOutlineOutlinedIcon,
    hint: "El servidor rechazó la solicitud por una regla de validación.",
  },
  unknown: {
    label: "Otra causa",
    color: "error",
    severity: "error",
    icon: ErrorOutlineOutlinedIcon,
    hint: "Revisa el mensaje y las referencias técnicas exactas para localizar el origen.",
  },
};

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  const response = await authenticatedFetch(`${API_BASE}${path}`, { ...options, headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.detail || body.message || `Error HTTP ${response.status}`);
  }
  return body;
}

const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" });
};

const formatBytes = (value) => {
  const bytes = Number(value || 0);
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const contextValue = (value) => {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

const classifyIncidentError = (incident) => {
  const error = incident?.error || {};
  const context = incident?.context || {};
  const code = String(error.code || "").toLowerCase();
  const phase = String(context.phase || "").toLowerCase();
  const status = Number(error.status || 0);
  const message = `${error.message || ""} ${error.detail || ""}`.toLowerCase();

  const isAnalysisIncident = incident?.type === "analysis_failed";
  if (isAnalysisIncident) {
    if (
      /download|read|storage/.test(code)
      || phase.includes("download")
      || /gridfs|no se pudo leer|archivo no encontrado/.test(message)
    ) {
      return ERROR_CATEGORIES.storage;
    }
    if (
      /provider|model|parse|valid|classif|analysis/.test(code)
      || phase.includes("provider")
      || phase.includes("parse")
      || phase.includes("validate")
      || phase.includes("classify")
    ) {
      return ERROR_CATEGORIES.model;
    }
    return ERROR_CATEGORIES.model;
  }
  if (
    code === "network_error"
    || /failed to fetch|networkerror|load failed|err_internet|econn|network request failed/.test(message)
  ) {
    return ERROR_CATEGORIES.network;
  }
  if (status === 401 || status === 403) return ERROR_CATEGORIES.auth;
  if (status === 413 || /8 mb|demasiado|supera el límite/.test(message)) return ERROR_CATEGORIES.size;
  if (status === 415 || /no es una imagen|formato|jpeg|png|webp|vacío|vacio/.test(message)) return ERROR_CATEGORIES.image;
  if (status >= 500 || phase.includes("storage") || /almacen|gridfs|servidor/.test(message)) return ERROR_CATEGORIES.storage;
  if (status >= 400) return ERROR_CATEGORIES.request;
  return ERROR_CATEGORIES.unknown;
};

const notifyIncidentsUpdated = () => {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("meditrust:incidents-updated"));
  }
};

function DataRow({ label, value, mono = false }) {
  return (
    <Stack direction={{ xs: "column", sm: "row" }} spacing={{ xs: 0.25, sm: 1 }} sx={{ py: 0.35 }}>
      <Typography variant="caption" color="text.secondary" sx={{ minWidth: 102, fontWeight: 600 }}>
        {label}
      </Typography>
      <Typography
        variant="body2"
        sx={{
          fontFamily: mono ? "monospace" : undefined,
          wordBreak: "break-word",
          whiteSpace: mono ? "pre-wrap" : "normal",
        }}
      >
        {value}
      </Typography>
    </Stack>
  );
}

function InfoPanel({ title, children }) {
  return (
    <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2, p: 1.5, height: "100%" }}>
      <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.75 }}>
        {title}
      </Typography>
      {children}
    </Box>
  );
}

export default function IncidentCenter() {
  const [incidents, setIncidents] = useState([]);
  const [plugins, setPlugins] = useState([]);
  const [filters, setFilters] = useState({ plugin: "", q: "" });
  const [search, setSearch] = useState("");
  const [activeStatus, setActiveStatus] = useState(() => {
    if (typeof window === "undefined") return "open";
    const value = new URLSearchParams(window.location.search).get("status");
    return ["open", "acknowledged", "resolved"].includes(value) ? value : "open";
  });
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resolutionNotice, setResolutionNotice] = useState(null);
  const [resolveTarget, setResolveTarget] = useState(null);
  const [resolveNote, setResolveNote] = useState("");
  const [actionState, setActionState] = useState(null);
  const [actionNote, setActionNote] = useState("");
  const [actionFiles, setActionFiles] = useState([]);
  const previousStatuses = useRef(new Map());
  const hasLoadedOnce = useRef(false);
  const location = useLocation();

  useEffect(() => {
    const value = new URLSearchParams(location.search).get("status");
    if (["open", "acknowledged", "resolved"].includes(value)) {
      setActiveStatus(value);
    }
  }, [location.search]);

  const loadIncidents = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (filters.plugin) params.set("plugin", filters.plugin);
      if (filters.q) params.set("q", filters.q);
      params.set("limit", "200");
      const suffix = params.toString() ? `?${params.toString()}` : "";

      const [list, pluginData] = await Promise.all([
        api(`/admin/incidents${suffix}`),
        api("/admin/incidents/plugins"),
      ]);
      const nextIncidents = Array.isArray(list.incidents) ? list.incidents : [];
      setIncidents(nextIncidents);
      setPlugins(Array.isArray(pluginData.plugins) ? pluginData.plugins : []);

      const previous = previousStatuses.current;
      if (hasLoadedOnce.current) {
        const transitions = nextIncidents.filter(
          (incident) => incident.status === "resolved"
            && previous.has(incident.id)
            && previous.get(incident.id) !== "resolved"
        );
        if (transitions.length > 0) {
          const first = transitions[0];
          setResolutionNotice({
            title: transitions.length === 1
              ? "Incidencia resuelta"
              : `${transitions.length} incidencias resueltas`,
            message: transitions.length === 1
              ? `${first.title}. ${first.resolved_automatically
                ? "Se resolvió automáticamente al sincronizarse la imagen pendiente."
                : "El problema quedó cerrado."}`
              : "Se cerraron varios problemas mientras revisabas el panel.",
          });
        }
      }
      previousStatuses.current = new Map(
        nextIncidents.map((incident) => [incident.id, incident.status])
      );
      hasLoadedOnce.current = true;
    } catch (err) {
      setError(err.message || "No se pudieron cargar las incidencias.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [filters]);

  useEffect(() => {
    loadIncidents();
  }, [loadIncidents]);

  useEffect(() => {
    const timer = setInterval(() => loadIncidents(true), 30000);
    return () => clearInterval(timer);
  }, [loadIncidents]);

  const groupedIncidents = useMemo(() => {
    const groups = { open: [], acknowledged: [], resolved: [] };
    [...incidents]
      .sort((left, right) => {
        const leftTime = new Date(left.created_at || 0).getTime() || 0;
        const rightTime = new Date(right.created_at || 0).getTime() || 0;
        return leftTime - rightTime;
      })
      .forEach((incident) => {
        const key = groups[incident.status] ? incident.status : "open";
        groups[key].push(incident);
      });
    return groups;
  }, [incidents]);

  const activePanel = STATUS_PANELS.find((panel) => panel.key === activeStatus) || null;
  const activeGroup = activeStatus ? groupedIncidents[activeStatus] || [] : [];
  const totalIncidents = incidents.length;

  const applySearch = (event) => {
    event.preventDefault();
    setFilters((previous) => ({ ...previous, q: search.trim() }));
  };

  const clearFilters = () => {
    setSearch("");
    setFilters({ plugin: "", q: "" });
  };

  const togglePanel = (key) => {
    setActiveStatus((current) => (current === key ? "" : key));
  };

  const toggleExpanded = (id) => {
    setExpandedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const changeStatus = async (incident, status, note = "") => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api(`/admin/incidents/${incident.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status, note }),
      });
      if (status === "resolved") previousStatuses.current.set(incident.id, "resolved");
      setNotice(result.message || "Incidencia actualizada.");
      await loadIncidents(true);
      notifyIncidentsUpdated();
      return true;
    } catch (err) {
      setError(err.message || "No se pudo actualizar la incidencia.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const confirmResolve = async () => {
    if (!resolveTarget) return;
    const done = await changeStatus(resolveTarget, "resolved", resolveNote.trim());
    if (done) {
      setResolveTarget(null);
      setResolveNote("");
    }
  };

  const openAction = (incident, action) => {
    setError("");
    setNotice("");
    setActionState({ incident, action });
    setActionNote("");
    setActionFiles([]);
  };

  const closeAction = () => {
    setActionState(null);
    setActionNote("");
    setActionFiles([]);
  };

  const addActionFiles = (event) => {
    const incoming = Array.from(event.target.files || []);
    event.target.value = "";
    if (!incoming.length) return;

    if (actionFiles.length + incoming.length > MAX_ACTION_FILES) {
      setError(`Puedes recargar como máximo ${MAX_ACTION_FILES} imágenes por operación.`);
      return;
    }
    const tooLarge = incoming.find((file) => file.size > MAX_ACTION_FILE_BYTES);
    if (tooLarge) {
      setError(`La imagen ${tooLarge.name} supera el límite de 8 MB.`);
      return;
    }
    const invalid = incoming.find((file) => !ALLOWED_IMAGE_TYPES.includes(file.type));
    if (invalid) {
      setError(`El archivo ${invalid.name} no es JPEG, PNG ni WEBP.`);
      return;
    }
    setError("");
    setActionFiles((previous) => [...previous, ...incoming]);
  };

  const runAction = async () => {
    if (!actionState) return;
    const { incident, action } = actionState;
    if (action.kind === "files" && actionFiles.length === 0) {
      setError("Selecciona al menos una imagen para recargarla.");
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const formData = new FormData();
      formData.append("note", actionNote.trim());
      actionFiles.forEach((file) => formData.append("files", file));
      const result = await api(`/admin/incidents/${incident.id}/actions/${action.key}`, {
        method: "POST",
        body: formData,
      });
      setNotice(result.message || "Acción ejecutada correctamente.");
      closeAction();
      await loadIncidents(true);
      notifyIncidentsUpdated();
    } catch (err) {
      setError(err.message || "No se pudo ejecutar la acción.");
    } finally {
      setBusy(false);
    }
  };

  const openStoredFile = async (incident, file) => {
    setBusy(true);
    setError("");
    try {
      const response = await authenticatedFetch(
        `${API_BASE}/admin/incidents/${incident.id}/files/${encodeURIComponent(file.gridfs_id)}`
      );
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail || `No se pudo abrir el archivo (HTTP ${response.status}).`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      setError(err.message || "No se pudo abrir el archivo.");
    } finally {
      setBusy(false);
    }
  };

  const renderActionButton = (incident, action) => {
    const isFiles = action.kind === "files";
    const icon = isFiles ? <CloudUploadOutlinedIcon /> : <RefreshOutlinedIcon />;
    return (
      <Button
        key={action.key}
        size="small"
        variant="outlined"
        color={isFiles ? "warning" : "primary"}
        startIcon={icon}
        disabled={busy}
        onClick={() => openAction(incident, action)}
      >
        {action.label}
      </Button>
    );
  };

  const renderIncidentDetails = (incident) => {
    const storedFiles = Array.isArray(incident.context?.stored_files) ? incident.context.stored_files : [];
    const files = Array.isArray(incident.context?.files) ? incident.context.files : [];
    const events = Array.isArray(incident.events) ? incident.events : [];
    const errorInfo = incident.error || {};
    const actionList = Array.isArray(incident.actions) ? incident.actions : [];
    const uploadId = String(incident.context?.client_upload_id || "");
    const autoRetry = incident.context?.auto_retry !== false;
    const totalCount = Number(incident.context?.total_count || files.length || 0);
    const storedCount = Number(incident.context?.stored_count ?? storedFiles.length);
    const pendingCount = Math.max(
      0,
      Number(incident.context?.pending_count ?? Math.max(0, totalCount - storedCount))
    );
    const isUploadIncident = incident.type === "upload_failed";
    const category = classifyIncidentError(incident);
    const CategoryIcon = category.icon;
    const availableActions = actionList.filter((action) => {
      if (action.key === "reprocess_analysis") return storedFiles.length > 0;
      return true;
    });

    return (
      <Box>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 1.5 }}>
          {incident.status === "open" && (
            <Button
              size="small"
              variant="outlined"
              color="warning"
              startIcon={<BuildOutlinedIcon />}
              disabled={busy}
              onClick={() => changeStatus(incident, "acknowledged", "Revisión iniciada desde el centro de incidencias.")}
            >
              Tomar en revisión
            </Button>
          )}
          {incident.status !== "resolved" && (
            <Button
              size="small"
              variant="contained"
              color="success"
              startIcon={<CheckCircleOutlineOutlinedIcon />}
              disabled={busy}
              onClick={() => {
                setResolveTarget(incident);
                setResolveNote("");
                setError("");
              }}
            >
              Resolver
            </Button>
          )}
          {incident.status === "resolved" && (
            <Button
              size="small"
              variant="outlined"
              disabled={busy}
              onClick={() => changeStatus(incident, "open", "Incidencia reabierta.")}
            >
              Reabrir
            </Button>
          )}
          {incident.status !== "resolved" && availableActions.map((action) => renderActionButton(incident, action))}
        </Stack>

        <Alert severity={category.severity} icon={<CategoryIcon />} sx={{ mb: 2 }}>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 0.5 }}>
            <Typography variant="subtitle2" fontWeight={700}>
              Error exacto
            </Typography>
            <Chip size="small" label={category.label} color={category.color} variant="outlined" />
            {incident.resolved_automatically && (
              <Chip
                size="small"
                color="success"
                variant="outlined"
                icon={<AutorenewOutlinedIcon />}
                label="Resuelta automáticamente"
              />
            )}
          </Stack>
          <Typography variant="body2" sx={{ fontFamily: "monospace", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
            {errorInfo.message || "Sin mensaje de error registrado."}
          </Typography>
          {errorInfo.detail && errorInfo.detail !== errorInfo.message && (
            <Typography variant="caption" component="div" sx={{ mt: 0.75, fontFamily: "monospace", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {errorInfo.detail}
            </Typography>
          )}
          <Typography variant="caption" component="div" sx={{ mt: 0.75 }}>
            {category.hint}
          </Typography>
          <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap" sx={{ mt: 0.75 }}>
            <Typography variant="caption" color="text.secondary">
              HTTP: {errorInfo.status ?? "sin respuesta"}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Código: {errorInfo.code || "—"}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Origen: {incident.source || "—"}
            </Typography>
            {incident.context?.provider && (
              <Typography variant="caption" color="text.secondary">
                Proveedor: {incident.context.provider}
              </Typography>
            )}
            {incident.context?.model && (
              <Typography variant="caption" color="text.secondary">
                Modelo: {incident.context.model}
              </Typography>
            )}
            {incident.context?.stage_label && (
              <Typography variant="caption" color="text.secondary">
                Etapa: {incident.context.stage_label}
              </Typography>
            )}
          </Stack>
        </Alert>

        <Grid container spacing={2}>
          <Grid item xs={12} md={6}>
            <InfoPanel title="Cuenta afectada">
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
                <PersonOutlineOutlinedIcon fontSize="small" color="action" />
                <Typography variant="body2" fontWeight={700}>
                  {incident.user?.name || "Sin nombre"}
                </Typography>
                <Chip size="small" label={incident.user?.role || "sin rol"} variant="outlined" />
              </Stack>
              <DataRow label="Correo" value={incident.user?.email || "—"} />
              <DataRow label="ID usuario" value={incident.user?.id || "—"} mono />
              <DataRow label="Paciente" value={incident.patient?.name || "—"} />
              <DataRow label="ID paciente" value={incident.patient?.id || "—"} mono />
            </InfoPanel>
          </Grid>

          <Grid item xs={12} md={6}>
            <InfoPanel title="Archivos implicados">
              {files.length === 0 ? (
                <Typography variant="body2" color="text.secondary">Sin metadatos de archivos.</Typography>
              ) : (
                files.map((file, index) => (
                  <DataRow
                    key={`${file.name || "archivo"}-${index}`}
                    label={file.name || "Archivo"}
                    value={formatBytes(file.size)}
                  />
                ))
              )}
              {incident.context?.notes && (
                <Box sx={{ mt: 1 }}>
                  <DataRow label="Notas" value={incident.context.notes} />
                </Box>
              )}
            </InfoPanel>
          </Grid>

          <Grid item xs={12} md={6}>
            <InfoPanel title="Contexto de la incidencia">
              <DataRow label="Fase" value={contextValue(incident.context?.phase)} />
              {incident.context?.stage_label && (
                <DataRow label="Etapa" value={contextValue(incident.context.stage_label)} />
              )}
              <DataRow label="Vinculación" value={contextValue(incident.context?.relationship_status)} />
              <DataRow label="Página" value={contextValue(incident.context?.page)} mono />
              <DataRow label="Repeticiones" value={incident.occurrences || 1} />
              <DataRow label="Guardadas" value={incident.context?.stored_count ?? "—"} />
              {uploadId && <DataRow label="Lote" value={uploadId} mono />}
              {incident.context?.provider && (
                <DataRow label="Proveedor" value={contextValue(incident.context.provider)} />
              )}
              {incident.context?.model && (
                <DataRow label="Modelo" value={contextValue(incident.context.model)} mono />
              )}
              {isUploadIncident && (
                <DataRow
                  label="Sincronización"
                  value={autoRetry ? "Automática desde el dispositivo" : "Reintento automático detenido"}
                />
              )}
              {uploadId && (
                <DataRow
                  label="Pendientes"
                  value={`${pendingCount} de ${totalCount || pendingCount} archivo(s)`}
                />
              )}
              {uploadId && (
                <DataRow label="Intentos" value={incident.context?.attempts ?? 0} />
              )}
              {incident.context?.max_attempts ? (
                <DataRow label="Máx. intentos" value={incident.context.max_attempts} />
              ) : null}
              {incident.context?.run_id && (
                <DataRow label="Run ID" value={contextValue(incident.context.run_id)} mono />
              )}
              {incident.context?.next_retry_at && (
                <DataRow label="Próximo intento" value={formatDateTime(incident.context.next_retry_at)} />
              )}
            </InfoPanel>
          </Grid>

          <Grid item xs={12} md={6}>
            <InfoPanel title="Archivos recuperados / guardados">
              {storedFiles.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {uploadId
                    ? "Las imágenes siguen en el dispositivo de la paciente. La aplicación las reenviará automáticamente cuando recupere la conexión; no necesitas hacer nada."
                    : "No se recibieron imágenes en el servidor. «Recargar imágenes» queda como último recurso si el dispositivo perdió los archivos."}
                </Typography>
              ) : (
                <Stack spacing={0.75}>
                  {storedFiles.map((file, index) => (
                    <Stack key={`${file.gridfs_id || index}`} direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" noWrap>{file.filename || "captura"}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {formatBytes(file.size_bytes)} · {file.manual_recovery ? "recarga manual" : "guardada"}
                        </Typography>
                      </Box>
                      {file.gridfs_id && (
                        <Button
                          size="small"
                          startIcon={<VisibilityOutlinedIcon />}
                          disabled={busy}
                          onClick={() => openStoredFile(incident, file)}
                        >
                          Ver
                        </Button>
                      )}
                    </Stack>
                  ))}
                </Stack>
              )}
            </InfoPanel>
          </Grid>
        </Grid>

        {incident.resolution_note && (
          <Alert severity="success" icon={<CheckCircleOutlineOutlinedIcon />} sx={{ mt: 2 }}>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
              <Typography variant="subtitle2" fontWeight={700}>Resolución</Typography>
              {incident.resolved_automatically && (
                <Chip size="small" color="success" variant="outlined" label="Automática" />
              )}
            </Stack>
            <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>{incident.resolution_note}</Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
              {incident.resolved_by?.name ? `Por ${incident.resolved_by.name}` : "Sin actor registrado"}
              {incident.resolved_at ? ` · ${formatDateTime(incident.resolved_at)}` : ""}
            </Typography>
          </Alert>
        )}

        {events.length > 0 && (
          <Box sx={{ mt: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.75 }}>
              Historial de la incidencia
            </Typography>
            <Stack spacing={0.5}>
              {events.slice().reverse().map((event, index) => (
                <Stack key={`${event.at}-${index}`} direction={{ xs: "column", sm: "row" }} spacing={{ xs: 0, sm: 1 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ minWidth: 135 }}>
                    {formatDateTime(event.at)}
                  </Typography>
                  <Typography variant="caption">
                    <strong>{event.action}</strong>
                    {event.actor_name ? ` · ${event.actor_name}` : ""}
                    {event.note ? ` · ${event.note}` : ""}
                  </Typography>
                </Stack>
              ))}
            </Stack>
          </Box>
        )}

        <Box sx={{ mt: 1.5 }}>
          <Box component="details">
            <Box component="summary" sx={{ cursor: "pointer", color: "text.secondary", fontSize: "0.8rem" }}>
              Ver referencias técnicas completas
            </Box>
            <Box
              component="pre"
              sx={{
                mt: 1,
                p: 1.5,
                borderRadius: 2,
                bgcolor: "action.hover",
                fontSize: "0.72rem",
                overflowX: "auto",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
              }}
            >
              {JSON.stringify(
                {
                  id: incident.id,
                  plugin: incident.plugin,
                  type: incident.type,
                  user: incident.user,
                  patient: incident.patient,
                  context: incident.context,
                },
                null,
                2
              )}
            </Box>
          </Box>
        </Box>
      </Box>
    );
  };

  const renderIncidentRow = (incident) => {
    const expanded = expandedIds.has(incident.id);
    const severity = SEVERITY_META[incident.severity] || SEVERITY_META.medium;
    const statusInfo = STATUS_META[incident.status] || STATUS_META.open;
    const category = classifyIncidentError(incident);
    const errorInfo = incident.error || {};
    const uploadId = String(incident.context?.client_upload_id || "");
    const isUploadIncident = incident.type === "upload_failed";
    const autoRetry = incident.context?.auto_retry !== false;
    const pendingCount = Number(incident.context?.pending_count ?? 0);

    return (
      <Box
        key={incident.id}
        sx={{
          border: "1px solid",
          borderColor: "divider",
          borderRadius: 2,
          mb: 1.25,
          overflow: "hidden",
          bgcolor: "background.paper",
        }}
      >
        <Box
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          onClick={() => toggleExpanded(incident.id)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              toggleExpanded(incident.id);
            }
          }}
          sx={{
            px: { xs: 1.25, sm: 1.75 },
            py: 1.25,
            cursor: "pointer",
            "&:hover": { bgcolor: "action.hover" },
            "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -2 },
          }}
        >
          <Stack
            direction={{ xs: "column", md: "row" }}
            spacing={1.5}
            justifyContent="space-between"
            alignItems={{ xs: "stretch", md: "flex-start" }}
          >
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mb: 0.5 }}>
                <Chip size="small" label={statusInfo.label} color={statusInfo.color} />
                <Chip size="small" variant="outlined" label={`Severidad ${severity.label.toLowerCase()}`} color={severity.color} />
                <Chip size="small" variant="outlined" label={category.label} color={category.color} />
                {incident.resolved_automatically && (
                  <Chip size="small" color="success" variant="outlined" icon={<AutorenewOutlinedIcon />} label="Automática" />
                )}
                {Number(incident.occurrences || 1) > 1 && (
                  <Chip size="small" label={`${incident.occurrences} repeticiones`} />
                )}
                {Boolean(uploadId) && isUploadIncident && incident.status !== "resolved" && pendingCount > 0 && (
                  <Chip size="small" color="warning" label="Pendiente de sincronización automática" />
                )}
                {isUploadIncident && !autoRetry && incident.status !== "resolved" && (
                  <Chip size="small" color="error" variant="outlined" label="Reintento automático detenido" />
                )}
              </Stack>
              <Typography variant="subtitle1" fontWeight={700} sx={{ wordBreak: "break-word" }}>
                {incident.title}
              </Typography>
              <Typography
                variant="body2"
                color="text.secondary"
                sx={{
                  mt: 0.25,
                  display: "-webkit-box",
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  fontFamily: "monospace",
                }}
              >
                {errorInfo.message || "Sin mensaje de error registrado."}
              </Typography>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                {incident.patient?.name ? `Paciente: ${incident.patient.name} · ` : ""}
                Llegada: {formatDateTime(incident.created_at)} · Actualizada: {formatDateTime(incident.updated_at)}
              </Typography>
            </Box>
            <Stack
              direction="row"
              spacing={1}
              alignItems="center"
              justifyContent={{ xs: "flex-start", md: "flex-end" }}
              sx={{ flexShrink: 0 }}
            >
              <Button
                size="small"
                variant="text"
                endIcon={expanded ? <ExpandLessOutlinedIcon /> : <ExpandMoreOutlinedIcon />}
                onClick={(event) => {
                  event.stopPropagation();
                  toggleExpanded(incident.id);
                }}
              >
                {expanded ? "Ocultar detalle" : "Ver detalle"}
              </Button>
            </Stack>
          </Stack>
        </Box>

        <Collapse {...{ in: expanded }} timeout="auto" unmountOnExit>
          <Divider />
          <Box sx={{ px: { xs: 1.25, sm: 1.75 }, py: 1.5 }}>
            {renderIncidentDetails(incident)}
          </Box>
        </Collapse>
      </Box>
    );
  };

  return (
    <DashboardLayout>
      <DashboardNavbar />
      <Box py={3}>
        <PageHeader
          icon={<ReportProblemOutlinedIcon />}
          title="Centro de incidencias"
          subtitle="Tres paneles independientes, incidencias ordenadas por llegada y el error exacto de cada fallo."
          actions={
            <Stack direction="row" spacing={1} alignItems="center">
              <Chip size="small" variant="outlined" label={`${totalIncidents} incidencia(s)`} />
              <Button
                variant="outlined"
                startIcon={<RefreshOutlinedIcon />}
                onClick={() => loadIncidents(true)}
                disabled={loading || refreshing}
              >
                {refreshing ? "Actualizando..." : "Actualizar"}
              </Button>
            </Stack>
          }
        />

        {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError("")}>{error}</Alert>}
        {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice("")}>{notice}</Alert>}

        <Grid container spacing={2} sx={{ mb: 2 }}>
          {STATUS_PANELS.map((panel) => {
            const PanelIcon = panel.icon;
            const count = groupedIncidents[panel.key]?.length || 0;
            const active = activeStatus === panel.key;
            return (
              <Grid item xs={12} md={4} key={panel.key}>
                <Card
                  sx={{
                    height: "100%",
                    borderTop: "4px solid",
                    borderColor: `${panel.color}.main`,
                    bgcolor: active ? "action.selected" : "background.paper",
                  }}
                >
                  <CardActionArea
                    onClick={() => togglePanel(panel.key)}
                    aria-expanded={active}
                    sx={{ height: "100%", alignItems: "stretch" }}
                  >
                    <CardContent>
                      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                        <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                          <Box sx={{ display: "flex", color: `${panel.color}.main` }}>
                            <PanelIcon fontSize="small" />
                          </Box>
                          <Typography variant="overline" color="text.secondary" sx={{ lineHeight: 1.2 }}>
                            {panel.label}
                          </Typography>
                        </Stack>
                        <Typography variant="h4" color={`${panel.color}.main`} fontWeight={700} sx={{ lineHeight: 1 }}>
                          {count}
                        </Typography>
                      </Stack>
                      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
                        {panel.description}
                      </Typography>
                      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 1, color: `${panel.color}.main` }}>
                        <Typography variant="button" fontSize="0.75rem">
                          {active ? "Ocultar lista" : "Ver incidencias"}
                        </Typography>
                        {active ? <ExpandLessOutlinedIcon fontSize="small" /> : <ExpandMoreOutlinedIcon fontSize="small" />}
                      </Stack>
                    </CardContent>
                  </CardActionArea>
                </Card>
              </Grid>
            );
          })}
        </Grid>

        <Card sx={{ mb: 2 }}>
          <CardContent>
            <Stack direction={{ xs: "column", lg: "row" }} spacing={2} alignItems={{ xs: "stretch", lg: "center" }}>
              <Box component="form" onSubmit={applySearch} sx={{ display: "flex", gap: 1, flex: 1 }}>
                <TextField
                  size="small"
                  fullWidth
                  placeholder="Buscar por paciente, correo, error o referencia..."
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  InputProps={{ startAdornment: <SearchOutlinedIcon fontSize="small" sx={{ mr: 1, color: "text.secondary" }} /> }}
                />
                <Button type="submit" variant="outlined">Buscar</Button>
              </Box>

              <FormControl size="small" sx={{ minWidth: 210 }}>
                <InputLabel id="incident-plugin-label">Plugin</InputLabel>
                <Select
                  labelId="incident-plugin-label"
                  label="Plugin"
                  value={filters.plugin}
                  onChange={(event) => setFilters((previous) => ({ ...previous, plugin: event.target.value }))}
                >
                  <MenuItem value="">Todos los plugins</MenuItem>
                  {plugins.map((plugin) => (
                    <MenuItem key={plugin.key} value={plugin.key}>{plugin.label}</MenuItem>
                  ))}
                </Select>
              </FormControl>

              <Button onClick={clearFilters} disabled={loading}>Limpiar</Button>
            </Stack>

            {plugins.length > 0 && (
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 1.5 }}>
                {plugins.map((plugin) => (
                  <Chip
                    key={plugin.key}
                    size="small"
                    variant="outlined"
                    label={plugin.label}
                    title={plugin.description}
                  />
                ))}
              </Stack>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent>
            {activePanel ? (
              <>
                <Stack
                  direction={{ xs: "column", sm: "row" }}
                  justifyContent="space-between"
                  alignItems={{ xs: "flex-start", sm: "center" }}
                  spacing={1}
                  sx={{ mb: 1.5 }}
                >
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography variant="h6" fontWeight={700}>{activePanel.label}</Typography>
                    <Chip size="small" color={activePanel.color} label={activeGroup.length} />
                    <Typography variant="caption" color="text.secondary">
                      Ordenadas por llegada
                    </Typography>
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    Pulsa una fila para ver el error exacto y las acciones
                  </Typography>
                </Stack>

                {loading ? (
                  <Stack alignItems="center" spacing={2} sx={{ py: 6 }}>
                    <CircularProgress size={32} />
                    <Typography color="text.secondary">Cargando incidencias...</Typography>
                  </Stack>
                ) : activeGroup.length === 0 ? (
                  <Stack alignItems="center" spacing={1.5} sx={{ py: 5 }}>
                    <CheckCircleOutlineOutlinedIcon color="success" sx={{ fontSize: 44 }} />
                    <Typography variant="body1" fontWeight={600}>{activePanel.empty}</Typography>
                    <Typography variant="body2" color="text.secondary" textAlign="center">
                      Cuando aparezca una incidencia en este estado se mostrará aquí con su error exacto.
                    </Typography>
                  </Stack>
                ) : (
                  <Box>
                    {activeGroup.map((incident) => renderIncidentRow(incident))}
                  </Box>
                )}
              </>
            ) : (
              <Stack alignItems="center" spacing={1.25} sx={{ py: 5 }}>
                <ReportProblemOutlinedIcon color="action" sx={{ fontSize: 44 }} />
                <Typography variant="h6">Selecciona un panel</Typography>
                <Typography variant="body2" color="text.secondary" textAlign="center">
                  Pulsa «Abierto», «En revisión» o «Resueltas» para desplegar su lista de incidencias.
                </Typography>
              </Stack>
            )}
          </CardContent>
        </Card>
      </Box>

      <Dialog open={Boolean(resolveTarget)} onClose={() => setResolveTarget(null)} fullWidth maxWidth="sm">
        <DialogTitle>Resolver incidencia</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {resolveTarget?.title}
          </Typography>
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={3}
            label="Nota de resolución"
            placeholder="Describe qué se hizo: por ejemplo, se recargó la imagen manualmente tras restablecer la conexión."
            value={resolveNote}
            onChange={(event) => setResolveNote(event.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setResolveTarget(null)} disabled={busy}>Cancelar</Button>
          <Button variant="contained" color="success" onClick={confirmResolve} disabled={busy}>
            {busy ? "Guardando..." : "Marcar como resuelta"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(actionState)} onClose={closeAction} fullWidth maxWidth="sm">
        <DialogTitle>{actionState?.action?.label || "Acción de recuperación"}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {actionState?.action?.description}
          </Typography>

          {actionState?.incident && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Paciente: <strong>{actionState.incident.patient?.name || "Sin nombre"}</strong>
              {actionState.incident.patient?.id ? ` · ID ${actionState.incident.patient.id}` : ""}
            </Alert>
          )}

          {actionState?.action?.key === "manual_upload" && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              Último recurso: la aplicación de la paciente reintenta el envío automáticamente
              cuando recupera la conexión. Usa «Recargar imágenes» solo si el dispositivo perdió
              los archivos (por ejemplo, borró los datos del navegador o cambió de teléfono).
            </Alert>
          )}

          {actionState?.action?.kind === "files" && (
            <Box sx={{ mb: 2 }}>
              <Button
                component="label"
                variant="outlined"
                startIcon={<CloudUploadOutlinedIcon />}
                disabled={busy || actionFiles.length >= MAX_ACTION_FILES}
              >
                Añadir imágenes
                <input
                  hidden
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp"
                  onChange={addActionFiles}
                  disabled={busy}
                />
              </Button>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.75 }}>
                Máximo {MAX_ACTION_FILES} imágenes JPEG, PNG o WEBP de 8 MB cada una.
              </Typography>
              {actionFiles.length > 0 && (
                <Stack spacing={0.75} sx={{ mt: 1.5 }}>
                  {actionFiles.map((file, index) => (
                    <Stack key={`${file.name}-${index}`} direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                      <Typography variant="body2" noWrap>{file.name}</Typography>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="caption" color="text.secondary">{formatBytes(file.size)}</Typography>
                        <Button
                          size="small"
                          color="error"
                          onClick={() => setActionFiles((previous) => previous.filter((_, itemIndex) => itemIndex !== index))}
                          disabled={busy}
                        >
                          Quitar
                        </Button>
                      </Stack>
                    </Stack>
                  ))}
                </Stack>
              )}
            </Box>
          )}

          <TextField
            fullWidth
            multiline
            minRows={2}
            label="Nota de la acción (opcional)"
            value={actionNote}
            onChange={(event) => setActionNote(event.target.value)}
            disabled={busy}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={closeAction} disabled={busy}>Cancelar</Button>
          <Button variant="contained" onClick={runAction} disabled={busy}>
            {busy ? "Ejecutando..." : "Ejecutar acción"}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={Boolean(resolutionNotice)}
        autoHideDuration={10000}
        onClose={() => setResolutionNotice(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      >
        <Alert
          elevation={6}
          variant="filled"
          severity="success"
          onClose={() => setResolutionNotice(null)}
          action={(
            <Button
              color="inherit"
              size="small"
              onClick={() => {
                setActiveStatus("resolved");
                setResolutionNotice(null);
              }}
            >
              Ver resueltas
            </Button>
          )}
          sx={{ alignItems: "flex-start" }}
        >
          <Typography variant="subtitle2" fontWeight={700}>{resolutionNotice?.title}</Typography>
          <Typography variant="body2">{resolutionNotice?.message}</Typography>
        </Alert>
      </Snackbar>

      <Footer />
    </DashboardLayout>
  );
}
