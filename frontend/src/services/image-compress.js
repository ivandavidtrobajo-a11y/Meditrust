/**
 * Reduce las fotos de cámara del móvil antes de guardarlas en IndexedDB y
 * enviarlas. Una foto de 12 MP (3-8 MB) se convierte en una imagen legible de
 * ~200-600 KB, lo que evita cuotas de almacenamiento y subidas lentas que
 * terminan en errores de red intermitentes.
 *
 * Si el navegador no puede decodificar o comprimir el archivo, se devuelve el
 * archivo original sin alterarlo.
 */

const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_DIMENSION = 1920;
const COMPRESS_THRESHOLD_BYTES = 1.2 * 1024 * 1024;
const JPEG_QUALITY = 0.85;

const loadImageSource = async (file) => {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close?.(),
      };
    } catch {
      // Algunos navegadores móviles no decodifican ciertos formatos con
      // createImageBitmap; se intenta con <img>.
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("No se pudo leer la imagen seleccionada."));
      element.src = objectUrl;
    });
    return {
      source: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      release: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
};

const canvasToBlob = (canvas, type, quality) =>
  new Promise((resolve) => {
    if (typeof canvas.toBlob !== "function") {
      resolve(null);
      return;
    }
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });

const replaceExtension = (name, extension) => {
  const base = String(name || "captura").replace(/\.[^.]+$/, "");
  return `${base}.${extension}`;
};

export async function prepareCaptureFile(file, options = {}) {
  if (!file || !ACCEPTED_TYPES.includes(file.type)) return file;

  const maxDimension = Number(options.maxDimension || MAX_DIMENSION);
  const threshold = Number(options.thresholdBytes || COMPRESS_THRESHOLD_BYTES);
  const quality = Number(options.quality || JPEG_QUALITY);

  let loaded = null;
  try {
    loaded = await loadImageSource(file);
    const { source, width, height } = loaded;
    if (!width || !height) return file;

    const scale = Math.min(1, maxDimension / Math.max(width, height));
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    if (scale === 1 && file.size <= threshold) return file;

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext("2d");
    if (!context) return file;

    // Fondo blanco para que un PNG con transparencia no se vea negro en JPEG.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, targetWidth, targetHeight);
    if ("imageSmoothingQuality" in context) context.imageSmoothingQuality = "high";
    context.drawImage(source, 0, 0, targetWidth, targetHeight);

    const outputType = file.type === "image/png" ? "image/png" : "image/jpeg";
    const blob = await canvasToBlob(canvas, outputType, quality);
    if (!blob || blob.size >= file.size) return file;

    const filename =
      outputType === file.type ? file.name : replaceExtension(file.name, "jpg");
    try {
      return new File([blob], filename, {
        type: outputType,
        lastModified: file.lastModified || Date.now(),
      });
    } catch {
      // Navegadores antiguos sin constructor File: se usa Blob con nombre.
      const fallback = blob;
      fallback.name = filename;
      fallback.lastModified = file.lastModified || Date.now();
      return fallback;
    }
  } catch {
    return file;
  } finally {
    try {
      loaded?.release?.();
    } catch {
      // Ignorar errores al liberar el bitmap.
    }
  }
}
