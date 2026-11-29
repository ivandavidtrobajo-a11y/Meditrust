import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import { AuthContext } from "context";
import { authenticatedFetch, getAuthToken } from "services/api-client";
import {
  Alert, Box, Card, CardContent, Chip, CircularProgress, Dialog, DialogContent,
  DialogTitle, Divider, Grid, IconButton, Stack, TextField, Typography, Button,
} from "@mui/material";
import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import CloseOutlinedIcon from "@mui/icons-material/CloseOutlined";
import CaptureTimeline, { formatDateTime, getAnalysisStatus } from "components/CaptureTimeline";
import CaptureReadings from "components/CaptureReadings";
import DashboardLayout from "examples/LayoutContainers/DashboardLayout";
import DashboardNavbar from "examples/Navbars/DashboardNavbar";
import Footer from "examples/Footer";

const API_BASE = import.meta.env.VITE_AI_API_URL || "http://127.0.0.1:8000";
const MAX_FILES = 5;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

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
  const [relationshipStatus, setRelationshipStatus] = useState("loading");
  const [relationshipError, setRelationshipError] = useState("");
  const imageUrlsRef = useRef({});

  const canUpload = relationshipStatus === "active";
  const selectedCapture = history.find((capture) => capture.gridfs_id === selectedCaptureId) || null;
  const selectedStatus = getAnalysisStatus(selectedCapture?.analysis_status);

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
    filesRef.current = files;
  }, [files]);

  useEffect(() => {
    imageUrlsRef.current = imageUrls;
  }, [imageUrls]);

  useEffect(() => () => {
    filesRef.current.forEach((item) => URL.revokeObjectURL(item.preview));
    Object.values(imageUrlsRef.current).forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const addFiles = (event) => {
    if (!canUpload) {
      setError("Necesitas tener un médico vinculado activo para subir nuevas capturas.");
      event.target.value = "";
      return;
    }
    const incoming = Array.from(event.target.files || []);
    setError("");
    setMessage(null);

    if (files.length + incoming.length > MAX_FILES) {
      setError("Puedes enviar un máximo de 5 imágenes por operación.");
      event.target.value = "";
      return;
    }

    const invalidType = incoming.find((file) => !ACCEPTED_TYPES.includes(file.type));
    if (invalidType) {
      setError("Formato no admitido. Utiliza imágenes JPG, PNG o WEBP.");
      event.target.value = "";
      return;
    }

    const tooLarge = incoming.find((file) => file.size > MAX_FILE_BYTES);
    if (tooLarge) {
      setError("Cada imagen debe pesar como máximo 8 MB.");
      event.target.value = "";
      return;
    }

    setFiles((previous) => [
      ...previous,
      ...incoming.map((file) => ({ file, preview: URL.createObjectURL(file) })),
    ]);
    event.target.value = "";
  };

  const removeFile = (index) => {
    setFiles((previous) => previous.filter((_, i) => i !== index));
  };

  const loadHistory = async () => {
    const id = patientId;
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
    try {
      const response = await authenticatedFetch(
        `${API_BASE}/patient-captures/${encodeURIComponent(id)}`
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.detail || `La API respondió con el estado ${response.status}.`);
      }
      setHistory(Array.isArray(body.captures) ? body.captures : []);
    } catch (err) {
      setHistoryError(err.message || "No se pudo consultar el historial.");
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  };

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
    setSelectedCaptureId(capture.gridfs_id);
    if (!imageUrls[capture.gridfs_id]) toggleImage(capture);
  };

  const closeCaptureDetail = () => setSelectedCaptureId("");

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    setMessage(null);
    setUploaded([]);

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

    const formData = new FormData();
    formData.append("patient_id", patientId);
    formData.append("patient_name", user?.name || "");
    formData.append("notes", notes.trim());
    files.forEach((item) => formData.append("files", item.file));

    setLoading(true);
    try {
      const response = await authenticatedFetch(`${API_BASE}/patient-captures/`, {
        method: "POST",
        body: formData,
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.detail || `La API respondió con el estado ${response.status}.`);
      }
      setUploaded(body.captures || []);
      setMessage(body.message || "Imágenes enviadas correctamente.");
      setFiles([]);
      setNotes("");
      await loadHistory();
    } catch (err) {
      setError(err.message || "No se pudo conectar con el backend.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <DashboardLayout>
      <DashboardNavbar />
      <div style={{ padding: "32px 0" }}>
        <Grid container spacing={3} justifyContent="center">
          <Grid item xs={12} lg={9}>
            <Card>
              <CardContent sx={{ p: { xs: 2, md: 4 } }}>
                <Stack direction="row" spacing={1.5} alignItems="center" mb={1}>
                  <CloudUploadOutlinedIcon color="primary" fontSize="large" />
                  <div>
                    <Typography variant="h5" fontWeight={600}>Captura de datos del paciente</Typography>
                    <Typography variant="body2" color="text.secondary">
                      Adjunta imágenes del smartwatch como si compartieras fotos en un chat.
                    </Typography>
                  </div>
                </Stack>
                <Divider sx={{ my: 3 }} />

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
                    disabled={!canUpload || loading}
                    sx={{ mt: 3, py: 2, borderStyle: "dashed", borderWidth: 2 }}
                  >
                    Seleccionar imágenes desde el móvil o el ordenador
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
                    disabled={!canUpload || loading}
                    startIcon={loading ? <CircularProgress size={18} color="inherit" /> : <CloudUploadOutlinedIcon />}
                    sx={{ mt: 3, py: 1.5 }}
                  >
                    {loading ? "Enviando imágenes..." : `Enviar ${files.length || ""} imagen(es)`}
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
                  <Button
                    variant="outlined"
                    onClick={loadHistory}
                    disabled={historyLoading}
                    startIcon={historyLoading ? <CircularProgress size={16} /> : <ImageOutlinedIcon />}
                  >
                    {historyLoading ? "Consultando..." : "Consultar historial"}
                  </Button>
                </Stack>
                {historyError && <Alert severity="error" sx={{ mt: 2 }}>{historyError}</Alert>}
                {!historyLoading && history.length === 0 && !historyError && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                    Pulsa «Consultar historial» para ver las capturas asociadas a tu cuenta.
                  </Typography>
                )}
                {history.length > 0 && (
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
      </div>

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
                    sx={{
                      width: "100%",
                      maxHeight: 380,
                      objectFit: "contain",
                      display: "block",
                      borderRadius: 2,
                      bgcolor: "action.hover",
                    }}
                  />
                  <Button
                    size="small"
                    variant="text"
                    sx={{ mt: 1 }}
                    onClick={() => toggleImage(selectedCapture)}
                  >
                    Ocultar imagen
                  </Button>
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
                {selectedCapture.analysis?.readings ? (
                  <>
                    <CaptureReadings readings={selectedCapture.analysis.readings} />
                    <Alert severity="info" sx={{ mt: 1 }}>
                      Estos valores se extraen automáticamente de la imagen y no constituyen un diagnóstico.
                    </Alert>
                  </>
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

      <Footer />
    </DashboardLayout>
  );
}
