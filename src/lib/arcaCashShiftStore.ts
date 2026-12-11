import type { ArcaInvoiceRecord } from "../types/arca";
import type {
  CashDenominationBreakdown,
  CashMovement,
  CashMovementType,
  CashShift,
  CashShiftPaymentSummary,
} from "../types/cashShift";

function getActiveArcaShiftKey(tenantUid: string): string {
  const safe = (tenantUid || "default").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  return `cavascan_arca_active_shift_${safe}`;
}

function getArcaShiftsHistoryKey(tenantUid: string): string {
  const safe = (tenantUid || "default").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  return `cavascan_arca_shifts_history_${safe}`;
}

export function loadActiveArcaShift(tenantUid: string): CashShift | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(getActiveArcaShiftKey(tenantUid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CashShift;
    if (parsed && parsed.status === "open" && typeof parsed.id === "string") {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveActiveArcaShift(tenantUid: string, shift: CashShift | null): void {
  if (typeof localStorage === "undefined") return;
  const key = getActiveArcaShiftKey(tenantUid);
  try {
    if (!shift) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(shift));
    }
  } catch {
    // Ignore storage quota limits
  }
}

export function loadArcaShiftsHistory(tenantUid: string): CashShift[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(getArcaShiftsHistoryKey(tenantUid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveArcaShiftsHistory(tenantUid: string, history: CashShift[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      getArcaShiftsHistoryKey(tenantUid),
      JSON.stringify(history.slice(0, 200))
    );
  } catch {
    // Ignore storage quota limits
  }
}

export function calculateArcaShiftLiveMetrics(
  shift: CashShift,
  invoices: ArcaInvoiceRecord[]
): {
  summary: CashShiftPaymentSummary;
  totalCashIn: number;
  totalCashOut: number;
  netMovements: number;
  expectedCash: number;
} {
  let cash = 0;
  let transfer = 0;
  let qr = 0;
  let debit = 0;
  let credit = 0;
  let account = 0;
  let other = 0;
  let totalSales = 0;
  let salesCount = 0;
  let cashSalesCount = 0;

  const startIso = shift.openedAt;
  const endIso = shift.closedAt;

  for (const inv of invoices) {
    if (inv.createdAt < startIso) continue;
    if (endIso && inv.createdAt > endIso) continue;

    const sign = inv.isCreditNote ? -1 : 1;
    totalSales = Math.round((totalSales + sign * (inv.total || 0)) * 100) / 100;
    if (!inv.isCreditNote) {
      salesCount += 1;
    }

    let hasCash = false;

    if (Array.isArray(inv.payments) && inv.payments.length > 0) {
      for (const p of inv.payments) {
        const amt = Math.max(0, Number(p.amount) || 0) * sign;
        switch (p.method) {
          case "Efectivo":
            cash = Math.round((cash + amt) * 100) / 100;
            if (!inv.isCreditNote && amt > 0) hasCash = true;
            break;
          case "Transferencia":
            transfer = Math.round((transfer + amt) * 100) / 100;
            break;
          case "QR":
          case "QR Mercado Pago":
          case "QR Cuenta DNI":
          case "QR MODO":
          case "QR Otros":
            qr = Math.round((qr + amt) * 100) / 100;
            break;
          case "Posnet Debito":
            debit = Math.round((debit + amt) * 100) / 100;
            break;
          case "Posnet Credito":
            credit = Math.round((credit + amt) * 100) / 100;
            break;
          case "Cuenta Corriente":
            account = Math.round((account + amt) * 100) / 100;
            break;
          default:
            other = Math.round((other + amt) * 100) / 100;
            break;
        }
      }
    } else {
      const amt = Math.max(0, Number(inv.total) || 0) * sign;
      switch (inv.paymentMethod) {
        case "Efectivo":
          cash = Math.round((cash + amt) * 100) / 100;
          if (!inv.isCreditNote && amt > 0) hasCash = true;
          break;
        case "Transferencia":
          transfer = Math.round((transfer + amt) * 100) / 100;
          break;
        case "QR":
        case "QR Mercado Pago":
        case "QR Cuenta DNI":
        case "QR MODO":
        case "QR Otros":
          qr = Math.round((qr + amt) * 100) / 100;
          break;
        case "Posnet Debito":
          debit = Math.round((debit + amt) * 100) / 100;
          break;
        case "Posnet Credito":
          credit = Math.round((credit + amt) * 100) / 100;
          break;
        case "Cuenta Corriente":
          account = Math.round((account + amt) * 100) / 100;
          break;
        default:
          other = Math.round((other + amt) * 100) / 100;
          break;
      }
    }

    if (hasCash) {
      cashSalesCount += 1;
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
  const expectedCash = Math.round((initial + cash + netMovements) * 100) / 100;

  // Firestore rules validate summary buckets >= 0
  const summary: CashShiftPaymentSummary = {
    cash: Math.max(0, cash),
    transfer: Math.max(0, transfer),
    qr: Math.max(0, qr),
    debit: Math.max(0, debit),
    credit: Math.max(0, credit),
    account: Math.max(0, account),
    other: Math.max(0, other),
    totalSales: Math.max(0, totalSales),
    salesCount: Math.max(0, salesCount),
    cashSalesCount: Math.max(0, cashSalesCount),
  };

  return {
    summary,
    totalCashIn,
    totalCashOut,
    netMovements,
    expectedCash,
  };
}

export function createOpenArcaCashShiftRecord(params: {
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
    id: `ashift_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    tenantUid: params.tenantUid || "default",
    shiftName: (params.shiftName || "").trim() || "Caja Fiscal ARCA",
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

export function appendMovementToArcaCashShift(
  shift: CashShift,
  params: {
    type: CashMovementType;
    amount: number;
    reason: string;
    operatorName: string;
    currentInvoices?: ArcaInvoiceRecord[];
  }
): { shift: CashShift; movement: CashMovement } | null {
  if (!shift || shift.status !== "open") return null;

  const movementAmount = Math.max(0, Math.round((Number(params.amount) || 0) * 100) / 100);
  if (movementAmount <= 0) return null;

  const movement: CashMovement = {
    id: `amov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: params.type,
    amount: movementAmount,
    reason:
      (params.reason || "").trim() ||
      (params.type === "cash_in" ? "Ingreso fiscal" : "Retiro fiscal"),
    operatorName: (params.operatorName || "").trim() || shift.operatorName,
    createdAt: new Date().toISOString(),
  };

  const draftShift: CashShift = {
    ...shift,
    movements: [...(shift.movements || []), movement],
    updatedAt: new Date().toISOString(),
  };

  if (params.currentInvoices) {
    const metrics = calculateArcaShiftLiveMetrics(draftShift, params.currentInvoices);
    draftShift.summary = metrics.summary;
    draftShift.expectedCash = metrics.expectedCash;
  }

  return { shift: draftShift, movement };
}

export function buildClosedArcaCashShiftRecord(params: {
  shift: CashShift;
  countedCash: number;
  closingNotes?: string;
  denominationBreakdown?: CashDenominationBreakdown;
  currentInvoices: ArcaInvoiceRecord[];
  closedByUid?: string;
  closedByName?: string;
}): CashShift | null {
  const { shift } = params;
  if (!shift || shift.status !== "open") return null;

  const nowIso = new Date().toISOString();
  const metrics = calculateArcaShiftLiveMetrics(shift, params.currentInvoices);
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

export function splitActiveAndClosedArcaCashShifts(shifts: CashShift[]): {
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
