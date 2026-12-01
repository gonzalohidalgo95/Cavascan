import { useCallback, useMemo, useRef, useState } from "react";
import {
  appendWinePriceHistoryIfChanged,
  getCategoryFieldProfile,
  inferBeverageCategory,
  type ExtractedImageBox,
  type ExtractedListItem,
  type ImageSearchApiResponse,
  type ListImportItem,
  type WineItem,
} from "../types/wine";
import { authFetch } from "../lib/authFetch";
import { fetchProxiedImageAsDataUrl } from "../lib/storage";
import {
  attachCachedImageToEnrichCache,
  fetchEnrichWithCache,
} from "../lib/enrichCache";
import { normalizeBarcode } from "../lib/barcodeUtils";
import {
  findGlobalMatchForCandidate,
  findStrictInventoryDuplicate,
  normalizeGlobalText,
} from "../lib/globalCatalog";

export type ListImportDuplicateMode = "update_existing" | "create_new";
export type ListImportPriceMode = "as_extracted" | "cost_plus_margin" | "as_retail";

export function computeEffectiveImportPrices(
  ext: ExtractedListItem,
  importWithPrices: boolean,
  priceImportMode: ListImportPriceMode,
  retailMarginPct: number
): {
  costo: number | null;
  costoCaja: number | null;
  retailPrice: number | null;
  suggestedPrice: number | null;
  isSuggestedOnly: boolean;
  isCalculatedFromCost: boolean;
} {
  if (!importWithPrices) {
    return {
      costo: null,
      costoCaja: null,
      retailPrice: null,
      suggestedPrice: null,
      isSuggestedOnly: false,
      isCalculatedFromCost: false,
    };
  }

  const rawSuggested =
    ext.precioSugeridoBodega != null && Number.isFinite(ext.precioSugeridoBodega)
      ? Math.round(ext.precioSugeridoBodega)
      : null;

  const rawBoxCost =
    ext.costoCaja ??
    (ext.costo != null && ext.unidadesPorCaja && ext.unidadesPorCaja > 1
      ? Math.round(ext.costo * ext.unidadesPorCaja * 100) / 100
      : null);

  if (priceImportMode === "as_retail") {
    if (ext.precio != null) {
      return {
        costo: ext.costo ?? null,
        costoCaja: rawBoxCost,
        retailPrice: Math.round(ext.precio),
        suggestedPrice: rawSuggested,
        isSuggestedOnly: false,
        isCalculatedFromCost: false,
      };
    }
    const unitAsRetail = ext.costo ?? rawSuggested ?? null;
    return {
      costo: null,
      costoCaja: null,
      retailPrice: unitAsRetail !== null ? Math.round(unitAsRetail) : null,
      suggestedPrice: rawSuggested,
      isSuggestedOnly: false,
      isCalculatedFromCost: false,
    };
  }

  if (priceImportMode === "cost_plus_margin") {
    const baseCost = ext.costo ?? ext.precio ?? null;
    const safePct = Number.isFinite(retailMarginPct) && retailMarginPct >= 0 ? retailMarginPct : 50;
    const computedRetail =
      baseCost !== null
        ? Math.round(baseCost * (1 + safePct / 100))
        : ext.precio !== null
          ? Math.round(ext.precio)
          : rawSuggested;
    return {
      costo: baseCost,
      costoCaja:
        rawBoxCost ??
        (baseCost !== null && ext.unidadesPorCaja && ext.unidadesPorCaja > 1
          ? Math.round(baseCost * ext.unidadesPorCaja * 100) / 100
          : null),
      retailPrice: computedRetail,
      suggestedPrice: rawSuggested,
      isSuggestedOnly: false,
      isCalculatedFromCost: baseCost !== null,
    };
  }

  const retailPrice =
    ext.precio !== null
      ? Math.round(ext.precio)
      : rawSuggested !== null
        ? Math.round(rawSuggested)
        : null;
  return {
    costo: ext.costo ?? null,
    costoCaja: rawBoxCost,
    retailPrice,
    suggestedPrice: rawSuggested,
    isSuggestedOnly: ext.precio === null && rawSuggested !== null,
    isCalculatedFromCost: false,
  };
}

interface UseListImportOptions {
  existingWines: WineItem[];
  onImportWine: (wine: WineItem) => void;
  onUpdateExistingWine?: (wine: WineItem) => void;
  onContributeGlobalCatalog?: (wines: WineItem[]) => void;
}

export interface ListImportStartOptions {
  searchMissingImages: boolean;
  enrichMissingPrices: boolean;
  importWithPrices?: boolean;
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
      const pad = 2;
      const sx = Math.max(0, Math.floor(((box.xmin - pad) / 1000) * img.width));
      const sy = Math.max(0, Math.floor(((box.ymin - pad) / 1000) * img.height));
      const ex = Math.min(img.width, Math.ceil(((box.xmax + pad) / 1000) * img.width));
      const ey = Math.min(img.height, Math.ceil(((box.ymax + pad) / 1000) * img.height));
      const sw = ex - sx;
      const sh = ey - sy;
      if (sw < 20 || sh < 20) {
        resolve("");
        return;
      }
      const maxOut = 720;
      const outScale = Math.min(1, maxOut / Math.max(sw, sh));
      const dw = Math.max(1, Math.round(sw * outScale));
      const dh = Math.max(1, Math.round(sh * outScale));
      const canvas = document.createElement("canvas");
      canvas.width = dw;
      canvas.height = dh;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve("");
        return;
      }
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, dw, dh);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
      resolve(canvas.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = () => resolve("");
    img.src = sourceDataUrl;
  });
}

async function callImportListWithRetry(
  bodyPayload: Record<string, unknown>,
  signal: AbortSignal,
  onStatusUpdate?: (status: string) => void,
  maxRetries = 2
): Promise<{
  ok: boolean;
  status: number;
  payload: {
    totalFound?: number;
    items?: ExtractedListItem[];
    error?: string;
  };
}> {
  let lastStatus = 0;
  let lastPayload: { totalFound?: number; items?: ExtractedListItem[]; error?: string } = {};

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await authFetch("/api/wine/import-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify(bodyPayload),
      });

      lastStatus = res.status;
      const rawBody = await res.text();
      try {
        lastPayload = rawBody ? (JSON.parse(rawBody) as typeof lastPayload) : {};
      } catch {
        lastPayload = {};
      }

      if (res.ok) {
        return { ok: true, status: res.status, payload: lastPayload };
      }

      // If it's 429 (rate limit / quota) or 503 (transient overload), retry with backoff
      if ((res.status === 429 || res.status === 503) && attempt < maxRetries) {
        const retryHeader = res.headers.get("Retry-After");
        const parsedSec = retryHeader ? parseInt(retryHeader, 10) : NaN;
        const waitSec = Number.isFinite(parsedSec) && parsedSec > 0 && parsedSec <= 10
          ? parsedSec
          : 2.5 + attempt * 1.5;

        if (onStatusUpdate) {
          onStatusUpdate(
            `Límite momentáneo alcanzado. Reintentando lectura en ${Math.round(waitSec)}s (intento ${attempt + 1}/${maxRetries})...`
          );
        }
        await new Promise((r) => setTimeout(r, waitSec * 1000));
        continue;
      }

      return { ok: false, status: res.status, payload: lastPayload };
    } catch (err) {
      if (attempt < maxRetries && !(err instanceof DOMException && err.name === "AbortError")) {
        const waitSec = 2 + attempt * 1.5;
        if (onStatusUpdate) {
          onStatusUpdate(`Aguardando conexión para reintentar (${waitSec}s)...`);
        }
        await new Promise((r) => setTimeout(r, waitSec * 1000));
        continue;
      }
      return {
        ok: false,
        status: 0,
        payload: {
          error:
            err instanceof Error
              ? err.message
              : "Error de conexión al procesar el archivo.",
        },
      };
    }
  }

  return { ok: false, status: lastStatus, payload: lastPayload };
}

export interface PdfInspectionInfo {
  file: File;
  totalPages: number;
  looksTextOnly: boolean;
}

export interface PdfBatchProcessRange {
  startPage: number;
  endPage: number;
  useTextFast?: boolean;
  appendToExisting?: boolean;
}

async function inspectPdfMetadata(file: File): Promise<PdfInspectionInfo | null> {
  let loadingTask: { promise: Promise<any>; destroy: () => Promise<void> } | null = null;
  try {
    const [pdfjsLib, workerMod] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]);
    if (!pdfjsLib.GlobalWorkerOptions.workerSrc && workerMod?.default) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
    }
    const arrayBuffer = await file.arrayBuffer();
    loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
    const pdfDoc = await loadingTask.promise;
    try {
      const totalPages = pdfDoc.numPages;
      if (totalPages <= 0) return null;
      let totalSampleChars = 0;
      let sampleCount = 0;
      for (const p of [1, Math.min(2, totalPages)]) {
        if (p < 1 || p > totalPages) continue;
        const page = await pdfDoc.getPage(p);
        const tc = await page.getTextContent();
        const txt = tc.items
          .map((it: { str?: string }) => (typeof it.str === "string" ? it.str : ""))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        totalSampleChars += txt.length;
        sampleCount++;
        page.cleanup();
      }
      const avgChars = sampleCount > 0 ? totalSampleChars / sampleCount : 0;
      // Heuristic: pure tabular wholesale text lists (like Mistral / Bouchee) have > 1400 chars/page
      const looksTextOnly = avgChars >= 1400;
      return { file, totalPages, looksTextOnly };
    } finally {
      await pdfDoc.cleanup().catch(() => {});
    }
  } catch {
    return null;
  } finally {
    if (loadingTask) {
      await loadingTask.destroy().catch(() => {});
    }
  }
}

interface RenderedPdfPage {
  pageNumber: number;
  dataUrl: string;
  ocrText: string;
}

async function renderPdfPagesToJpegs(
  file: File,
  range: { startPage: number; endPage: number; textOnly?: boolean },
  onProgress: (message: string) => void,
  isCancelled: () => boolean
): Promise<{ totalPages: number; pages: RenderedPdfPage[] } | null> {
  let loadingTask: { promise: Promise<any>; destroy: () => Promise<void> } | null = null;
  try {
    const [pdfjsLib, workerMod] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]);
    if (!pdfjsLib.GlobalWorkerOptions.workerSrc && workerMod?.default) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
    }
    const arrayBuffer = await file.arrayBuffer();
    if (isCancelled()) return null;
    loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
    const pdfDoc = await loadingTask.promise;
    try {
      const totalPages = pdfDoc.numPages;
      if (totalPages <= 0) return null;
      const safeStart = Math.max(1, Math.min(totalPages, range.startPage));
      const safeEnd = Math.max(safeStart, Math.min(totalPages, range.endPage));
      const rendered: RenderedPdfPage[] = [];

      for (let pageNum = safeStart; pageNum <= safeEnd; pageNum++) {
        if (isCancelled()) return null;
        onProgress(
          `Preparando página ${pageNum} de ${safeEnd}${safeEnd < totalPages ? ` (total ${totalPages})` : ""}...`
        );
        const page = await pdfDoc.getPage(pageNum);
        const tc = await page.getTextContent();
        // Reconstruct lines roughly by Y coordinate for cleaner tabular hints
        let lastY: number | null = null;
        const textLines: string[] = [];
        let currentLine: string[] = [];
        for (const item of tc.items as Array<{ str?: string; transform?: number[] }>) {
          const str = typeof item.str === "string" ? item.str : "";
          if (!str) continue;
          const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
            if (currentLine.length > 0) textLines.push(currentLine.join(" ").trim());
            currentLine = [str];
          } else {
            currentLine.push(str);
          }
          if (y !== null) lastY = y;
        }
        if (currentLine.length > 0) textLines.push(currentLine.join(" ").trim());
        const ocrText = textLines.filter(Boolean).join("\n").slice(0, 14000);

        if (range.textOnly && ocrText.length >= 250) {
          rendered.push({ pageNumber: pageNum, dataUrl: "", ocrText });
          page.cleanup();
          continue;
        }

        const baseViewport = page.getViewport({ scale: 1 });
        const maxBase = Math.max(baseViewport.width, baseViewport.height, 1);
        const scale = Math.min(2.6, Math.max(1.3, 1800 / maxBase));
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          page.cleanup();
          continue;
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({
          canvas,
          canvasContext: ctx,
          viewport,
          background: "#FFFFFF",
        }).promise;
        const dataUrl = canvas.toDataURL("image/jpeg", 0.87);
        rendered.push({ pageNumber: pageNum, dataUrl, ocrText });
        page.cleanup();
        canvas.width = 0;
        canvas.height = 0;
      }
      return { totalPages, pages: rendered };
    } finally {
      await pdfDoc.cleanup().catch(() => {});
    }
  } catch (err) {
    console.warn("PDF page rendering failed, falling back to direct PDF upload:", err);
    return null;
  } finally {
    if (loadingTask) {
      await loadingTask.destroy().catch(() => {});
    }
  }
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

function parseFlexibleArsNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw * 100) / 100 : null;
  }
  const str = String(raw ?? "")
    .replace(/ars|\$/gi, "")
    .replace(/\s+/g, "")
    .trim();
  if (!str) return null;

  let normalized = str;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(str)) {
    normalized = str.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(str)) {
    normalized = str.replace(/,/g, "");
  } else if (str.includes(",") && !str.includes(".")) {
    normalized = str.replace(",", ".");
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed * 100) / 100;
}

type SpreadsheetColKey =
  | "nombre"
  | "bodega"
  | "varietal"
  | "tipo"
  | "cosecha"
  | "region"
  | "volumen"
  | "codigoBarra"
  | "costo"
  | "costoCaja"
  | "precio"
  | "precioSugeridoBodega"
  | "cantidad"
  | "unidadesPorCaja"
  | "notas";

function classifySpreadsheetHeader(rawHeader: unknown): SpreadsheetColKey | null {
  const h = normalizeGlobalText(String(rawHeader ?? "")).replace(/\s+/g, "");
  if (!h) return null;

  if (
    h.includes("sugerido") ||
    h.includes("pvp") ||
    h.includes("preciobodega") ||
    h === "lista"
  ) {
    return "precioSugeridoBodega";
  }
  if (
    h.includes("costocaja") ||
    h.includes("preciocaja") ||
    h.includes("valorcaja") ||
    h === "caja" ||
    h.includes("bulto")
  ) {
    return "costoCaja";
  }
  if (h.includes("costo") || h.includes("compra") || h === "neto") {
    return "costo";
  }
  if (
    h.includes("precio") ||
    h.includes("venta") ||
    h.includes("minorista") ||
    h === "valor" ||
    h === "importe"
  ) {
    return "precio";
  }
  if (
    h.includes("codigobarra") ||
    h.includes("codbarra") ||
    h.includes("barcode") ||
    h.includes("ean") ||
    h.includes("upc") ||
    h === "codigo" ||
    h === "sku" ||
    h === "plu"
  ) {
    return "codigoBarra";
  }
  if (h.includes("unidadesporcaja") || h.includes("uxb") || h.includes("porcaja")) {
    return "unidadesPorCaja";
  }
  if (
    h.includes("cantidad") ||
    h.includes("stock") ||
    h.includes("existencia") ||
    h === "cant" ||
    h === "unidades"
  ) {
    return "cantidad";
  }
  if (
    h === "nombre" ||
    h === "producto" ||
    h === "articulo" ||
    h === "etiqueta" ||
    h === "vino" ||
    h === "descripcion" ||
    h === "detalle" ||
    h === "item" ||
    h === "title"
  ) {
    return "nombre";
  }
  if (
    h.includes("bodega") ||
    h.includes("marca") ||
    h.includes("productor") ||
    h.includes("fabricante") ||
    h === "winery" ||
    h === "brand"
  ) {
    return "bodega";
  }
  if (h.includes("varietal") || h.includes("cepa") || h.includes("estilo") || h === "uva") {
    return "varietal";
  }
  if (
    h === "tipo" ||
    h.includes("categoria") ||
    h.includes("rubro") ||
    h.includes("familia") ||
    h === "clase"
  ) {
    return "tipo";
  }
  if (h.includes("cosecha") || h === "ano" || h === "anio" || h === "vintage") {
    return "cosecha";
  }
  if (h.includes("region") || h.includes("origen") || h.includes("zona")) {
    return "region";
  }
  if (
    h.includes("volumen") ||
    h.includes("presentacion") ||
    h.includes("contenido") ||
    h.includes("medida") ||
    h === "tamano" ||
    h === "ml" ||
    h === "cc"
  ) {
    return "volumen";
  }
  if (h.includes("nota") || h.includes("observ") || h === "obs") {
    return "notas";
  }
  return null;
}

function normalizeExcelCellValue(val: unknown): string | number {
  if (val === null || val === undefined) return "";
  if (typeof val === "number" || typeof val === "string") return val;
  if (typeof val === "boolean") return val ? "true" : "false";
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === "object") {
    const obj = val as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((r) =>
          r && typeof r === "object" && typeof (r as { text?: unknown }).text === "string"
            ? (r as { text: string }).text
            : ""
        )
        .join("");
    }
    if ("result" in obj && obj.result !== undefined) {
      return normalizeExcelCellValue(obj.result);
    }
    if (typeof obj.text === "string") return obj.text;
    if (typeof obj.hyperlink === "string") return obj.hyperlink;
  }
  return String(val);
}

function parseCsvRowsBounded(text: string, maxRows = 2500): unknown[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] || "";
  const semiCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const delimiter =
    tabCount > commaCount && tabCount > semiCount
      ? "\t"
      : semiCount > commaCount
        ? ";"
        : ",";

  const rows: unknown[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && clean[i + 1] === "\n") i += 1;
      row.push(cell.trim());
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      cell = "";
      if (rows.length >= maxRows) break;
    } else {
      cell += ch;
    }
  }

  if (rows.length < maxRows && (cell !== "" || row.length > 0)) {
    row.push(cell.trim());
    if (row.some((v) => v !== "")) rows.push(row);
  }
  return rows;
}

async function parseSpreadsheetFile(file: File): Promise<ExtractedListItem[]> {
  if (file.size > 12 * 1024 * 1024) {
    throw new Error("La planilla supera los 12 MB permitidos. Dividila en archivos más chicos.");
  }

  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith(".xls") && !lowerName.endsWith(".xlsx")) {
    throw new Error(
      "El formato antiguo .xls no está soportado por seguridad. Guardá el archivo como .xlsx o .csv desde Excel y volvé a subirlo."
    );
  }

  let rawRows: unknown[][] = [];
  const isCsv = lowerName.endsWith(".csv") || file.type === "text/csv";
  if (isCsv) {
    const text = await file.text();
    rawRows = parseCsvRowsBounded(text, 2500);
  } else {
    const buf = await file.arrayBuffer();
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buf);

    for (const worksheet of workbook.worksheets) {
      if (!worksheet || worksheet.rowCount === 0) continue;
      const collected: unknown[][] = [];
      worksheet.eachRow({ includeEmpty: false }, (excelRow) => {
        if (collected.length >= 2500) return;
        const arr: unknown[] = [];
        const rawVals = excelRow.values;
        if (Array.isArray(rawVals)) {
          for (let i = 1; i < Math.min(rawVals.length, 64); i++) {
            arr.push(normalizeExcelCellValue(rawVals[i]));
          }
        }
        if (arr.some((v) => String(v ?? "").trim() !== "")) {
          collected.push(arr);
        }
      });
      if (collected.length > 0) {
        rawRows = collected;
        break;
      }
    }
  }

  if (rawRows.length === 0) return [];

  let headerRowIdx = -1;
  let bestScore = 0;
  let colMap = new Map<SpreadsheetColKey, number>();

  const scanLimit = Math.min(12, rawRows.length);
  for (let r = 0; r < scanLimit; r++) {
    const row = rawRows[r] || [];
    const candidateMap = new Map<SpreadsheetColKey, number>();
    let score = 0;
    for (let c = 0; c < row.length; c++) {
      const key = classifySpreadsheetHeader(row[c]);
      if (key && !candidateMap.has(key)) {
        candidateMap.set(key, c);
        score += key === "nombre" ? 3 : 2;
      }
    }
    if (score > bestScore && candidateMap.size >= 2) {
      bestScore = score;
      headerRowIdx = r;
      colMap = candidateMap;
    }
  }

  const startRow = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;
  const out: ExtractedListItem[] = [];

  for (let r = startRow; r < rawRows.length && out.length < 500; r++) {
    const row = rawRows[r] || [];
    const nonEmptyCells = row.filter((v) => String(v ?? "").trim() !== "");
    if (nonEmptyCells.length === 0) continue;

    const cellStr = (key: SpreadsheetColKey): string => {
      const idx = colMap.get(key);
      if (idx === undefined) return "";
      return String(row[idx] ?? "").trim();
    };

    let nombre = cellStr("nombre");
    let bodega = cellStr("bodega");
    const varietal = cellStr("varietal");
    const rawTipo = cellStr("tipo");
    const cosecha = cellStr("cosecha");
    const region = cellStr("region");
    const volumen = cellStr("volumen") || "750 ml";
    const codigoBarra = normalizeBarcode(cellStr("codigoBarra")).slice(0, 64);
    const notas = cellStr("notas").slice(0, 200);

    let precio =
      colMap.has("precio") ? parseFlexibleArsNumber(row[colMap.get("precio")!]) : null;
    let costo =
      colMap.has("costo") ? parseFlexibleArsNumber(row[colMap.get("costo")!]) : null;
    let costoCaja =
      colMap.has("costoCaja") ? parseFlexibleArsNumber(row[colMap.get("costoCaja")!]) : null;
    const precioSugeridoBodega =
      colMap.has("precioSugeridoBodega")
        ? parseFlexibleArsNumber(row[colMap.get("precioSugeridoBodega")!])
        : null;

    if (headerRowIdx < 0) {
      const firstText = row.find((v) => {
        const s = String(v ?? "").trim();
        return s.length >= 2 && !/^\d+([.,]\d+)?$/.test(s);
      });
      if (!nombre && firstText) nombre = String(firstText).trim();
      if (precio === null) {
        const firstPrice = row
          .slice(1)
          .map((v) => parseFlexibleArsNumber(v))
          .find((n) => n !== null && n >= 50);
        if (firstPrice !== undefined) precio = firstPrice;
      }
    }

    if (!nombre || /^total|subtotal|iva|descuento/i.test(nombre)) continue;

    const rawCantidad =
      colMap.has("cantidad") ? parseFlexibleArsNumber(row[colMap.get("cantidad")!]) : null;
    const cantidad =
      rawCantidad !== null && rawCantidad >= 1 ? Math.min(10_000, Math.round(rawCantidad)) : 1;

    const rawUxb =
      colMap.has("unidadesPorCaja")
        ? parseFlexibleArsNumber(row[colMap.get("unidadesPorCaja")!])
        : null;
    const unidadesPorCaja =
      rawUxb !== null && rawUxb >= 1 ? Math.min(1000, Math.round(rawUxb)) : undefined;

    if (costo === null && costoCaja !== null && unidadesPorCaja && unidadesPorCaja >= 1) {
      costo = Math.round((costoCaja / unidadesPorCaja) * 100) / 100;
    } else if (costo !== null && costoCaja === null && unidadesPorCaja && unidadesPorCaja >= 1) {
      costoCaja = Math.round(costo * unidadesPorCaja * 100) / 100;
    }

    if (!bodega && colMap.has("bodega") === false && nombre.includes(" - ")) {
      const parts = nombre.split(" - ");
      if (parts.length === 2 && parts[0].length <= 50) {
        bodega = parts[0].trim();
        nombre = parts[1].trim();
      }
    }

    const tipo = inferBeverageCategory(rawTipo, `${nombre} ${varietal} ${bodega} ${notas}`);

    out.push({
      nombre: nombre.slice(0, 200),
      bodega: bodega.slice(0, 150),
      varietal: varietal.slice(0, 120),
      tipo,
      cosecha: cosecha.slice(0, 32),
      region: region.slice(0, 150),
      volumen: volumen.slice(0, 40) || "750 ml",
      costo,
      costoCaja,
      precio: precio !== null ? Math.round(precio) : null,
      precioSugeridoBodega:
        precioSugeridoBodega !== null ? Math.round(precioSugeridoBodega) : null,
      ...(codigoBarra ? { codigoBarra } : {}),
      ...(unidadesPorCaja ? { unidadesPorCaja } : {}),
      cantidad,
      notas,
    });
  }

  return out;
}

/**
 * Deterministic local parser for digital/tabular PDF text pages (exported from Excel/ERP).
 * Extracts lines that clearly carry a product name and at least one ARS price (e.g. "$ 4.800" or "$ 12.500,50")
 * so clean digital distributor lists do not waste Gemini quota before AI is even needed.
 */
function parseDigitalPdfTextItems(ocrText: string): ExtractedListItem[] {
  const lines = (ocrText || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length >= 6);

  if (lines.length < 3) return [];

  const priceTokenRegex = /(?:\$\s*)?\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?(?!\d)|(?:\$\s*)\d{3,7}(?:[.,]\d{1,2})?/g;
  const out: ExtractedListItem[] = [];

  for (const rawLine of lines) {
    if (
      /^(página|page|lista de precios|fecha|cuit|tel|whatsapp|subtotal|total|iva|condiciones|observaciones|bonificacion)/i.test(
        rawLine
      )
    ) {
      continue;
    }

    const priceMatches: Array<{ raw: string; index: number; value: number }> = [];
    let m: RegExpExecArray | null;
    priceTokenRegex.lastIndex = 0;
    while ((m = priceTokenRegex.exec(rawLine)) !== null) {
      const val = parseFlexibleArsNumber(m[0]);
      if (val !== null && val >= 50 && val <= 50_000_000) {
        priceMatches.push({ raw: m[0], index: m.index, value: val });
      }
    }

    if (priceMatches.length === 0) continue;

    // Extract candidate name before the first price token
    const firstPriceIdx = priceMatches[0].index;
    let descPart = rawLine.slice(0, firstPriceIdx).trim();
    if (descPart.length < 4) continue;

    // Detect optional leading EAN (8-14 digits) or short supplier code
    let codigoBarra = "";
    let codigoProveedor = "";
    const leadingCodeMatch = descPart.match(/^(\d{3,14})\s+(.+)$/);
    if (leadingCodeMatch) {
      const code = leadingCodeMatch[1];
      if (code.length >= 8 && code.length <= 14) {
        codigoBarra = code;
      } else {
        codigoProveedor = code;
      }
      descPart = leadingCodeMatch[2].trim();
    }

    // Detect pack pattern like "6x750" or "x6" or "750ml"
    let unidadesPorCaja: number | undefined;
    let volumen = "750 ml";
    const packMatch = descPart.match(/\b(\d{1,2})\s*[xX×]\s*(\d{2,4})\s*(?:ml|cc|g|gr)?\b/i);
    if (packMatch) {
      const u = Number(packMatch[1]);
      const v = Number(packMatch[2]);
      if (u >= 2 && u <= 100) unidadesPorCaja = u;
      if (v >= 50 && v <= 5000) volumen = `${v} ml`;
    } else {
      const volMatch = descPart.match(/\b(\d{2,4})\s*(?:ml|cc)\b/i);
      if (volMatch) volumen = `${volMatch[1]} ml`;
    }

    const cleanNombre = descPart
      .replace(/\s*[-–|]+\s*$/, "")
      .trim()
      .slice(0, 180);
    if (cleanNombre.length < 3 || /^\d+$/.test(cleanNombre)) continue;

    const mainPrice = priceMatches[priceMatches.length - 1].value;
    const altCost = priceMatches.length >= 2 ? priceMatches[0].value : null;

    out.push({
      nombre: cleanNombre,
      bodega: "",
      varietal: "",
      tipo: inferBeverageCategory(cleanNombre),
      cosecha: "",
      region: "",
      volumen,
      ...(codigoBarra ? { codigoBarra } : {}),
      ...(codigoProveedor ? { codigoProveedor } : {}),
      ...(unidadesPorCaja ? { unidadesPorCaja } : {}),
      costo: altCost !== null && altCost < mainPrice ? Math.round(altCost * 100) / 100 : null,
      costoCaja: null,
      precio: Math.round(mainPrice),
      precioSugeridoBodega: null,
      cantidad: 1,
      notas: "",
    });
  }

  return out.length >= 3 ? out : [];
}

export function useListImport({
  existingWines,
  onImportWine,
  onUpdateExistingWine,
  onContributeGlobalCatalog,
}: UseListImportOptions) {
  const [phase, setPhase] = useState<
    "idle" | "configure_pdf" | "extracting" | "review" | "importing" | "completed" | "error"
  >("idle");
  const [fileName, setFileName] = useState<string>("");
  const [pendingPdfConfig, setPendingPdfConfig] = useState<{
    file: File;
    totalPages: number;
    looksTextOnly: boolean;
    startPage: number;
    endPage: number;
    useTextFast: boolean;
  } | null>(null);
  const [lastPdfSession, setLastPdfSession] = useState<{
    file: File;
    totalPages: number;
    lastProcessedPage: number;
    useTextFast: boolean;
  } | null>(null);
  const [extractProgress, setExtractProgress] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [partialWarning, setPartialWarning] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState<boolean>(false);
  const [items, setItems] = useState<ListImportItem[]>([]);
  const [importWithPrices, setImportWithPrices] = useState<boolean>(true);
  const [priceImportMode, setPriceImportMode] =
    useState<ListImportPriceMode>("as_extracted");
  const [retailMarginPct, setRetailMarginPct] = useState<number>(50);
  const [searchMissingImages, setSearchMissingImages] = useState<boolean>(true);
  const [enrichMissingPrices, setEnrichMissingPrices] = useState<boolean>(true);
  const [replaceExistingImages, setReplaceExistingImages] = useState<boolean>(false);
  const [duplicateMode, setDuplicateMode] =
    useState<ListImportDuplicateMode>("update_existing");

  const runTokenRef = useRef(0);
  const lastAttemptRef = useRef<{ file: File; pdfRange?: PdfBatchProcessRange } | null>(null);
  const existingWinesRef = useRef(existingWines);
  existingWinesRef.current = existingWines;

  // Keep inventory duplicate flags live during review so reloading or re-importing never slips past
  const resolvedItems = useMemo(() => {
    if (phase !== "review" || items.length === 0) return items;
    return items.map((item) => {
      if (item.isDuplicateInBatch) return item;
      const liveDup = findStrictInventoryDuplicate(
        {
          nombre: item.extracted.nombre,
          bodega: item.extracted.bodega,
          varietal: item.extracted.varietal,
          tipo: item.extracted.tipo,
          volumen: item.extracted.volumen,
          codigoBarra: item.extracted.codigoBarra,
        },
        existingWines
      );
      if (liveDup) {
        if (
          item.isDuplicateInInventory &&
          item.duplicateWineId === liveDup.id &&
          item.duplicateWineName === liveDup.nombre
        ) {
          return item;
        }
        return {
          ...item,
          isDuplicateInInventory: true,
          duplicateWineId: liveDup.id,
          duplicateWineName: liveDup.nombre,
        };
      }
      return item;
    });
  }, [existingWines, items, phase]);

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
    lastAttemptRef.current = null;
    setPhase("idle");
    setFileName("");
    setPendingPdfConfig(null);
    setLastPdfSession(null);
    setExtractProgress(null);
    setErrorMessage(null);
    setPartialWarning(null);
    setCanRetry(false);
    setItems([]);
    setDuplicateMode("update_existing");
    setReplaceExistingImages(false);
  }, []);

  const cancelImport = useCallback(() => {
    runTokenRef.current += 1;
    setPhase((prev) => (prev === "extracting" || prev === "importing" ? "completed" : prev));
  }, []);

  const toggleItemSelected = useCallback((id: string) => {
    setItems((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, selected: !item.selected } : item
      )
    );
  }, []);

  const selectAllNonDuplicates = useCallback(() => {
    const liveWines = existingWinesRef.current;
    setItems((prev) =>
      prev.map((item) => {
        const dup =
          item.isDuplicateInBatch ||
          Boolean(
            findStrictInventoryDuplicate(
              {
                nombre: item.extracted.nombre,
                bodega: item.extracted.bodega,
                varietal: item.extracted.varietal,
                tipo: item.extracted.tipo,
                volumen: item.extracted.volumen,
                codigoBarra: item.extracted.codigoBarra,
              },
              liveWines
            )
          );
        return { ...item, selected: !dup };
      })
    );
  }, []);

  const selectDuplicatesForUpdate = useCallback(() => {
    setDuplicateMode("update_existing");
    setImportWithPrices(true);
    setItems((prev) =>
      prev.map((item) => ({
        ...item,
        selected: !item.isDuplicateInBatch,
      }))
    );
  }, []);

  const selectAllItems = useCallback(() => {
    setItems((prev) =>
      prev.map((item) => ({
        ...item,
        selected: !item.isDuplicateInBatch,
      }))
    );
  }, []);

  const deselectAllItems = useCallback(() => {
    setItems((prev) => prev.map((item) => ({ ...item, selected: false })));
  }, []);

  const executeFileExtraction = useCallback(
    async (
      file: File,
      pdfRange?: PdfBatchProcessRange
    ) => {
      const lowerName = file.name.toLowerCase();
      const isPdf = file.type === "application/pdf" || lowerName.endsWith(".pdf");
      const isSpreadsheet =
        /\.(xlsx|xls|csv)$/i.test(lowerName) ||
        file.type.includes("spreadsheetml") ||
        file.type === "application/vnd.ms-excel" ||
        file.type === "text/csv";

      const token = ++runTokenRef.current;
      const appendExisting = Boolean(pdfRange?.appendToExisting);
      const prevItemsSnapshot = appendExisting ? items : [];
      lastAttemptRef.current = { file, pdfRange };
      setFileName(file.name);
      setExtractProgress(null);
      setErrorMessage(null);
      setPartialWarning(null);
      setCanRetry(false);
      if (!appendExisting) {
        setItems([]);
      }
      setPhase("extracting");

      try {
        let extractedWithCrops: Array<{
          extracted: ExtractedListItem;
          croppedImageDataUrl: string;
        }> = [];

        if (isSpreadsheet) {
          setExtractProgress("Leyendo planilla...");
          const parsedRows = await parseSpreadsheetFile(file);
          if (runTokenRef.current !== token) return;
          if (parsedRows.length === 0) {
            setPhase("error");
            setErrorMessage(
              "No se detectaron productos legibles en la planilla Excel/CSV. Verificá que haya una columna de Nombre/Producto."
            );
            return;
          }
          extractedWithCrops = parsedRows.map((extracted) => ({
            extracted,
            croppedImageDataUrl: "",
          }));
        } else if (isPdf) {
          const activeStart = Math.max(1, pdfRange?.startPage ?? 1);
          const activeEnd = Math.max(activeStart, pdfRange?.endPage ?? 30);
          const useTextOnly = Boolean(pdfRange?.useTextFast);

          const renderedResult = await renderPdfPagesToJpegs(
            file,
            {
              startPage: activeStart,
              endPage: activeEnd,
              textOnly: useTextOnly,
            },
            (msg) => {
              if (runTokenRef.current === token) setExtractProgress(msg);
            },
            () => runTokenRef.current !== token
          );
          if (runTokenRef.current !== token) return;

          if (renderedResult && renderedResult.pages.length > 0) {
            const { totalPages, pages: renderedPages } = renderedResult;
            const perPageResults: Array<
              Array<{ extracted: ExtractedListItem; croppedImageDataUrl: string }>
            > = Array.from({ length: renderedPages.length }, () => []);
            let nextPageIdx = 0;
            let completedPages = 0;
            let lastApiError = "";
            let anyPageSucceeded = false;

            const actualEndPage =
              renderedPages[renderedPages.length - 1]?.pageNumber ?? activeEnd;
            setLastPdfSession({
              file,
              totalPages,
              lastProcessedPage: actualEndPage,
              useTextFast: useTextOnly,
            });

            setExtractProgress(
              `Analizando página ${renderedPages[0].pageNumber} de ${actualEndPage} (productos, precios, EAN y fotos)...`
            );

            // Process sequentially (1 page at a time) to avoid bursting Gemini RPM/TPM limits,
            // and parse clean digital tabular text locally first when available.
            let geminiCallsDone = 0;
            let failedPagesCount = 0;
            for (let idx = 0; idx < renderedPages.length; idx++) {
              if (runTokenRef.current !== token) return;
              const page = renderedPages[idx];
              const sendAsText = useTextOnly && !page.dataUrl && page.ocrText.length >= 200;

              if (sendAsText) {
                const localItems = parseDigitalPdfTextItems(page.ocrText);
                if (localItems.length >= 3) {
                  anyPageSucceeded = true;
                  perPageResults[idx] = localItems.map((extracted) => ({
                    extracted,
                    croppedImageDataUrl: "",
                  }));
                  completedPages++;
                  if (runTokenRef.current === token) {
                    setExtractProgress(
                      `Analizadas ${completedPages} de ${renderedPages.length} páginas (lectura local rápida)...`
                    );
                  }
                  continue;
                }
              }

              if (geminiCallsDone > 0) {
                await new Promise((r) => setTimeout(r, 850));
                if (runTokenRef.current !== token) return;
              }
              geminiCallsDone++;

              try {
                const outcome = await callImportListWithRetry(
                  {
                    fileBase64: sendAsText ? page.ocrText : page.dataUrl,
                    mimeType: sendAsText ? "text/plain" : "image/jpeg",
                    fileName: file.name,
                    pageNumber: page.pageNumber,
                    totalPages,
                    ocrTextHint: !sendAsText ? page.ocrText : undefined,
                  },
                  AbortSignal.timeout(65000),
                  (statusMsg) => {
                    if (runTokenRef.current === token) {
                      setExtractProgress(`Página ${page.pageNumber}: ${statusMsg}`);
                    }
                  },
                  2
                );

                if (runTokenRef.current !== token) return;

                if (!outcome.ok) {
                  failedPagesCount++;
                  lastApiError =
                    outcome.payload.error ||
                    `Error leyendo página ${page.pageNumber} (${outcome.status})`;
                } else {
                  anyPageSucceeded = true;
                  const pageItems = outcome.payload.items || [];
                  const croppedRows = await Promise.all(
                    pageItems.map(async (extracted) => {
                      let croppedImageDataUrl = "";
                      if (extracted.imageBox && page.dataUrl) {
                        croppedImageDataUrl = await cropBoxFromImage(
                          page.dataUrl,
                          extracted.imageBox
                        );
                      }
                      return { extracted, croppedImageDataUrl };
                    })
                  );
                  perPageResults[idx] = croppedRows;
                }
              } catch (pageErr) {
                failedPagesCount++;
                lastApiError =
                  pageErr instanceof Error
                    ? pageErr.message
                    : `Error leyendo página ${page.pageNumber}`;
              } finally {
                completedPages++;
                if (runTokenRef.current === token) {
                  setExtractProgress(
                    `Analizadas ${completedPages} de ${renderedPages.length} páginas del rango...`
                  );
                }
              }
            }

            if (runTokenRef.current !== token) return;

            extractedWithCrops = perPageResults.flat();

            if (!anyPageSucceeded && lastApiError) {
              setPhase("error");
              setCanRetry(true);
              setErrorMessage(lastApiError);
              return;
            }
            if (failedPagesCount > 0 && lastApiError) {
              setPartialWarning(
                `Se extrajeron ${extractedWithCrops.length} productos, pero ${failedPagesCount} página(s) no pudieron leerse (${lastApiError}).`
              );
            }
          }

          // Fallback to direct PDF upload only if page rendering failed completely
          if (extractedWithCrops.length === 0 && !renderedResult) {
            setExtractProgress("Leyendo PDF completo...");
            const rawDataUrl = await readFileAsDataUrl(file);
            if (runTokenRef.current !== token) return;

            const outcome = await callImportListWithRetry(
              {
                fileBase64: rawDataUrl,
                mimeType: "application/pdf",
                fileName: file.name,
              },
              AbortSignal.timeout(70000),
              (statusMsg) => {
                if (runTokenRef.current === token) setExtractProgress(statusMsg);
              },
              2
            );

            if (runTokenRef.current !== token) return;

            if (!outcome.ok) {
              setPhase("error");
              setCanRetry(outcome.status === 429 || outcome.status === 503 || outcome.status === 0);
              setErrorMessage(
                outcome.payload.error ||
                  (outcome.status === 413
                    ? "El archivo es demasiado pesado para procesar. Probá con uno más liviano."
                    : "No se pudo leer el archivo seleccionado.")
              );
              return;
            }

            const directItems = outcome.payload.items || [];
            if (directItems.length === 0) {
              setPhase("error");
              setErrorMessage(
                "No se detectaron productos ni precios legibles en este archivo."
              );
              return;
            }
            extractedWithCrops = directItems.map((extracted) => ({
              extracted,
              croppedImageDataUrl: "",
            }));
          }

          if (extractedWithCrops.length === 0 && !appendExisting) {
            setPhase("error");
            setErrorMessage(
              "No se detectaron productos en las páginas seleccionadas. Probá eligiendo otro rango de páginas."
            );
            return;
          }
        } else {
          setExtractProgress("Analizando imagen...");
          const rawDataUrl = await readFileAsDataUrl(file);
          if (runTokenRef.current !== token) return;

          const preparedDataUrl = await prepareImageDataUrlForListOcr(rawDataUrl);
          if (runTokenRef.current !== token) return;

          const actualMimeType = extractMimeFromDataUrl(
            preparedDataUrl,
            file.type || "image/jpeg"
          );

          const outcome = await callImportListWithRetry(
            {
              fileBase64: preparedDataUrl,
              mimeType: actualMimeType,
              fileName: file.name,
            },
            AbortSignal.timeout(65000),
            (statusMsg) => {
              if (runTokenRef.current === token) setExtractProgress(statusMsg);
            },
            2
          );

          if (runTokenRef.current !== token) return;

          if (!outcome.ok) {
            setPhase("error");
            setCanRetry(outcome.status === 429 || outcome.status === 503 || outcome.status === 0);
            setErrorMessage(
              outcome.payload.error ||
                (outcome.status === 413
                  ? "El archivo es demasiado pesado para procesar. Probá con uno más liviano."
                  : "No se pudo leer el archivo seleccionado.")
            );
            return;
          }

          const imgItems = outcome.payload.items || [];
          if (imgItems.length === 0) {
            setPhase("error");
            setErrorMessage(
              "No se detectaron productos legibles en esta imagen."
            );
            return;
          }

          extractedWithCrops = await Promise.all(
            imgItems.map(async (extracted) => {
              let croppedImageDataUrl = "";
              if (extracted.imageBox && preparedDataUrl) {
                croppedImageDataUrl = await cropBoxFromImage(
                  preparedDataUrl,
                  extracted.imageBox
                );
              }
              return { extracted, croppedImageDataUrl };
            })
          );
        }

        const preparedItems: ListImportItem[] = extractedWithCrops.map(
          ({ extracted, croppedImageDataUrl }, idx) => ({
            id: `imp-${token}-${idx}`,
            extracted,
            selected: true,
            isDuplicateInInventory: false,
            croppedImageDataUrl: croppedImageDataUrl || undefined,
            status: "pending" as const,
          })
        );

        // Quick bounded Global Catalog pre-match so known bottles without a file photo reuse Global photo/metadata
        if (typeof navigator === "undefined" || navigator.onLine !== false) {
          setExtractProgress("Verificando coincidencias en tu inventario y Base Global...");
          const globalConcurrency = Math.min(6, preparedItems.length);
          let nextGlobalIdx = 0;
          const maxLookupCount = Math.min(preparedItems.length, 60);
          await Promise.all(
            Array.from({ length: globalConcurrency }, async () => {
              while (
                nextGlobalIdx < maxLookupCount &&
                runTokenRef.current === token
              ) {
                const i = nextGlobalIdx++;
                const row = preparedItems[i];
                const match = await findGlobalMatchForCandidate({
                  nombre: row.extracted.nombre,
                  bodega: row.extracted.bodega,
                  varietal: row.extracted.varietal,
                  volumen: row.extracted.volumen,
                  codigoBarra: row.extracted.codigoBarra,
                });
                if (match && runTokenRef.current === token) {
                  const hasFilePhoto = Boolean(row.croppedImageDataUrl);
                  preparedItems[i] = {
                    ...row,
                    globalMatchId: match.id,
                    globalImageDataUrl: hasFilePhoto
                      ? undefined
                      : match.imageDataUrl || undefined,
                    globalImageUrl: hasFilePhoto
                      ? undefined
                      : match.imageUrl || undefined,
                    extracted: {
                      ...row.extracted,
                      bodega: row.extracted.bodega || match.bodega,
                      varietal: row.extracted.varietal || match.varietal,
                      region: row.extracted.region || match.region,
                      cosecha: row.extracted.cosecha || match.cosecha,
                      volumen: row.extracted.volumen || match.volumen || "750 ml",
                      codigoBarra: row.extracted.codigoBarra || match.codigoBarra,
                      precioSugeridoBodega:
                        row.extracted.precioSugeridoBodega ??
                        match.precioSugeridoBodega ??
                        null,
                    },
                  };
                }
              }
            })
          );
        }

        if (runTokenRef.current !== token) return;

        const combinedList = appendExisting
          ? [...prevItemsSnapshot, ...preparedItems]
          : preparedItems;

        // Run strict inventory & intra-file duplicate check AFTER Global Catalog normalization
        const currentWines = existingWinesRef.current;
        const syntheticBatchWines: WineItem[] = [];
        for (let i = 0; i < combinedList.length; i++) {
          const row = combinedList[i];
          const ext = row.extracted;
          const invDup = findStrictInventoryDuplicate(
            {
              nombre: ext.nombre,
              bodega: ext.bodega,
              varietal: ext.varietal,
              tipo: ext.tipo,
              volumen: ext.volumen,
              codigoBarra: ext.codigoBarra,
            },
            currentWines
          );
          const batchDup = !invDup
            ? findStrictInventoryDuplicate(
                {
                  nombre: ext.nombre,
                  bodega: ext.bodega,
                  varietal: ext.varietal,
                  tipo: ext.tipo,
                  volumen: ext.volumen,
                  codigoBarra: ext.codigoBarra,
                },
                syntheticBatchWines
              )
            : null;

          if (invDup) {
            combinedList[i] = {
              ...row,
              selected: false,
              isDuplicateInInventory: true,
              duplicateWineId: invDup.id,
              duplicateWineName: invDup.nombre,
            };
          } else if (batchDup) {
            combinedList[i] = {
              ...row,
              selected: false,
              isDuplicateInInventory: true,
              isDuplicateInBatch: true,
              duplicateWineName: batchDup.nombre,
            };
          } else {
            combinedList[i] = {
              ...row,
              selected: true,
              isDuplicateInInventory: false,
            };
            syntheticBatchWines.push({
              id: row.id,
              nombre: ext.nombre,
              bodega: ext.bodega,
              varietal: ext.varietal,
              tipo: ext.tipo,
              cosecha: ext.cosecha,
              region: ext.region,
              volumen: ext.volumen || "750 ml",
              precio: ext.precio,
              precioEtiqueta: ext.precio,
              cantidad: ext.outOfStock ? 0 : ext.cantidad || 1,
              outOfStock: Boolean(ext.outOfStock),
              fuentePrecio: "",
              productoUrl: "",
              notas: "",
              scannedImageDataUrl: "",
              activeImage: "scanned",
              scannedAt: "",
              updatedAt: "",
              enriched: false,
              codigoBarra: ext.codigoBarra,
            });
          }
        }

        setItems(combinedList);
        setPhase("review");
      } catch (err) {
        if (runTokenRef.current === token) {
          setPhase("error");
          const isTimeout =
            err instanceof Error &&
            (err.name === "TimeoutError" || err.name === "AbortError");
          setErrorMessage(
            isTimeout
              ? "El archivo tardó demasiado en procesarse. Probá con un rango de páginas más corto o una imagen más nítida."
              : "No se pudo conectar para analizar el archivo."
          );
        }
      }
    },
    [items]
  );

  const processFile = useCallback(
    async (file: File, options: Partial<ListImportStartOptions> = {}) => {
      setSearchMissingImages(options.searchMissingImages ?? true);
      setEnrichMissingPrices(options.enrichMissingPrices ?? true);
      if (options.importWithPrices !== undefined) {
        setImportWithPrices(options.importWithPrices);
      }

      const lowerName = file.name.toLowerCase();
      const isPdf = file.type === "application/pdf" || lowerName.endsWith(".pdf");
      const isImage =
        file.type.startsWith("image/") ||
        /\.(jpe?g|png|webp|heic|heif|bmp)$/i.test(lowerName);
      const isSpreadsheet =
        /\.(xlsx|xls|csv)$/i.test(lowerName) ||
        file.type.includes("spreadsheetml") ||
        file.type === "application/vnd.ms-excel" ||
        file.type === "text/csv";

      if (!isPdf && !isImage && !isSpreadsheet) {
        setPhase("error");
        setErrorMessage(
          "Formato no admitido. Elegí un archivo PDF, Excel (.xlsx/.xls/.csv) o una imagen (JPG, PNG, WEBP)."
        );
        return;
      }

      if (file.size > 25 * 1024 * 1024) {
        setPhase("error");
        setErrorMessage(
          "El archivo supera los 25 MB. Probá con un archivo más liviano."
        );
        return;
      }

      setPendingPdfConfig(null);
      setLastPdfSession(null);

      if (isPdf) {
        setFileName(file.name);
        setExtractProgress("Revisando cantidad de páginas del PDF...");
        setPhase("extracting");
        const meta = await inspectPdfMetadata(file);
        if (meta && meta.totalPages > 15) {
          const defaultEnd = meta.looksTextOnly
            ? Math.min(30, meta.totalPages)
            : Math.min(15, meta.totalPages);
          setPendingPdfConfig({
            file,
            totalPages: meta.totalPages,
            looksTextOnly: meta.looksTextOnly,
            startPage: 1,
            endPage: defaultEnd,
            useTextFast: meta.looksTextOnly,
          });
          setPhase("configure_pdf");
          setExtractProgress(null);
          return;
        }
        await executeFileExtraction(file, {
          startPage: 1,
          endPage: meta?.totalPages ?? 15,
          useTextFast: Boolean(meta?.looksTextOnly),
        });
        return;
      }

      await executeFileExtraction(file);
    },
    [executeFileExtraction]
  );

  const confirmPdfRangeExtraction = useCallback(
    async (startPage: number, endPage: number, useTextFast: boolean) => {
      if (!pendingPdfConfig) return;
      const file = pendingPdfConfig.file;
      const safeStart = Math.max(1, Math.min(pendingPdfConfig.totalPages, startPage));
      const safeEnd = Math.max(safeStart, Math.min(pendingPdfConfig.totalPages, endPage));
      setPendingPdfConfig(null);
      await executeFileExtraction(file, {
        startPage: safeStart,
        endPage: safeEnd,
        useTextFast,
      });
    },
    [executeFileExtraction, pendingPdfConfig]
  );

  const processNextPdfBatch = useCallback(async () => {
    if (!lastPdfSession) return;
    const { file, totalPages, lastProcessedPage, useTextFast } = lastPdfSession;
    if (lastProcessedPage >= totalPages) return;
    const batchSize = useTextFast ? 25 : 15;
    const nextStart = lastProcessedPage + 1;
    const nextEnd = Math.min(totalPages, nextStart + batchSize - 1);
    await executeFileExtraction(file, {
      startPage: nextStart,
      endPage: nextEnd,
      useTextFast,
      appendToExisting: true,
    });
  }, [executeFileExtraction, lastPdfSession]);

  const confirmImportSelected = useCallback(async () => {
    const token = ++runTokenRef.current;
    const selectedEntries = resolvedItems.filter((item) => item.selected);
    if (selectedEntries.length === 0) return;

    const withPrices = importWithPrices;
    const currentPriceMode = priceImportMode;
    const currentMarginPct = retailMarginPct;
    const doImageSearch = searchMissingImages;
    const doPriceEnrich = withPrices && enrichMissingPrices;
    const currentDuplicateMode = duplicateMode;
    const doReplaceExistingImages = replaceExistingImages;

    setItems(
      resolvedItems.map((item) =>
        item.selected
          ? { ...item, status: "pending", statusDetail: "En espera..." }
          : {
              ...item,
              status: "skipped",
              statusDetail: item.isDuplicateInInventory
                ? "Omitido (ya existe en inventario)"
                : "No seleccionado",
            }
      )
    );
    setPhase("importing");

    const importedWinesForGlobal: WineItem[] = [];
    const batchCreatedWines: WineItem[] = [];

    const processEntry = async (entry: ListImportItem) => {
      if (runTokenRef.current !== token) return;

      const ext = entry.extracted;
      const scannedImageDataUrl = entry.croppedImageDataUrl || "";
      let storeImageDataUrl = scannedImageDataUrl
        ? undefined
        : entry.globalImageDataUrl || undefined;
      let storeImageUrl = scannedImageDataUrl ? "" : entry.globalImageUrl || "";

      const effectivePrices = computeEffectiveImportPrices(
        ext,
        withPrices,
        currentPriceMode,
        currentMarginPct
      );
      const finalCosto = effectivePrices.costo;
      const finalSugerido = effectivePrices.suggestedPrice;
      let finalPrice = effectivePrices.retailPrice;
      const finalPrecioEtiqueta = withPrices
        ? (effectivePrices.retailPrice ?? ext.precio ?? null)
        : null;
      let finalFuentePrecio = withPrices
        ? finalPrice !== null
          ? effectivePrices.isSuggestedOnly
            ? "Precio sugerido bodega"
            : effectivePrices.isCalculatedFromCost
              ? `Lista importada (+${currentMarginPct}%)`
              : "Lista importada"
          : finalCosto !== null
            ? "Costo de lista"
            : ""
        : "";
      let finalProductoUrl = "";
      let finalBodega = ext.bodega;
      let finalVarietal = ext.varietal;
      let finalCosecha = ext.cosecha;
      let finalRegion = ext.region;
      let wasEnriched = Boolean(entry.globalMatchId);

      try {
        // Guard against race or same-file duplicates created in this run
        const alreadyInBatch = findStrictInventoryDuplicate(
          {
            nombre: ext.nombre,
            bodega: ext.bodega,
            varietal: ext.varietal,
            tipo: ext.tipo,
            volumen: ext.volumen,
            codigoBarra: ext.codigoBarra,
          },
          batchCreatedWines
        );
        if (entry.isDuplicateInBatch || alreadyInBatch) {
          updateItem(entry.id, {
            status: "skipped",
            statusDetail: "Omitido (repetido en el mismo archivo)",
          });
          return;
        }

        const existingInventoryMatch =
          (entry.duplicateWineId
            ? existingWinesRef.current.find((w) => w.id === entry.duplicateWineId)
            : undefined) ??
          findStrictInventoryDuplicate(
            {
              nombre: ext.nombre,
              bodega: ext.bodega,
              varietal: ext.varietal,
              tipo: ext.tipo,
              volumen: ext.volumen,
              codigoBarra: ext.codigoBarra,
            },
            existingWinesRef.current
          );

        if (existingInventoryMatch && currentDuplicateMode === "update_existing") {
          const nowIso = new Date().toISOString();
          const nextCosto = finalCosto !== null ? finalCosto : existingInventoryMatch.costo ?? null;
          const nextSugerido =
            finalSugerido !== null
              ? finalSugerido
              : existingInventoryMatch.precioSugeridoBodega ?? null;
          const nextPrecio =
            finalPrice !== null ? finalPrice : existingInventoryMatch.precio ?? null;
          const nextMarkupValue =
            currentPriceMode === "cost_plus_margin" && nextCosto !== null
              ? currentMarginPct
              : nextCosto !== null && nextCosto > 0 && nextPrecio !== null && nextPrecio > 0
                ? Math.round(((nextPrecio - nextCosto) / nextCosto) * 1000) / 10
                : existingInventoryMatch.markupValue ?? 50;

          const shouldUseFilePhoto =
            Boolean(scannedImageDataUrl) &&
            (doReplaceExistingImages || !existingInventoryMatch.scannedImageDataUrl);

          const updatedExistingRaw: WineItem = {
            ...existingInventoryMatch,
            bodega: existingInventoryMatch.bodega || finalBodega,
            varietal: existingInventoryMatch.varietal || finalVarietal,
            cosecha: existingInventoryMatch.cosecha || finalCosecha,
            region: existingInventoryMatch.region || finalRegion,
            costo: nextCosto,
            precioSugeridoBodega: nextSugerido,
            precio: nextPrecio,
            markupValue: nextMarkupValue,
            unidadesPorCaja:
              ext.unidadesPorCaja ?? existingInventoryMatch.unidadesPorCaja,
            codigoBarra: existingInventoryMatch.codigoBarra || ext.codigoBarra,
            fuentePrecio:
              finalFuentePrecio || existingInventoryMatch.fuentePrecio,
            scannedImageDataUrl: shouldUseFilePhoto
              ? scannedImageDataUrl
              : existingInventoryMatch.scannedImageDataUrl,
            storeImageDataUrl:
              existingInventoryMatch.storeImageDataUrl || storeImageDataUrl,
            storeImageUrl:
              existingInventoryMatch.storeImageUrl || storeImageUrl || undefined,
            activeImage: shouldUseFilePhoto
              ? "scanned"
              : existingInventoryMatch.activeImage,
            updatedAt: nowIso,
          };

          const updatedExisting = appendWinePriceHistoryIfChanged(
            existingInventoryMatch,
            updatedExistingRaw,
            "Actualización por lista importada"
          );

          if (onUpdateExistingWine) {
            onUpdateExistingWine(updatedExisting);
            importedWinesForGlobal.push(updatedExisting);
            updateItem(entry.id, {
              status: "done",
              wineId: updatedExisting.id,
              statusDetail: shouldUseFilePhoto
                ? "Precios y foto del archivo actualizados"
                : "Precios/datos actualizados (sin duplicar)",
            });
          } else {
            updateItem(entry.id, {
              status: "skipped",
              wineId: existingInventoryMatch.id,
              statusDetail: "Omitido (ya existe en inventario)",
            });
          }
          return;
        }

        if (!scannedImageDataUrl && !storeImageDataUrl && storeImageUrl) {
          const cachedRemote = await fetchProxiedImageAsDataUrl(storeImageUrl, 3000);
          if (cachedRemote) storeImageDataUrl = cachedRemote;
        }

        if (!scannedImageDataUrl && !storeImageDataUrl && doImageSearch) {
          updateItem(entry.id, {
            status: "searching_image",
            statusDetail: "Buscando imagen del producto...",
          });

          const searchQuery = dedupeWordsClient(
            [ext.bodega, ext.nombre, ext.varietal].filter(Boolean).join(" ")
          );

          try {
            const imgRes = await authFetch("/api/wine/images", {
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
                let downloaded = await fetchProxiedImageAsDataUrl(cand.imageUrl, 3500);
                if (!downloaded && cand.thumbUrl && cand.thumbUrl !== cand.imageUrl) {
                  downloaded = await fetchProxiedImageAsDataUrl(cand.thumbUrl, 3500);
                }
                if (downloaded) {
                  storeImageDataUrl = downloaded;
                  storeImageUrl = cand.imageUrl;
                  break;
                }
              }
            }
          } catch {
            // Keep going without remote image
          }
        }

        if (runTokenRef.current !== token) return;

        const supportsStoreEnrich = getCategoryFieldProfile(ext.tipo).showStoreEnrich;
        if (doPriceEnrich && finalPrice === null && supportsStoreEnrich) {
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
            const best = enrichData.bestMatch ?? enrichData.matches?.[0] ?? null;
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
                  const storeImg = await fetchProxiedImageAsDataUrl(best.imagenUrl, 3500);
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

        const computedMarkup =
          currentPriceMode === "cost_plus_margin" && finalCosto !== null
            ? currentMarginPct
            : finalCosto !== null && finalCosto > 0 && finalPrice !== null && finalPrice > 0
              ? Math.round(((finalPrice - finalCosto) / finalCosto) * 1000) / 10
              : 50;

        const nowIso = new Date().toISOString();
        const wineId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const safeQty = ext.outOfStock
          ? 0
          : Math.max(0, Math.round(ext.cantidad || 1));
        const combinedNotas = [
          ext.notas,
          ext.codigoProveedor ? `Cód. Prov: ${ext.codigoProveedor}` : "",
        ]
          .filter(Boolean)
          .join(" · ")
          .slice(0, 220);

        const newWineRaw: WineItem = {
          id: wineId,
          nombre: ext.nombre,
          bodega: finalBodega,
          varietal: finalVarietal,
          tipo: ext.tipo,
          cosecha: finalCosecha,
          region: finalRegion,
          volumen: ext.volumen || "750 ml",
          costo: finalCosto,
          markupMode: "percent",
          markupValue: computedMarkup,
          precio: finalPrice,
          wholesaleMarkupMode: "percent",
          wholesaleMarkupValue: 30,
          precioMayorista: null,
          precioSugeridoBodega: finalSugerido,
          precioEtiqueta: finalPrecioEtiqueta,
          cantidad: safeQty,
          outOfStock: Boolean(ext.outOfStock) || safeQty === 0,
          fuentePrecio: finalFuentePrecio,
          productoUrl: finalProductoUrl,
          notas: combinedNotas,
          scannedImageDataUrl,
          storeImageDataUrl,
          storeImageUrl: storeImageUrl || undefined,
          activeImage: scannedImageDataUrl ? "scanned" : "store",
          scannedAt: nowIso,
          updatedAt: nowIso,
          enriched: wasEnriched,
          ...(ext.codigoBarra ? { codigoBarra: ext.codigoBarra } : {}),
          ...(ext.unidadesPorCaja ? { unidadesPorCaja: ext.unidadesPorCaja } : {}),
        };

        const newWine = appendWinePriceHistoryIfChanged(
          null,
          newWineRaw,
          "Importación de lista"
        );

        batchCreatedWines.push(newWine);
        onImportWine(newWine);
        importedWinesForGlobal.push(newWine);

        updateItem(entry.id, {
          status: "done",
          wineId,
          foundImageDataUrl: storeImageDataUrl,
          foundImageUrl: storeImageUrl || undefined,
          statusDetail: scannedImageDataUrl
            ? "Foto y datos del archivo"
            : entry.globalMatchId
              ? "Cargado (Base Global)"
              : storeImageDataUrl
                ? "Cargado con imagen"
                : "Cargado al inventario",
        });
      } catch {
        updateItem(entry.id, {
          status: "error",
          statusDetail: "Error al cargar este producto",
        });
      }
    };

    const concurrency = Math.min(4, selectedEntries.length);
    let nextIndex = 0;
    const workers = Array.from({ length: concurrency }, async () => {
      while (nextIndex < selectedEntries.length && runTokenRef.current === token) {
        const idx = nextIndex++;
        await processEntry(selectedEntries[idx]);
      }
    });
    await Promise.all(workers);

    if (importedWinesForGlobal.length > 0 && onContributeGlobalCatalog) {
      onContributeGlobalCatalog(importedWinesForGlobal);
    }

    if (runTokenRef.current === token) {
      setPhase("completed");
    }
  }, [
    duplicateMode,
    enrichMissingPrices,
    importWithPrices,
    onContributeGlobalCatalog,
    onImportWine,
    onUpdateExistingWine,
    priceImportMode,
    replaceExistingImages,
    resolvedItems,
    retailMarginPct,
    searchMissingImages,
    updateItem,
  ]);

  const stats = useMemo(() => {
    let pending = 0;
    let processing = 0;
    let done = 0;
    let error = 0;
    let skipped = 0;
    let selected = 0;
    let duplicates = 0;
    let selectedDuplicates = 0;
    let croppedPhotos = 0;
    for (const item of resolvedItems) {
      if (item.croppedImageDataUrl) croppedPhotos++;
      if (item.selected) selected++;
      if (item.isDuplicateInInventory) {
        duplicates++;
        if (item.selected) selectedDuplicates++;
      }
      if (item.status === "pending") pending++;
      else if (item.status === "searching_image" || item.status === "importing") processing++;
      else if (item.status === "done") done++;
      else if (item.status === "error") error++;
      else if (item.status === "skipped") skipped++;
    }
    return {
      total: resolvedItems.length,
      selected,
      duplicates,
      selectedDuplicates,
      croppedPhotos,
      pending,
      processing,
      done,
      error,
      skipped,
      isRunning: phase === "extracting" || phase === "importing",
    };
  }, [phase, resolvedItems]);

  const retryLastImport = useCallback(async () => {
    const last = lastAttemptRef.current;
    if (!last) return;
    await executeFileExtraction(last.file, last.pdfRange);
  }, [executeFileExtraction]);

  return {
    phase,
    fileName,
    pendingPdfConfig,
    lastPdfSession,
    extractProgress,
    errorMessage,
    partialWarning,
    canRetry,
    items: resolvedItems,
    stats,
    importWithPrices,
    setImportWithPrices,
    priceImportMode,
    setPriceImportMode,
    retailMarginPct,
    setRetailMarginPct,
    searchMissingImages,
    setSearchMissingImages,
    enrichMissingPrices,
    setEnrichMissingPrices,
    replaceExistingImages,
    setReplaceExistingImages,
    duplicateMode,
    setDuplicateMode,
    processFile,
    confirmPdfRangeExtraction,
    processNextPdfBatch,
    retryLastImport,
    confirmImportSelected,
    toggleItemSelected,
    selectAllNonDuplicates,
    selectDuplicatesForUpdate,
    selectAllItems,
    deselectAllItems,
    cancelImport,
    resetImport,
  };
}
