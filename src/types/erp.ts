export type ArticlesSubTab =
  | "manual"
  | "scanner"
  | "import_file"
  | "inventory"
  | "global_catalog"
  | "stores";

export type SuppliersSubTab = "add" | "list" | "debts" | "payments";

export type CustomersSubTab = "add" | "list" | "debts" | "credit_notes";

export type PurchasesSubTab = "register" | "scan_invoice" | "control";

export interface ScannedInvoiceTax {
  presetId?: string;
  label: string;
  kind: "percent" | "fixed";
  rateOrAmount: number;
  amount: number;
}

export interface ScannedInvoiceItem {
  rawDescription: string;
  nombre: string;
  bodega: string;
  varietal: string;
  tipo: string;
  volumen: string;
  codigoBarra: string;
  codigoProveedor: string;
  entryMode: "box" | "unit";
  quantity: number;
  unitsPerBox: number;
  priceInputMode: "box" | "unit";
  unitPrice: number;
  discountPercent: number | null;
  priceIncludesTax: boolean;
  lineSubtotalNet: number;
}

export interface ScannedInvoiceResult {
  supplier: {
    name: string;
    cuit: string;
    phone: string;
    address: string;
    email: string;
  };
  receipt: {
    receiptType: PurchaseReceiptType;
    receiptNumber: string;
    purchaseDate: string;
    paymentTerm: PaymentTermType;
    termDays: number;
    dueDate: string;
    notes: string;
  };
  items: ScannedInvoiceItem[];
  taxes: ScannedInvoiceTax[];
  summary: {
    netSubtotal: number;
    discountTotal: number;
    taxTotal: number;
    printedTotal: number;
  };
  warnings?: string[];
}

export interface ImportedPurchaseDraftLine {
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

export interface ImportedPurchaseDraftTax {
  id: string;
  label: string;
  kind: "percent" | "fixed";
  rateOrAmount: number;
  enabled: boolean;
  isCustom?: boolean;
}

export interface ImportedPurchaseDraft {
  draftId: string;
  supplierId: string;
  purchaseDate: string;
  receiptType: PurchaseReceiptType;
  receiptNumber: string;
  paymentTerm: PaymentTermType;
  customTermDays: number;
  dueDate: string;
  notes: string;
  lines: ImportedPurchaseDraftLine[];
  taxes: ImportedPurchaseDraftTax[];
}

export type PaymentTermType =
  | "immediate"
  | "7d"
  | "15d"
  | "30d"
  | "60d"
  | "90d"
  | "custom";

export const PAYMENT_TERM_OPTIONS: Array<{
  id: PaymentTermType;
  label: string;
  shortLabel: string;
  days: number;
}> = [
  { id: "immediate", label: "En el momento (Contado)", shortLabel: "Contado", days: 0 },
  { id: "7d", label: "7 días", shortLabel: "7 días", days: 7 },
  { id: "15d", label: "15 días", shortLabel: "15 días", days: 15 },
  { id: "30d", label: "30 días", shortLabel: "30 días", days: 30 },
  { id: "60d", label: "60 días", shortLabel: "60 días", days: 60 },
  { id: "90d", label: "90 días", shortLabel: "90 días", days: 90 },
  { id: "custom", label: "Otro plazo personalizado", shortLabel: "Otro plazo", days: 30 },
];

export type PurchaseReceiptType =
  | "Factura A"
  | "Factura B"
  | "Factura C"
  | "Remito"
  | "Ticket"
  | "Nota de Credito"
  | "Presupuesto"
  | "Otro";

export const PURCHASE_RECEIPT_TYPES: PurchaseReceiptType[] = [
  "Factura A",
  "Factura B",
  "Factura C",
  "Remito",
  "Ticket",
  "Nota de Credito",
  "Presupuesto",
  "Otro",
];

export type SupplierPaymentMethod =
  | "Efectivo"
  | "Transferencia"
  | "Cheque"
  | "QR"
  | "Posnet Debito"
  | "Posnet Credito"
  | "Otro";

export const SUPPLIER_PAYMENT_METHODS: SupplierPaymentMethod[] = [
  "Efectivo",
  "Transferencia",
  "Cheque",
  "QR",
  "Posnet Debito",
  "Posnet Credito",
  "Otro",
];

export type CustomerMovementPaymentMethod =
  | "Cuenta Corriente"
  | "Efectivo"
  | "Transferencia"
  | "Cheque"
  | "Nota de Credito"
  | "QR"
  | "Posnet Debito"
  | "Posnet Credito"
  | "Otro";

export const CUSTOMER_PAYMENT_METHODS: CustomerMovementPaymentMethod[] = [
  "Efectivo",
  "Transferencia",
  "Cheque",
  "QR",
  "Posnet Debito",
  "Posnet Credito",
  "Otro",
];

export type CheckStatus = "pending" | "cleared" | "rejected";

export interface Supplier {
  id: string;
  name: string;
  cuit: string;
  phone: string;
  email: string;
  address: string;
  category: string;
  defaultTerm: PaymentTermType;
  defaultTermDays: number;
  notes: string;
  wineries?: string[];
  suppliedWineIds?: string[];
  suppliedProductsNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Customer {
  id: string;
  name: string;
  taxId: string;
  phone: string;
  email: string;
  address: string;
  creditLimit: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseTaxPreset {
  id: string;
  label: string;
  kind: "percent" | "fixed";
  defaultRateOrAmount: number;
}

export const PURCHASE_TAX_PRESETS: PurchaseTaxPreset[] = [
  { id: "iva_21", label: "IVA 21%", kind: "percent", defaultRateOrAmount: 21 },
  { id: "iva_105", label: "IVA 10,5%", kind: "percent", defaultRateOrAmount: 10.5 },
  { id: "iva_27", label: "IVA 27%", kind: "percent", defaultRateOrAmount: 27 },
  { id: "perc_iva", label: "Percepción IVA", kind: "percent", defaultRateOrAmount: 3 },
  { id: "perc_iibb", label: "Percepción IIBB", kind: "percent", defaultRateOrAmount: 3.5 },
  { id: "imp_internos", label: "Impuestos Internos", kind: "percent", defaultRateOrAmount: 8 },
  { id: "perc_ganancias", label: "Percepción Ganancias", kind: "percent", defaultRateOrAmount: 2 },
  { id: "perc_municipal", label: "Tasa / Perc. Municipal", kind: "percent", defaultRateOrAmount: 1.5 },
  { id: "flete_otros", label: "Flete / Otros cargos", kind: "fixed", defaultRateOrAmount: 0 },
];

export interface PurchaseTaxLine {
  id: string;
  label: string;
  kind: "percent" | "fixed";
  rateOrAmount: number;
  amount: number;
}

export interface PurchaseItemLine {
  wineId: string;
  nombre: string;
  codigoBarra: string;
  entryMode: "unit" | "box";
  boxCount: number;
  unitsPerBox: number;
  totalUnits: number;
  priceIncludesTax: boolean;
  priceInputMode: "unit" | "box";
  enteredPrice: number;
  netUnitCost: number;
  netLineTotal: number;
  lineTotal: number;
}

export interface PurchaseScheduleItem {
  id: string;
  dueDate: string;
  amount: number;
  note: string;
  paid: boolean;
}

export type PurchasePaymentStatus = "paid" | "partial" | "pending";

export interface PurchaseRecord {
  id: string;
  supplierId: string;
  supplierName: string;
  purchaseDate: string;
  receiptType: PurchaseReceiptType;
  receiptNumber: string;
  paymentTerm: PaymentTermType;
  termDays: number;
  dueDate: string;
  paymentSchedule: PurchaseScheduleItem[];
  items: PurchaseItemLine[];
  taxes: PurchaseTaxLine[];
  netSubtotal: number;
  taxTotal: number;
  total: number;
  paidAmount: number;
  paymentStatus: PurchasePaymentStatus;
  stockApplied: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface PurchasePriceDecision {
  wineId: string;
  updateCost: boolean;
  newCost: number | null;
  updateRetail: boolean;
  newRetail: number | null;
  newRetailMarkupMode?: "percent" | "fixed";
  newRetailMarkupValue?: number | null;
  updateWholesale: boolean;
  newWholesale: number | null;
  newWholesaleMarkupMode?: "percent" | "fixed";
  newWholesaleMarkupValue?: number | null;
}

export interface SupplierPayment {
  id: string;
  supplierId: string;
  supplierName: string;
  purchaseId: string;
  purchaseLabel: string;
  paymentDate: string;
  amount: number;
  method: SupplierPaymentMethod;
  isFullPayment: boolean;
  reference: string;
  notes: string;
  checkNumber?: string;
  checkBank?: string;
  checkDueDate?: string;
  checkStatus?: CheckStatus;
  checkStatusUpdatedAt?: string;
  checkRejectionReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerDebtMovement {
  id: string;
  customerId: string;
  customerName: string;
  kind: "debt" | "payment";
  saleId: string;
  ticketLabel: string;
  movementDate: string;
  dueDate: string;
  amount: number;
  paymentMethod: CustomerMovementPaymentMethod;
  reference: string;
  notes: string;
  checkNumber?: string;
  checkBank?: string;
  checkDueDate?: string;
  checkStatus?: CheckStatus;
  checkStatusUpdatedAt?: string;
  checkRejectionReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreditNoteComboComponent {
  wineId: string;
  variantId: string;
  nombre: string;
  variantLabel: string;
  qty: number;
}

export interface CreditNoteItem {
  wineId: string;
  variantId: string;
  nombre: string;
  variantLabel: string;
  codigoBarra: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  comboComponents?: CreditNoteComboComponent[];
}

export interface CreditNote {
  id: string;
  noteNumber: number;
  customerId: string;
  customerName: string;
  saleId: string;
  saleTicketNumber: number;
  movementDate: string;
  items: CreditNoteItem[];
  subtotal: number;
  total: number;
  creditToAccount: boolean;
  notes: string;
  status: "emitted";
  createdAt: string;
  updatedAt: string;
}

export function getEffectiveCheckStatus(
  record: {
    method?: string;
    paymentMethod?: string;
    checkDueDate?: string;
    checkStatus?: CheckStatus;
  },
  todayIso = getTodayIsoDate()
): CheckStatus {
  const m = record.method || record.paymentMethod || "";
  if (m !== "Cheque") return "cleared";
  if (record.checkStatus === "rejected") return "rejected";
  if (record.checkStatus === "cleared") return "cleared";
  if (record.checkDueDate && /^\d{4}-\d{2}-\d{2}$/.test(record.checkDueDate)) {
    return record.checkDueDate <= todayIso ? "cleared" : "pending";
  }
  return "cleared";
}

export function isEffectiveSupplierPayment(
  payment: SupplierPayment,
  todayIso = getTodayIsoDate()
): boolean {
  if (payment.method !== "Cheque") return true;
  return (
    getEffectiveCheckStatus(
      {
        method: payment.method,
        checkDueDate: payment.checkDueDate,
        checkStatus: payment.checkStatus,
      },
      todayIso
    ) === "cleared"
  );
}

export function isEffectiveCustomerSettlement(
  movement: CustomerDebtMovement,
  todayIso = getTodayIsoDate()
): boolean {
  if (movement.kind !== "payment") return true;
  if (movement.paymentMethod !== "Cheque") return true;
  return (
    getEffectiveCheckStatus(
      {
        paymentMethod: movement.paymentMethod,
        checkDueDate: movement.checkDueDate,
        checkStatus: movement.checkStatus,
      },
      todayIso
    ) === "cleared"
  );
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDaysToIsoDate(baseDate: string, days: number): string {
  const safeBase = /^\d{4}-\d{2}-\d{2}$/.test(baseDate)
    ? baseDate
    : getTodayIsoDate();
  const [y, m, d] = safeBase.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + Math.max(0, Math.round(days || 0)));
  const ny = dt.getFullYear();
  const nm = String(dt.getMonth() + 1).padStart(2, "0");
  const nd = String(dt.getDate()).padStart(2, "0");
  return `${ny}-${nm}-${nd}`;
}

export function resolveTermDays(term: PaymentTermType, customDays?: number): number {
  if (term === "immediate") return 0;
  if (term === "7d") return 7;
  if (term === "15d") return 15;
  if (term === "30d") return 30;
  if (term === "60d") return 60;
  if (term === "90d") return 90;
  return Math.max(0, Math.min(3650, Math.round(Number(customDays) || 0)));
}

export function formatPaymentTermLabel(term: PaymentTermType, termDays: number): string {
  if (term === "immediate" || termDays === 0) return "En el momento";
  if (term === "custom") return `${termDays} días (personalizado)`;
  const preset = PAYMENT_TERM_OPTIONS.find((o) => o.id === term);
  return preset ? preset.shortLabel : `${termDays} días`;
}

export function computePurchaseTotals(
  rawItems: Array<{
    wineId: string;
    nombre: string;
    codigoBarra: string;
    entryMode: "unit" | "box";
    boxCount: number;
    unitsPerBox: number;
    priceIncludesTax: boolean;
    priceInputMode: "unit" | "box";
    enteredPrice: number;
  }>,
  activeTaxes: Array<{
    id: string;
    label: string;
    kind: "percent" | "fixed";
    rateOrAmount: number;
  }>
): {
  items: PurchaseItemLine[];
  taxes: PurchaseTaxLine[];
  netSubtotal: number;
  taxTotal: number;
  total: number;
} {
  const percentRateSum = activeTaxes
    .filter((t) => t.kind === "percent")
    .reduce((acc, t) => acc + Math.max(0, Number(t.rateOrAmount) || 0), 0);
  const taxDivisor = 1 + percentRateSum / 100;

  let netSubtotal = 0;

  const items: PurchaseItemLine[] = rawItems.map((raw) => {
    const safeUnitsPerBox =
      raw.entryMode === "box" ? Math.max(1, Math.round(Number(raw.unitsPerBox) || 1)) : 1;
    const safeBoxCount =
      raw.entryMode === "box" ? Math.max(1, Math.round(Number(raw.boxCount) || 1)) : Math.max(1, Math.round(Number(raw.boxCount) || 1));
    const totalUnits =
      raw.entryMode === "box" ? safeBoxCount * safeUnitsPerBox : safeBoxCount;

    const safeEnteredPrice = Math.max(0, Number(raw.enteredPrice) || 0);

    // Determine gross entered total for the line
    let enteredLineAmount = 0;
    if (raw.priceInputMode === "box" && raw.entryMode === "box") {
      enteredLineAmount = safeEnteredPrice * safeBoxCount;
    } else {
      enteredLineAmount = safeEnteredPrice * totalUnits;
    }

    const netLineTotal = raw.priceIncludesTax
      ? Math.round((enteredLineAmount / Math.max(1, taxDivisor)) * 100) / 100
      : Math.round(enteredLineAmount * 100) / 100;

    const netUnitCost =
      totalUnits > 0 ? Math.round((netLineTotal / totalUnits) * 100) / 100 : 0;

    netSubtotal += netLineTotal;

    const lineTotalWithPct = raw.priceIncludesTax
      ? Math.round(enteredLineAmount * 100) / 100
      : Math.round(netLineTotal * taxDivisor * 100) / 100;

    return {
      wineId: raw.wineId,
      nombre: raw.nombre,
      codigoBarra: raw.codigoBarra,
      entryMode: raw.entryMode,
      boxCount: safeBoxCount,
      unitsPerBox: safeUnitsPerBox,
      totalUnits,
      priceIncludesTax: raw.priceIncludesTax,
      priceInputMode: raw.priceInputMode,
      enteredPrice: Math.round(safeEnteredPrice * 100) / 100,
      netUnitCost,
      netLineTotal,
      lineTotal: lineTotalWithPct,
    };
  });

  netSubtotal = Math.round(netSubtotal * 100) / 100;

  let taxTotal = 0;
  const taxes: PurchaseTaxLine[] = activeTaxes.map((t) => {
    const rateOrAmount = Math.max(0, Number(t.rateOrAmount) || 0);
    const amount =
      t.kind === "percent"
        ? Math.round(((netSubtotal * rateOrAmount) / 100) * 100) / 100
        : Math.round(rateOrAmount * 100) / 100;
    taxTotal += amount;
    return {
      id: t.id,
      label: t.label,
      kind: t.kind,
      rateOrAmount,
      amount,
    };
  });

  taxTotal = Math.round(taxTotal * 100) / 100;
  const total = Math.round((netSubtotal + taxTotal) * 100) / 100;

  return {
    items,
    taxes,
    netSubtotal,
    taxTotal,
    total,
  };
}

export interface ErpAlertConfig {
  suppliersChecksEnabled: boolean;
  suppliersChecksDays: number;
  suppliersDebtsEnabled: boolean;
  suppliersDebtsDays: number;
  suppliersOverdueEnabled: boolean;
  customersChecksEnabled: boolean;
  customersChecksDays: number;
  customersDebtsEnabled: boolean;
  customersDebtsDays: number;
  customersOverdueEnabled: boolean;
  updatedAt?: string;
}

export const DEFAULT_ERP_ALERT_CONFIG: ErpAlertConfig = {
  suppliersChecksEnabled: true,
  suppliersChecksDays: 7,
  suppliersDebtsEnabled: true,
  suppliersDebtsDays: 7,
  suppliersOverdueEnabled: true,
  customersChecksEnabled: true,
  customersChecksDays: 7,
  customersDebtsEnabled: true,
  customersDebtsDays: 7,
  customersOverdueEnabled: true,
};

function clampAlertDays(val: unknown, fallback = 7): number {
  const num = Math.round(Number(val));
  if (!Number.isFinite(num)) return fallback;
  return Math.min(90, Math.max(1, num));
}

export function sanitizeErpAlertConfig(
  raw?: Partial<ErpAlertConfig> | null
): ErpAlertConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_ERP_ALERT_CONFIG };
  }
  return {
    suppliersChecksEnabled:
      typeof raw.suppliersChecksEnabled === "boolean"
        ? raw.suppliersChecksEnabled
        : DEFAULT_ERP_ALERT_CONFIG.suppliersChecksEnabled,
    suppliersChecksDays: clampAlertDays(
      raw.suppliersChecksDays,
      DEFAULT_ERP_ALERT_CONFIG.suppliersChecksDays
    ),
    suppliersDebtsEnabled:
      typeof raw.suppliersDebtsEnabled === "boolean"
        ? raw.suppliersDebtsEnabled
        : DEFAULT_ERP_ALERT_CONFIG.suppliersDebtsEnabled,
    suppliersDebtsDays: clampAlertDays(
      raw.suppliersDebtsDays,
      DEFAULT_ERP_ALERT_CONFIG.suppliersDebtsDays
    ),
    suppliersOverdueEnabled:
      typeof raw.suppliersOverdueEnabled === "boolean"
        ? raw.suppliersOverdueEnabled
        : DEFAULT_ERP_ALERT_CONFIG.suppliersOverdueEnabled,
    customersChecksEnabled:
      typeof raw.customersChecksEnabled === "boolean"
        ? raw.customersChecksEnabled
        : DEFAULT_ERP_ALERT_CONFIG.customersChecksEnabled,
    customersChecksDays: clampAlertDays(
      raw.customersChecksDays,
      DEFAULT_ERP_ALERT_CONFIG.customersChecksDays
    ),
    customersDebtsEnabled:
      typeof raw.customersDebtsEnabled === "boolean"
        ? raw.customersDebtsEnabled
        : DEFAULT_ERP_ALERT_CONFIG.customersDebtsEnabled,
    customersDebtsDays: clampAlertDays(
      raw.customersDebtsDays,
      DEFAULT_ERP_ALERT_CONFIG.customersDebtsDays
    ),
    customersOverdueEnabled:
      typeof raw.customersOverdueEnabled === "boolean"
        ? raw.customersOverdueEnabled
        : DEFAULT_ERP_ALERT_CONFIG.customersOverdueEnabled,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
  };
}

export * from "./cashShift";

