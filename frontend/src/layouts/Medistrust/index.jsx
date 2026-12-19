// Medistrust.js
import { useState, useEffect, useRef, useContext } from "react";
import Card from "@mui/material/Card";
import Grid from "@mui/material/Grid";
import Icon from "@mui/material/Icon";
import Button from "@mui/material/Button";
import LinearProgress from "@mui/material/LinearProgress";
import TextField from "@mui/material/TextField";
import Select from "@mui/material/Select";
import MenuItem from "@mui/material/MenuItem";
import FormControl from "@mui/material/FormControl";
import InputLabel from "@mui/material/InputLabel";
import Divider from "@mui/material/Divider";
import MDBox from "components/MDBox";
import MDTypography from "components/MDTypography";
import PageHeader from "components/PageHeader";
import { useNavigate } from "react-router-dom";
import { AuthContext, useMaterialUIController, setLayout } from "context";
import { Mirage } from "ldrs/react";
import "ldrs/react/Mirage.css";
import { getAuthToken } from "../../services/api-client";

function Medistrust() {
  const [controller, dispatch] = useMaterialUIController();
  const { darkMode } = controller;
  const { user } = useContext(AuthContext);
  const userScope = user?.id ? `user-${user.id}` : "anon";
  const conversationStorageKey = `meditrust.chat.activeConversation.${userScope}`;
  const historyStorageKey = `meditrust.chat.history.${userScope}`;
  const navigate = useNavigate();
  const API_BASE = import.meta.env.VITE_AI_API_URL || "http://127.0.0.1:8000";
  const authHeaders = () => ({
    Authorization: `Bearer ${getAuthToken() || ""}`,
  });
  const [conversationId, setConversationId] = useState(() => {
    let id = sessionStorage.getItem(conversationStorageKey);
    if (!id) {
      id = typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `conversation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem(conversationStorageKey, id);
    }
    return id;
  });
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);

  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [history, setHistory] = useState([]);

  const [search, setSearch] = useState("");

  const [loading, setLoading] = useState(false);
  const [currentTaskId, setCurrentTaskId] = useState(null);
  const pollIntervalRef = useRef(null);
  const isSendingRef = useRef(false);
  const processedTasksRef = useRef(new Set());
  const isUploadingRef = useRef(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatus, setUploadStatus] = useState("idle");
  const [uploadFileName, setUploadFileName] = useState("");
  const [uploadMessage, setUploadMessage] = useState("");

  // Modelos disponibles y preferencia guardada por usuario/conversación.
  const [models, setModels] = useState({ hf: [], ollama: [], gemini: [] });
  const [selectedModel, setSelectedModel] = useState("");

  useEffect(() => {
    let cancelled = false;

    const loadModelsAndPreference = async () => {
      try {
        const [modelsResponse, preferenceResponse] = await Promise.all([
          fetch(`${API_BASE}/models`, { headers: authHeaders() }),
          fetch(`${API_BASE}/chat/preferences/${encodeURIComponent(conversationId)}`, {
            headers: authHeaders(),
          }),
        ]);

        const availableModels = modelsResponse.ok
          ? await modelsResponse.json()
          : { hf: [], ollama: [], gemini: [] };
        const preference = preferenceResponse.ok
          ? await preferenceResponse.json()
          : {};

        if (cancelled) return;

        setModels(availableModels);
        const allModels = [
          ...(availableModels.hf || []),
          ...(availableModels.ollama || []),
          ...(availableModels.gemini || []),
        ];
        const savedModel = allModels.find((item) => item.id === preference.model);
        setSelectedModel(savedModel ? savedModel.id : (allModels[0]?.id || ""));
        setPreferencesLoaded(true);
      } catch (error) {
        if (!cancelled) {
          console.warn("No se pudieron cargar los modelos o la preferencia de conversación", error);
          setPreferencesLoaded(true);
        }
      }
    };

    setPreferencesLoaded(false);
    loadModelsAndPreference();
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  // Persistir la selección en MongoDB asociada al usuario autenticado y a esta conversación.
  useEffect(() => {
    if (!preferencesLoaded || !selectedModel) return;

    fetch(`${API_BASE}/chat/preferences`, {
      method: "PUT",
      headers: {
        ...authHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ conversation_id: conversationId, model: selectedModel }),
    }).then((response) => {
      if (!response.ok) console.warn("No se pudo guardar el modelo de esta conversación");
    }).catch((error) => console.warn("Error guardando la preferencia del modelo", error));
  }, [conversationId, selectedModel, preferencesLoaded]);

  // Documents panel
  const [documents, setDocuments] = useState([]);
  const [showSidebar, setShowSidebar] = useState(false);
  const [docSearch, setDocSearch] = useState("");

  // Layout: full screen (hide menu) while component is mounted
  useEffect(() => {
    setLayout(dispatch, "vr");
    return () => setLayout(dispatch, "dashboard");
  }, [dispatch]);

  // Cada cuenta conserva su propia conversación e historial dentro de la pestaña.
  useEffect(() => {
    setConversationId((current) => {
      const stored = sessionStorage.getItem(conversationStorageKey);
      if (stored) return stored === current ? current : stored;
      const next = typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `conversation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem(conversationStorageKey, next);
      return next;
    });
  }, [conversationStorageKey]);

  // Load history for the current account.
  useEffect(() => {
    try {
      const savedHistory = sessionStorage.getItem(historyStorageKey);
      const parsed = savedHistory ? JSON.parse(savedHistory) : [];
      setHistory(Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : []);
    } catch (error) {
      console.warn("No se pudo recuperar el historial del chat", error);
      setHistory([]);
    }
  }, [historyStorageKey]);

  const updateHistory = (updater) => {
    setHistory((previous) => {
      const next = typeof updater === "function" ? updater(previous) : updater;
      try {
        sessionStorage.setItem(historyStorageKey, JSON.stringify(next));
      } catch (error) {
        console.warn("No se pudo guardar el historial del chat", error);
      }
      return next;
    });
  };

  // Cleanup on unmount (clear polling if any)
  useEffect(() => {
    return () => {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    };
  }, []);

  // Filtered history (search)
  const filteredHistory = history.filter((item) => item.toLowerCase().includes(search.toLowerCase()));

const handleSend = async () => {
  if (!input.trim() || loading || isSendingRef.current) {
    console.log("handleSend bloqueado:", { input: input.trim(), loading, isSending: isSendingRef.current });
    return;
  }
  isSendingRef.current = true;
  console.log("handleSend ejecutado:", input);

  const userQuestion = input;
  setMessages((prev) => [...prev, { text: userQuestion, sender: "user" }]);
  setInput("");
  setLoading(true);

  try {
    // Paso 1: iniciar tarea
    const resp = await fetch(`${API_BASE}/ask/`, {
      method: "POST",
      headers: {
        ...authHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        question: userQuestion,
        model: selectedModel || undefined,
        conversation_id: conversationId,
      }),
    });

    if (!resp.ok) {
      const txt = await resp.text();
      console.error("ask/ failed:", resp.status, txt);
      setMessages((prev) => [
        ...prev,
        { text: "Error al iniciar la consulta en el servidor.", sender: "system" },
      ]);
      setLoading(false);
      isSendingRef.current = false;
      return;
    }

    const data = await resp.json();
    const taskId = data.task_id;

    if (!taskId) {
      setMessages((prev) => [...prev, { text: "Error: el servidor no devolvió task_id.", sender: "system" }]);
      setLoading(false);
      isSendingRef.current = false;
      return;
    }

    setCurrentTaskId(taskId);

    // Paso 2: iniciar polling
    pollIntervalRef.current = setInterval(async () => {
      try {
        const r = await fetch(`${API_BASE}/result/${taskId}`, {
          headers: authHeaders(),
        });

        if (r.status === 401) {
          window.dispatchEvent(new Event("meditrust:session-invalid"));
          clearInterval(pollIntervalRef.current);
          pollIntervalRef.current = null;
          setLoading(false);
          setCurrentTaskId(null);
          isSendingRef.current = false;
          return;
        }

        if (!r.ok) {
          console.warn("No se pudo consultar el estado de la tarea", r.status);
          return;
        }

        const task = await r.json();

        if ((task.status === "not_found" || task.status === "cancelled") && !processedTasksRef.current.has(taskId)) {
          processedTasksRef.current.add(taskId);
          clearInterval(pollIntervalRef.current);
          pollIntervalRef.current = null;
          setMessages((prev) => [
            ...prev,
            {
              text: task.status === "cancelled"
                ? (task.answer || "Consulta cancelada.")
                : "La consulta ya no está disponible en el servidor. Vuelve a intentarlo.",
              sender: "system",
            },
          ]);
          setLoading(false);
          setCurrentTaskId(null);
          isSendingRef.current = false;
          return;
        }

        if (task.status === "finished" && !processedTasksRef.current.has(taskId)) {
          processedTasksRef.current.add(taskId);
          clearInterval(pollIntervalRef.current);
          pollIntervalRef.current = null;

          setMessages((prev) => [...prev, { text: task.answer, sender: "system" }]);

          updateHistory((prev) => [
            ...prev,
            `👤 Usuario: ${userQuestion}`,
            `🤖 Medistrust: ${task.answer}`,
          ]);

          setLoading(false);
          setCurrentTaskId(null);
          isSendingRef.current = false;
        }

        if (task.status === "error" && !processedTasksRef.current.has(taskId)) {
          processedTasksRef.current.add(taskId);
          clearInterval(pollIntervalRef.current);
          pollIntervalRef.current = null;

          setMessages((prev) => [...prev, { text: "Error en la IA: " + task.error, sender: "system" }]);
          setLoading(false);
          setCurrentTaskId(null);
          isSendingRef.current = false;
        }
      } catch (err) {
        console.error("Polling error:", err);
      }
    }, 1500);

  } catch (error) {
    console.error("Error en handleSend:", error);
    setMessages((prev) => [
      ...prev,
      { text: "Error al conectar con el servidor.", sender: "system" },
    ]);
    setLoading(false);
    isSendingRef.current = false;
  }
};



  // --------------------------
  //  Detener IA (cancel task on backend)
  // --------------------------
// ... (resto sin cambio)

const handleStopIA = async () => {
  if (!currentTaskId) {
    setMessages((prev) => [...prev, { text: "No hay tarea activa para detener.", sender: "system" }]);
    return;
  }

  try {
    const resp = await fetch(`${API_BASE}/cancel/${currentTaskId}`, {
      method: "POST",
      headers: authHeaders(),
    });
    if (resp.ok) {
      setMessages((prev) => [...prev, { text: "Consulta detenida.", sender: "system" }]);
    } else {
      setMessages((prev) => [...prev, { text: "Error al detener IA.", sender: "system" }]);
    }
  } catch (err) {
    console.error("Cancel error:", err);
    setMessages((prev) => [...prev, { text: "Error al conectar para detener.", sender: "system" }]);
  }

  setLoading(false);
  setCurrentTaskId(null);

  if (pollIntervalRef.current) {
    clearInterval(pollIntervalRef.current);
    pollIntervalRef.current = null;
  }
};

// ... (resto sin cambio)

  // --------------------------
  //  File upload
  // --------------------------
  const handleFileUpload = (e) => {
    const inputElement = e.target;
    const file = inputElement.files?.[0];
    if (!file) return;
    inputElement.value = "";

    if (!/\.(xls|xlsx)$/i.test(file.name)) {
      setUploadFileName(file.name);
      setUploadProgress(0);
      setUploadStatus("error");
      setUploadMessage("Formato no admitido. Sube un archivo Excel .xls o .xlsx.");
      setMessages((prev) => [...prev, {
        text: `No se subió ${file.name}: solo se admiten archivos Excel .xls o .xlsx.`,
        sender: "system",
      }]);
      return;
    }

    if (isUploadingRef.current) return;
    isUploadingRef.current = true;

    const formData = new FormData();
    formData.append("file", file);
    setIsUploading(true);
    setUploadProgress(0);
    setUploadStatus("uploading");
    setUploadFileName(file.name);
    setUploadMessage("Preparando transferencia...");

    const xhr = new XMLHttpRequest();
    let uploadSettled = false;

    const finishUpload = (status, responseText = "") => {
      if (uploadSettled) return;
      uploadSettled = true;

      let data = {};
      try {
        data = responseText ? JSON.parse(responseText) : {};
      } catch (error) {
        data = { detail: "El servidor devolvió una respuesta que no se pudo interpretar." };
      }

      const isDuplicate = status >= 200 && status < 300 && data.duplicate === true;
      const succeeded = status >= 200 && status < 300 && data.status === "processed";
      const serverMessage = data.message || data.detail || (
        succeeded ? `Archivo recibido: ${file.name}` : `El servidor no confirmó la importación (HTTP ${status || "sin respuesta"}).`
      );

      setIsUploading(false);
      isUploadingRef.current = false;
      setUploadProgress((currentProgress) => (succeeded || isDuplicate ? 100 : currentProgress));
      setUploadStatus(isDuplicate ? "duplicate" : succeeded ? "success" : "error");
      setUploadMessage(String(serverMessage));
      setMessages((prev) => [...prev, {
        text: succeeded || isDuplicate
          ? String(serverMessage)
          : `No se confirmó la importación de ${file.name}: ${serverMessage}`,
        sender: "system",
      }]);

      if (succeeded) {
        updateHistory((prev) => [...prev, `📁 Archivo importado: ${file.name}`]);
      } else if (isDuplicate) {
        updateHistory((prev) => [...prev, `ℹ️ Archivo ya existente; no se duplicó: ${file.name}`]);
      } else {
        updateHistory((prev) => [...prev, `⚠️ Importación no confirmada: ${file.name}.`]);
      }
    };

    xhr.open("POST", `${API_BASE}/upload/`);
    xhr.timeout = 15 * 60 * 1000;
    xhr.setRequestHeader("Authorization", `Bearer ${getAuthToken() || ""}`);

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const percentage = Math.min(100, Math.round((event.loaded / event.total) * 100));
      setUploadProgress(percentage);
      if (percentage >= 100) {
        setUploadStatus("processing");
        setUploadMessage("Archivo recibido. El servidor está importando el Excel en MongoDB; esto puede tardar unos segundos.");
      }
    };

    // readyState 4 permite cerrar el estado incluso si el navegador no dispara onload.
    xhr.onreadystatechange = () => {
      if (xhr.readyState === XMLHttpRequest.DONE) {
        finishUpload(xhr.status, xhr.responseText);
      }
    };
    xhr.onload = () => finishUpload(xhr.status, xhr.responseText);

    xhr.onerror = () => {
      console.error("Upload network error:", xhr.status, xhr.statusText);
      finishUpload(xhr.status, "");
    };

    xhr.ontimeout = () => {
      finishUpload(0, JSON.stringify({
        detail: "El servidor tardó más de 15 minutos en responder. Comprueba el historial antes de volver a subir el archivo para evitar duplicados.",
      }));
    };

    xhr.onabort = () => {
      finishUpload(0, JSON.stringify({ detail: "La subida del archivo fue interrumpida." }));
    };

    xhr.send(formData);
  };

  // --------------------------
  //  Documents: list & delete
  // --------------------------
  const handleListDocuments = async () => {
    try {
      const resp = await fetch(`${API_BASE}/documents`, { headers: authHeaders() });
      if (!resp.ok) {
        console.error("GET /documents failed:", resp.status);
        setMessages((prev) => [...prev, { text: "Error al obtener documentos.", sender: "system" }]);
        return;
      }
      const data = await resp.json();
      // backend returns { documentos: [...] }
      const docs = Array.isArray(data.documentos) ? data.documentos : [];
      setDocuments(docs);
      setShowSidebar(true);
      if (!docs.length) {
        setMessages((prev) => [...prev, { text: "No hay documentos disponibles.", sender: "system" }]);
      }
    } catch (err) {
      console.error("Error fetching documents:", err);
      setMessages((prev) => [...prev, { text: "Error al cargar documentos.", sender: "system" }]);
    }
  };

  const handleDeleteDocument = async (id) => {
    try {
      const resp = await fetch(`${API_BASE}/documents/${id}`, { method: "DELETE", headers: authHeaders() });
      if (!resp.ok) {
        console.error("DELETE failed:", resp.status);
        setMessages((prev) => [...prev, { text: "Error al eliminar documento.", sender: "system" }]);
        return;
      }
      // remove locally
      setDocuments((prev) => prev.filter((d) => d.id !== id));
      setMessages((prev) => [...prev, { text: "Documento eliminado.", sender: "system" }]);
    } catch (err) {
      console.error("Error deleting document:", err);
      setMessages((prev) => [...prev, { text: "Error al eliminar documento.", sender: "system" }]);
    }
  };

  // Filtered documents by docSearch
  const filteredDocs = documents.filter((d) => d.nombre.toLowerCase().includes(docSearch.toLowerCase()));

  // Clear history
  const handleClearHistory = () => {
    setMessages([]);
    setHistory([]);
    try {
      sessionStorage.removeItem(historyStorageKey);
    } catch (error) {
      console.warn("No se pudo limpiar el historial del chat", error);
    }

    const nextConversationId = typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `conversation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    sessionStorage.setItem(conversationStorageKey, nextConversationId);
    setSelectedModel("");
    setPreferencesLoaded(false);
    setConversationId(nextConversationId);
  };

  return (
    <MDBox
      pt={{ xs: 2, md: 4 }}
      px={{ xs: 2, md: 4 }}
      pb={{ xs: 3, md: 5 }}
      sx={{ position: "relative" }}
    >
      <PageHeader
        title="MedisTrust"
        subtitle="Asistente clínico para consultar tus datos y documentos."
        actions={
          <Button
            variant="contained"
            color="info"
            startIcon={<Icon>arrow_back</Icon>}
            onClick={() => navigate("/doctor-dashboard")}
          >
            Volver al inicio
          </Button>
        }
      />

      <Grid container spacing={{ xs: 2, md: 4 }} justifyContent="center">
        {/* HISTORIAL (izquierda en escritorio, abajo en móvil) */}
        <Grid item xs={12} md={3} sx={{ order: { xs: 2, md: 1 } }}>
          <Card sx={{ p: { xs: 2, md: 3 }, height: { xs: "auto", md: "85vh" }, overflowY: "auto" }}>
            <MDBox display="flex" justifyContent="space-between" mb={2}>
              <MDTypography variant="h6" color="info">Historial</MDTypography>
              <Button color="info" title="Nueva conversación" onClick={handleClearHistory}>
                <Icon>add_comment</Icon>
              </Button>
            </MDBox>

            <TextField
              fullWidth
              placeholder="Buscar en historial..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              sx={{ mb: 2 }}
            />

            <Divider sx={{ mb: 2 }} />

            {filteredHistory.map((item, i) => (
              <MDBox key={i} mb={1}>
                <MDTypography variant="body2">{item}</MDTypography>
              </MDBox>
            ))}

          </Card>
        </Grid>

        {/* CHAT (centro) */}
        <Grid item xs={12} md={9} sx={{ order: { xs: 1, md: 2 } }}>
          <Card sx={{ p: { xs: 2, md: 4 }, height: { xs: "auto", md: "85vh" }, minHeight: { xs: "70vh", md: 0 }, display: "flex", flexDirection: "column", position: "relative" }}>
            <MDTypography variant="h6" color="info" mb={2} textAlign="center">
              Conversación
            </MDTypography>

            <MDBox display="flex" justifyContent="center" mb={2}>
              <FormControl
                size="small"
                sx={{ minWidth: { xs: "100%", sm: 280 }, width: { xs: "100%", sm: "auto" } }}
              >
                <InputLabel>Modelo IA</InputLabel>
                <Select
                  value={selectedModel}
                  label="Modelo IA"
                  onChange={(e) => setSelectedModel(e.target.value)}
                >
                  {models.hf.length > 0 && (
                    <MenuItem disabled sx={{ fontWeight: "bold", opacity: 0.7 }}>
                      ─ HF API (online) ─
                    </MenuItem>
                  )}
                  {models.hf.map((m) => (
                    <MenuItem key={m.id} value={m.id}>
                      {m.name} — {m.size} ({m.description})
                    </MenuItem>
                  ))}
                  {models.ollama.length > 0 && (
                    <MenuItem disabled sx={{ fontWeight: "bold", opacity: 0.7, mt: 1 }}>
                      ─ Ollama (local) ─
                    </MenuItem>
                  )}
                  {models.ollama.map((m) => (
                    <MenuItem key={m.id} value={m.id}>
                      {m.name} — {m.size} ({m.description})
                    </MenuItem>
                  ))}
                  {models.gemini.length > 0 && (
                    <MenuItem disabled sx={{ fontWeight: "bold", opacity: 0.7, mt: 1 }}>
                      ─ Gemini API (online) ─
                    </MenuItem>
                  )}
                  {models.gemini.map((m) => (
                    <MenuItem key={m.id} value={m.id}>
                      {m.name} — {m.size} ({m.description})
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </MDBox>

            <MDBox sx={{ flex: 1, overflowY: "auto", mb: 2 }}>
              {loading && (
                <MDBox display="flex" justifyContent="center" mb={2}>
                  <Mirage size="60" speed="2.5" color={darkMode ? "#E3ECEF" : "black"} />
                </MDBox>
              )}

              {messages.map((msg, i) => (
                <MDBox
                  key={i}
                  display="flex"
                  justifyContent={msg.sender === "user" ? "flex-end" : "flex-start"}
                  mb={1}
                >
                  <MDBox
                    px={2}
                    py={1}
                    borderRadius="10px"
                    sx={(theme) => ({
                      backgroundColor:
                        msg.sender === "user" ? theme.palette.info.main : theme.palette.action.hover,
                      color:
                        msg.sender === "user"
                          ? theme.palette.getContrastText(theme.palette.info.main)
                          : theme.palette.text.primary,
                      border: msg.sender === "user" ? "none" : `1px solid ${theme.palette.divider}`,
                      maxWidth: "85%",
                      wordBreak: "break-word",
                    })}
                  >
                    <MDTypography
                      color="inherit"
                      variant="body2"
                      sx={{ whiteSpace: "pre-wrap" }}
                    >
                      {msg.text}
                    </MDTypography>
                  </MDBox>
                </MDBox>
              ))}
            </MDBox>

            <MDBox display="flex" gap={1} mb={1} flexWrap="wrap">
              <TextField
                fullWidth
                placeholder="Escribe un mensaje..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !loading && !isSendingRef.current) {
                    e.preventDefault();
                    e.stopPropagation();
                    handleSend();
                  }
                }}
                disabled={loading}
                sx={{ flex: { xs: "1 1 100%", sm: 1 } }}
              />
              <Button sx={{ flex: { xs: 1, sm: "0 0 auto" } }} variant="contained" color="info" onClick={(e) => { e.preventDefault(); handleSend(); }} disabled={loading}><Icon>send</Icon></Button>
              <Button sx={{ flex: { xs: 1, sm: "0 0 auto" } }} variant="contained" color="error" onClick={handleStopIA}><Icon>stop</Icon> Detener IA</Button>
            </MDBox>

            <MDBox display="flex" gap={1} justifyContent="center" mb={1} flexWrap="wrap">
              <Button
                variant="contained"
                color="info"
                component="label"
                disabled={isUploading}
                startIcon={<Icon>upload_file</Icon>}
              >
                {isUploading ? "Subiendo Excel..." : "Subir consultas (Excel)"}
                <input
                  hidden
                  type="file"
                  accept=".xls,.xlsx"
                  onChange={handleFileUpload}
                  disabled={isUploading}
                />
              </Button>

              <Button
                variant="contained"
                color="info"
                startIcon={<Icon>folder</Icon>}
                onClick={handleListDocuments}
              >
                Listar documentos
              </Button>
            </MDBox>

            {uploadStatus !== "idle" && (
              <MDBox sx={{ width: "100%", maxWidth: 520, mx: "auto", mt: 0.5, px: 1 }}>
                <MDBox display="flex" justifyContent="space-between" alignItems="center" mb={0.5} gap={2}>
                  <MDTypography variant="caption" sx={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {uploadFileName}
                  </MDTypography>
                  <MDTypography variant="caption" sx={{ whiteSpace: "nowrap", color: uploadStatus === "error" ? "error.main" : "text.secondary" }}>
                    {uploadStatus === "uploading" && `Subiendo · ${uploadProgress}%`}
                    {uploadStatus === "processing" && "Importando en el servidor"}
                    {uploadStatus === "success" && "Importado · 100%"}
                    {uploadStatus === "duplicate" && "Ya existía · 100%"}
                    {uploadStatus === "error" && `No confirmado · ${uploadProgress}%`}
                  </MDTypography>
                </MDBox>
                <LinearProgress
                  variant={uploadStatus === "processing" ? "indeterminate" : "determinate"}
                  value={uploadStatus === "processing" ? undefined : uploadProgress}
                  color={uploadStatus === "error" ? "error" : "info"}
                  sx={{ height: 5, borderRadius: 4 }}
                />
                {uploadMessage && (
                  <MDTypography
                    variant="caption"
                    sx={{ display: "block", mt: 0.5, color: uploadStatus === "error" ? "error.main" : "text.secondary" }}
                  >
                    {uploadMessage}
                  </MDTypography>
                )}
              </MDBox>
            )}

            <MDTypography variant="caption" color="text" textAlign="center">
              {currentTaskId ? `Task: ${currentTaskId}` : ""}
            </MDTypography>
          </Card>
        </Grid>
      </Grid>

      {/* ---------------------------
          Sidebar lateral derecho (overlay) - animado
         --------------------------- */}
      <MDBox
        sx={{
          position: "fixed",
          top: { xs: 72, sm: 80 },
          right: { xs: 16, sm: 24 },
          width: { xs: "calc(100% - 32px)", sm: 360 },
          height: "75vh",
          zIndex: 1400,
          boxShadow: 3,
          borderRadius: 2,
          bgcolor: "background.paper",
          border: "1px solid",
          borderColor: "divider",
          transform: showSidebar ? "translateX(0)" : "translateX(110%)",
          transition: "transform 300ms ease-in-out",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <MDBox
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          p={2}
          sx={{ borderBottom: "1px solid", borderColor: "divider" }}
        >
          <MDTypography variant="h6" color="info">Documentos</MDTypography>
          <MDBox>
            <Button size="small" onClick={() => setShowSidebar(false)}><Icon>close</Icon></Button>
          </MDBox>
        </MDBox>

        {/* Search dentro del panel */}
        <MDBox p={2} sx={{ borderBottom: "1px solid", borderColor: "divider" }}>
          <TextField
            fullWidth
            placeholder="Buscar documentos..."
            value={docSearch}
            onChange={(e) => setDocSearch(e.target.value)}
          />
        </MDBox>

        {/* Lista */}
        <MDBox sx={{ height: "calc(100% - 120px)", overflowY: "auto", p: 2 }}>
          {Array.isArray(filteredDocs) && filteredDocs.length > 0 ? (
            filteredDocs.map((doc) => (
              <MDBox key={doc.id} display="flex" justifyContent="space-between" alignItems="center" mb={1} p={1} sx={{ borderRadius: 1, bgcolor: "action.hover" }}>
                <MDBox>
                  <MDTypography variant="body2" sx={{ fontWeight: 500 }}>{doc.nombre}</MDTypography>
                  <MDTypography variant="caption" color="text">Ruta: {doc.ruta}</MDTypography>
                </MDBox>

                <MDBox display="flex" gap={1}>
                  <Button size="small" color="info" onClick={() => {
                    // opción: podrías abrir/descargar el archivo aquí usando doc.ruta
                    window.open(`file://${doc.ruta}`);
                  }}>
                    <Icon>launch</Icon>
                  </Button>

                  <Button size="small" color="error" onClick={() => handleDeleteDocument(doc.id)}>
                    <Icon>delete</Icon>
                  </Button>
                </MDBox>
              </MDBox>
            ))
          ) : (
            <MDBox textAlign="center" mt={4}>
              <MDTypography variant="body2" color="text">No hay documentos disponibles.</MDTypography>
            </MDBox>
          )}
        </MDBox>

        {/* Footer */}
        <MDBox p={2} display="flex" justifyContent="space-between" sx={{ borderTop: "1px solid", borderColor: "divider" }}>
          <Button variant="outlined" size="small" onClick={() => {
            setShowSidebar(false);
          }}>
            Cerrar
          </Button>
          <Button variant="contained" size="small" color="info" onClick={handleListDocuments}>
            Refrescar
          </Button>
        </MDBox>
      </MDBox>
    </MDBox>
  );
}

export default Medistrust;