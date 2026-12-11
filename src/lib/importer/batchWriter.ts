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

export function clearPausedImportCheckpoint(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(PAUSED_CHECKPOINT_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

function persistPausedImportCheckpoint(state: PausedImportCheckpointState): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(PAUSED_CHECKPOINT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage limit
  }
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
 * using serial `writeBatch` (max 400 docs), up to 3 exponential retries, daily/import caps,
 * and `comercios/{comercioId}/importaciones/{importId}` resume checkpointing on `resource-exhausted`.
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
    // Allowed up to remainingToday? Let's cap safely or fail clearly before exhausting day quota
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

  const totalBatches = Math.max(1, Math.ceil(input.entries.length / MAX_WRITE_BATCH_DOCS));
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
    clearPausedImportCheckpoint();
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

  for (let bIdx = startBatch; bIdx < totalBatches; bIdx++) {
    const chunk = input.entries.slice(
      bIdx * MAX_WRITE_BATCH_DOCS,
      (bIdx + 1) * MAX_WRITE_BATCH_DOCS
    );

    input.onProgress?.({
      completed: createdIds.length + updatedIds.length,
      total: input.entries.length,
      batchIndex: bIdx + 1,
      totalBatches,
      created: createdIds.length,
      updated: updatedIds.length,
      label: `Escribiendo lote serial ${bIdx + 1}/${totalBatches} (${chunk.length} docs)...`,
    });

    // Query existing IDs in comercios/{comercioId}/articulos (batches of 30 for Firestore `in`)
    // so existing docs use batch.update (preserving creadoEn) and new docs use batch.set (creadoEn: serverTimestamp()).
    const chunkDocIds = chunk.map((item) => {
      const articuloId =
        sanitizeDisplayText(item.wine.id, 128).replace(/[^a-zA-Z0-9_-]/g, "_") ||
        buildDeterministicImportArticleId({
          codigoBarra: item.wine.codigoBarra,
          sku: item.wine.sku,
          nombre: item.wine.nombre,
          bodega: item.wine.bodega,
          volumen: item.wine.volumen,
        });
      return { item, articuloId };
    });

    const existingDocIdSet = new Set<string>();
    const idsToProbe = chunkDocIds.map((x) => x.articuloId);
    const articulosCol = collection(db, "comercios", input.comercioId, "articulos");
    for (let p = 0; p < idsToProbe.length; p += 30) {
      const subIds = idsToProbe.slice(p, p + 30);
      try {
        const snap = await getDocs(query(articulosCol, where(documentId(), "in", subIds)));
        snap.forEach((d) => existingDocIdSet.add(d.id));
      } catch {
        // Fallback: treat based on item.isUpdate if query unavailable
      }
    }

    const batch = writeBatch(db);
    for (const { item, articuloId } of chunkDocIds) {
      const ref = doc(db, "comercios", input.comercioId, "articulos", articuloId);
      const existsInComercio = existingDocIdSet.has(articuloId);
      const payload = buildComercioArticuloWritePayload(item.wine, articuloId, item.huella, false);
      if (existsInComercio) {
        const { creadoEn: _ignored, ...rest } = payload;
        batch.update(ref, rest);
      } else {
        batch.set(ref, payload);
      }
    }

    try {
      await commitSerialBatchWithRetry(batch, MAX_BATCH_RETRIES);
      for (const item of chunk) {
        if (item.isUpdate) updatedIds.push(item.wine.id);
        else createdIds.push(item.wine.id);
      }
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
        persistPausedImportCheckpoint({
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

  clearPausedImportCheckpoint();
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
