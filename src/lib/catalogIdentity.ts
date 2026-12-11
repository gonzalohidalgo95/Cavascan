import type { GlobalDescriptiveFields } from "../types/globalCatalog";
import { inferBeverageCategory, type WineCategory } from "../types/wine";

/**
 * Normalizes product name/brand text:
 * - uppercase
 * - strips diacritics/accents
 * - normalizes volume notations inside text (e.g. "750CC" -> "750 ML")
 * - removes redundant punctuation and collapses spaces
 */
export function normalizeNombreNorm(raw: string | undefined | null): string {
  let s = String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();

  // Unify embedded volume formats (750CC -> 750 ML, 0.75L -> 750 ML, 1.5L -> 1500 ML)
  s = s
    .replace(/\b0[.,]75\s*(L|LT|LTS|LITRO|LITROS)\b/g, "750 ML")
    .replace(/\b1[.,]5\s*(L|LT|LTS|LITRO|LITROS)\b/g, "1500 ML")
    .replace(/\b(\d+(?:[.,]\d+)?)\s*(CC|C\.C\.?)\b/g, "$1 ML")
    .replace(/\b(\d+(?:[.,]\d+)?)\s*(ML|M\.L\.?)\b/g, "$1 ML")
    .replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return s.slice(0, 220);
}

/**
 * Unifies volume representations into canonical readable form:
 * "750CC" / "750 cc" / "0.75L" / "750" -> "750 ml"
 */
export function normalizeVolumenCanonico(
  raw: string | undefined | null,
  fallback = "750 ml"
): string {
  let clean = String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

  if (!clean) return fallback;

  // Strip multipack prefixes like "6 x 750 cc" -> "750 cc"
  clean = clean.replace(/^\d+\s*[x*]\s*/i, "");
  const compact = clean.replace(/\s+/g, "");

  if (!compact) return fallback;
  if (compact === "0.75l" || compact === "0,75l" || compact === "750cc" || compact === "750ml" || compact === "750") {
    return "750 ml";
  }
  if (compact === "1.5l" || compact === "1,5l" || compact === "1500cc" || compact === "1500ml" || compact === "1500") {
    return "1500 ml";
  }
  if (compact === "1l" || compact === "1lt" || compact === "1000cc" || compact === "1000ml" || compact === "1000") {
    return "1000 ml";
  }
  if (compact === "375cc" || compact === "375ml" || compact === "375") return "375 ml";
  if (compact === "500cc" || compact === "500ml" || compact === "500") return "500 ml";
  if (compact === "700cc" || compact === "700ml" || compact === "700") return "700 ml";
  if (compact === "473cc" || compact === "473ml" || compact === "473") return "473 ml";
  if (compact === "355cc" || compact === "355ml" || compact === "355") return "355 ml";
  if (compact === "710cc" || compact === "710ml" || compact === "710") return "710 ml";
  if (compact === "330cc" || compact === "330ml" || compact === "330") return "330 ml";

  const ccMatch = compact.match(/^(\d+(?:[.,]\d+)?)(?:cc|ml)$/);
  if (ccMatch) {
    return `${ccMatch[1].replace(",", ".")} ml`;
  }
  const lMatch = compact.match(/^(\d+(?:[.,]\d+)?)(?:l|lt|lts|litro|litros)$/);
  if (lMatch) {
    const liters = Number(lMatch[1].replace(",", "."));
    if (Number.isFinite(liters) && liters > 0 && liters <= 20) {
      return `${Math.round(liters * 1000)} ml`;
    }
  }
  const kgMatch = compact.match(/^(\d+(?:[.,]\d+)?)(kg|g|gr)$/);
  if (kgMatch) {
    return `${kgMatch[1].replace(",", ".")} ${kgMatch[2] === "gr" ? "g" : kgMatch[2]}`;
  }

  return clean.replace(/\s+/g, " ").slice(0, 40) || fallback;
}

/**
 * Validates GS1 / EAN-8 or EAN-13 check digit.
 * Always operates on string digits so leading zeros are preserved.
 */
export function computeEanCheckDigit(payloadDigits: string): number {
  let sum = 0;
  // Walk right-to-left over payload digits; rightmost payload digit has weight 3, alternating 3, 1, 3, 1...
  for (let i = payloadDigits.length - 1, posFromRight = 1; i >= 0; i--, posFromRight++) {
    const digit = payloadDigits.charCodeAt(i) - 48;
    sum += posFromRight % 2 === 1 ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidEan8Or13(rawCode: string | undefined | null): boolean {
  const digits = String(rawCode || "").trim();
  if (!/^\d{8}$|^\d{13}$/.test(digits)) return false;
  if (/^0+$/.test(digits)) return false;
  const payload = digits.slice(0, -1);
  const expected = computeEanCheckDigit(payload);
  const actual = Number(digits[digits.length - 1]);
  return expected === actual;
}

export type CodeClassificationResult =
  | {
      kind: "empty";
      ean: "";
      sku: "";
      warning: null;
    }
  | {
      kind: "ean";
      ean: string; // Preserves leading zeros
      sku: "";
      warning: null;
    }
  | {
      kind: "sku";
      ean: "";
      sku: string; // Preserves leading zeros and exact format
      warning: string | null;
    };

/**
 * Single field "EAN o SKU" classifier:
 * - Only 8 or 13 digits with valid GS1 check digit -> EAN (global key)
 * - Numeric codes with invalid lengths (e.g. 16 or 17 digits) or bad check digit -> rejected as EAN, kept as private SKU
 * - Alphanumeric codes -> private SKU
 * - Always preserves leading zeros as string.
 */
export function classifyEanOrSku(rawInput: string | undefined | null): CodeClassificationResult {
  const trimmed = String(rawInput || "")
    .replace(/[\r\n\t]+/g, "")
    .trim()
    .slice(0, 64);

  if (!trimmed) {
    return { kind: "empty", ean: "", sku: "", warning: null };
  }

  const compactDigits = trimmed.replace(/[\s-]+/g, "");
  if (/^\d+$/.test(compactDigits)) {
    if (compactDigits.length === 8 || compactDigits.length === 13) {
      if (isValidEan8Or13(compactDigits)) {
        return { kind: "ean", ean: compactDigits, sku: "", warning: null };
      }
      return {
        kind: "sku",
        ean: "",
        sku: trimmed,
        warning: `El código de ${compactDigits.length} dígitos no tiene dígito verificador EAN válido; se guardará como SKU privado.`,
      };
    }

    return {
      kind: "sku",
      ean: "",
      sku: trimmed,
      warning: `Longitud ${compactDigits.length} dígitos inválida para EAN-8/EAN-13; rechazado como EAN y guardado como SKU privado.`,
    };
  }

  return { kind: "sku", ean: "", sku: trimmed, warning: null };
}

/**
 * Deterministic 64-bit hex hash (FNV-1a dual-lane) for synchronous browser & Node determinism.
 */
export function stableHashHex(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= code + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

export function buildFallbackGlobalKey(input: {
  marca?: string;
  nombre?: string;
  nombreNorm?: string;
  volumen?: string;
}): string {
  const marcaNorm = normalizeNombreNorm(input.marca || "");
  const nombreNorm = input.nombreNorm
    ? normalizeNombreNorm(input.nombreNorm)
    : normalizeNombreNorm(input.nombre || "");
  const volumenNorm = normalizeNombreNorm(normalizeVolumenCanonico(input.volumen));
  return `${marcaNorm}|${nombreNorm}|${volumenNorm}`;
}

export function buildGlobalArticleId(input: {
  eanUnidad?: string;
  codigoBarra?: string;
  marca?: string;
  bodega?: string;
  nombre?: string;
  nombreNorm?: string;
  volumen?: string;
}): string {
  const candidateCode = classifyEanOrSku(input.eanUnidad ?? input.codigoBarra ?? "");
  if (candidateCode.kind === "ean") {
    return candidateCode.ean;
  }
  const fallbackKey = buildFallbackGlobalKey({
    marca: input.marca ?? input.bodega ?? "",
    nombre: input.nombre ?? "",
    nombreNorm: input.nombreNorm,
    volumen: input.volumen ?? "750 ml",
  });
  return `k_${stableHashHex(fallbackKey)}`;
}

export function computeDescriptiveHuella(
  fields: Pick<
    GlobalDescriptiveFields,
    | "nombreNorm"
    | "marca"
    | "categoria"
    | "varietal"
    | "volumen"
    | "region"
    | "eanUnidad"
    | "eanCaja"
    | "unidadesPorCaja"
    | "imagenPath"
  >
): string {
  const canonical = [
    normalizeNombreNorm(fields.nombreNorm),
    normalizeNombreNorm(fields.marca),
    normalizeNombreNorm(fields.categoria),
    normalizeNombreNorm(fields.varietal),
    normalizeNombreNorm(normalizeVolumenCanonico(fields.volumen)),
    normalizeNombreNorm(fields.region),
    String(fields.eanUnidad || "").trim(),
    String(fields.eanCaja || "").trim(),
    String(Math.max(1, Math.round(Number(fields.unidadesPorCaja) || 1))),
    String(fields.imagenPath || "").trim(),
  ].join("|");
  return stableHashHex(canonical);
}

export function sanitizeDisplayText(raw: unknown, maxLen = 200): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

/**
 * Strips any private fields (prices, cost, margin, stock, cosecha, sku, supplier)
 * and builds strict descriptive payload for catalogo_global / propuestas.
 */
export function buildStrictDescriptiveFields(input: {
  nombre?: string;
  marca?: string;
  bodega?: string;
  categoria?: WineCategory;
  tipo?: WineCategory;
  varietal?: string;
  volumen?: string;
  region?: string;
  eanUnidad?: string;
  codigoBarra?: string;
  eanCaja?: string;
  codigoBarraCaja?: string;
  unidadesPorCaja?: number;
  imagenPath?: string;
}): GlobalDescriptiveFields {
  const nombre = sanitizeDisplayText(input.nombre, 200) || "Producto";
  const marca = sanitizeDisplayText(input.marca ?? input.bodega ?? "", 150);
  const varietal = sanitizeDisplayText(input.varietal ?? "", 120);
  const region = sanitizeDisplayText(input.region ?? "", 150);
  const volumen = normalizeVolumenCanonico(input.volumen, "750 ml");
  const categoria = inferBeverageCategory(
    sanitizeDisplayText(input.categoria ?? input.tipo ?? "", 40),
    `${nombre} ${varietal} ${marca}`
  );
  const codeCheck = classifyEanOrSku(input.eanUnidad ?? input.codigoBarra ?? "");
  const eanUnidad = codeCheck.kind === "ean" ? codeCheck.ean : "";
  const rawBox = String(input.eanCaja ?? input.codigoBarraCaja ?? "").replace(/\s+/g, "").slice(0, 64);
  const eanCaja = /^\d{8}$|^\d{13}$|^\d{14}$/.test(rawBox) ? rawBox : "";
  const unidadesPorCaja = Math.min(
    10_000,
    Math.max(1, Math.round(Number(input.unidadesPorCaja) || 6))
  );
  const imagenPath = sanitizeDisplayText(input.imagenPath ?? "", 500);

  return {
    nombre,
    nombreNorm: normalizeNombreNorm(nombre),
    marca,
    categoria,
    varietal,
    volumen,
    region,
    eanUnidad,
    eanCaja,
    unidadesPorCaja,
    imagenPath,
  };
}
