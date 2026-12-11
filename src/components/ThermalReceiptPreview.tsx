import { useEffect, useState } from "react";
import {
  formatCuitDisplay,
  getArcaCbteShortName,
  type ArcaConfig,
  type ArcaInvoiceRecord,
} from "../types/arca";
import type { PosSale, PosTicketTemplate } from "../types/wine";
import type { CreditNote } from "../types/erp";
import {
  formatQuoteNumber,
  getEffectiveQuoteStatus,
  type QuoteRecord,
} from "../types/quotes";
import {
  formatArcaEmitterIvaLabel,
  formatArcaYyyymmdd,
  generateArcaQrDataUrl,
} from "../lib/arcaReceipt";
import { formatIsoDateAr } from "../lib/quoteExport";
import { formatARS } from "../lib/storage";
import { formatTicketNumber } from "../lib/posPrinter";

interface ThermalReceiptPreviewProps {
  sale?: PosSale;
  creditNote?: CreditNote;
  quote?: QuoteRecord;
  arcaInvoice?: ArcaInvoiceRecord;
  arcaConfig?: ArcaConfig | null;
  template: PosTicketTemplate;
  printMode?: boolean;
}

export default function ThermalReceiptPreview({
  sale,
  creditNote,
  quote,
  arcaInvoice,
  arcaConfig,
  template,
  printMode = false,
}: ThermalReceiptPreviewProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>("");

  useEffect(() => {
    let active = true;
    if (!arcaInvoice?.qrUrl) {
      setQrDataUrl("");
      return;
    }
    void generateArcaQrDataUrl(arcaInvoice.qrUrl).then((url) => {
      if (active) setQrDataUrl(url);
    });
    return () => {
      active = false;
    };
  }, [arcaInvoice?.qrUrl]);
  const is58 = template.paperWidthMm === 58;
  const widthCss = is58 ? "58mm" : "80mm";
  const screenWidthClass = is58 ? "w-[238px]" : "w-[316px]";

  const fontSizeClass =
    template.fontSize === "compact"
      ? "text-[11px] leading-[1.35]"
      : template.fontSize === "large"
        ? "text-[13px] leading-[1.45]"
        : "text-[12px] leading-[1.4]";

  const titleClass =
    template.fontSize === "compact"
      ? "text-[15px]"
      : template.fontSize === "large"
        ? "text-[18px]"
        : "text-[16.5px]";

  const initialMonogram =
    (template.storeTitle || "H").trim().slice(0, 1).toUpperCase() || "H";

  const monoFamilyStyle = printMode
    ? { fontFamily: 'ui-monospace, "Consolas", "Liberation Mono", "Courier New", monospace' }
    : undefined;

  if (arcaInvoice) {
    const emitterTitle =
      arcaConfig?.razonSocial?.trim() || template.storeTitle.trim() || "Comercio";
    const emitterCuit = arcaConfig?.cuit
      ? formatCuitDisplay(arcaConfig.cuit)
      : template.cuitOrSocial;
    const emitterAddress =
      arcaConfig?.domicilioFiscal?.trim() || template.address.trim();

    return (
      <div
        style={
          printMode
            ? {
                width: widthCss,
                margin: 0,
                padding: "2.5mm 3mm",
                color: "#000000",
                backgroundColor: "#ffffff",
                ...monoFamilyStyle,
              }
            : { color: "#000000" }
        }
        className={`${
          printMode
            ? "bg-white text-black font-mono"
            : `${screenWidthClass} mx-auto bg-white text-black font-mono px-4 py-5 border border-[#E6DFD5] shadow-sm rounded-sm`
        } ${fontSizeClass} select-text antialiased-none`}
      >
        {/* Official Emitter Header */}
        <div className="text-center flex flex-col items-center gap-0.5 text-black">
          <p className={`${titleClass} font-bold tracking-tight text-black`}>
            {emitterTitle}
          </p>
          {arcaConfig?.fantasiaName?.trim() && (
            <p className="text-[0.92em] font-semibold text-black">
              {arcaConfig.fantasiaName}
            </p>
          )}
          {emitterCuit && (
            <p className="text-[0.92em] font-semibold text-black tabular-nums">
              CUIT: {emitterCuit}
            </p>
          )}
          {arcaConfig?.ingresosBrutos?.trim() && (
            <p className="text-[0.88em] text-black">
              IIBB: {arcaConfig.ingresosBrutos}
            </p>
          )}
          {arcaConfig?.inicioActividades?.trim() && (
            <p className="text-[0.88em] text-black tabular-nums">
              Inicio Act.: {arcaConfig.inicioActividades}
            </p>
          )}
          <p className="text-[0.9em] font-semibold text-black">
            {formatArcaEmitterIvaLabel(arcaConfig?.ivaCondition)}
          </p>
          {emitterAddress && (
            <p className="text-[0.88em] text-black">{emitterAddress}</p>
          )}
        </div>

        {/* Official Letter Box & Voucher Type */}
        <div className="my-2.5 py-2 border-y-[1.5px] border-dashed border-black flex flex-col items-center gap-1 text-black">
          <div className="w-11 h-11 border-2 border-black flex flex-col items-center justify-center leading-none">
            <span className="text-[20px] font-bold">{arcaInvoice.cbteLetra}</span>
            <span className="text-[8.5px] font-bold tracking-tight">
              Cód.{String(arcaInvoice.cbteTipo).padStart(3, "0")}
            </span>
          </div>
          <p className="font-bold uppercase tracking-wide text-[0.98em]">
            {getArcaCbteShortName(arcaInvoice.cbteTipo)}
          </p>
          <p className="font-bold tabular-nums text-[0.95em]">
            Nro {arcaInvoice.cbteFormatted}
          </p>
          <p className="text-[0.88em] tabular-nums">
            Fecha: {formatArcaYyyymmdd(arcaInvoice.cbteFch)}
            {arcaInvoice.environment === "homologacion" ? " · HOMOLOGACIÓN" : ""}
          </p>
        </div>

        {/* Receiver & RG 5616 Condition */}
        <div className="pb-2 mb-2 border-b-[1.5px] border-dashed border-black flex flex-col gap-0.5 text-black">
          <p className="text-[0.95em] font-semibold">
            Cliente: {arcaInvoice.customerName}
          </p>
          <p className="text-[0.9em]">
            IVA: {arcaInvoice.condicionIvaReceptorLabel}
          </p>
          {arcaInvoice.docTipo !== 99 && arcaInvoice.docNro && arcaInvoice.docNro !== "0" && (
            <p className="text-[0.9em] tabular-nums">
              {arcaInvoice.docTipo === 80 ? "CUIT" : "DNI"}:{" "}
              {arcaInvoice.docTipo === 80
                ? formatCuitDisplay(arcaInvoice.docNro)
                : arcaInvoice.docNro}
            </p>
          )}
          {arcaInvoice.associatedCbteFormatted && (
            <p className="text-[0.9em] font-bold tabular-nums">
              Comp. Asociado: {arcaInvoice.associatedCbteFormatted}
            </p>
          )}
        </div>

        {/* Items */}
        <div className="flex flex-col gap-2 pb-2 border-b-[1.5px] border-dashed border-black text-black">
          <div className="flex items-center justify-between text-[0.88em] font-bold uppercase text-black">
            <span>Detalle</span>
            <span>Importe</span>
          </div>
          {arcaInvoice.items.map((item, idx) => {
            const fullName = item.variantLabel
              ? `${item.nombre} (${item.variantLabel})`
              : item.nombre;
            return (
              <div key={`${item.wineId}_${item.variantId}_${idx}`} className="flex flex-col">
                <span className="font-bold text-black leading-snug">{fullName}</span>
                <div className="flex items-baseline justify-between gap-2 tabular-nums font-medium text-black">
                  <span className="pl-2 text-[0.92em]">
                    {item.qty} x {formatARS(item.unitPrice)}
                    {arcaInvoice.cbteLetra === "A" ? ` (${item.vatRate}%)` : ""}
                  </span>
                  <span className="font-bold">{formatARS(item.lineTotal)}</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Tax Breakdown & Total */}
        <div className="py-2 flex flex-col gap-1 tabular-nums text-black">
          {arcaInvoice.cbteLetra === "A" && (
            <>
              <div className="flex items-center justify-between text-[0.92em]">
                <span>Neto Gravado</span>
                <span className="font-semibold">{formatARS(arcaInvoice.neto)}</span>
              </div>
              {(arcaInvoice.iva21Amount || 0) > 0 && (
                <div className="flex items-center justify-between text-[0.9em]">
                  <span>IVA 21%</span>
                  <span className="font-semibold">{formatARS(arcaInvoice.iva21Amount || 0)}</span>
                </div>
              )}
              {(arcaInvoice.iva105Amount || 0) > 0 && (
                <div className="flex items-center justify-between text-[0.9em]">
                  <span>IVA 10.5%</span>
                  <span className="font-semibold">{formatARS(arcaInvoice.iva105Amount || 0)}</span>
                </div>
              )}
              {(arcaInvoice.iva27Amount || 0) > 0 && (
                <div className="flex items-center justify-between text-[0.9em]">
                  <span>IVA 27%</span>
                  <span className="font-semibold">{formatARS(arcaInvoice.iva27Amount || 0)}</span>
                </div>
              )}
              {(arcaInvoice.exemptAmount || 0) > 0 && (
                <div className="flex items-center justify-between text-[0.9em]">
                  <span>Op. Exentas</span>
                  <span className="font-semibold">{formatARS(arcaInvoice.exemptAmount || 0)}</span>
                </div>
              )}
            </>
          )}
          {arcaInvoice.adjustmentAmount !== 0 && arcaInvoice.cbteLetra !== "A" && (
            <>
              <div className="flex items-center justify-between text-[0.92em]">
                <span>Subtotal</span>
                <span className="font-semibold">{formatARS(arcaInvoice.subtotal)}</span>
              </div>
              <div className="flex items-center justify-between text-[0.92em]">
                <span>
                  {arcaInvoice.adjustmentLabel.trim() ||
                    (arcaInvoice.adjustmentAmount < 0 ? "Descuento" : "Recargo")}
                </span>
                <span className="font-semibold">
                  {arcaInvoice.adjustmentAmount > 0 ? "+" : "-"}
                  {formatARS(Math.abs(arcaInvoice.adjustmentAmount))}
                </span>
              </div>
            </>
          )}
          <div className="flex items-baseline justify-between text-[1.26em] font-bold pt-0.5 text-black">
            <span>TOTAL</span>
            <span>{formatARS(arcaInvoice.total)}</span>
          </div>
        </div>

        {/* Payments */}
        {template.showPaymentBreakdown && arcaInvoice.payments.length > 0 && (
          <div className="pt-2 pb-2 border-t-[1.5px] border-dashed border-black flex flex-col gap-0.5 tabular-nums text-[0.9em] text-black">
            {arcaInvoice.payments.map((p, idx) => (
              <div key={idx} className="flex items-center justify-between gap-2">
                <span>
                  {p.method}
                  {p.reference ? ` (${p.reference})` : ""}
                </span>
                <span className="font-semibold">{formatARS(p.amount)}</span>
              </div>
            ))}
          </div>
        )}

        {/* CAE & Official ARCA QR */}
        <div className="pt-2 border-t-[1.5px] border-dashed border-black text-center flex flex-col items-center gap-1 text-black">
          <p className="font-bold text-[0.95em] tabular-nums">
            CAE: {arcaInvoice.cae}
          </p>
          <p className="text-[0.88em] tabular-nums">
            Vto. CAE: {formatArcaYyyymmdd(arcaInvoice.caeFchVto)}
          </p>
          {qrDataUrl && (
            <img
              src={qrDataUrl}
              alt="QR ARCA"
              className="w-32 h-32 mx-auto my-1.5 object-contain"
            />
          )}
          <p className="text-[0.84em] font-bold uppercase tracking-wide">
            Comprobante Autorizado ARCA
          </p>
        </div>
      </div>
    );
  }

  if (quote) {
    const effectiveStatus = getEffectiveQuoteStatus(quote);
    const customerLabel =
      quote.customerType === "final_consumer"
        ? quote.customerName && quote.customerName !== "Consumidor Final"
          ? `Consumidor Final (${quote.customerName})`
          : "Consumidor Final"
        : quote.customerName;

    return (
      <div
        style={
          printMode
            ? {
                width: widthCss,
                margin: 0,
                padding: "2.5mm 3mm",
                color: "#000000",
                backgroundColor: "#ffffff",
                ...monoFamilyStyle,
              }
            : { color: "#000000" }
        }
        className={`${
          printMode
            ? "bg-white text-black font-mono"
            : `${screenWidthClass} mx-auto bg-white text-black font-mono px-4 py-5 border border-[#E6DFD5] shadow-sm rounded-sm`
        } ${fontSizeClass} select-text antialiased-none`}
      >
        {/* Header */}
        <div className="text-center flex flex-col items-center gap-0.5 text-black">
          {template.showLogoMonogram && (
            <div className="w-8 h-8 rounded-full border-2 border-black flex items-center justify-center font-serif font-bold text-base text-black mb-1">
              {initialMonogram}
            </div>
          )}
          {template.storeTitle.trim() && (
            <p className={`${titleClass} font-bold tracking-tight text-black`}>
              {template.storeTitle}
            </p>
          )}
          {template.storeSubtitle.trim() && (
            <p className="text-[0.92em] font-medium text-black">
              {template.storeSubtitle}
            </p>
          )}
          {template.address.trim() && (
            <p className="text-[0.95em] font-medium text-black">{template.address}</p>
          )}
          {template.phone.trim() && (
            <p className="text-[0.95em] font-medium text-black">Tel: {template.phone}</p>
          )}
          {template.cuitOrSocial.trim() && (
            <p className="text-[0.95em] font-medium text-black">
              {template.cuitOrSocial}
            </p>
          )}
        </div>

        {/* Presupuesto Banner */}
        <div className="my-2.5 py-1.5 border-y-[1.5px] border-dashed border-black text-center font-bold tracking-wide text-[0.95em] uppercase text-black">
          PRESUPUESTO COMERCIAL
          <div className="text-[0.85em] font-semibold mt-0.5">
            DOCUMENTO NO VÁLIDO COMO FACTURA
          </div>
        </div>

        {/* Meta */}
        <div className="pb-2 mb-2 border-b-[1.5px] border-dashed border-black flex flex-col gap-0.5 text-black">
          <div className="flex items-center justify-between gap-2 text-[0.95em] font-semibold">
            <span>{formatQuoteNumber(quote.quoteNumber)}</span>
            <span className="tabular-nums">{formatIsoDateAr(quote.issueDate)}</span>
          </div>
          <div className="flex items-center justify-between gap-2 text-[0.9em]">
            <span>Válido hasta:</span>
            <span className="tabular-nums font-semibold">
              {formatIsoDateAr(quote.validUntil)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-[0.9em]">
            <span>Lista:</span>
            <span className="font-semibold">
              {quote.priceTier === "wholesale" ? "Mayorista" : "Minorista"}
            </span>
          </div>
          <p className="text-[0.95em] font-medium text-black">
            Cliente: {customerLabel}
          </p>
          {quote.customerTaxId?.trim() && (
            <p className="text-[0.9em] text-black">
              CUIT/DNI: {quote.customerTaxId}
            </p>
          )}
          {effectiveStatus === "expired" && (
            <p className="mt-1 text-center font-bold uppercase text-black">
              *** PRESUPUESTO VENCIDO ***
            </p>
          )}
          {effectiveStatus === "cancelled" && (
            <p className="mt-1 text-center font-bold uppercase text-black">
              *** PRESUPUESTO ANULADO ***
            </p>
          )}
        </div>

        {/* Items */}
        <div className="flex flex-col gap-2 pb-2 border-b-[1.5px] border-dashed border-black text-black">
          <div className="flex items-center justify-between text-[0.88em] font-bold uppercase text-black">
            <span>Descripción</span>
            <span>Importe</span>
          </div>
          {quote.items.map((item, idx) => {
            const fullName = item.variantLabel
              ? `${item.nombre} (${item.variantLabel})`
              : item.nombre;
            const itemDto =
              item.discountAmount && item.discountAmount > 0
                ? item.discountAmount
                : 0;
            return (
              <div
                key={`${item.wineId}_${item.variantId}_${idx}`}
                className="flex flex-col"
              >
                <span className="font-bold text-black leading-snug">{fullName}</span>
                {item.comboComponents &&
                  item.comboComponents.map((comp, cIdx) => (
                    <span
                      key={`${comp.wineId}_${comp.variantId}_${cIdx}`}
                      className="pl-2 text-[0.88em] text-black leading-tight"
                    >
                      - {comp.qty * item.qty}x {comp.nombre}
                      {comp.variantLabel ? ` (${comp.variantLabel})` : ""}
                    </span>
                  ))}
                <div className="flex items-baseline justify-between gap-2 tabular-nums font-medium text-black">
                  <span className="pl-2 text-[0.95em]">
                    {item.qty} x {formatARS(item.unitPrice)}
                  </span>
                  <span className="font-bold">{formatARS(item.lineTotal)}</span>
                </div>
                {itemDto > 0 && (
                  <span className="pl-2 text-[0.88em] font-semibold text-black tabular-nums">
                    {item.discountType === "percent" && item.discountValue
                      ? `Dto. ${item.discountValue}% (-${formatARS(itemDto)})`
                      : `Dto. -${formatARS(itemDto)}`}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {/* Totals */}
        <div className="py-2 flex flex-col gap-1 tabular-nums text-black">
          {quote.adjustmentAmount !== 0 && (
            <>
              <div className="flex items-center justify-between text-[0.95em] font-medium">
                <span>Subtotal</span>
                <span className="font-semibold">{formatARS(quote.subtotal)}</span>
              </div>
              <div className="flex items-center justify-between text-[0.95em] font-medium">
                <span>
                  {quote.adjustmentLabel.trim() ||
                    (quote.adjustmentAmount < 0 ? "Descuento" : "Recargo")}
                </span>
                <span className="font-semibold">
                  {quote.adjustmentAmount > 0 ? "+" : "-"}
                  {formatARS(Math.abs(quote.adjustmentAmount))}
                </span>
              </div>
            </>
          )}
          <div className="flex items-baseline justify-between text-[1.22em] font-bold pt-0.5 text-black">
            <span>TOTAL</span>
            <span>{formatARS(quote.total)}</span>
          </div>
        </div>

        {quote.customerNotes.trim() && (
          <div className="pt-2 border-t-[1.5px] border-dashed border-black text-[0.92em] text-black">
            <p className="font-bold">Observaciones:</p>
            <p>{quote.customerNotes}</p>
          </div>
        )}

        <div className="mt-2.5 pt-2 border-t-[1.5px] border-dashed border-black text-center flex flex-col gap-1 text-[0.9em] text-black">
          <p className="font-bold">
            No reserva stock hasta confirmar compra en caja.
          </p>
          {template.footerLine1.trim() && <p>{template.footerLine1}</p>}
        </div>
      </div>
    );
  }

  if (creditNote) {
    const formattedNcDate = new Date(creditNote.createdAt).toLocaleString("es-AR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

    return (
      <div
        style={
          printMode
            ? {
                width: widthCss,
                margin: 0,
                padding: "2.5mm 3mm",
                color: "#000000",
                backgroundColor: "#ffffff",
                ...monoFamilyStyle,
              }
            : { color: "#000000" }
        }
        className={`${
          printMode
            ? "bg-white text-black font-mono"
            : `${screenWidthClass} mx-auto bg-white text-black font-mono px-4 py-5 border border-[#E6DFD5] shadow-sm rounded-sm`
        } ${fontSizeClass} select-text antialiased-none`}
      >
        {/* Header */}
        <div className="text-center flex flex-col items-center gap-0.5 text-black">
          {template.showLogoMonogram && (
            <div className="w-8 h-8 rounded-full border-2 border-black flex items-center justify-center font-serif font-bold text-base text-black mb-1">
              {initialMonogram}
            </div>
          )}
          {template.storeTitle.trim() && (
            <p className={`${titleClass} font-bold tracking-tight text-black`}>
              {template.storeTitle}
            </p>
          )}
          {template.address.trim() && (
            <p className="text-[0.95em] font-medium text-black">{template.address}</p>
          )}
          {template.phone.trim() && (
            <p className="text-[0.95em] font-medium text-black">Tel: {template.phone}</p>
          )}
          {template.cuitOrSocial.trim() && (
            <p className="text-[0.95em] font-medium text-black">
              {template.cuitOrSocial}
            </p>
          )}
        </div>

        {/* Nota de Credito Banner */}
        <div className="my-2.5 py-1.5 border-y-[1.5px] border-dashed border-black text-center font-bold tracking-wide text-[0.95em] uppercase text-black">
          NOTA DE CRÉDITO INTERNA
          {template.nonFiscalLegend.trim() ? ` · ${template.nonFiscalLegend}` : ""}
        </div>

        {/* Meta */}
        <div className="pb-2 mb-2 border-b-[1.5px] border-dashed border-black flex flex-col gap-0.5 text-black">
          <div className="flex items-center justify-between gap-2 text-[0.95em] font-semibold">
            <span>NC {formatTicketNumber(creditNote.noteNumber)}</span>
            <span className="tabular-nums">{formattedNcDate}</span>
          </div>
          {creditNote.saleTicketNumber > 0 && (
            <p className="text-[0.95em] font-medium text-black">
              Ref. Ticket: {formatTicketNumber(creditNote.saleTicketNumber)}
            </p>
          )}
          {creditNote.customerName.trim() && (
            <p className="text-[0.95em] font-medium text-black">
              Cliente: {creditNote.customerName}
            </p>
          )}
          <p className="text-[0.9em] font-semibold text-black">
            {creditNote.creditToAccount
              ? "Destino: Saldo a favor en Cuenta Corriente"
              : "Destino: Devolución / Reintegro"}
          </p>
        </div>

        {/* Returned Items */}
        <div className="flex flex-col gap-2 pb-2 border-b-[1.5px] border-dashed border-black text-black">
          <div className="flex items-center justify-between text-[0.88em] font-bold uppercase text-black">
            <span>Art. devuelto</span>
            <span>Crédito</span>
          </div>
          {creditNote.items.map((item, idx) => {
            const fullName = item.variantLabel
              ? `${item.nombre} (${item.variantLabel})`
              : item.nombre;
            return (
              <div key={`${item.wineId}_${item.variantId}_${idx}`} className="flex flex-col">
                <span className="font-bold text-black leading-snug">{fullName}</span>
                {item.comboComponents &&
                  item.comboComponents.map((comp, cIdx) => (
                    <span
                      key={`${comp.wineId}_${comp.variantId}_${cIdx}`}
                      className="pl-2 text-[0.88em] text-black leading-tight"
                    >
                      - {comp.qty * item.qty}x {comp.nombre}
                      {comp.variantLabel ? ` (${comp.variantLabel})` : ""}
                    </span>
                  ))}
                <div className="flex items-baseline justify-between gap-2 tabular-nums font-medium text-black">
                  <span className="pl-2 text-[0.95em]">
                    {item.qty} x {formatARS(item.unitPrice)}
                  </span>
                  <span className="font-bold">{formatARS(item.lineTotal)}</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Total */}
        <div className="py-2 flex flex-col gap-1 tabular-nums text-black">
          <div className="flex items-baseline justify-between text-[1.24em] font-bold pt-0.5 text-black">
            <span>TOTAL ACRED.</span>
            <span>{formatARS(creditNote.total)}</span>
          </div>
          {creditNote.notes.trim() && (
            <p className="text-[0.9em] text-black mt-1">
              Obs: {creditNote.notes}
            </p>
          )}
        </div>

        {(template.footerLine1.trim() || template.footerLine2.trim()) && (
          <div className="mt-2.5 pt-2 border-t-[1.5px] border-dashed border-black text-center flex flex-col gap-1 text-[0.92em] text-black">
            {template.footerLine1.trim() && (
              <p className="font-bold">{template.footerLine1}</p>
            )}
            {template.footerLine2.trim() && (
              <p className="font-medium">{template.footerLine2}</p>
            )}
          </div>
        )}
      </div>
    );
  }

  if (!sale) return null;

  const formattedDate = new Date(sale.createdAt).toLocaleString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div
      style={
        printMode
          ? {
              width: widthCss,
              margin: 0,
              padding: "2.5mm 3mm",
              color: "#000000",
              backgroundColor: "#ffffff",
              ...monoFamilyStyle,
            }
          : { color: "#000000" }
      }
      className={`${
        printMode
          ? "bg-white text-black font-mono"
          : `${screenWidthClass} mx-auto bg-white text-black font-mono px-4 py-5 border border-[#E6DFD5] shadow-sm rounded-sm`
      } ${fontSizeClass} select-text antialiased-none`}
    >
      {/* Header */}
      <div className="text-center flex flex-col items-center gap-0.5 text-black">
        {template.showLogoMonogram && (
          <div className="w-8 h-8 rounded-full border-2 border-black flex items-center justify-center font-serif font-bold text-base text-black mb-1">
            {initialMonogram}
          </div>
        )}
        {template.storeTitle.trim() && (
          <p className={`${titleClass} font-bold tracking-tight text-black`}>
            {template.storeTitle}
          </p>
        )}
        {template.storeSubtitle.trim() && (
          <p className="text-[0.95em] font-semibold text-black">
            {template.storeSubtitle}
          </p>
        )}
        {template.address.trim() && (
          <p className="text-[0.95em] font-medium text-black">{template.address}</p>
        )}
        {template.phone.trim() && (
          <p className="text-[0.95em] font-medium text-black">Tel: {template.phone}</p>
        )}
        {template.cuitOrSocial.trim() && (
          <p className="text-[0.95em] font-medium text-black">
            {template.cuitOrSocial}
          </p>
        )}
      </div>

      {/* Non-Fiscal Legal Legend */}
      {template.nonFiscalLegend.trim() && (
        <div className="my-2.5 py-1.5 border-y-[1.5px] border-dashed border-black text-center font-bold tracking-wide text-[0.9em] uppercase text-black">
          {template.nonFiscalLegend}
        </div>
      )}

      {/* Ticket Meta */}
      {(template.showTicketNumber ||
        template.showTimestamp ||
        (template.showCustomerName && sale.customerName.trim()) ||
        Boolean(sale.soldByName?.trim()) ||
        sale.status === "voided") && (
        <div className="pb-2 mb-2 border-b-[1.5px] border-dashed border-black flex flex-col gap-0.5 text-black">
          {(template.showTicketNumber || template.showTimestamp) && (
            <div className="flex items-center justify-between gap-2 text-[0.95em] font-semibold">
              <span>
                {template.showTicketNumber
                  ? `Ticket ${formatTicketNumber(sale.ticketNumber)}`
                  : "Comprobante"}
              </span>
              {template.showTimestamp && (
                <span className="tabular-nums">{formattedDate}</span>
              )}
            </div>
          )}
          {template.showCustomerName && sale.customerName.trim() && (
            <p className="text-[0.95em] font-medium text-black">
              Cliente: {sale.customerName}
            </p>
          )}
          {sale.soldByName?.trim() && (
            <p className="text-[0.9em] text-black">
              Atendió: {sale.soldByName}
            </p>
          )}
          {sale.status === "voided" && (
            <p className="text-center font-bold text-black border-2 border-black py-0.5 mt-1">
              *** TICKET ANULADO ***
            </p>
          )}
        </div>
      )}

      {/* Items */}
      <div className="flex flex-col gap-2 pb-2 border-b-[1.5px] border-dashed border-black text-black">
        <div className="flex items-center justify-between text-[0.88em] font-bold uppercase text-black">
          <span>Producto</span>
          <span>Importe</span>
        </div>

        {sale.items.map((item, idx) => {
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
          const promoLabel =
            item.promoName && !isComboItem ? `Promo: ${item.promoName}` : "";
          return (
            <div key={`${item.wineId}_${item.variantId}_${idx}`} className="flex flex-col">
              {template.showUnitBreakdown ? (
                <>
                  <span className="font-bold text-black leading-snug">
                    {fullName}
                  </span>
                  {template.showSku && item.codigoBarra && (
                    <span className="text-[0.88em] font-medium text-black">
                      Cod: {item.codigoBarra}
                    </span>
                  )}
                  {isComboItem &&
                    item.comboComponents!.map((comp, cIdx) => (
                      <span
                        key={`${comp.wineId}_${comp.variantId}_${cIdx}`}
                        className="pl-2 text-[0.88em] text-black leading-tight"
                      >
                        - {comp.qty * item.qty}x {comp.nombre}
                        {comp.variantLabel ? ` (${comp.variantLabel})` : ""}
                      </span>
                    ))}
                  <div className="flex items-baseline justify-between gap-2 tabular-nums font-medium text-black">
                    <span className="pl-2 text-[0.95em]">
                      {item.qty} x {formatARS(item.unitPrice)}
                    </span>
                    <span className="flex items-baseline gap-1.5">
                      {itemDto > 0 && grossTotal > item.lineTotal && (
                        <span className="text-[0.85em] line-through text-black">
                          {formatARS(grossTotal)}
                        </span>
                      )}
                      <span className="font-bold">{formatARS(item.lineTotal)}</span>
                    </span>
                  </div>
                  {promoLabel && (
                    <span className="pl-2 text-[0.85em] font-semibold text-black">
                      {promoLabel}
                    </span>
                  )}
                  {dtoText && (
                    <span className="pl-2 text-[0.88em] font-semibold text-black tabular-nums">
                      {dtoText}
                    </span>
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-baseline justify-between gap-2 tabular-nums text-black">
                    <span className="min-w-0 truncate font-semibold">
                      {item.qty}x {fullName}
                    </span>
                    <span className="font-bold shrink-0">
                      {formatARS(item.lineTotal)}
                    </span>
                  </div>
                  {isComboItem &&
                    item.comboComponents!.map((comp, cIdx) => (
                      <span
                        key={`${comp.wineId}_${comp.variantId}_${cIdx}`}
                        className="pl-2 text-[0.88em] text-black leading-tight"
                      >
                        - {comp.qty * item.qty}x {comp.nombre}
                        {comp.variantLabel ? ` (${comp.variantLabel})` : ""}
                      </span>
                    ))}
                  {promoLabel && (
                    <span className="pl-2 text-[0.85em] font-semibold text-black">
                      {promoLabel}
                    </span>
                  )}
                  {dtoText && (
                    <span className="pl-2 text-[0.88em] font-semibold text-black tabular-nums">
                      {dtoText}
                    </span>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Totals */}
      <div className="py-2 flex flex-col gap-1 tabular-nums text-black">
        {sale.adjustmentAmount !== 0 && (
          <>
            <div className="flex items-center justify-between text-[0.95em] font-medium">
              <span>Subtotal</span>
              <span className="font-semibold">{formatARS(sale.subtotal)}</span>
            </div>
            <div className="flex items-center justify-between text-[0.95em] font-medium">
              <span>
                {sale.adjustmentLabel.trim() ||
                  (sale.adjustmentAmount < 0 ? "Descuento" : "Recargo")}
              </span>
              <span className="font-semibold">
                {sale.adjustmentAmount > 0 ? "+" : "-"}
                {formatARS(Math.abs(sale.adjustmentAmount))}
              </span>
            </div>
          </>
        )}
        <div className="flex items-baseline justify-between text-[1.28em] font-bold pt-0.5 text-black">
          <span>TOTAL</span>
          <span>{formatARS(sale.total)}</span>
        </div>
      </div>

      {/* Payments */}
      {template.showPaymentBreakdown && sale.payments.length > 0 && (
        <div className="pt-2 border-t-[1.5px] border-dashed border-black flex flex-col gap-0.5 tabular-nums text-[0.95em] font-medium text-black">
          {sale.payments.map((p, idx) => (
            <div key={idx} className="flex items-center justify-between gap-2">
              <span>
                {p.method}
                {p.reference ? ` (${p.reference})` : ""}
              </span>
              <span className="font-semibold">{formatARS(p.amount)}</span>
            </div>
          ))}
          {sale.cashTendered !== null && sale.cashTendered > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span>Abona con</span>
              <span className="font-semibold">{formatARS(sale.cashTendered)}</span>
            </div>
          )}
          {sale.changeDue !== null && sale.changeDue > 0 && (
            <div className="flex items-center justify-between gap-2 font-bold">
              <span>Vuelto</span>
              <span>{formatARS(sale.changeDue)}</span>
            </div>
          )}
        </div>
      )}

      {/* Footer */}
      {(template.footerLine1.trim() || template.footerLine2.trim()) && (
        <div className="mt-2.5 pt-2 border-t-[1.5px] border-dashed border-black text-center flex flex-col gap-1 text-[0.92em] text-black">
          {template.footerLine1.trim() && (
            <p className="font-bold">{template.footerLine1}</p>
          )}
          {template.footerLine2.trim() && (
            <p className="font-medium">{template.footerLine2}</p>
          )}
        </div>
      )}
    </div>
  );
}
