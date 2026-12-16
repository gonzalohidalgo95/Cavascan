import type { EnrichApiResponse, ScanApiResponse, WineItem } from "../types/wine";
import { authFetch } from "./authFetch";
import { normalizeSearchText, normalizeTextKey } from "./storage";

const CACHE_DB_NAME = "cavascan_enrich_cache_db";
const CACHE_DB_VERSION = 1;
const CACHE_STORE_NAME = "enrich_entries";
const SESSION_PREFIX = "cavascan_enrich_v1:";

const POSITIVE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 días para resultados válidos
const NEGATIVE_FAST_TTL_MS = 15 * 60 * 1000; // 15 min para búsquedas automáticas sin resultados
const MAX_CACHE_ENTRIES = 500;
const MAX_CACHED_IMAGE_CHARS = 160_000;

export interface CachedEnrichData extends EnrichApiResponse {
  cachedImageUrl?: string;
  cachedImageDataUrl?: string;
  fromCache?: boolean;
}

interface StoredEnrichRecord {
  cacheKey: string;
  payload: EnrichApiResponse;
  cachedImageUrl?: string;
  cachedImageDataUrl?: string;
  hasMatches: boolean;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

export interface EnrichRequestParams {
  query?: string;
  nombre?: string;
  bodega?: string;
  varietal?: string;
  region?: string;
  strictFilters?: { varietal?: boolean; region?: boolean };
  fast?: boolean;
  allowAiFallback?: boolean;
}

const memoryCache = new Map<string, StoredEnrichRecord>();
let dbPromise: Promise<IDBDatabase> | null = null;

function openCacheDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB no disponible"));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(CACHE_STORE_NAME)) {
          const store = db.createObjectStore(CACHE_STORE_NAME, {
            keyPath: "cacheKey",
          });
          store.createIndex("updatedAt", "updatedAt", { unique: false });
          store.createIndex("expiresAt", "expiresAt", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error ?? new Error("No se pudo abrir la caché local"));
      };
    } catch (err) {
      dbPromise = null;
      reject(err);
    }
  });

  return dbPromise;
}

function stripWineryWords(val: string): string {
  return normalizeSearchText(val)
    .replace(/\b(bodega|bodegas|finca|vina|vinos|estancia|casa)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildEnrichCacheKeys(params: EnrichRequestParams): {
  primaryKey: string;
  identityKey: string | null;
} {
  const bodegaNorm = stripWineryWords(params.bodega || "");
  const nombreNorm = normalizeSearchText(params.nombre || "");
  const varietalNorm = normalizeSearchText(params.varietal || "");
  const regionNorm = normalizeSearchText(params.region || "");
  const queryNorm = normalizeSearchText(params.query || "");
  const strictV = params.strictFilters?.varietal ? "1" : "0";
  const strictR = params.strictFilters?.region ? "1" : "0";

  const primaryKey = nombreNorm
    ? `wine|b:${bodegaNorm}|n:${nombreNorm}|v:${varietalNorm}|r:${regionNorm}|sv:${strictV}|sr:${strictR}`
    : `query|b:${bodegaNorm}|v:${varietalNorm}|r:${regionNorm}|q:${queryNorm}|sv:${strictV}|sr:${strictR}`;

  // Secondary key ignoring region variance when region isn't strictly filtered,
  // so two scans of the same bottle (with/without region OCR) share the cache hit.
  const identityKey =
    nombreNorm && !params.strictFilters?.varietal && !params.strictFilters?.region
      ? `id|b:${bodegaNorm}|n:${nombreNorm}|v:${varietalNorm}`
      : null;

  return { primaryKey, identityKey };
}

function isRecordValid(
  rec: StoredEnrichRecord | null | undefined,
  requirePositiveMatches: boolean
): boolean {
  if (!rec) return false;
  if (Date.now() > rec.expiresAt) return false;
  if (requirePositiveMatches && !rec.hasMatches) return false;
  return true;
}

function readFromSessionStorage(key: string): StoredEnrichRecord | null {
  if (typeof sessionStorage === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(`${SESSION_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredEnrichRecord;
    if (!parsed || typeof parsed.expiresAt !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeToSessionStorage(key: string, record: StoredEnrichRecord): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    // Store lightweight metadata in sessionStorage (skip large base64 image in sessionStorage to stay well below quota)
    const lightRecord: StoredEnrichRecord = {
      ...record,
      cachedImageDataUrl: undefined,
    };
    sessionStorage.setItem(`${SESSION_PREFIX}${key}`, JSON.stringify(lightRecord));
  } catch {
    // Ignore sessionStorage quota overflow gracefully
  }
}

async function readFromIndexedDb(key: string): Promise<StoredEnrichRecord | null> {
  try {
    const db = await openCacheDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(CACHE_STORE_NAME, "readonly");
      const store = tx.objectStore(CACHE_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as StoredEnrichRecord) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function pruneIndexedDbIfNeeded(db: IDBDatabase): Promise<void> {
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(CACHE_STORE_NAME, "readwrite");
      const store = tx.objectStore(CACHE_STORE_NAME);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const total = countReq.result || 0;
        if (total <= MAX_CACHE_ENTRIES) {
          resolve();
          return;
        }
        const toDelete = total - MAX_CACHE_ENTRIES + 25;
        let deleted = 0;
        const idx = store.index("updatedAt");
        const cursorReq = idx.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || deleted >= toDelete) {
            resolve();
            return;
          }
          cursor.delete();
          deleted += 1;
          cursor.continue();
        };
        cursorReq.onerror = () => resolve();
      };
      countReq.onerror = () => resolve();
    });
  } catch {
    // Ignore prune errors
  }
}

async function writeToIndexedDb(record: StoredEnrichRecord): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(CACHE_STORE_NAME, "readwrite");
      const store = tx.objectStore(CACHE_STORE_NAME);
      const req = store.put(record);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    });
    void pruneIndexedDbIfNeeded(db);
  } catch {
    // Fallback already handled via memory + sessionStorage
  }
}

function deleteFromCaches(key: string): void {
  memoryCache.delete(key);
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.removeItem(`${SESSION_PREFIX}${key}`);
    } catch {
      // Ignore
    }
  }
  void openCacheDb()
    .then((db) => {
      const tx = db.transaction(CACHE_STORE_NAME, "readwrite");
      tx.objectStore(CACHE_STORE_NAME).delete(key);
    })
    .catch(() => {});
}

export async function getCachedEnrichResult(
  params: EnrichRequestParams
): Promise<CachedEnrichData | null> {
  const { primaryKey, identityKey } = buildEnrichCacheKeys(params);
  const candidateKeys = identityKey && identityKey !== primaryKey
    ? [primaryKey, identityKey]
    : [primaryKey];

  // For manual interactive lookups (fast !== true), only use cache hits that have real matches
  const requirePositiveMatches = !params.fast;

  for (const key of candidateKeys) {
    const mem = memoryCache.get(key);
    if (mem) {
      if (isRecordValid(mem, requirePositiveMatches)) {
        return {
          ...mem.payload,
          cachedImageUrl: mem.cachedImageUrl,
          cachedImageDataUrl: mem.cachedImageDataUrl,
          fromCache: true,
        };
      }
      if (Date.now() > mem.expiresAt) {
        deleteFromCaches(key);
      }
    }

    const idbRec = await readFromIndexedDb(key);
    if (idbRec) {
      if (isRecordValid(idbRec, requirePositiveMatches)) {
        memoryCache.set(key, idbRec);
        return {
          ...idbRec.payload,
          cachedImageUrl: idbRec.cachedImageUrl,
          cachedImageDataUrl: idbRec.cachedImageDataUrl,
          fromCache: true,
        };
      }
      if (Date.now() > idbRec.expiresAt) {
        deleteFromCaches(key);
      }
    }

    const sessRec = readFromSessionStorage(key);
    if (sessRec) {
      if (isRecordValid(sessRec, requirePositiveMatches)) {
        memoryCache.set(key, sessRec);
        return {
          ...sessRec.payload,
          cachedImageUrl: sessRec.cachedImageUrl,
          cachedImageDataUrl: sessRec.cachedImageDataUrl,
          fromCache: true,
        };
      }
      if (Date.now() > sessRec.expiresAt) {
        deleteFromCaches(key);
      }
    }
  }

  return null;
}

export async function saveEnrichResultToCache(
  params: EnrichRequestParams,
  payload: EnrichApiResponse,
  imageCache?: { imageUrl?: string; imageDataUrl?: string }
): Promise<void> {
  const hasMatches = Array.isArray(payload.matches) && payload.matches.length > 0;
  // Never persist empty results from manual searches; for fast background scans keep a brief 15m TTL
  if (!hasMatches && !params.fast) return;

  const { primaryKey, identityKey } = buildEnrichCacheKeys(params);
  const now = Date.now();
  const ttl = hasMatches ? POSITIVE_TTL_MS : NEGATIVE_FAST_TTL_MS;

  const safeImageDataUrl =
    imageCache?.imageDataUrl && imageCache.imageDataUrl.length <= MAX_CACHED_IMAGE_CHARS
      ? imageCache.imageDataUrl
      : undefined;

  const keysToWrite =
    hasMatches && identityKey && identityKey !== primaryKey
      ? [primaryKey, identityKey]
      : [primaryKey];

  for (const key of keysToWrite) {
    const existing = memoryCache.get(key) ?? (await readFromIndexedDb(key));
    const record: StoredEnrichRecord = {
      cacheKey: key,
      payload,
      cachedImageUrl: imageCache?.imageUrl || existing?.cachedImageUrl,
      cachedImageDataUrl: safeImageDataUrl || existing?.cachedImageDataUrl,
      hasMatches,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      expiresAt: now + ttl,
    };

    if (memoryCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = memoryCache.keys().next().value;
      if (oldest) memoryCache.delete(oldest);
    }
    memoryCache.set(key, record);
    writeToSessionStorage(key, record);
    await writeToIndexedDb(record);
  }
}

export async function attachCachedImageToEnrichCache(
  params: EnrichRequestParams,
  imageUrl: string,
  imageDataUrl: string
): Promise<void> {
  if (!imageUrl || !imageDataUrl || imageDataUrl.length > MAX_CACHED_IMAGE_CHARS) return;
  const { primaryKey, identityKey } = buildEnrichCacheKeys(params);
  const keys =
    identityKey && identityKey !== primaryKey ? [primaryKey, identityKey] : [primaryKey];

  for (const key of keys) {
    const existing = memoryCache.get(key) ?? (await readFromIndexedDb(key));
    if (!existing) continue;
    const updated: StoredEnrichRecord = {
      ...existing,
      cachedImageUrl: imageUrl,
      cachedImageDataUrl: imageDataUrl,
      updatedAt: Date.now(),
    };
    memoryCache.set(key, updated);
    await writeToIndexedDb(updated);
  }
}

export async function fetchEnrichWithCache(
  params: EnrichRequestParams,
  options: {
    bypassCache?: boolean;
    signal?: AbortSignal;
  } = {}
): Promise<CachedEnrichData> {
  if (!options.bypassCache) {
    const cached = await getCachedEnrichResult(params);
    if (cached) {
      return cached;
    }
  }

  const res = await authFetch("/api/wine/enrich", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: options.signal,
    body: JSON.stringify({
      query: params.query,
      nombre: params.nombre ?? "",
      bodega: params.bodega ?? "",
      varietal: params.varietal ?? "",
      region: params.region ?? "",
      strictFilters: params.strictFilters,
      fast: Boolean(params.fast),
      allowAiFallback: params.allowAiFallback,
    }),
  });

  const data = (await res.json()) as Partial<EnrichApiResponse> & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || "Error al consultar referencias online.");
  }

  const normalizedResponse: EnrichApiResponse = {
    query: String(data.query || params.query || ""),
    matches: Array.isArray(data.matches) ? data.matches : [],
    bestMatch: data.bestMatch ?? data.matches?.[0] ?? null,
    unavailableSources: Array.isArray(data.unavailableSources)
      ? data.unavailableSources
      : [],
  };

  await saveEnrichResultToCache(params, normalizedResponse);
  return normalizedResponse;
}

/**
 * Checks if another product already saved in the local inventory matches the exact wine
 * and already holds store pricing/image data, avoiding any server or AI call.
 */
export function findEnrichedMatchInInventory(
  incoming: Pick<WineItem, "nombre" | "bodega" | "varietal" | "tipo">,
  existingWines: WineItem[]
): WineItem | null {
  const n2 = normalizeTextKey(incoming.nombre);
  if (!n2) return null;
  const b2 = normalizeTextKey(stripWineryWords(incoming.bodega));
  const v2 = normalizeTextKey(incoming.varietal);

  for (const w of existingWines) {
    if (w.tipo !== incoming.tipo) continue;
    if (!w.enriched && w.precio === null && !w.storeImageDataUrl) continue;

    const n1 = normalizeTextKey(w.nombre);
    if (!n1 || n1 !== n2) continue;

    const b1 = normalizeTextKey(stripWineryWords(w.bodega));
    if (b1 && b2 && b1 !== b2) continue;

    const v1 = normalizeTextKey(w.varietal);
    if (v1 && v2 && v1 !== v2) continue;

    if (w.precio !== null || w.storeImageDataUrl || w.productoUrl) {
      return w;
    }
  }

  return null;
}

const SCAN_SESSION_PREFIX = "cavascan_scan_v1:";
const SCAN_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const scanMemoryCache = new Map<string, { expiresAt: number; payload: ScanApiResponse }>();

async function computeImageHash(dataUrl: string): Promise<string> {
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const bytes = new TextEncoder().encode(dataUrl);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(digest))
        .slice(0, 16)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
  } catch {
    // Fallback below
  }
  // Fast deterministic 64-bit-ish hash fallback
  let h1 = 2166136261;
  let h2 = 2166136261;
  const step = Math.max(1, Math.floor(dataUrl.length / 2048));
  for (let i = 0; i < dataUrl.length; i += step) {
    const ch = dataUrl.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 16777619);
    h2 ^= ch + (i & 255);
    h2 = Math.imul(h2, 16777619);
  }
  return `${dataUrl.length}_${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

export async function getCachedScanByImage(
  dataUrl: string
): Promise<ScanApiResponse | null> {
  if (!dataUrl) return null;
  const key = await computeImageHash(dataUrl);
  const mem = scanMemoryCache.get(key);
  if (mem && Date.now() < mem.expiresAt) {
    return mem.payload;
  }
  if (typeof sessionStorage !== "undefined") {
    try {
      const raw = sessionStorage.getItem(`${SCAN_SESSION_PREFIX}${key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { expiresAt: number; payload: ScanApiResponse };
        if (parsed && Date.now() < parsed.expiresAt && parsed.payload?.isWineLabel) {
          scanMemoryCache.set(key, parsed);
          return parsed.payload;
        }
        sessionStorage.removeItem(`${SCAN_SESSION_PREFIX}${key}`);
      }
    } catch {
      // Ignore storage error
    }
  }
  return null;
}

export async function saveScanToCache(
  dataUrl: string,
  payload: ScanApiResponse
): Promise<void> {
  if (!dataUrl || !payload.isWineLabel || !payload.wine) return;
  const key = await computeImageHash(dataUrl);
  const entry = { expiresAt: Date.now() + SCAN_CACHE_TTL_MS, payload };
  if (scanMemoryCache.size >= 150) {
    const oldest = scanMemoryCache.keys().next().value;
    if (oldest) scanMemoryCache.delete(oldest);
  }
  scanMemoryCache.set(key, entry);
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.setItem(`${SCAN_SESSION_PREFIX}${key}`, JSON.stringify(entry));
    } catch {
      // Ignore sessionStorage quota overflow
    }
  }
}

export async function cleanupExpiredEnrichCache(): Promise<{
  removedExpired: number;
  removedOverflow: number;
  removedSession: number;
}> {
  const now = Date.now();
  let removedExpired = 0;
  let removedOverflow = 0;
  let removedSession = 0;

  for (const [key, rec] of memoryCache.entries()) {
    if (now > rec.expiresAt) {
      memoryCache.delete(key);
    }
  }
  for (const [key, rec] of scanMemoryCache.entries()) {
    if (now >= rec.expiresAt) {
      scanMemoryCache.delete(key);
    }
  }

  if (typeof sessionStorage !== "undefined") {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < sessionStorage.length; i += 1) {
        const storageKey = sessionStorage.key(i);
        if (!storageKey) continue;
        if (
          !storageKey.startsWith(SESSION_PREFIX) &&
          !storageKey.startsWith(SCAN_SESSION_PREFIX)
        ) {
          continue;
        }
        try {
          const raw = sessionStorage.getItem(storageKey);
          const parsed = raw ? (JSON.parse(raw) as { expiresAt?: number }) : null;
          if (!parsed || typeof parsed.expiresAt !== "number" || now >= parsed.expiresAt) {
            keysToRemove.push(storageKey);
          }
        } catch {
          keysToRemove.push(storageKey);
        }
      }
      for (const k of keysToRemove) {
        sessionStorage.removeItem(k);
        removedSession += 1;
      }
    } catch {
      // Ignore sessionStorage errors
    }
  }

  try {
    const db = await openCacheDb();
    removedExpired = await new Promise<number>((resolve) => {
      const tx = db.transaction(CACHE_STORE_NAME, "readwrite");
      const store = tx.objectStore(CACHE_STORE_NAME);
      const index = store.index("expiresAt");
      const range = IDBKeyRange.upperBound(now);
      const cursorReq = index.openCursor(range);
      let count = 0;
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) {
          resolve(count);
          return;
        }
        cursor.delete();
        count += 1;
        cursor.continue();
      };
      cursorReq.onerror = () => resolve(count);
    });

    removedOverflow = await new Promise<number>((resolve) => {
      const tx = db.transaction(CACHE_STORE_NAME, "readwrite");
      const store = tx.objectStore(CACHE_STORE_NAME);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const total = countReq.result || 0;
        if (total <= MAX_CACHE_ENTRIES) {
          resolve(0);
          return;
        }
        const toDelete = total - MAX_CACHE_ENTRIES;
        let deleted = 0;
        const idx = store.index("updatedAt");
        const cursorReq = idx.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || deleted >= toDelete) {
            resolve(deleted);
            return;
          }
          cursor.delete();
          deleted += 1;
          cursor.continue();
        };
        cursorReq.onerror = () => resolve(deleted);
      };
      countReq.onerror = () => resolve(0);
    });
  } catch {
    // Ignore IndexedDB unavailability
  }

  return { removedExpired, removedOverflow, removedSession };
}

export async function clearAllEnrichCache(): Promise<void> {
  memoryCache.clear();
  scanMemoryCache.clear();

  if (typeof sessionStorage !== "undefined") {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < sessionStorage.length; i += 1) {
        const k = sessionStorage.key(i);
        if (k && (k.startsWith(SESSION_PREFIX) || k.startsWith(SCAN_SESSION_PREFIX))) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        sessionStorage.removeItem(k);
      }
    } catch {
      // Ignore
    }
  }

  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(CACHE_STORE_NAME, "readwrite");
      const store = tx.objectStore(CACHE_STORE_NAME);
      const req = store.clear();
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

