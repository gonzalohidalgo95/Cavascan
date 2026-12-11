import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  Clock,
  DollarSign,
  Download,
  FileSpreadsheet,
  FileText,
  HelpCircle,
  Key,
  Lock,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import type {
  ArcaApiProviderId,
  ArcaConfig,
  ArcaConnectionMode,
  ArcaEmitDraftInput,
  ArcaEmitterIvaCondition,
  ArcaEnvironment,
  ArcaInvoiceRecord,
} from "../types/arca";
import { formatCuitDisplay } from "../types/arca";
import type { PosTicketTemplate, WineItem } from "../types/wine";
import type {
  CashDenominationBreakdown,
  CashMovementType,
  CashShift,
} from "../types/cashShift";
import {
  buildArcaInvoiceRecordFromAuthorized,
  emitArcaVoucher,
  requestArcaCsr,
  saveArcaApiProviderCredentials,
  saveArcaConfig,
  saveArcaDirectCredentials,
  subscribeArcaConfig,
  subscribeUserArcaInvoices,
  testArcaConnection,
  type ArcaConnectionTestResult,
} from "../lib/arcaStore";
import type { ArcaPendingContingencyVoucher } from "../lib/arcaContingencyStore";
import { calculateArcaShiftLiveMetrics } from "../lib/arcaCashShiftStore";
import type { PosStockDecrementUpdate } from "../lib/firestoreStore";
import {
  buildArcaReceiptFileName,
  buildArcaWhatsAppCaption,
  exportArcaLibroIvaExcel,
  generateArcaA4PdfBlob,
  generateArcaReceiptPdfBlob,
  generateArcaReceiptPngBlob,
} from "../lib/arcaReceipt";
import { logTenantAuditEvent } from "../lib/auditLogStore";
import { loadLocalPosTicketTemplate } from "../lib/posPrinter";
import { normalizeWhatsAppPhone, triggerBlobDownload } from "../lib/receiptShare";
import { formatARS } from "../lib/storage";
import CashShiftModal from "./CashShiftModal";
import ThermalReceiptPreview from "./ThermalReceiptPreview";

interface ArcaFiscalViewProps {
  uid: string;
  userEmail: string;
  actorRole?: "owner" | "employee" | "superadmin";
  actorName?: string;
  wines?: WineItem[];
  arcaInvoices?: ArcaInvoiceRecord[];
  arcaContingencyList?: ArcaPendingContingencyVoucher[];
  ticketTemplate?: PosTicketTemplate;
  activeArcaCashShift?: CashShift | null;
  arcaCashShiftsHistory?: CashShift[];
  canConfigure?: boolean;
  canCreditNote?: boolean;
  canCashShift?: boolean;
  canDeleteShiftHistory?: boolean;
  onRetryContingency?: (
    voucherId: string
  ) => Promise<{ ok: boolean; error?: string; errorMessage?: string }>;
  onFlushAllContingency?: () => Promise<
    void | { authorizedCount: number; remainingCount: number }
  >;
  onDiscardContingency?: (voucherId: string) => Promise<void>;
  onCreditNoteCommitted?: (
    originalInvoiceId: string,
    creditNote: ArcaInvoiceRecord,
    stockRestorations: PosStockDecrementUpdate[]
  ) => Promise<void>;
  onOpenArcaCashShift?: (params: {
    shiftName: string;
    operatorName: string;
    openingCash: number;
    openingNotes?: string;
  }) => Promise<CashShift> | CashShift;
  onRecordArcaCashMovement?: (params: {
    type: CashMovementType;
    amount: number;
    reason: string;
    operatorName: string;
  }) => Promise<CashShift | null> | CashShift | null;
  onCloseArcaCashShift?: (params: {
    countedCash: number;
    closingNotes?: string;
    denominationBreakdown?: CashDenominationBreakdown;
  }) => Promise<CashShift | null> | CashShift | null;
  onDeleteArcaCashShift?: (shiftId: string) => Promise<void> | void;
}

type ArcaSubTab =
  | "config"
  | "invoices"
  | "contingency"
  | "libro_iva"
  | "cash_shifts";

export default function ArcaFiscalView({
  uid,
  userEmail,
  actorRole = "owner",
  actorName = "Usuario",
  wines = [],
  arcaInvoices: passedArcaInvoices,
  arcaContingencyList = [],
  ticketTemplate,
  activeArcaCashShift = null,
  arcaCashShiftsHistory = [],
  canConfigure = true,
  canCreditNote = true,
  canCashShift = true,
  canDeleteShiftHistory = true,
  onRetryContingency,
  onFlushAllContingency,
  onDiscardContingency,
  onCreditNoteCommitted,
  onOpenArcaCashShift,
  onRecordArcaCashMovement,
  onCloseArcaCashShift,
  onDeleteArcaCashShift,
}: ArcaFiscalViewProps) {
  const effectiveTemplate = useMemo(
    () => ticketTemplate ?? loadLocalPosTicketTemplate(),
    [ticketTemplate]
  );

  const [subTab, setSubTab] = useState<ArcaSubTab>(() =>
    !canConfigure ? "invoices" : "config"
  );
  const [arcaConfig, setArcaConfig] = useState<ArcaConfig | null>(null);
  const [localInvoices, setLocalInvoices] = useState<ArcaInvoiceRecord[]>([]);
  const invoices = passedArcaInvoices ?? localInvoices;

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ArcaConnectionTestResult | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  // Form state for config
  const [cuit, setCuit] = useState("");
  const [razonSocial, setRazonSocial] = useState("");
  const [ivaCondition, setIvaCondition] =
    useState<ArcaEmitterIvaCondition>("monotributo");
  const [pointOfSale, setPointOfSale] = useState(1);
  const [domicilioFiscal, setDomicilioFiscal] = useState("");
  const [ingresosBrutos, setIngresosBrutos] = useState("");
  const [inicioActividades, setInicioActividades] = useState("");
  const [anonLimitStr, setAnonLimitStr] = useState("400000");
  const [environment, setEnvironment] =
    useState<ArcaEnvironment>("homologacion");
  const [connectionMode, setConnectionMode] =
    useState<ArcaConnectionMode>("direct_cert");
  const [apiProviderId, setApiProviderId] =
    useState<ArcaApiProviderId>("afipsdk");
  const [apiToken, setApiToken] = useState("");
  const [certPem, setCertPem] = useState("");
  const [keyPem, setKeyPem] = useState("");
  const [csrOutput, setCsrOutput] = useState("");
  const [generatingCsr, setGeneratingCsr] = useState(false);

  // Invoices search, QR preview & Credit Note state
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [previewInvoice, setPreviewInvoice] =
    useState<ArcaInvoiceRecord | null>(null);
  const [waPhoneInput, setWaPhoneInput] = useState("");
  const [confirmCreditNoteId, setConfirmCreditNoteId] = useState<string | null>(
    null
  );
  const [issuingCreditNoteId, setIssuingCreditNoteId] = useState<string | null>(
    null
  );

  // Contingency offline queue actions
  const [flushingQueue, setFlushingQueue] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [confirmDiscardId, setConfirmDiscardId] = useState<string | null>(null);

  // Libro IVA export
  const [exportingIva, setExportingIva] = useState(false);

  // Fiscal Cash Shift modal
  const [showCashShiftModal, setShowCashShiftModal] = useState(false);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (!uid) return;
    const unsubConfig = subscribeArcaConfig(
      uid,
      (cfg) => {
        setArcaConfig(cfg);
        if (cfg) {
          setCuit(cfg.cuit || "");
          setRazonSocial(cfg.razonSocial || "");
          setIvaCondition(cfg.ivaCondition || "monotributo");
          setPointOfSale(cfg.pointOfSale || 1);
          setDomicilioFiscal(cfg.domicilioFiscal || "");
          setIngresosBrutos(cfg.ingresosBrutos || "");
          setInicioActividades(cfg.inicioActividades || "");
          setAnonLimitStr(String(cfg.anonFinalConsumerLimit ?? 400000));
          setEnvironment(cfg.environment || "homologacion");
          setConnectionMode(cfg.connectionMode || "direct_cert");
          if (cfg.apiProviderId) setApiProviderId(cfg.apiProviderId);
        }
      },
      (err) => {
        setErrorMsg(err.message);
      }
    );

    const unsubInvoices =
      passedArcaInvoices === undefined
        ? subscribeUserArcaInvoices(
            uid,
            (invs) => setLocalInvoices(invs),
            (err) => console.warn("Arca invoices load error:", err)
          )
        : () => {};

    return () => {
      unsubConfig();
      unsubInvoices();
    };
  }, [passedArcaInvoices, uid]);

  const filteredInvoices = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter(
      (inv) =>
        inv.cbteFormatted.toLowerCase().includes(q) ||
        inv.customerName.toLowerCase().includes(q) ||
        (inv.docNro || "").toLowerCase().includes(q) ||
        inv.cae.toLowerCase().includes(q)
    );
  }, [invoiceSearch, invoices]);

  const fiscalCashLiveMetrics = useMemo(() => {
    if (!activeArcaCashShift) return null;
    return calculateArcaShiftLiveMetrics(activeArcaCashShift, invoices);
  }, [activeArcaCashShift, invoices]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfigure) return;
    setSaving(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const parsedLimit = Math.max(1000, Math.round(Number(anonLimitStr) || 400000));
      const updated = await saveArcaConfig(uid, {
        ownerId: uid,
        cuit,
        razonSocial,
        ivaCondition,
        pointOfSale: Number(pointOfSale) || 1,
        domicilioFiscal,
        ingresosBrutos,
        inicioActividades,
        anonFinalConsumerLimit: parsedLimit,
        environment,
        connectionMode,
        apiProviderId,
      });
      setArcaConfig(updated);
      await logTenantAuditEvent({
        ownerId: uid,
        actorUid: uid,
        actorEmail: userEmail,
        actorRole,
        action: "arca_config_update",
        targetType: "arcaConfig",
        targetId: uid,
        summary: `Configuración ARCA actualizada (CUIT ${cuit}, PV ${pointOfSale})`,
      });
      setSuccessMsg("Configuración ARCA guardada exitosamente.");
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Error al guardar configuración ARCA."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setErrorMsg("");
    setSuccessMsg("");
    setTestResult(null);
    try {
      const res = await testArcaConnection(uid);
      setTestResult(res);
      if (res.ok) {
        setSuccessMsg(res.message);
      } else {
        setErrorMsg(res.message);
      }
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Error al probar conexión con ARCA."
      );
    } finally {
      setTesting(false);
    }
  };

  const handleGenerateCsr = async () => {
    if (!canConfigure) return;
    if (!cuit || !razonSocial) {
      setErrorMsg("Ingrese CUIT y Razón Social antes de generar el CSR.");
      return;
    }
    setGeneratingCsr(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await requestArcaCsr({
        ownerUid: uid,
        cuit,
        razonSocial,
        environment,
      });
      if (res.ok && res.csrPem) {
        setCsrOutput(res.csrPem);
        setSuccessMsg(
          "CSR generado correctamente. Copialo para solicitar tu certificado en AFIP."
        );
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Error al generar CSR.");
    } finally {
      setGeneratingCsr(false);
    }
  };

  const handleUploadCredentials = async () => {
    if (!canConfigure) return;
    if (connectionMode === "direct_cert") {
      if (!certPem || !keyPem) {
        setErrorMsg("Ingrese el Certificado PEM y la Clave Privada PEM.");
        return;
      }
      setSaving(true);
      setErrorMsg("");
      setSuccessMsg("");
      try {
        const res = await saveArcaDirectCredentials({
          ownerUid: uid,
          environment,
          cuit,
          certificatePem: certPem,
          privateKeyPem: keyPem,
        });
        if (res.ok) {
          setSuccessMsg(
            `Credenciales guardadas y verificadas. CUIT: ${res.certSubject || cuit}, Vence: ${res.certValidTo || "N/D"}`
          );
          setCertPem("");
          setKeyPem("");
        }
      } catch (err: unknown) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "Error al guardar credenciales directas."
        );
      } finally {
        setSaving(false);
      }
    } else {
      if (!apiToken) {
        setErrorMsg("Ingrese el Token de API del proveedor.");
        return;
      }
      setSaving(true);
      setErrorMsg("");
      setSuccessMsg("");
      try {
        const res = await saveArcaApiProviderCredentials({
          ownerUid: uid,
          environment,
          providerId: apiProviderId,
          apiToken,
        });
        if (res.ok) {
          setSuccessMsg("Token del proveedor API guardado correctamente.");
          setApiToken("");
        }
      } catch (err: unknown) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "Error al guardar credenciales de API."
        );
      } finally {
        setSaving(false);
      }
    }
  };

  const handleDownloadInvoiceA4 = async (inv: ArcaInvoiceRecord) => {
    try {
      const blob = await generateArcaA4PdfBlob(inv, arcaConfig, effectiveTemplate);
      triggerBlobDownload(blob, buildArcaReceiptFileName(inv, "pdf"));
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Error al generar PDF A4.");
    }
  };

  const handleDownloadInvoiceThermal = async (inv: ArcaInvoiceRecord) => {
    try {
      const blob = await generateArcaReceiptPdfBlob(
        inv,
        arcaConfig,
        effectiveTemplate
      );
      triggerBlobDownload(blob, buildArcaReceiptFileName(inv, "pdf"));
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Error al generar ticket PDF."
      );
    }
  };

  const handleDownloadInvoicePng = async (inv: ArcaInvoiceRecord) => {
    try {
      const blob = await generateArcaReceiptPngBlob(
        inv,
        arcaConfig,
        effectiveTemplate
      );
      triggerBlobDownload(blob, buildArcaReceiptFileName(inv, "png"));
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Error al generar PNG.");
    }
  };

  const handleExportLibroIva = async () => {
    setExportingIva(true);
    setErrorMsg("");
    try {
      await exportArcaLibroIvaExcel(invoices, arcaConfig);
      setSuccessMsg("Libro IVA Ventas exportado en Excel (.xlsx).");
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo exportar el Libro IVA Ventas."
      );
    } finally {
      setExportingIva(false);
    }
  };

  const handleIssueCreditNote = async (orig: ArcaInvoiceRecord) => {
    if (!canCreditNote || orig.isCreditNote || orig.status === "credited") return;
    setIssuingCreditNoteId(orig.id);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const draft: ArcaEmitDraftInput = {
        ownerUid: uid,
        idempotencyKey: `nc_${orig.id}_${Date.now()}`,
        ...(orig.customerId ? { customerId: orig.customerId } : {}),
        customerName: orig.customerName,
        docTipo: orig.docTipo,
        docNro: orig.docNro,
        condicionIvaReceptorId: orig.condicionIvaReceptorId,
        items: orig.items,
        subtotal: orig.subtotal,
        adjustmentAmount: orig.adjustmentAmount,
        adjustmentLabel: orig.adjustmentLabel,
        total: orig.total,
        paymentMethod: orig.paymentMethod,
        payments: orig.payments || [],
        cashTendered: orig.cashTendered ?? null,
        changeDue: orig.changeDue ?? null,
        priceTier: orig.priceTier,
        notes: `Nota de Crédito sobre ${orig.cbteLetra} ${orig.cbteFormatted}`,
        isCreditNote: true,
        associatedInvoice: {
          id: orig.id,
          cbteTipo: orig.cbteTipo,
          pointOfSale: orig.pointOfSale,
          cbteNumero: orig.cbteNumero,
          cbteFch: orig.cbteFch,
          cbteFormatted: orig.cbteFormatted,
        },
      };

      const res = await emitArcaVoucher(draft);
      if (!res.ok || !res.authorized) {
        throw new Error("AFIP rechazó la Nota de Crédito.");
      }

      const winesMap = new Map(wines.map((w) => [w.id, w]));
      const qtyByWine = new Map<string, number>();
      if (orig.stockUpdated) {
        for (const it of orig.items) {
          if (Array.isArray(it.comboComponents) && it.comboComponents.length > 0) {
            for (const c of it.comboComponents) {
              if (!c.wineId || !winesMap.has(c.wineId)) continue;
              const q = Math.max(1, Math.round(c.qty || 1)) * it.qty;
              qtyByWine.set(c.wineId, (qtyByWine.get(c.wineId) ?? 0) + q);
            }
          } else if (it.wineId && winesMap.has(it.wineId)) {
            qtyByWine.set(it.wineId, (qtyByWine.get(it.wineId) ?? 0) + it.qty);
          }
        }
      }

      const restorations: PosStockDecrementUpdate[] = [];
      for (const [wineId, qty] of qtyByWine.entries()) {
        const w = winesMap.get(wineId);
        if (!w) continue;
        const nextCantidad = Math.min(100_000, Math.max(0, w.cantidad + qty));
        restorations.push({
          wineId,
          nextCantidad,
          nextOutOfStock: nextCantidad === 0,
          delta: qty,
        });
      }

      const ncRecord = buildArcaInvoiceRecordFromAuthorized({
        ownerUid: uid,
        authorized: res.authorized,
        draft,
        stockUpdated: restorations.length > 0,
        actor: { uid, name: actorName, role: actorRole },
      });

      if (onCreditNoteCommitted) {
        await onCreditNoteCommitted(orig.id, ncRecord, restorations);
      }

      await logTenantAuditEvent({
        ownerId: uid,
        actorUid: uid,
        actorEmail: userEmail,
        actorRole,
        action: "arca_credit_note_emit",
        targetType: "arcaInvoice",
        targetId: ncRecord.id,
        summary: `NC ${ncRecord.cbteLetra} ${ncRecord.cbteFormatted} emitida sobre ${orig.cbteFormatted} (CAE ${ncRecord.cae})`,
      });

      setSuccessMsg(
        `Nota de Crédito ${ncRecord.cbteLetra} ${ncRecord.cbteFormatted} autorizada (CAE ${ncRecord.cae}).`
      );
      setPreviewInvoice(ncRecord);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudo emitir la Nota de Crédito AFIP."
      );
    } finally {
      setIssuingCreditNoteId(null);
      setConfirmCreditNoteId(null);
    }
  };

  const handleRetrySingleContingency = async (voucherId: string) => {
    if (!onRetryContingency) return;
    setRetryingId(voucherId);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await onRetryContingency(voucherId);
      if (res.ok) {
        setSuccessMsg("Comprobante pendiente autorizado correctamente en AFIP.");
      } else {
        setErrorMsg(
          res.errorMessage ||
            res.error ||
            "No se pudo autorizar todavía en AFIP."
        );
      }
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Error al reintentar comprobante."
      );
    } finally {
      setRetryingId(null);
    }
  };

  const handleFlushAll = async () => {
    if (!onFlushAllContingency) return;
    setFlushingQueue(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      await onFlushAllContingency();
      setSuccessMsg("Cola de contingencia AFIP procesada.");
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Error al procesar cola AFIP."
      );
    } finally {
      setFlushingQueue(false);
    }
  };

  const normalizedPhone = normalizeWhatsAppPhone(waPhoneInput);
  const waHref = useMemo(() => {
    if (!previewInvoice || normalizedPhone.length < 8) return "#";
    const text = buildArcaWhatsAppCaption(
      previewInvoice,
      arcaConfig,
      effectiveTemplate
    );
    return `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(text)}`;
  }, [arcaConfig, effectiveTemplate, normalizedPhone, previewInvoice]);

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-4 py-5 sm:py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-gradient-to-r from-emerald-900 via-teal-900 to-slate-900 p-5 sm:p-6 rounded-2xl shadow-xl text-white">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-emerald-500/20 border border-emerald-400/30 rounded-xl shrink-0">
            <ShieldCheck className="w-7 h-7 sm:w-8 sm:h-8 text-emerald-400" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
              Facturación Electrónica AFIP / ARCA
            </h1>
            <p className="text-emerald-200/85 text-xs sm:text-sm">
              Facturas A, B, C y Notas de Crédito con CAE, QR oficial y cola de contingencia offline.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 ${
              isOnline
                ? "bg-emerald-500/20 border border-emerald-400/30 text-emerald-200"
                : "bg-amber-500/20 border border-amber-400/30 text-amber-200"
            }`}
          >
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{isOnline ? "En línea" : "Sin internet"}</span>
          </span>
          <span
            className={`px-3 py-1.5 rounded-full text-xs font-semibold uppercase tracking-wide ${
              arcaConfig?.environment === "produccion"
                ? "bg-red-500/20 border border-red-400/30 text-red-200"
                : "bg-amber-500/20 border border-amber-400/30 text-amber-200"
            }`}
          >
            {arcaConfig?.environment === "produccion" ? "Producción" : "Homologación"}
          </span>
          <span className="px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 font-mono">
            PV {String(arcaConfig?.pointOfSale || 1).padStart(4, "0")}
          </span>
        </div>
      </div>

      {/* Offline contingency pending banner */}
      {arcaContingencyList.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-amber-900">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm">
              <p className="font-bold">
                {arcaContingencyList.length} factura(s) en Contingencia Offline pendientes de CAE AFIP
              </p>
              <p className="text-amber-800/90 text-xs">
                Se reintentarán automáticamente al volver internet o podés emitirlas manualmente desde la pestaña Contingencia.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSubTab("contingency")}
              className="min-h-[38px] px-3 rounded-xl border border-amber-300 bg-white text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              Ver cola ({arcaContingencyList.length})
            </button>
            {isOnline && onFlushAllContingency && (
              <button
                type="button"
                disabled={flushingQueue}
                onClick={() => void handleFlushAll()}
                className="min-h-[38px] px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${flushingQueue ? "animate-spin" : ""}`} />
                <span>Reintentar todas</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Navigation SubTabs */}
      <div className="flex border-b border-gray-200 overflow-x-auto bg-white rounded-t-2xl px-2">
        <button
          type="button"
          onClick={() => setSubTab("config")}
          className={`px-4 sm:px-5 py-3 font-medium text-xs sm:text-sm flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors ${
            subTab === "config"
              ? "border-emerald-600 text-emerald-700 bg-emerald-50/50"
              : "border-transparent text-gray-500 hover:text-gray-700"
          }`}
        >
          <Building2 className="w-4 h-4" />
          Configuración AFIP
        </button>
        <button
          type="button"
          onClick={() => setSubTab("invoices")}
          className={`px-4 sm:px-5 py-3 font-medium text-xs sm:text-sm flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors ${
            subTab === "invoices"
              ? "border-emerald-600 text-emerald-700 bg-emerald-50/50"
              : "border-transparent text-gray-500 hover:text-gray-700"
          }`}
        >
          <FileText className="w-4 h-4" />
          Comprobantes ({invoices.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab("contingency")}
          className={`px-4 sm:px-5 py-3 font-medium text-xs sm:text-sm flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors ${
            subTab === "contingency"
              ? "border-emerald-600 text-emerald-700 bg-emerald-50/50"
              : "border-transparent text-gray-500 hover:text-gray-700"
          }`}
        >
          <WifiOff className="w-4 h-4" />
          Contingencia Offline
          {arcaContingencyList.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[11px] font-bold font-mono">
              {arcaContingencyList.length}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setSubTab("libro_iva")}
          className={`px-4 sm:px-5 py-3 font-medium text-xs sm:text-sm flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors ${
            subTab === "libro_iva"
              ? "border-emerald-600 text-emerald-700 bg-emerald-50/50"
              : "border-transparent text-gray-500 hover:text-gray-700"
          }`}
        >
          <FileSpreadsheet className="w-4 h-4" />
          Libro IVA Ventas
        </button>
        <button
          type="button"
          onClick={() => setSubTab("cash_shifts")}
          className={`px-4 sm:px-5 py-3 font-medium text-xs sm:text-sm flex items-center gap-2 border-b-2 whitespace-nowrap transition-colors ${
            subTab === "cash_shifts"
              ? "border-emerald-600 text-emerald-700 bg-emerald-50/50"
              : "border-transparent text-gray-500 hover:text-gray-700"
          }`}
        >
          <DollarSign className="w-4 h-4" />
          Caja Fiscal (Arqueos)
        </button>
      </div>

      {successMsg && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl flex items-center gap-3">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <p className="text-sm font-medium">{successMsg}</p>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 bg-red-50 border border-red-200 text-red-800 rounded-xl flex items-center gap-3">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
          <p className="text-sm font-medium">{errorMsg}</p>
        </div>
      )}

      {/* SubTab 1: Config */}
      {subTab === "config" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {!canConfigure && (
              <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900 flex items-center gap-2">
                <Lock className="w-4 h-4 shrink-0 text-amber-700" />
                <span>
                  Vista de solo lectura: solo el administrador puede modificar CUIT, punto de venta y certificados AFIP.
                </span>
              </div>
            )}

            <form
              onSubmit={handleSaveConfig}
              className="bg-white p-5 sm:p-6 rounded-2xl shadow-sm border border-gray-100 space-y-5"
            >
              <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
                <Building2 className="w-5 h-5 text-emerald-600" />
                Datos Fiscales del Comercio
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    CUIT (sin guiones)
                  </label>
                  <input
                    type="text"
                    maxLength={11}
                    required
                    disabled={!canConfigure}
                    value={cuit}
                    onChange={(e) => setCuit(e.target.value)}
                    placeholder="20123456789"
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-300 focus:ring-2 focus:ring-emerald-500 text-sm disabled:bg-gray-50"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Razón Social
                  </label>
                  <input
                    type="text"
                    required
                    disabled={!canConfigure}
                    value={razonSocial}
                    onChange={(e) => setRazonSocial(e.target.value)}
                    placeholder="Mi Empresa S.R.L."
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-300 focus:ring-2 focus:ring-emerald-500 text-sm disabled:bg-gray-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Condición Frente al IVA
                  </label>
                  <select
                    disabled={!canConfigure}
                    value={ivaCondition}
                    onChange={(e) =>
                      setIvaCondition(e.target.value as ArcaEmitterIvaCondition)
                    }
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-300 focus:ring-2 focus:ring-emerald-500 text-sm disabled:bg-gray-50"
                  >
                    <option value="monotributo">Monotributo (Fact. C)</option>
                    <option value="responsable_inscripto">
                      Resp. Inscripto (Fact. A/B)
                    </option>
                    <option value="exento">Exento (Fact. C)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Punto de Venta AFIP
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={99999}
                    required
                    disabled={!canConfigure}
                    value={pointOfSale}
                    onChange={(e) => setPointOfSale(Number(e.target.value))}
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-300 focus:ring-2 focus:ring-emerald-500 text-sm disabled:bg-gray-50"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Entorno AFIP
                  </label>
                  <select
                    disabled={!canConfigure}
                    value={environment}
                    onChange={(e) =>
                      setEnvironment(e.target.value as ArcaEnvironment)
                    }
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-300 focus:ring-2 focus:ring-emerald-500 text-sm disabled:bg-gray-50"
                  >
                    <option value="homologacion">Homologación (Testing)</option>
                    <option value="produccion">Producción (Real)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Domicilio Fiscal
                  </label>
                  <input
                    type="text"
                    disabled={!canConfigure}
                    value={domicilioFiscal}
                    onChange={(e) => setDomicilioFiscal(e.target.value)}
                    placeholder="Av. Corrientes 1234, CABA"
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-300 focus:ring-2 focus:ring-emerald-500 text-sm disabled:bg-gray-50"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Inicio de Actividades
                  </label>
                  <input
                    type="text"
                    disabled={!canConfigure}
                    value={inicioActividades}
                    onChange={(e) => setInicioActividades(e.target.value)}
                    placeholder="01/01/2023"
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-300 focus:ring-2 focus:ring-emerald-500 text-sm disabled:bg-gray-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Ingresos Brutos / IIBB
                  </label>
                  <input
                    type="text"
                    disabled={!canConfigure}
                    value={ingresosBrutos}
                    onChange={(e) => setIngresosBrutos(e.target.value)}
                    placeholder="901-234567-8"
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-300 focus:ring-2 focus:ring-emerald-500 text-sm disabled:bg-gray-50"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Límite Cons. Final sin DNI (RG AFIP ARS)
                  </label>
                  <input
                    type="number"
                    min={1000}
                    disabled={!canConfigure}
                    value={anonLimitStr}
                    onChange={(e) => setAnonLimitStr(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-300 focus:ring-2 focus:ring-emerald-500 text-sm disabled:bg-gray-50"
                  />
                </div>
              </div>

              {canConfigure && (
                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-xl shadow-md transition-all flex items-center gap-2 disabled:opacity-50"
                  >
                    {saving ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    Guardar Datos Fiscales
                  </button>
                </div>
              )}
            </form>

            {/* Certificate & Connection Section */}
            {canConfigure && (
              <div className="bg-white p-5 sm:p-6 rounded-2xl shadow-sm border border-gray-100 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
                    <Key className="w-5 h-5 text-emerald-600" />
                    Certificado Digital y Autenticación AFIP
                  </h2>
                  {arcaConfig &&
                    ((arcaConfig.hasCertificate && arcaConfig.hasPrivateKey) ||
                      arcaConfig.hasApiToken) && (
                      <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-semibold">
                        Credenciales cargadas
                      </span>
                    )}
                </div>

                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Modo de Conexión
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => setConnectionMode("direct_cert")}
                        className={`p-4 rounded-xl border text-left transition-all ${
                          connectionMode === "direct_cert"
                            ? "border-emerald-600 bg-emerald-50/50 text-emerald-900 shadow-sm"
                            : "border-gray-200 text-gray-600 hover:bg-gray-50"
                        }`}
                      >
                        <p className="font-semibold text-sm">
                          Certificado Digital Directo (.crt/.key)
                        </p>
                        <p className="text-xs text-gray-500 mt-1">
                          WSAA + WSFEv1 directo con AFIP/ARCA sin intermediarios.
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConnectionMode("api_provider")}
                        className={`p-4 rounded-xl border text-left transition-all ${
                          connectionMode === "api_provider"
                            ? "border-emerald-600 bg-emerald-50/50 text-emerald-900 shadow-sm"
                            : "border-gray-200 text-gray-600 hover:bg-gray-50"
                        }`}
                      >
                        <p className="font-semibold text-sm">
                          Proveedor API Opcional
                        </p>
                        <p className="text-xs text-gray-500 mt-1">
                          Conexión mediante SDK externo o pasarela homologada.
                        </p>
                      </button>
                    </div>
                  </div>

                  {connectionMode === "direct_cert" ? (
                    <div className="space-y-4 pt-2">
                      <div className="p-4 bg-gray-50 rounded-xl border border-gray-200 space-y-3">
                        <h3 className="text-sm font-semibold text-gray-800">
                          Paso 1: Generar Pedido de Certificado (CSR)
                        </h3>
                        <p className="text-xs text-gray-600">
                          Generá el CSR para cargarlo en AFIP (Administración de Certificados Digitales) y obtener tu certificado .crt oficial.
                        </p>
                        <button
                          type="button"
                          onClick={handleGenerateCsr}
                          disabled={generatingCsr}
                          className="px-4 py-2 bg-gray-900 hover:bg-gray-800 text-white text-sm font-medium rounded-lg transition-all flex items-center gap-2"
                        >
                          {generatingCsr ? (
                            <RefreshCw className="w-4 h-4 animate-spin" />
                          ) : (
                            <FileText className="w-4 h-4" />
                          )}
                          Generar CSR y Clave Privada
                        </button>
                        {csrOutput && (
                          <div className="mt-2">
                            <label className="block text-xs font-medium text-gray-700 mb-1">
                              CSR PEM Generado:
                            </label>
                            <textarea
                              readOnly
                              rows={4}
                              value={csrOutput}
                              className="w-full p-3 font-mono text-xs bg-white rounded-lg border border-gray-300 select-all"
                            />
                          </div>
                        )}
                      </div>

                      <div className="p-4 bg-gray-50 rounded-xl border border-gray-200 space-y-3">
                        <h3 className="text-sm font-semibold text-gray-800">
                          Paso 2: Cargar Certificado .CRT y Clave .KEY
                        </h3>
                        <div>
                          <label className="block text-xs font-medium text-gray-700 mb-1">
                            Certificado PEM (.crt / .pem)
                          </label>
                          <textarea
                            rows={3}
                            value={certPem}
                            onChange={(e) => setCertPem(e.target.value)}
                            placeholder="-----BEGIN CERTIFICATE----- ..."
                            className="w-full p-3 font-mono text-xs bg-white rounded-xl border border-gray-300"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-700 mb-1">
                            Clave Privada PEM (.key / .pem)
                          </label>
                          <textarea
                            rows={3}
                            value={keyPem}
                            onChange={(e) => setKeyPem(e.target.value)}
                            placeholder="-----BEGIN PRIVATE KEY----- ..."
                            className="w-full p-3 font-mono text-xs bg-white rounded-xl border border-gray-300"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleUploadCredentials}
                          disabled={saving}
                          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium rounded-lg transition-all flex items-center gap-2"
                        >
                          <Lock className="w-4 h-4" />
                          Cifrar y Guardar Credenciales AFIP
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="p-4 bg-gray-50 rounded-xl border border-gray-200 space-y-4">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                          Proveedor API
                        </label>
                        <select
                          value={apiProviderId}
                          onChange={(e) =>
                            setApiProviderId(e.target.value as ArcaApiProviderId)
                          }
                          className="w-full px-4 py-2.5 rounded-xl border border-gray-300 text-sm bg-white"
                        >
                          <option value="afipsdk">AfipSDK / FacturaAPI</option>
                          <option value="tusfacturas">TusFacturas.app</option>
                          <option value="custom_rest">API Personalizada REST</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                          Token de Acceso / API Key
                        </label>
                        <input
                          type="password"
                          value={apiToken}
                          onChange={(e) => setApiToken(e.target.value)}
                          placeholder="eyJhbGciOi..."
                          className="w-full px-4 py-2.5 rounded-xl border border-gray-300 text-sm bg-white"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleUploadCredentials}
                        disabled={saving}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium rounded-lg transition-all flex items-center gap-2"
                      >
                        <Lock className="w-4 h-4" />
                        Guardar Token de Proveedor
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right column: Test connection & PC/Mobile Help */}
          <div className="space-y-6">
            <div className="bg-white p-5 sm:p-6 rounded-2xl shadow-sm border border-gray-100 space-y-5">
              <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
                <RefreshCw className="w-5 h-5 text-emerald-600" />
                Estado y Conectividad AFIP
              </h2>

              <div className="p-4 bg-gray-50 rounded-xl border border-gray-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-gray-700">
                    Servidores AFIP / ARCA
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                      testResult?.ok
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-gray-200 text-gray-700"
                    }`}
                  >
                    {testResult?.ok ? "Conectado" : "Sin verificar"}
                  </span>
                </div>
                {arcaConfig?.cuit && (
                  <p className="text-xs text-gray-600 font-mono">
                    CUIT: {formatCuitDisplay(arcaConfig.cuit)}
                  </p>
                )}
                {testResult && (
                  <div className="text-xs space-y-1 text-gray-600 pt-2 border-t border-gray-200">
                    <p>
                      Último comprobante autorizado:{" "}
                      <strong>{testResult.lastCbteAuthorized ?? "N/D"}</strong>
                    </p>
                    <p>
                      Puntos de venta:{" "}
                      <strong>
                        {testResult.pointsOfSale?.join(", ") || pointOfSale}
                      </strong>
                    </p>
                    <p className="text-emerald-700">{testResult.message}</p>
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={testing}
                  className="w-full py-2.5 bg-gray-900 hover:bg-gray-800 text-white text-sm font-medium rounded-xl transition-all flex items-center justify-center gap-2 shadow-sm"
                >
                  {testing ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  Probar Conexión (FEDummy)
                </button>
              </div>

              <div className="p-4 bg-emerald-50/70 rounded-xl border border-emerald-200 space-y-2.5">
                <h3 className="text-sm font-semibold text-emerald-900 flex items-center gap-1.5">
                  <HelpCircle className="w-4 h-4 text-emerald-700" />
                  PC, Celular y Contingencia
                </h3>
                <ul className="text-xs text-emerald-900/90 space-y-1.5 list-disc list-inside">
                  <li>
                    <strong>Doble botón en Caja POS:</strong> usá{" "}
                    <strong>Ticket (F12)</strong> o{" "}
                    <strong>Factura (AFIP) F9</strong> en PC y celular.
                  </li>
                  <li>
                    <strong>Atajos en PC:</strong> <code>Alt+B</code> (Fiscal),{" "}
                    <code>Alt+N</code> (No Fiscal), <code>Alt+T</code> (Combinado).
                  </li>
                  <li>
                    <strong>Modo Celular:</strong> opera automáticamente en modo{" "}
                    <strong>Fiscal + No Fiscal</strong> sin atajos.
                  </li>
                  <li>
                    <strong>QR y CAE:</strong> cada factura incluye código QR oficial AFIP/ARCA y CAE descargables en Ticket 80mm o PDF A4.
                  </li>
                  <li>
                    <strong>Sin internet / caída AFIP:</strong> la venta se guarda en Contingencia Offline y se autoriza automáticamente al reconectar.
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SubTab 2: Invoices */}
      {subTab === "invoices" && (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden space-y-4 p-4 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">
                Comprobantes Fiscales Autorizados
              </h2>
              <p className="text-xs text-gray-500">
                Total emitidos: {invoices.length} comprobante(s) con CAE oficial AFIP.
              </p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={invoiceSearch}
                onChange={(e) => setInvoiceSearch(e.target.value)}
                placeholder="Buscar N°, CAE, cliente o DNI/CUIT..."
                className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-gray-300 text-xs focus:outline-none focus:border-emerald-600"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm min-w-[680px]">
              <thead>
                <tr className="bg-gray-50 text-gray-600 font-semibold text-xs uppercase tracking-wider border-b border-gray-200">
                  <th className="p-3.5">Comprobante</th>
                  <th className="p-3.5">Fecha</th>
                  <th className="p-3.5">Receptor</th>
                  <th className="p-3.5">CAE / Vto</th>
                  <th className="p-3.5 text-right">Total</th>
                  <th className="p-3.5 text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-gray-500 text-xs">
                      No hay comprobantes fiscales para mostrar. Presioná{" "}
                      <strong>Factura (AFIP)</strong> en el POS para emitir el primero.
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((inv) => {
                    const isCredited = inv.status === "credited";
                    const canIssueNc =
                      canCreditNote &&
                      inv.status === "authorized" &&
                      !inv.isCreditNote;
                    return (
                      <tr
                        key={inv.id}
                        className="hover:bg-gray-50/80 transition-colors"
                      >
                        <td className="p-3.5 font-medium text-gray-900">
                          <span className="font-mono font-bold">
                            {inv.cbteFormatted}
                          </span>
                          <span className="block text-xs font-normal text-gray-500">
                            {inv.isCreditNote ? "Nota de Crédito" : "Factura"}{" "}
                            {inv.cbteLetra}
                            {isCredited && " · Anulada c/NC"}
                          </span>
                        </td>
                        <td className="p-3.5 text-gray-600 text-xs font-mono">
                          {inv.cbteFch.replace(
                            /(\d{4})(\d{2})(\d{2})/,
                            "$3/$2/$1"
                          )}
                        </td>
                        <td className="p-3.5 text-gray-800 text-xs">
                          <span className="font-medium">{inv.customerName}</span>
                          <span className="block text-gray-500 font-mono">
                            Doc: {inv.docNro}
                          </span>
                        </td>
                        <td className="p-3.5 text-xs font-mono text-gray-600">
                          <span>CAE: {inv.cae}</span>
                          <span className="block text-gray-500">
                            Vto: {inv.caeFchVto}
                          </span>
                        </td>
                        <td
                          className={`p-3.5 text-right font-mono font-bold ${
                            inv.isCreditNote ? "text-amber-700" : "text-gray-900"
                          }`}
                        >
                          {inv.isCreditNote
                            ? `-${formatARS(inv.total)}`
                            : formatARS(inv.total)}
                        </td>
                        <td className="p-3.5">
                          <div className="flex flex-wrap items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setWaPhoneInput("");
                                setPreviewInvoice(inv);
                              }}
                              title="Ver QR oficial e imprimir"
                              className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-medium inline-flex items-center gap-1"
                            >
                              <QrCode className="w-3.5 h-3.5" />
                              <span>QR</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDownloadInvoiceA4(inv)}
                              title="Descargar PDF A4"
                              className="p-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition-colors"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDownloadInvoiceThermal(inv)}
                              title="Descargar Ticket 80mm"
                              className="p-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition-colors"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                            {canIssueNc &&
                              (confirmCreditNoteId === inv.id ? (
                                <button
                                  type="button"
                                  disabled={issuingCreditNoteId === inv.id}
                                  onClick={() => void handleIssueCreditNote(inv)}
                                  className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                >
                                  {issuingCreditNoteId === inv.id ? (
                                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  )}
                                  <span>Confirmar NC</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmCreditNoteId(inv.id)}
                                  title="Emitir Nota de Crédito AFIP y devolver stock"
                                  className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-medium inline-flex items-center gap-1"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>NC</span>
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SubTab 3: Contingencia Offline */}
      {subTab === "contingency" && (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
                <WifiOff className="w-5 h-5 text-amber-600" />
                Cola de Contingencia Offline AFIP / ARCA
              </h2>
              <p className="text-xs sm:text-sm text-gray-500">
                Facturas cobradas sin conexión o durante caídas de AFIP. El stock ya fue descontado y se enviarán automáticamente al restablecerse la conexión.
              </p>
            </div>
            {arcaContingencyList.length > 0 && onFlushAllContingency && (
              <button
                type="button"
                disabled={flushingQueue || !isOnline}
                onClick={() => void handleFlushAll()}
                className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 shrink-0"
              >
                <RefreshCw
                  className={`w-4 h-4 ${flushingQueue ? "animate-spin" : ""}`}
                />
                <span>Reintentar todas en AFIP</span>
              </button>
            )}
          </div>

          {arcaContingencyList.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-gray-200 bg-gray-50 p-10 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
              <p className="text-sm font-semibold text-gray-800">
                No hay comprobantes pendientes en contingencia
              </p>
              <p className="text-xs text-gray-500">
                Todos los comprobantes fiscales fueron autorizados por AFIP / ARCA.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-gray-100 border border-gray-200 rounded-2xl overflow-hidden">
              {arcaContingencyList.map((item) => (
                <div
                  key={item.id}
                  className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-amber-50/40"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-semibold">
                        <Clock className="w-3 h-3" />
                        Pendiente de CAE
                      </span>
                      <span className="font-semibold text-gray-900">
                        {item.draft.customerName || "Consumidor Final"}
                      </span>
                      <span className="font-mono text-gray-500">
                        {new Date(item.queuedAt).toLocaleString("es-AR")}
                      </span>
                      <span className="font-mono text-gray-500">
                        · Intentos: {item.attempts}
                      </span>
                    </div>
                    <p className="text-xs text-gray-600 truncate">
                      {item.draft.items
                        .map((i) => `${i.qty}x ${i.nombre}`)
                        .join(" · ")}
                    </p>
                    {item.lastError && (
                      <p className="text-[11px] text-amber-800">
                        Último estado: {item.lastError}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className="font-mono font-bold text-base text-gray-900 mr-1">
                      {formatARS(item.draft.total)}
                    </span>
                    {onRetryContingency && (
                      <button
                        type="button"
                        disabled={retryingId === item.id || !isOnline}
                        onClick={() => void handleRetrySingleContingency(item.id)}
                        className="min-h-[36px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${
                            retryingId === item.id ? "animate-spin" : ""
                          }`}
                        />
                        <span>Autorizar ahora</span>
                      </button>
                    )}
                    {onDiscardContingency &&
                      canConfigure &&
                      (confirmDiscardId === item.id ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await onDiscardContingency(item.id);
                            setConfirmDiscardId(null);
                          }}
                          className="min-h-[36px] px-3 rounded-xl bg-red-600 text-white text-xs font-semibold"
                        >
                          Confirmar descarte
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDiscardId(item.id)}
                          className="min-h-[36px] px-3 rounded-xl border border-red-200 bg-white text-red-700 text-xs font-medium inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Descartar</span>
                        </button>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SubTab 4: Libro IVA Ventas */}
      {subTab === "libro_iva" && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">
                Libro IVA Ventas Digital
              </h2>
              <p className="text-sm text-gray-500">
                Reporte impositivo mensual en Excel compatible con estudio contable y AFIP.
              </p>
            </div>
            <button
              type="button"
              disabled={exportingIva || invoices.length === 0}
              onClick={() => void handleExportLibroIva()}
              className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-xl shadow-sm transition-all flex items-center justify-center gap-2 text-sm disabled:opacity-50"
            >
              {exportingIva ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-4 h-4" />
              )}
              <span>Exportar Libro IVA (Excel)</span>
            </button>
          </div>

          <div className="p-6 bg-gray-50 rounded-xl border border-gray-200 text-center space-y-2">
            <p className="text-sm font-medium text-gray-800">
              Total Comprobantes Autorizados: {invoices.length}
            </p>
            <p className="text-xs text-gray-500">
              Discrimina Neto Gravado, IVA 21%, IVA 10.5%, Exentos, Notas de Crédito y CAE oficial.
            </p>
          </div>
        </div>
      )}

      {/* SubTab 5: Cash Shifts */}
      {subTab === "cash_shifts" && (
        <div className="bg-white p-5 sm:p-6 rounded-2xl shadow-sm border border-gray-100 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">
                Caja Fiscal ARCA (Arqueos Independientes)
              </h2>
              <p className="text-xs sm:text-sm text-gray-500">
                Los turnos y movimientos de caja fiscal contabilizan únicamente facturas AFIP/ARCA, aislados de tickets no fiscales.
              </p>
            </div>
            {canCashShift && (
              <button
                type="button"
                onClick={() => setShowCashShiftModal(true)}
                className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 shrink-0"
              >
                <Banknote className="w-4 h-4" />
                <span>
                  {activeArcaCashShift
                    ? "Gestionar / Cerrar Caja Fiscal"
                    : "Abrir Turno Caja Fiscal"}
                </span>
              </button>
            )}
          </div>

          {activeArcaCashShift && fiscalCashLiveMetrics ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/60">
                <p className="text-xs text-emerald-800 font-medium">
                  Turno Abierto ({activeArcaCashShift.operatorName})
                </p>
                <p className="text-xl font-mono font-bold text-emerald-900 mt-1">
                  {formatARS(fiscalCashLiveMetrics.expectedCash)}
                </p>
                <p className="text-[11px] text-emerald-700 mt-0.5">
                  Efectivo esperado en caja fiscal
                </p>
              </div>
              <div className="p-4 rounded-xl border border-gray-200 bg-gray-50">
                <p className="text-xs text-gray-600 font-medium">
                  Facturado en el Turno
                </p>
                <p className="text-xl font-mono font-bold text-gray-900 mt-1">
                  {formatARS(fiscalCashLiveMetrics.summary.totalSales)}
                </p>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  {fiscalCashLiveMetrics.summary.salesCount} comprobante(s)
                </p>
              </div>
              <div className="p-4 rounded-xl border border-gray-200 bg-gray-50">
                <p className="text-xs text-gray-600 font-medium">
                  Inicio / Saldo Inicial
                </p>
                <p className="text-xl font-mono font-bold text-gray-900 mt-1">
                  {formatARS(activeArcaCashShift.openingCash)}
                </p>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  {new Date(activeArcaCashShift.openedAt).toLocaleString("es-AR")}
                </p>
              </div>
            </div>
          ) : (
            <div className="p-6 rounded-xl border border-dashed border-gray-200 bg-gray-50 text-center text-xs text-gray-600">
              No hay turno de Caja Fiscal abierto en este momento.
            </div>
          )}

          {arcaCashShiftsHistory.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-gray-800">
                Últimos Cierres de Caja Fiscal ({arcaCashShiftsHistory.length})
              </h3>
              <div className="border border-gray-200 rounded-xl divide-y divide-gray-100 overflow-hidden">
                {arcaCashShiftsHistory.slice(0, 10).map((shift) => (
                  <div
                    key={shift.id}
                    className="p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-gray-900">
                        {shift.shiftName} · {shift.operatorName}
                      </p>
                      <p className="text-gray-500 font-mono">
                        Cierre:{" "}
                        {shift.closedAt
                          ? new Date(shift.closedAt).toLocaleString("es-AR")
                          : "—"}
                      </p>
                    </div>
                    <div className="text-right font-mono">
                      <p className="font-bold text-gray-900">
                        Contado: {formatARS(shift.countedCash ?? 0)}
                      </p>
                      <p className="text-gray-500">
                        Facturado: {formatARS(shift.summary.totalSales)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Fiscal QR + CAE Receipt Preview Modal */}
      {previewInvoice && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#FAF8F5] w-full sm:max-w-lg max-h-[92vh] rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden flex flex-col">
            <div className="px-5 py-3.5 bg-white border-b border-[#E6DFD5] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[#171412]">
                  {previewInvoice.isCreditNote ? "Nota de Crédito" : "Factura"}{" "}
                  {previewInvoice.cbteLetra} {previewInvoice.cbteFormatted}
                </h3>
                <p className="text-[11px] font-mono text-emerald-700">
                  CAE {previewInvoice.cae} · Vto {previewInvoice.caeFchVto}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewInvoice(null)}
                className="p-1.5 rounded-lg text-[#6E655F] hover:bg-[#FAF8F5]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 bg-[#EFECE6] flex justify-center">
              <ThermalReceiptPreview
                arcaInvoice={previewInvoice}
                arcaConfig={arcaConfig}
                template={effectiveTemplate}
              />
            </div>
            <div className="px-5 py-4 bg-white border-t border-[#E6DFD5] flex flex-col gap-3">
              <div className="flex gap-2">
                <input
                  type="tel"
                  value={waPhoneInput}
                  onChange={(e) => setWaPhoneInput(e.target.value)}
                  placeholder="WhatsApp cliente (ej: 1122334455)"
                  className="flex-1 min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] text-xs font-mono"
                />
                {normalizedPhone.length >= 8 && (
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => void handleDownloadInvoiceA4(previewInvoice)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Enviar</span>
                  </a>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownloadInvoiceThermal(previewInvoice)}
                  className="flex-1 min-h-[42px] px-3 rounded-xl bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <Printer className="w-4 h-4" />
                  <span>Ticket {effectiveTemplate.paperWidthMm}mm</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadInvoiceA4(previewInvoice)}
                  className="min-h-[42px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4 text-[#7A1C2E]" />
                  <span>PDF A4</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadInvoicePng(previewInvoice)}
                  className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <QrCode className="w-4 h-4 text-[#7A1C2E]" />
                  <span>PNG</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Fiscal Cash Shift Modal */}
      <CashShiftModal
        isOpen={showCashShiftModal}
        onClose={() => setShowCashShiftModal(false)}
        tenantUid={uid}
        defaultOperatorName={actorName}
        sales={[]}
        arcaInvoices={invoices}
        isFiscal={true}
        ticketTemplate={effectiveTemplate}
        activeShift={activeArcaCashShift}
        shiftsHistory={arcaCashShiftsHistory}
        canDeleteHistory={canDeleteShiftHistory}
        onOpenShift={onOpenArcaCashShift}
        onRecordMovement={onRecordArcaCashMovement}
        onCloseShift={onCloseArcaCashShift}
        onDeleteShift={onDeleteArcaCashShift}
      />
    </div>
  );
}
