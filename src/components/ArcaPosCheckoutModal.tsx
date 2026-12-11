import { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Image as ImageIcon,
  Printer,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  WifiOff,
  X,
} from "lucide-react";
import type {
  ArcaConfig,
  ArcaDocTipo,
  ArcaEmitDraftInput,
  ArcaInvoiceItem,
  ArcaInvoiceRecord,
  ArcaReceiverIvaId,
} from "../types/arca";
import {
  ARCA_RECEIVER_IVA_OPTIONS,
  cleanDigits,
  computeArcaTaxBreakdown,
  formatCuitDisplay,
  getArcaCbteShortName,
  getArcaReceiverIvaLabel,
  resolveArcaComprobanteType,
  validateArgentineCuit,
} from "../types/arca";
import type { Customer } from "../types/erp";
import type { PromotionRule } from "../types/promotions";
import type {
  OrderComboComponent,
  PosItemDiscountType,
  PosPaymentMethod,
  PosPaymentSplit,
  PosSinglePaymentMethod,
  PosTicketTemplate,
  WineItem,
} from "../types/wine";
import {
  buildArcaInvoiceRecordFromAuthorized,
  emitArcaVoucher,
} from "../lib/arcaStore";
import {
  computeArcaStockUpdatesFromItems,
  enqueueArcaContingencyVoucher,
  isArcaConnectivityOrOutageError,
  type ArcaPendingContingencyVoucher,
} from "../lib/arcaContingencyStore";
import {
  buildArcaReceiptFileName,
  buildArcaWhatsAppCaption,
  generateArcaA4PdfBlob,
  generateArcaReceiptPdfBlob,
  generateArcaReceiptPngBlob,
} from "../lib/arcaReceipt";
import type { PosStockDecrementUpdate } from "../lib/firestoreStore";
import { loadLocalPosTicketTemplate } from "../lib/posPrinter";
import { normalizeWhatsAppPhone, triggerBlobDownload } from "../lib/receiptShare";
import { formatARS } from "../lib/storage";
import { logTenantAuditEvent } from "../lib/auditLogStore";
import ThermalReceiptPreview from "./ThermalReceiptPreview";

export interface ArcaCheckoutCartItem {
  wineId: string;
  variantId?: string;
  nombre: string;
  variantLabel?: string;
  codigoBarra?: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  discountType?: PosItemDiscountType;
  discountValue?: number;
  discountAmount?: number;
  promoId?: string;
  promoName?: string;
  promoType?: PromotionRule["type"];
  skipStockDecrement?: boolean;
  comboComponents?: OrderComboComponent[];
  vatRate?: number;
}

interface ArcaPosCheckoutModalProps {
  uid: string;
  userEmail: string;
  actorRole?: "owner" | "employee" | "superadmin";
  actorName?: string;
  arcaConfig: ArcaConfig | null;
  wines: WineItem[];
  customers?: Customer[];
  initialCustomerId?: string;
  initialCustomerName?: string;
  initialPaymentMethod?: PosPaymentMethod;
  initialPayments?: PosPaymentSplit[];
  initialCashTendered?: number | null;
  initialNotes?: string;
  priceTier?: "retail" | "wholesale";
  cartItems: ArcaCheckoutCartItem[];
  subtotal: number;
  adjustmentAmount: number;
  adjustmentLabel: string;
  total: number;
  ticketTemplate?: PosTicketTemplate;
  onAuthorized: (
    invoice: ArcaInvoiceRecord,
    stockUpdates: PosStockDecrementUpdate[]
  ) => Promise<void>;
  onQueueContingency: (
    voucher: ArcaPendingContingencyVoucher
  ) => Promise<ArcaPendingContingencyVoucher>;
  onCheckoutCompleted?: () => void;
  onGoToArcaConfig?: () => void;
  onTriggerThermalPrint?: (invoice: ArcaInvoiceRecord) => Promise<void> | void;
  onClose: () => void;
}

const DEFAULT_ANON_LIMIT_ARS = 400_000;

function inferInitialReceiverFromCustomer(
  customer: Customer | undefined
): { ivaId: ArcaReceiverIvaId; docNro: string } {
  if (!customer) return { ivaId: 5, docNro: "" };
  const digits = cleanDigits(customer.taxId || "");
  if (digits.length === 11 && validateArgentineCuit(digits)) {
    return { ivaId: 1, docNro: digits };
  }
  return { ivaId: 5, docNro: digits };
}

export default function ArcaPosCheckoutModal({
  uid,
  userEmail,
  actorRole = "owner",
  actorName = "Cajero",
  arcaConfig,
  wines,
  customers = [],
  initialCustomerId = "",
  initialCustomerName = "",
  initialPaymentMethod = "Efectivo",
  initialPayments,
  initialCashTendered = null,
  initialNotes = "",
  priceTier = "retail",
  cartItems,
  subtotal,
  adjustmentAmount,
  adjustmentLabel,
  total,
  ticketTemplate,
  onAuthorized,
  onQueueContingency,
  onCheckoutCompleted,
  onGoToArcaConfig,
  onTriggerThermalPrint,
  onClose,
}: ArcaPosCheckoutModalProps) {
  const matchedCustomer = useMemo(
    () =>
      customers.find((c) => c.id === initialCustomerId) ||
      customers.find(
        (c) =>
          initialCustomerName.trim() !== "" &&
          c.name.trim().toLowerCase() === initialCustomerName.trim().toLowerCase()
      ),
    [customers, initialCustomerId, initialCustomerName]
  );

  const initialInferred = useMemo(
    () => inferInitialReceiverFromCustomer(matchedCustomer),
    [matchedCustomer]
  );

  const [selectedCustomerId, setSelectedCustomerId] = useState(
    matchedCustomer?.id || initialCustomerId || ""
  );
  const [customerName, setCustomerName] = useState(
    initialCustomerName.trim() || matchedCustomer?.name || "Consumidor Final"
  );
  const [receiverIvaId, setReceiverIvaId] = useState<ArcaReceiverIvaId>(
    initialInferred.ivaId
  );
  const [docNro, setDocNro] = useState(initialInferred.docNro);
  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>(
    initialPaymentMethod
  );
  const [cashTendered, setCashTendered] = useState<string>(
    initialCashTendered !== null && initialCashTendered !== undefined
      ? String(initialCashTendered)
      : String(Math.round(total))
  );
  const [notes, setNotes] = useState(initialNotes);

  const [emitting, setEmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successInvoice, setSuccessInvoice] = useState<ArcaInvoiceRecord | null>(
    null
  );
  const [queuedVoucher, setQueuedVoucher] =
    useState<ArcaPendingContingencyVoucher | null>(null);

  const [waPromptOpen, setWaPromptOpen] = useState(false);
  const [waPhoneInput, setWaPhoneInput] = useState(matchedCustomer?.phone || "");
  const [waFormat, setWaFormat] = useState<"png" | "pdf">("pdf");
  const [waFeedback, setWaFeedback] = useState<string | null>(null);
  const waInputRef = useRef<HTMLInputElement | null>(null);

  const tpl = useMemo(
    () => ticketTemplate ?? loadLocalPosTicketTemplate(),
    [ticketTemplate]
  );

  const emitterCondition = arcaConfig?.ivaCondition || "monotributo";
  const defaultVatRate = arcaConfig?.defaultVatRate ?? 21;
  const anonLimit = arcaConfig?.anonFinalConsumerLimit ?? DEFAULT_ANON_LIMIT_ARS;

  const isArcaConfigured = useMemo(() => {
    if (!arcaConfig || !cleanDigits(arcaConfig.cuit)) return false;
    if (arcaConfig.connectionMode === "api_provider") {
      return Boolean(arcaConfig.hasApiToken);
    }
    return Boolean(arcaConfig.hasCertificate && arcaConfig.hasPrivateKey);
  }, [arcaConfig]);

  const selectedReceiverOpt =
    ARCA_RECEIVER_IVA_OPTIONS.find((o) => o.id === receiverIvaId) ||
    ARCA_RECEIVER_IVA_OPTIONS[0];

  const cleanDocDigits = cleanDigits(docNro);
  const docTipo: ArcaDocTipo =
    selectedReceiverOpt.requiresCuit || cleanDocDigits.length === 11
      ? 80
      : cleanDocDigits.length >= 7
        ? 96
        : 99;

  const requiresIdentificationByAmount =
    receiverIvaId === 5 && total >= anonLimit && docTipo === 99;

  const voucherMeta = useMemo(
    () => resolveArcaComprobanteType(emitterCondition, receiverIvaId, false),
    [emitterCondition, receiverIvaId]
  );

  const itemsWithVat = useMemo<ArcaInvoiceItem[]>(
    () =>
      cartItems.map((it) => {
        const rate = Number.isFinite(Number(it.vatRate))
          ? Number(it.vatRate)
          : defaultVatRate;
        const discriminates = emitterCondition === "responsable_inscripto";
        const netAmount =
          discriminates && rate > 0
            ? Math.round((it.lineTotal / (1 + rate / 100)) * 100) / 100
            : Math.round(it.lineTotal * 100) / 100;
        const vatAmount =
          discriminates && rate > 0
            ? Math.round((it.lineTotal - netAmount) * 100) / 100
            : 0;
        return {
          wineId: it.wineId,
          variantId: it.variantId || "",
          nombre: it.nombre,
          variantLabel: it.variantLabel || "",
          codigoBarra: it.codigoBarra || "",
          qty: it.qty,
          unitPrice: it.unitPrice,
          ...(it.discountType && it.discountAmount
            ? {
                discountType: it.discountType,
                discountValue: it.discountValue,
                discountAmount: it.discountAmount,
              }
            : {}),
          ...(it.promoId ? { promoId: it.promoId } : {}),
          ...(it.promoName ? { promoName: it.promoName } : {}),
          ...(it.promoType ? { promoType: it.promoType } : {}),
          ...(it.comboComponents && it.comboComponents.length > 0
            ? { comboComponents: it.comboComponents }
            : {}),
          lineTotal: it.lineTotal,
          vatRate: rate,
          netAmount,
          vatAmount,
        };
      }),
    [cartItems, defaultVatRate, emitterCondition]
  );

  const taxPreview = useMemo(
    () => computeArcaTaxBreakdown(itemsWithVat, adjustmentAmount, emitterCondition),
    [adjustmentAmount, emitterCondition, itemsWithVat]
  );

  const stockUpdates = useMemo(
    () => computeArcaStockUpdatesFromItems(cartItems, wines),
    [cartItems, wines]
  );

  const handleSelectCustomer = (cid: string) => {
    setSelectedCustomerId(cid);
    const found = customers.find((c) => c.id === cid);
    if (!found) return;
    setCustomerName(found.name);
    if (found.phone) setWaPhoneInput(found.phone);
    const inferred = inferInitialReceiverFromCustomer(found);
    setDocNro(inferred.docNro);
    setReceiverIvaId(inferred.ivaId);
  };

  const resolvedPayments = useMemo<PosPaymentSplit[]>(() => {
    if (
      paymentMethod === "Mixto" &&
      Array.isArray(initialPayments) &&
      initialPayments.length > 0
    ) {
      const positive = initialPayments.filter((p) => p.amount > 0);
      if (positive.length > 0) return positive;
    }
    const singleMethod: PosSinglePaymentMethod =
      paymentMethod === "Mixto" ? "Efectivo" : paymentMethod;
    return [{ method: singleMethod, amount: total, reference: "" }];
  }, [initialPayments, paymentMethod, total]);

  const handleEmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!arcaConfig || !isArcaConfigured) {
      setErrorMsg(
        "Debe configurar el CUIT y las credenciales/certificado AFIP en el módulo ARCA antes de emitir."
      );
      return;
    }
    if (cartItems.length === 0) {
      setErrorMsg("El carrito está vacío.");
      return;
    }
    if (selectedReceiverOpt.requiresCuit && !validateArgentineCuit(docNro)) {
      setErrorMsg(
        "Para esta condición frente al IVA es obligatorio ingresar un CUIT válido (11 dígitos)."
      );
      return;
    }
    if (docTipo === 80 && !validateArgentineCuit(docNro)) {
      setErrorMsg("El CUIT ingresado (11 dígitos) no supera la validación de dígito verificador.");
      return;
    }
    if (requiresIdentificationByAmount) {
      setErrorMsg(
        `Operaciones desde ${formatARS(anonLimit)} a Consumidor Final requieren identificar DNI o CUIT según normativa AFIP.`
      );
      return;
    }

    // Stock pre-check before contacting AFIP
    const winesMap = new Map(wines.map((w) => [w.id, w]));
    for (const st of stockUpdates) {
      const targetWine = winesMap.get(st.wineId);
      if (!targetWine) continue;
      const needed = Math.abs(st.delta ?? 0);
      const avail = Math.max(0, Math.round(targetWine.cantidad));
      if (Boolean(targetWine.outOfStock) || avail < needed) {
        setErrorMsg(
          `Stock insuficiente para «${targetWine.nombre}» (disp: ${avail}, pedido: ${needed}).`
        );
        return;
      }
    }

    setEmitting(true);
    setErrorMsg("");

    const idempotencyKey = `inv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const parsedTendered =
      paymentMethod === "Efectivo"
        ? Math.max(0, Math.round(Number(cashTendered) || total))
        : null;
    const draftInput: ArcaEmitDraftInput = {
      ownerUid: uid,
      idempotencyKey,
      ...(selectedCustomerId ? { customerId: selectedCustomerId } : {}),
      customerName: customerName.trim() || "Consumidor Final",
      docTipo,
      docNro: cleanDocDigits || "0",
      condicionIvaReceptorId: receiverIvaId,
      items: itemsWithVat,
      subtotal,
      adjustmentAmount,
      adjustmentLabel,
      total: taxPreview.total,
      paymentMethod,
      payments: resolvedPayments,
      cashTendered: parsedTendered,
      changeDue:
        paymentMethod === "Efectivo" && parsedTendered !== null
          ? Math.max(0, parsedTendered - taxPreview.total)
          : null,
      priceTier,
      notes: notes.trim(),
    };

    try {
      const res = await emitArcaVoucher(draftInput);
      if (!res.ok || !res.authorized) {
        throw new Error("AFIP / ARCA no devolvió autorización CAE.");
      }

      const invoiceRecord = buildArcaInvoiceRecordFromAuthorized({
        ownerUid: uid,
        authorized: res.authorized,
        draft: draftInput,
        stockUpdated: stockUpdates.length > 0,
        actor: { uid, name: actorName, role: actorRole },
      });

      await onAuthorized(invoiceRecord, stockUpdates);

      void logTenantAuditEvent({
        ownerId: uid,
        actorUid: uid,
        actorEmail: userEmail,
        actorRole,
        action: "arca_invoice_emit",
        targetType: "arcaInvoice",
        targetId: invoiceRecord.id,
        summary: `${getArcaCbteShortName(invoiceRecord.cbteTipo)} ${invoiceRecord.cbteFormatted} por ${formatARS(invoiceRecord.total)} (CAE ${invoiceRecord.cae})`,
      }).catch(() => undefined);

      setSuccessInvoice(invoiceRecord);
      onCheckoutCompleted?.();
    } catch (err: unknown) {
      if (isArcaConnectivityOrOutageError(err)) {
        try {
          const errMessage =
            typeof navigator !== "undefined" && !navigator.onLine
              ? "Dispositivo sin conexión a internet al facturar."
              : err instanceof Error
                ? err.message
                : "Sin respuesta de servidor AFIP / ARCA.";
          const voucher = await enqueueArcaContingencyVoucher({
            tenantUid: uid,
            draft: draftInput,
            stockUpdates,
            errorMessage: errMessage,
            actor: { uid, name: actorName, role: actorRole },
          });
          await onQueueContingency(voucher);
          setQueuedVoucher(voucher);
          onCheckoutCompleted?.();
          return;
        } catch (queueErr) {
          setErrorMsg(
            queueErr instanceof Error
              ? queueErr.message
              : "No se pudo guardar la factura en cola de contingencia."
          );
        }
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "Error al emitir comprobante electrónico en AFIP."
        );
      }
    } finally {
      setEmitting(false);
    }
  };

  const handleDownloadFile = async (
    inv: ArcaInvoiceRecord,
    format: "a4" | "thermal_pdf" | "png"
  ) => {
    try {
      if (format === "a4") {
        const blob = await generateArcaA4PdfBlob(inv, arcaConfig, tpl);
        triggerBlobDownload(blob, buildArcaReceiptFileName(inv, "pdf", "a4"));
      } else if (format === "thermal_pdf") {
        const blob = await generateArcaReceiptPdfBlob(inv, arcaConfig, tpl);
        triggerBlobDownload(blob, buildArcaReceiptFileName(inv, "pdf", "thermal"));
      } else {
        const blob = await generateArcaReceiptPngBlob(inv, arcaConfig, tpl);
        triggerBlobDownload(blob, buildArcaReceiptFileName(inv, "png", "thermal"));
      }
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Error al generar el comprobante."
      );
    }
  };

  const normalizedPhone = normalizeWhatsAppPhone(waPhoneInput);
  const waHref = useMemo(() => {
    if (!successInvoice || normalizedPhone.length < 8) return "#";
    const text = buildArcaWhatsAppCaption(successInvoice, arcaConfig, tpl);
    return `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(text)}`;
  }, [arcaConfig, normalizedPhone, successInvoice, tpl]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Emisión de Factura Fiscal AFIP / ARCA"
    >
      <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl shadow-2xl border border-[#E6DFD5] overflow-hidden flex flex-col max-h-[94vh]">
        <div className="px-5 py-4 bg-gradient-to-r from-emerald-900 to-teal-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck className="w-6 h-6 text-emerald-300 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold truncate">
                Factura Electrónica AFIP / ARCA (F9)
              </h2>
              <p className="text-xs text-emerald-100/80 truncate">
                {arcaConfig?.cuit
                  ? `${getArcaCbteShortName(voucherMeta.cbteTipo)} · PV ${String(arcaConfig.pointOfSale).padStart(4, "0")} · ${arcaConfig.environment === "produccion" ? "Producción" : "Homologación"}`
                  : "Autorización oficial con CAE y QR AFIP"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-2 rounded-xl text-white/80 hover:bg-white/10 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {successInvoice ? (
          <div className="flex-1 overflow-y-auto flex flex-col bg-[#EFECE6]">
            <div className="px-5 py-3 bg-emerald-50 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-emerald-900">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <div className="text-xs">
                  <p className="font-bold">
                    {getArcaCbteShortName(successInvoice.cbteTipo)} {successInvoice.cbteFormatted} autorizada
                  </p>
                  <p className="font-mono text-emerald-700">
                    CAE: {successInvoice.cae} · Vto:{" "}
                    {successInvoice.caeFchVto.replace(/(\d{4})(\d{2})(\d{2})/, "$3/$2/$1")}
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-white border border-emerald-200 font-mono text-xs font-bold text-emerald-900 tabular-nums">
                {formatARS(successInvoice.total)}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              <ThermalReceiptPreview
                arcaInvoice={successInvoice}
                arcaConfig={arcaConfig}
                template={tpl}
              />
            </div>

            <div className="px-5 py-4 bg-white border-t border-[#E6DFD5] flex flex-col gap-3 shrink-0">
              {waPromptOpen && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-900">
                      Enviar factura por WhatsApp
                    </span>
                    <div className="inline-flex gap-1 p-0.5 bg-white border border-emerald-200 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setWaFormat("pdf")}
                        className={`px-2 py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 ${
                          waFormat === "pdf"
                            ? "bg-emerald-700 text-white"
                            : "text-emerald-800"
                        }`}
                      >
                        <FileText className="w-3 h-3" />
                        PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => setWaFormat("png")}
                        className={`px-2 py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 ${
                          waFormat === "png"
                            ? "bg-emerald-700 text-white"
                            : "text-emerald-800"
                        }`}
                      >
                        <ImageIcon className="w-3 h-3" />
                        Imagen
                      </button>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      ref={waInputRef}
                      type="tel"
                      value={waPhoneInput}
                      onChange={(e) => setWaPhoneInput(e.target.value)}
                      placeholder="N° celular del cliente (ej. 223 524-6855)"
                      className="flex-1 min-h-[38px] px-3 rounded-lg border border-emerald-200 bg-white text-xs font-mono"
                    />
                    {normalizedPhone.length >= 8 && (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          void handleDownloadFile(
                            successInvoice,
                            waFormat === "png" ? "png" : "thermal_pdf"
                          );
                          setWaFeedback(
                            `Se descargó el archivo ${waFormat.toUpperCase()} para adjuntar en WhatsApp.`
                          );
                        }}
                        className="min-h-[38px] px-3.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>Enviar</span>
                      </a>
                    )}
                  </div>
                  {waFeedback && (
                    <p className="text-[11px] text-emerald-900">{waFeedback}</p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {onTriggerThermalPrint && (
                  <button
                    type="button"
                    onClick={() => void onTriggerThermalPrint(successInvoice)}
                    className="min-h-[40px] px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <Printer className="w-4 h-4 shrink-0" />
                    <span>Imprimir ({tpl.paperWidthMm}mm)</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDownloadFile(successInvoice, "thermal_pdf")}
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>PDF {tpl.paperWidthMm}mm</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadFile(successInvoice, "a4")}
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                  <span>PDF A4</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWaPromptOpen((v) => !v);
                    window.requestAnimationFrame(() => waInputRef.current?.focus());
                  }}
                  className="min-h-[40px] px-3 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <Smartphone className="w-3.5 h-3.5 shrink-0" />
                  <span>WhatsApp</span>
                </button>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="w-full min-h-[42px] bg-[#171412] hover:bg-[#2F2A27] text-white font-semibold rounded-xl text-xs transition-colors"
              >
                Cerrar y continuar en Caja POS
              </button>
            </div>
          </div>
        ) : queuedVoucher ? (
          <div className="p-6 space-y-5 overflow-y-auto">
            <div className="flex flex-col items-center text-center gap-3">
              <div className="w-14 h-14 rounded-2xl bg-amber-100 text-amber-700 border border-amber-200 flex items-center justify-center">
                <WifiOff className="w-7 h-7" />
              </div>
              <div>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[11px] font-bold uppercase tracking-wide mb-2">
                  <Clock className="w-3.5 h-3.5" />
                  Contingencia Offline AFIP
                </span>
                <h3 className="text-lg font-bold text-[#171412]">
                  Comprobante en cola · Pendiente de CAE
                </h3>
                <p className="text-xs text-[#6E655F] mt-1 max-w-md">
                  No hubo respuesta de internet o de los servidores de AFIP. La venta quedó resguardada localmente y se descontó el stock sin duplicarse.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-[#6E655F]">Tipo estimado:</span>
                <span className="font-semibold text-[#171412]">
                  {getArcaCbteShortName(voucherMeta.cbteTipo)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#6E655F]">Receptor:</span>
                <span className="font-semibold text-[#171412]">
                  {queuedVoucher.draft.customerName} (
                  {getArcaReceiverIvaLabel(queuedVoucher.draft.condicionIvaReceptorId)})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#6E655F]">Importe total:</span>
                <span className="font-mono font-bold text-[#171412]">
                  {formatARS(queuedVoucher.draft.total)}
                </span>
              </div>
              <div className="pt-2 border-t border-[#E6DFD5] text-[11px] text-amber-800">
                Motivo registrado: {queuedVoucher.lastError}
              </div>
            </div>

            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-900 leading-relaxed">
              En cuanto vuelva internet o la conexión con AFIP, el sistema emitirá automáticamente el CAE y el QR oficial sin perder esta venta (también podés reintentar manualmente desde la pestaña <strong>AFIP / ARCA → Contingencia</strong>).
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] bg-[#171412] hover:bg-[#2F2A27] text-white font-semibold rounded-xl text-xs transition-colors"
            >
              Entendido · Volver a Caja POS
            </button>
          </div>
        ) : (
          <form onSubmit={handleEmit} className="p-5 space-y-4 overflow-y-auto flex-1">
            {!isArcaConfigured && (
              <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Falta configurar AFIP / ARCA</p>
                    <p className="text-[11px] text-amber-800">
                      Cargá tu CUIT, punto de venta y certificado digital (o token API) para autorizar facturas.
                    </p>
                  </div>
                </div>
                {onGoToArcaConfig && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onGoToArcaConfig();
                    }}
                    className="min-h-[34px] px-3 rounded-lg bg-amber-800 hover:bg-amber-900 text-white font-semibold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    <span>Ir a Configurar AFIP</span>
                  </button>
                )}
              </div>
            )}

            {errorMsg && (
              <div className="p-3 bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] rounded-xl text-xs font-medium flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Quick Customer selector if customer list exists */}
            {customers.length > 0 && (
              <div>
                <label className="block text-xs font-semibold text-[#171412] mb-1">
                  Cargar cliente registrado (opcional)
                </label>
                <select
                  value={selectedCustomerId}
                  onChange={(e) => handleSelectCustomer(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                >
                  <option value="">-- Consumidor Final / Ingreso manual --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.taxId ? ` (${c.taxId})` : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#171412] mb-1">
                  Nombre / Razón Social Receptor *
                </label>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm focus:outline-none focus:border-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171412] mb-1">
                  Condición IVA Receptor (RG 5616)
                </label>
                <select
                  value={receiverIvaId}
                  onChange={(e) =>
                    setReceiverIvaId(Number(e.target.value) as ArcaReceiverIvaId)
                  }
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm focus:outline-none focus:border-emerald-600"
                >
                  {ARCA_RECEIVER_IVA_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#171412] mb-1">
                  {selectedReceiverOpt.requiresCuit
                    ? "CUIT del Receptor (11 dígitos) *"
                    : requiresIdentificationByAmount
                      ? "DNI o CUIT obligatorio *"
                      : "DNI o CUIT (opcional para Consumidor Final)"}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={13}
                  required={selectedReceiverOpt.requiresCuit || requiresIdentificationByAmount}
                  value={docNro}
                  onChange={(e) => setDocNro(e.target.value)}
                  placeholder={
                    selectedReceiverOpt.requiresCuit
                      ? "20123456789"
                      : "DNI o CUIT sin puntos"
                  }
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm font-mono focus:outline-none focus:border-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171412] mb-1">
                  Medio de Pago
                </label>
                {paymentMethod === "Mixto" && resolvedPayments.length > 1 ? (
                  <div className="min-h-[42px] px-3 py-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#171412]">
                      Mixto ({resolvedPayments.map((p) => `${p.method} ${formatARS(p.amount)}`).join(" + ")})
                    </span>
                    <button
                      type="button"
                      onClick={() => setPaymentMethod("Efectivo")}
                      className="text-emerald-700 underline font-semibold"
                    >
                      Cambiar
                    </button>
                  </div>
                ) : (
                  <select
                    value={paymentMethod}
                    onChange={(e) =>
                      setPaymentMethod(e.target.value as PosPaymentMethod)
                    }
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm focus:outline-none focus:border-emerald-600"
                  >
                    <option value="Efectivo">Efectivo</option>
                    <option value="Transferencia">Transferencia</option>
                    <option value="QR Mercado Pago">QR Mercado Pago</option>
                    <option value="QR Cuenta DNI">QR Cuenta DNI</option>
                    <option value="QR MODO">QR MODO</option>
                    <option value="QR Otros">QR Otros</option>
                    <option value="Posnet Debito">Posnet Débito</option>
                    <option value="Posnet Credito">Posnet Crédito</option>
                    <option value="Cuenta Corriente">Cuenta Corriente</option>
                  </select>
                )}
              </div>
            </div>

            {paymentMethod === "Efectivo" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#171412] mb-1">
                    Efectivo recibido ($)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    value={cashTendered}
                    onChange={(e) => setCashTendered(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm font-mono focus:outline-none focus:border-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#171412] mb-1">
                    Observaciones del comprobante (opcional)
                  </label>
                  <input
                    type="text"
                    maxLength={240}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Nota interna..."
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm focus:outline-none focus:border-emerald-600"
                  />
                </div>
              </div>
            )}

            {/* Fiscal Summary Card */}
            <div className="p-4 bg-[#FAF8F5] rounded-xl border border-[#E6DFD5] flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs">
                <p className="font-bold text-[#171412]">
                  {getArcaCbteShortName(voucherMeta.cbteTipo)} (Cód.{" "}
                  {String(voucherMeta.cbteTipo).padStart(3, "0")})
                </p>
                <p className="text-[#6E655F] font-mono">
                  PV: {String(arcaConfig?.pointOfSale || 1).padStart(4, "0")} · CUIT Emisor:{" "}
                  {arcaConfig?.cuit ? formatCuitDisplay(arcaConfig.cuit) : "Sin cargar"}
                </p>
                {voucherMeta.discriminatesVat && (
                  <p className="text-[#6E655F] font-mono">
                    Neto: {formatARS(taxPreview.neto)} · IVA: {formatARS(taxPreview.ivaAmount)}
                  </p>
                )}
              </div>
              <div className="text-right">
                <p className="text-[11px] text-[#6E655F]">Total Fiscal</p>
                <p className="text-2xl font-bold text-emerald-800 font-mono tabular-nums">
                  {formatARS(taxPreview.total)}
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold text-[#6E655F] hover:text-[#171412]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={emitting || !isArcaConfigured || cartItems.length === 0}
                className="min-h-[44px] px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold shadow-sm transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {emitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Autorizando en AFIP...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>Autorizar y Emitir Factura (F9)</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
