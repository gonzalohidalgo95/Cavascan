import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  Sparkles,
  Upload,
  Wine,
  X,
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

type QueueFilterMode = "all" | "errors" | "pending" | "done";
const REVIEW_PAGE_SIZE = 25;
const QUEUE_PAGE_SIZE = 25;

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

interface ListImportModalProps {
  phase:
    | "idle"
    | "configure_pdf"
    | "extracting"
    | "review"
    | "importing"
    | "completed"
    | "error";
  fileName: string;
  pendingPdfConfig?: PendingPdfConfig | null;
  lastPdfSession?: LastPdfSession | null;
  extractProgress?: string | null;
  bulkProgress?: BulkImportCommitProgress | null;
  diagnostics?: ListImportDiagnostics;
  errorMessage: string | null;
  partialWarning?: string | null;
  canRetry?: boolean;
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
  useLocalGlobalMatch?: boolean;
  onChangeUseLocalGlobalMatch?: (val: boolean) => void;
  replaceExistingImages: boolean;
  onChangeReplaceExistingImages: (val: boolean) => void;
  duplicateMode: ListImportDuplicateMode;
  onChangeDuplicateMode: (mode: ListImportDuplicateMode) => void;
  ivaAdjustmentMode?: ListImportIvaMode;
  onChangeIvaAdjustmentMode?: (mode: ListImportIvaMode) => void;
  autoResumingQueue?: boolean;
  existingWines?: WineItem[];
  onStartFile: (file: File, options: Partial<ListImportStartOptions>) => void;
  onUpdateExtractedItem?: (id: string, patch: Partial<ExtractedListItem>) => void;
  onToggleSelect: (id: string) => void;
  onSelectNonDuplicates: () => void;
  onSelectDuplicatesForUpdate: () => void;
  onSelectAll: () => void;
  onDeselectAll: () => void;
  onConfirmSelected: () => void;
  onCancelImport: () => void;
  onReset: () => void;
  onRetry?: () => void;
  onClose: () => void;
  onGoToInventory: () => void;
  onConfirmPdfRange?: (startPage: number, endPage: number, useTextFast: boolean) => void;
  onProcessNextPdfBatch?: () => void;
  onDownloadTemplate?: () => Promise<void>;
  onExportSkippedCsv?: (
    rows: Array<{ nombre: string; motivo: string }>,
    fileName?: string
  ) => void;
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

export default function ListImportModal({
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
  useLocalGlobalMatch = false,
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
  onClose,
  onGoToInventory,
  onConfirmPdfRange,
  onProcessNextPdfBatch,
  onDownloadTemplate,
  onExportSkippedCsv,
  aiFallbackRunning = false,
  onRunAiFallback,
  pausedCheckpoint = null,
  onResumePausedImport,
  onDismissPausedCheckpoint,
  aiQuota,
  maxNewProductsAllowed,
}: ListImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closedByPopstateRef = useRef(false);
  const [isDragging, setIsDragging] = useState(false);
  const [pdfStartPage, setPdfStartPage] = useState(1);
  const [pdfEndPage, setPdfEndPage] = useState(15);
  const [pdfTextFast, setPdfTextFast] = useState(true);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [reviewPage, setReviewPage] = useState(1);
  const [queueFilter, setQueueFilter] = useState<QueueFilterMode>("all");
  const [queuePage, setQueuePage] = useState(1);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !window.history?.pushState) return;
    closedByPopstateRef.current = false;
    window.history.pushState({ cavascanModal: "list_import" }, "");
    const handlePopState = () => {
      closedByPopstateRef.current = true;
      onCloseRef.current();
    };
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
      if (
        !closedByPopstateRef.current &&
        window.history.state?.cavascanModal === "list_import"
      ) {
        window.history.back();
      }
    };
  }, []);

  useEffect(() => {
    if (pendingPdfConfig) {
      setPdfStartPage(pendingPdfConfig.startPage);
      setPdfEndPage(pendingPdfConfig.endPage);
      setPdfTextFast(pendingPdfConfig.useTextFast);
    }
  }, [pendingPdfConfig]);

  useEffect(() => {
    setReviewPage(1);
  }, [phase, items.length]);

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
      : stats.total > 0
        ? Math.min(100, Math.round((progressDone / progressTotal) * 100))
        : 0;

  const totalReviewPages = Math.max(1, Math.ceil(items.length / REVIEW_PAGE_SIZE));
  const clampedReviewPage = Math.min(totalReviewPages, Math.max(1, reviewPage));
  const pagedReviewItems = useMemo(() => {
    const start = (clampedReviewPage - 1) * REVIEW_PAGE_SIZE;
    return items.slice(start, start + REVIEW_PAGE_SIZE);
  }, [clampedReviewPage, items]);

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

  const safeStartPage = pendingPdfConfig
    ? Math.max(1, Math.min(pendingPdfConfig.totalPages, pdfStartPage || 1))
    : 1;
  const safeEndPage = pendingPdfConfig
    ? Math.max(safeStartPage, Math.min(pendingPdfConfig.totalPages, pdfEndPage || safeStartPage))
    : 15;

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

  const selectedNewCount = items.filter(
    (item) =>
      item.selected &&
      !item.isDuplicateInBatch &&
      !(item.isDuplicateInInventory && duplicateMode === "update_existing")
  ).length;
  const exceedsProductLimit =
    maxNewProductsAllowed !== undefined && selectedNewCount > maxNewProductsAllowed;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Importar lista desde PDF, Excel o imagen"
    >
      <div className="bg-[#FAF8F5] w-full sm:max-w-3xl max-h-[92vh] rounded-t-3xl sm:rounded-2xl border border-[#E6DFD5] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 bg-white border-b border-[#E6DFD5] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-semibold text-[#171412] truncate">
              Importar lista de productos
            </h2>
            <p className="text-xs text-[#6E655F] truncate">
              Subí un PDF, planilla Excel (.xlsx/.xls/.csv) o imagen; revisá y elegí qué productos cargar.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar importador"
            className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-[#F2EEE8] flex items-center justify-center text-[#171412] shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 p-5 flex flex-col gap-4">
          {!isFocusPhase && aiQuota && !aiQuota.isSuperAdmin && (
            <div
              className={`px-4 py-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                quotaExhausted
                  ? "bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]"
                  : quotaNearLimit
                    ? "bg-[#FFFBEB] border-[#FCD34D] text-[#92400E]"
                    : "bg-white border-[#E6DFD5] text-[#171412]"
              }`}
            >
              <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0 leading-relaxed">
                <span className="font-semibold">
                  Cupo mensual de IA: {aiQuota.usedScans} / {aiQuota.limit} (disponibles:{" "}
                  {aiQuota.remaining}).
                </span>{" "}
                <span className="opacity-90">
                  Excel (.xlsx/.xls/.csv), PDFs e imágenes (OCR Tesseract local) se procesan en tu navegador sin consumir cuota ni tokens. La IA es opcional solo para filas sin clasificar.
                </span>
              </div>
            </div>
          )}

          {pausedCheckpoint && (phase === "idle" || phase === "review" || phase === "completed") && (
            <div className="bg-[#FFFBEB] border border-[#FCD34D] text-[#92400E] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="min-w-0 leading-relaxed">
                  <p className="font-semibold">
                    {pausedCheckpoint.queueMode === "paused_quota"
                      ? `Importación pausada por cuota (${pausedCheckpoint.createdIds.length + pausedCheckpoint.updatedIds.length} de ${pausedCheckpoint.entries.length} artículos guardados · ${pausedCheckpoint.archivo})`
                      : `Cola pendiente detectada en este dispositivo (${pausedCheckpoint.archivo})`}
                  </p>
                  <p className="opacity-90 mt-0.5">
                    Restan{" "}
                    {Math.max(
                      0,
                      pausedCheckpoint.entries.length -
                        (pausedCheckpoint.createdIds.length +
                          pausedCheckpoint.updatedIds.length +
                          (pausedCheckpoint.committedWineIds?.length ?? 0))
                    )}{" "}
                    artículo(s) pendientes. Podés reanudar sin duplicar registros.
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
                    Reanudar carga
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

          {(phase === "idle" || phase === "error") && (
            <>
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
                    : "border-[#D6CDC1] bg-white"
                }`}
              >
                <div className="flex items-center gap-3 text-[#7A1C2E]">
                  <FileSpreadsheet className="w-7 h-7" />
                  <FileText className="w-7 h-7" />
                  <ImageIcon className="w-7 h-7" />
                </div>
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-semibold text-[#171412]">
                    Elegí un archivo Excel, PDF o Imagen de tu lista
                  </p>
                  <p className="text-xs text-[#6E655F] max-w-md">
                    Listas de distribuidoras (.xlsx, .xls, .csv), catálogos en PDF o capturas de pantalla. Antes de guardar vas a poder marcar qué productos importar y si incluir precios.
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-sm font-medium hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Seleccionar Excel, PDF o Imagen</span>
                  </button>
                  {onDownloadTemplate && (
                    <button
                      type="button"
                      onClick={() => void onDownloadTemplate()}
                      className="min-h-[44px] px-4 rounded-xl border border-[#D6CDC1] bg-[#FAF8F5] text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      <Download className="w-4 h-4 text-[#7A1C2E]" />
                      <span>Descargar plantilla Excel</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-2.5">
                {onChangeUseLocalGlobalMatch && (
                  <label className="flex items-center gap-2.5 text-xs text-[#171412] cursor-pointer min-h-[34px]">
                    <input
                      type="checkbox"
                      checked={useLocalGlobalMatch}
                      onChange={(e) => onChangeUseLocalGlobalMatch(e.target.checked)}
                      className="w-4 h-4 accent-[#7A1C2E]"
                    />
                    <span>
                      Consultar Base Global local al importar (desactivado para guardado masivo rápido)
                    </span>
                  </label>
                )}

                <label className="flex items-center gap-2.5 text-xs text-[#171412] cursor-pointer min-h-[34px]">
                  <input
                    type="checkbox"
                    checked={searchMissingImages}
                    onChange={(e) => onChangeSearchMissingImages(e.target.checked)}
                    className="w-4 h-4 accent-[#7A1C2E]"
                  />
                  <span>
                    Buscar foto de botella automáticamente si falta (más lento en listas de 1.000+)
                  </span>
                </label>

                <label className="flex items-center gap-2.5 text-xs text-[#171412] cursor-pointer min-h-[34px]">
                  <input
                    type="checkbox"
                    checked={enrichMissingPrices}
                    onChange={(e) => onChangeEnrichMissingPrices(e.target.checked)}
                    className="w-4 h-4 accent-[#7A1C2E]"
                  />
                  <span>
                    Consultar precio en vinotecas online para artículos sin precio (cuando importes con precios)
                  </span>
                </label>
              </div>

              {phase === "error" && errorMessage && (
                <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs leading-relaxed">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errorMessage}</span>
                  </div>
                  {canRetry && onRetry && (
                    <button
                      type="button"
                      onClick={onRetry}
                      className="min-h-[34px] px-3 rounded-lg bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] inline-flex items-center gap-1.5 shrink-0 self-end sm:self-center"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Reintentar lectura</span>
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {phase === "configure_pdf" && pendingPdfConfig && (
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                  <Layers className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[#171412] truncate">
                    {pendingPdfConfig.file.name}
                  </p>
                  <p className="text-xs text-[#6E655F] mt-0.5">
                    Se detectaron{" "}
                    <span className="font-semibold text-[#171412]">
                      {pendingPdfConfig.totalPages} páginas
                    </span>
                    . Elegí qué rango analizar ahora (después podés continuar con el resto).
                  </p>
                  {pendingPdfConfig.looksTextOnly && (
                    <span className="inline-flex items-center mt-2 px-2 py-0.5 rounded bg-[#ECFDF5] text-[#1E6B43] text-xs font-semibold">
                      Listado tabular detectado · Lectura rápida activada
                    </span>
                  )}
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

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-[#6E655F] mr-1">Rangos rápidos:</span>
                <button
                  type="button"
                  onClick={() => {
                    setPdfStartPage(1);
                    setPdfEndPage(Math.min(15, pendingPdfConfig.totalPages));
                  }}
                  className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8]"
                >
                  Págs 1–{Math.min(15, pendingPdfConfig.totalPages)}
                </button>
                {pendingPdfConfig.totalPages > 15 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPdfStartPage(16);
                      setPdfEndPage(Math.min(30, pendingPdfConfig.totalPages));
                    }}
                    className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8]"
                  >
                    Págs 16–{Math.min(30, pendingPdfConfig.totalPages)}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPdfStartPage(1);
                    setPdfEndPage(pendingPdfConfig.totalPages);
                  }}
                  className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8]"
                >
                  Todo (1–{pendingPdfConfig.totalPages})
                </button>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-[#171412] cursor-pointer bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl p-3">
                <input
                  type="checkbox"
                  checked={pdfTextFast}
                  onChange={(e) => setPdfTextFast(e.target.checked)}
                  className="w-4 h-4 accent-[#7A1C2E] mt-0.5 shrink-0"
                />
                <span className="leading-relaxed">
                  <span className="font-semibold block">
                    Lectura rápida de texto (sin recortar fotos del PDF)
                  </span>
                  <span className="text-xs text-[#6E655F]">
                    Ideal para listados largos de texto o planillas sin imágenes. Desmarcalo si el catálogo trae fotos de botellas que querés recortar automáticamente.
                  </span>
                </span>
              </label>
            </div>
          )}

          {phase === "extracting" && (
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 flex flex-col items-center text-center gap-3">
              <RefreshCw className="w-8 h-8 animate-spin text-[#7A1C2E]" />
              <div className="flex flex-col gap-1">
                <p className="text-sm font-semibold text-[#171412]">
                  Leyendo {fileName || "archivo"}...
                </p>
                <p className="text-xs text-[#6E655F]">
                  {extractProgress ||
                    "Extrayendo productos, precios y fotos del archivo."}
                </p>
              </div>
            </div>
          )}

          {phase === "review" && items.length > 0 && (
            <>
              {partialWarning && (
                <div className="bg-[#FFFBEB] border border-[#FCD34D] text-[#92400E] rounded-xl px-4 py-3 flex items-start gap-2.5 text-xs leading-relaxed">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{partialWarning}</span>
                </div>
              )}
              {lastPdfSession &&
                lastPdfSession.lastProcessedPage < lastPdfSession.totalPages &&
                onProcessNextPdfBatch && (
                  <div className="bg-[#FAF8F5] border border-[#D6CDC1] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-[#171412]">
                      <span className="font-semibold">
                        Escaneado hasta página {lastPdfSession.lastProcessedPage} de{" "}
                        {lastPdfSession.totalPages}.
                      </span>{" "}
                      <span className="text-[#6E655F]">
                        Podés seguir sumando el resto de las páginas a esta misma lista.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={onProcessNextPdfBatch}
                      className="min-h-[36px] px-3 rounded-lg bg-[#171412] text-white text-xs font-semibold hover:bg-[#2E2926] whitespace-nowrap"
                    >
                      Analizar págs. {lastPdfSession.lastProcessedPage + 1}–
                      {Math.min(
                        lastPdfSession.totalPages,
                        lastPdfSession.lastProcessedPage +
                          (lastPdfSession.useTextFast ? 25 : 15)
                      )}
                    </button>
                  </div>
                )}
              {diagnostics?.mappingFailed && (
                <div
                  role="alert"
                  className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-xs"
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">
                        Mapeo automático marcado como fallido (calidad {diagnostics.qualityScore ?? 0}% &lt; 80%)
                      </p>
                      <p className="mt-0.5 opacity-90">
                        Revisá o editá los artículos manualmente, o pedí asistencia opcional de IA en lotes de hasta 40 filas.
                      </p>
                    </div>
                  </div>
                  {onRunAiFallback && (
                    <button
                      type="button"
                      disabled={aiFallbackRunning || quotaExhausted}
                      onClick={onRunAiFallback}
                      className="min-h-[34px] px-3 rounded-lg bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] disabled:opacity-45 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        {aiFallbackRunning
                          ? "Resolviendo con IA..."
                          : "Resolver pendientes con IA (lotes de 40)"}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {!diagnostics?.mappingFailed &&
                (stats.unresolvedAiCount ?? 0) > 0 &&
                onRunAiFallback && (
                  <div className="bg-[#FAF8F5] border border-[#D6CDC1] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                    <div className="text-[#171412]">
                      <span className="font-semibold">
                        {stats.unresolvedAiCount} fila(s) con rubro &quot;Otro&quot; o marca vacía.
                      </span>{" "}
                      <span className="text-[#6E655F]">
                        Podés completarlas opcionalmente con IA en lotes de 40 (sin afectar las ya resueltas).
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={aiFallbackRunning || quotaExhausted}
                      onClick={onRunAiFallback}
                      className="min-h-[34px] px-3 rounded-lg bg-[#171412] text-white text-xs font-semibold hover:bg-[#2E2926] disabled:opacity-45 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        {aiFallbackRunning
                          ? "Clasificando..."
                          : `Completar ${stats.unresolvedAiCount} con IA (lotes de 40)`}
                      </span>
                    </button>
                  </div>
                )}

              <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg px-3 py-2">
                    <p className="text-xs font-medium text-[#1E6B43]">Nuevos a crear</p>
                    <p className="text-base font-mono font-semibold text-[#1E6B43] tabular-nums">
                      {stats.newDiffCount ?? Math.max(0, stats.total - stats.duplicates)}
                    </p>
                  </div>
                  <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-lg px-3 py-2">
                    <p className="text-xs font-medium text-[#92400E]">Actualizar (precio/stock)</p>
                    <p className="text-base font-mono font-semibold text-[#92400E] tabular-nums">
                      {stats.modifiedDiffCount ?? 0}
                    </p>
                  </div>
                  <div className="bg-[#FAF8F5] border border-[#E6DFD5] rounded-lg px-3 py-2">
                    <p className="text-xs font-medium text-[#6E655F]">Sin cambios (omitidos)</p>
                    <p className="text-base font-mono font-semibold text-[#6E655F] tabular-nums">
                      {stats.unchangedDiffCount ?? 0}
                    </p>
                  </div>
                  <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2">
                    <p className="text-xs font-medium text-[#991B1B]">Descartados</p>
                    <p className="text-base font-mono font-semibold text-[#991B1B] tabular-nums">
                      {stats.discardedDiffCount ?? 0}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[#171412] truncate">
                      {fileName || "Lista extraída"}
                    </p>
                    <p className="text-xs text-[#6E655F] tabular-nums">
                      {stats.total} filas ·{" "}
                      <span className="font-semibold text-[#1E6B43]">
                        {stats.selected} seleccionado{stats.selected === 1 ? "" : "s"}
                      </span>
                      {diagnostics?.qualityScore !== undefined && (
                        <> · Calidad {diagnostics.qualityScore}%</>
                      )}
                      {stats.croppedPhotos > 0 && (
                        <>
                          {" "}
                          ·{" "}
                          <span className="font-semibold text-[#7A1C2E]">
                            {stats.croppedPhotos} con foto del archivo
                          </span>
                        </>
                      )}
                      {stats.duplicates > 0 && (
                        <>
                          {" "}
                          ·{" "}
                          <span className="font-semibold text-[#92400E]">
                            {stats.duplicates} ya en tu inventario
                          </span>
                        </>
                      )}
                    </p>
                  </div>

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

                {/* Price mode toggle */}
                <div className="pt-2 border-t border-[#F2EEE8] flex flex-col gap-2.5">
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
                        Solo datos del producto (sin precios)
                      </button>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-[#171412] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={searchMissingImages}
                        onChange={(e) => onChangeSearchMissingImages(e.target.checked)}
                        className="w-4 h-4 accent-[#7A1C2E]"
                      />
                      <span>Buscar fotos faltantes</span>
                    </label>
                  </div>

                  {importWithPrices && (
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl px-3 py-2">
                        <span className="text-xs font-medium text-[#6E655F] mr-1">
                          Precios del archivo:
                        </span>
                        <button
                          type="button"
                          onClick={() => onChangePriceImportMode("as_extracted")}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
                            priceImportMode === "as_extracted"
                              ? "bg-[#171412] text-white border-[#171412]"
                              : "bg-white text-[#171412] border-[#D6CDC1] hover:bg-[#F2EEE8]"
                          }`}
                        >
                          Como Costo / Lista
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangePriceImportMode("cost_plus_margin")}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
                            priceImportMode === "cost_plus_margin"
                              ? "bg-[#7A1C2E] text-white border-[#7A1C2E]"
                              : "bg-white text-[#171412] border-[#D6CDC1] hover:bg-[#F2EEE8]"
                          }`}
                        >
                          Costo + Margen %
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangePriceImportMode("as_retail")}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
                            priceImportMode === "as_retail"
                              ? "bg-[#1E6B43] text-white border-[#1E6B43]"
                              : "bg-white text-[#171412] border-[#D6CDC1] hover:bg-[#F2EEE8]"
                          }`}
                        >
                          Como Precio de Venta
                        </button>

                        {priceImportMode === "cost_plus_margin" && (
                          <div className="inline-flex items-center gap-1 ml-1">
                            <span className="text-xs text-[#6E655F]">Margen:</span>
                            <input
                              type="number"
                              min={0}
                              max={500}
                              step={5}
                              value={retailMarginPct}
                              onChange={(e) => {
                                const parsed = Number(e.target.value);
                                onChangeRetailMarginPct(
                                  Number.isFinite(parsed) && parsed >= 0 ? Math.min(500, parsed) : 0
                                );
                              }}
                              aria-label="Margen minorista en porcentaje"
                              className="w-16 h-8 px-1.5 rounded-lg border border-[#D6CDC1] bg-white text-xs font-mono font-semibold text-center text-[#171412] tabular-nums"
                            />
                            <span className="text-xs font-mono text-[#6E655F]">%</span>
                          </div>
                        )}
                      </div>

                      {onChangeIvaAdjustmentMode && (
                        <div className="flex flex-wrap items-center gap-1.5 bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl px-3 py-2">
                          <span className="text-xs font-medium text-[#6E655F] mr-1">
                            IVA de la lista:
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
                              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
                                ivaAdjustmentMode === modeKey
                                  ? "bg-[#171412] text-white border-[#171412]"
                                  : "bg-white text-[#171412] border-[#D6CDC1] hover:bg-[#F2EEE8]"
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {stats.duplicates > 0 && (
                <div
                  role="alert"
                  className={`rounded-xl border p-3.5 flex flex-col gap-2.5 ${
                    stats.duplicates === stats.total
                      ? "bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]"
                      : "bg-[#FFFBEB] border-[#FCD34D] text-[#92400E]"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1 text-xs leading-relaxed">
                      <p className="font-semibold text-sm">
                        {stats.duplicates === stats.total
                          ? "¡Atención! Todos estos productos ya fueron cargados anteriormente"
                          : `¡Alerta de duplicados! ${stats.duplicates} de ${stats.total} producto(s) ya existen en tu inventario`}
                      </p>
                      <p className="mt-0.5 opacity-90">
                        Los productos repetidos se desmarcaron automáticamente para evitar cargas duplicadas. Si subiste una lista actualizada, podés actualizarles el costo y precio sugerido sin duplicar el artículo.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pl-7">
                    {stats.selectedDuplicates === 0 ? (
                      <button
                        type="button"
                        onClick={onSelectDuplicatesForUpdate}
                        className="min-h-[36px] px-3 rounded-lg bg-white border border-current/25 text-xs font-semibold hover:bg-white/80"
                      >
                        Actualizar costo/precio en existentes ({stats.duplicates})
                      </button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold">
                          Con los {stats.selectedDuplicates} ya existente(s):
                        </span>
                        <button
                          type="button"
                          onClick={() => onChangeDuplicateMode("update_existing")}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
                            duplicateMode === "update_existing"
                              ? "bg-[#171412] text-white border-[#171412]"
                              : "bg-white text-[#171412] border-[#D6CDC1]"
                          }`}
                        >
                          Actualizar existente (sin duplicar)
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangeDuplicateMode("create_new")}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
                            duplicateMode === "create_new"
                              ? "bg-[#B91C1C] text-white border-[#B91C1C]"
                              : "bg-white text-[#171412] border-[#D6CDC1]"
                          }`}
                        >
                          Crear copia nueva igual
                        </button>
                      </div>
                    )}
                    {stats.selectedDuplicates > 0 &&
                      duplicateMode === "update_existing" &&
                      stats.croppedPhotos > 0 && (
                        <label className="flex items-center gap-2 text-xs font-medium cursor-pointer w-full mt-1">
                          <input
                            type="checkbox"
                            checked={replaceExistingImages}
                            onChange={(e) => onChangeReplaceExistingImages(e.target.checked)}
                            className="w-4 h-4 accent-[#7A1C2E]"
                          />
                          <span>
                            Reemplazar también fotos existentes con las extraídas del archivo
                          </span>
                        </label>
                      )}
                  </div>
                </div>
              )}

              {exceedsProductLimit && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] p-3.5 flex items-start gap-2.5 text-xs leading-relaxed"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Límite de artículos del plan alcanzado ({maxNewProductsAllowed} nuevo(s) disponible(s))
                    </p>
                    <p className="mt-0.5">
                      Seleccionaste {selectedNewCount} artículo(s) nuevo(s). Desmarcá{" "}
                      {selectedNewCount - (maxNewProductsAllowed ?? 0)} producto(s) o elegí actualizar solo existentes para continuar.
                    </p>
                  </div>
                </div>
              )}

              <div className="bg-white border border-[#E6DFD5] rounded-xl overflow-hidden">
                {totalReviewPages > 1 && (
                  <div className="px-3.5 py-2.5 bg-[#FAF8F5] border-b border-[#E6DFD5] flex items-center justify-between gap-2 text-xs tabular-nums">
                    <span className="text-[#6E655F]">
                      Mostrando {(clampedReviewPage - 1) * REVIEW_PAGE_SIZE + 1}–
                      {Math.min(clampedReviewPage * REVIEW_PAGE_SIZE, items.length)} de{" "}
                      {items.length}
                    </span>
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={clampedReviewPage <= 1}
                        onClick={() => setReviewPage((p) => Math.max(1, p - 1))}
                        aria-label="Página anterior de vista previa"
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E6DFD5] bg-white flex items-center justify-center text-[#171412] disabled:opacity-40"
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
                        aria-label="Página siguiente de vista previa"
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E6DFD5] bg-white flex items-center justify-center text-[#171412] disabled:opacity-40"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}

                <div className="divide-y divide-[#F2EEE8] max-h-[46vh] overflow-y-auto">
                  {pagedReviewItems.map((item, localIdx) => {
                    const globalIdx =
                      (clampedReviewPage - 1) * REVIEW_PAGE_SIZE + localIdx;
                    const thumb =
                      item.croppedImageDataUrl ||
                      item.globalImageDataUrl ||
                      item.globalImageUrl;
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
                    const isDiscarded = item.diffStatus === "descartado";
                    const isEditing = editingItemId === item.id;
                    const unifiedCode = ext.codigoBarra || ext.codigoProveedor || "";
                    const codeInfo = unifiedCode ? classifyEanOrSku(unifiedCode) : null;
                    const isBoxPresentation =
                      Boolean(ext.unidadesPorCaja && ext.unidadesPorCaja > 1) ||
                      effective.costoCaja != null;

                    return (
                      <div
                        key={item.id}
                        className={`p-3 flex flex-col gap-2.5 transition-colors ${
                          isDiscarded
                            ? "bg-[#FEF2F2]/40 opacity-75"
                            : item.selected
                              ? "bg-white hover:bg-[#FAF8F5]"
                              : "bg-[#FAF8F5]/70 opacity-75"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={item.selected}
                              disabled={isDiscarded}
                              onChange={() => onToggleSelect(item.id)}
                              aria-label={`Seleccionar ${ext.nombre}`}
                              className="w-4 h-4 accent-[#7A1C2E] shrink-0 disabled:opacity-40"
                            />

                            <div className="w-10 h-12 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden flex items-center justify-center shrink-0">
                              {thumb ? (
                                <img
                                  src={thumb}
                                  alt={ext.nombre}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-contain"
                                />
                              ) : (
                                <Wine className="w-4 h-4 text-[#C8B9AA]" />
                              )}
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="text-xs sm:text-sm font-semibold text-[#171412] truncate">
                                  <span className="font-mono tabular-nums text-[#6E655F] mr-1.5">
                                    #{globalIdx + 1}
                                  </span>
                                  {ext.nombre}
                                </p>
                                {item.diffStatus === "nuevo" && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#ECFDF5] text-[#1E6B43] text-xs font-semibold">
                                    Nuevo
                                  </span>
                                )}
                                {item.diffStatus === "modificado" && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#FFFBEB] text-[#92400E] text-xs font-semibold">
                                    Actualizar
                                  </span>
                                )}
                                {item.diffStatus === "sin_cambios" && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#F2EEE8] text-[#6E655F] text-xs font-semibold">
                                    Sin cambios
                                  </span>
                                )}
                                {item.diffStatus === "descartado" && (
                                  <span
                                    title={item.discardReason}
                                    className="inline-flex items-center px-2 py-0.5 rounded bg-[#FEE2E2] text-[#991B1B] text-xs font-semibold"
                                  >
                                    Descartado{item.discardReason ? `: ${item.discardReason}` : ""}
                                  </span>
                                )}
                                {item.isDuplicateInInventory && (
                                  <span
                                    title={
                                      item.duplicateWineName
                                        ? `Coincide con: ${item.duplicateWineName}`
                                        : undefined
                                    }
                                    className="inline-flex items-center px-2 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] text-xs font-semibold"
                                  >
                                    {item.isDuplicateInBatch
                                      ? "Repetido en archivo"
                                      : item.duplicateWineName
                                        ? `Ya cargado: ${item.duplicateWineName}`
                                        : "Ya en inventario"}
                                  </span>
                                )}
                                {item.globalMatchId && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#ECFDF5] text-[#1E6B43] text-xs font-semibold">
                                    <Globe className="w-3 h-3" />
                                    Base Global
                                  </span>
                                )}
                                {ext.outOfStock && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] text-xs font-semibold">
                                    SIN STOCK
                                  </span>
                                )}
                                {ext.discountPct != null && ext.discountPct > 0 && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#FDF2F4] text-[#7A1C2E] text-xs font-semibold tabular-nums">
                                    -{ext.discountPct}% DTO
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-[#6E655F] truncate">
                                {[
                                  ext.bodega,
                                  ext.varietal,
                                  ext.tipo,
                                  ext.cosecha,
                                  ext.region,
                                  ext.volumen,
                                  ext.unidadesPorCaja ? `Caja x${ext.unidadesPorCaja}` : "",
                                  ext.codigoBarra ? `EAN ${ext.codigoBarra}` : "",
                                  ext.codigoProveedor ? `SKU ${ext.codigoProveedor}` : "",
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                              {isBoxPresentation &&
                                importWithPrices &&
                                effective.costoCaja != null && (
                                  <p className="text-xs font-mono tabular-nums text-[#564243] mt-0.5">
                                    Caja x{ext.unidadesPorCaja ?? 6}: {formatARS(effective.costoCaja)}
                                    {effective.costo != null
                                      ? ` · u. ${formatARS(effective.costo)}`
                                      : ""}
                                  </p>
                                )}
                              {matchedExisting && (
                                <p className="text-xs font-medium text-[#92400E] truncate mt-0.5">
                                  Existente: {matchedExisting.nombre}
                                  {importWithPrices &&
                                  matchedExisting.precio != null &&
                                  effective.retailPrice != null &&
                                  matchedExisting.precio !== effective.retailPrice
                                    ? ` · PVP ${formatARS(matchedExisting.precio)} → ${formatARS(effective.retailPrice)}`
                                    : matchedExisting.costo != null &&
                                        effective.costo != null &&
                                        matchedExisting.costo !== effective.costo
                                      ? ` · Costo ${formatARS(matchedExisting.costo)} → ${formatARS(effective.costo)}`
                                      : ""}
                                  {` · Stock actual ${matchedExisting.cantidad}`}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <div className="text-right">
                              {importWithPrices ? (
                                <div className="flex flex-col items-end gap-0.5">
                                  {effective.retailPrice !== null ? (
                                    <>
                                      <p className="text-xs font-mono font-semibold tabular-nums text-[#171412]">
                                        {effective.isSuggestedOnly
                                          ? "Sug. "
                                          : effective.isCalculatedFromCost
                                            ? `PVP (+${retailMarginPct}%) `
                                            : ""}
                                        {formatARS(effective.retailPrice)}
                                      </p>
                                      {effective.costo != null && (
                                        <p className="text-xs font-mono tabular-nums text-[#6E655F]">
                                          Costo {formatARS(effective.costo)}
                                        </p>
                                      )}
                                    </>
                                  ) : effective.costo !== null ? (
                                    <p className="text-xs font-mono font-semibold tabular-nums text-[#171412]">
                                      Costo {formatARS(effective.costo)}
                                    </p>
                                  ) : (
                                    <p className="text-xs font-mono font-medium text-[#6E655F]">
                                      {ext.priceBasis === "consultar" ? "Consultar" : "Sin precio"}
                                    </p>
                                  )}
                                  {effective.costoCaja != null && (
                                    <p className="text-xs font-mono tabular-nums text-[#6E655F]">
                                      {ext.unidadesPorCaja ? `Pack x${ext.unidadesPorCaja}` : "Caja"}{" "}
                                      {formatARS(effective.costoCaja)}
                                    </p>
                                  )}
                                  {!effective.isSuggestedOnly &&
                                    effective.suggestedPrice != null && (
                                      <p className="text-xs font-mono tabular-nums text-[#7A1C2E]">
                                        Sug. {formatARS(effective.suggestedPrice)}
                                      </p>
                                    )}
                                </div>
                              ) : (
                                <p className="text-xs font-medium text-[#6E655F]">Sin precio</p>
                              )}
                              <p
                                className={`text-xs font-mono tabular-nums mt-0.5 ${
                                  ext.outOfStock
                                    ? "text-[#B91C1C] font-semibold"
                                    : "text-[#6E655F]"
                                }`}
                              >
                                {ext.outOfStock ? "Sin stock (0)" : `Stock x${ext.cantidad}`}
                              </p>
                            </div>
                            {onUpdateExtractedItem && !isDiscarded && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingItemId((prev) =>
                                    prev === item.id ? null : item.id
                                  )
                                }
                                className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8]"
                              >
                                {isEditing ? "Cerrar" : "Editar"}
                              </button>
                            )}
                          </div>
                        </div>

                        {isEditing && onUpdateExtractedItem && (
                          <div className="bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl p-3 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                            <label className="flex flex-col gap-1 sm:col-span-2">
                              <span className="text-xs font-medium text-[#6E655F]">Nombre</span>
                              <input
                                type="text"
                                value={ext.nombre}
                                onChange={(e) =>
                                  onUpdateExtractedItem(item.id, { nombre: e.target.value })
                                }
                                className="h-9 px-2.5 rounded-lg border border-[#D6CDC1] bg-white text-xs text-[#171412]"
                              />
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-xs font-medium text-[#6E655F]">Rubro</span>
                              <select
                                value={ext.tipo}
                                onChange={(e) =>
                                  onUpdateExtractedItem(item.id, { tipo: e.target.value })
                                }
                                className="h-9 px-2 rounded-lg border border-[#D6CDC1] bg-white text-xs text-[#171412]"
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
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-xs font-medium text-[#6E655F]">
                                Marca / Bodega
                              </span>
                              <input
                                type="text"
                                value={ext.bodega}
                                onChange={(e) =>
                                  onUpdateExtractedItem(item.id, { bodega: e.target.value })
                                }
                                className="h-9 px-2.5 rounded-lg border border-[#D6CDC1] bg-white text-xs text-[#171412]"
                              />
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-xs font-medium text-[#6E655F]">
                                EAN o SKU {codeInfo ? `(${codeInfo.kind.toUpperCase()})` : ""}
                              </span>
                              <input
                                type="text"
                                value={unifiedCode}
                                onChange={(e) =>
                                  onUpdateExtractedItem(item.id, {
                                    codigoBarra: e.target.value,
                                    codigoProveedor: "",
                                  })
                                }
                                className="h-9 px-2.5 rounded-lg border border-[#D6CDC1] bg-white text-xs font-mono text-[#171412]"
                              />
                            </label>
                            <div className="grid grid-cols-3 gap-1.5">
                              <label className="flex flex-col gap-1">
                                <span className="text-xs font-medium text-[#6E655F]">Costo</span>
                                <input
                                  type="number"
                                  min={0}
                                  value={ext.costo ?? ""}
                                  onChange={(e) => {
                                    const raw = e.target.value.trim();
                                    const val =
                                      raw === "" ? null : Math.max(0, Number(raw));
                                    onUpdateExtractedItem(item.id, {
                                      costo: val !== null && Number.isFinite(val) ? val : null,
                                    });
                                  }}
                                  className="h-9 px-2 rounded-lg border border-[#D6CDC1] bg-white text-xs font-mono text-[#171412]"
                                />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="text-xs font-medium text-[#6E655F]">Precio</span>
                                <input
                                  type="number"
                                  min={0}
                                  value={ext.precio ?? ""}
                                  onChange={(e) => {
                                    const raw = e.target.value.trim();
                                    const val =
                                      raw === ""
                                        ? null
                                        : Math.max(0, Math.round(Number(raw)));
                                    onUpdateExtractedItem(item.id, {
                                      precio: val !== null && Number.isFinite(val) ? val : null,
                                    });
                                  }}
                                  className="h-9 px-2 rounded-lg border border-[#D6CDC1] bg-white text-xs font-mono text-[#171412]"
                                />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="text-xs font-medium text-[#6E655F]">Stock</span>
                                <input
                                  type="number"
                                  min={0}
                                  value={ext.outOfStock ? 0 : ext.cantidad}
                                  onChange={(e) => {
                                    const parsed = Math.max(
                                      0,
                                      Math.round(Number(e.target.value) || 0)
                                    );
                                    onUpdateExtractedItem(item.id, {
                                      cantidad: parsed,
                                      outOfStock: parsed === 0,
                                    });
                                  }}
                                  className="h-9 px-2 rounded-lg border border-[#D6CDC1] bg-white text-xs font-mono text-[#171412]"
                                />
                              </label>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {(phase === "importing" || phase === "completed") && items.length > 0 && (
            <>
              {autoResumingQueue && phase === "importing" && (
                <div className="bg-[#ECFDF5] border border-[#A7F3D0] text-[#1E6B43] rounded-xl px-4 py-3 text-xs font-medium">
                  Cola guardada en este dispositivo: reanudando automáticamente los artículos pendientes sin duplicar registros.
                </div>
              )}

              <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#171412] truncate">
                      {fileName || "Lista cargada"}
                    </p>
                    <p className="text-xs text-[#6E655F] tabular-nums">
                      {phase === "importing"
                        ? bulkProgress?.label ||
                          `Confirmando ${Math.min(progressTotal, progressDone)} de ${progressTotal} seleccionados...`
                        : `${stats.done} de ${progressTotal} producto${
                            progressTotal === 1 ? "" : "s"
                          } agregado${stats.done === 1 ? "" : "s"} al inventario${
                            stats.skipped > 0 ? ` (${stats.skipped} omitidos)` : ""
                          }${stats.error > 0 ? ` · ${stats.error} con error` : ""}`}
                    </p>
                  </div>
                  <span className="text-xs font-mono font-semibold tabular-nums text-[#7A1C2E]">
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

                {phase === "importing" && (
                  <p className="text-xs text-[#6E655F]">
                    Cola protegida en este dispositivo: si salís o minimizás, se reanudará automáticamente.
                  </p>
                )}
              </div>

              <div className="bg-white border border-[#E6DFD5] rounded-xl overflow-hidden">
                <div className="px-3.5 py-2.5 bg-[#FAF8F5] border-b border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2">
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
                    <div className="inline-flex items-center gap-1 text-xs tabular-nums">
                      <button
                        type="button"
                        disabled={clampedQueuePage <= 1}
                        onClick={() => setQueuePage((p) => Math.max(1, p - 1))}
                        aria-label="Página anterior de cola"
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E6DFD5] bg-white flex items-center justify-center text-[#171412] disabled:opacity-40"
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
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E6DFD5] bg-white flex items-center justify-center text-[#171412] disabled:opacity-40"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="divide-y divide-[#F2EEE8] max-h-[42vh] overflow-y-auto">
                  {pagedQueueItems.map((item, localIdx) => {
                    const thumb =
                      item.croppedImageDataUrl ||
                      item.foundImageDataUrl ||
                      item.globalImageDataUrl;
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
                        className={`p-3 flex items-center justify-between gap-3 ${
                          item.status === "skipped" ? "opacity-55" : ""
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-11 h-14 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden flex items-center justify-center shrink-0">
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={ext.nombre}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <Wine className="w-4 h-4 text-[#C8B9AA]" />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <p className="text-xs sm:text-sm font-semibold text-[#171412] truncate">
                              <span className="font-mono tabular-nums text-[#6E655F] mr-1.5">
                                #{rowNumber}
                              </span>
                              {ext.nombre}
                            </p>
                            <p className="text-xs text-[#6E655F] truncate">
                              {[
                                ext.bodega,
                                ext.varietal || ext.tipo,
                                ext.tipo,
                                ext.cosecha,
                                ext.volumen,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                            <p
                              className={`text-xs mt-0.5 truncate ${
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
                                : item.status === "searching_image" ||
                                    item.status === "importing"
                                  ? item.statusDetail || "Enviando lote a nube..."
                                  : item.status === "done"
                                    ? item.statusDetail || "Guardado en inventario"
                                    : item.status === "skipped"
                                      ? "Omitido"
                                      : item.statusDetail || "No se pudo guardar"}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <div className="text-right">
                            {!importWithPrices ? (
                              <p className="text-xs font-mono font-semibold tabular-nums text-[#6E655F]">
                                Sin $
                              </p>
                            ) : effective.retailPrice !== null ? (
                              <>
                                <p className="text-xs font-mono font-semibold tabular-nums text-[#171412]">
                                  {formatARS(effective.retailPrice)}
                                </p>
                                {effective.costo != null && (
                                  <p className="text-xs font-mono tabular-nums text-[#6E655F]">
                                    Costo {formatARS(effective.costo)}
                                  </p>
                                )}
                              </>
                            ) : effective.costo !== null ? (
                              <>
                                <p className="text-xs font-mono font-semibold tabular-nums text-[#171412]">
                                  Costo {formatARS(effective.costo)}
                                </p>
                                {effective.costoCaja != null && (
                                  <p className="text-xs font-mono tabular-nums text-[#6E655F]">
                                    {ext.unidadesPorCaja ? `Pack x${ext.unidadesPorCaja}` : "Caja"}{" "}
                                    {formatARS(effective.costoCaja)}
                                  </p>
                                )}
                              </>
                            ) : (
                              <p className="text-xs font-mono font-semibold tabular-nums text-[#6E655F]">
                                Sin precio
                              </p>
                            )}
                            <p className="text-xs font-mono tabular-nums text-[#6E655F]">
                              x{ext.cantidad}
                            </p>
                          </div>

                          <div className="w-6 flex items-center justify-center shrink-0">
                            {item.status === "pending" && (
                              <Clock className="w-4 h-4 text-[#C8B9AA]" />
                            )}
                            {(item.status === "searching_image" ||
                              item.status === "importing") && (
                              <RefreshCw className="w-4 h-4 animate-spin text-[#7A1C2E]" />
                            )}
                            {item.status === "done" && (
                              <Check className="w-4 h-4 text-[#1E6B43]" />
                            )}
                            {item.status === "error" && (
                              <AlertCircle className="w-4 h-4 text-[#B91C1C]" />
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {pagedQueueItems.length === 0 && (
                    <div className="p-6 text-center text-xs text-[#6E655F]">
                      No hay artículos en esta vista.
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-white border-t border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2 shrink-0">
          {phase === "configure_pdf" && pendingPdfConfig ? (
            <>
              <button
                type="button"
                onClick={onReset}
                className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
              >
                Elegir otro archivo
              </button>
              <button
                type="button"
                onClick={() =>
                  onConfirmPdfRange?.(safeStartPage, safeEndPage, pdfTextFast)
                }
                className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] whitespace-nowrap"
              >
                Analizar páginas {safeStartPage}–{safeEndPage}
              </button>
            </>
          ) : phase === "review" ? (
            <>
              <button
                type="button"
                onClick={onReset}
                className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
              >
                Elegir otro archivo
              </button>
              <button
                type="button"
                disabled={stats.selected === 0 || exceedsProductLimit}
                onClick={onConfirmSelected}
                className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] disabled:opacity-45 whitespace-nowrap"
              >
                {stats.selectedDuplicates > 0 && duplicateMode === "update_existing"
                  ? stats.selected === stats.selectedDuplicates
                    ? `Actualizar existentes (${stats.selected})`
                    : `Importar y actualizar (${stats.selected})`
                  : `Importar seleccionados (${stats.selected})`}
              </button>
            </>
          ) : phase === "importing" ? (
            <>
              <button
                type="button"
                onClick={onCancelImport}
                className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] whitespace-nowrap"
              >
                Detener carga
              </button>
              <button
                type="button"
                onClick={onGoToInventory}
                className="min-h-[44px] px-4 rounded-xl bg-[#171412] text-white text-xs font-semibold hover:bg-[#2E2926] whitespace-nowrap"
              >
                Seguir en segundo plano
              </button>
            </>
          ) : phase === "completed" ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onReset}
                  className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
                >
                  Importar otro archivo
                </button>
                {diagnostics?.lastSaveReport &&
                  diagnostics.lastSaveReport.skippedReasons.length > 0 &&
                  onExportSkippedCsv && (
                    <button
                      type="button"
                      onClick={() =>
                        onExportSkippedCsv(
                          diagnostics.lastSaveReport?.skippedReasons ?? [],
                          fileName
                        )
                      }
                      className="min-h-[44px] px-3.5 rounded-xl border border-[#D6CDC1] bg-[#FAF8F5] text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      <span>
                        CSV omitidos ({diagnostics.lastSaveReport.skippedReasons.length})
                      </span>
                    </button>
                  )}
              </div>
              <button
                type="button"
                onClick={onGoToInventory}
                className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] whitespace-nowrap"
              >
                Ver listado ({stats.done} cargados)
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="ml-auto min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
            >
              Cerrar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
