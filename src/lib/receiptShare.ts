import { jsPDF } from "jspdf";
import type { PosSale, PosTicketTemplate } from "../types/wine";
import { formatARS } from "./storage";
import { formatTicketNumber } from "./posPrinter";

export function normalizeWhatsAppPhone(raw: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";

  const hadIntlPrefix = trimmed.startsWith("+") || trimmed.startsWith("00");
  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return "";

  if (trimmed.startsWith("00") && digits.startsWith("00")) {
    digits = digits.slice(2);
  }

  if (hadIntlPrefix) {
    // Fix common AR international typo +54 0...
    if (digits.startsWith("540")) {
      return `54${digits.slice(3)}`;
    }
    return digits;
  }

  if (digits.startsWith("54")) {
    return digits.startsWith("540") ? `54${digits.slice(3)}` : digits;
  }

  // Strip local trunk prefix 0 (e.g. 0223 155246855 -> 223155246855)
  if (digits.startsWith("0")) {
    digits = digits.slice(1);
  }

  // Strip Argentine mobile '15' after 2-4 digit area code when total > 10 digits
  if (digits.length === 12) {
    // Try common 2, 3, 4-digit area codes + 15 + subscriber
    for (const areaLen of [2, 3, 4]) {
      if (digits.slice(areaLen, areaLen + 2) === "15") {
        digits = digits.slice(0, areaLen) + digits.slice(areaLen + 2);
        break;
      }
    }
  }

  if (digits.length >= 8 && digits.length <= 11) {
    return `549${digits}`;
  }

  return digits;
}

export function buildReceiptFileName(sale: PosSale, ext: "png" | "pdf"): string {
  const num = String(Math.max(1, Math.round(sale.ticketNumber || 1))).padStart(5, "0");
  return `ticket-${num}.${ext}`;
}

export function buildWhatsAppCaption(sale: PosSale, tpl: PosTicketTemplate): string {
  const store = tpl.storeTitle.trim() || "nuestro local";
  const client = sale.customerName.trim() ? ` ${sale.customerName.trim()}` : "";
  return `Hola${client}, te enviamos tu comprobante ${formatTicketNumber(
    sale.ticketNumber
  )} de ${store} por ${formatARS(sale.total)}.`;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function copyPngBlobToClipboard(blob: Blob): Promise<boolean> {
  try {
    if (
      typeof ClipboardItem === "undefined" ||
      typeof navigator === "undefined" ||
      !navigator.clipboard?.write
    ) {
      return false;
    }
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return true;
  } catch {
    return false;
  }
}

function formatSaleDateTime(iso: string): string {
  return new Date(iso).toLocaleString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = (text || "").trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (ctx.measureText(word).width <= maxWidth) {
        current = word;
      } else {
        // Break overlong token cleanly
        let chunk = "";
        for (const ch of word) {
          if (ctx.measureText(chunk + ch).width <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        current = chunk;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function generateReceiptPngBlob(
  sale: PosSale,
  tpl: PosTicketTemplate
): Promise<Blob> {
  const is58 = tpl.paperWidthMm === 58;
  const width = is58 ? 500 : 660;
  const padX = is58 ? 28 : 34;
  const contentW = width - padX * 2;
  const monoFont = 'ui-monospace, "Consolas", "Liberation Mono", "Courier New", monospace';
  const serifFont = 'Georgia, "Times New Roman", serif';

  const baseSize =
    tpl.fontSize === "compact" ? 20 : tpl.fontSize === "large" ? 24 : 22;
  const smallSize = Math.round(baseSize * 0.88);
  const titleSize = Math.round(baseSize * 1.38);
  const totalSize = Math.round(baseSize * 1.32);
  const lineH = Math.round(baseSize * 1.36);
  const smallLineH = Math.round(smallSize * 1.34);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = 120;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("No se pudo inicializar el lienzo para generar la imagen.");
  }

  type DrawOp = (c: CanvasRenderingContext2D) => void;
  const ops: DrawOp[] = [];
  let y = 34;

  const drawDashedHr = (yPos: number) => {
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

  const addCenteredWrapped = (
    text: string,
    font: string,
    stepH: number
  ) => {
    if (!text.trim()) return;
    ctx.font = font;
    const lines = wrapCanvasText(ctx, text, contentW);
    for (const line of lines) {
      const yLine = y;
      ops.push((c) => {
        c.font = font;
        c.fillStyle = "#000000";
        c.textAlign = "center";
        c.textBaseline = "top";
        c.fillText(line, width / 2, yLine);
      });
      y += stepH;
    }
  };

  const addLeftWrapped = (
    text: string,
    font: string,
    stepH: number,
    indent = 0
  ) => {
    if (!text.trim()) return;
    ctx.font = font;
    const lines = wrapCanvasText(ctx, text, contentW - indent);
    for (const line of lines) {
      const yLine = y;
      ops.push((c) => {
        c.font = font;
        c.fillStyle = "#000000";
        c.textAlign = "left";
        c.textBaseline = "top";
        c.fillText(line, padX + indent, yLine);
      });
      y += stepH;
    }
  };

  const addRow = (
    left: string,
    right: string,
    leftFont: string,
    rightFont: string,
    stepH: number,
    indent = 0,
    strikeText?: string
  ) => {
    const yRow = y;
    ops.push((c) => {
      c.fillStyle = "#000000";
      c.textBaseline = "top";

      c.font = rightFont;
      const rightW = c.measureText(right).width;
      c.textAlign = "right";
      c.fillText(right, width - padX, yRow);

      let strikeW = 0;
      if (strikeText) {
        c.font = `500 ${smallSize}px ${monoFont}`;
        strikeW = c.measureText(strikeText).width + 10;
        const strikeRight = width - padX - rightW - 10;
        const strikeY = yRow + Math.round((baseSize - smallSize) * 0.65);
        c.fillText(strikeText, strikeRight, strikeY);
        const strikeActualW = c.measureText(strikeText).width;
        c.strokeStyle = "#000000";
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(strikeRight - strikeActualW, strikeY + smallSize * 0.52);
        c.lineTo(strikeRight, strikeY + smallSize * 0.52);
        c.stroke();
      }

      const maxLeftW = Math.max(80, contentW - indent - rightW - strikeW - 12);
      c.font = leftFont;
      c.textAlign = "left";
      let displayLeft = left;
      if (c.measureText(displayLeft).width > maxLeftW) {
        while (displayLeft.length > 3 && c.measureText(`${displayLeft}...`).width > maxLeftW) {
          displayLeft = displayLeft.slice(0, -1);
        }
        displayLeft = `${displayLeft}...`;
      }
      c.fillText(displayLeft, padX + indent, yRow);
    });
    y += stepH;
  };

  // Monogram
  if (tpl.showLogoMonogram) {
    const monogram = (tpl.storeTitle || "H").trim().slice(0, 1).toUpperCase() || "H";
    const radius = 26;
    const cx = width / 2;
    const cy = y + radius;
    ops.push((c) => {
      c.save();
      c.strokeStyle = "#000000";
      c.lineWidth = 3;
      c.beginPath();
      c.arc(cx, cy, radius, 0, Math.PI * 2);
      c.stroke();
      c.font = `700 28px ${serifFont}`;
      c.fillStyle = "#000000";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(monogram, cx, cy + 1);
      c.restore();
    });
    y += radius * 2 + 14;
  }

  // Store Header
  addCenteredWrapped(tpl.storeTitle, `700 ${titleSize}px ${monoFont}`, Math.round(titleSize * 1.25));
  addCenteredWrapped(tpl.storeSubtitle, `600 ${baseSize}px ${monoFont}`, lineH);
  addCenteredWrapped(tpl.address, `500 ${smallSize}px ${monoFont}`, smallLineH);
  if (tpl.phone.trim()) {
    addCenteredWrapped(`Tel: ${tpl.phone.trim()}`, `500 ${smallSize}px ${monoFont}`, smallLineH);
  }
  addCenteredWrapped(tpl.cuitOrSocial, `500 ${smallSize}px ${monoFont}`, smallLineH);

  // Non-fiscal legend
  if (tpl.nonFiscalLegend.trim()) {
    y += 10;
    drawDashedHr(y);
    y += 12;
    addCenteredWrapped(
      tpl.nonFiscalLegend.toUpperCase(),
      `700 ${smallSize}px ${monoFont}`,
      smallLineH
    );
    y += 8;
    drawDashedHr(y);
    y += 14;
  } else {
    y += 10;
    drawDashedHr(y);
    y += 14;
  }

  // Ticket Meta
  const hasMeta =
    tpl.showTicketNumber ||
    tpl.showTimestamp ||
    (tpl.showCustomerName && sale.customerName.trim()) ||
    sale.status === "voided";
  if (hasMeta) {
    if (tpl.showTicketNumber || tpl.showTimestamp) {
      const leftMeta = tpl.showTicketNumber
        ? `Ticket ${formatTicketNumber(sale.ticketNumber)}`
        : "Comprobante";
      const rightMeta = tpl.showTimestamp ? formatSaleDateTime(sale.createdAt) : "";
      addRow(
        leftMeta,
        rightMeta,
        `600 ${baseSize}px ${monoFont}`,
        `600 ${smallSize}px ${monoFont}`,
        lineH
      );
    }
    if (tpl.showCustomerName && sale.customerName.trim()) {
      addLeftWrapped(
        `Cliente: ${sale.customerName.trim()}`,
        `500 ${baseSize}px ${monoFont}`,
        lineH
      );
    }
    if (sale.status === "voided") {
      y += 4;
      const boxY = y;
      ops.push((c) => {
        c.strokeStyle = "#000000";
        c.lineWidth = 2.5;
        c.strokeRect(padX, boxY, contentW, lineH + 8);
        c.font = `700 ${baseSize}px ${monoFont}`;
        c.fillStyle = "#000000";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText("*** TICKET ANULADO ***", width / 2, boxY + (lineH + 8) / 2);
      });
      y += lineH + 14;
    }
    y += 8;
    drawDashedHr(y);
    y += 14;
  }

  // Items Header
  addRow(
    "PRODUCTO",
    "IMPORTE",
    `700 ${smallSize}px ${monoFont}`,
    `700 ${smallSize}px ${monoFont}`,
    smallLineH + 4
  );

  for (const item of sale.items) {
    const fullName = item.variantLabel
      ? `${item.nombre} (${item.variantLabel})`
      : item.nombre;
    const itemDto =
      item.discountAmount && item.discountAmount > 0 ? item.discountAmount : 0;
    const grossTotal = Math.round(item.qty * item.unitPrice);
    const dtoText =
      itemDto > 0
        ? item.discountType === "percent" && item.discountValue
          ? `Dto. ${item.discountValue}% (-${formatARS(itemDto)})`
          : `Dto. -${formatARS(itemDto)}`
        : "";

    const isComboItem = Boolean(
      item.comboComponents && item.comboComponents.length > 0
    );
    const promoText =
      item.promoName && !isComboItem ? `Promo: ${item.promoName}` : "";

    if (tpl.showUnitBreakdown) {
      addLeftWrapped(fullName, `700 ${baseSize}px ${monoFont}`, lineH);
      if (tpl.showSku && item.codigoBarra) {
        addLeftWrapped(`Cod: ${item.codigoBarra}`, `500 ${smallSize}px ${monoFont}`, smallLineH);
      }
      if (isComboItem) {
        for (const comp of item.comboComponents!) {
          const vPart = comp.variantLabel ? ` (${comp.variantLabel})` : "";
          addLeftWrapped(
            `- ${comp.qty * item.qty}x ${comp.nombre}${vPart}`,
            `500 ${smallSize}px ${monoFont}`,
            smallLineH,
            14
          );
        }
      }
      addRow(
        `${item.qty} x ${formatARS(item.unitPrice)}`,
        formatARS(item.lineTotal),
        `500 ${baseSize}px ${monoFont}`,
        `700 ${baseSize}px ${monoFont}`,
        lineH,
        14,
        itemDto > 0 && grossTotal > item.lineTotal ? formatARS(grossTotal) : undefined
      );
      if (promoText) {
        addLeftWrapped(promoText, `600 ${smallSize}px ${monoFont}`, smallLineH, 14);
      }
      if (dtoText) {
        addLeftWrapped(dtoText, `600 ${smallSize}px ${monoFont}`, smallLineH, 14);
      }
    } else {
      addRow(
        `${item.qty}x ${fullName}`,
        formatARS(item.lineTotal),
        `600 ${baseSize}px ${monoFont}`,
        `700 ${baseSize}px ${monoFont}`,
        lineH
      );
      if (isComboItem) {
        for (const comp of item.comboComponents!) {
          const vPart = comp.variantLabel ? ` (${comp.variantLabel})` : "";
          addLeftWrapped(
            `- ${comp.qty * item.qty}x ${comp.nombre}${vPart}`,
            `500 ${smallSize}px ${monoFont}`,
            smallLineH,
            14
          );
        }
      }
      if (promoText) {
        addLeftWrapped(promoText, `600 ${smallSize}px ${monoFont}`, smallLineH, 14);
      }
      if (dtoText) {
        addLeftWrapped(dtoText, `600 ${smallSize}px ${monoFont}`, smallLineH, 14);
      }
    }
    y += 8;
  }

  y += 4;
  drawDashedHr(y);
  y += 14;

  // Totals
  if (sale.adjustmentAmount !== 0) {
    addRow(
      "Subtotal",
      formatARS(sale.subtotal),
      `500 ${baseSize}px ${monoFont}`,
      `600 ${baseSize}px ${monoFont}`,
      lineH
    );
    const adjLbl =
      sale.adjustmentLabel.trim() ||
      (sale.adjustmentAmount < 0 ? "Descuento" : "Recargo");
    const sign = sale.adjustmentAmount > 0 ? "+" : "-";
    addRow(
      adjLbl,
      `${sign}${formatARS(Math.abs(sale.adjustmentAmount))}`,
      `500 ${baseSize}px ${monoFont}`,
      `600 ${baseSize}px ${monoFont}`,
      lineH
    );
    y += 4;
  }

  addRow(
    "TOTAL",
    formatARS(sale.total),
    `700 ${totalSize}px ${monoFont}`,
    `700 ${totalSize}px ${monoFont}`,
    Math.round(totalSize * 1.38)
  );

  // Payments
  if (tpl.showPaymentBreakdown && sale.payments.length > 0) {
    y += 6;
    drawDashedHr(y);
    y += 14;
    for (const p of sale.payments) {
      const lbl = p.reference ? `${p.method} (${p.reference})` : p.method;
      addRow(
        lbl,
        formatARS(p.amount),
        `500 ${baseSize}px ${monoFont}`,
        `600 ${baseSize}px ${monoFont}`,
        lineH
      );
    }
    if (sale.cashTendered !== null && sale.cashTendered > 0) {
      addRow(
        "Abona con",
        formatARS(sale.cashTendered),
        `500 ${baseSize}px ${monoFont}`,
        `600 ${baseSize}px ${monoFont}`,
        lineH
      );
    }
    if (sale.changeDue !== null && sale.changeDue > 0) {
      addRow(
        "Vuelto",
        formatARS(sale.changeDue),
        `700 ${baseSize}px ${monoFont}`,
        `700 ${baseSize}px ${monoFont}`,
        lineH
      );
    }
  }

  // Footer
  if (tpl.footerLine1.trim() || tpl.footerLine2.trim()) {
    y += 8;
    drawDashedHr(y);
    y += 14;
    if (tpl.footerLine1.trim()) {
      addCenteredWrapped(tpl.footerLine1, `700 ${baseSize}px ${monoFont}`, lineH);
    }
    if (tpl.footerLine2.trim()) {
      addCenteredWrapped(tpl.footerLine2, `500 ${smallSize}px ${monoFont}`, smallLineH);
    }
  }

  y += 28;
  canvas.height = Math.max(180, y);

  const finalCtx = canvas.getContext("2d");
  if (!finalCtx) {
    throw new Error("No se pudo renderizar la imagen del ticket.");
  }
  finalCtx.fillStyle = "#FFFFFF";
  finalCtx.fillRect(0, 0, canvas.width, canvas.height);

  for (const op of ops) {
    op(finalCtx);
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("No se pudo exportar el ticket como PNG."));
      },
      "image/png",
      1.0
    );
  });
}

export function generateReceiptPdfBlob(
  sale: PosSale,
  tpl: PosTicketTemplate
): Blob {
  const is58 = tpl.paperWidthMm === 58;
  const pageW = is58 ? 58 : 80;
  const marginX = is58 ? 3.5 : 4.5;
  const contentW = pageW - marginX * 2;
  const basePt = tpl.fontSize === "compact" ? 8 : tpl.fontSize === "large" ? 9.5 : 8.8;
  const smallPt = basePt - 1;
  const titlePt = basePt + 3.2;
  const totalPt = basePt + 3;
  const lineMm = basePt * 0.45;
  const smallLineMm = smallPt * 0.44;

  const renderPass = (doc: jsPDF): number => {
    let y = 7;

    const hr = () => {
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.3);
      doc.setLineDashPattern([1.2, 1.0], 0);
      doc.line(marginX, y, pageW - marginX, y);
      doc.setLineDashPattern([], 0);
    };

    const drawCentered = (txt: string, pt: number, bold: boolean, stepMm: number) => {
      const clean = txt.trim();
      if (!clean) return;
      doc.setFont("courier", bold ? "bold" : "normal");
      doc.setFontSize(pt);
      const lines = doc.splitTextToSize(clean, contentW) as string[];
      for (const l of lines) {
        doc.text(l, pageW / 2, y, { align: "center" });
        y += stepMm;
      }
    };

    const drawLeft = (txt: string, pt: number, bold: boolean, stepMm: number, indent = 0) => {
      const clean = txt.trim();
      if (!clean) return;
      doc.setFont("courier", bold ? "bold" : "normal");
      doc.setFontSize(pt);
      const lines = doc.splitTextToSize(clean, contentW - indent) as string[];
      for (const l of lines) {
        doc.text(l, marginX + indent, y);
        y += stepMm;
      }
    };

    const drawRow = (
      left: string,
      right: string,
      pt: number,
      leftBold: boolean,
      rightBold: boolean,
      stepMm: number,
      indent = 0
    ) => {
      doc.setFont("courier", rightBold ? "bold" : "normal");
      doc.setFontSize(pt);
      const rightW = doc.getTextWidth(right);
      if (right) {
        doc.text(right, pageW - marginX, y, { align: "right" });
      }
      doc.setFont("courier", leftBold ? "bold" : "normal");
      const maxLeftW = Math.max(12, contentW - indent - rightW - 2);
      let displayLeft = left;
      if (doc.getTextWidth(displayLeft) > maxLeftW) {
        while (displayLeft.length > 3 && doc.getTextWidth(`${displayLeft}...`) > maxLeftW) {
          displayLeft = displayLeft.slice(0, -1);
        }
        displayLeft = `${displayLeft}...`;
      }
      doc.text(displayLeft, marginX + indent, y);
      y += stepMm;
    };

    doc.setTextColor(0, 0, 0);

    if (tpl.showLogoMonogram) {
      const monogram = (tpl.storeTitle || "H").trim().slice(0, 1).toUpperCase() || "H";
      const r = 4.2;
      const cy = y + r - 1;
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.45);
      doc.circle(pageW / 2, cy, r, "S");
      doc.setFont("times", "bold");
      doc.setFontSize(12);
      doc.text(monogram, pageW / 2, cy + 1.4, { align: "center" });
      y += r * 2 + 2.5;
    }

    drawCentered(tpl.storeTitle, titlePt, true, titlePt * 0.44);
    drawCentered(tpl.storeSubtitle, basePt, true, lineMm);
    drawCentered(tpl.address, smallPt, false, smallLineMm);
    if (tpl.phone.trim()) {
      drawCentered(`Tel: ${tpl.phone.trim()}`, smallPt, false, smallLineMm);
    }
    drawCentered(tpl.cuitOrSocial, smallPt, false, smallLineMm);

    if (tpl.nonFiscalLegend.trim()) {
      y += 2;
      hr();
      y += 3.5;
      drawCentered(tpl.nonFiscalLegend.toUpperCase(), smallPt, true, smallLineMm);
      y += 1.5;
      hr();
      y += 4;
    } else {
      y += 2;
      hr();
      y += 4;
    }

    const hasMeta =
      tpl.showTicketNumber ||
      tpl.showTimestamp ||
      (tpl.showCustomerName && sale.customerName.trim()) ||
      sale.status === "voided";
    if (hasMeta) {
      if (tpl.showTicketNumber || tpl.showTimestamp) {
        drawRow(
          tpl.showTicketNumber
            ? `Ticket ${formatTicketNumber(sale.ticketNumber)}`
            : "Comprobante",
          tpl.showTimestamp ? formatSaleDateTime(sale.createdAt) : "",
          smallPt,
          true,
          true,
          smallLineMm
        );
      }
      if (tpl.showCustomerName && sale.customerName.trim()) {
        drawLeft(`Cliente: ${sale.customerName.trim()}`, basePt, false, lineMm);
      }
      if (sale.status === "voided") {
        y += 1;
        drawCentered("*** TICKET ANULADO ***", basePt, true, lineMm);
      }
      y += 1.5;
      hr();
      y += 4;
    }

    drawRow("PRODUCTO", "IMPORTE", smallPt, true, true, smallLineMm + 0.8);

    for (const item of sale.items) {
      const fullName = item.variantLabel
        ? `${item.nombre} (${item.variantLabel})`
        : item.nombre;
      const itemDto =
        item.discountAmount && item.discountAmount > 0 ? item.discountAmount : 0;
      const dtoText =
        itemDto > 0
          ? item.discountType === "percent" && item.discountValue
            ? `Dto. ${item.discountValue}% (-${formatARS(itemDto)})`
            : `Dto. -${formatARS(itemDto)}`
          : "";

      const isComboItem = Boolean(
        item.comboComponents && item.comboComponents.length > 0
      );
      const promoText =
        item.promoName && !isComboItem ? `Promo: ${item.promoName}` : "";

      if (tpl.showUnitBreakdown) {
        drawLeft(fullName, basePt, true, lineMm);
        if (tpl.showSku && item.codigoBarra) {
          drawLeft(`Cod: ${item.codigoBarra}`, smallPt, false, smallLineMm);
        }
        if (isComboItem) {
          for (const comp of item.comboComponents!) {
            const vPart = comp.variantLabel ? ` (${comp.variantLabel})` : "";
            drawLeft(
              `- ${comp.qty * item.qty}x ${comp.nombre}${vPart}`,
              smallPt,
              false,
              smallLineMm,
              2.5
            );
          }
        }
        drawRow(
          `${item.qty} x ${formatARS(item.unitPrice)}`,
          formatARS(item.lineTotal),
          basePt,
          false,
          true,
          lineMm,
          2.5
        );
        if (promoText) {
          drawLeft(promoText, smallPt, true, smallLineMm, 2.5);
        }
        if (dtoText) {
          drawLeft(dtoText, smallPt, true, smallLineMm, 2.5);
        }
      } else {
        drawRow(
          `${item.qty}x ${fullName}`,
          formatARS(item.lineTotal),
          basePt,
          true,
          true,
          lineMm
        );
        if (isComboItem) {
          for (const comp of item.comboComponents!) {
            const vPart = comp.variantLabel ? ` (${comp.variantLabel})` : "";
            drawLeft(
              `- ${comp.qty * item.qty}x ${comp.nombre}${vPart}`,
              smallPt,
              false,
              smallLineMm,
              2.5
            );
          }
        }
        if (promoText) {
          drawLeft(promoText, smallPt, true, smallLineMm, 2.5);
        }
        if (dtoText) {
          drawLeft(dtoText, smallPt, true, smallLineMm, 2.5);
        }
      }
      y += 1.5;
    }

    y += 1;
    hr();
    y += 4;

    if (sale.adjustmentAmount !== 0) {
      drawRow("Subtotal", formatARS(sale.subtotal), basePt, false, true, lineMm);
      const adjLbl =
        sale.adjustmentLabel.trim() ||
        (sale.adjustmentAmount < 0 ? "Descuento" : "Recargo");
      const sign = sale.adjustmentAmount > 0 ? "+" : "-";
      drawRow(
        adjLbl,
        `${sign}${formatARS(Math.abs(sale.adjustmentAmount))}`,
        basePt,
        false,
        true,
        lineMm
      );
      y += 1;
    }

    drawRow("TOTAL", formatARS(sale.total), totalPt, true, true, totalPt * 0.48);

    if (tpl.showPaymentBreakdown && sale.payments.length > 0) {
      y += 1.5;
      hr();
      y += 4;
      for (const p of sale.payments) {
        const lbl = p.reference ? `${p.method} (${p.reference})` : p.method;
        drawRow(lbl, formatARS(p.amount), basePt, false, true, lineMm);
      }
      if (sale.cashTendered !== null && sale.cashTendered > 0) {
        drawRow("Abona con", formatARS(sale.cashTendered), basePt, false, true, lineMm);
      }
      if (sale.changeDue !== null && sale.changeDue > 0) {
        drawRow("Vuelto", formatARS(sale.changeDue), basePt, true, true, lineMm);
      }
    }

    if (tpl.footerLine1.trim() || tpl.footerLine2.trim()) {
      y += 2;
      hr();
      y += 4;
      if (tpl.footerLine1.trim()) {
        drawCentered(tpl.footerLine1, basePt, true, lineMm);
      }
      if (tpl.footerLine2.trim()) {
        drawCentered(tpl.footerLine2, smallPt, false, smallLineMm);
      }
    }

    return y + 7;
  };

  // Dry run to measure exact roll height
  const measureDoc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: [pageW, 400],
  });
  const totalHeight = Math.max(85, Math.ceil(renderPass(measureDoc)));

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: [pageW, totalHeight],
  });
  renderPass(doc);
  return doc.output("blob");
}
