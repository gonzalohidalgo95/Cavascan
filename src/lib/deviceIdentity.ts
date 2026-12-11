import { auth } from "./firebase";

const DEVICE_UUID_STORAGE_KEY = "cavascan_device_uuid_v1";
const DEVICE_COOKIE_NAME = "cavascan_device_uuid_v1";
const ACTIVE_CONTEXT_STORAGE_KEY = "cavascan_active_device_ctx_v1";

export interface ActiveDeviceContext {
  deviceDocId: string;
  deviceUuid: string;
  deviceName: string;
  isCustomNamed: boolean;
  status: "active" | "revoked";
  ipAddress: string;
  os: string;
  browser: string;
  userAgent: string;
  timezone: string;
  isNew: boolean;
  syncedAt: string;
}

function sanitizeUuid(raw: unknown): string {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 128);
  return cleaned.length >= 8 ? cleaned : "";
}

function readCookie(name: string): string {
  if (typeof document === "undefined") return "";
  try {
    const parts = document.cookie ? document.cookie.split(";") : [];
    for (const part of parts) {
      const idx = part.indexOf("=");
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      if (k === name) {
        return decodeURIComponent(part.slice(idx + 1).trim());
      }
    }
  } catch {
    // Ignore cookie access errors
  }
  return "";
}

function writeCookie(name: string, value: string): void {
  if (typeof document === "undefined") return;
  try {
    const maxAgeSec = 10 * 365 * 24 * 60 * 60;
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSec}; SameSite=Lax`;
  } catch {
    // Ignore cookie errors
  }
}

export function detectClientOsAndBrowser(): {
  os: string;
  browser: string;
  userAgent: string;
  suggestedName: string;
} {
  const ua = typeof navigator !== "undefined" ? String(navigator.userAgent || "").trim() : "";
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
  return {
    os: os.slice(0, 64),
    browser: browser.slice(0, 64),
    userAgent: ua.slice(0, 400),
    suggestedName,
  };
}

export function getClientTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Argentina/Buenos_Aires";
  } catch {
    return "America/Argentina/Buenos_Aires";
  }
}

export function formatLocalDateTimeEsAr(date: Date = new Date(), tz?: string): string {
  try {
    return new Intl.DateTimeFormat("es-AR", {
      timeZone: tz || getClientTimezone(),
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function getOrCreateDeviceUuid(): string {
  let fromLs = "";
  if (typeof localStorage !== "undefined") {
    try {
      fromLs = sanitizeUuid(localStorage.getItem(DEVICE_UUID_STORAGE_KEY));
    } catch {
      fromLs = "";
    }
  }
  const fromCookie = sanitizeUuid(readCookie(DEVICE_COOKIE_NAME));
  let uuid = fromLs || fromCookie;

  if (!uuid) {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      uuid = sanitizeUuid(`dev_${crypto.randomUUID().replace(/-/g, "")}`);
    } else {
      uuid = sanitizeUuid(
        `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`
      );
    }
  }

  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(DEVICE_UUID_STORAGE_KEY, uuid);
    } catch {
      // Ignore storage quota errors
    }
  }
  writeCookie(DEVICE_COOKIE_NAME, uuid);
  return uuid;
}

let inMemoryContext: ActiveDeviceContext | null = null;

function readStoredActiveContext(): ActiveDeviceContext | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(ACTIVE_CONTEXT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveDeviceContext;
    if (!parsed || !parsed.deviceUuid) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function setActiveDeviceContext(partial: Partial<ActiveDeviceContext>): ActiveDeviceContext {
  const base = getActiveDeviceContext();
  const next: ActiveDeviceContext = {
    ...base,
    ...partial,
  };
  inMemoryContext = next;
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(ACTIVE_CONTEXT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota
    }
  }
  return next;
}

export function getActiveDeviceContext(): ActiveDeviceContext {
  if (inMemoryContext) return inMemoryContext;
  const stored = readStoredActiveContext();
  const uuid = getOrCreateDeviceUuid();
  const { os, browser, userAgent, suggestedName } = detectClientOsAndBrowser();
  const timezone = getClientTimezone();

  if (stored && stored.deviceUuid === uuid) {
    inMemoryContext = {
      ...stored,
      os: stored.os || os,
      browser: stored.browser || browser,
      userAgent: stored.userAgent || userAgent,
      timezone: stored.timezone || timezone,
    };
    return inMemoryContext;
  }

  inMemoryContext = {
    deviceDocId: "",
    deviceUuid: uuid,
    deviceName: suggestedName,
    isCustomNamed: false,
    status: "active",
    ipAddress: "local",
    os,
    browser,
    userAgent,
    timezone,
    isNew: false,
    syncedAt: "",
  };
  return inMemoryContext;
}

export async function syncDeviceHeartbeat(ownerUid: string): Promise<{
  allowed: boolean;
  isNew: boolean;
  context: ActiveDeviceContext;
}> {
  const deviceUuid = getOrCreateDeviceUuid();
  const { os, browser, userAgent, suggestedName } = detectClientOsAndBrowser();
  const timezone = getClientTimezone();
  const cleanOwner = ownerUid.replace(/[^a-zA-Z0-9_-]/g, "");
  const fallbackDocId = cleanOwner ? `${cleanOwner}_${deviceUuid}` : "";

  try {
    const user = auth.currentUser;
    if (!user) {
      return {
        allowed: true,
        isNew: false,
        context: getActiveDeviceContext(),
      };
    }

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      const ctx = setActiveDeviceContext({
        deviceDocId: fallbackDocId,
        deviceUuid,
        os,
        browser,
        userAgent,
        timezone,
      });
      return { allowed: ctx.status !== "revoked", isNew: false, context: ctx };
    }

    const token = await user.getIdToken(false);
    const res = await fetch("/api/devices/heartbeat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "X-Device-UUID": deviceUuid,
        "X-Client-TZ": timezone,
      },
      body: JSON.stringify({
        ownerUid: cleanOwner,
        deviceUuid,
        os,
        browser,
      }),
    });

    if (!res.ok) {
      const ctx = setActiveDeviceContext({
        deviceDocId: fallbackDocId,
        deviceUuid,
        os,
        browser,
        userAgent,
        timezone,
      });
      return { allowed: ctx.status !== "revoked", isNew: false, context: ctx };
    }

    const json = (await res.json()) as {
      ok?: boolean;
      allowed?: boolean;
      isNew?: boolean;
      ipAddress?: string;
      device?: {
        id?: string;
        name?: string;
        isCustomNamed?: boolean;
        status?: "active" | "revoked";
        os?: string;
        browser?: string;
      };
    };

    const status = json.device?.status === "revoked" ? "revoked" : "active";
    const allowed = json.allowed !== false && status !== "revoked";
    const updated = setActiveDeviceContext({
      deviceDocId: json.device?.id || fallbackDocId,
      deviceUuid,
      deviceName: json.device?.name || suggestedName,
      isCustomNamed: Boolean(json.device?.isCustomNamed),
      status,
      ipAddress: json.ipAddress || "local",
      os: json.device?.os || os,
      browser: json.device?.browser || browser,
      userAgent,
      timezone,
      isNew: Boolean(json.isNew),
      syncedAt: new Date().toISOString(),
    });

    return {
      allowed,
      isNew: Boolean(json.isNew),
      context: updated,
    };
  } catch {
    const ctx = getActiveDeviceContext();
    return {
      allowed: ctx.status !== "revoked",
      isNew: false,
      context: ctx,
    };
  }
}
