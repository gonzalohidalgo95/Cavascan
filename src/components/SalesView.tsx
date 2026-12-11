import { useMemo, useRef, useState } from "react";
import {
  Banknote,
  BookOpen,
  CreditCard,
  Download,
  FileText,
  Image as ImageIcon,
  Pencil,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from "lucide-react";
import type {
  PosPaymentMethod,
  PosSale,
  PosSinglePaymentMethod,
  PosTicketTemplate,
  WineItem,
} from "../types/wine";
import type { PosStockDecrementUpdate } from "../lib/firestoreStore";
import { formatTicketNumber } from "../lib/posPrinter";
import {
  buildReceiptFileName,
  buildWhatsAppCaption,
  generateReceiptPdfBlob,
  generateReceiptPngBlob,
  normalizeWhatsAppPhone,
  triggerBlobDownload,
} from "../lib/receiptShare";
import {
  buildArcaReceiptFileName,
  buildArcaWhatsAppCaption,
  generateArcaA4PdfBlob,
  generateArcaReceiptPdfBlob,
  generateArcaReceiptPngBlob,
} from "../lib/arcaReceipt";
import type {
  ArcaConfig,
  ArcaInvoiceRecord,
  LedgerViewMode,
} from "../types/arca";
import { formatARS } from "../lib/storage";
import PosEditSaleModal from "./PosEditSaleModal";
import ThermalReceiptPreview from "./ThermalReceiptPreview";
import CashShiftModal from "./CashShiftModal";
import type {
  CashDenominationBreakdown,
  CashMovementType,
  CashShift,
} from "../types/cashShift";

const SINGLE_PAYMENT_METHODS: PosSinglePaymentMethod[] = [
  "Efectivo",
  "Transferencia",
  "QR Mercado Pago",
  "QR Cuenta DNI",
  "QR MODO",
  "QR Otros",
  "Posnet Debito",
  "Posnet Credito",
  "Cuenta Corriente",
];

function getPaymentIcon(method: PosPaymentMethod) {
  switch (method) {
    case "Efectivo":
      return <Banknote className="w-4 h-4" />;
    case "Transferencia":
      return <Smartphone className="w-4 h-4" />;
    case "QR":
    case "QR Mercado Pago":
    case "QR Cuenta DNI":
    case "QR MODO":
    case "QR Otros":
      return <QrCode className="w-4 h-4" />;
    case "Posnet Debito":
    case "Posnet Credito":
      return <CreditCard className="w-4 h-4" />;
    case "Cuenta Corriente":
      return <BookOpen className="w-4 h-4" />;
    case "Mixto":
      return <Receipt className="w-4 h-4" />;
  }
}

interface SalesViewProps {
  wines: WineItem[];
  sales: PosSale[];
  arcaInvoices?: ArcaInvoiceRecord[];
  arcaConfig?: ArcaConfig | null;
  ledgerMode?: LedgerViewMode;
  ticketTemplate: PosTicketTemplate;
  onUpdateSale: (updated: PosSale) => Promise<void>;
  onDeleteSale: (
    saleId: string,
    stockRestorations: PosStockDecrementUpdate[]
  ) => Promise<void>;
  onVoidSale: (saleId: string) => Promise<void>;
  onTriggerSystemPrint: (sale: PosSale, overrideTpl?: PosTicketTemplate) => void;
  onGoToPos: () => void;
  onGoToArca?: () => void;
  tenantUid?: string;
  operatorName?: string;
  activeCashShift?: CashShift | null;
  cashShiftsHistory?: CashShift[];
  activeArcaCashShift?: CashShift | null;
  arcaCashShiftsHistory?: CashShift[];
  canDeleteShiftHistory?: boolean;
  onOpenCashShift?: (params: {
    shiftName: string;
    operatorName: string;
    openingCash: number;
    openingNotes?: string;
  }) => Promise<CashShift> | CashShift;
  onRecordCashMovement?: (params: {
    type: CashMovementType;
    amount: number;
    reason: string;
    operatorName: string;
  }) => Promise<CashShift | null> | CashShift | null;
  onCloseCashShift?: (params: {
    countedCash: number;
    closingNotes?: string;
    denominationBreakdown?: CashDenominationBreakdown;
  }) => Promise<CashShift | null> | CashShift | null;
  onDeleteCashShift?: (shiftId: string) => Promise<void> | void;
  onOpenArcaCashShift?: (params: {
    shiftName: string;
    operatorName: string;
    openingCash: number;
    openingNotes?: string;
  }) => Promise<CashShift> | CashShift;
  onRecordArcaCashMovement?: (params: {
    type: CashMovementType;
    amount: number;
    reason: string;
    operatorName: string;
  }) => Promise<CashShift | null> | CashShift | null;
  onCloseArcaCashShift?: (params: {
    countedCash: number;
    closingNotes?: string;
    denominationBreakdown?: CashDenominationBreakdown;
  }) => Promise<CashShift | null> | CashShift | null;
  onDeleteArcaCashShift?: (shiftId: string) => Promise<void> | void;
}

type CombinedLedgerEntry =
  | { kind: "non_fiscal"; sortMs: number; sale: PosSale }
  | { kind: "fiscal"; sortMs: number; invoice: ArcaInvoiceRecord };

export default function SalesView({
  wines,
  sales,
  arcaInvoices = [],
  arcaConfig = null,
  ledgerMode = "fiscal",
  ticketTemplate,
  onUpdateSale,
  onDeleteSale,
  onVoidSale,
  onTriggerSystemPrint,
  onGoToPos,
  onGoToArca,
  tenantUid = "default",
  operatorName = "Cajero",
  activeCashShift,
  cashShiftsHistory,
  activeArcaCashShift = null,
  arcaCashShiftsHistory = [],
  canDeleteShiftHistory = true,
  onOpenCashShift,
  onRecordCashMovement,
  onCloseCashShift,
  onDeleteCashShift,
  onOpenArcaCashShift,
  onRecordArcaCashMovement,
  onCloseArcaCashShift,
  onDeleteArcaCashShift,
}: SalesViewProps) {
  const [showCashShiftModal, setShowCashShiftModal] = useState(false);
  const [cashShiftScopeChoice, setCashShiftScopeChoice] = useState<"fiscal" | "non_fiscal">(
    ledgerMode === "fiscal" ? "fiscal" : "non_fiscal"
  );
  const effectiveCashShiftScope: "fiscal" | "non_fiscal" =
    ledgerMode === "fiscal"
      ? "fiscal"
      : ledgerMode === "non_fiscal"
        ? "non_fiscal"
        : cashShiftScopeChoice;
  const displayedActiveShift =
    effectiveCashShiftScope === "fiscal" ? activeArcaCashShift : activeCashShift;

  const [period, setPeriod] = useState<"today" | "7d" | "month" | "all">("month");
  const [paymentFilter, setPaymentFilter] = useState<
    "all" | PosSinglePaymentMethod
  >("all");
  const [search, setSearch] = useState("");

  const [editingSale, setEditingSale] = useState<PosSale | null>(null);
  const [previewSale, setPreviewSale] = useState<PosSale | null>(null);
  const [previewArcaInvoice, setPreviewArcaInvoice] =
    useState<ArcaInvoiceRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PosSale | null>(null);
  const [restoreStockOnDelete, setRestoreStockOnDelete] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmVoidId, setConfirmVoidId] = useState<string | null>(null);
  const [voidingId, setVoidingId] = useState<string | null>(null);

  const [waPromptOpen, setWaPromptOpen] = useState(false);
  const [waPhoneInput, setWaPhoneInput] = useState("");
  const [waFormat, setWaFormat] = useState<"png" | "pdf">("png");
  const [waFeedback, setWaFeedback] = useState<string | null>(null);
  const waInputRef = useRef<HTMLInputElement | null>(null);

  const stats = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    ).getTime();
    const sevenDaysAgo = startOfToday - 6 * 24 * 60 * 60 * 1000;
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    const matchesPeriod = (iso: string) => {
      if (period === "all") return true;
      const t = new Date(iso).getTime();
      if (period === "today") return t >= startOfToday;
      if (period === "7d") return t >= sevenDaysAgo;
      return t >= startOfMonth;
    };

    const includeNonFiscal =
      ledgerMode === "non_fiscal" || ledgerMode === "combined";
    const includeFiscal =
      ledgerMode === "fiscal" || ledgerMode === "combined";

    const periodSales = includeNonFiscal
      ? sales.filter((s) => matchesPeriod(s.createdAt))
      : [];
    const completed = periodSales.filter((s) => s.status !== "voided");

    const periodArcaInvoices = includeFiscal
      ? arcaInvoices.filter(
          (inv) => inv.status === "authorized" && matchesPeriod(inv.createdAt)
        )
      : [];

    const byMethod: Record<
      PosSinglePaymentMethod,
      { amount: number; count: number }
    > = {
      Efectivo: { amount: 0, count: 0 },
      Transferencia: { amount: 0, count: 0 },
      QR: { amount: 0, count: 0 },
      "QR Mercado Pago": { amount: 0, count: 0 },
      "QR Cuenta DNI": { amount: 0, count: 0 },
      "QR MODO": { amount: 0, count: 0 },
      "QR Otros": { amount: 0, count: 0 },
      "Posnet Debito": { amount: 0, count: 0 },
      "Posnet Credito": { amount: 0, count: 0 },
      "Cuenta Corriente": { amount: 0, count: 0 },
    };

    let grandTotal = 0;
    let totalUnits = 0;
    for (const s of completed) {
      grandTotal += s.total;
      for (const it of s.items) totalUnits += it.qty;
      const seen = new Set<PosSinglePaymentMethod>();
      for (const p of s.payments) {
        const normMethod = (
          p.method === ("QR" as any) ? "QR Otros" : p.method
        ) as PosSinglePaymentMethod;
        if (normMethod in byMethod) {
          byMethod[normMethod].amount += p.amount;
          if (p.amount > 0 && !seen.has(normMethod)) {
            byMethod[normMethod].count += 1;
            seen.add(normMethod);
          }
        }
      }
    }

    for (const inv of periodArcaInvoices) {
      const sign = inv.isCreditNote ? -1 : 1;
      grandTotal += sign * inv.total;
      for (const it of inv.items) totalUnits += sign * it.qty;
      const seen = new Set<PosSinglePaymentMethod>();
      const invPayments =
        inv.payments && inv.payments.length > 0
          ? inv.payments
          : [{ method: inv.paymentMethod, amount: inv.total, reference: "" }];
      for (const p of invPayments) {
        const normMethod = (
          p.method === ("QR" as any) ? "QR Otros" : p.method
        ) as PosSinglePaymentMethod;
        if (normMethod in byMethod) {
          byMethod[normMethod].amount += sign * (p.amount || 0);
          if (!inv.isCreditNote && p.amount > 0 && !seen.has(normMethod)) {
            byMethod[normMethod].count += 1;
            seen.add(normMethod);
          }
        }
      }
    }

    const q = search.trim().toLowerCase();
    const visibleEntries: CombinedLedgerEntry[] = [];

    for (const s of periodSales) {
      if (paymentFilter !== "all") {
        const uses = s.payments.some(
          (p) =>
            p.method === paymentFilter &&
            (p.amount > 0 || s.paymentMethod === paymentFilter)
        );
        if (!uses) continue;
      }
      if (q) {
        const match =
          formatTicketNumber(s.ticketNumber).toLowerCase().includes(q) ||
          s.customerName.toLowerCase().includes(q) ||
          (s.soldByName || "").toLowerCase().includes(q) ||
          s.notes.toLowerCase().includes(q) ||
          s.items.some((i) => i.nombre.toLowerCase().includes(q)) ||
          s.payments.some((p) =>
            `${p.method} ${p.reference}`.toLowerCase().includes(q)
          );
        if (!match) continue;
      }
      visibleEntries.push({
        kind: "non_fiscal",
        sortMs: new Date(s.createdAt).getTime() || 0,
        sale: s,
      });
    }

    for (const inv of periodArcaInvoices) {
      if (paymentFilter !== "all") {
        const invPayments = inv.payments || [];
        const uses =
          inv.paymentMethod === paymentFilter ||
          invPayments.some((p) => p.method === paymentFilter && p.amount > 0);
        if (!uses) continue;
      }
      if (q) {
        const match =
          inv.cbteFormatted.toLowerCase().includes(q) ||
          inv.cae.toLowerCase().includes(q) ||
          inv.customerName.toLowerCase().includes(q) ||
          (inv.docNro || "").toLowerCase().includes(q) ||
          (inv.issuedByName || "").toLowerCase().includes(q) ||
          inv.items.some((i) => i.nombre.toLowerCase().includes(q));
        if (!match) continue;
      }
      visibleEntries.push({
        kind: "fiscal",
        sortMs: new Date(inv.createdAt).getTime() || 0,
        invoice: inv,
      });
    }

    visibleEntries.sort((a, b) => b.sortMs - a.sortMs);

    return {
      completedCount:
        completed.length +
        periodArcaInvoices.filter((inv) => !inv.isCreditNote).length,
      voidedCount: periodSales.length - completed.length,
      totalUnits,
      grandTotal,
      byMethod,
      visibleEntries,
    };
  }, [arcaInvoices, ledgerMode, paymentFilter, period, sales, search]);

  const computeStockRestorationsForSale = (
    sale: PosSale
  ): PosStockDecrementUpdate[] => {
    if (!sale.stockUpdated || sale.status === "voided") return [];
    const winesMap = new Map(wines.map((w) => [w.id, w]));
    const qtyByWine = new Map<string, number>();
    for (const it of sale.items) {
      if (Array.isArray(it.comboComponents) && it.comboComponents.length > 0) {
        for (const comp of it.comboComponents) {
          if (!comp.wineId || !winesMap.has(comp.wineId)) continue;
          const addQty = Math.max(1, Math.round(comp.qty || 1)) * it.qty;
          qtyByWine.set(comp.wineId, (qtyByWine.get(comp.wineId) ?? 0) + addQty);
        }
      } else if (it.wineId && winesMap.has(it.wineId)) {
        qtyByWine.set(it.wineId, (qtyByWine.get(it.wineId) ?? 0) + it.qty);
      }
    }
    const res: PosStockDecrementUpdate[] = [];
    for (const [wineId, qty] of qtyByWine.entries()) {
      const w = winesMap.get(wineId);
      if (!w) continue;
      const nextCantidad = Math.min(100_000, Math.max(0, w.cantidad + qty));
      res.push({
        wineId,
        nextCantidad,
        nextOutOfStock: nextCantidad === 0,
        delta: qty,
      });
    }
    return res;
  };

  const normalizedPhone = normalizeWhatsAppPhone(waPhoneInput);
  const waHref = useMemo(() => {
    if (normalizedPhone.length < 8) return "#";
    if (previewArcaInvoice) {
      const text = buildArcaWhatsAppCaption(previewArcaInvoice, arcaConfig, ticketTemplate);
      return `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(text)}`;
    }
    if (!previewSale) return "#";
    const text = buildWhatsAppCaption(previewSale, ticketTemplate);
    return `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(text)}`;
  }, [arcaConfig, normalizedPhone, previewArcaInvoice, previewSale, ticketTemplate]);

  const handleDownloadTicketFile = async (
    sale: PosSale,
    format: "png" | "pdf"
  ) => {
    if (format === "png") {
      const blob = await generateReceiptPngBlob(sale, ticketTemplate);
      triggerBlobDownload(blob, buildReceiptFileName(sale, "png"));
    } else {
      const blob = generateReceiptPdfBlob(sale, ticketTemplate);
      triggerBlobDownload(blob, buildReceiptFileName(sale, "pdf"));
    }
  };

  const handleDownloadArcaFile = async (
    inv: ArcaInvoiceRecord,
    format: "png" | "pdf_ticket" | "pdf_a4"
  ) => {
    if (format === "png") {
      const blob = await generateArcaReceiptPngBlob(inv, arcaConfig, ticketTemplate);
      triggerBlobDownload(blob, buildArcaReceiptFileName(inv, "png"));
    } else if (format === "pdf_a4") {
      const blob = await generateArcaA4PdfBlob(inv, arcaConfig, ticketTemplate);
      triggerBlobDownload(blob, buildArcaReceiptFileName(inv, "pdf"));
    } else {
      const blob = await generateArcaReceiptPdfBlob(inv, arcaConfig, ticketTemplate);
      triggerBlobDownload(blob, buildArcaReceiptFileName(inv, "pdf"));
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#171412]">
            {ledgerMode === "fiscal"
              ? "Ventas Fiscales (AFIP / ARCA)"
              : "Ventas y Registro de Cobros"}
          </h1>
          <p className="text-xs sm:text-sm text-[#6E655F]">
            {ledgerMode === "fiscal"
              ? "Comprobantes autorizados AFIP con CAE, QR normativo y arqueos de caja fiscal."
              : "Historial completo sincronizado con Caja POS y Cuenta Corriente de Clientes."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#F2EEE8] rounded-xl">
            {(
              [
                ["today", "Hoy"],
                ["7d", "7 días"],
                ["month", "Este mes"],
                ["all", "Todo"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setPeriod(k)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-medium ${
                  period === k
                    ? "bg-white text-[#171412] shadow-xs font-semibold"
                    : "text-[#6E655F] hover:text-[#171412]"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowCashShiftModal(true)}
            className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              displayedActiveShift
                ? "border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900"
                : "border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-[#171412]"
            }`}
          >
            {displayedActiveShift && (
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            )}
            <Banknote
              className={`w-4 h-4 ${displayedActiveShift ? "text-emerald-700" : "text-[#7A1C2E]"}`}
            />
            <span>
              {displayedActiveShift
                ? `${effectiveCashShiftScope === "fiscal" ? "Caja Fiscal" : "Caja Abierta"} (${displayedActiveShift.operatorName})`
                : effectiveCashShiftScope === "fiscal"
                  ? "Arqueos Caja Fiscal"
                  : "Arqueos y Caja"}
            </span>
          </button>

          <button
            type="button"
            onClick={onGoToPos}
            className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Receipt className="w-4 h-4" />
            <span>Ir a Caja / POS</span>
          </button>
        </div>
      </div>

      {/* Totals by Payment Method */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        <button
          type="button"
          onClick={() => setPaymentFilter("all")}
          className={`text-left rounded-2xl border p-3.5 transition-colors col-span-2 sm:col-span-1 ${
            paymentFilter === "all"
              ? "border-[#7A1C2E] bg-[#7A1C2E]/5"
              : "border-[#E6DFD5] bg-white hover:border-[#7A1C2E]/50"
          }`}
        >
          <span className="text-[11px] font-medium text-[#6E655F]">
            Total vendido
          </span>
          <p className="text-lg font-mono font-bold text-[#7A1C2E] tabular-nums mt-0.5">
            {formatARS(stats.grandTotal)}
          </p>
          <span className="text-[11px] font-mono text-[#6E655F]">
            {stats.completedCount} ticket(s) · {stats.totalUnits} u.
          </span>
        </button>

        {SINGLE_PAYMENT_METHODS.map((method) => {
          const st = stats.byMethod[method];
          const active = paymentFilter === method;
          const label =
            method === "Posnet Debito"
              ? "Posnet Débito"
              : method === "Posnet Credito"
                ? "Posnet Crédito"
                : method;
          return (
            <button
              key={method}
              type="button"
              onClick={() =>
                setPaymentFilter((prev) => (prev === method ? "all" : method))
              }
              className={`text-left rounded-2xl border p-3.5 transition-colors ${
                active
                  ? "border-[#7A1C2E] bg-[#7A1C2E]/5"
                  : "border-[#E6DFD5] bg-white hover:border-[#7A1C2E]/50"
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-[#6E655F]">
                <span className="truncate">{label}</span>
                <span className="text-[#7A1C2E] shrink-0">
                  {getPaymentIcon(method)}
                </span>
              </div>
              <p className="text-base font-mono font-semibold text-[#171412] tabular-nums mt-0.5">
                {formatARS(st.amount)}
              </p>
              <span className="text-[11px] font-mono text-[#6E655F]">
                {st.count} cobro(s)
              </span>
            </button>
          );
        })}
      </div>

      {/* Search + Ledger */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por N° ticket, cliente, artículo o comprobante..."
              className="w-full min-h-[40px] pl-9 pr-8 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
            />
          </div>
          {paymentFilter !== "all" && (
            <button
              type="button"
              onClick={() => setPaymentFilter("all")}
              className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#7A1C2E] inline-flex items-center gap-1"
            >
              <span>Filtrando: {paymentFilter}</span>
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {stats.visibleEntries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#E6DFD5] bg-[#FAF8F5] p-8 text-center text-xs text-[#6E655F]">
            {sales.length === 0 && arcaInvoices.length === 0
              ? "Todavía no registraste ventas."
              : "No hay comprobantes que coincidan con el filtro seleccionado."}
          </div>
        ) : (
          <div className="border border-[#E6DFD5] rounded-2xl divide-y divide-[#F2EEE8] overflow-hidden">
            {stats.visibleEntries.map((entry) => {
              if (entry.kind === "fiscal") {
                const inv = entry.invoice;
                const invPayments =
                  inv.payments && inv.payments.length > 0
                    ? inv.payments
                    : [{ method: inv.paymentMethod, amount: inv.total, reference: "" }];
                const paymentDetail = invPayments
                  .map((p) => {
                    const refPart = p.reference ? ` (${p.reference})` : "";
                    return invPayments.length > 1
                      ? `${p.method} ${formatARS(p.amount)}${refPart}`
                      : `${p.method}${refPart}`;
                  })
                  .join(" + ");

                return (
                  <div
                    key={`arca_${inv.id}`}
                    className="p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-emerald-50/35"
                  >
                    <div className="min-w-0 flex-1 flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold text-[11px]">
                          <ShieldCheck className="w-3 h-3" />
                          <span>
                            {inv.isCreditNote ? "NC" : "Factura"} {inv.cbteLetra}{" "}
                            {inv.cbteFormatted}
                          </span>
                        </span>
                        <span className="text-[#6E655F] font-mono tabular-nums">
                          ·{" "}
                          {new Date(inv.createdAt).toLocaleString("es-AR", {
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        <span className="font-mono text-[11px] text-emerald-700">
                          · CAE {inv.cae}
                        </span>
                        <span className="font-medium text-[#7A1C2E]">
                          · {paymentDetail}
                        </span>
                        {inv.customerName && (
                          <span className="text-[#171412] font-medium truncate">
                            · {inv.customerName} ({inv.docNro})
                          </span>
                        )}
                        {inv.issuedByName && (
                          <span className="text-[#57534E] font-medium truncate">
                            · Emisor: {inv.issuedByName}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#6E655F] truncate">
                        {inv.items.map((it) => `${it.qty}x ${it.nombre}`).join(" · ")}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2 shrink-0">
                      <span
                        className={`font-mono tabular-nums text-base font-bold mr-1 ${
                          inv.isCreditNote ? "text-amber-700" : "text-emerald-900"
                        }`}
                      >
                        {inv.isCreditNote ? `-${formatARS(inv.total)}` : formatARS(inv.total)}
                      </span>

                      <button
                        type="button"
                        onClick={() => {
                          setWaPromptOpen(false);
                          setWaFeedback(null);
                          setPreviewArcaInvoice(inv);
                        }}
                        className="min-h-[34px] px-2.5 rounded-lg border border-emerald-200 bg-white text-[11px] font-medium text-emerald-800 inline-flex items-center gap-1"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>Ver QR / Ticket</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDownloadArcaFile(inv, "pdf_a4")}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-medium text-[#171412] inline-flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5 text-[#7A1C2E]" />
                        <span>PDF A4</span>
                      </button>

                      {onGoToArca && !inv.isCreditNote && (
                        <button
                          type="button"
                          onClick={onGoToArca}
                          className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-medium text-[#57534E] hover:text-[#171412]"
                        >
                          ARCA / NC
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              const sale = entry.sale;
              const isVoided = sale.status === "voided";
              const paymentDetail = sale.payments
                .map((p) => {
                  const refPart = p.reference ? ` (${p.reference})` : "";
                  return sale.payments.length > 1
                    ? `${p.method} ${formatARS(p.amount)}${refPart}`
                    : `${p.method}${refPart}`;
                })
                .join(" + ");

              return (
                <div
                  key={sale.id}
                  className={`p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                    isVoided ? "bg-[#FAF8F5] opacity-65" : "bg-white"
                  }`}
                >
                  <div className="min-w-0 flex-1 flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span className="font-mono font-bold text-[#171412]">
                        {formatTicketNumber(sale.ticketNumber)}
                      </span>
                      {ledgerMode === "combined" && (
                        <span className="px-1.5 py-0.5 rounded bg-[#F2EEE8] text-[#57534E] text-[10px] font-semibold">
                          Interno
                        </span>
                      )}
                      <span className="text-[#6E655F] font-mono tabular-nums">
                        ·{" "}
                        {new Date(sale.createdAt).toLocaleString("es-AR", {
                          day: "2-digit",
                          month: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                      <span className="font-medium text-[#7A1C2E]">
                        · {paymentDetail}
                      </span>
                      {sale.priceTier === "wholesale" && (
                        <span className="font-semibold text-[#171412]">
                          · Mayorista
                        </span>
                      )}
                      {sale.customerName && (
                        <span className="text-[#171412] font-medium truncate">
                          · {sale.customerName}
                        </span>
                      )}
                      {sale.soldByName && (
                        <span className="text-[#57534E] font-medium truncate">
                          · Cobró: {sale.soldByName}
                        </span>
                      )}
                      {isVoided && (
                        <span className="text-[#B91C1C] font-semibold">
                          · ANULADO
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#6E655F] truncate">
                      {sale.items
                        .map((it) => {
                          const base = `${it.qty}x ${it.nombre}`;
                          if (it.comboComponents && it.comboComponents.length > 0) {
                            const comps = it.comboComponents
                              .map((c) => `${c.qty * it.qty}x ${c.nombre}`)
                              .join(" + ");
                            return `${base} [Combo: ${comps}]`;
                          }
                          if (it.promoName) {
                            return `${base} (${it.promoName})`;
                          }
                          return base;
                        })
                        .join(" · ")}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2 shrink-0">
                    <span
                      className={`font-mono tabular-nums text-base font-bold mr-1 ${
                        isVoided
                          ? "line-through text-[#6E655F]"
                          : "text-[#171412]"
                      }`}
                    >
                      {formatARS(sale.total)}
                    </span>

                    {!isVoided && (
                      <button
                        type="button"
                        onClick={() => setEditingSale(sale)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-[11px] font-medium text-[#171412] inline-flex items-center gap-1"
                      >
                        <Pencil className="w-3.5 h-3.5 text-[#7A1C2E]" />
                        <span>Editar cobro</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setWaPromptOpen(false);
                        setWaFeedback(null);
                        setPreviewSale(sale);
                      }}
                      className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-[11px] font-medium text-[#171412] inline-flex items-center gap-1"
                    >
                      <Printer className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      <span>Ticket</span>
                    </button>

                    {!isVoided &&
                      (confirmVoidId === sale.id ? (
                        <button
                          type="button"
                          disabled={voidingId === sale.id}
                          onClick={async () => {
                            setVoidingId(sale.id);
                            try {
                              await onVoidSale(sale.id);
                            } finally {
                              setVoidingId(null);
                              setConfirmVoidId(null);
                            }
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg bg-[#B45309] text-white text-[11px] font-semibold"
                        >
                          {voidingId === sale.id ? "..." : "Confirmar"}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmVoidId(sale.id)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] text-[11px] font-medium text-[#92400E]"
                        >
                          Anular
                        </button>
                      ))}

                    <button
                      type="button"
                      onClick={() => {
                        setRestoreStockOnDelete(sale.stockUpdated && !isVoided);
                        setDeleteTarget(sale);
                      }}
                      className="min-h-[34px] px-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2]/60 text-[11px] font-medium text-[#B91C1C] inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Eliminar</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Edit Sale Modal */}
      {editingSale && (
        <PosEditSaleModal
          sale={editingSale}
          onSave={onUpdateSale}
          onClose={() => setEditingSale(null)}
        />
      )}

      {/* Ticket Preview + ESC/POS Print + WhatsApp Modal */}
      {previewSale && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#FAF8F5] w-full sm:max-w-lg max-h-[92vh] rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden flex flex-col">
            <div className="px-5 py-3.5 bg-white border-b border-[#E6DFD5] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#171412]">
                Comprobante {formatTicketNumber(previewSale.ticketNumber)}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewSale(null)}
                className="p-1.5 rounded-lg text-[#6E655F] hover:bg-[#FAF8F5]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 bg-[#EFECE6]">
              <ThermalReceiptPreview
                sale={previewSale}
                template={ticketTemplate}
              />
            </div>
            <div className="px-5 py-4 bg-white border-t border-[#E6DFD5] flex flex-col gap-3">
              {waPromptOpen && (
                <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/60 p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#065F46]">
                      Enviar por WhatsApp
                    </span>
                    <div className="inline-flex gap-1 p-0.5 bg-white border border-[#A7F3D0] rounded-lg">
                      <button
                        type="button"
                        onClick={() => setWaFormat("png")}
                        className={`px-2 py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 ${
                          waFormat === "png"
                            ? "bg-[#065F46] text-white"
                            : "text-[#065F46]"
                        }`}
                      >
                        <ImageIcon className="w-3 h-3" />
                        Imagen
                      </button>
                      <button
                        type="button"
                        onClick={() => setWaFormat("pdf")}
                        className={`px-2 py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 ${
                          waFormat === "pdf"
                            ? "bg-[#065F46] text-white"
                            : "text-[#065F46]"
                        }`}
                      >
                        <FileText className="w-3 h-3" />
                        PDF
                      </button>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      ref={waInputRef}
                      type="tel"
                      value={waPhoneInput}
                      onChange={(e) => setWaPhoneInput(e.target.value)}
                      placeholder="N° celular del cliente"
                      className="flex-1 min-h-[38px] px-3 rounded-lg border border-[#A7F3D0] bg-white text-xs font-mono"
                    />
                    {normalizedPhone.length >= 8 && (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          void handleDownloadTicketFile(previewSale, waFormat);
                          setWaFeedback(
                            `Se descargó el archivo ${waFormat.toUpperCase()} para adjuntar en WhatsApp.`
                          );
                        }}
                        className="min-h-[38px] px-3 rounded-lg bg-[#065F46] text-white text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>Enviar</span>
                      </a>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => void handleDownloadTicketFile(previewSale, "png")}
                      className="px-2 py-1 rounded border border-[#A7F3D0] bg-white text-[#065F46] inline-flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" /> PNG
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadTicketFile(previewSale, "pdf")}
                      className="px-2 py-1 rounded border border-[#A7F3D0] bg-white text-[#065F46] inline-flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" /> PDF
                    </button>
                    {waFeedback && <span className="text-[#065F46]">{waFeedback}</span>}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onTriggerSystemPrint(previewSale)}
                  className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <Printer className="w-4 h-4" />
                  <span>Imprimir ESC/POS ({ticketTemplate.paperWidthMm}mm)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWaPromptOpen((v) => !v);
                    window.requestAnimationFrame(() => waInputRef.current?.focus());
                  }}
                  className="min-h-[42px] px-3.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Smartphone className="w-4 h-4" />
                  <span>WhatsApp</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Sale Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-[#E6DFD5] flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#171412]">
                Eliminar cobro {formatTicketNumber(deleteTarget.ticketNumber)}
              </h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1.5 rounded-lg text-[#6E655F]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 flex flex-col gap-3 text-xs">
              <p>
                Total: <strong>{formatARS(deleteTarget.total)}</strong> ·{" "}
                {deleteTarget.paymentMethod}
              </p>
              {computeStockRestorationsForSale(deleteTarget).length > 0 && (
                <label className="flex items-start gap-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={restoreStockOnDelete}
                    onChange={(e) => setRestoreStockOnDelete(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#7A1C2E]"
                  />
                  <span>Devolver botellas al stock del inventario</span>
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
                    const rest = restoreStockOnDelete
                      ? computeStockRestorationsForSale(deleteTarget)
                      : [];
                    await onDeleteSale(deleteTarget.id, rest);
                    setDeleteTarget(null);
                  } finally {
                    setDeletingId(null);
                  }
                }}
                className="min-h-[40px] px-4 rounded-xl bg-[#B91C1C] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                {deletingId === deleteTarget.id ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Eliminar</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fiscal Invoice QR + CAE Preview Modal */}
      {previewArcaInvoice && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#FAF8F5] w-full sm:max-w-lg max-h-[92vh] rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden flex flex-col">
            <div className="px-5 py-3.5 bg-white border-b border-[#E6DFD5] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[#171412]">
                  {previewArcaInvoice.isCreditNote ? "Nota de Crédito" : "Factura"}{" "}
                  {previewArcaInvoice.cbteLetra} {previewArcaInvoice.cbteFormatted}
                </h3>
                <p className="text-[11px] text-emerald-700 font-mono">
                  CAE {previewArcaInvoice.cae} · Vto {previewArcaInvoice.caeFchVto}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewArcaInvoice(null)}
                className="p-1.5 rounded-lg text-[#6E655F] hover:bg-[#FAF8F5]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 bg-[#EFECE6]">
              <ThermalReceiptPreview
                arcaInvoice={previewArcaInvoice}
                arcaConfig={arcaConfig}
                template={ticketTemplate}
              />
            </div>
            <div className="px-5 py-4 bg-white border-t border-[#E6DFD5] flex flex-col gap-3">
              {waPromptOpen && (
                <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/60 p-3 flex flex-col gap-2">
                  <div className="flex gap-2">
                    <input
                      ref={waInputRef}
                      type="tel"
                      value={waPhoneInput}
                      onChange={(e) => setWaPhoneInput(e.target.value)}
                      placeholder="N° celular del cliente"
                      className="flex-1 min-h-[38px] px-3 rounded-lg border border-[#A7F3D0] bg-white text-xs font-mono"
                    />
                    {normalizedPhone.length >= 8 && (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          void handleDownloadArcaFile(previewArcaInvoice, "pdf_a4");
                          setWaFeedback(
                            "Se descargó el PDF AFIP para adjuntar en WhatsApp."
                          );
                        }}
                        className="min-h-[38px] px-3 rounded-lg bg-[#065F46] text-white text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>Enviar</span>
                      </a>
                    )}
                  </div>
                  {waFeedback && (
                    <span className="text-[11px] text-[#065F46]">{waFeedback}</span>
                  )}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void handleDownloadArcaFile(previewArcaInvoice, "pdf_ticket")
                  }
                  className="flex-1 min-h-[42px] px-3 rounded-xl bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <Download className="w-4 h-4" />
                  <span>Ticket {ticketTemplate.paperWidthMm}mm</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleDownloadArcaFile(previewArcaInvoice, "pdf_a4")
                  }
                  className="min-h-[42px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white text-[#171412] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <FileText className="w-4 h-4 text-[#7A1C2E]" />
                  <span>PDF A4</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleDownloadArcaFile(previewArcaInvoice, "png")
                  }
                  className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-[#171412] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <ImageIcon className="w-4 h-4 text-[#7A1C2E]" />
                  <span>PNG</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWaPromptOpen((v) => !v);
                    window.requestAnimationFrame(() => waInputRef.current?.focus());
                  }}
                  className="min-h-[42px] px-3.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Smartphone className="w-4 h-4" />
                  <span>WhatsApp</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cash Shift & Arqueos Modal */}
      <CashShiftModal
        isOpen={showCashShiftModal}
        onClose={() => setShowCashShiftModal(false)}
        tenantUid={tenantUid}
        defaultOperatorName={operatorName}
        sales={sales}
        arcaInvoices={arcaInvoices}
        isFiscal={effectiveCashShiftScope === "fiscal"}
        scopeSwitcher={
          ledgerMode === "combined"
            ? {
                value: effectiveCashShiftScope,
                onChange: setCashShiftScopeChoice,
              }
            : undefined
        }
        ticketTemplate={ticketTemplate}
        activeShift={
          effectiveCashShiftScope === "fiscal"
            ? activeArcaCashShift
            : activeCashShift
        }
        shiftsHistory={
          effectiveCashShiftScope === "fiscal"
            ? arcaCashShiftsHistory
            : cashShiftsHistory
        }
        canDeleteHistory={canDeleteShiftHistory}
        onOpenShift={
          effectiveCashShiftScope === "fiscal" ? onOpenArcaCashShift : onOpenCashShift
        }
        onRecordMovement={
          effectiveCashShiftScope === "fiscal"
            ? onRecordArcaCashMovement
            : onRecordCashMovement
        }
        onCloseShift={
          effectiveCashShiftScope === "fiscal"
            ? onCloseArcaCashShift
            : onCloseCashShift
        }
        onDeleteShift={
          effectiveCashShiftScope === "fiscal"
            ? onDeleteArcaCashShift
            : onDeleteCashShift
        }
      />
    </div>
  );
}
