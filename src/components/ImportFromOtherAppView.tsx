import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  Wine,
  Zap,
} from "lucide-react";
import {
  WINE_CATEGORIES,
  type ExtractedListItem,
  type ListImportDiagnostics,
  type ListImportItem,
  type WineItem,
} from "../types/wine";
import { classifyEanOrSku } from "../lib/catalogIdentity";
import {
  computeEffectiveImportPrices,
  getIvaMultiplier,
  type BulkImportCommitProgress,
  type ListImportDuplicateMode,
  type ListImportIvaMode,
  type ListImportPriceMode,
  type ListImportStartOptions,
} from "../hooks/useListImport";
import type { PausedImportCheckpointState } from "../lib/importer/batchWriter";
import { formatARS } from "../lib/storage";

interface PendingPdfConfig {
  file: File;
  totalPages: number;
  looksTextOnly: boolean;
  startPage: number;
  endPage: number;
  useTextFast: boolean;
}

interface LastPdfSession {
  file: File;
  totalPages: number;
  lastProcessedPage: number;
  useTextFast: boolean;
}

interface ListImportStats {
  total: number;
  selected: number;
  duplicates: number;
  selectedDuplicates: number;
  croppedPhotos: number;
  pending: number;
  processing: number;
  done: number;
  error: number;
  skipped: number;
  isRunning: boolean;
  newDiffCount?: number;
  modifiedDiffCount?: number;
  unchangedDiffCount?: number;
  discardedDiffCount?: number;
  unresolvedAiCount?: number;
}

export interface ImportFromOtherAppViewProps {
  phase:
    | "idle"
    | "configure_pdf"
    | "extracting"
    | "review"
    | "importing"
    | "completed"
    | "error";
  fileName: string;
  pendingPdfConfig: PendingPdfConfig | null;
  lastPdfSession: LastPdfSession | null;
  extractProgress: string | null;
  bulkProgress: BulkImportCommitProgress | null;
  diagnostics: ListImportDiagnostics;
  errorMessage: string | null;
  partialWarning: string | null;
  canRetry: boolean;
  items: ListImportItem[];
  stats: ListImportStats;
  importWithPrices: boolean;
  onChangeImportWithPrices: (val: boolean) => void;
  priceImportMode: ListImportPriceMode;
  onChangePriceImportMode: (mode: ListImportPriceMode) => void;
  retailMarginPct: number;
  onChangeRetailMarginPct: (pct: number) => void;
  searchMissingImages: boolean;
  onChangeSearchMissingImages: (val: boolean) => void;
  enrichMissingPrices: boolean;
  onChangeEnrichMissingPrices: (val: boolean) => void;
  useLocalGlobalMatch: boolean;
  onChangeUseLocalGlobalMatch: (val: boolean) => void;
  replaceExistingImages: boolean;
  onChangeReplaceExistingImages: (val: boolean) => void;
  duplicateMode: ListImportDuplicateMode;
  onChangeDuplicateMode: (mode: ListImportDuplicateMode) => void;
  ivaAdjustmentMode?: ListImportIvaMode;
  onChangeIvaAdjustmentMode?: (mode: ListImportIvaMode) => void;
  autoResumingQueue?: boolean;
  existingWines?: WineItem[];
  onStartFile: (file: File, options: Partial<ListImportStartOptions>) => void;
  onUpdateExtractedItem: (id: string, patch: Partial<ExtractedListItem>) => void;
  onToggleSelect: (id: string) => void;
  onSelectNonDuplicates: () => void;
  onSelectDuplicatesForUpdate: () => void;
  onSelectAll: () => void;
  onDeselectAll: () => void;
  onConfirmSelected: () => void;
  onCancelImport: () => void;
  onReset: () => void;
  onRetry: () => void;
  onConfirmPdfRange: (startPage: number, endPage: number, useTextFast: boolean) => void;
  onProcessNextPdfBatch: () => void;
  onDownloadTemplate: () => Promise<void>;
  onExportSkippedCsv: (
    rows: Array<{ nombre: string; motivo: string }>,
    fileName?: string
  ) => void;
  onGoToInventory: () => void;
  aiFallbackRunning?: boolean;
  onRunAiFallback?: () => void;
  pausedCheckpoint?: PausedImportCheckpointState | null;
  onResumePausedImport?: () => void;
  onDismissPausedCheckpoint?: () => void;
  aiQuota?: {
    usedScans: number;
    limit: number;
    remaining: number;
    isSuperAdmin?: boolean;
  } | null;
  maxNewProductsAllowed?: number;
}

type ReviewFilterMode =
  | "all"
  | "new"
  | "duplicates"
  | "no_price"
  | "no_stock"
  | "discarded";

type QueueFilterMode = "errors" | "pending" | "done" | "all";

const PAGE_SIZE = 100;
const QUEUE_PAGE_SIZE = 25;

export default function ImportFromOtherAppView({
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
  items,
  stats,
  importWithPrices,
  onChangeImportWithPrices,
  priceImportMode,
  onChangePriceImportMode,
  retailMarginPct,
  onChangeRetailMarginPct,
  searchMissingImages,
  onChangeSearchMissingImages,
  enrichMissingPrices,
  onChangeEnrichMissingPrices,
  useLocalGlobalMatch,
  onChangeUseLocalGlobalMatch,
  replaceExistingImages,
  onChangeReplaceExistingImages,
  duplicateMode,
  onChangeDuplicateMode,
  ivaAdjustmentMode = "included",
  onChangeIvaAdjustmentMode,
  autoResumingQueue = false,
  existingWines = [],
  onStartFile,
  onUpdateExtractedItem,
  onToggleSelect,
  onSelectNonDuplicates,
  onSelectDuplicatesForUpdate,
  onSelectAll,
  onDeselectAll,
  onConfirmSelected,
  onCancelImport,
  onReset,
  onRetry,
  onConfirmPdfRange,
  onProcessNextPdfBatch,
  onDownloadTemplate,
  onExportSkippedCsv,
  onGoToInventory,
  aiFallbackRunning = false,
  onRunAiFallback,
  pausedCheckpoint = null,
  onResumePausedImport,
  onDismissPausedCheckpoint,
  aiQuota,
  maxNewProductsAllowed,
}: ImportFromOtherAppViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [templateHint, setTemplateHint] = useState<string | null>(null);
  const [pdfStartPage, setPdfStartPage] = useState(1);
  const [pdfEndPage, setPdfEndPage] = useState(15);
  const [pdfTextFast, setPdfTextFast] = useState(true);
  const [reviewSearch, setReviewSearch] = useState("");
  const [reviewFilter, setReviewFilter] = useState<ReviewFilterMode>("all");
  const [reviewPage, setReviewPage] = useState(1);
  const [queueFilter, setQueueFilter] = useState<QueueFilterMode>("all");
  const [queuePage, setQueuePage] = useState(1);

  useEffect(() => {
    if (pendingPdfConfig) {
      setPdfStartPage(pendingPdfConfig.startPage);
      setPdfEndPage(pendingPdfConfig.endPage);
      setPdfTextFast(pendingPdfConfig.useTextFast);
    }
  }, [pendingPdfConfig]);

  useEffect(() => {
    setReviewPage(1);
  }, [reviewSearch, reviewFilter, phase]);

  useEffect(() => {
    setQueuePage(1);
  }, [queueFilter, phase]);

  useEffect(() => {
    if (phase === "completed" && stats.error > 0) {
      setQueueFilter("errors");
    } else if (phase === "importing") {
      setQueueFilter("all");
    }
  }, [phase, stats.error]);

  const ivaMultiplier = getIvaMultiplier(ivaAdjustmentMode);
  const existingWineByIdMap = useMemo(() => {
    const map = new Map<string, WineItem>();
    for (const w of existingWines) {
      map.set(w.id, w);
    }
    return map;
  }, [existingWines]);
  const isFocusPhase =
    phase === "configure_pdf" ||
    phase === "extracting" ||
    phase === "review" ||
    phase === "importing";

  const handleSelectedFile = (file: File | undefined | null) => {
    if (!file) return;
    onStartFile(file, {
      searchMissingImages,
      enrichMissingPrices,
      useLocalGlobalMatch,
      importWithPrices,
    });
  };

  const handleDownloadTemplate = async () => {
    setDownloadingTemplate(true);
    setTemplateHint(null);
    try {
      await onDownloadTemplate();
      setTemplateHint(
        "Plantilla descargada. Completá tus artículos en la hoja 'Artículos' y subila aquí."
      );
    } catch {
      setTemplateHint("No se pudo generar la plantilla Excel. Intentá nuevamente.");
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const quotaExhausted = Boolean(
    aiQuota && !aiQuota.isSuperAdmin && aiQuota.remaining <= 0
  );
  const quotaPct =
    aiQuota && aiQuota.limit > 0
      ? Math.min(100, Math.round((aiQuota.usedScans / aiQuota.limit) * 100))
      : 0;
  const quotaNearLimit = Boolean(
    aiQuota && !aiQuota.isSuperAdmin && !quotaExhausted && quotaPct >= 85
  );

  const selectedNewCount = useMemo(
    () =>
      items.filter(
        (item) =>
          item.selected &&
          !item.isDuplicateInBatch &&
          !(item.isDuplicateInInventory && duplicateMode === "update_existing")
      ).length,
    [duplicateMode, items]
  );

  const exceedsProductLimit =
    maxNewProductsAllowed !== undefined && selectedNewCount > maxNewProductsAllowed;

  const trimSelectionToQuota = () => {
    if (maxNewProductsAllowed === undefined) return;
    let remainingSlots = Math.max(0, maxNewProductsAllowed);
    for (const item of items) {
      if (!item.selected) continue;
      const isNewCreation =
        !item.isDuplicateInBatch &&
        !(item.isDuplicateInInventory && duplicateMode === "update_existing");
      if (isNewCreation) {
        if (remainingSlots > 0) {
          remainingSlots -= 1;
        } else {
          onToggleSelect(item.id);
        }
      }
    }
  };

  const filteredReviewItems = useMemo(() => {
    const q = reviewSearch.trim().toLowerCase();
    return items.filter((item) => {
      const ext = item.extracted;
      if (reviewFilter === "new" && item.isDuplicateInInventory) return false;
      if (reviewFilter === "duplicates" && !item.isDuplicateInInventory) return false;
      if (reviewFilter === "discarded" && item.diffStatus !== "descartado") return false;
      if (
        reviewFilter === "no_price" &&
        (ext.precio !== null || (ext.costo ?? null) !== null)
      ) {
        return false;
      }
      if (reviewFilter === "no_stock" && !ext.outOfStock && ext.cantidad > 0) {
        return false;
      }
      if (!q) return true;
      const haystack = `${ext.nombre} ${ext.bodega} ${ext.tipo} ${ext.varietal} ${
        ext.codigoBarra ?? ""
      } ${ext.codigoProveedor ?? ""}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [items, reviewFilter, reviewSearch]);

  const totalReviewPages = Math.max(
    1,
    Math.ceil(filteredReviewItems.length / PAGE_SIZE)
  );
  const clampedReviewPage = Math.min(totalReviewPages, Math.max(1, reviewPage));
  const pagedReviewItems = useMemo(() => {
    const start = (clampedReviewPage - 1) * PAGE_SIZE;
    return filteredReviewItems.slice(start, start + PAGE_SIZE);
  }, [clampedReviewPage, filteredReviewItems]);

  const progressTotal = Math.max(
    1,
    bulkProgress?.total ?? (stats.selected || stats.total)
  );
  const progressDone = bulkProgress
    ? bulkProgress.completed
    : stats.done + stats.error;
  const isConfirmingCloudFirstBatch =
    phase === "importing" &&
    progressDone === 0 &&
    (bulkProgress?.stage === "committing" || bulkProgress?.stage === "preparing");
  const progressPct =
    phase === "completed"
      ? 100
      : Math.min(100, Math.round((progressDone / progressTotal) * 100));

  const safeStartPage = pendingPdfConfig
    ? Math.max(1, Math.min(pendingPdfConfig.totalPages, pdfStartPage || 1))
    : 1;
  const safeEndPage = pendingPdfConfig
    ? Math.max(
        safeStartPage,
        Math.min(pendingPdfConfig.totalPages, pdfEndPage || safeStartPage)
      )
    : 15;

  const filteredQueueItems = useMemo(() => {
    if (queueFilter === "errors") {
      return items.filter((it) => it.status === "error");
    }
    if (queueFilter === "pending") {
      return items.filter(
        (it) =>
          it.status === "pending" ||
          it.status === "importing" ||
          it.status === "searching_image"
      );
    }
    if (queueFilter === "done") {
      return items.filter((it) => it.status === "done");
    }
    return items;
  }, [items, queueFilter]);

  const totalQueuePages = Math.max(
    1,
    Math.ceil(filteredQueueItems.length / QUEUE_PAGE_SIZE)
  );
  const clampedQueuePage = Math.min(totalQueuePages, Math.max(1, queuePage));
  const pagedQueueItems = useMemo(() => {
    const start = (clampedQueuePage - 1) * QUEUE_PAGE_SIZE;
    return filteredQueueItems.slice(start, start + QUEUE_PAGE_SIZE);
  }, [clampedQueuePage, filteredQueueItems]);

  const focusStageLabel =
    phase === "configure_pdf"
      ? "Configurar páginas del PDF"
      : phase === "extracting"
        ? "Leyendo archivo"
        : phase === "review"
          ? "Vista previa y confirmación"
          : "Guardando en la nube";

  return (
    <div className="flex flex-col gap-5">
      {/* Header: slim focus strip during active phases, full card otherwise */}
      {isFocusPhase ? (
        <div className="bg-white border border-[#E6DFD5] rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[#7A1C2E] truncate">
              {focusStageLabel}
            </p>
            <p className="text-sm font-semibold text-[#171412] truncate">
              {fileName || "Importación activa"}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {phase === "review" || phase === "configure_pdf" ? (
              <button
                type="button"
                onClick={onReset}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
              >
                Cambiar archivo
              </button>
            ) : (
              <button
                type="button"
                onClick={onGoToInventory}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#6E655F] hover:text-[#171412] whitespace-nowrap"
              >
                Ir a Inventario
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h2
                className="text-xl sm:text-2xl font-semibold text-[#171412] tracking-tight"
                style={{ fontFamily: "'Fraunces', Georgia, serif" }}
              >
                Importar artículos de otra App
              </h2>
              <p className="text-xs sm:text-sm text-[#6E655F] mt-1 leading-relaxed">
                Traé catálogos de 1.000+ artículos desde Excel, CSV, PDF o sistemas de gestión (Tango, Maxirest, Dragonfish, Tiendanube) con vista previa y guardado masivo directo.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleDownloadTemplate()}
                disabled={downloadingTemplate}
                className="min-h-[44px] px-4 rounded-xl border border-[#D6CDC1] bg-[#FAF8F5] text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Download className="w-4 h-4 text-[#7A1C2E]" />
                <span>
                  {downloadingTemplate
                    ? "Generando..."
                    : "Descargar plantilla Excel"}
                </span>
              </button>
            </div>
          </div>

          {aiQuota && !aiQuota.isSuperAdmin && (
            <div
              className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                quotaExhausted
                  ? "bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]"
                  : quotaNearLimit
                    ? "bg-[#FFFBEB] border-[#FCD34D] text-[#92400E]"
                    : "bg-[#FAF8F5] border-[#E6DFD5] text-[#171412]"
              }`}
            >
              <Sparkles className="w-4 h-4 shrink-0 mt-0.5 text-[#7A1C2E]" />
              <div className="flex-1 min-w-0 leading-relaxed tabular-nums">
                <span className="font-semibold">
                  Cupo mensual de IA: {aiQuota.usedScans} / {aiQuota.limit} (disponibles:{" "}
                  {aiQuota.remaining}).
                </span>{" "}
                <span className="text-[#6E655F]">
                  Excel (.xlsx/.xls/.csv), PDFs e imágenes (OCR Tesseract local) se analizan en el navegador con 0 consumo de cuota. Solo pagás IA si pedís resolver filas sin clasificar.
                </span>
              </div>
            </div>
          )}

          {pausedCheckpoint && (phase === "idle" || phase === "completed") && (
            <div className="bg-[#FFFBEB] border border-[#FCD34D] text-[#92400E] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="min-w-0 leading-relaxed">
                  <p className="font-semibold">
                    {pausedCheckpoint.queueMode === "paused_quota"
                      ? `Importación pausada por límite de cuota (${pausedCheckpoint.createdIds.length + pausedCheckpoint.updatedIds.length} de ${pausedCheckpoint.entries.length} artículos guardados · ${pausedCheckpoint.archivo})`
                      : `Carga pendiente detectada en este dispositivo (${pausedCheckpoint.archivo})`}
                  </p>
                  <p className="opacity-90 mt-0.5">
                    Quedan{" "}
                    {Math.max(
                      0,
                      pausedCheckpoint.entries.length -
                        (pausedCheckpoint.createdIds.length +
                          pausedCheckpoint.updatedIds.length +
                          (pausedCheckpoint.committedWineIds?.length ?? 0))
                    )}{" "}
                    artículo(s) pendientes. Reanudá sin duplicar registros.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onResumePausedImport && (
                  <button
                    type="button"
                    onClick={onResumePausedImport}
                    className="min-h-[44px] px-3.5 rounded-lg bg-[#92400E] text-white text-xs font-semibold hover:bg-[#78350F] whitespace-nowrap"
                  >
                    Reanudar importación
                  </button>
                )}
                {onDismissPausedCheckpoint && (
                  <button
                    type="button"
                    onClick={onDismissPausedCheckpoint}
                    className="min-h-[44px] px-3 rounded-lg border border-[#D6CDC1] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8]"
                  >
                    Descartar
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf,image/*,.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
        onChange={(e) => {
          handleSelectedFile(e.target.files?.[0]);
          if (fileInputRef.current) fileInputRef.current.value = "";
        }}
        className="hidden"
      />

      {/* IDLE / ERROR STATE: Two-card workspace */}
      {(phase === "idle" || phase === "error") && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Card 1: Excel Multi-Rubro Template */}
          <div className="lg:col-span-5 bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#171412]">
                  Plantilla Excel Multi-Rubro
                </h3>
                <p className="text-xs text-[#6E655F] mt-0.5 leading-relaxed">
                  Diseñada para vinotecas, cervecerías, almacenes y distribuidoras con todos los rubros y formatos listos.
                </p>
              </div>
            </div>

            <div className="border-t border-[#F2EEE8] pt-3 flex flex-col gap-2 text-xs text-[#171412]">
              <p className="flex items-start gap-2">
                <Check className="w-3.5 h-3.5 text-[#1E6B43] shrink-0 mt-0.5" />
                <span>
                  <span className="font-semibold">Hoja Artículos:</span> 17 columnas con EAN en formato texto, costos por unidad/caja, precio minorista y mayorista, stock y selector desplegable de rubros.
                </span>
              </p>
              <p className="flex items-start gap-2">
                <Check className="w-3.5 h-3.5 text-[#1E6B43] shrink-0 mt-0.5" />
                <span>
                  <span className="font-semibold">Hoja Ejemplos Multi-Rubro:</span> 8 filas reales de Tinto, Espumante, Cerveza pack x24, Gin, Gaseosa, Conservas, Quesos y Combos.
                </span>
              </p>
              <p className="flex items-start gap-2">
                <Check className="w-3.5 h-3.5 text-[#1E6B43] shrink-0 mt-0.5" />
                <span>
                  <span className="font-semibold">Hoja Guía y Columnas:</span> equivalencias automáticas si exportás directo desde Maxirest, Tango, Dragonfish o Tiendanube.
                </span>
              </p>
            </div>

            <button
              type="button"
              onClick={() => void handleDownloadTemplate()}
              disabled={downloadingTemplate}
              className="min-h-[44px] w-full px-4 rounded-xl bg-[#171412] text-white text-xs font-semibold hover:bg-[#2E2926] transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>
                {downloadingTemplate
                  ? "Generando archivo .xlsx..."
                  : "Descargar plantilla .xlsx (3 hojas)"}
              </span>
            </button>

            {templateHint && (
              <p className="text-xs text-[#1E6B43] font-medium leading-relaxed">
                {templateHint}
              </p>
            )}
          </div>

          {/* Card 2: Upload & Fast Bulk Options */}
          <div className="lg:col-span-7 bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleSelectedFile(e.dataTransfer.files?.[0]);
              }}
              className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center flex flex-col items-center gap-3 transition-colors ${
                isDragging
                  ? "border-[#7A1C2E] bg-[#7A1C2E]/5"
                  : "border-[#D6CDC1] bg-[#FAF8F5]"
              }`}
            >
              <div className="flex items-center gap-3 text-[#7A1C2E]">
                <FileSpreadsheet className="w-7 h-7" />
                <FileText className="w-7 h-7" />
                <ImageIcon className="w-7 h-7" />
              </div>
              <div className="flex flex-col gap-1 max-w-md">
                <p className="text-sm font-semibold text-[#171412]">
                  Arrastrá tu archivo acá o seleccionalo desde tu equipo
                </p>
                <p className="text-xs text-[#6E655F] leading-relaxed">
                  Acepta Excel (.xlsx, .xls, .csv) hasta 5.000 artículos, catálogos PDF completos y fotos o capturas de lista (hasta 25 MB).
                </p>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-1 min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-sm font-medium hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Upload className="w-4 h-4" />
                <span>Seleccionar Excel, CSV, PDF o Imagen</span>
              </button>
            </div>

            {/* Fast Direct Bulk Mode Info + Optional Enrichment */}
            <div className="border-t border-[#F2EEE8] pt-3.5 flex flex-col gap-2.5">
              <div className="flex items-start gap-2.5 text-xs text-[#171412]">
                <Zap className="w-4 h-4 text-[#1E6B43] shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                  <span className="font-semibold">
                    Guardado masivo directo rápido activado:
                  </span>{" "}
                  <span className="text-[#6E655F]">
                    guarda por lotes directos en la base sin esperas web por cada artículo (ideal para 1.000+ filas).
                  </span>
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-[#171412] cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={useLocalGlobalMatch}
                  onChange={(e) => onChangeUseLocalGlobalMatch(e.target.checked)}
                  className="w-4 h-4 accent-[#7A1C2E] mt-0.5 shrink-0"
                />
                <span className="leading-relaxed">
                  <span className="font-medium">
                    Completar metadatos y fotos desde Base Global local (opcional)
                  </span>
                  <span className="block text-xs text-[#6E655F]">
                    Útil en listas medianas (hasta ~250 artículos) para autocompletar bodega, varietal o imagen si existe en el catálogo global.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-[#171412] cursor-pointer">
                <input
                  type="checkbox"
                  checked={searchMissingImages}
                  onChange={(e) => onChangeSearchMissingImages(e.target.checked)}
                  className="w-4 h-4 accent-[#7A1C2E] mt-0.5 shrink-0"
                />
                <span className="leading-relaxed">
                  <span className="font-medium">
                    Buscar fotos en la web si faltan (lento en listas grandes)
                  </span>
                  <span className="block text-xs text-[#6E655F]">
                    Desactivado por defecto para que las cargas masivas terminen en segundos.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-[#171412] cursor-pointer">
                <input
                  type="checkbox"
                  checked={enrichMissingPrices}
                  onChange={(e) => onChangeEnrichMissingPrices(e.target.checked)}
                  className="w-4 h-4 accent-[#7A1C2E] mt-0.5 shrink-0"
                />
                <span className="leading-relaxed">
                  <span className="font-medium">
                    Consultar precios web si faltan en el archivo
                  </span>
                </span>
              </label>
            </div>

            {phase === "error" && errorMessage && (
              <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs leading-relaxed">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
                {canRetry && (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="min-h-[36px] px-3 rounded-lg bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] inline-flex items-center gap-1.5 shrink-0 self-end sm:self-center whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Reintentar lectura</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* CONFIGURE PDF RANGE */}
      {phase === "configure_pdf" && pendingPdfConfig && (
        <div className="bg-white border border-[#E6DFD5] rounded-2xl p-6 flex flex-col gap-5 max-w-2xl">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[#171412] truncate">
                {pendingPdfConfig.file.name}
              </p>
              <p className="text-xs text-[#6E655F] mt-1 leading-relaxed">
                Se detectaron{" "}
                <span className="font-semibold text-[#171412] tabular-nums">
                  {pendingPdfConfig.totalPages} páginas
                </span>
                .{" "}
                {pendingPdfConfig.looksTextOnly
                  ? "Es un PDF digital con texto seleccionable: podés procesar todas las páginas en modo lectura rápida local (0 gasto de IA en tablas estándar)."
                  : "Es un PDF escaneado o visual: podés analizar el rango que necesites y luego sumar más páginas si lo preferís."}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-[#171412]">
              <span>Desde página</span>
              <input
                type="number"
                min={1}
                max={pendingPdfConfig.totalPages}
                value={pdfStartPage}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setPdfStartPage(
                    Number.isFinite(val)
                      ? Math.max(1, Math.min(pendingPdfConfig.totalPages, Math.round(val)))
                      : 1
                  );
                }}
                className="h-10 px-3 rounded-xl border border-[#D6CDC1] bg-[#FAF8F5] text-sm font-mono font-semibold text-[#171412] tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-[#171412]">
              <span>Hasta página</span>
              <input
                type="number"
                min={1}
                max={pendingPdfConfig.totalPages}
                value={pdfEndPage}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setPdfEndPage(
                    Number.isFinite(val)
                      ? Math.max(1, Math.min(pendingPdfConfig.totalPages, Math.round(val)))
                      : pendingPdfConfig.totalPages
                  );
                }}
                className="h-10 px-3 rounded-xl border border-[#D6CDC1] bg-[#FAF8F5] text-sm font-mono font-semibold text-[#171412] tabular-nums"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-[#6E655F]">Rangos rápidos:</span>
            <button
              type="button"
              onClick={() => {
                setPdfStartPage(1);
                setPdfEndPage(pendingPdfConfig.totalPages);
              }}
              className="min-h-[36px] px-3 rounded-lg border border-[#7A1C2E] bg-[#7A1C2E]/5 text-xs font-semibold text-[#7A1C2E] hover:bg-[#7A1C2E]/10 tabular-nums"
            >
              Procesar todo (1–{pendingPdfConfig.totalPages})
            </button>
            <button
              type="button"
              onClick={() => {
                setPdfStartPage(1);
                setPdfEndPage(Math.min(15, pendingPdfConfig.totalPages));
              }}
              className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] tabular-nums"
            >
              Págs 1–{Math.min(15, pendingPdfConfig.totalPages)}
            </button>
            {pendingPdfConfig.totalPages > 15 && (
              <button
                type="button"
                onClick={() => {
                  setPdfStartPage(1);
                  setPdfEndPage(Math.min(40, pendingPdfConfig.totalPages));
                }}
                className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] tabular-nums"
              >
                Págs 1–{Math.min(40, pendingPdfConfig.totalPages)}
              </button>
            )}
          </div>

          <label className="flex items-start gap-2.5 text-xs text-[#171412] cursor-pointer bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl p-3.5">
            <input
              type="checkbox"
              checked={pdfTextFast}
              onChange={(e) => setPdfTextFast(e.target.checked)}
              className="w-4 h-4 accent-[#7A1C2E] mt-0.5 shrink-0"
            />
            <span className="leading-relaxed">
              <span className="font-semibold block">
                Lectura tabular rápida de texto (recomendado para 1.000+ artículos)
              </span>
              <span className="text-xs text-[#6E655F]">
                Extrae filas por coordenadas de texto sin renderizar imágenes ni gastar cupo por página. Desmarcalo solo si el PDF es una foto escaneada o querés recortar imágenes del catálogo.
              </span>
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F2EEE8]">
            <button
              type="button"
              onClick={onReset}
              className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
            >
              Elegir otro archivo
            </button>
            <button
              type="button"
              onClick={() => onConfirmPdfRange(safeStartPage, safeEndPage, pdfTextFast)}
              className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] whitespace-nowrap"
            >
              Analizar páginas {safeStartPage}–{safeEndPage}
            </button>
          </div>
        </div>
      )}

      {/* EXTRACTING */}
      {phase === "extracting" && (
        <div className="bg-white border border-[#E6DFD5] rounded-2xl p-10 flex flex-col items-center text-center gap-3">
          <RefreshCw className="w-8 h-8 animate-spin text-[#7A1C2E]" />
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-[#171412]">
              Analizando {fileName || "archivo"}...
            </p>
            <p className="text-xs text-[#6E655F] tabular-nums">
              {extractProgress || "Extrayendo artículos, códigos, costos y precios..."}
            </p>
          </div>
          <button
            type="button"
            onClick={onReset}
            className="mt-2 min-h-[38px] px-4 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#6E655F] hover:text-[#171412]"
          >
            Cancelar lectura
          </button>
        </div>
      )}

      {/* REVIEW */}
      {phase === "review" && items.length > 0 && (
        <div className="flex flex-col gap-4">
          {partialWarning && (
            <div className="bg-[#FFFBEB] border border-[#FCD34D] text-[#92400E] rounded-xl px-4 py-3 flex items-start gap-2.5 text-xs leading-relaxed">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{partialWarning}</span>
            </div>
          )}

          {lastPdfSession &&
            lastPdfSession.lastProcessedPage < lastPdfSession.totalPages && (
              <div className="bg-white border border-[#D6CDC1] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-[#171412]">
                  <span className="font-semibold tabular-nums">
                    Leído hasta página {lastPdfSession.lastProcessedPage} de{" "}
                    {lastPdfSession.totalPages}.
                  </span>{" "}
                  <span className="text-[#6E655F]">
                    Podés sumar las siguientes páginas a esta misma lista antes de guardar.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onProcessNextPdfBatch}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#171412] text-white text-xs font-semibold hover:bg-[#2E2926] whitespace-nowrap tabular-nums"
                >
                  Analizar págs. {lastPdfSession.lastProcessedPage + 1}–
                  {Math.min(
                    lastPdfSession.totalPages,
                    lastPdfSession.lastProcessedPage +
                      (lastPdfSession.useTextFast ? 40 : 15)
                  )}
                </button>
              </div>
            )}

          {diagnostics.mappingFailed && (
            <div
              role="alert"
              className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-2xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">
                    Mapeo marcado como fallido (calidad {diagnostics.qualityScore ?? 0}% &lt; 80%)
                  </p>
                  <p className="mt-0.5 opacity-90">
                    Podés corregir nombre, marca, rubro, EAN/SKU o precios en la tabla, o pedir ayuda a IA en lotes de hasta 40 filas.
                  </p>
                </div>
              </div>
              {onRunAiFallback && (
                <button
                  type="button"
                  disabled={aiFallbackRunning || quotaExhausted}
                  onClick={onRunAiFallback}
                  className="min-h-[36px] px-3.5 rounded-xl bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] disabled:opacity-45 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {aiFallbackRunning
                      ? "Clasificando con IA..."
                      : "Resolver pendientes con IA (lotes de 40)"}
                  </span>
                </button>
              )}
            </div>
          )}

          {!diagnostics.mappingFailed &&
            (stats.unresolvedAiCount ?? 0) > 0 &&
            onRunAiFallback && (
              <div className="bg-white border border-[#D6CDC1] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="text-[#171412]">
                  <span className="font-semibold">
                    {stats.unresolvedAiCount} artículo(s) sin marca o con rubro &quot;Otro&quot;.
                  </span>{" "}
                  <span className="text-[#6E655F]">
                    Clasificá solo esas filas con IA en lotes de 40 y guardá el mapeo aprendido para futuras cargas.
                  </span>
                </div>
                <button
                  type="button"
                  disabled={aiFallbackRunning || quotaExhausted}
                  onClick={onRunAiFallback}
                  className="min-h-[36px] px-3.5 rounded-xl bg-[#171412] text-white text-xs font-semibold hover:bg-[#2E2926] disabled:opacity-45 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {aiFallbackRunning
                      ? "Clasificando..."
                      : `Resolver ${stats.unresolvedAiCount} con IA (lotes de 40)`}
                  </span>
                </button>
              </div>
            )}

          {/* Diagnostics KPI Strip */}
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col gap-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-3.5 py-2.5">
                <p className="text-xs font-medium text-[#1E6B43]">Nuevos a crear</p>
                <p className="text-lg font-mono font-semibold text-[#1E6B43] tabular-nums">
                  {stats.newDiffCount ?? Math.max(0, stats.total - stats.duplicates)}
                </p>
              </div>
              <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-3.5 py-2.5">
                <p className="text-xs font-medium text-[#92400E]">Actualizar (precio/stock)</p>
                <p className="text-lg font-mono font-semibold text-[#92400E] tabular-nums">
                  {stats.modifiedDiffCount ?? 0}
                </p>
              </div>
              <div className="bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl px-3.5 py-2.5">
                <p className="text-xs font-medium text-[#6E655F]">
                  Sin cambios (omitidos)
                </p>
                <p className="text-lg font-mono font-semibold text-[#6E655F] tabular-nums">
                  {stats.unchangedDiffCount ?? 0}
                </p>
              </div>
              <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3.5 py-2.5">
                <p className="text-xs font-medium text-[#991B1B]">
                  Descartados
                </p>
                <p className="text-lg font-mono font-semibold text-[#991B1B] tabular-nums">
                  {stats.discardedDiffCount ?? 0}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E655F] tabular-nums border-t border-[#F2EEE8] pt-2.5">
              <span>
                Archivo: <strong className="text-[#171412]">{fileName}</strong>
                {diagnostics.qualityScore !== undefined &&
                  ` · Calidad de mapeo: ${diagnostics.qualityScore}%`}
                {diagnostics.totalPages > 0 &&
                  ` · ${diagnostics.pagesProcessed}/${diagnostics.totalPages} págs.`}
                {diagnostics.localParsedPages > 0 &&
                  ` · ${diagnostics.localParsedPages} lectura local`}
                {diagnostics.aiCallsCount > 0 &&
                  ` · ${diagnostics.aiCallsCount} lectura(s) IA`}
                {diagnostics.duplicateInBatchCount > 0 &&
                  ` · ${diagnostics.duplicateInBatchCount} repetidos en archivo`}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {stats.duplicates > 0 && (
                  <button
                    type="button"
                    onClick={onSelectNonDuplicates}
                    className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8]"
                  >
                    Solo nuevos ({Math.max(0, stats.total - stats.duplicates)})
                  </button>
                )}
                <button
                  type="button"
                  onClick={onSelectAll}
                  className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#FAF8F5]"
                >
                  Todos
                </button>
                <button
                  type="button"
                  onClick={onDeselectAll}
                  className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs font-medium text-[#6E655F] hover:text-[#171412]"
                >
                  Ninguno
                </button>
              </div>
            </div>

            {/* Pricing, IVA & Duplicate Rules */}
            <div className="flex flex-col gap-2.5 border-t border-[#F2EEE8] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="inline-flex rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-1">
                  <button
                    type="button"
                    onClick={() => onChangeImportWithPrices(true)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                      importWithPrices
                        ? "bg-[#7A1C2E] text-white"
                        : "text-[#6E655F] hover:text-[#171412]"
                    }`}
                  >
                    Importar con precios
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeImportWithPrices(false)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                      !importWithPrices
                        ? "bg-[#171412] text-white"
                        : "text-[#6E655F] hover:text-[#171412]"
                    }`}
                  >
                    Solo datos (sin precios)
                  </button>
                </div>

                {importWithPrices && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-[#6E655F]">Precios:</span>
                    <button
                      type="button"
                      onClick={() => onChangePriceImportMode("as_extracted")}
                      className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold border transition-colors ${
                        priceImportMode === "as_extracted"
                          ? "bg-[#171412] text-white border-[#171412]"
                          : "bg-white text-[#171412] border-[#D6CDC1] hover:bg-[#FAF8F5]"
                      }`}
                    >
                      Como Costo / Lista
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangePriceImportMode("cost_plus_margin")}
                      className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold border transition-colors ${
                        priceImportMode === "cost_plus_margin"
                          ? "bg-[#7A1C2E] text-white border-[#7A1C2E]"
                          : "bg-white text-[#171412] border-[#D6CDC1] hover:bg-[#FAF8F5]"
                      }`}
                    >
                      Costo + Margen %
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangePriceImportMode("as_retail")}
                      className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold border transition-colors ${
                        priceImportMode === "as_retail"
                          ? "bg-[#1E6B43] text-white border-[#1E6B43]"
                          : "bg-white text-[#171412] border-[#D6CDC1] hover:bg-[#FAF8F5]"
                      }`}
                    >
                      Como Precio de Venta
                    </button>
                    {priceImportMode === "cost_plus_margin" && (
                      <div className="inline-flex items-center gap-1">
                        <input
                          type="number"
                          min={0}
                          max={500}
                          step={5}
                          value={retailMarginPct}
                          onChange={(e) => {
                            const parsed = Number(e.target.value);
                            onChangeRetailMarginPct(
                              Number.isFinite(parsed) && parsed >= 0
                                ? Math.min(500, parsed)
                                : 0
                            );
                          }}
                          aria-label="Margen minorista porcentual"
                          className="w-16 h-9 px-2 rounded-lg border border-[#D6CDC1] bg-white text-xs font-mono font-semibold text-center text-[#171412] tabular-nums"
                        />
                        <span className="text-xs font-mono text-[#6E655F]">%</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {importWithPrices && onChangeIvaAdjustmentMode && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-xs font-medium text-[#6E655F] mr-1">
                    IVA en la lista:
                  </span>
                  {(
                    [
                      ["included", "IVA incluido"],
                      ["add_21", "+ IVA 21%"],
                      ["add_10_5", "+ IVA 10,5%"],
                    ] as Array<[ListImportIvaMode, string]>
                  ).map(([modeKey, label]) => (
                    <button
                      key={modeKey}
                      type="button"
                      onClick={() => onChangeIvaAdjustmentMode(modeKey)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
                        ivaAdjustmentMode === modeKey
                          ? "bg-[#171412] text-white border-[#171412]"
                          : "bg-[#FAF8F5] text-[#171412] border-[#D6CDC1] hover:bg-[#F2EEE8]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {stats.duplicates > 0 && (
                <div className="bg-[#FFFBEB] border border-[#FCD34D] text-[#92400E] rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      <strong className="tabular-nums">{stats.duplicates}</strong> artículos coinciden con tu inventario actual y vienen desmarcados.
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {stats.selectedDuplicates === 0 ? (
                      <button
                        type="button"
                        onClick={onSelectDuplicatesForUpdate}
                        className="min-h-[36px] px-3 rounded-lg bg-white border border-current/25 text-xs font-semibold hover:bg-white/80"
                      >
                        Actualizar existentes ({stats.duplicates})
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onChangeDuplicateMode("update_existing")}
                          className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border ${
                            duplicateMode === "update_existing"
                              ? "bg-[#171412] text-white border-[#171412]"
                              : "bg-white text-[#171412] border-[#D6CDC1]"
                          }`}
                        >
                          Actualizar sin duplicar
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangeDuplicateMode("create_new")}
                          className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border ${
                            duplicateMode === "create_new"
                              ? "bg-[#B91C1C] text-white border-[#B91C1C]"
                              : "bg-white text-[#171412] border-[#D6CDC1]"
                          }`}
                        >
                          Crear copia nueva
                        </button>
                      </>
                    )}
                    {stats.selectedDuplicates > 0 &&
                      duplicateMode === "update_existing" &&
                      stats.croppedPhotos > 0 && (
                        <label className="flex items-center gap-1.5 text-xs cursor-pointer ml-1">
                          <input
                            type="checkbox"
                            checked={replaceExistingImages}
                            onChange={(e) =>
                              onChangeReplaceExistingImages(e.target.checked)
                            }
                            className="w-4 h-4 accent-[#7A1C2E]"
                          />
                          <span>Reemplazar fotos</span>
                        </label>
                      )}
                  </div>
                </div>
              )}

              {exceedsProductLimit && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">
                        Límite del plan ({maxNewProductsAllowed} nuevos disponibles):
                      </span>{" "}
                      seleccionaste {selectedNewCount} nuevos. Podés recortar al cupo disponible o actualizar solo existentes.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={trimSelectionToQuota}
                    className="min-h-[36px] px-3 rounded-lg bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] whitespace-nowrap"
                  >
                    Ajustar a {maxNewProductsAllowed} nuevos
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Search & Filter Bar + Paginated Editable Review Table */}
          <div className="bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden flex flex-col">
            <div className="p-3.5 border-b border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2.5 bg-[#FAF8F5]">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={reviewSearch}
                  onChange={(e) => setReviewSearch(e.target.value)}
                  placeholder="Buscar por nombre, marca, rubro, EAN o código..."
                  className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#D6CDC1] bg-white text-xs text-[#171412] placeholder:text-[#6E655F]"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    ["all", `Todos (${items.length})`],
                    ["new", `Nuevos (${Math.max(0, stats.total - stats.duplicates)})`],
                    ["duplicates", `Duplicados (${stats.duplicates})`],
                    ["discarded", `Descartados (${stats.discardedDiffCount ?? 0})`],
                    ["no_price", "Sin precio"],
                    ["no_stock", "Sin stock"],
                  ] as Array<[ReviewFilterMode, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setReviewFilter(key)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
                      reviewFilter === key
                        ? "bg-[#7A1C2E] text-white border-[#7A1C2E]"
                        : "bg-white text-[#564243] border-[#E6DFD5] hover:bg-[#F2EEE8]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#6E655F]">
                    <th className="py-2.5 pl-3.5 pr-2 w-9">#</th>
                    <th className="py-2.5 px-2 min-w-[220px]">Artículo</th>
                    <th className="py-2.5 px-2 w-36">Rubro</th>
                    <th className="py-2.5 px-2 w-24 text-right">Stock</th>
                    <th className="py-2.5 px-2 w-32 text-right">Costo</th>
                    <th className="py-2.5 pl-2 pr-3.5 w-36 text-right">Precio Venta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2EEE8] text-xs">
                  {pagedReviewItems.map((item, localIdx) => {
                    const ext = item.extracted;
                    const effective = computeEffectiveImportPrices(
                      ext,
                      importWithPrices,
                      priceImportMode,
                      retailMarginPct,
                      ivaMultiplier
                    );
                    const matchedExisting = item.duplicateWineId
                      ? existingWineByIdMap.get(item.duplicateWineId)
                      : undefined;
                    const thumb =
                      item.croppedImageDataUrl ||
                      item.globalImageDataUrl ||
                      item.globalImageUrl;
                    const globalNumber =
                      (clampedReviewPage - 1) * PAGE_SIZE + localIdx + 1;
                    const isDiscarded = item.diffStatus === "descartado";
                    const unifiedCode = ext.codigoBarra || ext.codigoProveedor || "";
                    const codeInfo = unifiedCode ? classifyEanOrSku(unifiedCode) : null;
                    const isBoxPresentation =
                      Boolean(ext.unidadesPorCaja && ext.unidadesPorCaja > 1) ||
                      effective.costoCaja != null;

                    return (
                      <tr
                        key={item.id}
                        className={`${
                          isDiscarded
                            ? "bg-[#FEF2F2]/40 opacity-75"
                            : item.selected
                              ? "bg-white hover:bg-[#FAF8F5]"
                              : "bg-[#FAF8F5]/75 opacity-75"
                        } transition-colors`}
                      >
                        <td className="py-2 pl-3.5 pr-2 align-middle">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            disabled={isDiscarded}
                            onChange={() => onToggleSelect(item.id)}
                            aria-label={`Seleccionar ${ext.nombre}`}
                            className="w-4 h-4 accent-[#7A1C2E] disabled:opacity-40"
                          />
                        </td>

                        <td className="py-2 px-2 align-middle">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div className="w-8 h-9 rounded-md border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden flex items-center justify-center shrink-0 mt-0.5">
                              {thumb ? (
                                <img
                                  src={thumb}
                                  alt={ext.nombre}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-contain"
                                />
                              ) : (
                                <Wine className="w-3.5 h-3.5 text-[#C8B9AA]" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1 flex flex-col gap-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-mono tabular-nums text-[#6E655F] text-xs shrink-0">
                                  #{globalNumber}
                                </span>
                                <input
                                  type="text"
                                  value={ext.nombre}
                                  onChange={(e) =>
                                    onUpdateExtractedItem(item.id, {
                                      nombre: e.target.value,
                                    })
                                  }
                                  aria-label={`Nombre de artículo ${globalNumber}`}
                                  className="flex-1 min-w-0 h-8 px-2 rounded-md border border-transparent hover:border-[#D6CDC1] focus:border-[#7A1C2E] focus:bg-white bg-transparent font-semibold text-xs text-[#171412]"
                                />
                                {item.diffStatus === "nuevo" && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#ECFDF5] text-[#1E6B43] text-xs font-semibold shrink-0">
                                    Nuevo
                                  </span>
                                )}
                                {item.diffStatus === "modificado" && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#FFFBEB] text-[#92400E] text-xs font-semibold shrink-0">
                                    Actualizar
                                  </span>
                                )}
                                {item.diffStatus === "sin_cambios" && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#F2EEE8] text-[#6E655F] text-xs font-semibold shrink-0">
                                    Sin cambios
                                  </span>
                                )}
                                {item.diffStatus === "descartado" && (
                                  <span
                                    title={item.discardReason}
                                    className="inline-flex items-center px-2 py-0.5 rounded bg-[#FEE2E2] text-[#991B1B] text-xs font-semibold shrink-0"
                                  >
                                    Descartado
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#6E655F]">
                                <input
                                  type="text"
                                  value={ext.bodega}
                                  placeholder="Marca..."
                                  onChange={(e) =>
                                    onUpdateExtractedItem(item.id, {
                                      bodega: e.target.value,
                                    })
                                  }
                                  aria-label={`Marca de ${ext.nombre}`}
                                  className="w-28 h-7 px-2 rounded border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                                />
                                <input
                                  type="text"
                                  value={unifiedCode}
                                  placeholder="EAN o SKU"
                                  onChange={(e) =>
                                    onUpdateExtractedItem(item.id, {
                                      codigoBarra: e.target.value,
                                      codigoProveedor: "",
                                    })
                                  }
                                  aria-label={`EAN o SKU de ${ext.nombre}`}
                                  className="w-32 h-7 px-2 rounded border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-[#171412]"
                                />
                                {codeInfo && (
                                  <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-[#F2EEE8] text-[#171412]">
                                    {codeInfo.kind === "ean" ? "EAN" : "SKU"}
                                  </span>
                                )}
                                {[
                                  ext.varietal,
                                  ext.volumen,
                                  ext.unidadesPorCaja ? `Caja x${ext.unidadesPorCaja}` : "",
                                  item.globalMatchId ? "Base Global" : "",
                                ]
                                  .filter(Boolean)
                                  .map((tag, i) => (
                                    <span key={i} className="truncate">
                                      · {tag}
                                    </span>
                                  ))}
                              </div>
                              {isBoxPresentation && importWithPrices && effective.costoCaja != null && (
                                <p className="text-xs font-mono tabular-nums text-[#564243]">
                                  Caja x{ext.unidadesPorCaja ?? 6}: {formatARS(effective.costoCaja)}
                                  {effective.costo != null ? ` · u. ${formatARS(effective.costo)}` : ""}
                                </p>
                              )}
                              {item.discardReason && (
                                <p className="text-xs font-semibold text-[#991B1B] truncate">
                                  Motivo descarte: {item.discardReason}
                                </p>
                              )}
                              {item.isDuplicateInInventory && (
                                <p className="text-xs font-semibold text-[#9A5B13] truncate">
                                  {item.isDuplicateInBatch
                                    ? "Repetido en este archivo"
                                    : matchedExisting
                                      ? `Existente: ${matchedExisting.nombre}${
                                          importWithPrices &&
                                          matchedExisting.precio != null &&
                                          effective.retailPrice != null &&
                                          matchedExisting.precio !== effective.retailPrice
                                            ? ` · PVP ${formatARS(matchedExisting.precio)} → ${formatARS(effective.retailPrice)}`
                                            : matchedExisting.costo != null &&
                                                effective.costo != null &&
                                                matchedExisting.costo !== effective.costo
                                              ? ` · Costo ${formatARS(matchedExisting.costo)} → ${formatARS(effective.costo)}`
                                              : ""
                                        } · Stock actual ${matchedExisting.cantidad}`
                                      : item.duplicateWineName
                                        ? `Ya existe: ${item.duplicateWineName}`
                                        : "Ya en inventario"}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-2 px-2 align-middle">
                          <select
                            value={ext.tipo}
                            onChange={(e) =>
                              onUpdateExtractedItem(item.id, {
                                tipo: e.target.value,
                              })
                            }
                            aria-label={`Rubro de ${ext.nombre}`}
                            className="w-full h-9 px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                          >
                            {!WINE_CATEGORIES.includes(
                              ext.tipo as (typeof WINE_CATEGORIES)[number]
                            ) && <option value={ext.tipo}>{ext.tipo}</option>}
                            {WINE_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="py-2 px-2 align-middle text-right">
                          <input
                            type="number"
                            min={0}
                            max={100000}
                            value={ext.outOfStock ? 0 : ext.cantidad}
                            onChange={(e) => {
                              const parsed = Math.max(
                                0,
                                Math.min(100000, Math.round(Number(e.target.value) || 0))
                              );
                              onUpdateExtractedItem(item.id, {
                                cantidad: parsed,
                                outOfStock: parsed === 0,
                              });
                            }}
                            aria-label={`Stock de ${ext.nombre}`}
                            className="w-20 h-9 px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono font-semibold text-right text-[#171412] tabular-nums"
                          />
                        </td>

                        <td className="py-2 px-2 align-middle text-right">
                          <input
                            type="number"
                            min={0}
                            value={ext.costo ?? ""}
                            placeholder="—"
                            onChange={(e) => {
                              const raw = e.target.value.trim();
                              const val = raw === "" ? null : Math.max(0, Number(raw));
                              onUpdateExtractedItem(item.id, {
                                costo: val !== null && Number.isFinite(val) ? val : null,
                              });
                            }}
                            disabled={!importWithPrices}
                            aria-label={`Costo de ${ext.nombre}`}
                            className="w-24 h-9 px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-right text-[#171412] tabular-nums disabled:opacity-45"
                          />
                          {importWithPrices && ivaMultiplier !== 1 && effective.costo != null && (
                            <p className="text-xs font-mono text-[#6E655F] tabular-nums mt-0.5">
                              c/IVA {formatARS(effective.costo)}
                            </p>
                          )}
                        </td>

                        <td className="py-2 pl-2 pr-3.5 align-middle text-right">
                          {priceImportMode === "cost_plus_margin" ? (
                            <span className="font-mono font-semibold text-[#7A1C2E] tabular-nums">
                              {importWithPrices && effective.retailPrice !== null
                                ? formatARS(effective.retailPrice)
                                : "—"}
                            </span>
                          ) : (
                            <>
                              <input
                                type="number"
                                min={0}
                                value={ext.precio ?? ""}
                                placeholder="—"
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  const val =
                                    raw === "" ? null : Math.max(0, Math.round(Number(raw)));
                                  onUpdateExtractedItem(item.id, {
                                    precio: val !== null && Number.isFinite(val) ? val : null,
                                  });
                                }}
                                disabled={!importWithPrices}
                                aria-label={`Precio de venta de ${ext.nombre}`}
                                className="w-26 h-9 px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono font-semibold text-right text-[#171412] tabular-nums disabled:opacity-45"
                              />
                              {importWithPrices && ivaMultiplier !== 1 && effective.retailPrice != null && (
                                <p className="text-xs font-mono text-[#6E655F] tabular-nums mt-0.5">
                                  c/IVA {formatARS(effective.retailPrice)}
                                </p>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}

                  {pagedReviewItems.length === 0 && (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-8 text-center text-xs text-[#6E655F]"
                      >
                        Ningún artículo coincide con el filtro actual.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination & Final Action Footer */}
            <div className="px-4 py-3 bg-[#FAF8F5] border-t border-[#E6DFD5] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-[#6E655F] tabular-nums">
                <span>
                  Mostrando{" "}
                  {filteredReviewItems.length === 0
                    ? 0
                    : (clampedReviewPage - 1) * PAGE_SIZE + 1}
                  –
                  {Math.min(
                    clampedReviewPage * PAGE_SIZE,
                    filteredReviewItems.length
                  )}{" "}
                  de {filteredReviewItems.length}
                </span>
                {totalReviewPages > 1 && (
                  <div className="inline-flex items-center gap-1 ml-2">
                    <button
                      type="button"
                      disabled={clampedReviewPage <= 1}
                      onClick={() => setReviewPage((p) => Math.max(1, p - 1))}
                      aria-label="Página anterior"
                      className="min-h-[36px] min-w-[36px] rounded-lg border border-[#E6DFD5] bg-white flex items-center justify-center text-[#171412] disabled:opacity-40"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="px-2 font-mono font-semibold text-[#171412]">
                      {clampedReviewPage} / {totalReviewPages}
                    </span>
                    <button
                      type="button"
                      disabled={clampedReviewPage >= totalReviewPages}
                      onClick={() =>
                        setReviewPage((p) => Math.min(totalReviewPages, p + 1))
                      }
                      aria-label="Página siguiente"
                      className="min-h-[36px] min-w-[36px] rounded-lg border border-[#E6DFD5] bg-white flex items-center justify-center text-[#171412] disabled:opacity-40"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onReset}
                  className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
                >
                  Cambiar archivo
                </button>
                <button
                  type="button"
                  disabled={stats.selected === 0 || exceedsProductLimit}
                  onClick={onConfirmSelected}
                  className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] disabled:opacity-45 whitespace-nowrap inline-flex items-center gap-2 tabular-nums"
                >
                  <Zap className="w-4 h-4" />
                  <span>
                    {stats.selectedDuplicates > 0 && duplicateMode === "update_existing"
                      ? stats.selected === stats.selectedDuplicates
                        ? `Actualizar existentes (${stats.selected})`
                        : `Guardar masivo (${stats.selected})`
                      : `Guardar masivo (${stats.selected} seleccionados)`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* IMPORTING / COMPLETED */}
      {(phase === "importing" || phase === "completed") && items.length > 0 && (
        <div className="flex flex-col gap-4">
          {autoResumingQueue && phase === "importing" && (
            <div className="bg-[#ECFDF5] border border-[#A7F3D0] text-[#1E6B43] rounded-xl px-4 py-3 text-xs font-medium">
              Cola guardada en este dispositivo: reanudando automáticamente los artículos pendientes sin duplicar registros.
            </div>
          )}

          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#171412] truncate">
                  {fileName || "Importación masiva"}
                </p>
                <p className="text-xs text-[#6E655F] tabular-nums mt-0.5">
                  {phase === "importing"
                    ? bulkProgress?.label ||
                      `Confirmando ${Math.min(progressTotal, progressDone)} de ${progressTotal} artículos en nube...`
                    : `Importación finalizada: ${stats.done} guardados correctamente${
                        stats.skipped > 0 ? ` · ${stats.skipped} omitidos` : ""
                      }${stats.error > 0 ? ` · ${stats.error} con error` : ""}`}
                </p>
              </div>
              <span className="text-xs sm:text-sm font-mono font-semibold tabular-nums text-[#7A1C2E] shrink-0">
                {isConfirmingCloudFirstBatch
                  ? `Confirmando en nube (${bulkProgress?.inFlightCount ?? progressTotal} en envío)`
                  : `${progressPct}% (${progressDone}/${progressTotal})`}
              </span>
            </div>

            <div className="w-full h-2.5 rounded-full bg-[#F2EEE8] overflow-hidden">
              <div
                className={`h-full bg-[#7A1C2E] transition-all duration-300 ${
                  isConfirmingCloudFirstBatch ? "animate-pulse" : ""
                }`}
                style={{
                  width: `${isConfirmingCloudFirstBatch ? 35 : progressPct}%`,
                }}
              />
            </div>

            {phase === "completed" && diagnostics.lastSaveReport && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[#F2EEE8]">
                <div className="bg-[#FAF8F5] rounded-xl px-3.5 py-2.5">
                  <p className="text-xs text-[#6E655F]">Nuevos creados</p>
                  <p className="text-base font-mono font-semibold text-[#1E6B43] tabular-nums">
                    {diagnostics.lastSaveReport.created}
                  </p>
                </div>
                <div className="bg-[#FAF8F5] rounded-xl px-3.5 py-2.5">
                  <p className="text-xs text-[#6E655F]">Existentes actualizados</p>
                  <p className="text-base font-mono font-semibold text-[#171412] tabular-nums">
                    {diagnostics.lastSaveReport.updated}
                  </p>
                </div>
                <div className="bg-[#FAF8F5] rounded-xl px-3.5 py-2.5">
                  <p className="text-xs text-[#6E655F]">Omitidos por cupo</p>
                  <p className="text-base font-mono font-semibold text-[#9A5B13] tabular-nums">
                    {diagnostics.lastSaveReport.skippedQuota}
                  </p>
                </div>
                <div className="bg-[#FAF8F5] rounded-xl px-3.5 py-2.5">
                  <p className="text-xs text-[#6E655F]">Fallidos</p>
                  <p className="text-base font-mono font-semibold text-[#B91C1C] tabular-nums">
                    {diagnostics.lastSaveReport.failed}
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F2EEE8]">
              {phase === "importing" ? (
                <>
                  <button
                    type="button"
                    onClick={onCancelImport}
                    className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] whitespace-nowrap"
                  >
                    Detener carga
                  </button>
                  <span className="text-xs text-[#6E655F]">
                    Cola protegida en este dispositivo: si minimizás o cerrás la app, se reanudará automáticamente.
                  </span>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={onReset}
                      className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
                    >
                      Importar otro archivo
                    </button>
                    {diagnostics.lastSaveReport &&
                      diagnostics.lastSaveReport.skippedReasons.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            onExportSkippedCsv(
                              diagnostics.lastSaveReport?.skippedReasons ?? [],
                              fileName
                            )
                          }
                          className="min-h-[44px] px-4 rounded-xl border border-[#D6CDC1] bg-[#FAF8F5] text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-2 whitespace-nowrap"
                        >
                          <Download className="w-4 h-4 text-[#7A1C2E]" />
                          <span>
                            Descargar omitidos/errores (
                            {diagnostics.lastSaveReport.skippedReasons.length} CSV)
                          </span>
                        </button>
                      )}
                  </div>
                  <button
                    type="button"
                    onClick={onGoToInventory}
                    className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-2 whitespace-nowrap tabular-nums"
                  >
                    <span>Ver en Inventario ({stats.done})</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Lightweight Paginated Queue (25 rows/page + status filter tabs) */}
          <div className="bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden">
            <div className="px-4 py-2.5 bg-[#FAF8F5] border-b border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ["errors", `Errores (${stats.error})`],
                    ["pending", `Pendientes (${stats.pending + stats.processing})`],
                    ["done", `Guardados (${stats.done})`],
                    ["all", `Todos (${items.length})`],
                  ] as Array<[QueueFilterMode, string]>
                ).map(([tabKey, tabLabel]) => (
                  <button
                    key={tabKey}
                    type="button"
                    onClick={() => setQueueFilter(tabKey)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border transition-colors tabular-nums ${
                      queueFilter === tabKey
                        ? "bg-[#7A1C2E] text-white border-[#7A1C2E]"
                        : "bg-white text-[#564243] border-[#E6DFD5] hover:bg-[#F2EEE8]"
                    }`}
                  >
                    {tabLabel}
                  </button>
                ))}
              </div>
              {totalQueuePages > 1 && (
                <div className="inline-flex items-center gap-1.5 text-xs tabular-nums">
                  <button
                    type="button"
                    disabled={clampedQueuePage <= 1}
                    onClick={() => setQueuePage((p) => Math.max(1, p - 1))}
                    aria-label="Página anterior de cola"
                    className="min-h-[36px] min-w-[36px] rounded-lg border border-[#E6DFD5] bg-white flex items-center justify-center text-[#171412] disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="px-1.5 font-mono font-semibold text-[#171412]">
                    {clampedQueuePage} / {totalQueuePages}
                  </span>
                  <button
                    type="button"
                    disabled={clampedQueuePage >= totalQueuePages}
                    onClick={() =>
                      setQueuePage((p) => Math.min(totalQueuePages, p + 1))
                    }
                    aria-label="Página siguiente de cola"
                    className="min-h-[36px] min-w-[36px] rounded-lg border border-[#E6DFD5] bg-white flex items-center justify-center text-[#171412] disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            <div className="divide-y divide-[#F2EEE8]">
              {pagedQueueItems.map((item, localIdx) => {
                const ext = item.extracted;
                const effective = computeEffectiveImportPrices(
                  ext,
                  importWithPrices,
                  priceImportMode,
                  retailMarginPct,
                  ivaMultiplier
                );
                const rowNumber =
                  (clampedQueuePage - 1) * QUEUE_PAGE_SIZE + localIdx + 1;
                return (
                  <div
                    key={item.id}
                    className={`px-4 py-2.5 flex items-center justify-between gap-3 ${
                      item.status === "skipped" ? "opacity-55" : ""
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#171412] truncate">
                        <span className="font-mono tabular-nums text-[#6E655F] mr-1.5">
                          #{rowNumber}
                        </span>
                        {ext.nombre}
                      </p>
                      <p
                        className={`text-xs truncate ${
                          item.status === "error"
                            ? "text-[#B91C1C]"
                            : item.status === "done"
                              ? "text-[#1E6B43]"
                              : "text-[#6E655F]"
                        }`}
                      >
                        {item.status === "pending"
                          ? item.statusDetail ||
                            "Pendiente de envío en nube (aún no guardado)"
                          : item.statusDetail || "Procesado"}
                      </p>
                    </div>
                    <div className="text-right shrink-0 text-xs font-mono tabular-nums">
                      <span className="font-semibold text-[#171412]">
                        {importWithPrices && effective.retailPrice !== null
                          ? formatARS(effective.retailPrice)
                          : "Sin $"}
                      </span>
                      <span className="text-[#6E655F] ml-2">x{ext.cantidad}</span>
                    </div>
                  </div>
                );
              })}
              {pagedQueueItems.length === 0 && (
                <div className="px-4 py-6 text-center text-xs text-[#6E655F]">
                  No hay artículos en esta vista.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
