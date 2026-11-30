import type { WineItem, WineVariant } from "../types/wine";

export function normalizeBarcode(raw: string): string {
  return (raw || "")
    .trim()
    .replace(/[\r\n\t]+/g, "")
    .replace(/\s+/g, "")
    .slice(0, 64);
}

export function generateInternalSku(
  wine: Pick<WineItem, "nombre" | "bodega" | "varietal">,
  variantLabel?: string,
  existingBarcodes?: Set<string>
): string {
  const toCode = (val: string, len: number) =>
    (val || "")
      .toUpperCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, len);

  const prefix = toCode(wine.bodega || wine.nombre, 3) || "VIN";
  const mid = toCode(wine.nombre, 3) || "001";
  const suf = toCode(variantLabel || wine.varietal, 3);
  const rand = String(Math.floor(100 + Math.random() * 900));

  let candidate = [prefix, mid, suf || rand].filter(Boolean).join("-");
  if (existingBarcodes && existingBarcodes.has(candidate.toLowerCase())) {
    candidate = `${candidate}-${rand}`;
  }
  return candidate.slice(0, 64);
}

export function findWineByBarcode(
  wines: WineItem[],
  rawCode: string
): { wine: WineItem; variant?: WineVariant; isBox?: boolean; unidadesPorCaja?: number } | null {
  const code = normalizeBarcode(rawCode).toLowerCase();
  if (!code) return null;

  // 1. Exact match on variant/subproduct barcode first
  for (const wine of wines) {
    if (Array.isArray(wine.variants)) {
      for (const variant of wine.variants) {
        if (
          variant.codigoBarra &&
          normalizeBarcode(variant.codigoBarra).toLowerCase() === code
        ) {
          return { wine, variant };
        }
      }
    }
  }

  // 2. Exact match on main product barcode
  for (const wine of wines) {
    if (
      wine.codigoBarra &&
      normalizeBarcode(wine.codigoBarra).toLowerCase() === code
    ) {
      return { wine };
    }
  }

  // 3. Exact match on box barcode (codigoBarraCaja)
  for (const wine of wines) {
    if (
      wine.codigoBarraCaja &&
      normalizeBarcode(wine.codigoBarraCaja).toLowerCase() === code
    ) {
      return { wine, isBox: true, unidadesPorCaja: wine.unidadesPorCaja || 6 };
    }
  }

  return null;
}

export function playPosBeep(kind: "ok" | "err" | "sale"): void {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;
    if (kind === "ok") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(1046.5, now);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.start(now);
      osc.stop(now + 0.095);
    } else if (kind === "sale") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.setValueAtTime(1318.5, now + 0.07);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.23);
    } else {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(240, now);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.19);
    }

    setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 350);
  } catch {
    // Ignore audio context autoplay/browser restrictions
  }
}

export function isNativeBarcodeDetectorSupported(): boolean {
  return typeof window !== "undefined" && "BarcodeDetector" in window;
}

export interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
}

export function isWebSerialSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "serial" in navigator &&
    typeof (navigator as unknown as { serial?: { requestPort?: unknown } }).serial
      ?.requestPort === "function"
  );
}

export function isSafariBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const isApple = /Macintosh|iPhone|iPad|iPod/.test(ua);
  const isWebKit = /WebKit/.test(ua);
  const isChromeOrEdge = /Chrome|Chromium|Edg|CriOS|OPR/.test(ua);
  return isApple && isWebKit && !isChromeOrEdge;
}

export interface BrowserHardwareReport {
  browserName: string;
  isChromeOrEdge: boolean;
  isSafari: boolean;
  supportsWebSerial: boolean;
  recommendedMethod: "serial" | "network" | "system";
  kioskFlagSupported: boolean;
}

export function detectBrowserHardwareCapabilities(): BrowserHardwareReport {
  if (typeof navigator === "undefined") {
    return {
      browserName: "Desconocido",
      isChromeOrEdge: false,
      isSafari: false,
      supportsWebSerial: false,
      recommendedMethod: "system",
      kioskFlagSupported: false,
    };
  }

  const ua = navigator.userAgent;
  const isChrome = /Chrome|Chromium|CriOS/.test(ua) && !/Edg|OPR/.test(ua);
  const isEdge = /Edg/.test(ua);
  const isSafari = isSafariBrowser();
  const supportsWebSerial = isWebSerialSupported();

  let browserName = "Navegador web";
  if (isEdge) browserName = "Microsoft Edge";
  else if (isChrome) browserName = "Google Chrome";
  else if (isSafari) browserName = "Apple Safari";
  else if (/Firefox/.test(ua)) browserName = "Mozilla Firefox";

  const isChromeOrEdge = isChrome || isEdge;
  const recommendedMethod: "serial" | "network" | "system" = supportsWebSerial
    ? "serial"
    : isSafari
      ? "network"
      : "system";

  return {
    browserName,
    isChromeOrEdge,
    isSafari,
    supportsWebSerial,
    recommendedMethod,
    kioskFlagSupported: isChromeOrEdge,
  };
}

export function setupSerialHotplugListener(callbacks: {
  onConnect?: () => void;
  onDisconnect?: () => void;
}): () => void {
  if (typeof navigator === "undefined" || !("serial" in navigator)) {
    return () => undefined;
  }
  const serialObj = (navigator as unknown as { serial: EventTarget }).serial;
  if (!serialObj || typeof serialObj.addEventListener !== "function") {
    return () => undefined;
  }

  const handleConnect = () => {
    callbacks.onConnect?.();
  };
  const handleDisconnect = () => {
    callbacks.onDisconnect?.();
  };

  try {
    serialObj.addEventListener("connect", handleConnect);
    serialObj.addEventListener("disconnect", handleDisconnect);
    return () => {
      try {
        serialObj.removeEventListener("connect", handleConnect);
        serialObj.removeEventListener("disconnect", handleDisconnect);
      } catch {
        // Ignore removal error
      }
    };
  } catch {
    return () => undefined;
  }
}

export async function requestAndOpenSerialDevice(
  baudRate = 9600
): Promise<SerialPortLike> {
  if (!isWebSerialSupported()) {
    throw new Error(
      "Tu navegador no soporta Web Serial. Usá Chrome o Edge de escritorio para conexión USB/Serie directa."
    );
  }
  const serialApi = (
    navigator as unknown as {
      serial: { requestPort: () => Promise<SerialPortLike> };
    }
  ).serial;
  const port = await serialApi.requestPort();
  if (!port.writable && !port.readable) {
    await port.open({ baudRate });
  }
  return port;
}

export async function findAndOpenAuthorizedSerialPrinter(
  baudRate = 9600,
  preferredVendorId?: number,
  preferredProductId?: number
): Promise<SerialPortLike | null> {
  if (!isWebSerialSupported()) return null;
  const serialApi = (
    navigator as unknown as {
      serial: { getPorts?: () => Promise<SerialPortLike[]> };
    }
  ).serial;
  if (typeof serialApi.getPorts !== "function") return null;

  try {
    const ports = await serialApi.getPorts();
    if (!ports || ports.length === 0) return null;

    let target: SerialPortLike | undefined;
    if (preferredVendorId !== undefined) {
      target = ports.find((p) => {
        const info = p.getInfo?.();
        if (!info) return false;
        if (preferredProductId !== undefined) {
          return (
            info.usbVendorId === preferredVendorId &&
            info.usbProductId === preferredProductId
          );
        }
        return info.usbVendorId === preferredVendorId;
      });
    }
    if (!target && ports.length === 1) {
      target = ports[0];
    }
    if (!target) return null;

    if (!target.writable) {
      await target.open({ baudRate });
    }
    return target;
  } catch {
    return null;
  }
}
