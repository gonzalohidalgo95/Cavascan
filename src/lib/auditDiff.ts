import { formatLocalDateTimeEsAr, getActiveDeviceContext } from "./deviceIdentity";

export type AuditPrimitive = string | number | boolean | null;

const MAX_MAP_KEYS = 35;

function toAuditPrimitive(value: unknown): AuditPrimitive {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") return value.slice(0, 240);
  if (Array.isArray(value)) {
    return `${value.length} elemento(s)`;
  }
  if (typeof value === "object") {
    try {
      return JSON.stringify(value).slice(0, 240);
    } catch {
      return "[objeto]";
    }
  }
  return String(value).slice(0, 240);
}

export function sanitizeAuditSnapshot(
  input: Record<string, unknown> | null | undefined,
  maxKeys = MAX_MAP_KEYS
): Record<string, AuditPrimitive> | null {
  if (!input || typeof input !== "object") return null;
  const out: Record<string, AuditPrimitive> = {};
  let count = 0;
  for (const [key, rawVal] of Object.entries(input)) {
    if (count >= maxKeys) break;
    if (rawVal === undefined) continue;
    const cleanKey = key.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 60);
    if (!cleanKey) continue;
    out[cleanKey] = toAuditPrimitive(rawVal);
    count++;
  }
  return count > 0 ? out : null;
}

export interface DiffResult {
  oldValues: Record<string, AuditPrimitive> | null;
  newValues: Record<string, AuditPrimitive> | null;
  changedKeys: string[];
  changedSummary: string;
}

const CURRENCY_LIKE_KEYS = new Set([
  "precio",
  "precioMayorista",
  "costo",
  "total",
  "subtotal",
  "amount",
  "adjustmentAmount",
  "discountAmount",
  "cashTendered",
  "changeDue",
  "ivaAmount",
]);

function formatValueForHuman(key: string, val: AuditPrimitive): string {
  if (val === null || val === "") return "vacío";
  if (typeof val === "boolean") return val ? "Sí" : "No";
  if (typeof val === "number") {
    if (CURRENCY_LIKE_KEYS.has(key) || /precio|total|monto|amount|cost|subtotal/i.test(key)) {
      return `$${val.toLocaleString("es-AR")}`;
    }
    return val.toLocaleString("es-AR");
  }
  return String(val);
}

export function computeEntityDiff(
  prev: Record<string, unknown> | null | undefined,
  next: Record<string, unknown> | null | undefined,
  fieldLabels: Record<string, string> = {}
): DiffResult {
  if (!prev && !next) {
    return { oldValues: null, newValues: null, changedKeys: [], changedSummary: "" };
  }
  if (!prev && next) {
    const cleanNext = sanitizeAuditSnapshot(next);
    return {
      oldValues: null,
      newValues: cleanNext,
      changedKeys: cleanNext ? Object.keys(cleanNext) : [],
      changedSummary: "",
    };
  }
  if (prev && !next) {
    const cleanPrev = sanitizeAuditSnapshot(prev);
    return {
      oldValues: cleanPrev,
      newValues: null,
      changedKeys: cleanPrev ? Object.keys(cleanPrev) : [],
      changedSummary: "",
    };
  }

  const oldMap: Record<string, AuditPrimitive> = {};
  const newMap: Record<string, AuditPrimitive> = {};
  const changedKeys: string[] = [];
  const phrases: string[] = [];

  const allKeys = Array.from(new Set([...Object.keys(prev!), ...Object.keys(next!)]));
  for (const key of allKeys) {
    if (changedKeys.length >= MAX_MAP_KEYS) break;
    const pVal = toAuditPrimitive(prev![key]);
    const nVal = toAuditPrimitive(next![key]);
    if (pVal === nVal) continue;
    if ((pVal === null || pVal === "") && (nVal === null || nVal === "")) continue;

    oldMap[key] = pVal;
    newMap[key] = nVal;
    changedKeys.push(key);

    if (phrases.length < 3) {
      const label = fieldLabels[key] || key;
      phrases.push(
        `cambió ${label} de ${formatValueForHuman(key, pVal)} a ${formatValueForHuman(key, nVal)}`
      );
    }
  }

  const extraCount = changedKeys.length - phrases.length;
  const changedSummary =
    phrases.length > 0
      ? phrases.join("; ") + (extraCount > 0 ? ` (+${extraCount} cambio/s más)` : "")
      : "";

  return {
    oldValues: changedKeys.length > 0 ? oldMap : null,
    newValues: changedKeys.length > 0 ? newMap : null,
    changedKeys,
    changedSummary,
  };
}

export function buildAuditReadablePhrase(params: {
  actorLabel: string;
  verb: string;
  targetLabel: string;
  changedSummary?: string;
  deviceName?: string;
  localTimestamp?: string;
}): string {
  const ctx = getActiveDeviceContext();
  const when = params.localTimestamp || formatLocalDateTimeEsAr(new Date(), ctx.timezone);
  const who = (params.actorLabel || "Usuario").trim();
  const dev = (params.deviceName || ctx.deviceName || "Dispositivo web").trim();
  const detail = params.changedSummary ? ` (${params.changedSummary})` : "";
  return `El ${when}, ${who} ${params.verb} ${params.targetLabel} desde el dispositivo '${dev}'${detail}.`.slice(
    0,
    500
  );
}
