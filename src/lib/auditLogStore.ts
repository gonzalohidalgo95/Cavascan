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

export type AuditActionType =
  | "wine_update"
  | "wine_batch_price_update"
  | "wine_delete"
  | "wine_clear_all"
  | "pos_sale_void"
  | "pos_sale_delete"
  | "web_order_confirm"
  | "web_order_cancel"
  | "employee_add"
  | "employee_toggle"
  | "employee_remove"
  | "backup_restore"
  | "import_commit";

export interface AuditLogEntry {
  id: string;
  ownerId: string;
  actorUid: string;
  actorEmail: string;
  actorRole: "owner" | "employee" | "superadmin";
  action: AuditActionType;
  targetType: string;
  targetId: string;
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

export async function logTenantAuditEvent(input: {
  ownerId: string;
  actorUid: string;
  actorEmail: string;
  actorRole: "owner" | "employee" | "superadmin";
  action: AuditActionType;
  targetType: string;
  targetId: string;
  summary: string;
}): Promise<void> {
  if (!input.ownerId || !input.actorUid) return;

  const logId = sanitizeId(
    `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    "aud"
  );
  const path = `auditLogs/${logId}`;

  try {
    await setDoc(doc(db, "auditLogs", logId), {
      id: logId,
      ownerId: sanitizeId(input.ownerId, "owner"),
      actorUid: sanitizeId(input.actorUid, "actor"),
      actorEmail: clampStr(input.actorEmail.toLowerCase(), 200) || "usuario@sistema",
      actorRole: input.actorRole,
      action: input.action,
      targetType: clampStr(input.targetType, 60) || "system",
      targetId: clampStr(input.targetId, 128),
      summary: clampStr(input.summary, 400) || "Cambio registrado",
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
  maxItems = 150
): () => void {
  const safeOwner = sanitizeId(ownerUid, "owner");
  const q = query(
    collection(db, "auditLogs"),
    where("ownerId", "==", safeOwner),
    orderBy("createdAt", "desc"),
    limit(Math.max(20, Math.min(300, maxItems)))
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
        return {
          id: d.id,
          ownerId: clampStr(data.ownerId, 128) || safeOwner,
          actorUid: clampStr(data.actorUid, 128),
          actorEmail: clampStr(data.actorEmail, 200),
          actorRole,
          action: (clampStr(data.action, 60) || "wine_update") as AuditActionType,
          targetType: clampStr(data.targetType, 60) || "system",
          targetId: clampStr(data.targetId, 128),
          summary: clampStr(data.summary, 400),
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
