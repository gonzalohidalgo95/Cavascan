import ExcelJS from "exceljs";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import QRCode from "qrcode";
import {
  formatCuitDisplay,
  getArcaCbteShortName,
  type ArcaConfig,
  type ArcaEmitterIvaCondition,
  type ArcaInvoiceRecord,
} from "../types/arca";
import type { PosTicketTemplate } from "../types/wine";
import type { SerialPortLike } from "./barcodeUtils";
import { uint8ArrayToBase64 } from "./posPrinter";
import { formatARS } from "./storage";

export function formatArcaEmitterIvaLabel(cond?: ArcaEmitterIvaCondition): string {
  switch (cond) {
    case "responsable_inscripto":
      return "IVA Responsable Inscripto";
    case "exento":
      return "IVA Sujeto Exento";
    default:
      return "Responsable Monotributo";
  }
}

export function formatArcaYyyymmdd(yyyymmdd: string): string {
  const clean = String(yyyymmdd || "").replace(/\D/g, "");
  if (clean.length !== 8) return yyyymmdd || "—";
  return `${clean.slice(6, 8)}/${clean.slice(4, 6)}/${clean.slice(0, 4)}`;
}

export async function generateArcaQrDataUrl(qrUrl: string): Promise<string> {
  if (!qrUrl) return "";
  try {
    return await QRCode.toDataURL(qrUrl, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#FFFFFF" },
    });
  } catch {
    return "";
  }
}

export function buildArcaReceiptFileName(
  invoice: ArcaInvoiceRecord,
  ext: "png" | "pdf",
  variant: "thermal" | "a4" = "thermal"
): string {
  const kind = invoice.isCreditNote ? "NC" : "Factura";
  const suffix = variant === "a4" ? "-A4" : "";
  return `${kind}-${invoice.cbteLetra}-${invoice.cbteFormatted}${suffix}.${ext}`;
}

export function buildArcaWhatsAppCaption(
  invoice: ArcaInvoiceRecord,
  arcaConfig: ArcaConfig | null,
  tpl: PosTicketTemplate
): string {
  const emitterName =
    arcaConfig?.razonSocial?.trim() || tpl.storeTitle.trim() || "nuestro comercio";
  const client =
    invoice.customerName && invoice.customerName !== "Consumidor Final"
      ? ` ${invoice.customerName}`
      : "";
  const docLabel = `${getArcaCbteShortName(invoice.cbteTipo)} ${invoice.cbteFormatted}`;
  return `Hola${client}, te enviamos tu ${docLabel} de ${emitterName} por ${formatARS(
    invoice.total
  )} (CAE: ${invoice.cae}).`;
}

function toAsciiThermal(text: string): string {
  return (text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, " ");
}

function padTwoCols(left: string, right: string, width: number): string {
  const cleanLeft = toAsciiThermal(left).trim();
  const cleanRight = toAsciiThermal(right).trim();
  if (cleanLeft.length + cleanRight.length + 1 <= width) {
    return `${cleanLeft}${" ".repeat(width - cleanLeft.length - cleanRight.length)}${cleanRight}`;
  }
  const maxLeft = Math.max(4, width - cleanRight.length - 1);
  return `${cleanLeft.slice(0, maxLeft)} ${cleanRight}`;
}

function wrapLine(text: string, width: number): string[] {
  const clean = toAsciiThermal(text).trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    if (!current) current = w.slice(0, width);
    else if (current.length + 1 + w.length <= width) current += ` ${w}`;
    else {
      lines.push(current);
      current = w.slice(0, width);
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function buildArcaReceiptPlainText(
  invoice: ArcaInvoiceRecord,
  arcaConfig: ArcaConfig | null,
  tpl: PosTicketTemplate
): string {
  const cols = tpl.paperWidthMm === 58 ? 32 : 48;
  const hr = "-".repeat(cols);
  const lines: string[] = [];

  const title = arcaConfig?.razonSocial?.trim() || tpl.storeTitle.trim() || "Comercio";
  const address = arcaConfig?.domicilioFiscal?.trim() || tpl.address.trim();
  const cuitDisp = arcaConfig?.cuit ? formatCuitDisplay(arcaConfig.cuit) : tpl.cuitOrSocial;

  lines.push(...wrapLine(title, cols));
  if (arcaConfig?.fantasiaName?.trim()) lines.push(...wrapLine(arcaConfig.fantasiaName, cols));
  if (cuitDisp) lines.push(...wrapLine(`CUIT: ${cuitDisp}`, cols));
  if (arcaConfig?.ingresosBrutos) lines.push(...wrapLine(`IIBB: ${arcaConfig.ingresosBrutos}`, cols));
  if (arcaConfig?.inicioActividades) lines.push(...wrapLine(`Inicio Act.: ${arcaConfig.inicioActividades}`, cols));
  lines.push(...wrapLine(formatArcaEmitterIvaLabel(arcaConfig?.ivaCondition), cols));
  if (address) lines.push(...wrapLine(address, cols));

  lines.push(hr);
  const cbteName = `${getArcaCbteShortName(invoice.cbteTipo).toUpperCase()} [Cod. ${String(
    invoice.cbteTipo
  ).padStart(3, "0")}]`;
  lines.push(...wrapLine(cbteName, cols));
  lines.push(padTwoCols(`Nro: ${invoice.cbteFormatted}`, `Fecha: ${formatArcaYyyymmdd(invoice.cbteFch)}`, cols));
  lines.push(...wrapLine(`Receptor: ${invoice.customerName}`, cols));
  lines.push(...wrapLine(`Cond. IVA: ${invoice.condicionIvaReceptorLabel}`, cols));
  if (invoice.docTipo !== 99 && invoice.docNro && invoice.docNro !== "0") {
    lines.push(...wrapLine(`${invoice.docTipo === 80 ? "CUIT" : "DNI"}: ${invoice.docNro}`, cols));
  }
  if (invoice.associatedCbteFormatted) {
    lines.push(...wrapLine(`Comp. Asociado: ${invoice.associatedCbteFormatted}`, cols));
  }
  lines.push(hr);

  for (const it of invoice.items) {
    const label = it.variantLabel ? `${it.nombre} (${it.variantLabel})` : it.nombre;
    lines.push(...wrapLine(label, cols));
    const vatTag = invoice.cbteLetra === "A" ? ` (IVA ${it.vatRate}%)` : "";
    lines.push(padTwoCols(`  ${it.qty} x ${formatARS(it.unitPrice)}${vatTag}`, formatARS(it.lineTotal), cols));
  }

  lines.push(hr);
  if (invoice.cbteLetra === "A") {
    lines.push(padTwoCols("Neto Gravado", formatARS(invoice.neto), cols));
    if ((invoice.iva21Amount || 0) > 0) lines.push(padTwoCols("IVA 21%", formatARS(invoice.iva21Amount || 0), cols));
    if ((invoice.iva105Amount || 0) > 0) lines.push(padTwoCols("IVA 10.5%", formatARS(invoice.iva105Amount || 0), cols));
    if ((invoice.iva27Amount || 0) > 0) lines.push(padTwoCols("IVA 27%", formatARS(invoice.iva27Amount || 0), cols));
    if ((invoice.exemptAmount || 0) > 0) lines.push(padTwoCols("Op. Exentas", formatARS(invoice.exemptAmount || 0), cols));
  } else if (invoice.adjustmentAmount !== 0) {
    lines.push(padTwoCols("Subtotal", formatARS(invoice.subtotal), cols));
    const adjLbl = invoice.adjustmentLabel || (invoice.adjustmentAmount < 0 ? "Descuento" : "Recargo");
    lines.push(padTwoCols(adjLbl, formatARS(invoice.adjustmentAmount), cols));
  }
  lines.push(padTwoCols("TOTAL", formatARS(invoice.total), cols));
  lines.push(hr);
  lines.push(...wrapLine(`CAE: ${invoice.cae}`, cols));
  lines.push(...wrapLine(`Vto. CAE: ${formatArcaYyyymmdd(invoice.caeFchVto)}`, cols));
  lines.push(...wrapLine("Comprobante Autorizado ARCA", cols));

  return lines.join("\n");
}

export function buildArcaEscPosReceiptBytes(
  invoice: ArcaInvoiceRecord,
  arcaConfig: ArcaConfig | null,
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

  const title = arcaConfig?.razonSocial?.trim() || tpl.storeTitle.trim() || "Comercio";
  const address = arcaConfig?.domicilioFiscal?.trim() || tpl.address.trim();
  const cuitDisp = arcaConfig?.cuit ? formatCuitDisplay(arcaConfig.cuit) : tpl.cuitOrSocial;

  pushBytes(0x1b, 0x40); // ESC @
  pushBytes(0x1b, 0x61, 0x01); // Center
  pushBytes(0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01);
  for (const l of wrapLine(title, cols)) pushTextLine(l);
  pushBytes(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);

  if (cuitDisp) for (const l of wrapLine(`CUIT: ${cuitDisp}`, cols)) pushTextLine(l);
  if (arcaConfig?.ingresosBrutos) for (const l of wrapLine(`IIBB: ${arcaConfig.ingresosBrutos}`, cols)) pushTextLine(l);
  if (arcaConfig?.inicioActividades) for (const l of wrapLine(`Inicio Act: ${arcaConfig.inicioActividades}`, cols)) pushTextLine(l);
  for (const l of wrapLine(formatArcaEmitterIvaLabel(arcaConfig?.ivaCondition), cols)) pushTextLine(l);
  if (address) for (const l of wrapLine(address, cols)) pushTextLine(l);

  pushTextLine(hr);
  pushBytes(0x1b, 0x45, 0x01);
  pushTextLine(`${getArcaCbteShortName(invoice.cbteTipo).toUpperCase()} (Cod. ${String(invoice.cbteTipo).padStart(3, "0")})`);
  pushTextLine(`Nro ${invoice.cbteFormatted}`);
  pushBytes(0x1b, 0x45, 0x00);
  pushTextLine(hr);

  pushBytes(0x1b, 0x61, 0x00); // Left
  pushTextLine(padTwoCols(`Fecha: ${formatArcaYyyymmdd(invoice.cbteFch)}`, invoice.environment === "homologacion" ? "HOMOLOGACION" : "ORIGINAL", cols));
  for (const l of wrapLine(`Cliente: ${invoice.customerName}`, cols)) pushTextLine(l);
  for (const l of wrapLine(`IVA: ${invoice.condicionIvaReceptorLabel}`, cols)) pushTextLine(l);
  if (invoice.docTipo !== 99 && invoice.docNro && invoice.docNro !== "0") {
    pushTextLine(`${invoice.docTipo === 80 ? "CUIT" : "DNI"}: ${invoice.docNro}`);
  }
  if (invoice.associatedCbteFormatted) {
    pushTextLine(`Ref. Factura: ${invoice.associatedCbteFormatted}`);
  }
  pushTextLine(hr);

  for (const it of invoice.items) {
    const label = it.variantLabel ? `${it.nombre} (${it.variantLabel})` : it.nombre;
    for (const l of wrapLine(label, cols)) pushTextLine(l);
    pushTextLine(padTwoCols(`  ${it.qty} x ${formatARS(it.unitPrice)}`, formatARS(it.lineTotal), cols));
  }

  pushTextLine(hr);
  if (invoice.cbteLetra === "A") {
    pushTextLine(padTwoCols("Neto Gravado", formatARS(invoice.neto), cols));
    if ((invoice.iva21Amount || 0) > 0) pushTextLine(padTwoCols("IVA 21%", formatARS(invoice.iva21Amount || 0), cols));
    if ((invoice.iva105Amount || 0) > 0) pushTextLine(padTwoCols("IVA 10.5%", formatARS(invoice.iva105Amount || 0), cols));
    if ((invoice.iva27Amount || 0) > 0) pushTextLine(padTwoCols("IVA 27%", formatARS(invoice.iva27Amount || 0), cols));
    if ((invoice.exemptAmount || 0) > 0) pushTextLine(padTwoCols("Exento", formatARS(invoice.exemptAmount || 0), cols));
  } else if (invoice.adjustmentAmount !== 0) {
    pushTextLine(padTwoCols("Subtotal", formatARS(invoice.subtotal), cols));
    pushTextLine(padTwoCols(invoice.adjustmentLabel || "Ajuste", formatARS(invoice.adjustmentAmount), cols));
  }

  pushBytes(0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01);
  pushTextLine(padTwoCols("TOTAL", formatARS(invoice.total), cols));
  pushBytes(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);

  if (tpl.showPaymentBreakdown && invoice.payments.length > 0) {
    pushTextLine(hr);
    for (const p of invoice.payments) {
      pushTextLine(padTwoCols(p.method, formatARS(p.amount), cols));
    }
  }

  pushTextLine(hr);
  pushBytes(0x1b, 0x61, 0x01); // Center
  pushBytes(0x1b, 0x45, 0x01);
  pushTextLine(`CAE: ${invoice.cae}`);
  pushTextLine(`Vto. CAE: ${formatArcaYyyymmdd(invoice.caeFchVto)}`);
  pushBytes(0x1b, 0x45, 0x00);

  // Native ESC/POS QR Code: GS ( k
  if (invoice.qrUrl) {
    const qrData = encoder.encode(invoice.qrUrl);
    const storeLen = qrData.length + 3;
    const pL = storeLen & 0xff;
    const pH = (storeLen >> 8) & 0xff;
    // Model 2
    pushBytes(0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00);
    // Module size 4
    pushBytes(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x04);
    // Error correction M (49)
    pushBytes(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31);
    // Store data
    pushBytes(0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30);
    for (const b of qrData) chunks.push(b);
    // Print QR
    pushBytes(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30);
    pushTextLine("");
  }

  pushTextLine("Comprobante Autorizado ARCA");
  pushBytes(0x1b, 0x64, 0x04);
  if (tpl.autoCut) pushBytes(0x1d, 0x56, 0x42, 0x00);

  return new Uint8Array(chunks);
}

export async function printArcaEscPosReceiptToSerial(
  port: SerialPortLike,
  invoice: ArcaInvoiceRecord,
  arcaConfig: ArcaConfig | null,
  tpl: PosTicketTemplate
): Promise<void> {
  if (!port.writable) {
    throw new Error("El puerto USB/Serie de la impresora no está listo para escritura.");
  }
  const bytes = buildArcaEscPosReceiptBytes(invoice, arcaConfig, tpl);
  const writer = port.writable.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

export async function printArcaReceiptToNetworkEndpoint(
  endpoint: string,
  invoice: ArcaInvoiceRecord,
  arcaConfig: ArcaConfig | null,
  tpl: PosTicketTemplate,
  timeoutMs = 4000
): Promise<{ ok: boolean; message: string }> {
  const cleanEndpoint = endpoint.trim();
  if (!cleanEndpoint) throw new Error("Falta endpoint de impresora de red.");

  const rawBytes = buildArcaEscPosReceiptBytes(invoice, arcaConfig, tpl);
  const escPosBase64 = uint8ArrayToBase64(rawBytes);
  const plainText = buildArcaReceiptPlainText(invoice, arcaConfig, tpl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(cleanEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "print_ticket",
        fiscal: true,
        cbteFormatted: invoice.cbteFormatted,
        cae: invoice.cae,
        paperWidthMm: tpl.paperWidthMm,
        total: invoice.total,
        plainText,
        escPosBase64,
        timestamp: new Date().toISOString(),
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      throw new Error(`Impresora respondió HTTP ${res.status}`);
    }
    return {
      ok: true,
      message: `${getArcaCbteShortName(invoice.cbteTipo)} ${invoice.cbteFormatted} impresa por red.`,
    };
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

export async function generateArcaReceiptPngBlob(
  invoice: ArcaInvoiceRecord,
  arcaConfig: ArcaConfig | null,
  tpl: PosTicketTemplate
): Promise<Blob> {
  const is58 = tpl.paperWidthMm === 58;
  const width = is58 ? 500 : 660;
  const padX = is58 ? 28 : 34;
  const contentW = width - padX * 2;
  const monoFont = 'ui-monospace, "Consolas", "Liberation Mono", "Courier New", monospace';

  const baseSize = tpl.fontSize === "compact" ? 19 : tpl.fontSize === "large" ? 23 : 21;
  const smallSize = Math.round(baseSize * 0.86);
  const titleSize = Math.round(baseSize * 1.32);
  const lineH = Math.round(baseSize * 1.35);
  const smallLineH = Math.round(smallSize * 1.32);

  const qrDataUrl = await generateArcaQrDataUrl(invoice.qrUrl);
  let qrImg: HTMLImageElement | null = null;
  if (qrDataUrl) {
    qrImg = await new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = qrDataUrl;
    });
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = 120;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas no disponible");

  type DrawOp = (c: CanvasRenderingContext2D) => void;
  const ops: DrawOp[] = [];
  let y = 30;

  const drawHr = (yPos: number) => {
    ops.push((c) => {
      c.save();
      c.strokeStyle = "#000000";
      c.lineWidth = 2;
      c.setLineDash([7, 5]);
      c.beginPath();
      c.moveTo(padX, yPos);
      c.lineTo(width - padX, yPos);
      c.stroke();
      c.restore();
    });
  };

  const addCentered = (txt: string, font: string, stepH: number) => {
    if (!txt.trim()) return;
    const yNow = y;
    ops.push((c) => {
      c.font = font;
      c.fillStyle = "#000000";
      c.textAlign = "center";
      c.textBaseline = "top";
      c.fillText(txt, width / 2, yNow);
    });
    y += stepH;
  };

  const addLeft = (txt: string, font: string, stepH: number) => {
    if (!txt.trim()) return;
    const yNow = y;
    ops.push((c) => {
      c.font = font;
      c.fillStyle = "#000000";
      c.textAlign = "left";
      c.textBaseline = "top";
      c.fillText(txt, padX, yNow);
    });
    y += stepH;
  };

  const addRow = (left: string, right: string, leftFont: string, rightFont: string, stepH: number) => {
    const yNow = y;
    ops.push((c) => {
      c.fillStyle = "#000000";
      c.textBaseline = "top";
      c.font = rightFont;
      const rightW = c.measureText(right).width;
      c.textAlign = "right";
      c.fillText(right, width - padX, yNow);
      const maxLeftW = Math.max(80, contentW - rightW - 14);
      c.font = leftFont;
      c.textAlign = "left";
      let disp = left;
      if (c.measureText(disp).width > maxLeftW) {
        while (disp.length > 3 && c.measureText(`${disp}...`).width > maxLeftW) {
          disp = disp.slice(0, -1);
        }
        disp = `${disp}...`;
      }
      c.fillText(disp, padX, yNow);
    });
    y += stepH;
  };

  const title = arcaConfig?.razonSocial?.trim() || tpl.storeTitle.trim() || "Comercio";
  const cuitDisp = arcaConfig?.cuit ? formatCuitDisplay(arcaConfig.cuit) : tpl.cuitOrSocial;
  const address = arcaConfig?.domicilioFiscal?.trim() || tpl.address.trim();

  addCentered(title, `700 ${titleSize}px ${monoFont}`, Math.round(titleSize * 1.25));
  if (cuitDisp) addCentered(`CUIT: ${cuitDisp}`, `600 ${smallSize}px ${monoFont}`, smallLineH);
  if (arcaConfig?.ingresosBrutos) addCentered(`IIBB: ${arcaConfig.ingresosBrutos}`, `500 ${smallSize}px ${monoFont}`, smallLineH);
  if (arcaConfig?.inicioActividades) addCentered(`Inicio Act.: ${arcaConfig.inicioActividades}`, `500 ${smallSize}px ${monoFont}`, smallLineH);
  addCentered(formatArcaEmitterIvaLabel(arcaConfig?.ivaCondition), `600 ${smallSize}px ${monoFont}`, smallLineH);
  if (address) addCentered(address, `500 ${smallSize}px ${monoFont}`, smallLineH);

  y += 8;
  drawHr(y);
  y += 14;

  // Box letter + invoice header
  const letterBoxSize = 52;
  const boxY = y;
  ops.push((c) => {
    c.strokeStyle = "#000000";
    c.lineWidth = 2.5;
    c.strokeRect(width / 2 - letterBoxSize / 2, boxY, letterBoxSize, letterBoxSize);
    c.font = `700 32px ${monoFont}`;
    c.fillStyle = "#000000";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(invoice.cbteLetra, width / 2, boxY + letterBoxSize / 2 - 4);
    c.font = `600 11px ${monoFont}`;
    c.fillText(`Cod.${String(invoice.cbteTipo).padStart(3, "0")}`, width / 2, boxY + letterBoxSize - 9);
  });
  y += letterBoxSize + 10;

  addCentered(
    `${getArcaCbteShortName(invoice.cbteTipo).toUpperCase()} ${invoice.cbteFormatted}`,
    `700 ${baseSize}px ${monoFont}`,
    lineH
  );
  addCentered(
    `Fecha: ${formatArcaYyyymmdd(invoice.cbteFch)}`,
    `500 ${smallSize}px ${monoFont}`,
    smallLineH
  );

  y += 8;
  drawHr(y);
  y += 12;

  addLeft(`Cliente: ${invoice.customerName}`, `600 ${baseSize}px ${monoFont}`, lineH);
  addLeft(`IVA: ${invoice.condicionIvaReceptorLabel}`, `500 ${smallSize}px ${monoFont}`, smallLineH);
  if (invoice.docTipo !== 99 && invoice.docNro && invoice.docNro !== "0") {
    addLeft(`${invoice.docTipo === 80 ? "CUIT" : "DNI"}: ${invoice.docNro}`, `500 ${smallSize}px ${monoFont}`, smallLineH);
  }
  if (invoice.associatedCbteFormatted) {
    addLeft(`Comp. Asoc.: ${invoice.associatedCbteFormatted}`, `600 ${smallSize}px ${monoFont}`, smallLineH);
  }

  y += 8;
  drawHr(y);
  y += 12;

  addRow("PRODUCTO", "IMPORTE", `700 ${smallSize}px ${monoFont}`, `700 ${smallSize}px ${monoFont}`, smallLineH + 4);
  for (const it of invoice.items) {
    const label = it.variantLabel ? `${it.nombre} (${it.variantLabel})` : it.nombre;
    addLeft(label, `700 ${baseSize}px ${monoFont}`, lineH);
    const vatSuffix = invoice.cbteLetra === "A" ? ` · IVA ${it.vatRate}%` : "";
    addRow(
      `  ${it.qty} x ${formatARS(it.unitPrice)}${vatSuffix}`,
      formatARS(it.lineTotal),
      `500 ${smallSize}px ${monoFont}`,
      `700 ${baseSize}px ${monoFont}`,
      lineH + 4
    );
  }

  y += 6;
  drawHr(y);
  y += 12;

  if (invoice.cbteLetra === "A") {
    addRow("Neto Gravado", formatARS(invoice.neto), `500 ${baseSize}px ${monoFont}`, `600 ${baseSize}px ${monoFont}`, lineH);
    if ((invoice.iva21Amount || 0) > 0) addRow("IVA 21%", formatARS(invoice.iva21Amount || 0), `500 ${smallSize}px ${monoFont}`, `600 ${smallSize}px ${monoFont}`, smallLineH);
    if ((invoice.iva105Amount || 0) > 0) addRow("IVA 10.5%", formatARS(invoice.iva105Amount || 0), `500 ${smallSize}px ${monoFont}`, `600 ${smallSize}px ${monoFont}`, smallLineH);
    if ((invoice.iva27Amount || 0) > 0) addRow("IVA 27%", formatARS(invoice.iva27Amount || 0), `500 ${smallSize}px ${monoFont}`, `600 ${smallSize}px ${monoFont}`, smallLineH);
    if ((invoice.exemptAmount || 0) > 0) addRow("Op. Exentas", formatARS(invoice.exemptAmount || 0), `500 ${smallSize}px ${monoFont}`, `600 ${smallSize}px ${monoFont}`, smallLineH);
  }

  addRow("TOTAL", formatARS(invoice.total), `700 ${Math.round(baseSize * 1.3)}px ${monoFont}`, `700 ${Math.round(baseSize * 1.3)}px ${monoFont}`, Math.round(baseSize * 1.7));

  y += 6;
  drawHr(y);
  y += 12;

  addCentered(`CAE: ${invoice.cae}`, `700 ${baseSize}px ${monoFont}`, lineH);
  addCentered(`Vto. CAE: ${formatArcaYyyymmdd(invoice.caeFchVto)}`, `600 ${smallSize}px ${monoFont}`, smallLineH);

  if (qrImg) {
    y += 10;
    const qrSize = is58 ? 168 : 200;
    const qrY = y;
    const imgRef = qrImg;
    ops.push((c) => {
      c.drawImage(imgRef, (width - qrSize) / 2, qrY, qrSize, qrSize);
    });
    y += qrSize + 10;
  }

  addCentered("Comprobante Autorizado ARCA", `700 ${smallSize}px ${monoFont}`, smallLineH);
  y += 20;

  canvas.height = Math.max(240, y);
  const fCtx = canvas.getContext("2d");
  if (!fCtx) throw new Error("Canvas context missing");
  fCtx.fillStyle = "#FFFFFF";
  fCtx.fillRect(0, 0, canvas.width, canvas.height);
  for (const op of ops) op(fCtx);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("No se pudo generar imagen fiscal PNG"))),
      "image/png",
      1.0
    );
  });
}

export async function generateArcaReceiptPdfBlob(
  invoice: ArcaInvoiceRecord,
  arcaConfig: ArcaConfig | null,
  tpl: PosTicketTemplate
): Promise<Blob> {
  const is58 = tpl.paperWidthMm === 58;
  const pageW = is58 ? 58 : 80;
  const marginX = is58 ? 3.5 : 4.5;
  const contentW = pageW - marginX * 2;
  const qrDataUrl = await generateArcaQrDataUrl(invoice.qrUrl);

  const renderPass = (doc: jsPDF): number => {
    let y = 7;
    const hr = () => {
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.3);
      doc.setLineDashPattern([1.2, 1.0], 0);
      doc.line(marginX, y, pageW - marginX, y);
      doc.setLineDashPattern([], 0);
    };
    const center = (txt: string, pt: number, bold: boolean, stepMm: number) => {
      if (!txt.trim()) return;
      doc.setFont("courier", bold ? "bold" : "normal");
      doc.setFontSize(pt);
      const lines = doc.splitTextToSize(txt.trim(), contentW) as string[];
      for (const l of lines) {
        doc.text(l, pageW / 2, y, { align: "center" });
        y += stepMm;
      }
    };
    const left = (txt: string, pt: number, bold: boolean, stepMm: number) => {
      if (!txt.trim()) return;
      doc.setFont("courier", bold ? "bold" : "normal");
      doc.setFontSize(pt);
      const lines = doc.splitTextToSize(txt.trim(), contentW) as string[];
      for (const l of lines) {
        doc.text(l, marginX, y);
        y += stepMm;
      }
    };
    const row = (l: string, r: string, pt: number, lBold: boolean, rBold: boolean, stepMm: number) => {
      doc.setFont("courier", rBold ? "bold" : "normal");
      doc.setFontSize(pt);
      const rw = doc.getTextWidth(r);
      doc.text(r, pageW - marginX, y, { align: "right" });
      doc.setFont("courier", lBold ? "bold" : "normal");
      const maxL = Math.max(10, contentW - rw - 2);
      let dl = l;
      if (doc.getTextWidth(dl) > maxL) {
        while (dl.length > 3 && doc.getTextWidth(`${dl}...`) > maxL) dl = dl.slice(0, -1);
        dl = `${dl}...`;
      }
      doc.text(dl, marginX, y);
      y += stepMm;
    };

    const title = arcaConfig?.razonSocial?.trim() || tpl.storeTitle.trim() || "Comercio";
    const cuitDisp = arcaConfig?.cuit ? formatCuitDisplay(arcaConfig.cuit) : tpl.cuitOrSocial;
    const address = arcaConfig?.domicilioFiscal?.trim() || tpl.address.trim();

    center(title, 11, true, 4.6);
    if (cuitDisp) center(`CUIT: ${cuitDisp}`, 7.5, false, 3.4);
    if (arcaConfig?.ingresosBrutos) center(`IIBB: ${arcaConfig.ingresosBrutos}`, 7.5, false, 3.4);
    if (arcaConfig?.inicioActividades) center(`Inicio Act: ${arcaConfig.inicioActividades}`, 7.5, false, 3.4);
    center(formatArcaEmitterIvaLabel(arcaConfig?.ivaCondition), 7.8, true, 3.6);
    if (address) center(address, 7.5, false, 3.4);

    y += 1.5;
    hr();
    y += 3.5;

    center(
      `${getArcaCbteShortName(invoice.cbteTipo).toUpperCase()} [Cod. ${String(invoice.cbteTipo).padStart(3, "0")}]`,
      8.8,
      true,
      4.0
    );
    center(`${invoice.cbteFormatted} · ${formatArcaYyyymmdd(invoice.cbteFch)}`, 8.2, true, 3.8);

    y += 1.5;
    hr();
    y += 3.5;

    left(`Cliente: ${invoice.customerName}`, 8.2, true, 3.8);
    left(`IVA: ${invoice.condicionIvaReceptorLabel}`, 7.5, false, 3.4);
    if (invoice.docTipo !== 99 && invoice.docNro && invoice.docNro !== "0") {
      left(`${invoice.docTipo === 80 ? "CUIT" : "DNI"}: ${invoice.docNro}`, 7.5, false, 3.4);
    }
    if (invoice.associatedCbteFormatted) {
      left(`Comp. Asoc.: ${invoice.associatedCbteFormatted}`, 7.5, true, 3.4);
    }

    y += 1.5;
    hr();
    y += 3.5;

    row("PRODUCTO", "IMPORTE", 7.5, true, true, 3.6);
    for (const it of invoice.items) {
      const lbl = it.variantLabel ? `${it.nombre} (${it.variantLabel})` : it.nombre;
      left(lbl, 8.2, true, 3.7);
      row(`  ${it.qty} x ${formatARS(it.unitPrice)}`, formatARS(it.lineTotal), 8, false, true, 3.9);
    }

    y += 1.5;
    hr();
    y += 3.5;

    if (invoice.cbteLetra === "A") {
      row("Neto Gravado", formatARS(invoice.neto), 8, false, true, 3.8);
      if ((invoice.iva21Amount || 0) > 0) row("IVA 21%", formatARS(invoice.iva21Amount || 0), 7.5, false, true, 3.5);
      if ((invoice.iva105Amount || 0) > 0) row("IVA 10.5%", formatARS(invoice.iva105Amount || 0), 7.5, false, true, 3.5);
      if ((invoice.iva27Amount || 0) > 0) row("IVA 27%", formatARS(invoice.iva27Amount || 0), 7.5, false, true, 3.5);
      if ((invoice.exemptAmount || 0) > 0) row("Exento", formatARS(invoice.exemptAmount || 0), 7.5, false, true, 3.5);
    }
    row("TOTAL", formatARS(invoice.total), 10.5, true, true, 5);

    y += 1.5;
    hr();
    y += 3.5;

    center(`CAE: ${invoice.cae}`, 8.5, true, 3.9);
    center(`Vto. CAE: ${formatArcaYyyymmdd(invoice.caeFchVto)}`, 7.8, false, 3.5);

    if (qrDataUrl) {
      const qrMm = is58 ? 26 : 32;
      doc.addImage(qrDataUrl, "PNG", (pageW - qrMm) / 2, y + 1, qrMm, qrMm);
      y += qrMm + 4;
    }

    center("Comprobante Autorizado ARCA", 7.2, true, 3.5);
    return y + 6;
  };

  const mDoc = new jsPDF({ orientation: "portrait", unit: "mm", format: [pageW, 420] });
  const height = Math.max(95, Math.ceil(renderPass(mDoc)));
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: [pageW, height] });
  renderPass(doc);
  return doc.output("blob");
}

export async function generateArcaA4PdfBlob(
  invoice: ArcaInvoiceRecord,
  arcaConfig: ArcaConfig | null,
  tpl: PosTicketTemplate
): Promise<Blob> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const qrDataUrl = await generateArcaQrDataUrl(invoice.qrUrl);

  const title = arcaConfig?.razonSocial?.trim() || tpl.storeTitle.trim() || "Comercio";
  const cuitDisp = arcaConfig?.cuit ? formatCuitDisplay(arcaConfig.cuit) : "—";
  const address = arcaConfig?.domicilioFiscal?.trim() || tpl.address.trim() || "—";

  // Top Header Box
  doc.setDrawColor(40, 40, 40);
  doc.setLineWidth(0.35);
  doc.rect(12, 12, 186, 42);
  doc.line(105, 29, 105, 54);

  // Center Letter Box
  doc.setFillColor(245, 243, 240);
  doc.rect(96, 12, 18, 17, "FD");
  doc.setTextColor(0, 0, 0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.text(invoice.cbteLetra, 105, 22, { align: "center" });
  doc.setFontSize(7.5);
  doc.text(`COD. ${String(invoice.cbteTipo).padStart(3, "0")}`, 105, 27, { align: "center" });

  // Left: Emitter
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.text(title.slice(0, 38), 16, 20);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(`Domicilio: ${address.slice(0, 46)}`, 16, 27);
  doc.text(`Cond. IVA: ${formatArcaEmitterIvaLabel(arcaConfig?.ivaCondition)}`, 16, 33);
  if (arcaConfig?.fantasiaName) {
    doc.text(`Nombre Fantasía: ${arcaConfig.fantasiaName.slice(0, 38)}`, 16, 39);
  }
  if (invoice.environment === "homologacion") {
    doc.setFont("helvetica", "bold");
    doc.text("AMBIENTE DE HOMOLOGACIÓN (PRUEBA)", 16, 49);
  }

  // Right: Voucher info
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(getArcaCbteShortName(invoice.cbteTipo).toUpperCase(), 118, 20);
  doc.setFontSize(10);
  doc.text(`Nro: ${invoice.cbteFormatted}`, 118, 27);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(`Fecha de Emisión: ${formatArcaYyyymmdd(invoice.cbteFch)}`, 118, 33);
  doc.text(`CUIT: ${cuitDisp}`, 118, 39);
  doc.text(`Ingresos Brutos: ${arcaConfig?.ingresosBrutos || "Exento"}`, 118, 44);
  doc.text(`Inicio de Actividades: ${arcaConfig?.inicioActividades || "—"}`, 118, 49);

  // Receiver Box
  doc.rect(12, 57, 186, 22);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text(`Razón Social / Cliente: ${invoice.customerName}`, 16, 64);
  doc.setFont("helvetica", "normal");
  doc.text(`Condición frente al IVA: ${invoice.condicionIvaReceptorLabel}`, 16, 70);
  const docLabel =
    invoice.docTipo === 80
      ? `CUIT: ${formatCuitDisplay(invoice.docNro)}`
      : invoice.docTipo === 96
        ? `DNI: ${invoice.docNro}`
        : "Doc: Sin identificar (Consumidor Final)";
  doc.text(docLabel, 118, 64);
  doc.text(`Forma de Pago: ${invoice.paymentMethod}`, 118, 70);
  if (invoice.associatedCbteFormatted) {
    doc.setFont("helvetica", "bold");
    doc.text(`Comprobante Asociado: ${invoice.associatedCbteFormatted}`, 16, 76);
  }

  // Items table
  const isFacturaA = invoice.cbteLetra === "A";
  const head = isFacturaA
    ? [["Producto / Descripción", "Cant.", "Precio Unit.", "Alíc. IVA", "Neto", "Subtotal"]]
    : [["Producto / Descripción", "Cant.", "Precio Unit.", "Subtotal"]];

  const body = invoice.items.map((it) => {
    const label = it.variantLabel ? `${it.nombre} (${it.variantLabel})` : it.nombre;
    if (isFacturaA) {
      return [
        label,
        String(it.qty),
        formatARS(it.unitPrice),
        `${it.vatRate}%`,
        formatARS(it.netAmount),
        formatARS(it.lineTotal),
      ];
    }
    return [label, String(it.qty), formatARS(it.unitPrice), formatARS(it.lineTotal)];
  });

  autoTable(doc, {
    startY: 83,
    head,
    body,
    margin: { left: 12, right: 12 },
    theme: "grid",
    headStyles: { fillColor: [29, 78, 216], textColor: [255, 255, 255], fontSize: 8.5 },
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    columnStyles: isFacturaA
      ? {
          1: { halign: "center", cellWidth: 16 },
          2: { halign: "right", cellWidth: 28 },
          3: { halign: "center", cellWidth: 18 },
          4: { halign: "right", cellWidth: 28 },
          5: { halign: "right", cellWidth: 28 },
        }
      : {
          1: { halign: "center", cellWidth: 18 },
          2: { halign: "right", cellWidth: 34 },
          3: { halign: "right", cellWidth: 34 },
        },
  });

  const finalY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 140) + 6;
  const totalsY = Math.min(finalY, 232);

  // Totals box
  doc.setDrawColor(60, 60, 60);
  doc.rect(120, totalsY, 78, isFacturaA ? 34 : 20);
  doc.setFontSize(9);
  let ty = totalsY + 6;
  if (isFacturaA) {
    doc.setFont("helvetica", "normal");
    doc.text("Importe Neto Gravado:", 124, ty);
    doc.text(formatARS(invoice.neto), 194, ty, { align: "right" });
    ty += 5.5;
    if ((invoice.iva21Amount || 0) > 0) {
      doc.text("IVA 21%:", 124, ty);
      doc.text(formatARS(invoice.iva21Amount || 0), 194, ty, { align: "right" });
      ty += 5;
    }
    if ((invoice.iva105Amount || 0) > 0) {
      doc.text("IVA 10.5%:", 124, ty);
      doc.text(formatARS(invoice.iva105Amount || 0), 194, ty, { align: "right" });
      ty += 5;
    }
    if ((invoice.iva27Amount || 0) > 0) {
      doc.text("IVA 27%:", 124, ty);
      doc.text(formatARS(invoice.iva27Amount || 0), 194, ty, { align: "right" });
      ty += 5;
    }
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("IMPORTE TOTAL:", 124, totalsY + (isFacturaA ? 30 : 13));
  doc.text(formatARS(invoice.total), 194, totalsY + (isFacturaA ? 30 : 13), { align: "right" });

  // Bottom CAE + QR block
  const footerY = 250;
  doc.setDrawColor(180, 180, 180);
  doc.line(12, footerY - 3, 198, footerY - 3);
  if (qrDataUrl) {
    doc.addImage(qrDataUrl, "PNG", 14, footerY, 30, 30);
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("ARCA · Comprobante Autorizado", 48, footerY + 7);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`CAE N°: ${invoice.cae}`, 48, footerY + 14);
  doc.text(`Fecha de Vto. de CAE: ${formatArcaYyyymmdd(invoice.caeFchVto)}`, 48, footerY + 20);
  doc.setFontSize(7.5);
  doc.setTextColor(90, 90, 90);
  doc.text(
    "Esta Administración Federal no se responsabiliza por los datos ingresados en el detalle de la operación.",
    48,
    footerY + 27
  );

  return doc.output("blob");
}

export async function exportArcaLibroIvaExcel(
  invoices: ArcaInvoiceRecord[],
  arcaConfig: ArcaConfig | null,
  periodLabel = "Historico"
): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ARCA Libro IVA";
  wb.created = new Date();

  const sheet = wb.addWorksheet("Libro IVA Ventas");
  sheet.columns = [
    { header: "Fecha", key: "fecha", width: 12 },
    { header: "Tipo", key: "tipo", width: 20 },
    { header: "Letra", key: "letra", width: 8 },
    { header: "Punto Venta", key: "pv", width: 12 },
    { header: "Número", key: "num", width: 14 },
    { header: "Comprobante", key: "formatted", width: 16 },
    { header: "Doc Tipo", key: "docTipo", width: 10 },
    { header: "CUIT / DNI", key: "docNro", width: 15 },
    { header: "Cliente / Razón Social", key: "cliente", width: 28 },
    { header: "Condición IVA", key: "condIva", width: 24 },
    { header: "Neto Gravado (ARS)", key: "neto", width: 18 },
    { header: "IVA 21% (ARS)", key: "iva21", width: 16 },
    { header: "IVA 10.5% (ARS)", key: "iva105", width: 16 },
    { header: "IVA 27% (ARS)", key: "iva27", width: 16 },
    { header: "Exento (ARS)", key: "exento", width: 16 },
    { header: "Total (ARS)", key: "total", width: 18 },
    { header: "CAE", key: "cae", width: 18 },
    { header: "Vto. CAE", key: "vtoCae", width: 12 },
    { header: "Estado", key: "estado", width: 14 },
  ];
  sheet.getRow(1).font = { bold: true };

  const ordered = [...invoices].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  for (const inv of ordered) {
    const sign = inv.isCreditNote ? -1 : 1;
    sheet.addRow({
      fecha: formatArcaYyyymmdd(inv.cbteFch),
      tipo: getArcaCbteShortName(inv.cbteTipo),
      letra: inv.cbteLetra,
      pv: inv.pointOfSale,
      num: inv.cbteNumero,
      formatted: inv.cbteFormatted,
      docTipo: inv.docTipo === 80 ? "CUIT" : inv.docTipo === 96 ? "DNI" : "S/I",
      docNro: inv.docNro,
      cliente: inv.customerName,
      condIva: inv.condicionIvaReceptorLabel,
      neto: Math.round(inv.neto * sign * 100) / 100,
      iva21: Math.round((inv.iva21Amount || 0) * sign * 100) / 100,
      iva105: Math.round((inv.iva105Amount || 0) * sign * 100) / 100,
      iva27: Math.round((inv.iva27Amount || 0) * sign * 100) / 100,
      exento: Math.round((inv.exemptAmount || 0) * sign * 100) / 100,
      total: Math.round(inv.total * sign * 100) / 100,
      cae: inv.cae,
      vtoCae: formatArcaYyyymmdd(inv.caeFchVto),
      estado: inv.isCreditNote
        ? "Nota Crédito"
        : inv.status === "credited"
          ? "Acreditada c/NC"
          : "Autorizada",
    });
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const cuitSlug = arcaConfig?.cuit ? `-${arcaConfig.cuit}` : "";
  a.download = `Libro-IVA-Ventas${cuitSlug}-${periodLabel}-${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
