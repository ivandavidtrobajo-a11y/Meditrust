import { authenticatedFetch } from "services/api-client";

const API_BASE = import.meta.env.VITE_AI_API_URL || "http://127.0.0.1:8000";
const PENDING_KEY = "meditrust:pending-incidents";
const MAX_PENDING = 20;

const readQueue = () => {
  if (typeof window === "undefined") return [];
  try {
    const value = JSON.parse(window.localStorage.getItem(PENDING_KEY) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
};

const writeQueue = (queue) => {
  if (typeof window === "undefined") return;
  try {
    if (queue.length) {
      window.localStorage.setItem(PENDING_KEY, JSON.stringify(queue.slice(-MAX_PENDING)));
    } else {
      window.localStorage.removeItem(PENDING_KEY);
    }
  } catch {
    // El reporte es best-effort: una cuota llena no debe romper la subida.
  }
};

const enqueuePending = (payload) => {
  const uploadId = String(payload?.context?.client_upload_id || "");
  const queue = uploadId
    ? readQueue().filter(
        (item) => String(item?.payload?.context?.client_upload_id || "") !== uploadId
      )
    : readQueue();
  const signature = JSON.stringify(payload);
  if (queue.some((item) => item.signature === signature)) return;
  queue.push({
    signature,
    payload,
    queued_at: new Date().toISOString(),
    attempts: 0,
  });
  writeQueue(queue);
};

const sendIncident = async (payload) => {
  try {
    const response = await authenticatedFetch(`${API_BASE}/incidents/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.warn("No se pudo registrar la incidencia:", body.detail || response.status);
      return { ok: false, incident: null };
    }
    return { ok: true, incident: body.incident || null };
  } catch (error) {
    console.warn("No se pudo contactar con el registro de incidencias:", error);
    return { ok: false, incident: null };
  }
};

/**
 * Envía una incidencia al backend. Si la red o el servidor no están
 * disponibles, el reporte queda en localStorage y se reintenta más tarde.
 */
export async function reportIncident(payload) {
  const result = await sendIncident(payload);
  if (!result.ok) enqueuePending(payload);
  return result.incident;
}

/**
 * Reintenta los reportes pendientes. Se llama al abrir la captura de la
 * paciente y después de una subida exitosa.
 */
export async function flushPendingIncidents() {
  const queue = readQueue();
  if (!queue.length) return 0;

  const remaining = [];
  let sent = 0;
  for (const item of queue) {
    const result = await sendIncident(item.payload);
    if (result.ok) {
      sent += 1;
    } else {
      remaining.push({ ...item, attempts: Number(item.attempts || 0) + 1 });
    }
  }
  writeQueue(remaining);
  return sent;
}

/**
 * Notificaciones del centro de incidencias para administradores. Incluye los
 * avisos de resolución automática generados cuando una imagen pendiente llega
 * al servidor desde el dispositivo de la paciente.
 */
export async function fetchIncidentNotifications({ limit = 20, unreadOnly = false } = {}) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (unreadOnly) params.set("unread_only", "true");
  try {
    const response = await authenticatedFetch(
      `${API_BASE}/admin/incidents/notifications?${params.toString()}`
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      return { notifications: [], unread: 0, error: body.detail || `Error HTTP ${response.status}` };
    }
    return {
      notifications: Array.isArray(body.notifications) ? body.notifications : [],
      unread: Number(body.unread || 0),
      error: "",
    };
  } catch (error) {
    return { notifications: [], unread: 0, error: error?.message || "No se pudieron consultar las notificaciones." };
  }
}

export async function markIncidentNotificationsRead(ids = []) {
  try {
    const response = await authenticatedFetch(`${API_BASE}/admin/incidents/notifications/read`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: Array.isArray(ids) ? ids : [] }),
    });
    if (!response.ok) return false;
    window.dispatchEvent(new Event("meditrust:notifications-updated"));
    return true;
  } catch {
    return false;
  }
}

export function describeFiles(files) {
  return (files || []).map((item) => {
    const file = item?.file || item;
    return {
      name: file?.name || "archivo",
      size: Number(file?.size || 0),
      content_type: file?.type || "desconocido",
    };
  });
}

/**
 * Elimina reportes que quedaron en cola para un lote que ya se sincronizó.
 * Evita crear una incidencia obsoleta después de recuperar la conexión.
 */
export function discardPendingIncidentsForUpload(clientUploadId) {
  const uploadId = String(clientUploadId || "").trim();
  if (!uploadId) return 0;

  const queue = readQueue();
  const remaining = queue.filter(
    (item) => String(item?.payload?.context?.client_upload_id || "") !== uploadId
  );
  const removed = queue.length - remaining.length;
  if (removed) writeQueue(remaining);
  return removed;
}
