import { idbGetTenantSnapshot, idbSaveTenantSnapshot } from "../db/localDb";
import type { ArcaEmitDraftInput, ArcaInvoiceRecord } from "../types/arca";
import type { OrderComboComponent, WineItem } from "../types/wine";
import {
  ArcaHttpError,
  buildArcaInvoiceRecordFromAuthorized,
  emitArcaVoucher,
} from "./arcaStore";
import type { PosStockDecrementUpdate } from "./firestoreStore";
import { computeCartComponentConsumption } from "./promotionsEngine";

export type ArcaContingencyStatus = "pending_afip" | "retrying" | "rejected_afip";

export interface ArcaPendingContingencyVoucher {
  id: string;
  tenantUid: string;
  idempotencyKey: string;
  draft: ArcaEmitDraftInput;
  stockUpdates: PosStockDecrementUpdate[];
  status: ArcaContingencyStatus;
  attempts: number;
  queuedAt: string;
  lastAttemptAt: string;
  lastError: string;
  stockDeductedLocally?: boolean;
  actor?: {
    uid?: string;
    name?: string;
    role?: "owner" | "employee" | "superadmin";
  };
}

const CONTINGENCY_IDB_SLICE = "arcaContingency";
const CONTINGENCY_LS_PREFIX = "cavascan_arca_contingency_v1:";

const listenersMap = new Map<string, Set<(items: ArcaPendingContingencyVoucher[]) => void>>();
const memoryCache = new Map<string, ArcaPendingContingencyVoucher[]>();
const activeFlushes = new Set<string>();

function lsKey(tenantUid: string): string {
  return `${CONTINGENCY_LS_PREFIX}${tenantUid}`;
}

export function loadLocalArcaContingencySync(
  tenantUid: string
): ArcaPendingContingencyVoucher[] {
  if (!tenantUid) return [];
  const mem = memoryCache.get(tenantUid);
  if (mem) return mem;
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(lsKey(tenantUid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const list = parsed as ArcaPendingContingencyVoucher[];
    memoryCache.set(tenantUid, list);
    return list;
  } catch {
    return [];
  }
}

export async function loadLocalArcaContingency(
  tenantUid: string
): Promise<ArcaPendingContingencyVoucher[]> {
  if (!tenantUid) return [];
  const fromIdb = await idbGetTenantSnapshot<ArcaPendingContingencyVoucher[]>(
    tenantUid,
    CONTINGENCY_IDB_SLICE
  );
  if (Array.isArray(fromIdb) && fromIdb.length > 0) {
    memoryCache.set(tenantUid, fromIdb);
    return fromIdb;
  }
  const fromLs = loadLocalArcaContingencySync(tenantUid);
  if (fromLs.length > 0) {
    return fromLs;
  }
  return Array.isArray(fromIdb) ? fromIdb : [];
}

async function persistContingencyList(
  tenantUid: string,
  items: ArcaPendingContingencyVoucher[]
): Promise<void> {
  if (!tenantUid) return;
  const sorted = [...items].sort(
    (a, b) => new Date(a.queuedAt).getTime() - new Date(b.queuedAt).getTime()
  );
  memoryCache.set(tenantUid, sorted);
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(lsKey(tenantUid), JSON.stringify(sorted));
    } catch {
      // Ignore storage quota; IndexedDB persists full payload
    }
  }
  await idbSaveTenantSnapshot(tenantUid, CONTINGENCY_IDB_SLICE, sorted);
  const subs = listenersMap.get(tenantUid);
  if (subs) {
    for (const cb of subs) {
      try {
        cb(sorted);
      } catch {
        // Ignore subscriber error
      }
    }
  }
}

export function subscribeArcaContingencyQueue(
  tenantUid: string,
  callback: (items: ArcaPendingContingencyVoucher[]) => void
): () => void {
  if (!tenantUid) {
    callback([]);
    return () => undefined;
  }
  let subs = listenersMap.get(tenantUid);
  if (!subs) {
    subs = new Set();
    listenersMap.set(tenantUid, subs);
  }
  subs.add(callback);

  callback(loadLocalArcaContingencySync(tenantUid));
  void loadLocalArcaContingency(tenantUid).then((rows) => callback(rows));

  return () => {
    const current = listenersMap.get(tenantUid);
    if (!current) return;
    current.delete(callback);
    if (current.size === 0) listenersMap.delete(tenantUid);
  };
}

/**
 * Determines whether an ARCA emission failure was caused by internet disconnection,
 * browser fetch timeout, backend unavailability, or AFIP WSAA/WSFE outage (5xx).
 * Deterministic client/fiscal rejections (400, 401, 403, 422) return false so the
 * cashier can fix CUIT/cert/data immediately rather than queuing bad payloads.
 */
export function isArcaConnectivityOrOutageError(error: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  if (error instanceof ArcaHttpError) {
    if (error.status >= 500 || error.status === 0 || error.status === 408 || error.status === 429) {
      return true;
    }
    if (error.status >= 400 && error.status < 500) {
      return false;
    }
  }
  if (error instanceof TypeError) {
    // Standard browser network failure: "Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource"
    return true;
  }
  if (error instanceof DOMException && error.name === "AbortError") {
    return true;
  }
  const msg = (error instanceof Error ? error.message : String(error || "")).toLowerCase();
  if (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("load failed") ||
    msg.includes("err_internet") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("etimedout") ||
    msg.includes("econnrefused") ||
    msg.includes("econnreset") ||
    msg.includes("enotfound") ||
    msg.includes("socket hang up") ||
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("service unavailable") ||
    msg.includes("sin conexión")
  ) {
    return true;
  }
  return false;
}

export function computeArcaStockUpdatesFromItems(
  items: Array<{
    wineId: string;
    variantId?: string;
    qty: number;
    skipStockDecrement?: boolean;
    comboComponents?: OrderComboComponent[];
  }>,
  wines: WineItem[]
): PosStockDecrementUpdate[] {
  const winesMap = new Map(wines.map((w) => [w.id, w]));
  const consumed = computeCartComponentConsumption(
    items.filter((it) => !it.skipStockDecrement && !it.wineId.startsWith("custom_"))
  );
  const updates: PosStockDecrementUpdate[] = [];
  for (const [wineId, soldQty] of consumed.entries()) {
    const targetWine = winesMap.get(wineId);
    if (!targetWine || soldQty <= 0) continue;
    const nextCantidad = Math.max(-100_000, Math.round(targetWine.cantidad - soldQty));
    updates.push({
      wineId,
      nextCantidad,
      nextOutOfStock: nextCantidad <= 0 ? true : Boolean(targetWine.outOfStock),
      delta: -soldQty,
    });
  }
  return updates;
}

export async function enqueueArcaContingencyVoucher(params: {
  tenantUid: string;
  draft: ArcaEmitDraftInput;
  stockUpdates: PosStockDecrementUpdate[];
  errorMessage: string;
  actor?: { uid?: string; name?: string; role?: "owner" | "employee" | "superadmin" };
}): Promise<ArcaPendingContingencyVoucher> {
  const existing = await loadLocalArcaContingency(params.tenantUid);
  const duplicate = existing.find(
    (it) => it.idempotencyKey === params.draft.idempotencyKey
  );
  const nowIso = new Date().toISOString();
  const entry: ArcaPendingContingencyVoucher = duplicate
    ? {
        ...duplicate,
        draft: params.draft,
        stockUpdates: params.stockUpdates,
        status: "pending_afip",
        lastAttemptAt: nowIso,
        lastError: params.errorMessage || duplicate.lastError,
      }
    : {
        id: `acont_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        tenantUid: params.tenantUid,
        idempotencyKey: params.draft.idempotencyKey,
        draft: params.draft,
        stockUpdates: params.stockUpdates,
        status: "pending_afip",
        attempts: 1,
        queuedAt: nowIso,
        lastAttemptAt: nowIso,
        lastError: params.errorMessage || "Sin conexión con AFIP / ARCA al emitir.",
        actor: params.actor,
      };

  const next = [...existing.filter((it) => it.id !== entry.id), entry];
  await persistContingencyList(params.tenantUid, next);
  return entry;
}

export async function removeArcaContingencyVoucher(
  tenantUid: string,
  contingencyId: string
): Promise<void> {
  if (!tenantUid || !contingencyId) return;
  const existing = await loadLocalArcaContingency(tenantUid);
  const next = existing.filter((it) => it.id !== contingencyId);
  await persistContingencyList(tenantUid, next);
}

export async function retryArcaContingencyVoucher(params: {
  tenantUid: string;
  contingencyId: string;
  onAuthorized: (
    invoice: ArcaInvoiceRecord,
    stockUpdates: PosStockDecrementUpdate[],
    options?: { skipLocalStockUpdate?: boolean }
  ) => Promise<void>;
}): Promise<{ ok: boolean; invoice?: ArcaInvoiceRecord; errorMessage?: string }> {
  const existing = await loadLocalArcaContingency(params.tenantUid);
  const target = existing.find((it) => it.id === params.contingencyId);
  if (!target) {
    return { ok: true };
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return {
      ok: false,
      errorMessage: "Sin conexión a internet para autorizar en AFIP.",
    };
  }

  const nowIso = new Date().toISOString();
  const retryingList = existing.map((it) =>
    it.id === target.id
      ? { ...it, status: "retrying" as const, lastAttemptAt: nowIso }
      : it
  );
  await persistContingencyList(params.tenantUid, retryingList);

  try {
    const res = await emitArcaVoucher(target.draft);
    if (!res.authorized) {
      if (res.duplicate && res.existingInvoice) {
        // Already authorized remotely in a prior attempt; remove from contingency
        await removeArcaContingencyVoucher(params.tenantUid, target.id);
        return { ok: true };
      }
      throw new Error("AFIP no devolvió CAE al reintentar.");
    }

    const invoiceRecord = buildArcaInvoiceRecordFromAuthorized({
      ownerUid: params.tenantUid,
      authorized: res.authorized,
      draft: target.draft,
      stockUpdated: target.stockUpdates.length > 0,
      actor: target.actor,
    });

    // Local wines stock was already deducted when queued in contingency; skip local deduction
    // while keeping stockUpdates for Firestore remote commit.
    await params.onAuthorized(invoiceRecord, target.stockUpdates, {
      skipLocalStockUpdate: true,
    });

    await removeArcaContingencyVoucher(params.tenantUid, target.id);
    return { ok: true, invoice: invoiceRecord };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Error al reintentar autorización AFIP.";
    const isNetwork = isArcaConnectivityOrOutageError(err);
    const latest = await loadLocalArcaContingency(params.tenantUid);
    const updated = latest.map((it) =>
      it.id === target.id
        ? {
            ...it,
            status: (isNetwork ? "pending_afip" : "rejected_afip") as ArcaContingencyStatus,
            attempts: it.attempts + 1,
            lastAttemptAt: new Date().toISOString(),
            lastError: errMsg,
          }
        : it
    );
    await persistContingencyList(params.tenantUid, updated);
    return { ok: false, errorMessage: errMsg };
  }
}

export async function flushArcaContingencyQueue(params: {
  tenantUid: string;
  force?: boolean;
  onAuthorized: (
    invoice: ArcaInvoiceRecord,
    stockUpdates: PosStockDecrementUpdate[],
    options?: { skipLocalStockUpdate?: boolean }
  ) => Promise<void>;
}): Promise<{ authorizedCount: number; remainingCount: number }> {
  const { tenantUid, force = false, onAuthorized } = params;
  if (!tenantUid) return { authorizedCount: 0, remainingCount: 0 };
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    const cur = await loadLocalArcaContingency(tenantUid);
    return { authorizedCount: 0, remainingCount: cur.length };
  }
  if (activeFlushes.has(tenantUid)) {
    const cur = await loadLocalArcaContingency(tenantUid);
    return { authorizedCount: 0, remainingCount: cur.length };
  }

  activeFlushes.add(tenantUid);
  let authorizedCount = 0;
  try {
    const queue = await loadLocalArcaContingency(tenantUid);
    for (const item of queue) {
      if (!force && item.status === "rejected_afip") continue;
      if (typeof navigator !== "undefined" && !navigator.onLine) break;
      const res = await retryArcaContingencyVoucher({
        tenantUid,
        contingencyId: item.id,
        onAuthorized,
      });
      if (res.ok) {
        authorizedCount += 1;
      } else if (
        typeof navigator !== "undefined" &&
        !navigator.onLine
      ) {
        break;
      }
    }
    const remaining = await loadLocalArcaContingency(tenantUid);
    return { authorizedCount, remainingCount: remaining.length };
  } finally {
    activeFlushes.delete(tenantUid);
  }
}
