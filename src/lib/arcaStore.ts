import {
  collection,
  doc,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import {
  cleanDigits,
  getArcaReceiverIvaLabel,
  type ArcaApiProviderId,
  type ArcaCbteLetra,
  type ArcaCbteTipo,
  type ArcaConfig,
  type ArcaDocTipo,
  type ArcaEmitDraftInput,
  type ArcaEmitterIvaCondition,
  type ArcaEnvironment,
  type ArcaInvoiceItem,
  type ArcaInvoiceRecord,
  type ArcaReceiverIvaId,
} from "../types/arca";
import type { CashMovement, CashShift } from "../types/cashShift";
import {
  computePosItemLineTotals,
  type PosItemDiscountType,
  type PosPaymentMethod,
  type PosPaymentSplit,
  type PosSinglePaymentMethod,
} from "../types/wine";
import { authFetch } from "./authFetch";
import {
  db,
  handleFirestoreError,
  OperationType,
  subscribeIndexedQueryWithFallback,
  subscribeResilientDoc,
} from "./firebase";
import {
  clampAmount,
  clampNumberOrNull,
  clampString,
  docToCashShift,
  parsePromoComboComponents,
  readDocWithMode,
  readWineDocPreferServer,
  sanitizeCashMovementForFirestore,
  sanitizeCashShiftSummaryForFirestore,
  sanitizeDenominationBreakdownForFirestore,
  sanitizeFirestoreId,
  sanitizePromoType,
  syncWineStockToPublishedCatalogs,
  timestampToIso,
  VALID_PAY_METHODS,
  VALID_SINGLE_PAY_METHODS,
  withServerRecheck,
  type CatalogStockSyncEntry,
  type PosStockDecrementUpdate,
} from "./firestoreStore";

export interface ArcaAuthorizedServerResult {
  pointOfSale: number;
  cbteTipo: ArcaCbteTipo;
  cbteLetra: ArcaCbteLetra;
  isCreditNote: boolean;
  cbteNumero: number;
  cbteFormatted: string;
  cbteFch: string;
  cae: string;
  caeFchVto: string;
  qrUrl: string;
  qrPayloadBase64: string;
  environment: ArcaEnvironment;
  neto: number;
  ivaAmount: number;
  iva21Amount: number;
  iva105Amount: number;
  iva27Amount: number;
  exemptAmount: number;
  total: number;
  observations?: string[];
}

export interface ArcaEmitApiResponse {
  ok: boolean;
  duplicate: boolean;
  authorized?: ArcaAuthorizedServerResult;
  existingInvoice?: Record<string, unknown>;
}

export interface ArcaConnectionTestResult {
  ok: boolean;
  message: string;
  serverStatus?: { appServer: string; dbServer: string; authServer: string };
  lastCbteAuthorized: number | null;
  pointsOfSale: number[];
}

export class ArcaHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ArcaHttpError";
    this.status = status;
  }
}

async function parseArcaApiResponse<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const errMsg =
      typeof data.error === "string" && data.error.trim()
        ? data.error.trim()
        : `Error HTTP ${res.status} en módulo ARCA.`;
    throw new ArcaHttpError(errMsg, res.status);
  }
  return data as unknown as T;
}

export async function requestArcaCsr(params: {
  ownerUid: string;
  cuit: string;
  razonSocial: string;
  cnAlias?: string;
  environment: ArcaEnvironment;
}): Promise<{ ok: boolean; csrPem: string; hasPrivateKey: boolean; environment: ArcaEnvironment }> {
  const res = await authFetch("/api/arca/generate-csr", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseArcaApiResponse(res);
}

export async function saveArcaDirectCredentials(params: {
  ownerUid: string;
  environment: ArcaEnvironment;
  cuit: string;
  certificatePem?: string;
  privateKeyPem?: string;
}): Promise<{
  ok: boolean;
  hasPrivateKey: boolean;
  hasCertificate: boolean;
  certSubject: string;
  certSerial: string;
  certValidTo: string;
  cuitMatched: boolean;
}> {
  const res = await authFetch("/api/arca/credentials/direct", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseArcaApiResponse(res);
}

export async function saveArcaApiProviderCredentials(params: {
  ownerUid: string;
  environment: ArcaEnvironment;
  providerId: ArcaApiProviderId;
  endpoint?: string;
  apiToken: string;
}): Promise<{ ok: boolean; hasApiToken: boolean; providerId: ArcaApiProviderId }> {
  const res = await authFetch("/api/arca/credentials/api-provider", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return parseArcaApiResponse(res);
}

export async function testArcaConnection(ownerUid: string): Promise<ArcaConnectionTestResult> {
  const res = await authFetch("/api/arca/test-connection", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ownerUid }),
  });
  return parseArcaApiResponse(res);
}

export async function emitArcaVoucher(draft: ArcaEmitDraftInput): Promise<ArcaEmitApiResponse> {
  const res = await authFetch("/api/arca/emit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ownerUid: draft.ownerUid,
      idempotencyKey: draft.idempotencyKey,
      customerName: draft.customerName,
      docTipo: draft.docTipo,
      docNro: draft.docNro,
      condicionIvaReceptorId: draft.condicionIvaReceptorId,
      items: draft.items.map((it) => ({
        wineId: it.wineId,
        nombre: it.nombre,
        qty: it.qty,
        unitPrice: it.unitPrice,
        lineTotal: it.lineTotal,
        vatRate: it.vatRate,
      })),
      adjustmentAmount: draft.adjustmentAmount,
      total: draft.total,
      isCreditNote: Boolean(draft.isCreditNote),
      associatedInvoice: draft.associatedInvoice,
    }),
  });
  return parseArcaApiResponse(res);
}

function sanitizeVatRate(raw: unknown): 21 | 10.5 | 27 | 0 {
  const n = Number(raw);
  if (n === 10.5) return 10.5;
  if (n === 27) return 27;
  if (n === 0) return 0;
  return 21;
}

function docToArcaConfig(docId: string, data: Record<string, unknown>): ArcaConfig {
  const ivaCondition: ArcaEmitterIvaCondition =
    data.ivaCondition === "responsable_inscripto" || data.ivaCondition === "exento"
      ? data.ivaCondition
      : "monotributo";
  const env: ArcaEnvironment =
    data.environment === "produccion" ? "produccion" : "homologacion";
  const connMode =
    data.connectionMode === "api_provider" ? "api_provider" : "direct_cert";
  const apiProviderId: ArcaApiProviderId | undefined =
    data.apiProviderId === "tusfacturas" ||
    data.apiProviderId === "custom_rest" ||
    data.apiProviderId === "afipsdk"
      ? data.apiProviderId
      : undefined;
  const concepto: 1 | 2 | 3 =
    data.concepto === 2 || data.concepto === 3 ? data.concepto : 1;

  const createdAt = timestampToIso(data.createdAt);
  return {
    ownerId: clampString(data.ownerId || docId, 128),
    cuit: cleanDigits(String(data.cuit || "")).slice(0, 16),
    razonSocial: clampString(data.razonSocial, 150),
    ...(typeof data.fantasiaName === "string" && data.fantasiaName.trim()
      ? { fantasiaName: clampString(data.fantasiaName, 150) }
      : {}),
    ivaCondition,
    pointOfSale: Math.min(99999, Math.max(1, Math.round(Number(data.pointOfSale) || 1))),
    domicilioFiscal: clampString(data.domicilioFiscal, 220),
    ingresosBrutos: clampString(data.ingresosBrutos, 60),
    inicioActividades: clampString(data.inicioActividades, 32),
    defaultVatRate: sanitizeVatRate(data.defaultVatRate),
    concepto,
    environment: env,
    connectionMode: connMode,
    ...(apiProviderId ? { apiProviderId } : {}),
    ...(typeof data.apiProviderEndpoint === "string" && data.apiProviderEndpoint.trim()
      ? { apiProviderEndpoint: clampString(data.apiProviderEndpoint, 300) }
      : {}),
    hasPrivateKey: Boolean(data.hasPrivateKey),
    hasCertificate: Boolean(data.hasCertificate),
    hasApiToken: Boolean(data.hasApiToken),
    ...(typeof data.certSubject === "string" && data.certSubject
      ? { certSubject: clampString(data.certSubject, 250) }
      : {}),
    ...(typeof data.certSerial === "string" && data.certSerial
      ? { certSerial: clampString(data.certSerial, 128) }
      : {}),
    ...(typeof data.certValidTo === "string" && data.certValidTo
      ? { certValidTo: clampString(data.certValidTo, 64) }
      : {}),
    ...(typeof data.lastTestOkAt === "string" && data.lastTestOkAt
      ? { lastTestOkAt: clampString(data.lastTestOkAt, 64) }
      : {}),
    ...(typeof data.lastTestMessage === "string" && data.lastTestMessage
      ? { lastTestMessage: clampString(data.lastTestMessage, 300) }
      : {}),
    ...(typeof data.anonFinalConsumerLimit === "number" &&
    Number.isFinite(data.anonFinalConsumerLimit)
      ? { anonFinalConsumerLimit: clampAmount(data.anonFinalConsumerLimit) }
      : {}),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeArcaConfig(
  ownerUid: string,
  onData: (config: ArcaConfig | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const safeUid = sanitizeFirestoreId(ownerUid, "user");
  const path = `arcaConfigs/${safeUid}`;
  return subscribeResilientDoc(
    doc(db, "arcaConfigs", safeUid),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(docToArcaConfig(snap.id, snap.data() as Record<string, unknown>));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    },
    path
  );
}

export async function saveArcaConfig(
  ownerUid: string,
  draft: Partial<ArcaConfig>
): Promise<ArcaConfig> {
  const safeUid = sanitizeFirestoreId(ownerUid, "user");
  const path = `arcaConfigs/${safeUid}`;
  const ref = doc(db, "arcaConfigs", safeUid);

  const mutableFields: Record<string, unknown> = {
    cuit: cleanDigits(String(draft.cuit || "")).slice(0, 16),
    razonSocial: clampString(draft.razonSocial, 150),
    ivaCondition:
      draft.ivaCondition === "responsable_inscripto" || draft.ivaCondition === "exento"
        ? draft.ivaCondition
        : "monotributo",
    pointOfSale: Math.min(99999, Math.max(1, Math.round(Number(draft.pointOfSale) || 1))),
    domicilioFiscal: clampString(draft.domicilioFiscal, 220),
    ingresosBrutos: clampString(draft.ingresosBrutos, 60),
    inicioActividades: clampString(draft.inicioActividades, 32),
    defaultVatRate: sanitizeVatRate(draft.defaultVatRate),
    concepto: draft.concepto === 2 || draft.concepto === 3 ? draft.concepto : 1,
    environment: draft.environment === "produccion" ? "produccion" : "homologacion",
    connectionMode:
      draft.connectionMode === "api_provider" ? "api_provider" : "direct_cert",
    hasPrivateKey: Boolean(draft.hasPrivateKey),
    hasCertificate: Boolean(draft.hasCertificate),
    hasApiToken: Boolean(draft.hasApiToken),
  };

  if (typeof draft.fantasiaName === "string") {
    mutableFields.fantasiaName = clampString(draft.fantasiaName, 150);
  }
  if (
    draft.apiProviderId === "afipsdk" ||
    draft.apiProviderId === "tusfacturas" ||
    draft.apiProviderId === "custom_rest"
  ) {
    mutableFields.apiProviderId = draft.apiProviderId;
  }
  if (typeof draft.apiProviderEndpoint === "string") {
    mutableFields.apiProviderEndpoint = clampString(draft.apiProviderEndpoint, 300);
  }
  if (typeof draft.certSubject === "string") {
    mutableFields.certSubject = clampString(draft.certSubject, 250);
  }
  if (typeof draft.certSerial === "string") {
    mutableFields.certSerial = clampString(draft.certSerial, 128);
  }
  if (typeof draft.certValidTo === "string") {
    mutableFields.certValidTo = clampString(draft.certValidTo, 64);
  }
  if (typeof draft.lastTestOkAt === "string") {
    mutableFields.lastTestOkAt = clampString(draft.lastTestOkAt, 64);
  }
  if (typeof draft.lastTestMessage === "string") {
    mutableFields.lastTestMessage = clampString(draft.lastTestMessage, 300);
  }
  if (
    typeof draft.anonFinalConsumerLimit === "number" &&
    Number.isFinite(draft.anonFinalConsumerLimit)
  ) {
    mutableFields.anonFinalConsumerLimit = clampAmount(draft.anonFinalConsumerLimit);
  }

  try {
    await withServerRecheck(async (preferServer) => {
      const snap = await readDocWithMode(ref, preferServer);
      if (snap.exists()) {
        await updateDoc(ref, {
          ...mutableFields,
          updatedAt: serverTimestamp(),
        });
      } else {
        const batch = writeBatch(db);
        batch.set(ref, {
          ownerId: safeUid,
          ...mutableFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      }
    });
    const nowIso = new Date().toISOString();
    return docToArcaConfig(safeUid, {
      ownerId: safeUid,
      ...mutableFields,
      createdAt: draft.createdAt || nowIso,
      updatedAt: nowIso,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

function docToArcaInvoice(docId: string, data: Record<string, unknown>): ArcaInvoiceRecord {
  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items: ArcaInvoiceItem[] = rawItems.slice(0, 100).map((it) => {
    const row = (it ?? {}) as Record<string, unknown>;
    const discountType: PosItemDiscountType | undefined =
      row.discountType === "percent" || row.discountType === "amount"
        ? row.discountType
        : undefined;
    const discountValue = clampNumberOrNull(row.discountValue);
    const discountAmount = clampNumberOrNull(row.discountAmount);
    const hasDiscount =
      Boolean(discountType) && discountAmount !== null && discountAmount > 0;
    const promoId = clampString(row.promoId, 128);
    const promoName = clampString(row.promoName, 150);
    const promoType = sanitizePromoType(row.promoType);
    const comboComponents = parsePromoComboComponents(row.comboComponents);
    return {
      wineId: clampString(row.wineId, 128),
      variantId: clampString(row.variantId, 128),
      nombre: clampString(row.nombre, 200) || "Producto",
      variantLabel: clampString(row.variantLabel, 120),
      codigoBarra: clampString(row.codigoBarra, 64),
      qty: Math.max(1, Math.round(Number(row.qty) || 1)),
      unitPrice: clampNumberOrNull(row.unitPrice) ?? 0,
      ...(hasDiscount
        ? {
            discountType,
            discountValue: discountValue ?? discountAmount ?? 0,
            discountAmount: discountAmount ?? 0,
          }
        : {}),
      lineTotal: clampNumberOrNull(row.lineTotal) ?? 0,
      vatRate: Number.isFinite(Number(row.vatRate)) ? Number(row.vatRate) : 21,
      netAmount: clampNumberOrNull(row.netAmount) ?? 0,
      vatAmount: clampNumberOrNull(row.vatAmount) ?? 0,
      ...(promoId ? { promoId } : {}),
      ...(promoName ? { promoName } : {}),
      ...(promoType ? { promoType } : {}),
      ...(comboComponents.length > 0 ? { comboComponents } : {}),
    };
  });

  const rawPayments = Array.isArray(data.payments) ? data.payments : [];
  const payments: PosPaymentSplit[] = rawPayments.slice(0, 6).map((p) => {
    const row = (p ?? {}) as Record<string, unknown>;
    const method = VALID_SINGLE_PAY_METHODS.includes(row.method as PosSinglePaymentMethod)
      ? (row.method as PosSinglePaymentMethod)
      : "Efectivo";
    return {
      method,
      amount: clampNumberOrNull(row.amount) ?? 0,
      reference: clampString(row.reference, 80),
    };
  });

  const paymentMethod: PosPaymentMethod = VALID_PAY_METHODS.includes(
    data.paymentMethod as PosPaymentMethod
  )
    ? (data.paymentMethod as PosPaymentMethod)
    : "Efectivo";

  const cbteTipoNum = Number(data.cbteTipo);
  const cbteTipo: ArcaCbteTipo =
    cbteTipoNum === 1 ||
    cbteTipoNum === 3 ||
    cbteTipoNum === 6 ||
    cbteTipoNum === 8 ||
    cbteTipoNum === 13
      ? cbteTipoNum
      : 11;
  const cbteLetra: ArcaCbteLetra =
    data.cbteLetra === "A" || data.cbteLetra === "B" ? data.cbteLetra : "C";
  const docTipoNum = Number(data.docTipo);
  const docTipo: ArcaDocTipo = docTipoNum === 80 || docTipoNum === 96 ? docTipoNum : 99;
  const condIvaNum = Number(data.condicionIvaReceptorId);
  const condicionIvaReceptorId: ArcaReceiverIvaId =
    condIvaNum === 1 || condIvaNum === 4 || condIvaNum === 6 ? condIvaNum : 5;

  const createdAt = timestampToIso(data.createdAt);
  const customerId = clampString(data.customerId, 128);
  const issuedByUid = clampString(data.issuedByUid, 128);
  const issuedByName = clampString(data.issuedByName, 120);
  const issuedByRole =
    data.issuedByRole === "employee" ||
    data.issuedByRole === "owner" ||
    data.issuedByRole === "superadmin"
      ? data.issuedByRole
      : undefined;

  return {
    id: String(data.id || docId),
    ownerId: clampString(data.ownerId, 128),
    idempotencyKey: clampString(data.idempotencyKey, 128),
    pointOfSale: Math.max(1, Math.round(Number(data.pointOfSale) || 1)),
    cbteTipo,
    cbteLetra,
    isCreditNote: Boolean(data.isCreditNote),
    cbteNumero: Math.max(1, Math.round(Number(data.cbteNumero) || 1)),
    cbteFormatted: clampString(data.cbteFormatted, 32),
    cbteFch: clampString(data.cbteFch, 16),
    cae: clampString(data.cae, 32),
    caeFchVto: clampString(data.caeFchVto, 16),
    qrUrl: clampString(data.qrUrl, 1500),
    qrPayloadBase64: clampString(data.qrPayloadBase64, 1200),
    environment: data.environment === "produccion" ? "produccion" : "homologacion",
    ...(customerId ? { customerId } : {}),
    customerName: clampString(data.customerName, 150) || "Consumidor Final",
    docTipo,
    docNro: clampString(data.docNro, 32) || "0",
    condicionIvaReceptorId,
    condicionIvaReceptorLabel:
      clampString(data.condicionIvaReceptorLabel, 80) ||
      getArcaReceiverIvaLabel(condicionIvaReceptorId),
    subtotal: clampAmount(data.subtotal),
    adjustmentAmount:
      typeof data.adjustmentAmount === "number" && Number.isFinite(data.adjustmentAmount)
        ? Math.max(-1_000_000_000, Math.min(1_000_000_000, Math.round(data.adjustmentAmount * 100) / 100))
        : 0,
    adjustmentLabel: clampString(data.adjustmentLabel, 80),
    neto: clampAmount(data.neto),
    ivaAmount: clampAmount(data.ivaAmount),
    ...(typeof data.iva21Amount === "number" ? { iva21Amount: clampAmount(data.iva21Amount) } : {}),
    ...(typeof data.iva105Amount === "number" ? { iva105Amount: clampAmount(data.iva105Amount) } : {}),
    ...(typeof data.iva27Amount === "number" ? { iva27Amount: clampAmount(data.iva27Amount) } : {}),
    ...(typeof data.exemptAmount === "number" ? { exemptAmount: clampAmount(data.exemptAmount) } : {}),
    total: clampAmount(data.total),
    items,
    paymentMethod,
    ...(data.priceTier === "wholesale" || data.priceTier === "retail"
      ? { priceTier: data.priceTier }
      : {}),
    payments:
      payments.length > 0
        ? payments
        : [{ method: "Efectivo", amount: clampAmount(data.total), reference: "" }],
    cashTendered: clampNumberOrNull(data.cashTendered),
    changeDue: clampNumberOrNull(data.changeDue),
    notes: clampString(data.notes, 300),
    stockUpdated: Boolean(data.stockUpdated),
    status: data.status === "credited" ? "credited" : "authorized",
    ...(typeof data.associatedInvoiceId === "string" && data.associatedInvoiceId
      ? { associatedInvoiceId: clampString(data.associatedInvoiceId, 128) }
      : {}),
    ...(typeof data.associatedCbteTipo === "number"
      ? { associatedCbteTipo: data.associatedCbteTipo as ArcaCbteTipo }
      : {}),
    ...(typeof data.associatedCbteFormatted === "string" && data.associatedCbteFormatted
      ? { associatedCbteFormatted: clampString(data.associatedCbteFormatted, 32) }
      : {}),
    ...(typeof data.creditNoteId === "string" && data.creditNoteId
      ? { creditNoteId: clampString(data.creditNoteId, 128) }
      : {}),
    ...(typeof data.creditNoteNumber === "string" && data.creditNoteNumber
      ? { creditNoteNumber: clampString(data.creditNoteNumber, 32) }
      : {}),
    ...(issuedByUid ? { issuedByUid } : {}),
    ...(issuedByName ? { issuedByName } : {}),
    ...(issuedByRole ? { issuedByRole } : {}),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserArcaInvoices(
  ownerUid: string,
  onData: (invoices: ArcaInvoiceRecord[]) => void,
  onError?: (err: Error) => void,
  maxItems = 200
): Unsubscribe {
  const path = "arcaInvoices";
  const safeLimit = Math.max(20, Math.min(1000, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, path),
    where("ownerId", "==", ownerUid),
    orderBy("createdAt", "desc"),
    limit(safeLimit)
  );
  const fallbackQ = query(collection(db, path), where("ownerId", "==", ownerUid));
  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        docToArcaInvoice(d.id, d.data() as Record<string, unknown>)
      );
      items.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    },
    path
  );
}

export function buildArcaInvoiceRecordFromAuthorized(params: {
  ownerUid: string;
  authorized: ArcaAuthorizedServerResult;
  draft: ArcaEmitDraftInput;
  stockUpdated: boolean;
  actor?: { uid?: string; name?: string; role?: "owner" | "employee" | "superadmin" };
  presetId?: string;
}): ArcaInvoiceRecord {
  const { ownerUid, authorized, draft, stockUpdated, actor, presetId } = params;
  const nowIso = new Date().toISOString();
  const safeId = sanitizeFirestoreId(
    presetId || `arca_${draft.idempotencyKey || Date.now()}`,
    "arca"
  );
  const ratio =
    draft.subtotal > 0 ? authorized.total / draft.subtotal : 1;

  const itemsWithTax: ArcaInvoiceItem[] = draft.items.map((it) => {
    const rate = Number.isFinite(Number(it.vatRate)) ? Number(it.vatRate) : 21;
    const adjLineTotal = Math.max(0, Math.round(it.lineTotal * ratio * 100) / 100);
    const discriminates = authorized.cbteLetra === "A" || rate > 0;
    const netAmount =
      discriminates && rate > 0 && authorized.ivaAmount > 0
        ? Math.round((adjLineTotal / (1 + rate / 100)) * 100) / 100
        : Math.round(it.lineTotal * 100) / 100;
    const vatAmount =
      discriminates && rate > 0 && authorized.ivaAmount > 0
        ? Math.round((adjLineTotal - netAmount) * 100) / 100
        : 0;
    return {
      ...it,
      vatRate: rate,
      netAmount,
      vatAmount,
    };
  });

  return {
    id: safeId,
    ownerId: ownerUid,
    idempotencyKey: clampString(draft.idempotencyKey, 128),
    pointOfSale: authorized.pointOfSale,
    cbteTipo: authorized.cbteTipo,
    cbteLetra: authorized.cbteLetra,
    isCreditNote: authorized.isCreditNote,
    cbteNumero: authorized.cbteNumero,
    cbteFormatted: authorized.cbteFormatted,
    cbteFch: authorized.cbteFch,
    cae: authorized.cae,
    caeFchVto: authorized.caeFchVto,
    qrUrl: authorized.qrUrl,
    qrPayloadBase64: authorized.qrPayloadBase64,
    environment: authorized.environment,
    ...(draft.customerId ? { customerId: clampString(draft.customerId, 128) } : {}),
    customerName: clampString(draft.customerName, 150) || "Consumidor Final",
    docTipo: draft.docTipo,
    docNro: cleanDigits(draft.docNro) || "0",
    condicionIvaReceptorId: draft.condicionIvaReceptorId,
    condicionIvaReceptorLabel: getArcaReceiverIvaLabel(draft.condicionIvaReceptorId),
    subtotal: clampAmount(draft.subtotal),
    adjustmentAmount:
      typeof draft.adjustmentAmount === "number" && Number.isFinite(draft.adjustmentAmount)
        ? Math.round(draft.adjustmentAmount * 100) / 100
        : 0,
    adjustmentLabel: clampString(draft.adjustmentLabel, 80),
    neto: clampAmount(authorized.neto),
    ivaAmount: clampAmount(authorized.ivaAmount),
    iva21Amount: clampAmount(authorized.iva21Amount),
    iva105Amount: clampAmount(authorized.iva105Amount),
    iva27Amount: clampAmount(authorized.iva27Amount),
    exemptAmount: clampAmount(authorized.exemptAmount),
    total: clampAmount(authorized.total),
    items: itemsWithTax,
    paymentMethod: draft.paymentMethod,
    payments:
      draft.payments.length > 0
        ? draft.payments
        : [{ method: "Efectivo", amount: clampAmount(authorized.total), reference: "" }],
    cashTendered: clampNumberOrNull(draft.cashTendered),
    changeDue: clampNumberOrNull(draft.changeDue),
    ...(draft.priceTier ? { priceTier: draft.priceTier } : {}),
    notes: clampString(draft.notes, 300),
    stockUpdated,
    status: "authorized",
    ...(draft.associatedInvoice
      ? {
          associatedInvoiceId: clampString(draft.associatedInvoice.id, 128),
          associatedCbteTipo: draft.associatedInvoice.cbteTipo,
          associatedCbteFormatted: clampString(draft.associatedInvoice.cbteFormatted, 32),
        }
      : {}),
    ...(actor?.uid ? { issuedByUid: clampString(actor.uid, 128) } : {}),
    ...(actor?.name ? { issuedByName: clampString(actor.name, 120) } : {}),
    ...(actor?.role ? { issuedByRole: actor.role } : {}),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

function sanitizeArcaInvoiceItemsForFirestore(
  items: ArcaInvoiceItem[]
): Array<Record<string, unknown>> {
  return items.slice(0, 100).map((it) => {
    const qty = Math.min(10_000, Math.max(1, Math.round(Number(it.qty) || 1)));
    const unitPrice = clampNumberOrNull(it.unitPrice) ?? 0;
    const discountType: PosItemDiscountType | undefined =
      it.discountType === "percent" || it.discountType === "amount"
        ? it.discountType
        : undefined;
    const rawDiscountVal = clampNumberOrNull(it.discountValue) ?? 0;
    const calc = computePosItemLineTotals(
      qty,
      unitPrice,
      discountType,
      rawDiscountVal
    );
    const hasDiscount = Boolean(discountType) && calc.discountAmount > 0;
    const promoId = clampString(it.promoId, 128);
    const promoName = clampString(it.promoName, 150);
    const promoType = sanitizePromoType(it.promoType);
    const comboComponents = parsePromoComboComponents(it.comboComponents);
    const vatRate = Number.isFinite(Number(it.vatRate))
      ? Math.min(100, Math.max(0, Number(it.vatRate)))
      : 21;
    const netAmount = clampAmount(it.netAmount);
    const vatAmount = clampAmount(it.vatAmount);

    return {
      wineId: clampString(it.wineId, 128),
      variantId: clampString(it.variantId, 128),
      nombre: clampString(it.nombre, 200) || "Producto",
      variantLabel: clampString(it.variantLabel, 120),
      codigoBarra: clampString(it.codigoBarra, 64),
      qty,
      unitPrice,
      ...(hasDiscount
        ? {
            discountType,
            discountValue: calc.normalizedValue,
            discountAmount: calc.discountAmount,
          }
        : {}),
      lineTotal: calc.netTotal,
      vatRate,
      netAmount,
      vatAmount,
      ...(promoId ? { promoId } : {}),
      ...(promoName ? { promoName } : {}),
      ...(promoType ? { promoType } : {}),
      ...(comboComponents.length > 0 ? { comboComponents } : {}),
    };
  });
}

function buildArcaInvoiceFirestorePayload(
  uid: string,
  invoice: ArcaInvoiceRecord
): { safeId: string; payload: Record<string, unknown> } {
  const safeId = sanitizeFirestoreId(invoice.id, "arca");
  const safeItems = sanitizeArcaInvoiceItemsForFirestore(invoice.items);
  const safePayments = invoice.payments.slice(0, 6).map((p) => ({
    method: VALID_SINGLE_PAY_METHODS.includes(p.method) ? p.method : "Efectivo",
    amount: clampNumberOrNull(p.amount) ?? 0,
    reference: clampString(p.reference, 80),
  }));

  const payload: Record<string, unknown> = {
    id: safeId,
    ownerId: uid,
    idempotencyKey: clampString(invoice.idempotencyKey, 128) || safeId,
    pointOfSale: Math.min(99999, Math.max(1, Math.round(invoice.pointOfSale || 1))),
    cbteTipo: [1, 3, 6, 8, 11, 13].includes(invoice.cbteTipo) ? invoice.cbteTipo : 11,
    cbteLetra:
      invoice.cbteLetra === "A" || invoice.cbteLetra === "B" ? invoice.cbteLetra : "C",
    isCreditNote: Boolean(invoice.isCreditNote),
    cbteNumero: Math.min(99_999_999, Math.max(1, Math.round(invoice.cbteNumero || 1))),
    cbteFormatted: clampString(invoice.cbteFormatted, 32) || "0001-00000001",
    cbteFch: clampString(invoice.cbteFch, 16) || new Date().toISOString().slice(0, 10).replace(/-/g, ""),
    cae: clampString(invoice.cae, 32) || "00000000000000",
    caeFchVto: clampString(invoice.caeFchVto, 16) || new Date().toISOString().slice(0, 10).replace(/-/g, ""),
    qrUrl: clampString(invoice.qrUrl, 1500) || "https://www.arca.gob.ar/fe/qr/",
    qrPayloadBase64: clampString(invoice.qrPayloadBase64, 1200) || "e30=",
    environment: invoice.environment === "produccion" ? "produccion" : "homologacion",
    ...(invoice.customerId ? { customerId: clampString(invoice.customerId, 128) } : {}),
    customerName: clampString(invoice.customerName, 150) || "Consumidor Final",
    docTipo: invoice.docTipo === 80 || invoice.docTipo === 96 ? invoice.docTipo : 99,
    docNro: clampString(invoice.docNro, 32) || "0",
    condicionIvaReceptorId: [1, 4, 5, 6].includes(invoice.condicionIvaReceptorId)
      ? invoice.condicionIvaReceptorId
      : 5,
    condicionIvaReceptorLabel:
      clampString(invoice.condicionIvaReceptorLabel, 80) || "Consumidor Final",
    subtotal: clampAmount(invoice.subtotal),
    adjustmentAmount: Math.max(
      -1_000_000_000,
      Math.min(1_000_000_000, Math.round((Number(invoice.adjustmentAmount) || 0) * 100) / 100)
    ),
    adjustmentLabel: clampString(invoice.adjustmentLabel, 80),
    neto: clampAmount(invoice.neto),
    ivaAmount: clampAmount(invoice.ivaAmount),
    ...(typeof invoice.iva21Amount === "number" ? { iva21Amount: clampAmount(invoice.iva21Amount) } : {}),
    ...(typeof invoice.iva105Amount === "number" ? { iva105Amount: clampAmount(invoice.iva105Amount) } : {}),
    ...(typeof invoice.iva27Amount === "number" ? { iva27Amount: clampAmount(invoice.iva27Amount) } : {}),
    ...(typeof invoice.exemptAmount === "number" ? { exemptAmount: clampAmount(invoice.exemptAmount) } : {}),
    total: clampAmount(invoice.total),
    items: safeItems,
    paymentMethod: VALID_PAY_METHODS.includes(invoice.paymentMethod)
      ? invoice.paymentMethod
      : "Efectivo",
    ...(invoice.priceTier === "wholesale" || invoice.priceTier === "retail"
      ? { priceTier: invoice.priceTier }
      : {}),
    payments:
      safePayments.length > 0
        ? safePayments
        : [{ method: "Efectivo", amount: clampAmount(invoice.total), reference: "" }],
    cashTendered: clampNumberOrNull(invoice.cashTendered),
    changeDue: clampNumberOrNull(invoice.changeDue),
    notes: clampString(invoice.notes, 300),
    stockUpdated: Boolean(invoice.stockUpdated),
    status: "authorized",
    ...(invoice.associatedInvoiceId
      ? { associatedInvoiceId: clampString(invoice.associatedInvoiceId, 128) }
      : {}),
    ...(invoice.associatedCbteTipo && [1, 3, 6, 8, 11, 13].includes(invoice.associatedCbteTipo)
      ? { associatedCbteTipo: invoice.associatedCbteTipo }
      : {}),
    ...(invoice.associatedCbteFormatted
      ? { associatedCbteFormatted: clampString(invoice.associatedCbteFormatted, 32) }
      : {}),
    ...(invoice.issuedByUid ? { issuedByUid: clampString(invoice.issuedByUid, 128) } : {}),
    ...(invoice.issuedByName ? { issuedByName: clampString(invoice.issuedByName, 120) } : {}),
    ...(invoice.issuedByRole ? { issuedByRole: invoice.issuedByRole } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  return { safeId, payload };
}

export async function commitArcaInvoiceWithStockUpdate(
  uid: string,
  invoice: ArcaInvoiceRecord,
  stockUpdates: PosStockDecrementUpdate[]
): Promise<void> {
  const { safeId, payload } = buildArcaInvoiceFirestorePayload(uid, invoice);
  const path = `arcaInvoices/${safeId}`;
  const invRef = doc(db, "arcaInvoices", safeId);

  try {
    const catalogStockSyncs = await withServerRecheck<CatalogStockSyncEntry[]>(
      async (preferServer) => {
        if (preferServer) {
          const existingSnap = await readWineDocPreferServer(invRef);
          if (existingSnap.exists()) {
            return [];
          }
        }

        const batch = writeBatch(db);
        batch.set(invRef, payload);

        const nextCatalogSyncs: CatalogStockSyncEntry[] = [];
        const stockSnapshots = await Promise.all(
          stockUpdates.map(async (st) => {
            const safeWineId = sanitizeFirestoreId(st.wineId, "wine");
            const wineRef = doc(db, "wines", safeWineId);
            const snap = await readDocWithMode(wineRef, preferServer);
            return { st, safeWineId, wineRef, snap };
          })
        );

        for (const { st, safeWineId, wineRef, snap } of stockSnapshots) {
          let nextCant = Math.min(100_000, Math.max(-100_000, Math.round(st.nextCantidad)));
          if (snap.exists()) {
            if (typeof st.delta === "number" && Number.isFinite(st.delta)) {
              const data = snap.data() as Record<string, unknown>;
              const currentCantidad =
                typeof data.cantidad === "number" && Number.isFinite(data.cantidad)
                  ? Math.min(100_000, Math.max(-100_000, Math.round(data.cantidad)))
                  : nextCant;
              nextCant = Math.min(
                100_000,
                Math.max(-100_000, Math.round(currentCantidad + st.delta))
              );
            }
            const nextOut = nextCant <= 0 ? true : Boolean(st.nextOutOfStock);
            batch.update(wineRef, {
              cantidad: nextCant,
              outOfStock: nextOut,
              updatedAt: serverTimestamp(),
            });
            nextCatalogSyncs.push({
              wineId: safeWineId,
              stock: Math.max(0, nextCant),
              outOfStock: nextOut,
            });
          } else {
            const nextOut = nextCant <= 0 ? true : Boolean(st.nextOutOfStock);
            nextCatalogSyncs.push({
              wineId: safeWineId,
              stock: Math.max(0, nextCant),
              outOfStock: nextOut,
            });
          }
        }

        await batch.commit();
        return nextCatalogSyncs;
      }
    );

    if (catalogStockSyncs.length > 0) {
      void syncWineStockToPublishedCatalogs(uid, catalogStockSyncs);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function commitArcaCreditNoteWithStockReturn(
  uid: string,
  originalInvoiceId: string,
  creditNote: ArcaInvoiceRecord,
  stockRestorations: PosStockDecrementUpdate[] = []
): Promise<void> {
  const { safeId: safeNcId, payload } = buildArcaInvoiceFirestorePayload(uid, creditNote);
  const safeOrigId = sanitizeFirestoreId(originalInvoiceId, "arca");
  const path = `arcaInvoices/${safeNcId}`;
  const ncRef = doc(db, "arcaInvoices", safeNcId);
  const origRef = doc(db, "arcaInvoices", safeOrigId);

  try {
    const catalogStockSyncs = await withServerRecheck<CatalogStockSyncEntry[]>(
      async (preferServer) => {
        if (preferServer) {
          const existingNc = await readWineDocPreferServer(ncRef);
          if (existingNc.exists()) {
            return [];
          }
        }

        const origSnap = await readDocWithMode(origRef, preferServer);
        const stockSnapshots = await Promise.all(
          stockRestorations.map(async (st) => {
            const safeWineId = sanitizeFirestoreId(st.wineId, "wine");
            const wineRef = doc(db, "wines", safeWineId);
            const snap = await readDocWithMode(wineRef, preferServer);
            return { st, safeWineId, wineRef, snap };
          })
        );

        const batch = writeBatch(db);
        batch.set(ncRef, payload);

        if (origSnap.exists() && origSnap.data()?.status === "authorized") {
          batch.update(origRef, {
            status: "credited",
            creditNoteId: safeNcId,
            creditNoteNumber: clampString(creditNote.cbteFormatted, 32),
            updatedAt: serverTimestamp(),
          });
        }

        const nextCatalogSyncs: CatalogStockSyncEntry[] = [];
        for (const { st, safeWineId, wineRef, snap } of stockSnapshots) {
          if (!snap.exists()) continue;
          const data = snap.data() as Record<string, unknown>;
          const currentCantidad =
            typeof data.cantidad === "number" && Number.isFinite(data.cantidad)
              ? Math.min(100_000, Math.max(-100_000, Math.round(data.cantidad)))
              : 0;
          const delta =
            typeof st.delta === "number" && Number.isFinite(st.delta)
              ? Math.abs(Math.round(st.delta))
              : Math.max(0, Math.round(st.nextCantidad - currentCantidad));
          const nextCant = Math.min(100_000, Math.max(-100_000, currentCantidad + delta));
          const nextOut = nextCant <= 0;
          batch.update(wineRef, {
            cantidad: nextCant,
            outOfStock: nextOut,
            updatedAt: serverTimestamp(),
          });
          nextCatalogSyncs.push({
            wineId: safeWineId,
            stock: Math.max(0, nextCant),
            outOfStock: nextOut,
          });
        }

        await batch.commit();
        return nextCatalogSyncs;
      }
    );

    if (catalogStockSyncs.length > 0) {
      void syncWineStockToPublishedCatalogs(uid, catalogStockSyncs);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeUserArcaCashShifts(
  uid: string,
  onData: (shifts: CashShift[]) => void,
  onError?: (err: Error) => void,
  maxItems = 100
): Unsubscribe {
  const path = "arcaCashShifts";
  const safeLimit = Math.max(10, Math.min(500, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, path),
    where("ownerId", "==", uid),
    orderBy("openedAt", "desc"),
    limit(safeLimit)
  );
  const fallbackQ = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        docToCashShift(d.id, d.data() as Record<string, unknown>)
      );
      items.sort(
        (a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime()
      );
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    },
    path
  );
}

export async function saveArcaCashShiftInFirestore(
  uid: string,
  shift: CashShift
): Promise<CashShift> {
  const safeId = sanitizeFirestoreId(shift.id || `ashift_${Date.now()}`, "ashift");
  const safeUid = sanitizeFirestoreId(uid || shift.tenantUid, "user");
  const path = `arcaCashShifts/${safeId}`;
  const ref = doc(db, "arcaCashShifts", safeId);

  const safeMovements = (Array.isArray(shift.movements) ? shift.movements : [])
    .slice(0, 200)
    .map(sanitizeCashMovementForFirestore)
    .filter((m): m is CashMovement => Boolean(m));
  const safeSummary = sanitizeCashShiftSummaryForFirestore(shift.summary);
  const safeDenoms = sanitizeDenominationBreakdownForFirestore(
    shift.denominationBreakdown
  );
  const safeExpected =
    typeof shift.expectedCash === "number" && Number.isFinite(shift.expectedCash)
      ? Math.max(-1_000_000_000, Math.min(1_000_000_000, Math.round(shift.expectedCash * 100) / 100))
      : 0;
  const safeCounted =
    shift.countedCash === null || shift.countedCash === undefined
      ? null
      : clampAmount(shift.countedCash);
  const safeDiff =
    shift.difference === null || shift.difference === undefined
      ? null
      : typeof shift.difference === "number" && Number.isFinite(shift.difference)
        ? Math.max(-1_000_000_000, Math.min(1_000_000_000, Math.round(shift.difference * 100) / 100))
        : null;
  const safeStatus: "open" | "closed" = shift.status === "closed" ? "closed" : "open";
  const safeClosedAt =
    safeStatus === "closed"
      ? clampString(shift.closedAt, 64) || new Date().toISOString()
      : null;

  try {
    const persistedShift = await withServerRecheck<CashShift | null>(
      async (preferServer) => {
        const snap = await readDocWithMode(ref, preferServer);
        if (snap.exists()) {
          const existingData = snap.data() as Record<string, unknown>;
          if (existingData.status === "closed") {
            return docToCashShift(snap.id, existingData);
          }

          if (safeStatus === "open") {
            await updateDoc(ref, {
              movements: safeMovements,
              summary: safeSummary,
              expectedCash: safeExpected,
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(ref, {
              status: "closed",
              closedAt: safeClosedAt,
              movements: safeMovements,
              summary: safeSummary,
              expectedCash: safeExpected,
              countedCash: safeCounted ?? 0,
              difference: safeDiff ?? 0,
              ...(safeDenoms ? { denominationBreakdown: safeDenoms } : {}),
              ...(shift.closingNotes ? { closingNotes: clampString(shift.closingNotes, 500) } : {}),
              ...(shift.closedByUid ? { closedByUid: clampString(shift.closedByUid, 128) } : {}),
              ...(shift.closedByName ? { closedByName: clampString(shift.closedByName, 120) } : {}),
              updatedAt: serverTimestamp(),
            });
          }
          return null;
        }

        const batch = writeBatch(db);
        const baseDoc: Record<string, unknown> = {
          id: safeId,
          ownerId: safeUid,
          shiftName: clampString(shift.shiftName, 120) || "Caja Fiscal ARCA",
          operatorName: clampString(shift.operatorName, 120) || "Cajero",
          openedAt: clampString(shift.openedAt, 64) || new Date().toISOString(),
          closedAt: null,
          status: "open",
          openingCash: clampAmount(shift.openingCash),
          movements: safeMovements,
          summary: safeSummary,
          expectedCash: safeExpected,
          countedCash: null,
          difference: null,
          ...(shift.openingNotes ? { openingNotes: clampString(shift.openingNotes, 500) } : {}),
          ...(shift.openedByUid ? { openedByUid: clampString(shift.openedByUid, 128) } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        batch.set(ref, baseDoc);
        await batch.commit();

        if (safeStatus === "closed") {
          await updateDoc(ref, {
            status: "closed",
            closedAt: safeClosedAt,
            countedCash: safeCounted ?? 0,
            difference: safeDiff ?? 0,
            ...(safeDenoms ? { denominationBreakdown: safeDenoms } : {}),
            ...(shift.closingNotes ? { closingNotes: clampString(shift.closingNotes, 500) } : {}),
            ...(shift.closedByUid ? { closedByUid: clampString(shift.closedByUid, 128) } : {}),
            ...(shift.closedByName ? { closedByName: clampString(shift.closedByName, 120) } : {}),
            updatedAt: serverTimestamp(),
          });
        }
        return null;
      }
    );
    if (persistedShift) {
      return persistedShift;
    }

    return {
      ...shift,
      id: safeId,
      tenantUid: safeUid,
      movements: safeMovements,
      summary: safeSummary,
      expectedCash: safeExpected,
      closedAt: safeClosedAt,
      status: safeStatus,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteArcaCashShiftInFirestore(shiftId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(shiftId, "ashift");
  const path = `arcaCashShifts/${safeId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "arcaCashShifts", safeId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
