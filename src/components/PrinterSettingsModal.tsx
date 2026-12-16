/**
 * Printer Settings Modal (`src/components/PrinterSettingsModal.tsx`)
 * Configures QZ Tray printers for 80mm ESC/POS, A4 PDF documents, and Fiscal printing,
 * default format, test prints, and full customization of 80mm, A4, and Fiscal ticket/document formats.
 */

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle2,
  AlertCircle,
  Printer,
  RefreshCw,
  X,
  FileText,
  Receipt,
  Sliders,
  ShieldCheck,
  Eye,
  Scissors,
  Building,
  HelpCircle,
} from "lucide-react";
import {
  getInstalledPrinters,
  printRawThermal,
  printPdfBase64,
} from "../lib/qzPrintService";
import type { PosTicketTemplate } from "../types/wine";
import type { ArcaConfig } from "../types/arca";

export interface PrinterSettings {
  ticketPrinter: string;
  documentPrinter: string;
  fiscalPrinter: string;
  defaultFormat: "80mm" | "A4" | "fiscal";
  // Customization for 80mm
  ticketPaperWidth: 80 | 58;
  ticketStoreTitle: string;
  ticketSubtitle: string;
  ticketAddress: string;
  ticketPhone: string;
  ticketCuit: string;
  ticketNonFiscalLegend: string;
  ticketFooter1: string;
  ticketFooter2: string;
  ticketTransferAlias: string;
  ticketAutoCut: boolean;
  ticketShowNumber: boolean;
  ticketShowTimestamp: boolean;
  ticketShowCustomer: boolean;
  ticketShowPayment: boolean;
  // Customization for A4
  a4StoreTitle: string;
  a4Subtitle: string;
  a4Cuit: string;
  a4Address: string;
  a4Contact: string;
  a4BankInfo: string;
  a4LegalNotice: string;
  a4FooterNote: string;
  // Customization for Fiscal
  fiscalPointOfSale: string;
  fiscalCuit: string;
  fiscalRazonSocial: string;
  fiscalIvaCondition: string;
  fiscalAddress: string;
  fiscalInicioAct: string;
  fiscalLegend: string;
}

const STORAGE_KEY = "cavascan_printer_settings_v3";

export function getStoredPrinterSettings(
  initialTpl?: PosTicketTemplate,
  initialArca?: ArcaConfig | null
): PrinterSettings {
  const defaultObj: PrinterSettings = {
    ticketPrinter: "",
    documentPrinter: "",
    fiscalPrinter: "",
    defaultFormat: "80mm",
    ticketPaperWidth: initialTpl?.paperWidthMm ?? 80,
    ticketStoreTitle: initialTpl?.storeTitle || "CavaScan Vinoteca",
    ticketSubtitle: initialTpl?.storeSubtitle || "Vinos y Bebidas Seleccionadas",
    ticketAddress: initialTpl?.address || "Av. Principal 1234, CABA",
    ticketPhone: initialTpl?.phone || "+54 9 11 4444-5555",
    ticketCuit: initialTpl?.cuitOrSocial || "30-71234567-8",
    ticketNonFiscalLegend: initialTpl?.nonFiscalLegend || "DOCUMENTO NO VÁLIDO COMO FACTURA",
    ticketFooter1: initialTpl?.footerLine1 || "¡Gracias por su compra!",
    ticketFooter2: initialTpl?.footerLine2 || "Conserve su ticket como constancia.",
    ticketTransferAlias: initialTpl?.transferAlias || "cavascan.vinos.mp",
    ticketAutoCut: initialTpl?.autoCut ?? true,
    ticketShowNumber: initialTpl?.showTicketNumber ?? true,
    ticketShowTimestamp: initialTpl?.showTimestamp ?? true,
    ticketShowCustomer: initialTpl?.showCustomerName ?? true,
    ticketShowPayment: initialTpl?.showPaymentBreakdown ?? true,
    a4StoreTitle: initialTpl?.storeTitle || "CavaScan Vinoteca & Bebidas",
    a4Subtitle: initialTpl?.storeSubtitle || "Distribución Mayorista y Minorista",
    a4Cuit: initialTpl?.cuitOrSocial || initialArca?.cuit || "30-71234567-8",
    a4Address: initialTpl?.address || initialArca?.domicilioFiscal || "Av. Principal 1234, CABA",
    a4Contact: initialTpl?.phone || "contacto@cavascan.com.ar · Tel: (011) 4444-5555",
    a4BankInfo: "Banco Galicia · CBU: 0070123420000012345678 · Alias: cavascan.galicia",
    a4LegalNotice: "Presupuesto comercial no válido como factura. Validez de los precios: 15 días corridos.",
    a4FooterNote: "Los despachos y envíos se realizan tras acreditarse el pago.",
    fiscalPointOfSale: initialArca?.pointOfSale ? String(initialArca.pointOfSale).padStart(4, "0") : "0001",
    fiscalCuit: initialArca?.cuit || "30-71234567-8",
    fiscalRazonSocial: initialArca?.razonSocial || "CAVASCAN S.R.L.",
    fiscalIvaCondition: initialArca?.ivaCondition || "responsable_inscripto",
    fiscalAddress: initialArca?.domicilioFiscal || "Av. Principal 1234, CABA",
    fiscalInicioAct: initialArca?.inicioActividades || "2020-01-01",
    fiscalLegend: "COMPROBANTE AUTORIZADO - REGISTRO AFIP / ARCA",
  };

  if (typeof localStorage === "undefined") {
    return defaultObj;
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...defaultObj,
        ...parsed,
        defaultFormat: ["80mm", "A4", "fiscal"].includes(parsed.defaultFormat)
          ? parsed.defaultFormat
          : "80mm",
      };
    }
  } catch {
    // fallback
  }

  return defaultObj;
}

export function saveStoredPrinterSettings(settings: PrinterSettings): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // fallback
  }
}

export type PrinterSettingsTab = "printers" | "80mm" | "a4" | "fiscal";

export interface PrinterSettingsModalProps {
  open: boolean;
  onClose: () => void;
  ticketTemplate?: PosTicketTemplate;
  onSaveTicketTemplate?: (tpl: PosTicketTemplate) => Promise<void> | void;
  arcaConfig?: ArcaConfig | null;
  onSettingsChange?: (settings: PrinterSettings) => void;
}

export default function PrinterSettingsModal({
  open,
  onClose,
  ticketTemplate,
  onSaveTicketTemplate,
  arcaConfig,
  onSettingsChange,
}: PrinterSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<PrinterSettingsTab>("printers");
  const [settings, setSettings] = useState<PrinterSettings>(() =>
    getStoredPrinterSettings(ticketTemplate, arcaConfig)
  );
  const [printers, setPrinters] = useState<string[]>([]);
  const [loadingPrinters, setLoadingPrinters] = useState(false);
  const [qzError, setQzError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );
  const [testingTicket, setTestingTicket] = useState(false);
  const [testingDoc, setTestingDoc] = useState(false);
  const [testingFiscal, setTestingFiscal] = useState(false);

  const loadPrintersList = useCallback(async () => {
    setLoadingPrinters(true);
    setQzError(null);
    setStatusMsg(null);
    try {
      const list = await getInstalledPrinters();
      setPrinters(list);
      if (list.length > 0) {
        setSettings((prev) => ({
          ...prev,
          ticketPrinter: prev.ticketPrinter || list[0],
          documentPrinter: prev.documentPrinter || list[0],
          fiscalPrinter: prev.fiscalPrinter || list[0],
        }));
      }
    } catch (err) {
      setQzError(
        err instanceof Error
          ? err.message
          : "No se pudo conectar con QZ Tray. Asegurate de que la aplicación esté instalada y abierta en tu PC."
      );
    } finally {
      setLoadingPrinters(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadPrintersList();
    }
  }, [open, loadPrintersList]);

  const handleSave = async () => {
    saveStoredPrinterSettings(settings);
    onSettingsChange?.(settings);

    // Sync back to PosTicketTemplate if provided
    if (ticketTemplate && onSaveTicketTemplate) {
      const updatedTpl: PosTicketTemplate = {
        ...ticketTemplate,
        paperWidthMm: settings.ticketPaperWidth,
        storeTitle: settings.ticketStoreTitle,
        storeSubtitle: settings.ticketSubtitle,
        address: settings.ticketAddress,
        phone: settings.ticketPhone,
        cuitOrSocial: settings.ticketCuit,
        nonFiscalLegend: settings.ticketNonFiscalLegend,
        footerLine1: settings.ticketFooter1,
        footerLine2: settings.ticketFooter2,
        transferAlias: settings.ticketTransferAlias,
        autoCut: settings.ticketAutoCut,
        showTicketNumber: settings.ticketShowNumber,
        showTimestamp: settings.ticketShowTimestamp,
        showCustomerName: settings.ticketShowCustomer,
        showPaymentBreakdown: settings.ticketShowPayment,
      };
      await onSaveTicketTemplate(updatedTpl);
    }

    setStatusMsg({ type: "ok", text: "¡Configuración guardada exitosamente!" });
    setTimeout(() => {
      onClose();
    }, 600);
  };

  const handleTest80mm = async () => {
    setTestingTicket(true);
    setStatusMsg(null);
    try {
      const sampleCommands = [
        "\x1B\x40", // Init
        "\x1B\x61\x01", // Center
        "\x1B\x45\x01", // Bold on
        `${settings.ticketStoreTitle.toUpperCase()}\n`,
        "\x1B\x45\x00", // Bold off
        settings.ticketSubtitle ? `${settings.ticketSubtitle}\n` : "",
        `CUIT: ${settings.ticketCuit} · Tel: ${settings.ticketPhone}\n`,
        `${settings.ticketAddress}\n`,
        "--------------------------------\n",
        "\x1B\x61\x00", // Left
        `Impresora: ${settings.ticketPrinter || "Predeterminada"}\n`,
        `Fecha: ${new Date().toLocaleString("es-AR")}\n`,
        "--------------------------------\n",
        "Cant. Descripcion        Subtotal\n",
        " 1  Malbec Reserva       $18.500\n",
        " 1  Cabernet Franc       $22.000\n",
        "--------------------------------\n",
        "\x1B\x61\x02", // Right
        "\x1B\x45\x01",
        "TOTAL: $40.500\n",
        "\x1B\x45\x00",
        "\x1B\x61\x01", // Center
        "--------------------------------\n",
        `${settings.ticketNonFiscalLegend}\n`,
        `${settings.ticketFooter1}\n`,
        `${settings.ticketFooter2}\n`,
        settings.ticketTransferAlias ? `Alias: ${settings.ticketTransferAlias}\n` : "",
        "\n\n\n",
        settings.ticketAutoCut ? "\x1D\x56\x41\x10" : "", // Cut paper
      ];
      await printRawThermal(settings.ticketPrinter, sampleCommands);
      setStatusMsg({ type: "ok", text: "¡Impresión de prueba 80mm enviada con éxito!" });
    } catch (err) {
      setStatusMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Error al imprimir ticket de prueba.",
      });
    } finally {
      setTestingTicket(false);
    }
  };

  const handleTestA4 = async () => {
    setTestingDoc(true);
    setStatusMsg(null);
    try {
      // Minimal base64 A4 test PDF
      const sampleBase64Pdf =
        "JVBERi0xLjAKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGF2ZXMgMiAwIFI+PgplbmRvYmoKMiAwIG9iago8PC9UeXBlL1BhZ2VzL1BhZ2VzL0NvdW50IDEvS2lkc1szIDAgUl0+PgplbmRvYmoKMyAwIG9iago8PC9UeXBlL1BhZ2UvUGFyZW50IDIgMCBSL1Jlc291cmNlczw+L0NvbnRlbnRzIDQgMCBSPj5lbmRvYmoKNCAwIG9iago8PC9MZW5ndGggMjA+PgpzdHJlYW1KQlRDIENhdmFTY2FuIFBycnViYSBBMwplbmRzdHJlYW0KZW5kb2JqCnhyZWYKMCA1CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxMCAwMDAwMCBuIAowMDAwMDAwMDc5IDAwMDAwIG4gCjAwMDAwMDAxNzMgMDAwMDAgbiAKMDAwMDAwMDI3NCAwMDAwMCBuIAp0cmFpbGVyPDwvUm9vdCAxIDAgUi9TaXplIDV+PgpzdstartGameZXRfD";
      await printPdfBase64(settings.documentPrinter, sampleBase64Pdf);
      setStatusMsg({ type: "ok", text: "¡Impresión de prueba A4 enviada con éxito!" });
    } catch (err) {
      setStatusMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Error al imprimir documento A4 de prueba.",
      });
    } finally {
      setTestingDoc(false);
    }
  };

  const handleTestFiscal = async () => {
    setTestingFiscal(true);
    setStatusMsg(null);
    try {
      const sampleCommands = [
        "\x1B\x40", // Init
        "\x1B\x61\x01", // Center
        "\x1B\x45\x01", // Bold on
        `${settings.fiscalRazonSocial.toUpperCase()}\n`,
        "\x1B\x45\x00", // Bold off
        `CUIT: ${settings.fiscalCuit}\n`,
        `IVA: ${settings.fiscalIvaCondition.toUpperCase()}\n`,
        `${settings.fiscalAddress}\n`,
        "--------------------------------\n",
        "\x1B\x61\x00", // Left
        `P.V.: ${settings.fiscalPointOfSale} - FACTURA B N° 0001-00000042\n`,
        `Fecha: ${new Date().toLocaleDateString("es-AR")}  Hora: ${new Date().toLocaleTimeString("es-AR")}\n`,
        "A Consumidor Final\n",
        "--------------------------------\n",
        "1  Vino Tinto Gran Reserva      $25.000\n",
        "   (Gravado 21%: $4.338,84)\n",
        "--------------------------------\n",
        "\x1B\x61\x02", // Right
        "\x1B\x45\x01",
        "TOTAL: $25.000\n",
        "\x1B\x45\x00",
        "\x1B\x61\x01", // Center
        "--------------------------------\n",
        "CAE: 74123456789012  Vto: 2027-12-31\n",
        `${settings.fiscalLegend}\n`,
        "\n\n\n",
        "\x1D\x56\x41\x10", // Cut
      ];
      await printRawThermal(settings.fiscalPrinter, sampleCommands);
      setStatusMsg({ type: "ok", text: "¡Comprobante fiscal de prueba enviado con éxito!" });
    } catch (err) {
      setStatusMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Error al imprimir comprobante fiscal.",
      });
    } finally {
      setTestingFiscal(false);
    }
  };

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Configuración de Impresión e Impresoras"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-sm overflow-y-auto"
    >
      <div className="relative w-full max-w-4xl bg-white rounded-2xl shadow-2xl border border-[#E6DFD5] flex flex-col max-h-[92vh] my-auto overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E6DFD5] bg-[#FAF8F5]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <Printer className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[#171412]">
                Configuración de Impresión (QZ Tray)
              </h2>
              <p className="text-xs text-[#6E655F]">
                Asignación de impresoras físicas y edición completa de formatos 80mm, A4 y Fiscal.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#6E655F] hover:bg-[#E6DFD5]/60 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center gap-1 px-4 pt-2 border-b border-[#E6DFD5] bg-[#FAF8F5] overflow-x-auto text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("printers")}
            className={`min-h-[38px] px-3.5 rounded-t-lg font-semibold flex items-center gap-2 border-b-2 transition-all whitespace-nowrap ${
              activeTab === "printers"
                ? "border-[#7A1C2E] text-[#7A1C2E] bg-white shadow-xs"
                : "border-transparent text-[#6E655F] hover:text-[#171412] hover:bg-black/5"
            }`}
          >
            <Printer className="w-4 h-4" />
            <span>Impresoras Físicas (QZ)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("80mm")}
            className={`min-h-[38px] px-3.5 rounded-t-lg font-semibold flex items-center gap-2 border-b-2 transition-all whitespace-nowrap ${
              activeTab === "80mm"
                ? "border-[#7A1C2E] text-[#7A1C2E] bg-white shadow-xs"
                : "border-transparent text-[#6E655F] hover:text-[#171412] hover:bg-black/5"
            }`}
          >
            <Receipt className="w-4 h-4" />
            <span>Editar Formato 80 mm</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("a4")}
            className={`min-h-[38px] px-3.5 rounded-t-lg font-semibold flex items-center gap-2 border-b-2 transition-all whitespace-nowrap ${
              activeTab === "a4"
                ? "border-[#7A1C2E] text-[#7A1C2E] bg-white shadow-xs"
                : "border-transparent text-[#6E655F] hover:text-[#171412] hover:bg-black/5"
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>Editar Formato A4</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("fiscal")}
            className={`min-h-[38px] px-3.5 rounded-t-lg font-semibold flex items-center gap-2 border-b-2 transition-all whitespace-nowrap ${
              activeTab === "fiscal"
                ? "border-[#1E6B43] text-[#1E6B43] bg-white shadow-xs"
                : "border-transparent text-[#6E655F] hover:text-[#171412] hover:bg-black/5"
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Editar Impresión Fiscal</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#FAF8F5]/40 space-y-4">
          {qzError && activeTab === "printers" && (
            <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-900 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold">
                <AlertCircle className="w-4 h-4 text-rose-700 shrink-0" />
                <span>QZ Tray no detectado o desconectado</span>
              </div>
              <p className="leading-relaxed">{qzError}</p>
              <div className="pt-1">
                <a
                  href="https://qz.com/download/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#7A1C2E] underline"
                >
                  Descargar e instalar QZ Tray Client oficial
                </a>
              </div>
            </div>
          )}

          {statusMsg && (
            <div
              className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
                statusMsg.type === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : "border-rose-200 bg-rose-50 text-rose-900"
              }`}
            >
              <span>{statusMsg.text}</span>
              <button type="button" onClick={() => setStatusMsg(null)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* TAB 1: PRINTERS (QZ TRAY CONNECTIONS) */}
          {activeTab === "printers" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between bg-white border border-[#E6DFD5] rounded-xl p-3 text-xs">
                <span className="text-[#6E655F]">
                  Impresoras detectadas por QZ Tray en tu PC:{" "}
                  <strong className="text-[#171412] font-mono">{printers.length}</strong>
                </span>
                <button
                  type="button"
                  disabled={loadingPrinters}
                  onClick={() => void loadPrintersList()}
                  className="px-2.5 py-1 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingPrinters ? "animate-spin" : ""}`} />
                  <span>Actualizar lista</span>
                </button>
              </div>

              {/* 80mm Printer Assignment */}
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs font-semibold text-[#171412]">
                    <Receipt className="w-4 h-4 text-[#7A1C2E]" />
                    <span>Impresora de Tickets (80 mm / ESC-POS)</span>
                  </label>
                  <button
                    type="button"
                    disabled={testingTicket || !settings.ticketPrinter}
                    onClick={() => void handleTest80mm()}
                    className="px-2.5 py-1 rounded-lg bg-[#FAF8F5] border border-[#E6DFD5] hover:bg-[#F2EEE8] text-[11px] font-semibold text-[#7A1C2E] disabled:opacity-50"
                  >
                    {testingTicket ? "Imprimiendo..." : "Imprimir prueba 80mm"}
                  </button>
                </div>
                <select
                  value={settings.ticketPrinter}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, ticketPrinter: e.target.value }))
                  }
                  className="w-full min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-[#171412]"
                >
                  <option value="">-- Seleccionar impresora térmica --</option>
                  {printers.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[#6E655F]">
                  Se utiliza para imprimir tickets de venta y comandas instantáneamente vía comandos ESC/POS sin diálogo.
                </p>
              </div>

              {/* A4 Printer Assignment */}
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs font-semibold text-[#171412]">
                    <FileText className="w-4 h-4 text-[#7A1C2E]" />
                    <span>Impresora de Documentos (A4 / Láser / Chorro de tinta)</span>
                  </label>
                  <button
                    type="button"
                    disabled={testingDoc || !settings.documentPrinter}
                    onClick={() => void handleTestA4()}
                    className="px-2.5 py-1 rounded-lg bg-[#FAF8F5] border border-[#E6DFD5] hover:bg-[#F2EEE8] text-[11px] font-semibold text-[#7A1C2E] disabled:opacity-50"
                  >
                    {testingDoc ? "Imprimiendo..." : "Imprimir prueba A4"}
                  </button>
                </div>
                <select
                  value={settings.documentPrinter}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, documentPrinter: e.target.value }))
                  }
                  className="w-full min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-[#171412]"
                >
                  <option value="">-- Seleccionar impresora A4 --</option>
                  {printers.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[#6E655F]">
                  Se utiliza para imprimir presupuestos, remitos y facturas en hoja completa A4 sin interrupciones.
                </p>
              </div>

              {/* Fiscal Printer Assignment */}
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs font-semibold text-[#171412]">
                    <ShieldCheck className="w-4 h-4 text-[#1E6B43]" />
                    <span>Impresora Fiscal / Controlador Fiscal Homologado</span>
                  </label>
                  <button
                    type="button"
                    disabled={testingFiscal || !settings.fiscalPrinter}
                    onClick={() => void handleTestFiscal()}
                    className="px-2.5 py-1 rounded-lg bg-[#FAF8F5] border border-[#E6DFD5] hover:bg-[#F2EEE8] text-[11px] font-semibold text-[#1E6B43] disabled:opacity-50"
                  >
                    {testingFiscal ? "Imprimiendo..." : "Imprimir prueba fiscal"}
                  </button>
                </div>
                <select
                  value={settings.fiscalPrinter}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, fiscalPrinter: e.target.value }))
                  }
                  className="w-full min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-[#171412]"
                >
                  <option value="">-- Seleccionar impresora fiscal --</option>
                  {printers.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[#6E655F]">
                  Se utiliza para emitir comprobantes fiscales con datos de AFIP/ARCA (Pto. Venta, CAE y vencimiento).
                </p>
              </div>

              {/* Default Format Selector */}
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 space-y-2.5">
                <label className="flex items-center gap-2 text-xs font-semibold text-[#171412]">
                  <Sliders className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Formato predeterminado al facturar / cobrar en el POS</span>
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setSettings((prev) => ({ ...prev, defaultFormat: "80mm" }))
                    }
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition-all ${
                      settings.defaultFormat === "80mm"
                        ? "border-[#7A1C2E] bg-[#7A1C2E]/10 text-[#7A1C2E] ring-2 ring-[#7A1C2E]/20"
                        : "border-[#E6DFD5] bg-[#FAF8F5] text-[#6E655F] hover:bg-[#F2EEE8]"
                    }`}
                  >
                    <Receipt className="w-4 h-4" />
                    <span>Ticket 80mm</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSettings((prev) => ({ ...prev, defaultFormat: "A4" }))
                    }
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition-all ${
                      settings.defaultFormat === "A4"
                        ? "border-[#7A1C2E] bg-[#7A1C2E]/10 text-[#7A1C2E] ring-2 ring-[#7A1C2E]/20"
                        : "border-[#E6DFD5] bg-[#FAF8F5] text-[#6E655F] hover:bg-[#F2EEE8]"
                    }`}
                  >
                    <FileText className="w-4 h-4" />
                    <span>Documento A4</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSettings((prev) => ({ ...prev, defaultFormat: "fiscal" }))
                    }
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition-all ${
                      settings.defaultFormat === "fiscal"
                        ? "border-[#1E6B43] bg-[#1E6B43]/10 text-[#1E6B43] ring-2 ring-[#1E6B43]/20"
                        : "border-[#E6DFD5] bg-[#FAF8F5] text-[#6E655F] hover:bg-[#F2EEE8]"
                    }`}
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>Fiscal (ARCA)</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: EDIT 80MM FORMAT */}
          {activeTab === "80mm" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Form Settings */}
              <div className="lg:col-span-7 space-y-3.5">
                <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 space-y-3">
                  <h3 className="text-xs font-bold text-[#171412] flex items-center gap-2">
                    <Receipt className="w-4 h-4 text-[#7A1C2E]" />
                    <span>Encabezado del Comercio</span>
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        Nombre de Fantasía
                      </label>
                      <input
                        type="text"
                        value={settings.ticketStoreTitle}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, ticketStoreTitle: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        Subtítulo / Rubro
                      </label>
                      <input
                        type="text"
                        value={settings.ticketSubtitle}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, ticketSubtitle: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        CUIT / Identificación
                      </label>
                      <input
                        type="text"
                        value={settings.ticketCuit}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, ticketCuit: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        Teléfono / WhatsApp
                      </label>
                      <input
                        type="text"
                        value={settings.ticketPhone}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, ticketPhone: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                      Dirección comercial
                    </label>
                    <input
                      type="text"
                      value={settings.ticketAddress}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, ticketAddress: e.target.value }))
                      }
                      className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                    />
                  </div>
                </div>

                <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 space-y-3">
                  <h3 className="text-xs font-bold text-[#171412] flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-[#7A1C2E]" />
                    <span>Leyendas y Pie de Página</span>
                  </h3>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                      Leyenda No Fiscal
                    </label>
                    <input
                      type="text"
                      value={settings.ticketNonFiscalLegend}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, ticketNonFiscalLegend: e.target.value }))
                      }
                      className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        Pie de ticket (Línea 1)
                      </label>
                      <input
                        type="text"
                        value={settings.ticketFooter1}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, ticketFooter1: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        Pie de ticket (Línea 2)
                      </label>
                      <input
                        type="text"
                        value={settings.ticketFooter2}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, ticketFooter2: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                      Alias de Cobro / Transferencia
                    </label>
                    <input
                      type="text"
                      value={settings.ticketTransferAlias}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, ticketTransferAlias: e.target.value }))
                      }
                      className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs font-mono"
                    />
                  </div>
                </div>

                {/* Options & Cut */}
                <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 space-y-2">
                  <h3 className="text-xs font-bold text-[#171412] mb-2">
                    Opciones de Impresión
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <label className="flex items-center gap-2 p-2 rounded-lg border border-[#E6DFD5] cursor-pointer hover:bg-[#FAF8F5]">
                      <input
                        type="checkbox"
                        checked={settings.ticketAutoCut}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, ticketAutoCut: e.target.checked }))
                        }
                        className="rounded text-[#7A1C2E]"
                      />
                      <Scissors className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      <span>Corte automático de papel</span>
                    </label>
                    <label className="flex items-center gap-2 p-2 rounded-lg border border-[#E6DFD5] cursor-pointer hover:bg-[#FAF8F5]">
                      <input
                        type="checkbox"
                        checked={settings.ticketShowNumber}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, ticketShowNumber: e.target.checked }))
                        }
                        className="rounded text-[#7A1C2E]"
                      />
                      <span>Mostrar N° de Ticket</span>
                    </label>
                    <label className="flex items-center gap-2 p-2 rounded-lg border border-[#E6DFD5] cursor-pointer hover:bg-[#FAF8F5]">
                      <input
                        type="checkbox"
                        checked={settings.ticketShowTimestamp}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, ticketShowTimestamp: e.target.checked }))
                        }
                        className="rounded text-[#7A1C2E]"
                      />
                      <span>Mostrar Fecha y Hora</span>
                    </label>
                    <label className="flex items-center gap-2 p-2 rounded-lg border border-[#E6DFD5] cursor-pointer hover:bg-[#FAF8F5]">
                      <input
                        type="checkbox"
                        checked={settings.ticketShowPayment}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, ticketShowPayment: e.target.checked }))
                        }
                        className="rounded text-[#7A1C2E]"
                      />
                      <span>Desglose de Medios de Pago</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Live Preview 80mm */}
              <div className="lg:col-span-5 flex flex-col items-center">
                <span className="text-[11px] font-semibold text-[#6E655F] uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5" />
                  <span>Vista Previa Ticket 80mm</span>
                </span>
                <div className="w-full max-w-[320px] bg-white p-5 rounded-xl border border-[#D5CFC7] shadow-lg font-mono text-[11px] leading-relaxed text-[#171412] select-none">
                  <div className="text-center font-bold text-sm tracking-wide">
                    {settings.ticketStoreTitle || "NOMBRE COMERCIO"}
                  </div>
                  {settings.ticketSubtitle && (
                    <div className="text-center text-[10px] text-zinc-600">
                      {settings.ticketSubtitle}
                    </div>
                  )}
                  <div className="text-center text-[10px] text-zinc-600 mt-1">
                    CUIT: {settings.ticketCuit} · Tel: {settings.ticketPhone}
                  </div>
                  <div className="text-center text-[10px] text-zinc-600">
                    {settings.ticketAddress}
                  </div>
                  <div className="border-b border-dashed border-zinc-400 my-2" />
                  <div className="flex justify-between text-[10px]">
                    <span>Ticket #0001-00004523</span>
                    <span>14/12/2026 21:40</span>
                  </div>
                  <div className="border-b border-dashed border-zinc-400 my-2" />
                  <div className="space-y-1">
                    <div className="flex justify-between">
                      <span>1x Malbec Reserva 750ml</span>
                      <span>$18.500</span>
                    </div>
                    <div className="flex justify-between">
                      <span>1x Gin Artesanal 700ml</span>
                      <span>$22.000</span>
                    </div>
                  </div>
                  <div className="border-b border-dashed border-zinc-400 my-2" />
                  <div className="flex justify-between font-bold text-xs">
                    <span>TOTAL:</span>
                    <span>$40.500</span>
                  </div>
                  {settings.ticketShowPayment && (
                    <div className="text-[10px] text-zinc-600 mt-1 flex justify-between">
                      <span>Forma de Pago:</span>
                      <span>Transferencia</span>
                    </div>
                  )}
                  <div className="border-b border-dashed border-zinc-400 my-2" />
                  <div className="text-center font-bold text-[10px]">
                    {settings.ticketNonFiscalLegend}
                  </div>
                  <div className="text-center text-[10px] text-zinc-600 mt-1">
                    {settings.ticketFooter1}
                  </div>
                  <div className="text-center text-[10px] text-zinc-600">
                    {settings.ticketFooter2}
                  </div>
                  {settings.ticketTransferAlias && (
                    <div className="text-center text-[10px] font-bold mt-1">
                      Alias: {settings.ticketTransferAlias}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: EDIT A4 FORMAT */}
          {activeTab === "a4" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Form Settings */}
              <div className="lg:col-span-7 space-y-3.5">
                <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 space-y-3">
                  <h3 className="text-xs font-bold text-[#171412] flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[#7A1C2E]" />
                    <span>Encabezado Institucional A4</span>
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        Título / Razón Social
                      </label>
                      <input
                        type="text"
                        value={settings.a4StoreTitle}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, a4StoreTitle: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        Subtítulo / Actividad
                      </label>
                      <input
                        type="text"
                        value={settings.a4Subtitle}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, a4Subtitle: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        CUIT e Ingresos Brutos
                      </label>
                      <input
                        type="text"
                        value={settings.a4Cuit}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, a4Cuit: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        Contacto (Email / Teléfono)
                      </label>
                      <input
                        type="text"
                        value={settings.a4Contact}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, a4Contact: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                      Domicilio Legal y Depósito
                    </label>
                    <input
                      type="text"
                      value={settings.a4Address}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, a4Address: e.target.value }))
                      }
                      className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                    />
                  </div>
                </div>

                <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 space-y-3">
                  <h3 className="text-xs font-bold text-[#171412] flex items-center gap-2">
                    <Building className="w-4 h-4 text-[#7A1C2E]" />
                    <span>Datos Bancarios y Condiciones Comerciales</span>
                  </h3>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                      Datos de CBU / Cuenta Bancaria para Pagos
                    </label>
                    <textarea
                      rows={2}
                      value={settings.a4BankInfo}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, a4BankInfo: e.target.value }))
                      }
                      className="w-full p-2.5 rounded-lg border border-[#E6DFD5] text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                      Leyenda de Validez Legal / Presupuesto
                    </label>
                    <input
                      type="text"
                      value={settings.a4LegalNotice}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, a4LegalNotice: e.target.value }))
                      }
                      className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                      Observaciones y Pie de Hoja A4
                    </label>
                    <input
                      type="text"
                      value={settings.a4FooterNote}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, a4FooterNote: e.target.value }))
                      }
                      className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Live Preview A4 */}
              <div className="lg:col-span-5 flex flex-col items-center">
                <span className="text-[11px] font-semibold text-[#6E655F] uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5" />
                  <span>Vista Previa Hoja A4</span>
                </span>
                <div className="w-full max-w-[340px] bg-white p-5 rounded-xl border border-[#D5CFC7] shadow-lg text-[10px] leading-relaxed text-[#171412] select-none">
                  {/* Top accent */}
                  <div className="h-1 w-full bg-[#7A1C2E] rounded-full mb-3" />
                  <div className="flex justify-between items-start border-b border-[#E6DFD5] pb-2.5">
                    <div>
                      <div className="font-serif font-bold text-sm text-[#171412]">
                        {settings.a4StoreTitle || "EMPRESA S.A."}
                      </div>
                      <div className="text-[9px] text-zinc-600">
                        {settings.a4Subtitle}
                      </div>
                      <div className="text-[9px] text-zinc-500 mt-0.5">
                        {settings.a4Address}
                      </div>
                    </div>
                    <div className="text-right text-[9px] font-mono">
                      <div className="font-bold text-[#7A1C2E]">PRESUPUESTO #0089</div>
                      <div>Fecha: 14/12/2026</div>
                      <div>CUIT: {settings.a4Cuit}</div>
                    </div>
                  </div>

                  {/* Customer line */}
                  <div className="bg-[#FAF8F5] p-2 rounded-lg border border-[#E6DFD5] my-2 text-[9px]">
                    <span className="font-semibold text-zinc-700">Cliente: </span>
                    <span>Restaurante & Bar Gourmet · CUIT: 30-79887766-5</span>
                  </div>

                  {/* Table */}
                  <table className="w-full text-[9px] mb-2">
                    <thead>
                      <tr className="border-b border-[#E6DFD5] text-zinc-500 font-semibold">
                        <th className="text-left pb-1">Ítem</th>
                        <th className="text-center pb-1">Cant.</th>
                        <th className="text-right pb-1">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6DFD5]/60 font-mono">
                      <tr>
                        <td className="py-1">Caja Vino Reserva x6</td>
                        <td className="text-center">2</td>
                        <td className="text-right">$120.000</td>
                      </tr>
                      <tr>
                        <td className="py-1">Whisky Single Malt 750ml</td>
                        <td className="text-center">1</td>
                        <td className="text-right">$65.000</td>
                      </tr>
                    </tbody>
                  </table>

                  <div className="border-t border-[#E6DFD5] pt-1.5 flex justify-between font-bold text-[11px] text-[#7A1C2E]">
                    <span>TOTAL PRESUPUESTADO:</span>
                    <span className="font-mono">$185.000</span>
                  </div>

                  {/* Bank info */}
                  <div className="bg-zinc-50 p-2 rounded-lg border border-zinc-200 mt-2 text-[8px] font-mono text-zinc-700">
                    <div className="font-bold text-zinc-800">Datos para Transferencia:</div>
                    <div>{settings.a4BankInfo}</div>
                  </div>

                  <div className="mt-2 text-center text-[8px] text-zinc-500 border-t border-zinc-200 pt-1">
                    {settings.a4LegalNotice}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: EDIT FISCAL PRINTING */}
          {activeTab === "fiscal" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Form Settings */}
              <div className="lg:col-span-7 space-y-3.5">
                <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 space-y-3">
                  <h3 className="text-xs font-bold text-[#171412] flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#1E6B43]" />
                    <span>Datos Fiscales del Emisor (AFIP / ARCA)</span>
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        Razón Social Fiscal
                      </label>
                      <input
                        type="text"
                        value={settings.fiscalRazonSocial}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, fiscalRazonSocial: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        CUIT Emisor
                      </label>
                      <input
                        type="text"
                        value={settings.fiscalCuit}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, fiscalCuit: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        Punto de Venta Fiscal
                      </label>
                      <input
                        type="text"
                        value={settings.fiscalPointOfSale}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, fiscalPointOfSale: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs font-mono"
                        placeholder="0001"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                        Condición frente al IVA
                      </label>
                      <select
                        value={settings.fiscalIvaCondition}
                        onChange={(e) =>
                          setSettings((prev) => ({ ...prev, fiscalIvaCondition: e.target.value }))
                        }
                        className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs bg-[#FAF8F5]"
                      >
                        <option value="responsable_inscripto">IVA Responsable Inscripto</option>
                        <option value="monotributo">Responsable Monotributo</option>
                        <option value="exento">IVA Sujeto Exento</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                      Domicilio Fiscal Declarado
                    </label>
                    <input
                      type="text"
                      value={settings.fiscalAddress}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, fiscalAddress: e.target.value }))
                      }
                      className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                    />
                  </div>
                </div>

                <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 space-y-3">
                  <h3 className="text-xs font-bold text-[#171412] flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-[#1E6B43]" />
                    <span>Leyenda Fiscal Obligatoria</span>
                  </h3>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#6E655F] mb-1">
                      Leyenda de Pie Fiscal
                    </label>
                    <input
                      type="text"
                      value={settings.fiscalLegend}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, fiscalLegend: e.target.value }))
                      }
                      className="w-full min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                    />
                  </div>
                  <div className="pt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={testingFiscal || !settings.fiscalPrinter}
                      onClick={() => void handleTestFiscal()}
                      className="px-3.5 py-2 rounded-xl bg-[#1E6B43] hover:bg-[#155433] text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      <span>{testingFiscal ? "Emitiendo..." : "Comprobante Fiscal de Prueba"}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Live Preview Fiscal */}
              <div className="lg:col-span-5 flex flex-col items-center">
                <span className="text-[11px] font-semibold text-[#6E655F] uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5" />
                  <span>Vista Previa Comprobante Fiscal</span>
                </span>
                <div className="w-full max-w-[320px] bg-white p-5 rounded-xl border border-emerald-300 shadow-lg font-mono text-[11px] leading-relaxed text-[#171412] select-none">
                  <div className="text-center font-bold text-xs tracking-wide">
                    {settings.fiscalRazonSocial || "RAZON SOCIAL"}
                  </div>
                  <div className="text-center text-[10px] text-zinc-600">
                    CUIT: {settings.fiscalCuit}
                  </div>
                  <div className="text-center text-[10px] text-zinc-600">
                    {settings.fiscalAddress}
                  </div>
                  <div className="text-center text-[10px] text-emerald-800 font-semibold mt-0.5">
                    {settings.fiscalIvaCondition.toUpperCase()}
                  </div>
                  <div className="border-b border-dashed border-zinc-400 my-2" />
                  <div className="flex justify-between text-[10px] font-bold">
                    <span>FACTURA B</span>
                    <span>N° {settings.fiscalPointOfSale}-00000142</span>
                  </div>
                  <div className="text-[9px] text-zinc-500">
                    Fecha: 14/12/2026 · Hora: 21:40
                  </div>
                  <div className="text-[9px] text-zinc-700 mt-1">
                    A Consumidor Final (DNI: Sin Identificar)
                  </div>
                  <div className="border-b border-dashed border-zinc-400 my-2" />
                  <div className="space-y-1">
                    <div className="flex justify-between">
                      <span>1x Cabernet Franc 750ml</span>
                      <span>$25.000</span>
                    </div>
                    <div className="text-[9px] text-zinc-500">
                      Gravado 21%: $4.338,84
                    </div>
                  </div>
                  <div className="border-b border-dashed border-zinc-400 my-2" />
                  <div className="flex justify-between font-bold text-xs text-emerald-900">
                    <span>TOTAL:</span>
                    <span>$25.000</span>
                  </div>
                  <div className="border-b border-dashed border-zinc-400 my-2" />
                  <div className="text-center text-[10px] font-bold text-zinc-800">
                    CAE: 74123456789012
                  </div>
                  <div className="text-center text-[9px] text-zinc-600">
                    Vencimiento CAE: 24/12/2026
                  </div>
                  <div className="text-center text-[8px] text-zinc-500 mt-1">
                    {settings.fiscalLegend}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#E6DFD5] bg-[#FAF8F5] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs text-[#6E655F]">
            <HelpCircle className="w-4 h-4 text-[#7A1C2E]" />
            <span className="hidden sm:inline">Los cambios se aplican automáticamente a las impresiones del sistema.</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] transition-colors"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              className="px-4 py-2 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shadow-xs"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Guardar configuración</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
