import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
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

export function normalizeVolumeKey(value: string | undefined | null): string {
  let clean = (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  if (!clean) return "750ml";
  // Strip pack prefixes like "6 x 750 cc" or "12x750ml"
  clean = clean.replace(/^\d+\s*[x*]\s*/i, "");
  clean = clean.replace(/\s+/g, "");
  if (!clean) return "750ml";
  if (clean === "0.75l" || clean === "0,75l" || clean === "750cc" || clean === "750") return "750ml";
  if (clean === "1.5l" || clean === "1,5l" || clean === "1500cc" || clean === "1500") return "1500ml";
  if (clean === "1l" || clean === "1000cc" || clean === "1000") return "1000ml";
  if (clean === "375cc" || clean === "375") return "375ml";
  if (clean === "500cc" || clean === "500") return "500ml";
  if (clean === "700cc" || clean === "700") return "700ml";
  return clean.replace(/[^a-z0-9]/g, "") || "750ml";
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

export function findStrictInventoryDuplicate(
  candidate: {
    nombre?: string;
    bodega?: string;
    varietal?: string;
    tipo?: string;
    volumen?: string;
    codigoBarra?: string;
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

  const candName = normalizeGlobalText(candidate.nombre);
  if (!candName) return null;
  const candBodega = normalizeGlobalText(candidate.bodega);
  const candVarietal = normalizeGlobalText(candidate.varietal);
  const candVol = normalizeVolumeKey(candidate.volumen);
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

    const wVol = normalizeVolumeKey(w.volumen);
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
      if (jaccard >= 0.65) {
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

  const snap = await getDocs(
    query(collection(db, "globalCatalog"), orderBy("updatedAt", "desc"), limit(200))
  );
  const byNorm = new Map<string, GlobalCatalogWinerySummary>();
  for (const d of snap.docs) {
    const data = d.data() as Record<string, unknown>;
    const bodega = clampStr(data.bodega, 150);
    const bodegaNorm = clampStr(data.bodegaNorm, 150) || normalizeGlobalText(bodega);
    if (!bodega || !bodegaNorm) continue;
    const prev = byNorm.get(bodegaNorm);
    if (prev) {
      prev.count += 1;
    } else {
      byNorm.set(bodegaNorm, { bodega, bodegaNorm, count: 1 });
    }
  }

  const items = Array.from(byNorm.values()).sort((a, b) =>
    a.bodega.localeCompare(b.bodega, "es")
  );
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
          const snap = await getDoc(ref);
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
          createdAt: exists && existingCreatedAt ? existingCreatedAt : serverTimestamp(),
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
