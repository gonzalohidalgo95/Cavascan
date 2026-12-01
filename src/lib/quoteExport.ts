import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { PosTicketTemplate } from "../types/wine";
import {
  formatQuoteNumber,
  getEffectiveQuoteStatus,
  type QuoteRecord,
} from "../types/quotes";
import type { SerialPortLike } from "./barcodeUtils";
import { uint8ArrayToBase64 } from "./posPrinter";
import { normalizeWhatsAppPhone, triggerBlobDownload } from "./receiptShare";
import { formatARS } from "./storage";

function toAsciiThermal(str: string): string {
  return (str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, " ");
}

function padTwoCols(left: string, right: string, width: number): string {
  const cleanL = toAsciiThermal(left).trim();
  const cleanR = toAsciiThermal(right).trim();
  const space = width - cleanL.length - cleanR.length;
  if (space >= 1) {
    return `${cleanL}${" ".repeat(space)}${cleanR}`;
  }
  const maxLeft = Math.max(4, width - cleanR.length - 1);
  return `${cleanL.slice(0, maxLeft)} ${cleanR}`;
}

function wrapLine(text: string, width: number): string[] {
  const clean = toAsciiThermal(text).trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= width) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function formatIsoDateAr(isoDate: string): string {
  const clean = (isoDate || "").trim();
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return clean || "—";
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function buildQuotePdfFileName(quote: QuoteRecord): string {
  return `presupuesto-${formatQuoteNumber(quote.quoteNumber)}.pdf`;
}

export function generateQuoteA4PdfBlob(
  quote: QuoteRecord,
  tpl: PosTicketTemplate
): Blob {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const effectiveStatus = getEffectiveQuoteStatus(quote);

  // Header band
  doc.setFillColor(122, 28, 46);
  doc.rect(0, 0, pageWidth, 4, "F");

  let y = 14;

  // Store Info (left)
  doc.setTextColor(23, 20, 18);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  const storeTitle = tpl.storeTitle.trim() || "Vinoteca & Almacén";
  doc.text(storeTitle, marginX, y);
  y += 5.5;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(102, 92, 85);
  if (tpl.storeSubtitle.trim()) {
    doc.text(tpl.storeSubtitle.trim(), marginX, y);
    y += 4.5;
  }
  if (tpl.address.trim()) {
    doc.text(tpl.address.trim(), marginX, y);
    y += 4.2;
  }
  const contactParts = [
    tpl.phone.trim() ? `Tel: ${tpl.phone.trim()}` : "",
    tpl.cuitOrSocial.trim() ? tpl.cuitOrSocial.trim() : "",
  ].filter(Boolean);
  if (contactParts.length > 0) {
    doc.text(contactParts.join("  ·  "), marginX, y);
    y += 4.2;
  }

  // Quote Title Box (right)
  const boxW = 72;
  const boxX = pageWidth - marginX - boxW;
  const boxY = 10;
  doc.setDrawColor(230, 223, 213);
  doc.setFillColor(250, 248, 245);
  doc.roundedRect(boxX, boxY, boxW, 27, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(122, 28, 46);
  doc.text("PRESUPUESTO", boxX + boxW / 2, boxY + 6.5, { align: "center" });

  doc.setFontSize(11);
  doc.setTextColor(23, 20, 18);
  doc.text(formatQuoteNumber(quote.quoteNumber), boxX + boxW / 2, boxY + 12.2, {
    align: "center",
  });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(102, 92, 85);
  doc.text(`Emisión: ${formatIsoDateAr(quote.issueDate)}`, boxX + 4, boxY + 18);
  doc.text(`Válido hasta: ${formatIsoDateAr(quote.validUntil)}`, boxX + 4, boxY + 22.5);

  doc.setFontSize(7.2);
  doc.setTextColor(130, 120, 112);
  doc.text("DOCUMENTO NO VÁLIDO COMO FACTURA", boxX + boxW / 2, boxY + 26, {
    align: "center",
  });

  y = Math.max(y + 4, boxY + 32);

  // Status badge notice if expired / cancelled / invoiced
  if (effectiveStatus === "expired" || effectiveStatus === "cancelled" || effectiveStatus === "invoiced") {
    const statusBannerText =
      effectiveStatus === "expired"
        ? "PRESUPUESTO VENCIDO — SUJETO A REVALIDACIÓN DE PRECIOS"
        : effectiveStatus === "cancelled"
          ? "PRESUPUESTO ANULADO"
          : `PRESUPUESTO FACTURADO${quote.posTicketNumber ? ` · TICKET #${String(quote.posTicketNumber).padStart(5, "0")}` : ""}`;
    doc.setFillColor(effectiveStatus === "invoiced" ? 236 : 254, effectiveStatus === "invoiced" ? 253 : 242, effectiveStatus === "invoiced" ? 245 : 242);
    doc.setDrawColor(effectiveStatus === "invoiced" ? 167 : 254, effectiveStatus === "invoiced" ? 243 : 202, effectiveStatus === "invoiced" ? 208 : 202);
    doc.roundedRect(marginX, y, contentWidth, 7, 1.5, 1.5, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(effectiveStatus === "invoiced" ? 6 : 153, effectiveStatus === "invoiced" ? 95 : 27, effectiveStatus === "invoiced" ? 70 : 27);
    doc.text(statusBannerText, pageWidth / 2, y + 4.7, { align: "center" });
    y += 10;
  }

  // Customer info box
  doc.setDrawColor(230, 223, 213);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(marginX, y, contentWidth, 21, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(122, 28, 46);
  doc.text("DESTINATARIO", marginX + 4, y + 5.2);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(23, 20, 18);
  const recipientTitle =
    quote.customerType === "final_consumer"
      ? quote.customerName && quote.customerName !== "Consumidor Final"
        ? `Consumidor Final — ${quote.customerName}`
        : "Consumidor Final"
      : quote.customerName;
  doc.text(recipientTitle, marginX + 4, y + 10.6);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.8);
  doc.setTextColor(92, 83, 76);
  const line1Parts = [
    quote.customerTaxId?.trim() ? `CUIT / DNI: ${quote.customerTaxId.trim()}` : "",
    quote.customerPhone?.trim() ? `Tel: ${quote.customerPhone.trim()}` : "",
    quote.customerEmail?.trim() ? quote.customerEmail.trim() : "",
  ].filter(Boolean);
  doc.text(line1Parts.join("  ·  ") || "Condición: Contado / A convenir", marginX + 4, y + 15.6);

  if (quote.customerAddress?.trim()) {
    doc.text(`Domicilio: ${quote.customerAddress.trim()}`, marginX + 4, y + 19.6);
  }

  // Price tier on right side of customer box
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(102, 92, 85);
  doc.text(
    `Lista: ${quote.priceTier === "wholesale" ? "Mayorista" : "Minorista"}`,
    pageWidth - marginX - 4,
    y + 10.6,
    { align: "right" }
  );

  y += 26;

  // Table rows
  const tableRows = quote.items.map((item) => {
    const descParts = [
      item.variantLabel ? `${item.nombre} (${item.variantLabel})` : item.nombre,
    ];
    if (item.codigoBarra) {
      descParts.push(`Cód: ${item.codigoBarra}`);
    }
    if (item.comboComponents && item.comboComponents.length > 0) {
      descParts.push(
        `Incluye: ${item.comboComponents
          .map((c) => `${c.qty * item.qty}x ${c.nombre}${c.variantLabel ? ` (${c.variantLabel})` : ""}`)
          .join(", ")}`
      );
    } else if (item.promoName) {
      descParts.push(`Promo: ${item.promoName}`);
    }
    const dtoStr =
      item.discountAmount && item.discountAmount > 0
        ? item.discountType === "percent" && item.discountValue
          ? `-${item.discountValue}%`
          : `-${formatARS(item.discountAmount)}`
        : "—";

    return [
      String(item.qty),
      descParts.join("\n"),
      formatARS(item.unitPrice),
      dtoStr,
      formatARS(item.lineTotal),
    ];
  });

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [["Cant.", "Artículo / Detalle", "P. Unit.", "Dto.", "Subtotal"]],
    body: tableRows,
    styles: {
      font: "helvetica",
      fontSize: 9,
      cellPadding: { top: 2.6, right: 2.8, bottom: 2.6, left: 2.8 },
      textColor: [23, 20, 18],
      lineColor: [232, 226, 217],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [122, 28, 46],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.5,
    },
    alternateRowStyles: {
      fillColor: [250, 248, 245],
    },
    columnStyles: {
      0: { halign: "center", cellWidth: 15 },
      1: { halign: "left" },
      2: { halign: "right", cellWidth: 28 },
      3: { halign: "right", cellWidth: 22 },
      4: { halign: "right", cellWidth: 30, fontStyle: "bold" },
    },
  });

  const finalY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
      ?.finalY ?? y + 30;
  let summaryY = finalY + 6;

  if (summaryY > pageHeight - 48) {
    doc.addPage();
    summaryY = 18;
  }

  // Totals block (right aligned)
  const totalsW = 76;
  const totalsX = pageWidth - marginX - totalsW;
  const hasAdj = quote.adjustmentAmount !== 0;
  const totalsBoxH = hasAdj ? 26 : 16;

  doc.setDrawColor(230, 223, 213);
  doc.setFillColor(250, 248, 245);
  doc.roundedRect(totalsX, summaryY, totalsW, totalsBoxH, 2, 2, "FD");

  let ty = summaryY + 6;
  if (hasAdj) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(92, 83, 76);
    doc.text("Subtotal", totalsX + 4, ty);
    doc.text(formatARS(quote.subtotal), totalsX + totalsW - 4, ty, {
      align: "right",
    });
    ty += 5.5;

    const adjLabel =
      quote.adjustmentLabel.trim() ||
      (quote.adjustmentAmount < 0 ? "Descuento general" : "Recargo");
    const sign = quote.adjustmentAmount > 0 ? "+" : "-";
    doc.text(adjLabel, totalsX + 4, ty);
    doc.text(
      `${sign}${formatARS(Math.abs(quote.adjustmentAmount))}`,
      totalsX + totalsW - 4,
      ty,
      { align: "right" }
    );
    ty += 6.5;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12.5);
  doc.setTextColor(122, 28, 46);
  doc.text("TOTAL", totalsX + 4, ty + 1.5);
  doc.setTextColor(23, 20, 18);
  doc.text(formatARS(quote.total), totalsX + totalsW - 4, ty + 1.5, {
    align: "right",
  });

  // Customer observations (left side next to or below totals)
  if (quote.customerNotes.trim()) {
    const notesW = contentWidth - totalsW - 8;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(122, 28, 46);
    doc.text("Observaciones", marginX, summaryY + 5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.8);
    doc.setTextColor(74, 66, 60);
    const wrappedNotes = doc.splitTextToSize(quote.customerNotes.trim(), notesW);
    doc.text(wrappedNotes.slice(0, 6), marginX, summaryY + 10);
  }

  // Footer
  doc.setDrawColor(230, 223, 213);
  doc.line(marginX, pageHeight - 18, pageWidth - marginX, pageHeight - 18);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(115, 105, 98);
  const footerMsg =
    tpl.footerLine1.trim() ||
    "Presupuesto sujeto a disponibilidad de stock al momento de facturar en Caja POS.";
  doc.text(
    `${footerMsg} · Válido hasta ${formatIsoDateAr(quote.validUntil)} · Documento no válido como factura`,
    pageWidth / 2,
    pageHeight - 12.5,
    { align: "center" }
  );

  return doc.output("blob");
}

export function downloadQuoteA4Pdf(
  quote: QuoteRecord,
  tpl: PosTicketTemplate
): void {
  const blob = generateQuoteA4PdfBlob(quote, tpl);
  triggerBlobDownload(blob, buildQuotePdfFileName(quote));
}

export function buildQuotePlainText(
  quote: QuoteRecord,
  tpl: PosTicketTemplate
): string {
  const cols = tpl.paperWidthMm === 58 ? 32 : 48;
  const hr = "-".repeat(cols);
  const lines: string[] = [];

  if (tpl.storeTitle.trim()) lines.push(...wrapLine(tpl.storeTitle, cols));
  if (tpl.storeSubtitle.trim()) lines.push(...wrapLine(tpl.storeSubtitle, cols));
  if (tpl.address.trim()) lines.push(...wrapLine(tpl.address, cols));
  if (tpl.phone.trim()) lines.push(...wrapLine(`Tel: ${tpl.phone}`, cols));
  if (tpl.cuitOrSocial.trim()) lines.push(...wrapLine(tpl.cuitOrSocial, cols));

  lines.push(hr);
  lines.push("PRESUPUESTO COMERCIAL");
  lines.push("DOCUMENTO NO VALIDO COMO FACTURA");
  lines.push(hr);

  lines.push(
    padTwoCols(
      formatQuoteNumber(quote.quoteNumber),
      formatIsoDateAr(quote.issueDate),
      cols
    )
  );
  lines.push(
    padTwoCols("Valido hasta", formatIsoDateAr(quote.validUntil), cols)
  );
  lines.push(
    padTwoCols(
      "Lista",
      quote.priceTier === "wholesale" ? "Mayorista" : "Minorista",
      cols
    )
  );
  const customerLabel =
    quote.customerType === "final_consumer"
      ? quote.customerName && quote.customerName !== "Consumidor Final"
        ? `Consumidor Final (${quote.customerName})`
        : "Consumidor Final"
      : quote.customerName;
  lines.push(...wrapLine(`Cliente: ${customerLabel}`, cols));
  if (quote.customerTaxId?.trim()) {
    lines.push(...wrapLine(`CUIT/DNI: ${quote.customerTaxId}`, cols));
  }

  lines.push(hr);
  for (const item of quote.items) {
    const label = item.variantLabel
      ? `${item.nombre} (${item.variantLabel})`
      : item.nombre;
    lines.push(...wrapLine(label, cols));
    lines.push(
      padTwoCols(
        `  ${item.qty} x ${formatARS(item.unitPrice)}`,
        formatARS(item.lineTotal),
        cols
      )
    );
    if (item.discountAmount && item.discountAmount > 0) {
      lines.push(`  Dto: -${formatARS(item.discountAmount)}`);
    }
  }

  lines.push(hr);
  if (quote.adjustmentAmount !== 0) {
    lines.push(padTwoCols("Subtotal", formatARS(quote.subtotal), cols));
    const adjLabel =
      quote.adjustmentLabel.trim() ||
      (quote.adjustmentAmount < 0 ? "Descuento" : "Recargo");
    const sign = quote.adjustmentAmount > 0 ? "+" : "-";
    lines.push(
      padTwoCols(
        adjLabel,
        `${sign}${formatARS(Math.abs(quote.adjustmentAmount))}`,
        cols
      )
    );
  }
  lines.push(padTwoCols("TOTAL PRESUPUESTADO", formatARS(quote.total), cols));

  if (quote.customerNotes.trim()) {
    lines.push(hr);
    lines.push(...wrapLine(`Obs: ${quote.customerNotes}`, cols));
  }

  lines.push(hr);
  lines.push(
    ...wrapLine(
      "Los precios y stock quedan sujetos a confirmacion al facturar en caja.",
      cols
    )
  );
  return lines.join("\n");
}

export function buildEscPosQuoteBytes(
  quote: QuoteRecord,
  tpl: PosTicketTemplate
): Uint8Array {
  const cols = tpl.paperWidthMm === 58 ? 32 : 48;
  const hr = "-".repeat(cols);
  const encoder = new TextEncoder();
  const chunks: number[] = [];

  const pushBytes = (...bytes: number[]) => {
    for (const b of bytes) chunks.push(b);
  };
  const pushTextLine = (txt: string) => {
    const encoded = encoder.encode(`${toAsciiThermal(txt)}\n`);
    for (const b of encoded) chunks.push(b);
  };

  pushBytes(0x1b, 0x40);
  pushBytes(0x1b, 0x61, 0x01);

  if (tpl.storeTitle.trim()) {
    pushBytes(0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01);
    for (const l of wrapLine(tpl.storeTitle, cols)) pushTextLine(l);
    pushBytes(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);
  }
  if (tpl.storeSubtitle.trim()) {
    for (const l of wrapLine(tpl.storeSubtitle, cols)) pushTextLine(l);
  }
  if (tpl.address.trim()) {
    for (const l of wrapLine(tpl.address, cols)) pushTextLine(l);
  }
  if (tpl.phone.trim()) {
    for (const l of wrapLine(`Tel: ${tpl.phone}`, cols)) pushTextLine(l);
  }
  if (tpl.cuitOrSocial.trim()) {
    for (const l of wrapLine(tpl.cuitOrSocial, cols)) pushTextLine(l);
  }

  pushTextLine(hr);
  pushBytes(0x1b, 0x45, 0x01);
  pushTextLine("PRESUPUESTO");
  pushTextLine("NO VALIDO COMO FACTURA");
  pushBytes(0x1b, 0x45, 0x00);
  pushTextLine(hr);

  pushBytes(0x1b, 0x61, 0x00);
  pushTextLine(
    padTwoCols(
      formatQuoteNumber(quote.quoteNumber),
      formatIsoDateAr(quote.issueDate),
      cols
    )
  );
  pushTextLine(
    padTwoCols("Valido hasta", formatIsoDateAr(quote.validUntil), cols)
  );
  pushTextLine(
    padTwoCols(
      "Lista",
      quote.priceTier === "wholesale" ? "Mayorista" : "Minorista",
      cols
    )
  );
  const customerLabel =
    quote.customerType === "final_consumer"
      ? quote.customerName && quote.customerName !== "Consumidor Final"
        ? `Consumidor Final (${quote.customerName})`
        : "Consumidor Final"
      : quote.customerName;
  for (const l of wrapLine(`Cliente: ${customerLabel}`, cols)) pushTextLine(l);
  if (quote.customerTaxId?.trim()) {
    for (const l of wrapLine(`CUIT/DNI: ${quote.customerTaxId}`, cols)) {
      pushTextLine(l);
    }
  }

  pushTextLine(hr);
  for (const item of quote.items) {
    const label = item.variantLabel
      ? `${item.nombre} (${item.variantLabel})`
      : item.nombre;
    for (const l of wrapLine(label, cols)) pushTextLine(l);
    if (item.comboComponents && item.comboComponents.length > 0) {
      for (const comp of item.comboComponents) {
        for (const l of wrapLine(
          `  - ${comp.qty * item.qty}x ${comp.nombre}${comp.variantLabel ? ` (${comp.variantLabel})` : ""}`,
          cols
        )) {
          pushTextLine(l);
        }
      }
    }
    pushTextLine(
      padTwoCols(
        `  ${item.qty} x ${formatARS(item.unitPrice)}`,
        formatARS(item.lineTotal),
        cols
      )
    );
    if (item.discountAmount && item.discountAmount > 0) {
      pushTextLine(`  Dto: -${formatARS(item.discountAmount)}`);
    }
  }

  pushTextLine(hr);
  if (quote.adjustmentAmount !== 0) {
    pushTextLine(padTwoCols("Subtotal", formatARS(quote.subtotal), cols));
    const adjLabel =
      quote.adjustmentLabel.trim() ||
      (quote.adjustmentAmount < 0 ? "Descuento" : "Recargo");
    const sign = quote.adjustmentAmount > 0 ? "+" : "-";
    pushTextLine(
      padTwoCols(
        adjLabel,
        `${sign}${formatARS(Math.abs(quote.adjustmentAmount))}`,
        cols
      )
    );
  }

  pushBytes(0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01);
  pushTextLine(padTwoCols("TOTAL", formatARS(quote.total), cols));
  pushBytes(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);

  if (quote.customerNotes.trim()) {
    pushTextLine(hr);
    for (const l of wrapLine(`Obs: ${quote.customerNotes}`, cols)) {
      pushTextLine(l);
    }
  }

  pushBytes(0x1b, 0x61, 0x01);
  pushTextLine(hr);
  for (const l of wrapLine(
    "No reserva stock hasta confirmar compra en caja.",
    cols
  )) {
    pushTextLine(l);
  }

  pushBytes(0x1b, 0x64, 0x04);
  if (tpl.autoCut) {
    pushBytes(0x1d, 0x56, 0x42, 0x00);
  }
  return new Uint8Array(chunks);
}

export async function printEscPosQuoteToSerial(
  port: SerialPortLike,
  quote: QuoteRecord,
  tpl: PosTicketTemplate
): Promise<void> {
  if (!port.writable) {
    throw new Error("El puerto USB/Serie de la impresora no está listo para escritura.");
  }
  const bytes = buildEscPosQuoteBytes(quote, tpl);
  const writer = port.writable.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

export async function printQuoteToNetworkEndpoint(
  endpoint: string,
  quote: QuoteRecord,
  tpl: PosTicketTemplate,
  timeoutMs = 4000
): Promise<{ ok: boolean; message?: string }> {
  const cleanEndpoint = endpoint.trim();
  if (!cleanEndpoint) {
    throw new Error("No se especificó la dirección IP o endpoint de red de la impresora.");
  }
  const rawBytes = buildEscPosQuoteBytes(quote, tpl);
  const base64Bytes = uint8ArrayToBase64(rawBytes);
  const plainText = buildQuotePlainText(quote, tpl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(cleanEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "print_quote",
        quoteNumber: quote.quoteNumber,
        paperWidthMm: tpl.paperWidthMm,
        total: quote.total,
        plainText,
        escPosBase64: base64Bytes,
        quote,
        timestamp: new Date().toISOString(),
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(
        `La impresora de red respondió con error (${res.status}): ${errText || res.statusText}`
      );
    }
    return {
      ok: true,
      message: `Presupuesto ${formatQuoteNumber(quote.quoteNumber)} impreso por red/IP.`,
    };
  } catch (err: unknown) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(
        `Tiempo de espera agotado (${timeoutMs / 1000}s) conectando a ${cleanEndpoint}.`
      );
    }
    throw err;
  }
}

export function buildQuoteWhatsAppText(
  quote: QuoteRecord,
  tpl: PosTicketTemplate
): string {
  const store = tpl.storeTitle.trim() || "nuestro local";
  const num = formatQuoteNumber(quote.quoteNumber);
  const client =
    quote.customerType === "final_consumer"
      ? quote.customerName && quote.customerName !== "Consumidor Final"
        ? ` ${quote.customerName}`
        : ""
      : ` ${quote.customerName}`;
  const lines = [
    `Hola${client}, te compartimos tu *Presupuesto ${num}* de *${store}*`,
    `Fecha: ${formatIsoDateAr(quote.issueDate)} · Válido hasta: ${formatIsoDateAr(quote.validUntil)}`,
    `Lista: ${quote.priceTier === "wholesale" ? "Mayorista" : "Minorista"}`,
    "",
    ...quote.items.map(
      (i) =>
        `• ${i.qty}x ${i.nombre}${i.variantLabel ? ` (${i.variantLabel})` : ""} — ${formatARS(i.lineTotal)}`
    ),
    "",
    `*TOTAL: ${formatARS(quote.total)}*`,
  ];
  if (quote.customerNotes.trim()) {
    lines.push(`Obs: ${quote.customerNotes.trim()}`);
  }
  lines.push("_Documento no válido como factura. Stock sujeto a confirmación al facturar._");
  return lines.join("\n");
}

export function buildQuoteWhatsAppUrl(
  quote: QuoteRecord,
  tpl: PosTicketTemplate
): string {
  const phone = normalizeWhatsAppPhone(quote.customerPhone || "");
  const text = encodeURIComponent(buildQuoteWhatsAppText(quote, tpl));
  return phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
}
