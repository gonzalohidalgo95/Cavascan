import { useEffect, useState } from "react";
import {
  Camera,
  Check,
  Printer,
  RefreshCw,
  RotateCcw,
  ScanBarcode,
  Sliders,
  Unplug,
  Usb,
  X,
} from "lucide-react";
import type { PosSale, PosTicketTemplate, WineItem } from "../types/wine";
import {
  findWineByBarcode,
  isNativeBarcodeDetectorSupported,
  isWebSerialSupported,
  normalizeBarcode,
  playPosBeep,
  type SerialPortLike,
} from "../lib/barcodeUtils";
import {
  createSamplePosSale,
  DEFAULT_POS_TICKET_TEMPLATE,
  printEscPosReceiptToSerial,
} from "../lib/posPrinter";
import ThermalReceiptPreview from "./ThermalReceiptPreview";

export type PosHardwareTab = "scanner" | "printer" | "ticket";

interface PosHardwareModalProps {
  initialTab?: PosHardwareTab;
  wines: WineItem[];
  template: PosTicketTemplate;
  savingTemplate?: boolean;
  serialPrinterConnected: boolean;
  serialPrinterLabel: string;
  serialPrinterPort: SerialPortLike | null;
  serialPrinterBaudRate: number;
  autoPrintOnConfirm: boolean;
  systemPrinterName: string;
  onChangePrinterBaudRate: (baud: number) => void;
  onChangeAutoPrintOnConfirm: (val: boolean) => void;
  onChangeSystemPrinterName: (name: string) => void;
  onConnectSerialPrinter: () => Promise<void>;
  onDisconnectSerialPrinter: () => Promise<void>;
  serialScannerConnected: boolean;
  onConnectSerialScanner: () => Promise<void>;
  onDisconnectSerialScanner: () => Promise<void>;
  onTestSystemPrint: (sale: PosSale, overrideTemplate: PosTicketTemplate) => void;
  onSaveTemplate: (next: PosTicketTemplate) => Promise<void>;
  onOpenCameraTest?: () => void;
  onClose: () => void;
}

export default function PosHardwareModal({
  initialTab = "ticket",
  wines,
  template,
  savingTemplate = false,
  serialPrinterConnected,
  serialPrinterLabel,
  serialPrinterPort,
  serialPrinterBaudRate,
  autoPrintOnConfirm,
  systemPrinterName,
  onChangePrinterBaudRate,
  onChangeAutoPrintOnConfirm,
  onChangeSystemPrinterName,
  onConnectSerialPrinter,
  onDisconnectSerialPrinter,
  serialScannerConnected,
  onConnectSerialScanner,
  onDisconnectSerialScanner,
  onTestSystemPrint,
  onSaveTemplate,
  onOpenCameraTest,
  onClose,
}: PosHardwareModalProps) {
  const [activeTab, setActiveTab] = useState<PosHardwareTab>(initialTab);
  const [draft, setDraft] = useState<PosTicketTemplate>({ ...template });
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const [testingEscPos, setTestingEscPos] = useState(false);

  // Live USB/Bluetooth scanner tester inside modal
  const [testScanInput, setTestScanInput] = useState("");
  const [lastScannedResult, setLastScannedResult] = useState<{
    code: string;
    matchedName: string | null;
  } | null>(null);

  useEffect(() => {
    setDraft({ ...template });
  }, [template]);

  const sampleSale = createSamplePosSale(draft.nextTicketNumber || 1);
  const webSerialAvailable = isWebSerialSupported();
  const cameraDetectorAvailable = isNativeBarcodeDetectorSupported();

  const handleRunScannerTest = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeBarcode(testScanInput);
    if (!clean) return;
    const match = findWineByBarcode(wines, clean);
    playPosBeep(match ? "ok" : "err");
    setLastScannedResult({
      code: clean,
      matchedName: match
        ? `${match.wine.nombre}${match.variant ? ` (${match.variant.label})` : ""}${match.isBox ? ` [Caja x${match.unidadesPorCaja || 6}]` : ""}`
        : null,
    });
    setTestScanInput("");
  };

  const handleSave = async () => {
    setSaveMessage(null);
    setHardwareError(null);
    try {
      await onSaveTemplate(draft);
      setSaveMessage("Diseño de ticket guardado y aplicado.");
    } catch (err) {
      setHardwareError(
        err instanceof Error
          ? err.message
          : "No se pudo guardar el diseño en la nube (se conservó localmente)."
      );
    }
  };

  const handleTestEscPos = async () => {
    if (!serialPrinterPort) return;
    setTestingEscPos(true);
    setHardwareError(null);
    try {
      await printEscPosReceiptToSerial(serialPrinterPort, sampleSale, draft);
      setSaveMessage("Ticket de prueba enviado a la impresora 80mm USB/Serie.");
    } catch (err) {
      setHardwareError(
        err instanceof Error
          ? err.message
          : "No se pudo enviar el ticket de prueba a la impresora."
      );
    } finally {
      setTestingEscPos(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Configuración de escáner, impresora 80mm y ticket no fiscal"
    >
      <div className="bg-[#FAF8F5] w-full sm:max-w-5xl max-h-[94vh] rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden flex flex-col">
        {/* Top Modal Header */}
        <div className="px-5 py-4 bg-white border-b border-[#E6DFD5] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[#171412]">
              Hardware POS y Ticket No Fiscal
            </h2>
            <p className="text-xs text-[#6E655F]">
              Conexión directa para lector de código de barras, impresora térmica 80mm / 58mm y diseño editable sin APIs externas.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar configuración POS"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#6E655F] hover:bg-[#FAF8F5]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-3 bg-white border-b border-[#E6DFD5] flex items-center gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab("ticket")}
            className={`min-h-[42px] px-3.5 border-b-2 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
              activeTab === "ticket"
                ? "border-[#7A1C2E] text-[#7A1C2E]"
                : "border-transparent text-[#6E655F] hover:text-[#171412]"
            }`}
          >
            <Sliders className="w-4 h-4" />
            <span>Diseño Ticket No Fiscal</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("printer")}
            className={`min-h-[42px] px-3.5 border-b-2 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
              activeTab === "printer"
                ? "border-[#7A1C2E] text-[#7A1C2E]"
                : "border-transparent text-[#6E655F] hover:text-[#171412]"
            }`}
          >
            <Printer className="w-4 h-4" />
            <span>Impresora 80mm</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("scanner")}
            className={`min-h-[42px] px-3.5 border-b-2 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
              activeTab === "scanner"
                ? "border-[#7A1C2E] text-[#7A1C2E]"
                : "border-transparent text-[#6E655F] hover:text-[#171412]"
            }`}
          >
            <ScanBarcode className="w-4 h-4" />
            <span>Escáner de Códigos</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {hardwareError && (
            <div className="mb-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-medium text-[#B91C1C]">
              {hardwareError}
            </div>
          )}
          {saveMessage && (
            <div className="mb-4 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-xs font-medium text-[#065F46]">
              {saveMessage}
            </div>
          )}

          {activeTab === "ticket" && (
            <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_0.95fr] gap-6 items-start">
              {/* Editable Controls */}
              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#F2EEE8]">
                  <div>
                    <h3 className="text-sm font-semibold text-[#171412]">
                      Personalizar comprobante interno
                    </h3>
                    <p className="text-xs text-[#6E655F]">
                      Los cambios se reflejan en vivo en la vista previa de la derecha.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...DEFAULT_POS_TICKET_TEMPLATE,
                        nextTicketNumber: draft.nextTicketNumber,
                      })
                    }
                    className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] text-xs font-medium text-[#6E655F] hover:text-[#171412] inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restaurar</span>
                  </button>
                </div>

                {/* Paper width & font size */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Ancho de rollo térmico
                    </span>
                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#F2EEE8] rounded-xl">
                      <button
                        type="button"
                        onClick={() => setDraft((p) => ({ ...p, paperWidthMm: 80 }))}
                        className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors ${
                          draft.paperWidthMm === 80
                            ? "bg-white text-[#171412] shadow-sm"
                            : "text-[#6E655F]"
                        }`}
                      >
                        80 mm (48 col)
                      </button>
                      <button
                        type="button"
                        onClick={() => setDraft((p) => ({ ...p, paperWidthMm: 58 }))}
                        className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors ${
                          draft.paperWidthMm === 58
                            ? "bg-white text-[#171412] shadow-sm"
                            : "text-[#6E655F]"
                        }`}
                      >
                        58 mm (32 col)
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Tamaño de tipografía
                    </span>
                    <div className="grid grid-cols-3 gap-1 p-1 bg-[#F2EEE8] rounded-xl">
                      {(["compact", "normal", "large"] as const).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => setDraft((p) => ({ ...p, fontSize: sz }))}
                          className={`min-h-[36px] rounded-lg text-xs font-medium transition-colors ${
                            draft.fontSize === sz
                              ? "bg-white text-[#171412] shadow-sm font-semibold"
                              : "text-[#6E655F]"
                          }`}
                        >
                          {sz === "compact"
                            ? "Chica"
                            : sz === "normal"
                              ? "Normal"
                              : "Grande"}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Store header fields */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Título del comercio
                    </span>
                    <input
                      type="text"
                      maxLength={120}
                      value={draft.storeTitle}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, storeTitle: e.target.value }))
                      }
                      placeholder="Hermelinda – Almacén de vinos"
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Subtítulo / Rubro
                    </span>
                    <input
                      type="text"
                      maxLength={120}
                      value={draft.storeSubtitle}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, storeSubtitle: e.target.value }))
                      }
                      placeholder="Vinoteca & Bebidas"
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Teléfono / WhatsApp
                    </span>
                    <input
                      type="text"
                      maxLength={60}
                      value={draft.phone}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, phone: e.target.value }))
                      }
                      placeholder="Ej. 223 524-6855"
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Dirección del local
                    </span>
                    <input
                      type="text"
                      maxLength={160}
                      value={draft.address}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, address: e.target.value }))
                      }
                      placeholder="Ej. Güemes 2450, Mar del Plata"
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Instagram / CUIT (opcional)
                    </span>
                    <input
                      type="text"
                      maxLength={80}
                      value={draft.cuitOrSocial}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, cuitOrSocial: e.target.value }))
                      }
                      placeholder="Ej. @hermelinda.vinos"
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                  </label>

                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Leyenda no fiscal (editable)
                    </span>
                    <input
                      type="text"
                      maxLength={120}
                      value={draft.nonFiscalLegend}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, nonFiscalLegend: e.target.value }))
                      }
                      placeholder="DOCUMENTO NO VÁLIDO COMO FACTURA"
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Alias / CBU para mostrar en Caja
                    </span>
                    <input
                      type="text"
                      maxLength={80}
                      value={draft.transferAlias}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, transferAlias: e.target.value }))
                      }
                      placeholder="Ej. hermelinda.vinos.mp"
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Próximo N° de ticket interno
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={99999999}
                      value={draft.nextTicketNumber}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          nextTicketNumber: Math.max(
                            1,
                            Math.round(Number(e.target.value) || 1)
                          ),
                        }))
                      }
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                  </label>

                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Pie de ticket — Mensaje principal
                    </span>
                    <input
                      type="text"
                      maxLength={160}
                      value={draft.footerLine1}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, footerLine1: e.target.value }))
                      }
                      placeholder="¡Gracias por elegirnos!"
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                  </label>

                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Pie de ticket — Nota / Cambios
                    </span>
                    <input
                      type="text"
                      maxLength={160}
                      value={draft.footerLine2}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, footerLine2: e.target.value }))
                      }
                      placeholder="Cambios dentro de las 48 hs con este ticket."
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                  </label>
                </div>

                {/* Visibility Toggles */}
                <div className="pt-2 border-t border-[#F2EEE8]">
                  <p className="text-xs font-semibold text-[#171412] mb-2.5">
                    Bloques visibles del comprobante
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {(
                      [
                        ["showLogoMonogram", "Sello / inicial"],
                        ["showTicketNumber", "N° de ticket"],
                        ["showTimestamp", "Fecha y hora"],
                        ["showCustomerName", "Nombre cliente"],
                        ["showSku", "Código / SKU"],
                        ["showUnitBreakdown", "Cant. x precio unit."],
                        ["showPaymentBreakdown", "Medios de pago"],
                        ["autoCut", "Corte automático"],
                      ] as Array<[keyof PosTicketTemplate, string]>
                    ).map(([key, label]) => (
                      <label
                        key={key}
                        className="flex items-center gap-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] px-2.5 py-2 text-xs text-[#171412] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(draft[key])}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              [key]: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-[#7A1C2E]"
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              {/* Live 80mm Receipt Preview */}
              <div className="flex flex-col gap-3">
                <div className="bg-[#EFECE6] border border-[#E6DFD5] rounded-2xl p-5 flex flex-col items-center gap-3">
                  <div className="w-full flex items-center justify-between text-xs text-[#6E655F]">
                    <span className="font-semibold text-[#171412]">
                      Vista previa en rollo {draft.paperWidthMm} mm
                    </span>
                    <span className="font-mono tabular-nums">
                      {draft.paperWidthMm === 58 ? "32 cols" : "48 cols"}
                    </span>
                  </div>
                  <ThermalReceiptPreview sale={sampleSale} template={draft} />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onTestSystemPrint(sampleSale, draft)}
                    className="flex-1 min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-semibold text-[#171412] inline-flex items-center justify-center gap-2 whitespace-nowrap"
                  >
                    <Printer className="w-4 h-4 text-[#7A1C2E]" />
                    <span>Imprimir prueba ({draft.paperWidthMm}mm)</span>
                  </button>
                  {serialPrinterConnected && serialPrinterPort && (
                    <button
                      type="button"
                      disabled={testingEscPos}
                      onClick={() => void handleTestEscPos()}
                      className="min-h-[44px] px-4 rounded-xl border border-[#1E6B43]/40 bg-[#ECFDF5] hover:bg-[#D1FAE5] text-xs font-semibold text-[#065F46] inline-flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-60"
                    >
                      <Usb className="w-4 h-4" />
                      <span>{testingEscPos ? "Enviando..." : "Prueba ESC/POS"}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === "printer" && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* System / OS Printer 80mm */}
              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                    <Printer className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#171412]">
                      1. Impresora instalada en el sistema (80mm / 58mm)
                    </h3>
                    <p className="text-xs text-[#1E6B43] font-medium">
                      Disponible siempre · Sin configuración extra
                    </p>
                  </div>
                </div>
                <p className="text-xs text-[#6E655F] leading-relaxed">
                  Funciona con cualquier impresora térmica USB, Ethernet, Wi-Fi o Bluetooth instalada en Windows, Mac o Android. La app formatea el ticket exactamente al ancho elegido ({draft.paperWidthMm}mm) con margen cero.
                </p>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Nombre de tu impresora configurada (referencia en Caja)
                  </span>
                  <input
                    type="text"
                    maxLength={80}
                    value={systemPrinterName}
                    onChange={(e) => onChangeSystemPrinterName(e.target.value)}
                    placeholder="Ej. Ticketera 80mm Caja / Xprinter XP-80"
                    className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>

                <label className="flex items-start gap-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoPrintOnConfirm}
                    onChange={(e) => onChangeAutoPrintOnConfirm(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#7A1C2E]"
                  />
                  <span className="text-xs text-[#171412] leading-snug">
                    <strong>Impresión automática al cobrar:</strong> al finalizar la venta (o presionar F12) imprime el ticket al instante con tu impresora configurada.
                  </span>
                </label>

                <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3 text-xs text-[#6E655F] flex flex-col gap-1">
                  <span className="font-semibold text-[#171412]">
                    Para imprimir directo en 1 clic con driver de Windows/Mac:
                  </span>
                  <span>• Dejá elegida tu ticketera {draft.paperWidthMm}mm con «Márgenes: Ninguno» y sin encabezados.</span>
                  <span>• Tip PC: abrí Chrome con <code className="font-mono text-[#171412]">--kiosk-printing</code> para saltear el diálogo del sistema.</span>
                </div>
                <button
                  type="button"
                  onClick={() => onTestSystemPrint(sampleSale, draft)}
                  className="mt-auto min-h-[44px] px-4 rounded-xl bg-[#171412] text-white text-xs font-semibold hover:bg-[#2F2A27] inline-flex items-center justify-center gap-2"
                >
                  <Printer className="w-4 h-4" />
                  <span>Probar impresión {draft.paperWidthMm}mm ahora</span>
                </button>
              </div>

              {/* Direct Web Serial ESC/POS Printer */}
              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3">
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      serialPrinterConnected
                        ? "bg-[#ECFDF5] text-[#1E6B43]"
                        : "bg-[#FAF8F5] text-[#6E655F]"
                    }`}
                  >
                    <Usb className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#171412]">
                      2. Conexión directa ESC/POS (USB / Puerto Serie)
                    </h3>
                    <p
                      className={`text-xs font-medium ${
                        serialPrinterConnected ? "text-[#1E6B43]" : "text-[#6E655F]"
                      }`}
                    >
                      {serialPrinterConnected
                        ? `Conectada: ${serialPrinterLabel} (reconexión automática)`
                        : "Impresión instantánea automática sin diálogo al vincularla"}
                    </p>
                  </div>
                </div>

                <p className="text-xs text-[#6E655F] leading-relaxed">
                  Compatible con ticketeras térmicas de 80mm / 58mm con emulación ESC/POS conectadas por puerto COM virtual o adaptador USB-Serie (Epson, Hasar, Xprinter, Gadnic, Nictom, 3nStar) desde Chrome o Edge.
                </p>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Velocidad (Baud Rate)
                  </span>
                  <select
                    value={serialPrinterBaudRate}
                    disabled={serialPrinterConnected}
                    onChange={(e) => onChangePrinterBaudRate(Number(e.target.value))}
                    className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono text-[#171412] disabled:opacity-60"
                  >
                    <option value={9600}>9600 bps (estándar)</option>
                    <option value={19200}>19200 bps</option>
                    <option value={38400}>38400 bps</option>
                    <option value={115200}>115200 bps (USB rápido)</option>
                  </select>
                </label>

                {!webSerialAvailable && (
                  <p className="text-xs text-[#92400E] bg-[#FFFBEB] border border-[#F59E0B]/40 rounded-xl p-3">
                    Este navegador no expone Web Serial. Usá la opción 1 (Impresora del sistema) o abrí CavaScan en Chrome/Edge de escritorio.
                  </p>
                )}

                <div className="mt-auto flex flex-wrap gap-2">
                  {serialPrinterConnected ? (
                    <>
                      <button
                        type="button"
                        disabled={testingEscPos}
                        onClick={() => void handleTestEscPos()}
                        className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#1E6B43] text-white text-xs font-semibold hover:bg-[#175736] inline-flex items-center justify-center gap-2 disabled:opacity-60"
                      >
                        <Printer className="w-4 h-4" />
                        <span>{testingEscPos ? "Enviando..." : "Imprimir prueba"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDisconnectSerialPrinter()}
                        className="min-h-[44px] px-3.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1.5"
                      >
                        <Unplug className="w-4 h-4" />
                        <span>Desconectar</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={!webSerialAvailable}
                      onClick={() => {
                        setHardwareError(null);
                        void onConnectSerialPrinter().catch((err) => {
                          setHardwareError(
                            err instanceof Error
                              ? err.message
                              : "No se pudo conectar la impresora USB/Serie."
                          );
                        });
                      }}
                      className="w-full min-h-[44px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center justify-center gap-2 disabled:opacity-45"
                    >
                      <Usb className="w-4 h-4" />
                      <span>Conectar impresora 80mm USB / Serie</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === "scanner" && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* HID Keyboard Wedge + Live Tester */}
              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-[#ECFDF5] text-[#1E6B43] flex items-center justify-center shrink-0">
                    <ScanBarcode className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#171412]">
                      Escáner USB / Bluetooth (Modo Teclado)
                    </h3>
                    <p className="text-xs text-[#1E6B43] font-medium">
                      Escucha automática activa dentro de Caja / POS
                    </p>
                  </div>
                </div>

                <p className="text-xs text-[#6E655F] leading-relaxed">
                  Los lectores de mano USB o Bluetooth funcionan sin drivers: al leer un código envían los dígitos rápidos + <span className="font-mono font-semibold text-[#171412]">Enter</span>. En la pantalla Caja / POS podés disparar en cualquier momento aunque no hayas hecho clic en el buscador.
                </p>

                <form onSubmit={handleRunScannerTest} className="flex flex-col gap-2">
                  <label className="text-xs font-semibold text-[#171412]">
                    Probá tu lector de barras acá:
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={testScanInput}
                      onChange={(e) => setTestScanInput(e.target.value)}
                      placeholder="Hacé clic acá y dispará a una botella..."
                      className="flex-1 min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                    <button
                      type="submit"
                      className="min-h-[42px] px-3.5 rounded-xl bg-[#171412] text-white text-xs font-semibold hover:bg-[#2F2A27] whitespace-nowrap"
                    >
                      Probar
                    </button>
                  </div>
                </form>

                {lastScannedResult && (
                  <div
                    className={`rounded-xl border p-3 text-xs ${
                      lastScannedResult.matchedName
                        ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                        : "border-[#F59E0B]/40 bg-[#FFFBEB] text-[#92400E]"
                    }`}
                  >
                    <p className="font-mono font-semibold">
                      Lectura recibida: {lastScannedResult.code}
                    </p>
                    <p className="mt-0.5">
                      {lastScannedResult.matchedName
                        ? `Coincide con: ${lastScannedResult.matchedName}`
                        : "Todavía no está asignado a ningún producto del inventario (podés cargarlo en la ficha del vino)."}
                    </p>
                  </div>
                )}
              </div>

              {/* Serial Scanner + Camera Reader */}
              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <h3 className="text-sm font-semibold text-[#171412]">
                    Lector en modo Puerto Serie (RS232 / USB-COM)
                  </h3>
                  <p className="text-xs text-[#6E655F] leading-relaxed">
                    Si tu lector está configurado en modo puerto serie (COM) en lugar de teclado, podés vincularlo directo acá para capturar cada lectura en segundo plano.
                  </p>
                  {serialScannerConnected ? (
                    <button
                      type="button"
                      onClick={() => void onDisconnectSerialScanner()}
                      className="min-h-[42px] px-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#B91C1C] inline-flex items-center justify-center gap-2"
                    >
                      <Unplug className="w-4 h-4" />
                      <span>Desconectar escáner serie</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!webSerialAvailable}
                      onClick={() => {
                        setHardwareError(null);
                        void onConnectSerialScanner().catch((err) => {
                          setHardwareError(
                            err instanceof Error
                              ? err.message
                              : "No se pudo conectar el escáner por puerto serie."
                          );
                        });
                      }}
                      className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center justify-center gap-2 disabled:opacity-45"
                    >
                      <Usb className="w-4 h-4 text-[#7A1C2E]" />
                      <span>Conectar escáner USB / Serie</span>
                    </button>
                  )}
                </div>

                <div className="pt-3 border-t border-[#F2EEE8] flex flex-col gap-2">
                  <h3 className="text-sm font-semibold text-[#171412]">
                    Escáner con cámara del celular / notebook
                  </h3>
                  <p className="text-xs text-[#6E655F] leading-relaxed">
                    {cameraDetectorAvailable
                      ? "Tu dispositivo soporta lectura nativa de códigos de barras (EAN-13, Code128, QR) directo desde la cámara sin usar ninguna API externa."
                      : "Podés abrir el lector por cámara en navegadores compatibles (Chrome Android / Desktop) o usar el buscador táctil."}
                  </p>
                  {onOpenCameraTest && (
                    <button
                      type="button"
                      onClick={onOpenCameraTest}
                      className="min-h-[42px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center justify-center gap-2"
                    >
                      <Camera className="w-4 h-4" />
                      <span>Abrir cámara lectora de códigos</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-white border-t border-[#E6DFD5] flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] text-xs font-medium text-[#6E655F] hover:text-[#171412]"
          >
            Cerrar
          </button>
          <button
            type="button"
            disabled={savingTemplate}
            onClick={() => void handleSave()}
            className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-2 disabled:opacity-60"
          >
            {savingTemplate ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            <span>Guardar diseño y ajustes</span>
          </button>
        </div>
      </div>
    </div>
  );
}
