import {
  getCategoryFieldProfile,
  inferBeverageCategory,
  type ExtractedListItem,
  type ImportRowDiffStatus,
  type WineItem,
} from "../../types/wine";
import {
  buildStrictDescriptiveFields,
  classifyEanOrSku,
  computeDescriptiveHuella,
  normalizeNombreNorm,
  normalizeVolumenCanonico,
  sanitizeDisplayText,
  stableHashHex,
} from "../catalogIdentity";
import { normalizeBarcode } from "../barcodeUtils";

const NON_PRODUCT_KEYWORDS_RE =
  /\b(luz|sena|senas|recargo|ajuste\s+redondeo|redondeo|voucher|vouchers|evento|eventos|almuerzo|almuerzos|cena|cenas|menu|menus|envase|envases|limpieza|transporte|flete|varios|otros\s+productos|subtotal|total\s+general|total\s+hoja|bonificacion|saldo\s+anterior|propina|catering|cubierto|servicio\s+de\s+mesa)\b/i;

const SECTION_HEADING_RE =
  /^(vinos?|vinos?\s+tintos?|vinos?\s+blancos?|vinos?\s+rosados?|espumantes?|champagnes?|champanas?|cervezas?|destilados?|aperitivos?|vermuts?|gaseosas?|aguas?|almacen|fiambreria|tabaqueria|snacks?|bodegas?|varios|otros|otros\s+productos|combos?|promociones?|ofertas?|lista\s+de\s+precios|catalogo|general|sin\s+alcohol|importados?|nacionales?)$/i;

const VARIETAL_RULES: Array<[RegExp, string]> = [
  [/\bcabernet\s+sauvignon\b/i, "Cabernet Sauvignon"],
  [/\bcabernet\s+franc\b/i, "Cabernet Franc"],
  [/\bpinot\s+noir\b/i, "Pinot Noir"],
  [/\bpinot\s+grigio\b/i, "Pinot Grigio"],
  [/\bsauvignon\s+blanc\b/i, "Sauvignon Blanc"],
  [/\bchenin\s+blanc\b/i, "Chenin Blanc"],
  [/\bpetit\s+verdot\b/i, "Petit Verdot"],
  [/\bextra\s+brut\b/i, "Extra Brut"],
  [/\bbrut\s+nature\b/i, "Brut Nature"],
  [/\bdemi\s+sec\b/i, "Demi Sec"],
  [/\bblank?\s+de\s+blancs?\b/i, "Blanc de Blancs"],
  [/\bmalbec\b/i, "Malbec"],
  [/\bchardonnay\b/i, "Chardonnay"],
  [/\btorrontes\b/i, "Torrontés"],
  [/\bmerlot\b/i, "Merlot"],
  [/\bsyrah\b|\bshiraz\b/i, "Syrah"],
  [/\bbonarda\b/i, "Bonarda"],
  [/\btempranillo\b/i, "Tempranillo"],
  [/\btannat\b/i, "Tannat"],
  [/\bsangiovese\b/i, "Sangiovese"],
  [/\bviognier\b/i, "Viognier"],
  [/\bsemillon\b/i, "Semillón"],
  [/\briesling\b/i, "Riesling"],
  [/\bprosecco\b/i, "Prosecco"],
  [/\bbrut\b/i, "Brut"],
  [/\bblend\b|\bcorte\b/i, "Blend"],
  [/\bcosecha\s+tardia\b|\btardio\b/i, "Cosecha Tardía"],
  [/\bmoscato\b|\bmoscatel\b/i, "Moscato"],
  [/\blondon\s+dry\b/i, "London Dry"],
  [/\bsingle\s+malt\b/i, "Single Malt"],
  [/\bamber\s+ale\b|\bamber\b/i, "Amber Ale"],
  [/\bred\s+ale\b|\bscottish\b/i, "Red Ale"],
  [/\bipa\b/i, "IPA"],
  [/\bapa\b/i, "APA"],
  [/\blager\b/i, "Lager"],
  [/\bstout\b/i, "Stout"],
  [/\bporter\b/i, "Porter"],
  [/\bpilsner\b/i, "Pilsner"],
  [/\bhoney\b/i, "Honey"],
  [/\bweisse\b|\bweiss\b/i, "Weisse"],
];

const KNOWN_BRANDS: Array<[RegExp, string]> = [
  [/\bcatena\s+zapata\b|\bdv\s+catena\b|\bangelica\s+zapata\b/i, "Catena Zapata"],
  [/\balamos\b/i, "Catena Zapata"],
  [/\blui?gi\s+bosca\b/i, "Luigi Bosca"],
  [/\brutini\b|\btrumpeter\b|\bencuentro\b/i, "Rutini Wines"],
  [/\bsalentein\b|\bkillka\b|\bportillo\b/i, "Bodegas Salentein"],
  [/\bzuccardi\b|\bsanta\s+julia\b|\balambrado\b|\bfuzion\b/i, "Familia Zuccardi"],
  [/\btrapiche\b|\bfond\s+de\s+cave\b|\bmedalla\b/i, "Trapiche"],
  [/\bnorton\b|\bperdriel\b|\bcosecha\s+especial\b/i, "Bodega Norton"],
  [/\bnavarro\s+correas\b|\bcoleccion\s+privada\b/i, "Navarro Correas"],
  [/\bnieto\s+senetiner\b|\bdon\s+nicanor\b|\bemilia\b/i, "Nieto Senetiner"],
  [/\bbianchi\b|\bfamiglia\b|\bdon\s+valentin\b/i, "Bodegas Bianchi"],
  [/\bchandon\b|\bbaron\s+b\b/i, "Chandon"],
  [/\bfinca\s+las\s+moras\b|\bblack\s+label\b|\bdada\b/i, "Finca Las Moras"],
  [/\bel\s+esteco\b|\bdon\s+david\b/i, "Bodega El Esteco"],
  [/\bcolome\b/i, "Bodega Colomé"],
  [/\bamalaya\b/i, "Bodega Amalaya"],
  [/\bkaiken\b/i, "Kaiken"],
  [/\bandeluna\b/i, "Andeluna"],
  [/\bsusana\s+balbo\b|\bcrios\b/i, "Susana Balbo Wines"],
  [/\bachaval\s+ferrer\b/i, "Achaval Ferrer"],
  [/\bpiatt?elli\b/i, "Piattelli"],
  [/\bdomaine\s+bousquet\b/i, "Domaine Bousquet"],
  [/\bruca\s+malen\b/i, "Ruca Malen"],
  [/\bescorihuela\s+gascon\b/i, "Escorihuela Gascón"],
  [/\bmosquita\s+muerta\b|\bcordero\s+con\s+piel\b|\bperro\s+callejero\b|\bsapo\s+de\s+otro\b/i, "Mosquita Muerta Wines"],
  [/\blas\s+perdices\b/i, "Viña Las Perdices"],
  [/\bfamilia\s+schroeder\b|\bsaurus\b/i, "Familia Schroeder"],
  [/\bhumberto\s+canale\b/i, "Humberto Canale"],
  [/\bdel\s+fin\s+del\s+mundo\b/i, "Bodega Del Fin del Mundo"],
  [/\blos\s+haroldos\b|\bchacabuco\b/i, "Bodega Los Haroldos"],
  [/\bnicasia\b/i, "Nicasia Vineyards"],
  [/\bweinert\b|\bcarrascal\b/i, "Bodega Weinert"],
  [/\bchanarmuyo\b/i, "Chañarmuyo"],
  [/\bgimenez\s+riili\b/i, "Gimenez Riili"],
  [/\bfederico\s+de\s+alvear\b/i, "Federico de Alvear"],
  [/\bmumm\b/i, "Mumm"],
  [/\bbranca\b|\bfernet\s+branca\b/i, "Fratelli Branca"],
  [/\bcampari\b/i, "Campari"],
  [/\baperol\b/i, "Aperol"],
  [/\bcarpano\b/i, "Carpano"],
  [/\bcinzano\b/i, "Cinzano"],
  [/\bgancia\b/i, "Gancia"],
  [/\bcynar\b/i, "Cynar"],
  [/\bbeefeater\b/i, "Beefeater"],
  [/\bbombay\b/i, "Bombay Sapphire"],
  [/\btanqueray\b/i, "Tanqueray"],
  [/\bhendrick\b/i, "Hendrick's"],
  [/\bgordon'?s\b/i, "Gordon's"],
  [/\bherederos\b/i, "Herederos"],
  [/\bpatagonia\b/i, "Cerveza Patagonia"],
  [/\bandes\s+origen\b/i, "Andes Origen"],
  [/\bquilmes\b/i, "Quilmes"],
  [/\bstella\s+artois\b/i, "Stella Artois"],
  [/\bbrahma\b/i, "Brahma"],
  [/\bcorona\b/i, "Corona"],
  [/\bheineken\b/i, "Heineken"],
  [/\bimperial\b/i, "Imperial"],
  [/\bschneider\b/i, "Schneider"],
  [/\bcoca[\s-]*cola\b|\bsprite\b|\bfanta\b|\bschweppes\b/i, "Coca-Cola"],
  [/\bpepsi\b|\b7up\b|\bseven\s*up\b|\bpaso\s+de\s+los\s+toros\b/i, "PepsiCo"],
  [/\bvillavicencio\b|\bvilla\s+del\s+sur\b/i, "Danone Aguas"],
  [/\bjohnnie\s+walker\b/i, "Johnnie Walker"],
  [/\bchivas\s+regal\b/i, "Chivas Regal"],
  [/\bjack\s+daniel'?s\b/i, "Jack Daniel's"],
  [/\bjameson\b/i, "Jameson"],
  [/\babsolut\b/i, "Absolut"],
  [/\bsmirnoff\b/i, "Smirnoff"],
  [/\bskyy\b/i, "SKYY"],
  [/\bhavana\s+club\b/i, "Havana Club"],
  [/\bbacardi\b/i, "Bacardí"],
  [/\bjagermeister\b/i, "Jägermeister"],
  [/\bbaileys\b/i, "Baileys"],
  [/\bamarula\b/i, "Amarula"],
  [/\bpaladini\b/i, "Paladini"],
  [/\bcagnoli\b/i, "Cagnoli"],
  [/\bocb\b/i, "OCB"],
  [/\braw\b/i, "RAW"],
  [/\bcerrito\b/i, "Cerrito"],
  [/\bpueblo\b/i, "Pueblo"],
];

function foldText(raw: string): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses Argentine and international numeric strings cleanly, preserving sign and zero:
 * - "1.234,56" -> 1234.56
 * - "$ 12.500" -> 12500
 * - "-1.234,56" -> -1234.56
 * - "(150,50)" -> -150.5
 * - "0" -> 0
 */
export function parseArgentineNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? Math.round(raw * 100) / 100 : null;
  }

  let s = String(raw ?? "")
    .replace(/ars|\$/gi, "")
    .replace(/\u00a0/g, " ")
    .trim();

  if (!s) return null;

  let isNegative = false;
  if (/^\(.*\)$/.test(s)) {
    isNegative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/\s+/g, "");
  if (s.startsWith("-")) {
    isNegative = true;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }

  if (!s || !/^\d[\d.,]*$/.test(s)) return null;

  let normalized = s;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,4})?$/.test(s)) {
    // 1.234 or 1.234,56 (Argentine thousands dot + optional comma decimal)
    normalized = s.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(,\d{3})+(\.\d{1,4})?$/.test(s)) {
    // 1,234.56 (US thousands comma + optional dot decimal)
    normalized = s.replace(/,/g, "");
  } else if (s.includes(",") && !s.includes(".")) {
    // 1234,56 -> 1234.56
    normalized = s.replace(",", ".");
  } else if (s.includes(".") && s.includes(",")) {
    // Ambiguous mixed punctuation: pick whichever appears last as decimal separator
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      normalized = s.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = s.replace(/,/g, "");
    }
  } else if (/^\d{1,3}\.\d{3}$/.test(s)) {
    // Typical Argentine thousands without decimals: "4.800" -> 4800
    normalized = s.replace(".", "");
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;
  const signed = isNegative ? -Math.abs(parsed) : parsed;
  return Math.round(signed * 100) / 100;
}

export function isSectionHeadingText(raw: string): boolean {
  const folded = foldText(raw)
    .replace(/[:\-–|•]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!folded) return false;
  return SECTION_HEADING_RE.test(folded);
}

export function isNonProductDescription(raw: string): boolean {
  const folded = foldText(raw);
  if (!folded || folded.length < 2) return true;
  if (/^[\d.,/\-+$%\s]+$/.test(folded)) return true;
  if (
    /^(total|subtotal|iva|descuento|ejemplo|cantidad|producto|productos|articulo|articulos|descripcion|precio|precios|codigo|codigos)$/i.test(
      folded
    )
  ) {
    return true;
  }
  return NON_PRODUCT_KEYWORDS_RE.test(folded);
}

export function classifyCategoryAndVarietal(
  nombre: string,
  hintText = "",
  rawTipo = "",
  rawVarietal = ""
): { categoria: string; varietal: string } {
  const foldedCombined = foldText(`${nombre} ${rawVarietal} ${hintText}`);
  let varietal = sanitizeDisplayText(rawVarietal, 120);
  if (!varietal) {
    for (const [re, label] of VARIETAL_RULES) {
      if (re.test(foldedCombined)) {
        varietal = label;
        break;
      }
    }
  }

  const categoria = inferBeverageCategory(rawTipo, `${nombre} ${varietal} ${hintText}`);
  return { categoria, varietal };
}

/**
 * Deduces real brand/winery from description while explicitly ignoring distributor/PDF group headings.
 */
export function deduceBrandFromDescription(
  nombre: string,
  explicitOrHeaderBrand = ""
): string {
  const cleanExplicit = sanitizeDisplayText(explicitOrHeaderBrand, 150);
  if (cleanExplicit && !isSectionHeadingText(cleanExplicit)) {
    return cleanExplicit;
  }

  const foldedName = foldText(nombre);
  for (const [re, brand] of KNOWN_BRANDS) {
    if (re.test(foldedName)) {
      return brand;
    }
  }

  // Try prefix before " - " if non-heading
  if (nombre.includes(" - ")) {
    const [prefix] = nombre.split(" - ");
    const cleanPrefix = sanitizeDisplayText(prefix, 80);
    if (cleanPrefix.length >= 2 && !isSectionHeadingText(cleanPrefix)) {
      return cleanPrefix;
    }
  }

  return "";
}

export interface RawCandidateForCleaning {
  extracted: ExtractedListItem;
  rawPricePresent?: boolean;
  rawInvalidPrice?: boolean;
  discardReason?: string;
}

export interface CleanedExtractedRow {
  extracted: ExtractedListItem;
  discarded: boolean;
  discardReason?: string;
}

export function cleanAndDedupeExtractedItems(
  candidates: RawCandidateForCleaning[]
): {
  kept: CleanedExtractedRow[];
  discarded: Array<{ nombre: string; reason: string }>;
  duplicateInBatchCount: number;
} {
  const kept: CleanedExtractedRow[] = [];
  const discarded: Array<{ nombre: string; reason: string }> = [];
  const seenKeys = new Set<string>();
  let duplicateInBatchCount = 0;

  for (const cand of candidates) {
    const rawExt = cand.extracted;
    const cleanName = sanitizeDisplayText(
      String(rawExt.nombre || "").replace(/\s+/g, " "),
      200
    );

    if (!cleanName || isNonProductDescription(cleanName)) {
      const reason = cand.discardReason || "Fila no comercial o concepto descartado";
      discarded.push({ nombre: cleanName || "(fila vacía)", reason });
      kept.push({
        extracted: { ...rawExt, nombre: cleanName || "(descartado)" },
        discarded: true,
        discardReason: reason,
      });
      continue;
    }

    const hasNegativeOrZeroPrice =
      Boolean(cand.rawInvalidPrice) ||
      (rawExt.precio !== null && rawExt.precio !== undefined && rawExt.precio <= 0) ||
      (rawExt.costo !== null && rawExt.costo !== undefined && rawExt.costo <= 0 && (rawExt.precio ?? 0) <= 0);

    if (hasNegativeOrZeroPrice) {
      const reason = "Precio 0 o negativo descartado";
      discarded.push({ nombre: cleanName, reason });
      kept.push({
        extracted: { ...rawExt, nombre: cleanName },
        discarded: true,
        discardReason: reason,
      });
      continue;
    }

    const brand = deduceBrandFromDescription(cleanName, rawExt.bodega);
    const { categoria, varietal } = classifyCategoryAndVarietal(
      cleanName,
      `${brand} ${rawExt.notas || ""}`,
      rawExt.tipo,
      rawExt.varietal
    );
    const defaultVol = getCategoryFieldProfile(categoria).defaultVolume || "750 ml";
    const volumen = normalizeVolumenCanonico(rawExt.volumen, defaultVol);

    // Single field "EAN o SKU": strictly classify 8/13-digit GS1 EAN vs private SKU
    const rawCodeCandidate = String(rawExt.codigoBarra || rawExt.codigoProveedor || "").trim();
    const codeCheck = classifyEanOrSku(rawCodeCandidate);
    const codigoBarra = codeCheck.kind === "ean" ? codeCheck.ean : "";
    const codigoProveedor =
      codeCheck.kind === "sku"
        ? codeCheck.sku
        : sanitizeDisplayText(rawExt.codigoProveedor || "", 64);

    const normalizedNombreNorm = normalizeNombreNorm(cleanName);
    const normKey = `norm:${normalizedNombreNorm}|${normalizeNombreNorm(volumen)}`;
    const eanKey = codigoBarra ? `ean:${codigoBarra}` : "";

    if ((eanKey && seenKeys.has(eanKey)) || seenKeys.has(normKey)) {
      duplicateInBatchCount += 1;
      discarded.push({
        nombre: cleanName,
        reason: "Duplicado por nombre normalizado en el mismo archivo",
      });
      continue;
    }
    if (eanKey) seenKeys.add(eanKey);
    seenKeys.add(normKey);

    const cleanedItem: ExtractedListItem = {
      ...rawExt,
      nombre: cleanName,
      bodega: brand,
      varietal,
      tipo: categoria,
      volumen,
      codigoBarra: codigoBarra || undefined,
      codigoProveedor: codigoProveedor || undefined,
      notas: sanitizeDisplayText(rawExt.notas || "", 300),
    };

    kept.push({
      extracted: cleanedItem,
      discarded: false,
    });
  }

  return { kept, discarded, duplicateInBatchCount };
}

export function computeImportQualityScore(
  rows: Array<{
    extracted: Pick<
      ExtractedListItem,
      "nombre" | "precio" | "costo" | "precioSugeridoBodega"
    >;
    discarded?: boolean;
  }>
): {
  qualityScore: number;
  validCount: number;
  totalEvaluated: number;
  mappingFailed: boolean;
} {
  if (rows.length === 0) {
    return {
      qualityScore: 0,
      validCount: 0,
      totalEvaluated: 0,
      mappingFailed: true,
    };
  }
  let validCount = 0;
  for (const r of rows) {
    if (r.discarded) continue;
    const hasName =
      typeof r.extracted.nombre === "string" &&
      r.extracted.nombre.trim().length >= 3 &&
      !isNonProductDescription(r.extracted.nombre);
    const hasValidPrice =
      (r.extracted.precio !== null &&
        r.extracted.precio !== undefined &&
        r.extracted.precio > 0) ||
      (r.extracted.costo !== null &&
        r.extracted.costo !== undefined &&
        r.extracted.costo > 0) ||
      (r.extracted.precioSugeridoBodega !== null &&
        r.extracted.precioSugeridoBodega !== undefined &&
        r.extracted.precioSugeridoBodega > 0);
    if (hasName && hasValidPrice) {
      validCount += 1;
    }
  }
  const qualityScore = Math.round((validCount / rows.length) * 100);
  return {
    qualityScore,
    validCount,
    totalEvaluated: rows.length,
    mappingFailed: qualityScore < 80,
  };
}

export function computeImportRowFingerprint(input: {
  nombre: string;
  bodega?: string;
  tipo?: string;
  varietal?: string;
  volumen?: string;
  cosecha?: string;
  region?: string;
  eanUnidad?: string;
  sku?: string;
  costo?: number | null;
  precio?: number | null;
  precioMayorista?: number | null;
  precioSugeridoBodega?: number | null;
  stock?: number | null;
}): string {
  const descriptive = buildStrictDescriptiveFields({
    nombre: input.nombre,
    marca: input.bodega || "",
    categoria: input.tipo || "Otro",
    varietal: input.varietal || "",
    volumen: input.volumen || "750 ml",
    region: input.region || "",
    eanUnidad: input.eanUnidad || "",
  });
  const descHuella = computeDescriptiveHuella(descriptive);
  const fullCanonical = [
    descHuella,
    sanitizeDisplayText(input.cosecha || "", 32),
    String(input.sku || "").trim(),
    input.costo ?? "",
    input.precio ?? "",
    input.precioMayorista ?? "",
    input.precioSugeridoBodega ?? "",
    input.stock ?? 0,
  ].join("|");
  return stableHashHex(fullCanonical);
}

export function findMatchingExistingWine(
  ext: ExtractedListItem,
  existingWines: WineItem[]
): WineItem | undefined {
  const candEan = normalizeBarcode(ext.codigoBarra || "").toLowerCase();
  const candSku = String(ext.codigoProveedor || "").trim().toLowerCase();
  const candNorm = normalizeNombreNorm(ext.nombre);
  const candVol = normalizeVolumenCanonico(ext.volumen);

  for (const w of existingWines) {
    const wEan = normalizeBarcode(w.codigoBarra || "").toLowerCase();
    if (candEan.length >= 8 && wEan === candEan) return w;
    if (candSku && (w.sku || "").trim().toLowerCase() === candSku) return w;
    if (normalizeNombreNorm(w.nombre) === candNorm) {
      const wVol = normalizeVolumenCanonico(w.volumen);
      if (!candVol || !wVol || wVol === candVol) {
        return w;
      }
    }
  }
  return undefined;
}

export function classifyImportRowDiff(input: {
  extracted: ExtractedListItem;
  existingWines: WineItem[];
  discardedReason?: string;
  effectiveRetailPrice: number | null;
  effectiveCost: number | null;
  effectiveWholesale: number | null;
  effectiveSuggested: number | null;
}): {
  diffStatus: ImportRowDiffStatus;
  discardReason?: string;
  matchedWine?: WineItem;
  huella: string;
  needsAiResolution: boolean;
} {
  const ext = input.extracted;
  const huella = computeImportRowFingerprint({
    nombre: ext.nombre,
    bodega: ext.bodega,
    tipo: ext.tipo,
    varietal: ext.varietal,
    volumen: ext.volumen,
    cosecha: ext.cosecha,
    region: ext.region,
    eanUnidad: ext.codigoBarra,
    sku: ext.codigoProveedor,
    costo: input.effectiveCost,
    precio: input.effectiveRetailPrice,
    precioMayorista: input.effectiveWholesale,
    precioSugeridoBodega: input.effectiveSuggested,
    stock: ext.outOfStock ? 0 : Math.max(0, Math.round(ext.cantidad ?? 1)),
  });

  const needsAiResolution =
    !input.discardedReason && (ext.tipo === "Otro" || !ext.bodega?.trim());

  if (input.discardedReason) {
    return {
      diffStatus: "descartado",
      discardReason: input.discardedReason,
      huella,
      needsAiResolution: false,
    };
  }

  const existingMatch = findMatchingExistingWine(ext, input.existingWines);
  if (!existingMatch) {
    return {
      diffStatus: "nuevo",
      huella,
      needsAiResolution,
    };
  }

  const existingHuella = computeImportRowFingerprint({
    nombre: existingMatch.nombre,
    bodega: existingMatch.bodega,
    tipo: existingMatch.tipo,
    varietal: existingMatch.varietal,
    volumen: existingMatch.volumen,
    cosecha: existingMatch.cosecha,
    region: existingMatch.region,
    eanUnidad: existingMatch.codigoBarra,
    sku: existingMatch.sku,
    costo: existingMatch.costo ?? null,
    precio: existingMatch.precio ?? null,
    precioMayorista: existingMatch.precioMayorista ?? null,
    precioSugeridoBodega: existingMatch.precioSugeridoBodega ?? null,
    stock: existingMatch.cantidad ?? 0,
  });

  if (existingHuella === huella) {
    return {
      diffStatus: "sin_cambios",
      matchedWine: existingMatch,
      huella,
      needsAiResolution,
    };
  }

  return {
    diffStatus: "modificado",
    matchedWine: existingMatch,
    huella,
    needsAiResolution,
  };
}
