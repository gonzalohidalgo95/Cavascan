import { useCallback, useMemo, useRef, useState } from "react";
import type {
  ExtractedImageBox,
  ExtractedListItem,
  ImageSearchApiResponse,
  ListImportItem,
  WineItem,
} from "../types/wine";
import { fetchProxiedImageAsDataUrl } from "../lib/storage";
import {
  attachCachedImageToEnrichCache,
  fetchEnrichWithCache,
} from "../lib/enrichCache";

interface UseListImportOptions {
  onImportWine: (wine: WineItem) => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("No se pudo leer el archivo seleccionado."));
    reader.readAsDataURL(file);
  });
}

function prepareImageDataUrlForListOcr(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      // Ensure transparent PNGs keep a crisp white background instead of turning black in JPEG
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function extractMimeFromDataUrl(dataUrl: string, fallback: string): string {
  const match = dataUrl.match(/^data:([^;]+);base64,/i);
  const raw = (match?.[1] || fallback).toLowerCase().trim();
  return raw === "image/jpg" ? "image/jpeg" : raw;
}

function cropBoxFromImage(
  sourceDataUrl: string,
  box: ExtractedImageBox
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const sx = Math.max(0, Math.floor((box.xmin / 1000) * img.width));
      const sy = Math.max(0, Math.floor((box.ymin / 1000) * img.height));
      const ex = Math.min(img.width, Math.ceil((box.xmax / 1000) * img.width));
      const ey = Math.min(img.height, Math.ceil((box.ymax / 1000) * img.height));
      const sw = ex - sx;
      const sh = ey - sy;
      if (sw < 24 || sh < 24) {
        resolve("");
        return;
      }
      const canvas = document.createElement("canvas");
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve("");
        return;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      resolve(canvas.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = () => resolve("");
    img.src = sourceDataUrl;
  });
}

function dedupeWordsClient(text: string): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const part of text.trim().split(/\s+/)) {
    const key = part
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    kept.push(part);
  }
  return kept.join(" ");
}

export function useListImport({ onImportWine }: UseListImportOptions) {
  const [phase, setPhase] = useState<
    "idle" | "extracting" | "importing" | "completed" | "error"
  >("idle");
  const [fileName, setFileName] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [items, setItems] = useState<ListImportItem[]>([]);
  const runTokenRef = useRef(0);

  const updateItem = useCallback(
    (id: string, patch: Partial<ListImportItem>) => {
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
      );
    },
    []
  );

  const resetImport = useCallback(() => {
    runTokenRef.current += 1;
    setPhase("idle");
    setFileName("");
    setErrorMessage(null);
    setItems([]);
  }, []);

  const cancelImport = useCallback(() => {
    runTokenRef.current += 1;
    setPhase((prev) => (prev === "extracting" || prev === "importing" ? "completed" : prev));
  }, []);

  const processFile = useCallback(
    async (
      file: File,
      options: {
        searchMissingImages?: boolean;
        enrichMissingPrices?: boolean;
      } = {}
    ) => {
      const searchMissingImages = options.searchMissingImages ?? true;
      const enrichMissingPrices = options.enrichMissingPrices ?? true;

      const isPdf =
        file.type === "application/pdf" ||
        file.name.toLowerCase().endsWith(".pdf");
      const isImage =
        file.type.startsWith("image/") ||
        /\.(jpe?g|png|webp|heic|heif|bmp)$/i.test(file.name);

      if (!isPdf && !isImage) {
        setPhase("error");
        setErrorMessage(
          "Formato no admitido. Elegí un archivo PDF o una imagen (JPG, PNG, WEBP)."
        );
        return;
      }

      if (file.size > 16 * 1024 * 1024) {
        setPhase("error");
        setErrorMessage(
          "El archivo supera los 16 MB. Probá con un PDF más liviano o una imagen comprimida."
        );
        return;
      }

      const token = ++runTokenRef.current;
      setFileName(file.name);
      setErrorMessage(null);
      setItems([]);
      setPhase("extracting");

      try {
        const rawDataUrl = await readFileAsDataUrl(file);
        if (runTokenRef.current !== token) return;

        const mimeType = isPdf
          ? "application/pdf"
          : file.type || "image/jpeg";
        const preparedDataUrl = isImage
          ? await prepareImageDataUrlForListOcr(rawDataUrl)
          : rawDataUrl;

        if (runTokenRef.current !== token) return;

        const actualMimeType = isPdf
          ? "application/pdf"
          : extractMimeFromDataUrl(preparedDataUrl, mimeType);

        const res = await fetch("/api/wine/import-list", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(60000),
          body: JSON.stringify({
            fileBase64: preparedDataUrl,
            mimeType: actualMimeType,
            fileName: file.name,
          }),
        });

        const rawBody = await res.text();
        let payload: {
          totalFound?: number;
          items?: ExtractedListItem[];
          error?: string;
        } = {};
        try {
          payload = rawBody ? (JSON.parse(rawBody) as typeof payload) : {};
        } catch {
          payload = {};
        }

        if (runTokenRef.current !== token) return;

        if (!res.ok) {
          setPhase("error");
          setErrorMessage(
            payload.error ||
              (res.status === 413
                ? "El archivo es demasiado pesado para procesar. Probá con uno más liviano."
                : "No se pudo leer el archivo seleccionado.")
          );
          return;
        }

        const extractedList = payload.items || [];
        if (extractedList.length === 0) {
          setPhase("error");
          setErrorMessage(
            "No se detectaron vinos ni destilados legibles en este archivo."
          );
          return;
        }

        const initialItems: ListImportItem[] = await Promise.all(
          extractedList.map(async (extracted, idx) => {
            let croppedImageDataUrl = "";
            if (isImage && extracted.imageBox) {
              croppedImageDataUrl = await cropBoxFromImage(
                preparedDataUrl,
                extracted.imageBox
              );
            }
            return {
              id: `imp-${token}-${idx}`,
              extracted,
              croppedImageDataUrl: croppedImageDataUrl || undefined,
              status: "pending" as const,
            };
          })
        );

        if (runTokenRef.current !== token) return;

        setItems(initialItems);
        setPhase("importing");

        const processEntry = async (entry: ListImportItem) => {
          if (runTokenRef.current !== token) return;

          const ext = entry.extracted;
          let scannedImageDataUrl = entry.croppedImageDataUrl || "";
          let storeImageDataUrl: string | undefined;
          let storeImageUrl = "";
          let finalPrice = ext.precio;
          let finalFuentePrecio = ext.precio !== null ? "Lista importada" : "";
          let finalProductoUrl = "";
          let finalBodega = ext.bodega;
          let finalVarietal = ext.varietal;
          let finalCosecha = ext.cosecha;
          let finalRegion = ext.region;
          let wasEnriched = false;

          try {
            if (!scannedImageDataUrl && searchMissingImages) {
              updateItem(entry.id, {
                status: "searching_image",
                statusDetail: "Buscando imagen del producto...",
              });

              const searchQuery = dedupeWordsClient(
                [ext.bodega, ext.nombre, ext.varietal].filter(Boolean).join(" ")
              );

              try {
                const imgRes = await fetch("/api/wine/images", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  signal: AbortSignal.timeout(7000),
                  body: JSON.stringify({
                    query: searchQuery,
                    nombre: ext.nombre,
                    bodega: ext.bodega,
                    varietal: ext.varietal,
                    cosecha: ext.cosecha,
                    tipo: ext.tipo,
                    fast: true,
                  }),
                });
                if (imgRes.ok) {
                  const imgData = (await imgRes.json()) as ImageSearchApiResponse;
                  const candidates = (imgData.images || []).slice(0, 3);
                  for (const cand of candidates) {
                    if (runTokenRef.current !== token) return;
                    let downloaded = await fetchProxiedImageAsDataUrl(
                      cand.imageUrl,
                      3500
                    );
                    if (
                      !downloaded &&
                      cand.thumbUrl &&
                      cand.thumbUrl !== cand.imageUrl
                    ) {
                      downloaded = await fetchProxiedImageAsDataUrl(
                        cand.thumbUrl,
                        3500
                      );
                    }
                    if (downloaded) {
                      storeImageDataUrl = downloaded;
                      storeImageUrl = cand.imageUrl;
                      break;
                    }
                  }
                }
              } catch {
                // Continue importing item even if remote image search failed
              }
            }

            if (runTokenRef.current !== token) return;

            if (enrichMissingPrices && finalPrice === null) {
              updateItem(entry.id, {
                status: "importing",
                statusDetail: "Buscando precio en vinotecas...",
                foundImageDataUrl: storeImageDataUrl,
                foundImageUrl: storeImageUrl || undefined,
              });
              try {
                const enrichParams = {
                  nombre: ext.nombre,
                  bodega: ext.bodega,
                  varietal: ext.varietal,
                  region: ext.region,
                  query: dedupeWordsClient(
                    [ext.bodega, ext.nombre].filter(Boolean).join(" ")
                  ),
                  fast: true,
                };
                const enrichData = await fetchEnrichWithCache(enrichParams, {
                  signal: AbortSignal.timeout(6000),
                });
                const best =
                  enrichData.bestMatch ?? enrichData.matches?.[0] ?? null;
                if (best) {
                  if (best.precio !== null) {
                    finalPrice = best.precio;
                    finalFuentePrecio = best.fuente;
                  }
                  finalProductoUrl = best.productoUrl || "";
                  finalBodega = finalBodega || best.bodega || "";
                  finalVarietal = finalVarietal || best.varietal || "";
                  finalCosecha = finalCosecha || best.cosecha || "";
                  finalRegion = finalRegion || best.region || "";
                  if (!storeImageDataUrl && !scannedImageDataUrl) {
                    if (enrichData.cachedImageDataUrl) {
                      storeImageDataUrl = enrichData.cachedImageDataUrl;
                      storeImageUrl = enrichData.cachedImageUrl || best.imagenUrl;
                    } else if (best.imagenUrl) {
                      const storeImg = await fetchProxiedImageAsDataUrl(
                        best.imagenUrl,
                        3500
                      );
                      if (storeImg) {
                        storeImageDataUrl = storeImg;
                        storeImageUrl = best.imagenUrl;
                        void attachCachedImageToEnrichCache(
                          enrichParams,
                          best.imagenUrl,
                          storeImg
                        );
                      }
                    }
                  }
                  wasEnriched = true;
                }
              } catch {
                // Keep item even if price lookup fails
              }
            }

            if (runTokenRef.current !== token) return;

            const nowIso = new Date().toISOString();
            const wineId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const newWine: WineItem = {
              id: wineId,
              nombre: ext.nombre,
              bodega: finalBodega,
              varietal: finalVarietal,
              tipo: ext.tipo,
              cosecha: finalCosecha,
              region: finalRegion,
              volumen: ext.volumen || "750 ml",
              precio: finalPrice,
              precioEtiqueta: ext.precio,
              cantidad: Math.max(1, ext.cantidad || 1),
              fuentePrecio: finalFuentePrecio,
              productoUrl: finalProductoUrl,
              notas: ext.notas,
              scannedImageDataUrl,
              storeImageDataUrl,
              storeImageUrl: storeImageUrl || undefined,
              activeImage: scannedImageDataUrl ? "scanned" : "store",
              scannedAt: nowIso,
              updatedAt: nowIso,
              enriched: wasEnriched,
            };

            onImportWine(newWine);

            updateItem(entry.id, {
              status: "done",
              wineId,
              foundImageDataUrl: storeImageDataUrl,
              foundImageUrl: storeImageUrl || undefined,
              statusDetail: storeImageDataUrl
                ? "Cargado con imagen"
                : scannedImageDataUrl
                  ? "Imagen del archivo"
                  : "Cargado sin imagen",
            });
          } catch {
            updateItem(entry.id, {
              status: "error",
              statusDetail: "Error al cargar este producto",
            });
          }
        };

        const concurrency = Math.min(4, initialItems.length);
        let nextIndex = 0;
        const workers = Array.from({ length: concurrency }, async () => {
          while (nextIndex < initialItems.length && runTokenRef.current === token) {
            const idx = nextIndex++;
            await processEntry(initialItems[idx]);
          }
        });
        await Promise.all(workers);

        if (runTokenRef.current === token) {
          setPhase("completed");
        }
      } catch (err) {
        if (runTokenRef.current === token) {
          setPhase("error");
          const isTimeout =
            err instanceof Error &&
            (err.name === "TimeoutError" || err.name === "AbortError");
          setErrorMessage(
            isTimeout
              ? "El archivo tardó demasiado en procesarse. Probá con un PDF más corto o una imagen más nítida."
              : "No se pudo conectar para analizar el archivo."
          );
        }
      }
    },
    [onImportWine, updateItem]
  );

  const stats = useMemo(() => {
    let pending = 0;
    let processing = 0;
    let done = 0;
    let error = 0;
    for (const item of items) {
      if (item.status === "pending") pending++;
      else if (item.status === "searching_image" || item.status === "importing") processing++;
      else if (item.status === "done") done++;
      else if (item.status === "error") error++;
    }
    return {
      total: items.length,
      pending,
      processing,
      done,
      error,
      isRunning: phase === "extracting" || phase === "importing",
    };
  }, [items, phase]);

  return {
    phase,
    fileName,
    errorMessage,
    items,
    stats,
    processFile,
    cancelImport,
    resetImport,
  };
}
