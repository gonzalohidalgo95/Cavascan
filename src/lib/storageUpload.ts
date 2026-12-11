import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { storage } from "./firebase";

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export async function validateAndUploadImageToStorage(
  fileOrBlob: Blob,
  storagePath: string
): Promise<{ storagePath: string; downloadUrl: string }> {
  const mime = (fileOrBlob.type || "").toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(mime)) {
    throw new Error("Solo se permiten imágenes JPEG, PNG o WEBP.");
  }
  if (fileOrBlob.size <= 0 || fileOrBlob.size > MAX_IMAGE_BYTES) {
    throw new Error("La imagen no debe superar los 2 MB.");
  }

  const cleanPath = storagePath.replace(/^\/+/, "").replace(/\.\./g, "");
  const storageRef = ref(storage, cleanPath);
  const snap = await uploadBytes(storageRef, fileOrBlob, {
    contentType: mime,
    cacheControl: "public,max-age=86400",
  });
  const downloadUrl = await getDownloadURL(snap.ref);
  return { storagePath: cleanPath, downloadUrl };
}

export async function dataUrlToImageBlob(dataUrl: string): Promise<Blob | null> {
  if (!dataUrl || !dataUrl.startsWith("data:image/")) return null;
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    if (!ALLOWED_MIME_TYPES.has(blob.type.toLowerCase())) {
      return null;
    }
    return blob;
  } catch {
    return null;
  }
}
