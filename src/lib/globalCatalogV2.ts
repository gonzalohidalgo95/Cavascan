import MiniSearch from "minisearch";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "./firebase";
import {
  buildFallbackGlobalKey,
  buildGlobalArticleId,
  buildStrictDescriptiveFields,
  classifyEanOrSku,
  computeDescriptiveHuella,
  normalizeNombreNorm,
  normalizeVolumenCanonico,
  sanitizeDisplayText,
} from "./catalogIdentity";
import type {
  CatalogoGlobalDoc,
  GlobalDescriptiveFields,
  PropuestaGlobalDoc,
  ReporteGlobalDoc,
  SuperadminAuditLogDoc,
} from "../types/globalCatalog";
import { inferBeverageCategory } from "../types/wine";

const IDB_NAME = "cavascan_global_catalog_v2";
const IDB_VERSION = 1;
const IDB_STORE = "catalog_copy";
const PAGE_SIZE = 500;

let cachedItems: CatalogoGlobalDoc[] = [];
let lastSyncIso = "";
let hydratedFromIdb = false;
let miniSearchIndex: MiniSearch<CatalogoGlobalDoc> | null = null;
let miniSearchIndexedCount = -1;
let syncInFlight: Promise<CatalogoGlobalDoc[]> | null = null;

function openCatalogIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(IDB_STORE)) {
        idb.createObjectStore(IDB_STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IDB open failed"));
  });
}

interface StoredCatalogCopy {
  key: string;
  items: CatalogoGlobalDoc[];
  lastSyncIso: string;
  savedAt: number;
}

async function readLocalCatalogCopy(): Promise<StoredCatalogCopy | null> {
  try {
    const idb = await openCatalogIdb();
    return await new Promise((resolve) => {
      const tx = idb.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get("main");
      req.onsuccess = () => resolve((req.result as StoredCatalogCopy) ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => idb.close();
    });
  } catch {
    return null;
  }
}

async function writeLocalCatalogCopy(items: CatalogoGlobalDoc[], syncIso: string): Promise<void> {
  try {
    const idb = await openCatalogIdb();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put({
        key: "main",
        items,
        lastSyncIso: syncIso,
        savedAt: Date.now(),
      } satisfies StoredCatalogCopy);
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
    // Graceful degradation
  }
}

function toIsoString(raw: unknown, fallback = ""): string {
  if (raw instanceof Timestamp) return raw.toDate().toISOString();
  if (raw && typeof (raw as { toDate?: () => Date }).toDate === "function") {
    return (raw as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof raw === "string" && raw) return raw;
  return fallback || new Date().toISOString();
}

export function docToCatalogoGlobal(docId: string, data: Record<string, unknown>): CatalogoGlobalDoc {
  const nombre = sanitizeDisplayText(data.nombre, 200) || "Producto";
  const marca = sanitizeDisplayText(data.marca, 150);
  const varietal = sanitizeDisplayText(data.varietal, 120);
  const region = sanitizeDisplayText(data.region, 150);
  const volumen = normalizeVolumenCanonico(String(data.volumen || ""), "750 ml");
  const categoria = inferBeverageCategory(
    sanitizeDisplayText(data.categoria, 40),
    `${nombre} ${varietal} ${marca}`
  );
  const eanCheck = classifyEanOrSku(String(data.eanUnidad || ""));
  const eanUnidad = eanCheck.kind === "ean" ? eanCheck.ean : "";
  const eanCaja = String(data.eanCaja || "").replace(/\s+/g, "").slice(0, 14);
  const unidadesPorCaja = Math.min(10_000, Math.max(1, Math.round(Number(data.unidadesPorCaja) || 6)));
  const imagenPath = sanitizeDisplayText(data.imagenPath, 500);
  const nombreNorm = sanitizeDisplayText(data.nombreNorm, 220) || normalizeNombreNorm(nombre);
  const huella =
    sanitizeDisplayText(data.huella, 64) ||
    computeDescriptiveHuella({
      nombreNorm,
      marca,
      categoria,
      varietal,
      volumen,
      region,
      eanUnidad,
      eanCaja,
      unidadesPorCaja,
      imagenPath,
    });

  return {
    articleId: String(data.articleId || docId),
    nombre,
    nombreNorm,
    marca,
    categoria,
    varietal,
    volumen,
    region,
    eanUnidad,
    eanCaja,
    unidadesPorCaja,
    imagenPath,
    estado: "aprobado",
    confirmaciones: Math.max(1, Math.round(Number(data.confirmaciones) || 1)),
    huella,
    creadoEn: toIsoString(data.creadoEn),
    actualizadoEn: toIsoString(data.actualizadoEn),
  };
}

function buildMiniSearch(items: CatalogoGlobalDoc[]): MiniSearch<CatalogoGlobalDoc> {
  const ms = new MiniSearch<CatalogoGlobalDoc>({
    idField: "articleId",
    fields: ["nombre", "nombreNorm", "marca", "varietal", "categoria", "region", "eanUnidad", "eanCaja"],
    storeFields: ["articleId", "nombre", "marca", "categoria", "varietal", "volumen", "region", "eanUnidad", "eanCaja", "unidadesPorCaja", "imagenPath", "confirmaciones", "huella", "nombreNorm"],
    searchOptions: {
      boost: { eanUnidad: 4, nombre: 3, marca: 2, varietal: 1.5 },
      fuzzy: 0.2,
      prefix: true,
    },
  });
  ms.addAll(items);
  return ms;
}

function getOrBuildMiniSearch(items: CatalogoGlobalDoc[]): MiniSearch<CatalogoGlobalDoc> {
  if (!miniSearchIndex || miniSearchIndexedCount !== items.length) {
    miniSearchIndex = buildMiniSearch(items);
    miniSearchIndexedCount = items.length;
  }
  return miniSearchIndex;
}

function mergeCatalogItems(existing: CatalogoGlobalDoc[], incoming: CatalogoGlobalDoc[]): CatalogoGlobalDoc[] {
  const map = new Map<string, CatalogoGlobalDoc>();
  for (const it of existing) map.set(it.articleId, it);
  for (const it of incoming) map.set(it.articleId, it);
  return Array.from(map.values());
}

/**
 * Incremental sync against `catalogo_global` (paginated by 500 using `actualizadoEn > lastSync`).
 * NEVER attaches `onSnapshot` over the whole global collection.
 */
export async function syncGlobalCatalogIncremental(force = false): Promise<CatalogoGlobalDoc[]> {
  if (!hydratedFromIdb) {
    hydratedFromIdb = true;
    const snap = await readLocalCatalogCopy();
    if (snap && Array.isArray(snap.items)) {
      cachedItems = snap.items;
      lastSyncIso = snap.lastSyncIso || "";
      miniSearchIndex = null;
    }
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return cachedItems;
  }

  if (syncInFlight && !force) {
    return syncInFlight;
  }

  syncInFlight = (async () => {
    try {
      let merged = [...cachedItems];
      let watermarkIso = lastSyncIso;

      if (watermarkIso) {
        let cursorDate = new Date(watermarkIso);
        if (Number.isNaN(cursorDate.getTime())) {
          cursorDate = new Date(0);
        }
        let cursorTs = Timestamp.fromDate(cursorDate);
        let pages = 0;
        while (pages < 20) {
          pages += 1;
          const qDelta = query(
            collection(db, "catalogo_global"),
            where("actualizadoEn", ">", cursorTs),
            orderBy("actualizadoEn", "asc"),
            limit(PAGE_SIZE)
          );
          const snap = await getDocs(qDelta);
          if (snap.empty) break;
          const incoming = snap.docs.map((d) =>
            docToCatalogoGlobal(d.id, d.data() as Record<string, unknown>)
          );
          merged = mergeCatalogItems(merged, incoming);
          const lastData = snap.docs[snap.docs.length - 1].data() as { actualizadoEn?: unknown };
          if (lastData.actualizadoEn instanceof Timestamp) {
            cursorTs = lastData.actualizadoEn;
            watermarkIso = cursorTs.toDate().toISOString();
          } else {
            break;
          }
          if (snap.docs.length < PAGE_SIZE) break;
        }
      } else {
        // Initial paginated fetch of 500 docs ordered by actualizadoEn asc
        let cursorTs: Timestamp | null = null;
        let pages = 0;
        while (pages < 20) {
          pages += 1;
          const qPage = cursorTs
            ? query(
                collection(db, "catalogo_global"),
                where("actualizadoEn", ">", cursorTs),
                orderBy("actualizadoEn", "asc"),
                limit(PAGE_SIZE)
              )
            : query(
                collection(db, "catalogo_global"),
                orderBy("actualizadoEn", "asc"),
                limit(PAGE_SIZE)
              );
          const snap = await getDocs(qPage);
          if (snap.empty) break;
          const incoming = snap.docs.map((d) =>
            docToCatalogoGlobal(d.id, d.data() as Record<string, unknown>)
          );
          merged = mergeCatalogItems(merged, incoming);
          const lastData = snap.docs[snap.docs.length - 1].data() as { actualizadoEn?: unknown };
          if (lastData.actualizadoEn instanceof Timestamp) {
            cursorTs = lastData.actualizadoEn;
            watermarkIso = cursorTs.toDate().toISOString();
          } else {
            break;
          }
          if (snap.docs.length < PAGE_SIZE) break;
        }
      }

      if (merged.length !== cachedItems.length || watermarkIso !== lastSyncIso) {
        cachedItems = merged;
        lastSyncIso = watermarkIso;
        miniSearchIndex = null;
        await writeLocalCatalogCopy(merged, watermarkIso);
      }
      return cachedItems;
    } catch {
      return cachedItems;
    } finally {
      syncInFlight = null;
    }
  })();

  return syncInFlight;
}

export function getGlobalCatalogV2SyncMeta(): { count: number; lastSyncIso: string } {
  return { count: cachedItems.length, lastSyncIso };
}

/**
 * Autocomplete priority:
 * 1) Exact EAN (local cache first, single doc read if missing)
 * 2) Exact fallback key `k_` + hash(marca + nombreNorm + volumen)
 * 3) Approximate search via MiniSearch on local IndexedDB copy (0 Firestore reads)
 */
export async function autocompleteFromGlobalCatalog(input: {
  eanOrSku?: string;
  nombre?: string;
  marca?: string;
  volumen?: string;
}): Promise<{ exactMatch: CatalogoGlobalDoc | null; suggestions: CatalogoGlobalDoc[] }> {
  const localCatalog = await syncGlobalCatalogIncremental(false);

  // 1) Search by valid EAN
  const codeCheck = classifyEanOrSku(input.eanOrSku || "");
  if (codeCheck.kind === "ean") {
    const localEanHit = localCatalog.find(
      (it) => it.articleId === codeCheck.ean || it.eanUnidad === codeCheck.ean || it.eanCaja === codeCheck.ean
    );
    if (localEanHit) {
      return { exactMatch: localEanHit, suggestions: [localEanHit] };
    }
    try {
      const snap = await getDoc(doc(db, "catalogo_global", codeCheck.ean));
      if (snap.exists()) {
        const hit = docToCatalogoGlobal(snap.id, snap.data() as Record<string, unknown>);
        cachedItems = mergeCatalogItems(cachedItems, [hit]);
        miniSearchIndex = null;
        return { exactMatch: hit, suggestions: [hit] };
      }
    } catch {
      // Offline/graceful fallback
    }
  }

  // 2) Search by fallback key `k_` + hash(marca + nombreNorm + volumen)
  if (input.nombre?.trim()) {
    const fallbackId = buildGlobalArticleId({
      marca: input.marca || "",
      nombre: input.nombre,
      volumen: input.volumen || "750 ml",
    });
    const localKeyHit = localCatalog.find((it) => it.articleId === fallbackId);
    if (localKeyHit) {
      return { exactMatch: localKeyHit, suggestions: [localKeyHit] };
    }
    try {
      const snap = await getDoc(doc(db, "catalogo_global", fallbackId));
      if (snap.exists()) {
        const hit = docToCatalogoGlobal(snap.id, snap.data() as Record<string, unknown>);
        cachedItems = mergeCatalogItems(cachedItems, [hit]);
        miniSearchIndex = null;
        return { exactMatch: hit, suggestions: [hit] };
      }
    } catch {
      // Graceful miss
    }
  }

  // 3) Approximate search on local copy with MiniSearch
  const qText = [input.marca || "", input.nombre || "", codeCheck.kind === "sku" ? codeCheck.sku : ""]
    .join(" ")
    .trim();
  if (!qText || localCatalog.length === 0) {
    return { exactMatch: null, suggestions: [] };
  }

  const ms = getOrBuildMiniSearch(localCatalog);
  const hits = ms.search(qText).slice(0, 15);
  const byId = new Map(localCatalog.map((it) => [it.articleId, it]));
  const suggestions = hits
    .map((h) => byId.get(String(h.id)))
    .filter((x): x is CatalogoGlobalDoc => Boolean(x));

  return { exactMatch: null, suggestions };
}

export function searchGlobalCatalogMiniSearch(
  items: CatalogoGlobalDoc[],
  searchText: string
): CatalogoGlobalDoc[] {
  const clean = (searchText || "").trim();
  if (!clean) {
    return [...items].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  }
  const ms = getOrBuildMiniSearch(items);
  const results = ms.search(clean).slice(0, 120);
  const byId = new Map(items.map((it) => [it.articleId, it]));
  return results
    .map((r) => byId.get(String(r.id)))
    .filter((x): x is CatalogoGlobalDoc => Boolean(x));
}

/**
 * When a verified tenant saves a new article:
 * - First checks if it exists in `catalogo_global` (0 global writes if present).
 * - Otherwise, if `compartirEnGlobal === true`, creates `propuestas/{articleId}_{uid}` with ONLY descriptive fields.
 */
export async function resolveOrProposeGlobalArticle(input: {
  uid: string;
  emailVerified: boolean;
  comercioId: string;
  compartirEnGlobal: boolean;
  candidate: Parameters<typeof buildStrictDescriptiveFields>[0];
}): Promise<{ globalId: string; linkedExisting: boolean; proposed: boolean }> {
  const descriptive: GlobalDescriptiveFields = buildStrictDescriptiveFields(input.candidate);
  const articleId = buildGlobalArticleId({
    eanUnidad: descriptive.eanUnidad,
    marca: descriptive.marca,
    nombreNorm: descriptive.nombreNorm,
    volumen: descriptive.volumen,
  });

  // 1) Check global match first
  const lookup = await autocompleteFromGlobalCatalog({
    eanOrSku: descriptive.eanUnidad,
    nombre: descriptive.nombre,
    marca: descriptive.marca,
    volumen: descriptive.volumen,
  });
  if (lookup.exactMatch) {
    return { globalId: lookup.exactMatch.articleId, linkedExisting: true, proposed: false };
  }

  // 2) Submit proposal only if sharing enabled & email verified
  if (!input.compartirEnGlobal || !input.emailVerified || !input.uid || !input.comercioId) {
    return { globalId: "", linkedExisting: false, proposed: false };
  }

  const propuestaId = `${articleId}_${input.uid}`;
  const propRef = doc(db, "propuestas", propuestaId);
  try {
    const existingProp = await getDoc(propRef);
    if (existingProp.exists()) {
      return { globalId: articleId, linkedExisting: false, proposed: false };
    }
  } catch {
    // Proceed with create attempt if offline cache didn't resolve
  }

  const huella = computeDescriptiveHuella(descriptive);
  const propuestaPayload = {
    id: propuestaId,
    articleId,
    uid: input.uid,
    comercioId: input.comercioId,
    estado: "pendiente" as const,
    ...descriptive,
    huella,
    creadoEn: serverTimestamp(),
  };

  await setDoc(propRef, propuestaPayload);
  return { globalId: articleId, linkedExisting: false, proposed: true };
}

export async function reportGlobalCatalogArticle(input: {
  articleId: string;
  motivo: string;
  uid: string;
}): Promise<string> {
  const cleanMotivo = sanitizeDisplayText(input.motivo, 500);
  if (cleanMotivo.length < 3) {
    throw new Error("Indicá el motivo del reporte (mínimo 3 caracteres).");
  }
  const ref = await addDoc(collection(db, "reportes"), {
    articleId: input.articleId,
    motivo: cleanMotivo,
    uid: input.uid,
    resuelto: false,
    creadoEn: serverTimestamp(),
  });
  return ref.id;
}

// ===== SUPERADMIN MODERATION OPERATIONS (Strict custom claim role === 'superadmin') =====

export async function listGlobalPropuestas(
  estadoFilter: "pendiente" | "aprobada" | "rechazada" | "todas" = "pendiente"
): Promise<PropuestaGlobalDoc[]> {
  const qRef =
    estadoFilter === "todas"
      ? query(collection(db, "propuestas"), orderBy("creadoEn", "desc"), limit(300))
      : query(
          collection(db, "propuestas"),
          where("estado", "==", estadoFilter),
          orderBy("creadoEn", "desc"),
          limit(300)
        );
  const snap = await getDocs(qRef);
  return snap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    return {
      id: String(data.id || d.id),
      articleId: String(data.articleId || ""),
      uid: String(data.uid || ""),
      comercioId: String(data.comercioId || ""),
      estado:
        data.estado === "aprobada" || data.estado === "rechazada" ? data.estado : "pendiente",
      nombre: sanitizeDisplayText(data.nombre, 200),
      nombreNorm: sanitizeDisplayText(data.nombreNorm, 220),
      marca: sanitizeDisplayText(data.marca, 150),
      categoria: sanitizeDisplayText(data.categoria, 40) || "Otro",
      varietal: sanitizeDisplayText(data.varietal, 120),
      volumen: normalizeVolumenCanonico(String(data.volumen || ""), "750 ml"),
      region: sanitizeDisplayText(data.region, 150),
      eanUnidad: String(data.eanUnidad || ""),
      eanCaja: String(data.eanCaja || ""),
      unidadesPorCaja: Math.max(1, Math.round(Number(data.unidadesPorCaja) || 6)),
      imagenPath: sanitizeDisplayText(data.imagenPath, 500),
      huella: String(data.huella || ""),
      creadoEn: toIsoString(data.creadoEn),
    };
  });
}

export async function listGlobalReportes(onlyPending = true): Promise<ReporteGlobalDoc[]> {
  const qRef = onlyPending
    ? query(
        collection(db, "reportes"),
        where("resuelto", "==", false),
        orderBy("creadoEn", "desc"),
        limit(200)
      )
    : query(collection(db, "reportes"), orderBy("creadoEn", "desc"), limit(200));
  const snap = await getDocs(qRef);
  return snap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    return {
      id: d.id,
      articleId: String(data.articleId || ""),
      motivo: sanitizeDisplayText(data.motivo, 500),
      uid: String(data.uid || ""),
      resuelto: Boolean(data.resuelto),
      creadoEn: toIsoString(data.creadoEn),
    };
  });
}

/**
 * Finds pending proposals that qualify for auto-promotion:
 * valid EAN-8/13 AND >= 2 distinct comercios proposing matching descriptive `huella`.
 */
export function findAutoPromotableProposalGroups(
  pending: PropuestaGlobalDoc[]
): Array<{ articleId: string; huella: string; proposals: PropuestaGlobalDoc[] }> {
  const byKey = new Map<string, PropuestaGlobalDoc[]>();
  for (const p of pending) {
    if (p.estado !== "pendiente") continue;
    const eanCheck = classifyEanOrSku(p.eanUnidad);
    if (eanCheck.kind !== "ean") continue;
    const key = `${p.articleId}::${p.huella}`;
    const list = byKey.get(key) ?? [];
    list.push(p);
    byKey.set(key, list);
  }

  const eligible: Array<{ articleId: string; huella: string; proposals: PropuestaGlobalDoc[] }> = [];
  for (const [key, list] of byKey.entries()) {
    const distinctComercios = new Set(list.map((x) => x.comercioId).filter(Boolean));
    if (distinctComercios.size >= 2) {
      const [articleId, huella] = key.split("::");
      eligible.push({ articleId, huella, proposals: list });
    }
  }
  return eligible;
}

async function appendSuperadminAuditLog(entry: {
  actorUid: string;
  action: SuperadminAuditLogDoc["action"];
  targetId: string;
  summary: string;
}): Promise<void> {
  const logId = `sa_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await setDoc(doc(db, "superadminAuditLogs", logId), {
    id: logId,
    actorUid: entry.actorUid,
    action: entry.action,
    targetId: entry.targetId.slice(0, 200),
    summary: sanitizeDisplayText(entry.summary, 500),
    createdAt: serverTimestamp(),
  });
}

export async function approvePropuestaToGlobal(input: {
  actorUid: string;
  propuesta: PropuestaGlobalDoc;
  overrides?: Partial<GlobalDescriptiveFields>;
  extraConfirmations?: number;
}): Promise<string> {
  const merged = buildStrictDescriptiveFields({
    ...input.propuesta,
    ...input.overrides,
  });
  const finalArticleId = buildGlobalArticleId({
    eanUnidad: merged.eanUnidad,
    marca: merged.marca,
    nombreNorm: merged.nombreNorm,
    volumen: merged.volumen,
  });
  const huella = computeDescriptiveHuella(merged);
  const globalRef = doc(db, "catalogo_global", finalArticleId);
  const existingSnap = await getDoc(globalRef);

  const batch = writeBatch(db);
  if (existingSnap.exists()) {
    const prevConfirm = Number(existingSnap.data()?.confirmaciones) || 1;
    batch.update(globalRef, {
      ...merged,
      articleId: finalArticleId,
      estado: "aprobado",
      confirmaciones: prevConfirm + Math.max(1, input.extraConfirmations ?? 1),
      huella,
      actualizadoEn: serverTimestamp(),
    });
  } else {
    batch.set(globalRef, {
      ...merged,
      articleId: finalArticleId,
      estado: "aprobado",
      confirmaciones: Math.max(1, input.extraConfirmations ?? 1),
      huella,
      creadoEn: serverTimestamp(),
      actualizadoEn: serverTimestamp(),
    });
  }

  batch.update(doc(db, "propuestas", input.propuesta.id), {
    ...merged,
    huella,
    estado: "aprobada",
  });
  await batch.commit();

  await appendSuperadminAuditLog({
    actorUid: input.actorUid,
    action: input.overrides ? "edit_approve_proposal" : "approve_proposal",
    targetId: finalArticleId,
    summary: `Aprobó propuesta ${input.propuesta.id} -> catalogo_global/${finalArticleId}`,
  });

  return finalArticleId;
}

export async function batchApprovePropuestasToGlobal(input: {
  actorUid: string;
  propuestas: PropuestaGlobalDoc[];
}): Promise<number> {
  if (input.propuestas.length === 0) return 0;
  let approved = 0;
  // Group by target articleId to count distinct comercios accurately
  const byArticle = new Map<string, PropuestaGlobalDoc[]>();
  for (const p of input.propuestas) {
    const list = byArticle.get(p.articleId) ?? [];
    list.push(p);
    byArticle.set(p.articleId, list);
  }

  for (const [, group] of byArticle.entries()) {
    const lead = group[0];
    const distinctComercios = new Set(group.map((x) => x.comercioId)).size;
    await approvePropuestaToGlobal({
      actorUid: input.actorUid,
      propuesta: lead,
      extraConfirmations: distinctComercios,
    });
    if (group.length > 1) {
      const batch = writeBatch(db);
      for (const extra of group.slice(1)) {
        batch.update(doc(db, "propuestas", extra.id), { estado: "aprobada" });
      }
      await batch.commit();
    }
    approved += group.length;
  }

  await appendSuperadminAuditLog({
    actorUid: input.actorUid,
    action: "batch_approve_proposals",
    targetId: `${approved}_propuestas`,
    summary: `Aprobación en lote de ${approved} propuesta(s) al catálogo global`,
  });

  return approved;
}

export async function rejectPropuesta(input: {
  actorUid: string;
  propuestaId: string;
}): Promise<void> {
  await updateDoc(doc(db, "propuestas", input.propuestaId), {
    estado: "rechazada",
  });
  await appendSuperadminAuditLog({
    actorUid: input.actorUid,
    action: "reject_proposal",
    targetId: input.propuestaId,
    summary: `Rechazó propuesta ${input.propuestaId}`,
  });
}

export async function mergeGlobalDuplicates(input: {
  actorUid: string;
  sourceArticleId: string;
  targetArticleId: string;
}): Promise<void> {
  if (!input.sourceArticleId || !input.targetArticleId || input.sourceArticleId === input.targetArticleId) {
    throw new Error("Indicá dos artículos distintos para fusionar.");
  }
  const sourceRef = doc(db, "catalogo_global", input.sourceArticleId);
  const targetRef = doc(db, "catalogo_global", input.targetArticleId);
  const [srcSnap, tgtSnap] = await Promise.all([getDoc(sourceRef), getDoc(targetRef)]);
  if (!srcSnap.exists() || !tgtSnap.exists()) {
    throw new Error("Uno de los artículos no existe en catalogo_global.");
  }
  const srcConfirm = Number(srcSnap.data()?.confirmaciones) || 1;
  const tgtConfirm = Number(tgtSnap.data()?.confirmaciones) || 1;

  await updateDoc(targetRef, {
    confirmaciones: tgtConfirm + srcConfirm,
    actualizadoEn: serverTimestamp(),
  });
  await deleteDoc(sourceRef);
  await appendSuperadminAuditLog({
    actorUid: input.actorUid,
    action: "merge_global_articles",
    targetId: `${input.sourceArticleId}->${input.targetArticleId}`,
    summary: `Fusionó duplicado ${input.sourceArticleId} en ${input.targetArticleId}`,
  });
}

export async function resolveGlobalReporte(input: {
  actorUid: string;
  reporteId: string;
}): Promise<void> {
  await updateDoc(doc(db, "reportes", input.reporteId), {
    resuelto: true,
  });
  await appendSuperadminAuditLog({
    actorUid: input.actorUid,
    action: "resolve_report",
    targetId: input.reporteId,
    summary: `Marcó como resuelto el reporte ${input.reporteId}`,
  });
}

export { buildFallbackGlobalKey };
