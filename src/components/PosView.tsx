import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpDown,
  Banknote,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  FileText,
  Globe,
  History,
  Image as ImageIcon,
  MapPin,
  Minus,
  PauseCircle,
  Pencil,
  Play,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Repeat,
  ScanBarcode,
  Search,
  Share2,
  ShieldCheck,
  Sliders,
  Smartphone,
  Split,
  Star,
  Tag,
  Trash2,
  TrendingUp,
  Usb,
  User,
  Wine,
  X,
} from "lucide-react";
import type { PromotionRule } from "../types/promotions";
import { formatQuoteNumber, type QuoteRecord } from "../types/quotes";
import { formatIsoDateAr } from "../lib/quoteExport";
import type {
  OrderComboComponent,
  PosItemDiscountType,
  PosPaymentMethod,
  PosPaymentSplit,
  PosSale,
  PosSaleItem,
  PosSinglePaymentMethod,
  PosTicketTemplate,
  WebOrder,
  WineCategory,
  WineItem,
  WineVariant,
} from "../types/wine";
import type { Customer } from "../types/erp";
import {
  computePosItemLineTotals,
  getAvailableArticleCategories,
  getWineVariantImage,
} from "../types/wine";
import {
  detectBrowserHardwareCapabilities,
  findAndOpenAuthorizedSerialPrinter,
  findWineByBarcode,
  isNativeBarcodeDetectorSupported,
  isWebSerialSupported,
  normalizeBarcode,
  playPosBeep,
  requestAndOpenSerialDevice,
  setupSerialHotplugListener,
  type SerialPortLike,
} from "../lib/barcodeUtils";
import {
  sanitizeFirestoreId,
  type PosStockDecrementUpdate,
} from "../lib/firestoreStore";
import {
  computeCartComponentConsumption,
  evaluateCartPromotions,
  formatPromoRuleShortLabel,
  getComboStockAvailability,
  getPromotionsAffectingWine,
  getRemainingMaxCombosForCart,
  isPromotionActiveNow,
  normalizeWineryKey,
  type EvaluatedPromoCartLine,
  type PromoInputCartLine,
  type PromoStockEntry,
} from "../lib/promotionsEngine";
import {
  buildAfipFiscalTicketPayload,
  formatTicketNumber,
  loadLocalPosPrinterPrefs,
  printEscPosReceiptToSerial,
  printReceiptToNetworkEndpoint,
  saveLocalPosPrinterPrefs,
  sendAfipFiscalTicket,
  sendAfipFiscalZClosure,
  type PosPrinterPrefs,
} from "../lib/posPrinter";
import {
  buildReceiptFileName,
  buildWhatsAppCaption,
  copyPngBlobToClipboard,
  generateReceiptPdfBlob,
  generateReceiptPngBlob,
  normalizeWhatsAppPhone,
  triggerBlobDownload,
} from "../lib/receiptShare";
import { formatARS, getDisplayImage, matchesWineSearch, normalizeSearchText } from "../lib/storage";
import BarcodeCameraModal from "./BarcodeCameraModal";
import PosHardwareModal, { type PosHardwareTab } from "./PosHardwareModal";
import ThermalReceiptPreview from "./ThermalReceiptPreview";
import CashShiftModal from "./CashShiftModal";
import ArcaPosCheckoutModal, { type ArcaCheckoutCartItem } from "./ArcaPosCheckoutModal";
import type {
  CashDenominationBreakdown,
  CashMovementType,
  CashShift,
} from "../types/cashShift";
import {
  calculateShiftLiveMetrics,
  loadActiveShift,
} from "../lib/cashShiftStore";
import { calculateArcaShiftLiveMetrics } from "../lib/arcaCashShiftStore";
import type {
  ArcaConfig,
  ArcaInvoiceRecord,
  LedgerViewMode,
} from "../types/arca";
import type { ArcaPendingContingencyVoucher } from "../lib/arcaContingencyStore";
import {
  printArcaEscPosReceiptToSerial,
  printArcaReceiptToNetworkEndpoint,
} from "../lib/arcaReceipt";
import {
  buildWineItemFromGlobalProduct,
  findGlobalProductByBarcode,
  type GlobalCatalogProduct,
} from "../lib/globalCatalog";
import {
  buildRegionFilterOptions,
  makeZoneFilterValue,
  matchesRegionAndZoneFilter,
} from "../lib/regionFilter";

interface PosCartLine {
  key: string;
  wineId: string;
  variantId: string;
  nombre: string;
  variantLabel: string;
  bodega?: string;
  codigoBarra: string;
  qty: number;
  unitPrice: number;
  quotedUnitPrice?: number;
  discountType?: PosItemDiscountType;
  discountValue?: number;
  discountOpen?: boolean;
  manualDiscountLocked?: boolean;
  stockAvailable: number | null;
  imageUrl: string;
  skipStockDecrement?: boolean;
  isBonus?: boolean;
  explicitComboId?: string;
  comboComponents?: OrderComboComponent[];
}

interface HeldPosOrder {
  id: string;
  label: string;
  createdAt: string;
  customerId?: string;
  customerName: string;
  items: PosCartLine[];
}

const HELD_ORDERS_STORAGE_KEY = "cavascan_pos_held_orders_v1";

export const QR_SUB_METHODS: Array<{
  key: PosSinglePaymentMethod;
  label: string;
  shortLabel: string;
}> = [
  { key: "QR Mercado Pago", label: "Mercado Pago", shortLabel: "Mercado Pago" },
  { key: "QR Cuenta DNI", label: "Cuenta DNI", shortLabel: "Cuenta DNI" },
  { key: "QR MODO", label: "MODO", shortLabel: "MODO" },
  { key: "QR Otros", label: "Otros QR", shortLabel: "Otros" },
];

const SINGLE_PAYMENT_METHODS: PosSinglePaymentMethod[] = [
  "Efectivo",
  "Transferencia",
  "QR Mercado Pago",
  "QR Cuenta DNI",
  "QR MODO",
  "QR Otros",
  "Posnet Debito",
  "Posnet Credito",
  "Cuenta Corriente",
];

function loadHeldOrders(): HeldPosOrder[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(HELD_ORDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as HeldPosOrder[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHeldOrders(orders: HeldPosOrder[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(HELD_ORDERS_STORAGE_KEY, JSON.stringify(orders.slice(0, 15)));
  } catch {
    // Ignore storage quota errors
  }
}

function getPaymentIcon(method: PosPaymentMethod | "QR") {
  switch (method) {
    case "Efectivo":
      return <Banknote className="w-4 h-4" />;
    case "Transferencia":
      return <Smartphone className="w-4 h-4" />;
    case "QR":
    case "QR Mercado Pago":
    case "QR Cuenta DNI":
    case "QR MODO":
    case "QR Otros":
      return <QrCode className="w-4 h-4" />;
    case "Posnet Debito":
    case "Posnet Credito":
      return <CreditCard className="w-4 h-4" />;
    case "Cuenta Corriente":
      return <BookOpen className="w-4 h-4" />;
    case "Mixto":
      return <Split className="w-4 h-4" />;
  }
}

function getEffectivePosPrice(
  wine: WineItem,
  variant: WineVariant | undefined,
  tier: "retail" | "wholesale"
): number {
  const raw =
    tier === "wholesale"
      ? wine.precioMayorista ?? variant?.precio ?? wine.precio ?? 0
      : variant?.precio ?? wine.precio ?? 0;
  return Number.isFinite(raw) && raw >= 0 ? raw : 0;
}

interface PosViewProps {
  wines: WineItem[];
  sales: PosSale[];
  customers?: Customer[];
  promotions?: PromotionRule[];
  ticketTemplate: PosTicketTemplate;
  savingTemplate?: boolean;
  onSaveTicketTemplate: (next: PosTicketTemplate) => Promise<void>;
  onCompleteSale: (
    sale: PosSale,
    stockUpdates: PosStockDecrementUpdate[]
  ) => Promise<void>;
  onTriggerSystemPrint: (
    sale: PosSale,
    overrideTemplate?: PosTicketTemplate
  ) => void;
  onOpenWineDetail?: (wine: WineItem) => void;
  onGoToSales?: () => void;
  pendingWebOrder?: WebOrder | null;
  onClearPendingWebOrder?: () => void;
  onWebOrderBilled?: (
    orderId: string,
    posSaleId: string,
    stockAlreadyDeducted: boolean
  ) => Promise<void>;
  pendingQuote?: QuoteRecord | null;
  onClearPendingQuote?: () => void;
  onQuoteBilled?: (
    quoteId: string,
    posSaleId: string,
    posTicketNumber: number
  ) => Promise<void>;
  tenantUid?: string;
  operatorUid?: string;
  operatorRole?: "owner" | "employee" | "superadmin";
  operatorName?: string;
  activeCashShift?: CashShift | null;
  cashShiftsHistory?: CashShift[];
  canDeleteShiftHistory?: boolean;
  onOpenCashShift?: (params: {
    shiftName: string;
    operatorName: string;
    openingCash: number;
    openingNotes?: string;
  }) => Promise<CashShift> | CashShift;
  onRecordCashMovement?: (params: {
    type: CashMovementType;
    amount: number;
    reason: string;
    operatorName: string;
  }) => Promise<CashShift | null> | CashShift | null;
  onCloseCashShift?: (params: {
    countedCash: number;
    closingNotes?: string;
    denominationBreakdown?: CashDenominationBreakdown;
  }) => Promise<CashShift | null> | CashShift | null;
  onDeleteCashShift?: (shiftId: string) => Promise<void> | void;
  disableGlobalCatalog?: boolean;
  onQuickCreateFromGlobalCatalog?: (
    wine: WineItem
  ) => Promise<WineItem | null> | WineItem | null;
  ledgerMode?: LedgerViewMode;
  isMobileViewport?: boolean;
  arcaInvoices?: ArcaInvoiceRecord[];
  arcaConfig?: ArcaConfig | null;
  arcaContingencyCount?: number;
  canUseArca?: boolean;
  canIssueArca?: boolean;
  onArcaInvoiceAuthorized?: (
    invoice: ArcaInvoiceRecord,
    stockUpdates: PosStockDecrementUpdate[]
  ) => Promise<void>;
  onQueueArcaContingency?: (
    voucher: ArcaPendingContingencyVoucher
  ) => Promise<ArcaPendingContingencyVoucher>;
  onGoToArcaConfig?: () => void;
  activeArcaCashShift?: CashShift | null;
  arcaCashShiftsHistory?: CashShift[];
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

export default function PosView({
  wines,
  sales,
  customers = [],
  promotions = [],
  ticketTemplate,
  savingTemplate = false,
  onSaveTicketTemplate,
  onCompleteSale,
  onTriggerSystemPrint,
  onOpenWineDetail,
  onGoToSales,
  pendingWebOrder = null,
  onClearPendingWebOrder,
  onWebOrderBilled,
  pendingQuote = null,
  onClearPendingQuote,
  onQuoteBilled,
  tenantUid = "default",
  operatorUid = "",
  operatorRole,
  operatorName = "Cajero",
  activeCashShift: controlledActiveCashShift,
  cashShiftsHistory,
  canDeleteShiftHistory = true,
  onOpenCashShift,
  onRecordCashMovement,
  onCloseCashShift,
  onDeleteCashShift,
  disableGlobalCatalog = false,
  onQuickCreateFromGlobalCatalog,
  ledgerMode = "fiscal",
  isMobileViewport = false,
  arcaInvoices = [],
  arcaConfig = null,
  arcaContingencyCount = 0,
  canUseArca = true,
  canIssueArca = true,
  onArcaInvoiceAuthorized,
  onQueueArcaContingency,
  onGoToArcaConfig,
  activeArcaCashShift = null,
  arcaCashShiftsHistory = [],
  onOpenArcaCashShift,
  onRecordArcaCashMovement,
  onCloseArcaCashShift,
  onDeleteArcaCashShift,
}: PosViewProps) {
  // Cash Shift (Arqueo y control de caja - 100% Opcional, aislado Fiscal vs No Fiscal)
  const [showCashShiftModal, setShowCashShiftModal] = useState(false);
  const [cashShiftScopeChoice, setCashShiftScopeChoice] = useState<"fiscal" | "non_fiscal">(
    ledgerMode === "fiscal" ? "fiscal" : "non_fiscal"
  );
  const [showArcaCheckoutModal, setShowArcaCheckoutModal] = useState(false);
  const effectiveCashShiftScope: "fiscal" | "non_fiscal" =
    ledgerMode === "fiscal"
      ? "fiscal"
      : ledgerMode === "non_fiscal"
        ? "non_fiscal"
        : cashShiftScopeChoice;

  const [localActiveCashShift, setLocalActiveCashShift] = useState<CashShift | null>(() =>
    loadActiveShift(tenantUid)
  );
  const isControlledShift = controlledActiveCashShift !== undefined;
  const activeNonFiscalCashShift = isControlledShift
    ? controlledActiveCashShift
    : localActiveCashShift;

  const activeCashShift =
    effectiveCashShiftScope === "fiscal"
      ? activeArcaCashShift
      : activeNonFiscalCashShift;

  // Sync localActiveCashShift fallback if tenant changes
  useEffect(() => {
    if (!isControlledShift) {
      setLocalActiveCashShift(loadActiveShift(tenantUid));
    }
  }, [isControlledShift, tenantUid]);

  const activeCashShiftLiveExpected = useMemo(() => {
    if (!activeCashShift) return 0;
    if (effectiveCashShiftScope === "fiscal") {
      return calculateArcaShiftLiveMetrics(activeCashShift, arcaInvoices).expectedCash;
    }
    const metrics = calculateShiftLiveMetrics(activeCashShift, sales);
    return metrics.expectedCash;
  }, [activeCashShift, arcaInvoices, effectiveCashShiftScope, sales]);

  // Catalog filters, price tier & best-selling sort
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<"Todos" | "Combos" | WineCategory>("Todos");
  const [regionFilter, setRegionFilter] = useState<string>("all");
  const [zoneFilter, setZoneFilter] = useState<string>("all");
  const [catalogSort, setCatalogSort] = useState<"best_sellers" | "catalog">("best_sellers");
  const [priceTier, setPriceTier] = useState<"retail" | "wholesale">("retail");
  const [isBonusMode, setIsBonusMode] = useState<boolean>(false);
  const [variantPickerWine, setVariantPickerWine] = useState<WineItem | null>(null);

  // Cart & held carts
  const [cart, setCart] = useState<PosCartLine[]>([]);
  const cartRef = useRef<PosCartLine[]>(cart);
  cartRef.current = cart;
  const [heldOrders, setHeldOrders] = useState<HeldPosOrder[]>(() => loadHeldOrders());
  const [showHeldDrawer, setShowHeldDrawer] = useState(false);

  // Adjustment (discount / surcharge)
  const [adjMode, setAdjMode] = useState<"none" | "discount" | "surcharge">("none");
  const [adjUnit, setAdjUnit] = useState<"percent" | "amount">("percent");
  const [adjValue, setAdjValue] = useState<string>("");
  const [adjLabel, setAdjLabel] = useState<string>("");

  // Checkout state
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [saleNotes, setSaleNotes] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>("Efectivo");
  const [paymentRef, setPaymentRef] = useState("");
  const [cashTenderedStr, setCashTenderedStr] = useState("");
  const [splits, setSplits] = useState<PosPaymentSplit[]>([
    { method: "Efectivo", amount: 0, reference: "" },
    { method: "Transferencia", amount: 0, reference: "" },
  ]);
  const [processingSale, setProcessingSale] = useState(false);
  const [activeWebOrder, setActiveWebOrder] = useState<{
    id: string;
    customerName: string;
    deliveryLabel: string;
    stockAlreadyDeducted: boolean;
  } | null>(null);
  const [activeQuote, setActiveQuote] = useState<{
    id: string;
    quoteNumber: number;
    customerName: string;
    validUntil: string;
    priceTier: "retail" | "wholesale";
    usingCurrentPrices: boolean;
  } | null>(null);

  // Feedback / status banners
  const [posNotice, setPosNotice] = useState<{
    type: "ok" | "warn" | "err";
    text: string;
  } | null>(null);
  const [aliasCopied, setAliasCopied] = useState(false);

  // Modals & Post-sale receipt
  const [hardwareModalTab, setHardwareModalTab] = useState<PosHardwareTab | null>(null);
  const [showCameraScanner, setShowCameraScanner] = useState(false);
  const [postSaleReceipt, setPostSaleReceipt] = useState<PosSale | null>(null);
  const [waPromptOpen, setWaPromptOpen] = useState(false);
  const [waPhoneInput, setWaPhoneInput] = useState("");
  const [waFormat, setWaFormat] = useState<"png" | "pdf">("png");
  const [waFeedback, setWaFeedback] = useState<{ type: "ok" | "warn"; text: string } | null>(null);
  const [preRenderedReceipt, setPreRenderedReceipt] = useState<{
    saleId: string;
    pngBlob: Blob | null;
    pdfBlob: Blob | null;
  } | null>(null);

  // Ad-hoc custom item modal
  const [showCustomItemModal, setShowCustomItemModal] = useState(false);
  const [customItemName, setCustomItemName] = useState("");
  const [customItemPrice, setCustomItemPrice] = useState("");
  const [customItemQty, setCustomItemQty] = useState("1");

  // Global Catalog barcode miss prompt
  const [globalBarcodePrompt, setGlobalBarcodePrompt] = useState<{
    code: string;
    product: GlobalCatalogProduct;
    priceStr: string;
    qtyStr: string;
    saving: boolean;
    error: string | null;
  } | null>(null);

  // Web Serial & Configured Hardware State (Printer & Serial Scanner)
  const [printerPrefs, setPrinterPrefs] = useState<PosPrinterPrefs>(() =>
    loadLocalPosPrinterPrefs()
  );
  const updatePrinterPrefs = useCallback((patch: Partial<PosPrinterPrefs>) => {
    setPrinterPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveLocalPosPrinterPrefs(next);
      return next;
    });
  }, []);
  const serialPrinterBaudRate = printerPrefs.baudRate;
  const autoPrintOnConfirm = printerPrefs.autoPrintOnConfirm;

  const [serialPrinterPort, setSerialPrinterPort] = useState<SerialPortLike | null>(null);
  const [serialPrinterLabel, setSerialPrinterLabel] = useState("");

  const [serialScannerPort, setSerialScannerPort] = useState<SerialPortLike | null>(null);
  const serialScannerAbortRef = useRef<boolean>(false);

  // PC Workspace state & refs
  const [showCustomerEditor, setShowCustomerEditor] = useState(false);
  const [lastScannedLog, setLastScannedLog] = useState<{
    code: string;
    label: string;
    found: boolean;
    at: string;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const customerInputRef = useRef<HTMLInputElement | null>(null);
  const waPhoneInputRef = useRef<HTMLInputElement | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const showTimedNotice = useCallback(
    (type: "ok" | "warn" | "err", text: string) => {
      setPosNotice({ type, text });
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      noticeTimerRef.current = window.setTimeout(() => {
        setPosNotice(null);
      }, 4500);
    },
    []
  );

  // Reconnect helper for paired Web Serial ESC/POS printer
  const reconnectSerialPrinter = useCallback(
    async (silent = true): Promise<SerialPortLike | null> => {
      if (!isWebSerialSupported()) return null;
      const saved = loadLocalPosPrinterPrefs();
      if (!saved.autoReconnectUsb) return null;
      try {
        const port = await findAndOpenAuthorizedSerialPrinter(
          saved.baudRate,
          saved.usbVendorId,
          saved.usbProductId
        );
        if (port) {
          const info = port.getInfo?.();
          const label =
            info?.usbVendorId !== undefined
              ? `USB VID:${info.usbVendorId.toString(16).toUpperCase()} (${saved.baudRate} bps)`
              : `Puerto Serie (${saved.baudRate} bps)`;
          setSerialPrinterPort(port);
          setSerialPrinterLabel(label);
          if (!silent) {
            showTimedNotice("ok", `Impresora USB reconectada: ${label}`);
          }
          return port;
        }
      } catch (err) {
        if (!silent) {
          showTimedNotice(
            "warn",
            `No se pudo reconectar la impresora USB (${err instanceof Error ? err.message : "error"}).`
          );
        }
      }
      return null;
    },
    [showTimedNotice]
  );

  // Silent auto-reconnect on mount and USB hotplug listener
  useEffect(() => {
    let active = true;
    void reconnectSerialPrinter(true);

    const cleanupHotplug = setupSerialHotplugListener({
      onConnect: () => {
        if (!active) return;
        void reconnectSerialPrinter(false);
      },
      onDisconnect: () => {
        if (!active) return;
        setSerialPrinterPort(null);
        showTimedNotice(
          "warn",
          "Impresora USB desconectada. Se reconectará automáticamente al volver a enchufarla."
        );
      },
    });

    return () => {
      active = false;
      cleanupHotplug();
    };
  }, [reconnectSerialPrinter, showTimedNotice]);

  // Pre-render receipt PNG & PDF blobs when postSaleReceipt is open so WhatsApp/download is instant
  useEffect(() => {
    if (!postSaleReceipt) {
      setWaPromptOpen(false);
      setWaFeedback(null);
      setPreRenderedReceipt(null);
      return;
    }
    let cancelled = false;
    setWaPromptOpen(false);
    setWaPhoneInput("");
    setWaFeedback(null);

    const pdfBlob = generateReceiptPdfBlob(postSaleReceipt, ticketTemplate);
    setPreRenderedReceipt({
      saleId: postSaleReceipt.id,
      pngBlob: null,
      pdfBlob,
    });

    void generateReceiptPngBlob(postSaleReceipt, ticketTemplate)
      .then((pngBlob) => {
        if (cancelled) return;
        setPreRenderedReceipt({
          saleId: postSaleReceipt.id,
          pngBlob,
          pdfBlob,
        });
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [postSaleReceipt, ticketTemplate]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    const focusTimer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 60);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(focusTimer);
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const winesById = useMemo(
    () => new Map(wines.map((w) => [w.id, w])),
    [wines]
  );

  const activePosPromos = useMemo(
    () => promotions.filter((p) => isPromotionActiveNow(p, "pos")),
    [promotions]
  );

  const activePosCombos = useMemo(
    () => activePosPromos.filter((p) => p.type === "combo"),
    [activePosPromos]
  );

  const stockMap = useMemo(() => {
    const map = new Map<string, PromoStockEntry>();
    for (const w of wines) {
      map.set(w.id, {
        nombre: w.nombre,
        stock: w.cantidad,
        outOfStock: w.outOfStock,
        variants: w.variants,
      });
    }
    return map;
  }, [wines]);

  const unitPriceLookup = useMemo(() => {
    const map = new Map<string, number>();
    for (const w of wines) {
      map.set(w.id, getEffectivePosPrice(w, undefined, priceTier));
      for (const v of w.variants ?? []) {
        map.set(`${w.id}::${v.id}`, getEffectivePosPrice(w, v, priceTier));
      }
    }
    return map;
  }, [priceTier, wines]);

  const cartConsumption = useMemo(
    () =>
      computeCartComponentConsumption(
        cart.filter((c) => !c.skipStockDecrement && !c.wineId.startsWith("custom_"))
      ),
    [cart]
  );

  // Load incoming Web Order into POS cart when cashier clicks "Facturar / Pasar a Caja"
  useEffect(() => {
    if (!pendingWebOrder) return;
    const stockAlreadyDeducted = Boolean(pendingWebOrder.stockDeducted);
    const nextCart: PosCartLine[] = pendingWebOrder.items.map((item, idx) => {
      const isComboItem =
        Array.isArray(item.comboComponents) && item.comboComponents.length > 0;
      if (isComboItem) {
        return {
          key: `combo::${item.promoId || item.wineId}__wo_${idx}`,
          wineId: item.promoId || item.wineId,
          variantId: "",
          nombre: item.nombre,
          variantLabel: item.variantLabel,
          bodega: "",
          codigoBarra: "",
          qty: item.qty,
          unitPrice: item.unitPrice,
          stockAvailable: null,
          imageUrl: "",
          skipStockDecrement: stockAlreadyDeducted,
          explicitComboId: item.promoId || item.wineId,
          comboComponents: item.comboComponents,
        };
      }
      const matchedWine =
        winesById.get(item.wineId) ??
        wines.find((w) => sanitizeFirestoreId(w.id, "item") === item.wineId);
      const realWineId = matchedWine?.id || item.wineId;
      const variant =
        matchedWine && item.variantId
          ? matchedWine.variants?.find(
              (v) =>
                v.id === item.variantId ||
                sanitizeFirestoreId(v.id, "var") === item.variantId
            )
          : undefined;
      const imageUrl = matchedWine
        ? variant
          ? getWineVariantImage(variant, getDisplayImage(matchedWine))
          : getDisplayImage(matchedWine)
        : "";
      return {
        key: `${realWineId}${item.variantId ? `__${item.variantId}` : ""}__wo_${idx}`,
        wineId: realWineId,
        variantId: variant?.id || item.variantId || "",
        nombre: item.nombre,
        variantLabel: item.variantLabel,
        bodega: matchedWine?.bodega || "",
        codigoBarra: variant?.codigoBarra || matchedWine?.codigoBarra || "",
        qty: item.qty,
        unitPrice: item.unitPrice,
        stockAvailable: matchedWine ? matchedWine.cantidad : null,
        imageUrl,
        skipStockDecrement: stockAlreadyDeducted,
      };
    });

    if (pendingWebOrder.deliveryMode === "delivery" && pendingWebOrder.shippingCost > 0) {
      nextCart.push({
        key: `custom_envio_${pendingWebOrder.id}`,
        wineId: `custom_envio_${pendingWebOrder.id}`,
        variantId: "",
        nombre: `Envío a domicilio (${pendingWebOrder.shippingZoneName || "Zona"})`,
        variantLabel: pendingWebOrder.streetAddress || "Envío web",
        codigoBarra: "",
        qty: 1,
        unitPrice: pendingWebOrder.shippingCost,
        stockAvailable: null,
        imageUrl: "",
        skipStockDecrement: true,
      });
    }

    const deliveryLabel =
      pendingWebOrder.deliveryMode === "delivery"
        ? `Envío · ${pendingWebOrder.shippingZoneName || "Domicilio"}`
        : "Retiro en local";

    const posPaymentMethod: PosPaymentMethod =
      pendingWebOrder.paymentMethod === "Transferencia / QR" || pendingWebOrder.paymentMethod === "Transferencia" || pendingWebOrder.paymentMethod === "QR"
        ? "Transferencia"
        : pendingWebOrder.paymentMethod === "Tarjeta" || pendingWebOrder.paymentMethod === "Posnet Credito" || pendingWebOrder.paymentMethod === "Posnet Debito"
          ? "Posnet Credito"
          : "Efectivo";

    const noteParts = [
      `Pedido Web #${pendingWebOrder.id.slice(-6).toUpperCase()}`,
      `Pago: ${pendingWebOrder.paymentMethod || "Efectivo"}`,
      pendingWebOrder.customerPhone ? `Tel: ${pendingWebOrder.customerPhone}` : "",
      pendingWebOrder.deliveryMode === "delivery"
        ? `Envío (${pendingWebOrder.shippingZoneName || "Zona"}): ${pendingWebOrder.streetAddress}${
            pendingWebOrder.floorApartment ? ` ${pendingWebOrder.floorApartment}` : ""
          }${pendingWebOrder.references ? ` · Ref: ${pendingWebOrder.references}` : ""}`
        : "Retiro en local",
    ].filter(Boolean);

    setCart(nextCart);
    setCustomerId("");
    setCustomerName(pendingWebOrder.customerName);
    setPaymentMethod(posPaymentMethod);
    setSaleNotes(noteParts.join(" · ").slice(0, 300));
    setAdjMode("none");
    setAdjValue("");
    setAdjLabel("");
    setCashTenderedStr("");
    setPaymentRef("");
    setActiveQuote(null);
    setActiveWebOrder({
      id: pendingWebOrder.id,
      customerName: pendingWebOrder.customerName,
      deliveryLabel,
      stockAlreadyDeducted,
    });
    showTimedNotice(
      "ok",
      `Pedido web de ${pendingWebOrder.customerName} cargado en caja (${deliveryLabel}).`
    );
    onClearPendingWebOrder?.();
  }, [onClearPendingWebOrder, pendingWebOrder, showTimedNotice, wines, winesById]);

  // Load incoming Quote into POS cart when user clicks "Pasar a Caja POS"
  useEffect(() => {
    if (!pendingQuote) return;
    const nextCart: PosCartLine[] = pendingQuote.items.map((item, idx) => {
      if (item.isCustomItem || item.wineId.startsWith("custom_")) {
        return {
          key: `custom_${item.wineId}_${idx}`,
          wineId: item.wineId.startsWith("custom_") ? item.wineId : `custom_${item.wineId}`,
          variantId: "",
          nombre: item.nombre,
          variantLabel: item.variantLabel || "Ítem libre",
          codigoBarra: item.codigoBarra || "",
          qty: item.qty,
          unitPrice: item.unitPrice,
          quotedUnitPrice: item.unitPrice,
          ...(item.discountType
            ? {
                discountType: item.discountType,
                discountValue: item.discountValue,
                manualDiscountLocked: true,
              }
            : {}),
          stockAvailable: null,
          imageUrl: "",
          skipStockDecrement: true,
        };
      }

      const isComboItem =
        Array.isArray(item.comboComponents) && item.comboComponents.length > 0;
      if (isComboItem) {
        return {
          key: `combo::${item.promoId || item.wineId}__quo_${idx}`,
          wineId: item.promoId || item.wineId,
          variantId: "",
          nombre: item.nombre,
          variantLabel: item.variantLabel,
          bodega: "",
          codigoBarra: item.codigoBarra || "",
          qty: item.qty,
          unitPrice: item.unitPrice,
          quotedUnitPrice: item.unitPrice,
          ...(item.discountType
            ? {
                discountType: item.discountType,
                discountValue: item.discountValue,
                manualDiscountLocked: true,
              }
            : {}),
          stockAvailable: null,
          imageUrl: "",
          skipStockDecrement: false,
          explicitComboId: item.promoId || item.wineId,
          comboComponents: item.comboComponents,
        };
      }

      const matchedWine =
        winesById.get(item.wineId) ??
        wines.find((w) => sanitizeFirestoreId(w.id, "item") === item.wineId);
      const realWineId = matchedWine?.id || item.wineId;
      const variant =
        matchedWine && item.variantId
          ? matchedWine.variants?.find(
              (v) =>
                v.id === item.variantId ||
                sanitizeFirestoreId(v.id, "var") === item.variantId
            )
          : undefined;
      const imageUrl = matchedWine
        ? variant
          ? getWineVariantImage(variant, getDisplayImage(matchedWine))
          : getDisplayImage(matchedWine)
        : "";
      return {
        key: `${realWineId}${item.variantId ? `__${item.variantId}` : ""}__quo_${idx}`,
        wineId: realWineId,
        variantId: variant?.id || item.variantId || "",
        nombre: item.nombre,
        variantLabel: item.variantLabel,
        bodega: matchedWine?.bodega || "",
        codigoBarra: variant?.codigoBarra || matchedWine?.codigoBarra || item.codigoBarra || "",
        qty: item.qty,
        unitPrice: item.unitPrice,
        quotedUnitPrice: item.unitPrice,
        ...(item.discountType
          ? {
              discountType: item.discountType,
              discountValue: item.discountValue,
              manualDiscountLocked: true,
            }
          : {}),
        stockAvailable: matchedWine ? matchedWine.cantidad : null,
        imageUrl,
        skipStockDecrement: false,
      };
    });

    setCart(nextCart);
    setPriceTier(pendingQuote.priceTier);
    setCustomerId(pendingQuote.customerType === "registered_customer" ? pendingQuote.customerId || "" : "");
    setCustomerName(
      pendingQuote.customerType === "registered_customer"
        ? pendingQuote.customerName
        : pendingQuote.customerName && pendingQuote.customerName !== "Consumidor Final"
          ? pendingQuote.customerName
          : ""
    );

    const noteParts = [
      `Presupuesto ${formatQuoteNumber(pendingQuote.quoteNumber)}`,
      pendingQuote.customerNotes ? pendingQuote.customerNotes : "",
    ].filter(Boolean);
    setSaleNotes(noteParts.join(" · ").slice(0, 300));

    if (pendingQuote.adjustmentAmount < 0) {
      setAdjMode("discount");
      setAdjUnit("amount");
      setAdjValue(String(Math.abs(pendingQuote.adjustmentAmount)));
      setAdjLabel(pendingQuote.adjustmentLabel || "Descuento presupuesto");
    } else if (pendingQuote.adjustmentAmount > 0) {
      setAdjMode("surcharge");
      setAdjUnit("amount");
      setAdjValue(String(pendingQuote.adjustmentAmount));
      setAdjLabel(pendingQuote.adjustmentLabel || "Recargo presupuesto");
    } else {
      setAdjMode("none");
      setAdjValue("");
      setAdjLabel("");
    }

    setCashTenderedStr("");
    setPaymentRef("");
    setActiveWebOrder(null);
    setActiveQuote({
      id: pendingQuote.id,
      quoteNumber: pendingQuote.quoteNumber,
      customerName: pendingQuote.customerName,
      validUntil: pendingQuote.validUntil,
      priceTier: pendingQuote.priceTier,
      usingCurrentPrices: false,
    });
    showTimedNotice(
      "ok",
      `Presupuesto ${formatQuoteNumber(pendingQuote.quoteNumber)} cargado en Caja POS. El stock se descontará al cobrar.`
    );
    onClearPendingQuote?.();
  }, [onClearPendingQuote, pendingQuote, showTimedNotice, wines, winesById]);

  const quotePriceChangesCount = useMemo(() => {
    if (!activeQuote) return 0;
    let diffs = 0;
    for (const line of cart) {
      if (line.quotedUnitPrice === undefined) continue;
      if (line.wineId.startsWith("custom_")) continue;
      if (line.explicitComboId) {
        const promo = activePosCombos.find((p) => p.id === line.explicitComboId);
        if (promo && Math.abs(promo.comboPrice - line.quotedUnitPrice) > 0.01) {
          diffs += 1;
        }
        continue;
      }
      const wine = winesById.get(line.wineId);
      if (!wine) continue;
      const variant = line.variantId
        ? wine.variants?.find((v) => v.id === line.variantId)
        : undefined;
      const livePrice = getEffectivePosPrice(wine, variant, activeQuote.priceTier);
      if (Math.abs(livePrice - line.quotedUnitPrice) > 0.01) {
        diffs += 1;
      }
    }
    return diffs;
  }, [activePosCombos, activeQuote, cart, winesById]);

  const handleApplyQuotePriceMode = useCallback(
    (useCurrentPrices: boolean) => {
      if (!activeQuote) return;
      setCart((prev) =>
        prev.map((line) => {
          if (line.quotedUnitPrice === undefined || line.wineId.startsWith("custom_")) {
            return line;
          }
          if (!useCurrentPrices) {
            return { ...line, unitPrice: line.quotedUnitPrice };
          }
          if (line.explicitComboId) {
            const promo = activePosCombos.find((p) => p.id === line.explicitComboId);
            return promo ? { ...line, unitPrice: promo.comboPrice } : line;
          }
          const wine = winesById.get(line.wineId);
          if (!wine) return line;
          const variant = line.variantId
            ? wine.variants?.find((v) => v.id === line.variantId)
            : undefined;
          return {
            ...line,
            unitPrice: getEffectivePosPrice(wine, variant, activeQuote.priceTier),
          };
        })
      );
      setActiveQuote((prev) =>
        prev ? { ...prev, usingCurrentPrices: useCurrentPrices } : null
      );
      showTimedNotice(
        "ok",
        useCurrentPrices
          ? "Se actualizaron los precios del carrito a la lista vigente."
          : "Se restauraron los precios originales del presupuesto."
      );
    },
    [activePosCombos, activeQuote, showTimedNotice, winesById]
  );

  const handleTogglePriceTier = useCallback(
    (nextTier: "retail" | "wholesale") => {
      if (nextTier === priceTier) return;
      setPriceTier(nextTier);
      setCart((prev) =>
        prev.map((line) => {
          if (line.wineId.startsWith("custom_") || line.explicitComboId || line.isBonus) return line;
          const wine = winesById.get(line.wineId);
          if (!wine) return line;
          const variant = line.variantId
            ? wine.variants?.find((v) => v.id === line.variantId)
            : undefined;
          return {
            ...line,
            unitPrice: getEffectivePosPrice(wine, variant, nextTier),
          };
        })
      );
      showTimedNotice(
        "ok",
        nextTier === "wholesale"
          ? "Lista Mayorista activa: se usan precios mayoristas (o minorista si no tiene)."
          : "Lista Minorista activa: precios de mostrador actualizados."
      );
    },
    [priceTier, showTimedNotice, winesById]
  );

  // Add item to cart
  const addItemToCart = useCallback(
    (wine: WineItem, variant?: WineVariant, initialQty = 1): boolean => {
      const baseUnitPrice = getEffectivePosPrice(wine, variant, priceTier);
      const unitPrice = isBonusMode ? 0 : baseUnitPrice;
      const baseKey = variant ? `${wine.id}__${variant.id}` : wine.id;
      const key = isBonusMode ? `${baseKey}__bonus` : baseKey;
      const addQty = Math.max(1, Math.round(initialQty || 1));
      const currentConsumption = computeCartComponentConsumption(
        cartRef.current.filter((c) => !c.skipStockDecrement && !c.wineId.startsWith("custom_"))
      );
      const currentParentQty = currentConsumption.get(wine.id) ?? 0;
      const projectedQty = Math.round(wine.cantidad) - (currentParentQty + addQty);
      const isOutOrNegative =
        Boolean(wine.outOfStock) ||
        Boolean(variant?.outOfStock) ||
        wine.cantidad <= 0 ||
        projectedQty < 0;

      if (isOutOrNegative) {
        showTimedNotice(
          "warn",
          `Aviso: «${wine.nombre}${variant ? ` (${variant.label})` : ""}» figura sin stock (quedará en ${projectedQty} u.). Venta permitida en Caja POS.`
        );
      } else if (isBonusMode) {
        showTimedNotice(
          "ok",
          `Agregado [Bonificado] (x${addQty}): ${wine.nombre}${variant ? ` (${variant.label})` : ""}`
        );
      } else if (unitPrice === 0) {
        showTimedNotice(
          "warn",
          `«${wine.nombre}» no tiene precio cargado ($0). Podés editarlo directo en el carrito.`
        );
      } else {
        showTimedNotice(
          "ok",
          `Agregado (${priceTier === "wholesale" ? "Mayorista" : "Minorista"}, x${addQty}): ${wine.nombre}${variant ? ` (${variant.label})` : ""}`
        );
      }

      const baseVariantLabel = variant
        ? [variant.label, variant.cosecha].filter(Boolean).join(" · ")
        : [wine.varietal, wine.cosecha].filter(Boolean).join(" · ");
      const finalVariantLabel = isBonusMode
        ? [baseVariantLabel, "Bonificado"].filter(Boolean).join(" · ")
        : baseVariantLabel;

      const prevCart = cartRef.current;
      const idx = prevCart.findIndex((c) => c.key === key);
      let nextCart: PosCartLine[];
      if (idx >= 0) {
        nextCart = prevCart.map((c, i) => (i === idx ? { ...c, qty: c.qty + addQty } : c));
      } else {
        const imageUrl = variant
          ? getWineVariantImage(variant, getDisplayImage(wine))
          : getDisplayImage(wine);
        const nextLine: PosCartLine = {
          key,
          wineId: wine.id,
          variantId: variant?.id || "",
          nombre: wine.nombre,
          variantLabel: finalVariantLabel,
          bodega: wine.bodega || "",
          codigoBarra: variant?.codigoBarra || wine.codigoBarra || "",
          qty: addQty,
          unitPrice,
          stockAvailable: wine.cantidad,
          imageUrl,
          ...(isBonusMode ? { isBonus: true, manualDiscountLocked: true } : {}),
        };
        nextCart = [...prevCart, nextLine];
      }
      cartRef.current = nextCart;
      setCart(nextCart);
      return true;
    },
    [isBonusMode, priceTier, showTimedNotice]
  );

  // Add explicit combo to cart (checking combined stock across loose units & combos)
  const addComboToCart = useCallback(
    (promo: PromotionRule): boolean => {
      if (!isPromotionActiveNow(promo, "pos") || promo.type !== "combo") {
        showTimedNotice("warn", `El combo «${promo.name}» no está activo para Caja POS.`);
        return false;
      }
      const currentConsumption = computeCartComponentConsumption(
        cartRef.current.filter((c) => !c.skipStockDecrement && !c.wineId.startsWith("custom_"))
      );
      const { maxAddable, limitingName } = getRemainingMaxCombosForCart(
        promo.comboComponents,
        stockMap,
        currentConsumption
      );
      const comboLowOrOut = maxAddable <= 0;

      const key = isBonusMode ? `combo::${promo.id}__bonus` : `combo::${promo.id}`;
      const comps: OrderComboComponent[] = promo.comboComponents.map((c) => ({
        wineId: c.wineId,
        variantId: c.variantId,
        nombre: c.nombre,
        variantLabel: c.variantLabel,
        qty: c.qty,
      }));
      const compLabel = comps
        .map((c) => `${c.qty > 1 ? `${c.qty}x ` : ""}${c.nombre}`)
        .join(" + ");
      const finalVariantLabel = isBonusMode
        ? [compLabel, "Bonificado"].filter(Boolean).join(" · ")
        : compLabel;
      const unitPrice = isBonusMode ? 0 : Math.max(0, Math.round(promo.comboPrice || 0));

      const prevCart = cartRef.current;
      const idx = prevCart.findIndex((c) => c.key === key);
      let nextCart: PosCartLine[];
      if (idx >= 0) {
        nextCart = prevCart.map((c, i) => (i === idx ? { ...c, qty: c.qty + 1 } : c));
      } else {
        nextCart = [
          ...prevCart,
          {
            key,
            wineId: promo.id,
            variantId: "",
            nombre: promo.name,
            variantLabel: finalVariantLabel,
            bodega: "",
            codigoBarra: promo.comboBarcode || "",
            qty: 1,
            unitPrice,
            stockAvailable: null,
            imageUrl: promo.imageDataUrl || promo.imageUrl || "",
            explicitComboId: promo.id,
            comboComponents: comps,
            ...(isBonusMode ? { isBonus: true, manualDiscountLocked: true } : {}),
          },
        ];
      }
      cartRef.current = nextCart;
      setCart(nextCart);
      showTimedNotice(
        comboLowOrOut ? "warn" : "ok",
        comboLowOrOut
          ? `Aviso: Combo «${promo.name}» incluye producto sin stock (${limitingName || "inventario"}). Venta permitida en Caja POS.`
          : isBonusMode
            ? `Combo [Bonificado]: ${promo.name}`
            : `Combo agregado: ${promo.name} (${formatARS(promo.comboPrice)})`
      );
      return true;
    },
    [isBonusMode, showTimedNotice, stockMap]
  );

  const lookupMissingBarcodeInGlobal = useCallback(
    async (cleanCode: string) => {
      if (
        disableGlobalCatalog ||
        !onQuickCreateFromGlobalCatalog ||
        cleanCode.length < 4
      ) {
        return;
      }
      try {
        const gp = await findGlobalProductByBarcode(cleanCode);
        if (!gp) return;
        const suggested = gp.precioReferencia ?? gp.precioSugeridoBodega;
        setGlobalBarcodePrompt({
          code: cleanCode,
          product: gp,
          priceStr: suggested !== null ? String(suggested) : "",
          qtyStr: "1",
          saving: false,
          error: null,
        });
        showTimedNotice(
          "warn",
          `Encontrado en Base Global: «${gp.nombre}». Confirmá el precio para crearlo y cobrarlo.`
        );
      } catch {
        // Ignore silent lookup errors
      }
    },
    [disableGlobalCatalog, onQuickCreateFromGlobalCatalog, showTimedNotice]
  );

  const handleConfirmGlobalBarcodeCreateAndAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !globalBarcodePrompt ||
      globalBarcodePrompt.saving ||
      !onQuickCreateFromGlobalCatalog
    ) {
      return;
    }
    const parsedPrice = globalBarcodePrompt.priceStr.trim()
      ? Math.max(0, Math.round(Number(globalBarcodePrompt.priceStr)))
      : NaN;
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setGlobalBarcodePrompt((prev) =>
        prev
          ? { ...prev, error: "Ingresá un precio de venta válido (0 o mayor)." }
          : null
      );
      return;
    }
    const parsedStock = Math.min(
      100_000,
      Math.max(1, Math.round(Number(globalBarcodePrompt.qtyStr) || 1))
    );
    setGlobalBarcodePrompt((prev) =>
      prev ? { ...prev, saving: true, error: null } : null
    );
    try {
      const gp = globalBarcodePrompt.product;
      const baseWine = buildWineItemFromGlobalProduct(
        gp,
        "with_reference_price",
        parsedStock
      );
      const isBoxCode =
        normalizeBarcode(gp.codigoBarraCaja || "") ===
        normalizeBarcode(globalBarcodePrompt.code);
      const created = await onQuickCreateFromGlobalCatalog({
        ...baseWine,
        precio: parsedPrice,
        fuentePrecio: "Base Global (POS)",
        cantidad: parsedStock,
        outOfStock: false,
        codigoBarra: gp.codigoBarra || (!isBoxCode ? globalBarcodePrompt.code : ""),
        codigoBarraCaja:
          gp.codigoBarraCaja || (isBoxCode ? globalBarcodePrompt.code : ""),
      });
      if (!created) {
        setGlobalBarcodePrompt((prev) =>
          prev
            ? {
                ...prev,
                saving: false,
                error: "No se pudo crear el artículo en tu inventario (revisá límites o permisos).",
              }
            : null
        );
        return;
      }
      const addUnits = isBoxCode ? created.unidadesPorCaja || 6 : 1;
      const added = addItemToCart(created, undefined, Math.min(addUnits, parsedStock));
      if (added) playPosBeep("ok");
      setGlobalBarcodePrompt(null);
      showTimedNotice(
        "ok",
        `«${created.nombre}» creado desde Base Global y agregado al ticket.`
      );
    } catch (err) {
      setGlobalBarcodePrompt((prev) =>
        prev
          ? {
              ...prev,
              saving: false,
              error:
                err instanceof Error
                  ? err.message
                  : "Error al crear el producto desde Base Global.",
            }
          : null
      );
    }
  };

  // Barcode scan handler (used by HID global listener, search input Enter, camera modal, and Web Serial scanner)
  const handleBarcodeDetected = useCallback(
    (rawCode: string): boolean => {
      const clean = normalizeBarcode(rawCode);
      if (!clean) return false;
      const nowTime = new Date().toLocaleTimeString("es-AR", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      const comboMatch = activePosCombos.find(
        (p) => p.comboBarcode && normalizeBarcode(p.comboBarcode) === clean
      );
      if (comboMatch) {
        const added = addComboToCart(comboMatch);
        if (added) {
          playPosBeep("ok");
        }
        setLastScannedLog({
          code: clean,
          label: `Combo: ${comboMatch.name}${added ? "" : " — Sin stock / límite"}`,
          found: added,
          at: nowTime,
        });
        return added;
      }
      const match = findWineByBarcode(wines, clean);
      if (match) {
        const qtyToAdd = match.isBox ? match.unidadesPorCaja || 6 : 1;
        const added = addItemToCart(match.wine, match.variant, qtyToAdd);
        if (added) {
          playPosBeep("ok");
        }
        setLastScannedLog({
          code: clean,
          label: `${match.wine.nombre}${match.variant ? ` (${match.variant.label})` : ""}${match.isBox ? ` [Caja x${qtyToAdd}]` : ""}${added ? "" : " — Sin stock / límite"}`,
          found: added,
          at: nowTime,
        });
        return added;
      }
      playPosBeep("err");
      setLastScannedLog({
        code: clean,
        label: "Sin coincidencia en el inventario",
        found: false,
        at: nowTime,
      });
      showTimedNotice(
        "err",
        `Código «${clean}» no encontrado en el inventario. Buscando en Base Global...`
      );
      void lookupMissingBarcodeInGlobal(clean);
      return false;
    },
    [
      activePosCombos,
      addComboToCart,
      addItemToCart,
      lookupMissingBarcodeInGlobal,
      showTimedNotice,
      wines,
    ]
  );

  // Global USB / Bluetooth HID keyboard-wedge scanner listener
  useEffect(() => {
    const bufferRef = { chars: "", lastKeyTs: 0 };

    const onKeyDown = (e: KeyboardEvent) => {
      // Pause global scanner capture while any modal/drawer is open
      if (
        hardwareModalTab !== null ||
        showCameraScanner ||
        postSaleReceipt !== null ||
        showCustomItemModal ||
        globalBarcodePrompt !== null ||
        variantPickerWine !== null
      ) {
        return;
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isSearchInput = target === searchInputRef.current;
      const isEditable =
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        Boolean(target?.isContentEditable);

      // If user is typing inside an input other than the POS search input, ignore
      if (isEditable && !isSearchInput) {
        bufferRef.chars = "";
        return;
      }

      // Let searchInput's own form submit handle Enter if focused there
      if (isSearchInput) {
        return;
      }

      if (e.ctrlKey || e.altKey || e.metaKey) return;

      const now = performance.now();
      if (e.key === "Enter" || e.key === "Tab") {
        if (bufferRef.chars.length >= 3 && now - bufferRef.lastKeyTs < 95) {
          e.preventDefault();
          const scanned = bufferRef.chars;
          bufferRef.chars = "";
          handleBarcodeDetected(scanned);
        } else {
          bufferRef.chars = "";
        }
        return;
      }

      if (e.key.length === 1) {
        if (now - bufferRef.lastKeyTs > 75) {
          bufferRef.chars = e.key;
        } else {
          bufferRef.chars += e.key;
        }
        bufferRef.lastKeyTs = now;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleBarcodeDetected,
    hardwareModalTab,
    postSaleReceipt,
    showCameraScanner,
    showCustomItemModal,
    variantPickerWine,
  ]);

  // Web Serial Printer connect / disconnect
  const handleConnectSerialPrinter = useCallback(async () => {
    const port = await requestAndOpenSerialDevice(serialPrinterBaudRate);
    const info = port.getInfo?.();
    const label =
      info?.usbVendorId !== undefined
        ? `USB VID:${info.usbVendorId.toString(16).toUpperCase()} (${serialPrinterBaudRate} bps)`
        : `Puerto Serie (${serialPrinterBaudRate} bps)`;
    setSerialPrinterPort(port);
    setSerialPrinterLabel(label);
    updatePrinterPrefs({
      baudRate: serialPrinterBaudRate,
      usbVendorId: info?.usbVendorId,
      usbProductId: info?.usbProductId,
    });
    showTimedNotice("ok", `Impresora 80mm conectada: ${label}`);
  }, [serialPrinterBaudRate, showTimedNotice, updatePrinterPrefs]);

  const handleDisconnectSerialPrinter = useCallback(async () => {
    if (serialPrinterPort) {
      try {
        await serialPrinterPort.close();
      } catch {
        // Ignore close error
      }
    }
    setSerialPrinterPort(null);
    setSerialPrinterLabel("");
    updatePrinterPrefs({
      usbVendorId: undefined,
      usbProductId: undefined,
    });
  }, [serialPrinterPort, updatePrinterPrefs]);

  // Web Serial Barcode Scanner connect / disconnect + read loop
  const handleDisconnectSerialScanner = useCallback(async () => {
    serialScannerAbortRef.current = true;
    if (serialScannerPort) {
      try {
        await serialScannerPort.close();
      } catch {
        // Ignore
      }
    }
    setSerialScannerPort(null);
  }, [serialScannerPort]);

  const handleConnectSerialScanner = useCallback(async () => {
    const port = await requestAndOpenSerialDevice(9600);
    serialScannerAbortRef.current = false;
    setSerialScannerPort(port);
    showTimedNotice("ok", "Escáner serie conectado y escuchando lecturas.");

    if (port.readable) {
      const reader = port.readable.getReader();
      const decoder = new TextDecoder();
      let pendingLine = "";
      void (async () => {
        try {
          while (!serialScannerAbortRef.current) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
              pendingLine += decoder.decode(value, { stream: true });
              const lines = pendingLine.split(/[\r\n]+/);
              pendingLine = lines.pop() ?? "";
              for (const line of lines) {
                const code = normalizeBarcode(line);
                if (code.length >= 2) {
                  handleBarcodeDetected(code);
                }
              }
            }
          }
        } catch {
          // Port closed or disconnected
        } finally {
          try {
            reader.releaseLock();
          } catch {
            // Ignore
          }
          setSerialScannerPort(null);
        }
      })();
    }
  }, [handleBarcodeDetected, showTimedNotice]);

  // Cleanup serial ports on unmount
  useEffect(() => {
    return () => {
      serialScannerAbortRef.current = true;
      if (serialScannerPort) {
        void serialScannerPort.close().catch(() => undefined);
      }
      if (serialPrinterPort) {
        void serialPrinterPort.close().catch(() => undefined);
      }
    };
  }, [serialPrinterPort, serialScannerPort]);

  // Best-selling counts per wineId and per variant key from completed sales
  const { salesCountByWineId, salesCountByVariantKey, hasAnyBestSellers } = useMemo(() => {
    const byWine = new Map<string, number>();
    const byVariant = new Map<string, number>();
    for (const s of sales) {
      if (s.status === "voided") continue;
      for (const it of s.items) {
        if (!it.wineId || it.wineId.startsWith("custom_")) continue;
        byWine.set(it.wineId, (byWine.get(it.wineId) ?? 0) + it.qty);
        if (it.variantId) {
          const vKey = `${it.wineId}__${it.variantId}`;
          byVariant.set(vKey, (byVariant.get(vKey) ?? 0) + it.qty);
        }
      }
    }
    return {
      salesCountByWineId: byWine,
      salesCountByVariantKey: byVariant,
      hasAnyBestSellers: byWine.size > 0,
    };
  }, [sales]);

  const posCategoryTabs = useMemo<Array<"Todos" | "Combos" | WineCategory>>(() => {
    const allCats = getAvailableArticleCategories(wines);
    const comboTab: Array<"Combos"> =
      activePosCombos.length > 0 || categoryFilter === "Combos" ? ["Combos"] : [];
    if (wines.length === 0) return ["Todos", ...comboTab, ...allCats];
    const usedCats = new Set<string>();
    for (const w of wines) {
      if (w.tipo) usedCats.add(w.tipo);
      for (const v of w.variants ?? []) {
        if (v.tipo) usedCats.add(v.tipo);
      }
    }
    const activeCats = allCats.filter((c) => usedCats.has(c) || c === categoryFilter);
    return ["Todos", ...comboTab, ...(activeCats.length > 0 ? activeCats : allCats)];
  }, [activePosCombos.length, categoryFilter, wines]);

  const filteredCombos = useMemo(() => {
    if (activePosCombos.length === 0) return [];
    const norm = normalizeSearchText(search);
    if (!norm) return activePosCombos;
    const tokens = norm.split(" ").filter(Boolean);
    return activePosCombos.filter((combo) => {
      const compsText = combo.comboComponents.map((c) => c.nombre).join(" ");
      const haystack = normalizeSearchText(
        `${combo.name} ${combo.description} ${combo.comboBarcode} ${compsText}`
      );
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [activePosCombos, search]);

  const posRegionCatalog = useMemo(() => buildRegionFilterOptions(wines), [wines]);
  const posAvailableZones = useMemo(
    () =>
      regionFilter === "all"
        ? posRegionCatalog.allZones
        : posRegionCatalog.zonesByRegion[regionFilter] ?? [],
    [posRegionCatalog, regionFilter]
  );

  // Catalog filtering & sorting (best-selling products first by default)
  const filteredCatalog = useMemo(() => {
    if (categoryFilter === "Combos") return [];
    const filtered = wines.filter((w) => {
      if (
        categoryFilter !== "Todos" &&
        w.tipo !== categoryFilter &&
        !w.variants?.some((v) => v.tipo === categoryFilter)
      ) {
        return false;
      }
      if (!matchesRegionAndZoneFilter(w.region, regionFilter, zoneFilter)) {
        return false;
      }
      return matchesWineSearch(w, search);
    });

    if (catalogSort !== "best_sellers" || salesCountByWineId.size === 0) {
      return filtered;
    }

    return filtered
      .map((w, idx) => ({
        wine: w,
        idx,
        sold: salesCountByWineId.get(w.id) ?? 0,
      }))
      .sort((a, b) => {
        if (b.sold !== a.sold) return b.sold - a.sold;
        return a.idx - b.idx;
      })
      .map((entry) => entry.wine);
  }, [
    catalogSort,
    categoryFilter,
    regionFilter,
    salesCountByWineId,
    search,
    wines,
    zoneFilter,
  ]);

  const hasSearchQuery = search.trim().length > 0;
  const hasRegionOrZoneFilter = regionFilter !== "all" || zoneFilter !== "all";
  const activeRegionFilterLabel = useMemo(() => {
    const parts: string[] = [];
    if (regionFilter !== "all") {
      const reg = posRegionCatalog.regions.find((r) => r.key === regionFilter);
      parts.push(reg?.label || regionFilter);
    }
    if (zoneFilter !== "all") {
      const zoneOpt = posRegionCatalog.allZones.find(
        (z) => makeZoneFilterValue(z.regionKey, z.key) === zoneFilter
      );
      if (zoneOpt) {
        if (regionFilter === "all") {
          parts.push(`${zoneOpt.label} (${zoneOpt.regionLabel})`);
        } else {
          parts.push(zoneOpt.label);
        }
      }
    }
    return parts.join(" · ");
  }, [posRegionCatalog, regionFilter, zoneFilter]);

  const displayedCatalog = useMemo(() => {
    if (hasSearchQuery || hasRegionOrZoneFilter) return filteredCatalog;
    if (salesCountByWineId.size === 0) return filteredCatalog.slice(0, 6);
    return filteredCatalog
      .map((w, idx) => ({
        wine: w,
        idx,
        sold: salesCountByWineId.get(w.id) ?? 0,
      }))
      .sort((a, b) => {
        if (b.sold !== a.sold) return b.sold - a.sold;
        return a.idx - b.idx;
      })
      .slice(0, 6)
      .map((entry) => entry.wine);
  }, [filteredCatalog, hasRegionOrZoneFilter, hasSearchQuery, salesCountByWineId]);

  const promoInputLines = useMemo<PromoInputCartLine[]>(
    () =>
      cart.map((line) => {
        const wine = winesById.get(line.wineId);
        const variant = line.variantId
          ? wine?.variants?.find((v) => v.id === line.variantId)
          : undefined;
        return {
          key: line.key,
          wineId: line.wineId,
          variantId: line.variantId,
          nombre: line.nombre,
          variantLabel: line.variantLabel,
          bodega: line.bodega ?? wine?.bodega ?? "",
          tipo: variant?.tipo || wine?.tipo || "",
          codigoBarra: line.codigoBarra,
          unitPrice: line.unitPrice,
          qty: line.qty,
          imageUrl: line.imageUrl,
          stockAvailable: line.stockAvailable,
          skipStockDecrement: line.skipStockDecrement,
          isBonus: line.isBonus,
          manualDiscountLocked: line.manualDiscountLocked,
          discountType: line.discountType,
          discountValue: line.discountValue,
          discountOpen: line.discountOpen,
          explicitComboId: line.explicitComboId,
          comboComponents: line.comboComponents,
        };
      }),
    [cart, winesById]
  );

  const evalResult = useMemo(
    () =>
      evaluateCartPromotions({
        lines: promoInputLines,
        promotions,
        channel: "pos",
        unitPriceLookup,
      }),
    [promoInputLines, promotions, unitPriceLookup]
  );

  // Cart totals (accounting for auto-combos, product/winery qty promos, and manual discounts)
  const { grossSubtotal, promoSavingsTotal, manualDiscountTotal, itemsDiscountTotal, subtotal } =
    useMemo(() => {
      let manualDto = 0;
      for (const ev of evalResult.lines) {
        if (!ev.isCombo && ev.manualDiscountLocked && ev.discountAmount > 0) {
          manualDto += ev.discountAmount;
        }
      }
      const promoSav = evalResult.totalPromoSavings;
      return {
        grossSubtotal: evalResult.totalGross,
        promoSavingsTotal: promoSav,
        manualDiscountTotal: manualDto,
        itemsDiscountTotal: promoSav + manualDto,
        subtotal: evalResult.totalNet,
      };
    }, [evalResult]);

  const adjustmentAmount = useMemo(() => {
    if (adjMode === "none" || subtotal <= 0) return 0;
    const raw = Math.max(0, Number(adjValue) || 0);
    if (raw <= 0) return 0;
    const delta =
      adjUnit === "percent"
        ? Math.round((subtotal * Math.min(100, raw)) / 100)
        : Math.round(raw);
    return adjMode === "discount" ? -Math.min(subtotal, delta) : delta;
  }, [adjMode, adjUnit, adjValue, subtotal]);

  const total = Math.max(0, subtotal + adjustmentAmount);

  const cashTendered = useMemo(() => {
    const trimmed = cashTenderedStr.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    return Math.round(parsed);
  }, [cashTenderedStr]);

  const changeDue = useMemo(() => {
    if (paymentMethod !== "Efectivo" || cashTendered === null) return null;
    return Math.max(0, cashTendered - total);
  }, [cashTendered, paymentMethod, total]);

  const splitsSum = useMemo(
    () =>
      splits.reduce(
        (acc, s) => acc + Math.max(0, Math.round(Number(s.amount) || 0)),
        0
      ),
    [splits]
  );
  const splitsDiff = total - splitsSum;

  const canSubmitSale = useMemo(() => {
    if (cart.length === 0 || processingSale) return false;
    if (paymentMethod === "Mixto") {
      return (
        splits.some((s) => s.amount > 0) &&
        Math.abs(splitsDiff) <= 1
      );
    }
    if (
      paymentMethod === "Efectivo" &&
      cashTendered !== null &&
      cashTendered < total
    ) {
      return false;
    }
    return true;
  }, [cart.length, cashTendered, paymentMethod, processingSale, splits, splitsDiff, total]);

  // Search form submit -> exact barcode add or first search match if barcode-like
  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeBarcode(search);
    if (!clean) return;
    const nowTime = new Date().toLocaleTimeString("es-AR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const comboBarcodeMatch = activePosCombos.find(
      (p) => p.comboBarcode && normalizeBarcode(p.comboBarcode) === clean
    );
    if (comboBarcodeMatch) {
      handleBarcodeDetected(clean);
      setSearch("");
      return;
    }
    const barcodeMatch = findWineByBarcode(wines, clean);
    if (barcodeMatch) {
      handleBarcodeDetected(clean);
      setSearch("");
      return;
    }
    if (categoryFilter === "Combos" && filteredCombos.length === 1) {
      addComboToCart(filteredCombos[0]);
      setSearch("");
      return;
    }
    if (filteredCatalog.length === 1 && filteredCombos.length === 0) {
      const single = filteredCatalog[0];
      if (single.variants && single.variants.length > 0) {
        setVariantPickerWine(single);
      } else {
        addItemToCart(single);
      }
      setSearch("");
      return;
    }
    // If input looks like a scanner barcode (no spaces, digits or SKU dashes >= 6)
    if (
      /^[A-Za-z0-9_-]{6,}$/.test(clean) &&
      filteredCatalog.length === 0 &&
      filteredCombos.length === 0
    ) {
      playPosBeep("err");
      setLastScannedLog({
        code: clean,
        label: "Sin coincidencia en el inventario",
        found: false,
        at: nowTime,
      });
      showTimedNotice(
        "err",
        `Código «${clean}» sin coincidencias en el inventario. Buscando en Base Global...`
      );
      void lookupMissingBarcodeInGlobal(clean);
      setSearch("");
    }
  };

  // Cart manipulation (checking shared component stock across loose items and combos)
  const updateCartQty = (key: string, delta: number) => {
    const target = cartRef.current.find((c) => c.key === key);
    if (!target) return;
    if (delta > 0 && !target.skipStockDecrement && !target.wineId.startsWith("custom_")) {
      const currentConsumption = computeCartComponentConsumption(
        cartRef.current.filter((c) => !c.skipStockDecrement && !c.wineId.startsWith("custom_"))
      );
      if (target.comboComponents && target.comboComponents.length > 0) {
        const { maxAddable, limitingName } = getRemainingMaxCombosForCart(
          target.comboComponents,
          stockMap,
          currentConsumption
        );
        if (maxAddable < delta) {
          showTimedNotice(
            "warn",
            limitingName
              ? `Aviso: «${limitingName}» figura sin stock para este combo (se registrará saldo negativo).`
              : "Aviso: Combo con componente sin stock (se registrará saldo negativo)."
          );
        }
      } else {
        const wine = winesById.get(target.wineId);
        if (wine) {
          const totalInCart = currentConsumption.get(target.wineId) ?? 0;
          const projected = Math.round(wine.cantidad) - (totalInCart + delta);
          if (Boolean(wine.outOfStock) || wine.cantidad <= 0 || projected < 0) {
            showTimedNotice(
              "warn",
              `Aviso: «${wine.nombre}» figura sin stock (quedará en ${projected} u.).`
            );
          }
        }
      }
    }
    const nextCart = cartRef.current
      .map((c) => (c.key === key ? { ...c, qty: c.qty + delta } : c))
      .filter((c) => c.qty > 0);
    cartRef.current = nextCart;
    setCart(nextCart);
  };

  const adjustAutoComboQty = (ev: EvaluatedPromoCartLine, delta: number) => {
    const comps = ev.comboComponents ?? [];
    if (comps.length === 0 || delta === 0) return;

    if (delta > 0) {
      const currentConsumption = computeCartComponentConsumption(
        cartRef.current.filter((c) => !c.skipStockDecrement && !c.wineId.startsWith("custom_"))
      );
      const { maxAddable, limitingName } = getRemainingMaxCombosForCart(
        comps,
        stockMap,
        currentConsumption
      );
      if (maxAddable < delta) {
        showTimedNotice(
          "warn",
          limitingName
            ? `Aviso: «${limitingName}» figura sin stock (quedará negativo en inventario).`
            : "Aviso: Combo con componente sin stock (quedará negativo en inventario)."
        );
      }
      let nextCart = [...cartRef.current];
      for (const comp of comps) {
        const addCount = Math.max(1, Math.round(comp.qty)) * delta;
        const idx = nextCart.findIndex(
          (c) =>
            !c.explicitComboId &&
            !c.isBonus &&
            c.wineId === comp.wineId &&
            (comp.variantId ? c.variantId === comp.variantId : true) &&
            (ev.sourceKeys.includes(c.key) || !c.manualDiscountLocked)
        );
        if (idx >= 0) {
          nextCart = nextCart.map((c, i) =>
            i === idx ? { ...c, qty: c.qty + addCount } : c
          );
        } else {
          const wine = winesById.get(comp.wineId);
          if (wine) {
            const variant = comp.variantId
              ? wine.variants?.find((v) => v.id === comp.variantId)
              : undefined;
            nextCart.push({
              key: variant ? `${wine.id}__${variant.id}` : wine.id,
              wineId: wine.id,
              variantId: variant?.id || "",
              nombre: wine.nombre,
              variantLabel: variant
                ? [variant.label, variant.cosecha].filter(Boolean).join(" · ")
                : [wine.varietal, wine.cosecha].filter(Boolean).join(" · "),
              bodega: wine.bodega || "",
              codigoBarra: variant?.codigoBarra || wine.codigoBarra || "",
              qty: addCount,
              unitPrice: getEffectivePosPrice(wine, variant, priceTier),
              stockAvailable: wine.cantidad,
              imageUrl: variant
                ? getWineVariantImage(variant, getDisplayImage(wine))
                : getDisplayImage(wine),
            });
          }
        }
      }
      cartRef.current = nextCart;
      setCart(nextCart);
      return;
    }

    // Remove |delta| combo sets from matching loose lines
    const removeSets = Math.abs(delta);
    const nextCart = cartRef.current.map((c) => ({ ...c }));
    for (const comp of comps) {
      let toRemove = Math.max(1, Math.round(comp.qty)) * removeSets;
      for (const line of nextCart) {
        if (toRemove <= 0) break;
        if (line.explicitComboId || line.isBonus || line.manualDiscountLocked) continue;
        if (line.wineId !== comp.wineId) continue;
        if (comp.variantId && line.variantId !== comp.variantId) continue;
        if (line.qty <= 0) continue;
        const take = Math.min(line.qty, toRemove);
        line.qty -= take;
        toRemove -= take;
      }
    }
    const filtered = nextCart.filter((c) => c.qty > 0);
    cartRef.current = filtered;
    setCart(filtered);
  };

  const updateCartUnitPrice = (key: string, nextPrice: number) => {
    const clean = Math.max(0, Math.round(nextPrice || 0));
    setCart((prev) =>
      prev.map((c) => (c.key === key ? { ...c, unitPrice: clean } : c))
    );
  };

  const toggleCartLineDiscount = (key: string) => {
    setCart((prev) =>
      prev.map((c) => {
        if (c.key !== key) return c;
        const nextOpen = !c.discountOpen;
        return {
          ...c,
          discountOpen: nextOpen,
          discountType: c.discountType ?? "percent",
        };
      })
    );
  };

  const updateCartLineDiscount = (
    key: string,
    discountType: PosItemDiscountType,
    rawVal: string
  ) => {
    const parsed = Math.max(0, Number(rawVal) || 0);
    setCart((prev) =>
      prev.map((c) => {
        if (c.key !== key) return c;
        const nextVal =
          rawVal === ""
            ? 0
            : discountType === "percent"
              ? Math.min(100, Math.round(parsed * 100) / 100)
              : Math.round(parsed);
        return {
          ...c,
          discountType,
          discountValue: nextVal,
          manualDiscountLocked: nextVal > 0,
        };
      })
    );
  };

  const clearCartLineDiscount = (key: string) => {
    setCart((prev) =>
      prev.map((c) =>
        c.key === key
          ? {
              ...c,
              discountType: undefined,
              discountValue: undefined,
              discountOpen: false,
              manualDiscountLocked: false,
            }
          : c
      )
    );
  };

  const removeCartLine = (key: string) => {
    setCart((prev) => prev.filter((c) => c.key !== key));
  };

  const handleHoldCurrentOrder = () => {
    if (cart.length === 0) return;
    const held: HeldPosOrder = {
      id: `hold_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label:
        customerName.trim() ||
        `Venta en espera (${cart.reduce((a, c) => a + c.qty, 0)} art.)`,
      createdAt: new Date().toISOString(),
      customerId: customerId || undefined,
      customerName: customerName.trim(),
      items: cart,
    };
    const next = [held, ...heldOrders];
    setHeldOrders(next);
    saveHeldOrders(next);
    setCart([]);
    setCustomerId("");
    setCustomerName("");
    setAdjMode("none");
    setAdjValue("");
    setAdjLabel("");
    setCashTenderedStr("");
    setPaymentRef("");
    showTimedNotice("ok", `Venta guardada en espera: ${held.label}`);
  };

  const handleResumeHeldOrder = (order: HeldPosOrder) => {
    if (cart.length > 0) {
      // Save active cart automatically before switching
      const autoHold: HeldPosOrder = {
        id: `hold_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label: customerName.trim() || "Ticket anterior",
        createdAt: new Date().toISOString(),
        customerId: customerId || undefined,
        customerName: customerName.trim(),
        items: cart,
      };
      const updated = [autoHold, ...heldOrders.filter((h) => h.id !== order.id)];
      setHeldOrders(updated);
      saveHeldOrders(updated);
    } else {
      const updated = heldOrders.filter((h) => h.id !== order.id);
      setHeldOrders(updated);
      saveHeldOrders(updated);
    }
    setCart(order.items);
    setCustomerId(order.customerId || "");
    setCustomerName(order.customerName);
    setShowHeldDrawer(false);
    showTimedNotice("ok", `Retomaste «${order.label}»`);
  };

  const handleDeleteHeldOrder = (orderId: string) => {
    const next = heldOrders.filter((h) => h.id !== orderId);
    setHeldOrders(next);
    saveHeldOrders(next);
  };

  // Print receipt helper (auto-reconnects paired Web Serial ESC/POS printer, network printer or AFIP bridge)
  const handlePrintSaleReceipt = useCallback(
    async (sale: PosSale, overrideTemplate?: PosTicketTemplate) => {
      const tpl = overrideTemplate ?? ticketTemplate;

      // 1. If AFIP Fiscal Bridge is configured
      if (
        printerPrefs.fiscalMode === "afip_fiscal_bridge" &&
        printerPrefs.fiscalBridgeUrl.trim()
      ) {
        try {
          const payload = buildAfipFiscalTicketPayload(sale, tpl, printerPrefs);
          const res = await sendAfipFiscalTicket(
            printerPrefs.fiscalBridgeUrl,
            payload
          );
          showTimedNotice(
            "ok",
            `Ticket Fiscal ${res.fiscalNumber ? `#${res.fiscalNumber}` : ""} emitido en controlador AFIP.`
          );
          return;
        } catch (err) {
          showTimedNotice(
            "warn",
            `Error controlador fiscal (${err instanceof Error ? err.message : "sin conexión"}). Continuando con comprobante del sistema.`
          );
        }
      }

      // 2. If Network / IP printer is configured (ideal for Safari & network printers)
      if (
        printerPrefs.connectionType === "network" &&
        printerPrefs.networkEndpoint.trim()
      ) {
        try {
          await printReceiptToNetworkEndpoint(
            printerPrefs.networkEndpoint,
            sale,
            tpl,
            printerPrefs.networkTimeoutMs
          );
          showTimedNotice(
            "ok",
            `Ticket ${formatTicketNumber(sale.ticketNumber)} enviado por Red/IP (${tpl.paperWidthMm}mm).`
          );
          return;
        } catch (err) {
          showTimedNotice(
            "warn",
            `Error en impresora de red (${err instanceof Error ? err.message : "error"}). Enviando a impresora del sistema.`
          );
        }
      }

      // 3. Direct Web Serial ESC/POS printer (Chrome / Edge)
      let activePort = serialPrinterPort;
      if (!activePort && isWebSerialSupported()) {
        activePort = await reconnectSerialPrinter(true);
      }

      if (activePort) {
        try {
          await printEscPosReceiptToSerial(activePort, sale, tpl);
          showTimedNotice(
            "ok",
            `Ticket ${formatTicketNumber(sale.ticketNumber)} enviado automáticamente a ESC/POS (${serialPrinterLabel || `${tpl.paperWidthMm}mm`}).`
          );
          return;
        } catch (err) {
          showTimedNotice(
            "warn",
            `${err instanceof Error ? err.message : "Error USB/Serie"} · Enviando a impresora del sistema.`
          );
        }
      }

      // 4. Default / System OS Driver (prints directly, or silent in Chrome with --kiosk-printing)
      onTriggerSystemPrint(sale, tpl);
    },
    [
      onTriggerSystemPrint,
      printerPrefs,
      reconnectSerialPrinter,
      serialPrinterLabel,
      serialPrinterPort,
      showTimedNotice,
      ticketTemplate,
    ]
  );

  // Commit sale
  const handleFinalizeSale = async (shouldPrintAfter: boolean) => {
    if (!canSubmitSale) return;

    // Compute live stock consumption for non-pre-deducted inventory lines (Caja POS permits selling at 0 or negative stock)
    const winesMap = new Map(wines.map((w) => [w.id, w]));
    const soldQtyByWine = computeCartComponentConsumption(
      evalResult.lines.filter(
        (l) => !l.skipStockDecrement && !l.wineId.startsWith("custom_")
      )
    );

    setProcessingSale(true);

    const nowIso = new Date().toISOString();
    const saleItems: PosSaleItem[] = evalResult.lines.map((ev) => {
      const attachDiscount = !ev.isCombo
        ? Boolean(ev.discountType) && ev.discountAmount > 0
        : Boolean(ev.manualDiscountLocked) &&
          Boolean(ev.discountType) &&
          ev.discountAmount > 0;
      return {
        wineId: ev.wineId,
        variantId: ev.variantId,
        nombre: ev.nombre,
        variantLabel: ev.variantLabel,
        codigoBarra: ev.codigoBarra,
        qty: ev.qty,
        unitPrice: ev.unitPrice,
        ...(attachDiscount
          ? {
              discountType: ev.discountType,
              discountValue: ev.discountValue,
              discountAmount: ev.discountAmount,
            }
          : {}),
        ...(ev.promoId ? { promoId: ev.promoId } : {}),
        ...(ev.promoName ? { promoName: ev.promoName } : {}),
        ...(ev.promoType ? { promoType: ev.promoType } : {}),
        ...(ev.comboComponents && ev.comboComponents.length > 0
          ? { comboComponents: ev.comboComponents }
          : {}),
        lineTotal: ev.lineTotal,
      };
    });

    // Build payment splits
    const finalPayments: PosPaymentSplit[] =
      paymentMethod === "Mixto"
        ? splits
            .filter((s) => s.amount > 0)
            .map((s) => ({
              method: s.method,
              amount: Math.round(s.amount),
              reference: s.reference.trim(),
            }))
        : [
            {
              method: paymentMethod,
              amount: total,
              reference: paymentRef.trim(),
            },
          ];

    const stockUpdates: PosStockDecrementUpdate[] = [];
    for (const [wineId, soldQty] of soldQtyByWine.entries()) {
      const targetWine = winesMap.get(wineId);
      if (!targetWine) continue;
      const nextCantidad = Math.max(-100_000, Math.round(targetWine.cantidad - soldQty));
      stockUpdates.push({
        wineId,
        nextCantidad,
        nextOutOfStock: nextCantidad <= 0 ? true : Boolean(targetWine.outOfStock),
        delta: -soldQty,
      });
    }

    const ticketNumber = Math.max(1, ticketTemplate.nextTicketNumber || 1);
    const defaultAdjLabel =
      adjustmentAmount < 0
        ? adjUnit === "percent"
          ? `Dto. ${adjValue}%`
          : "Descuento"
        : adjustmentAmount > 0
          ? adjUnit === "percent"
            ? `Recargo ${adjValue}%`
            : "Recargo"
          : "";

    const resolvedCustomerId =
      customerId ||
      customers.find(
        (c) =>
          c.name.trim().toLowerCase() === customerName.trim().toLowerCase() &&
          customerName.trim() !== ""
      )?.id ||
      "";

    const newSale: PosSale = {
      id: `pos_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      ticketNumber,
      ...(resolvedCustomerId ? { customerId: resolvedCustomerId } : {}),
      customerName: customerName.trim(),
      notes: saleNotes.trim(),
      items: saleItems,
      subtotal,
      adjustmentAmount,
      adjustmentLabel: adjLabel.trim() || defaultAdjLabel,
      total,
      paymentMethod,
      payments: finalPayments,
      cashTendered: paymentMethod === "Efectivo" ? cashTendered : null,
      changeDue: paymentMethod === "Efectivo" ? changeDue : null,
      stockUpdated:
        stockUpdates.length > 0 || Boolean(activeWebOrder?.stockAlreadyDeducted),
      priceTier,
      ...(operatorUid ? { soldByUid: operatorUid } : {}),
      ...(operatorName ? { soldByName: operatorName } : {}),
      ...(operatorRole ? { soldByRole: operatorRole } : {}),
      status: "completed",
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    try {
      await onCompleteSale(newSale, stockUpdates);
      playPosBeep("sale");

      if (activeWebOrder) {
        const billed = activeWebOrder;
        setActiveWebOrder(null);
        void onWebOrderBilled?.(
          billed.id,
          newSale.id,
          billed.stockAlreadyDeducted || stockUpdates.length > 0
        ).catch(() => undefined);
      }

      if (activeQuote) {
        const billedQuote = activeQuote;
        setActiveQuote(null);
        void onQuoteBilled?.(
          billedQuote.id,
          newSale.id,
          newSale.ticketNumber
        ).catch(() => undefined);
      }

      // Advance ticket number in config
      void onSaveTicketTemplate({
        ...ticketTemplate,
        nextTicketNumber: ticketNumber + 1,
      }).catch(() => undefined);

      // Refresh local cash shift fallback if not controlled
      if (!isControlledShift) {
        setLocalActiveCashShift(loadActiveShift(tenantUid));
      }

      // Reset cart & form
      setCart([]);
      setIsBonusMode(false);
      setCustomerId("");
      setCustomerName("");
      setSaleNotes("");
      setAdjMode("none");
      setAdjValue("");
      setAdjLabel("");
      setCashTenderedStr("");
      setPaymentRef("");
      setSplits([
        { method: "Efectivo", amount: 0, reference: "" },
        { method: "Transferencia", amount: 0, reference: "" },
      ]);

      setPostSaleReceipt(newSale);
      if (shouldPrintAfter) {
        void handlePrintSaleReceipt(newSale);
      }
    } catch (err) {
      playPosBeep("err");
      showTimedNotice(
        "err",
        err instanceof Error
          ? err.message
          : "No se pudo registrar la venta. Revisá tu conexión e intentá de nuevo."
      );
    } finally {
      setProcessingSale(false);
    }
  };

  // Quick cash suggestions
  const cashSuggestions = useMemo(() => {
    if (total <= 0) return [];
    const candidates = new Set<number>([total]);
    const round1k = Math.ceil(total / 1000) * 1000;
    const round5k = Math.ceil(total / 5000) * 5000;
    const round10k = Math.ceil(total / 10000) * 10000;
    const round20k = Math.ceil(total / 20000) * 20000;
    [round1k, round5k, round10k, round20k].forEach((v) => {
      if (v > total) candidates.add(v);
    });
    return Array.from(candidates).sort((a, b) => a - b).slice(0, 4);
  }, [total]);

  // Today's confirmed sales total respecting active ledgerMode (Fiscal / No Fiscal / Combinado)
  const todaySalesTotal = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    ).getTime();
    let sum = 0;
    if (ledgerMode === "non_fiscal" || ledgerMode === "combined") {
      for (const s of sales) {
        if (
          s.status !== "voided" &&
          new Date(s.createdAt).getTime() >= startOfToday
        ) {
          sum += s.total;
        }
      }
    }
    if (ledgerMode === "fiscal" || ledgerMode === "combined") {
      for (const inv of arcaInvoices) {
        if (
          inv.status === "authorized" &&
          new Date(inv.createdAt).getTime() >= startOfToday
        ) {
          sum += inv.isCreditNote ? -inv.total : inv.total;
        }
      }
    }
    return sum;
  }, [arcaInvoices, ledgerMode, sales]);

  const handlePrintArcaThermal = useCallback(
    async (invoice: ArcaInvoiceRecord) => {
      const tpl = ticketTemplate;
      if (
        printerPrefs.connectionType === "network" &&
        printerPrefs.networkEndpoint.trim()
      ) {
        try {
          await printArcaReceiptToNetworkEndpoint(
            printerPrefs.networkEndpoint,
            invoice,
            arcaConfig,
            tpl,
            printerPrefs.networkTimeoutMs
          );
          showTimedNotice(
            "ok",
            `Comprobante AFIP ${invoice.cbteLetra} ${invoice.cbteFormatted} enviado por Red/IP.`
          );
          return;
        } catch (err) {
          showTimedNotice(
            "warn",
            `No se pudo imprimir en red (${err instanceof Error ? err.message : "error"}). Probá descarga PDF/PNG.`
          );
          return;
        }
      }
      let activePort = serialPrinterPort;
      if (!activePort && isWebSerialSupported()) {
        activePort = await reconnectSerialPrinter(true);
      }
      if (activePort) {
        try {
          await printArcaEscPosReceiptToSerial(activePort, invoice, arcaConfig, tpl);
          showTimedNotice(
            "ok",
            `Comprobante AFIP ${invoice.cbteLetra} ${invoice.cbteFormatted} enviado a impresora ESC/POS.`
          );
          return;
        } catch (err) {
          showTimedNotice(
            "warn",
            `Error al imprimir por USB/Serie (${err instanceof Error ? err.message : "error"}).`
          );
          return;
        }
      }
      showTimedNotice(
        "warn",
        "No hay impresora térmica USB/Red conectada. Podés descargar el ticket térmico PDF 80mm o factura A4."
      );
    },
    [
      arcaConfig,
      printerPrefs,
      reconnectSerialPrinter,
      serialPrinterPort,
      showTimedNotice,
      ticketTemplate,
    ]
  );

  const handleArcaModalResetCart = useCallback(() => {
    if (activeWebOrder) {
      const billed = activeWebOrder;
      setActiveWebOrder(null);
      void onWebOrderBilled?.(
        billed.id,
        "arca_billed",
        billed.stockAlreadyDeducted || true
      ).catch(() => undefined);
    }
    if (activeQuote) {
      const billedQuote = activeQuote;
      setActiveQuote(null);
      void onQuoteBilled?.(billedQuote.id, "arca_billed", 0).catch(() => undefined);
    }
    setCart([]);
    setIsBonusMode(false);
    setCustomerId("");
    setCustomerName("");
    setSaleNotes("");
    setAdjMode("none");
    setAdjValue("");
    setAdjLabel("");
    setCashTenderedStr("");
    setPaymentRef("");
    setSplits([
      { method: "Efectivo", amount: 0, reference: "" },
      { method: "Transferencia", amount: 0, reference: "" },
    ]);
  }, [activeQuote, activeWebOrder, onQuoteBilled, onWebOrderBilled]);

  const handleAddCustomItem = (e: React.FormEvent) => {
    e.preventDefault();
    const name = customItemName.trim();
    const price = Math.max(0, Math.round(Number(customItemPrice) || 0));
    const qty = Math.max(1, Math.round(Number(customItemQty) || 1));
    if (!name) return;

    const key = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setCart((prev) => [
      ...prev,
      {
        key,
        wineId: key,
        variantId: "",
        nombre: name,
        variantLabel: "Ítem libre",
        codigoBarra: "",
        qty,
        unitPrice: price,
        stockAvailable: null,
        imageUrl: "",
      },
    ]);
    setCustomItemName("");
    setCustomItemPrice("");
    setCustomItemQty("1");
    setShowCustomItemModal(false);
    playPosBeep("ok");
  };

  const handleCopyAlias = async () => {
    if (!ticketTemplate.transferAlias.trim()) return;
    try {
      await navigator.clipboard.writeText(ticketTemplate.transferAlias.trim());
      setAliasCopied(true);
      window.setTimeout(() => setAliasCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  // PC Keyboard shortcuts: F2 Focus Search, F4 Customer, F8 Hold/Resume, F9 Factura AFIP, F12 Ticket No Fiscal, Esc Close Modals
  const pcShortcutsRef = useRef({
    hasOpenModal: false,
    canSubmitSale: false,
    canOpenArca: false,
    autoPrintOnConfirm: true,
    hasCart: false,
    hasHeld: false,
    showCustomerEditor: false,
    finalizeSale: (_print: boolean) => {},
    openArcaCheckout: () => {},
    holdOrder: () => {},
  });

  pcShortcutsRef.current = {
    hasOpenModal:
      hardwareModalTab !== null ||
      showCameraScanner ||
      postSaleReceipt !== null ||
      showCustomItemModal ||
      showArcaCheckoutModal ||
      showCashShiftModal ||
      globalBarcodePrompt !== null ||
      variantPickerWine !== null,
    canSubmitSale,
    canOpenArca: cart.length > 0 && !processingSale && canUseArca && canIssueArca,
    autoPrintOnConfirm,
    hasCart: cart.length > 0,
    hasHeld: heldOrders.length > 0,
    showCustomerEditor,
    finalizeSale: (shouldPrint: boolean) => {
      void handleFinalizeSale(shouldPrint);
    },
    openArcaCheckout: () => {
      setShowArcaCheckoutModal(true);
    },
    holdOrder: handleHoldCurrentOrder,
  };

  useEffect(() => {
    const onShortcutKeyDown = (e: KeyboardEvent) => {
      const st = pcShortcutsRef.current;

      if (e.key === "Escape") {
        if (globalBarcodePrompt !== null) setGlobalBarcodePrompt(null);
        else if (variantPickerWine !== null) setVariantPickerWine(null);
        else if (showCustomItemModal) setShowCustomItemModal(false);
        else if (showArcaCheckoutModal) setShowArcaCheckoutModal(false);
        else if (showCashShiftModal) setShowCashShiftModal(false);
        else if (hardwareModalTab !== null) setHardwareModalTab(null);
        else if (showCameraScanner) setShowCameraScanner(false);
        else if (postSaleReceipt !== null) setPostSaleReceipt(null);
        else if (st.showCustomerEditor) setShowCustomerEditor(false);
        return;
      }

      if (st.hasOpenModal) return;

      if (e.key === "F2") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === "F4") {
        e.preventDefault();
        setShowCustomerEditor(true);
        window.requestAnimationFrame(() => {
          customerInputRef.current?.focus();
          customerInputRef.current?.select();
        });
      } else if (e.key === "F8") {
        e.preventDefault();
        if (st.hasCart) {
          st.holdOrder();
        } else if (st.hasHeld) {
          setShowHeldDrawer((v) => !v);
        }
      } else if (e.key === "F9") {
        e.preventDefault();
        if (st.canOpenArca) {
          st.openArcaCheckout();
        }
      } else if (e.key === "F12") {
        e.preventDefault();
        if (st.canSubmitSale) {
          st.finalizeSale(st.autoPrintOnConfirm);
        }
      }
    };

    window.addEventListener("keydown", onShortcutKeyDown);
    return () => window.removeEventListener("keydown", onShortcutKeyDown);
  }, [
    globalBarcodePrompt,
    hardwareModalTab,
    postSaleReceipt,
    showArcaCheckoutModal,
    showCameraScanner,
    showCashShiftModal,
    showCustomItemModal,
    variantPickerWine,
  ]);

  const normalizedWaPhone = useMemo(
    () => normalizeWhatsAppPhone(waPhoneInput),
    [waPhoneInput]
  );

  const whatsappDirectHref = useMemo(() => {
    if (!postSaleReceipt || normalizedWaPhone.length < 8) return "";
    const caption = buildWhatsAppCaption(postSaleReceipt, ticketTemplate);
    return `https://wa.me/${normalizedWaPhone}?text=${encodeURIComponent(caption)}`;
  }, [normalizedWaPhone, postSaleReceipt, ticketTemplate]);

  const handleGetReceiptBlob = useCallback(
    async (sale: PosSale, fmt: "png" | "pdf"): Promise<Blob> => {
      if (preRenderedReceipt && preRenderedReceipt.saleId === sale.id) {
        if (fmt === "png" && preRenderedReceipt.pngBlob) {
          return preRenderedReceipt.pngBlob;
        }
        if (fmt === "pdf" && preRenderedReceipt.pdfBlob) {
          return preRenderedReceipt.pdfBlob;
        }
      }
      if (fmt === "pdf") {
        return generateReceiptPdfBlob(sale, ticketTemplate);
      }
      return generateReceiptPngBlob(sale, ticketTemplate);
    },
    [preRenderedReceipt, ticketTemplate]
  );

  const handleDownloadReceiptFile = useCallback(
    async (sale: PosSale, fmt: "png" | "pdf") => {
      const blob = await handleGetReceiptBlob(sale, fmt);
      const filename = buildReceiptFileName(sale, fmt);
      triggerBlobDownload(blob, filename);
      setWaFeedback({
        type: "ok",
        text: `Descargado ${filename}.`,
      });
    },
    [handleGetReceiptBlob]
  );

  const handlePrepareWhatsAppSend = useCallback(
    (sale: PosSale, fmt: "png" | "pdf") => {
      const filename = buildReceiptFileName(sale, fmt);
      if (fmt === "pdf") {
        const pdfBlob =
          preRenderedReceipt?.saleId === sale.id && preRenderedReceipt.pdfBlob
            ? preRenderedReceipt.pdfBlob
            : generateReceiptPdfBlob(sale, ticketTemplate);
        triggerBlobDownload(pdfBlob, filename);
        setWaFeedback({
          type: "ok",
          text: `PDF descargado (${filename}). Adjuntalo en el chat de WhatsApp que se abrió.`,
        });
        return;
      }

      if (preRenderedReceipt?.saleId === sale.id && preRenderedReceipt.pngBlob) {
        const pngBlob = preRenderedReceipt.pngBlob;
        triggerBlobDownload(pngBlob, filename);
        void copyPngBlobToClipboard(pngBlob).then((copied) => {
          setWaFeedback({
            type: "ok",
            text: copied
              ? "Imagen copiada y descargada. En WhatsApp tocá Ctrl+V (Pegar) o adjuntá el archivo."
              : `Imagen descargada (${filename}). Adjuntala en el chat de WhatsApp.`,
          });
        });
        return;
      }

      void generateReceiptPngBlob(sale, ticketTemplate).then((pngBlob) => {
        triggerBlobDownload(pngBlob, filename);
        void copyPngBlobToClipboard(pngBlob).then((copied) => {
          setWaFeedback({
            type: "ok",
            text: copied
              ? "Imagen copiada y descargada. En WhatsApp tocá Ctrl+V (Pegar) o adjuntá el archivo."
              : `Imagen descargada (${filename}). Adjuntala en el chat de WhatsApp.`,
          });
        });
      });
    },
    [preRenderedReceipt, ticketTemplate]
  );

  const handleNativeShareFile = useCallback(
    async (sale: PosSale, fmt: "png" | "pdf") => {
      try {
        const blob = await handleGetReceiptBlob(sale, fmt);
        const filename = buildReceiptFileName(sale, fmt);
        const mime = fmt === "pdf" ? "application/pdf" : "image/png";
        const file = new File([blob], filename, { type: mime });
        if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: `Comprobante ${formatTicketNumber(sale.ticketNumber)}`,
            text: buildWhatsAppCaption(sale, ticketTemplate),
          });
          setWaFeedback({ type: "ok", text: "Comprobante compartido." });
        } else {
          await handleDownloadReceiptFile(sale, fmt);
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        setWaFeedback({
          type: "warn",
          text: "Tu dispositivo no permite adjuntar directo desde el navegador; descargalo y adjuntalo.",
        });
      }
    },
    [handleDownloadReceiptFile, handleGetReceiptBlob, ticketTemplate]
  );

  const latestCompletedSale = useMemo(
    () => sales.find((s) => s.status !== "voided") ?? sales[0] ?? null,
    [sales]
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Top POS Workspace & Hardware Context Bar */}
      <div className="bg-white lg:bg-[#f5f3f0] border border-[#E6DFD5] rounded-2xl lg:rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
        <div className="min-w-0 flex flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2 lg:hidden">
            <h1 className="text-xl font-semibold text-[#171412]">
              Caja / Punto de Venta
            </h1>
            <span className="text-xs font-mono tabular-nums text-[#6E655F]">
              · Ticket próximo {formatTicketNumber(ticketTemplate.nextTicketNumber)}
            </span>
          </div>

          <div className="text-xs text-[#6E655F] font-mono flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1.5 text-[#1E6B43] font-medium">
              <ScanBarcode className="w-4 h-4 shrink-0" />
              <span>Lector HID USB Activo</span>
            </span>
            <span>·</span>
            <span className="hidden sm:inline">Buffer listo</span>
            <span className="hidden sm:inline">·</span>
            <span
              className={
                serialPrinterPort || printerPrefs.systemPrinterName.trim()
                  ? "text-[#1E6B43] font-semibold"
                  : ""
              }
            >
              {serialPrinterPort
                ? `Impresora ESC/POS: ${serialPrinterLabel}`
                : printerPrefs.systemPrinterName.trim()
                  ? `Impresora ${ticketTemplate.paperWidthMm}mm: ${printerPrefs.systemPrinterName.trim()}`
                  : `Impresora ESC/POS ${ticketTemplate.paperWidthMm}mm: LISTA`}
            </span>
            {serialScannerPort && (
              <>
                <span>·</span>
                <span className="text-[#1E6B43] font-semibold">
                  Escáner Serie conectado
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isMobileViewport && (
            <div className="hidden xl:flex items-center gap-1.5 font-mono text-[11px] text-[#6E655F] mr-1">
              <kbd className="px-1.5 py-0.5 bg-white border border-[#E6DFD5] rounded text-[#171412]">
                F2
              </kbd>
              <span>Buscar</span>
              <kbd className="ml-1.5 px-1.5 py-0.5 bg-white border border-[#E6DFD5] rounded text-[#171412]">
                F4
              </kbd>
              <span>Cliente</span>
              <kbd className="ml-1.5 px-1.5 py-0.5 bg-white border border-[#E6DFD5] rounded text-[#171412]">
                F8
              </kbd>
              <span>Pausar</span>
              <kbd className="ml-1.5 px-1.5 py-0.5 bg-emerald-50 border border-emerald-300 rounded text-emerald-800 font-semibold">
                F9
              </kbd>
              <span>AFIP</span>
              <kbd className="ml-1.5 px-1.5 py-0.5 bg-white border border-[#E6DFD5] rounded text-[#171412] font-semibold">
                F12
              </kbd>
              <span>Ticket</span>
            </div>
          )}

          <div
            role="group"
            aria-label="Tipo de lista de precios"
            className="inline-flex items-center p-0.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] lg:bg-white shrink-0"
          >
            <button
              type="button"
              onClick={() => handleTogglePriceTier("retail")}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                priceTier === "retail"
                  ? "bg-[#7A1C2E] text-white shadow-2xs"
                  : "text-[#6E655F] hover:text-[#171412]"
              }`}
            >
              Minorista
            </button>
            <button
              type="button"
              onClick={() => handleTogglePriceTier("wholesale")}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold transition-colors ${
                priceTier === "wholesale"
                  ? "bg-[#171412] text-white shadow-2xs"
                  : "text-[#6E655F] hover:text-[#171412]"
              }`}
            >
              Mayorista
            </button>
          </div>

          <button
            type="button"
            onClick={() => setIsBonusMode((prev) => !prev)}
            aria-pressed={isBonusMode}
            className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
              isBonusMode
                ? "bg-[#1E6B43] border-[#1E6B43] text-white shadow-xs"
                : "border-[#E6DFD5] bg-[#FAF8F5] lg:bg-white text-[#171412] hover:bg-[#F2EEE8]"
            }`}
          >
            {isBonusMode && <Check className="w-3.5 h-3.5" />}
            <span>{isBonusMode ? "Bonificación Activa" : "Bonificar"}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const lastSale = sales.find((s) => s.status !== "voided");
              if (!lastSale || lastSale.items.length === 0) {
                showTimedNotice("warn", "No hay ventas previas registradas para repetir.");
                return;
              }
              const nextCart: PosCartLine[] = lastSale.items.map((item, idx) => {
                const itemIsBonus =
                  item.unitPrice === 0 &&
                  item.variantLabel.toLowerCase().includes("bonificad");
                return {
                  key: `${item.wineId}${item.variantId ? `__${item.variantId}` : ""}${itemIsBonus ? "__bonus" : ""}__repeat_${idx}`,
                  wineId: item.wineId,
                  variantId: item.variantId || "",
                  nombre: item.nombre,
                  variantLabel: item.variantLabel,
                  codigoBarra: item.codigoBarra || "",
                  qty: item.qty,
                  unitPrice: item.unitPrice,
                  discountType: item.discountType,
                  discountValue: item.discountValue,
                  stockAvailable: null,
                  imageUrl: "",
                  explicitComboId: item.promoId,
                  comboComponents: item.comboComponents,
                  ...(itemIsBonus ? { isBonus: true, manualDiscountLocked: true } : {}),
                };
              });
              setCart(nextCart);
              setCustomerName(lastSale.customerName || "Cliente");
              showTimedNotice("ok", `Último pedido cargado en caja (Venta #${lastSale.ticketNumber}) con ${nextCart.length} ítems.`);
            }}
            title="Cargar rápidamente los ítems de la última venta realizada"
            className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] lg:bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Repeat className="w-3.5 h-3.5 text-[#1E6B43]" />
            <span>Último pedido</span>
          </button>

          <button
            type="button"
            onClick={() => onGoToSales?.()}
            title="Ver registro completo en Ventas"
            className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] lg:bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <History className="w-3.5 h-3.5 text-[#7A1C2E]" />
            <span>Ventas del día:</span>
            <span className="font-mono tabular-nums text-[#7A1C2E]">
              {formatARS(todaySalesTotal)}
            </span>
          </button>

          {/* Control de Caja y Arqueo (Aislado por Libro Fiscal / No Fiscal) */}
          {activeCashShift ? (
            <button
              type="button"
              onClick={() => setShowCashShiftModal(true)}
              title={
                effectiveCashShiftScope === "fiscal"
                  ? "Control de Caja Fiscal ARCA"
                  : "Control de Caja y Arqueo del Turno Abierto"
              }
              className="min-h-[38px] px-3 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-900 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <Banknote className="w-3.5 h-3.5 text-emerald-700" />
              <span>
                {effectiveCashShiftScope === "fiscal" ? "Caja Fiscal:" : "Turno Abierto:"}
              </span>
              <span className="font-mono tabular-nums text-emerald-800">
                {formatARS(activeCashShiftLiveExpected)}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowCashShiftModal(true)}
              title="Abrir turno o realizar arqueo de caja (Opcional)"
              className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] lg:bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#57534E] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Banknote className="w-3.5 h-3.5 text-[#8C7E72]" />
              <span>
                {effectiveCashShiftScope === "fiscal" ? "Caja Fiscal" : "Caja y Arqueo"}
              </span>
              <span className="text-[10px] bg-[#EBE5DF] text-[#78716C] px-1.5 py-0.5 rounded font-medium">
                Opcional
              </span>
            </button>
          )}

          {heldOrders.length > 0 && (
            <button
              type="button"
              onClick={() => setShowHeldDrawer((v) => !v)}
              className="min-h-[38px] px-3 rounded-xl border border-[#F59E0B]/50 bg-[#FFFBEB] hover:bg-[#FEF3C7] text-xs font-semibold text-[#92400E] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>En espera ({heldOrders.length})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setHardwareModalTab("scanner")}
            className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-medium text-[#171412] inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <ScanBarcode className="w-3.5 h-3.5 text-[#7A1C2E]" />
            <span className="hidden sm:inline">Escáner</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setHardwareModalTab(
                printerPrefs.fiscalMode === "afip_fiscal_bridge"
                  ? "fiscal"
                  : printerPrefs.connectionType === "network"
                    ? "network"
                    : "usb"
              )
            }
            title={
              serialPrinterPort
                ? `Ticketera USB conectada: ${serialPrinterLabel || `${ticketTemplate.paperWidthMm}mm`}`
                : printerPrefs.fiscalMode === "afip_fiscal_bridge"
                  ? `Controlador Fiscal AFIP (${printerPrefs.fiscalBrand.toUpperCase()})`
                  : printerPrefs.connectionType === "network"
                    ? `Impresora de red: ${printerPrefs.networkEndpoint}`
                    : `Impresora ${ticketTemplate.paperWidthMm}mm del sistema`
            }
            className={`min-h-[38px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              serialPrinterPort
                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                : printerPrefs.connectionType === "network"
                  ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1E40AF]"
                  : printerPrefs.fiscalMode === "afip_fiscal_bridge"
                    ? "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
                    : "border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-[#171412]"
            }`}
          >
            {serialPrinterPort ? (
              <>
                <span className="w-2 h-2 rounded-full bg-[#10B981]" />
                <Usb className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">USB Listo ({ticketTemplate.paperWidthMm}mm)</span>
              </>
            ) : printerPrefs.connectionType === "network" ? (
              <>
                <span className="w-2 h-2 rounded-full bg-[#3B82F6]" />
                <Printer className="w-3.5 h-3.5 text-[#2563EB]" />
                <span className="hidden sm:inline">Red / IP ({ticketTemplate.paperWidthMm}mm)</span>
              </>
            ) : printerPrefs.fiscalMode === "afip_fiscal_bridge" ? (
              <>
                <span className="w-2 h-2 rounded-full bg-[#F59E0B]" />
                <Printer className="w-3.5 h-3.5 text-[#D97706]" />
                <span className="hidden sm:inline">Fiscal AFIP ({printerPrefs.fiscalBrand.toUpperCase()})</span>
              </>
            ) : (
              <>
                <Printer className="w-3.5 h-3.5 text-[#7A1C2E]" />
                <span className="hidden sm:inline">Impresora {ticketTemplate.paperWidthMm}mm</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setHardwareModalTab("ticket")}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#171412] text-white text-xs font-semibold hover:bg-[#2F2A27] inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Editar Ticket</span>
          </button>
        </div>
      </div>

      {/* Non-intrusive floating feedback toast (never blocks POS clicks or shifts layout) */}
      {posNotice && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 right-4 z-40 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
        >
          <div
            className={`pointer-events-auto rounded-xl border px-3.5 py-2.5 text-xs font-medium flex items-start justify-between gap-2.5 shadow-md ${
              posNotice.type === "ok"
                ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
                : posNotice.type === "warn"
                  ? "bg-[#FFFBEB] border-[#F59E0B]/55 text-[#92400E]"
                  : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
            }`}
          >
            <span className="flex items-start gap-2 leading-snug">
              {posNotice.type === "ok" ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{posNotice.text}</span>
            </span>
            <button
              type="button"
              onClick={() => setPosNotice(null)}
              aria-label="Cerrar aviso"
              className="p-0.5 rounded hover:bg-black/5 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Held Orders Bar */}
      {showHeldDrawer && heldOrders.length > 0 && (
        <div className="bg-white border border-[#F59E0B]/45 rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#171412]">
              Ventas pausadas en espera ({heldOrders.length})
            </h2>
            <button
              type="button"
              onClick={() => setShowHeldDrawer(false)}
              className="text-xs text-[#6E655F] hover:text-[#171412]"
            >
              Ocultar
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {heldOrders.map((order) => {
              const orderTotal = order.items.reduce(
                (a, c) =>
                  a +
                  computePosItemLineTotals(
                    c.qty,
                    c.unitPrice,
                    c.discountType,
                    c.discountValue
                  ).netTotal,
                0
              );
              return (
                <div
                  key={order.id}
                  className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#171412] truncate">
                      {order.label}
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-[#6E655F]">
                      {order.items.reduce((a, c) => a + c.qty, 0)} art. ·{" "}
                      {formatARS(orderTotal)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleResumeHeldOrder(order)}
                      className="min-h-[34px] px-2.5 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1"
                    >
                      <Play className="w-3 h-3" />
                      <span>Retomar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteHeldOrder(order.id)}
                      aria-label={`Descartar ${order.label}`}
                      className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E6DFD5] bg-white text-[#B91C1C] flex items-center justify-center hover:bg-[#FEF2F2]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Split Workspace: Catalog Left + Ticket/Checkout Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        {/* ============================================== */}
        {/* LEFT PANE (~60% desktop): Catalog & Quick Add  */}
        {/* ============================================== */}
        <section className="lg:col-span-7 flex flex-col gap-4">
          {/* Search, Camera Scan, Free Item & Category Filter Card */}
          <div className="bg-white border border-[#E6DFD5] rounded-2xl lg:rounded-xl p-3.5 lg:p-4 flex flex-col gap-3 shadow-2xs">
            <form onSubmit={handleSearchSubmit} className="flex flex-wrap sm:flex-nowrap gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="pos-search-input"
                  ref={searchInputRef}
                  type="text"
                  autoFocus
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar vino, bodega, código de barra o cepa (F2)..."
                  aria-label="Buscar producto o escanear código de barras"
                  className="w-full min-h-[44px] pl-9 pr-16 rounded-xl border border-[#E6DFD5] bg-[#fbf9f6] text-sm text-[#171412] placeholder:text-[#6E655F] focus:outline-none focus:border-[#7A1C2E] focus:bg-white shadow-inner"
                />
                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {search && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearch("");
                        searchInputRef.current?.focus();
                      }}
                      aria-label="Limpiar búsqueda"
                      className="min-h-[30px] min-w-[30px] rounded-lg flex items-center justify-center text-[#6E655F] hover:text-[#171412]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  <kbd className="hidden lg:inline-flex font-mono text-[11px] text-[#6E655F] bg-[#efeeeb] px-1.5 py-0.5 rounded">
                    F2
                  </kbd>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowCameraScanner(true)}
                title={
                  isNativeBarcodeDetectorSupported()
                    ? "Abrir escáner con cámara"
                    : "Ingresar o leer código"
                }
                className="min-h-[44px] px-3.5 rounded-xl bg-[#efeeeb] lg:hover:bg-[#e4e2df] sm:bg-[#7A1C2E] sm:lg:bg-[#efeeeb] text-[#171412] sm:text-white sm:lg:text-[#171412] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Camera className="w-4 h-4" />
                <span className="hidden sm:inline">Lector Cámara</span>
                <span className="sm:hidden">Cámara</span>
              </button>

              <button
                type="button"
                onClick={() => setShowCustomItemModal(true)}
                title="Añadir producto genérico o no inventariado"
                className="min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#F2EEE8] hover:bg-[#efeeeb] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Plus className="w-4 h-4 text-[#7A1C2E]" />
                <span>Ítem libre</span>
              </button>
            </form>

            {/* Category Quick Filters + Best-seller Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-0.5">
                {posCategoryTabs.map((cat) => {
                  const active = categoryFilter === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`min-h-[32px] px-3 rounded-lg text-xs whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? "bg-[#7A1C2E] text-white font-semibold shadow-2xs"
                          : "bg-[#fbf9f6] hover:bg-[#F2EEE8] text-[#6E655F] hover:text-[#171412] font-medium"
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() =>
                  setCatalogSort((prev) =>
                    prev === "best_sellers" ? "catalog" : "best_sellers"
                  )
                }
                title="Alternar orden entre más vendidos primero y orden del inventario"
                className="min-h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#fbf9f6] hover:bg-[#F2EEE8] text-[11px] font-medium text-[#171412] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {catalogSort === "best_sellers" ? (
                  <>
                    <TrendingUp className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>
                      {hasAnyBestSellers ? "Más vendidos primero" : "Más vendidos"}
                    </span>
                  </>
                ) : (
                  <>
                    <ArrowUpDown className="w-3.5 h-3.5 text-[#6E655F]" />
                    <span>Orden inventario</span>
                  </>
                )}
              </button>
            </div>

            {/* Hierarchical Region & Sub-Zone Filters */}
            {categoryFilter !== "Combos" && (
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 pt-0.5">
                <div className="relative flex items-center">
                  <MapPin className="w-3.5 h-3.5 text-[#7A1C2E] absolute left-2.5 pointer-events-none" />
                  <select
                    value={regionFilter}
                    onChange={(e) => {
                      const nextRegion = e.target.value;
                      setRegionFilter(nextRegion);
                      if (nextRegion !== "all" && zoneFilter !== "all") {
                        const validInRegion = (
                          posRegionCatalog.zonesByRegion[nextRegion] ?? []
                        ).some(
                          (z) => makeZoneFilterValue(z.regionKey, z.key) === zoneFilter
                        );
                        if (!validInRegion) setZoneFilter("all");
                      }
                    }}
                    aria-label="Filtrar por región o provincia"
                    className={`w-full min-h-[36px] pl-8 pr-3 rounded-lg border text-xs font-medium tabular-nums transition-colors ${
                      regionFilter !== "all"
                        ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.05] text-[#7A1C2E]"
                        : "border-[#E6DFD5] bg-[#fbf9f6] text-[#171412]"
                    }`}
                  >
                    <option value="all">
                      {posRegionCatalog.regions.length > 0
                        ? "Región: Todas"
                        : "Región: Sin regiones cargadas"}
                    </option>
                    {posRegionCatalog.regions.map((r) => (
                      <option key={r.key} value={r.key}>
                        {r.label} ({r.count})
                      </option>
                    ))}
                  </select>
                </div>

                <select
                  value={zoneFilter}
                  disabled={posAvailableZones.length === 0}
                  onChange={(e) => setZoneFilter(e.target.value)}
                  aria-label="Filtrar por zona o subregión específica"
                  className={`w-full min-h-[36px] px-3 rounded-lg border text-xs font-medium tabular-nums transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                    zoneFilter !== "all"
                      ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.05] text-[#7A1C2E]"
                      : "border-[#E6DFD5] bg-[#fbf9f6] text-[#171412]"
                  }`}
                >
                  <option value="all">
                    {posAvailableZones.length === 0
                      ? regionFilter === "all"
                        ? "Zona específica: Sin subzonas"
                        : "Sin subzonas en esta región"
                      : regionFilter === "all"
                        ? "Zona específica: Todas"
                        : "Todas las zonas de la región"}
                  </option>
                  {posAvailableZones.map((z) => {
                    const val = makeZoneFilterValue(z.regionKey, z.key);
                    return (
                      <option key={val} value={val}>
                        {regionFilter === "all"
                          ? `${z.label} · ${z.regionLabel} (${z.count})`
                          : `${z.label} (${z.count})`}
                      </option>
                    );
                  })}
                </select>

                {hasRegionOrZoneFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setRegionFilter("all");
                      setZoneFilter("all");
                    }}
                    className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-semibold text-[#7A1C2E] whitespace-nowrap shrink-0"
                  >
                    Limpiar zona
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Product & Combos Grid */}
          {filteredCatalog.length === 0 &&
          (categoryFilter !== "Combos" ? !(hasSearchQuery && filteredCombos.length > 0) : filteredCombos.length === 0) ? (
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 text-center flex flex-col items-center gap-2.5">
              <Wine className="w-7 h-7 text-[#C8B9AA]" />
              <p className="text-sm font-semibold text-[#171412]">
                No hay productos que coincidan con «
                {search || activeRegionFilterLabel || categoryFilter}»
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                {(search || categoryFilter !== "Todos" || hasRegionOrZoneFilter) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setCategoryFilter("Todos");
                      setRegionFilter("all");
                      setZoneFilter("all");
                    }}
                    className="min-h-[38px] px-3.5 rounded-xl border border-[#E6DFD5] text-xs font-medium text-[#171412] hover:bg-[#FAF8F5]"
                  >
                    Ver todo el catálogo
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setCustomItemName(search.trim());
                    setShowCustomItemModal(true);
                  }}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F]"
                >
                  + Cobrar como ítem libre
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {/* Combos section when "Combos" tab is active or search matches combos */}
              {filteredCombos.length > 0 &&
                (categoryFilter === "Combos" || hasSearchQuery) && (
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                      <div className="flex items-center gap-2">
                        <Tag className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                        <h2 className="font-editorial text-xl lg:text-2xl font-bold text-[#171412] tracking-tight">
                          Combos promocionales
                        </h2>
                      </div>
                      <span className="font-mono text-[11px] text-[#6E655F] tabular-nums">
                        {filteredCombos.length} combo(s)
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {filteredCombos.map((combo) => {
                        const baseAvail = getComboStockAvailability(
                          combo.comboComponents,
                          stockMap
                        );
                        const remAvail = getRemainingMaxCombosForCart(
                          combo.comboComponents,
                          stockMap,
                          cartConsumption
                        );
                        const isComboOut = baseAvail.outOfStock || baseAvail.availableCombos <= 0;
                        const isComboCap = !isComboOut && remAvail.maxAddable <= 0;
                        const regularSum = combo.comboComponents.reduce((acc, c) => {
                          const p =
                            (c.variantId
                              ? unitPriceLookup.get(`${c.wineId}::${c.variantId}`)
                              : undefined) ??
                            unitPriceLookup.get(c.wineId) ??
                            0;
                          return acc + p * Math.max(1, c.qty);
                        }, 0);
                        const comboSavings = Math.max(0, regularSum - combo.comboPrice);
                        const comboImg = combo.imageDataUrl || combo.imageUrl || "";

                        return (
                          <div
                            key={combo.id}
                            className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 transition-all ${
                              isComboOut
                                ? "border-[#F59E0B]/45 bg-[#FFFBEB]/60 opacity-85"
                                : "border-[#E6DFD5] bg-white hover:border-[#7A1C2E]/60 hover:shadow-md"
                            }`}
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <div className="w-12 h-14 rounded-lg border border-[#E6DFD5] bg-[#f5f3f0] overflow-hidden shrink-0 flex items-center justify-center">
                                {comboImg ? (
                                  <img
                                    src={comboImg}
                                    alt={combo.name}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <Tag className="w-5 h-5 text-[#7A1C2E]" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-[#171412] leading-tight line-clamp-2">
                                  {combo.name}
                                </p>
                                <p className="text-[11px] text-[#6E655F] mt-1 leading-snug line-clamp-2">
                                  {combo.comboComponents
                                    .map((c) => `${c.qty}x ${c.nombre}`)
                                    .join(" + ")}
                                </p>
                                <p
                                  className={`text-[11px] font-medium mt-1 tabular-nums ${
                                    isComboOut
                                      ? "text-[#92400E]"
                                      : isComboCap
                                        ? "text-[#B45309]"
                                        : "text-[#1E6B43]"
                                  }`}
                                >
                                  {isComboOut
                                    ? `Sin stock${baseAvail.limitingComponentName ? ` (${baseAvail.limitingComponentName})` : ""}`
                                    : `${remAvail.maxAddable} combos disp.`}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center justify-between pt-2 border-t border-[#F2EEE8] gap-2">
                              <div className="flex flex-col min-w-0 font-mono tabular-nums">
                                {comboSavings > 0 && (
                                  <span className="text-[10px] text-[#6E655F] line-through leading-none">
                                    {formatARS(regularSum)}
                                  </span>
                                )}
                                <span className="text-base font-bold text-[#7A1C2E] leading-tight">
                                  {formatARS(combo.comboPrice)}
                                </span>
                                {comboSavings > 0 && (
                                  <span className="text-[10px] font-sans font-semibold text-[#1E6B43]">
                                    Ahorro {formatARS(comboSavings)}
                                  </span>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() => addComboToCart(combo)}
                                className={`h-9 px-3 rounded-lg flex items-center justify-center gap-1 text-xs font-semibold transition-all shrink-0 whitespace-nowrap active:scale-95 ${
                                  isComboOut || isComboCap
                                    ? "bg-[#FFFBEB] border border-[#F59E0B]/60 text-[#92400E] hover:bg-[#FEF3C7]"
                                    : "bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white shadow-sm"
                                }`}
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>{isComboOut ? "Combo (Sin stock)" : "Combo"}</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              {categoryFilter !== "Combos" && filteredCatalog.length > 0 && (
                <>
                  {/* Section Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                    <div className="flex items-center gap-2">
                      <Star className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                      <h2 className="font-editorial text-xl lg:text-2xl font-bold text-[#171412] tracking-tight">
                        {hasSearchQuery
                          ? `Resultados para «${search.trim()}»`
                          : hasRegionOrZoneFilter
                            ? `Origen: ${activeRegionFilterLabel}`
                            : "Más consumidos en mostrador"}
                      </h2>
                    </div>
                    <span className="font-mono text-[11px] text-[#6E655F] tabular-nums">
                      {!hasSearchQuery && !hasRegionOrZoneFilter
                        ? `Sugerencias en reposo · ${displayedCatalog.length} producto(s)`
                        : `${filteredCatalog.length} resultado(s)`}
                    </span>
                  </div>

                  {/* Responsive Cards: Compact row on mobile, 3-col PC bottle cards on lg+ */}
                  <div
                    className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 lg:gap-3 ${
                      hasSearchQuery || hasRegionOrZoneFilter
                        ? "max-h-[64vh] overflow-y-auto pr-0.5"
                        : ""
                    }`}
                  >
                    {displayedCatalog.map((wine) => {
                      const img = getDisplayImage(wine);
                      const hasVariants = Boolean(wine.variants && wine.variants.length > 0);
                      const isOut = Boolean(wine.outOfStock) || wine.cantidad <= 0;
                      const inCartForWine = cartConsumption.get(wine.id) ?? 0;
                      const remainingForCard = Math.max(0, Math.round(wine.cantidad) - inCartForWine);
                      const isAtCardStockLimit = !isOut && remainingForCard <= 0;
                      const soldCount = salesCountByWineId.get(wine.id) ?? 0;
                      const isLowStock = !isOut && wine.cantidad <= 4;
                      const hasActivePrice =
                        priceTier === "wholesale"
                          ? wine.precioMayorista != null || wine.precio !== null
                          : wine.precio !== null;
                      const displayPrice = getEffectivePosPrice(wine, undefined, priceTier);
                      const usesWholesalePrice =
                        priceTier === "wholesale" && wine.precioMayorista != null;
                      const winePromos = getPromotionsAffectingWine(
                        activePosPromos,
                        wine,
                        "pos"
                      );

                      return (
                        <div
                          key={wine.id}
                          className={`group rounded-2xl lg:rounded-xl border p-3 flex items-center lg:flex-col lg:items-stretch lg:justify-between gap-3 transition-all ${
                            isOut
                              ? "border-[#F59E0B]/55 bg-[#FFFBEB]/45 hover:border-[#7A1C2E]/60 hover:shadow-md"
                              : "border-[#E6DFD5] bg-white hover:border-[#7A1C2E]/60 hover:shadow-md"
                          }`}
                        >
                          {/* Top / Main clickable block */}
                          <button
                            type="button"
                            onClick={() =>
                              hasVariants
                                ? setVariantPickerWine(wine)
                                : addItemToCart(wine)
                            }
                            className="flex-1 min-w-0 flex items-center lg:items-start gap-3 text-left"
                          >
                            <div
                              className={`w-12 h-14 lg:w-14 lg:h-20 rounded-lg border border-[#E6DFD5] bg-[#f5f3f0] overflow-hidden shrink-0 flex items-center justify-center ${
                                isOut ? "opacity-60 grayscale-[25%]" : ""
                              }`}
                            >
                              {img ? (
                                <img
                                  src={img}
                                  alt={wine.nombre}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover lg:group-hover:scale-105 transition-transform duration-300"
                                />
                              ) : (
                                <Wine className="w-5 h-5 text-[#C8B9AA]" />
                              )}
                            </div>

                            <div className="min-w-0 flex-1 flex flex-col">
                              {wine.bodega && (
                                <span className="hidden lg:block text-[11px] text-[#6E655F] truncate">
                                  {wine.bodega}
                                </span>
                              )}
                              <p className="text-sm font-semibold text-[#171412] leading-tight line-clamp-1 lg:line-clamp-2">
                                {wine.nombre}
                              </p>
                              <p className="lg:hidden text-[11px] text-[#6E655F] truncate">
                                {[wine.bodega, wine.varietal, wine.cosecha, wine.region]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                              {/* Desktop Zero-Pill Metadata */}
                              <div className="hidden lg:flex flex-wrap items-center gap-x-1 text-[11px] text-[#6E655F] mt-1 truncate">
                                {wine.varietal && <span>{wine.varietal}</span>}
                                {wine.varietal && wine.cosecha && <span>·</span>}
                                {wine.cosecha && <span>{wine.cosecha}</span>}
                                {wine.region && (wine.varietal || wine.cosecha) && <span>·</span>}
                                {wine.region && <span>{wine.region}</span>}
                                {(wine.varietal || wine.cosecha || wine.region) && <span>·</span>}
                                <span
                                  className={`font-medium ${
                                    isOut
                                      ? "text-[#92400E]"
                                      : isLowStock
                                        ? "text-[#B45309]"
                                        : "text-[#1E6B43]"
                                  }`}
                                >
                                  {wine.cantidad < 0
                                    ? `Sin stock (${wine.cantidad})`
                                    : isOut
                                      ? "Sin stock"
                                      : `${wine.cantidad} disp.`}
                                </span>
                              </div>
                              {winePromos.length > 0 && (
                                <p className="text-[11px] font-medium text-[#1E6B43] truncate mt-0.5">
                                  Promo: {formatPromoRuleShortLabel(winePromos[0])}
                                  {winePromos.length > 1 ? ` (+${winePromos.length - 1})` : ""}
                                </p>
                              )}
                              {/* Mobile Price/Stock Row */}
                              <div className="flex lg:hidden flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11px] font-mono tabular-nums">
                                <span className="font-semibold text-[#7A1C2E]">
                                  {hasActivePrice ? formatARS(displayPrice) : "Sin precio"}
                                </span>
                                {usesWholesalePrice && (
                                  <span className="text-[10px] font-sans font-semibold text-[#171412]">
                                    · May.
                                  </span>
                                )}
                                <span className={isOut ? "text-[#92400E] font-semibold" : "text-[#6E655F]"}>
                                  ·{" "}
                                  {wine.cantidad < 0
                                    ? `Sin stock (${wine.cantidad})`
                                    : isOut
                                      ? "Sin stock"
                                      : `${wine.cantidad} bot.`}
                                </span>
                                {soldCount > 0 && (
                                  <span className="text-[#1E6B43] font-semibold">
                                    · {soldCount} vend.
                                  </span>
                                )}
                                {hasVariants && (
                                  <span className="text-[#7A1C2E] font-sans font-medium">
                                    · {wine.variants!.length} cepas
                                  </span>
                                )}
                              </div>
                              {/* Desktop extra metadata: sold count / barcode / variants */}
                              {(soldCount > 0 || hasVariants || wine.codigoBarra || wine.codigoBarraCaja) && (
                                <div className="hidden lg:flex flex-wrap items-center gap-x-1.5 mt-1 text-[10px] font-mono text-[#6E655F] truncate">
                                  {soldCount > 0 && (
                                    <span className="text-[#1E6B43] font-semibold">
                                      {soldCount} vend.
                                    </span>
                                  )}
                                  {hasVariants && (
                                    <span className="text-[#7A1C2E] font-sans font-semibold">
                                      {soldCount > 0 ? "· " : ""}
                                      {wine.variants!.length} cepas
                                    </span>
                                  )}
                                  {wine.codigoBarra && (
                                    <span className="truncate">
                                      {soldCount > 0 || hasVariants ? "· " : ""}
                                      {wine.codigoBarra}
                                    </span>
                                  )}
                                  {wine.codigoBarraCaja && (
                                    <span className="truncate text-[#7A1C2E]">
                                      {soldCount > 0 || hasVariants || wine.codigoBarra ? "· " : ""}
                                      Caja x{wine.unidadesPorCaja || 6}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </button>

                      {/* Mobile Action Stack */}
                      <div className="flex lg:hidden flex-col gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            hasVariants
                              ? setVariantPickerWine(wine)
                              : addItemToCart(wine)
                          }
                          aria-label={
                            isOut
                              ? `Agregar ${wine.nombre} (sin stock)`
                              : `Agregar ${wine.nombre} al ticket`
                          }
                          className={`min-h-[38px] min-w-[38px] px-2.5 rounded-xl flex items-center justify-center gap-1 text-xs font-semibold ${
                            isOut || isAtCardStockLimit
                              ? "bg-[#FFFBEB] border border-[#F59E0B]/60 text-[#92400E] hover:bg-[#FEF3C7]"
                              : "bg-[#7A1C2E] text-white hover:bg-[#9E2A3F]"
                          }`}
                        >
                          <Plus className="w-4 h-4" />
                          {isOut ? (
                            <span className="hidden sm:inline">Sin stock</span>
                          ) : (
                            hasVariants && <span className="hidden sm:inline">Elegir</span>
                          )}
                        </button>
                        {onOpenWineDetail && !wine.codigoBarra && !wine.codigoBarraCaja && (
                          <button
                            type="button"
                            onClick={() => onOpenWineDetail(wine)}
                            title="Asignar código de barras en la ficha"
                            className="min-h-[26px] px-1.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-[10px] text-[#6E655F] hover:text-[#171412]"
                          >
                            + Cód.
                          </button>
                        )}
                      </div>

                      {/* Desktop Price + Burgundy Add CTA Footer */}
                      <div className="hidden lg:flex items-center justify-between pt-2 border-t border-[#F2EEE8] gap-2">
                        <div className="flex flex-col min-w-0">
                          <span className="font-mono tabular-nums text-lg font-bold text-[#7A1C2E] leading-none">
                            {hasActivePrice ? formatARS(displayPrice) : "Sin precio"}
                          </span>
                          {usesWholesalePrice && (
                            <span className="text-[10px] font-medium text-[#171412] mt-0.5">
                              Precio mayorista
                            </span>
                          )}
                          {onOpenWineDetail && !wine.codigoBarra && !wine.codigoBarraCaja && (
                            <button
                              type="button"
                              onClick={() => onOpenWineDetail(wine)}
                              className="text-left text-[10px] text-[#6E655F] hover:text-[#7A1C2E] mt-1 underline-offset-2 hover:underline"
                            >
                              + Asignar cód.
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            hasVariants
                              ? setVariantPickerWine(wine)
                              : addItemToCart(wine)
                          }
                          title={
                            isOut
                              ? "Sin stock (permitido vender en Caja POS)"
                              : isAtCardStockLimit
                                ? "Superará el stock disponible (permitido en Caja POS)"
                                : hasVariants
                                  ? "Elegir cepa / subproducto"
                                  : "Sumar al ticket"
                          }
                          aria-label={
                            isOut
                              ? `Agregar ${wine.nombre} (sin stock)`
                              : `Agregar ${wine.nombre} al ticket`
                          }
                          className={`h-9 min-w-[36px] px-2.5 rounded-lg flex items-center justify-center gap-1 text-xs font-semibold transition-all shrink-0 active:scale-95 ${
                            isOut || isAtCardStockLimit
                              ? "bg-[#FFFBEB] border border-[#F59E0B]/60 text-[#92400E] hover:bg-[#FEF3C7]"
                              : "bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white shadow-sm"
                          }`}
                        >
                          <Plus className="w-4 h-4" />
                          {isOut ? (
                            <span>Sin stock</span>
                          ) : isAtCardStockLimit ? (
                            <span>+ Neg.</span>
                          ) : (
                            hasVariants && <span>Elegir</span>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              </>
              )}
            </div>
          )}

          {/* PC Quick Access: Last Scanned Barcode History Strip */}
          <div className="hidden lg:flex bg-[#f5f3f0] border border-[#E6DFD5]/80 px-4 py-3 rounded-xl items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <History className="w-5 h-5 text-[#6E655F] shrink-0" />
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-semibold text-[#171412]">
                  Último código escaneado
                </span>
                <span className="font-mono text-[11px] text-[#6E655F] truncate">
                  {lastScannedLog ? (
                    <>
                      <span
                        className={
                          lastScannedLog.found
                            ? "text-[#1E6B43] font-semibold"
                            : "text-[#B91C1C] font-semibold"
                        }
                      >
                        [{lastScannedLog.at}] {lastScannedLog.code}
                      </span>
                      {" · "}
                      {lastScannedLog.label}
                    </>
                  ) : (
                    "Listo para recibir lecturas de lector HID USB/Bluetooth o cámara (F2)"
                  )}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setHardwareModalTab("scanner")}
              className="px-3 py-1.5 bg-white hover:bg-[#F2EEE8] border border-[#E6DFD5] text-xs font-medium rounded-lg text-[#6E655F] hover:text-[#171412] transition-colors shrink-0"
            >
              Config. Escáner
            </button>
          </div>
        </section>

        {/* ============================================== */}
        {/* RIGHT PANE (~40% desktop): Live Ticket & Checkout */}
        {/* ============================================== */}
        <section className="lg:col-span-5 bg-white border border-[#E6DFD5] rounded-2xl lg:rounded-xl shadow-md overflow-hidden flex flex-col lg:sticky lg:top-20">
          {/* Ticket Header */}
          <div className="p-4 bg-[#f5f3f0] border-b border-[#E6DFD5]/80 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                <h2 className="font-editorial text-2xl font-bold text-[#171412] tracking-tight leading-none">
                  Ticket {formatTicketNumber(ticketTemplate.nextTicketNumber)}
                </h2>
                <span className="font-mono text-[11px] text-[#6E655F] bg-[#fbf9f6] border border-[#E6DFD5] px-2 py-0.5 rounded">
                  {cart.length > 0 ? "Activo" : "En espera"}
                </span>
                {priceTier === "wholesale" && (
                  <span className="text-[11px] font-semibold text-white bg-[#171412] px-2 py-0.5 rounded">
                    Mayorista
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {(cart.length > 0 || heldOrders.length > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (cart.length > 0) handleHoldCurrentOrder();
                      else setShowHeldDrawer((v) => !v);
                    }}
                    title="Pausar ticket en espera (F8)"
                    className="min-h-[34px] px-2.5 bg-white hover:bg-[#efeeeb] border border-[#E6DFD5] text-[#171412] rounded-lg text-xs font-medium inline-flex items-center gap-1.5 shadow-2xs transition-colors"
                  >
                    <PauseCircle className="w-3.5 h-3.5 text-[#B45309]" />
                    <span>Pausar</span>
                    {heldOrders.length > 0 && (
                      <span className="px-1.5 py-0.2 bg-[#7A1C2E] text-white font-mono text-[10px] rounded-full">
                        {heldOrders.length}
                      </span>
                    )}
                  </button>
                )}

                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setCart([]);
                      setActiveWebOrder(null);
                      setActiveQuote(null);
                      setIsBonusMode(false);
                    }}
                    title="Vaciar ticket actual"
                    aria-label="Vaciar ticket actual"
                    className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E6DFD5] bg-white text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center justify-center transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {activeWebOrder && (
              <div className="rounded-lg bg-[#7A1C2E]/10 border border-[#7A1C2E]/30 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-[#7A1C2E] truncate">
                    Facturando Pedido Web · {activeWebOrder.customerName}
                  </p>
                  <p className="text-[11px] text-[#564243] truncate">
                    {activeWebOrder.deliveryLabel}
                    {activeWebOrder.stockAlreadyDeducted
                      ? " · Stock ya descontado al confirmar"
                      : " · Descontará stock al cobrar"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveWebOrder(null)}
                  title="Desvincular pedido web de este ticket"
                  aria-label="Desvincular pedido web"
                  className="p-1 rounded text-[#7A1C2E] hover:bg-[#7A1C2E]/10 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {activeQuote && (
              <div className="rounded-lg bg-sky-50 border border-sky-200 px-3 py-2 flex flex-col gap-1.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-sky-900 truncate">
                      Facturando Presupuesto {formatQuoteNumber(activeQuote.quoteNumber)} ·{" "}
                      {activeQuote.customerName}
                    </p>
                    <p className="text-[11px] text-sky-800/85 truncate">
                      Válido hasta {formatIsoDateAr(activeQuote.validUntil)} · Descontará stock al cobrar
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveQuote(null)}
                    title="Desvincular presupuesto de este ticket"
                    aria-label="Desvincular presupuesto"
                    className="p-1 rounded text-sky-800 hover:bg-sky-100 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {quotePriceChangesCount > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-sky-200/80">
                    <span className="text-[11px] font-medium text-amber-900">
                      {quotePriceChangesCount}{" "}
                      {quotePriceChangesCount === 1
                        ? "artículo cambió de precio desde el presupuesto"
                        : "artículos cambiaron de precio desde el presupuesto"}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handleApplyQuotePriceMode(!activeQuote.usingCurrentPrices)
                      }
                      className="px-2.5 py-1 rounded-md bg-white border border-sky-300 text-[11px] font-semibold text-sky-900 hover:bg-sky-100"
                    >
                      {activeQuote.usingCurrentPrices
                        ? "Mantener precio del presupuesto"
                        : "Actualizar a precios vigentes"}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Customer Selector Bar (F4) */}
            <div className="bg-[#fbf9f6] border border-[#E6DFD5]/80 px-3 py-2 rounded-lg flex items-center justify-between gap-2">
              {showCustomerEditor ? (
                <div className="flex flex-col gap-1.5 flex-1">
                  <div className="flex items-center gap-2 flex-1">
                    <User className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                    <input
                      ref={customerInputRef}
                      type="text"
                      maxLength={120}
                      value={customerName}
                      onChange={(e) => {
                        setCustomerName(e.target.value);
                        setCustomerId("");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          setShowCustomerEditor(false);
                        }
                      }}
                      placeholder="Nombre / Razón social del cliente..."
                      aria-label="Nombre del cliente"
                      className="flex-1 min-h-[32px] px-2.5 rounded-md border border-[#7A1C2E]/40 bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCustomerEditor(false)}
                      className="min-h-[32px] px-2.5 rounded-md bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F]"
                    >
                      Listo
                    </button>
                  </div>
                  {customers.length > 0 && (
                    <select
                      value={customerId}
                      onChange={(e) => {
                        const cid = e.target.value;
                        setCustomerId(cid);
                        const found = customers.find((c) => c.id === cid);
                        if (found) setCustomerName(found.name);
                      }}
                      aria-label="Elegir cliente registrado"
                      className="min-h-[30px] px-2 rounded-md border border-[#E6DFD5] bg-white text-[11px] text-[#171412]"
                    >
                      <option value="">-- Elegir cliente registrado ({customers.length}) --</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.phone ? `(${c.phone})` : ""}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <User className="w-4 h-4 text-[#6E655F] shrink-0" />
                    <div className="flex flex-col min-w-0">
                      <span className="text-xs font-semibold text-[#171412] truncate">
                        {customerName.trim() || "Cliente Mostrador"}
                      </span>
                      <span className="text-[11px] text-[#6E655F] truncate">
                        {evalResult.lines.length === 0
                          ? "Consumidor Final · Ticket no fiscal"
                          : `${evalResult.lines.reduce((a, c) => a + c.qty, 0)} unidad(es) en ${evalResult.lines.length} línea(s)`}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCustomerEditor(true);
                      window.requestAnimationFrame(() => {
                        customerInputRef.current?.focus();
                        customerInputRef.current?.select();
                      });
                    }}
                    className="text-xs font-semibold text-[#7A1C2E] hover:text-[#9E2A3F] inline-flex items-center gap-1 shrink-0"
                  >
                    <span>Cambiar (F4)</span>
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Cart Items */}
          {evalResult.lines.length === 0 ? (
            <div className="p-8 text-center flex flex-col items-center gap-2 text-[#6E655F]">
              <ScanBarcode className="w-8 h-8 text-[#C8B9AA]" />
              <p className="text-xs font-medium text-[#171412]">
                Escaneá o tocá un producto para empezar
              </p>
              <p className="text-[11px]">
                Podés disparar con tu escáner de códigos en cualquier momento.
              </p>
            </div>
          ) : (
            <div className="p-4 flex flex-col gap-2.5 max-h-[360px] overflow-y-auto">
              {evalResult.lines.map((ev) => {
                const primaryKey = ev.sourceKeys[0];
                const rawLine = !ev.isAutoCombo
                  ? cart.find((c) => c.key === primaryKey)
                  : undefined;

                const hasLineDiscount = ev.discountAmount > 0;
                const activeDiscountType: PosItemDiscountType =
                  ev.discountType ?? "percent";
                const discountChipText = ev.manualDiscountLocked && hasLineDiscount
                  ? activeDiscountType === "percent"
                    ? `${ev.discountValue ?? 0}% desc`
                    : `-${formatARS(ev.discountAmount)}`
                  : ev.promoName && hasLineDiscount
                    ? "Cambiar"
                    : "+ Desc.";

                const liveWine =
                  !ev.isCombo &&
                  !ev.skipStockDecrement &&
                  !ev.wineId.startsWith("custom_")
                    ? winesById.get(ev.wineId)
                    : undefined;
                const totalParentQtyInCart = liveWine
                  ? cartConsumption.get(ev.wineId) ?? 0
                  : 0;
                const comboMaxAddable =
                  ev.isCombo && !ev.skipStockDecrement && ev.comboComponents
                    ? getRemainingMaxCombosForCart(
                        ev.comboComponents,
                        stockMap,
                        cartConsumption
                      ).maxAddable
                    : 9999;

                const isLineAtStockCap = ev.isCombo
                  ? !ev.skipStockDecrement && comboMaxAddable <= 0
                  : Boolean(
                      liveWine &&
                        (Boolean(liveWine.outOfStock) ||
                          liveWine.cantidad <= 0 ||
                          totalParentQtyInCart >= Math.max(0, Math.round(liveWine.cantidad)))
                    );

                const isBonusLine = Boolean(ev.isBonus || rawLine?.isBonus);
                const displayVariantLabel = isBonusLine
                  ? ev.variantLabel
                      .replace(/\s*·?\s*(?:🎁\s*)?Bonificaci[oó]n(?:\s*\(Sin cargo\))?/gi, "")
                      .replace(/\s*·?\s*Bonificado$/i, "")
                      .trim()
                  : ev.variantLabel;
                const grossCompare = ev.isCombo
                  ? ev.regularUnitPrice * ev.qty
                  : ev.unitPrice * ev.qty;
                const showStrikethrough = grossCompare > ev.lineTotal;

                return (
                  <div
                    key={ev.key}
                    className={`p-3 border rounded-lg flex flex-col gap-2 shadow-2xs ${
                      isBonusLine
                        ? "bg-[#F2FBF6] border-[#A7F3D0]"
                        : ev.isCombo
                          ? "bg-[#FAF6F0] border-[#7A1C2E]/30"
                          : "bg-[#fbf9f6] border-[#E6DFD5]/80"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h4 className="text-xs sm:text-sm font-semibold text-[#171412] leading-snug truncate">
                            {ev.nombre}
                          </h4>
                          {isBonusLine && (
                            <span className="px-1.5 py-0.5 rounded bg-[#1E6B43]/15 text-[#1E6B43] text-[10px] font-bold uppercase tracking-wide shrink-0">
                              Bonificado
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#6E655F] truncate mt-0.5">
                          <span>Cant: {ev.qty}</span>
                          <span className="mx-1">·</span>
                          <span>
                            {isBonusLine ? "Bonificado ($0)" : `Unit: ${formatARS(ev.unitPrice)}`}
                          </span>
                          {ev.isCombo && (
                            <>
                              <span className="mx-1">·</span>
                              <span className="text-[#7A1C2E] font-semibold">
                                {ev.isAutoCombo ? "Combo automático" : "Combo"}
                              </span>
                            </>
                          )}
                          {liveWine && (
                            <>
                              <span className="mx-1">·</span>
                              <span
                                className={
                                  Boolean(liveWine.outOfStock) ||
                                  liveWine.cantidad <= 0 ||
                                  totalParentQtyInCart > liveWine.cantidad
                                    ? "text-[#92400E] font-semibold"
                                    : ""
                                }
                              >
                                {Boolean(liveWine.outOfStock) || liveWine.cantidad <= 0
                                  ? `Sin stock (quedará ${Math.round(liveWine.cantidad - totalParentQtyInCart)})`
                                  : totalParentQtyInCart > liveWine.cantidad
                                    ? `Stock: ${liveWine.cantidad} (quedará ${Math.round(liveWine.cantidad - totalParentQtyInCart)})`
                                    : `Stock: ${liveWine.cantidad}`}
                              </span>
                            </>
                          )}
                          {!ev.isCombo && displayVariantLabel && (
                            <>
                              <span className="mx-1">·</span>
                              <span>{displayVariantLabel}</span>
                            </>
                          )}
                          {hasLineDiscount && (
                            <>
                              <span className="mx-1">·</span>
                              <span className="text-[#1E6B43] font-medium">
                                {!ev.manualDiscountLocked && ev.promoName
                                  ? `Promo ${ev.promoName} (-${formatARS(ev.discountAmount)})`
                                  : `Desc. (-${formatARS(ev.discountAmount)})`}
                              </span>
                            </>
                          )}
                        </div>

                        {ev.isCombo && ev.comboComponents && ev.comboComponents.length > 0 && (
                          <div className="mt-1 flex flex-col gap-0.5 text-[11px] text-[#564243]">
                            {ev.comboComponents.map((comp, cIdx) => (
                              <span key={`${ev.key}_c_${cIdx}`} className="truncate">
                                - {comp.qty * ev.qty}x {comp.nombre}
                                {comp.variantLabel ? ` (${comp.variantLabel})` : ""}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="text-right font-mono tabular-nums flex flex-col items-end shrink-0">
                        {showStrikethrough && (
                          <span className="text-[10px] text-[#6E655F] line-through leading-none mb-0.5">
                            {formatARS(grossCompare)}
                          </span>
                        )}
                        <span
                          className={`text-xs sm:text-sm font-bold ${
                            isBonusLine ? "text-[#1E6B43]" : "text-[#171412]"
                          }`}
                        >
                          {formatARS(ev.lineTotal)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <div className="flex items-center gap-1 bg-[#efeeeb] rounded-md p-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            ev.isAutoCombo
                              ? adjustAutoComboQty(ev, -1)
                              : updateCartQty(primaryKey, -1)
                          }
                          aria-label="Restar unidad"
                          className="w-7 h-7 rounded bg-transparent hover:bg-white text-[#171412] flex items-center justify-center transition-colors"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-7 text-center font-mono tabular-nums text-xs font-semibold">
                          {ev.qty}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            ev.isAutoCombo
                              ? adjustAutoComboQty(ev, 1)
                              : updateCartQty(primaryKey, 1)
                          }
                          aria-label="Sumar unidad"
                          title={
                            isLineAtStockCap
                              ? "Supera el stock actual (se descontará a saldo negativo en Caja POS)"
                              : "Sumar unidad"
                          }
                          className="w-7 h-7 rounded bg-transparent hover:bg-white text-[#171412] flex items-center justify-center transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {isBonusLine ? (
                        <span className="text-[11px] font-semibold text-[#1E6B43]">
                          Bonificado · $0
                        </span>
                      ) : !ev.isAutoCombo && rawLine ? (
                        <div className="flex items-center gap-1">
                          <span className="text-[11px] text-[#6E655F] font-mono">$</span>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={rawLine.unitPrice}
                            aria-label={`Precio unitario de ${ev.nombre}`}
                            onChange={(e) =>
                              updateCartUnitPrice(primaryKey, Number(e.target.value))
                            }
                            className="w-20 min-h-[30px] px-2 rounded-md border border-[#E6DFD5] bg-white text-right font-mono tabular-nums text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                          />
                        </div>
                      ) : (
                        <span className="text-[11px] font-medium text-[#1E6B43]">
                          Ahorro aplicado
                        </span>
                      )}

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isBonusLine && !ev.isAutoCombo && rawLine && (
                          <button
                            type="button"
                            onClick={() => toggleCartLineDiscount(primaryKey)}
                            aria-label={`Descuento individual para ${ev.nombre}`}
                            aria-expanded={Boolean(rawLine.discountOpen)}
                            className={`min-h-[28px] px-2 rounded text-[11px] font-mono tabular-nums font-semibold transition-colors whitespace-nowrap ${
                              rawLine.manualDiscountLocked && hasLineDiscount
                                ? "bg-[#ECFDF5] text-[#1E6B43] border border-[#A7F3D0]"
                                : rawLine.discountOpen
                                  ? "bg-[#7A1C2E]/10 text-[#7A1C2E] border border-[#7A1C2E]/40"
                                  : "bg-[#efeeeb] text-[#6E655F] hover:text-[#7A1C2E] hover:bg-[#F2EEE8]"
                            }`}
                          >
                            {discountChipText}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            ev.isAutoCombo
                              ? adjustAutoComboQty(ev, -ev.qty)
                              : removeCartLine(primaryKey)
                          }
                          aria-label={`Quitar ${ev.nombre}`}
                          className="min-h-[28px] min-w-[28px] rounded text-[#6E655F] hover:text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center justify-center shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {!ev.isAutoCombo && rawLine?.discountOpen && (
                      <div className="rounded-lg border border-[#E6DFD5] bg-white px-2.5 py-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-1 min-w-[175px]">
                          <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-[#F2EEE8] rounded-md shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                updateCartLineDiscount(
                                  primaryKey,
                                  "percent",
                                  rawLine.discountValue ? String(rawLine.discountValue) : ""
                                )
                              }
                              className={`min-h-[28px] w-7 rounded text-xs font-mono font-semibold ${
                                activeDiscountType === "percent"
                                  ? "bg-white text-[#171412] shadow-2xs"
                                  : "text-[#6E655F]"
                              }`}
                            >
                              %
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateCartLineDiscount(
                                  primaryKey,
                                  "amount",
                                  rawLine.discountValue ? String(rawLine.discountValue) : ""
                                )
                              }
                              className={`min-h-[28px] w-7 rounded text-xs font-mono font-semibold ${
                                activeDiscountType === "amount"
                                  ? "bg-white text-[#171412] shadow-2xs"
                                  : "text-[#6E655F]"
                              }`}
                            >
                              $
                            </button>
                          </div>

                          <input
                            type="number"
                            min={0}
                            max={activeDiscountType === "percent" ? 100 : undefined}
                            step={activeDiscountType === "percent" ? "any" : 1}
                            value={rawLine.discountValue ? rawLine.discountValue : ""}
                            aria-label={`Valor de descuento para ${ev.nombre}`}
                            placeholder={
                              activeDiscountType === "percent" ? "Ej. 10%" : "Dto. $"
                            }
                            onChange={(e) =>
                              updateCartLineDiscount(
                                primaryKey,
                                activeDiscountType,
                                e.target.value
                              )
                            }
                            className="flex-1 min-w-[72px] min-h-[30px] px-2.5 rounded-md border border-[#E6DFD5] bg-[#fbf9f6] font-mono tabular-nums text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                          />
                        </div>

                        <div className="flex items-center gap-2 shrink-0 ml-auto">
                          {rawLine.manualDiscountLocked && hasLineDiscount && (
                            <span className="text-[11px] font-mono tabular-nums font-semibold text-[#1E6B43]">
                              -{formatARS(ev.discountAmount)}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => clearCartLineDiscount(primaryKey)}
                            className="min-h-[28px] px-2 rounded-md border border-[#E6DFD5] bg-[#fbf9f6] text-[11px] font-medium text-[#6E655F] hover:text-[#B91C1C]"
                          >
                            {rawLine.manualDiscountLocked ? "Usar promo / quitar" : "Cerrar"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Ledger Numeric Summary & Global Adjustment */}
          {cart.length > 0 && (
            <div className="px-4 py-3 bg-[#f5f3f0] border-t border-[#E6DFD5]/80 flex flex-col gap-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[#6E655F]">
                  Ajuste global / cupón
                </span>
                <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#e4e2df]/80 rounded-lg">
                  {(
                    [
                      ["none", "Sin ajuste"],
                      ["discount", "Descuento"],
                      ["surcharge", "Recargo"],
                    ] as const
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setAdjMode(m)}
                      className={`min-h-[28px] px-2 rounded-md text-[11px] font-medium transition-colors ${
                        adjMode === m
                          ? "bg-white text-[#171412] shadow-2xs font-semibold"
                          : "text-[#6E655F] hover:text-[#171412]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {adjMode !== "none" && (
                <div className="grid grid-cols-[1fr_72px_1.1fr] gap-1.5 items-center">
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={adjValue}
                    onChange={(e) => setAdjValue(e.target.value)}
                    placeholder={adjUnit === "percent" ? "Ej. 10%" : "Monto $"}
                    className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                  <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-[#e4e2df]/80 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setAdjUnit("percent")}
                      className={`min-h-[30px] rounded text-xs font-mono font-semibold ${
                        adjUnit === "percent" ? "bg-white text-[#171412]" : "text-[#6E655F]"
                      }`}
                    >
                      %
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdjUnit("amount")}
                      className={`min-h-[30px] rounded text-xs font-mono font-semibold ${
                        adjUnit === "amount" ? "bg-white text-[#171412]" : "text-[#6E655F]"
                      }`}
                    >
                      $
                    </button>
                  </div>
                  <input
                    type="text"
                    maxLength={80}
                    value={adjLabel}
                    onChange={(e) => setAdjLabel(e.target.value)}
                    placeholder={
                      adjMode === "discount" ? "Motivo (ej. Efectivo)" : "Motivo recargo"
                    }
                    className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>
              )}

              {(itemsDiscountTotal > 0 || adjustmentAmount !== 0) && (
                <div className="flex flex-col gap-1 pt-1">
                  <div className="flex items-center justify-between text-[#6E655F]">
                    <span>
                      Subtotal Bruto ({evalResult.lines.reduce((a, c) => a + c.qty, 0)} unid.)
                    </span>
                    <span className="font-mono tabular-nums text-[#171412]">
                      {formatARS(grossSubtotal)}
                    </span>
                  </div>
                  {promoSavingsTotal > 0 && (
                    <div className="flex items-center justify-between text-[#1E6B43]">
                      <span>Ahorro en promociones / combos</span>
                      <span className="font-mono tabular-nums font-semibold">
                        -{formatARS(promoSavingsTotal)}
                      </span>
                    </div>
                  )}
                  {manualDiscountTotal > 0 && (
                    <div className="flex items-center justify-between text-[#1E6B43]">
                      <span>Descuentos manuales</span>
                      <span className="font-mono tabular-nums font-semibold">
                        -{formatARS(manualDiscountTotal)}
                      </span>
                    </div>
                  )}
                  {adjustmentAmount !== 0 && (
                    <div
                      className={`flex items-center justify-between ${
                        adjustmentAmount < 0 ? "text-[#1E6B43]" : "text-[#7A1C2E]"
                      }`}
                    >
                      <span>
                        {adjLabel.trim() ||
                          (adjMode === "discount" ? "Descuento global" : "Recargo global")}
                      </span>
                      <span className="font-mono tabular-nums font-semibold">
                        {adjustmentAmount > 0 ? "+" : "-"}
                        {formatARS(Math.abs(adjustmentAmount))}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Total Callout */}
              <div className="flex items-baseline justify-between bg-white border border-[#E6DFD5] p-3 rounded-lg shadow-inner">
                <div className="flex flex-col">
                  <span className="text-[11px] uppercase tracking-wider text-[#6E655F] font-bold">
                    Total a Cobrar
                  </span>
                  <span className="font-mono text-[10px] text-[#6E655F]">
                    Moneda ARS · Comprobante no fiscal
                  </span>
                </div>
                <span className="font-editorial text-3xl lg:text-4xl font-bold text-[#7A1C2E] leading-none tabular-nums">
                  {formatARS(total)}
                </span>
              </div>
            </div>
          )}

          {/* Payment Methods & Primary CTA */}
          {cart.length > 0 && (
            <div className="p-4 flex flex-col gap-3 bg-white border-t border-[#E6DFD5]/80">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#171412]">
                  Medio de Pago
                </span>
                <span className="font-mono text-[11px] text-[#6E655F]">
                  Selección Rápida
                </span>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                {(
                  [
                    { key: "Efectivo" as const, label: "Efectivo" },
                    { key: "Transferencia" as const, label: "Transferencia" },
                    { key: "QR" as const, label: "QR Interop." },
                    { key: "Posnet Debito" as const, label: "Débito" },
                    { key: "Posnet Credito" as const, label: "Crédito" },
                    { key: "Cuenta Corriente" as const, label: "Cta. Cte." },
                    { key: "Mixto" as const, label: "Pago Mixto" },
                  ]
                ).map((opt) => {
                  const active =
                    opt.key === "QR"
                      ? paymentMethod.startsWith("QR")
                      : paymentMethod === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => {
                        if (opt.key === "QR") {
                          if (!paymentMethod.startsWith("QR")) {
                            setPaymentMethod("QR Mercado Pago");
                          }
                        } else {
                          setPaymentMethod(opt.key);
                          if (opt.key === "Mixto" && splitsSum === 0 && total > 0) {
                            setSplits([
                              { method: "Efectivo", amount: total, reference: "" },
                              { method: "Transferencia", amount: 0, reference: "" },
                            ]);
                          }
                        }
                      }}
                      className={`py-2 px-2 rounded-lg text-[11px] flex flex-col items-center justify-center gap-1 transition-all ${
                        active
                          ? "bg-[#7A1C2E] text-white font-semibold shadow-xs"
                          : "bg-[#fbf9f6] border border-[#E6DFD5] hover:bg-[#F2EEE8] text-[#171412] font-medium"
                      }`}
                    >
                      {getPaymentIcon(opt.key)}
                      <span className="truncate max-w-full">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Sub-selector QR Interoperable */}
              {paymentMethod.startsWith("QR") && (
                <div className="rounded-xl border border-[#009EE3]/30 bg-[#F0F9FF] p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-[#0369A1]">
                    <span className="inline-flex items-center gap-1.5">
                      <QrCode className="w-4 h-4 text-[#0284C7]" />
                      <span>Billetera / Proveedor QR:</span>
                    </span>
                    <span className="font-mono text-[11px] text-[#0284C7] font-semibold">
                      {paymentMethod.replace("QR ", "")}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {QR_SUB_METHODS.map((qr) => {
                      const isSelected = paymentMethod === qr.key;
                      return (
                        <button
                          key={qr.key}
                          type="button"
                          onClick={() => setPaymentMethod(qr.key)}
                          className={`py-2 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                            isSelected
                              ? "bg-[#0284C7] text-white shadow-xs"
                              : "bg-white border border-[#BAE6FD] hover:bg-[#E0F2FE] text-[#0369A1]"
                          }`}
                        >
                          <span>{qr.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Method-Specific Helpers */}
              {paymentMethod === "Efectivo" && (
                <div className="rounded-lg border border-[#E6DFD5] bg-[#fbf9f6] p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="pos-cash-received"
                      className="text-xs text-[#6E655F] whitespace-nowrap"
                    >
                      Efectivo Recibido:
                    </label>
                    <div className="flex items-center gap-1">
                      <span className="font-mono text-xs text-[#6E655F]">$</span>
                      <input
                        id="pos-cash-received"
                        type="number"
                        min={0}
                        step={1}
                        value={cashTenderedStr}
                        onChange={(e) => setCashTenderedStr(e.target.value)}
                        placeholder={String(total)}
                        className="w-28 text-right font-mono tabular-nums text-xs font-bold bg-white border border-[#E6DFD5] px-2 py-1.5 rounded-md text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-wrap items-center gap-1 font-mono text-[11px]">
                      {cashSuggestions.map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setCashTenderedStr(String(amt))}
                          className={`px-2 py-1 rounded border transition-colors ${
                            cashTendered === amt
                              ? "bg-[#e4e2df] border-[#7A1C2E]/40 font-bold text-[#171412]"
                              : "bg-white border-[#E6DFD5] hover:bg-[#efeeeb] text-[#171412]"
                          }`}
                        >
                          {amt === total ? "Exacto" : formatARS(amt)}
                        </button>
                      ))}
                    </div>
                    {cashTendered !== null && (
                      <div className="flex items-center gap-1 font-mono text-xs">
                        <span className="text-[#6E655F]">
                          {cashTendered < total ? "Falta:" : "Vuelto:"}
                        </span>
                        <span
                          className={`font-bold tabular-nums ${
                            cashTendered < total ? "text-[#B91C1C]" : "text-[#1E6B43]"
                          }`}
                        >
                          {formatARS(Math.abs(cashTendered - total))}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {paymentMethod === "Transferencia" && (
                <div className="rounded-lg border border-[#E6DFD5] bg-[#fbf9f6] p-3 flex flex-col gap-2">
                  {ticketTemplate.transferAlias.trim() ? (
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="text-[#6E655F]">Alias / CBU: </span>
                        <span className="font-mono font-semibold text-[#171412]">
                          {ticketTemplate.transferAlias}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyAlias()}
                        className="min-h-[30px] px-2.5 rounded-md border border-[#E6DFD5] bg-white text-[11px] font-medium text-[#171412] inline-flex items-center gap-1 shrink-0"
                      >
                        {aliasCopied ? (
                          <Check className="w-3 h-3 text-[#1E6B43]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{aliasCopied ? "Copiado" : "Copiar"}</span>
                      </button>
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#6E655F]">
                      Podés cargar tu Alias/CBU en «Editar Ticket» para verlo rápido acá.
                    </p>
                  )}
                  <input
                    type="text"
                    maxLength={80}
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="N° comprobante / titular (opcional)"
                    className="min-h-[36px] px-2.5 rounded-md border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>
              )}

              {(paymentMethod.startsWith("QR") ||
                paymentMethod === "Posnet Debito" ||
                paymentMethod === "Posnet Credito" ||
                paymentMethod === "Cuenta Corriente") && (
                <div className="flex flex-col gap-2">
                  {paymentMethod === "Cuenta Corriente" && customers.length > 0 && (
                    <select
                      value={customerId}
                      onChange={(e) => {
                        const cid = e.target.value;
                        setCustomerId(cid);
                        const found = customers.find((c) => c.id === cid);
                        if (found) setCustomerName(found.name);
                      }}
                      className="min-h-[36px] px-2.5 rounded-lg border border-[#7A1C2E]/40 bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                    >
                      <option value="">Seleccionar cliente para cargar deuda...</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    type="text"
                    maxLength={80}
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder={
                      paymentMethod.startsWith("QR")
                        ? `Referencia / N° comprobante ${paymentMethod.replace("QR ", "")} (opcional)`
                        : paymentMethod === "Cuenta Corriente"
                          ? "Nota / fecha de cobro acordada (opcional)"
                          : "N° lote / cupón Posnet (opcional)"
                    }
                    className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#fbf9f6] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </div>
              )}

              {paymentMethod === "Mixto" && (
                <div className="rounded-lg border border-[#E6DFD5] bg-[#fbf9f6] p-3 flex flex-col gap-2">
                  {splits.map((sp, idx) => (
                    <div key={idx} className="grid grid-cols-[1fr_105px_28px] gap-1.5 items-center">
                      <select
                        value={sp.method}
                        onChange={(e) =>
                          setSplits((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? {
                                    ...row,
                                    method: e.target.value as PosSinglePaymentMethod,
                                  }
                                : row
                            )
                          )
                        }
                        className="min-h-[34px] px-2 rounded-md border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412]"
                      >
                        {SINGLE_PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {m === "Posnet Debito"
                              ? "Posnet Débito"
                              : m === "Posnet Credito"
                                ? "Posnet Crédito"
                                : m}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={sp.amount || ""}
                        placeholder="0"
                        onChange={(e) => {
                          const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                          setSplits((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, amount: val } : row
                            )
                          );
                        }}
                        className="min-h-[34px] px-2 rounded-md border border-[#E6DFD5] bg-white text-right font-mono tabular-nums text-xs font-semibold text-[#171412]"
                      />
                      {splits.length > 2 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setSplits((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Quitar pago"
                          className="h-7 w-7 rounded text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center justify-center"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <span />
                      )}
                    </div>
                  ))}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                    <div className="flex items-center gap-2">
                      {splits.length < 5 && (
                        <button
                          type="button"
                          onClick={() =>
                            setSplits((prev) => [
                              ...prev,
                              { method: "QR Mercado Pago", amount: Math.max(0, splitsDiff), reference: "" },
                            ])
                          }
                          className="text-[#7A1C2E] font-semibold hover:underline"
                        >
                          + Agregar medio
                        </button>
                      )}
                      {splitsDiff > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setSplits((prev) =>
                              prev.map((row, i) =>
                                i === prev.length - 1
                                  ? { ...row, amount: row.amount + splitsDiff }
                                  : row
                              )
                            )
                          }
                          className="text-[#171412] font-medium underline"
                        >
                          Completar {formatARS(splitsDiff)}
                        </button>
                      )}
                    </div>
                    <span
                      className={`font-mono tabular-nums font-semibold ${
                        Math.abs(splitsDiff) <= 1 ? "text-[#1E6B43]" : "text-[#B91C1C]"
                      }`}
                    >
                      {Math.abs(splitsDiff) <= 1
                        ? "Cubierto"
                        : splitsDiff > 0
                          ? `Falta ${formatARS(splitsDiff)}`
                          : `Sobra ${formatARS(Math.abs(splitsDiff))}`}
                    </span>
                  </div>
                </div>
              )}

              {/* Post-Checkout Print Toggle & Latest Ticket */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs text-[#6E655F]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoPrintOnConfirm}
                    onChange={(e) =>
                      updatePrinterPrefs({ autoPrintOnConfirm: e.target.checked })
                    }
                    className="accent-[#7A1C2E] rounded w-4 h-4 cursor-pointer"
                  />
                  <span>
                    Imprimir {ticketTemplate.paperWidthMm}mm ESC/POS
                    {serialPrinterPort ? " (auto USB)" : ""}
                  </span>
                </label>

                {latestCompletedSale ? (
                  <button
                    type="button"
                    onClick={() => setPostSaleReceipt(latestCompletedSale)}
                    className="text-[#7A1C2E] hover:text-[#9E2A3F] underline text-xs font-medium"
                  >
                    Ver último ticket
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setHardwareModalTab("ticket")}
                    className="text-[#7A1C2E] hover:text-[#9E2A3F] underline text-xs font-medium"
                  >
                    Configurar ticket
                  </button>
                )}
              </div>

              {/* Double Ergonomic Checkout CTA: Ticket (F12) & Factura (AFIP) F9 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={!canSubmitSale}
                  onClick={() => void handleFinalizeSale(autoPrintOnConfirm)}
                  className="w-full min-h-[52px] px-3.5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-sm font-bold tracking-wide flex items-center justify-center gap-2 shadow-md hover:shadow-lg active:scale-[0.99] transition-all disabled:opacity-45"
                >
                  {processingSale ? (
                    <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                  ) : autoPrintOnConfirm ? (
                    <Printer className="w-4 h-4 shrink-0" />
                  ) : (
                    <Receipt className="w-4 h-4 shrink-0" />
                  )}
                  <span className="truncate">Ticket · {formatARS(total)}</span>
                  <kbd className="hidden md:inline-flex px-1.5 py-0.5 bg-black/25 rounded font-mono text-[11px] text-white shrink-0">
                    F12
                  </kbd>
                </button>

                <button
                  type="button"
                  disabled={
                    cart.length === 0 ||
                    processingSale ||
                    !canUseArca ||
                    !canIssueArca
                  }
                  onClick={() => setShowArcaCheckoutModal(true)}
                  title={
                    !canUseArca || !canIssueArca
                      ? "Facturación AFIP deshabilitada para este perfil o comercio"
                      : "Emitir Factura Electrónica AFIP / ARCA (F9)"
                  }
                  className="w-full min-h-[52px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold tracking-wide flex items-center justify-center gap-2 shadow-md hover:shadow-lg active:scale-[0.99] transition-all disabled:opacity-45"
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span className="truncate">Factura (AFIP)</span>
                  <kbd className="hidden md:inline-flex px-1.5 py-0.5 bg-black/25 rounded font-mono text-[11px] text-white shrink-0">
                    F9
                  </kbd>
                  {arcaContingencyCount > 0 && (
                    <span
                      title={`${arcaContingencyCount} factura(s) en cola offline AFIP`}
                      className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-amber-400 text-[#171412] font-mono text-[11px] font-bold shrink-0"
                    >
                      {arcaContingencyCount}
                    </span>
                  )}
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Variant / Cepa Picker Modal when product has subproducts */}
      {variantPickerWine && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Elegir cepa de ${variantPickerWine.nombre}`}
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-[#E6DFD5] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-[#171412] truncate">
                  {variantPickerWine.nombre}
                </h3>
                <p className="text-xs text-[#6E655F]">
                  Elegí la cepa / subproducto para sumar al ticket
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVariantPickerWine(null)}
                aria-label="Cerrar selector"
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#6E655F] hover:bg-[#FAF8F5]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 flex flex-col gap-2 max-h-[65vh] overflow-y-auto">
              {[...(variantPickerWine.variants ?? [])]
                .sort(
                  (a, b) =>
                    (salesCountByVariantKey.get(`${variantPickerWine.id}__${b.id}`) ?? 0) -
                    (salesCountByVariantKey.get(`${variantPickerWine.id}__${a.id}`) ?? 0)
                )
                .map((variant) => {
                  const vImg = getWineVariantImage(
                    variant,
                    getDisplayImage(variantPickerWine)
                  );
                  const vPrice =
                    priceTier === "wholesale"
                      ? variantPickerWine.precioMayorista ??
                        variant.precio ??
                        variantPickerWine.precio
                      : variant.precio ?? variantPickerWine.precio;
                  const isParentOut =
                    Boolean(variantPickerWine.outOfStock) || variantPickerWine.cantidad <= 0;
                  const vOut = isParentOut || Boolean(variant.outOfStock);
                  const vSold =
                    salesCountByVariantKey.get(`${variantPickerWine.id}__${variant.id}`) ?? 0;
                  return (
                    <button
                      key={variant.id}
                      type="button"
                      onClick={() => {
                        if (addItemToCart(variantPickerWine, variant)) {
                          setVariantPickerWine(null);
                        }
                      }}
                      className={`rounded-xl border p-3 flex items-center justify-between gap-3 text-left transition-colors ${
                        vOut
                          ? "border-[#F59E0B]/55 bg-[#FFFBEB]/60 hover:border-[#7A1C2E]"
                          : "border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#7A1C2E]"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-12 rounded-lg border border-[#E6DFD5] bg-white overflow-hidden shrink-0 flex items-center justify-center">
                          {vImg ? (
                            <img
                              src={vImg}
                              alt={variant.label}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <Wine className="w-4 h-4 text-[#C8B9AA]" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#171412] truncate">
                            {variant.label}
                          </p>
                          <p className="text-[11px] text-[#6E655F] font-mono tabular-nums truncate">
                            {[
                              variant.cosecha || variantPickerWine.cosecha,
                              variant.codigoBarra ? `Cód: ${variant.codigoBarra}` : "",
                              vSold > 0 ? `${vSold} vend.` : "",
                              vOut ? "Sin stock (permite POS)" : "",
                            ]
                              .filter(Boolean)
                              .join(" · ") || variant.tipo}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono tabular-nums text-sm font-bold text-[#7A1C2E] shrink-0">
                        {formatARS(vPrice)}
                      </span>
                    </button>
                  );
                })}

              <button
                type="button"
                onClick={() => {
                  if (addItemToCart(variantPickerWine)) {
                    setVariantPickerWine(null);
                  }
                }}
                className="mt-1 min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-medium text-[#6E655F]"
              >
                Agregar producto base ({variantPickerWine.varietal || variantPickerWine.tipo})
                {Boolean(variantPickerWine.outOfStock) || variantPickerWine.cantidad <= 0
                  ? " · Sin stock"
                  : ""}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Catalog Barcode Miss -> Quick Create & Add Modal */}
      {globalBarcodePrompt && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Producto encontrado en Base Global"
        >
          <form
            onSubmit={(e) => void handleConfirmGlobalBarcodeCreateAndAdd(e)}
            className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="px-5 py-4 border-b border-[#E6DFD5] bg-[#FAF8F5] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Globe className="w-5 h-5 text-[#7A1C2E] shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[#171412] truncate">
                    Encontrado en Base Global
                  </h3>
                  <p className="text-[11px] font-mono text-[#6E655F] truncate">
                    Código: {globalBarcodePrompt.code}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGlobalBarcodePrompt(null)}
                aria-label="Cerrar"
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#6E655F] hover:bg-[#E6DFD5]/50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 flex flex-col gap-3.5">
              <div className="flex items-center gap-3 p-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5]">
                <div className="w-12 h-14 rounded-lg border border-[#E6DFD5] bg-white overflow-hidden flex items-center justify-center shrink-0">
                  {globalBarcodePrompt.product.imageDataUrl ||
                  globalBarcodePrompt.product.imageUrl ? (
                    <img
                      src={
                        globalBarcodePrompt.product.imageDataUrl ||
                        globalBarcodePrompt.product.imageUrl
                      }
                      alt={globalBarcodePrompt.product.nombre}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <Wine className="w-5 h-5 text-[#C8B9AA]" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[#171412] truncate">
                    {globalBarcodePrompt.product.nombre}
                  </p>
                  <p className="text-xs text-[#6E655F] truncate">
                    {[
                      globalBarcodePrompt.product.bodega,
                      globalBarcodePrompt.product.varietal,
                      globalBarcodePrompt.product.volumen,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-semibold text-[#7A1C2E]">
                    Tu precio de venta ($)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    required
                    autoFocus
                    value={globalBarcodePrompt.priceStr}
                    onChange={(e) =>
                      setGlobalBarcodePrompt((prev) =>
                        prev ? { ...prev, priceStr: e.target.value, error: null } : null
                      )
                    }
                    placeholder="Ej. 14500"
                    className="min-h-[42px] px-3 rounded-xl border border-[#7A1C2E]/45 bg-white font-mono tabular-nums text-sm font-bold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Stock inicial
                  </span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={globalBarcodePrompt.qtyStr}
                    onChange={(e) =>
                      setGlobalBarcodePrompt((prev) =>
                        prev ? { ...prev, qtyStr: e.target.value } : null
                      )
                    }
                    className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-sm font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>
              </div>

              {globalBarcodePrompt.error && (
                <p className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2">
                  {globalBarcodePrompt.error}
                </p>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-[#E6DFD5] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setGlobalBarcodePrompt(null)}
                className="min-h-[40px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#6E655F]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={globalBarcodePrompt.saving}
                className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 shadow-xs"
              >
                {globalBarcodePrompt.saving && (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>Crear y agregar al carrito</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Custom Free Item Modal */}
      {showCustomItemModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Agregar ítem libre al ticket"
        >
          <form
            onSubmit={handleAddCustomItem}
            className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="px-5 py-4 border-b border-[#E6DFD5] flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#171412]">
                Agregar ítem libre al ticket
              </h3>
              <button
                type="button"
                onClick={() => setShowCustomItemModal(false)}
                aria-label="Cerrar"
                className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-[#6E655F]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 flex flex-col gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">
                  Descripción (ej. Copón, Bolsa regalo, Hielo, Caja x6)
                </span>
                <input
                  type="text"
                  required
                  autoFocus
                  maxLength={120}
                  value={customItemName}
                  onChange={(e) => setCustomItemName(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Precio unitario (ARS)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={customItemPrice}
                    onChange={(e) => setCustomItemPrice(e.target.value)}
                    placeholder="0"
                    className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Cantidad
                  </span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={customItemQty}
                    onChange={(e) => setCustomItemQty(e.target.value)}
                    className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-[#E6DFD5] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCustomItemModal(false)}
                className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD5] text-xs font-medium text-[#6E655F]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[42px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F]"
              >
                Sumar al ticket
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Post-Sale Non-Fiscal Receipt Modal */}
      {postSaleReceipt && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Comprobante ${formatTicketNumber(postSaleReceipt.ticketNumber)}`}
        >
          <div className="bg-[#FAF8F5] w-full sm:max-w-lg max-h-[92vh] rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden flex flex-col">
            <div className="px-5 py-4 bg-white border-b border-[#E6DFD5] flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#171412]">
                  Comprobante {formatTicketNumber(postSaleReceipt.ticketNumber)}
                </h2>
                <p className="text-xs text-[#6E655F]">
                  {postSaleReceipt.status === "voided"
                    ? "Ticket anulado"
                    : "Venta registrada · Listo para imprimir o enviar"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPostSaleReceipt(null)}
                aria-label="Cerrar ticket"
                className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-[#6E655F] hover:bg-[#FAF8F5]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 bg-[#EFECE6]">
              <ThermalReceiptPreview
                sale={postSaleReceipt}
                template={ticketTemplate}
              />
            </div>

            <div className="px-5 py-4 bg-white border-t border-[#E6DFD5] flex flex-col gap-3">
              {/* Quick WhatsApp Phone + PNG/PDF Drawer */}
              {waPromptOpen && (
                <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/60 p-3 flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#065F46] inline-flex items-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5" />
                      <span>Enviar factura / ticket por WhatsApp</span>
                    </span>

                    <div className="inline-flex items-center gap-1 p-0.5 bg-white border border-[#A7F3D0] rounded-lg">
                      <button
                        type="button"
                        onClick={() => setWaFormat("png")}
                        className={`min-h-[28px] px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                          waFormat === "png"
                            ? "bg-[#065F46] text-white"
                            : "text-[#065F46] hover:bg-[#ECFDF5]"
                        }`}
                      >
                        <ImageIcon className="w-3 h-3" />
                        <span>Imagen</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setWaFormat("pdf")}
                        className={`min-h-[28px] px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                          waFormat === "pdf"
                            ? "bg-[#065F46] text-white"
                            : "text-[#065F46] hover:bg-[#ECFDF5]"
                        }`}
                      >
                        <FileText className="w-3 h-3" />
                        <span>PDF</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      ref={waPhoneInputRef}
                      type="tel"
                      inputMode="tel"
                      value={waPhoneInput}
                      onChange={(e) => setWaPhoneInput(e.target.value)}
                      placeholder="N° celular del cliente (ej. 223 524-6855)"
                      aria-label="Número de WhatsApp del cliente"
                      className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#A7F3D0] bg-white text-sm font-mono text-[#171412] focus:outline-none focus:border-[#065F46]"
                    />

                    {normalizedWaPhone.length >= 8 ? (
                      <a
                        href={whatsappDirectHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() =>
                          handlePrepareWhatsAppSend(postSaleReceipt, waFormat)
                        }
                        className="min-h-[40px] px-4 rounded-lg bg-[#065F46] hover:bg-[#047857] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <Smartphone className="w-4 h-4" />
                        <span>
                          Enviar {waFormat === "png" ? "Imagen" : "PDF"}
                        </span>
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => waPhoneInputRef.current?.focus()}
                        className="min-h-[40px] px-4 rounded-lg bg-[#065F46]/45 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-not-allowed"
                      >
                        <Smartphone className="w-4 h-4" />
                        <span>Ingresá el número</span>
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#065F46]">
                    <span className="font-mono">
                      {normalizedWaPhone.length >= 8
                        ? `Destino listo: +${normalizedWaPhone}`
                        : "Sin 0 ni 15 (o incluí +código país). Se prepara imagen/PDF al instante."}
                    </span>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void handleDownloadReceiptFile(postSaleReceipt, "png")
                        }
                        className="min-h-[28px] px-2 rounded-md border border-[#A7F3D0] bg-white hover:bg-[#ECFDF5] text-[11px] font-medium text-[#065F46] inline-flex items-center gap-1"
                        title="Descargar imagen PNG del ticket"
                      >
                        <Download className="w-3 h-3" />
                        <span>PNG</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleDownloadReceiptFile(postSaleReceipt, "pdf")
                        }
                        className="min-h-[28px] px-2 rounded-md border border-[#A7F3D0] bg-white hover:bg-[#ECFDF5] text-[11px] font-medium text-[#065F46] inline-flex items-center gap-1"
                        title="Descargar PDF 80mm del ticket"
                      >
                        <Download className="w-3 h-3" />
                        <span>PDF</span>
                      </button>
                      {typeof navigator !== "undefined" &&
                        typeof navigator.share === "function" && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleNativeShareFile(postSaleReceipt, waFormat)
                            }
                            className="min-h-[28px] px-2 rounded-md border border-[#A7F3D0] bg-white hover:bg-[#ECFDF5] text-[11px] font-medium text-[#065F46] inline-flex items-center gap-1"
                            title="Compartir archivo directo con apps instaladas"
                          >
                            <Share2 className="w-3 h-3" />
                            <span>Compartir</span>
                          </button>
                        )}
                    </div>
                  </div>

                  {waFeedback && (
                    <p
                      className={`text-[11px] font-medium rounded-lg px-2.5 py-1.5 ${
                        waFeedback.type === "ok"
                          ? "bg-white text-[#065F46] border border-[#A7F3D0]"
                          : "bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]"
                      }`}
                    >
                      {waFeedback.text}
                    </p>
                  )}
                </div>
              )}

              {/* Primary Receipt Modal Actions (Copiar texto removed) */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handlePrintSaleReceipt(postSaleReceipt)}
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <Printer className="w-4 h-4" />
                  <span>
                    Imprimir ESC/POS ({ticketTemplate.paperWidthMm}mm)
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setWaPromptOpen((prev) => {
                      const next = !prev;
                      if (next) {
                        window.requestAnimationFrame(() => {
                          waPhoneInputRef.current?.focus();
                        });
                      }
                      return next;
                    });
                  }}
                  className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                    waPromptOpen
                      ? "border-[#065F46] bg-[#065F46] text-white"
                      : "border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#065F46]"
                  }`}
                >
                  <Smartphone className="w-4 h-4" />
                  <span>WhatsApp</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPostSaleReceipt(null)}
                  className="min-h-[44px] px-4 rounded-xl bg-[#171412] text-white text-xs font-semibold hover:bg-[#2F2A27] whitespace-nowrap"
                >
                  Nueva venta
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Hardware & Editable Non-Fiscal Ticket Designer Modal */}
      {hardwareModalTab && (
        <PosHardwareModal
          initialTab={hardwareModalTab}
          wines={wines}
          template={ticketTemplate}
          savingTemplate={savingTemplate}
          serialPrinterConnected={Boolean(serialPrinterPort)}
          serialPrinterLabel={serialPrinterLabel}
          serialPrinterPort={serialPrinterPort}
          serialPrinterBaudRate={serialPrinterBaudRate}
          autoPrintOnConfirm={autoPrintOnConfirm}
          systemPrinterName={printerPrefs.systemPrinterName}
          printerPrefs={printerPrefs}
          onUpdatePrinterPrefs={updatePrinterPrefs}
          onChangePrinterBaudRate={(baud) => updatePrinterPrefs({ baudRate: baud })}
          onChangeAutoPrintOnConfirm={(val) =>
            updatePrinterPrefs({ autoPrintOnConfirm: val })
          }
          onChangeSystemPrinterName={(name) =>
            updatePrinterPrefs({ systemPrinterName: name })
          }
          onConnectSerialPrinter={handleConnectSerialPrinter}
          onDisconnectSerialPrinter={handleDisconnectSerialPrinter}
          serialScannerConnected={Boolean(serialScannerPort)}
          onConnectSerialScanner={handleConnectSerialScanner}
          onDisconnectSerialScanner={handleDisconnectSerialScanner}
          onTestSystemPrint={(sample, overrideTpl) =>
            onTriggerSystemPrint(sample, overrideTpl)
          }
          onTestNetworkPrint={async (sample, overrideTpl) => {
            await printReceiptToNetworkEndpoint(
              printerPrefs.networkEndpoint,
              sample,
              overrideTpl,
              printerPrefs.networkTimeoutMs
            );
          }}
          onTestAfipFiscalPrint={async (sample, overrideTpl) => {
            const p = buildAfipFiscalTicketPayload(sample, overrideTpl, printerPrefs);
            await sendAfipFiscalTicket(printerPrefs.fiscalBridgeUrl, p);
          }}
          onTestAfipFiscalZClosure={async () => {
            await sendAfipFiscalZClosure(
              printerPrefs.fiscalBridgeUrl,
              printerPrefs.fiscalPointOfSale
            );
          }}
          onSaveTemplate={onSaveTicketTemplate}
          onOpenCameraTest={() => {
            setHardwareModalTab(null);
            setShowCameraScanner(true);
          }}
          onClose={() => setHardwareModalTab(null)}
        />
      )}

      {/* Camera Barcode Scanner Modal */}
      {showCameraScanner && (
        <BarcodeCameraModal
          onDetected={(code) => {
            handleBarcodeDetected(code);
          }}
          onClose={() => setShowCameraScanner(false)}
        />
      )}

      {/* Modal de Facturación Electrónica AFIP / ARCA (F9) + Contingencia Offline */}
      {showArcaCheckoutModal && (
        <ArcaPosCheckoutModal
          uid={tenantUid}
          userEmail=""
          actorRole={operatorRole}
          actorName={operatorName}
          arcaConfig={arcaConfig}
          wines={wines}
          customers={customers}
          initialCustomerId={customerId}
          initialCustomerName={customerName}
          initialPaymentMethod={paymentMethod}
          initialPayments={
            paymentMethod === "Mixto"
              ? splits.filter((s) => s.amount > 0)
              : [{ method: paymentMethod, amount: total, reference: paymentRef.trim() }]
          }
          initialCashTendered={paymentMethod === "Efectivo" ? cashTendered : null}
          initialNotes={saleNotes}
          priceTier={priceTier}
          cartItems={evalResult.lines.map((ev): ArcaCheckoutCartItem => {
            const attachDiscount = !ev.isCombo
              ? Boolean(ev.discountType) && ev.discountAmount > 0
              : Boolean(ev.manualDiscountLocked) &&
                Boolean(ev.discountType) &&
                ev.discountAmount > 0;
            return {
              wineId: ev.wineId,
              variantId: ev.variantId,
              nombre: ev.nombre,
              variantLabel: ev.variantLabel,
              codigoBarra: ev.codigoBarra,
              qty: ev.qty,
              unitPrice: ev.unitPrice,
              lineTotal: ev.lineTotal,
              ...(attachDiscount
                ? {
                    discountType: ev.discountType,
                    discountValue: ev.discountValue,
                    discountAmount: ev.discountAmount,
                  }
                : {}),
              ...(ev.promoId ? { promoId: ev.promoId } : {}),
              ...(ev.promoName ? { promoName: ev.promoName } : {}),
              ...(ev.promoType ? { promoType: ev.promoType } : {}),
              ...(ev.skipStockDecrement ? { skipStockDecrement: true } : {}),
              ...(ev.comboComponents && ev.comboComponents.length > 0
                ? { comboComponents: ev.comboComponents }
                : {}),
            };
          })}
          subtotal={subtotal}
          adjustmentAmount={adjustmentAmount}
          adjustmentLabel={adjLabel.trim()}
          total={total}
          ticketTemplate={ticketTemplate}
          onAuthorized={async (invoice, stockUpdates) => {
            if (!onArcaInvoiceAuthorized) {
              throw new Error("El servicio de facturación fiscal no está disponible.");
            }
            await onArcaInvoiceAuthorized(invoice, stockUpdates);
            playPosBeep("sale");
          }}
          onQueueContingency={async (voucher) => {
            if (!onQueueArcaContingency) {
              throw new Error("La cola de contingencia AFIP no está disponible.");
            }
            const queued = await onQueueArcaContingency(voucher);
            playPosBeep("ok");
            return queued;
          }}
          onCheckoutCompleted={handleArcaModalResetCart}
          onGoToArcaConfig={
            onGoToArcaConfig
              ? () => {
                  setShowArcaCheckoutModal(false);
                  onGoToArcaConfig();
                }
              : undefined
          }
          onTriggerThermalPrint={handlePrintArcaThermal}
          onClose={() => setShowArcaCheckoutModal(false)}
        />
      )}

      {/* Cash Shift & Arqueo Modal (100% Opcional, aislado Fiscal vs No Fiscal) */}
      <CashShiftModal
        isOpen={showCashShiftModal}
        onClose={() => {
          setShowCashShiftModal(false);
          if (!isControlledShift) {
            setLocalActiveCashShift(loadActiveShift(tenantUid));
          }
        }}
        tenantUid={tenantUid}
        defaultOperatorName={operatorName}
        sales={sales}
        arcaInvoices={arcaInvoices}
        isFiscal={effectiveCashShiftScope === "fiscal"}
        scopeSwitcher={
          ledgerMode === "combined"
            ? {
                value: effectiveCashShiftScope,
                onChange: setCashShiftScopeChoice,
              }
            : undefined
        }
        ticketTemplate={ticketTemplate}
        activeShift={
          effectiveCashShiftScope === "fiscal"
            ? activeArcaCashShift
            : controlledActiveCashShift
        }
        shiftsHistory={
          effectiveCashShiftScope === "fiscal"
            ? arcaCashShiftsHistory
            : cashShiftsHistory
        }
        canDeleteHistory={canDeleteShiftHistory}
        onOpenShift={
          effectiveCashShiftScope === "fiscal" ? onOpenArcaCashShift : onOpenCashShift
        }
        onRecordMovement={
          effectiveCashShiftScope === "fiscal"
            ? onRecordArcaCashMovement
            : onRecordCashMovement
        }
        onCloseShift={
          effectiveCashShiftScope === "fiscal"
            ? onCloseArcaCashShift
            : onCloseCashShift
        }
        onDeleteShift={
          effectiveCashShiftScope === "fiscal"
            ? onDeleteArcaCashShift
            : onDeleteCashShift
        }
        onShiftStateChanged={() => {
          if (!isControlledShift) {
            setLocalActiveCashShift(loadActiveShift(tenantUid));
          }
        }}
      />
    </div>
  );
}
