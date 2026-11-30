import { useEffect, useState } from "react";
import {
  Activity,
  Camera,
  Check,
  Copy,
  Globe,
  HelpCircle,
  Network,
  Printer,
  RefreshCw,
  RotateCcw,
  ScanBarcode,
  ShieldCheck,
  Sliders,
  Terminal,
  Unplug,
  Usb,
  Wifi,
  X,
} from "lucide-react";
import type { PosSale, PosTicketTemplate, WineItem } from "../types/wine";
import {
  detectBrowserHardwareCapabilities,
  findWineByBarcode,
  isNativeBarcodeDetectorSupported,
  isWebSerialSupported,
  normalizeBarcode,
  playPosBeep,
  type SerialPortLike,
} from "../lib/barcodeUtils";
import {
  buildAfipFiscalTicketPayload,
  createSamplePosSale,
  DEFAULT_POS_TICKET_TEMPLATE,
  loadLocalPosPrinterPrefs,
  printEscPosReceiptToSerial,
  printReceiptToNetworkEndpoint,
  saveLocalPosPrinterPrefs,
  sendAfipFiscalTicket,
  sendAfipFiscalZClosure,
  testAfipFiscalBridge,
  testNetworkPrinterEndpoint,
  type PosFiscalBrand,
  type PosFiscalMode,
  type PosPrinterConnectionType,
  type PosPrinterPrefs,
} from "../lib/posPrinter";
import ThermalReceiptPreview from "./ThermalReceiptPreview";

export type PosHardwareTab =
  | "ticket"
  | "usb"
  | "network"
  | "fiscal"
  | "scanner"
  | "printer";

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
  printerPrefs?: PosPrinterPrefs;
  onUpdatePrinterPrefs?: (partial: Partial<PosPrinterPrefs>) => void;
  onChangePrinterBaudRate: (baud: number) => void;
  onChangeAutoPrintOnConfirm: (val: boolean) => void;
  onChangeSystemPrinterName: (name: string) => void;
  onConnectSerialPrinter: () => Promise<void>;
  onDisconnectSerialPrinter: () => Promise<void>;
  serialScannerConnected: boolean;
  onConnectSerialScanner: () => Promise<void>;
  onDisconnectSerialScanner: () => Promise<void>;
  onTestSystemPrint: (sale: PosSale, overrideTemplate: PosTicketTemplate) => void;
  onTestNetworkPrint?: (sale: PosSale, overrideTemplate: PosTicketTemplate) => Promise<void>;
  onTestAfipFiscalPrint?: (sale: PosSale, overrideTemplate: PosTicketTemplate) => Promise<void>;
  onTestAfipFiscalZClosure?: () => Promise<void>;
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
  printerPrefs: incomingPrinterPrefs,
  onUpdatePrinterPrefs,
  onChangePrinterBaudRate,
  onChangeAutoPrintOnConfirm,
  onChangeSystemPrinterName,
  onConnectSerialPrinter,
  onDisconnectSerialPrinter,
  serialScannerConnected,
  onConnectSerialScanner,
  onDisconnectSerialScanner,
  onTestSystemPrint,
  onTestNetworkPrint,
  onTestAfipFiscalPrint,
  onTestAfipFiscalZClosure,
  onSaveTemplate,
  onOpenCameraTest,
  onClose,
}: PosHardwareModalProps) {
  const [activeTab, setActiveTab] = useState<PosHardwareTab>(
    initialTab === "printer" ? "usb" : initialTab
  );
  const [draft, setDraft] = useState<PosTicketTemplate>({ ...template });
  const [prefs, setPrefs] = useState<PosPrinterPrefs>(() => {
    return incomingPrinterPrefs || loadLocalPosPrinterPrefs();
  });
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const [testingEscPos, setTestingEscPos] = useState(false);
  const [testingNetwork, setTestingNetwork] = useState(false);
  const [testingNetworkPrint, setTestingNetworkPrint] = useState(false);
  const [testingFiscalStatus, setTestingFiscalStatus] = useState(false);
  const [testingFiscalTicket, setTestingFiscalTicket] = useState(false);
  const [testingFiscalZ, setTestingFiscalZ] = useState(false);
  const [copiedKioskCmd, setCopiedKioskCmd] = useState<"win" | "mac" | null>(null);

  const [networkPingResult, setNetworkPingResult] = useState<{
    ok: boolean;
    latencyMs: number;
    error?: string;
  } | null>(null);

  const [fiscalPingResult, setFiscalPingResult] = useState<{
    ok: boolean;
    latencyMs: number;
    status?: string;
    error?: string;
  } | null>(null);

  const [fiscalZResult, setFiscalZResult] = useState<{
    ok: boolean;
    zNumber?: string;
    message?: string;
  } | null>(null);

  // Live USB/Bluetooth scanner tester inside modal
  const [testScanInput, setTestScanInput] = useState("");
  const [lastScannedResult, setLastScannedResult] = useState<{
    code: string;
    matchedName: string | null;
  } | null>(null);

  const browserInfo = detectBrowserHardwareCapabilities();
  const sampleSale = createSamplePosSale(draft.nextTicketNumber || 1);
  const webSerialAvailable = isWebSerialSupported();
  const cameraDetectorAvailable = isNativeBarcodeDetectorSupported();

  useEffect(() => {
    setDraft({ ...template });
  }, [template]);

  useEffect(() => {
    if (incomingPrinterPrefs) {
      setPrefs(incomingPrinterPrefs);
    }
  }, [incomingPrinterPrefs]);

  const updateLocalPrefs = (partial: Partial<PosPrinterPrefs>) => {
    const next = { ...prefs, ...partial };
    setPrefs(next);
    saveLocalPosPrinterPrefs(next);
    onUpdatePrinterPrefs?.(partial);
    if (partial.baudRate !== undefined) onChangePrinterBaudRate(partial.baudRate);
    if (partial.autoPrintOnConfirm !== undefined)
      onChangeAutoPrintOnConfirm(partial.autoPrintOnConfirm);
    if (partial.systemPrinterName !== undefined)
      onChangeSystemPrinterName(partial.systemPrinterName);
  };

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

  const handleRunNetworkPing = async () => {
    setTestingNetwork(true);
    setNetworkPingResult(null);
    setHardwareError(null);
    try {
      const res = await testNetworkPrinterEndpoint(
        prefs.networkEndpoint,
        prefs.networkTimeoutMs
      );
      setNetworkPingResult(res);
      if (!res.ok) {
        setHardwareError(res.error || "No se pudo conectar al endpoint de red.");
      }
    } catch (err) {
      setHardwareError(
        err instanceof Error
          ? err.message
          : "Error al verificar conexión con la impresora de red."
      );
    } finally {
      setTestingNetwork(false);
    }
  };

  const handleRunNetworkPrint = async () => {
    setTestingNetworkPrint(true);
    setHardwareError(null);
    setSaveMessage(null);
    try {
      if (onTestNetworkPrint) {
        await onTestNetworkPrint(sampleSale, draft);
      } else {
        await printReceiptToNetworkEndpoint(
          prefs.networkEndpoint,
          sampleSale,
          draft,
          prefs.networkTimeoutMs
        );
      }
      setSaveMessage("Ticket de prueba enviado correctamente por Red / IP.");
    } catch (err) {
      setHardwareError(
        err instanceof Error ? err.message : "Error al enviar ticket a la red."
      );
    } finally {
      setTestingNetworkPrint(false);
    }
  };

  const handleTestFiscalStatus = async () => {
    setTestingFiscalStatus(true);
    setFiscalPingResult(null);
    setHardwareError(null);
    try {
      const res = await testAfipFiscalBridge(prefs.fiscalBridgeUrl);
      setFiscalPingResult(res);
      if (!res.ok) {
        setHardwareError(res.error || "No se pudo contactar al puente fiscal local.");
      }
    } catch (err) {
      setHardwareError(
        err instanceof Error ? err.message : "Error al probar puente fiscal."
      );
    } finally {
      setTestingFiscalStatus(false);
    }
  };

  const handleTestFiscalTicket = async () => {
    setTestingFiscalTicket(true);
    setHardwareError(null);
    setSaveMessage(null);
    try {
      if (onTestAfipFiscalPrint) {
        await onTestAfipFiscalPrint(sampleSale, draft);
      } else {
        const payload = buildAfipFiscalTicketPayload(sampleSale, draft, prefs);
        const res = await sendAfipFiscalTicket(prefs.fiscalBridgeUrl, payload);
        setSaveMessage(
          `Ticket Fiscal ${res.fiscalNumber ? `#${res.fiscalNumber}` : ""} emitido con éxito.`
        );
      }
    } catch (err) {
      setHardwareError(
        err instanceof Error ? err.message : "Error al emitir ticket fiscal."
      );
    } finally {
      setTestingFiscalTicket(false);
    }
  };

  const handleTestFiscalZ = async () => {
    if (
      !window.confirm(
        "¿Confirmás la emisión del Cierre Z Fiscal diario? Esto cerrará la jornada en la memoria del controlador fiscal homologado."
      )
    ) {
      return;
    }
    setTestingFiscalZ(true);
    setHardwareError(null);
    setSaveMessage(null);
    setFiscalZResult(null);
    try {
      if (onTestAfipFiscalZClosure) {
        await onTestAfipFiscalZClosure();
      } else {
        const res = await sendAfipFiscalZClosure(
          prefs.fiscalBridgeUrl,
          prefs.fiscalPointOfSale
        );
        setFiscalZResult(res);
        setSaveMessage(
          `Cierre Z ${res.zNumber ? `#${res.zNumber}` : ""} emitido correctamente.`
        );
      }
    } catch (err) {
      setHardwareError(
        err instanceof Error ? err.message : "Error al emitir Cierre Z fiscal."
      );
    } finally {
      setTestingFiscalZ(false);
    }
  };

  const handleCopyKioskCommand = (os: "win" | "mac") => {
    const currentUrl =
      typeof window !== "undefined"
        ? window.location.href.split("#")[0]
        : "https://app.cavascan.com";
    const cmd =
      os === "win"
        ? `chrome.exe --kiosk-printing --app="${currentUrl}"`
        : `/Applications/Google\\ Chrome.app/Contents/MacOS/Google\\ Chrome --kiosk-printing "${currentUrl}"`;
    void navigator.clipboard.writeText(cmd);
    setCopiedKioskCmd(os);
    setTimeout(() => setCopiedKioskCmd(null), 2500);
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

        {/* Navigation Tabs with Browser Badge */}
        <div className="px-5 pt-3 bg-white border-b border-[#E6DFD5] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 overflow-x-auto">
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
              onClick={() => setActiveTab("usb")}
              className={`min-h-[42px] px-3.5 border-b-2 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                activeTab === "usb" || activeTab === "printer"
                  ? "border-[#7A1C2E] text-[#7A1C2E]"
                  : "border-transparent text-[#6E655F] hover:text-[#171412]"
              }`}
            >
              <Usb className="w-4 h-4" />
              <span>Ticketera USB (Chrome)</span>
              {serialPrinterConnected && (
                <span className="w-2 h-2 rounded-full bg-[#1E6B43]" title="Conectada" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("network")}
              className={`min-h-[42px] px-3.5 border-b-2 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                activeTab === "network"
                  ? "border-[#7A1C2E] text-[#7A1C2E]"
                  : "border-transparent text-[#6E655F] hover:text-[#171412]"
              }`}
            >
              <Wifi className="w-4 h-4" />
              <span>Red / IP & Safari</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("fiscal")}
              className={`min-h-[42px] px-3.5 border-b-2 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                activeTab === "fiscal"
                  ? "border-[#7A1C2E] text-[#7A1C2E]"
                  : "border-transparent text-[#6E655F] hover:text-[#171412]"
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Controlador Fiscal AFIP</span>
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

          {/* Browser Context Indicator */}
          <div className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-[#6E655F] bg-[#FAF8F5] px-2.5 py-1 rounded-lg border border-[#E6DFD5]">
            <Globe className="w-3.5 h-3.5 text-[#7A1C2E]" />
            <span>
              {browserInfo.browserName} ·{" "}
              {browserInfo.supportsWebSerial ? (
                <strong className="text-[#1E6B43]">USB Directo Soportado</strong>
              ) : browserInfo.isSafari ? (
                <strong className="text-[#9A5B13]">Usar Red / IP en Safari</strong>
              ) : (
                "Driver de sistema"
              )}
            </span>
          </div>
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

          {/* TAB 2: Ticketera USB (Web Serial / Chrome & Modo Kiosco) */}
          {(activeTab === "usb" || activeTab === "printer") && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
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
                      Conexión directa USB / Serie (ESC/POS)
                    </h3>
                    <p
                      className={`text-xs font-medium ${
                        serialPrinterConnected ? "text-[#1E6B43]" : "text-[#6E655F]"
                      }`}
                    >
                      {serialPrinterConnected
                        ? `Conectada: ${serialPrinterLabel}`
                        : "Vincular una vez · Reconexión automática permanente"}
                    </p>
                  </div>
                </div>

                <p className="text-xs text-[#6E655F] leading-relaxed">
                  Ideal para Google Chrome o Microsoft Edge. Al autorizar el puerto USB una sola vez, la app recuerda el permiso y se reconecta silenciosamente en segundo plano cada vez que abrís CavaScan o reconectás el cable.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Velocidad (Baud Rate)
                    </span>
                    <select
                      value={prefs.baudRate}
                      disabled={serialPrinterConnected}
                      onChange={(e) => updateLocalPrefs({ baudRate: Number(e.target.value) })}
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono text-[#171412] disabled:opacity-60"
                    >
                      <option value={9600}>9600 bps (estándar)</option>
                      <option value={19200}>19200 bps</option>
                      <option value={38400}>38400 bps</option>
                      <option value={115200}>115200 bps (USB rápido)</option>
                    </select>
                  </label>

                  <label className="flex items-center gap-2 pt-5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prefs.autoReconnectUsb}
                      onChange={(e) => updateLocalPrefs({ autoReconnectUsb: e.target.checked })}
                      className="w-4 h-4 accent-[#7A1C2E]"
                    />
                    <span className="text-xs font-medium text-[#171412]">
                      Reconexión automática
                    </span>
                  </label>
                </div>

                <label className="flex items-start gap-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prefs.autoPrintOnConfirm}
                    onChange={(e) => updateLocalPrefs({ autoPrintOnConfirm: e.target.checked })}
                    className="mt-0.5 w-4 h-4 accent-[#7A1C2E]"
                  />
                  <span className="text-xs text-[#171412] leading-snug">
                    <strong>Impresión automática al cobrar:</strong> despacha el ticket térmico al confirmar la venta o presionar <kbd className="font-mono bg-white px-1 py-0.5 rounded border border-[#E6DFD5] text-[10px]">F12</kbd> sin diálogos.
                  </span>
                </label>

                {!browserInfo.supportsWebSerial && (
                  <div className="rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 p-3 text-xs text-[#92400E] flex flex-col gap-1">
                    <span className="font-semibold">Navegador sin Web Serial directo:</span>
                    <span>Tu navegador ({browserInfo.browserName}) no expone la API Web Serial directa. Podés usar la pestaña <strong>Red / IP & Safari</strong> o abrir CavaScan en <strong>Google Chrome</strong> de escritorio.</span>
                  </div>
                )}

                <div className="mt-auto flex flex-wrap gap-2 pt-2">
                  {serialPrinterConnected ? (
                    <>
                      <button
                        type="button"
                        disabled={testingEscPos}
                        onClick={() => void handleTestEscPos()}
                        className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#1E6B43] text-white text-xs font-semibold hover:bg-[#175736] inline-flex items-center justify-center gap-2 disabled:opacity-60"
                      >
                        <Printer className="w-4 h-4" />
                        <span>{testingEscPos ? "Enviando..." : "Imprimir prueba ESC/POS"}</span>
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
                      disabled={!browserInfo.supportsWebSerial}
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
                      <span>Conectar impresora 80mm USB / Serie (Una sola vez)</span>
                    </button>
                  )}
                </div>
              </div>

              {/* System / OS Printer & Kiosk Mode Guide */}
              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                    <Printer className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#171412]">
                      Impresora instalada en Windows / Mac / Linux
                    </h3>
                    <p className="text-xs text-[#1E6B43] font-medium">
                      Driver del sistema · Modo Kiosco silencioso
                    </p>
                  </div>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Nombre de tu impresora configurada (referencia en Caja)
                  </span>
                  <input
                    type="text"
                    maxLength={80}
                    value={prefs.systemPrinterName}
                    onChange={(e) => updateLocalPrefs({ systemPrinterName: e.target.value })}
                    placeholder="Ej. Ticketera 80mm Caja / Xprinter XP-80"
                    className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>

                {/* Kiosk Mode Shortcut Guide */}
                <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3 text-xs text-[#171412] flex flex-col gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-[#7A1C2E]">
                    <Terminal className="w-4 h-4" />
                    <span>¿Cómo imprimir 100% silencioso con el driver del sistema?</span>
                  </div>
                  <p className="text-[#6E655F] leading-relaxed text-[11px]">
                    Si iniciás Chrome con el parámetro <code className="font-mono text-[#171412] bg-white px-1 py-0.5 rounded border border-[#E6DFD5]">--kiosk-printing</code>, cualquier impresión sale directo a la impresora predeterminada sin mostrar el diálogo:
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleCopyKioskCommand("win")}
                      className="px-2.5 py-1.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-[11px] font-medium inline-flex items-center gap-1.5"
                    >
                      {copiedKioskCmd === "win" ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#1E6B43]" />
                          <span className="text-[#1E6B43] font-semibold">¡Comando Windows copiado!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-[#6E655F]" />
                          <span>Copiar comando Windows (.bat / acceso directo)</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyKioskCommand("mac")}
                      className="px-2.5 py-1.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-[11px] font-medium inline-flex items-center gap-1.5"
                    >
                      {copiedKioskCmd === "mac" ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#1E6B43]" />
                          <span className="text-[#1E6B43] font-semibold">¡Comando Mac copiado!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-[#6E655F]" />
                          <span>Copiar comando macOS</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onTestSystemPrint(sampleSale, draft)}
                  className="mt-auto min-h-[44px] px-4 rounded-xl bg-[#171412] text-white text-xs font-semibold hover:bg-[#2F2A27] inline-flex items-center justify-center gap-2"
                >
                  <Printer className="w-4 h-4" />
                  <span>Probar impresión del sistema ({draft.paperWidthMm}mm)</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: Red / IP & Safari (LAN / Ethernet / Wi-Fi & Puente Local) */}
          {activeTab === "network" && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Network Printer Configuration */}
              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-[#ECFDF5] text-[#1E6B43] flex items-center justify-center shrink-0">
                    <Wifi className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#171412]">
                      Impresora de Red Local (IP / Ethernet / Wi-Fi)
                    </h3>
                    <p className="text-xs text-[#1E6B43] font-medium">
                      Ideal para Safari, iPad, tablets y cajas en red
                    </p>
                  </div>
                </div>

                <p className="text-xs text-[#6E655F] leading-relaxed">
                  Las ticketeras con puerto de red (Epson TM-T20/T88, Hasar, Xprinter LAN) o conectadas a un puente local en la máquina de caja reciben comandos directos por HTTP o WebSocket sin abrir el diálogo de impresión de Safari.
                </p>

                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-[#6E655F]">
                    Dirección IP / Endpoint de la impresora o puente local
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={200}
                      value={prefs.networkEndpoint}
                      onChange={(e) => updateLocalPrefs({ networkEndpoint: e.target.value })}
                      placeholder="http://192.168.1.150:9100 o http://127.0.0.1:9005/print"
                      className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                    <button
                      type="button"
                      disabled={testingNetwork}
                      onClick={() => void handleRunNetworkPing()}
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 disabled:opacity-60 shrink-0"
                    >
                      <Activity className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      <span>{testingNetwork ? "Probando..." : "Ping IP"}</span>
                    </button>
                  </div>
                  <span className="text-[11px] text-[#6E655F]">
                    Ejemplo IP fija: <code className="font-mono text-[#171412]">http://192.168.1.200:9100</code> · Puente en la misma PC: <code className="font-mono text-[#171412]">http://127.0.0.1:9005/print</code>
                  </span>
                </div>

                {/* Ping Result Feedback */}
                {networkPingResult && (
                  <div
                    className={`rounded-xl p-3 text-xs flex items-center justify-between border ${
                      networkPingResult.ok
                        ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
                        : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                    }`}
                  >
                    <span>
                      {networkPingResult.ok
                        ? `Impresora de red en línea (${networkPingResult.latencyMs} ms de respuesta).`
                        : `No responde: ${networkPingResult.error || "Sin conexión"}`}
                    </span>
                    {networkPingResult.ok && <Check className="w-4 h-4" />}
                  </div>
                )}

                <label className="flex items-center gap-2">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Tiempo de espera (Timeout):
                  </span>
                  <select
                    value={prefs.networkTimeoutMs}
                    onChange={(e) => updateLocalPrefs({ networkTimeoutMs: Number(e.target.value) })}
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-[#171412]"
                  >
                    <option value={2000}>2 segundos (rápido)</option>
                    <option value={3500}>3.5 segundos (recomendado)</option>
                    <option value={6000}>6 segundos (redes lentas/Wi-Fi)</option>
                  </select>
                </label>

                <div className="mt-auto flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    disabled={testingNetworkPrint}
                    onClick={() => void handleRunNetworkPrint()}
                    className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#1E6B43] text-white text-xs font-semibold hover:bg-[#175736] inline-flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <Printer className="w-4 h-4" />
                    <span>{testingNetworkPrint ? "Enviando..." : "Imprimir prueba por Red / IP"}</span>
                  </button>
                </div>
              </div>

              {/* Safari Optimization Guide */}
              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                    <Globe className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#171412]">
                      Guía para Apple Safari (macOS / iPad)
                    </h3>
                    <p className="text-xs text-[#6E655F]">
                      ¿Por qué Safari no soporta USB directo y cómo solucionarlo?
                    </p>
                  </div>
                </div>

                <div className="text-xs text-[#6E655F] leading-relaxed flex flex-col gap-2.5">
                  <p>
                    Apple no permite que las páginas web accedan directamente a los puertos USB físicos (Web Serial) en Safari por razones de seguridad del sistema.
                  </p>
                  <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3 text-xs text-[#171412] flex flex-col gap-1.5">
                    <span className="font-semibold text-[#7A1C2E]">
                      Las 2 mejores opciones para Safari:
                    </span>
                    <span>
                      <strong>1. Impresora con cable de red o Wi-Fi:</strong> ingresá la IP fija en el cuadro de la izquierda. CavaScan imprimirá de forma 100% automática y silenciosa.
                    </span>
                    <span>
                      <strong>2. Impresora USB con driver en Mac:</strong> configurá un preajuste en Safari con <em>Papel: 80mm</em> y <em>Márgenes: Ninguno</em>. Al confirmar la venta solo tenés que tocar <kbd className="font-mono bg-white px-1 py-0.5 rounded border border-[#E6DFD5] text-[10px]">Enter</kbd> para despachar.
                    </span>
                  </div>
                  <p className="text-[11px] text-[#6E655F]">
                    Si tenés una computadora con Windows o Mac en el mostrador, recomendamos usar <strong>Google Chrome</strong> con la pestaña «Ticketera USB», donde sí podés imprimir directo por USB con reconexión permanente.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onTestSystemPrint(sampleSale, draft)}
                  className="mt-auto min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-semibold text-[#171412] inline-flex items-center justify-center gap-2"
                >
                  <Printer className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Probar diálogo de Safari ({draft.paperWidthMm}mm)</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 4: Controlador Fiscal AFIP (Hasar / Epson 2G & Factura Electrónica QR) */}
          {activeTab === "fiscal" && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* AFIP Fiscal Hardware / Bridge Settings */}
              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#171412]">
                      Controlador Fiscal Homologado por AFIP
                    </h3>
                    <p className="text-xs text-[#1E6B43] font-medium">
                      Hasar 250F / Epson TM-T900FA de 2da Generación
                    </p>
                  </div>
                </div>

                <p className="text-xs text-[#6E655F] leading-relaxed">
                  Los controladores fiscales homologados requieren protocolo binario estricto AFIP RG 3561. Se comunican mediante un puente local (Spooler Hasar / Servidor Epson o agente local en el puerto 9005).
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Marca del controlador
                    </span>
                    <select
                      value={prefs.fiscalBrand}
                      onChange={(e) => updateLocalPrefs({ fiscalBrand: e.target.value as PosFiscalBrand })}
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
                    >
                      <option value="hasar">Hasar (SMH/PT-250F, 1000F, etc.)</option>
                      <option value="epson">Epson (TM-T900FA 2G)</option>
                      <option value="generic">Genérico / Spooler AFIP</option>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Punto de venta fiscal (PV)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={9999}
                      value={prefs.fiscalPointOfSale}
                      onChange={(e) => updateLocalPrefs({ fiscalPointOfSale: Math.max(1, Number(e.target.value) || 1) })}
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono text-[#171412]"
                    />
                  </label>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-[#6E655F]">
                    URL del Puente Fiscal Local
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={200}
                      value={prefs.fiscalBridgeUrl}
                      onChange={(e) => updateLocalPrefs({ fiscalBridgeUrl: e.target.value })}
                      placeholder="http://127.0.0.1:9005"
                      className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                    <button
                      type="button"
                      disabled={testingFiscalStatus}
                      onClick={() => void handleTestFiscalStatus()}
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 disabled:opacity-60 shrink-0"
                    >
                      <Activity className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      <span>{testingFiscalStatus ? "Verificando..." : "Estado"}</span>
                    </button>
                  </div>
                </div>

                {/* Fiscal Ping Result Feedback */}
                {fiscalPingResult && (
                  <div
                    className={`rounded-xl p-3 text-xs flex items-center justify-between border ${
                      fiscalPingResult.ok
                        ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
                        : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                    }`}
                  >
                    <span>
                      {fiscalPingResult.ok
                        ? `Puente fiscal online: ${fiscalPingResult.status || "Listo"} (${fiscalPingResult.latencyMs} ms).`
                        : `Error: ${fiscalPingResult.error || "No se pudo contactar al puente fiscal."}`}
                    </span>
                    {fiscalPingResult.ok && <Check className="w-4 h-4" />}
                  </div>
                )}

                {fiscalZResult && (
                  <div className="rounded-xl p-3 text-xs bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46]">
                    {fiscalZResult.message || `Cierre Z ${fiscalZResult.zNumber} realizado con éxito.`}
                  </div>
                )}

                <div className="mt-auto flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    disabled={testingFiscalTicket}
                    onClick={() => void handleTestFiscalTicket()}
                    className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>{testingFiscalTicket ? "Emitiendo..." : "Emitir ticket fiscal de prueba"}</span>
                  </button>

                  <button
                    type="button"
                    disabled={testingFiscalZ}
                    onClick={() => void handleTestFiscalZ()}
                    className="min-h-[44px] px-3.5 rounded-xl border border-[#D97706]/40 bg-[#FFFBEB] hover:bg-[#FEF3C7] text-xs font-semibold text-[#B45309] inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <span>{testingFiscalZ ? "Cerrando..." : "Emitir Cierre Z"}</span>
                  </button>
                </div>
              </div>

              {/* Modern Standard: Factura Electrónica AFIP QR */}
              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-[#1E6B43]/10 text-[#1E6B43] flex items-center justify-center shrink-0">
                    <Check className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#171412]">
                      Alternativa recomendada: Factura Electrónica con QR
                    </h3>
                    <p className="text-xs text-[#1E6B43] font-medium">
                      En ticketera térmica común · Sin controlador fiscal costoso
                    </p>
                  </div>
                </div>

                <div className="text-xs text-[#6E655F] leading-relaxed flex flex-col gap-2.5">
                  <p>
                    La mayoría de los comercios modernos en Argentina ya no compran controladores fiscales homologados caros (cuyo cambio de memoria fiscal o servicio técnico es costoso).
                  </p>
                  <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3 text-xs text-[#171412] flex flex-col gap-1.5">
                    <span className="font-semibold text-[#1E6B43]">
                      ¿Cómo funciona la Factura Electrónica en ticketera?
                    </span>
                    <span>
                      1. La venta se envía al WebService de AFIP (WSFE) para obtener el <strong>CAE</strong> y la fecha de vencimiento.
                    </span>
                    <span>
                      2. Se imprime en cualquier ticketera térmica estándar de 80mm con el <strong>Código QR normativo de AFIP</strong> que el cliente puede escanear con su celular.
                    </span>
                    <span>
                      3. Es 100% legal, válida como factura fiscal y no requiere ningún equipo de hardware especial ni cierres Z obligatorios.
                    </span>
                  </div>
                  <p className="text-[11px] text-[#6E655F]">
                    Si tu sucursal cuenta con controladores fiscales físicos existentes (Hasar o Epson), podés utilizarlos con el cuadro de la izquierda. Si abrís una nueva sucursal o caja, la ticketera térmica común USB con Factura Electrónica es la opción más ágil y económica.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveTab("ticket")}
                  className="mt-auto min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-semibold text-[#171412] inline-flex items-center justify-center gap-2"
                >
                  <Sliders className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Ver y editar diseño del ticket ({draft.paperWidthMm}mm)</span>
                </button>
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
