import type { WineItem } from "../types/wine";
import { authFetch } from "./authFetch";

const DB_NAME = "cavascan_db";
const DB_VERSION = 1;
const STORE_NAME = "wines";

let openStorageDbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (openStorageDbPromise) {
    return openStorageDbPromise;
  }
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      openStorageDbPromise = null;
      reject(new Error("IndexedDB no disponible"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("scannedAt", "scannedAt", { unique: false });
      }
    };
    request.onblocked = () => {
      openStorageDbPromise = null;
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // Ignore close errors
        }
        openStorageDbPromise = null;
      };
      db.onclose = () => {
        openStorageDbPromise = null;
      };
      db.onerror = () => {
        openStorageDbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      openStorageDbPromise = null;
      reject(request.error ?? new Error("Error al abrir IndexedDB"));
    };
  });
  openStorageDbPromise = promise;
  return promise;
}

export async function getAllWines(): Promise<WineItem[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as WineItem[]) || [];
        items.sort((a, b) => new Date(b.scannedAt).getTime() - new Date(a.scannedAt).getTime());
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveWine(item: WineItem): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(item);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function deleteWine(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function clearAllWines(): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

const IDB_META_STORAGE_KEY = "cavascan_idb_meta_v1";

export interface WineCacheMeta {
  ownerUid: string;
  lastSyncedAt: number;
}

export function getWineCacheMeta(): WineCacheMeta | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(IDB_META_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WineCacheMeta>;
    if (!parsed || typeof parsed.ownerUid !== "string" || !parsed.ownerUid) {
      return null;
    }
    return {
      ownerUid: parsed.ownerUid,
      lastSyncedAt: typeof parsed.lastSyncedAt === "number" ? parsed.lastSyncedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function setWineCacheMeta(ownerUid: string): void {
  if (typeof localStorage === "undefined" || !ownerUid) return;
  try {
    const payload: WineCacheMeta = {
      ownerUid,
      lastSyncedAt: Date.now(),
    };
    localStorage.setItem(IDB_META_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore localStorage quota/privacy errors
  }
}

export function clearWineCacheMeta(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(IDB_META_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

function hasWineChanged(existing: WineItem, incoming: WineItem): boolean {
  if (existing === incoming) return false;
  return (
    existing.updatedAt !== incoming.updatedAt ||
    existing.cantidad !== incoming.cantidad ||
    existing.costo !== incoming.costo ||
    existing.markupMode !== incoming.markupMode ||
    existing.markupValue !== incoming.markupValue ||
    existing.precio !== incoming.precio ||
    existing.precioMayorista !== incoming.precioMayorista ||
    existing.wholesaleMarkupMode !== incoming.wholesaleMarkupMode ||
    existing.wholesaleMarkupValue !== incoming.wholesaleMarkupValue ||
    (existing.precioSugeridoBodega ?? null) !== (incoming.precioSugeridoBodega ?? null) ||
    existing.precioEtiqueta !== incoming.precioEtiqueta ||
    existing.enriched !== incoming.enriched ||
    existing.nombre !== incoming.nombre ||
    existing.bodega !== incoming.bodega ||
    existing.varietal !== incoming.varietal ||
    existing.tipo !== incoming.tipo ||
    existing.cosecha !== incoming.cosecha ||
    existing.region !== incoming.region ||
    existing.volumen !== incoming.volumen ||
    existing.notas !== incoming.notas ||
    existing.fuentePrecio !== incoming.fuentePrecio ||
    existing.productoUrl !== incoming.productoUrl ||
    existing.storeImageUrl !== incoming.storeImageUrl ||
    existing.activeImage !== incoming.activeImage ||
    existing.storeImageDataUrl !== incoming.storeImageDataUrl ||
    existing.scannedImageDataUrl !== incoming.scannedImageDataUrl ||
    Boolean(existing.outOfStock) !== Boolean(incoming.outOfStock) ||
    (existing.codigoBarra ?? "") !== (incoming.codigoBarra ?? "") ||
    (existing.codigoBarraCaja ?? "") !== (incoming.codigoBarraCaja ?? "") ||
    (existing.unidadesPorCaja ?? 6) !== (incoming.unidadesPorCaja ?? 6) ||
    JSON.stringify(existing.variants ?? []) !== JSON.stringify(incoming.variants ?? []) ||
    JSON.stringify(existing.supplierIds ?? []) !== JSON.stringify(incoming.supplierIds ?? []) ||
    JSON.stringify(existing.supplierNames ?? []) !== JSON.stringify(incoming.supplierNames ?? []) ||
    JSON.stringify(existing.priceHistory ?? []) !== JSON.stringify(incoming.priceHistory ?? []) ||
    (existing.estado ?? "activo") !== (incoming.estado ?? "activo") ||
    Boolean(existing.discontinuado) !== Boolean(incoming.discontinuado) ||
    (existing.fechaEliminacion ?? null) !== (incoming.fechaEliminacion ?? null) ||
    JSON.stringify(existing.historialCambios ?? []) !== JSON.stringify(incoming.historialCambios ?? [])
  );
}

export async function syncWinesSnapshotToIndexedDb(
  wines: WineItem[]
): Promise<{ upserted: number; deleted: number }> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const getAllReq = store.getAll();

    let upserted = 0;
    let deleted = 0;

    getAllReq.onsuccess = () => {
      const existingItems = (getAllReq.result as WineItem[]) || [];
      const existingById = new Map<string, WineItem>();
      for (const item of existingItems) {
        if (item?.id) existingById.set(item.id, item);
      }

      const nextIds = new Set<string>();
      for (const wine of wines) {
        if (!wine?.id) continue;
        nextIds.add(wine.id);
        const prev = existingById.get(wine.id);
        if (!prev || hasWineChanged(prev, wine)) {
          store.put(wine);
          upserted += 1;
        }
      }

      for (const oldId of existingById.keys()) {
        if (!nextIds.has(oldId)) {
          store.delete(oldId);
          deleted += 1;
        }
      }
    };

    getAllReq.onerror = () => reject(getAllReq.error ?? new Error("Error leyendo caché local"));
    tx.oncomplete = () => resolve({ upserted, deleted });
    tx.onerror = () => reject(tx.error ?? new Error("Error sincronizando caché en IndexedDB"));
    tx.onabort = () => reject(tx.error ?? new Error("Sincronización en IndexedDB abortada"));
  });
}

export function formatARS(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return "Sin precio";
  }
  return new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    maximumFractionDigits: 0,
  }).format(amount);
}

export function normalizeTextKey(val: string): string {
  return (val || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

export function normalizeSearchText(val: string): string {
  return (val || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const SEARCH_STOPWORDS = new Set(["de", "del", "la", "el", "los", "las", "y", "en", "con"]);

export function matchesWineSearch(wine: WineItem, query: string): boolean {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return true;
  const rawTokens = normalizedQuery.split(" ").filter(Boolean);
  const meaningfulTokens = rawTokens.filter((t) => !SEARCH_STOPWORDS.has(t));
  const tokens = meaningfulTokens.length > 0 ? meaningfulTokens : rawTokens;
  if (tokens.length === 0) return true;
  const variantsText = Array.isArray(wine.variants)
    ? wine.variants
        .map((v) => `${v.label} ${v.tipo} ${v.cosecha || ""} ${v.codigoBarra || ""}`)
        .join(" ")
    : "";
  const suppliersText = Array.isArray(wine.supplierNames)
    ? wine.supplierNames.join(" ")
    : "";
  const haystack = normalizeSearchText(
    `${wine.nombre} ${wine.bodega} ${wine.varietal} ${wine.tipo} ${wine.region} ${wine.cosecha} ${wine.notas} ${wine.codigoBarra || ""} ${wine.codigoBarraCaja || ""} ${variantsText} ${suppliersText}`
  );
  return tokens.every((token) => {
    if (token === "rose" || token === "rosado") {
      return haystack.includes("rose") || haystack.includes("rosado");
    }
    return haystack.includes(token);
  });
}

function stripWineryPrefix(val: string): string {
  return normalizeSearchText(val)
    .replace(/\b(bodega|bodegas|finca|vina|vinos|estancia|casa)\b/g, " ")
    .replace(/[^a-z0-9]/g, "");
}

function normalizeVarietalForDup(val: string, tipo: string): string {
  let norm = normalizeSearchText(val);
  if (tipo === "Rosado") {
    norm = norm.replace(/\b(rose|rosado|de)\b/g, " ");
  }
  return norm.replace(/[^a-z0-9]/g, "");
}

const STYLE_TIER_PATTERNS: Array<{ key: string; regex: RegExp }> = [
  { key: "gran_reserva", regex: /\bgran reserva\b/ },
  { key: "reserva", regex: /\breserva\b/ },
  { key: "roble", regex: /\broble\b/ },
  { key: "crianza", regex: /\bcrianza\b/ },
  { key: "tardio", regex: /\b(?:cosecha )?tardi[oa]\b/ },
  { key: "dulce", regex: /\bdulce\b/ },
  { key: "brut_nature", regex: /\bbrut nature\b/ },
  { key: "extra_brut", regex: /\bextra brut\b/ },
  { key: "demi_sec", regex: /\bdemi sec\b/ },
  { key: "organico", regex: /\borganic[oa]\b/ },
  { key: "single_vineyard", regex: /\bsingle vineyard\b/ },
  { key: "select", regex: /\bselect\b/ },
];

function extractStyleTiers(wine: WineItem): string[] {
  const text = normalizeSearchText(`${wine.nombre} ${wine.notas}`);
  const found: string[] = [];
  for (const pat of STYLE_TIER_PATTERNS) {
    if (pat.key === "reserva" && found.includes("gran_reserva")) continue;
    if (pat.regex.test(text)) {
      found.push(pat.key);
    }
  }
  return found.sort();
}

export type DuplicateMatchResult =
  | { kind: "exact"; existing: WineItem }
  | { kind: "ambiguous"; existing: WineItem; reason: string }
  | { kind: "none" };

export function findDuplicateCandidate(
  incoming: WineItem,
  existingWines: WineItem[]
): DuplicateMatchResult {
  const n2 = normalizeTextKey(incoming.nombre);
  if (!n2) return { kind: "none" };

  const b2 = stripWineryPrefix(incoming.bodega);
  const v2 = normalizeVarietalForDup(incoming.varietal, incoming.tipo);
  const c2 = normalizeTextKey(incoming.cosecha);
  const vol2 = normalizeTextKey(incoming.volumen);
  const tiers2 = extractStyleTiers(incoming);

  let ambiguousCandidate: { existing: WineItem; reason: string } | null = null;

  for (const existing of existingWines) {
    // 1. Different style/color (Tinto vs Blanco vs Rosado vs Espumante...) -> NEVER duplicate
    if (existing.tipo !== incoming.tipo) continue;

    // 2. Different winery -> NEVER duplicate
    const b1 = stripWineryPrefix(existing.bodega);
    if (b1 && b2 && b1 !== b2) continue;

    // 3. Different varietal/cepa -> NEVER duplicate
    const v1 = normalizeVarietalForDup(existing.varietal, existing.tipo);
    if (v1 && v2 && v1 !== v2) continue;

    // 4. Different vintage -> NEVER duplicate
    const c1 = normalizeTextKey(existing.cosecha);
    if (c1 && c2 && c1 !== c2) continue;

    // 5. Different bottle volume -> NEVER duplicate
    const vol1 = normalizeTextKey(existing.volumen);
    if (vol1 && vol2 && vol1 !== vol2) continue;

    // 6. Conflicting style/tier keywords (e.g. Reserva vs Gran Reserva) -> NEVER duplicate
    const tiers1 = extractStyleTiers(existing);
    const tierKey1 = tiers1.join(",");
    const tierKey2 = tiers2.join(",");
    if (tierKey1 && tierKey2 && tierKey1 !== tierKey2) continue;

    const n1 = normalizeTextKey(existing.nombre);
    if (!n1) continue;

    if (n1 === n2) {
      if ((b1 && !b2) || (!b1 && b2)) {
        ambiguousCandidate ??= {
          existing,
          reason: `Coincide «${incoming.nombre}» (${incoming.tipo}), pero en uno falta la bodega.`,
        };
        continue;
      }
      if ((v1 && !v2) || (!v1 && v2)) {
        ambiguousCandidate ??= {
          existing,
          reason: `Misma línea y estilo (${incoming.tipo}), pero uno especifica cepa «${existing.varietal || incoming.varietal}» y el otro no.`,
        };
        continue;
      }
      if ((c1 && !c2) || (!c1 && c2)) {
        ambiguousCandidate ??= {
          existing,
          reason: `Coincide «${incoming.nombre}», pero uno tiene cosecha ${existing.cosecha || incoming.cosecha} y el otro no.`,
        };
        continue;
      }
      if (tierKey1 !== tierKey2) {
        ambiguousCandidate ??= {
          existing,
          reason: `Coincide el nombre base, pero uno incluye mención especial en la etiqueta.`,
        };
        continue;
      }
      return { kind: "exact", existing };
    }

    // Partial name overlap inside the same winery, style and compatible varietal (e.g. "Puna" vs "Puna Rosé de Malbec" or "Puna 2600")
    const nameContains =
      (n1.length >= 4 && n2.includes(n1)) ||
      (n2.length >= 4 && n1.includes(n2));
    if (nameContains) {
      ambiguousCandidate ??= {
        existing,
        reason: `Misma bodega y estilo (${incoming.tipo}${incoming.varietal ? ` · ${incoming.varietal}` : ""}), pero el nombre leído varía («${existing.nombre}» vs «${incoming.nombre}»).`,
      };
    }
  }

  if (ambiguousCandidate) {
    return { kind: "ambiguous", ...ambiguousCandidate };
  }
  return { kind: "none" };
}

export function getDisplayImage(wine: WineItem): string {
  if (wine.activeImage === "store" && wine.storeImageDataUrl) {
    return wine.storeImageDataUrl;
  }
  return wine.scannedImageDataUrl || wine.storeImageDataUrl || "";
}

export async function fetchProxiedImageAsDataUrl(
  remoteUrl: string,
  timeoutMs = 7000
): Promise<string | null> {
  if (!remoteUrl || !remoteUrl.startsWith("http")) return null;
  try {
    const res = await authFetch(`/api/image-proxy?url=${encodeURIComponent(remoteUrl)}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { dataUrl?: string };
    return data.dataUrl ?? null;
  } catch {
    return null;
  }
}
