import { useCallback, useEffect, useRef, useState } from "react";
import { authenticatedFetch, getAuthToken } from "services/api-client";
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress,
  Dialog, DialogContent, DialogTitle, Grid, IconButton, Slider, Stack, TextField, Typography,
} from "@mui/material";
import ContentCopyOutlinedIcon from "@mui/icons-material/ContentCopyOutlined";
import PersonAddAlt1OutlinedIcon from "@mui/icons-material/PersonAddAlt1Outlined";
import RefreshOutlinedIcon from "@mui/icons-material/Refresh";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import CloseOutlinedIcon from "@mui/icons-material/CloseOutlined";
import ZoomOutMapOutlinedIcon from "@mui/icons-material/ZoomOutMapOutlined";
import ExpandLessOutlinedIcon from "@mui/icons-material/ExpandLessOutlined";
import ExpandMoreOutlinedIcon from "@mui/icons-material/ExpandMoreOutlined";
import MedicalServicesOutlinedIcon from "@mui/icons-material/MedicalServicesOutlined";
import RestartAltOutlinedIcon from "@mui/icons-material/RestartAltOutlined";
import ZoomInOutlinedIcon from "@mui/icons-material/ZoomInOutlined";
import ZoomOutOutlinedIcon from "@mui/icons-material/ZoomOutOutlined";
import useMediaQuery from "@mui/material/useMediaQuery";
import CaptureTimeline, { formatDateTime, getAnalysisStatus } from "components/CaptureTimeline";
import CaptureReadings from "components/CaptureReadings";
import CaptureAnalysisPanel from "layouts/doctor-dashboard/CaptureAnalysisPanel";
import PageHeader from "components/PageHeader";
import DashboardLayout from "examples/LayoutContainers/DashboardLayout";
import DashboardNavbar from "examples/Navbars/DashboardNavbar";
import Footer from "examples/Footer";

const API_BASE = import.meta.env.VITE_AI_API_URL || "http://127.0.0.1:8000";
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 8;
const ZOOM_STEP = 0.5;

async function api(path, options = {}) {
  const response = await authenticatedFetch(`${API_BASE}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail || body.message || `Error HTTP ${response.status}`);
  return body;
}

export default function DoctorDashboard() {
  const [patients, setPatients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [generatedCode, setGeneratedCode] = useState(null);
  const [forms, setForms] = useState({});
  const [capturesByPatient, setCapturesByPatient] = useState({});
  const [captureLoading, setCaptureLoading] = useState("");
  const [captureImageUrls, setCaptureImageUrls] = useState({});
  const [captureImageLoading, setCaptureImageLoading] = useState("");
  const [expandedImage, setExpandedImage] = useState(null);
  const [imageZoom, setImageZoom] = useState(1);
  const [hiddenCaptures, setHiddenCaptures] = useState({});
  const [selectedPatientId, setSelectedPatientId] = useState("");
  const [selectedCaptureId, setSelectedCaptureId] = useState("");
  const isMobile = useMediaQuery("(max-width:600px)");
  const captureImageUrlsRef = useRef({});

  const selectedCapture = selectedCaptureId
    ? (capturesByPatient[selectedPatientId] || []).find(
        (item) => item.gridfs_id === selectedCaptureId
      ) || null
    : null;
  const selectedStatus = getAnalysisStatus(selectedCapture?.analysis_status);

  const clampZoom = (value) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
  const openExpandedImage = (payload) => {
    setImageZoom(1);
    setExpandedImage(payload);
  };
  const closeExpandedImage = () => {
    setExpandedImage(null);
    setImageZoom(1);
  };
  const zoomIn = () => setImageZoom((value) => clampZoom(value + ZOOM_STEP));
  const zoomOut = () => setImageZoom((value) => clampZoom(value - ZOOM_STEP));
  const toggleCaptures = (patientId) => setHiddenCaptures((previous) => ({
    ...previous,
    [patientId]: !previous[patientId],
  }));

  const loadPatients = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api("/doctor/patients");
      setPatients(data.patients || []);
      setForms(Object.fromEntries((data.patients || []).map((p) => [p.patient_id, {
        due_date: p.pregnancy?.due_date || "",
        gestational_week: p.pregnancy?.gestational_week ?? "",
      }])));
    } catch (err) {
      setError(err.message || "No se pudo cargar la lista de pacientes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadPatients(); }, [loadPatients]);

  const createCode = async () => {
    setBusy(true); setError(""); setNotice(""); setGeneratedCode(null);
    try {
      const result = await api("/doctor/linking-codes", { method: "POST" });
      setGeneratedCode(result);
      setNotice("Código creado. Compártelo con la paciente; solo puede utilizarse una vez.");
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const updateField = (patientId, field, value) => {
    setForms((previous) => ({
      ...previous,
      [patientId]: { ...(previous[patientId] || {}), [field]: value },
    }));
  };

  const savePregnancy = async (patientId) => {
    const form = forms[patientId] || {};
    if (!form.due_date || form.gestational_week === "" || Number(form.gestational_week) < 0 || Number(form.gestational_week) > 42) {
      setError("Completa la fecha probable de parto y una semana gestacional entre 0 y 42.");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/doctor/patients/${encodeURIComponent(patientId)}/pregnancy`, {
        method: "PUT",
        body: JSON.stringify({ due_date: form.due_date, gestational_week: Number(form.gestational_week) }),
      });
      setNotice("Datos del embarazo actualizados.");
      await loadPatients();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const loadCaptures = async (patientId) => {
    setCaptureLoading(patientId); setError("");
    try {
      const data = await api(`/patient-captures/${encodeURIComponent(patientId)}`);
      setCapturesByPatient((previous) => ({ ...previous, [patientId]: data.captures || [] }));
      setHiddenCaptures((previous) => ({ ...previous, [patientId]: false }));
    } catch (err) { setError(err.message || "No se pudieron consultar las capturas."); }
    finally { setCaptureLoading(""); }
  };

  const syncCapture = useCallback((patientId, updatedCapture) => {
    if (!updatedCapture) return;
    setCapturesByPatient((previous) => ({
      ...previous,
      [patientId]: (previous[patientId] || []).map((item) => (
        item.gridfs_id === updatedCapture.gridfs_id ? { ...item, ...updatedCapture } : item
      )),
    }));
  }, []);

  const toggleCaptureImage = async (capture) => {
    const imageId = capture.gridfs_id;
    if (captureImageUrls[imageId]) {
      URL.revokeObjectURL(captureImageUrls[imageId]);
      setCaptureImageUrls((previous) => {
        const next = { ...previous };
        delete next[imageId];
        return next;
      });
      return;
    }

    const token = getAuthToken();
    if (!token) {
      setError("Tu sesión no contiene un token. Inicia sesión de nuevo.");
      return;
    }

    setError("");
    setCaptureImageLoading(imageId);
    try {
      const url = `${API_BASE}/patient-captures/${encodeURIComponent(capture.patient_id)}/${encodeURIComponent(imageId)}/image`;
      const response = await authenticatedFetch(url);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail || `No se pudo recuperar la imagen (HTTP ${response.status}).`);
      }
      const objectUrl = URL.createObjectURL(await response.blob());
      setCaptureImageUrls((previous) => {
        if (previous[imageId]) URL.revokeObjectURL(previous[imageId]);
        return { ...previous, [imageId]: objectUrl };
      });
    } catch (err) {
      setError(err.message || "No se pudo recuperar la imagen original.");
    } finally {
      setCaptureImageLoading("");
    }
  };

  const openCaptureDetail = (patientId, capture) => {
    setSelectedPatientId(patientId);
    setSelectedCaptureId(capture.gridfs_id);
    if (!captureImageUrls[capture.gridfs_id]) toggleCaptureImage(capture);
  };

  const closeCaptureDetail = () => {
    setSelectedPatientId("");
    setSelectedCaptureId("");
  };

  useEffect(() => {
    captureImageUrlsRef.current = captureImageUrls;
  }, [captureImageUrls]);

  useEffect(() => () => {
    Object.values(captureImageUrlsRef.current).forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const deactivate = async (patientId) => {
    if (!window.confirm("¿Desactivar la vinculación con esta paciente? El historial se conservará.")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/doctor/patients/${encodeURIComponent(patientId)}/assignment`, { method: "DELETE" });
      setNotice("Vinculación desactivada. El historial se conserva.");
      await loadPatients();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const copyCode = async () => {
    if (!generatedCode?.code) return;
    try { await navigator.clipboard.writeText(generatedCode.code); setNotice("Código copiado."); }
    catch { setNotice("No se pudo copiar automáticamente. Selecciona el código y cópialo."); }
  };

  return (
    <DashboardLayout>
      <DashboardNavbar />
      <Box py={3}>
        <PageHeader
          icon={<MedicalServicesOutlinedIcon />}
          title="Panel médico"
          subtitle="Gestiona las vinculaciones y los datos del embarazo de tus pacientes."
          actions={
            <>
              <Button variant="outlined" startIcon={<RefreshOutlinedIcon />} onClick={loadPatients}>
                Actualizar
              </Button>
              <Button
                variant="contained"
                startIcon={<PersonAddAlt1OutlinedIcon />}
                onClick={createCode}
                disabled={busy}
              >
                Generar código
              </Button>
            </>
          }
        />

        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {notice && <Alert severity="success" sx={{ mb: 2 }}>{notice}</Alert>}

        {generatedCode && (
          <Card variant="outlined" sx={{ mb: 3, borderColor: "primary.main" }}>
            <CardContent>
              <Typography variant="subtitle1" fontWeight={700}>Código de vinculación</Typography>
              <Typography variant="body2" color="text.secondary" mb={1}>Entrégalo a la paciente para que lo introduzca en su cuenta. Es de un solo uso y vence en 48 horas.</Typography>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={2} alignItems={{ xs: "stretch", sm: "center" }}>
                <Typography variant="h4" fontWeight={700} letterSpacing={3}>{generatedCode.code}</Typography>
                <Button variant="outlined" startIcon={<ContentCopyOutlinedIcon />} onClick={copyCode}>Copiar código</Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">Vence: {new Date(generatedCode.expires_at).toLocaleString()}</Typography>
            </CardContent>
          </Card>
        )}

        <Stack direction="row" alignItems="center" spacing={1} mb={2}>
          <Typography variant="h5" fontWeight={700}>Mis pacientes</Typography>
          <Chip label={patients.length} color="primary" size="small" />
        </Stack>

        {loading ? <Box display="flex" justifyContent="center" py={5}><CircularProgress /></Box> :
          patients.length === 0 ? (
            <Card variant="outlined"><CardContent>
              <Typography fontWeight={600}>Todavía no tienes pacientes vinculadas.</Typography>
              <Typography color="text.secondary" variant="body2">Genera un código y compártelo con la paciente para crear la vinculación.</Typography>
            </CardContent></Card>
          ) : (
            <Grid container spacing={2}>
              {patients.map((patient) => {
                const form = forms[patient.patient_id] || {};
                return (
                  <Grid item xs={12} md={6} key={patient.patient_id}>
                    <Card variant="outlined" sx={{ height: "100%" }}>
                      <CardContent>
                        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                          <Box>
                            <Typography variant="h6" fontWeight={700}>{patient.name || "Paciente"}</Typography>
                            <Typography variant="body2" color="text.secondary">{patient.email}</Typography>
                          </Box>
                          <Chip label="Vinculación activa" color="success" size="small" />
                        </Stack>
                        <Typography variant="caption" color="text.secondary" display="block" mt={1}>
                          Vinculada desde {new Date(patient.assigned_at).toLocaleDateString()}
                        </Typography>
                        <Typography variant="subtitle2" mt={2} mb={1}>Datos del embarazo</Typography>
                        <Grid container spacing={1.5}>
                          <Grid item xs={12} sm={7}>
                            <TextField fullWidth size="small" type="date" label="Fecha probable de parto"
                              InputLabelProps={{ shrink: true }} value={form.due_date || ""}
                              onChange={(e) => updateField(patient.patient_id, "due_date", e.target.value)} />
                          </Grid>
                          <Grid item xs={12} sm={5}>
                            <TextField fullWidth size="small" type="number" label="Semana gestacional"
                              inputProps={{ min: 0, max: 42 }} value={form.gestational_week ?? ""}
                              onChange={(e) => updateField(patient.patient_id, "gestational_week", e.target.value)} />
                          </Grid>
                        </Grid>
                        <Typography variant="caption" color="text.secondary" display="block" mt={1}>
                          {patient.pregnancy?.updated_at ? `Última actualización: ${new Date(patient.pregnancy.updated_at).toLocaleString()}` : "Aún no se han registrado datos del embarazo."}
                        </Typography>
                        <Stack direction={{ xs: "column", sm: "row" }} spacing={1} mt={2}>
                          <Button fullWidth variant="contained" disabled={busy} onClick={() => savePregnancy(patient.patient_id)}>Guardar embarazo</Button>
                          <Button fullWidth color="error" variant="outlined" disabled={busy} onClick={() => deactivate(patient.patient_id)}>Desvincular</Button>
                        </Stack>
                        <Button fullWidth sx={{ mt: 1 }} variant="outlined" startIcon={<ImageOutlinedIcon />}
                          disabled={captureLoading === patient.patient_id}
                          onClick={() => loadCaptures(patient.patient_id)}>
                          {captureLoading === patient.patient_id ? "Consultando capturas..." : "Consultar capturas y experimentos"}
                        </Button>
                        {capturesByPatient[patient.patient_id] && (
                          <Box mt={2}>
                            <Stack
                              direction="row"
                              justifyContent="space-between"
                              alignItems="center"
                              spacing={1}
                              mb={1}
                            >
                              <Typography variant="subtitle2" fontWeight={700}>
                                Historial de capturas
                              </Typography>
                              <Button
                                size="small"
                                variant="text"
                                onClick={() => toggleCaptures(patient.patient_id)}
                                startIcon={
                                  hiddenCaptures[patient.patient_id]
                                    ? <ExpandMoreOutlinedIcon />
                                    : <ExpandLessOutlinedIcon />
                                }
                              >
                                {hiddenCaptures[patient.patient_id]
                                  ? "Mostrar capturas"
                                  : "Ocultar capturas"}
                              </Button>
                            </Stack>
                            {!hiddenCaptures[patient.patient_id] && (
                              <CaptureTimeline
                                captures={capturesByPatient[patient.patient_id]}
                                actionLabel="Revisar captura"
                                onSelect={(capture) => openCaptureDetail(patient.patient_id, capture)}
                                emptyMessage="Esta paciente todavía no ha subido capturas."
                                maxHeight={380}
                              />
                            )}
                          </Box>
                        )}
                      </CardContent>
                    </Card>
                  </Grid>
                );
              })}
            </Grid>
          )}
      </Box>
      <Dialog
        open={Boolean(expandedImage)}
        onClose={closeExpandedImage}
        fullScreen={isMobile}
        maxWidth="xl"
        fullWidth
        aria-labelledby="capture-image-dialog-title"
        PaperProps={{
          sx: {
            bgcolor: "#111", color: "#fff",
            ...(!isMobile ? { width: "96vw", maxWidth: "1600px", maxHeight: "96vh" } : {}),
          },
        }}
      >
        <DialogTitle
          id="capture-image-dialog-title"
          sx={{ display: "flex", flexDirection: "column", gap: 1, pr: 1 }}
        >
          <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, width: "100%" }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="subtitle1" fontWeight={700} noWrap>
                {expandedImage?.name || "Imagen original"}
              </Typography>
              <Typography variant="caption" sx={{ color: "rgba(255,255,255,0.7)" }}>
                Acerca hasta 8× y desplázate para leer los valores más pequeños.
              </Typography>
            </Box>
            <IconButton aria-label="Cerrar imagen ampliada" onClick={closeExpandedImage} sx={{ color: "#fff" }}>
              <CloseOutlinedIcon />
            </IconButton>
          </Box>
          <Stack
            direction="row"
            alignItems="center"
            spacing={1}
            flexWrap="wrap"
            useFlexGap
            sx={{ width: "100%" }}
          >
            <IconButton
              aria-label="Alejar imagen"
              onClick={zoomOut}
              disabled={imageZoom <= ZOOM_MIN}
              sx={{ color: "#fff" }}
            >
              <ZoomOutOutlinedIcon />
            </IconButton>
            <Slider
              aria-label="Nivel de zoom"
              value={imageZoom}
              min={ZOOM_MIN}
              max={ZOOM_MAX}
              step={ZOOM_STEP}
              onChange={(event, value) => setImageZoom(value)}
              sx={{ flex: 1, minWidth: 140, maxWidth: 280, color: "info.main" }}
            />
            <IconButton
              aria-label="Acercar imagen"
              onClick={zoomIn}
              disabled={imageZoom >= ZOOM_MAX}
              sx={{ color: "#fff" }}
            >
              <ZoomInOutlinedIcon />
            </IconButton>
            <Typography
              variant="caption"
              sx={{ minWidth: 44, textAlign: "center", color: "rgba(255,255,255,0.85)" }}
            >
              {Math.round(imageZoom * 100)}%
            </Typography>
            <Button
              size="small"
              variant="text"
              onClick={() => setImageZoom(1)}
              startIcon={<RestartAltOutlinedIcon />}
              sx={{ color: "rgba(255,255,255,0.85)" }}
            >
              Restablecer
            </Button>
          </Stack>
        </DialogTitle>
        <DialogContent
          dividers
          sx={{ p: 0, bgcolor: "#080808", overflow: "auto", display: "block" }}
        >
          {expandedImage?.url && (
            <Box
              sx={{
                minWidth: "100%",
                minHeight: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: imageZoom > 1 ? "flex-start" : "center",
                p: { xs: 1, sm: 2 },
                boxSizing: "border-box",
              }}
            >
              <Box
                component="img"
                src={expandedImage.url}
                alt={expandedImage.name || "Captura original del smartwatch"}
                sx={{
                  display: "block",
                  width: `${imageZoom * 100}%`,
                  maxWidth: "none",
                  height: "auto",
                  flexShrink: 0,
                }}
              />
            </Box>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(selectedCapture)}
        onClose={closeCaptureDetail}
        fullWidth
        maxWidth="md"
        fullScreen={isMobile}
        aria-labelledby="doctor-capture-detail-title"
      >
        <DialogTitle
          id="doctor-capture-detail-title"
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
                  {selectedCapture.size_bytes
                    ? `${Math.round(selectedCapture.size_bytes / 1024)} KB · `
                    : ""}
                  {selectedCapture.content_type || "tipo desconocido"}
                </Typography>
              </Stack>

              {selectedCapture.notes && (
                <Alert severity="info">
                  <Typography variant="subtitle2" gutterBottom>
                    Nota de la paciente
                  </Typography>
                  <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
                    {selectedCapture.notes}
                  </Typography>
                </Alert>
              )}

              <Box>
                <Typography variant="subtitle2" fontWeight={700} mb={1}>
                  Imagen original
                </Typography>
                {captureImageUrls[selectedCapture.gridfs_id] ? (
                  <Box>
                    <Box
                      component="img"
                      src={captureImageUrls[selectedCapture.gridfs_id]}
                      alt={selectedCapture.original_filename || "Captura del smartwatch"}
                      onClick={() => openExpandedImage({
                        url: captureImageUrls[selectedCapture.gridfs_id],
                        name: selectedCapture.original_filename || "Captura del smartwatch",
                      })}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          openExpandedImage({
                            url: captureImageUrls[selectedCapture.gridfs_id],
                            name: selectedCapture.original_filename || "Captura del smartwatch",
                          });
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
                      }}
                    />
                    <Stack direction="row" spacing={1} mt={1}>
                      <Button
                        size="small"
                        startIcon={<ZoomOutMapOutlinedIcon />}
                        onClick={() => openExpandedImage({
                          url: captureImageUrls[selectedCapture.gridfs_id],
                          name: selectedCapture.original_filename || "Captura del smartwatch",
                        })}
                      >
                        Ampliar imagen
                      </Button>
                      <Button
                        size="small"
                        variant="text"
                        onClick={() => toggleCaptureImage(selectedCapture)}
                      >
                        Ocultar imagen
                      </Button>
                    </Stack>
                  </Box>
                ) : (
                  <Button
                    variant="outlined"
                    disabled={captureImageLoading === selectedCapture.gridfs_id}
                    onClick={() => toggleCaptureImage(selectedCapture)}
                    startIcon={
                      captureImageLoading === selectedCapture.gridfs_id
                        ? <CircularProgress size={16} />
                        : <ImageOutlinedIcon />
                    }
                  >
                    {captureImageLoading === selectedCapture.gridfs_id
                      ? "Cargando imagen..."
                      : "Ver imagen original"}
                  </Button>
                )}
              </Box>

              <Box>
                <Typography variant="subtitle2" fontWeight={700} mb={1}>
                  Mediciones extraídas
                </Typography>
                {selectedCapture.analysis?.readings ? (
                  <CaptureReadings readings={selectedCapture.analysis.readings} />
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    Todavía no hay mediciones disponibles para esta captura.
                  </Typography>
                )}
              </Box>

              <CaptureAnalysisPanel
                patientId={selectedCapture.patient_id}
                capture={selectedCapture}
                onCaptureUpdated={syncCapture}
              />
            </Stack>
          )}
        </DialogContent>
      </Dialog>

      <Footer />
    </DashboardLayout>
  );
}
