import crypto from "crypto";
import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import { getClientIp, type AuthenticatedRequest } from "./security.ts";
import {
  firestoreRestGetDoc,
  jsToFirestoreValue,
} from "./arcaEngine.ts";

export interface DeviceRequestContext {
  deviceUuid: string;
  ipAddress: string;
  userAgent: string;
  os: string;
  browser: string;
  timezone: string;
  suggestedName: string;
  receivedAtUtc: string;
}

export interface DeviceTrackedRequest extends AuthenticatedRequest {
  deviceContext?: DeviceRequestContext;
}

export interface ServerAuditMetadata {
  ownerId: string;
  actorRole: "owner" | "employee" | "superadmin";
  action: string;
  module: "ventas" | "compras" | "pagos" | "inventario" | "clientes" | "empleados" | "dispositivos" | "arca" | "sistema";
  operation: "CREATE" | "UPDATE" | "DELETE";
  targetType: string;
  targetId: string;
  summary: string;
  readablePhrase: string;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  deviceId?: string;
  deviceName?: string;
}

export function sanitizeDeviceUuid(raw: unknown): string {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 128);
  return cleaned.length >= 8 ? cleaned : "";
}

export function parseUserAgentMeta(userAgentRaw: string): {
  os: string;
  browser: string;
  suggestedName: string;
} {
  const ua = (userAgentRaw || "").trim();
  let os = "Equipo";
  if (/windows nt/i.test(ua)) os = "Windows";
  else if (/android/i.test(ua)) os = "Android";
  else if (/ipad|iphone|ipod/i.test(ua)) os = "iOS / iPadOS";
  else if (/mac os x|macintosh/i.test(ua)) os = "macOS";
  else if (/linux/i.test(ua)) os = "Linux";

  let browser = "Navegador";
  if (/edg\//i.test(ua)) browser = "Edge";
  else if (/opr\//i.test(ua) || /opera/i.test(ua)) browser = "Opera";
  else if (/chrome|crios/i.test(ua) && !/edg\//i.test(ua)) browser = "Chrome";
  else if (/firefox|fxios/i.test(ua)) browser = "Firefox";
  else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) browser = "Safari";

  const suggestedName = `${browser} en ${os}`.slice(0, 120);
  return { os: os.slice(0, 64), browser: browser.slice(0, 64), suggestedName };
}

export function extractDeviceContextFromReq(req: Request): DeviceRequestContext {
  const headerUuid = req.headers["x-device-uuid"];
  const bodyUuid =
    req.body && typeof req.body === "object" && "deviceUuid" in req.body
      ? (req.body as { deviceUuid?: unknown }).deviceUuid
      : undefined;
  const deviceUuid = sanitizeDeviceUuid(
    typeof headerUuid === "string" && headerUuid.trim() ? headerUuid : bodyUuid
  );

  const ipAddress = getClientIp(req);
  const userAgent = String(req.headers["user-agent"] || "").trim().slice(0, 400);
  const { os, browser, suggestedName } = parseUserAgentMeta(userAgent);
  const tzHeader = String(req.headers["x-client-tz"] || "").trim().slice(0, 64);
  const timezone = tzHeader || "America/Argentina/Buenos_Aires";

  return {
    deviceUuid,
    ipAddress,
    userAgent,
    os,
    browser,
    timezone,
    suggestedName,
    receivedAtUtc: new Date().toISOString(),
  };
}

function formatLocalArgTimestamp(timezone: string): string {
  try {
    return new Intl.DateTimeFormat("es-AR", {
      timeZone: timezone || "America/Argentina/Buenos_Aires",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date());
  } catch {
    return new Date().toISOString();
  }
}

function extractBearerToken(req: Request): string {
  const authHeader = req.headers.authorization || "";
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  return m?.[1]?.trim() || "";
}

async function firestoreRestCommitDeviceDoc(params: {
  projectId: string;
  databaseId: string;
  bearerToken: string;
  docId: string;
  fields: Record<string, ReturnType<typeof jsToFirestoreValue>>;
  preserveCreatedAtIso?: string;
}): Promise<void> {
  const docName = `projects/${params.projectId}/databases/${params.databaseId}/documents/tenantDevices/${params.docId}`;
  const fullFields = { ...params.fields };
  const updateTransforms: Array<{ fieldPath: string; setToServerValue: "REQUEST_TIME" }> = [
    { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" },
    { fieldPath: "lastSeenAt", setToServerValue: "REQUEST_TIME" },
  ];

  if (params.preserveCreatedAtIso) {
    fullFields.createdAt = { timestampValue: params.preserveCreatedAtIso };
  } else {
    updateTransforms.push({ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" });
  }

  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    params.projectId
  )}/databases/${encodeURIComponent(params.databaseId)}/documents:commit`;

  const res = await fetch(commitUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.bearerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: docName,
            fields: fullFields,
          },
          updateTransforms,
        },
      ],
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`No se pudo sincronizar el dispositivo (${res.status}): ${errText.slice(0, 220)}`);
  }
}

async function firestoreRestCreateServerAuditLog(params: {
  projectId: string;
  databaseId: string;
  bearerToken: string;
  authUser: { uid: string; email: string };
  deviceContext: DeviceRequestContext;
  audit: ServerAuditMetadata;
}): Promise<void> {
  const logId = `aud_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`.slice(0, 128);
  const docName = `projects/${params.projectId}/databases/${params.databaseId}/documents/auditLogs/${logId}`;
  const localTs = formatLocalArgTimestamp(params.deviceContext.timezone);

  const fields: Record<string, ReturnType<typeof jsToFirestoreValue>> = {
    id: jsToFirestoreValue(logId),
    ownerId: jsToFirestoreValue(params.audit.ownerId),
    actorUid: jsToFirestoreValue(params.authUser.uid),
    actorEmail: jsToFirestoreValue((params.authUser.email || "usuario@sistema").toLowerCase().slice(0, 200)),
    actorName: jsToFirestoreValue((params.authUser.email || "").split("@")[0].slice(0, 120)),
    actorRole: jsToFirestoreValue(params.audit.actorRole),
    action: jsToFirestoreValue(params.audit.action),
    module: jsToFirestoreValue(params.audit.module),
    operation: jsToFirestoreValue(params.audit.operation),
    targetType: jsToFirestoreValue(params.audit.targetType.slice(0, 60)),
    targetId: jsToFirestoreValue(params.audit.targetId.slice(0, 128)),
    deviceId: jsToFirestoreValue((params.audit.deviceId || params.deviceContext.deviceUuid || "web-session").slice(0, 128)),
    deviceName: jsToFirestoreValue((params.audit.deviceName || params.deviceContext.suggestedName || "Dispositivo").slice(0, 120)),
    ipAddress: jsToFirestoreValue(params.deviceContext.ipAddress.slice(0, 64)),
    userAgent: jsToFirestoreValue(params.deviceContext.userAgent.slice(0, 300)),
    localTimestamp: jsToFirestoreValue(localTs.slice(0, 48)),
    timezone: jsToFirestoreValue(params.deviceContext.timezone.slice(0, 64)),
    oldValues: jsToFirestoreValue(params.audit.oldValues ?? null),
    newValues: jsToFirestoreValue(params.audit.newValues ?? null),
    readablePhrase: jsToFirestoreValue(params.audit.readablePhrase.slice(0, 500)),
    summary: jsToFirestoreValue(params.audit.summary.slice(0, 400)),
  };

  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    params.projectId
  )}/databases/${encodeURIComponent(params.databaseId)}/documents:commit`;

  const res = await fetch(commitUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.bearerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: docName,
            fields,
          },
          updateTransforms: [
            { fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(6000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.warn(`[AuditMiddleware] Skip audit commit (${res.status}): ${errText.slice(0, 160)}`);
  }
}

export function createDeviceAuditMiddleware(firestoreCfg: {
  projectId: string;
  databaseId: string;
}): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const trackedReq = req as DeviceTrackedRequest;
    const ctx = extractDeviceContextFromReq(req);
    trackedReq.deviceContext = ctx;

    res.on("finish", () => {
      const pendingAudit = res.locals.auditEvent as ServerAuditMetadata | undefined;
      if (!pendingAudit) return;
      if (res.statusCode >= 400) return;

      const authUser = trackedReq.authUser;
      const bearerToken = extractBearerToken(req);
      if (!authUser || !bearerToken) return;

      void firestoreRestCreateServerAuditLog({
        projectId: firestoreCfg.projectId,
        databaseId: firestoreCfg.databaseId,
        bearerToken,
        authUser,
        deviceContext: ctx,
        audit: pendingAudit,
      }).catch((err) => {
        console.warn("[AuditMiddleware] Failed writing server audit log:", err);
      });
    });

    next();
  };
}

async function resolveCallerTenantForDevices(
  req: Request,
  requestedOwnerUid: string,
  firestoreCfg: { projectId: string; databaseId: string }
): Promise<{
  ownerUid: string;
  callerUid: string;
  callerEmail: string;
  role: "owner" | "employee" | "superadmin";
  isSuperAdmin: boolean;
  bearerToken: string;
}> {
  const authUser = (req as AuthenticatedRequest).authUser;
  const bearerToken = extractBearerToken(req);
  if (!authUser || !bearerToken) {
    throw Object.assign(new Error("Autenticación requerida."), { statusCode: 401 });
  }
  const callerEmail = authUser.email.toLowerCase();
  const isSuperAdmin = Boolean(authUser.isSuperAdmin);
  const cleanRequested = requestedOwnerUid.replace(/[^a-zA-Z0-9_-]/g, "");

  if (isSuperAdmin) {
    return {
      ownerUid: cleanRequested || authUser.uid.replace(/[^a-zA-Z0-9_-]/g, ""),
      callerUid: authUser.uid,
      callerEmail,
      role: "superadmin",
      isSuperAdmin: true,
      bearerToken,
    };
  }

  let resolvedOwnerUid = authUser.uid.replace(/[^a-zA-Z0-9_-]/g, "");
  let role: "owner" | "employee" = "owner";

  const empDoc = await firestoreRestGetDoc({
    projectId: firestoreCfg.projectId,
    databaseId: firestoreCfg.databaseId,
    bearerToken,
    collectionPath: "employeeDirectory",
    docId: callerEmail,
  }).catch(() => ({ exists: false, data: null }));

  if (empDoc.exists && empDoc.data && empDoc.data.cuenta_padre_id) {
    if (empDoc.data.active !== true) {
      throw Object.assign(new Error("Tu cuenta de empleado está pausada."), { statusCode: 403 });
    }
    resolvedOwnerUid = String(empDoc.data.cuenta_padre_id).replace(/[^a-zA-Z0-9_-]/g, "");
    role = "employee";
  }

  if (cleanRequested && cleanRequested !== resolvedOwnerUid) {
    throw Object.assign(new Error("No tenés permiso para operar sobre otro comercio."), { statusCode: 403 });
  }

  return {
    ownerUid: resolvedOwnerUid,
    callerUid: authUser.uid,
    callerEmail,
    role,
    isSuperAdmin: false,
    bearerToken,
  };
}

export function registerDeviceAuditRoutes(
  app: Express,
  requireAuth: RequestHandler,
  rateLimiter: RequestHandler,
  firestoreCfg: { projectId: string; databaseId: string }
): void {
  // Returns server-resolved IP, device UUID metadata, and UTC timestamp
  app.get("/api/audit/context", requireAuth, rateLimiter, (req: Request, res: Response) => {
    const tracked = req as DeviceTrackedRequest;
    const ctx = tracked.deviceContext || extractDeviceContextFromReq(req);
    res.json({
      ok: true,
      ipAddress: ctx.ipAddress,
      deviceUuid: ctx.deviceUuid,
      os: ctx.os,
      browser: ctx.browser,
      userAgent: ctx.userAgent,
      suggestedName: ctx.suggestedName,
      timezone: ctx.timezone,
      serverUtc: new Date().toISOString(),
    });
  });

  // Auto-registers device if new, refreshes lastIp/lastSeenAt/OS/Browser, and checks revocation status
  app.post("/api/devices/heartbeat", requireAuth, rateLimiter, async (req: Request, res: Response) => {
    try {
      const tracked = req as DeviceTrackedRequest;
      const ctx = tracked.deviceContext || extractDeviceContextFromReq(req);
      const body = (req.body || {}) as { ownerUid?: string; deviceUuid?: string; os?: string; browser?: string };
      const deviceUuid = sanitizeDeviceUuid(ctx.deviceUuid || body.deviceUuid);

      if (!deviceUuid) {
        res.status(400).json({ error: "Identificador de dispositivo (X-Device-UUID) faltante o inválido." });
        return;
      }

      const tenantCtx = await resolveCallerTenantForDevices(req, String(body.ownerUid || ""), firestoreCfg);
      const deviceDocId = `${tenantCtx.ownerUid}_${deviceUuid}`.slice(0, 128);

      const existing = await firestoreRestGetDoc({
        projectId: firestoreCfg.projectId,
        databaseId: firestoreCfg.databaseId,
        bearerToken: tenantCtx.bearerToken,
        collectionPath: "tenantDevices",
        docId: deviceDocId,
      });

      const os = String(body.os || ctx.os || "Equipo").trim().slice(0, 64);
      const browser = String(body.browser || ctx.browser || "Navegador").trim().slice(0, 64);
      const suggestedName = `${browser} en ${os}`.slice(0, 120);

      if (!existing.exists || !existing.data) {
        const fields: Record<string, ReturnType<typeof jsToFirestoreValue>> = {
          id: jsToFirestoreValue(deviceDocId),
          ownerId: jsToFirestoreValue(tenantCtx.ownerUid),
          deviceUuid: jsToFirestoreValue(deviceUuid),
          name: jsToFirestoreValue(suggestedName),
          isCustomNamed: jsToFirestoreValue(false),
          status: jsToFirestoreValue("active"),
          userAgent: jsToFirestoreValue(ctx.userAgent),
          os: jsToFirestoreValue(os),
          browser: jsToFirestoreValue(browser),
          lastIp: jsToFirestoreValue(ctx.ipAddress),
          lastActorUid: jsToFirestoreValue(tenantCtx.callerUid),
          lastActorEmail: jsToFirestoreValue(tenantCtx.callerEmail),
          notes: jsToFirestoreValue(""),
        };

        await firestoreRestCommitDeviceDoc({
          projectId: firestoreCfg.projectId,
          databaseId: firestoreCfg.databaseId,
          bearerToken: tenantCtx.bearerToken,
          docId: deviceDocId,
          fields,
        });

        const localTs = formatLocalArgTimestamp(ctx.timezone);
        res.locals.auditEvent = {
          ownerId: tenantCtx.ownerUid,
          actorRole: tenantCtx.role,
          action: "device_register",
          module: "dispositivos",
          operation: "CREATE",
          targetType: "device",
          targetId: deviceDocId,
          deviceId: deviceUuid,
          deviceName: suggestedName,
          summary: `Nuevo dispositivo registrado automáticamente: ${suggestedName} (${ctx.ipAddress})`,
          readablePhrase: `El ${localTs}, ${tenantCtx.callerEmail} inició sesión desde un nuevo dispositivo '${suggestedName}' (IP ${ctx.ipAddress}).`,
          oldValues: null,
          newValues: {
            deviceId: deviceUuid,
            name: suggestedName,
            os,
            browser,
            ipAddress: ctx.ipAddress,
            status: "active",
          },
        } satisfies ServerAuditMetadata;

        res.json({
          ok: true,
          allowed: true,
          isNew: true,
          ipAddress: ctx.ipAddress,
          serverUtc: new Date().toISOString(),
          device: {
            id: deviceDocId,
            ownerId: tenantCtx.ownerUid,
            deviceUuid,
            name: suggestedName,
            isCustomNamed: false,
            status: "active",
            userAgent: ctx.userAgent,
            os,
            browser,
            lastIp: ctx.ipAddress,
            lastActorUid: tenantCtx.callerUid,
            lastActorEmail: tenantCtx.callerEmail,
            lastSeenAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        });
        return;
      }

      const prev = existing.data;
      const status = prev.status === "revoked" ? "revoked" : "active";

      if (status === "revoked") {
        res.json({
          ok: true,
          allowed: false,
          isNew: false,
          ipAddress: ctx.ipAddress,
          serverUtc: new Date().toISOString(),
          device: {
            id: deviceDocId,
            ownerId: tenantCtx.ownerUid,
            deviceUuid,
            name: String(prev.name || suggestedName),
            isCustomNamed: Boolean(prev.isCustomNamed),
            status: "revoked",
            userAgent: String(prev.userAgent || ctx.userAgent),
            os: String(prev.os || os),
            browser: String(prev.browser || browser),
            lastIp: String(prev.lastIp || ctx.ipAddress),
            lastActorUid: String(prev.lastActorUid || tenantCtx.callerUid),
            lastActorEmail: String(prev.lastActorEmail || tenantCtx.callerEmail),
            lastSeenAt: String(prev.lastSeenAt || new Date().toISOString()),
            revokedAt: typeof prev.revokedAt === "string" ? prev.revokedAt : null,
            revokedByUid: typeof prev.revokedByUid === "string" ? prev.revokedByUid : null,
            notes: typeof prev.notes === "string" ? prev.notes : "",
            createdAt: String(prev.createdAt || new Date().toISOString()),
            updatedAt: String(prev.updatedAt || new Date().toISOString()),
          },
        });
        return;
      }

      const fields: Record<string, ReturnType<typeof jsToFirestoreValue>> = {
        id: jsToFirestoreValue(deviceDocId),
        ownerId: jsToFirestoreValue(tenantCtx.ownerUid),
        deviceUuid: jsToFirestoreValue(deviceUuid),
        name: jsToFirestoreValue(String(prev.name || suggestedName).slice(0, 120)),
        isCustomNamed: jsToFirestoreValue(Boolean(prev.isCustomNamed)),
        status: jsToFirestoreValue("active"),
        userAgent: jsToFirestoreValue(ctx.userAgent),
        os: jsToFirestoreValue(os),
        browser: jsToFirestoreValue(browser),
        lastIp: jsToFirestoreValue(ctx.ipAddress),
        lastActorUid: jsToFirestoreValue(tenantCtx.callerUid),
        lastActorEmail: jsToFirestoreValue(tenantCtx.callerEmail),
        notes: jsToFirestoreValue(String(prev.notes || "").slice(0, 300)),
        ...(prev.revokedAt ? { revokedAt: { timestampValue: String(prev.revokedAt) } } : {}),
        ...(prev.revokedByUid ? { revokedByUid: jsToFirestoreValue(String(prev.revokedByUid)) } : {}),
      };

      await firestoreRestCommitDeviceDoc({
        projectId: firestoreCfg.projectId,
        databaseId: firestoreCfg.databaseId,
        bearerToken: tenantCtx.bearerToken,
        docId: deviceDocId,
        fields,
        preserveCreatedAtIso: typeof prev.createdAt === "string" ? prev.createdAt : undefined,
      });

      res.json({
        ok: true,
        allowed: true,
        isNew: false,
        ipAddress: ctx.ipAddress,
        serverUtc: new Date().toISOString(),
        device: {
          id: deviceDocId,
          ownerId: tenantCtx.ownerUid,
          deviceUuid,
          name: String(prev.name || suggestedName),
          isCustomNamed: Boolean(prev.isCustomNamed),
          status: "active",
          userAgent: ctx.userAgent,
          os,
          browser,
          lastIp: ctx.ipAddress,
          lastActorUid: tenantCtx.callerUid,
          lastActorEmail: tenantCtx.callerEmail,
          lastSeenAt: new Date().toISOString(),
          notes: typeof prev.notes === "string" ? prev.notes : "",
          createdAt: String(prev.createdAt || new Date().toISOString()),
          updatedAt: new Date().toISOString(),
        },
      });
    } catch (err: unknown) {
      const status =
        err && typeof err === "object" && "statusCode" in err && typeof err.statusCode === "number"
          ? err.statusCode
          : 400;
      const msg = err instanceof Error ? err.message : "Error validando dispositivo.";
      res.status(status).json({ error: msg });
    }
  });

  // Owner / Super-Admin device management: rename, revoke, restore
  app.post("/api/devices/manage", requireAuth, rateLimiter, async (req: Request, res: Response) => {
    try {
      const tracked = req as DeviceTrackedRequest;
      const ctx = tracked.deviceContext || extractDeviceContextFromReq(req);
      const body = (req.body || {}) as {
        ownerUid?: string;
        deviceDocId?: string;
        operation?: "rename" | "revoke" | "restore";
        name?: string;
        notes?: string;
      };

      const tenantCtx = await resolveCallerTenantForDevices(req, String(body.ownerUid || ""), firestoreCfg);
      if (tenantCtx.role === "employee") {
        res.status(403).json({ error: "Solo el titular del comercio o el Super-Admin pueden administrar dispositivos." });
        return;
      }

      const deviceDocId = String(body.deviceDocId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 128);
      if (!deviceDocId) {
        res.status(400).json({ error: "ID de dispositivo inválido." });
        return;
      }

      const existing = await firestoreRestGetDoc({
        projectId: firestoreCfg.projectId,
        databaseId: firestoreCfg.databaseId,
        bearerToken: tenantCtx.bearerToken,
        collectionPath: "tenantDevices",
        docId: deviceDocId,
      });

      if (!existing.exists || !existing.data) {
        res.status(404).json({ error: "El dispositivo no existe." });
        return;
      }

      const prev = existing.data;
      if (String(prev.ownerId) !== tenantCtx.ownerUid && !tenantCtx.isSuperAdmin) {
        res.status(403).json({ error: "No podés modificar un dispositivo de otro comercio." });
        return;
      }

      const op = body.operation;
      if (op !== "rename" && op !== "revoke" && op !== "restore") {
        res.status(400).json({ error: "Operación inválida." });
        return;
      }

      const prevName = String(prev.name || "Dispositivo");
      const prevStatus = prev.status === "revoked" ? "revoked" : "active";
      let nextName = prevName;
      let nextIsCustomNamed = Boolean(prev.isCustomNamed);
      let nextStatus: "active" | "revoked" = prevStatus;
      let nextRevokedAtIso: string | null = typeof prev.revokedAt === "string" ? prev.revokedAt : null;
      let nextRevokedByUid: string | null = typeof prev.revokedByUid === "string" ? prev.revokedByUid : null;
      const nextNotes = body.notes !== undefined ? String(body.notes || "").trim().slice(0, 300) : String(prev.notes || "").slice(0, 300);

      if (op === "rename") {
        const cleanName = String(body.name || "").trim().slice(0, 120);
        if (!cleanName) {
          res.status(400).json({ error: "Ingresá un nombre válido para el dispositivo." });
          return;
        }
        nextName = cleanName;
        nextIsCustomNamed = true;
      } else if (op === "revoke") {
        nextStatus = "revoked";
        nextRevokedAtIso = new Date().toISOString();
        nextRevokedByUid = tenantCtx.callerUid;
      } else if (op === "restore") {
        nextStatus = "active";
        nextRevokedAtIso = null;
        nextRevokedByUid = null;
      }

      const fields: Record<string, ReturnType<typeof jsToFirestoreValue>> = {
        id: jsToFirestoreValue(deviceDocId),
        ownerId: jsToFirestoreValue(String(prev.ownerId)),
        deviceUuid: jsToFirestoreValue(String(prev.deviceUuid)),
        name: jsToFirestoreValue(nextName),
        isCustomNamed: jsToFirestoreValue(nextIsCustomNamed),
        status: jsToFirestoreValue(nextStatus),
        userAgent: jsToFirestoreValue(String(prev.userAgent || "")),
        os: jsToFirestoreValue(String(prev.os || "")),
        browser: jsToFirestoreValue(String(prev.browser || "")),
        lastIp: jsToFirestoreValue(String(prev.lastIp || "")),
        lastActorUid: jsToFirestoreValue(String(prev.lastActorUid || tenantCtx.callerUid)),
        lastActorEmail: jsToFirestoreValue(String(prev.lastActorEmail || tenantCtx.callerEmail)),
        notes: jsToFirestoreValue(nextNotes),
        revokedAt: nextRevokedAtIso ? { timestampValue: nextRevokedAtIso } : { nullValue: null },
        revokedByUid: nextRevokedByUid ? jsToFirestoreValue(nextRevokedByUid) : { nullValue: null },
      };

      await firestoreRestCommitDeviceDoc({
        projectId: firestoreCfg.projectId,
        databaseId: firestoreCfg.databaseId,
        bearerToken: tenantCtx.bearerToken,
        docId: deviceDocId,
        fields,
        preserveCreatedAtIso: typeof prev.createdAt === "string" ? prev.createdAt : undefined,
      });

      const localTs = formatLocalArgTimestamp(ctx.timezone);
      const actionMap = {
        rename: "device_rename",
        revoke: "device_revoke",
        restore: "device_restore",
      } as const;
      const phraseMap = {
        rename: `El ${localTs}, ${tenantCtx.callerEmail} renombró el dispositivo '${prevName}' a '${nextName}'.`,
        revoke: `El ${localTs}, ${tenantCtx.callerEmail} revocó el acceso del dispositivo '${nextName}' (IP ${String(prev.lastIp || "-")}).`,
        restore: `El ${localTs}, ${tenantCtx.callerEmail} reactivó el dispositivo '${nextName}'.`,
      } as const;

      res.locals.auditEvent = {
        ownerId: String(prev.ownerId),
        actorRole: tenantCtx.role,
        action: actionMap[op],
        module: "dispositivos",
        operation: "UPDATE",
        targetType: "device",
        targetId: deviceDocId,
        deviceId: ctx.deviceUuid || String(prev.deviceUuid),
        deviceName: ctx.suggestedName,
        summary: phraseMap[op],
        readablePhrase: phraseMap[op],
        oldValues: { name: prevName, status: prevStatus },
        newValues: { name: nextName, status: nextStatus },
      } satisfies ServerAuditMetadata;

      res.json({
        ok: true,
        device: {
          id: deviceDocId,
          ownerId: String(prev.ownerId),
          deviceUuid: String(prev.deviceUuid),
          name: nextName,
          isCustomNamed: nextIsCustomNamed,
          status: nextStatus,
          userAgent: String(prev.userAgent || ""),
          os: String(prev.os || ""),
          browser: String(prev.browser || ""),
          lastIp: String(prev.lastIp || ""),
          lastActorUid: String(prev.lastActorUid || ""),
          lastActorEmail: String(prev.lastActorEmail || ""),
          lastSeenAt: new Date().toISOString(),
          revokedAt: nextRevokedAtIso,
          revokedByUid: nextRevokedByUid,
          notes: nextNotes,
          createdAt: String(prev.createdAt || new Date().toISOString()),
          updatedAt: new Date().toISOString(),
        },
      });
    } catch (err: unknown) {
      const status =
        err && typeof err === "object" && "statusCode" in err && typeof err.statusCode === "number"
          ? err.statusCode
          : 400;
      const msg = err instanceof Error ? err.message : "No se pudo actualizar el dispositivo.";
      res.status(status).json({ error: msg });
    }
  });
}
