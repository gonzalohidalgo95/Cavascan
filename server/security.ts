import crypto from "crypto";
import dns from "dns/promises";
import net from "net";
import type { NextFunction, Request, Response } from "express";

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  isSuperAdmin: boolean;
}

export interface AuthenticatedRequest extends Request {
  authUser?: VerifiedFirebaseUser;
}

const GOOGLE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;
let pendingCertFetch: Promise<Record<string, string>> | null = null;

async function fetchGoogleSecureTokenCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && cachedCerts.expiresAt > now) {
    return cachedCerts.certs;
  }
  if (!forceRefresh && pendingCertFetch) {
    return pendingCertFetch;
  }

  pendingCertFetch = (async () => {
    const res = await fetch(GOOGLE_CERTS_URL, {
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      throw new Error(`No se pudieron obtener certificados públicos de Google (${res.status}).`);
    }
    const certs = (await res.json()) as Record<string, string>;
    const cc = res.headers.get("cache-control") || "";
    const maxAgeMatch = cc.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.min(21600, Math.max(60, Number(maxAgeMatch[1]))) : 3600;
    cachedCerts = {
      certs,
      expiresAt: Date.now() + maxAgeSec * 1000,
    };
    return certs;
  })();

  try {
    return await pendingCertFetch;
  } finally {
    pendingCertFetch = null;
  }
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((segment.length + 3) % 4);
  const raw = Buffer.from(padded, "base64").toString("utf-8");
  return JSON.parse(raw) as T;
}

export async function verifyFirebaseIdToken(
  token: string,
  expectedProjectId: string
): Promise<VerifiedFirebaseUser> {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Formato de token inválido.");
  }

  const [headerSeg, payloadSeg, sigSeg] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerSeg);
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    throw new Error("Algoritmo o identificador de firma no válido.");
  }

  let certs = await fetchGoogleSecureTokenCerts(false);
  let pem = certs[header.kid];
  if (!pem) {
    certs = await fetchGoogleSecureTokenCerts(true);
    pem = certs[header.kid];
  }
  if (!pem) {
    throw new Error("Certificado de firma de Google no encontrado.");
  }

  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${headerSeg}.${payloadSeg}`);
  verifier.end();

  const sigB64 = sigSeg.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((sigSeg.length + 3) % 4);
  const signatureValid = verifier.verify(pem, Buffer.from(sigB64, "base64"));
  if (!signatureValid) {
    throw new Error("Firma del token de Firebase inválida.");
  }

  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    role?: string;
    firebase?: { sign_in_provider?: string };
  }>(payloadSeg);

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = `https://securetoken.google.com/${expectedProjectId}`;

  if (payload.aud !== expectedProjectId || payload.iss !== expectedIss) {
    throw new Error("Token emitido para otro proyecto.");
  }
  if (typeof payload.sub !== "string" || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new Error("Token sin UID válido.");
  }
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    throw new Error("La sesión expiró. Reintentá la operación.");
  }
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 300) {
    throw new Error("Token con marca temporal inválida.");
  }
  if (typeof payload.auth_time !== "number" || payload.auth_time > nowSec + 300) {
    throw new Error("Marca de autenticación inválida.");
  }
  if (payload.firebase?.sign_in_provider === "anonymous") {
    const err = new Error("Se requiere una cuenta autenticada para usar esta función.");
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (payload.email_verified !== true) {
    const err = new Error("Se requiere correo verificado para usar esta función.");
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const normalizedEmail =
    typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";

  return {
    uid: payload.sub,
    email: normalizedEmail,
    emailVerified: true,
    isSuperAdmin:
      payload.role === "superadmin" || normalizedEmail === "gonzalohidalgo1995@gmail.com",
  };
}

export function createRequireFirebaseAuth(expectedProjectId: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization || "";
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match || !match[1]) {
      res.status(401).json({
        error: "Autenticación requerida. Iniciá sesión con tu cuenta de Google.",
      });
      return;
    }

    try {
      const verified = await verifyFirebaseIdToken(match[1].trim(), expectedProjectId);
      (req as AuthenticatedRequest).authUser = verified;
      next();
    } catch (err) {
      const status =
        err && typeof err === "object" && "statusCode" in err && typeof err.statusCode === "number"
          ? err.statusCode
          : 401;
      const msg =
        err instanceof Error ? err.message : "No se pudo validar tu sesión de Firebase.";
      res.status(status).json({ error: msg });
    }
  };
}

export function getClientIp(req: Request): string {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket?.remoteAddress || "unknown").slice(0, 64);
}

export function createRateLimiter(options: {
  windowMs: number;
  maxPerUid: number;
  maxPerIp: number;
  bucketName: string;
}) {
  const hits = new Map<string, number[]>();
  const MAX_TRACKED_KEYS = 5000;

  const checkBucket = (key: string, limit: number, now: number): number | null => {
    if (hits.size >= MAX_TRACKED_KEYS && !hits.has(key)) {
      // Evict stale entries first
      for (const [k, tsList] of hits.entries()) {
        if (tsList.length === 0 || tsList[tsList.length - 1] <= now - options.windowMs) {
          hits.delete(k);
        }
        if (hits.size < MAX_TRACKED_KEYS) break;
      }
      if (hits.size >= MAX_TRACKED_KEYS) {
        const oldestKey = hits.keys().next().value;
        if (oldestKey) hits.delete(oldestKey);
      }
    }

    const cutoff = now - options.windowMs;
    const prev = (hits.get(key) || []).filter((ts) => ts > cutoff);
    if (prev.length >= limit) {
      const oldestActive = prev[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldestActive + options.windowMs - now) / 1000));
      hits.set(key, prev);
      return retryAfterSec;
    }
    prev.push(now);
    hits.set(key, prev);
    return null;
  };

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const uid = (req as AuthenticatedRequest).authUser?.uid;
    const ip = getClientIp(req);

    if (uid) {
      const retryUid = checkBucket(`${options.bucketName}:uid:${uid}`, options.maxPerUid, now);
      if (retryUid !== null) {
        res.setHeader("Retry-After", String(retryUid));
        res.status(429).json({
          error: `Demasiadas solicitudes seguidas en tu cuenta. Esperá ${retryUid}s antes de reintentar.`,
        });
        return;
      }
    }

    const retryIp = checkBucket(`${options.bucketName}:ip:${ip}`, options.maxPerIp, now);
    if (retryIp !== null) {
      res.setHeader("Retry-After", String(retryIp));
      res.status(429).json({
        error: `Demasiadas solicitudes desde esta red. Esperá ${retryIp}s antes de reintentar.`,
      });
      return;
    }

    next();
  };
}

export function isPrivateOrReservedIp(ipRaw: string): boolean {
  const clean = ipRaw.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (!clean) return true;

  if (clean.startsWith("::ffff:")) {
    return isPrivateOrReservedIp(clean.slice(7));
  }

  const version = net.isIP(clean);
  if (version === 4) {
    const parts = clean.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (version === 6) {
    if (clean === "::" || clean === "::1") return true;
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // Unique local
    if (clean.startsWith("fe8") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) {
      return true; // Link-local fe80::/10
    }
    if (clean.startsWith("ff")) return true; // Multicast
    return false;
  }

  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Solo se permiten URLs http o https.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("No se permiten credenciales embebidas en la URL.");
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost")
  ) {
    throw new Error("Dominio local o interno no permitido.");
  }

  if (net.isIP(host.replace(/^\[|\]$/g, ""))) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error("Dirección IP privada o reservada no permitida.");
    }
    return parsed;
  }

  const resolved = await dns.lookup(host, { all: true, verbatim: true });
  if (!resolved || resolved.length === 0) {
    throw new Error("No se pudo resolver el dominio solicitado.");
  }
  for (const entry of resolved) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw new Error("El dominio resuelve a una IP privada o reservada.");
    }
  }
  return parsed;
}

export async function safePublicFetch(
  rawUrl: string,
  init: RequestInit & { timeoutMs?: number; maxRedirects?: number } = {}
): Promise<globalThis.Response> {
  const maxRedirects = init.maxRedirects ?? 3;
  const timeoutMs = init.timeoutMs ?? 6500;
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafePublicUrl(currentUrl);
    const res = await fetch(currentUrl, {
      ...init,
      redirect: "manual",
      signal: init.signal ?? AbortSignal.timeout(timeoutMs),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location || hop === maxRedirects) {
        throw new Error("Demasiadas redirecciones o destino inválido.");
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    return res;
  }

  throw new Error("No se pudo completar la solicitud de red.");
}

export async function readResponseBufferWithLimit(
  res: globalThis.Response,
  maxBytes: number
): Promise<Buffer> {
  const declaredLen = Number(res.headers.get("content-length") || "0");
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    throw new Error(`El recurso excede el límite máximo permitido (${Math.round(maxBytes / (1024 * 1024))} MB).`);
  }

  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error("El recurso excede el límite máximo permitido.");
    }
    return Buffer.from(ab);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error("El recurso excede el límite máximo permitido.");
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c)), totalBytes);
}

export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  res.setHeader("X-XSS-Protection", "0");
  next();
}
