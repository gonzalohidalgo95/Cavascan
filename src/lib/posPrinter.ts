import type { PosSale, PosTicketTemplate } from "../types/wine";
import { formatARS } from "./storage";
import type { SerialPortLike } from "./barcodeUtils";

const TEMPLATE_STORAGE_KEY = "cavascan_pos_ticket_template_v1";
const LOCAL_SALES_STORAGE_KEY = "cavascan_pos_sales_cache_v1";

export const DEFAULT_POS_TICKET_TEMPLATE: PosTicketTemplate = {
  paperWidthMm: 80,
  fontSize: "normal",
  storeTitle: "Hermelinda – Almacén de vinos",
  storeSubtitle: "Vinoteca & Bebidas seleccionadas",
  address: "",
  phone: "",
  cuitOrSocial: "",
  nonFiscalLegend: "DOCUMENTO NO VÁLIDO COMO FACTURA",
  footerLine1: "¡Gracias por elegirnos!",
  footerLine2: "Conserve este comprobante interno para cambios dentro de las 48 hs.",
  showLogoMonogram: true,
  showTicketNumber: true,
  showTimestamp: true,
  showCustomerName: true,
  showSku: true,
  showUnitBreakdown: true,
  showPaymentBreakdown: true,
  autoCut: true,
  transferAlias: "",
  nextTicketNumber: 1,
};

export function sanitizePosTicketTemplate(
  raw: Partial<PosTicketTemplate> | null | undefined,
  fallbackStoreName?: string
): PosTicketTemplate {
  const base: PosTicketTemplate = {
    ...DEFAULT_POS_TICKET_TEMPLATE,
    ...(fallbackStoreName?.trim()
      ? { storeTitle: fallbackStoreName.trim().slice(0, 120) }
      : {}),
  };
  if (!raw || typeof raw !== "object") return base;

  const str = (v: unknown, def: string, max: number) =>
    typeof v === "string" ? v.slice(0, max) : def;
  const bool = (v: unknown, def: boolean) =>
    typeof v === "boolean" ? v : def;

  return {
    paperWidthMm: raw.paperWidthMm === 58 ? 58 : 80,
    fontSize:
      raw.fontSize === "compact" || raw.fontSize === "large"
        ? raw.fontSize
        : "normal",
    storeTitle: str(raw.storeTitle, base.storeTitle, 120),
    storeSubtitle: str(raw.storeSubtitle, base.storeSubtitle, 120),
    address: str(raw.address, base.address, 160),
    phone: str(raw.phone, base.phone, 60),
    cuitOrSocial: str(raw.cuitOrSocial, base.cuitOrSocial, 80),
    nonFiscalLegend: str(raw.nonFiscalLegend, base.nonFiscalLegend, 120),
    footerLine1: str(raw.footerLine1, base.footerLine1, 160),
    footerLine2: str(raw.footerLine2, base.footerLine2, 160),
    showLogoMonogram: bool(raw.showLogoMonogram, base.showLogoMonogram),
    showTicketNumber: bool(raw.showTicketNumber, base.showTicketNumber),
    showTimestamp: bool(raw.showTimestamp, base.showTimestamp),
    showCustomerName: bool(raw.showCustomerName, base.showCustomerName),
    showSku: bool(raw.showSku, base.showSku),
    showUnitBreakdown: bool(raw.showUnitBreakdown, base.showUnitBreakdown),
    showPaymentBreakdown: bool(raw.showPaymentBreakdown, base.showPaymentBreakdown),
    autoCut: bool(raw.autoCut, base.autoCut),
    transferAlias: str(raw.transferAlias, base.transferAlias, 80),
    nextTicketNumber:
      typeof raw.nextTicketNumber === "number" &&
      Number.isFinite(raw.nextTicketNumber) &&
      raw.nextTicketNumber >= 1
        ? Math.min(99_999_999, Math.round(raw.nextTicketNumber))
        : base.nextTicketNumber,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
  };
}

export function loadLocalPosTicketTemplate(
  fallbackStoreName?: string
): PosTicketTemplate {
  if (typeof localStorage === "undefined") {
    return sanitizePosTicketTemplate(null, fallbackStoreName);
  }
  try {
    const raw = localStorage.getItem(TEMPLATE_STORAGE_KEY);
    if (!raw) return sanitizePosTicketTemplate(null, fallbackStoreName);
    return sanitizePosTicketTemplate(
      JSON.parse(raw) as Partial<PosTicketTemplate>,
      fallbackStoreName
    );
  } catch {
    return sanitizePosTicketTemplate(null, fallbackStoreName);
  }
}

export function saveLocalPosTicketTemplate(tpl: PosTicketTemplate): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(tpl));
  } catch {
    // Ignore storage limits
  }
}

export function loadLocalPosSalesCache(uid: string): PosSale[] {
  if (typeof localStorage === "undefined" || !uid) return [];
  try {
    const raw = localStorage.getItem(`${LOCAL_SALES_STORAGE_KEY}:${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PosSale[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalPosSalesCache(uid: string, sales: PosSale[]): void {
  if (typeof localStorage === "undefined" || !uid) return;
  try {
    localStorage.setItem(
      `${LOCAL_SALES_STORAGE_KEY}:${uid}`,
      JSON.stringify(sales.slice(0, 120))
    );
  } catch {
    // Ignore quota errors
  }
}

const PRINTER_PREFS_STORAGE_KEY = "cavascan_pos_printer_prefs_v1";

export interface PosPrinterPrefs {
  baudRate: number;
  usbVendorId?: number;
  usbProductId?: number;
  autoPrintOnConfirm: boolean;
  systemPrinterName: string;
}

export function loadLocalPosPrinterPrefs(): PosPrinterPrefs {
  const defaults: PosPrinterPrefs = {
    baudRate: 9600,
    autoPrintOnConfirm: true,
    systemPrinterName: "",
  };
  if (typeof localStorage === "undefined") return defaults;
  try {
    const raw = localStorage.getItem(PRINTER_PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PosPrinterPrefs>;
    return {
      baudRate:
        typeof parsed.baudRate === "number" && parsed.baudRate > 0
          ? parsed.baudRate
          : 9600,
      usbVendorId:
        typeof parsed.usbVendorId === "number" ? parsed.usbVendorId : undefined,
      usbProductId:
        typeof parsed.usbProductId === "number" ? parsed.usbProductId : undefined,
      autoPrintOnConfirm:
        typeof parsed.autoPrintOnConfirm === "boolean"
          ? parsed.autoPrintOnConfirm
          : true,
      systemPrinterName:
        typeof parsed.systemPrinterName === "string"
          ? parsed.systemPrinterName.slice(0, 80)
          : "",
    };
  } catch {
    return defaults;
  }
}

export function saveLocalPosPrinterPrefs(prefs: PosPrinterPrefs): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(PRINTER_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage limits
  }
}

export function formatTicketNumber(num: number): string {
  return `#${String(Math.max(1, Math.round(num || 1))).padStart(5, "0")}`;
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
    const spaces = width - cleanLeft.length - cleanRight.length;
    return `${cleanLeft}${" ".repeat(spaces)}${cleanRight}`;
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
    if (!current) {
      current = w.slice(0, width);
    } else if (current.length + 1 + w.length <= width) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      current = w.slice(0, width);
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function buildReceiptPlainText(
  sale: PosSale,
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
  if (tpl.nonFiscalLegend.trim()) {
    lines.push(...wrapLine(tpl.nonFiscalLegend.toUpperCase(), cols));
    lines.push(hr);
  }

  if (tpl.showTicketNumber || tpl.showTimestamp) {
    const left = tpl.showTicketNumber
      ? `Ticket ${formatTicketNumber(sale.ticketNumber)}`
      : "Comprobante";
    const right = tpl.showTimestamp
      ? new Date(sale.createdAt).toLocaleString("es-AR", {
          day: "2-digit",
          month: "2-digit",
          year: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
    lines.push(right ? padTwoCols(left, right, cols) : left);
  }

  if (tpl.showCustomerName && sale.customerName.trim()) {
    lines.push(...wrapLine(`Cliente: ${sale.customerName}`, cols));
  }
  if (sale.status === "voided") {
    lines.push("*** TICKET ANULADO ***");
  }

  lines.push(hr);
  for (const item of sale.items) {
    const label = item.variantLabel
      ? `${item.nombre} (${item.variantLabel})`
      : item.nombre;
    const itemDto = item.discountAmount && item.discountAmount > 0 ? item.discountAmount : 0;
    const dtoTag =
      itemDto > 0
        ? item.discountType === "percent" && item.discountValue
          ? `  Dto. ${item.discountValue}% (-${formatARS(itemDto)})`
          : `  Dto. -${formatARS(itemDto)}`
        : "";
    const isComboItem = Boolean(
      item.comboComponents && item.comboComponents.length > 0
    );
    const promoTag =
      item.promoName && !isComboItem ? `  Promo: ${item.promoName}` : "";
    if (tpl.showUnitBreakdown) {
      lines.push(...wrapLine(label, cols));
      if (tpl.showSku && item.codigoBarra) {
        lines.push(...wrapLine(`Cod: ${item.codigoBarra}`, cols));
      }
      if (isComboItem) {
        for (const comp of item.comboComponents!) {
          const vPart = comp.variantLabel ? ` (${comp.variantLabel})` : "";
          lines.push(
            ...wrapLine(`  - ${comp.qty * item.qty}x ${comp.nombre}${vPart}`, cols)
          );
        }
      }
      lines.push(
        padTwoCols(
          `  ${item.qty} x ${formatARS(item.unitPrice)}`,
          formatARS(item.lineTotal),
          cols
        )
      );
      if (promoTag) {
        lines.push(...wrapLine(promoTag, cols));
      }
      if (dtoTag) {
        lines.push(...wrapLine(dtoTag, cols));
      }
    } else {
      lines.push(
        padTwoCols(`${item.qty}x ${label}`, formatARS(item.lineTotal), cols)
      );
      if (isComboItem) {
        for (const comp of item.comboComponents!) {
          const vPart = comp.variantLabel ? ` (${comp.variantLabel})` : "";
          lines.push(
            ...wrapLine(`  - ${comp.qty * item.qty}x ${comp.nombre}${vPart}`, cols)
          );
        }
      }
      if (promoTag) {
        lines.push(...wrapLine(promoTag, cols));
      }
      if (dtoTag) {
        lines.push(...wrapLine(dtoTag, cols));
      }
    }
  }

  lines.push(hr);
  if (sale.adjustmentAmount !== 0) {
    lines.push(padTwoCols("Subtotal", formatARS(sale.subtotal), cols));
    const adjLabel =
      sale.adjustmentLabel.trim() ||
      (sale.adjustmentAmount < 0 ? "Descuento" : "Recargo");
    const sign = sale.adjustmentAmount > 0 ? "+" : "-";
    lines.push(
      padTwoCols(
        adjLabel,
        `${sign}${formatARS(Math.abs(sale.adjustmentAmount))}`,
        cols
      )
    );
  }
  lines.push(padTwoCols("TOTAL", formatARS(sale.total), cols));

  if (tpl.showPaymentBreakdown && sale.payments.length > 0) {
    lines.push(hr);
    for (const p of sale.payments) {
      const lbl = p.reference ? `${p.method} (${p.reference})` : p.method;
      lines.push(padTwoCols(lbl, formatARS(p.amount), cols));
    }
    if (sale.cashTendered !== null && sale.cashTendered > 0) {
      lines.push(padTwoCols("Recibido", formatARS(sale.cashTendered), cols));
    }
    if (sale.changeDue !== null && sale.changeDue > 0) {
      lines.push(padTwoCols("Vuelto", formatARS(sale.changeDue), cols));
    }
  }

  if (tpl.footerLine1.trim() || tpl.footerLine2.trim()) {
    lines.push(hr);
    if (tpl.footerLine1.trim()) lines.push(...wrapLine(tpl.footerLine1, cols));
    if (tpl.footerLine2.trim()) lines.push(...wrapLine(tpl.footerLine2, cols));
  }

  return lines.join("\n");
}

export async function printEscPosReceiptToSerial(
  port: SerialPortLike,
  sale: PosSale,
  tpl: PosTicketTemplate
): Promise<void> {
  if (!port.writable) {
    throw new Error("El puerto USB/Serie de la impresora no está listo para escritura.");
  }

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

  // ESC @ : Initialize printer
  pushBytes(0x1b, 0x40);
  // ESC a 1 : Center align
  pushBytes(0x1b, 0x61, 0x01);

  if (tpl.storeTitle.trim()) {
    // Bold + Double height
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
  if (tpl.nonFiscalLegend.trim()) {
    pushBytes(0x1b, 0x45, 0x01);
    for (const l of wrapLine(tpl.nonFiscalLegend.toUpperCase(), cols)) {
      pushTextLine(l);
    }
    pushBytes(0x1b, 0x45, 0x00);
    pushTextLine(hr);
  }

  // ESC a 0 : Left align
  pushBytes(0x1b, 0x61, 0x00);
  if (tpl.showTicketNumber || tpl.showTimestamp) {
    const left = tpl.showTicketNumber
      ? `Ticket ${formatTicketNumber(sale.ticketNumber)}`
      : "Comprobante";
    const right = tpl.showTimestamp
      ? new Date(sale.createdAt).toLocaleString("es-AR", {
          day: "2-digit",
          month: "2-digit",
          year: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
    pushTextLine(right ? padTwoCols(left, right, cols) : left);
  }
  if (tpl.showCustomerName && sale.customerName.trim()) {
    for (const l of wrapLine(`Cliente: ${sale.customerName}`, cols)) {
      pushTextLine(l);
    }
  }
  if (sale.status === "voided") {
    pushBytes(0x1b, 0x61, 0x01, 0x1b, 0x45, 0x01);
    pushTextLine("*** TICKET ANULADO ***");
    pushBytes(0x1b, 0x45, 0x00, 0x1b, 0x61, 0x00);
  }

  pushTextLine(hr);
  for (const item of sale.items) {
    const label = item.variantLabel
      ? `${item.nombre} (${item.variantLabel})`
      : item.nombre;
    const itemDto = item.discountAmount && item.discountAmount > 0 ? item.discountAmount : 0;
    const dtoTag =
      itemDto > 0
        ? item.discountType === "percent" && item.discountValue
          ? `  Dto. ${item.discountValue}% (-${formatARS(itemDto)})`
          : `  Dto. -${formatARS(itemDto)}`
        : "";
    const isComboItem = Boolean(
      item.comboComponents && item.comboComponents.length > 0
    );
    const promoTag =
      item.promoName && !isComboItem ? `  Promo: ${item.promoName}` : "";
    if (tpl.showUnitBreakdown) {
      for (const l of wrapLine(label, cols)) pushTextLine(l);
      if (tpl.showSku && item.codigoBarra) {
        for (const l of wrapLine(`Cod: ${item.codigoBarra}`, cols)) {
          pushTextLine(l);
        }
      }
      if (isComboItem) {
        for (const comp of item.comboComponents!) {
          const vPart = comp.variantLabel ? ` (${comp.variantLabel})` : "";
          for (const l of wrapLine(
            `  - ${comp.qty * item.qty}x ${comp.nombre}${vPart}`,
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
      if (promoTag) {
        for (const l of wrapLine(promoTag, cols)) pushTextLine(l);
      }
      if (dtoTag) {
        for (const l of wrapLine(dtoTag, cols)) pushTextLine(l);
      }
    } else {
      pushTextLine(
        padTwoCols(`${item.qty}x ${label}`, formatARS(item.lineTotal), cols)
      );
      if (isComboItem) {
        for (const comp of item.comboComponents!) {
          const vPart = comp.variantLabel ? ` (${comp.variantLabel})` : "";
          for (const l of wrapLine(
            `  - ${comp.qty * item.qty}x ${comp.nombre}${vPart}`,
            cols
          )) {
            pushTextLine(l);
          }
        }
      }
      if (promoTag) {
        for (const l of wrapLine(promoTag, cols)) pushTextLine(l);
      }
      if (dtoTag) {
        for (const l of wrapLine(dtoTag, cols)) pushTextLine(l);
      }
    }
  }

  pushTextLine(hr);
  if (sale.adjustmentAmount !== 0) {
    pushTextLine(padTwoCols("Subtotal", formatARS(sale.subtotal), cols));
    const adjLabel =
      sale.adjustmentLabel.trim() ||
      (sale.adjustmentAmount < 0 ? "Descuento" : "Recargo");
    const sign = sale.adjustmentAmount > 0 ? "+" : "-";
    pushTextLine(
      padTwoCols(
        adjLabel,
        `${sign}${formatARS(Math.abs(sale.adjustmentAmount))}`,
        cols
      )
    );
  }

  // Bold + Double height TOTAL
  pushBytes(0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01);
  pushTextLine(padTwoCols("TOTAL", formatARS(sale.total), cols));
  pushBytes(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);

  if (tpl.showPaymentBreakdown && sale.payments.length > 0) {
    pushTextLine(hr);
    for (const p of sale.payments) {
      const lbl = p.reference ? `${p.method} (${p.reference})` : p.method;
      pushTextLine(padTwoCols(lbl, formatARS(p.amount), cols));
    }
    if (sale.cashTendered !== null && sale.cashTendered > 0) {
      pushTextLine(padTwoCols("Recibido", formatARS(sale.cashTendered), cols));
    }
    if (sale.changeDue !== null && sale.changeDue > 0) {
      pushTextLine(padTwoCols("Vuelto", formatARS(sale.changeDue), cols));
    }
  }

  pushBytes(0x1b, 0x61, 0x01);
  if (tpl.footerLine1.trim() || tpl.footerLine2.trim()) {
    pushTextLine(hr);
    if (tpl.footerLine1.trim()) {
      for (const l of wrapLine(tpl.footerLine1, cols)) pushTextLine(l);
    }
    if (tpl.footerLine2.trim()) {
      for (const l of wrapLine(tpl.footerLine2, cols)) pushTextLine(l);
    }
  }

  // Feed 4 lines
  pushBytes(0x1b, 0x64, 0x04);
  if (tpl.autoCut) {
    // GS V 66 0 : Partial paper cut
    pushBytes(0x1d, 0x56, 0x42, 0x00);
  }

  const writer = port.writable.getWriter();
  try {
    await writer.write(new Uint8Array(chunks));
  } finally {
    writer.releaseLock();
  }
}

export function createSamplePosSale(ticketNumber = 42): PosSale {
  const nowIso = new Date().toISOString();
  return {
    id: "sample_preview",
    ticketNumber,
    customerName: "Consumidor Final",
    notes: "",
    items: [
      {
        wineId: "sample_1",
        variantId: "",
        nombre: "Catalpa Malbec",
        variantLabel: "Malbec · 2022",
        codigoBarra: "7791234567890",
        qty: 2,
        unitPrice: 14500,
        lineTotal: 29000,
      },
      {
        wineId: "sample_2",
        variantId: "",
        nombre: "Gin Heredero London Dry",
        variantLabel: "750 ml",
        codigoBarra: "HER-GIN-750",
        qty: 1,
        unitPrice: 21000,
        lineTotal: 21000,
      },
    ],
    subtotal: 50000,
    adjustmentAmount: -5000,
    adjustmentLabel: "Dto. 10% Efectivo",
    total: 45000,
    paymentMethod: "Efectivo",
    payments: [{ method: "Efectivo", amount: 45000, reference: "" }],
    cashTendered: 50000,
    changeDue: 5000,
    stockUpdated: true,
    status: "completed",
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}
