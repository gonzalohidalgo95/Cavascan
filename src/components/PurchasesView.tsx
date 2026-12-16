import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  CreditCard,
  Globe,
  ListChecks,
  PackagePlus,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  ScanBarcode,
  ScanLine,
  Search,
  Trash2,
  Wine,
  X,
} from "lucide-react";
import {
  addDaysToIsoDate,
  computePurchaseTotals,
  formatPaymentTermLabel,
  getTodayIsoDate,
  PAYMENT_TERM_OPTIONS,
  PURCHASE_RECEIPT_TYPES,
  PURCHASE_TAX_PRESETS,
  resolveTermDays,
  type ImportedPurchaseDraft,
  type PaymentTermType,
  type PurchasePriceDecision,
  type PurchaseReceiptType,
  type PurchaseRecord,
  type PurchaseScheduleItem,
  type PurchasesSubTab,
  type Supplier,
} from "../types/erp";
import {
  computePriceFromCostAndMarkup,
  type PriceMarkupMode,
  type WineItem,
} from "../types/wine";
import {
  findWineByBarcode,
  normalizeBarcode,
  playPosBeep,
} from "../lib/barcodeUtils";
import { formatARS, matchesWineSearch } from "../lib/storage";
import {
  buildWineItemFromGlobalProduct,
  findGlobalProductByBarcode,
  type GlobalCatalogProduct,
} from "../lib/globalCatalog";
import BarcodeCameraModal from "./BarcodeCameraModal";
import PurchaseInvoiceScannerTab from "./PurchaseInvoiceScannerTab";

interface DraftTaxConfig {
  id: string;
  label: string;
  kind: "percent" | "fixed";
  rateOrAmount: number;
  enabled: boolean;
  isCustom?: boolean;
}

interface DraftPurchaseLine {
  lineId: string;
  wineId: string;
  nombre: string;
  codigoBarra: string;
  entryMode: "unit" | "box";
  boxCount: number;
  unitsPerBox: number;
  priceIncludesTax: boolean;
  priceInputMode: "unit" | "box";
  enteredPrice: number;
}

interface PurchasesViewProps {
  activeSubTab: PurchasesSubTab;
  onChangeSubTab: (sub: PurchasesSubTab) => void;
  suppliers: Supplier[];
  wines: WineItem[];
  purchases: PurchaseRecord[];
  editingPurchase: PurchaseRecord | null;
  preselectedSupplierId: string | null;
  controlSupplierFilter: string;
  onChangeControlSupplierFilter: (supplierId: string) => void;
  onClearEditingPurchase: () => void;
  onStartEditPurchase: (purchase: PurchaseRecord) => void;
  onSavePurchase: (
    purchase: Omit<PurchaseRecord, "createdAt" | "updatedAt"> & {
      createdAt?: string;
      updatedAt?: string;
    },
    previousPurchase?: PurchaseRecord | null,
    priceDecisions?: PurchasePriceDecision[]
  ) => Promise<PurchaseRecord>;
  onDeletePurchase: (
    purchase: PurchaseRecord,
    revertStock: boolean
  ) => Promise<void>;
  onQuickCreateSupplier: (
    supplier: Omit<Supplier, "createdAt" | "updatedAt">
  ) => Promise<Supplier>;
  onCreateWinesFromInvoice?: (
    items: Array<{
      tempKey: string;
      nombre: string;
      bodega: string;
      varietal: string;
      tipo: string;
      volumen: string;
      codigoBarra: string;
      unidadesPorCaja: number;
      costo: number | null;
      supplierId: string;
      supplierName: string;
      notas: string;
    }>
  ) => Promise<Record<string, string>>;
  onGoToPayPurchase: (supplierId: string, purchaseId: string) => void;
  onGoToManualArticle: () => void;
  pendingPurchaseIds?: Set<string>;
  disablePhotoPurchaseImport?: boolean;
  disableGlobalCatalog?: boolean;
  onQuickCreateFromGlobalCatalog?: (
    wine: WineItem
  ) => Promise<WineItem | null> | WineItem | null;
  aiQuota?: {
    usedScans: number;
    limit: number;
    remaining: number;
    isSuperAdmin?: boolean;
  } | null;
}

function buildInitialTaxes(fromPurchase?: PurchaseRecord | null): DraftTaxConfig[] {
  const existingMap = new Map((fromPurchase?.taxes ?? []).map((t) => [t.id, t]));
  const base: DraftTaxConfig[] = PURCHASE_TAX_PRESETS.map((preset) => {
    const found = existingMap.get(preset.id);
    if (found) {
      return {
        id: preset.id,
        label: found.label || preset.label,
        kind: found.kind,
        rateOrAmount: found.rateOrAmount,
        enabled: true,
      };
    }
    return {
      id: preset.id,
      label: preset.label,
      kind: preset.kind,
      rateOrAmount: preset.defaultRateOrAmount,
      enabled: !fromPurchase && preset.id === "iva_21",
    };
  });

  if (fromPurchase) {
    const presetIds = new Set(PURCHASE_TAX_PRESETS.map((p) => p.id));
    for (const t of fromPurchase.taxes) {
      if (!presetIds.has(t.id)) {
        base.push({
          id: t.id,
          label: t.label,
          kind: t.kind,
          rateOrAmount: t.rateOrAmount,
          enabled: true,
          isCustom: true,
        });
      }
    }
  }
  return base;
}

export default function PurchasesView({
  activeSubTab,
  onChangeSubTab,
  suppliers,
  wines,
  purchases,
  editingPurchase,
  preselectedSupplierId,
  controlSupplierFilter,
  onChangeControlSupplierFilter,
  onClearEditingPurchase,
  onStartEditPurchase,
  onSavePurchase,
  onDeletePurchase,
  onQuickCreateSupplier,
  onCreateWinesFromInvoice,
  onGoToPayPurchase,
  onGoToManualArticle,
  pendingPurchaseIds,
  disablePhotoPurchaseImport,
  disableGlobalCatalog = false,
  onQuickCreateFromGlobalCatalog,
  aiQuota,
}: PurchasesViewProps) {
  useEffect(() => {
    if (disablePhotoPurchaseImport && activeSubTab === "scan_invoice") {
      onChangeSubTab("register");
    }
  }, [disablePhotoPurchaseImport, activeSubTab, onChangeSubTab]);
  interface ReviewItemRow {
    wineId: string;
    nombre: string;
    codigoBarra: string;
    totalUnits: number;
    oldCost: number | null;
    newCost: number;
    updateCost: boolean;
    oldRetail: number | null;
    updateRetail: boolean;
    retailMarkupMode: PriceMarkupMode;
    retailMarkupValue: number | null;
    newRetail: number | null;
    oldWholesale: number | null;
    updateWholesale: boolean;
    wholesaleMarkupMode: PriceMarkupMode;
    wholesaleMarkupValue: number | null;
    newWholesale: number | null;
  }

  type DraftPurchasePayload = Omit<PurchaseRecord, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  };

  const [pendingReview, setPendingReview] = useState<{
    purchasePayload: DraftPurchasePayload;
    rows: ReviewItemRow[];
  } | null>(null);

  // ---------- Register / Edit Purchase Form State ----------
  const [supplierId, setSupplierId] = useState<string>(
    () => preselectedSupplierId || suppliers[0]?.id || ""
  );
  const [purchaseDate, setPurchaseDate] = useState<string>(() => getTodayIsoDate());
  const [receiptType, setReceiptType] = useState<PurchaseReceiptType>("Factura A");
  const [receiptNumber, setReceiptNumber] = useState("");
  const [paymentTerm, setPaymentTerm] = useState<PaymentTermType>("30d");
  const [customTermDaysStr, setCustomTermDaysStr] = useState("45");
  const [dueDate, setDueDate] = useState<string>(() =>
    addDaysToIsoDate(getTodayIsoDate(), 30)
  );
  const [paymentSchedule, setPaymentSchedule] = useState<PurchaseScheduleItem[]>(() => [
    {
      id: `sch_${Date.now()}`,
      dueDate: addDaysToIsoDate(getTodayIsoDate(), 30),
      amount: 0,
      note: "Vencimiento 30 días",
      paid: false,
    },
  ]);
  const [paidImmediately, setPaidImmediately] = useState(true);
  const [advancePaidStr, setAdvancePaidStr] = useState("");
  const [stockApplied, setStockApplied] = useState(true);
  const [notes, setNotes] = useState("");

  const [lines, setLines] = useState<DraftPurchaseLine[]>([]);
  const [taxes, setTaxes] = useState<DraftTaxConfig[]>(() => buildInitialTaxes(null));
  const [showAllTaxes, setShowAllTaxes] = useState(false);

  // Custom tax builder
  const [customTaxLabel, setCustomTaxLabel] = useState("");
  const [customTaxKind, setCustomTaxKind] = useState<"percent" | "fixed">("percent");
  const [customTaxValStr, setCustomTaxValStr] = useState("");

  // Quick supplier creation inline
  const [showQuickSupplier, setShowQuickSupplier] = useState(false);
  const [quickSupName, setQuickSupName] = useState("");
  const [quickSupCuit, setQuickSupCuit] = useState("");
  const [quickSupPhone, setQuickSupPhone] = useState("");
  const [quickSupTerm, setQuickSupTerm] = useState<PaymentTermType>("30d");
  const [creatingQuickSup, setCreatingQuickSup] = useState(false);

  // Product picker & barcode scanner
  const [productSearch, setProductSearch] = useState("");
  const [onlySupplierCatalog, setOnlySupplierCatalog] = useState(false);
  const [showCameraScanner, setShowCameraScanner] = useState(false);
  const productSearchRef = useRef<HTMLInputElement | null>(null);

  // Control tab filters & modals
  const [controlStatusFilter, setControlStatusFilter] = useState<
    "all" | "pending" | "partial" | "paid"
  >("all");
  const [controlTermFilter, setControlTermFilter] = useState<"all" | PaymentTermType>(
    "all"
  );
  const [controlSearch, setControlSearch] = useState("");
  const [expandedPurchaseId, setExpandedPurchaseId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PurchaseRecord | null>(null);
  const [revertStockOnDelete, setRevertStockOnDelete] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );
  const [globalBarcodeCandidate, setGlobalBarcodeCandidate] = useState<{
    code: string;
    product: GlobalCatalogProduct;
    creating: boolean;
  } | null>(null);

  // Sync when preselectedSupplierId changes
  useEffect(() => {
    if (!editingPurchase && preselectedSupplierId) {
      setSupplierId(preselectedSupplierId);
      const sup = suppliers.find((s) => s.id === preselectedSupplierId);
      if (sup) {
        setPaymentTerm(sup.defaultTerm);
        const days = sup.defaultTermDays || resolveTermDays(sup.defaultTerm);
        setCustomTermDaysStr(String(days || 30));
        const nextDue = addDaysToIsoDate(purchaseDate, days);
        setDueDate(nextDue);
        setPaidImmediately(sup.defaultTerm === "immediate");
      }
    }
  }, [editingPurchase, preselectedSupplierId, purchaseDate, suppliers]);

  // Hydrate form when editingPurchase is selected
  useEffect(() => {
    if (!editingPurchase) return;
    setSupplierId(editingPurchase.supplierId);
    setPurchaseDate(editingPurchase.purchaseDate);
    setReceiptType(editingPurchase.receiptType);
    setReceiptNumber(editingPurchase.receiptNumber);
    setPaymentTerm(editingPurchase.paymentTerm);
    setCustomTermDaysStr(String(editingPurchase.termDays || 30));
    setDueDate(editingPurchase.dueDate || editingPurchase.purchaseDate);
    setPaymentSchedule(
      editingPurchase.paymentSchedule.map((s) => ({ ...s }))
    );
    setPaidImmediately(editingPurchase.paymentStatus === "paid");
    setAdvancePaidStr(
      editingPurchase.paidAmount > 0 ? String(editingPurchase.paidAmount) : ""
    );
    setStockApplied(editingPurchase.stockApplied);
    setNotes(editingPurchase.notes);
    setLines(
      editingPurchase.items.map((it, idx) => ({
        lineId: `line_${idx}_${Date.now()}`,
        wineId: it.wineId,
        nombre: it.nombre,
        codigoBarra: it.codigoBarra,
        entryMode: it.entryMode,
        boxCount: it.boxCount,
        unitsPerBox: it.unitsPerBox,
        priceIncludesTax: it.priceIncludesTax,
        priceInputMode: it.priceInputMode,
        enteredPrice: it.enteredPrice,
      }))
    );
    setTaxes(buildInitialTaxes(editingPurchase));
  }, [editingPurchase]);

  const resetRegisterForm = () => {
    onClearEditingPurchase();
    const firstSup = suppliers[0];
    const term = firstSup?.defaultTerm ?? "30d";
    const days = firstSup?.defaultTermDays ?? resolveTermDays(term);
    const today = getTodayIsoDate();
    const nextDue = addDaysToIsoDate(today, days);
    setSupplierId(firstSup?.id || "");
    setPurchaseDate(today);
    setReceiptType("Factura A");
    setReceiptNumber("");
    setPaymentTerm(term);
    setCustomTermDaysStr(String(days || 30));
    setDueDate(nextDue);
    setPaymentSchedule(
      term === "immediate"
        ? []
        : [
            {
              id: `sch_${Date.now()}`,
              dueDate: nextDue,
              amount: 0,
              note: formatPaymentTermLabel(term, days),
              paid: false,
            },
          ]
    );
    setPaidImmediately(term === "immediate");
    setAdvancePaidStr("");
    setStockApplied(true);
    setNotes("");
    setLines([]);
    setTaxes(buildInitialTaxes(null));
  };

  const applyImportedPurchaseDraft = useCallback(
    (draft: ImportedPurchaseDraft) => {
      onClearEditingPurchase();
      setSupplierId(draft.supplierId);
      setPurchaseDate(draft.purchaseDate);
      setReceiptType(draft.receiptType);
      setReceiptNumber(draft.receiptNumber);
      setPaymentTerm(draft.paymentTerm);
      setCustomTermDaysStr(String(draft.customTermDays || 30));
      setDueDate(draft.dueDate || draft.purchaseDate);
      setPaidImmediately(draft.paymentTerm === "immediate");
      setAdvancePaidStr("");
      setStockApplied(true);
      setNotes(draft.notes);

      const nextLines: DraftPurchaseLine[] = draft.lines.map((l, idx) => ({
        lineId: `line_scan_${idx}_${Date.now()}`,
        wineId: l.wineId,
        nombre: l.nombre,
        codigoBarra: l.codigoBarra,
        entryMode: l.entryMode,
        boxCount: l.boxCount,
        unitsPerBox: l.unitsPerBox,
        priceIncludesTax: l.priceIncludesTax,
        priceInputMode: l.priceInputMode,
        enteredPrice: l.enteredPrice,
      }));
      setLines(nextLines);
      setTaxes(draft.taxes);

      const activeTaxes = draft.taxes
        .filter((t) => t.enabled)
        .map((t) => ({
          id: t.id,
          label: t.label,
          kind: t.kind,
          rateOrAmount: Math.max(0, Number(t.rateOrAmount) || 0),
        }));
      const computed = computePurchaseTotals(
        nextLines.map((l) => ({
          wineId: l.wineId,
          nombre: l.nombre,
          codigoBarra: l.codigoBarra,
          entryMode: l.entryMode,
          boxCount: l.boxCount,
          unitsPerBox: l.unitsPerBox,
          priceIncludesTax: l.priceIncludesTax,
          priceInputMode: l.priceInputMode,
          enteredPrice: l.enteredPrice,
        })),
        activeTaxes
      );

      setPaymentSchedule(
        draft.paymentTerm === "immediate"
          ? []
          : [
              {
                id: `sch_${Date.now()}`,
                dueDate: draft.dueDate || draft.purchaseDate,
                amount: computed.total,
                note: formatPaymentTermLabel(draft.paymentTerm, draft.customTermDays),
                paid: false,
              },
            ]
      );

      setNotice({
        type: "ok",
        text: "Comprobante escaneado transferido a Registro de compras. Revisá los valores y pulsá «Registrar compra» para sumar stock y revisar precios.",
      });
      onChangeSubTab("register");
    },
    [onChangeSubTab, onClearEditingPurchase]
  );

  const resolvedTermDays = resolveTermDays(
    paymentTerm,
    Number(customTermDaysStr) || 0
  );

  const handleTermSelect = (nextTerm: PaymentTermType) => {
    setPaymentTerm(nextTerm);
    const days = resolveTermDays(
      nextTerm,
      nextTerm === "custom" ? Number(customTermDaysStr) || 45 : undefined
    );
    const nextDue = addDaysToIsoDate(purchaseDate, days);
    setDueDate(nextDue);
    if (nextTerm === "immediate") {
      setPaidImmediately(true);
      setPaymentSchedule([]);
    } else {
      setPaidImmediately(false);
      if (paymentSchedule.length <= 1) {
        setPaymentSchedule([
          {
            id: paymentSchedule[0]?.id || `sch_${Date.now()}`,
            dueDate: nextDue,
            amount: totals.total,
            note: `Vencimiento (${formatPaymentTermLabel(nextTerm, days)})`,
            paid: false,
          },
        ]);
      }
    }
  };

  const activeTaxesList = useMemo(
    () =>
      taxes
        .filter((t) => t.enabled)
        .map((t) => ({
          id: t.id,
          label: t.label,
          kind: t.kind,
          rateOrAmount: Math.max(0, Number(t.rateOrAmount) || 0),
        })),
    [taxes]
  );

  const totals = useMemo(
    () =>
      computePurchaseTotals(
        lines.map((l) => ({
          wineId: l.wineId,
          nombre: l.nombre,
          codigoBarra: l.codigoBarra,
          entryMode: l.entryMode,
          boxCount: l.boxCount,
          unitsPerBox: l.unitsPerBox,
          priceIncludesTax: l.priceIncludesTax,
          priceInputMode: l.priceInputMode,
          enteredPrice: l.enteredPrice,
        })),
        activeTaxesList
      ),
    [activeTaxesList, lines]
  );

  const selectedSupplierObj = useMemo(
    () => suppliers.find((s) => s.id === supplierId) ?? null,
    [supplierId, suppliers]
  );

  const supplierMatchedWineIds = useMemo(() => {
    const ids = new Set<string>();
    if (!selectedSupplierObj) return ids;
    const winerySet = new Set(
      (selectedSupplierObj.wineries ?? []).map((w) => w.trim().toLowerCase()).filter(Boolean)
    );
    const explicitSet = new Set(selectedSupplierObj.suppliedWineIds ?? []);
    for (const w of wines) {
      if (
        w.supplierIds?.includes(selectedSupplierObj.id) ||
        explicitSet.has(w.id) ||
        (w.bodega && winerySet.has(w.bodega.trim().toLowerCase()))
      ) {
        ids.add(w.id);
      }
    }
    return ids;
  }, [selectedSupplierObj, wines]);

  const wineResults = useMemo(() => {
    const q = productSearch.trim();
    const base =
      onlySupplierCatalog && supplierMatchedWineIds.size > 0
        ? wines.filter((w) => supplierMatchedWineIds.has(w.id))
        : wines;
    const filtered = q ? base.filter((w) => matchesWineSearch(w, q)) : base;
    if (supplierMatchedWineIds.size === 0) return filtered.slice(0, 8);
    const sorted = [...filtered].sort((a, b) => {
      const am = supplierMatchedWineIds.has(a.id) ? 0 : 1;
      const bm = supplierMatchedWineIds.has(b.id) ? 0 : 1;
      return am - bm;
    });
    return sorted.slice(0, 10);
  }, [onlySupplierCatalog, productSearch, supplierMatchedWineIds, wines]);

  const addWineToLines = useCallback(
    (
      wine: WineItem,
      preferredMode: "unit" | "box" = "box",
      scannedCode?: string
    ) => {
      const wineUnitsPerBox = Math.max(
        1,
        Math.round(Number(wine.unidadesPorCaja) || 6)
      );
      const defaultPrice =
        typeof wine.costo === "number" && wine.costo > 0
          ? Math.round(wine.costo)
          : wine.precio && wine.precio > 0
            ? Math.round(wine.precio * 0.65)
            : 0;
      const resolvedBarcode =
        scannedCode ||
        (preferredMode === "box"
          ? wine.codigoBarraCaja || wine.codigoBarra || ""
          : wine.codigoBarra || wine.codigoBarraCaja || "");

      setLines((prev) => {
        const existingIdx = prev.findIndex(
          (l) => l.wineId === wine.id && l.entryMode === preferredMode
        );
        if (existingIdx >= 0) {
          return prev.map((l, idx) =>
            idx === existingIdx ? { ...l, boxCount: l.boxCount + 1 } : l
          );
        }
        return [
          ...prev,
          {
            lineId: `line_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            wineId: wine.id,
            nombre: `${wine.nombre}${wine.bodega ? ` · ${wine.bodega}` : ""}`,
            codigoBarra: resolvedBarcode,
            entryMode: preferredMode,
            boxCount: 1,
            unitsPerBox: wineUnitsPerBox,
            priceIncludesTax: false,
            priceInputMode: "unit",
            enteredPrice: defaultPrice,
          },
        ];
      });
    },
    []
  );

  const lookupMissingBarcodeInGlobalPurchase = useCallback(
    async (normCode: string) => {
      if (
        disableGlobalCatalog ||
        !onQuickCreateFromGlobalCatalog ||
        normCode.length < 4
      ) {
        return;
      }
      try {
        const gp = await findGlobalProductByBarcode(normCode);
        if (!gp) return;
        setGlobalBarcodeCandidate({
          code: normCode,
          product: gp,
          creating: false,
        });
        setNotice({
          type: "ok",
          text: `Encontrado en Base Global: «${gp.nombre}». Podés crearlo y sumarlo a esta compra en 1 clic.`,
        });
      } catch {
        // Ignore silent lookup errors
      }
    },
    [disableGlobalCatalog, onQuickCreateFromGlobalCatalog]
  );

  const handleCreateAndAddFromGlobalCandidate = async () => {
    if (
      !globalBarcodeCandidate ||
      globalBarcodeCandidate.creating ||
      !onQuickCreateFromGlobalCatalog
    ) {
      return;
    }
    setGlobalBarcodeCandidate((prev) =>
      prev ? { ...prev, creating: true } : null
    );
    try {
      const gp = globalBarcodeCandidate.product;
      const baseWine = buildWineItemFromGlobalProduct(gp, "data_only", 0);
      const isBoxCode =
        normalizeBarcode(gp.codigoBarraCaja || "") ===
        normalizeBarcode(globalBarcodeCandidate.code);
      const created = await onQuickCreateFromGlobalCatalog({
        ...baseWine,
        cantidad: 0,
        outOfStock: true,
        codigoBarra:
          gp.codigoBarra || (!isBoxCode ? globalBarcodeCandidate.code : ""),
        codigoBarraCaja:
          gp.codigoBarraCaja || (isBoxCode ? globalBarcodeCandidate.code : ""),
      });
      if (!created) {
        setNotice({
          type: "err",
          text: "No se pudo crear el artículo en el inventario (revisá permisos o límites).",
        });
        setGlobalBarcodeCandidate((prev) =>
          prev ? { ...prev, creating: false } : null
        );
        return;
      }
      addWineToLines(
        created,
        isBoxCode ? "box" : "unit",
        globalBarcodeCandidate.code
      );
      playPosBeep("ok");
      setProductSearch("");
      setGlobalBarcodeCandidate(null);
      setNotice({
        type: "ok",
        text: `«${created.nombre}» creado desde Base Global y sumado a la boleta de compra.`,
      });
    } catch (err) {
      setNotice({
        type: "err",
        text:
          err instanceof Error
            ? err.message
            : "Error al crear artículo desde Base Global.",
      });
      setGlobalBarcodeCandidate((prev) =>
        prev ? { ...prev, creating: false } : null
      );
    }
  };

  const handleBarcodeMatch = useCallback(
    (rawCode: string): boolean => {
      const norm = normalizeBarcode(rawCode);
      if (!norm) return false;
      const match = findWineByBarcode(wines, norm);
      if (match) {
        setGlobalBarcodeCandidate(null);
        playPosBeep("ok");
        if (match.isBox) {
          const qtyPerBox = Math.max(
            1,
            Math.round(Number(match.unidadesPorCaja || match.wine.unidadesPorCaja) || 6)
          );
          addWineToLines(match.wine, "box", norm);
          setProductSearch("");
          setNotice({
            type: "ok",
            text: `Caja agregada (+1 caja = ${qtyPerBox} unid.): ${match.wine.nombre}`,
          });
        } else {
          addWineToLines(match.wine, "unit", norm);
          setProductSearch("");
          setNotice({
            type: "ok",
            text: `Unidad agregada (+1 unid.): ${match.wine.nombre}${match.variant ? ` (${match.variant.label})` : ""}`,
          });
        }
        return true;
      }
      playPosBeep("err");
      setProductSearch(rawCode);
      setNotice({
        type: "err",
        text: `No se encontró código «${norm}» en tu inventario. Buscando en Base Global...`,
      });
      void lookupMissingBarcodeInGlobalPurchase(norm);
      return false;
    },
    [addWineToLines, lookupMissingBarcodeInGlobalPurchase, wines]
  );

  // Global USB / Bluetooth HID keyboard-wedge scanner listener while registering purchases
  useEffect(() => {
    if (activeSubTab !== "register") return;
    const bufferRef = { chars: "", lastKeyTs: 0 };

    const onKeyDown = (e: KeyboardEvent) => {
      if (showCameraScanner || showQuickSupplier || deleteTarget !== null) {
        return;
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isSearchInput = target === productSearchRef.current;
      const isEditable =
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        Boolean(target?.isContentEditable);

      if (isEditable && !isSearchInput) {
        bufferRef.chars = "";
        return;
      }

      // Search input's own onKeyDown handles Enter when focused there
      if (isSearchInput) {
        return;
      }

      if (e.ctrlKey || e.altKey || e.metaKey) return;

      const now = performance.now();
      if (e.key === "Enter" || e.key === "Tab") {
        if (bufferRef.chars.length >= 3 && now - bufferRef.lastKeyTs < 95) {
          e.preventDefault();
          const scanned = bufferRef.chars;
          bufferRef.chars = "";
          handleBarcodeMatch(scanned);
        } else {
          bufferRef.chars = "";
        }
        return;
      }

      if (e.key.length === 1) {
        if (now - bufferRef.lastKeyTs > 75) {
          bufferRef.chars = e.key;
        } else {
          bufferRef.chars += e.key;
        }
        bufferRef.lastKeyTs = now;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeSubTab,
    deleteTarget,
    handleBarcodeMatch,
    showCameraScanner,
    showQuickSupplier,
  ]);

  const handleAddCustomTax = () => {
    const lbl = customTaxLabel.trim();
    const val = Math.max(0, Number(customTaxValStr) || 0);
    if (!lbl) return;
    setTaxes((prev) => [
      ...prev,
      {
        id: `tax_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        label: lbl,
        kind: customTaxKind,
        rateOrAmount: val,
        enabled: true,
        isCustom: true,
      },
    ]);
    setCustomTaxLabel("");
    setCustomTaxValStr("");
  };

  const generateInstallments = (count: number) => {
    const safeCount = Math.max(1, Math.min(12, count));
    const totalAmt = totals.total;
    const perPart =
      safeCount > 0 ? Math.round((totalAmt / safeCount) * 100) / 100 : 0;
    const baseDays = Math.max(7, resolvedTermDays || 30);
    const items: PurchaseScheduleItem[] = [];
    let running = 0;
    for (let i = 0; i < safeCount; i++) {
      const days =
        safeCount === 1
          ? resolvedTermDays
          : Math.round(((i + 1) * baseDays) / safeCount);
      const amt =
        i === safeCount - 1
          ? Math.max(0, Math.round((totalAmt - running) * 100) / 100)
          : perPart;
      running += amt;
      items.push({
        id: `sch_${Date.now()}_${i}`,
        dueDate: addDaysToIsoDate(purchaseDate, days),
        amount: amt,
        note: safeCount === 1 ? `Vencimiento (${days}d)` : `Cuota ${i + 1}/${safeCount} (${days}d)`,
        paid: false,
      });
    }
    setPaymentSchedule(items);
    if (items.length > 0) {
      setDueDate(items[items.length - 1].dueDate);
    }
  };

  const handleQuickCreateSupplierSubmit = async () => {
    const clean = quickSupName.trim();
    if (!clean) return;
    setCreatingQuickSup(true);
    try {
      const days = resolveTermDays(quickSupTerm);
      const created = await onQuickCreateSupplier({
        id: `sup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: clean,
        cuit: quickSupCuit.trim(),
        phone: quickSupPhone.trim(),
        email: "",
        address: "",
        category: "Bodega / Distribuidora",
        defaultTerm: quickSupTerm,
        defaultTermDays: days,
        notes: "",
      });
      setSupplierId(created.id);
      setPaymentTerm(created.defaultTerm);
      const nextDue = addDaysToIsoDate(purchaseDate, days);
      setDueDate(nextDue);
      setShowQuickSupplier(false);
      setQuickSupName("");
      setQuickSupCuit("");
      setQuickSupPhone("");
      setNotice({ type: "ok", text: `Proveedor "${created.name}" creado y seleccionado.` });
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "No se pudo crear el proveedor.",
      });
    } finally {
      setCreatingQuickSup(false);
    }
  };

  const handleSubmitPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedSup = suppliers.find((s) => s.id === supplierId);
    if (!selectedSup) {
      setNotice({
        type: "err",
        text: "Seleccioná o creá un proveedor para registrar la compra.",
      });
      return;
    }
    if (lines.length === 0) {
      setNotice({
        type: "err",
        text: "Agregá al menos un producto a la boleta de compra.",
      });
      return;
    }

    setNotice(null);

    const advanceAmt = Math.max(0, Number(advancePaidStr) || 0);
    const computedPaidAmount =
      paymentTerm === "immediate" && paidImmediately
        ? totals.total
        : Math.min(totals.total, advanceAmt);

    const computedStatus =
      computedPaidAmount >= totals.total - 0.01 && totals.total > 0
        ? ("paid" as const)
        : computedPaidAmount > 0
          ? ("partial" as const)
          : ("pending" as const);

    const effectiveSchedule =
      paymentTerm === "immediate"
        ? []
        : paymentSchedule.length > 0
          ? paymentSchedule
          : [
              {
                id: `sch_${Date.now()}`,
                dueDate,
                amount: totals.total,
                note: formatPaymentTermLabel(paymentTerm, resolvedTermDays),
                paid: computedStatus === "paid",
              },
            ];

    const purchasePayload = {
      id:
        editingPurchase?.id ||
        `pur_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      supplierId: selectedSup.id,
      supplierName: selectedSup.name,
      purchaseDate,
      receiptType,
      receiptNumber: receiptNumber.trim(),
      paymentTerm,
      termDays: resolvedTermDays,
      dueDate: effectiveSchedule[0]?.dueDate || dueDate || purchaseDate,
      paymentSchedule: effectiveSchedule,
      items: totals.items,
      taxes: totals.taxes,
      netSubtotal: totals.netSubtotal,
      taxTotal: totals.taxTotal,
      total: totals.total,
      paidAmount: computedPaidAmount,
      paymentStatus: computedStatus,
      stockApplied,
      notes: notes.trim(),
      createdAt: editingPurchase?.createdAt,
    };

    if (editingPurchase) {
      await finalizePurchaseAndPrices(purchasePayload, editingPurchase, []);
    } else {
      const winesById = new Map(wines.map((w) => [w.id, w]));

      // Aggregate by wineId in case the receipt has multiple lines for the same product
      const aggregatedItems = new Map<
        string,
        { wineId: string; nombre: string; codigoBarra: string; totalUnits: number; netUnitCost: number }
      >();
      for (const pi of totals.items) {
        const existing = aggregatedItems.get(pi.wineId);
        if (existing) {
          existing.totalUnits += pi.totalUnits;
          if (pi.netUnitCost > 0) {
            existing.netUnitCost = pi.netUnitCost;
          }
        } else {
          aggregatedItems.set(pi.wineId, {
            wineId: pi.wineId,
            nombre: pi.nombre,
            codigoBarra: pi.codigoBarra,
            totalUnits: pi.totalUnits,
            netUnitCost: pi.netUnitCost,
          });
        }
      }

      const deduceMargin = (
        baseCost: number | null,
        salePrice: number | null,
        mode: PriceMarkupMode,
        explicitMarkup: number | null | undefined,
        fallbackPct: number | null
      ): number | null => {
        if (explicitMarkup != null && Number.isFinite(explicitMarkup)) {
          return Math.round(explicitMarkup * 100) / 100;
        }
        if (baseCost != null && baseCost > 0 && salePrice != null && salePrice >= 0) {
          if (mode === "fixed") {
            return Math.max(0, Math.round(salePrice - baseCost));
          }
          return Math.max(0, Math.round((((salePrice - baseCost) / baseCost) * 100) * 10) / 10);
        }
        return fallbackPct;
      };

      const rows: ReviewItemRow[] = Array.from(aggregatedItems.values()).map((pi) => {
        const wine = winesById.get(pi.wineId);
        const oldCost =
          wine?.costo != null && Number.isFinite(wine.costo)
            ? Math.round(wine.costo * 100) / 100
            : null;
        const oldRetail =
          wine?.precio != null && Number.isFinite(wine.precio)
            ? Math.round(wine.precio)
            : null;
        const oldWholesale =
          wine?.precioMayorista != null && Number.isFinite(wine.precioMayorista)
            ? Math.round(wine.precioMayorista)
            : null;
        const newCost = Math.round(pi.netUnitCost * 100) / 100;
        const updateCost = newCost > 0;
        const activeBaseCost = updateCost ? newCost : (oldCost ?? 0);

        const retailMarkupMode: PriceMarkupMode = wine?.markupMode ?? "percent";
        const refCostForRetail = oldCost != null && oldCost > 0 ? oldCost : newCost > 0 ? newCost : null;
        const retailMarkupValue = deduceMargin(
          refCostForRetail,
          oldRetail,
          retailMarkupMode,
          wine?.markupValue,
          newCost > 0 ? 50 : null
        );
        const computedRetail =
          activeBaseCost > 0 && retailMarkupValue != null
            ? computePriceFromCostAndMarkup(activeBaseCost, retailMarkupMode, retailMarkupValue)
            : oldRetail;

        const wholesaleMarkupMode: PriceMarkupMode = wine?.wholesaleMarkupMode ?? "percent";
        const hasExistingWholesale = oldWholesale != null || wine?.wholesaleMarkupValue != null;
        const wholesaleMarkupValue = deduceMargin(
          refCostForRetail,
          oldWholesale,
          wholesaleMarkupMode,
          wine?.wholesaleMarkupValue,
          newCost > 0 ? 30 : null
        );
        const computedWholesale =
          activeBaseCost > 0 && wholesaleMarkupValue != null
            ? computePriceFromCostAndMarkup(activeBaseCost, wholesaleMarkupMode, wholesaleMarkupValue)
            : oldWholesale;

        return {
          wineId: pi.wineId,
          nombre: pi.nombre,
          codigoBarra: pi.codigoBarra,
          totalUnits: pi.totalUnits,
          oldCost,
          newCost,
          updateCost,
          oldRetail,
          updateRetail: newCost > 0 && computedRetail != null,
          retailMarkupMode,
          retailMarkupValue,
          newRetail: computedRetail ?? oldRetail,
          oldWholesale,
          updateWholesale: newCost > 0 && hasExistingWholesale && computedWholesale != null,
          wholesaleMarkupMode,
          wholesaleMarkupValue,
          newWholesale: computedWholesale ?? oldWholesale,
        };
      });

      setPendingReview({ purchasePayload, rows });
    }
  };

  const computeMarginForCostAndPrice = (
    cost: number,
    mode: PriceMarkupMode,
    price: number | null
  ): number | null => {
    if (price == null || !Number.isFinite(price) || cost <= 0) return null;
    if (mode === "fixed") {
      return Math.max(0, Math.round(price - cost));
    }
    return Math.max(0, Math.round((((price - cost) / cost) * 100) * 10) / 10);
  };

  const updateReviewRow = (
    idx: number,
    updater: (row: ReviewItemRow) => ReviewItemRow
  ) => {
    setPendingReview((prev) => {
      if (!prev) return null;
      const nextRows = [...prev.rows];
      if (!nextRows[idx]) return prev;
      nextRows[idx] = updater(nextRows[idx]);
      return { ...prev, rows: nextRows };
    });
  };

  const finalizePurchaseAndPrices = async (
    purchasePayload: DraftPurchasePayload,
    prevPurchase: PurchaseRecord | null,
    rows: ReviewItemRow[]
  ) => {
    setSaving(true);
    try {
      const priceDecisions: PurchasePriceDecision[] = rows.map((row) => ({
        wineId: row.wineId,
        updateCost: row.updateCost,
        newCost: row.updateCost ? row.newCost : row.oldCost,
        updateRetail: row.updateRetail,
        newRetail: row.updateRetail ? row.newRetail : row.oldRetail,
        newRetailMarkupMode: row.retailMarkupMode,
        newRetailMarkupValue: row.retailMarkupValue,
        updateWholesale: row.updateWholesale,
        newWholesale: row.updateWholesale ? row.newWholesale : row.oldWholesale,
        newWholesaleMarkupMode: row.wholesaleMarkupMode,
        newWholesaleMarkupValue: row.wholesaleMarkupValue,
      }));

      const saved = await onSavePurchase(
        purchasePayload,
        prevPurchase,
        priceDecisions.length > 0 ? priceDecisions : undefined
      );

      const updatedCostCount = priceDecisions.filter((d) => d.updateCost).length;
      const updatedSalesCount = priceDecisions.filter(
        (d) => d.updateRetail || d.updateWholesale
      ).length;
      const summaryParts: string[] = [];
      if (updatedCostCount > 0) summaryParts.push(`${updatedCostCount} costo(s)`);
      if (updatedSalesCount > 0) summaryParts.push(`${updatedSalesCount} precio(s) de venta`);

      setNotice({
        type: "ok",
        text:
          summaryParts.length > 0
            ? `Compra registrada para ${saved.supplierName} (${formatARS(saved.total)}). Se actualizaron ${summaryParts.join(" y ")}.`
            : `Compra registrada para ${saved.supplierName} (${formatARS(saved.total)}).`,
      });
      setPendingReview(null);
      resetRegisterForm();
      onChangeSubTab("control");
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "No se pudo registrar la compra.",
      });
    } finally {
      setSaving(false);
    }
  };


  // ---------- Control de Compras Filtering ----------
  const filteredPurchases = useMemo(() => {
    const q = controlSearch.trim().toLowerCase();
    return purchases.filter((p) => {
      if (controlSupplierFilter !== "all" && p.supplierId !== controlSupplierFilter) {
        return false;
      }
      if (controlStatusFilter !== "all" && p.paymentStatus !== controlStatusFilter) {
        return false;
      }
      if (controlTermFilter !== "all" && p.paymentTerm !== controlTermFilter) {
        return false;
      }
      if (!q) return true;
      const itemsText = p.items.map((i) => i.nombre).join(" ").toLowerCase();
      return (
        p.supplierName.toLowerCase().includes(q) ||
        p.receiptNumber.toLowerCase().includes(q) ||
        p.receiptType.toLowerCase().includes(q) ||
        p.notes.toLowerCase().includes(q) ||
        itemsText.includes(q)
      );
    });
  }, [
    controlSearch,
    controlStatusFilter,
    controlSupplierFilter,
    controlTermFilter,
    purchases,
  ]);

  const controlKpis = useMemo(() => {
    let totalBought = 0;
    let totalPaid = 0;
    let totalPending = 0;
    let totalUnits = 0;
    for (const p of filteredPurchases) {
      totalBought += p.total;
      totalPaid += p.paidAmount;
      totalPending += Math.max(0, p.total - p.paidAmount);
      for (const it of p.items) totalUnits += it.totalUnits;
    }
    return {
      count: filteredPurchases.length,
      totalBought,
      totalPaid,
      totalPending,
      totalUnits,
    };
  }, [filteredPurchases]);

  const hiddenInactiveTaxesCount = useMemo(
    () =>
      taxes.filter((t) => !t.enabled && t.id !== "iva_21" && !t.isCustom).length,
    [taxes]
  );
  const visibleTaxes = useMemo(
    () =>
      showAllTaxes
        ? taxes
        : taxes.filter((t) => t.enabled || t.id === "iva_21" || t.isCustom),
    [showAllTaxes, taxes]
  );

  return (
    <div className="flex flex-col gap-3">
      {/* Compact Header + Module Quick Strip */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-3 sm:p-4 flex flex-col gap-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-[#171412] leading-tight">
              Compras y Recepción de Mercadería
            </h1>
            <p className="text-[11px] sm:text-xs text-[#6E655F] mt-0.5">
              Cargá boletas por unidad o caja con cálculo automático de impuestos y plazos de pago.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onChangeSubTab("register")}
              className={`min-h-[32px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                activeSubTab === "register"
                  ? "bg-[#7A1C2E] text-white"
                  : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#564243] hover:bg-[#F2EEE8]"
              }`}
            >
              <PackagePlus className="w-3.5 h-3.5" />
              <span>{editingPurchase ? "Editar boleta" : "Registro de compras"}</span>
            </button>
            {!disablePhotoPurchaseImport && (
              <button
                type="button"
                onClick={() => onChangeSubTab("scan_invoice")}
                className={`min-h-[32px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  activeSubTab === "scan_invoice"
                    ? "bg-[#7A1C2E] text-white"
                    : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#564243] hover:bg-[#F2EEE8]"
                }`}
              >
                <ScanLine className="w-3.5 h-3.5" />
                <span>Escanear factura</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onChangeSubTab("control")}
              className={`min-h-[32px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                activeSubTab === "control"
                  ? "bg-[#7A1C2E] text-white"
                  : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#564243] hover:bg-[#F2EEE8]"
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" />
              <span>Control de compras ({purchases.length})</span>
            </button>
          </div>
        </div>

        {notice && (
          <div
            className={`rounded-xl border px-3 py-2 text-xs font-medium flex items-center justify-between gap-2 ${
              notice.type === "ok"
                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#1E6B43]"
                : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-current opacity-70 hover:opacity-100"
            >
              ×
            </button>
          </div>
        )}
      </div>

      {/* SUB-TAB 1: REGISTRO DE COMPRAS */}
      {activeSubTab === "register" && (
        <form
          onSubmit={(e) => void handleSubmitPurchase(e)}
          className="grid grid-cols-1 xl:grid-cols-[1fr_360px] gap-3.5 items-start"
        >
          <div className="flex flex-col gap-3">
            {editingPurchase && (
              <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E]">
                <span>
                  Editando boleta{" "}
                  <strong>
                    {editingPurchase.receiptType} {editingPurchase.receiptNumber || "s/n"}
                  </strong>{" "}
                  de <strong>{editingPurchase.supplierName}</strong>. El inventario ajustará automáticamente la diferencia de unidades.
                </span>
                <button
                  type="button"
                  onClick={resetRegisterForm}
                  className="px-2.5 py-1 rounded-lg bg-white border border-[#FCD34D] font-semibold text-[#92400E]"
                >
                  Cancelar edición
                </button>
              </div>
            )}

            {/* 1. Datos del proveedor, boleta y condiciones de pago */}
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-3.5 sm:p-4 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs sm:text-sm font-semibold text-[#171412]">
                  1. Datos del proveedor, boleta y pago
                </h2>
                <button
                  type="button"
                  onClick={() => setShowQuickSupplier((v) => !v)}
                  className="text-xs font-semibold text-[#7A1C2E] hover:underline inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{showQuickSupplier ? "Ocultar alta rápida" : "Nuevo proveedor rápido"}</span>
                </button>
              </div>

              {showQuickSupplier && (
                <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                  <label className="flex flex-col gap-1 col-span-2">
                    <span className="text-[11px] font-medium text-[#6E655F]">
                      Nombre / Razón social *
                    </span>
                    <input
                      type="text"
                      value={quickSupName}
                      onChange={(e) => setQuickSupName(e.target.value)}
                      placeholder="Ej. Distribuidora Cuyo"
                      className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E655F]">CUIT</span>
                    <input
                      type="text"
                      value={quickSupCuit}
                      onChange={(e) => setQuickSupCuit(e.target.value)}
                      placeholder="30-..."
                      className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono text-[#171412]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E655F]">Teléfono</span>
                    <input
                      type="text"
                      value={quickSupPhone}
                      onChange={(e) => setQuickSupPhone(e.target.value)}
                      placeholder="Ej. 223..."
                      className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                    />
                  </label>
                  <label className="flex flex-col gap-1 col-span-2">
                    <span className="text-[11px] font-medium text-[#6E655F]">
                      Plazo habitual
                    </span>
                    <select
                      value={quickSupTerm}
                      onChange={(e) => setQuickSupTerm(e.target.value as PaymentTermType)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                    >
                      {PAYMENT_TERM_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="col-span-2 flex justify-end">
                    <button
                      type="button"
                      disabled={creatingQuickSup || !quickSupName.trim()}
                      onClick={() => void handleQuickCreateSupplierSubmit()}
                      className="min-h-[34px] px-3.5 rounded-lg bg-[#171412] text-white text-xs font-semibold hover:bg-[#2F2A27] disabled:opacity-45"
                    >
                      {creatingQuickSup ? "Creando..." : "Crear y seleccionar"}
                    </button>
                  </div>
                </div>
              )}

              {/* Compact 2-column rows on mobile and md/lg */}
              <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[#6E655F]">
                    Proveedor *
                  </span>
                  <select
                    required
                    value={supplierId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSupplierId(nextId);
                      const sup = suppliers.find((s) => s.id === nextId);
                      if (sup && !editingPurchase) {
                        setPaymentTerm(sup.defaultTerm);
                        const days =
                          sup.defaultTermDays || resolveTermDays(sup.defaultTerm);
                        setCustomTermDaysStr(String(days || 30));
                        const nextDue = addDaysToIsoDate(purchaseDate, days);
                        setDueDate(nextDue);
                        setPaidImmediately(sup.defaultTerm === "immediate");
                      }
                    }}
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs sm:text-sm text-[#171412]"
                  >
                    <option value="">Seleccionar proveedor...</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} {s.cuit ? `(${s.cuit})` : ""}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[#6E655F]">
                    N° de boleta / comprobante
                  </span>
                  <input
                    type="text"
                    maxLength={60}
                    value={receiptNumber}
                    onChange={(e) => setReceiptNumber(e.target.value)}
                    placeholder="Ej. 0004-00018245"
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs sm:text-sm font-mono text-[#171412]"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[#6E655F]">
                    Fecha de compra *
                  </span>
                  <input
                    type="date"
                    required
                    value={purchaseDate}
                    onChange={(e) => {
                      const next = e.target.value;
                      setPurchaseDate(next);
                      const nextDue = addDaysToIsoDate(next, resolvedTermDays);
                      setDueDate(nextDue);
                    }}
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs sm:text-sm font-mono text-[#171412]"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[#6E655F]">
                    Tipo de boleta / comp.
                  </span>
                  <select
                    value={receiptType}
                    onChange={(e) =>
                      setReceiptType(e.target.value as PurchaseReceiptType)
                    }
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs sm:text-sm text-[#171412]"
                  >
                    {PURCHASE_RECEIPT_TYPES.map((rt) => (
                      <option key={rt} value={rt}>
                        {rt}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[#6E655F]">
                    Modalidad / plazo de pago
                  </span>
                  <select
                    value={paymentTerm}
                    onChange={(e) =>
                      handleTermSelect(e.target.value as PaymentTermType)
                    }
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs sm:text-sm text-[#171412]"
                  >
                    {PAYMENT_TERM_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                {paymentTerm === "custom" ? (
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E655F]">
                      Días personalizados
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={customTermDaysStr}
                      onChange={(e) => {
                        setCustomTermDaysStr(e.target.value);
                        const days = Math.max(0, Math.round(Number(e.target.value) || 0));
                        setDueDate(addDaysToIsoDate(purchaseDate, days));
                      }}
                      className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs sm:text-sm font-mono text-[#171412]"
                    />
                  </label>
                ) : (
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E655F]">
                      Vencimiento principal
                    </span>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs sm:text-sm font-mono text-[#171412]"
                    />
                  </label>
                )}
              </div>

              {/* Compact Payment Status & Scheduled Dates */}
              {paymentTerm === "immediate" ? (
                <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-[#171412] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={paidImmediately}
                      onChange={(e) => setPaidImmediately(e.target.checked)}
                      className="h-4 w-4 accent-[#7A1C2E]"
                    />
                    <span>Pagada totalmente en el momento (Contado)</span>
                  </label>
                  {!paidImmediately && (
                    <label className="inline-flex items-center gap-1.5 text-xs">
                      <span className="text-[#6E655F]">Anticipo ($):</span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={advancePaidStr}
                        onChange={(e) => setAdvancePaidStr(e.target.value)}
                        placeholder="0"
                        className="w-28 min-h-[30px] px-2 rounded-lg border border-[#E6DFD5] bg-white font-mono text-right text-xs font-semibold"
                      />
                    </label>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-2.5 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <CalendarClock className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      <span className="text-[11px] font-semibold text-[#171412]">
                        Fecha/s de Pago programadas ({paymentSchedule.length})
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => generateInstallments(1)}
                        className="px-2 py-0.5 rounded-md border border-[#E6DFD5] bg-white text-[11px] font-medium hover:bg-[#F2EEE8]"
                      >
                        1 cuota
                      </button>
                      <button
                        type="button"
                        onClick={() => generateInstallments(2)}
                        className="px-2 py-0.5 rounded-md border border-[#E6DFD5] bg-white text-[11px] font-medium hover:bg-[#F2EEE8]"
                      >
                        2 cuotas
                      </button>
                      <button
                        type="button"
                        onClick={() => generateInstallments(3)}
                        className="px-2 py-0.5 rounded-md border border-[#E6DFD5] bg-white text-[11px] font-medium hover:bg-[#F2EEE8]"
                      >
                        3 cuotas
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPaymentSchedule((prev) => [
                            ...prev,
                            {
                              id: `sch_${Date.now()}_${prev.length}`,
                              dueDate: dueDate || purchaseDate,
                              amount: 0,
                              note: `Pago ${prev.length + 1}`,
                              paid: false,
                            },
                          ])
                        }
                        className="px-2 py-0.5 rounded-md bg-[#7A1C2E] text-white text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Agregar</span>
                      </button>
                    </div>
                  </div>

                  {paymentSchedule.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      {paymentSchedule.map((row, idx) => (
                        <div
                          key={row.id}
                          className="grid grid-cols-2 sm:grid-cols-[135px_105px_1fr_auto_24px] gap-1.5 items-center bg-white border border-[#E6DFD5] rounded-lg p-1.5"
                        >
                          <input
                            type="date"
                            value={row.dueDate}
                            onChange={(e) =>
                              setPaymentSchedule((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, dueDate: e.target.value } : r
                                )
                              )
                            }
                            className="min-h-[30px] px-2 rounded-md border border-[#E6DFD5] text-xs font-mono"
                          />
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={row.amount || ""}
                            placeholder="Monto $"
                            onChange={(e) =>
                              setPaymentSchedule((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? { ...r, amount: Math.max(0, Number(e.target.value) || 0) }
                                    : r
                                )
                              )
                            }
                            className="min-h-[30px] px-2 rounded-md border border-[#E6DFD5] text-right text-xs font-mono font-semibold"
                          />
                          <input
                            type="text"
                            value={row.note}
                            placeholder="Detalle (ej. Cuota 1)"
                            onChange={(e) =>
                              setPaymentSchedule((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, note: e.target.value } : r
                                )
                              )
                            }
                            className="col-span-2 sm:col-span-1 min-h-[30px] px-2 rounded-md border border-[#E6DFD5] text-xs"
                          />
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium px-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={row.paid}
                              onChange={(e) =>
                                setPaymentSchedule((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, paid: e.target.checked } : r
                                  )
                                )
                              }
                              className="h-3.5 w-3.5 accent-[#1E6B43]"
                            />
                            <span>Paga</span>
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setPaymentSchedule((prev) =>
                                prev.filter((_, i) => i !== idx)
                              )
                            }
                            aria-label="Quitar fecha de pago"
                            className="h-6 w-6 rounded-md text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center justify-center justify-self-end"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#E6DFD5]/70">
                    <span className="text-[11px] text-[#6E655F]">
                      Seña o pago parcial inicial
                    </span>
                    <label className="inline-flex items-center gap-1.5 text-xs">
                      <span className="text-[11px] font-medium text-[#6E655F]">
                        Anticipo abonado ($):
                      </span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={advancePaidStr}
                        onChange={(e) => setAdvancePaidStr(e.target.value)}
                        placeholder="0"
                        className="w-28 min-h-[30px] px-2 rounded-lg border border-[#E6DFD5] bg-white font-mono text-right text-xs font-semibold"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* 2. Productos, cantidades y precios */}
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-3.5 sm:p-4 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-1.5">
                <h2 className="text-xs sm:text-sm font-semibold text-[#171412]">
                  2. Productos, cantidades (unidad o caja) y precios
                </h2>
                <span className="text-[11px] text-[#6E655F]">
                  Cargá por unidad o caja · precio neto o final
                </span>
              </div>

              {/* Search Bar + Camera & New Article inline */}
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={productSearchRef}
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && productSearch.trim()) {
                        e.preventDefault();
                        const match = findWineByBarcode(wines, productSearch.trim());
                        if (match) {
                          handleBarcodeMatch(productSearch.trim());
                        } else if (wineResults.length === 1) {
                          addWineToLines(wineResults[0], "box");
                          setProductSearch("");
                        } else if (
                          /^[A-Za-z0-9_-]{4,}$/.test(
                            normalizeBarcode(productSearch.trim())
                          )
                        ) {
                          handleBarcodeMatch(productSearch.trim());
                        }
                      }
                    }}
                    placeholder="Escaneá código de unidad o caja, o escribí nombre / bodega..."
                    className="w-full min-h-[38px] pl-9 pr-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs sm:text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowCameraScanner(true)}
                  className="min-h-[38px] px-2.5 sm:px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <ScanBarcode className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Escanear cámara</span>
                </button>
                <button
                  type="button"
                  onClick={onGoToManualArticle}
                  className="min-h-[38px] px-2.5 sm:px-3 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-medium text-[#7A1C2E] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Nuevo artículo</span>
                </button>
              </div>

              {globalBarcodeCandidate && (
                <div className="rounded-xl border border-[#7A1C2E]/35 bg-[#7A1C2E]/[0.05] p-3 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-10 h-11 rounded-lg border border-[#E6DFD5] bg-white overflow-hidden flex items-center justify-center shrink-0">
                      {globalBarcodeCandidate.product.imageDataUrl ||
                      globalBarcodeCandidate.product.imageUrl ? (
                        <img
                          src={
                            globalBarcodeCandidate.product.imageDataUrl ||
                            globalBarcodeCandidate.product.imageUrl
                          }
                          alt={globalBarcodeCandidate.product.nombre}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <Wine className="w-4 h-4 text-[#7A1C2E]" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold text-[#7A1C2E] inline-flex items-center gap-1">
                        <Globe className="w-3 h-3" />
                        <span>Base Global · Cód. {globalBarcodeCandidate.code}</span>
                      </p>
                      <p className="text-xs sm:text-sm font-semibold text-[#171412] truncate">
                        {globalBarcodeCandidate.product.nombre}
                      </p>
                      <p className="text-[11px] text-[#6E655F] truncate">
                        {[
                          globalBarcodeCandidate.product.bodega,
                          globalBarcodeCandidate.product.varietal,
                          globalBarcodeCandidate.product.volumen,
                          `${globalBarcodeCandidate.product.unidadesPorCaja} u/caja`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={globalBarcodeCandidate.creating}
                      onClick={() => void handleCreateAndAddFromGlobalCandidate()}
                      className="min-h-[34px] px-3 rounded-lg bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                    >
                      {globalBarcodeCandidate.creating ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      <span>Crear y sumar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setGlobalBarcodeCandidate(null)}
                      aria-label="Descartar sugerencia de Base Global"
                      className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E6DFD5] bg-white text-[#6E655F] hover:text-[#171412] flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {selectedSupplierObj && supplierMatchedWineIds.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[11px] text-[#6E655F]">
                    {supplierMatchedWineIds.size} artículo(s) vinculado(s) a{" "}
                    <strong className="text-[#171412]">{selectedSupplierObj.name}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setOnlySupplierCatalog((v) => !v)}
                    className={`min-h-[28px] px-2.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                      onlySupplierCatalog
                        ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                        : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] hover:bg-[#F2EEE8]"
                    }`}
                  >
                    {onlySupplierCatalog ? "Mostrando solo del proveedor" : "Filtrar solo del proveedor"}
                  </button>
                </div>
              )}

              {wineResults.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {wineResults.map((w) => {
                    const fromSupplier = supplierMatchedWineIds.has(w.id);
                    return (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => addWineToLines(w)}
                        className={`px-2.5 py-1 rounded-lg border text-left text-xs transition-colors inline-flex items-center gap-1.5 ${
                          fromSupplier
                            ? "border-[#7A1C2E]/40 bg-[#7A1C2E]/5 hover:border-[#7A1C2E] hover:bg-white"
                            : "border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#7A1C2E] hover:bg-white"
                        }`}
                      >
                        <Plus className="w-3 h-3 text-[#7A1C2E] shrink-0" />
                        <span className="font-medium text-[#171412] truncate max-w-[190px]">
                          {w.nombre}
                        </span>
                        {fromSupplier && (
                          <span className="text-[10px] font-semibold text-[#7A1C2E]">
                            · Prov.
                          </span>
                        )}
                        <span className="font-mono text-[10px] text-[#6E655F]">
                          ({w.cantidad})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Purchase Lines */}
              {lines.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#E6DFD5] bg-[#FAF8F5] py-2.5 px-3 text-center text-xs text-[#6E655F]">
                  Sin productos cargados aún — buscá arriba o escaneá un código de barras.
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {lines.map((line, idx) => {
                    const computed = totals.items[idx];
                    return (
                      <div
                        key={line.lineId}
                        className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-2.5 flex flex-col gap-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs sm:text-sm font-semibold text-[#171412] truncate">
                              {line.nombre}
                            </p>
                            <p className="text-[11px] font-mono text-[#6E655F] truncate">
                              {line.codigoBarra ? `${line.codigoBarra} · ` : ""}
                              Ingreso:{" "}
                              <strong className="text-[#171412]">
                                {computed?.totalUnits ?? 0} u.
                              </strong>{" "}
                              · Costo u.:{" "}
                              <strong className="text-[#7A1C2E]">
                                {formatARS(computed?.netUnitCost ?? 0)}
                              </strong>
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <div className="text-right leading-tight font-mono">
                              <p className="text-[10px] text-[#6E655F] tabular-nums">
                                Neto {formatARS(computed?.netLineTotal ?? 0)}
                              </p>
                              <p className="text-xs font-bold text-[#7A1C2E] tabular-nums">
                                {formatARS(computed?.lineTotal ?? 0)}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setLines((prev) =>
                                  prev.filter((l) => l.lineId !== line.lineId)
                                )
                              }
                              aria-label="Quitar línea"
                              className="h-7 w-7 rounded-lg border border-[#FECACA] bg-white text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center justify-center shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 items-end">
                          {/* Entry Mode */}
                          <div className="flex flex-col gap-0.5">
                            <span className="text-[10px] font-medium text-[#6E655F]">
                              Carga por
                            </span>
                            <div className="grid grid-cols-2 p-0.5 rounded-lg bg-[#E6DFD5]/60">
                              <button
                                type="button"
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((l) =>
                                      l.lineId === line.lineId
                                        ? {
                                            ...l,
                                            entryMode: "unit",
                                            priceInputMode: "unit",
                                          }
                                        : l
                                    )
                                  )
                                }
                                className={`py-1 rounded text-[11px] font-semibold ${
                                  line.entryMode === "unit"
                                    ? "bg-white text-[#171412] shadow-xs"
                                    : "text-[#6E655F]"
                                }`}
                              >
                                Unid.
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((l) =>
                                      l.lineId === line.lineId
                                        ? { ...l, entryMode: "box" }
                                        : l
                                    )
                                  )
                                }
                                className={`py-1 rounded text-[11px] font-semibold ${
                                  line.entryMode === "box"
                                    ? "bg-white text-[#171412] shadow-xs"
                                    : "text-[#6E655F]"
                                }`}
                              >
                                Caja
                              </button>
                            </div>
                          </div>

                          {/* Quantity */}
                          <label className="flex flex-col gap-0.5">
                            <span className="text-[10px] font-medium text-[#6E655F]">
                              {line.entryMode === "box" ? "Cant. Cajas" : "Cant. Unid."}
                            </span>
                            <input
                              type="number"
                              min={1}
                              value={line.boxCount}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((l) =>
                                    l.lineId === line.lineId
                                      ? {
                                          ...l,
                                          boxCount: Math.max(
                                            1,
                                            Math.round(Number(e.target.value) || 1)
                                          ),
                                        }
                                      : l
                                  )
                                )
                              }
                              className="min-h-[30px] px-2 rounded-lg border border-[#E6DFD5] bg-white font-mono text-right text-xs font-semibold"
                            />
                          </label>

                          {/* Units per box */}
                          {line.entryMode === "box" ? (
                            <label className="flex flex-col gap-0.5">
                              <span className="text-[10px] font-medium text-[#6E655F]">
                                Unid. / Caja
                              </span>
                              <input
                                type="number"
                                min={1}
                                value={line.unitsPerBox}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((l) =>
                                      l.lineId === line.lineId
                                        ? {
                                            ...l,
                                            unitsPerBox: Math.max(
                                              1,
                                              Math.round(Number(e.target.value) || 1)
                                            ),
                                          }
                                        : l
                                    )
                                  )
                                }
                                className="min-h-[30px] px-2 rounded-lg border border-[#E6DFD5] bg-white font-mono text-right text-xs font-semibold"
                              />
                            </label>
                          ) : (
                            <div className="flex flex-col gap-0.5">
                              <span className="text-[10px] font-medium text-[#6E655F]">
                                Total unid.
                              </span>
                              <div className="min-h-[30px] px-2 rounded-lg bg-white/70 border border-[#E6DFD5]/60 flex items-center justify-end text-[11px] font-mono text-[#6E655F]">
                                {line.boxCount} u.
                              </div>
                            </div>
                          )}

                          {/* Price Input Mode */}
                          <div className="flex flex-col gap-0.5">
                            <span className="text-[10px] font-medium text-[#6E655F]">
                              Precio por
                            </span>
                            <div className="grid grid-cols-2 p-0.5 rounded-lg bg-[#E6DFD5]/60">
                              <button
                                type="button"
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((l) =>
                                      l.lineId === line.lineId
                                        ? { ...l, priceInputMode: "unit" }
                                        : l
                                    )
                                  )
                                }
                                className={`py-1 rounded text-[11px] font-semibold ${
                                  line.priceInputMode === "unit"
                                    ? "bg-white text-[#171412] shadow-xs"
                                    : "text-[#6E655F]"
                                }`}
                              >
                                Unid.
                              </button>
                              <button
                                type="button"
                                disabled={line.entryMode !== "box"}
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((l) =>
                                      l.lineId === line.lineId
                                        ? { ...l, priceInputMode: "box" }
                                        : l
                                    )
                                  )
                                }
                                className={`py-1 rounded text-[11px] font-semibold disabled:opacity-40 ${
                                  line.priceInputMode === "box"
                                    ? "bg-white text-[#171412] shadow-xs"
                                    : "text-[#6E655F]"
                                }`}
                              >
                                Caja
                              </button>
                            </div>
                          </div>

                          {/* Tax Mode */}
                          <div className="flex flex-col gap-0.5">
                            <span className="text-[10px] font-medium text-[#6E655F]">
                              Impuestos
                            </span>
                            <div className="grid grid-cols-2 p-0.5 rounded-lg bg-[#E6DFD5]/60">
                              <button
                                type="button"
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((l) =>
                                      l.lineId === line.lineId
                                        ? { ...l, priceIncludesTax: false }
                                        : l
                                    )
                                  )
                                }
                                className={`py-1 rounded text-[10px] font-semibold ${
                                  !line.priceIncludesTax
                                    ? "bg-white text-[#171412] shadow-xs"
                                    : "text-[#6E655F]"
                                }`}
                              >
                                Sin imp.
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((l) =>
                                      l.lineId === line.lineId
                                        ? { ...l, priceIncludesTax: true }
                                        : l
                                    )
                                  )
                                }
                                className={`py-1 rounded text-[10px] font-semibold ${
                                  line.priceIncludesTax
                                    ? "bg-white text-[#171412] shadow-xs"
                                    : "text-[#6E655F]"
                                }`}
                              >
                                C/ imp.
                              </button>
                            </div>
                          </div>

                          {/* Entered Price */}
                          <label className="flex flex-col gap-0.5">
                            <span className="text-[10px] font-medium text-[#6E655F]">
                              Precio $ ({line.priceIncludesTax ? "Final" : "Neto"})
                            </span>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={line.enteredPrice || ""}
                              placeholder="0"
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((l) =>
                                    l.lineId === line.lineId
                                      ? {
                                          ...l,
                                          enteredPrice: Math.max(
                                            0,
                                            Number(e.target.value) || 0
                                          ),
                                        }
                                      : l
                                  )
                                )
                              }
                              className="min-h-[30px] px-2 rounded-lg border border-[#E6DFD5] bg-white font-mono text-right text-xs font-bold text-[#171412]"
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 3. Multi-Tax Panel */}
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-3.5 sm:p-4 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-xs sm:text-sm font-semibold text-[#171412]">
                    3. Panel de impuestos, percepciones y tasas
                  </h2>
                  <p className="text-[11px] text-[#6E655F]">
                    Activá IVA, percepciones o tasas de la boleta para el cálculo automático.
                  </p>
                </div>
                {hiddenInactiveTaxesCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAllTaxes((v) => !v)}
                    className="min-h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[11px] font-semibold text-[#7A1C2E] inline-flex items-center gap-1 shrink-0 transition-colors"
                  >
                    {showAllTaxes ? (
                      <>
                        <ChevronUp className="w-3.5 h-3.5" />
                        <span>Ocultar otros impuestos</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        <span>Más impuestos y percepciones ({hiddenInactiveTaxesCount})</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {visibleTaxes.map((tax) => {
                  const computedTax = totals.taxes.find((t) => t.id === tax.id);
                  return (
                    <div
                      key={tax.id}
                      className={`rounded-xl border px-2.5 py-2 flex flex-col gap-1.5 transition-colors ${
                        tax.enabled
                          ? "border-[#7A1C2E] bg-[#7A1C2E]/5"
                          : "border-[#E6DFD5] bg-[#FAF8F5]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#171412] cursor-pointer min-w-0">
                          <input
                            type="checkbox"
                            checked={tax.enabled}
                            onChange={(e) =>
                              setTaxes((prev) =>
                                prev.map((t) =>
                                  t.id === tax.id
                                    ? { ...t, enabled: e.target.checked }
                                    : t
                                )
                              )
                            }
                            className="h-3.5 w-3.5 accent-[#7A1C2E] shrink-0"
                          />
                          <span className="truncate">{tax.label}</span>
                        </label>
                        {tax.isCustom && (
                          <button
                            type="button"
                            onClick={() =>
                              setTaxes((prev) => prev.filter((t) => t.id !== tax.id))
                            }
                            aria-label="Quitar impuesto personalizado"
                            className="text-[#B91C1C] hover:opacity-75 shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {tax.enabled && (
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={tax.rateOrAmount}
                              onChange={(e) =>
                                setTaxes((prev) =>
                                  prev.map((t) =>
                                    t.id === tax.id
                                      ? {
                                          ...t,
                                          rateOrAmount: Math.max(
                                            0,
                                            Number(e.target.value) || 0
                                          ),
                                        }
                                      : t
                                  )
                                )
                              }
                              className="w-16 min-h-[28px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-right font-mono text-xs font-semibold"
                            />
                            <span className="text-[11px] font-mono text-[#6E655F]">
                              {tax.kind === "percent" ? "%" : "$"}
                            </span>
                          </div>
                          <span className="text-xs font-mono font-bold text-[#7A1C2E] tabular-nums">
                            {formatARS(computedTax?.amount ?? 0)}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Custom Tax Adder */}
              <div className="rounded-xl border border-dashed border-[#E6DFD5] bg-[#FAF8F5] p-2 flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                <input
                  type="text"
                  value={customTaxLabel}
                  onChange={(e) => setCustomTaxLabel(e.target.value)}
                  placeholder="Agregar otro impuesto / percepción (ej. Perc. SIRCREB)..."
                  className="flex-1 min-w-[180px] min-h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs"
                />
                <select
                  value={customTaxKind}
                  onChange={(e) =>
                    setCustomTaxKind(e.target.value as "percent" | "fixed")
                  }
                  className="min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-xs"
                >
                  <option value="percent">% Porcentaje</option>
                  <option value="fixed">$ Monto fijo</option>
                </select>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={customTaxValStr}
                  onChange={(e) => setCustomTaxValStr(e.target.value)}
                  placeholder={customTaxKind === "percent" ? "Alícuota %" : "Importe $"}
                  className="w-24 min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-right font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={handleAddCustomTax}
                  disabled={!customTaxLabel.trim()}
                  className="min-h-[32px] px-3 rounded-lg bg-[#171412] text-white text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                >
                  + Agregar
                </button>
              </div>
            </div>
          </div>

          {/* Right Summary & Confirm Card */}
          <aside className="bg-white border border-[#E6DFD5] rounded-2xl p-3.5 sm:p-4 flex flex-col gap-3 xl:sticky xl:top-16">
            <h2 className="text-xs sm:text-sm font-semibold text-[#171412] border-b border-[#F2EEE8] pb-2">
              Resumen de la boleta
            </h2>

            <div className="flex flex-col gap-1.5 text-xs">
              <div className="flex items-center justify-between text-[#6E655F]">
                <span>Artículos ({lines.length} líneas)</span>
                <span className="font-mono tabular-nums font-semibold text-[#171412]">
                  {totals.items.reduce((a, i) => a + i.totalUnits, 0)} unid.
                </span>
              </div>
              <div className="flex items-center justify-between text-[#6E655F]">
                <span>Subtotal Neto</span>
                <span className="font-mono tabular-nums font-semibold text-[#171412]">
                  {formatARS(totals.netSubtotal)}
                </span>
              </div>

              {totals.taxes.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between text-[#6E655F]"
                >
                  <span className="truncate pr-2">
                    {t.label} ({t.kind === "percent" ? `${t.rateOrAmount}%` : "fijo"})
                  </span>
                  <span className="font-mono tabular-nums text-[#171412]">
                    {formatARS(t.amount)}
                  </span>
                </div>
              ))}

              <div className="flex items-center justify-between pt-1.5 border-t border-[#F2EEE8] text-[#6E655F]">
                <span>Total impuestos</span>
                <span className="font-mono tabular-nums font-semibold text-[#171412]">
                  {formatARS(totals.taxTotal)}
                </span>
              </div>

              <div className="flex items-baseline justify-between pt-1.5 border-t border-[#E6DFD5]">
                <span className="text-xs sm:text-sm font-bold text-[#171412]">
                  TOTAL BOLETA
                </span>
                <span className="text-xl sm:text-2xl font-mono font-bold tabular-nums text-[#7A1C2E]">
                  {formatARS(totals.total)}
                </span>
              </div>
            </div>

            <label className="flex items-start gap-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={stockApplied}
                onChange={(e) => setStockApplied(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#1E6B43]"
              />
              <span className="text-xs text-[#171412] leading-snug">
                Sumar automáticamente las unidades compradas al stock del Inventario
              </span>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-[#6E655F]">
                Observaciones de compra
              </span>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ej. Remito adjunto, bonificación por volumen..."
                className="p-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] resize-y"
              />
            </label>

            <button
              type="submit"
              disabled={saving || lines.length === 0 || !supplierId}
              className="min-h-[42px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-45 transition-colors"
            >
              {saving ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>
                {editingPurchase ? "Guardar correcciones" : "Registrar compra"}
              </span>
            </button>
          </aside>
        </form>
      )}

      {/* SUB-TAB 2: ESCANEAR FACTURA (SUBANEXO INTELIGENTE) */}
      {activeSubTab === "scan_invoice" && !disablePhotoPurchaseImport && (
        <PurchaseInvoiceScannerTab
          suppliers={suppliers}
          wines={wines}
          onQuickCreateSupplier={onQuickCreateSupplier}
          onCreateWinesFromInvoice={
            onCreateWinesFromInvoice ??
            (async () => {
              throw new Error("No está habilitada la creación automática de artículos.");
            })
          }
          onApplyDraftToRegister={applyImportedPurchaseDraft}
          aiQuota={aiQuota}
        />
      )}

      {/* SUB-TAB 3: CONTROL DE COMPRAS */}
      {activeSubTab === "control" && (
        <div className="flex flex-col gap-4">
          {/* Filters */}
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#6E655F]">
                  Proveedor
                </span>
                <select
                  value={controlSupplierFilter}
                  onChange={(e) => onChangeControlSupplierFilter(e.target.value)}
                  className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                >
                  <option value="all">Todos los proveedores</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#6E655F]">
                  Estado de pago
                </span>
                <select
                  value={controlStatusFilter}
                  onChange={(e) =>
                    setControlStatusFilter(
                      e.target.value as "all" | "pending" | "partial" | "paid"
                    )
                  }
                  className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                >
                  <option value="all">Todos los estados</option>
                  <option value="pending">Pendiente</option>
                  <option value="partial">Pago parcial</option>
                  <option value="paid">Pagado</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#6E655F]">
                  Plazo pactado
                </span>
                <select
                  value={controlTermFilter}
                  onChange={(e) =>
                    setControlTermFilter(e.target.value as "all" | PaymentTermType)
                  }
                  className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                >
                  <option value="all">Todos los plazos</option>
                  {PAYMENT_TERM_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.shortLabel}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#6E655F]">
                  Buscar comprobante / producto
                </span>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={controlSearch}
                    onChange={(e) => setControlSearch(e.target.value)}
                    placeholder="N° boleta, vino, proveedor..."
                    className="w-full min-h-[38px] pl-8 pr-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                  />
                </div>
              </label>
            </div>

            {/* KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-[#F2EEE8]">
              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3">
                <span className="text-[11px] text-[#6E655F]">Boletas</span>
                <p className="text-lg font-mono font-bold text-[#171412]">
                  {controlKpis.count}
                </p>
                <span className="text-[11px] font-mono text-[#6E655F]">
                  {controlKpis.totalUnits} unid. compradas
                </span>
              </div>
              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3">
                <span className="text-[11px] text-[#6E655F]">Total comprado</span>
                <p className="text-lg font-mono font-bold text-[#171412]">
                  {formatARS(controlKpis.totalBought)}
                </p>
              </div>
              <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/60 p-3">
                <span className="text-[11px] text-[#1E6B43]">Total abonado</span>
                <p className="text-lg font-mono font-bold text-[#1E6B43]">
                  {formatARS(controlKpis.totalPaid)}
                </p>
              </div>
              <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2]/60 p-3">
                <span className="text-[11px] text-[#B91C1C]">Saldo pendiente</span>
                <p className="text-lg font-mono font-bold text-[#B91C1C]">
                  {formatARS(controlKpis.totalPending)}
                </p>
              </div>
            </div>
          </div>

          {/* Purchases List */}
          {filteredPurchases.length === 0 ? (
            <div className="bg-white border border-dashed border-[#E6DFD5] rounded-2xl p-8 text-center flex flex-col items-center gap-3 text-xs text-[#6E655F]">
              <Receipt className="w-7 h-7 text-[#C8B9AA]" />
              <p>No hay compras que coincidan con el filtro actual.</p>
              <button
                type="button"
                onClick={() => onChangeSubTab("register")}
                className="min-h-[38px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold"
              >
                Registrar nueva compra
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {filteredPurchases.map((p) => {
                const pending = Math.max(0, p.total - p.paidAmount);
                const expanded = expandedPurchaseId === p.id;
                return (
                  <div
                    key={p.id}
                    className="bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden"
                  >
                    <div className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="min-w-0 flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-bold text-[#171412] inline-flex items-center gap-1">
                            <Building2 className="w-3.5 h-3.5 text-[#7A1C2E]" />
                            {p.supplierName}
                          </span>
                          <span className="font-mono text-[#6E655F]">
                            · {p.receiptType} {p.receiptNumber || "s/n"}
                          </span>
                          <span className="font-mono text-[#6E655F]">
                            · Compra: {p.purchaseDate}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-[#F2EEE8] text-[11px] font-medium text-[#171412]">
                            {formatPaymentTermLabel(p.paymentTerm, p.termDays)}
                          </span>
                          {p.paymentStatus === "paid" ? (
                            <span className="px-2 py-0.5 rounded-md bg-[#ECFDF5] text-[#1E6B43] text-[11px] font-semibold inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              Pagada
                            </span>
                          ) : p.paymentStatus === "partial" ? (
                            <span className="px-2 py-0.5 rounded-md bg-[#FFFBEB] text-[#B45309] text-[11px] font-semibold">
                              Parcial (resta {formatARS(pending)})
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md bg-[#FEF2F2] text-[#B91C1C] text-[11px] font-semibold inline-flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              Pendiente {p.dueDate ? `· Vto. ${p.dueDate}` : ""}
                            </span>
                          )}
                          {pendingPurchaseIds?.has(p.id) && (
                            <span
                              className="px-2 py-0.5 rounded-md bg-[#FFFBEB] border border-[#FCD34D] text-[#92400E] text-[11px] font-semibold inline-flex items-center gap-1"
                              title="Guardada en esta PC. Se subirá automáticamente a Firebase cuando haya conexión y cupo disponible."
                            >
                              <Cloud className="w-3 h-3" />
                              Guardada en PC · Pendiente Firebase
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-[#6E655F] truncate">
                          {p.items
                            .map((it) =>
                              it.entryMode === "box"
                                ? `${it.boxCount} cj x${it.unitsPerBox} (${it.totalUnits}u) ${it.nombre}`
                                : `${it.totalUnits}u ${it.nombre}`
                            )
                            .join(" · ")}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2 shrink-0">
                        <div className="text-right mr-2">
                          <p className="font-mono font-bold text-base text-[#171412] tabular-nums">
                            {formatARS(p.total)}
                          </p>
                          <p className="font-mono text-[11px] text-[#6E655F] tabular-nums">
                            Neto {formatARS(p.netSubtotal)} + Imp. {formatARS(p.taxTotal)}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPurchaseId((prev) =>
                              prev === p.id ? null : p.id
                            )
                          }
                          className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] inline-flex items-center gap-1"
                        >
                          {expanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                          <span>Detalle</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onStartEditPurchase(p);
                            onChangeSubTab("register");
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-medium text-[#171412] inline-flex items-center gap-1"
                        >
                          <Pencil className="w-3.5 h-3.5 text-[#7A1C2E]" />
                          <span>Editar</span>
                        </button>

                        {pending > 0.01 && (
                          <button
                            type="button"
                            onClick={() => onGoToPayPurchase(p.supplierId, p.id)}
                            className="min-h-[34px] px-2.5 rounded-lg bg-[#1E6B43] text-white text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            <span>Pagar</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setRevertStockOnDelete(p.stockApplied);
                            setDeleteTarget(p);
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2]/60 text-xs font-medium text-[#B91C1C] inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Eliminar</span>
                        </button>
                      </div>
                    </div>

                    {expanded && (
                      <div className="border-t border-[#F2EEE8] bg-[#FAF8F5] p-4 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                        <div>
                          <h3 className="font-semibold text-[#171412] mb-2">
                            Productos cargados ({p.items.length})
                          </h3>
                          <div className="rounded-xl border border-[#E6DFD5] bg-white divide-y divide-[#F2EEE8]">
                            {p.items.map((it, idx) => (
                              <div
                                key={`${it.wineId}_${idx}`}
                                className="p-2.5 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <p className="font-medium text-[#171412] truncate">
                                    {it.nombre}
                                  </p>
                                  <p className="text-[11px] font-mono text-[#6E655F]">
                                    {it.entryMode === "box"
                                      ? `${it.boxCount} cajas × ${it.unitsPerBox}u = ${it.totalUnits}u`
                                      : `${it.totalUnits} unidades`}{" "}
                                    · Costo neto u.: {formatARS(it.netUnitCost)} (
                                    {it.priceIncludesTax ? "c/imp" : "s/imp"})
                                  </p>
                                </div>
                                <span className="font-mono font-semibold text-[#171412] shrink-0">
                                  {formatARS(it.netLineTotal)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="flex flex-col gap-3">
                          <div>
                            <h3 className="font-semibold text-[#171412] mb-1.5">
                              Desglose de impuestos y totales
                            </h3>
                            <div className="rounded-xl border border-[#E6DFD5] bg-white p-3 flex flex-col gap-1 font-mono">
                              <div className="flex justify-between">
                                <span className="text-[#6E655F]">Neto gravado:</span>
                                <span>{formatARS(p.netSubtotal)}</span>
                              </div>
                              {p.taxes.map((t) => (
                                <div key={t.id} className="flex justify-between">
                                  <span className="text-[#6E655F]">
                                    {t.label} (
                                    {t.kind === "percent"
                                      ? `${t.rateOrAmount}%`
                                      : "fijo"}
                                    ):
                                  </span>
                                  <span>{formatARS(t.amount)}</span>
                                </div>
                              ))}
                              <div className="flex justify-between font-bold pt-1 border-t border-[#F2EEE8] text-[#7A1C2E]">
                                <span>Total Boleta:</span>
                                <span>{formatARS(p.total)}</span>
                              </div>
                              <div className="flex justify-between text-[#1E6B43]">
                                <span>Abonado:</span>
                                <span>{formatARS(p.paidAmount)}</span>
                              </div>
                            </div>
                          </div>

                          {p.paymentSchedule.length > 0 && (
                            <div>
                              <h3 className="font-semibold text-[#171412] mb-1.5">
                                Fechas de pago programadas
                              </h3>
                              <div className="rounded-xl border border-[#E6DFD5] bg-white divide-y divide-[#F2EEE8]">
                                {p.paymentSchedule.map((s) => (
                                  <div
                                    key={s.id}
                                    className="px-3 py-2 flex items-center justify-between gap-2"
                                  >
                                    <span className="font-mono">
                                      {s.dueDate} · {s.note || "Cuota"}
                                    </span>
                                    <span className="font-mono font-semibold">
                                      {formatARS(s.amount)}{" "}
                                      {s.paid ? "(Paga)" : "(Pend.)"}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {p.notes && (
                            <p className="text-xs text-[#6E655F]">
                              <strong>Notas:</strong> {p.notes}
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Delete Purchase Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-[#E6DFD5] flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#171412]">
                Eliminar boleta de compra
              </h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1.5 rounded-lg text-[#6E655F] hover:bg-[#FAF8F5]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 flex flex-col gap-3 text-xs">
              <p className="text-[#171412]">
                Vas a eliminar la compra{" "}
                <strong>
                  {deleteTarget.receiptType} {deleteTarget.receiptNumber || "s/n"}
                </strong>{" "}
                de <strong>{deleteTarget.supplierName}</strong> por{" "}
                <strong>{formatARS(deleteTarget.total)}</strong>.
              </p>
              {deleteTarget.stockApplied && (
                <label className="flex items-start gap-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={revertStockOnDelete}
                    onChange={(e) => setRevertStockOnDelete(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#7A1C2E]"
                  />
                  <span>
                    Descontar del Inventario las unidades que habían ingresado con esta boleta
                  </span>
                </label>
              )}
            </div>
            <div className="px-5 py-3.5 border-t border-[#E6DFD5] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[40px] px-4 rounded-xl border border-[#E6DFD5] text-xs font-medium text-[#6E655F]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingId === deleteTarget.id}
                onClick={async () => {
                  setDeletingId(deleteTarget.id);
                  try {
                    await onDeletePurchase(deleteTarget, revertStockOnDelete);
                    setDeleteTarget(null);
                    setNotice({ type: "ok", text: "Boleta eliminada." });
                  } finally {
                    setDeletingId(null);
                  }
                }}
                className="min-h-[40px] px-4 rounded-xl bg-[#B91C1C] text-white text-xs font-semibold"
              >
                {deletingId === deleteTarget.id ? "Eliminando..." : "Eliminar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingReview && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-3xl rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-4 sm:px-5 py-3.5 border-b border-[#E6DFD5] flex items-start justify-between gap-3 bg-[#FAF8F5]">
              <div>
                <h3 className="font-editorial text-lg sm:text-xl font-bold text-[#171412]">
                  Revisión de Costos, Márgenes y Precios por Producto
                </h3>
                <p className="text-xs text-[#6E655F] mt-0.5">
                  Revisá producto por producto de esta compra ({pendingReview.rows.length} artículo{pendingReview.rows.length === 1 ? "" : "s"}) y elegí si querés actualizar o mantener el costo, el margen y los precios de venta (Minorista / Mayorista).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingReview(null)}
                className="p-1.5 rounded-lg text-[#6E655F] hover:bg-white shrink-0"
                title="Volver a la boleta"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Quick batch actions */}
            <div className="px-4 sm:px-5 py-2.5 bg-white border-b border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#6E655F]">
                Acciones rápidas para todos los productos:
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setPendingReview((prev) => {
                      if (!prev) return null;
                      return {
                        ...prev,
                        rows: prev.rows.map((r) => {
                          const canCost = r.newCost > 0;
                          const base = canCost ? r.newCost : (r.oldCost ?? 0);
                          const nextRet =
                            base > 0 && r.retailMarkupValue != null
                              ? computePriceFromCostAndMarkup(base, r.retailMarkupMode, r.retailMarkupValue)
                              : r.newRetail;
                          const nextWho =
                            base > 0 && r.wholesaleMarkupValue != null
                              ? computePriceFromCostAndMarkup(base, r.wholesaleMarkupMode, r.wholesaleMarkupValue)
                              : r.newWholesale;
                          return {
                            ...r,
                            updateCost: canCost,
                            updateRetail: nextRet != null,
                            newRetail: nextRet,
                            updateWholesale: nextWho != null,
                            newWholesale: nextWho,
                          };
                        }),
                      };
                    });
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#7A1C2E]/10 text-[#7A1C2E] hover:bg-[#7A1C2E]/15 text-[11px] font-semibold"
                >
                  Actualizar todo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingReview((prev) =>
                      prev
                        ? {
                            ...prev,
                            rows: prev.rows.map((r) => ({
                              ...r,
                              updateCost: r.newCost > 0,
                              updateRetail: false,
                              updateWholesale: false,
                            })),
                          }
                        : null
                    );
                  }}
                  className="px-2.5 py-1 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] hover:bg-[#F3ECE4] text-[11px] font-semibold"
                >
                  Solo actualizar costos
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingReview((prev) =>
                      prev
                        ? {
                            ...prev,
                            rows: prev.rows.map((r) => ({
                              ...r,
                              updateCost: false,
                              updateRetail: false,
                              updateWholesale: false,
                            })),
                          }
                        : null
                    );
                  }}
                  className="px-2.5 py-1 rounded-lg border border-[#E6DFD5] bg-white text-[#6E655F] hover:bg-[#FAF8F5] text-[11px] font-semibold"
                >
                  Mantener todo sin cambios
                </button>
              </div>
            </div>

            <div className="p-3.5 sm:p-5 flex flex-col gap-4 overflow-y-auto bg-[#FAF8F5]/50">
              {pendingReview.rows.map((row, idx) => {
                const activeBaseCost = row.updateCost
                  ? row.newCost
                  : (row.oldCost ?? row.newCost);
                const costDiff =
                  row.oldCost != null && row.newCost > 0
                    ? row.newCost - row.oldCost
                    : null;
                const costDiffPct =
                  row.oldCost != null && row.oldCost > 0 && row.newCost > 0
                    ? Math.round(((row.newCost - row.oldCost) / row.oldCost) * 1000) / 10
                    : null;

                return (
                  <div
                    key={row.wineId || idx}
                    className="rounded-xl border border-[#E6DFD5] bg-white p-3.5 sm:p-4 flex flex-col gap-3 shadow-xs"
                  >
                    {/* Header */}
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#EFE8DF] pb-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E6DFD5] text-[11px] font-mono font-semibold text-[#6E655F]">
                            #{idx + 1} · {row.totalUnits} unid.
                          </span>
                          <h4 className="font-bold text-sm text-[#171412]">{row.nombre}</h4>
                        </div>
                        <p className="text-[11px] font-mono text-[#6E655F] mt-0.5">
                          Cód: {row.codigoBarra || "Sin código"}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-[11px] text-[#6E655F] block">Costo neto de esta compra</span>
                        <span className="text-sm font-mono font-bold text-[#7A1C2E]">
                          {row.newCost > 0 ? formatARS(row.newCost) : "Sin costo ($0)"}
                        </span>
                      </div>
                    </div>

                    {/* Step 1: Cost Decision */}
                    <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs">
                          <span className="font-bold text-[#171412]">1. Precio de Costo</span>
                          <div className="text-[11px] text-[#6E655F] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span>
                              Actual:{" "}
                              <strong className="text-[#171412]">
                                {row.oldCost != null ? formatARS(row.oldCost) : "Sin costo"}
                              </strong>
                            </span>
                            <span>→</span>
                            <span>
                              Compra:{" "}
                              <strong className="text-[#7A1C2E]">
                                {row.newCost > 0 ? formatARS(row.newCost) : "$0"}
                              </strong>
                            </span>
                            {costDiff !== null && costDiff !== 0 && (
                              <span
                                className={`font-semibold ${
                                  costDiff > 0 ? "text-amber-700" : "text-emerald-700"
                                }`}
                              >
                                ({costDiff > 0 ? "+" : ""}
                                {formatARS(costDiff)}
                                {costDiffPct !== null ? ` / ${costDiffPct > 0 ? "+" : ""}${costDiffPct}%` : ""})
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5 w-full sm:w-auto">
                          <button
                            type="button"
                            disabled={row.newCost <= 0}
                            onClick={() => {
                              updateReviewRow(idx, (r) => {
                                const base = r.newCost;
                                const nextRet =
                                  base > 0 && r.retailMarkupValue != null
                                    ? computePriceFromCostAndMarkup(base, r.retailMarkupMode, r.retailMarkupValue)
                                    : r.newRetail;
                                const nextWho =
                                  base > 0 && r.wholesaleMarkupValue != null
                                    ? computePriceFromCostAndMarkup(base, r.wholesaleMarkupMode, r.wholesaleMarkupValue)
                                    : r.newWholesale;
                                return {
                                  ...r,
                                  updateCost: true,
                                  newRetail: nextRet,
                                  newWholesale: nextWho,
                                };
                              });
                            }}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                              row.updateCost
                                ? "bg-[#7A1C2E] text-white border-[#7A1C2E]"
                                : "bg-white text-[#6E655F] border-[#E6DFD5] hover:bg-[#F3ECE4]"
                            } disabled:opacity-40`}
                          >
                            Actualizar costo
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              updateReviewRow(idx, (r) => {
                                const base = r.oldCost ?? 0;
                                const nextRet =
                                  base > 0 && r.retailMarkupValue != null
                                    ? computePriceFromCostAndMarkup(base, r.retailMarkupMode, r.retailMarkupValue)
                                    : r.oldRetail;
                                const nextWho =
                                  base > 0 && r.wholesaleMarkupValue != null
                                    ? computePriceFromCostAndMarkup(base, r.wholesaleMarkupMode, r.wholesaleMarkupValue)
                                    : r.oldWholesale;
                                return {
                                  ...r,
                                  updateCost: false,
                                  newRetail: nextRet,
                                  newWholesale: nextWho,
                                };
                              });
                            }}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                              !row.updateCost
                                ? "bg-[#171412] text-white border-[#171412]"
                                : "bg-white text-[#6E655F] border-[#E6DFD5] hover:bg-[#F3ECE4]"
                            }`}
                          >
                            Mantener costo actual
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Step 2: Minorista & Mayorista Margins and Selling Prices */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {/* Minorista Card */}
                      <div
                        className={`rounded-xl border p-3 flex flex-col gap-2.5 transition-colors ${
                          row.updateRetail
                            ? "border-[#7A1C2E]/40 bg-[#FFFDFB]"
                            : "border-[#E6DFD5] bg-[#FAF8F5]/60"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-[#171412]">
                            <input
                              type="checkbox"
                              checked={row.updateRetail}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                updateReviewRow(idx, (r) => ({ ...r, updateRetail: checked }));
                              }}
                              className="w-4 h-4 accent-[#7A1C2E]"
                            />
                            <span>Actualizar Minorista</span>
                          </label>
                          <div className="inline-flex rounded-lg border border-[#E6DFD5] bg-white p-0.5 text-[10px] font-semibold">
                            <button
                              type="button"
                              onClick={() => {
                                updateReviewRow(idx, (r) => {
                                  if (r.retailMarkupMode === "percent") return r;
                                  const base = r.updateCost ? r.newCost : (r.oldCost ?? r.newCost);
                                  const refPrice = r.newRetail ?? r.oldRetail;
                                  const nextVal = computeMarginForCostAndPrice(base, "percent", refPrice);
                                  return {
                                    ...r,
                                    retailMarkupMode: "percent",
                                    retailMarkupValue: nextVal,
                                  };
                                });
                              }}
                              className={`px-2 py-0.5 rounded-md ${
                                row.retailMarkupMode === "percent"
                                  ? "bg-[#7A1C2E] text-white"
                                  : "text-[#6E655F]"
                              }`}
                            >
                              %
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                updateReviewRow(idx, (r) => {
                                  if (r.retailMarkupMode === "fixed") return r;
                                  const base = r.updateCost ? r.newCost : (r.oldCost ?? r.newCost);
                                  const refPrice = r.newRetail ?? r.oldRetail;
                                  const nextVal = computeMarginForCostAndPrice(base, "fixed", refPrice);
                                  return {
                                    ...r,
                                    retailMarkupMode: "fixed",
                                    retailMarkupValue: nextVal,
                                  };
                                });
                              }}
                              className={`px-2 py-0.5 rounded-md ${
                                row.retailMarkupMode === "fixed"
                                  ? "bg-[#7A1C2E] text-white"
                                  : "text-[#6E655F]"
                              }`}
                            >
                              $ fijo
                            </button>
                          </div>
                        </div>

                        <p className="text-[11px] text-[#6E655F]">
                          Actual:{" "}
                          <strong className="text-[#171412]">
                            {row.oldRetail != null ? formatARS(row.oldRetail) : "Sin precio"}
                          </strong>
                          {activeBaseCost > 0 && (
                            <span className="ml-1.5 text-[#8A8078]">
                              (Base costo: {formatARS(activeBaseCost)})
                            </span>
                          )}
                        </p>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-semibold text-[#6E655F] mb-1">
                              Margen ({row.retailMarkupMode === "percent" ? "%" : "$"})
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={row.retailMarkupValue ?? ""}
                              placeholder="0"
                              onChange={(e) => {
                                const raw = e.target.value;
                                const val = raw === "" ? null : Math.max(0, Number(raw));
                                updateReviewRow(idx, (r) => {
                                  const base = r.updateCost ? r.newCost : (r.oldCost ?? r.newCost);
                                  const nextPrice =
                                    base > 0 && val != null && Number.isFinite(val)
                                      ? computePriceFromCostAndMarkup(base, r.retailMarkupMode, val)
                                      : r.newRetail;
                                  return {
                                    ...r,
                                    updateRetail: true,
                                    retailMarkupValue: val != null && Number.isFinite(val) ? val : null,
                                    newRetail: nextPrice,
                                  };
                                });
                              }}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-[#6E655F] mb-1">
                              Venta Minorista ($)
                            </label>
                            <input
                              type="number"
                              min={0}
                              step={10}
                              value={row.newRetail ?? ""}
                              placeholder="0"
                              onChange={(e) => {
                                const raw = e.target.value;
                                const val = raw === "" ? null : Math.max(0, Math.round(Number(raw)));
                                updateReviewRow(idx, (r) => {
                                  const base = r.updateCost ? r.newCost : (r.oldCost ?? r.newCost);
                                  const nextMarkup = computeMarginForCostAndPrice(
                                    base,
                                    r.retailMarkupMode,
                                    val != null && Number.isFinite(val) ? val : null
                                  );
                                  return {
                                    ...r,
                                    updateRetail: true,
                                    newRetail: val != null && Number.isFinite(val) ? val : null,
                                    retailMarkupValue: nextMarkup ?? r.retailMarkupValue,
                                  };
                                });
                              }}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#7A1C2E]/40 bg-white text-xs font-mono font-bold text-[#7A1C2E] focus:outline-none focus:border-[#7A1C2E]"
                            />
                          </div>
                        </div>

                        <p className="text-[11px] font-medium">
                          {row.updateRetail ? (
                            <span className="text-[#7A1C2E]">
                              Se guardará Minorista:{" "}
                              <strong>{row.newRetail != null ? formatARS(row.newRetail) : "-"}</strong>
                            </span>
                          ) : (
                            <span className="text-[#6E655F]">
                              Se mantiene Minorista actual (
                              {row.oldRetail != null ? formatARS(row.oldRetail) : "Sin precio"})
                            </span>
                          )}
                        </p>
                      </div>

                      {/* Mayorista Card */}
                      <div
                        className={`rounded-xl border p-3 flex flex-col gap-2.5 transition-colors ${
                          row.updateWholesale
                            ? "border-emerald-600/40 bg-emerald-50/20"
                            : "border-[#E6DFD5] bg-[#FAF8F5]/60"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-[#171412]">
                            <input
                              type="checkbox"
                              checked={row.updateWholesale}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                updateReviewRow(idx, (r) => ({ ...r, updateWholesale: checked }));
                              }}
                              className="w-4 h-4 accent-emerald-700"
                            />
                            <span>Actualizar Mayorista</span>
                          </label>
                          <div className="inline-flex rounded-lg border border-[#E6DFD5] bg-white p-0.5 text-[10px] font-semibold">
                            <button
                              type="button"
                              onClick={() => {
                                updateReviewRow(idx, (r) => {
                                  if (r.wholesaleMarkupMode === "percent") return r;
                                  const base = r.updateCost ? r.newCost : (r.oldCost ?? r.newCost);
                                  const refPrice = r.newWholesale ?? r.oldWholesale;
                                  const nextVal = computeMarginForCostAndPrice(base, "percent", refPrice);
                                  return {
                                    ...r,
                                    wholesaleMarkupMode: "percent",
                                    wholesaleMarkupValue: nextVal,
                                  };
                                });
                              }}
                              className={`px-2 py-0.5 rounded-md ${
                                row.wholesaleMarkupMode === "percent"
                                  ? "bg-emerald-700 text-white"
                                  : "text-[#6E655F]"
                              }`}
                            >
                              %
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                updateReviewRow(idx, (r) => {
                                  if (r.wholesaleMarkupMode === "fixed") return r;
                                  const base = r.updateCost ? r.newCost : (r.oldCost ?? r.newCost);
                                  const refPrice = r.newWholesale ?? r.oldWholesale;
                                  const nextVal = computeMarginForCostAndPrice(base, "fixed", refPrice);
                                  return {
                                    ...r,
                                    wholesaleMarkupMode: "fixed",
                                    wholesaleMarkupValue: nextVal,
                                  };
                                });
                              }}
                              className={`px-2 py-0.5 rounded-md ${
                                row.wholesaleMarkupMode === "fixed"
                                  ? "bg-emerald-700 text-white"
                                  : "text-[#6E655F]"
                              }`}
                            >
                              $ fijo
                            </button>
                          </div>
                        </div>

                        <p className="text-[11px] text-[#6E655F]">
                          Actual:{" "}
                          <strong className="text-[#171412]">
                            {row.oldWholesale != null ? formatARS(row.oldWholesale) : "Sin mayorista"}
                          </strong>
                          {activeBaseCost > 0 && (
                            <span className="ml-1.5 text-[#8A8078]">
                              (Base costo: {formatARS(activeBaseCost)})
                            </span>
                          )}
                        </p>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-semibold text-[#6E655F] mb-1">
                              Margen ({row.wholesaleMarkupMode === "percent" ? "%" : "$"})
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={row.wholesaleMarkupValue ?? ""}
                              placeholder="0"
                              onChange={(e) => {
                                const raw = e.target.value;
                                const val = raw === "" ? null : Math.max(0, Number(raw));
                                updateReviewRow(idx, (r) => {
                                  const base = r.updateCost ? r.newCost : (r.oldCost ?? r.newCost);
                                  const nextPrice =
                                    base > 0 && val != null && Number.isFinite(val)
                                      ? computePriceFromCostAndMarkup(base, r.wholesaleMarkupMode, val)
                                      : r.newWholesale;
                                  return {
                                    ...r,
                                    updateWholesale: true,
                                    wholesaleMarkupValue: val != null && Number.isFinite(val) ? val : null,
                                    newWholesale: nextPrice,
                                  };
                                });
                              }}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono font-semibold text-[#171412] focus:outline-none focus:border-emerald-700"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-[#6E655F] mb-1">
                              Venta Mayorista ($)
                            </label>
                            <input
                              type="number"
                              min={0}
                              step={10}
                              value={row.newWholesale ?? ""}
                              placeholder="0"
                              onChange={(e) => {
                                const raw = e.target.value;
                                const val = raw === "" ? null : Math.max(0, Math.round(Number(raw)));
                                updateReviewRow(idx, (r) => {
                                  const base = r.updateCost ? r.newCost : (r.oldCost ?? r.newCost);
                                  const nextMarkup = computeMarginForCostAndPrice(
                                    base,
                                    r.wholesaleMarkupMode,
                                    val != null && Number.isFinite(val) ? val : null
                                  );
                                  return {
                                    ...r,
                                    updateWholesale: true,
                                    newWholesale: val != null && Number.isFinite(val) ? val : null,
                                    wholesaleMarkupValue: nextMarkup ?? r.wholesaleMarkupValue,
                                  };
                                });
                              }}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-emerald-600/40 bg-white text-xs font-mono font-bold text-emerald-800 focus:outline-none focus:border-emerald-700"
                            />
                          </div>
                        </div>

                        <p className="text-[11px] font-medium">
                          {row.updateWholesale ? (
                            <span className="text-emerald-700">
                              Se guardará Mayorista:{" "}
                              <strong>
                                {row.newWholesale != null ? formatARS(row.newWholesale) : "-"}
                              </strong>
                            </span>
                          ) : (
                            <span className="text-[#6E655F]">
                              Se mantiene Mayorista actual (
                              {row.oldWholesale != null ? formatARS(row.oldWholesale) : "Sin mayorista"})
                            </span>
                          )}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="px-4 sm:px-5 py-3.5 border-t border-[#E6DFD5] bg-[#FAF8F5] flex flex-wrap items-center justify-between gap-2.5">
              <span className="text-[11px] text-[#6E655F]">
                El stock ingresado se sumará al confirmar la compra.
              </span>
              <div className="flex items-center gap-2.5 ml-auto">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setPendingReview(null)}
                  className="min-h-[40px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold text-[#6E655F] hover:bg-[#FAF8F5]"
                >
                  Volver a la boleta
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    void finalizePurchaseAndPrices(
                      pendingReview.purchasePayload,
                      null,
                      pendingReview.rows
                    );
                  }}
                  className="min-h-[40px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-2 disabled:opacity-60"
                >
                  {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>Confirmar Compra y Aplicar</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showCameraScanner && (
        <BarcodeCameraModal
          onDetected={(code) => handleBarcodeMatch(code)}
          onClose={() => setShowCameraScanner(false)}
        />
      )}
    </div>
  );
}
