import { classifyEanOrSku, normalizeVolumenCanonico, sanitizeDisplayText } from "../catalogIdentity";
import {
  cleanAndDedupeExtractedItems,
  classifyCategoryAndVarietal,
  computeImportQualityScore,
  deduceBrandFromDescription,
  isNonProductDescription,
  isSectionHeadingText,
  parseArgentineNumber,
  type RawCandidateForCleaning,
} from "./cleaningAndClassifier";
import type { ExtractedListItem } from "../../types/wine";

/**
 * Removes repeated page headers/footers that show up across >= 2 pages of a PDF list.
 */
export function stripRepeatedPdfHeaders(pageTexts: string[]): string[] {
  if (pageTexts.length <= 1) return pageTexts;

  const lineFreq = new Map<string, number>();
  for (const page of pageTexts) {
    const seenOnPage = new Set<string>();
    for (const rawLine of page.split(/\r?\n/)) {
      const clean = rawLine.replace(/\s+/g, " ").trim().toLowerCase();
      if (!clean || clean.length < 4) continue;
      if (seenOnPage.has(clean)) continue;
      seenOnPage.add(clean);
      lineFreq.set(clean, (lineFreq.get(clean) ?? 0) + 1);
    }
  }

  const minThreshold = Math.max(2, Math.ceil(pageTexts.length * 0.5));
  return pageTexts.map((page) =>
    page
      .split(/\r?\n/)
      .filter((rawLine) => {
        const clean = rawLine.replace(/\s+/g, " ").trim().toLowerCase();
        if (!clean) return false;
        const count = lineFreq.get(clean) ?? 0;
        // Strip repeated table headers/footers unless the line actually ends in a price
        if (count >= minThreshold && !/\$\s*-?\d/.test(clean)) {
          return false;
        }
        return true;
      })
      .join("\n")
  );
}

/**
 * Tolerant Argentine PDF price-list parser:
 * - Preserves leading zeros on codes ("007412", "0779123456789")
 * - Tolerates codes with spaces or suffixes ("COPA CRISTAL", "951b", "3124-C")
 * - Parses Argentine numeric format (1.234,56) and negative prices (-1.500,00 -> cleanly discarded)
 * - Ignores distributor/section headings when deducing `marca`
 */
export function parsePdfPriceListLines(ocrOrPdfText: string): {
  items: ExtractedListItem[];
  discarded: Array<{ nombre: string; reason: string }>;
  duplicateInBatchCount: number;
  qualityScore: number;
  mappingFailed: boolean;
} {
  const lines = String(ocrOrPdfText || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/\t+/g, "  ").trim())
    .filter((l) => l.length >= 4);

  const candidates: RawCandidateForCleaning[] = [];
  // Matches negative or positive ARS / plain numbers: "-$ 1.234,56", "$ 12.500", "1.234,56", "-150", "12500.50"
  const priceTokenRe =
    /(?:-\s*)?\$\s*\d[\d.,]*|-\s*\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?(?!\d)|\b\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?(?!\d)|\b\d{2,7},\d{1,2}\b|\b\d{3,7}\.\d{2}\b|\s\d{3,7}(?=$|\s+[-\d$])/g;

  for (const rawLine of lines) {
    if (
      /^(p[aá]gina\s+\d|page\s+\d|lista de precios|fecha:|cuit|tel:|whatsapp|condiciones|observaciones|rubro\s+c[oó]digo|c[oó]digo\s+descripci[oó]n|producto\s+precio)/i.test(
        rawLine
      )
    ) {
      continue;
    }
    if (isSectionHeadingText(rawLine)) {
      continue;
    }

    const priceMatches: Array<{ index: number; value: number; raw: string }> = [];
    let m: RegExpExecArray | null;
    priceTokenRe.lastIndex = 0;
    while ((m = priceTokenRe.exec(rawLine)) !== null) {
      const token = m[0].trim();
      const val = parseArgentineNumber(token);
      if (val === null) continue;
      const afterSlice = rawLine.slice(m.index + m[0].length, m.index + m[0].length + 7);
      if (/^\s*(?:ml|cc|g|gr|kg|l|lt|lts|oz|%)\b/i.test(afterSlice)) continue;
      // Exclude vintage years near start of line
      if (
        val >= 1900 &&
        val <= 2039 &&
        m.index < Math.floor(rawLine.length * 0.55) &&
        !/\$/.test(token)
      ) {
        continue;
      }
      if (Math.abs(val) > 50_000_000) continue;
      priceMatches.push({
        index: m.index + (m[0].length - m[0].trimStart().length),
        value: val,
        raw: token,
      });
    }

    if (priceMatches.length === 0) {
      continue;
    }

    const firstPriceIdx = priceMatches[0].index;
    let descPart = rawLine.slice(0, firstPriceIdx).trim();
    if (!descPart) continue;

    // Extract leading code:
    // Case A: standard alphanumeric/leading-zero code ("007412", "951b", "3124-C", "0779123456789")
    // Case B: code with space before double-space/separator ("COPA CRISTAL  Copa Cristal...")
    let rawCode = "";
    const twoColCodeMatch = descPart.match(/^([A-Z0-9][A-Z0-9._\-\s]{1,22}?)\s{2,}(.+)$/i);
    if (twoColCodeMatch) {
      rawCode = twoColCodeMatch[1].trim();
      descPart = twoColCodeMatch[2].trim();
    } else {
      const spaceCodePrefixed = descPart.match(/^((?:[A-Z]{2,8}\s+[A-Z0-9]{2,12})|(?:\d+[A-Za-z-]*)|(?:[A-Za-z]+\d+[A-Za-z0-9-]*))\s*[-–|]\s*(.+)$/);
      if (spaceCodePrefixed) {
        rawCode = spaceCodePrefixed[1].trim();
        descPart = spaceCodePrefixed[2].trim();
      } else {
        const leadingTokenMatch = descPart.match(/^([a-zA-Z0-9._\-]{2,18})\s+(.+)$/);
        if (leadingTokenMatch && /\d/.test(leadingTokenMatch[1])) {
          rawCode = leadingTokenMatch[1].trim();
          descPart = leadingTokenMatch[2].trim();
        }
      }
    }

    const cleanNombre = sanitizeDisplayText(descPart.replace(/\s*[-–|]+\s*$/, ""), 190);
    if (!cleanNombre) continue;

    const lastPrice = priceMatches[priceMatches.length - 1].value;
    const firstPrice = priceMatches[0].value;
    const hasZeroOrNeg = priceMatches.some((p) => p.value <= 0);

    const codeCheck = classifyEanOrSku(rawCode);
    const codigoBarra = codeCheck.kind === "ean" ? codeCheck.ean : "";
    const codigoProveedor =
      codeCheck.kind === "sku" ? codeCheck.sku : rawCode.slice(0, 64);

    let unidadesPorCaja: number | undefined;
    let explicitVolumen = "";
    const packMatch = cleanNombre.match(/\b(\d{1,2})\s*[xX×]\s*(\d{2,4})\s*(?:ml|cc|g|gr)?\b/i);
    if (packMatch) {
      const u = Number(packMatch[1]);
      const v = Number(packMatch[2]);
      if (u >= 2 && u <= 100) unidadesPorCaja = u;
      if (v >= 50 && v <= 5000) explicitVolumen = `${v} ml`;
    } else {
      const volMatch = cleanNombre.match(/\b(\d{2,4}(?:[.,]\d{1,2})?)\s*(ml|cc|g|gr|kg|l|lt|lts)\b/i);
      if (volMatch) {
        explicitVolumen = normalizeVolumenCanonico(`${volMatch[1]}${volMatch[2]}`);
      }
    }

    const bodega = deduceBrandFromDescription(cleanNombre);
    const { categoria, varietal } = classifyCategoryAndVarietal(cleanNombre, bodega);
    const volumen = normalizeVolumenCanonico(explicitVolumen, "750 ml");

    candidates.push({
      rawInvalidPrice: hasZeroOrNeg || lastPrice <= 0,
      extracted: {
        nombre: cleanNombre,
        bodega,
        varietal,
        tipo: categoria,
        cosecha: "",
        region: "",
        volumen,
        ...(codigoBarra ? { codigoBarra } : {}),
        ...(codigoProveedor ? { codigoProveedor } : {}),
        ...(unidadesPorCaja ? { unidadesPorCaja } : {}),
        costo:
          priceMatches.length >= 2 && firstPrice > 0 && firstPrice < lastPrice
            ? Math.round(firstPrice * 100) / 100
            : null,
        costoCaja: null,
        precio: lastPrice > 0 ? Math.round(lastPrice) : 0,
        precioSugeridoBodega: null,
        cantidad: 1,
        notas: "",
      },
    });
  }

  // Filter obvious pure non-product lines early before scoring if zero price match wasn't enough
  const cleaned = cleanAndDedupeExtractedItems(
    candidates.filter((c) => c.extracted.nombre && !isNonProductDescription(c.extracted.nombre) || c.rawInvalidPrice)
  );
  const validItems = cleaned.kept.filter((x) => !x.discarded).map((x) => x.extracted);
  const quality = computeImportQualityScore(cleaned.kept);

  return {
    items: validItems,
    discarded: cleaned.discarded,
    duplicateInBatchCount: cleaned.duplicateInBatchCount,
    qualityScore: quality.qualityScore,
    mappingFailed: quality.mappingFailed,
  };
}

/**
 * Runs local browser OCR via Tesseract.js (`spa` language) with ZERO API calls or tokens.
 */
export async function runLocalBrowserOcr(
  imageInput: string | HTMLCanvasElement | File,
  onProgress?: (pct: number) => void
): Promise<string> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("spa", 1, {
    logger: (m) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") {
        onProgress?.(Math.round(m.progress * 100));
      }
    },
  });
  try {
    const res = await worker.recognize(imageInput);
    return (res?.data?.text || "").trim();
  } finally {
    await worker.terminate().catch(() => undefined);
  }
}
