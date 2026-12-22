import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import { AuthContext } from "context";
import { authenticatedFetch, getAuthToken } from "services/api-client";
import { describeFiles, discardPendingIncidentsForUpload, flushPendingIncidents, reportIncident } from "services/incident-service";
import {
  createOutboxItem,
  deleteOutboxItem,
  isRetryableFailure,
  listOutboxItems,
  nextRetryAt,
  putOutboxItem,
  updateOutboxItem,
  uploadOutboxItem,
} from "services/upload-outbox";
import { prepareCaptureFile } from "services/image-compress";
import {
  Alert, Box, Card, CardContent, Chip, CircularProgress, Dialog, DialogContent,
  DialogTitle, Divider, Grid, IconButton, Stack, TextField, Typography, Button,
} from "@mui/material";
import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import CloseOutlinedIcon from "@mui/icons-material/CloseOutlined";
import ExpandLessOutlinedIcon from "@mui/icons-material/ExpandLessOutlined";
import ExpandMoreOutlinedIcon from "@mui/icons-material/ExpandMoreOutlined";
import ZoomOutMapOutlinedIcon from "@mui/icons-material/ZoomOutMapOutlined";
import CaptureTimeline, { formatDateTime, getAnalysisStatus } from "components/CaptureTimeline";
import CaptureReadings from "components/CaptureReadings";
import ImageZoomDialog from "components/ImageZoomDialog";
import DashboardLayout from "examples/LayoutContainers/DashboardLayout";
import DashboardNavbar from "examples/Navbars/DashboardNavbar";
import Footer from "examples/Footer";
import PageHeader from "components/PageHeader";

const API_BASE = import.meta.env.VITE_AI_API_URL || "http://127.0.0.1:8000";
const MAX_FILES = 5;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

const OUTBOX_STATUS = {
  pending: { label: "Pendiente", color: "warning" },
  retrying: { label: "Esperando conexión", color: "warning" },
  blocked: { label: "Requiere atención", color: "error" },
  uploading: { label: "Enviando", color: "info" },
};

export default function PatientCapture() {
  const { user } = useContext(AuthContext);
  const patientId = user?.id || "";
  const inputRef = useRef(null);
  const filesRef = useRef([]);
  const [notes, setNotes] = useState("");
  const [files, setFiles] = useState([]);
  const [message, setMessage] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [uploaded, setUploaded] = useState([]);
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [imageUrls, setImageUrls] = useState({});
  const [imageLoading, setImageLoading] = useState("");
  const [selectedCaptureId, setSelectedCaptureId] = useState("");
  const [retryingAnalysisId, setRetryingAnalysisId] = useState("");
  const [retryAnalysisError, setRetryAnalysisError] = useState("");
  const [expandedImage, setExpandedImage] = useState(null);
  const [historyCollapsed, setHistoryCollapsed] = useState(false);
  const [relationshipStatus, setRelationshipStatus] = useState("loading");
  const [relationshipError, setRelationshipError] = useState("");
  const [outboxItems, setOutboxItems] = useState([]);
  const [outboxError, setOutboxError] = useState("");
  const [outboxBusy, setOutboxBusy] = useState(false);
  const [preparingFiles, setPreparingFiles] = useState(false);
  const syncingRef = useRef(false);
  const syncOutboxRef = useRef(null);
  const imageUrlsRef = useRef({});
  const historySeqRef = useRef(0);

  const canUpload = relationshipStatus === "active";
  const selectedCapture = history.find((capture) => capture.gridfs_id === selectedCaptureId) || null;
  const selectedStatus = getAnalysisStatus(selectedCapture?.analysis_status);
  const selectedAnalysis = selectedCapture?.analysis || null;
  const selectedHasProviderError = Boolean(
    selectedAnalysis && (selectedAnalysis.status === "provider_error" || selectedAnalysis.error_code)
  );
  const selectedPendingAnalysis = ["queued", "processing", "retrying"].includes(
    selectedCapture?.analysis_status
  );

  const loadRelationships = useCallback(async () => {
    setRelationshipStatus("loading");
    setRelationshipError("");
    const token = getAuthToken();
    if (!token) {
      setRelationshipStatus("error");
      setRelationshipError("Tu sesión no contiene un token. Inicia sesión de nuevo.");
      return;
    }

    try {
      const response = await authenticatedFetch(`${API_BASE}/patient/relationships`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.detail || `La API respondió con el estado ${response.status}.`);
      }
      setRelationshipStatus(Array.isArray(body.doctors) && body.doctors.length > 0 ? "active" : "none");
    } catch (err) {
      setRelationshipStatus("error");
      setRelationshipError(err.message || "No se pudo comprobar tu vinculación médica.");
    }
  }, []);

  useEffect(() => {
    loadRelationships();
  }, [loadRelationships]);

  useEffect(() => {
    if (!patientId) return undefined;
    let cancelled = false;

    const boot = async () => {
      await flushPendingIncidents();
      if (cancelled) return;
      await refreshOutbox();
      if (cancelled) return;
      await syncOutboxRef.current?.();
    };
    boot();

    const timer = setInterval(() => {
      syncOutboxRef.current?.();
    }, 45000);

    const handleOnline = () => {
      syncOutboxRef.current?.();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        syncOutboxRef.current?.();
      }
    };

    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [patientId]);

  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  useEffect(() => {
    imageUrlsRef.current = imageUrls;
  }, [imageUrls]);

  useEffect(() => () => {
    filesRef.current.forEach((item) => URL.revokeObjectURL(item.preview));
    Object.values(imageUrlsRef.current).forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const addFiles = async (event) => {
    const input = event.target;
    const incoming = Array.from(input.files || []);
    input.value = "";
    if (!canUpload) {
      setError("Necesitas tener un médico vinculado activo para subir nuevas capturas.");
      return;
    }
    if (!incoming.length) return;
    setError("");
    setMessage(null);

    if (filesRef.current.length + incoming.length > MAX_FILES) {
      setError("Puedes enviar un máximo de 5 imágenes por operación.");
      return;
    }

    const invalidType = incoming.find((file) => !ACCEPTED_TYPES.includes(file.type));
    if (invalidType) {
      setError("Formato no admitido. Utiliza imágenes JPG, PNG o WEBP.");
      return;
    }

    const tooLarge = incoming.find((file) => file.size > MAX_FILE_BYTES);
    if (tooLarge) {
      setError("Cada imagen debe pesar como máximo 8 MB.");
      return;
    }

    setPreparingFiles(true);
    try {
      // Las fotos grandes se reducen antes de guardarlas o enviarlas.
      const prepared = await Promise.all(
        incoming.map(async (file) => {
          const ready = await prepareCaptureFile(file);
          return { file: ready, preview: URL.createObjectURL(ready) };
        })
      );
      if (filesRef.current.length + prepared.length > MAX_FILES) {
        prepared.forEach((item) => URL.revokeObjectURL(item.preview));
        setError("Puedes enviar un máximo de 5 imágenes por operación.");
        return;
      }
      setFiles((previous) => {
        const next = [...previous, ...prepared];
        filesRef.current = next;
        return next;
      });
    } catch {
      setError("No se pudieron preparar las imágenes seleccionadas. Inténtalo de nuevo.");
    } finally {
      setPreparingFiles(false);
    }
  };

  const removeFile = (index) => {
    setFiles((previous) => {
      const removed = previous[index];
      if (removed?.preview) URL.revokeObjectURL(removed.preview);
      const next = previous.filter((_, i) => i !== index);
      filesRef.current = next;
      return next;
    });
  };

  const loadHistory = useCallback(async ({ silent = false } = {}) => {
    const id = patientId;
    if (!silent) {
      setHistoryError("");
      if (!id) {
        setHistoryError("Introduce el identificador del paciente para consultar su historial.");
        return;
      }
      const token = getAuthToken();
      if (!token) {
        setHistoryError("Tu sesión no contiene un token. Inicia sesión de nuevo.");
        return;
      }
      setHistoryLoading(true);
    } else {
      if (!id) return;
      if (!getAuthToken()) return;
    }

    const seq = historySeqRef.current + 1;
    historySeqRef.current = seq;
    try {
      const response = await authenticatedFetch(
        `${API_BASE}/patient-captures/${encodeURIComponent(id)}`
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.detail || `La API respondió con el estado ${response.status}.`);
      }
      // Solo la consulta más reciente actualiza el historial.
      if (seq === historySeqRef.current) {
        setHistory(Array.isArray(body.captures) ? body.captures : []);
      }
    } catch (err) {
      if (!silent && seq === historySeqRef.current) {
        setHistoryError(err.message || "No se pudo consultar el historial.");
        setHistory([]);
      }
    } finally {
      if (!silent) setHistoryLoading(false);
    }
  }, [patientId]);

  // Al abrir la pantalla se muestra el historial sin obligar a pulsar el botón.
  useEffect(() => {
    if (!patientId) return;
    loadHistory({ silent: true });
  }, [patientId, loadHistory]);

  // Mientras haya capturas en cola o analizándose, actualizar el estado solo.
  const hasPendingAnalysis = history.some((capture) =>
    ["queued", "processing", "retrying"].includes(capture?.analysis_status)
  );
  useEffect(() => {
    if (!patientId || !hasPendingAnalysis) return undefined;
    const timer = setInterval(() => {
      loadHistory({ silent: true });
    }, 5000);
    return () => clearInterval(timer);
  }, [patientId, hasPendingAnalysis, loadHistory]);

  // Reintenta automáticamente la bandeja en cuanto vence el próximo intento,
  // sin esperar al ciclo de 45 segundos.
  useEffect(() => {
    const scheduled = outboxItems.filter(
      (item) => item.status !== "blocked" && item.next_retry_at
    );
    if (!scheduled.length) return undefined;
    const now = Date.now();
    const nextTimes = scheduled.map((item) => {
      const value = new Date(item.next_retry_at).getTime();
      return Number.isFinite(value) ? value : now + 10_000;
    });
    const delay = Math.max(1000, Math.min(Math.min(...nextTimes) - now, 5 * 60_000)) + 300;
    const timer = setTimeout(() => {
      syncOutboxRef.current?.();
    }, delay);
    return () => clearTimeout(timer);
  }, [outboxItems]);

  const refreshOutbox = useCallback(async () => {
    if (!patientId) {
      setOutboxItems([]);
      return [];
    }
    try {
      const items = await listOutboxItems(patientId);
      setOutboxItems(items);
      return items;
    } catch (err) {
      // La bandeja local es una comodidad (evita perder el envío si falla la
      // red), no un requisito para subir. Si el navegador la bloquea, se omite
      // sin mostrar un error técnico alarmante.
      console.warn("No se pudo consultar la bandeja local de envíos:", err);
      setOutboxItems([]);
      return [];
    }
  }, [patientId]);

  const reportOutboxFailure = async (item, result, attempts, retryable, retryAt) => {
    const status = Number(result.status || 0);
    await reportIncident({
      plugin: "patient_capture",
      type: "upload_failed",
      error: {
        message: result.error || "No se pudo enviar el lote de imágenes.",
        detail:
          [result.technical_error, result.body?.detail].filter(Boolean).join(" | ") ||
          result.error ||
          "",
        status: status || null,
        code: status ? `http_${status}` : "network_error",
      },
      patient: { id: item.patient_id, name: item.patient_name || "" },
      context: {
        phase: "device_outbox",
        client_upload_id: item.id,
        auto_retry: retryable,
        attempts,
        next_retry_at: retryable ? retryAt : null,
        notes: item.notes || "",
        files: describeFiles(item.files),
        relationship_status: relationshipStatus,
        page: typeof window !== "undefined" ? window.location.pathname : "",
        user_agent: typeof navigator !== "undefined" ? navigator.userAgent : "",
      },
      source: "patient-capture-outbox",
    });
  };

  const syncOutboxItem = async (item) => {
    await updateOutboxItem(item.id, {
      status: "uploading",
      next_retry_at: null,
      last_attempt_at: new Date().toISOString(),
    }).catch(() => null);

    const result = await uploadOutboxItem(item, API_BASE);

    if (result.ok) {
      await deleteOutboxItem(item.id).catch(() => null);
      discardPendingIncidentsForUpload(item.id);
      return { ok: true, result };
    }

    const attempts = Number(item.attempts || 0) + 1;
    const retryable = isRetryableFailure(result.status);
    const retryAt = retryable ? nextRetryAt(attempts) : null;

    await updateOutboxItem(item.id, {
      status: retryable ? "retrying" : "blocked",
      attempts,
      last_error: result.error || "No se pudo enviar el lote.",
      last_status: result.status || null,
      next_retry_at: retryAt,
      last_attempt_at: new Date().toISOString(),
      blocked_reason: retryable ? "" : "permanent",
    }).catch(() => null);

    await reportOutboxFailure(item, result, attempts, retryable, retryAt);
    return { ok: false, result, attempts, retryable, retryAt };
  };

  const syncOutbox = async ({ force = false, ids = null } = {}) => {
    if (!patientId || syncingRef.current) return 0;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      await refreshOutbox();
      return 0;
    }

    syncingRef.current = true;
    setOutboxBusy(true);
    let synced = 0;

    try {
      // Primero se envían las incidencias en cola para que, si la subida
      // termina bien, el backend pueda resolverlas automáticamente.
      await flushPendingIncidents();
      const items = await listOutboxItems(patientId);
      setOutboxItems(items);
      const now = Date.now();
      const idSet = Array.isArray(ids) ? new Set(ids) : null;
      const targets = items.filter((item) => {
        if (idSet) return idSet.has(item.id);
        if (!force && item.status === "blocked") return false;
        const retryAt = item.next_retry_at ? new Date(item.next_retry_at).getTime() : 0;
        return force || !retryAt || retryAt <= now;
      });

      for (const item of targets) {
        if (typeof navigator !== "undefined" && navigator.onLine === false) break;
        const outcome = await syncOutboxItem(item);
        if (outcome.ok) synced += 1;
      }

      if (synced > 0) {
        setError("");
        setOutboxError("");
        setMessage(
          synced === 1
            ? "1 envío pendiente se sincronizó correctamente."
            : `${synced} envíos pendientes se sincronizaron correctamente.`
        );
        await loadHistory({ silent: true });
      }
      await flushPendingIncidents();
      await refreshOutbox();
    } catch (err) {
      // Un fallo de IndexedDB no debe tapar el resultado de una subida directa.
      console.warn("No se pudo sincronizar la bandeja local de envíos:", err);
    } finally {
      syncingRef.current = false;
      setOutboxBusy(false);
    }

    return synced;
  };

  const removeOutboxItem = async (item) => {
    if (typeof window === "undefined") return;
    const confirmed = window.confirm(
      "¿Eliminar este envío pendiente de este dispositivo? Si aún no llegó al servidor, no se podrá recuperar."
    );
    if (!confirmed) return;
    try {
      await deleteOutboxItem(item.id);
      await refreshOutbox();
    } catch (err) {
      console.warn("No se pudo eliminar el envío pendiente de la bandeja local:", err);
      setOutboxError("No se pudo eliminar el envío pendiente de este dispositivo. Inténtalo de nuevo.");
    }
  };

  syncOutboxRef.current = syncOutbox;

  const toggleImage = async (capture) => {
    const id = capture.gridfs_id;
    if (imageUrls[id]) {
      URL.revokeObjectURL(imageUrls[id]);
      setImageUrls((previous) => {
        const next = { ...previous };
        delete next[id];
        return next;
      });
      return;
    }

    const token = getAuthToken();
    if (!token) {
      setHistoryError("Tu sesión no contiene un token. Inicia sesión de nuevo.");
      return;
    }
    setHistoryError("");
    setImageLoading(id);
    try {
      const url = `${API_BASE}/patient-captures/${encodeURIComponent(capture.patient_id)}/${encodeURIComponent(id)}/image`;
      const response = await authenticatedFetch(url);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail || `No se pudo recuperar la imagen (HTTP ${response.status}).`);
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      setImageUrls((previous) => {
        if (previous[id]) URL.revokeObjectURL(previous[id]);
        return { ...previous, [id]: objectUrl };
      });
    } catch (err) {
      setHistoryError(err.message || "No se pudo recuperar la imagen.");
    } finally {
      setImageLoading("");
    }
  };

  const openCaptureDetail = (capture) => {
    setRetryAnalysisError("");
    setSelectedCaptureId(capture.gridfs_id);
    if (!imageUrls[capture.gridfs_id]) toggleImage(capture);
  };

  const closeCaptureDetail = () => {
    setRetryAnalysisError("");
    setSelectedCaptureId("");
  };

  const retryCaptureAnalysis = async (capture) => {
    if (!capture) return;
    setRetryAnalysisError("");
    setRetryingAnalysisId(capture.gridfs_id);
    try {
      const response = await authenticatedFetch(
        `${API_BASE}/patient-captures/${encodeURIComponent(capture.patient_id)}/${encodeURIComponent(capture.gridfs_id)}/reanalyze`,
        { method: "POST" }
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.detail || `No se pudo reintentar el análisis (HTTP ${response.status}).`);
      }
      setHistoryError("");
      setMessage("Análisis reenviado. El estado se actualizará automáticamente cuando esté listo.");
      await loadHistory({ silent: true });
    } catch (err) {
      setRetryAnalysisError(err.message || "No se pudo reintentar el análisis. Inténtalo de nuevo.");
    } finally {
      setRetryingAnalysisId("");
    }
  };

  const openExpandedImage = (capture) => {
    const url = capture ? imageUrls[capture.gridfs_id] : null;
    if (!url) return;
    setExpandedImage({ url, name: capture.original_filename || "Captura del paciente" });
  };

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    setMessage(null);
    setUploaded([]);
    setOutboxError("");

    if (!canUpload) {
      setError(
        relationshipStatus === "none"
          ? "Necesitas tener al menos un médico vinculado activo para subir nuevas capturas."
          : "No se ha podido comprobar tu vinculación médica. Inténtalo de nuevo."
      );
      return;
    }

    if (!patientId) {
      setError("No se pudo identificar tu cuenta. Cierra sesión e inicia sesión de nuevo.");
      return;
    }
    if (!files.length) {
      setError("Selecciona al menos una imagen.");
      return;
    }

    const token = getAuthToken();
    if (!token) {
      setError("Tu sesión no contiene un token. Cierra sesión e inicia sesión de nuevo.");
      return;
    }

    const outboxItem = createOutboxItem({
      patientId,
      patientName: user?.name || "",
      notes: notes.trim(),
      files: files.map((item) => item.file),
    });

    // Guardar la copia local es opcional: si el navegador tiene IndexedDB
    // restringido o sin cuota, el envío directo se intenta igualmente y no se
    // muestra un error alarmante si el servidor confirma la subida.
    let storedOnDevice = false;
    try {
      await putOutboxItem(outboxItem);
      storedOnDevice = true;
      setOutboxItems(await listOutboxItems(patientId));
    } catch (err) {
      storedOnDevice = false;
      console.warn("No se pudo guardar la copia local del envío:", err);
    }

    setLoading(true);
    syncingRef.current = true;
    setOutboxBusy(true);
    try {
      const outcome = await syncOutboxItem(outboxItem);
      if (outcome.ok) {
        const body = outcome.result.body || {};
        setUploaded(Array.isArray(body.captures) ? body.captures : []);
        setMessage(body.message || "Imágenes enviadas correctamente.");
        setError("");
        setOutboxError("");
        setFiles([]);
        filesRef.current = [];
        setNotes("");
        await loadHistory({ silent: true });
        await flushPendingIncidents();
      } else {
        const baseMessage = outcome.result.error || "No se pudo conectar con el servidor.";
        setError(
          storedOnDevice
            ? `${baseMessage} La imagen quedó guardada en este dispositivo y se reintentará automáticamente.`
            : `${baseMessage} La selección sigue en pantalla; vuelve a pulsar «Enviar» para reintentarlo.`
        );
        if (storedOnDevice) {
          setFiles([]);
          filesRef.current = [];
          setNotes("");
        }
      }
      await refreshOutbox();
    } finally {
      syncingRef.current = false;
      setOutboxBusy(false);
      setLoading(false);
    }
  };

  return (
    <DashboardLayout>
      <DashboardNavbar />
      <Box py={{ xs: 2, md: 4 }}>
        <Grid container spacing={3} justifyContent="center">
          <Grid item xs={12} lg={9}>
            <PageHeader
              icon={<CloudUploadOutlinedIcon />}
              title="Captura de datos del paciente"
              subtitle="Adjunta imágenes del smartwatch como si compartieras fotos en un chat."
            />
            <Card>
              <CardContent sx={{ p: { xs: 2, md: 4 } }}>

                {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
                {message && <Alert severity="success" sx={{ mb: 2 }}>{message}</Alert>}
                {relationshipStatus === "loading" && (
                  <Alert severity="info" sx={{ mb: 2 }}>
                    Comprobando si tienes un médico vinculado...
                  </Alert>
                )}
                {relationshipStatus === "none" && (
                  <Alert
                    severity="warning"
                    sx={{ mb: 2 }}
                    action={<Button color="inherit" size="small" onClick={loadRelationships}>Comprobar de nuevo</Button>}
                  >
                    Para enviar nuevas capturas necesitas tener al menos un médico vinculado con una asignación activa.
                    Puedes vincular tu cuenta desde «Mi embarazo» utilizando el código que te proporcione tu médico.
                  </Alert>
                )}
                {relationshipStatus === "error" && (
                  <Alert
                    severity="error"
                    sx={{ mb: 2 }}
                    action={<Button color="inherit" size="small" onClick={loadRelationships}>Reintentar</Button>}
                  >
                    No se pudo verificar tu vinculación médica. Por seguridad, la subida permanece deshabilitada.
                    {relationshipError ? ` ${relationshipError}` : ""}
                  </Alert>
                )}
                {canUpload && (
                  <Alert severity="success" sx={{ mb: 2 }}>
                    Tienes un médico vinculado activo. Puedes enviar nuevas capturas.
                  </Alert>
                )}

                {outboxError && (
                  <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setOutboxError("")}>
                    {outboxError}
                  </Alert>
                )}

                {outboxItems.length > 0 && (
                  <Alert severity="info" sx={{ mb: 2 }}>
                    <Typography variant="subtitle2" fontWeight={700}>
                      {outboxItems.length === 1
                        ? "1 envío pendiente guardado en este dispositivo"
                        : `${outboxItems.length} envíos pendientes guardados en este dispositivo`}
                    </Typography>
                    <Typography variant="body2">
                      Las imágenes están a salvo en este navegador y se enviarán solas al recuperar la conexión.
                      No necesitas volver a seleccionarlas.
                    </Typography>
                    <Stack spacing={1.25} sx={{ mt: 1.5 }}>
                      {outboxItems.map((item) => {
                        const statusMeta = OUTBOX_STATUS[item.status] || OUTBOX_STATUS.pending;
                        return (
                          <Box
                            key={item.id}
                            sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2, p: 1.25 }}
                          >
                            <Stack
                              direction={{ xs: "column", sm: "row" }}
                              spacing={1}
                              alignItems={{ xs: "stretch", sm: "center" }}
                              justifyContent="space-between"
                            >
                              <Box sx={{ minWidth: 0 }}>
                                <Typography variant="body2" fontWeight={700}>
                                  {item.files?.length || 0} imagen(es) · {formatDateTime(item.created_at)}
                                </Typography>
                                <Typography variant="caption" color="text.secondary" display="block" sx={{ wordBreak: "break-word" }}>
                                  {item.files?.map((file) => file.name).join(", ") || "Capturas pendientes"}
                                </Typography>
                              </Box>
                              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                                <Chip size="small" color={statusMeta.color} label={statusMeta.label} />
                                <Button
                                  size="small"
                                  variant="outlined"
                                  disabled={outboxBusy}
                                  onClick={() => syncOutbox({ force: true, ids: [item.id] })}
                                >
                                  Reintentar ahora
                                </Button>
                                <Button
                                  size="small"
                                  color="error"
                                  disabled={outboxBusy}
                                  onClick={() => removeOutboxItem(item)}
                                >
                                  Eliminar
                                </Button>
                              </Stack>
                            </Stack>
                            {item.attempts > 0 && (
                              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.75 }}>
                                Intentos: {item.attempts}
                                {item.last_status ? ` · Último estado HTTP: ${item.last_status}` : ""}
                              </Typography>
                            )}
                            {item.last_error && (
                              <Typography variant="caption" color="error.main" display="block" sx={{ mt: 0.25, wordBreak: "break-word" }}>
                                {item.last_error}
                              </Typography>
                            )}
                            {item.status !== "blocked" && item.next_retry_at && (
                              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
                                Próximo intento automático: {formatDateTime(item.next_retry_at)}
                              </Typography>
                            )}
                            {item.status === "blocked" && (
                              <Typography variant="caption" color="warning.main" display="block" sx={{ mt: 0.25 }}>
                                {item.last_status === 401 || item.last_status === 403
                                  ? "Tu sesión venció. Inicia sesión de nuevo y pulsa «Reintentar ahora»."
                                  : "Este envío no puede completarse automáticamente. Elimínalo y vuelve a seleccionar las imágenes si el problema continúa."}
                              </Typography>
                            )}
                          </Box>
                        );
                      })}
                    </Stack>
                    <Button
                      size="small"
                      variant="text"
                      sx={{ mt: 1 }}
                      disabled={outboxBusy}
                      onClick={() => syncOutbox({ force: true })}
                    >
                      {outboxBusy ? "Sincronizando..." : "Reintentar todos ahora"}
                    </Button>
                  </Alert>
                )}

                <form onSubmit={submit}>
                  <Grid container spacing={2}>
                    <Grid item xs={12}>
                      <Alert severity="info">Las capturas se asociarán automáticamente a tu cuenta ({user?.name || user?.email || "usuario autenticado"}).</Alert>
                    </Grid>
                    <Grid item xs={12}>
                      <TextField
                        label="Nota de la captura (opcional)"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        fullWidth multiline minRows={2} disabled={!canUpload} inputProps={{ maxLength: 1000 }}
                      />
                    </Grid>
                  </Grid>

                  <input
                    ref={inputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    hidden
                    disabled={!canUpload}
                    onChange={addFiles}
                  />

                  <Button
                    fullWidth
                    variant="outlined"
                    startIcon={<CloudUploadOutlinedIcon />}
                    onClick={() => inputRef.current?.click()}
                    disabled={!canUpload || loading || preparingFiles}
                    sx={{ mt: 3, py: 2, borderStyle: "dashed", borderWidth: 2 }}
                  >
                    {preparingFiles
                      ? "Preparando imágenes..."
                      : "Seleccionar imágenes desde el móvil o el ordenador"}
                  </Button>
                  <Stack direction="row" spacing={1} alignItems="center" mt={1}>
                    <ImageOutlinedIcon fontSize="small" color="action" />
                    <Typography variant="caption" color="text.secondary">
                      JPG, PNG o WEBP · Hasta 5 imágenes · Máximo 8 MB por imagen
                    </Typography>
                  </Stack>

                  {files.length > 0 && (
                    <Grid container spacing={2} sx={{ mt: 1 }}>
                      {files.map((item, index) => (
                        <Grid item xs={6} sm={4} md={3} key={`${item.file.name}-${item.file.lastModified}-${index}`}>
                          <Card variant="outlined">
                            <img
                              src={item.preview}
                              alt={item.file.name}
                              style={{ width: "100%", height: 130, objectFit: "cover", display: "block" }}
                            />
                            <CardContent sx={{ p: 1.5 }}>
                              <Typography variant="caption" noWrap display="block" title={item.file.name}>
                                {item.file.name}
                              </Typography>
                              <Chip size="small" label={`${(item.file.size / 1024 / 1024).toFixed(2)} MB`} sx={{ mt: 1 }} />
                              <IconButton aria-label="Eliminar imagen" color="error" size="small" onClick={() => removeFile(index)} sx={{ float: "right" }}>
                                <DeleteOutlineIcon fontSize="small" />
                              </IconButton>
                            </CardContent>
                          </Card>
                        </Grid>
                      ))}
                    </Grid>
                  )}

                  <Button
                    type="submit"
                    variant="contained"
                    fullWidth
                    disabled={!canUpload || loading || preparingFiles}
                    startIcon={
                      loading || preparingFiles ? (
                        <CircularProgress size={18} color="inherit" />
                      ) : (
                        <CloudUploadOutlinedIcon />
                      )
                    }
                    sx={{ mt: 3, py: 1.5 }}
                  >
                    {loading
                      ? "Enviando imágenes..."
                      : preparingFiles
                        ? "Preparando imágenes..."
                        : `Enviar ${files.length || ""} imagen(es)`}
                  </Button>
                </form>

                <Divider sx={{ my: 4 }} />
                <Stack direction={{ xs: "column", sm: "row" }} spacing={2} alignItems={{ xs: "stretch", sm: "center" }} justifyContent="space-between">
                  <div>
                    <Typography variant="h6" fontWeight={600}>Historial de capturas</Typography>
                    <Typography variant="body2" color="text.secondary">
                      Consulta los metadatos e imágenes que has registrado desde tu cuenta.
                    </Typography>
                  </div>
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap justifyContent={{ xs: "flex-start", sm: "flex-end" }}>
                    {history.length > 0 && (
                      <Button
                        size="small"
                        variant="text"
                        onClick={() => setHistoryCollapsed((value) => !value)}
                        startIcon={historyCollapsed ? <ExpandMoreOutlinedIcon /> : <ExpandLessOutlinedIcon />}
                      >
                        {historyCollapsed ? "Mostrar capturas" : "Ocultar capturas"}
                      </Button>
                    )}
                    <Button
                      variant="outlined"
                      onClick={() => loadHistory()}
                      disabled={historyLoading}
                      startIcon={historyLoading ? <CircularProgress size={16} /> : <ImageOutlinedIcon />}
                    >
                      {historyLoading ? "Consultando..." : "Consultar historial"}
                    </Button>
                  </Stack>
                </Stack>
                {historyError && <Alert severity="error" sx={{ mt: 2 }}>{historyError}</Alert>}
                {!historyLoading && history.length === 0 && !historyError && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                    Pulsa «Consultar historial» para ver las capturas asociadas a tu cuenta.
                  </Typography>
                )}
                {history.length > 0 && historyCollapsed && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                    Historial oculto · {history.length} {history.length === 1 ? "captura" : "capturas"}. Pulsa «Mostrar capturas» para volver a verlo.
                  </Typography>
                )}
                {history.length > 0 && !historyCollapsed && (
                  <Box sx={{ mt: 2 }}>
                    <CaptureTimeline
                      captures={history}
                      actionLabel="Ver detalle"
                      onSelect={openCaptureDetail}
                      emptyMessage="Todavía no has registrado capturas."
                    />
                  </Box>
                )}

                {uploaded.length > 0 && (
                  <Alert severity="info" sx={{ mt: 3 }}>
                    <Typography variant="subtitle2">Capturas registradas</Typography>
                    {uploaded.map((item) => (
                      <Typography variant="body2" key={item.id}>
                        {item.filename} — {(item.size_bytes / 1024).toFixed(0)} KB
                      </Typography>
                    ))}
                    <Typography variant="caption" display="block" sx={{ mt: 1 }}>
                      Las imágenes se guardaron en MongoDB GridFS y los metadatos quedaron asociados a tu cuenta.
                    </Typography>
                  </Alert>
                )}
              </CardContent>
            </Card>
          </Grid>
        </Grid>
      </Box>

      <Dialog
        open={Boolean(selectedCapture)}
        onClose={closeCaptureDetail}
        fullWidth
        maxWidth="sm"
        aria-labelledby="patient-capture-detail-title"
      >
        <DialogTitle
          id="patient-capture-detail-title"
          sx={{ display: "flex", alignItems: "flex-start", gap: 1, pr: 1 }}
        >
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="subtitle1" fontWeight={700} sx={{ overflowWrap: "anywhere" }}>
              {selectedCapture?.original_filename || "Captura"}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {formatDateTime(selectedCapture?.uploaded_at)}
            </Typography>
          </Box>
          <IconButton size="small" aria-label="Cerrar detalle" onClick={closeCaptureDetail}>
            <CloseOutlinedIcon fontSize="small" />
          </IconButton>
        </DialogTitle>

        <DialogContent dividers>
          {selectedCapture && (
            <Stack spacing={2}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                <Chip size="small" color={selectedStatus.color} label={selectedStatus.label} />
                <Typography variant="caption" color="text.secondary">
                  {Number(selectedCapture.size_bytes || 0).toLocaleString()} bytes ·{" "}
                  {selectedCapture.content_type || "tipo desconocido"}
                </Typography>
              </Stack>

              {imageUrls[selectedCapture.gridfs_id] ? (
                <Box>
                  <Box
                    component="img"
                    src={imageUrls[selectedCapture.gridfs_id]}
                    alt={selectedCapture.original_filename || "Captura del paciente"}
                    onClick={() => openExpandedImage(selectedCapture)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        openExpandedImage(selectedCapture);
                      }
                    }}
                    sx={{
                      width: "100%",
                      maxHeight: 380,
                      objectFit: "contain",
                      display: "block",
                      borderRadius: 2,
                      bgcolor: "action.hover",
                      cursor: "zoom-in",
                      transition: "opacity 0.2s ease",
                      "&:hover": { opacity: 0.92 },
                      "&:focus-visible": { outline: "2px solid", outlineColor: "info.main", outlineOffset: 2 },
                    }}
                  />
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap mt={1}>
                    <Button
                      size="small"
                      startIcon={<ZoomOutMapOutlinedIcon />}
                      onClick={() => openExpandedImage(selectedCapture)}
                    >
                      Ampliar imagen
                    </Button>
                    <Button
                      size="small"
                      variant="text"
                      onClick={() => toggleImage(selectedCapture)}
                    >
                      Ocultar imagen
                    </Button>
                  </Stack>
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                    Toca o haz clic en la imagen para ampliarla hasta 8×.
                  </Typography>
                </Box>
              ) : (
                <Button
                  variant="outlined"
                  disabled={imageLoading === selectedCapture.gridfs_id}
                  onClick={() => toggleImage(selectedCapture)}
                  startIcon={
                    imageLoading === selectedCapture.gridfs_id
                      ? <CircularProgress size={16} />
                      : <ImageOutlinedIcon />
                  }
                >
                  {imageLoading === selectedCapture.gridfs_id ? "Cargando imagen..." : "Ver imagen"}
                </Button>
              )}

              <Box>
                <Typography variant="subtitle2" fontWeight={700} mb={1}>
                  Mediciones extraídas
                </Typography>
                {selectedHasProviderError ? (
                  <>
                    <Alert severity={selectedPendingAnalysis ? "info" : "warning"}>
                      <Typography variant="body2">
                        {selectedAnalysis?.error_message || "El análisis no se pudo completar por un problema temporal del servicio."}
                      </Typography>
                      <Typography variant="body2" sx={{ mt: 0.5 }}>
                        {selectedCapture.analysis_status === "retrying"
                          ? `Se reintentará automáticamente${selectedAnalysis?.next_retry_at ? ` a las ${formatDateTime(selectedAnalysis.next_retry_at)}` : ""}.`
                          : selectedPendingAnalysis
                            ? "El análisis está en curso. El estado se actualizará automáticamente."
                            : selectedAnalysis?.can_retry
                              ? "El servicio de análisis no está disponible en este momento. Puedes reintentarlo ahora."
                              : "No se pudo completar el análisis automático de esta captura."}
                      </Typography>
                    </Alert>
                    {selectedCapture.analysis_status === "analysis_failed" && selectedAnalysis?.can_retry && (
                      <Button
                        size="small"
                        variant="outlined"
                        sx={{ mt: 1 }}
                        disabled={retryingAnalysisId === selectedCapture.gridfs_id}
                        startIcon={
                          retryingAnalysisId === selectedCapture.gridfs_id
                            ? <CircularProgress size={16} />
                            : undefined
                        }
                        onClick={() => retryCaptureAnalysis(selectedCapture)}
                      >
                        {retryingAnalysisId === selectedCapture.gridfs_id ? "Reintentando..." : "Reintentar análisis"}
                      </Button>
                    )}
                    {retryAnalysisError && (
                      <Alert severity="error" sx={{ mt: 1 }}>{retryAnalysisError}</Alert>
                    )}
                  </>
                ) : selectedAnalysis?.readings ? (
                  <>
                    <CaptureReadings readings={selectedAnalysis.readings} />
                    <Alert severity="info" sx={{ mt: 1 }}>
                      Estos valores se extraen automáticamente de la imagen y no constituyen un diagnóstico.
                    </Alert>
                  </>
                ) : selectedPendingAnalysis ? (
                  <Typography variant="body2" color="text.secondary">
                    El análisis está en curso; las mediciones aparecerán aquí automáticamente.
                  </Typography>
                ) : selectedCapture.analysis_status === "analysis_failed" ? (
                  <Typography variant="body2" color="text.secondary">
                    No hay mediciones disponibles porque el análisis no se completó.
                  </Typography>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    Todavía no hay mediciones disponibles para esta captura.
                  </Typography>
                )}
              </Box>

              {selectedCapture.analysis?.review_reasons?.length > 0 && (
                <Alert severity="warning">
                  <Typography variant="subtitle2" gutterBottom>
                    Motivos de revisión
                  </Typography>
                  {selectedCapture.analysis.review_reasons.map((reason, index) => (
                    <Typography key={index} variant="body2">
                      • {reason}
                    </Typography>
                  ))}
                </Alert>
              )}

              {selectedCapture.notes && (
                <Box>
                  <Typography variant="subtitle2" fontWeight={700} mb={0.5}>
                    Nota de la captura
                  </Typography>
                  <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
                    {selectedCapture.notes}
                  </Typography>
                </Box>
              )}
            </Stack>
          )}
        </DialogContent>
      </Dialog>

      <ImageZoomDialog
        open={Boolean(expandedImage)}
        image={expandedImage}
        onClose={() => setExpandedImage(null)}
        title="Captura del paciente"
      />

      <Footer />
    </DashboardLayout>
  );
}
