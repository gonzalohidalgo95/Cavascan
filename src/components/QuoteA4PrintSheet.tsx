import type { PosTicketTemplate } from "../types/wine";
import {
  formatQuoteNumber,
  getEffectiveQuoteStatus,
  type QuoteRecord,
} from "../types/quotes";
import { formatIsoDateAr } from "../lib/quoteExport";
import { formatARS } from "../lib/storage";

interface QuoteA4PrintSheetProps {
  quote: QuoteRecord;
  template: PosTicketTemplate;
}

export default function QuoteA4PrintSheet({
  quote,
  template,
}: QuoteA4PrintSheetProps) {
  const effectiveStatus = getEffectiveQuoteStatus(quote);
  const storeTitle = template.storeTitle.trim() || "Vinoteca & Almacén";
  const recipientTitle =
    quote.customerType === "final_consumer"
      ? quote.customerName && quote.customerName !== "Consumidor Final"
        ? `Consumidor Final — ${quote.customerName}`
        : "Consumidor Final"
      : quote.customerName;

  return (
    <div className="bg-white text-[#171412] font-sans text-[12px] leading-relaxed max-w-[190mm] mx-auto">
      {/* Top accent line */}
      <div className="h-1.5 w-full bg-[#7A1C2E] rounded-full mb-5" />

      {/* Header */}
      <div className="flex items-start justify-between gap-6 pb-4 border-b border-[#E6DFD5]">
        <div className="min-w-0">
          <h1 className="font-serif text-[26px] font-semibold tracking-tight text-[#171412] leading-tight">
            {storeTitle}
          </h1>
          {template.storeSubtitle.trim() && (
            <p className="text-[12px] text-[#665C55] mt-0.5">
              {template.storeSubtitle}
            </p>
          )}
          <div className="mt-2 space-y-0.5 text-[11px] text-[#5C534C]">
            {template.address.trim() && <p>{template.address}</p>}
            {(template.phone.trim() || template.cuitOrSocial.trim()) && (
              <p>
                {[
                  template.phone.trim() ? `Tel: ${template.phone.trim()}` : "",
                  template.cuitOrSocial.trim() || "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
          </div>
        </div>

        <div className="shrink-0 w-[68mm] rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] px-4 py-3 text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#7A1C2E]">
            PRESUPUESTO
          </p>
          <p className="font-mono text-[16px] font-bold text-[#171412] tabular-nums mt-0.5">
            {formatQuoteNumber(quote.quoteNumber)}
          </p>
          <div className="mt-2 pt-2 border-t border-[#E6DFD5] text-[10.5px] text-[#5C534C] space-y-0.5 tabular-nums">
            <div className="flex justify-between">
              <span>Fecha de emisión:</span>
              <span className="font-semibold text-[#171412]">
                {formatIsoDateAr(quote.issueDate)}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Válido hasta:</span>
              <span className="font-semibold text-[#171412]">
                {formatIsoDateAr(quote.validUntil)}
              </span>
            </div>
          </div>
          <p className="mt-2 text-[9px] font-semibold uppercase tracking-wide text-[#827870]">
            Documento no válido como factura
          </p>
        </div>
      </div>

      {/* Status notice */}
      {(effectiveStatus === "expired" ||
        effectiveStatus === "cancelled" ||
        effectiveStatus === "invoiced") && (
        <div
          className={`mt-3 px-3 py-1.5 rounded-md border text-[11px] font-semibold text-center uppercase tracking-wide ${
            effectiveStatus === "invoiced"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-red-50 border-red-200 text-red-800"
          }`}
        >
          {effectiveStatus === "expired"
            ? "Presupuesto vencido — Sujeto a revalidación de precios"
            : effectiveStatus === "cancelled"
              ? "Presupuesto anulado"
              : `Presupuesto facturado${
                  quote.posTicketNumber
                    ? ` · Ticket #${String(quote.posTicketNumber).padStart(5, "0")}`
                    : ""
                }`}
        </div>
      )}

      {/* Customer Box */}
      <div className="mt-4 rounded-lg border border-[#E6DFD5] bg-white px-4 py-3 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#7A1C2E]">
            Destinatario
          </p>
          <p className="text-[14px] font-bold text-[#171412] mt-0.5">
            {recipientTitle}
          </p>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-[#5C534C]">
            {quote.customerTaxId?.trim() && (
              <span>CUIT / DNI: {quote.customerTaxId}</span>
            )}
            {quote.customerPhone?.trim() && (
              <span>Tel: {quote.customerPhone}</span>
            )}
            {quote.customerEmail?.trim() && <span>{quote.customerEmail}</span>}
            {quote.customerAddress?.trim() && (
              <span>Domicilio: {quote.customerAddress}</span>
            )}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#827870]">
            Lista de Precios
          </p>
          <p className="text-[12px] font-semibold text-[#171412] mt-0.5">
            {quote.priceTier === "wholesale" ? "Mayorista" : "Minorista"}
          </p>
        </div>
      </div>

      {/* Items Table */}
      <table className="w-full mt-4 border-collapse text-[11.5px]">
        <thead>
          <tr className="bg-[#7A1C2E] text-white">
            <th className="py-2 px-2.5 text-center font-semibold w-14">Cant.</th>
            <th className="py-2 px-2.5 text-left font-semibold">
              Artículo / Detalle
            </th>
            <th className="py-2 px-2.5 text-right font-semibold w-28">
              P. Unitario
            </th>
            <th className="py-2 px-2.5 text-right font-semibold w-20">Dto.</th>
            <th className="py-2 px-2.5 text-right font-semibold w-28">
              Subtotal
            </th>
          </tr>
        </thead>
        <tbody>
          {quote.items.map((item, idx) => {
            const fullName = item.variantLabel
              ? `${item.nombre} (${item.variantLabel})`
              : item.nombre;
            const dtoStr =
              item.discountAmount && item.discountAmount > 0
                ? item.discountType === "percent" && item.discountValue
                  ? `-${item.discountValue}%`
                  : `-${formatARS(item.discountAmount)}`
                : "—";
            return (
              <tr
                key={`${item.wineId}_${item.variantId}_${idx}`}
                className={idx % 2 === 1 ? "bg-[#FAF8F5]" : "bg-white"}
              >
                <td className="py-2 px-2.5 text-center border-b border-[#EDE7DF] tabular-nums font-semibold">
                  {item.qty}
                </td>
                <td className="py-2 px-2.5 border-b border-[#EDE7DF]">
                  <p className="font-semibold text-[#171412]">{fullName}</p>
                  {item.codigoBarra && (
                    <p className="text-[10px] text-[#7A6F67] font-mono">
                      Cód: {item.codigoBarra}
                    </p>
                  )}
                  {item.comboComponents && item.comboComponents.length > 0 && (
                    <p className="text-[10px] text-[#5C534C] mt-0.5">
                      Incluye:{" "}
                      {item.comboComponents
                        .map(
                          (c) =>
                            `${c.qty * item.qty}x ${c.nombre}${
                              c.variantLabel ? ` (${c.variantLabel})` : ""
                            }`
                        )
                        .join(", ")}
                    </p>
                  )}
                  {item.promoName &&
                    (!item.comboComponents || item.comboComponents.length === 0) && (
                      <p className="text-[10px] text-[#7A1C2E] font-medium">
                        Promo: {item.promoName}
                      </p>
                    )}
                </td>
                <td className="py-2 px-2.5 text-right border-b border-[#EDE7DF] tabular-nums">
                  {formatARS(item.unitPrice)}
                </td>
                <td className="py-2 px-2.5 text-right border-b border-[#EDE7DF] tabular-nums text-[#7A1C2E]">
                  {dtoStr}
                </td>
                <td className="py-2 px-2.5 text-right border-b border-[#EDE7DF] tabular-nums font-bold">
                  {formatARS(item.lineTotal)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Totals & Observations */}
      <div className="mt-5 flex items-start justify-between gap-6">
        <div className="flex-1 min-w-0">
          {quote.customerNotes.trim() && (
            <div className="rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] px-3.5 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#7A1C2E]">
                Observaciones
              </p>
              <p className="text-[11px] text-[#4A423C] mt-1 whitespace-pre-wrap">
                {quote.customerNotes}
              </p>
            </div>
          )}
        </div>

        <div className="shrink-0 w-[72mm] rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] px-4 py-3 space-y-1.5 tabular-nums">
          {quote.adjustmentAmount !== 0 && (
            <>
              <div className="flex justify-between text-[11.5px] text-[#5C534C]">
                <span>Subtotal</span>
                <span className="font-semibold text-[#171412]">
                  {formatARS(quote.subtotal)}
                </span>
              </div>
              <div className="flex justify-between text-[11.5px] text-[#5C534C]">
                <span>
                  {quote.adjustmentLabel.trim() ||
                    (quote.adjustmentAmount < 0
                      ? "Descuento general"
                      : "Recargo")}
                </span>
                <span className="font-semibold text-[#171412]">
                  {quote.adjustmentAmount > 0 ? "+" : "-"}
                  {formatARS(Math.abs(quote.adjustmentAmount))}
                </span>
              </div>
            </>
          )}
          <div className="flex justify-between items-baseline pt-1.5 border-t border-[#E6DFD5]">
            <span className="text-[13px] font-bold text-[#7A1C2E]">TOTAL</span>
            <span className="text-[18px] font-bold text-[#171412]">
              {formatARS(quote.total)}
            </span>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="mt-8 pt-3 border-t border-[#E6DFD5] text-center text-[10px] text-[#7A6F67]">
        {template.footerLine1.trim() ||
          "Presupuesto sujeto a disponibilidad de stock al momento de facturar en Caja POS."}{" "}
        · Válido hasta {formatIsoDateAr(quote.validUntil)} · Documento no válido
        como factura
      </div>
    </div>
  );
}
