import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowRight,
  Ban,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  Download,
  FileText,
  FolderPlus,
  Globe,
  HelpCircle,
  LayoutGrid,
  List,
  ListChecks,
  Minus,
  PackageCheck,
  PackageX,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanBarcode,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Store,
  Trash2,
  Wine,
  X,
} from "lucide-react";
import {
  appendWineChangeHistory,
  appendWinePriceHistoryIfChanged,
  computePriceFromCostAndMarkup,
  getAvailableArticleCategories,
  isWineDiscontinued,
  type BackgroundScanJob,
  type CustomWineList,
  type PublicCatalogSummary,
  type SortOption,
  type WineCategory,
  type WineItem,
} from "../types/wine";
import { generateInternalSku, normalizeBarcode } from "../lib/barcodeUtils";
import type { Supplier } from "../types/erp";
import type { PromotionRule } from "../types/promotions";
import {
  formatPromoRuleShortLabel,
  getPromotionsAffectingWine,
} from "../lib/promotionsEngine";
import {
  DEFAULT_PUBLIC_CATALOG_ID,
  PUBLIC_STORE_NAME,
  getCatalogPublicPath,
  getShareableAppOrigin,
} from "../lib/firestoreStore";
import {
  fetchProxiedImageAsDataUrl,
  formatARS,
  getDisplayImage,
  matchesWineSearch,
} from "../lib/storage";
import {
  attachCachedImageToEnrichCache,
  fetchEnrichWithCache,
} from "../lib/enrichCache";
import SwipeToDeleteItem from "./SwipeToDeleteItem";
import heroCellarImg from "../assets/images/cellar_welcome_hero_1794509464952.jpg";

interface BackgroundJobStats {
  total: number;
  queued: number;
  scanning: number;
  enriching: number;
  confirmDuplicate?: number;
  confirmGlobal?: number;
  inProgress: number;
  scanPipelineCount: number;
  done: number;
  error: number;
}

interface InventoryViewProps {
  wines: WineItem[];
  suppliers?: Supplier[];
  customLists: CustomWineList[];
  activeListId: string;
  onSelectActiveList: (listId: string) => void;
  onCreateWineList: (input: {
    name: string;
    description?: string;
    wineIds: string[];
  }) => Promise<CustomWineList>;
  onUpdateWineListMetadata: (
    listId: string,
    input: { name: string; description?: string }
  ) => Promise<void>;
  onSetWineListProducts: (
    listId: string,
    nextWineIds: string[],
    currentWineIds: string[]
  ) => Promise<void>;
  onAddWinesToList: (
    listId: string,
    wineIdsToAdd: string[],
    existingWineIds: string[]
  ) => Promise<number>;
  onRemoveWineFromList: (listId: string, wineId: string) => Promise<void>;
  onDeleteWineList: (listId: string, memberWineIds: string[]) => Promise<void>;
  onExportList: (listId: string | null) => void;
  onOpenBackups?: () => void;
  publishedCatalog?: PublicCatalogSummary | null;
  onOpenPublishCatalog?: (initialListId?: string) => void;
  onOpenAdminSettings?: () => void;
  loading: boolean;
  backgroundJobs?: BackgroundScanJob[];
  backgroundStats?: BackgroundJobStats;
  onResolveDuplicateJob?: (
    jobId: string,
    decision: "add_new" | "merge_existing"
  ) => void;
  onReviewDuplicateJob?: (jobId: string) => void;
  onResolveGlobalJob?: (
    jobId: string,
    decision: "incorporate_with_price" | "incorporate_without_price" | "keep_scanned"
  ) => void;
  onReviewGlobalJob?: (jobId: string) => void;
  onRetryJob?: (jobId: string) => void;
  onRetryAllErrorJobs?: () => void;
  onManualLoadJob?: (job: BackgroundScanJob) => void;
  onDismissJob?: (jobId: string) => void;
  onClearFinishedJobs?: () => void;
  onUpdateWine: (wine: WineItem) => void;
  onBatchUpdatePrices?: (
    updates: Array<{ wineId: string; precio: number | null }>
  ) => Promise<number>;
  onDeleteWine?: (id: string) => void;
  onClearAll?: () => void;
  onSelectWine: (wine: WineItem, options?: { openImagePicker?: boolean }) => void;
  onGoToScanner: () => void;
  onOpenListImport?: () => void;
  onOpenGlobalCatalog?: () => void;
  listImportStatus?: {
    isRunning: boolean;
    done: number;
    total: number;
    fileName: string;
  };
  readOnlyEmployee?: boolean;
  operatorName?: string;
  promotions?: PromotionRule[];
  pendingPricingFocusIds?: string[];
  onClearPendingPricingFocus?: () => void;
  openPendingWizardToken?: number;
}

const DISCONTINUED_TAB_ID = "__discontinued__";

const PRIORITY_CATEGORY_ORDER = [
  "Tinto",
  "Blanco",
  "Rosado",
  "Espumante",
  "Dulce",
  "Vermut",
  "Aperitivo",
  "Cerveza",
  "Whisky",
  "Gin",
  "Vodka",
  "Ron",
];

function DesktopMoneyInput({
  value,
  ariaLabel,
  placeholder,
  disabled = false,
  highlighted = false,
  tone = "neutral",
  onCommit,
}: {
  value: number | null | undefined;
  ariaLabel: string;
  placeholder: string;
  disabled?: boolean;
  highlighted?: boolean;
  tone?: "neutral" | "retail";
  onCommit: (nextValue: number | null) => void;
}) {
  const numericVal =
    value !== undefined && value !== null && Number.isFinite(value)
      ? Math.round(value)
      : null;
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(numericVal !== null ? String(numericVal) : "");

  const displayValue = focused
    ? draft
    : numericVal !== null
      ? String(numericVal)
      : "";

  const commit = () => {
    setFocused(false);
    const trimmed = draft.trim();
    if (!trimmed) {
      if (numericVal !== null) onCommit(null);
      return;
    }
    const parsed = Math.max(0, Math.round(Number(trimmed)));
    if (Number.isFinite(parsed) && parsed !== numericVal) {
      onCommit(parsed);
    }
  };

  return (
    <div className="relative w-full">
      <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] font-mono text-[#6E655F] pointer-events-none">
        $
      </span>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        step={1}
        disabled={disabled}
        value={displayValue}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onFocus={(e) => {
          setDraft(numericVal !== null ? String(numericVal) : "");
          setFocused(true);
          e.currentTarget.select();
        }}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            setDraft(numericVal !== null ? String(numericVal) : "");
            setFocused(false);
            e.currentTarget.blur();
          }
        }}
        onBlur={commit}
        className={`w-full text-right pl-5 pr-2 py-1 rounded-lg border font-mono tabular-nums text-xs font-semibold select-text transition-all focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed ${
          highlighted
            ? "border-[#1E6B43] bg-[#EAF5EE]/65 ring-2 ring-[#1E6B43]/30 text-[#1E6B43]"
            : tone === "retail"
              ? "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] focus:border-[#7A1C2E] focus:bg-white"
              : "border-[#E6DFD5] bg-[#FAF8F5] text-[#4B443F] focus:border-[#7A1C2E] focus:bg-white"
        }`}
      />
    </div>
  );
}

function InlineUnitPriceEditor({
  wine,
  subtotal,
  variant,
  onCommit,
}: {
  wine: WineItem;
  subtotal?: number | null;
  variant: "mobile" | "grid";
  onCommit: (nextPrice: number | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  const startEditing = () => {
    setDraft(wine.precio !== null ? String(wine.precio) : "");
    setEditing(true);
  };

  const cancel = () => {
    setEditing(false);
  };

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (!trimmed) {
      if (wine.precio !== null) onCommit(null);
      return;
    }
    const parsed = Math.max(0, Math.round(Number(trimmed)));
    if (Number.isFinite(parsed) && parsed !== wine.precio) {
      onCommit(parsed);
    }
  };

  if (editing) {
    return (
      <div
        className={`flex items-center gap-1.5 ${
          variant === "mobile" ? "justify-end flex-1 min-w-[184px]" : "justify-start"
        }`}
      >
        <div className="relative flex items-center">
          <span className="absolute left-2.5 text-xs font-mono font-semibold text-[#6E655F] pointer-events-none">
            $
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            autoFocus
            value={draft}
            placeholder="0"
            aria-label={`Nuevo precio unitario de ${wine.nombre}`}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                cancel();
              }
            }}
            onBlur={commit}
            className="w-24 sm:w-28 min-h-[44px] pl-6 pr-2 rounded-xl border border-[#7A1C2E] bg-[#FAF8F5] text-right font-mono tabular-nums text-sm font-semibold text-[#171412] select-text focus:outline-none"
          />
        </div>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={commit}
          aria-label="Guardar precio unitario"
          className="min-h-[44px] min-w-[44px] rounded-xl bg-[#7A1C2E] text-white flex items-center justify-center hover:bg-[#9E2A3F] transition-colors shrink-0"
        >
          <Check className="w-4 h-4" />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={cancel}
          aria-label="Cancelar edición de precio"
          className="min-h-[44px] min-w-[44px] rounded-xl border border-[#E6DFD5] bg-white text-[#6E655F] flex items-center justify-center hover:bg-[#F2EEE8] transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  if (variant === "grid") {
    return (
      <button
        type="button"
        onClick={startEditing}
        aria-label={`Editar precio unitario de ${wine.nombre}`}
        className="min-h-[40px] px-2 -ml-2 rounded-lg hover:bg-[#FAF8F5] active:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 text-sm font-mono font-semibold tabular-nums text-[#171412]"
      >
        <span>{formatARS(wine.precio)}</span>
        <Pencil className="w-3 h-3 text-[#7A1C2E]/80 shrink-0" />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={startEditing}
      aria-label={`Editar precio unitario de ${wine.nombre}`}
      className="min-h-[44px] px-2.5 py-1 -mr-1.5 rounded-xl hover:bg-[#FAF8F5] active:bg-[#F2EEE8] transition-colors text-right flex flex-col items-end justify-center"
    >
      <span className="text-sm font-mono font-semibold tabular-nums text-[#7A1C2E]">
        {formatARS(subtotal ?? null)}
      </span>
      <span className="text-[11px] font-mono tabular-nums text-[#6E655F] inline-flex items-center gap-1">
        <span>Unit: {formatARS(wine.precio)}</span>
        <Pencil className="w-3 h-3 text-[#7A1C2E]/80 shrink-0" />
      </span>
    </button>
  );
}

export default function InventoryView({
  wines,
  suppliers = [],
  customLists,
  activeListId,
  onSelectActiveList,
  onCreateWineList,
  onUpdateWineListMetadata,
  onSetWineListProducts,
  onAddWinesToList,
  onDeleteWineList,
  onExportList,
  publishedCatalog = null,
  onOpenPublishCatalog,
  loading,
  backgroundJobs = [],
  backgroundStats,
  onResolveDuplicateJob,
  onReviewDuplicateJob,
  onResolveGlobalJob,
  onReviewGlobalJob,
  onRetryJob,
  onRetryAllErrorJobs,
  onManualLoadJob,
  onDismissJob,
  onClearFinishedJobs,
  onUpdateWine,
  onBatchUpdatePrices,
  onSelectWine,
  onGoToScanner,
  onOpenListImport,
  onOpenGlobalCatalog,
  listImportStatus,
  readOnlyEmployee = false,
  operatorName = "Operador",
  promotions = [],
  pendingPricingFocusIds = [],
  onClearPendingPricingFocus,
  openPendingWizardToken = 0,
}: InventoryViewProps) {
  const [search, setSearch] = useState("");
  const [wineryFilter, setWineryFilter] = useState<string>("all");
  const [varietalFilter, setVarietalFilter] = useState<string>("all");
  const [supplierFilter, setSupplierFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<"Todos" | WineCategory>("Todos");
  const [onlyMissingPrice, setOnlyMissingPrice] = useState(false);
  const [onlyOutOfStock, setOnlyOutOfStock] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>("recent");
  const [viewMode, setViewMode] = useState<"table" | "grid">("table");
  const [showDiscontinued, setShowDiscontinued] = useState(false);
  const [showToolsHelp, setShowToolsHelp] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    running: boolean;
    done: number;
    total: number;
  }>({ running: false, done: 0, total: 0 });

  // Soft-delete modal & inline audit feedback
  const [pendingSoftDeleteWine, setPendingSoftDeleteWine] = useState<WineItem | null>(null);
  const [highlightedCell, setHighlightedCell] = useState<{
    key: string;
    at: number;
  } | null>(null);
  const [auditToast, setAuditToast] = useState<string | null>(null);
  const auditToastTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Custom list selection & editing state
  const [selectionMode, setSelectionMode] = useState<"create" | "edit" | null>(null);
  const [editingListId, setEditingListId] = useState<string | null>(null);
  const [selectedWineIds, setSelectedWineIds] = useState<Set<string>>(() => new Set());
  const [createTargetMode, setCreateTargetMode] = useState<"new" | "existing">("new");
  const [targetExistingListId, setTargetExistingListId] = useState<string>("");
  const [newListName, setNewListName] = useState("");
  const [newListDescription, setNewListDescription] = useState("");
  const [savingList, setSavingList] = useState(false);
  const [listActionFeedback, setListActionFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const [renamingList, setRenamingList] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameDescDraft, setRenameDescDraft] = useState("");
  const [confirmDeleteList, setConfirmDeleteList] = useState(false);
  const [catalogLinkCopied, setCatalogLinkCopied] = useState(false);

  // Quick inline price edit mode ("Edición rápida")
  const [quickPriceEditMode, setQuickPriceEditMode] = useState(false);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [savingQuickPrices, setSavingQuickPrices] = useState(false);
  const [quickPriceFeedback, setQuickPriceFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);
  const desktopQuickInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const mobileQuickInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());

  // 1-by-1 Guided Pricing & Metadata Assistant
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardQueueIds, setWizardQueueIds] = useState<string[]>([]);
  const [wizardIndex, setWizardIndex] = useState(0);
  const [wizardNombre, setWizardNombre] = useState("");
  const [wizardBodega, setWizardBodega] = useState("");
  const [wizardVarietal, setWizardVarietal] = useState("");
  const [wizardVolumen, setWizardVolumen] = useState("");
  const [wizardBarcode, setWizardBarcode] = useState("");
  const [wizardStock, setWizardStock] = useState("1");
  const [wizardCost, setWizardCost] = useState("");
  const [wizardMargin, setWizardMargin] = useState("50");
  const [wizardRetail, setWizardRetail] = useState("");
  const [wizardWholesale, setWizardWholesale] = useState("");
  const [wizardSavedCount, setWizardSavedCount] = useState(0);

  const resolvedOperator = (operatorName || "").trim() || "Operador";

  // Smart autofocus on desktop without disrupting mobile keyboard
  useEffect(() => {
    if (typeof window === "undefined" || window.innerWidth < 1024) return;
    const t = window.setTimeout(() => {
      if (
        document.activeElement === document.body ||
        document.activeElement === null
      ) {
        searchInputRef.current?.focus();
      }
    }, 60);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    return () => {
      if (auditToastTimerRef.current) window.clearTimeout(auditToastTimerRef.current);
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const triggerAuditFeedback = (
    cellKey: string | null,
    message = "Cambio guardado en historial"
  ) => {
    if (cellKey) {
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
      setHighlightedCell({ key: cellKey, at: Date.now() });
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedCell(null);
      }, 1800);
    }
    if (auditToastTimerRef.current) window.clearTimeout(auditToastTimerRef.current);
    setAuditToast(message);
    auditToastTimerRef.current = window.setTimeout(() => {
      setAuditToast(null);
    }, 2600);
  };

  const activeInventoryWines = useMemo(
    () => wines.filter((w) => !isWineDiscontinued(w)),
    [wines]
  );
  const discontinuedWines = useMemo(
    () => wines.filter((w) => isWineDiscontinued(w)),
    [wines]
  );

  const catalogPublicPath = getCatalogPublicPath(
    publishedCatalog?.catalogId || DEFAULT_PUBLIC_CATALOG_ID,
    publishedCatalog?.storeName || PUBLIC_STORE_NAME
  );

  const handleCopyCatalogLink = async () => {
    const shareOrigin = getShareableAppOrigin();
    const url = shareOrigin ? `${shareOrigin}${catalogPublicPath}` : catalogPublicPath;
    try {
      await navigator.clipboard.writeText(url);
      setCatalogLinkCopied(true);
      window.setTimeout(() => setCatalogLinkCopied(false), 2500);
    } catch {
      setListActionFeedback({
        type: "err",
        text: `No se pudo copiar automáticamente. El enlace público es: ${url}`,
      });
    }
  };

  const activeCustomList = useMemo(
    () =>
      !showDiscontinued && activeListId !== "all" && activeListId !== DISCONTINUED_TAB_ID
        ? customLists.find((l) => l.id === activeListId) ?? null
        : null,
    [activeListId, customLists, showDiscontinued]
  );

  const editingList = useMemo(
    () =>
      editingListId
        ? customLists.find((l) => l.id === editingListId) ?? null
        : null,
    [customLists, editingListId]
  );

  const activeWineIdSet = useMemo(
    () => new Set(activeInventoryWines.map((w) => w.id)),
    [activeInventoryWines]
  );

  const pendingFocusSet = useMemo(
    () => new Set(pendingPricingFocusIds),
    [pendingPricingFocusIds]
  );

  const scopedWines = useMemo(() => {
    if (showDiscontinued && selectionMode === null) {
      return discontinuedWines;
    }
    let base = activeInventoryWines;
    if (selectionMode === null && activeCustomList) {
      const memberSet = new Set(activeCustomList.wineIds);
      base = base.filter((w) => memberSet.has(w.id));
    }
    if (selectionMode === null && pendingFocusSet.size > 0) {
      const focused = base.filter((w) => pendingFocusSet.has(w.id));
      if (focused.length > 0) {
        return focused;
      }
    }
    return base;
  }, [
    activeCustomList,
    activeInventoryWines,
    discontinuedWines,
    pendingFocusSet,
    selectionMode,
    showDiscontinued,
  ]);

  const supplierNameById = useMemo(
    () => new Map(suppliers.map((s) => [s.id, s.name])),
    [suppliers]
  );

  const getWineSupplierNames = (wine: WineItem): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const id of wine.supplierIds ?? []) {
      const live = supplierNameById.get(id);
      if (live && !seen.has(live)) {
        seen.add(live);
        out.push(live);
      }
    }
    for (const n of wine.supplierNames ?? []) {
      const clean = n.trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
    return out;
  };

  const filterOptions = useMemo(() => {
    const wineries = Array.from(
      new Set(scopedWines.map((w) => w.bodega.trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, "es"));
    const varietalSet = new Set<string>();
    for (const w of scopedWines) {
      if (w.varietal.trim()) varietalSet.add(w.varietal.trim());
      if (Array.isArray(w.variants)) {
        for (const v of w.variants) {
          if (v.label.trim()) varietalSet.add(v.label.trim());
        }
      }
    }
    const varietals = Array.from(varietalSet).sort((a, b) =>
      a.localeCompare(b, "es")
    );
    const supEntries = new Map<string, string>();
    for (const s of suppliers) {
      supEntries.set(s.id, s.name);
    }
    for (const w of scopedWines) {
      for (const n of w.supplierNames ?? []) {
        const clean = n.trim();
        if (clean && !Array.from(supEntries.values()).includes(clean)) {
          supEntries.set(clean, clean);
        }
      }
    }
    const suppliersList = Array.from(supEntries.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, "es"));

    return { wineries, varietals, suppliersList };
  }, [scopedWines, suppliers]);

  const filterTypes = useMemo<Array<"Todos" | WineCategory>>(() => {
    const available = getAvailableArticleCategories(scopedWines);
    const set = new Set<string>([...PRIORITY_CATEGORY_ORDER, ...available]);
    const ordered = [
      ...PRIORITY_CATEGORY_ORDER.filter((c) => set.has(c)),
      ...Array.from(set).filter((c) => !PRIORITY_CATEGORY_ORDER.includes(c)),
    ];
    return ["Todos", ...ordered];
  }, [scopedWines]);

  const metrics = useMemo(() => {
    const totalBottles = scopedWines.reduce((acc, w) => acc + w.cantidad, 0);
    const totalValue = scopedWines.reduce(
      (acc, w) => acc + (w.precio ?? 0) * w.cantidad,
      0
    );
    const uniqueWineries = new Set(
      scopedWines.map((w) => w.bodega.trim().toLowerCase()).filter(Boolean)
    ).size;
    const missingPrices = scopedWines.filter((w) => w.precio === null).length;
    const outOfStockCount = scopedWines.filter(
      (w) =>
        Boolean(w.outOfStock) ||
        w.cantidad <= 0 ||
        Boolean(w.variants?.some((v) => v.outOfStock))
    ).length;
    return {
      uniqueLabels: scopedWines.length,
      totalBottles,
      totalValue,
      uniqueWineries,
      missingPrices,
      outOfStockCount,
    };
  }, [scopedWines]);

  const filteredWines = useMemo(() => {
    const list = scopedWines.filter((w) => {
      if (
        typeFilter !== "Todos" &&
        w.tipo !== typeFilter &&
        !w.variants?.some((v) => v.tipo === typeFilter)
      ) {
        return false;
      }
      if (onlyMissingPrice && w.precio !== null) return false;
      if (
        onlyOutOfStock &&
        !w.outOfStock &&
        w.cantidad > 0 &&
        !w.variants?.some((v) => v.outOfStock)
      ) {
        return false;
      }
      if (wineryFilter !== "all" && w.bodega.trim() !== wineryFilter) return false;
      if (
        varietalFilter !== "all" &&
        w.varietal.trim() !== varietalFilter &&
        !w.variants?.some((v) => v.label.trim() === varietalFilter)
      ) {
        return false;
      }
      if (supplierFilter === "__none__") {
        if ((w.supplierIds?.length ?? 0) > 0 || (w.supplierNames?.length ?? 0) > 0) {
          return false;
        }
      } else if (supplierFilter !== "all") {
        const selectedSupName = supplierNameById.get(supplierFilter);
        const hasMatch =
          w.supplierIds?.includes(supplierFilter) ||
          w.supplierNames?.includes(supplierFilter) ||
          (selectedSupName ? w.supplierNames?.includes(selectedSupName) : false);
        if (!hasMatch) return false;
      }
      return matchesWineSearch(w, search);
    });

    return [...list].sort((a, b) => {
      if (sortBy === "price_desc") return (b.precio ?? -1) - (a.precio ?? -1);
      if (sortBy === "price_asc") return (a.precio ?? 1e12) - (b.precio ?? 1e12);
      if (sortBy === "winery_asc") return a.bodega.localeCompare(b.bodega, "es");
      if (sortBy === "name_asc") return a.nombre.localeCompare(b.nombre, "es");
      return new Date(b.scannedAt).getTime() - new Date(a.scannedAt).getTime();
    });
  }, [
    onlyMissingPrice,
    onlyOutOfStock,
    scopedWines,
    search,
    sortBy,
    supplierFilter,
    supplierNameById,
    typeFilter,
    varietalFilter,
    wineryFilter,
  ]);

  const startCreateListMode = () => {
    setShowDiscontinued(false);
    setQuickPriceEditMode(false);
    setPriceDrafts({});
    setQuickPriceFeedback(null);
    setListActionFeedback(null);
    setSelectionMode("create");
    setEditingListId(null);
    setSelectedWineIds(new Set());
    setCreateTargetMode("new");
    setTargetExistingListId(customLists[0]?.id || "");
    setNewListName("");
    setNewListDescription("");
    setRenamingList(false);
    setConfirmDeleteList(false);
  };

  const startEditListMode = (list: CustomWineList) => {
    setShowDiscontinued(false);
    setQuickPriceEditMode(false);
    setPriceDrafts({});
    setQuickPriceFeedback(null);
    setListActionFeedback(null);
    setSelectionMode("edit");
    setEditingListId(list.id);
    setSelectedWineIds(
      new Set(list.wineIds.filter((id) => activeWineIdSet.has(id)))
    );
    setRenamingList(false);
    setConfirmDeleteList(false);
  };

  const cancelSelectionMode = () => {
    setSelectionMode(null);
    setEditingListId(null);
    setSelectedWineIds(new Set());
    setListActionFeedback(null);
  };

  const winesById = useMemo(
    () => new Map(wines.map((w) => [w.id, w])),
    [wines]
  );

  const incompleteScopedWines = useMemo(
    () =>
      scopedWines.filter(
        (w) =>
          w.precio === null ||
          w.costo === null ||
          !w.codigoBarra?.trim() ||
          pendingFocusSet.has(w.id)
      ),
    [pendingFocusSet, scopedWines]
  );

  const hydrateWizardDraftFromWine = (target: WineItem | undefined) => {
    if (!target) return;
    setWizardNombre(target.nombre || "");
    setWizardBodega(target.bodega || "");
    setWizardVarietal(target.varietal || "");
    setWizardVolumen(target.volumen || "750 ml");
    setWizardBarcode(target.codigoBarra || "");
    setWizardStock(String(Math.max(0, Math.round(target.cantidad || 0))));
    setWizardCost(
      target.costo !== null && target.costo !== undefined ? String(target.costo) : ""
    );
    setWizardMargin(
      target.markupValue !== null && target.markupValue !== undefined
        ? String(target.markupValue)
        : "50"
    );
    setWizardRetail(
      target.precio !== null && target.precio !== undefined
        ? String(target.precio)
        : ""
    );
    setWizardWholesale(
      target.precioMayorista !== null && target.precioMayorista !== undefined
        ? String(target.precioMayorista)
        : ""
    );
  };

  const openOneByOneWizard = (customIds?: string[]) => {
    const queue =
      customIds && customIds.length > 0
        ? customIds.filter((id) => winesById.has(id))
        : (incompleteScopedWines.length > 0 ? incompleteScopedWines : filteredWines).map(
            (w) => w.id
          );
    if (queue.length === 0) return;
    setWizardQueueIds(queue);
    setWizardIndex(0);
    setWizardSavedCount(0);
    hydrateWizardDraftFromWine(winesById.get(queue[0]));
    setWizardOpen(true);
  };

  useEffect(() => {
    if (openPendingWizardToken > 0 && pendingPricingFocusIds.length > 0 && !readOnlyEmployee) {
      const validIds = pendingPricingFocusIds.filter((id) => winesById.has(id));
      if (validIds.length > 0) {
        setWizardQueueIds(validIds);
        setWizardIndex(0);
        setWizardSavedCount(0);
        hydrateWizardDraftFromWine(winesById.get(validIds[0]));
        setWizardOpen(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPendingWizardToken]);

  const activeWizardWine = wizardOpen
    ? winesById.get(wizardQueueIds[wizardIndex] ?? "") ?? null
    : null;

  const moveWizardToIndex = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= wizardQueueIds.length) {
      setWizardOpen(false);
      return;
    }
    setWizardIndex(nextIdx);
    hydrateWizardDraftFromWine(winesById.get(wizardQueueIds[nextIdx]));
  };

  const handleWizardCostOrMarginChange = (nextCostStr: string, nextMarginStr: string) => {
    setWizardCost(nextCostStr);
    setWizardMargin(nextMarginStr);
    const parsedCost = nextCostStr.trim() ? Number(nextCostStr) : NaN;
    const parsedMargin = nextMarginStr.trim() ? Number(nextMarginStr) : NaN;
    if (
      Number.isFinite(parsedCost) &&
      parsedCost > 0 &&
      Number.isFinite(parsedMargin) &&
      parsedMargin >= 0
    ) {
      const calc = computePriceFromCostAndMarkup(
        parsedCost,
        "percent",
        parsedMargin
      );
      if (calc !== null) {
        setWizardRetail(String(calc));
      }
    }
  };

  const handleWizardSaveAndNext = () => {
    if (!activeWizardWine) return;
    const parsedCost = wizardCost.trim()
      ? Math.max(0, Math.round(Number(wizardCost) * 100) / 100)
      : null;
    const parsedMargin = wizardMargin.trim()
      ? Math.max(0, Math.round(Number(wizardMargin) * 100) / 100)
      : activeWizardWine.markupValue ?? 50;
    const parsedRetail = wizardRetail.trim()
      ? Math.max(0, Math.round(Number(wizardRetail)))
      : null;
    const parsedWholesale = wizardWholesale.trim()
      ? Math.max(0, Math.round(Number(wizardWholesale)))
      : null;
    const parsedStock = Math.min(
      100_000,
      Math.max(0, Math.round(Number(wizardStock) || 0))
    );
    const cleanBarcode = normalizeBarcode(wizardBarcode);

    let nextHistorial = activeWizardWine.historialCambios;
    if (activeWizardWine.cantidad !== parsedStock) {
      nextHistorial = appendWineChangeHistory(nextHistorial, {
        tipo: parsedStock === 0 ? "sin_stock" : "stock",
        valorAnterior: activeWizardWine.cantidad,
        valorNuevo: parsedStock,
        origen: "Asistente 1 a 1",
        usuario: resolvedOperator,
      });
    }
    if ((activeWizardWine.costo ?? null) !== parsedCost) {
      nextHistorial = appendWineChangeHistory(nextHistorial, {
        tipo: "costo",
        valorAnterior: activeWizardWine.costo ?? null,
        valorNuevo: parsedCost,
        origen: "Asistente 1 a 1",
        usuario: resolvedOperator,
      });
    }
    if ((activeWizardWine.precio ?? null) !== parsedRetail) {
      nextHistorial = appendWineChangeHistory(nextHistorial, {
        tipo: "precio_venta",
        valorAnterior: activeWizardWine.precio ?? null,
        valorNuevo: parsedRetail,
        origen: "Asistente 1 a 1",
        usuario: resolvedOperator,
      });
    }

    const nextCandidate: WineItem = {
      ...activeWizardWine,
      nombre: wizardNombre.trim() || activeWizardWine.nombre,
      bodega: wizardBodega.trim(),
      varietal: wizardVarietal.trim(),
      volumen: wizardVolumen.trim() || activeWizardWine.volumen || "750 ml",
      codigoBarra: cleanBarcode,
      cantidad: parsedStock,
      outOfStock: parsedStock === 0,
      costo: Number.isFinite(parsedCost ?? NaN) ? parsedCost : null,
      markupMode: "percent",
      markupValue: Number.isFinite(parsedMargin) ? parsedMargin : 50,
      precio: Number.isFinite(parsedRetail ?? NaN) ? parsedRetail : null,
      precioMayorista: Number.isFinite(parsedWholesale ?? NaN)
        ? parsedWholesale
        : null,
      fuentePrecio:
        parsedRetail !== null
          ? activeWizardWine.fuentePrecio && activeWizardWine.precio === parsedRetail
            ? activeWizardWine.fuentePrecio
            : "Asistente 1 a 1"
          : "",
      historialCambios: nextHistorial,
      updatedAt: new Date().toISOString(),
    };

    const withHistory = appendWinePriceHistoryIfChanged(
      activeWizardWine,
      nextCandidate,
      "Asistente 1 a 1"
    );
    onUpdateWine(withHistory);
    setWizardSavedCount((c) => c + 1);

    if (wizardIndex + 1 < wizardQueueIds.length) {
      moveWizardToIndex(wizardIndex + 1);
    } else {
      setWizardOpen(false);
      setQuickPriceFeedback({
        type: "ok",
        text: `Asistente finalizado: se actualizaron ${wizardSavedCount + 1} producto(s) uno por uno.`,
      });
    }
  };

  // Inline audit-logged mutations
  const commitStockDelta = (wine: WineItem, nextQty: number) => {
    if (readOnlyEmployee) return;
    const clamped = Math.max(0, Math.min(100_000, Math.round(nextQty)));
    if (clamped === wine.cantidad) return;
    const nextHistorial = appendWineChangeHistory(wine.historialCambios, {
      tipo: clamped === 0 ? "sin_stock" : "stock",
      valorAnterior: wine.cantidad,
      valorNuevo: clamped,
      origen: "Panel Inventario",
      usuario: resolvedOperator,
    });
    onUpdateWine({
      ...wine,
      cantidad: clamped,
      outOfStock: clamped === 0 ? true : wine.cantidad === 0 && clamped > 0 ? false : Boolean(wine.outOfStock),
      historialCambios: nextHistorial,
      updatedAt: new Date().toISOString(),
    });
    triggerAuditFeedback(`stock:${wine.id}`);
  };

  const commitInlineCost = (wine: WineItem, nextCost: number | null) => {
    if (readOnlyEmployee) return;
    const prevCost =
      wine.costo !== undefined && wine.costo !== null && Number.isFinite(wine.costo)
        ? Math.round(wine.costo)
        : null;
    if (prevCost === nextCost) return;
    const nextHistorial = appendWineChangeHistory(wine.historialCambios, {
      tipo: "costo",
      valorAnterior: prevCost,
      valorNuevo: nextCost,
      origen: "Panel Inventario",
      usuario: resolvedOperator,
    });
    const nextWine = appendWinePriceHistoryIfChanged(
      wine,
      {
        ...wine,
        costo: nextCost,
        historialCambios: nextHistorial,
        updatedAt: new Date().toISOString(),
      },
      "Panel Inventario (Costo)"
    );
    onUpdateWine(nextWine);
    triggerAuditFeedback(`costo:${wine.id}`);
  };

  const commitInlineRetailPrice = (
    wine: WineItem,
    nextPrice: number | null,
    origen = "Panel Inventario"
  ) => {
    if (readOnlyEmployee) return;
    const prevPrice =
      wine.precio !== undefined && wine.precio !== null && Number.isFinite(wine.precio)
        ? Math.round(wine.precio)
        : null;
    if (prevPrice === nextPrice) return;
    const nextHistorial = appendWineChangeHistory(wine.historialCambios, {
      tipo: "precio_venta",
      valorAnterior: prevPrice,
      valorNuevo: nextPrice,
      origen,
      usuario: resolvedOperator,
    });
    const nextWine = appendWinePriceHistoryIfChanged(
      wine,
      {
        ...wine,
        precio: nextPrice,
        fuentePrecio: nextPrice !== null ? wine.fuentePrecio || "Manual" : "",
        historialCambios: nextHistorial,
        updatedAt: new Date().toISOString(),
      },
      origen
    );
    onUpdateWine(nextWine);
    triggerAuditFeedback(`precio:${wine.id}`);
  };

  const handleMarkOutOfStockOneClick = (wine: WineItem) => {
    if (readOnlyEmployee) return;
    const currentlyOut = Boolean(wine.outOfStock) || wine.cantidad <= 0;
    if (currentlyOut) {
      // Restock back to 1 unit when already out of stock
      const nextHistorial = appendWineChangeHistory(wine.historialCambios, {
        tipo: "stock",
        valorAnterior: wine.cantidad,
        valorNuevo: 1,
        origen: "Panel Inventario",
        usuario: resolvedOperator,
      });
      onUpdateWine({
        ...wine,
        cantidad: 1,
        outOfStock: false,
        historialCambios: nextHistorial,
        updatedAt: new Date().toISOString(),
      });
      triggerAuditFeedback(`stock:${wine.id}`, "Stock repuesto y guardado en historial");
      return;
    }
    const nextHistorial = appendWineChangeHistory(wine.historialCambios, {
      tipo: "sin_stock",
      valorAnterior: wine.cantidad,
      valorNuevo: 0,
      origen: "Panel Inventario",
      usuario: resolvedOperator,
    });
    onUpdateWine({
      ...wine,
      cantidad: 0,
      outOfStock: true,
      historialCambios: nextHistorial,
      updatedAt: new Date().toISOString(),
    });
    triggerAuditFeedback(`stock:${wine.id}`, "Marcado Sin stock y guardado en historial");
  };

  const handleConfirmSoftDelete = () => {
    if (!pendingSoftDeleteWine || readOnlyEmployee) return;
    const target = pendingSoftDeleteWine;
    const nowIso = new Date().toISOString();
    const nextHistorial = appendWineChangeHistory(target.historialCambios, {
      tipo: "eliminado",
      valorAnterior: "Activo",
      valorNuevo: "Eliminados / No se traen más",
      origen: "Panel Inventario",
      usuario: resolvedOperator,
      fechaHora: nowIso,
    });
    onUpdateWine({
      ...target,
      estado: "eliminado",
      discontinuado: true,
      fechaEliminacion: nowIso,
      historialCambios: nextHistorial,
      updatedAt: nowIso,
    });
    setPendingSoftDeleteWine(null);
    triggerAuditFeedback(null, "Producto movido a Eliminados / No se traen más");
  };

  const handleRestoreWine = (wine: WineItem) => {
    if (readOnlyEmployee) return;
    const nowIso = new Date().toISOString();
    const nextHistorial = appendWineChangeHistory(wine.historialCambios, {
      tipo: "restaurado",
      valorAnterior: "Eliminados / No se traen más",
      valorNuevo: "Activo",
      origen: "Panel Inventario",
      usuario: resolvedOperator,
      fechaHora: nowIso,
    });
    onUpdateWine({
      ...wine,
      estado: "activo",
      discontinuado: false,
      fechaEliminacion: null,
      historialCambios: nextHistorial,
      updatedAt: nowIso,
    });
    triggerAuditFeedback(null, "Producto restaurado al inventario activo");
  };

  const parseDraftPrice = (raw: string): number | null | undefined => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return undefined;
    return Math.min(1_000_000_000, Math.round(parsed));
  };

  const pendingQuickPriceUpdates = useMemo(() => {
    const updates: Array<{
      wineId: string;
      previousPrice: number | null;
      nextPrice: number | null;
      cantidad: number;
    }> = [];
    for (const [wineId, raw] of Object.entries(priceDrafts)) {
      const targetWine = winesById.get(wineId);
      if (!targetWine) continue;
      const parsed = parseDraftPrice(raw);
      if (parsed === undefined) continue;
      if (parsed !== targetWine.precio) {
        updates.push({
          wineId,
          previousPrice: targetWine.precio,
          nextPrice: parsed,
          cantidad: targetWine.cantidad,
        });
      }
    }
    return updates;
  }, [priceDrafts, winesById]);

  const pendingQuickUpdatesById = useMemo(
    () => new Map(pendingQuickPriceUpdates.map((u) => [u.wineId, u])),
    [pendingQuickPriceUpdates]
  );

  const enterQuickPriceEditMode = () => {
    if (selectionMode !== null) {
      cancelSelectionMode();
    }
    setQuickPriceFeedback(null);
    setPriceDrafts({});
    setViewMode("table");
    setQuickPriceEditMode(true);
    window.requestAnimationFrame(() => {
      const firstWine = filteredWines[0];
      if (!firstWine) return;
      const isDesktop = window.innerWidth >= 768;
      const targetEl = (
        isDesktop ? desktopQuickInputRefs.current : mobileQuickInputRefs.current
      ).get(firstWine.id);
      if (targetEl) {
        targetEl.focus();
        targetEl.select();
      }
    });
  };

  const exitQuickPriceEditMode = () => {
    setQuickPriceEditMode(false);
    setPriceDrafts({});
    setQuickPriceFeedback(null);
  };

  const handleQuickDraftChange = (wine: WineItem, nextValue: string) => {
    setPriceDrafts((prev) => {
      const currentOriginal = wine.precio !== null ? String(wine.precio) : "";
      if (nextValue === currentOriginal) {
        if (!Object.prototype.hasOwnProperty.call(prev, wine.id)) return prev;
        const copy = { ...prev };
        delete copy[wine.id];
        return copy;
      }
      return { ...prev, [wine.id]: nextValue };
    });
  };

  const revertSingleQuickPrice = (wineId: string) => {
    setPriceDrafts((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, wineId)) return prev;
      const copy = { ...prev };
      delete copy[wineId];
      return copy;
    });
  };

  const focusAdjacentQuickInput = (
    currentIndex: number,
    delta: 1 | -1,
    platform: "desktop" | "mobile"
  ) => {
    const nextWine = filteredWines[currentIndex + delta];
    if (!nextWine) return;
    const map =
      platform === "desktop"
        ? desktopQuickInputRefs.current
        : mobileQuickInputRefs.current;
    const el = map.get(nextWine.id);
    if (el) {
      el.focus();
      el.select();
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  };

  const handleSaveQuickPrices = async () => {
    if (pendingQuickPriceUpdates.length === 0 || savingQuickPrices) return;
    setSavingQuickPrices(true);
    setQuickPriceFeedback(null);
    const payload = pendingQuickPriceUpdates.map((u) => ({
      wineId: u.wineId,
      precio: u.nextPrice,
    }));

    try {
      let savedCount = payload.length;
      if (onBatchUpdatePrices) {
        savedCount = await onBatchUpdatePrices(payload);
      } else {
        const nowIso = new Date().toISOString();
        for (const item of payload) {
          const w = winesById.get(item.wineId);
          if (!w) continue;
          const nextHistorial = appendWineChangeHistory(w.historialCambios, {
            tipo: "precio_venta",
            valorAnterior: w.precio ?? null,
            valorNuevo: item.precio,
            origen: "Edición rápida en lote",
            usuario: resolvedOperator,
            fechaHora: nowIso,
          });
          const nextWine = appendWinePriceHistoryIfChanged(
            w,
            {
              ...w,
              precio: item.precio,
              fuentePrecio: item.precio !== null ? "Manual" : "",
              historialCambios: nextHistorial,
              updatedAt: nowIso,
            },
            "Edición rápida en lote"
          );
          onUpdateWine(nextWine);
        }
      }
      setQuickPriceEditMode(false);
      setPriceDrafts({});
      setQuickPriceFeedback({
        type: "ok",
        text: `Se actualizaron ${savedCount} precio${savedCount === 1 ? "" : "s"} en lote.`,
      });
      triggerAuditFeedback(null, "Precios actualizados y registrados en historial");
    } catch (err) {
      setQuickPriceFeedback({
        type: "err",
        text:
          err instanceof Error
            ? err.message
            : "No se pudieron guardar los precios. Tus cambios siguen en pantalla para reintentar.",
      });
    } finally {
      setSavingQuickPrices(false);
    }
  };

  const toggleSelectWine = (wineId: string) => {
    setSelectedWineIds((prev) => {
      const next = new Set(prev);
      if (next.has(wineId)) next.delete(wineId);
      else next.add(wineId);
      return next;
    });
  };

  const handleSelectVisibleWines = () => {
    setSelectedWineIds((prev) => {
      const next = new Set(prev);
      for (const w of filteredWines) {
        next.add(w.id);
      }
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedWineIds(new Set());
  };

  const handleCommitSelectionList = async () => {
    if (selectedWineIds.size === 0) return;
    setSavingList(true);
    setListActionFeedback(null);

    try {
      if (selectionMode === "edit" && editingList) {
        const nextIds = Array.from(selectedWineIds);
        await onSetWineListProducts(editingList.id, nextIds, editingList.wineIds);
        onSelectActiveList(editingList.id);
        setSelectionMode(null);
        setEditingListId(null);
        setSelectedWineIds(new Set());
        setListActionFeedback({
          type: "ok",
          text: `Listado «${editingList.name}» actualizado (${nextIds.length} productos).`,
        });
      } else if (selectionMode === "create") {
        if (createTargetMode === "existing" && targetExistingListId) {
          const target = customLists.find((l) => l.id === targetExistingListId);
          if (!target) {
            throw new Error("Elegí un listado válido para agregar productos.");
          }
          const addedCount = await onAddWinesToList(
            target.id,
            Array.from(selectedWineIds),
            target.wineIds
          );
          onSelectActiveList(target.id);
          setSelectionMode(null);
          setSelectedWineIds(new Set());
          setListActionFeedback({
            type: "ok",
            text:
              addedCount === 0
                ? `Los productos seleccionados ya estaban en «${target.name}».`
                : `Se agregaron ${addedCount} producto(s) a «${target.name}».`,
          });
        } else {
          const trimmedName = newListName.trim();
          if (!trimmedName) {
            setListActionFeedback({
              type: "err",
              text: "Ingresá un nombre para guardar el nuevo listado.",
            });
            setSavingList(false);
            return;
          }
          const created = await onCreateWineList({
            name: trimmedName,
            description: newListDescription.trim(),
            wineIds: Array.from(selectedWineIds),
          });
          onSelectActiveList(created.id);
          setSelectionMode(null);
          setSelectedWineIds(new Set());
          setNewListName("");
          setNewListDescription("");
          setListActionFeedback({
            type: "ok",
            text: `Listado «${created.name}» creado (${created.wineIds.length} productos).`,
          });
        }
      }
    } catch (err) {
      setListActionFeedback({
        type: "err",
        text:
          err instanceof Error
            ? err.message
            : "No se pudo guardar el listado en la nube. Tu selección se conservó para reintentar.",
      });
    } finally {
      setSavingList(false);
    }
  };

  const handleSaveRename = async () => {
    if (!activeCustomList) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    setSavingList(true);
    setListActionFeedback(null);
    try {
      await onUpdateWineListMetadata(activeCustomList.id, {
        name: trimmed,
        description: renameDescDraft.trim(),
      });
      setRenamingList(false);
      setListActionFeedback({
        type: "ok",
        text: `Nombre actualizado a «${trimmed}».`,
      });
    } catch {
      setListActionFeedback({
        type: "err",
        text: "No se pudo actualizar el nombre del listado.",
      });
    } finally {
      setSavingList(false);
    }
  };

  const handleConfirmDeleteList = async () => {
    if (!activeCustomList) return;
    setSavingList(true);
    setListActionFeedback(null);
    try {
      const deletedName = activeCustomList.name;
      await onDeleteWineList(activeCustomList.id, activeCustomList.wineIds);
      setConfirmDeleteList(false);
      onSelectActiveList("all");
      setListActionFeedback({
        type: "ok",
        text: `Se eliminó el listado «${deletedName}». Tus productos siguen intactos en el inventario.`,
      });
    } catch {
      setListActionFeedback({
        type: "err",
        text: "No se pudo eliminar el listado.",
      });
    } finally {
      setSavingList(false);
    }
  };

  const hasActiveFilters =
    Boolean(search.trim()) ||
    wineryFilter !== "all" ||
    varietalFilter !== "all" ||
    supplierFilter !== "all" ||
    typeFilter !== "Todos" ||
    onlyMissingPrice ||
    onlyOutOfStock;

  const resetAllFilters = () => {
    setSearch("");
    setWineryFilter("all");
    setVarietalFilter("all");
    setSupplierFilter("all");
    setTypeFilter("Todos");
    setOnlyMissingPrice(false);
    setOnlyOutOfStock(false);
  };

  const handleToggleVariantOutOfStock = (wine: WineItem, variantId: string) => {
    if (readOnlyEmployee) return;
    if (!wine.variants || wine.variants.length === 0) return;
    const nextVariants = wine.variants.map((v) =>
      v.id === variantId ? { ...v, outOfStock: !v.outOfStock } : v
    );
    onUpdateWine({
      ...wine,
      variants: nextVariants,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleBatchEnrich = async () => {
    const targets = activeInventoryWines.filter((w) => w.precio === null || !w.enriched);
    if (targets.length === 0) return;

    setBatchProgress({ running: true, done: 0, total: targets.length });

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      try {
        const query = [target.bodega, target.nombre, target.varietal]
          .filter(Boolean)
          .join(" ")
          .trim();
        const enrichParams = {
          query,
          nombre: target.nombre,
          bodega: target.bodega,
          varietal: target.varietal,
          region: target.region,
          fast: true,
        };
        const data = await fetchEnrichWithCache(enrichParams);
        const best = data.bestMatch ?? data.matches?.[0] ?? null;
        if (best) {
          let storeImg = target.storeImageDataUrl;
          if (!storeImg) {
            if (data.cachedImageDataUrl) {
              storeImg = data.cachedImageDataUrl;
            } else if (best.imagenUrl) {
              const downloaded = await fetchProxiedImageAsDataUrl(best.imagenUrl);
              if (downloaded) {
                storeImg = downloaded;
                void attachCachedImageToEnrichCache(
                  enrichParams,
                  best.imagenUrl,
                  downloaded
                );
              }
            }
          }
          onUpdateWine({
            ...target,
            bodega: target.bodega || best.bodega || "",
            varietal: target.varietal || best.varietal || "",
            precio: target.precio ?? best.precio ?? null,
            fuentePrecio: target.precio ? target.fuentePrecio : best.fuente,
            productoUrl: target.productoUrl || best.productoUrl || "",
            storeImageUrl: target.storeImageUrl || best.imagenUrl || "",
            storeImageDataUrl: storeImg,
            enriched: true,
            updatedAt: new Date().toISOString(),
          });
        }
      } catch {
        // Continue batch gracefully
      }
      setBatchProgress({ running: true, done: i + 1, total: targets.length });
    }

    setBatchProgress({ running: false, done: 0, total: 0 });
  };

  const visibleBackgroundJobs = useMemo(
    () =>
      backgroundJobs.filter(
        (j) =>
          j.status === "queued" ||
          j.status === "scanning" ||
          j.status === "enriching" ||
          j.status === "confirm_duplicate" ||
          j.status === "confirm_global" ||
          j.status === "error"
      ),
    [backgroundJobs]
  );

  const confirmDuplicateCount = backgroundStats?.confirmDuplicate ?? 0;
  const confirmGlobalCount = backgroundStats?.confirmGlobal ?? 0;
  const totalConfirmCount = confirmDuplicateCount + confirmGlobalCount;

  const backgroundStatusBanner =
    visibleBackgroundJobs.length > 0 ? (
      <div className="shrink-0 bg-white border border-[#E6DFD5] rounded-2xl p-3 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {totalConfirmCount > 0 ? (
              <AlertTriangle className="w-4 h-4 text-[#B45309] shrink-0" />
            ) : (backgroundStats?.inProgress ?? 0) > 0 ? (
              <RefreshCw className="w-4 h-4 animate-spin text-[#7A1C2E] shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#B91C1C] shrink-0" />
            )}
            <p className="text-xs font-semibold text-[#171412] tabular-nums">
              {totalConfirmCount > 0
                ? `${totalConfirmCount} etiqueta${totalConfirmCount === 1 ? "" : "s"} requiere confirmación`
                : (backgroundStats?.inProgress ?? 0) > 0
                  ? `Procesando ${backgroundStats?.inProgress} foto(s) en segundo plano`
                  : `${backgroundStats?.error ?? 0} foto(s) sin reconocer`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(backgroundStats?.error ?? 0) > 1 && onRetryAllErrorJobs && (
              <button
                type="button"
                onClick={onRetryAllErrorJobs}
                className="min-h-[30px] px-2.5 rounded-lg border border-[#7A1C2E]/30 bg-[#7A1C2E]/[0.06] text-[11px] font-semibold text-[#7A1C2E] hover:bg-[#7A1C2E]/10 inline-flex items-center gap-1 whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reintentar todas</span>
              </button>
            )}
            <button
              type="button"
              onClick={onGoToScanner}
              className="min-h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-[11px] font-medium text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Camera className="w-3 h-3" />
              <span>Seguir sacando fotos</span>
            </button>
            {(backgroundStats?.inProgress ?? 0) === 0 &&
              totalConfirmCount === 0 &&
              onClearFinishedJobs && (
                <button
                  type="button"
                  onClick={onClearFinishedJobs}
                  className="min-h-[30px] px-2 rounded-lg text-[11px] font-medium text-[#6E655F] hover:text-[#171412]"
                >
                  Ocultar
                </button>
              )}
          </div>
        </div>

        <div className="flex gap-2 overflow-x-auto pb-0.5">
          {visibleBackgroundJobs.map((job) =>
            job.status === "confirm_global" ? (
              <div
                key={job.id}
                className="flex flex-col gap-1.5 px-2.5 py-2 rounded-xl border border-[#2E7D32]/40 bg-[#F4F9F6] shrink-0 min-w-[250px] max-w-[320px]"
              >
                <div className="flex items-center gap-2">
                  <img
                    src={job.globalPrompt?.globalProduct.imageDataUrl || job.imageDataUrl}
                    alt={job.title || "Encontrado en Base Global"}
                    className="w-9 h-9 rounded-lg object-cover border border-[#2E7D32]/30 shrink-0 bg-white"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#171412] truncate">
                      {job.title || "Ficha en Base Global"}
                    </p>
                    <p className="text-[11px] text-[#1E6B43] truncate">
                      {job.subtitle ? `${job.subtitle} · ` : ""}Base Global
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {onResolveGlobalJob && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onResolveGlobalJob(job.id, "incorporate_with_price")
                        }
                        className="min-h-[28px] flex-1 px-2 rounded-lg bg-[#1E6B43] text-white text-[11px] font-semibold hover:bg-[#175534]"
                      >
                        Con precio
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onResolveGlobalJob(job.id, "incorporate_without_price")
                        }
                        className="min-h-[28px] px-2 rounded-lg border border-[#2E7D32]/30 bg-white text-[11px] font-medium text-[#1E6B43]"
                      >
                        Sin precio
                      </button>
                    </>
                  )}
                  {onReviewGlobalJob && (
                    <button
                      type="button"
                      onClick={() => onReviewGlobalJob(job.id)}
                      className="min-h-[28px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-[11px] text-[#6E655F]"
                    >
                      Ver
                    </button>
                  )}
                </div>
              </div>
            ) : job.status === "confirm_duplicate" ? (
              <div
                key={job.id}
                className="flex flex-col gap-1.5 px-2.5 py-2 rounded-xl border border-[#F59E0B]/50 bg-[#FFFBEB] shrink-0 min-w-[250px] max-w-[320px]"
              >
                <div className="flex items-center gap-2">
                  <img
                    src={job.imageDataUrl}
                    alt={job.title || "Coincidencia"}
                    className="w-9 h-9 rounded-lg object-cover border border-[#F59E0B]/40 shrink-0 bg-white"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#171412] truncate">
                      {job.title || "Posible duplicado"}
                    </p>
                    <p className="text-[11px] text-[#B45309] truncate">
                      Ya existe en tu cava
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {onResolveDuplicateJob && (
                    <>
                      <button
                        type="button"
                        onClick={() => onResolveDuplicateJob(job.id, "merge_existing")}
                        className="min-h-[28px] flex-1 px-2 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-semibold"
                      >
                        Sumar stock
                      </button>
                      <button
                        type="button"
                        onClick={() => onResolveDuplicateJob(job.id, "add_new")}
                        className="min-h-[28px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-medium text-[#171412]"
                      >
                        Nuevo
                      </button>
                    </>
                  )}
                  {onReviewDuplicateJob && (
                    <button
                      type="button"
                      onClick={() => onReviewDuplicateJob(job.id)}
                      className="min-h-[28px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-[11px] text-[#6E655F]"
                    >
                      Ver
                    </button>
                  )}
                </div>
              </div>
            ) : job.status === "error" ? (
              <div
                key={job.id}
                className="flex flex-col gap-1.5 px-2.5 py-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] shrink-0 min-w-[240px] max-w-[300px]"
              >
                <div className="flex items-center gap-2">
                  <img
                    src={job.imageDataUrl}
                    alt={job.title || "Error"}
                    className="w-9 h-9 rounded-lg object-cover border border-[#FECACA] shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#171412] truncate">
                      {job.title || "Foto capturada"}
                    </p>
                    <p className="text-[11px] text-[#B91C1C] truncate">
                      {job.errorMessage || "No se pudo leer"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {onManualLoadJob && (
                    <button
                      type="button"
                      onClick={() => onManualLoadJob(job)}
                      className="min-h-[28px] flex-1 px-2 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-semibold"
                    >
                      Cargar manual
                    </button>
                  )}
                  {onRetryJob && (
                    <button
                      type="button"
                      onClick={() => onRetryJob(job.id)}
                      aria-label="Reintentar"
                      className="min-h-[28px] min-w-[28px] rounded-lg border border-[#E6DFD5] bg-white flex items-center justify-center"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  )}
                  {onDismissJob && (
                    <button
                      type="button"
                      onClick={() => onDismissJob(job.id)}
                      aria-label="Descartar"
                      className="min-h-[28px] min-w-[28px] rounded-lg border border-[#E6DFD5] bg-white flex items-center justify-center text-[#B91C1C]"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div
                key={job.id}
                className="flex items-center gap-2 px-2.5 py-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] shrink-0 max-w-[240px]"
              >
                <img
                  src={job.imageDataUrl}
                  alt={job.title || "Foto en proceso"}
                  className="w-9 h-9 rounded-lg object-cover border border-[#E6DFD5] shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#171412] truncate">
                    {job.title || "Foto capturada"}
                  </p>
                  <p className="text-[11px] truncate text-[#6E655F]">
                    {job.status === "queued"
                      ? "En cola..."
                      : job.status === "scanning"
                        ? "Leyendo etiqueta..."
                        : "Buscando precio..."}
                  </p>
                </div>
              </div>
            )
          )}
        </div>
      </div>
    ) : null;

  if (loading) {
    return (
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-6 flex flex-col gap-4">
        <div className="h-6 w-48 bg-[#F2EEE8] rounded animate-pulse" />
        <div className="h-12 w-full bg-[#F2EEE8] rounded animate-pulse" />
        <div className="h-12 w-full bg-[#F2EEE8] rounded animate-pulse" />
      </div>
    );
  }

  if (wines.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {listImportStatus?.isRunning && (
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <RefreshCw className="w-4 h-4 animate-spin text-[#7A1C2E] shrink-0" />
              <p className="text-sm font-semibold text-[#171412] truncate tabular-nums">
                Importando {listImportStatus.fileName || "lista"} ({listImportStatus.done}/
                {listImportStatus.total || "..."})
              </p>
            </div>
            {onOpenListImport && (
              <button
                type="button"
                onClick={onOpenListImport}
                className="min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
              >
                Ver progreso
              </button>
            )}
          </div>
        )}
        {backgroundStatusBanner}
        <div className="bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-6 p-6 sm:p-10 flex flex-col justify-center gap-4">
            <p className="text-xs font-medium text-[#7A1C2E]">Inventario enológico</p>
            <h1 className="text-3xl sm:text-4xl font-semibold text-[#171412] leading-tight">
              Tu cava lista para escanear y valorizar
            </h1>
            <p className="text-sm text-[#6E655F] leading-relaxed max-w-lg">
              {readOnlyEmployee
                ? "Todavía no hay productos cargados en el inventario del comercio. Cuando el titular agregue artículos, aparecerán acá en tiempo real."
                : "Sacá fotos una por una, usá la búsqueda constante o cargá una lista en PDF o imagen con vinos y destilados. CavaScan extrae cada producto, busca la foto si falta y exporta en Excel o PDF."}
            </p>
            {!readOnlyEmployee && (
              <div className="pt-2 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={onGoToScanner}
                  className="min-h-[46px] px-5 rounded-xl bg-[#7A1C2E] text-white text-sm font-medium hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <Camera className="w-4 h-4" />
                  <span>Abrir cámara</span>
                </button>
                {onOpenListImport && (
                  <button
                    type="button"
                    onClick={onOpenListImport}
                    className="min-h-[46px] px-5 rounded-xl border border-[#E6DFD5] bg-white text-[#171412] text-sm font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                  >
                    <FileText className="w-4 h-4 text-[#7A1C2E]" />
                    <span>Importar Excel / PDF / Img</span>
                  </button>
                )}
                {onOpenGlobalCatalog && (
                  <button
                    type="button"
                    onClick={onOpenGlobalCatalog}
                    className="min-h-[46px] px-5 rounded-xl border border-[#7A1C2E]/30 bg-[#7A1C2E]/[0.06] text-[#7A1C2E] text-sm font-semibold hover:bg-[#7A1C2E]/10 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                  >
                    <Globe className="w-4 h-4" />
                    <span>Base Global</span>
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="lg:col-span-6 relative min-h-[240px] bg-[#F2EEE8]">
            <img
              src={heroCellarImg}
              alt="Botellas de vino junto a libro de inventario"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="lg:flex-1 lg:min-h-0 flex flex-col gap-2.5">
      {/* Discrete inline audit confirmation toast */}
      {auditToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-5 right-5 z-50 px-3.5 py-2.5 rounded-xl bg-[#1E6B43] text-white text-xs font-semibold shadow-lg inline-flex items-center gap-2 border border-[#145331]"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{auditToast}</span>
        </div>
      )}

      {listImportStatus?.isRunning && (
        <div className="shrink-0 bg-white border border-[#E6DFD5] rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <RefreshCw className="w-4 h-4 animate-spin text-[#7A1C2E] shrink-0" />
            <p className="text-xs font-semibold text-[#171412] truncate tabular-nums">
              Importando {listImportStatus.fileName || "lista"} ({listImportStatus.done}/
              {listImportStatus.total || "..."})
            </p>
          </div>
          {onOpenListImport && (
            <button
              type="button"
              onClick={onOpenListImport}
              className="min-h-[32px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
            >
              Ver progreso
            </button>
          )}
        </div>
      )}

      {backgroundStatusBanner}

      {pendingFocusSet.size > 0 && !showDiscontinued && (
        <div className="shrink-0 bg-[#FFFBEB] border border-[#FDE68A] rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#92400E]">
              Mostrando {scopedWines.length} artículo(s) recién importados desde Base Global
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!readOnlyEmployee && scopedWines.length > 0 && (
              <button
                type="button"
                onClick={() => openOneByOneWizard(scopedWines.map((w) => w.id))}
                className="min-h-[32px] px-3 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Completar 1 a 1 ({scopedWines.length})</span>
              </button>
            )}
            {onClearPendingPricingFocus && (
              <button
                type="button"
                onClick={onClearPendingPricingFocus}
                className="min-h-[32px] px-3 rounded-xl border border-[#F59E0B]/40 bg-white text-xs font-semibold text-[#92400E] hover:bg-[#FEF3C7] whitespace-nowrap"
              >
                Ver todo el inventario ({activeInventoryWines.length})
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compact Fixed Header: Top Bar (List selectors + Actions) + Single-line KPI Badges */}
      <div className="shrink-0 bg-white border border-[#E6DFD5] rounded-2xl px-3.5 py-2.5 flex flex-col gap-2">
        {/* Row 1: List selectors on left, Catalog/Admin/Backup/Create actions on right */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-0.5 sm:pb-0">
            <button
              type="button"
              onClick={() => {
                if (selectionMode !== null) cancelSelectionMode();
                setShowDiscontinued(false);
                onSelectActiveList("all");
                setRenamingList(false);
                setConfirmDeleteList(false);
              }}
              className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                selectionMode === null && !showDiscontinued && activeListId === "all"
                  ? "bg-[#171412] text-white"
                  : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#171412] hover:bg-[#F2EEE8]"
              }`}
            >
              Inventario completo ({activeInventoryWines.length})
            </button>

            {customLists.map((list) => {
              const count = list.wineIds.filter((id) => activeWineIdSet.has(id)).length;
              const isActive =
                selectionMode === null && !showDiscontinued && activeListId === list.id;
              return (
                <button
                  key={list.id}
                  type="button"
                  onClick={() => {
                    if (selectionMode !== null) cancelSelectionMode();
                    setShowDiscontinued(false);
                    onSelectActiveList(list.id);
                    setRenamingList(false);
                    setConfirmDeleteList(false);
                    setListActionFeedback(null);
                  }}
                  className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                    isActive
                      ? "bg-[#7A1C2E] text-white"
                      : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#171412] hover:bg-[#F2EEE8]"
                  }`}
                >
                  {list.name} ({count})
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => {
                if (selectionMode !== null) cancelSelectionMode();
                if (quickPriceEditMode) exitQuickPriceEditMode();
                setShowDiscontinued(true);
                setRenamingList(false);
                setConfirmDeleteList(false);
                setListActionFeedback(null);
              }}
              className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors inline-flex items-center gap-1.5 tabular-nums ${
                showDiscontinued && selectionMode === null
                  ? "bg-[#7A1C2E] text-white"
                  : "bg-[#FEF2F2]/75 border border-[#FECACA] text-[#991B1B] hover:bg-[#FEE2E2]"
              }`}
            >
              <Archive className="w-3.5 h-3.5 shrink-0" />
              <span>Eliminados / No se traen más ({discontinuedWines.length})</span>
            </button>
          </div>

          {!readOnlyEmployee && (
            <div className="flex flex-wrap items-center gap-1.5 ml-auto">
              {onOpenPublishCatalog && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleCopyCatalogLink()}
                    className="min-h-[34px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {catalogLinkCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#1E6B43]" />
                        <span className="text-[#065F46] font-semibold">¡Copiado!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#7A1C2E]" />
                        <span>Copiar enlace catálogo</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenPublishCatalog(activeListId)}
                    className="min-h-[34px] px-2.5 rounded-xl border border-[#7A1C2E]/30 bg-[#7A1C2E]/[0.06] text-[#7A1C2E] text-xs font-semibold hover:bg-[#7A1C2E]/10 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {publishedCatalog?.published ? (
                      <Globe className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Store className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>Publicar catálogo</span>
                  </button>
                </>
              )}

              {selectionMode === null ? (
                <button
                  type="button"
                  onClick={startCreateListMode}
                  className="min-h-[34px] px-3 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Crear listado</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={cancelSelectionMode}
                  className="min-h-[34px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancelar selección</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Row 2: 4 Compact Horizontal KPI Badges in one single line */}
        <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-[#F2EEE8]">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FAF8F5] border border-[#E6DFD5] text-xs">
            <span className="text-[#6E655F]">Etiquetas únicas:</span>
            <span className="font-mono font-bold tabular-nums text-[#171412]">
              {metrics.uniqueLabels}
            </span>
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FAF8F5] border border-[#E6DFD5] text-xs">
            <span className="text-[#6E655F]">Total botellas:</span>
            <span className="font-mono font-bold tabular-nums text-[#171412]">
              {metrics.totalBottles}
            </span>
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F9F2F4] border border-[#E7CFD5] text-xs">
            <span className="text-[#6E655F]">Valorización total:</span>
            <span className="font-mono font-bold tabular-nums text-[#7A1C2E]">
              {formatARS(metrics.totalValue)}
            </span>
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FAF8F5] border border-[#E6DFD5] text-xs">
            <span className="text-[#6E655F]">Bodegas registradas:</span>
            <span className="font-mono font-bold tabular-nums text-[#171412]">
              {metrics.uniqueWineries}
            </span>
          </div>

          <div className="ml-auto flex items-center gap-2 text-[11px] text-[#6E655F] tabular-nums">
            <span>
              Mostrando{" "}
              <strong className="text-[#171412]">{filteredWines.length}</strong> de{" "}
              {scopedWines.length}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="text-[#7A1C2E] font-semibold hover:underline"
              >
                Limpiar filtros
              </button>
            )}
          </div>
        </div>

        {/* Active Custom List Contextual Bar */}
        {activeCustomList && selectionMode === null && (
          <div className="pt-2 border-t border-[#F2EEE8] flex flex-col gap-2">
            {renamingList ? (
              <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                <input
                  type="text"
                  value={renameDraft}
                  maxLength={80}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  placeholder="Nombre del listado"
                  className="min-h-[34px] px-3 rounded-xl border border-[#7A1C2E] bg-[#FAF8F5] text-xs font-semibold text-[#171412] flex-1"
                />
                <input
                  type="text"
                  value={renameDescDraft}
                  maxLength={300}
                  onChange={(e) => setRenameDescDraft(e.target.value)}
                  placeholder="Descripción breve (opcional)"
                  className="min-h-[34px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] flex-1"
                />
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={savingList || !renameDraft.trim()}
                    onClick={handleSaveRename}
                    className="min-h-[34px] px-3 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] disabled:opacity-50 whitespace-nowrap"
                  >
                    {savingList ? "Guardando..." : "Guardar"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenamingList(false)}
                    className="min-h-[34px] px-2.5 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#6E655F] whitespace-nowrap"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 text-xs">
                  <span className="font-semibold text-[#171412] truncate">
                    Listado: «{activeCustomList.name}»
                  </span>
                  {activeCustomList.description && (
                    <span className="text-[11px] text-[#6E655F] truncate hidden md:inline">
                      · {activeCustomList.description}
                    </span>
                  )}
                </div>

                {!readOnlyEmployee && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => startEditListMode(activeCustomList)}
                      className="min-h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-[11px] font-medium text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <CheckSquare className="w-3 h-3 text-[#7A1C2E]" />
                      <span>Editar productos</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRenameDraft(activeCustomList.name);
                        setRenameDescDraft(activeCustomList.description);
                        setRenamingList(true);
                      }}
                      className="min-h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-medium text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Pencil className="w-3 h-3 text-[#6E655F]" />
                      <span>Renombrar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onExportList(activeCustomList.id)}
                      className="min-h-[30px] px-2.5 rounded-lg bg-[#171412] text-white text-[11px] font-medium hover:bg-[#2E2926] inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Download className="w-3 h-3" />
                      <span>Exportar</span>
                    </button>
                    {confirmDeleteList ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={savingList}
                          onClick={handleConfirmDeleteList}
                          className="min-h-[30px] px-2.5 rounded-lg bg-[#B91C1C] text-white text-[11px] font-semibold"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteList(false)}
                          className="min-h-[30px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-[11px]"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteList(true)}
                        className="min-h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-medium text-[#B91C1C] hover:bg-[#FEF2F2] inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Quitar lista</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Selection Mode Banner */}
        {selectionMode !== null && (
          <div className="pt-2 border-t border-[#F2EEE8] flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-[#7A1C2E]">
              {selectionMode === "edit" && editingList
                ? `Editando productos de «${editingList.name}»: marcá o desmarcá los productos.`
                : "Seleccioná los productos para incluir en tu nuevo listado."}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleSelectVisibleWines}
                className="min-h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
              >
                Seleccionar visibles ({filteredWines.length})
              </button>
              {selectedWineIds.size > 0 && (
                <button
                  type="button"
                  onClick={handleClearSelection}
                  className="min-h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-medium text-[#6E655F] hover:text-[#171412] whitespace-nowrap"
                >
                  Desmarcar ({selectedWineIds.size})
                </button>
              )}
            </div>
          </div>
        )}

        {listActionFeedback && (
          <div
            className={`rounded-xl px-3 py-2 text-xs font-medium border flex items-center justify-between gap-2 ${
              listActionFeedback.type === "ok"
                ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
                : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
            }`}
          >
            <span>{listActionFeedback.text}</span>
            <button
              type="button"
              onClick={() => setListActionFeedback(null)}
              aria-label="Cerrar aviso"
              className="p-0.5 rounded hover:bg-black/5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Fixed Protagonist Search Bar + Dropdown Filters + Category Pills + Quick Tools */}
      <div className="shrink-0 bg-white border border-[#E6DFD5] rounded-2xl px-3.5 py-2.5 flex flex-col gap-2">
        {/* Line 1: Protagonist Search + 3 Inline Dropdowns */}
        <div className="flex flex-col lg:flex-row gap-2 items-stretch lg:items-center">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#7A1C2E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Buscar por bodega, variedad, nombre o código de barra"
              placeholder="Buscar por bodega, variedad, nombre o código de barra..."
              className="w-full min-h-[40px] pl-10 pr-10 rounded-xl border border-[#D8CFC3] bg-[#FAF8F5] text-sm font-medium text-[#171412] placeholder:text-[#8B8179] focus:outline-none focus:border-[#7A1C2E] focus:bg-white focus:ring-2 focus:ring-[#7A1C2E]/15 transition-all"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  searchInputRef.current?.focus();
                }}
                aria-label="Limpiar búsqueda"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[32px] min-w-[32px] rounded-lg flex items-center justify-center text-[#6E655F] hover:text-[#171412] hover:bg-[#F2EEE8]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 lg:w-auto shrink-0">
            <select
              value={wineryFilter}
              onChange={(e) => setWineryFilter(e.target.value)}
              aria-label="Todas las bodegas"
              className="min-h-[40px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] lg:w-[165px]"
            >
              <option value="all">Todas las bodegas</option>
              {filterOptions.wineries.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>

            <select
              value={varietalFilter}
              onChange={(e) => setVarietalFilter(e.target.value)}
              aria-label="Todas las variedades"
              className="min-h-[40px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] lg:w-[165px]"
            >
              <option value="all">Todas las variedades</option>
              {filterOptions.varietals.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>

            <select
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              aria-label="Todos los proveedores"
              className="min-h-[40px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] lg:w-[165px]"
            >
              <option value="all">Todos los proveedores</option>
              <option value="__none__">Sin proveedor asignado</option>
              {filterOptions.suppliersList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Line 2: Category Dropdown on left + Quick Tools on right */}
        <div className="flex flex-col xl:flex-row gap-2 items-stretch xl:items-center justify-between pt-1 border-t border-[#F2EEE8]">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as "Todos" | WineCategory)}
            aria-label="Todas las categorías"
            className="min-h-[36px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white w-full sm:w-auto xl:min-w-[190px]"
          >
            {filterTypes.map((t) => (
              <option key={t} value={t}>
                {t === "Todos" ? "Todas las categorías" : t}
              </option>
            ))}
          </select>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {!readOnlyEmployee && !showDiscontinued && (
              <button
                type="button"
                title="Modificá varios precios minoristas directamente en la tabla y guardalos todos juntos."
                onClick={() =>
                  quickPriceEditMode
                    ? exitQuickPriceEditMode()
                    : enterQuickPriceEditMode()
                }
                className={`min-h-[34px] px-2.5 rounded-xl text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                  quickPriceEditMode
                    ? "bg-[#7A1C2E] text-white hover:bg-[#9E2A3F]"
                    : "border border-[#7A1C2E]/30 bg-[#7A1C2E]/[0.06] text-[#7A1C2E] hover:bg-[#7A1C2E]/10"
                }`}
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>{quickPriceEditMode ? "Salir edición" : "Edición rápida"}</span>
              </button>
            )}

            {!readOnlyEmployee &&
              !showDiscontinued &&
              (incompleteScopedWines.length > 0 || pendingFocusSet.size > 0) && (
                <button
                  type="button"
                  title="Te guía producto por producto para completar costos, precios, stock y código de barras."
                  onClick={() => openOneByOneWizard()}
                  className="min-h-[34px] px-2.5 rounded-xl border border-[#7A1C2E]/35 bg-white text-[#7A1C2E] text-xs font-semibold hover:bg-[#7A1C2E]/[0.06] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>
                    Asistente 1 a 1 (
                    {pendingFocusSet.size > 0
                      ? scopedWines.length
                      : incompleteScopedWines.length}
                    )
                  </span>
                </button>
              )}

            {!readOnlyEmployee && !showDiscontinued && metrics.missingPrices > 0 && (
              <button
                type="button"
                title="Busca automáticamente precios de referencia y datos faltantes en artículos sin precio."
                disabled={batchProgress.running}
                onClick={handleBatchEnrich}
                className="min-h-[34px] px-2.5 rounded-xl bg-[#171412] text-white text-xs font-medium hover:bg-[#2E2926] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              >
                {batchProgress.running ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>
                  {batchProgress.running
                    ? `${batchProgress.done}/${batchProgress.total}...`
                    : `Completar ${metrics.missingPrices}`}
                </span>
              </button>
            )}

            <button
              type="button"
              title="Muestra solo los artículos que todavía no tienen precio minorista cargado."
              onClick={() => setOnlyMissingPrice((v) => !v)}
              className={`min-h-[34px] px-2.5 rounded-xl border text-[11px] font-medium whitespace-nowrap transition-colors ${
                onlyMissingPrice
                  ? "border-[#7A1C2E] bg-[#7A1C2E]/10 text-[#7A1C2E] font-semibold"
                  : "border-[#E6DFD5] bg-[#FAF8F5] text-[#6E655F] hover:text-[#171412]"
              }`}
            >
              Sin precio
            </button>

            <button
              type="button"
              title="Muestra únicamente los artículos con stock en 0 o agotados."
              onClick={() => setOnlyOutOfStock((v) => !v)}
              className={`min-h-[34px] px-2.5 rounded-xl border text-[11px] font-medium whitespace-nowrap transition-colors ${
                onlyOutOfStock
                  ? "border-[#B45309] bg-[#FEF3C7] text-[#92400E] font-semibold"
                  : "border-[#E6DFD5] bg-[#FAF8F5] text-[#6E655F] hover:text-[#171412]"
              }`}
            >
              Sin stock{metrics.outOfStockCount > 0 ? ` (${metrics.outOfStockCount})` : ""}
            </button>

            <button
              type="button"
              onClick={() => setShowToolsHelp((v) => !v)}
              aria-expanded={showToolsHelp}
              aria-label="Explicar para qué sirve cada botón"
              className={`min-h-[34px] px-2.5 rounded-xl border text-[11px] font-semibold whitespace-nowrap transition-colors inline-flex items-center gap-1 ${
                showToolsHelp
                  ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                  : "border-[#E6DFD5] bg-white text-[#6E655F] hover:text-[#7A1C2E] hover:border-[#7A1C2E]/40"
              }`}
            >
              <HelpCircle className="w-3.5 h-3.5 shrink-0" />
              <span>¿Para qué sirve?</span>
            </button>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              aria-label="Ordenar inventario"
              className="min-h-[34px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
            >
              <option value="recent">Más recientes</option>
              <option value="price_desc">Mayor precio</option>
              <option value="price_asc">Menor precio</option>
              <option value="winery_asc">Bodega (A-Z)</option>
              <option value="name_asc">Nombre (A-Z)</option>
            </select>

            <div className="hidden sm:flex items-center p-0.5 bg-[#F2EEE8] rounded-xl">
              <button
                type="button"
                onClick={() => setViewMode("table")}
                aria-label="Vista tabla"
                className={`min-h-[30px] min-w-[30px] rounded-lg flex items-center justify-center transition-colors ${
                  viewMode === "table"
                    ? "bg-white text-[#171412] shadow-sm"
                    : "text-[#6E655F]"
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-label="Vista tarjetas"
                className={`min-h-[30px] min-w-[30px] rounded-lg flex items-center justify-center transition-colors ${
                  viewMode === "grid"
                    ? "bg-white text-[#171412] shadow-sm"
                    : "text-[#6E655F]"
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {showToolsHelp && (
          <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 text-xs text-[#171412] flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#7A1C2E] inline-flex items-center gap-1.5">
                <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                Guía rápida de herramientas
              </span>
              <button
                type="button"
                onClick={() => setShowToolsHelp(false)}
                aria-label="Cerrar guía rápida"
                className="p-1 rounded-lg text-[#6E655F] hover:text-[#171412] hover:bg-[#EFE9E0]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px] leading-relaxed text-[#4A433E]">
              <div className="rounded-lg bg-white border border-[#E6DFD5]/80 px-2.5 py-2">
                <span className="font-semibold text-[#7A1C2E] block">Edición rápida</span>
                Te permite escribir o ajustar precios minoristas directamente en el listado y guardar todos los cambios juntos al finalizar.
              </div>
              <div className="rounded-lg bg-white border border-[#E6DFD5]/80 px-2.5 py-2">
                <span className="font-semibold text-[#7A1C2E] block">Asistente 1 a 1</span>
                Abre un recorrido guiado por los artículos con datos incompletos para cargar bodega, código de barras, stock, costo y precios uno por uno.
              </div>
              <div className="rounded-lg bg-white border border-[#E6DFD5]/80 px-2.5 py-2">
                <span className="font-semibold text-[#171412] block">Completar</span>
                Busca automáticamente precios de referencia e información faltante en los productos que todavía no tienen precio cargado.
              </div>
              <div className="rounded-lg bg-white border border-[#E6DFD5]/80 px-2.5 py-2">
                <span className="font-semibold text-[#171412] block">Sin precio</span>
                Filtra el inventario para ver únicamente los artículos que aún no tienen precio de venta asignado.
              </div>
              <div className="rounded-lg bg-white border border-[#E6DFD5]/80 px-2.5 py-2">
                <span className="font-semibold text-[#92400E] block">Sin stock</span>
                Filtra rápidamente los artículos con stock en 0 o agotados para reponer mercadería o revisar disponibilidad.
              </div>
            </div>
          </div>
        )}
      </div>

      {quickPriceFeedback && (
        <div
          className={`shrink-0 rounded-2xl px-3.5 py-2 text-xs font-medium border flex items-center justify-between gap-3 ${
            quickPriceFeedback.type === "ok"
              ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
              : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
          }`}
        >
          <span>{quickPriceFeedback.text}</span>
          <button
            type="button"
            onClick={() => setQuickPriceFeedback(null)}
            aria-label="Cerrar aviso"
            className="p-1 rounded hover:bg-black/5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {quickPriceEditMode && (
        <div className="shrink-0 bg-white border border-[#7A1C2E]/35 rounded-2xl px-3.5 py-2.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#171412] flex items-center gap-2">
              <Pencil className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
              <span>Modo edición rápida en tabla</span>
              <span className="font-mono tabular-nums text-[#7A1C2E]">
                · {pendingQuickPriceUpdates.length} modificado(s)
              </span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
            <button
              type="button"
              disabled={savingQuickPrices}
              onClick={exitQuickPriceEditMode}
              className="min-h-[34px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#6E655F] hover:text-[#171412] whitespace-nowrap disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={savingQuickPrices || pendingQuickPriceUpdates.length === 0}
              onClick={() => void handleSaveQuickPrices()}
              className="min-h-[34px] px-3.5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              {savingQuickPrices ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>
                {savingQuickPrices
                  ? "Guardando..."
                  : `Guardar cambios (${pendingQuickPriceUpdates.length})`}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Main Scrollable Table / Grid Content Area */}
      {filteredWines.length === 0 ? (
        <div className="lg:flex-1 bg-white border border-[#E6DFD5] rounded-2xl p-8 text-center flex flex-col items-center justify-center gap-3">
          <Wine className="w-8 h-8 text-[#C8B9AA]" />
          <p className="text-sm font-semibold text-[#171412]">
            {showDiscontinued && scopedWines.length === 0
              ? "No hay productos en Eliminados / No se traen más"
              : activeCustomList && selectionMode === null && scopedWines.length === 0
                ? `El listado «${activeCustomList.name}» todavía no tiene productos`
                : "No hay productos que coincidan con los filtros aplicados"}
          </p>
          <p className="text-xs text-[#6E655F]">
            {showDiscontinued && scopedWines.length === 0
              ? "Cuando muevas un artículo con «Eliminar», aparecerá acá conservando todo su historial y podrás restaurarlo en 1 clic."
              : activeCustomList && selectionMode === null && scopedWines.length === 0
                ? "Tocá «Editar productos» para seleccionar productos de tu inventario."
                : "Probá buscar otro nombre, bodega, variedad o código de barras."}
          </p>
          {showDiscontinued && scopedWines.length === 0 ? (
            <button
              type="button"
              onClick={() => {
                setShowDiscontinued(false);
                onSelectActiveList("all");
              }}
              className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-medium hover:bg-[#9E2A3F] transition-colors"
            >
              Volver al Inventario completo
            </button>
          ) : activeCustomList && selectionMode === null && scopedWines.length === 0 ? (
            <button
              type="button"
              onClick={() => startEditListMode(activeCustomList)}
              className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-medium hover:bg-[#9E2A3F] transition-colors"
            >
              Elegir productos para este listado
            </button>
          ) : (
            <button
              type="button"
              onClick={resetAllFilters}
              className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-medium hover:bg-[#9E2A3F] transition-colors"
            >
              Limpiar filtros
            </button>
          )}
        </div>
      ) : viewMode === "table" ? (
        <>
          {/* Desktop Fixed-Header Scrollable Table */}
          <div className="hidden md:flex md:flex-col lg:flex-1 lg:min-h-0 bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden">
            <div className="flex-1 min-h-0 overflow-auto">
              <div className={selectionMode !== null ? "min-w-[1110px]" : "min-w-[1060px]"}>
                {/* Sticky Table Header (shrink-0 visual lock inside scroll container) */}
                <div
                  className={`sticky top-0 z-10 grid ${
                    selectionMode !== null
                      ? "grid-cols-[44px_56px_minmax(190px,1.5fr)_minmax(120px,0.9fr)_108px_118px_124px_112px_186px]"
                      : "grid-cols-[56px_minmax(190px,1.5fr)_minmax(120px,0.9fr)_108px_118px_124px_112px_186px]"
                  } items-center border-b border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#6E655F] px-3 py-2.5 gap-2`}
                >
                  {selectionMode !== null && (
                    <div className="flex items-center justify-center">Sel.</div>
                  )}
                  <div>Foto</div>
                  <div>Vino y Bodega</div>
                  <div>Varietal / Añada</div>
                  <div className="text-center">Cant.</div>
                  <div className="text-right">Costo ($)</div>
                  <div className="text-right">Precio Venta ($)</div>
                  <div className="text-right">Subtotal Venta</div>
                  <div className="text-right">Acciones</div>
                </div>

                {/* Scrollable Body Rows */}
                <div className="divide-y divide-[#F2EEE8]">
                  {filteredWines.map((wine, rowIdx) => {
                    const img = getDisplayImage(wine);
                    const pendingUpdate = pendingQuickUpdatesById.get(wine.id);
                    const effectivePrice =
                      quickPriceEditMode && pendingUpdate
                        ? pendingUpdate.nextPrice
                        : wine.precio;
                    const subtotal =
                      effectivePrice !== null ? effectivePrice * wine.cantidad : null;
                    const isSelected = selectedWineIds.has(wine.id);
                    const isOutOfStock = Boolean(wine.outOfStock) || wine.cantidad <= 0;
                    const isDiscontinuedRow = isWineDiscontinued(wine);
                    const hasDraftEntry = Object.prototype.hasOwnProperty.call(
                      priceDrafts,
                      wine.id
                    );
                    const quickInputValue = hasDraftEntry
                      ? priceDrafts[wine.id]
                      : wine.precio !== null
                        ? String(wine.precio)
                        : "";
                    const pctChange =
                      pendingUpdate &&
                      pendingUpdate.previousPrice &&
                      pendingUpdate.previousPrice > 0 &&
                      pendingUpdate.nextPrice !== null
                        ? Math.round(
                            ((pendingUpdate.nextPrice - pendingUpdate.previousPrice) /
                              pendingUpdate.previousPrice) *
                              100
                          )
                        : null;
                    const stockHighlighted =
                      highlightedCell?.key === `stock:${wine.id}`;
                    const costoHighlighted =
                      highlightedCell?.key === `costo:${wine.id}`;
                    const precioHighlighted =
                      highlightedCell?.key === `precio:${wine.id}`;

                    return (
                      <div
                        key={wine.id}
                        className={`grid ${
                          selectionMode !== null
                            ? "grid-cols-[44px_56px_minmax(190px,1.5fr)_minmax(120px,0.9fr)_108px_118px_124px_112px_186px]"
                            : "grid-cols-[56px_minmax(190px,1.5fr)_minmax(120px,0.9fr)_108px_118px_124px_112px_186px]"
                        } items-center px-3 py-2 gap-2 text-sm transition-colors ${
                          quickPriceEditMode && pendingUpdate
                            ? "bg-[#7A1C2E]/[0.05]"
                            : selectionMode !== null && isSelected
                              ? "bg-[#7A1C2E]/[0.05]"
                              : isDiscontinuedRow
                                ? "bg-[#FEF2F2]/35 hover:bg-[#FEF2F2]/60"
                                : isOutOfStock
                                  ? "bg-[#FFFBEB]/55 hover:bg-[#FFFBEB]"
                                  : "bg-white hover:bg-[#FAF8F5]/90"
                        }`}
                      >
                        {selectionMode !== null && (
                          <div className="flex items-center justify-center">
                            <button
                              type="button"
                              onClick={() => toggleSelectWine(wine.id)}
                              aria-label={`Seleccionar ${wine.nombre}`}
                              className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center hover:bg-[#F2EEE8]"
                            >
                              {isSelected ? (
                                <CheckSquare className="w-4 h-4 text-[#7A1C2E]" />
                              ) : (
                                <Square className="w-4 h-4 text-[#9A9086]" />
                              )}
                            </button>
                          </div>
                        )}

                        {/* 1. Foto */}
                        <div>
                          <button
                            type="button"
                            tabIndex={quickPriceEditMode ? -1 : undefined}
                            onClick={() => {
                              if (selectionMode !== null) toggleSelectWine(wine.id);
                              else if (!readOnlyEmployee) onSelectWine(wine);
                            }}
                            className={`w-11 h-11 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden flex items-center justify-center transition-colors ${
                              readOnlyEmployee ? "cursor-default" : "hover:border-[#7A1C2E]"
                            } ${isOutOfStock || isDiscontinuedRow ? "opacity-65 grayscale-[25%]" : ""}`}
                          >
                            {img ? (
                              <img
                                src={img}
                                alt={wine.nombre}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Wine className="w-5 h-5 text-[#C8B9AA]" />
                            )}
                          </button>
                        </div>

                        {/* 2. Vino y Bodega */}
                        <div className="min-w-0">
                          <button
                            type="button"
                            tabIndex={quickPriceEditMode ? -1 : undefined}
                            onClick={() => {
                              if (selectionMode !== null) toggleSelectWine(wine.id);
                              else if (!readOnlyEmployee) onSelectWine(wine);
                            }}
                            className={`text-left group w-full ${readOnlyEmployee ? "cursor-default" : ""}`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <p
                                className={`text-[13px] font-bold transition-colors line-clamp-1 ${
                                  isOutOfStock || isDiscontinuedRow
                                    ? "text-[#6E655F] group-hover:text-[#7A1C2E]"
                                    : "text-[#171412] group-hover:text-[#7A1C2E]"
                                }`}
                              >
                                {wine.nombre}
                              </p>
                              {isOutOfStock && !isDiscontinuedRow && (
                                <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#92400E]">
                                  Sin stock
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-[#6E655F] truncate">
                              {[
                                wine.bodega || "Sin bodega",
                                wine.cosecha || wine.region || "",
                                wine.codigoBarra ? `Cód: ${wine.codigoBarra}` : "",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          </button>
                          {(() => {
                            const supNames = getWineSupplierNames(wine);
                            const matchingPromos = getPromotionsAffectingWine(
                              promotions,
                              wine,
                              "pos"
                            );
                            if (supNames.length === 0 && matchingPromos.length === 0) {
                              return null;
                            }
                            return (
                              <p className="text-[10px] truncate mt-0.5">
                                {supNames.length > 0 && (
                                  <span className="text-[#7A1C2E]">
                                    Prov: {supNames.join(", ")}
                                  </span>
                                )}
                                {supNames.length > 0 && matchingPromos.length > 0 && " · "}
                                {matchingPromos.length > 0 && (
                                  <span className="text-[#1E6B43] font-medium">
                                    {matchingPromos
                                      .slice(0, 1)
                                      .map((p) => `${p.name} (${formatPromoRuleShortLabel(p)})`)
                                      .join("")}
                                  </span>
                                )}
                              </p>
                            );
                          })()}
                        </div>

                        {/* 3. Varietal / Añada */}
                        <div className="text-xs text-[#6E655F] truncate">
                          {[wine.varietal || wine.tipo, wine.cosecha, wine.volumen]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>

                        {/* 4. Cant. */}
                        <div
                          className={`flex items-center justify-center gap-1 rounded-lg px-1 py-0.5 transition-all ${
                            stockHighlighted
                              ? "ring-2 ring-[#1E6B43] bg-[#EAF5EE]/65"
                              : ""
                          }`}
                        >
                          {!readOnlyEmployee && !isDiscontinuedRow && (
                            <button
                              type="button"
                              tabIndex={quickPriceEditMode ? -1 : undefined}
                              aria-label="Restar botella"
                              onClick={() => commitStockDelta(wine, wine.cantidad - 1)}
                              className="w-7 h-7 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] flex items-center justify-center hover:bg-[#F2EEE8] text-[#171412]"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                          )}
                          <span className="w-7 text-center font-mono tabular-nums text-xs font-bold text-[#171412]">
                            {wine.cantidad}
                          </span>
                          {!readOnlyEmployee && !isDiscontinuedRow && (
                            <button
                              type="button"
                              tabIndex={quickPriceEditMode ? -1 : undefined}
                              aria-label="Sumar botella"
                              onClick={() => commitStockDelta(wine, wine.cantidad + 1)}
                              className="w-7 h-7 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] flex items-center justify-center hover:bg-[#F2EEE8] text-[#171412]"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          )}
                        </div>

                        {/* 5. Costo ($) */}
                        <div className="text-right">
                          {readOnlyEmployee ? (
                            <span className="font-mono tabular-nums text-xs text-[#6E655F]">
                              —
                            </span>
                          ) : isDiscontinuedRow ? (
                            <span className="font-mono tabular-nums text-xs text-[#6E655F]">
                              {wine.costo != null ? formatARS(wine.costo) : "—"}
                            </span>
                          ) : (
                            <DesktopMoneyInput
                              value={wine.costo ?? null}
                              ariaLabel={`Costo de ${wine.nombre}`}
                              placeholder="0"
                              highlighted={costoHighlighted}
                              tone="neutral"
                              onCommit={(nextCost) => commitInlineCost(wine, nextCost)}
                            />
                          )}
                        </div>

                        {/* 6. Precio Venta ($) */}
                        <div className="text-right">
                          {quickPriceEditMode ? (
                            <div className="flex flex-col items-end gap-0.5">
                              <div className="flex items-center gap-1 w-full">
                                <div className="relative flex-1">
                                  <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] font-mono text-[#6E655F] pointer-events-none">
                                    $
                                  </span>
                                  <input
                                    ref={(el) => {
                                      if (el) desktopQuickInputRefs.current.set(wine.id, el);
                                      else desktopQuickInputRefs.current.delete(wine.id);
                                    }}
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    step={1}
                                    value={quickInputValue}
                                    placeholder="Sin precio"
                                    aria-label={`Nuevo precio venta de ${wine.nombre}`}
                                    onFocus={(e) => e.currentTarget.select()}
                                    onChange={(e) =>
                                      handleQuickDraftChange(wine, e.target.value)
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" || e.key === "ArrowDown") {
                                        e.preventDefault();
                                        focusAdjacentQuickInput(rowIdx, 1, "desktop");
                                      } else if (e.key === "ArrowUp") {
                                        e.preventDefault();
                                        focusAdjacentQuickInput(rowIdx, -1, "desktop");
                                      } else if (e.key === "Escape") {
                                        e.preventDefault();
                                        revertSingleQuickPrice(wine.id);
                                      }
                                    }}
                                    className={`w-full text-right pl-5 pr-2 py-1 rounded-lg border font-mono tabular-nums text-xs font-semibold select-text focus:outline-none ${
                                      pendingUpdate
                                        ? "border-[#7A1C2E] bg-white text-[#7A1C2E] ring-1 ring-[#7A1C2E]/25"
                                        : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] focus:border-[#7A1C2E] focus:bg-white"
                                    }`}
                                  />
                                </div>
                                {pendingUpdate && (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => revertSingleQuickPrice(wine.id)}
                                    title="Deshacer cambio"
                                    aria-label={`Deshacer precio de ${wine.nombre}`}
                                    className="w-6 h-6 rounded-lg border border-[#E6DFD5] bg-white text-[#6E655F] hover:text-[#171412] flex items-center justify-center shrink-0"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                              {pendingUpdate && pctChange !== null && pctChange !== 0 && (
                                <span
                                  className={`text-[10px] font-mono font-semibold ${
                                    pctChange > 0 ? "text-[#7A1C2E]" : "text-[#1E6B43]"
                                  }`}
                                >
                                  {pctChange > 0 ? `+${pctChange}%` : `${pctChange}%`}
                                </span>
                              )}
                            </div>
                          ) : readOnlyEmployee || isDiscontinuedRow ? (
                            <span className="font-mono tabular-nums text-xs font-semibold text-[#171412]">
                              {formatARS(wine.precio)}
                            </span>
                          ) : (
                            <DesktopMoneyInput
                              value={wine.precio}
                              ariaLabel={`Precio venta de ${wine.nombre}`}
                              placeholder="Sin precio"
                              highlighted={precioHighlighted}
                              tone="retail"
                              onCommit={(nextPrice) =>
                                commitInlineRetailPrice(wine, nextPrice)
                              }
                            />
                          )}
                        </div>

                        {/* 7. Subtotal Venta */}
                        <div className="text-right font-mono tabular-nums text-xs font-bold text-[#171412]">
                          {formatARS(subtotal)}
                        </div>

                        {/* 8. Acciones (Strictly 2 pills on active rows; Restore on discontinued tab) */}
                        <div className="flex items-center justify-end gap-1.5">
                          {readOnlyEmployee ? (
                            <span className="text-[11px] font-medium text-[#6E655F]">
                              Solo lectura
                            </span>
                          ) : isDiscontinuedRow ? (
                            <button
                              type="button"
                              onClick={() => handleRestoreWine(wine)}
                              className="min-h-[30px] px-2.5 rounded-full border border-[#CBE5D5] bg-[#EAF5EE] hover:bg-[#D5ECDD] text-[#1E6B43] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                            >
                              <RotateCcw className="w-3 h-3 shrink-0" />
                              <span>Restaurar al Inventario</span>
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                tabIndex={quickPriceEditMode ? -1 : undefined}
                                onClick={() => handleMarkOutOfStockOneClick(wine)}
                                title={
                                  isOutOfStock
                                    ? "Reponer stock (poner en 1)"
                                    : "Poner stock en 0 y marcar sin stock"
                                }
                                className={`min-h-[28px] px-2.5 rounded-full border text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                                  isOutOfStock
                                    ? "border-[#CBE5D5] bg-[#EAF5EE] text-[#1E6B43] hover:bg-[#D5ECDD]"
                                    : "border-[#E6DFD5] bg-[#F2EEE8] text-[#4B443F] hover:bg-[#E7E0D6]"
                                }`}
                              >
                                {isOutOfStock ? (
                                  <>
                                    <PackageCheck className="w-3 h-3 shrink-0" />
                                    <span>Reponer</span>
                                  </>
                                ) : (
                                  <>
                                    <Ban className="w-3 h-3 shrink-0" />
                                    <span>Sin stock</span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                tabIndex={quickPriceEditMode ? -1 : undefined}
                                aria-label={`Eliminar ${wine.nombre}`}
                                onClick={() => setPendingSoftDeleteWine(wine)}
                                className="min-h-[28px] px-2.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                              >
                                <Trash2 className="w-3 h-3 shrink-0" />
                                <span>Eliminar</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Mobile Card List (unchanged ergonomics + soft delete) */}
          <div className="md:hidden flex flex-col gap-3">
            {filteredWines.map((wine, rowIdx) => {
              const img = getDisplayImage(wine);
              const pendingUpdate = pendingQuickUpdatesById.get(wine.id);
              const effectivePrice =
                quickPriceEditMode && pendingUpdate
                  ? pendingUpdate.nextPrice
                  : wine.precio;
              const subtotal =
                effectivePrice !== null ? effectivePrice * wine.cantidad : null;
              const isSelected = selectedWineIds.has(wine.id);
              const isOutOfStock = Boolean(wine.outOfStock) || wine.cantidad <= 0;
              const isDiscontinuedRow = isWineDiscontinued(wine);
              const hasDraftEntry = Object.prototype.hasOwnProperty.call(
                priceDrafts,
                wine.id
              );
              const quickInputValue = hasDraftEntry
                ? priceDrafts[wine.id]
                : wine.precio !== null
                  ? String(wine.precio)
                  : "";
              return (
                <SwipeToDeleteItem
                  key={wine.id}
                  itemLabel={wine.nombre}
                  disabled={quickPriceEditMode || readOnlyEmployee || isDiscontinuedRow}
                  onDelete={() => setPendingSoftDeleteWine(wine)}
                  onSwipeRight={() => handleMarkOutOfStockOneClick(wine)}
                  swipeRightLabel={isOutOfStock ? "Deslizá: Reponer" : "Deslizá: Sin stock"}
                  swipeRightReadyLabel={isOutOfStock ? "Soltar: Reponer" : "Soltar: Sin stock"}
                  swipeRightTone={isOutOfStock ? "green" : "amber"}
                  swipeRightIcon={
                    isOutOfStock ? (
                      <PackageCheck className="w-4 h-4 shrink-0" />
                    ) : (
                      <PackageX className="w-4 h-4 shrink-0" />
                    )
                  }
                  className={`rounded-2xl border ${
                    quickPriceEditMode && pendingUpdate
                      ? "border-[#7A1C2E]"
                      : selectionMode !== null && isSelected
                        ? "border-[#7A1C2E]"
                        : isDiscontinuedRow
                          ? "border-[#FECACA]"
                          : isOutOfStock
                            ? "border-[#F59E0B]/50"
                            : "border-[#E6DFD5]"
                  }`}
                >
                  <div
                    className={`p-3.5 flex flex-col gap-3 ${
                      isDiscontinuedRow
                        ? "bg-[#FEF2F2]/40"
                        : isOutOfStock
                          ? "bg-[#FFFBEB]/65"
                          : "bg-white"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      {selectionMode !== null && (
                        <button
                          type="button"
                          onClick={() => toggleSelectWine(wine.id)}
                          aria-label={`Seleccionar ${wine.nombre}`}
                          className="min-h-[44px] min-w-[44px] rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] flex items-center justify-center shrink-0"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-5 h-5 text-[#7A1C2E]" />
                          ) : (
                            <Square className="w-5 h-5 text-[#9A9086]" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (selectionMode !== null) toggleSelectWine(wine.id);
                          else if (!readOnlyEmployee) onSelectWine(wine);
                        }}
                        className="w-14 h-16 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden shrink-0 flex items-center justify-center"
                      >
                        {img ? (
                          <img
                            src={img}
                            alt={wine.nombre}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Wine className="w-6 h-6 text-[#C8B9AA]" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (selectionMode !== null) toggleSelectWine(wine.id);
                          else if (!readOnlyEmployee) onSelectWine(wine);
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="text-sm font-semibold text-[#171412] line-clamp-2">
                          {wine.nombre}
                        </p>
                        <p className="text-xs text-[#6E655F] mt-0.5 truncate">
                          {[wine.bodega || "Sin bodega", wine.varietal, wine.cosecha]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        {wine.costo != null && !readOnlyEmployee && (
                          <p className="text-[11px] font-mono text-[#6E655F] mt-0.5">
                            Costo: {formatARS(wine.costo)}
                          </p>
                        )}
                      </button>
                    </div>

                    <div className="pt-2 border-t border-[#F2EEE8] flex flex-wrap items-center justify-between gap-2">
                      {isDiscontinuedRow ? (
                        !readOnlyEmployee && (
                          <button
                            type="button"
                            onClick={() => handleRestoreWine(wine)}
                            className="w-full min-h-[40px] px-3 rounded-xl border border-[#CBE5D5] bg-[#EAF5EE] text-[#1E6B43] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Restaurar al Inventario</span>
                          </button>
                        )
                      ) : (
                        <>
                          <div className="flex items-center gap-1">
                            {!readOnlyEmployee && (
                              <button
                                type="button"
                                aria-label="Restar botella"
                                onClick={() => commitStockDelta(wine, wine.cantidad - 1)}
                                className="min-h-[40px] min-w-[40px] rounded-xl border border-[#E6DFD5] flex items-center justify-center"
                              >
                                <Minus className="w-4 h-4" />
                              </button>
                            )}
                            <span className="px-2 text-center font-mono tabular-nums text-sm font-semibold">
                              {wine.cantidad}
                            </span>
                            {!readOnlyEmployee && (
                              <button
                                type="button"
                                aria-label="Sumar botella"
                                onClick={() => commitStockDelta(wine, wine.cantidad + 1)}
                                className="min-h-[40px] min-w-[40px] rounded-xl border border-[#E6DFD5] flex items-center justify-center"
                              >
                                <Plus className="w-4 h-4" />
                              </button>
                            )}
                          </div>

                          {quickPriceEditMode ? (
                            <input
                              ref={(el) => {
                                if (el) mobileQuickInputRefs.current.set(wine.id, el);
                                else mobileQuickInputRefs.current.delete(wine.id);
                              }}
                              type="number"
                              inputMode="numeric"
                              min={0}
                              step={1}
                              value={quickInputValue}
                              placeholder="Sin precio"
                              onChange={(e) => handleQuickDraftChange(wine, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === "ArrowDown") {
                                  e.preventDefault();
                                  focusAdjacentQuickInput(rowIdx, 1, "mobile");
                                }
                              }}
                              className="w-32 min-h-[40px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-right font-mono tabular-nums text-sm font-semibold"
                            />
                          ) : readOnlyEmployee ? (
                            <span className="text-sm font-mono font-semibold tabular-nums text-[#7A1C2E]">
                              {formatARS(wine.precio)}
                            </span>
                          ) : (
                            <InlineUnitPriceEditor
                              wine={wine}
                              subtotal={subtotal}
                              variant="mobile"
                              onCommit={(nextPrice) =>
                                commitInlineRetailPrice(wine, nextPrice, "Edición móvil")
                              }
                            />
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </SwipeToDeleteItem>
              );
            })}
          </div>
        </>
      ) : (
        /* Grid Gallery View */
        <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pr-0.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pb-2">
            {filteredWines.map((wine) => {
              const img = getDisplayImage(wine);
              const isSelected = selectedWineIds.has(wine.id);
              const isOutOfStock = Boolean(wine.outOfStock) || wine.cantidad <= 0;
              const isDiscontinuedRow = isWineDiscontinued(wine);
              return (
                <div
                  key={wine.id}
                  className={`rounded-2xl border overflow-hidden flex flex-col ${
                    selectionMode !== null && isSelected
                      ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.04]"
                      : isDiscontinuedRow
                        ? "border-[#FECACA] bg-[#FEF2F2]/30"
                        : isOutOfStock
                          ? "border-[#F59E0B]/50 bg-[#FFFBEB]/65"
                          : "border-[#E6DFD5] bg-white"
                  }`}
                >
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        if (selectionMode !== null) toggleSelectWine(wine.id);
                        else if (!readOnlyEmployee) onSelectWine(wine);
                      }}
                      className="aspect-[4/3] w-full bg-[#FAF8F5] border-b border-[#E6DFD5] overflow-hidden flex items-center justify-center"
                    >
                      {img ? (
                        <img
                          src={img}
                          alt={wine.nombre}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Wine className="w-8 h-8 text-[#C8B9AA]" />
                      )}
                    </button>
                    {isOutOfStock && !isDiscontinuedRow && (
                      <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-[#FEF3C7] border border-[#F59E0B]/50 text-[#92400E] text-[11px] font-bold uppercase">
                        Sin stock
                      </span>
                    )}
                    {selectionMode !== null && (
                      <button
                        type="button"
                        onClick={() => toggleSelectWine(wine.id)}
                        aria-label={`Seleccionar ${wine.nombre}`}
                        className="absolute top-2.5 right-2.5 min-h-[40px] min-w-[40px] rounded-xl bg-white/95 border border-[#E6DFD5] shadow-sm flex items-center justify-center"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-5 h-5 text-[#7A1C2E]" />
                        ) : (
                          <Square className="w-5 h-5 text-[#6E655F]" />
                        )}
                      </button>
                    )}
                  </div>
                  <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (selectionMode !== null) toggleSelectWine(wine.id);
                        else if (!readOnlyEmployee) onSelectWine(wine);
                      }}
                      className="text-left"
                    >
                      <h3 className="text-sm font-bold text-[#171412] line-clamp-1">
                        {wine.nombre}
                      </h3>
                      <p className="text-xs text-[#6E655F] mt-0.5 truncate">
                        {[wine.bodega, wine.varietal, wine.cosecha]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </button>
                    {wine.variants && wine.variants.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        {wine.variants.map((v) => {
                          const vOut = Boolean(v.outOfStock);
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => handleToggleVariantOutOfStock(wine, v.id)}
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-medium ${
                                vOut
                                  ? "bg-[#FEF3C7] border-[#F59E0B]/50 text-[#92400E] line-through"
                                  : "bg-[#FAF8F5] border-[#E6DFD5] text-[#7A1C2E]"
                              }`}
                            >
                              {v.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="pt-2 border-t border-[#F2EEE8] flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-col">
                        <span className="text-sm font-mono font-bold tabular-nums text-[#7A1C2E]">
                          {formatARS(wine.precio)}
                        </span>
                        {wine.costo != null && (
                          <span className="text-[10px] font-mono text-[#6E655F]">
                            Costo: {formatARS(wine.costo)} · Stock: {wine.cantidad}
                          </span>
                        )}
                      </div>
                      {!readOnlyEmployee &&
                        (isDiscontinuedRow ? (
                          <button
                            type="button"
                            onClick={() => handleRestoreWine(wine)}
                            className="min-h-[32px] px-2.5 rounded-full border border-[#CBE5D5] bg-[#EAF5EE] text-[#1E6B43] text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Restaurar al Inventario</span>
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleMarkOutOfStockOneClick(wine)}
                              className="min-h-[30px] px-2.5 rounded-full border border-[#E6DFD5] bg-[#F2EEE8] text-[#4B443F] text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <Ban className="w-3 h-3" />
                              <span>{isOutOfStock ? "Reponer" : "Sin stock"}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingSoftDeleteWine(wine)}
                              className="min-h-[30px] px-2.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Eliminar</span>
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Sticky Bottom Selection Action Bar */}
      {selectionMode !== null && (
        <div className="shrink-0 bg-white border border-[#7A1C2E]/35 rounded-2xl p-3.5 shadow-lg flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-[#171412] tabular-nums">
              {selectedWineIds.size} producto{selectedWineIds.size === 1 ? "" : "s"} seleccionado
              {selectedWineIds.size === 1 ? "" : "s"}
            </p>

            {selectionMode === "create" && customLists.length > 0 && (
              <div className="flex items-center gap-1 p-1 bg-[#F2EEE8] rounded-xl">
                <button
                  type="button"
                  onClick={() => setCreateTargetMode("new")}
                  className={`min-h-[32px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    createTargetMode === "new"
                      ? "bg-white text-[#171412] shadow-sm"
                      : "text-[#6E655F]"
                  }`}
                >
                  Nuevo listado
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreateTargetMode("existing");
                    if (!targetExistingListId && customLists[0]) {
                      setTargetExistingListId(customLists[0].id);
                    }
                  }}
                  className={`min-h-[32px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    createTargetMode === "existing"
                      ? "bg-white text-[#171412] shadow-sm"
                      : "text-[#6E655F]"
                  }`}
                >
                  Sumar a existente
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-col md:flex-row gap-2 items-stretch md:items-center">
            {selectionMode === "edit" && editingList ? (
              <p className="text-xs text-[#6E655F] flex-1">
                Guardando selección en{" "}
                <span className="font-semibold text-[#171412]">«{editingList.name}»</span>.
              </p>
            ) : createTargetMode === "existing" && customLists.length > 0 ? (
              <select
                value={targetExistingListId}
                onChange={(e) => setTargetExistingListId(e.target.value)}
                aria-label="Elegir listado existente"
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-medium text-[#171412] flex-1"
              >
                {customLists.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.name} ({list.wineIds.length} productos)
                  </option>
                ))}
              </select>
            ) : (
              <>
                <input
                  type="text"
                  value={newListName}
                  maxLength={80}
                  onChange={(e) => setNewListName(e.target.value)}
                  placeholder="Nombre del nuevo listado (ej: Carta Salón, IMPRIMIR)..."
                  aria-label="Nombre del nuevo listado"
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] flex-1"
                />
                <input
                  type="text"
                  value={newListDescription}
                  maxLength={300}
                  onChange={(e) => setNewListDescription(e.target.value)}
                  placeholder="Descripción breve (opcional)"
                  aria-label="Descripción del listado"
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] md:max-w-[240px]"
                />
              </>
            )}

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={cancelSelectionMode}
                disabled={savingList}
                className="min-h-[40px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold text-[#6E655F] hover:text-[#171412] whitespace-nowrap"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  savingList ||
                  selectedWineIds.size === 0 ||
                  (selectionMode === "create" &&
                    createTargetMode === "new" &&
                    !newListName.trim())
                }
                onClick={handleCommitSelectionList}
                className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                {savingList ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>
                  {savingList
                    ? "Guardando..."
                    : selectionMode === "edit"
                      ? "Guardar cambios"
                      : createTargetMode === "existing"
                        ? "Agregar al listado"
                        : "Guardar listado"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Soft Delete Confirmation Modal */}
      {pendingSoftDeleteWine && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar movimiento a Eliminados"
        >
          <div className="bg-white w-full max-w-md rounded-2xl border border-[#E6DFD5] shadow-2xl p-6 flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] flex items-center justify-center shrink-0">
                <Archive className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-[#171412]">
                  Mover a Eliminados / No se traen más
                </h3>
                <p className="text-xs text-[#564243] mt-1.5 leading-relaxed">
                  ¿Estás seguro de que querés mover{" "}
                  <strong className="text-[#171412]">
                    &lsquo;{pendingSoftDeleteWine.nombre}&rsquo;
                  </strong>{" "}
                  a la lista &lsquo;Eliminados / No se traen más&rsquo;? El producto dejará de aparecer en Caja/POS y en el catálogo activo, pero conservará su historial.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#F2EEE8]">
              <button
                type="button"
                onClick={() => setPendingSoftDeleteWine(null)}
                className="min-h-[40px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold text-[#6E655F] hover:text-[#171412]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmSoftDelete}
                className="min-h-[40px] px-4 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Mover a Eliminados</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Guided 1-by-1 Pricing & Metadata Completion Modal */}
      {wizardOpen && activeWizardWine && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Asistente 1 a 1 para completar precios y datos"
        >
          <div className="bg-[#FAF8F5] w-full sm:max-w-xl max-h-[92vh] rounded-t-3xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-4 bg-white border-b border-[#E6DFD5] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-mono font-semibold uppercase tracking-wider text-[#7A1C2E]">
                  Asistente 1 a 1 · Artículo {wizardIndex + 1} de {wizardQueueIds.length}
                </p>
                <h3 className="text-base font-semibold text-[#171412] truncate">
                  {activeWizardWine.nombre}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setWizardOpen(false)}
                aria-label="Cerrar asistente"
                className="min-h-[38px] min-w-[38px] rounded-lg hover:bg-[#F2EEE8] flex items-center justify-center text-[#6E655F]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto flex-1 p-5 flex flex-col gap-4">
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-3.5 flex items-center gap-3.5">
                <div className="w-14 h-18 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden flex items-center justify-center shrink-0">
                  {getDisplayImage(activeWizardWine) ? (
                    <img
                      src={getDisplayImage(activeWizardWine)}
                      alt={activeWizardWine.nombre}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <Wine className="w-6 h-6 text-[#C8B9AA]" />
                  )}
                </div>
                <div className="min-w-0 flex-1 flex flex-col gap-1">
                  <span className="text-xs font-semibold text-[#171412] truncate">
                    {activeWizardWine.bodega || "Sin bodega"} · {activeWizardWine.tipo}
                  </span>
                  <span className="text-[11px] text-[#6E655F] truncate">
                    {[activeWizardWine.varietal, activeWizardWine.volumen]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white border border-[#E6DFD5] rounded-xl p-4">
                <label className="sm:col-span-2 flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Nombre</span>
                  <input
                    type="text"
                    value={wizardNombre}
                    onChange={(e) => setWizardNombre(e.target.value)}
                    className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Bodega / Marca</span>
                  <input
                    type="text"
                    value={wizardBodega}
                    onChange={(e) => setWizardBodega(e.target.value)}
                    className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Varietal / Tipo</span>
                  <input
                    type="text"
                    value={wizardVarietal}
                    onChange={(e) => setWizardVarietal(e.target.value)}
                    className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Volumen / Contenido</span>
                  <input
                    type="text"
                    value={wizardVolumen}
                    onChange={(e) => setWizardVolumen(e.target.value)}
                    className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Stock disponible</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={wizardStock}
                    onChange={(e) => setWizardStock(e.target.value)}
                    className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-sm font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>

                <div className="sm:col-span-2 flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Código de barras / SKU
                  </span>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={wizardBarcode}
                      onChange={(e) => setWizardBarcode(e.target.value.slice(0, 64))}
                      placeholder="EAN / SKU..."
                      className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] font-mono text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setWizardBarcode(
                          generateInternalSku({
                            ...activeWizardWine,
                            nombre: wizardNombre || activeWizardWine.nombre,
                            bodega: wizardBodega,
                          })
                        )
                      }
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-medium text-[#171412] inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ScanBarcode className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      <span>Generar SKU</span>
                    </button>
                  </div>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Costo ($)</span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={wizardCost}
                    onChange={(e) =>
                      handleWizardCostOrMarginChange(e.target.value, wizardMargin)
                    }
                    placeholder="Opcional"
                    className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Margen minorista (%)</span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={wizardMargin}
                    onChange={(e) =>
                      handleWizardCostOrMarginChange(wizardCost, e.target.value)
                    }
                    className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-semibold text-[#7A1C2E]">
                    Precio venta minorista ($)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    autoFocus
                    value={wizardRetail}
                    onChange={(e) => setWizardRetail(e.target.value)}
                    placeholder="Ej. 14500"
                    className="min-h-[42px] px-3 rounded-lg border border-[#7A1C2E]/45 bg-white font-mono tabular-nums text-sm font-bold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Precio mayorista ($)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={wizardWholesale}
                    onChange={(e) => setWizardWholesale(e.target.value)}
                    placeholder="Opcional"
                    className="min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-white border-t border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={wizardIndex === 0}
                  onClick={() => moveWizardToIndex(wizardIndex - 1)}
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] disabled:opacity-40 inline-flex items-center gap-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Anterior</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const current = activeWizardWine;
                    setWizardOpen(false);
                    onSelectWine(current);
                  }}
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#6E655F] hover:text-[#171412]"
                >
                  Ficha completa
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => moveWizardToIndex(wizardIndex + 1)}
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#6E655F] hover:text-[#171412]"
                >
                  Saltar
                </button>
                <button
                  type="button"
                  onClick={handleWizardSaveAndNext}
                  className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>
                    {wizardIndex + 1 < wizardQueueIds.length
                      ? "Guardar y siguiente"
                      : "Guardar y finalizar"}
                  </span>
                  {wizardIndex + 1 < wizardQueueIds.length && (
                    <ArrowRight className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
