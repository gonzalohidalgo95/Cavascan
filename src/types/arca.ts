import type { PosPaymentMethod, PosPaymentSplit, PosSaleItem } from "./wine";

export type LedgerViewMode = "fiscal" | "non_fiscal" | "combined";

export type ArcaEnvironment = "homologacion" | "produccion";
export type ArcaConnectionMode = "direct_cert" | "api_provider";
export type ArcaApiProviderId = "afipsdk" | "tusfacturas" | "custom_rest";

export type ArcaEmitterIvaCondition =
  | "monotributo"
  | "responsable_inscripto"
  | "exento";

/**
 * RG 5616 mandatory CondicionIVAReceptorId codes
 * 1 = IVA Responsable Inscripto
 * 4 = IVA Sujeto Exento
 * 5 = Consumidor Final
 * 6 = Responsable Monotributo
 */
export type ArcaReceiverIvaId = 1 | 4 | 5 | 6;

/**
 * ARCA Document types
 * 80 = CUIT
 * 96 = DNI
 * 99 = Sin Identificar / Consumidor Final anónimo
 */
export type ArcaDocTipo = 80 | 96 | 99;

/**
 * ARCA CbteTipo codes:
 * 1 = Factura A, 3 = Nota de Crédito A
 * 6 = Factura B, 8 = Nota de Crédito B
 * 11 = Factura C, 13 = Nota de Crédito C
 */
export type ArcaCbteTipo = 1 | 3 | 6 | 8 | 11 | 13;
export type ArcaCbteLetra = "A" | "B" | "C";

export interface ArcaConfig {
  ownerId: string;
  cuit: string;
  razonSocial: string;
  fantasiaName?: string;
  ivaCondition: ArcaEmitterIvaCondition;
  pointOfSale: number;
  domicilioFiscal: string;
  ingresosBrutos: string;
  inicioActividades: string; // YYYY-MM-DD or DD/MM/YYYY
  defaultVatRate: 21 | 10.5 | 27 | 0;
  concepto: 1 | 2 | 3; // 1 = Productos, 2 = Servicios, 3 = Productos y Servicios
  environment: ArcaEnvironment;
  connectionMode: ArcaConnectionMode;
  apiProviderId?: ArcaApiProviderId;
  apiProviderEndpoint?: string;
  // Metadata only (never private keys or tokens)
  hasPrivateKey?: boolean;
  hasCertificate?: boolean;
  hasApiToken?: boolean;
  certSubject?: string;
  certSerial?: string;
  certValidTo?: string;
  lastTestOkAt?: string;
  lastTestMessage?: string;
  anonFinalConsumerLimit?: number; // Default ~400000 ARS configurable per RG updates
  updatedAt: string;
  createdAt: string;
}

export interface ArcaInvoiceItem extends PosSaleItem {
  vatRate: number; // 21, 10.5, 27, 0
  netAmount: number;
  vatAmount: number;
}

export interface ArcaInvoiceRecord {
  id: string;
  ownerId: string;
  idempotencyKey: string;
  pointOfSale: number;
  cbteTipo: ArcaCbteTipo;
  cbteLetra: ArcaCbteLetra;
  isCreditNote: boolean;
  cbteNumero: number;
  cbteFormatted: string; // e.g. "0002-00000148"
  cbteFch: string; // YYYYMMDD
  cae: string;
  caeFchVto: string; // YYYYMMDD
  qrUrl: string;
  qrPayloadBase64: string;
  environment: ArcaEnvironment;
  // Receiver
  customerId?: string;
  customerName: string;
  docTipo: ArcaDocTipo;
  docNro: string;
  condicionIvaReceptorId: ArcaReceiverIvaId;
  condicionIvaReceptorLabel: string;
  // Totals
  subtotal: number;
  adjustmentAmount: number;
  adjustmentLabel: string;
  neto: number;
  ivaAmount: number;
  iva21Amount?: number;
  iva105Amount?: number;
  iva27Amount?: number;
  exemptAmount?: number;
  total: number;
  items: ArcaInvoiceItem[];
  paymentMethod: PosPaymentMethod;
  payments: PosPaymentSplit[];
  cashTendered: number | null;
  changeDue: number | null;
  priceTier?: "retail" | "wholesale";
  notes: string;
  stockUpdated: boolean;
  status: "authorized" | "credited";
  // Credit Note linkage
  associatedInvoiceId?: string;
  associatedCbteTipo?: ArcaCbteTipo;
  associatedCbteFormatted?: string;
  creditNoteId?: string;
  creditNoteNumber?: string;
  issuedByUid?: string;
  issuedByName?: string;
  issuedByRole?: "owner" | "employee" | "superadmin";
  createdAt: string;
  updatedAt: string;
}

export interface ArcaEmitDraftInput {
  ownerUid: string;
  idempotencyKey: string;
  customerId?: string;
  customerName: string;
  docTipo: ArcaDocTipo;
  docNro: string;
  condicionIvaReceptorId: ArcaReceiverIvaId;
  items: ArcaInvoiceItem[];
  subtotal: number;
  adjustmentAmount: number;
  adjustmentLabel: string;
  total: number;
  paymentMethod: PosPaymentMethod;
  payments: PosPaymentSplit[];
  cashTendered: number | null;
  changeDue: number | null;
  priceTier?: "retail" | "wholesale";
  notes: string;
  isCreditNote?: boolean;
  associatedInvoice?: {
    id: string;
    cbteTipo: ArcaCbteTipo;
    pointOfSale: number;
    cbteNumero: number;
    cbteFch: string;
    cbteFormatted: string;
  };
}

export const ARCA_RECEIVER_IVA_OPTIONS: Array<{
  id: ArcaReceiverIvaId;
  label: string;
  shortLabel: string;
  requiresCuit: boolean;
}> = [
  { id: 5, label: "Consumidor Final", shortLabel: "Cons. Final", requiresCuit: false },
  { id: 1, label: "IVA Responsable Inscripto", shortLabel: "Resp. Inscripto", requiresCuit: true },
  { id: 6, label: "Responsable Monotributo", shortLabel: "Monotributo", requiresCuit: true },
  { id: 4, label: "IVA Sujeto Exento", shortLabel: "Exento", requiresCuit: true },
];

export function getArcaReceiverIvaLabel(id: ArcaReceiverIvaId): string {
  return ARCA_RECEIVER_IVA_OPTIONS.find((o) => o.id === id)?.label || "Consumidor Final";
}

export function cleanDigits(raw: string): string {
  return String(raw || "").replace(/\D/g, "");
}

export function validateArgentineCuit(rawCuit: string): boolean {
  const digits = cleanDigits(rawCuit);
  if (digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;
  const mult = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(digits[i]) * mult[i];
  }
  const mod = 11 - (sum % 11);
  const check = mod === 11 ? 0 : mod === 10 ? 9 : mod;
  return check === Number(digits[10]);
}

export function formatCuitDisplay(rawCuit: string): string {
  const d = cleanDigits(rawCuit);
  if (d.length !== 11) return rawCuit;
  return `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}`;
}

export function formatArcaCbteNumber(pointOfSale: number, cbteNumero: number): string {
  const pv = String(Math.max(1, Math.round(pointOfSale || 1))).padStart(4, "0");
  const num = String(Math.max(1, Math.round(cbteNumero || 1))).padStart(8, "0");
  return `${pv}-${num}`;
}

export function resolveArcaComprobanteType(
  emitterCondition: ArcaEmitterIvaCondition,
  receiverIvaId: ArcaReceiverIvaId,
  isCreditNote = false
): { cbteTipo: ArcaCbteTipo; cbteLetra: ArcaCbteLetra; discriminatesVat: boolean } {
  if (emitterCondition === "monotributo" || emitterCondition === "exento") {
    return {
      cbteTipo: isCreditNote ? 13 : 11,
      cbteLetra: "C",
      discriminatesVat: false,
    };
  }
  // Responsable Inscripto: Factura A for RI (1) and Monotributo (6), Factura B for Consumidor Final (5) and Exento (4)
  if (receiverIvaId === 1 || receiverIvaId === 6) {
    return {
      cbteTipo: isCreditNote ? 3 : 1,
      cbteLetra: "A",
      discriminatesVat: true,
    };
  }
  return {
    cbteTipo: isCreditNote ? 8 : 6,
    cbteLetra: "B",
    discriminatesVat: false,
  };
}

export function getArcaCbteShortName(cbteTipo: ArcaCbteTipo): string {
  switch (cbteTipo) {
    case 1:
      return "Factura A";
    case 3:
      return "Nota de Crédito A";
    case 6:
      return "Factura B";
    case 8:
      return "Nota de Crédito B";
    case 11:
      return "Factura C";
    case 13:
      return "Nota de Crédito C";
  }
}

export function computeArcaTaxBreakdown(
  items: ArcaInvoiceItem[],
  adjustmentAmount: number,
  emitterCondition: ArcaEmitterIvaCondition
): {
  neto: number;
  ivaAmount: number;
  iva21Amount: number;
  iva105Amount: number;
  iva27Amount: number;
  exemptAmount: number;
  total: number;
} {
  const rawGross = items.reduce((acc, it) => acc + (Number(it.lineTotal) || 0), 0);
  const targetTotal = Math.max(
    0,
    Math.round((rawGross + (Number(adjustmentAmount) || 0)) * 100) / 100
  );

  if (emitterCondition !== "responsable_inscripto") {
    return {
      neto: targetTotal,
      ivaAmount: 0,
      iva21Amount: 0,
      iva105Amount: 0,
      iva27Amount: 0,
      exemptAmount: 0,
      total: targetTotal,
    };
  }

  const ratio = rawGross > 0 ? targetTotal / rawGross : 1;
  let iva21Net = 0;
  let iva21Amt = 0;
  let iva105Net = 0;
  let iva105Amt = 0;
  let iva27Net = 0;
  let iva27Amt = 0;
  let exempt = 0;

  for (const it of items) {
    const grossLine = Math.max(0, (Number(it.lineTotal) || 0) * ratio);
    const rate = Number(it.vatRate ?? 21);
    if (rate === 21) {
      const net = grossLine / 1.21;
      iva21Net += net;
      iva21Amt += grossLine - net;
    } else if (rate === 10.5) {
      const net = grossLine / 1.105;
      iva105Net += net;
      iva105Amt += grossLine - net;
    } else if (rate === 27) {
      const net = grossLine / 1.27;
      iva27Net += net;
      iva27Amt += grossLine - net;
    } else {
      exempt += grossLine;
    }
  }

  const r2 = (n: number) => Math.round(n * 100) / 100;
  const iva21Amount = r2(iva21Amt);
  const iva105Amount = r2(iva105Amt);
  const iva27Amount = r2(iva27Amt);
  const exemptAmount = r2(exempt);
  const ivaAmount = r2(iva21Amount + iva105Amount + iva27Amount);
  // Ensure ImpTotal == ImpNeto + ImpIVA + ImpOpEx strictly to 2 decimals for WSFEv1
  const neto = r2(Math.max(0, targetTotal - ivaAmount - exemptAmount));

  return {
    neto,
    ivaAmount,
    iva21Amount,
    iva105Amount,
    iva27Amount,
    exemptAmount,
    total: targetTotal,
  };
}
