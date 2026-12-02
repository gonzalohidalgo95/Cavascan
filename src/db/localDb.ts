/**
 * Local-First IndexedDB Storage Layer (`src/db/localDb.ts`)
 * Provides instant read/write capabilities across all application entities
 * plus a persistent syncQueue store for offline/quota-resilient Firebase sync.
 */

export interface LocalEntityBase {
  id: string;
  updatedAt: string; // ISO timestamp
  deleted?: boolean;
  synced?: boolean; // false if modified locally and pending cloud sync
  [key: string]: unknown;
}

const DB_NAME = "cavascan_local_first_db_v1";
const DB_VERSION = 2;

export const LOCAL_STORES = [
  "wines",
  "suppliers",
  "purchases",
  "supplierPayments",
  "customers",
  "customerDebtMovements",
  "posSales",
  "webOrders",
  "wineLists",
  "publicCatalog",
  "posConfig",
] as const;

export type LocalStoreName = (typeof LOCAL_STORES)[number];

const SYNC_QUEUE_STORE = "syncQueue";
const TENANT_SNAPSHOTS_STORE = "tenantSnapshots";

let openLocalDbPromise: Promise<IDBDatabase> | null = null;

function openLocalDb(): Promise<IDBDatabase> {
  if (openLocalDbPromise) {
    return openLocalDbPromise;
  }
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      openLocalDbPromise = null;
      reject(new Error("IndexedDB no disponible en este entorno"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const storeName of LOCAL_STORES) {
        if (!db.objectStoreNames.contains(storeName)) {
          const store = db.createObjectStore(storeName, { keyPath: "id" });
          store.createIndex("updatedAt", "updatedAt", { unique: false });
          store.createIndex("synced", "synced", { unique: false });
        }
      }
      if (!db.objectStoreNames.contains(SYNC_QUEUE_STORE)) {
        const qStore = db.createObjectStore(SYNC_QUEUE_STORE, { keyPath: "id" });
        qStore.createIndex("tenantUid", "tenantUid", { unique: false });
        qStore.createIndex("createdAt", "createdAt", { unique: false });
      }
      if (!db.objectStoreNames.contains(TENANT_SNAPSHOTS_STORE)) {
        db.createObjectStore(TENANT_SNAPSHOTS_STORE, { keyPath: "key" });
      }
    };
    request.onblocked = () => {
      openLocalDbPromise = null;
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // Ignore close errors
        }
        openLocalDbPromise = null;
      };
      db.onclose = () => {
        openLocalDbPromise = null;
      };
      db.onerror = () => {
        openLocalDbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      openLocalDbPromise = null;
      reject(request.error ?? new Error("Error al abrir base local IndexedDB"));
    };
  });
  openLocalDbPromise = promise;
  return promise;
}

export async function getLocalStoreItems<T extends LocalEntityBase>(
  storeName: LocalStoreName
): Promise<T[]> {
  try {
    const db = await openLocalDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as T[]) || [];
        const active = items.filter((it) => !it.deleted);
        resolve(active);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function getAllLocalStoreItemsRaw<T extends LocalEntityBase>(
  storeName: LocalStoreName
): Promise<T[]> {
  try {
    const db = await openLocalDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as T[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveLocalItem<T extends LocalEntityBase>(
  storeName: LocalStoreName,
  item: Omit<T, "updatedAt" | "synced" | "deleted"> & {
    updatedAt?: string;
    synced?: boolean;
    deleted?: boolean;
  }
): Promise<T> {
  const db = await openLocalDb();
  const nowIso = new Date().toISOString();
  const fullItem = {
    ...item,
    updatedAt: item.updatedAt || nowIso,
    synced: item.synced ?? false,
    deleted: Boolean(item.deleted),
  } as unknown as T;

  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    const req = store.put(fullItem);
    req.onsuccess = () => resolve(fullItem);
    req.onerror = () => reject(req.error);
  });
}

export async function saveLocalItemsBatch<T extends LocalEntityBase>(
  storeName: LocalStoreName,
  items: T[]
): Promise<void> {
  if (items.length === 0) return;
  const db = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function softDeleteLocalItem(
  storeName: LocalStoreName,
  id: string
): Promise<void> {
  const db = await openLocalDb();
  const nowIso = new Date().toISOString();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const existing = getReq.result as LocalEntityBase | undefined;
      if (existing) {
        store.put({
          ...existing,
          deleted: true,
          synced: false,
          updatedAt: nowIso,
        });
      } else {
        store.put({
          id,
          deleted: true,
          synced: false,
          updatedAt: nowIso,
        });
      }
    };
    getReq.onerror = () => reject(getReq.error);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function hardDeleteLocalItem(
  storeName: LocalStoreName,
  id: string
): Promise<void> {
  const db = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function clearLocalStore(storeName: LocalStoreName): Promise<void> {
  const db = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function idbGetTenantSnapshot<T>(
  tenantUid: string,
  slice: string
): Promise<T | null> {
  try {
    const db = await openLocalDb();
    const key = `${tenantUid}::${slice}`;
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(TENANT_SNAPSHOTS_STORE, "readonly");
      const store = tx.objectStore(TENANT_SNAPSHOTS_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const res = req.result as { key: string; value: T } | undefined;
        resolve(res ? res.value : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function idbSaveTenantSnapshot<T>(
  tenantUid: string,
  slice: string,
  value: T
): Promise<void> {
  try {
    const db = await openLocalDb();
    const key = `${tenantUid}::${slice}`;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(TENANT_SNAPSHOTS_STORE, "readwrite");
      const store = tx.objectStore(TENANT_SNAPSHOTS_STORE);
      const req = store.put({ key, value, updatedAt: Date.now() });
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Fallback handled by caller
  }
}

export async function idbGetSyncQueueOps<T extends { tenantUid: string; createdAt: number }>(
  tenantUid: string
): Promise<T[]> {
  try {
    const db = await openLocalDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SYNC_QUEUE_STORE, "readonly");
      const store = tx.objectStore(SYNC_QUEUE_STORE);
      const idx = store.index("tenantUid");
      const req = idx.getAll(IDBKeyRange.only(tenantUid));
      req.onsuccess = () => {
        const rows = ((req.result as T[]) || []).sort((a, b) => a.createdAt - b.createdAt);
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function idbPutSyncQueueOp<T extends { id: string; tenantUid: string }>(
  op: T
): Promise<void> {
  const db = await openLocalDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SYNC_QUEUE_STORE, "readwrite");
    const store = tx.objectStore(SYNC_QUEUE_STORE);
    const req = store.put(op);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function idbDeleteSyncQueueOp(id: string): Promise<void> {
  try {
    const db = await openLocalDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SYNC_QUEUE_STORE, "readwrite");
      const store = tx.objectStore(SYNC_QUEUE_STORE);
      const req = store.delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore
  }
}

const SYNC_META_KEY = "cavascan_last_sync_timestamp_v1";

export function getLastSyncTimestamp(): number {
  if (typeof localStorage === "undefined") return 0;
  try {
    const val = localStorage.getItem(SYNC_META_KEY);
    return val ? Number(val) || 0 : 0;
  } catch {
    return 0;
  }
}

export function setLastSyncTimestamp(ts: number): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(SYNC_META_KEY, String(ts));
  } catch {
    // Ignore
  }
}
