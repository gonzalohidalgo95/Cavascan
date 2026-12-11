import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  Timestamp,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "./firebase";
import { compressDataUrlForFirestore } from "./firestoreStore";
import { normalizeBarcode } from "./barcodeUtils";
import {
  appendWinePriceHistoryIfChanged,
  inferBeverageCategory,
  type WineCategory,
  type WineItem,
} from "../types/wine";

export type GlobalCatalogSourceType =
  | "super_admin"
  | "collaborative_import"
  | "collaborative_manual";

export interface GlobalCatalogProduct {
  id: string;
  dedupeKey: string;
  nombre: string;
  bodega: string;
  bodegaNorm: string;
  varietal: string;
  tipo: WineCategory;
  cosecha: string;
  region: string;
  volumen: string;
  codigoBarra: string;
  codigoBarraCaja: string;
  unidadesPorCaja: number;
  imageDataUrl: string;
  imageUrl: string;
  precioReferencia: number | null;
  precioSugeridoBodega: number | null;
  searchTokens: string[];
  sourceType: GlobalCatalogSourceType;
  verifiedBySuperAdmin: boolean;
  updatedByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface GlobalCatalogWinerySummary {
  bodega: string;
  bodegaNorm: string;
  count: number;
}

export interface GlobalCatalogCandidateInput {
  nombre: string;
  bodega?: string;
  varietal?: string;
  tipo?: WineCategory;
  cosecha?: string;
  region?: string;
  volumen?: string;
  codigoBarra?: string;
  codigoBarraCaja?: string;
  unidadesPorCaja?: number;
  imageDataUrl?: string;
  imageUrl?: string;
  precioReferencia?: number | null;
  precioSugeridoBodega?: number | null;
}

const lookupCache = new Map<string, GlobalCatalogProduct | null>();
let cachedWineriesList: { ts: number; items: GlobalCatalogWinerySummary[] } | null = null;

function clampStr(val: unknown, maxLen: number): string {
  if (typeof val !== "string") return "";
  return val.trim().slice(0, maxLen);
}

function clampPositiveMoneyOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0 || num > 1_000_000_000) return null;
  return Math.round(num * 100) / 100;
}

export function normalizeGlobalText(value: string | undefined | null): string {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normalizeVolumeKey(
  value: string | undefined | null,
  fallbackKey = "750ml"
): string {
  let clean = (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  if (!clean) return fallbackKey;
  // Strip pack prefixes like "6 x 750 cc" or "12x750ml"
  clean = clean.replace(/^\d+\s*[x*]\s*/i, "");
  clean = clean.replace(/\s+/g, "");
  if (!clean) return fallbackKey;
  if (clean === "0.75l" || clean === "0,75l" || clean === "750cc" || clean === "750") return "750ml";
  if (clean === "1.5l" || clean === "1,5l" || clean === "1500cc" || clean === "1500") return "1500ml";
  if (clean === "1l" || clean === "1000cc" || clean === "1000") return "1000ml";
  if (clean === "375cc" || clean === "375") return "375ml";
  if (clean === "500cc" || clean === "500") return "500ml";
  if (clean === "700cc" || clean === "700") return "700ml";
  return clean.replace(/[^a-z0-9]/g, "") || fallbackKey;
}

const DUP_STOP_WORDS = new Set([
  "100",
  "vino",
  "vinos",
  "bodega",
  "linea",
  "de",
  "del",
  "la",
  "el",
  "los",
  "las",
  "con",
  "para",
  "por",
  "en",
  "y",
]);

const DUP_STRICT_MODIFIER_REGEXES: Array<[string, RegExp]> = [
  ["gran_reserva", /\bgran\s+reserva\b/],
  ["reserva", /\breserva\b/],
  ["roble", /\broble\b/],
  ["dulce", /\bdulce\b/],
  ["tardio", /\btardi[oa]\b/],
  ["naranjo", /\bnaranj[oa]\b/],
  ["rosado", /\b(rosado|rose)\b/],
  ["estuche", /\b(estuche|pack|combo|box)\b/],
  ["blend", /\b(blend|corte|assemblage)\b/],
  ["brut_nature", /\bbrut\s+nature\b/],
  ["extra_brut", /\bextra\s+brut\b/],
  ["demi_sec", /\bdemi\s+sec\b/],
  ["sin_alcohol", /\b(sin\s+alcohol|0\s*%|0\.0)\b/],
];

function extractStrictModifiers(text: string): string {
  const norm = normalizeGlobalText(text);
  const found: string[] = [];
  for (const [key, regex] of DUP_STRICT_MODIFIER_REGEXES) {
    if (key === "reserva" && found.includes("gran_reserva")) continue;
    if (key === "brut_nature" && found.includes("extra_brut")) continue;
    if (regex.test(norm)) found.push(key);
  }
  return found.sort().join("|");
}

function tokenizeIdentityWords(text: string): string[] {
  return normalizeGlobalText(text)
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !DUP_STOP_WORDS.has(w));
}

function stripWineryFromNameTokens(
  name: string | undefined,
  bodega: string | undefined
): string[] {
  const bodegaSet = new Set(tokenizeIdentityWords(bodega || ""));
  const tokens = tokenizeIdentityWords(name || "").filter((t) => !bodegaSet.has(t));
  return tokens.length > 0 ? tokens : tokenizeIdentityWords(name || "");
}

function haveCompatibleCategories(
  catA: string | undefined,
  catB: string | undefined
): boolean {
  const a = normalizeGlobalText(catA);
  const b = normalizeGlobalText(catB);
  if (!a || !b || a === "otro" || b === "otro") return true;
  return a === b;
}

export function buildGlobalDedupeKey(input: {
  nombre?: string;
  bodega?: string;
  varietal?: string;
  volumen?: string;
}): string {
  const bodegaNorm = normalizeGlobalText(input.bodega).replace(/\s+/g, "_");
  const nombreNorm = normalizeGlobalText(input.nombre).replace(/\s+/g, "_");
  const varietalNorm = normalizeGlobalText(input.varietal).replace(/\s+/g, "_");
  const volNorm = normalizeVolumeKey(input.volumen);
  const raw = `${bodegaNorm}|${nombreNorm}|${varietalNorm}|${volNorm}`;
  return raw.slice(0, 220);
}

function stableHexHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= code + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

export function buildGlobalCatalogProductId(input: {
  nombre?: string;
  bodega?: string;
  varietal?: string;
  volumen?: string;
  codigoBarra?: string;
}): string {
  const cleanBarcode = normalizeBarcode(input.codigoBarra || "");
  if (cleanBarcode.length >= 6 && /^[a-zA-Z0-9_\-]+$/.test(cleanBarcode)) {
    return `gc_ean_${cleanBarcode}`.slice(0, 128);
  }
  const key = buildGlobalDedupeKey(input);
  const slug = normalizeGlobalText(`${input.bodega || ""}_${input.nombre || ""}`)
    .replace(/\s+/g, "_")
    .slice(0, 48);
  const hash = stableHexHash(key);
  const id = `gc_${slug || "item"}_${hash}`.replace(/[^a-zA-Z0-9_\-]+/g, "_");
  return id.slice(0, 128);
}

export function buildGlobalSearchTokens(fields: {
  nombre?: string;
  bodega?: string;
  varietal?: string;
  tipo?: string;
  codigoBarra?: string;
}): string[] {
  const tokens = new Set<string>();
  const addWord = (word: string, withPrefixes: boolean) => {
    const w = word.trim();
    if (w.length < 2) return;
    tokens.add(w.slice(0, 64));
    if (withPrefixes && w.length >= 4) {
      tokens.add(w.slice(0, 3));
      if (w.length >= 5) tokens.add(w.slice(0, 4));
      if (w.length >= 6) tokens.add(w.slice(0, 5));
    }
  };

  const primaryWords = normalizeGlobalText(
    `${fields.bodega || ""} ${fields.nombre || ""} ${fields.varietal || ""}`
  ).split(/\s+/);
  for (const w of primaryWords) {
    addWord(w, true);
  }

  for (const w of normalizeGlobalText(fields.tipo || "").split(/\s+/)) {
    addWord(w, false);
  }

  const barcode = normalizeBarcode(fields.codigoBarra || "").toLowerCase();
  if (barcode.length >= 4) {
    tokens.add(barcode.slice(0, 64));
  }

  return Array.from(tokens).slice(0, 40);
}

function extractSupplierCodeFromNotas(notas: string | undefined): string {
  const m = (notas || "").match(/Cód\.\s*Prov:\s*([a-zA-Z0-9._\-/]+)/i);
  return m?.[1]?.trim().toLowerCase() || "";
}

export function findStrictInventoryDuplicate(
  candidate: {
    nombre?: string;
    bodega?: string;
    varietal?: string;
    tipo?: string;
    volumen?: string;
    codigoBarra?: string;
    codigoProveedor?: string;
  },
  existingWines: WineItem[]
): WineItem | null {
  const candBarcode = normalizeBarcode(candidate.codigoBarra || "").toLowerCase();
  if (candBarcode.length >= 4) {
    const byBarcode = existingWines.find((w) => {
      const unitCode = normalizeBarcode(w.codigoBarra || "").toLowerCase();
      const boxCode = normalizeBarcode(w.codigoBarraCaja || "").toLowerCase();
      return (unitCode && unitCode === candBarcode) || (boxCode && boxCode === candBarcode);
    });
    if (byBarcode) return byBarcode;
  }

  const candProvCode = (candidate.codigoProveedor || "").trim().toLowerCase();
  const candName = normalizeGlobalText(candidate.nombre);
  if (!candName) return null;
  const candBodega = normalizeGlobalText(candidate.bodega);
  const candVarietal = normalizeGlobalText(candidate.varietal);
  const candTipoNorm = normalizeGlobalText(candidate.tipo);
  const isWineType =
    !candTipoNorm ||
    ["tinto", "blanco", "rosado", "espumante", "dulce", "vermut"].includes(candTipoNorm);
  const fallbackVolKey = isWineType ? "750ml" : "unidad";
  const candVol = normalizeVolumeKey(candidate.volumen, fallbackVolKey);
  const candMod = extractStrictModifiers(
    `${candidate.nombre || ""} ${candidate.varietal || ""}`
  );
  const candNameTokens = stripWineryFromNameTokens(candidate.nombre, candidate.bodega);
  const candAllTokens = Array.from(
    new Set(
      tokenizeIdentityWords(
        `${candidate.bodega || ""} ${candidate.nombre || ""} ${candidate.varietal || ""}`
      )
    )
  );
  const candAllSet = new Set(candAllTokens);

  for (const w of existingWines) {
    const wName = normalizeGlobalText(w.nombre);
    if (!wName) continue;

    if (!haveCompatibleCategories(candidate.tipo, w.tipo)) continue;

    // Distinct internal supplier SKUs on otherwise similar POS rows mean distinct SKUs
    const wProvCode = extractSupplierCodeFromNotas(w.notas);
    if (candProvCode && wProvCode) {
      if (candProvCode === wProvCode && normalizeVolumeKey(w.volumen, fallbackVolKey) === candVol) {
        return w;
      }
      if (candProvCode !== wProvCode) {
        continue;
      }
    }

    const wVol = normalizeVolumeKey(w.volumen, fallbackVolKey);
    if (candVol !== wVol) continue;

    const wMod = extractStrictModifiers(`${w.nombre || ""} ${w.varietal || ""}`);
    if (candMod !== wMod) continue;

    const wBodega = normalizeGlobalText(w.bodega);
    const wVarietal = normalizeGlobalText(w.varietal);

    // 1. Direct normalized name match
    if (wName === candName) {
      if (candBodega && wBodega && candBodega !== wBodega) {
        // Still allow match if full token sets agree strongly (e.g. distributor vs winery name)
        const wAllSet = new Set(
          tokenizeIdentityWords(`${w.bodega || ""} ${w.nombre || ""} ${w.varietal || ""}`)
        );
        const coreTokensMatch = candNameTokens.every((t) => wAllSet.has(t));
        if (!coreTokensMatch) continue;
      }
      if (candVarietal && wVarietal && candVarietal !== wVarietal) {
        const varTokensA = new Set(tokenizeIdentityWords(candVarietal));
        const varTokensB = new Set(tokenizeIdentityWords(wVarietal));
        const varOverlap =
          Array.from(varTokensA).some((t) => varTokensB.has(t)) ||
          candVarietal.includes(wVarietal) ||
          wVarietal.includes(candVarietal);
        if (!varOverlap) continue;
      }
      return w;
    }

    // 2. Resilient token/signature match across OCR runs (handles winery prefix added/dropped or "100%" variations)
    const wNameTokens = stripWineryFromNameTokens(w.nombre, w.bodega);
    if (candNameTokens.length === 0 || wNameTokens.length === 0) continue;
    // Prevent aggressive clustering of short single-word POS items from non-wine apps
    if (!isWineType && (candNameTokens.length < 2 || wNameTokens.length < 2)) continue;

    const wAllTokens = Array.from(
      new Set(tokenizeIdentityWords(`${w.bodega || ""} ${w.nombre || ""} ${w.varietal || ""}`))
    );
    const wAllSet = new Set(wAllTokens);

    const sameStrippedNameTokens =
      candNameTokens.length === wNameTokens.length &&
      candNameTokens.every((t) => wNameTokens.includes(t));

    if (sameStrippedNameTokens) {
      // If both have distinct bodega and neither appears in the other's tokens, keep separate
      if (
        candBodega &&
        wBodega &&
        candBodega !== wBodega &&
        !candAllSet.has(wBodega.split(" ")[0] || "") &&
        !wAllSet.has(candBodega.split(" ")[0] || "")
      ) {
        // Allow match if stripped name already has >= 2 specific tokens (e.g. distributor vs winery)
        if (candNameTokens.length < 2) continue;
      }
      return w;
    }

    // Check subset equivalence: every core name token of A appears in all-tokens of B and vice versa
    const candCoveredByW = candNameTokens.every((t) => wAllSet.has(t));
    const wCoveredByCand = wNameTokens.every((t) => candAllSet.has(t));
    if (candCoveredByW && wCoveredByCand) {
      const intersection = candAllTokens.filter((t) => wAllSet.has(t)).length;
      const union = new Set([...candAllTokens, ...wAllTokens]).size;
      const jaccard = union > 0 ? intersection / union : 0;
      if (jaccard >= 0.72) {
        return w;
      }
    }
  }

  return null;
}

function docToGlobalProduct(
  docId: string,
  data: Record<string, unknown>
): GlobalCatalogProduct {
  const createdRaw = data.createdAt as { toDate?: () => Date } | string | undefined;
  const updatedRaw = data.updatedAt as { toDate?: () => Date } | string | undefined;
  const toIso = (val: typeof createdRaw, fallback: string) => {
    if (val && typeof val === "object" && typeof val.toDate === "function") {
      return val.toDate().toISOString();
    }
    if (typeof val === "string" && val.trim()) return val;
    return fallback;
  };
  const nowIso = new Date().toISOString();
  const createdAt = toIso(createdRaw, nowIso);
  const updatedAt = toIso(updatedRaw, createdAt);
  const nombre = clampStr(data.nombre, 200) || "Producto";
  const bodega = clampStr(data.bodega, 150);
  const varietal = clampStr(data.varietal, 120);
  const tipo = inferBeverageCategory(
    clampStr(data.tipo, 40),
    `${nombre} ${varietal} ${bodega}`
  );
  const sourceTypeRaw = String(data.sourceType || "collaborative_import");
  const sourceType: GlobalCatalogSourceType =
    sourceTypeRaw === "super_admin" ||
    sourceTypeRaw === "collaborative_manual" ||
    sourceTypeRaw === "collaborative_import"
      ? sourceTypeRaw
      : "collaborative_import";

  return {
    id: String(data.id || docId),
    dedupeKey: clampStr(data.dedupeKey, 240),
    nombre,
    bodega,
    bodegaNorm: clampStr(data.bodegaNorm, 150) || normalizeGlobalText(bodega),
    varietal,
    tipo,
    cosecha: clampStr(data.cosecha, 32),
    region: clampStr(data.region, 150),
    volumen: clampStr(data.volumen, 40) || "750 ml",
    codigoBarra: clampStr(data.codigoBarra, 64),
    codigoBarraCaja: clampStr(data.codigoBarraCaja, 64),
    unidadesPorCaja: Math.min(
      10_000,
      Math.max(1, Math.round(Number(data.unidadesPorCaja) || 6))
    ),
    imageDataUrl: typeof data.imageDataUrl === "string" ? data.imageDataUrl : "",
    imageUrl: clampStr(data.imageUrl, 1000),
    precioReferencia: clampPositiveMoneyOrNull(data.precioReferencia),
    precioSugeridoBodega: clampPositiveMoneyOrNull(data.precioSugeridoBodega),
    searchTokens: Array.isArray(data.searchTokens)
      ? data.searchTokens.map((t) => String(t)).slice(0, 40)
      : [],
    sourceType,
    verifiedBySuperAdmin: Boolean(data.verifiedBySuperAdmin),
    updatedByUid: clampStr(data.updatedByUid, 128),
    createdAt,
    updatedAt,
  };
}

export async function findGlobalMatchForCandidate(candidate: {
  nombre?: string;
  bodega?: string;
  varietal?: string;
  volumen?: string;
  codigoBarra?: string;
}): Promise<GlobalCatalogProduct | null> {
  const cleanBarcode = normalizeBarcode(candidate.codigoBarra || "");
  if (cleanBarcode.length >= 4) {
    const cacheKey = `bc:${cleanBarcode}`;
    if (lookupCache.has(cacheKey)) {
      return lookupCache.get(cacheKey) ?? null;
    }
    try {
      const qBc = query(
        collection(db, "globalCatalog"),
        where("codigoBarra", "==", cleanBarcode),
        limit(1)
      );
      const snap = await getDocs(qBc);
      if (!snap.empty) {
        const d = snap.docs[0];
        const prod = docToGlobalProduct(d.id, d.data() as Record<string, unknown>);
        lookupCache.set(cacheKey, prod);
        return prod;
      }
      lookupCache.set(cacheKey, null);
    } catch {
      // Fall back to dedupeKey lookup or graceful miss
    }
  }

  const dedupeKey = buildGlobalDedupeKey(candidate);
  if (!candidate.nombre?.trim()) return null;
  const dkCache = `dk:${dedupeKey}`;
  if (lookupCache.has(dkCache)) {
    return lookupCache.get(dkCache) ?? null;
  }

  try {
    const qDk = query(
      collection(db, "globalCatalog"),
      where("dedupeKey", "==", dedupeKey),
      limit(1)
    );
    const snap = await getDocs(qDk);
    if (!snap.empty) {
      const d = snap.docs[0];
      const prod = docToGlobalProduct(d.id, d.data() as Record<string, unknown>);
      lookupCache.set(dkCache, prod);
      return prod;
    }
    lookupCache.set(dkCache, null);
  } catch {
    // Offline / quota fallback: return null gracefully
  }

  return null;
}

const GLOBAL_CATALOG_IDB_NAME = "cavascan_global_catalog_idb_v1";
const GLOBAL_CATALOG_IDB_VERSION = 1;
const GLOBAL_CATALOG_PAGE_SIZE = 400;
const GLOBAL_CATALOG_DELTA_TTL_MS = 90_000;

let cachedCatalogList: { ts: number; items: GlobalCatalogProduct[] } | null = null;
let cachedLastUpdatedIso = "";
let cachedHasMore = false;
let cachedLastDeltaCheckTs = 0;
let lastPagedCursorSnap: QueryDocumentSnapshot | null = null;
let cachedSyncSource: "memory" | "indexeddb" | "delta" | "network" = "network";

function openGlobalCatalogIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(GLOBAL_CATALOG_IDB_NAME, GLOBAL_CATALOG_IDB_VERSION);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains("catalog_snapshots")) {
        idb.createObjectStore("catalog_snapshots", { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IDB open failed"));
  });
}

interface StoredGlobalCatalogSnapshot {
  key: string;
  items: GlobalCatalogProduct[];
  lastUpdatedIso: string;
  hasMore: boolean;
  savedAt: number;
}

async function readGlobalCatalogSnapshotFromIdb(): Promise<StoredGlobalCatalogSnapshot | null> {
  try {
    const idb = await openGlobalCatalogIdb();
    return await new Promise((resolve) => {
      const tx = idb.transaction("catalog_snapshots", "readonly");
      const store = tx.objectStore("catalog_snapshots");
      const req = store.get("main_snapshot");
      req.onsuccess = () => resolve((req.result as StoredGlobalCatalogSnapshot) ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => idb.close();
    });
  } catch {
    return null;
  }
}

async function writeGlobalCatalogSnapshotToIdb(
  items: GlobalCatalogProduct[],
  lastUpdatedIso: string,
  hasMore: boolean
): Promise<void> {
  try {
    const idb = await openGlobalCatalogIdb();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction("catalog_snapshots", "readwrite");
      tx.objectStore("catalog_snapshots").put({
        key: "main_snapshot",
        items,
        lastUpdatedIso,
        hasMore,
        savedAt: Date.now(),
      } satisfies StoredGlobalCatalogSnapshot);
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        resolve();
      };
    });
  } catch {
    // Ignore IDB quota/privacy errors gracefully
  }
}

function mergeGlobalCatalogItems(
  existing: GlobalCatalogProduct[],
  incoming: GlobalCatalogProduct[]
): GlobalCatalogProduct[] {
  const byId = new Map<string, GlobalCatalogProduct>();
  for (const item of existing) {
    byId.set(item.id, item);
  }
  for (const item of incoming) {
    byId.set(item.id, item);
  }
  return Array.from(byId.values()).sort((a, b) =>
    (b.updatedAt || "").localeCompare(a.updatedAt || "")
  );
}

function getMaxUpdatedIso(items: GlobalCatalogProduct[], fallback = ""): string {
  let maxIso = fallback;
  for (const item of items) {
    if (item.updatedAt && item.updatedAt > maxIso) {
      maxIso = item.updatedAt;
    }
  }
  return maxIso;
}

function deriveWineriesFromProducts(
  products: GlobalCatalogProduct[]
): GlobalCatalogWinerySummary[] {
  const byNorm = new Map<string, GlobalCatalogWinerySummary>();
  for (const item of products) {
    const bodega = clampStr(item.bodega, 150);
    const bodegaNorm = clampStr(item.bodegaNorm, 150) || normalizeGlobalText(bodega);
    if (!bodega || !bodegaNorm) continue;
    const prev = byNorm.get(bodegaNorm);
    if (prev) {
      prev.count += 1;
    } else {
      byNorm.set(bodegaNorm, { bodega, bodegaNorm, count: 1 });
    }
  }
  return Array.from(byNorm.values()).sort((a, b) =>
    a.bodega.localeCompare(b.bodega, "es")
  );
}

export function getGlobalCatalogSyncMeta(): {
  count: number;
  hasMore: boolean;
  lastUpdatedIso: string;
  source: "memory" | "indexeddb" | "delta" | "network";
} {
  return {
    count: cachedCatalogList?.items.length ?? 0,
    hasMore: cachedHasMore,
    lastUpdatedIso: cachedLastUpdatedIso,
    source: cachedSyncSource,
  };
}

export async function getAllCachedGlobalCatalogProducts(
  forceRefresh = false
): Promise<GlobalCatalogProduct[]> {
  // 1. Hydrate from IndexedDB if memory cache is empty
  if (!cachedCatalogList) {
    const idbSnap = await readGlobalCatalogSnapshotFromIdb();
    if (idbSnap && Array.isArray(idbSnap.items) && idbSnap.items.length > 0) {
      cachedCatalogList = { ts: idbSnap.savedAt || Date.now(), items: idbSnap.items };
      cachedLastUpdatedIso = idbSnap.lastUpdatedIso || getMaxUpdatedIso(idbSnap.items);
      cachedHasMore = Boolean(idbSnap.hasMore);
      cachedSyncSource = "indexeddb";
      cachedWineriesList = {
        ts: Date.now(),
        items: deriveWineriesFromProducts(idbSnap.items),
      };
    }
  }

  // 2. Fast return from memory if delta TTL still fresh
  if (
    !forceRefresh &&
    cachedCatalogList &&
    cachedCatalogList.items.length > 0 &&
    Date.now() - cachedLastDeltaCheckTs < GLOBAL_CATALOG_DELTA_TTL_MS
  ) {
    cachedSyncSource = "memory";
    return cachedCatalogList.items;
  }

  // Offline safety: serve cached data without failing
  if (typeof navigator !== "undefined" && navigator.onLine === false && cachedCatalogList) {
    return cachedCatalogList.items;
  }

  // 3. Incremental delta sync when we already have a cached watermark
  if (cachedCatalogList && cachedCatalogList.items.length > 0 && cachedLastUpdatedIso) {
    try {
      const watermarkDate = new Date(cachedLastUpdatedIso);
      if (!Number.isNaN(watermarkDate.getTime())) {
        let merged = cachedCatalogList.items;
        let nextWatermarkTs = Timestamp.fromDate(watermarkDate);
        let deltaFound = 0;

        for (let page = 0; page < 5; page += 1) {
          const snap = await getDocs(
            query(
              collection(db, "globalCatalog"),
              where("updatedAt", ">", nextWatermarkTs),
              orderBy("updatedAt", "asc"),
              limit(GLOBAL_CATALOG_PAGE_SIZE)
            )
          );
          if (snap.empty) break;
          const deltaItems = snap.docs.map((d) =>
            docToGlobalProduct(d.id, d.data() as Record<string, unknown>)
          );
          merged = mergeGlobalCatalogItems(merged, deltaItems);
          deltaFound += deltaItems.length;
          const lastDocData = snap.docs[snap.docs.length - 1].data() as {
            updatedAt?: unknown;
          };
          if (lastDocData.updatedAt instanceof Timestamp) {
            nextWatermarkTs = lastDocData.updatedAt;
          } else {
            break;
          }
          if (snap.docs.length < GLOBAL_CATALOG_PAGE_SIZE) break;
        }

        cachedLastDeltaCheckTs = Date.now();
        if (deltaFound > 0) {
          cachedLastUpdatedIso = getMaxUpdatedIso(merged, cachedLastUpdatedIso);
          cachedCatalogList = { ts: Date.now(), items: merged };
          cachedSyncSource = "delta";
          cachedWineriesList = {
            ts: Date.now(),
            items: deriveWineriesFromProducts(merged),
          };
          void writeGlobalCatalogSnapshotToIdb(
            merged,
            cachedLastUpdatedIso,
            cachedHasMore
          );
        }
        return cachedCatalogList.items;
      }
    } catch {
      // Fall back to cached items or full seed if delta query fails
      if (cachedCatalogList.items.length > 0 && !forceRefresh) {
        return cachedCatalogList.items;
      }
    }
  }

  // 4. Initial paginated seed (400 items)
  const snap = await getDocs(
    query(
      collection(db, "globalCatalog"),
      orderBy("updatedAt", "desc"),
      limit(GLOBAL_CATALOG_PAGE_SIZE)
    )
  );
  const items = snap.docs.map((d) =>
    docToGlobalProduct(d.id, d.data() as Record<string, unknown>)
  );
  lastPagedCursorSnap =
    snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
  cachedHasMore = snap.docs.length === GLOBAL_CATALOG_PAGE_SIZE;
  cachedLastUpdatedIso = getMaxUpdatedIso(items);
  cachedLastDeltaCheckTs = Date.now();
  cachedSyncSource = "network";
  cachedCatalogList = { ts: Date.now(), items };
  cachedWineriesList = {
    ts: Date.now(),
    items: deriveWineriesFromProducts(items),
  };
  void writeGlobalCatalogSnapshotToIdb(
    items,
    cachedLastUpdatedIso,
    cachedHasMore
  );
  return items;
}

export async function loadNextGlobalCatalogPage(): Promise<{
  items: GlobalCatalogProduct[];
  addedCount: number;
  hasMore: boolean;
}> {
  const existing = cachedCatalogList?.items ?? (await getAllCachedGlobalCatalogProducts(false));
  if (!cachedHasMore) {
    return { items: existing, addedCount: 0, hasMore: false };
  }

  let pageSnap;
  if (lastPagedCursorSnap) {
    pageSnap = await getDocs(
      query(
        collection(db, "globalCatalog"),
        orderBy("updatedAt", "desc"),
        startAfter(lastPagedCursorSnap),
        limit(GLOBAL_CATALOG_PAGE_SIZE)
      )
    );
  } else {
    const oldestItem = existing[existing.length - 1];
    const oldestDate = oldestItem?.updatedAt ? new Date(oldestItem.updatedAt) : null;
    if (!oldestDate || Number.isNaN(oldestDate.getTime())) {
      cachedHasMore = false;
      return { items: existing, addedCount: 0, hasMore: false };
    }
    pageSnap = await getDocs(
      query(
        collection(db, "globalCatalog"),
        orderBy("updatedAt", "desc"),
        startAfter(Timestamp.fromDate(oldestDate)),
        limit(GLOBAL_CATALOG_PAGE_SIZE)
      )
    );
  }

  const nextBatch = pageSnap.docs.map((d) =>
    docToGlobalProduct(d.id, d.data() as Record<string, unknown>)
  );
  if (pageSnap.docs.length > 0) {
    lastPagedCursorSnap = pageSnap.docs[pageSnap.docs.length - 1];
  }
  cachedHasMore = pageSnap.docs.length === GLOBAL_CATALOG_PAGE_SIZE;

  const existingIds = new Set(existing.map((it) => it.id));
  const addedCount = nextBatch.filter((it) => !existingIds.has(it.id)).length;
  const merged = mergeGlobalCatalogItems(existing, nextBatch);

  cachedLastUpdatedIso = getMaxUpdatedIso(merged, cachedLastUpdatedIso);
  cachedCatalogList = { ts: Date.now(), items: merged };
  cachedWineriesList = {
    ts: Date.now(),
    items: deriveWineriesFromProducts(merged),
  };
  void writeGlobalCatalogSnapshotToIdb(
    merged,
    cachedLastUpdatedIso,
    cachedHasMore
  );
  return { items: merged, addedCount, hasMore: cachedHasMore };
}

export async function findGlobalProductByBarcode(
  rawBarcode: string
): Promise<GlobalCatalogProduct | null> {
  const clean = normalizeBarcode(rawBarcode || "");
  if (clean.length < 4) return null;
  const cacheKey = `bc:${clean}`;
  if (lookupCache.has(cacheKey)) {
    return lookupCache.get(cacheKey) ?? null;
  }

  // 1. Instant local check in memory or IndexedDB cache (0 Firestore reads)
  if (!cachedCatalogList) {
    const idbSnap = await readGlobalCatalogSnapshotFromIdb();
    if (idbSnap && idbSnap.items.length > 0) {
      cachedCatalogList = { ts: idbSnap.savedAt || Date.now(), items: idbSnap.items };
      cachedLastUpdatedIso = idbSnap.lastUpdatedIso || getMaxUpdatedIso(idbSnap.items);
      cachedHasMore = Boolean(idbSnap.hasMore);
    }
  }
  if (cachedCatalogList?.items.length) {
    const lowerClean = clean.toLowerCase();
    const localHit = cachedCatalogList.items.find((gp) => {
      const unitCode = normalizeBarcode(gp.codigoBarra || "").toLowerCase();
      const boxCode = normalizeBarcode(gp.codigoBarraCaja || "").toLowerCase();
      return (unitCode && unitCode === lowerClean) || (boxCode && boxCode === lowerClean);
    });
    if (localHit) {
      lookupCache.set(cacheKey, localHit);
      return localHit;
    }
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return null;
  }

  // 2. Direct Firestore barcode query (unit barcode, then box barcode)
  try {
    const qUnit = query(
      collection(db, "globalCatalog"),
      where("codigoBarra", "==", clean),
      limit(1)
    );
    const snapUnit = await getDocs(qUnit);
    if (!snapUnit.empty) {
      const d = snapUnit.docs[0];
      const prod = docToGlobalProduct(d.id, d.data() as Record<string, unknown>);
      lookupCache.set(cacheKey, prod);
      return prod;
    }

    const qBox = query(
      collection(db, "globalCatalog"),
      where("codigoBarraCaja", "==", clean),
      limit(1)
    );
    const snapBox = await getDocs(qBox);
    if (!snapBox.empty) {
      const d = snapBox.docs[0];
      const prod = docToGlobalProduct(d.id, d.data() as Record<string, unknown>);
      lookupCache.set(cacheKey, prod);
      return prod;
    }
    lookupCache.set(cacheKey, null);
  } catch {
    // Graceful miss
  }

  return null;
}

export async function findBestGlobalMatchForWine(
  wine: Pick<WineItem, "nombre" | "bodega" | "varietal" | "volumen" | "codigoBarra">
): Promise<GlobalCatalogProduct | null> {
  if (wine.codigoBarra && normalizeBarcode(wine.codigoBarra).length >= 4) {
    const byBarcode = await findGlobalProductByBarcode(wine.codigoBarra);
    if (byBarcode) return byBarcode;
  }
  const dedupeKey = buildGlobalDedupeKey({
    nombre: wine.nombre,
    bodega: wine.bodega,
    varietal: wine.varietal,
    volumen: wine.volumen,
  });
  if (cachedCatalogList?.items.length) {
    const localDkHit = cachedCatalogList.items.find((gp) => gp.dedupeKey === dedupeKey);
    if (localDkHit) return localDkHit;
  }
  return findGlobalMatchForCandidate({
    nombre: wine.nombre,
    bodega: wine.bodega,
    varietal: wine.varietal,
    volumen: wine.volumen,
    codigoBarra: wine.codigoBarra,
  });
}

export function searchGlobalCatalogInMemory(
  allProducts: GlobalCatalogProduct[],
  searchQuery: string,
  bodegaNorm: string
): GlobalCatalogProduct[] {
  const cleanSearch = (searchQuery || "").trim();
  const needle = normalizeGlobalText(cleanSearch);
  const targetBodega = (bodegaNorm || "").trim();
  const words = needle.split(/\s+/).filter((w) => w.length >= 2);
  const cleanBarcode = normalizeBarcode(cleanSearch).toLowerCase();

  return allProducts.filter((item) => {
    if (targetBodega && item.bodegaNorm !== targetBodega) {
      return false;
    }
    if (!cleanSearch) return true;

    if (cleanBarcode.length >= 4) {
      const itemBc = normalizeBarcode(item.codigoBarra).toLowerCase();
      const itemBoxBc = normalizeBarcode(item.codigoBarraCaja).toLowerCase();
      if ((itemBc && itemBc.includes(cleanBarcode)) || (itemBoxBc && itemBoxBc.includes(cleanBarcode))) {
        return true;
      }
    }

    const haystack = normalizeGlobalText(
      `${item.nombre} ${item.bodega} ${item.varietal} ${item.tipo} ${item.codigoBarra}`
    );
    if (words.length === 0) return true;
    return words.every((w) => haystack.includes(w));
  }).sort((a, b) => {
    if (a.verifiedBySuperAdmin !== b.verifiedBySuperAdmin) {
      return a.verifiedBySuperAdmin ? -1 : 1;
    }
    return a.nombre.localeCompare(b.nombre, "es");
  });
}

export async function listGlobalCatalogWineries(
  forceRefresh = false
): Promise<GlobalCatalogWinerySummary[]> {
  if (
    !forceRefresh &&
    cachedWineriesList &&
    Date.now() - cachedWineriesList.ts < 120_000
  ) {
    return cachedWineriesList.items;
  }

  const products = await getAllCachedGlobalCatalogProducts(forceRefresh);
  const items = deriveWineriesFromProducts(products);
  cachedWineriesList = { ts: Date.now(), items };
  return items;
}

export async function searchGlobalCatalogProducts(params: {
  search?: string;
  bodegaNorm?: string;
  limitCount?: number;
}): Promise<GlobalCatalogProduct[]> {
  const maxItems = Math.min(100, Math.max(10, params.limitCount ?? 60));
  const bodegaNorm = (params.bodegaNorm || "").trim();
  const cleanSearch = (params.search || "").trim();

  if (bodegaNorm) {
    const qWinery = query(
      collection(db, "globalCatalog"),
      where("bodegaNorm", "==", bodegaNorm),
      limit(maxItems)
    );
    const snap = await getDocs(qWinery);
    const all = snap.docs.map((d) =>
      docToGlobalProduct(d.id, d.data() as Record<string, unknown>)
    );
    const needle = normalizeGlobalText(cleanSearch);
    const filtered = needle
      ? all.filter((item) =>
          normalizeGlobalText(
            `${item.nombre} ${item.bodega} ${item.varietal} ${item.tipo} ${item.codigoBarra}`
          ).includes(needle)
        )
      : all;
    return filtered.sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  }

  const words = normalizeGlobalText(cleanSearch)
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const cleanBarcode = normalizeBarcode(cleanSearch).toLowerCase();

  if (words.length > 0 || cleanBarcode.length >= 4) {
    const primaryToken =
      cleanBarcode.length >= 6 && /^\d+$/.test(cleanBarcode)
        ? cleanBarcode
        : [...words].sort((a, b) => b.length - a.length)[0];

    const qToken = query(
      collection(db, "globalCatalog"),
      where("searchTokens", "array-contains", primaryToken),
      limit(maxItems)
    );
    const snap = await getDocs(qToken);
    const matches = snap.docs.map((d) =>
      docToGlobalProduct(d.id, d.data() as Record<string, unknown>)
    );

    const refined = matches.filter((item) => {
      if (words.length <= 1) return true;
      const haystack = normalizeGlobalText(
        `${item.nombre} ${item.bodega} ${item.varietal} ${item.tipo} ${item.codigoBarra}`
      );
      return words.every((w) => haystack.includes(w));
    });

    return refined.sort((a, b) => {
      if (a.verifiedBySuperAdmin !== b.verifiedBySuperAdmin) {
        return a.verifiedBySuperAdmin ? -1 : 1;
      }
      return a.nombre.localeCompare(b.nombre, "es");
    });
  }

  const qRecent = query(
    collection(db, "globalCatalog"),
    orderBy("updatedAt", "desc"),
    limit(maxItems)
  );
  const snap = await getDocs(qRecent);
  return snap.docs.map((d) =>
    docToGlobalProduct(d.id, d.data() as Record<string, unknown>)
  );
}

export function buildWineItemFromGlobalProduct(
  gp: GlobalCatalogProduct,
  priceMode: "data_only" | "with_reference_price",
  initialQuantity = 1
): WineItem {
  const nowIso = new Date().toISOString();
  const safeQty = Math.min(100_000, Math.max(0, Math.round(initialQuantity)));
  const useRefPrice = priceMode === "with_reference_price";
  const resolvedPrice = useRefPrice
    ? gp.precioReferencia ?? gp.precioSugeridoBodega ?? null
    : null;
  const resolvedSuggested = gp.precioSugeridoBodega ?? null;

  const base: WineItem = {
    id: `wine_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    nombre: gp.nombre,
    bodega: gp.bodega,
    varietal: gp.varietal,
    tipo: gp.tipo,
    cosecha: gp.cosecha,
    region: gp.region,
    volumen: gp.volumen || "750 ml",
    costo: null,
    markupMode: "percent",
    markupValue: 50,
    precio: resolvedPrice,
    wholesaleMarkupMode: "percent",
    wholesaleMarkupValue: 30,
    precioMayorista: null,
    precioSugeridoBodega: resolvedSuggested,
    precioEtiqueta: null,
    cantidad: safeQty,
    fuentePrecio: resolvedPrice !== null ? "Base Global" : "",
    productoUrl: "",
    notas: "",
    scannedImageDataUrl: "",
    storeImageDataUrl: gp.imageDataUrl || "",
    storeImageUrl: gp.imageUrl || "",
    activeImage: gp.imageDataUrl || gp.imageUrl ? "store" : "scanned",
    scannedAt: nowIso,
    updatedAt: nowIso,
    enriched: Boolean(gp.imageDataUrl || gp.imageUrl || resolvedPrice !== null),
    outOfStock: safeQty === 0,
    ...(gp.codigoBarra ? { codigoBarra: gp.codigoBarra } : {}),
    ...(gp.codigoBarraCaja
      ? {
          codigoBarraCaja: gp.codigoBarraCaja,
          unidadesPorCaja: gp.unidadesPorCaja || 6,
        }
      : {}),
  };

  return appendWinePriceHistoryIfChanged(null, base, "Importado de Base Global");
}

export async function upsertGlobalCatalogBatchBackground(
  candidates: GlobalCatalogCandidateInput[],
  options: {
    uid: string;
    isSuperAdmin: boolean;
    sourceType: GlobalCatalogSourceType;
  }
): Promise<{ saved: number; skippedVerified: number }> {
  if (!options.uid || candidates.length === 0) {
    return { saved: 0, skippedVerified: 0 };
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { saved: 0, skippedVerified: 0 };
  }

  const dedupedById = new Map<string, GlobalCatalogCandidateInput>();
  for (const c of candidates) {
    const cleanName = clampStr(c.nombre, 200);
    if (!cleanName) continue;
    const id = buildGlobalCatalogProductId(c);
    dedupedById.set(id, { ...c, nombre: cleanName });
  }

  const entries = Array.from(dedupedById.entries());
  if (entries.length === 0) return { saved: 0, skippedVerified: 0 };

  let saved = 0;
  let skippedVerified = 0;
  const CHUNK_SIZE = 15;

  try {
    for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
      const slice = entries.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      let chunkWrites = 0;

      for (const [id, item] of slice) {
        const ref = doc(db, "globalCatalog", id);
        let existingCreatedAt: unknown = null;
        let existingVerified = false;
        let existingImage = "";
        let existingImageUrl = "";
        let exists = false;

        try {
          const snap = await getDocFromServer(ref).catch(() => getDoc(ref));
          if (snap.exists()) {
            exists = true;
            const d = snap.data() as Record<string, unknown>;
            existingCreatedAt = d.createdAt ?? null;
            existingVerified = Boolean(d.verifiedBySuperAdmin);
            existingImage = typeof d.imageDataUrl === "string" ? d.imageDataUrl : "";
            existingImageUrl = clampStr(d.imageUrl, 1000);
          }
        } catch {
          // If read fails due to offline/quota, bail cleanly without crashing app
          return { saved, skippedVerified };
        }

        if (exists && existingVerified && !options.isSuperAdmin) {
          skippedVerified += 1;
          continue;
        }

        const rawImg = clampStr(item.imageDataUrl, 250_000);
        const compressedImg = rawImg
          ? await compressDataUrlForFirestore(rawImg, 85_000)
          : existingImage;
        const imageDataUrl = compressedImg || existingImage;
        const imageUrl = clampStr(item.imageUrl, 1000) || existingImageUrl;

        const bodega = clampStr(item.bodega, 150);
        const varietal = clampStr(item.varietal, 120);
        const tipo = inferBeverageCategory(
          clampStr(item.tipo, 40),
          `${item.nombre} ${varietal} ${bodega}`
        );
        const codigoBarra = normalizeBarcode(clampStr(item.codigoBarra, 64));
        const codigoBarraCaja = normalizeBarcode(clampStr(item.codigoBarraCaja, 64));

        const payload = {
          id,
          dedupeKey: buildGlobalDedupeKey(item),
          nombre: clampStr(item.nombre, 200),
          bodega,
          bodegaNorm: normalizeGlobalText(bodega),
          varietal,
          tipo,
          cosecha: clampStr(item.cosecha, 32),
          region: clampStr(item.region, 150),
          volumen: clampStr(item.volumen, 40) || "750 ml",
          codigoBarra,
          codigoBarraCaja,
          unidadesPorCaja: Math.min(
            10_000,
            Math.max(1, Math.round(Number(item.unidadesPorCaja) || 6))
          ),
          imageDataUrl,
          imageUrl,
          precioReferencia: clampPositiveMoneyOrNull(item.precioReferencia),
          precioSugeridoBodega: clampPositiveMoneyOrNull(item.precioSugeridoBodega),
          searchTokens: buildGlobalSearchTokens({
            nombre: item.nombre,
            bodega,
            varietal,
            tipo,
            codigoBarra,
          }),
          sourceType: options.isSuperAdmin
            ? "super_admin"
            : options.sourceType === "super_admin"
              ? "collaborative_import"
              : options.sourceType,
          verifiedBySuperAdmin: options.isSuperAdmin,
          updatedByUid: options.uid,
          createdAt:
            exists && existingCreatedAt instanceof Timestamp
              ? existingCreatedAt
              : serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        batch.set(ref, payload);
        chunkWrites += 1;
      }

      if (chunkWrites > 0) {
        await batch.commit();
        saved += chunkWrites;
      }
    }

    if (saved > 0) {
      cachedLastDeltaCheckTs = 0;
      lookupCache.clear();
    }
    cachedWineriesList = null;
  } catch (err) {
    console.warn("Global catalog background sync paused:", err);
  }

  return { saved, skippedVerified };
}

export function wineItemToGlobalCandidate(wine: WineItem): GlobalCatalogCandidateInput {
  const bestImageDataUrl =
    wine.activeImage === "store"
      ? wine.storeImageDataUrl || wine.scannedImageDataUrl || ""
      : wine.scannedImageDataUrl || wine.storeImageDataUrl || "";
  return {
    nombre: wine.nombre,
    bodega: wine.bodega,
    varietal: wine.varietal,
    tipo: wine.tipo,
    cosecha: wine.cosecha,
    region: wine.region,
    volumen: wine.volumen,
    codigoBarra: wine.codigoBarra,
    codigoBarraCaja: wine.codigoBarraCaja,
    unidadesPorCaja: wine.unidadesPorCaja,
    imageDataUrl: bestImageDataUrl,
    imageUrl: wine.storeImageUrl || "",
    precioReferencia: wine.precio,
    precioSugeridoBodega: wine.precioSugeridoBodega ?? null,
  };
}
