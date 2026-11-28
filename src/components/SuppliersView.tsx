import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BellRing,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  CreditCard,
  ListChecks,
  Pencil,
  Phone,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Wallet,
  Wine,
  X,
} from "lucide-react";
import {
  DEFAULT_ERP_ALERT_CONFIG,
  formatPaymentTermLabel,
  getEffectiveCheckStatus,
  getTodayIsoDate,
  isEffectiveSupplierPayment,
  PAYMENT_TERM_OPTIONS,
  resolveTermDays,
  SUPPLIER_PAYMENT_METHODS,
  type CheckStatus,
  type ErpAlertConfig,
  type PaymentTermType,
  type PurchaseRecord,
  type Supplier,
  type SupplierPayment,
  type SupplierPaymentMethod,
  type SuppliersSubTab,
} from "../types/erp";
import type { WineItem } from "../types/wine";
import { formatARS, matchesWineSearch } from "../lib/storage";
import {
  diffDaysFromToday,
  evaluateSupplierAlerts,
  getPurchaseEffectiveDueDate,
} from "../lib/erpAlerts";
import ErpAlertSettingsPanel from "./ErpAlertSettingsPanel";

interface SuppliersViewProps {
  activeSubTab: SuppliersSubTab;
  onChangeSubTab: (sub: SuppliersSubTab) => void;
  suppliers: Supplier[];
  wines?: WineItem[];
  purchases: PurchaseRecord[];
  supplierPayments: SupplierPayment[];
  preselectedPaymentTarget?: { supplierId: string; purchaseId?: string } | null;
  onClearPreselectedPaymentTarget?: () => void;
  onSaveSupplier: (
    supplier: Omit<Supplier, "createdAt" | "updatedAt"> & {
      createdAt?: string;
      updatedAt?: string;
    }
  ) => Promise<Supplier>;
  onDeleteSupplier: (supplierId: string) => Promise<void>;
  onCreateSupplierPayment: (
    payment: Omit<SupplierPayment, "createdAt" | "updatedAt">,
    linkedPurchase?: PurchaseRecord | null
  ) => Promise<SupplierPayment>;
  onUpdateSupplierPaymentCheck?: (
    payment: SupplierPayment,
    nextStatus: CheckStatus,
    linkedPurchase?: PurchaseRecord | null,
    rejectionReason?: string
  ) => Promise<void>;
  onDeleteSupplierPayment: (
    payment: SupplierPayment,
    linkedPurchase?: PurchaseRecord | null
  ) => Promise<void>;
  onOpenPurchaseControlForSupplier: (supplierId: string) => void;
  onOpenNewPurchaseForSupplier: (supplierId: string) => void;
  alertConfig?: ErpAlertConfig;
  onSaveAlertConfig?: (next: ErpAlertConfig) => Promise<void>;
}

export default function SuppliersView({
  activeSubTab,
  onChangeSubTab,
  suppliers,
  wines = [],
  purchases,
  supplierPayments,
  preselectedPaymentTarget = null,
  onClearPreselectedPaymentTarget,
  onSaveSupplier,
  onDeleteSupplier,
  onCreateSupplierPayment,
  onUpdateSupplierPaymentCheck,
  onDeleteSupplierPayment,
  onOpenPurchaseControlForSupplier,
  onOpenNewPurchaseForSupplier,
  alertConfig = DEFAULT_ERP_ALERT_CONFIG,
  onSaveAlertConfig,
}: SuppliersViewProps) {
  // Add / Edit Supplier state
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [cuit, setCuit] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [category, setCategory] = useState("Bodega / Distribuidora");
  const [defaultTerm, setDefaultTerm] = useState<PaymentTermType>("30d");
  const [customTermDaysStr, setCustomTermDaysStr] = useState("45");
  const [notes, setNotes] = useState("");
  const [wineries, setWineries] = useState<string[]>([]);
  const [wineryDraft, setWineryDraft] = useState("");
  const [suppliedWineIds, setSuppliedWineIds] = useState<string[]>([]);
  const [winePickQuery, setWinePickQuery] = useState("");
  const [suppliedProductsNote, setSuppliedProductsNote] = useState("");
  const [savingSupplier, setSavingSupplier] = useState(false);

  // Directory filters
  const [listSearch, setListSearch] = useState("");
  const [confirmDeleteSupplierId, setConfirmDeleteSupplierId] = useState<string | null>(
    null
  );

  // Debts filter
  const [debtTermFilter, setDebtTermFilter] = useState<"all" | PaymentTermType>("all");
  const [debtSupplierFilter, setDebtSupplierFilter] = useState<string>("all");
  const [onlyAlertDebtsFilter, setOnlyAlertDebtsFilter] = useState(false);

  // Payments view quick alert filters
  const [paymentsDebtFilter, setPaymentsDebtFilter] = useState<
    "all" | "urgent" | "due_soon" | "overdue"
  >("all");
  const [paymentsHistoryFilter, setPaymentsHistoryFilter] = useState<
    "all" | "urgent_checks" | "pending_checks"
  >("all");

  // Visual alerts config panel toggle
  const [showAlertConfig, setShowAlertConfig] = useState(false);

  // Payment Registration state
  const [paySupplierId, setPaySupplierId] = useState<string>("");
  const [payPurchaseId, setPayPurchaseId] = useState<string>("");
  const [payMode, setPayMode] = useState<"full" | "partial">("partial");
  const [payAmountStr, setPayAmountStr] = useState("");
  const [payDate, setPayDate] = useState(() => getTodayIsoDate());
  const [payMethod, setPayMethod] = useState<SupplierPaymentMethod>("Transferencia");
  const [payCheckNumber, setPayCheckNumber] = useState("");
  const [payCheckBank, setPayCheckBank] = useState("");
  const [payCheckDueDate, setPayCheckDueDate] = useState(() => getTodayIsoDate());
  const [payReference, setPayReference] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [savingPayment, setSavingPayment] = useState(false);
  const [confirmDeletePaymentId, setConfirmDeletePaymentId] = useState<string | null>(
    null
  );
  const [rejectingCheckId, setRejectingCheckId] = useState<string | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState("");
  const [updatingCheckId, setUpdatingCheckId] = useState<string | null>(null);

  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  const supplierAlerts = useMemo(
    () =>
      evaluateSupplierAlerts(
        suppliers,
        purchases,
        supplierPayments,
        alertConfig
      ),
    [alertConfig, purchases, supplierPayments, suppliers]
  );

  // Per-supplier aggregated stats (synced with purchases + payments)
  const supplierStatsMap = useMemo(() => {
    const map = new Map<
      string,
      {
        totalPurchased: number;
        totalPaidOnInvoices: number;
        totalUnlinkedPayments: number;
        pendingDebt: number;
        pendingInvoicesCount: number;
        overdueCount: number;
        purchaseCount: number;
      }
    >();

    for (const s of suppliers) {
      map.set(s.id, {
        totalPurchased: 0,
        totalPaidOnInvoices: 0,
        totalUnlinkedPayments: 0,
        pendingDebt: 0,
        pendingInvoicesCount: 0,
        overdueCount: 0,
        purchaseCount: 0,
      });
    }

    for (const p of purchases) {
      const cur = map.get(p.supplierId) ?? {
        totalPurchased: 0,
        totalPaidOnInvoices: 0,
        totalUnlinkedPayments: 0,
        pendingDebt: 0,
        pendingInvoicesCount: 0,
        overdueCount: 0,
        purchaseCount: 0,
      };
      const balance = Math.max(0, Math.round((p.total - p.paidAmount) * 100) / 100);
      cur.totalPurchased += p.total;
      cur.totalPaidOnInvoices += p.paidAmount;
      cur.purchaseCount += 1;
      if (balance > 0.01) {
        cur.pendingDebt += balance;
        cur.pendingInvoicesCount += 1;
        const deltaDays = diffDaysFromToday(p.dueDate);
        if (deltaDays !== null && deltaDays < 0) {
          cur.overdueCount += 1;
        }
      }
      map.set(p.supplierId, cur);
    }

    for (const pay of supplierPayments) {
      if (pay.purchaseId) continue;
      if (!isEffectiveSupplierPayment(pay)) continue;
      const cur = map.get(pay.supplierId);
      if (cur) {
        cur.totalUnlinkedPayments += pay.amount;
        cur.pendingDebt = Math.max(0, Math.round((cur.pendingDebt - pay.amount) * 100) / 100);
      }
    }

    return map;
  }, [purchases, supplierPayments, suppliers]);

  const supplierChecksPortfolio = useMemo(() => {
    const today = getTodayIsoDate();
    return supplierPayments
      .filter((p) => p.method === "Cheque")
      .map((p) => ({
        payment: p,
        effectiveStatus: getEffectiveCheckStatus(
          {
            method: p.method,
            checkDueDate: p.checkDueDate,
            checkStatus: p.checkStatus,
          },
          today
        ),
        linkedPurchase: p.purchaseId
          ? purchases.find((pur) => pur.id === p.purchaseId) ?? null
          : null,
      }))
      .sort((a, b) =>
        (a.payment.checkDueDate || a.payment.paymentDate).localeCompare(
          b.payment.checkDueDate || b.payment.paymentDate
        )
      );
  }, [purchases, supplierPayments]);

  const pendingChecksTotal = useMemo(() => {
    return supplierChecksPortfolio
      .filter((c) => c.effectiveStatus === "pending")
      .reduce((acc, c) => acc + c.payment.amount, 0);
  }, [supplierChecksPortfolio]);

  const resetSupplierForm = () => {
    setEditingSupplierId(null);
    setName("");
    setCuit("");
    setPhone("");
    setEmail("");
    setAddress("");
    setCategory("Bodega / Distribuidora");
    setDefaultTerm("30d");
    setCustomTermDaysStr("45");
    setNotes("");
    setWineries([]);
    setWineryDraft("");
    setSuppliedWineIds([]);
    setWinePickQuery("");
    setSuppliedProductsNote("");
  };

  const handleStartEditSupplier = (s: Supplier) => {
    setEditingSupplierId(s.id);
    setName(s.name);
    setCuit(s.cuit);
    setPhone(s.phone);
    setEmail(s.email);
    setAddress(s.address);
    setCategory(s.category || "Bodega / Distribuidora");
    setDefaultTerm(s.defaultTerm);
    setCustomTermDaysStr(String(s.defaultTermDays || 30));
    setNotes(s.notes);
    setWineries(Array.isArray(s.wineries) ? [...s.wineries] : []);
    setWineryDraft("");
    setSuppliedWineIds(Array.isArray(s.suppliedWineIds) ? [...s.suppliedWineIds] : []);
    setWinePickQuery("");
    setSuppliedProductsNote(s.suppliedProductsNote || "");
    onChangeSubTab("add");
  };

  const handleAddWinery = (raw: string) => {
    const clean = raw.trim().slice(0, 120);
    if (!clean) return;
    setWineries((prev) => {
      if (prev.some((w) => w.toLowerCase() === clean.toLowerCase())) return prev;
      if (prev.length >= 80) return prev;
      return [...prev, clean];
    });
    setWineryDraft("");
  };

  const toggleSuppliedWineId = (wineId: string) => {
    setSuppliedWineIds((prev) =>
      prev.includes(wineId)
        ? prev.filter((id) => id !== wineId)
        : prev.length >= 150
          ? prev
          : [...prev, wineId]
    );
  };

  const inventoryWineries = useMemo(() => {
    return Array.from(
      new Set(wines.map((w) => w.bodega.trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, "es"));
  }, [wines]);

  const winePickResults = useMemo(() => {
    const q = winePickQuery.trim();
    const list = q ? wines.filter((w) => matchesWineSearch(w, q)) : wines;
    return list.slice(0, 40);
  }, [winePickQuery, wines]);

  const winesById = useMemo(() => new Map(wines.map((w) => [w.id, w])), [wines]);

  const handleSubmitSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setNotice({ type: "err", text: "Ingresá el nombre o razón social del proveedor." });
      return;
    }

    setSavingSupplier(true);
    setNotice(null);
    const termDays = resolveTermDays(
      defaultTerm,
      Number(customTermDaysStr) || 0
    );
    const existing = editingSupplierId
      ? suppliers.find((s) => s.id === editingSupplierId)
      : undefined;

    try {
      const saved = await onSaveSupplier({
        id: editingSupplierId || `sup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        cuit: cuit.trim(),
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
        category: category.trim(),
        defaultTerm,
        defaultTermDays: termDays,
        notes: notes.trim(),
        wineries,
        suppliedWineIds,
        suppliedProductsNote: suppliedProductsNote.trim(),
        ...(existing ? { createdAt: existing.createdAt } : {}),
      });
      setNotice({
        type: "ok",
        text: editingSupplierId
          ? `Proveedor «${saved.name}» actualizado.`
          : `Proveedor «${saved.name}» registrado y listo para Compras.`,
      });
      resetSupplierForm();
      onChangeSubTab("list");
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "No se pudo guardar el proveedor.",
      });
    } finally {
      setSavingSupplier(false);
    }
  };

  const filteredSuppliers = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter((s) => {
      const wineriesHit = (s.wineries ?? []).some((w) =>
        w.toLowerCase().includes(q)
      );
      const productsNoteHit = (s.suppliedProductsNote ?? "")
        .toLowerCase()
        .includes(q);
      const linkedWinesHit = wines.some(
        (w) =>
          (w.supplierIds?.includes(s.id) || s.suppliedWineIds?.includes(w.id)) &&
          (w.nombre.toLowerCase().includes(q) || w.bodega.toLowerCase().includes(q))
      );
      return (
        s.name.toLowerCase().includes(q) ||
        s.cuit.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        wineriesHit ||
        productsNoteHit ||
        linkedWinesHit
      );
    });
  }, [listSearch, suppliers, wines]);

  // Pending invoices (debts)
  const pendingPurchases = useMemo(() => {
    return purchases
      .filter((p) => p.total - p.paidAmount > 0.01)
      .filter((p) =>
        debtTermFilter === "all" ? true : p.paymentTerm === debtTermFilter
      )
      .filter((p) =>
        debtSupplierFilter === "all" ? true : p.supplierId === debtSupplierFilter
      )
      .filter((p) =>
        onlyAlertDebtsFilter
          ? Boolean(supplierAlerts.purchaseAlertMap.get(p.id)?.isAlert)
          : true
      )
      .sort((a, b) => (a.dueDate || a.purchaseDate).localeCompare(b.dueDate || b.purchaseDate));
  }, [
    debtSupplierFilter,
    debtTermFilter,
    onlyAlertDebtsFilter,
    purchases,
    supplierAlerts.purchaseAlertMap,
  ]);

  const debtKpis = useMemo(() => {
    let totalPending = 0;
    let overdueAmount = 0;
    let dueSoonAmount = 0;
    let overdueCount = 0;
    const windowDays = Math.max(1, alertConfig.suppliersDebtsDays || 7);

    for (const p of purchases) {
      const bal = Math.max(0, p.total - p.paidAmount);
      if (bal <= 0.01) continue;
      totalPending += bal;
      const d = diffDaysFromToday(p.dueDate);
      if (d !== null && d < 0) {
        overdueAmount += bal;
        overdueCount += 1;
      } else if (d !== null && d <= windowDays) {
        dueSoonAmount += bal;
      }
    }
    return {
      totalPending: Math.round(totalPending * 100) / 100,
      overdueAmount: Math.round(overdueAmount * 100) / 100,
      dueSoonAmount: Math.round(dueSoonAmount * 100) / 100,
      overdueCount,
    };
  }, [alertConfig.suppliersDebtsDays, purchases]);

  // Available pending invoices for chosen supplier in Payment tab
  const supplierPendingInvoices = useMemo(() => {
    if (!paySupplierId) return [];
    return purchases.filter(
      (p) => p.supplierId === paySupplierId && p.total - p.paidAmount > 0.01
    );
  }, [paySupplierId, purchases]);

  const selectedPayInvoice = useMemo(
    () => supplierPendingInvoices.find((p) => p.id === payPurchaseId) ?? null,
    [payPurchaseId, supplierPendingInvoices]
  );

  const paymentViewPendingDebts = useMemo(() => {
    return purchases
      .map((p) => {
        const balance = Math.max(0, Math.round((p.total - p.paidAmount) * 100) / 100);
        const effectiveDueDate = getPurchaseEffectiveDueDate(p);
        const alert = supplierAlerts.purchaseAlertMap.get(p.id) ?? {
          status: "none" as const,
          daysDiff: null,
          isAlert: false,
          label: "",
        };
        return { purchase: p, balance, effectiveDueDate, alert };
      })
      .filter((entry) => entry.balance > 0.01)
      .sort((a, b) => {
        const aDiff = a.alert.daysDiff ?? 9999;
        const bDiff = b.alert.daysDiff ?? 9999;
        if (aDiff !== bDiff) return aDiff - bDiff;
        return (a.effectiveDueDate || a.purchase.purchaseDate).localeCompare(
          b.effectiveDueDate || b.purchase.purchaseDate
        );
      });
  }, [purchases, supplierAlerts.purchaseAlertMap]);

  const paymentViewCounts = useMemo(() => {
    let urgent = 0;
    let dueSoon = 0;
    let overdue = 0;
    for (const item of paymentViewPendingDebts) {
      if (!item.alert.isAlert) continue;
      urgent += 1;
      if (item.alert.status === "overdue") overdue += 1;
      else dueSoon += 1;
    }
    return {
      all: paymentViewPendingDebts.length,
      urgent,
      dueSoon,
      overdue,
    };
  }, [paymentViewPendingDebts]);

  const filteredPaymentViewDebts = useMemo(() => {
    return paymentViewPendingDebts.filter(({ alert }) => {
      if (paymentsDebtFilter === "urgent") return alert.isAlert;
      if (paymentsDebtFilter === "due_soon") {
        return alert.isAlert && (alert.status === "today" || alert.status === "soon");
      }
      if (paymentsDebtFilter === "overdue") {
        return alert.isAlert && alert.status === "overdue";
      }
      return true;
    });
  }, [paymentViewPendingDebts, paymentsDebtFilter]);

  const filteredSupplierPaymentsHistory = useMemo(() => {
    const today = getTodayIsoDate();
    return supplierPayments.filter((pay) => {
      if (paymentsHistoryFilter === "all") return true;
      if (pay.method !== "Cheque") return false;
      const eff = getEffectiveCheckStatus(
        {
          method: pay.method,
          checkDueDate: pay.checkDueDate,
          checkStatus: pay.checkStatus,
        },
        today
      );
      if (paymentsHistoryFilter === "pending_checks") return eff === "pending";
      if (paymentsHistoryFilter === "urgent_checks") {
        return (
          eff === "pending" &&
          Boolean(supplierAlerts.paymentCheckAlertMap.get(pay.id)?.isAlert)
        );
      }
      return true;
    });
  }, [
    paymentsHistoryFilter,
    supplierAlerts.paymentCheckAlertMap,
    supplierPayments,
  ]);

  const openPaymentFor = (supplierId: string, purchase?: PurchaseRecord) => {
    setPaySupplierId(supplierId);
    if (purchase) {
      const rem = Math.max(0, Math.round((purchase.total - purchase.paidAmount) * 100) / 100);
      setPayPurchaseId(purchase.id);
      setPayMode("full");
      setPayAmountStr(rem > 0 ? String(rem) : "");
    } else {
      setPayPurchaseId("");
      const st = supplierStatsMap.get(supplierId);
      setPayMode("partial");
      setPayAmountStr(st && st.pendingDebt > 0 ? String(st.pendingDebt) : "");
    }
    onChangeSubTab("payments");
  };

  useEffect(() => {
    if (!preselectedPaymentTarget?.supplierId) return;
    const targetPur = preselectedPaymentTarget.purchaseId
      ? purchases.find((p) => p.id === preselectedPaymentTarget.purchaseId)
      : undefined;
    openPaymentFor(preselectedPaymentTarget.supplierId, targetPur);
    onClearPreselectedPaymentTarget?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselectedPaymentTarget]);

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const supplier = suppliers.find((s) => s.id === paySupplierId);
    if (!supplier) {
      setNotice({ type: "err", text: "Seleccioná un proveedor para registrar el pago." });
      return;
    }

    const parsedAmount = Math.round((Number(payAmountStr) || 0) * 100) / 100;
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setNotice({ type: "err", text: "Ingresá un monto de pago mayor a $0." });
      return;
    }

    const invoiceBalance = selectedPayInvoice
      ? Math.max(0, selectedPayInvoice.total - selectedPayInvoice.paidAmount)
      : null;
    if (invoiceBalance !== null && parsedAmount > invoiceBalance + 0.05) {
      setNotice({
        type: "err",
        text: `El monto supera el saldo pendiente de esa boleta (${formatARS(invoiceBalance)}).`,
      });
      return;
    }

    const isFull =
      payMode === "full" ||
      (invoiceBalance !== null && parsedAmount >= invoiceBalance - 0.05);

    setSavingPayment(true);
    setNotice(null);
    try {
      const purchaseLabel = selectedPayInvoice
        ? `${selectedPayInvoice.receiptType}${selectedPayInvoice.receiptNumber ? ` ${selectedPayInvoice.receiptNumber}` : ""}`
        : "Pago a cuenta";
      const todayIso = getTodayIsoDate();
      const effectiveDueDate =
        payMethod === "Cheque" ? payCheckDueDate || payDate || todayIso : "";
      const initialCheckStatus: CheckStatus | undefined =
        payMethod === "Cheque"
          ? effectiveDueDate <= todayIso
            ? "cleared"
            : "pending"
          : undefined;
      await onCreateSupplierPayment(
        {
          id: `spay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          supplierId: supplier.id,
          supplierName: supplier.name,
          purchaseId: selectedPayInvoice?.id || "",
          purchaseLabel,
          paymentDate: payDate || todayIso,
          amount: parsedAmount,
          method: payMethod,
          isFullPayment: isFull,
          reference: payReference.trim(),
          notes: payNotes.trim(),
          ...(payMethod === "Cheque"
            ? {
                checkNumber: payCheckNumber.trim(),
                checkBank: payCheckBank.trim(),
                checkDueDate: effectiveDueDate,
                checkStatus: initialCheckStatus,
              }
            : {}),
        },
        selectedPayInvoice
      );
      setNotice({
        type: "ok",
        text:
          payMethod === "Cheque" && initialCheckStatus === "pending"
            ? `Cheque diferido de ${formatARS(parsedAmount)} a «${supplier.name}» registrado (vence ${effectiveDueDate}; acreditará al vencimiento).`
            : `${isFull ? "Pago total" : "Pago parcial"} de ${formatARS(parsedAmount)} a «${supplier.name}» registrado.`,
      });
      setPayAmountStr("");
      setPayReference("");
      setPayNotes("");
      setPayCheckNumber("");
      setPayCheckBank("");
      setPayCheckDueDate(todayIso);
      setPayPurchaseId("");
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "No se pudo registrar el pago.",
      });
    } finally {
      setSavingPayment(false);
    }
  };

  const handleCheckStatusAction = async (
    payment: SupplierPayment,
    nextStatus: CheckStatus,
    linkedPurchase: PurchaseRecord | null,
    reason = ""
  ) => {
    if (!onUpdateSupplierPaymentCheck) return;
    setUpdatingCheckId(payment.id);
    setNotice(null);
    try {
      await onUpdateSupplierPaymentCheck(payment, nextStatus, linkedPurchase, reason);
      setNotice({
        type: "ok",
        text:
          nextStatus === "cleared"
            ? `Cheque de ${formatARS(payment.amount)} (${payment.supplierName}) marcado como cobrado/acreditado.`
            : `Cheque de ${formatARS(payment.amount)} (${payment.supplierName}) rechazado. La deuda volvió a quedar pendiente.`,
      });
      setRejectingCheckId(null);
      setRejectReasonInput("");
    } catch (err) {
      setNotice({
        type: "err",
        text:
          err instanceof Error
            ? err.message
            : "No se pudo actualizar el estado del cheque.",
      });
    } finally {
      setUpdatingCheckId(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Section Header & Sub-Tabs */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold text-[#171412]">
              Proveedores y cuentas por pagar
            </h1>
            <p className="text-xs sm:text-sm text-[#6E655F] mt-0.5">
              Administrá proveedores, plazos de pago (contado, 7, 15, 30, 60, 90 días o personalizado) y pagos parciales o totales sincronizados con Compras.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {onSaveAlertConfig && (
              <button
                type="button"
                onClick={() => setShowAlertConfig((prev) => !prev)}
                className={`min-h-[38px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  showAlertConfig
                    ? "bg-[#171412] border-[#171412] text-white"
                    : supplierAlerts.totalAlertsCount > 0
                      ? "bg-[#FFFBEB] border-[#FDE68A] text-[#9A5B13] hover:bg-[#FEF3C7]"
                      : "bg-[#FAF8F5] border-[#E6DFD5] text-[#171412] hover:bg-[#F2EEE8]"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Alertas visuales</span>
                {supplierAlerts.totalAlertsCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-[#7A1C2E] text-white text-[10px] font-mono tabular-nums">
                    {supplierAlerts.totalAlertsCount}
                  </span>
                )}
              </button>
            )}
            <div className="text-right">
              <span className="text-[11px] uppercase tracking-wider text-[#6E655F] block">
                Deuda total a proveedores
              </span>
              <span className="text-xl font-mono tabular-nums font-bold text-[#7A1C2E]">
                {formatARS(debtKpis.totalPending)}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#F2EEE8]">
          {(
            [
              ["add", editingSupplierId ? "Editar proveedor" : "Agregar proveedor", Plus, 0],
              ["list", `Listado (${suppliers.length})`, ListChecks, 0],
              [
                "debts",
                `Deudas a proveedores (${pendingPurchases.length})`,
                CalendarClock,
                supplierAlerts.totalAlertsCount,
              ],
              [
                "payments",
                `Registro de pago (${supplierPayments.length})`,
                Wallet,
                supplierAlerts.totalAlertsCount,
              ],
            ] as const
          ).map(([id, label, Icon, alertBadge]) => {
            const active = activeSubTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onChangeSubTab(id)}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? "bg-[#7A1C2E] text-white"
                    : "bg-[#FAF8F5] text-[#6E655F] border border-[#E6DFD5] hover:text-[#171412]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
                {alertBadge > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                      active
                        ? "bg-white/20 text-white"
                        : "bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13]"
                    }`}
                  >
                    {alertBadge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {showAlertConfig && onSaveAlertConfig && (
          <ErpAlertSettingsPanel
            scope="suppliers"
            config={alertConfig}
            onSaveConfig={onSaveAlertConfig}
            onClose={() => setShowAlertConfig(false)}
          />
        )}
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
            notice.type === "ok"
              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#1E6B43]"
              : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-current opacity-75 hover:opacity-100 font-semibold"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* SUBTAB 1: Agregar / Editar Proveedor */}
      {activeSubTab === "add" && (
        <form
          onSubmit={(e) => void handleSubmitSupplier(e)}
          className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4 max-w-3xl"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#171412]">
              {editingSupplierId ? "Editar datos del proveedor" : "Nuevo proveedor"}
            </h2>
            {editingSupplierId && (
              <button
                type="button"
                onClick={resetSupplierForm}
                className="text-xs font-medium text-[#7A1C2E] hover:underline"
              >
                Cancelar edición
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-semibold text-[#171412]">
                Nombre o Razón Social *
              </span>
              <input
                type="text"
                required
                maxLength={150}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Distribuidora Cuyo Vinos S.A."
                className="min-h-[42px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">CUIT</span>
              <input
                type="text"
                maxLength={32}
                value={cuit}
                onChange={(e) => setCuit(e.target.value)}
                placeholder="30-12345678-9"
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono text-[#171412]"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">Teléfono / WhatsApp</span>
              <input
                type="text"
                maxLength={40}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+54 9 223..."
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">Email</span>
              <input
                type="email"
                maxLength={150}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ventas@proveedor.com"
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">Rubro / Categoría</span>
              <input
                type="text"
                maxLength={80}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Bodega, Distribuidora, Destilados..."
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
              />
            </label>

            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-medium text-[#6E655F]">Dirección</span>
              <input
                type="text"
                maxLength={200}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Domicilio comercial o depósito"
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
              />
            </label>

            <div className="sm:col-span-2 flex flex-col gap-2">
              <span className="text-xs font-semibold text-[#171412]">
                Plazo de pago habitual
              </span>
              <div className="flex flex-wrap gap-1.5">
                {PAYMENT_TERM_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDefaultTerm(opt.id)}
                    className={`min-h-[36px] px-3 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      defaultTerm === opt.id
                        ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                        : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] hover:bg-[#F2EEE8]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {defaultTerm === "custom" && (
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-xs text-[#6E655F]">Días de plazo:</span>
                  <input
                    type="number"
                    min={0}
                    max={3650}
                    value={customTermDaysStr}
                    onChange={(e) => setCustomTermDaysStr(e.target.value)}
                    className="w-24 min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-xs font-semibold text-[#171412]"
                  />
                  <span className="text-xs text-[#6E655F]">días desde la compra</span>
                </div>
              )}
            </div>

            <div className="sm:col-span-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                    <Wine className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Bodegas y productos que vende (opcional)</span>
                  </span>
                  <p className="text-[11px] text-[#6E655F] mt-0.5">
                    Podés dejarlo vacío o cargar las bodegas/líneas que distribuye y vincular productos del inventario.
                  </p>
                </div>
              </div>

              {/* Bodegas */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-[#6E655F]">
                  Bodegas o marcas que representa
                </span>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    maxLength={120}
                    value={wineryDraft}
                    onChange={(e) => setWineryDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddWinery(wineryDraft);
                      }
                    }}
                    placeholder="Ej. Catena Zapata, Luigi Bosca..."
                    className="flex-1 min-w-[200px] min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                  />
                  <button
                    type="button"
                    disabled={!wineryDraft.trim()}
                    onClick={() => handleAddWinery(wineryDraft)}
                    className="min-h-[38px] px-3.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8] disabled:opacity-45"
                  >
                    + Agregar bodega
                  </button>
                </div>

                {wineries.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-1">
                    {wineries.map((wName) => (
                      <span
                        key={wName}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#7A1C2E]/30 bg-white text-xs font-medium text-[#171412]"
                      >
                        <span>{wName}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setWineries((prev) => prev.filter((item) => item !== wName))
                          }
                          aria-label={`Quitar bodega ${wName}`}
                          className="text-[#6E655F] hover:text-[#B91C1C]"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {inventoryWineries.filter(
                  (iw) => !wineries.some((w) => w.toLowerCase() === iw.toLowerCase())
                ).length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] text-[#6E655F]">
                      Sugerencias del inventario:
                    </span>
                    {inventoryWineries
                      .filter(
                        (iw) =>
                          !wineries.some((w) => w.toLowerCase() === iw.toLowerCase())
                      )
                      .slice(0, 8)
                      .map((iw) => (
                        <button
                          key={iw}
                          type="button"
                          onClick={() => handleAddWinery(iw)}
                          className="min-h-[26px] px-2 rounded-md border border-[#E6DFD5] bg-white hover:border-[#7A1C2E] text-[11px] text-[#171412]"
                        >
                          + {iw}
                        </button>
                      ))}
                  </div>
                )}
              </div>

              {/* Productos del inventario */}
              {wines.length > 0 && (
                <div className="flex flex-col gap-1.5 pt-2 border-t border-[#E6DFD5]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[#6E655F]">
                      Productos del catálogo que provee ({suppliedWineIds.length} elegido/s)
                    </span>
                    <input
                      type="text"
                      value={winePickQuery}
                      onChange={(e) => setWinePickQuery(e.target.value)}
                      placeholder="Buscar artículo..."
                      className="min-h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412] w-full sm:w-56"
                    />
                  </div>
                  <div className="max-h-44 overflow-y-auto rounded-lg border border-[#E6DFD5] bg-white divide-y divide-[#F2EEE8]">
                    {winePickResults.map((w) => {
                      const checked = suppliedWineIds.includes(w.id);
                      return (
                        <label
                          key={w.id}
                          className={`flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer hover:bg-[#FAF8F5] ${
                            checked ? "bg-[#7A1C2E]/5" : ""
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSuppliedWineId(w.id)}
                              className="h-3.5 w-3.5 accent-[#7A1C2E] shrink-0"
                            />
                            <span className="font-medium text-[#171412] truncate">
                              {w.nombre}
                            </span>
                            {w.bodega && (
                              <span className="text-[11px] text-[#6E655F] truncate">
                                · {w.bodega}
                              </span>
                            )}
                          </span>
                          <span className="text-[11px] font-mono text-[#6E655F] shrink-0">
                            Stock {w.cantidad}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Detalle libre */}
              <label className="flex flex-col gap-1 pt-1">
                <span className="text-[11px] font-medium text-[#6E655F]">
                  Otros productos o líneas que trabaja (texto libre opcional)
                </span>
                <textarea
                  rows={2}
                  maxLength={600}
                  value={suppliedProductsNote}
                  onChange={(e) => setSuppliedProductsNote(e.target.value)}
                  placeholder="Ej. Espumantes importados, cervezas artesanales, línea reserva completa..."
                  className="p-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-medium text-[#6E655F]">
                Notas / CBU / Alias bancario
              </span>
              <textarea
                rows={2}
                maxLength={600}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Datos bancarios, días de reparto o contacto del vendedor..."
                className="p-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#F2EEE8]">
            <button
              type="button"
              onClick={resetSupplierForm}
              className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD5] text-xs font-medium text-[#6E655F]"
            >
              Limpiar
            </button>
            <button
              type="submit"
              disabled={savingSupplier}
              className="min-h-[42px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {savingSupplier ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>{editingSupplierId ? "Guardar cambios" : "Guardar proveedor"}</span>
            </button>
          </div>
        </form>
      )}

      {/* SUBTAB 2: Listado de Proveedores */}
      {activeSubTab === "list" && (
        <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <Search className="w-4 h-4 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
                placeholder="Buscar proveedor por nombre, CUIT, rubro o teléfono..."
                className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                resetSupplierForm();
                onChangeSubTab("add");
              }}
              className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo proveedor</span>
            </button>
          </div>

          {filteredSuppliers.length === 0 ? (
            <div className="py-12 text-center flex flex-col items-center gap-2 text-[#6E655F]">
              <Building2 className="w-8 h-8 text-[#B8AFA6]" />
              <p className="text-sm font-medium text-[#171412]">
                {suppliers.length === 0
                  ? "Todavía no cargaste proveedores"
                  : "Sin coincidencias para esa búsqueda"}
              </p>
              <p className="text-xs">
                Agregá tu primer proveedor para registrar compras, vencimientos y pagos.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#F2EEE8]">
              {filteredSuppliers.map((s) => {
                const st = supplierStatsMap.get(s.id);
                const debt = st?.pendingDebt ?? 0;
                const confirmingDel = confirmDeleteSupplierId === s.id;
                const alertSum = supplierAlerts.supplierAlertSummaryMap.get(s.id);
                const hasAlerts = (alertSum?.totalAlertsCount ?? 0) > 0;
                return (
                  <div
                    key={s.id}
                    className={`py-3.5 flex flex-wrap items-center justify-between gap-3 ${
                      alertSum && alertSum.overdueDebtsCount > 0
                        ? "border-l-4 border-l-[#B91C1C] bg-[#FEF2F2]/40 pl-3 rounded-r-xl"
                        : hasAlerts
                          ? "border-l-4 border-l-[#D97706] bg-[#FFFBEB]/50 pl-3 rounded-r-xl"
                          : ""
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#171412]">
                          {s.name}
                        </span>
                        {s.category && (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E6DFD5] text-[#6E655F]">
                            {s.category}
                          </span>
                        )}
                        <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E6DFD5] font-mono text-[#171412]">
                          Plazo: {formatPaymentTermLabel(s.defaultTerm, s.defaultTermDays)}
                        </span>
                        {alertSum && alertSum.overdueDebtsCount > 0 && (
                          <span className="text-[10px] px-2 py-0.5 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] font-semibold inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            {alertSum.overdueDebtsCount} vencida(s)
                          </span>
                        )}
                        {alertSum && alertSum.upcomingDebtsCount > 0 && (
                          <span className="text-[10px] px-2 py-0.5 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13] font-semibold inline-flex items-center gap-1">
                            <BellRing className="w-3 h-3" />
                            {alertSum.upcomingDebtsCount} próx. vencer
                          </span>
                        )}
                        {alertSum && alertSum.upcomingChecksCount > 0 && (
                          <span className="text-[10px] px-2 py-0.5 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13] font-semibold">
                            {alertSum.upcomingChecksCount} cheque(s) próx.
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-xs text-[#6E655F]">
                        {s.cuit && <span className="font-mono">CUIT: {s.cuit}</span>}
                        {s.phone && (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3 h-3" />
                            {s.phone}
                          </span>
                        )}
                        {s.email && <span>{s.email}</span>}
                        <span className="font-mono tabular-nums">
                          {st?.purchaseCount ?? 0} compra(s) · Total{" "}
                          {formatARS(st?.totalPurchased ?? 0)}
                        </span>
                      </div>
                      {(() => {
                        const supWineries = s.wineries ?? [];
                        const linkedWineNames = Array.from(
                          new Set([
                            ...(s.suppliedWineIds ?? [])
                              .map((id) => winesById.get(id)?.nombre)
                              .filter((v): v is string => Boolean(v)),
                            ...wines
                              .filter((w) => w.supplierIds?.includes(s.id))
                              .map((w) => w.nombre),
                          ])
                        );
                        if (
                          supWineries.length === 0 &&
                          linkedWineNames.length === 0 &&
                          !s.suppliedProductsNote
                        ) {
                          return null;
                        }
                        return (
                          <div className="mt-1.5 text-[11px] text-[#564243] flex flex-col gap-0.5">
                            {supWineries.length > 0 && (
                              <p>
                                <strong className="text-[#171412]">Bodegas:</strong>{" "}
                                {supWineries.join(", ")}
                              </p>
                            )}
                            {linkedWineNames.length > 0 && (
                              <p className="truncate">
                                <strong className="text-[#171412]">
                                  Productos ({linkedWineNames.length}):
                                </strong>{" "}
                                {linkedWineNames.slice(0, 5).join(", ")}
                                {linkedWineNames.length > 5
                                  ? ` y ${linkedWineNames.length - 5} más`
                                  : ""}
                              </p>
                            )}
                            {s.suppliedProductsNote && (
                              <p className="text-[#6E655F] truncate">
                                <strong className="text-[#171412]">Detalle:</strong>{" "}
                                {s.suppliedProductsNote}
                              </p>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="text-right mr-2">
                        <span className="text-[10px] uppercase tracking-wider text-[#6E655F] block">
                          Saldo pendiente
                        </span>
                        <span
                          className={`text-sm font-mono tabular-nums font-bold ${
                            debt > 0.01 ? "text-[#7A1C2E]" : "text-[#1E6B43]"
                          }`}
                        >
                          {formatARS(debt)}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenNewPurchaseForSupplier(s.id)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <Receipt className="w-3.5 h-3.5 text-[#7A1C2E]" />
                        <span>Cargar compra</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenPurchaseControlForSupplier(s.id)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] whitespace-nowrap"
                      >
                        Ver compras
                      </button>

                      {debt > 0.01 && (
                        <button
                          type="button"
                          onClick={() => openPaymentFor(s.id)}
                          className="min-h-[34px] px-2.5 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] whitespace-nowrap"
                        >
                          Pagar
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleStartEditSupplier(s)}
                        aria-label={`Editar ${s.name}`}
                        className="h-8 w-8 rounded-lg border border-[#E6DFD5] bg-white text-[#6E655F] hover:text-[#171412] flex items-center justify-center"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>

                      {confirmingDel ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              void onDeleteSupplier(s.id);
                              setConfirmDeleteSupplierId(null);
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#B91C1C] text-white text-[11px] font-semibold"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSupplierId(null)}
                            className="min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] text-[11px] text-[#6E655F]"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSupplierId(s.id)}
                          aria-label={`Eliminar ${s.name}`}
                          className="h-8 w-8 rounded-lg border border-[#E6DFD5] bg-white text-[#6E655F] hover:text-[#B91C1C] flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 3: Deudas a Proveedores con plazos */}
      {activeSubTab === "debts" && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4">
              <span className="text-[11px] font-medium text-[#6E655F]">
                Total pendiente por pagar
              </span>
              <p className="text-2xl font-mono tabular-nums font-bold text-[#171412] mt-1">
                {formatARS(debtKpis.totalPending)}
              </p>
            </div>
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4">
              <span className="text-[11px] font-medium text-[#B91C1C]">
                Vencido ({debtKpis.overdueCount} boleta/s)
              </span>
              <p className="text-2xl font-mono tabular-nums font-bold text-[#B91C1C] mt-1">
                {formatARS(debtKpis.overdueAmount)}
              </p>
            </div>
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4">
              <span className="text-[11px] font-medium text-[#9A5B13]">
                Vence en los próximos {alertConfig.suppliersDebtsDays} días
              </span>
              <p className="text-2xl font-mono tabular-nums font-bold text-[#9A5B13] mt-1">
                {formatARS(debtKpis.dueSoonAmount)}
              </p>
              {supplierAlerts.upcomingChecksAmount > 0 && (
                <p className="text-[11px] font-mono text-[#6E655F] mt-0.5">
                  + {formatARS(supplierAlerts.upcomingChecksAmount)} en cheques próx. ({alertConfig.suppliersChecksDays}d)
                </p>
              )}
            </div>
          </div>

          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setDebtTermFilter("all")}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-medium ${
                    debtTermFilter === "all"
                      ? "bg-[#171412] text-white"
                      : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#6E655F]"
                  }`}
                >
                  Todos los plazos
                </button>
                {PAYMENT_TERM_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDebtTermFilter(opt.id)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-medium ${
                      debtTermFilter === opt.id
                        ? "bg-[#7A1C2E] text-white"
                        : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#6E655F]"
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setOnlyAlertDebtsFilter((v) => !v)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border ${
                    onlyAlertDebtsFilter
                      ? "bg-[#9A5B13] border-[#9A5B13] text-white"
                      : "bg-[#FFFBEB] border-[#FDE68A] text-[#9A5B13]"
                  }`}
                >
                  <BellRing className="w-3.5 h-3.5" />
                  <span>Solo alertas ({supplierAlerts.urgentPurchases.length})</span>
                </button>
              </div>

              <select
                value={debtSupplierFilter}
                onChange={(e) => setDebtSupplierFilter(e.target.value)}
                className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
              >
                <option value="all">Todos los proveedores</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            {pendingPurchases.length === 0 ? (
              <div className="py-10 text-center flex flex-col items-center gap-2 text-[#6E655F]">
                <CheckCircle2 className="w-8 h-8 text-[#1E6B43]" />
                <p className="text-sm font-semibold text-[#171412]">
                  Sin deudas pendientes para el filtro seleccionado
                </p>
                <p className="text-xs">
                  Las compras registradas a plazo (7, 15, 30, 60, 90 días u otro plazo) aparecerán aquí automáticamente.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#F2EEE8]">
                {pendingPurchases.map((p) => {
                  const balance = Math.max(0, Math.round((p.total - p.paidAmount) * 100) / 100);
                  const alert = supplierAlerts.purchaseAlertMap.get(p.id);
                  const isOverdue = Boolean(alert?.isAlert && alert.status === "overdue");
                  const isSoon = Boolean(
                    alert?.isAlert && (alert.status === "today" || alert.status === "soon")
                  );
                  return (
                    <div
                      key={p.id}
                      className={`py-3.5 flex flex-wrap items-center justify-between gap-3 ${
                        isOverdue
                          ? "border-l-4 border-l-[#B91C1C] bg-[#FEF2F2]/60 px-3 rounded-r-xl"
                          : isSoon
                            ? "border-l-4 border-l-[#D97706] bg-[#FFFBEB]/70 px-3 rounded-r-xl"
                            : ""
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#171412]">
                            {p.supplierName}
                          </span>
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E6DFD5] font-mono text-[#171412]">
                            {p.receiptType} {p.receiptNumber || "S/N"}
                          </span>
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E6DFD5] text-[#6E655F]">
                            Plazo: {formatPaymentTermLabel(p.paymentTerm, p.termDays)}
                          </span>
                          {isOverdue && alert && (
                            <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] font-semibold inline-flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              {alert.label}
                            </span>
                          )}
                          {isSoon && alert && (
                            <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13] font-semibold inline-flex items-center gap-1">
                              <BellRing className="w-3 h-3" />
                              {alert.label}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-xs font-mono tabular-nums text-[#6E655F]">
                          <span>Compra: {p.purchaseDate}</span>
                          <span>Vencimiento: {p.dueDate || "—"}</span>
                          <span>Total boleta: {formatARS(p.total)}</span>
                          {p.paidAmount > 0 && (
                            <span className="text-[#1E6B43]">
                              Abonado: {formatARS(p.paidAmount)}
                            </span>
                          )}
                        </div>
                        {p.paymentSchedule.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-1.5">
                            {p.paymentSchedule.map((sch) => (
                              <span
                                key={sch.id}
                                className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                                  sch.paid
                                    ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#1E6B43] line-through"
                                    : "bg-[#FAF8F5] border-[#E6DFD5] text-[#6E655F]"
                                }`}
                              >
                                Cuota {sch.dueDate}: {formatARS(sch.amount)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <span className="text-[10px] uppercase text-[#6E655F] block">
                            Saldo restante
                          </span>
                          <span className="text-base font-mono tabular-nums font-bold text-[#7A1C2E]">
                            {formatARS(balance)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => openPaymentFor(p.supplierId, p)}
                          className="min-h-[38px] px-3.5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] whitespace-nowrap shrink-0"
                        >
                          Registrar pago
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {supplierChecksPortfolio.length > 0 && (
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#171412]">
                    Cartera de cheques emitidos a proveedores
                  </h3>
                  <p className="text-[11px] text-[#6E655F]">
                    Los cheques diferidos se acreditan automáticamente en su fecha de cobro, o podés acreditarlos o rechazarlos manualmente.
                  </p>
                </div>
                {pendingChecksTotal > 0 && (
                  <span className="text-xs font-mono tabular-nums font-semibold px-2.5 py-1 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13]">
                    Pendiente por vencer: {formatARS(pendingChecksTotal)}
                  </span>
                )}
              </div>

              <div className="divide-y divide-[#F2EEE8]">
                {supplierChecksPortfolio.map(({ payment, effectiveStatus, linkedPurchase }) => {
                  const isRejecting = rejectingCheckId === payment.id;
                  const busy = updatingCheckId === payment.id;
                  const checkAlert =
                    effectiveStatus === "pending"
                      ? supplierAlerts.paymentCheckAlertMap.get(payment.id)
                      : undefined;
                  const isUrgentCheck = Boolean(checkAlert?.isAlert);
                  const isOverdueCheck = Boolean(
                    checkAlert?.isAlert && checkAlert.status === "overdue"
                  );
                  return (
                    <div
                      key={payment.id}
                      className={`py-3 flex flex-wrap items-center justify-between gap-3 ${
                        isOverdueCheck
                          ? "border-l-4 border-l-[#B91C1C] bg-[#FEF2F2]/60 px-3 rounded-r-xl"
                          : isUrgentCheck
                            ? "border-l-4 border-l-[#D97706] bg-[#FFFBEB]/70 px-3 rounded-r-xl"
                            : ""
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-[#171412]">
                            {payment.supplierName}
                          </span>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-md font-semibold border ${
                              effectiveStatus === "cleared"
                                ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#1E6B43]"
                                : effectiveStatus === "rejected"
                                  ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                                  : "bg-[#FFFBEB] border-[#FDE68A] text-[#9A5B13]"
                            }`}
                          >
                            {effectiveStatus === "cleared"
                              ? "Cobrado / Acreditado"
                              : effectiveStatus === "rejected"
                                ? "Rechazado"
                                : "Pendiente"}
                          </span>
                          {isUrgentCheck && checkAlert && (
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded-md font-semibold border inline-flex items-center gap-1 ${
                                isOverdueCheck
                                  ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                                  : "bg-[#FFFBEB] border-[#FDE68A] text-[#9A5B13]"
                              }`}
                            >
                              <BellRing className="w-3 h-3" />
                              {checkAlert.label}
                            </span>
                          )}
                          {payment.checkNumber && (
                            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#FAF8F5] border border-[#E6DFD5] text-[#171412]">
                              Ch. #{payment.checkNumber}
                            </span>
                          )}
                          {payment.checkBank && (
                            <span className="text-[11px] text-[#6E655F]">
                              {payment.checkBank}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-mono text-[#6E655F] mt-0.5">
                          Emitido: {payment.paymentDate} · Cobro: {payment.checkDueDate || payment.paymentDate} · {payment.purchaseLabel || "A cuenta"}
                          {payment.checkRejectionReason
                            ? ` · Motivo rechazo: ${payment.checkRejectionReason}`
                            : ""}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span className="text-sm font-mono tabular-nums font-bold text-[#171412]">
                          {formatARS(payment.amount)}
                        </span>
                        {onUpdateSupplierPaymentCheck && effectiveStatus !== "cleared" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleCheckStatusAction(payment, "cleared", linkedPurchase)
                            }
                            className="min-h-[30px] px-2.5 rounded-lg bg-[#1E6B43] text-white text-[11px] font-semibold hover:bg-[#175434] disabled:opacity-50"
                          >
                            Cobrar hoy
                          </button>
                        )}
                        {onUpdateSupplierPaymentCheck &&
                          effectiveStatus !== "rejected" &&
                          (isRejecting ? (
                            <div className="inline-flex flex-wrap items-center gap-1">
                              <input
                                type="text"
                                maxLength={160}
                                value={rejectReasonInput}
                                onChange={(e) => setRejectReasonInput(e.target.value)}
                                placeholder="Motivo (opcional)"
                                className="min-h-[30px] px-2 rounded border border-[#E6DFD5] bg-[#FAF8F5] text-[11px] w-36"
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleCheckStatusAction(
                                    payment,
                                    "rejected",
                                    linkedPurchase,
                                    rejectReasonInput.trim()
                                  )
                                }
                                className="min-h-[30px] px-2.5 rounded bg-[#B91C1C] text-white text-[11px] font-semibold disabled:opacity-50"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectingCheckId(null);
                                  setRejectReasonInput("");
                                }}
                                className="min-h-[30px] px-2 rounded border border-[#E6DFD5] text-[11px] text-[#6E655F]"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setRejectingCheckId(payment.id);
                                setRejectReasonInput("");
                              }}
                              className="min-h-[30px] px-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-[11px] font-semibold hover:bg-[#FEE2E2] disabled:opacity-50"
                            >
                              Rechazar cheque
                            </button>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 4: Registro de pago parcial o total por proveedor */}
      {activeSubTab === "payments" && (
        <div className="flex flex-col gap-4">
          {(supplierAlerts.urgentPurchases.length > 0 ||
            supplierAlerts.urgentChecks.length > 0) && (
            <div className="bg-white border border-[#FDE68A] rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-8 h-8 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13] flex items-center justify-center shrink-0">
                    <BellRing className="w-4 h-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-[#171412]">
                      Alertas próximas en pagos y cheques diferidos
                    </h2>
                    <p className="text-[11px] text-[#6E655F]">
                      Deudas dentro de los próximos {alertConfig.suppliersDebtsDays} días y cheques diferidos dentro de {alertConfig.suppliersChecksDays} días.
                    </p>
                  </div>
                </div>
                {onSaveAlertConfig && (
                  <button
                    type="button"
                    onClick={() => setShowAlertConfig(true)}
                    className="min-h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-[11px] font-semibold text-[#171412] hover:bg-[#F2EEE8]"
                  >
                    Configurar días
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {supplierAlerts.urgentPurchases.length > 0 && (
                  <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#171412]">
                        Boletas próximas / vencidas ({supplierAlerts.urgentPurchases.length})
                      </span>
                      <span className="text-[11px] font-mono font-bold text-[#7A1C2E]">
                        {formatARS(
                          supplierAlerts.overdueDebtsAmount +
                            supplierAlerts.upcomingDebtsAmount
                        )}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto pr-0.5">
                      {supplierAlerts.urgentPurchases.map(
                        ({ purchase, balance, effectiveDueDate, alert }) => {
                          const isOver = alert.status === "overdue";
                          const selectedNow = payPurchaseId === purchase.id;
                          return (
                            <div
                              key={purchase.id}
                              className={`rounded-xl border p-2.5 flex flex-wrap items-center justify-between gap-2 ${
                                isOver
                                  ? "border-[#FECACA] bg-[#FEF2F2]"
                                  : "border-[#FDE68A] bg-[#FFFBEB]"
                              } ${selectedNow ? "ring-2 ring-[#7A1C2E]" : ""}`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-semibold text-[#171412] truncate">
                                    {purchase.supplierName}
                                  </span>
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                                      isOver
                                        ? "bg-[#B91C1C] text-white"
                                        : "bg-[#9A5B13] text-white"
                                    }`}
                                  >
                                    {alert.label}
                                  </span>
                                </div>
                                <p className="text-[11px] font-mono text-[#6E655F] mt-0.5">
                                  {purchase.receiptType}{" "}
                                  {purchase.receiptNumber || "S/N"} · Vence{" "}
                                  {effectiveDueDate || "—"}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-xs font-mono tabular-nums font-bold text-[#171412]">
                                  {formatARS(balance)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openPaymentFor(purchase.supplierId, purchase)
                                  }
                                  className="min-h-[28px] px-2.5 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-semibold hover:bg-[#9E2A3F]"
                                >
                                  {selectedNow ? "Cargada" : "Pagar ahora"}
                                </button>
                              </div>
                            </div>
                          );
                        }
                      )}
                    </div>
                  </div>
                )}

                {supplierAlerts.urgentChecks.length > 0 && (
                  <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#171412]">
                        Cheques diferidos próximos ({supplierAlerts.urgentChecks.length})
                      </span>
                      <span className="text-[11px] font-mono font-bold text-[#9A5B13]">
                        {formatARS(supplierAlerts.upcomingChecksAmount)}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto pr-0.5">
                      {supplierAlerts.urgentChecks.map(
                        ({ payment, linkedPurchase, checkDueDate, alert }) => {
                          const isOver = alert.status === "overdue";
                          const busy = updatingCheckId === payment.id;
                          return (
                            <div
                              key={payment.id}
                              className={`rounded-xl border p-2.5 flex flex-wrap items-center justify-between gap-2 ${
                                isOver
                                  ? "border-[#FECACA] bg-[#FEF2F2]"
                                  : "border-[#FDE68A] bg-[#FFFBEB]"
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-semibold text-[#171412] truncate">
                                    {payment.supplierName}
                                  </span>
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                                      isOver
                                        ? "bg-[#B91C1C] text-white"
                                        : "bg-[#9A5B13] text-white"
                                    }`}
                                  >
                                    {alert.label}
                                  </span>
                                </div>
                                <p className="text-[11px] font-mono text-[#6E655F] mt-0.5">
                                  {payment.checkNumber
                                    ? `Ch. #${payment.checkNumber}`
                                    : "Cheque"}{" "}
                                  {payment.checkBank ? `(${payment.checkBank})` : ""} ·
                                  Cobro {checkDueDate}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-xs font-mono tabular-nums font-bold text-[#171412]">
                                  {formatARS(payment.amount)}
                                </span>
                                {onUpdateSupplierPaymentCheck && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void handleCheckStatusAction(
                                        payment,
                                        "cleared",
                                        linkedPurchase
                                      )
                                    }
                                    className="min-h-[28px] px-2.5 rounded-lg bg-[#1E6B43] text-white text-[11px] font-semibold hover:bg-[#175434] disabled:opacity-50"
                                  >
                                    Cobrar hoy
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        }
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-[420px_1fr] gap-5 items-start">
          <form
            onSubmit={(e) => void handleSubmitPayment(e)}
            className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5"
          >
            <h2 className="text-base font-semibold text-[#171412] flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#7A1C2E]" />
              <span>Registrar pago a proveedor</span>
            </h2>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-[#171412]">Proveedor *</span>
              <select
                required
                value={paySupplierId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setPaySupplierId(nextId);
                  setPayPurchaseId("");
                  const st = supplierStatsMap.get(nextId);
                  setPayAmountStr(
                    st && st.pendingDebt > 0 ? String(st.pendingDebt) : ""
                  );
                }}
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
              >
                <option value="">Seleccionar proveedor...</option>
                {suppliers.map((s) => {
                  const bal = supplierStatsMap.get(s.id)?.pendingDebt ?? 0;
                  const sum = supplierAlerts.supplierAlertSummaryMap.get(s.id);
                  const alertTag =
                    sum && sum.overdueDebtsCount > 0
                      ? " · [VENCIDA]"
                      : sum && sum.totalAlertsCount > 0
                        ? " · [PRÓX. VENC.]"
                        : "";
                  return (
                    <option key={s.id} value={s.id}>
                      {s.name} {bal > 0 ? `(Debe ${formatARS(bal)})` : "(Al día)"}{alertTag}
                    </option>
                  );
                })}
              </select>
            </label>

            {paySupplierId && (
              <div className="flex flex-col gap-1.5">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Boleta / Compra a imputar
                  </span>
                  <select
                    value={payPurchaseId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setPayPurchaseId(id);
                      const inv = supplierPendingInvoices.find((p) => p.id === id);
                      if (inv) {
                        const rem = Math.max(
                          0,
                          Math.round((inv.total - inv.paidAmount) * 100) / 100
                        );
                        setPayAmountStr(String(rem));
                        setPayMode("full");
                      }
                    }}
                    className={`min-h-[40px] px-3 rounded-xl border text-xs text-[#171412] ${
                      selectedPayInvoice &&
                      supplierAlerts.purchaseAlertMap.get(selectedPayInvoice.id)?.isAlert
                        ? supplierAlerts.purchaseAlertMap.get(selectedPayInvoice.id)
                            ?.status === "overdue"
                          ? "border-[#FECACA] bg-[#FEF2F2]"
                          : "border-[#FDE68A] bg-[#FFFBEB]"
                        : "border-[#E6DFD5] bg-[#FAF8F5]"
                    }`}
                  >
                    <option value="">Pago a cuenta general (sin boleta específica)</option>
                    {supplierPendingInvoices.map((p) => {
                      const rem = Math.max(0, p.total - p.paidAmount);
                      const invAlert = supplierAlerts.purchaseAlertMap.get(p.id);
                      const tag = invAlert?.isAlert
                        ? ` · [${invAlert.label.toUpperCase()}]`
                        : "";
                      return (
                        <option key={p.id} value={p.id}>
                          {p.receiptType} {p.receiptNumber || "S/N"} · {p.purchaseDate} · Saldo {formatARS(rem)}{tag}
                        </option>
                      );
                    })}
                  </select>
                </label>
                {selectedPayInvoice &&
                  (() => {
                    const invAlert = supplierAlerts.purchaseAlertMap.get(
                      selectedPayInvoice.id
                    );
                    if (!invAlert?.isAlert) return null;
                    const isOver = invAlert.status === "overdue";
                    return (
                      <div
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold flex items-center gap-1.5 ${
                          isOver
                            ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                            : "border-[#FDE68A] bg-[#FFFBEB] text-[#9A5B13]"
                        }`}
                      >
                        {isOver ? (
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <BellRing className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>
                          Alerta de vencimiento: {invAlert.label} ({selectedPayInvoice.dueDate})
                        </span>
                      </div>
                    );
                  })()}
              </div>
            )}

            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">Tipo de pago</span>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#F2EEE8]">
                <button
                  type="button"
                  onClick={() => {
                    setPayMode("partial");
                  }}
                  className={`min-h-[34px] rounded-lg text-xs font-semibold ${
                    payMode === "partial"
                      ? "bg-white text-[#171412] shadow-xs"
                      : "text-[#6E655F]"
                  }`}
                >
                  Pago parcial
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPayMode("full");
                    if (selectedPayInvoice) {
                      setPayAmountStr(
                        String(
                          Math.max(
                            0,
                            Math.round(
                              (selectedPayInvoice.total -
                                selectedPayInvoice.paidAmount) *
                                100
                            ) / 100
                          )
                        )
                      );
                    } else if (paySupplierId) {
                      const bal =
                        supplierStatsMap.get(paySupplierId)?.pendingDebt ?? 0;
                      if (bal > 0) setPayAmountStr(String(bal));
                    }
                  }}
                  className={`min-h-[34px] rounded-lg text-xs font-semibold ${
                    payMode === "full"
                      ? "bg-white text-[#171412] shadow-xs"
                      : "text-[#6E655F]"
                  }`}
                >
                  Pago total
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[#171412]">
                  Monto ($ ARS) *
                </span>
                <input
                  type="number"
                  required
                  min={0.01}
                  step="any"
                  value={payAmountStr}
                  onChange={(e) => setPayAmountStr(e.target.value)}
                  placeholder="0"
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-sm font-bold text-[#171412]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">Fecha de pago</span>
                <input
                  type="date"
                  required
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono text-xs text-[#171412]"
                />
              </label>
            </div>

            {(() => {
              const targetBal = selectedPayInvoice
                ? Math.max(0, selectedPayInvoice.total - selectedPayInvoice.paidAmount)
                : paySupplierId
                  ? (supplierStatsMap.get(paySupplierId)?.pendingDebt ?? 0)
                  : 0;
              if (targetBal <= 0.01) return null;
              const halfVal = Math.round((targetBal / 2) * 100) / 100;
              const fullVal = Math.round(targetBal * 100) / 100;
              return (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-[#6E655F]">Atajos monto:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPayMode("partial");
                      setPayAmountStr(String(halfVal));
                    }}
                    className="min-h-[28px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] font-mono text-[#171412]"
                  >
                    50% ({formatARS(halfVal)})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPayMode("full");
                      setPayAmountStr(String(fullVal));
                    }}
                    className="min-h-[28px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] font-mono text-[#7A1C2E] font-semibold"
                  >
                    Saldo total ({formatARS(fullVal)})
                  </button>
                </div>
              );
            })()}

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">Medio de pago</span>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as SupplierPaymentMethod)}
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
              >
                {SUPPLIER_PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>

            {payMethod === "Cheque" && (
              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex flex-col gap-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E655F]">
                      N° de Cheque
                    </span>
                    <input
                      type="text"
                      maxLength={64}
                      value={payCheckNumber}
                      onChange={(e) => setPayCheckNumber(e.target.value)}
                      placeholder="Ej. 00045120"
                      className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white font-mono text-xs text-[#171412]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-medium text-[#6E655F]">
                      Banco
                    </span>
                    <input
                      type="text"
                      maxLength={100}
                      value={payCheckBank}
                      onChange={(e) => setPayCheckBank(e.target.value)}
                      placeholder="Ej. Galicia / Nación"
                      className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                    />
                  </label>
                </div>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-[#171412]">
                    Fecha de cobro / vencimiento del cheque
                  </span>
                  <input
                    type="date"
                    required
                    value={payCheckDueDate}
                    onChange={(e) => setPayCheckDueDate(e.target.value)}
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white font-mono text-xs text-[#171412]"
                  />
                </label>
                <p className="text-[11px] text-[#9A5B13]">
                  {(payCheckDueDate || payDate) > getTodayIsoDate()
                    ? "Cheque diferido: quedará «Pendiente» y acreditará automáticamente en su fecha de cobro."
                    : "Fecha igual o anterior a hoy: se acreditará de inmediato."}
                </p>
              </div>
            )}

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">
                N° comprobante / Referencia
              </span>
              <input
                type="text"
                maxLength={120}
                value={payReference}
                onChange={(e) => setPayReference(e.target.value)}
                placeholder="Ej. Transf. #89210 / Recibo #441"
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">Notas</span>
              <input
                type="text"
                maxLength={500}
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="Observación opcional"
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
              />
            </label>

            <button
              type="submit"
              disabled={savingPayment || !paySupplierId}
              className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center justify-center gap-2 disabled:opacity-45"
            >
              {savingPayment ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>Confirmar pago</span>
            </button>
          </form>

          {/* Right column: Vencimientos con Estado de Alerta + Historial de pagos */}
          <div className="flex flex-col gap-5 min-w-0">
            {/* Deudas pendientes con columna Estado de Alerta y filtro rápido */}
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-[#171412]">
                    Boletas pendientes y vencimientos
                  </h3>
                  <p className="text-[11px] text-[#6E655F]">
                    Filtrá rápido por deudas próximas a vencer (≤ {alertConfig.suppliersDebtsDays} días) o vencidas e imputá el pago en un clic.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPaymentsDebtFilter("all")}
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                      paymentsDebtFilter === "all"
                        ? "bg-[#171412] border-[#171412] text-white"
                        : "bg-[#FAF8F5] border-[#E6DFD5] text-[#6E655F] hover:text-[#171412]"
                    }`}
                  >
                    Todas ({paymentViewCounts.all})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentsDebtFilter("due_soon")}
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1 transition-colors ${
                      paymentsDebtFilter === "due_soon"
                        ? "bg-[#9A5B13] border-[#9A5B13] text-white"
                        : "bg-[#FFFBEB] border-[#FDE68A] text-[#9A5B13] hover:bg-[#FEF3C7]"
                    }`}
                  >
                    <BellRing className="w-3 h-3" />
                    <span>Próximas a vencer ({paymentViewCounts.dueSoon})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentsDebtFilter("overdue")}
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1 transition-colors ${
                      paymentsDebtFilter === "overdue"
                        ? "bg-[#B91C1C] border-[#B91C1C] text-white"
                        : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C] hover:bg-[#FEE2E2]"
                    }`}
                  >
                    <AlertTriangle className="w-3 h-3" />
                    <span>Vencidas ({paymentViewCounts.overdue})</span>
                  </button>
                  {paymentViewCounts.urgent > 0 && (
                    <button
                      type="button"
                      onClick={() => setPaymentsDebtFilter("urgent")}
                      className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                        paymentsDebtFilter === "urgent"
                          ? "bg-[#7A1C2E] border-[#7A1C2E] text-white"
                          : "bg-white border-[#E6DFD5] text-[#7A1C2E] hover:bg-[#FAF8F5]"
                      }`}
                    >
                      Todas las alertas ({paymentViewCounts.urgent})
                    </button>
                  )}
                </div>
              </div>

              {filteredPaymentViewDebts.length === 0 ? (
                <p className="text-xs text-[#6E655F] py-6 text-center">
                  {paymentViewCounts.all === 0
                    ? "No hay boletas pendientes de pago."
                    : "No hay boletas que coincidan con el filtro de alerta seleccionado."}
                </p>
              ) : (
                <div className="overflow-x-auto -mx-1 px-1">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E6DFD5] text-[10px] uppercase tracking-wider text-[#6E655F]">
                        <th className="py-2 pr-3 font-semibold">Proveedor / Boleta</th>
                        <th className="py-2 px-2 font-semibold whitespace-nowrap">Vencimiento</th>
                        <th className="py-2 px-2 font-semibold whitespace-nowrap">Estado de Alerta</th>
                        <th className="py-2 px-2 font-semibold text-right whitespace-nowrap">Saldo</th>
                        <th className="py-2 pl-2 font-semibold text-right">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2EEE8]">
                      {filteredPaymentViewDebts.map(
                        ({ purchase, balance, effectiveDueDate, alert }) => {
                          const isOver = alert.isAlert && alert.status === "overdue";
                          const isSoon =
                            alert.isAlert &&
                            (alert.status === "today" || alert.status === "soon");
                          const isSelected = payPurchaseId === purchase.id;
                          return (
                            <tr
                              key={purchase.id}
                              className={`transition-colors ${
                                isOver
                                  ? "bg-[#FEF2F2]/75"
                                  : isSoon
                                    ? "bg-[#FFFBEB]/80"
                                    : "hover:bg-[#FAF8F5]"
                              } ${isSelected ? "ring-1 ring-inset ring-[#7A1C2E]" : ""}`}
                            >
                              <td className="py-2.5 pr-3 align-middle">
                                <div className="flex flex-col">
                                  <span className="text-xs font-semibold text-[#171412]">
                                    {purchase.supplierName}
                                  </span>
                                  <span className="text-[11px] font-mono text-[#6E655F]">
                                    {purchase.receiptType}{" "}
                                    {purchase.receiptNumber || "S/N"} ·{" "}
                                    {formatPaymentTermLabel(
                                      purchase.paymentTerm,
                                      purchase.termDays
                                    )}
                                  </span>
                                </div>
                              </td>
                              <td className="py-2.5 px-2 align-middle font-mono text-xs text-[#171412] whitespace-nowrap">
                                {effectiveDueDate || "—"}
                              </td>
                              <td className="py-2.5 px-2 align-middle whitespace-nowrap">
                                {isOver ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md font-semibold bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C]">
                                    <AlertTriangle className="w-3 h-3 shrink-0" />
                                    <span>{alert.label}</span>
                                  </span>
                                ) : isSoon ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md font-semibold bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13]">
                                    <BellRing className="w-3 h-3 shrink-0" />
                                    <span>{alert.label}</span>
                                  </span>
                                ) : alert.status === "future" ? (
                                  <span className="inline-flex items-center text-[11px] px-2 py-0.5 rounded-md font-medium bg-[#ECFDF5] border border-[#A7F3D0] text-[#1E6B43]">
                                    Al día ({alert.label})
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center text-[11px] px-2 py-0.5 rounded-md font-medium bg-[#FAF8F5] border border-[#E6DFD5] text-[#6E655F]">
                                    Sin vencimiento
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-2 align-middle text-right font-mono tabular-nums text-xs font-bold text-[#7A1C2E] whitespace-nowrap">
                                {formatARS(balance)}
                              </td>
                              <td className="py-2.5 pl-2 align-middle text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() =>
                                    openPaymentFor(purchase.supplierId, purchase)
                                  }
                                  className={`min-h-[28px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors ${
                                    isSelected
                                      ? "bg-[#171412] text-white"
                                      : "bg-[#7A1C2E] text-white hover:bg-[#9E2A3F]"
                                  }`}
                                >
                                  {isSelected ? "Cargada" : "Pagar"}
                                </button>
                              </td>
                            </tr>
                          );
                        }
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Payment history with Estado de Alerta column */}
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-[#171412]">
                    Historial de pagos a proveedores
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-[#6E655F]">
                    {filteredSupplierPaymentsHistory.length} de {supplierPayments.length} registro(s)
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPaymentsHistoryFilter("all")}
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border ${
                      paymentsHistoryFilter === "all"
                        ? "bg-[#171412] border-[#171412] text-white"
                        : "bg-[#FAF8F5] border-[#E6DFD5] text-[#6E655F]"
                    }`}
                  >
                    Todos
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentsHistoryFilter("urgent_checks")}
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1 ${
                      paymentsHistoryFilter === "urgent_checks"
                        ? "bg-[#9A5B13] border-[#9A5B13] text-white"
                        : "bg-[#FFFBEB] border-[#FDE68A] text-[#9A5B13]"
                    }`}
                  >
                    <BellRing className="w-3 h-3" />
                    <span>Cheques próximos ({supplierAlerts.urgentChecks.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentsHistoryFilter("pending_checks")}
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border ${
                      paymentsHistoryFilter === "pending_checks"
                        ? "bg-[#7A1C2E] border-[#7A1C2E] text-white"
                        : "bg-[#FAF8F5] border-[#E6DFD5] text-[#6E655F]"
                    }`}
                  >
                    Todos los cheques pendientes
                  </button>
                </div>
              </div>

              {filteredSupplierPaymentsHistory.length === 0 ? (
                <p className="text-xs text-[#6E655F] py-8 text-center">
                  {supplierPayments.length === 0
                    ? "Aún no hay pagos registrados a proveedores."
                    : "Sin registros para el filtro seleccionado."}
                </p>
              ) : (
                <div className="overflow-x-auto -mx-1 px-1">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E6DFD5] text-[10px] uppercase tracking-wider text-[#6E655F]">
                        <th className="py-2 pr-3 font-semibold">Proveedor / Comprobante</th>
                        <th className="py-2 px-2 font-semibold whitespace-nowrap">Medio / Fecha</th>
                        <th className="py-2 px-2 font-semibold whitespace-nowrap">Estado de Alerta</th>
                        <th className="py-2 px-2 font-semibold text-right whitespace-nowrap">Importe</th>
                        <th className="py-2 pl-2 font-semibold text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2EEE8]">
                      {filteredSupplierPaymentsHistory.map((pay) => {
                        const linked = pay.purchaseId
                          ? purchases.find((p) => p.id === pay.purchaseId) ?? null
                          : null;
                        const confirmingDel = confirmDeletePaymentId === pay.id;
                        const checkEff =
                          pay.method === "Cheque"
                            ? getEffectiveCheckStatus({
                                method: pay.method,
                                checkDueDate: pay.checkDueDate,
                                checkStatus: pay.checkStatus,
                              })
                            : null;
                        const isRejectingHere = rejectingCheckId === pay.id;
                        const busyCheck = updatingCheckId === pay.id;
                        const checkAlert =
                          checkEff === "pending"
                            ? supplierAlerts.paymentCheckAlertMap.get(pay.id)
                            : undefined;
                        const isUrgentCheckRow = Boolean(checkAlert?.isAlert);
                        const isOverdueCheckRow = Boolean(
                          checkAlert?.isAlert && checkAlert.status === "overdue"
                        );
                        return (
                          <tr
                            key={pay.id}
                            className={`transition-colors ${
                              isOverdueCheckRow
                                ? "bg-[#FEF2F2]/75"
                                : isUrgentCheckRow
                                  ? "bg-[#FFFBEB]/80"
                                  : "hover:bg-[#FAF8F5]"
                            }`}
                          >
                            <td className="py-2.5 pr-3 align-middle">
                              <div className="flex flex-col gap-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-semibold text-[#171412]">
                                    {pay.supplierName}
                                  </span>
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                                      pay.isFullPayment
                                        ? "bg-[#ECFDF5] text-[#1E6B43] border border-[#A7F3D0]"
                                        : "bg-[#FAF8F5] text-[#6E655F] border border-[#E6DFD5]"
                                    }`}
                                  >
                                    {pay.isFullPayment ? "Total" : "Parcial"}
                                  </span>
                                </div>
                                <span className="text-[11px] font-mono text-[#6E655F]">
                                  {pay.purchaseLabel || "A cuenta"}
                                  {pay.reference ? ` · Ref: ${pay.reference}` : ""}
                                  {pay.checkRejectionReason
                                    ? ` · Rechazo: ${pay.checkRejectionReason}`
                                    : ""}
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-2 align-middle">
                              <div className="flex flex-col text-[11px] font-mono text-[#171412]">
                                <span>
                                  {pay.method}
                                  {pay.method === "Cheque" && pay.checkNumber
                                    ? ` #${pay.checkNumber}`
                                    : ""}
                                  {pay.method === "Cheque" && pay.checkBank
                                    ? ` (${pay.checkBank})`
                                    : ""}
                                </span>
                                <span className="text-[#6E655F]">
                                  {pay.method === "Cheque" && pay.checkDueDate
                                    ? `Cobro ${pay.checkDueDate}`
                                    : pay.paymentDate}
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-2 align-middle whitespace-nowrap">
                              {isOverdueCheckRow && checkAlert ? (
                                <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md font-semibold bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C]">
                                  <AlertTriangle className="w-3 h-3 shrink-0" />
                                  <span>{checkAlert.label}</span>
                                </span>
                              ) : isUrgentCheckRow && checkAlert ? (
                                <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md font-semibold bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13]">
                                  <BellRing className="w-3 h-3 shrink-0" />
                                  <span>{checkAlert.label}</span>
                                </span>
                              ) : checkEff === "pending" ? (
                                <span className="inline-flex items-center text-[11px] px-2 py-0.5 rounded-md font-medium bg-[#FAF8F5] border border-[#E6DFD5] text-[#9A5B13]">
                                  Cheque pendiente{checkAlert?.label ? ` (${checkAlert.label})` : ""}
                                </span>
                              ) : checkEff === "rejected" ? (
                                <span className="inline-flex items-center text-[11px] px-2 py-0.5 rounded-md font-semibold bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C]">
                                  Cheque rechazado
                                </span>
                              ) : checkEff === "cleared" ? (
                                <span className="inline-flex items-center text-[11px] px-2 py-0.5 rounded-md font-semibold bg-[#ECFDF5] border border-[#A7F3D0] text-[#1E6B43]">
                                  Cheque cobrado
                                </span>
                              ) : (
                                <span className="inline-flex items-center text-[11px] px-2 py-0.5 rounded-md font-medium bg-[#ECFDF5] border border-[#A7F3D0] text-[#1E6B43]">
                                  Acreditado
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-2 align-middle text-right whitespace-nowrap">
                              <span
                                className={`text-xs font-mono tabular-nums font-bold ${
                                  checkEff === "rejected"
                                    ? "text-[#B91C1C] line-through"
                                    : checkEff === "pending"
                                      ? "text-[#9A5B13]"
                                      : "text-[#1E6B43]"
                                }`}
                              >
                                {formatARS(pay.amount)}
                              </span>
                            </td>
                            <td className="py-2.5 pl-2 align-middle text-right whitespace-nowrap">
                              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                {onUpdateSupplierPaymentCheck &&
                                  pay.method === "Cheque" &&
                                  checkEff !== "cleared" && (
                                    <button
                                      type="button"
                                      disabled={busyCheck}
                                      onClick={() =>
                                        void handleCheckStatusAction(pay, "cleared", linked)
                                      }
                                      className="min-h-[28px] px-2 rounded-lg bg-[#1E6B43] text-white text-[11px] font-semibold hover:bg-[#175434]"
                                    >
                                      Cobrar
                                    </button>
                                  )}
                                {onUpdateSupplierPaymentCheck &&
                                  pay.method === "Cheque" &&
                                  checkEff !== "rejected" &&
                                  (isRejectingHere ? (
                                    <div className="inline-flex items-center gap-1">
                                      <input
                                        type="text"
                                        maxLength={160}
                                        value={rejectReasonInput}
                                        onChange={(e) => setRejectReasonInput(e.target.value)}
                                        placeholder="Motivo"
                                        className="min-h-[28px] px-2 rounded border border-[#E6DFD5] bg-[#FAF8F5] text-[11px] w-24"
                                      />
                                      <button
                                        type="button"
                                        disabled={busyCheck}
                                        onClick={() =>
                                          void handleCheckStatusAction(
                                            pay,
                                            "rejected",
                                            linked,
                                            rejectReasonInput.trim()
                                          )
                                        }
                                        className="min-h-[28px] px-2 rounded bg-[#B91C1C] text-white text-[11px] font-semibold"
                                      >
                                        OK
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setRejectingCheckId(null);
                                          setRejectReasonInput("");
                                        }}
                                        className="min-h-[28px] px-1.5 rounded border border-[#E6DFD5] text-[11px] text-[#6E655F]"
                                      >
                                        No
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={busyCheck}
                                      onClick={() => {
                                        setRejectingCheckId(pay.id);
                                        setRejectReasonInput("");
                                      }}
                                      className="min-h-[28px] px-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-[11px] font-semibold"
                                    >
                                      Rechazar
                                    </button>
                                  ))}
                                {confirmingDel ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        void onDeleteSupplierPayment(pay, linked);
                                        setConfirmDeletePaymentId(null);
                                      }}
                                      className="min-h-[28px] px-2 rounded bg-[#B91C1C] text-white text-[11px] font-semibold"
                                    >
                                      Anular
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeletePaymentId(null)}
                                      className="min-h-[28px] px-2 rounded border border-[#E6DFD5] text-[11px] text-[#6E655F]"
                                    >
                                      No
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeletePaymentId(pay.id)}
                                    aria-label="Eliminar pago"
                                    className="h-7 w-7 rounded-lg border border-[#E6DFD5] text-[#6E655F] hover:text-[#B91C1C] inline-flex items-center justify-center"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
        </div>
      )}
    </div>
  );
}
