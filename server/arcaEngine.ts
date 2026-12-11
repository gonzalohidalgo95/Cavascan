import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import * as cheerio from "cheerio";
import forge from "node-forge";
import { assertSafePublicUrl, readResponseBufferWithLimit, safePublicFetch } from "./security.ts";

export type ArcaEnvironment = "homologacion" | "produccion";
export type ArcaConnectionMode = "direct_cert" | "api_provider";
export type ArcaApiProviderId = "afipsdk" | "tusfacturas" | "custom_rest";
export type ArcaEmitterIvaCondition = "monotributo" | "responsable_inscripto" | "exento";
export type ArcaReceiverIvaId = 1 | 4 | 5 | 6;
export type ArcaDocTipo = 80 | 96 | 99;
export type ArcaCbteTipo = 1 | 3 | 6 | 8 | 11 | 13;

export interface EncryptedEnvelope {
  kver: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface ArcaServerEmitItem {
  wineId: string;
  nombre: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  vatRate: number;
}

export interface ArcaServerEmitInput {
  ownerUid: string;
  idempotencyKey: string;
  customerName: string;
  docTipo: ArcaDocTipo;
  docNro: string;
  condicionIvaReceptorId: ArcaReceiverIvaId;
  items: ArcaServerEmitItem[];
  adjustmentAmount: number;
  total: number;
  isCreditNote?: boolean;
  associatedInvoice?: {
    id: string;
    cbteTipo: ArcaCbteTipo;
    pointOfSale: number;
    cbteNumero: number;
    cbteFch: string;
    cbteFormatted: string;
  };
}

export interface ArcaAuthorizedResult {
  pointOfSale: number;
  cbteTipo: ArcaCbteTipo;
  cbteLetra: "A" | "B" | "C";
  isCreditNote: boolean;
  cbteNumero: number;
  cbteFormatted: string;
  cbteFch: string;
  cae: string;
  caeFchVto: string;
  qrUrl: string;
  qrPayloadBase64: string;
  environment: ArcaEnvironment;
  neto: number;
  ivaAmount: number;
  iva21Amount: number;
  iva105Amount: number;
  iva27Amount: number;
  exemptAmount: number;
  total: number;
  observations: string[];
}

const WSAA_URLS: Record<ArcaEnvironment, string> = {
  homologacion: "https://wsaahomo.afip.gov.ar/ws/services/LoginCms",
  produccion: "https://wsaa.afip.gov.ar/ws/services/LoginCms",
};

const WSFE_URLS: Record<ArcaEnvironment, string> = {
  homologacion: "https://wswhomo.afip.gov.ar/wsfev1/service.asmx",
  produccion: "https://servicios1.afip.gov.ar/wsfev1/service.asmx",
};

const VAULT_KEY_FILENAME = ".arca-vault.key";
let cachedVaultKey: Buffer | null = null;

async function getVaultMasterKey(): Promise<Buffer> {
  if (cachedVaultKey) return cachedVaultKey;
  const envSecret = (process.env.ARCA_VAULT_SECRET || "").trim();
  if (envSecret.length >= 16) {
    cachedVaultKey = crypto.createHash("sha256").update(envSecret, "utf8").digest();
    return cachedVaultKey;
  }

  const keyFilePath = path.resolve(process.cwd(), VAULT_KEY_FILENAME);
  try {
    const existingRaw = (await fs.readFile(keyFilePath, "utf8")).trim();
    const decoded = Buffer.from(existingRaw, "base64");
    if (decoded.length === 32) {
      cachedVaultKey = decoded;
      return cachedVaultKey;
    }
  } catch {
    // Key file not created yet
  }

  const generated = crypto.randomBytes(32);
  await fs.writeFile(keyFilePath, generated.toString("base64"), { mode: 0o600 });
  cachedVaultKey = generated;
  return cachedVaultKey;
}

export async function encryptVaultSecret(plaintext: string): Promise<EncryptedEnvelope> {
  const key = await getVaultMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    kver: "v1",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: encrypted.toString("base64"),
  };
}

export async function decryptVaultSecret(env: EncryptedEnvelope): Promise<string> {
  const key = await getVaultMasterKey();
  const iv = Buffer.from(env.iv, "base64");
  const tag = Buffer.from(env.tag, "base64");
  const data = Buffer.from(env.ciphertext, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString("utf8");
}

export function cleanCuitDigits(raw: string): string {
  return String(raw || "").replace(/\D/g, "");
}

export function validateArgentineCuitServer(raw: string): boolean {
  const digits = cleanCuitDigits(raw);
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;
  const mult = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(digits[i]) * mult[i];
  }
  const mod = 11 - (sum % 11);
  const check = mod === 11 ? 0 : mod === 10 ? 9 : mod;
  return check === Number(digits[10]);
}

export async function generateRsaKeyAndCsr(params: {
  cuit: string;
  razonSocial: string;
  cnAlias?: string;
}): Promise<{ privateKeyPem: string; csrPem: string }> {
  const cuitDigits = cleanCuitDigits(params.cuit);
  if (!validateArgentineCuitServer(cuitDigits)) {
    throw new Error("El CUIT ingresado no es válido (verificá los 11 dígitos).");
  }
  const cleanRazon = (params.razonSocial || "").trim().slice(0, 120);
  if (!cleanRazon) {
    throw new Error("Ingresá la Razón Social antes de generar el pedido de certificado (CSR).");
  }
  const cn = (params.cnAlias || "CavaScanPOS").replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 48) || "CavaScanPOS";

  const keyPair = await new Promise<forge.pki.rsa.KeyPair>((resolve, reject) => {
    forge.pki.rsa.generateKeyPair({ bits: 2048 }, (err: Error | null, kp?: forge.pki.rsa.KeyPair) => {
      if (err || !kp) {
        reject(err || new Error("No se pudo generar el par de claves RSA."));
      } else {
        resolve(kp);
      }
    });
  });

  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = keyPair.publicKey;
  csr.setSubject([
    { name: "countryName", value: "AR" },
    { name: "organizationName", value: cleanRazon },
    { name: "commonName", value: cn },
    { type: "2.5.4.5", value: `CUIT ${cuitDigits}` },
  ]);
  csr.sign(keyPair.privateKey, forge.md.sha256.create());

  const privateKeyPem = forge.pki.privateKeyToPem(keyPair.privateKey);
  const csrPem = forge.pki.certificationRequestToPem(csr);
  return { privateKeyPem, csrPem };
}

export function inspectX509Certificate(params: {
  certificatePem: string;
  privateKeyPem?: string;
  expectedCuit?: string;
}): {
  subject: string;
  serialNumber: string;
  validToIso: string;
  cuitMatched: boolean;
} {
  let cert: forge.pki.Certificate;
  try {
    cert = forge.pki.certificateFromPem(params.certificatePem);
  } catch {
    throw new Error("El archivo .crt no es un certificado X.509 en formato PEM válido.");
  }

  const now = new Date();
  if (cert.validity.notAfter.getTime() < now.getTime()) {
    throw new Error(`El certificado venció el ${cert.validity.notAfter.toLocaleDateString("es-AR")}.`);
  }

  if (params.privateKeyPem) {
    let priv: forge.pki.rsa.PrivateKey;
    try {
      priv = forge.pki.privateKeyFromPem(params.privateKeyPem) as forge.pki.rsa.PrivateKey;
    } catch {
      throw new Error("La clave privada (.key) no tiene un formato PEM válido.");
    }
    const pubFromCert = cert.publicKey as forge.pki.rsa.PublicKey;
    if (!pubFromCert?.n || !priv?.n || pubFromCert.n.compareTo(priv.n) !== 0) {
      throw new Error(
        "El certificado (.crt) no corresponde a la clave privada (.key) guardada. Generá un CSR nuevo o subí la clave privada original de ese certificado."
      );
    }
  }

  const subjectParts = cert.subject.attributes.map(
    (a: forge.pki.CertificateField) => `${a.shortName || a.name || a.type}=${a.value}`
  );
  const subject = subjectParts.join(", ").slice(0, 240);
  const serialNumber = String(cert.serialNumber || "").slice(0, 120);
  const validToIso = cert.validity.notAfter.toISOString();

  let cuitMatched = true;
  const cleanExpCuit = cleanCuitDigits(params.expectedCuit || "");
  if (cleanExpCuit.length === 11) {
    cuitMatched = subject.includes(cleanExpCuit);
  }

  return { subject, serialNumber, validToIso, cuitMatched };
}

function formatArgentinaIsoWithOffset(date: Date): string {
  // Argentina is UTC-03:00 year-round (no DST)
  const utcMs = date.getTime();
  const argMs = utcMs - 3 * 60 * 60 * 1000;
  const argDate = new Date(argMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${argDate.getUTCFullYear()}-${pad(argDate.getUTCMonth() + 1)}-${pad(
    argDate.getUTCDate()
  )}T${pad(argDate.getUTCHours())}:${pad(argDate.getUTCMinutes())}:${pad(
    argDate.getUTCSeconds()
  )}-03:00`;
}

export function getArgentinaYyyymmdd(date = new Date()): string {
  const argMs = date.getTime() - 3 * 60 * 60 * 1000;
  const argDate = new Date(argMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${argDate.getUTCFullYear()}${pad(argDate.getUTCMonth() + 1)}${pad(argDate.getUTCDate())}`;
}

function buildLoginTicketRequestXml(service = "wsfe"): string {
  const now = Date.now();
  const genTime = formatArgentinaIsoWithOffset(new Date(now - 10 * 60 * 1000));
  const expTime = formatArgentinaIsoWithOffset(new Date(now + 12 * 60 * 60 * 1000));
  const uniqueId = Math.floor(now / 1000);
  return `<?xml version="1.0" encoding="UTF-8"?>
<loginTicketRequest version="1.0">
  <header>
    <uniqueId>${uniqueId}</uniqueId>
    <generationTime>${genTime}</generationTime>
    <expirationTime>${expTime}</expirationTime>
  </header>
  <service>${service}</service>
</loginTicketRequest>`;
}

function signTraToCmsBase64(traXml: string, certificatePem: string, privateKeyPem: string): string {
  const cert = forge.pki.certificateFromPem(certificatePem);
  const privateKey = forge.pki.privateKeyFromPem(privateKeyPem);

  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(traXml, "utf8");
  p7.addCertificate(cert);
  p7.addSigner({
    key: privateKey,
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      {
        type: forge.pki.oids.contentType,
        value: forge.pki.oids.data,
      },
      {
        type: forge.pki.oids.messageDigest,
      },
      {
        type: forge.pki.oids.signingTime,
        value: new Date() as unknown as string,
      },
    ],
  });
  p7.sign();

  const asn1 = p7.toAsn1();
  const derBytes = forge.asn1.toDer(asn1).getBytes();
  return Buffer.from(derBytes, "binary").toString("base64");
}

function escapeXml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unescapeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

interface WsaaTicket {
  token: string;
  sign: string;
  expiresAtMs: number;
}

const wsaaTicketCache = new Map<string, WsaaTicket>();
const wsaaInflight = new Map<string, Promise<WsaaTicket>>();

async function getWsaaAccessTicket(params: {
  ownerUid: string;
  environment: ArcaEnvironment;
  cuit: string;
  certificatePem: string;
  privateKeyPem: string;
}): Promise<WsaaTicket> {
  const cacheKey = `${params.ownerUid}:${params.environment}:${cleanCuitDigits(params.cuit)}:wsfe`;
  const now = Date.now();
  const cached = wsaaTicketCache.get(cacheKey);
  if (cached && cached.expiresAtMs - 15 * 60 * 1000 > now) {
    return cached;
  }

  const existingInflight = wsaaInflight.get(cacheKey);
  if (existingInflight) {
    return existingInflight;
  }

  const job = (async (): Promise<WsaaTicket> => {
    const traXml = buildLoginTicketRequestXml("wsfe");
    const cmsBase64 = signTraToCmsBase64(traXml, params.certificatePem, params.privateKeyPem);
    const soapBody = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov">
  <soapenv:Header/>
  <soapenv:Body>
    <wsaa:loginCms>
      <wsaa:in0>${cmsBase64}</wsaa:in0>
    </wsaa:loginCms>
  </soapenv:Body>
</soapenv:Envelope>`;

    const wsaaUrl = WSAA_URLS[params.environment];
    const res = await safePublicFetch(wsaaUrl, {
      method: "POST",
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        SOAPAction: '""',
      },
      body: soapBody,
      timeoutMs: 12_000,
    });

    const rawText = (await readResponseBufferWithLimit(res, 2 * 1024 * 1024)).toString("utf8");
    const $soap = cheerio.load(rawText, { xmlMode: true });
    const faultString = $soap("faultstring").text().trim();
    if (!res.ok || faultString) {
      throw new Error(
        faultString
          ? `ARCA WSAA rechazó la autenticación: ${faultString}`
          : `Error HTTP ${res.status} conectando con ARCA WSAA.`
      );
    }

    const innerRaw = $soap("loginCmsReturn").text().trim();
    const innerXml = innerRaw.includes("<") ? innerRaw : unescapeXmlEntities(innerRaw);
    const $ticket = cheerio.load(innerXml, { xmlMode: true });
    const token = $ticket("token").text().trim();
    const sign = $ticket("sign").text().trim();
    const expStr = $ticket("expirationTime").text().trim();

    if (!token || !sign) {
      throw new Error("ARCA WSAA no devolvió Token/Sign válidos.");
    }

    const parsedExp = Date.parse(expStr);
    const expiresAtMs = Number.isFinite(parsedExp) ? parsedExp : Date.now() + 11 * 60 * 60 * 1000;
    const ticket: WsaaTicket = { token, sign, expiresAtMs };
    wsaaTicketCache.set(cacheKey, ticket);
    return ticket;
  })();

  wsaaInflight.set(cacheKey, job);
  try {
    return await job;
  } finally {
    wsaaInflight.delete(cacheKey);
  }
}

async function callWsfeSoap(
  environment: ArcaEnvironment,
  operation: string,
  bodyInnerXml: string
): Promise<cheerio.CheerioAPI> {
  const envelope = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/">
  <soapenv:Header/>
  <soapenv:Body>
    ${bodyInnerXml}
  </soapenv:Body>
</soapenv:Envelope>`;

  const res = await safePublicFetch(WSFE_URLS[environment], {
    method: "POST",
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      SOAPAction: `"http://ar.gov.afip.dif.FEV1/${operation}"`,
    },
    body: envelope,
    timeoutMs: 15_000,
  });

  const xmlText = (await readResponseBufferWithLimit(res, 4 * 1024 * 1024)).toString("utf8");
  const $ = cheerio.load(xmlText, { xmlMode: true });
  const fault = $("faultstring").text().trim();
  if (!res.ok || fault) {
    throw new Error(
      fault ? `ARCA WSFEv1: ${fault}` : `Error HTTP ${res.status} al comunicarse con ARCA WSFEv1.`
    );
  }

  const errs: string[] = [];
  $("Errors > Err").each((_, el) => {
    const code = $(el).find("Code").text().trim();
    const msg = $(el).find("Msg").text().trim();
    if (code || msg) errs.push(`[${code}] ${msg}`);
  });
  if (errs.length > 0) {
    throw new Error(`ARCA devolvió error: ${errs.join(" | ")}`);
  }

  return $;
}

export async function testDirectWsfeConnection(params: {
  ownerUid: string;
  environment: ArcaEnvironment;
  cuit: string;
  pointOfSale: number;
  emitterCondition: ArcaEmitterIvaCondition;
  certificatePem: string;
  privateKeyPem: string;
}): Promise<{
  ok: boolean;
  message: string;
  serverStatus: { appServer: string; dbServer: string; authServer: string };
  lastCbteAuthorized: number | null;
  pointsOfSale: number[];
}> {
  const cuitDigits = cleanCuitDigits(params.cuit);
  if (!validateArgentineCuitServer(cuitDigits)) {
    throw new Error("El CUIT configurado es inválido.");
  }

  // 1. Check FEDummy status
  const $dummy = await callWsfeSoap(
    params.environment,
    "FEDummy",
    "<ar:FEDummy/>"
  );
  const appServer = $dummy("AppServer").text().trim() || "?";
  const dbServer = $dummy("DbServer").text().trim() || "?";
  const authServer = $dummy("AuthServer").text().trim() || "?";

  // 2. Authenticate via WSAA
  const ticket = await getWsaaAccessTicket({
    ownerUid: params.ownerUid,
    environment: params.environment,
    cuit: cuitDigits,
    certificatePem: params.certificatePem,
    privateKeyPem: params.privateKeyPem,
  });

  // 3. Query points of sale (optional in homo if none enabled yet)
  const pointsOfSale: number[] = [];
  try {
    const $ptos = await callWsfeSoap(
      params.environment,
      "FEParamGetPtosVenta",
      `<ar:FEParamGetPtosVenta>
        <ar:Auth>
          <ar:Token>${escapeXml(ticket.token)}</ar:Token>
          <ar:Sign>${escapeXml(ticket.sign)}</ar:Sign>
          <ar:Cuit>${cuitDigits}</ar:Cuit>
        </ar:Auth>
      </ar:FEParamGetPtosVenta>`
    );
    $ptos("PtoVenta").each((_, el) => {
      const nro = Number($ptos(el).find("Nro").text().trim());
      if (Number.isFinite(nro) && nro > 0) pointsOfSale.push(nro);
    });
  } catch {
    // Homologation CUITs sometimes return error 602 if no POS created in portal yet
  }

  // 4. Query FECompUltimoAutorizado for primary CbteTipo (11 for Mono/Exento, 6 for RI)
  const sampleCbteTipo = params.emitterCondition === "responsable_inscripto" ? 6 : 11;
  const $last = await callWsfeSoap(
    params.environment,
    "FECompUltimoAutorizado",
    `<ar:FECompUltimoAutorizado>
      <ar:Auth>
        <ar:Token>${escapeXml(ticket.token)}</ar:Token>
        <ar:Sign>${escapeXml(ticket.sign)}</ar:Sign>
        <ar:Cuit>${cuitDigits}</ar:Cuit>
      </ar:Auth>
      <ar:PtoVta>${Math.max(1, Math.round(params.pointOfSale))}</ar:PtoVta>
      <ar:CbteTipo>${sampleCbteTipo}</ar:CbteTipo>
    </ar:FECompUltimoAutorizado>`
  );
  const lastCbteAuthorized = Number($last("CbteNro").text().trim() || "0");

  return {
    ok: true,
    message: `Conexión exitosa (${params.environment.toUpperCase()}). Último comprobante tipo ${sampleCbteTipo} en PV ${String(
      params.pointOfSale
    ).padStart(4, "0")}: #${lastCbteAuthorized}.`,
    serverStatus: { appServer, dbServer, authServer },
    lastCbteAuthorized,
    pointsOfSale,
  };
}

export function resolveComprobanteServer(
  emitterCondition: ArcaEmitterIvaCondition,
  receiverIvaId: ArcaReceiverIvaId,
  isCreditNote: boolean
): { cbteTipo: ArcaCbteTipo; cbteLetra: "A" | "B" | "C" } {
  if (emitterCondition === "monotributo" || emitterCondition === "exento") {
    return { cbteTipo: isCreditNote ? 13 : 11, cbteLetra: "C" };
  }
  if (receiverIvaId === 1 || receiverIvaId === 6) {
    return { cbteTipo: isCreditNote ? 3 : 1, cbteLetra: "A" };
  }
  return { cbteTipo: isCreditNote ? 8 : 6, cbteLetra: "B" };
}

function buildOfficialQr(params: {
  cbteFch: string;
  cuit: string;
  pointOfSale: number;
  cbteTipo: ArcaCbteTipo;
  cbteNumero: number;
  total: number;
  docTipo: ArcaDocTipo;
  docNro: string;
  cae: string;
}): { qrUrl: string; qrPayloadBase64: string } {
  const f = params.cbteFch;
  const fechaIso =
    f.length === 8 ? `${f.slice(0, 4)}-${f.slice(4, 6)}-${f.slice(6, 8)}` : f;
  const qrJson = {
    ver: 1,
    fecha: fechaIso,
    cuit: Number(cleanCuitDigits(params.cuit)),
    ptoVta: Math.round(params.pointOfSale),
    tipoCmp: params.cbteTipo,
    nroCmp: params.cbteNumero,
    importe: Math.round(params.total * 100) / 100,
    moneda: "PES",
    ctz: 1,
    tipoDocRec: params.docTipo,
    nroDocRec: Number(cleanCuitDigits(params.docNro) || 0),
    tipoCodAut: "E",
    codAut: Number(cleanCuitDigits(params.cae) || 0),
  };
  const qrPayloadBase64 = Buffer.from(JSON.stringify(qrJson), "utf8").toString("base64");
  const qrUrl = `https://www.arca.gob.ar/fe/qr/?p=${encodeURIComponent(qrPayloadBase64)}`;
  return { qrUrl, qrPayloadBase64 };
}

function computeServerTaxBuckets(
  items: ArcaServerEmitItem[],
  adjustmentAmount: number,
  emitterCondition: ArcaEmitterIvaCondition
): {
  neto: number;
  ivaAmount: number;
  iva21Amount: number;
  iva105Amount: number;
  iva27Amount: number;
  exemptAmount: number;
  total: number;
  alicIvaList: Array<{ id: number; baseImp: number; importe: number }>;
} {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const rawGross = items.reduce((acc, it) => acc + (Number(it.lineTotal) || 0), 0);
  const targetTotal = Math.max(0.01, r2(rawGross + (Number(adjustmentAmount) || 0)));

  if (emitterCondition !== "responsable_inscripto") {
    return {
      neto: targetTotal,
      ivaAmount: 0,
      iva21Amount: 0,
      iva105Amount: 0,
      iva27Amount: 0,
      exemptAmount: 0,
      total: targetTotal,
      alicIvaList: [],
    };
  }

  const ratio = rawGross > 0 ? targetTotal / rawGross : 1;
  let gross21 = 0;
  let gross105 = 0;
  let gross27 = 0;
  let grossEx = 0;

  for (const it of items) {
    const grossLine = Math.max(0, (Number(it.lineTotal) || 0) * ratio);
    const rate = Number(it.vatRate ?? 21);
    if (rate === 21) gross21 += grossLine;
    else if (rate === 10.5) gross105 += grossLine;
    else if (rate === 27) gross27 += grossLine;
    else grossEx += grossLine;
  }

  const base21 = r2(gross21 / 1.21);
  const iva21Amount = r2(gross21 - base21);
  const base105 = r2(gross105 / 1.105);
  const iva105Amount = r2(gross105 - base105);
  const base27 = r2(gross27 / 1.27);
  const iva27Amount = r2(gross27 - base27);
  const exemptAmount = r2(grossEx);

  const alicIvaList: Array<{ id: number; baseImp: number; importe: number }> = [];
  if (base21 > 0 || iva21Amount > 0) {
    alicIvaList.push({ id: 5, baseImp: base21, importe: iva21Amount });
  }
  if (base105 > 0 || iva105Amount > 0) {
    alicIvaList.push({ id: 4, baseImp: base105, importe: iva105Amount });
  }
  if (base27 > 0 || iva27Amount > 0) {
    alicIvaList.push({ id: 6, baseImp: base27, importe: iva27Amount });
  }

  const ivaAmount = r2(iva21Amount + iva105Amount + iva27Amount);
  const neto = r2(base21 + base105 + base27);
  // Adjust rounding drift of 0.01 against ImpNeto + main bucket so AFIP ImpTotal == ImpNeto + ImpOpEx + ImpIVA strictly
  const sumParts = r2(neto + ivaAmount + exemptAmount);
  const drift = r2(targetTotal - sumParts);
  let finalNeto = neto;
  if (Math.abs(drift) > 0 && Math.abs(drift) <= 0.05 && alicIvaList.length > 0) {
    alicIvaList[0].baseImp = r2(alicIvaList[0].baseImp + drift);
    finalNeto = r2(finalNeto + drift);
  } else if (Math.abs(drift) > 0 && Math.abs(drift) <= 0.05 && exemptAmount > 0) {
    // all exempt
  }

  return {
    neto: finalNeto,
    ivaAmount,
    iva21Amount,
    iva105Amount,
    iva27Amount,
    exemptAmount: Math.abs(drift) > 0 && alicIvaList.length === 0 ? r2(exemptAmount + drift) : exemptAmount,
    total: targetTotal,
    alicIvaList,
  };
}

export async function emitDirectWsfeInvoice(params: {
  ownerUid: string;
  environment: ArcaEnvironment;
  cuit: string;
  pointOfSale: number;
  emitterCondition: ArcaEmitterIvaCondition;
  concepto: 1 | 2 | 3;
  certificatePem: string;
  privateKeyPem: string;
  input: ArcaServerEmitInput;
}): Promise<ArcaAuthorizedResult> {
  const cuitDigits = cleanCuitDigits(params.cuit);
  if (!validateArgentineCuitServer(cuitDigits)) {
    throw new Error("El CUIT del comercio configurado no es válido.");
  }

  const ptoVta = Math.max(1, Math.round(params.pointOfSale));
  const isCreditNote = Boolean(params.input.isCreditNote);
  const { cbteTipo, cbteLetra } = resolveComprobanteServer(
    params.emitterCondition,
    params.input.condicionIvaReceptorId,
    isCreditNote
  );

  if (isCreditNote && !params.input.associatedInvoice) {
    throw new Error("Para emitir una Nota de Crédito AFIP debés asociar el comprobante original.");
  }

  const docNroDigits = cleanCuitDigits(params.input.docNro) || "0";
  const docTipo: ArcaDocTipo = params.input.docTipo;
  if (docTipo === 80 && !validateArgentineCuitServer(docNroDigits)) {
    throw new Error("El CUIT del receptor no es válido (verificá los 11 dígitos).");
  }
  if (docTipo === 96 && (docNroDigits.length < 7 || docNroDigits.length > 9)) {
    throw new Error("El DNI del receptor debe tener entre 7 y 9 dígitos.");
  }

  const breakdown = computeServerTaxBuckets(
    params.input.items,
    params.input.adjustmentAmount,
    params.emitterCondition
  );

  const ticket = await getWsaaAccessTicket({
    ownerUid: params.ownerUid,
    environment: params.environment,
    cuit: cuitDigits,
    certificatePem: params.certificatePem,
    privateKeyPem: params.privateKeyPem,
  });

  // 1. Get last authorized number
  const $last = await callWsfeSoap(
    params.environment,
    "FECompUltimoAutorizado",
    `<ar:FECompUltimoAutorizado>
      <ar:Auth>
        <ar:Token>${escapeXml(ticket.token)}</ar:Token>
        <ar:Sign>${escapeXml(ticket.sign)}</ar:Sign>
        <ar:Cuit>${cuitDigits}</ar:Cuit>
      </ar:Auth>
      <ar:PtoVta>${ptoVta}</ar:PtoVta>
      <ar:CbteTipo>${cbteTipo}</ar:CbteTipo>
    </ar:FECompUltimoAutorizado>`
  );
  const lastNro = Number($last("CbteNro").text().trim() || "0");
  const nextNro = lastNro + 1;
  const cbteFch = getArgentinaYyyymmdd();
  const concepto = params.concepto || 1;

  const serviceDatesXml =
    concepto === 2 || concepto === 3
      ? `<ar:FchServDesde>${cbteFch}</ar:FchServDesde>
         <ar:FchServHasta>${cbteFch}</ar:FchServHasta>
         <ar:FchVtoPago>${cbteFch}</ar:FchVtoPago>`
      : "";

  const cbtesAsocXml =
    isCreditNote && params.input.associatedInvoice
      ? `<ar:CbtesAsoc>
           <ar:CbteAsoc>
             <ar:Tipo>${params.input.associatedInvoice.cbteTipo}</ar:Tipo>
             <ar:PtoVta>${params.input.associatedInvoice.pointOfSale}</ar:PtoVta>
             <ar:Nro>${params.input.associatedInvoice.cbteNumero}</ar:Nro>
             <ar:Cuit>${cuitDigits}</ar:Cuit>
             <ar:CbteFch>${escapeXml(params.input.associatedInvoice.cbteFch)}</ar:CbteFch>
           </ar:CbteAsoc>
         </ar:CbtesAsoc>`
      : "";

  const ivaXml =
    params.emitterCondition === "responsable_inscripto" && breakdown.alicIvaList.length > 0
      ? `<ar:Iva>
           ${breakdown.alicIvaList
             .map(
               (a) => `<ar:AlicIva>
             <ar:Id>${a.id}</ar:Id>
             <ar:BaseImp>${a.baseImp.toFixed(2)}</ar:BaseImp>
             <ar:Importe>${a.importe.toFixed(2)}</ar:Importe>
           </ar:AlicIva>`
             )
             .join("")}
         </ar:Iva>`
      : "";

  const reqXml = `<ar:FECAESolicitar>
    <ar:Auth>
      <ar:Token>${escapeXml(ticket.token)}</ar:Token>
      <ar:Sign>${escapeXml(ticket.sign)}</ar:Sign>
      <ar:Cuit>${cuitDigits}</ar:Cuit>
    </ar:Auth>
    <ar:FeCAEReq>
      <ar:FeCabReq>
        <ar:CantReg>1</ar:CantReg>
        <ar:PtoVta>${ptoVta}</ar:PtoVta>
        <ar:CbteTipo>${cbteTipo}</ar:CbteTipo>
      </ar:FeCabReq>
      <ar:FeDetReq>
        <ar:FECAEDetRequest>
          <ar:Concepto>${concepto}</ar:Concepto>
          <ar:DocTipo>${docTipo}</ar:DocTipo>
          <ar:DocNro>${docTipo === 99 ? 0 : docNroDigits}</ar:DocNro>
          <ar:CbteDesde>${nextNro}</ar:CbteDesde>
          <ar:CbteHasta>${nextNro}</ar:CbteHasta>
          <ar:CbteFch>${cbteFch}</ar:CbteFch>
          <ar:ImpTotal>${breakdown.total.toFixed(2)}</ar:ImpTotal>
          <ar:ImpTotConc>0.00</ar:ImpTotConc>
          <ar:ImpNeto>${breakdown.neto.toFixed(2)}</ar:ImpNeto>
          <ar:ImpOpEx>${breakdown.exemptAmount.toFixed(2)}</ar:ImpOpEx>
          <ar:ImpTrib>0.00</ar:ImpTrib>
          <ar:ImpIVA>${breakdown.ivaAmount.toFixed(2)}</ar:ImpIVA>
          ${serviceDatesXml}
          <ar:MonId>PES</ar:MonId>
          <ar:MonCotiz>1</ar:MonCotiz>
          <ar:CondicionIVAReceptorId>${params.input.condicionIvaReceptorId}</ar:CondicionIVAReceptorId>
          ${cbtesAsocXml}
          ${ivaXml}
        </ar:FECAEDetRequest>
      </ar:FeDetReq>
    </ar:FeCAEReq>
  </ar:FECAESolicitar>`;

  const $res = await callWsfeSoap(params.environment, "FECAESolicitar", reqXml);
  const resultado = $res("FECAEDetResponse > Resultado").first().text().trim();
  const cae = $res("FECAEDetResponse > CAE").first().text().trim();
  const caeFchVto = $res("FECAEDetResponse > CAEFchVto").first().text().trim();

  const observations: string[] = [];
  $res("Observaciones > Obs").each((_, el) => {
    const code = $res(el).find("Code").text().trim();
    const msg = $res(el).find("Msg").text().trim();
    if (code || msg) observations.push(`[${code}] ${msg}`);
  });

  if (resultado !== "A" || !cae) {
    throw new Error(
      observations.length > 0
        ? `ARCA rechazó el comprobante: ${observations.join(" | ")}`
        : "ARCA rechazó el comprobante sin devolver CAE."
    );
  }

  const pvStr = String(ptoVta).padStart(4, "0");
  const numStr = String(nextNro).padStart(8, "0");
  const cbteFormatted = `${pvStr}-${numStr}`;
  const { qrUrl, qrPayloadBase64 } = buildOfficialQr({
    cbteFch,
    cuit: cuitDigits,
    pointOfSale: ptoVta,
    cbteTipo,
    cbteNumero: nextNro,
    total: breakdown.total,
    docTipo,
    docNro: docTipo === 99 ? "0" : docNroDigits,
    cae,
  });

  return {
    pointOfSale: ptoVta,
    cbteTipo,
    cbteLetra,
    isCreditNote,
    cbteNumero: nextNro,
    cbteFormatted,
    cbteFch,
    cae,
    caeFchVto,
    qrUrl,
    qrPayloadBase64,
    environment: params.environment,
    neto: breakdown.neto,
    ivaAmount: breakdown.ivaAmount,
    iva21Amount: breakdown.iva21Amount,
    iva105Amount: breakdown.iva105Amount,
    iva27Amount: breakdown.iva27Amount,
    exemptAmount: breakdown.exemptAmount,
    total: breakdown.total,
    observations,
  };
}

export async function emitViaApiProvider(params: {
  providerId: ArcaApiProviderId;
  endpoint?: string;
  apiToken: string;
  environment: ArcaEnvironment;
  cuit: string;
  pointOfSale: number;
  emitterCondition: ArcaEmitterIvaCondition;
  concepto: 1 | 2 | 3;
  input: ArcaServerEmitInput;
}): Promise<ArcaAuthorizedResult> {
  const cuitDigits = cleanCuitDigits(params.cuit);
  const ptoVta = Math.max(1, Math.round(params.pointOfSale));
  const isCreditNote = Boolean(params.input.isCreditNote);
  const { cbteTipo, cbteLetra } = resolveComprobanteServer(
    params.emitterCondition,
    params.input.condicionIvaReceptorId,
    isCreditNote
  );
  const breakdown = computeServerTaxBuckets(
    params.input.items,
    params.input.adjustmentAmount,
    params.emitterCondition
  );
  const cbteFch = getArgentinaYyyymmdd();
  const docNroDigits = cleanCuitDigits(params.input.docNro) || "0";

  let targetUrl = "";
  if (params.providerId === "afipsdk") {
    targetUrl = "https://app.afipsdk.com/api/v1/afip/requests";
  } else if (params.providerId === "tusfacturas") {
    targetUrl = "https://www.tusfacturas.app/app/api/v2/facturacion/nuevo";
  } else {
    targetUrl = (params.endpoint || "").trim();
  }

  if (!targetUrl) {
    throw new Error("Falta configurar la URL del proveedor API externo de facturación.");
  }
  await assertSafePublicUrl(targetUrl);

  const payload =
    params.providerId === "afipsdk"
      ? {
          environment: params.environment === "produccion" ? "prod" : "dev",
          method: "createNextVoucher",
          params: {
            wsid: "wsfe",
            cuit: Number(cuitDigits),
            PtoVta: ptoVta,
            CbteTipo: cbteTipo,
            Concepto: params.concepto || 1,
            DocTipo: params.input.docTipo,
            DocNro: params.input.docTipo === 99 ? 0 : Number(docNroDigits),
            CbteFch: Number(cbteFch),
            ImpTotal: breakdown.total,
            ImpTotConc: 0,
            ImpNeto: breakdown.neto,
            ImpOpEx: breakdown.exemptAmount,
            ImpIVA: breakdown.ivaAmount,
            ImpTrib: 0,
            MonId: "PES",
            MonCotiz: 1,
            CondicionIVAReceptorId: params.input.condicionIvaReceptorId,
            ...(breakdown.alicIvaList.length > 0
              ? {
                  Iva: breakdown.alicIvaList.map((a) => ({
                    Id: a.id,
                    BaseImp: a.baseImp,
                    Importe: a.importe,
                  })),
                }
              : {}),
            ...(isCreditNote && params.input.associatedInvoice
              ? {
                  CbtesAsoc: [
                    {
                      Tipo: params.input.associatedInvoice.cbteTipo,
                      PtoVta: params.input.associatedInvoice.pointOfSale,
                      Nro: params.input.associatedInvoice.cbteNumero,
                    },
                  ],
                }
              : {}),
          },
        }
      : {
          environment: params.environment,
          cuit: cuitDigits,
          pointOfSale: ptoVta,
          cbteTipo,
          cbteFch,
          concepto: params.concepto || 1,
          docTipo: params.input.docTipo,
          docNro: params.input.docTipo === 99 ? "0" : docNroDigits,
          condicionIvaReceptorId: params.input.condicionIvaReceptorId,
          neto: breakdown.neto,
          ivaAmount: breakdown.ivaAmount,
          exemptAmount: breakdown.exemptAmount,
          total: breakdown.total,
          items: params.input.items,
          associatedInvoice: params.input.associatedInvoice ?? null,
        };

  const res = await safePublicFetch(targetUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.apiToken}`,
    },
    body: JSON.stringify(payload),
    timeoutMs: 15_000,
  });

  const buf = await readResponseBufferWithLimit(res, 2 * 1024 * 1024);
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(buf.toString("utf8")) as Record<string, unknown>;
  } catch {
    throw new Error(`El proveedor API respondió un formato inválido (HTTP ${res.status}).`);
  }

  if (!res.ok) {
    const errMsg =
      typeof json.error === "string"
        ? json.error
        : typeof json.message === "string"
          ? json.message
          : `Error HTTP ${res.status} del proveedor API.`;
    throw new Error(errMsg);
  }

  const cae = String(json.CAE || json.cae || "").trim();
  const caeFchVto = String(json.CAEFchVto || json.caeFchVto || json.vencimiento_cae || "").replace(/\D/g, "") || cbteFch;
  const cbteNumero = Number(json.voucherNumber || json.cbteNumero || json.CbteDesde || json.numero || 0);

  if (!cae || !Number.isFinite(cbteNumero) || cbteNumero < 1) {
    throw new Error("El proveedor API no devolvió CAE ni número de comprobante válidos.");
  }

  const pvStr = String(ptoVta).padStart(4, "0");
  const numStr = String(cbteNumero).padStart(8, "0");
  const cbteFormatted = `${pvStr}-${numStr}`;
  const { qrUrl, qrPayloadBase64 } = buildOfficialQr({
    cbteFch,
    cuit: cuitDigits,
    pointOfSale: ptoVta,
    cbteTipo,
    cbteNumero,
    total: breakdown.total,
    docTipo: params.input.docTipo,
    docNro: params.input.docTipo === 99 ? "0" : docNroDigits,
    cae,
  });

  return {
    pointOfSale: ptoVta,
    cbteTipo,
    cbteLetra,
    isCreditNote,
    cbteNumero,
    cbteFormatted,
    cbteFch,
    cae,
    caeFchVto,
    qrUrl,
    qrPayloadBase64,
    environment: params.environment,
    neto: breakdown.neto,
    ivaAmount: breakdown.ivaAmount,
    iva21Amount: breakdown.iva21Amount,
    iva105Amount: breakdown.iva105Amount,
    iva27Amount: breakdown.iva27Amount,
    exemptAmount: breakdown.exemptAmount,
    total: breakdown.total,
    observations: [],
  };
}

// ---------- Firestore REST helpers (forward caller Bearer token so Firestore Security Rules apply) ----------

type FsRestValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null }
  | { mapValue: { fields: Record<string, FsRestValue> } };

export function jsToFirestoreValue(val: unknown): FsRestValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (typeof val === "object" && !Array.isArray(val)) {
    const fields: Record<string, FsRestValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = jsToFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function firestoreValueToJs(val: Record<string, unknown> | undefined): unknown {
  if (!val) return undefined;
  if ("stringValue" in val) return val.stringValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("booleanValue" in val) return Boolean(val.booleanValue);
  if ("timestampValue" in val) return val.timestampValue;
  if ("nullValue" in val) return null;
  if ("mapValue" in val) {
    const fields = ((val.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields) || {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = firestoreValueToJs(v);
    }
    return out;
  }
  return undefined;
}

export function decodeFirestoreRestDoc(docJson: {
  fields?: Record<string, Record<string, unknown>>;
}): Record<string, unknown> {
  const fields = docJson.fields || {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = firestoreValueToJs(v);
  }
  return out;
}

export async function firestoreRestGetDoc(params: {
  projectId: string;
  databaseId: string;
  bearerToken: string;
  collectionPath: string;
  docId: string;
}): Promise<{ exists: boolean; data: Record<string, unknown> | null; rawFields?: Record<string, Record<string, unknown>> }> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    params.projectId
  )}/databases/${encodeURIComponent(params.databaseId)}/documents/${encodeURIComponent(
    params.collectionPath
  )}/${encodeURIComponent(params.docId)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${params.bearerToken}` },
    signal: AbortSignal.timeout(8000),
  });
  if (res.status === 404) return { exists: false, data: null };
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Firestore REST error (${res.status}): ${errText.slice(0, 180)}`);
  }
  const json = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
  return { exists: true, data: decodeFirestoreRestDoc(json), rawFields: json.fields };
}

export async function firestoreRestCommitDoc(params: {
  projectId: string;
  databaseId: string;
  bearerToken: string;
  collectionPath: string;
  docId: string;
  fields: Record<string, FsRestValue>;
  preserveCreatedAtIso?: string;
}): Promise<void> {
  const docName = `projects/${params.projectId}/databases/${params.databaseId}/documents/${params.collectionPath}/${params.docId}`;
  const fullFields: Record<string, FsRestValue> = { ...params.fields };
  const updateTransforms: Array<{ fieldPath: string; setToServerValue: "REQUEST_TIME" }> = [
    { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" },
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
    throw new Error(`No se pudo guardar en Firestore (${res.status}): ${errText.slice(0, 220)}`);
  }
}

export async function firestoreRestFindInvoiceByIdempotencyKey(params: {
  projectId: string;
  databaseId: string;
  bearerToken: string;
  ownerUid: string;
  idempotencyKey: string;
}): Promise<Record<string, unknown> | null> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    params.projectId
  )}/databases/${encodeURIComponent(params.databaseId)}/documents:runQuery`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.bearerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: "arcaInvoices" }],
        where: {
          compositeFilter: {
            op: "AND",
            filters: [
              {
                fieldFilter: {
                  field: { fieldPath: "ownerId" },
                  op: "EQUAL",
                  value: { stringValue: params.ownerUid },
                },
              },
              {
                fieldFilter: {
                  field: { fieldPath: "idempotencyKey" },
                  op: "EQUAL",
                  value: { stringValue: params.idempotencyKey },
                },
              },
            ],
          },
        },
        limit: 1,
      },
    }),
    signal: AbortSignal.timeout(6000),
  });

  if (!res.ok) return null;
  const rows = (await res.json()) as Array<{
    document?: { fields?: Record<string, Record<string, unknown>> };
  }>;
  const firstDoc = rows.find((r) => r.document)?.document;
  if (!firstDoc) return null;
  return decodeFirestoreRestDoc(firstDoc);
}
