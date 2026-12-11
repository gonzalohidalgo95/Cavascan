import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Banknote,
  BarChart3,
  BookOpen,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Download,
  Minus,
  Package,
  PackagePlus,
  Printer,
  QrCode,
  Receipt,
  Scale,
  ShoppingBag,
  Smartphone,
  Tag,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { calculateShiftLiveMetrics, loadActiveShift } from "../lib/cashShiftStore";
import { calculateArcaShiftLiveMetrics } from "../lib/arcaCashShiftStore";
import type { CashShift } from "../types/cashShift";
import type { ArcaInvoiceRecord, LedgerViewMode } from "../types/arca";
import {
  computeDashboardSalesSummary,
  computeDailySalesSeries,
  computePaymentBreakdown,
  computePurchasesVsSalesComparison,
  computeStockHealth,
  computeTopProducts,
  formatCompactARS,
  toLocalIsoDate,
  type ComparisonPreset,
} from "../lib/dashboardMetrics";
import type {
  CustomerAlertsEvaluation,
  SupplierAlertsEvaluation,
} from "../lib/erpAlerts";
import { formatTicketNumber } from "../lib/posPrinter";
import { formatARS } from "../lib/storage";
import type {
  ArticlesSubTab,
  CustomersSubTab,
  PurchaseRecord,
  PurchasesSubTab,
  SuppliersSubTab,
} from "../types/erp";
import type { PromotionRule } from "../types/promotions";
import type {
  AppTab,
  PosPaymentMethod,
  PosSale,
  PosTicketTemplate,
  PublicCatalogSummary,
  WebOrder,
  WineItem,
} from "../types/wine";
import ThermalReceiptPreview from "./ThermalReceiptPreview";

export interface DashboardNavigateOptions {
  articlesSubTab?: ArticlesSubTab;
  suppliersSubTab?: SuppliersSubTab;
  customersSubTab?: CustomersSubTab;
  purchasesSubTab?: PurchasesSubTab;
}

interface DashboardViewProps {
  tenantUid: string;
  storeTitle: string;
  userDisplayName: string;
  isEmployee: boolean;
  canUsePos: boolean;
  canUseInventory: boolean;
  canUsePurchases: boolean;
  canUseSuppliers: boolean;
  canUseCustomers: boolean;
  canUseWebOrders: boolean;
  canUseCatalog: boolean;
  canUseAdvancedReports: boolean;
  canViewCost: boolean;
  wines: WineItem[];
  posSales: PosSale[];
  arcaInvoices?: ArcaInvoiceRecord[];
  ledgerMode?: LedgerViewMode;
  activeShift?: CashShift | null;
  activeArcaShift?: CashShift | null;
  purchases: PurchaseRecord[];
  webOrders: WebOrder[];
  promotions: PromotionRule[];
  publishedCatalog: PublicCatalogSummary | null;
  posConfig: PosTicketTemplate;
  supplierAlertsSummary: SupplierAlertsEvaluation;
  customerAlertsSummary: CustomerAlertsEvaluation;
  onNavigate: (tab: AppTab, options?: DashboardNavigateOptions) => void;
  onOpenExport: () => void;
  onTriggerSystemPrint: (sale: PosSale) => void;
  disablePhotoPurchaseImport?: boolean;
  lowStockThreshold?: number;
}

function getGreetingByHour(hour: number): string {
  if (hour >= 5 && hour < 13) return "Buenos días";
  if (hour >= 13 && hour < 20) return "Buenas tardes";
  return "Buenas noches";
}

function getPaymentMethodIcon(method: PosPaymentMethod) {
  switch (method) {
    case "Efectivo":
      return <Banknote className="w-3.5 h-3.5 shrink-0" />;
    case "Transferencia":
      return <Smartphone className="w-3.5 h-3.5 shrink-0" />;
    case "QR":
    case "QR Mercado Pago":
    case "QR Cuenta DNI":
    case "QR MODO":
    case "QR Otros":
      return <QrCode className="w-3.5 h-3.5 shrink-0" />;
    case "Posnet Debito":
    case "Posnet Credito":
      return <CreditCard className="w-3.5 h-3.5 shrink-0" />;
    case "Cuenta Corriente":
      return <BookOpen className="w-3.5 h-3.5 shrink-0" />;
    case "Mixto":
      return <Receipt className="w-3.5 h-3.5 shrink-0" />;
  }
}

function DeltaBadge({
  deltaPct,
  comparisonLabel,
  hasCurrentSales,
  hasPrevSales,
}: {
  deltaPct: number | null;
  comparisonLabel: string;
  hasCurrentSales: boolean;
  hasPrevSales: boolean;
}) {
  if (deltaPct === null) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E6B43]">
        <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
        <span>
          {hasCurrentSales && !hasPrevSales
            ? `Primeras ventas ${comparisonLabel}`
            : `Sin datos ${comparisonLabel}`}
        </span>
      </span>
    );
  }

  if (Math.abs(deltaPct) < 0.1) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6E655F]">
        <Minus className="w-3.5 h-3.5 shrink-0" />
        <span>Igual que {comparisonLabel}</span>
      </span>
    );
  }

  const isPositive = deltaPct > 0;
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-semibold font-mono tabular-nums ${
        isPositive ? "text-[#1E6B43]" : "text-[#B91C1C]"
      }`}
    >
      {isPositive ? (
        <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
      )}
      <span>
        {isPositive ? "+" : ""}
        {deltaPct.toFixed(1).replace(".", ",")}%{" "}
        <span className="font-sans font-normal text-[#6E655F]">
          {comparisonLabel}
        </span>
      </span>
    </span>
  );
}

export default function DashboardView({
  tenantUid,
  storeTitle,
  userDisplayName,
  isEmployee,
  canUsePos,
  canUseInventory,
  canUsePurchases,
  canUseSuppliers,
  canUseCustomers,
  canUseWebOrders,
  canUseCatalog,
  canUseAdvancedReports,
  canViewCost,
  wines,
  posSales,
  arcaInvoices = [],
  ledgerMode = "fiscal",
  activeShift: controlledActiveShift,
  activeArcaShift = null,
  purchases,
  webOrders,
  promotions,
  publishedCatalog,
  posConfig,
  supplierAlertsSummary,
  customerAlertsSummary,
  onNavigate,
  onOpenExport,
  onTriggerSystemPrint,
  disablePhotoPurchaseImport,
  lowStockThreshold = 3,
}: DashboardViewProps) {
  const [salesChartDays, setSalesChartDays] = useState<7 | 14 | 30>(14);
  const [hoveredSalesIdx, setHoveredSalesIdx] = useState<number | null>(null);

  const [paymentPeriod, setPaymentPeriod] = useState<"today" | "week" | "month">("month");
  const [topPeriod, setTopPeriod] = useState<"week" | "month">("month");

  const [compPreset, setCompPreset] = useState<ComparisonPreset>("month");
  const [customCompStart, setCustomCompStart] = useState<string>(() => {
    const now = new Date();
    return toLocalIsoDate(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [customCompEnd, setCustomCompEnd] = useState<string>(() =>
    toLocalIsoDate(new Date())
  );
  const [hoveredCompIdx, setHoveredCompIdx] = useState<number | null>(null);

  const [previewSale, setPreviewSale] = useState<PosSale | null>(null);

  const [localActiveShift, setLocalActiveShift] = useState(() =>
    loadActiveShift(tenantUid)
  );
  const isControlledShift = controlledActiveShift !== undefined;
  const nonFiscalActiveShift = isControlledShift
    ? controlledActiveShift
    : localActiveShift;
  useEffect(() => {
    if (!isControlledShift) {
      setLocalActiveShift(loadActiveShift(tenantUid));
    }
  }, [isControlledShift, tenantUid, posSales.length]);

  const fiscalInvoiceMap = useMemo(() => {
    const map = new Map<string, ArcaInvoiceRecord>();
    for (const inv of arcaInvoices) {
      if (inv.status === "authorized") {
        map.set(inv.id, inv);
      }
    }
    return map;
  }, [arcaInvoices]);

  const fiscalProjectedSales = useMemo<PosSale[]>(() => {
    return arcaInvoices
      .filter((inv) => inv.status === "authorized")
      .map((inv) => {
        const sign = inv.isCreditNote ? -1 : 1;
        return {
          id: inv.id,
          ticketNumber: inv.cbteNumero,
          customerId: inv.customerId,
          customerName: inv.customerName,
          notes: inv.notes || "",
          items: inv.items,
          subtotal: sign * inv.subtotal,
          adjustmentAmount: sign * inv.adjustmentAmount,
          adjustmentLabel: inv.adjustmentLabel || "",
          total: sign * inv.total,
          paymentMethod: inv.paymentMethod,
          payments: inv.isCreditNote ? [] : inv.payments || [],
          cashTendered: inv.cashTendered ?? null,
          changeDue: inv.changeDue ?? null,
          stockUpdated: Boolean(inv.stockUpdated),
          priceTier: inv.priceTier,
          soldByUid: inv.issuedByUid,
          soldByName: inv.issuedByName,
          soldByRole: inv.issuedByRole,
          status: "completed",
          createdAt: inv.createdAt,
          updatedAt: inv.updatedAt,
        };
      });
  }, [arcaInvoices]);

  const effectiveSales = useMemo(() => {
    if (ledgerMode === "fiscal") return fiscalProjectedSales;
    if (ledgerMode === "non_fiscal") return posSales;
    return [...posSales, ...fiscalProjectedSales];
  }, [fiscalProjectedSales, ledgerMode, posSales]);

  const activeShift =
    ledgerMode === "fiscal"
      ? activeArcaShift
      : ledgerMode === "non_fiscal"
        ? nonFiscalActiveShift
        : activeArcaShift ?? nonFiscalActiveShift;

  const activeShiftMetrics = useMemo(() => {
    if (!activeShift) return null;
    if (ledgerMode === "fiscal" || (ledgerMode === "combined" && activeShift === activeArcaShift)) {
      return calculateArcaShiftLiveMetrics(activeShift, arcaInvoices);
    }
    return calculateShiftLiveMetrics(activeShift, posSales);
  }, [activeArcaShift, activeShift, arcaInvoices, ledgerMode, posSales]);

  const now = useMemo(
    () => new Date(),
    [effectiveSales.length, purchases.length]
  );

  const salesSummary = useMemo(
    () => computeDashboardSalesSummary(effectiveSales, wines, now),
    [effectiveSales, now, wines]
  );

  const dailySales = useMemo(
    () => computeDailySalesSeries(effectiveSales, salesChartDays, now),
    [effectiveSales, now, salesChartDays]
  );

  const paymentBreakdown = useMemo(
    () => computePaymentBreakdown(effectiveSales, paymentPeriod, now),
    [effectiveSales, now, paymentPeriod]
  );

  const comparisonReport = useMemo(
    () =>
      computePurchasesVsSalesComparison(
        effectiveSales,
        purchases,
        compPreset,
        customCompStart,
        customCompEnd,
        now
      ),
    [compPreset, customCompEnd, customCompStart, effectiveSales, now, purchases]
  );

  const topProducts = useMemo(
    () => computeTopProducts(effectiveSales, wines, topPeriod, 5, now),
    [effectiveSales, now, topPeriod, wines]
  );

  const stockHealth = useMemo(
    () => computeStockHealth(wines, lowStockThreshold),
    [lowStockThreshold, wines]
  );

  const recentSales = useMemo(() => {
    return effectiveSales
      .filter((s) => s.status !== "voided")
      .slice()
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )
      .slice(0, 5);
  }, [effectiveSales]);

  const pendingWebOrdersCount = useMemo(
    () => webOrders.filter((o) => o.status === "Pendiente").length,
    [webOrders]
  );

  const activePromosCount = useMemo(
    () => promotions.filter((p) => p.active).length,
    [promotions]
  );

  const totalCustomerReceivables = useMemo(
    () =>
      customerAlertsSummary.overdueDebtsAmount +
      customerAlertsSummary.upcomingDebtsAmount,
    [customerAlertsSummary]
  );

  const totalSupplierPayables = useMemo(
    () =>
      supplierAlertsSummary.overdueDebtsAmount +
      supplierAlertsSummary.upcomingDebtsAmount,
    [supplierAlertsSummary]
  );

  const greeting = getGreetingByHour(new Date().getHours());
  const todayFormatted = new Date().toLocaleDateString("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  // Donut SVG geometry
  const donutSegments = useMemo(() => {
    const active = paymentBreakdown.items.filter((i) => i.amount > 0);
    if (active.length === 0 || paymentBreakdown.total <= 0) return [];
    const radius = 44;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    return active.map((item) => {
      const length = (item.amount / paymentBreakdown.total) * circumference;
      const seg = {
        ...item,
        dashArray: `${Math.max(2, length)} ${circumference}`,
        dashOffset: -offset,
      };
      offset += length;
      return seg;
    });
  }, [paymentBreakdown]);

  // Daily Sales SVG dimensions
  const salesChartWidth = 640;
  const salesChartHeight = 220;
  const salesPadLeft = 48;
  const salesPadRight = 14;
  const salesPadTop = 18;
  const salesPadBottom = 30;
  const salesPlotW = salesChartWidth - salesPadLeft - salesPadRight;
  const salesPlotH = salesChartHeight - salesPadTop - salesPadBottom;
  const salesMaxY = Math.max(1000, dailySales.maxTotal * 1.15);

  const activeHoveredSalesPoint =
    hoveredSalesIdx !== null && dailySales.points[hoveredSalesIdx]
      ? dailySales.points[hoveredSalesIdx]
      : null;

  // Comparison SVG dimensions
  const compChartWidth = 660;
  const compChartHeight = 230;
  const compPadLeft = 50;
  const compPadRight = 14;
  const compPadTop = 18;
  const compPadBottom = 32;
  const compPlotW = compChartWidth - compPadLeft - compPadRight;
  const compPlotH = compChartHeight - compPadTop - compPadBottom;
  const compMaxY = Math.max(1000, comparisonReport.maxBarValue * 1.15);

  const activeHoveredCompBucket =
    hoveredCompIdx !== null && comparisonReport.buckets[hoveredCompIdx]
      ? comparisonReport.buckets[hoveredCompIdx]
      : null;

  const canSeeComparison = !isEmployee && canUsePurchases;
  const canSeeFinancialSummary = !isEmployee && canViewCost;

  const compTotalCombined =
    comparisonReport.salesTotal + comparisonReport.purchasesTotal;
  const salesShareBarPct =
    compTotalCombined > 0
      ? Math.round((comparisonReport.salesTotal / compTotalCombined) * 100)
      : 50;

  return (
    <div className="flex flex-col gap-5">
      {/* 1. ENCABEZADO DE BIENVENIDA + ESTADO DE CAJA */}
      <section className="bg-white border border-[#E6DFD5] rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono text-[#6E655F]">
            <span className="uppercase tracking-wider font-semibold text-[#7A1C2E]">
              Panel Principal
            </span>
            <span>·</span>
            <span className="capitalize">{todayFormatted}</span>
          </div>
          <h1 className="font-editorial text-2xl sm:text-3xl font-bold text-[#171412] tracking-tight leading-tight truncate">
            {greeting}, {storeTitle || userDisplayName || "Comercio"}
          </h1>
          <p className="text-xs sm:text-sm text-[#6E655F]">
            Accesos rápidos, métricas comerciales en vivo, medios de cobro y balance operativo.
          </p>
        </div>

        {/* Estado de Turno / Caja */}
        {canUsePos && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl px-4 py-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  activeShift
                    ? "bg-[#ECFDF5] text-[#1E6B43] border border-[#A7F3D0]"
                    : "bg-[#FFFBEB] text-[#9A5B13] border border-[#FDE68A]"
                }`}
              >
                <Wallet className="w-5 h-5" />
              </div>
              <div className="flex flex-col min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#171412]">
                  <span className="truncate">
                    {activeShift ? activeShift.shiftName : "Caja sin turno abierto"}
                  </span>
                  <span>·</span>
                  <span
                    className={
                      activeShift ? "text-[#1E6B43]" : "text-[#9A5B13]"
                    }
                  >
                    {activeShift ? "Abierta" : "Cerrada"}
                  </span>
                </div>
                {activeShift && activeShiftMetrics ? (
                  <p className="text-[11px] text-[#6E655F] font-mono tabular-nums truncate">
                    Efectivo esperado: <strong className="text-[#171412]">{formatARS(activeShiftMetrics.expectedCash)}</strong> · {activeShift.operatorName}
                  </p>
                ) : (
                  <p className="text-[11px] text-[#6E655F]">
                    Abrí un turno en Caja POS para controlar efectivo y arqueo.
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigate("pos")}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>{activeShift ? "Ir a Caja POS" : "Abrir Caja"}</span>
            </button>
          </div>
        )}
      </section>

      {/* 2. BARRA DE ACCESOS RÁPIDOS */}
      <section aria-label="Accesos rápidos" className="bg-white border border-[#E6DFD5] rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-mono uppercase tracking-wider font-bold text-[#6E655F]">
            Accesos rápidos
          </h2>
          <span className="text-[11px] text-[#6E655F] hidden sm:inline">
            Atajos directos a tus operaciones frecuentes
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {canUsePos && (
            <button
              type="button"
              onClick={() => onNavigate("pos")}
              className="min-h-[48px] px-3.5 py-2.5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-left flex items-center gap-2.5 transition-colors shadow-sm"
            >
              <Receipt className="w-4 h-4 shrink-0" />
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-bold truncate">Cobrar / POS</span>
                <span className="text-[10px] text-white/80 font-mono truncate">
                  Ticket #{String(Math.max(1, posConfig.nextTicketNumber || 1)).padStart(4, "0")}
                </span>
              </div>
            </button>
          )}

          {!isEmployee && canUseInventory && (
            <button
              type="button"
              onClick={() => onNavigate("articles", { articlesSubTab: "scanner" })}
              className="min-h-[48px] px-3.5 py-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412] text-left flex items-center gap-2.5 transition-colors"
            >
              <Camera className="w-4 h-4 text-[#7A1C2E] shrink-0" />
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-semibold truncate">Escanear artículo</span>
                <span className="text-[10px] text-[#6E655F] truncate">Cámara o lotes</span>
              </div>
            </button>
          )}

          {!isEmployee && canUsePurchases && !disablePhotoPurchaseImport && (
            <button
              type="button"
              onClick={() =>
                onNavigate("purchases", { purchasesSubTab: "scan_invoice" })
              }
              className="min-h-[48px] px-3.5 py-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412] text-left flex items-center gap-2.5 transition-colors"
            >
              <ShoppingBag className="w-4 h-4 text-[#7A1C2E] shrink-0" />
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-semibold truncate">Escanear factura</span>
                <span className="text-[10px] text-[#6E655F] truncate">Subanexo Compras</span>
              </div>
            </button>
          )}

          {canUseWebOrders && (
            <button
              type="button"
              onClick={() => onNavigate("orders")}
              className="min-h-[48px] px-3.5 py-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412] text-left flex items-center justify-between gap-2 transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <ClipboardList className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-semibold truncate">Pedidos Web</span>
                  <span className="text-[10px] text-[#6E655F] truncate">
                    {pendingWebOrdersCount > 0
                      ? `${pendingWebOrdersCount} por confirmar`
                      : "Sin pendientes"}
                  </span>
                </div>
              </div>
              {pendingWebOrdersCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-[#DC2626] text-white font-mono text-[10px] font-bold tabular-nums shrink-0">
                  {pendingWebOrdersCount}
                </span>
              )}
            </button>
          )}

          {!isEmployee && canUseCustomers && (
            <button
              type="button"
              onClick={() => onNavigate("customers", { customersSubTab: "debts" })}
              className="min-h-[48px] px-3.5 py-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412] text-left flex items-center gap-2.5 transition-colors"
            >
              <Users className="w-4 h-4 text-[#7A1C2E] shrink-0" />
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-semibold truncate">Cobrar Cta. Cte.</span>
                <span className="text-[10px] text-[#6E655F] font-mono tabular-nums truncate">
                  {customerAlertsSummary.totalAlertsCount > 0
                    ? `${customerAlertsSummary.totalAlertsCount} alerta(s)`
                    : "Cuentas al día"}
                </span>
              </div>
            </button>
          )}

          {!isEmployee && canUseInventory && (
            <button
              type="button"
              onClick={() => onNavigate("articles", { articlesSubTab: "manual" })}
              className="min-h-[48px] px-3.5 py-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412] text-left flex items-center gap-2.5 transition-colors"
            >
              <PackagePlus className="w-4 h-4 text-[#7A1C2E] shrink-0" />
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-semibold truncate">Nuevo artículo</span>
                <span className="text-[10px] text-[#6E655F] truncate">
                  {wines.length} cargados
                </span>
              </div>
            </button>
          )}

          {!isEmployee && !canUseCustomers && canUseCatalog && (
            <button
              type="button"
              onClick={() => onNavigate("catalog")}
              className="min-h-[48px] px-3.5 py-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412] text-left flex items-center gap-2.5 transition-colors"
            >
              <BookOpen className="w-4 h-4 text-[#7A1C2E] shrink-0" />
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-semibold truncate">Catálogo Web</span>
                <span className="text-[10px] text-[#6E655F] truncate">
                  {publishedCatalog?.published ? "Publicado" : "Borrador"}
                </span>
              </div>
            </button>
          )}
        </div>
      </section>

      {/* 3. KPIS DE VENTAS: HOY · SEMANA · MES · PULSO FINANCIERO */}
      <section
        aria-label="Resumen de ventas"
        className={`grid grid-cols-1 sm:grid-cols-2 ${
          canSeeFinancialSummary ? "xl:grid-cols-4" : "xl:grid-cols-3"
        } gap-4`}
      >
        {/* HOY */}
        <article className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-[#6E655F]">
              Venta del día (Hoy)
            </span>
            <TrendingUp className="w-4 h-4 text-[#7A1C2E] shrink-0" />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-2xl sm:text-[26px] font-bold font-mono tabular-nums text-[#171412] leading-none">
              {formatARS(salesSummary.today.total)}
            </span>
            <p className="text-xs text-[#6E655F] font-mono tabular-nums mt-1">
              {salesSummary.today.tickets}{" "}
              {salesSummary.today.tickets === 1 ? "ticket" : "tickets"} · Prom.{" "}
              {formatARS(salesSummary.today.avgTicket)}
            </p>
          </div>
          <div className="pt-2.5 border-t border-[#E6DFD5]/70 flex items-center justify-between gap-2">
            <DeltaBadge
              deltaPct={salesSummary.today.deltaPct}
              comparisonLabel="vs. ayer"
              hasCurrentSales={salesSummary.today.tickets > 0}
              hasPrevSales={salesSummary.today.prevTickets > 0}
            />
            <span className="text-[11px] font-mono text-[#6E655F] tabular-nums">
              {salesSummary.today.units} u.
            </span>
          </div>
        </article>

        {/* SEMANA */}
        <article className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-[#6E655F]">
              Venta de la semana
            </span>
            <Calendar className="w-4 h-4 text-[#7A1C2E] shrink-0" />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-2xl sm:text-[26px] font-bold font-mono tabular-nums text-[#171412] leading-none">
              {formatARS(salesSummary.week.total)}
            </span>
            <p className="text-xs text-[#6E655F] font-mono tabular-nums mt-1">
              {salesSummary.week.tickets}{" "}
              {salesSummary.week.tickets === 1 ? "ticket" : "tickets"} · Prom.{" "}
              {formatARS(salesSummary.week.avgTicket)}
            </p>
          </div>
          <div className="pt-2.5 border-t border-[#E6DFD5]/70 flex items-center justify-between gap-2">
            <DeltaBadge
              deltaPct={salesSummary.week.deltaPct}
              comparisonLabel="vs. sem. ant."
              hasCurrentSales={salesSummary.week.tickets > 0}
              hasPrevSales={salesSummary.week.prevTickets > 0}
            />
            <span className="text-[11px] font-mono text-[#6E655F] tabular-nums">
              Lun–Hoy
            </span>
          </div>
        </article>

        {/* MES */}
        <article className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-[#6E655F]">
              Venta del mes
            </span>
            <BarChart3 className="w-4 h-4 text-[#7A1C2E] shrink-0" />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-2xl sm:text-[26px] font-bold font-mono tabular-nums text-[#171412] leading-none">
              {formatARS(salesSummary.month.total)}
            </span>
            <p className="text-xs text-[#6E655F] font-mono tabular-nums mt-1">
              {salesSummary.month.tickets}{" "}
              {salesSummary.month.tickets === 1 ? "ticket" : "tickets"} · Prom.{" "}
              {formatARS(salesSummary.month.avgTicket)}
            </p>
          </div>
          <div className="pt-2.5 border-t border-[#E6DFD5]/70 flex items-center justify-between gap-2">
            <DeltaBadge
              deltaPct={salesSummary.month.deltaPct}
              comparisonLabel="vs. mes ant."
              hasCurrentSales={salesSummary.month.tickets > 0}
              hasPrevSales={salesSummary.month.prevTickets > 0}
            />
            {salesSummary.month.bestDayLabel && (
              <span
                className="text-[11px] font-mono text-[#6E655F] truncate"
                title={`Mejor día: ${salesSummary.month.bestDayLabel} (${formatARS(salesSummary.month.bestDayTotal)})`}
              >
                Pico: {formatCompactARS(salesSummary.month.bestDayTotal)}
              </span>
            )}
          </div>
        </article>

        {/* PULSO FINANCIERO / MARGEN Y SALDOS (Dueño) */}
        {canSeeFinancialSummary && (
          <article className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-[#6E655F]">
                Margen y saldos del mes
              </span>
              <Scale className="w-4 h-4 text-[#1E6B43] shrink-0" />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-2xl sm:text-[26px] font-bold font-mono tabular-nums text-[#1E6B43] leading-none">
                {salesSummary.month.estimatedMarginPct !== null
                  ? formatARS(salesSummary.month.estimatedMarginAmount)
                  : "Sin costos"}
              </span>
              <p className="text-xs text-[#6E655F] font-mono tabular-nums mt-1">
                {salesSummary.month.estimatedMarginPct !== null
                  ? `Margen est. ${salesSummary.month.estimatedMarginPct.toFixed(1).replace(".", ",")}% (${salesSummary.month.costCoveragePct}% con costo)`
                  : "Cargá costos en artículos o facturas"}
              </p>
            </div>
            <div className="pt-2.5 border-t border-[#E6DFD5]/70 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
              <button
                type="button"
                onClick={() => onNavigate("customers", { customersSubTab: "debts" })}
                className="text-[#1E6B43] hover:underline truncate"
              >
                Cobrar: {formatCompactARS(totalCustomerReceivables)}
              </button>
              <span className="text-[#E6DFD5]">|</span>
              <button
                type="button"
                onClick={() => onNavigate("suppliers", { suppliersSubTab: "debts" })}
                className="text-[#9A5B13] hover:underline truncate"
              >
                Pagar: {formatCompactARS(totalSupplierPayables)}
              </button>
            </div>
          </article>
        )}
      </section>

      {/* 4. GRÁFICOS ANALÍTICOS: TENDENCIA DE VENTAS + TIPO DE COBRO */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* 4A. GRÁFICO DE EVOLUCIÓN DE VENTAS */}
        <article className="xl:col-span-7 bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#171412]">
                Gráfico de ventas
              </h2>
              <p className="text-xs text-[#6E655F] font-mono tabular-nums">
                Total últimos {salesChartDays} días:{" "}
                <strong className="text-[#171412]">
                  {formatARS(dailySales.periodTotal)}
                </strong>{" "}
                · Promedio diario {formatARS(dailySales.avgDaily)}
              </p>
            </div>

            <div className="inline-flex items-center p-1 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] self-start sm:self-auto">
              {([7, 14, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => {
                    setSalesChartDays(days);
                    setHoveredSalesIdx(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    salesChartDays === days
                      ? "bg-[#7A1C2E] text-white"
                      : "text-[#6E655F] hover:text-[#171412]"
                  }`}
                >
                  {days} días
                </button>
              ))}
            </div>
          </div>

          {dailySales.periodTotal === 0 ? (
            <div className="h-[220px] rounded-xl bg-[#FAF8F5] border border-dashed border-[#D9D0C3] flex flex-col items-center justify-center gap-2.5 p-6 text-center">
              <BarChart3 className="w-7 h-7 text-[#6E655F]" />
              <p className="text-sm font-semibold text-[#171412]">
                Todavía no hay ventas en los últimos {salesChartDays} días
              </p>
              <p className="text-xs text-[#6E655F] max-w-sm">
                Cada ticket cobrado en Caja POS aparecerá automáticamente en esta tendencia diaria.
              </p>
              {canUsePos && (
                <button
                  type="button"
                  onClick={() => onNavigate("pos")}
                  className="mt-1 px-3.5 py-2 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F]"
                >
                  Registrar primera venta
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {/* Interactive detail bar */}
              <div className="min-h-[34px] px-3 py-1.5 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2 text-xs">
                {activeHoveredSalesPoint ? (
                  <>
                    <span className="font-semibold text-[#171412] capitalize">
                      {activeHoveredSalesPoint.fullLabel}
                      {activeHoveredSalesPoint.isToday ? " (Hoy)" : ""}
                    </span>
                    <span className="font-mono tabular-nums text-[#7A1C2E] font-bold">
                      {formatARS(activeHoveredSalesPoint.total)}{" "}
                      <span className="font-normal text-[#6E655F]">
                        · {activeHoveredSalesPoint.tickets}{" "}
                        {activeHoveredSalesPoint.tickets === 1 ? "ticket" : "tickets"}
                      </span>
                    </span>
                  </>
                ) : (
                  <span className="text-[#6E655F]">
                    Pasá el cursor o tocá una barra para ver el detalle diario
                  </span>
                )}
              </div>

              <div className="w-full overflow-x-auto">
                <svg
                  viewBox={`0 0 ${salesChartWidth} ${salesChartHeight}`}
                  className="w-full h-56 select-none"
                  role="img"
                  aria-label={`Gráfico de ventas de los últimos ${salesChartDays} días`}
                  onMouseLeave={() => setHoveredSalesIdx(null)}
                >
                  {/* Horizontal gridlines */}
                  {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                    const y = salesPadTop + salesPlotH * (1 - ratio);
                    const tickVal = Math.round(salesMaxY * ratio);
                    return (
                      <g key={ratio}>
                        <line
                          x1={salesPadLeft}
                          y1={y}
                          x2={salesChartWidth - salesPadRight}
                          y2={y}
                          stroke="#E6DFD5"
                          strokeDasharray={ratio === 0 ? undefined : "3 3"}
                          strokeWidth="1"
                        />
                        <text
                          x={salesPadLeft - 6}
                          y={y + 3}
                          textAnchor="end"
                          className="fill-[#6E655F] text-[9px] font-mono"
                        >
                          {formatCompactARS(tickVal)}
                        </text>
                      </g>
                    );
                  })}

                  {/* Average reference line */}
                  {dailySales.avgDaily > 0 && (
                    <line
                      x1={salesPadLeft}
                      y1={
                        salesPadTop +
                        salesPlotH * (1 - Math.min(1, dailySales.avgDaily / salesMaxY))
                      }
                      x2={salesChartWidth - salesPadRight}
                      y2={
                        salesPadTop +
                        salesPlotH * (1 - Math.min(1, dailySales.avgDaily / salesMaxY))
                      }
                      stroke="#9A5B13"
                      strokeDasharray="4 4"
                      strokeWidth="1.2"
                      opacity="0.7"
                    />
                  )}

                  {/* Bars */}
                  {dailySales.points.map((pt, idx) => {
                    const step = salesPlotW / dailySales.points.length;
                    const barW = Math.max(
                      6,
                      Math.min(34, step * (salesChartDays === 30 ? 0.62 : 0.56))
                    );
                    const xCenter = salesPadLeft + step * idx + step / 2;
                    const barX = xCenter - barW / 2;
                    const heightRatio = Math.min(1, pt.total / salesMaxY);
                    const barH = pt.total > 0 ? Math.max(4, salesPlotH * heightRatio) : 2;
                    const barY = salesPadTop + salesPlotH - barH;
                    const isHovered = hoveredSalesIdx === idx;
                    const showLabel =
                      salesChartDays === 7 ||
                      (salesChartDays === 14 && idx % 2 === 0) ||
                      (salesChartDays === 30 && (idx % 5 === 0 || idx === dailySales.points.length - 1));

                    return (
                      <g
                        key={pt.dateIso}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredSalesIdx(idx)}
                        onClick={() =>
                          setHoveredSalesIdx((prev) => (prev === idx ? null : idx))
                        }
                      >
                        <rect
                          x={salesPadLeft + step * idx}
                          y={salesPadTop}
                          width={step}
                          height={salesPlotH}
                          fill={isHovered ? "#7A1C2E" : "transparent"}
                          opacity={isHovered ? "0.06" : "0"}
                        />
                        <rect
                          x={barX}
                          y={barY}
                          width={barW}
                          height={barH}
                          rx={Math.min(5, barW / 2)}
                          fill={
                            pt.total === 0
                              ? "#E6DFD5"
                              : isHovered || pt.isToday
                                ? "#7A1C2E"
                                : "#A64B5B"
                          }
                        />
                        {showLabel && (
                          <text
                            x={xCenter}
                            y={salesChartHeight - 10}
                            textAnchor="middle"
                            className={`text-[9px] font-mono ${
                              isHovered || pt.isToday
                                ? "fill-[#171412] font-bold"
                                : "fill-[#6E655F]"
                            }`}
                          >
                            {pt.axisLabel}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>
          )}
        </article>

        {/* 4B. GRÁFICO POR TIPO DE COBRO */}
        <article className="xl:col-span-5 bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#171412]">
                Cobros por tipo de pago
              </h2>
              <p className="text-xs text-[#6E655F] font-mono tabular-nums">
                {paymentBreakdown.ticketsCount}{" "}
                {paymentBreakdown.ticketsCount === 1 ? "operación" : "operaciones"} ·{" "}
                <strong className="text-[#171412]">
                  {formatARS(paymentBreakdown.total)}
                </strong>
              </p>
            </div>

            <div className="inline-flex items-center p-1 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] self-start sm:self-auto">
              {(
                [
                  ["today", "Hoy"],
                  ["week", "Semana"],
                  ["month", "Mes"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPaymentPeriod(key)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    paymentPeriod === key
                      ? "bg-[#7A1C2E] text-white"
                      : "text-[#6E655F] hover:text-[#171412]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {paymentBreakdown.total === 0 ? (
            <div className="h-[220px] rounded-xl bg-[#FAF8F5] border border-dashed border-[#D9D0C3] flex flex-col items-center justify-center gap-2 p-6 text-center">
              <Wallet className="w-7 h-7 text-[#6E655F]" />
              <p className="text-sm font-semibold text-[#171412]">
                Sin cobros registrados en este período
              </p>
              <p className="text-xs text-[#6E655F]">
                El gráfico desglosa Efectivo, Transferencia, QR, Tarjetas y Cuenta Corriente.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center flex-1">
              {/* Donut Ring */}
              <div className="sm:col-span-5 flex items-center justify-center">
                <div className="relative w-36 h-36">
                  <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90">
                    <circle
                      cx="60"
                      cy="60"
                      r="44"
                      fill="none"
                      stroke="#F2EEE8"
                      strokeWidth="16"
                    />
                    {donutSegments.map((seg) => (
                      <circle
                        key={seg.method}
                        cx="60"
                        cy="60"
                        r="44"
                        fill="none"
                        stroke={seg.color}
                        strokeWidth="16"
                        strokeDasharray={seg.dashArray}
                        strokeDashoffset={seg.dashOffset}
                      />
                    ))}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-[#6E655F]">
                      Total
                    </span>
                    <span className="text-sm font-bold font-mono tabular-nums text-[#171412]">
                      {formatCompactARS(paymentBreakdown.total)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Ranked Method Breakdown */}
              <div className="sm:col-span-7 flex flex-col gap-2.5">
                {paymentBreakdown.items.map((item) => (
                  <div key={item.method} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#171412] min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="text-[#6E655F]">
                          {getPaymentMethodIcon(item.method)}
                        </span>
                        <span className="truncate">{item.shortLabel}</span>
                      </span>
                      <span className="font-mono tabular-nums text-[#171412] font-semibold shrink-0">
                        {formatARS(item.amount)}{" "}
                        <span className="text-[#6E655F] font-normal">
                          ({item.pct.toFixed(0)}%)
                        </span>
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#F2EEE8] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(item.amount > 0 ? 3 : 0, item.pct)}%`,
                          backgroundColor: item.color,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </article>
      </section>

      {/* 5. COMPARATIVO COMPRAS VS. VENTAS (SUPERÁVIT / DÉFICIT / EQUILIBRIO) */}
      {canSeeComparison && (
        <section
          aria-label="Comparativo entre compras y ventas"
          className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4"
        >
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#171412]">
                Comparativo Compras vs. Ventas
              </h2>
              <p className="text-xs text-[#6E655F]">
                Analizá si tu comercio cerró con superávit, déficit o equilibrio en el período elegido.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex flex-wrap items-center p-1 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] gap-0.5">
                {(
                  [
                    ["today", "Hoy"],
                    ["7d", "7 días"],
                    ["month", "Mes actual"],
                    ["prev_month", "Mes ant."],
                    ["3m", "3 meses"],
                    ["year", "Año"],
                    ["custom", "Personalizado"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setCompPreset(key);
                      setHoveredCompIdx(null);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      compPreset === key
                        ? "bg-[#7A1C2E] text-white"
                        : "text-[#6E655F] hover:text-[#171412]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {compPreset === "custom" && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="inline-flex items-center gap-1.5 text-[#6E655F]">
                    <span>Desde</span>
                    <input
                      type="date"
                      value={customCompStart}
                      onChange={(e) => setCustomCompStart(e.target.value)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-[#171412]"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[#6E655F]">
                    <span>Hasta</span>
                    <input
                      type="date"
                      value={customCompEnd}
                      onChange={(e) => setCustomCompEnd(e.target.value)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-[#171412]"
                    />
                  </label>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Grouped SVG Comparison Chart */}
            <div className="lg:col-span-8 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-4">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#171412]">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#7A1C2E]" />
                    <span>Ventas</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#171412]">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#5B524B]" />
                    <span>Compras</span>
                  </span>
                </div>
                <span className="text-[11px] font-mono text-[#6E655F]">
                  {comparisonReport.startIso} al {comparisonReport.endIso} · Agrupado por{" "}
                  {comparisonReport.granularity === "day"
                    ? "día"
                    : comparisonReport.granularity === "week"
                      ? "semana"
                      : "mes"}
                </span>
              </div>

              {comparisonReport.salesTotal === 0 &&
              comparisonReport.purchasesTotal === 0 ? (
                <div className="h-[225px] rounded-xl bg-[#FAF8F5] border border-dashed border-[#D9D0C3] flex flex-col items-center justify-center gap-2 p-6 text-center">
                  <Scale className="w-7 h-7 text-[#6E655F]" />
                  <p className="text-sm font-semibold text-[#171412]">
                    Sin ventas ni compras registradas en este período
                  </p>
                  <p className="text-xs text-[#6E655F] max-w-md">
                    Probá seleccionar otro rango de fechas o registrá comprobantes en Compras y tickets en Caja POS.
                  </p>
                </div>
              ) : (
                <>
                  <div className="min-h-[34px] px-3 py-1.5 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2 text-xs">
                    {activeHoveredCompBucket ? (
                      <>
                        <span className="font-semibold text-[#171412] capitalize">
                          {activeHoveredCompBucket.fullLabel}
                        </span>
                        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                          <span className="text-[#7A1C2E] font-semibold">
                            Ventas: {formatARS(activeHoveredCompBucket.salesTotal)}
                          </span>
                          <span className="text-[#5B524B] font-semibold">
                            Compras: {formatARS(activeHoveredCompBucket.purchasesTotal)}
                          </span>
                          <span
                            className={`font-bold ${
                              activeHoveredCompBucket.netDiff > 0
                                ? "text-[#1E6B43]"
                                : activeHoveredCompBucket.netDiff < 0
                                  ? "text-[#B91C1C]"
                                  : "text-[#9A5B13]"
                            }`}
                          >
                            {activeHoveredCompBucket.netDiff > 0 ? "+" : ""}
                            {formatARS(activeHoveredCompBucket.netDiff)}
                          </span>
                        </div>
                      </>
                    ) : (
                      <span className="text-[#6E655F]">
                        Pasá el cursor o tocá cualquier grupo de barras para ver Ventas, Compras y Balance neto
                      </span>
                    )}
                  </div>

                  <div className="w-full overflow-x-auto">
                    <svg
                      viewBox={`0 0 ${compChartWidth} ${compChartHeight}`}
                      className="w-full h-56 select-none"
                      role="img"
                      aria-label="Comparativo de compras y ventas por período"
                      onMouseLeave={() => setHoveredCompIdx(null)}
                    >
                      {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                        const y = compPadTop + compPlotH * (1 - ratio);
                        const tickVal = Math.round(compMaxY * ratio);
                        return (
                          <g key={ratio}>
                            <line
                              x1={compPadLeft}
                              y1={y}
                              x2={compChartWidth - compPadRight}
                              y2={y}
                              stroke="#E6DFD5"
                              strokeDasharray={ratio === 0 ? undefined : "3 3"}
                              strokeWidth="1"
                            />
                            <text
                              x={compPadLeft - 6}
                              y={y + 3}
                              textAnchor="end"
                              className="fill-[#6E655F] text-[9px] font-mono"
                            >
                              {formatCompactARS(tickVal)}
                            </text>
                          </g>
                        );
                      })}

                      {comparisonReport.buckets.map((b, idx) => {
                        const count = comparisonReport.buckets.length;
                        const step = compPlotW / Math.max(1, count);
                        const groupW = Math.min(44, Math.max(10, step * 0.68));
                        const barW = Math.max(4, (groupW - 3) / 2);
                        const xCenter = compPadLeft + step * idx + step / 2;
                        const salesX = xCenter - barW - 1.5;
                        const purchX = xCenter + 1.5;

                        const salesH =
                          b.salesTotal > 0
                            ? Math.max(4, compPlotH * Math.min(1, b.salesTotal / compMaxY))
                            : 2;
                        const purchH =
                          b.purchasesTotal > 0
                            ? Math.max(4, compPlotH * Math.min(1, b.purchasesTotal / compMaxY))
                            : 2;

                        const isHovered = hoveredCompIdx === idx;
                        const labelStride = count <= 10 ? 1 : count <= 20 ? 2 : 5;
                        const showLabel =
                          idx % labelStride === 0 || idx === count - 1;

                        return (
                          <g
                            key={b.key}
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredCompIdx(idx)}
                            onClick={() =>
                              setHoveredCompIdx((prev) => (prev === idx ? null : idx))
                            }
                          >
                            <rect
                              x={compPadLeft + step * idx}
                              y={compPadTop}
                              width={step}
                              height={compPlotH}
                              fill={isHovered ? "#171412" : "transparent"}
                              opacity={isHovered ? "0.05" : "0"}
                            />
                            {/* Sales bar */}
                            <rect
                              x={salesX}
                              y={compPadTop + compPlotH - salesH}
                              width={barW}
                              height={salesH}
                              rx={Math.min(4, barW / 2)}
                              fill={b.salesTotal > 0 ? "#7A1C2E" : "#E6DFD5"}
                              opacity={isHovered ? 1 : 0.92}
                            />
                            {/* Purchases bar */}
                            <rect
                              x={purchX}
                              y={compPadTop + compPlotH - purchH}
                              width={barW}
                              height={purchH}
                              rx={Math.min(4, barW / 2)}
                              fill={b.purchasesTotal > 0 ? "#5B524B" : "#E6DFD5"}
                              opacity={isHovered ? 1 : 0.85}
                            />
                            {showLabel && (
                              <text
                                x={xCenter}
                                y={compChartHeight - 10}
                                textAnchor="middle"
                                className={`text-[9px] font-mono ${
                                  isHovered
                                    ? "fill-[#171412] font-bold"
                                    : "fill-[#6E655F]"
                                }`}
                              >
                                {b.label}
                              </text>
                            )}
                          </g>
                        );
                      })}
                    </svg>
                  </div>
                </>
              )}
            </div>

            {/* Balance Diagnosis Card */}
            <div className="lg:col-span-4 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-4 sm:p-5 flex flex-col justify-between gap-4">
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-[#6E655F]">
                    Resultado del período
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-bold uppercase tracking-wider ${
                      comparisonReport.status === "surplus"
                        ? "bg-[#ECFDF5] text-[#1E6B43] border border-[#A7F3D0]"
                        : comparisonReport.status === "deficit"
                          ? "bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]"
                          : "bg-[#FFFBEB] text-[#9A5B13] border border-[#FDE68A]"
                    }`}
                  >
                    {comparisonReport.status === "surplus"
                      ? "Superávit"
                      : comparisonReport.status === "deficit"
                        ? "Déficit"
                        : "Igualado"}
                  </span>
                </div>

                <div className="flex items-baseline gap-2">
                  {comparisonReport.status === "surplus" ? (
                    <TrendingUp className="w-5 h-5 text-[#1E6B43] shrink-0 self-center" />
                  ) : comparisonReport.status === "deficit" ? (
                    <TrendingDown className="w-5 h-5 text-[#B91C1C] shrink-0 self-center" />
                  ) : (
                    <Scale className="w-5 h-5 text-[#9A5B13] shrink-0 self-center" />
                  )}
                  <span
                    className={`text-2xl font-bold font-mono tabular-nums ${
                      comparisonReport.status === "surplus"
                        ? "text-[#1E6B43]"
                        : comparisonReport.status === "deficit"
                          ? "text-[#B91C1C]"
                          : "text-[#9A5B13]"
                    }`}
                  >
                    {comparisonReport.netDiff > 0 ? "+" : ""}
                    {formatARS(comparisonReport.netDiff)}
                  </span>
                </div>

                <p className="text-xs text-[#564243] leading-relaxed">
                  {comparisonReport.status === "surplus"
                    ? comparisonReport.marginOverPurchasesPct !== null
                      ? `Tus ventas superaron a tus compras en ${formatARS(comparisonReport.absDiff)} (+${comparisonReport.marginOverPurchasesPct.toFixed(1).replace(".", ",")}% sobre lo invertido).`
                      : `Tus ventas acumulan ${formatARS(comparisonReport.absDiff)} sin compras registradas en el período.`
                    : comparisonReport.status === "deficit"
                      ? `Invertiste ${formatARS(comparisonReport.absDiff)} más en compras que lo vendido en este tramo.`
                      : "Las ventas y las compras están igualadas en este período."}
                </p>

                {/* Head-to-head ratio bar */}
                <div className="flex flex-col gap-1.5 pt-1">
                  <div className="h-2.5 w-full rounded-full bg-[#E6DFD5] overflow-hidden flex">
                    <div
                      className="h-full bg-[#7A1C2E] transition-all duration-300"
                      style={{ width: `${salesShareBarPct}%` }}
                      title={`Ventas ${salesShareBarPct}%`}
                    />
                    <div
                      className="h-full bg-[#5B524B] transition-all duration-300"
                      style={{ width: `${100 - salesShareBarPct}%` }}
                      title={`Compras ${100 - salesShareBarPct}%`}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#6E655F]">
                    <span>Ventas ({salesShareBarPct}%)</span>
                    <span>Compras ({100 - salesShareBarPct}%)</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-2 pt-3 border-t border-[#E6DFD5]">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#6E655F]">
                    Ventas ({comparisonReport.salesCount}{" "}
                    {comparisonReport.salesCount === 1 ? "ticket" : "tickets"})
                  </span>
                  <span className="font-mono tabular-nums font-bold text-[#7A1C2E]">
                    {formatARS(comparisonReport.salesTotal)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#6E655F]">
                    Compras ({comparisonReport.purchasesCount}{" "}
                    {comparisonReport.purchasesCount === 1
                      ? "comprobante"
                      : "comprobantes"}
                    )
                  </span>
                  <span className="font-mono tabular-nums font-bold text-[#171412]">
                    {formatARS(comparisonReport.purchasesTotal)}
                  </span>
                </div>
                {comparisonReport.coverageRatioPct !== null && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#6E655F]">Cobertura ventas / compras</span>
                    <span className="font-mono tabular-nums font-semibold text-[#171412]">
                      {comparisonReport.coverageRatioPct.toFixed(1).replace(".", ",")}%
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => onNavigate("purchases", { purchasesSubTab: "control" })}
                    className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[11px] font-semibold text-[#171412] transition-colors"
                  >
                    Ver Compras
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate("sales")}
                    className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[11px] font-semibold text-[#171412] transition-colors"
                  >
                    Ver Ventas
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 6. OTRAS OPCIONES ÚTILES: ALERTAS · TOP PRODUCTOS · ACTIVIDAD RECIENTE */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* 6A. ALERTAS OPERATIVAS ACCIONABLES */}
        <article className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#171412]">
                Alertas y pendientes
              </h2>
              <p className="text-xs text-[#6E655F]">
                Accesos directos a puntos que requieren atención
              </p>
            </div>
            <AlertTriangle className="w-4 h-4 text-[#9A5B13] shrink-0" />
          </div>

          <div className="flex flex-col gap-2">
            {canUseInventory && (
              <button
                type="button"
                onClick={() =>
                  onNavigate("articles", { articlesSubTab: "inventory" })
                }
                className="w-full p-3 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] hover:border-[#7A1C2E]/40 text-left flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Package
                    className={`w-4 h-4 shrink-0 ${
                      stockHealth.outOfStockCount > 0
                        ? "text-[#B91C1C]"
                        : stockHealth.lowStockCount > 0
                          ? "text-[#9A5B13]"
                          : "text-[#1E6B43]"
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#171412] truncate">
                      Estado de inventario
                    </p>
                    <p className="text-[11px] text-[#6E655F] font-mono tabular-nums truncate">
                      {stockHealth.outOfStockCount > 0 || stockHealth.lowStockCount > 0
                        ? `${stockHealth.outOfStockCount} sin stock · ${stockHealth.lowStockCount} stock bajo`
                        : `${stockHealth.totalSkus} artículos con stock saludable`}
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#6E655F] shrink-0" />
              </button>
            )}

            {canUseWebOrders && (
              <button
                type="button"
                onClick={() => onNavigate("orders")}
                className="w-full p-3 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] hover:border-[#7A1C2E]/40 text-left flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <ClipboardList
                    className={`w-4 h-4 shrink-0 ${
                      pendingWebOrdersCount > 0 ? "text-[#B91C1C]" : "text-[#1E6B43]"
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#171412] truncate">
                      Pedidos Web
                    </p>
                    <p className="text-[11px] text-[#6E655F] font-mono tabular-nums truncate">
                      {pendingWebOrdersCount > 0
                        ? `${pendingWebOrdersCount} pedido(s) pendiente(s) de confirmar`
                        : "Sin pedidos pendientes"}
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#6E655F] shrink-0" />
              </button>
            )}

            {!isEmployee && canUseSuppliers && (
              <button
                type="button"
                onClick={() =>
                  onNavigate("suppliers", { suppliersSubTab: "debts" })
                }
                className="w-full p-3 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] hover:border-[#7A1C2E]/40 text-left flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Building2
                    className={`w-4 h-4 shrink-0 ${
                      supplierAlertsSummary.totalAlertsCount > 0
                        ? "text-[#9A5B13]"
                        : "text-[#1E6B43]"
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#171412] truncate">
                      Vencimientos de proveedores
                    </p>
                    <p className="text-[11px] text-[#6E655F] font-mono tabular-nums truncate">
                      {supplierAlertsSummary.totalAlertsCount > 0
                        ? `${supplierAlertsSummary.totalAlertsCount} alerta(s) · ${formatARS(totalSupplierPayables)}`
                        : "Sin facturas próximas o vencidas"}
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#6E655F] shrink-0" />
              </button>
            )}

            {!isEmployee && canUseCustomers && (
              <button
                type="button"
                onClick={() =>
                  onNavigate("customers", { customersSubTab: "debts" })
                }
                className="w-full p-3 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] hover:border-[#7A1C2E]/40 text-left flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Users
                    className={`w-4 h-4 shrink-0 ${
                      customerAlertsSummary.totalAlertsCount > 0
                        ? "text-[#9A5B13]"
                        : "text-[#1E6B43]"
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#171412] truncate">
                      Cuentas corrientes de clientes
                    </p>
                    <p className="text-[11px] text-[#6E655F] font-mono tabular-nums truncate">
                      {customerAlertsSummary.totalAlertsCount > 0
                        ? `${customerAlertsSummary.totalAlertsCount} vencimiento(s) · ${formatARS(totalCustomerReceivables)}`
                        : "Cuentas corrientes al día"}
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#6E655F] shrink-0" />
              </button>
            )}

            {!isEmployee && (
              <button
                type="button"
                onClick={() => onNavigate("promotions")}
                className="w-full p-3 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] hover:border-[#7A1C2E]/40 text-left flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Tag className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#171412] truncate">
                      Promociones y combos
                    </p>
                    <p className="text-[11px] text-[#6E655F] font-mono tabular-nums truncate">
                      {activePromosCount > 0
                        ? `${activePromosCount} promoción(es) activa(s)`
                        : "Sin promociones activas"}
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#6E655F] shrink-0" />
              </button>
            )}

            {!isEmployee && canUseAdvancedReports && (
              <button
                type="button"
                onClick={onOpenExport}
                className="w-full p-3 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] hover:border-[#7A1C2E]/40 text-left flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Download className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#171412] truncate">
                      Exportar listas y precios
                    </p>
                    <p className="text-[11px] text-[#6E655F] truncate">
                      Excel, PDF o respaldo completo
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#6E655F] shrink-0" />
              </button>
            )}
          </div>
        </article>

        {/* 6B. TOP 5 PRODUCTOS MÁS VENDIDOS */}
        <article className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#171412]">
                  Más vendidos
                </h2>
                <p className="text-xs text-[#6E655F]">
                  Ranking por facturación y stock restante
                </p>
              </div>
              <div className="inline-flex items-center p-1 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5]">
                {(
                  [
                    ["week", "Sem."],
                    ["month", "Mes"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTopPeriod(key)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                      topPeriod === key
                        ? "bg-[#7A1C2E] text-white"
                        : "text-[#6E655F] hover:text-[#171412]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {topProducts.length === 0 ? (
              <div className="py-10 px-4 rounded-xl bg-[#FAF8F5] border border-dashed border-[#D9D0C3] text-center flex flex-col items-center gap-2">
                <CheckCircle2 className="w-6 h-6 text-[#6E655F]" />
                <p className="text-xs font-semibold text-[#171412]">
                  Aún no hay productos vendidos en este período
                </p>
                <p className="text-[11px] text-[#6E655F]">
                  Aquí verás los artículos líderes para anticipar reposición.
                </p>
              </div>
            ) : (
              <div className="flex flex-col divide-y divide-[#E6DFD5]/70">
                {topProducts.map((prod, idx) => (
                  <div
                    key={`${prod.wineId}-${idx}`}
                    className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-6 h-6 rounded-lg bg-[#FAF8F5] border border-[#E6DFD5] text-[11px] font-mono font-bold text-[#7A1C2E] flex items-center justify-center shrink-0 tabular-nums">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#171412] truncate">
                          {prod.nombre}
                        </p>
                        <p className="text-[11px] text-[#6E655F] font-mono tabular-nums truncate">
                          {prod.unitsSold} u. vendidas
                          {prod.currentStock !== null && (
                            <>
                              {" · "}
                              <span
                                className={
                                  prod.outOfStock
                                    ? "text-[#B91C1C] font-semibold"
                                    : prod.currentStock <= 3
                                      ? "text-[#9A5B13] font-semibold"
                                      : ""
                                }
                              >
                                Stock: {prod.currentStock}
                              </span>
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-bold font-mono tabular-nums text-[#171412] shrink-0">
                      {formatARS(prod.revenue)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {canUseInventory && (
            <button
              type="button"
              onClick={() =>
                onNavigate("articles", { articlesSubTab: "inventory" })
              }
              className="w-full min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] flex items-center justify-center gap-1.5 transition-colors"
            >
              <span>Ver inventario completo</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </article>

        {/* 6C. ACTIVIDAD RECIENTE (ÚLTIMOS TICKETS) */}
        <article className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#171412]">
                  Actividad reciente
                </h2>
                <p className="text-xs text-[#6E655F]">
                  Últimos tickets cobrados en Caja POS
                </p>
              </div>
              <Receipt className="w-4 h-4 text-[#7A1C2E] shrink-0" />
            </div>

            {recentSales.length === 0 ? (
              <div className="py-10 px-4 rounded-xl bg-[#FAF8F5] border border-dashed border-[#D9D0C3] text-center flex flex-col items-center gap-2">
                <Receipt className="w-6 h-6 text-[#6E655F]" />
                <p className="text-xs font-semibold text-[#171412]">
                  Todavía no hay tickets emitidos
                </p>
                {canUsePos && (
                  <button
                    type="button"
                    onClick={() => onNavigate("pos")}
                    className="mt-1 px-3 py-1.5 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F]"
                  >
                    Abrir Caja POS
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-col divide-y divide-[#E6DFD5]/70">
                {recentSales.map((sale) => {
                  const fiscalInv = fiscalInvoiceMap.get(sale.id);
                  return (
                    <button
                      key={sale.id}
                      type="button"
                      onClick={() => setPreviewSale(sale)}
                      className="py-2.5 first:pt-0 last:pb-0 w-full text-left flex items-center justify-between gap-3 hover:bg-[#FAF8F5] rounded-lg px-1.5 -mx-1.5 transition-colors"
                    >
                      <div className="min-w-0 flex flex-col">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#171412]">
                          {fiscalInv ? (
                            <span className="font-mono tabular-nums text-emerald-700">
                              AFIP {fiscalInv.cbteLetra} {fiscalInv.cbteFormatted}
                            </span>
                          ) : (
                            <span className="font-mono tabular-nums text-[#7A1C2E]">
                              #{formatTicketNumber(sale.ticketNumber)}
                            </span>
                          )}
                          <span>·</span>
                          <span className="truncate">
                            {sale.customerName || "Consumidor Final"}
                          </span>
                        </div>
                        <span className="text-[11px] text-[#6E655F] font-mono tabular-nums truncate">
                          {new Date(sale.createdAt).toLocaleString("es-AR", {
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}{" "}
                          · {sale.paymentMethod}
                          {fiscalInv?.cae ? ` · CAE ${fiscalInv.cae}` : ""}
                          {sale.soldByName ? ` · Cobró: ${sale.soldByName}` : ""}
                        </span>
                      </div>
                      <span
                        className={`text-xs font-bold font-mono tabular-nums shrink-0 ${
                          sale.total < 0 ? "text-amber-700" : "text-[#171412]"
                        }`}
                      >
                        {formatARS(sale.total)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {!isEmployee && (
            <button
              type="button"
              onClick={() => onNavigate("sales")}
              className="w-full min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] flex items-center justify-center gap-1.5 transition-colors"
            >
              <span>Ver historial en Ventas</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </article>
      </section>

      {/* MODAL VISTA PREVIA DE TICKET / COMPROBANTE RECIENTE */}
      {previewSale && (() => {
        const matchedFiscalInv = fiscalInvoiceMap.get(previewSale.id);
        return (
          <div
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="bg-[#FAF8F5] border border-[#E6DFD5] rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto p-5 flex flex-col gap-4 shadow-xl">
              <div className="flex items-center justify-between border-b border-[#E6DFD5] pb-3">
                <div>
                  <h3 className="text-base font-bold text-[#171412]">
                    {matchedFiscalInv
                      ? `${matchedFiscalInv.isCreditNote ? "NC" : "Factura"} ${matchedFiscalInv.cbteLetra} ${matchedFiscalInv.cbteFormatted}`
                      : `Ticket #${formatTicketNumber(previewSale.ticketNumber)}`}
                  </h3>
                  <p className="text-xs text-[#6E655F] font-mono">
                    {new Date(previewSale.createdAt).toLocaleString("es-AR")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewSale(null)}
                  aria-label="Cerrar vista previa"
                  className="p-1.5 rounded-lg text-[#6E655F] hover:text-[#171412] hover:bg-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="bg-white border border-[#E6DFD5] rounded-xl p-3 flex justify-center overflow-x-auto">
                {matchedFiscalInv ? (
                  <ThermalReceiptPreview
                    arcaInvoice={matchedFiscalInv}
                    template={posConfig}
                  />
                ) : (
                  <ThermalReceiptPreview sale={previewSale} template={posConfig} />
                )}
              </div>

              <div className="flex items-center justify-end gap-2">
                {!isEmployee && (
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewSale(null);
                      onNavigate("sales");
                    }}
                    className="min-h-[40px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8]"
                  >
                    Ir a Ventas
                  </button>
                )}
                {!matchedFiscalInv && (
                  <button
                    type="button"
                    onClick={() => onTriggerSystemPrint(previewSale)}
                    className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Imprimir ticket</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
