import type { PurchaseRecord } from "../types/erp";
import type {
  PosSale,
  PosSinglePaymentMethod,
  WineItem,
} from "../types/wine";

export const PAYMENT_METHOD_ORDER: PosSinglePaymentMethod[] = [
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

export const PAYMENT_METHOD_META: Record<
  PosSinglePaymentMethod,
  { label: string; shortLabel: string; color: string }
> = {
  Efectivo: {
    label: "Efectivo",
    shortLabel: "Efectivo",
    color: "#1E6B43",
  },
  Transferencia: {
    label: "Transferencia",
    shortLabel: "Transf.",
    color: "#7A1C2E",
  },
  QR: {
    label: "QR Interoperable",
    shortLabel: "QR",
    color: "#2563EB",
  },
  "QR Mercado Pago": {
    label: "QR Mercado Pago",
    shortLabel: "Mercado Pago",
    color: "#009EE3",
  },
  "QR Cuenta DNI": {
    label: "QR Cuenta DNI",
    shortLabel: "Cuenta DNI",
    color: "#0066B3",
  },
  "QR MODO": {
    label: "QR MODO",
    shortLabel: "MODO",
    color: "#6D28D9",
  },
  "QR Otros": {
    label: "QR Otros",
    shortLabel: "QR Otros",
    color: "#2563EB",
  },
  "Posnet Debito": {
    label: "Posnet Débito",
    shortLabel: "Débito",
    color: "#B45309",
  },
  "Posnet Credito": {
    label: "Posnet Crédito",
    shortLabel: "Crédito",
    color: "#9333EA",
  },
  "Cuenta Corriente": {
    label: "Cuenta Corriente",
    shortLabel: "Cta. Cte.",
    color: "#5B524B",
  },
};

export function toLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseLocalDateStartMs(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split("-").map(Number);
    return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0).getTime();
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.getTime();
}

export function parseRecordLocalIsoDay(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return toLocalIsoDate(parsed);
}

export function getStartOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

export function getStartOfCalendarWeekMonday(date: Date): Date {
  const dayStart = getStartOfLocalDay(date);
  const dow = dayStart.getDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  dayStart.setDate(dayStart.getDate() + diffToMonday);
  return dayStart;
}

export function addDays(date: Date, delta: number): Date {
  const copy = new Date(date.getTime());
  copy.setDate(copy.getDate() + delta);
  return copy;
}

export function formatCompactARS(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000) {
    const m = abs / 1_000_000;
    return `${sign}$${m.toFixed(m >= 10 ? 1 : 2).replace(".", ",")}M`;
  }
  if (abs >= 1_000) {
    const k = abs / 1_000;
    return `${sign}$${Math.round(k)}k`;
  }
  return `${sign}$${Math.round(abs)}`;
}

export function computeDeltaPct(current: number, previous: number): number | null {
  if (previous <= 0) {
    return current > 0 ? null : 0;
  }
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

export interface SalesWindowStats {
  total: number;
  tickets: number;
  units: number;
  avgTicket: number;
  prevTotal: number;
  prevTickets: number;
  deltaPct: number | null;
}

export interface DashboardSalesSummary {
  today: SalesWindowStats;
  week: SalesWindowStats;
  month: SalesWindowStats & {
    bestDayLabel: string | null;
    bestDayTotal: number;
    estimatedCostTotal: number;
    estimatedMarginAmount: number;
    estimatedMarginPct: number | null;
    costCoveragePct: number;
  };
}

export function computeDashboardSalesSummary(
  sales: PosSale[],
  wines: WineItem[],
  now: Date = new Date()
): DashboardSalesSummary {
  const completed = sales.filter((s) => s.status !== "voided");

  const startToday = getStartOfLocalDay(now);
  const startTodayMs = startToday.getTime();
  const startYesterdayMs = addDays(startToday, -1).getTime();

  const startWeek = getStartOfCalendarWeekMonday(now);
  const startWeekMs = startWeek.getTime();
  const elapsedWeekMs = Math.max(1, now.getTime() - startWeekMs);
  const startPrevWeekMs = addDays(startWeek, -7).getTime();
  const endPrevWeekEquivalentMs = startPrevWeekMs + elapsedWeekMs;

  const startMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  const startMonthMs = startMonth.getTime();
  const startPrevMonth = new Date(
    now.getFullYear(),
    now.getMonth() - 1,
    1,
    0,
    0,
    0,
    0
  );
  const startPrevMonthMs = startPrevMonth.getTime();
  const endPrevMonthEquivalent = new Date(
    now.getFullYear(),
    now.getMonth() - 1,
    Math.min(
      now.getDate(),
      new Date(now.getFullYear(), now.getMonth(), 0).getDate()
    ),
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
    now.getMilliseconds()
  );
  const endPrevMonthEquivalentMs = endPrevMonthEquivalent.getTime();

  const wineById = new Map<string, WineItem>();
  for (const w of wines) {
    wineById.set(w.id, w);
  }

  let todayTotal = 0;
  let todayTickets = 0;
  let todayUnits = 0;
  let yesterdayTotal = 0;
  let yesterdayTickets = 0;

  let weekTotal = 0;
  let weekTickets = 0;
  let weekUnits = 0;
  let prevWeekTotal = 0;
  let prevWeekTickets = 0;

  let monthTotal = 0;
  let monthTickets = 0;
  let monthUnits = 0;
  let prevMonthTotal = 0;
  let prevMonthTickets = 0;

  const monthByDay = new Map<string, number>();
  let monthRevenueWithCost = 0;
  let monthEstimatedCost = 0;

  for (const s of completed) {
    const t = new Date(s.createdAt).getTime();
    if (Number.isNaN(t)) continue;
    const total = Number(s.total) || 0;
    const units = s.items.reduce((acc, it) => acc + (Number(it.qty) || 0), 0);

    if (t >= startTodayMs) {
      todayTotal += total;
      todayTickets += 1;
      todayUnits += units;
    } else if (t >= startYesterdayMs && t < startTodayMs) {
      yesterdayTotal += total;
      yesterdayTickets += 1;
    }

    if (t >= startWeekMs) {
      weekTotal += total;
      weekTickets += 1;
      weekUnits += units;
    } else if (t >= startPrevWeekMs && t <= endPrevWeekEquivalentMs) {
      prevWeekTotal += total;
      prevWeekTickets += 1;
    }

    if (t >= startMonthMs) {
      monthTotal += total;
      monthTickets += 1;
      monthUnits += units;

      const dayIso = toLocalIsoDate(new Date(t));
      monthByDay.set(dayIso, (monthByDay.get(dayIso) || 0) + total);

      for (const item of s.items) {
        const w = wineById.get(item.wineId);
        const unitCost = w?.costo ?? null;
        if (unitCost !== null && unitCost > 0) {
          monthRevenueWithCost += Number(item.lineTotal) || 0;
          monthEstimatedCost += unitCost * (Number(item.qty) || 0);
        }
      }
    } else if (t >= startPrevMonthMs && t <= endPrevMonthEquivalentMs) {
      prevMonthTotal += total;
      prevMonthTickets += 1;
    }
  }

  let bestDayIso: string | null = null;
  let bestDayTotal = 0;
  for (const [dayIso, dayAmount] of monthByDay.entries()) {
    if (dayAmount > bestDayTotal) {
      bestDayTotal = dayAmount;
      bestDayIso = dayIso;
    }
  }

  let bestDayLabel: string | null = null;
  if (bestDayIso) {
    const [y, m, d] = bestDayIso.split("-").map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    bestDayLabel = dt.toLocaleDateString("es-AR", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
  }

  const estimatedMarginAmount = monthRevenueWithCost - monthEstimatedCost;
  const estimatedMarginPct =
    monthRevenueWithCost > 0
      ? Math.round((estimatedMarginAmount / monthRevenueWithCost) * 1000) / 10
      : null;
  const costCoveragePct =
    monthTotal > 0
      ? Math.min(100, Math.round((monthRevenueWithCost / monthTotal) * 100))
      : 0;

  return {
    today: {
      total: todayTotal,
      tickets: todayTickets,
      units: todayUnits,
      avgTicket: todayTickets > 0 ? Math.round(todayTotal / todayTickets) : 0,
      prevTotal: yesterdayTotal,
      prevTickets: yesterdayTickets,
      deltaPct: computeDeltaPct(todayTotal, yesterdayTotal),
    },
    week: {
      total: weekTotal,
      tickets: weekTickets,
      units: weekUnits,
      avgTicket: weekTickets > 0 ? Math.round(weekTotal / weekTickets) : 0,
      prevTotal: prevWeekTotal,
      prevTickets: prevWeekTickets,
      deltaPct: computeDeltaPct(weekTotal, prevWeekTotal),
    },
    month: {
      total: monthTotal,
      tickets: monthTickets,
      units: monthUnits,
      avgTicket: monthTickets > 0 ? Math.round(monthTotal / monthTickets) : 0,
      prevTotal: prevMonthTotal,
      prevTickets: prevMonthTickets,
      deltaPct: computeDeltaPct(monthTotal, prevMonthTotal),
      bestDayLabel,
      bestDayTotal,
      estimatedCostTotal: Math.round(monthEstimatedCost),
      estimatedMarginAmount: Math.round(estimatedMarginAmount),
      estimatedMarginPct,
      costCoveragePct,
    },
  };
}

export interface DailySalesPoint {
  dateIso: string;
  shortLabel: string;
  axisLabel: string;
  fullLabel: string;
  total: number;
  tickets: number;
  avgTicket: number;
  isToday: boolean;
}

export function computeDailySalesSeries(
  sales: PosSale[],
  daysCount: 7 | 14 | 30,
  now: Date = new Date()
): {
  points: DailySalesPoint[];
  periodTotal: number;
  periodTickets: number;
  maxTotal: number;
  avgDaily: number;
} {
  const completed = sales.filter((s) => s.status !== "voided");
  const todayStart = getStartOfLocalDay(now);
  const todayIso = toLocalIsoDate(todayStart);

  const dayMap = new Map<string, { total: number; tickets: number }>();
  const startDate = addDays(todayStart, -(daysCount - 1));
  const startIso = toLocalIsoDate(startDate);

  for (let i = 0; i < daysCount; i += 1) {
    const dt = addDays(startDate, i);
    dayMap.set(toLocalIsoDate(dt), { total: 0, tickets: 0 });
  }

  for (const s of completed) {
    const iso = parseRecordLocalIsoDay(s.createdAt);
    if (!iso || iso < startIso || iso > todayIso) continue;
    const bucket = dayMap.get(iso);
    if (bucket) {
      bucket.total += Number(s.total) || 0;
      bucket.tickets += 1;
    }
  }

  const points: DailySalesPoint[] = [];
  let periodTotal = 0;
  let periodTickets = 0;
  let maxTotal = 0;

  for (let i = 0; i < daysCount; i += 1) {
    const dt = addDays(startDate, i);
    const iso = toLocalIsoDate(dt);
    const entry = dayMap.get(iso) || { total: 0, tickets: 0 };
    periodTotal += entry.total;
    periodTickets += entry.tickets;
    if (entry.total > maxTotal) maxTotal = entry.total;

    const shortDay = dt.toLocaleDateString("es-AR", { weekday: "short" }).replace(".", "");
    const axisLabel =
      daysCount === 7
        ? `${shortDay.charAt(0).toUpperCase()}${shortDay.slice(1, 3)} ${dt.getDate()}`
        : `${dt.getDate()}/${dt.getMonth() + 1}`;
    const fullLabel = dt.toLocaleDateString("es-AR", {
      weekday: "long",
      day: "numeric",
      month: "short",
    });

    points.push({
      dateIso: iso,
      shortLabel: `${dt.getDate()}/${dt.getMonth() + 1}`,
      axisLabel,
      fullLabel,
      total: entry.total,
      tickets: entry.tickets,
      avgTicket: entry.tickets > 0 ? Math.round(entry.total / entry.tickets) : 0,
      isToday: iso === todayIso,
    });
  }

  return {
    points,
    periodTotal,
    periodTickets,
    maxTotal,
    avgDaily: daysCount > 0 ? Math.round(periodTotal / daysCount) : 0,
  };
}

export interface PaymentBreakdownItem {
  method: PosSinglePaymentMethod;
  label: string;
  shortLabel: string;
  color: string;
  amount: number;
  count: number;
  pct: number;
}

export function computePaymentBreakdown(
  sales: PosSale[],
  period: "today" | "week" | "month",
  now: Date = new Date()
): {
  total: number;
  ticketsCount: number;
  items: PaymentBreakdownItem[];
} {
  const startToday = getStartOfLocalDay(now);
  const startWeek = getStartOfCalendarWeekMonday(now);
  const startMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);

  const minMs =
    period === "today"
      ? startToday.getTime()
      : period === "week"
        ? startWeek.getTime()
        : startMonth.getTime();

  const totals: Record<PosSinglePaymentMethod, { amount: number; count: number }> = {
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
  let ticketsCount = 0;

  for (const s of sales) {
    if (s.status === "voided") continue;
    const ms = new Date(s.createdAt).getTime();
    if (Number.isNaN(ms) || ms < minMs) continue;

    ticketsCount += 1;
    const rawSplits = Array.isArray(s.payments) && s.payments.length > 0
      ? s.payments
      : s.paymentMethod !== "Mixto"
        ? [{ method: s.paymentMethod, amount: s.total, reference: "" }]
        : [];

    const splits = rawSplits.map((p) => ({
      ...p,
      method: (p.method === ("QR" as any)
        ? "QR Otros"
        : p.method) as PosSinglePaymentMethod,
    }));

    const seenInSale = new Set<PosSinglePaymentMethod>();
    for (const p of splits) {
      if (!(p.method in totals)) continue;
      const amt = Math.max(0, Number(p.amount) || 0);
      if (amt <= 0) continue;
      totals[p.method].amount += amt;
      grandTotal += amt;
      if (!seenInSale.has(p.method)) {
        totals[p.method].count += 1;
        seenInSale.add(p.method);
      }
    }
  }

  const items: PaymentBreakdownItem[] = PAYMENT_METHOD_ORDER.map((method) => {
    const meta = PAYMENT_METHOD_META[method];
    const row = totals[method];
    const pct =
      grandTotal > 0 ? Math.round((row.amount / grandTotal) * 1000) / 10 : 0;
    return {
      method,
      label: meta.label,
      shortLabel: meta.shortLabel,
      color: meta.color,
      amount: row.amount,
      count: row.count,
      pct,
    };
  }).sort((a, b) => b.amount - a.amount);

  return {
    total: grandTotal,
    ticketsCount,
    items,
  };
}

export type ComparisonPreset =
  | "today"
  | "7d"
  | "month"
  | "prev_month"
  | "3m"
  | "year"
  | "custom";

export interface ComparisonBucket {
  key: string;
  label: string;
  fullLabel: string;
  salesTotal: number;
  purchasesTotal: number;
  salesCount: number;
  purchasesCount: number;
  netDiff: number;
}

export type BalanceResultStatus = "surplus" | "deficit" | "balanced";

export interface PurchasesVsSalesReport {
  startIso: string;
  endIso: string;
  granularity: "day" | "week" | "month";
  salesTotal: number;
  salesCount: number;
  purchasesTotal: number;
  purchasesCount: number;
  netDiff: number;
  absDiff: number;
  status: BalanceResultStatus;
  marginOverPurchasesPct: number | null;
  coverageRatioPct: number | null;
  maxBarValue: number;
  buckets: ComparisonBucket[];
}

export function resolveComparisonDateRange(
  preset: ComparisonPreset,
  customStartIso?: string,
  customEndIso?: string,
  now: Date = new Date()
): { startIso: string; endIso: string } {
  const today = getStartOfLocalDay(now);
  const todayIso = toLocalIsoDate(today);

  if (preset === "today") {
    return { startIso: todayIso, endIso: todayIso };
  }
  if (preset === "7d") {
    return { startIso: toLocalIsoDate(addDays(today, -6)), endIso: todayIso };
  }
  if (preset === "month") {
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    return { startIso: toLocalIsoDate(first), endIso: todayIso };
  }
  if (preset === "prev_month") {
    const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const last = new Date(now.getFullYear(), now.getMonth(), 0);
    return { startIso: toLocalIsoDate(first), endIso: toLocalIsoDate(last) };
  }
  if (preset === "3m") {
    const first = new Date(now.getFullYear(), now.getMonth() - 2, 1);
    return { startIso: toLocalIsoDate(first), endIso: todayIso };
  }
  if (preset === "year") {
    const first = new Date(now.getFullYear(), 0, 1);
    return { startIso: toLocalIsoDate(first), endIso: todayIso };
  }

  const validStart =
    customStartIso && /^\d{4}-\d{2}-\d{2}$/.test(customStartIso)
      ? customStartIso
      : toLocalIsoDate(new Date(now.getFullYear(), now.getMonth(), 1));
  const validEnd =
    customEndIso && /^\d{4}-\d{2}-\d{2}$/.test(customEndIso)
      ? customEndIso
      : todayIso;

  return validStart <= validEnd
    ? { startIso: validStart, endIso: validEnd }
    : { startIso: validEnd, endIso: validStart };
}

export function computePurchasesVsSalesComparison(
  sales: PosSale[],
  purchases: PurchaseRecord[],
  preset: ComparisonPreset,
  customStartIso?: string,
  customEndIso?: string,
  now: Date = new Date()
): PurchasesVsSalesReport {
  const { startIso, endIso } = resolveComparisonDateRange(
    preset,
    customStartIso,
    customEndIso,
    now
  );

  const [sy, sm, sd] = startIso.split("-").map(Number);
  const [ey, em, ed] = endIso.split("-").map(Number);
  const startDate = new Date(sy, (sm || 1) - 1, sd || 1);
  const endDate = new Date(ey, (em || 1) - 1, ed || 1);
  const totalDays =
    Math.max(
      1,
      Math.round((endDate.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000)) + 1
    );

  const granularity: "day" | "week" | "month" =
    totalDays <= 31 ? "day" : totalDays <= 120 ? "week" : "month";

  const bucketMap = new Map<string, ComparisonBucket>();

  if (granularity === "day") {
    for (let i = 0; i < totalDays; i += 1) {
      const dt = addDays(startDate, i);
      const iso = toLocalIsoDate(dt);
      bucketMap.set(iso, {
        key: iso,
        label:
          totalDays === 1
            ? dt.toLocaleDateString("es-AR", { day: "numeric", month: "short" })
            : `${dt.getDate()}/${dt.getMonth() + 1}`,
        fullLabel: dt.toLocaleDateString("es-AR", {
          weekday: "short",
          day: "numeric",
          month: "short",
          year: "numeric",
        }),
        salesTotal: 0,
        purchasesTotal: 0,
        salesCount: 0,
        purchasesCount: 0,
        netDiff: 0,
      });
    }
  } else if (granularity === "week") {
    let cursor = getStartOfCalendarWeekMonday(startDate);
    while (cursor <= endDate) {
      const weekEnd = addDays(cursor, 6);
      const key = toLocalIsoDate(cursor);
      bucketMap.set(key, {
        key,
        label: `Sem ${cursor.getDate()}/${cursor.getMonth() + 1}`,
        fullLabel: `Semana ${cursor.getDate()}/${cursor.getMonth() + 1} al ${weekEnd.getDate()}/${weekEnd.getMonth() + 1}`,
        salesTotal: 0,
        purchasesTotal: 0,
        salesCount: 0,
        purchasesCount: 0,
        netDiff: 0,
      });
      cursor = addDays(cursor, 7);
    }
  } else {
    let cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
    const endMonth = new Date(endDate.getFullYear(), endDate.getMonth(), 1);
    while (cursor <= endMonth) {
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
      const labelRaw = cursor.toLocaleDateString("es-AR", {
        month: "short",
        year: "2-digit",
      });
      const label = labelRaw.charAt(0).toUpperCase() + labelRaw.slice(1);
      bucketMap.set(key, {
        key,
        label,
        fullLabel: cursor.toLocaleDateString("es-AR", {
          month: "long",
          year: "numeric",
        }),
        salesTotal: 0,
        purchasesTotal: 0,
        salesCount: 0,
        purchasesCount: 0,
        netDiff: 0,
      });
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    }
  }

  const resolveBucketKey = (isoDay: string): string => {
    if (granularity === "day") return isoDay;
    if (granularity === "month") return isoDay.slice(0, 7);
    const [y, m, d] = isoDay.split("-").map(Number);
    const mon = getStartOfCalendarWeekMonday(new Date(y, (m || 1) - 1, d || 1));
    return toLocalIsoDate(mon);
  };

  let salesTotal = 0;
  let salesCount = 0;
  for (const s of sales) {
    if (s.status === "voided") continue;
    const iso = parseRecordLocalIsoDay(s.createdAt);
    if (!iso || iso < startIso || iso > endIso) continue;
    const amt = Number(s.total) || 0;
    salesTotal += amt;
    salesCount += 1;
    const key = resolveBucketKey(iso);
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.salesTotal += amt;
      bucket.salesCount += 1;
    }
  }

  let purchasesTotal = 0;
  let purchasesCount = 0;
  for (const p of purchases) {
    const iso =
      parseRecordLocalIsoDay(p.purchaseDate) ??
      parseRecordLocalIsoDay(p.createdAt);
    if (!iso || iso < startIso || iso > endIso) continue;
    const amt = Number(p.total) || 0;
    purchasesTotal += amt;
    purchasesCount += 1;
    const key = resolveBucketKey(iso);
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.purchasesTotal += amt;
      bucket.purchasesCount += 1;
    }
  }

  const buckets = Array.from(bucketMap.values()).map((b) => ({
    ...b,
    netDiff: b.salesTotal - b.purchasesTotal,
  }));

  let maxBarValue = 0;
  for (const b of buckets) {
    if (b.salesTotal > maxBarValue) maxBarValue = b.salesTotal;
    if (b.purchasesTotal > maxBarValue) maxBarValue = b.purchasesTotal;
  }

  const netDiff = Math.round(salesTotal - purchasesTotal);
  const absDiff = Math.abs(netDiff);
  const status: BalanceResultStatus =
    absDiff < 1 ? "balanced" : netDiff > 0 ? "surplus" : "deficit";

  const marginOverPurchasesPct =
    purchasesTotal > 0
      ? Math.round(((salesTotal - purchasesTotal) / purchasesTotal) * 1000) / 10
      : null;

  const coverageRatioPct =
    purchasesTotal > 0
      ? Math.round((salesTotal / purchasesTotal) * 1000) / 10
      : null;

  return {
    startIso,
    endIso,
    granularity,
    salesTotal,
    salesCount,
    purchasesTotal,
    purchasesCount,
    netDiff,
    absDiff,
    status,
    marginOverPurchasesPct,
    coverageRatioPct,
    maxBarValue,
    buckets,
  };
}

export interface TopProductItem {
  wineId: string;
  nombre: string;
  unitsSold: number;
  revenue: number;
  currentStock: number | null;
  outOfStock: boolean;
}

export function computeTopProducts(
  sales: PosSale[],
  wines: WineItem[],
  period: "week" | "month",
  limit = 5,
  now: Date = new Date()
): TopProductItem[] {
  const minMs =
    period === "week"
      ? getStartOfCalendarWeekMonday(now).getTime()
      : new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).getTime();

  const wineById = new Map<string, WineItem>();
  for (const w of wines) {
    wineById.set(w.id, w);
  }

  const agg = new Map<
    string,
    { wineId: string; nombre: string; unitsSold: number; revenue: number }
  >();

  for (const s of sales) {
    if (s.status === "voided") continue;
    const ms = new Date(s.createdAt).getTime();
    if (Number.isNaN(ms) || ms < minMs) continue;

    for (const item of s.items) {
      const key = item.wineId || item.nombre;
      const existing = agg.get(key);
      const qty = Number(item.qty) || 0;
      const rev = Number(item.lineTotal) || 0;
      if (existing) {
        existing.unitsSold += qty;
        existing.revenue += rev;
      } else {
        agg.set(key, {
          wineId: item.wineId,
          nombre: item.nombre,
          unitsSold: qty,
          revenue: rev,
        });
      }
    }
  }

  return Array.from(agg.values())
    .sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold)
    .slice(0, limit)
    .map((entry) => {
      const wine = wineById.get(entry.wineId);
      const stock = wine ? Number(wine.cantidad) || 0 : null;
      return {
        ...entry,
        currentStock: stock,
        outOfStock: wine ? Boolean(wine.outOfStock) || stock === 0 : false,
      };
    });
}

export interface StockHealthSummary {
  totalSkus: number;
  totalUnits: number;
  outOfStockCount: number;
  lowStockCount: number;
}

export function computeStockHealth(
  wines: WineItem[],
  lowStockThreshold = 3
): StockHealthSummary {
  let outOfStockCount = 0;
  let lowStockCount = 0;
  let totalUnits = 0;

  for (const w of wines) {
    const rawQty = Math.round(Number(w.cantidad) || 0);
    const qty = Math.max(0, rawQty);
    totalUnits += qty;
    if (w.outOfStock || rawQty <= 0) {
      outOfStockCount += 1;
    } else if (qty <= lowStockThreshold) {
      lowStockCount += 1;
    }
  }

  return {
    totalSkus: wines.length,
    totalUnits,
    outOfStockCount,
    lowStockCount,
  };
}
