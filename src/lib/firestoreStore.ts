import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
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
  type PosItemDiscountType,
  type PosPaymentMethod,
  type PosPaymentSplit,
  type PosSale,
  type PosSaleItem,
  type PosSinglePaymentMethod,
  type PosTicketTemplate,
  type PriceMarkupMode,
  type PublicCatalogItem,
  type PublicCatalogSummary,
  type ShippingZone,
  type WebOrder,
  type WebOrderDeliveryMode,
  type WebOrderItem,
  type WebOrderStatus,
  type WineCategory,
  type WineItem,
  type WinePriceHistoryEntry,
  type WineVariant,
} from "../types/wine";
import {
  CUSTOMER_PAYMENT_METHODS,
  getTodayIsoDate,
  PURCHASE_RECEIPT_TYPES,
  SUPPLIER_PAYMENT_METHODS,
  type Customer,
  type CustomerDebtMovement,
  type CustomerMovementPaymentMethod,
  type PaymentTermType,
  type PurchaseItemLine,
  type PurchasePaymentStatus,
  type PurchaseReceiptType,
  type PurchaseRecord,
  type PurchaseScheduleItem,
  type PurchaseTaxLine,
  type Supplier,
  type SupplierPayment,
  type SupplierPaymentMethod,
} from "../types/erp";
import {
  db,
  handleFirestoreError,
  isFirestoreQuotaError,
  OperationType,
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

function clampString(val: unknown, maxLen: number): string {
  if (typeof val !== "string") return "";
  return val.trim().slice(0, maxLen);
}

function clampNumberOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.min(1_000_000_000, Math.round(num * 100) / 100);
}

function timestampToIso(val: unknown, fallbackIso?: string): string {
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
      precioEtiqueta: clampNumberOrNull(wine.precioEtiqueta),
      cantidad: Math.min(
        100_000,
        Math.max(0, Math.round(wine.cantidad !== undefined ? Number(wine.cantidad) : 1))
      ),
      fuentePrecio: clampString(wine.fuentePrecio, 120),
      productoUrl: clampString(wine.productoUrl, 1000),
      notas: clampString(wine.notas, 1000),
      scannedImageDataUrl: scannedImg,
      storeImageDataUrl: storeImg,
      storeImageUrl: clampString(wine.storeImageUrl, 1000),
      activeImage: activeImg,
      scannedAt: clampString(wine.scannedAt, 64) || new Date().toISOString(),
      enriched: Boolean(wine.enriched),
      outOfStock: Boolean(wine.outOfStock),
      codigoBarra: clampString(wine.codigoBarra ?? "", 64),
      variants: normalizedVariants,
      supplierIds,
      supplierNames,
      priceHistory: normalizePriceHistoryForFirestore(wine.priceHistory),
    },
  };
}

function docToWineItem(data: Record<string, unknown>): WineItem {
  const scannedAt = clampString(data.scannedAt, 64) || timestampToIso(data.createdAt);
  const variants = parseVariantsFromDoc(data.variants);
  const codigoBarra = clampString(data.codigoBarra ?? "", 64);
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
    precioEtiqueta: typeof data.precioEtiqueta === "number" ? data.precioEtiqueta : null,
    cantidad: typeof data.cantidad === "number" ? data.cantidad : 1,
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
    outOfStock: Boolean(data.outOfStock),
    ...(codigoBarra ? { codigoBarra } : {}),
    ...(variants ? { variants } : {}),
    ...(supplierIds && supplierIds.length > 0 ? { supplierIds } : {}),
    ...(supplierNames && supplierNames.length > 0 ? { supplierNames } : {}),
    ...(priceHistory.length > 0 ? { priceHistory } : {}),
  };
}

export function subscribeUserWines(
  uid: string,
  onData: (wines: WineItem[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "wines";
  const q = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeResilientQuery(
    q,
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

export async function createWineInFirestore(uid: string, wine: WineItem): Promise<void> {
  const safeId = sanitizeFirestoreId(wine.id, "wine");
  return enqueueWineWrite(safeId, async () => {
    const { id, fields } = await normalizeWinePayload(uid, { ...wine, id: safeId });
    const path = `wines/${id}`;
    const ref = doc(db, "wines", id);
    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const {
          id: _id,
          ownerId: _ownerId,
          scannedAt: _scannedAt,
          ...mutableFields
        } = fields;
        await updateDoc(ref, {
          ...mutableFields,
          updatedAt: serverTimestamp(),
        });
        return;
      }
      const batch = writeBatch(db);
      batch.set(ref, {
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  });
}

export async function updateWineInFirestore(uid: string, wine: WineItem): Promise<void> {
  const safeId = sanitizeFirestoreId(wine.id, "wine");
  return enqueueWineWrite(safeId, async () => {
    const { id, fields } = await normalizeWinePayload(uid, { ...wine, id: safeId });
    const path = `wines/${id}`;
    const ref = doc(db, "wines", id);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        const batch = writeBatch(db);
        batch.set(ref, {
          ...fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        return;
      }

      const {
        id: _id,
        ownerId: _ownerId,
        scannedAt: _scannedAt,
        ...mutableFields
      } = fields;
      await updateDoc(ref, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  });
}

export interface BatchWinePriceUpdate {
  wineId: string;
  precio: number | null;
  fuentePrecio: string;
  priceHistory?: WinePriceHistoryEntry[];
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

export function subscribeUserWineLists(
  uid: string,
  onLists: (lists: CustomWineList[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "wineLists";
  const listsQuery = query(collection(db, path), where("ownerId", "==", uid));
  const entryUnsubs = new Map<string, Unsubscribe>();
  const listHeaders = new Map<string, Omit<CustomWineList, "wineIds">>();
  const listEntries = new Map<string, string[]>();

  const emit = () => {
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

        if (!entryUnsubs.has(listId)) {
          const entryPath = `wineLists/${listId}/entries`;
          const entryQuery = query(collection(db, entryPath), where("ownerId", "==", uid));
          const unsubEntry = subscribeResilientQuery(
            entryQuery,
            (entrySnap) => {
              listEntries.set(
                listId,
                entrySnap.docs.map((e) => e.id)
              );
              emit();
            },
            (err) => {
              try {
                handleFirestoreError(err, OperationType.LIST, entryPath);
              } catch (wrapped) {
                if (onError && wrapped instanceof Error) onError(wrapped);
              }
            },
            entryPath
          );
          entryUnsubs.set(listId, unsubEntry);
        }
      }

      for (const [oldId, unsub] of entryUnsubs.entries()) {
        if (!currentIds.has(oldId)) {
          unsub();
          entryUnsubs.delete(oldId);
          listHeaders.delete(oldId);
          listEntries.delete(oldId);
        }
      }

      emit();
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
    unsubRoot();
    for (const unsub of entryUnsubs.values()) {
      unsub();
    }
    entryUnsubs.clear();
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
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "backups";
  const q = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeResilientQuery(
    q,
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
          cantidad: Math.max(1, Number(w.cantidad || 1)),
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
export const PUBLIC_STORE_NAME = "Hermelinda – Almacén de vinos";
export const DEFAULT_NTFY_TOPIC = "hermelinda-pedidos";
export const DEFAULT_WHATSAPP_NUMBER = "+5492235246855";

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
  return {
    catalogId: id,
    ownerId: typeof data.ownerId === "string" ? data.ownerId : undefined,
    storeName: String(data.storeName || PUBLIC_STORE_NAME),
    ntfyTopic: String(data.ntfyTopic || DEFAULT_NTFY_TOPIC),
    whatsappNumber: String(data.whatsappNumber || DEFAULT_WHATSAPP_NUMBER),
    shortUrl: typeof data.shortUrl === "string" ? data.shortUrl : "",
    shortUrlAlias: typeof data.shortUrlAlias === "string" ? data.shortUrlAlias : "",
    shippingZones: parseShippingZonesFromDoc(data.shippingZones),
    sourceListId: String(data.sourceListId || "all"),
    sourceListName: String(data.sourceListName || "Inventario completo"),
    itemCount: Number(data.itemCount || 0),
    published: Boolean(data.published),
    publishedAt: timestampToIso(data.publishedAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export function subscribeUserPublicCatalog(
  uid: string,
  onData: (catalog: PublicCatalogSummary | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "publicCatalogs";
  const q = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeResilientQuery(
    q,
    (snapshot) => {
      if (snapshot.empty) {
        onData(null);
        return;
      }
      const docs = snapshot.docs.map((d) =>
        docToPublicCatalogSummary(d.id, d.data() as Record<string, unknown>)
      );
      const preferred =
        docs.find((d) => d.catalogId === DEFAULT_PUBLIC_CATALOG_ID) ?? docs[0];
      onData(preferred);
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

async function resolveOwnerCatalogId(uid: string): Promise<{
  catalogId: string;
  headerExists: boolean;
  existingPublishedAt?: string;
  existingSettings?: {
    storeName: string;
    ntfyTopic: string;
    whatsappNumber: string;
    shortUrl: string;
    shortUrlAlias: string;
    shippingZones: ShippingZone[];
  };
}> {
  const extractSettings = (d: Record<string, unknown>) => ({
    storeName: clampString(d.storeName, 120) || PUBLIC_STORE_NAME,
    ntfyTopic: sanitizeNtfyTopicInput(String(d.ntfyTopic || "")) || DEFAULT_NTFY_TOPIC,
    whatsappNumber:
      sanitizeWhatsAppInput(String(d.whatsappNumber || "")) || DEFAULT_WHATSAPP_NUMBER,
    shortUrl: typeof d.shortUrl === "string" ? d.shortUrl.trim().slice(0, 256) : "",
    shortUrlAlias:
      typeof d.shortUrlAlias === "string" ? d.shortUrlAlias.trim().slice(0, 40) : "",
    shippingZones: parseShippingZonesFromDoc(d.shippingZones),
  });

  const defaultSnap = await getDoc(doc(db, "publicCatalogs", DEFAULT_PUBLIC_CATALOG_ID));
  if (!defaultSnap.exists() || defaultSnap.data()?.ownerId === uid) {
    const d = (defaultSnap.data() as Record<string, unknown> | undefined) ?? {};
    if (defaultSnap.exists()) {
      return {
        catalogId: DEFAULT_PUBLIC_CATALOG_ID,
        headerExists: true,
        existingPublishedAt: timestampToIso(d.publishedAt),
        existingSettings: extractSettings(d),
      };
    }
  }

  const userListSnap = await getDocs(
    query(collection(db, "publicCatalogs"), where("ownerId", "==", uid))
  );
  if (!userListSnap.empty) {
    const existingHermelinda = userListSnap.docs.find(
      (d) => d.id === DEFAULT_PUBLIC_CATALOG_ID
    );
    const chosen = existingHermelinda ?? userListSnap.docs[0];
    const d = chosen.data() as Record<string, unknown>;
    return {
      catalogId: chosen.id,
      headerExists: true,
      existingPublishedAt: timestampToIso(d.publishedAt),
      existingSettings: extractSettings(d),
    };
  }

  if (!defaultSnap.exists()) {
    return {
      catalogId: DEFAULT_PUBLIC_CATALOG_ID,
      headerExists: false,
      existingPublishedAt: undefined,
      existingSettings: undefined,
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
    existingSettings: fallbackSnap.exists() ? extractSettings(fd) : undefined,
  };
}

export async function savePublicStorefrontSettings(
  uid: string,
  input: {
    storeName: string;
    ntfyTopic: string;
    whatsappNumber: string;
    shortUrl?: string;
    shortUrlAlias?: string;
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

  try {
    const { catalogId, headerExists, existingPublishedAt, existingSettings } =
      await resolveOwnerCatalogId(uid);
    const headerRef = doc(db, "publicCatalogs", catalogId);

    const nextShortUrl =
      cleanShortUrl !== undefined ? cleanShortUrl : existingSettings?.shortUrl || "";
    const nextShortUrlAlias =
      cleanShortUrlAlias !== undefined
        ? cleanShortUrlAlias
        : existingSettings?.shortUrlAlias || "";

    if (headerExists) {
      const updatePayload: Record<string, unknown> = {
        storeName,
        ntfyTopic,
        whatsappNumber,
        updatedAt: serverTimestamp(),
      };
      if (cleanShortUrl !== undefined) {
        updatePayload.shortUrl = cleanShortUrl;
      }
      if (cleanShortUrlAlias !== undefined) {
        updatePayload.shortUrlAlias = cleanShortUrlAlias;
      }
      await updateDoc(headerRef, updatePayload);
      const updatedSnap = await getDoc(headerRef);
      if (updatedSnap.exists()) {
        return docToPublicCatalogSummary(
          catalogId,
          updatedSnap.data() as Record<string, unknown>
        );
      }
    } else {
      const batch = writeBatch(db);
      batch.set(headerRef, {
        id: catalogId,
        ownerId: uid,
        storeName,
        ntfyTopic,
        whatsappNumber,
        shortUrl: nextShortUrl,
        shortUrlAlias: nextShortUrlAlias,
        shippingZones: [],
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
      storeName,
      ntfyTopic,
      whatsappNumber,
      shortUrl: nextShortUrl,
      shortUrlAlias: nextShortUrlAlias,
      shippingZones: [],
      sourceListId: "all",
      sourceListName: headerExists ? "Listado publicado" : "Sin publicar",
      itemCount: 0,
      published: false,
      publishedAt: existingPublishedAt || nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes("nombre de la empresa") ||
        error.message.includes("código de ntfy") ||
        error.message.includes("número de WhatsApp") ||
        error.message.includes("enlace corto"))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, "publicCatalogs");
  }
}

export async function savePublicCatalogShippingZones(
  uid: string,
  zones: ShippingZone[]
): Promise<PublicCatalogSummary> {
  const cleanZones = parseShippingZonesFromDoc(zones);
  try {
    const { catalogId, headerExists, existingPublishedAt, existingSettings } =
      await resolveOwnerCatalogId(uid);
    const headerRef = doc(db, "publicCatalogs", catalogId);

    if (headerExists) {
      await updateDoc(headerRef, {
        shippingZones: cleanZones,
        updatedAt: serverTimestamp(),
      });
      const updatedSnap = await getDoc(headerRef);
      if (updatedSnap.exists()) {
        return docToPublicCatalogSummary(
          catalogId,
          updatedSnap.data() as Record<string, unknown>
        );
      }
    } else {
      const storeName = existingSettings?.storeName || PUBLIC_STORE_NAME;
      const ntfyTopic = existingSettings?.ntfyTopic || DEFAULT_NTFY_TOPIC;
      const whatsappNumber =
        existingSettings?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER;
      const batch = writeBatch(db);
      batch.set(headerRef, {
        id: catalogId,
        ownerId: uid,
        storeName,
        ntfyTopic,
        whatsappNumber,
        shortUrl: existingSettings?.shortUrl || "",
        shortUrlAlias: existingSettings?.shortUrlAlias || "",
        shippingZones: cleanZones,
        sourceListId: "all",
        sourceListName: "Sin publicar",
        itemCount: 0,
        published: false,
        publishedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      const nowIso = new Date().toISOString();
      return {
        catalogId,
        ownerId: uid,
        storeName,
        ntfyTopic,
        whatsappNumber,
        shortUrl: existingSettings?.shortUrl || "",
        shortUrlAlias: existingSettings?.shortUrlAlias || "",
        shippingZones: cleanZones,
        sourceListId: "all",
        sourceListName: "Sin publicar",
        itemCount: 0,
        published: false,
        publishedAt: existingPublishedAt || nowIso,
        updatedAt: nowIso,
      };
    }

    const nowIso = new Date().toISOString();
    return {
      catalogId,
      ownerId: uid,
      storeName: existingSettings?.storeName || PUBLIC_STORE_NAME,
      ntfyTopic: existingSettings?.ntfyTopic || DEFAULT_NTFY_TOPIC,
      whatsappNumber: existingSettings?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER,
      shippingZones: cleanZones,
      sourceListId: "all",
      sourceListName: "Listado publicado",
      itemCount: 0,
      published: false,
      publishedAt: existingPublishedAt || nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, "publicCatalogs");
  }
}

export function subscribePublicCatalogHeader(
  catalogId: string,
  onData: (catalog: PublicCatalogSummary | null) => void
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
    () => {
      // Non-fatal on public storefront if offline/reconnecting
    },
    `publicCatalogs/${safeId}`
  );
}

export async function publishListToPublicCatalog(
  uid: string,
  input: {
    listId: string;
    listName: string;
    wines: WineItem[];
  }
): Promise<PublicCatalogSummary> {
  const pricedWines = input.wines.filter(
    (w) => typeof w.precio === "number" && Number.isFinite(w.precio) && w.precio > 0
  );
  if (pricedWines.length === 0) {
    throw new Error(
      "El listado elegido no tiene productos con precio mayor a $0 para publicar."
    );
  }

  try {
    const { catalogId, headerExists, existingPublishedAt, existingSettings } =
      await resolveOwnerCatalogId(uid);
    const activeStoreName = existingSettings?.storeName || PUBLIC_STORE_NAME;
    const activeNtfyTopic = existingSettings?.ntfyTopic || DEFAULT_NTFY_TOPIC;
    const activeWhatsAppNumber =
      existingSettings?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER;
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
      precio: number;
      imageDataUrl: string;
      imageUrl: string;
      orderIndex: number;
      outOfStock: boolean;
      variants: WineVariant[];
    }> = [];

    for (let i = 0; i < pricedWines.length; i++) {
      const w = pricedWines[i];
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
        Math.max(1, Math.round((w.precio ?? 0) * 100) / 100)
      );
      const normalizedVariants = await normalizeVariantsForFirestore(
        w.variants,
        displayImg || imageDataUrl
      );

      preparedItems.push({
        id: itemId,
        nombre: clampString(w.nombre, 200) || "Vino",
        bodega: clampString(w.bodega, 150),
        varietal: clampString(w.varietal, 120),
        tipo: safeTipo,
        cosecha: clampString(w.cosecha, 32),
        precio: safePrice,
        imageDataUrl,
        imageUrl: imageDataUrl ? "" : remoteUrl,
        orderIndex: i,
        outOfStock: Boolean(w.outOfStock),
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
        Number(prev.precio ?? 0) !== next.precio ||
        String(prev.imageDataUrl || "") !== next.imageDataUrl ||
        String(prev.imageUrl || "") !== next.imageUrl ||
        Number(prev.orderIndex ?? -1) !== next.orderIndex ||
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
        ntfyTopic: activeNtfyTopic,
        whatsappNumber: activeWhatsAppNumber,
        shortUrl: activeShortUrl,
        shortUrlAlias: activeShortUrlAlias,
        shippingZones: existingSettings?.shippingZones ?? [],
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
          precio: op.item.precio,
          imageDataUrl: op.item.imageDataUrl,
          imageUrl: op.item.imageUrl,
          orderIndex: op.item.orderIndex,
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
          precio: op.item.precio,
          imageDataUrl: op.item.imageDataUrl,
          imageUrl: op.item.imageUrl,
          orderIndex: op.item.orderIndex,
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
            precio: op.item.precio,
            imageDataUrl: op.item.imageDataUrl,
            imageUrl: op.item.imageUrl,
            orderIndex: op.item.orderIndex,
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
            precio: op.item.precio,
            imageDataUrl: op.item.imageDataUrl,
            imageUrl: op.item.imageUrl,
            orderIndex: op.item.orderIndex,
            outOfStock: op.item.outOfStock,
            published: true,
            variants: op.item.variants,
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
    }

    const nowIso = new Date().toISOString();
    const publishedSummary: PublicCatalogSummary = {
      catalogId,
      ownerId: uid,
      storeName: activeStoreName,
      ntfyTopic: activeNtfyTopic,
      whatsappNumber: activeWhatsAppNumber,
      shortUrl: activeShortUrl,
      shortUrlAlias: activeShortUrlAlias,
      shippingZones: existingSettings?.shippingZones ?? [],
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
    if (error instanceof Error && error.message.includes("no tiene productos con precio")) {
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

function openPublicCatalogCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB error"));
  });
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
      localCached.items.length > 0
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
      items.push({
        id: String(data.id || d.id),
        catalogId: safeId,
        nombre: String(data.nombre || ""),
        bodega: String(data.bodega || ""),
        varietal: String(data.varietal || ""),
        tipo: sanitizeArticleCategory(data.tipo, "Tinto"),
        cosecha: String(data.cosecha || ""),
        precio,
        imageDataUrl: String(data.imageDataUrl || ""),
        imageUrl: String(data.imageUrl || ""),
        orderIndex: Number(data.orderIndex ?? 0),
        outOfStock: Boolean(data.outOfStock),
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

const VALID_SINGLE_PAY_METHODS: readonly PosSinglePaymentMethod[] = [
  "Efectivo",
  "Transferencia",
  "QR",
  "Posnet Debito",
  "Posnet Credito",
  "Cuenta Corriente",
];

const VALID_PAY_METHODS: readonly PosPaymentMethod[] = [
  ...VALID_SINGLE_PAY_METHODS,
  "Mixto",
];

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

  const createdAt = timestampToIso(data.createdAt);
  const customerId = clampString(data.customerId, 128);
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
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserPosSales(
  uid: string,
  onData: (sales: PosSale[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "posSales";
  const q = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeResilientQuery(
    q,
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

export interface PosStockDecrementUpdate {
  wineId: string;
  nextCantidad: number;
  nextOutOfStock: boolean;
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

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, "posSales", safeSaleId), {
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
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const st of stockUpdates) {
      const safeWineId = sanitizeFirestoreId(st.wineId, "wine");
      batch.update(doc(db, "wines", safeWineId), {
        cantidad: Math.min(100_000, Math.max(0, Math.round(st.nextCantidad))),
        outOfStock: Boolean(st.nextOutOfStock),
        updatedAt: serverTimestamp(),
      });
    }

    if (safeCustomerId && cuentaCorrienteAmount > 0) {
      const movId = sanitizeFirestoreId(`cdm_${safeSaleId}`, "cdm");
      const todayIso = getTodayIsoDate();
      const ticketLabel = `#${String(sale.ticketNumber || 1).padStart(5, "0")}`;
      batch.set(doc(db, "customerDebtMovements", movId), {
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

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function voidPosSaleInFirestore(saleId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(saleId, "pos");
  const path = `posSales/${safeId}`;
  try {
    await updateDoc(doc(db, "posSales", safeId), {
      status: "voided",
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updatePosSaleInFirestore(sale: PosSale): Promise<void> {
  const safeSaleId = sanitizeFirestoreId(sale.id, "pos");
  const path = `posSales/${safeSaleId}`;

  const safeItems = sanitizePosSaleItemsForFirestore(sale.items);

  const safePayments = sale.payments.slice(0, 6).map((p) => ({
    method: VALID_SINGLE_PAY_METHODS.includes(p.method) ? p.method : "Efectivo",
    amount: clampNumberOrNull(p.amount) ?? 0,
    reference: clampString(p.reference, 80),
  }));

  const safeTotal = clampNumberOrNull(sale.total) ?? 0;

  try {
    await updateDoc(doc(db, "posSales", safeSaleId), {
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
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePosSaleInFirestore(
  saleId: string,
  stockRestorations: PosStockDecrementUpdate[] = [],
  linkedDebtMovementIds: string[] = []
): Promise<void> {
  const safeSaleId = sanitizeFirestoreId(saleId, "pos");
  const path = `posSales/${safeSaleId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "posSales", safeSaleId));
    for (const st of stockRestorations) {
      const safeWineId = sanitizeFirestoreId(st.wineId, "wine");
      batch.update(doc(db, "wines", safeWineId), {
        cantidad: Math.min(100_000, Math.max(0, Math.round(st.nextCantidad))),
        outOfStock: Boolean(st.nextOutOfStock),
        updatedAt: serverTimestamp(),
      });
    }
    for (const movId of linkedDebtMovementIds) {
      batch.delete(doc(db, "customerDebtMovements", sanitizeFirestoreId(movId, "cdm")));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadPosConfigFromFirestore(
  uid: string,
  fallbackStoreName?: string
): Promise<PosTicketTemplate | null> {
  const safeUid = sanitizeFirestoreId(uid, "user");
  const path = `posConfigs/${safeUid}`;
  try {
    const snap = await getDoc(doc(db, "posConfigs", safeUid));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return sanitizePosTicketTemplate(
      {
        ...(data as Partial<PosTicketTemplate>),
        updatedAt: timestampToIso(data.updatedAt),
      },
      fallbackStoreName
    );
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
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const { ownerId: _ownerId, ...mutable } = payload;
      await updateDoc(ref, mutable);
    } else {
      const batch = writeBatch(db);
      batch.set(ref, payload);
      await batch.commit();
    }
    return { ...clean, updatedAt: new Date().toISOString() };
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
  try {
    await updateDoc(doc(db, "posConfigs", safeUid), {
      nextTicketNumber: cleanNum,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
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
  return CUSTOMER_PAYMENT_METHODS.includes(val as CustomerMovementPaymentMethod)
    ? (val as CustomerMovementPaymentMethod)
    : "Efectivo";
}

function clampAmount(val: unknown): number {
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
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, mutable);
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
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "purchases";
  const q = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeResilientQuery(
    q,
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

export async function savePurchaseWithStockInFirestore(
  uid: string,
  purchase: Omit<PurchaseRecord, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  },
  currentWines: WineItem[],
  previousPurchase?: PurchaseRecord | null
): Promise<PurchaseRecord> {
  const safeId = sanitizeFirestoreId(purchase.id || `pur_${Date.now()}`, "pur");
  const path = `purchases/${safeId}`;
  const ref = doc(db, "purchases", safeId);

  const safeSchedule = purchase.paymentSchedule.slice(0, 24).map((s, idx) => ({
    id: clampString(s.id, 128) || `sch_${idx + 1}`,
    dueDate: clampString(s.dueDate, 32),
    amount: clampAmount(s.amount),
    note: clampString(s.note, 120),
    paid: Boolean(s.paid),
  }));

  const safeItems = purchase.items.slice(0, 150).map((it) => {
    const entryMode: "unit" | "box" = it.entryMode === "box" ? "box" : "unit";
    const priceInputMode: "unit" | "box" = it.priceInputMode === "box" ? "box" : "unit";
    const boxCount = Math.max(1, Math.min(100_000, Math.round(Number(it.boxCount) || 1)));
    const unitsPerBox = entryMode === "box"
      ? Math.max(1, Math.min(10_000, Math.round(Number(it.unitsPerBox) || 1)))
      : 1;
    const totalUnits = Math.max(1, Math.min(1_000_000, Math.round(Number(it.totalUnits) || (boxCount * unitsPerBox))));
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

  const mutable = {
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
    for (const nextItem of safeItems) {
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
    for (const nextItem of safeItems) {
      if (!nextItem.wineId || !wineMap.has(nextItem.wineId)) continue;
      if (nextItem.netUnitCost > 0) {
        latestCostByWine.set(nextItem.wineId, Math.round(nextItem.netUnitCost * 100) / 100);
      }
    }
  }

  try {
    const snap = await getDoc(ref);
    const batch = writeBatch(db);
    if (snap.exists()) {
      batch.update(ref, mutable);
    } else {
      batch.set(ref, {
        id: safeId,
        ownerId: uid,
        ...mutable,
        createdAt: serverTimestamp(),
      });
    }

    const touchedWineIds = new Set<string>([
      ...deltaByWine.keys(),
      ...latestCostByWine.keys(),
    ]);
    for (const wineId of touchedWineIds) {
      const targetWine = wineMap.get(wineId);
      if (!targetWine) continue;
      const delta = deltaByWine.get(wineId) ?? 0;
      const nextCost = latestCostByWine.get(wineId);
      const prevCost =
        targetWine.costo !== undefined && targetWine.costo !== null && Number.isFinite(targetWine.costo)
          ? Math.round(targetWine.costo * 100) / 100
          : null;
      const costChanged = nextCost !== undefined && nextCost !== prevCost;

      if (delta === 0 && !costChanged) continue;

      const wineUpdatePayload: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (delta !== 0) {
        const nextCantidad = Math.min(
          100_000,
          Math.max(0, Math.round(targetWine.cantidad + delta))
        );
        wineUpdatePayload.cantidad = nextCantidad;
        wineUpdatePayload.outOfStock = nextCantidad === 0;
      }
      if (costChanged && nextCost !== undefined) {
        wineUpdatePayload.costo = nextCost;
        let nextRetail = targetWine.precio;
        let nextWholesale = targetWine.precioMayorista ?? null;
        if (
          (nextRetail === null || nextRetail === undefined) &&
          targetWine.markupValue !== null &&
          targetWine.markupValue !== undefined
        ) {
          nextRetail = computePriceFromCostAndMarkup(
            nextCost,
            targetWine.markupMode ?? "percent",
            targetWine.markupValue
          );
          if (nextRetail !== null) {
            wineUpdatePayload.precio = nextRetail;
          }
        }
        if (
          (nextWholesale === null || nextWholesale === undefined) &&
          targetWine.wholesaleMarkupValue !== null &&
          targetWine.wholesaleMarkupValue !== undefined
        ) {
          nextWholesale = computePriceFromCostAndMarkup(
            nextCost,
            targetWine.wholesaleMarkupMode ?? "percent",
            targetWine.wholesaleMarkupValue
          );
          if (nextWholesale !== null) {
            wineUpdatePayload.precioMayorista = nextWholesale;
          }
        }
        const withHistory = appendWinePriceHistoryIfChanged(
          targetWine,
          {
            ...targetWine,
            costo: nextCost,
            precio: nextRetail ?? null,
            precioMayorista: nextWholesale ?? null,
          },
          `Compra a proveedor (${mutable.supplierName})`
        );
        if (withHistory.priceHistory) {
          wineUpdatePayload.priceHistory = normalizePriceHistoryForFirestore(
            withHistory.priceHistory
          );
        }
      }

      batch.update(
        doc(db, "wines", sanitizeFirestoreId(wineId, "wine")),
        wineUpdatePayload
      );
    }

    await batch.commit();
    const nowIso = new Date().toISOString();
    return {
      id: safeId,
      supplierId: mutable.supplierId,
      supplierName: mutable.supplierName,
      purchaseDate: mutable.purchaseDate,
      receiptType: mutable.receiptType,
      receiptNumber: mutable.receiptNumber,
      paymentTerm: mutable.paymentTerm,
      termDays: mutable.termDays,
      dueDate: mutable.dueDate,
      paymentSchedule: safeSchedule,
      items: safeItems,
      taxes: safeTaxes,
      netSubtotal: mutable.netSubtotal,
      taxTotal: mutable.taxTotal,
      total: mutable.total,
      paidAmount: mutable.paidAmount,
      paymentStatus: mutable.paymentStatus,
      stockApplied: mutable.stockApplied,
      notes: mutable.notes,
      createdAt: purchase.createdAt || nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePurchaseWithStockInFirestore(
  purchase: PurchaseRecord,
  currentWines: WineItem[],
  revertStock: boolean
): Promise<void> {
  const safeId = sanitizeFirestoreId(purchase.id, "pur");
  const path = `purchases/${safeId}`;
  const wineMap = new Map(currentWines.map((w) => [w.id, w]));

  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "purchases", safeId));

    if (revertStock && purchase.stockApplied) {
      const decByWine = new Map<string, number>();
      for (const it of purchase.items) {
        if (!it.wineId || !wineMap.has(it.wineId)) continue;
        decByWine.set(it.wineId, (decByWine.get(it.wineId) ?? 0) + it.totalUnits);
      }
      for (const [wineId, qtyToRemove] of decByWine.entries()) {
        const w = wineMap.get(wineId);
        if (!w || qtyToRemove <= 0) continue;
        const nextCantidad = Math.max(0, Math.round(w.cantidad - qtyToRemove));
        batch.update(doc(db, "wines", sanitizeFirestoreId(wineId, "wine")), {
          cantidad: nextCantidad,
          outOfStock: nextCantidad === 0,
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Supplier Payments ----------

function docToSupplierPayment(docId: string, data: Record<string, unknown>): SupplierPayment {
  const createdAt = timestampToIso(data.createdAt);
  return {
    id: String(data.id || docId),
    supplierId: clampString(data.supplierId, 128),
    supplierName: clampString(data.supplierName, 150) || "Proveedor",
    purchaseId: clampString(data.purchaseId, 128),
    purchaseLabel: clampString(data.purchaseLabel, 120),
    paymentDate: clampString(data.paymentDate, 32) || getTodayIsoDate(),
    amount: clampAmount(data.amount),
    method: sanitizeSupplierPaymentMethod(data.method),
    isFullPayment: Boolean(data.isFullPayment),
    reference: clampString(data.reference, 120),
    notes: clampString(data.notes, 500),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserSupplierPayments(
  uid: string,
  onData: (payments: SupplierPayment[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "supplierPayments";
  const q = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeResilientQuery(
    q,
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

  try {
    let validPurchaseId = "";
    let purchaseRef: ReturnType<typeof doc> | null = null;
    let purchaseSnapExists = false;
    let serverPurchaseData: Record<string, unknown> | null = null;

    if (linkedPurchase?.id) {
      const safePurId = sanitizeFirestoreId(linkedPurchase.id, "pur");
      purchaseRef = doc(db, "purchases", safePurId);
      const purchaseSnap = await getDoc(purchaseRef);
      if (purchaseSnap.exists()) {
        purchaseSnapExists = true;
        validPurchaseId = safePurId;
        serverPurchaseData = purchaseSnap.data() as Record<string, unknown>;
      }
    }

    const payload = {
      id: safeId,
      ownerId: uid,
      supplierId: clampString(payment.supplierId, 128) || "sup_unknown",
      supplierName: clampString(payment.supplierName, 150) || "Proveedor",
      purchaseId: validPurchaseId || (linkedPurchase ? "" : clampString(payment.purchaseId, 128)),
      purchaseLabel: clampString(payment.purchaseLabel, 120),
      paymentDate: clampString(payment.paymentDate, 32) || getTodayIsoDate(),
      amount: safeAmount,
      method: sanitizeSupplierPaymentMethod(payment.method),
      isFullPayment: Boolean(payment.isFullPayment),
      reference: clampString(payment.reference, 120),
      notes: clampString(payment.notes, 500),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const batch = writeBatch(db);
    batch.set(doc(db, "supplierPayments", safeId), payload);

    if (purchaseRef && purchaseSnapExists && linkedPurchase) {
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
    const nowIso = new Date().toISOString();
    return {
      id: safeId,
      supplierId: payload.supplierId,
      supplierName: payload.supplierName,
      purchaseId: payload.purchaseId,
      purchaseLabel: payload.purchaseLabel,
      paymentDate: payload.paymentDate,
      amount: safeAmount,
      method: payload.method,
      isFullPayment: payload.isFullPayment,
      reference: payload.reference,
      notes: payload.notes,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteSupplierPaymentInFirestore(
  payment: SupplierPayment,
  linkedPurchase?: PurchaseRecord | null
): Promise<void> {
  const safeId = sanitizeFirestoreId(payment.id, "spay");
  const path = `supplierPayments/${safeId}`;
  try {
    let purchaseRef: ReturnType<typeof doc> | null = null;
    let purchaseSnapExists = false;
    let serverPurchaseData: Record<string, unknown> | null = null;

    if (linkedPurchase?.id) {
      const safePurId = sanitizeFirestoreId(linkedPurchase.id, "pur");
      purchaseRef = doc(db, "purchases", safePurId);
      const snap = await getDoc(purchaseRef);
      if (snap.exists()) {
        purchaseSnapExists = true;
        serverPurchaseData = snap.data() as Record<string, unknown>;
      }
    }

    const batch = writeBatch(db);
    batch.delete(doc(db, "supplierPayments", safeId));

    if (purchaseRef && purchaseSnapExists && linkedPurchase) {
      const currentTotal = clampAmount(serverPurchaseData?.total ?? linkedPurchase.total);
      const currentPaid = clampAmount(serverPurchaseData?.paidAmount ?? linkedPurchase.paidAmount);
      const rawSchedule = Array.isArray(serverPurchaseData?.paymentSchedule)
        ? serverPurchaseData.paymentSchedule
        : linkedPurchase.paymentSchedule;
      const nextPaid = Math.max(
        0,
        Math.round((currentPaid - payment.amount) * 100) / 100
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
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, mutable);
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
    paymentMethod: sanitizeCustomerPaymentMethod(data.paymentMethod),
    reference: clampString(data.reference, 120),
    notes: clampString(data.notes, 500),
    createdAt,
    updatedAt: timestampToIso(data.updatedAt, createdAt),
  };
}

export function subscribeUserCustomerDebtMovements(
  uid: string,
  onData: (movements: CustomerDebtMovement[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "customerDebtMovements";
  const q = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeResilientQuery(
    q,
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

  const payload = {
    id: safeId,
    ownerId: uid,
    customerId: clampString(movement.customerId, 128) || "cli_unknown",
    customerName: clampString(movement.customerName, 150) || "Cliente",
    kind: movement.kind === "payment" ? ("payment" as const) : ("debt" as const),
    saleId: clampString(movement.saleId, 128),
    ticketLabel: clampString(movement.ticketLabel, 120),
    movementDate: clampString(movement.movementDate, 32) || getTodayIsoDate(),
    dueDate: clampString(movement.dueDate, 32),
    amount: safeAmount,
    paymentMethod: sanitizeCustomerPaymentMethod(movement.paymentMethod),
    reference: clampString(movement.reference, 120),
    notes: clampString(movement.notes, 500),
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
      customerId: payload.customerId,
      customerName: payload.customerName,
      kind: payload.kind,
      saleId: payload.saleId,
      ticketLabel: payload.ticketLabel,
      movementDate: payload.movementDate,
      dueDate: payload.dueDate,
      amount: safeAmount,
      paymentMethod: payload.paymentMethod,
      reference: payload.reference,
      notes: payload.notes,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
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

// ============================================================
// Web Catalog Orders (`pedidos_web`)
// ============================================================

const VALID_WEB_ORDER_STATUSES: readonly WebOrderStatus[] = [
  "Pendiente",
  "Confirmado",
  "Completado",
  "Cancelado",
];

function sanitizeWebOrderStatus(val: unknown): WebOrderStatus {
  return VALID_WEB_ORDER_STATUSES.includes(val as WebOrderStatus)
    ? (val as WebOrderStatus)
    : "Pendiente";
}

function docToWebOrder(docId: string, data: Record<string, unknown>): WebOrder {
  const createdAt = timestampToIso(data.createdAt);
  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items: WebOrderItem[] = rawItems.slice(0, 100).map((it) => {
    const row = (it ?? {}) as Record<string, unknown>;
    const qty = Math.max(1, Math.round(Number(row.qty) || 1));
    const unitPrice = clampAmount(row.unitPrice);
    return {
      wineId: clampString(row.wineId, 128),
      variantId: clampString(row.variantId, 128),
      nombre: clampString(row.nombre, 200) || "Producto",
      variantLabel: clampString(row.variantLabel, 120),
      qty,
      unitPrice,
      lineTotal: clampAmount(row.lineTotal) || qty * unitPrice,
    };
  });

  const deliveryMode: WebOrderDeliveryMode =
    data.deliveryMode === "delivery" ? "delivery" : "pickup";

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
    status: sanitizeWebOrderStatus(data.status),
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
    return {
      wineId: sanitizeFirestoreId(it.wineId, "item"),
      variantId: it.variantId ? sanitizeFirestoreId(it.variantId, "var") : "",
      nombre: clampString(it.nombre, 200) || "Producto",
      variantLabel: clampString(it.variantLabel, 120),
      qty,
      unitPrice,
      lineTotal: clampAmount(it.lineTotal) || Math.round(qty * unitPrice),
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

  const payload = {
    id: safeId,
    ownerId: safeOwnerId,
    catalogId: safeCatalogId,
    storeName: clampString(input.storeName, 120) || PUBLIC_STORE_NAME,
    customerName: clampString(input.customerName, 120) || "Cliente",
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
    items: safeItems,
    subtotal,
    total,
    totalUnits,
    status: "Pendiente" as const,
    stockDeducted: false,
    posSaleId: "",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const path = `pedidos_web/${safeId}`;
  try {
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
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeUserWebOrders(
  uid: string,
  onData: (orders: WebOrder[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = "pedidos_web";
  const q = query(collection(db, path), where("ownerId", "==", uid));
  return subscribeResilientQuery(
    q,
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
  wines: WineItem[]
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
    });
  }

  if (insufficient.length > 0) {
    throw new Error(`Stock insuficiente para: ${insufficient.join(" · ")}.`);
  }

  const safeOrderId = sanitizeFirestoreId(order.id, "ped");
  const path = `pedidos_web/${safeOrderId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, "pedidos_web", safeOrderId), {
      status: "Confirmado",
      stockDeducted: true,
      updatedAt: serverTimestamp(),
    });
    for (const st of stockUpdates) {
      batch.update(doc(db, "wines", sanitizeFirestoreId(st.wineId, "wine")), {
        cantidad: st.nextCantidad,
        outOfStock: st.nextOutOfStock,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return stockUpdates;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cancelWebOrderWithStockInFirestore(
  order: WebOrder,
  wines: WineItem[]
): Promise<PosStockDecrementUpdate[]> {
  if (order.status === "Completado" || order.status === "Cancelado") {
    throw new Error("No se puede cancelar un pedido ya completado o cancelado.");
  }

  const stockRestorations: PosStockDecrementUpdate[] = [];
  if (order.stockDeducted) {
    const restoreByWine = new Map<string, { wine: WineItem; qty: number }>();
    for (const item of order.items) {
      const wine = findMatchingWineForOrderItem(wines, item.wineId);
      if (!wine) continue;
      const prev = restoreByWine.get(wine.id);
      restoreByWine.set(wine.id, {
        wine,
        qty: (prev?.qty ?? 0) + item.qty,
      });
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
      });
    }
  }

  const safeOrderId = sanitizeFirestoreId(order.id, "ped");
  const path = `pedidos_web/${safeOrderId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, "pedidos_web", safeOrderId), {
      status: "Cancelado",
      stockDeducted: false,
      updatedAt: serverTimestamp(),
    });
    for (const st of stockRestorations) {
      batch.update(doc(db, "wines", sanitizeFirestoreId(st.wineId, "wine")), {
        cantidad: st.nextCantidad,
        outOfStock: st.nextOutOfStock,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return stockRestorations;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function completeWebOrderInFirestore(
  orderId: string,
  posSaleId: string,
  stockDeducted: boolean
): Promise<void> {
  const safeOrderId = sanitizeFirestoreId(orderId, "ped");
  const path = `pedidos_web/${safeOrderId}`;
  try {
    await updateDoc(doc(db, "pedidos_web", safeOrderId), {
      status: "Completado",
      posSaleId: clampString(posSaleId, 128),
      stockDeducted: Boolean(stockDeducted),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
