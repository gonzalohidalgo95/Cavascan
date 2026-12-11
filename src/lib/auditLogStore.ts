import {
  collection,
  doc,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from "firebase/firestore";
import {
  db,
  handleFirestoreError,
  isFirestoreOfflineError,
  isFirestoreQuotaError,
  OperationType,
  subscribeResilientQuery,
} from "./firebase";
import { formatLocalDateTimeEsAr, getActiveDeviceContext } from "./deviceIdentity";
import type { AuditPrimitive } from "./auditDiff";

export type AuditActionType =
  | "wine_create"
  | "wine_update"
  | "wine_batch_price_update"
  | "wine_batch_stock_update"
  | "wine_delete"
  | "wine_clear_all"
  | "pos_sale_create"
  | "pos_sale_update"
  | "pos_sale_void"
  | "pos_sale_delete"
  | "purchase_create"
  | "purchase_update"
  | "purchase_delete"
  | "supplier_payment_create"
  | "supplier_payment_check_update"
  | "supplier_payment_delete"
  | "customer_create"
  | "customer_update"
  | "customer_delete"
  | "web_order_confirm"
  | "web_order_cancel"
  | "employee_add"
  | "employee_toggle"
  | "employee_remove"
  | "device_register"
  | "device_rename"
  | "device_revoke"
  | "device_restore"
  | "backup_restore"
  | "import_commit"
  | "arca_config_update"
  | "arca_invoice_emit"
  | "arca_credit_note_emit"
  | "audit_governance_update";

export type AuditModuleType =
  | "ventas"
  | "compras"
  | "pagos"
  | "inventario"
  | "clientes"
  | "empleados"
  | "dispositivos"
  | "arca"
  | "sistema";

export type AuditOperationType = "CREATE" | "UPDATE" | "DELETE";

export interface AuditLogEntry {
  id: string;
  ownerId: string;
  actorUid: string;
  actorEmail: string;
  actorName?: string;
  actorRole: "owner" | "employee" | "superadmin";
  action: AuditActionType;
  module: AuditModuleType;
  operation: AuditOperationType;
  targetType: string;
  targetId: string;
  deviceId: string;
  deviceName: string;
  ipAddress: string;
  userAgent: string;
  localTimestamp: string;
  timezone: string;
  oldValues: Record<string, AuditPrimitive> | null;
  newValues: Record<string, AuditPrimitive> | null;
  readablePhrase: string;
  summary: string;
  createdAt: string;
}

function clampStr(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

function sanitizeId(raw: string, fallbackPrefix = "aud"): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 128);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

export function inferAuditModule(action: AuditActionType, targetType = ""): AuditModuleType {
  if (action.startsWith("pos_sale") || action.startsWith("web_order")) return "ventas";
  if (action.startsWith("purchase_")) return "compras";
  if (action.startsWith("supplier_payment")) return "pagos";
  if (action.startsWith("wine_") || action === "import_commit") return "inventario";
  if (action.startsWith("customer_")) return "clientes";
  if (action.startsWith("employee_")) return "empleados";
  if (action.startsWith("device_")) return "dispositivos";
  if (action.startsWith("arca_")) return "arca";
  if (targetType === "pos_sale") return "ventas";
  if (targetType === "purchase") return "compras";
  if (targetType === "supplier_payment") return "pagos";
  if (targetType === "wine" || targetType === "inventory") return "inventario";
  if (targetType === "device") return "dispositivos";
  return "sistema";
}

export function inferAuditOperation(action: AuditActionType): AuditOperationType {
  if (action.endsWith("_create") || action === "employee_add" || action === "device_register" || action === "arca_invoice_emit" || action === "arca_credit_note_emit" || action === "import_commit") {
    return "CREATE";
  }
  if (action.endsWith("_delete") || action === "wine_clear_all" || action === "employee_remove") {
    return "DELETE";
  }
  return "UPDATE";
}

function normalizeAuditValuesMap(raw: unknown): Record<string, AuditPrimitive> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, AuditPrimitive> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 35) break;
    if (v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      out[k] = typeof v === "string" ? v.slice(0, 240) : v;
      count++;
    } else if (v !== undefined) {
      out[k] = String(v).slice(0, 240);
      count++;
    }
  }
  return count > 0 ? out : null;
}

export async function logTenantAuditEvent(input: {
  ownerId: string;
  actorUid: string;
  actorEmail: string;
  actorName?: string;
  actorRole: "owner" | "employee" | "superadmin";
  action: AuditActionType;
  module?: AuditModuleType;
  operation?: AuditOperationType;
  targetType: string;
  targetId: string;
  summary: string;
  readablePhrase?: string;
  oldValues?: Record<string, AuditPrimitive> | null;
  newValues?: Record<string, AuditPrimitive> | null;
}): Promise<void> {
  if (!input.ownerId || !input.actorUid) return;

  const logId = sanitizeId(
    `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    "aud"
  );
  const path = `auditLogs/${logId}`;
  const devCtx = getActiveDeviceContext();
  const module = input.module || inferAuditModule(input.action, input.targetType);
  const operation = input.operation || inferAuditOperation(input.action);
  const cleanEmail = clampStr(input.actorEmail.toLowerCase(), 200) || "usuario@sistema";
  const actorName = clampStr(input.actorName || cleanEmail.split("@")[0] || "Usuario", 120);
  const localTs = formatLocalDateTimeEsAr(new Date(), devCtx.timezone);
  const summary = clampStr(input.summary, 400) || "Cambio registrado";
  const readablePhrase =
    clampStr(input.readablePhrase || "", 500) ||
    `El ${localTs}, ${actorName} registró "${summary}" desde '${devCtx.deviceName}'.`.slice(0, 500);

  const oldValues = operation === "CREATE" ? null : normalizeAuditValuesMap(input.oldValues);
  const newValues = operation === "DELETE" ? null : normalizeAuditValuesMap(input.newValues);

  try {
    await setDoc(doc(db, "auditLogs", logId), {
      id: logId,
      ownerId: sanitizeId(input.ownerId, "owner"),
      actorUid: sanitizeId(input.actorUid, "actor"),
      actorEmail: cleanEmail,
      actorName,
      actorRole: input.actorRole,
      action: input.action,
      module,
      operation,
      targetType: clampStr(input.targetType, 60) || "system",
      targetId: clampStr(input.targetId, 128),
      deviceId: clampStr(devCtx.deviceUuid || "web-session", 128),
      deviceName: clampStr(devCtx.deviceName || "Navegador web", 120),
      ipAddress: clampStr(devCtx.ipAddress || "local", 64),
      userAgent: clampStr(devCtx.userAgent || "", 300),
      localTimestamp: clampStr(localTs, 48),
      timezone: clampStr(devCtx.timezone || "America/Argentina/Buenos_Aires", 64),
      oldValues,
      newValues,
      readablePhrase,
      summary,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) {
      return;
    }
    console.warn(`Audit log skip (${path}):`, err);
  }
}

export function subscribeTenantAuditLogs(
  ownerUid: string,
  onData: (entries: AuditLogEntry[]) => void,
  onError?: (err: unknown) => void,
  maxItems = 250
): () => void {
  const safeOwner = sanitizeId(ownerUid, "owner");
  const q = query(
    collection(db, "auditLogs"),
    where("ownerId", "==", safeOwner),
    orderBy("createdAt", "desc"),
    limit(Math.max(20, Math.min(350, maxItems)))
  );

  return subscribeResilientQuery(
    q,
    (snapshot) => {
      const list: AuditLogEntry[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const createdAt =
          data.createdAt instanceof Timestamp
            ? data.createdAt.toDate().toISOString()
            : typeof data.createdAt === "string"
              ? data.createdAt
              : new Date().toISOString();
        const roleRaw = data.actorRole;
        const actorRole: AuditLogEntry["actorRole"] =
          roleRaw === "employee" || roleRaw === "superadmin" ? roleRaw : "owner";
        const action = (clampStr(data.action, 60) || "wine_update") as AuditActionType;
        const targetType = clampStr(data.targetType, 60) || "system";
        const moduleRaw = clampStr(data.module, 40) as AuditModuleType;
        const module: AuditModuleType =
          moduleRaw || inferAuditModule(action, targetType);
        const opRaw = clampStr(data.operation, 20) as AuditOperationType;
        const operation: AuditOperationType =
          opRaw === "CREATE" || opRaw === "UPDATE" || opRaw === "DELETE"
            ? opRaw
            : inferAuditOperation(action);
        const summary = clampStr(data.summary, 400);
        const actorEmail = clampStr(data.actorEmail, 200);
        const actorName = clampStr(data.actorName, 120) || actorEmail.split("@")[0] || "Usuario";
        const deviceName = clampStr(data.deviceName, 120) || "Dispositivo web";
        const localTimestamp =
          clampStr(data.localTimestamp, 48) || formatLocalDateTimeEsAr(new Date(createdAt));
        const readablePhrase =
          clampStr(data.readablePhrase, 500) ||
          `El ${localTimestamp}, ${actorName} registró "${summary}" (${deviceName}).`;

        return {
          id: d.id,
          ownerId: clampStr(data.ownerId, 128) || safeOwner,
          actorUid: clampStr(data.actorUid, 128),
          actorEmail,
          actorName,
          actorRole,
          action,
          module,
          operation,
          targetType,
          targetId: clampStr(data.targetId, 128),
          deviceId: clampStr(data.deviceId, 128),
          deviceName,
          ipAddress: clampStr(data.ipAddress, 64),
          userAgent: clampStr(data.userAgent, 300),
          localTimestamp,
          timezone: clampStr(data.timezone, 64) || "America/Argentina/Buenos_Aires",
          oldValues: normalizeAuditValuesMap(data.oldValues),
          newValues: normalizeAuditValuesMap(data.newValues),
          readablePhrase,
          summary,
          createdAt,
        };
      });
      onData(list);
    },
    (err) => {
      if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) {
        return;
      }
      try {
        handleFirestoreError(err, OperationType.LIST, "auditLogs");
      } catch (wrapped) {
        onError?.(wrapped);
      }
    },
    `auditLogs(${safeOwner})`
  );
}
