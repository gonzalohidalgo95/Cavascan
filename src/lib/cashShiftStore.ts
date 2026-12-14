import type {
  CashDenominationBreakdown,
  CashMovement,
  CashMovementType,
  CashShift,
  CashShiftPaymentSummary,
} from "../types/cashShift";
import type { PosSale } from "../types/wine";
import type { ArcaInvoiceRecord } from "../types/arca";

export const AR_DENOMINATIONS = [
  { key: "b20000" as const, label: "$20.000", value: 20000 },
  { key: "b10000" as const, label: "$10.000", value: 10000 },
  { key: "b2000" as const, label: "$2.000", value: 2000 },
  { key: "b1000" as const, label: "$1.000", value: 1000 },
  { key: "b500" as const, label: "$500", value: 500 },
  { key: "b200" as const, label: "$200", value: 200 },
  { key: "b100" as const, label: "$100", value: 100 },
  { key: "b50" as const, label: "$50", value: 50 },
] as const;

export function calculateDenominationsTotal(
  breakdown?: CashDenominationBreakdown | null
): number {
  if (!breakdown) return 0;
  let total = 0;
  for (const item of AR_DENOMINATIONS) {
    const count = Number(breakdown[item.key]) || 0;
    if (count > 0) {
      total += count * item.value;
    }
  }
  const coins = Number(breakdown.coins) || 0;
  if (coins > 0) {
    total += coins;
  }
  return Math.round(total * 100) / 100;
}

function getActiveShiftKey(tenantUid: string): string {
  const safe = (tenantUid || "default").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  return `cavascan_active_shift_${safe}`;
}

function getShiftsHistoryKey(tenantUid: string): string {
  const safe = (tenantUid || "default").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  return `cavascan_shifts_history_${safe}`;
}

export function loadActiveShift(tenantUid: string): CashShift | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(getActiveShiftKey(tenantUid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CashShift;
    if (parsed && parsed.status === "open" && typeof parsed.id === "string") {
      return parsed;
    }
    return null;
  } catch (err) {
    console.error("Error reading active cash shift:", err);
    return null;
  }
}

export function saveActiveShift(
  tenantUid: string,
  shift: CashShift | null
): void {
  if (typeof localStorage === "undefined") return;
  const key = getActiveShiftKey(tenantUid);
  try {
    if (!shift) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(shift));
    }
  } catch (err) {
    console.error("Error writing active cash shift:", err);
  }
}

export function loadShiftsHistory(tenantUid: string): CashShift[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(getShiftsHistoryKey(tenantUid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error("Error reading cash shifts history:", err);
    return [];
  }
}

export function saveShiftsHistory(
  tenantUid: string,
  history: CashShift[]
): void {
  if (typeof localStorage === "undefined") return;
  try {
    // Keep up to 200 most recent closed shifts locally
    localStorage.setItem(
      getShiftsHistoryKey(tenantUid),
      JSON.stringify(history.slice(0, 200))
    );
  } catch (err) {
    console.error("Error writing cash shifts history:", err);
  }
}

export function calculateShiftLiveMetrics(
  shift: CashShift,
  sales: PosSale[]
): {
  summary: CashShiftPaymentSummary;
  totalCashIn: number;
  totalCashOut: number;
  netMovements: number;
  expectedCash: number;
} {
  const summary: CashShiftPaymentSummary = {
    cash: 0,
    transfer: 0,
    qr: 0,
    debit: 0,
    credit: 0,
    account: 0,
    other: 0,
    totalSales: 0,
    salesCount: 0,
    cashSalesCount: 0,
  };

  const startIso = shift.openedAt;
  const endIso = shift.closedAt;

  for (const s of sales) {
    if (s.status !== "completed") continue;
    if (s.createdAt < startIso) continue;
    if (endIso && s.createdAt > endIso) continue;

    summary.totalSales = Math.round((summary.totalSales + (s.total || 0)) * 100) / 100;
    summary.salesCount += 1;

    let hasCash = false;

    if (Array.isArray(s.payments) && s.payments.length > 0) {
      for (const p of s.payments) {
        const amt = Math.max(0, Number(p.amount) || 0);
        switch (p.method) {
          case "Efectivo":
            summary.cash = Math.round((summary.cash + amt) * 100) / 100;
            if (amt > 0) hasCash = true;
            break;
          case "Transferencia":
            summary.transfer = Math.round((summary.transfer + amt) * 100) / 100;
            break;
          case "QR":
          case "QR Mercado Pago":
          case "QR Cuenta DNI":
          case "QR MODO":
          case "QR Otros":
            summary.qr = Math.round((summary.qr + amt) * 100) / 100;
            break;
          case "Posnet Debito":
            summary.debit = Math.round((summary.debit + amt) * 100) / 100;
            break;
          case "Posnet Credito":
            summary.credit = Math.round((summary.credit + amt) * 100) / 100;
            break;
          case "Cuenta Corriente":
            summary.account = Math.round((summary.account + amt) * 100) / 100;
            break;
          default:
            summary.other = Math.round((summary.other + amt) * 100) / 100;
            break;
        }
      }
    } else {
      const amt = Math.max(0, Number(s.total) || 0);
      switch (s.paymentMethod) {
        case "Efectivo":
          summary.cash = Math.round((summary.cash + amt) * 100) / 100;
          if (amt > 0) hasCash = true;
          break;
        case "Transferencia":
          summary.transfer = Math.round((summary.transfer + amt) * 100) / 100;
          break;
        case "QR":
        case "QR Mercado Pago":
        case "QR Cuenta DNI":
        case "QR MODO":
        case "QR Otros":
          summary.qr = Math.round((summary.qr + amt) * 100) / 100;
          break;
        case "Posnet Debito":
          summary.debit = Math.round((summary.debit + amt) * 100) / 100;
          break;
        case "Posnet Credito":
          summary.credit = Math.round((summary.credit + amt) * 100) / 100;
          break;
        case "Cuenta Corriente":
          summary.account = Math.round((summary.account + amt) * 100) / 100;
          break;
        default:
          summary.other = Math.round((summary.other + amt) * 100) / 100;
          break;
      }
    }

    if (hasCash) {
      summary.cashSalesCount += 1;
    }
  }

  let totalCashIn = 0;
  let totalCashOut = 0;
  for (const m of shift.movements || []) {
    const val = Math.max(0, Number(m.amount) || 0);
    if (m.type === "cash_in") {
      totalCashIn = Math.round((totalCashIn + val) * 100) / 100;
    } else if (m.type === "cash_out") {
      totalCashOut = Math.round((totalCashOut + val) * 100) / 100;
    }
  }

  const netMovements = Math.round((totalCashIn - totalCashOut) * 100) / 100;
  const initial = Math.max(0, Number(shift.openingCash) || 0);
  const expectedCash = Math.round((initial + summary.cash + netMovements) * 100) / 100;

  return {
    summary,
    totalCashIn,
    totalCashOut,
    netMovements,
    expectedCash,
  };
}

export function calculateUnifiedShiftLiveMetrics(
  shift: CashShift,
  sales: PosSale[],
  arcaInvoices: ArcaInvoiceRecord[],
  ledgerMode: "fiscal" | "non_fiscal" | "combined"
): {
  summary: CashShiftPaymentSummary;
  totalCashIn: number;
  totalCashOut: number;
  netMovements: number;
  expectedCash: number;
} {
  let targetSales: PosSale[] = [];
  const convertedArca: PosSale[] = arcaInvoices.map((inv) => ({
    id: inv.id,
    tenantUid: inv.ownerId || "default",
    ticketNumber: inv.cbteNumero || 0,
    customerName: inv.customerName || "Consumidor Final",
    subtotal: inv.subtotal || inv.total,
    discount: inv.adjustmentAmount || 0,
    total: inv.total,
    paymentMethod: inv.paymentMethod || "Efectivo",
    payments: inv.payments || [{ method: inv.paymentMethod || "Efectivo", amount: inv.total }],
    status: inv.status === "credited" ? ("voided" as const) : ("completed" as const),
    createdAt: inv.createdAt,
    operatorName: "Cajero",
    items: inv.items || [],
    notes: inv.cbteFormatted || "",
    adjustmentAmount: inv.adjustmentAmount || 0,
    adjustmentLabel: inv.adjustmentLabel || "",
    paidAmount: inv.total,
    changeAmount: 0,
    cashTendered: inv.total,
    changeDue: 0,
    isSyncPending: false,
    updatedAt: inv.createdAt,
    stockUpdated: true,
  }));

  if (ledgerMode === "fiscal") {
    targetSales = convertedArca;
  } else if (ledgerMode === "non_fiscal") {
    targetSales = sales;
  } else {
    // combined (Alt+T)
    targetSales = [...sales, ...convertedArca];
  }

  return calculateShiftLiveMetrics(shift, targetSales);
}

export function createOpenCashShiftRecord(params: {
  tenantUid: string;
  shiftName?: string;
  operatorName: string;
  openedByUid?: string;
  openingCash: number;
  openingNotes?: string;
}): CashShift {
  const nowIso = new Date().toISOString();
  const safeInitial = Math.max(0, Math.round((Number(params.openingCash) || 0) * 100) / 100);

  return {
    id: `shift_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    tenantUid: params.tenantUid || "default",
    shiftName: (params.shiftName || "").trim() || "Turno General",
    operatorName: (params.operatorName || "").trim() || "Cajero",
    ...(params.openedByUid ? { openedByUid: params.openedByUid } : {}),
    openedAt: nowIso,
    closedAt: null,
    status: "open",
    openingCash: safeInitial,
    movements: [],
    summary: {
      cash: 0,
      transfer: 0,
      qr: 0,
      debit: 0,
      credit: 0,
      account: 0,
      other: 0,
      totalSales: 0,
      salesCount: 0,
      cashSalesCount: 0,
    },
    expectedCash: safeInitial,
    countedCash: null,
    difference: null,
    openingNotes: (params.openingNotes || "").trim() || undefined,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function appendMovementToCashShift(
  shift: CashShift,
  params: {
    type: CashMovementType;
    amount: number;
    reason: string;
    operatorName: string;
    currentSales?: PosSale[];
  }
): { shift: CashShift; movement: CashMovement } | null {
  if (!shift || shift.status !== "open") return null;

  const movementAmount = Math.max(0, Math.round((Number(params.amount) || 0) * 100) / 100);
  if (movementAmount <= 0) return null;

  const movement: CashMovement = {
    id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: params.type,
    amount: movementAmount,
    reason:
      (params.reason || "").trim() ||
      (params.type === "cash_in" ? "Ingreso de efectivo" : "Retiro de efectivo"),
    operatorName: (params.operatorName || "").trim() || shift.operatorName,
    createdAt: new Date().toISOString(),
  };

  const draftShift: CashShift = {
    ...shift,
    movements: [...(shift.movements || []), movement],
    updatedAt: new Date().toISOString(),
  };

  if (params.currentSales) {
    const metrics = calculateShiftLiveMetrics(draftShift, params.currentSales);
    draftShift.summary = metrics.summary;
    draftShift.expectedCash = metrics.expectedCash;
  }

  return { shift: draftShift, movement };
}

export function buildClosedCashShiftRecord(params: {
  shift: CashShift;
  countedCash: number;
  closingNotes?: string;
  denominationBreakdown?: CashDenominationBreakdown;
  currentSales: PosSale[];
  closedByUid?: string;
  closedByName?: string;
}): CashShift | null {
  const { shift } = params;
  if (!shift || shift.status !== "open") return null;

  const nowIso = new Date().toISOString();
  const metrics = calculateShiftLiveMetrics(shift, params.currentSales);
  const counted = Math.max(0, Math.round((Number(params.countedCash) || 0) * 100) / 100);
  const diff = Math.round((counted - metrics.expectedCash) * 100) / 100;

  return {
    ...shift,
    status: "closed",
    closedAt: nowIso,
    summary: metrics.summary,
    expectedCash: metrics.expectedCash,
    countedCash: counted,
    difference: diff,
    ...(params.denominationBreakdown
      ? { denominationBreakdown: params.denominationBreakdown }
      : {}),
    ...(params.closingNotes && params.closingNotes.trim()
      ? { closingNotes: params.closingNotes.trim() }
      : {}),
    ...(params.closedByUid ? { closedByUid: params.closedByUid } : {}),
    ...(params.closedByName && params.closedByName.trim()
      ? { closedByName: params.closedByName.trim() }
      : {}),
    updatedAt: nowIso,
  };
}

export function splitActiveAndClosedCashShifts(shifts: CashShift[]): {
  activeShift: CashShift | null;
  closedShifts: CashShift[];
} {
  const openShifts = shifts
    .filter((s) => s.status === "open")
    .sort((a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime());

  const closedShifts = shifts
    .filter((s) => s.status === "closed")
    .sort(
      (a, b) =>
        new Date(b.closedAt || b.openedAt).getTime() -
        new Date(a.closedAt || a.openedAt).getTime()
    );

  return {
    activeShift: openShifts[0] ?? null,
    closedShifts,
  };
}

export function openCashShift(params: {
  tenantUid: string;
  shiftName?: string;
  operatorName: string;
  openedByUid?: string;
  openingCash: number;
  openingNotes?: string;
}): CashShift {
  const newShift = createOpenCashShiftRecord(params);
  saveActiveShift(params.tenantUid, newShift);
  return newShift;
}

export function recordCashMovement(
  tenantUid: string,
  params: {
    type: CashMovementType;
    amount: number;
    reason: string;
    operatorName: string;
  }
): { shift: CashShift; movement: CashMovement } | null {
  const active = loadActiveShift(tenantUid);
  if (!active || active.status !== "open") return null;

  const res = appendMovementToCashShift(active, params);
  if (!res) return null;

  saveActiveShift(tenantUid, res.shift);
  return res;
}

export function closeCashShift(params: {
  tenantUid: string;
  countedCash: number;
  closingNotes?: string;
  denominationBreakdown?: CashDenominationBreakdown;
  currentSales: PosSale[];
  closedByUid?: string;
  closedByName?: string;
}): CashShift | null {
  const active = loadActiveShift(params.tenantUid);
  if (!active || active.status !== "open") return null;

  const closedShift = buildClosedCashShiftRecord({
    shift: active,
    countedCash: params.countedCash,
    closingNotes: params.closingNotes,
    denominationBreakdown: params.denominationBreakdown,
    currentSales: params.currentSales,
    closedByUid: params.closedByUid,
    closedByName: params.closedByName,
  });
  if (!closedShift) return null;

  // 1. Remove active shift
  saveActiveShift(params.tenantUid, null);

  // 2. Prepend to history
  const history = loadShiftsHistory(params.tenantUid);
  saveShiftsHistory(params.tenantUid, [closedShift, ...history]);

  return closedShift;
}

export function deleteHistoricalShift(tenantUid: string, shiftId: string): void {
  const history = loadShiftsHistory(tenantUid);
  const next = history.filter((s) => s.id !== shiftId);
  saveShiftsHistory(tenantUid, next);
}
