import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  appendWinePriceHistoryIfChanged,
  getCategoryFieldProfile,
  type ExtractedListItem,
  type ImageSearchApiResponse,
  type ListImportDiagnostics,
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
  findStrictInventoryDuplicate,
  normalizeGlobalText,
  normalizeVolumeKey,
} from "../lib/globalCatalog";
import { autocompleteFromGlobalCatalog } from "../lib/globalCatalogV2";
import { classifyEanOrSku, sanitizeDisplayText } from "../lib/catalogIdentity";
import {
  parseSpreadsheetWithSheetJS,
  type ProviderColumnMapping,
} from "../lib/importer/columnMapper";
import {
  parsePdfPriceListLines,
  runLocalBrowserOcr,
  stripRepeatedPdfHeaders,
} from "../lib/importer/pdfPriceListParser";
import {
  classifyImportRowDiff,
  computeImportQualityScore,
} from "../lib/importer/cleaningAndClassifier";
import { resolvePendingRowsWithAiFallback } from "../lib/importer/aiFallback";
import {
  buildDeterministicImportArticleId,
  clearActiveImportQueue,
  clearPausedImportCheckpoint,
  executeSerialTenantImportBatches,
  loadActiveImportQueue,
  loadPausedImportCheckpoint,
  saveActiveImportQueue,
  type ImportBatchEntryInput,
  type PausedImportCheckpointState,
} from "../lib/importer/batchWriter";

export type ListImportDuplicateMode = "update_existing" | "create_new";
export type ListImportPriceMode = "as_extracted" | "cost_plus_margin" | "as_retail";
export type ListImportIvaMode = "included" | "add_21" | "add_10_5";

export function getIvaMultiplier(mode: ListImportIvaMode): number {
  if (mode === "add_21") return 1.21;
  if (mode === "add_10_5") return 1.105;
  return 1;
}

export function computeEffectiveImportPrices(
  ext: ExtractedListItem,
  importWithPrices: boolean,
  priceImportMode: ListImportPriceMode,
  retailMarginPct: number,
  ivaMultiplier = 1
): {
  costo: number | null;
  costoCaja: number | null;
  retailPrice: number | null;
  wholesalePrice: number | null;
  suggestedPrice: number | null;
  isSuggestedOnly: boolean;
  isCalculatedFromCost: boolean;
} {
  if (!importWithPrices) {
    return {
      costo: null,
      costoCaja: null,
      retailPrice: null,
      wholesalePrice: null,
      suggestedPrice: null,
      isSuggestedOnly: false,
      isCalculatedFromCost: false,
    };
  }

  const safeIva =
    Number.isFinite(ivaMultiplier) && ivaMultiplier > 0 ? ivaMultiplier : 1;

  const scalePrice2 = (val: number | null | undefined): number | null =>
    val != null && Number.isFinite(val)
      ? Math.round(val * safeIva * 100) / 100
      : null;

  const adjCosto = scalePrice2(ext.costo);
  const adjPrecio = scalePrice2(ext.precio);

  const rawSuggested =
    ext.precioSugeridoBodega != null && Number.isFinite(ext.precioSugeridoBodega)
      ? Math.round(ext.precioSugeridoBodega * safeIva)
      : null;

  const rawWholesale =
    ext.precioMayorista != null && Number.isFinite(ext.precioMayorista)
      ? Math.round(ext.precioMayorista * safeIva)
      : null;

  const rawBoxCost =
    scalePrice2(ext.costoCaja) ??
    (adjCosto != null && ext.unidadesPorCaja && ext.unidadesPorCaja > 1
      ? Math.round(adjCosto * ext.unidadesPorCaja * 100) / 100
      : null);

  if (priceImportMode === "as_retail") {
    if (adjPrecio != null) {
      return {
        costo: adjCosto,
        costoCaja: rawBoxCost,
        retailPrice: Math.round(adjPrecio),
        wholesalePrice: rawWholesale,
        suggestedPrice: rawSuggested,
        isSuggestedOnly: false,
        isCalculatedFromCost: false,
      };
    }
    const unitAsRetail = adjCosto ?? rawSuggested ?? null;
    return {
      costo: null,
      costoCaja: null,
      retailPrice: unitAsRetail !== null ? Math.round(unitAsRetail) : null,
      wholesalePrice: rawWholesale,
      suggestedPrice: rawSuggested,
      isSuggestedOnly: false,
      isCalculatedFromCost: false,
    };
  }

  if (priceImportMode === "cost_plus_margin") {
    const baseCost = adjCosto ?? adjPrecio ?? null;
    const safePct = Number.isFinite(retailMarginPct) && retailMarginPct >= 0 ? retailMarginPct : 50;
    const computedRetail =
      baseCost !== null
        ? Math.round(baseCost * (1 + safePct / 100))
        : adjPrecio !== null
          ? Math.round(adjPrecio)
          : rawSuggested;
    return {
      costo: baseCost,
      costoCaja:
        rawBoxCost ??
        (baseCost !== null && ext.unidadesPorCaja && ext.unidadesPorCaja > 1
          ? Math.round(baseCost * ext.unidadesPorCaja * 100) / 100
          : null),
      retailPrice: computedRetail,
      wholesalePrice: rawWholesale,
      suggestedPrice: rawSuggested,
      isSuggestedOnly: false,
      isCalculatedFromCost: baseCost !== null,
    };
  }

  const retailPrice =
    adjPrecio !== null
      ? Math.round(adjPrecio)
      : rawSuggested !== null
        ? Math.round(rawSuggested)
        : null;
  return {
    costo: adjCosto,
    costoCaja: rawBoxCost,
    retailPrice,
    wholesalePrice: rawWholesale,
    suggestedPrice: rawSuggested,
    isSuggestedOnly: adjPrecio === null && rawSuggested !== null,
    isCalculatedFromCost: false,
  };
}

export interface BulkImportCommitProgress {
  completed: number;
  total: number;
  batchIndex: number;
  totalBatches: number;
  label?: string;
  stage?: "preparing" | "committing" | "confirmed";
  inFlightCount?: number;
  committedIdsChunk?: string[];
}

export interface BulkImportCommitResult {
  createdIds: string[];
  updatedIds: string[];
  skippedQuotaIds: Array<{ id: string; nombre: string; reason: string }>;
  failedIds: Array<{ id: string; nombre: string; reason: string }>;
}

interface UseListImportOptions {
  existingWines: WineItem[];
  onImportWine: (wine: WineItem) => void | boolean | { ok: boolean; message?: string };
  onUpdateExistingWine?: (wine: WineItem) => void;
  onBulkImportWines?: (
    input: {
      creates: WineItem[];
      updates: WineItem[];
    },
    onProgress?: (progress: BulkImportCommitProgress) => void
  ) => Promise<BulkImportCommitResult>;
  onContributeGlobalCatalog?: (wines: WineItem[]) => void;
  tenantUid?: string | null;
  maxArticulosImportacion?: number;
  maxEscriturasDia?: number;
  escriturasHoyCantidad?: number;
  aiQuotaRemaining?: number;
  isSuperAdmin?: boolean;
}

export interface ListImportStartOptions {
  searchMissingImages: boolean;
  enrichMissingPrices: boolean;
  useLocalGlobalMatch?: boolean;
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
      const maxDim = 1360;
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
      resolve(canvas.toDataURL("image/jpeg", 0.78));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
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
      const samplePages = Array.from(
        new Set([1, Math.min(2, totalPages), Math.min(3, totalPages)])
      ).filter((p) => p >= 1 && p <= totalPages);
      for (const p of samplePages) {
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
      // Tabular/ERP exported PDFs typically carry >= 750 selectable text chars per page
      const looksTextOnly = avgChars >= 750;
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
        // Reconstruct tabular rows cleanly by Y row bucket (top-to-bottom) and X (left-to-right)
        const positionedTokens: Array<{ str: string; x: number; y: number }> = [];
        for (const item of tc.items as Array<{ str?: string; transform?: number[] }>) {
          const str = typeof item.str === "string" ? item.str.trim() : "";
          if (!str) continue;
          const x = Array.isArray(item.transform) ? Number(item.transform[4]) || 0 : 0;
          const y = Array.isArray(item.transform) ? Number(item.transform[5]) || 0 : 0;
          positionedTokens.push({ str, x, y });
        }
        positionedTokens.sort((a, b) => {
          if (Math.abs(a.y - b.y) > 4) return b.y - a.y;
          return a.x - b.x;
        });
        const textLines: string[] = [];
        let lastRowY: number | null = null;
        let currentRowTokens: Array<{ str: string; x: number }> = [];
        const flushRow = () => {
          if (currentRowTokens.length === 0) return;
          currentRowTokens.sort((a, b) => a.x - b.x);
          const line = currentRowTokens
            .map((t) => t.str)
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
          if (line) textLines.push(line);
          currentRowTokens = [];
        };
        for (const tok of positionedTokens) {
          if (lastRowY !== null && Math.abs(tok.y - lastRowY) > 4) {
            flushRow();
            lastRowY = tok.y;
          } else if (lastRowY === null) {
            lastRowY = tok.y;
          }
          currentRowTokens.push({ str: tok.str, x: tok.x });
        }
        flushRow();

        // Preserve full reconstructed page text (never slice at 14k)
        const ocrText = textLines.join("\n");

        if (range.textOnly && ocrText.length >= 160) {
          rendered.push({ pageNumber: pageNum, dataUrl: "", ocrText });
          page.cleanup();
          continue;
        }

        const baseViewport = page.getViewport({ scale: 1 });
        const maxBase = Math.max(baseViewport.width, baseViewport.height, 1);
        const scale = Math.min(2.2, Math.max(1.2, 1400 / maxBase));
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
        const dataUrl = canvas.toDataURL("image/jpeg", 0.78);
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

function createEmptyListImportDiagnostics(): ListImportDiagnostics {
  return {
    sourceKind: null,
    totalPages: 0,
    pagesProcessed: 0,
    localParsedPages: 0,
    localOcrPages: 0,
    aiCallsCount: 0,
    aiCacheHits: 0,
    truncatedResponsesCount: 0,
    rawExtractedCount: 0,
    duplicateInInventoryCount: 0,
    duplicateInBatchCount: 0,
    skippedSheetOrHeaderRows: 0,
    cleanedDiscardedCount: 0,
    newCount: 0,
    modifiedCount: 0,
    unchangedCount: 0,
    qualityScore: 100,
    mappingFailed: false,
    providerMappingKey: "",
    lastSaveReport: null,
  };
}

function buildFastBatchDedupeSignature(input: {
  nombre?: string;
  bodega?: string;
  varietal?: string;
  tipo?: string;
  volumen?: string;
  codigoBarra?: string;
  codigoProveedor?: string;
}): string {
  const normTipo = normalizeGlobalText(input.tipo);
  const isWineType =
    !normTipo ||
    ["tinto", "blanco", "rosado", "espumante", "dulce", "vermut"].includes(normTipo);
  const volKey = normalizeVolumeKey(input.volumen, isWineType ? "750ml" : "unidad");
  const prov = (input.codigoProveedor || "").trim().toLowerCase();
  const cleanName = normalizeGlobalText(input.nombre);
  const cleanBodega = normalizeGlobalText(input.bodega);
  const cleanVar = normalizeGlobalText(input.varietal);
  return `${cleanName}|${cleanBodega}|${cleanVar}|${volKey}|${prov}`;
}

export function useListImport({
  existingWines,
  onImportWine,
  onUpdateExistingWine,
  onBulkImportWines,
  onContributeGlobalCatalog,
  tenantUid = null,
  maxArticulosImportacion,
  maxEscriturasDia,
  escriturasHoyCantidad,
  aiQuotaRemaining,
  isSuperAdmin = false,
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
  const [bulkProgress, setBulkProgress] = useState<BulkImportCommitProgress | null>(null);
  const [diagnostics, setDiagnostics] = useState<ListImportDiagnostics>(
    createEmptyListImportDiagnostics
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [partialWarning, setPartialWarning] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState<boolean>(false);
  const [items, setItems] = useState<ListImportItem[]>([]);
  const [importWithPrices, setImportWithPrices] = useState<boolean>(true);
  const [priceImportMode, setPriceImportMode] =
    useState<ListImportPriceMode>("as_extracted");
  const [ivaAdjustmentMode, setIvaAdjustmentMode] =
    useState<ListImportIvaMode>("included");
  const [retailMarginPct, setRetailMarginPct] = useState<number>(50);
  const [searchMissingImages, setSearchMissingImages] = useState<boolean>(false);
  const [enrichMissingPrices, setEnrichMissingPrices] = useState<boolean>(false);
  const [useLocalGlobalMatch, setUseLocalGlobalMatch] = useState<boolean>(false);
  const [replaceExistingImages, setReplaceExistingImages] = useState<boolean>(false);
  const [duplicateMode, setDuplicateMode] =
    useState<ListImportDuplicateMode>("update_existing");
  const [aiFallbackRunning, setAiFallbackRunning] = useState<boolean>(false);
  const [pausedCheckpoint, setPausedCheckpoint] =
    useState<PausedImportCheckpointState | null>(null);
  const [autoResumingQueue, setAutoResumingQueue] = useState<boolean>(false);

  const columnMappingRef = useRef<ProviderColumnMapping | undefined>(undefined);
  const stockEditedIdsRef = useRef<Set<string>>(new Set());
  const runTokenRef = useRef(0);
  const resumedImportIdsRef = useRef<Set<string>>(new Set());
  const onBulkImportWinesRef = useRef(onBulkImportWines);
  onBulkImportWinesRef.current = onBulkImportWines;
  const onContributeGlobalCatalogRef = useRef(onContributeGlobalCatalog);
  onContributeGlobalCatalogRef.current = onContributeGlobalCatalog;
  const quotaCapsRef = useRef({
    maxArticulosImportacion,
    maxEscriturasDia,
    escriturasHoyCantidad,
  });
  quotaCapsRef.current = {
    maxArticulosImportacion,
    maxEscriturasDia,
    escriturasHoyCantidad,
  };

  useEffect(() => {
    if (!tenantUid) {
      setPausedCheckpoint(null);
      return;
    }
    let cancelled = false;
    void loadActiveImportQueue(tenantUid).then(async (savedQueue) => {
      if (cancelled) return;
      if (!savedQueue) {
        setPausedCheckpoint(null);
        return;
      }
      if (savedQueue.queueMode === "paused_quota") {
        setPausedCheckpoint(savedQueue);
        return;
      }

      // Auto-resume interrupted or active mobile import queue if online
      const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;
      if (
        !isOnline ||
        !onBulkImportWinesRef.current ||
        resumedImportIdsRef.current.has(savedQueue.importId)
      ) {
        setPausedCheckpoint({ ...savedQueue, queueMode: "interrupted" });
        return;
      }

      const committedSet = new Set(savedQueue.committedWineIds ?? []);
      const remainingCreates = (savedQueue.winesCreates ?? []).filter(
        (w) => !committedSet.has(w.id)
      );
      const remainingUpdates = (savedQueue.winesUpdates ?? []).filter(
        (w) => !committedSet.has(w.id)
      );
      const remainingEntries = savedQueue.entries.filter(
        (entry) =>
          !committedSet.has(entry.wine.id) &&
          !savedQueue.createdIds.includes(entry.wine.id) &&
          !savedQueue.updatedIds.includes(entry.wine.id)
      );

      if (
        remainingCreates.length === 0 &&
        remainingUpdates.length === 0 &&
        remainingEntries.length === 0
      ) {
        await clearActiveImportQueue(tenantUid);
        setPausedCheckpoint(null);
        return;
      }

      resumedImportIdsRef.current.add(savedQueue.importId);
      setPausedCheckpoint(null);
      setAutoResumingQueue(true);
      setFileName(savedQueue.archivo);
      setPhase("importing");

      const sourceEntries =
        remainingEntries.length > 0 ? remainingEntries : savedQueue.entries;
      const resumedItems: ListImportItem[] = sourceEntries.map((entry, idx) => ({
        id: `resumed-${idx}-${entry.wine.id}`,
        extracted: {
          nombre: entry.wine.nombre,
          bodega: entry.wine.bodega,
          varietal: entry.wine.varietal,
          tipo: entry.wine.tipo,
          cosecha: entry.wine.cosecha,
          region: entry.wine.region,
          volumen: entry.wine.volumen,
          costo: entry.wine.costo ?? null,
          precio: entry.wine.precio ?? null,
          cantidad: entry.wine.cantidad,
          outOfStock: entry.wine.outOfStock,
          notas: entry.wine.notas,
          codigoBarra: entry.wine.codigoBarra,
          codigoProveedor: entry.wine.sku,
          unidadesPorCaja: entry.wine.unidadesPorCaja,
        },
        selected: true,
        wineId: entry.wine.id,
        diffStatus: entry.isUpdate ? "modificado" : "nuevo",
        huella: entry.huella,
        status: committedSet.has(entry.wine.id) ? "done" : "pending",
        statusDetail: committedSet.has(entry.wine.id)
          ? "Guardado en nube"
          : "Reanudando envío en nube...",
      }));
      setItems(resumedItems);
      const totalRemaining = remainingCreates.length + remainingUpdates.length || remainingEntries.length;
      setBulkProgress({
        completed: 0,
        total: Math.max(1, totalRemaining),
        batchIndex: 0,
        totalBatches: Math.max(1, Math.ceil(totalRemaining / 100)),
        stage: "preparing",
        inFlightCount: Math.min(100, totalRemaining),
        label: `Reanudando automáticamente ${totalRemaining} artículos pendientes...`,
      });

      try {
        let bulkResult: BulkImportCommitResult = {
          createdIds: [],
          updatedIds: [],
          skippedQuotaIds: [],
          failedIds: [],
        };
        if (remainingCreates.length > 0 || remainingUpdates.length > 0) {
          const allCommittedIds = new Set(committedSet);
          bulkResult = await onBulkImportWinesRef.current(
            { creates: remainingCreates, updates: remainingUpdates },
            (progress) => {
              if (cancelled) return;
              setBulkProgress(progress);
              if (progress.committedIdsChunk && progress.committedIdsChunk.length > 0) {
                for (const cid of progress.committedIdsChunk) {
                  allCommittedIds.add(cid);
                }
                const chunkSet = new Set(progress.committedIdsChunk);
                setItems((prev) =>
                  prev.map((it) =>
                    it.wineId && chunkSet.has(it.wineId)
                      ? {
                          ...it,
                          status: "done",
                          statusDetail: "Guardado en inventario",
                        }
                      : it
                  )
                );
                void saveActiveImportQueue({
                  ...savedQueue,
                  committedWineIds: Array.from(allCommittedIds),
                  queueMode: "active",
                  savedAt: Date.now(),
                });
              }
            }
          );
        }

        if (remainingEntries.length > 0) {
          await executeSerialTenantImportBatches({
            comercioId: tenantUid,
            archivo: savedQueue.archivo,
            entries: savedQueue.entries,
            sinCambiosCount: savedQueue.sinCambios,
            descartadosCount: savedQueue.descartados,
            maxArticulosImportacion: quotaCapsRef.current.maxArticulosImportacion,
            maxEscriturasDia: quotaCapsRef.current.maxEscriturasDia,
            escriturasHoyCantidad: quotaCapsRef.current.escriturasHoyCantidad,
            resumeFromBatchIndex: savedQueue.nextBatchIndex,
            existingImportId: savedQueue.importId,
            priorCreatedIds: savedQueue.createdIds,
            priorUpdatedIds: savedQueue.updatedIds,
            onProgress: (p) => {
              if (!cancelled) {
                setBulkProgress({
                  completed: p.completed,
                  total: p.total,
                  batchIndex: p.batchIndex,
                  totalBatches: p.totalBatches,
                  label: p.label,
                  stage: p.stage,
                  inFlightCount: p.inFlightCount,
                  committedIdsChunk: p.committedIdsChunk,
                });
              }
            },
          });
        }

        if (!cancelled) {
          await clearActiveImportQueue(tenantUid);
          setDiagnostics((prev) => ({
            ...prev,
            lastSaveReport: {
              created: bulkResult.createdIds.length,
              updated: bulkResult.updatedIds.length,
              skippedQuota: bulkResult.skippedQuotaIds.length,
              failed: bulkResult.failedIds.length,
              skippedReasons: [
                ...bulkResult.skippedQuotaIds.map((x) => ({ nombre: x.nombre, motivo: x.reason })),
                ...bulkResult.failedIds.map((x) => ({ nombre: x.nombre, motivo: x.reason })),
              ],
            },
          }));
          setBulkProgress(null);
          setAutoResumingQueue(false);
          setPhase("completed");
        }
      } catch (err) {
        if (!cancelled) {
          setAutoResumingQueue(false);
          setBulkProgress(null);
          setPhase("error");
          setErrorMessage(
            err instanceof Error
              ? err.message
              : "No se pudo reanudar automáticamente la carga pendiente."
          );
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [tenantUid]);
  const lastAttemptRef = useRef<{
    file: File;
    pdfRange?: PdfBatchProcessRange;
    overrideUseGlobal?: boolean;
  } | null>(null);
  const existingWinesRef = useRef(existingWines);
  existingWinesRef.current = existingWines;

  // Keep inventory duplicate flags, huellas, and diffStatus live during review
  const resolvedItems = useMemo(() => {
    if (phase !== "review" || items.length === 0) return items;
    const ivaMultiplier = getIvaMultiplier(ivaAdjustmentMode);
    return items.map((item) => {
      if (item.diffStatus === "descartado") {
        return item.selected ? { ...item, selected: false } : item;
      }
      if (item.isDuplicateInBatch) {
        return item.selected ? { ...item, selected: false } : item;
      }

      const effective = computeEffectiveImportPrices(
        item.extracted,
        importWithPrices,
        priceImportMode,
        retailMarginPct,
        ivaMultiplier
      );
      const diff = classifyImportRowDiff({
        extracted: item.extracted,
        existingWines,
        discardedReason: item.discardReason,
        effectiveRetailPrice: effective.retailPrice,
        effectiveCost: effective.costo,
        effectiveWholesale: effective.wholesalePrice,
        effectiveSuggested: effective.suggestedPrice,
      });

      const matchedWine =
        diff.matchedWine ??
        findStrictInventoryDuplicate(
          {
            nombre: item.extracted.nombre,
            bodega: item.extracted.bodega,
            varietal: item.extracted.varietal,
            tipo: item.extracted.tipo,
            volumen: item.extracted.volumen,
            codigoBarra: item.extracted.codigoBarra,
            codigoProveedor: item.extracted.codigoProveedor,
          },
          existingWines
        );

      const finalDiffStatus =
        matchedWine && diff.diffStatus === "nuevo" ? "modificado" : diff.diffStatus;

      return {
        ...item,
        diffStatus: finalDiffStatus,
        huella: diff.huella,
        needsAiResolution: diff.needsAiResolution,
        isDuplicateInInventory: Boolean(matchedWine),
        duplicateWineId: matchedWine?.id,
        duplicateWineName: matchedWine?.nombre,
        selected:
          finalDiffStatus === "sin_cambios" && item.selected
            ? false
            : item.selected,
      };
    });
  }, [
    existingWines,
    importWithPrices,
    items,
    ivaAdjustmentMode,
    phase,
    priceImportMode,
    retailMarginPct,
  ]);

  const updateItem = useCallback(
    (id: string, patch: Partial<ListImportItem>) => {
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
      );
    },
    []
  );

  const updateExtractedItem = useCallback(
    (id: string, patch: Partial<ExtractedListItem>) => {
      if (patch.cantidad !== undefined) {
        stockEditedIdsRef.current.add(id);
      }
      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item;
          const nextExtracted: ExtractedListItem = {
            ...item.extracted,
            ...patch,
          };
          if (patch.nombre !== undefined) {
            nextExtracted.nombre = sanitizeDisplayText(patch.nombre, 200);
          }
          if (patch.bodega !== undefined) {
            nextExtracted.bodega = sanitizeDisplayText(patch.bodega, 150);
          }
          if (patch.codigoBarra !== undefined || patch.codigoProveedor !== undefined) {
            const rawCode =
              patch.codigoBarra !== undefined
                ? patch.codigoBarra
                : patch.codigoProveedor;
            const check = classifyEanOrSku(rawCode);
            if (check.kind === "ean") {
              nextExtracted.codigoBarra = check.ean;
              if (patch.codigoProveedor === undefined) {
                nextExtracted.codigoProveedor = undefined;
              }
            } else if (check.kind === "sku") {
              nextExtracted.codigoBarra = undefined;
              nextExtracted.codigoProveedor = check.sku;
            } else {
              nextExtracted.codigoBarra = undefined;
              nextExtracted.codigoProveedor = undefined;
            }
          }
          return {
            ...item,
            extracted: nextExtracted,
          };
        })
      );
    },
    []
  );

  const resetImport = useCallback(() => {
    runTokenRef.current += 1;
    lastAttemptRef.current = null;
    columnMappingRef.current = undefined;
    stockEditedIdsRef.current.clear();
    setPhase("idle");
    setFileName("");
    setPendingPdfConfig(null);
    setLastPdfSession(null);
    setExtractProgress(null);
    setBulkProgress(null);
    setDiagnostics(createEmptyListImportDiagnostics());
    setErrorMessage(null);
    setPartialWarning(null);
    setCanRetry(false);
    setAiFallbackRunning(false);
    setItems([]);
    setDuplicateMode("update_existing");
    setReplaceExistingImages(false);
  }, []);

  const cancelImport = useCallback(() => {
    runTokenRef.current += 1;
    setBulkProgress(null);
    setAiFallbackRunning(false);
    setPhase((prev) => (prev === "extracting" || prev === "importing" ? "completed" : prev));
  }, []);

  const toggleItemSelected = useCallback((id: string) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        if (item.diffStatus === "descartado" || item.isDuplicateInBatch) {
          return { ...item, selected: false };
        }
        return { ...item, selected: !item.selected };
      })
    );
  }, []);

  const selectAllNonDuplicates = useCallback(() => {
    setItems((prev) =>
      prev.map((item) => {
        if (
          item.diffStatus === "descartado" ||
          item.diffStatus === "sin_cambios" ||
          item.isDuplicateInBatch ||
          item.isDuplicateInInventory
        ) {
          return { ...item, selected: false };
        }
        return { ...item, selected: true };
      })
    );
  }, []);

  const selectDuplicatesForUpdate = useCallback(() => {
    setDuplicateMode("update_existing");
    setImportWithPrices(true);
    setItems((prev) =>
      prev.map((item) => ({
        ...item,
        selected:
          !item.isDuplicateInBatch &&
          item.diffStatus !== "descartado" &&
          item.diffStatus !== "sin_cambios",
      }))
    );
  }, []);

  const selectAllItems = useCallback(() => {
    setItems((prev) =>
      prev.map((item) => ({
        ...item,
        selected:
          !item.isDuplicateInBatch &&
          item.diffStatus !== "descartado" &&
          item.diffStatus !== "sin_cambios",
      }))
    );
  }, []);

  const deselectAllItems = useCallback(() => {
    setItems((prev) => prev.map((item) => ({ ...item, selected: false })));
  }, []);

  const executeFileExtraction = useCallback(
    async (
      file: File,
      pdfRange?: PdfBatchProcessRange,
      overrideUseGlobal?: boolean
    ) => {
      const lowerName = file.name.toLowerCase();
      const isPdf = file.type === "application/pdf" || lowerName.endsWith(".pdf");
      const isCsv = lowerName.endsWith(".csv") || file.type === "text/csv";
      const isSpreadsheet =
        /\.(xlsx|xls|csv)$/i.test(lowerName) ||
        file.type.includes("spreadsheetml") ||
        file.type === "application/vnd.ms-excel" ||
        file.type === "text/csv";

      const token = ++runTokenRef.current;
      const appendExisting = Boolean(pdfRange?.appendToExisting);
      const prevItemsSnapshot = appendExisting ? items : [];
      const shouldUseGlobal = overrideUseGlobal ?? useLocalGlobalMatch;

      lastAttemptRef.current = { file, pdfRange, overrideUseGlobal };
      setFileName(file.name);
      setExtractProgress(null);
      setBulkProgress(null);
      setErrorMessage(null);
      setPartialWarning(null);
      setCanRetry(false);
      if (!appendExisting) {
        setItems([]);
      }
      setPhase("extracting");

      const runDiag: ListImportDiagnostics = appendExisting
        ? { ...diagnostics, lastSaveReport: null }
        : {
            ...createEmptyListImportDiagnostics(),
            sourceKind: isPdf
              ? "pdf"
              : isCsv
                ? "csv"
                : isSpreadsheet
                  ? "excel"
                  : "image",
          };

      try {
        let extractedWithCrops: Array<{
          extracted: ExtractedListItem;
          croppedImageDataUrl: string;
        }> = [];
        let discardedRowsForReview: Array<{ nombre: string; reason: string }> = [];

        if (isSpreadsheet) {
          setExtractProgress("Leyendo planilla Excel / CSV localmente (SheetJS)...");
          if (file.size > 16 * 1024 * 1024) {
            throw new Error(
              "La planilla supera los 16 MB permitidos. Dividila en archivos más chicos."
            );
          }
          const buffer = await file.arrayBuffer();
          const parsedResult = await parseSpreadsheetWithSheetJS({
            fileBuffer: buffer,
            fileName: file.name,
            tenantUid: tenantUid ?? undefined,
          });
          if (runTokenRef.current !== token) return;

          columnMappingRef.current = parsedResult.columnMapping;
          runDiag.skippedSheetOrHeaderRows += parsedResult.skippedHeaderRows;
          runDiag.duplicateInBatchCount += parsedResult.duplicateInBatchCount;
          runDiag.cleanedDiscardedCount =
            (runDiag.cleanedDiscardedCount ?? 0) + parsedResult.discarded.length;
          runDiag.qualityScore = parsedResult.qualityScore;
          runDiag.mappingFailed = parsedResult.mappingFailed;
          runDiag.providerMappingKey = parsedResult.providerKey;
          runDiag.localParsedPages = 1;
          discardedRowsForReview = parsedResult.discarded;

          if (parsedResult.items.length === 0 && parsedResult.discarded.length === 0) {
            setPhase("error");
            setDiagnostics(runDiag);
            setErrorMessage(
              "No se detectaron productos legibles en la planilla Excel/CSV. Verificá que haya una columna de Nombre/Producto."
            );
            return;
          }
          if (parsedResult.mappingFailed) {
            setPartialWarning(
              `Calidad de mapeo del ${parsedResult.qualityScore}% (< 80%). Revisá la vista previa o usá "Resolver pendientes con IA" si necesitás reclasificar.`
            );
          }
          extractedWithCrops = parsedResult.items.map((extracted) => ({
            extracted,
            croppedImageDataUrl: "",
          }));
        } else if (isPdf) {
          const activeStart = Math.max(1, pdfRange?.startPage ?? 1);
          const activeEnd = Math.max(activeStart, pdfRange?.endPage ?? 999);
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

          if (!renderedResult || renderedResult.pages.length === 0) {
            setDiagnostics(runDiag);
            setPhase("error");
            setErrorMessage(
              "No se pudieron leer páginas de este PDF localmente. Verificá que el archivo no esté dañado o protegido con contraseña."
            );
            return;
          }

          const { totalPages, pages: renderedPages } = renderedResult;
          runDiag.totalPages = totalPages;
          const actualEndPage =
            renderedPages[renderedPages.length - 1]?.pageNumber ?? activeEnd;
          setLastPdfSession({
            file,
            totalPages,
            lastProcessedPage: actualEndPage,
            useTextFast: useTextOnly,
          });

          const rawPageTexts: string[] = [];
          for (let idx = 0; idx < renderedPages.length; idx++) {
            if (runTokenRef.current !== token) return;
            const page = renderedPages[idx];
            if (page.ocrText && page.ocrText.trim().length >= 120) {
              rawPageTexts.push(page.ocrText);
              runDiag.localParsedPages += 1;
            } else if (page.dataUrl) {
              setExtractProgress(
                `OCR local en navegador (página ${page.pageNumber} de ${actualEndPage})...`
              );
              const ocrText = await runLocalBrowserOcr(page.dataUrl, (pct) => {
                if (runTokenRef.current === token) {
                  setExtractProgress(
                    `OCR local pág. ${page.pageNumber}/${actualEndPage}: ${pct}%`
                  );
                }
              });
              if (runTokenRef.current !== token) return;
              rawPageTexts.push(ocrText);
              runDiag.localOcrPages = (runDiag.localOcrPages ?? 0) + 1;
            } else {
              rawPageTexts.push(page.ocrText || "");
            }
            runDiag.pagesProcessed += 1;
          }

          setExtractProgress("Limpiando encabezados repetidos y normalizando lista...");
          const strippedPages = stripRepeatedPdfHeaders(rawPageTexts);
          const parsedPdf = parsePdfPriceListLines(strippedPages.join("\n"));

          runDiag.duplicateInBatchCount += parsedPdf.duplicateInBatchCount;
          runDiag.cleanedDiscardedCount =
            (runDiag.cleanedDiscardedCount ?? 0) + parsedPdf.discarded.length;
          runDiag.qualityScore = parsedPdf.qualityScore;
          runDiag.mappingFailed = parsedPdf.mappingFailed;
          discardedRowsForReview = parsedPdf.discarded;

          if (parsedPdf.items.length === 0 && parsedPdf.discarded.length === 0 && !appendExisting) {
            setDiagnostics(runDiag);
            setPhase("error");
            setErrorMessage(
              "No se detectaron filas de productos con precios en estas páginas. Probá con otro rango o convertí la lista a Excel/CSV."
            );
            return;
          }

          if (parsedPdf.mappingFailed) {
            setPartialWarning(
              `Calidad de lectura PDF del ${parsedPdf.qualityScore}% (< 80%). Revisá las filas o ejecutá "Resolver pendientes con IA" si necesitás clasificar rubros/marcas.`
            );
          }

          extractedWithCrops = parsedPdf.items.map((extracted) => ({
            extracted,
            croppedImageDataUrl: "",
          }));
        } else {
          setExtractProgress("Preparando imagen para OCR local en navegador...");
          const rawDataUrl = await readFileAsDataUrl(file);
          if (runTokenRef.current !== token) return;

          const preparedDataUrl = await prepareImageDataUrlForListOcr(rawDataUrl);
          if (runTokenRef.current !== token) return;

          const ocrText = await runLocalBrowserOcr(preparedDataUrl, (pct) => {
            if (runTokenRef.current === token) {
              setExtractProgress(`OCR local (Tesseract): ${pct}% (sin gasto de cupo IA)...`);
            }
          });
          if (runTokenRef.current !== token) return;

          runDiag.localOcrPages = (runDiag.localOcrPages ?? 0) + 1;
          const parsedImage = parsePdfPriceListLines(ocrText);
          runDiag.duplicateInBatchCount += parsedImage.duplicateInBatchCount;
          runDiag.cleanedDiscardedCount =
            (runDiag.cleanedDiscardedCount ?? 0) + parsedImage.discarded.length;
          runDiag.qualityScore = parsedImage.qualityScore;
          runDiag.mappingFailed = parsedImage.mappingFailed;
          discardedRowsForReview = parsedImage.discarded;

          if (parsedImage.items.length === 0 && parsedImage.discarded.length === 0) {
            setDiagnostics(runDiag);
            setPhase("error");
            setErrorMessage(
              "No se detectaron productos legibles por OCR en la imagen. Probá con una captura más nítida o cargá un Excel/CSV."
            );
            return;
          }

          if (parsedImage.mappingFailed) {
            setPartialWarning(
              `Calidad OCR del ${parsedImage.qualityScore}% (< 80%). Podés editar filas manualmente o usar "Resolver pendientes con IA".`
            );
          }

          extractedWithCrops = parsedImage.items.map((extracted) => ({
            extracted,
            croppedImageDataUrl: "",
          }));
        }

        const preparedItems: ListImportItem[] = extractedWithCrops.map(
          ({ extracted, croppedImageDataUrl }, idx) => ({
            id: `imp-${token}-${prevItemsSnapshot.length + idx}`,
            extracted,
            selected: true,
            isDuplicateInInventory: false,
            croppedImageDataUrl: croppedImageDataUrl || undefined,
            status: "pending" as const,
          })
        );

        // Optional local Global Catalog v2 pre-match (IndexedDB + MiniSearch, zero collection scan)
        if (shouldUseGlobal) {
          setExtractProgress("Consultando Base Global (copia local IndexedDB)...");
          const maxLookupCount = Math.min(preparedItems.length, 300);
          for (let i = 0; i < maxLookupCount && runTokenRef.current === token; i++) {
            const row = preparedItems[i];
            const lookup = await autocompleteFromGlobalCatalog({
              eanOrSku: row.extracted.codigoBarra || row.extracted.codigoProveedor,
              nombre: row.extracted.nombre,
              marca: row.extracted.bodega,
              volumen: row.extracted.volumen,
            }).catch(() => ({ exactMatch: null, suggestions: [] }));

            const match = lookup.exactMatch;
            if (match && runTokenRef.current === token) {
              const hasFilePhoto = Boolean(row.croppedImageDataUrl);
              preparedItems[i] = {
                ...row,
                globalMatchId: match.articleId,
                globalImageUrl: hasFilePhoto ? undefined : match.imagenPath || undefined,
                extracted: {
                  ...row.extracted,
                  bodega: row.extracted.bodega || match.marca,
                  varietal: row.extracted.varietal || match.varietal,
                  region: row.extracted.region || match.region,
                  tipo:
                    row.extracted.tipo === "Otro" && match.categoria
                      ? match.categoria
                      : row.extracted.tipo,
                  volumen: row.extracted.volumen || match.volumen || "750 ml",
                  codigoBarra: row.extracted.codigoBarra || match.eanUnidad || undefined,
                },
              };
            }
          }
        }

        if (runTokenRef.current !== token) return;

        const combinedActive = appendExisting
          ? [
              ...prevItemsSnapshot.filter((x) => x.diffStatus !== "descartado"),
              ...preparedItems,
            ]
          : preparedItems;

        setExtractProgress(
          `Calculando diferencias contra inventario (${combinedActive.length} filas)...`
        );

        const currentWines = existingWinesRef.current;
        const syntheticBatchWines: WineItem[] = [];
        const batchBarcodeMap = new Map<string, WineItem>();
        const batchSignatureMap = new Map<string, WineItem>();

        const inventoryBarcodeMap = new Map<string, WineItem>();
        for (const w of currentWines) {
          const b1 = normalizeBarcode(w.codigoBarra || "").toLowerCase();
          const b2 = normalizeBarcode(w.codigoBarraCaja || "").toLowerCase();
          if (b1.length >= 4 && !inventoryBarcodeMap.has(b1)) inventoryBarcodeMap.set(b1, w);
          if (b2.length >= 4 && !inventoryBarcodeMap.has(b2)) inventoryBarcodeMap.set(b2, w);
        }

        let invDupCount = 0;
        let batchDupCount = 0;
        let newCount = 0;
        let modifiedCount = 0;
        let unchangedCount = 0;

        for (let i = 0; i < combinedActive.length; i++) {
          if (i > 0 && i % 350 === 0) {
            await new Promise((r) => setTimeout(r, 0));
            if (runTokenRef.current !== token) return;
          }
          const row = combinedActive[i];
          const ext = row.extracted;
          const candBarcode = normalizeBarcode(ext.codigoBarra || "").toLowerCase();

          const effective = computeEffectiveImportPrices(
            ext,
            importWithPrices,
            priceImportMode,
            retailMarginPct,
            getIvaMultiplier(ivaAdjustmentMode)
          );

          const diff = classifyImportRowDiff({
            extracted: ext,
            existingWines: currentWines,
            effectiveRetailPrice: effective.retailPrice,
            effectiveCost: effective.costo,
            effectiveWholesale: effective.wholesalePrice,
            effectiveSuggested: effective.suggestedPrice,
          });

          const invDup =
            diff.matchedWine ??
            (candBarcode.length >= 4 ? inventoryBarcodeMap.get(candBarcode) : undefined) ??
            findStrictInventoryDuplicate(
              {
                nombre: ext.nombre,
                bodega: ext.bodega,
                varietal: ext.varietal,
                tipo: ext.tipo,
                volumen: ext.volumen,
                codigoBarra: ext.codigoBarra,
                codigoProveedor: ext.codigoProveedor,
              },
              currentWines
            );

          let batchDup: WineItem | null = null;
          if (!invDup) {
            if (candBarcode.length >= 4 && batchBarcodeMap.has(candBarcode)) {
              batchDup = batchBarcodeMap.get(candBarcode) ?? null;
            } else {
              const sig = buildFastBatchDedupeSignature(ext);
              batchDup =
                batchSignatureMap.get(sig) ??
                (syntheticBatchWines.length <= 280
                  ? findStrictInventoryDuplicate(
                      {
                        nombre: ext.nombre,
                        bodega: ext.bodega,
                        varietal: ext.varietal,
                        tipo: ext.tipo,
                        volumen: ext.volumen,
                        codigoBarra: ext.codigoBarra,
                        codigoProveedor: ext.codigoProveedor,
                      },
                      syntheticBatchWines
                    )
                  : null);
            }
          }

          if (invDup) {
            invDupCount++;
            const rowDiffStatus =
              diff.diffStatus === "sin_cambios" ? "sin_cambios" : "modificado";
            if (rowDiffStatus === "sin_cambios") unchangedCount++;
            else modifiedCount++;

            combinedActive[i] = {
              ...row,
              selected: false,
              diffStatus: rowDiffStatus,
              huella: diff.huella,
              needsAiResolution: diff.needsAiResolution,
              isDuplicateInInventory: true,
              duplicateWineId: invDup.id,
              duplicateWineName: invDup.nombre,
            };
          } else if (batchDup) {
            batchDupCount++;
            combinedActive[i] = {
              ...row,
              selected: false,
              diffStatus: "descartado",
              discardReason: "Duplicado en el mismo archivo",
              huella: diff.huella,
              needsAiResolution: false,
              isDuplicateInInventory: true,
              isDuplicateInBatch: true,
              duplicateWineName: batchDup.nombre,
            };
          } else {
            newCount++;
            combinedActive[i] = {
              ...row,
              selected: true,
              diffStatus: "nuevo",
              huella: diff.huella,
              needsAiResolution: diff.needsAiResolution,
              isDuplicateInInventory: false,
            };
            const syntheticWine: WineItem = {
              id: row.id,
              nombre: ext.nombre,
              bodega: ext.bodega,
              varietal: ext.varietal,
              tipo: ext.tipo,
              cosecha: ext.cosecha,
              region: ext.region,
              volumen: ext.volumen || getCategoryFieldProfile(ext.tipo).defaultVolume || "Unidad",
              precio: ext.precio,
              precioEtiqueta: ext.precio,
              cantidad: ext.outOfStock ? 0 : ext.cantidad ?? 1,
              outOfStock: Boolean(ext.outOfStock),
              fuentePrecio: "",
              productoUrl: "",
              notas: ext.codigoProveedor ? `Cód. Prov: ${ext.codigoProveedor}` : "",
              scannedImageDataUrl: "",
              activeImage: "scanned",
              scannedAt: "",
              updatedAt: "",
              enriched: false,
              codigoBarra: ext.codigoBarra,
            };
            syntheticBatchWines.push(syntheticWine);
            if (candBarcode.length >= 4 && !batchBarcodeMap.has(candBarcode)) {
              batchBarcodeMap.set(candBarcode, syntheticWine);
            }
            const sig = buildFastBatchDedupeSignature(ext);
            if (!batchSignatureMap.has(sig)) {
              batchSignatureMap.set(sig, syntheticWine);
            }
          }
        }

        const existingDiscardedPrev = appendExisting
          ? prevItemsSnapshot.filter((x) => x.diffStatus === "descartado")
          : [];
        const newDiscardedItems: ListImportItem[] = discardedRowsForReview
          .slice(0, 300)
          .map((d, dIdx) => ({
            id: `imp-disc-${token}-${existingDiscardedPrev.length + dIdx}`,
            extracted: {
              nombre: d.nombre || "(fila descartada)",
              bodega: "",
              varietal: "",
              tipo: "Otro",
              cosecha: "",
              region: "",
              volumen: "Unidad",
              precio: null,
              cantidad: 0,
              notas: d.reason,
            },
            selected: false,
            diffStatus: "descartado",
            discardReason: d.reason,
            needsAiResolution: false,
            status: "skipped",
            statusDetail: d.reason,
          }));

        const finalCombinedList = [
          ...combinedActive,
          ...existingDiscardedPrev,
          ...newDiscardedItems,
        ];

        const quality = computeImportQualityScore(
          finalCombinedList.map((r) => ({
            extracted: r.extracted,
            discarded: r.diffStatus === "descartado",
          }))
        );

        runDiag.rawExtractedCount = finalCombinedList.length;
        runDiag.duplicateInInventoryCount = invDupCount;
        runDiag.duplicateInBatchCount = batchDupCount;
        runDiag.newCount = newCount;
        runDiag.modifiedCount = modifiedCount;
        runDiag.unchangedCount = unchangedCount;
        runDiag.qualityScore = runDiag.qualityScore ?? quality.qualityScore;
        runDiag.mappingFailed =
          runDiag.mappingFailed !== undefined
            ? runDiag.mappingFailed
            : quality.mappingFailed;

        setDiagnostics(runDiag);
        setItems(finalCombinedList);
        setPhase("review");
      } catch (err) {
        if (runTokenRef.current === token) {
          setDiagnostics(runDiag);
          setPhase("error");
          const isTimeout =
            err instanceof Error &&
            (err.name === "TimeoutError" || err.name === "AbortError");
          setErrorMessage(
            isTimeout
              ? "El archivo tardó demasiado en procesarse. Probá con un rango de páginas más corto o en modo Planilla/Texto."
              : err instanceof Error
                ? err.message
                : "No se pudo analizar el archivo."
          );
        }
      }
    },
    [
      diagnostics,
      importWithPrices,
      items,
      ivaAdjustmentMode,
      priceImportMode,
      retailMarginPct,
      tenantUid,
      useLocalGlobalMatch,
    ]
  );

  const processFile = useCallback(
    async (file: File, options: Partial<ListImportStartOptions> = {}) => {
      const nextSearchImg = options.searchMissingImages ?? false;
      const nextEnrichPrice = options.enrichMissingPrices ?? false;
      const nextUseGlobal = options.useLocalGlobalMatch ?? useLocalGlobalMatch;

      setSearchMissingImages(nextSearchImg);
      setEnrichMissingPrices(nextEnrichPrice);
      if (options.useLocalGlobalMatch !== undefined) {
        setUseLocalGlobalMatch(options.useLocalGlobalMatch);
      }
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
          "Formato no admitido. Elegí un archivo Excel (.xlsx/.xls/.csv), PDF o una imagen (JPG, PNG, WEBP)."
        );
        return;
      }

      if (file.size > 25 * 1024 * 1024) {
        setPhase("error");
        setErrorMessage(
          "El archivo supera los 25 MB. Probá con un archivo más liviano o dividilo."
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
            ? meta.totalPages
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
        await executeFileExtraction(
          file,
          {
            startPage: 1,
            endPage: meta?.totalPages ?? 15,
            useTextFast: Boolean(meta?.looksTextOnly),
          },
          nextUseGlobal
        );
        return;
      }

      await executeFileExtraction(file, undefined, nextUseGlobal);
    },
    [executeFileExtraction, useLocalGlobalMatch]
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
    const batchSize = useTextFast ? 40 : 15;
    const nextStart = lastProcessedPage + 1;
    const nextEnd = Math.min(totalPages, nextStart + batchSize - 1);
    await executeFileExtraction(file, {
      startPage: nextStart,
      endPage: nextEnd,
      useTextFast,
      appendToExisting: true,
    });
  }, [executeFileExtraction, lastPdfSession]);

  const runAiFallbackForUnresolved = useCallback(async () => {
    if (aiFallbackRunning || resolvedItems.length === 0) return;
    const activeRows = resolvedItems.filter((it) => it.diffStatus !== "descartado");
    if (activeRows.length === 0) return;

    setAiFallbackRunning(true);
    setPartialWarning(null);
    try {
      const outcome = await resolvePendingRowsWithAiFallback({
        rows: activeRows.map((it) => ({
          id: it.id,
          extracted: it.extracted,
          needsAiResolution: it.needsAiResolution,
        })),
        mappingFailed: diagnostics.mappingFailed,
        providerKey: diagnostics.providerMappingKey,
        columnMapping: columnMappingRef.current,
        tenantUid: tenantUid ?? undefined,
        remainingMonthlyAiQuota: aiQuotaRemaining,
        isSuperAdmin,
        onProgress: (msg) => setExtractProgress(msg),
      });

      if (outcome.updatedById.size > 0) {
        setItems((prev) =>
          prev.map((row) => {
            const patch = outcome.updatedById.get(row.id);
            if (!patch) return row;
            return {
              ...row,
              needsAiResolution: false,
              extracted: {
                ...row.extracted,
                ...patch,
              },
            };
          })
        );
      }

      setDiagnostics((prev) => ({
        ...prev,
        aiCallsCount: prev.aiCallsCount + outcome.aiBatchesSent,
        aiCacheHits: (prev.aiCacheHits ?? 0) + outcome.cacheHits,
        mappingFailed: false,
      }));

      if (outcome.error) {
        setPartialWarning(outcome.error);
      }
    } finally {
      setAiFallbackRunning(false);
      setExtractProgress(null);
    }
  }, [
    aiFallbackRunning,
    aiQuotaRemaining,
    diagnostics.mappingFailed,
    diagnostics.providerMappingKey,
    isSuperAdmin,
    resolvedItems,
    tenantUid,
  ]);

  const dismissPausedCheckpoint = useCallback(() => {
    clearPausedImportCheckpoint(tenantUid ?? undefined);
    setPausedCheckpoint(null);
  }, [tenantUid]);

  const resumePausedImport = useCallback(async () => {
    if (!pausedCheckpoint || !tenantUid) return;
    setPhase("importing");
    setPartialWarning(null);
    setBulkProgress({
      completed: 0,
      total: Math.max(1, pausedCheckpoint.entries.length),
      batchIndex: pausedCheckpoint.nextBatchIndex,
      totalBatches: Math.max(1, Math.ceil(pausedCheckpoint.entries.length / 100)),
      stage: "preparing",
      inFlightCount: Math.min(100, pausedCheckpoint.entries.length),
      label: "Reanudando lotes pendientes desde respaldo local...",
    });
    try {
      const committedSet = new Set(pausedCheckpoint.committedWineIds ?? []);
      const remainingCreates = (pausedCheckpoint.winesCreates ?? []).filter(
        (w) => !committedSet.has(w.id)
      );
      const remainingUpdates = (pausedCheckpoint.winesUpdates ?? []).filter(
        (w) => !committedSet.has(w.id)
      );
      if ((remainingCreates.length > 0 || remainingUpdates.length > 0) && onBulkImportWines) {
        await onBulkImportWines(
          { creates: remainingCreates, updates: remainingUpdates },
          (p) => setBulkProgress(p)
        );
      }

      const batchRes = await executeSerialTenantImportBatches({
        comercioId: tenantUid,
        archivo: pausedCheckpoint.archivo,
        entries: pausedCheckpoint.entries,
        sinCambiosCount: pausedCheckpoint.sinCambios,
        descartadosCount: pausedCheckpoint.descartados,
        maxArticulosImportacion,
        maxEscriturasDia,
        escriturasHoyCantidad,
        resumeFromBatchIndex: pausedCheckpoint.nextBatchIndex,
        existingImportId: pausedCheckpoint.importId,
        priorCreatedIds: pausedCheckpoint.createdIds,
        priorUpdatedIds: pausedCheckpoint.updatedIds,
        onProgress: (p) =>
          setBulkProgress({
            completed: p.completed,
            total: p.total,
            batchIndex: p.batchIndex,
            totalBatches: p.totalBatches,
            label: p.label,
            stage: p.stage,
            inFlightCount: p.inFlightCount,
            committedIdsChunk: p.committedIdsChunk,
          }),
      });

      if (batchRes.pausedByQuota) {
        setPausedCheckpoint(await loadActiveImportQueue(tenantUid));
        setPartialWarning(
          batchRes.errorMessage ||
            `Importación pausada en lote ${batchRes.ultimoLote}. Podés reanudarla cuando recuperes cuota.`
        );
      } else {
        await clearActiveImportQueue(tenantUid);
        setPausedCheckpoint(null);
        setPartialWarning(null);
      }

      setDiagnostics((prev) => ({
        ...prev,
        importCheckpointId: batchRes.importId,
      }));
      setBulkProgress(null);
      setPhase("completed");
    } catch (err) {
      setBulkProgress(null);
      setPhase("error");
      setErrorMessage(
        err instanceof Error ? err.message : "No se pudo reanudar la importación pausada."
      );
    }
  }, [
    escriturasHoyCantidad,
    maxArticulosImportacion,
    maxEscriturasDia,
    onBulkImportWines,
    pausedCheckpoint,
    tenantUid,
  ]);

  const confirmImportSelected = useCallback(async () => {
    const token = ++runTokenRef.current;
    const selectedEntries = resolvedItems.filter(
      (item) =>
        item.selected &&
        item.diffStatus !== "descartado" &&
        !(
          item.diffStatus === "sin_cambios" &&
          duplicateMode === "update_existing"
        )
    );
    if (selectedEntries.length === 0) return;

    const withPrices = importWithPrices;
    const currentPriceMode = priceImportMode;
    const currentIvaMultiplier = getIvaMultiplier(ivaAdjustmentMode);
    const currentMarginPct = retailMarginPct;
    const doImageSearch = searchMissingImages;
    const doPriceEnrich = withPrices && enrichMissingPrices;
    const currentDuplicateMode = duplicateMode;
    const doReplaceExistingImages = replaceExistingImages;

    setBulkProgress({
      completed: 0,
      total: selectedEntries.length,
      batchIndex: 0,
      totalBatches: Math.max(1, Math.ceil(selectedEntries.length / 100)),
      stage: "preparing",
      inFlightCount: Math.min(100, selectedEntries.length),
      label: `Preparando ${selectedEntries.length} artículo(s) para guardar en nube...`,
    });
    setItems(
      resolvedItems.map((item) =>
        item.selected
          ? {
              ...item,
              status: "pending",
              statusDetail: "Pendiente de envío en nube (aún no guardado)",
            }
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

    const canUseFastBulkPath = Boolean(onBulkImportWines) && !doImageSearch && !doPriceEnrich;

    // FAST DIRECT BULK SAVE (for 1,000+ rows without per-item web bottlenecks)
    if (canUseFastBulkPath && onBulkImportWines) {
      const creates: WineItem[] = [];
      const updates: WineItem[] = [];
      const batchEntries: ImportBatchEntryInput[] = [];
      const createEntryIds = new Map<string, string>();
      const updateEntryIds = new Map<string, string>();
      const skippedEntryIds = new Map<string, string>();
      const batchSignatures = new Set<string>();
      const batchBarcodes = new Set<string>();

      const invBarcodeMap = new Map<string, WineItem>();
      for (const w of existingWinesRef.current) {
        const b1 = normalizeBarcode(w.codigoBarra || "").toLowerCase();
        const b2 = normalizeBarcode(w.codigoBarraCaja || "").toLowerCase();
        if (b1.length >= 4 && !invBarcodeMap.has(b1)) invBarcodeMap.set(b1, w);
        if (b2.length >= 4 && !invBarcodeMap.has(b2)) invBarcodeMap.set(b2, w);
      }

      for (let i = 0; i < selectedEntries.length; i++) {
        if (i > 0 && i % 400 === 0) {
          await new Promise((r) => setTimeout(r, 0));
          if (runTokenRef.current !== token) return;
        }
        const entry = selectedEntries[i];
        const ext = entry.extracted;
        const candBarcode = normalizeBarcode(ext.codigoBarra || "").toLowerCase();
        const sig = buildFastBatchDedupeSignature(ext);

        if (
          entry.isDuplicateInBatch ||
          (candBarcode.length >= 4 && batchBarcodes.has(candBarcode)) ||
          batchSignatures.has(sig)
        ) {
          skippedEntryIds.set(entry.id, "Omitido (repetido en el archivo)");
          continue;
        }

        const existingInventoryMatch =
          (entry.duplicateWineId
            ? existingWinesRef.current.find((w) => w.id === entry.duplicateWineId)
            : undefined) ??
          (candBarcode.length >= 4 ? invBarcodeMap.get(candBarcode) : undefined) ??
          findStrictInventoryDuplicate(
            {
              nombre: ext.nombre,
              bodega: ext.bodega,
              varietal: ext.varietal,
              tipo: ext.tipo,
              volumen: ext.volumen,
              codigoBarra: ext.codigoBarra,
              codigoProveedor: ext.codigoProveedor,
            },
            existingWinesRef.current
          );

        const effectivePrices = computeEffectiveImportPrices(
          ext,
          withPrices,
          currentPriceMode,
          currentMarginPct,
          currentIvaMultiplier
        );
        const finalCosto = effectivePrices.costo;
        const finalSugerido = effectivePrices.suggestedPrice;
        const finalPrice = effectivePrices.retailPrice;
        const finalWholesale = effectivePrices.wholesalePrice;
        const finalPrecioEtiqueta = withPrices
          ? (effectivePrices.retailPrice ?? ext.precio ?? null)
          : null;
        const finalFuentePrecio = withPrices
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

        const scannedImageDataUrl = entry.croppedImageDataUrl || "";
        const storeImageDataUrl = scannedImageDataUrl
          ? undefined
          : entry.globalImageDataUrl || undefined;
        const storeImageUrl = scannedImageDataUrl ? "" : entry.globalImageUrl || "";

        if (existingInventoryMatch && currentDuplicateMode === "update_existing") {
          const nowIso = new Date().toISOString();
          const nextCosto = finalCosto !== null ? finalCosto : existingInventoryMatch.costo ?? null;
          const nextSugerido =
            finalSugerido !== null
              ? finalSugerido
              : existingInventoryMatch.precioSugeridoBodega ?? null;
          const nextPrecio =
            finalPrice !== null ? finalPrice : existingInventoryMatch.precio ?? null;
          const nextMayorista =
            finalWholesale !== null
              ? finalWholesale
              : existingInventoryMatch.precioMayorista ?? null;
          const nextMarkupValue =
            currentPriceMode === "cost_plus_margin" && nextCosto !== null
              ? currentMarginPct
              : nextCosto !== null && nextCosto > 0 && nextPrecio !== null && nextPrecio > 0
                ? Math.round(((nextPrecio - nextCosto) / nextCosto) * 1000) / 10
                : existingInventoryMatch.markupValue ?? 50;

          const shouldUseFilePhoto =
            Boolean(scannedImageDataUrl) &&
            (doReplaceExistingImages || !existingInventoryMatch.scannedImageDataUrl);

          const shouldUpdateStock =
            columnMappingRef.current?.cantidad !== undefined ||
            stockEditedIdsRef.current.has(entry.id);
          const nextQty = ext.outOfStock
            ? 0
            : Math.max(0, Math.round(ext.cantidad ?? existingInventoryMatch.cantidad));

          const updatedExistingRaw: WineItem = {
            ...existingInventoryMatch,
            bodega: existingInventoryMatch.bodega || ext.bodega,
            varietal: existingInventoryMatch.varietal || ext.varietal,
            cosecha: existingInventoryMatch.cosecha || ext.cosecha,
            region: existingInventoryMatch.region || ext.region,
            costo: nextCosto,
            precioSugeridoBodega: nextSugerido,
            precio: nextPrecio,
            precioMayorista: nextMayorista,
            markupValue: nextMarkupValue,
            ...(shouldUpdateStock
              ? { cantidad: nextQty, outOfStock: nextQty === 0 }
              : {}),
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
          updates.push(updatedExisting);
          batchEntries.push({
            id: updatedExisting.id,
            wine: updatedExisting,
            isUpdate: true,
            huella: entry.huella || updatedExisting.id,
          });
          updateEntryIds.set(updatedExisting.id, entry.id);
          batchSignatures.add(sig);
          if (candBarcode.length >= 4) batchBarcodes.add(candBarcode);
          continue;
        }

        const computedMarkup =
          currentPriceMode === "cost_plus_margin" && finalCosto !== null
            ? currentMarginPct
            : finalCosto !== null && finalCosto > 0 && finalPrice !== null && finalPrice > 0
              ? Math.round(((finalPrice - finalCosto) / finalCosto) * 1000) / 10
              : 50;

        const nowIso = new Date().toISOString();
        const wineId = buildDeterministicImportArticleId({
          codigoBarra: ext.codigoBarra,
          sku: ext.codigoProveedor,
          nombre: ext.nombre,
          bodega: ext.bodega,
          volumen: ext.volumen,
        });
        const safeQty = ext.outOfStock
          ? 0
          : Math.max(0, Math.round(ext.cantidad ?? 1));
        const combinedNotas = [
          ext.notas,
          ext.codigoProveedor ? `Cód. Prov: ${ext.codigoProveedor}` : "",
        ]
          .filter(Boolean)
          .join(" · ")
          .slice(0, 220);

        const defaultVol =
          getCategoryFieldProfile(ext.tipo).defaultVolume || "Unidad";

        const newWineRaw: WineItem = {
          id: wineId,
          nombre: ext.nombre,
          bodega: ext.bodega,
          varietal: ext.varietal,
          tipo: ext.tipo,
          cosecha: ext.cosecha,
          region: ext.region,
          volumen: ext.volumen || defaultVol,
          costo: finalCosto,
          markupMode: "percent",
          markupValue: computedMarkup,
          precio: finalPrice,
          wholesaleMarkupMode: "percent",
          wholesaleMarkupValue: 30,
          precioMayorista: finalWholesale,
          precioSugeridoBodega: finalSugerido,
          precioEtiqueta: finalPrecioEtiqueta,
          cantidad: safeQty,
          outOfStock: Boolean(ext.outOfStock) || safeQty === 0,
          fuentePrecio: finalFuentePrecio,
          productoUrl: "",
          notas: combinedNotas,
          scannedImageDataUrl,
          storeImageDataUrl,
          storeImageUrl: storeImageUrl || undefined,
          activeImage: scannedImageDataUrl ? "scanned" : "store",
          scannedAt: nowIso,
          updatedAt: nowIso,
          enriched: Boolean(entry.globalMatchId),
          ...(entry.globalMatchId ? { globalId: entry.globalMatchId } : {}),
          ...(ext.codigoBarra ? { codigoBarra: ext.codigoBarra } : {}),
          ...(ext.codigoProveedor ? { sku: ext.codigoProveedor } : {}),
          ...(ext.unidadesPorCaja ? { unidadesPorCaja: ext.unidadesPorCaja } : {}),
        };

        const newWine = appendWinePriceHistoryIfChanged(
          null,
          newWineRaw,
          "Importación masiva"
        );
        creates.push(newWine);
        batchEntries.push({
          id: wineId,
          wine: newWine,
          isUpdate: false,
          huella: entry.huella || wineId,
        });
        createEntryIds.set(wineId, entry.id);
        batchSignatures.add(sig);
        if (candBarcode.length >= 4) batchBarcodes.add(candBarcode);
      }

      if (runTokenRef.current !== token) return;

      const entryToWineId = new Map<string, string>();
      const wineIdToEntryInfo = new Map<string, { entryId: string; isUpdate: boolean }>();
      for (const [wineId, entryId] of createEntryIds.entries()) {
        entryToWineId.set(entryId, wineId);
        wineIdToEntryInfo.set(wineId, { entryId, isUpdate: false });
      }
      for (const [wineId, entryId] of updateEntryIds.entries()) {
        entryToWineId.set(entryId, wineId);
        wineIdToEntryInfo.set(wineId, { entryId, isUpdate: true });
      }

      const preImportId = `imp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const unchangedSkipped = resolvedItems.filter(
        (it) => it.diffStatus === "sin_cambios"
      ).length;
      const discardedSkipped = resolvedItems.filter(
        (it) => it.diffStatus === "descartado"
      ).length;

      const activeQueueBase: PausedImportCheckpointState | null = tenantUid
        ? {
            importId: preImportId,
            archivo: fileName || "importacion",
            comercioId: tenantUid,
            entries: batchEntries,
            nextBatchIndex: 0,
            sinCambios: unchangedSkipped,
            descartados: discardedSkipped,
            createdIds: [],
            updatedIds: [],
            savedAt: Date.now(),
            queueMode: "active",
            ivaMultiplier: currentIvaMultiplier,
            importWithPrices: withPrices,
            priceImportMode: currentPriceMode,
            retailMarginPct: currentMarginPct,
            winesCreates: creates,
            winesUpdates: updates,
            committedWineIds: [],
          }
        : null;

      if (activeQueueBase) {
        await saveActiveImportQueue(activeQueueBase);
      }

      const committedWineIdsSoFar = new Set<string>();
      const bulkResult = await onBulkImportWines(
        { creates, updates },
        (progress) => {
          if (runTokenRef.current !== token) return;
          setBulkProgress(progress);

          if (progress.stage === "committing") {
            const inFlightBudget = progress.inFlightCount ?? 100;
            setItems((prev) => {
              let marked = 0;
              return prev.map((it) => {
                if (it.status !== "pending") return it;
                if (marked < inFlightBudget && entryToWineId.has(it.id)) {
                  marked += 1;
                  return {
                    ...it,
                    status: "importing",
                    statusDetail: "Confirmando escritura en nube...",
                  };
                }
                return it;
              });
            });
          } else if (
            progress.stage === "confirmed" &&
            progress.committedIdsChunk &&
            progress.committedIdsChunk.length > 0
          ) {
            const chunkEntryMap = new Map<string, { wineId: string; isUpdate: boolean }>();
            for (const wId of progress.committedIdsChunk) {
              committedWineIdsSoFar.add(wId);
              const info = wineIdToEntryInfo.get(wId);
              if (info) {
                chunkEntryMap.set(info.entryId, { wineId: wId, isUpdate: info.isUpdate });
              }
            }
            if (chunkEntryMap.size > 0) {
              setItems((prev) =>
                prev.map((it) => {
                  const match = chunkEntryMap.get(it.id);
                  if (!match) return it;
                  return {
                    ...it,
                    status: "done",
                    wineId: match.wineId,
                    statusDetail: match.isUpdate
                      ? "Precio/stock actualizado"
                      : "Cargado en inventario",
                  };
                })
              );
            }
            if (activeQueueBase) {
              void saveActiveImportQueue({
                ...activeQueueBase,
                committedWineIds: Array.from(committedWineIdsSoFar),
                savedAt: Date.now(),
              });
            }
          }
        }
      );

      let tenantCheckpointId: string | undefined;
      let stoppedByQuota = false;
      if (
        tenantUid &&
        batchEntries.length > 0 &&
        (typeof navigator === "undefined" || navigator.onLine !== false)
      ) {
        const tenantBatchRes = await executeSerialTenantImportBatches({
          comercioId: tenantUid,
          archivo: fileName || "importacion",
          entries: batchEntries,
          sinCambiosCount: unchangedSkipped,
          descartadosCount: discardedSkipped,
          maxArticulosImportacion,
          maxEscriturasDia,
          escriturasHoyCantidad,
          existingImportId: preImportId,
          onProgress: (p) => {
            if (runTokenRef.current === token) {
              setBulkProgress({
                completed: p.completed,
                total: p.total,
                batchIndex: p.batchIndex,
                totalBatches: p.totalBatches,
                label: p.label,
                stage: p.stage,
                inFlightCount: p.inFlightCount,
                committedIdsChunk: p.committedIdsChunk,
              });
            }
          },
        }).catch(() => null);

        if (tenantBatchRes) {
          tenantCheckpointId = tenantBatchRes.importId;
          if (tenantBatchRes.pausedByQuota) {
            stoppedByQuota = true;
            setPausedCheckpoint(loadPausedImportCheckpoint(tenantUid));
            setPartialWarning(
              tenantBatchRes.errorMessage ||
                `Escritura pausada por cuota en lote ${tenantBatchRes.ultimoLote}. Podés reanudar sin duplicar.`
            );
          } else {
            setPausedCheckpoint(null);
          }
        }
      }

      if (!stoppedByQuota && tenantUid) {
        await clearActiveImportQueue(tenantUid);
      }

      if (runTokenRef.current !== token) return;

      const createdSet = new Set(bulkResult.createdIds);
      const updatedSet = new Set(bulkResult.updatedIds);
      const skippedQuotaMap = new Map(
        bulkResult.skippedQuotaIds.map((x) => [x.id, x.reason])
      );
      const failedMap = new Map(
        bulkResult.failedIds.map((x) => [x.id, x.reason])
      );

      setItems((prev) =>
        prev.map((item) => {
          if (skippedEntryIds.has(item.id)) {
            return {
              ...item,
              status: "skipped",
              statusDetail: skippedEntryIds.get(item.id),
            };
          }
          const mappedWineId = entryToWineId.get(item.id);
          if (!mappedWineId) return item;
          if (createdSet.has(mappedWineId)) {
            return {
              ...item,
              status: "done",
              wineId: mappedWineId,
              statusDetail: "Cargado en inventario",
            };
          }
          if (updatedSet.has(mappedWineId)) {
            return {
              ...item,
              status: "done",
              wineId: mappedWineId,
              statusDetail: "Actualizado (sin duplicar)",
            };
          }
          if (skippedQuotaMap.has(mappedWineId)) {
            return {
              ...item,
              status: "skipped",
              statusDetail: skippedQuotaMap.get(mappedWineId),
            };
          }
          if (failedMap.has(mappedWineId)) {
            return {
              ...item,
              status: "error",
              statusDetail: failedMap.get(mappedWineId),
            };
          }
          return item;
        })
      );

      const skippedReasons: Array<{ nombre: string; motivo: string }> = [
        ...bulkResult.skippedQuotaIds.map((x) => ({
          nombre: x.nombre,
          motivo: x.reason,
        })),
        ...bulkResult.failedIds.map((x) => ({
          nombre: x.nombre,
          motivo: x.reason,
        })),
      ];

      setDiagnostics((prev) => ({
        ...prev,
        ...(tenantCheckpointId ? { importCheckpointId: tenantCheckpointId } : {}),
        lastSaveReport: {
          created: bulkResult.createdIds.length,
          updated: bulkResult.updatedIds.length,
          skippedQuota: bulkResult.skippedQuotaIds.length,
          failed: bulkResult.failedIds.length,
          skippedReasons,
        },
      }));

      if (onContributeGlobalCatalog && shouldContributeToGlobalCatalog(creates, updates)) {
        onContributeGlobalCatalog([...creates.slice(0, 120), ...updates.slice(0, 60)]);
      }

      setBulkProgress(null);
      setPhase("completed");
      return;
    }

    // Standard per-item path (only when web image search or vinoteca price enrichment is enabled)
    const importedWinesForGlobal: WineItem[] = [];
    const batchCreatedWines: WineItem[] = [];
    let enrichQuotaExhausted = false;
    let createdCount = 0;
    let updatedCount = 0;
    let skippedQuotaCount = 0;
    let failedCount = 0;
    const skippedReasons: Array<{ nombre: string; motivo: string }> = [];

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
        currentMarginPct,
        currentIvaMultiplier
      );
      const finalCosto = effectivePrices.costo;
      const finalSugerido = effectivePrices.suggestedPrice;
      let finalPrice = effectivePrices.retailPrice;
      const finalWholesale = effectivePrices.wholesalePrice;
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
        const alreadyInBatch = findStrictInventoryDuplicate(
          {
            nombre: ext.nombre,
            bodega: ext.bodega,
            varietal: ext.varietal,
            tipo: ext.tipo,
            volumen: ext.volumen,
            codigoBarra: ext.codigoBarra,
            codigoProveedor: ext.codigoProveedor,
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
              codigoProveedor: ext.codigoProveedor,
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
          const nextMayorista =
            finalWholesale !== null
              ? finalWholesale
              : existingInventoryMatch.precioMayorista ?? null;
          const nextMarkupValue =
            currentPriceMode === "cost_plus_margin" && nextCosto !== null
              ? currentMarginPct
              : nextCosto !== null && nextCosto > 0 && nextPrecio !== null && nextPrecio > 0
                ? Math.round(((nextPrecio - nextCosto) / nextCosto) * 1000) / 10
                : existingInventoryMatch.markupValue ?? 50;

          const shouldUseFilePhoto =
            Boolean(scannedImageDataUrl) &&
            (doReplaceExistingImages || !existingInventoryMatch.scannedImageDataUrl);

          const shouldUpdateStock =
            columnMappingRef.current?.cantidad !== undefined ||
            stockEditedIdsRef.current.has(entry.id);
          const nextQty = ext.outOfStock
            ? 0
            : Math.max(0, Math.round(ext.cantidad ?? existingInventoryMatch.cantidad));

          const updatedExistingRaw: WineItem = {
            ...existingInventoryMatch,
            bodega: existingInventoryMatch.bodega || finalBodega,
            varietal: existingInventoryMatch.varietal || finalVarietal,
            cosecha: existingInventoryMatch.cosecha || finalCosecha,
            region: existingInventoryMatch.region || finalRegion,
            costo: nextCosto,
            precioSugeridoBodega: nextSugerido,
            precio: nextPrecio,
            precioMayorista: nextMayorista,
            markupValue: nextMarkupValue,
            ...(shouldUpdateStock
              ? { cantidad: nextQty, outOfStock: nextQty === 0 }
              : {}),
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
            updatedCount++;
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

        if (!scannedImageDataUrl && !storeImageDataUrl && doImageSearch && !enrichQuotaExhausted) {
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
            if (imgRes.status === 429 || imgRes.status === 403) {
              enrichQuotaExhausted = true;
            } else if (imgRes.ok) {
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
        if (doPriceEnrich && finalPrice === null && supportsStoreEnrich && !enrichQuotaExhausted) {
          updateItem(entry.id, {
            status: "importing",
            statusDetail: "Buscando precio de referencia...",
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
          : Math.max(0, Math.round(ext.cantidad ?? 1));
        const combinedNotas = [
          ext.notas,
          ext.codigoProveedor ? `Cód. Prov: ${ext.codigoProveedor}` : "",
        ]
          .filter(Boolean)
          .join(" · ")
          .slice(0, 220);

        const defaultVol =
          getCategoryFieldProfile(ext.tipo).defaultVolume || "Unidad";

        const newWineRaw: WineItem = {
          id: wineId,
          nombre: ext.nombre,
          bodega: finalBodega,
          varietal: finalVarietal,
          tipo: ext.tipo,
          cosecha: finalCosecha,
          region: finalRegion,
          volumen: ext.volumen || defaultVol,
          costo: finalCosto,
          markupMode: "percent",
          markupValue: computedMarkup,
          precio: finalPrice,
          wholesaleMarkupMode: "percent",
          wholesaleMarkupValue: 30,
          precioMayorista: finalWholesale,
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

        const importOutcome = onImportWine(newWine);
        if (
          importOutcome === false ||
          (typeof importOutcome === "object" && importOutcome !== null && !importOutcome.ok)
        ) {
          const motivo =
            typeof importOutcome === "object" && importOutcome?.message
              ? importOutcome.message
              : "Límite de productos del plan alcanzado";
          skippedQuotaCount++;
          skippedReasons.push({ nombre: ext.nombre, motivo });
          updateItem(entry.id, {
            status: "skipped",
            statusDetail: motivo,
          });
          return;
        }
        createdCount++;
        batchCreatedWines.push(newWine);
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
        failedCount++;
        skippedReasons.push({
          nombre: ext.nombre,
          motivo: "Error al cargar este producto",
        });
        updateItem(entry.id, {
          status: "error",
          statusDetail: "Error al cargar este producto",
        });
      }
    };

    const concurrency = Math.min(2, selectedEntries.length);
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
      setDiagnostics((prev) => ({
        ...prev,
        lastSaveReport: {
          created: createdCount,
          updated: updatedCount,
          skippedQuota: skippedQuotaCount,
          failed: failedCount,
          skippedReasons,
        },
      }));
      setPhase("completed");
    }
  }, [
    duplicateMode,
    enrichMissingPrices,
    escriturasHoyCantidad,
    fileName,
    importWithPrices,
    ivaAdjustmentMode,
    maxArticulosImportacion,
    maxEscriturasDia,
    onBulkImportWines,
    onContributeGlobalCatalog,
    onImportWine,
    onUpdateExistingWine,
    priceImportMode,
    replaceExistingImages,
    resolvedItems,
    retailMarginPct,
    searchMissingImages,
    tenantUid,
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
    let newDiffCount = 0;
    let modifiedDiffCount = 0;
    let unchangedDiffCount = 0;
    let discardedDiffCount = 0;
    let unresolvedAiCount = 0;
    for (const item of resolvedItems) {
      if (item.croppedImageDataUrl) croppedPhotos++;
      if (item.selected) selected++;
      if (item.isDuplicateInInventory && item.diffStatus !== "descartado") {
        duplicates++;
        if (item.selected) selectedDuplicates++;
      }
      if (item.diffStatus === "nuevo") newDiffCount++;
      else if (item.diffStatus === "modificado") modifiedDiffCount++;
      else if (item.diffStatus === "sin_cambios") unchangedDiffCount++;
      else if (item.diffStatus === "descartado") discardedDiffCount++;

      if (
        item.diffStatus !== "descartado" &&
        (item.needsAiResolution ||
          item.extracted.tipo === "Otro" ||
          !item.extracted.bodega?.trim())
      ) {
        unresolvedAiCount++;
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
      newDiffCount,
      modifiedDiffCount,
      unchangedDiffCount,
      discardedDiffCount,
      unresolvedAiCount,
      isRunning: phase === "extracting" || phase === "importing" || aiFallbackRunning,
    };
  }, [aiFallbackRunning, phase, resolvedItems]);

  const retryLastImport = useCallback(async () => {
    const last = lastAttemptRef.current;
    if (!last) return;
    await executeFileExtraction(last.file, last.pdfRange, last.overrideUseGlobal);
  }, [executeFileExtraction]);

  return {
    phase,
    fileName,
    pendingPdfConfig,
    lastPdfSession,
    extractProgress,
    bulkProgress,
    diagnostics,
    errorMessage,
    partialWarning,
    canRetry,
    items: resolvedItems,
    stats,
    importWithPrices,
    setImportWithPrices,
    priceImportMode,
    setPriceImportMode,
    ivaAdjustmentMode,
    setIvaAdjustmentMode,
    retailMarginPct,
    setRetailMarginPct,
    searchMissingImages,
    setSearchMissingImages,
    enrichMissingPrices,
    setEnrichMissingPrices,
    useLocalGlobalMatch,
    setUseLocalGlobalMatch,
    replaceExistingImages,
    setReplaceExistingImages,
    duplicateMode,
    setDuplicateMode,
    aiFallbackRunning,
    pausedCheckpoint,
    autoResumingQueue,
    processFile,
    confirmPdfRangeExtraction,
    processNextPdfBatch,
    retryLastImport,
    runAiFallbackForUnresolved,
    resumePausedImport,
    dismissPausedCheckpoint,
    confirmImportSelected,
    updateExtractedItem,
    toggleItemSelected,
    selectAllNonDuplicates,
    selectDuplicatesForUpdate,
    selectAllItems,
    deselectAllItems,
    cancelImport,
    resetImport,
  };
}

function shouldContributeToGlobalCatalog(
  creates: WineItem[],
  updates: WineItem[]
): boolean {
  return creates.length > 0 || updates.length > 0;
}
