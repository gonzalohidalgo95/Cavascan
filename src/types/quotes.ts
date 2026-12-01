import type { OrderComboComponent, PosItemDiscountType } from "./wine";

export type QuoteStatus =
  | "draft"
  | "pending"
  | "confirmed"
  | "invoiced"
  | "expired"
  | "cancelled";

export type QuoteCustomerType = "final_consumer" | "registered_customer";

export interface QuoteItem {
  wineId: string;
  variantId: string;
  nombre: string;
  variantLabel: string;
  codigoBarra: string;
  qty: number;
  unitPrice: number;
  discountType?: PosItemDiscountType;
  discountValue?: number;
  discountAmount?: number;
  lineTotal: number;
  isCustomItem?: boolean;
  promoId?: string;
  promoName?: string;
  promoType?: "combo" | "product_qty" | "winery_qty" | "category_qty";
  comboComponents?: OrderComboComponent[];
}

export interface QuoteRecord {
  id: string;
  ownerId?: string;
  quoteNumber: number;
  status: QuoteStatus;
  customerType: QuoteCustomerType;
  customerId?: string;
  customerName: string;
  customerTaxId?: string;
  customerPhone?: string;
  customerEmail?: string;
  customerAddress?: string;
  priceTier: "retail" | "wholesale";
  issueDate: string; // YYYY-MM-DD
  validUntil: string; // YYYY-MM-DD
  items: QuoteItem[];
  subtotal: number;
  adjustmentAmount: number;
  adjustmentLabel: string;
  total: number;
  notes: string;
  customerNotes: string;
  confirmedAt?: string;
  invoicedAt?: string;
  posSaleId?: string;
  posTicketNumber?: number;
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
}

export function formatQuoteNumber(num: number): string {
  return `PRES-${String(Math.max(1, Math.round(num || 1))).padStart(5, "0")}`;
}

export function getTodayQuoteIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function addDaysToIsoDate(baseIsoDate: string, days: number): string {
  const safeDays = Math.max(0, Math.round(days || 0));
  const parts = (baseIsoDate || getTodayQuoteIsoDate()).split("-").map(Number);
  const dt =
    parts.length === 3 && parts.every((n) => Number.isFinite(n))
      ? new Date(parts[0], parts[1] - 1, parts[2])
      : new Date();
  dt.setDate(dt.getDate() + safeDays);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const day = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function getEffectiveQuoteStatus(
  quote: Pick<QuoteRecord, "status" | "validUntil">,
  todayIso = getTodayQuoteIsoDate()
): QuoteStatus {
  if (quote.status === "invoiced" || quote.status === "cancelled") {
    return quote.status;
  }
  if (
    (quote.status === "draft" || quote.status === "pending" || quote.status === "confirmed") &&
    quote.validUntil &&
    quote.validUntil < todayIso
  ) {
    return "expired";
  }
  return quote.status;
}
