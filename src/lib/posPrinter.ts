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
  nextQuoteNumber: 1,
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
    nextQuoteNumber:
      typeof raw.nextQuoteNumber === "number" &&
      Number.isFinite(raw.nextQuoteNumber) &&
      raw.nextQuoteNumber >= 1
        ? Math.min(99_999_999, Math.round(raw.nextQuoteNumber))
        : base.nextQuoteNumber ?? 1,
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

export type PosPrinterConnectionType = "serial" | "network" | "system";
export type PosFiscalMode = "none" | "afip_electronic_qr" | "afip_fiscal_bridge";
export type PosFiscalBrand = "hasar" | "epson" | "generic";

export interface PosPrinterPrefs {
  connectionType: PosPrinterConnectionType;
  baudRate: number;
  usbVendorId?: number;
  usbProductId?: number;
  autoPrintOnConfirm: boolean;
  autoReconnectUsb: boolean;
  systemPrinterName: string;
  // Network / IP printing (ideal for Safari, LAN and local bridges)
  networkEndpoint: string;
  networkTimeoutMs: number;
  // AFIP Fiscal Controller & Factura Electrónica
  fiscalMode: PosFiscalMode;
  fiscalBridgeUrl: string;
  fiscalBrand: PosFiscalBrand;
  fiscalPointOfSale: number;
}

export function loadLocalPosPrinterPrefs(): PosPrinterPrefs {
  const defaults: PosPrinterPrefs = {
    connectionType: "serial",
    baudRate: 9600,
    autoPrintOnConfirm: true,
    autoReconnectUsb: true,
    systemPrinterName: "",
    networkEndpoint: "http://127.0.0.1:9005/print",
    networkTimeoutMs: 3500,
    fiscalMode: "none",
    fiscalBridgeUrl: "http://127.0.0.1:9005",
    fiscalBrand: "hasar",
    fiscalPointOfSale: 1,
  };
  if (typeof localStorage === "undefined") return defaults;
  try {
    const raw = localStorage.getItem(PRINTER_PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PosPrinterPrefs>;
    return {
      connectionType:
        parsed.connectionType === "network" ||
        parsed.connectionType === "system" ||
        parsed.connectionType === "serial"
          ? parsed.connectionType
          : "serial",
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
      autoReconnectUsb:
        typeof parsed.autoReconnectUsb === "boolean"
          ? parsed.autoReconnectUsb
          : true,
      systemPrinterName:
        typeof parsed.systemPrinterName === "string"
          ? parsed.systemPrinterName.slice(0, 80)
          : "",
      networkEndpoint:
        typeof parsed.networkEndpoint === "string" && parsed.networkEndpoint.trim()
          ? parsed.networkEndpoint.trim().slice(0, 200)
          : "http://127.0.0.1:9005/print",
      networkTimeoutMs:
        typeof parsed.networkTimeoutMs === "number" && parsed.networkTimeoutMs > 500
          ? Math.min(15000, parsed.networkTimeoutMs)
          : 3500,
      fiscalMode:
        parsed.fiscalMode === "afip_electronic_qr" ||
        parsed.fiscalMode === "afip_fiscal_bridge"
          ? parsed.fiscalMode
          : "none",
      fiscalBridgeUrl:
        typeof parsed.fiscalBridgeUrl === "string" && parsed.fiscalBridgeUrl.trim()
          ? parsed.fiscalBridgeUrl.trim().slice(0, 200)
          : "http://127.0.0.1:9005",
      fiscalBrand:
        parsed.fiscalBrand === "epson" || parsed.fiscalBrand === "generic"
          ? parsed.fiscalBrand
          : "hasar",
      fiscalPointOfSale:
        typeof parsed.fiscalPointOfSale === "number" && parsed.fiscalPointOfSale >= 1
          ? Math.min(9999, Math.round(parsed.fiscalPointOfSale))
          : 1,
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

export function buildEscPosReceiptBytes(
  sale: PosSale,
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

  return new Uint8Array(chunks);
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function printEscPosReceiptToSerial(
  port: SerialPortLike,
  sale: PosSale,
  tpl: PosTicketTemplate
): Promise<void> {
  if (!port.writable) {
    throw new Error("El puerto USB/Serie de la impresora no está listo para escritura.");
  }
  const bytes = buildEscPosReceiptBytes(sale, tpl);
  const writer = port.writable.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

export async function printReceiptToNetworkEndpoint(
  endpoint: string,
  sale: PosSale,
  tpl: PosTicketTemplate,
  timeoutMs = 4000
): Promise<{ ok: boolean; message?: string }> {
  const cleanEndpoint = endpoint.trim();
  if (!cleanEndpoint) {
    throw new Error("No se especificó la dirección IP o endpoint de red de la impresora.");
  }

  const rawBytes = buildEscPosReceiptBytes(sale, tpl);
  const base64Bytes = uint8ArrayToBase64(rawBytes);
  const plainText = buildReceiptPlainText(sale, tpl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(cleanEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        action: "print_ticket",
        ticketNumber: sale.ticketNumber,
        paperWidthMm: tpl.paperWidthMm,
        total: sale.total,
        plainText,
        escPosBase64: base64Bytes,
        sale,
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
    return { ok: true, message: `Ticket #${sale.ticketNumber} impreso por red/IP.` };
  } catch (err: unknown) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(
        `Tiempo de espera agotado (${timeoutMs / 1000}s) conectando a ${cleanEndpoint}. Verificá que la impresora o puente local esté encendido.`
      );
    }
    throw err;
  }
}

export async function testNetworkPrinterEndpoint(
  endpoint: string,
  timeoutMs = 3000
): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const clean = endpoint.trim();
  if (!clean) return { ok: false, latencyMs: 0, error: "Endpoint vacío" };
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(clean, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "ping", timestamp: Date.now() }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Math.round(performance.now() - start);
    if (!res.ok) {
      return {
        ok: false,
        latencyMs,
        error: `Servicio respondió con código HTTP ${res.status}`,
      };
    }
    return { ok: true, latencyMs };
  } catch (err: unknown) {
    clearTimeout(timer);
    const latencyMs = Math.round(performance.now() - start);
    const msg =
      err instanceof Error
        ? err.name === "AbortError"
          ? "Tiempo de espera agotado"
          : err.message
        : "Sin conexión con la impresora";
    return { ok: false, latencyMs, error: msg };
  }
}

export interface AfipFiscalTicketPayload {
  puntoDeVenta: number;
  tipoComprobante: "TICKET_FACTURA_B" | "TICKET_FACTURA_A" | "TICKET_NO_FISCAL";
  numeroTicketInterno: number;
  cliente: {
    nombre: string;
    tipoDoc: "DNI" | "CUIT" | "SIN_IDENTIFICAR";
    nroDoc: string;
    domicilio?: string;
  };
  items: {
    codigo?: string;
    descripcion: string;
    cantidad: number;
    precioUnitario: number;
    tasaIva: number; // Ej: 21.0
    descuentoUnitario?: number;
    totalItem: number;
  }[];
  ajuste: {
    monto: number;
    etiqueta: string;
  };
  total: number;
  pagos: {
    codigoAfip: string;
    medio: string;
    importe: number;
  }[];
  pieDeTicket?: string;
  fechaEmision: string;
}

export function buildAfipFiscalTicketPayload(
  sale: PosSale,
  tpl: PosTicketTemplate,
  prefs: PosPrinterPrefs
): AfipFiscalTicketPayload {
  const hasCuit = /^\d{11}$/.test(sale.customerCuitOrDni?.replace(/\D/g, "") || "");
  const isFacturaA = hasCuit && sale.customerTaxStatus === "RI";

  const mapPaymentToAfipCode = (method: string): string => {
    const m = method.toLowerCase();
    if (m.includes("efectivo")) return "01"; // Efectivo
    if (m.includes("debito") || m.includes("débito")) return "02"; // Débito
    if (m.includes("credito") || m.includes("crédito")) return "03"; // Crédito
    if (m.includes("transfer") || m.includes("qr")) return "04"; // Medios electrónicos
    if (m.includes("cuenta") || m.includes("cte")) return "05"; // Cuenta Corriente
    return "99"; // Otros
  };

  return {
    puntoDeVenta: prefs.fiscalPointOfSale || 1,
    tipoComprobante: isFacturaA ? "TICKET_FACTURA_A" : "TICKET_FACTURA_B",
    numeroTicketInterno: sale.ticketNumber,
    cliente: {
      nombre: sale.customerName.trim() || "Consumidor Final",
      tipoDoc: hasCuit ? "CUIT" : sale.customerCuitOrDni ? "DNI" : "SIN_IDENTIFICAR",
      nroDoc: (sale.customerCuitOrDni || "").replace(/\D/g, ""),
      domicilio: sale.customerAddress || "",
    },
    items: sale.items.map((i) => ({
      codigo: i.codigoBarra,
      descripcion: i.variantLabel ? `${i.nombre} (${i.variantLabel})` : i.nombre,
      cantidad: i.qty,
      precioUnitario: i.unitPrice,
      tasaIva: 21.0,
      descuentoUnitario: i.discountAmount ? i.discountAmount / i.qty : 0,
      totalItem: i.lineTotal,
    })),
    ajuste: {
      monto: sale.adjustmentAmount,
      etiqueta: sale.adjustmentLabel || "",
    },
    total: sale.total,
    pagos: sale.payments.map((p) => ({
      codigoAfip: mapPaymentToAfipCode(p.method),
      medio: p.method,
      importe: p.amount,
    })),
    pieDeTicket: tpl.footerLine1 || "Gracias por su compra",
    fechaEmision: new Date().toISOString(),
  };
}

export async function sendAfipFiscalTicket(
  bridgeUrl: string,
  payload: AfipFiscalTicketPayload,
  timeoutMs = 6000
): Promise<{ ok: boolean; fiscalNumber?: string; message?: string }> {
  const clean = bridgeUrl.trim().replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${clean}/fiscal/ticket`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      const err = await res.text().catch(() => "");
      throw new Error(`Error en controlador fiscal: ${err || res.statusText}`);
    }
    const data = (await res.json().catch(() => ({}))) as {
      fiscalNumber?: string;
      message?: string;
    };
    return {
      ok: true,
      fiscalNumber: data.fiscalNumber,
      message: data.message || `Ticket Fiscal emitido correctamente.`,
    };
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

export async function sendAfipFiscalZClosure(
  bridgeUrl: string,
  puntoDeVenta = 1,
  timeoutMs = 8000
): Promise<{ ok: boolean; zNumber?: string; message?: string }> {
  const clean = bridgeUrl.trim().replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${clean}/fiscal/cierre-z`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ puntoDeVenta, fecha: new Date().toISOString() }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      const err = await res.text().catch(() => "");
      throw new Error(`Error al emitir Cierre Z fiscal: ${err || res.statusText}`);
    }
    const data = (await res.json().catch(() => ({}))) as {
      zNumber?: string;
      message?: string;
    };
    return {
      ok: true,
      zNumber: data.zNumber,
      message: data.message || `Cierre Z Fiscal realizado con éxito.`,
    };
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

export async function testAfipFiscalBridge(
  bridgeUrl: string,
  timeoutMs = 3000
): Promise<{ ok: boolean; latencyMs: number; status?: string; error?: string }> {
  const clean = bridgeUrl.trim().replace(/\/+$/, "");
  if (!clean) return { ok: false, latencyMs: 0, error: "URL de puente fiscal vacía" };
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${clean}/fiscal/status`, {
      method: "GET",
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Math.round(performance.now() - start);
    if (!res.ok) {
      return {
        ok: false,
        latencyMs,
        error: `Puente fiscal respondió con código HTTP ${res.status}`,
      };
    }
    const data = (await res.json().catch(() => ({}))) as { status?: string };
    return { ok: true, latencyMs, status: data.status || "Operativo" };
  } catch (err: unknown) {
    clearTimeout(timer);
    const latencyMs = Math.round(performance.now() - start);
    return {
      ok: false,
      latencyMs,
      error:
        err instanceof Error
          ? err.name === "AbortError"
            ? "Tiempo de espera agotado"
            : err.message
          : "Sin conexión con el puente fiscal",
    };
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
