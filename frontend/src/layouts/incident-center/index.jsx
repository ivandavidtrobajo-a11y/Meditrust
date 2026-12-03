import { useCallback, useEffect, useState } from "react";
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Dialog,
  DialogActions, DialogContent, DialogTitle, Divider, FormControl, Grid,
  InputLabel, MenuItem, Select, Stack, TextField, Typography,
} from "@mui/material";
import ReportProblemOutlinedIcon from "@mui/icons-material/ReportProblemOutlined";
import RefreshOutlinedIcon from "@mui/icons-material/Refresh";
import SearchOutlinedIcon from "@mui/icons-material/Search";
import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import ReplayOutlinedIcon from "@mui/icons-material/ReplayOutlined";
import CheckCircleOutlineOutlinedIcon from "@mui/icons-material/CheckCircleOutlineOutlined";
import BuildOutlinedIcon from "@mui/icons-material/BuildOutlined";
import PersonOutlineOutlinedIcon from "@mui/icons-material/PersonOutlineOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import DashboardLayout from "examples/LayoutContainers/DashboardLayout";
import DashboardNavbar from "examples/Navbars/DashboardNavbar";
import Footer from "examples/Footer";
import PageHeader from "components/PageHeader";
import { authenticatedFetch } from "services/api-client";

const API_BASE = import.meta.env.VITE_AI_API_URL || "http://127.0.0.1:8000";
const MAX_ACTION_FILES = 5;
const MAX_ACTION_FILE_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

const STATUS_META = {
  open: { label: "Abierta", color: "error", description: "Requiere atención" },
  acknowledged: { label: "En revisión", color: "warning", description: "Alguien la está gestionando" },
  resolved: { label: "Resuelta", color: "success", description: "Incidente cerrado" },
};

const SEVERITY_META = {
  high: { label: "Alta", color: "error" },
  medium: { label: "Media", color: "warning" },
  low: { label: "Baja", color: "info" },
};

const STATUS_OPTIONS = [
  { value: "", label: "Todos los estados" },
  { value: "open", label: "Abiertas" },
  { value: "acknowledged", label: "En revisión" },
  { value: "resolved", label: "Resueltas" },
];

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
  const [summary, setSummary] = useState({ counts: { open: 0, acknowledged: 0, resolved: 0 }, total: 0, by_plugin: [] });
  const [plugins, setPlugins] = useState([]);
  const [filters, setFilters] = useState({ status: "", plugin: "", q: "" });
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resolveTarget, setResolveTarget] = useState(null);
  const [resolveNote, setResolveNote] = useState("");
  const [actionState, setActionState] = useState(null);
  const [actionNote, setActionNote] = useState("");
  const [actionFiles, setActionFiles] = useState([]);

  const loadIncidents = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (filters.status) params.set("status", filters.status);
      if (filters.plugin) params.set("plugin", filters.plugin);
      if (filters.q) params.set("q", filters.q);
      const suffix = params.toString() ? `?${params.toString()}` : "";

      const [list, summaryData, pluginData] = await Promise.all([
        api(`/admin/incidents${suffix}`),
        api("/admin/incidents/summary"),
        api("/admin/incidents/plugins"),
      ]);
      setIncidents(Array.isArray(list.incidents) ? list.incidents : []);
      setSummary(summaryData || {});
      setPlugins(Array.isArray(pluginData.plugins) ? pluginData.plugins : []);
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

  const applySearch = (event) => {
    event.preventDefault();
    setFilters((previous) => ({ ...previous, q: search.trim() }));
  };

  const clearFilters = () => {
    setSearch("");
    setFilters({ status: "", plugin: "", q: "" });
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
    const isRetry = action.key === "request_retry";
    const icon = isFiles
      ? <CloudUploadOutlinedIcon />
      : isRetry
        ? <ReplayOutlinedIcon />
        : <RefreshOutlinedIcon />;
    return (
      <Button
        key={action.key}
        size="small"
        variant="outlined"
        color={isFiles ? "warning" : isRetry ? "info" : "primary"}
        startIcon={icon}
        disabled={busy}
        onClick={() => openAction(incident, action)}
      >
        {action.label}
      </Button>
    );
  };

  const renderIncident = (incident) => {
    const severity = SEVERITY_META[incident.severity] || SEVERITY_META.medium;
    const status = STATUS_META[incident.status] || STATUS_META.open;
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
    const retryRequestedAt = incident.context?.retry_requested_at || "";
    const retryDeliveredAt = incident.context?.retry_delivered_at || "";
    const isUploadIncident = incident.type === "upload_failed";
    const pendingSync =
      Boolean(uploadId) &&
      isUploadIncident &&
      incident.status !== "resolved" &&
      (pendingCount > 0 || storedFiles.length === 0);
    const retryPending =
      Boolean(retryRequestedAt) &&
      (!retryDeliveredAt || String(retryDeliveredAt) < String(retryRequestedAt));
    const availableActions = actionList.filter((action) => {
      if (action.key === "request_retry") {
        return Boolean(uploadId) && (pendingCount > 0 || storedFiles.length === 0);
      }
      if (action.key === "reprocess_analysis") return storedFiles.length > 0;
      return true;
    });

    return (
      <Card
        key={incident.id}
        sx={(theme) => ({
          borderLeft: `5px solid ${(theme.palette[severity.color] || theme.palette.error).main}`,
          opacity: incident.status === "resolved" ? 0.88 : 1,
        })}
      >
        <CardContent sx={{ "&:last-child": { pb: 2 } }}>
          <Stack direction={{ xs: "column", md: "row" }} justifyContent="space-between" spacing={2}>
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 1 }}>
                <Chip size="small" label={status.label} color={status.color} />
                <Chip size="small" variant="outlined" label={`Severidad ${severity.label.toLowerCase()}`} color={severity.color} />
                <Chip size="small" variant="outlined" label={incident.plugin_label || incident.plugin} />
                <Chip size="small" variant="outlined" label={incident.type_label || incident.type} />
                {Number(incident.occurrences || 1) > 1 && (
                  <Chip size="small" label={`${incident.occurrences} repeticiones`} />
                )}
                {pendingSync && (
                  <Chip size="small" color="warning" label="Pendiente de sincronización automática" />
                )}
                {retryPending && (
                  <Chip size="small" color="info" label="Reintento solicitado" />
                )}
                {isUploadIncident && !autoRetry && incident.status !== "resolved" && (
                  <Chip size="small" color="error" variant="outlined" label="Reintento bloqueado" />
                )}
              </Stack>
              <Typography variant="h6" sx={{ fontWeight: 700, wordBreak: "break-word" }}>
                {incident.title}
              </Typography>
              <Typography variant="caption" color="text.secondary" display="block">
                Detectada: {formatDateTime(incident.created_at)} · Última actividad: {formatDateTime(incident.updated_at)}
              </Typography>
            </Box>

            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="flex-start" justifyContent={{ xs: "flex-start", md: "flex-end" }}>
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
          </Stack>

          <Alert severity="error" icon={<ReportProblemOutlinedIcon />} sx={{ mt: 2, mb: 2 }}>
            <Typography variant="subtitle2" fontWeight={700}>
              Error exacto
            </Typography>
            <Typography variant="body2" sx={{ fontFamily: "monospace", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {errorInfo.message || "Sin mensaje de error registrado."}
            </Typography>
            {errorInfo.detail && errorInfo.detail !== errorInfo.message && (
              <Typography variant="caption" component="div" sx={{ mt: 0.75, fontFamily: "monospace", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                {errorInfo.detail}
              </Typography>
            )}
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
                <DataRow label="Vinculación" value={contextValue(incident.context?.relationship_status)} />
                <DataRow label="Página" value={contextValue(incident.context?.page)} mono />
                <DataRow label="Repeticiones" value={incident.occurrences || 1} />
                <DataRow label="Guardadas" value={incident.context?.stored_count ?? "—"} />
                {uploadId && <DataRow label="Lote" value={uploadId} mono />}
                {isUploadIncident && (
                  <DataRow
                    label="Sincronización"
                    value={autoRetry ? "Automática desde el dispositivo" : "Requiere intervención"}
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
                {incident.context?.next_retry_at && (
                  <DataRow label="Próximo intento" value={formatDateTime(incident.context.next_retry_at)} />
                )}
                {retryRequestedAt && (
                  <DataRow label="Reintento solicitado" value={formatDateTime(retryRequestedAt)} />
                )}
                {retryDeliveredAt && (
                  <DataRow label="Reintento entregado" value={formatDateTime(retryDeliveredAt)} />
                )}
              </InfoPanel>
            </Grid>

            <Grid item xs={12} md={6}>
              <InfoPanel title="Archivos recuperados / guardados">
                {storedFiles.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    {uploadId
                      ? "Las imágenes siguen en el dispositivo de la paciente. No necesitas subirlas: la aplicación las reenviará automáticamente. Usa «Solicitar reintento» para forzar el intento en cuanto abra la app."
                      : "No se recibieron imágenes en el servidor. «Recargar imágenes» queda como último recurso para cuando el dispositivo perdió los archivos."}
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
            <Alert severity="success" sx={{ mt: 2 }}>
              <Typography variant="subtitle2" fontWeight={700}>Resolución</Typography>
              <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>{incident.resolution_note}</Typography>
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
        </CardContent>
      </Card>
    );
  };

  const summaryCards = [
    { key: "open", label: "Abiertas", color: "error" },
    { key: "acknowledged", label: "En revisión", color: "warning" },
    { key: "resolved", label: "Resueltas", color: "success" },
  ];

  return (
    <DashboardLayout>
      <DashboardNavbar />
      <Box py={3}>
        <PageHeader
          icon={<ReportProblemOutlinedIcon />}
          title="Centro de incidencias"
          subtitle="Consulta los fallos reportados por los módulos, revisa el error exacto y aplica acciones de recuperación."
          actions={
            <Button
              variant="outlined"
              startIcon={<RefreshOutlinedIcon />}
              onClick={() => loadIncidents(true)}
              disabled={loading || refreshing}
            >
              {refreshing ? "Actualizando..." : "Actualizar"}
            </Button>
          }
        />

        {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError("")}>{error}</Alert>}
        {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice("")}>{notice}</Alert>}

        <Grid container spacing={2} sx={{ mb: 2 }}>
          {summaryCards.map((item) => (
            <Grid item xs={12} sm={4} key={item.key}>
              <Card>
                <CardContent>
                  <Typography variant="overline" color="text.secondary">{item.label}</Typography>
                  <Typography variant="h4" color={`${item.color}.main`} fontWeight={700}>
                    {summary.counts?.[item.key] || 0}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {STATUS_META[item.key]?.description}
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
          ))}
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

              <FormControl size="small" sx={{ minWidth: 170 }}>
                <InputLabel id="incident-status-label">Estado</InputLabel>
                <Select
                  labelId="incident-status-label"
                  label="Estado"
                  value={filters.status}
                  onChange={(event) => setFilters((previous) => ({ ...previous, status: event.target.value }))}
                >
                  {STATUS_OPTIONS.map((option) => (
                    <MenuItem key={option.value || "all"} value={option.value}>{option.label}</MenuItem>
                  ))}
                </Select>
              </FormControl>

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

        {loading ? (
          <Card>
            <CardContent>
              <Stack alignItems="center" spacing={2} sx={{ py: 6 }}>
                <CircularProgress size={32} />
                <Typography color="text.secondary">Cargando incidencias...</Typography>
              </Stack>
            </CardContent>
          </Card>
        ) : incidents.length === 0 ? (
          <Card>
            <CardContent>
              <Stack alignItems="center" spacing={1.5} sx={{ py: 6 }}>
                <CheckCircleOutlineOutlinedIcon color="success" sx={{ fontSize: 48 }} />
                <Typography variant="h6">No hay incidencias con estos filtros</Typography>
                <Typography variant="body2" color="text.secondary" textAlign="center">
                  Cuando una paciente no pueda enviar una imagen, aparecerá aquí con el error exacto y sus referencias.
                </Typography>
                <Button variant="outlined" onClick={clearFilters}>Ver todas</Button>
              </Stack>
            </CardContent>
          </Card>
        ) : (
          <Stack spacing={2}>
            {incidents.map((incident) => renderIncident(incident))}
          </Stack>
        )}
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

          {actionState?.action?.key === "request_retry" && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Se pedirá a la aplicación de la paciente que reintente este lote en cuanto abra la app.
              No necesitas el archivo original: las imágenes siguen en su dispositivo.
            </Alert>
          )}

          {actionState?.action?.key === "manual_upload" && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              Último recurso: usa «Recargar imágenes» solo si el dispositivo perdió los archivos
              (por ejemplo, borró los datos del navegador o cambió de teléfono). Para un fallo de
              conexión, usa «Solicitar reintento».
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

      <Footer />
    </DashboardLayout>
  );
}
