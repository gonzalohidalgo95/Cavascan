import {
  idbDeleteSyncQueueOp,
  idbGetSyncQueueOps,
  idbGetTenantSnapshot,
  idbPutSyncQueueOp,
  idbSaveTenantSnapshot,
} from "../db/localDb";
import {
  extractFirestoreErrorMessage,
  isFirestoreOfflineError,
  isFirestoreQuotaError,
} from "./firebase";
import {
  commitPosSaleWithStockUpdate,
  createCreditNoteWithStockReturnInFirestore,
  createCustomerDebtMovementInFirestore,
  createSupplierPaymentInFirestore,
  createWineInFirestore,
  deleteCustomerDebtMovementInFirestore,
  deleteCustomerInFirestore,
  deletePosSaleInFirestore,
  deletePromotionInFirestore,
  deletePurchaseWithStockInFirestore,
  deleteSupplierInFirestore,
  deleteSupplierPaymentInFirestore,
  deleteWineInFirestore,
  sanitizeFirestoreId,
  saveCustomerInFirestore,
  savePromotionInFirestore,
  savePurchaseWithStockInFirestore,
  saveSupplierInFirestore,
  updateCustomerDebtCheckStatusInFirestore,
  updatePosSaleInFirestore,
  updateSupplierPaymentCheckStatusInFirestore,
  updateWineInFirestore,
  voidPosSaleInFirestore,
  type PosStockDecrementUpdate,
} from "./firestoreStore";
import {
  CUSTOMER_PAYMENT_METHODS,
  getEffectiveCheckStatus,
  getTodayIsoDate,
  SUPPLIER_PAYMENT_METHODS,
  type CheckStatus,
  type CreditNote,
  type Customer,
  type CustomerDebtMovement,
  type CustomerMovementPaymentMethod,
  type PaymentTermType,
  type PurchasePaymentStatus,
  type PurchasePriceDecision,
  type PurchaseRecord,
  type Supplier,
  type SupplierPayment,
  type SupplierPaymentMethod,
} from "../types/erp";
import type { PromotionRule } from "../types/promotions";
import type { PosSale, WineItem } from "../types/wine";

export type ErpSnapshotSlice =
  | "suppliers"
  | "purchases"
  | "supplierPayments"
  | "customers"
  | "customerDebtMovements"
  | "promotions"
  | "creditNotes";

export type SyncErrorKind = "offline" | "quota" | "permission" | "other";

export type QueuedSyncOpType =
  | "save_purchase"
  | "delete_purchase"
  | "save_supplier"
  | "delete_supplier"
  | "create_supplier_payment"
  | "update_supplier_payment"
  | "delete_supplier_payment"
  | "save_customer"
  | "delete_customer"
  | "create_customer_debt"
  | "update_customer_debt"
  | "delete_customer_debt"
  | "create_credit_note"
  | "save_wine"
  | "delete_wine"
  | "commit_pos_sale"
  | "void_pos_sale"
  | "update_pos_sale"
  | "delete_pos_sale"
  | "save_promotion"
  | "delete_promotion";

export interface QueuedSyncOp {
  id: string;
  tenantUid: string;
  entityKey: string;
  entityId: string;
  opType: QueuedSyncOpType;
  createdAt: number;
  updatedAt: number;
  retryCount: number;
  nextRetryAt: number;
  createdLocallyOnly?: boolean;
  errorKind?: SyncErrorKind;
  lastError?: string;
  payload: Record<string, unknown>;
}

export interface SyncQueueSnapshotState {
  tenantUid: string;
  ops: QueuedSyncOp[];
  pendingCount: number;
  flushing: boolean;
  isOnline: boolean;
  lastErrorKind: SyncErrorKind | null;
  lastErrorMessage: string | null;
  lastSyncedAt: number | null;
}

export interface EnqueueSyncResult {
  synced: boolean;
  queued: boolean;
  errorKind?: SyncErrorKind;
  errorMessage?: string;
}

export interface FlushQueueResult {
  syncedCount: number;
  remainingCount: number;
  errorKind: SyncErrorKind | null;
  errorMessage: string | null;
}

const ERP_SNAPSHOT_LS_PREFIX = "cavascan_erp_snapshot_v1:";
const SYNC_QUEUE_LS_PREFIX = "cavascan_sync_queue_v1:";

const queueCache = new Map<string, QueuedSyncOp[]>();
const queueListeners = new Map<string, Set<(state: SyncQueueSnapshotState) => void>>();
const flushingUids = new Set<string>();
const lastErrorByUid = new Map<string, { kind: SyncErrorKind | null; message: string | null }>();
const lastSyncedAtByUid = new Map<string, number>();

export function classifySyncError(error: unknown): SyncErrorKind {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return "offline";
  }
  if (isFirestoreQuotaError(error)) {
    return "quota";
  }
  if (isFirestoreOfflineError(error)) {
    return "offline";
  }
  const msg = extractFirestoreErrorMessage(error).toLowerCase();
  if (
    msg.includes("network") ||
    msg.includes("failed to fetch") ||
    msg.includes("timeout") ||
    msg.includes("err_internet") ||
    msg.includes("unavailable")
  ) {
    return "offline";
  }
  if (
    msg.includes("permission-denied") ||
    msg.includes("missing or insufficient permissions") ||
    msg.includes("insufficient permissions")
  ) {
    return "permission";
  }
  return "other";
}

export function formatPendingSyncNotice(kind: SyncErrorKind): string {
  if (kind === "offline") {
    return "Guardado en esta PC. Sin internet: se subirá a Firebase automáticamente al reconectar.";
  }
  if (kind === "quota") {
    return "Guardado en esta PC. Firebase alcanzó su límite temporal: se subirá automáticamente cuando se libere el cupo.";
  }
  if (kind === "permission") {
    return "Guardado en esta PC. Pendiente de sincronizar con Firebase (reintento en cola).";
  }
  return "Guardado en esta PC. Pendiente de subir a Firebase (en cola de reintento).";
}

function getErpSnapshotKey(tenantUid: string, slice: ErpSnapshotSlice): string {
  return `${ERP_SNAPSHOT_LS_PREFIX}${tenantUid}:${slice}`;
}

function getQueueLsKey(tenantUid: string): string {
  return `${SYNC_QUEUE_LS_PREFIX}${tenantUid}`;
}

export function loadLocalErpSnapshotSync<T>(tenantUid: string, slice: ErpSnapshotSlice): T[] {
  if (typeof localStorage === "undefined" || !tenantUid) return [];
  try {
    const raw = localStorage.getItem(getErpSnapshotKey(tenantUid, slice));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export async function loadLocalErpSnapshot<T>(
  tenantUid: string,
  slice: ErpSnapshotSlice
): Promise<T[]> {
  if (!tenantUid) return [];
  const fromIdb = await idbGetTenantSnapshot<T[]>(tenantUid, slice);
  if (Array.isArray(fromIdb) && fromIdb.length > 0) {
    return fromIdb;
  }
  const fromLs = loadLocalErpSnapshotSync<T>(tenantUid, slice);
  if (fromLs.length > 0) return fromLs;
  return Array.isArray(fromIdb) ? fromIdb : [];
}

export async function saveLocalErpSnapshot<T>(
  tenantUid: string,
  slice: ErpSnapshotSlice,
  items: T[]
): Promise<void> {
  if (!tenantUid) return;
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(getErpSnapshotKey(tenantUid, slice), JSON.stringify(items));
    } catch {
      // Fallback to IndexedDB only if localStorage quota exceeded
    }
  }
  await idbSaveTenantSnapshot(tenantUid, slice, items);
}

function readQueueFromLocalStorage(tenantUid: string): QueuedSyncOp[] {
  if (typeof localStorage === "undefined" || !tenantUid) return [];
  try {
    const raw = localStorage.getItem(getQueueLsKey(tenantUid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as QueuedSyncOp[]).sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

function stripLargeImagesForLocalStorage(ops: QueuedSyncOp[]): QueuedSyncOp[] {
  return ops.map((op) => {
    if (op.opType === "save_wine" && op.payload?.wine) {
      const wine = op.payload.wine as WineItem;
      return {
        ...op,
        payload: {
          ...op.payload,
          wine: {
            ...wine,
            scannedImageDataUrl:
              wine.scannedImageDataUrl && wine.scannedImageDataUrl.length > 20_000
                ? ""
                : wine.scannedImageDataUrl,
            storeImageDataUrl:
              wine.storeImageDataUrl && wine.storeImageDataUrl.length > 20_000
                ? ""
                : wine.storeImageDataUrl,
          },
        },
      };
    }
    if (op.opType === "save_promotion" && op.payload?.promotion) {
      const promo = op.payload.promotion as PromotionRule;
      return {
        ...op,
        payload: {
          ...op.payload,
          promotion: {
            ...promo,
            imageDataUrl:
              promo.imageDataUrl && promo.imageDataUrl.length > 20_000 ? "" : promo.imageDataUrl,
          },
        },
      };
    }
    return op;
  });
}

function writeQueueToLocalStorage(tenantUid: string, ops: QueuedSyncOp[]): void {
  if (typeof localStorage === "undefined" || !tenantUid) return;
  try {
    localStorage.setItem(getQueueLsKey(tenantUid), JSON.stringify(ops));
  } catch {
    try {
      localStorage.setItem(
        getQueueLsKey(tenantUid),
        JSON.stringify(stripLargeImagesForLocalStorage(ops))
      );
    } catch {
      // Ignore if localStorage full; IndexedDB persists full payload
    }
  }
}

export async function loadSyncQueueOps(tenantUid: string): Promise<QueuedSyncOp[]> {
  if (!tenantUid) return [];
  const cached = queueCache.get(tenantUid);
  if (cached) return cached;

  const [idbOps, lsOps] = await Promise.all([
    idbGetSyncQueueOps<QueuedSyncOp>(tenantUid),
    Promise.resolve(readQueueFromLocalStorage(tenantUid)),
  ]);

  const mergedMap = new Map<string, QueuedSyncOp>();
  for (const op of lsOps) {
    if (op?.id) mergedMap.set(op.id, op);
  }
  for (const op of idbOps) {
    if (op?.id) {
      const prev = mergedMap.get(op.id);
      if (!prev || op.updatedAt >= prev.updatedAt) {
        mergedMap.set(op.id, op);
      }
    }
  }
  const merged = Array.from(mergedMap.values()).sort((a, b) => a.createdAt - b.createdAt);
  queueCache.set(tenantUid, merged);
  return merged;
}

export function getSyncQueueOpsSync(tenantUid: string): QueuedSyncOp[] {
  if (!tenantUid) return [];
  const cached = queueCache.get(tenantUid);
  if (cached) return cached;
  const lsOps = readQueueFromLocalStorage(tenantUid);
  if (lsOps.length > 0) {
    queueCache.set(tenantUid, lsOps);
  }
  return lsOps;
}

export function getSyncQueueSnapshotState(tenantUid: string): SyncQueueSnapshotState {
  const ops = tenantUid ? getSyncQueueOpsSync(tenantUid) : [];
  const errInfo = tenantUid ? lastErrorByUid.get(tenantUid) : undefined;
  const derivedKind =
    errInfo?.kind ??
    ops.find((op) => op.errorKind)?.errorKind ??
    (typeof navigator !== "undefined" && !navigator.onLine ? "offline" : null);
  const derivedMsg =
    errInfo?.message ?? ops.find((op) => op.lastError)?.lastError ?? null;

  return {
    tenantUid,
    ops,
    pendingCount: ops.length,
    flushing: tenantUid ? flushingUids.has(tenantUid) : false,
    isOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
    lastErrorKind: derivedKind,
    lastErrorMessage: derivedMsg,
    lastSyncedAt: tenantUid ? (lastSyncedAtByUid.get(tenantUid) ?? null) : null,
  };
}

function notifySyncListeners(tenantUid: string): void {
  const listeners = queueListeners.get(tenantUid);
  if (!listeners || listeners.size === 0) return;
  const snapshot = getSyncQueueSnapshotState(tenantUid);
  for (const cb of listeners) {
    try {
      cb(snapshot);
    } catch {
      // Ignore subscriber failure
    }
  }
}

export function subscribeSyncQueueState(
  tenantUid: string,
  callback: (state: SyncQueueSnapshotState) => void
): () => void {
  if (!tenantUid) {
    callback(getSyncQueueSnapshotState(""));
    return () => undefined;
  }

  let set = queueListeners.get(tenantUid);
  if (!set) {
    set = new Set();
    queueListeners.set(tenantUid, set);
  }
  set.add(callback);

  // Immediate sync read + async IDB hydration
  callback(getSyncQueueSnapshotState(tenantUid));
  void loadSyncQueueOps(tenantUid).then(() => {
    callback(getSyncQueueSnapshotState(tenantUid));
  });

  return () => {
    const currentSet = queueListeners.get(tenantUid);
    if (!currentSet) return;
    currentSet.delete(callback);
    if (currentSet.size === 0) {
      queueListeners.delete(tenantUid);
    }
  };
}

async function persistQueueOpsList(tenantUid: string, ops: QueuedSyncOp[]): Promise<void> {
  const sorted = [...ops].sort((a, b) => a.createdAt - b.createdAt);
  queueCache.set(tenantUid, sorted);
  writeQueueToLocalStorage(tenantUid, sorted);
  notifySyncListeners(tenantUid);
}

async function upsertQueuedOp(op: QueuedSyncOp): Promise<QueuedSyncOp> {
  const existingOps = await loadSyncQueueOps(op.tenantUid);
  const previousSameEntity = existingOps.find((o) => o.entityKey === op.entityKey);

  // If deleting a record that was only created locally and never synced to Firebase, cancel both ops
  if (
    op.opType.startsWith("delete_") &&
    previousSameEntity &&
    previousSameEntity.createdLocallyOnly
  ) {
    const remaining = existingOps.filter((o) => o.id !== previousSameEntity.id);
    await idbDeleteSyncQueueOp(previousSameEntity.id);
    await persistQueueOpsList(op.tenantUid, remaining);
    return op;
  }

  let mergedOp = op;
  if (previousSameEntity) {
    const nextPayload = { ...op.payload };
    // Preserve original baseline previousPurchase across multiple offline edits
    if (
      op.opType === "save_purchase" &&
      previousSameEntity.opType === "save_purchase" &&
      previousSameEntity.payload.previousPurchase !== undefined
    ) {
      nextPayload.previousPurchase = previousSameEntity.payload.previousPurchase;
    }
    mergedOp = {
      ...op,
      id: previousSameEntity.id,
      createdAt: previousSameEntity.createdAt,
      createdLocallyOnly:
        previousSameEntity.createdLocallyOnly ?? op.createdLocallyOnly,
      payload: nextPayload,
    };
  }

  const nextOps = [
    ...existingOps.filter((o) => o.id !== mergedOp.id && o.entityKey !== mergedOp.entityKey),
    mergedOp,
  ];
  await idbPutSyncQueueOp(mergedOp).catch(() => undefined);
  await persistQueueOpsList(op.tenantUid, nextOps);
  return mergedOp;
}

async function removeQueuedOp(tenantUid: string, opId: string): Promise<void> {
  const existingOps = await loadSyncQueueOps(tenantUid);
  const nextOps = existingOps.filter((o) => o.id !== opId);
  await idbDeleteSyncQueueOp(opId);
  await persistQueueOpsList(tenantUid, nextOps);
}

function getRetryCooldownMs(kind: SyncErrorKind, retryCount: number): number {
  if (kind === "quota") return 5 * 60 * 1000;
  if (kind === "offline") return Math.min(60_000, 15_000 + retryCount * 10_000);
  if (kind === "permission") return 60_000;
  return Math.min(120_000, 20_000 + retryCount * 15_000);
}

export async function enqueueAndExecuteSyncOp(params: {
  tenantUid: string;
  entityKey: string;
  entityId: string;
  opType: QueuedSyncOpType;
  createdLocallyOnly?: boolean;
  payload: Record<string, unknown>;
  executeRemote: () => Promise<void>;
}): Promise<EnqueueSyncResult> {
  const { tenantUid, entityKey, entityId, opType, createdLocallyOnly, payload, executeRemote } =
    params;
  if (!tenantUid) {
    return { synced: true, queued: false };
  }

  const now = Date.now();
  const baseOp: QueuedSyncOp = {
    id: `q_${sanitizeFirestoreId(entityKey, "op")}_${now}`,
    tenantUid,
    entityKey,
    entityId,
    opType,
    createdAt: now,
    updatedAt: now,
    retryCount: 0,
    nextRetryAt: now,
    createdLocallyOnly,
    payload,
  };

  const savedOp = await upsertQueuedOp(baseOp);

  // If offline delete cancelled a local-only create, nothing needs to run remotely
  const stillQueued = getSyncQueueOpsSync(tenantUid).some((o) => o.id === savedOp.id);
  if (!stillQueued) {
    return { synced: true, queued: false };
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    const failedOp: QueuedSyncOp = {
      ...savedOp,
      errorKind: "offline",
      lastError: formatPendingSyncNotice("offline"),
      nextRetryAt: Date.now() + 15_000,
    };
    await upsertQueuedOp(failedOp);
    lastErrorByUid.set(tenantUid, { kind: "offline", message: failedOp.lastError ?? null });
    notifySyncListeners(tenantUid);
    return {
      synced: false,
      queued: true,
      errorKind: "offline",
      errorMessage: failedOp.lastError,
    };
  }

  try {
    await executeRemote();
    await removeQueuedOp(tenantUid, savedOp.id);
    lastSyncedAtByUid.set(tenantUid, Date.now());
    const remaining = getSyncQueueOpsSync(tenantUid);
    if (remaining.length === 0) {
      lastErrorByUid.set(tenantUid, { kind: null, message: null });
    }
    notifySyncListeners(tenantUid);
    return { synced: true, queued: false };
  } catch (err) {
    const kind = classifySyncError(err);
    const rawMsg = extractFirestoreErrorMessage(err);
    const retryCount = savedOp.retryCount + 1;
    const failedOp: QueuedSyncOp = {
      ...savedOp,
      updatedAt: Date.now(),
      retryCount,
      nextRetryAt: Date.now() + getRetryCooldownMs(kind, retryCount),
      errorKind: kind,
      lastError: rawMsg || formatPendingSyncNotice(kind),
    };
    await upsertQueuedOp(failedOp);
    lastErrorByUid.set(tenantUid, {
      kind,
      message: formatPendingSyncNotice(kind),
    });
    notifySyncListeners(tenantUid);
    return {
      synced: false,
      queued: true,
      errorKind: kind,
      errorMessage: formatPendingSyncNotice(kind),
    };
  }
}

async function executeQueuedOpRemote(
  op: QueuedSyncOp,
  getLatestWines: () => WineItem[]
): Promise<void> {
  const uid = op.tenantUid;
  const p = op.payload;

  switch (op.opType) {
    case "save_wine": {
      const wine = p.wine as WineItem;
      if (p.isNew) {
        await createWineInFirestore(uid, wine);
      } else {
        await updateWineInFirestore(uid, wine);
      }
      return;
    }
    case "delete_wine": {
      await deleteWineInFirestore(
        String(p.wineId || op.entityId),
        Array.isArray(p.listIds) ? (p.listIds as string[]) : []
      );
      return;
    }
    case "save_supplier": {
      await saveSupplierInFirestore(uid, p.supplier as Supplier);
      return;
    }
    case "delete_supplier": {
      await deleteSupplierInFirestore(String(p.supplierId || op.entityId));
      return;
    }
    case "save_purchase": {
      const purchase = p.purchase as PurchaseRecord;
      const previousPurchase = (p.previousPurchase as PurchaseRecord | null | undefined) ?? null;
      const liveWines = getLatestWines();
      const snapshotWines = Array.isArray(p.touchedWines) ? (p.touchedWines as WineItem[]) : [];
      const mergedWineMap = new Map<string, WineItem>();
      for (const w of snapshotWines) {
        if (w?.id) mergedWineMap.set(w.id, w);
      }
      for (const w of liveWines) {
        if (w?.id) mergedWineMap.set(w.id, w);
      }
      const priceDecisions = Array.isArray(p.priceDecisions)
        ? (p.priceDecisions as PurchasePriceDecision[])
        : undefined;
      await savePurchaseWithStockInFirestore(
        uid,
        purchase,
        Array.from(mergedWineMap.values()),
        previousPurchase,
        priceDecisions
      );
      return;
    }
    case "delete_purchase": {
      const purchase = p.purchase as PurchaseRecord;
      const revertStock = Boolean(p.revertStock);
      await deletePurchaseWithStockInFirestore(
        purchase,
        getLatestWines(),
        revertStock,
        uid
      );
      return;
    }
    case "create_supplier_payment": {
      await createSupplierPaymentInFirestore(
        uid,
        p.payment as SupplierPayment,
        (p.linkedPurchase as PurchaseRecord | null | undefined) ?? null
      );
      return;
    }
    case "update_supplier_payment": {
      const payment = p.payment as SupplierPayment;
      const nextStatus = (p.nextStatus as CheckStatus) || "cleared";
      await updateSupplierPaymentCheckStatusInFirestore(
        payment,
        nextStatus,
        (p.linkedPurchase as PurchaseRecord | null | undefined) ?? null,
        String(p.rejectionReason || "")
      );
      return;
    }
    case "delete_supplier_payment": {
      await deleteSupplierPaymentInFirestore(
        p.payment as SupplierPayment,
        (p.linkedPurchase as PurchaseRecord | null | undefined) ?? null
      );
      return;
    }
    case "save_customer": {
      await saveCustomerInFirestore(uid, p.customer as Customer);
      return;
    }
    case "delete_customer": {
      await deleteCustomerInFirestore(String(p.customerId || op.entityId));
      return;
    }
    case "create_customer_debt": {
      await createCustomerDebtMovementInFirestore(uid, p.movement as CustomerDebtMovement);
      return;
    }
    case "update_customer_debt": {
      await updateCustomerDebtCheckStatusInFirestore(
        String(p.movementId || op.entityId),
        (p.nextStatus as CheckStatus) || "cleared",
        String(p.rejectionReason || "")
      );
      return;
    }
    case "delete_customer_debt": {
      await deleteCustomerDebtMovementInFirestore(String(p.movementId || op.entityId));
      return;
    }
    case "create_credit_note": {
      await createCreditNoteWithStockReturnInFirestore(
        uid,
        p.creditNote as CreditNote,
        Array.isArray(p.stockRestorations)
          ? (p.stockRestorations as PosStockDecrementUpdate[])
          : []
      );
      return;
    }
    case "commit_pos_sale": {
      await commitPosSaleWithStockUpdate(
        uid,
        p.sale as PosSale,
        Array.isArray(p.stockUpdates) ? (p.stockUpdates as PosStockDecrementUpdate[]) : []
      );
      return;
    }
    case "void_pos_sale": {
      await voidPosSaleInFirestore(String(p.saleId || op.entityId));
      return;
    }
    case "update_pos_sale": {
      await updatePosSaleInFirestore(p.sale as PosSale);
      return;
    }
    case "delete_pos_sale": {
      await deletePosSaleInFirestore(
        String(p.saleId || op.entityId),
        Array.isArray(p.stockRestorations)
          ? (p.stockRestorations as PosStockDecrementUpdate[])
          : [],
        Array.isArray(p.linkedDebtMovementIds)
          ? (p.linkedDebtMovementIds as string[])
          : [],
        uid
      );
      return;
    }
    case "save_promotion": {
      await savePromotionInFirestore(uid, p.promotion as PromotionRule);
      return;
    }
    case "delete_promotion": {
      await deletePromotionInFirestore(String(p.promoId || op.entityId));
      return;
    }
  }
}

export async function flushPendingSyncQueue(
  tenantUid: string,
  getLatestWines: () => WineItem[],
  options: { force?: boolean } = {}
): Promise<FlushQueueResult> {
  if (!tenantUid) {
    return { syncedCount: 0, remainingCount: 0, errorKind: null, errorMessage: null };
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return {
      syncedCount: 0,
      remainingCount: getSyncQueueOpsSync(tenantUid).length,
      errorKind: "offline",
      errorMessage: formatPendingSyncNotice("offline"),
    };
  }
  if (flushingUids.has(tenantUid)) {
    const ops = getSyncQueueOpsSync(tenantUid);
    return {
      syncedCount: 0,
      remainingCount: ops.length,
      errorKind: lastErrorByUid.get(tenantUid)?.kind ?? null,
      errorMessage: lastErrorByUid.get(tenantUid)?.message ?? null,
    };
  }

  flushingUids.add(tenantUid);
  notifySyncListeners(tenantUid);

  let syncedCount = 0;
  let stopErrorKind: SyncErrorKind | null = null;
  let stopErrorMsg: string | null = null;

  try {
    const ops = await loadSyncQueueOps(tenantUid);
    const now = Date.now();

    for (const op of ops) {
      if (!options.force && op.errorKind === "permission" && op.retryCount >= 3) {
        continue;
      }
      if (!options.force && op.nextRetryAt > now) {
        continue;
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        stopErrorKind = "offline";
        stopErrorMsg = formatPendingSyncNotice("offline");
        break;
      }

      try {
        await executeQueuedOpRemote(op, getLatestWines);
        await removeQueuedOp(tenantUid, op.id);
        syncedCount += 1;
        lastSyncedAtByUid.set(tenantUid, Date.now());
      } catch (err) {
        const kind = classifySyncError(err);
        const retryCount = op.retryCount + 1;
        const failedOp: QueuedSyncOp = {
          ...op,
          updatedAt: Date.now(),
          retryCount,
          nextRetryAt: Date.now() + getRetryCooldownMs(kind, retryCount),
          errorKind: kind,
          lastError: extractFirestoreErrorMessage(err) || formatPendingSyncNotice(kind),
        };
        await upsertQueuedOp(failedOp);
        stopErrorKind = kind;
        stopErrorMsg = formatPendingSyncNotice(kind);
        if (kind === "offline" || kind === "quota") {
          break;
        }
      }
    }

    const remaining = await loadSyncQueueOps(tenantUid);
    if (remaining.length === 0) {
      lastErrorByUid.set(tenantUid, { kind: null, message: null });
    } else if (stopErrorKind) {
      lastErrorByUid.set(tenantUid, { kind: stopErrorKind, message: stopErrorMsg });
    }

    return {
      syncedCount,
      remainingCount: remaining.length,
      errorKind: stopErrorKind,
      errorMessage: stopErrorMsg,
    };
  } finally {
    flushingUids.delete(tenantUid);
    notifySyncListeners(tenantUid);
  }
}

export function mergeRemoteRecordsWithQueue<T extends { id: string }>(
  remoteItems: T[],
  ops: QueuedSyncOp[],
  saveOpTypes: QueuedSyncOpType[],
  deleteOpTypes: QueuedSyncOpType[],
  extractPayloadRecord: (op: QueuedSyncOp) => T | null,
  sortFn?: (a: T, b: T) => number
): T[] {
  const saveSet = new Set<QueuedSyncOpType>(saveOpTypes);
  const deleteSet = new Set<QueuedSyncOpType>(deleteOpTypes);
  const pendingDeletes = new Set<string>();
  const pendingSaves = new Map<string, T>();

  for (const op of ops) {
    if (deleteSet.has(op.opType)) {
      pendingDeletes.add(op.entityId);
      pendingSaves.delete(op.entityId);
    } else if (saveSet.has(op.opType)) {
      const rec = extractPayloadRecord(op);
      if (rec) {
        pendingDeletes.delete(op.entityId);
        pendingSaves.set(op.entityId, rec);
      }
    }
  }

  const mergedMap = new Map<string, T>();
  for (const item of remoteItems) {
    if (pendingDeletes.has(item.id)) continue;
    mergedMap.set(item.id, item);
  }
  for (const [id, localItem] of pendingSaves.entries()) {
    if (pendingDeletes.has(id)) continue;
    mergedMap.set(id, localItem);
  }

  const list = Array.from(mergedMap.values());
  if (sortFn) list.sort(sortFn);
  return list;
}

// ---------- Local ERP Normalizers (Device-First Instant State) ----------

function clampStr(val: unknown, maxLen: number): string {
  return typeof val === "string" ? val.trim().slice(0, maxLen) : "";
}

function clampMoney(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(1_000_000_000, Math.round(n * 100) / 100);
}

const VALID_TERMS: readonly PaymentTermType[] = [
  "immediate",
  "7d",
  "15d",
  "30d",
  "60d",
  "90d",
  "custom",
];

function cleanTerm(val: unknown): PaymentTermType {
  return VALID_TERMS.includes(val as PaymentTermType) ? (val as PaymentTermType) : "immediate";
}

function cleanStrList(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    const c = clampStr(v, maxLen);
    if (!c) continue;
    const k = c.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function buildNormalizedSupplierRecord(
  supplier: Omit<Supplier, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  }
): Supplier {
  const nowIso = new Date().toISOString();
  const safeId = sanitizeFirestoreId(supplier.id || `sup_${Date.now()}`, "sup");
  const wineries = cleanStrList(supplier.wineries, 80, 120);
  const suppliedWineIds = cleanStrList(supplier.suppliedWineIds, 150, 128);
  const suppliedProductsNote = clampStr(supplier.suppliedProductsNote, 600);
  return {
    id: safeId,
    name: clampStr(supplier.name, 150) || "Proveedor",
    cuit: clampStr(supplier.cuit, 32),
    phone: clampStr(supplier.phone, 40),
    email: clampStr(supplier.email, 150),
    address: clampStr(supplier.address, 200),
    category: clampStr(supplier.category, 80),
    defaultTerm: cleanTerm(supplier.defaultTerm),
    defaultTermDays: Math.min(
      3650,
      Math.max(0, Math.round(Number(supplier.defaultTermDays) || 0))
    ),
    notes: clampStr(supplier.notes, 600),
    ...(wineries.length > 0 ? { wineries } : {}),
    ...(suppliedWineIds.length > 0 ? { suppliedWineIds } : {}),
    ...(suppliedProductsNote ? { suppliedProductsNote } : {}),
    createdAt: supplier.createdAt || nowIso,
    updatedAt: nowIso,
  };
}

export function buildNormalizedSupplierPaymentRecord(
  payment: Omit<SupplierPayment, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  }
): SupplierPayment {
  const nowIso = new Date().toISOString();
  const safeId = sanitizeFirestoreId(payment.id || `spay_${Date.now()}`, "spay");
  const method: SupplierPaymentMethod = SUPPLIER_PAYMENT_METHODS.includes(payment.method)
    ? payment.method
    : "Transferencia";
  const paymentDate = clampStr(payment.paymentDate, 32) || getTodayIsoDate();
  const isCheck = method === "Cheque";
  const checkNumber = isCheck ? clampStr(payment.checkNumber, 64) : "";
  const checkBank = isCheck ? clampStr(payment.checkBank, 100) : "";
  const checkDueDate = isCheck
    ? clampStr(payment.checkDueDate, 32) || paymentDate
    : "";
  const checkStatus: CheckStatus | undefined = isCheck
    ? getEffectiveCheckStatus(
        {
          method,
          checkDueDate,
          checkStatus: payment.checkStatus,
        },
        getTodayIsoDate()
      ) ?? "cleared"
    : undefined;
  const checkStatusUpdatedAt =
    isCheck && payment.checkStatusUpdatedAt
      ? clampStr(payment.checkStatusUpdatedAt, 48)
      : isCheck
        ? nowIso
        : undefined;
  const checkRejectionReason = isCheck
    ? clampStr(payment.checkRejectionReason, 300)
    : undefined;

  return {
    id: safeId,
    supplierId: clampStr(payment.supplierId, 128) || "sup_unknown",
    supplierName: clampStr(payment.supplierName, 150) || "Proveedor",
    purchaseId: clampStr(payment.purchaseId, 128),
    purchaseLabel: clampStr(payment.purchaseLabel, 120),
    paymentDate,
    amount: Math.max(0.01, clampMoney(payment.amount)),
    method,
    isFullPayment: Boolean(payment.isFullPayment),
    reference: clampStr(payment.reference, 120),
    notes: clampStr(payment.notes, 500),
    ...(isCheck
      ? {
          checkNumber,
          checkBank,
          checkDueDate,
          checkStatus,
          ...(checkStatusUpdatedAt ? { checkStatusUpdatedAt } : {}),
          ...(checkRejectionReason ? { checkRejectionReason } : {}),
        }
      : {}),
    createdAt: payment.createdAt || nowIso,
    updatedAt: nowIso,
  };
}

export function applySupplierPaymentDeltaToPurchase(
  purchase: PurchaseRecord,
  amountDelta: number
): PurchaseRecord {
  const currentTotal = clampMoney(purchase.total);
  const nextPaid = Math.min(
    currentTotal,
    Math.max(0, Math.round((purchase.paidAmount + amountDelta) * 100) / 100)
  );
  const nextStatus: PurchasePaymentStatus =
    currentTotal > 0 && nextPaid >= currentTotal - 0.01
      ? "paid"
      : nextPaid > 0
        ? "partial"
        : "pending";
  const nextSchedule = purchase.paymentSchedule.map((s) => ({
    ...s,
    paid: nextStatus === "paid" ? true : amountDelta < 0 ? false : s.paid,
  }));
  return {
    ...purchase,
    paidAmount: nextPaid,
    paymentStatus: nextStatus,
    paymentSchedule: nextSchedule,
    updatedAt: new Date().toISOString(),
  };
}

export function buildNormalizedCustomerRecord(
  customer: Omit<Customer, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  }
): Customer {
  const nowIso = new Date().toISOString();
  const safeId = sanitizeFirestoreId(customer.id || `cli_${Date.now()}`, "cli");
  return {
    id: safeId,
    name: clampStr(customer.name, 150) || "Cliente",
    taxId: clampStr(customer.taxId, 32),
    phone: clampStr(customer.phone, 40),
    email: clampStr(customer.email, 150),
    address: clampStr(customer.address, 200),
    creditLimit: clampMoney(customer.creditLimit),
    notes: clampStr(customer.notes, 600),
    createdAt: customer.createdAt || nowIso,
    updatedAt: nowIso,
  };
}

export function buildNormalizedCustomerDebtMovementRecord(
  movement: Omit<CustomerDebtMovement, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  }
): CustomerDebtMovement {
  const nowIso = new Date().toISOString();
  const safeId = sanitizeFirestoreId(movement.id || `cdm_${Date.now()}`, "cdm");
  const method: CustomerMovementPaymentMethod =
    movement.paymentMethod === "Cuenta Corriente" ||
    movement.paymentMethod === "Nota de Credito"
      ? movement.paymentMethod
      : CUSTOMER_PAYMENT_METHODS.includes(movement.paymentMethod)
        ? movement.paymentMethod
        : "Efectivo";
  const movementDate = clampStr(movement.movementDate, 32) || getTodayIsoDate();
  const isCheck = movement.kind === "payment" && method === "Cheque";
  const checkNumber = isCheck ? clampStr(movement.checkNumber, 64) : "";
  const checkBank = isCheck ? clampStr(movement.checkBank, 100) : "";
  const checkDueDate = isCheck
    ? clampStr(movement.checkDueDate, 32) || movementDate
    : "";
  const checkStatus: CheckStatus | undefined = isCheck
    ? getEffectiveCheckStatus(
        {
          paymentMethod: method,
          checkDueDate,
          checkStatus: movement.checkStatus,
        },
        getTodayIsoDate()
      ) ?? "cleared"
    : undefined;
  const checkStatusUpdatedAt =
    isCheck && movement.checkStatusUpdatedAt
      ? clampStr(movement.checkStatusUpdatedAt, 48)
      : isCheck
        ? nowIso
        : undefined;
  const checkRejectionReason = isCheck
    ? clampStr(movement.checkRejectionReason, 300)
    : undefined;

  return {
    id: safeId,
    customerId: clampStr(movement.customerId, 128) || "cli_unknown",
    customerName: clampStr(movement.customerName, 150) || "Cliente",
    kind: movement.kind === "payment" ? "payment" : "debt",
    saleId: clampStr(movement.saleId, 128),
    ticketLabel: clampStr(movement.ticketLabel, 120),
    movementDate,
    dueDate: clampStr(movement.dueDate, 32),
    amount: Math.max(0.01, clampMoney(movement.amount)),
    paymentMethod: method,
    reference: clampStr(movement.reference, 120),
    notes: clampStr(movement.notes, 500),
    ...(isCheck
      ? {
          checkNumber,
          checkBank,
          checkDueDate,
          checkStatus,
          ...(checkStatusUpdatedAt ? { checkStatusUpdatedAt } : {}),
          ...(checkRejectionReason ? { checkRejectionReason } : {}),
        }
      : {}),
    createdAt: movement.createdAt || nowIso,
    updatedAt: nowIso,
  };
}

export function getPendingEntityIdsByPrefix(
  ops: QueuedSyncOp[],
  opTypes: QueuedSyncOpType[]
): Set<string> {
  const allowed = new Set<QueuedSyncOpType>(opTypes);
  const ids = new Set<string>();
  for (const op of ops) {
    if (allowed.has(op.opType)) {
      ids.add(op.entityId);
    }
  }
  return ids;
}
