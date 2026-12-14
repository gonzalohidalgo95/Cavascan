import {
  collection,
  doc,
  documentId,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type WriteBatch,
} from "firebase/firestore";
import { db, isFirestoreQuotaError } from "../firebase";
import {
  buildGlobalArticleId,
  buildStrictDescriptiveFields,
  classifyEanOrSku,
  computeDescriptiveHuella,
  normalizeNombreNorm,
  normalizeVolumenCanonico,
  sanitizeDisplayText,
  stableHashHex,
} from "../catalogIdentity";
import type { ImportacionCheckpointDoc } from "../../types/globalCatalog";
import { getCategoryFieldProfile, type WineItem } from "../../types/wine";

export const MAX_WRITE_BATCH_DOCS = 400;
export const SERIAL_WRITE_CHUNK_DOCS = 100;
export const MAX_BATCH_RETRIES = 3;

export interface ImportBatchEntryInput {
  id: string;
  wine: WineItem;
  isUpdate: boolean;
  huella: string;
}

export interface BatchWriteProgress {
  completed: number;
  total: number;
  batchIndex: number;
  totalBatches: number;
  created: number;
  updated: number;
  label: string;
  stage?: "preparing" | "committing" | "confirmed";
  inFlightCount?: number;
  committedIdsChunk?: string[];
}

export interface BatchWriteResult {
  importId: string;
  estado: ImportacionCheckpointDoc["estado"];
  createdIds: string[];
  updatedIds: string[];
  failedIds: Array<{ id: string; nombre: string; reason: string }>;
  pausedByQuota: boolean;
  ultimoLote: number;
  errorMessage?: string;
}

const PAUSED_CHECKPOINT_STORAGE_KEY = "cavascan_paused_import_checkpoint_v1";
const IDB_QUEUE_DB_NAME = "cavascan_import_queue_v2";
const IDB_QUEUE_STORE_NAME = "queues";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function commitSerialBatchWithRetry(
  batch: WriteBatch,
  maxRetries = MAX_BATCH_RETRIES
): Promise<void> {
  let attempt = 0;
  while (true) {
    try {
      await batch.commit();
      return;
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        throw err;
      }
      attempt += 1;
      if (attempt >= maxRetries) {
        throw err;
      }
      await sleep(600 * Math.pow(2, attempt - 1));
    }
  }
}

/**
 * Deterministic tenant article ID so re-importing the same file/article never creates duplicates.
 */
export function buildDeterministicImportArticleId(input: {
  codigoBarra?: string;
  sku?: string;
  nombre: string;
  bodega?: string;
  volumen?: string;
}): string {
  const codeCheck = classifyEanOrSku(input.codigoBarra || input.sku || "");
  if (codeCheck.kind === "ean") {
    return `art_${codeCheck.ean}`;
  }
  const canonicalKey = [
    normalizeNombreNorm(input.bodega || ""),
    normalizeNombreNorm(input.nombre),
    normalizeNombreNorm(normalizeVolumenCanonico(input.volumen, "750 ml")),
    codeCheck.kind === "sku" ? codeCheck.sku.toLowerCase() : "",
  ].join("|");
  return `art_k_${stableHashHex(canonicalKey)}`;
}

export function buildComercioArticuloWritePayload(
  wine: WineItem,
  articuloId: string,
  huellaOverride?: string,
  isUpdate = false
): Record<string, unknown> {
  const nombre = sanitizeDisplayText(wine.nombre, 200) || "Producto";
  const marca = sanitizeDisplayText(wine.bodega, 150);
  const varietal = sanitizeDisplayText(wine.varietal, 120);
  const region = sanitizeDisplayText(wine.region, 150);
  const defaultVol = getCategoryFieldProfile(wine.tipo).defaultVolume || "750 ml";
  const volumen = normalizeVolumenCanonico(wine.volumen, defaultVol);
  const codeCheck = classifyEanOrSku(wine.codigoBarra || wine.sku || "");
  const eanUnidad = codeCheck.kind === "ean" ? codeCheck.ean : "";
  const sku = codeCheck.kind === "sku" ? codeCheck.sku : sanitizeDisplayText(wine.sku || "", 64);

  const rawBox = String(wine.codigoBarraCaja || "").replace(/\s+/g, "").slice(0, 64);
  const eanCaja = /^\d{8,14}$/.test(rawBox) ? rawBox : "";
  const unidadesPorCaja = Math.min(10_000, Math.max(1, Math.round(Number(wine.unidadesPorCaja) || 6)));
  const imagenPath = sanitizeDisplayText(wine.imagenPath ?? wine.storeImageUrl ?? "", 500);

  const descriptive = buildStrictDescriptiveFields({
    nombre,
    marca,
    categoria: wine.tipo,
    varietal,
    volumen,
    region,
    eanUnidad,
    eanCaja,
    unidadesPorCaja,
    imagenPath,
  });

  const globalId =
    sanitizeDisplayText(wine.globalId || "", 128) ||
    buildGlobalArticleId({
      eanUnidad: descriptive.eanUnidad,
      marca: descriptive.marca,
      nombreNorm: descriptive.nombreNorm,
      volumen: descriptive.volumen,
    });

  const huella = sanitizeDisplayText(huellaOverride || computeDescriptiveHuella(descriptive), 64);
  const stock = Math.min(100_000, Math.max(-100_000, Math.round(Number(wine.cantidad) || 0)));

  const numOrNull = (val: number | null | undefined, max = 1_000_000_000) =>
    val !== null && val !== undefined && Number.isFinite(val) && val >= 0
      ? Math.min(max, Math.round(val * 100) / 100)
      : null;

  const base: Record<string, unknown> = {
    id: articuloId,
    globalId,
    nombre: descriptive.nombre,
    marca: descriptive.marca,
    categoria: descriptive.categoria,
    varietal: descriptive.varietal,
    volumen: descriptive.volumen,
    cosecha: sanitizeDisplayText(wine.cosecha || "", 32),
    region: descriptive.region,
    sku,
    eanUnidad: descriptive.eanUnidad,
    eanCaja: descriptive.eanCaja,
    unidadesPorCaja: descriptive.unidadesPorCaja,
    costo: numOrNull(wine.costo),
    margenMinorista: numOrNull(wine.markupValue, 1_000_000),
    margenMayorista: numOrNull(wine.wholesaleMarkupValue, 1_000_000),
    precioMinorista: numOrNull(wine.precio),
    precioMayorista: numOrNull(wine.precioMayorista),
    precioEtiqueta: numOrNull(wine.precioEtiqueta),
    precioSugeridoBodega: numOrNull(wine.precioSugeridoBodega),
    stock,
    proveedorId: sanitizeDisplayText(wine.supplierIds?.[0] || "", 128),
    notas: sanitizeDisplayText(wine.notas || "", 1000),
    imagenPath: descriptive.imagenPath,
    activo: !Boolean(wine.outOfStock && stock <= 0),
    huella,
    actualizadoEn: serverTimestamp(),
  };

  if (!isUpdate) {
    base.creadoEn = serverTimestamp();
  }
  return base;
}

export interface PausedImportCheckpointState {
  importId: string;
  archivo: string;
  comercioId: string;
  entries: ImportBatchEntryInput[];
  nextBatchIndex: number;
  sinCambios: number;
  descartados: number;
  createdIds: string[];
  updatedIds: string[];
  savedAt: number;
  queueMode?: "active" | "paused_quota" | "interrupted";
  ivaMultiplier?: number;
  importWithPrices?: boolean;
  priceImportMode?: string;
  retailMarginPct?: number;
  winesCreates?: WineItem[];
  winesUpdates?: WineItem[];
  committedWineIds?: string[];
}

function openImportQueueIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_QUEUE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const dbInst = req.result;
        if (!dbInst.objectStoreNames.contains(IDB_QUEUE_STORE_NAME)) {
          dbInst.createObjectStore(IDB_QUEUE_STORE_NAME, { keyPath: "comercioId" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function persistPausedImportCheckpointLocal(state: PausedImportCheckpointState): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(PAUSED_CHECKPOINT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota limit on large catalogs; IndexedDB remains primary
  }
}

export async function saveActiveImportQueue(
  state: PausedImportCheckpointState
): Promise<void> {
  const normalized: PausedImportCheckpointState = {
    ...state,
    queueMode: state.queueMode ?? "active",
    savedAt: Date.now(),
  };
  persistPausedImportCheckpointLocal(normalized);

  const idb = await openImportQueueIdb();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(IDB_QUEUE_STORE_NAME, "readwrite");
      tx.objectStore(IDB_QUEUE_STORE_NAME).put(normalized);
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        resolve();
      };
    } catch {
      try {
        idb.close();
      } catch {
        // Ignore
      }
      resolve();
    }
  });
}

export async function loadActiveImportQueue(
  comercioId: string
): Promise<PausedImportCheckpointState | null> {
  if (!comercioId) return null;
  const idb = await openImportQueueIdb();
  if (idb) {
    const idbResult = await new Promise<PausedImportCheckpointState | null>((resolve) => {
      try {
        const tx = idb.transaction(IDB_QUEUE_STORE_NAME, "readonly");
        const req = tx.objectStore(IDB_QUEUE_STORE_NAME).get(comercioId);
        req.onsuccess = () => {
          const val = req.result as PausedImportCheckpointState | undefined;
          idb.close();
          if (val && val.comercioId === comercioId && Array.isArray(val.entries)) {
            resolve(val);
          } else {
            resolve(null);
          }
        };
        req.onerror = () => {
          idb.close();
          resolve(null);
        };
      } catch {
        try {
          idb.close();
        } catch {
          // Ignore
        }
        resolve(null);
      }
    });
    if (idbResult) {
      return idbResult;
    }
  }
  return loadPausedImportCheckpoint(comercioId);
}

export async function clearActiveImportQueue(comercioId?: string): Promise<void> {
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(PAUSED_CHECKPOINT_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
  const idb = await openImportQueueIdb();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(IDB_QUEUE_STORE_NAME, "readwrite");
      const store = tx.objectStore(IDB_QUEUE_STORE_NAME);
      if (comercioId) {
        store.delete(comercioId);
      } else {
        store.clear();
      }
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        resolve();
      };
    } catch {
      try {
        idb.close();
      } catch {
        // Ignore
      }
      resolve();
    }
  });
}

export function loadPausedImportCheckpoint(comercioId: string): PausedImportCheckpointState | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(PAUSED_CHECKPOINT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PausedImportCheckpointState;
    if (!parsed || parsed.comercioId !== comercioId || !Array.isArray(parsed.entries)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPausedImportCheckpoint(comercioId?: string): void {
  void clearActiveImportQueue(comercioId);
}

async function writeImportCheckpointDoc(
  comercioId: string,
  payload: {
    id: string;
    archivo: string;
    estado: ImportacionCheckpointDoc["estado"];
    total: number;
    procesados: number;
    creados: number;
    modificados: number;
    sinCambios: number;
    descartados: number;
    errores: number;
    ultimoLote: number;
    mensajeError?: string;
    isCreate: boolean;
  }
): Promise<void> {
  try {
    const ref = doc(db, "comercios", comercioId, "importaciones", payload.id);
    const body: Record<string, unknown> = {
      id: payload.id,
      archivo: sanitizeDisplayText(payload.archivo, 200) || "importacion",
      estado: payload.estado,
      total: Math.max(0, Math.round(payload.total)),
      procesados: Math.max(0, Math.round(payload.procesados)),
      creados: Math.max(0, Math.round(payload.creados)),
      modificados: Math.max(0, Math.round(payload.modificados)),
      sinCambios: Math.max(0, Math.round(payload.sinCambios)),
      descartados: Math.max(0, Math.round(payload.descartados)),
      errores: Math.max(0, Math.round(payload.errores)),
      ultimoLote: Math.max(0, Math.round(payload.ultimoLote)),
      ...(payload.mensajeError
        ? { mensajeError: sanitizeDisplayText(payload.mensajeError, 500) }
        : {}),
      actualizadoEn: serverTimestamp(),
    };
    if (payload.isCreate) {
      await setDoc(ref, {
        ...body,
        creadoEn: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, body);
    }
  } catch {
    // Non-blocking checkpoint audit
  }
}

/**
 * Writes ONLY new or modified tenant articles into `comercios/{comercioId}/articulos/{id}`
 * using serial `writeBatch` (max 100 docs per mobile-safe commit, strictly below 400 cap),
 * up to 3 exponential retries, daily/import caps, and IndexedDB + Firestore resume checkpointing.
 */
export async function executeSerialTenantImportBatches(input: {
  comercioId: string;
  archivo: string;
  entries: ImportBatchEntryInput[];
  sinCambiosCount: number;
  descartadosCount: number;
  maxArticulosImportacion?: number;
  maxEscriturasDia?: number;
  escriturasHoyCantidad?: number;
  resumeFromBatchIndex?: number;
  existingImportId?: string;
  priorCreatedIds?: string[];
  priorUpdatedIds?: string[];
  onProgress?: (progress: BatchWriteProgress) => void;
}): Promise<BatchWriteResult> {
  const importId =
    input.existingImportId || `imp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  const maxPerImport = input.maxArticulosImportacion ?? 10_000;
  const maxPerDay = input.maxEscriturasDia ?? 20_000;
  const usedToday = Math.max(0, input.escriturasHoyCantidad ?? 0);
  const remainingToday = Math.max(0, maxPerDay - usedToday);

  if (input.entries.length > maxPerImport) {
    return {
      importId,
      estado: "error",
      createdIds: [],
      updatedIds: [],
      failedIds: [],
      pausedByQuota: false,
      ultimoLote: 0,
      errorMessage: `Esta importación tiene ${input.entries.length} artículos por escribir y supera el límite de ${maxPerImport} por importación de tu plan.`,
    };
  }

  if (input.entries.length > remainingToday && remainingToday > 0) {
    return {
      importId,
      estado: "pausada_cuota",
      createdIds: [],
      updatedIds: [],
      failedIds: [],
      pausedByQuota: true,
      ultimoLote: 0,
      errorMessage: `Cupo diario de escrituras insuficiente (${remainingToday} disponibles de ${maxPerDay}).`,
    };
  }

  const chunkSize = Math.min(MAX_WRITE_BATCH_DOCS, SERIAL_WRITE_CHUNK_DOCS);
  const totalBatches = Math.max(1, Math.ceil(input.entries.length / chunkSize));
  const startBatch = Math.max(0, input.resumeFromBatchIndex ?? 0);
  const createdIds = [...(input.priorCreatedIds ?? [])];
  const updatedIds = [...(input.priorUpdatedIds ?? [])];
  const failedIds: Array<{ id: string; nombre: string; reason: string }> = [];

  await writeImportCheckpointDoc(input.comercioId, {
    id: importId,
    archivo: input.archivo,
    estado: "en_progreso",
    total: input.entries.length + input.sinCambiosCount + input.descartadosCount,
    procesados: createdIds.length + updatedIds.length,
    creados: createdIds.length,
    modificados: updatedIds.length,
    sinCambios: input.sinCambiosCount,
    descartados: input.descartadosCount,
    errores: 0,
    ultimoLote: startBatch,
    isCreate: !input.existingImportId,
  });

  if (input.entries.length === 0) {
    await clearActiveImportQueue(input.comercioId);
    await writeImportCheckpointDoc(input.comercioId, {
      id: importId,
      archivo: input.archivo,
      estado: "completada",
      total: input.sinCambiosCount + input.descartadosCount,
      procesados: 0,
      creados: 0,
      modificados: 0,
      sinCambios: input.sinCambiosCount,
      descartados: input.descartadosCount,
      errores: 0,
      ultimoLote: 0,
      isCreate: false,
    });
    return {
      importId,
      estado: "completada",
      createdIds: [],
      updatedIds: [],
      failedIds: [],
      pausedByQuota: false,
      ultimoLote: 0,
    };
  }

  await saveActiveImportQueue({
    importId,
    archivo: input.archivo,
    comercioId: input.comercioId,
    entries: input.entries,
    nextBatchIndex: startBatch,
    sinCambios: input.sinCambiosCount,
    descartados: input.descartadosCount,
    createdIds,
    updatedIds,
    savedAt: Date.now(),
    queueMode: "active",
  });

  for (let bIdx = startBatch; bIdx < totalBatches; bIdx++) {
    const chunk = input.entries.slice(
      bIdx * chunkSize,
      (bIdx + 1) * chunkSize
    );

    input.onProgress?.({
      completed: createdIds.length + updatedIds.length,
      total: input.entries.length,
      batchIndex: bIdx + 1,
      totalBatches,
      created: createdIds.length,
      updated: updatedIds.length,
      stage: "committing",
      inFlightCount: chunk.length,
      label: `Confirmando escritura en nube — lote ${bIdx + 1} de ${totalBatches} (${chunk.length} ítems en envío)...`,
    });

    const batch = writeBatch(db);
    for (const item of chunk) {
      const articuloId =
        sanitizeDisplayText(item.wine.id, 128).replace(/[^a-zA-Z0-9_-]/g, "_") ||
        buildDeterministicImportArticleId({
          codigoBarra: item.wine.codigoBarra,
          sku: item.wine.sku,
          nombre: item.wine.nombre,
          bodega: item.wine.bodega,
          volumen: item.wine.volumen,
        });
      const ref = doc(db, "comercios", input.comercioId, "articulos", articuloId);
      const payload = buildComercioArticuloWritePayload(item.wine, articuloId, item.huella, item.isUpdate);
      batch.set(ref, payload, { merge: true });
    }

    try {
      await commitSerialBatchWithRetry(batch, MAX_BATCH_RETRIES);
      const committedIdsChunk: string[] = [];
      for (const item of chunk) {
        if (item.isUpdate) updatedIds.push(item.wine.id);
        else createdIds.push(item.wine.id);
        committedIdsChunk.push(item.wine.id);
      }

      await saveActiveImportQueue({
        importId,
        archivo: input.archivo,
        comercioId: input.comercioId,
        entries: input.entries,
        nextBatchIndex: bIdx + 1,
        sinCambios: input.sinCambiosCount,
        descartados: input.descartadosCount,
        createdIds,
        updatedIds,
        savedAt: Date.now(),
        queueMode: "active",
      });

      input.onProgress?.({
        completed: createdIds.length + updatedIds.length,
        total: input.entries.length,
        batchIndex: bIdx + 1,
        totalBatches,
        created: createdIds.length,
        updated: updatedIds.length,
        stage: "confirmed",
        committedIdsChunk,
        label: `Lote ${bIdx + 1} de ${totalBatches} confirmado (${createdIds.length + updatedIds.length}/${input.entries.length} guardados).`,
      });

      await writeImportCheckpointDoc(input.comercioId, {
        id: importId,
        archivo: input.archivo,
        estado: "en_progreso",
        total: input.entries.length + input.sinCambiosCount + input.descartadosCount,
        procesados: createdIds.length + updatedIds.length,
        creados: createdIds.length,
        modificados: updatedIds.length,
        sinCambios: input.sinCambiosCount,
        descartados: input.descartadosCount,
        errores: failedIds.length,
        ultimoLote: bIdx + 1,
        isCreate: false,
      });
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        const msg = "Cuota de Firestore alcanzada (resource-exhausted). Guardamos el punto exacto para reanudar.";
        await saveActiveImportQueue({
          importId,
          archivo: input.archivo,
          comercioId: input.comercioId,
          entries: input.entries,
          nextBatchIndex: bIdx,
          sinCambios: input.sinCambiosCount,
          descartados: input.descartadosCount,
          createdIds,
          updatedIds,
          savedAt: Date.now(),
          queueMode: "paused_quota",
        });
        await writeImportCheckpointDoc(input.comercioId, {
          id: importId,
          archivo: input.archivo,
          estado: "pausada_cuota",
          total: input.entries.length + input.sinCambiosCount + input.descartadosCount,
          procesados: createdIds.length + updatedIds.length,
          creados: createdIds.length,
          modificados: updatedIds.length,
          sinCambios: input.sinCambiosCount,
          descartados: input.descartadosCount,
          errores: failedIds.length,
          ultimoLote: bIdx,
          mensajeError: msg,
          isCreate: false,
        });
        return {
          importId,
          estado: "pausada_cuota",
          createdIds,
          updatedIds,
          failedIds,
          pausedByQuota: true,
          ultimoLote: bIdx,
          errorMessage: msg,
        };
      }
      for (const item of chunk) {
        failedIds.push({
          id: item.wine.id,
          nombre: item.wine.nombre,
          reason: err instanceof Error ? err.message.slice(0, 140) : "Error de lote",
        });
      }
    }
  }

  await clearActiveImportQueue(input.comercioId);
  const finalState: ImportacionCheckpointDoc["estado"] =
    failedIds.length > 0 && createdIds.length === 0 && updatedIds.length === 0 ? "error" : "completada";

  await writeImportCheckpointDoc(input.comercioId, {
    id: importId,
    archivo: input.archivo,
    estado: finalState,
    total: input.entries.length + input.sinCambiosCount + input.descartadosCount,
    procesados: createdIds.length + updatedIds.length,
    creados: createdIds.length,
    modificados: updatedIds.length,
    sinCambios: input.sinCambiosCount,
    descartados: input.descartadosCount,
    errores: failedIds.length,
    ultimoLote: totalBatches,
    isCreate: false,
  });

  return {
    importId,
    estado: finalState,
    createdIds,
    updatedIds,
    failedIds,
    pausedByQuota: false,
    ultimoLote: totalBatches,
  };
}
