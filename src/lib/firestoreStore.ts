import {
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from "firebase/firestore";
import {
  appendWinePriceHistoryIfChanged,
  computePosItemLineTotals,
  computePriceFromCostAndMarkup,
  WINE_CATEGORIES,
  type BackupSnapshotSummary,
  type BackupVerificationReport,
  type CustomWineList,
  type OrderComboComponent,
  type PosItemDiscountType,
  type PosPaymentMethod,
  type PosPaymentSplit,
  type PosSale,
  type PosSaleItem,
  type PosSinglePaymentMethod,
  type PosTicketTemplate,
  type PriceMarkupMode,
  type PublicCatalogAccentTheme,
  type PublicCatalogCardLayout,
  type PublicCatalogItem,
  type PublicCatalogPriceTier,
  type PublicCatalogSummary,
  type ShippingZone,
  type WebOrder,
  type WebOrderDeliveryMode,
  type WebOrderItem,
  type WebOrderStatus,
  type WebOrderStatusHistoryActorRole,
  type WebOrderStatusHistoryEntry,
  type WineCategory,
  type WineChangeHistoryEntry,
  type WineChangeHistoryTipo,
  type WineItem,
  type WineLifecycleStatus,
  type WinePriceHistoryEntry,
  type WineVariant,
} from "../types/wine";
import type {
  PromotionBenefitMode,
  PromotionComboComponent,
  PromotionRule,
  PromotionTier,
  PromotionType,
  PublicCatalogPromotion,
} from "../types/promotions";
import {
  addDaysToIsoDate,
  getTodayQuoteIsoDate,
  type QuoteCustomerType,
  type QuoteItem,
  type QuoteRecord,
  type QuoteStatus,
} from "../types/quotes";
import type {
  CashDenominationBreakdown,
  CashMovement,
  CashShift,
  CashShiftPaymentSummary,
} from "../types/cashShift";
import {
  CUSTOMER_PAYMENT_METHODS,
  DEFAULT_ERP_ALERT_CONFIG,
  getEffectiveCheckStatus,
  getTodayIsoDate,
  PURCHASE_RECEIPT_TYPES,
  sanitizeErpAlertConfig,
  SUPPLIER_PAYMENT_METHODS,
  type CheckStatus,
  type CreditNote,
  type CreditNoteItem,
  type Customer,
  type CustomerDebtMovement,
  type CustomerMovementPaymentMethod,
  type ErpAlertConfig,
  type PaymentTermType,
  type PurchaseItemLine,
  type PurchasePaymentStatus,
  type PurchasePriceDecision,
  type PurchaseReceiptType,
  type PurchaseRecord,
  type PurchaseScheduleItem,
  type PurchaseTaxLine,
  type Supplier,
  type SupplierPayment,
  type SupplierPaymentMethod,
} from "../types/erp";
import {
  auth,
  db,
  handleFirestoreError,
  isFirestoreIndexError,
  isFirestoreOfflineError,
  isFirestoreQuotaError,
  OperationType,
  subscribeIndexedQueryWithFallback,
  subscribeResilientDoc,
  subscribeResilientQuery,
} from "./firebase";
import { sanitizePosTicketTemplate } from "./posPrinter";
import { getDisplayImage } from "./storage";

function sanitizeArticleCategory(raw: unknown, fallback = "Tinto"): WineCategory {
  const clean = clampString(raw, 40);
  if (!clean) return fallback;
  const builtin = WINE_CATEGORIES.find(
    (c) => c.toLowerCase() === clean.toLowerCase()
  );
  return builtin ?? clean;
}

export function sanitizeFirestoreId(raw: string, fallbackPrefix = "id"): string {
  const cleaned = String(raw || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 128);
  if (cleaned.length > 0) return cleaned;
  return `${fallbackPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

const utf8Encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;

function utf8ByteLength(str: string): number {
  return utf8Encoder ? utf8Encoder.encode(str).length : str.length;
}

export function clampString(val: unknown, maxBytes: number): string {
  if (typeof val !== "string") return "";
  let out = val.trim();
  if (out.length === 0 || maxBytes <= 0) return "";
  if (out.length > maxBytes) {
    out = out.slice(0, maxBytes);
  }
  if (!utf8Encoder) return out;
  while (out.length > 0 && utf8Encoder.encode(out).length > maxBytes) {
    out = out.slice(0, -1);
  }
  return out;
}

export function clampNumberOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  const rounded = Math.min(1_000_000_000, Math.round(num * 100) / 100);
  return rounded === 0 ? 0 : rounded;
}

export function timestampToIso(val: unknown, fallbackIso?: string): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (val && typeof (val as { toDate?: () => Date }).toDate === "function") {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === "string" && val) return val;
  return fallbackIso || new Date().toISOString();
}

export async function compressDataUrlForFirestore(
  dataUrl: string,
  maxChars = 150_000
): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith("data:image/")) return "";
  if (dataUrl.length <= maxChars) return dataUrl;
  if (typeof document === "undefined") return dataUrl.slice(0, maxChars);

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scales = [480, 360, 260, 180];
        const qualities = [0.72, 0.58, 0.45];
        for (const maxSide of scales) {
          const ratio = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
          const w = Math.max(1, Math.round(img.width * ratio));
          const h = Math.max(1, Math.round(img.height * ratio));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) continue;
          ctx.fillStyle = "#FFFFFF";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          for (const q of qualities) {
            const candidate = canvas.toDataURL("image/jpeg", q);
            if (candidate.length <= maxChars) {
              resolve(candidate);
              return;
            }
          }
        }
        resolve("");
      } catch {
        resolve("");
      }
    };
    img.onerror = () => resolve("");
    img.src = dataUrl;
  });
}

async function normalizeVariantsForFirestore(
  rawVariants: WineVariant[] | undefined,
  parentDisplayImage: string
): Promise<WineVariant[]> {
  if (!Array.isArray(rawVariants) || rawVariants.length === 0) return [];
  const limited = rawVariants.slice(0, 20);
  const out: WineVariant[] = [];
  const usedIds = new Set<string>();

  for (let i = 0; i < limited.length; i++) {
    const v = limited[i];
    if (!v) continue;
    const label = clampString(v.label, 120);
    if (!label) continue;

    let id = sanitizeFirestoreId(v.id || `var_${i + 1}`, `var_${i + 1}`);
    while (usedIds.has(id)) {
      id = sanitizeFirestoreId(`${id}_${i}`, "var");
    }
    usedIds.add(id);

    const safeTipo: WineCategory = sanitizeArticleCategory(v.tipo, "Tinto");
    const cosecha = clampString(v.cosecha ?? "", 32);
    const precio = clampNumberOrNull(v.precio);

    const rawDataUrl = typeof v.imageDataUrl === "string" ? v.imageDataUrl.trim() : "";
    let imageDataUrl = "";
    if (rawDataUrl && rawDataUrl !== parentDisplayImage) {
      imageDataUrl = await compressDataUrlForFirestore(rawDataUrl, 40_000);
    }

    const rawUrl = typeof v.imageUrl === "string" ? v.imageUrl.trim() : "";
    const imageUrl =
      !imageDataUrl && rawUrl.startsWith("http")
        ? clampString(rawUrl, 1000)
        : rawUrl.startsWith("http")
          ? clampString(rawUrl, 1000)
          : "";

    out.push({
      id,
      label,
      tipo: safeTipo,
      cosecha,
      precio,
      codigoBarra: clampString(v.codigoBarra ?? "", 64),
      imageDataUrl,
      imageUrl,
      outOfStock: Boolean(v.outOfStock),
    });
  }

  return out;
}

function parseVariantsFromDoc(raw: unknown): WineVariant[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: WineVariant[] = [];
  for (let i = 0; i < raw.length && i < 20; i++) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== "object") continue;
    const label = clampString(item.label, 120);
    if (!label) continue;
    const id = sanitizeFirestoreId(String(item.id || `var_${i + 1}`), "var");
    const safeTipo: WineCategory = sanitizeArticleCategory(item.tipo, "Tinto");
    const codigoBarra = clampString(item.codigoBarra ?? "", 64);
    out.push({
      id,
      label,
      tipo: safeTipo,
      cosecha: clampString(item.cosecha, 32),
      precio: typeof item.precio === "number" ? item.precio : null,
      ...(codigoBarra ? { codigoBarra } : {}),
      imageDataUrl: typeof item.imageDataUrl === "string" ? item.imageDataUrl : "",
      imageUrl: typeof item.imageUrl === "string" ? item.imageUrl : "",
      outOfStock: Boolean(item.outOfStock),
    });
  }
  return out.length > 0 ? out : undefined;
}

function normalizePriceHistoryForFirestore(
  rawHistory: unknown
): WinePriceHistoryEntry[] {
  if (!Array.isArray(rawHistory) || rawHistory.length === 0) return [];
  const out: WinePriceHistoryEntry[] = [];
  for (let i = 0; i < rawHistory.length && i < 60; i++) {
    const row = rawHistory[i] as Record<string, unknown> | null;
    if (!row || typeof row !== "object") continue;
    out.push({
      id: sanitizeFirestoreId(String(row.id || `ph_${i + 1}`), "ph"),
      changedAt: clampString(row.changedAt, 64) || new Date().toISOString(),
      previousCost: clampNumberOrNull(row.previousCost),
      newCost: clampNumberOrNull(row.newCost),
      previousRetailPrice: clampNumberOrNull(row.previousRetailPrice),
      newRetailPrice: clampNumberOrNull(row.newRetailPrice),
      previousWholesalePrice: clampNumberOrNull(row.previousWholesalePrice),
      newWholesalePrice: clampNumberOrNull(row.newWholesalePrice),
      source: clampString(row.source, 80) || "Actualización",
    });
  }
  return out;
}

const VALID_CHANGE_HISTORY_TYPES = new Set<WineChangeHistoryTipo>([
  "stock",
  "costo",
  "precio_venta",
  "sin_stock",
  "eliminado",
  "restaurado",
]);

function normalizeChangeHistoryValueForFirestore(
  raw: unknown
): string | number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    const rounded = Math.min(1_000_000_000, Math.max(-1_000_000_000, Math.round(raw * 100) / 100));
    return rounded === 0 ? 0 : rounded;
  }
  return clampString(raw, 110);
}

function normalizeChangeHistoryForFirestore(
  rawHistory: unknown
): WineChangeHistoryEntry[] {
  if (!Array.isArray(rawHistory) || rawHistory.length === 0) return [];
  const out: WineChangeHistoryEntry[] = [];
  for (let i = 0; i < rawHistory.length && i < 80; i++) {
    const row = rawHistory[i] as Record<string, unknown> | null;
    if (!row || typeof row !== "object") continue;
    const rawTipo = String(row.tipo || "") as WineChangeHistoryTipo;
    const tipo: WineChangeHistoryTipo = VALID_CHANGE_HISTORY_TYPES.has(rawTipo)
      ? rawTipo
      : "stock";
    out.push({
      id: sanitizeFirestoreId(String(row.id || `hc_${i + 1}`), "hc"),
      fechaHora: clampString(row.fechaHora, 64) || new Date().toISOString(),
      tipo,
      valorAnterior: normalizeChangeHistoryValueForFirestore(row.valorAnterior),
      valorNuevo: normalizeChangeHistoryValueForFirestore(row.valorNuevo),
      origen: clampString(row.origen, 80) || "Panel Inventario",
      usuario: clampString(row.usuario, 110) || "Operador",
    });
  }
  return out;
}

async function normalizeWinePayload(
  uid: string,
  wine: WineItem
): Promise<{
  id: string;
  fields: Record<string, unknown>;
}> {
  const safeId = sanitizeFirestoreId(wine.id, "wine");
  const safeTipo: WineCategory = sanitizeArticleCategory(wine.tipo, "Tinto");
  const scannedImg = await compressDataUrlForFirestore(wine.scannedImageDataUrl || "", 150_000);
  const storeImg = await compressDataUrlForFirestore(wine.storeImageDataUrl || "", 150_000);
  const activeImg = wine.activeImage === "store" ? "store" : "scanned";
  const parentDisplayImg =
    activeImg === "store" && storeImg ? storeImg : scannedImg || storeImg || "";
  const normalizedVariants = await normalizeVariantsForFirestore(
    wine.variants,
    parentDisplayImg
  );

  const supplierIds = Array.isArray(wine.supplierIds)
    ? Array.from(
        new Set(
          wine.supplierIds
            .map((id) => clampString(id, 128))
            .filter((id) => id.length > 0)
        )
      ).slice(0, 50)
    : [];
  const supplierNames = Array.isArray(wine.supplierNames)
    ? Array.from(
        new Set(
          wine.supplierNames
            .map((n) => clampString(n, 150))
            .filter((n) => n.length > 0)
        )
      ).slice(0, 50)
    : [];

  const markupMode: PriceMarkupMode = wine.markupMode === "fixed" ? "fixed" : "percent";
  const wholesaleMarkupMode: PriceMarkupMode =
    wine.wholesaleMarkupMode === "fixed" ? "fixed" : "percent";

  return {
    id: safeId,
    fields: {
      id: safeId,
      ownerId: uid,
      nombre: clampString(wine.nombre, 200) || "Producto sin nombre",
      bodega: clampString(wine.bodega, 150),
      varietal: clampString(wine.varietal, 120),
      tipo: safeTipo,
      cosecha: clampString(wine.cosecha, 32),
      region: clampString(wine.region, 150),
      volumen: clampString(wine.volumen, 40) || "Unidad",
      costo: clampNumberOrNull(wine.costo),
      markupMode,
      markupValue: clampNumberOrNull(wine.markupValue),
      precio: clampNumberOrNull(wine.precio),
      precioMayorista: clampNumberOrNull(wine.precioMayorista),
      wholesaleMarkupMode,
      wholesaleMarkupValue: clampNumberOrNull(wine.wholesaleMarkupValue),
      precioSugeridoBodega: clampNumberOrNull(wine.precioSugeridoBodega),
      precioEtiqueta: clampNumberOrNull(wine.precioEtiqueta),
      cantidad: (() => {
        const rawNum =
          wine.cantidad !== undefined && wine.cantidad !== null
            ? Number(wine.cantidad)
            : 1;
        const safeCantidad = Number.isFinite(rawNum)
          ? Math.min(100_000, Math.max(-100_000, Math.round(rawNum)))
          : 0;
        return safeCantidad === 0 ? 0 : safeCantidad;
      })(),
      fuentePrecio: clampString(wine.fuentePrecio, 120),
      productoUrl: clampString(wine.productoUrl, 1000),
      notas: clampString(wine.notas, 1000),
      scannedImageDataUrl: scannedImg,
      storeImageDataUrl: storeImg,
      storeImageUrl: clampString(wine.storeImageUrl, 1000),
      activeImage: activeImg,
      scannedAt: clampString(wine.scannedAt, 64) || new Date().toISOString(),
      enriched: Boolean(wine.enriched),
      outOfStock: (() => {
        const rawNum =
          wine.cantidad !== undefined && wine.cantidad !== null
            ? Number(wine.cantidad)
            : 1;
        const safeCantidad = Number.isFinite(rawNum)
          ? Math.min(100_000, Math.max(-100_000, Math.round(rawNum)))
          : 0;
        return safeCantidad <= 0 ? true : Boolean(wine.outOfStock);
      })(),
      codigoBarra: clampString(wine.codigoBarra ?? "", 64),
      codigoBarraCaja: clampString(wine.codigoBarraCaja ?? "", 64),
      unidadesPorCaja: Math.min(
        10_000,
        Math.max(1, Math.round(Number(wine.unidadesPorCaja) || 6))
      ),
      variants: normalizedVariants,
      supplierIds,
      supplierNames,
      priceHistory: normalizePriceHistoryForFirestore(wine.priceHistory),
      estado:
        wine.discontinuado === true || wine.estado === "eliminado"
          ? "eliminado"
          : "activo",
      discontinuado: Boolean(wine.discontinuado === true || wine.estado === "eliminado"),
      fechaEliminacion:
        wine.discontinuado === true || wine.estado === "eliminado"
          ? clampString(wine.fechaEliminacion ?? "", 64) || new Date().toISOString()
          : null,
      historialCambios: normalizeChangeHistoryForFirestore(wine.historialCambios),
    },
  };
}

function docToWineItem(data: Record<string, unknown>): WineItem {
  const scannedAt = clampString(data.scannedAt, 64) || timestampToIso(data.createdAt);
  const variants = parseVariantsFromDoc(data.variants);
  const codigoBarra = clampString(data.codigoBarra ?? "", 64);
  const codigoBarraCaja = clampString(data.codigoBarraCaja ?? "", 64);
  const unidadesPorCaja =
    typeof data.unidadesPorCaja === "number" &&
    Number.isFinite(data.unidadesPorCaja) &&
    data.unidadesPorCaja >= 1
      ? Math.min(10_000, Math.round(data.unidadesPorCaja))
      : undefined;
  const supplierIds = Array.isArray(data.supplierIds)
    ? data.supplierIds
        .map((id) => clampString(id, 128))
        .filter((id) => id.length > 0)
        .slice(0, 50)
    : undefined;
  const supplierNames = Array.isArray(data.supplierNames)
    ? data.supplierNames
        .map((n) => clampString(n, 150))
        .filter((n) => n.length > 0)
        .slice(0, 50)
    : undefined;
  const priceHistory = normalizePriceHistoryForFirestore(data.priceHistory);
  const markupMode: PriceMarkupMode | undefined =
    data.markupMode === "fixed" || data.markupMode === "percent" ? data.markupMode : undefined;
  const wholesaleMarkupMode: PriceMarkupMode | undefined =
    data.wholesaleMarkupMode === "fixed" || data.wholesaleMarkupMode === "percent"
      ? data.wholesaleMarkupMode
      : undefined;

  return {
    id: String(data.id || ""),
    nombre: String(data.nombre || ""),
    bodega: String(data.bodega || ""),
    varietal: String(data.varietal || ""),
    tipo: sanitizeArticleCategory(data.tipo, "Tinto"),
    cosecha: String(data.cosecha || ""),
    region: String(data.region || ""),
    volumen: String(data.volumen || "750 ml"),
    costo: typeof data.costo === "number" ? data.costo : null,
    ...(markupMode ? { markupMode } : {}),
    markupValue: typeof data.markupValue === "number" ? data.markupValue : null,
    precio: typeof data.precio === "number" ? data.precio : null,
    precioMayorista: typeof data.precioMayorista === "number" ? data.precioMayorista : null,
    ...(wholesaleMarkupMode ? { wholesaleMarkupMode } : {}),
    wholesaleMarkupValue:
      typeof data.wholesaleMarkupValue === "number" ? data.wholesaleMarkupValue : null,
    precioSugeridoBodega:
      typeof data.precioSugeridoBodega === "number" ? data.precioSugeridoBodega : null,
    precioEtiqueta: typeof data.precioEtiqueta === "number" ? data.precioEtiqueta : null,
    cantidad:
      typeof data.cantidad === "number" && Number.isFinite(data.cantidad)
        ? Math.min(100_000, Math.max(-100_000, Math.round(data.cantidad)))
        : 1,
    fuentePrecio: String(data.fuentePrecio || ""),
    productoUrl: String(data.productoUrl || ""),
    notas: String(data.notas || ""),
    scannedImageDataUrl: String(data.scannedImageDataUrl || ""),
    storeImageDataUrl: String(data.storeImageDataUrl || ""),
    storeImageUrl: String(data.storeImageUrl || ""),
    activeImage: data.activeImage === "store" ? "store" : "scanned",
    scannedAt,
    updatedAt: timestampToIso(data.updatedAt, scannedAt),
    enriched: Boolean(data.enriched),
    outOfStock:
      (typeof data.cantidad === "number" &&
      Number.isFinite(data.cantidad) &&
      Math.round(data.cantidad) <= 0) ||
      Boolean(data.outOfStock),
    ...(codigoBarra ? { codigoBarra } : {}),
    ...(codigoBarraCaja ? { codigoBarraCaja } : {}),
    ...(unidadesPorCaja ? { unidadesPorCaja } : {}),
    ...(variants ? { variants } : {}),
    ...(supplierIds && supplierIds.length > 0 ? { supplierIds } : {}),
    ...(supplierNames && supplierNames.length > 0 ? { supplierNames } : {}),
    ...(priceHistory.length > 0 ? { priceHistory } : {}),
    ...(() => {
      const isDisc = Boolean(data.discontinuado === true || data.estado === "eliminado");
      const estado: WineLifecycleStatus = isDisc ? "eliminado" : "activo";
      const fechaEliminacion =
        typeof data.fechaEliminacion === "string" && data.fechaEliminacion.trim()
          ? clampString(data.fechaEliminacion, 64)
          : null;
      const historialCambios = normalizeChangeHistoryForFirestore(data.historialCambios);
      return {
        estado,
        discontinuado: isDisc,
        fechaEliminacion: isDisc ? fechaEliminacion : null,
        ...(historialCambios.length > 0 ? { historialCambios } : {}),
      };
    })(),
  };
}

export function subscribeUserWines(
  uid: string,
  onData: (wines: WineItem[]) => void,
  onError?: (err: Error) => void,
  maxItems = 5000
): Unsubscribe {
  const path = "wines";
  const safeLimit = Math.max(50, Math.min(10000, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, path),
    where("ownerId", "==", uid),
    orderBy("nombre", "asc"),
    limit(safeLimit)
  );
  const fallbackQ = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
    (snapshot) => {
      const items = snapshot.docs.map((d) => docToWineItem(d.data() as Record<string, unknown>));
      items.sort((a, b) => new Date(b.scannedAt).getTime() - new Date(a.scannedAt).getTime());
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

const wineWriteQueues = new Map<string, Promise<unknown>>();

function enqueueWineWrite<T>(wineId: string, task: () => Promise<T>): Promise<T> {
  const safeId = sanitizeFirestoreId(wineId, "wine");
  const prev = wineWriteQueues.get(safeId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const cleanup = next.then(
    () => {
      if (wineWriteQueues.get(safeId) === cleanup) {
        wineWriteQueues.delete(safeId);
      }
    },
    () => {
      if (wineWriteQueues.get(safeId) === cleanup) {
        wineWriteQueues.delete(safeId);
      }
    }
  );
  wineWriteQueues.set(safeId, cleanup);
  return next;
}

function isFirestoreTimestampValue(val: unknown): boolean {
  return (
    val instanceof Timestamp ||
    Boolean(val && typeof (val as { toDate?: unknown }).toDate === "function")
  );
}

function isValidScannedAtString(val: unknown): boolean {
  return typeof val === "string" && val.length >= 1 && val.length <= 64;
}

const ALLOWED_WINE_DOC_KEYS = new Set<string>([
  "id", "ownerId", "nombre", "bodega", "varietal", "tipo",
  "cosecha", "region", "volumen",
  "costo", "markupMode", "markupValue", "precio", "precioMayorista",
  "wholesaleMarkupMode", "wholesaleMarkupValue", "precioSugeridoBodega", "precioEtiqueta",
  "cantidad", "fuentePrecio", "productoUrl", "notas",
  "scannedImageDataUrl", "storeImageDataUrl", "storeImageUrl",
  "activeImage", "scannedAt", "enriched", "outOfStock", "codigoBarra",
  "codigoBarraCaja", "unidadesPorCaja", "variants",
  "supplierIds", "supplierNames", "priceHistory",
  "estado", "discontinuado", "fechaEliminacion", "historialCambios",
  "createdAt", "updatedAt",
]);

function buildWineUpdatePayload(
  existingData: Record<string, unknown> | undefined,
  mutableFields: Record<string, unknown>,
  fallbackScannedAt: unknown,
  expectedId?: string
): Record<string, unknown> {
  const needsCreatedAtHeal =
    !existingData || !isFirestoreTimestampValue(existingData.createdAt);
  const needsScannedAtHeal =
    !existingData || !isValidScannedAtString(existingData.scannedAt);
  const needsIdHeal =
    Boolean(expectedId) && (!existingData || existingData.id !== expectedId);

  // Guarantee all required string fields exist with default values if existing doc missed them
  const baseFill: Record<string, unknown> = {};
  const legacyCleanup: Record<string, unknown> = {};
  if (existingData) {
    if (typeof existingData.scannedImageDataUrl !== "string" && !("scannedImageDataUrl" in mutableFields)) {
      baseFill.scannedImageDataUrl = "";
    }
    if (typeof existingData.storeImageDataUrl !== "string" && !("storeImageDataUrl" in mutableFields)) {
      baseFill.storeImageDataUrl = "";
    }
    if (typeof existingData.storeImageUrl !== "string" && !("storeImageUrl" in mutableFields)) {
      baseFill.storeImageUrl = "";
    }
    if (typeof existingData.fuentePrecio !== "string" && !("fuentePrecio" in mutableFields)) {
      baseFill.fuentePrecio = "";
    }
    if (typeof existingData.productoUrl !== "string" && !("productoUrl" in mutableFields)) {
      baseFill.productoUrl = "";
    }
    if (typeof existingData.notas !== "string" && !("notas" in mutableFields)) {
      baseFill.notas = "";
    }
    if (typeof existingData.activeImage !== "string" && !("activeImage" in mutableFields)) {
      baseFill.activeImage = "scanned";
    }
    for (const key of Object.keys(existingData)) {
      if (!ALLOWED_WINE_DOC_KEYS.has(key)) {
        legacyCleanup[key] = deleteField();
      }
    }
  }

  return {
    ...legacyCleanup,
    ...baseFill,
    ...mutableFields,
    ...(needsIdHeal && expectedId ? { id: expectedId } : {}),
    ...(needsCreatedAtHeal ? { createdAt: serverTimestamp() } : {}),
    ...(needsScannedAtHeal ? { scannedAt: fallbackScannedAt } : {}),
    updatedAt: serverTimestamp(),
  };
}

const REQUIRED_WINE_RULE_KEYS = [
  "id", "ownerId", "nombre", "bodega", "varietal", "tipo",
  "cosecha", "region", "volumen", "precio", "precioEtiqueta",
  "cantidad", "fuentePrecio", "productoUrl", "notas",
  "scannedImageDataUrl", "storeImageDataUrl", "storeImageUrl",
  "activeImage", "scannedAt", "enriched",
] as const;

export function findWinePayloadRuleViolations(
  fields: Record<string, unknown>,
  wineId: string
): string[] {
  const violations: string[] = [];
  for (const reqKey of REQUIRED_WINE_RULE_KEYS) {
    if (!(reqKey in fields)) {
      violations.push(`missing:${reqKey}`);
    }
  }
  for (const k of Object.keys(fields)) {
    if (!ALLOWED_WINE_DOC_KEYS.has(k)) {
      violations.push(`extra:${k}`);
    }
  }
  if (fields.id !== wineId) violations.push("id_mismatch");
  const checkStr = (key: string, minBytes: number, maxBytes: number) => {
    const val = fields[key];
    if (typeof val !== "string") {
      violations.push(`${key}:type`);
      return;
    }
    const bytes = utf8ByteLength(val);
    if (bytes < minBytes || bytes > maxBytes) {
      violations.push(`${key}:bytes(${bytes})`);
    }
  };
  const checkOptStr = (key: string, maxBytes: number) => {
    if (key in fields) checkStr(key, 0, maxBytes);
  };
  const checkNullMoney = (key: string, required = false) => {
    if (!(key in fields)) {
      if (required) violations.push(`missing:${key}`);
      return;
    }
    const v = fields[key];
    if (v === null) return;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1_000_000_000 || Object.is(v, -0)) {
      violations.push(`${key}:money(${String(v)})`);
    }
  };

  checkStr("nombre", 1, 200);
  checkStr("bodega", 0, 150);
  checkStr("varietal", 0, 120);
  checkStr("tipo", 1, 40);
  checkStr("cosecha", 0, 32);
  checkStr("region", 0, 150);
  checkStr("volumen", 0, 40);
  checkNullMoney("costo");
  if ("markupMode" in fields && fields.markupMode !== "percent" && fields.markupMode !== "fixed") {
    violations.push("markupMode");
  }
  checkNullMoney("markupValue");
  checkNullMoney("precio", true);
  checkNullMoney("precioMayorista");
  if (
    "wholesaleMarkupMode" in fields &&
    fields.wholesaleMarkupMode !== "percent" &&
    fields.wholesaleMarkupMode !== "fixed"
  ) {
    violations.push("wholesaleMarkupMode");
  }
  checkNullMoney("wholesaleMarkupValue");
  checkNullMoney("precioSugeridoBodega");
  checkNullMoney("precioEtiqueta", true);
  if (
    typeof fields.cantidad !== "number" ||
    !Number.isInteger(fields.cantidad) ||
    Object.is(fields.cantidad, -0) ||
    fields.cantidad < -100_000 ||
    fields.cantidad > 100_000
  ) {
    violations.push(`cantidad(${String(fields.cantidad)})`);
  }
  checkStr("fuentePrecio", 0, 120);
  checkStr("productoUrl", 0, 1000);
  checkStr("notas", 0, 1000);
  checkStr("scannedImageDataUrl", 0, 180_000);
  checkStr("storeImageDataUrl", 0, 180_000);
  checkStr("storeImageUrl", 0, 1000);
  if (fields.activeImage !== "scanned" && fields.activeImage !== "store") {
    violations.push("activeImage");
  }
  checkStr("scannedAt", 1, 64);
  if (typeof fields.enriched !== "boolean") violations.push("enriched");
  if ("outOfStock" in fields && typeof fields.outOfStock !== "boolean") {
    violations.push("outOfStock");
  }
  checkOptStr("codigoBarra", 64);
  checkOptStr("codigoBarraCaja", 64);
  if ("unidadesPorCaja" in fields) {
    const u = fields.unidadesPorCaja;
    if (typeof u !== "number" || !Number.isInteger(u) || u < 1 || u > 10_000) {
      violations.push(`unidadesPorCaja(${String(u)})`);
    }
  }
  if ("estado" in fields && fields.estado !== "activo" && fields.estado !== "eliminado") {
    violations.push("estado");
  }
  if ("discontinuado" in fields && typeof fields.discontinuado !== "boolean") {
    violations.push("discontinuado");
  }
  if (
    "fechaEliminacion" in fields &&
    fields.fechaEliminacion !== null &&
    (typeof fields.fechaEliminacion !== "string" || utf8ByteLength(fields.fechaEliminacion) > 64)
  ) {
    violations.push("fechaEliminacion");
  }
  return violations;
}

export function normalizeWinePayloadForTest(uid: string, wine: WineItem) {
  return normalizeWinePayload(uid, wine);
}

function summarizeExistingWineDiag(
  existingData: Record<string, unknown> | undefined,
  expectedId: string,
  expectedUid: string,
  incomingFields?: Record<string, unknown>
): string {
  const existingParts = existingData
    ? (() => {
        const keys = Object.keys(existingData);
        const extraKeys = keys.filter((k) => !ALLOWED_WINE_DOC_KEYS.has(k));
        return [
          `exIdMatch=${existingData.id === expectedId}`,
          `exOwnerMatch=${existingData.ownerId === expectedUid}`,
          `exCreatedTs=${isFirestoreTimestampValue(existingData.createdAt)}`,
          `exScannedOk=${isValidScannedAtString(existingData.scannedAt)}`,
          `extraKeys=${extraKeys.length > 0 ? extraKeys.slice(0, 5).join("|") : "0"}`,
        ];
      })()
    : ["existing=none"];

  if (!incomingFields) {
    return existingParts.join(",");
  }

  const violations = findWinePayloadRuleViolations(incomingFields, expectedId);
  const incExtraKeys = Object.keys(incomingFields).filter((k) => !ALLOWED_WINE_DOC_KEYS.has(k));
  const incNombre = String(incomingFields.nombre ?? "");
  const incTipo = String(incomingFields.tipo ?? "");
  const incNotas = String(incomingFields.notas ?? "");
  const incCant = incomingFields.cantidad;
  const incUnid = incomingFields.unidadesPorCaja;
  const incSupIds = Array.isArray(incomingFields.supplierIds) ? incomingFields.supplierIds : [];
  const incSupNames = Array.isArray(incomingFields.supplierNames) ? incomingFields.supplierNames : [];
  const incHistLen = Array.isArray(incomingFields.historialCambios)
    ? incomingFields.historialCambios.length
    : 0;
  return [
    ...existingParts,
    `incExtra=${incExtraKeys.length > 0 ? incExtraKeys.slice(0, 5).join("|") : "0"}`,
    `incNombreL=${incNombre.length}`,
    `incTipoB=${utf8ByteLength(incTipo)}`,
    `incNotasB=${utf8ByteLength(incNotas)}`,
    `incCantInt=${typeof incCant === "number" && Number.isInteger(incCant)}`,
    `incUnidInt=${typeof incUnid === "number" && Number.isInteger(incUnid)}`,
    `incImgB=${utf8ByteLength(String(incomingFields.scannedImageDataUrl ?? ""))}/${utf8ByteLength(String(incomingFields.storeImageDataUrl ?? ""))}`,
    `incArr=${Array.isArray(incomingFields.variants) ? incomingFields.variants.length : 0}/${Array.isArray(incomingFields.priceHistory) ? incomingFields.priceHistory.length : 0}`,
    `incHist=${incHistLen}`,
    `incEstado=${String(incomingFields.estado ?? "")}`,
    `incScannedL=${String(incomingFields.scannedAt ?? "").length}`,
    `incSup=${incSupIds.length}/${incSupNames.length}`,
    ...(violations.length > 0 ? [`violations=${violations.slice(0, 5).join("|")}`] : []),
  ].join(",");
}

export async function readWineDocPreferServer(
  ref: ReturnType<typeof doc>
) {
  try {
    return await getDocFromServer(ref);
  } catch (err) {
    if (isFirestoreOfflineError(err)) {
      return await getDoc(ref);
    }
    throw err;
  }
}

async function readWineDocCacheFirst(
  ref: ReturnType<typeof doc>
) {
  try {
    const cached = await getDocFromCache(ref);
    if (cached.exists()) {
      return { snap: cached, fromCache: true };
    }
  } catch {
    // Cache miss or unavailable; fall through to server read
  }
  const serverSnap = await readWineDocPreferServer(ref);
  return { snap: serverSnap, fromCache: false };
}

export async function readDocWithMode(
  ref: ReturnType<typeof doc>,
  preferServer: boolean
) {
  if (preferServer) {
    return await readWineDocPreferServer(ref);
  }
  const { snap } = await readWineDocCacheFirst(ref);
  return snap;
}

export async function withServerRecheck<T>(
  runner: (preferServer: boolean) => Promise<T>
): Promise<T> {
  try {
    return await runner(false);
  } catch (err) {
    if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) {
      throw err;
    }
    return await runner(true);
  }
}

export async function createWineInFirestore(uid: string, wine: WineItem): Promise<void> {
  const safeId = sanitizeFirestoreId(wine.id, "wine");
  return enqueueWineWrite(safeId, async () => {
    const { id, fields } = await normalizeWinePayload(uid, { ...wine, id: safeId });
    const path = `wines/${id}`;
    const ref = doc(db, "wines", id);
    const {
      id: _id,
      ownerId: _ownerId,
      scannedAt: _scannedAt,
      ...mutableFields
    } = fields;
    const stockSyncPayload = [
      {
        wineId: id,
        stock: Number(fields.cantidad ?? 0),
        outOfStock: Boolean(fields.outOfStock),
        variants: Array.isArray(fields.variants)
          ? (fields.variants as WineVariant[])
          : undefined,
      },
    ];
    let stage = "create_set";
    try {
      try {
        const batch = writeBatch(db);
        batch.set(ref, {
          ...fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      } catch (createErr) {
        if (isFirestoreOfflineError(createErr) || isFirestoreQuotaError(createErr)) {
          throw createErr;
        }
        stage = "check_existing";
        const serverSnap = await readWineDocPreferServer(ref).catch(() => null);
        if (serverSnap && serverSnap.exists()) {
          stage = "existing_update";
          const existingData = serverSnap.data() as Record<string, unknown> | undefined;
          await updateDoc(
            ref,
            buildWineUpdatePayload(existingData, mutableFields, fields.scannedAt, id)
          );
        } else {
          stage = "create_set";
          throw createErr;
        }
      }
      void syncWineStockToPublishedCatalogs(uid, stockSyncPayload);
    } catch (error) {
      const diag = [
        `stage=${stage}`,
        `ownerMatch=${auth.currentUser?.uid === uid}`,
        `verified=${Boolean(auth.currentUser?.emailVerified)}`,
        summarizeExistingWineDiag(undefined, id, uid, fields),
      ].join(",");
      const wrappedError =
        error instanceof Error
          ? new Error(`${error.message} [${diag}]`)
          : new Error(`${String(error)} [${diag}]`);
      handleFirestoreError(wrappedError, OperationType.CREATE, path);
    }
  });
}

export async function updateWineInFirestore(uid: string, wine: WineItem): Promise<void> {
  const safeId = sanitizeFirestoreId(wine.id, "wine");
  return enqueueWineWrite(safeId, async () => {
    const { id, fields } = await normalizeWinePayload(uid, { ...wine, id: safeId });
    const path = `wines/${id}`;
    const ref = doc(db, "wines", id);
    const {
      id: _id,
      ownerId: _ownerId,
      scannedAt: _scannedAt,
      ...mutableFields
    } = fields;
    const stockSyncPayload = [
      {
        wineId: id,
        stock: Number(fields.cantidad ?? 0),
        outOfStock: Boolean(fields.outOfStock),
        variants: Array.isArray(fields.variants)
          ? (fields.variants as WineVariant[])
          : undefined,
      },
    ];
    let stage = "get_existing";
    let existingDiag = "";
    try {
      const { snap, fromCache } = await readWineDocCacheFirst(ref);
      if (!snap.exists()) {
        stage = "create_missing";
        existingDiag = summarizeExistingWineDiag(undefined, id, uid, fields);
        try {
          const batch = writeBatch(db);
          batch.set(ref, {
            ...fields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (writeErr) {
          if (isFirestoreOfflineError(writeErr) || isFirestoreQuotaError(writeErr)) {
            throw writeErr;
          }
          const serverSnap = await getDocFromServer(ref).catch(() => null);
          if (serverSnap && serverSnap.exists()) {
            stage = "fallback_update";
            const existingData = serverSnap.data() as Record<string, unknown> | undefined;
            existingDiag = summarizeExistingWineDiag(existingData, id, uid, fields);
            await updateDoc(
              ref,
              buildWineUpdatePayload(existingData, mutableFields, fields.scannedAt, id)
            );
          } else {
            throw writeErr;
          }
        }
        void syncWineStockToPublishedCatalogs(uid, stockSyncPayload);
        return;
      }

      stage = "update_doc";
      const existingData = snap.data() as Record<string, unknown> | undefined;
      existingDiag = summarizeExistingWineDiag(existingData, id, uid, fields);
      try {
        await updateDoc(
          ref,
          buildWineUpdatePayload(existingData, mutableFields, fields.scannedAt, id)
        );
      } catch (updateErr) {
        if (
          !fromCache ||
          isFirestoreOfflineError(updateErr) ||
          isFirestoreQuotaError(updateErr)
        ) {
          throw updateErr;
        }
        // Local cache copy was stale or out of sync with server rules; verify from server once
        stage = "server_recheck_get";
        const serverSnap = await readWineDocPreferServer(ref);
        if (!serverSnap.exists()) {
          stage = "create_missing_after_cache";
          const batch = writeBatch(db);
          batch.set(ref, {
            ...fields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
        } else {
          stage = "server_recheck_update";
          const serverData = serverSnap.data() as Record<string, unknown> | undefined;
          existingDiag = summarizeExistingWineDiag(serverData, id, uid, fields);
          await updateDoc(
            ref,
            buildWineUpdatePayload(serverData, mutableFields, fields.scannedAt, id)
          );
        }
      }
      void syncWineStockToPublishedCatalogs(uid, stockSyncPayload);
    } catch (error) {
      const diag = [
        `stage=${stage}`,
        `ownerMatch=${auth.currentUser?.uid === uid}`,
        `verified=${Boolean(auth.currentUser?.emailVerified)}`,
        existingDiag,
      ]
        .filter(Boolean)
        .join(",");
      const wrappedError =
        error instanceof Error
          ? new Error(`${error.message} [${diag}]`)
          : new Error(`${String(error)} [${diag}]`);
      handleFirestoreError(wrappedError, OperationType.UPDATE, path);
    }
  });
}

export interface BatchWinePriceUpdate {
  wineId: string;
  precio: number | null;
  fuentePrecio: string;
  priceHistory?: WinePriceHistoryEntry[];
  historialCambios?: WineChangeHistoryEntry[];
}

export async function batchUpdateWinePricesInFirestore(
  updates: BatchWinePriceUpdate[]
): Promise<number> {
  if (updates.length === 0) return 0;

  try {
    let committed = 0;
    for (let i = 0; i < updates.length; i += 400) {
      const chunk = updates.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const safeId = sanitizeFirestoreId(item.wineId, "wine");
        batch.update(doc(db, "wines", safeId), {
          precio: clampNumberOrNull(item.precio),
          fuentePrecio: clampString(item.fuentePrecio, 120),
          ...(Array.isArray(item.priceHistory)
            ? { priceHistory: normalizePriceHistoryForFirestore(item.priceHistory) }
            : {}),
          ...(Array.isArray(item.historialCambios)
            ? {
                historialCambios: normalizeChangeHistoryForFirestore(
                  item.historialCambios
                ),
              }
            : {}),
          updatedAt: serverTimestamp(),
        });
        committed++;
      }
      await batch.commit();
    }
    return committed;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, "wines");
  }
}

export interface BulkFirestoreWineSaveProgress {
  completed: number;
  total: number;
  batchIndex: number;
  totalBatches: number;
  label?: string;
  stage?: "preparing" | "committing" | "confirmed";
  inFlightCount?: number;
  committedIdsChunk?: string[];
}

export interface BulkFirestoreWineSaveResult {
  createdIds: string[];
  updatedIds: string[];
  failedIds: Array<{ id: string; nombre: string; reason: string }>;
}

export async function bulkSaveImportedWinesToFirestore(
  uid: string,
  creates: WineItem[],
  updates: WineItem[],
  onProgress?: (progress: BulkFirestoreWineSaveProgress) => void
): Promise<BulkFirestoreWineSaveResult> {
  const total = creates.length + updates.length;
  if (total === 0) {
    return { createdIds: [], updatedIds: [], failedIds: [] };
  }

  onProgress?.({
    completed: 0,
    total,
    batchIndex: 0,
    totalBatches: Math.max(1, Math.ceil(total / 100)),
    stage: "preparing",
    inFlightCount: Math.min(100, total),
    label: `Preparando ${total} artículos para guardado masivo...`,
  });

  // 1. Fetch existing documents once ONLY if there are updates (preserves server createdAt and cleans legacy keys)
  const existingMap = new Map<string, Record<string, unknown>>();
  if (updates.length > 0) {
    const existingSnap = await getDocs(
      query(collection(db, "wines"), where("ownerId", "==", uid))
    );
    for (const d of existingSnap.docs) {
      existingMap.set(d.id, d.data() as Record<string, unknown>);
    }
  }

  type BulkOp = {
    kind: "create" | "update";
    opType: "set" | "update";
    id: string;
    nombre: string;
    payload: Record<string, unknown>;
    stockPayload?: {
      wineId: string;
      stock: number;
      outOfStock: boolean;
      variants?: WineVariant[];
    };
  };

  const ops: BulkOp[] = [];

  for (let i = 0; i < creates.length; i++) {
    const w = creates[i];
    const { id, fields } = await normalizeWinePayload(uid, w);
    ops.push({
      kind: "create",
      opType: "set",
      id,
      nombre: String(fields.nombre || w.nombre || "Artículo"),
      payload: {
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (let i = 0; i < updates.length; i++) {
    const w = updates[i];
    const { id, fields } = await normalizeWinePayload(uid, w);
    const existingData = existingMap.get(id);
    const stockPayload = {
      wineId: id,
      stock: Number(fields.cantidad ?? 0),
      outOfStock: Boolean(fields.outOfStock),
      variants: Array.isArray(fields.variants)
        ? (fields.variants as WineVariant[])
        : undefined,
    };

    if (!existingData) {
      ops.push({
        kind: "update",
        opType: "set",
        id,
        nombre: String(fields.nombre || w.nombre || "Artículo"),
        payload: {
          ...fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        stockPayload,
      });
    } else {
      const {
        id: _id,
        ownerId: _ownerId,
        scannedAt: _scannedAt,
        ...mutableFields
      } = fields;
      ops.push({
        kind: "update",
        opType: "update",
        id,
        nombre: String(fields.nombre || w.nombre || "Artículo"),
        payload: buildWineUpdatePayload(existingData, mutableFields, fields.scannedAt, id),
        stockPayload,
      });
    }
  }

  const CHUNK_SIZE = 100;
  const totalBatches = Math.max(1, Math.ceil(ops.length / CHUNK_SIZE));
  const createdIds: string[] = [];
  const updatedIds: string[] = [];
  const failedIds: Array<{ id: string; nombre: string; reason: string }> = [];
  const stockSyncPayloads: Array<{
    wineId: string;
    stock: number;
    outOfStock: boolean;
    variants?: WineVariant[];
  }> = [];

  let completed = 0;

  for (let bIdx = 0; bIdx < totalBatches; bIdx++) {
    const chunk = ops.slice(bIdx * CHUNK_SIZE, (bIdx + 1) * CHUNK_SIZE);
    onProgress?.({
      completed,
      total: ops.length,
      batchIndex: bIdx + 1,
      totalBatches,
      stage: "committing",
      inFlightCount: chunk.length,
      label: `Confirmando escritura en nube — lote ${bIdx + 1} de ${totalBatches} (${chunk.length} ítems en envío)...`,
    });

    try {
      const batch = writeBatch(db);
      for (const op of chunk) {
        const ref = doc(db, "wines", op.id);
        if (op.opType === "set") {
          batch.set(ref, op.payload);
        } else {
          batch.update(ref, op.payload);
        }
      }
      await batch.commit();

      const committedIdsChunk: string[] = [];
      for (const op of chunk) {
        if (op.kind === "create") createdIds.push(op.id);
        else updatedIds.push(op.id);
        if (op.stockPayload) stockSyncPayloads.push(op.stockPayload);
        committedIdsChunk.push(op.id);
      }
      completed += chunk.length;
      onProgress?.({
        completed,
        total: ops.length,
        batchIndex: bIdx + 1,
        totalBatches,
        stage: "confirmed",
        committedIdsChunk,
        label: `Lote ${bIdx + 1} de ${totalBatches} confirmado (${completed}/${ops.length} guardados).`,
      });
    } catch (chunkErr) {
      if (isFirestoreOfflineError(chunkErr) || isFirestoreQuotaError(chunkErr)) {
        throw chunkErr;
      }
      // Fallback for a single bad doc in this batch: commit each item cleanly to isolate failures
      const fallbackCommittedIds: string[] = [];
      for (const op of chunk) {
        try {
          const ref = doc(db, "wines", op.id);
          const singleBatch = writeBatch(db);
          if (op.opType === "set") {
            singleBatch.set(ref, op.payload);
          } else {
            singleBatch.update(ref, op.payload);
          }
          await singleBatch.commit();
          if (op.kind === "create") createdIds.push(op.id);
          else updatedIds.push(op.id);
          if (op.stockPayload) stockSyncPayloads.push(op.stockPayload);
          fallbackCommittedIds.push(op.id);
        } catch (singleErr) {
          failedIds.push({
            id: op.id,
            nombre: op.nombre,
            reason:
              singleErr instanceof Error
                ? singleErr.message.slice(0, 140)
                : "Error de validación al guardar en la nube",
          });
        } finally {
          completed += 1;
        }
      }
      onProgress?.({
        completed,
        total: ops.length,
        batchIndex: bIdx + 1,
        totalBatches,
        stage: "confirmed",
        committedIdsChunk: fallbackCommittedIds,
        label: `Lote ${bIdx + 1} de ${totalBatches} procesado (${completed}/${ops.length}).`,
      });
    }
  }

  onProgress?.({
    completed: ops.length,
    total: ops.length,
    batchIndex: totalBatches,
    totalBatches,
    stage: "confirmed",
    label: "Guardado finalizado.",
  });

  if (stockSyncPayloads.length > 0) {
    void syncWineStockToPublishedCatalogs(uid, stockSyncPayloads);
  }

  return { createdIds, updatedIds, failedIds };
}

export interface WineStockBatchUpdateItem {
  wineId: string;
  nextCantidad: number;
  nextOutOfStock: boolean;
}

export async function bulkUpdateWineStocksInFirestore(
  uid: string,
  updates: WineStockBatchUpdateItem[]
): Promise<{ updatedIds: string[]; failedIds: string[] }> {
  if (!uid || updates.length === 0) {
    return { updatedIds: [], failedIds: [] };
  }

  const deduped = new Map<string, { safeId: string; nextCantidad: number; nextOutOfStock: boolean }>();
  for (const u of updates) {
    const safeId = sanitizeFirestoreId(u.wineId, "wine");
    const safeCant = Math.min(100_000, Math.max(0, Math.round(Number(u.nextCantidad) || 0)));
    deduped.set(safeId, {
      safeId,
      nextCantidad: safeCant,
      nextOutOfStock: safeCant <= 0 ? true : Boolean(u.nextOutOfStock),
    });
  }

  const normalized = Array.from(deduped.values());
  const CHUNK_SIZE = 250;
  const updatedIds: string[] = [];
  const failedIds: string[] = [];
  const catalogSyncEntries: CatalogStockSyncEntry[] = [];

  for (let i = 0; i < normalized.length; i += CHUNK_SIZE) {
    const chunk = normalized.slice(i, i + CHUNK_SIZE);
    try {
      const batch = writeBatch(db);
      for (const item of chunk) {
        batch.update(doc(db, "wines", item.safeId), {
          cantidad: item.nextCantidad,
          outOfStock: item.nextOutOfStock,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      for (const item of chunk) {
        updatedIds.push(item.safeId);
        catalogSyncEntries.push({
          wineId: item.safeId,
          stock: item.nextCantidad,
          outOfStock: item.nextOutOfStock,
        });
      }
    } catch (chunkErr) {
      if (isFirestoreOfflineError(chunkErr) || isFirestoreQuotaError(chunkErr)) {
        throw chunkErr;
      }
      for (const item of chunk) {
        try {
          const singleBatch = writeBatch(db);
          singleBatch.update(doc(db, "wines", item.safeId), {
            cantidad: item.nextCantidad,
            outOfStock: item.nextOutOfStock,
            updatedAt: serverTimestamp(),
          });
          await singleBatch.commit();
          updatedIds.push(item.safeId);
          catalogSyncEntries.push({
            wineId: item.safeId,
            stock: item.nextCantidad,
            outOfStock: item.nextOutOfStock,
          });
        } catch {
          failedIds.push(item.safeId);
        }
      }
    }
  }

  if (catalogSyncEntries.length > 0) {
    void syncWineStockToPublishedCatalogs(uid, catalogSyncEntries);
  }

  return { updatedIds, failedIds };
}

export async function deleteWineInFirestore(
  wineId: string,
  listIdsContainingWine: string[]
): Promise<void> {
  const safeId = sanitizeFirestoreId(wineId, "wine");
  return enqueueWineWrite(safeId, async () => {
    const path = `wines/${safeId}`;
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, "wines", safeId));
      for (const listId of listIdsContainingWine) {
        batch.delete(doc(db, "wineLists", listId, "entries", safeId));
      }
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  });
}

export async function clearAllWinesInFirestore(
  wines: WineItem[],
  lists: CustomWineList[]
): Promise<void> {
  const ops: Array<{ type: "wine" | "entry"; wineId: string; listId?: string }> = [];
  for (const l of lists) {
    for (const wineId of l.wineIds) {
      ops.push({ type: "entry", listId: l.id, wineId });
    }
  }
  for (const w of wines) {
    ops.push({ type: "wine", wineId: w.id });
  }

  try {
    for (let i = 0; i < ops.length; i += 400) {
      const chunk = ops.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const op of chunk) {
        if (op.type === "entry" && op.listId) {
          batch.delete(doc(db, "wineLists", op.listId, "entries", op.wineId));
        } else {
          batch.delete(doc(db, "wines", op.wineId));
        }
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, "wines");
  }
}

export async function migrateLocalWinesToFirestore(
  uid: string,
  localWines: WineItem[]
): Promise<number> {
  if (localWines.length === 0) return 0;
  try {
    const existingSnap = await getDocs(query(collection(db, "wines"), where("ownerId", "==", uid)));
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));
    const missing = localWines.filter((w) => !existingIds.has(sanitizeFirestoreId(w.id, "wine")));
    if (missing.length === 0) return 0;

    let migrated = 0;
    for (let i = 0; i < missing.length; i += 150) {
      const chunk = missing.slice(i, i + 150);
      const batch = writeBatch(db);
      for (const wine of chunk) {
        const { id, fields } = await normalizeWinePayload(uid, wine);
        batch.set(doc(db, "wines", id), {
          ...fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        migrated++;
      }
      await batch.commit();
    }
    return migrated;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, "wines");
  }
}

// ============================================================
// Custom Curated Product Lists (wineLists + entries subcollection)
// ============================================================

export async function fetchWineListEntries(
  uid: string,
  listId: string
): Promise<string[]> {
  const safeListId = sanitizeFirestoreId(listId, "lst");
  const entryPath = `wineLists/${safeListId}/entries`;
  try {
    const snap = await getDocs(
      query(collection(db, entryPath), where("ownerId", "==", uid), limit(2000))
    );
    return snap.docs.map((e) => e.id);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, entryPath);
  }
}

export function subscribeUserWineLists(
  uid: string,
  onLists: (lists: CustomWineList[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "wineLists";
  const listsQuery = query(collection(db, path), where("ownerId", "==", uid), limit(100));
  const listHeaders = new Map<string, Omit<CustomWineList, "wineIds">>();
  const listEntries = new Map<string, string[]>();
  let disposed = false;

  const emit = () => {
    if (disposed) return;
    const merged: CustomWineList[] = Array.from(listHeaders.values()).map((h) => ({
      ...h,
      wineIds: listEntries.get(h.id) ?? [],
    }));
    merged.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    onLists(merged);
  };

  const unsubRoot = subscribeResilientQuery(
    listsQuery,
    (snapshot) => {
      const currentIds = new Set<string>();
      const idsToRefresh: string[] = [];

      for (const docSnap of snapshot.docs) {
        const data = docSnap.data() as Record<string, unknown>;
        const listId = docSnap.id;
        currentIds.add(listId);

        listHeaders.set(listId, {
          id: listId,
          name: String(data.name || "Listado"),
          description: String(data.description || ""),
          createdAt: timestampToIso(data.createdAt),
          updatedAt: timestampToIso(data.updatedAt),
        });
        if (!listEntries.has(listId)) {
          idsToRefresh.push(listId);
        }
      }

      for (const oldId of Array.from(listHeaders.keys())) {
        if (!currentIds.has(oldId)) {
          listHeaders.delete(oldId);
          listEntries.delete(oldId);
        }
      }

      emit();

      if (idsToRefresh.length > 0) {
        void Promise.all(
          idsToRefresh.map(async (listId) => {
            try {
              const entryPath = `wineLists/${listId}/entries`;
              const entrySnap = await getDocs(
                query(collection(db, entryPath), where("ownerId", "==", uid), limit(2000))
              );
              if (!disposed && listHeaders.has(listId)) {
                listEntries.set(
                  listId,
                  entrySnap.docs.map((e) => e.id)
                );
              }
            } catch {
              // Keep existing cached entries if a single list fetch fails
            }
          })
        ).then(() => {
          emit();
        });
      }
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

  return () => {
    disposed = true;
    unsubRoot();
  };
}

export async function createCustomWineList(
  uid: string,
  input: { name: string; description?: string; wineIds: string[] }
): Promise<CustomWineList> {
  const listId = `lst_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const name = clampString(input.name, 80) || "Nuevo listado";
  const description = clampString(input.description || "", 300);
  const uniqueWineIds = Array.from(
    new Set(input.wineIds.map((id) => sanitizeFirestoreId(id, "wine")))
  );
  const path = `wineLists/${listId}`;

  try {
    // First batch creates the list header + up to 350 entries atomically
    const firstChunk = uniqueWineIds.slice(0, 350);
    const firstBatch = writeBatch(db);
    firstBatch.set(doc(db, "wineLists", listId), {
      id: listId,
      ownerId: uid,
      name,
      description,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    for (const wineId of firstChunk) {
      firstBatch.set(doc(db, "wineLists", listId, "entries", wineId), {
        listId,
        wineId,
        ownerId: uid,
        addedAt: serverTimestamp(),
      });
    }
    await firstBatch.commit();

    for (let i = 350; i < uniqueWineIds.length; i += 400) {
      const chunk = uniqueWineIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const wineId of chunk) {
        batch.set(doc(db, "wineLists", listId, "entries", wineId), {
          listId,
          wineId,
          ownerId: uid,
          addedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    const nowIso = new Date().toISOString();
    return {
      id: listId,
      name,
      description,
      wineIds: uniqueWineIds,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCustomWineListMetadata(
  listId: string,
  input: { name: string; description?: string }
): Promise<void> {
  const safeId = sanitizeFirestoreId(listId, "lst");
  const path = `wineLists/${safeId}`;
  try {
    await updateDoc(doc(db, "wineLists", safeId), {
      name: clampString(input.name, 80) || "Listado",
      description: clampString(input.description || "", 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setCustomWineListProducts(
  uid: string,
  listId: string,
  nextWineIds: string[],
  currentWineIds: string[]
): Promise<void> {
  const safeListId = sanitizeFirestoreId(listId, "lst");
  const path = `wineLists/${safeListId}/entries`;
  const currentSet = new Set(currentWineIds);
  const nextSet = new Set(nextWineIds.map((id) => sanitizeFirestoreId(id, "wine")));

  const toAdd = Array.from(nextSet).filter((id) => !currentSet.has(id));
  const toRemove = Array.from(currentSet).filter((id) => !nextSet.has(id));

  try {
    const ops: Array<{ op: "add" | "del"; wineId: string }> = [
      ...toAdd.map((wineId) => ({ op: "add" as const, wineId })),
      ...toRemove.map((wineId) => ({ op: "del" as const, wineId })),
    ];

    for (let i = 0; i < ops.length; i += 400) {
      const chunk = ops.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const entryRef = doc(db, "wineLists", safeListId, "entries", item.wineId);
        if (item.op === "add") {
          batch.set(entryRef, {
            listId: safeListId,
            wineId: item.wineId,
            ownerId: uid,
            addedAt: serverTimestamp(),
          });
        } else {
          batch.delete(entryRef);
        }
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function addWinesToCustomList(
  uid: string,
  listId: string,
  wineIdsToAdd: string[],
  existingWineIds: string[]
): Promise<number> {
  const safeListId = sanitizeFirestoreId(listId, "lst");
  const existingSet = new Set(existingWineIds);
  const missing = Array.from(
    new Set(wineIdsToAdd.map((id) => sanitizeFirestoreId(id, "wine")))
  ).filter((id) => !existingSet.has(id));

  if (missing.length === 0) return 0;

  try {
    for (let i = 0; i < missing.length; i += 400) {
      const chunk = missing.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const wineId of chunk) {
        batch.set(doc(db, "wineLists", safeListId, "entries", wineId), {
          listId: safeListId,
          wineId,
          ownerId: uid,
          addedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return missing.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `wineLists/${safeListId}/entries`);
  }
}

export async function removeWineFromCustomList(listId: string, wineId: string): Promise<void> {
  const safeListId = sanitizeFirestoreId(listId, "lst");
  const safeWineId = sanitizeFirestoreId(wineId, "wine");
  const path = `wineLists/${safeListId}/entries/${safeWineId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "wineLists", safeListId, "entries", safeWineId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteCustomWineList(listId: string, memberWineIds: string[]): Promise<void> {
  const safeListId = sanitizeFirestoreId(listId, "lst");
  const path = `wineLists/${safeListId}`;
  try {
    for (let i = 0; i < memberWineIds.length; i += 400) {
      const chunk = memberWineIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const wineId of chunk) {
        batch.delete(doc(db, "wineLists", safeListId, "entries", wineId));
      }
      if (i + 400 >= memberWineIds.length) {
        batch.delete(doc(db, "wineLists", safeListId));
      }
      await batch.commit();
    }
    if (memberWineIds.length === 0) {
      const batch = writeBatch(db);
      batch.delete(doc(db, "wineLists", safeListId));
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================
// Cloud Backup Snapshots & Non-Destructive Restore Verification
// ============================================================

function computeBackupChecksum(wines: WineItem[], lists: CustomWineList[]): string {
  const canonical = [
    ...wines
      .map((w) => `${w.id}:${w.nombre}:${w.cantidad}:${w.precio ?? "null"}`)
      .sort(),
    ...lists
      .map((l) => `${l.id}:${l.name}:${[...l.wineIds].sort().join(",")}`)
      .sort(),
  ].join("|");

  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i++) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a_${(hash >>> 0).toString(16)}_${wines.length}_${lists.length}`;
}

export function subscribeUserBackups(
  uid: string,
  onData: (backups: BackupSnapshotSummary[]) => void,
  onError?: (err: Error) => void,
  maxItems = 30
): Unsubscribe {
  const path = "backups";
  const safeLimit = Math.max(5, Math.min(100, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, path),
    where("ownerId", "==", uid),
    orderBy("createdAt", "desc"),
    limit(safeLimit)
  );
  const fallbackQ = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
    (snapshot) => {
      const list: BackupSnapshotSummary[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          label: String(data.label || "Respaldo"),
          source: data.source === "auto" ? "auto" : "manual",
          status: data.status === "verified" ? "verified" : "completed",
          wineCount: Number(data.wineCount || 0),
          listCount: Number(data.listCount || 0),
          entryCount: Number(data.entryCount || 0),
          totalBottles: Number(data.totalBottles || 0),
          checksum: String(data.checksum || ""),
          createdAt: timestampToIso(data.createdAt),
          verifiedAt: data.verifiedAt ? timestampToIso(data.verifiedAt) : null,
        };
      });
      list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      onData(list);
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

export async function createCloudBackupSnapshot(
  uid: string,
  wines: WineItem[],
  lists: CustomWineList[],
  source: "manual" | "auto" = "manual",
  customLabel?: string
): Promise<BackupSnapshotSummary> {
  const backupId = `bkp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const path = `backups/${backupId}`;
  const totalBottles = wines.reduce((acc, w) => acc + Math.max(1, Math.round(w.cantidad || 1)), 0);
  const entryCount = lists.reduce((acc, l) => acc + l.wineIds.length, 0);
  const checksum = computeBackupChecksum(wines, lists);
  const label = clampString(
    customLabel || `Copia ${new Date().toLocaleString("es-AR")}`,
    120
  );

  const records: Array<Record<string, unknown>> = [];

  for (const w of wines) {
    const recId = sanitizeFirestoreId(`w_${w.id}`, "w");
    records.push({
      id: recId,
      backupId,
      ownerId: uid,
      kind: "wine",
      refId: sanitizeFirestoreId(w.id, "wine"),
      nombre: clampString(w.nombre, 200),
      bodega: clampString(w.bodega, 150),
      varietal: clampString(w.varietal, 120),
      tipo: clampString(w.tipo, 40),
      cosecha: clampString(w.cosecha, 32),
      region: clampString(w.region, 150),
      volumen: clampString(w.volumen, 40),
      precio: clampNumberOrNull(w.precio),
      cantidad: Math.min(100_000, Math.max(0, Math.round(Number(w.cantidad) || 0))),
      fuentePrecio: clampString(w.fuentePrecio, 120),
      productoUrl: clampString(w.productoUrl, 1000),
      notas: clampString(w.notas, 1000),
      storeImageUrl: clampString(w.storeImageUrl, 1000),
      listName: "",
      listDescription: "",
      listId: "",
      wineId: "",
    });
  }

  for (const l of lists) {
    const recId = sanitizeFirestoreId(`l_${l.id}`, "l");
    records.push({
      id: recId,
      backupId,
      ownerId: uid,
      kind: "list",
      refId: sanitizeFirestoreId(l.id, "lst"),
      nombre: "",
      bodega: "",
      varietal: "",
      tipo: "",
      cosecha: "",
      region: "",
      volumen: "",
      precio: null,
      cantidad: 0,
      fuentePrecio: "",
      productoUrl: "",
      notas: "",
      storeImageUrl: "",
      listName: clampString(l.name, 80),
      listDescription: clampString(l.description, 300),
      listId: sanitizeFirestoreId(l.id, "lst"),
      wineId: "",
    });

    for (const wineId of l.wineIds) {
      const eId = sanitizeFirestoreId(`e_${l.id}_${wineId}`, "e");
      records.push({
        id: eId,
        backupId,
        ownerId: uid,
        kind: "list_entry",
        refId: eId,
        nombre: "",
        bodega: "",
        varietal: "",
        tipo: "",
        cosecha: "",
        region: "",
        volumen: "",
        precio: null,
        cantidad: 0,
        fuentePrecio: "",
        productoUrl: "",
        notas: "",
        storeImageUrl: "",
        listName: "",
        listDescription: "",
        listId: sanitizeFirestoreId(l.id, "lst"),
        wineId: sanitizeFirestoreId(wineId, "wine"),
      });
    }
  }

  try {
    const firstRecords = records.slice(0, 350);
    const firstBatch = writeBatch(db);
    firstBatch.set(doc(db, "backups", backupId), {
      id: backupId,
      ownerId: uid,
      label,
      source,
      status: "completed",
      wineCount: wines.length,
      listCount: lists.length,
      entryCount,
      totalBottles,
      checksum,
      createdAt: serverTimestamp(),
      verifiedAt: null,
    });
    for (const rec of firstRecords) {
      firstBatch.set(doc(db, "backups", backupId, "records", String(rec.id)), {
        ...rec,
        createdAt: serverTimestamp(),
      });
    }
    await firstBatch.commit();

    for (let i = 350; i < records.length; i += 400) {
      const chunk = records.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const rec of chunk) {
        batch.set(doc(db, "backups", backupId, "records", String(rec.id)), {
          ...rec,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    return {
      id: backupId,
      label,
      source,
      status: "completed",
      wineCount: wines.length,
      listCount: lists.length,
      entryCount,
      totalBottles,
      checksum,
      createdAt: new Date().toISOString(),
      verifiedAt: null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function verifyCloudBackupInSandbox(
  uid: string,
  backupId: string
): Promise<BackupVerificationReport> {
  const safeId = sanitizeFirestoreId(backupId, "bkp");
  const headerPath = `backups/${safeId}`;
  try {
    const headerSnap = await getDoc(doc(db, "backups", safeId));
    if (!headerSnap.exists()) {
      throw new Error("La copia de seguridad seleccionada no existe.");
    }
    const header = headerSnap.data() as Record<string, unknown>;
    const recordsSnap = await getDocs(
      query(collection(db, "backups", safeId, "records"), where("ownerId", "==", uid))
    );

    const wineIds = new Set<string>();
    const listIds = new Set<string>();
    const entries: Array<{ listId: string; wineId: string }> = [];

    for (const r of recordsSnap.docs) {
      const d = r.data() as Record<string, unknown>;
      if (d.kind === "wine") wineIds.add(String(d.refId));
      else if (d.kind === "list") listIds.add(String(d.refId));
      else if (d.kind === "list_entry") {
        entries.push({ listId: String(d.listId), wineId: String(d.wineId) });
      }
    }

    const orphanEntries = entries.filter(
      (e) => !listIds.has(e.listId) || !wineIds.has(e.wineId)
    ).length;

    const expectedWines = Number(header.wineCount || 0);
    const expectedLists = Number(header.listCount || 0);
    const expectedEntries = Number(header.entryCount || 0);

    const ok =
      wineIds.size === expectedWines &&
      listIds.size === expectedLists &&
      entries.length === expectedEntries &&
      orphanEntries === 0;

    if (ok && header.status === "completed") {
      await updateDoc(doc(db, "backups", safeId), {
        status: "verified",
        verifiedAt: serverTimestamp(),
      });
    }

    return {
      backupId: safeId,
      verifiedAt: new Date().toISOString(),
      ok,
      expectedWines,
      foundWines: wineIds.size,
      expectedLists,
      foundLists: listIds.size,
      expectedEntries,
      foundEntries: entries.length,
      orphanEntries,
      details: ok
        ? "Prueba de restauración en sandbox aprobada: todos los vinos, listados y relaciones coinciden sin errores."
        : "Se detectaron diferencias entre el encabezado del respaldo y los registros recuperados.",
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, headerPath);
  }
}

export async function restoreMissingFromCloudBackup(
  uid: string,
  backupId: string,
  existingWines: WineItem[],
  existingLists: CustomWineList[]
): Promise<{ restoredWines: number; restoredLists: number; restoredEntries: number }> {
  const safeId = sanitizeFirestoreId(backupId, "bkp");
  const path = `backups/${safeId}/records`;
  try {
    const recordsSnap = await getDocs(
      query(collection(db, path), where("ownerId", "==", uid))
    );
    const existingWineIds = new Set(existingWines.map((w) => w.id));
    const existingListMap = new Map(existingLists.map((l) => [l.id, new Set(l.wineIds)]));

    let restoredWines = 0;
    let restoredLists = 0;
    let restoredEntries = 0;

    const wineDocs: Array<Record<string, unknown>> = [];
    const listDocs: Array<Record<string, unknown>> = [];
    const entryDocs: Array<Record<string, unknown>> = [];

    for (const r of recordsSnap.docs) {
      const d = r.data() as Record<string, unknown>;
      if (d.kind === "wine") wineDocs.push(d);
      else if (d.kind === "list") listDocs.push(d);
      else if (d.kind === "list_entry") entryDocs.push(d);
    }

    type RestoreOp =
      | { kind: "wine"; refId: string; payload: Record<string, unknown> }
      | { kind: "list"; refId: string; payload: Record<string, unknown> }
      | { kind: "entry"; listId: string; wineId: string; payload: Record<string, unknown> };

    const pendingOps: RestoreOp[] = [];

    for (const w of wineDocs) {
      const wid = String(w.refId);
      if (existingWineIds.has(wid)) continue;
      const safeTipo = sanitizeArticleCategory(w.tipo, "Tinto");
      pendingOps.push({
        kind: "wine",
        refId: wid,
        payload: {
          id: wid,
          ownerId: uid,
          nombre: clampString(w.nombre, 200) || "Producto restaurado",
          bodega: clampString(w.bodega, 150),
          varietal: clampString(w.varietal, 120),
          tipo: safeTipo,
          cosecha: clampString(w.cosecha, 32),
          region: clampString(w.region, 150),
          volumen: clampString(w.volumen, 40) || "750 ml",
          precio: clampNumberOrNull(w.precio),
          precioEtiqueta: null,
          cantidad: Math.min(100_000, Math.max(1, Math.round(Number(w.cantidad) || 1))),
          fuentePrecio: clampString(w.fuentePrecio, 120),
          productoUrl: clampString(w.productoUrl, 1000),
          notas: clampString(w.notas, 1000),
          scannedImageDataUrl: "",
          storeImageDataUrl: "",
          storeImageUrl: clampString(w.storeImageUrl, 1000),
          activeImage: "scanned",
          scannedAt: new Date().toISOString(),
          enriched: Boolean(w.storeImageUrl || w.precio !== null),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
      existingWineIds.add(wid);
      restoredWines++;
    }

    for (const l of listDocs) {
      const lid = String(l.refId);
      if (existingListMap.has(lid)) continue;
      pendingOps.push({
        kind: "list",
        refId: lid,
        payload: {
          id: lid,
          ownerId: uid,
          name: clampString(l.listName, 80) || "Listado restaurado",
          description: clampString(l.listDescription, 300),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
      existingListMap.set(lid, new Set());
      restoredLists++;
    }

    for (const e of entryDocs) {
      const lid = String(e.listId);
      const wid = String(e.wineId);
      const currentSet = existingListMap.get(lid);
      if (!currentSet || currentSet.has(wid) || !existingWineIds.has(wid)) continue;
      pendingOps.push({
        kind: "entry",
        listId: lid,
        wineId: wid,
        payload: {
          listId: lid,
          wineId: wid,
          ownerId: uid,
          addedAt: serverTimestamp(),
        },
      });
      currentSet.add(wid);
      restoredEntries++;
    }

    for (let i = 0; i < pendingOps.length; i += 350) {
      const chunk = pendingOps.slice(i, i + 350);
      const batch = writeBatch(db);
      for (const op of chunk) {
        if (op.kind === "wine") {
          batch.set(doc(db, "wines", op.refId), op.payload);
        } else if (op.kind === "list") {
          batch.set(doc(db, "wineLists", op.refId), op.payload);
        } else {
          batch.set(doc(db, "wineLists", op.listId, "entries", op.wineId), op.payload);
        }
      }
      await batch.commit();
    }

    return { restoredWines, restoredLists, restoredEntries };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function downloadLocalJsonBackup(wines: WineItem[], lists: CustomWineList[]): void {
  const payload = {
    app: "HERMELINDA / CavaScan",
    exportedAt: new Date().toISOString(),
    wineCount: wines.length,
    listCount: lists.length,
    wines,
    lists,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `hermelinda-respaldo-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

// ============================================================
// Public Storefront Catalog (/catalogo)
// ============================================================

export const DEFAULT_PUBLIC_CATALOG_ID = "hermelinda";
export const MAX_PUBLIC_CATALOGS_PER_OWNER = 2;
export const PUBLIC_STORE_NAME = "Hermelinda – Almacén de vinos";
export const DEFAULT_NTFY_TOPIC = "hermelinda-pedidos";
export const DEFAULT_WHATSAPP_NUMBER = "+5492235246855";

export function getSecondaryCatalogIdForOwner(uid: string): string {
  const cleanUid = sanitizeFirestoreId(uid, "owner").slice(0, 16);
  return `cat_${cleanUid}_2`;
}

export function getCatalogDisplaySlugSource(
  catalog?: Pick<Partial<PublicCatalogSummary>, "storeName" | "catalogLabel"> | null
): string {
  const baseName = catalog?.storeName?.trim() || PUBLIC_STORE_NAME;
  const label = catalog?.catalogLabel?.trim() || "";
  return label ? `${baseName} ${label}` : baseName;
}

export function slugifyStoreName(storeName?: string): string {
  const normalized = (storeName || PUBLIC_STORE_NAME)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return normalized || "catalogo";
}

export function sanitizeShortUrlAlias(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 30);
}

export function suggestAliasFromStoreName(storeName?: string): string {
  const words = (storeName || PUBLIC_STORE_NAME)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w && !["de", "del", "la", "el", "los", "las", "y"].includes(w));

  const fullThree = words.slice(0, 3).join("_");
  if (fullThree.length >= 5 && fullThree.length <= 16) return fullThree;

  if (words.length >= 2) {
    const firstLast = `${words[0]}_${words[words.length - 1]}`.slice(0, 16);
    if (firstLast.length >= 5) return firstLast;
  }

  const candidate = fullThree.slice(0, 28);
  if (candidate.length >= 5) return candidate;
  const fallback = `${candidate || "hermelinda"}_vinos`.slice(0, 16);
  return fallback;
}

export function getShareableAppOrigin(): string {
  if (typeof window === "undefined") return "";
  const origin = window.location.origin;
  if (window.location.hostname.startsWith("ais-dev-")) {
    return origin.replace("https://ais-dev-", "https://ais-pre-");
  }
  return origin;
}

export function getCatalogPublicPath(
  catalogId: string,
  storeName = PUBLIC_STORE_NAME
): string {
  const safeId = sanitizeFirestoreId(catalogId, DEFAULT_PUBLIC_CATALOG_ID);
  const slug = slugifyStoreName(storeName);
  if (safeId === DEFAULT_PUBLIC_CATALOG_ID) return `/${slug}`;
  return `/${slug}?c=${encodeURIComponent(safeId)}`;
}

function sanitizeNtfyTopicInput(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, "");
  return cleaned.slice(0, 80);
}

function sanitizeWhatsAppInput(raw: string): string {
  return raw.trim().replace(/[^+0-9\s()-]/g, "").slice(0, 25);
}

function sanitizeShortUrlInput(raw?: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  if (!/^https:\/\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9_-]+$/.test(trimmed)) {
    throw new Error("El enlace corto debe tener un formato https:// válido.");
  }
  return trimmed.slice(0, 256);
}

function sanitizeHttpUrlInput(
  raw: string | undefined,
  errorMsg: string,
  maxLen: number
): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  if (/[\r\n]/.test(trimmed) || trimmed.length > maxLen) {
    throw new Error(errorMsg);
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(errorMsg);
    }
  } catch {
    throw new Error(errorMsg);
  }
  return trimmed.slice(0, maxLen);
}

export function normalizeInstagramUrlInput(raw?: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  if (/[\r\n]/.test(trimmed)) {
    throw new Error("El enlace de Instagram no es válido.");
  }
  if (trimmed.startsWith("@") || /^[a-zA-Z0-9._]{1,60}$/.test(trimmed)) {
    const handle = trimmed.replace(/^@+/, "").trim();
    if (!handle || !/^[a-zA-Z0-9._]+$/.test(handle)) {
      throw new Error(
        "Ingresá un usuario de Instagram válido (ej. @mi_comercio) o la URL completa."
      );
    }
    const url = `https://instagram.com/${handle}`;
    if (url.length > 300) {
      throw new Error("El enlace de Instagram es demasiado largo.");
    }
    return url;
  }
  const withProtocol = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^(www\.)?(instagram\.com|instagr\.am)\//i.test(trimmed)
      ? `https://${trimmed}`
      : trimmed;
  return sanitizeHttpUrlInput(
    withProtocol,
    "El enlace de Instagram debe ser un usuario (@mi_comercio) o una URL válida (https://instagram.com/...).",
    300
  );
}

async function sanitizeLogoDataUrlInput(raw?: string): Promise<string> {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  const compressed = await compressDataUrlForFirestore(trimmed, 140_000);
  if (
    !compressed ||
    compressed.length > 180_000 ||
    !/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(compressed)
  ) {
    throw new Error(
      "El archivo del logo es demasiado pesado o no tiene un formato de imagen válido (PNG, JPG o WEBP)."
    );
  }
  return compressed;
}

async function sanitizeBannerDataUrlInput(raw?: string): Promise<string> {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  const compressed = await compressDataUrlForFirestore(trimmed, 140_000);
  if (
    !compressed ||
    compressed.length > 180_000 ||
    !/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(compressed)
  ) {
    throw new Error(
      "La imagen de portada es demasiado pesada o no tiene un formato válido (PNG, JPG o WEBP)."
    );
  }
  return compressed;
}

function sanitizePriceTier(raw: unknown): PublicCatalogPriceTier {
  return raw === "wholesale" ? "wholesale" : "retail";
}

function sanitizeAccentTheme(raw: unknown): PublicCatalogAccentTheme {
  if (
    raw === "emerald" ||
    raw === "navy" ||
    raw === "charcoal" ||
    raw === "gold"
  ) {
    return raw;
  }
  return "burgundy";
}

function sanitizeCardLayout(raw: unknown): PublicCatalogCardLayout {
  return raw === "compact" ? "compact" : "grid";
}

function sanitizeMinOrderUnits(raw: unknown): number {
  if (raw === undefined || raw === null || raw === "") return 0;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error("Ingresá una cantidad mínima válida (0 o mayor).");
  }
  return Math.min(10_000, Math.round(num));
}

function sanitizeNonNegativeShippingAmount(raw: unknown, fieldLabel: string): number {
  if (raw === undefined || raw === null || raw === "") return 0;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`Ingresá un valor válido ($0 o mayor) para ${fieldLabel}.`);
  }
  return Math.min(1_000_000_000, Math.round(num * 100) / 100);
}

function parseShippingZonesFromDoc(raw: unknown): ShippingZone[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ShippingZone[] = [];
  for (let i = 0; i < raw.length && out.length < 50; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const name = clampString(row.name, 80);
    if (!name) continue;
    const id = sanitizeFirestoreId(
      typeof row.id === "string" && row.id ? row.id : `zone_${i + 1}`,
      "zone"
    );
    if (seen.has(id)) continue;
    seen.add(id);
    const rawCost = Number(row.cost);
    const cost =
      Number.isFinite(rawCost) && rawCost >= 0
        ? Math.min(1_000_000_000, Math.round(rawCost * 100) / 100)
        : 0;
    out.push({ id, name, cost });
  }
  return out;
}

function docToPublicCatalogSummary(
  id: string,
  data: Record<string, unknown>
): PublicCatalogSummary {
  const rawDefaultShipping = Number(data.defaultShippingCost);
  const defaultShippingCost =
    Number.isFinite(rawDefaultShipping) && rawDefaultShipping >= 0
      ? Math.min(1_000_000_000, Math.round(rawDefaultShipping * 100) / 100)
      : 0;
  const rawFreeThreshold = Number(data.freeShippingThreshold);
  const freeShippingThreshold =
    Number.isFinite(rawFreeThreshold) && rawFreeThreshold >= 0
      ? Math.min(1_000_000_000, Math.round(rawFreeThreshold * 100) / 100)
      : 0;
  const rawMinAmount = Number(data.minOrderAmount);
  const minOrderAmount =
    Number.isFinite(rawMinAmount) && rawMinAmount >= 0
      ? Math.min(1_000_000_000, Math.round(rawMinAmount * 100) / 100)
      : 0;
  const rawMinUnits = Number(data.minOrderUnits);
  const minOrderUnits =
    Number.isFinite(rawMinUnits) && rawMinUnits >= 0
      ? Math.min(10_000, Math.round(rawMinUnits))
      : 0;

  return {
    catalogId: id,
    ownerId: typeof data.ownerId === "string" ? data.ownerId : undefined,
    catalogLabel: typeof data.catalogLabel === "string" ? data.catalogLabel : "",
    priceTier: sanitizePriceTier(data.priceTier),
    storeName: String(data.storeName || PUBLIC_STORE_NAME),
    heroBadge: typeof data.heroBadge === "string" ? data.heroBadge : "",
    heroSubtitle: typeof data.heroSubtitle === "string" ? data.heroSubtitle : "",
    bannerDataUrl: typeof data.bannerDataUrl === "string" ? data.bannerDataUrl : "",
    accentTheme: sanitizeAccentTheme(data.accentTheme),
    cardLayout: sanitizeCardLayout(data.cardLayout),
    showOutOfStock: data.showOutOfStock !== false,
    showStockQty: data.showStockQty !== false,
    applyPromotions: data.applyPromotions !== false,
    minOrderAmount,
    minOrderUnits,
    ntfyTopic: String(data.ntfyTopic || DEFAULT_NTFY_TOPIC),
    whatsappNumber: String(data.whatsappNumber || DEFAULT_WHATSAPP_NUMBER),
    shortUrl: typeof data.shortUrl === "string" ? data.shortUrl : "",
    shortUrlAlias: typeof data.shortUrlAlias === "string" ? data.shortUrlAlias : "",
    logoDataUrl: typeof data.logoDataUrl === "string" ? data.logoDataUrl : "",
    logoUrl: typeof data.logoUrl === "string" ? data.logoUrl : "",
    storeAddress: typeof data.storeAddress === "string" ? data.storeAddress : "",
    googleMapsUrl: typeof data.googleMapsUrl === "string" ? data.googleMapsUrl : "",
    instagramUrl: typeof data.instagramUrl === "string" ? data.instagramUrl : "",
    storeInfoText: typeof data.storeInfoText === "string" ? data.storeInfoText : "",
    defaultShippingCost,
    freeShippingEnabled: Boolean(data.freeShippingEnabled),
    freeShippingThreshold,
    shippingZones: parseShippingZonesFromDoc(data.shippingZones),
    sourceListId: String(data.sourceListId || "all"),
    sourceListName: String(data.sourceListName || "Inventario completo"),
    itemCount: Number(data.itemCount || 0),
    published: Boolean(data.published),
    publishedAt: timestampToIso(data.publishedAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

function sortOwnerPublicCatalogs(docs: PublicCatalogSummary[]): PublicCatalogSummary[] {
  return [...docs].sort((a, b) => {
    if (a.catalogId === DEFAULT_PUBLIC_CATALOG_ID && b.catalogId !== DEFAULT_PUBLIC_CATALOG_ID) {
      return -1;
    }
    if (b.catalogId === DEFAULT_PUBLIC_CATALOG_ID && a.catalogId !== DEFAULT_PUBLIC_CATALOG_ID) {
      return 1;
    }
    const aSecondary = a.catalogId.endsWith("_2") ? 1 : 0;
    const bSecondary = b.catalogId.endsWith("_2") ? 1 : 0;
    if (aSecondary !== bSecondary) return aSecondary - bSecondary;
    const aMs = Date.parse(a.publishedAt || "") || 0;
    const bMs = Date.parse(b.publishedAt || "") || 0;
    if (aMs !== bMs) return aMs - bMs;
    return a.catalogId.localeCompare(b.catalogId);
  });
}

export function subscribeUserPublicCatalogs(
  uid: string,
  onData: (catalogs: PublicCatalogSummary[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "publicCatalogs";
  const q = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeResilientQuery(
    q,
    (snapshot) => {
      if (snapshot.empty) {
        notePublishedCatalogIdsForOwner(uid, []);
        onData([]);
        return;
      }
      const docs = sortOwnerPublicCatalogs(
        snapshot.docs.map((d) =>
          docToPublicCatalogSummary(d.id, d.data() as Record<string, unknown>)
        )
      );
      notePublishedCatalogIdsForOwner(
        uid,
        docs.map((d) => d.catalogId)
      );
      onData(docs);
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

export function subscribeUserPublicCatalog(
  uid: string,
  onData: (catalog: PublicCatalogSummary | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribeUserPublicCatalogs(
    uid,
    (catalogs) => onData(catalogs[0] ?? null),
    onError
  );
}

type ResolvedCatalogSettings = {
  catalogLabel: string;
  priceTier: PublicCatalogPriceTier;
  storeName: string;
  heroBadge: string;
  heroSubtitle: string;
  bannerDataUrl: string;
  accentTheme: PublicCatalogAccentTheme;
  cardLayout: PublicCatalogCardLayout;
  showOutOfStock: boolean;
  showStockQty: boolean;
  applyPromotions: boolean;
  minOrderAmount: number;
  minOrderUnits: number;
  ntfyTopic: string;
  whatsappNumber: string;
  shortUrl: string;
  shortUrlAlias: string;
  logoDataUrl: string;
  logoUrl: string;
  storeAddress: string;
  googleMapsUrl: string;
  instagramUrl: string;
  storeInfoText: string;
  defaultShippingCost: number;
  freeShippingEnabled: boolean;
  freeShippingThreshold: number;
  shippingZones: ShippingZone[];
};

async function resolveOwnerCatalogId(
  uid: string,
  requestedCatalogId?: string
): Promise<{
  catalogId: string;
  headerExists: boolean;
  existingPublishedAt?: string;
  existingSummaryMeta?: {
    sourceListId: string;
    sourceListName: string;
    itemCount: number;
    published: boolean;
  };
  existingSettings?: ResolvedCatalogSettings;
  templateSettings?: ResolvedCatalogSettings;
}> {
  const extractMeta = (d: Record<string, unknown>) => ({
    sourceListId: typeof d.sourceListId === "string" && d.sourceListId ? d.sourceListId : "all",
    sourceListName:
      typeof d.sourceListName === "string" && d.sourceListName
        ? d.sourceListName
        : "Listado publicado",
    itemCount:
      typeof d.itemCount === "number" && Number.isFinite(d.itemCount)
        ? Math.max(0, Math.round(d.itemCount))
        : 0,
    published: Boolean(d.published),
  });

  const extractSettings = (d: Record<string, unknown>): ResolvedCatalogSettings => {
    const rawDefaultShipping = Number(d.defaultShippingCost);
    const rawFreeThreshold = Number(d.freeShippingThreshold);
    const rawMinAmount = Number(d.minOrderAmount);
    const rawMinUnits = Number(d.minOrderUnits);
    return {
      catalogLabel: typeof d.catalogLabel === "string" ? d.catalogLabel.trim().slice(0, 60) : "",
      priceTier: sanitizePriceTier(d.priceTier),
      storeName: clampString(d.storeName, 120) || PUBLIC_STORE_NAME,
      heroBadge: typeof d.heroBadge === "string" ? d.heroBadge.trim().slice(0, 60) : "",
      heroSubtitle: typeof d.heroSubtitle === "string" ? d.heroSubtitle.trim().slice(0, 200) : "",
      bannerDataUrl: typeof d.bannerDataUrl === "string" ? d.bannerDataUrl : "",
      accentTheme: sanitizeAccentTheme(d.accentTheme),
      cardLayout: sanitizeCardLayout(d.cardLayout),
      showOutOfStock: d.showOutOfStock !== false,
      showStockQty: d.showStockQty !== false,
      applyPromotions: d.applyPromotions !== false,
      minOrderAmount:
        Number.isFinite(rawMinAmount) && rawMinAmount >= 0
          ? Math.min(1_000_000_000, Math.round(rawMinAmount * 100) / 100)
          : 0,
      minOrderUnits:
        Number.isFinite(rawMinUnits) && rawMinUnits >= 0
          ? Math.min(10_000, Math.round(rawMinUnits))
          : 0,
      ntfyTopic: sanitizeNtfyTopicInput(String(d.ntfyTopic || "")) || DEFAULT_NTFY_TOPIC,
      whatsappNumber:
        sanitizeWhatsAppInput(String(d.whatsappNumber || "")) || DEFAULT_WHATSAPP_NUMBER,
      shortUrl: typeof d.shortUrl === "string" ? d.shortUrl.trim().slice(0, 256) : "",
      shortUrlAlias:
        typeof d.shortUrlAlias === "string" ? d.shortUrlAlias.trim().slice(0, 40) : "",
      logoDataUrl: typeof d.logoDataUrl === "string" ? d.logoDataUrl : "",
      logoUrl: typeof d.logoUrl === "string" ? d.logoUrl.trim().slice(0, 1000) : "",
      storeAddress: typeof d.storeAddress === "string" ? d.storeAddress.trim().slice(0, 240) : "",
      googleMapsUrl:
        typeof d.googleMapsUrl === "string" ? d.googleMapsUrl.trim().slice(0, 500) : "",
      instagramUrl:
        typeof d.instagramUrl === "string" ? d.instagramUrl.trim().slice(0, 300) : "",
      storeInfoText:
        typeof d.storeInfoText === "string" ? d.storeInfoText.trim().slice(0, 1500) : "",
      defaultShippingCost:
        Number.isFinite(rawDefaultShipping) && rawDefaultShipping >= 0
          ? Math.min(1_000_000_000, Math.round(rawDefaultShipping * 100) / 100)
          : 0,
      freeShippingEnabled: Boolean(d.freeShippingEnabled),
      freeShippingThreshold:
        Number.isFinite(rawFreeThreshold) && rawFreeThreshold >= 0
          ? Math.min(1_000_000_000, Math.round(rawFreeThreshold * 100) / 100)
          : 0,
      shippingZones: parseShippingZonesFromDoc(d.shippingZones),
    };
  };

  const userListSnap = await getDocs(
    query(collection(db, "publicCatalogs"), where("ownerId", "==", uid), limit(5))
  );
  const ownedMap = new Map<string, Record<string, unknown>>();
  for (const docSnap of userListSnap.docs) {
    ownedMap.set(docSnap.id, docSnap.data() as Record<string, unknown>);
  }
  const ownedPrimaryId =
    Array.from(ownedMap.keys()).find((id) => id === DEFAULT_PUBLIC_CATALOG_ID) ??
    Array.from(ownedMap.keys()).find((id) => !id.endsWith("_2")) ??
    Array.from(ownedMap.keys())[0];
  const primaryTemplate = ownedPrimaryId
    ? extractSettings(ownedMap.get(ownedPrimaryId)!)
    : undefined;

  const cleanRequestedId = requestedCatalogId?.trim()
    ? sanitizeFirestoreId(requestedCatalogId, "")
    : "";

  if (cleanRequestedId) {
    const ownedData = ownedMap.get(cleanRequestedId);
    if (ownedData) {
      return {
        catalogId: cleanRequestedId,
        headerExists: true,
        existingPublishedAt: timestampToIso(ownedData.publishedAt),
        existingSummaryMeta: extractMeta(ownedData),
        existingSettings: extractSettings(ownedData),
      };
    }

    if (ownedMap.size >= MAX_PUBLIC_CATALOGS_PER_OWNER) {
      throw new Error("Ya alcanzaste el máximo de 2 catálogos públicos por comercio.");
    }

    const reqSnap = await getDoc(doc(db, "publicCatalogs", cleanRequestedId));
    if (!reqSnap.exists()) {
      return {
        catalogId: cleanRequestedId,
        headerExists: false,
        templateSettings: primaryTemplate,
      };
    }
    if (reqSnap.data()?.ownerId === uid) {
      const d = reqSnap.data() as Record<string, unknown>;
      return {
        catalogId: cleanRequestedId,
        headerExists: true,
        existingPublishedAt: timestampToIso(d.publishedAt),
        existingSummaryMeta: extractMeta(d),
        existingSettings: extractSettings(d),
      };
    }

    const secondaryId = getSecondaryCatalogIdForOwner(uid);
    const secSnap = await getDoc(doc(db, "publicCatalogs", secondaryId));
    if (!secSnap.exists()) {
      return {
        catalogId: secondaryId,
        headerExists: false,
        templateSettings: primaryTemplate,
      };
    }
    if (secSnap.data()?.ownerId === uid) {
      const sd = secSnap.data() as Record<string, unknown>;
      return {
        catalogId: secondaryId,
        headerExists: true,
        existingPublishedAt: timestampToIso(sd.publishedAt),
        existingSummaryMeta: extractMeta(sd),
        existingSettings: extractSettings(sd),
      };
    }
    throw new Error("El identificador de catálogo solicitado ya pertenece a otro comercio.");
  }

  if (ownedPrimaryId) {
    const d = ownedMap.get(ownedPrimaryId)!;
    return {
      catalogId: ownedPrimaryId,
      headerExists: true,
      existingPublishedAt: timestampToIso(d.publishedAt),
      existingSummaryMeta: extractMeta(d),
      existingSettings: extractSettings(d),
    };
  }

  const defaultSnap = await getDoc(doc(db, "publicCatalogs", DEFAULT_PUBLIC_CATALOG_ID));
  if (!defaultSnap.exists()) {
    return {
      catalogId: DEFAULT_PUBLIC_CATALOG_ID,
      headerExists: false,
    };
  }
  if (defaultSnap.data()?.ownerId === uid) {
    const d = defaultSnap.data() as Record<string, unknown>;
    return {
      catalogId: DEFAULT_PUBLIC_CATALOG_ID,
      headerExists: true,
      existingPublishedAt: timestampToIso(d.publishedAt),
      existingSummaryMeta: extractMeta(d),
      existingSettings: extractSettings(d),
    };
  }

  const fallbackId = `cat_${sanitizeFirestoreId(uid, "owner").slice(0, 16)}`;
  const fallbackSnap = await getDoc(doc(db, "publicCatalogs", fallbackId));
  const fd = (fallbackSnap.data() as Record<string, unknown> | undefined) ?? {};
  return {
    catalogId: fallbackId,
    headerExists: fallbackSnap.exists(),
    existingPublishedAt: fallbackSnap.exists()
      ? timestampToIso(fd.publishedAt)
      : undefined,
    existingSummaryMeta: fallbackSnap.exists() ? extractMeta(fd) : undefined,
    existingSettings: fallbackSnap.exists() ? extractSettings(fd) : undefined,
  };
}

export async function savePublicStorefrontSettings(
  uid: string,
  input: {
    catalogId?: string;
    catalogLabel?: string;
    priceTier?: PublicCatalogPriceTier;
    storeName: string;
    heroBadge?: string;
    heroSubtitle?: string;
    bannerDataUrl?: string;
    accentTheme?: PublicCatalogAccentTheme;
    cardLayout?: PublicCatalogCardLayout;
    showOutOfStock?: boolean;
    showStockQty?: boolean;
    applyPromotions?: boolean;
    minOrderAmount?: number;
    minOrderUnits?: number;
    ntfyTopic: string;
    whatsappNumber: string;
    shortUrl?: string;
    shortUrlAlias?: string;
    logoDataUrl?: string;
    logoUrl?: string;
    storeAddress?: string;
    googleMapsUrl?: string;
    instagramUrl?: string;
    storeInfoText?: string;
    defaultShippingCost?: number;
    freeShippingEnabled?: boolean;
    freeShippingThreshold?: number;
  }
): Promise<PublicCatalogSummary> {
  const storeName = clampString(input.storeName, 120);
  if (!storeName) {
    throw new Error("El nombre de la empresa no puede quedar vacío.");
  }
  const ntfyTopic = sanitizeNtfyTopicInput(input.ntfyTopic);
  if (!ntfyTopic) {
    throw new Error(
      "El código de ntfy debe tener al menos un carácter válido (letras, números, - o _)."
    );
  }
  const whatsappNumber = sanitizeWhatsAppInput(input.whatsappNumber);
  const waDigits = whatsappNumber.replace(/\D/g, "");
  if (whatsappNumber.length < 8 || waDigits.length < 8) {
    throw new Error("Ingresá un número de WhatsApp válido (mínimo 8 dígitos).");
  }

  const hasShortUrlParam = input.shortUrl !== undefined;
  const cleanShortUrl = hasShortUrlParam ? sanitizeShortUrlInput(input.shortUrl) : undefined;
  const cleanShortUrlAlias =
    input.shortUrlAlias !== undefined
      ? sanitizeShortUrlAlias(input.shortUrlAlias)
      : undefined;

  const cleanCatalogLabel =
    input.catalogLabel !== undefined ? clampString(input.catalogLabel, 60) : undefined;
  const cleanPriceTier =
    input.priceTier !== undefined ? sanitizePriceTier(input.priceTier) : undefined;
  const cleanHeroBadge =
    input.heroBadge !== undefined ? clampString(input.heroBadge, 60) : undefined;
  const cleanHeroSubtitle =
    input.heroSubtitle !== undefined ? clampString(input.heroSubtitle, 200) : undefined;
  const cleanBannerDataUrl =
    input.bannerDataUrl !== undefined
      ? await sanitizeBannerDataUrlInput(input.bannerDataUrl)
      : undefined;
  const cleanAccentTheme =
    input.accentTheme !== undefined ? sanitizeAccentTheme(input.accentTheme) : undefined;
  const cleanCardLayout =
    input.cardLayout !== undefined ? sanitizeCardLayout(input.cardLayout) : undefined;
  const cleanShowOutOfStock =
    input.showOutOfStock !== undefined ? Boolean(input.showOutOfStock) : undefined;
  const cleanShowStockQty =
    input.showStockQty !== undefined ? Boolean(input.showStockQty) : undefined;
  const cleanApplyPromotions =
    input.applyPromotions !== undefined ? Boolean(input.applyPromotions) : undefined;
  const cleanMinOrderAmount =
    input.minOrderAmount !== undefined
      ? sanitizeNonNegativeShippingAmount(input.minOrderAmount, "el monto mínimo de compra")
      : undefined;
  const cleanMinOrderUnits =
    input.minOrderUnits !== undefined ? sanitizeMinOrderUnits(input.minOrderUnits) : undefined;

  const cleanLogoUrl =
    input.logoUrl !== undefined
      ? sanitizeHttpUrlInput(
          input.logoUrl,
          "La URL del logo debe comenzar con https:// o http://.",
          1000
        )
      : undefined;
  const cleanLogoDataUrl =
    input.logoDataUrl !== undefined
      ? await sanitizeLogoDataUrlInput(input.logoDataUrl)
      : undefined;
  const cleanStoreAddress =
    input.storeAddress !== undefined ? clampString(input.storeAddress, 240) : undefined;
  const cleanGoogleMapsUrl =
    input.googleMapsUrl !== undefined
      ? sanitizeHttpUrlInput(
          input.googleMapsUrl,
          "El enlace de Google Maps debe comenzar con https:// o http://.",
          500
        )
      : undefined;
  const cleanInstagramUrl =
    input.instagramUrl !== undefined
      ? normalizeInstagramUrlInput(input.instagramUrl)
      : undefined;
  const cleanStoreInfoText =
    input.storeInfoText !== undefined ? clampString(input.storeInfoText, 1500) : undefined;
  const cleanDefaultShippingCost =
    input.defaultShippingCost !== undefined
      ? sanitizeNonNegativeShippingAmount(input.defaultShippingCost, "el costo de envío estándar")
      : undefined;
  const cleanFreeShippingEnabled =
    input.freeShippingEnabled !== undefined ? Boolean(input.freeShippingEnabled) : undefined;
  const cleanFreeShippingThreshold =
    input.freeShippingThreshold !== undefined
      ? sanitizeNonNegativeShippingAmount(
          input.freeShippingThreshold,
          "el monto mínimo para envío gratis"
        )
      : undefined;

  try {
    const {
      catalogId,
      headerExists,
      existingPublishedAt,
      existingSummaryMeta,
      existingSettings,
      templateSettings,
    } = await resolveOwnerCatalogId(uid, input.catalogId);
    const headerRef = doc(db, "publicCatalogs", catalogId);
    const baseSettings = existingSettings ?? templateSettings;

    const nextCatalogLabel =
      cleanCatalogLabel !== undefined
        ? cleanCatalogLabel
        : existingSettings?.catalogLabel || "";
    const nextPriceTier =
      cleanPriceTier !== undefined
        ? cleanPriceTier
        : existingSettings?.priceTier || "retail";
    const nextHeroBadge =
      cleanHeroBadge !== undefined ? cleanHeroBadge : existingSettings?.heroBadge || "";
    const nextHeroSubtitle =
      cleanHeroSubtitle !== undefined ? cleanHeroSubtitle : existingSettings?.heroSubtitle || "";
    const nextBannerDataUrl =
      cleanBannerDataUrl !== undefined
        ? cleanBannerDataUrl
        : existingSettings?.bannerDataUrl || "";
    const nextAccentTheme =
      cleanAccentTheme !== undefined
        ? cleanAccentTheme
        : existingSettings?.accentTheme || "burgundy";
    const nextCardLayout =
      cleanCardLayout !== undefined ? cleanCardLayout : existingSettings?.cardLayout || "grid";
    const nextShowOutOfStock =
      cleanShowOutOfStock !== undefined
        ? cleanShowOutOfStock
        : existingSettings?.showOutOfStock ?? true;
    const nextShowStockQty =
      cleanShowStockQty !== undefined
        ? cleanShowStockQty
        : existingSettings?.showStockQty ?? true;
    const nextApplyPromotions =
      cleanApplyPromotions !== undefined
        ? cleanApplyPromotions
        : existingSettings?.applyPromotions ?? true;
    const nextMinOrderAmount =
      cleanMinOrderAmount !== undefined
        ? cleanMinOrderAmount
        : existingSettings?.minOrderAmount ?? 0;
    const nextMinOrderUnits =
      cleanMinOrderUnits !== undefined
        ? cleanMinOrderUnits
        : existingSettings?.minOrderUnits ?? 0;

    const nextShortUrl =
      cleanShortUrl !== undefined ? cleanShortUrl : existingSettings?.shortUrl || "";
    const nextShortUrlAlias =
      cleanShortUrlAlias !== undefined
        ? cleanShortUrlAlias
        : existingSettings?.shortUrlAlias || "";
    const nextLogoDataUrl =
      cleanLogoDataUrl !== undefined ? cleanLogoDataUrl : baseSettings?.logoDataUrl || "";
    const nextLogoUrl =
      cleanLogoUrl !== undefined ? cleanLogoUrl : baseSettings?.logoUrl || "";
    const nextStoreAddress =
      cleanStoreAddress !== undefined ? cleanStoreAddress : baseSettings?.storeAddress || "";
    const nextGoogleMapsUrl =
      cleanGoogleMapsUrl !== undefined
        ? cleanGoogleMapsUrl
        : baseSettings?.googleMapsUrl || "";
    const nextInstagramUrl =
      cleanInstagramUrl !== undefined
        ? cleanInstagramUrl
        : baseSettings?.instagramUrl || "";
    const nextStoreInfoText =
      cleanStoreInfoText !== undefined
        ? cleanStoreInfoText
        : baseSettings?.storeInfoText || "";
    const nextDefaultShippingCost =
      cleanDefaultShippingCost !== undefined
        ? cleanDefaultShippingCost
        : baseSettings?.defaultShippingCost ?? 0;
    const nextFreeShippingEnabled =
      cleanFreeShippingEnabled !== undefined
        ? cleanFreeShippingEnabled
        : baseSettings?.freeShippingEnabled ?? false;
    const nextFreeShippingThreshold =
      cleanFreeShippingThreshold !== undefined
        ? cleanFreeShippingThreshold
        : baseSettings?.freeShippingThreshold ?? 0;

    if (headerExists) {
      const updatePayload: Record<string, unknown> = {
        storeName,
        catalogLabel: nextCatalogLabel,
        priceTier: nextPriceTier,
        heroBadge: nextHeroBadge,
        heroSubtitle: nextHeroSubtitle,
        bannerDataUrl: nextBannerDataUrl,
        accentTheme: nextAccentTheme,
        cardLayout: nextCardLayout,
        showOutOfStock: nextShowOutOfStock,
        showStockQty: nextShowStockQty,
        applyPromotions: nextApplyPromotions,
        minOrderAmount: nextMinOrderAmount,
        minOrderUnits: nextMinOrderUnits,
        ntfyTopic,
        whatsappNumber,
        logoDataUrl: nextLogoDataUrl,
        logoUrl: nextLogoUrl,
        storeAddress: nextStoreAddress,
        googleMapsUrl: nextGoogleMapsUrl,
        instagramUrl: nextInstagramUrl,
        storeInfoText: nextStoreInfoText,
        defaultShippingCost: nextDefaultShippingCost,
        freeShippingEnabled: nextFreeShippingEnabled,
        freeShippingThreshold: nextFreeShippingThreshold,
        updatedAt: serverTimestamp(),
      };
      if (cleanShortUrl !== undefined) {
        updatePayload.shortUrl = cleanShortUrl;
      }
      if (cleanShortUrlAlias !== undefined) {
        updatePayload.shortUrlAlias = cleanShortUrlAlias;
      }
      await updateDoc(headerRef, updatePayload);
    } else {
      const batch = writeBatch(db);
      batch.set(headerRef, {
        id: catalogId,
        ownerId: uid,
        storeName,
        catalogLabel: nextCatalogLabel,
        priceTier: nextPriceTier,
        heroBadge: nextHeroBadge,
        heroSubtitle: nextHeroSubtitle,
        bannerDataUrl: nextBannerDataUrl,
        accentTheme: nextAccentTheme,
        cardLayout: nextCardLayout,
        showOutOfStock: nextShowOutOfStock,
        showStockQty: nextShowStockQty,
        applyPromotions: nextApplyPromotions,
        minOrderAmount: nextMinOrderAmount,
        minOrderUnits: nextMinOrderUnits,
        ntfyTopic,
        whatsappNumber,
        shortUrl: nextShortUrl,
        shortUrlAlias: nextShortUrlAlias,
        logoDataUrl: nextLogoDataUrl,
        logoUrl: nextLogoUrl,
        storeAddress: nextStoreAddress,
        googleMapsUrl: nextGoogleMapsUrl,
        instagramUrl: nextInstagramUrl,
        storeInfoText: nextStoreInfoText,
        defaultShippingCost: nextDefaultShippingCost,
        freeShippingEnabled: nextFreeShippingEnabled,
        freeShippingThreshold: nextFreeShippingThreshold,
        shippingZones: baseSettings?.shippingZones ?? [],
        sourceListId: "all",
        sourceListName: "Sin publicar",
        itemCount: 0,
        published: false,
        publishedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    }

    const nowIso = new Date().toISOString();
    return {
      catalogId,
      ownerId: uid,
      catalogLabel: nextCatalogLabel,
      priceTier: nextPriceTier,
      storeName,
      heroBadge: nextHeroBadge,
      heroSubtitle: nextHeroSubtitle,
      bannerDataUrl: nextBannerDataUrl,
      accentTheme: nextAccentTheme,
      cardLayout: nextCardLayout,
      showOutOfStock: nextShowOutOfStock,
      showStockQty: nextShowStockQty,
      applyPromotions: nextApplyPromotions,
      minOrderAmount: nextMinOrderAmount,
      minOrderUnits: nextMinOrderUnits,
      ntfyTopic,
      whatsappNumber,
      shortUrl: nextShortUrl,
      shortUrlAlias: nextShortUrlAlias,
      logoDataUrl: nextLogoDataUrl,
      logoUrl: nextLogoUrl,
      storeAddress: nextStoreAddress,
      googleMapsUrl: nextGoogleMapsUrl,
      instagramUrl: nextInstagramUrl,
      storeInfoText: nextStoreInfoText,
      defaultShippingCost: nextDefaultShippingCost,
      freeShippingEnabled: nextFreeShippingEnabled,
      freeShippingThreshold: nextFreeShippingThreshold,
      shippingZones: baseSettings?.shippingZones ?? [],
      sourceListId: existingSummaryMeta?.sourceListId ?? "all",
      sourceListName:
        existingSummaryMeta?.sourceListName ??
        (headerExists ? "Listado publicado" : "Sin publicar"),
      itemCount: existingSummaryMeta?.itemCount ?? 0,
      published: existingSummaryMeta?.published ?? false,
      publishedAt: existingPublishedAt || nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes("nombre de la empresa") ||
        error.message.includes("código de ntfy") ||
        error.message.includes("número de WhatsApp") ||
        error.message.includes("enlace corto") ||
        error.message.includes("URL del logo") ||
        error.message.includes("archivo del logo") ||
        error.message.includes("imagen de portada") ||
        error.message.includes("Google Maps") ||
        error.message.includes("Instagram") ||
        error.message.includes("Ingresá un valor válido") ||
        error.message.includes("Ingresá una cantidad mínima") ||
        error.message.includes("máximo de 2 catálogos"))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, "publicCatalogs");
  }
}

export async function savePublicCatalogShippingZones(
  uid: string,
  zones: ShippingZone[],
  requestedCatalogId?: string
): Promise<PublicCatalogSummary> {
  const cleanZones = parseShippingZonesFromDoc(zones);
  try {
    const {
      catalogId,
      headerExists,
      existingPublishedAt,
      existingSummaryMeta,
      existingSettings,
      templateSettings,
    } = await resolveOwnerCatalogId(uid, requestedCatalogId);
    const headerRef = doc(db, "publicCatalogs", catalogId);
    const baseSettings = existingSettings ?? templateSettings;

    if (headerExists) {
      await updateDoc(headerRef, {
        shippingZones: cleanZones,
        updatedAt: serverTimestamp(),
      });
    } else {
      const storeName = baseSettings?.storeName || PUBLIC_STORE_NAME;
      const ntfyTopic = baseSettings?.ntfyTopic || DEFAULT_NTFY_TOPIC;
      const whatsappNumber =
        baseSettings?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER;
      const batch = writeBatch(db);
      batch.set(headerRef, {
        id: catalogId,
        ownerId: uid,
        storeName,
        catalogLabel: existingSettings?.catalogLabel || "",
        priceTier: existingSettings?.priceTier || "retail",
        heroBadge: existingSettings?.heroBadge || "",
        heroSubtitle: existingSettings?.heroSubtitle || "",
        bannerDataUrl: existingSettings?.bannerDataUrl || "",
        accentTheme: existingSettings?.accentTheme || "burgundy",
        cardLayout: existingSettings?.cardLayout || "grid",
        showOutOfStock: existingSettings?.showOutOfStock ?? true,
        showStockQty: existingSettings?.showStockQty ?? true,
        applyPromotions: existingSettings?.applyPromotions ?? true,
        minOrderAmount: existingSettings?.minOrderAmount ?? 0,
        minOrderUnits: existingSettings?.minOrderUnits ?? 0,
        ntfyTopic,
        whatsappNumber,
        shortUrl: existingSettings?.shortUrl || "",
        shortUrlAlias: existingSettings?.shortUrlAlias || "",
        logoDataUrl: baseSettings?.logoDataUrl || "",
        logoUrl: baseSettings?.logoUrl || "",
        storeAddress: baseSettings?.storeAddress || "",
        googleMapsUrl: baseSettings?.googleMapsUrl || "",
        instagramUrl: baseSettings?.instagramUrl || "",
        storeInfoText: baseSettings?.storeInfoText || "",
        defaultShippingCost: baseSettings?.defaultShippingCost ?? 0,
        freeShippingEnabled: baseSettings?.freeShippingEnabled ?? false,
        freeShippingThreshold: baseSettings?.freeShippingThreshold ?? 0,
        shippingZones: cleanZones,
        sourceListId: "all",
        sourceListName: "Sin publicar",
        itemCount: 0,
        published: false,
        publishedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    }

    const nowIso = new Date().toISOString();
    return {
      catalogId,
      ownerId: uid,
      catalogLabel: existingSettings?.catalogLabel || "",
      priceTier: existingSettings?.priceTier || "retail",
      storeName: baseSettings?.storeName || PUBLIC_STORE_NAME,
      heroBadge: existingSettings?.heroBadge || "",
      heroSubtitle: existingSettings?.heroSubtitle || "",
      bannerDataUrl: existingSettings?.bannerDataUrl || "",
      accentTheme: existingSettings?.accentTheme || "burgundy",
      cardLayout: existingSettings?.cardLayout || "grid",
      showOutOfStock: existingSettings?.showOutOfStock ?? true,
      showStockQty: existingSettings?.showStockQty ?? true,
      applyPromotions: existingSettings?.applyPromotions ?? true,
      minOrderAmount: existingSettings?.minOrderAmount ?? 0,
      minOrderUnits: existingSettings?.minOrderUnits ?? 0,
      ntfyTopic: baseSettings?.ntfyTopic || DEFAULT_NTFY_TOPIC,
      whatsappNumber: baseSettings?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER,
      shortUrl: existingSettings?.shortUrl || "",
      shortUrlAlias: existingSettings?.shortUrlAlias || "",
      logoDataUrl: baseSettings?.logoDataUrl || "",
      logoUrl: baseSettings?.logoUrl || "",
      storeAddress: baseSettings?.storeAddress || "",
      googleMapsUrl: baseSettings?.googleMapsUrl || "",
      instagramUrl: baseSettings?.instagramUrl || "",
      storeInfoText: baseSettings?.storeInfoText || "",
      defaultShippingCost: baseSettings?.defaultShippingCost ?? 0,
      freeShippingEnabled: baseSettings?.freeShippingEnabled ?? false,
      freeShippingThreshold: baseSettings?.freeShippingThreshold ?? 0,
      shippingZones: cleanZones,
      sourceListId: existingSummaryMeta?.sourceListId ?? "all",
      sourceListName:
        existingSummaryMeta?.sourceListName ??
        (headerExists ? "Listado publicado" : "Sin publicar"),
      itemCount: existingSummaryMeta?.itemCount ?? 0,
      published: existingSummaryMeta?.published ?? false,
      publishedAt: existingPublishedAt || nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, "publicCatalogs");
  }
}

export async function createSecondaryPublicCatalog(
  uid: string
): Promise<PublicCatalogSummary> {
  const secondaryId = getSecondaryCatalogIdForOwner(uid);
  const {
    catalogId,
    headerExists,
    existingPublishedAt,
    existingSummaryMeta,
    existingSettings,
    templateSettings,
  } = await resolveOwnerCatalogId(uid, secondaryId);

  if (headerExists && existingSettings) {
    return {
      catalogId,
      ownerId: uid,
      ...existingSettings,
      sourceListId: existingSummaryMeta?.sourceListId ?? "all",
      sourceListName: existingSummaryMeta?.sourceListName ?? "Sin publicar",
      itemCount: existingSummaryMeta?.itemCount ?? 0,
      published: existingSummaryMeta?.published ?? false,
      publishedAt: existingPublishedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  return savePublicStorefrontSettings(uid, {
    catalogId,
    catalogLabel: "Mayorista",
    priceTier: "wholesale",
    storeName: templateSettings?.storeName || PUBLIC_STORE_NAME,
    heroBadge: "Catálogo Mayorista",
    heroSubtitle: "Lista de precios mayorista y compras por volumen.",
    accentTheme: "navy",
    cardLayout: "grid",
    showOutOfStock: false,
    showStockQty: true,
    applyPromotions: true,
    minOrderAmount: 0,
    minOrderUnits: 0,
    ntfyTopic: templateSettings?.ntfyTopic || DEFAULT_NTFY_TOPIC,
    whatsappNumber: templateSettings?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER,
    logoDataUrl: templateSettings?.logoDataUrl || "",
    logoUrl: templateSettings?.logoUrl || "",
    storeAddress: templateSettings?.storeAddress || "",
    googleMapsUrl: templateSettings?.googleMapsUrl || "",
    instagramUrl: templateSettings?.instagramUrl || "",
    storeInfoText: templateSettings?.storeInfoText || "",
    defaultShippingCost: templateSettings?.defaultShippingCost ?? 0,
    freeShippingEnabled: templateSettings?.freeShippingEnabled ?? false,
    freeShippingThreshold: templateSettings?.freeShippingThreshold ?? 0,
  });
}

export async function setPublicCatalogPublishedState(
  uid: string,
  catalogId: string,
  published: boolean
): Promise<PublicCatalogSummary> {
  const safeId = sanitizeFirestoreId(catalogId, DEFAULT_PUBLIC_CATALOG_ID);
  const resolved = await resolveOwnerCatalogId(uid, safeId);
  if (!resolved.headerExists || !resolved.existingSettings) {
    throw new Error("Todavía no publicaste productos en este catálogo.");
  }
  if (published && (resolved.existingSummaryMeta?.itemCount ?? 0) === 0) {
    throw new Error("Publicá al menos un listado de productos antes de poner en línea este catálogo.");
  }
  try {
    await updateDoc(doc(db, "publicCatalogs", resolved.catalogId), {
      published: Boolean(published),
      updatedAt: serverTimestamp(),
    });
    const nowIso = new Date().toISOString();
    return {
      catalogId: resolved.catalogId,
      ownerId: uid,
      ...resolved.existingSettings,
      sourceListId: resolved.existingSummaryMeta?.sourceListId ?? "all",
      sourceListName: resolved.existingSummaryMeta?.sourceListName ?? "Listado publicado",
      itemCount: resolved.existingSummaryMeta?.itemCount ?? 0,
      published: Boolean(published),
      publishedAt: resolved.existingPublishedAt || nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, "publicCatalogs");
  }
}

export async function deleteSecondaryPublicCatalog(
  uid: string,
  catalogId: string
): Promise<void> {
  const safeId = sanitizeFirestoreId(catalogId, "");
  if (!safeId || safeId === DEFAULT_PUBLIC_CATALOG_ID) {
    throw new Error("No se puede eliminar el catálogo principal.");
  }
  try {
    const ownedSnap = await getDocs(
      query(collection(db, "publicCatalogs"), where("ownerId", "==", uid), limit(5))
    );
    const ownedIds = ownedSnap.docs.map((d) => d.id);
    if (!ownedIds.includes(safeId)) {
      return;
    }
    if (ownedIds.length <= 1) {
      throw new Error("No podés eliminar el único catálogo configurado.");
    }

    // Delete items & promotions subcollections BEFORE header so subcollection delete rule's get() succeeds
    const [itemsSnap, promosSnap] = await Promise.all([
      getDocs(collection(db, "publicCatalogs", safeId, "items")),
      getDocs(collection(db, "publicCatalogs", safeId, "promotions")),
    ]);
    const subRefs = [
      ...itemsSnap.docs.map((d) => d.ref),
      ...promosSnap.docs.map((d) => d.ref),
    ];
    for (let i = 0; i < subRefs.length; i += 400) {
      const batch = writeBatch(db);
      for (const ref of subRefs.slice(i, i + 400)) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    const headerBatch = writeBatch(db);
    headerBatch.delete(doc(db, "publicCatalogs", safeId));
    await headerBatch.commit();

    const remainingIds = ownedIds.filter((id) => id !== safeId);
    notePublishedCatalogIdsForOwner(uid, remainingIds);
    const cache = publishedCatalogSyncCache.get(uid);
    if (cache) {
      cache.presentItemIdsByCatalog.delete(safeId);
      cache.missingItemIdsByCatalog.delete(safeId);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes("catálogo")) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, "publicCatalogs");
  }
}

export class CatalogStockConflictError extends Error {
  readonly code = "CATALOG_STOCK_CONFLICT";
  constructor(message: string) {
    super(message);
    this.name = "CatalogStockConflictError";
  }
}

export interface CatalogStockSyncEntry {
  wineId: string;
  stock: number;
  outOfStock: boolean;
  variants?: WineVariant[];
}

interface PublishedCatalogSyncCacheEntry {
  checkedAt: number;
  catalogIds: string[];
  presentItemIdsByCatalog: Map<string, Set<string>>;
  missingItemIdsByCatalog: Map<string, Map<string, number>>;
}

const publishedCatalogSyncCache = new Map<string, PublishedCatalogSyncCacheEntry>();
const PUBLISHED_CATALOG_CACHE_TTL_MS = 5 * 60_000;

function getOrCreatePublishedCatalogCache(ownerUid: string): PublishedCatalogSyncCacheEntry {
  let entry = publishedCatalogSyncCache.get(ownerUid);
  if (!entry) {
    entry = {
      checkedAt: 0,
      catalogIds: [],
      presentItemIdsByCatalog: new Map(),
      missingItemIdsByCatalog: new Map(),
    };
    publishedCatalogSyncCache.set(ownerUid, entry);
  }
  return entry;
}

function notePublishedCatalogIdsForOwner(ownerUid: string, catalogIds: string[]): void {
  const entry = getOrCreatePublishedCatalogCache(ownerUid);
  entry.checkedAt = Date.now();
  entry.catalogIds = [...catalogIds];
  if (catalogIds.length === 0) {
    entry.presentItemIdsByCatalog.clear();
    entry.missingItemIdsByCatalog.clear();
  }
}

function notePublishedCatalogItemMembership(
  ownerUid: string,
  catalogId: string,
  itemIds: Iterable<string>
): void {
  const entry = getOrCreatePublishedCatalogCache(ownerUid);
  entry.checkedAt = Date.now();
  if (!entry.catalogIds.includes(catalogId)) {
    entry.catalogIds.push(catalogId);
  }
  entry.presentItemIdsByCatalog.set(catalogId, new Set(itemIds));
  entry.missingItemIdsByCatalog.set(catalogId, new Map());
}

export async function syncWineStockToPublishedCatalogs(
  ownerUid: string | undefined,
  entries: CatalogStockSyncEntry[]
): Promise<void> {
  if (!ownerUid || entries.length === 0) return;
  try {
    const cache = getOrCreatePublishedCatalogCache(ownerUid);
    const now = Date.now();
    let catalogIds = cache.catalogIds;

    if (!cache.checkedAt || now - cache.checkedAt > PUBLISHED_CATALOG_CACHE_TTL_MS) {
      const catSnap = await getDocs(
        query(collection(db, "publicCatalogs"), where("ownerId", "==", ownerUid))
      );
      catalogIds = catSnap.docs.map((d) => d.id);
      notePublishedCatalogIdsForOwner(ownerUid, catalogIds);
    }

    if (catalogIds.length === 0) return;

    const isOwnerCaller = auth.currentUser?.uid === ownerUid;
    const deduped = new Map<string, CatalogStockSyncEntry>();
    for (const entry of entries) {
      const safeWineId = sanitizeFirestoreId(entry.wineId, "item");
      deduped.set(safeWineId, entry);
    }

    for (const catalogId of catalogIds) {
      let presentSet = cache.presentItemIdsByCatalog.get(catalogId);
      if (!presentSet) {
        presentSet = new Set();
        cache.presentItemIdsByCatalog.set(catalogId, presentSet);
      }
      let missingMap = cache.missingItemIdsByCatalog.get(catalogId);
      if (!missingMap) {
        missingMap = new Map();
        cache.missingItemIdsByCatalog.set(catalogId, missingMap);
      }

      const itemPairs = await Promise.all(
        Array.from(deduped.entries()).map(async ([safeItemId, entry]) => {
          const itemRef = doc(db, "publicCatalogs", catalogId, "items", safeItemId);
          if (presentSet!.has(safeItemId)) {
            return { itemRef, safeItemId, entry };
          }
          const missingAt = missingMap!.get(safeItemId);
          if (missingAt && now - missingAt < PUBLISHED_CATALOG_CACHE_TTL_MS) {
            return null;
          }
          const snap = await getDoc(itemRef);
          if (snap.exists()) {
            presentSet!.add(safeItemId);
            missingMap!.delete(safeItemId);
            return { itemRef, safeItemId, entry };
          }
          missingMap!.set(safeItemId, now);
          return null;
        })
      );

      const validUpdates = itemPairs.filter(
        (
          pair
        ): pair is {
          itemRef: ReturnType<typeof doc>;
          safeItemId: string;
          entry: CatalogStockSyncEntry;
        } => pair !== null
      );
      if (validUpdates.length === 0) continue;

      for (let i = 0; i < validUpdates.length; i += 350) {
        const chunk = validUpdates.slice(i, i + 350);
        const batch = writeBatch(db);
        for (const { itemRef, entry } of chunk) {
          const safeStock = Math.min(100_000, Math.max(0, Math.round(entry.stock)));
          const payload: Record<string, unknown> = {
            stock: safeStock,
            outOfStock: safeStock === 0 ? true : Boolean(entry.outOfStock),
            updatedAt: serverTimestamp(),
          };
          if (isOwnerCaller && entry.variants !== undefined) {
            payload.variants = entry.variants;
          }
          batch.update(itemRef, payload);
        }
        try {
          await batch.commit();
        } catch {
          // If any cached item was removed externally, drop cached membership for this chunk
          for (const { safeItemId } of chunk) {
            presentSet.delete(safeItemId);
          }
        }
      }
    }
  } catch {
    // Non-fatal: published catalog may be empty or unavailable offline
  }
}

export function subscribePublicCatalogHeader(
  catalogId: string,
  onData: (catalog: PublicCatalogSummary | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const safeId = sanitizeFirestoreId(catalogId, DEFAULT_PUBLIC_CATALOG_ID);
  return subscribeResilientDoc(
    doc(db, "publicCatalogs", safeId),
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null);
        return;
      }
      const data = snapshot.data() as Record<string, unknown>;
      if (data.published !== true) {
        onData(null);
        return;
      }
      onData(docToPublicCatalogSummary(safeId, data));
    },
    (error) => {
      if (onError) {
        onError(error instanceof Error ? error : new Error("Catalog header error"));
      }
    },
    `publicCatalogs/${safeId}`
  );
}

export function subscribePublicCatalogItems(
  catalogId: string,
  onData: (items: PublicCatalogItem[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const safeId = sanitizeFirestoreId(catalogId, DEFAULT_PUBLIC_CATALOG_ID);
  const path = `publicCatalogs/${safeId}/items`;
  const q = query(collection(db, path), where("published", "==", true));
  return subscribeResilientQuery(
    q,
    (snapshot) => {
      const items: PublicCatalogItem[] = [];
      for (const d of snapshot.docs) {
        const data = d.data() as Record<string, unknown>;
        const precio = typeof data.precio === "number" ? data.precio : 0;
        if (!Number.isFinite(precio) || precio <= 0) continue;
        const variants = parseVariantsFromDoc(data.variants);
        const rawStock =
          typeof data.stock === "number" && Number.isFinite(data.stock)
            ? Math.max(0, Math.round(data.stock))
            : undefined;
        const isOut = Boolean(data.outOfStock) || rawStock === 0;
        items.push({
          id: String(data.id || d.id),
          catalogId: safeId,
          nombre: String(data.nombre || ""),
          bodega: String(data.bodega || ""),
          varietal: String(data.varietal || ""),
          tipo: sanitizeArticleCategory(data.tipo, "Tinto"),
          cosecha: String(data.cosecha || ""),
          region: String(data.region || ""),
          precio,
          imageDataUrl: String(data.imageDataUrl || ""),
          imageUrl: String(data.imageUrl || ""),
          orderIndex: Number(data.orderIndex ?? 0),
          ...(rawStock !== undefined ? { stock: rawStock } : {}),
          outOfStock: isOut,
          ...(variants ? { variants } : {}),
        });
      }
      items.sort((a, b) => a.orderIndex - b.orderIndex);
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

export function resolveWinePriceForTier(
  wine: WineItem,
  tier: PublicCatalogPriceTier,
  fallbackToRetail = true
): number {
  const retail =
    typeof wine.precio === "number" && Number.isFinite(wine.precio) && wine.precio > 0
      ? wine.precio
      : 0;
  if (tier === "wholesale") {
    const wholesale =
      typeof wine.precioMayorista === "number" &&
      Number.isFinite(wine.precioMayorista) &&
      wine.precioMayorista > 0
        ? wine.precioMayorista
        : 0;
    if (wholesale > 0) return wholesale;
    return fallbackToRetail ? retail : 0;
  }
  return retail;
}

export async function publishListToPublicCatalog(
  uid: string,
  input: {
    catalogId?: string;
    catalogLabel?: string;
    priceTier?: PublicCatalogPriceTier;
    fallbackToRetail?: boolean;
    listId: string;
    listName: string;
    wines: WineItem[];
  }
): Promise<PublicCatalogSummary> {
  try {
    const {
      catalogId,
      headerExists,
      existingPublishedAt,
      existingSettings,
      templateSettings,
    } = await resolveOwnerCatalogId(uid, input.catalogId);
    const baseSettings = existingSettings ?? templateSettings;
    const effectivePriceTier: PublicCatalogPriceTier =
      input.priceTier !== undefined
        ? sanitizePriceTier(input.priceTier)
        : existingSettings?.priceTier || "retail";
    const fallbackToRetail = input.fallbackToRetail !== false;

    const pricedEntries = input.wines
      .map((w) => ({
        wine: w,
        resolvedPrice: resolveWinePriceForTier(w, effectivePriceTier, fallbackToRetail),
        hasWholesale:
          typeof w.precioMayorista === "number" &&
          Number.isFinite(w.precioMayorista) &&
          w.precioMayorista > 0,
      }))
      .filter((entry) => entry.resolvedPrice > 0);

    if (pricedEntries.length === 0) {
      throw new Error(
        effectivePriceTier === "wholesale" && !fallbackToRetail
          ? "El listado elegido no tiene productos con precio mayorista cargado para publicar."
          : "El listado elegido no tiene productos con precio mayor a $0 para publicar."
      );
    }

    const activeStoreName = baseSettings?.storeName || PUBLIC_STORE_NAME;
    const activeCatalogLabel =
      input.catalogLabel !== undefined
        ? clampString(input.catalogLabel, 60)
        : existingSettings?.catalogLabel || "";
    const activeNtfyTopic = baseSettings?.ntfyTopic || DEFAULT_NTFY_TOPIC;
    const activeWhatsAppNumber =
      baseSettings?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER;
    const activeShortUrl = existingSettings?.shortUrl || "";
    const activeShortUrlAlias = existingSettings?.shortUrlAlias || "";
    const safeSourceListId = clampString(input.listId || "all", 128) || "all";
    const safeSourceListName =
      clampString(input.listName || "Inventario completo", 80) || "Inventario completo";

    const preparedItems: Array<{
      id: string;
      nombre: string;
      bodega: string;
      varietal: string;
      tipo: WineCategory;
      cosecha: string;
      region: string;
      precio: number;
      imageDataUrl: string;
      imageUrl: string;
      orderIndex: number;
      stock: number;
      outOfStock: boolean;
      variants: WineVariant[];
    }> = [];

    for (let i = 0; i < pricedEntries.length; i++) {
      const { wine: w, resolvedPrice, hasWholesale } = pricedEntries[i];
      const itemId = sanitizeFirestoreId(w.id, "item");
      const safeTipo: WineCategory = sanitizeArticleCategory(w.tipo, "Tinto");
      const displayImg = getDisplayImage(w);
      const imageDataUrl = displayImg
        ? await compressDataUrlForFirestore(displayImg, 90_000)
        : "";
      const remoteUrl =
        w.storeImageUrl && w.storeImageUrl.startsWith("http")
          ? clampString(w.storeImageUrl, 1000)
          : "";
      const safePrice = Math.min(
        1_000_000_000,
        Math.max(1, Math.round(resolvedPrice * 100) / 100)
      );
      const safeStock = Math.min(
        100_000,
        Math.max(0, Math.round(Number(w.cantidad) || 0))
      );
      const rawVariants =
        effectivePriceTier === "wholesale" && hasWholesale && Array.isArray(w.variants)
          ? w.variants.map((v) => ({ ...v, precio: undefined }))
          : w.variants;
      const normalizedVariants = await normalizeVariantsForFirestore(
        rawVariants,
        displayImg || imageDataUrl
      );

      preparedItems.push({
        id: itemId,
        nombre: clampString(w.nombre, 200) || "Vino",
        bodega: clampString(w.bodega, 150),
        varietal: clampString(w.varietal, 120),
        tipo: safeTipo,
        cosecha: clampString(w.cosecha, 32),
        region: clampString(w.region, 150),
        precio: safePrice,
        imageDataUrl,
        imageUrl: imageDataUrl ? "" : remoteUrl,
        orderIndex: i,
        stock: safeStock,
        outOfStock: safeStock === 0 ? true : Boolean(w.outOfStock),
        variants: normalizedVariants,
      });
    }

    const existingItemsSnap = await getDocs(
      query(
        collection(db, "publicCatalogs", catalogId, "items"),
        where("ownerId", "==", uid)
      )
    );
    const existingById = new Map<string, Record<string, unknown>>();
    for (const d of existingItemsSnap.docs) {
      existingById.set(d.id, d.data() as Record<string, unknown>);
    }
    const nextItemIdSet = new Set(preparedItems.map((it) => it.id));
    const toDeleteIds = Array.from(existingById.keys()).filter(
      (id) => !nextItemIdSet.has(id)
    );

    type CatalogOp =
      | { kind: "upsert"; item: (typeof preparedItems)[number]; isUpdate: boolean }
      | { kind: "delete"; itemId: string };

    const hasCatalogItemChanged = (
      prev: Record<string, unknown> | undefined,
      next: (typeof preparedItems)[number]
    ): boolean => {
      if (!prev) return true;
      const prevVariants = parseVariantsFromDoc(prev.variants) ?? [];
      return (
        String(prev.nombre || "") !== next.nombre ||
        String(prev.bodega || "") !== next.bodega ||
        String(prev.varietal || "") !== next.varietal ||
        String(prev.tipo || "") !== next.tipo ||
        String(prev.cosecha || "") !== next.cosecha ||
        String(prev.region || "") !== next.region ||
        Number(prev.precio ?? 0) !== next.precio ||
        String(prev.imageDataUrl || "") !== next.imageDataUrl ||
        String(prev.imageUrl || "") !== next.imageUrl ||
        Number(prev.orderIndex ?? -1) !== next.orderIndex ||
        Number(prev.stock ?? -1) !== next.stock ||
        Boolean(prev.outOfStock) !== next.outOfStock ||
        prev.published !== true ||
        JSON.stringify(prevVariants) !== JSON.stringify(next.variants)
      );
    };

    const ops: CatalogOp[] = [
      ...toDeleteIds.map((itemId) => ({ kind: "delete" as const, itemId })),
      ...preparedItems
        .filter((item) => hasCatalogItemChanged(existingById.get(item.id), item))
        .map((item) => ({
          kind: "upsert" as const,
          item,
          isUpdate: existingById.has(item.id),
        })),
    ];

    const headerRef = doc(db, "publicCatalogs", catalogId);
    const firstChunk = ops.slice(0, 59);
    const firstBatch = writeBatch(db);

    if (headerExists) {
      firstBatch.update(headerRef, {
        storeName: activeStoreName,
        catalogLabel: activeCatalogLabel,
        priceTier: effectivePriceTier,
        ntfyTopic: activeNtfyTopic,
        whatsappNumber: activeWhatsAppNumber,
        shortUrl: activeShortUrl,
        shortUrlAlias: activeShortUrlAlias,
        sourceListId: safeSourceListId,
        sourceListName: safeSourceListName,
        itemCount: preparedItems.length,
        published: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      firstBatch.set(headerRef, {
        id: catalogId,
        ownerId: uid,
        storeName: activeStoreName,
        catalogLabel: activeCatalogLabel,
        priceTier: effectivePriceTier,
        heroBadge: existingSettings?.heroBadge || "",
        heroSubtitle: existingSettings?.heroSubtitle || "",
        bannerDataUrl: existingSettings?.bannerDataUrl || "",
        accentTheme: existingSettings?.accentTheme || "burgundy",
        cardLayout: existingSettings?.cardLayout || "grid",
        showOutOfStock: existingSettings?.showOutOfStock ?? true,
        showStockQty: existingSettings?.showStockQty ?? true,
        applyPromotions: existingSettings?.applyPromotions ?? true,
        minOrderAmount: existingSettings?.minOrderAmount ?? 0,
        minOrderUnits: existingSettings?.minOrderUnits ?? 0,
        ntfyTopic: activeNtfyTopic,
        whatsappNumber: activeWhatsAppNumber,
        shortUrl: activeShortUrl,
        shortUrlAlias: activeShortUrlAlias,
        logoDataUrl: baseSettings?.logoDataUrl || "",
        logoUrl: baseSettings?.logoUrl || "",
        storeAddress: baseSettings?.storeAddress || "",
        googleMapsUrl: baseSettings?.googleMapsUrl || "",
        instagramUrl: baseSettings?.instagramUrl || "",
        storeInfoText: baseSettings?.storeInfoText || "",
        defaultShippingCost: baseSettings?.defaultShippingCost ?? 0,
        freeShippingEnabled: baseSettings?.freeShippingEnabled ?? false,
        freeShippingThreshold: baseSettings?.freeShippingThreshold ?? 0,
        shippingZones: baseSettings?.shippingZones ?? [],
        sourceListId: safeSourceListId,
        sourceListName: safeSourceListName,
        itemCount: preparedItems.length,
        published: true,
        publishedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (const op of firstChunk) {
      if (op.kind === "delete") {
        firstBatch.delete(doc(db, "publicCatalogs", catalogId, "items", op.itemId));
      } else if (op.isUpdate) {
        firstBatch.update(doc(db, "publicCatalogs", catalogId, "items", op.item.id), {
          nombre: op.item.nombre,
          bodega: op.item.bodega,
          varietal: op.item.varietal,
          tipo: op.item.tipo,
          cosecha: op.item.cosecha,
          region: op.item.region,
          precio: op.item.precio,
          imageDataUrl: op.item.imageDataUrl,
          imageUrl: op.item.imageUrl,
          orderIndex: op.item.orderIndex,
          stock: op.item.stock,
          outOfStock: op.item.outOfStock,
          published: true,
          variants: op.item.variants,
          updatedAt: serverTimestamp(),
        });
      } else {
        firstBatch.set(doc(db, "publicCatalogs", catalogId, "items", op.item.id), {
          id: op.item.id,
          catalogId,
          ownerId: uid,
          nombre: op.item.nombre,
          bodega: op.item.bodega,
          varietal: op.item.varietal,
          tipo: op.item.tipo,
          cosecha: op.item.cosecha,
          region: op.item.region,
          precio: op.item.precio,
          imageDataUrl: op.item.imageDataUrl,
          imageUrl: op.item.imageUrl,
          orderIndex: op.item.orderIndex,
          stock: op.item.stock,
          outOfStock: op.item.outOfStock,
          published: true,
          variants: op.item.variants,
          updatedAt: serverTimestamp(),
        });
      }
    }

    await firstBatch.commit();

    for (let i = 59; i < ops.length; i += 60) {
      const chunk = ops.slice(i, i + 60);
      const batch = writeBatch(db);
      for (const op of chunk) {
        if (op.kind === "delete") {
          batch.delete(doc(db, "publicCatalogs", catalogId, "items", op.itemId));
        } else if (op.isUpdate) {
          batch.update(doc(db, "publicCatalogs", catalogId, "items", op.item.id), {
            nombre: op.item.nombre,
            bodega: op.item.bodega,
            varietal: op.item.varietal,
            tipo: op.item.tipo,
            cosecha: op.item.cosecha,
            region: op.item.region,
            precio: op.item.precio,
            imageDataUrl: op.item.imageDataUrl,
            imageUrl: op.item.imageUrl,
            orderIndex: op.item.orderIndex,
            stock: op.item.stock,
            outOfStock: op.item.outOfStock,
            published: true,
            variants: op.item.variants,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(doc(db, "publicCatalogs", catalogId, "items", op.item.id), {
            id: op.item.id,
            catalogId,
            ownerId: uid,
            nombre: op.item.nombre,
            bodega: op.item.bodega,
            varietal: op.item.varietal,
            tipo: op.item.tipo,
            cosecha: op.item.cosecha,
            region: op.item.region,
            precio: op.item.precio,
            imageDataUrl: op.item.imageDataUrl,
            imageUrl: op.item.imageUrl,
            orderIndex: op.item.orderIndex,
            stock: op.item.stock,
            outOfStock: op.item.outOfStock,
            published: true,
            variants: op.item.variants,
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
    }

    notePublishedCatalogItemMembership(
      uid,
      catalogId,
      preparedItems.map((it) => it.id)
    );

    const nowIso = new Date().toISOString();
    const publishedSummary: PublicCatalogSummary = {
      catalogId,
      ownerId: uid,
      catalogLabel: activeCatalogLabel,
      priceTier: effectivePriceTier,
      storeName: activeStoreName,
      heroBadge: existingSettings?.heroBadge || "",
      heroSubtitle: existingSettings?.heroSubtitle || "",
      bannerDataUrl: existingSettings?.bannerDataUrl || "",
      accentTheme: existingSettings?.accentTheme || "burgundy",
      cardLayout: existingSettings?.cardLayout || "grid",
      showOutOfStock: existingSettings?.showOutOfStock ?? true,
      showStockQty: existingSettings?.showStockQty ?? true,
      applyPromotions: existingSettings?.applyPromotions ?? true,
      minOrderAmount: existingSettings?.minOrderAmount ?? 0,
      minOrderUnits: existingSettings?.minOrderUnits ?? 0,
      ntfyTopic: activeNtfyTopic,
      whatsappNumber: activeWhatsAppNumber,
      shortUrl: activeShortUrl,
      shortUrlAlias: activeShortUrlAlias,
      logoDataUrl: baseSettings?.logoDataUrl || "",
      logoUrl: baseSettings?.logoUrl || "",
      storeAddress: baseSettings?.storeAddress || "",
      googleMapsUrl: baseSettings?.googleMapsUrl || "",
      instagramUrl: baseSettings?.instagramUrl || "",
      storeInfoText: baseSettings?.storeInfoText || "",
      defaultShippingCost: baseSettings?.defaultShippingCost ?? 0,
      freeShippingEnabled: baseSettings?.freeShippingEnabled ?? false,
      freeShippingThreshold: baseSettings?.freeShippingThreshold ?? 0,
      shippingZones: baseSettings?.shippingZones ?? [],
      sourceListId: safeSourceListId,
      sourceListName: safeSourceListName,
      itemCount: preparedItems.length,
      published: true,
      publishedAt: existingPublishedAt || nowIso,
      updatedAt: nowIso,
    };
    void writePublicCatalogLocalSnapshot(catalogId, publishedSummary, preparedItems);
    return publishedSummary;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes("no tiene productos con precio") ||
        error.message.includes("máximo de 2 catálogos"))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, "publicCatalogs");
  }
}

const PUBLIC_CACHE_DB = "cavascan_public_catalog_db";
const PUBLIC_CACHE_STORE = "catalogs";

interface CachedPublicCatalogSnapshot {
  catalogId: string;
  updatedAt: string;
  itemCount: number;
  catalog: PublicCatalogSummary;
  items: PublicCatalogItem[];
  savedAt: number;
}

let openPublicCatalogDbPromise: Promise<IDBDatabase> | null = null;

function openPublicCatalogCacheDb(): Promise<IDBDatabase> {
  if (openPublicCatalogDbPromise) {
    return openPublicCatalogDbPromise;
  }
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      openPublicCatalogDbPromise = null;
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(PUBLIC_CACHE_DB, 1);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(PUBLIC_CACHE_STORE)) {
        idb.createObjectStore(PUBLIC_CACHE_STORE, { keyPath: "catalogId" });
      }
    };
    req.onblocked = () => {
      openPublicCatalogDbPromise = null;
    };
    req.onsuccess = () => {
      const idb = req.result;
      idb.onversionchange = () => {
        try {
          idb.close();
        } catch {
          // Ignore close errors
        }
        openPublicCatalogDbPromise = null;
      };
      idb.onclose = () => {
        openPublicCatalogDbPromise = null;
      };
      idb.onerror = () => {
        openPublicCatalogDbPromise = null;
      };
      resolve(idb);
    };
    req.onerror = () => {
      openPublicCatalogDbPromise = null;
      reject(req.error ?? new Error("IndexedDB error"));
    };
  });
  openPublicCatalogDbPromise = promise;
  return promise;
}

async function readPublicCatalogLocalSnapshot(
  catalogId: string
): Promise<CachedPublicCatalogSnapshot | null> {
  try {
    const idb = await openPublicCatalogCacheDb();
    return await new Promise((resolve) => {
      const tx = idb.transaction(PUBLIC_CACHE_STORE, "readonly");
      const req = tx.objectStore(PUBLIC_CACHE_STORE).get(catalogId);
      req.onsuccess = () => resolve((req.result as CachedPublicCatalogSnapshot) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writePublicCatalogLocalSnapshot(
  catalogId: string,
  catalog: PublicCatalogSummary,
  items: Array<Omit<PublicCatalogItem, "catalogId"> & { catalogId?: string }>
): Promise<void> {
  try {
    const idb = await openPublicCatalogCacheDb();
    const record: CachedPublicCatalogSnapshot = {
      catalogId,
      updatedAt: catalog.updatedAt,
      itemCount: catalog.itemCount,
      catalog,
      items: items.map((it) => ({ ...it, catalogId })),
      savedAt: Date.now(),
    };
    await new Promise<void>((resolve) => {
      const tx = idb.transaction(PUBLIC_CACHE_STORE, "readwrite");
      const req = tx.objectStore(PUBLIC_CACHE_STORE).put(record);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    });
  } catch {
    // Ignore IndexedDB quota/privacy errors
  }
}

export async function fetchPublicCatalog(
  catalogId = DEFAULT_PUBLIC_CATALOG_ID
): Promise<{
  catalog: PublicCatalogSummary | null;
  items: PublicCatalogItem[];
}> {
  const safeId = sanitizeFirestoreId(catalogId, DEFAULT_PUBLIC_CATALOG_ID);
  const path = `publicCatalogs/${safeId}`;
  const localCached = await readPublicCatalogLocalSnapshot(safeId);

  try {
    const headerSnap = await getDoc(doc(db, "publicCatalogs", safeId));
    if (!headerSnap.exists()) {
      return { catalog: null, items: [] };
    }
    const headerData = headerSnap.data() as Record<string, unknown>;
    if (headerData.published !== true) {
      return { catalog: null, items: [] };
    }

    const headerSummary = docToPublicCatalogSummary(safeId, headerData);

    // If catalog hasn't changed since last visit, reuse cached items (1 read instead of 70+)
    if (
      localCached &&
      localCached.updatedAt === headerSummary.updatedAt &&
      localCached.itemCount === headerSummary.itemCount &&
      localCached.items.length > 0 &&
      localCached.items.some((it) => it.region !== undefined)
    ) {
      return {
        catalog: headerSummary,
        items: localCached.items,
      };
    }

    const itemsSnap = await getDocs(
      query(
        collection(db, "publicCatalogs", safeId, "items"),
        where("published", "==", true)
      )
    );

    const items: PublicCatalogItem[] = [];
    for (const d of itemsSnap.docs) {
      const data = d.data() as Record<string, unknown>;
      const precio = typeof data.precio === "number" ? data.precio : 0;
      if (!Number.isFinite(precio) || precio <= 0) continue;
      const variants = parseVariantsFromDoc(data.variants);
      const rawStock =
        typeof data.stock === "number" && Number.isFinite(data.stock)
          ? Math.max(0, Math.round(data.stock))
          : undefined;
      items.push({
        id: String(data.id || d.id),
        catalogId: safeId,
        nombre: String(data.nombre || ""),
        bodega: String(data.bodega || ""),
        varietal: String(data.varietal || ""),
        tipo: sanitizeArticleCategory(data.tipo, "Tinto"),
        cosecha: String(data.cosecha || ""),
        region: String(data.region || ""),
        precio,
        imageDataUrl: String(data.imageDataUrl || ""),
        imageUrl: String(data.imageUrl || ""),
        orderIndex: Number(data.orderIndex ?? 0),
        ...(rawStock !== undefined ? { stock: rawStock } : {}),
        outOfStock: Boolean(data.outOfStock) || rawStock === 0,
        ...(variants ? { variants } : {}),
      });
    }

    items.sort((a, b) => a.orderIndex - b.orderIndex);
    void writePublicCatalogLocalSnapshot(safeId, headerSummary, items);

    return {
      catalog: headerSummary,
      items,
    };
  } catch (error) {
    if (localCached && localCached.items.length > 0 && isFirestoreQuotaError(error)) {
      return {
        catalog: localCached.catalog,
        items: localCached.items,
      };
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

// ============================================================
// POS Sales & Editable Non-Fiscal Ticket Settings (Etapa 1)
// ============================================================

export const VALID_SINGLE_PAY_METHODS: readonly PosSinglePaymentMethod[] = [
  "Efectivo",
  "Transferencia",
  "QR",
  "QR Mercado Pago",
  "QR Cuenta DNI",
  "QR MODO",
  "QR Otros",
  "Posnet Debito",
  "Posnet Credito",
  "Cuenta Corriente",
];

export const VALID_PAY_METHODS: readonly PosPaymentMethod[] = [
  ...VALID_SINGLE_PAY_METHODS,
  "Mixto",
];

export function parsePromoComboComponents(raw: unknown): OrderComboComponent[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const out: OrderComboComponent[] = [];
  for (let i = 0; i < raw.length && out.length < 30; i++) {
    const c = (raw[i] ?? {}) as Record<string, unknown>;
    const wineId = clampString(c.wineId, 128);
    if (!wineId) continue;
    out.push({
      wineId: sanitizeFirestoreId(wineId, "item"),
      variantId: clampString(c.variantId, 128),
      nombre: clampString(c.nombre, 200) || "Producto",
      variantLabel: cleanOrderVariantLabel(c.variantLabel),
      qty: Math.min(1000, Math.max(1, Math.round(Number(c.qty) || 1))),
    });
  }
  return out;
}

export function sanitizePromoType(raw: unknown): PromotionType | undefined {
  return raw === "combo" ||
    raw === "product_qty" ||
    raw === "winery_qty" ||
    raw === "category_qty"
    ? raw
    : undefined;
}

function docToPosSale(docId: string, data: Record<string, unknown>): PosSale {
  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items: PosSaleItem[] = rawItems.slice(0, 100).map((it) => {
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
      ...(promoId ? { promoId } : {}),
      ...(promoName ? { promoName } : {}),
      ...(promoType ? { promoType } : {}),
      ...(comboComponents.length > 0 ? { comboComponents } : {}),
    };
  });

  const rawPayments = Array.isArray(data.payments) ? data.payments : [];
  const payments: PosPaymentSplit[] = rawPayments.slice(0, 6).map((p) => {
    const row = (p ?? {}) as Record<string, unknown>;
    const rawMethod = row.method === ("QR" as any) ? "QR Otros" : row.method;
    const method = VALID_SINGLE_PAY_METHODS.includes(rawMethod as PosSinglePaymentMethod)
      ? (rawMethod as PosSinglePaymentMethod)
      : "Efectivo";
    return {
      method,
      amount: clampNumberOrNull(row.amount) ?? 0,
      reference: clampString(row.reference, 80),
    };
  });

  const rawPayMethod = data.paymentMethod === ("QR" as any) ? "QR Otros" : data.paymentMethod;
  const paymentMethod: PosPaymentMethod = VALID_PAY_METHODS.includes(
    rawPayMethod as PosPaymentMethod
  )
    ? (rawPayMethod as PosPaymentMethod)
    : "Efectivo";

  const createdAt = timestampToIso(data.createdAt);
  const customerId = clampString(data.customerId, 128);
  const soldByUid = clampString(data.soldByUid, 128);
  const soldByName = clampString(data.soldByName, 120);
  const soldByRole =
    data.soldByRole === "employee" ||
    data.soldByRole === "owner" ||
    data.soldByRole === "superadmin"
      ? data.soldByRole
      : undefined;
  return {
    id: String(data.id || docId),
    ticketNumber: Math.max(1, Math.round(Number(data.ticketNumber) || 1)),
    ...(customerId ? { customerId } : {}),
    customerName: clampString(data.customerName, 120),
    notes: clampString(data.notes, 300),
    items,
    subtotal: clampNumberOrNull(data.subtotal) ?? 0,
    adjustmentAmount:
      typeof data.adjustmentAmount === "number" && Number.isFinite(data.adjustmentAmount)
        ? Math.max(-1_000_000_000, Math.min(1_000_000_000, data.adjustmentAmount))
        : 0,
    adjustmentLabel: clampString(data.adjustmentLabel, 80),
    total: clampNumberOrNull(data.total) ?? 0,
    paymentMethod,
    ...(data.priceTier === "wholesale" || data.priceTier === "retail"
      ? { priceTier: data.priceTier }
      : {}),
    payments:
      payments.length > 0
        ? payments
        : [{ method: "Efectivo", amount: clampNumberOrNull(data.total) ?? 0, reference: "" }],
    cashTendered: clampNumberOrNull(data.cashTendered),
    changeDue: clampNumberOrNull(data.changeDue),
    stockUpdated: Boolean(data.stockUpdated),
    status: data.status === "voided" ? "voided" : "completed",
    ...(soldByUid ? { soldByUid } : {}),
    ...(soldByName ? { soldByName } : {}),
    ...(soldByRole ? { soldByRole } : {}),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserPosSales(
  uid: string,
  onData: (sales: PosSale[]) => void,
  onError?: (err: Error) => void,
  maxItems = 250
): Unsubscribe {
  const path = "posSales";
  const safeLimit = Math.max(20, Math.min(1000, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, path),
    where("ownerId", "==", uid),
    orderBy("createdAt", "desc"),
    limit(safeLimit)
  );
  const fallbackQ = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        docToPosSale(d.id, d.data() as Record<string, unknown>)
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

export async function fetchPosSalesPage(
  uid: string,
  pageSize = 200,
  cursorDoc?: QueryDocumentSnapshot | null
): Promise<{
  items: PosSale[];
  lastDoc: QueryDocumentSnapshot | null;
  hasMore: boolean;
}> {
  const safeLimit = Math.max(10, Math.min(500, Math.round(pageSize)));
  const constraints = [
    where("ownerId", "==", uid),
    orderBy("createdAt", "desc"),
    ...(cursorDoc ? [startAfter(cursorDoc)] : []),
    limit(safeLimit),
  ];
  try {
    const snap = await getDocs(query(collection(db, "posSales"), ...constraints));
    const items = snap.docs.map((d) =>
      docToPosSale(d.id, d.data() as Record<string, unknown>)
    );
    return {
      items,
      lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
      hasMore: snap.docs.length === safeLimit,
    };
  } catch (err) {
    if (isFirestoreIndexError(err) && !cursorDoc) {
      const snap = await getDocs(query(collection(db, "posSales"), where("ownerId", "==", uid)));
      const items = snap.docs
        .map((d) => docToPosSale(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      return { items, lastDoc: null, hasMore: false };
    }
    throw err;
  }
}

export interface PosStockDecrementUpdate {
  wineId: string;
  nextCantidad: number;
  nextOutOfStock: boolean;
  delta?: number;
}

function sanitizePosSaleItemsForFirestore(
  items: PosSaleItem[]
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
      ...(promoId ? { promoId } : {}),
      ...(promoName ? { promoName } : {}),
      ...(promoType ? { promoType } : {}),
      ...(comboComponents.length > 0 ? { comboComponents } : {}),
    };
  });
}

export async function commitPosSaleWithStockUpdate(
  uid: string,
  sale: PosSale,
  stockUpdates: PosStockDecrementUpdate[]
): Promise<void> {
  const safeSaleId = sanitizeFirestoreId(sale.id, "pos");
  const path = `posSales/${safeSaleId}`;

  const safeItems = sanitizePosSaleItemsForFirestore(sale.items);

  const safePayments = sale.payments.slice(0, 6).map((p) => ({
    method: VALID_SINGLE_PAY_METHODS.includes(p.method) ? p.method : "Efectivo",
    amount: clampNumberOrNull(p.amount) ?? 0,
    reference: clampString(p.reference, 80),
  }));

  const safeCustomerId = clampString(sale.customerId, 128);
  const safeCustomerName = clampString(sale.customerName, 120);
  const cuentaCorrienteAmount = safePayments
    .filter((p) => p.method === "Cuenta Corriente")
    .reduce((acc, p) => acc + p.amount, 0);

  const safeSoldByUid = clampString(sale.soldByUid, 128);
  const safeSoldByName = clampString(sale.soldByName, 120);
  const safeSoldByRole =
    sale.soldByRole === "employee" ||
    sale.soldByRole === "owner" ||
    sale.soldByRole === "superadmin"
      ? sale.soldByRole
      : undefined;

  try {
    const saleRef = doc(db, "posSales", safeSaleId);
    const salePayload = {
      id: safeSaleId,
      ownerId: uid,
      ticketNumber: Math.min(99_999_999, Math.max(1, Math.round(sale.ticketNumber || 1))),
      ...(safeCustomerId ? { customerId: safeCustomerId } : {}),
      customerName: safeCustomerName,
      notes: clampString(sale.notes, 300),
      items: safeItems,
      subtotal: clampNumberOrNull(sale.subtotal) ?? 0,
      adjustmentAmount: Math.max(
        -1_000_000_000,
        Math.min(1_000_000_000, Math.round((Number(sale.adjustmentAmount) || 0) * 100) / 100)
      ),
      adjustmentLabel: clampString(sale.adjustmentLabel, 80),
      total: clampNumberOrNull(sale.total) ?? 0,
      paymentMethod: VALID_PAY_METHODS.includes(sale.paymentMethod)
        ? sale.paymentMethod
        : "Efectivo",
      priceTier: sale.priceTier === "wholesale" ? "wholesale" : "retail",
      payments:
        safePayments.length > 0
          ? safePayments
          : [{ method: "Efectivo", amount: clampNumberOrNull(sale.total) ?? 0, reference: "" }],
      cashTendered: clampNumberOrNull(sale.cashTendered),
      changeDue: clampNumberOrNull(sale.changeDue),
      stockUpdated: Boolean(sale.stockUpdated),
      status: "completed",
      ...(safeSoldByUid ? { soldByUid: safeSoldByUid } : {}),
      ...(safeSoldByName ? { soldByName: safeSoldByName } : {}),
      ...(safeSoldByRole ? { soldByRole: safeSoldByRole } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const catalogStockSyncs = await withServerRecheck<CatalogStockSyncEntry[]>(
      async (preferServer) => {
        if (preferServer) {
          const existingSaleSnap = await readWineDocPreferServer(saleRef);
          if (existingSaleSnap.exists()) {
            return [];
          }
        }

        const batch = writeBatch(db);
        batch.set(saleRef, salePayload);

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

        if (safeCustomerId && cuentaCorrienteAmount > 0) {
          const movId = sanitizeFirestoreId(`cdm_${safeSaleId}`, "cdm");
          const movRef = doc(db, "customerDebtMovements", movId);
          const movSnap = preferServer ? await readWineDocPreferServer(movRef) : null;
          if (!movSnap || !movSnap.exists()) {
            const todayIso = getTodayIsoDate();
            const ticketLabel = `#${String(sale.ticketNumber || 1).padStart(5, "0")}`;
            batch.set(movRef, {
              id: movId,
              ownerId: uid,
              customerId: safeCustomerId,
              customerName: safeCustomerName || "Cliente",
              kind: "debt",
              saleId: safeSaleId,
              ticketLabel: `Ticket ${ticketLabel}`,
              movementDate: todayIso,
              dueDate: todayIso,
              amount: Math.min(1_000_000_000, Math.round(cuentaCorrienteAmount * 100) / 100),
              paymentMethod: "Cuenta Corriente",
              reference: ticketLabel,
              notes: clampString(sale.notes || `Venta en Cuenta Corriente (${ticketLabel})`, 500),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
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

export async function voidPosSaleInFirestore(saleId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(saleId, "pos");
  const path = `posSales/${safeId}`;
  const saleRef = doc(db, "posSales", safeId);
  try {
    await updateDoc(saleRef, {
      status: "voided",
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (!isFirestoreOfflineError(error) && !isFirestoreQuotaError(error)) {
      try {
        const snap = await readWineDocPreferServer(saleRef);
        if (!snap.exists() || snap.data()?.status === "voided") {
          return;
        }
      } catch {
        // Fall through to structured error handler
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updatePosSaleInFirestore(sale: PosSale): Promise<void> {
  const safeSaleId = sanitizeFirestoreId(sale.id, "pos");
  const path = `posSales/${safeSaleId}`;
  const saleRef = doc(db, "posSales", safeSaleId);

  const safeItems = sanitizePosSaleItemsForFirestore(sale.items);

  const safePayments = sale.payments.slice(0, 6).map((p) => ({
    method: VALID_SINGLE_PAY_METHODS.includes(p.method) ? p.method : "Efectivo",
    amount: clampNumberOrNull(p.amount) ?? 0,
    reference: clampString(p.reference, 80),
  }));

  const safeTotal = clampNumberOrNull(sale.total) ?? 0;

  try {
    await updateDoc(saleRef, {
      ...(sale.customerId !== undefined
        ? { customerId: clampString(sale.customerId, 128) }
        : {}),
      customerName: clampString(sale.customerName, 120),
      notes: clampString(sale.notes, 300),
      items: safeItems,
      subtotal: clampNumberOrNull(sale.subtotal) ?? 0,
      adjustmentAmount: Math.max(
        -1_000_000_000,
        Math.min(1_000_000_000, Math.round((Number(sale.adjustmentAmount) || 0) * 100) / 100)
      ),
      adjustmentLabel: clampString(sale.adjustmentLabel, 80),
      total: safeTotal,
      paymentMethod: VALID_PAY_METHODS.includes(sale.paymentMethod)
        ? sale.paymentMethod
        : "Efectivo",
      ...(sale.priceTier
        ? { priceTier: sale.priceTier === "wholesale" ? "wholesale" : "retail" }
        : {}),
      payments:
        safePayments.length > 0
          ? safePayments
          : [{ method: "Efectivo", amount: safeTotal, reference: "" }],
      cashTendered: clampNumberOrNull(sale.cashTendered),
      changeDue: clampNumberOrNull(sale.changeDue),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (!isFirestoreOfflineError(error) && !isFirestoreQuotaError(error)) {
      try {
        const snap = await readWineDocPreferServer(saleRef);
        if (!snap.exists() || snap.data()?.status === "voided") {
          return;
        }
      } catch {
        // Fall through to structured error handler
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePosSaleInFirestore(
  saleId: string,
  stockRestorations: PosStockDecrementUpdate[] = [],
  linkedDebtMovementIds: string[] = [],
  ownerUid?: string
): Promise<void> {
  const safeSaleId = sanitizeFirestoreId(saleId, "pos");
  const path = `posSales/${safeSaleId}`;
  try {
    const saleRef = doc(db, "posSales", safeSaleId);
    const catalogStockSyncs = await withServerRecheck<CatalogStockSyncEntry[]>(
      async (preferServer) => {
        const initialSaleSnap = await readDocWithMode(saleRef, preferServer);
        const verifiedSaleSnap =
          !initialSaleSnap.exists() && !preferServer
            ? await readWineDocPreferServer(saleRef)
            : initialSaleSnap;
        const saleExists = verifiedSaleSnap.exists();

        const [stockSnapshots, movChecks] = await Promise.all([
          saleExists
            ? Promise.all(
                stockRestorations.map(async (st) => {
                  const safeWineId = sanitizeFirestoreId(st.wineId, "wine");
                  const wineRef = doc(db, "wines", safeWineId);
                  const snap = await readDocWithMode(wineRef, preferServer);
                  return { st, safeWineId, wineRef, snap };
                })
              )
            : Promise.resolve([]),
          Promise.all(
            linkedDebtMovementIds.map(async (movId) => {
              const movRef = doc(
                db,
                "customerDebtMovements",
                sanitizeFirestoreId(movId, "cdm")
              );
              const movSnap = await readDocWithMode(movRef, preferServer);
              return { movRef, exists: movSnap.exists() };
            })
          ),
        ]);

        const batch = writeBatch(db);
        let opsCount = 0;
        if (saleExists) {
          batch.delete(saleRef);
          opsCount += 1;
        }
        const nextCatalogSyncs: CatalogStockSyncEntry[] = [];
        for (const { st, safeWineId, wineRef, snap } of stockSnapshots) {
          let nextCant = Math.min(100_000, Math.max(-100_000, Math.round(st.nextCantidad)));
          if (snap.exists()) {
            const data = snap.data() as Record<string, unknown>;
            const currentCantidad =
              typeof data.cantidad === "number" && Number.isFinite(data.cantidad)
                ? Math.min(100_000, Math.max(-100_000, Math.round(data.cantidad)))
                : 0;
            if (typeof st.delta === "number" && Number.isFinite(st.delta)) {
              nextCant = Math.min(
                100_000,
                Math.max(-100_000, Math.round(currentCantidad + st.delta))
              );
            } else {
              nextCant = Math.max(nextCant, currentCantidad);
            }
            const nextOut = nextCant <= 0;
            batch.update(wineRef, {
              cantidad: nextCant,
              outOfStock: nextOut,
              updatedAt: serverTimestamp(),
            });
            opsCount += 1;
            nextCatalogSyncs.push({
              wineId: safeWineId,
              stock: Math.max(0, nextCant),
              outOfStock: nextOut,
            });
          }
        }
        for (const { movRef, exists } of movChecks) {
          if (exists) {
            batch.delete(movRef);
            opsCount += 1;
          }
        }
        if (opsCount > 0) {
          await batch.commit();
        }
        return nextCatalogSyncs;
      }
    );
    if (ownerUid && catalogStockSyncs.length > 0) {
      void syncWineStockToPublishedCatalogs(ownerUid, catalogStockSyncs);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

const posConfigMemoryCache = new Map<string, { ts: number; value: PosTicketTemplate | null }>();
const CONFIG_MEMORY_CACHE_TTL_MS = 120_000;

export function subscribePosConfigFromFirestore(
  uid: string,
  fallbackStoreName: string | undefined,
  onData: (config: PosTicketTemplate | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const safeUid = sanitizeFirestoreId(uid, "user");
  const path = `posConfigs/${safeUid}`;
  return subscribeResilientDoc(
    doc(db, "posConfigs", safeUid),
    (snap) => {
      if (!snap.exists()) {
        posConfigMemoryCache.set(safeUid, { ts: Date.now(), value: null });
        onData(null);
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      const parsed = sanitizePosTicketTemplate(
        {
          ...(data as Partial<PosTicketTemplate>),
          updatedAt: timestampToIso(data.updatedAt),
        },
        fallbackStoreName
      );
      posConfigMemoryCache.set(safeUid, { ts: Date.now(), value: parsed });
      onData(parsed);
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

export async function loadPosConfigFromFirestore(
  uid: string,
  fallbackStoreName?: string
): Promise<PosTicketTemplate | null> {
  const safeUid = sanitizeFirestoreId(uid, "user");
  const cached = posConfigMemoryCache.get(safeUid);
  if (cached && Date.now() - cached.ts < CONFIG_MEMORY_CACHE_TTL_MS) {
    return cached.value;
  }
  const path = `posConfigs/${safeUid}`;
  try {
    const snap = await getDoc(doc(db, "posConfigs", safeUid));
    if (!snap.exists()) {
      posConfigMemoryCache.set(safeUid, { ts: Date.now(), value: null });
      return null;
    }
    const data = snap.data() as Record<string, unknown>;
    const parsed = sanitizePosTicketTemplate(
      {
        ...(data as Partial<PosTicketTemplate>),
        updatedAt: timestampToIso(data.updatedAt),
      },
      fallbackStoreName
    );
    posConfigMemoryCache.set(safeUid, { ts: Date.now(), value: parsed });
    return parsed;
  } catch (error) {
    if (isFirestoreQuotaError(error)) return null;
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function savePosConfigToFirestore(
  uid: string,
  tpl: PosTicketTemplate
): Promise<PosTicketTemplate> {
  const safeUid = sanitizeFirestoreId(uid, "user");
  const path = `posConfigs/${safeUid}`;
  const clean = sanitizePosTicketTemplate(tpl);
  const ref = doc(db, "posConfigs", safeUid);

  const payload = {
    ownerId: safeUid,
    paperWidthMm: clean.paperWidthMm,
    fontSize: clean.fontSize,
    storeTitle: clean.storeTitle,
    storeSubtitle: clean.storeSubtitle,
    address: clean.address,
    phone: clean.phone,
    cuitOrSocial: clean.cuitOrSocial,
    nonFiscalLegend: clean.nonFiscalLegend,
    footerLine1: clean.footerLine1,
    footerLine2: clean.footerLine2,
    showLogoMonogram: clean.showLogoMonogram,
    showTicketNumber: clean.showTicketNumber,
    showTimestamp: clean.showTimestamp,
    showCustomerName: clean.showCustomerName,
    showSku: clean.showSku,
    showUnitBreakdown: clean.showUnitBreakdown,
    showPaymentBreakdown: clean.showPaymentBreakdown,
    autoCut: clean.autoCut,
    transferAlias: clean.transferAlias,
    nextTicketNumber: clean.nextTicketNumber,
    nextQuoteNumber: clean.nextQuoteNumber ?? 1,
    updatedAt: serverTimestamp(),
  };

  try {
    await withServerRecheck(async (preferServer) => {
      const snap = await readDocWithMode(ref, preferServer);
      if (snap.exists()) {
        const { ownerId: _ownerId, ...mutable } = payload;
        await updateDoc(ref, mutable);
      } else {
        const batch = writeBatch(db);
        batch.set(ref, payload);
        await batch.commit();
      }
    });
    const saved = { ...clean, updatedAt: new Date().toISOString() };
    posConfigMemoryCache.set(safeUid, { ts: Date.now(), value: saved });
    return saved;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function incrementPosTicketNumberInFirestore(
  uid: string,
  nextTicketNumber: number
): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, "user");
  const path = `posConfigs/${safeUid}`;
  const cleanNum = Math.min(99_999_999, Math.max(1, Math.round(nextTicketNumber)));
  const ref = doc(db, "posConfigs", safeUid);
  try {
    const resolvedNum = await withServerRecheck<number>(async (preferServer) => {
      const snap = await readDocWithMode(ref, preferServer);
      if (snap.exists()) {
        const existingData = snap.data() as Record<string, unknown>;
        const existingNum = Math.max(1, Math.round(Number(existingData.nextTicketNumber) || 1));
        const monotonicNum = Math.min(99_999_999, Math.max(existingNum, cleanNum));
        if (monotonicNum > existingNum) {
          await updateDoc(ref, {
            nextTicketNumber: monotonicNum,
            updatedAt: serverTimestamp(),
          });
        }
        return monotonicNum;
      }
      const defaults = sanitizePosTicketTemplate({ nextTicketNumber: cleanNum });
      const batch = writeBatch(db);
      batch.set(ref, {
        ownerId: safeUid,
        paperWidthMm: defaults.paperWidthMm,
        fontSize: defaults.fontSize,
        storeTitle: defaults.storeTitle,
        storeSubtitle: defaults.storeSubtitle,
        address: defaults.address,
        phone: defaults.phone,
        cuitOrSocial: defaults.cuitOrSocial,
        nonFiscalLegend: defaults.nonFiscalLegend,
        footerLine1: defaults.footerLine1,
        footerLine2: defaults.footerLine2,
        showLogoMonogram: defaults.showLogoMonogram,
        showTicketNumber: defaults.showTicketNumber,
        showTimestamp: defaults.showTimestamp,
        showCustomerName: defaults.showCustomerName,
        showSku: defaults.showSku,
        showUnitBreakdown: defaults.showUnitBreakdown,
        showPaymentBreakdown: defaults.showPaymentBreakdown,
        autoCut: defaults.autoCut,
        transferAlias: defaults.transferAlias,
        nextTicketNumber: cleanNum,
        nextQuoteNumber: defaults.nextQuoteNumber ?? 1,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      posConfigMemoryCache.set(safeUid, { ts: Date.now(), value: defaults });
      return cleanNum;
    });
    const prevCache = posConfigMemoryCache.get(safeUid)?.value;
    if (prevCache) {
      posConfigMemoryCache.set(safeUid, {
        ts: Date.now(),
        value: { ...prevCache, nextTicketNumber: resolvedNum, updatedAt: new Date().toISOString() },
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function incrementPosQuoteNumberInFirestore(
  uid: string,
  nextQuoteNumber: number
): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, "user");
  const path = `posConfigs/${safeUid}`;
  const cleanNum = Math.min(99_999_999, Math.max(1, Math.round(nextQuoteNumber)));
  const ref = doc(db, "posConfigs", safeUid);
  try {
    const resolvedNum = await withServerRecheck<number>(async (preferServer) => {
      const snap = await readDocWithMode(ref, preferServer);
      if (snap.exists()) {
        const existingData = snap.data() as Record<string, unknown>;
        const existingNum = Math.max(1, Math.round(Number(existingData.nextQuoteNumber) || 1));
        const monotonicNum = Math.min(99_999_999, Math.max(existingNum, cleanNum));
        if (monotonicNum > existingNum) {
          await updateDoc(ref, {
            nextQuoteNumber: monotonicNum,
            updatedAt: serverTimestamp(),
          });
        }
        return monotonicNum;
      }
      const defaults = sanitizePosTicketTemplate({ nextQuoteNumber: cleanNum });
      const batch = writeBatch(db);
      batch.set(ref, {
        ownerId: safeUid,
        paperWidthMm: defaults.paperWidthMm,
        fontSize: defaults.fontSize,
        storeTitle: defaults.storeTitle,
        storeSubtitle: defaults.storeSubtitle,
        address: defaults.address,
        phone: defaults.phone,
        cuitOrSocial: defaults.cuitOrSocial,
        nonFiscalLegend: defaults.nonFiscalLegend,
        footerLine1: defaults.footerLine1,
        footerLine2: defaults.footerLine2,
        showLogoMonogram: defaults.showLogoMonogram,
        showTicketNumber: defaults.showTicketNumber,
        showTimestamp: defaults.showTimestamp,
        showCustomerName: defaults.showCustomerName,
        showSku: defaults.showSku,
        showUnitBreakdown: defaults.showUnitBreakdown,
        showPaymentBreakdown: defaults.showPaymentBreakdown,
        autoCut: defaults.autoCut,
        transferAlias: defaults.transferAlias,
        nextTicketNumber: defaults.nextTicketNumber,
        nextQuoteNumber: cleanNum,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      posConfigMemoryCache.set(safeUid, { ts: Date.now(), value: defaults });
      return cleanNum;
    });
    const prevCache = posConfigMemoryCache.get(safeUid)?.value;
    if (prevCache) {
      posConfigMemoryCache.set(safeUid, {
        ts: Date.now(),
        value: { ...prevCache, nextQuoteNumber: resolvedNum, updatedAt: new Date().toISOString() },
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

const ERP_ALERT_CONFIG_STORAGE_PREFIX = "cavascan_erp_alert_config_v1";

export function loadLocalErpAlertConfig(uid?: string): ErpAlertConfig {
  try {
    const key = uid
      ? `${ERP_ALERT_CONFIG_STORAGE_PREFIX}:${sanitizeFirestoreId(uid, "user")}`
      : ERP_ALERT_CONFIG_STORAGE_PREFIX;
    const raw = window.localStorage.getItem(key);
    if (!raw) return { ...DEFAULT_ERP_ALERT_CONFIG };
    return sanitizeErpAlertConfig(JSON.parse(raw) as Partial<ErpAlertConfig>);
  } catch {
    return { ...DEFAULT_ERP_ALERT_CONFIG };
  }
}

export function saveLocalErpAlertConfig(
  uid: string | undefined,
  config: ErpAlertConfig
): void {
  try {
    const key = uid
      ? `${ERP_ALERT_CONFIG_STORAGE_PREFIX}:${sanitizeFirestoreId(uid, "user")}`
      : ERP_ALERT_CONFIG_STORAGE_PREFIX;
    window.localStorage.setItem(key, JSON.stringify(sanitizeErpAlertConfig(config)));
  } catch {
    // ignore localStorage quota/privacy errors
  }
}

const erpAlertConfigMemoryCache = new Map<string, { ts: number; value: ErpAlertConfig | null }>();

export async function loadErpAlertConfigFromFirestore(
  uid: string
): Promise<ErpAlertConfig | null> {
  const safeUid = sanitizeFirestoreId(uid, "user");
  const cached = erpAlertConfigMemoryCache.get(safeUid);
  if (cached && Date.now() - cached.ts < CONFIG_MEMORY_CACHE_TTL_MS) {
    return cached.value;
  }
  const path = `erpAlertConfigs/${safeUid}`;
  try {
    const snap = await getDoc(doc(db, "erpAlertConfigs", safeUid));
    if (!snap.exists()) {
      erpAlertConfigMemoryCache.set(safeUid, { ts: Date.now(), value: null });
      return null;
    }
    const data = snap.data() as Record<string, unknown>;
    const parsed = sanitizeErpAlertConfig({
      ...(data as Partial<ErpAlertConfig>),
      updatedAt: timestampToIso(data.updatedAt),
    });
    erpAlertConfigMemoryCache.set(safeUid, { ts: Date.now(), value: parsed });
    return parsed;
  } catch (error) {
    if (isFirestoreQuotaError(error)) return null;
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveErpAlertConfigToFirestore(
  uid: string,
  config: ErpAlertConfig
): Promise<ErpAlertConfig> {
  const safeUid = sanitizeFirestoreId(uid, "user");
  const path = `erpAlertConfigs/${safeUid}`;
  const clean = sanitizeErpAlertConfig(config);
  const ref = doc(db, "erpAlertConfigs", safeUid);

  const payload = {
    ownerId: safeUid,
    suppliersChecksEnabled: clean.suppliersChecksEnabled,
    suppliersChecksDays: clean.suppliersChecksDays,
    suppliersDebtsEnabled: clean.suppliersDebtsEnabled,
    suppliersDebtsDays: clean.suppliersDebtsDays,
    suppliersOverdueEnabled: clean.suppliersOverdueEnabled,
    customersChecksEnabled: clean.customersChecksEnabled,
    customersChecksDays: clean.customersChecksDays,
    customersDebtsEnabled: clean.customersDebtsEnabled,
    customersDebtsDays: clean.customersDebtsDays,
    customersOverdueEnabled: clean.customersOverdueEnabled,
    updatedAt: serverTimestamp(),
  };

  try {
    await withServerRecheck(async (preferServer) => {
      const snap = await readDocWithMode(ref, preferServer);
      if (snap.exists()) {
        const { ownerId: _ownerId, ...mutable } = payload;
        await updateDoc(ref, mutable);
      } else {
        const batch = writeBatch(db);
        batch.set(ref, payload);
        await batch.commit();
      }
    });
    const savedConfig = { ...clean, updatedAt: new Date().toISOString() };
    erpAlertConfigMemoryCache.set(safeUid, { ts: Date.now(), value: savedConfig });
    return savedConfig;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================
// ERP Modules: Suppliers, Purchases, Supplier Payments, Customers & Debts
// ============================================================

const VALID_PAYMENT_TERMS: readonly PaymentTermType[] = [
  "immediate",
  "7d",
  "15d",
  "30d",
  "60d",
  "90d",
  "custom",
];

function sanitizePaymentTerm(val: unknown): PaymentTermType {
  return VALID_PAYMENT_TERMS.includes(val as PaymentTermType)
    ? (val as PaymentTermType)
    : "immediate";
}

function sanitizeReceiptType(val: unknown): PurchaseReceiptType {
  return PURCHASE_RECEIPT_TYPES.includes(val as PurchaseReceiptType)
    ? (val as PurchaseReceiptType)
    : "Factura A";
}

function sanitizeSupplierPaymentMethod(val: unknown): SupplierPaymentMethod {
  return SUPPLIER_PAYMENT_METHODS.includes(val as SupplierPaymentMethod)
    ? (val as SupplierPaymentMethod)
    : "Transferencia";
}

function sanitizeCustomerPaymentMethod(val: unknown): CustomerMovementPaymentMethod {
  if (val === "Cuenta Corriente") return "Cuenta Corriente";
  if (val === "Nota de Credito") return "Nota de Credito";
  return CUSTOMER_PAYMENT_METHODS.includes(val as CustomerMovementPaymentMethod)
    ? (val as CustomerMovementPaymentMethod)
    : "Efectivo";
}

function sanitizeCheckStatus(val: unknown): CheckStatus | undefined {
  if (val === "pending" || val === "cleared" || val === "rejected") return val;
  return undefined;
}

export function clampAmount(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(1_000_000_000, Math.round(n * 100) / 100);
}

// ---------- Suppliers ----------

function normalizeStringList(
  raw: unknown,
  maxItems: number,
  maxItemLen: number
): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = clampString(item, maxItemLen);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function docToSupplier(docId: string, data: Record<string, unknown>): Supplier {
  const createdAt = timestampToIso(data.createdAt);
  const wineries = normalizeStringList(data.wineries, 80, 120);
  const suppliedWineIds = normalizeStringList(data.suppliedWineIds, 150, 128);
  const suppliedProductsNote = clampString(data.suppliedProductsNote, 600);
  return {
    id: String(data.id || docId),
    name: clampString(data.name, 150) || "Proveedor",
    cuit: clampString(data.cuit, 32),
    phone: clampString(data.phone, 40),
    email: clampString(data.email, 150),
    address: clampString(data.address, 200),
    category: clampString(data.category, 80),
    defaultTerm: sanitizePaymentTerm(data.defaultTerm),
    defaultTermDays: Math.min(3650, Math.max(0, Math.round(Number(data.defaultTermDays) || 0))),
    notes: clampString(data.notes, 600),
    ...(wineries.length > 0 ? { wineries } : {}),
    ...(suppliedWineIds.length > 0 ? { suppliedWineIds } : {}),
    ...(suppliedProductsNote ? { suppliedProductsNote } : {}),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserSuppliers(
  uid: string,
  onData: (suppliers: Supplier[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "suppliers";
  const q = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeResilientQuery(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        docToSupplier(d.id, d.data() as Record<string, unknown>)
      );
      items.sort((a, b) => a.name.localeCompare(b.name, "es"));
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

export async function saveSupplierInFirestore(
  uid: string,
  supplier: Omit<Supplier, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  }
): Promise<Supplier> {
  const safeId = sanitizeFirestoreId(supplier.id || `sup_${Date.now()}`, "sup");
  const path = `suppliers/${safeId}`;
  const ref = doc(db, "suppliers", safeId);

  const wineries = normalizeStringList(supplier.wineries, 80, 120);
  const suppliedWineIds = normalizeStringList(supplier.suppliedWineIds, 150, 128);
  const suppliedProductsNote = clampString(supplier.suppliedProductsNote, 600);

  const mutable = {
    name: clampString(supplier.name, 150) || "Proveedor",
    cuit: clampString(supplier.cuit, 32),
    phone: clampString(supplier.phone, 40),
    email: clampString(supplier.email, 150),
    address: clampString(supplier.address, 200),
    category: clampString(supplier.category, 80),
    defaultTerm: sanitizePaymentTerm(supplier.defaultTerm),
    defaultTermDays: Math.min(3650, Math.max(0, Math.round(Number(supplier.defaultTermDays) || 0))),
    notes: clampString(supplier.notes, 600),
    wineries,
    suppliedWineIds,
    suppliedProductsNote,
    updatedAt: serverTimestamp(),
  };

  try {
    await withServerRecheck(async (preferServer) => {
      const snap = await readDocWithMode(ref, preferServer);
      if (snap.exists()) {
        const existingData = snap.data() as Record<string, unknown>;
        const needsLegacyCreatedAt = !(existingData.createdAt instanceof Timestamp);
        await updateDoc(ref, {
          ...mutable,
          ...(needsLegacyCreatedAt ? { createdAt: serverTimestamp() } : {}),
        });
      } else {
        const batch = writeBatch(db);
        batch.set(ref, {
          id: safeId,
          ownerId: uid,
          ...mutable,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      }
    });
    const nowIso = new Date().toISOString();
    return {
      id: safeId,
      name: mutable.name,
      cuit: mutable.cuit,
      phone: mutable.phone,
      email: mutable.email,
      address: mutable.address,
      category: mutable.category,
      defaultTerm: mutable.defaultTerm,
      defaultTermDays: mutable.defaultTermDays,
      notes: mutable.notes,
      ...(wineries.length > 0 ? { wineries } : {}),
      ...(suppliedWineIds.length > 0 ? { suppliedWineIds } : {}),
      ...(suppliedProductsNote ? { suppliedProductsNote } : {}),
      createdAt: supplier.createdAt || nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteSupplierInFirestore(supplierId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(supplierId, "sup");
  const path = `suppliers/${safeId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "suppliers", safeId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Purchases & Inventory Sync ----------

function docToPurchase(docId: string, data: Record<string, unknown>): PurchaseRecord {
  const createdAt = timestampToIso(data.createdAt);
  const rawSchedule = Array.isArray(data.paymentSchedule) ? data.paymentSchedule : [];
  const paymentSchedule: PurchaseScheduleItem[] = rawSchedule.slice(0, 24).map((s, idx) => {
    const row = (s ?? {}) as Record<string, unknown>;
    return {
      id: clampString(row.id, 128) || `sch_${idx + 1}`,
      dueDate: clampString(row.dueDate, 32),
      amount: clampAmount(row.amount),
      note: clampString(row.note, 120),
      paid: Boolean(row.paid),
    };
  });

  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items: PurchaseItemLine[] = rawItems.slice(0, 150).map((it) => {
    const row = (it ?? {}) as Record<string, unknown>;
    const entryMode: "unit" | "box" = row.entryMode === "box" ? "box" : "unit";
    const priceInputMode: "unit" | "box" = row.priceInputMode === "box" ? "box" : "unit";
    return {
      wineId: clampString(row.wineId, 128),
      nombre: clampString(row.nombre, 200) || "Producto",
      codigoBarra: clampString(row.codigoBarra, 64),
      entryMode,
      boxCount: Math.max(1, Math.min(100_000, Math.round(Number(row.boxCount) || 1))),
      unitsPerBox: Math.max(1, Math.min(10_000, Math.round(Number(row.unitsPerBox) || 1))),
      totalUnits: Math.max(1, Math.min(1_000_000, Math.round(Number(row.totalUnits) || 1))),
      priceIncludesTax: Boolean(row.priceIncludesTax),
      priceInputMode,
      enteredPrice: clampAmount(row.enteredPrice),
      netUnitCost: clampAmount(row.netUnitCost),
      netLineTotal: clampAmount(row.netLineTotal),
      lineTotal: clampAmount(row.lineTotal),
    };
  });

  const rawTaxes = Array.isArray(data.taxes) ? data.taxes : [];
  const taxes: PurchaseTaxLine[] = rawTaxes.slice(0, 25).map((t, idx) => {
    const row = (t ?? {}) as Record<string, unknown>;
    return {
      id: clampString(row.id, 64) || `tax_${idx + 1}`,
      label: clampString(row.label, 80) || "Impuesto",
      kind: row.kind === "fixed" ? "fixed" : "percent",
      rateOrAmount: clampAmount(row.rateOrAmount),
      amount: clampAmount(row.amount),
    };
  });

  const paymentStatus: PurchasePaymentStatus =
    data.paymentStatus === "paid" || data.paymentStatus === "partial"
      ? data.paymentStatus
      : "pending";

  return {
    id: String(data.id || docId),
    supplierId: clampString(data.supplierId, 128),
    supplierName: clampString(data.supplierName, 150) || "Proveedor",
    purchaseDate: clampString(data.purchaseDate, 32) || getTodayIsoDate(),
    receiptType: sanitizeReceiptType(data.receiptType),
    receiptNumber: clampString(data.receiptNumber, 64),
    paymentTerm: sanitizePaymentTerm(data.paymentTerm),
    termDays: Math.min(3650, Math.max(0, Math.round(Number(data.termDays) || 0))),
    dueDate: clampString(data.dueDate, 32),
    paymentSchedule,
    items,
    taxes,
    netSubtotal: clampAmount(data.netSubtotal),
    taxTotal: clampAmount(data.taxTotal),
    total: clampAmount(data.total),
    paidAmount: clampAmount(data.paidAmount),
    paymentStatus,
    stockApplied: Boolean(data.stockApplied),
    notes: clampString(data.notes, 1000),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserPurchases(
  uid: string,
  onData: (purchases: PurchaseRecord[]) => void,
  onError?: (err: Error) => void,
  maxItems = 200
): Unsubscribe {
  const path = "purchases";
  const safeLimit = Math.max(20, Math.min(1000, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, path),
    where("ownerId", "==", uid),
    orderBy("purchaseDate", "desc"),
    orderBy("createdAt", "desc"),
    limit(safeLimit)
  );
  const fallbackQ = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        docToPurchase(d.id, d.data() as Record<string, unknown>)
      );
      items.sort((a, b) => {
        const cmp = b.purchaseDate.localeCompare(a.purchaseDate);
        if (cmp !== 0) return cmp;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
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

export async function fetchPurchasesPage(
  uid: string,
  pageSize = 200,
  cursorDoc?: QueryDocumentSnapshot | null
): Promise<{
  items: PurchaseRecord[];
  lastDoc: QueryDocumentSnapshot | null;
  hasMore: boolean;
}> {
  const safeLimit = Math.max(10, Math.min(500, Math.round(pageSize)));
  const constraints = [
    where("ownerId", "==", uid),
    orderBy("purchaseDate", "desc"),
    orderBy("createdAt", "desc"),
    ...(cursorDoc ? [startAfter(cursorDoc)] : []),
    limit(safeLimit),
  ];
  try {
    const snap = await getDocs(query(collection(db, "purchases"), ...constraints));
    const items = snap.docs.map((d) =>
      docToPurchase(d.id, d.data() as Record<string, unknown>)
    );
    return {
      items,
      lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
      hasMore: snap.docs.length === safeLimit,
    };
  } catch (err) {
    if (isFirestoreIndexError(err) && !cursorDoc) {
      const snap = await getDocs(query(collection(db, "purchases"), where("ownerId", "==", uid)));
      const items = snap.docs
        .map((d) => docToPurchase(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => {
          const cmp = b.purchaseDate.localeCompare(a.purchaseDate);
          return cmp !== 0 ? cmp : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        });
      return { items, lastDoc: null, hasMore: false };
    }
    throw err;
  }
}

export function buildNormalizedPurchaseRecord(
  purchase: Omit<PurchaseRecord, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  }
): PurchaseRecord {
  const safeId = sanitizeFirestoreId(purchase.id || `pur_${Date.now()}`, "pur");
  const safeSchedule: PurchaseScheduleItem[] = purchase.paymentSchedule
    .slice(0, 24)
    .map((s, idx) => ({
      id: clampString(s.id, 128) || `sch_${idx + 1}`,
      dueDate: clampString(s.dueDate, 32),
      amount: clampAmount(s.amount),
      note: clampString(s.note, 120),
      paid: Boolean(s.paid),
    }));

  const safeItems: PurchaseItemLine[] = purchase.items.slice(0, 150).map((it) => {
    const entryMode: "unit" | "box" = it.entryMode === "box" ? "box" : "unit";
    const priceInputMode: "unit" | "box" = it.priceInputMode === "box" ? "box" : "unit";
    const boxCount = Math.max(1, Math.min(100_000, Math.round(Number(it.boxCount) || 1)));
    const unitsPerBox =
      entryMode === "box"
        ? Math.max(1, Math.min(10_000, Math.round(Number(it.unitsPerBox) || 1)))
        : 1;
    const totalUnits = Math.max(
      1,
      Math.min(1_000_000, Math.round(Number(it.totalUnits) || boxCount * unitsPerBox))
    );
    return {
      wineId: clampString(it.wineId, 128),
      nombre: clampString(it.nombre, 200) || "Producto",
      codigoBarra: clampString(it.codigoBarra, 64),
      entryMode,
      boxCount,
      unitsPerBox,
      totalUnits,
      priceIncludesTax: Boolean(it.priceIncludesTax),
      priceInputMode,
      enteredPrice: clampAmount(it.enteredPrice),
      netUnitCost: clampAmount(it.netUnitCost),
      netLineTotal: clampAmount(it.netLineTotal),
      lineTotal: clampAmount(it.lineTotal),
    };
  });

  const safeTaxes: PurchaseTaxLine[] = purchase.taxes.slice(0, 25).map((t, idx) => ({
    id: clampString(t.id, 64) || `tax_${idx + 1}`,
    label: clampString(t.label, 80) || "Impuesto",
    kind: t.kind === "fixed" ? ("fixed" as const) : ("percent" as const),
    rateOrAmount: clampAmount(t.rateOrAmount),
    amount: clampAmount(t.amount),
  }));

  const safeTotal = clampAmount(purchase.total);
  const safePaidAmount = Math.min(safeTotal, clampAmount(purchase.paidAmount));
  const safeStatus: PurchasePaymentStatus =
    safePaidAmount >= safeTotal - 0.01 && safeTotal > 0
      ? "paid"
      : safePaidAmount > 0
        ? "partial"
        : purchase.paymentStatus === "paid"
          ? "paid"
          : "pending";

  const nowIso = new Date().toISOString();
  return {
    id: safeId,
    supplierId: clampString(purchase.supplierId, 128) || "sup_unknown",
    supplierName: clampString(purchase.supplierName, 150) || "Proveedor",
    purchaseDate: clampString(purchase.purchaseDate, 32) || getTodayIsoDate(),
    receiptType: sanitizeReceiptType(purchase.receiptType),
    receiptNumber: clampString(purchase.receiptNumber, 64),
    paymentTerm: sanitizePaymentTerm(purchase.paymentTerm),
    termDays: Math.min(3650, Math.max(0, Math.round(Number(purchase.termDays) || 0))),
    dueDate: clampString(purchase.dueDate, 32),
    paymentSchedule: safeSchedule,
    items: safeItems,
    taxes: safeTaxes,
    netSubtotal: clampAmount(purchase.netSubtotal),
    taxTotal: clampAmount(purchase.taxTotal),
    total: safeTotal,
    paidAmount: safePaidAmount,
    paymentStatus: safeStatus,
    stockApplied: Boolean(purchase.stockApplied),
    notes: clampString(purchase.notes, 1000),
    createdAt: purchase.createdAt || nowIso,
    updatedAt: purchase.updatedAt || nowIso,
  };
}

export function applyPurchaseChangesToWines(
  currentWines: WineItem[],
  purchase: PurchaseRecord,
  previousPurchase?: PurchaseRecord | null,
  priceDecisions?: PurchasePriceDecision[]
): {
  nextWines: WineItem[];
  updatedWines: WineItem[];
} {
  const wineMap = new Map(currentWines.map((w) => [w.id, w]));
  const deltaByWine = new Map<string, number>();
  const latestCostByWine = new Map<string, number>();
  const decisionByWine = new Map<string, PurchasePriceDecision>(
    (priceDecisions ?? []).map((d) => [d.wineId, d])
  );

  if (previousPurchase && previousPurchase.stockApplied) {
    for (const prevItem of previousPurchase.items) {
      if (!prevItem.wineId || !wineMap.has(prevItem.wineId)) continue;
      deltaByWine.set(
        prevItem.wineId,
        (deltaByWine.get(prevItem.wineId) ?? 0) - prevItem.totalUnits
      );
    }
  }
  for (const nextItem of purchase.items) {
    if (!nextItem.wineId || !wineMap.has(nextItem.wineId)) continue;
    if (purchase.stockApplied) {
      deltaByWine.set(
        nextItem.wineId,
        (deltaByWine.get(nextItem.wineId) ?? 0) + nextItem.totalUnits
      );
    }
    if (nextItem.netUnitCost > 0) {
      latestCostByWine.set(nextItem.wineId, Math.round(nextItem.netUnitCost * 100) / 100);
    }
  }

  const touchedWineIds = new Set<string>([
    ...deltaByWine.keys(),
    ...latestCostByWine.keys(),
    ...decisionByWine.keys(),
  ]);
  const updatedMap = new Map<string, WineItem>();
  const nowIso = new Date().toISOString();

  for (const wineId of touchedWineIds) {
    const targetWine = wineMap.get(wineId);
    if (!targetWine) continue;
    const delta = deltaByWine.get(wineId) ?? 0;
    const decision = decisionByWine.get(wineId);
    const rawInferredCost = latestCostByWine.get(wineId);
    const nextCost = decision
      ? decision.updateCost
        ? decision.newCost !== null && decision.newCost !== undefined
          ? Math.round(decision.newCost * 100) / 100
          : rawInferredCost
        : undefined
      : rawInferredCost;
    const prevCost =
      targetWine.costo !== undefined && targetWine.costo !== null && Number.isFinite(targetWine.costo)
        ? Math.round(targetWine.costo * 100) / 100
        : null;
    const costChanged = nextCost !== undefined && nextCost !== prevCost;

    let nextRetail = targetWine.precio;
    let nextWholesale = targetWine.precioMayorista ?? null;
    let retailChanged = false;
    let wholesaleChanged = false;
    let nextMarkupMode = targetWine.markupMode;
    let nextMarkupValue = targetWine.markupValue;
    let nextWholesaleMarkupMode = targetWine.wholesaleMarkupMode;
    let nextWholesaleMarkupValue = targetWine.wholesaleMarkupValue;

    if (decision) {
      if (decision.updateRetail && decision.newRetail !== null && decision.newRetail !== undefined) {
        const roundedRetail = Math.max(0, Math.round(decision.newRetail));
        if (roundedRetail !== targetWine.precio) {
          nextRetail = roundedRetail;
          retailChanged = true;
        }
        if (decision.newRetailMarkupMode) nextMarkupMode = decision.newRetailMarkupMode;
        if (decision.newRetailMarkupValue !== undefined) nextMarkupValue = decision.newRetailMarkupValue;
      }
      if (decision.updateWholesale && decision.newWholesale !== null && decision.newWholesale !== undefined) {
        const roundedWholesale = Math.max(0, Math.round(decision.newWholesale));
        if (roundedWholesale !== (targetWine.precioMayorista ?? null)) {
          nextWholesale = roundedWholesale;
          wholesaleChanged = true;
        }
        if (decision.newWholesaleMarkupMode) nextWholesaleMarkupMode = decision.newWholesaleMarkupMode;
        if (decision.newWholesaleMarkupValue !== undefined) {
          nextWholesaleMarkupValue = decision.newWholesaleMarkupValue;
        }
      }
    } else if (costChanged && nextCost !== undefined) {
      if (
        (nextRetail === null || nextRetail === undefined) &&
        targetWine.markupValue !== null &&
        targetWine.markupValue !== undefined
      ) {
        const computed = computePriceFromCostAndMarkup(
          nextCost,
          targetWine.markupMode ?? "percent",
          targetWine.markupValue
        );
        if (computed !== null) {
          nextRetail = computed;
          retailChanged = computed !== targetWine.precio;
        }
      }
      if (
        (nextWholesale === null || nextWholesale === undefined) &&
        targetWine.wholesaleMarkupValue !== null &&
        targetWine.wholesaleMarkupValue !== undefined
      ) {
        const computed = computePriceFromCostAndMarkup(
          nextCost,
          targetWine.wholesaleMarkupMode ?? "percent",
          targetWine.wholesaleMarkupValue
        );
        if (computed !== null) {
          nextWholesale = computed;
          wholesaleChanged = computed !== (targetWine.precioMayorista ?? null);
        }
      }
    }

    const anyPricingChanged = costChanged || retailChanged || wholesaleChanged;
    if (delta === 0 && !anyPricingChanged) continue;

    let nextWine: WineItem = { ...targetWine, updatedAt: nowIso };
    if (delta !== 0) {
      const nextCantidad = Math.min(
        100_000,
        Math.max(0, Math.round(targetWine.cantidad + delta))
      );
      nextWine.cantidad = nextCantidad;
      nextWine.outOfStock = nextCantidad === 0;
    }
    if (anyPricingChanged) {
      if (costChanged && nextCost !== undefined) nextWine.costo = nextCost;
      if (retailChanged) nextWine.precio = nextRetail;
      if (wholesaleChanged) nextWine.precioMayorista = nextWholesale;
      if (nextMarkupMode !== undefined) nextWine.markupMode = nextMarkupMode;
      if (nextMarkupValue !== undefined) nextWine.markupValue = nextMarkupValue;
      if (nextWholesaleMarkupMode !== undefined) nextWine.wholesaleMarkupMode = nextWholesaleMarkupMode;
      if (nextWholesaleMarkupValue !== undefined) nextWine.wholesaleMarkupValue = nextWholesaleMarkupValue;

      nextWine = appendWinePriceHistoryIfChanged(
        targetWine,
        {
          ...nextWine,
          costo: costChanged && nextCost !== undefined ? nextCost : targetWine.costo ?? null,
          precio: nextRetail ?? null,
          precioMayorista: nextWholesale ?? null,
        },
        `Compra a proveedor (${purchase.supplierName})`
      );
    }
    updatedMap.set(wineId, nextWine);
  }

  const nextWines = currentWines.map((w) => updatedMap.get(w.id) ?? w);
  return {
    nextWines,
    updatedWines: Array.from(updatedMap.values()),
  };
}

export async function savePurchaseWithStockInFirestore(
  uid: string,
  purchase: Omit<PurchaseRecord, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  },
  currentWines: WineItem[],
  previousPurchase?: PurchaseRecord | null,
  priceDecisions?: PurchasePriceDecision[]
): Promise<PurchaseRecord> {
  const normalized = buildNormalizedPurchaseRecord(purchase);
  const safeId = normalized.id;
  const path = `purchases/${safeId}`;
  const ref = doc(db, "purchases", safeId);

  const mutable = {
    supplierId: normalized.supplierId,
    supplierName: normalized.supplierName,
    purchaseDate: normalized.purchaseDate,
    receiptType: normalized.receiptType,
    receiptNumber: normalized.receiptNumber,
    paymentTerm: normalized.paymentTerm,
    termDays: normalized.termDays,
    dueDate: normalized.dueDate,
    paymentSchedule: normalized.paymentSchedule,
    items: normalized.items,
    taxes: normalized.taxes,
    netSubtotal: normalized.netSubtotal,
    taxTotal: normalized.taxTotal,
    total: normalized.total,
    paidAmount: normalized.paidAmount,
    paymentStatus: normalized.paymentStatus,
    stockApplied: normalized.stockApplied,
    notes: normalized.notes,
    updatedAt: serverTimestamp(),
  };

  // Calculate net stock delta and latest unit cost per inventory wineId
  const wineMap = new Map(currentWines.map((w) => [w.id, w]));
  const deltaByWine = new Map<string, number>();
  const latestCostByWine = new Map<string, number>();

  if (previousPurchase && previousPurchase.stockApplied) {
    for (const prevItem of previousPurchase.items) {
      if (!prevItem.wineId || !wineMap.has(prevItem.wineId)) continue;
      deltaByWine.set(
        prevItem.wineId,
        (deltaByWine.get(prevItem.wineId) ?? 0) - prevItem.totalUnits
      );
    }
  }
  if (mutable.stockApplied) {
    for (const nextItem of normalized.items) {
      if (!nextItem.wineId || !wineMap.has(nextItem.wineId)) continue;
      deltaByWine.set(
        nextItem.wineId,
        (deltaByWine.get(nextItem.wineId) ?? 0) + nextItem.totalUnits
      );
      if (nextItem.netUnitCost > 0) {
        latestCostByWine.set(nextItem.wineId, Math.round(nextItem.netUnitCost * 100) / 100);
      }
    }
  } else {
    for (const nextItem of normalized.items) {
      if (!nextItem.wineId || !wineMap.has(nextItem.wineId)) continue;
      if (nextItem.netUnitCost > 0) {
        latestCostByWine.set(nextItem.wineId, Math.round(nextItem.netUnitCost * 100) / 100);
      }
    }
  }

  let stage = "read_purchase";
  let lastPurExists = false;
  let lastWineOpsCount = 0;
  let lastPurDiag = "";
  let lastWineDiags: string[] = [];
  let lastIsolatedPur = "";
  try {
    const decisionByWine = new Map<string, PurchasePriceDecision>(
      (priceDecisions ?? []).map((d) => [d.wineId, d])
    );
    const touchedWineIds = new Set<string>([
      ...deltaByWine.keys(),
      ...latestCostByWine.keys(),
      ...decisionByWine.keys(),
    ]);

    interface PreparedPurchaseWineOp {
      wineId: string;
      safeWineId: string;
      wineRef: ReturnType<typeof doc>;
      targetWine: WineItem;
      delta: number;
      nextCost: number | undefined;
      costChanged: boolean;
      nextRetail: number | null | undefined;
      nextWholesale: number | null | undefined;
      retailChanged: boolean;
      wholesaleChanged: boolean;
      anyPricingChanged: boolean;
      nextMarkupMode: PriceMarkupMode | undefined;
      nextMarkupValue: number | null | undefined;
      nextWholesaleMarkupMode: PriceMarkupMode | undefined;
      nextWholesaleMarkupValue: number | null | undefined;
    }

    const preparedOps: PreparedPurchaseWineOp[] = [];
    for (const wineId of touchedWineIds) {
      const targetWine = wineMap.get(wineId);
      if (!targetWine) continue;
      const delta = deltaByWine.get(wineId) ?? 0;
      const decision = decisionByWine.get(wineId);
      const rawInferredCost = latestCostByWine.get(wineId);
      const nextCost = decision
        ? decision.updateCost
          ? decision.newCost !== null && decision.newCost !== undefined
            ? clampNumberOrNull(decision.newCost) ?? undefined
            : rawInferredCost
          : undefined
        : rawInferredCost;
      const prevCost =
        targetWine.costo !== undefined && targetWine.costo !== null && Number.isFinite(targetWine.costo)
          ? Math.round(targetWine.costo * 100) / 100
          : null;
      const costChanged = nextCost !== undefined && nextCost !== prevCost;

      let nextRetail = targetWine.precio;
      let nextWholesale = targetWine.precioMayorista ?? null;
      let retailChanged = false;
      let wholesaleChanged = false;
      let nextMarkupMode = targetWine.markupMode;
      let nextMarkupValue = targetWine.markupValue;
      let nextWholesaleMarkupMode = targetWine.wholesaleMarkupMode;
      let nextWholesaleMarkupValue = targetWine.wholesaleMarkupValue;

      if (decision) {
        if (decision.updateRetail && decision.newRetail !== null && decision.newRetail !== undefined) {
          const roundedRetail = clampNumberOrNull(Math.round(decision.newRetail));
          if (roundedRetail !== null && roundedRetail !== targetWine.precio) {
            nextRetail = roundedRetail;
            retailChanged = true;
          }
          if (decision.newRetailMarkupMode === "percent" || decision.newRetailMarkupMode === "fixed") {
            nextMarkupMode = decision.newRetailMarkupMode;
          }
          if (decision.newRetailMarkupValue !== undefined) {
            nextMarkupValue = clampNumberOrNull(decision.newRetailMarkupValue);
          }
        }
        if (decision.updateWholesale && decision.newWholesale !== null && decision.newWholesale !== undefined) {
          const roundedWholesale = clampNumberOrNull(Math.round(decision.newWholesale));
          if (roundedWholesale !== null && roundedWholesale !== (targetWine.precioMayorista ?? null)) {
            nextWholesale = roundedWholesale;
            wholesaleChanged = true;
          }
          if (
            decision.newWholesaleMarkupMode === "percent" ||
            decision.newWholesaleMarkupMode === "fixed"
          ) {
            nextWholesaleMarkupMode = decision.newWholesaleMarkupMode;
          }
          if (decision.newWholesaleMarkupValue !== undefined) {
            nextWholesaleMarkupValue = clampNumberOrNull(decision.newWholesaleMarkupValue);
          }
        }
      } else if (costChanged && nextCost !== undefined) {
        if (
          (nextRetail === null || nextRetail === undefined) &&
          targetWine.markupValue !== null &&
          targetWine.markupValue !== undefined
        ) {
          const computed = computePriceFromCostAndMarkup(
            nextCost,
            targetWine.markupMode ?? "percent",
            targetWine.markupValue
          );
          if (computed !== null) {
            nextRetail = computed;
            retailChanged = computed !== targetWine.precio;
          }
        }
        if (
          (nextWholesale === null || nextWholesale === undefined) &&
          targetWine.wholesaleMarkupValue !== null &&
          targetWine.wholesaleMarkupValue !== undefined
        ) {
          const computed = computePriceFromCostAndMarkup(
            nextCost,
            targetWine.wholesaleMarkupMode ?? "percent",
            targetWine.wholesaleMarkupValue
          );
          if (computed !== null) {
            nextWholesale = computed;
            wholesaleChanged = computed !== (targetWine.precioMayorista ?? null);
          }
        }
      }

      const anyPricingChanged = costChanged || retailChanged || wholesaleChanged;
      if (delta === 0 && !anyPricingChanged) continue;

      const safeWineId = sanitizeFirestoreId(wineId, "wine");
      preparedOps.push({
        wineId,
        safeWineId,
        wineRef: doc(db, "wines", safeWineId),
        targetWine,
        delta,
        nextCost,
        costChanged,
        nextRetail,
        nextWholesale,
        retailChanged,
        wholesaleChanged,
        anyPricingChanged,
        nextMarkupMode,
        nextMarkupValue,
        nextWholesaleMarkupMode,
        nextWholesaleMarkupValue,
      });
    }
    lastWineOpsCount = preparedOps.length;

    const PURCHASE_ALLOWED_KEYS = [
      "id", "ownerId", "supplierId", "supplierName", "purchaseDate",
      "receiptType", "receiptNumber", "paymentTerm", "termDays", "dueDate",
      "paymentSchedule", "items", "taxes", "netSubtotal", "taxTotal",
      "total", "paidAmount", "paymentStatus", "stockApplied", "notes",
      "createdAt", "updatedAt",
    ] as const;
    const PURCHASE_ALLOWED_KEYS_SET = new Set<string>(PURCHASE_ALLOWED_KEYS);

    const WINE_REQUIRED_KEYS = [
      "id", "ownerId", "nombre", "bodega", "varietal", "tipo",
      "cosecha", "region", "volumen", "precio", "precioEtiqueta",
      "cantidad", "fuentePrecio", "productoUrl", "notas",
      "scannedImageDataUrl", "storeImageDataUrl", "storeImageUrl",
      "activeImage", "scannedAt", "enriched", "createdAt", "updatedAt",
    ] as const;

    const diagnosePurchaseRulesMismatch = (
      purchaseDoc: Record<string, unknown>,
      expectedId: string,
      expectedUid: string,
      existingPurchaseData?: Record<string, unknown>
    ): string => {
      const fails: string[] = [];
      const validIdRe = /^[a-zA-Z0-9_-]{1,128}$/;
      if (!auth.currentUser?.emailVerified) fails.push("authUnverified");
      if (!validIdRe.test(expectedId)) fails.push("badPathId");
      if (!validIdRe.test(expectedUid)) fails.push("badUid");

      const keys = Object.keys(purchaseDoc);
      const missingKeys = PURCHASE_ALLOWED_KEYS.filter((k) => !(k in purchaseDoc));
      const extraKeys = keys.filter((k) => !PURCHASE_ALLOWED_KEYS_SET.has(k));
      if (missingKeys.length > 0) fails.push(`missingKeys:${missingKeys.join("|")}`);
      if (extraKeys.length > 0) fails.push(`extraKeys:${extraKeys.join("|")}`);
      if (purchaseDoc.id !== expectedId) fails.push("idMismatch");
      if (!validIdRe.test(String(purchaseDoc.ownerId ?? ""))) fails.push("badOwnerId");
      if (existingPurchaseData) {
        if (existingPurchaseData.id !== purchaseDoc.id) fails.push("exIdMismatch");
        if (existingPurchaseData.ownerId !== purchaseDoc.ownerId) fails.push("exOwnerMismatch");
        const exExtra = Object.keys(existingPurchaseData).filter(
          (k) => !PURCHASE_ALLOWED_KEYS_SET.has(k)
        );
        if (exExtra.length > 0) fails.push(`exExtra:${exExtra.slice(0, 4).join("|")}`);
      }
      const supId = purchaseDoc.supplierId;
      if (typeof supId !== "string" || supId.length < 1 || supId.length > 128) fails.push("badSupId");
      const supName = purchaseDoc.supplierName;
      if (typeof supName !== "string" || supName.length < 1 || supName.length > 150) fails.push("badSupName");
      const purDate = purchaseDoc.purchaseDate;
      if (typeof purDate !== "string" || purDate.length < 1 || purDate.length > 32) fails.push("badPurDate");
      if (!PURCHASE_RECEIPT_TYPES.includes(purchaseDoc.receiptType as PurchaseReceiptType)) fails.push(`badReceiptType:${String(purchaseDoc.receiptType)}`);
      if (typeof purchaseDoc.receiptNumber !== "string" || purchaseDoc.receiptNumber.length > 64) fails.push("badReceiptNum");
      if (!VALID_PAYMENT_TERMS.includes(purchaseDoc.paymentTerm as PaymentTermType)) fails.push(`badTerm:${String(purchaseDoc.paymentTerm)}`);
      if (typeof purchaseDoc.termDays !== "number" || !Number.isInteger(purchaseDoc.termDays) || purchaseDoc.termDays < 0 || purchaseDoc.termDays > 3650) fails.push(`badTermDays:${String(purchaseDoc.termDays)}`);
      if (typeof purchaseDoc.dueDate !== "string" || purchaseDoc.dueDate.length > 32) fails.push("badDueDate");
      const sched = purchaseDoc.paymentSchedule;
      if (!Array.isArray(sched) || sched.length > 24) {
        fails.push("badSchedArr");
      } else if (sched.length > 0) {
        const s0 = sched[0] as Record<string, unknown>;
        const sKeys = ["id", "dueDate", "amount", "note", "paid"];
        if (!s0 || typeof s0 !== "object") fails.push("badSched0");
        else {
          if (sKeys.some((k) => !(k in s0)) || Object.keys(s0).some((k) => !sKeys.includes(k))) fails.push("badSched0Keys");
          if (typeof s0.id !== "string" || s0.id.length < 1 || s0.id.length > 128) fails.push("badSched0Id");
          if (typeof s0.dueDate !== "string" || s0.dueDate.length > 32) fails.push("badSched0Due");
          if (typeof s0.amount !== "number" || !Number.isFinite(s0.amount) || s0.amount < 0 || s0.amount > 1e9) fails.push("badSched0Amt");
          if (typeof s0.note !== "string" || s0.note.length > 120) fails.push("badSched0Note");
          if (typeof s0.paid !== "boolean") fails.push("badSched0Paid");
        }
      }
      const itemsArr = purchaseDoc.items;
      if (!Array.isArray(itemsArr) || itemsArr.length < 1 || itemsArr.length > 150) {
        fails.push("badItemsArr");
      } else {
        const it0 = itemsArr[0] as Record<string, unknown>;
        const iKeys = [
          "wineId", "nombre", "codigoBarra", "entryMode", "boxCount", "unitsPerBox",
          "totalUnits", "priceIncludesTax", "priceInputMode", "enteredPrice",
          "netUnitCost", "netLineTotal", "lineTotal",
        ];
        if (!it0 || typeof it0 !== "object") fails.push("badItem0");
        else {
          if (iKeys.some((k) => !(k in it0)) || Object.keys(it0).some((k) => !iKeys.includes(k))) fails.push("badItem0Keys");
          if (typeof it0.wineId !== "string" || it0.wineId.length > 128) fails.push("badItem0WineId");
          if (typeof it0.nombre !== "string" || it0.nombre.length < 1 || it0.nombre.length > 200) fails.push("badItem0Nombre");
          if (typeof it0.codigoBarra !== "string" || it0.codigoBarra.length > 64) fails.push("badItem0Barcode");
          if (it0.entryMode !== "unit" && it0.entryMode !== "box") fails.push("badItem0EntryMode");
          if (typeof it0.boxCount !== "number" || !Number.isInteger(it0.boxCount) || it0.boxCount < 1 || it0.boxCount > 100000) fails.push("badItem0BoxCount");
          if (typeof it0.unitsPerBox !== "number" || !Number.isInteger(it0.unitsPerBox) || it0.unitsPerBox < 1 || it0.unitsPerBox > 10000) fails.push("badItem0UnitsPerBox");
          if (typeof it0.totalUnits !== "number" || !Number.isInteger(it0.totalUnits) || it0.totalUnits < 1 || it0.totalUnits > 1000000) fails.push("badItem0TotalUnits");
          if (typeof it0.priceIncludesTax !== "boolean") fails.push("badItem0IncTax");
          if (it0.priceInputMode !== "unit" && it0.priceInputMode !== "box") fails.push("badItem0PriceMode");
          for (const nk of ["enteredPrice", "netUnitCost", "netLineTotal", "lineTotal"]) {
            const v = it0[nk];
            if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1e9) fails.push(`badItem0_${nk}`);
          }
        }
      }
      const taxesArr = purchaseDoc.taxes;
      if (!Array.isArray(taxesArr) || taxesArr.length > 25) {
        fails.push("badTaxesArr");
      } else if (taxesArr.length > 0) {
        const t0 = taxesArr[0] as Record<string, unknown>;
        const tKeys = ["id", "label", "kind", "rateOrAmount", "amount"];
        if (!t0 || typeof t0 !== "object") fails.push("badTax0");
        else {
          if (tKeys.some((k) => !(k in t0)) || Object.keys(t0).some((k) => !tKeys.includes(k))) fails.push("badTax0Keys");
          if (typeof t0.id !== "string" || t0.id.length < 1 || t0.id.length > 64) fails.push("badTax0Id");
          if (typeof t0.label !== "string" || t0.label.length < 1 || t0.label.length > 80) fails.push("badTax0Label");
          if (t0.kind !== "percent" && t0.kind !== "fixed") fails.push("badTax0Kind");
          if (typeof t0.rateOrAmount !== "number" || !Number.isFinite(t0.rateOrAmount) || t0.rateOrAmount < 0 || t0.rateOrAmount > 1e9) fails.push("badTax0Rate");
          if (typeof t0.amount !== "number" || !Number.isFinite(t0.amount) || t0.amount < 0 || t0.amount > 1e9) fails.push("badTax0Amt");
        }
      }
      for (const nk of ["netSubtotal", "taxTotal", "total", "paidAmount"]) {
        const v = purchaseDoc[nk];
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1e9) fails.push(`bad_${nk}`);
      }
      if (purchaseDoc.paymentStatus !== "paid" && purchaseDoc.paymentStatus !== "partial" && purchaseDoc.paymentStatus !== "pending") {
        fails.push("badPayStatus");
      }
      if (typeof purchaseDoc.stockApplied !== "boolean") fails.push("badStockApplied");
      if (typeof purchaseDoc.notes !== "string" || purchaseDoc.notes.length > 1000) fails.push("badNotes");
      return fails.length === 0 ? "ok" : fails.join("+");
    };

    const diagnoseWineRulesMismatch = (
      kind: "set" | "update" | "employee_stock",
      safeWineId: string,
      existingData: Record<string, unknown> | undefined,
      fields: Record<string, unknown> | null,
      expectedUid: string
    ): string => {
      const fails: string[] = [];
      const validIdRe = /^[a-zA-Z0-9_-]{1,128}$/;
      if (!validIdRe.test(safeWineId)) fails.push("badWineId");
      if (kind === "employee_stock") {
        if (!existingData) fails.push("noExDoc");
        else {
          if (typeof existingData.id !== "string") fails.push("exNoId");
          if (typeof existingData.ownerId !== "string") fails.push("exNoOwner");
        }
        return fails.length === 0 ? "ok" : fails.join("+");
      }
      if (kind === "update") {
        if (!existingData) fails.push("noExDoc");
        else {
          if (existingData.ownerId !== expectedUid) fails.push(`exOwnerDiff:${String(existingData.ownerId)}`);
          if (existingData.id !== safeWineId) fails.push(`exIdDiff:${String(existingData.id)}`);
          const exExtra = Object.keys(existingData).filter((k) => !ALLOWED_WINE_DOC_KEYS.has(k));
          if (exExtra.length > 0) fails.push(`exExtra:${exExtra.slice(0, 3).join("|")}`);
        }
      }
      if (!fields) {
        fails.push("noFields");
        return fails.join("+");
      }
      for (const reqK of WINE_REQUIRED_KEYS) {
        if (reqK === "createdAt" || reqK === "updatedAt") continue;
        if (!(reqK in fields)) fails.push(`miss:${reqK}`);
      }
      const incExtra = Object.keys(fields).filter((k) => !ALLOWED_WINE_DOC_KEYS.has(k));
      if (incExtra.length > 0) fails.push(`incExtra:${incExtra.join("|")}`);
      if (fields.id !== safeWineId) fails.push("incIdDiff");
      if (!validIdRe.test(String(fields.ownerId ?? ""))) fails.push("badOwnerId");
      if (typeof fields.nombre !== "string" || fields.nombre.length < 1 || fields.nombre.length > 200) fails.push("badNombre");
      if (typeof fields.tipo !== "string" || fields.tipo.length < 1 || fields.tipo.length > 40) fails.push("badTipo");
      if (typeof fields.cantidad !== "number" || !Number.isInteger(fields.cantidad) || fields.cantidad < -100000 || fields.cantidad > 100000) fails.push("badCantidad");
      if (typeof fields.unidadesPorCaja !== "number" || !Number.isInteger(fields.unidadesPorCaja) || fields.unidadesPorCaja < 1 || fields.unidadesPorCaja > 10000) fails.push("badUnidCaja");
      if (typeof fields.scannedAt !== "string" || fields.scannedAt.length < 1 || fields.scannedAt.length > 64) fails.push("badScannedAt");
      if (typeof fields.scannedImageDataUrl !== "string" || fields.scannedImageDataUrl.length > 180000) fails.push("badScanImg");
      if (typeof fields.storeImageDataUrl !== "string" || fields.storeImageDataUrl.length > 180000) fails.push("badStoreImg");
      if (Array.isArray(fields.variants) && fields.variants.length > 0) {
        const v0 = fields.variants[0] as Record<string, unknown>;
        if (!v0 || !validIdRe.test(String(v0.id ?? ""))) fails.push("badVar0Id");
        if (!v0 || typeof v0.label !== "string" || v0.label.length < 1 || v0.label.length > 120) fails.push("badVar0Label");
        if (!v0 || typeof v0.tipo !== "string" || v0.tipo.length < 1 || v0.tipo.length > 40) fails.push("badVar0Tipo");
      }
      if (Array.isArray(fields.priceHistory) && fields.priceHistory.length > 0) {
        const ph0 = fields.priceHistory[0] as Record<string, unknown>;
        if (!ph0 || !validIdRe.test(String(ph0.id ?? ""))) fails.push("badPh0Id");
        if (!ph0 || typeof ph0.changedAt !== "string" || ph0.changedAt.length < 1 || ph0.changedAt.length > 64) fails.push("badPh0Date");
      }
      return fails.length === 0 ? "ok" : fails.join("+");
    };

    const executePurchaseBatch = async (
      preferServer: boolean,
      stockOnlyForExistingWines = false
    ): Promise<CatalogStockSyncEntry[]> => {
      stage = stockOnlyForExistingWines
        ? "stock_only_read"
        : preferServer
          ? "server_recheck_read"
          : "read_purchase";
      const [purchaseSnap, wineReadResults] = await Promise.all([
        preferServer
          ? readWineDocPreferServer(ref)
          : readWineDocCacheFirst(ref).then((r) => r.snap),
        Promise.all(
          preparedOps.map((op) =>
            preferServer
              ? readWineDocPreferServer(op.wineRef).then((snap) => ({ snap, fromCache: false }))
              : readWineDocCacheFirst(op.wineRef)
          )
        ),
      ]);

      const purchaseExists = purchaseSnap.exists();
      lastPurExists = purchaseExists;
      const existingPurchaseData = purchaseExists
        ? (purchaseSnap.data() as Record<string, unknown> | undefined)
        : undefined;

      const batch = writeBatch(db);
      const purchaseDocForValidation: Record<string, unknown> = purchaseExists
        ? {
            id: existingPurchaseData?.id ?? safeId,
            ownerId: existingPurchaseData?.ownerId ?? uid,
            ...mutable,
            createdAt:
              existingPurchaseData && isFirestoreTimestampValue(existingPurchaseData.createdAt)
                ? existingPurchaseData.createdAt
                : new Date(),
          }
        : {
            id: safeId,
            ownerId: uid,
            ...mutable,
            createdAt: new Date(),
          };
      lastPurDiag = diagnosePurchaseRulesMismatch(
        purchaseDocForValidation,
        safeId,
        uid,
        existingPurchaseData
      );

      const purchaseCreateDoc = {
        id: safeId,
        ownerId: uid,
        ...mutable,
        createdAt: serverTimestamp(),
      };

      if (purchaseExists) {
        stage = stockOnlyForExistingWines
          ? "stock_only_update_purchase"
          : preferServer
            ? "server_recheck_update_purchase"
            : "batch_update_purchase";
        const needsPurchaseCreatedAtHeal =
          !existingPurchaseData || !isFirestoreTimestampValue(existingPurchaseData.createdAt);
        const legacyCleanup: Record<string, unknown> = {};
        if (existingPurchaseData) {
          for (const key of Object.keys(existingPurchaseData)) {
            if (!PURCHASE_ALLOWED_KEYS_SET.has(key)) {
              legacyCleanup[key] = deleteField();
            }
          }
        }
        batch.update(ref, {
          ...legacyCleanup,
          ...mutable,
          ...(needsPurchaseCreatedAtHeal ? { createdAt: serverTimestamp() } : {}),
        });
      } else {
        stage = stockOnlyForExistingWines
          ? "stock_only_set_purchase"
          : preferServer
            ? "server_recheck_set_purchase"
            : "batch_set_purchase";
        batch.set(ref, purchaseCreateDoc);
      }

      const catalogStockSyncs: CatalogStockSyncEntry[] = [];
      const normalizedWrites = await Promise.all(
        preparedOps.map(async (op, idx) => {
          const wineSnap = wineReadResults[idx].snap;
          const existingData = wineSnap.exists()
            ? (wineSnap.data() as Record<string, unknown>)
            : undefined;
          const baseCantidad =
            existingData &&
            typeof existingData.cantidad === "number" &&
            Number.isFinite(existingData.cantidad)
              ? Math.min(100_000, Math.max(-100_000, Math.round(existingData.cantidad)))
              : Math.min(100_000, Math.max(-100_000, Math.round(op.targetWine.cantidad)));
          const nextCantidad =
            op.delta !== 0
              ? Math.min(100_000, Math.max(0, Math.round(baseCantidad + op.delta)))
              : Math.min(100_000, Math.max(-100_000, baseCantidad));

          const withHistory = op.anyPricingChanged
            ? appendWinePriceHistoryIfChanged(
                op.targetWine,
                {
                  ...op.targetWine,
                  cantidad: nextCantidad,
                  outOfStock: op.delta !== 0 ? nextCantidad === 0 : Boolean(op.targetWine.outOfStock),
                  costo: op.costChanged && op.nextCost !== undefined ? op.nextCost : op.targetWine.costo ?? null,
                  precio: op.nextRetail ?? null,
                  precioMayorista: op.nextWholesale ?? null,
                },
                `Compra a proveedor (${mutable.supplierName})`
              )
            : op.targetWine;

          if (!wineSnap.exists()) {
            const fullWine: WineItem = {
              ...op.targetWine,
              id: op.safeWineId,
              cantidad: nextCantidad,
              outOfStock: nextCantidad <= 0 ? true : Boolean(op.targetWine.outOfStock),
              ...(op.costChanged && op.nextCost !== undefined ? { costo: op.nextCost } : {}),
              ...(op.nextRetail !== undefined ? { precio: op.nextRetail } : {}),
              ...(op.nextWholesale !== undefined ? { precioMayorista: op.nextWholesale } : {}),
              ...(op.nextMarkupMode !== undefined ? { markupMode: op.nextMarkupMode } : {}),
              ...(op.nextMarkupValue !== undefined ? { markupValue: op.nextMarkupValue } : {}),
              ...(op.nextWholesaleMarkupMode !== undefined
                ? { wholesaleMarkupMode: op.nextWholesaleMarkupMode }
                : {}),
              ...(op.nextWholesaleMarkupValue !== undefined
                ? { wholesaleMarkupValue: op.nextWholesaleMarkupValue }
                : {}),
              ...(withHistory.priceHistory ? { priceHistory: withHistory.priceHistory } : {}),
            };
            const { fields } = await normalizeWinePayload(uid, fullWine);
            return { op, kind: "set" as const, nextCantidad, fields, existingData: undefined };
          }

          const callerUid = auth.currentUser?.uid;
          const isOwnerOfWine =
            !existingData?.ownerId || !callerUid || existingData.ownerId === callerUid;
          if (!isOwnerOfWine || stockOnlyForExistingWines) {
            return { op, kind: "employee_stock" as const, nextCantidad, fields: null, existingData };
          }

          const preservedScannedImg =
            op.targetWine.scannedImageDataUrl ||
            (typeof existingData?.scannedImageDataUrl === "string"
              ? existingData.scannedImageDataUrl
              : "");
          const preservedStoreImg =
            op.targetWine.storeImageDataUrl ||
            (typeof existingData?.storeImageDataUrl === "string"
              ? existingData.storeImageDataUrl
              : "");

          const decision = decisionByWine.get(op.wineId);
          const mergedWine: WineItem = {
            ...op.targetWine,
            id: op.safeWineId,
            scannedImageDataUrl: preservedScannedImg,
            storeImageDataUrl: preservedStoreImg,
            cantidad: nextCantidad,
            outOfStock: op.delta !== 0 ? nextCantidad <= 0 : Boolean(op.targetWine.outOfStock),
            ...(op.costChanged && op.nextCost !== undefined ? { costo: op.nextCost } : {}),
            ...(op.retailChanged ? { precio: op.nextRetail ?? null } : {}),
            ...(op.wholesaleChanged ? { precioMayorista: op.nextWholesale ?? null } : {}),
            ...(decision?.updateRetail && op.nextMarkupMode ? { markupMode: op.nextMarkupMode } : {}),
            ...(decision?.updateRetail && op.nextMarkupValue !== undefined
              ? { markupValue: op.nextMarkupValue }
              : {}),
            ...(decision?.updateWholesale && op.nextWholesaleMarkupMode
              ? { wholesaleMarkupMode: op.nextWholesaleMarkupMode }
              : {}),
            ...(decision?.updateWholesale && op.nextWholesaleMarkupValue !== undefined
              ? { wholesaleMarkupValue: op.nextWholesaleMarkupValue }
              : {}),
            ...(op.anyPricingChanged && withHistory.priceHistory
              ? { priceHistory: withHistory.priceHistory }
              : {}),
          };
          const { fields } = await normalizeWinePayload(uid, mergedWine);
          return { op, kind: "update" as const, nextCantidad, fields, existingData };
        })
      );

      lastWineDiags = normalizedWrites.map((item) => {
        const d = diagnoseWineRulesMismatch(
          item.kind,
          item.op.safeWineId,
          item.existingData,
          item.fields,
          uid
        );
        return `${item.op.safeWineId}:${item.kind}:${item.existingData ? "ex1" : "ex0"}:${d}`;
      });

      for (const item of normalizedWrites) {
        if (item.op.delta !== 0) {
          catalogStockSyncs.push({
            wineId: item.op.wineId,
            stock: item.nextCantidad,
            outOfStock: item.nextCantidad === 0,
          });
        }
        if (item.kind === "set" && item.fields) {
          stage = `batch_set_wine_${item.op.safeWineId}`;
          batch.set(item.op.wineRef, {
            ...item.fields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else if (item.kind === "employee_stock") {
          stage = `batch_update_wine_${item.op.safeWineId}`;
          batch.update(item.op.wineRef, {
            cantidad: item.nextCantidad,
            outOfStock: item.nextCantidad === 0,
            updatedAt: serverTimestamp(),
          });
        } else if (item.kind === "update" && item.fields) {
          stage = `batch_update_wine_${item.op.safeWineId}`;
          const {
            id: _id,
            ownerId: _ownerId,
            scannedAt: normalizedScannedAt,
            ...mutableWineFields
          } = item.fields;
          batch.update(
            item.op.wineRef,
            buildWineUpdatePayload(
              item.existingData,
              mutableWineFields,
              normalizedScannedAt,
              item.op.safeWineId
            )
          );
        }
      }

      stage = stockOnlyForExistingWines
        ? "stock_only_batch_commit"
        : preferServer
          ? "server_recheck_batch_commit"
          : "batch_commit";
      try {
        await batch.commit();
      } catch (commitErr) {
        // When both full and stock-only batches fail and the purchase doc itself does not exist yet,
        // probe committing the purchase document standalone (zero stock mutation = zero double-counting risk)
        if (stockOnlyForExistingWines && !purchaseExists && !isFirestoreOfflineError(commitErr) && !isFirestoreQuotaError(commitErr)) {
          try {
            const isoBatch = writeBatch(db);
            isoBatch.set(ref, purchaseCreateDoc);
            await isoBatch.commit();
            lastPurExists = true;
            lastIsolatedPur = "ok";
          } catch (isoErr) {
            lastIsolatedPur = isoErr instanceof Error ? isoErr.message.slice(0, 80) : "err";
          }
        }
        throw commitErr;
      }
      return catalogStockSyncs;
    };

    let catalogStockSyncs: CatalogStockSyncEntry[] = [];
    try {
      catalogStockSyncs = await executePurchaseBatch(false, false);
    } catch (firstErr) {
      if (isFirestoreOfflineError(firstErr) || isFirestoreQuotaError(firstErr)) {
        throw firstErr;
      }
      try {
        catalogStockSyncs = await executePurchaseBatch(true, false);
      } catch (secondErr) {
        if (isFirestoreOfflineError(secondErr) || isFirestoreQuotaError(secondErr)) {
          throw secondErr;
        }
        // Fallback: commit purchase + stock-only updates atomically (bypasses legacy extra keys on wine docs)
        catalogStockSyncs = await executePurchaseBatch(true, true);
      }
    }

    if (catalogStockSyncs.length > 0) {
      void syncWineStockToPublishedCatalogs(uid, catalogStockSyncs);
    }
    const nowIso = new Date().toISOString();
    return {
      ...normalized,
      createdAt: purchase.createdAt || normalized.createdAt || nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    const diag = [
      `stage=${stage}`,
      `ownerMatch=${auth.currentUser?.uid === uid}`,
      `verified=${Boolean(auth.currentUser?.emailVerified)}`,
      `purExists=${lastPurExists}`,
      `purDiag=${lastPurDiag || "na"}`,
      ...(lastIsolatedPur ? [`isoPur=${lastIsolatedPur}`] : []),
      `items=${normalized.items.length}`,
      `sched=${normalized.paymentSchedule.length}`,
      `taxes=${normalized.taxes.length}`,
      `wineOps=${lastWineOpsCount}`,
      ...(lastWineDiags.length > 0 ? [`wineDiags=[${lastWineDiags.join(";")}]`] : []),
      `supIdL=${normalized.supplierId.length}`,
    ].join(",");
    const wrappedError =
      error instanceof Error
        ? new Error(`${error.message} [${diag}]`)
        : new Error(`${String(error)} [${diag}]`);
    handleFirestoreError(wrappedError, OperationType.WRITE, path);
  }
}

export async function deletePurchaseWithStockInFirestore(
  purchase: PurchaseRecord,
  currentWines: WineItem[],
  revertStock: boolean,
  ownerUid?: string
): Promise<void> {
  const safeId = sanitizeFirestoreId(purchase.id, "pur");
  const path = `purchases/${safeId}`;
  const wineMap = new Map(currentWines.map((w) => [w.id, w]));

  try {
    const purRef = doc(db, "purchases", safeId);
    const decEntries: Array<{ wineId: string; safeWineId: string; wineRef: ReturnType<typeof doc>; qtyToRemove: number; w: WineItem }> = [];
    if (revertStock && purchase.stockApplied) {
      const decByWine = new Map<string, number>();
      for (const it of purchase.items) {
        if (!it.wineId || !wineMap.has(it.wineId)) continue;
        decByWine.set(it.wineId, (decByWine.get(it.wineId) ?? 0) + it.totalUnits);
      }
      for (const [wineId, qtyToRemove] of decByWine.entries()) {
        const w = wineMap.get(wineId);
        if (!w || qtyToRemove <= 0) continue;
        const safeWineId = sanitizeFirestoreId(wineId, "wine");
        decEntries.push({
          wineId,
          safeWineId,
          wineRef: doc(db, "wines", safeWineId),
          qtyToRemove,
          w,
        });
      }
    }

    const executeDeleteBatch = async (preferServer: boolean): Promise<CatalogStockSyncEntry[]> => {
      const [purSnap, wineReads] = await Promise.all([
        preferServer
          ? readWineDocPreferServer(purRef)
          : readWineDocCacheFirst(purRef).then((r) => r.snap),
        Promise.all(
          decEntries.map((entry) =>
            preferServer
              ? readWineDocPreferServer(entry.wineRef).then((snap) => ({ snap, fromCache: false }))
              : readWineDocCacheFirst(entry.wineRef)
          )
        ),
      ]);

      const batch = writeBatch(db);
      if (purSnap.exists()) {
        batch.delete(purRef);
      }
      const catalogStockSyncs: CatalogStockSyncEntry[] = [];

      decEntries.forEach((entry, idx) => {
        const { snap } = wineReads[idx];
        if (!snap.exists()) return;
        const data = snap.data() as Record<string, unknown>;
        const baseCantidad =
          typeof data.cantidad === "number" && Number.isFinite(data.cantidad)
            ? Math.min(100_000, Math.max(-100_000, Math.round(data.cantidad)))
            : Math.min(100_000, Math.max(-100_000, Math.round(entry.w.cantidad)));
        const nextCantidad = Math.max(0, Math.round(baseCantidad - entry.qtyToRemove));
        batch.update(entry.wineRef, {
          cantidad: nextCantidad,
          outOfStock: nextCantidad <= 0,
          updatedAt: serverTimestamp(),
        });
        catalogStockSyncs.push({
          wineId: entry.wineId,
          stock: nextCantidad,
          outOfStock: nextCantidad === 0,
        });
      });

      await batch.commit();
      return catalogStockSyncs;
    };

    let catalogStockSyncs: CatalogStockSyncEntry[] = [];
    try {
      catalogStockSyncs = await executeDeleteBatch(false);
    } catch (firstErr) {
      if (isFirestoreOfflineError(firstErr) || isFirestoreQuotaError(firstErr)) {
        throw firstErr;
      }
      catalogStockSyncs = await executeDeleteBatch(true);
    }

    if (ownerUid && catalogStockSyncs.length > 0) {
      void syncWineStockToPublishedCatalogs(ownerUid, catalogStockSyncs);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Supplier Payments ----------

function docToSupplierPayment(docId: string, data: Record<string, unknown>): SupplierPayment {
  const createdAt = timestampToIso(data.createdAt);
  const method = sanitizeSupplierPaymentMethod(data.method);
  const checkNumber = clampString(data.checkNumber, 64);
  const checkBank = clampString(data.checkBank, 100);
  const checkDueDate = clampString(data.checkDueDate, 32);
  const checkStatus = sanitizeCheckStatus(data.checkStatus);
  const checkStatusUpdatedAt = clampString(data.checkStatusUpdatedAt, 64);
  const checkRejectionReason = clampString(data.checkRejectionReason, 300);
  return {
    id: String(data.id || docId),
    supplierId: clampString(data.supplierId, 128),
    supplierName: clampString(data.supplierName, 150) || "Proveedor",
    purchaseId: clampString(data.purchaseId, 128),
    purchaseLabel: clampString(data.purchaseLabel, 120),
    paymentDate: clampString(data.paymentDate, 32) || getTodayIsoDate(),
    amount: clampAmount(data.amount),
    method,
    isFullPayment: Boolean(data.isFullPayment),
    reference: clampString(data.reference, 120),
    notes: clampString(data.notes, 500),
    ...(checkNumber ? { checkNumber } : {}),
    ...(checkBank ? { checkBank } : {}),
    ...(checkDueDate ? { checkDueDate } : {}),
    ...(checkStatus ? { checkStatus } : {}),
    ...(checkStatusUpdatedAt ? { checkStatusUpdatedAt } : {}),
    ...(checkRejectionReason ? { checkRejectionReason } : {}),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserSupplierPayments(
  uid: string,
  onData: (payments: SupplierPayment[]) => void,
  onError?: (err: Error) => void,
  maxItems = 200
): Unsubscribe {
  const path = "supplierPayments";
  const safeLimit = Math.max(20, Math.min(1000, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, path),
    where("ownerId", "==", uid),
    orderBy("paymentDate", "desc"),
    orderBy("createdAt", "desc"),
    limit(safeLimit)
  );
  const fallbackQ = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        docToSupplierPayment(d.id, d.data() as Record<string, unknown>)
      );
      items.sort((a, b) => {
        const cmp = b.paymentDate.localeCompare(a.paymentDate);
        if (cmp !== 0) return cmp;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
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

export async function createSupplierPaymentInFirestore(
  uid: string,
  payment: Omit<SupplierPayment, "createdAt" | "updatedAt">,
  linkedPurchase?: PurchaseRecord | null
): Promise<SupplierPayment> {
  const safeId = sanitizeFirestoreId(payment.id || `spay_${Date.now()}`, "spay");
  const path = `supplierPayments/${safeId}`;
  const safeAmount = Math.max(0.01, clampAmount(payment.amount));
  const safeMethod = sanitizeSupplierPaymentMethod(payment.method);
  const isCheck = safeMethod === "Cheque";
  const checkNumber = isCheck ? clampString(payment.checkNumber, 64) : "";
  const checkBank = isCheck ? clampString(payment.checkBank, 100) : "";
  const checkDueDate = isCheck ? clampString(payment.checkDueDate, 32) : "";
  const resolvedCheckStatus: CheckStatus | undefined = isCheck
    ? payment.checkStatus ??
      getEffectiveCheckStatus({
        method: safeMethod,
        checkDueDate,
        checkStatus: payment.checkStatus,
      })
    : undefined;
  const shouldApplyPurchaseDelta = !isCheck || resolvedCheckStatus === "cleared";

  try {
    const payRef = doc(db, "supplierPayments", safeId);
    const payload: Record<string, unknown> = {
      id: safeId,
      ownerId: uid,
      supplierId: clampString(payment.supplierId, 128) || "sup_unknown",
      supplierName: clampString(payment.supplierName, 150) || "Proveedor",
      purchaseId: linkedPurchase?.id
        ? sanitizeFirestoreId(linkedPurchase.id, "pur")
        : clampString(payment.purchaseId, 128),
      purchaseLabel: clampString(payment.purchaseLabel, 120),
      paymentDate: clampString(payment.paymentDate, 32) || getTodayIsoDate(),
      amount: safeAmount,
      method: safeMethod,
      isFullPayment: Boolean(payment.isFullPayment),
      reference: clampString(payment.reference, 120),
      notes: clampString(payment.notes, 500),
      ...(checkNumber ? { checkNumber } : {}),
      ...(checkBank ? { checkBank } : {}),
      ...(checkDueDate ? { checkDueDate } : {}),
      ...(resolvedCheckStatus ? { checkStatus: resolvedCheckStatus } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await withServerRecheck(async (preferServer) => {
      if (preferServer) {
        const existingPaySnap = await readWineDocPreferServer(payRef);
        if (existingPaySnap.exists()) {
          return;
        }
      }

      let validPurchaseId = "";
      let purchaseRef: ReturnType<typeof doc> | null = null;
      let purchaseSnapExists = false;
      let serverPurchaseData: Record<string, unknown> | null = null;

      if (linkedPurchase?.id) {
        const safePurId = sanitizeFirestoreId(linkedPurchase.id, "pur");
        purchaseRef = doc(db, "purchases", safePurId);
        const purchaseSnap = await readWineDocPreferServer(purchaseRef);
        if (purchaseSnap.exists()) {
          purchaseSnapExists = true;
          validPurchaseId = safePurId;
          serverPurchaseData = purchaseSnap.data() as Record<string, unknown>;
        }
      }

      const finalPayload = {
        ...payload,
        purchaseId: validPurchaseId || (linkedPurchase ? "" : clampString(payment.purchaseId, 128)),
      };

      const batch = writeBatch(db);
      batch.set(payRef, finalPayload);

      if (shouldApplyPurchaseDelta && purchaseRef && purchaseSnapExists && linkedPurchase) {
        const currentTotal = clampAmount(serverPurchaseData?.total ?? linkedPurchase.total);
        const currentPaid = clampAmount(serverPurchaseData?.paidAmount ?? linkedPurchase.paidAmount);
        const rawSchedule = Array.isArray(serverPurchaseData?.paymentSchedule)
          ? serverPurchaseData.paymentSchedule
          : linkedPurchase.paymentSchedule;
        const nextPaid = Math.min(
          currentTotal,
          Math.round((currentPaid + safeAmount) * 100) / 100
        );
        const nextStatus: PurchasePaymentStatus =
          currentTotal > 0 && nextPaid >= currentTotal - 0.01
            ? "paid"
            : nextPaid > 0
              ? "partial"
              : "pending";
        const nextSchedule = rawSchedule.slice(0, 24).map((s, idx) => {
          const row = (s ?? {}) as Record<string, unknown>;
          return {
            id: clampString(row.id, 128) || `sch_${idx + 1}`,
            dueDate: clampString(row.dueDate, 32),
            amount: clampAmount(row.amount),
            note: clampString(row.note, 120),
            paid: nextStatus === "paid" ? true : Boolean(row.paid),
          };
        });
        batch.update(purchaseRef, {
          paidAmount: nextPaid,
          paymentStatus: nextStatus,
          paymentSchedule: nextSchedule,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
    });
    const nowIso = new Date().toISOString();
    return {
      id: safeId,
      supplierId: String(payload.supplierId),
      supplierName: String(payload.supplierName),
      purchaseId: String(payload.purchaseId),
      purchaseLabel: String(payload.purchaseLabel),
      paymentDate: String(payload.paymentDate),
      amount: safeAmount,
      method: safeMethod,
      isFullPayment: Boolean(payload.isFullPayment),
      reference: String(payload.reference),
      notes: String(payload.notes),
      ...(checkNumber ? { checkNumber } : {}),
      ...(checkBank ? { checkBank } : {}),
      ...(checkDueDate ? { checkDueDate } : {}),
      ...(resolvedCheckStatus ? { checkStatus: resolvedCheckStatus } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSupplierPaymentCheckStatusInFirestore(
  payment: SupplierPayment,
  nextStatus: CheckStatus,
  linkedPurchase?: PurchaseRecord | null,
  rejectionReason = ""
): Promise<void> {
  const safeId = sanitizeFirestoreId(payment.id, "spay");
  const path = `supplierPayments/${safeId}`;
  try {
    const payRef = doc(db, "supplierPayments", safeId);
    const paySnap = await readWineDocPreferServer(payRef);
    if (!paySnap.exists()) return;

    const prevPersistedStatus: CheckStatus =
      sanitizeCheckStatus((paySnap.data() as Record<string, unknown>).checkStatus) ??
      "cleared";

    let purchaseDelta = 0;
    if (prevPersistedStatus !== "cleared" && nextStatus === "cleared") {
      purchaseDelta = payment.amount;
    } else if (prevPersistedStatus === "cleared" && nextStatus === "rejected") {
      purchaseDelta = -payment.amount;
    }

    let purchaseRef: ReturnType<typeof doc> | null = null;
    let purchaseSnapExists = false;
    let serverPurchaseData: Record<string, unknown> | null = null;
    const targetPurchaseId = payment.purchaseId || linkedPurchase?.id || "";

    if (purchaseDelta !== 0 && targetPurchaseId) {
      const safePurId = sanitizeFirestoreId(targetPurchaseId, "pur");
      purchaseRef = doc(db, "purchases", safePurId);
      const purSnap = await readWineDocPreferServer(purchaseRef);
      if (purSnap.exists()) {
        purchaseSnapExists = true;
        serverPurchaseData = purSnap.data() as Record<string, unknown>;
      }
    }

    const nowIso = new Date().toISOString();
    const batch = writeBatch(db);
    batch.update(payRef, {
      checkStatus: nextStatus,
      checkStatusUpdatedAt: nowIso,
      checkRejectionReason:
        nextStatus === "rejected" ? clampString(rejectionReason, 300) : "",
      updatedAt: serverTimestamp(),
    });

    if (purchaseRef && purchaseSnapExists && serverPurchaseData && purchaseDelta !== 0) {
      const currentTotal = clampAmount(serverPurchaseData.total ?? linkedPurchase?.total);
      const currentPaid = clampAmount(
        serverPurchaseData.paidAmount ?? linkedPurchase?.paidAmount
      );
      const rawSchedule = Array.isArray(serverPurchaseData.paymentSchedule)
        ? serverPurchaseData.paymentSchedule
        : linkedPurchase?.paymentSchedule ?? [];
      const nextPaid = Math.min(
        currentTotal,
        Math.max(0, Math.round((currentPaid + purchaseDelta) * 100) / 100)
      );
      const nextStatusPur: PurchasePaymentStatus =
        currentTotal > 0 && nextPaid >= currentTotal - 0.01
          ? "paid"
          : nextPaid > 0
            ? "partial"
            : "pending";
      const nextSchedule = rawSchedule.slice(0, 24).map((s, idx) => {
        const row = (s ?? {}) as Record<string, unknown>;
        return {
          id: clampString(row.id, 128) || `sch_${idx + 1}`,
          dueDate: clampString(row.dueDate, 32),
          amount: clampAmount(row.amount),
          note: clampString(row.note, 120),
          paid: nextStatusPur === "paid" ? true : purchaseDelta < 0 ? false : Boolean(row.paid),
        };
      });
      batch.update(purchaseRef, {
        paidAmount: nextPaid,
        paymentStatus: nextStatusPur,
        paymentSchedule: nextSchedule,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSupplierPaymentInFirestore(
  payment: SupplierPayment,
  linkedPurchase?: PurchaseRecord | null
): Promise<void> {
  const safeId = sanitizeFirestoreId(payment.id, "spay");
  const path = `supplierPayments/${safeId}`;
  try {
    const payRef = doc(db, "supplierPayments", safeId);
    const paySnap = await readWineDocPreferServer(payRef);
    if (!paySnap.exists()) {
      return;
    }
    const persistedData = paySnap.data() as Record<string, unknown>;
    const persistedStatus = sanitizeCheckStatus(persistedData.checkStatus);
    const persistedMethod = sanitizeSupplierPaymentMethod(persistedData.method ?? payment.method);
    const wasCreditedToPurchase =
      persistedMethod !== "Cheque" ||
      persistedStatus === "cleared" ||
      persistedStatus === undefined;

    let purchaseRef: ReturnType<typeof doc> | null = null;
    let purchaseSnapExists = false;
    let serverPurchaseData: Record<string, unknown> | null = null;
    const targetPurchaseId =
      clampString(persistedData.purchaseId, 128) || linkedPurchase?.id || "";

    if (wasCreditedToPurchase && targetPurchaseId) {
      const safePurId = sanitizeFirestoreId(targetPurchaseId, "pur");
      purchaseRef = doc(db, "purchases", safePurId);
      const snap = await readWineDocPreferServer(purchaseRef);
      if (snap.exists()) {
        purchaseSnapExists = true;
        serverPurchaseData = snap.data() as Record<string, unknown>;
      }
    }

    const batch = writeBatch(db);
    batch.delete(payRef);

    if (wasCreditedToPurchase && purchaseRef && purchaseSnapExists && serverPurchaseData) {
      const currentTotal = clampAmount(serverPurchaseData.total ?? linkedPurchase?.total);
      const currentPaid = clampAmount(serverPurchaseData.paidAmount ?? linkedPurchase?.paidAmount);
      const rawSchedule = Array.isArray(serverPurchaseData.paymentSchedule)
        ? serverPurchaseData.paymentSchedule
        : linkedPurchase?.paymentSchedule ?? [];
      const revertAmount = clampAmount(persistedData.amount ?? payment.amount);
      const nextPaid = Math.max(
        0,
        Math.round((currentPaid - revertAmount) * 100) / 100
      );
      const nextStatus: PurchasePaymentStatus =
        currentTotal > 0 && nextPaid >= currentTotal - 0.01
          ? "paid"
          : nextPaid > 0
            ? "partial"
            : "pending";
      const nextSchedule = rawSchedule.slice(0, 24).map((s, idx) => {
        const row = (s ?? {}) as Record<string, unknown>;
        return {
          id: clampString(row.id, 128) || `sch_${idx + 1}`,
          dueDate: clampString(row.dueDate, 32),
          amount: clampAmount(row.amount),
          note: clampString(row.note, 120),
          paid: nextStatus === "paid" ? true : false,
        };
      });
      batch.update(purchaseRef, {
        paidAmount: nextPaid,
        paymentStatus: nextStatus,
        paymentSchedule: nextSchedule,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Customers ----------

function docToCustomer(docId: string, data: Record<string, unknown>): Customer {
  const createdAt = timestampToIso(data.createdAt);
  return {
    id: String(data.id || docId),
    name: clampString(data.name, 150) || "Cliente",
    taxId: clampString(data.taxId, 32),
    phone: clampString(data.phone, 40),
    email: clampString(data.email, 150),
    address: clampString(data.address, 200),
    creditLimit: clampAmount(data.creditLimit),
    notes: clampString(data.notes, 600),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserCustomers(
  uid: string,
  onData: (customers: Customer[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "customers";
  const q = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeResilientQuery(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        docToCustomer(d.id, d.data() as Record<string, unknown>)
      );
      items.sort((a, b) => a.name.localeCompare(b.name, "es"));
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

export async function saveCustomerInFirestore(
  uid: string,
  customer: Omit<Customer, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  }
): Promise<Customer> {
  const safeId = sanitizeFirestoreId(customer.id || `cli_${Date.now()}`, "cli");
  const path = `customers/${safeId}`;
  const ref = doc(db, "customers", safeId);

  const mutable = {
    name: clampString(customer.name, 150) || "Cliente",
    taxId: clampString(customer.taxId, 32),
    phone: clampString(customer.phone, 40),
    email: clampString(customer.email, 150),
    address: clampString(customer.address, 200),
    creditLimit: clampAmount(customer.creditLimit),
    notes: clampString(customer.notes, 600),
    updatedAt: serverTimestamp(),
  };

  try {
    await withServerRecheck(async (preferServer) => {
      const snap = await readDocWithMode(ref, preferServer);
      if (snap.exists()) {
        const existingData = snap.data() as Record<string, unknown>;
        const needsLegacyCreatedAt = !(existingData.createdAt instanceof Timestamp);
        await updateDoc(ref, {
          ...mutable,
          ...(needsLegacyCreatedAt ? { createdAt: serverTimestamp() } : {}),
        });
      } else {
        const batch = writeBatch(db);
        batch.set(ref, {
          id: safeId,
          ownerId: uid,
          ...mutable,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      }
    });
    const nowIso = new Date().toISOString();
    return {
      id: safeId,
      name: mutable.name,
      taxId: mutable.taxId,
      phone: mutable.phone,
      email: mutable.email,
      address: mutable.address,
      creditLimit: mutable.creditLimit,
      notes: mutable.notes,
      createdAt: customer.createdAt || nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCustomerInFirestore(customerId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(customerId, "cli");
  const path = `customers/${safeId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "customers", safeId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Customer Debt Movements (Cuenta Corriente) ----------

function docToCustomerDebtMovement(
  docId: string,
  data: Record<string, unknown>
): CustomerDebtMovement {
  const createdAt = timestampToIso(data.createdAt);
  const paymentMethod = sanitizeCustomerPaymentMethod(data.paymentMethod);
  const checkNumber = clampString(data.checkNumber, 64);
  const checkBank = clampString(data.checkBank, 100);
  const checkDueDate = clampString(data.checkDueDate, 32);
  const checkStatus = sanitizeCheckStatus(data.checkStatus);
  const checkStatusUpdatedAt = clampString(data.checkStatusUpdatedAt, 64);
  const checkRejectionReason = clampString(data.checkRejectionReason, 300);
  return {
    id: String(data.id || docId),
    customerId: clampString(data.customerId, 128),
    customerName: clampString(data.customerName, 150) || "Cliente",
    kind: data.kind === "payment" ? "payment" : "debt",
    saleId: clampString(data.saleId, 128),
    ticketLabel: clampString(data.ticketLabel, 120),
    movementDate: clampString(data.movementDate, 32) || getTodayIsoDate(),
    dueDate: clampString(data.dueDate, 32),
    amount: clampAmount(data.amount),
    paymentMethod,
    reference: clampString(data.reference, 120),
    notes: clampString(data.notes, 500),
    ...(checkNumber ? { checkNumber } : {}),
    ...(checkBank ? { checkBank } : {}),
    ...(checkDueDate ? { checkDueDate } : {}),
    ...(checkStatus ? { checkStatus } : {}),
    ...(checkStatusUpdatedAt ? { checkStatusUpdatedAt } : {}),
    ...(checkRejectionReason ? { checkRejectionReason } : {}),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserCustomerDebtMovements(
  uid: string,
  onData: (movements: CustomerDebtMovement[]) => void,
  onError?: (err: Error) => void,
  maxItems = 250
): Unsubscribe {
  const path = "customerDebtMovements";
  const safeLimit = Math.max(20, Math.min(1000, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, path),
    where("ownerId", "==", uid),
    orderBy("movementDate", "desc"),
    orderBy("createdAt", "desc"),
    limit(safeLimit)
  );
  const fallbackQ = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        docToCustomerDebtMovement(d.id, d.data() as Record<string, unknown>)
      );
      items.sort((a, b) => {
        const cmp = b.movementDate.localeCompare(a.movementDate);
        if (cmp !== 0) return cmp;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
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

export async function createCustomerDebtMovementInFirestore(
  uid: string,
  movement: Omit<CustomerDebtMovement, "createdAt" | "updatedAt">
): Promise<CustomerDebtMovement> {
  const safeId = sanitizeFirestoreId(movement.id || `cdm_${Date.now()}`, "cdm");
  const path = `customerDebtMovements/${safeId}`;
  const safeAmount = Math.max(0.01, clampAmount(movement.amount));
  const safeMethod = sanitizeCustomerPaymentMethod(movement.paymentMethod);
  const safeKind = movement.kind === "payment" ? ("payment" as const) : ("debt" as const);
  const isCheck = safeKind === "payment" && safeMethod === "Cheque";
  const checkNumber = isCheck ? clampString(movement.checkNumber, 64) : "";
  const checkBank = isCheck ? clampString(movement.checkBank, 100) : "";
  const checkDueDate = isCheck ? clampString(movement.checkDueDate, 32) : "";
  const resolvedCheckStatus: CheckStatus | undefined = isCheck
    ? movement.checkStatus ??
      getEffectiveCheckStatus({
        paymentMethod: safeMethod,
        checkDueDate,
        checkStatus: movement.checkStatus,
      })
    : undefined;

  const payload: Record<string, unknown> = {
    id: safeId,
    ownerId: uid,
    customerId: clampString(movement.customerId, 128) || "cli_unknown",
    customerName: clampString(movement.customerName, 150) || "Cliente",
    kind: safeKind,
    saleId: clampString(movement.saleId, 128),
    ticketLabel: clampString(movement.ticketLabel, 120),
    movementDate: clampString(movement.movementDate, 32) || getTodayIsoDate(),
    dueDate: clampString(movement.dueDate, 32),
    amount: safeAmount,
    paymentMethod: safeMethod,
    reference: clampString(movement.reference, 120),
    notes: clampString(movement.notes, 500),
    ...(checkNumber ? { checkNumber } : {}),
    ...(checkBank ? { checkBank } : {}),
    ...(checkDueDate ? { checkDueDate } : {}),
    ...(resolvedCheckStatus ? { checkStatus: resolvedCheckStatus } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, "customerDebtMovements", safeId), payload);
    await batch.commit();
    const nowIso = new Date().toISOString();
    return {
      id: safeId,
      customerId: String(payload.customerId),
      customerName: String(payload.customerName),
      kind: safeKind,
      saleId: String(payload.saleId),
      ticketLabel: String(payload.ticketLabel),
      movementDate: String(payload.movementDate),
      dueDate: String(payload.dueDate),
      amount: safeAmount,
      paymentMethod: safeMethod,
      reference: String(payload.reference),
      notes: String(payload.notes),
      ...(checkNumber ? { checkNumber } : {}),
      ...(checkBank ? { checkBank } : {}),
      ...(checkDueDate ? { checkDueDate } : {}),
      ...(resolvedCheckStatus ? { checkStatus: resolvedCheckStatus } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCustomerDebtCheckStatusInFirestore(
  movementId: string,
  nextStatus: CheckStatus,
  rejectionReason = ""
): Promise<void> {
  const safeId = sanitizeFirestoreId(movementId, "cdm");
  const path = `customerDebtMovements/${safeId}`;
  try {
    const movRef = doc(db, "customerDebtMovements", safeId);
    const snap = await readWineDocPreferServer(movRef);
    if (!snap.exists()) return;
    await updateDoc(movRef, {
      checkStatus: nextStatus,
      checkStatusUpdatedAt: new Date().toISOString(),
      checkRejectionReason:
        nextStatus === "rejected" ? clampString(rejectionReason, 300) : "",
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCustomerDebtMovementInFirestore(
  movementId: string
): Promise<void> {
  const safeId = sanitizeFirestoreId(movementId, "cdm");
  const path = `customerDebtMovements/${safeId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "customerDebtMovements", safeId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Credit Notes (Notas de Crédito y Devoluciones) ----------

function parseCreditNoteItemsFromDoc(raw: unknown): CreditNoteItem[] {
  if (!Array.isArray(raw)) return [];
  const out: CreditNoteItem[] = [];
  for (const entry of raw.slice(0, 100)) {
    const row = (entry ?? {}) as Record<string, unknown>;
    const nombre = clampString(row.nombre, 200);
    if (!nombre) continue;
    const qty = Math.min(10_000, Math.max(1, Math.round(Number(row.qty) || 1)));
    const unitPrice = clampAmount(row.unitPrice);
    const comboComponents = Array.isArray(row.comboComponents)
      ? row.comboComponents
          .slice(0, 20)
          .map((c) => {
            const cRow = (c ?? {}) as Record<string, unknown>;
            return {
              wineId: clampString(cRow.wineId, 128),
              variantId: clampString(cRow.variantId, 128),
              nombre: clampString(cRow.nombre, 200),
              variantLabel: clampString(cRow.variantLabel, 120),
              qty: Math.min(10_000, Math.max(1, Math.round(Number(cRow.qty) || 1))),
            };
          })
          .filter((c) => c.wineId && c.nombre)
      : undefined;
    out.push({
      wineId: clampString(row.wineId, 128),
      variantId: clampString(row.variantId, 128),
      nombre,
      variantLabel: clampString(row.variantLabel, 120),
      codigoBarra: clampString(row.codigoBarra, 64),
      qty,
      unitPrice,
      lineTotal: Math.round(unitPrice * qty * 100) / 100,
      ...(comboComponents && comboComponents.length > 0 ? { comboComponents } : {}),
    });
  }
  return out;
}

function docToCreditNote(docId: string, data: Record<string, unknown>): CreditNote {
  const createdAt = timestampToIso(data.createdAt);
  const items = parseCreditNoteItemsFromDoc(data.items);
  const subtotal = clampAmount(data.subtotal);
  const total = clampAmount(data.total);
  return {
    id: String(data.id || docId),
    noteNumber: Math.max(1, Math.round(Number(data.noteNumber) || 1)),
    customerId: clampString(data.customerId, 128),
    customerName: clampString(data.customerName, 150) || "Consumidor Final",
    saleId: clampString(data.saleId, 128),
    saleTicketNumber: Math.max(1, Math.round(Number(data.saleTicketNumber) || 1)),
    movementDate: clampString(data.movementDate, 32) || getTodayIsoDate(),
    items,
    subtotal,
    total,
    creditToAccount: Boolean(data.creditToAccount),
    notes: clampString(data.notes, 500),
    status: "emitted",
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserCreditNotes(
  uid: string,
  onData: (notes: CreditNote[]) => void,
  onError?: (err: Error) => void,
  maxItems = 200
): Unsubscribe {
  const path = "creditNotes";
  const safeLimit = Math.max(20, Math.min(1000, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, path),
    where("ownerId", "==", uid),
    orderBy("createdAt", "desc"),
    limit(safeLimit)
  );
  const fallbackQ = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        docToCreditNote(d.id, d.data() as Record<string, unknown>)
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

export function computeCreditNoteStockRestorations(
  items: CreditNoteItem[],
  winesSnapshot: WineItem[]
): PosStockDecrementUpdate[] {
  const addQtyByWine = new Map<string, number>();
  for (const item of items) {
    if (item.comboComponents && item.comboComponents.length > 0) {
      for (const comp of item.comboComponents) {
        if (!comp.wineId) continue;
        const add = Math.max(1, Math.round(comp.qty * item.qty));
        addQtyByWine.set(comp.wineId, (addQtyByWine.get(comp.wineId) ?? 0) + add);
      }
    } else if (item.wineId) {
      addQtyByWine.set(
        item.wineId,
        (addQtyByWine.get(item.wineId) ?? 0) + Math.max(1, Math.round(item.qty))
      );
    }
  }

  const byId = new Map(winesSnapshot.map((w) => [w.id, w]));
  const updates: PosStockDecrementUpdate[] = [];
  for (const [wineId, addQty] of addQtyByWine.entries()) {
    const existing = byId.get(wineId);
    if (!existing) continue;
    const nextCantidad = Math.min(
      100_000,
      Math.max(-100_000, Math.round(existing.cantidad) + addQty)
    );
    updates.push({
      wineId,
      nextCantidad,
      nextOutOfStock: nextCantidad <= 0,
      delta: addQty,
    });
  }
  return updates;
}

export async function createCreditNoteWithStockReturnInFirestore(
  uid: string,
  note: CreditNote,
  stockRestorations: PosStockDecrementUpdate[]
): Promise<void> {
  const safeId = sanitizeFirestoreId(note.id || `cn_${Date.now()}`, "cn");
  const path = `creditNotes/${safeId}`;
  const safeItems = parseCreditNoteItemsFromDoc(note.items).map((it) => ({
    wineId: it.wineId,
    variantId: it.variantId,
    nombre: it.nombre,
    variantLabel: it.variantLabel,
    codigoBarra: it.codigoBarra,
    qty: it.qty,
    unitPrice: it.unitPrice,
    lineTotal: it.lineTotal,
    ...(it.comboComponents && it.comboComponents.length > 0
      ? { comboComponents: it.comboComponents }
      : {}),
  }));
  const safeSubtotal = clampAmount(note.subtotal);
  const safeTotal = clampAmount(note.total);
  const safeCustomerId = clampString(note.customerId, 128);
  const safeCustomerName = clampString(note.customerName, 150) || "Consumidor Final";
  const safeNoteNumber = Math.min(99_999_999, Math.max(1, Math.round(note.noteNumber || 1)));

  try {
    const cnRef = doc(db, "creditNotes", safeId);
    const cnPayload = {
      id: safeId,
      ownerId: uid,
      noteNumber: safeNoteNumber,
      customerId: safeCustomerId,
      customerName: safeCustomerName,
      saleId: clampString(note.saleId, 128),
      saleTicketNumber: Math.min(
        99_999_999,
        Math.max(1, Math.round(note.saleTicketNumber || 1))
      ),
      movementDate: clampString(note.movementDate, 32) || getTodayIsoDate(),
      items: safeItems,
      subtotal: safeSubtotal,
      total: safeTotal,
      creditToAccount: Boolean(note.creditToAccount),
      notes: clampString(note.notes, 500),
      status: "emitted",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const catalogStockSyncs = await withServerRecheck<CatalogStockSyncEntry[]>(
      async (preferServer) => {
        if (preferServer) {
          const existingCnSnap = await readWineDocPreferServer(cnRef);
          if (existingCnSnap.exists()) {
            return [];
          }
        }

        const batch = writeBatch(db);
        batch.set(cnRef, cnPayload);

        const nextCatalogSyncs: CatalogStockSyncEntry[] = [];
        const wineReads = await Promise.all(
          stockRestorations.map(async (st) => {
            const safeWineId = sanitizeFirestoreId(st.wineId, "wine");
            const wineRef = doc(db, "wines", safeWineId);
            const snap = await readDocWithMode(wineRef, preferServer);
            return { st, safeWineId, wineRef, snap };
          })
        );
        for (const { st, safeWineId, wineRef, snap } of wineReads) {
          if (snap.exists()) {
            const currentCantidad = Math.min(
              100_000,
              Math.max(
                -100_000,
                Math.round(Number((snap.data() as Record<string, unknown>).cantidad) || 0)
              )
            );
            const nextCant =
              typeof st.delta === "number" && Number.isFinite(st.delta)
                ? Math.min(100_000, Math.max(-100_000, Math.round(currentCantidad + st.delta)))
                : Math.max(
                    Math.min(100_000, Math.max(-100_000, Math.round(st.nextCantidad))),
                    currentCantidad
                  );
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
        }

        if (note.creditToAccount && safeCustomerId && safeTotal > 0) {
          const movId = sanitizeFirestoreId(`cdm_${safeId}`, "cdm");
          const movRef = doc(db, "customerDebtMovements", movId);
          const movSnap = preferServer ? await readWineDocPreferServer(movRef) : null;
          if (!movSnap || !movSnap.exists()) {
            const ncLabel = `NC #${String(safeNoteNumber).padStart(5, "0")}`;
            const ticketLabel = `Ticket #${String(note.saleTicketNumber || 1).padStart(5, "0")}`;
            batch.set(movRef, {
              id: movId,
              ownerId: uid,
              customerId: safeCustomerId,
              customerName: safeCustomerName,
              kind: "payment",
              saleId: clampString(note.saleId, 128),
              ticketLabel: `${ncLabel} (${ticketLabel})`,
              movementDate: clampString(note.movementDate, 32) || getTodayIsoDate(),
              dueDate: "",
              amount: safeTotal,
              paymentMethod: "Nota de Credito",
              reference: ncLabel,
              notes: clampString(
                note.notes || `Nota de Crédito ${ncLabel} sobre ${ticketLabel}`,
                500
              ),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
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

// ============================================================
// Web Catalog Orders (`pedidos_web`)
// ============================================================

const VALID_WEB_ORDER_STATUSES: readonly WebOrderStatus[] = [
  "recibido",
  "preparado",
  "facturado",
  "cobrado",
  "entregado",
  "finalizado",
  "Pendiente",
  "Confirmado",
  "Preparado",
  "En camino / Listo",
  "Completado",
  "Cancelado",
];

function sanitizeWebOrderStatus(val: unknown): WebOrderStatus {
  return VALID_WEB_ORDER_STATUSES.includes(val as WebOrderStatus)
    ? (val as WebOrderStatus)
    : "recibido";
}

function cleanOrderVariantLabel(val: unknown): string {
  if (val === null || val === undefined) return "";
  const trimmed = String(val).trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "null" || lower === "undefined") return "";
  return clampString(trimmed, 120);
}

export interface WebOrderHistoryActor {
  actorUid?: string;
  actorName: string;
  actorRole?: WebOrderStatusHistoryActorRole;
  note?: string;
}

const VALID_HISTORY_ACTOR_ROLES: readonly WebOrderStatusHistoryActorRole[] = [
  "owner",
  "employee",
  "superadmin",
  "customer",
  "system",
];

function sanitizeHistoryActorRole(
  val: unknown
): WebOrderStatusHistoryActorRole | undefined {
  return VALID_HISTORY_ACTOR_ROLES.includes(val as WebOrderStatusHistoryActorRole)
    ? (val as WebOrderStatusHistoryActorRole)
    : undefined;
}

function buildWebOrderHistoryEntry(params: {
  fromStatus: WebOrderStatus | null;
  toStatus: WebOrderStatus;
  timestamp?: string;
  actor?: Partial<WebOrderHistoryActor>;
  defaultActorName?: string;
  defaultActorRole?: WebOrderStatusHistoryActorRole;
  note?: string;
}): WebOrderStatusHistoryEntry {
  const actorName =
    clampString(params.actor?.actorName, 120) ||
    params.defaultActorName ||
    "Sistema";
  const actorUid = clampString(params.actor?.actorUid, 128);
  const actorRole =
    sanitizeHistoryActorRole(params.actor?.actorRole) ?? params.defaultActorRole;
  const rawNote = params.note ?? params.actor?.note;
  const note = clampString(rawNote, 250);
  const timestamp = clampString(params.timestamp, 40) || new Date().toISOString();
  return {
    fromStatus: params.fromStatus,
    toStatus: params.toStatus,
    timestamp,
    actorName,
    ...(actorUid ? { actorUid } : {}),
    ...(actorRole ? { actorRole } : {}),
    ...(note ? { note } : {}),
  };
}

function parseWebOrderStatusHistory(
  raw: unknown
): WebOrderStatusHistoryEntry[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const entries: WebOrderStatusHistoryEntry[] = [];
  for (let i = 0; i < raw.length && entries.length < 50; i++) {
    const row = (raw[i] ?? {}) as Record<string, unknown>;
    const fromStatus =
      row.fromStatus === null || row.fromStatus === undefined || row.fromStatus === ""
        ? null
        : sanitizeWebOrderStatus(row.fromStatus);
    const toStatus = sanitizeWebOrderStatus(row.toStatus);
    const timestamp = timestampToIso(row.timestamp);
    const actorName = clampString(row.actorName, 120) || "Sistema";
    const actorUid = clampString(row.actorUid, 128);
    const actorRole = sanitizeHistoryActorRole(row.actorRole);
    const note = clampString(row.note, 250);
    entries.push({
      fromStatus,
      toStatus,
      timestamp,
      actorName,
      ...(actorUid ? { actorUid } : {}),
      ...(actorRole ? { actorRole } : {}),
      ...(note ? { note } : {}),
    });
  }
  entries.sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  return entries;
}

export async function updateWebOrderStatusInFirestore(
  orderId: string,
  nextStatus: WebOrderStatus,
  actor?: Partial<WebOrderHistoryActor>
): Promise<void> {
  const safeId = sanitizeFirestoreId(orderId, "ord");
  const path = `pedidos_web/${safeId}`;
  const orderRef = doc(db, "pedidos_web", safeId);
  try {
    const orderSnap = await readWineDocPreferServer(orderRef);
    if (!orderSnap.exists()) {
      throw new Error("El pedido web ya no existe.");
    }
    const serverStatus = sanitizeWebOrderStatus(
      (orderSnap.data() as Record<string, unknown>).status
    );
    if (serverStatus === "Completado" || serverStatus === "Cancelado") {
      throw new Error(
        `El pedido ya se encuentra cerrado en estado ${serverStatus}.`
      );
    }
    if (serverStatus === nextStatus && !actor?.note) {
      return;
    }
    const historyEntry = buildWebOrderHistoryEntry({
      fromStatus: serverStatus,
      toStatus: nextStatus,
      actor,
      defaultActorName: "Operador del comercio",
      defaultActorRole: "owner",
    });
    await updateDoc(orderRef, {
      status: nextStatus,
      updatedAt: serverTimestamp(),
      statusHistory: arrayUnion(historyEntry),
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes("ya no existe") || err.message.includes("cerrado"))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

function docToWebOrder(docId: string, data: Record<string, unknown>): WebOrder {
  const createdAt = timestampToIso(data.createdAt);
  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items: WebOrderItem[] = rawItems.slice(0, 100).map((it) => {
    const row = (it ?? {}) as Record<string, unknown>;
    const qty = Math.max(1, Math.round(Number(row.qty) || 1));
    const unitPrice = clampAmount(row.unitPrice);
    const promoId = clampString(row.promoId, 128);
    const promoName = clampString(row.promoName, 150);
    const promoType = sanitizePromoType(row.promoType);
    const comboComponents = parsePromoComboComponents(row.comboComponents);
    return {
      wineId: clampString(row.wineId, 128),
      variantId: clampString(row.variantId, 128),
      nombre: clampString(row.nombre, 200) || "Producto",
      variantLabel: cleanOrderVariantLabel(row.variantLabel),
      qty,
      unitPrice,
      lineTotal: clampAmount(row.lineTotal) || qty * unitPrice,
      ...(promoId ? { promoId } : {}),
      ...(promoName ? { promoName } : {}),
      ...(promoType ? { promoType } : {}),
      ...(comboComponents.length > 0 ? { comboComponents } : {}),
    };
  });

  const deliveryMode: WebOrderDeliveryMode =
    data.deliveryMode === "delivery" ? "delivery" : "pickup";
  const statusHistory = parseWebOrderStatusHistory(data.statusHistory);

  return {
    id: String(data.id || docId),
    ownerId: clampString(data.ownerId, 128),
    catalogId: clampString(data.catalogId, 128),
    storeName: clampString(data.storeName, 120) || PUBLIC_STORE_NAME,
    customerName: clampString(data.customerName, 120) || "Cliente",
    customerPhone: clampString(data.customerPhone, 30),
    deliveryMode,
    shippingZoneId: clampString(data.shippingZoneId, 128),
    shippingZoneName: clampString(data.shippingZoneName, 80),
    shippingCost: deliveryMode === "delivery" ? clampAmount(data.shippingCost) : 0,
    streetAddress: clampString(data.streetAddress, 200),
    floorApartment: clampString(data.floorApartment, 80),
    references: clampString(data.references, 250),
    items,
    subtotal: clampAmount(data.subtotal),
    total: clampAmount(data.total),
    totalUnits: Math.max(
      1,
      Math.round(Number(data.totalUnits) || items.reduce((a, i) => a + i.qty, 0) || 1)
    ),
    paymentMethod: clampString(data.paymentMethod, 50) || "Efectivo",
    status: sanitizeWebOrderStatus(data.status),
    ...(statusHistory.length > 0 ? { statusHistory } : {}),
    stockDeducted: Boolean(data.stockDeducted),
    posSaleId: clampString(data.posSaleId, 128),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export async function createPublicWebOrderInFirestore(input: {
  id?: string;
  ownerId: string;
  catalogId: string;
  storeName: string;
  customerName: string;
  customerPhone: string;
  deliveryMode: WebOrderDeliveryMode;
  shippingZoneId?: string;
  shippingZoneName?: string;
  shippingCost?: number;
  streetAddress?: string;
  floorApartment?: string;
  references?: string;
  paymentMethod?: string;
  items: WebOrderItem[];
  subtotal: number;
  total: number;
  totalUnits: number;
}): Promise<WebOrder> {
  const safeId = sanitizeFirestoreId(
    input.id || `ped_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    "ped"
  );
  const safeOwnerId = sanitizeFirestoreId(input.ownerId, "owner");
  const safeCatalogId = sanitizeFirestoreId(
    input.catalogId || DEFAULT_PUBLIC_CATALOG_ID,
    DEFAULT_PUBLIC_CATALOG_ID
  );
  const deliveryMode: WebOrderDeliveryMode =
    input.deliveryMode === "delivery" ? "delivery" : "pickup";

  const safeItems: WebOrderItem[] = input.items.slice(0, 100).map((it) => {
    const qty = Math.max(1, Math.min(10000, Math.round(Number(it.qty) || 1)));
    const unitPrice = clampAmount(it.unitPrice);
    const promoId = clampString(it.promoId, 128);
    const promoName = clampString(it.promoName, 150);
    const promoType = sanitizePromoType(it.promoType);
    const comboComponents = parsePromoComboComponents(it.comboComponents);
    return {
      wineId: sanitizeFirestoreId(it.wineId, "item"),
      variantId: it.variantId ? sanitizeFirestoreId(it.variantId, "var") : "",
      nombre: clampString(it.nombre, 200) || "Producto",
      variantLabel: cleanOrderVariantLabel(it.variantLabel),
      qty,
      unitPrice,
      lineTotal:
        it.lineTotal !== undefined && it.lineTotal !== null
          ? clampAmount(it.lineTotal)
          : Math.round(qty * unitPrice),
      ...(promoId ? { promoId } : {}),
      ...(promoName ? { promoName } : {}),
      ...(promoType ? { promoType } : {}),
      ...(comboComponents.length > 0 ? { comboComponents } : {}),
    };
  });

  if (safeItems.length === 0) {
    throw new Error("El pedido debe incluir al menos un producto.");
  }

  const shippingCost =
    deliveryMode === "delivery" ? clampAmount(input.shippingCost) : 0;
  const subtotal = clampAmount(input.subtotal);
  const total = clampAmount(input.total);
  const totalUnits = Math.max(
    1,
    Math.min(
      100000,
      Math.round(Number(input.totalUnits) || safeItems.reduce((a, i) => a + i.qty, 0))
    )
  );
  const safeCustomerName = clampString(input.customerName, 120) || "Cliente";
  const createdIso = new Date().toISOString();
  const initialHistory = [
    buildWebOrderHistoryEntry({
      fromStatus: null,
      toStatus: "Pendiente",
      timestamp: createdIso,
      defaultActorName: `Cliente · ${clampString(safeCustomerName, 90) || "Catálogo público"}`,
      defaultActorRole: "customer",
      note: "Pedido ingresado desde Catálogo Público",
    }),
  ];

  const payload = {
    id: safeId,
    ownerId: safeOwnerId,
    catalogId: safeCatalogId,
    storeName: clampString(input.storeName, 120) || PUBLIC_STORE_NAME,
    customerName: safeCustomerName,
    customerPhone: clampString(input.customerPhone, 30),
    deliveryMode,
    shippingZoneId:
      deliveryMode === "delivery" ? clampString(input.shippingZoneId, 128) : "",
    shippingZoneName:
      deliveryMode === "delivery" ? clampString(input.shippingZoneName, 80) : "",
    shippingCost,
    streetAddress:
      deliveryMode === "delivery" ? clampString(input.streetAddress, 200) : "",
    floorApartment:
      deliveryMode === "delivery" ? clampString(input.floorApartment, 80) : "",
    references:
      deliveryMode === "delivery" ? clampString(input.references, 250) : "",
    paymentMethod: clampString(input.paymentMethod, 50) || "Efectivo",
    items: safeItems,
    subtotal,
    total,
    totalUnits,
    status: "Pendiente" as const,
    statusHistory: initialHistory,
    stockDeducted: false,
    posSaleId: "",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const path = `pedidos_web/${safeId}`;
  try {
    // Re-validate live server stock in the published catalog before creating the order
    const requestedByWineId = new Map<
      string,
      { totalQty: number; nombre: string; variantIds: Set<string> }
    >();
    for (const it of safeItems) {
      if (Array.isArray(it.comboComponents) && it.comboComponents.length > 0) {
        for (const comp of it.comboComponents) {
          const prev = requestedByWineId.get(comp.wineId);
          const variantIds = prev?.variantIds ?? new Set<string>();
          if (comp.variantId) variantIds.add(comp.variantId);
          requestedByWineId.set(comp.wineId, {
            totalQty: (prev?.totalQty ?? 0) + comp.qty * it.qty,
            nombre: prev?.nombre ?? comp.nombre,
            variantIds,
          });
        }
      } else {
        const prev = requestedByWineId.get(it.wineId);
        const variantIds = prev?.variantIds ?? new Set<string>();
        if (it.variantId) variantIds.add(it.variantId);
        requestedByWineId.set(it.wineId, {
          totalQty: (prev?.totalQty ?? 0) + it.qty,
          nombre: prev?.nombre ?? it.nombre,
          variantIds,
        });
      }
    }

    const serverChecks = await Promise.all(
      Array.from(requestedByWineId.entries()).map(async ([wineId, reqInfo]) => {
        const itemRef = doc(db, "publicCatalogs", safeCatalogId, "items", wineId);
        const snap = await getDocFromServer(itemRef).catch(() => getDoc(itemRef));
        return { wineId, reqInfo, snap };
      })
    );

    for (const { reqInfo, snap } of serverChecks) {
      if (!snap.exists()) {
        throw new CatalogStockConflictError(
          `«${reqInfo.nombre}» ya no está publicado en el catálogo.`
        );
      }
      const data = snap.data() as Record<string, unknown>;
      if (data.published !== true) {
        throw new CatalogStockConflictError(
          `«${reqInfo.nombre}» ya no está disponible en el catálogo.`
        );
      }
      if (Boolean(data.outOfStock)) {
        throw new CatalogStockConflictError(
          `«${reqInfo.nombre}» pasó a Sin stock y no puede incluirse en el pedido.`
        );
      }
      if (reqInfo.variantIds.size > 0 && Array.isArray(data.variants)) {
        const variants = parseVariantsFromDoc(data.variants) ?? [];
        for (const vid of reqInfo.variantIds) {
          const v = variants.find((itemVar) => itemVar.id === vid);
          if (v && v.outOfStock) {
            throw new CatalogStockConflictError(
              `La variante «${v.label}» de «${reqInfo.nombre}» pasó a Sin stock.`
            );
          }
        }
      }
      if (typeof data.stock === "number" && Number.isFinite(data.stock)) {
        const serverStock = Math.max(0, Math.round(data.stock));
        if (serverStock === 0) {
          throw new CatalogStockConflictError(
            `«${reqInfo.nombre}» agotó su stock en tiempo real.`
          );
        }
        if (reqInfo.totalQty > serverStock) {
          throw new CatalogStockConflictError(
            `Stock insuficiente para «${reqInfo.nombre}»: quedan ${serverStock} ${
              serverStock === 1 ? "unidad disponible" : "unidades disponibles"
            } (solicitaste ${reqInfo.totalQty}).`
          );
        }
      }
    }

    const batch = writeBatch(db);
    batch.set(doc(db, "pedidos_web", safeId), payload);
    await batch.commit();
    const nowIso = new Date().toISOString();
    return {
      ...payload,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    if (error instanceof CatalogStockConflictError) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeUserWebOrders(
  uid: string,
  onData: (orders: WebOrder[]) => void,
  onError?: (err: Error) => void,
  maxItems = 150
): Unsubscribe {
  const path = "pedidos_web";
  const safeLimit = Math.max(20, Math.min(500, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, path),
    where("ownerId", "==", uid),
    orderBy("createdAt", "desc"),
    limit(safeLimit)
  );
  const fallbackQ = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
    (snapshot) => {
      const orders = snapshot.docs.map((d) =>
        docToWebOrder(d.id, d.data() as Record<string, unknown>)
      );
      orders.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      onData(orders);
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

function findMatchingWineForOrderItem(
  wines: WineItem[],
  orderWineId: string
): WineItem | undefined {
  return (
    wines.find((w) => w.id === orderWineId) ??
    wines.find((w) => sanitizeFirestoreId(w.id, "item") === orderWineId)
  );
}

export async function confirmWebOrderWithStockInFirestore(
  order: WebOrder,
  wines: WineItem[],
  actor?: Partial<WebOrderHistoryActor>
): Promise<PosStockDecrementUpdate[]> {
  if (order.status !== "Pendiente") {
    throw new Error("Solo se pueden confirmar pedidos en estado Pendiente.");
  }

  const requiredQtyByWineId = new Map<
    string,
    { wine: WineItem; qty: number; label: string }
  >();
  const missingLabels: string[] = [];

  for (const item of order.items) {
    if (Array.isArray(item.comboComponents) && item.comboComponents.length > 0) {
      for (const comp of item.comboComponents) {
        const wine = findMatchingWineForOrderItem(wines, comp.wineId);
        if (!wine) {
          missingLabels.push(`${comp.nombre} (en ${item.nombre})`);
          continue;
        }
        const prev = requiredQtyByWineId.get(wine.id);
        requiredQtyByWineId.set(wine.id, {
          wine,
          qty: (prev?.qty ?? 0) + comp.qty * item.qty,
          label: prev?.label ?? comp.nombre,
        });
      }
    } else {
      const wine = findMatchingWineForOrderItem(wines, item.wineId);
      if (!wine) {
        missingLabels.push(item.nombre);
        continue;
      }
      const prev = requiredQtyByWineId.get(wine.id);
      requiredQtyByWineId.set(wine.id, {
        wine,
        qty: (prev?.qty ?? 0) + item.qty,
        label: item.nombre,
      });
    }
  }

  if (missingLabels.length > 0) {
    throw new Error(
      `No se encontró en inventario: ${missingLabels.join(", ")}. Verificá los artículos antes de confirmar.`
    );
  }

  const insufficient: string[] = [];
  const stockUpdates: PosStockDecrementUpdate[] = [];
  for (const { wine, qty, label } of requiredQtyByWineId.values()) {
    const available = Math.max(0, Math.round(Number(wine.cantidad) || 0));
    if (available < qty) {
      insufficient.push(`${label} (disponible: ${available}, pedido: ${qty})`);
      continue;
    }
    const nextCantidad = Math.max(0, available - qty);
    stockUpdates.push({
      wineId: wine.id,
      nextCantidad,
      nextOutOfStock: nextCantidad === 0 ? true : Boolean(wine.outOfStock),
      delta: -qty,
    });
  }

  if (insufficient.length > 0) {
    throw new Error(`Stock insuficiente para: ${insufficient.join(" · ")}.`);
  }

  const safeOrderId = sanitizeFirestoreId(order.id, "ped");
  const path = `pedidos_web/${safeOrderId}`;
  const orderRef = doc(db, "pedidos_web", safeOrderId);
  try {
    const orderSnap = await readWineDocPreferServer(orderRef);
    if (!orderSnap.exists()) {
      throw new Error("El pedido web ya no existe.");
    }
    const serverStatus = sanitizeWebOrderStatus(
      (orderSnap.data() as Record<string, unknown>).status
    );
    if (serverStatus !== "Pendiente") {
      throw new Error(
        `Este pedido ya fue procesado en otro dispositivo (estado actual: ${serverStatus}).`
      );
    }

    const wineReads = await Promise.all(
      stockUpdates.map(async (st) => {
        const safeWineId = sanitizeFirestoreId(st.wineId, "wine");
        const wineRef = doc(db, "wines", safeWineId);
        const snap = await readWineDocPreferServer(wineRef);
        return { st, wineRef, snap };
      })
    );
    const resolvedUpdates: PosStockDecrementUpdate[] = [];
    const confirmHistoryEntry = buildWebOrderHistoryEntry({
      fromStatus: serverStatus,
      toStatus: "Confirmado",
      actor,
      defaultActorName: "Operador del comercio",
      defaultActorRole: "owner",
      note:
        stockUpdates.length > 0
          ? "Pedido confirmado y stock descontado"
          : "Pedido confirmado",
    });
    const batch = writeBatch(db);
    batch.update(orderRef, {
      status: "Confirmado",
      stockDeducted: true,
      updatedAt: serverTimestamp(),
      statusHistory: arrayUnion(confirmHistoryEntry),
    });
    for (const { st, wineRef, snap } of wineReads) {
      let nextCant = st.nextCantidad;
      if (snap.exists()) {
        if (typeof st.delta === "number" && Number.isFinite(st.delta)) {
          const cur = Math.max(
            0,
            Math.round(Number((snap.data() as Record<string, unknown>).cantidad) || 0)
          );
          nextCant = Math.min(100_000, Math.max(0, Math.round(cur + st.delta)));
        }
        const nextOut = nextCant === 0 ? true : Boolean(st.nextOutOfStock);
        batch.update(wineRef, {
          cantidad: nextCant,
          outOfStock: nextOut,
          updatedAt: serverTimestamp(),
        });
        resolvedUpdates.push({ ...st, nextCantidad: nextCant, nextOutOfStock: nextOut });
      }
    }
    await batch.commit();
    if (resolvedUpdates.length > 0) {
      void syncWineStockToPublishedCatalogs(
        order.ownerId,
        resolvedUpdates.map((st) => ({
          wineId: st.wineId,
          stock: st.nextCantidad,
          outOfStock: st.nextOutOfStock,
        }))
      );
    }
    return resolvedUpdates.length > 0 ? resolvedUpdates : stockUpdates;
  } catch (error) {
    if (error instanceof Error && (error.message.includes("ya no existe") || error.message.includes("otro dispositivo"))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cancelWebOrderWithStockInFirestore(
  order: WebOrder,
  wines: WineItem[],
  actor?: Partial<WebOrderHistoryActor>
): Promise<PosStockDecrementUpdate[]> {
  if (order.status === "Completado" || order.status === "Cancelado") {
    throw new Error("No se puede cancelar un pedido ya completado o cancelado.");
  }

  const safeOrderId = sanitizeFirestoreId(order.id, "ped");
  const path = `pedidos_web/${safeOrderId}`;
  const orderRef = doc(db, "pedidos_web", safeOrderId);
  try {
    const orderSnap = await readWineDocPreferServer(orderRef);
    if (!orderSnap.exists()) {
      throw new Error("El pedido web ya no existe.");
    }
    const serverOrderData = orderSnap.data() as Record<string, unknown>;
    const serverStatus = sanitizeWebOrderStatus(serverOrderData.status);
    if (serverStatus === "Completado" || serverStatus === "Cancelado") {
      throw new Error(
        `El pedido ya fue cerrado en otro dispositivo (estado actual: ${serverStatus}).`
      );
    }
    const shouldRestoreStock = Boolean(serverOrderData.stockDeducted);

    const stockRestorations: PosStockDecrementUpdate[] = [];
    if (shouldRestoreStock) {
      const restoreByWine = new Map<string, { wine: WineItem; qty: number }>();
      for (const item of order.items) {
        if (Array.isArray(item.comboComponents) && item.comboComponents.length > 0) {
          for (const comp of item.comboComponents) {
            const wine = findMatchingWineForOrderItem(wines, comp.wineId);
            if (!wine) continue;
            const prev = restoreByWine.get(wine.id);
            restoreByWine.set(wine.id, {
              wine,
              qty: (prev?.qty ?? 0) + comp.qty * item.qty,
            });
          }
        } else {
          const wine = findMatchingWineForOrderItem(wines, item.wineId);
          if (!wine) continue;
          const prev = restoreByWine.get(wine.id);
          restoreByWine.set(wine.id, {
            wine,
            qty: (prev?.qty ?? 0) + item.qty,
          });
        }
      }
      for (const { wine, qty } of restoreByWine.values()) {
        const nextCantidad = Math.min(
          100_000,
          Math.max(0, Math.round(Number(wine.cantidad) || 0) + qty)
        );
        stockRestorations.push({
          wineId: wine.id,
          nextCantidad,
          nextOutOfStock: nextCantidad === 0,
          delta: qty,
        });
      }
    }

    const wineReads = await Promise.all(
      stockRestorations.map(async (st) => {
        const safeWineId = sanitizeFirestoreId(st.wineId, "wine");
        const wineRef = doc(db, "wines", safeWineId);
        const snap = await readWineDocPreferServer(wineRef);
        return { st, wineRef, snap };
      })
    );
    const resolvedRestorations: PosStockDecrementUpdate[] = [];
    const cancelHistoryEntry = buildWebOrderHistoryEntry({
      fromStatus: serverStatus,
      toStatus: "Cancelado",
      actor,
      defaultActorName: "Operador del comercio",
      defaultActorRole: "owner",
      note:
        clampString(actor?.note, 250) ||
        (shouldRestoreStock
          ? "Pedido cancelado y stock restaurado"
          : "Pedido cancelado"),
    });
    const batch = writeBatch(db);
    batch.update(orderRef, {
      status: "Cancelado",
      stockDeducted: false,
      updatedAt: serverTimestamp(),
      statusHistory: arrayUnion(cancelHistoryEntry),
    });
    for (const { st, wineRef, snap } of wineReads) {
      if (!snap.exists()) continue;
      let nextCant = st.nextCantidad;
      if (typeof st.delta === "number" && Number.isFinite(st.delta)) {
        const cur = Math.max(
          0,
          Math.round(Number((snap.data() as Record<string, unknown>).cantidad) || 0)
        );
        nextCant = Math.min(100_000, Math.max(0, Math.round(cur + st.delta)));
      }
      const nextOut = nextCant === 0;
      batch.update(wineRef, {
        cantidad: nextCant,
        outOfStock: nextOut,
        updatedAt: serverTimestamp(),
      });
      resolvedRestorations.push({ ...st, nextCantidad: nextCant, nextOutOfStock: nextOut });
    }
    await batch.commit();
    if (resolvedRestorations.length > 0) {
      void syncWineStockToPublishedCatalogs(
        order.ownerId,
        resolvedRestorations.map((st) => ({
          wineId: st.wineId,
          stock: st.nextCantidad,
          outOfStock: st.nextOutOfStock,
        }))
      );
    }
    return resolvedRestorations.length > 0 ? resolvedRestorations : stockRestorations;
  } catch (error) {
    if (error instanceof Error && (error.message.includes("ya no existe") || error.message.includes("otro dispositivo"))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function completeWebOrderInFirestore(
  orderId: string,
  posSaleId: string,
  stockDeducted: boolean,
  actor?: Partial<WebOrderHistoryActor>
): Promise<void> {
  const safeOrderId = sanitizeFirestoreId(orderId, "ped");
  const path = `pedidos_web/${safeOrderId}`;
  const orderRef = doc(db, "pedidos_web", safeOrderId);
  try {
    const orderSnap = await readWineDocPreferServer(orderRef);
    if (!orderSnap.exists()) return;
    const serverStatus = sanitizeWebOrderStatus(
      (orderSnap.data() as Record<string, unknown>).status
    );
    if (serverStatus === "Completado" || serverStatus === "Cancelado") {
      return;
    }
    const completeHistoryEntry = buildWebOrderHistoryEntry({
      fromStatus: serverStatus,
      toStatus: "Completado",
      actor,
      defaultActorName: "Caja POS",
      defaultActorRole: "system",
      note:
        clampString(actor?.note, 250) ||
        (posSaleId === "arca_billed"
          ? "Facturado con AFIP / ARCA desde Caja POS"
          : "Facturado y cobrado en Caja POS"),
    });
    await updateDoc(orderRef, {
      status: "Completado",
      posSaleId: clampString(posSaleId, 128),
      stockDeducted: Boolean(stockDeducted),
      updatedAt: serverTimestamp(),
      statusHistory: arrayUnion(completeHistoryEntry),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================
// Promotions, Combos & Quantity/Winery Discounts (`promotions` & `publicCatalogs/{id}/promotions`)
// ============================================================

function parsePromotionTiersFromDoc(raw: unknown): PromotionTier[] {
  if (!Array.isArray(raw)) return [];
  const out: PromotionTier[] = [];
  for (let i = 0; i < raw.length && out.length < 15; i++) {
    const row = (raw[i] ?? {}) as Record<string, unknown>;
    const benefitMode: PromotionBenefitMode =
      row.benefitMode === "fixed_unit_price" ? "fixed_unit_price" : "percent";
    const minQty = Math.min(10_000, Math.max(1, Math.round(Number(row.minQty) || 2)));
    let value = Number(row.value);
    if (!Number.isFinite(value) || value < 0) value = 0;
    if (benefitMode === "percent") {
      value = Math.min(100, Math.max(0.01, Math.round(value * 100) / 100));
    } else {
      value = Math.min(1_000_000_000, Math.round(value * 100) / 100);
    }
    out.push({ minQty, benefitMode, value });
  }
  out.sort((a, b) => a.minQty - b.minQty);
  return out;
}

export function buildNormalizedPromotionRecord(
  promo: Omit<PromotionRule, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  }
): PromotionRule {
  const nowIso = new Date().toISOString();
  const safeId = sanitizeFirestoreId(promo.id || `prm_${Date.now()}`, "prm");
  const type: PromotionType = sanitizePromoType(promo.type) ?? "combo";

  const comboComponents: PromotionComboComponent[] =
    type === "combo" ? parsePromoComboComponents(promo.comboComponents) : [];

  const targetWineIds =
    (type === "product_qty" || type === "category_qty") &&
    Array.isArray(promo.targetWineIds)
      ? Array.from(
          new Set(
            promo.targetWineIds
              .map((id) => clampString(id, 128))
              .filter((id) => id.length > 0)
          )
        ).slice(0, 150)
      : [];

  const targetWineries =
    (type === "winery_qty" || type === "category_qty") &&
    Array.isArray(promo.targetWineries)
      ? Array.from(
          new Set(
            promo.targetWineries
              .map((w) => clampString(w, 150))
              .filter((w) => w.length > 0)
          )
        ).slice(0, 80)
      : [];

  const targetCategories =
    type === "category_qty" && Array.isArray(promo.targetCategories)
      ? Array.from(
          new Set(
            promo.targetCategories
              .map((c) => clampString(c, 80))
              .filter((c) => c.length > 0)
          )
        ).slice(0, 80)
      : [];

  const tiers = type === "combo" ? [] : parsePromotionTiersFromDoc(promo.tiers);

  return {
    id: safeId,
    ...(promo.ownerId ? { ownerId: clampString(promo.ownerId, 128) } : {}),
    name: clampString(promo.name, 150) || "Promoción",
    description: clampString(promo.description, 400),
    type,
    active: Boolean(promo.active),
    applyInPos: Boolean(promo.applyInPos),
    applyInCatalog: Boolean(promo.applyInCatalog),
    startsAt: clampString(promo.startsAt, 32),
    endsAt: clampString(promo.endsAt, 32),
    comboBarcode: type === "combo" ? clampString(promo.comboBarcode, 64) : "",
    comboPrice: type === "combo" ? clampAmount(promo.comboPrice) : 0,
    imageDataUrl: clampString(promo.imageDataUrl, 180_000),
    imageUrl: clampString(promo.imageUrl, 1000),
    comboComponents,
    targetWineIds,
    targetWineries,
    targetCategories,
    tiers,
    createdAt: promo.createdAt || nowIso,
    updatedAt: promo.updatedAt || nowIso,
  };
}

function docToPromotionRule(docId: string, data: Record<string, unknown>): PromotionRule {
  const createdAt = timestampToIso(data.createdAt);
  return {
    id: String(data.id || docId),
    ownerId: clampString(data.ownerId, 128),
    name: clampString(data.name, 150) || "Promoción",
    description: clampString(data.description, 400),
    type: sanitizePromoType(data.type) ?? "combo",
    active: Boolean(data.active),
    applyInPos: data.applyInPos !== false,
    applyInCatalog: Boolean(data.applyInCatalog),
    startsAt: clampString(data.startsAt, 32),
    endsAt: clampString(data.endsAt, 32),
    comboBarcode: clampString(data.comboBarcode, 64),
    comboPrice: clampAmount(data.comboPrice),
    imageDataUrl: typeof data.imageDataUrl === "string" ? data.imageDataUrl : "",
    imageUrl: clampString(data.imageUrl, 1000),
    comboComponents: parsePromoComboComponents(data.comboComponents),
    targetWineIds: Array.isArray(data.targetWineIds)
      ? data.targetWineIds
          .map((x) => clampString(x, 128))
          .filter(Boolean)
          .slice(0, 150)
      : [],
    targetWineries: Array.isArray(data.targetWineries)
      ? data.targetWineries
          .map((x) => clampString(x, 150))
          .filter(Boolean)
          .slice(0, 80)
      : [],
    targetCategories: Array.isArray(data.targetCategories)
      ? data.targetCategories
          .map((x) => clampString(x, 80))
          .filter(Boolean)
          .slice(0, 80)
      : [],
    tiers: parsePromotionTiersFromDoc(data.tiers),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserPromotions(
  uid: string,
  onData: (promotions: PromotionRule[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "promotions";
  const q = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeResilientQuery(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        docToPromotionRule(d.id, d.data() as Record<string, unknown>)
      );
      items.sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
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

export async function savePromotionInFirestore(
  uid: string,
  promo: Omit<PromotionRule, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  }
): Promise<PromotionRule> {
  const normalized = buildNormalizedPromotionRecord(promo);
  const safeId = normalized.id;
  const path = `promotions/${safeId}`;
  const ref = doc(db, "promotions", safeId);

  const compressedImg = normalized.imageDataUrl
    ? await compressDataUrlForFirestore(normalized.imageDataUrl, 140_000)
    : "";

  const mutable = {
    name: normalized.name,
    description: normalized.description,
    type: normalized.type,
    active: normalized.active,
    applyInPos: normalized.applyInPos,
    applyInCatalog: normalized.applyInCatalog,
    startsAt: normalized.startsAt,
    endsAt: normalized.endsAt,
    comboBarcode: normalized.comboBarcode,
    comboPrice: normalized.comboPrice,
    imageDataUrl: compressedImg,
    imageUrl: normalized.imageUrl,
    comboComponents: normalized.comboComponents,
    targetWineIds: normalized.targetWineIds,
    targetWineries: normalized.targetWineries,
    targetCategories: normalized.targetCategories,
    tiers: normalized.tiers,
    updatedAt: serverTimestamp(),
  };

  try {
    await withServerRecheck(async (preferServer) => {
      const snap = await readDocWithMode(ref, preferServer);
      if (snap.exists()) {
        const existingData = snap.data() as Record<string, unknown>;
        const needsLegacyCreatedAt = !(existingData.createdAt instanceof Timestamp);
        await updateDoc(ref, {
          ...mutable,
          ...(needsLegacyCreatedAt ? { createdAt: serverTimestamp() } : {}),
        });
      } else {
        const batch = writeBatch(db);
        batch.set(ref, {
          id: safeId,
          ownerId: uid,
          ...mutable,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      }
    });
    const nowIso = new Date().toISOString();
    return {
      ...normalized,
      ownerId: uid,
      imageDataUrl: compressedImg,
      createdAt: promo.createdAt || normalized.createdAt || nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePromotionInFirestore(promoId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(promoId, "prm");
  const path = `promotions/${safeId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "promotions", safeId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function docToPublicCatalogPromotion(
  catalogId: string,
  docId: string,
  data: Record<string, unknown>
): PublicCatalogPromotion {
  return {
    id: String(data.id || docId),
    catalogId: String(data.catalogId || catalogId),
    ownerId: clampString(data.ownerId, 128),
    name: clampString(data.name, 150) || "Promoción",
    description: clampString(data.description, 400),
    type: sanitizePromoType(data.type) ?? "combo",
    active: Boolean(data.active),
    published: Boolean(data.published),
    startsAt: clampString(data.startsAt, 32),
    endsAt: clampString(data.endsAt, 32),
    comboPrice: clampAmount(data.comboPrice),
    imageDataUrl: typeof data.imageDataUrl === "string" ? data.imageDataUrl : "",
    imageUrl: clampString(data.imageUrl, 1000),
    comboComponents: parsePromoComboComponents(data.comboComponents),
    targetWineIds: Array.isArray(data.targetWineIds)
      ? data.targetWineIds
          .map((x) => clampString(x, 128))
          .filter(Boolean)
          .slice(0, 150)
      : [],
    targetWineries: Array.isArray(data.targetWineries)
      ? data.targetWineries
          .map((x) => clampString(x, 150))
          .filter(Boolean)
          .slice(0, 80)
      : [],
    targetCategories: Array.isArray(data.targetCategories)
      ? data.targetCategories
          .map((x) => clampString(x, 80))
          .filter(Boolean)
          .slice(0, 80)
      : [],
    tiers: parsePromotionTiersFromDoc(data.tiers),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export function subscribePublicCatalogPromotions(
  catalogId: string,
  onData: (promotions: PublicCatalogPromotion[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const safeId = sanitizeFirestoreId(catalogId, DEFAULT_PUBLIC_CATALOG_ID);
  const path = `publicCatalogs/${safeId}/promotions`;
  const q = query(collection(db, path), where("published", "==", true));
  return subscribeResilientQuery(
    q,
    (snapshot) => {
      const promos = snapshot.docs.map((d) =>
        docToPublicCatalogPromotion(safeId, d.id, d.data() as Record<string, unknown>)
      );
      promos.sort((a, b) => a.name.localeCompare(b.name, "es"));
      onData(promos);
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

export async function publishPromotionsToPublicCatalog(
  uid: string,
  promotions: PromotionRule[],
  targetCatalogId?: string
): Promise<{ synced: number }> {
  try {
    let targetCatalogs: Array<{ catalogId: string; applyPromotions: boolean }> = [];
    if (targetCatalogId) {
      const resolved = await resolveOwnerCatalogId(uid, targetCatalogId);
      if (resolved.headerExists) {
        targetCatalogs = [
          {
            catalogId: resolved.catalogId,
            applyPromotions: resolved.existingSettings?.applyPromotions !== false,
          },
        ];
      }
    } else {
      const ownedSnap = await getDocs(
        query(collection(db, "publicCatalogs"), where("ownerId", "==", uid), limit(5))
      );
      targetCatalogs = ownedSnap.docs.map((d) => ({
        catalogId: d.id,
        applyPromotions: d.data()?.applyPromotions !== false,
      }));
    }

    if (targetCatalogs.length === 0) {
      return { synced: 0 };
    }

    const eligible = promotions.filter((p) => p.active && p.applyInCatalog);
    const preparedBase = await Promise.all(
      eligible.map(async (rawPromo) => {
        const norm = buildNormalizedPromotionRecord(rawPromo);
        const imageDataUrl = norm.imageDataUrl
          ? await compressDataUrlForFirestore(norm.imageDataUrl, 90_000)
          : "";
        return {
          id: norm.id,
          ownerId: uid,
          name: norm.name,
          description: norm.description,
          type: norm.type,
          active: true as const,
          published: true as const,
          startsAt: norm.startsAt,
          endsAt: norm.endsAt,
          comboPrice: norm.comboPrice,
          imageDataUrl,
          imageUrl: imageDataUrl ? "" : norm.imageUrl,
          comboComponents: norm.comboComponents,
          targetWineIds: norm.targetWineIds,
          targetWineries: norm.targetWineries,
          targetCategories: norm.targetCategories,
          tiers: norm.tiers,
        };
      })
    );

    let maxSynced = 0;
    for (const target of targetCatalogs) {
      const catalogId = target.catalogId;
      const prepared = target.applyPromotions
        ? preparedBase.map((p) => ({ ...p, catalogId }))
        : [];
      maxSynced = Math.max(maxSynced, prepared.length);

      const existingSnap = await getDocs(
        query(
          collection(db, "publicCatalogs", catalogId, "promotions"),
          where("ownerId", "==", uid)
        )
      );
      const existingIds = new Set(existingSnap.docs.map((d) => d.id));
      const nextIds = new Set(prepared.map((p) => p.id));
      const toDelete = Array.from(existingIds).filter((id) => !nextIds.has(id));

      type PromoOp =
        | { kind: "delete"; promoId: string }
        | { kind: "upsert"; promo: (typeof prepared)[number]; isUpdate: boolean };

      const ops: PromoOp[] = [
        ...toDelete.map((promoId) => ({ kind: "delete" as const, promoId })),
        ...prepared.map((promo) => ({
          kind: "upsert" as const,
          promo,
          isUpdate: existingIds.has(promo.id),
        })),
      ];

      for (let i = 0; i < ops.length; i += 60) {
        const chunk = ops.slice(i, i + 60);
        const batch = writeBatch(db);
        for (const op of chunk) {
          const ref = doc(
            db,
            "publicCatalogs",
            catalogId,
            "promotions",
            op.kind === "delete" ? op.promoId : op.promo.id
          );
          if (op.kind === "delete") {
            batch.delete(ref);
          } else if (op.isUpdate) {
            batch.update(ref, {
              ...op.promo,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(ref, {
              ...op.promo,
              updatedAt: serverTimestamp(),
            });
          }
        }
        await batch.commit();
      }
    }

    return { synced: maxSynced };
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      return { synced: 0 };
    }
    handleFirestoreError(error, OperationType.WRITE, "publicCatalogs/promotions");
  }
}

// ============================================================
// Presupuestos (Commercial Quotes / Estimates)
// ============================================================

const VALID_QUOTE_STATUSES: QuoteStatus[] = [
  "draft",
  "pending",
  "confirmed",
  "invoiced",
  "expired",
  "cancelled",
];

function sanitizeIsoDateOnly(raw: unknown, fallback: string): string {
  const val = clampString(raw, 10);
  return /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(val) ? val : fallback;
}

function sanitizeQuoteItemForFirestore(item: QuoteItem): QuoteItem {
  const safeQty = Math.min(10_000, Math.max(1, Math.round(Number(item.qty) || 1)));
  const safeUnitPrice = clampAmount(item.unitPrice);
  const safeDiscountType: PosItemDiscountType | undefined =
    item.discountType === "percent" || item.discountType === "amount"
      ? item.discountType
      : undefined;
  const safeDiscountValue =
    safeDiscountType && item.discountValue !== undefined
      ? clampAmount(item.discountValue)
      : undefined;
  const computed = computePosItemLineTotals(
    safeQty,
    safeUnitPrice,
    safeDiscountType,
    safeDiscountValue
  );
  const safePromoType = sanitizePromoType(item.promoType);
  const safeComboComponents = parsePromoComboComponents(item.comboComponents);

  return {
    wineId: clampString(item.wineId, 128),
    variantId: clampString(item.variantId, 128),
    nombre: clampString(item.nombre, 200) || "Producto",
    variantLabel: clampString(item.variantLabel, 120),
    codigoBarra: clampString(item.codigoBarra, 64),
    qty: safeQty,
    unitPrice: safeUnitPrice,
    ...(safeDiscountType
      ? {
          discountType: safeDiscountType,
          discountValue: safeDiscountValue ?? 0,
          discountAmount: computed.discountAmount,
        }
      : {}),
    lineTotal: computed.netTotal,
    ...(item.isCustomItem ? { isCustomItem: true } : {}),
    ...(item.promoId ? { promoId: clampString(item.promoId, 128) } : {}),
    ...(item.promoName ? { promoName: clampString(item.promoName, 150) } : {}),
    ...(safePromoType ? { promoType: safePromoType } : {}),
    ...(safeComboComponents.length > 0
      ? { comboComponents: safeComboComponents }
      : {}),
  };
}

export function buildNormalizedQuoteRecord(
  uid: string,
  quote: Omit<QuoteRecord, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  }
): QuoteRecord {
  const nowIso = new Date().toISOString();
  const today = getTodayQuoteIsoDate();
  const safeId = sanitizeFirestoreId(quote.id || `quo_${Date.now()}`, "quo");
  const safeOwnerId = sanitizeFirestoreId(quote.ownerId || uid, "user");
  const safeStatus: QuoteStatus = VALID_QUOTE_STATUSES.includes(quote.status)
    ? quote.status
    : "pending";
  const safeCustomerType: QuoteCustomerType =
    quote.customerType === "registered_customer"
      ? "registered_customer"
      : "final_consumer";
  const issueDate = sanitizeIsoDateOnly(quote.issueDate, today);
  const validUntil = sanitizeIsoDateOnly(
    quote.validUntil,
    addDaysToIsoDate(issueDate, 15)
  );
  const safeItems = Array.isArray(quote.items)
    ? quote.items.slice(0, 100).map(sanitizeQuoteItemForFirestore)
    : [];
  const subtotal =
    Math.round(
      safeItems.reduce((sum, item) => sum + (Number(item.lineTotal) || 0), 0) * 100
    ) / 100;
  const adjustmentAmount = Math.max(
    -1_000_000_000,
    Math.min(
      1_000_000_000,
      Math.round((Number(quote.adjustmentAmount) || 0) * 100) / 100
    )
  );
  const total = Math.max(
    0,
    Math.min(
      1_000_000_000,
      Math.round((subtotal + adjustmentAmount) * 100) / 100
    )
  );

  return {
    id: safeId,
    ownerId: safeOwnerId,
    quoteNumber: Math.min(99_999_999, Math.max(1, Math.round(Number(quote.quoteNumber) || 1))),
    status: safeStatus,
    customerType: safeCustomerType,
    customerId: clampString(quote.customerId, 128),
    customerName:
      clampString(quote.customerName, 150) ||
      (safeCustomerType === "final_consumer" ? "Consumidor Final" : "Cliente"),
    customerTaxId: clampString(quote.customerTaxId, 40),
    customerPhone: clampString(quote.customerPhone, 60),
    customerEmail: clampString(quote.customerEmail, 200),
    customerAddress: clampString(quote.customerAddress, 220),
    priceTier: quote.priceTier === "wholesale" ? "wholesale" : "retail",
    issueDate,
    validUntil,
    items: safeItems,
    subtotal,
    adjustmentAmount,
    adjustmentLabel: clampString(quote.adjustmentLabel, 80),
    total,
    notes: clampString(quote.notes, 500),
    customerNotes: clampString(quote.customerNotes, 500),
    confirmedAt: clampString(quote.confirmedAt, 40),
    invoicedAt: clampString(quote.invoicedAt, 40),
    posSaleId: clampString(quote.posSaleId, 128),
    posTicketNumber:
      quote.posTicketNumber && Number(quote.posTicketNumber) > 0
        ? Math.min(99_999_999, Math.round(Number(quote.posTicketNumber)))
        : 0,
    createdByName: clampString(quote.createdByName, 120),
    createdAt: quote.createdAt || nowIso,
    updatedAt: nowIso,
  };
}

function docToQuoteRecord(docId: string, data: Record<string, unknown>): QuoteRecord {
  const createdAt = timestampToIso(data.createdAt);
  const today = getTodayQuoteIsoDate();
  const rawItems = Array.isArray(data.items)
    ? (data.items as QuoteItem[]).slice(0, 100).map(sanitizeQuoteItemForFirestore)
    : [];
  const rawStatus = String(data.status || "pending") as QuoteStatus;
  return {
    id: String(data.id || docId),
    ownerId: clampString(data.ownerId, 128),
    quoteNumber: Math.max(1, Math.round(Number(data.quoteNumber) || 1)),
    status: VALID_QUOTE_STATUSES.includes(rawStatus) ? rawStatus : "pending",
    customerType:
      data.customerType === "registered_customer"
        ? "registered_customer"
        : "final_consumer",
    customerId: clampString(data.customerId, 128),
    customerName: clampString(data.customerName, 150) || "Consumidor Final",
    customerTaxId: clampString(data.customerTaxId, 40),
    customerPhone: clampString(data.customerPhone, 60),
    customerEmail: clampString(data.customerEmail, 200),
    customerAddress: clampString(data.customerAddress, 220),
    priceTier: data.priceTier === "wholesale" ? "wholesale" : "retail",
    issueDate: sanitizeIsoDateOnly(data.issueDate, today),
    validUntil: sanitizeIsoDateOnly(data.validUntil, addDaysToIsoDate(today, 15)),
    items: rawItems,
    subtotal: clampAmount(data.subtotal),
    adjustmentAmount: Math.round((Number(data.adjustmentAmount) || 0) * 100) / 100,
    adjustmentLabel: clampString(data.adjustmentLabel, 80),
    total: clampAmount(data.total),
    notes: clampString(data.notes, 500),
    customerNotes: clampString(data.customerNotes, 500),
    confirmedAt: clampString(data.confirmedAt, 40),
    invoicedAt: clampString(data.invoicedAt, 40),
    posSaleId: clampString(data.posSaleId, 128),
    posTicketNumber: Math.max(0, Math.round(Number(data.posTicketNumber) || 0)),
    createdByName: clampString(data.createdByName, 120),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserQuotes(
  uid: string,
  onData: (quotes: QuoteRecord[]) => void,
  onError?: (err: Error) => void,
  maxItems = 200
): Unsubscribe {
  const path = "quotes";
  const safeLimit = Math.max(20, Math.min(1000, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, path),
    where("ownerId", "==", uid),
    orderBy("quoteNumber", "desc"),
    orderBy("createdAt", "desc"),
    limit(safeLimit)
  );
  const fallbackQ = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        docToQuoteRecord(d.id, d.data() as Record<string, unknown>)
      );
      items.sort((a, b) => {
        if (b.quoteNumber !== a.quoteNumber) return b.quoteNumber - a.quoteNumber;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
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

export async function saveQuoteInFirestore(
  uid: string,
  quote: Omit<QuoteRecord, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  }
): Promise<QuoteRecord> {
  const normalized = buildNormalizedQuoteRecord(uid, quote);
  if (normalized.items.length === 0) {
    throw new Error("El presupuesto debe incluir al menos un artículo.");
  }
  const safeId = normalized.id;
  const path = `quotes/${safeId}`;
  const ref = doc(db, "quotes", safeId);

  const mutable = {
    status: normalized.status,
    customerType: normalized.customerType,
    customerId: normalized.customerId ?? "",
    customerName: normalized.customerName,
    customerTaxId: normalized.customerTaxId ?? "",
    customerPhone: normalized.customerPhone ?? "",
    customerEmail: normalized.customerEmail ?? "",
    customerAddress: normalized.customerAddress ?? "",
    priceTier: normalized.priceTier,
    issueDate: normalized.issueDate,
    validUntil: normalized.validUntil,
    items: normalized.items,
    subtotal: normalized.subtotal,
    adjustmentAmount: normalized.adjustmentAmount,
    adjustmentLabel: normalized.adjustmentLabel,
    total: normalized.total,
    notes: normalized.notes,
    customerNotes: normalized.customerNotes,
    confirmedAt: normalized.confirmedAt ?? "",
    invoicedAt: normalized.invoicedAt ?? "",
    posSaleId: normalized.posSaleId ?? "",
    posTicketNumber: normalized.posTicketNumber ?? 0,
    createdByName: normalized.createdByName ?? "",
    updatedAt: serverTimestamp(),
  };

  try {
    const persistedQuote = await withServerRecheck<QuoteRecord | null>(
      async (preferServer) => {
        const snap = await readDocWithMode(ref, preferServer);
        if (snap.exists()) {
          const existingData = snap.data() as Record<string, unknown>;
          if (
            existingData.status === "invoiced" ||
            existingData.status === "cancelled"
          ) {
            return docToQuoteRecord(snap.id, existingData);
          }
          const needsLegacyCreatedAt = !(existingData.createdAt instanceof Timestamp);
          await updateDoc(ref, {
            ...mutable,
            ...(needsLegacyCreatedAt ? { createdAt: serverTimestamp() } : {}),
          });
        } else {
          const createStatus: QuoteStatus =
            normalized.status === "draft" ||
            normalized.status === "pending" ||
            normalized.status === "confirmed"
              ? normalized.status
              : "pending";
          const batch = writeBatch(db);
          batch.set(ref, {
            id: safeId,
            ownerId: uid,
            quoteNumber: normalized.quoteNumber,
            ...mutable,
            status: createStatus,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        }
        return null;
      }
    );
    return persistedQuote ?? normalized;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function markQuoteInvoicedInFirestore(
  quoteId: string,
  posSaleId: string,
  posTicketNumber: number
): Promise<void> {
  const safeQuoteId = sanitizeFirestoreId(quoteId, "quo");
  const safeSaleId = clampString(posSaleId, 128);
  const safeTicketNum = Math.min(
    99_999_999,
    Math.max(0, Math.round(Number(posTicketNumber) || 0))
  );
  const path = `quotes/${safeQuoteId}`;
  const ref = doc(db, "quotes", safeQuoteId);
  try {
    await updateDoc(ref, {
      status: "invoiced",
      invoicedAt: new Date().toISOString().slice(0, 40),
      posSaleId: safeSaleId,
      posTicketNumber: safeTicketNum,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (!isFirestoreOfflineError(error) && !isFirestoreQuotaError(error)) {
      try {
        const snap = await readWineDocPreferServer(ref);
        if (
          !snap.exists() ||
          snap.data()?.status === "invoiced" ||
          snap.data()?.status === "cancelled"
        ) {
          return;
        }
      } catch {
        // Fall through to structured error handler
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteQuoteInFirestore(quoteId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(quoteId, "quo");
  const path = `quotes/${safeId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "quotes", safeId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================
// Shared Cash Register Shifts & Arqueos (Caja Compartida)
// ============================================================

export function sanitizeCashMovementForFirestore(raw: unknown): CashMovement | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const amount = clampAmount(row.amount);
  if (amount <= 0) return null;
  const type = row.type === "cash_in" ? "cash_in" : "cash_out";
  return {
    id: sanitizeFirestoreId(String(row.id || `mov_${Date.now()}`), "mov"),
    type,
    amount,
    reason:
      clampString(row.reason, 200) ||
      (type === "cash_in" ? "Ingreso de efectivo" : "Retiro de efectivo"),
    operatorName: clampString(row.operatorName, 120) || "Cajero",
    createdAt: clampString(row.createdAt, 64) || new Date().toISOString(),
  };
}

export function sanitizeCashShiftSummaryForFirestore(raw: unknown): CashShiftPaymentSummary {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    cash: clampAmount(row.cash),
    transfer: clampAmount(row.transfer),
    qr: clampAmount(row.qr),
    debit: clampAmount(row.debit),
    credit: clampAmount(row.credit),
    account: clampAmount(row.account),
    other: clampAmount(row.other),
    totalSales: clampAmount(row.totalSales),
    salesCount: Math.min(100_000, Math.max(0, Math.round(Number(row.salesCount) || 0))),
    cashSalesCount: Math.min(100_000, Math.max(0, Math.round(Number(row.cashSalesCount) || 0))),
  };
}

export function sanitizeDenominationBreakdownForFirestore(
  raw: unknown
): CashDenominationBreakdown | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const row = raw as Record<string, unknown>;
  const keys = [
    "b20000",
    "b10000",
    "b2000",
    "b1000",
    "b500",
    "b200",
    "b100",
    "b50",
    "coins",
  ] as const;
  const out: CashDenominationBreakdown = {};
  let hasAny = false;
  for (const k of keys) {
    if (row[k] !== undefined && row[k] !== null && row[k] !== "") {
      const n = Number(row[k]);
      if (Number.isFinite(n) && n >= 0) {
        out[k] = k === "coins"
          ? Math.min(100_000_000, Math.round(n * 100) / 100)
          : Math.min(1_000_000, Math.round(n));
        hasAny = true;
      }
    }
  }
  return hasAny ? out : undefined;
}

export function docToCashShift(docId: string, data: Record<string, unknown>): CashShift {
  const createdAt = timestampToIso(data.createdAt);
  const movementsRaw = Array.isArray(data.movements) ? data.movements : [];
  const movements = movementsRaw
    .slice(0, 200)
    .map(sanitizeCashMovementForFirestore)
    .filter((m): m is CashMovement => Boolean(m));
  const denominationBreakdown = sanitizeDenominationBreakdownForFirestore(
    data.denominationBreakdown
  );
  const openingNotes = clampString(data.openingNotes, 500);
  const closingNotes = clampString(data.closingNotes, 500);
  const openedByUid = clampString(data.openedByUid, 128);
  const closedByUid = clampString(data.closedByUid, 128);
  const closedByName = clampString(data.closedByName, 120);
  const closedAt =
    typeof data.closedAt === "string" && data.closedAt.trim()
      ? data.closedAt.trim().slice(0, 64)
      : null;

  return {
    id: String(data.id || docId),
    tenantUid: clampString(data.ownerId, 128),
    shiftName: clampString(data.shiftName, 120) || "Turno General",
    operatorName: clampString(data.operatorName, 120) || "Cajero",
    openedAt: clampString(data.openedAt, 64) || createdAt,
    closedAt,
    status: data.status === "closed" ? "closed" : "open",
    openingCash: clampAmount(data.openingCash),
    movements,
    summary: sanitizeCashShiftSummaryForFirestore(data.summary),
    expectedCash:
      typeof data.expectedCash === "number" && Number.isFinite(data.expectedCash)
        ? Math.max(-1_000_000_000, Math.min(1_000_000_000, Math.round(data.expectedCash * 100) / 100))
        : 0,
    countedCash:
      data.countedCash === null || data.countedCash === undefined
        ? null
        : clampAmount(data.countedCash),
    difference:
      data.difference === null || data.difference === undefined
        ? null
        : typeof data.difference === "number" && Number.isFinite(data.difference)
          ? Math.max(-1_000_000_000, Math.min(1_000_000_000, Math.round(data.difference * 100) / 100))
          : null,
    ...(denominationBreakdown ? { denominationBreakdown } : {}),
    ...(openingNotes ? { openingNotes } : {}),
    ...(closingNotes ? { closingNotes } : {}),
    ...(openedByUid ? { openedByUid } : {}),
    ...(closedByUid ? { closedByUid } : {}),
    ...(closedByName ? { closedByName } : {}),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserCashShifts(
  uid: string,
  onData: (shifts: CashShift[]) => void,
  onError?: (err: Error) => void,
  maxItems = 100
): Unsubscribe {
  const path = "cashShifts";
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

export async function saveCashShiftInFirestore(
  uid: string,
  shift: CashShift
): Promise<CashShift> {
  const safeId = sanitizeFirestoreId(shift.id || `shift_${Date.now()}`, "shift");
  const safeUid = sanitizeFirestoreId(uid || shift.tenantUid, "user");
  const path = `cashShifts/${safeId}`;
  const ref = doc(db, "cashShifts", safeId);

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
          // Closed arqueos are terminal audit records; treat duplicate retry as already synced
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
          shiftName: clampString(shift.shiftName, 120) || "Turno General",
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

export async function deleteCashShiftInFirestore(shiftId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(shiftId, "shift");
  const path = `cashShifts/${safeId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "cashShifts", safeId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
