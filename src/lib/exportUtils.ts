import ExcelJS from "exceljs";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { WINE_CATEGORIES, type WineItem } from "../types/wine";
import { formatARS, getDisplayImage } from "./storage";

function getDateSlug(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export async function exportToExcel(
  wines: WineItem[],
  options: { onlyOutOfStock?: boolean } = {}
): Promise<void> {
  const onlyOutOfStock = Boolean(options.onlyOutOfStock);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CavaScan";
  workbook.created = new Date();

  const mainSheet = workbook.addWorksheet(
    onlyOutOfStock ? "Productos Sin Stock" : "Inventario de Vinos"
  );
  mainSheet.columns = [
    { header: "#", key: "idx", width: 6 },
    { header: "Vino", key: "nombre", width: 32 },
    { header: "Bodega", key: "bodega", width: 24 },
    { header: "Varietal", key: "varietal", width: 20 },
    { header: "Tipo", key: "tipo", width: 14 },
    { header: "Añada", key: "cosecha", width: 9 },
    { header: "Región", key: "region", width: 20 },
    { header: "Volumen", key: "volumen", width: 12 },
    { header: "Cantidad", key: "cantidad", width: 10 },
    { header: "Costo Unitario (ARS)", key: "costo", width: 18 },
    { header: "Precio Minorista (ARS)", key: "precio", width: 20 },
    { header: "Precio Mayorista (ARS)", key: "precioMayorista", width: 20 },
    { header: "Subtotal Minorista (ARS)", key: "subtotal", width: 22 },
    { header: "Fuente de Precio", key: "fuente", width: 24 },
    { header: "URL Referencia", key: "url", width: 36 },
    { header: "Fecha Alta", key: "fechaAlta", width: 14 },
    { header: "Notas", key: "notas", width: 30 },
  ];
  mainSheet.getRow(1).font = { bold: true };

  wines.forEach((w, idx) => {
    const unitPrice = w.precio ?? 0;
    const subtotal = unitPrice * w.cantidad;
    mainSheet.addRow({
      idx: idx + 1,
      nombre: w.nombre,
      bodega: w.bodega || "—",
      varietal: w.varietal || "—",
      tipo: w.tipo,
      cosecha: w.cosecha || "—",
      region: w.region || "—",
      volumen: w.volumen || "750 ml",
      cantidad: w.cantidad,
      costo: w.costo ?? "",
      precio: w.precio ?? "",
      precioMayorista: w.precioMayorista ?? "",
      subtotal: w.precio !== null ? subtotal : "",
      fuente: w.fuentePrecio || (w.precioEtiqueta ? "Etiqueta" : "Manual"),
      url: w.productoUrl || "",
      fechaAlta: new Date(w.scannedAt).toLocaleDateString("es-AR"),
      notas: w.notas || "",
    });
  });

  const totalBotellas = wines.reduce((acc, w) => acc + w.cantidad, 0);
  const totalValor = wines.reduce((acc, w) => acc + (w.precio ?? 0) * w.cantidad, 0);

  const totalRow = mainSheet.addRow({
    idx: wines.length + 1,
    nombre: "TOTAL GENERAL",
    bodega: "",
    varietal: "",
    tipo: "Otro",
    cosecha: "",
    region: "",
    volumen: "",
    cantidad: totalBotellas,
    costo: "",
    precio: "",
    precioMayorista: "",
    subtotal: totalValor,
    fuente: "",
    url: "",
    fechaAlta: "",
    notas: "",
  });
  totalRow.font = { bold: true };

  // Summary sheet by winery
  const byWinery = new Map<
    string,
    { bodega: string; etiquetas: number; botellas: number; valor: number }
  >();
  for (const w of wines) {
    const key = (w.bodega || "Sin Bodega").trim();
    const current = byWinery.get(key) ?? { bodega: key, etiquetas: 0, botellas: 0, valor: 0 };
    current.etiquetas += 1;
    current.botellas += w.cantidad;
    current.valor += (w.precio ?? 0) * w.cantidad;
    byWinery.set(key, current);
  }

  const summarySheet = workbook.addWorksheet("Resumen por Bodega");
  summarySheet.columns = [
    { header: "Bodega", key: "bodega", width: 28 },
    { header: "Etiquetas Únicas", key: "etiquetas", width: 18 },
    { header: "Total Botellas", key: "botellas", width: 16 },
    { header: "Valorización Estimada (ARS)", key: "valor", width: 26 },
  ];
  summarySheet.getRow(1).font = { bold: true };

  Array.from(byWinery.values())
    .sort((a, b) => b.valor - a.valor)
    .forEach((entry) => {
      summarySheet.addRow({
        bodega: entry.bodega,
        etiquetas: entry.etiquetas,
        botellas: entry.botellas,
        valor: entry.valor,
      });
    });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = onlyOutOfStock
    ? `CavaScan_Sin_Stock_${getDateSlug()}.xlsx`
    : `CavaScan_Inventario_${getDateSlug()}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function preparePdfThumbnail(dataUrl: string): Promise<string | null> {
  if (!dataUrl || !dataUrl.startsWith("data:image")) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const size = 96;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = "#FAF8F5";
        ctx.fillRect(0, 0, size, size);

        const ratio = Math.min(size / img.width, size / img.height);
        const w = img.width * ratio;
        const h = img.height * ratio;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export async function exportToPDF(
  wines: WineItem[],
  options: { includePhotos?: boolean; onlyOutOfStock?: boolean } = {
    includePhotos: true,
    onlyOutOfStock: false,
  }
): Promise<void> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const includePhotos = options.includePhotos !== false;
  const onlyOutOfStock = Boolean(options.onlyOutOfStock);

  const totalBotellas = wines.reduce((acc, w) => acc + w.cantidad, 0);
  const totalValor = wines.reduce((acc, w) => acc + (w.precio ?? 0) * w.cantidad, 0);
  const sinPrecio = wines.filter((w) => w.precio === null).length;

  // Header band
  doc.setFillColor(122, 28, 46); // #7A1C2E
  doc.rect(0, 0, 210, 26, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text(
    onlyOutOfStock ? "CavaScan — Productos Sin Stock" : "CavaScan — Inventario de Vinos",
    14,
    12
  );

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(
    onlyOutOfStock
      ? `Emitido el ${new Date().toLocaleDateString("es-AR")} · ${wines.length} artículos sin stock para reposición`
      : `Emitido el ${new Date().toLocaleDateString("es-AR")} · ${wines.length} etiquetas · ${totalBotellas} botellas`,
    14,
    19
  );

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(`Total: ${formatARS(totalValor)}`, 196, 15, { align: "right" });

  // Prepare thumbnails if requested
  const thumbnails = new Map<string, string>();
  if (includePhotos) {
    await Promise.all(
      wines.map(async (w) => {
        const src = getDisplayImage(w);
        if (src) {
          const thumb = await preparePdfThumbnail(src);
          if (thumb) thumbnails.set(w.id, thumb);
        }
      })
    );
  }

  const head = includePhotos
    ? [["Foto", "Vino / Bodega", "Varietal / Añada", "Cant.", "Precio Unit.", "Subtotal"]]
    : [["Vino / Bodega", "Varietal / Añada", "Tipo", "Cant.", "Precio Unit.", "Subtotal"]];

  const body = wines.map((w) => {
    const subtotal = w.precio !== null ? w.precio * w.cantidad : null;
    const wineTitle = `${w.nombre}\n${w.bodega || "Bodega sin especificar"}`;
    const varietalVintage = [w.varietal || w.tipo, w.cosecha, w.volumen]
      .filter(Boolean)
      .join(" · ");

    if (includePhotos) {
      return [
        "",
        wineTitle,
        varietalVintage,
        String(w.cantidad),
        formatARS(w.precio),
        formatARS(subtotal),
      ];
    }
    return [
      wineTitle,
      varietalVintage,
      w.tipo,
      String(w.cantidad),
      formatARS(w.precio),
      formatARS(subtotal),
    ];
  });

  autoTable(doc, {
    startY: 32,
    head,
    body,
    theme: "grid",
    styles: {
      fontSize: 8.5,
      cellPadding: 3,
      valign: "middle",
      textColor: [23, 20, 18],
      lineColor: [230, 223, 213],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [242, 238, 232],
      textColor: [23, 20, 18],
      fontStyle: "bold",
    },
    columnStyles: includePhotos
      ? {
          0: { cellWidth: 16, minCellHeight: 16 },
          1: { cellWidth: 62 },
          2: { cellWidth: 48 },
          3: { cellWidth: 12, halign: "center" },
          4: { cellWidth: 24, halign: "right" },
          5: { cellWidth: 24, halign: "right", fontStyle: "bold" },
        }
      : {
          0: { cellWidth: 64 },
          1: { cellWidth: 46 },
          2: { cellWidth: 16 },
          3: { cellWidth: 12, halign: "center" },
          4: { cellWidth: 24, halign: "right" },
          5: { cellWidth: 24, halign: "right", fontStyle: "bold" },
        },
    didDrawCell: (data) => {
      if (includePhotos && data.section === "body" && data.column.index === 0) {
        const wine = wines[data.row.index];
        const thumb = wine ? thumbnails.get(wine.id) : undefined;
        if (thumb) {
          const pad = 1.5;
          const imgSize = Math.min(data.cell.width, data.cell.height) - pad * 2;
          doc.addImage(
            thumb,
            "JPEG",
            data.cell.x + (data.cell.width - imgSize) / 2,
            data.cell.y + (data.cell.height - imgSize) / 2,
            imgSize,
            imgSize
          );
        }
      }
    },
    didDrawPage: (data) => {
      const pageCount = doc.getNumberOfPages();
      doc.setFontSize(8);
      doc.setTextColor(110, 101, 95);
      doc.text(
        `CavaScan · Página ${data.pageNumber} de ${pageCount}${
          sinPrecio > 0 ? ` · ${sinPrecio} etiqueta(s) sin precio asignado` : ""
        }`,
        14,
        288
      );
    },
  });

  doc.save(`CavaScan_Inventario_${getDateSlug()}.pdf`);
}

const HERMELINDA_LOGO_PATH = "/hermelinda-logo.png";

function normalizeForTagMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripAccents(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function replacePhraseAccentInsensitive(
  source: string,
  phrase: string,
  replacement: string
): string | null {
  const cleanPhrase = phrase.trim();
  if (!cleanPhrase) return null;
  const normSource = stripAccents(source);
  const normPhrase = stripAccents(cleanPhrase);
  const pattern = new RegExp(`(^|[^A-Za-z0-9])(${escapeRegExp(normPhrase)})(?=$|[^A-Za-z0-9])`, "i");
  const match = pattern.exec(normSource);
  if (!match) return null;
  const startIdx = match.index + match[1].length;
  const endIdx = startIdx + match[2].length;
  return `${source.slice(0, startIdx)}${replacement}${source.slice(endIdx)}`;
}

function buildTagProductTitle(wine: WineItem): string {
  const nombre = (wine.nombre || "").trim();
  const bodega = (wine.bodega || "").trim();
  if (!bodega) return nombre || "Producto";
  const normNombre = normalizeForTagMatch(nombre);
  const normBodega = normalizeForTagMatch(bodega);
  if (!normBodega || normNombre.includes(normBodega)) {
    return nombre;
  }
  return `${bodega} ${nombre}`.trim();
}

function buildVariantTagTitle(
  wine: WineItem,
  variantLabel: string,
  allVariantLabels: string[]
): string {
  const baseTitle = buildTagProductTitle(wine);
  const cleanVariant = variantLabel.trim();
  if (!cleanVariant) return baseTitle;

  const normBase = normalizeForTagMatch(baseTitle);
  const normVariant = normalizeForTagMatch(cleanVariant);
  if (normVariant && normBase.includes(normVariant)) {
    return baseTitle;
  }

  // If the parent title already includes another varietal/variant name (e.g. "Catalpa Merlot"),
  // swap that varietal token for this variant label ("Catalpa Malbec").
  const candidateTokens = Array.from(
    new Set(
      [wine.varietal, ...allVariantLabels]
        .map((v) => (v || "").trim())
        .filter((v) => v.length > 0 && normalizeForTagMatch(v) !== normVariant)
    )
  ).sort((a, b) => b.length - a.length);

  for (const token of candidateTokens) {
    const replaced = replacePhraseAccentInsensitive(baseTitle, token, cleanVariant);
    if (replaced) {
      return replaced.replace(/\s+/g, " ").trim();
    }
  }

  return `${baseTitle} · ${cleanVariant}`;
}

function formatTagPriceARS(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return "Consultar";
  }
  // Omit space after "$" (e.g. "$10.000") to match sketch and maximize bold digit size
  return formatARS(amount).replace(/[\s\u00a0\u202f]+/g, "");
}

export type SubproductTagMode = "include_in_tag" | "all_variants" | "main_only";

export interface PriceTagExportOptions {
  repeatByQuantity?: boolean;
  subproductMode?: SubproductTagMode;
  excludeOutOfStockVariants?: boolean;
}

interface PriceTagSpec {
  title: string;
  subtitle?: string;
  precio: number | null;
}

function getEffectiveVariantPrice(
  wine: WineItem,
  variantPrecio: number | null | undefined
): number | null {
  if (typeof variantPrecio === "number" && Number.isFinite(variantPrecio) && variantPrecio > 0) {
    return variantPrecio;
  }
  return wine.precio;
}

function buildIncludedTagCopy(
  wine: WineItem,
  allVariants: NonNullable<WineItem["variants"]>,
  activeVariants: NonNullable<WineItem["variants"]>
): { title: string; subtitle?: string } {
  let title = buildTagProductTitle(wine);
  if (activeVariants.length === 0) {
    return { title, subtitle: undefined };
  }

  const normTitle = normalizeForTagMatch(title);
  const oosVariantInTitle = allVariants.find(
    (v) => v.outOfStock && normalizeForTagMatch(v.label) && normTitle.includes(normalizeForTagMatch(v.label))
  );
  if (oosVariantInTitle) {
    title = buildVariantTagTitle(
      wine,
      activeVariants[0].label,
      allVariants.map((v) => v.label)
    );
  }

  const finalNormTitle = normalizeForTagMatch(title);
  const notInTitle = activeVariants.filter((v) => {
    const normLabel = normalizeForTagMatch(v.label);
    return !normLabel || !finalNormTitle.includes(normLabel);
  });

  if (notInTitle.length === 0) {
    return { title, subtitle: undefined };
  }

  const formatPart = (v: NonNullable<WineItem["variants"]>[number]) => {
    const vPrice = getEffectiveVariantPrice(wine, v.precio);
    if (
      typeof vPrice === "number" &&
      Number.isFinite(vPrice) &&
      vPrice > 0 &&
      vPrice !== wine.precio
    ) {
      return `${v.label} (${formatTagPriceARS(vPrice)})`;
    }
    return v.label;
  };

  const prefix =
    notInTitle.length < activeVariants.length ? "También incluye: " : "Incluye: ";

  return {
    title,
    subtitle: `${prefix}${notInTitle.map(formatPart).join(" · ")}`,
  };
}

function expandPriceTagSpecs(
  wines: WineItem[],
  options: PriceTagExportOptions = {}
): PriceTagSpec[] {
  const mode: SubproductTagMode = options.subproductMode ?? "include_in_tag";
  const excludeOOS = options.excludeOutOfStockVariants !== false;
  const repeatByQty = Boolean(options.repeatByQuantity);

  const specs: PriceTagSpec[] = [];

  for (const wine of wines) {
    const allVariants = Array.isArray(wine.variants) ? wine.variants : [];
    const activeVariants = excludeOOS
      ? allVariants.filter((v) => !v.outOfStock)
      : allVariants;
    const qty = Math.max(1, Math.round(wine.cantidad || 1));

    if (mode === "all_variants" && allVariants.length > 0) {
      if (activeVariants.length === 0) {
        continue;
      }
      const allLabels = allVariants.map((v) => v.label);
      const variantSpecs: PriceTagSpec[] = activeVariants.map((v) => ({
        title: buildVariantTagTitle(wine, v.label, allLabels),
        precio: getEffectiveVariantPrice(wine, v.precio),
      }));

      if (repeatByQty) {
        const totalForWine = Math.max(qty, variantSpecs.length);
        for (let i = 0; i < totalForWine; i++) {
          specs.push(variantSpecs[i % variantSpecs.length]);
        }
      } else {
        specs.push(...variantSpecs);
      }
      continue;
    }

    const includedCopy =
      mode === "include_in_tag" && activeVariants.length > 0
        ? buildIncludedTagCopy(wine, allVariants, activeVariants)
        : { title: buildTagProductTitle(wine), subtitle: undefined };

    const spec: PriceTagSpec = {
      title: includedCopy.title,
      subtitle: includedCopy.subtitle,
      precio: wine.precio,
    };

    if (repeatByQty) {
      for (let i = 0; i < qty; i++) {
        specs.push(spec);
      }
    } else {
      specs.push(spec);
    }
  }

  return specs;
}

export function countPriceTags(
  wines: WineItem[],
  options: PriceTagExportOptions = {}
): number {
  return expandPriceTagSpecs(wines, options).length;
}

interface HermelindaLogoAsset {
  dataUrl: string;
  aspectRatio: number; // width / height after trimming outer white padding
}

async function loadHermelindaLogoPng(): Promise<HermelindaLogoAsset | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const scanSize = 512;
        const scanCanvas = document.createElement("canvas");
        scanCanvas.width = scanSize;
        scanCanvas.height = scanSize;
        const scanCtx = scanCanvas.getContext("2d");
        if (!scanCtx) {
          resolve(null);
          return;
        }
        scanCtx.fillStyle = "#FFFFFF";
        scanCtx.fillRect(0, 0, scanSize, scanSize);
        const ratio = Math.min(scanSize / img.width, scanSize / img.height);
        const drawW = img.width * ratio;
        const drawH = img.height * ratio;
        scanCtx.drawImage(img, (scanSize - drawW) / 2, (scanSize - drawH) / 2, drawW, drawH);

        // Trim outer white padding so drawn logoHeightMm equals exact visual "H" glyph height
        const { data } = scanCtx.getImageData(0, 0, scanSize, scanSize);
        let minX = scanSize;
        let minY = scanSize;
        let maxX = -1;
        let maxY = -1;
        for (let py = 0; py < scanSize; py++) {
          for (let px = 0; px < scanSize; px++) {
            const idx = (py * scanSize + px) * 4;
            if (data[idx] < 235 || data[idx + 1] < 235 || data[idx + 2] < 235) {
              if (px < minX) minX = px;
              if (px > maxX) maxX = px;
              if (py < minY) minY = py;
              if (py > maxY) maxY = py;
            }
          }
        }

        if (maxX <= minX || maxY <= minY) {
          resolve({ dataUrl: scanCanvas.toDataURL("image/png"), aspectRatio: 1 });
          return;
        }

        const cropW = maxX - minX + 1;
        const cropH = maxY - minY + 1;
        const outHeight = 256;
        const outWidth = Math.max(1, Math.round(outHeight * (cropW / cropH)));
        const outCanvas = document.createElement("canvas");
        outCanvas.width = outWidth;
        outCanvas.height = outHeight;
        const outCtx = outCanvas.getContext("2d");
        if (!outCtx) {
          resolve({ dataUrl: scanCanvas.toDataURL("image/png"), aspectRatio: 1 });
          return;
        }
        outCtx.fillStyle = "#FFFFFF";
        outCtx.fillRect(0, 0, outWidth, outHeight);
        outCtx.drawImage(
          scanCanvas,
          minX,
          minY,
          cropW,
          cropH,
          0,
          0,
          outWidth,
          outHeight
        );

        resolve({
          dataUrl: outCanvas.toDataURL("image/png"),
          aspectRatio: cropW / cropH,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = HERMELINDA_LOGO_PATH;
  });
}

interface AdaptiveTagLayout {
  width: number;
  height: number;
  topZoneHeight: number;
  bottomZoneHeight: number;
  padX: number;
  titleLines: string[];
  nameFontSize: number;
  nameLineHeightMm: number;
  subtitleLines: string[];
  subtitleFontSize: number;
  subtitleLineHeightMm: number;
  gapTitleToSubtitleMm: number;
  priceText: string;
  hasPrice: boolean;
  priceFontSizePt: number;
  priceCapHeightMm: number;
  logoWidthMm: number;
  logoHeightMm: number;
  gapBetweenLogoAndPrice: number;
}

function clipWrappedLines(lines: string[], maxLines: number): string[] {
  if (lines.length <= maxLines) return lines;
  const clipped = lines.slice(0, maxLines);
  const last = clipped[maxLines - 1];
  clipped[maxLines - 1] = `${last.slice(0, Math.max(1, last.length - 1))}…`;
  return clipped;
}

function measureAdaptivePriceTag(
  doc: jsPDF,
  spec: PriceTagSpec,
  logoAspect: number
): AdaptiveTagLayout {
  const MIN_TAG_WIDTH = 48; // 4.8 cm
  const MAX_TAG_WIDTH = 80; // 8.0 cm max
  const MIN_TAG_HEIGHT = 38; // 3.8 cm
  const MAX_TAG_HEIGHT = 60; // 6.0 cm max
  const padX = 4;
  const gapBetweenLogoAndPrice = 2.6;

  // Helvetica Bold cap-height (mm) = fontSizePt * 0.352778 * 0.72
  const PT_TO_CAP_MM = 0.352778 * 0.72;
  const TARGET_LOGO_HEIGHT_MM = 9.8;

  const priceText = formatTagPriceARS(spec.precio);
  const hasPrice = spec.precio !== null && Number.isFinite(spec.precio);

  doc.setFont("helvetica", "bold");

  let priceFontSizePt = hasPrice ? TARGET_LOGO_HEIGHT_MM / PT_TO_CAP_MM : 14;
  let priceCapHeightMm = hasPrice ? TARGET_LOGO_HEIGHT_MM : 14 * PT_TO_CAP_MM;
  let logoHeightMm = TARGET_LOGO_HEIGHT_MM;
  let neededBottomWidth = MIN_TAG_WIDTH;

  if (hasPrice) {
    for (let pt = TARGET_LOGO_HEIGHT_MM / PT_TO_CAP_MM; pt >= 14; pt -= 0.5) {
      const capMm = pt * PT_TO_CAP_MM;
      const candLogoW = capMm * logoAspect;
      doc.setFontSize(pt);
      const priceW = doc.getTextWidth(priceText);
      const totalBottomW = padX * 2 + candLogoW + gapBetweenLogoAndPrice + priceW + 1.5;
      if (totalBottomW <= MAX_TAG_WIDTH || pt <= 14.5) {
        priceFontSizePt = pt;
        priceCapHeightMm = capMm;
        logoHeightMm = capMm;
        neededBottomWidth = totalBottomW;
        break;
      }
    }
  } else {
    doc.setFontSize(priceFontSizePt);
    const candLogoW = logoHeightMm * logoAspect;
    neededBottomWidth =
      padX * 2 + candLogoW + gapBetweenLogoAndPrice + doc.getTextWidth(priceText) + 1.5;
  }

  const logoWidthMm = logoHeightMm * logoAspect;
  const bottomZoneHeight = Math.max(19, logoHeightMm + 9); // e.g. ~19–20 mm

  // Measure product name (and optional included-variants subtitle) to adapt width (up to 8 cm) and height (up to 6 cm)
  const title = (spec.title || "Producto").toUpperCase();
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12.5);
  const singleLineWidth = doc.getTextWidth(title) + padX * 2 + 2;

  let desiredSubtitleWidth = 0;
  if (spec.subtitle) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.4);
    // Allow subtitle to spread nicely across up to ~2 lines before wrapping heavily
    desiredSubtitleWidth = Math.min(
      MAX_TAG_WIDTH,
      Math.max(MIN_TAG_WIDTH, doc.getTextWidth(spec.subtitle) * 0.56 + padX * 2 + 2)
    );
  }

  const tagWidth = Math.min(
    MAX_TAG_WIDTH,
    Math.max(MIN_TAG_WIDTH, neededBottomWidth, singleLineWidth, desiredSubtitleWidth)
  );
  const maxNameWidth = tagWidth - padX * 2;
  const maxTopZoneHeight = MAX_TAG_HEIGHT - bottomZoneHeight;

  let subtitleFontSize = 7.4;
  let subtitleLineHeightMm = subtitleFontSize * 0.43;
  let subtitleLines: string[] = [];
  const gapTitleToSubtitleMm = spec.subtitle ? 1.8 : 0;

  if (spec.subtitle) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(subtitleFontSize);
    subtitleLines = doc.splitTextToSize(spec.subtitle, maxNameWidth) as string[];
    if (subtitleLines.length > 3) {
      subtitleFontSize = 6.8;
      subtitleLineHeightMm = subtitleFontSize * 0.43;
      doc.setFontSize(subtitleFontSize);
      subtitleLines = clipWrappedLines(
        doc.splitTextToSize(spec.subtitle, maxNameWidth) as string[],
        3
      );
    }
  }

  const totalSubtitleHeight =
    subtitleLines.length > 0 ? subtitleLines.length * subtitleLineHeightMm : 0;
  const reservedForSubtitle =
    subtitleLines.length > 0 ? gapTitleToSubtitleMm + totalSubtitleHeight : 0;

  let nameFontSize = 12.5;
  let titleLines: string[] = [];
  doc.setFont("helvetica", "bold");
  const titleSizeCandidates = [12.5, 11.2, 10, 9, 8.2];
  for (const candidateSize of titleSizeCandidates) {
    nameFontSize = candidateSize;
    doc.setFontSize(candidateSize);
    const wrapped = doc.splitTextToSize(title, maxNameWidth) as string[];
    const candidateLineH = candidateSize * 0.43;
    const fitsCleanly =
      wrapped.length <= 3 &&
      wrapped.length * candidateLineH + reservedForSubtitle + 7.5 <= maxTopZoneHeight;

    if (fitsCleanly || candidateSize === 8.2) {
      const availableForTitle = Math.max(candidateLineH, maxTopZoneHeight - reservedForSubtitle - 6.5);
      const maxFitLines = Math.max(
        1,
        Math.min(4, Math.floor(availableForTitle / candidateLineH))
      );
      titleLines = clipWrappedLines(wrapped, maxFitLines);
      break;
    }
  }

  const nameLineHeightMm = nameFontSize * 0.43;
  const totalTitleHeight = titleLines.length * nameLineHeightMm;
  const totalContentHeight = totalTitleHeight + reservedForSubtitle;
  const neededTopHeight = Math.max(19, totalContentHeight + 8);

  const tagHeight = Math.min(
    MAX_TAG_HEIGHT,
    Math.max(MIN_TAG_HEIGHT, neededTopHeight + bottomZoneHeight)
  );
  const topZoneHeight = tagHeight - bottomZoneHeight;

  return {
    width: Math.round(tagWidth * 10) / 10,
    height: Math.round(tagHeight * 10) / 10,
    topZoneHeight,
    bottomZoneHeight,
    padX,
    titleLines,
    nameFontSize,
    nameLineHeightMm,
    subtitleLines,
    subtitleFontSize,
    subtitleLineHeightMm,
    gapTitleToSubtitleMm,
    priceText,
    hasPrice,
    priceFontSizePt,
    priceCapHeightMm,
    logoWidthMm,
    logoHeightMm,
    gapBetweenLogoAndPrice,
  };
}

export async function exportPriceTagsToPDF(
  wines: WineItem[],
  options: PriceTagExportOptions = {}
): Promise<void> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const logoAsset = await loadHermelindaLogoPng();
  const logoAspect = logoAsset?.aspectRatio ?? 0.65;

  const PAGE_WIDTH = 210;
  const PAGE_HEIGHT = 297;
  const PAGE_MARGIN_X = 10;
  const PAGE_MARGIN_Y = 10;
  const USABLE_WIDTH = PAGE_WIDTH - PAGE_MARGIN_X * 2; // 190 mm (fits 2x 8cm tags + 0.5cm gap = 165mm)
  const USABLE_HEIGHT = PAGE_HEIGHT - PAGE_MARGIN_Y * 2; // 277 mm
  const GAP_X = 5; // 0.5 cm horizontal margin between tags
  const GAP_Y = 5; // 0.5 cm vertical margin between tags

  const specs = expandPriceTagSpecs(wines, options);
  const measuredTags = specs.map((spec) =>
    measureAdaptivePriceTag(doc, spec, logoAspect)
  );

  // Pack measured tags into rows respecting GAP_X = 5 mm and USABLE_WIDTH
  interface TagRow {
    tags: AdaptiveTagLayout[];
    maxHeight: number;
  }
  const rows: TagRow[] = [];
  let currentRow: AdaptiveTagLayout[] = [];
  let currentRowWidth = 0;

  for (const tag of measuredTags) {
    const neededWidth =
      currentRow.length === 0 ? tag.width : currentRowWidth + GAP_X + tag.width;
    if (currentRow.length > 0 && neededWidth > USABLE_WIDTH) {
      rows.push({
        tags: currentRow,
        maxHeight: Math.max(...currentRow.map((t) => t.height)),
      });
      currentRow = [tag];
      currentRowWidth = tag.width;
    } else {
      currentRow.push(tag);
      currentRowWidth = neededWidth;
    }
  }
  if (currentRow.length > 0) {
    rows.push({
      tags: currentRow,
      maxHeight: Math.max(...currentRow.map((t) => t.height)),
    });
  }

  let cursorY = PAGE_MARGIN_Y;
  let isFirstRowOnPage = true;

  for (const row of rows) {
    const neededY = isFirstRowOnPage
      ? row.maxHeight
      : cursorY - PAGE_MARGIN_Y + GAP_Y + row.maxHeight;

    if (!isFirstRowOnPage && neededY > USABLE_HEIGHT) {
      doc.addPage("a4", "portrait");
      cursorY = PAGE_MARGIN_Y;
      isFirstRowOnPage = true;
    } else if (!isFirstRowOnPage) {
      cursorY += GAP_Y;
    }

    let cursorX = PAGE_MARGIN_X;

    for (const tag of row.tags) {
      const x = cursorX;
      const y = cursorY;

      // White card background + crisp cut border
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(60, 54, 49);
      doc.setLineWidth(0.25);
      doc.rect(x, y, tag.width, tag.height, "FD");

      // Top section: Product name centered (+ optional included variants subtitle)
      const totalTitleHeight = tag.titleLines.length * tag.nameLineHeightMm;
      const totalSubtitleHeight =
        tag.subtitleLines.length > 0
          ? tag.gapTitleToSubtitleMm + tag.subtitleLines.length * tag.subtitleLineHeightMm
          : 0;
      const totalBlockHeight = totalTitleHeight + totalSubtitleHeight;
      const blockTopY = y + (tag.topZoneHeight - totalBlockHeight) / 2;

      doc.setTextColor(23, 20, 18);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(tag.nameFontSize);

      const firstTitleBaseline = blockTopY + tag.nameFontSize * 0.31;
      tag.titleLines.forEach((line, lineIdx) => {
        doc.text(
          line,
          x + tag.width / 2,
          firstTitleBaseline + lineIdx * tag.nameLineHeightMm,
          { align: "center" }
        );
      });

      if (tag.subtitleLines.length > 0) {
        doc.setTextColor(78, 70, 64);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(tag.subtitleFontSize);
        const firstSubBaseline =
          blockTopY +
          totalTitleHeight +
          tag.gapTitleToSubtitleMm +
          tag.subtitleFontSize * 0.31;
        tag.subtitleLines.forEach((line, lineIdx) => {
          doc.text(
            line,
            x + tag.width / 2,
            firstSubBaseline + lineIdx * tag.subtitleLineHeightMm,
            { align: "center" }
          );
        });
      }

      // Horizontal divider line
      const dividerY = y + tag.topZoneHeight;
      doc.setDrawColor(23, 20, 18);
      doc.setLineWidth(0.4);
      doc.line(x + tag.padX, dividerY, x + tag.width - tag.padX, dividerY);

      // Bottom section: Hermelinda H logo (left) + Bold Unit Price matching logo height (right)
      const bottomCenterY = dividerY + tag.bottomZoneHeight / 2;
      const logoX = x + tag.padX;
      const logoY = bottomCenterY - tag.logoHeightMm / 2;

      if (logoAsset) {
        doc.addImage(
          logoAsset.dataUrl,
          "PNG",
          logoX,
          logoY,
          tag.logoWidthMm,
          tag.logoHeightMm,
          "hermelinda-logo"
        );
      }

      const priceAreaLeft = logoX + tag.logoWidthMm + tag.gapBetweenLogoAndPrice;
      const priceAreaRight = x + tag.width - tag.padX;
      const priceCenterX = (priceAreaLeft + priceAreaRight) / 2;
      const priceBaselineY = bottomCenterY + tag.priceCapHeightMm / 2;

      doc.setFont("helvetica", "bold");
      doc.setFontSize(tag.priceFontSizePt);
      doc.setTextColor(
        tag.hasPrice ? 23 : 110,
        tag.hasPrice ? 20 : 101,
        tag.hasPrice ? 18 : 95
      );
      doc.text(tag.priceText, priceCenterX, priceBaselineY, { align: "center" });

      cursorX += tag.width + GAP_X;
    }

    cursorY += row.maxHeight;
    isFirstRowOnPage = false;
  }

  doc.save(`Hermelinda_Etiquetas_A4_${getDateSlug()}.pdf`);
}

export async function downloadMultiCategoryImportTemplate(): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CavaScan";
  workbook.created = new Date();

  const templateColumns: Array<Partial<ExcelJS.Column> & { header: string; key: string; width: number }> = [
    { header: "Nombre / Descripción *", key: "nombre", width: 34 },
    { header: "Marca / Bodega", key: "bodega", width: 22 },
    { header: "Rubro / Tipo *", key: "tipo", width: 18 },
    { header: "Varietal / Subtipo", key: "varietal", width: 20 },
    { header: "Presentación / Volumen", key: "volumen", width: 18 },
    { header: "Unidades por Caja", key: "unidadesPorCaja", width: 16 },
    { header: "Código de Barras (EAN)", key: "codigoBarra", width: 22 },
    { header: "Código Interno / SKU", key: "codigoProveedor", width: 18 },
    { header: "Stock Actual", key: "cantidad", width: 14 },
    { header: "Costo Unitario (ARS)", key: "costo", width: 19 },
    { header: "Costo Caja (ARS)", key: "costoCaja", width: 18 },
    { header: "Precio Minorista (ARS)", key: "precio", width: 21 },
    { header: "Precio Mayorista (ARS)", key: "precioMayorista", width: 21 },
    { header: "Precio Sugerido", key: "precioSugeridoBodega", width: 17 },
    { header: "Año / Cosecha", key: "cosecha", width: 13 },
    { header: "Región / Origen", key: "region", width: 20 },
    { header: "Notas", key: "notas", width: 30 },
  ];

  // Sheet 1: Clean ready-to-fill data sheet
  const articlesSheet = workbook.addWorksheet("Artículos", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  articlesSheet.columns = templateColumns;
  articlesSheet.autoFilter = "A1:Q1";

  const headerRow = articlesSheet.getRow(1);
  headerRow.height = 28;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10.5 };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF7A1C2E" },
    };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    cell.border = {
      bottom: { style: "medium", color: { argb: "FFE6DFD5" } },
    };
  });

  // Format columns so EAN/SKU never convert to scientific notation and numbers display cleanly
  articlesSheet.getColumn("codigoBarra").numFmt = "@";
  articlesSheet.getColumn("codigoProveedor").numFmt = "@";
  articlesSheet.getColumn("cosecha").numFmt = "@";
  articlesSheet.getColumn("unidadesPorCaja").numFmt = "0";
  articlesSheet.getColumn("cantidad").numFmt = "#,##0";
  articlesSheet.getColumn("costo").numFmt = "#,##0";
  articlesSheet.getColumn("costoCaja").numFmt = "#,##0";
  articlesSheet.getColumn("precio").numFmt = "#,##0";
  articlesSheet.getColumn("precioMayorista").numFmt = "#,##0";
  articlesSheet.getColumn("precioSugeridoBodega").numFmt = "#,##0";

  // Pre-seed empty row validation across 2,000 rows referencing Guía y Columnas!$E$2:$E$<N>
  const categoryListLastRow = 1 + WINE_CATEGORIES.length;
  const categoryFormula = `'Guía y Columnas'!$E$2:$E$${categoryListLastRow}`;
  for (let rowIdx = 2; rowIdx <= 2001; rowIdx++) {
    articlesSheet.getCell(`C${rowIdx}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: [categoryFormula],
      showErrorMessage: false,
    };
  }

  // Sheet 2: Realistic multi-category sample rows (never imported automatically unless chosen)
  const examplesSheet = workbook.addWorksheet("Ejemplos Multi-Rubro", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  examplesSheet.columns = templateColumns;
  const exHeader = examplesSheet.getRow(1);
  exHeader.height = 26;
  exHeader.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF5C1523" },
    };
    cell.alignment = { vertical: "middle", horizontal: "left" };
  });

  const sampleRows = [
    {
      nombre: "DV Catena Malbec - Malbec",
      bodega: "Catena Zapata",
      tipo: "Tinto",
      varietal: "Malbec",
      volumen: "750 ml",
      unidadesPorCaja: 6,
      codigoBarra: "7794450001234",
      codigoProveedor: "CAT-001",
      cantidad: 24,
      costo: 16500,
      costoCaja: 99000,
      precio: 24900,
      precioMayorista: 21500,
      precioSugeridoBodega: 26500,
      cosecha: "2021",
      region: "Mendoza",
      notas: "Ejemplo vino tinto",
    },
    {
      nombre: "Chandon Extra Brut",
      bodega: "Chandon",
      tipo: "Espumante",
      varietal: "Chardonnay / Pinot Noir",
      volumen: "750 ml",
      unidadesPorCaja: 6,
      codigoBarra: "7790975000412",
      codigoProveedor: "CHA-012",
      cantidad: 18,
      costo: 11200,
      costoCaja: 67200,
      precio: 16900,
      precioMayorista: 14500,
      precioSugeridoBodega: "",
      cosecha: "NV",
      region: "Mendoza",
      notas: "Ejemplo espumante",
    },
    {
      nombre: "Cerveza Patagonia 24.7 IPA Pack x24",
      bodega: "Patagonia",
      tipo: "Cerveza",
      varietal: "Session IPA",
      volumen: "410 ml",
      unidadesPorCaja: 24,
      codigoBarra: "7792798010247",
      codigoProveedor: "PAT-247",
      cantidad: 48,
      costo: 1850,
      costoCaja: 44400,
      precio: 2900,
      precioMayorista: 2450,
      precioSugeridoBodega: "",
      cosecha: "",
      region: "Río Negro",
      notas: "Ejemplo cerveza por pack",
    },
    {
      nombre: "Beefeater London Dry Gin",
      bodega: "Beefeater",
      tipo: "Gin",
      varietal: "London Dry",
      volumen: "700 ml",
      unidadesPorCaja: 6,
      codigoBarra: "5000299223017",
      codigoProveedor: "GIN-BEE",
      cantidad: 12,
      costo: 21000,
      costoCaja: 126000,
      precio: 31500,
      precioMayorista: 27900,
      precioSugeridoBodega: "",
      cosecha: "",
      region: "Reino Unido",
      notas: "Ejemplo destilado",
    },
    {
      nombre: "Agua Tónica Paso de los Toros",
      bodega: "PepsiCo",
      tipo: "Gaseosas",
      varietal: "Tónica",
      volumen: "1.5 L",
      unidadesPorCaja: 6,
      codigoBarra: "7791813420150",
      codigoProveedor: "GAS-TON",
      cantidad: 30,
      costo: 1400,
      costoCaja: 8400,
      precio: 2300,
      precioMayorista: 1950,
      precioSugeridoBodega: "",
      cosecha: "",
      region: "Argentina",
      notas: "Ejemplo bebida sin alcohol",
    },
    {
      nombre: "Aceite de Oliva Extra Virgen Laur Blend",
      bodega: "Olivícola Laur",
      tipo: "Conservas",
      varietal: "Extra Virgen",
      volumen: "500 ml",
      unidadesPorCaja: 6,
      codigoBarra: "7798123400501",
      codigoProveedor: "DEL-OLV",
      cantidad: 15,
      costo: 12400,
      costoCaja: 74400,
      precio: 18500,
      precioMayorista: 15900,
      precioSugeridoBodega: "",
      cosecha: "",
      region: "Maipú, Mendoza",
      notas: "Ejemplo delicatessen / almacén",
    },
    {
      nombre: "Queso Provoleta Parrillero Estacionado",
      bodega: "Santa Rosa",
      tipo: "Quesos",
      varietal: "Provolone",
      volumen: "300 g",
      unidadesPorCaja: 10,
      codigoBarra: "7790742110300",
      codigoProveedor: "QUE-300",
      cantidad: 20,
      costo: 4200,
      costoCaja: 42000,
      precio: 6800,
      precioMayorista: 5700,
      precioSugeridoBodega: "",
      cosecha: "",
      region: "Argentina",
      notas: "Ejemplo fiambrería / quesos",
    },
    {
      nombre: "Caja Degustación Mix 6 Vinos",
      bodega: "Selección Propia",
      tipo: "Otro",
      varietal: "Combo Mix",
      volumen: "Unidad",
      unidadesPorCaja: 1,
      codigoBarra: "",
      codigoProveedor: "CMB-006",
      cantidad: 5,
      costo: 52000,
      costoCaja: 52000,
      precio: 79000,
      precioMayorista: 69000,
      precioSugeridoBodega: "",
      cosecha: "",
      region: "Mendoza",
      notas: "Ejemplo combo o artículo general",
    },
  ];

  sampleRows.forEach((rowData, idx) => {
    const r = examplesSheet.addRow(rowData);
    if (idx % 2 === 1) {
      r.eachCell((cell) => {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFFAF8F5" },
        };
      });
    }
  });
  examplesSheet.getColumn("codigoBarra").numFmt = "@";
  examplesSheet.getColumn("codigoProveedor").numFmt = "@";
  examplesSheet.getColumn("cosecha").numFmt = "@";

  // Sheet 3: Column guide & valid categories list
  const guideSheet = workbook.addWorksheet("Guía y Columnas", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  guideSheet.columns = [
    { header: "Columna en Plantilla", key: "col", width: 26 },
    { header: "Obligatoria", key: "req", width: 14 },
    { header: "Qué ingresar y sinónimos de otras Apps", key: "desc", width: 64 },
    { header: "Ejemplo", key: "ex", width: 22 },
    { header: "Rubros válidos (lista desplegable)", key: "cats", width: 24 },
  ];
  const guideHeader = guideSheet.getRow(1);
  guideHeader.height = 26;
  guideHeader.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF171412" },
    };
    cell.alignment = { vertical: "middle", horizontal: "left" };
  });

  const guideEntries: Array<[string, string, string, string]> = [
    ["Nombre / Descripción *", "Sí", "Nombre del artículo. Acepta: Nombre, Producto, Descripción, Artículo, Denominación, Detalle.", "DV Catena Malbec"],
    ["Marca / Bodega", "Opcional", "Bodega o fabricante. Acepta: Bodega, Marca, Productor, Fabricante.", "Catena Zapata"],
    ["Rubro / Tipo *", "Recomendada", "Elegí de la lista desplegable o escribí el rubro (si falta, CavaScan lo deduce). Acepta: Rubro, Tipo, Categoría, Familia.", "Tinto"],
    ["Varietal / Subtipo", "Opcional", "Cepa, estilo o variedad. Acepta: Varietal, Cepa, Estilo, Subtipo.", "Malbec"],
    ["Presentación / Volumen", "Opcional", "Tamaño (750 ml, 473 ml, 500 g, Unidad). Si es no-vino y falta, usa Unidad.", "750 ml"],
    ["Unidades por Caja", "Opcional", "Cantidad de unidades por bulto/caja. Acepta: UxB, Por Caja, Unidades por Caja.", "6"],
    ["Código de Barras (EAN)", "Opcional", "EAN-13 / EAN-8 en texto para evitar notación científica. Acepta: EAN, Barcode, UPC, GTIN.", "7794450001234"],
    ["Código Interno / SKU", "Opcional", "Código de tu sistema anterior (Maxirest, Tango, Dragonfish, etc.). Acepta: SKU, Código, PLU, Ref.", "CAT-001"],
    ["Stock Actual", "Opcional", "Cantidad disponible (0 marca Sin Stock). Acepta: Stock, Cantidad, Existencia, Saldo.", "24"],
    ["Costo Unitario (ARS)", "Opcional", "Costo neto unitario sin símbolo $. Acepta: Costo, Compra, Neto, P. Costo.", "16500"],
    ["Costo Caja (ARS)", "Opcional", "Si no cargás costo unitario, CavaScan divide por Unidades por Caja.", "99000"],
    ["Precio Minorista (ARS)", "Opcional", "Precio de venta al público. Acepta: Precio, Venta, Minorista, Público, Contado.", "24900"],
    ["Precio Mayorista (ARS)", "Opcional", "Precio de lista mayorista/distribución. Acepta: Mayorista, Lista 2, Distribución.", "21500"],
    ["Precio Sugerido", "Opcional", "PVP sugerido de bodega/marca. Acepta: Sugerido, PVP, Lista.", "26500"],
    ["Año / Cosecha", "Opcional", "Añada del vino (o dejar vacío para otros rubros).", "2021"],
    ["Región / Origen", "Opcional", "Provincia, valle o país de origen.", "Mendoza"],
    ["Notas", "Opcional", "Observaciones internas de reposición o ubicación en local.", "Góndola A"],
    ["Consejo 1.000+ artículos", "Info", "Podés pegar hasta 5.000 filas directo en la hoja 'Artículos' y usar Guardado Masivo Rápido (sin buscar fotos/precios web).", "Carga < 5 seg"],
    ["Exportación desde otro sistema", "Info", "No hace falta renombrar columnas exactas si ya tenés un Excel/CSV de Tango, Maxirest o Tiendanube: subilo directo.", "Autodetección"],
  ];

  const totalGuideRows = Math.max(guideEntries.length, WINE_CATEGORIES.length);
  for (let i = 0; i < totalGuideRows; i++) {
    const g = guideEntries[i];
    const cat = WINE_CATEGORIES[i] ?? "";
    const row = guideSheet.addRow({
      col: g ? g[0] : "",
      req: g ? g[1] : "",
      desc: g ? g[2] : "",
      ex: g ? g[3] : "",
      cats: cat,
    });
    row.getCell("desc").alignment = { wrapText: true, vertical: "top" };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `CavaScan_Plantilla_Importacion_MultiRubro_${getDateSlug()}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function exportSkippedImportRowsCsv(
  rows: Array<{ nombre: string; motivo: string }>,
  sourceFileName?: string
): void {
  const escapeCsvCell = (value: string) => {
    const clean = String(value ?? "").replace(/\r?\n/g, " ");
    if (clean.includes(";") || clean.includes('"')) {
      return `"${clean.replace(/"/g, '""')}"`;
    }
    return clean;
  };
  const header = "Articulo;Motivo";
  const lines = rows.map(
    (r) => `${escapeCsvCell(r.nombre)};${escapeCsvCell(r.motivo)}`
  );
  const csvContent = `\uFEFF${[header, ...lines].join("\r\n")}`;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const baseSlug = (sourceFileName || "importacion")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .slice(0, 32);
  const link = document.createElement("a");
  link.href = url;
  link.download = `CavaScan_Filas_Omitidas_${baseSlug}_${getDateSlug()}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
