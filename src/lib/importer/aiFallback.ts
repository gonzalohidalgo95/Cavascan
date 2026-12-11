import { authFetch } from "../authFetch";
import { normalizeNombreNorm, sanitizeDisplayText } from "../catalogIdentity";
import { inferBeverageCategory, type ExtractedListItem } from "../../types/wine";
import { saveProviderColumnMapping, type ProviderColumnMapping } from "./columnMapper";

export const MAX_AI_CLASSIFY_BATCH_ROWS = 40;
const AI_CACHE_STORAGE_KEY = "cavascan_import_ai_row_cache_v1";

export interface CachedAiRowResolution {
  nombreNorm: string;
  marca: string;
  categoria: string;
  varietal: string;
  updatedAt: number;
}

function loadAiRowCache(): Record<string, CachedAiRowResolution> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(AI_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedAiRowResolution>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveAiRowCache(cache: Record<string, CachedAiRowResolution>): void {
  if (typeof localStorage === "undefined") return;
  try {
    // Keep cache bounded to 3000 most recent resolutions
    const entries = Object.entries(cache);
    if (entries.length > 3000) {
      entries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
      const trimmed = Object.fromEntries(entries.slice(0, 3000));
      localStorage.setItem(AI_CACHE_STORAGE_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(AI_CACHE_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Non-blocking storage quota error
  }
}

export interface AiClassifyRowOutcome {
  resolvedCount: number;
  cacheHits: number;
  aiBatchesSent: number;
  updatedById: Map<string, Partial<ExtractedListItem>>;
  error?: string;
}

/**
 * Second-option AI enrichment:
 * - Only runs when explicitly requested by user (`"Resolver pendientes con IA"`).
 * - Checks local `nombreNorm` cache first (0 tokens/quota).
 * - Sends remaining unresolved rows (`categoria === 'Otro'` or `!bodega`, or all rows when mappingFailed) in batches of <= 40.
 * - Saves learned classifications to local cache & optional provider mapping.
 */
export async function resolvePendingRowsWithAiFallback(input: {
  rows: Array<{ id: string; extracted: ExtractedListItem; needsAiResolution?: boolean }>;
  mappingFailed?: boolean;
  providerKey?: string;
  columnMapping?: ProviderColumnMapping;
  tenantUid?: string;
  remainingMonthlyAiQuota?: number;
  isSuperAdmin?: boolean;
  onProgress?: (msg: string) => void;
  signal?: AbortSignal;
}): Promise<AiClassifyRowOutcome> {
  const targets = input.rows.filter(
    (r) =>
      input.mappingFailed ||
      r.needsAiResolution ||
      r.extracted.tipo === "Otro" ||
      !r.extracted.bodega?.trim()
  );

  const updatedById = new Map<string, Partial<ExtractedListItem>>();
  if (targets.length === 0) {
    return { resolvedCount: 0, cacheHits: 0, aiBatchesSent: 0, updatedById };
  }

  const cache = loadAiRowCache();
  const toSendToAi: Array<{ id: string; nombre: string; norm: string; currentTipo: string }> = [];
  let cacheHits = 0;

  for (const row of targets) {
    const norm = normalizeNombreNorm(row.extracted.nombre);
    const hit = norm ? cache[norm] : undefined;
    if (hit && (hit.marca || hit.categoria !== "Otro")) {
      cacheHits += 1;
      updatedById.set(row.id, {
        bodega: row.extracted.bodega || hit.marca,
        tipo:
          row.extracted.tipo === "Otro" && hit.categoria
            ? inferBeverageCategory(hit.categoria, row.extracted.nombre)
            : row.extracted.tipo,
        varietal: row.extracted.varietal || hit.varietal,
      });
    } else {
      toSendToAi.push({
        id: row.id,
        nombre: row.extracted.nombre,
        norm,
        currentTipo: row.extracted.tipo,
      });
    }
  }

  let aiBatchesSent = 0;
  let remainingQuota = input.isSuperAdmin
    ? 999999
    : Math.max(0, input.remainingMonthlyAiQuota ?? 0);

  for (let start = 0; start < toSendToAi.length; start += MAX_AI_CLASSIFY_BATCH_ROWS) {
    if (!input.isSuperAdmin && remainingQuota <= 0) {
      return {
        resolvedCount: updatedById.size,
        cacheHits,
        aiBatchesSent,
        updatedById,
        error: "Se alcanzó el tope mensual de consultas IA para este comercio.",
      };
    }

    const chunk = toSendToAi.slice(start, start + MAX_AI_CLASSIFY_BATCH_ROWS);
    const batchNum = Math.floor(start / MAX_AI_CLASSIFY_BATCH_ROWS) + 1;
    const totalBatches = Math.ceil(toSendToAi.length / MAX_AI_CLASSIFY_BATCH_ROWS);
    input.onProgress?.(`Clasificando pendientes con IA (lote ${batchNum}/${totalBatches})...`);

    const res = await authFetch("/api/wine/import-list", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: input.signal ?? AbortSignal.timeout(45000),
      body: JSON.stringify({
        mode: "classify_rows",
        rows: chunk.map((c, idx) => ({
          i: idx,
          nombre: c.nombre.slice(0, 180),
        })),
      }),
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      return {
        resolvedCount: updatedById.size,
        cacheHits,
        aiBatchesSent,
        updatedById,
        error: errBody.error || `Error de clasificación IA (${res.status}).`,
      };
    }

    aiBatchesSent += 1;
    remainingQuota = Math.max(0, remainingQuota - 1);

    const payload = (await res.json()) as {
      items?: Array<{ i: number; marca?: string; categoria?: string; varietal?: string }>;
    };

    for (const classified of payload.items || []) {
      const target = chunk[classified.i];
      if (!target) continue;
      const marca = sanitizeDisplayText(classified.marca || "", 150);
      const varietal = sanitizeDisplayText(classified.varietal || "", 120);
      const categoria = inferBeverageCategory(
        sanitizeDisplayText(classified.categoria || "", 40),
        `${target.nombre} ${varietal} ${marca}`
      );

      updatedById.set(target.id, {
        ...(marca ? { bodega: marca } : {}),
        ...(varietal ? { varietal } : {}),
        tipo: categoria,
      });

      if (target.norm) {
        cache[target.norm] = {
          nombreNorm: target.norm,
          marca,
          categoria,
          varietal,
          updatedAt: Date.now(),
        };
      }
    }
  }

  saveAiRowCache(cache);
  if (input.providerKey && input.columnMapping && Object.keys(input.columnMapping).length > 0) {
    void saveProviderColumnMapping(input.providerKey, input.columnMapping, input.tenantUid);
  }

  return {
    resolvedCount: updatedById.size,
    cacheHits,
    aiBatchesSent,
    updatedById,
  };
}
