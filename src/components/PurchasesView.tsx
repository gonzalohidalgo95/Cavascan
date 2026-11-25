import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  ListChecks,
  PackagePlus,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  ScanBarcode,
  Search,
  Trash2,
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
  type PaymentTermType,
  type PurchaseReceiptType,
  type PurchaseRecord,
  type PurchaseScheduleItem,
  type PurchasesSubTab,
  type Supplier,
} from "../types/erp";
import type { WineItem } from "../types/wine";
import { normalizeBarcode } from "../lib/barcodeUtils";
import { formatARS, matchesWineSearch } from "../lib/storage";
import BarcodeCameraModal from "./BarcodeCameraModal";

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
    previousPurchase?: PurchaseRecord | null
  ) => Promise<PurchaseRecord>;
  onDeletePurchase: (
    purchase: PurchaseRecord,
    revertStock: boolean
  ) => Promise<void>;
  onQuickCreateSupplier: (
    supplier: Omit<Supplier, "createdAt" | "updatedAt">
  ) => Promise<Supplier>;
  onGoToPayPurchase: (supplierId: string, purchaseId: string) => void;
  onGoToManualArticle: () => void;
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
  onGoToPayPurchase,
  onGoToManualArticle,
}: PurchasesViewProps) {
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

  const addWineToLines = (wine: WineItem) => {
    const existingIdx = lines.findIndex((l) => l.wineId === wine.id);
    if (existingIdx >= 0) {
      setLines((prev) =>
        prev.map((l, idx) =>
          idx === existingIdx ? { ...l, boxCount: l.boxCount + 1 } : l
        )
      );
      return;
    }
    const defaultPrice = wine.precio && wine.precio > 0 ? Math.round(wine.precio * 0.65) : 0;
    setLines((prev) => [
      ...prev,
      {
        lineId: `line_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        wineId: wine.id,
        nombre: `${wine.nombre}${wine.bodega ? ` · ${wine.bodega}` : ""}`,
        codigoBarra: wine.codigoBarra || "",
        entryMode: "box",
        boxCount: 1,
        unitsPerBox: 6,
        priceIncludesTax: false,
        priceInputMode: "unit",
        enteredPrice: defaultPrice,
      },
    ]);
  };

  const handleBarcodeMatch = (rawCode: string) => {
    const norm = normalizeBarcode(rawCode);
    if (!norm) return;
    const match = wines.find(
      (w) =>
        normalizeBarcode(w.codigoBarra || "") === norm ||
        (w.variants ?? []).some(
          (v) => normalizeBarcode(v.codigoBarra || "") === norm
        )
    );
    if (match) {
      addWineToLines(match);
      setProductSearch("");
      setNotice({ type: "ok", text: `Agregado por código: ${match.nombre}` });
    } else {
      setProductSearch(rawCode);
      setNotice({
        type: "err",
        text: `No se encontró ningún artículo con código ${rawCode}. Podés crearlo en Artículos -> Agregar manual.`,
      });
    }
  };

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

    setSaving(true);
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

    try {
      const saved = await onSavePurchase(
        {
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
        },
        editingPurchase
      );

      setNotice({
        type: "ok",
        text: editingPurchase
          ? `Compra ${saved.receiptType} ${saved.receiptNumber || ""} actualizada y sincronizada.`
          : `Compra registrada para ${saved.supplierName} (${formatARS(saved.total)}).`,
      });
      resetRegisterForm();
      onChangeSubTab("control");
    } catch (err) {
      setNotice({
        type: "err",
        text:
          err instanceof Error ? err.message : "No se pudo guardar la compra.",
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

  return (
    <div className="flex flex-col gap-5">
      {/* Header + Sub-tabs */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#171412]">
              Compras y Recepción de Mercadería
            </h1>
            <p className="text-xs sm:text-sm text-[#6E655F]">
              Cargá boletas por unidad o por caja con cálculo automático de impuestos, plazos de pago y control por proveedor.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-[#F2EEE8] pt-3">
          <button
            type="button"
            onClick={() => onChangeSubTab("register")}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              activeSubTab === "register"
                ? "bg-[#7A1C2E] text-white"
                : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#564243] hover:bg-[#F2EEE8]"
            }`}
          >
            <PackagePlus className="w-4 h-4" />
            <span>{editingPurchase ? "Editar boleta" : "Registro de compras"}</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeSubTab("control")}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              activeSubTab === "control"
                ? "bg-[#7A1C2E] text-white"
                : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#564243] hover:bg-[#F2EEE8]"
            }`}
          >
            <ListChecks className="w-4 h-4" />
            <span>Control de compras ({purchases.length})</span>
          </button>
        </div>

        {notice && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium flex items-center justify-between gap-2 ${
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
          className="grid grid-cols-1 xl:grid-cols-[1fr_380px] gap-5 items-start"
        >
          <div className="flex flex-col gap-5">
            {editingPurchase && (
              <div className="rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E]">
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
                  className="px-3 py-1 rounded-lg bg-white border border-[#FCD34D] font-semibold text-[#92400E]"
                >
                  Cancelar edición
                </button>
              </div>
            )}

            {/* Header: Supplier, Dates, Receipt & Term */}
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#171412]">
                  1. Datos del proveedor, boleta y condiciones de pago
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
                <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-[11px] font-medium text-[#6E655F]">
                      Nombre / Razón social *
                    </span>
                    <input
                      type="text"
                      value={quickSupName}
                      onChange={(e) => setQuickSupName(e.target.value)}
                      placeholder="Ej. Distribuidora Cuyo"
                      className="min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E655F]">CUIT</span>
                    <input
                      type="text"
                      value={quickSupCuit}
                      onChange={(e) => setQuickSupCuit(e.target.value)}
                      placeholder="30-..."
                      className="min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono text-[#171412]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E655F]">Teléfono</span>
                    <input
                      type="text"
                      value={quickSupPhone}
                      onChange={(e) => setQuickSupPhone(e.target.value)}
                      placeholder="Ej. 223..."
                      className="min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                    />
                  </label>
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-[11px] font-medium text-[#6E655F]">
                      Plazo habitual
                    </span>
                    <select
                      value={quickSupTerm}
                      onChange={(e) => setQuickSupTerm(e.target.value as PaymentTermType)}
                      className="min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                    >
                      {PAYMENT_TERM_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="sm:col-span-2 flex justify-end">
                    <button
                      type="button"
                      disabled={creatingQuickSup || !quickSupName.trim()}
                      onClick={() => void handleQuickCreateSupplierSubmit()}
                      className="min-h-[38px] px-4 rounded-lg bg-[#171412] text-white text-xs font-semibold hover:bg-[#2F2A27] disabled:opacity-45"
                    >
                      {creatingQuickSup ? "Creando..." : "Crear y seleccionar"}
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className="text-xs font-medium text-[#6E655F]">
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
                    className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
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
                  <span className="text-xs font-medium text-[#6E655F]">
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
                    className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono text-[#171412]"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Tipo de boleta / comp.
                  </span>
                  <select
                    value={receiptType}
                    onChange={(e) =>
                      setReceiptType(e.target.value as PurchaseReceiptType)
                    }
                    className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
                  >
                    {PURCHASE_RECEIPT_TYPES.map((rt) => (
                      <option key={rt} value={rt}>
                        {rt}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">
                    N° de boleta / comprobante
                  </span>
                  <input
                    type="text"
                    maxLength={60}
                    value={receiptNumber}
                    onChange={(e) => setReceiptNumber(e.target.value)}
                    placeholder="Ej. 0004-00018245"
                    className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono text-[#171412]"
                  />
                </label>

                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Modalidad / plazo de pago
                  </span>
                  <select
                    value={paymentTerm}
                    onChange={(e) =>
                      handleTermSelect(e.target.value as PaymentTermType)
                    }
                    className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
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
                    <span className="text-xs font-medium text-[#6E655F]">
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
                      className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono text-[#171412]"
                    />
                  </label>
                ) : (
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Vencimiento principal
                    </span>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono text-[#171412]"
                    />
                  </label>
                )}
              </div>

              {/* Payment Status & Multiple Payment Dates (Fecha/s Pago/s) */}
              {paymentTerm === "immediate" ? (
                <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-[#171412] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={paidImmediately}
                      onChange={(e) => setPaidImmediately(e.target.checked)}
                      className="h-4 w-4 accent-[#7A1C2E]"
                    />
                    <span>Boleta pagada totalmente en el momento (Contado)</span>
                  </label>
                  {!paidImmediately && (
                    <label className="inline-flex items-center gap-2 text-xs">
                      <span className="text-[#6E655F]">Anticipo entregado ($):</span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={advancePaidStr}
                        onChange={(e) => setAdvancePaidStr(e.target.value)}
                        placeholder="0"
                        className="w-32 min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white font-mono text-right text-xs font-semibold"
                      />
                    </label>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CalendarClock className="w-4 h-4 text-[#7A1C2E]" />
                      <span className="text-xs font-semibold text-[#171412]">
                        Fecha/s de Pago programadas ({paymentSchedule.length})
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => generateInstallments(1)}
                        className="px-2.5 py-1 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-medium hover:bg-[#F2EEE8]"
                      >
                        1 cuota
                      </button>
                      <button
                        type="button"
                        onClick={() => generateInstallments(2)}
                        className="px-2.5 py-1 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-medium hover:bg-[#F2EEE8]"
                      >
                        2 cuotas
                      </button>
                      <button
                        type="button"
                        onClick={() => generateInstallments(3)}
                        className="px-2.5 py-1 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-medium hover:bg-[#F2EEE8]"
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
                        className="px-2.5 py-1 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Agregar fecha</span>
                      </button>
                    </div>
                  </div>

                  {paymentSchedule.length > 0 && (
                    <div className="flex flex-col gap-2">
                      {paymentSchedule.map((row, idx) => (
                        <div
                          key={row.id}
                          className="grid grid-cols-1 sm:grid-cols-[145px_120px_1fr_auto_28px] gap-2 items-center bg-white border border-[#E6DFD5] rounded-xl p-2"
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
                            className="min-h-[34px] px-2 rounded-lg border border-[#E6DFD5] text-xs font-mono"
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
                            className="min-h-[34px] px-2 rounded-lg border border-[#E6DFD5] text-right text-xs font-mono font-semibold"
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
                            className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] text-xs"
                          />
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 cursor-pointer">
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
                            className="h-7 w-7 rounded-lg text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center justify-center"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E6DFD5]/70">
                    <span className="text-[11px] text-[#6E655F]">
                      Si entregaste una seña o pago parcial inicial en esta boleta:
                    </span>
                    <label className="inline-flex items-center gap-2 text-xs">
                      <span className="text-[#6E655F]">Anticipo abonado ($):</span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={advancePaidStr}
                        onChange={(e) => setAdvancePaidStr(e.target.value)}
                        placeholder="0"
                        className="w-32 min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white font-mono text-right text-xs font-semibold"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* Products & Quantities (Unit / Box + Net / Tax-Included Price) */}
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#171412]">
                    2. Productos, cantidades (unidad o caja) y precios
                  </h2>
                  <p className="text-xs text-[#6E655F]">
                    Buscá o escaneá artículos del inventario. Elegí por línea si cargás por unidad o por caja, y si el precio ya incluye impuestos o es neto.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCameraScanner(true)}
                    className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
                  >
                    <ScanBarcode className="w-4 h-4 text-[#7A1C2E]" />
                    <span>Escanear cámara</span>
                  </button>
                  <button
                    type="button"
                    onClick={onGoToManualArticle}
                    className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-medium text-[#7A1C2E] inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Nuevo artículo</span>
                  </button>
                </div>
              </div>

              {/* Search Bar + Quick Suggestion Strip */}
              <div className="relative">
                <Search className="w-4 h-4 text-[#6E655F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={productSearchRef}
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && productSearch.trim()) {
                      e.preventDefault();
                      const norm = normalizeBarcode(productSearch.trim());
                      const exactBarcode = wines.find(
                        (w) => normalizeBarcode(w.codigoBarra || "") === norm
                      );
                      if (exactBarcode) {
                        addWineToLines(exactBarcode);
                        setProductSearch("");
                      } else if (wineResults.length === 1) {
                        addWineToLines(wineResults[0]);
                        setProductSearch("");
                      }
                    }
                  }}
                  placeholder="Escaneá código de barra o escribí nombre / bodega para sumar a la compra..."
                  className="w-full min-h-[42px] pl-10 pr-4 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                />
              </div>

              {selectedSupplierObj && supplierMatchedWineIds.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#6E655F]">
                    {supplierMatchedWineIds.size} artículo(s) vinculado(s) a{" "}
                    <strong className="text-[#171412]">{selectedSupplierObj.name}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setOnlySupplierCatalog((v) => !v)}
                    className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-semibold transition-colors ${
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
                        className={`px-2.5 py-1.5 rounded-xl border text-left text-xs transition-colors inline-flex items-center gap-2 ${
                          fromSupplier
                            ? "border-[#7A1C2E]/40 bg-[#7A1C2E]/5 hover:border-[#7A1C2E] hover:bg-white"
                            : "border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#7A1C2E] hover:bg-white"
                        }`}
                      >
                        <Plus className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                        <span className="font-medium text-[#171412] truncate max-w-[200px]">
                          {w.nombre}
                        </span>
                        {fromSupplier && (
                          <span className="text-[10px] font-semibold text-[#7A1C2E]">
                            · Del proveedor
                          </span>
                        )}
                        <span className="font-mono text-[10px] text-[#6E655F]">
                          (Stock: {w.cantidad})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Purchase Lines */}
              {lines.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#E6DFD5] bg-[#FAF8F5] p-6 text-center text-xs text-[#6E655F]">
                  Todavía no agregaste productos a esta compra. Seleccioná arriba o escaneá un código de barras.
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {lines.map((line, idx) => {
                    const computed = totals.items[idx];
                    return (
                      <div
                        key={line.lineId}
                        className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#171412] truncate">
                              {line.nombre}
                            </p>
                            <p className="text-[11px] font-mono text-[#6E655F]">
                              {line.codigoBarra ? `Cód: ${line.codigoBarra} · ` : ""}
                              Total ingreso:{" "}
                              <strong className="text-[#171412]">
                                {computed?.totalUnits ?? 0} unid.
                              </strong>{" "}
                              · Costo neto unitario:{" "}
                              <strong className="text-[#7A1C2E]">
                                {formatARS(computed?.netUnitCost ?? 0)}
                              </strong>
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
                            className="h-8 w-8 rounded-lg border border-[#FECACA] bg-white text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center justify-center shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
                          {/* Entry Mode */}
                          <div className="flex flex-col gap-1">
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
                          <label className="flex flex-col gap-1">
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
                              className="min-h-[34px] px-2 rounded-lg border border-[#E6DFD5] bg-white font-mono text-right text-xs font-semibold"
                            />
                          </label>

                          {/* Units per box */}
                          {line.entryMode === "box" ? (
                            <label className="flex flex-col gap-1">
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
                                className="min-h-[34px] px-2 rounded-lg border border-[#E6DFD5] bg-white font-mono text-right text-xs font-semibold"
                              />
                            </label>
                          ) : (
                            <div className="flex flex-col gap-1">
                              <span className="text-[10px] font-medium text-[#6E655F]">
                                Equivalencia
                              </span>
                              <div className="min-h-[34px] px-2 rounded-lg bg-white/70 border border-[#E6DFD5]/60 flex items-center text-[11px] font-mono text-[#6E655F]">
                                {line.boxCount} unid.
                              </div>
                            </div>
                          )}

                          {/* Price Input Mode */}
                          <div className="flex flex-col gap-1">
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
                          <div className="flex flex-col gap-1">
                            <span className="text-[10px] font-medium text-[#6E655F]">
                              Impuestos en precio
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
                          <label className="flex flex-col gap-1">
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
                              className="min-h-[34px] px-2 rounded-lg border border-[#E6DFD5] bg-white font-mono text-right text-xs font-bold text-[#171412]"
                            />
                          </label>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono pt-1 border-t border-[#E6DFD5]/60">
                          <span className="text-[#6E655F]">
                            Neto línea:{" "}
                            <strong className="text-[#171412]">
                              {formatARS(computed?.netLineTotal ?? 0)}
                            </strong>
                          </span>
                          <span className="text-[#7A1C2E]">
                            Total línea c/ % imp.:{" "}
                            <strong>{formatARS(computed?.lineTotal ?? 0)}</strong>
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Multi-Tax Panel */}
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
              <div>
                <h2 className="text-sm font-semibold text-[#171412]">
                  3. Panel de impuestos, percepciones y tasas
                </h2>
                <p className="text-xs text-[#6E655F]">
                  Activá todos los impuestos que figuren en la boleta (IVA 21%, 10,5%, Percepción IVA, IIBB, Impuestos Internos, etc.). El sistema calcula automáticamente el total final.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {taxes.map((tax) => {
                  const computedTax = totals.taxes.find((t) => t.id === tax.id);
                  return (
                    <div
                      key={tax.id}
                      className={`rounded-xl border p-3 flex flex-col gap-2 transition-colors ${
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
                            className="h-4 w-4 accent-[#7A1C2E] shrink-0"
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
                            className="text-[#B91C1C] hover:opacity-75"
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
                              className="w-20 min-h-[30px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-right font-mono text-xs font-semibold"
                            />
                            <span className="text-xs font-mono text-[#6E655F]">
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
              <div className="rounded-xl border border-dashed border-[#E6DFD5] bg-[#FAF8F5] p-3 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={customTaxLabel}
                  onChange={(e) => setCustomTaxLabel(e.target.value)}
                  placeholder="Agregar otro impuesto / percepción (ej. Perc. SIRCREB)..."
                  className="flex-1 min-w-[200px] min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs"
                />
                <select
                  value={customTaxKind}
                  onChange={(e) =>
                    setCustomTaxKind(e.target.value as "percent" | "fixed")
                  }
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs"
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
                  className="w-28 min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-right font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={handleAddCustomTax}
                  disabled={!customTaxLabel.trim()}
                  className="min-h-[36px] px-3 rounded-lg bg-[#171412] text-white text-xs font-semibold disabled:opacity-40"
                >
                  + Agregar
                </button>
              </div>
            </div>
          </div>

          {/* Right Summary & Confirm Card */}
          <aside className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4 xl:sticky xl:top-20">
            <h2 className="text-sm font-semibold text-[#171412] border-b border-[#F2EEE8] pb-2.5">
              Resumen de la boleta
            </h2>

            <div className="flex flex-col gap-2 text-xs">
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

              <div className="flex items-center justify-between pt-2 border-t border-[#F2EEE8] text-[#6E655F]">
                <span>Total impuestos</span>
                <span className="font-mono tabular-nums font-semibold text-[#171412]">
                  {formatARS(totals.taxTotal)}
                </span>
              </div>

              <div className="flex items-baseline justify-between pt-2 border-t border-[#E6DFD5]">
                <span className="text-sm font-bold text-[#171412]">
                  TOTAL BOLETA
                </span>
                <span className="text-2xl font-mono font-bold tabular-nums text-[#7A1C2E]">
                  {formatARS(totals.total)}
                </span>
              </div>
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 cursor-pointer">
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
              <span className="text-xs font-medium text-[#6E655F]">
                Observaciones de compra
              </span>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ej. Remito adjunto, bonificación por volumen..."
                className="p-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] resize-y"
              />
            </label>

            <button
              type="submit"
              disabled={saving || lines.length === 0 || !supplierId}
              className="min-h-[46px] px-5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-45 transition-colors"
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

      {/* SUB-TAB 2: CONTROL DE COMPRAS */}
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

      {showCameraScanner && (
        <BarcodeCameraModal
          onDetected={(code) => handleBarcodeMatch(code)}
          onClose={() => setShowCameraScanner(false)}
        />
      )}
    </div>
  );
}
