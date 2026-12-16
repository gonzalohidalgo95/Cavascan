import {
  collection,
  deleteDoc,
  doc,
  limit,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
} from "firebase/firestore";
import {
  db,
  handleFirestoreError,
  isFirestoreOfflineError,
  isFirestoreQuotaError,
  OperationType,
  subscribeIndexedQueryWithFallback,
} from "./firebase";
import { authFetch } from "./authFetch";
import { getActiveDeviceContext, setActiveDeviceContext } from "./deviceIdentity";
import { sanitizeFirestoreId } from "./firestoreStore";
import { logTenantAuditEvent } from "./auditLogStore";
import { buildAuditReadablePhrase } from "./auditDiff";

export interface TenantDeviceRecord {
  id: string;
  ownerId: string;
  deviceUuid: string;
  name: string;
  isCustomNamed: boolean;
  status: "active" | "revoked";
  userAgent: string;
  os: string;
  browser: string;
  lastIp: string;
  lastActorUid: string;
  lastActorEmail: string;
  lastSeenAt: string;
  revokedAt?: string | null;
  revokedByUid?: string | null;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

function clampStr(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

function tsToIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === "string") return value;
  return new Date().toISOString();
}

function docToTenantDevice(id: string, data: Record<string, unknown>): TenantDeviceRecord {
  return {
    id,
    ownerId: clampStr(data.ownerId, 128),
    deviceUuid: clampStr(data.deviceUuid, 128),
    name: clampStr(data.name, 120) || "Dispositivo",
    isCustomNamed: Boolean(data.isCustomNamed),
    status: data.status === "revoked" ? "revoked" : "active",
    userAgent: clampStr(data.userAgent, 400),
    os: clampStr(data.os, 64) || "Equipo",
    browser: clampStr(data.browser, 64) || "Navegador",
    lastIp: clampStr(data.lastIp, 64) || "-",
    lastActorUid: clampStr(data.lastActorUid, 128),
    lastActorEmail: clampStr(data.lastActorEmail, 200),
    lastSeenAt: tsToIso(data.lastSeenAt),
    revokedAt: data.revokedAt ? tsToIso(data.revokedAt) : null,
    revokedByUid: data.revokedByUid ? clampStr(data.revokedByUid, 128) : null,
    notes: clampStr(data.notes, 300),
    createdAt: tsToIso(data.createdAt),
    updatedAt: tsToIso(data.updatedAt),
  };
}

export function subscribeTenantDevices(
  ownerUid: string,
  onData: (devices: TenantDeviceRecord[]) => void,
  onError?: (err: unknown) => void,
  maxItems = 50
): () => void {
  const safeOwner = sanitizeFirestoreId(ownerUid, "owner");
  const safeLimit = Math.max(10, Math.min(200, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, "tenantDevices"),
    where("ownerId", "==", safeOwner),
    orderBy("lastSeenAt", "desc"),
    limit(safeLimit)
  );
  const fallbackQ = query(
    collection(db, "tenantDevices"),
    where("ownerId", "==", safeOwner)
  );

  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => docToTenantDevice(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
      const activeCtx = getActiveDeviceContext();
      const mine = items.find((d) => d.deviceUuid === activeCtx.deviceUuid);
      if (mine) {
        setActiveDeviceContext({
          deviceDocId: mine.id,
          deviceName: mine.name,
          isCustomNamed: mine.isCustomNamed,
          status: mine.status,
          ipAddress: mine.lastIp || activeCtx.ipAddress,
        });
      }
      onData(items);
    },
    (err) => {
      if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) return;
      onError?.(err);
    },
    `tenantDevices(${safeOwner})`
  );
}

async function manageDeviceViaApiOrFirestore(params: {
  ownerUid: string;
  device: TenantDeviceRecord;
  operation: "rename" | "revoke" | "restore";
  name?: string;
  notes?: string;
  actorUid: string;
  actorEmail: string;
  actorRole: "owner" | "employee" | "superadmin";
}): Promise<void> {
  try {
    const res = await authFetch("/api/devices/manage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ownerUid: params.ownerUid,
        deviceDocId: params.device.id,
        operation: params.operation,
        name: params.name,
        notes: params.notes,
      }),
    });
    if (res.ok) {
      const json = (await res.json()) as { device?: TenantDeviceRecord };
      const current = getActiveDeviceContext();
      if (json.device && json.device.deviceUuid === current.deviceUuid) {
        setActiveDeviceContext({
          deviceName: json.device.name,
          isCustomNamed: json.device.isCustomNamed,
          status: json.device.status,
        });
      }
      return;
    }
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    if (res.status >= 400 && res.status < 500 && errJson.error) {
      throw new Error(errJson.error);
    }
  } catch (err) {
    if (err instanceof Error && !err.message.toLowerCase().includes("fetch")) {
      // If it was a deterministic validation error from server, rethrow
      if (err.message.includes("Solo el titular") || err.message.includes("Ingresá un nombre")) {
        throw err;
      }
    }
  }

  // Fallback directly to Firestore SDK when server API is unreachable
  const path = `tenantDevices/${params.device.id}`;
  const ref = doc(db, "tenantDevices", params.device.id);
  const prevName = params.device.name;
  const prevStatus = params.device.status;

  try {
    if (params.operation === "rename") {
      const cleanName = clampStr(params.name, 120);
      if (!cleanName) throw new Error("Ingresá un nombre válido para el dispositivo.");
      await updateDoc(ref, {
        name: cleanName,
        isCustomNamed: true,
        updatedAt: serverTimestamp(),
      });
      const current = getActiveDeviceContext();
      if (params.device.deviceUuid === current.deviceUuid) {
        setActiveDeviceContext({ deviceName: cleanName, isCustomNamed: true });
      }
      await logTenantAuditEvent({
        ownerId: params.ownerUid,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        actorRole: params.actorRole,
        action: "device_rename",
        module: "dispositivos",
        operation: "UPDATE",
        targetType: "device",
        targetId: params.device.id,
        oldValues: { name: prevName },
        newValues: { name: cleanName },
        summary: `Dispositivo '${prevName}' renombrado a '${cleanName}'`,
        readablePhrase: buildAuditReadablePhrase({
          actorLabel: params.actorEmail,
          verb: "renombró",
          targetLabel: `el dispositivo '${prevName}' a '${cleanName}'`,
          changedSummary: `cambió el nombre de "${prevName}" a "${cleanName}"`,
        }),
      });
      return;
    }

    if (params.operation === "revoke") {
      await updateDoc(ref, {
        status: "revoked",
        revokedAt: serverTimestamp(),
        revokedByUid: params.actorUid,
        updatedAt: serverTimestamp(),
      });
      await logTenantAuditEvent({
        ownerId: params.ownerUid,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        actorRole: params.actorRole,
        action: "device_revoke",
        module: "dispositivos",
        operation: "UPDATE",
        targetType: "device",
        targetId: params.device.id,
        oldValues: { status: prevStatus },
        newValues: { status: "revoked" },
        summary: `Acceso revocado al dispositivo '${prevName}'`,
        readablePhrase: buildAuditReadablePhrase({
          actorLabel: params.actorEmail,
          verb: "revocó el acceso de",
          targetLabel: `el dispositivo '${prevName}'`,
          changedSummary: "cambió el estado de activo a revocado",
        }),
      });
      return;
    }

    await updateDoc(ref, {
      status: "active",
      revokedAt: null,
      revokedByUid: null,
      updatedAt: serverTimestamp(),
    });
    await logTenantAuditEvent({
      ownerId: params.ownerUid,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      action: "device_restore",
      module: "dispositivos",
      operation: "UPDATE",
      targetType: "device",
      targetId: params.device.id,
      oldValues: { status: prevStatus },
      newValues: { status: "active" },
      summary: `Dispositivo '${prevName}' reactivado`,
      readablePhrase: buildAuditReadablePhrase({
        actorLabel: params.actorEmail,
        verb: "reactivó",
        targetLabel: `el dispositivo '${prevName}'`,
        changedSummary: "cambió el estado de revocado a activo",
      }),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function renameTenantDevice(params: {
  ownerUid: string;
  device: TenantDeviceRecord;
  name: string;
  actorUid: string;
  actorEmail: string;
  actorRole: "owner" | "employee" | "superadmin";
}): Promise<void> {
  await manageDeviceViaApiOrFirestore({ ...params, operation: "rename" });
}

export async function revokeTenantDevice(params: {
  ownerUid: string;
  device: TenantDeviceRecord;
  actorUid: string;
  actorEmail: string;
  actorRole: "owner" | "employee" | "superadmin";
}): Promise<void> {
  await manageDeviceViaApiOrFirestore({ ...params, operation: "revoke" });
}

export async function restoreTenantDevice(params: {
  ownerUid: string;
  device: TenantDeviceRecord;
  actorUid: string;
  actorEmail: string;
  actorRole: "owner" | "employee" | "superadmin";
}): Promise<void> {
  await manageDeviceViaApiOrFirestore({ ...params, operation: "restore" });
}

export async function deleteTenantDevice(deviceDocId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(deviceDocId, "dev");
  const path = `tenantDevices/${safeId}`;
  try {
    await deleteDoc(doc(db, "tenantDevices", safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
