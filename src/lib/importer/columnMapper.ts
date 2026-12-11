import * as XLSX from "xlsx";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../firebase";
import { classifyEanOrSku, normalizeNombreNorm, normalizeVolumenCanonico } from "../catalogIdentity";
import {
  cleanAndDedupeExtractedItems,
  computeImportQualityScore,
  deduceBrandFromDescription,
  parseArgentineNumber,
  classifyCategoryAndVarietal,
  type RawCandidateForCleaning,
} from "./cleaningAndClassifier";
import type { ExtractedListItem } from "../../types/wine";

export type SpreadsheetColKey =
  | "nombre"
  | "bodega"
  | "varietal"
  | "tipo"
  | "cosecha"
  | "region"
  | "volumen"
  | "codigoBarra"
  | "codigoProveedor"
  | "costo"
  | "costoCaja"
  | "precio"
  | "precioMayorista"
  | "precioSugeridoBodega"
  | "cantidad"
  | "unidadesPorCaja"
  | "notas";

export type ProviderColumnMapping = Partial<Record<SpreadsheetColKey, number>>;

const LOCAL_MAPPING_PREFIX = "cavascan_import_colmap_v2:";

export function normalizeProviderKey(rawName: string): string {
  const clean = normalizeNombreNorm(
    String(rawName || "")
      .replace(/\.(xlsx|xls|csv|pdf|png|jpe?g|webp)$/i, "")
      .replace(/\d{2,8}/g, " ")
  )
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 80);
  return clean || "default_provider";
}

export function classifyKnownColumnHeader(rawHeader: unknown): SpreadsheetColKey | null {
  const h = normalizeNombreNorm(String(rawHeader ?? ""))
    .toLowerCase()
    .replace(/\s+/g, "");
  if (!h) return null;

  if (h.includes("sugerido") || h.includes("pvp") || h.includes("preciobodega") || h === "lista") {
    return "precioSugeridoBodega";
  }
  if (h.includes("mayorista") || h.includes("pmayorista") || h.includes("distribucion") || h === "lista2") {
    return "precioMayorista";
  }
  if (h.includes("costocaja") || h.includes("preciocaja") || h.includes("valorcaja") || h === "caja" || h.includes("bulto")) {
    return "costoCaja";
  }
  if (h.includes("costo") || h.includes("compra") || h === "neto" || h === "pcosto") {
    return "costo";
  }
  if (
    h.includes("precio") ||
    h.includes("venta") ||
    h.includes("minorista") ||
    h === "pventa" ||
    h === "publico" ||
    h === "contado" ||
    h === "valor" ||
    h === "importe"
  ) {
    return "precio";
  }
  if (
    h.includes("codigobarra") ||
    h.includes("codigodebarra") ||
    h.includes("codbarra") ||
    h.includes("barcode") ||
    h.includes("ean") ||
    h.includes("upc") ||
    h.includes("gtin")
  ) {
    return "codigoBarra";
  }
  if (
    h.includes("codigoproveedor") ||
    h.includes("codigointerno") ||
    h.includes("codinterno") ||
    h.includes("codprov") ||
    h.includes("codigoarticulo") ||
    h.includes("codart") ||
    h.includes("sku") ||
    h === "codigo" ||
    h === "cod" ||
    h === "plu" ||
    h === "ref" ||
    h === "referencia"
  ) {
    return "codigoProveedor";
  }
  if (h.includes("unidadesporcaja") || h.includes("uxb") || h.includes("porcaja")) {
    return "unidadesPorCaja";
  }
  if (
    h.includes("cantidad") ||
    h.includes("stock") ||
    h.includes("existencia") ||
    h === "saldo" ||
    h === "disponible" ||
    h === "cant" ||
    h === "unidades"
  ) {
    return "cantidad";
  }
  if (
    h.includes("nombre") ||
    h.includes("descripcion") ||
    h.includes("denominacion") ||
    h.includes("detalle") ||
    (h.includes("producto") && !h.includes("productor")) ||
    h.includes("articulo") ||
    h === "etiqueta" ||
    h === "vino" ||
    h === "item" ||
    h === "title"
  ) {
    return "nombre";
  }
  if (
    h.includes("bodega") ||
    h.includes("marca") ||
    h.includes("productor") ||
    h.includes("fabricante") ||
    h.includes("laboratorio") ||
    h === "winery" ||
    h === "brand"
  ) {
    return "bodega";
  }
  if (h.includes("varietal") || h.includes("cepa") || h.includes("estilo") || h.includes("subtipo") || h === "uva") {
    return "varietal";
  }
  if (
    h === "tipo" ||
    h.includes("categoria") ||
    h.includes("rubro") ||
    h.includes("familia") ||
    h.includes("departamento") ||
    h.includes("grupo") ||
    h === "sector" ||
    h === "clase"
  ) {
    return "tipo";
  }
  if (h.includes("cosecha") || h === "ano" || h === "anio" || h === "vintage") {
    return "cosecha";
  }
  if (h.includes("region") || h.includes("origen") || h === "zona") {
    return "region";
  }
  if (
    h.includes("volumen") ||
    h.includes("presentacion") ||
    h.includes("contenido") ||
    h.includes("medida") ||
    h === "tamano" ||
    h === "ml" ||
    h === "cc"
  ) {
    return "volumen";
  }
  if (h.includes("nota") || h.includes("observ") || h === "obs") {
    return "notas";
  }
  return null;
}

export async function loadProviderColumnMapping(
  providerKey: string,
  tenantUid?: string
): Promise<ProviderColumnMapping | null> {
  if (typeof localStorage !== "undefined") {
    try {
      const raw = localStorage.getItem(`${LOCAL_MAPPING_PREFIX}${providerKey}`);
      if (raw) {
        const parsed = JSON.parse(raw) as ProviderColumnMapping;
        if (parsed && typeof parsed === "object") return parsed;
      }
    } catch {
      // Ignore storage error
    }
  }
  if (tenantUid && (typeof navigator === "undefined" || navigator.onLine !== false)) {
    try {
      const snap = await getDoc(doc(db, "comercios", tenantUid, "proveedores_mapeos", providerKey));
      if (snap.exists()) {
        const data = snap.data() as { mapping?: ProviderColumnMapping };
        if (data?.mapping) return data.mapping;
      }
    } catch {
      // Optional cloud mapping lookup
    }
  }
  return null;
}

export async function saveProviderColumnMapping(
  providerKey: string,
  mapping: ProviderColumnMapping,
  tenantUid?: string
): Promise<void> {
  if (!providerKey || Object.keys(mapping).length === 0) return;
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(`${LOCAL_MAPPING_PREFIX}${providerKey}`, JSON.stringify(mapping));
    } catch {
      // Ignore quota error
    }
  }
  if (tenantUid && (typeof navigator === "undefined" || navigator.onLine !== false)) {
    try {
      await setDoc(
        doc(db, "comercios", tenantUid, "proveedores_mapeos", providerKey),
        {
          id: providerKey,
          mapping,
          actualizadoEn: serverTimestamp(),
        },
        { merge: true }
      );
    } catch {
      // Non-blocking
    }
  }
}

export interface ParsedSpreadsheetResult {
  items: ExtractedListItem[];
  discarded: Array<{ nombre: string; reason: string }>;
  skippedHeaderRows: number;
  duplicateInBatchCount: number;
  qualityScore: number;
  mappingFailed: boolean;
  providerKey: string;
  columnMapping: ProviderColumnMapping;
}

/**
 * Browser-first Excel (.xlsx/.xls) and CSV parser via SheetJS (`xlsx`).
 * Preserves leading zeros in string codes (`raw: false`), cleans junk/negative rows,
 * deduces brand & varietal, scores mapping quality, and saves provider column mappings.
 */
export async function parseSpreadsheetWithSheetJS(input: {
  fileBuffer: ArrayBuffer;
  fileName: string;
  tenantUid?: string;
}): Promise<ParsedSpreadsheetResult> {
  const providerKey = normalizeProviderKey(input.fileName);
  const workbook = XLSX.read(input.fileBuffer, {
    type: "array",
    raw: false,
    cellText: true,
    cellNF: true,
  });

  let bestRows: string[][] = [];
  let bestScore = -100000;

  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<string[]>(ws, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: false,
    });
    if (rows.length === 0) continue;

    const normSheet = normalizeNombreNorm(sheetName).toLowerCase();
    let score = rows.length;
    if (/(guia|instruccion|ejemplo|ayuda|resumen|portada|categorias)/.test(normSheet)) {
      score -= 15000;
    }
    if (/(articulo|producto|inventario|lista|stock|precios)/.test(normSheet)) {
      score += 8000;
    }
    if (score > bestScore) {
      bestScore = score;
      bestRows = rows.slice(0, 6000).map((r) => r.map((c) => String(c ?? "").trim()));
    }
  }

  if (bestRows.length === 0) {
    return {
      items: [],
      discarded: [],
      skippedHeaderRows: 0,
      duplicateInBatchCount: 0,
      qualityScore: 0,
      mappingFailed: true,
      providerKey,
      columnMapping: {},
    };
  }

  let headerRowIdx = -1;
  let bestHeaderScore = 0;
  let colMap: ProviderColumnMapping = {};

  for (let r = 0; r < Math.min(20, bestRows.length); r++) {
    const row = bestRows[r];
    const candidateMap: ProviderColumnMapping = {};
    let score = 0;
    for (let c = 0; c < row.length; c++) {
      const key = classifyKnownColumnHeader(row[c]);
      if (key && candidateMap[key] === undefined) {
        candidateMap[key] = c;
        score += key === "nombre" ? 3 : 2;
      }
    }
    if (score > bestHeaderScore && Object.keys(candidateMap).length >= 2) {
      bestHeaderScore = score;
      headerRowIdx = r;
      colMap = candidateMap;
    }
  }

  if (Object.keys(colMap).length < 2) {
    const saved = await loadProviderColumnMapping(providerKey, input.tenantUid);
    if (saved && Object.keys(saved).length >= 2) {
      colMap = saved;
    }
  } else {
    void saveProviderColumnMapping(providerKey, colMap, input.tenantUid);
  }

  const startRow = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;
  const rawCandidates: RawCandidateForCleaning[] = [];

  for (let r = startRow; r < bestRows.length && rawCandidates.length < 5500; r++) {
    const row = bestRows[r];
    if (!row || row.every((cell) => !cell)) continue;

    const getCell = (key: SpreadsheetColKey): string => {
      const idx = colMap[key];
      return idx !== undefined ? String(row[idx] ?? "").trim() : "";
    };

    let nombre = getCell("nombre");
    const explicitBrand = getCell("bodega");
    const rawVarietal = getCell("varietal");
    const rawTipo = getCell("tipo");
    const cosecha = getCell("cosecha").slice(0, 32);
    const region = getCell("region").slice(0, 150);
    const rawVolumen = getCell("volumen");
    const rawCodigoBarra = getCell("codigoBarra");
    const rawCodigoProveedor = getCell("codigoProveedor");
    const notas = getCell("notas").slice(0, 200);

    // Fallback when no headers matched
    if (headerRowIdx < 0 && Object.keys(colMap).length === 0) {
      nombre = row.find((v) => v.length >= 2 && !/^[\d.,-]+$/.test(v)) || "";
    }

    const rawPriceStr = colMap.precio !== undefined ? getCell("precio") : "";
    const rawCostStr = colMap.costo !== undefined ? getCell("costo") : "";
    const rawBoxCostStr = colMap.costoCaja !== undefined ? getCell("costoCaja") : "";
    const rawWholesaleStr = colMap.precioMayorista !== undefined ? getCell("precioMayorista") : "";
    const rawSuggestedStr = colMap.precioSugeridoBodega !== undefined ? getCell("precioSugeridoBodega") : "";

    let precio = parseArgentineNumber(rawPriceStr);
    let costo = parseArgentineNumber(rawCostStr);
    let costoCaja = parseArgentineNumber(rawBoxCostStr);
    const precioMayorista = parseArgentineNumber(rawWholesaleStr);
    const precioSugeridoBodega = parseArgentineNumber(rawSuggestedStr);

    if (headerRowIdx < 0 && precio === null && costo === null) {
      for (const cell of row.slice(1)) {
        const parsed = parseArgentineNumber(cell);
        if (parsed !== null && parsed >= 10) {
          precio = parsed;
          break;
        }
      }
    }

    const rawInvalidPrice =
      (precio !== null && precio <= 0) ||
      (costo !== null && costo <= 0 && (precio === null || precio <= 0)) ||
      (costoCaja !== null && costoCaja <= 0 && (costo === null || costo <= 0) && (precio === null || precio <= 0));

    const parsedQty = parseArgentineNumber(getCell("cantidad"));
    const cantidad =
      parsedQty !== null && parsedQty >= 0 ? Math.min(100_000, Math.round(parsedQty)) : 1;

    const parsedUxb = parseArgentineNumber(getCell("unidadesPorCaja"));
    const unidadesPorCaja =
      parsedUxb !== null && parsedUxb >= 1 ? Math.min(1000, Math.round(parsedUxb)) : undefined;

    if (costo === null && costoCaja !== null && costoCaja > 0 && unidadesPorCaja && unidadesPorCaja >= 1) {
      costo = Math.round((costoCaja / unidadesPorCaja) * 100) / 100;
    } else if (costo !== null && costo > 0 && costoCaja === null && unidadesPorCaja && unidadesPorCaja >= 1) {
      costoCaja = Math.round(costo * unidadesPorCaja * 100) / 100;
    }

    // Single-field EAN/SKU rule (keep leading zeros as strings!)
    const codeCheck = classifyEanOrSku(rawCodigoBarra || rawCodigoProveedor);
    const codigoBarra = codeCheck.kind === "ean" ? codeCheck.ean : "";
    const codigoProveedor =
      codeCheck.kind === "sku" ? codeCheck.sku : rawCodigoProveedor.trim().slice(0, 64);

    const bodega = deduceBrandFromDescription(nombre, explicitBrand);
    const { categoria, varietal } = classifyCategoryAndVarietal(
      nombre,
      `${bodega} ${notas}`,
      rawTipo,
      rawVarietal
    );
    const volumen = normalizeVolumenCanonico(rawVolumen, "750 ml");

    rawCandidates.push({
      rawInvalidPrice,
      extracted: {
        nombre,
        bodega,
        varietal,
        tipo: categoria,
        cosecha,
        region,
        volumen,
        costo,
        costoCaja,
        precio: precio !== null ? Math.round(precio) : null,
        ...(precioMayorista !== null && precioMayorista > 0
          ? { precioMayorista: Math.round(precioMayorista) }
          : {}),
        precioSugeridoBodega:
          precioSugeridoBodega !== null && precioSugeridoBodega > 0
            ? Math.round(precioSugeridoBodega)
            : null,
        ...(codigoBarra ? { codigoBarra } : {}),
        ...(codigoProveedor ? { codigoProveedor } : {}),
        ...(unidadesPorCaja ? { unidadesPorCaja } : {}),
        cantidad,
        ...(cantidad === 0 ? { outOfStock: true } : {}),
        notas,
      },
    });
  }

  const cleaned = cleanAndDedupeExtractedItems(rawCandidates);
  const nonDiscarded = cleaned.kept.filter((x) => !x.discarded).map((x) => x.extracted);
  const quality = computeImportQualityScore(cleaned.kept);

  return {
    items: nonDiscarded,
    discarded: cleaned.discarded,
    skippedHeaderRows: startRow,
    duplicateInBatchCount: cleaned.duplicateInBatchCount,
    qualityScore: quality.qualityScore,
    mappingFailed: quality.mappingFailed,
    providerKey,
    columnMapping: colMap,
  };
}
