import {
  PURCHASE_TAX_PRESETS,
  type ImportedPurchaseDraftTax,
  type ScannedInvoiceItem,
  type ScannedInvoiceTax,
  type Supplier,
} from "../types/erp";
import type { WineItem } from "../types/wine";
import { normalizeBarcode } from "./barcodeUtils";
import { findStrictInventoryDuplicate, normalizeGlobalText } from "./globalCatalog";

export interface PreparedInvoicePage {
  id: string;
  label: string;
  dataUrl: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
  textHint?: string;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("No se pudo leer el archivo seleccionado."));
    reader.readAsDataURL(file);
  });
}

export function optimizeInvoiceImageDataUrl(
  dataUrl: string,
  maxDim = 1800
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export async function prepareInvoicePdfPages(
  file: File,
  maxPages = 8
): Promise<PreparedInvoicePage[]> {
  let loadingTask: { promise: Promise<any>; destroy: () => Promise<void> } | null = null;
  try {
    const [pdfjsLib, workerMod] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]);
    if (!pdfjsLib.GlobalWorkerOptions.workerSrc && workerMod?.default) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
    }
    const arrayBuffer = await file.arrayBuffer();
    loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
    const pdfDoc = await loadingTask.promise;
    try {
      const totalPages = Math.min(maxPages, pdfDoc.numPages);
      const pages: PreparedInvoicePage[] = [];

      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        const page = await pdfDoc.getPage(pageNum);
        const tc = await page.getTextContent();
        let lastY: number | null = null;
        const textLines: string[] = [];
        let currentLine: string[] = [];
        for (const item of tc.items as Array<{ str?: string; transform?: number[] }>) {
          const str = typeof item.str === "string" ? item.str : "";
          if (!str) continue;
          const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
            if (currentLine.length > 0) textLines.push(currentLine.join(" ").trim());
            currentLine = [str];
          } else {
            currentLine.push(str);
          }
          if (y !== null) lastY = y;
        }
        if (currentLine.length > 0) textLines.push(currentLine.join(" ").trim());
        const textHint = textLines.filter(Boolean).join("\n").slice(0, 6000);

        const baseViewport = page.getViewport({ scale: 1 });
        const maxBase = Math.max(baseViewport.width, baseViewport.height, 1);
        const scale = Math.min(2.6, Math.max(1.4, 1850 / maxBase));
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          page.cleanup();
          continue;
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({
          canvas,
          canvasContext: ctx,
          viewport,
          background: "#FFFFFF",
        }).promise;
        const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
        pages.push({
          id: `pdf_p_${pageNum}_${Date.now()}`,
          label: `${file.name} · Pág. ${pageNum}/${pdfDoc.numPages}`,
          dataUrl,
          mimeType: "image/jpeg",
          textHint,
        });
        page.cleanup();
        canvas.width = 0;
        canvas.height = 0;
      }

      return pages;
    } finally {
      await pdfDoc.cleanup().catch(() => {});
    }
  } catch (err) {
    console.warn("PDF render fallback to direct upload:", err);
    const dataUrl = await readFileAsDataUrl(file);
    return [
      {
        id: `pdf_raw_${Date.now()}`,
        label: file.name,
        dataUrl,
        mimeType: "application/pdf",
      },
    ];
  } finally {
    if (loadingTask) {
      await loadingTask.destroy().catch(() => {});
    }
  }
}

export function normalizeCuitDigits(cuit: string | undefined | null): string {
  return (cuit || "").replace(/\D/g, "");
}

export function matchSupplierFromInvoice(
  extracted: { name?: string; cuit?: string },
  suppliers: Supplier[]
): { supplier: Supplier | null; matchReason: "cuit" | "name" | "none" } {
  const cuitDigits = normalizeCuitDigits(extracted.cuit);
  if (cuitDigits.length >= 10) {
    const byCuit = suppliers.find(
      (s) => normalizeCuitDigits(s.cuit) === cuitDigits
    );
    if (byCuit) return { supplier: byCuit, matchReason: "cuit" };
  }

  const targetName = normalizeGlobalText(extracted.name);
  if (!targetName) return { supplier: null, matchReason: "none" };

  const stripLegalSuffixes = (txt: string) =>
    txt
      .replace(/\b(s\.?a\.?|s\.?r\.?l\.?|s\.?a\.?s\.?|sociedad anonima|distribuidora|bodega|vinedos)\b/g, "")
      .replace(/\s+/g, " ")
      .trim();

  const exact = suppliers.find((s) => normalizeGlobalText(s.name) === targetName);
  if (exact) return { supplier: exact, matchReason: "name" };

  const targetCore = stripLegalSuffixes(targetName);
  if (!targetCore) return { supplier: null, matchReason: "none" };

  let best: Supplier | null = null;
  let bestScore = 0;
  const targetTokens = new Set(targetCore.split(" ").filter((t) => t.length >= 2));

  for (const s of suppliers) {
    const sCore = stripLegalSuffixes(normalizeGlobalText(s.name));
    if (!sCore) continue;
    if (sCore === targetCore || sCore.includes(targetCore) || targetCore.includes(sCore)) {
      return { supplier: s, matchReason: "name" };
    }
    const sTokens = new Set(sCore.split(" ").filter((t) => t.length >= 2));
    if (sTokens.size === 0 || targetTokens.size === 0) continue;
    let common = 0;
    for (const t of targetTokens) {
      if (sTokens.has(t)) common++;
    }
    const union = new Set([...targetTokens, ...sTokens]).size;
    const score = union > 0 ? common / union : 0;
    if (score >= 0.6 && score > bestScore) {
      bestScore = score;
      best = s;
    }
  }

  return best
    ? { supplier: best, matchReason: "name" }
    : { supplier: null, matchReason: "none" };
}

export function matchWineFromInvoiceItem(
  item: ScannedInvoiceItem,
  wines: WineItem[]
): { wine: WineItem | null; matchReason: "barcode" | "exact_name" | "fuzzy_name" | "none" } {
  const bc = normalizeBarcode(item.codigoBarra || "");
  if (bc.length >= 6) {
    const byBc = wines.find((w) => {
      const unitBc = normalizeBarcode(w.codigoBarra || "");
      const boxBc = normalizeBarcode(w.codigoBarraCaja || "");
      return (unitBc && unitBc === bc) || (boxBc && boxBc === bc);
    });
    if (byBc) return { wine: byBc, matchReason: "barcode" };
  }

  const strict = findStrictInventoryDuplicate(
    {
      nombre: item.nombre,
      bodega: item.bodega,
      varietal: item.varietal,
      tipo: item.tipo,
      volumen: item.volumen,
      codigoBarra: item.codigoBarra,
    },
    wines
  );
  if (strict) return { wine: strict, matchReason: "exact_name" };

  // Soft fuzzy scoring for abbreviated invoice names (e.g. "C.Z. MALBEC 750")
  const candText = normalizeGlobalText(
    `${item.bodega} ${item.nombre} ${item.varietal}`
  );
  const candTokens = Array.from(
    new Set(
      candText
        .split(" ")
        .filter((t) => t.length >= 3 && !/^(vino|bodega|caja|bot|unid|pack|\d+ml)$/.test(t))
    )
  );
  if (candTokens.length < 2) return { wine: null, matchReason: "none" };

  let best: WineItem | null = null;
  let bestScore = 0;
  for (const w of wines) {
    const wText = normalizeGlobalText(`${w.bodega} ${w.nombre} ${w.varietal}`);
    const wTokens = new Set(
      wText
        .split(" ")
        .filter((t) => t.length >= 3 && !/^(vino|bodega|caja|bot|unid|pack|\d+ml)$/.test(t))
    );
    if (wTokens.size === 0) continue;
    let common = 0;
    for (const t of candTokens) {
      if (wTokens.has(t)) common++;
    }
    const overlapMin = common / Math.min(candTokens.length, wTokens.size);
    const union = new Set([...candTokens, ...wTokens]).size;
    const jaccard = union > 0 ? common / union : 0;
    const combinedScore = overlapMin * 0.55 + jaccard * 0.45;
    if (common >= 2 && combinedScore >= 0.62 && combinedScore > bestScore) {
      bestScore = combinedScore;
      best = w;
    }
  }

  return best
    ? { wine: best, matchReason: "fuzzy_name" }
    : { wine: null, matchReason: "none" };
}

export function mapScannedTaxesToDraft(
  scannedTaxes: ScannedInvoiceTax[]
): ImportedPurchaseDraftTax[] {
  const byPreset = new Map<string, ScannedInvoiceTax>();
  const customTaxes: ScannedInvoiceTax[] = [];

  for (const tx of scannedTaxes) {
    if (tx.presetId && PURCHASE_TAX_PRESETS.some((p) => p.id === tx.presetId)) {
      if (!byPreset.has(tx.presetId)) {
        byPreset.set(tx.presetId, tx);
      } else {
        customTaxes.push(tx);
      }
    } else {
      customTaxes.push(tx);
    }
  }

  const base: ImportedPurchaseDraftTax[] = PURCHASE_TAX_PRESETS.map((preset) => {
    const matched = byPreset.get(preset.id);
    if (matched) {
      return {
        id: preset.id,
        label: matched.label || preset.label,
        kind: matched.kind,
        rateOrAmount: matched.rateOrAmount,
        enabled: true,
      };
    }
    return {
      id: preset.id,
      label: preset.label,
      kind: preset.kind,
      rateOrAmount: preset.defaultRateOrAmount,
      enabled: false,
    };
  });

  customTaxes.forEach((tx, idx) => {
    base.push({
      id: `tax_scan_${Date.now()}_${idx}`,
      label: tx.label,
      kind: tx.kind,
      rateOrAmount: tx.rateOrAmount,
      enabled: true,
      isCustom: true,
    });
  });

  return base;
}
