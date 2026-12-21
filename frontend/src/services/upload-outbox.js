import { authenticatedFetch } from "services/api-client";

/**
 * Bandeja de salida local para imágenes de la paciente.
 *
 * Los bytes viven en IndexedDB hasta que el servidor confirma el lote. La
 * subida es idempotente mediante `client_upload_id`, de modo que un reintento
 * nunca duplica capturas ni pierde el trabajo ya guardado.
 */

const DB_NAME = "meditrust-upload-outbox";
const DB_VERSION = 1;
const STORE_NAME = "uploads";
const PATIENT_INDEX = "patient_id";
const CREATED_INDEX = "created_at";

let databasePromise = null;

const hasIndexedDb = () => typeof indexedDB !== "undefined";

const openDatabase = () => {
  if (!hasIndexedDb()) {
    return Promise.reject(
      new Error("Este navegador no permite guardar imágenes pendientes de envío.")
    );
  }
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const database = request.result;
        const store = database.objectStoreNames.contains(STORE_NAME)
          ? request.transaction.objectStore(STORE_NAME)
          : database.createObjectStore(STORE_NAME, { keyPath: "id" });

        if (!store.indexNames.contains(PATIENT_INDEX)) {
          store.createIndex(PATIENT_INDEX, "patient_id", { unique: false });
        }
        if (!store.indexNames.contains(CREATED_INDEX)) {
          store.createIndex(CREATED_INDEX, "created_at", { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error || new Error("No se pudo abrir la bandeja de salida."));
      request.onblocked = () =>
        reject(new Error("La bandeja de salida está bloqueada por otra pestaña."));
    }).catch((error) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
};

const requestResult = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error("No se pudo acceder a la bandeja de salida."));
  });

const transactionComplete = (transaction) =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error || new Error("No se pudo guardar en la bandeja de salida."));
    transaction.onabort = () =>
      reject(transaction.error || new Error("La operación de la bandeja fue cancelada."));
  });

export function createOutboxId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `cap-${crypto.randomUUID()}`;
  }
  const random = `${Math.random().toString(36).slice(2)}${Math.random()
    .toString(36)
    .slice(2)}`;
  return `cap-${Date.now().toString(36)}-${random}`.slice(0, 120);
}

const toOutboxFile = (file) => ({
  name: file?.name || "captura",
  type: file?.type || "application/octet-stream",
  size: Number(file?.size || 0),
  last_modified: Number(file?.lastModified || 0),
  file,
});

export function createOutboxItem({ patientId, patientName, notes, files }) {
  const now = new Date().toISOString();
  return {
    id: createOutboxId(),
    patient_id: patientId,
    patient_name: patientName || "",
    notes: notes || "",
    files: (files || []).map(toOutboxFile),
    status: "pending",
    attempts: 0,
    next_retry_at: now,
    last_error: "",
    last_status: null,
    created_at: now,
    updated_at: now,
  };
}

export async function putOutboxItem(item) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readwrite");
  let writeError = null;
  try {
    transaction.objectStore(STORE_NAME).put({ ...item, updated_at: new Date().toISOString() });
  } catch (error) {
    writeError = error;
    transaction.abort();
  }
  try {
    await transactionComplete(transaction);
  } catch (error) {
    throw writeError || error;
  }
  return item;
}

export async function getOutboxItem(id) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readonly");
  return requestResult(transaction.objectStore(STORE_NAME).get(id));
}

export async function listOutboxItems(patientId) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readonly");
  const store = transaction.objectStore(STORE_NAME);
  const request =
    patientId && store.indexNames.contains(PATIENT_INDEX)
      ? store.index(PATIENT_INDEX).getAll(patientId)
      : store.getAll();
  const items = await requestResult(request);
  return (Array.isArray(items) ? items : []).sort((left, right) =>
    String(left.created_at || "").localeCompare(String(right.created_at || ""))
  );
}

export async function updateOutboxItem(id, patch) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readwrite");
  const store = transaction.objectStore(STORE_NAME);
  const request = store.get(id);
  let updated = null;
  let writeError = null;

  request.onsuccess = () => {
    const current = request.result;
    if (!current) return;
    updated = {
      ...current,
      ...patch,
      id: current.id,
      updated_at: new Date().toISOString(),
    };
    try {
      store.put(updated);
    } catch (error) {
      writeError = error;
      transaction.abort();
    }
  };

  try {
    await transactionComplete(transaction);
  } catch (error) {
    throw writeError || error;
  }
  return updated;
}

export async function deleteOutboxItem(id) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readwrite");
  transaction.objectStore(STORE_NAME).delete(id);
  await transactionComplete(transaction);
}

export async function countOutboxItems(patientId) {
  return (await listOutboxItems(patientId)).length;
}

export function isRetryableFailure(status) {
  if (!status) return true;
  if (status === 408 || status === 425 || status === 429) return true;
  return status >= 500;
}

export function nextRetryAt(attempts) {
  const exponent = Math.max(0, Math.min(Number(attempts || 1) - 1, 5));
  const delay = Math.min(10_000 * 2 ** exponent, 5 * 60_000);
  return new Date(Date.now() + delay).toISOString();
}

const NETWORK_ERROR_PATTERN =
  /failed to fetch|networkerror|network error|load failed|network request failed|err_internet|err_connection|err_name|err_timed_out|econn|timed out|timeout|abort/i;

/** Traduce fallos de red/tiempo de espera a un mensaje accionable en español. */
export function friendlyUploadError(error) {
  const raw = String(error?.message || error || "");
  if (error?.name === "AbortError" || /abort/i.test(raw)) {
    return "El envío tardó demasiado y se canceló. Se reintentará automáticamente.";
  }
  if (NETWORK_ERROR_PATTERN.test(raw) || error?.name === "TypeError") {
    return "No se pudo conectar con el servidor. Comprueba tu conexión a internet.";
  }
  return "No se pudo conectar con el servidor. Comprueba tu conexión a internet.";
}

export function friendlyHttpError(status, detail) {
  if (status === 408 || status === 504) {
    return "El servidor tardó demasiado en responder. La imagen se reintentará automáticamente.";
  }
  if (status === 502 || status === 503) {
    return "El servidor está temporalmente ocupado. La imagen se reintentará automáticamente.";
  }
  if (status === 429) {
    return "Hay demasiadas solicitudes en este momento. La imagen se reintentará automáticamente.";
  }
  if (detail) return detail;
  return `La API respondió con el estado ${status}.`;
}

const DEFAULT_UPLOAD_TIMEOUT_MS = 120_000;

/**
 * Envía un lote completo. El backend responde con las capturas existentes si
 * el lote ya se había sincronizado, por lo que esta función es segura ante
 * respuestas perdidas.
 */
export async function uploadOutboxItem(item, apiBase, options = {}) {
  const formData = new FormData();
  formData.append("patient_id", item.patient_id);
  formData.append("patient_name", item.patient_name || "");
  formData.append("notes", item.notes || "");
  formData.append("client_upload_id", item.id);

  (item.files || []).forEach((entry, index) => {
    const file = entry?.file || entry;
    formData.append("files", file, entry?.name || file?.name || `captura-${index + 1}`);
  });

  const timeoutMs = Number(options.timeoutMs ?? DEFAULT_UPLOAD_TIMEOUT_MS);
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer =
    controller && timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const response = await authenticatedFetch(`${apiBase}/patient-captures/`, {
      method: "POST",
      body: formData,
      ...(controller ? { signal: controller.signal } : {}),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: friendlyHttpError(response.status, typeof body.detail === "string" ? body.detail : ""),
        technical_error: typeof body.detail === "string" ? body.detail : "",
        body,
      };
    }
    return { ok: true, status: response.status, body };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      error: friendlyUploadError(error),
      technical_error: String(error?.message || error || ""),
      body: {},
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
