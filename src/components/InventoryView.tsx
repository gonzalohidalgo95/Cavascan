import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderPlus,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  List,
  ListChecks,
  ListMinus,
  Minus,
  PackageCheck,
  PackageX,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanBarcode,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Store,
  Trash2,
  Wine,
  X,
} from "lucide-react";
import {
  appendWinePriceHistoryIfChanged,
  computePriceFromCostAndMarkup,
  getAvailableArticleCategories,
  type BackgroundScanJob,
  type CustomWineList,
  type PublicCatalogSummary,
  type SortOption,
  type StoreMatch,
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
  onDeleteWine: (id: string) => void;
  onClearAll: () => void;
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
  promotions?: PromotionRule[];
  pendingPricingFocusIds?: string[];
  onClearPendingPricingFocus?: () => void;
  openPendingWizardToken?: number;
}



function DesktopPriceInput({
  wine,
  onCommit,
}: {
  wine: WineItem;
  onCommit: (nextPrice: number | null) => void;
}) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(wine.precio !== null ? String(wine.precio) : "");

  const displayValue = focused
    ? draft
    : wine.precio !== null
      ? String(wine.precio)
      : "";

  const commit = () => {
    setFocused(false);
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

  return (
    <input
      type="number"
      inputMode="numeric"
      min={0}
      step={1}
      value={displayValue}
      placeholder="Sin precio"
      aria-label={`Precio unitario de ${wine.nombre}`}
      onFocus={(e) => {
        setDraft(wine.precio !== null ? String(wine.precio) : "");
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
          setDraft(wine.precio !== null ? String(wine.precio) : "");
          setFocused(false);
          e.currentTarget.blur();
        }
      }}
      onBlur={commit}
      className="w-full text-right px-2.5 py-1.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-xs font-medium text-[#171412] select-text focus:outline-none focus:border-[#7A1C2E]"
    />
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
  onRemoveWineFromList,
  onDeleteWineList,
  onExportList,
  onOpenBackups,
  publishedCatalog = null,
  onOpenPublishCatalog,
  onOpenAdminSettings,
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
  onDeleteWine,
  onClearAll,
  onSelectWine,
  onGoToScanner,
  onOpenListImport,
  onOpenGlobalCatalog,
  listImportStatus,
  readOnlyEmployee = false,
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
  const [batchProgress, setBatchProgress] = useState<{
    running: boolean;
    done: number;
    total: number;
  }>({ running: false, done: 0, total: 0 });
  const [confirmClear, setConfirmClear] = useState(false);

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

  const catalogPublicPath = getCatalogPublicPath(
    publishedCatalog?.catalogId || DEFAULT_PUBLIC_CATALOG_ID,
    publishedCatalog?.storeName || PUBLIC_STORE_NAME
  );

  const handleCopyCatalogLink = async () => {
    const shareOrigin = getShareableAppOrigin();
    const fallbackFullUrl = shareOrigin
      ? `${shareOrigin}${catalogPublicPath}`
      : catalogPublicPath;
    const url = fallbackFullUrl;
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
      activeListId !== "all"
        ? customLists.find((l) => l.id === activeListId) ?? null
        : null,
    [activeListId, customLists]
  );

  const editingList = useMemo(
    () =>
      editingListId
        ? customLists.find((l) => l.id === editingListId) ?? null
        : null,
    [customLists, editingListId]
  );

  const wineIdSet = useMemo(() => new Set(wines.map((w) => w.id)), [wines]);

  const pendingFocusSet = useMemo(
    () => new Set(pendingPricingFocusIds),
    [pendingPricingFocusIds]
  );

  // In selectionMode we show all wines so the user can freely pick from full catalog
  const scopedWines = useMemo(() => {
    let base = wines;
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
  }, [activeCustomList, pendingFocusSet, selectionMode, wines]);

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

  const filterTypes = useMemo<Array<"Todos" | WineCategory>>(
    () => ["Todos", ...getAvailableArticleCategories(wines)],
    [wines]
  );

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
    setQuickPriceEditMode(false);
    setPriceDrafts({});
    setQuickPriceFeedback(null);
    setListActionFeedback(null);
    setSelectionMode("edit");
    setEditingListId(list.id);
    setSelectedWineIds(new Set(list.wineIds.filter((id) => wineIdSet.has(id))));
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
    setWizardCost(target.costo !== null && target.costo !== undefined ? String(target.costo) : "");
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
          const nextWine = appendWinePriceHistoryIfChanged(
            w,
            {
              ...w,
              precio: item.precio,
              fuentePrecio: item.precio !== null ? "Manual" : "",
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
          text: `Listado «${editingList.name}» actualizado en la nube (${nextIds.length} productos).`,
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
            text: `Listado «${created.name}» creado y guardado en la base de datos (${created.wineIds.length} productos).`,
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
        text: `Se eliminó el listado «${deletedName}». Tus productos siguen intactos en el inventario completo.`,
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

  const handleToggleOutOfStock = (wine: WineItem) => {
    if (readOnlyEmployee) return;
    const currentlyOut = Boolean(wine.outOfStock) || wine.cantidad <= 0;
    const nextOut = !currentlyOut;
    onUpdateWine({
      ...wine,
      outOfStock: nextOut,
      cantidad: !nextOut && wine.cantidad <= 0 ? 1 : wine.cantidad,
      updatedAt: new Date().toISOString(),
    });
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
    const targets = wines.filter((w) => w.precio === null || !w.enriched);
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
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            {totalConfirmCount > 0 ? (
              <AlertTriangle className="w-4 h-4 text-[#B45309] shrink-0" />
            ) : (backgroundStats?.inProgress ?? 0) > 0 ? (
              <RefreshCw className="w-4 h-4 animate-spin text-[#7A1C2E] shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#B91C1C] shrink-0" />
            )}
            <p className="text-sm font-semibold text-[#171412] tabular-nums">
              {totalConfirmCount > 0
                ? `${totalConfirmCount} etiqueta${
                    totalConfirmCount === 1 ? "" : "s"
                  } requiere${totalConfirmCount === 1 ? "" : "n"} tu confirmación`
                : (backgroundStats?.inProgress ?? 0) > 0
                  ? `Procesando ${backgroundStats?.inProgress} foto${
                      backgroundStats?.inProgress === 1 ? "" : "s"
                    } en segundo plano`
                  : `${backgroundStats?.error ?? 0} foto${
                      backgroundStats?.error === 1 ? "" : "s"
                    } sin reconocer`}
            </p>
            <span className="text-xs text-[#6E655F] hidden sm:inline">
              · {totalConfirmCount > 0
                ? "Revisá las coincidencias con tu catálogo o Base Global"
                : "Los artículos van apareciendo en el listado automáticamente"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(backgroundStats?.error ?? 0) > 1 && onRetryAllErrorJobs && (
              <button
                type="button"
                onClick={onRetryAllErrorJobs}
                className="min-h-[36px] px-3 rounded-lg border border-[#7A1C2E]/30 bg-[#7A1C2E]/[0.06] text-xs font-semibold text-[#7A1C2E] hover:bg-[#7A1C2E]/10 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reintentar todas</span>
              </button>
            )}
            <button
              type="button"
              onClick={onGoToScanner}
              className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Seguir sacando fotos</span>
            </button>
            {(backgroundStats?.inProgress ?? 0) === 0 &&
              totalConfirmCount === 0 &&
              onClearFinishedJobs && (
                <button
                  type="button"
                  onClick={onClearFinishedJobs}
                  className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-[#6E655F] hover:text-[#171412]"
                >
                  Ocultar
                </button>
              )}
          </div>
        </div>

        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {visibleBackgroundJobs.map((job) =>
            job.status === "confirm_global" ? (
              <div
                key={job.id}
                className="flex flex-col gap-2 px-3 py-2.5 rounded-xl border border-[#2E7D32]/40 bg-[#F4F9F6] shrink-0 min-w-[270px] max-w-[340px]"
              >
                <div className="flex items-center gap-2.5">
                  <img
                    src={job.globalPrompt?.globalProduct.imageDataUrl || job.imageDataUrl}
                    alt={job.title || "Encontrado en Base Global"}
                    className="w-10 h-10 rounded-lg object-cover border border-[#2E7D32]/30 shrink-0 bg-white"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1">
                      <Globe className="w-3.5 h-3.5 text-[#1E6B43] shrink-0" />
                      <p className="text-xs font-semibold text-[#171412] truncate">
                        {job.title || "Ficha en Base Global"}
                      </p>
                    </div>
                    <p className="text-[11px] text-[#1E6B43] truncate">
                      {job.subtitle ? `${job.subtitle} · ` : ""}
                      Encontrado en Base Global
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {onResolveGlobalJob && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onResolveGlobalJob(job.id, "incorporate_with_price")
                        }
                        className="min-h-[32px] px-2.5 rounded-lg bg-[#1E6B43] text-white text-[11px] font-semibold hover:bg-[#185937] whitespace-nowrap"
                      >
                        Incorporar
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onResolveGlobalJob(job.id, "keep_scanned")
                        }
                        className="min-h-[32px] px-2.5 rounded-lg bg-[#171412] text-white text-[11px] font-semibold hover:bg-[#2E2926] whitespace-nowrap"
                      >
                        Mi escaneo
                      </button>
                    </>
                  )}
                  {onReviewGlobalJob && (
                    <button
                      type="button"
                      onClick={() => onReviewGlobalJob(job.id)}
                      className="min-h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[#171412] text-[11px] font-medium hover:bg-[#FAF8F5] whitespace-nowrap"
                    >
                      Ver ficha
                    </button>
                  )}
                </div>
              </div>
            ) : job.status === "confirm_duplicate" ? (
              <div
                key={job.id}
                className="flex flex-col gap-2 px-3 py-2.5 rounded-xl border border-[#F59E0B]/50 bg-[#FFFBEB] shrink-0 min-w-[260px] max-w-[330px]"
              >
                <div className="flex items-center gap-2.5">
                  <img
                    src={job.imageDataUrl}
                    alt={job.title || "Etiqueta por confirmar"}
                    className="w-10 h-10 rounded-lg object-cover border border-[#F59E0B]/40 shrink-0 bg-white"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#171412] truncate">
                      {job.title || "Etiqueta por confirmar"}
                    </p>
                    <p className="text-[11px] text-[#92400E] truncate">
                      {job.subtitle
                        ? `${job.subtitle} · ¿Mismo producto?`
                        : "¿Mismo producto o distinto?"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {onResolveDuplicateJob && (
                    <>
                      <button
                        type="button"
                        onClick={() => onResolveDuplicateJob(job.id, "add_new")}
                        className="min-h-[32px] px-2.5 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-semibold hover:bg-[#9E2A3F] whitespace-nowrap"
                      >
                        Agregar aparte
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onResolveDuplicateJob(job.id, "merge_existing")
                        }
                        className="min-h-[32px] px-2.5 rounded-lg bg-[#171412] text-white text-[11px] font-semibold hover:bg-[#2E2926] whitespace-nowrap"
                      >
                        Sumar +1
                      </button>
                    </>
                  )}
                  {onReviewDuplicateJob && (
                    <button
                      type="button"
                      onClick={() => onReviewDuplicateJob(job.id)}
                      className="min-h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[#171412] text-[11px] font-medium hover:bg-[#FAF8F5] whitespace-nowrap"
                    >
                      Comparar
                    </button>
                  )}
                </div>
              </div>
            ) : job.status === "error" ? (
              <div
                key={job.id}
                className="flex flex-col gap-2 px-3 py-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2]/50 shrink-0 min-w-[255px] max-w-[310px]"
              >
                <button
                  type="button"
                  disabled={!onManualLoadJob}
                  onClick={() => onManualLoadJob?.(job)}
                  className="flex items-center gap-2.5 min-w-0 text-left"
                >
                  <img
                    src={job.imageDataUrl}
                    alt={job.title || "Foto capturada"}
                    className="w-11 h-11 rounded-lg object-cover border border-[#E6DFD5] shrink-0 bg-white"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#171412] truncate">
                      {job.title || "Foto capturada"}
                    </p>
                    <p className="text-[11px] text-[#B91C1C] line-clamp-2 leading-snug">
                      {job.errorMessage || "No se pudo leer"}
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-1.5">
                  {onManualLoadJob && (
                    <button
                      type="button"
                      onClick={() => onManualLoadJob(job)}
                      className="min-h-[32px] flex-1 px-2.5 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-semibold hover:bg-[#9E2A3F] inline-flex items-center justify-center gap-1 whitespace-nowrap"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>Cargar manual</span>
                    </button>
                  )}
                  {onRetryJob && (
                    <button
                      type="button"
                      onClick={() => onRetryJob(job.id)}
                      aria-label="Reintentar"
                      title="Reintentar reconocimiento"
                      className="min-h-[32px] min-w-[32px] rounded-lg border border-[#E6DFD5] bg-white flex items-center justify-center text-[#171412] hover:bg-[#F2EEE8]"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {onDismissJob && (
                    <button
                      type="button"
                      onClick={() => onDismissJob(job.id)}
                      aria-label="Descartar"
                      title="Descartar foto"
                      className="min-h-[32px] min-w-[32px] rounded-lg border border-[#E6DFD5] bg-white flex items-center justify-center text-[#B91C1C] hover:bg-[#FEF2F2]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div
                key={job.id}
                className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] shrink-0 max-w-[260px]"
              >
                <img
                  src={job.imageDataUrl}
                  alt={job.title || "Foto en proceso"}
                  className="w-10 h-10 rounded-lg object-cover border border-[#E6DFD5] shrink-0"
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
                        : job.status === "enriching"
                          ? "Buscando precio..."
                          : "Guardado"}
                  </p>
                </div>
                {job.status === "enriching" && (
                  <Check className="w-3.5 h-3.5 text-[#1E6B43] shrink-0" />
                )}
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
    <div className="flex flex-col gap-5">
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

      {pendingFocusSet.size > 0 && (
        <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#92400E]">
              Mostrando {scopedWines.length} artículo(s) recién importados desde Base Global
            </p>
            <p className="text-xs text-[#92400E]/85 mt-0.5">
              Completá costos, precios minorista/mayorista, stock o código de barras paso a paso sin perderte en todo el inventario.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!readOnlyEmployee && scopedWines.length > 0 && (
              <button
                type="button"
                onClick={() => openOneByOneWizard(scopedWines.map((w) => w.id))}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Completar 1 a 1 ({scopedWines.length})</span>
              </button>
            )}
            {onClearPendingPricingFocus && (
              <button
                type="button"
                onClick={onClearPendingPricingFocus}
                className="min-h-[38px] px-3 rounded-xl border border-[#F59E0B]/40 bg-white text-xs font-semibold text-[#92400E] hover:bg-[#FEF3C7] whitespace-nowrap"
              >
                Ver todo el inventario ({wines.length})
              </button>
            )}
          </div>
        </div>
      )}

      {/* Custom Lists Bar ("Mis Listados") */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <ListChecks className="w-4 h-4 text-[#7A1C2E] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#171412] leading-tight">
                Mis listados
              </h2>
              <p className="text-xs text-[#6E655F] truncate">
                {publishedCatalog?.published
                  ? `Catálogo público: «${publishedCatalog.sourceListName}» (${publishedCatalog.itemCount} con precio)`
                  : customLists.length === 0
                    ? "Seleccioná productos de tu cava para armar diferentes listados"
                    : `${customLists.length} listado${customLists.length === 1 ? "" : "s"} personalizado${customLists.length === 1 ? "" : "s"}`}
              </p>
            </div>
          </div>

          {!readOnlyEmployee && (
            <div className="flex flex-wrap items-center gap-2">
              {onOpenPublishCatalog && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleCopyCatalogLink()}
                    className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {catalogLinkCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#1E6B43]" />
                        <span className="text-[#065F46] font-semibold">¡Enlace copiado!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#7A1C2E]" />
                        <span>Copiar enlace del catálogo</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenPublishCatalog(activeListId)}
                    className="min-h-[40px] px-3 rounded-xl border border-[#7A1C2E]/30 bg-[#7A1C2E]/[0.06] text-[#7A1C2E] text-xs font-semibold hover:bg-[#7A1C2E]/10 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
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

              {onOpenAdminSettings && (
                <button
                  type="button"
                  onClick={onOpenAdminSettings}
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Panel Admin</span>
                </button>
              )}

              {onOpenBackups && (
                <button
                  type="button"
                  onClick={onOpenBackups}
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[#1E6B43]" />
                  <span>Respaldos</span>
                </button>
              )}

              {selectionMode === null ? (
                <button
                  type="button"
                  onClick={startCreateListMode}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Crear listado</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={cancelSelectionMode}
                  className="min-h-[40px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancelar selección</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* List Selector Strip */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => {
              if (selectionMode !== null) cancelSelectionMode();
              onSelectActiveList("all");
              setRenamingList(false);
              setConfirmDeleteList(false);
            }}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors tabular-nums ${
              selectionMode === null && activeListId === "all"
                ? "bg-[#171412] text-white"
                : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#171412] hover:bg-[#F2EEE8]"
            }`}
          >
            Inventario completo ({wines.length})
          </button>

          {customLists.map((list) => {
            const count = list.wineIds.filter((id) => wineIdSet.has(id)).length;
            const isActive = selectionMode === null && activeListId === list.id;
            return (
              <button
                key={list.id}
                type="button"
                onClick={() => {
                  if (selectionMode !== null) cancelSelectionMode();
                  onSelectActiveList(list.id);
                  setRenamingList(false);
                  setConfirmDeleteList(false);
                  setListActionFeedback(null);
                }}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                  isActive
                    ? "bg-[#7A1C2E] text-white"
                    : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#171412] hover:bg-[#F2EEE8]"
                }`}
              >
                {list.name} ({count})
              </button>
            );
          })}
        </div>

        {/* Active Custom List Contextual Bar */}
        {activeCustomList && selectionMode === null && (
          <div className="pt-2.5 border-t border-[#F2EEE8] flex flex-col gap-2.5">
            {renamingList ? (
              <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                <input
                  type="text"
                  value={renameDraft}
                  maxLength={80}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  placeholder="Nombre del listado"
                  className="min-h-[40px] px-3 rounded-xl border border-[#7A1C2E] bg-[#FAF8F5] text-xs font-semibold text-[#171412] flex-1"
                />
                <input
                  type="text"
                  value={renameDescDraft}
                  maxLength={300}
                  onChange={(e) => setRenameDescDraft(e.target.value)}
                  placeholder="Descripción breve (opcional)"
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] flex-1"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingList || !renameDraft.trim()}
                    onClick={handleSaveRename}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] disabled:opacity-50 whitespace-nowrap"
                  >
                    {savingList ? "Guardando..." : "Guardar"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenamingList(false)}
                    className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#6E655F] whitespace-nowrap"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#171412] truncate">
                    Listado activo: {activeCustomList.name}
                  </p>
                  {activeCustomList.description && (
                    <p className="text-[11px] text-[#6E655F] truncate">
                      {activeCustomList.description}
                    </p>
                  )}
                </div>

                {!readOnlyEmployee && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => startEditListMode(activeCustomList)}
                      className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <CheckSquare className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      <span>Editar productos</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setRenameDraft(activeCustomList.name);
                        setRenameDescDraft(activeCustomList.description);
                        setRenamingList(true);
                      }}
                      className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Pencil className="w-3.5 h-3.5 text-[#6E655F]" />
                      <span>Renombrar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onExportList(activeCustomList.id)}
                      className="min-h-[38px] px-3 rounded-xl bg-[#171412] text-white text-xs font-medium hover:bg-[#2E2926] inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Exportar listado</span>
                    </button>

                    {confirmDeleteList ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={savingList}
                          onClick={handleConfirmDeleteList}
                          className="min-h-[38px] px-3 rounded-xl bg-[#B91C1C] text-white text-xs font-semibold hover:bg-[#991B1B] whitespace-nowrap"
                        >
                          {savingList ? "Eliminando..." : "Confirmar"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteList(false)}
                          className="min-h-[38px] px-2.5 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#6E655F] whitespace-nowrap"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteList(true)}
                        className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Eliminar listado</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {!renamingList && wines.length > scopedWines.length && (
              <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E655F]">
                <span>
                  Mostrando solo los{" "}
                  <strong className="text-[#171412]">{scopedWines.length}</strong> producto(s) de{" "}
                  <strong className="text-[#171412]">«{activeCustomList.name}»</strong>. Los productos nuevos escaneados se guardan en{" "}
                  <strong className="text-[#171412]">Inventario completo</strong>.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onSelectActiveList("all");
                    setRenamingList(false);
                    setConfirmDeleteList(false);
                  }}
                  className="text-xs font-semibold text-[#7A1C2E] hover:underline whitespace-nowrap"
                >
                  Ver inventario completo ({wines.length})
                </button>
              </div>
            )}
          </div>
        )}

        {/* Selection Mode Banner */}
        {selectionMode !== null && (
          <div className="pt-2.5 border-t border-[#F2EEE8] flex flex-wrap items-center justify-between gap-2.5">
            <p className="text-xs font-medium text-[#7A1C2E]">
              {selectionMode === "edit" && editingList
                ? `Editando productos de «${editingList.name}»: marcá o desmarcá los productos que quieras.`
                : "Seleccioná los productos que quieras incluir en tu nuevo listado."}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSelectVisibleWines}
                className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
              >
                Seleccionar visibles ({filteredWines.length})
              </button>
              {selectedWineIds.size > 0 && (
                <button
                  type="button"
                  onClick={handleClearSelection}
                  className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs font-medium text-[#6E655F] hover:text-[#171412] whitespace-nowrap"
                >
                  Desmarcar ({selectedWineIds.size})
                </button>
              )}
            </div>
          </div>
        )}

        {listActionFeedback && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs font-medium border flex items-center justify-between gap-2 ${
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
              className="p-1 rounded hover:bg-black/5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Top Search Bar: Filter by Bodega or Varietal */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#6E655F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Buscar vinos por bodega, variedad o código de barras"
            placeholder="Buscar por bodega, variedad o código de barras (ej: Catena, Malbec, 779...)..."
            className="w-full min-h-[44px] pl-10 pr-10 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Limpiar búsqueda"
              className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#6E655F] hover:text-[#171412]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div
          className={`grid grid-cols-1 gap-2.5 lg:w-auto ${
            filterOptions.suppliersList.length > 0 ? "sm:grid-cols-3" : "sm:grid-cols-2"
          }`}
        >
          <select
            value={wineryFilter}
            onChange={(e) => setWineryFilter(e.target.value)}
            aria-label="Filtrar por bodega"
            className="min-h-[44px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] sm:min-w-[175px]"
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
            aria-label="Filtrar por variedad de uva"
            className="min-h-[44px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] sm:min-w-[175px]"
          >
            <option value="all">Todas las variedades</option>
            {filterOptions.varietals.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>

          {filterOptions.suppliersList.length > 0 && (
            <select
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              aria-label="Filtrar por proveedor"
              className="min-h-[44px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] sm:min-w-[175px]"
            >
              <option value="all">Todos los proveedores</option>
              <option value="__none__">Sin proveedor asignado</option>
              {filterOptions.suppliersList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* 4-column Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-[#E6DFD5] rounded-xl p-4">
          <p className="text-xs text-[#6E655F]">Etiquetas únicas</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#171412] mt-1">
            {metrics.uniqueLabels}
          </p>
        </div>
        <div className="bg-white border border-[#E6DFD5] rounded-xl p-4">
          <p className="text-xs text-[#6E655F]">Total botellas</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#171412] mt-1">
            {metrics.totalBottles}
          </p>
        </div>
        <div className="bg-white border border-[#E6DFD5] rounded-xl p-4">
          <p className="text-xs text-[#6E655F]">Valorización total</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#7A1C2E] mt-1 truncate">
            {formatARS(metrics.totalValue)}
          </p>
        </div>
        <div className="bg-white border border-[#E6DFD5] rounded-xl p-4">
          <p className="text-xs text-[#6E655F]">Bodegas registradas</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#171412] mt-1">
            {metrics.uniqueWineries}
          </p>
        </div>
      </div>

      {/* Controls Toolbar */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col gap-3">
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
          <div className="flex items-center gap-1 p-1 bg-[#F2EEE8] rounded-xl overflow-x-auto max-w-full">
            {filterTypes.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  typeFilter === t
                    ? "bg-white text-[#171412] shadow-sm"
                    : "text-[#6E655F] hover:text-[#171412]"
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!readOnlyEmployee && onOpenGlobalCatalog && (
              <button
                type="button"
                onClick={onOpenGlobalCatalog}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#7A1C2E]/30 bg-[#7A1C2E]/[0.06] text-[#7A1C2E] text-xs font-semibold hover:bg-[#7A1C2E]/10 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Base Global</span>
              </button>
            )}

            {!readOnlyEmployee && onOpenListImport && (
              <button
                type="button"
                onClick={onOpenListImport}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-2 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 text-[#7A1C2E]" />
                <span>Importar Excel / PDF</span>
              </button>
            )}

            {!readOnlyEmployee && (
              <button
                type="button"
                onClick={() =>
                  quickPriceEditMode
                    ? exitQuickPriceEditMode()
                    : enterQuickPriceEditMode()
                }
                className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold transition-colors inline-flex items-center gap-2 whitespace-nowrap ${
                  quickPriceEditMode
                    ? "bg-[#7A1C2E] text-white hover:bg-[#9E2A3F]"
                    : "border border-[#7A1C2E]/30 bg-[#7A1C2E]/[0.06] text-[#7A1C2E] hover:bg-[#7A1C2E]/10"
                }`}
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>
                  {quickPriceEditMode ? "Salir de edición" : "Edición rápida"}
                </span>
              </button>
            )}

            {!readOnlyEmployee &&
              (incompleteScopedWines.length > 0 || pendingFocusSet.size > 0) && (
                <button
                  type="button"
                  onClick={() => openOneByOneWizard()}
                  className="min-h-[44px] px-3.5 rounded-xl border border-[#7A1C2E]/35 bg-white text-[#7A1C2E] text-xs font-semibold hover:bg-[#7A1C2E]/[0.06] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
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

            {!readOnlyEmployee && metrics.missingPrices > 0 && (
              <button
                type="button"
                disabled={batchProgress.running}
                onClick={handleBatchEnrich}
                className="min-h-[44px] px-3.5 rounded-xl bg-[#171412] text-white text-xs font-medium hover:bg-[#2E2926] transition-colors inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-60"
              >
                {batchProgress.running ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>
                  {batchProgress.running
                    ? `Buscando ${batchProgress.done}/${batchProgress.total}...`
                    : `Completar ${metrics.missingPrices} precio(s)`}
                </span>
              </button>
            )}

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              aria-label="Ordenar inventario"
              className="min-h-[44px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
            >
              <option value="recent">Más recientes</option>
              <option value="price_desc">Mayor precio</option>
              <option value="price_asc">Menor precio</option>
              <option value="winery_asc">Bodega (A-Z)</option>
              <option value="name_asc">Nombre (A-Z)</option>
            </select>

            <div className="hidden sm:flex items-center p-1 bg-[#F2EEE8] rounded-xl">
              <button
                type="button"
                onClick={() => setViewMode("table")}
                aria-label="Vista tabla"
                className={`min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center transition-colors ${
                  viewMode === "table"
                    ? "bg-white text-[#171412] shadow-sm"
                    : "text-[#6E655F]"
                }`}
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-label="Vista tarjetas"
                className={`min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center transition-colors ${
                  viewMode === "grid"
                    ? "bg-white text-[#171412] shadow-sm"
                    : "text-[#6E655F]"
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#F2EEE8]">
          <div className="flex flex-wrap items-center gap-2.5">
            <p className="text-xs text-[#6E655F] tabular-nums">
              Mostrando <span className="font-semibold text-[#171412]">{filteredWines.length}</span> de{" "}
              {scopedWines.length} etiqueta{scopedWines.length === 1 ? "" : "s"}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="ml-2.5 text-[#7A1C2E] font-medium hover:underline"
                >
                  Limpiar filtros
                </button>
              )}
            </p>
            <span className="text-[11px] text-[#6E655F]/80 hidden sm:inline">
              · Deslizá izquierda para borrar · derecha para sin stock
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-[#6E655F] cursor-pointer min-h-[40px]">
              <input
                type="checkbox"
                checked={onlyMissingPrice}
                onChange={(e) => setOnlyMissingPrice(e.target.checked)}
                className="w-4 h-4 accent-[#7A1C2E]"
              />
              <span>Solo sin precio</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-[#6E655F] cursor-pointer min-h-[40px]">
              <input
                type="checkbox"
                checked={onlyOutOfStock}
                onChange={(e) => setOnlyOutOfStock(e.target.checked)}
                className="w-4 h-4 accent-[#B45309]"
              />
              <span>
                Solo sin stock
                {metrics.outOfStockCount > 0 ? ` (${metrics.outOfStockCount})` : ""}
              </span>
            </label>

            {!readOnlyEmployee &&
              (confirmClear ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClearAll();
                      setConfirmClear(false);
                    }}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#B91C1C] text-white text-xs font-semibold hover:bg-[#991B1B] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Confirmar borrar todo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#6E655F] hover:text-[#171412] whitespace-nowrap"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="min-h-[40px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Borrar todo</span>
                </button>
              ))}
          </div>
        </div>
      </div>

      {quickPriceFeedback && (
        <div
          className={`rounded-2xl px-4 py-3 text-xs font-medium border flex items-center justify-between gap-3 ${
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
        <div className="bg-white border border-[#7A1C2E]/35 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#171412] flex items-center gap-2">
              <Pencil className="w-4 h-4 text-[#7A1C2E] shrink-0" />
              <span>Modo edición rápida en tabla</span>
              <span className="font-mono tabular-nums text-xs text-[#7A1C2E]">
                · {pendingQuickPriceUpdates.length} modificado
                {pendingQuickPriceUpdates.length === 1 ? "" : "s"}
              </span>
            </p>
            <p className="text-xs text-[#6E655F] mt-0.5">
              Escribí el precio y apretá <strong className="text-[#171412]">Enter</strong> o{" "}
              <strong className="text-[#171412]">Tab</strong> para saltar al siguiente producto. Podés filtrar sin perder cambios.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
            <button
              type="button"
              disabled={savingQuickPrices}
              onClick={exitQuickPriceEditMode}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#6E655F] hover:text-[#171412] whitespace-nowrap disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={savingQuickPrices || pendingQuickPriceUpdates.length === 0}
              onClick={() => void handleSaveQuickPrices()}
              className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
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

      {filteredWines.length === 0 ? (
        <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 text-center flex flex-col items-center gap-3">
          <Wine className="w-8 h-8 text-[#C8B9AA]" />
          <p className="text-sm font-semibold text-[#171412]">
            {activeCustomList && selectionMode === null && scopedWines.length === 0
              ? `El listado «${activeCustomList.name}» todavía no tiene productos`
              : "No hay vinos que coincidan con los filtros aplicados"}
          </p>
          <p className="text-xs text-[#6E655F]">
            {activeCustomList && selectionMode === null && scopedWines.length === 0
              ? "Tocá «Editar productos» para seleccionar vinos de tu inventario."
              : "Probá buscar otra bodega o variedad de uva."}
          </p>
          {activeCustomList && selectionMode === null && scopedWines.length === 0 ? (
            <button
              type="button"
              onClick={() => startEditListMode(activeCustomList)}
              className="min-h-[42px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-medium hover:bg-[#9E2A3F] transition-colors"
            >
              Elegir productos para este listado
            </button>
          ) : (
            <button
              type="button"
              onClick={resetAllFilters}
              className="min-h-[42px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-medium hover:bg-[#9E2A3F] transition-colors"
            >
              Mostrar todo el inventario
            </button>
          )}
        </div>
      ) : viewMode === "table" ? (
        <>
          {/* Desktop Ledger List with Swipe-Left-to-Delete & Swipe-Right-to-OutOfStock */}
          <div className="hidden md:block bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <div className={selectionMode !== null ? "min-w-[940px]" : "min-w-[890px]"}>
                <div
                  className={`grid ${
                    selectionMode !== null
                      ? "grid-cols-[44px_64px_minmax(180px,1.5fr)_minmax(130px,1fr)_124px_144px_124px_120px_120px]"
                      : "grid-cols-[64px_minmax(180px,1.5fr)_minmax(130px,1fr)_124px_144px_124px_120px_138px]"
                  } items-center border-b border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#6E655F] px-3 py-3 gap-2`}
                >
                  {selectionMode !== null && (
                    <div className="flex items-center justify-center">Sel.</div>
                  )}
                  <div>Foto</div>
                  <div>Vino y Bodega</div>
                  <div>Varietal / Añada</div>
                  <div className="text-center">Cant.</div>
                  <div className="text-right">Precio Unit. (ARS)</div>
                  <div className="text-right">Subtotal</div>
                  <div>Fuente</div>
                  <div className="text-right">Acciones</div>
                </div>
                <div className="divide-y divide-[#F2EEE8]">
                  {filteredWines.map((wine, rowIdx) => {
                    const img = getDisplayImage(wine);
                    const pendingUpdate = pendingQuickUpdatesById.get(wine.id);
                    const effectivePrice = quickPriceEditMode && pendingUpdate
                      ? pendingUpdate.nextPrice
                      : wine.precio;
                    const subtotal = effectivePrice !== null ? effectivePrice * wine.cantidad : null;
                    const isSelected = selectedWineIds.has(wine.id);
                    const isOutOfStock = Boolean(wine.outOfStock) || wine.cantidad <= 0;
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
                    return (
                      <SwipeToDeleteItem
                        key={wine.id}
                        itemLabel={wine.nombre}
                        disabled={quickPriceEditMode || readOnlyEmployee}
                        onDelete={() => onDeleteWine(wine.id)}
                        onSwipeRight={() => handleToggleOutOfStock(wine)}
                        swipeRightLabel={isOutOfStock ? "Deslizá: En stock" : "Deslizá: Sin stock"}
                        swipeRightReadyLabel={isOutOfStock ? "Soltar: Con stock" : "Soltar: Sin stock"}
                        swipeRightTone={isOutOfStock ? "green" : "amber"}
                        swipeRightIcon={
                          isOutOfStock ? (
                            <PackageCheck className="w-4 h-4 shrink-0" />
                          ) : (
                            <PackageX className="w-4 h-4 shrink-0" />
                          )
                        }
                      >
                        <div
                          className={`grid ${
                            selectionMode !== null
                              ? "grid-cols-[44px_64px_minmax(180px,1.5fr)_minmax(130px,1fr)_124px_144px_124px_120px_120px]"
                              : "grid-cols-[64px_minmax(180px,1.5fr)_minmax(130px,1fr)_124px_144px_124px_120px_138px]"
                          } items-center px-3 py-2.5 gap-2 text-sm transition-colors ${
                            quickPriceEditMode && pendingUpdate
                              ? "bg-[#7A1C2E]/[0.05]"
                              : selectionMode !== null && isSelected
                                ? "bg-[#7A1C2E]/[0.05]"
                                : isOutOfStock
                                  ? "bg-[#FFFBEB]/65 hover:bg-[#FFFBEB]"
                                  : "bg-white hover:bg-[#FAF8F5]/90"
                          }`}
                        >
                          {selectionMode !== null && (
                            <div className="flex items-center justify-center">
                              <button
                                type="button"
                                onClick={() => toggleSelectWine(wine.id)}
                                aria-label={`Seleccionar ${wine.nombre}`}
                                className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center hover:bg-[#F2EEE8]"
                              >
                                {isSelected ? (
                                  <CheckSquare className="w-5 h-5 text-[#7A1C2E]" />
                                ) : (
                                  <Square className="w-5 h-5 text-[#9A9086]" />
                                )}
                              </button>
                            </div>
                          )}
                          <div>
                            <button
                              type="button"
                              tabIndex={quickPriceEditMode ? -1 : undefined}
                              onClick={() => {
                                if (selectionMode !== null) toggleSelectWine(wine.id);
                                else if (!readOnlyEmployee) onSelectWine(wine);
                              }}
                              className={`w-12 h-14 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden flex items-center justify-center transition-colors ${
                                readOnlyEmployee ? "cursor-default" : "hover:border-[#7A1C2E]"
                              } ${isOutOfStock ? "opacity-60 grayscale-[25%]" : ""}`}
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
                                  className={`font-semibold transition-colors line-clamp-1 ${
                                    isOutOfStock
                                      ? "text-[#6E655F] group-hover:text-[#7A1C2E]"
                                      : "text-[#171412] group-hover:text-[#7A1C2E]"
                                  }`}
                                >
                                  {wine.nombre}
                                </p>
                                {isOutOfStock && (
                                  <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#92400E]">
                                    Sin stock
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-[#6E655F] truncate">
                                {[
                                  wine.bodega || "Bodega sin especificar",
                                  wine.region,
                                  wine.codigoBarra ? `Cód: ${wine.codigoBarra}` : "",
                                  wine.codigoBarraCaja
                                    ? `Caja (x${wine.unidadesPorCaja || 6}): ${wine.codigoBarraCaja}`
                                    : "",
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                              {(() => {
                                const supNames = getWineSupplierNames(wine);
                                if (supNames.length === 0) return null;
                                return (
                                  <p className="text-[11px] text-[#7A1C2E] truncate mt-0.5">
                                    Prov: {supNames.join(", ")}
                                  </p>
                                );
                              })()}
                              {(() => {
                                const matchingPromos = getPromotionsAffectingWine(
                                  promotions,
                                  wine,
                                  "pos"
                                );
                                if (matchingPromos.length === 0) return null;
                                return (
                                  <p className="text-[11px] text-[#1E6B43] font-medium truncate mt-0.5">
                                    Promo:{" "}
                                    {matchingPromos
                                      .slice(0, 2)
                                      .map(
                                        (p) =>
                                          `${p.name} (${formatPromoRuleShortLabel(p)})`
                                      )
                                      .join(" · ")}
                                  </p>
                                );
                              })()}
                            </button>
                            {wine.variants && wine.variants.length > 0 && (
                              <div className="mt-1 flex flex-wrap items-center gap-1">
                                {wine.variants.map((v) => {
                                  const vOut = Boolean(v.outOfStock);
                                  return (
                                    <button
                                      key={v.id}
                                      type="button"
                                      tabIndex={quickPriceEditMode ? -1 : undefined}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleToggleVariantOutOfStock(wine, v.id);
                                      }}
                                      title={
                                        vOut
                                          ? `${v.label}: Sin stock (clic para reponer)`
                                          : `${v.label}: En stock (clic para marcar sin stock)`
                                      }
                                      className={`px-1.5 py-0.5 rounded border text-[10px] font-medium transition-colors inline-flex items-center gap-1 ${
                                        vOut
                                          ? "bg-[#FEF3C7] border-[#F59E0B]/50 text-[#92400E] line-through"
                                          : "bg-[#FAF8F5] border-[#E6DFD5] text-[#7A1C2E] hover:border-[#F59E0B]/50 hover:bg-[#FFFBEB]"
                                      }`}
                                    >
                                      <span>{v.label}</span>
                                      {vOut && (
                                        <span className="no-underline font-bold">
                                          · Sin stock
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          <div className="text-xs text-[#6E655F] truncate">
                            {[wine.varietal || wine.tipo, wine.cosecha, wine.volumen]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>

                          <div className="flex items-center justify-center gap-1.5">
                            {!readOnlyEmployee && (
                              <button
                                type="button"
                                tabIndex={quickPriceEditMode ? -1 : undefined}
                                aria-label="Restar botella"
                                onClick={() => {
                                  const nextQty = Math.max(0, wine.cantidad - 1);
                                  onUpdateWine({
                                    ...wine,
                                    cantidad: nextQty,
                                    outOfStock: nextQty === 0 ? true : wine.outOfStock,
                                    updatedAt: new Date().toISOString(),
                                  });
                                }}
                                className="w-8 h-8 rounded-lg border border-[#E6DFD5] flex items-center justify-center hover:bg-[#F2EEE8]"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <span className="w-7 text-center font-mono tabular-nums font-medium text-[#171412]">
                              {wine.cantidad}
                            </span>
                            {!readOnlyEmployee && (
                              <button
                                type="button"
                                tabIndex={quickPriceEditMode ? -1 : undefined}
                                aria-label="Sumar botella"
                                onClick={() => {
                                  const nextQty = wine.cantidad + 1;
                                  onUpdateWine({
                                    ...wine,
                                    cantidad: nextQty,
                                    outOfStock:
                                      wine.cantidad === 0 && wine.outOfStock
                                        ? false
                                        : wine.outOfStock,
                                    updatedAt: new Date().toISOString(),
                                  });
                                }}
                                className="w-8 h-8 rounded-lg border border-[#E6DFD5] flex items-center justify-center hover:bg-[#F2EEE8]"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>

                          <div className="text-right">
                            {quickPriceEditMode ? (
                              <div className="flex flex-col items-end gap-1">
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
                                      aria-label={`Nuevo precio unitario de ${wine.nombre}`}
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
                                      className={`w-full text-right pl-5 pr-2 py-1.5 rounded-lg border font-mono tabular-nums text-xs font-semibold select-text focus:outline-none ${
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
                                      className="w-7 h-7 rounded-lg border border-[#E6DFD5] bg-white text-[#6E655F] hover:text-[#171412] flex items-center justify-center shrink-0"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                                {pendingUpdate && (
                                  <span className="text-[10px] font-mono tabular-nums text-[#6E655F]">
                                    Antes: {formatARS(pendingUpdate.previousPrice)}
                                    {pctChange !== null && pctChange !== 0 && (
                                      <span
                                        className={`ml-1 font-semibold ${
                                          pctChange > 0
                                            ? "text-[#7A1C2E]"
                                            : "text-[#1E6B43]"
                                        }`}
                                      >
                                        ({pctChange > 0 ? `+${pctChange}%` : `${pctChange}%`})
                                      </span>
                                    )}
                                  </span>
                                )}
                              </div>
                            ) : readOnlyEmployee ? (
                              <span className="font-mono tabular-nums text-xs font-semibold text-[#171412]">
                                {formatARS(wine.precio)}
                              </span>
                            ) : (
                              <div className="flex flex-col items-end gap-0.5">
                                <DesktopPriceInput
                                  wine={wine}
                                  onCommit={(nextPrice) =>
                                    onUpdateWine(
                                      appendWinePriceHistoryIfChanged(
                                        wine,
                                        {
                                          ...wine,
                                          precio: nextPrice,
                                          fuentePrecio: nextPrice !== null ? "Manual" : "",
                                          updatedAt: new Date().toISOString(),
                                        },
                                        "Edición directa en tabla"
                                      )
                                    )
                                  }
                                />
                                {(wine.precioMayorista != null || wine.costo != null) && (
                                  <span className="text-[10px] font-mono tabular-nums text-[#6E655F] truncate max-w-full">
                                    {[
                                      wine.precioMayorista != null
                                        ? `May: ${formatARS(wine.precioMayorista)}`
                                        : "",
                                      wine.costo != null
                                        ? `Costo: ${formatARS(wine.costo)}`
                                        : "",
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="text-right font-mono tabular-nums font-semibold text-[#171412]">
                            {formatARS(subtotal)}
                          </div>

                          <div className="text-xs text-[#6E655F]">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate max-w-[96px]">
                                {wine.fuentePrecio || "Escaneo"}
                              </span>
                              {wine.productoUrl && (
                                <a
                                  href={wine.productoUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  tabIndex={quickPriceEditMode ? -1 : undefined}
                                  aria-label="Abrir enlace en tienda"
                                  className="text-[#7A1C2E] hover:opacity-80 shrink-0"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-end gap-1">
                            {readOnlyEmployee ? (
                              <span className="text-[11px] font-medium text-[#6E655F]">
                                Solo lectura
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  tabIndex={quickPriceEditMode ? -1 : undefined}
                                  aria-label={
                                    isOutOfStock
                                      ? `Marcar ${wine.nombre} con stock`
                                      : `Marcar ${wine.nombre} fuera de stock`
                                  }
                                  title={
                                    isOutOfStock
                                      ? "Marcar con stock (reponer)"
                                      : "Marcar fuera de stock"
                                  }
                                  onClick={() => handleToggleOutOfStock(wine)}
                                  className={`w-8 h-8 rounded-lg inline-flex items-center justify-center border transition-colors ${
                                    isOutOfStock
                                      ? "bg-[#FEF3C7] border-[#F59E0B]/50 text-[#92400E] hover:bg-[#ECFDF5] hover:border-[#A7F3D0] hover:text-[#065F46]"
                                      : "border-transparent text-[#6E655F] hover:text-[#B45309] hover:bg-[#FFFBEB]"
                                  }`}
                                >
                                  {isOutOfStock ? (
                                    <PackageCheck className="w-4 h-4" />
                                  ) : (
                                    <PackageX className="w-4 h-4" />
                                  )}
                                </button>
                                {activeCustomList && selectionMode === null && (
                                  <button
                                    type="button"
                                    tabIndex={quickPriceEditMode ? -1 : undefined}
                                    aria-label={`Quitar ${wine.nombre} de ${activeCustomList.name}`}
                                    title={`Quitar de ${activeCustomList.name}`}
                                    onClick={() =>
                                      void onRemoveWineFromList(activeCustomList.id, wine.id)
                                    }
                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#6E655F] hover:text-[#7A1C2E] hover:bg-[#FAF8F5]"
                                  >
                                    <ListMinus className="w-4 h-4" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  tabIndex={quickPriceEditMode ? -1 : undefined}
                                  aria-label={`Elegir imagen para ${wine.nombre}`}
                                  title="Elegir imagen (10 opciones)"
                                  onClick={() =>
                                    onSelectWine(wine, { openImagePicker: true })
                                  }
                                  className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#6E655F] hover:text-[#7A1C2E] hover:bg-[#FAF8F5]"
                                >
                                  <ImageIcon className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  tabIndex={quickPriceEditMode ? -1 : undefined}
                                  aria-label={`Eliminar ${wine.nombre}`}
                                  onClick={() => onDeleteWine(wine.id)}
                                  className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#6E655F] hover:text-[#B91C1C] hover:bg-[#FEF2F2]"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </SwipeToDeleteItem>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Mobile Card List with Swipe-Left-to-Delete & Swipe-Right-to-OutOfStock */}
          <div className="md:hidden flex flex-col gap-3">
            <p className="text-[11px] text-[#6E655F] px-1">
              {quickPriceEditMode
                ? "Editá los precios directo y tocá «Siguiente» en el teclado para pasar al siguiente vino."
                : "Deslizá a la izquierda para borrar o a la derecha para marcar sin stock."}
            </p>
            {filteredWines.map((wine, rowIdx) => {
              const img = getDisplayImage(wine);
              const pendingUpdate = pendingQuickUpdatesById.get(wine.id);
              const effectivePrice = quickPriceEditMode && pendingUpdate
                ? pendingUpdate.nextPrice
                : wine.precio;
              const subtotal = effectivePrice !== null ? effectivePrice * wine.cantidad : null;
              const isSelected = selectedWineIds.has(wine.id);
              const isOutOfStock = Boolean(wine.outOfStock) || wine.cantidad <= 0;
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
              return (
                <SwipeToDeleteItem
                  key={wine.id}
                  itemLabel={wine.nombre}
                  disabled={quickPriceEditMode || readOnlyEmployee}
                  onDelete={() => onDeleteWine(wine.id)}
                  onSwipeRight={() => handleToggleOutOfStock(wine)}
                  swipeRightLabel={isOutOfStock ? "Deslizá: Con stock" : "Deslizá: Sin stock"}
                  swipeRightReadyLabel={isOutOfStock ? "Soltar: Con stock" : "Soltar: Sin stock"}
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
                        : isOutOfStock
                          ? "border-[#F59E0B]/50"
                          : "border-[#E6DFD5]"
                  }`}
                >
                  <div
                    className={`p-3.5 flex flex-col gap-3 ${
                      quickPriceEditMode && pendingUpdate
                        ? "bg-[#7A1C2E]/[0.04]"
                        : selectionMode !== null && isSelected
                          ? "bg-[#7A1C2E]/[0.04]"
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
                        className={`w-16 h-20 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden shrink-0 flex items-center justify-center ${
                          isOutOfStock ? "opacity-60 grayscale-[25%]" : ""
                        }`}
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
                        <div className="flex items-start gap-1.5 flex-wrap">
                          <p
                            className={`text-sm font-semibold line-clamp-2 ${
                              isOutOfStock ? "text-[#6E655F]" : "text-[#171412]"
                            }`}
                          >
                            {wine.nombre}
                          </p>
                          {isOutOfStock && (
                            <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#92400E]">
                              Sin stock
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#6E655F] mt-0.5 truncate">
                          {[wine.bodega || "Sin bodega", wine.varietal, wine.cosecha]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        <p className="text-[11px] text-[#6E655F] mt-1 truncate">
                          {wine.fuentePrecio ? `Fuente: ${wine.fuentePrecio}` : "Escaneo cámara"}
                          {wine.codigoBarra ? (
                            <span className="font-mono"> · Cód: {wine.codigoBarra}</span>
                          ) : null}
                          {wine.codigoBarraCaja ? (
                            <span className="font-mono">
                              {" "}
                              · Caja (x{wine.unidadesPorCaja || 6}): {wine.codigoBarraCaja}
                            </span>
                          ) : null}
                        </p>
                        {(() => {
                          const supNames = getWineSupplierNames(wine);
                          if (supNames.length === 0) return null;
                          return (
                            <p className="text-[11px] text-[#7A1C2E] mt-0.5 truncate">
                              Prov: {supNames.join(", ")}
                            </p>
                          );
                        })()}
                        {(() => {
                          const matchingPromos = getPromotionsAffectingWine(
                            promotions,
                            wine,
                            "pos"
                          );
                          if (matchingPromos.length === 0) return null;
                          return (
                            <p className="text-[11px] text-[#1E6B43] font-medium mt-0.5 truncate">
                              Promo:{" "}
                              {matchingPromos
                                .slice(0, 2)
                                .map((p) => `${p.name} (${formatPromoRuleShortLabel(p)})`)
                                .join(" · ")}
                            </p>
                          );
                        })()}
                      </button>

                      {!readOnlyEmployee && (
                        <div className="flex flex-col gap-1 shrink-0">
                          <button
                            type="button"
                            aria-label={
                              isOutOfStock
                                ? `Marcar ${wine.nombre} con stock`
                                : `Marcar ${wine.nombre} fuera de stock`
                            }
                            title={isOutOfStock ? "Marcar con stock" : "Marcar sin stock"}
                            onClick={() => handleToggleOutOfStock(wine)}
                            className={`min-h-[40px] min-w-[44px] rounded-xl border flex items-center justify-center transition-colors ${
                              isOutOfStock
                                ? "border-[#F59E0B]/50 bg-[#FEF3C7] text-[#92400E]"
                                : "border-[#E6DFD5] bg-[#FAF8F5] text-[#6E655F] hover:text-[#B45309]"
                            }`}
                          >
                            {isOutOfStock ? (
                              <PackageCheck className="w-4 h-4" />
                            ) : (
                              <PackageX className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            aria-label={`Elegir imagen para ${wine.nombre}`}
                            onClick={() => onSelectWine(wine, { openImagePicker: true })}
                            className="min-h-[40px] min-w-[44px] rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] flex items-center justify-center text-[#7A1C2E]"
                          >
                            <ImageIcon className="w-4 h-4" />
                          </button>
                          {activeCustomList && selectionMode === null && (
                            <button
                              type="button"
                              aria-label={`Quitar ${wine.nombre} de ${activeCustomList.name}`}
                              onClick={() =>
                                void onRemoveWineFromList(activeCustomList.id, wine.id)
                              }
                              className="min-h-[40px] min-w-[44px] rounded-xl border border-[#E6DFD5] bg-white flex items-center justify-center text-[#6E655F] hover:text-[#7A1C2E]"
                            >
                              <ListMinus className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {wine.variants && wine.variants.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-semibold text-[#6E655F]">
                          Cepas (tocar para stock):
                        </span>
                        {wine.variants.map((v) => {
                          const vOut = Boolean(v.outOfStock);
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => handleToggleVariantOutOfStock(wine, v.id)}
                              className={`min-h-[28px] px-2 py-0.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                                vOut
                                  ? "bg-[#FEF3C7] border-[#F59E0B]/50 text-[#92400E]"
                                  : "bg-[#FAF8F5] border-[#E6DFD5] text-[#7A1C2E] hover:border-[#F59E0B]/50"
                              }`}
                            >
                              <span className={vOut ? "line-through" : ""}>
                                {v.label}
                              </span>
                              {vOut && (
                                <span className="text-[10px] font-bold">
                                  · Sin stock
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="pt-2.5 border-t border-[#F2EEE8] flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        {!readOnlyEmployee && (
                          <button
                            type="button"
                            aria-label="Restar botella"
                            onClick={() => {
                              const nextQty = Math.max(0, wine.cantidad - 1);
                              onUpdateWine({
                                ...wine,
                                cantidad: nextQty,
                                outOfStock: nextQty === 0 ? true : wine.outOfStock,
                                updatedAt: new Date().toISOString(),
                              });
                            }}
                            className="min-h-[44px] min-w-[44px] rounded-xl border border-[#E6DFD5] flex items-center justify-center"
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                        )}
                        <span className="px-2 text-center font-mono tabular-nums text-sm font-semibold">
                          {readOnlyEmployee ? `Stock: ${wine.cantidad}` : wine.cantidad}
                        </span>
                        {!readOnlyEmployee && (
                          <button
                            type="button"
                            aria-label="Sumar botella"
                            onClick={() => {
                              const nextQty = wine.cantidad + 1;
                              onUpdateWine({
                                ...wine,
                                cantidad: nextQty,
                                outOfStock:
                                  wine.cantidad === 0 && wine.outOfStock
                                    ? false
                                    : wine.outOfStock,
                                updatedAt: new Date().toISOString(),
                              });
                            }}
                            className="min-h-[44px] min-w-[44px] rounded-xl border border-[#E6DFD5] flex items-center justify-center"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {quickPriceEditMode ? (
                        <div className="flex flex-col items-end gap-1 flex-1 min-w-[175px]">
                          <div className="flex items-center gap-1.5 w-full justify-end">
                            <div className="relative flex-1 max-w-[160px]">
                              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-[#6E655F] pointer-events-none">
                                $
                              </span>
                              <input
                                ref={(el) => {
                                  if (el) mobileQuickInputRefs.current.set(wine.id, el);
                                  else mobileQuickInputRefs.current.delete(wine.id);
                                }}
                                type="number"
                                inputMode="numeric"
                                enterKeyHint={
                                  rowIdx < filteredWines.length - 1 ? "next" : "done"
                                }
                                min={0}
                                step={1}
                                value={quickInputValue}
                                placeholder="Sin precio"
                                aria-label={`Nuevo precio unitario de ${wine.nombre}`}
                                onFocus={(e) => e.currentTarget.select()}
                                onChange={(e) =>
                                  handleQuickDraftChange(wine, e.target.value)
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === "ArrowDown") {
                                    e.preventDefault();
                                    if (rowIdx < filteredWines.length - 1) {
                                      focusAdjacentQuickInput(rowIdx, 1, "mobile");
                                    } else {
                                      e.currentTarget.blur();
                                    }
                                  } else if (e.key === "ArrowUp") {
                                    e.preventDefault();
                                    focusAdjacentQuickInput(rowIdx, -1, "mobile");
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    revertSingleQuickPrice(wine.id);
                                  }
                                }}
                                className={`w-full min-h-[44px] pl-6 pr-2.5 rounded-xl border text-right font-mono tabular-nums text-sm font-semibold select-text focus:outline-none ${
                                  pendingUpdate
                                    ? "border-[#7A1C2E] bg-white text-[#7A1C2E] ring-1 ring-[#7A1C2E]/25"
                                    : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] focus:border-[#7A1C2E] focus:bg-white"
                                }`}
                              />
                            </div>
                            {pendingUpdate && (
                              <button
                                type="button"
                                onClick={() => revertSingleQuickPrice(wine.id)}
                                aria-label={`Deshacer precio de ${wine.nombre}`}
                                className="min-h-[44px] min-w-[40px] rounded-xl border border-[#E6DFD5] bg-white text-[#6E655F] flex items-center justify-center shrink-0"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          {pendingUpdate ? (
                            <span className="text-[11px] font-mono tabular-nums text-[#6E655F]">
                              Antes: {formatARS(pendingUpdate.previousPrice)}
                              {pctChange !== null && pctChange !== 0 && (
                                <span
                                  className={`ml-1 font-semibold ${
                                    pctChange > 0
                                      ? "text-[#7A1C2E]"
                                      : "text-[#1E6B43]"
                                  }`}
                                >
                                  ({pctChange > 0 ? `+${pctChange}%` : `${pctChange}%`})
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-[11px] font-mono tabular-nums text-[#6E655F]">
                              Subtotal: {formatARS(subtotal)}
                            </span>
                          )}
                        </div>
                      ) : readOnlyEmployee ? (
                        <div className="text-right">
                          <span className="text-sm font-mono font-semibold tabular-nums text-[#7A1C2E]">
                            {formatARS(wine.precio)}
                          </span>
                        </div>
                      ) : (
                        <InlineUnitPriceEditor
                          wine={wine}
                          subtotal={subtotal}
                          variant="mobile"
                          onCommit={(nextPrice) =>
                            onUpdateWine(
                              appendWinePriceHistoryIfChanged(
                                wine,
                                {
                                  ...wine,
                                  precio: nextPrice,
                                  fuentePrecio: nextPrice !== null ? "Manual" : "",
                                  updatedAt: new Date().toISOString(),
                                },
                                "Edición inline móvil"
                              )
                            )
                          }
                        />
                      )}
                    </div>
                  </div>
                </SwipeToDeleteItem>
              );
            })}
          </div>
        </>
      ) : (
        /* Grid Gallery View with Swipe-Left-to-Delete & Swipe-Right-to-OutOfStock */
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredWines.map((wine, rowIdx) => {
            const img = getDisplayImage(wine);
            const pendingUpdate = pendingQuickUpdatesById.get(wine.id);
            const isSelected = selectedWineIds.has(wine.id);
            const isOutOfStock = Boolean(wine.outOfStock) || wine.cantidad <= 0;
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
            return (
              <SwipeToDeleteItem
                key={wine.id}
                itemLabel={wine.nombre}
                disabled={quickPriceEditMode || readOnlyEmployee}
                onDelete={() => onDeleteWine(wine.id)}
                onSwipeRight={() => handleToggleOutOfStock(wine)}
                swipeRightLabel={isOutOfStock ? "Deslizá: Con stock" : "Deslizá: Sin stock"}
                swipeRightReadyLabel={isOutOfStock ? "Soltar: Con stock" : "Soltar: Sin stock"}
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
                      : isOutOfStock
                        ? "border-[#F59E0B]/50"
                        : "border-[#E6DFD5]"
                }`}
              >
                <div
                  className={`flex flex-col h-full ${
                    quickPriceEditMode && pendingUpdate
                      ? "bg-[#7A1C2E]/[0.04]"
                      : selectionMode !== null && isSelected
                        ? "bg-[#7A1C2E]/[0.04]"
                        : isOutOfStock
                          ? "bg-[#FFFBEB]/65"
                          : "bg-white"
                  }`}
                >
                  <div className="relative">
                    <button
                      type="button"
                      tabIndex={quickPriceEditMode ? -1 : undefined}
                      onClick={() => {
                        if (selectionMode !== null) toggleSelectWine(wine.id);
                        else if (!readOnlyEmployee) onSelectWine(wine);
                      }}
                      className={`aspect-[4/3] w-full bg-[#FAF8F5] border-b border-[#E6DFD5] overflow-hidden flex items-center justify-center ${
                        isOutOfStock ? "opacity-60 grayscale-[25%]" : ""
                      }`}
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
                    {isOutOfStock && (
                      <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-[#FEF3C7] border border-[#F59E0B]/50 text-[#92400E] text-[11px] font-bold uppercase tracking-wide shadow-xs">
                        Sin stock
                      </span>
                    )}
                    {selectionMode !== null && (
                      <button
                        type="button"
                        onClick={() => toggleSelectWine(wine.id)}
                        aria-label={`Seleccionar ${wine.nombre}`}
                        className="absolute top-2.5 right-2.5 min-h-[44px] min-w-[44px] rounded-xl bg-white/95 border border-[#E6DFD5] shadow-sm flex items-center justify-center"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-5 h-5 text-[#7A1C2E]" />
                        ) : (
                          <Square className="w-5 h-5 text-[#6E655F]" />
                        )}
                      </button>
                    )}
                  </div>
                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    <button
                      type="button"
                      tabIndex={quickPriceEditMode ? -1 : undefined}
                      onClick={() => {
                        if (selectionMode !== null) toggleSelectWine(wine.id);
                        else if (!readOnlyEmployee) onSelectWine(wine);
                      }}
                      className="text-left"
                    >
                      <h3
                        className={`text-base font-semibold line-clamp-1 ${
                          isOutOfStock ? "text-[#6E655F]" : "text-[#171412]"
                        }`}
                      >
                        {wine.nombre}
                      </h3>
                      <p className="text-xs text-[#6E655F] mt-0.5 truncate">
                        {[
                          wine.bodega,
                          wine.varietal,
                          wine.cosecha,
                          wine.codigoBarra ? `Cód: ${wine.codigoBarra}` : "",
                          wine.codigoBarraCaja
                            ? `Caja (x${wine.unidadesPorCaja || 6}): ${wine.codigoBarraCaja}`
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {(() => {
                        const supNames = getWineSupplierNames(wine);
                        if (supNames.length === 0) return null;
                        return (
                          <p className="text-[11px] text-[#7A1C2E] mt-0.5 truncate">
                            Prov: {supNames.join(", ")}
                          </p>
                        );
                      })()}
                      {(() => {
                        const matchingPromos = getPromotionsAffectingWine(
                          promotions,
                          wine,
                          "pos"
                        );
                        if (matchingPromos.length === 0) return null;
                        return (
                          <p className="text-[11px] text-[#1E6B43] font-medium mt-0.5 truncate">
                            Promo:{" "}
                            {matchingPromos
                              .slice(0, 2)
                              .map((p) => `${p.name} (${formatPromoRuleShortLabel(p)})`)
                              .join(" · ")}
                          </p>
                        );
                      })()}
                    </button>
                    {wine.variants && wine.variants.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {wine.variants.map((v) => {
                          const vOut = Boolean(v.outOfStock);
                          return (
                            <button
                              key={v.id}
                              type="button"
                              tabIndex={quickPriceEditMode ? -1 : undefined}
                              onClick={() => handleToggleVariantOutOfStock(wine, v.id)}
                              className={`min-h-[26px] px-2 py-0.5 rounded-md border text-[10px] font-medium inline-flex items-center gap-1 transition-colors ${
                                vOut
                                  ? "bg-[#FEF3C7] border-[#F59E0B]/50 text-[#92400E]"
                                  : "bg-[#FAF8F5] border-[#E6DFD5] text-[#7A1C2E] hover:border-[#F59E0B]/50"
                              }`}
                            >
                              <span className={vOut ? "line-through" : ""}>
                                {v.label}
                              </span>
                              {vOut && <span className="font-bold">· Sin stock</span>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="pt-2 border-t border-[#F2EEE8] flex flex-wrap items-center justify-between gap-2">
                      {quickPriceEditMode ? (
                        <div className="flex flex-col gap-1 w-full">
                          <div className="flex items-center gap-1.5 w-full">
                            <div className="relative flex-1">
                              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-[#6E655F] pointer-events-none">
                                $
                              </span>
                              <input
                                ref={(el) => {
                                  if (el) desktopQuickInputRefs.current.set(wine.id, el);
                                  else desktopQuickInputRefs.current.delete(wine.id);
                                }}
                                type="number"
                                inputMode="numeric"
                                enterKeyHint={
                                  rowIdx < filteredWines.length - 1 ? "next" : "done"
                                }
                                min={0}
                                step={1}
                                value={quickInputValue}
                                placeholder="Sin precio"
                                aria-label={`Nuevo precio unitario de ${wine.nombre}`}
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
                                className={`w-full min-h-[40px] pl-6 pr-2.5 rounded-xl border text-right font-mono tabular-nums text-sm font-semibold select-text focus:outline-none ${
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
                                className="min-h-[40px] min-w-[38px] rounded-xl border border-[#E6DFD5] bg-white text-[#6E655F] hover:text-[#171412] flex items-center justify-center shrink-0"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          {pendingUpdate && (
                            <span className="text-[11px] font-mono tabular-nums text-[#6E655F]">
                              Antes: {formatARS(pendingUpdate.previousPrice)}
                              {pctChange !== null && pctChange !== 0 && (
                                <span
                                  className={`ml-1 font-semibold ${
                                    pctChange > 0
                                      ? "text-[#7A1C2E]"
                                      : "text-[#1E6B43]"
                                  }`}
                                >
                                  ({pctChange > 0 ? `+${pctChange}%` : `${pctChange}%`})
                                </span>
                              )}
                            </span>
                          )}
                        </div>
                      ) : readOnlyEmployee ? (
                        <span className="text-sm font-mono font-semibold tabular-nums text-[#171412]">
                          {formatARS(wine.precio)}
                        </span>
                      ) : (
                        <div className="flex flex-col">
                          <InlineUnitPriceEditor
                            wine={wine}
                            variant="grid"
                            onCommit={(nextPrice) =>
                              onUpdateWine(
                                appendWinePriceHistoryIfChanged(
                                  wine,
                                  {
                                    ...wine,
                                    precio: nextPrice,
                                    fuentePrecio: nextPrice !== null ? "Manual" : "",
                                    updatedAt: new Date().toISOString(),
                                  },
                                  "Edición inline ficha"
                                )
                              )
                            }
                          />
                          {(wine.precioMayorista != null || wine.costo != null) && (
                            <span className="text-[10px] font-mono tabular-nums text-[#6E655F]">
                              {[
                                wine.precioMayorista != null
                                  ? `May: ${formatARS(wine.precioMayorista)}`
                                  : "",
                                wine.costo != null
                                  ? `Costo: ${formatARS(wine.costo)}`
                                  : "",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="flex items-center gap-1.5 ml-auto flex-wrap">
                        {!readOnlyEmployee && (
                          <>
                            <button
                              type="button"
                              tabIndex={quickPriceEditMode ? -1 : undefined}
                              onClick={() => handleToggleOutOfStock(wine)}
                              className={`min-h-[36px] px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                                isOutOfStock
                                  ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] hover:bg-[#D1FAE5]"
                                  : "border-[#F59E0B]/40 bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7]"
                              }`}
                            >
                              {isOutOfStock ? (
                                <>
                                  <PackageCheck className="w-3.5 h-3.5" />
                                  <span>Reponer</span>
                                </>
                              ) : (
                                <>
                                  <PackageX className="w-3.5 h-3.5" />
                                  <span>Sin stock</span>
                                </>
                              )}
                            </button>
                            {activeCustomList && selectionMode === null && (
                              <button
                                type="button"
                                onClick={() =>
                                  void onRemoveWineFromList(activeCustomList.id, wine.id)
                                }
                                aria-label={`Quitar ${wine.nombre} de ${activeCustomList.name}`}
                                title={`Quitar de ${activeCustomList.name}`}
                                className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-[11px] font-medium text-[#6E655F] hover:text-[#7A1C2E] inline-flex items-center gap-1 whitespace-nowrap"
                              >
                                <ListMinus className="w-3.5 h-3.5" />
                                <span>Quitar</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onSelectWine(wine, { openImagePicker: true })}
                              className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[11px] font-medium text-[#171412] inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <ImageIcon className="w-3.5 h-3.5 text-[#7A1C2E]" />
                              <span>Foto</span>
                            </button>
                          </>
                        )}
                        <span className="text-xs font-mono tabular-nums text-[#6E655F]">
                          {wine.cantidad} bot.
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </SwipeToDeleteItem>
            );
          })}
        </div>
      )}

      {/* Sticky Bottom Selection Action Bar */}
      {selectionMode !== null && (
        <div className="sticky bottom-18 md:bottom-4 z-30 bg-white border border-[#7A1C2E]/35 rounded-2xl p-4 shadow-2xl flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-[#171412] tabular-nums">
              {selectedWineIds.size} producto{selectedWineIds.size === 1 ? "" : "s"} seleccionado{selectedWineIds.size === 1 ? "" : "s"}
            </p>

            {selectionMode === "create" && customLists.length > 0 && (
              <div className="flex items-center gap-1 p-1 bg-[#F2EEE8] rounded-xl">
                <button
                  type="button"
                  onClick={() => setCreateTargetMode("new")}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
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
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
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

          <div className="flex flex-col md:flex-row gap-2.5 items-stretch md:items-center">
            {selectionMode === "edit" && editingList ? (
              <p className="text-xs text-[#6E655F] flex-1">
                Guardando selección de productos en <span className="font-semibold text-[#171412]">«{editingList.name}»</span>.
              </p>
            ) : createTargetMode === "existing" && customLists.length > 0 ? (
              <select
                value={targetExistingListId}
                onChange={(e) => setTargetExistingListId(e.target.value)}
                aria-label="Elegir listado existente"
                className="min-h-[44px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-medium text-[#171412] flex-1"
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
                  placeholder="Nombre del nuevo listado (ej: Carta Salón, Promo Malbec)..."
                  aria-label="Nombre del nuevo listado"
                  className="min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] flex-1"
                />
                <input
                  type="text"
                  value={newListDescription}
                  maxLength={300}
                  onChange={(e) => setNewListDescription(e.target.value)}
                  placeholder="Descripción breve (opcional)"
                  aria-label="Descripción del listado"
                  className="min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] md:max-w-[240px]"
                />
              </>
            )}

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={cancelSelectionMode}
                disabled={savingList}
                className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold text-[#6E655F] hover:text-[#171412] whitespace-nowrap"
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
                className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs sm:text-sm font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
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

      {/* Sticky Bottom Quick Price Save Bar */}
      {quickPriceEditMode && (
        <div className="sticky bottom-18 md:bottom-4 z-30 bg-white border border-[#7A1C2E]/35 rounded-2xl p-3.5 sm:p-4 shadow-2xl flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#171412] tabular-nums">
              {pendingQuickPriceUpdates.length === 0
                ? "Edición rápida activa · sin cambios pendientes"
                : `${pendingQuickPriceUpdates.length} precio${
                    pendingQuickPriceUpdates.length === 1 ? "" : "s"
                  } modificado${pendingQuickPriceUpdates.length === 1 ? "" : "s"}`}
            </p>
            <p className="text-[11px] text-[#6E655F] hidden sm:block">
              Se guardan todos juntos en la nube en un único lote.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 ml-auto">
            <button
              type="button"
              disabled={savingQuickPrices}
              onClick={exitQuickPriceEditMode}
              className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold text-[#6E655F] hover:text-[#171412] whitespace-nowrap disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={savingQuickPrices || pendingQuickPriceUpdates.length === 0}
              onClick={() => void handleSaveQuickPrices()}
              className="min-h-[42px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs sm:text-sm font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
            >
              {savingQuickPrices ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>
                {savingQuickPrices
                  ? "Guardando..."
                  : `Guardar todos (${pendingQuickPriceUpdates.length})`}
              </span>
            </button>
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
                  {activeWizardWine.precioSugeridoBodega ? (
                    <span className="text-[11px] font-mono text-[#7A1C2E]">
                      Precio sugerido referencia: {formatARS(activeWizardWine.precioSugeridoBodega)}
                    </span>
                  ) : null}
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
