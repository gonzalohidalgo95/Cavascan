import React, { useId, useMemo, useState } from "react";
import {
  Banknote,
  CheckCircle2,
  AlertTriangle,
  History,
  Plus,
  Minus,
  Printer,
  X,
  Clock,
  User,
  Trash2,
  ArrowDownLeft,
  ArrowUpRight,
  Calculator,
  ShieldCheck,
  Coins,
} from "lucide-react";
import type {
  CashDenominationBreakdown,
  CashMovementType,
  CashShift,
} from "../types/cashShift";
import type { PosSale, PosTicketTemplate } from "../types/wine";
import { formatARS } from "../lib/storage";
import {
  AR_DENOMINATIONS,
  calculateDenominationsTotal,
  calculateUnifiedShiftLiveMetrics,
  closeCashShift,
  deleteHistoricalShift,
  loadActiveShift,
  loadShiftsHistory,
  openCashShift,
  recordCashMovement,
} from "../lib/cashShiftStore";
import type { ArcaInvoiceRecord } from "../types/arca";

interface CashShiftModalProps {
  isOpen: boolean;
  onClose: () => void;
  tenantUid: string;
  defaultOperatorName: string;
  sales: PosSale[];
  arcaInvoices?: ArcaInvoiceRecord[];
  isFiscal?: boolean;
  ledgerMode?: "fiscal" | "non_fiscal" | "combined";
  scopeSwitcher?: {
    value: "fiscal" | "non_fiscal" | "combined";
    onChange: (next: "fiscal" | "non_fiscal" | "combined") => void;
  };
  ticketTemplate: PosTicketTemplate;
  onShiftStateChanged?: () => void;
  activeShift?: CashShift | null;
  shiftsHistory?: CashShift[];
  canDeleteHistory?: boolean;
  onOpenShift?: (params: {
    shiftName: string;
    operatorName: string;
    openingCash: number;
    openingNotes?: string;
  }) => Promise<CashShift> | CashShift;
  onRecordMovement?: (params: {
    type: CashMovementType;
    amount: number;
    reason: string;
    operatorName: string;
  }) => Promise<CashShift | null> | CashShift | null;
  onCloseShift?: (params: {
    countedCash: number;
    closingNotes?: string;
    denominationBreakdown?: CashDenominationBreakdown;
  }) => Promise<CashShift | null> | CashShift | null;
  onDeleteShift?: (shiftId: string) => Promise<void> | void;
}

type TabType = "current" | "movement" | "history" | "ticket";

export default function CashShiftModal({
  isOpen,
  onClose,
  tenantUid,
  defaultOperatorName,
  sales,
  arcaInvoices = [],
  isFiscal = false,
  ledgerMode,
  scopeSwitcher,
  ticketTemplate,
  onShiftStateChanged,
  activeShift: controlledActiveShift,
  shiftsHistory: controlledShiftsHistory,
  canDeleteHistory = true,
  onOpenShift,
  onRecordMovement,
  onCloseShift,
  onDeleteShift,
}: CashShiftModalProps) {
  const openingShiftNameId = useId();
  const openingOperatorId = useId();
  const openingCashAmountId = useId();
  const openingNotesId = useId();
  const movTypeId = useId();
  const movAmountId = useId();
  const movReasonId = useId();
  const movOperatorId = useId();
  const countDirectId = useId();
  const closingNotesId = useId();

  const [activeTab, setActiveTab] = useState<TabType>("current");
  const [localActiveShift, setLocalActiveShift] = useState<CashShift | null>(() =>
    loadActiveShift(tenantUid)
  );
  const [localShiftsHistory, setLocalShiftsHistory] = useState<CashShift[]>(() =>
    loadShiftsHistory(tenantUid)
  );

  const isControlledActive = controlledActiveShift !== undefined;
  const activeShift = isControlledActive ? controlledActiveShift : localActiveShift;
  const shiftsHistory =
    controlledShiftsHistory !== undefined ? controlledShiftsHistory : localShiftsHistory;

  // Open Shift Form State
  const [openShiftName, setOpenShiftName] = useState("Turno General");
  const [openOperatorName, setOpenOperatorName] = useState(
    defaultOperatorName || "Cajero"
  );
  const [openCashAmount, setOpenCashAmount] = useState<string>("0");
  const [openNotes, setOpenNotes] = useState("");
  const [busyAction, setBusyAction] = useState(false);

  // Cash Movement Form State
  const [movType, setMovType] = useState<CashMovementType>("cash_out");
  const [movAmount, setMovAmount] = useState<string>("");
  const [movReason, setMovReason] = useState<string>("");
  const [movOperator, setMovOperator] = useState<string>(
    defaultOperatorName || "Cajero"
  );
  const [movSuccessMsg, setMovSuccessMsg] = useState<string | null>(null);

  // Close Shift & Arqueo State
  const [isClosingShift, setIsClosingShift] = useState(false);
  const [countMode, setCountMode] = useState<"direct" | "denominations">(
    "direct"
  );
  const [directCountedStr, setDirectCountedStr] = useState<string>("");
  const [denominations, setDenominations] = useState<CashDenominationBreakdown>(
    {}
  );
  const [closingNotes, setClosingNotes] = useState<string>("");
  const [viewingShiftForTicket, setViewingShiftForTicket] =
    useState<CashShift | null>(null);
  const [confirmDeleteShiftId, setConfirmDeleteShiftId] = useState<string | null>(null);

  // Refresh active shift & history on open
  React.useEffect(() => {
    if (isOpen) {
      if (!isControlledActive) {
        setLocalActiveShift(loadActiveShift(tenantUid));
      }
      if (controlledShiftsHistory === undefined) {
        setLocalShiftsHistory(loadShiftsHistory(tenantUid));
      }
      setOpenOperatorName(defaultOperatorName || "Cajero");
      setMovOperator(defaultOperatorName || "Cajero");
      setIsClosingShift(false);
      setMovSuccessMsg(null);
      setConfirmDeleteShiftId(null);
    }
  }, [controlledShiftsHistory, defaultOperatorName, isControlledActive, isOpen, tenantUid]);

  const effectiveLedgerMode = ledgerMode || (isFiscal ? "fiscal" : "non_fiscal");

  // Live Metrics for active shift based on ledgerMode
  const liveMetrics = useMemo(() => {
    if (!activeShift) return null;
    return calculateUnifiedShiftLiveMetrics(
      activeShift,
      sales,
      arcaInvoices,
      effectiveLedgerMode
    );
  }, [activeShift, arcaInvoices, effectiveLedgerMode, sales]);

  // Effective counted cash in closing screen
  const computedCountedCash = useMemo(() => {
    if (countMode === "denominations") {
      return calculateDenominationsTotal(denominations);
    }
    const val = parseFloat(directCountedStr.replace(/[^0-9.]/g, ""));
    return Number.isFinite(val) && val >= 0 ? val : 0;
  }, [countMode, directCountedStr, denominations]);

  const difference = useMemo(() => {
    if (!liveMetrics) return 0;
    return Math.round((computedCountedCash - liveMetrics.expectedCash) * 100) / 100;
  }, [computedCountedCash, liveMetrics]);

  if (!isOpen) return null;

  const handleOpenShiftSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction || activeShift) return;
    const initialAmt = parseFloat(openCashAmount.replace(/[^0-9.]/g, "")) || 0;
    setBusyAction(true);
    try {
      if (onOpenShift) {
        const opened = await onOpenShift({
          shiftName: openShiftName.trim() || "Turno General",
          operatorName: openOperatorName.trim() || defaultOperatorName || "Cajero",
          openingCash: initialAmt,
          openingNotes: openNotes.trim() || undefined,
        });
        if (!isControlledActive) {
          setLocalActiveShift(opened);
        }
      } else {
        const newShift = openCashShift({
          tenantUid,
          shiftName: openShiftName.trim() || "Turno General",
          operatorName: openOperatorName.trim() || defaultOperatorName || "Cajero",
          openingCash: initialAmt,
          openingNotes: openNotes.trim() || undefined,
        });
        setLocalActiveShift(newShift);
      }
      setIsClosingShift(false);
      onShiftStateChanged?.();
    } finally {
      setBusyAction(false);
    }
  };

  const handleRecordMovementSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction) return;
    const amt = parseFloat(movAmount.replace(/[^0-9.]/g, "")) || 0;
    if (amt <= 0) return;

    setBusyAction(true);
    try {
      let updatedShift: CashShift | null = null;
      if (onRecordMovement) {
        updatedShift = await onRecordMovement({
          type: movType,
          amount: amt,
          reason: movReason.trim(),
          operatorName: movOperator.trim() || defaultOperatorName || "Cajero",
        });
        if (updatedShift && !isControlledActive) {
          setLocalActiveShift(updatedShift);
        }
      } else {
        const res = recordCashMovement(tenantUid, {
          type: movType,
          amount: amt,
          reason: movReason.trim(),
          operatorName: movOperator.trim() || defaultOperatorName || "Cajero",
        });
        if (res) {
          updatedShift = res.shift;
          setLocalActiveShift(res.shift);
        }
      }

      if (updatedShift) {
        setMovAmount("");
        setMovReason("");
        setMovSuccessMsg(
          `Movimiento de ${formatARS(amt)} registrado exitosamente.`
        );
        setTimeout(() => setMovSuccessMsg(null), 3000);
        onShiftStateChanged?.();
        setActiveTab("current");
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleCloseShiftConfirm = async () => {
    if (!activeShift || busyAction) return;
    setBusyAction(true);
    try {
      let closed: CashShift | null = null;
      if (onCloseShift) {
        closed = await onCloseShift({
          countedCash: computedCountedCash,
          closingNotes,
          denominationBreakdown:
            countMode === "denominations" ? denominations : undefined,
        });
      } else {
        closed = closeCashShift({
          tenantUid,
          countedCash: computedCountedCash,
          closingNotes,
          denominationBreakdown:
            countMode === "denominations" ? denominations : undefined,
          currentSales: sales,
        });
      }

      if (closed) {
        if (!isControlledActive) {
          setLocalActiveShift(null);
        }
        if (controlledShiftsHistory === undefined) {
          setLocalShiftsHistory(loadShiftsHistory(tenantUid));
        }
        setIsClosingShift(false);
        setViewingShiftForTicket(closed);
        setActiveTab("ticket");
        onShiftStateChanged?.();
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteHistoryConfirmed = async (shiftId: string) => {
    if (!canDeleteHistory || busyAction) return;
    setBusyAction(true);
    try {
      if (onDeleteShift) {
        await onDeleteShift(shiftId);
      } else {
        deleteHistoricalShift(tenantUid, shiftId);
        setLocalShiftsHistory(loadShiftsHistory(tenantUid));
      }
      setConfirmDeleteShiftId(null);
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cash-shift-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto"
    >
      <div className="relative w-full max-w-4xl bg-white rounded-2xl shadow-2xl border border-[#E6DFD5] flex flex-col max-h-[92vh] overflow-hidden my-auto animate-in fade-in zoom-in-95 duration-200">
        {/* Top Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E6DFD5] bg-[#FAF8F5]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 flex items-center justify-center text-[#7A1C2E]">
              <Banknote className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="cash-shift-modal-title"
                  className="text-base sm:text-lg font-bold text-[#171412]"
                >
                  {effectiveLedgerMode === "fiscal"
                    ? "Caja y Arqueo · Modo Fiscal (Alt+B)"
                    : effectiveLedgerMode === "combined"
                      ? "Caja y Arqueo · Modo Consolidado (Alt+T)"
                      : "Caja y Arqueo · Modo No Fiscal (Alt+N)"}
                </h2>
                <span className="text-[11px] font-medium bg-[#E6DFD5] text-[#57534E] px-2 py-0.5 rounded-full">
                  Opcional
                </span>
                {activeShift && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Turno Abierto
                  </span>
                )}
              </div>
              <p className="text-xs text-[#6E655F]">
                {effectiveLedgerMode === "fiscal"
                  ? "Arqueo exclusivo de facturación AFIP/ARCA según atajo Alt+B."
                  : effectiveLedgerMode === "combined"
                    ? "Arqueo consolidado (No Fiscal + Fiscal) según atajo Alt+T."
                    : "Arqueo de ventas no fiscales según atajo Alt+N."}
              </p>
              {scopeSwitcher && (
                <div className="mt-2 inline-flex items-center p-0.5 rounded-xl bg-white border border-[#E6DFD5] gap-1">
                  <button
                    type="button"
                    onClick={() => scopeSwitcher.onChange("non_fiscal")}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                      scopeSwitcher.value === "non_fiscal"
                        ? "bg-[#7A1C2E] text-white"
                        : "text-[#6E655F] hover:text-[#171412]"
                    }`}
                  >
                    No Fiscal (Alt+N)
                  </button>
                  <button
                    type="button"
                    onClick={() => scopeSwitcher.onChange("fiscal")}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                      scopeSwitcher.value === "fiscal"
                        ? "bg-emerald-700 text-white"
                        : "text-[#6E655F] hover:text-[#171412]"
                    }`}
                  >
                    Fiscal AFIP (Alt+B)
                  </button>
                  <button
                    type="button"
                    onClick={() => scopeSwitcher.onChange("combined")}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                      scopeSwitcher.value === "combined"
                        ? "bg-purple-700 text-white"
                        : "text-[#6E655F] hover:text-[#171412]"
                    }`}
                  >
                    Combinado (Alt+T)
                  </button>
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#6E655F] hover:bg-[#E6DFD5]/50 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center px-5 pt-3 border-b border-[#E6DFD5] bg-white gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => {
              setActiveTab("current");
              setIsClosingShift(false);
            }}
            className={`pb-2.5 px-3 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
              activeTab === "current"
                ? "border-[#7A1C2E] text-[#7A1C2E]"
                : "border-transparent text-[#6E655F] hover:text-[#171412]"
            }`}
          >
            <Banknote className="w-4 h-4" />
            <span>Turno Actual</span>
            {activeShift && (
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
            )}
          </button>

          {activeShift && (
            <button
              type="button"
              onClick={() => {
                setActiveTab("movement");
                setIsClosingShift(false);
              }}
              className={`pb-2.5 px-3 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                activeTab === "movement"
                  ? "border-[#7A1C2E] text-[#7A1C2E]"
                  : "border-transparent text-[#6E655F] hover:text-[#171412]"
              }`}
            >
              <Plus className="w-4 h-4 text-emerald-600" />
              <span>Entrada / Retiro</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setActiveTab("history");
              setIsClosingShift(false);
            }}
            className={`pb-2.5 px-3 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
              activeTab === "history"
                ? "border-[#7A1C2E] text-[#7A1C2E]"
                : "border-transparent text-[#6E655F] hover:text-[#171412]"
            }`}
          >
            <History className="w-4 h-4" />
            <span>Historial ({shiftsHistory.length})</span>
          </button>

          {viewingShiftForTicket && (
            <button
              type="button"
              onClick={() => setActiveTab("ticket")}
              className={`pb-2.5 px-3 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                activeTab === "ticket"
                  ? "border-[#7A1C2E] text-[#7A1C2E]"
                  : "border-transparent text-[#6E655F] hover:text-[#171412]"
              }`}
            >
              <Printer className="w-4 h-4" />
              <span>Comprobante de Arqueo</span>
            </button>
          )}
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-[#FAF8F5]/30">
          {/* TAB 1: CURRENT SHIFT */}
          {activeTab === "current" && (
            <>
              {/* Case A: No shift is currently open */}
              {!activeShift && (
                <div className="space-y-4">
                  {/* Non-blocking disclaimer */}
                  <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs sm:text-sm flex items-start gap-3">
                    <ShieldCheck className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-amber-950">
                        El arqueo de turno es 100% opcional y no bloquea tus ventas.
                      </p>
                      <p className="text-amber-800 text-xs mt-0.5">
                        Podés cobrar libremente en el mostrador sin abrir ningún turno. Si querés registrar un fondo inicial en efectivo y controlar al final del día o de la jornada lo recaudado contra lo contado, abrí un turno a continuación.
                      </p>
                    </div>
                  </div>

                  <form
                    onSubmit={handleOpenShiftSubmit}
                    className="p-5 bg-white rounded-xl border border-[#E6DFD5] space-y-4"
                  >
                    <h3 className="text-sm font-bold uppercase tracking-wider text-[#7A1C2E]">
                      Iniciar Nuevo Turno de Caja
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label
                          htmlFor={openingShiftNameId}
                          className="block text-xs font-semibold text-[#57534E] mb-1"
                        >
                          Nombre del Turno
                        </label>
                        <input
                          id={openingShiftNameId}
                          type="text"
                          value={openShiftName}
                          onChange={(e) => setOpenShiftName(e.target.value)}
                          placeholder="Ej. Turno Mañana / Caja 1"
                          required
                          className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#7A1C2E]/30"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={openingOperatorId}
                          className="block text-xs font-semibold text-[#57534E] mb-1"
                        >
                          Cajero / Responsable
                        </label>
                        <input
                          id={openingOperatorId}
                          type="text"
                          value={openOperatorName}
                          onChange={(e) => setOpenOperatorName(e.target.value)}
                          placeholder="Nombre del operador"
                          required
                          className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#7A1C2E]/30"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor={openingCashAmountId}
                        className="block text-xs font-semibold text-[#57534E] mb-1"
                      >
                        Fondo de Caja Inicial (Efectivo para cambio)
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-2.5 text-sm font-bold text-[#8C7E72]">
                          $
                        </span>
                        <input
                          id={openingCashAmountId}
                          type="number"
                          step="any"
                          min="0"
                          value={openCashAmount}
                          onChange={(e) => setOpenCashAmount(e.target.value)}
                          placeholder="0"
                          className="w-full pl-7 pr-3 py-2 text-sm font-mono font-bold text-[#171412] rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#7A1C2E]/30"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-2">
                        <span className="text-[11px] text-[#8C7E72]">
                          Sugerencias rápidas:
                        </span>
                        {[0, 5000, 10000, 20000, 50000].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setOpenCashAmount(String(preset))}
                            className="px-2 py-0.5 text-[11px] font-mono rounded-md border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[#57534E]"
                          >
                            ${preset.toLocaleString("es-AR")}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor={openingNotesId}
                        className="block text-xs font-semibold text-[#57534E] mb-1"
                      >
                        Notas u Observaciones (Opcional)
                      </label>
                      <input
                        id={openingNotesId}
                        type="text"
                        value={openNotes}
                        onChange={(e) => setOpenNotes(e.target.value)}
                        placeholder="Ej. Billetes chicos de cambio dejados por turno anterior"
                        className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#7A1C2E]/30"
                      />
                    </div>

                    <div className="pt-2 flex justify-end">
                      <button
                        type="submit"
                        className="px-5 py-2.5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs sm:text-sm font-semibold transition-colors shadow-xs inline-flex items-center gap-2"
                      >
                        <Banknote className="w-4 h-4" />
                        <span>Abrir Turno de Caja</span>
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* Case B: A shift IS open & NOT in closing screen */}
              {activeShift && liveMetrics && !isClosingShift && (
                <div className="space-y-5">
                  {/* Shift Info Banner */}
                  <div className="p-4 bg-white rounded-xl border border-[#E6DFD5] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center font-bold">
                        <Clock className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-[#171412]">
                            {activeShift.shiftName}
                          </span>
                          <span className="text-xs text-[#8C7E72]">·</span>
                          <span className="text-xs font-medium text-[#57534E] inline-flex items-center gap-1">
                            <User className="w-3.5 h-3.5 text-[#8C7E72]" />
                            {activeShift.operatorName}
                          </span>
                        </div>
                        <p className="text-xs text-[#8C7E72]">
                          Abierto:{" "}
                          {new Date(activeShift.openedAt).toLocaleString("es-AR", {
                            dateStyle: "short",
                            timeStyle: "short",
                          })}
                          {activeShift.openingNotes && ` · "${activeShift.openingNotes}"`}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveTab("movement")}
                        className="px-3 py-1.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Movimiento de caja</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDirectCountedStr(String(liveMetrics.expectedCash));
                          setIsClosingShift(true);
                        }}
                        className="px-3.5 py-1.5 rounded-lg bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shadow-xs"
                      >
                        <Calculator className="w-3.5 h-3.5" />
                        <span>Arqueo y Cierre</span>
                      </button>
                    </div>
                  </div>

                  {/* 4 Essential Stat Cards */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="p-3.5 bg-white rounded-xl border border-[#E6DFD5]">
                      <span className="text-[11px] font-semibold text-[#8C7E72] uppercase tracking-wider block">
                        Fondo Inicial
                      </span>
                      <p className="text-lg font-mono font-bold text-[#171412] tabular-nums mt-0.5">
                        {formatARS(activeShift.openingCash)}
                      </p>
                      <span className="text-[11px] text-[#8C7E72]">
                        Al inicio del turno
                      </span>
                    </div>

                    <div className="p-3.5 bg-white rounded-xl border border-[#E6DFD5]">
                      <span className="text-[11px] font-semibold text-[#8C7E72] uppercase tracking-wider block">
                        Ventas Efectivo
                      </span>
                      <p className="text-lg font-mono font-bold text-[#1E6B43] tabular-nums mt-0.5">
                        +{formatARS(liveMetrics.summary.cash)}
                      </p>
                      <span className="text-[11px] text-[#8C7E72]">
                        {liveMetrics.summary.cashSalesCount} ticket(s) con efectivo
                      </span>
                    </div>

                    <div className="p-3.5 bg-white rounded-xl border border-[#E6DFD5]">
                      <span className="text-[11px] font-semibold text-[#8C7E72] uppercase tracking-wider block">
                        Movimientos Caja
                      </span>
                      <p
                        className={`text-lg font-mono font-bold tabular-nums mt-0.5 ${
                          liveMetrics.netMovements >= 0
                            ? "text-[#1E6B43]"
                            : "text-[#B91C1C]"
                        }`}
                      >
                        {liveMetrics.netMovements >= 0 ? "+" : ""}
                        {formatARS(liveMetrics.netMovements)}
                      </p>
                      <span className="text-[11px] text-[#8C7E72]">
                        +{formatARS(liveMetrics.totalCashIn)} / -{formatARS(liveMetrics.totalCashOut)}
                      </span>
                    </div>

                    <div className="p-3.5 rounded-xl border-2 border-emerald-500 bg-emerald-50/60 shadow-xs">
                      <span className="text-[11px] font-bold text-emerald-900 uppercase tracking-wider block">
                        Efectivo Esperado
                      </span>
                      <p className="text-xl font-mono font-black text-emerald-900 tabular-nums mt-0.5">
                        {formatARS(liveMetrics.expectedCash)}
                      </p>
                      <span className="text-[11px] font-medium text-emerald-700">
                        Total que debe haber en cajón
                      </span>
                    </div>
                  </div>

                  {/* Other Payment Methods Summary (Audit) */}
                  <div className="p-4 bg-white rounded-xl border border-[#E6DFD5] space-y-2">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-[#57534E] uppercase tracking-wider">
                        Ventas del Turno por Otros Medios de Pago
                      </h4>
                      <span className="text-xs font-mono font-bold text-[#7A1C2E]">
                        Total Facturado: {formatARS(liveMetrics.summary.totalSales)} ({liveMetrics.summary.salesCount} ventas)
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                      <div className="p-2 bg-[#FAF8F5] rounded-lg border border-[#E6DFD5]">
                        <span className="text-[#8C7E72] block text-[11px]">Transferencia</span>
                        <span className="font-mono font-bold text-[#171412]">
                          {formatARS(liveMetrics.summary.transfer)}
                        </span>
                      </div>
                      <div className="p-2 bg-[#FAF8F5] rounded-lg border border-[#E6DFD5]">
                        <span className="text-[#8C7E72] block text-[11px]">QR / Billeteras</span>
                        <span className="font-mono font-bold text-[#171412]">
                          {formatARS(liveMetrics.summary.qr)}
                        </span>
                      </div>
                      <div className="p-2 bg-[#FAF8F5] rounded-lg border border-[#E6DFD5]">
                        <span className="text-[#8C7E72] block text-[11px]">Posnet Débito</span>
                        <span className="font-mono font-bold text-[#171412]">
                          {formatARS(liveMetrics.summary.debit)}
                        </span>
                      </div>
                      <div className="p-2 bg-[#FAF8F5] rounded-lg border border-[#E6DFD5]">
                        <span className="text-[#8C7E72] block text-[11px]">Posnet Crédito</span>
                        <span className="font-mono font-bold text-[#171412]">
                          {formatARS(liveMetrics.summary.credit)}
                        </span>
                      </div>
                      <div className="p-2 bg-[#FAF8F5] rounded-lg border border-[#E6DFD5]">
                        <span className="text-[#8C7E72] block text-[11px]">Cuenta Corriente</span>
                        <span className="font-mono font-bold text-[#171412]">
                          {formatARS(liveMetrics.summary.account)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Cash Movements List */}
                  <div className="p-4 bg-white rounded-xl border border-[#E6DFD5] space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Banknote className="w-4 h-4 text-[#7A1C2E]" />
                        <h4 className="text-xs font-bold text-[#57534E] uppercase tracking-wider">
                          Movimientos de Efectivo en este Turno ({activeShift.movements?.length || 0})
                        </h4>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab("movement")}
                        className="text-xs text-[#7A1C2E] hover:underline font-semibold"
                      >
                        + Nuevo movimiento
                      </button>
                    </div>

                    {(!activeShift.movements || activeShift.movements.length === 0) ? (
                      <p className="text-xs text-[#8C7E72] italic py-2">
                        No se registraron entradas ni retiros manuales durante este turno.
                      </p>
                    ) : (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                        {activeShift.movements.map((m) => (
                          <div
                            key={m.id}
                            className="flex items-center justify-between p-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs"
                          >
                            <div className="flex items-center gap-2.5">
                              {m.type === "cash_in" ? (
                                <span className="p-1 rounded-md bg-emerald-100 text-emerald-800">
                                  <ArrowDownLeft className="w-3.5 h-3.5" />
                                </span>
                              ) : (
                                <span className="p-1 rounded-md bg-rose-100 text-rose-800">
                                  <ArrowUpRight className="w-3.5 h-3.5" />
                                </span>
                              )}
                              <div>
                                <span className="font-semibold text-[#171412]">
                                  {m.reason}
                                </span>
                                <span className="text-[#8C7E72] text-[11px] block">
                                  {new Date(m.createdAt).toLocaleTimeString("es-AR", {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })}{" "}
                                  · {m.operatorName}
                                </span>
                              </div>
                            </div>
                            <span
                              className={`font-mono font-bold ${
                                m.type === "cash_in"
                                  ? "text-emerald-700"
                                  : "text-rose-700"
                              }`}
                            >
                              {m.type === "cash_in" ? "+" : "-"}
                              {formatARS(m.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Arqueo Action CTA */}
                  <div className="p-4 bg-emerald-50/50 border border-emerald-200 rounded-xl flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-emerald-950">
                        ¿Finalizaste tu jornada o turno?
                      </p>
                      <p className="text-xs text-emerald-800">
                        Realizá el arqueo con conteo de dinero físico para calcular sobrantes o faltantes.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDirectCountedStr(String(liveMetrics.expectedCash));
                        setIsClosingShift(true);
                      }}
                      className="px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 shadow-xs transition-colors"
                    >
                      <Calculator className="w-4 h-4" />
                      <span>Iniciar Arqueo y Cierre</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Case C: Shift IS open & actively in closing arqueo screen */}
              {activeShift && liveMetrics && isClosingShift && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-950 flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-bold">
                        Arqueo de Caja · Cierre de {activeShift.shiftName}
                      </h3>
                      <p className="text-xs text-emerald-800">
                        Ingresá el dinero real contado en el cajón para verificar la concordancia con el sistema.
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="text-[11px] text-emerald-800 uppercase font-semibold block">
                        Efectivo Esperado
                      </span>
                      <span className="text-lg font-mono font-black text-emerald-950">
                        {formatARS(liveMetrics.expectedCash)}
                      </span>
                    </div>
                  </div>

                  {/* Counting Mode Picker */}
                  <div className="flex items-center gap-2 border-b border-[#E6DFD5] pb-2">
                    <button
                      type="button"
                      onClick={() => setCountMode("direct")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                        countMode === "direct"
                          ? "bg-[#171412] text-white"
                          : "bg-white border border-[#E6DFD5] text-[#57534E] hover:bg-[#FAF8F5]"
                      }`}
                    >
                      <Banknote className="w-3.5 h-3.5" />
                      <span>Ingreso Directo de Total</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCountMode("denominations")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                        countMode === "denominations"
                          ? "bg-[#171412] text-white"
                          : "bg-white border border-[#E6DFD5] text-[#57534E] hover:bg-[#FAF8F5]"
                      }`}
                    >
                      <Coins className="w-3.5 h-3.5" />
                      <span>Desglose por Billetes (ARS)</span>
                    </button>
                  </div>

                  {/* Mode 1: Direct Count Input */}
                  {countMode === "direct" && (
                    <div className="p-4 bg-white rounded-xl border border-[#E6DFD5] space-y-3">
                      <label
                        htmlFor={countDirectId}
                        className="block text-xs font-bold text-[#57534E] uppercase tracking-wider"
                      >
                        Total de Efectivo Físico Contado en Cajón
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-2.5 text-base font-bold text-[#8C7E72]">
                          $
                        </span>
                        <input
                          id={countDirectId}
                          type="number"
                          step="any"
                          min="0"
                          value={directCountedStr}
                          onChange={(e) => setDirectCountedStr(e.target.value)}
                          placeholder="0"
                          className="w-full pl-8 pr-4 py-2.5 text-lg font-mono font-bold text-[#171412] rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#7A1C2E]/30"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-[#8C7E72]">
                          Llenar con valor esperado:
                        </span>
                        <button
                          type="button"
                          onClick={() => setDirectCountedStr(String(liveMetrics.expectedCash))}
                          className="px-2.5 py-1 text-xs font-mono font-semibold rounded-md border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                        >
                          Caja exacta ({formatARS(liveMetrics.expectedCash)})
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Mode 2: Denomination Breakdown Inputs */}
                  {countMode === "denominations" && (
                    <div className="p-4 bg-white rounded-xl border border-[#E6DFD5] space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#57534E] uppercase tracking-wider">
                          Conteo por Denominación de Billetes
                        </span>
                        <span className="text-xs font-mono font-bold text-[#171412]">
                          Subtotal Contado: {formatARS(computedCountedCash)}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {AR_DENOMINATIONS.map((den) => {
                          const count = denominations[den.key] ?? "";
                          const sub = (Number(count) || 0) * den.value;
                          return (
                            <div
                              key={den.key}
                              className="p-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5]"
                            >
                              <div className="flex items-center justify-between text-xs font-bold text-[#171412] mb-1">
                                <span>{den.label}</span>
                                {sub > 0 && (
                                  <span className="text-[10px] font-mono text-[#1E6B43]">
                                    {formatARS(sub)}
                                  </span>
                                )}
                              </div>
                              <input
                                type="number"
                                min="0"
                                placeholder="0 un."
                                value={count}
                                onChange={(e) => {
                                  const val = parseInt(e.target.value, 10);
                                  setDenominations((prev) => ({
                                    ...prev,
                                    [den.key]: Number.isFinite(val) && val >= 0 ? val : 0,
                                  }));
                                }}
                                className="w-full px-2 py-1 text-xs font-mono font-semibold text-center rounded border border-[#E6DFD5] bg-white focus:outline-hidden"
                              />
                            </div>
                          );
                        })}

                        {/* Monedas u otros */}
                        <div className="p-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5]">
                          <div className="flex items-center justify-between text-xs font-bold text-[#171412] mb-1">
                            <span>Monedas / Varios</span>
                          </div>
                          <input
                            type="number"
                            min="0"
                            placeholder="$ Monto"
                            value={denominations.coins ?? ""}
                            onChange={(e) => {
                              const val = parseFloat(e.target.value);
                              setDenominations((prev) => ({
                                ...prev,
                                coins: Number.isFinite(val) && val >= 0 ? val : 0,
                              }));
                            }}
                            className="w-full px-2 py-1 text-xs font-mono font-semibold text-center rounded border border-[#E6DFD5] bg-white focus:outline-hidden"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Arqueo Comparison & Difference Analysis Box */}
                  <div
                    className={`p-4 rounded-xl border flex flex-col sm:flex-row items-center justify-between gap-3 ${
                      difference === 0
                        ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                        : difference > 0
                          ? "border-blue-300 bg-blue-50 text-blue-900"
                          : "border-rose-300 bg-rose-50 text-rose-900"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      {difference === 0 ? (
                        <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertTriangle
                          className={`w-6 h-6 shrink-0 ${
                            difference > 0 ? "text-blue-600" : "text-rose-600"
                          }`}
                        />
                      )}
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wider">
                          Resultado del Arqueo
                        </p>
                        <p className="text-base font-bold">
                          {difference === 0 && "Caja Cuadrada Exacta (Sin diferencias)"}
                          {difference > 0 && `Sobrante de Caja: +${formatARS(difference)}`}
                          {difference < 0 && `Faltante de Caja: -${formatARS(Math.abs(difference))}`}
                        </p>
                        <p className="text-xs opacity-80">
                          Esperado: {formatARS(liveMetrics.expectedCash)} · Contado:{" "}
                          {formatARS(computedCountedCash)}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-2xl font-mono font-black tabular-nums">
                        {difference >= 0 ? "+" : ""}
                        {formatARS(difference)}
                      </span>
                    </div>
                  </div>

                  {/* Closing Notes */}
                  <div>
                    <label
                      htmlFor={closingNotesId}
                      className="block text-xs font-semibold text-[#57534E] mb-1"
                    >
                      Observaciones de Cierre (Opcional)
                    </label>
                    <textarea
                      id={closingNotesId}
                      value={closingNotes}
                      onChange={(e) => setClosingNotes(e.target.value)}
                      rows={2}
                      placeholder="Ej. Diferencia atribuida a redondeo de propina o cambio chico..."
                      className="w-full px-3 py-2 text-xs rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] focus:bg-white focus:outline-hidden"
                    />
                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setIsClosingShift(false)}
                      className="px-4 py-2 text-xs font-semibold text-[#57534E] hover:text-[#171412] hover:bg-[#FAF8F5] rounded-xl border border-[#E6DFD5] transition-colors"
                    >
                      Volver sin cerrar
                    </button>
                    <button
                      type="button"
                      onClick={handleCloseShiftConfirm}
                      className="px-5 py-2.5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 shadow-xs transition-colors"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Confirmar Arqueo y Cerrar Turno</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {/* TAB 2: CASH MOVEMENTS (IN / OUT) */}
          {activeTab === "movement" && (
            <div className="space-y-4">
              {movSuccessMsg && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>{movSuccessMsg}</span>
                </div>
              )}

              <form
                onSubmit={handleRecordMovementSubmit}
                className="p-5 bg-white rounded-xl border border-[#E6DFD5] space-y-4"
              >
                <h3 className="text-sm font-bold uppercase tracking-wider text-[#7A1C2E]">
                  Registrar Movimiento de Efectivo en Caja
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor={movTypeId}
                      className="block text-xs font-semibold text-[#57534E] mb-1"
                    >
                      Tipo de Movimiento
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setMovType("cash_out")}
                        className={`py-2 px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 border transition-colors ${
                          movType === "cash_out"
                            ? "border-rose-500 bg-rose-50 text-rose-800"
                            : "border-[#E6DFD5] bg-white text-[#57534E] hover:bg-[#FAF8F5]"
                        }`}
                      >
                        <Minus className="w-3.5 h-3.5" />
                        <span>Retiro / Salida</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMovType("cash_in")}
                        className={`py-2 px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 border transition-colors ${
                          movType === "cash_in"
                            ? "border-emerald-500 bg-emerald-50 text-emerald-800"
                            : "border-[#E6DFD5] bg-white text-[#57534E] hover:bg-[#FAF8F5]"
                        }`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Ingreso / Entrada</span>
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor={movAmountId}
                      className="block text-xs font-semibold text-[#57534E] mb-1"
                    >
                      Monto en Efectivo ($ ARS)
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-2 text-sm font-bold text-[#8C7E72]">
                        $
                      </span>
                      <input
                        id={movAmountId}
                        type="number"
                        step="any"
                        min="1"
                        value={movAmount}
                        onChange={(e) => setMovAmount(e.target.value)}
                        placeholder="0"
                        required
                        className="w-full pl-7 pr-3 py-2 text-sm font-mono font-bold text-[#171412] rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] focus:bg-white focus:outline-hidden"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor={movReasonId}
                    className="block text-xs font-semibold text-[#57534E] mb-1"
                  >
                    Motivo o Justificación
                  </label>
                  <input
                    id={movReasonId}
                    type="text"
                    value={movReason}
                    onChange={(e) => setMovReason(e.target.value)}
                    placeholder={
                      movType === "cash_out"
                        ? "Ej. Pago a proveedor de hielo, delivery, adelanto o retiro parcial"
                        : "Ej. Cambio adicional traído del banco / fondo extra"
                    }
                    required
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] focus:bg-white focus:outline-hidden"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    <span className="text-[11px] text-[#8C7E72]">
                      Motivos frecuentes:
                    </span>
                    {(movType === "cash_out"
                      ? ["Pago Proveedor", "Retiro Parcial Seguro", "Delivery", "Gastos de limpieza", "Adelanto"]
                      : ["Cambio de banco", "Ingreso adicional", "Aporte de caja"]
                    ).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setMovReason(preset)}
                        className="px-2 py-0.5 text-[11px] rounded-md border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[#57534E]"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor={movOperatorId}
                    className="block text-xs font-semibold text-[#57534E] mb-1"
                  >
                    Operador / Autorizado por
                  </label>
                  <input
                    id={movOperatorId}
                    type="text"
                    value={movOperator}
                    onChange={(e) => setMovOperator(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] focus:bg-white focus:outline-hidden"
                  />
                </div>

                <div className="pt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab("current")}
                    className="px-4 py-2 text-xs font-semibold text-[#57534E] hover:text-[#171412] rounded-xl border border-[#E6DFD5]"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 shadow-xs"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Guardar Movimiento</span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* TAB 3: HISTORY */}
          {activeTab === "history" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-[#171412]">
                    Historial de Turnos y Arqueos Cerrados
                  </h3>
                  <p className="text-xs text-[#8C7E72]">
                    Auditorías archivadas localmente con desglose de diferencias y ventas.
                  </p>
                </div>
                <span className="text-xs font-semibold text-[#57534E] bg-[#E6DFD5]/50 px-2.5 py-1 rounded-full">
                  {shiftsHistory.length} turno(s)
                </span>
              </div>

              {shiftsHistory.length === 0 ? (
                <div className="p-8 text-center bg-white rounded-xl border border-[#E6DFD5] space-y-2">
                  <History className="w-8 h-8 text-[#8C7E72] mx-auto opacity-50" />
                  <p className="text-sm font-semibold text-[#171412]">
                    Aún no hay turnos cerrados en el historial.
                  </p>
                  <p className="text-xs text-[#8C7E72]">
                    Al cerrar un turno con su arqueo, quedará registrado automáticamente aquí para auditorías e impresiones.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {shiftsHistory.map((shift) => {
                    const diff = shift.difference ?? 0;
                    return (
                      <div
                        key={shift.id}
                        className="p-4 bg-white rounded-xl border border-[#E6DFD5] hover:border-[#7A1C2E]/40 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-[#171412]">
                              {shift.shiftName}
                            </span>
                            <span className="text-xs text-[#8C7E72]">·</span>
                            <span className="text-xs font-medium text-[#57534E]">
                              {shift.operatorName}
                            </span>
                            {diff === 0 ? (
                              <span className="text-[11px] font-semibold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-md">
                                Cuadrada
                              </span>
                            ) : diff > 0 ? (
                              <span className="text-[11px] font-semibold bg-blue-100 text-blue-800 px-2 py-0.5 rounded-md">
                                Sobrante +{formatARS(diff)}
                              </span>
                            ) : (
                              <span className="text-[11px] font-semibold bg-rose-100 text-rose-800 px-2 py-0.5 rounded-md">
                                Faltante -{formatARS(Math.abs(diff))}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[#8C7E72] flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span>
                              Abierto ({shift.operatorName}):{" "}
                              {new Date(shift.openedAt).toLocaleString("es-AR", {
                                dateStyle: "short",
                                timeStyle: "short",
                              })}
                            </span>
                            {shift.closedAt && (
                              <span>
                                Cerrado{shift.closedByName ? ` (${shift.closedByName})` : ""}:{" "}
                                {new Date(shift.closedAt).toLocaleTimeString("es-AR", {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                            )}
                            <span>Fondo: {formatARS(shift.openingCash)}</span>
                            <span>Efectivo: {formatARS(shift.summary.cash)}</span>
                            <span>Esperado: {formatARS(shift.expectedCash)}</span>
                            <span className="font-bold text-[#171412]">
                              Contado: {formatARS(shift.countedCash ?? 0)}
                            </span>
                          </div>
                          {shift.closingNotes && (
                            <p className="text-xs text-[#57534E] italic">
                              "{shift.closingNotes}"
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 self-end sm:self-center">
                          <button
                            type="button"
                            onClick={() => {
                              setViewingShiftForTicket(shift);
                              setActiveTab("ticket");
                            }}
                            title="Ver e imprimir ticket de arqueo"
                            className="px-3 py-1.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
                          >
                            <Printer className="w-3.5 h-3.5 text-[#7A1C2E]" />
                            <span>Comprobante</span>
                          </button>
                          {canDeleteHistory &&
                            (confirmDeleteShiftId === shift.id ? (
                              <div className="flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1 text-[11px]">
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleDeleteHistoryConfirmed(shift.id)}
                                  className="font-bold text-rose-700 hover:underline"
                                >
                                  Eliminar
                                </button>
                                <span className="text-rose-300">|</span>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteShiftId(null)}
                                  className="text-[#57534E] hover:text-[#171412]"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteShiftId(shift.id)}
                                title="Eliminar registro"
                                className="w-8 h-8 rounded-lg flex items-center justify-center text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: PRINTABLE THERMAL RECEIPT PREVIEW */}
          {activeTab === "ticket" && viewingShiftForTicket && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-[#171412]">
                    Comprobante Térmico de Arqueo y Cierre
                  </h3>
                  <p className="text-xs text-[#8C7E72]">
                    Formato estándar para impresora térmica de {ticketTemplate.paperWidthMm}mm o exportación.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-4 py-2 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-2 shadow-xs"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Imprimir Comprobante</span>
                  </button>
                </div>
              </div>

              {/* Thermal Receipt Paper Card */}
              <div className="mx-auto max-w-sm bg-white p-5 rounded-xl border border-[#D5C9B8] shadow-md font-mono text-xs text-[#171412] space-y-3 leading-relaxed">
                <div className="text-center border-b border-dashed border-[#A8A29E] pb-3 space-y-1">
                  <p className="font-bold text-sm tracking-wider uppercase">
                    {ticketTemplate.storeTitle || "CAVAScan ERP POS"}
                  </p>
                  {ticketTemplate.address && (
                    <p className="text-[10px] text-[#57534E]">
                      {ticketTemplate.address}
                    </p>
                  )}
                  {ticketTemplate.cuitOrSocial && (
                    <p className="text-[10px] text-[#57534E]">
                      CUIT: {ticketTemplate.cuitOrSocial}
                    </p>
                  )}
                  <p className="font-bold text-xs pt-1">
                    *** CIERRE DE TURNO Y ARQUEO ***
                  </p>
                </div>

                <div className="space-y-0.5 text-[11px] border-b border-dashed border-[#A8A29E] pb-2">
                  <div className="flex justify-between">
                    <span>TURNO:</span>
                    <span className="font-bold">{viewingShiftForTicket.shiftName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>ABRIÓ:</span>
                    <span className="font-bold">{viewingShiftForTicket.operatorName}</span>
                  </div>
                  {viewingShiftForTicket.closedByName && (
                    <div className="flex justify-between">
                      <span>CERRÓ:</span>
                      <span className="font-bold">{viewingShiftForTicket.closedByName}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>APERTURA:</span>
                    <span>
                      {new Date(viewingShiftForTicket.openedAt).toLocaleString("es-AR", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </span>
                  </div>
                  {viewingShiftForTicket.closedAt && (
                    <div className="flex justify-between">
                      <span>CIERRE:</span>
                      <span>
                        {new Date(viewingShiftForTicket.closedAt).toLocaleString("es-AR", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </span>
                    </div>
                  )}
                </div>

                {/* Audit Numbers */}
                <div className="space-y-1 text-[11px] border-b border-dashed border-[#A8A29E] pb-2">
                  <div className="flex justify-between">
                    <span>(+) Fondo Inicial:</span>
                    <span className="font-bold">
                      {formatARS(viewingShiftForTicket.openingCash)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>(+) Ventas Efectivo:</span>
                    <span className="font-bold text-emerald-800">
                      {formatARS(viewingShiftForTicket.summary.cash)}
                    </span>
                  </div>
                  {viewingShiftForTicket.movements?.map((m) => (
                    <div key={m.id} className="flex justify-between text-[10px] opacity-80 pl-2">
                      <span>{m.type === "cash_in" ? "(+) Ent:" : "(-) Ret:"} {m.reason.slice(0, 18)}</span>
                      <span>{formatARS(m.amount)}</span>
                    </div>
                  ))}
                  <div className="flex justify-between font-bold pt-1 border-t border-[#E6DFD5]">
                    <span>(=) EFECTIVO ESPERADO:</span>
                    <span>{formatARS(viewingShiftForTicket.expectedCash)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-xs pt-0.5">
                    <span>(=) EFECTIVO CONTADO:</span>
                    <span>{formatARS(viewingShiftForTicket.countedCash ?? 0)}</span>
                  </div>
                  <div
                    className={`flex justify-between font-bold text-xs pt-1 border-t border-[#171412] ${
                      (viewingShiftForTicket.difference ?? 0) === 0
                        ? "text-emerald-800"
                        : (viewingShiftForTicket.difference ?? 0) > 0
                          ? "text-blue-800"
                          : "text-rose-800"
                    }`}
                  >
                    <span>DIFERENCIA:</span>
                    <span>
                      {(viewingShiftForTicket.difference ?? 0) >= 0 ? "+" : ""}
                      {formatARS(viewingShiftForTicket.difference ?? 0)}
                    </span>
                  </div>
                </div>

                {/* Sales Breakdown by Payment Method */}
                <div className="space-y-0.5 text-[10px] border-b border-dashed border-[#A8A29E] pb-2 text-[#57534E]">
                  <p className="font-bold text-[11px] text-[#171412] pb-0.5">
                    VENTAS TOTALES ({viewingShiftForTicket.summary.salesCount} tickets):
                  </p>
                  <div className="flex justify-between">
                    <span>Efectivo:</span>
                    <span>{formatARS(viewingShiftForTicket.summary.cash)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Transferencia:</span>
                    <span>{formatARS(viewingShiftForTicket.summary.transfer)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>QR:</span>
                    <span>{formatARS(viewingShiftForTicket.summary.qr)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Débito:</span>
                    <span>{formatARS(viewingShiftForTicket.summary.debit)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Crédito:</span>
                    <span>{formatARS(viewingShiftForTicket.summary.credit)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Cuenta Cte:</span>
                    <span>{formatARS(viewingShiftForTicket.summary.account)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-[#171412] pt-0.5">
                    <span>TOTAL FACTURADO:</span>
                    <span>{formatARS(viewingShiftForTicket.summary.totalSales)}</span>
                  </div>
                </div>

                {viewingShiftForTicket.closingNotes && (
                  <p className="text-[10px] text-[#57534E] italic pt-1">
                    Nota: {viewingShiftForTicket.closingNotes}
                  </p>
                )}

                <div className="pt-6 text-center text-[10px] text-[#8C7E72] space-y-4">
                  <div className="border-t border-dashed border-[#A8A29E] w-3/4 mx-auto pt-1">
                    <span>Firma Responsable / Cajero</span>
                  </div>
                  <p className="text-[9px]">SISTEMA CAVAScan ERP · PUNTO DE VENTA</p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3 border-t border-[#E6DFD5] bg-[#FAF8F5] flex items-center justify-between">
          <span className="text-xs text-[#8C7E72]">
            {activeShift
              ? `Turno activo abierto: ${activeShift.shiftName}`
              : "Sin turno abierto (Cobro libre habilitado)"}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] transition-colors"
          >
            Cerrar ventana
          </button>
        </div>
      </div>
    </div>
  );
}