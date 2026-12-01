export type CashMovementType = "cash_in" | "cash_out";

export interface CashMovement {
  id: string;
  type: CashMovementType;
  amount: number;
  reason: string;
  operatorName: string;
  createdAt: string;
}

export interface CashDenominationBreakdown {
  b20000?: number;
  b10000?: number;
  b2000?: number;
  b1000?: number;
  b500?: number;
  b200?: number;
  b100?: number;
  b50?: number;
  coins?: number;
}

export interface CashShiftPaymentSummary {
  cash: number;
  transfer: number;
  qr: number;
  debit: number;
  credit: number;
  account: number;
  other: number;
  totalSales: number;
  salesCount: number;
  cashSalesCount: number;
}

export interface CashShift {
  id: string;
  tenantUid: string;
  shiftName: string;
  operatorName: string;
  openedAt: string;
  closedAt: string | null;
  status: "open" | "closed";
  openingCash: number;
  movements: CashMovement[];
  summary: CashShiftPaymentSummary;
  expectedCash: number;
  countedCash: number | null;
  difference: number | null;
  denominationBreakdown?: CashDenominationBreakdown;
  openingNotes?: string;
  closingNotes?: string;
  openedByUid?: string;
  closedByUid?: string;
  closedByName?: string;
  createdAt: string;
  updatedAt: string;
}
