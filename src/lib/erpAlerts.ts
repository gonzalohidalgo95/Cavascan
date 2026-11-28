import {
  getEffectiveCheckStatus,
  getTodayIsoDate,
  isEffectiveCustomerSettlement,
  type Customer,
  type CustomerDebtMovement,
  type ErpAlertConfig,
  type PurchaseRecord,
  type Supplier,
  type SupplierPayment,
} from "../types/erp";

export type DeadlineUrgencyStatus = "overdue" | "today" | "soon" | "future" | "none";

export interface DeadlineAlertInfo {
  status: DeadlineUrgencyStatus;
  daysDiff: number | null;
  isAlert: boolean;
  label: string;
}

export interface SupplierAlertSummary {
  upcomingDebtsCount: number;
  overdueDebtsCount: number;
  upcomingChecksCount: number;
  totalAlertsCount: number;
  nextDueDate: string;
}

export interface UrgentSupplierPurchase {
  purchase: PurchaseRecord;
  balance: number;
  effectiveDueDate: string;
  alert: DeadlineAlertInfo;
}

export interface UrgentSupplierCheck {
  payment: SupplierPayment;
  linkedPurchase: PurchaseRecord | null;
  checkDueDate: string;
  alert: DeadlineAlertInfo;
}

export interface SupplierAlertsEvaluation {
  purchaseAlertMap: Map<string, DeadlineAlertInfo>;
  paymentCheckAlertMap: Map<string, DeadlineAlertInfo>;
  supplierAlertSummaryMap: Map<string, SupplierAlertSummary>;
  urgentPurchases: UrgentSupplierPurchase[];
  urgentChecks: UrgentSupplierCheck[];
  totalAlertsCount: number;
  upcomingDebtsAmount: number;
  overdueDebtsAmount: number;
  upcomingChecksAmount: number;
}

export interface CustomerAlertSummary {
  upcomingDebtsCount: number;
  overdueDebtsCount: number;
  upcomingChecksCount: number;
  totalAlertsCount: number;
  mostUrgentDebtAlert: DeadlineAlertInfo | null;
  mostUrgentCheckAlert: DeadlineAlertInfo | null;
}

export interface UrgentCustomerDebt {
  movement: CustomerDebtMovement;
  remainingAmount: number;
  alert: DeadlineAlertInfo;
}

export interface UrgentCustomerCheck {
  movement: CustomerDebtMovement;
  checkDueDate: string;
  alert: DeadlineAlertInfo;
}

export interface CustomerAlertsEvaluation {
  debtAlertMap: Map<string, DeadlineAlertInfo & { remainingAmount: number }>;
  checkAlertMap: Map<string, DeadlineAlertInfo>;
  customerAlertSummaryMap: Map<string, CustomerAlertSummary>;
  urgentDebts: UrgentCustomerDebt[];
  urgentChecks: UrgentCustomerCheck[];
  totalAlertsCount: number;
  upcomingDebtsAmount: number;
  overdueDebtsAmount: number;
  upcomingChecksAmount: number;
}

export function diffDaysFromToday(
  isoDate: string | undefined,
  todayIso: string = getTodayIsoDate()
): number | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const [ty, tm, td] = todayIso.split("-").map(Number);
  const [dy, dm, dd] = isoDate.split("-").map(Number);
  const tMs = new Date(ty, (tm || 1) - 1, td || 1).getTime();
  const dMs = new Date(dy, (dm || 1) - 1, dd || 1).getTime();
  return Math.round((dMs - tMs) / (1000 * 60 * 60 * 24));
}

export function classifyDeadlineProximity(
  dueDate: string | undefined,
  windowDays: number,
  upcomingEnabled: boolean,
  overdueEnabled: boolean,
  todayIso: string = getTodayIsoDate()
): DeadlineAlertInfo {
  const daysDiff = diffDaysFromToday(dueDate, todayIso);
  if (daysDiff === null) {
    return { status: "none", daysDiff: null, isAlert: false, label: "" };
  }

  if (daysDiff < 0) {
    const absDays = Math.abs(daysDiff);
    return {
      status: "overdue",
      daysDiff,
      isAlert: overdueEnabled,
      label: absDays === 1 ? "Vencida hace 1 d" : `Vencida hace ${absDays} d`,
    };
  }

  if (daysDiff === 0) {
    return {
      status: "today",
      daysDiff: 0,
      isAlert: upcomingEnabled || overdueEnabled,
      label: "Vence hoy",
    };
  }

  if (daysDiff <= Math.max(1, windowDays)) {
    return {
      status: "soon",
      daysDiff,
      isAlert: upcomingEnabled,
      label: daysDiff === 1 ? "Vence mañana" : `Vence en ${daysDiff} d`,
    };
  }

  return {
    status: "future",
    daysDiff,
    isAlert: false,
    label: `En ${daysDiff} d`,
  };
}

export function getPurchaseEffectiveDueDate(purchase: PurchaseRecord): string {
  const unpaidInstallments = (purchase.paymentSchedule ?? [])
    .filter((item) => !item.paid && /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate))
    .map((item) => item.dueDate)
    .sort((a, b) => a.localeCompare(b));
  if (unpaidInstallments.length > 0) {
    return unpaidInstallments[0];
  }
  return purchase.dueDate || "";
}

export function evaluateSupplierAlerts(
  suppliers: Supplier[],
  purchases: PurchaseRecord[],
  supplierPayments: SupplierPayment[],
  config: ErpAlertConfig,
  todayIso: string = getTodayIsoDate()
): SupplierAlertsEvaluation {
  const purchaseAlertMap = new Map<string, DeadlineAlertInfo>();
  const paymentCheckAlertMap = new Map<string, DeadlineAlertInfo>();
  const supplierAlertSummaryMap = new Map<string, SupplierAlertSummary>();

  const ensureSummary = (supplierId: string): SupplierAlertSummary => {
    let cur = supplierAlertSummaryMap.get(supplierId);
    if (!cur) {
      cur = {
        upcomingDebtsCount: 0,
        overdueDebtsCount: 0,
        upcomingChecksCount: 0,
        totalAlertsCount: 0,
        nextDueDate: "",
      };
      supplierAlertSummaryMap.set(supplierId, cur);
    }
    return cur;
  };

  for (const s of suppliers) {
    ensureSummary(s.id);
  }

  const urgentPurchases: UrgentSupplierPurchase[] = [];
  let upcomingDebtsAmount = 0;
  let overdueDebtsAmount = 0;

  for (const p of purchases) {
    const balance = Math.max(0, Math.round((p.total - p.paidAmount) * 100) / 100);
    if (balance <= 0.01) continue;

    const effectiveDueDate = getPurchaseEffectiveDueDate(p);
    const alert = classifyDeadlineProximity(
      effectiveDueDate,
      config.suppliersDebtsDays,
      config.suppliersDebtsEnabled,
      config.suppliersOverdueEnabled,
      todayIso
    );
    purchaseAlertMap.set(p.id, alert);

    if (alert.isAlert) {
      urgentPurchases.push({ purchase: p, balance, effectiveDueDate, alert });
      const sum = ensureSummary(p.supplierId);
      if (alert.status === "overdue") {
        sum.overdueDebtsCount += 1;
        overdueDebtsAmount += balance;
      } else {
        sum.upcomingDebtsCount += 1;
        upcomingDebtsAmount += balance;
      }
      sum.totalAlertsCount += 1;
      if (effectiveDueDate && (!sum.nextDueDate || effectiveDueDate < sum.nextDueDate)) {
        sum.nextDueDate = effectiveDueDate;
      }
    }
  }

  const purchasesById = new Map(purchases.map((p) => [p.id, p]));
  const urgentChecks: UrgentSupplierCheck[] = [];
  let upcomingChecksAmount = 0;

  for (const pay of supplierPayments) {
    if (pay.method !== "Cheque") continue;
    const effStatus = getEffectiveCheckStatus(
      {
        method: pay.method,
        checkDueDate: pay.checkDueDate,
        checkStatus: pay.checkStatus,
      },
      todayIso
    );
    if (effStatus !== "pending") continue;

    const checkDueDate = pay.checkDueDate || pay.paymentDate;
    const rawAlert = classifyDeadlineProximity(
      checkDueDate,
      config.suppliersChecksDays,
      config.suppliersChecksEnabled,
      config.suppliersOverdueEnabled,
      todayIso
    );
    const alert: DeadlineAlertInfo = {
      ...rawAlert,
      label:
        rawAlert.status === "today"
          ? "Cheque vence hoy"
          : rawAlert.status === "soon"
            ? rawAlert.daysDiff === 1
              ? "Cheque mañana"
              : `Cheque en ${rawAlert.daysDiff} d`
            : rawAlert.status === "overdue"
              ? `Cheque vencido hace ${Math.abs(rawAlert.daysDiff ?? 0)} d`
              : rawAlert.label,
    };
    paymentCheckAlertMap.set(pay.id, alert);

    if (alert.isAlert) {
      urgentChecks.push({
        payment: pay,
        linkedPurchase: pay.purchaseId ? purchasesById.get(pay.purchaseId) ?? null : null,
        checkDueDate,
        alert,
      });
      upcomingChecksAmount += pay.amount;
      const sum = ensureSummary(pay.supplierId);
      sum.upcomingChecksCount += 1;
      sum.totalAlertsCount += 1;
      if (checkDueDate && (!sum.nextDueDate || checkDueDate < sum.nextDueDate)) {
        sum.nextDueDate = checkDueDate;
      }
    }
  }

  urgentPurchases.sort(
    (a, b) => (a.alert.daysDiff ?? 9999) - (b.alert.daysDiff ?? 9999)
  );
  urgentChecks.sort(
    (a, b) => (a.alert.daysDiff ?? 9999) - (b.alert.daysDiff ?? 9999)
  );

  return {
    purchaseAlertMap,
    paymentCheckAlertMap,
    supplierAlertSummaryMap,
    urgentPurchases,
    urgentChecks,
    totalAlertsCount: urgentPurchases.length + urgentChecks.length,
    upcomingDebtsAmount: Math.round(upcomingDebtsAmount * 100) / 100,
    overdueDebtsAmount: Math.round(overdueDebtsAmount * 100) / 100,
    upcomingChecksAmount: Math.round(upcomingChecksAmount * 100) / 100,
  };
}

export function evaluateCustomerAlerts(
  customers: Customer[],
  debtMovements: CustomerDebtMovement[],
  config: ErpAlertConfig,
  todayIso: string = getTodayIsoDate()
): CustomerAlertsEvaluation {
  const debtAlertMap = new Map<string, DeadlineAlertInfo & { remainingAmount: number }>();
  const checkAlertMap = new Map<string, DeadlineAlertInfo>();
  const customerAlertSummaryMap = new Map<string, CustomerAlertSummary>();

  const ensureSummary = (customerId: string): CustomerAlertSummary => {
    let cur = customerAlertSummaryMap.get(customerId);
    if (!cur) {
      cur = {
        upcomingDebtsCount: 0,
        overdueDebtsCount: 0,
        upcomingChecksCount: 0,
        totalAlertsCount: 0,
        mostUrgentDebtAlert: null,
        mostUrgentCheckAlert: null,
      };
      customerAlertSummaryMap.set(customerId, cur);
    }
    return cur;
  };

  for (const c of customers) {
    ensureSummary(c.id);
  }

  // Group effective payments and debt charges per customer for FIFO allocation
  const paidByCustomer = new Map<string, number>();
  const debtsByCustomer = new Map<string, CustomerDebtMovement[]>();

  for (const m of debtMovements) {
    if (m.kind === "payment") {
      if (isEffectiveCustomerSettlement(m, todayIso)) {
        paidByCustomer.set(
          m.customerId,
          (paidByCustomer.get(m.customerId) ?? 0) + m.amount
        );
      }
    } else {
      const list = debtsByCustomer.get(m.customerId) ?? [];
      list.push(m);
      debtsByCustomer.set(m.customerId, list);
    }
  }

  const urgentDebts: UrgentCustomerDebt[] = [];
  let upcomingDebtsAmount = 0;
  let overdueDebtsAmount = 0;

  for (const [customerId, debts] of debtsByCustomer.entries()) {
    const sortedDebts = [...debts].sort((a, b) => {
      const byDate = (a.movementDate || "").localeCompare(b.movementDate || "");
      if (byDate !== 0) return byDate;
      return (a.createdAt || "").localeCompare(b.createdAt || "");
    });

    let remainingCredit = paidByCustomer.get(customerId) ?? 0;

    for (const d of sortedDebts) {
      const covered = Math.min(d.amount, Math.max(0, remainingCredit));
      remainingCredit = Math.max(0, remainingCredit - covered);
      const remainingAmount = Math.max(
        0,
        Math.round((d.amount - covered) * 100) / 100
      );

      if (remainingAmount <= 0.01) continue;

      const alert = classifyDeadlineProximity(
        d.dueDate,
        config.customersDebtsDays,
        config.customersDebtsEnabled,
        config.customersOverdueEnabled,
        todayIso
      );
      debtAlertMap.set(d.id, { ...alert, remainingAmount });

      if (alert.isAlert) {
        urgentDebts.push({ movement: d, remainingAmount, alert });
        const sum = ensureSummary(customerId);
        if (alert.status === "overdue") {
          sum.overdueDebtsCount += 1;
          overdueDebtsAmount += remainingAmount;
        } else {
          sum.upcomingDebtsCount += 1;
          upcomingDebtsAmount += remainingAmount;
        }
        sum.totalAlertsCount += 1;
        if (
          !sum.mostUrgentDebtAlert ||
          (alert.daysDiff ?? 9999) < (sum.mostUrgentDebtAlert.daysDiff ?? 9999)
        ) {
          sum.mostUrgentDebtAlert = alert;
        }
      }
    }
  }

  const urgentChecks: UrgentCustomerCheck[] = [];
  let upcomingChecksAmount = 0;

  for (const m of debtMovements) {
    if (m.kind !== "payment" || m.paymentMethod !== "Cheque") continue;
    const effStatus = getEffectiveCheckStatus(
      {
        paymentMethod: m.paymentMethod,
        checkDueDate: m.checkDueDate,
        checkStatus: m.checkStatus,
      },
      todayIso
    );
    if (effStatus !== "pending") continue;

    const checkDueDate = m.checkDueDate || m.movementDate;
    const rawAlert = classifyDeadlineProximity(
      checkDueDate,
      config.customersChecksDays,
      config.customersChecksEnabled,
      config.customersOverdueEnabled,
      todayIso
    );
    const alert: DeadlineAlertInfo = {
      ...rawAlert,
      label:
        rawAlert.status === "today"
          ? "Cheque vence hoy"
          : rawAlert.status === "soon"
            ? rawAlert.daysDiff === 1
              ? "Cheque mañana"
              : `Cheque en ${rawAlert.daysDiff} d`
            : rawAlert.status === "overdue"
              ? `Cheque vencido hace ${Math.abs(rawAlert.daysDiff ?? 0)} d`
              : rawAlert.label,
    };
    checkAlertMap.set(m.id, alert);

    if (alert.isAlert) {
      urgentChecks.push({ movement: m, checkDueDate, alert });
      upcomingChecksAmount += m.amount;
      const sum = ensureSummary(m.customerId);
      sum.upcomingChecksCount += 1;
      sum.totalAlertsCount += 1;
      if (
        !sum.mostUrgentCheckAlert ||
        (alert.daysDiff ?? 9999) < (sum.mostUrgentCheckAlert.daysDiff ?? 9999)
      ) {
        sum.mostUrgentCheckAlert = alert;
      }
    }
  }

  urgentDebts.sort(
    (a, b) => (a.alert.daysDiff ?? 9999) - (b.alert.daysDiff ?? 9999)
  );
  urgentChecks.sort(
    (a, b) => (a.alert.daysDiff ?? 9999) - (b.alert.daysDiff ?? 9999)
  );

  return {
    debtAlertMap,
    checkAlertMap,
    customerAlertSummaryMap,
    urgentDebts,
    urgentChecks,
    totalAlertsCount: urgentDebts.length + urgentChecks.length,
    upcomingDebtsAmount: Math.round(upcomingDebtsAmount * 100) / 100,
    overdueDebtsAmount: Math.round(overdueDebtsAmount * 100) / 100,
    upcomingChecksAmount: Math.round(upcomingChecksAmount * 100) / 100,
  };
}
