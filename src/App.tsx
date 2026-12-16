import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  BellRing,
  BookMarked,
  BookOpen,
  Boxes,
  Building2,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Cloud,
  Copy,
  Crown,
  Download,
  FileText,
  FileUp,
  Globe,
  History,
  Home,
  Landmark,
  LayoutGrid,
  ListChecks,
  Lock,
  LogIn,
  LogOut,
  MonitorDown,
  MoreVertical,
  Package,
  PackagePlus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Store,
  Tag,
  TrendingUp,
  Truck,
  User as UserIcon,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import {
  appendWineChangeHistory,
  appendWinePriceHistoryIfChanged,
  isWineDiscontinued,
  migrateLegacyWineVariantsToIndependentArticles,
  type AppTab,
  type BackgroundScanJob,
  type CustomWineList,
  type PosSale,
  type PosTicketTemplate,
  type PublicCatalogPriceTier,
  type PublicCatalogSummary,
  type ScannerCaptureMode,
  type ShippingZone,
  type WebOrder,
  type WebOrderStatus,
  type WineItem,
} from "./types/wine";
import type { ArcaConfig, ArcaInvoiceRecord } from "./types/arca";
import {
  buildArcaInvoiceRecordFromAuthorized,
  commitArcaCreditNoteWithStockReturn,
  commitArcaInvoiceWithStockUpdate,
  deleteArcaCashShiftInFirestore,
  saveArcaCashShiftInFirestore,
  subscribeArcaConfig,
  subscribeUserArcaCashShifts,
  subscribeUserArcaInvoices,
} from "./lib/arcaStore";
import {
  appendMovementToArcaCashShift,
  buildClosedArcaCashShiftRecord,
  createOpenArcaCashShiftRecord,
  saveActiveArcaShift,
  saveArcaShiftsHistory,
  splitActiveAndClosedArcaCashShifts,
} from "./lib/arcaCashShiftStore";
import {
  flushArcaContingencyQueue,
  loadLocalArcaContingencySync,
  removeArcaContingencyVoucher,
  retryArcaContingencyVoucher,
  subscribeArcaContingencyQueue,
  type ArcaPendingContingencyVoucher,
} from "./lib/arcaContingencyStore";
import {
  getEffectiveCheckStatus,
  getTodayIsoDate,
  isEffectiveSupplierPayment,
  type ArticlesSubTab,
  type CheckStatus,
  type CreditNote,
  type CreditNoteItem,
  type Customer,
  type CustomerDebtMovement,
  type CustomersSubTab,
  type ErpAlertConfig,
  type PurchasePriceDecision,
  type PurchaseRecord,
  type PurchasesSubTab,
  type Supplier,
  type SupplierPayment,
  type SuppliersSubTab,
} from "./types/erp";
import type { PromotionRule, PromotionType } from "./types/promotions";
import { formatQuoteNumber, type QuoteRecord } from "./types/quotes";
import type {
  CashDenominationBreakdown,
  CashMovementType,
  CashShift,
} from "./types/cashShift";
import {
  appendMovementToCashShift,
  buildClosedCashShiftRecord,
  createOpenCashShiftRecord,
  saveActiveShift,
  saveShiftsHistory,
  splitActiveAndClosedCashShifts,
} from "./lib/cashShiftStore";
import { findDuplicateCandidate, formatARS, syncWinesSnapshotToIndexedDb } from "./lib/storage";
import {
  auth,
  ensureUserProfile,
  FIRESTORE_UPGRADE_URL,
  formatFirestoreUserError,
  googleProvider,
  isFirestoreOfflineError,
  isFirestoreQuotaError,
  isVerifiedNonAnonymousUser,
  resendCurrentUserVerification,
} from "./lib/firebase";
import {
  addWinesToCustomList,
  applyPurchaseChangesToWines,
  batchUpdateWinePricesInFirestore,
  buildNormalizedPurchaseRecord,
  buildNormalizedQuoteRecord,
  bulkSaveImportedWinesToFirestore,
  bulkUpdateWineStocksInFirestore,
  cancelWebOrderWithStockInFirestore,
  clearAllWinesInFirestore,
  commitPosSaleWithStockUpdate,
  completeWebOrderInFirestore,
  computeCreditNoteStockRestorations,
  confirmWebOrderWithStockInFirestore,
  createCloudBackupSnapshot,
  createCreditNoteWithStockReturnInFirestore,
  createCustomerDebtMovementInFirestore,
  createCustomWineList,
  createSecondaryPublicCatalog,
  createSupplierPaymentInFirestore,
  createWineInFirestore,
  deleteCashShiftInFirestore,
  deleteCustomerDebtMovementInFirestore,
  deleteCustomerInFirestore,
  deleteCustomWineList,
  deletePosSaleInFirestore,
  deletePromotionInFirestore,
  deletePurchaseWithStockInFirestore,
  deleteQuoteInFirestore,
  deleteSecondaryPublicCatalog,
  deleteSupplierInFirestore,
  deleteSupplierPaymentInFirestore,
  deleteWineInFirestore,
  getSecondaryCatalogIdForOwner,
  incrementPosQuoteNumberInFirestore,
  incrementPosTicketNumberInFirestore,
  loadErpAlertConfigFromFirestore,
  loadLocalErpAlertConfig,
  markQuoteInvoicedInFirestore,
  migrateLocalWinesToFirestore,
  publishListToPublicCatalog,
  publishPromotionsToPublicCatalog,
  removeWineFromCustomList,
  sanitizeFirestoreId,
  saveCashShiftInFirestore,
  saveCustomerInFirestore,
  saveErpAlertConfigToFirestore,
  saveLocalErpAlertConfig,
  savePosConfigToFirestore,
  savePromotionInFirestore,
  savePublicCatalogShippingZones,
  savePublicStorefrontSettings,
  savePurchaseWithStockInFirestore,
  saveQuoteInFirestore,
  saveSupplierInFirestore,
  setCustomWineListProducts,
  setPublicCatalogPublishedState,
  subscribePosConfigFromFirestore,
  subscribeUserCashShifts,
  subscribeUserCreditNotes,
  subscribeUserCustomerDebtMovements,
  subscribeUserCustomers,
  subscribeUserPosSales,
  subscribeUserPromotions,
  subscribeUserPublicCatalogs,
  subscribeUserPurchases,
  subscribeUserQuotes,
  subscribeUserSupplierPayments,
  subscribeUserSuppliers,
  subscribeUserWebOrders,
  subscribeUserWineLists,
  subscribeUserWines,
  updateCustomWineListMetadata,
  updateCustomerDebtCheckStatusInFirestore,
  updatePosSaleInFirestore,
  updateSupplierPaymentCheckStatusInFirestore,
  updateWebOrderStatusInFirestore,
  updateWineInFirestore,
  voidPosSaleInFirestore,
  type BatchWinePriceUpdate,
  type PosStockDecrementUpdate,
  type WebOrderHistoryActor,
  type WineStockBatchUpdateItem,
} from "./lib/firestoreStore";
import {
  applySupplierPaymentDeltaToPurchase,
  buildNormalizedCustomerDebtMovementRecord,
  buildNormalizedCustomerRecord,
  buildNormalizedSupplierPaymentRecord,
  buildNormalizedSupplierRecord,
  enqueueAndExecuteSyncOp,
  flushPendingSyncQueue,
  getPendingEntityIdsByPrefix,
  getSyncQueueOpsSync,
  loadLocalErpSnapshot,
  loadLocalErpSnapshotSync,
  loadLocalPosSalesIdbSnapshot,
  loadLocalWinesIdbSnapshot,
  mergeRemoteRecordsWithQueue,
  runSyncRuleEpochMigrationIfNeeded,
  saveLocalErpSnapshot,
  saveLocalPosSalesIdbSnapshot,
  saveLocalWinesIdbSnapshot,
  subscribeSyncQueueState,
  type QueuedSyncOp,
  type SyncQueueSnapshotState,
} from "./lib/offlineSyncQueue";
import {
  loadLocalPosPrinterPrefs,
  loadLocalPosSalesCache,
  loadLocalPosTicketTemplate,
  saveLocalPosSalesCache,
  saveLocalPosTicketTemplate,
} from "./lib/posPrinter";
import { findAndOpenAuthorizedSerialPrinter } from "./lib/barcodeUtils";
import {
  printEscPosQuoteToSerial,
  printQuoteToNetworkEndpoint,
} from "./lib/quoteExport";
import {
  evaluateCustomerAlerts,
  evaluateSupplierAlerts,
} from "./lib/erpAlerts";
import {
  loadWebOrdersSoundMuted,
  playNewWebOrderChime,
  saveWebOrdersSoundMuted,
} from "./lib/webAudioAlert";
import {
  createPlanRequest,
  ensureComercioConfigDoc,
  ensureSaasTenantForOwner,
  loadCachedSaasTenant,
  loadCachedSaasTenantAsync,
  loadCachedTenantSession,
  loadCachedTenantSessionAsync,
  refreshTenantEntitlementFromServer,
  resolveUserTenantSession,
  revalidateUserTenantSessionFromServer,
  saveCachedTenantSession,
  subscribeCurrentEmployeeLink,
  subscribeTenantAiUsage,
  subscribeTenantEmployees,
  subscribeTenantEntitlement,
  subscribeSaasGlobalConfig,
  updateComercioCompartirGlobal,
  updateTenantGlobalCatalogSetting,
} from "./lib/saasStore";
import { logTenantAuditEvent } from "./lib/auditLogStore";
import { syncDeviceHeartbeat } from "./lib/deviceIdentity";
import {
  checkGranularPermission,
  checkTenantAccess,
  getCurrentArgentinaMonthKey,
  isModuleEnabledForTenant,
  SAAS_PLANS,
  validateCanCreateProduct,
  validateCanRegisterPosSale,
  validateCanUseAiScan,
  type EmployeeLink,
  type ResolvedTenantSession,
  type SaasGlobalConfig,
  type SaasPlanId,
  type SaasTenant,
  type TenantAiUsage,
} from "./types/saas";
import { useBackgroundScanQueue } from "./hooks/useBackgroundScanQueue";
import {
  useListImport,
  type BulkImportCommitProgress,
  type BulkImportCommitResult,
} from "./hooks/useListImport";
import {
  downloadMultiCategoryImportTemplate,
  exportSkippedImportRowsCsv,
} from "./lib/exportUtils";
import { useWineCacheSync } from "./hooks/useWineCacheSync";
import CameraScanner from "./components/CameraScanner";
import DashboardView, { type DashboardNavigateOptions } from "./components/DashboardView";
import InventoryView from "./components/InventoryView";
import LandingPageView from "./components/LandingPageView";
import ManualArticleView from "./components/ManualArticleView";
import type { PromoDraftRequest } from "./components/PromotionsView";
import QuoteA4PrintSheet from "./components/QuoteA4PrintSheet";
import ThermalReceiptPreview from "./components/ThermalReceiptPreview";
import WebOrdersView from "./components/WebOrdersView";
import WineDetailModal from "./components/WineDetailModal";
import ListImportModal from "./components/ListImportModal";
import BackupRecoveryModal from "./components/BackupRecoveryModal";
import { resolveOrProposeGlobalArticle } from "./lib/globalCatalogV2";
import DuplicateConfirmModal from "./components/DuplicateConfirmModal";
import PublishCatalogModal from "./components/PublishCatalogModal";
import AdminSettingsModal from "./components/AdminSettingsModal";
import TenantMigrationModal from "./components/TenantMigrationModal";
import PrinterSettingsModal from "./components/PrinterSettingsModal";
import {
  OfflineIndicator,
  PWAInstallGuideModal,
  PWAUpdateBanner,
} from "./components/PWAInstallButton";
import { usePWAInstall } from "./hooks/usePWAInstall";
import { SyncStatusIndicator } from "./components/SyncStatusIndicator";

import type { StockUpdateEntry } from "./components/StocksView";
import type { SaveCatalogSettingsInput } from "./components/CatalogHubView";
const CatalogHubView = lazy(() => import("./components/CatalogHubView"));
const CustomersView = lazy(() => import("./components/CustomersView"));
const EmployeesView = lazy(() => import("./components/EmployeesView"));
const ExportView = lazy(() => import("./components/ExportView"));
const GlobalCatalogView = lazy(() => import("./components/GlobalCatalogView"));
const HowToUseView = lazy(() => import("./components/HowToUseView"));
const ImportFromOtherAppView = lazy(() => import("./components/ImportFromOtherAppView"));
const PosView = lazy(() => import("./components/PosView"));
const PromotionsView = lazy(() => import("./components/PromotionsView"));
const PublicCatalogView = lazy(() => import("./components/PublicCatalogView"));
const PurchasesView = lazy(() => import("./components/PurchasesView"));
const QuotesView = lazy(() => import("./components/QuotesView"));
const SalesView = lazy(() => import("./components/SalesView"));
const StocksView = lazy(() => import("./components/StocksView"));
const SuperAdminView = lazy(() => import("./components/SuperAdminView"));
const SuppliersView = lazy(() => import("./components/SuppliersView"));
const ArcaFiscalView = lazy(() => import("./components/ArcaFiscalView"));

function isPublicCatalogPath(): boolean {
  if (typeof window === "undefined") return false;
  const p = window.location.pathname;
  if (!p || p === "/" || p === "/index.html") return false;
  if (p.startsWith("/api/") || p.startsWith("/assets/")) return false;
  const lastSeg = p.split("/").filter(Boolean).pop() || "";
  if (lastSeg.includes(".")) return false;
  return true;
}

export default function App() {
  if (isPublicCatalogPath()) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#FAF8F5] flex items-center justify-center p-6 text-sm text-[#6E655F]">
            Cargando catálogo...
          </div>
        }
      >
        <PublicCatalogView />
      </Suspense>
    );
  }
  return <AuthenticatedCavaScanApp />;
}

function AuthenticatedCavaScanApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // SaaS Multi-Tenant Session & Entitlement State
  const [tenantSession, setTenantSession] = useState<ResolvedTenantSession | null>(null);
  const [tenantSessionReady, setTenantSessionReady] = useState(false);
  const [tenantEntitlement, setTenantEntitlement] = useState<SaasTenant | null>(null);
  const [globalConfig, setGlobalConfig] = useState<SaasGlobalConfig>({
    disablePdfArticleImportGlobal: false,
    disablePhotoPurchaseImportGlobal: false,
    disableGlobalCatalogGlobal: false,
    bankTransferHolder: "",
    bankTransferCuit: "",
    bankTransferBank: "",
    bankTransferCbu: "",
    bankTransferAlias: "",
    bankTransferWhatsapp: "",
    bankTransferInstructions: "",
    updatedAt: "",
  });
  const [tenantAiUsage, setTenantAiUsage] = useState<TenantAiUsage | null>(null);

  useEffect(() => {
    if (!user?.uid) return;
    const unsub = subscribeSaasGlobalConfig(
      (cfg) => setGlobalConfig(cfg),
      (err) => console.warn("Global config load warning:", err)
    );
    return () => unsub();
  }, [user?.uid]);
  const [tenantEmployees, setTenantEmployees] = useState<EmployeeLink[]>([]);
  const [pendingReqStoreName, setPendingReqStoreName] = useState("");
  const [pendingReqPlanId, setPendingReqPlanId] = useState<Exclude<SaasPlanId, "trial">>("comercio");
  const [pendingReqWhatsapp, setPendingReqWhatsapp] = useState("");
  const [pendingReqSenderName, setPendingReqSenderName] = useState("");
  const [pendingReqTransferRef, setPendingReqTransferRef] = useState("");
  const [copiedBankKey, setCopiedBankKey] = useState<string | null>(null);
  const [pendingReqSending, setPendingReqSending] = useState(false);
  const [pendingReqSent, setPendingReqSent] = useState(false);
  const [pendingReqError, setPendingReqError] = useState<string | null>(null);

  const handleCopyBankDetail = useCallback((key: string, value: string) => {
    if (!value || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(value).then(() => {
      setCopiedBankKey(key);
      window.setTimeout(() => {
        setCopiedBankKey((prev) => (prev === key ? null : prev));
      }, 2200);
    }).catch(() => undefined);
  }, []);

  const [activeTab, setActiveTab] = useState<AppTab>("dashboard");
  const [articlesSubTab, setArticlesSubTab] = useState<ArticlesSubTab>("scanner");
  const [manualGlobalAutocompleteTick, setManualGlobalAutocompleteTick] = useState(0);
  const [manualGlobalAutocompleteBusy, setManualGlobalAutocompleteBusy] = useState(false);
  const [suppliersSubTab, setSuppliersSubTab] = useState<SuppliersSubTab>("list");
  const [customersSubTab, setCustomersSubTab] = useState<CustomersSubTab>("list");
  const [purchasesSubTab, setPurchasesSubTab] = useState<PurchasesSubTab>("register");
  const [expandedSidebarGroup, setExpandedSidebarGroup] = useState<
    "articles" | "suppliers" | "customers" | "purchases" | null
  >(null);
  const [showMobileModulesDrawer, setShowMobileModulesDrawer] = useState(false);

  const [captureMode, setCaptureMode] = useState<ScannerCaptureMode>("photo_batch");
  const [wines, setWines] = useState<WineItem[]>([]);
  const winesRef = useRef<WineItem[]>([]);
  const [customLists, setCustomLists] = useState<CustomWineList[]>([]);
  const customListsRef = useRef<CustomWineList[]>([]);
  const [activeListId, setActiveListId] = useState<string>("all");
  const [publishedCatalogs, setPublishedCatalogs] = useState<PublicCatalogSummary[]>([]);
  const publishedCatalog = publishedCatalogs[0] ?? null;
  const hasAnyPublishedCatalog = useMemo(
    () => publishedCatalogs.some((c) => c.published),
    [publishedCatalogs]
  );
  const storeNameRef = useRef<string | undefined>(undefined);
  storeNameRef.current = publishedCatalog?.storeName;
  const [loading, setLoading] = useState(true);

  // ERP State (Local-First + Firestore-synced)
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const suppliersRef = useRef<Supplier[]>([]);
  suppliersRef.current = suppliers;
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const purchasesRef = useRef<PurchaseRecord[]>([]);
  purchasesRef.current = purchases;
  const [supplierPayments, setSupplierPayments] = useState<SupplierPayment[]>([]);
  const supplierPaymentsRef = useRef<SupplierPayment[]>([]);
  supplierPaymentsRef.current = supplierPayments;
  const [customers, setCustomers] = useState<Customer[]>([]);
  const customersRef = useRef<Customer[]>([]);
  customersRef.current = customers;
  const [customerDebtMovements, setCustomerDebtMovements] = useState<CustomerDebtMovement[]>([]);
  const customerDebtMovementsRef = useRef<CustomerDebtMovement[]>([]);
  customerDebtMovementsRef.current = customerDebtMovements;
  const [creditNotes, setCreditNotes] = useState<CreditNote[]>([]);
  const creditNotesRef = useRef<CreditNote[]>([]);
  creditNotesRef.current = creditNotes;
  const [promotions, setPromotions] = useState<PromotionRule[]>([]);
  const promotionsRef = useRef<PromotionRule[]>([]);
  promotionsRef.current = promotions;
  const [quotes, setQuotes] = useState<QuoteRecord[]>([]);
  const quotesRef = useRef<QuoteRecord[]>([]);
  quotesRef.current = quotes;
  const [pendingQuoteForPos, setPendingQuoteForPos] = useState<QuoteRecord | null>(null);
  const [promoDraftIntent, setPromoDraftIntent] = useState<PromoDraftRequest | null>(null);
  const [editingPurchase, setEditingPurchase] = useState<PurchaseRecord | null>(null);
  const [preselectedPurchaseSupplierId, setPreselectedPurchaseSupplierId] = useState<string | null>(null);
  const [purchaseControlSupplierFilter, setPurchaseControlSupplierFilter] = useState<string>("all");

  const [syncStatus, setSyncStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncQuotaExceeded, setSyncQuotaExceeded] = useState(false);
  const [syncQueueState, setSyncQueueState] = useState<SyncQueueSnapshotState | null>(null);
  const pendingQueueOpsRef = useRef<QueuedSyncOp[]>([]);

  const [selectedWineState, setSelectedWineState] = useState<{
    wine: WineItem;
    autoSearchImages?: boolean;
    sourceErrorJobId?: string;
  } | null>(null);
  const [exportInitialListId, setExportInitialListId] = useState<string | null>(null);
  const [preselectedPaymentTarget, setPreselectedPaymentTarget] = useState<{
    supplierId: string;
    purchaseId?: string;
  } | null>(null);
  const [showListImport, setShowListImport] = useState(false);
  const [showBackups, setShowBackups] = useState(false);
  const [showPublishCatalog, setShowPublishCatalog] = useState(false);
  const [showAdminSettings, setShowAdminSettings] = useState(false);
  const [showPrinterSettings, setShowPrinterSettings] = useState(false);
  const [showTenantMigration, setShowTenantMigration] = useState(false);
  const [verificationSending, setVerificationSending] = useState(false);
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);
  const [publishCatalogInitialListId, setPublishCatalogInitialListId] = useState<string>("all");
  const [publishCatalogTargetId, setPublishCatalogTargetId] = useState<string | undefined>(undefined);
  const [pendingPricingFocusIds, setPendingPricingFocusIds] = useState<string[]>([]);
  const [pendingWizardOpenToken, setPendingWizardOpenToken] = useState(0);
  const [rateLimitBanner, setRateLimitBanner] = useState<string | null>(null);
  const [snoozedDuplicateIds, setSnoozedDuplicateIds] = useState<Set<string>>(
    () => new Set()
  );
  const [explicitDuplicateJobId, setExplicitDuplicateJobId] = useState<
    string | null
  >(null);
  const [remoteSyncedUid, setRemoteSyncedUid] = useState<string | null>(null);
  const dailyAutoBackupRunningRef = useRef<boolean>(false);
  const [posSales, setPosSales] = useState<PosSale[]>([]);
  const posSalesRef = useRef<PosSale[]>([]);
  posSalesRef.current = posSales;
  const [cashShifts, setCashShifts] = useState<CashShift[]>([]);
  const cashShiftsRef = useRef<CashShift[]>([]);
  cashShiftsRef.current = cashShifts;
  const { activeShift: activeCashShift, closedShifts: closedCashShifts } = useMemo(
    () => splitActiveAndClosedCashShifts(cashShifts),
    [cashShifts]
  );
  const [webOrders, setWebOrders] = useState<WebOrder[]>([]);
  const [pendingWebOrderForPos, setPendingWebOrderForPos] = useState<WebOrder | null>(null);
  const [soundMuted, setSoundMuted] = useState<boolean>(() => loadWebOrdersSoundMuted());
  const soundMutedRef = useRef<boolean>(soundMuted);
  soundMutedRef.current = soundMuted;
  const [newOrderToast, setNewOrderToast] = useState<WebOrder | null>(null);
  const webOrdersLoadedRef = useRef<boolean>(false);
  const knownWebOrderIdsRef = useRef<Set<string>>(new Set());

  const [posConfig, setPosConfig] = useState<PosTicketTemplate>(() =>
    loadLocalPosTicketTemplate()
  );
  const posConfigRef = useRef<PosTicketTemplate>(posConfig);
  posConfigRef.current = posConfig;
  const [savingPosConfig, setSavingPosConfig] = useState(false);
  const [erpAlertConfig, setErpAlertConfig] = useState<ErpAlertConfig>(() =>
    loadLocalErpAlertConfig()
  );
  const [printReceiptJob, setPrintReceiptJob] = useState<{
    sale?: PosSale;
    creditNote?: CreditNote;
    quote?: QuoteRecord;
    template: PosTicketTemplate;
  } | null>(null);
  const [printQuoteA4Job, setPrintQuoteA4Job] = useState<{
    quote: QuoteRecord;
    template: PosTicketTemplate;
  } | null>(null);

  const [arcaConfig, setArcaConfig] = useState<ArcaConfig | null>(null);
  const arcaConfigRef = useRef<ArcaConfig | null>(null);
  arcaConfigRef.current = arcaConfig;
  const [arcaInvoices, setArcaInvoices] = useState<ArcaInvoiceRecord[]>([]);
  const arcaInvoicesRef = useRef<ArcaInvoiceRecord[]>([]);
  arcaInvoicesRef.current = arcaInvoices;
  const [arcaCashShifts, setArcaCashShifts] = useState<CashShift[]>([]);
  const arcaCashShiftsRef = useRef<CashShift[]>([]);
  arcaCashShiftsRef.current = arcaCashShifts;
  const { activeShift: activeArcaCashShift, closedShifts: closedArcaCashShifts } = useMemo(
    () => splitActiveAndClosedArcaCashShifts(arcaCashShifts),
    [arcaCashShifts]
  );
  const [arcaContingencyList, setArcaContingencyList] = useState<ArcaPendingContingencyVoucher[]>([]);
  const arcaContingencyRef = useRef<ArcaPendingContingencyVoucher[]>([]);
  arcaContingencyRef.current = arcaContingencyList;
  const [ledgerMode, setLedgerMode] = useState<"fiscal" | "non_fiscal" | "combined">("fiscal");
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)").matches : false
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    if (typeof localStorage === "undefined") return false;
    try {
      return localStorage.getItem("cavascan_pc_sidebar_collapsed_v1") === "true";
    } catch {
      return false;
    }
  });
  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("cavascan_pc_sidebar_collapsed_v1", String(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  }, []);
  const {
    isInstallable: pwaInstallable,
    isInstalled: pwaInstalled,
    install: triggerPwaInstall,
  } = usePWAInstall();
  const [showPwaGuide, setShowPwaGuide] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const desktopHeaderMenuRef = useRef<HTMLDivElement>(null);
  const mobileHeaderMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!headerMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        desktopHeaderMenuRef.current?.contains(target) ||
        mobileHeaderMenuRef.current?.contains(target)
      ) {
        return;
      }
      setHeaderMenuOpen(false);
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setHeaderMenuOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [headerMenuOpen]);

  const handleHeaderInstallClick = useCallback(async () => {
    setHeaderMenuOpen(false);
    if (pwaInstallable) {
      await triggerPwaInstall();
      return;
    }
    setShowPwaGuide(true);
  }, [pwaInstallable, triggerPwaInstall]);
  const pendingWinesRef = useRef<Map<string, WineItem>>(new Map());
  const pendingDeletesRef = useRef<Set<string>>(new Set());
  const pendingOpsCountRef = useRef<Map<string, number>>(new Map());
  const pendingResetToAllRef = useRef<boolean>(false);

  const mergeWithPendingWines = useCallback((remoteItems: WineItem[]): WineItem[] => {
    const queueOps = pendingQueueOpsRef.current;
    const queuedWineDeletes = new Set<string>();
    const queuedWineTouches = new Set<string>();
    const queuedWineSaves = new Map<string, WineItem>();

    for (const op of queueOps) {
      if (op.opType === "delete_wine") {
        queuedWineDeletes.add(op.entityId);
        queuedWineSaves.delete(op.entityId);
      } else if (op.opType === "save_wine" && op.payload?.wine) {
        const w = op.payload.wine as WineItem;
        queuedWineTouches.add(w.id);
        queuedWineSaves.set(w.id, w);
        queuedWineDeletes.delete(w.id);
      } else if (op.opType === "save_purchase" && op.payload?.purchase) {
        const pur = op.payload.purchase as PurchaseRecord;
        for (const it of pur.items) {
          if (it.wineId) queuedWineTouches.add(it.wineId);
        }
      } else if (op.opType === "delete_purchase" && op.payload?.purchase) {
        const pur = op.payload.purchase as PurchaseRecord;
        for (const it of pur.items) {
          if (it.wineId) queuedWineTouches.add(it.wineId);
        }
      } else if (
        (op.opType === "commit_pos_sale" ||
          op.opType === "delete_pos_sale" ||
          op.opType === "create_credit_note" ||
          op.opType === "commit_arca_invoice" ||
          op.opType === "commit_arca_credit_note") &&
        Array.isArray(op.payload?.stockUpdates ?? op.payload?.stockRestorations)
      ) {
        const arr = (op.payload.stockUpdates ?? op.payload.stockRestorations) as PosStockDecrementUpdate[];
        for (const st of arr) {
          if (st?.wineId) queuedWineTouches.add(st.wineId);
        }
      } else if (
        op.opType === "bulk_update_stocks" &&
        Array.isArray(op.payload?.updates)
      ) {
        const arr = op.payload.updates as WineStockBatchUpdateItem[];
        for (const st of arr) {
          if (st?.wineId) queuedWineTouches.add(st.wineId);
        }
      }
    }

    for (const v of arcaContingencyRef.current) {
      if (Array.isArray(v.stockUpdates)) {
        for (const st of v.stockUpdates) {
          if (st?.wineId) queuedWineTouches.add(st.wineId);
        }
      }
    }

    const mergedMap = new Map<string, WineItem>();
    for (const item of remoteItems) {
      if (pendingDeletesRef.current.has(item.id) || queuedWineDeletes.has(item.id)) continue;
      mergedMap.set(item.id, item);
    }

    // Preserve local wine edits / purchase stock deltas while queued ops await Firebase sync
    for (const wineId of queuedWineTouches) {
      if (pendingDeletesRef.current.has(wineId) || queuedWineDeletes.has(wineId)) continue;
      const queuedWine = queuedWineSaves.get(wineId);
      const localLive =
        pendingWinesRef.current.get(wineId) ??
        winesRef.current.find((w) => w.id === wineId) ??
        queuedWine;
      if (localLive) {
        mergedMap.set(wineId, localLive);
      }
    }

    for (const [id, pendingItem] of pendingWinesRef.current.entries()) {
      if (pendingDeletesRef.current.has(id) || queuedWineDeletes.has(id)) continue;
      const inFlight = (pendingOpsCountRef.current.get(id) ?? 0) > 0;
      const inQueue = queuedWineTouches.has(id);
      const remoteHasIt = mergedMap.has(id);
      if (inFlight || inQueue || !remoteHasIt) {
        mergedMap.set(id, pendingItem);
      } else {
        // Remote snapshot now includes the confirmed item and no local write is in flight or queued
        pendingWinesRef.current.delete(id);
      }
    }
    const merged = Array.from(mergedMap.values());
    merged.sort((a, b) => new Date(b.scannedAt).getTime() - new Date(a.scannedAt).getTime());
    return merged;
  }, []);

  const isSuperAdmin = Boolean(user && tenantSession?.isSuperAdmin);
  const isEmployee = Boolean(
    user && tenantSessionReady && tenantSession?.role === "employee" && !isSuperAdmin
  );
  const userUid = user?.uid ?? null;
  const userRef = useRef<User | null>(user);
  userRef.current = user;
  const tenantUid =
    userUid && tenantSessionReady && tenantSession ? tenantSession.cuentaPadreId : null;
  const [lowStockThreshold, setLowStockThreshold] = useState<number>(3);
  useEffect(() => {
    if (typeof localStorage === "undefined") return;
    try {
      const raw = localStorage.getItem(
        `cavascan_low_stock_threshold_${tenantUid || "default"}`
      );
      const parsed = Math.round(Number(raw));
      setLowStockThreshold(
        Number.isFinite(parsed) && parsed >= 1 ? Math.min(500, parsed) : 3
      );
    } catch {
      setLowStockThreshold(3);
    }
  }, [tenantUid]);
  const handleChangeLowStockThreshold = useCallback(
    (nextThreshold: number) => {
      const safe =
        Number.isFinite(nextThreshold) && nextThreshold >= 1
          ? Math.min(500, Math.round(nextThreshold))
          : 3;
      setLowStockThreshold(safe);
      if (typeof localStorage !== "undefined") {
        try {
          localStorage.setItem(
            `cavascan_low_stock_threshold_${tenantUid || "default"}`,
            String(safe)
          );
        } catch {
          // Ignore storage error
        }
      }
    },
    [tenantUid]
  );
  const tenantAccess = checkTenantAccess(tenantEntitlement, tenantSession);
  const currentAiMonthKey = getCurrentArgentinaMonthKey();
  const aiUsedScans =
    tenantAiUsage?.monthKey === currentAiMonthKey ? tenantAiUsage.usedScans : 0;
  const aiQuotaCheck = validateCanUseAiScan(
    tenantEntitlement,
    aiUsedScans,
    1,
    isSuperAdmin
  );
  const aiQuotaInfo = {
    usedScans: aiUsedScans,
    limit: aiQuotaCheck.limit,
    remaining: aiQuotaCheck.remaining,
    isSuperAdmin,
    monthKey: currentAiMonthKey,
  };
  const canUsePos = isModuleEnabledForTenant(tenantEntitlement, "posSales", isSuperAdmin);
  const canUseCatalog = isModuleEnabledForTenant(
    tenantEntitlement,
    "publicCatalog",
    isSuperAdmin
  );
  const canUseWebOrders = isModuleEnabledForTenant(
    tenantEntitlement,
    "webOrders",
    isSuperAdmin
  );
  const canUseAdvancedReports = isModuleEnabledForTenant(
    tenantEntitlement,
    "advancedReports",
    isSuperAdmin
  );
  const canUseInventory = isModuleEnabledForTenant(tenantEntitlement, "inventory", isSuperAdmin);
  const canUseSuppliers = isModuleEnabledForTenant(tenantEntitlement, "suppliers", isSuperAdmin);
  const canUseCustomers = isModuleEnabledForTenant(tenantEntitlement, "customers", isSuperAdmin);
  const canUsePurchases = isModuleEnabledForTenant(tenantEntitlement, "purchases", isSuperAdmin);
  const canUseEmployees = isModuleEnabledForTenant(tenantEntitlement, "employees", isSuperAdmin);
  const canUseQuotes = isModuleEnabledForTenant(tenantEntitlement, "quotes", isSuperAdmin);
  const canViewCost = checkGranularPermission(
    tenantSession,
    tenantEntitlement,
    "inventory",
    "viewCost",
    isSuperAdmin
  );
  const canUseArca = isModuleEnabledForTenant(tenantEntitlement, "arcaFiscal", isSuperAdmin);
  const canViewArca = checkGranularPermission(
    tenantSession,
    tenantEntitlement,
    "arcaFiscal",
    "view",
    isSuperAdmin
  );
  const canIssueArca = checkGranularPermission(
    tenantSession,
    tenantEntitlement,
    "arcaFiscal",
    "issue",
    isSuperAdmin
  );
  const canCreditNoteArca = checkGranularPermission(
    tenantSession,
    tenantEntitlement,
    "arcaFiscal",
    "creditNote",
    isSuperAdmin
  );
  const canConfigureArca = checkGranularPermission(
    tenantSession,
    tenantEntitlement,
    "arcaFiscal",
    "configure",
    isSuperAdmin
  );
  const canCashShiftArca = checkGranularPermission(
    tenantSession,
    tenantEntitlement,
    "arcaFiscal",
    "cashShift",
    isSuperAdmin
  );
  const canSwitchLedgerView = checkGranularPermission(
    tenantSession,
    tenantEntitlement,
    "arcaFiscal",
    "switchLedgerView",
    isSuperAdmin
  );
  const effectiveLedgerMode: "fiscal" | "non_fiscal" | "combined" = ledgerMode;

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const syncViewport = () => setIsMobileViewport(mq.matches);
    syncViewport();
    mq.addEventListener("change", syncViewport);
    return () => mq.removeEventListener("change", syncViewport);
  }, []);

  useEffect(() => {
    const handlePcLedgerShortcuts = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const key = (e.key || "").toLowerCase();
      const code = e.code;
      if (key === "b" || code === "KeyB") {
        e.preventDefault();
        setLedgerMode("fiscal");
        setSyncStatus("saved");
        setSyncMessage("Caja y Sistema: Modo Fiscal ARCA (Alt+B)");
      } else if (key === "n" || code === "KeyN") {
        e.preventDefault();
        setLedgerMode("non_fiscal");
        setSyncStatus("saved");
        setSyncMessage("Caja y Sistema: Modo No Fiscal (Alt+N)");
      } else if (key === "t" || code === "KeyT") {
        e.preventDefault();
        setLedgerMode("combined");
        setSyncStatus("saved");
        setSyncMessage("Caja y Sistema: Modo Consolidado Total (Alt+T)");
      }
    };
    window.addEventListener("keydown", handlePcLedgerShortcuts);
    return () => window.removeEventListener("keydown", handlePcLedgerShortcuts);
  }, []);
  const isPdfArticleImportDisabled = Boolean(
    globalConfig.disablePdfArticleImportGlobal || tenantEntitlement?.disablePdfArticleImport
  );
  const isPhotoPurchaseImportDisabled = Boolean(
    globalConfig.disablePhotoPurchaseImportGlobal || tenantEntitlement?.disablePhotoPurchaseImport
  );
  const isGlobalCatalogDisabled = !isSuperAdmin || Boolean(
    globalConfig.disableGlobalCatalogGlobal || tenantEntitlement?.disableGlobalCatalog
  );

  const renderBlockedModuleMessage = (moduleName: string) => (
    <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 sm:p-12 text-center flex flex-col items-center gap-4 max-w-lg mx-auto my-12 shadow-sm">
      <div className="w-14 h-14 rounded-2xl bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] flex items-center justify-center">
        <Lock className="w-7 h-7" />
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#B91C1C]">
          Módulo bloqueado o no incluido
        </span>
        <h2 className="font-serif text-2xl font-semibold text-[#171412]">
          {moduleName} no disponible en tu paquete
        </h2>
        <p className="text-sm text-[#6E655F] leading-relaxed">
          Este módulo no se encuentra incluido en el paquete actual o debe abonar la cuota correspondiente para continuar utilizándolo.
        </p>
      </div>
      <div className="p-3.5 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] text-xs text-[#6E655F] w-full text-left flex flex-col gap-1">
        <span>Plan actual: <strong className="uppercase text-[#171412]">{tenantEntitlement?.planId ?? "Trial"}</strong></span>
        <span>Estado: <strong className="text-[#171412]">{tenantEntitlement?.status === "suspended" ? "Suspendido" : "Activo / Restringido"}</strong></span>
      </div>
    </div>
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        pendingWinesRef.current.clear();
        pendingDeletesRef.current.clear();
        pendingOpsCountRef.current.clear();
        winesRef.current = [];
        setWines([]);
        customListsRef.current = [];
        setCustomLists([]);
        setPublishedCatalogs([]);
        setPosSales([]);
        setWebOrders([]);
        setPendingWebOrderForPos(null);
        setNewOrderToast(null);
        webOrdersLoadedRef.current = false;
        knownWebOrderIdsRef.current.clear();
        setSuppliers([]);
        setPurchases([]);
        setSupplierPayments([]);
        setCustomers([]);
        setCustomerDebtMovements([]);
        setCreditNotes([]);
        cashShiftsRef.current = [];
        setCashShifts([]);
        setArcaConfig(null);
        arcaInvoicesRef.current = [];
        setArcaInvoices([]);
        arcaCashShiftsRef.current = [];
        setArcaCashShifts([]);
        setArcaContingencyList([]);
        quotesRef.current = [];
        setQuotes([]);
        setPendingQuoteForPos(null);
        setPrintQuoteA4Job(null);
        setEditingPurchase(null);
        setRemoteSyncedUid(null);
        setActiveListId("all");
        setSyncQuotaExceeded(false);
        setSyncQueueState(null);
        pendingQueueOpsRef.current = [];
        setTenantSession(null);
        setTenantSessionReady(false);
        setTenantEntitlement(null);
        setTenantAiUsage(null);
        setTenantEmployees([]);
        setLoading(false);
      }
    });
    return unsub;
  }, []);

  // Resolve tenant role (owner vs employee) + subscribe to SaaS license & employees
  useEffect(() => {
    const currentUser = userRef.current ?? auth.currentUser;
    if (!authReady || !userUid || !currentUser || currentUser.uid !== userUid) {
      setTenantSession(null);
      setTenantSessionReady(false);
      setTenantEntitlement(null);
      setTenantEmployees([]);
      return;
    }

    let active = true;
    const cachedSession = loadCachedTenantSession(userUid);
    if (cachedSession) {
      setTenantSession(cachedSession);
      setTenantSessionReady(true);
      const cachedTenant = loadCachedSaasTenant(cachedSession.cuentaPadreId);
      if (cachedTenant) setTenantEntitlement(cachedTenant);
    } else {
      setTenantSessionReady(false);
      void loadCachedTenantSessionAsync(userUid).then(async (idbSession) => {
        if (!active || !idbSession) return;
        setTenantSession((prev) => prev ?? idbSession);
        const idbTenant = await loadCachedSaasTenantAsync(idbSession.cuentaPadreId);
        if (active && idbTenant) {
          setTenantEntitlement((prev) => prev ?? idbTenant);
        }
        if (active) {
          setTenantSessionReady(true);
        }
      });
    }

    let unsubEntitlement: (() => void) | null = null;
    let unsubEmployees: (() => void) | null = null;
    let unsubEmployeeSelf: (() => void) | null = null;

    void resolveUserTenantSession(currentUser).then(async (resolved) => {
      if (!active) return;
      setTenantSession((prev) => {
        if (
          prev &&
          prev.userUid === resolved.userUid &&
          prev.role === resolved.role &&
          prev.cuentaPadreId === resolved.cuentaPadreId &&
          prev.isSuperAdmin === resolved.isSuperAdmin &&
          prev.accessBlockedReason === resolved.accessBlockedReason &&
          Boolean(prev.employeeRecord) === Boolean(resolved.employeeRecord)
        ) {
          return prev;
        }
        return resolved;
      });

      let ensuredSent = false;
      if (resolved.role === "owner" && !resolved.accessBlockedReason) {
        const cachedTenant = loadCachedSaasTenant(resolved.cuentaPadreId);
        const shouldEnsure =
          !cachedTenant || (resolved.isSuperAdmin && cachedTenant.status !== "active");
        if (shouldEnsure) {
          ensuredSent = true;
          try {
            const ensured = await ensureSaasTenantForOwner(currentUser, storeNameRef.current);
            if (active) {
              setTenantEntitlement(ensured);
              void ensureComercioConfigDoc(resolved.cuentaPadreId, ensured);
            }
          } catch (err) {
            console.warn("Tenant entitlement initialization warning:", err);
          }
        }
      }

      if (!active) return;
      setTenantSessionReady(true);

      unsubEntitlement = subscribeTenantEntitlement(
        resolved.cuentaPadreId,
        (tenant) => {
          if (!active) return;
          if (tenant) {
            setTenantEntitlement(tenant);
            if (resolved.role === "owner" && isVerifiedNonAnonymousUser(currentUser)) {
              void ensureComercioConfigDoc(resolved.cuentaPadreId, tenant);
            }
          } else if (
            !ensuredSent &&
            resolved.role === "owner" &&
            !resolved.accessBlockedReason
          ) {
            ensuredSent = true;
            void ensureSaasTenantForOwner(currentUser, storeNameRef.current)
              .then((ensured) => {
                if (active) {
                  setTenantEntitlement(ensured);
                  void ensureComercioConfigDoc(resolved.cuentaPadreId, ensured);
                }
              })
              .catch(() => undefined);
          }
        },
        (err) => {
          console.warn("Tenant entitlement subscription warning:", err);
        }
      );

      if (resolved.role === "employee") {
        unsubEmployeeSelf = subscribeCurrentEmployeeLink(
          currentUser.email || "",
          (emp) => {
            if (!active) return;
            const nextBlockedReason: "employee_paused" | null =
              emp && emp.active && emp.cuenta_padre_id === resolved.cuentaPadreId
                ? null
                : "employee_paused";
            const updatedSession: ResolvedTenantSession = {
              ...resolved,
              employeeRecord: emp ?? resolved.employeeRecord,
              accessBlockedReason: nextBlockedReason,
            };
            saveCachedTenantSession(currentUser.uid, updatedSession);
            setTenantSession(updatedSession);
          }
        );
      }

      if (resolved.role === "owner" && !resolved.accessBlockedReason) {
        unsubEmployees = subscribeTenantEmployees(
          resolved.cuentaPadreId,
          (list) => {
            if (!active) return;
            setTenantEmployees(list);
          },
          () => undefined
        );
      } else {
        setTenantEmployees([]);
      }
    });

    return () => {
      active = false;
      unsubEntitlement?.();
      unsubEmployees?.();
      unsubEmployeeSelf?.();
    };
  }, [authReady, userUid]);

  // Subscribe to current month AI scan usage for this tenant
  useEffect(() => {
    if (!userUid || !tenantUid) {
      setTenantAiUsage(null);
      return;
    }
    return subscribeTenantAiUsage(
      tenantUid,
      currentAiMonthKey,
      (usage) => setTenantAiUsage(usage),
      () => undefined
    );
  }, [currentAiMonthKey, tenantUid, userUid]);

  // Revalidate cached SaaS license and employee status directly against Firestore server when online
  useEffect(() => {
    const activeUser = userRef.current ?? auth.currentUser;
    if (!authReady || !userUid || !activeUser || activeUser.uid !== userUid) return;

    const revalidateFromServer = () => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (tenantUid) {
        void syncDeviceHeartbeat(tenantUid).catch(() => undefined);
      }
      void revalidateUserTenantSessionFromServer(activeUser).then((freshSession) => {
        if (freshSession) {
          setTenantSession(freshSession);
          void refreshTenantEntitlementFromServer(freshSession.cuentaPadreId).then(
            (freshTenant) => {
              if (freshTenant) setTenantEntitlement(freshTenant);
            }
          );
        } else if (tenantUid) {
          void refreshTenantEntitlementFromServer(tenantUid).then((freshTenant) => {
            if (freshTenant) setTenantEntitlement(freshTenant);
          });
        }
      });
    };

    revalidateFromServer();
    window.addEventListener("online", revalidateFromServer);
    return () => {
      window.removeEventListener("online", revalidateFromServer);
    };
  }, [authReady, tenantUid, userUid]);

  // Enforce strict role-based tab isolation for employees and non-superadmins
  useEffect(() => {
    if (!userUid || !tenantSessionReady) return;
    if (isEmployee) {
      if (activeTab === "articles" && articlesSubTab !== "inventory") {
        setActiveTab("pos");
        setArticlesSubTab("inventory");
      } else if (
        activeTab === "arca" &&
        (!canUseArca || !canViewArca)
      ) {
        setActiveTab("pos");
      } else if (
        activeTab !== "pos" &&
        activeTab !== "quotes" &&
        activeTab !== "orders" &&
        activeTab !== "articles" &&
        activeTab !== "stocks" &&
        activeTab !== "arca"
      ) {
        setActiveTab("pos");
      }
    } else if (activeTab === "superadmin" && !isSuperAdmin) {
      setActiveTab("dashboard");
    } else if (
      !isEmployee &&
      activeTab === "articles" &&
      ((articlesSubTab === "global_catalog" && isGlobalCatalogDisabled) ||
        (articlesSubTab === "import_file" && isPdfArticleImportDisabled))
    ) {
      setArticlesSubTab("inventory");
    }
  }, [
    activeTab,
    articlesSubTab,
    canUseArca,
    canViewArca,
    isEmployee,
    isGlobalCatalogDisabled,
    isPdfArticleImportDisabled,
    isSuperAdmin,
    tenantSessionReady,
    userUid,
  ]);

  const reportSyncError = useCallback((err: unknown, fallback: string) => {
    setSyncStatus("error");
    if (isFirestoreQuotaError(err)) {
      setSyncQuotaExceeded(true);
    }
    setSyncMessage(formatFirestoreUserError(err, fallback));
  }, []);

  // Latched synchronization scopes: hydrate historical ERP/POS collections immediately from
  // IndexedDB on startup, and only attach Firestore real-time listeners once the device
  // accesses each module (avoiding wasted reads on scanner-only or cashier-only sessions).
  const [activatedSyncScopes, setActivatedSyncScopes] = useState<{
    uid: string | null;
    purchases: boolean;
    supplierPayments: boolean;
    customerDebts: boolean;
    creditNotes: boolean;
    quotes: boolean;
    posSales: boolean;
    arca: boolean;
  }>({
    uid: null,
    purchases: false,
    supplierPayments: false,
    customerDebts: false,
    creditNotes: false,
    quotes: false,
    posSales: false,
    arca: false,
  });

  useEffect(() => {
    if (!tenantUid) {
      setActivatedSyncScopes({
        uid: null,
        purchases: false,
        supplierPayments: false,
        customerDebts: false,
        creditNotes: false,
        quotes: false,
        posSales: false,
        arca: false,
      });
      return;
    }

    const wantPurchases =
      !isEmployee &&
      (canUsePurchases || canUseSuppliers) &&
      (activeTab === "purchases" || activeTab === "suppliers" || activeTab === "dashboard");
    const wantSupplierPayments =
      !isEmployee &&
      canUseSuppliers &&
      (activeTab === "suppliers" || activeTab === "purchases" || activeTab === "dashboard");
    const wantCustomerDebts =
      !isEmployee &&
      canUseCustomers &&
      (activeTab === "customers" || activeTab === "dashboard");
    const wantCreditNotes =
      !isEmployee &&
      canUseCustomers &&
      (activeTab === "customers" || activeTab === "sales" || activeTab === "dashboard");
    const wantQuotes = canUseQuotes && activeTab === "quotes";
    const wantPosSales =
      (canUsePos || canUseCustomers) &&
      (activeTab === "pos" ||
        activeTab === "sales" ||
        activeTab === "customers" ||
        activeTab === "dashboard");
    const wantArca =
      canUseArca &&
      (activeTab === "arca" ||
        activeTab === "pos" ||
        activeTab === "sales" ||
        activeTab === "dashboard");

    setActivatedSyncScopes((prev) => {
      const sameUid = prev.uid === tenantUid;
      const next = {
        uid: tenantUid,
        purchases: (sameUid && prev.purchases) || wantPurchases,
        supplierPayments: (sameUid && prev.supplierPayments) || wantSupplierPayments,
        customerDebts: (sameUid && prev.customerDebts) || wantCustomerDebts,
        creditNotes: (sameUid && prev.creditNotes) || wantCreditNotes,
        quotes: (sameUid && prev.quotes) || wantQuotes,
        posSales: (sameUid && prev.posSales) || wantPosSales,
        arca: (sameUid && prev.arca) || wantArca,
      };
      if (
        sameUid &&
        next.purchases === prev.purchases &&
        next.supplierPayments === prev.supplierPayments &&
        next.customerDebts === prev.customerDebts &&
        next.creditNotes === prev.creditNotes &&
        next.quotes === prev.quotes &&
        next.posSales === prev.posSales &&
        next.arca === prev.arca
      ) {
        return prev;
      }
      return next;
    });
  }, [
    activeTab,
    canUseArca,
    canUseCustomers,
    canUsePos,
    canUsePurchases,
    canUseQuotes,
    canUseSuppliers,
    isEmployee,
    tenantUid,
  ]);

  useEffect(() => {
    if (!authReady || !userUid || !tenantSessionReady || !tenantUid || !tenantAccess.allowed) {
      if (authReady && userUid && tenantSessionReady && !tenantAccess.allowed) {
        setLoading(false);
      }
      return;
    }
    if (winesRef.current.length === 0) {
      setLoading(true);
    }
    let active = true;

    const listsCacheKey = `cavascan_lists_cache_v1:${tenantUid}`;
    const catalogCacheKey = `cavascan_catalog_cache_v1:${tenantUid}`;

    const initialQueueOps = getSyncQueueOpsSync(tenantUid);
    pendingQueueOpsRef.current = initialQueueOps;

    // Immediate device-first hydration of ERP records from localStorage / IndexedDB
    const syncSuppliers = loadLocalErpSnapshotSync<Supplier>(tenantUid, "suppliers");
    if (syncSuppliers.length > 0) {
      const merged = mergeRemoteRecordsWithQueue(
        syncSuppliers,
        initialQueueOps,
        ["save_supplier"],
        ["delete_supplier"],
        (op) => (op.payload.supplier as Supplier) ?? null,
        (a, b) => a.name.localeCompare(b.name, "es")
      );
      suppliersRef.current = merged;
      setSuppliers(merged);
    }
    const syncPurchases = loadLocalErpSnapshotSync<PurchaseRecord>(tenantUid, "purchases");
    if (syncPurchases.length > 0) {
      const merged = mergeRemoteRecordsWithQueue(
        syncPurchases,
        initialQueueOps,
        ["save_purchase"],
        ["delete_purchase"],
        (op) => (op.payload.purchase as PurchaseRecord) ?? null,
        (a, b) => {
          const cmp = b.purchaseDate.localeCompare(a.purchaseDate);
          return cmp !== 0
            ? cmp
            : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }
      );
      purchasesRef.current = merged;
      setPurchases(merged);
    }
    const syncPayments = loadLocalErpSnapshotSync<SupplierPayment>(tenantUid, "supplierPayments");
    if (syncPayments.length > 0) {
      const merged = mergeRemoteRecordsWithQueue(
        syncPayments,
        initialQueueOps,
        ["create_supplier_payment", "update_supplier_payment"],
        ["delete_supplier_payment"],
        (op) => (op.payload.payment as SupplierPayment) ?? null,
        (a, b) => {
          const cmp = b.paymentDate.localeCompare(a.paymentDate);
          return cmp !== 0
            ? cmp
            : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }
      );
      supplierPaymentsRef.current = merged;
      setSupplierPayments(merged);
    }
    const syncCustomers = loadLocalErpSnapshotSync<Customer>(tenantUid, "customers");
    if (syncCustomers.length > 0) {
      const merged = mergeRemoteRecordsWithQueue(
        syncCustomers,
        initialQueueOps,
        ["save_customer"],
        ["delete_customer"],
        (op) => (op.payload.customer as Customer) ?? null,
        (a, b) => a.name.localeCompare(b.name, "es")
      );
      customersRef.current = merged;
      setCustomers(merged);
    }
    const syncDebts = loadLocalErpSnapshotSync<CustomerDebtMovement>(
      tenantUid,
      "customerDebtMovements"
    );
    if (syncDebts.length > 0) {
      const merged = mergeRemoteRecordsWithQueue(
        syncDebts,
        initialQueueOps,
        ["create_customer_debt", "update_customer_debt"],
        ["delete_customer_debt"],
        (op) => (op.payload.movement as CustomerDebtMovement) ?? null,
        (a, b) => {
          const cmp = b.movementDate.localeCompare(a.movementDate);
          return cmp !== 0
            ? cmp
            : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }
      );
      customerDebtMovementsRef.current = merged;
      setCustomerDebtMovements(merged);
    }
    const syncCreditNotes = loadLocalErpSnapshotSync<CreditNote>(
      tenantUid,
      "creditNotes"
    );
    if (syncCreditNotes.length > 0) {
      const merged = mergeRemoteRecordsWithQueue(
        syncCreditNotes,
        initialQueueOps,
        ["create_credit_note"],
        [],
        (op) => (op.payload.creditNote as CreditNote) ?? null,
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      creditNotesRef.current = merged;
      setCreditNotes(merged);
    }
    const syncPromotions = loadLocalErpSnapshotSync<PromotionRule>(
      tenantUid,
      "promotions"
    );
    if (syncPromotions.length > 0) {
      const merged = mergeRemoteRecordsWithQueue(
        syncPromotions,
        initialQueueOps,
        ["save_promotion"],
        ["delete_promotion"],
        (op) => (op.payload.promotion as PromotionRule) ?? null,
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
      promotionsRef.current = merged;
      setPromotions(merged);
    }
    const syncQuotes = loadLocalErpSnapshotSync<QuoteRecord>(tenantUid, "quotes");
    if (syncQuotes.length > 0) {
      const merged = mergeRemoteRecordsWithQueue(
        syncQuotes,
        initialQueueOps,
        ["save_quote"],
        ["delete_quote"],
        (op) => (op.payload.quote as QuoteRecord) ?? null,
        (a, b) => {
          if (b.quoteNumber !== a.quoteNumber) return b.quoteNumber - a.quoteNumber;
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }
      );
      quotesRef.current = merged;
      setQuotes(merged);
    }
    const syncCashShifts = loadLocalErpSnapshotSync<CashShift>(tenantUid, "cashShifts");
    if (syncCashShifts.length > 0) {
      const merged = mergeRemoteRecordsWithQueue(
        syncCashShifts,
        initialQueueOps,
        ["save_cash_shift"],
        ["delete_cash_shift"],
        (op) => (op.payload.shift as CashShift) ?? null,
        (a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime()
      );
      cashShiftsRef.current = merged;
      setCashShifts(merged);
    }
    const syncArcaInvoices = loadLocalErpSnapshotSync<ArcaInvoiceRecord>(
      tenantUid,
      "arcaInvoices"
    );
    if (syncArcaInvoices.length > 0) {
      const merged = mergeRemoteRecordsWithQueue(
        syncArcaInvoices,
        initialQueueOps,
        ["commit_arca_invoice", "commit_arca_credit_note"],
        [],
        (op) =>
          ((op.payload.invoice ?? op.payload.creditNote) as ArcaInvoiceRecord) ?? null,
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      arcaInvoicesRef.current = merged;
      setArcaInvoices(merged);
    }
    const syncArcaShifts = loadLocalErpSnapshotSync<CashShift>(
      tenantUid,
      "arcaCashShifts"
    );
    if (syncArcaShifts.length > 0) {
      const merged = mergeRemoteRecordsWithQueue(
        syncArcaShifts,
        initialQueueOps,
        ["save_arca_cash_shift"],
        ["delete_arca_cash_shift"],
        (op) => (op.payload.shift as CashShift) ?? null,
        (a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime()
      );
      arcaCashShiftsRef.current = merged;
      setArcaCashShifts(merged);
    }
    setArcaContingencyList(loadLocalArcaContingencySync(tenantUid));

    // Async IndexedDB hydration in case localStorage was skipped/trimmed
    void Promise.all([
      loadLocalWinesIdbSnapshot(tenantUid),
      loadLocalErpSnapshot<Supplier>(tenantUid, "suppliers"),
      loadLocalErpSnapshot<PurchaseRecord>(tenantUid, "purchases"),
      loadLocalErpSnapshot<SupplierPayment>(tenantUid, "supplierPayments"),
      loadLocalErpSnapshot<Customer>(tenantUid, "customers"),
      loadLocalErpSnapshot<CustomerDebtMovement>(tenantUid, "customerDebtMovements"),
      loadLocalErpSnapshot<PromotionRule>(tenantUid, "promotions"),
      loadLocalErpSnapshot<CreditNote>(tenantUid, "creditNotes"),
      loadLocalErpSnapshot<QuoteRecord>(tenantUid, "quotes"),
      loadLocalErpSnapshot<CashShift>(tenantUid, "cashShifts"),
      loadLocalErpSnapshot<ArcaInvoiceRecord>(tenantUid, "arcaInvoices"),
      loadLocalErpSnapshot<CashShift>(tenantUid, "arcaCashShifts"),
    ]).then(([idbWines, idbSup, idbPur, idbPay, idbCus, idbDebt, idbPromo, idbNc, idbQuotes, idbShifts, idbArcaInv, idbArcaShifts]) => {
      if (!active) return;
      const ops = pendingQueueOpsRef.current;
      if (winesRef.current.length === 0) {
        if (idbWines.length > 0) {
          const mergedWines = mergeWithPendingWines(idbWines);
          winesRef.current = mergedWines;
          setWines(mergedWines);
          setLoading(false);
        } else if (typeof navigator !== "undefined" && navigator.onLine === false) {
          setLoading(false);
        }
      }
      if (suppliersRef.current.length === 0 && idbSup.length > 0) {
        const next = mergeRemoteRecordsWithQueue(
          idbSup,
          ops,
          ["save_supplier"],
          ["delete_supplier"],
          (op) => (op.payload.supplier as Supplier) ?? null,
          (a, b) => a.name.localeCompare(b.name, "es")
        );
        suppliersRef.current = next;
        setSuppliers(next);
      }
      if (purchasesRef.current.length === 0 && idbPur.length > 0) {
        const next = mergeRemoteRecordsWithQueue(
          idbPur,
          ops,
          ["save_purchase"],
          ["delete_purchase"],
          (op) => (op.payload.purchase as PurchaseRecord) ?? null,
          (a, b) => {
            const cmp = b.purchaseDate.localeCompare(a.purchaseDate);
            return cmp !== 0
              ? cmp
              : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
          }
        );
        purchasesRef.current = next;
        setPurchases(next);
      }
      if (supplierPaymentsRef.current.length === 0 && idbPay.length > 0) {
        const next = mergeRemoteRecordsWithQueue(
          idbPay,
          ops,
          ["create_supplier_payment", "update_supplier_payment"],
          ["delete_supplier_payment"],
          (op) => (op.payload.payment as SupplierPayment) ?? null
        );
        supplierPaymentsRef.current = next;
        setSupplierPayments(next);
      }
      if (customersRef.current.length === 0 && idbCus.length > 0) {
        const next = mergeRemoteRecordsWithQueue(
          idbCus,
          ops,
          ["save_customer"],
          ["delete_customer"],
          (op) => (op.payload.customer as Customer) ?? null,
          (a, b) => a.name.localeCompare(b.name, "es")
        );
        customersRef.current = next;
        setCustomers(next);
      }
      if (customerDebtMovementsRef.current.length === 0 && idbDebt.length > 0) {
        const next = mergeRemoteRecordsWithQueue(
          idbDebt,
          ops,
          ["create_customer_debt", "update_customer_debt"],
          ["delete_customer_debt"],
          (op) => (op.payload.movement as CustomerDebtMovement) ?? null
        );
        customerDebtMovementsRef.current = next;
        setCustomerDebtMovements(next);
      }
      if (promotionsRef.current.length === 0 && idbPromo.length > 0) {
        const next = mergeRemoteRecordsWithQueue(
          idbPromo,
          ops,
          ["save_promotion"],
          ["delete_promotion"],
          (op) => (op.payload.promotion as PromotionRule) ?? null,
          (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );
        promotionsRef.current = next;
        setPromotions(next);
      }
      if (creditNotesRef.current.length === 0 && idbNc.length > 0) {
        const next = mergeRemoteRecordsWithQueue(
          idbNc,
          ops,
          ["create_credit_note"],
          [],
          (op) => (op.payload.creditNote as CreditNote) ?? null,
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        creditNotesRef.current = next;
        setCreditNotes(next);
      }
      if (quotesRef.current.length === 0 && idbQuotes.length > 0) {
        const next = mergeRemoteRecordsWithQueue(
          idbQuotes,
          ops,
          ["save_quote"],
          ["delete_quote"],
          (op) => (op.payload.quote as QuoteRecord) ?? null,
          (a, b) => {
            if (b.quoteNumber !== a.quoteNumber) return b.quoteNumber - a.quoteNumber;
            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
          }
        );
        quotesRef.current = next;
        setQuotes(next);
      }
      if (cashShiftsRef.current.length === 0 && idbShifts.length > 0) {
        const next = mergeRemoteRecordsWithQueue(
          idbShifts,
          ops,
          ["save_cash_shift"],
          ["delete_cash_shift"],
          (op) => (op.payload.shift as CashShift) ?? null,
          (a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime()
        );
        cashShiftsRef.current = next;
        setCashShifts(next);
      }
      if (arcaInvoicesRef.current.length === 0 && idbArcaInv.length > 0) {
        const next = mergeRemoteRecordsWithQueue(
          idbArcaInv,
          ops,
          ["commit_arca_invoice", "commit_arca_credit_note"],
          [],
          (op) =>
            ((op.payload.invoice ?? op.payload.creditNote) as ArcaInvoiceRecord) ?? null,
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        arcaInvoicesRef.current = next;
        setArcaInvoices(next);
      }
      if (arcaCashShiftsRef.current.length === 0 && idbArcaShifts.length > 0) {
        const next = mergeRemoteRecordsWithQueue(
          idbArcaShifts,
          ops,
          ["save_arca_cash_shift"],
          ["delete_arca_cash_shift"],
          (op) => (op.payload.shift as CashShift) ?? null,
          (a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime()
        );
        arcaCashShiftsRef.current = next;
        setArcaCashShifts(next);
      }
    });

    const unsubQueue = subscribeSyncQueueState(tenantUid, (qState) => {
      if (!active) return;
      pendingQueueOpsRef.current = qState.ops;
      setSyncQueueState(qState);
      if (qState.lastErrorKind === "quota") {
        setSyncQuotaExceeded(true);
      } else if (qState.pendingCount === 0) {
        setSyncQuotaExceeded(false);
      }
    });

    const unsubArcaContingency = subscribeArcaContingencyQueue(tenantUid, (list) => {
      if (!active) return;
      setArcaContingencyList(list);
    });

    try {
      const cachedListsRaw = localStorage.getItem(listsCacheKey);
      if (cachedListsRaw) {
        const parsedLists = JSON.parse(cachedListsRaw) as CustomWineList[];
        if (Array.isArray(parsedLists) && customListsRef.current.length === 0) {
          customListsRef.current = parsedLists;
          setCustomLists(parsedLists);
        }
      }
      const cachedCatRaw = localStorage.getItem(catalogCacheKey);
      if (cachedCatRaw) {
        const parsedCat = JSON.parse(cachedCatRaw) as
          | PublicCatalogSummary
          | PublicCatalogSummary[];
        if (Array.isArray(parsedCat)) {
          setPublishedCatalogs((prev) => (prev.length === 0 ? parsedCat : prev));
        } else if (parsedCat && typeof parsedCat === "object") {
          setPublishedCatalogs((prev) => (prev.length === 0 ? [parsedCat] : prev));
        }
      }
    } catch {
      // Ignore malformed/unavailable localStorage
    }

    const syncUserProfile = () => {
      const currentUser = userRef.current ?? auth.currentUser;
      if (!currentUser) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      void ensureUserProfile(currentUser).catch((err) => {
        if (isFirestoreOfflineError(err)) return;
        reportSyncError(err, "No se pudo verificar tu perfil en la base de datos.");
      });
    };
    syncUserProfile();

    const tryFlushQueue = (force = false) => {
      if (!active) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      if (getSyncQueueOpsSync(tenantUid).length > 0) {
        void flushPendingSyncQueue(tenantUid, () => winesRef.current, { force }).then(
          (res) => {
            if (!active) return;
            if (res.syncedCount > 0 && res.remainingCount === 0) {
              setSyncStatus("saved");
              setSyncQuotaExceeded(false);
              setSyncMessage(
                `Se sincronizaron ${res.syncedCount} registro(s) pendientes con Firebase.`
              );
            }
          }
        );
      }
      if (arcaContingencyRef.current.length > 0) {
        void flushArcaContingencyQueue({
          tenantUid,
          onAuthorized: async (invoiceRecord, stockUpdates, options) => {
            await onArcaInvoiceAuthorizedRef.current?.(
              invoiceRecord,
              stockUpdates,
              options
            );
          },
        }).then((arcaRes) => {
          if (!active) return;
          if (arcaRes.authorizedCount > 0) {
            setSyncStatus("saved");
            setSyncMessage(
              `ARCA/AFIP: se autorizaron automáticamente ${arcaRes.authorizedCount} comprobante(s) de contingencia con CAE.`
            );
          }
        });
      }
    };

    // Attempt initial flush on startup (plus one-time post-rule-fix migration flush)
    void runSyncRuleEpochMigrationIfNeeded(tenantUid, () => winesRef.current).then(
      (epochRes) => {
        if (!active) return;
        if (epochRes && epochRes.syncedCount > 0 && epochRes.remainingCount === 0) {
          setSyncStatus("saved");
          setSyncQuotaExceeded(false);
          setSyncMessage(
            `Se sincronizaron ${epochRes.syncedCount} registro(s) pendientes con Firebase.`
          );
          return;
        }
        tryFlushQueue(false);
      }
    );

    const handleOnline = () => {
      if (!active) return;
      syncUserProfile();
      tryFlushQueue(true);
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        tryFlushQueue(false);
      }
    };
    const handleFocus = () => {
      if (!active) return;
      tryFlushQueue(false);
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    const retryInterval = window.setInterval(() => {
      tryFlushQueue(false);
    }, 25_000);

    const unsubWines = subscribeUserWines(
      tenantUid,
      (items) => {
        if (!active) return;
        const next = mergeWithPendingWines(items);
        winesRef.current = next;
        setWines(next);
        void saveLocalWinesIdbSnapshot(tenantUid, next);
        setRemoteSyncedUid(tenantUid);
        setSyncQuotaExceeded(false);
        setSyncStatus((prev) => (prev === "error" ? "idle" : prev));
        setSyncMessage((prev) =>
          prev && prev.includes("Sin conexión") ? null : prev
        );
        setLoading(false);
      },
      (err) => {
        if (!active) return;
        setRemoteSyncedUid(tenantUid);
        setLoading(false);
        reportSyncError(err, "Error al cargar el inventario desde Firestore.");
      }
    );

    const unsubLists = subscribeUserWineLists(
      tenantUid,
      (lists) => {
        if (!active) return;
        customListsRef.current = lists;
        setCustomLists(lists);
        try {
          localStorage.setItem(listsCacheKey, JSON.stringify(lists));
        } catch {
          // Ignore storage quota
        }
      },
      (err) => {
        reportSyncError(err, "Error al sincronizar los listados personalizados.");
      }
    );

    const unsubPublicCatalog = subscribeUserPublicCatalogs(
      tenantUid,
      (catalogs) => {
        if (!active) return;
        setPublishedCatalogs(catalogs);
        try {
          if (catalogs.length > 0) {
            localStorage.setItem(catalogCacheKey, JSON.stringify(catalogs));
          } else {
            localStorage.removeItem(catalogCacheKey);
          }
        } catch {
          // Ignore storage quota
        }
      },
      (err) => {
        reportSyncError(err, "No se pudo sincronizar la configuración del catálogo.");
      }
    );

    const unsubSuppliers =
      !isEmployee && (canUseSuppliers || canUsePurchases || canUseInventory)
        ? subscribeUserSuppliers(
            tenantUid,
            (items) => {
              if (!active) return;
              const merged = mergeRemoteRecordsWithQueue(
                items,
                pendingQueueOpsRef.current,
                ["save_supplier"],
                ["delete_supplier"],
                (op) => (op.payload.supplier as Supplier) ?? null,
                (a, b) => a.name.localeCompare(b.name, "es")
              );
              suppliersRef.current = merged;
              setSuppliers(merged);
              void saveLocalErpSnapshot(tenantUid, "suppliers", merged);
            },
            (err) => {
              if (active) reportSyncError(err, "Error al sincronizar proveedores.");
            }
          )
        : () => undefined;

    const unsubCustomers =
      canUsePos || canUseCustomers || canUseQuotes
        ? subscribeUserCustomers(
            tenantUid,
            (items) => {
              if (!active) return;
              const merged = mergeRemoteRecordsWithQueue(
                items,
                pendingQueueOpsRef.current,
                ["save_customer"],
                ["delete_customer"],
                (op) => (op.payload.customer as Customer) ?? null,
                (a, b) => a.name.localeCompare(b.name, "es")
              );
              customersRef.current = merged;
              setCustomers(merged);
              void saveLocalErpSnapshot(tenantUid, "customers", merged);
            },
            (err) => {
              if (active) reportSyncError(err, "Error al sincronizar clientes.");
            }
          )
        : () => undefined;

    webOrdersLoadedRef.current = false;
    knownWebOrderIdsRef.current.clear();

    const unsubWebOrders = canUseWebOrders
      ? subscribeUserWebOrders(
          tenantUid,
          (orders) => {
            if (!active) return;
            if (!webOrdersLoadedRef.current) {
              knownWebOrderIdsRef.current = new Set(orders.map((o) => o.id));
              webOrdersLoadedRef.current = true;
            } else {
              const newlyArrivedPending = orders.filter(
                (o) => !knownWebOrderIdsRef.current.has(o.id) && o.status === "Pendiente"
              );
              for (const o of orders) {
                knownWebOrderIdsRef.current.add(o.id);
              }
              if (newlyArrivedPending.length > 0) {
                setNewOrderToast(newlyArrivedPending[0]);
                if (!soundMutedRef.current) {
                  playNewWebOrderChime();
                }
              }
            }
            setWebOrders(orders);
          },
          (err) => {
            if (active) reportSyncError(err, "Error al sincronizar pedidos web.");
          }
        )
      : () => undefined;

    const unsubPromotions =
      canUsePos || canUseInventory || canUseCatalog || canUseQuotes
        ? subscribeUserPromotions(
            tenantUid,
            (items) => {
              if (!active) return;
              const merged = mergeRemoteRecordsWithQueue(
                items,
                pendingQueueOpsRef.current,
                ["save_promotion"],
                ["delete_promotion"],
                (op) => (op.payload.promotion as PromotionRule) ?? null,
                (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
              );
              promotionsRef.current = merged;
              setPromotions(merged);
              void saveLocalErpSnapshot(tenantUid, "promotions", merged);
            },
            (err) => {
              if (active) reportSyncError(err, "Error al sincronizar promociones y combos.");
            }
          )
        : () => undefined;

    return () => {
      active = false;
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearInterval(retryInterval);
      unsubQueue();
      unsubArcaContingency();
      unsubWines();
      unsubLists();
      unsubPublicCatalog();
      unsubSuppliers();
      unsubCustomers();
      unsubWebOrders();
      unsubPromotions();
    };
  }, [
    authReady,
    canUseCatalog,
    canUseCustomers,
    canUseInventory,
    canUsePos,
    canUsePurchases,
    canUseQuotes,
    canUseSuppliers,
    canUseWebOrders,
    isEmployee,
    mergeWithPendingWines,
    reportSyncError,
    tenantAccess.allowed,
    tenantSessionReady,
    tenantUid,
    userUid,
  ]);

  // Latched listeners for historical ERP collections (Purchases, Supplier Payments, Debts, Credit Notes, Quotes)
  useEffect(() => {
    if (
      !authReady ||
      !userUid ||
      !tenantSessionReady ||
      !tenantUid ||
      !tenantAccess.allowed ||
      activatedSyncScopes.uid !== tenantUid
    ) {
      return;
    }
    let active = true;

    const unsubPurchases =
      activatedSyncScopes.purchases && !isEmployee
        ? subscribeUserPurchases(
            tenantUid,
            (items) => {
              if (!active) return;
              const merged = mergeRemoteRecordsWithQueue(
                items,
                pendingQueueOpsRef.current,
                ["save_purchase"],
                ["delete_purchase"],
                (op) => (op.payload.purchase as PurchaseRecord) ?? null,
                (a, b) => {
                  const cmp = b.purchaseDate.localeCompare(a.purchaseDate);
                  return cmp !== 0
                    ? cmp
                    : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
                }
              );
              purchasesRef.current = merged;
              setPurchases(merged);
              void saveLocalErpSnapshot(tenantUid, "purchases", merged);
            },
            (err) => {
              if (active) reportSyncError(err, "Error al sincronizar compras.");
            }
          )
        : () => undefined;

    const unsubSupplierPayments =
      activatedSyncScopes.supplierPayments && !isEmployee
        ? subscribeUserSupplierPayments(
            tenantUid,
            (items) => {
              if (!active) return;
              const merged = mergeRemoteRecordsWithQueue(
                items,
                pendingQueueOpsRef.current,
                ["create_supplier_payment", "update_supplier_payment"],
                ["delete_supplier_payment"],
                (op) => (op.payload.payment as SupplierPayment) ?? null,
                (a, b) => {
                  const cmp = b.paymentDate.localeCompare(a.paymentDate);
                  return cmp !== 0
                    ? cmp
                    : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
                }
              );
              supplierPaymentsRef.current = merged;
              setSupplierPayments(merged);
              void saveLocalErpSnapshot(tenantUid, "supplierPayments", merged);
            },
            (err) => {
              if (active) reportSyncError(err, "Error al sincronizar pagos a proveedores.");
            }
          )
        : () => undefined;

    const unsubCustomerDebts =
      activatedSyncScopes.customerDebts && !isEmployee
        ? subscribeUserCustomerDebtMovements(
            tenantUid,
            (items) => {
              if (!active) return;
              const merged = mergeRemoteRecordsWithQueue(
                items,
                pendingQueueOpsRef.current,
                ["create_customer_debt", "update_customer_debt"],
                ["delete_customer_debt"],
                (op) => (op.payload.movement as CustomerDebtMovement) ?? null,
                (a, b) => {
                  const cmp = b.movementDate.localeCompare(a.movementDate);
                  return cmp !== 0
                    ? cmp
                    : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
                }
              );
              customerDebtMovementsRef.current = merged;
              setCustomerDebtMovements(merged);
              void saveLocalErpSnapshot(tenantUid, "customerDebtMovements", merged);
            },
            (err) => {
              if (active) {
                reportSyncError(err, "Error al sincronizar cuentas corrientes de clientes.");
              }
            }
          )
        : () => undefined;

    const unsubCreditNotes =
      activatedSyncScopes.creditNotes && !isEmployee
        ? subscribeUserCreditNotes(
            tenantUid,
            (items) => {
              if (!active) return;
              const merged = mergeRemoteRecordsWithQueue(
                items,
                pendingQueueOpsRef.current,
                ["create_credit_note"],
                [],
                (op) => (op.payload.creditNote as CreditNote) ?? null,
                (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
              );
              creditNotesRef.current = merged;
              setCreditNotes(merged);
              void saveLocalErpSnapshot(tenantUid, "creditNotes", merged);
            },
            (err) => {
              if (active) reportSyncError(err, "Error al sincronizar Notas de Crédito.");
            }
          )
        : () => undefined;

    const unsubQuotes = activatedSyncScopes.quotes
      ? subscribeUserQuotes(
          tenantUid,
          (items) => {
            if (!active) return;
            let merged = mergeRemoteRecordsWithQueue(
              items,
              pendingQueueOpsRef.current,
              ["save_quote"],
              ["delete_quote"],
              (op) => (op.payload.quote as QuoteRecord) ?? null,
              (a, b) => {
                if (b.quoteNumber !== a.quoteNumber) return b.quoteNumber - a.quoteNumber;
                return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
              }
            );
            const invoicedOps = new Map<string, QueuedSyncOp>();
            for (const op of pendingQueueOpsRef.current) {
              if (op.opType === "mark_quote_invoiced") {
                invoicedOps.set(op.entityId, op);
              }
            }
            if (invoicedOps.size > 0) {
              merged = merged.map((q) => {
                const op = invoicedOps.get(q.id);
                if (!op) return q;
                return {
                  ...q,
                  status: "invoiced" as const,
                  invoicedAt:
                    q.invoicedAt ||
                    new Date(op.createdAt || Date.now()).toISOString().slice(0, 40),
                  posSaleId: String(op.payload.posSaleId || q.posSaleId || ""),
                  posTicketNumber: Number(op.payload.posTicketNumber || q.posTicketNumber || 0),
                };
              });
            }
            quotesRef.current = merged;
            setQuotes(merged);
            void saveLocalErpSnapshot(tenantUid, "quotes", merged);
          },
          (err) => {
            if (active) reportSyncError(err, "Error al sincronizar presupuestos.");
          }
        )
      : () => undefined;

    return () => {
      active = false;
      unsubPurchases();
      unsubSupplierPayments();
      unsubCustomerDebts();
      unsubCreditNotes();
      unsubQuotes();
    };
  }, [
    activatedSyncScopes.creditNotes,
    activatedSyncScopes.customerDebts,
    activatedSyncScopes.purchases,
    activatedSyncScopes.quotes,
    activatedSyncScopes.supplierPayments,
    activatedSyncScopes.uid,
    authReady,
    isEmployee,
    reportSyncError,
    tenantAccess.allowed,
    tenantSessionReady,
    tenantUid,
    userUid,
  ]);

  // Hydrate POS configs once per tenant session; attach live POS sales & cashShifts listeners only when relevant
  useEffect(() => {
    if (!authReady || !userUid || !tenantSessionReady || !tenantUid || !tenantAccess.allowed) {
      return;
    }
    let active = true;

    const cachedSales = loadLocalPosSalesCache(tenantUid);
    if (cachedSales.length > 0) {
      const mergedCached = mergeRemoteRecordsWithQueue(
        cachedSales,
        pendingQueueOpsRef.current,
        ["commit_pos_sale", "update_pos_sale"],
        ["delete_pos_sale"],
        (op) => (op.payload.sale as PosSale) ?? null,
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      setPosSales((prev) => (prev.length === 0 ? mergedCached : prev));
    } else {
      void loadLocalPosSalesIdbSnapshot(tenantUid).then((idbSales) => {
        if (!active || idbSales.length === 0) return;
        const mergedIdb = mergeRemoteRecordsWithQueue(
          idbSales,
          pendingQueueOpsRef.current,
          ["commit_pos_sale", "update_pos_sale"],
          ["delete_pos_sale"],
          (op) => (op.payload.sale as PosSale) ?? null,
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        setPosSales((prev) => (prev.length === 0 ? mergedIdb : prev));
      });
    }

    const unsubPosConfig =
      canUsePos || canUseQuotes
        ? subscribePosConfigFromFirestore(
            tenantUid,
            storeNameRef.current,
            (remoteTpl) => {
              if (!active || !remoteTpl) return;
              posConfigRef.current = remoteTpl;
              setPosConfig(remoteTpl);
              saveLocalPosTicketTemplate(remoteTpl);
            },
            () => undefined
          )
        : () => undefined;

    setErpAlertConfig(loadLocalErpAlertConfig(tenantUid));
    if (!isEmployee) {
      void loadErpAlertConfigFromFirestore(tenantUid)
        .then((remoteAlerts) => {
          if (!active || !remoteAlerts) return;
          setErpAlertConfig(remoteAlerts);
          saveLocalErpAlertConfig(tenantUid, remoteAlerts);
        })
        .catch(() => undefined);
    }

    const unsubArcaConfig =
      canUseArca || canUsePos
        ? subscribeArcaConfig(tenantUid, (cfg) => {
            if (!active) return;
            arcaConfigRef.current = cfg;
            setArcaConfig(cfg);
          })
        : () => undefined;

    return () => {
      active = false;
      unsubPosConfig();
      unsubArcaConfig();
    };
  }, [
    authReady,
    canUseArca,
    canUsePos,
    canUseQuotes,
    isEmployee,
    tenantAccess.allowed,
    tenantSessionReady,
    tenantUid,
    userUid,
  ]);

  useEffect(() => {
    if (
      !authReady ||
      !userUid ||
      !tenantSessionReady ||
      !tenantUid ||
      !tenantAccess.allowed ||
      activatedSyncScopes.uid !== tenantUid ||
      !activatedSyncScopes.posSales
    ) {
      return;
    }
    let active = true;

    const unsubPosSales = subscribeUserPosSales(
      tenantUid,
      (items) => {
        if (!active) return;
        let merged = mergeRemoteRecordsWithQueue(
          items,
          pendingQueueOpsRef.current,
          ["commit_pos_sale", "update_pos_sale"],
          ["delete_pos_sale"],
          (op) => (op.payload.sale as PosSale) ?? null,
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        const voidedIds = new Set(
          pendingQueueOpsRef.current
            .filter((o) => o.opType === "void_pos_sale")
            .map((o) => o.entityId)
        );
        if (voidedIds.size > 0) {
          merged = merged.map((s) =>
            voidedIds.has(s.id) ? { ...s, status: "voided" as const } : s
          );
        }
        posSalesRef.current = merged;
        setPosSales(merged);
        saveLocalPosSalesCache(tenantUid, merged);
        void saveLocalPosSalesIdbSnapshot(tenantUid, merged);
      },
      (err) => {
        if (!active) return;
        reportSyncError(err, "No se pudo sincronizar la caja POS.");
      }
    );

    const unsubCashShifts = subscribeUserCashShifts(
      tenantUid,
      (items) => {
        if (!active) return;
        const merged = mergeRemoteRecordsWithQueue(
          items,
          pendingQueueOpsRef.current,
          ["save_cash_shift"],
          ["delete_cash_shift"],
          (op) => (op.payload.shift as CashShift) ?? null,
          (a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime()
        );
        cashShiftsRef.current = merged;
        setCashShifts(merged);
        void saveLocalErpSnapshot(tenantUid, "cashShifts", merged);
        const { activeShift, closedShifts } = splitActiveAndClosedCashShifts(merged);
        saveActiveShift(tenantUid, activeShift);
        saveShiftsHistory(tenantUid, closedShifts);
      },
      (err) => {
        if (!active) return;
        reportSyncError(err, "No se pudo sincronizar la caja y turnos.");
      }
    );

    return () => {
      active = false;
      unsubPosSales();
      unsubCashShifts();
    };
  }, [
    activatedSyncScopes.posSales,
    activatedSyncScopes.uid,
    authReady,
    reportSyncError,
    tenantAccess.allowed,
    tenantSessionReady,
    tenantUid,
    userUid,
  ]);

  useEffect(() => {
    if (
      !authReady ||
      !userUid ||
      !tenantSessionReady ||
      !tenantUid ||
      !tenantAccess.allowed ||
      activatedSyncScopes.uid !== tenantUid ||
      !activatedSyncScopes.arca ||
      !canUseArca
    ) {
      return;
    }
    let active = true;

    const unsubArcaInvoices = subscribeUserArcaInvoices(
      tenantUid,
      (items) => {
        if (!active) return;
        let merged = mergeRemoteRecordsWithQueue(
          items,
          pendingQueueOpsRef.current,
          ["commit_arca_invoice", "commit_arca_credit_note"],
          [],
          (op) =>
            ((op.payload.invoice ?? op.payload.creditNote) as ArcaInvoiceRecord) ?? null,
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        const creditedIds = new Map<string, ArcaInvoiceRecord>();
        for (const op of pendingQueueOpsRef.current) {
          if (op.opType === "commit_arca_credit_note" && op.payload?.originalInvoiceId) {
            creditedIds.set(
              String(op.payload.originalInvoiceId),
              op.payload.creditNote as ArcaInvoiceRecord
            );
          }
        }
        if (creditedIds.size > 0) {
          merged = merged.map((inv) => {
            const cn = creditedIds.get(inv.id);
            return cn
              ? {
                  ...inv,
                  status: "credited" as const,
                  creditNoteId: cn.id,
                  creditNoteNumber: cn.cbteFormatted,
                }
              : inv;
          });
        }
        arcaInvoicesRef.current = merged;
        setArcaInvoices(merged);
        void saveLocalErpSnapshot(tenantUid, "arcaInvoices", merged);
      },
      (err) => {
        if (!active) return;
        reportSyncError(err, "No se pudieron sincronizar los comprobantes AFIP/ARCA.");
      }
    );

    const unsubArcaShifts = subscribeUserArcaCashShifts(
      tenantUid,
      (items) => {
        if (!active) return;
        const merged = mergeRemoteRecordsWithQueue(
          items,
          pendingQueueOpsRef.current,
          ["save_arca_cash_shift"],
          ["delete_arca_cash_shift"],
          (op) => (op.payload.shift as CashShift) ?? null,
          (a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime()
        );
        arcaCashShiftsRef.current = merged;
        setArcaCashShifts(merged);
        void saveLocalErpSnapshot(tenantUid, "arcaCashShifts", merged);
        const { activeShift, closedShifts } = splitActiveAndClosedArcaCashShifts(merged);
        saveActiveArcaShift(tenantUid, activeShift);
        saveArcaShiftsHistory(tenantUid, closedShifts);
      },
      (err) => {
        if (!active) return;
        reportSyncError(err, "No se pudo sincronizar la caja fiscal AFIP/ARCA.");
      }
    );

    return () => {
      active = false;
      unsubArcaInvoices();
      unsubArcaShifts();
    };
  }, [
    activatedSyncScopes.arca,
    activatedSyncScopes.uid,
    authReady,
    canUseArca,
    reportSyncError,
    tenantAccess.allowed,
    tenantSessionReady,
    tenantUid,
    userUid,
  ]);



  // Thermal 80mm / 58mm receipt portal printing without window.open
  useEffect(() => {
    if (!printReceiptJob) return;
    document.body.classList.add("pos-printing-receipt");

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove("pos-printing-receipt");
      setPrintReceiptJob(null);
    };

    const handleAfterPrint = () => cleanup();
    window.addEventListener("afterprint", handleAfterPrint, { once: true });

    let raf1 = 0;
    let raf2 = 0;
    let printTimer = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        printTimer = window.setTimeout(() => {
          window.print();
        }, 30);
      });
    });

    const safetyTimer = window.setTimeout(cleanup, 45000);

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(printTimer);
      window.clearTimeout(safetyTimer);
      window.removeEventListener("afterprint", handleAfterPrint);
      document.body.classList.remove("pos-printing-receipt");
    };
  }, [printReceiptJob]);

  // A4 quote portal printing without window.open
  useEffect(() => {
    if (!printQuoteA4Job) return;
    document.body.classList.add("pos-printing-quote-a4");

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove("pos-printing-quote-a4");
      setPrintQuoteA4Job(null);
    };

    const handleAfterPrint = () => cleanup();
    window.addEventListener("afterprint", handleAfterPrint, { once: true });

    let raf1 = 0;
    let raf2 = 0;
    let printTimer = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        printTimer = window.setTimeout(() => {
          window.print();
        }, 30);
      });
    });

    const safetyTimer = window.setTimeout(cleanup, 45000);

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(printTimer);
      window.clearTimeout(safetyTimer);
      window.removeEventListener("afterprint", handleAfterPrint);
      document.body.classList.remove("pos-printing-quote-a4");
    };
  }, [printQuoteA4Job]);

  useEffect(() => {
    if (syncStatus !== "saved") return;
    const timer = window.setTimeout(() => {
      setSyncStatus("idle");
      setSyncMessage(null);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [syncStatus]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? "No se pudo completar el inicio de sesión con Google. Verificá si el navegador bloqueó la ventana emergente."
          : "Error al iniciar sesión."
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleHydrateCachedWines = useCallback((cachedWines: WineItem[]) => {
    if (winesRef.current.length > 0) return;
    winesRef.current = cachedWines;
    setWines(cachedWines);
    setLoading(false);
  }, []);

  const handleLegacyLocalWines = useCallback(
    async (localItems: WineItem[]) => {
      if (isEmployee || !tenantUid || localItems.length === 0) return;
      const count = await migrateLocalWinesToFirestore(tenantUid, localItems);
      if (count > 0) {
        setSyncStatus("saved");
        setSyncMessage(
          `Se sincronizaron ${count} producto(s) previos con tu cuenta en la nube.`
        );
      }
    },
    [isEmployee, tenantUid]
  );

  const handleCrossTabWinesUpdated = useCallback((cachedWines: WineItem[]) => {
    winesRef.current = cachedWines;
    setWines(cachedWines);
  }, []);

  const { clearWineCache } = useWineCacheSync({
    uid: tenantUid,
    authReady: authReady && tenantSessionReady,
    remoteSynced: Boolean(tenantUid && remoteSyncedUid === tenantUid),
    wines,
    onHydrateWines: handleHydrateCachedWines,
    onLegacyLocalWines: handleLegacyLocalWines,
    onCrossTabWinesUpdated: handleCrossTabWinesUpdated,
  });

  const handleSignOut = async () => {
    await clearWineCache({ clearEnrich: false });
    await signOut(auth);
  };

  const getWinesSnapshot = useCallback(() => winesRef.current, []);

  const persistMutation = useCallback(async (op: () => Promise<void>, okText?: string): Promise<boolean> => {
    setSyncStatus("saving");
    setSyncMessage(null);
    try {
      await op();
      setSyncStatus("saved");
      if (okText) setSyncMessage(okText);
      return true;
    } catch (err) {
      setSyncStatus("error");
      const detail = formatFirestoreUserError(
        err,
        "No se pudo confirmar el guardado en la base de datos. Verificá tu conexión antes de cerrar."
      );
      setSyncMessage(detail);
      return false;
    }
  }, []);

  const queueWineSaveLocalFirst = useCallback(
    (uid: string | null, wine: WineItem, isNew: boolean): Promise<boolean> => {
      void syncWinesSnapshotToIndexedDb(winesRef.current).catch(() => undefined);
      if (!uid) return Promise.resolve(true);

      const prevCount = pendingOpsCountRef.current.get(wine.id) ?? 0;
      pendingOpsCountRef.current.set(wine.id, prevCount + 1);
      setSyncStatus("saving");
      setSyncMessage(null);

      return enqueueAndExecuteSyncOp({
        tenantUid: uid,
        entityKey: `wine:${wine.id}`,
        entityId: wine.id,
        opType: "save_wine",
        createdLocallyOnly: isNew,
        payload: { wine, isNew },
        executeRemote: () =>
          isNew ? createWineInFirestore(uid, wine) : updateWineInFirestore(uid, wine),
      })
        .then((res) => {
          const currentCount = (pendingOpsCountRef.current.get(wine.id) ?? 1) - 1;
          if (currentCount <= 0) pendingOpsCountRef.current.delete(wine.id);
          else pendingOpsCountRef.current.set(wine.id, currentCount);

          setSyncStatus("saved");
          if (!res.synced) {
            if (res.errorKind === "quota") setSyncQuotaExceeded(true);
            setSyncMessage(res.errorMessage || "Artículo guardado en esta PC (pendiente Firebase).");
          }
          return true;
        })
        .catch(() => {
          const currentCount = (pendingOpsCountRef.current.get(wine.id) ?? 1) - 1;
          if (currentCount <= 0) pendingOpsCountRef.current.delete(wine.id);
          else pendingOpsCountRef.current.set(wine.id, currentCount);
          setSyncStatus("saved");
          setSyncMessage("Artículo guardado en esta PC (pendiente de sincronizar).");
          return true;
        });
    },
    []
  );

  // Automatic one-time migration of legacy embedded WineVariant entries into independent WineItem articles
  const migratedVariantParentsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (
      !authReady ||
      !tenantUid ||
      remoteSyncedUid !== tenantUid ||
      isEmployee ||
      wines.length === 0
    ) {
      return;
    }
    const unmigratedParents = wines.filter(
      (w) =>
        Array.isArray(w.variants) &&
        w.variants.length > 0 &&
        !migratedVariantParentsRef.current.has(w.id)
    );
    if (unmigratedParents.length === 0) return;
    for (const p of unmigratedParents) {
      migratedVariantParentsRef.current.add(p.id);
    }

    const existingIds = new Set(winesRef.current.map((w) => w.id));
    const { nextWines, changedWines, createdArticles } =
      migrateLegacyWineVariantsToIndependentArticles(winesRef.current);
    if (changedWines.length === 0) return;

    for (const cw of changedWines) {
      pendingWinesRef.current.set(cw.id, cw);
    }
    winesRef.current = nextWines;
    setWines(nextWines);
    void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);
    for (const cw of changedWines) {
      void queueWineSaveLocalFirst(tenantUid, cw, !existingIds.has(cw.id));
    }
    if (createdArticles.length > 0) {
      setSyncStatus("saved");
      setSyncMessage(
        `Se convirtieron ${createdArticles.length} variante(s) en artículos independientes.`
      );
    }
  }, [authReady, isEmployee, queueWineSaveLocalFirst, remoteSyncedUid, tenantUid, wines]);

  const syncDescriptiveGlobalProposalIfAllowed = useCallback(
    (itemsToShare: WineItem[], opts?: { skipGlobalSync?: boolean }) => {
      if (opts?.skipGlobalSync) return;
      const currentUser = userRef.current;
      if (!currentUser || !isVerifiedNonAnonymousUser(currentUser) || !tenantUid) return;
      const verifiedUid = currentUser.uid;
      const verifiedEmailOk = currentUser.emailVerified;
      const shareEnabled = tenantEntitlement?.compartirEnGlobal !== false;
      if (!shareEnabled) return;
      for (const item of itemsToShare.slice(0, 60)) {
        void resolveOrProposeGlobalArticle({
          uid: verifiedUid,
          emailVerified: verifiedEmailOk,
          comercioId: tenantUid,
          compartirEnGlobal: shareEnabled,
          candidate: {
            nombre: item.nombre,
            marca: item.bodega,
            categoria: item.tipo,
            varietal: item.varietal,
            volumen: item.volumen,
            region: item.region,
            eanUnidad: item.codigoBarra,
            eanCaja: item.codigoBarraCaja,
            unidadesPorCaja: item.unidadesPorCaja,
            imagenPath: item.imagenPath || item.storeImageUrl,
          },
        }).catch(() => undefined);
      }
    },
    [tenantEntitlement?.compartirEnGlobal, tenantUid]
  );

  const handleWineScanned = useCallback(
    (
      incoming: WineItem,
      mergeIfExists: boolean,
      options?: { skipGlobalSync?: boolean }
    ): { id: string; merged: boolean; persisted?: Promise<boolean> } => {
      if (isEmployee) {
        return {
          id: incoming.id,
          merged: false,
          persisted: Promise.resolve(false),
        };
      }
      const uid = tenantUid;
      const currentWines = winesRef.current;

      if (mergeIfExists) {
        const dup = findDuplicateCandidate(incoming, currentWines);
        if (dup.kind === "exact") {
          const existing = dup.existing;
          const merged: WineItem = {
            ...existing,
            cantidad: existing.cantidad + 1,
            bodega: existing.bodega || incoming.bodega,
            varietal: existing.varietal || incoming.varietal,
            cosecha: existing.cosecha || incoming.cosecha,
            region: existing.region || incoming.region,
            precio: existing.precio ?? incoming.precio,
            fuentePrecio: existing.fuentePrecio || incoming.fuentePrecio,
            productoUrl: existing.productoUrl || incoming.productoUrl,
            storeImageDataUrl:
              existing.storeImageDataUrl || incoming.storeImageDataUrl,
            scannedImageDataUrl:
              existing.scannedImageDataUrl || incoming.scannedImageDataUrl,
            enriched: existing.enriched || incoming.enriched,
            updatedAt: new Date().toISOString(),
          };
          pendingWinesRef.current.set(existing.id, merged);
          const nextWines = currentWines.map((w) =>
            w.id === existing.id ? merged : w
          );
          winesRef.current = nextWines;
          setWines(nextWines);
          const persisted = queueWineSaveLocalFirst(uid, merged, false);
          return { id: existing.id, merged: true, persisted };
        }
      }

      const quotaCheck = validateCanCreateProduct(
        tenantEntitlement,
        currentWines.length,
        isSuperAdmin
      );
      if (!quotaCheck.ok) {
        setSyncStatus("error");
        setSyncMessage(quotaCheck.message);
        return {
          id: incoming.id,
          merged: false,
          persisted: Promise.resolve(false),
        };
      }

      const rawSafeIncoming: WineItem = {
        ...incoming,
        id: sanitizeFirestoreId(incoming.id, "wine"),
      };
      const safeIncoming: WineItem =
        (rawSafeIncoming.priceHistory?.length ?? 0) > 0
          ? rawSafeIncoming
          : appendWinePriceHistoryIfChanged(null, rawSafeIncoming, "Alta inicial");
      pendingDeletesRef.current.delete(safeIncoming.id);
      pendingWinesRef.current.set(safeIncoming.id, safeIncoming);
      pendingResetToAllRef.current = true;
      const nextWines = [safeIncoming, ...currentWines];
      winesRef.current = nextWines;
      setWines(nextWines);
      const persisted = queueWineSaveLocalFirst(uid, safeIncoming, true);
      syncDescriptiveGlobalProposalIfAllowed([safeIncoming], options);
      return { id: safeIncoming.id, merged: false, persisted };
    },
    [
      isEmployee,
      isSuperAdmin,
      queueWineSaveLocalFirst,
      syncDescriptiveGlobalProposalIfAllowed,
      tenantEntitlement,
      tenantUid,
    ]
  );

  const handleMergeIntoExistingWine = useCallback(
    (
      existingWineId: string,
      incoming: WineItem
    ): { id: string; merged: boolean; wine?: WineItem; persisted?: Promise<boolean> } => {
      if (isEmployee) {
        return {
          id: incoming.id,
          merged: false,
          persisted: Promise.resolve(false),
        };
      }
      const uid = tenantUid;
      const currentWines = winesRef.current;
      const existing =
        currentWines.find((w) => w.id === existingWineId) ??
        pendingWinesRef.current.get(existingWineId);

      if (!existing) {
        return handleWineScanned(incoming, false);
      }

      const merged: WineItem = {
        ...existing,
        cantidad: existing.cantidad + 1,
        bodega: existing.bodega || incoming.bodega,
        varietal: existing.varietal || incoming.varietal,
        cosecha: existing.cosecha || incoming.cosecha,
        region: existing.region || incoming.region,
        precio: existing.precio ?? incoming.precio,
        fuentePrecio: existing.fuentePrecio || incoming.fuentePrecio,
        productoUrl: existing.productoUrl || incoming.productoUrl,
        storeImageDataUrl:
          existing.storeImageDataUrl || incoming.storeImageDataUrl,
        scannedImageDataUrl:
          existing.scannedImageDataUrl || incoming.scannedImageDataUrl,
        enriched: existing.enriched || incoming.enriched,
        updatedAt: new Date().toISOString(),
      };

      pendingWinesRef.current.set(existing.id, merged);
      const existsInList = currentWines.some((w) => w.id === existing.id);
      const nextWines = existsInList
        ? currentWines.map((w) => (w.id === existing.id ? merged : w))
        : [merged, ...currentWines];
      winesRef.current = nextWines;
      setWines(nextWines);
      const persisted = queueWineSaveLocalFirst(uid, merged, false);
      return { id: existing.id, merged: true, wine: merged, persisted };
    },
    [handleWineScanned, isEmployee, queueWineSaveLocalFirst, tenantUid]
  );

  const handleCreateWinesFromInvoice = useCallback(
    async (
      items: Array<{
        tempKey: string;
        nombre: string;
        bodega: string;
        varietal: string;
        tipo: string;
        volumen: string;
        codigoBarra: string;
        unidadesPorCaja: number;
        costo: number | null;
        supplierId: string;
        supplierName: string;
        notas: string;
      }>
    ): Promise<Record<string, string>> => {
      if (isEmployee) {
        throw new Error("Solo el administrador puede dar de alta artículos desde compras.");
      }
      const createdIds: Record<string, string> = {};
      const persistPromises: Array<Promise<boolean>> = [];
      const nowIso = new Date().toISOString();

      for (const item of items) {
        const quotaCheck = validateCanCreateProduct(
          tenantEntitlement,
          winesRef.current.length,
          isSuperAdmin
        );
        if (!quotaCheck.ok) {
          throw new Error(quotaCheck.message);
        }
        const newId = sanitizeFirestoreId(
          `wine_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          "wine"
        );
        const rawWine: WineItem = {
          id: newId,
          nombre: item.nombre.trim().slice(0, 180) || "Artículo nuevo",
          bodega: item.bodega.trim().slice(0, 140),
          varietal: item.varietal.trim().slice(0, 100),
          tipo: item.tipo || "Otro",
          cosecha: "",
          region: "",
          volumen: item.volumen.trim().slice(0, 40) || "750 ml",
          costo: item.costo !== null && item.costo > 0 ? Math.round(item.costo * 100) / 100 : null,
          precio: null,
          precioMayorista: null,
          precioEtiqueta: null,
          cantidad: 0,
          fuentePrecio: "",
          productoUrl: "",
          notas: item.notas.trim().slice(0, 300),
          scannedImageDataUrl: "",
          storeImageDataUrl: "",
          storeImageUrl: "",
          activeImage: "scanned",
          scannedAt: nowIso,
          updatedAt: nowIso,
          enriched: false,
          outOfStock: true,
          codigoBarra: item.codigoBarra.trim(),
          unidadesPorCaja: Math.max(1, Math.round(item.unidadesPorCaja || 6)),
          supplierIds: item.supplierId ? [item.supplierId] : [],
          supplierNames: item.supplierName ? [item.supplierName] : [],
          priceHistory: [],
        };
        const withHistory = appendWinePriceHistoryIfChanged(
          null,
          rawWine,
          "Alta automática desde factura escaneada"
        );
        const res = handleWineScanned(withHistory, false);
        createdIds[item.tempKey] = res.id;
        if (res.persisted) {
          persistPromises.push(res.persisted);
        }
      }

      if (persistPromises.length > 0) {
        await Promise.allSettled(persistPromises);
      }
      return createdIds;
    },
    [handleWineScanned, isEmployee, isSuperAdmin, tenantEntitlement]
  );

  const handleUpdateWine = useCallback(
    (updated: WineItem) => {
      const uid = tenantUid;
      const prevWine =
        winesRef.current.find((w) => w.id === updated.id) ??
        pendingWinesRef.current.get(updated.id) ??
        null;
      const safeCantidad = Math.min(
        100_000,
        Math.max(-100_000, Math.round(Number(updated.cantidad) || 0))
      );
      const normalizedUpdated: WineItem = {
        ...updated,
        cantidad: safeCantidad,
        outOfStock: safeCantidad <= 0 ? true : Boolean(updated.outOfStock),
      };
      const alreadyLogged =
        (normalizedUpdated.priceHistory?.length ?? 0) > (prevWine?.priceHistory?.length ?? 0);
      const finalWine = alreadyLogged
        ? normalizedUpdated
        : appendWinePriceHistoryIfChanged(prevWine, normalizedUpdated, "Edición");

      pendingWinesRef.current.set(finalWine.id, finalWine);
      const nextWines = winesRef.current.map((w) =>
        w.id === finalWine.id ? finalWine : w
      );
      winesRef.current = nextWines;
      setWines(nextWines);
      void queueWineSaveLocalFirst(uid, finalWine, false);

      const priceOrStockChanged =
        (prevWine?.precio ?? null) !== (finalWine.precio ?? null) ||
        (prevWine?.costo ?? null) !== (finalWine.costo ?? null) ||
        (prevWine?.precioMayorista ?? null) !== (finalWine.precioMayorista ?? null) ||
        prevWine?.cantidad !== finalWine.cantidad ||
        Boolean(prevWine?.outOfStock) !== Boolean(finalWine.outOfStock);
      if (uid && userUid && priceOrStockChanged) {
        void logTenantAuditEvent({
          ownerId: uid,
          actorUid: userUid,
          actorEmail: userRef.current?.email || "",
          actorRole: isSuperAdmin ? "superadmin" : isEmployee ? "employee" : "owner",
          action: "wine_update",
          targetType: "wine",
          targetId: finalWine.id,
          summary: `Actualizó "${finalWine.nombre}" (Precio: ${
            finalWine.precio ?? "-"
          } · Stock: ${finalWine.cantidad})`,
        });
      }
    },
    [isEmployee, isSuperAdmin, queueWineSaveLocalFirst, tenantUid, userUid]
  );

  const handleUpdateWineById = useCallback(
    (id: string, updater: (latest: WineItem) => WineItem): WineItem | null => {
      const uid = tenantUid;
      const current =
        winesRef.current.find((w) => w.id === id) ??
        pendingWinesRef.current.get(id);
      if (!current) return null;
      const updated = updater(current);
      pendingWinesRef.current.set(id, updated);
      const existsInState = winesRef.current.some((w) => w.id === id);
      const nextWines = existsInState
        ? winesRef.current.map((w) => (w.id === id ? updated : w))
        : [updated, ...winesRef.current];
      winesRef.current = nextWines;
      setWines(nextWines);
      void queueWineSaveLocalFirst(uid, updated, false);

      return updated;
    },
    [queueWineSaveLocalFirst, tenantUid]
  );

  const handleBatchUpdateWinePrices = useCallback(
    async (updates: Array<{ wineId: string; precio: number | null }>): Promise<number> => {
      if (isEmployee) return 0;
      if (updates.length === 0) return 0;
      const uid = tenantUid;
      const updateMap = new Map(updates.map((u) => [u.wineId, u.precio]));
      const nowIso = new Date().toISOString();

      const previousWines = winesRef.current;
      const updatedWineObjects: WineItem[] = [];
      const firestorePayload: BatchWinePriceUpdate[] = [];
      const batchOperatorName =
        tenantSession?.employeeRecord?.displayName ||
        user?.displayName ||
        user?.email ||
        "Operador";
      const nextWines = previousWines.map((w) => {
        if (!updateMap.has(w.id)) return w;
        const nextPrice = updateMap.get(w.id) ?? null;
        const nextFuente = nextPrice !== null ? "Manual" : "";
        const nextHistorial = appendWineChangeHistory(w.historialCambios, {
          tipo: "precio_venta",
          valorAnterior: w.precio ?? null,
          valorNuevo: nextPrice,
          origen: "Edición rápida en lote",
          usuario: batchOperatorName,
          fechaHora: nowIso,
        });
        const updatedBase: WineItem = {
          ...w,
          precio: nextPrice,
          fuentePrecio: nextFuente,
          historialCambios: nextHistorial,
          updatedAt: nowIso,
        };
        const updated = appendWinePriceHistoryIfChanged(
          w,
          updatedBase,
          "Edición rápida en lote"
        );
        pendingWinesRef.current.set(w.id, updated);
        updatedWineObjects.push(updated);
        firestorePayload.push({
          wineId: w.id,
          precio: nextPrice,
          fuentePrecio: nextFuente,
          priceHistory: updated.priceHistory,
          historialCambios: updated.historialCambios,
        });
        return updated;
      });

      winesRef.current = nextWines;
      setWines(nextWines);
      void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);

      if (!uid) {
        return firestorePayload.length;
      }

      setSyncStatus("saving");
      setSyncMessage(null);
      try {
        const count = await batchUpdateWinePricesInFirestore(firestorePayload);
        setSyncStatus("saved");
        setSyncMessage(`Se actualizaron ${count} precio(s) en lote.`);
        if (count > 0 && userUid) {
          void logTenantAuditEvent({
            ownerId: uid,
            actorUid: userUid,
            actorEmail: userRef.current?.email || "",
            actorRole: isSuperAdmin ? "superadmin" : "owner",
            action: "wine_batch_price_update",
            targetType: "wine_batch",
            targetId: String(count),
            summary: `Actualizó precios en lote (${count} producto/s)`,
          });
        }
        return count;
      } catch (err) {
        if (isFirestoreQuotaError(err)) setSyncQuotaExceeded(true);
        // Keep local price changes on PC and queue per-wine Firebase updates
        for (const updatedWine of updatedWineObjects) {
          void enqueueAndExecuteSyncOp({
            tenantUid: uid,
            entityKey: `wine:${updatedWine.id}`,
            entityId: updatedWine.id,
            opType: "save_wine",
            payload: { wine: updatedWine, isNew: false },
            executeRemote: () => updateWineInFirestore(uid, updatedWine),
          });
        }
        setSyncStatus("saved");
        setSyncMessage("Precios guardados en esta PC (pendientes de subir a Firebase).");
        if (updatedWineObjects.length > 0 && userUid) {
          void logTenantAuditEvent({
            ownerId: uid,
            actorUid: userUid,
            actorEmail: userRef.current?.email || "",
            actorRole: isSuperAdmin ? "superadmin" : "owner",
            action: "wine_batch_price_update",
            targetType: "wine_batch",
            targetId: String(updatedWineObjects.length),
            summary: `Actualizó precios en lote (${updatedWineObjects.length} producto/s)`,
          });
        }
        return updatedWineObjects.length;
      }
    },
    [isEmployee, isSuperAdmin, tenantUid, userUid]
  );

  const handleApplyStockUpdates = useCallback(
    async (
      updates: StockUpdateEntry[]
    ): Promise<{ updatedCount: number; failedCount: number; queuedOffline: boolean }> => {
      if (updates.length === 0) {
        return { updatedCount: 0, failedCount: 0, queuedOffline: false };
      }

      const uid = tenantUid;
      const updateMap = new Map<string, number>();
      for (const u of updates) {
        const safeCant = Math.min(
          100_000,
          Math.max(0, Math.round(Number(u.nextCantidad) || 0))
        );
        updateMap.set(u.wineId, safeCant);
      }

      const nowIso = new Date().toISOString();
      const updatedWineObjects: WineItem[] = [];
      const payload: WineStockBatchUpdateItem[] = [];

      const nextWines = winesRef.current.map((w) => {
        if (!updateMap.has(w.id)) return w;
        const safeCant = updateMap.get(w.id) ?? 0;
        const nextOutOfStock = safeCant <= 0;
        const updatedWine: WineItem = {
          ...w,
          cantidad: safeCant,
          outOfStock: nextOutOfStock,
          updatedAt: nowIso,
        };
        pendingWinesRef.current.set(w.id, updatedWine);
        updatedWineObjects.push(updatedWine);
        payload.push({
          wineId: w.id,
          nextCantidad: safeCant,
          nextOutOfStock,
        });
        return updatedWine;
      });

      if (payload.length === 0) {
        return { updatedCount: 0, failedCount: 0, queuedOffline: false };
      }

      winesRef.current = nextWines;
      setWines(nextWines);
      void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);

      if (!uid) {
        return { updatedCount: payload.length, failedCount: 0, queuedOffline: false };
      }

      setSyncStatus("saving");
      setSyncMessage(null);

      try {
        const res = await bulkUpdateWineStocksInFirestore(uid, payload);
        setSyncStatus("saved");
        setSyncMessage(
          res.failedIds.length > 0
            ? `Stock actualizado en ${res.updatedIds.length} producto(s) (${res.failedIds.length} con error).`
            : `Stock actualizado en ${res.updatedIds.length} producto(s).`
        );
        if (res.updatedIds.length > 0 && userUid) {
          void logTenantAuditEvent({
            ownerId: uid,
            actorUid: userUid,
            actorEmail: userRef.current?.email || "",
            actorRole: isSuperAdmin ? "superadmin" : isEmployee ? "employee" : "owner",
            action: "wine_batch_stock_update",
            targetType: "wine_batch",
            targetId: String(res.updatedIds.length),
            summary: `Actualizó stock en sección Stocks (${res.updatedIds.length} artículo/s)`,
          });
        }
        return {
          updatedCount: res.updatedIds.length,
          failedCount: res.failedIds.length,
          queuedOffline: false,
        };
      } catch (err) {
        if (isFirestoreQuotaError(err)) setSyncQuotaExceeded(true);
        const batchEntityId = `stock_batch_${Date.now()}`;
        void enqueueAndExecuteSyncOp({
          tenantUid: uid,
          entityKey: `stock_batch:${batchEntityId}`,
          entityId: batchEntityId,
          opType: "bulk_update_stocks",
          payload: { updates: payload },
          executeRemote: async () => {
            await bulkUpdateWineStocksInFirestore(uid, payload);
          },
        });
        setSyncStatus("saved");
        setSyncMessage("Stock guardado localmente (pendiente de subir a Firebase).");
        if (userUid) {
          void logTenantAuditEvent({
            ownerId: uid,
            actorUid: userUid,
            actorEmail: userRef.current?.email || "",
            actorRole: isSuperAdmin ? "superadmin" : isEmployee ? "employee" : "owner",
            action: "wine_batch_stock_update",
            targetType: "wine_batch",
            targetId: String(payload.length),
            summary: `Actualizó stock en sección Stocks (${payload.length} artículo/s, en cola offline)`,
          });
        }
        return {
          updatedCount: payload.length,
          failedCount: 0,
          queuedOffline: true,
        };
      }
    },
    [isEmployee, isSuperAdmin, tenantUid, userUid]
  );

  const handleDeleteWine = useCallback(
    (id: string) => {
      if (isEmployee) return;
      const deletedWine = winesRef.current.find((w) => w.id === id);
      pendingDeletesRef.current.add(id);
      pendingWinesRef.current.delete(id);
      const nextWines = winesRef.current.filter((w) => w.id !== id);
      winesRef.current = nextWines;
      setWines(nextWines);
      void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);
      const containingListIds = customListsRef.current
        .filter((l) => l.wineIds.includes(id))
        .map((l) => l.id);
      if (tenantUid) {
        if (userUid) {
          void logTenantAuditEvent({
            ownerId: tenantUid,
            actorUid: userUid,
            actorEmail: userRef.current?.email || "",
            actorRole: isSuperAdmin ? "superadmin" : "owner",
            action: "wine_delete",
            targetType: "wine",
            targetId: id,
            summary: `Eliminó artículo "${deletedWine?.nombre || id}"`,
          });
        }
        void enqueueAndExecuteSyncOp({
          tenantUid,
          entityKey: `wine:${id}`,
          entityId: id,
          opType: "delete_wine",
          payload: { wineId: id, listIds: containingListIds },
          executeRemote: () => deleteWineInFirestore(id, containingListIds),
        }).finally(() => {
          pendingDeletesRef.current.delete(id);
        });
      } else {
        pendingDeletesRef.current.delete(id);
      }
    },
    [isEmployee, isSuperAdmin, tenantUid, userUid]
  );

  const handleClearAll = useCallback(() => {
    if (isEmployee) return;
    const prevWines = winesRef.current;
    const prevLists = customListsRef.current;
    pendingWinesRef.current.clear();
    winesRef.current = [];
    setWines([]);
    void clearWineCache({ clearEnrich: false });
    if (tenantUid) {
      if (prevWines.length > 0 && userUid) {
        void logTenantAuditEvent({
          ownerId: tenantUid,
          actorUid: userUid,
          actorEmail: userRef.current?.email || "",
          actorRole: isSuperAdmin ? "superadmin" : "owner",
          action: "wine_clear_all",
          targetType: "inventory",
          targetId: tenantUid,
          summary: `Vació el inventario completo (${prevWines.length} artículos)`,
        });
      }
      void persistMutation(() => clearAllWinesInFirestore(prevWines, prevLists));
    }
  }, [clearWineCache, isEmployee, isSuperAdmin, persistMutation, tenantUid, userUid]);

  const handleRateLimit = useCallback(() => {
    setCaptureMode("photo_batch");
    setRateLimitBanner(
      "Se alcanzó momentáneamente el límite de lecturas. Se pausó el escaneo continuo; podés seguir sacando foto por foto."
    );
  }, []);

  const handleQuotaOrAccessBlock = useCallback((message: string) => {
    setCaptureMode("photo_batch");
    setRateLimitBanner(message);
  }, []);

  const {
    jobs: backgroundJobs,
    stats: backgroundStats,
    enqueueCapture,
    resolveDuplicateJob,
    resolveGlobalJob,
    retryJob,
    retryAllErrorJobs,
    dismissJob,
    clearFinishedJobs,
  } = useBackgroundScanQueue({
    getWines: getWinesSnapshot,
    disableGlobalCatalog: isGlobalCatalogDisabled,
    onWineScanned: handleWineScanned,
    onMergeIntoExisting: handleMergeIntoExistingWine,
    onUpdateWineById: handleUpdateWineById,
    onRateLimit: handleRateLimit,
    onQuotaOrAccessBlock: handleQuotaOrAccessBlock,
  });

  const handleManualLoadFromJob = useCallback((job: BackgroundScanJob) => {
    const nowIso = new Date().toISOString();
    const draftWine: WineItem = {
      id: `wine_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      nombre: "",
      bodega: "",
      varietal: "",
      tipo: "Tinto",
      cosecha: "",
      region: "",
      volumen: "750 ml",
      precio: null,
      precioEtiqueta: null,
      cantidad: 1,
      fuentePrecio: "",
      productoUrl: "",
      notas: "",
      scannedImageDataUrl: job.imageDataUrl,
      activeImage: "scanned",
      scannedAt: nowIso,
      updatedAt: nowIso,
      enriched: false,
    };
    setSelectedWineState({
      wine: draftWine,
      sourceErrorJobId: job.id,
    });
  }, []);

  const confirmDuplicateJobs = backgroundJobs.filter(
    (j) =>
      (j.status === "confirm_duplicate" && j.duplicatePrompt) ||
      (j.status === "confirm_global" && j.globalPrompt)
  );

  const activeDuplicateJob =
    (explicitDuplicateJobId
      ? confirmDuplicateJobs.find((j) => j.id === explicitDuplicateJobId)
      : undefined) ??
    confirmDuplicateJobs.find((j) => !snoozedDuplicateIds.has(j.id)) ??
    null;

  const handleReviewDuplicateJob = useCallback((jobId: string) => {
    setSnoozedDuplicateIds((prev) => {
      if (!prev.has(jobId)) return prev;
      const next = new Set(prev);
      next.delete(jobId);
      return next;
    });
    setExplicitDuplicateJobId(jobId);
  }, []);

  const handleImportSeparateWine = useCallback(
    (wine: WineItem): { ok: boolean; message?: string } => {
      const quotaCheck = validateCanCreateProduct(
        tenantEntitlement,
        winesRef.current.length,
        isSuperAdmin
      );
      if (!quotaCheck.ok) {
        setSyncStatus("error");
        setSyncMessage(quotaCheck.message);
        return { ok: false, message: quotaCheck.message };
      }
      handleWineScanned(wine, false);
      return { ok: true };
    },
    [handleWineScanned, isSuperAdmin, tenantEntitlement]
  );

  const handleContributeGlobalCatalog = useCallback(
    (importedWines: WineItem[]) => {
      if (importedWines.length === 0) return;
      syncDescriptiveGlobalProposalIfAllowed(importedWines);
    },
    [syncDescriptiveGlobalProposalIfAllowed]
  );

  const handleBulkImportWines = useCallback(
    async (
      input: { creates: WineItem[]; updates: WineItem[] },
      onProgress?: (progress: BulkImportCommitProgress) => void
    ): Promise<BulkImportCommitResult> => {
      if (isEmployee) {
        return {
          createdIds: [],
          updatedIds: [],
          skippedQuotaIds: input.creates.map((w) => ({
            id: w.id,
            nombre: w.nombre,
            reason: "Los empleados tienen acceso solo lectura.",
          })),
          failedIds: input.updates.map((w) => ({
            id: w.id,
            nombre: w.nombre,
            reason: "Los empleados tienen acceso solo lectura.",
          })),
        };
      }

      const currentCount = winesRef.current.length;
      const unlimited = isSuperAdmin || !tenantEntitlement;
      const remainingSlots = unlimited
        ? Number.POSITIVE_INFINITY
        : Math.max(0, tenantEntitlement.limite_productos - currentCount);

      let allowedCreates: WineItem[] = [];
      const skippedQuotaIds: Array<{ id: string; nombre: string; reason: string }> = [];

      if (input.creates.length > 0) {
        const accountStatusCheck = validateCanCreateProduct(
          tenantEntitlement,
          0,
          isSuperAdmin
        );
        if (!accountStatusCheck.ok && remainingSlots > 0) {
          for (const w of input.creates) {
            skippedQuotaIds.push({
              id: w.id,
              nombre: w.nombre,
              reason: accountStatusCheck.message,
            });
          }
        } else {
          const cap = Number.isFinite(remainingSlots)
            ? Math.min(input.creates.length, remainingSlots)
            : input.creates.length;
          allowedCreates = input.creates.slice(0, cap);
          const overflow = input.creates.slice(cap);
          if (overflow.length > 0) {
            const limitCheck = validateCanCreateProduct(
              tenantEntitlement,
              tenantEntitlement?.limite_productos ?? currentCount,
              isSuperAdmin
            );
            const reason =
              limitCheck.message ||
              `Límite de ${tenantEntitlement?.limite_productos ?? currentCount} artículos del plan alcanzado`;
            for (const w of overflow) {
              skippedQuotaIds.push({ id: w.id, nombre: w.nombre, reason });
            }
          }
        }
      }

      const safeCreates = allowedCreates.map((w) => ({
        ...w,
        id: sanitizeFirestoreId(w.id, "wine"),
      }));
      const safeUpdates = input.updates.map((w) => ({
        ...w,
        id: sanitizeFirestoreId(w.id, "wine"),
      }));

      if (safeCreates.length === 0 && safeUpdates.length === 0) {
        return { createdIds: [], updatedIds: [], skippedQuotaIds, failedIds: [] };
      }

      setSyncStatus("saving");
      setSyncMessage(null);

      let createdIds: string[] = [];
      let updatedIds: string[] = [];
      let failedIds: Array<{ id: string; nombre: string; reason: string }> = [];
      let savedOfflineOnly = false;

      const uid = tenantUid;
      const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;

      if (!uid || !isOnline) {
        savedOfflineOnly = true;
        createdIds = safeCreates.map((w) => w.id);
        updatedIds = safeUpdates.map((w) => w.id);
      } else {
        try {
          const remoteRes = await bulkSaveImportedWinesToFirestore(
            uid,
            safeCreates,
            safeUpdates,
            onProgress
          );
          createdIds = remoteRes.createdIds;
          updatedIds = remoteRes.updatedIds;
          failedIds = remoteRes.failedIds;
        } catch (err) {
          if (isFirestoreOfflineError(err)) {
            savedOfflineOnly = true;
            createdIds = safeCreates.map((w) => w.id);
            updatedIds = safeUpdates.map((w) => w.id);
          } else {
            if (isFirestoreQuotaError(err)) {
              setSyncQuotaExceeded(true);
            }
            const errMsg = formatFirestoreUserError(
              err,
              "No se pudo completar el guardado masivo en la nube."
            );
            setSyncStatus("error");
            setSyncMessage(errMsg);
            return {
              createdIds: [],
              updatedIds: [],
              skippedQuotaIds,
              failedIds: [
                ...safeCreates.map((w) => ({ id: w.id, nombre: w.nombre, reason: errMsg })),
                ...safeUpdates.map((w) => ({ id: w.id, nombre: w.nombre, reason: errMsg })),
              ],
            };
          }
        }
      }

      const createdSet = new Set(createdIds);
      const updatedSet = new Set(updatedIds);
      const committedCreates = safeCreates.filter((w) => createdSet.has(w.id));
      const committedUpdatesMap = new Map(
        safeUpdates.filter((w) => updatedSet.has(w.id)).map((w) => [w.id, w])
      );

      for (const cw of committedCreates) {
        pendingDeletesRef.current.delete(cw.id);
        pendingWinesRef.current.set(cw.id, cw);
      }
      for (const uw of committedUpdatesMap.values()) {
        pendingWinesRef.current.set(uw.id, uw);
      }

      if (committedCreates.length > 0 || committedUpdatesMap.size > 0) {
        const currentList = winesRef.current;
        const nextWithUpdates = currentList.map((w) => committedUpdatesMap.get(w.id) ?? w);
        const existingSet = new Set(nextWithUpdates.map((w) => w.id));
        const brandNew = committedCreates.filter((w) => !existingSet.has(w.id));
        const nextWines = [...brandNew.reverse(), ...nextWithUpdates];
        winesRef.current = nextWines;
        setWines(nextWines);
        pendingResetToAllRef.current = true;
        void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);
      }

      setSyncStatus("saved");
      if (savedOfflineOnly) {
        setSyncMessage(
          `Se guardaron ${createdIds.length + updatedIds.length} artículos en esta PC (modo sin conexión).`
        );
      } else {
        setSyncMessage(
          `Guardado masivo completado (${createdIds.length} nuevos, ${updatedIds.length} actualizados).`
        );
      }

      return {
        createdIds,
        updatedIds,
        skippedQuotaIds,
        failedIds,
      };
    },
    [isEmployee, isSuperAdmin, tenantEntitlement, tenantUid]
  );

  const listImport = useListImport({
    existingWines: wines,
    onImportWine: handleImportSeparateWine,
    onUpdateExistingWine: handleUpdateWine,
    onBulkImportWines: handleBulkImportWines,
    onContributeGlobalCatalog: handleContributeGlobalCatalog,
    tenantUid,
    maxArticulosImportacion: tenantEntitlement?.maxArticulosImportacion,
    maxEscriturasDia: tenantEntitlement?.maxEscriturasDia,
    aiQuotaRemaining: aiQuotaInfo.remaining,
    isSuperAdmin,
  });

  const resetListImportIfErrored = listImport.resetImport;
  const listImportPhase = listImport.phase;
  const openListImportModal = useCallback(() => {
    if (isPdfArticleImportDisabled) return;
    if (listImportPhase === "error") {
      resetListImportIfErrored();
    }
    setShowListImport(true);
  }, [isPdfArticleImportDisabled, listImportPhase, resetListImportIfErrored]);

  useEffect(() => {
    if (isPdfArticleImportDisabled && showListImport) {
      setShowListImport(false);
    }
  }, [isPdfArticleImportDisabled, showListImport]);

  const prevImportPhaseRef = useRef(listImport.phase);
  useEffect(() => {
    const prevPhase = prevImportPhaseRef.current;
    prevImportPhaseRef.current = listImport.phase;
    if (
      prevPhase !== "completed" &&
      listImport.phase === "completed" &&
      listImport.stats.done > 0 &&
      tenantUid &&
      userUid
    ) {
      void logTenantAuditEvent({
        ownerId: tenantUid,
        actorUid: userUid,
        actorEmail: userRef.current?.email || "",
        actorRole: isSuperAdmin ? "superadmin" : isEmployee ? "employee" : "owner",
        action: "import_commit",
        targetType: "import",
        targetId: listImport.fileName || "import",
        summary: `Importó ${listImport.stats.done} artículo(s)${
          listImport.fileName ? ` desde "${listImport.fileName}"` : ""
        }`,
      });
    }
  }, [
    isEmployee,
    isSuperAdmin,
    listImport.fileName,
    listImport.phase,
    listImport.stats.done,
    tenantUid,
    userUid,
  ]);

  useEffect(() => {
    if (
      !authReady ||
      !userUid ||
      !tenantSessionReady ||
      !tenantAccess.allowed ||
      !tenantUid ||
      isEmployee ||
      remoteSyncedUid !== tenantUid ||
      dailyAutoBackupRunningRef.current
    ) {
      return;
    }
    if (winesRef.current.length === 0) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
      now.getDate()
    ).padStart(2, "0")}`;
    const storageKey = `cavascan_auto_backup_date:${tenantUid}`;
    try {
      if (localStorage.getItem(storageKey) === todayKey) return;
    } catch {
      return;
    }

    dailyAutoBackupRunningRef.current = true;
    void createCloudBackupSnapshot(
      tenantUid,
      winesRef.current,
      customListsRef.current,
      "auto"
    )
      .then(() => {
        try {
          localStorage.setItem(storageKey, todayKey);
        } catch {
          // Ignore storage quota
        }
      })
      .catch(() => undefined)
      .finally(() => {
        dailyAutoBackupRunningRef.current = false;
      });
  }, [
    authReady,
    isEmployee,
    remoteSyncedUid,
    tenantAccess.allowed,
    tenantSessionReady,
    tenantUid,
    userUid,
  ]);

  const handleImportFromGlobalCatalog = useCallback(
    async (
      items: WineItem[]
    ): Promise<{ importedCount: number; importedIds: string[] }> => {
      if (isEmployee) {
        throw new Error("Los empleados tienen acceso solo lectura al inventario.");
      }
      let importedCount = 0;
      const importedIds: string[] = [];
      for (const item of items) {
        const quotaCheck = validateCanCreateProduct(
          tenantEntitlement,
          winesRef.current.length,
          isSuperAdmin
        );
        if (!quotaCheck.ok) {
          setSyncStatus("error");
          setSyncMessage(quotaCheck.message);
          if (importedCount === 0) {
            throw new Error(quotaCheck.message);
          }
          break;
        }
        const res = handleWineScanned(item, false, { skipGlobalSync: true });
        importedCount += 1;
        if (res.id) {
          importedIds.push(res.id);
        }
      }
      return { importedCount, importedIds };
    },
    [handleWineScanned, isEmployee, isSuperAdmin, tenantEntitlement]
  );

  const handleQuickCreateFromGlobalCatalog = useCallback(
    async (item: WineItem): Promise<WineItem | null> => {
      if (isEmployee) return null;
      const quotaCheck = validateCanCreateProduct(
        tenantEntitlement,
        winesRef.current.length,
        isSuperAdmin
      );
      if (!quotaCheck.ok) {
        setSyncStatus("error");
        setSyncMessage(quotaCheck.message);
        throw new Error(quotaCheck.message);
      }
      const res = handleWineScanned(item, false, { skipGlobalSync: true });
      return winesRef.current.find((w) => w.id === res.id) ?? { ...item, id: res.id };
    },
    [handleWineScanned, isEmployee, isSuperAdmin, tenantEntitlement]
  );

  const handleCreateWineList = useCallback(
    async (input: { name: string; description?: string; wineIds: string[] }) => {
      if (!tenantUid) throw new Error("Iniciá sesión para crear listados.");
      setSyncStatus("saving");
      try {
        const created = await createCustomWineList(tenantUid, input);
        setSyncStatus("saved");
        return created;
      } catch (err) {
        setSyncStatus("error");
        setSyncMessage(
          formatFirestoreUserError(err, "No se pudo guardar el listado en la base de datos.")
        );
        throw err;
      }
    },
    [tenantUid]
  );

  const handleUpdateWineListMetadata = useCallback(
    async (listId: string, input: { name: string; description?: string }) => {
      setSyncStatus("saving");
      try {
        await updateCustomWineListMetadata(listId, input);
        setSyncStatus("saved");
      } catch (err) {
        setSyncStatus("error");
        setSyncMessage(formatFirestoreUserError(err, "No se pudo actualizar el listado."));
        throw err;
      }
    },
    []
  );

  const handleSetWineListProducts = useCallback(
    async (listId: string, nextWineIds: string[], currentWineIds: string[]) => {
      if (!tenantUid) throw new Error("Iniciá sesión para actualizar listados.");
      setSyncStatus("saving");
      try {
        await setCustomWineListProducts(tenantUid, listId, nextWineIds, currentWineIds);
        setSyncStatus("saved");
      } catch (err) {
        setSyncStatus("error");
        setSyncMessage(
          formatFirestoreUserError(err, "No se pudo guardar la selección de productos.")
        );
        throw err;
      }
    },
    [tenantUid]
  );

  const handleAddWinesToList = useCallback(
    async (listId: string, wineIdsToAdd: string[], existingWineIds: string[]) => {
      if (!tenantUid) throw new Error("Iniciá sesión para actualizar listados.");
      setSyncStatus("saving");
      try {
        const added = await addWinesToCustomList(
          tenantUid,
          listId,
          wineIdsToAdd,
          existingWineIds
        );
        setSyncStatus("saved");
        return added;
      } catch (err) {
        setSyncStatus("error");
        setSyncMessage(
          formatFirestoreUserError(err, "No se pudieron agregar los productos al listado.")
        );
        throw err;
      }
    },
    [tenantUid]
  );

  const handleRemoveWineFromList = useCallback(
    async (listId: string, wineId: string) => {
      await persistMutation(() => removeWineFromCustomList(listId, wineId));
    },
    [persistMutation]
  );

  const handleDeleteWineList = useCallback(
    async (listId: string, memberWineIds: string[]) => {
      setSyncStatus("saving");
      try {
        await deleteCustomWineList(listId, memberWineIds);
        setSyncStatus("saved");
      } catch (err) {
        setSyncStatus("error");
        setSyncMessage(formatFirestoreUserError(err, "No se pudo eliminar el listado."));
        throw err;
      }
    },
    []
  );

  const handleOpenInventoryTab = useCallback(() => {
    if (pendingResetToAllRef.current) {
      setActiveListId("all");
      pendingResetToAllRef.current = false;
    }
    setActiveTab("articles");
    setArticlesSubTab("inventory");
    setExpandedSidebarGroup("articles");
  }, []);

  const handleOpenArticlesSection = useCallback((sub: ArticlesSubTab) => {
    if (isEmployee && sub !== "inventory") {
      setActiveTab("articles");
      setArticlesSubTab("inventory");
      setExpandedSidebarGroup("articles");
      return;
    }
    if (sub === "import_file") {
      if (isPdfArticleImportDisabled) {
        setActiveTab("articles");
        setArticlesSubTab("inventory");
        setExpandedSidebarGroup("articles");
        return;
      }
      if (listImportPhase === "error") {
        resetListImportIfErrored();
      }
      setActiveTab("articles");
      setArticlesSubTab("import_file");
      setExpandedSidebarGroup("articles");
      return;
    }
    if (sub === "global_catalog" && isGlobalCatalogDisabled) {
      setActiveTab("articles");
      setArticlesSubTab("inventory");
      setExpandedSidebarGroup("articles");
      return;
    }
    if (sub === "inventory" && pendingResetToAllRef.current) {
      setActiveListId("all");
      pendingResetToAllRef.current = false;
    }
    setActiveTab("articles");
    setArticlesSubTab(sub);
    setExpandedSidebarGroup("articles");
  }, [
    isEmployee,
    isGlobalCatalogDisabled,
    isPdfArticleImportDisabled,
    listImportPhase,
    resetListImportIfErrored,
  ]);

  const handleCreateManualWine = useCallback(
    async (wine: WineItem) => {
      if (isEmployee) {
        throw new Error("Los empleados tienen acceso solo lectura al inventario.");
      }
      const quotaCheck = validateCanCreateProduct(
        tenantEntitlement,
        winesRef.current.length,
        isSuperAdmin
      );
      if (!quotaCheck.ok) {
        setSyncStatus("error");
        setSyncMessage(quotaCheck.message);
        throw new Error(quotaCheck.message);
      }
      const res = handleWineScanned(wine, false, { skipGlobalSync: true });
      await (res.persisted ?? Promise.resolve(true));
      syncDescriptiveGlobalProposalIfAllowed([wine]);
    },
    [
      handleWineScanned,
      isEmployee,
      isSuperAdmin,
      syncDescriptiveGlobalProposalIfAllowed,
      tenantEntitlement,
    ]
  );

  // ---------- ERP Persistence Handlers (Local-First + Offline/Quota Queue) ----------
  const handleSaveSupplier = useCallback(
    async (
      supplier: Omit<Supplier, "createdAt" | "updatedAt"> & {
        createdAt?: string;
        updatedAt?: string;
      }
    ) => {
      if (!tenantUid) throw new Error("Iniciá sesión para guardar proveedores.");
      const saved = buildNormalizedSupplierRecord(supplier);
      const isNew = !suppliersRef.current.some((s) => s.id === saved.id);
      const nextSuppliers = [
        saved,
        ...suppliersRef.current.filter((s) => s.id !== saved.id),
      ].sort((a, b) => a.name.localeCompare(b.name, "es"));

      suppliersRef.current = nextSuppliers;
      setSuppliers(nextSuppliers);
      await saveLocalErpSnapshot(tenantUid, "suppliers", nextSuppliers);

      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `supplier:${saved.id}`,
        entityId: saved.id,
        opType: "save_supplier",
        createdLocallyOnly: isNew,
        payload: { supplier: saved },
        executeRemote: () => saveSupplierInFirestore(tenantUid, saved).then(() => undefined),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? `Proveedor "${saved.name}" guardado.`
          : `Proveedor "${saved.name}" guardado en la PC (pendiente de Firebase).`
      );
      return saved;
    },
    [tenantUid]
  );

  const handleDeleteSupplier = useCallback(
    async (supplierId: string) => {
      const nextSuppliers = suppliersRef.current.filter((s) => s.id !== supplierId);
      suppliersRef.current = nextSuppliers;
      setSuppliers(nextSuppliers);
      if (!tenantUid) return;

      await saveLocalErpSnapshot(tenantUid, "suppliers", nextSuppliers);
      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `supplier:${supplierId}`,
        entityId: supplierId,
        opType: "delete_supplier",
        payload: { supplierId },
        executeRemote: () => deleteSupplierInFirestore(supplierId),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Proveedor eliminado."
          : "Proveedor eliminado en la PC (pendiente de sincronizar con Firebase)."
      );
    },
    [tenantUid]
  );

  const handleCreateSupplierPayment = useCallback(
    async (
      payment: Omit<SupplierPayment, "createdAt" | "updatedAt">,
      linkedPurchase?: PurchaseRecord | null
    ) => {
      if (!tenantUid) throw new Error("Iniciá sesión para registrar pagos.");
      const saved = buildNormalizedSupplierPaymentRecord(payment);
      const nextPayments = [
        saved,
        ...supplierPaymentsRef.current.filter((p) => p.id !== saved.id),
      ].sort((a, b) => {
        const cmp = b.paymentDate.localeCompare(a.paymentDate);
        return cmp !== 0
          ? cmp
          : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
      supplierPaymentsRef.current = nextPayments;
      setSupplierPayments(nextPayments);
      await saveLocalErpSnapshot(tenantUid, "supplierPayments", nextPayments);

      const shouldCreditPurchase = isEffectiveSupplierPayment(saved);
      if (linkedPurchase?.id && shouldCreditPurchase) {
        const nextPurchases = purchasesRef.current.map((p) =>
          p.id === linkedPurchase.id
            ? applySupplierPaymentDeltaToPurchase(p, saved.amount)
            : p
        );
        purchasesRef.current = nextPurchases;
        setPurchases(nextPurchases);
        await saveLocalErpSnapshot(tenantUid, "purchases", nextPurchases);
      }

      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `supplierPayment:${saved.id}`,
        entityId: saved.id,
        opType: "create_supplier_payment",
        createdLocallyOnly: true,
        payload: { payment: saved, linkedPurchase: linkedPurchase ?? null },
        executeRemote: () =>
          createSupplierPaymentInFirestore(tenantUid, saved, linkedPurchase).then(() => undefined),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? saved.method === "Cheque" && !shouldCreditPurchase
            ? `Cheque diferido para ${saved.supplierName} registrado (vence ${saved.checkDueDate}).`
            : `Pago a ${saved.supplierName} registrado.`
          : `Pago a ${saved.supplierName} guardado en la PC (pendiente de Firebase).`
      );
      return saved;
    },
    [tenantUid]
  );

  const handleUpdateSupplierPaymentCheck = useCallback(
    async (
      payment: SupplierPayment,
      nextStatus: CheckStatus,
      linkedPurchase?: PurchaseRecord | null,
      rejectionReason = ""
    ) => {
      if (!tenantUid) throw new Error("Iniciá sesión para actualizar cheques.");
      const prevEffective = getEffectiveCheckStatus({
        method: payment.method,
        checkDueDate: payment.checkDueDate,
        checkStatus: payment.checkStatus,
      });
      const nowIso = new Date().toISOString();
      const updatedPayment: SupplierPayment = {
        ...payment,
        checkStatus: nextStatus,
        checkStatusUpdatedAt: nowIso,
        checkRejectionReason:
          nextStatus === "rejected" ? rejectionReason.trim() : "",
        updatedAt: nowIso,
      };
      const nextPayments = supplierPaymentsRef.current.map((p) =>
        p.id === payment.id ? updatedPayment : p
      );
      supplierPaymentsRef.current = nextPayments;
      setSupplierPayments(nextPayments);
      await saveLocalErpSnapshot(tenantUid, "supplierPayments", nextPayments);

      let purchaseDelta = 0;
      if (prevEffective !== "cleared" && nextStatus === "cleared") {
        purchaseDelta = payment.amount;
      } else if (prevEffective === "cleared" && nextStatus === "rejected") {
        purchaseDelta = -payment.amount;
      }
      const targetPurchase =
        linkedPurchase ??
        (payment.purchaseId
          ? purchasesRef.current.find((p) => p.id === payment.purchaseId) ?? null
          : null);
      if (targetPurchase?.id && purchaseDelta !== 0) {
        const nextPurchases = purchasesRef.current.map((p) =>
          p.id === targetPurchase.id
            ? applySupplierPaymentDeltaToPurchase(p, purchaseDelta)
            : p
        );
        purchasesRef.current = nextPurchases;
        setPurchases(nextPurchases);
        await saveLocalErpSnapshot(tenantUid, "purchases", nextPurchases);
      }

      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `supplierPaymentCheck:${payment.id}`,
        entityId: payment.id,
        opType: "update_supplier_payment",
        payload: {
          payment: updatedPayment,
          nextStatus,
          linkedPurchase: targetPurchase ?? null,
          rejectionReason: rejectionReason.trim(),
        },
        executeRemote: () =>
          updateSupplierPaymentCheckStatusInFirestore(
            payment,
            nextStatus,
            targetPurchase,
            rejectionReason.trim()
          ),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? nextStatus === "cleared"
            ? "Cheque de proveedor acreditado."
            : "Cheque de proveedor rechazado y saldo actualizado."
          : "Estado del cheque guardado en la PC (pendiente de Firebase)."
      );
    },
    [tenantUid]
  );

  const handleDeleteSupplierPayment = useCallback(
    async (payment: SupplierPayment, linkedPurchase?: PurchaseRecord | null) => {
      const nextPayments = supplierPaymentsRef.current.filter((p) => p.id !== payment.id);
      supplierPaymentsRef.current = nextPayments;
      setSupplierPayments(nextPayments);

      if (tenantUid) {
        await saveLocalErpSnapshot(tenantUid, "supplierPayments", nextPayments);
      }

      const wasCredited =
        payment.method !== "Cheque" ||
        payment.checkStatus === "cleared" ||
        payment.checkStatus === undefined;

      if (linkedPurchase?.id && wasCredited) {
        const nextPurchases = purchasesRef.current.map((p) =>
          p.id === linkedPurchase.id
            ? applySupplierPaymentDeltaToPurchase(p, -payment.amount)
            : p
        );
        purchasesRef.current = nextPurchases;
        setPurchases(nextPurchases);
        if (tenantUid) {
          await saveLocalErpSnapshot(tenantUid, "purchases", nextPurchases);
        }
      }

      if (!tenantUid) return;
      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `supplierPayment:${payment.id}`,
        entityId: payment.id,
        opType: "delete_supplier_payment",
        payload: { payment, linkedPurchase: linkedPurchase ?? null },
        executeRemote: () => deleteSupplierPaymentInFirestore(payment, linkedPurchase),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Pago eliminado."
          : "Pago eliminado en la PC (pendiente de sincronizar con Firebase)."
      );
    },
    [tenantUid]
  );

  const handleSaveCustomer = useCallback(
    async (
      customer: Omit<Customer, "createdAt" | "updatedAt"> & {
        createdAt?: string;
        updatedAt?: string;
      }
    ) => {
      if (!tenantUid) throw new Error("Iniciá sesión para guardar clientes.");
      const saved = buildNormalizedCustomerRecord(customer);
      const isNew = !customersRef.current.some((c) => c.id === saved.id);
      const nextCustomers = [
        saved,
        ...customersRef.current.filter((c) => c.id !== saved.id),
      ].sort((a, b) => a.name.localeCompare(b.name, "es"));

      customersRef.current = nextCustomers;
      setCustomers(nextCustomers);
      await saveLocalErpSnapshot(tenantUid, "customers", nextCustomers);

      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `customer:${saved.id}`,
        entityId: saved.id,
        opType: "save_customer",
        createdLocallyOnly: isNew,
        payload: { customer: saved },
        executeRemote: () => saveCustomerInFirestore(tenantUid, saved).then(() => undefined),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? `Cliente "${saved.name}" guardado.`
          : `Cliente "${saved.name}" guardado en la PC (pendiente de Firebase).`
      );
      return saved;
    },
    [tenantUid]
  );

  const handleDeleteCustomer = useCallback(
    async (customerId: string) => {
      const nextCustomers = customersRef.current.filter((c) => c.id !== customerId);
      customersRef.current = nextCustomers;
      setCustomers(nextCustomers);
      if (!tenantUid) return;

      await saveLocalErpSnapshot(tenantUid, "customers", nextCustomers);
      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `customer:${customerId}`,
        entityId: customerId,
        opType: "delete_customer",
        payload: { customerId },
        executeRemote: () => deleteCustomerInFirestore(customerId),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Cliente eliminado."
          : "Cliente eliminado en la PC (pendiente de Firebase)."
      );
    },
    [tenantUid]
  );

  const handleCreateCustomerDebtMovement = useCallback(
    async (movement: Omit<CustomerDebtMovement, "createdAt" | "updatedAt">) => {
      if (!tenantUid) throw new Error("Iniciá sesión para registrar movimientos.");
      const saved = buildNormalizedCustomerDebtMovementRecord(movement);
      const nextMovements = [
        saved,
        ...customerDebtMovementsRef.current.filter((m) => m.id !== saved.id),
      ].sort((a, b) => {
        const cmp = b.movementDate.localeCompare(a.movementDate);
        return cmp !== 0
          ? cmp
          : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });

      customerDebtMovementsRef.current = nextMovements;
      setCustomerDebtMovements(nextMovements);
      await saveLocalErpSnapshot(tenantUid, "customerDebtMovements", nextMovements);

      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `customerDebt:${saved.id}`,
        entityId: saved.id,
        opType: "create_customer_debt",
        createdLocallyOnly: true,
        payload: { movement: saved },
        executeRemote: () =>
          createCustomerDebtMovementInFirestore(tenantUid, saved).then(() => undefined),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Movimiento de cuenta corriente guardado."
          : "Movimiento guardado en la PC (pendiente de Firebase)."
      );
      return saved;
    },
    [tenantUid]
  );

  const handleUpdateCustomerDebtCheck = useCallback(
    async (
      movement: CustomerDebtMovement,
      nextStatus: CheckStatus,
      rejectionReason = ""
    ) => {
      if (!tenantUid) throw new Error("Iniciá sesión para actualizar cheques.");
      const nowIso = new Date().toISOString();
      const updatedMovement: CustomerDebtMovement = {
        ...movement,
        checkStatus: nextStatus,
        checkStatusUpdatedAt: nowIso,
        checkRejectionReason:
          nextStatus === "rejected" ? rejectionReason.trim() : "",
        updatedAt: nowIso,
      };
      const nextMovements = customerDebtMovementsRef.current.map((m) =>
        m.id === movement.id ? updatedMovement : m
      );
      customerDebtMovementsRef.current = nextMovements;
      setCustomerDebtMovements(nextMovements);
      await saveLocalErpSnapshot(tenantUid, "customerDebtMovements", nextMovements);

      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `customerDebtCheck:${movement.id}`,
        entityId: movement.id,
        opType: "update_customer_debt",
        payload: {
          movementId: movement.id,
          movement: updatedMovement,
          nextStatus,
          rejectionReason: rejectionReason.trim(),
        },
        executeRemote: () =>
          updateCustomerDebtCheckStatusInFirestore(
            movement.id,
            nextStatus,
            rejectionReason.trim()
          ),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? nextStatus === "cleared"
            ? "Cheque de cliente acreditado."
            : "Cheque de cliente rechazado y deuda reactivada."
          : "Estado del cheque guardado en la PC (pendiente de Firebase)."
      );
    },
    [tenantUid]
  );

  // Automatic deferred-check settlement when checkDueDate <= today
  const autoSettledCheckIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!authReady || !tenantUid || isEmployee) return;
    const today = getTodayIsoDate();

    for (const pay of supplierPayments) {
      if (
        pay.method === "Cheque" &&
        pay.checkStatus === "pending" &&
        pay.checkDueDate &&
        pay.checkDueDate <= today &&
        !autoSettledCheckIdsRef.current.has(`sp:${pay.id}`)
      ) {
        autoSettledCheckIdsRef.current.add(`sp:${pay.id}`);
        const linked = pay.purchaseId
          ? purchasesRef.current.find((p) => p.id === pay.purchaseId) ?? null
          : null;
        void handleUpdateSupplierPaymentCheck(pay, "cleared", linked);
      }
    }

    for (const mov of customerDebtMovements) {
      if (
        mov.kind === "payment" &&
        mov.paymentMethod === "Cheque" &&
        mov.checkStatus === "pending" &&
        mov.checkDueDate &&
        mov.checkDueDate <= today &&
        !autoSettledCheckIdsRef.current.has(`cd:${mov.id}`)
      ) {
        autoSettledCheckIdsRef.current.add(`cd:${mov.id}`);
        void handleUpdateCustomerDebtCheck(mov, "cleared");
      }
    }
  }, [
    authReady,
    customerDebtMovements,
    handleUpdateCustomerDebtCheck,
    handleUpdateSupplierPaymentCheck,
    isEmployee,
    supplierPayments,
    tenantUid,
  ]);

  const handleCreateCreditNote = useCallback(
    async (input: {
      sale: PosSale;
      items: CreditNoteItem[];
      creditToAccount: boolean;
      notes: string;
      movementDate: string;
    }): Promise<CreditNote> => {
      if (!tenantUid) throw new Error("Iniciá sesión para emitir Notas de Crédito.");
      const nowIso = new Date().toISOString();
      const noteNumber =
        Math.max(0, ...creditNotesRef.current.map((c) => c.noteNumber || 0)) + 1;
      const subtotal =
        Math.round(
          input.items.reduce((acc, it) => acc + it.lineTotal, 0) * 100
        ) / 100;
      const safeId = sanitizeFirestoreId(
        `cn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        "cn"
      );
      const note: CreditNote = {
        id: safeId,
        noteNumber,
        customerId: input.sale.customerId || "",
        customerName: input.sale.customerName || "Consumidor Final",
        saleId: input.sale.id,
        saleTicketNumber: input.sale.ticketNumber,
        movementDate: input.movementDate || getTodayIsoDate(),
        items: input.items,
        subtotal,
        total: subtotal,
        creditToAccount: Boolean(input.creditToAccount && input.sale.customerId),
        notes: input.notes.trim(),
        status: "emitted",
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const stockRestorations = computeCreditNoteStockRestorations(
        note.items,
        winesRef.current
      );
      if (stockRestorations.length > 0) {
        const restoreMap = new Map(stockRestorations.map((s) => [s.wineId, s]));
        const nextWines = winesRef.current.map((w) => {
          const st = restoreMap.get(w.id);
          if (!st) return w;
          const updated: WineItem = {
            ...w,
            cantidad: st.nextCantidad,
            outOfStock: st.nextOutOfStock,
            updatedAt: nowIso,
          };
          pendingWinesRef.current.set(w.id, updated);
          pendingOpsCountRef.current.set(
            w.id,
            (pendingOpsCountRef.current.get(w.id) ?? 0) + 1
          );
          return updated;
        });
        winesRef.current = nextWines;
        setWines(nextWines);
        void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);
      }

      const nextNotes = [note, ...creditNotesRef.current];
      creditNotesRef.current = nextNotes;
      setCreditNotes(nextNotes);
      await saveLocalErpSnapshot(tenantUid, "creditNotes", nextNotes);

      if (note.creditToAccount && note.customerId && note.total > 0) {
        const ncLabel = `NC #${String(note.noteNumber).padStart(5, "0")}`;
        const ticketLabel = `Ticket #${String(note.saleTicketNumber).padStart(5, "0")}`;
        const creditMov = buildNormalizedCustomerDebtMovementRecord({
          id: `cdm_${safeId}`,
          customerId: note.customerId,
          customerName: note.customerName,
          kind: "payment",
          saleId: note.saleId,
          ticketLabel: `${ncLabel} (${ticketLabel})`,
          movementDate: note.movementDate,
          dueDate: "",
          amount: note.total,
          paymentMethod: "Nota de Credito",
          reference: ncLabel,
          notes:
            note.notes || `Nota de Crédito ${ncLabel} sobre ${ticketLabel}`,
          createdAt: nowIso,
        });
        const nextDebts = [
          creditMov,
          ...customerDebtMovementsRef.current.filter((m) => m.id !== creditMov.id),
        ].sort((a, b) => {
          const cmp = b.movementDate.localeCompare(a.movementDate);
          return cmp !== 0
            ? cmp
            : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        });
        customerDebtMovementsRef.current = nextDebts;
        setCustomerDebtMovements(nextDebts);
        await saveLocalErpSnapshot(tenantUid, "customerDebtMovements", nextDebts);
      }

      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `creditNote:${note.id}`,
        entityId: note.id,
        opType: "create_credit_note",
        createdLocallyOnly: true,
        payload: { creditNote: note, stockRestorations },
        executeRemote: () =>
          createCreditNoteWithStockReturnInFirestore(
            tenantUid,
            note,
            stockRestorations
          ),
      });
      for (const st of stockRestorations) {
        const left = (pendingOpsCountRef.current.get(st.wineId) ?? 1) - 1;
        if (left <= 0) pendingOpsCountRef.current.delete(st.wineId);
        else pendingOpsCountRef.current.set(st.wineId, left);
      }
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? `Nota de Crédito #${String(note.noteNumber).padStart(5, "0")} emitida.`
          : `Nota de Crédito #${String(note.noteNumber).padStart(5, "0")} guardada en la PC (pendiente de Firebase).`
      );
      return note;
    },
    [tenantUid]
  );

  const handleDeleteCustomerDebtMovement = useCallback(
    async (movementId: string) => {
      const nextMovements = customerDebtMovementsRef.current.filter((m) => m.id !== movementId);
      customerDebtMovementsRef.current = nextMovements;
      setCustomerDebtMovements(nextMovements);
      if (!tenantUid) return;

      await saveLocalErpSnapshot(tenantUid, "customerDebtMovements", nextMovements);
      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `customerDebt:${movementId}`,
        entityId: movementId,
        opType: "delete_customer_debt",
        payload: { movementId },
        executeRemote: () => deleteCustomerDebtMovementInFirestore(movementId),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Movimiento eliminado."
          : "Movimiento eliminado en la PC (pendiente de Firebase)."
      );
    },
    [tenantUid]
  );

  const handleSavePurchase = useCallback(
    async (
      purchase: Omit<PurchaseRecord, "createdAt" | "updatedAt"> & {
        createdAt?: string;
        updatedAt?: string;
      },
      previousPurchase?: PurchaseRecord | null,
      priceDecisions?: PurchasePriceDecision[]
    ) => {
      if (!tenantUid) throw new Error("Iniciá sesión para guardar compras.");

      // 1. Always save locally on this device FIRST (Purchase + Inventory stock/cost updates)
      const normalized = buildNormalizedPurchaseRecord(purchase);
      const isNewPurchase =
        !previousPurchase && !purchasesRef.current.some((p) => p.id === normalized.id);
      const preMutationWines = winesRef.current;

      const { nextWines, updatedWines } = applyPurchaseChangesToWines(
        preMutationWines,
        normalized,
        previousPurchase,
        priceDecisions
      );

      const nextPurchases = [
        normalized,
        ...purchasesRef.current.filter((p) => p.id !== normalized.id),
      ].sort((a, b) => {
        const cmp = b.purchaseDate.localeCompare(a.purchaseDate);
        return cmp !== 0
          ? cmp
          : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });

      purchasesRef.current = nextPurchases;
      setPurchases(nextPurchases);
      await saveLocalErpSnapshot(tenantUid, "purchases", nextPurchases);

      if (updatedWines.length > 0) {
        for (const uw of updatedWines) {
          pendingWinesRef.current.set(uw.id, uw);
          pendingOpsCountRef.current.set(
            uw.id,
            (pendingOpsCountRef.current.get(uw.id) ?? 0) + 1
          );
        }
        winesRef.current = nextWines;
        setWines(nextWines);
        void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);
      }

      // Compact wine snapshot for persistent queue (preserving data needed to reconstruct stock/cost on retry)
      const touchedIds = new Set<string>();
      for (const it of normalized.items) {
        if (it.wineId) touchedIds.add(it.wineId);
      }
      if (previousPurchase) {
        for (const it of previousPurchase.items) {
          if (it.wineId) touchedIds.add(it.wineId);
        }
      }
      if (priceDecisions) {
        for (const d of priceDecisions) {
          if (d.wineId) touchedIds.add(d.wineId);
        }
      }
      const compactTouchedWines: WineItem[] = preMutationWines
        .filter((w) => touchedIds.has(w.id))
        .map((w) => ({
          ...w,
          scannedImageDataUrl:
            w.scannedImageDataUrl && w.scannedImageDataUrl.length > 10_000
              ? ""
              : w.scannedImageDataUrl,
          storeImageDataUrl:
            w.storeImageDataUrl && w.storeImageDataUrl.length > 10_000
              ? ""
              : w.storeImageDataUrl,
        }));

      // 2. Attempt remote Firebase write and persist in retry queue if offline/quota/transient error
      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `purchase:${normalized.id}`,
        entityId: normalized.id,
        opType: "save_purchase",
        createdLocallyOnly: isNewPurchase,
        payload: {
          purchase: normalized,
          previousPurchase: previousPurchase ?? null,
          touchedWines: compactTouchedWines,
          ...(priceDecisions ? { priceDecisions } : {}),
        },
        executeRemote: () =>
          savePurchaseWithStockInFirestore(
            tenantUid,
            normalized,
            preMutationWines,
            previousPurchase,
            priceDecisions
          ).then(() => undefined),
      });

      for (const uw of updatedWines) {
        const left = (pendingOpsCountRef.current.get(uw.id) ?? 1) - 1;
        if (left <= 0) pendingOpsCountRef.current.delete(uw.id);
        else pendingOpsCountRef.current.set(uw.id, left);
      }

      if (res.synced) {
        setSyncStatus("saved");
        setSyncQuotaExceeded(false);
        setSyncMessage(`Compra de ${normalized.supplierName} guardada y sincronizada.`);
      } else {
        setSyncStatus("saved");
        if (res.errorKind === "quota") {
          setSyncQuotaExceeded(true);
        }
        setSyncMessage(
          res.errorMessage ||
            `Compra de ${normalized.supplierName} guardada en esta PC. Se subirá a Firebase automáticamente.`
        );
      }
      return normalized;
    },
    [tenantUid]
  );

  const handleDeletePurchase = useCallback(
    async (purchase: PurchaseRecord, revertStock: boolean) => {
      const preMutationWines = winesRef.current;
      const nextPurchases = purchasesRef.current.filter((p) => p.id !== purchase.id);
      purchasesRef.current = nextPurchases;
      if (tenantUid) {
        await saveLocalErpSnapshot(tenantUid, "purchases", nextPurchases);
      }
      setPurchases(nextPurchases);

      const revertedWineIds: string[] = [];
      if (revertStock && purchase.stockApplied) {
        const decByWine = new Map<string, number>();
        for (const it of purchase.items) {
          if (!it.wineId) continue;
          decByWine.set(it.wineId, (decByWine.get(it.wineId) ?? 0) + it.totalUnits);
        }
        const nowIso = new Date().toISOString();
        const nextWines = preMutationWines.map((w) => {
          const dec = decByWine.get(w.id);
          if (!dec || dec <= 0) return w;
          const nextCantidad = Math.max(0, Math.round(w.cantidad - dec));
          const updated: WineItem = {
            ...w,
            cantidad: nextCantidad,
            outOfStock: nextCantidad === 0,
            updatedAt: nowIso,
          };
          pendingWinesRef.current.set(w.id, updated);
          pendingOpsCountRef.current.set(
            w.id,
            (pendingOpsCountRef.current.get(w.id) ?? 0) + 1
          );
          revertedWineIds.push(w.id);
          return updated;
        });
        winesRef.current = nextWines;
        setWines(nextWines);
        void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);
      }

      if (!tenantUid) return;
      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `purchase:${purchase.id}`,
        entityId: purchase.id,
        opType: "delete_purchase",
        payload: { purchase, revertStock },
        executeRemote: () =>
          deletePurchaseWithStockInFirestore(
            purchase,
            preMutationWines,
            revertStock,
            tenantUid
          ),
      });

      for (const wId of revertedWineIds) {
        const left = (pendingOpsCountRef.current.get(wId) ?? 1) - 1;
        if (left <= 0) pendingOpsCountRef.current.delete(wId);
        else pendingOpsCountRef.current.set(wId, left);
      }

      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Compra eliminada."
          : "Compra eliminada en la PC (pendiente de sincronizar con Firebase)."
      );
    },
    [tenantUid]
  );

  const openExportModal = useCallback((initialListId: string | null = null) => {
    setExportInitialListId(initialListId);
    setActiveTab("export");
    setShowMobileModulesDrawer(false);
  }, []);

  const upsertCatalogInState = useCallback((summary: PublicCatalogSummary) => {
    setPublishedCatalogs((prev) => {
      const idx = prev.findIndex((c) => c.catalogId === summary.catalogId);
      if (idx === -1) return [...prev, summary];
      const next = [...prev];
      next[idx] = summary;
      return next;
    });
  }, []);

  const handlePublishPublicCatalog = useCallback(
    async (input: {
      catalogId?: string;
      catalogLabel?: string;
      priceTier?: PublicCatalogPriceTier;
      fallbackToRetail?: boolean;
      listId: string;
      listName: string;
      wines: WineItem[];
    }) => {
      if (!tenantUid) throw new Error("Iniciá sesión para publicar el catálogo.");
      setSyncStatus("saving");
      try {
        const summary = await publishListToPublicCatalog(tenantUid, input);
        await publishPromotionsToPublicCatalog(
          tenantUid,
          promotionsRef.current,
          summary.catalogId
        ).catch(() => undefined);
        upsertCatalogInState(summary);
        setSyncStatus("saved");
        setSyncMessage(
          `Catálogo «${summary.catalogLabel || summary.storeName}» actualizado (${summary.itemCount} productos).`
        );
        return summary;
      } catch (err) {
        setSyncStatus("error");
        setSyncMessage(
          formatFirestoreUserError(err, "No se pudo publicar el catálogo en la nube.")
        );
        throw err;
      }
    },
    [tenantUid, upsertCatalogInState]
  );

  const handleSavePromotion = useCallback(
    async (
      promo: Omit<
        PromotionRule,
        "id" | "ownerId" | "createdAt" | "updatedAt"
      > & {
        id?: string;
        ownerId?: string;
        createdAt?: string;
        updatedAt?: string;
      }
    ) => {
      if (!tenantUid) throw new Error("Iniciá sesión para guardar promociones.");
      const nowIso = new Date().toISOString();
      const promoId =
        promo.id?.trim() ||
        `prm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const saved: PromotionRule = {
        ...promo,
        id: promoId,
        ownerId: tenantUid,
        createdAt: promo.createdAt || nowIso,
        updatedAt: nowIso,
      };
      const isNew = !promotionsRef.current.some((p) => p.id === saved.id);
      const nextPromos = [
        saved,
        ...promotionsRef.current.filter((p) => p.id !== saved.id),
      ];
      promotionsRef.current = nextPromos;
      setPromotions(nextPromos);
      await saveLocalErpSnapshot(tenantUid, "promotions", nextPromos);

      setSyncStatus("saving");
      setSyncMessage(null);
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `promo:${saved.id}`,
        entityId: saved.id,
        opType: "save_promotion",
        createdLocallyOnly: isNew,
        payload: { promotion: saved },
        executeRemote: async () => {
          await savePromotionInFirestore(tenantUid, saved);
        },
      });

      if (hasAnyPublishedCatalog) {
        void publishPromotionsToPublicCatalog(tenantUid, nextPromos).catch(
          () => undefined
        );
      }

      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? `Promoción «${saved.name}» guardada.`
          : `Promoción «${saved.name}» guardada en la PC (pendiente de Firebase).`
      );
    },
    [hasAnyPublishedCatalog, tenantUid]
  );

  const handleDeletePromotion = useCallback(
    async (promoId: string) => {
      if (!tenantUid) throw new Error("Iniciá sesión para eliminar promociones.");
      const nextPromos = promotionsRef.current.filter((p) => p.id !== promoId);
      promotionsRef.current = nextPromos;
      setPromotions(nextPromos);
      await saveLocalErpSnapshot(tenantUid, "promotions", nextPromos);

      setSyncStatus("saving");
      setSyncMessage(null);
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `promo:${promoId}`,
        entityId: promoId,
        opType: "delete_promotion",
        payload: { promoId },
        executeRemote: () => deletePromotionInFirestore(promoId),
      });

      if (hasAnyPublishedCatalog) {
        void publishPromotionsToPublicCatalog(tenantUid, nextPromos).catch(
          () => undefined
        );
      }

      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Promoción eliminada."
          : "Promoción eliminada en la PC (pendiente de Firebase)."
      );
    },
    [hasAnyPublishedCatalog, tenantUid]
  );

  const handleSyncPromotionsToCatalog = useCallback(async () => {
    if (!tenantUid) return { synced: 0 };
    setSyncStatus("saving");
    try {
      const result = await publishPromotionsToPublicCatalog(
        tenantUid,
        promotionsRef.current
      );
      setSyncStatus("saved");
      setSyncMessage(
        `Promociones publicadas en el catálogo web (${result.synced} activas).`
      );
      return result;
    } catch (err) {
      setSyncStatus("error");
      setSyncMessage(
        formatFirestoreUserError(
          err,
          "No se pudieron publicar las promociones en el catálogo."
        )
      );
      throw err;
    }
  }, [tenantUid]);

  const handleOpenPromoBuilderFromWine = useCallback(
    (wine: WineItem, type: PromotionType) => {
      setPromoDraftIntent({ nonce: Date.now(), type, wine });
      setSelectedWineState(null);
      setActiveTab("promotions");
    },
    []
  );

  const handleSaveAdminSettings = useCallback(
    async (
      input: SaveCatalogSettingsInput & {
        globalCatalogEnabled?: boolean;
        compartirEnGlobal?: boolean;
      }
    ) => {
      if (!tenantUid) throw new Error("Iniciá sesión para guardar la configuración.");
      setSyncStatus("saving");
      try {
        const { globalCatalogEnabled, compartirEnGlobal, ...storefrontInput } = input;
        const summary = await savePublicStorefrontSettings(tenantUid, storefrontInput);
        upsertCatalogInState(summary);
        if (summary.published) {
          void publishPromotionsToPublicCatalog(
            tenantUid,
            promotionsRef.current,
            summary.catalogId
          ).catch(() => undefined);
        }
        if (
          typeof globalCatalogEnabled === "boolean" &&
          !globalConfig.disableGlobalCatalogGlobal
        ) {
          const nextDisabled = !globalCatalogEnabled;
          if (Boolean(tenantEntitlement?.disableGlobalCatalog) !== nextDisabled) {
            await updateTenantGlobalCatalogSetting(tenantUid, nextDisabled);
            setTenantEntitlement((prev) =>
              prev ? { ...prev, disableGlobalCatalog: nextDisabled } : prev
            );
          }
        }
        if (
          typeof compartirEnGlobal === "boolean" &&
          (tenantEntitlement?.compartirEnGlobal !== false) !== compartirEnGlobal
        ) {
          await updateComercioCompartirGlobal(tenantUid, compartirEnGlobal);
          setTenantEntitlement((prev) =>
            prev ? { ...prev, compartirEnGlobal } : prev
          );
        }
        setSyncStatus("saved");
        setSyncMessage("Configuración del catálogo guardada en la nube.");
        return summary;
      } catch (err) {
        setSyncStatus("error");
        setSyncMessage(
          formatFirestoreUserError(
            err,
            "No se pudo guardar la configuración del catálogo."
          )
        );
        throw err;
      }
    },
    [
      globalConfig.disableGlobalCatalogGlobal,
      tenantEntitlement?.compartirEnGlobal,
      tenantEntitlement?.disableGlobalCatalog,
      tenantUid,
      upsertCatalogInState,
    ]
  );

  useEffect(() => {
    if (!newOrderToast) return;
    const timer = window.setTimeout(() => setNewOrderToast(null), 9000);
    return () => window.clearTimeout(timer);
  }, [newOrderToast]);

  const handleToggleSoundMuted = useCallback(() => {
    setSoundMuted((prev) => {
      const next = !prev;
      saveWebOrdersSoundMuted(next);
      return next;
    });
  }, []);

  const handleSaveShippingZones = useCallback(
    async (zones: ShippingZone[], catalogId?: string) => {
      if (!tenantUid) throw new Error("Iniciá sesión para guardar zonas de envío.");
      setSyncStatus("saving");
      try {
        const updated = await savePublicCatalogShippingZones(tenantUid, zones, catalogId);
        upsertCatalogInState(updated);
        setSyncStatus("saved");
        setSyncMessage(`Zonas de envío actualizadas (${updated.shippingZones?.length ?? 0}).`);
      } catch (err) {
        setSyncStatus("error");
        const msg = formatFirestoreUserError(
          err,
          "No se pudieron guardar las zonas de envío."
        );
        setSyncMessage(msg);
        throw new Error(msg);
      }
    },
    [tenantUid, upsertCatalogInState]
  );

  const handleToggleCatalogPublished = useCallback(
    async (catalogId: string, published: boolean) => {
      if (!tenantUid) throw new Error("Iniciá sesión para actualizar el catálogo.");
      setSyncStatus("saving");
      try {
        const updated = await setPublicCatalogPublishedState(tenantUid, catalogId, published);
        upsertCatalogInState(updated);
        setSyncStatus("saved");
        setSyncMessage(
          published
            ? `Catálogo «${updated.catalogLabel || updated.storeName}» puesto en línea.`
            : `Catálogo «${updated.catalogLabel || updated.storeName}» pausado.`
        );
      } catch (err) {
        setSyncStatus("error");
        const msg = formatFirestoreUserError(
          err,
          "No se pudo cambiar el estado de publicación del catálogo."
        );
        setSyncMessage(msg);
        throw err instanceof Error ? err : new Error(msg);
      }
    },
    [tenantUid, upsertCatalogInState]
  );

  const handleCreateSecondaryCatalog = useCallback(async () => {
    if (!tenantUid) throw new Error("Iniciá sesión para crear un segundo catálogo.");
    setSyncStatus("saving");
    try {
      const created = await createSecondaryPublicCatalog(tenantUid);
      upsertCatalogInState(created);
      setSyncStatus("saved");
      setSyncMessage("Segundo catálogo creado. Elegí su listado y publicalo.");
      return created;
    } catch (err) {
      setSyncStatus("error");
      const msg = formatFirestoreUserError(err, "No se pudo crear el segundo catálogo.");
      setSyncMessage(msg);
      throw err instanceof Error ? err : new Error(msg);
    }
  }, [tenantUid, upsertCatalogInState]);

  const handleDeleteSecondaryCatalog = useCallback(
    async (catalogId: string) => {
      if (!tenantUid) throw new Error("Iniciá sesión para eliminar el catálogo.");
      setSyncStatus("saving");
      try {
        await deleteSecondaryPublicCatalog(tenantUid, catalogId);
        setPublishedCatalogs((prev) => prev.filter((c) => c.catalogId !== catalogId));
        setSyncStatus("saved");
        setSyncMessage("Segundo catálogo eliminado.");
      } catch (err) {
        setSyncStatus("error");
        const msg = formatFirestoreUserError(err, "No se pudo eliminar el segundo catálogo.");
        setSyncMessage(msg);
        throw err instanceof Error ? err : new Error(msg);
      }
    },
    [tenantUid]
  );

  const getCurrentOrderActor = useCallback(
    (note?: string): WebOrderHistoryActor => {
      const actorName =
        tenantSession?.employeeRecord?.displayName ||
        userRef.current?.displayName ||
        userRef.current?.email ||
        (isEmployee ? "Empleado" : "Propietario");
      const trimmedNote = note?.trim();
      return {
        ...(userUid ? { actorUid: userUid } : {}),
        actorName,
        actorRole: isSuperAdmin ? "superadmin" : isEmployee ? "employee" : "owner",
        ...(trimmedNote ? { note: trimmedNote } : {}),
      };
    },
    [isEmployee, isSuperAdmin, tenantSession?.employeeRecord?.displayName, userUid]
  );

  const handleConfirmWebOrder = useCallback(async (order: WebOrder) => {
    setSyncStatus("saving");
    setSyncMessage(null);
    try {
      const stockUpdates = await confirmWebOrderWithStockInFirestore(
        order,
        winesRef.current,
        getCurrentOrderActor()
      );
      if (stockUpdates.length > 0) {
        const nowIso = new Date().toISOString();
        const stockMap = new Map(stockUpdates.map((s) => [s.wineId, s]));
        const nextWines = winesRef.current.map((w) => {
          const st = stockMap.get(w.id);
          if (!st) return w;
          const updated: WineItem = {
            ...w,
            cantidad: st.nextCantidad,
            outOfStock: st.nextOutOfStock,
            updatedAt: nowIso,
          };
          pendingWinesRef.current.set(w.id, updated);
          return updated;
        });
        winesRef.current = nextWines;
        setWines(nextWines);
      }
      if (tenantUid && userUid) {
        void logTenantAuditEvent({
          ownerId: tenantUid,
          actorUid: userUid,
          actorEmail: userRef.current?.email || "",
          actorRole: isSuperAdmin ? "superadmin" : isEmployee ? "employee" : "owner",
          action: "web_order_confirm",
          targetType: "web_order",
          targetId: order.id,
          summary: `Confirmó pedido web de "${order.customerName}" por ${formatARS(order.total)}`,
        });
      }
      setSyncStatus("saved");
      setSyncMessage(`Pedido web de ${order.customerName} confirmado y stock descontado.`);
    } catch (err) {
      setSyncStatus("error");
      const msg = formatFirestoreUserError(err, "No se pudo confirmar el pedido web.");
      setSyncMessage(msg);
      throw new Error(msg);
    }
  }, [getCurrentOrderActor, isEmployee, isSuperAdmin, tenantUid, userUid]);

  const handleCancelWebOrder = useCallback(async (order: WebOrder, note?: string) => {
    setSyncStatus("saving");
    setSyncMessage(null);
    try {
      const stockRestorations = await cancelWebOrderWithStockInFirestore(
        order,
        winesRef.current,
        getCurrentOrderActor(note)
      );
      if (stockRestorations.length > 0) {
        const nowIso = new Date().toISOString();
        const restoreMap = new Map(stockRestorations.map((s) => [s.wineId, s]));
        const nextWines = winesRef.current.map((w) => {
          const st = restoreMap.get(w.id);
          if (!st) return w;
          const updated: WineItem = {
            ...w,
            cantidad: st.nextCantidad,
            outOfStock: st.nextOutOfStock,
            updatedAt: nowIso,
          };
          pendingWinesRef.current.set(w.id, updated);
          return updated;
        });
        winesRef.current = nextWines;
        setWines(nextWines);
      }
      if (tenantUid && userUid) {
        const cleanNote = note?.trim();
        void logTenantAuditEvent({
          ownerId: tenantUid,
          actorUid: userUid,
          actorEmail: userRef.current?.email || "",
          actorRole: isSuperAdmin ? "superadmin" : isEmployee ? "employee" : "owner",
          action: "web_order_cancel",
          targetType: "web_order",
          targetId: order.id,
          summary: `Canceló pedido web de "${order.customerName}"${
            stockRestorations.length > 0 ? " (stock restaurado)" : ""
          }${cleanNote ? ` · Motivo: ${cleanNote}` : ""}`,
        });
      }
      setSyncStatus("saved");
      setSyncMessage(
        stockRestorations.length > 0
          ? `Pedido de ${order.customerName} cancelado y stock restaurado.`
          : `Pedido de ${order.customerName} cancelado.`
      );
    } catch (err) {
      setSyncStatus("error");
      const msg = formatFirestoreUserError(err, "No se pudo cancelar el pedido web.");
      setSyncMessage(msg);
      throw new Error(msg);
    }
  }, [getCurrentOrderActor, isEmployee, isSuperAdmin, tenantUid, userUid]);

  const handleSendWebOrderToPos = useCallback((order: WebOrder) => {
    setPendingWebOrderForPos(order);
    setActiveTab("pos");
  }, []);

  const handleUpdateOrderStatus = useCallback(
    async (orderId: string, nextStatus: WebOrderStatus, note?: string) => {
      await persistMutation(
        () => updateWebOrderStatusInFirestore(orderId, nextStatus, getCurrentOrderActor(note)),
        `Estado del pedido actualizado a "${nextStatus}".`
      );
    },
    [getCurrentOrderActor, persistMutation]
  );

  const handleWebOrderBilled = useCallback(
    async (orderId: string, posSaleId: string, stockAlreadyDeducted: boolean) => {
      try {
        await completeWebOrderInFirestore(
          orderId,
          posSaleId,
          stockAlreadyDeducted,
          getCurrentOrderActor()
        );
        setSyncStatus("saved");
        setSyncMessage("Pedido web facturado y marcado como Completado.");
      } catch (err) {
        setSyncStatus("error");
        setSyncMessage(
          formatFirestoreUserError(
            err,
            "Se cobró el ticket, pero no se pudo marcar el pedido web como Completado."
          )
        );
      }
    },
    [getCurrentOrderActor]
  );

  const handleSaveQuote = useCallback(
    async (
      quoteInput: Omit<QuoteRecord, "createdAt" | "updatedAt"> & {
        createdAt?: string;
        updatedAt?: string;
      },
      options?: { isNew?: boolean }
    ): Promise<QuoteRecord> => {
      if (!tenantUid) {
        throw new Error("Iniciá sesión para guardar presupuestos.");
      }
      const saved = buildNormalizedQuoteRecord(tenantUid, quoteInput);
      const isNew = Boolean(
        options?.isNew || !quotesRef.current.some((q) => q.id === saved.id)
      );
      const nextQuotes = [
        saved,
        ...quotesRef.current.filter((q) => q.id !== saved.id),
      ].sort((a, b) => {
        if (b.quoteNumber !== a.quoteNumber) return b.quoteNumber - a.quoteNumber;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });

      quotesRef.current = nextQuotes;
      setQuotes(nextQuotes);
      await saveLocalErpSnapshot(tenantUid, "quotes", nextQuotes);

      if (isNew) {
        const currentTpl = posConfigRef.current;
        const nextNum = Math.max(
          (currentTpl.nextQuoteNumber ?? 1) + 1,
          saved.quoteNumber + 1
        );
        const nextTpl: PosTicketTemplate = {
          ...currentTpl,
          nextQuoteNumber: nextNum,
          updatedAt: new Date().toISOString(),
        };
        posConfigRef.current = nextTpl;
        setPosConfig(nextTpl);
        saveLocalPosTicketTemplate(nextTpl);
        void incrementPosQuoteNumberInFirestore(tenantUid, nextNum).catch(() => undefined);
      }

      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `quote:${saved.id}`,
        entityId: saved.id,
        opType: "save_quote",
        createdLocallyOnly: isNew,
        payload: { quote: saved },
        executeRemote: () => saveQuoteInFirestore(tenantUid, saved).then(() => undefined),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? `Presupuesto ${formatQuoteNumber(saved.quoteNumber)} guardado.`
          : `Presupuesto ${formatQuoteNumber(saved.quoteNumber)} guardado en la PC (pendiente de Firebase).`
      );
      return saved;
    },
    [tenantUid]
  );

  const handleDeleteQuote = useCallback(
    async (quoteId: string) => {
      const nextQuotes = quotesRef.current.filter((q) => q.id !== quoteId);
      quotesRef.current = nextQuotes;
      setQuotes(nextQuotes);
      setPendingQuoteForPos((prev) => (prev?.id === quoteId ? null : prev));
      if (!tenantUid) return;

      await saveLocalErpSnapshot(tenantUid, "quotes", nextQuotes);
      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `quote:${quoteId}`,
        entityId: quoteId,
        opType: "delete_quote",
        payload: { quoteId },
        executeRemote: () => deleteQuoteInFirestore(quoteId),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Presupuesto eliminado."
          : "Presupuesto eliminado en la PC (pendiente de Firebase)."
      );
    },
    [tenantUid]
  );

  const handleSendQuoteToPos = useCallback(
    async (quote: QuoteRecord) => {
      let targetQuote = quote;
      if (quote.status === "draft" || quote.status === "pending") {
        targetQuote = await handleSaveQuote(
          {
            ...quote,
            status: "confirmed",
            confirmedAt: quote.confirmedAt || new Date().toISOString(),
          },
          { isNew: false }
        );
      }
      setPendingQuoteForPos(targetQuote);
      setActiveTab("pos");
    },
    [handleSaveQuote]
  );

  const handleQuoteBilled = useCallback(
    async (quoteId: string, posSaleId: string, posTicketNumber: number) => {
      const nowIso = new Date().toISOString();
      const nextQuotes = quotesRef.current.map((q) =>
        q.id === quoteId
          ? {
              ...q,
              status: "invoiced" as const,
              invoicedAt: nowIso,
              posSaleId,
              posTicketNumber,
              updatedAt: nowIso,
            }
          : q
      );
      quotesRef.current = nextQuotes;
      setQuotes(nextQuotes);
      setPendingQuoteForPos((prev) => (prev?.id === quoteId ? null : prev));

      if (!tenantUid) return;
      await saveLocalErpSnapshot(tenantUid, "quotes", nextQuotes);
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `quoteStatus:${quoteId}`,
        entityId: quoteId,
        opType: "mark_quote_invoiced",
        payload: { quoteId, posSaleId, posTicketNumber },
        executeRemote: () =>
          markQuoteInvoicedInFirestore(quoteId, posSaleId, posTicketNumber),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Presupuesto facturado en Caja POS y stock actualizado."
          : "Presupuesto marcado como facturado en la PC (pendiente de Firebase)."
      );
    },
    [tenantUid]
  );

  const handleTriggerQuoteA4Print = useCallback(
    (quote: QuoteRecord) => {
      setPrintQuoteA4Job({
        quote,
        template: posConfig,
      });
    },
    [posConfig]
  );

  const handlePrintQuoteThermal80mm = useCallback(
    async (quote: QuoteRecord) => {
      const prefs = loadLocalPosPrinterPrefs();
      if (prefs.connectionType === "network" && prefs.networkEndpoint.trim()) {
        try {
          const res = await printQuoteToNetworkEndpoint(
            prefs.networkEndpoint,
            quote,
            posConfig,
            prefs.networkTimeoutMs
          );
          if (res.ok) {
            setSyncStatus("saved");
            setSyncMessage(
              res.message ||
                `Presupuesto ${formatQuoteNumber(quote.quoteNumber)} impreso por red/IP.`
            );
            return;
          }
        } catch {
          // Fall back to system print portal
        }
      } else if (prefs.connectionType === "serial") {
        try {
          const port = await findAndOpenAuthorizedSerialPrinter(
            prefs.baudRate,
            prefs.usbVendorId,
            prefs.usbProductId
          );
          if (port) {
            await printEscPosQuoteToSerial(port, quote, posConfig);
            setSyncStatus("saved");
            setSyncMessage(
              `Presupuesto ${formatQuoteNumber(quote.quoteNumber)} impreso en térmica USB.`
            );
            return;
          }
        } catch {
          // Fall back to system print portal
        }
      }
      setPrintReceiptJob({
        quote,
        template: posConfig,
      });
    },
    [posConfig]
  );

  const handleCompletePosSale = useCallback(
    async (sale: PosSale, stockUpdates: PosStockDecrementUpdate[]) => {
      const uid = tenantUid;
      if (!uid) throw new Error("Iniciá sesión para registrar ventas.");
      const prevSales = posSalesRef.current;
      const saleQuota = validateCanRegisterPosSale(
        tenantEntitlement,
        prevSales,
        isSuperAdmin
      );
      if (!saleQuota.ok) {
        setSyncStatus("error");
        setSyncMessage(saleQuota.message);
        throw new Error(saleQuota.message);
      }
      const prevWines = winesRef.current;
      const nowIso = new Date().toISOString();
      const stockMap = new Map(stockUpdates.map((s) => [s.wineId, s]));

      const optimisticSales = [sale, ...prevSales.filter((s) => s.id !== sale.id)];
      posSalesRef.current = optimisticSales;
      setPosSales(optimisticSales);
      saveLocalPosSalesCache(uid, optimisticSales);

      if (stockUpdates.length > 0) {
        const nextWines = prevWines.map((w) => {
          const st = stockMap.get(w.id);
          if (!st) return w;
          const updated: WineItem = {
            ...w,
            cantidad: st.nextCantidad,
            outOfStock: st.nextOutOfStock,
            updatedAt: nowIso,
          };
          pendingWinesRef.current.set(w.id, updated);
          pendingOpsCountRef.current.set(
            w.id,
            (pendingOpsCountRef.current.get(w.id) ?? 0) + 1
          );
          return updated;
        });
        winesRef.current = nextWines;
        setWines(nextWines);
        void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);
      }

      // Update local customer debt movements immediately if payment includes Cuenta Corriente
      const cuentaCorrienteAmount = sale.payments
        .filter((p) => p.method === "Cuenta Corriente")
        .reduce((acc, p) => acc + (Number(p.amount) || 0), 0);
      if (sale.customerId && cuentaCorrienteAmount > 0) {
        const ticketLabel = `#${String(sale.ticketNumber || 1).padStart(5, "0")}`;
        const localDebtMov = buildNormalizedCustomerDebtMovementRecord({
          id: `cdm_${sanitizeFirestoreId(sale.id, "pos")}`,
          customerId: sale.customerId,
          customerName: sale.customerName || "Cliente",
          kind: "debt",
          saleId: sale.id,
          ticketLabel: `Ticket ${ticketLabel}`,
          movementDate: nowIso.slice(0, 10),
          dueDate: nowIso.slice(0, 10),
          amount: Math.round(cuentaCorrienteAmount * 100) / 100,
          paymentMethod: "Cuenta Corriente",
          reference: ticketLabel,
          notes: sale.notes || `Venta en Cuenta Corriente (${ticketLabel})`,
        });
        const nextDebts = [
          localDebtMov,
          ...customerDebtMovementsRef.current.filter((m) => m.id !== localDebtMov.id),
        ];
        customerDebtMovementsRef.current = nextDebts;
        setCustomerDebtMovements(nextDebts);
        await saveLocalErpSnapshot(uid, "customerDebtMovements", nextDebts);
      }

      setSyncStatus("saving");
      setSyncMessage(null);
      const res = await enqueueAndExecuteSyncOp({
        tenantUid: uid,
        entityKey: `posSale:${sale.id}`,
        entityId: sale.id,
        opType: "commit_pos_sale",
        createdLocallyOnly: true,
        payload: { sale, stockUpdates },
        executeRemote: () => commitPosSaleWithStockUpdate(uid, sale, stockUpdates),
      });

      for (const st of stockUpdates) {
        const left = (pendingOpsCountRef.current.get(st.wineId) ?? 1) - 1;
        if (left <= 0) pendingOpsCountRef.current.delete(st.wineId);
        else pendingOpsCountRef.current.set(st.wineId, left);
      }

      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? `Venta #${String(sale.ticketNumber).padStart(5, "0")} registrada.`
          : `Venta #${String(sale.ticketNumber).padStart(5, "0")} guardada en la PC (pendiente de Firebase).`
      );
    },
    [isSuperAdmin, tenantEntitlement, tenantUid]
  );

  const handleVoidPosSale = useCallback(
    async (saleId: string) => {
      if (!tenantUid) throw new Error("Iniciá sesión para anular tickets.");
      const targetSale = posSalesRef.current.find((s) => s.id === saleId);
      const nextSales = posSalesRef.current.map((s) =>
        s.id === saleId
          ? { ...s, status: "voided" as const, updatedAt: new Date().toISOString() }
          : s
      );
      posSalesRef.current = nextSales;
      setPosSales(nextSales);
      saveLocalPosSalesCache(tenantUid, nextSales);

      if (userUid) {
        void logTenantAuditEvent({
          ownerId: tenantUid,
          actorUid: userUid,
          actorEmail: userRef.current?.email || "",
          actorRole: isSuperAdmin ? "superadmin" : "owner",
          action: "pos_sale_void",
          targetType: "pos_sale",
          targetId: saleId,
          summary: `Anuló ticket POS #${String(targetSale?.ticketNumber || 0).padStart(5, "0")}`,
        });
      }

      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `posSaleVoid:${saleId}`,
        entityId: saleId,
        opType: "void_pos_sale",
        payload: { saleId },
        executeRemote: () => voidPosSaleInFirestore(saleId),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Ticket anulado."
          : "Ticket anulado en la PC (pendiente de Firebase)."
      );
    },
    [isSuperAdmin, tenantUid, userUid]
  );

  const handleUpdatePosSale = useCallback(
    async (updatedSale: PosSale) => {
      if (!tenantUid) throw new Error("Iniciá sesión para editar cobros.");
      const nowIso = new Date().toISOString();
      const nextSale: PosSale = { ...updatedSale, updatedAt: nowIso };
      const optimisticSales = posSalesRef.current.map((s) =>
        s.id === nextSale.id ? nextSale : s
      );
      posSalesRef.current = optimisticSales;
      setPosSales(optimisticSales);
      saveLocalPosSalesCache(tenantUid, optimisticSales);

      setSyncStatus("saving");
      setSyncMessage(null);
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `posSaleUpdate:${nextSale.id}`,
        entityId: nextSale.id,
        opType: "update_pos_sale",
        payload: { sale: nextSale },
        executeRemote: () => updatePosSaleInFirestore(nextSale),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? `Cobro #${String(nextSale.ticketNumber).padStart(5, "0")} actualizado.`
          : `Cobro #${String(nextSale.ticketNumber).padStart(5, "0")} guardado en la PC (pendiente de Firebase).`
      );
    },
    [tenantUid]
  );

  const handleDeletePosSale = useCallback(
    async (saleId: string, stockRestorations: PosStockDecrementUpdate[]) => {
      if (!tenantUid) throw new Error("Iniciá sesión para eliminar cobros.");
      const prevSales = posSalesRef.current;
      const prevWines = winesRef.current;
      const nowIso = new Date().toISOString();
      const restoreMap = new Map(stockRestorations.map((s) => [s.wineId, s]));

      const optimisticSales = prevSales.filter((s) => s.id !== saleId);
      posSalesRef.current = optimisticSales;
      setPosSales(optimisticSales);
      saveLocalPosSalesCache(tenantUid, optimisticSales);

      if (stockRestorations.length > 0) {
        const nextWines = prevWines.map((w) => {
          const st = restoreMap.get(w.id);
          if (!st) return w;
          const updated: WineItem = {
            ...w,
            cantidad: st.nextCantidad,
            outOfStock: st.nextOutOfStock,
            updatedAt: nowIso,
          };
          pendingWinesRef.current.set(w.id, updated);
          pendingOpsCountRef.current.set(
            w.id,
            (pendingOpsCountRef.current.get(w.id) ?? 0) + 1
          );
          return updated;
        });
        winesRef.current = nextWines;
        setWines(nextWines);
        void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);
      }

      const linkedDebtMovementIds = customerDebtMovementsRef.current
        .filter((m) => m.saleId === saleId)
        .map((m) => m.id);
      if (linkedDebtMovementIds.length > 0) {
        const linkedSet = new Set(linkedDebtMovementIds);
        const nextDebts = customerDebtMovementsRef.current.filter((m) => !linkedSet.has(m.id));
        customerDebtMovementsRef.current = nextDebts;
        setCustomerDebtMovements(nextDebts);
        await saveLocalErpSnapshot(tenantUid, "customerDebtMovements", nextDebts);
      }

      setSyncStatus("saving");
      setSyncMessage(null);
      if (userUid) {
        const deletedSale = prevSales.find((s) => s.id === saleId);
        void logTenantAuditEvent({
          ownerId: tenantUid,
          actorUid: userUid,
          actorEmail: userRef.current?.email || "",
          actorRole: isSuperAdmin ? "superadmin" : "owner",
          action: "pos_sale_delete",
          targetType: "pos_sale",
          targetId: saleId,
          summary: `Eliminó venta POS #${String(deletedSale?.ticketNumber || 0).padStart(5, "0")}${
            deletedSale ? ` (${formatARS(deletedSale.total)})` : ""
          }`,
        });
      }
      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `posSale:${saleId}`,
        entityId: saleId,
        opType: "delete_pos_sale",
        payload: { saleId, stockRestorations, linkedDebtMovementIds },
        executeRemote: () =>
          deletePosSaleInFirestore(
            saleId,
            stockRestorations,
            linkedDebtMovementIds,
            tenantUid
          ),
      });
      for (const st of stockRestorations) {
        const left = (pendingOpsCountRef.current.get(st.wineId) ?? 1) - 1;
        if (left <= 0) pendingOpsCountRef.current.delete(st.wineId);
        else pendingOpsCountRef.current.set(st.wineId, left);
      }
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Cobro eliminado del registro de caja."
          : "Cobro eliminado en la PC (pendiente de Firebase)."
      );
    },
    [tenantUid]
  );

  const handleSavePosConfig = useCallback(
    async (nextTpl: PosTicketTemplate) => {
      const prevTpl = posConfigRef.current;
      posConfigRef.current = nextTpl;
      setPosConfig(nextTpl);
      saveLocalPosTicketTemplate(nextTpl);
      if (!tenantUid) return;
      const onlyTicketCounterChanged =
        prevTpl.paperWidthMm === nextTpl.paperWidthMm &&
        prevTpl.fontSize === nextTpl.fontSize &&
        prevTpl.storeTitle === nextTpl.storeTitle &&
        prevTpl.storeSubtitle === nextTpl.storeSubtitle &&
        prevTpl.address === nextTpl.address &&
        prevTpl.phone === nextTpl.phone &&
        prevTpl.cuitOrSocial === nextTpl.cuitOrSocial &&
        prevTpl.nonFiscalLegend === nextTpl.nonFiscalLegend &&
        prevTpl.footerLine1 === nextTpl.footerLine1 &&
        prevTpl.footerLine2 === nextTpl.footerLine2 &&
        prevTpl.showLogoMonogram === nextTpl.showLogoMonogram &&
        prevTpl.showTicketNumber === nextTpl.showTicketNumber &&
        prevTpl.showTimestamp === nextTpl.showTimestamp &&
        prevTpl.showCustomerName === nextTpl.showCustomerName &&
        prevTpl.showSku === nextTpl.showSku &&
        prevTpl.showUnitBreakdown === nextTpl.showUnitBreakdown &&
        prevTpl.showPaymentBreakdown === nextTpl.showPaymentBreakdown &&
        prevTpl.autoCut === nextTpl.autoCut &&
        prevTpl.transferAlias === nextTpl.transferAlias &&
        (prevTpl.nextQuoteNumber ?? 1) === (nextTpl.nextQuoteNumber ?? 1);
      setSavingPosConfig(true);
      try {
        if (isEmployee || onlyTicketCounterChanged) {
          await incrementPosTicketNumberInFirestore(
            tenantUid,
            nextTpl.nextTicketNumber
          );
        } else {
          const saved = await savePosConfigToFirestore(tenantUid, nextTpl);
          posConfigRef.current = saved;
          setPosConfig(saved);
          saveLocalPosTicketTemplate(saved);
        }
      } finally {
        setSavingPosConfig(false);
      }
    },
    [isEmployee, tenantUid]
  );

  const persistLocalCashShifts = useCallback(
    (uid: string, nextList: CashShift[]) => {
      cashShiftsRef.current = nextList;
      setCashShifts(nextList);
      void saveLocalErpSnapshot(uid, "cashShifts", nextList);
      const { activeShift, closedShifts } = splitActiveAndClosedCashShifts(nextList);
      saveActiveShift(uid, activeShift);
      saveShiftsHistory(uid, closedShifts);
    },
    []
  );

  const persistLocalArcaCashShifts = useCallback(
    (uid: string, nextList: CashShift[]) => {
      arcaCashShiftsRef.current = nextList;
      setArcaCashShifts(nextList);
      void saveLocalErpSnapshot(uid, "arcaCashShifts", nextList);
      const { activeShift, closedShifts } = splitActiveAndClosedArcaCashShifts(nextList);
      saveActiveArcaShift(uid, activeShift);
      saveArcaShiftsHistory(uid, closedShifts);
    },
    []
  );

  const handleOpenCashShift = useCallback(
    async (params: {
      shiftName: string;
      operatorName: string;
      openingCash: number;
      openingNotes?: string;
    }): Promise<CashShift> => {
      const uid = tenantUid;
      if (!uid) throw new Error("Iniciá sesión para abrir caja.");
      const existingOpen = cashShiftsRef.current.find((s) => s.status === "open");
      if (existingOpen) {
        return existingOpen;
      }

      const newShift = createOpenCashShiftRecord({
        tenantUid: uid,
        shiftName: params.shiftName,
        operatorName: params.operatorName,
        openedByUid: userUid || undefined,
        openingCash: params.openingCash,
        openingNotes: params.openingNotes,
      });

      const nextList = [newShift, ...cashShiftsRef.current];
      persistLocalCashShifts(uid, nextList);

      const res = await enqueueAndExecuteSyncOp({
        tenantUid: uid,
        entityKey: `cashShift:${newShift.id}`,
        entityId: newShift.id,
        opType: "save_cash_shift",
        createdLocallyOnly: true,
        payload: { shift: newShift },
        executeRemote: async () => {
          await saveCashShiftInFirestore(uid, newShift);
        },
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? `Turno "${newShift.shiftName}" abierto y sincronizado.`
          : `Turno "${newShift.shiftName}" abierto en esta PC (pendiente de nube).`
      );
      return newShift;
    },
    [persistLocalCashShifts, tenantUid, userUid]
  );

  const handleRecordCashMovement = useCallback(
    async (params: {
      type: CashMovementType;
      amount: number;
      reason: string;
      operatorName: string;
    }): Promise<CashShift | null> => {
      const uid = tenantUid;
      if (!uid) return null;
      const currentOpen =
        cashShiftsRef.current.find((s) => s.status === "open") ||
        arcaCashShiftsRef.current.find((s) => s.status === "open");
      if (!currentOpen) return null;

      const resMov = appendMovementToCashShift(currentOpen, {
        ...params,
        currentSales: posSalesRef.current,
      });
      if (!resMov) return null;

      const updatedShift = resMov.shift;
      const nextList = cashShiftsRef.current.map((s) =>
        s.id === updatedShift.id ? updatedShift : s
      );
      persistLocalCashShifts(uid, nextList);
      if (arcaCashShiftsRef.current.some((s) => s.id === updatedShift.id)) {
        persistLocalArcaCashShifts(
          uid,
          arcaCashShiftsRef.current.map((s) => (s.id === updatedShift.id ? updatedShift : s))
        );
      }

      const res = await enqueueAndExecuteSyncOp({
        tenantUid: uid,
        entityKey: `cashShift:${updatedShift.id}`,
        entityId: updatedShift.id,
        opType: "save_cash_shift",
        payload: { shift: updatedShift },
        executeRemote: async () => {
          await saveCashShiftInFirestore(uid, updatedShift);
        },
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Movimiento de caja registrado y sincronizado."
          : "Movimiento guardado en esta PC (pendiente de nube)."
      );
      return updatedShift;
    },
    [persistLocalArcaCashShifts, persistLocalCashShifts, tenantUid]
  );

  const handleCloseCashShift = useCallback(
    async (params: {
      countedCash: number;
      closingNotes?: string;
      denominationBreakdown?: CashDenominationBreakdown;
    }): Promise<CashShift | null> => {
      const uid = tenantUid;
      if (!uid) return null;
      const currentOpen =
        cashShiftsRef.current.find((s) => s.status === "open") ||
        arcaCashShiftsRef.current.find((s) => s.status === "open");
      if (!currentOpen) return null;

      const closedByName =
        tenantSession?.employeeRecord?.displayName ||
        userRef.current?.displayName ||
        userRef.current?.email ||
        currentOpen.operatorName;

      const convertedArca: PosSale[] = arcaInvoicesRef.current.map((inv) => ({
        id: inv.id,
        tenantUid: inv.ownerId || "default",
        ticketNumber: inv.cbteNumero || 0,
        customerName: inv.customerName || "Consumidor Final",
        subtotal: inv.subtotal || inv.total,
        discount: inv.adjustmentAmount || 0,
        total: inv.total,
        paymentMethod: inv.paymentMethod || "Efectivo",
        payments: inv.payments || [{ method: inv.paymentMethod || "Efectivo", amount: inv.total }],
        status: inv.status === "credited" ? ("voided" as const) : ("completed" as const),
        createdAt: inv.createdAt,
        operatorName: "Cajero",
        items: inv.items || [],
        notes: inv.cbteFormatted || "",
        adjustmentAmount: inv.adjustmentAmount || 0,
        adjustmentLabel: inv.adjustmentLabel || "",
        paidAmount: inv.total,
        changeAmount: 0,
        cashTendered: inv.total,
        changeDue: 0,
        isSyncPending: false,
        updatedAt: inv.createdAt,
        stockUpdated: true,
      }));

      const unifiedSales = [...posSalesRef.current, ...convertedArca];

      const closedShift = buildClosedCashShiftRecord({
        shift: currentOpen,
        countedCash: params.countedCash,
        closingNotes: params.closingNotes,
        denominationBreakdown: params.denominationBreakdown,
        currentSales: unifiedSales,
        closedByUid: userUid || undefined,
        closedByName,
      });
      if (!closedShift) return null;

      const nextList = cashShiftsRef.current.map((s) =>
        s.id === closedShift.id ? closedShift : s
      );
      persistLocalCashShifts(uid, nextList);
      if (arcaCashShiftsRef.current.some((s) => s.id === closedShift.id)) {
        persistLocalArcaCashShifts(
          uid,
          arcaCashShiftsRef.current.map((s) => (s.id === closedShift.id ? closedShift : s))
        );
      }

      const res = await enqueueAndExecuteSyncOp({
        tenantUid: uid,
        entityKey: `cashShift:${closedShift.id}`,
        entityId: closedShift.id,
        opType: "save_cash_shift",
        payload: { shift: closedShift },
        executeRemote: async () => {
          await saveCashShiftInFirestore(uid, closedShift);
        },
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? `Arqueo y cierre de "${closedShift.shiftName}" sincronizado.`
          : `Arqueo guardado en esta PC (pendiente de nube).`
      );
      return closedShift;
    },
    [persistLocalArcaCashShifts, persistLocalCashShifts, tenantSession?.employeeRecord?.displayName, tenantUid, userUid]
  );

  const handleDeleteCashShift = useCallback(
    async (shiftId: string) => {
      if (!tenantUid || isEmployee) return;
      const nextList = cashShiftsRef.current.filter((s) => s.id !== shiftId);
      persistLocalCashShifts(tenantUid, nextList);

      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `cashShift:${shiftId}`,
        entityId: shiftId,
        opType: "delete_cash_shift",
        payload: { shiftId },
        executeRemote: () => deleteCashShiftInFirestore(shiftId),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Registro histórico de caja eliminado."
          : "Eliminado en esta PC (pendiente de Firebase)."
      );
    },
    [isEmployee, persistLocalCashShifts, tenantUid]
  );

  const handleOpenArcaCashShift = useCallback(
    async (params: {
      shiftName: string;
      operatorName: string;
      openingCash: number;
      openingNotes?: string;
    }): Promise<CashShift> => {
      const uid = tenantUid || userUid || "local";
      const existingOpen = arcaCashShiftsRef.current.find((s) => s.status === "open");
      if (existingOpen) return existingOpen;

      const shift = createOpenArcaCashShiftRecord({
        tenantUid: uid,
        shiftName: params.shiftName,
        operatorName: params.operatorName,
        openingCash: params.openingCash,
        openingNotes: params.openingNotes,
        openedByUid: userUid || undefined,
      });
      const nextList = [shift, ...arcaCashShiftsRef.current.filter((s) => s.id !== shift.id)];
      persistLocalArcaCashShifts(uid, nextList);

      if (tenantUid) {
        const res = await enqueueAndExecuteSyncOp({
          tenantUid,
          entityKey: `arcaCashShift:${shift.id}`,
          entityId: shift.id,
          opType: "save_arca_cash_shift",
          createdLocallyOnly: true,
          payload: { shift },
          executeRemote: () => saveArcaCashShiftInFirestore(tenantUid, shift).then(() => undefined),
        });
        setSyncStatus("saved");
        if (res.errorKind === "quota") setSyncQuotaExceeded(true);
        setSyncMessage(
          res.synced
            ? `Turno fiscal "${shift.shiftName}" abierto.`
            : `Turno fiscal guardado en este dispositivo (pendiente de Firebase).`
        );
      }
      return shift;
    },
    [persistLocalArcaCashShifts, tenantUid, userUid]
  );

  const handleRecordArcaCashMovement = useCallback(
    async (params: {
      type: CashMovementType;
      amount: number;
      reason: string;
      operatorName: string;
    }): Promise<CashShift | null> => {
      const uid = tenantUid;
      if (!uid) return null;
      const currentOpen = arcaCashShiftsRef.current.find((s) => s.status === "open");
      if (!currentOpen) return null;

      const appended = appendMovementToArcaCashShift(currentOpen, {
        type: params.type,
        amount: params.amount,
        reason: params.reason,
        operatorName: params.operatorName,
        currentInvoices: arcaInvoicesRef.current,
      });
      if (!appended) return null;
      const updatedShift = appended.shift;
      const nextList = arcaCashShiftsRef.current.map((s) =>
        s.id === updatedShift.id ? updatedShift : s
      );
      persistLocalArcaCashShifts(uid, nextList);

      const res = await enqueueAndExecuteSyncOp({
        tenantUid: uid,
        entityKey: `arcaCashShift:${updatedShift.id}`,
        entityId: updatedShift.id,
        opType: "save_arca_cash_shift",
        payload: { shift: updatedShift },
        executeRemote: () => saveArcaCashShiftInFirestore(uid, updatedShift).then(() => undefined),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? `Movimiento fiscal registrado.`
          : `Movimiento fiscal guardado localmente (pendiente de Firebase).`
      );
      return updatedShift;
    },
    [persistLocalArcaCashShifts, tenantUid]
  );

  const handleCloseArcaCashShift = useCallback(
    async (params: {
      countedCash: number;
      closingNotes?: string;
      denominationBreakdown?: CashDenominationBreakdown;
    }): Promise<CashShift | null> => {
      const uid = tenantUid;
      if (!uid) return null;
      const currentOpen = arcaCashShiftsRef.current.find((s) => s.status === "open");
      if (!currentOpen) return null;

      const closedByName =
        tenantSession?.employeeRecord?.displayName ||
        userRef.current?.displayName ||
        userRef.current?.email ||
        currentOpen.operatorName;

      const closedShift = buildClosedArcaCashShiftRecord({
        shift: currentOpen,
        countedCash: params.countedCash,
        closingNotes: params.closingNotes,
        denominationBreakdown: params.denominationBreakdown,
        currentInvoices: arcaInvoicesRef.current,
        closedByUid: userUid || undefined,
        closedByName,
      });
      if (!closedShift) return null;

      const nextList = arcaCashShiftsRef.current.map((s) =>
        s.id === closedShift.id ? closedShift : s
      );
      persistLocalArcaCashShifts(uid, nextList);

      const res = await enqueueAndExecuteSyncOp({
        tenantUid: uid,
        entityKey: `arcaCashShift:${closedShift.id}`,
        entityId: closedShift.id,
        opType: "save_arca_cash_shift",
        payload: { shift: closedShift },
        executeRemote: () => saveArcaCashShiftInFirestore(uid, closedShift).then(() => undefined),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? `Arqueo fiscal "${closedShift.shiftName}" cerrado.`
          : `Arqueo fiscal guardado localmente (pendiente de Firebase).`
      );
      return closedShift;
    },
    [persistLocalArcaCashShifts, tenantSession?.employeeRecord?.displayName, tenantUid, userUid]
  );

  const handleDeleteArcaCashShift = useCallback(
    async (shiftId: string) => {
      if (!tenantUid || isEmployee) return;
      const nextList = arcaCashShiftsRef.current.filter((s) => s.id !== shiftId);
      persistLocalArcaCashShifts(tenantUid, nextList);

      const res = await enqueueAndExecuteSyncOp({
        tenantUid,
        entityKey: `arcaCashShift:${shiftId}`,
        entityId: shiftId,
        opType: "delete_arca_cash_shift",
        payload: { shiftId },
        executeRemote: () => deleteArcaCashShiftInFirestore(shiftId),
      });
      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? "Registro histórico fiscal eliminado."
          : "Eliminado localmente (pendiente de Firebase)."
      );
    },
    [isEmployee, persistLocalArcaCashShifts, tenantUid]
  );

  const handleArcaInvoiceAuthorized = useCallback(
    async (
      invoice: ArcaInvoiceRecord,
      stockUpdates: PosStockDecrementUpdate[],
      options?: { skipLocalStockUpdate?: boolean }
    ) => {
      const uid = tenantUid;
      if (!uid) throw new Error("Iniciá sesión para registrar facturas fiscales.");
      const prevInvoices = arcaInvoicesRef.current;
      const optimisticInvoices = [
        invoice,
        ...prevInvoices.filter((inv) => inv.id !== invoice.id),
      ];
      arcaInvoicesRef.current = optimisticInvoices;
      setArcaInvoices(optimisticInvoices);
      await saveLocalErpSnapshot(uid, "arcaInvoices", optimisticInvoices);

      const nowIso = new Date().toISOString();
      if (!options?.skipLocalStockUpdate && stockUpdates.length > 0) {
        const stockMap = new Map(stockUpdates.map((s) => [s.wineId, s]));
        const nextWines = winesRef.current.map((w) => {
          const st = stockMap.get(w.id);
          if (!st) return w;
          const updated: WineItem = {
            ...w,
            cantidad: st.nextCantidad,
            outOfStock: st.nextOutOfStock,
            updatedAt: nowIso,
          };
          pendingWinesRef.current.set(w.id, updated);
          pendingOpsCountRef.current.set(
            w.id,
            (pendingOpsCountRef.current.get(w.id) ?? 0) + 1
          );
          return updated;
        });
        winesRef.current = nextWines;
        setWines(nextWines);
        void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);
      }

      setSyncStatus("saving");
      setSyncMessage(null);
      const res = await enqueueAndExecuteSyncOp({
        tenantUid: uid,
        entityKey: `arcaInvoice:${invoice.id}`,
        entityId: invoice.id,
        opType: "commit_arca_invoice",
        createdLocallyOnly: true,
        payload: { invoice, stockUpdates },
        executeRemote: () =>
          commitArcaInvoiceWithStockUpdate(uid, invoice, stockUpdates),
      });

      if (!options?.skipLocalStockUpdate) {
        for (const st of stockUpdates) {
          const left = (pendingOpsCountRef.current.get(st.wineId) ?? 1) - 1;
          if (left <= 0) pendingOpsCountRef.current.delete(st.wineId);
          else pendingOpsCountRef.current.set(st.wineId, left);
        }
      }

      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? `Factura ${invoice.cbteLetra} ${invoice.cbteFormatted} autorizada (CAE ${invoice.cae}).`
          : `Factura ${invoice.cbteLetra} ${invoice.cbteFormatted} guardada localmente (pendiente de Firebase).`
      );
    },
    [tenantUid]
  );

  const onArcaInvoiceAuthorizedRef = useRef(handleArcaInvoiceAuthorized);
  onArcaInvoiceAuthorizedRef.current = handleArcaInvoiceAuthorized;

  const handleQueueArcaContingency = useCallback(
    async (
      voucher: ArcaPendingContingencyVoucher
    ): Promise<ArcaPendingContingencyVoucher> => {
      const uid = tenantUid;
      if (!uid) throw new Error("Iniciá sesión para registrar contingencia AFIP.");
      const nowIso = new Date().toISOString();
      if (voucher.stockUpdates.length > 0 && !voucher.stockDeductedLocally) {
        const stockMap = new Map(voucher.stockUpdates.map((s) => [s.wineId, s]));
        const nextWines = winesRef.current.map((w) => {
          const st = stockMap.get(w.id);
          if (!st) return w;
          const updated: WineItem = {
            ...w,
            cantidad: st.nextCantidad,
            outOfStock: st.nextOutOfStock,
            updatedAt: nowIso,
          };
          pendingWinesRef.current.set(w.id, updated);
          return updated;
        });
        winesRef.current = nextWines;
        setWines(nextWines);
        void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);
        voucher = { ...voucher, stockDeductedLocally: true };
      }
      setSyncStatus("saved");
      setSyncMessage(
        "Comprobante AFIP guardado en Contingencia Offline. Se emitirá con CAE al volver la conexión."
      );
      return voucher;
    },
    [tenantUid]
  );

  const handleArcaCreditNoteCommitted = useCallback(
    async (
      originalInvoiceId: string,
      creditNote: ArcaInvoiceRecord,
      stockRestorations: PosStockDecrementUpdate[]
    ) => {
      const uid = tenantUid;
      if (!uid) throw new Error("Iniciá sesión para registrar Notas de Crédito AFIP.");
      const nowIso = new Date().toISOString();
      const nextInvoices = [
        creditNote,
        ...arcaInvoicesRef.current
          .filter((inv) => inv.id !== creditNote.id)
          .map((inv) =>
            inv.id === originalInvoiceId
              ? {
                  ...inv,
                  status: "credited" as const,
                  creditNoteId: creditNote.id,
                  creditNoteNumber: creditNote.cbteFormatted,
                  updatedAt: nowIso,
                }
              : inv
          ),
      ];
      arcaInvoicesRef.current = nextInvoices;
      setArcaInvoices(nextInvoices);
      await saveLocalErpSnapshot(uid, "arcaInvoices", nextInvoices);

      if (stockRestorations.length > 0) {
        const restoreMap = new Map(stockRestorations.map((s) => [s.wineId, s]));
        const nextWines = winesRef.current.map((w) => {
          const st = restoreMap.get(w.id);
          if (!st) return w;
          const updated: WineItem = {
            ...w,
            cantidad: st.nextCantidad,
            outOfStock: st.nextOutOfStock,
            updatedAt: nowIso,
          };
          pendingWinesRef.current.set(w.id, updated);
          pendingOpsCountRef.current.set(
            w.id,
            (pendingOpsCountRef.current.get(w.id) ?? 0) + 1
          );
          return updated;
        });
        winesRef.current = nextWines;
        setWines(nextWines);
        void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);
      }

      setSyncStatus("saving");
      const res = await enqueueAndExecuteSyncOp({
        tenantUid: uid,
        entityKey: `arcaCreditNote:${creditNote.id}`,
        entityId: creditNote.id,
        opType: "commit_arca_credit_note",
        createdLocallyOnly: true,
        payload: { originalInvoiceId, creditNote, stockRestorations },
        executeRemote: () =>
          commitArcaCreditNoteWithStockReturn(
            uid,
            originalInvoiceId,
            creditNote,
            stockRestorations
          ),
      });

      for (const st of stockRestorations) {
        const left = (pendingOpsCountRef.current.get(st.wineId) ?? 1) - 1;
        if (left <= 0) pendingOpsCountRef.current.delete(st.wineId);
        else pendingOpsCountRef.current.set(st.wineId, left);
      }

      setSyncStatus("saved");
      if (res.errorKind === "quota") setSyncQuotaExceeded(true);
      setSyncMessage(
        res.synced
          ? `Nota de Crédito ${creditNote.cbteLetra} ${creditNote.cbteFormatted} autorizada (CAE ${creditNote.cae}).`
          : `Nota de Crédito guardada localmente (pendiente de Firebase).`
      );
    },
    [tenantUid]
  );

  const handleRetryArcaContingency = useCallback(
    async (voucherId: string) => {
      if (!tenantUid) return { ok: false, errorMessage: "Sesión no iniciada." };
      return retryArcaContingencyVoucher({
        tenantUid,
        contingencyId: voucherId,
        onAuthorized: async (invoiceRecord, stockUpdates, options) => {
          await handleArcaInvoiceAuthorized(invoiceRecord, stockUpdates, options);
        },
      });
    },
    [handleArcaInvoiceAuthorized, tenantUid]
  );

  const handleFlushAllArcaContingency = useCallback(async () => {
    if (!tenantUid) return { authorizedCount: 0, remainingCount: 0 };
    return flushArcaContingencyQueue({
      tenantUid,
      force: true,
      onAuthorized: async (invoiceRecord, stockUpdates, options) => {
        await handleArcaInvoiceAuthorized(invoiceRecord, stockUpdates, options);
      },
    });
  }, [handleArcaInvoiceAuthorized, tenantUid]);

  const handleDiscardArcaContingency = useCallback(
    async (voucherId: string) => {
      if (!tenantUid || isEmployee) return;
      const target = arcaContingencyRef.current.find((v) => v.id === voucherId);
      if (target?.stockDeductedLocally && target.stockUpdates.length > 0) {
        const nowIso = new Date().toISOString();
        const deltaMap = new Map(
          target.stockUpdates.map((s) => [s.wineId, Math.abs(s.delta ?? 0)])
        );
        const nextWines = winesRef.current.map((w) => {
          const restoreQty = deltaMap.get(w.id);
          if (!restoreQty) return w;
          const nextCant = Math.max(0, Math.round(w.cantidad + restoreQty));
          const updated: WineItem = {
            ...w,
            cantidad: nextCant,
            outOfStock: nextCant === 0 ? true : false,
            updatedAt: nowIso,
          };
          pendingWinesRef.current.set(w.id, updated);
          return updated;
        });
        winesRef.current = nextWines;
        setWines(nextWines);
        void syncWinesSnapshotToIndexedDb(nextWines).catch(() => undefined);
      }
      await removeArcaContingencyVoucher(tenantUid, voucherId);
    },
    [isEmployee, tenantUid]
  );

  const handleSaveErpAlertConfig = useCallback(
    async (nextConfig: ErpAlertConfig) => {
      setErpAlertConfig(nextConfig);
      saveLocalErpAlertConfig(tenantUid ?? undefined, nextConfig);
      if (!tenantUid || isEmployee) return;
      const saved = await saveErpAlertConfigToFirestore(tenantUid, nextConfig);
      setErpAlertConfig(saved);
      saveLocalErpAlertConfig(tenantUid, saved);
    },
    [isEmployee, tenantUid]
  );

  const supplierAlertsSummary = useMemo(
    () =>
      evaluateSupplierAlerts(
        suppliers,
        purchases,
        supplierPayments,
        erpAlertConfig
      ),
    [erpAlertConfig, purchases, supplierPayments, suppliers]
  );

  const customerAlertsSummary = useMemo(
    () =>
      evaluateCustomerAlerts(
        customers,
        customerDebtMovements,
        erpAlertConfig
      ),
    [customerDebtMovements, customers, erpAlertConfig]
  );

  const handleTriggerSystemPrint = useCallback(
    (sale: PosSale, overrideTpl?: PosTicketTemplate) => {
      setPrintReceiptJob({
        sale,
        template: overrideTpl ?? posConfig,
      });
    },
    [posConfig]
  );

  const handleTriggerCreditNotePrint = useCallback(
    (note: CreditNote) => {
      setPrintReceiptJob({
        creditNote: note,
        template: posConfig,
      });
    },
    [posConfig]
  );

  const activeTabLabel = (() => {
    if (activeTab === "dashboard") return "Panel Principal · Inicio";
    if (activeTab === "articles") {
      if (articlesSubTab === "manual") return "Artículos · Agregar manual";
      if (articlesSubTab === "inventory") return "Artículos · Inventario";
      if (articlesSubTab === "global_catalog") return "Artículos · Base Global";
      if (articlesSubTab === "import_file") return "Artículos · Importar de otra App";
      return "Artículos · Escáner / Lotes";
    }
    if (activeTab === "stocks") return "Stocks · Control de Stock";
    if (activeTab === "suppliers") {
      if (suppliersSubTab === "add") return "Proveedores · Agregar";
      if (suppliersSubTab === "debts") return "Proveedores · Deudas";
      if (suppliersSubTab === "payments") return "Proveedores · Registro de pagos";
      return "Proveedores · Listado";
    }
    if (activeTab === "customers") {
      if (customersSubTab === "add") return "Clientes · Agregar";
      if (customersSubTab === "debts") return "Clientes · Deuda de clientes";
      if (customersSubTab === "credit_notes") return "Clientes · Notas de Crédito";
      return "Clientes · Listado";
    }
    if (activeTab === "purchases") {
      if (purchasesSubTab === "scan_invoice") return "Compras · Escanear factura";
      return purchasesSubTab === "control"
        ? "Compras · Control de compras"
        : "Compras · Registro de compras";
    }
    if (activeTab === "sales") return "Ventas y Registro de Cobros";
    if (activeTab === "pos") return "Caja / Punto de Venta";
    if (activeTab === "arca") return "Facturación Electrónica AFIP / ARCA";
    if (activeTab === "quotes") return "Presupuestos";
    if (activeTab === "promotions") return "Promociones y Combos";
    if (activeTab === "orders") return "Pedidos Web";
    if (activeTab === "catalog") return "Catálogo Público";
    if (activeTab === "employees") return "Empleados y Cajeros";
    if (activeTab === "superadmin") return "Panel Super-Administrador";
    if (activeTab === "guide") return "¿Cómo se usa? · Guía de uso";
    return "Exportar inventario";
  })();

  const pendingWebOrdersCount = webOrders.filter((o) => o.status === "Pendiente").length;
  const openQuotesCount = quotes.filter(
    (q) => q.status === "draft" || q.status === "pending" || q.status === "confirmed"
  ).length;
  const arcaContingencyCount = arcaContingencyList.length;
  const activeWines = useMemo(
    () => wines.filter((w) => !isWineDiscontinued(w)),
    [wines]
  );

  const stockAlertCount = useMemo(
    () =>
      activeWines.reduce((acc, w) => {
        const qty = Math.round(Number(w.cantidad) || 0);
        return qty <= lowStockThreshold ? acc + 1 : acc;
      }, 0),
    [activeWines, lowStockThreshold]
  );

  const navigateSidebarGroup = (
    tab: "articles" | "suppliers" | "customers" | "purchases"
  ) => {
    setActiveTab(tab);
    setExpandedSidebarGroup((prev) => (prev === tab ? null : tab));
  };

  if (authReady && !user) {
    return (
      <>
        <LandingPageView
          onSignIn={handleGoogleSignIn}
          signingIn={signingIn}
          authError={authError}
        />
        <OfflineIndicator />
      </>
    );
  }

  const showAppShell = Boolean(user && tenantSessionReady && tenantAccess.allowed);
  const isPosFixedViewport = showAppShell && activeTab === "pos" && canUsePos;
  const isManualArticleFixedViewport =
    showAppShell &&
    activeTab === "articles" &&
    canUseInventory &&
    !isEmployee &&
    articlesSubTab === "manual";
  const isInventoryFixedViewport =
    showAppShell &&
    activeTab === "articles" &&
    canUseInventory &&
    (isEmployee || articlesSubTab === "inventory");
  const isFixedDesktopViewport =
    isPosFixedViewport || isManualArticleFixedViewport || isInventoryFixedViewport;

  return (
    <div
      className={`${
        isFixedDesktopViewport
          ? "lg:h-screen lg:overflow-hidden min-h-screen"
          : "min-h-screen"
      } flex flex-col bg-[#fbf9f6] text-[#171412]`}
    >
      {/* PC Desktop Fixed Left Sidebar (lg+ when authenticated & allowed, retractable) */}
      {showAppShell && (
        <aside
          aria-label="Navegación principal escritorio"
          aria-hidden={sidebarCollapsed}
          className={`hidden lg:flex fixed left-0 top-0 bottom-0 w-64 bg-[#f5f3f0] border-r border-[#E6DFD5] z-40 flex-col justify-between transition-all duration-200 ease-out ${
            sidebarCollapsed
              ? "-translate-x-full opacity-0 pointer-events-none"
              : "translate-x-0 opacity-100"
          }`}
        >
          <div className="flex flex-col min-h-0 flex-1">
            <div className="h-16 px-4 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src="/icon.svg"
                  alt="CavaScan"
                  className="w-8 h-8 rounded-lg object-contain shrink-0"
                />
                <div className="flex flex-col min-w-0">
                  <span className="font-editorial text-2xl font-bold leading-none text-[#171412] truncate">
                    CavaScan
                  </span>
                  <span className="text-[11px] text-[#6E655F] tracking-wide truncate mt-0.5">
                    {posConfig.storeTitle || "Almacén & POS"}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                title="Ocultar panel lateral"
                aria-label="Ocultar panel lateral"
                className="w-8 h-8 rounded-lg border border-[#E6DFD5] bg-white/80 hover:bg-white text-[#6E655F] hover:text-[#171412] flex items-center justify-center shrink-0 transition-colors"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>

            <div className="mx-3 mt-1 px-3 py-2 rounded-lg bg-[#F2EEE8] flex items-center justify-between text-xs font-mono shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-[#1E6B43] shrink-0" />
                <span className="text-[#171412] font-medium truncate">Caja Activa</span>
              </div>
              <span className="text-[#6E655F] tabular-nums shrink-0">
                #{String(Math.max(1, posConfig.nextTicketNumber || 1)).padStart(5, "0")}
              </span>
            </div>

            <nav className="flex flex-col gap-1 px-2.5 mt-3 overflow-y-auto flex-1 pb-3">
              {isEmployee ? (
                <>
                  {/* EMPLOYEE MODE: Strictly Caja/POS, Pedidos Web, and Read-Only Inventario */}
                  <div className="px-3 py-1.5 mb-1 rounded-lg bg-[#7A1C2E]/8 border border-[#7A1C2E]/15 text-[11px] font-medium text-[#7A1C2E] flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      Empleado · {tenantSession?.employeeRecord?.ownerStoreName || "Comercio"}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab("pos")}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "pos"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <Receipt className="w-4 h-4 shrink-0" />
                    <span className="truncate">Caja / POS</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab("quotes")}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "quotes"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-4 h-4 shrink-0" />
                      <span className="truncate">Presupuestos</span>
                    </span>
                    {openQuotesCount > 0 && (
                      <span
                        className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded ${
                          activeTab === "quotes"
                            ? "bg-white/20 text-white"
                            : "bg-[#F2EEE8] text-[#6E655F]"
                        }`}
                      >
                        {openQuotesCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab("orders")}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "orders"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <ClipboardList className="w-4 h-4 shrink-0" />
                      <span className="truncate">Pedidos Web</span>
                    </span>
                    {pendingWebOrdersCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[#DC2626] text-white font-mono text-[10px] font-bold tabular-nums shrink-0">
                        {pendingWebOrdersCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenArticlesSection("inventory")}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "articles"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <ListChecks className="w-4 h-4 shrink-0" />
                      <span className="truncate">Inventario</span>
                    </span>
                    <span
                      className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded ${
                        activeTab === "articles"
                          ? "bg-white/20 text-white"
                          : "bg-[#F2EEE8] text-[#6E655F]"
                      }`}
                    >
                      {activeWines.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab("stocks")}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "stocks"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Boxes className="w-4 h-4 shrink-0" />
                      <span className="truncate">Stocks</span>
                    </span>
                    {stockAlertCount > 0 && (
                      <span
                        className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded ${
                          activeTab === "stocks"
                            ? "bg-white/20 text-white"
                            : "bg-amber-100 text-amber-800"
                        }`}
                        title={`${stockAlertCount} artículo(s) sin stock o con stock bajo`}
                      >
                        {stockAlertCount}
                      </span>
                    )}
                  </button>

                  {canUseArca && canViewArca && (
                    <button
                      type="button"
                      onClick={() => setActiveTab("arca")}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-sm transition-colors text-left ${
                        activeTab === "arca"
                          ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                          : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-600" />
                        <span className="truncate">Facturación AFIP</span>
                      </span>
                      {arcaContingencyCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white font-mono text-[10px] font-bold tabular-nums shrink-0">
                          {arcaContingencyCount}
                        </span>
                      )}
                    </button>
                  )}
                </>
              ) : (
                <>
                  {/* 0. INICIO / PANEL PRINCIPAL */}
                  <button
                    type="button"
                    onClick={() => setActiveTab("dashboard")}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "dashboard"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <Home className="w-4 h-4 shrink-0" />
                    <span className="truncate">Inicio</span>
                  </button>

                  {/* 1. ARTICULOS */}
                  <div className="flex flex-col">
                    <button
                      type="button"
                      onClick={() => navigateSidebarGroup("articles")}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                        activeTab === "articles"
                          ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                          : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Package className="w-4 h-4 shrink-0" />
                        <span className="truncate">Artículos</span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded ${
                            activeTab === "articles"
                              ? "bg-white/20 text-white"
                              : "bg-[#F2EEE8] text-[#6E655F]"
                          }`}
                        >
                          {activeWines.length}
                        </span>
                        {expandedSidebarGroup === "articles" ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </span>
                    </button>
                    {expandedSidebarGroup === "articles" && (
                      <div className="mt-1 ml-3 pl-2.5 border-l border-[#D9D0C3] flex flex-col gap-0.5">
                        <button
                          type="button"
                          onClick={() => handleOpenArticlesSection("manual")}
                          className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-left ${
                            activeTab === "articles" && articlesSubTab === "manual"
                              ? "bg-[#7A1C2E]/12 text-[#7A1C2E] font-semibold"
                              : "text-[#564243] hover:bg-[#eae8e5]"
                          }`}
                        >
                          <Plus className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Agregar manual</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenArticlesSection("scanner")}
                          className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-left ${
                            activeTab === "articles" && articlesSubTab === "scanner"
                              ? "bg-[#7A1C2E]/12 text-[#7A1C2E] font-semibold"
                              : "text-[#564243] hover:bg-[#eae8e5]"
                          }`}
                        >
                          <Camera className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Escanear / Lotes</span>
                        </button>
                        {!isPdfArticleImportDisabled && (
                          <button
                            type="button"
                            onClick={() => handleOpenArticlesSection("import_file")}
                            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-left ${
                              activeTab === "articles" && articlesSubTab === "import_file"
                                ? "bg-[#7A1C2E]/12 text-[#7A1C2E] font-semibold"
                                : "text-[#564243] hover:bg-[#eae8e5]"
                            }`}
                          >
                            <FileUp className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">Importar de otra App</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleOpenArticlesSection("inventory")}
                          className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-left ${
                            activeTab === "articles" && articlesSubTab === "inventory"
                              ? "bg-[#7A1C2E]/12 text-[#7A1C2E] font-semibold"
                              : "text-[#564243] hover:bg-[#eae8e5]"
                          }`}
                        >
                          <ListChecks className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Inventario</span>
                        </button>
                        {!isGlobalCatalogDisabled && (
                          <button
                            type="button"
                            onClick={() => handleOpenArticlesSection("global_catalog")}
                            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-left ${
                              activeTab === "articles" && articlesSubTab === "global_catalog"
                                ? "bg-[#7A1C2E]/12 text-[#7A1C2E] font-semibold"
                                : "text-[#564243] hover:bg-[#eae8e5]"
                            }`}
                          >
                            <Globe className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">Base Global</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 1b. STOCKS (CONTROL DE STOCK) */}
                  <button
                    type="button"
                    onClick={() => setActiveTab("stocks")}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "stocks"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Boxes className="w-4 h-4 shrink-0" />
                      <span className="truncate">Stocks</span>
                    </span>
                    {stockAlertCount > 0 ? (
                      <span
                        className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded ${
                          activeTab === "stocks"
                            ? "bg-white/20 text-white"
                            : "bg-amber-100 text-amber-800"
                        }`}
                        title={`${stockAlertCount} artículo(s) sin stock o con stock bajo`}
                      >
                        {stockAlertCount}
                      </span>
                    ) : (
                      <span
                        className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded ${
                          activeTab === "stocks"
                            ? "bg-white/20 text-white"
                            : "bg-[#F2EEE8] text-[#6E655F]"
                        }`}
                      >
                        {activeWines.length}
                      </span>
                    )}
                  </button>

                  {/* 2. PROVEEDORES */}
                  <div className="flex flex-col">
                    <button
                      type="button"
                      onClick={() => navigateSidebarGroup("suppliers")}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                        activeTab === "suppliers"
                          ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                          : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Building2 className="w-4 h-4 shrink-0" />
                        <span className="truncate">Proveedores</span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {supplierAlertsSummary.totalAlertsCount > 0 && (
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums font-bold ${
                              activeTab === "suppliers"
                                ? "bg-white/20 text-white"
                                : "bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13]"
                            }`}
                          >
                            {supplierAlertsSummary.totalAlertsCount}
                          </span>
                        )}
                        {expandedSidebarGroup === "suppliers" ? (
                          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                        )}
                      </span>
                    </button>
                    {expandedSidebarGroup === "suppliers" && (
                      <div className="mt-1 ml-3 pl-2.5 border-l border-[#D9D0C3] flex flex-col gap-0.5">
                        {(
                          [
                            ["add", "Agregar proveedor", 0],
                            ["list", "Listado", 0],
                            ["debts", "Deudas a proveedores", supplierAlertsSummary.totalAlertsCount],
                            ["payments", "Registro de pagos", supplierAlertsSummary.totalAlertsCount],
                          ] as const
                        ).map(([sub, label, alertCount]) => (
                          <button
                            key={sub}
                            type="button"
                            onClick={() => {
                              setActiveTab("suppliers");
                              setSuppliersSubTab(sub);
                            }}
                            className={`w-full px-2.5 py-1.5 rounded-md text-xs text-left flex items-center justify-between gap-1.5 ${
                              activeTab === "suppliers" && suppliersSubTab === sub
                                ? "bg-[#7A1C2E]/12 text-[#7A1C2E] font-semibold"
                                : "text-[#564243] hover:bg-[#eae8e5]"
                            }`}
                          >
                            <span className="truncate">{label}</span>
                            {alertCount > 0 && (
                              <span className="px-1.5 py-0.2 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13] text-[10px] font-mono tabular-nums shrink-0">
                                {alertCount}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 3. CLIENTES */}
                  <div className="flex flex-col">
                    <button
                      type="button"
                      onClick={() => navigateSidebarGroup("customers")}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                        activeTab === "customers"
                          ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                          : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Users className="w-4 h-4 shrink-0" />
                        <span className="truncate">Clientes</span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {customerAlertsSummary.totalAlertsCount > 0 && (
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums font-bold ${
                              activeTab === "customers"
                                ? "bg-white/20 text-white"
                                : "bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13]"
                            }`}
                          >
                            {customerAlertsSummary.totalAlertsCount}
                          </span>
                        )}
                        {expandedSidebarGroup === "customers" ? (
                          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                        )}
                      </span>
                    </button>
                    {expandedSidebarGroup === "customers" && (
                      <div className="mt-1 ml-3 pl-2.5 border-l border-[#D9D0C3] flex flex-col gap-0.5">
                        {(
                          [
                            ["add", "Agregar clientes", 0],
                            ["list", "Listado", 0],
                            ["debts", "Deuda de clientes", customerAlertsSummary.totalAlertsCount],
                            ["credit_notes", "Notas de crédito", 0],
                          ] as const
                        ).map(([sub, label, alertCount]) => (
                          <button
                            key={sub}
                            type="button"
                            onClick={() => {
                              setActiveTab("customers");
                              setCustomersSubTab(sub);
                            }}
                            className={`w-full px-2.5 py-1.5 rounded-md text-xs text-left flex items-center justify-between gap-1.5 ${
                              activeTab === "customers" && customersSubTab === sub
                                ? "bg-[#7A1C2E]/12 text-[#7A1C2E] font-semibold"
                                : "text-[#564243] hover:bg-[#eae8e5]"
                            }`}
                          >
                            <span className="truncate">{label}</span>
                            {alertCount > 0 && (
                              <span className="px-1.5 py-0.2 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13] text-[10px] font-mono tabular-nums shrink-0">
                                {alertCount}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 4. COMPRAS */}
                  <div className="flex flex-col">
                    <button
                      type="button"
                      onClick={() => navigateSidebarGroup("purchases")}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                        activeTab === "purchases"
                          ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                          : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <ShoppingBag className="w-4 h-4 shrink-0" />
                        <span className="truncate">Compras</span>
                      </span>
                      {expandedSidebarGroup === "purchases" ? (
                        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                      )}
                    </button>
                    {expandedSidebarGroup === "purchases" && (
                      <div className="mt-1 ml-3 pl-2.5 border-l border-[#D9D0C3] flex flex-col gap-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab("purchases");
                            setPurchasesSubTab("register");
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-md text-xs text-left truncate ${
                            activeTab === "purchases" && purchasesSubTab === "register"
                              ? "bg-[#7A1C2E]/12 text-[#7A1C2E] font-semibold"
                              : "text-[#564243] hover:bg-[#eae8e5]"
                          }`}
                        >
                          Registro de compras
                        </button>
                        {!isPhotoPurchaseImportDisabled && (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab("purchases");
                              setPurchasesSubTab("scan_invoice");
                            }}
                            className={`w-full px-2.5 py-1.5 rounded-md text-xs text-left truncate ${
                              activeTab === "purchases" && purchasesSubTab === "scan_invoice"
                                ? "bg-[#7A1C2E]/12 text-[#7A1C2E] font-semibold"
                                : "text-[#564243] hover:bg-[#eae8e5]"
                            }`}
                          >
                            Escanear factura
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab("purchases");
                            setPurchasesSubTab("control");
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-md text-xs text-left truncate ${
                            activeTab === "purchases" && purchasesSubTab === "control"
                              ? "bg-[#7A1C2E]/12 text-[#7A1C2E] font-semibold"
                              : "text-[#564243] hover:bg-[#eae8e5]"
                          }`}
                        >
                          Control de compras
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 5. VENTAS */}
                  <button
                    type="button"
                    onClick={() => setActiveTab("sales")}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "sales"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <TrendingUp className="w-4 h-4 shrink-0" />
                      <span className="truncate">Ventas</span>
                    </span>
                    <span
                      className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded ${
                        activeTab === "sales"
                          ? "bg-white/20 text-white"
                          : "bg-[#F2EEE8] text-[#6E655F]"
                      }`}
                    >
                      {posSales.filter((s) => s.status !== "voided").length}
                    </span>
                  </button>

                  {/* 6. CAJA / POS */}
                  <button
                    type="button"
                    onClick={() => setActiveTab("pos")}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "pos"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Receipt className="w-4 h-4 shrink-0" />
                      <span className="truncate">Caja / POS</span>
                    </span>
                    {!canUsePos && <Lock className="w-3.5 h-3.5 opacity-60 shrink-0" />}
                  </button>

                  {/* 6b. ARCA / FACTURACION AFIP */}
                  <button
                    type="button"
                    onClick={() => setActiveTab("arca")}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "arca"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <ShieldCheck
                        className={`w-4 h-4 shrink-0 ${
                          activeTab === "arca" ? "text-emerald-200" : "text-emerald-600"
                        }`}
                      />
                      <span className="truncate">Facturación AFIP / ARCA</span>
                    </span>
                    {!canUseArca ? (
                      <Lock className="w-3.5 h-3.5 opacity-60 shrink-0" />
                    ) : arcaContingencyCount > 0 ? (
                      <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white font-mono text-[10px] font-bold tabular-nums shrink-0">
                        {arcaContingencyCount}
                      </span>
                    ) : (
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          activeTab === "arca"
                            ? "bg-white/20 text-white"
                            : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        Fiscal
                      </span>
                    )}
                  </button>

                  {/* 6a. PRESUPUESTOS */}
                  <button
                    type="button"
                    onClick={() => setActiveTab("quotes")}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "quotes"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-4 h-4 shrink-0" />
                      <span className="truncate">Presupuestos</span>
                    </span>
                    {!canUseQuotes ? (
                      <Lock className="w-3.5 h-3.5 opacity-60 shrink-0" />
                    ) : (
                      <span
                        className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded ${
                          activeTab === "quotes"
                            ? "bg-white/20 text-white"
                            : "bg-[#F2EEE8] text-[#6E655F]"
                        }`}
                      >
                        {openQuotesCount}
                      </span>
                    )}
                  </button>

                  {/* 6b. PROMOCIONES */}
                  <button
                    type="button"
                    onClick={() => setActiveTab("promotions")}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "promotions"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Tag className="w-4 h-4 shrink-0" />
                      <span className="truncate">Promociones</span>
                    </span>
                    <span
                      className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded ${
                        activeTab === "promotions"
                          ? "bg-white/20 text-white"
                          : "bg-[#F2EEE8] text-[#6E655F]"
                      }`}
                    >
                      {promotions.filter((p) => p.active).length}
                    </span>
                  </button>

                  {/* 7. PEDIDOS WEB */}
                  <button
                    type="button"
                    onClick={() => setActiveTab("orders")}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "orders"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <ClipboardList className="w-4 h-4 shrink-0" />
                      <span className="truncate">Pedidos Web</span>
                    </span>
                    {!canUseWebOrders ? (
                      <Lock className="w-3.5 h-3.5 opacity-60 shrink-0" />
                    ) : pendingWebOrdersCount > 0 ? (
                      <span
                        className="px-1.5 py-0.5 rounded-full bg-[#DC2626] text-white font-mono text-[10px] font-bold tabular-nums shrink-0"
                        title={`${pendingWebOrdersCount} pedido(s) pendiente(s)`}
                      >
                        {pendingWebOrdersCount}
                      </span>
                    ) : null}
                  </button>

                  {/* 8. CATALOGO PUBLICO */}
                  <button
                    type="button"
                    onClick={() => setActiveTab("catalog")}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "catalog"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <BookOpen className="w-4 h-4 shrink-0" />
                      <span className="truncate">Catálogo Público</span>
                    </span>
                    {!canUseCatalog ? (
                      <Lock className="w-3.5 h-3.5 opacity-60 shrink-0" />
                    ) : hasAnyPublishedCatalog ? (
                      <span
                        className="w-2 h-2 rounded-full bg-[#1E6B43] shrink-0"
                        title="Catálogo publicado"
                      />
                    ) : null}
                  </button>

                  {/* 9. EMPLEADOS */}
                  <button
                    type="button"
                    onClick={() => setActiveTab("employees")}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "employees"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <UserCheck className="w-4 h-4 shrink-0" />
                      <span className="truncate">Empleados</span>
                    </span>
                    <span
                      className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded ${
                        activeTab === "employees"
                          ? "bg-white/20 text-white"
                          : "bg-[#F2EEE8] text-[#6E655F]"
                      }`}
                    >
                      {tenantEmployees.length}/{tenantEntitlement?.limite_empleados ?? 2}
                    </span>
                  </button>

                  {/* 10. EXPORTAR */}
                  <button
                    type="button"
                    onClick={() =>
                      openExportModal(
                        activeTab === "articles" &&
                          articlesSubTab === "inventory" &&
                          activeListId !== "all"
                          ? activeListId
                          : null
                      )
                    }
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "export"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Download className="w-4 h-4 shrink-0" />
                      <span className="truncate">Exportar</span>
                    </span>
                    {!canUseAdvancedReports && (
                      <Lock className="w-3.5 h-3.5 opacity-60 shrink-0" />
                    )}
                  </button>

                  {/* 11. ¿CÓMO SE USA? */}
                  <button
                    type="button"
                    onClick={() => setActiveTab("guide")}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors text-left ${
                      activeTab === "guide"
                        ? "bg-[#7A1C2E] text-white font-semibold shadow-sm"
                        : "text-[#564243] font-medium hover:bg-[#eae8e5] hover:text-[#171412]"
                    }`}
                  >
                    <BookMarked className="w-4 h-4 shrink-0" />
                    <span className="truncate">¿Cómo se usa?</span>
                  </button>

                  {/* 12. SUPER-ADMIN MASTER CONSOLE */}
                  {isSuperAdmin && (
                    <button
                      type="button"
                      onClick={() => setActiveTab("superadmin")}
                      className={`mt-1 w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-sm transition-colors text-left border ${
                        activeTab === "superadmin"
                          ? "bg-[#171412] text-white border-[#171412] font-semibold shadow-sm"
                          : "bg-[#171412]/[0.05] text-[#171412] border-[#D9D0C3] font-semibold hover:bg-[#171412]/[0.1]"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Crown className="w-4 h-4 shrink-0 text-[#D97706]" />
                        <span className="truncate">Super-Admin</span>
                      </span>
                      <span className="font-mono text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#7A1C2E] text-white shrink-0">
                        Master
                      </span>
                    </button>
                  )}
                </>
              )}
            </nav>
          </div>

          <div className="p-3 flex flex-col gap-2 bg-[#f5f3f0] border-t border-[#E6DFD5]/70">
            <div className="p-2.5 bg-[#F2EEE8] rounded-lg flex flex-col gap-1.5 text-[11px] font-mono">
              <div className="flex items-center justify-between text-[#6E655F]">
                <span className="flex items-center gap-1.5">
                  <Printer className="w-3.5 h-3.5 text-[#1E6B43]" />
                  <span>ESC/POS {posConfig.paperWidthMm}mm</span>
                </span>
                <span className="text-[#1E6B43] font-semibold">LISTO</span>
              </div>
              <div className="flex items-center justify-between text-[#6E655F]">
                <span className="flex items-center gap-1.5">
                  <Cloud className="w-3.5 h-3.5 text-[#1E6B43]" />
                  <span>Firestore</span>
                </span>
                <span
                  className={`font-semibold ${
                    syncStatus === "error" && isSuperAdmin
                      ? "text-[#B91C1C]"
                      : syncStatus === "saving"
                        ? "text-[#7A1C2E]"
                        : "text-[#1E6B43]"
                  }`}
                >
                  {syncStatus === "saving"
                    ? "GUARDANDO"
                    : syncStatus === "error" && isSuperAdmin
                      ? "ERROR"
                      : "SYNC"}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between px-2 py-0.5 text-[11px] font-mono text-[#6E655F]">
              <span>Atajo Escáner</span>
              <kbd className="px-1.5 py-0.5 bg-[#e4e2df] text-[#171412] rounded font-semibold">
                F2
              </kbd>
            </div>
          </div>
        </aside>
      )}

      <div
        className={`flex flex-col ${
          isFixedDesktopViewport
            ? "lg:h-full lg:min-h-0 lg:overflow-hidden min-h-screen"
            : "min-h-screen"
        } transition-[padding] duration-200 ease-out ${
          showAppShell && !sidebarCollapsed ? "lg:pl-64" : "lg:pl-0"
        }`}
      >
        {/* PC Desktop Fixed Top Bar (lg+ when authenticated & allowed) */}
        {showAppShell && (
          <header
            className={`hidden lg:flex fixed top-0 right-0 h-12 bg-[#fbf9f6]/95 backdrop-blur-xl z-30 px-5 items-center justify-between gap-3 border-b border-[#E6DFD5]/80 transition-[left] duration-200 ease-out ${
              sidebarCollapsed ? "left-0" : "left-64"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {sidebarCollapsed && (
                <>
                  <button
                    type="button"
                    onClick={toggleSidebarCollapsed}
                    title="Mostrar panel lateral"
                    aria-label="Mostrar panel lateral"
                    className="h-8 px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 shrink-0 transition-colors"
                  >
                    <PanelLeftOpen className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Menú</span>
                  </button>
                  <span className="font-editorial text-lg font-bold text-[#171412] shrink-0">
                    CavaScan
                  </span>
                  <span className="text-[#E6DFD5]">|</span>
                </>
              )}
              <span className="text-xs font-mono text-[#6E655F] truncate">
                {posConfig.storeTitle || "CavaScan"} ·{" "}
                <strong className="text-[#171412] font-semibold">{activeTabLabel}</strong>
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <SyncStatusIndicator
                uid={tenantUid}
                getLatestWines={getWinesSnapshot}
                syncStatus={syncStatus}
                syncMessage={syncMessage}
                isSuperAdmin={isSuperAdmin}
                syncQuotaExceeded={syncQuotaExceeded}
                upgradeUrl={FIRESTORE_UPGRADE_URL}
              />

              {!isEmployee && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowAdminSettings(true)}
                    title="Configuración del Comercio (marca, logo, ubicación y envíos)"
                    className="h-8 px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Comercio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBackups(true)}
                    title="Base de datos y respaldos"
                    className="h-8 px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-[#1E6B43]" />
                    <span>Nube</span>
                  </button>
                </>
              )}

              <div className="relative" ref={desktopHeaderMenuRef}>
                <button
                  type="button"
                  onClick={() => setHeaderMenuOpen((v) => !v)}
                  aria-expanded={headerMenuOpen}
                  aria-haspopup="menu"
                  title="Cuenta y acciones secundarias"
                  className="h-8 pl-1.5 pr-2.5 rounded-full border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center gap-1.5 transition-colors"
                >
                  {user?.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || "Usuario"}
                      referrerPolicy="no-referrer"
                      className="w-5 h-5 rounded-full border border-[#E6DFD5] object-cover shrink-0"
                    />
                  ) : (
                    <span className="w-5 h-5 rounded-full bg-[#7A1C2E] text-white flex items-center justify-center shrink-0">
                      <UserIcon className="w-3 h-3" />
                    </span>
                  )}
                  <span className="max-w-[120px] truncate">
                    {user?.displayName || user?.email?.split("@")[0] || "Cuenta"}
                  </span>
                  {isEmployee && (
                    <span className="px-1 py-0.5 rounded bg-[#7A1C2E]/10 text-[#7A1C2E] text-[9px] font-bold uppercase">
                      Emp.
                    </span>
                  )}
                  <ChevronDown className="w-3.5 h-3.5 text-[#6E655F]" />
                </button>

                {headerMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-full mt-1.5 w-60 rounded-2xl border border-[#E6DFD5] bg-white shadow-xl p-1.5 z-50 flex flex-col gap-0.5"
                  >
                    <div className="px-2.5 py-2 border-b border-[#F2EEE8] mb-0.5">
                      <p className="text-xs font-semibold text-[#171412] truncate">
                        {user?.displayName || user?.email?.split("@")[0] || "Usuario"}
                      </p>
                      <p className="text-[11px] text-[#6E655F] truncate">{user?.email}</p>
                    </div>

                    {!isEmployee && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setHeaderMenuOpen(false);
                            openExportModal(
                              activeTab === "articles" &&
                                articlesSubTab === "inventory" &&
                                activeListId !== "all"
                                ? activeListId
                                : null
                            );
                          }}
                          className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-2 transition-colors"
                        >
                          <Download className="w-3.5 h-3.5 text-[#7A1C2E]" />
                          <span>Exportar catálogo / datos</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setHeaderMenuOpen(false);
                            setShowPrinterSettings(true);
                          }}
                          className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-2 transition-colors"
                        >
                          <Printer className="w-3.5 h-3.5 text-[#7A1C2E]" />
                          <span>Configurar impresoras (QZ Tray)</span>
                        </button>
                      </>
                    )}

                    {!pwaInstalled && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void handleHeaderInstallClick()}
                        className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-2 transition-colors"
                      >
                        <MonitorDown className="w-3.5 h-3.5 text-[#7A1C2E]" />
                        <span>Instalar app</span>
                      </button>
                    )}

                    <div className="my-0.5 border-t border-[#F2EEE8]" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        void handleSignOut();
                      }}
                      className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] inline-flex items-center gap-2 transition-colors"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Cerrar sesión (Salir)</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>
        )}

        {/* Mobile / Tablet Top Bar (only when app shell is visible) */}
        {showAppShell && (
          <header className="lg:hidden sticky top-0 z-30 h-12 bg-[#FAF8F5]/95 backdrop-blur-md border-b border-[#E6DFD5]">
            <div className="max-w-7xl mx-auto h-full px-3 sm:px-5 flex items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={() =>
                  isEmployee ? setActiveTab("pos") : setActiveTab("dashboard")
                }
                className="font-editorial text-xl sm:text-2xl font-bold tracking-tight text-[#171412] whitespace-nowrap shrink-0"
              >
                CavaScan
              </button>

              <nav className="hidden md:flex flex-1 min-w-0 items-center gap-3.5 text-xs font-medium text-[#6E655F] overflow-x-auto no-scrollbar px-1">
                {isEmployee ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveTab("pos")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === "pos"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      Caja POS
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("quotes")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                        activeTab === "quotes"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      <span>Presupuestos</span>
                      {openQuotesCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-[#F2EEE8] text-[#7A1C2E] font-mono text-[10px] font-bold tabular-nums">
                          {openQuotesCount}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("orders")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                        activeTab === "orders"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      <span>Pedidos Web</span>
                      {pendingWebOrdersCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-[#DC2626] text-white font-mono text-[10px] font-bold tabular-nums">
                          {pendingWebOrdersCount}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenArticlesSection("inventory")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === "articles"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      Inventario ({activeWines.length})
                    </button>
                    {canUseArca && canViewArca && (
                      <button
                        type="button"
                        onClick={() => setActiveTab("arca")}
                        className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                          activeTab === "arca"
                            ? "border-[#7A1C2E] text-[#171412] font-semibold"
                            : "border-transparent hover:text-[#171412]"
                        }`}
                      >
                        <span>AFIP / ARCA</span>
                        {arcaContingencyCount > 0 && (
                          <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-white font-mono text-[10px] font-bold">
                            {arcaContingencyCount}
                          </span>
                        )}
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveTab("dashboard")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === "dashboard"
                          ? "border-[#7A1C2E] text-[#171412] font-semibold"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      Inicio
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("articles")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === "articles"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      Artículos ({activeWines.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("suppliers")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                        activeTab === "suppliers"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      <span>Proveedores</span>
                      {supplierAlertsSummary.totalAlertsCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13] text-[10px] font-mono tabular-nums font-bold">
                          {supplierAlertsSummary.totalAlertsCount}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("customers")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                        activeTab === "customers"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      <span>Clientes</span>
                      {customerAlertsSummary.totalAlertsCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13] text-[10px] font-mono tabular-nums font-bold">
                          {customerAlertsSummary.totalAlertsCount}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("purchases")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === "purchases"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      Compras
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("sales")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === "sales"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      Ventas
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("pos")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === "pos"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      Caja POS
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("arca")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                        activeTab === "arca"
                          ? "border-[#7A1C2E] text-[#171412] font-semibold"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      <span>AFIP / ARCA</span>
                      {arcaContingencyCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-white font-mono text-[10px] font-bold">
                          {arcaContingencyCount}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("quotes")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                        activeTab === "quotes"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      <span>Presupuestos</span>
                      {openQuotesCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-[#F2EEE8] text-[#7A1C2E] font-mono text-[10px] font-bold tabular-nums">
                          {openQuotesCount}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("promotions")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === "promotions"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      Promociones
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("orders")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                        activeTab === "orders"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      <span>Pedidos Web</span>
                      {pendingWebOrdersCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-[#DC2626] text-white font-mono text-[10px] font-bold tabular-nums">
                          {pendingWebOrdersCount}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("employees")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === "employees"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      Empleados
                    </button>
                    {isSuperAdmin && (
                      <button
                        type="button"
                        onClick={() => setActiveTab("superadmin")}
                        className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                          activeTab === "superadmin"
                            ? "border-[#171412] text-[#171412] font-semibold"
                            : "border-transparent hover:text-[#171412]"
                        }`}
                      >
                        Super-Admin
                      </button>
                    )}
                  </>
                )}
              </nav>

              <div className="flex items-center gap-1.5 shrink-0">
                <SyncStatusIndicator
                  uid={tenantUid}
                  getLatestWines={getWinesSnapshot}
                  syncStatus={syncStatus}
                  syncMessage={syncMessage}
                  isSuperAdmin={isSuperAdmin}
                  syncQuotaExceeded={syncQuotaExceeded}
                  upgradeUrl={FIRESTORE_UPGRADE_URL}
                />

                {!isEmployee && (
                  <button
                    type="button"
                    onClick={() => setShowAdminSettings(true)}
                    aria-label="Configuración del Comercio"
                    title="Configuración del Comercio"
                    className="hidden sm:inline-flex h-8 px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Comercio</span>
                  </button>
                )}

                <div className="relative" ref={mobileHeaderMenuRef}>
                  <button
                    type="button"
                    onClick={() => setHeaderMenuOpen((v) => !v)}
                    aria-expanded={headerMenuOpen}
                    aria-haspopup="menu"
                    aria-label="Más acciones y cuenta"
                    className="h-8 px-2.5 rounded-full border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center gap-1 shrink-0 transition-colors"
                  >
                    <MoreVertical className="w-3.5 h-3.5 text-[#6E655F]" />
                    <span className="hidden sm:inline">Más</span>
                  </button>

                  {headerMenuOpen && (
                    <div
                      role="menu"
                      className="absolute right-0 top-full mt-1.5 w-56 rounded-2xl border border-[#E6DFD5] bg-white shadow-xl p-1.5 z-50 flex flex-col gap-0.5"
                    >
                      <div className="px-2.5 py-2 border-b border-[#F2EEE8] mb-0.5">
                        <p className="text-xs font-semibold text-[#171412] truncate">
                          {user?.displayName || user?.email?.split("@")[0] || "Sesión activa"}
                        </p>
                        <p className="text-[11px] text-[#6E655F] truncate">
                          {user?.email}
                          {isEmployee ? " · Empleado" : ""}
                        </p>
                      </div>

                      {!isEmployee && (
                        <>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setHeaderMenuOpen(false);
                              openExportModal(
                                activeTab === "articles" &&
                                  articlesSubTab === "inventory" &&
                                  activeListId !== "all"
                                  ? activeListId
                                  : null
                              );
                            }}
                            className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-2 transition-colors"
                          >
                            <Download className="w-3.5 h-3.5 text-[#7A1C2E]" />
                            <span>Exportar</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setHeaderMenuOpen(false);
                              setShowAdminSettings(true);
                            }}
                            className="sm:hidden w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-2 transition-colors"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5 text-[#7A1C2E]" />
                            <span>Comercio</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setHeaderMenuOpen(false);
                              setShowBackups(true);
                            }}
                            className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-2 transition-colors"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 text-[#1E6B43]" />
                            <span>Nube y respaldos</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setHeaderMenuOpen(false);
                              setShowPrinterSettings(true);
                            }}
                            className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-2 transition-colors"
                          >
                            <Printer className="w-3.5 h-3.5 text-[#7A1C2E]" />
                            <span>Configurar impresoras</span>
                          </button>
                        </>
                      )}

                      {!pwaInstalled && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleHeaderInstallClick()}
                          className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-2 transition-colors"
                        >
                          <MonitorDown className="w-3.5 h-3.5 text-[#7A1C2E]" />
                          <span>Instalar app</span>
                        </button>
                      )}

                      <div className="my-0.5 border-t border-[#F2EEE8]" />

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setHeaderMenuOpen(false);
                          void handleSignOut();
                        }}
                        className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] inline-flex items-center gap-2 transition-colors"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Salir</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </header>
        )}

      {/* Main Content Viewport */}
      <main
        className={`flex-1 w-full mx-auto px-3 sm:px-5 ${
          showAppShell
            ? isFixedDesktopViewport
              ? `py-3 pb-20 md:pb-6 lg:pt-[58px] lg:pb-2.5 lg:min-h-0 lg:overflow-hidden lg:flex lg:flex-col ${
                  sidebarCollapsed
                    ? "lg:px-6 max-w-[1920px]"
                    : "lg:px-5 max-w-[1720px]"
                }`
              : `py-3 pb-20 md:pb-8 ${
                  sidebarCollapsed
                    ? "lg:pt-16 lg:px-7 max-w-[1920px]"
                    : "lg:pt-16 lg:px-6 max-w-[1720px]"
                }`
            : "py-5 pb-24 md:pb-10 max-w-7xl"
        }`}
      >
        {!authReady || (user && !tenantSessionReady) ? (
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 flex items-center justify-center gap-3 text-sm text-[#6E655F]">
            <RefreshCw className="w-4 h-4 animate-spin text-[#7A1C2E]" />
            <span>Verificando sesión, permisos y licencia en Firestore...</span>
          </div>
        ) : !tenantAccess.allowed ? (
          tenantAccess.reason === "employee_paused" ? (
            <div className="max-w-xl mx-auto my-10 bg-white border-2 border-[#FECACA] rounded-2xl p-7 sm:p-9 shadow-sm flex flex-col gap-5">
              <div className="w-12 h-12 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] flex items-center justify-center">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <div className="flex flex-col gap-2">
                <span className="text-[11px] font-mono uppercase tracking-widest text-[#B91C1C] font-bold">
                  Acceso de empleado pausado
                </span>
                <h1 className="text-2xl font-bold text-[#171412]">
                  Acceso temporalmente restringido
                </h1>
                <p className="text-sm text-[#6E655F] leading-relaxed">
                  {tenantAccess.message}
                </p>
              </div>
              <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3.5 text-xs text-[#6E655F] flex flex-col gap-1">
                <span>
                  Usuario conectado: <strong className="text-[#171412]">{user?.email}</strong>
                </span>
                {tenantEntitlement && (
                  <span>
                    Comercio:{" "}
                    <strong className="text-[#171412]">{tenantEntitlement.storeName}</strong>
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="min-h-[44px] px-4 rounded-xl bg-[#171412] text-white text-xs font-semibold hover:bg-[#3A3531] inline-flex items-center gap-2"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Cerrar sesión</span>
                </button>
              </div>
            </div>
          ) : (
            <div
              className={`max-w-xl mx-auto my-10 bg-white rounded-2xl p-7 sm:p-9 shadow-sm flex flex-col gap-5 ${
                tenantAccess.reason === "pending"
                  ? "border border-[#E6DFD5]"
                  : "border-2 border-[#FECACA]"
              }`}
            >
              <div
                className={`w-12 h-12 rounded-xl flex items-center justify-center ${
                  tenantAccess.reason === "pending"
                    ? "bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13]"
                    : "bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C]"
                }`}
              >
                {tenantAccess.reason === "pending" ? (
                  <Lock className="w-6 h-6" />
                ) : (
                  <ShieldAlert className="w-6 h-6" />
                )}
              </div>
              <div className="flex flex-col gap-2">
                <span
                  className={`text-[11px] font-mono uppercase tracking-widest font-bold ${
                    tenantAccess.reason === "pending" ? "text-[#9A5B13]" : "text-[#B91C1C]"
                  }`}
                >
                  {tenantAccess.reason === "expired"
                    ? "Licencia vencida"
                    : tenantAccess.reason === "suspended"
                      ? "Cuenta suspendida"
                      : "Aprobación requerida"}
                </span>
                <h1 className="text-2xl font-bold text-[#171412]">
                  {tenantAccess.reason === "expired"
                    ? "Tu abono mensual venció"
                    : tenantAccess.reason === "suspended"
                      ? "Cuenta temporalmente suspendida"
                      : "Cuenta pendiente de aprobación"}
                </h1>
                <p className="text-sm text-[#6E655F] leading-relaxed">
                  {tenantAccess.message}
                </p>
              </div>

              <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3.5 text-xs text-[#6E655F] flex flex-col gap-1">
                <span>
                  Usuario conectado: <strong className="text-[#171412]">{user?.email}</strong>
                </span>
                {tenantEntitlement?.storeName && (
                  <span>
                    Comercio registrado:{" "}
                    <strong className="text-[#171412]">{tenantEntitlement.storeName}</strong> · Plan{" "}
                    <strong className="uppercase">{tenantEntitlement.planId}</strong>
                  </span>
                )}
                {tenantEntitlement?.expiresAt && (
                  <span>
                    Vencimiento actual:{" "}
                    <strong className="font-mono text-[#171412]">{tenantEntitlement.expiresAt}</strong>
                  </span>
                )}
              </div>

              {/* Datos Bancarios para Transferencia */}
              <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-4 flex flex-col gap-2.5 text-xs">
                <div className="flex items-center gap-2 text-[#171412] font-semibold">
                  <Landmark className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                  <span>Datos para abonar por transferencia bancaria</span>
                </div>
                {globalConfig.bankTransferCbu || globalConfig.bankTransferAlias ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[#171412]">
                    {globalConfig.bankTransferBank && (
                      <div className="bg-white border border-[#E6DFD5] rounded-lg px-3 py-2">
                        <span className="text-[10px] text-[#6E655F] block">Banco / Billetera</span>
                        <span className="font-medium">{globalConfig.bankTransferBank}</span>
                      </div>
                    )}
                    {globalConfig.bankTransferHolder && (
                      <div className="bg-white border border-[#E6DFD5] rounded-lg px-3 py-2">
                        <span className="text-[10px] text-[#6E655F] block">Titular</span>
                        <span className="font-medium">{globalConfig.bankTransferHolder}</span>
                      </div>
                    )}
                    {globalConfig.bankTransferCuit && (
                      <div className="bg-white border border-[#E6DFD5] rounded-lg px-3 py-2">
                        <span className="text-[10px] text-[#6E655F] block">CUIT / CUIL</span>
                        <span className="font-mono font-medium">{globalConfig.bankTransferCuit}</span>
                      </div>
                    )}
                    {globalConfig.bankTransferAlias && (
                      <div className="bg-white border border-[#E6DFD5] rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[10px] text-[#6E655F] block">Alias</span>
                          <span className="font-mono font-semibold truncate block">
                            {globalConfig.bankTransferAlias}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopyBankDetail("alias", globalConfig.bankTransferAlias || "")
                          }
                          className="min-h-[30px] px-2 rounded-md border border-[#E6DFD5] text-[11px] font-medium hover:bg-[#FAF8F5] inline-flex items-center gap-1 shrink-0"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedBankKey === "alias" ? "Copiado" : "Copiar"}</span>
                        </button>
                      </div>
                    )}
                    {globalConfig.bankTransferCbu && (
                      <div className="sm:col-span-2 bg-white border border-[#E6DFD5] rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[10px] text-[#6E655F] block">CBU / CVU</span>
                          <span className="font-mono font-semibold break-all">
                            {globalConfig.bankTransferCbu}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopyBankDetail("cbu", globalConfig.bankTransferCbu || "")
                          }
                          className="min-h-[30px] px-2 rounded-md border border-[#E6DFD5] text-[11px] font-medium hover:bg-[#FAF8F5] inline-flex items-center gap-1 shrink-0"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedBankKey === "cbu" ? "Copiado" : "Copiar"}</span>
                        </button>
                      </div>
                    )}
                    {globalConfig.bankTransferWhatsapp && (
                      <div className="sm:col-span-2 text-[11px] text-[#6E655F]">
                        WhatsApp para comprobantes:{" "}
                        <strong className="text-[#171412] font-mono">
                          {globalConfig.bankTransferWhatsapp}
                        </strong>
                      </div>
                    )}
                    {globalConfig.bankTransferInstructions && (
                      <div className="sm:col-span-2 text-[11px] text-[#6E655F] leading-relaxed">
                        {globalConfig.bankTransferInstructions}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-[11px] text-[#6E655F] leading-relaxed">
                    Enviá tu solicitud debajo y el administrador te compartirá los datos bancarios por WhatsApp para acreditar la transferencia.
                  </p>
                )}
              </div>

              {pendingReqSent ? (
                <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] p-4 text-xs text-[#1E6B43] flex flex-col gap-2">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Aviso de transferencia enviado correctamente. En cuanto el administrador verifique la acreditación, tu cuenta quedará activa por 30 días.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingReqSent(false)}
                    className="self-start text-[11px] font-semibold underline hover:no-underline"
                  >
                    Enviar otro comprobante / actualizar datos
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setPendingReqError(null);
                    setPendingReqSending(true);
                    try {
                      await createPlanRequest({
                        planId: pendingReqPlanId,
                        storeName:
                          pendingReqStoreName.trim() ||
                          tenantEntitlement?.storeName ||
                          user?.displayName ||
                          "Mi Comercio",
                        contactEmail: user?.email || "",
                        whatsapp: pendingReqWhatsapp,
                        paymentGateway: "transferencia",
                        transferSenderName: pendingReqSenderName.trim(),
                        transferReference: pendingReqTransferRef.trim(),
                        applicantUid: user?.uid || "",
                        notes:
                          tenantAccess.reason === "expired"
                            ? "Renovación por transferencia desde licencia vencida"
                            : tenantAccess.reason === "suspended"
                              ? "Reactivación por transferencia desde cuenta suspendida"
                              : "Solicitud de activación por transferencia desde cuenta pendiente",
                      });
                      setPendingReqSent(true);
                    } catch (err) {
                      setPendingReqError(
                        err instanceof Error
                          ? err.message
                          : "No se pudo enviar la solicitud. Intentá nuevamente."
                      );
                    } finally {
                      setPendingReqSending(false);
                    }
                  }}
                  className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-4 flex flex-col gap-3"
                >
                  <p className="text-xs font-semibold text-[#171412]">
                    {tenantAccess.reason === "expired" || tenantAccess.reason === "suspended"
                      ? "Informar transferencia para renovar / reactivar"
                      : "Informar transferencia o solicitar activación"}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={pendingReqStoreName || tenantEntitlement?.storeName || ""}
                      onChange={(e) => setPendingReqStoreName(e.target.value)}
                      placeholder="Nombre de tu comercio"
                      className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                      required
                    />
                    <select
                      value={pendingReqPlanId}
                      onChange={(e) =>
                        setPendingReqPlanId(e.target.value as Exclude<SaasPlanId, "trial">)
                      }
                      className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                    >
                      {SAAS_PLANS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (${p.monthlyPriceArs.toLocaleString("es-AR")}/mes)
                        </option>
                      ))}
                    </select>
                    <input
                      type="tel"
                      value={pendingReqWhatsapp}
                      onChange={(e) => setPendingReqWhatsapp(e.target.value)}
                      placeholder="WhatsApp (ej. 11 2345 6789)"
                      className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                      required
                    />
                    <input
                      type="text"
                      value={pendingReqSenderName}
                      onChange={(e) => setPendingReqSenderName(e.target.value)}
                      placeholder="Titular que transfiere (opcional)"
                      className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                    />
                    <input
                      type="text"
                      value={pendingReqTransferRef}
                      onChange={(e) => setPendingReqTransferRef(e.target.value)}
                      placeholder="N° de operación / comprobante (opcional)"
                      className="sm:col-span-2 min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                    />
                  </div>
                  {pendingReqError && (
                    <p className="text-xs text-[#B91C1C] font-medium">{pendingReqError}</p>
                  )}
                  <button
                    type="submit"
                    disabled={pendingReqSending}
                    className="min-h-[44px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] disabled:opacity-60 inline-flex items-center justify-center gap-2"
                  >
                    <span>
                      {pendingReqSending
                        ? "Enviando aviso..."
                        : tenantAccess.reason === "expired"
                          ? "Informar transferencia de renovación"
                          : "Informar transferencia para activación"}
                    </span>
                  </button>
                </form>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="min-h-[44px] px-4 rounded-xl bg-[#171412] text-white text-xs font-semibold hover:bg-[#3A3531] inline-flex items-center gap-2"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Cerrar sesión</span>
                </button>
              </div>
            </div>
          )
        ) : (
          <>
            {user && !user.emailVerified && (
              <div className="mb-4 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E]">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 text-[#D97706]" />
                  <span>
                    Tu correo aún no está verificado. Verificalo para proponer artículos a la Base Global y operar con seguridad.
                    {verificationNotice && (
                      <strong className="ml-1.5 text-[#065F46]">{verificationNotice}</strong>
                    )}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={verificationSending}
                  onClick={() => {
                    setVerificationSending(true);
                    setVerificationNotice(null);
                    void resendCurrentUserVerification()
                      .then(() => {
                        setVerificationNotice("Correo de verificación reenviado.");
                      })
                      .catch(() => {
                        setVerificationNotice("No se pudo reenviar en este momento.");
                      })
                      .finally(() => setVerificationSending(false));
                  }}
                  className="min-h-[32px] px-3 rounded-lg bg-[#92400E] hover:bg-[#78350F] text-white text-[11px] font-semibold shrink-0 disabled:opacity-50"
                >
                  {verificationSending ? "Enviando..." : "Reenviar correo de verificación"}
                </button>
              </div>
            )}

            {/* 0. PANEL PRINCIPAL / INICIO */}
            {!isEmployee && activeTab === "dashboard" && (
              <DashboardView
                tenantUid={tenantUid || "default"}
                storeTitle={
                  publishedCatalog?.storeName ||
                  posConfig.storeTitle ||
                  tenantEntitlement?.storeName ||
                  "Mi Comercio"
                }
                userDisplayName={
                  user?.displayName || user?.email?.split("@")[0] || "Comercio"
                }
                isEmployee={isEmployee}
                canUsePos={canUsePos}
                canUseInventory={canUseInventory}
                canUsePurchases={canUsePurchases}
                canUseSuppliers={canUseSuppliers}
                canUseCustomers={canUseCustomers}
                canUseWebOrders={canUseWebOrders}
                canUseCatalog={canUseCatalog}
                canUseAdvancedReports={canUseAdvancedReports}
                canViewCost={canViewCost}
                wines={activeWines}
                posSales={posSales}
                arcaInvoices={arcaInvoices}
                ledgerMode={effectiveLedgerMode}
                activeShift={activeCashShift}
                activeArcaShift={activeArcaCashShift}
                purchases={purchases}
                webOrders={webOrders}
                promotions={promotions}
                publishedCatalog={publishedCatalog}
                posConfig={posConfig}
                supplierAlertsSummary={supplierAlertsSummary}
                customerAlertsSummary={customerAlertsSummary}
                onNavigate={(tab: AppTab, options?: DashboardNavigateOptions) => {
                  setActiveTab(tab);
                  if (options?.articlesSubTab) {
                    setArticlesSubTab(
                      options.articlesSubTab === "global_catalog" && isGlobalCatalogDisabled
                        ? "inventory"
                        : options.articlesSubTab
                    );
                  }
                  if (options?.suppliersSubTab) setSuppliersSubTab(options.suppliersSubTab);
                  if (options?.customersSubTab) setCustomersSubTab(options.customersSubTab);
                  if (options?.purchasesSubTab) setPurchasesSubTab(options.purchasesSubTab);
                  if (
                    tab === "articles" ||
                    tab === "suppliers" ||
                    tab === "customers" ||
                    tab === "purchases"
                  ) {
                    setExpandedSidebarGroup(tab);
                  }
                }}
                onOpenExport={() => openExportModal(null)}
                onTriggerSystemPrint={handleTriggerSystemPrint}
                disablePhotoPurchaseImport={isPhotoPurchaseImportDisabled}
                lowStockThreshold={lowStockThreshold}
              />
            )}

            {/* 1b. STOCKS (CONTROL DE STOCK) */}
            {activeTab === "stocks" && (
              canUseInventory ? (
                <StocksView
                  wines={activeWines}
                  lowStockThreshold={lowStockThreshold}
                  onChangeLowStockThreshold={handleChangeLowStockThreshold}
                  onApplyStockUpdates={handleApplyStockUpdates}
                  onOpenWineDetail={
                    isEmployee ? undefined : (wine) => setSelectedWineState({ wine })
                  }
                />
              ) : (
                renderBlockedModuleMessage("Control de Stock")
              )
            )}

            {/* 1. ARTICULOS */}
            {activeTab === "articles" && (
              canUseInventory ? (
              <div
                className={
                  isManualArticleFixedViewport || isInventoryFixedViewport
                    ? "lg:flex-1 lg:min-h-0 flex flex-col gap-2.5"
                    : "flex flex-col gap-4"
                }
              >
                {isEmployee ? (
                  <div className="shrink-0 bg-white border border-[#E6DFD5] rounded-2xl px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#171412] inline-flex items-center gap-2">
                      <ListChecks className="w-4 h-4 text-[#7A1C2E]" />
                      <span>Inventario de productos ({activeWines.length})</span>
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-[#FAF8F5] border border-[#E6DFD5] text-[#6E655F] font-medium">
                      Solo lectura (Empleado)
                    </span>
                  </div>
                ) : !(
                  articlesSubTab === "import_file" &&
                  (listImport.phase === "configure_pdf" ||
                    listImport.phase === "extracting" ||
                    listImport.phase === "review" ||
                    listImport.phase === "importing")
                ) ? (
                  <div className="shrink-0 bg-white border border-[#E6DFD5] rounded-2xl p-2 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleOpenArticlesSection("manual")}
                      className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                        articlesSubTab === "manual"
                          ? "bg-[#7A1C2E] text-white"
                          : "text-[#564243] hover:bg-[#FAF8F5]"
                      }`}
                    >
                      <PackagePlus className="w-3.5 h-3.5" />
                      <span>Agregar manual</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenArticlesSection("scanner")}
                      className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                        articlesSubTab === "scanner"
                          ? "bg-[#7A1C2E] text-white"
                          : "text-[#564243] hover:bg-[#FAF8F5]"
                      }`}
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>Escanear / Lotes</span>
                    </button>
                    {!isPdfArticleImportDisabled && (
                      <button
                        type="button"
                        onClick={() => handleOpenArticlesSection("import_file")}
                        className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                          articlesSubTab === "import_file"
                            ? "bg-[#7A1C2E] text-white"
                            : "text-[#564243] hover:bg-[#FAF8F5]"
                        }`}
                      >
                        <FileUp className="w-3.5 h-3.5" />
                        <span>Importar de otra App</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleOpenArticlesSection("inventory")}
                      className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                        articlesSubTab === "inventory"
                          ? "bg-[#7A1C2E] text-white"
                          : "text-[#564243] hover:bg-[#FAF8F5]"
                      }`}
                    >
                      <ListChecks className="w-3.5 h-3.5" />
                      <span>Inventario ({activeWines.length})</span>
                    </button>
                    {!isGlobalCatalogDisabled && (
                      <button
                        type="button"
                        onClick={() => handleOpenArticlesSection("global_catalog")}
                        className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                          articlesSubTab === "global_catalog"
                            ? "bg-[#7A1C2E] text-white"
                            : "text-[#564243] hover:bg-[#FAF8F5]"
                        }`}
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>Base Global</span>
                      </button>
                    )}

                    {articlesSubTab === "manual" && (
                      <div className="ml-auto flex flex-wrap items-center gap-1.5">
                        {!isGlobalCatalogDisabled && (
                          <button
                            type="button"
                            disabled={manualGlobalAutocompleteBusy}
                            onClick={() =>
                              setManualGlobalAutocompleteTick((prev) => prev + 1)
                            }
                            className="min-h-[34px] px-3 rounded-xl border border-[#7A1C2E]/30 bg-[#7A1C2E]/[0.06] text-xs font-semibold text-[#7A1C2E] hover:bg-[#7A1C2E]/10 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                          >
                            {manualGlobalAutocompleteBusy ? (
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Globe className="w-3.5 h-3.5" />
                            )}
                            <span>Autocompletar desde Base Global</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleOpenInventoryTab}
                          className="min-h-[34px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
                        >
                          Ver inventario ({activeWines.length})
                        </button>
                      </div>
                    )}
                  </div>
                ) : null}

                {!isEmployee && articlesSubTab === "manual" && (
                  <ManualArticleView
                    wines={activeWines}
                    suppliers={suppliers}
                    userUid={userUid}
                    isSuperAdmin={isSuperAdmin}
                    disableGlobalCatalog={isGlobalCatalogDisabled}
                    globalAutocompleteRequestTick={manualGlobalAutocompleteTick}
                    onAutocompletingGlobalChange={setManualGlobalAutocompleteBusy}
                    onCreateWine={handleCreateManualWine}
                    onOpenWineDetail={(wine) => setSelectedWineState({ wine })}
                    onGoToInventory={handleOpenInventoryTab}
                  />
                )}

                {!isEmployee && articlesSubTab === "scanner" && (
                  <CameraScanner
                    wines={activeWines}
                    captureMode={captureMode}
                    onCaptureModeChange={(mode) => {
                      setRateLimitBanner(null);
                      setCaptureMode(mode);
                    }}
                    rateLimitBanner={rateLimitBanner}
                    onClearRateLimitBanner={() => setRateLimitBanner(null)}
                    jobs={backgroundJobs}
                    jobStats={backgroundStats}
                    onEnqueueCapture={enqueueCapture}
                    onResolveDuplicateJob={(jobId, decision) => {
                      setExplicitDuplicateJobId((prev) =>
                        prev === jobId ? null : prev
                      );
                      void resolveDuplicateJob(jobId, decision);
                    }}
                    onReviewDuplicateJob={handleReviewDuplicateJob}
                    onResolveGlobalJob={(jobId, decision) => {
                      setExplicitDuplicateJobId((prev) =>
                        prev === jobId ? null : prev
                      );
                      void resolveGlobalJob(jobId, decision);
                    }}
                    onReviewGlobalJob={handleReviewDuplicateJob}
                    onRetryJob={retryJob}
                    onManualLoadJob={handleManualLoadFromJob}
                    onDismissJob={dismissJob}
                    onClearFinishedJobs={clearFinishedJobs}
                    onSelectWine={(wine) => setSelectedWineState({ wine })}
                    onGoToInventory={handleOpenInventoryTab}
                    onOpenListImport={isPdfArticleImportDisabled ? undefined : openListImportModal}
                    aiQuota={aiQuotaInfo}
                  />
                )}

                {!isEmployee && articlesSubTab === "import_file" && !isPdfArticleImportDisabled && (
                  <Suspense
                    fallback={
                      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 text-center text-xs text-[#6E655F]">
                        Cargando importador masivo...
                      </div>
                    }
                  >
                    <ImportFromOtherAppView
                      phase={listImport.phase}
                      fileName={listImport.fileName}
                      pendingPdfConfig={listImport.pendingPdfConfig}
                      lastPdfSession={listImport.lastPdfSession}
                      extractProgress={listImport.extractProgress}
                      bulkProgress={listImport.bulkProgress}
                      diagnostics={listImport.diagnostics}
                      errorMessage={listImport.errorMessage}
                      partialWarning={listImport.partialWarning}
                      canRetry={listImport.canRetry}
                      items={listImport.items}
                      stats={listImport.stats}
                      importWithPrices={listImport.importWithPrices}
                      onChangeImportWithPrices={listImport.setImportWithPrices}
                      priceImportMode={listImport.priceImportMode}
                      onChangePriceImportMode={listImport.setPriceImportMode}
                      retailMarginPct={listImport.retailMarginPct}
                      onChangeRetailMarginPct={listImport.setRetailMarginPct}
                      searchMissingImages={listImport.searchMissingImages}
                      onChangeSearchMissingImages={listImport.setSearchMissingImages}
                      enrichMissingPrices={listImport.enrichMissingPrices}
                      onChangeEnrichMissingPrices={listImport.setEnrichMissingPrices}
                      useLocalGlobalMatch={listImport.useLocalGlobalMatch}
                      onChangeUseLocalGlobalMatch={listImport.setUseLocalGlobalMatch}
                      replaceExistingImages={listImport.replaceExistingImages}
                      onChangeReplaceExistingImages={listImport.setReplaceExistingImages}
                      duplicateMode={listImport.duplicateMode}
                      onChangeDuplicateMode={listImport.setDuplicateMode}
                      ivaAdjustmentMode={listImport.ivaAdjustmentMode}
                      onChangeIvaAdjustmentMode={listImport.setIvaAdjustmentMode}
                      autoResumingQueue={listImport.autoResumingQueue}
                      existingWines={wines}
                      onStartFile={(file, opts) => {
                        if (
                          tenantUid &&
                          !isEmployee &&
                          tenantAccess.allowed &&
                          winesRef.current.length > 0 &&
                          (typeof navigator === "undefined" || navigator.onLine)
                        ) {
                          void createCloudBackupSnapshot(
                            tenantUid,
                            winesRef.current,
                            customListsRef.current,
                            "auto"
                          ).catch(() => undefined);
                        }
                        void listImport.processFile(file, opts);
                      }}
                      onUpdateExtractedItem={listImport.updateExtractedItem}
                      onToggleSelect={listImport.toggleItemSelected}
                      onSelectNonDuplicates={listImport.selectAllNonDuplicates}
                      onSelectDuplicatesForUpdate={listImport.selectDuplicatesForUpdate}
                      onSelectAll={listImport.selectAllItems}
                      onDeselectAll={listImport.deselectAllItems}
                      onConfirmSelected={() => {
                        void listImport.confirmImportSelected();
                      }}
                      onCancelImport={listImport.cancelImport}
                      onReset={listImport.resetImport}
                      onRetry={() => {
                        void listImport.retryLastImport();
                      }}
                      onConfirmPdfRange={(startPage, endPage, useTextFast) => {
                        void listImport.confirmPdfRangeExtraction(startPage, endPage, useTextFast);
                      }}
                      onProcessNextPdfBatch={() => {
                        void listImport.processNextPdfBatch();
                      }}
                      onDownloadTemplate={downloadMultiCategoryImportTemplate}
                      onExportSkippedCsv={exportSkippedImportRowsCsv}
                      onGoToInventory={handleOpenInventoryTab}
                      aiFallbackRunning={listImport.aiFallbackRunning}
                      onRunAiFallback={() => {
                        void listImport.runAiFallbackForUnresolved();
                      }}
                      pausedCheckpoint={listImport.pausedCheckpoint}
                      onResumePausedImport={() => {
                        void listImport.resumePausedImport();
                      }}
                      onDismissPausedCheckpoint={listImport.dismissPausedCheckpoint}
                      aiQuota={aiQuotaInfo}
                      maxNewProductsAllowed={
                        isSuperAdmin || !tenantEntitlement
                          ? undefined
                          : Math.max(0, tenantEntitlement.limite_productos - wines.length)
                      }
                    />
                  </Suspense>
                )}

                {!isEmployee && articlesSubTab === "global_catalog" && !isGlobalCatalogDisabled && (
                  <GlobalCatalogView
                    wines={activeWines}
                    userUid={userUid}
                    onImportWines={handleImportFromGlobalCatalog}
                    onGoToPendingPricing={(ids) => {
                      setPendingPricingFocusIds(ids);
                      setPendingWizardOpenToken((t) => t + 1);
                      setArticlesSubTab("inventory");
                    }}
                  />
                )}

                {(isEmployee || articlesSubTab === "inventory") && (
                  <InventoryView
                    wines={wines}
                    suppliers={suppliers}
                    promotions={promotions}
                    customLists={customLists}
                    activeListId={activeListId}
                    onSelectActiveList={(nextId) => {
                      pendingResetToAllRef.current = false;
                      setActiveListId(nextId);
                    }}
                    onCreateWineList={handleCreateWineList}
                    onUpdateWineListMetadata={handleUpdateWineListMetadata}
                    onSetWineListProducts={handleSetWineListProducts}
                    onAddWinesToList={handleAddWinesToList}
                    onRemoveWineFromList={handleRemoveWineFromList}
                    onDeleteWineList={handleDeleteWineList}
                    onExportList={(listId) => openExportModal(listId)}
                    onOpenBackups={() => setShowBackups(true)}
                    publishedCatalog={publishedCatalog}
                    onOpenPublishCatalog={(initialListId) => {
                      setPublishCatalogInitialListId(initialListId || activeListId);
                      setPublishCatalogTargetId(undefined);
                      setShowPublishCatalog(true);
                    }}
                    onOpenAdminSettings={() => setShowAdminSettings(true)}
                    loading={loading}
                    backgroundJobs={backgroundJobs}
                    backgroundStats={backgroundStats}
                    onResolveDuplicateJob={(jobId, decision) => {
                      setExplicitDuplicateJobId((prev) =>
                        prev === jobId ? null : prev
                      );
                      void resolveDuplicateJob(jobId, decision);
                    }}
                    onReviewDuplicateJob={handleReviewDuplicateJob}
                    onResolveGlobalJob={(jobId, decision) => {
                      setExplicitDuplicateJobId((prev) =>
                        prev === jobId ? null : prev
                      );
                      void resolveGlobalJob(jobId, decision);
                    }}
                    onReviewGlobalJob={handleReviewDuplicateJob}
                    onRetryJob={retryJob}
                    onRetryAllErrorJobs={retryAllErrorJobs}
                    onManualLoadJob={handleManualLoadFromJob}
                    onDismissJob={dismissJob}
                    onClearFinishedJobs={clearFinishedJobs}
                    onUpdateWine={handleUpdateWine}
                    onBatchUpdatePrices={handleBatchUpdateWinePrices}
                    onDeleteWine={handleDeleteWine}
                    onSelectWine={(wine, options) => {
                      if (isEmployee) return;
                      setSelectedWineState({
                        wine,
                        autoSearchImages: options?.openImagePicker,
                      });
                    }}
                    onGoToScanner={() => handleOpenArticlesSection("scanner")}
                    onOpenListImport={isPdfArticleImportDisabled ? undefined : openListImportModal}
                    onOpenGlobalCatalog={
                      isGlobalCatalogDisabled
                        ? undefined
                        : () => handleOpenArticlesSection("global_catalog")
                    }
                    listImportStatus={{
                      isRunning: listImport.stats.isRunning,
                      done: listImport.stats.done,
                      total: listImport.stats.total,
                      fileName: listImport.fileName,
                    }}
                    readOnlyEmployee={isEmployee}
                    operatorName={
                      tenantSession?.employeeRecord?.displayName ||
                      user?.displayName ||
                      user?.email ||
                      "Operador"
                    }
                    pendingPricingFocusIds={pendingPricingFocusIds}
                    onClearPendingPricingFocus={() => setPendingPricingFocusIds([])}
                    openPendingWizardToken={pendingWizardOpenToken}
                  />
                )}
              </div>
              ) : (
                renderBlockedModuleMessage("Módulo de Artículos e Inventario")
              )
            )}

            <Suspense
              fallback={
                <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 flex items-center justify-center gap-3 text-sm text-[#6E655F]">
                  <RefreshCw className="w-4 h-4 animate-spin text-[#7A1C2E]" />
                  <span>Cargando módulo...</span>
                </div>
              }
            >
            {/* 2. PROVEEDORES */}
            {!isEmployee && activeTab === "suppliers" && (
              canUseSuppliers ? (
                <SuppliersView
                  activeSubTab={suppliersSubTab}
                  onChangeSubTab={setSuppliersSubTab}
                  suppliers={suppliers}
                  wines={activeWines}
                  purchases={purchases}
                  supplierPayments={supplierPayments}
                  preselectedPaymentTarget={preselectedPaymentTarget}
                  onClearPreselectedPaymentTarget={() => setPreselectedPaymentTarget(null)}
                  onSaveSupplier={handleSaveSupplier}
                  onDeleteSupplier={handleDeleteSupplier}
                  onCreateSupplierPayment={handleCreateSupplierPayment}
                  onUpdateSupplierPaymentCheck={handleUpdateSupplierPaymentCheck}
                  onDeleteSupplierPayment={handleDeleteSupplierPayment}
                  onOpenPurchaseControlForSupplier={(supId) => {
                    setPurchaseControlSupplierFilter(supId);
                    setActiveTab("purchases");
                    setPurchasesSubTab("control");
                    setExpandedSidebarGroup("purchases");
                  }}
                  onOpenNewPurchaseForSupplier={(supId) => {
                    setEditingPurchase(null);
                    setPreselectedPurchaseSupplierId(supId);
                    setActiveTab("purchases");
                    setPurchasesSubTab("register");
                    setExpandedSidebarGroup("purchases");
                  }}
                  alertConfig={erpAlertConfig}
                  onSaveAlertConfig={isEmployee ? undefined : handleSaveErpAlertConfig}
                />
              ) : (
                renderBlockedModuleMessage("Módulo de Proveedores")
              )
            )}

            {/* 3. CLIENTES */}
            {!isEmployee && activeTab === "customers" && (
              canUseCustomers ? (
                <CustomersView
                  activeSubTab={customersSubTab}
                  onChangeSubTab={setCustomersSubTab}
                  customers={customers}
                  debtMovements={customerDebtMovements}
                  posSales={posSales}
                  creditNotes={creditNotes}
                  onSaveCustomer={handleSaveCustomer}
                  onDeleteCustomer={handleDeleteCustomer}
                  onCreateDebtMovement={handleCreateCustomerDebtMovement}
                  onUpdateDebtCheckStatus={handleUpdateCustomerDebtCheck}
                  onDeleteDebtMovement={handleDeleteCustomerDebtMovement}
                  onCreateCreditNote={handleCreateCreditNote}
                  onPrintCreditNote={handleTriggerCreditNotePrint}
                  alertConfig={erpAlertConfig}
                  onSaveAlertConfig={isEmployee ? undefined : handleSaveErpAlertConfig}
                />
              ) : (
                renderBlockedModuleMessage("Módulo de Clientes y Cuenta Corriente")
              )
            )}

            {/* 4. COMPRAS */}
            {!isEmployee && activeTab === "purchases" && (
              canUsePurchases ? (
                <PurchasesView
                  activeSubTab={purchasesSubTab}
                  onChangeSubTab={setPurchasesSubTab}
                  suppliers={suppliers}
                  wines={activeWines}
                  purchases={purchases}
                  editingPurchase={editingPurchase}
                  preselectedSupplierId={preselectedPurchaseSupplierId}
                  controlSupplierFilter={purchaseControlSupplierFilter}
                  onChangeControlSupplierFilter={setPurchaseControlSupplierFilter}
                  onClearEditingPurchase={() => setEditingPurchase(null)}
                  onStartEditPurchase={(purchase) => setEditingPurchase(purchase)}
                  onSavePurchase={handleSavePurchase}
                  onDeletePurchase={handleDeletePurchase}
                  onQuickCreateSupplier={handleSaveSupplier}
                  onCreateWinesFromInvoice={handleCreateWinesFromInvoice}
                  onGoToPayPurchase={(supId, purchaseId) => {
                    setPreselectedPurchaseSupplierId(supId);
                    setPreselectedPaymentTarget({ supplierId: supId, purchaseId });
                    setActiveTab("suppliers");
                    setSuppliersSubTab("payments");
                    setExpandedSidebarGroup("suppliers");
                  }}
                  onGoToManualArticle={() => handleOpenArticlesSection("manual")}
                  pendingPurchaseIds={getPendingEntityIdsByPrefix(
                    syncQueueState?.ops ?? [],
                    ["save_purchase"]
                  )}
                  disablePhotoPurchaseImport={isPhotoPurchaseImportDisabled}
                  disableGlobalCatalog={isGlobalCatalogDisabled}
                  onQuickCreateFromGlobalCatalog={
                    isEmployee ? undefined : handleQuickCreateFromGlobalCatalog
                  }
                  aiQuota={aiQuotaInfo}
                />
              ) : (
                renderBlockedModuleMessage("Módulo de Órdenes de Compra")
              )
            )}

            {/* 5. VENTAS */}
            {!isEmployee && activeTab === "sales" && (
              canUsePos ? (
                <SalesView
                  wines={activeWines}
                  sales={posSales}
                  arcaInvoices={arcaInvoices}
                  arcaConfig={arcaConfig}
                  ledgerMode={effectiveLedgerMode}
                  ticketTemplate={posConfig}
                  onUpdateSale={handleUpdatePosSale}
                  onDeleteSale={handleDeletePosSale}
                  onVoidSale={handleVoidPosSale}
                  onTriggerSystemPrint={handleTriggerSystemPrint}
                  onGoToPos={() => setActiveTab("pos")}
                  onGoToArca={() => setActiveTab("arca")}
                  tenantUid={tenantUid || userUid || "local"}
                  operatorName={
                    tenantSession?.employeeRecord?.displayName ||
                    user?.displayName ||
                    user?.email ||
                    "Cajero"
                  }
                  activeCashShift={activeCashShift ?? activeArcaCashShift}
                  cashShiftsHistory={closedCashShifts.length > 0 ? closedCashShifts : closedArcaCashShifts}
                  activeArcaCashShift={activeArcaCashShift ?? activeCashShift}
                  arcaCashShiftsHistory={closedArcaCashShifts.length > 0 ? closedArcaCashShifts : closedCashShifts}
                  canDeleteShiftHistory={!isEmployee}
                  onOpenCashShift={handleOpenCashShift}
                  onRecordCashMovement={handleRecordCashMovement}
                  onCloseCashShift={handleCloseCashShift}
                  onDeleteCashShift={handleDeleteCashShift}
                  onOpenArcaCashShift={handleOpenArcaCashShift}
                  onRecordArcaCashMovement={handleRecordArcaCashMovement}
                  onCloseArcaCashShift={handleCloseArcaCashShift}
                  onDeleteArcaCashShift={handleDeleteArcaCashShift}
                />
              ) : (
                <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 text-center flex flex-col items-center gap-3">
                  <Lock className="w-8 h-8 text-[#7A1C2E]" />
                  <h2 className="text-lg font-bold text-[#171412]">
                    Módulo de Ventas / Caja POS desactivado
                  </h2>
                  <p className="text-sm text-[#6E655F] max-w-md">
                    Tu plan o configuración actual no tiene habilitado el módulo de Ventas y Caja POS. Contactá al administrador de la plataforma para activarlo.
                  </p>
                </div>
              )
            )}

            {/* 6. CAJA / POS */}
            {activeTab === "pos" && (
              canUsePos ? (
                <PosView
                  wines={activeWines}
                  sales={posSales}
                  arcaInvoices={arcaInvoices}
                  arcaConfig={arcaConfig}
                  arcaContingencyCount={arcaContingencyCount}
                  canUseArca={canUseArca}
                  canIssueArca={canIssueArca}
                  ledgerMode={effectiveLedgerMode}
                  isMobileViewport={isMobileViewport}
                  customers={customers}
                  promotions={promotions}
                  ticketTemplate={posConfig}
                  savingTemplate={savingPosConfig}
                  onSaveTicketTemplate={handleSavePosConfig}
                  onCompleteSale={handleCompletePosSale}
                  onArcaInvoiceAuthorized={handleArcaInvoiceAuthorized}
                  onQueueArcaContingency={handleQueueArcaContingency}
                  onGoToArcaConfig={() => setActiveTab("arca")}
                  onTriggerSystemPrint={handleTriggerSystemPrint}
                  onOpenPrinterSettings={() => setShowPrinterSettings(true)}
                  onOpenWineDetail={
                    isEmployee ? undefined : (wine) => setSelectedWineState({ wine })
                  }
                  onGoToSales={isEmployee ? undefined : () => setActiveTab("sales")}
                  pendingWebOrder={pendingWebOrderForPos}
                  onClearPendingWebOrder={() => setPendingWebOrderForPos(null)}
                  onWebOrderBilled={handleWebOrderBilled}
                  pendingQuote={pendingQuoteForPos}
                  onClearPendingQuote={() => setPendingQuoteForPos(null)}
                  onQuoteBilled={handleQuoteBilled}
                  tenantUid={tenantUid || userUid || "local"}
                  operatorUid={userUid || ""}
                  operatorRole={
                    isSuperAdmin ? "superadmin" : isEmployee ? "employee" : "owner"
                  }
                  operatorName={
                    tenantSession?.employeeRecord?.displayName ||
                    user?.displayName ||
                    user?.email ||
                    "Cajero"
                  }
                  activeCashShift={activeCashShift ?? activeArcaCashShift}
                  cashShiftsHistory={closedCashShifts.length > 0 ? closedCashShifts : closedArcaCashShifts}
                  activeArcaCashShift={activeArcaCashShift ?? activeCashShift}
                  arcaCashShiftsHistory={closedArcaCashShifts.length > 0 ? closedArcaCashShifts : closedCashShifts}
                  canDeleteShiftHistory={!isEmployee}
                  onOpenCashShift={handleOpenCashShift}
                  onRecordCashMovement={handleRecordCashMovement}
                  onCloseCashShift={handleCloseCashShift}
                  onDeleteCashShift={handleDeleteCashShift}
                  onOpenArcaCashShift={handleOpenArcaCashShift}
                  onRecordArcaCashMovement={handleRecordArcaCashMovement}
                  onCloseArcaCashShift={handleCloseArcaCashShift}
                  onDeleteArcaCashShift={handleDeleteArcaCashShift}
                  disableGlobalCatalog={isGlobalCatalogDisabled}
                  onQuickCreateFromGlobalCatalog={
                    isEmployee ? undefined : handleQuickCreateFromGlobalCatalog
                  }
                />
              ) : (
                <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 text-center flex flex-col items-center gap-3">
                  <Lock className="w-8 h-8 text-[#7A1C2E]" />
                  <h2 className="text-lg font-bold text-[#171412]">
                    Módulo Caja POS desactivado
                  </h2>
                  <p className="text-sm text-[#6E655F] max-w-md">
                    El módulo de Caja / Punto de Venta se encuentra desactivado para este comercio.
                  </p>
                </div>
              )
            )}

            {/* 6a. PRESUPUESTOS */}
            {activeTab === "quotes" && (
              canUseQuotes ? (
                <QuotesView
                  quotes={quotes}
                  wines={activeWines}
                  customers={customers}
                  promotions={promotions}
                  ticketTemplate={posConfig}
                  canDelete={!isEmployee}
                  operatorName={
                    tenantSession?.employeeRecord?.displayName ||
                    user?.displayName ||
                    user?.email ||
                    "Operador"
                  }
                  onSaveQuote={handleSaveQuote}
                  onDeleteQuote={handleDeleteQuote}
                  onSendToPos={handleSendQuoteToPos}
                  onPrintA4={handleTriggerQuoteA4Print}
                  onPrintThermal80mm={handlePrintQuoteThermal80mm}
                  onSaveCustomer={handleSaveCustomer}
                />
              ) : (
                renderBlockedModuleMessage("Módulo de Presupuestos")
              )
            )}

            {/* 6b. PROMOCIONES Y COMBOS */}
            {!isEmployee && activeTab === "promotions" && (
              canUsePos || canUseInventory || canUseCatalog ? (
                <PromotionsView
                  wines={activeWines}
                  promotions={promotions}
                  canUseCatalog={canUseCatalog}
                  initialDraftRequest={promoDraftIntent}
                  onConsumeDraftRequest={() => setPromoDraftIntent(null)}
                  onSavePromotion={handleSavePromotion}
                  onDeletePromotion={handleDeletePromotion}
                  onSyncPromotionsToCatalog={handleSyncPromotionsToCatalog}
                />
              ) : (
                renderBlockedModuleMessage("Módulo de Promociones y Combos")
              )
            )}

            {/* 6c. ARCA / AFIP FISCAL INVOICING */}
            {activeTab === "arca" && (
              canUseArca && canViewArca ? (
                <ArcaFiscalView
                  uid={tenantUid || userUid || ""}
                  userEmail={user?.email || ""}
                  actorRole={isSuperAdmin ? "superadmin" : isEmployee ? "employee" : "owner"}
                  actorName={
                    tenantSession?.employeeRecord?.displayName ||
                    user?.displayName ||
                    "Usuario"
                  }
                  wines={activeWines}
                  arcaInvoices={arcaInvoices}
                  arcaContingencyList={arcaContingencyList}
                  ticketTemplate={posConfig}
                  activeArcaCashShift={activeArcaCashShift ?? activeCashShift}
                  arcaCashShiftsHistory={closedArcaCashShifts.length > 0 ? closedArcaCashShifts : closedCashShifts}
                  canConfigure={canConfigureArca && !isEmployee}
                  canCreditNote={canCreditNoteArca}
                  canCashShift={canCashShiftArca}
                  canDeleteShiftHistory={!isEmployee}
                  onRetryContingency={handleRetryArcaContingency}
                  onFlushAllContingency={handleFlushAllArcaContingency}
                  onDiscardContingency={handleDiscardArcaContingency}
                  onCreditNoteCommitted={handleArcaCreditNoteCommitted}
                  onOpenArcaCashShift={handleOpenArcaCashShift}
                  onRecordArcaCashMovement={handleRecordArcaCashMovement}
                  onCloseArcaCashShift={handleCloseArcaCashShift}
                  onDeleteArcaCashShift={handleDeleteArcaCashShift}
                />
              ) : (
                renderBlockedModuleMessage("Facturación Electrónica AFIP / ARCA")
              )
            )}

            {/* 7. PEDIDOS WEB */}
            {activeTab === "orders" && (
              canUseWebOrders ? (
                <WebOrdersView
                  orders={webOrders}
                  wines={activeWines}
                  soundMuted={soundMuted}
                  onToggleSoundMute={handleToggleSoundMuted}
                  onConfirmOrder={handleConfirmWebOrder}
                  onSendToPos={handleSendWebOrderToPos}
                  onCancelOrder={handleCancelWebOrder}
                  onUpdateOrderStatus={handleUpdateOrderStatus}
                />
              ) : (
                <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 text-center flex flex-col items-center gap-3">
                  <Lock className="w-8 h-8 text-[#7A1C2E]" />
                  <h2 className="text-lg font-bold text-[#171412]">
                    Módulo de Pedidos Web desactivado
                  </h2>
                  <p className="text-sm text-[#6E655F] max-w-md">
                    Tu plan actual no incluye la recepción de Pedidos Web en tiempo real. Pasate a Plan Comercio o Plan Full para habilitarlo.
                  </p>
                </div>
              )
            )}

            {/* 8. CATALOGO PUBLICO */}
            {!isEmployee && activeTab === "catalog" && (
              canUseCatalog ? (
                <CatalogHubView
                  wines={activeWines}
                  customLists={customLists}
                  publishedCatalogs={publishedCatalogs}
                  onOpenPublishCatalog={(initialListId, targetCatalogId) => {
                    setPublishCatalogInitialListId(initialListId || activeListId);
                    setPublishCatalogTargetId(targetCatalogId);
                    setShowPublishCatalog(true);
                  }}
                  onOpenAdminSettings={() => setShowAdminSettings(true)}
                  onSaveCatalogSettings={handleSaveAdminSettings}
                  onSaveShippingZones={handleSaveShippingZones}
                  onToggleCatalogPublished={handleToggleCatalogPublished}
                  onCreateSecondaryCatalog={handleCreateSecondaryCatalog}
                  onDeleteSecondaryCatalog={handleDeleteSecondaryCatalog}
                />
              ) : (
                <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 text-center flex flex-col items-center gap-3">
                  <Lock className="w-8 h-8 text-[#7A1C2E]" />
                  <h2 className="text-lg font-bold text-[#171412]">
                    Módulo de Catálogo Online desactivado
                  </h2>
                  <p className="text-sm text-[#6E655F] max-w-md">
                    El módulo de Catálogo Público Online está desactivado en la licencia de este comercio.
                  </p>
                </div>
              )
            )}

            {/* 9. EMPLEADOS */}
            {!isEmployee && activeTab === "employees" && tenantUid && user && (
              canUseEmployees ? (
                <EmployeesView
                  ownerUid={tenantUid}
                  ownerEmail={user.email || ""}
                  ownerStoreName={
                    publishedCatalog?.storeName ||
                    posConfig.storeTitle ||
                    user.displayName ||
                    "Mi Comercio"
                  }
                  tenant={tenantEntitlement}
                  employees={tenantEmployees}
                  isSuperAdmin={isSuperAdmin}
                  actorUid={userUid || tenantUid}
                  actorEmail={user.email || ""}
                  actorRole={isSuperAdmin ? "superadmin" : "owner"}
                />
              ) : (
                renderBlockedModuleMessage("Módulo de Empleados")
              )
            )}

            {/* 10. EXPORTAR */}
            {!isEmployee && activeTab === "export" && (
              canUseAdvancedReports ? (
                <ExportView
                  wines={activeWines}
                  customLists={customLists}
                  initialListId={exportInitialListId}
                  onBackToInventory={handleOpenInventoryTab}
                />
              ) : (
                <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 text-center flex flex-col items-center gap-3">
                  <Lock className="w-8 h-8 text-[#7A1C2E]" />
                  <h2 className="text-lg font-bold text-[#171412]">
                    Módulo de Reportes y Exportación Avanzada desactivado
                  </h2>
                  <p className="text-sm text-[#6E655F] max-w-md">
                    Este módulo está incluido en el Plan Full o puede habilitarse desde el Panel Super-Administrador.
                  </p>
                </div>
              )
            )}

            {/* 11. ¿CÓMO SE USA? */}
            {!isEmployee && activeTab === "guide" && (
              <HowToUseView
                onNavigate={(tab, options) => {
                  setActiveTab(tab);
                  if (options?.articlesSubTab) {
                    setArticlesSubTab(
                      options.articlesSubTab === "global_catalog" && isGlobalCatalogDisabled
                        ? "inventory"
                        : options.articlesSubTab
                    );
                  }
                  if (options?.suppliersSubTab) setSuppliersSubTab(options.suppliersSubTab);
                  if (options?.customersSubTab) setCustomersSubTab(options.customersSubTab);
                  if (options?.purchasesSubTab) setPurchasesSubTab(options.purchasesSubTab);
                }}
              />
            )}

            {/* 12. SUPER-ADMIN CONSOLE */}
            {isSuperAdmin && activeTab === "superadmin" && user && (
              <SuperAdminView
                currentUserEmail={user.email || ""}
                isSuperAdminClaim={isSuperAdmin}
              />
            )}
            </Suspense>
          </>
        )}
      </main>
      </div>

      {/* Mobile Fixed Thumb-Zone Navigation Bar */}
      {showAppShell && (
        <nav
          aria-label="Navegación principal móvil"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#E6DFD5] pb-safe"
        >
          {isEmployee ? (
            <div
              className={`grid items-center h-15 ${
                canUseArca && canViewArca ? "grid-cols-6" : "grid-cols-5"
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveTab("pos")}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
                  activeTab === "pos" ? "text-[#7A1C2E]" : "text-[#6E655F]"
                }`}
              >
                <Receipt className="w-5 h-5" />
                <span className="text-[10px] font-semibold whitespace-nowrap">
                  Caja POS
                </span>
              </button>

              {canUseArca && canViewArca && (
                <button
                  type="button"
                  onClick={() => setActiveTab("arca")}
                  className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
                    activeTab === "arca" ? "text-[#7A1C2E]" : "text-[#6E655F]"
                  }`}
                >
                  <ShieldCheck className="w-5 h-5" />
                  {arcaContingencyCount > 0 && (
                    <span className="absolute top-1.5 right-3 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white font-mono text-[9px] font-bold flex items-center justify-center tabular-nums">
                      {arcaContingencyCount}
                    </span>
                  )}
                  <span className="text-[10px] font-semibold whitespace-nowrap">
                    AFIP
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveTab("quotes")}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
                  activeTab === "quotes" ? "text-[#7A1C2E]" : "text-[#6E655F]"
                }`}
              >
                <FileText className="w-5 h-5" />
                {openQuotesCount > 0 && (
                  <span className="absolute top-1.5 right-4 min-w-[16px] h-4 px-1 rounded-full bg-[#7A1C2E] text-white font-mono text-[9px] font-bold flex items-center justify-center tabular-nums">
                    {openQuotesCount}
                  </span>
                )}
                <span className="text-[10px] font-medium whitespace-nowrap">
                  Presup.
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("orders")}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
                  activeTab === "orders" ? "text-[#7A1C2E]" : "text-[#6E655F]"
                }`}
              >
                <ClipboardList className="w-5 h-5" />
                {pendingWebOrdersCount > 0 && (
                  <span className="absolute top-1.5 right-4 min-w-[16px] h-4 px-1 rounded-full bg-[#DC2626] text-white font-mono text-[9px] font-bold flex items-center justify-center tabular-nums">
                    {pendingWebOrdersCount}
                  </span>
                )}
                <span className="text-[10px] font-medium whitespace-nowrap">
                  Pedidos Web
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleOpenArticlesSection("inventory")}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
                  activeTab === "articles" ? "text-[#7A1C2E]" : "text-[#6E655F]"
                }`}
              >
                <ListChecks className="w-5 h-5" />
                <span className="text-[10px] font-medium whitespace-nowrap">
                  Inv.
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("stocks")}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
                  activeTab === "stocks" ? "text-[#7A1C2E]" : "text-[#6E655F]"
                }`}
              >
                <Boxes className="w-5 h-5" />
                {stockAlertCount > 0 && (
                  <span className="absolute top-1.5 right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white font-mono text-[9px] font-bold flex items-center justify-center tabular-nums">
                    {stockAlertCount}
                  </span>
                )}
                <span className="text-[10px] font-medium whitespace-nowrap">
                  Stocks
                </span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-5 items-center h-15">
              <button
                type="button"
                onClick={() => setActiveTab("dashboard")}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
                  activeTab === "dashboard" ? "text-[#7A1C2E]" : "text-[#6E655F]"
                }`}
              >
                <Home className="w-5 h-5" />
                <span className="text-[10px] font-semibold whitespace-nowrap">
                  Inicio
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("articles")}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
                  activeTab === "articles" ? "text-[#7A1C2E]" : "text-[#6E655F]"
                }`}
              >
                <Package className="w-5 h-5" />
                <span className="text-[10px] font-medium whitespace-nowrap">
                  Artículos
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("pos")}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
                  activeTab === "pos" ? "text-[#7A1C2E]" : "text-[#6E655F]"
                }`}
              >
                <Receipt className="w-5 h-5" />
                <span className="text-[10px] font-semibold whitespace-nowrap">
                  Caja POS
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("sales")}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
                  activeTab === "sales" ? "text-[#7A1C2E]" : "text-[#6E655F]"
                }`}
              >
                <TrendingUp className="w-5 h-5" />
                <span className="text-[10px] font-medium whitespace-nowrap">
                  Ventas
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowMobileModulesDrawer(true)}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
                  activeTab === "arca" ||
                  activeTab === "stocks" ||
                  activeTab === "purchases" ||
                  activeTab === "suppliers" ||
                  activeTab === "customers" ||
                  activeTab === "quotes" ||
                  activeTab === "promotions" ||
                  activeTab === "orders" ||
                  activeTab === "catalog" ||
                  activeTab === "employees" ||
                  activeTab === "superadmin" ||
                  activeTab === "export" ||
                  activeTab === "guide"
                    ? "text-[#7A1C2E]"
                    : "text-[#6E655F]"
                }`}
              >
                <LayoutGrid className="w-5 h-5" />
                {(pendingWebOrdersCount > 0 || arcaContingencyCount > 0) && (
                  <span
                    className={`absolute top-1.5 right-3.5 min-w-[16px] h-4 px-1 rounded-full text-white font-mono text-[9px] font-bold flex items-center justify-center tabular-nums ${
                      arcaContingencyCount > 0 && pendingWebOrdersCount === 0
                        ? "bg-amber-500"
                        : "bg-[#DC2626]"
                    }`}
                  >
                    {pendingWebOrdersCount + arcaContingencyCount}
                  </span>
                )}
                <span className="text-[10px] font-medium whitespace-nowrap">
                  Módulos
                </span>
              </button>
            </div>
          )}
        </nav>
      )}

      {/* Mobile Full Modules Drawer (Owner / Super-Admin only) */}
      {showAppShell && !isEmployee && showMobileModulesDrawer && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end justify-center md:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#FAF8F5] w-full max-h-[85vh] rounded-t-2xl border-t border-[#E6DFD5] p-5 overflow-y-auto flex flex-col gap-3">
            <div className="flex items-center justify-between border-b border-[#E6DFD5] pb-3">
              <span className="text-sm font-bold text-[#171412]">
                Todos los módulos
              </span>
              <button
                type="button"
                onClick={() => setShowMobileModulesDrawer(false)}
                className="p-1.5 rounded-lg text-[#6E655F]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setActiveTab("arca");
                  setShowMobileModulesDrawer(false);
                }}
                className="col-span-2 p-3 rounded-xl border border-emerald-300 bg-emerald-50 text-left font-semibold flex items-center justify-between text-emerald-950"
              >
                <span className="inline-flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Facturación AFIP / ARCA (Datos y CAE)</span>
                </span>
                {arcaContingencyCount > 0 ? (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white font-mono text-[10px] font-bold tabular-nums">
                    {arcaContingencyCount} pend.
                  </span>
                ) : (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-200/80 text-emerald-900">
                    Fiscal
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("purchases");
                  setPurchasesSubTab("register");
                  setShowMobileModulesDrawer(false);
                }}
                className="p-3 rounded-xl border border-[#E6DFD5] bg-white text-left font-semibold flex items-center gap-2 text-[#171412]"
              >
                <ShoppingBag className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                <span>Compras</span>
              </button>
              {!isPhotoPurchaseImportDisabled && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("purchases");
                    setPurchasesSubTab("scan_invoice");
                    setShowMobileModulesDrawer(false);
                  }}
                  className="p-3 rounded-xl border border-[#E6DFD5] bg-white text-left font-semibold flex items-center gap-2 text-[#171412]"
                >
                  <Camera className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                  <span>Escanear factura</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveTab("quotes");
                  setShowMobileModulesDrawer(false);
                }}
                className="col-span-2 p-3 rounded-xl border border-[#7A1C2E]/30 bg-[#7A1C2E]/[0.06] text-left font-semibold flex items-center justify-between text-[#171412]"
              >
                <span className="inline-flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Presupuestos</span>
                </span>
                <span className="font-mono text-[11px] font-bold text-[#7A1C2E] tabular-nums">
                  {openQuotesCount} abiertos
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("promotions");
                  setShowMobileModulesDrawer(false);
                }}
                className="col-span-2 p-3 rounded-xl border border-[#1E6B43]/30 bg-[#1E6B43]/[0.06] text-left font-semibold flex items-center justify-between text-[#171412]"
              >
                <span className="inline-flex items-center gap-2">
                  <Tag className="w-4 h-4 text-[#1E6B43]" />
                  <span>Promociones y Combos</span>
                </span>
                <span className="font-mono text-[11px] font-bold text-[#1E6B43] tabular-nums">
                  {promotions.filter((p) => p.active).length} activas
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("orders");
                  setShowMobileModulesDrawer(false);
                }}
                className="col-span-2 p-3 rounded-xl border border-[#7A1C2E]/35 bg-[#7A1C2E]/[0.06] text-left font-semibold flex items-center justify-between text-[#171412]"
              >
                <span className="inline-flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Pedidos Web</span>
                </span>
                {pendingWebOrdersCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#DC2626] text-white font-mono text-[11px] font-bold tabular-nums">
                    {pendingWebOrdersCount} pend.
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  handleOpenArticlesSection("manual");
                  setShowMobileModulesDrawer(false);
                }}
                className="p-3 rounded-xl border border-[#E6DFD5] bg-white text-left font-semibold"
              >
                Artículos · Manual
              </button>
              <button
                type="button"
                onClick={() => {
                  handleOpenArticlesSection("inventory");
                  setShowMobileModulesDrawer(false);
                }}
                className="p-3 rounded-xl border border-[#E6DFD5] bg-white text-left font-semibold"
              >
                Artículos · Inventario
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("stocks");
                  setShowMobileModulesDrawer(false);
                }}
                className="col-span-2 p-3 rounded-xl border border-[#7A1C2E]/30 bg-[#7A1C2E]/[0.06] text-left font-semibold flex items-center justify-between text-[#171412]"
              >
                <span className="inline-flex items-center gap-2">
                  <Boxes className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Stocks (Control de Stock)</span>
                </span>
                {stockAlertCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white font-mono text-[11px] font-bold tabular-nums">
                    {stockAlertCount} alerta(s)
                  </span>
                )}
              </button>
              {!isEmployee && !isGlobalCatalogDisabled && (
                <button
                  type="button"
                  onClick={() => {
                    handleOpenArticlesSection("global_catalog");
                    setShowMobileModulesDrawer(false);
                  }}
                  className="p-3 rounded-xl border border-[#E6DFD5] bg-white text-left font-semibold"
                >
                  Artículos · Base Global
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveTab("suppliers");
                  setSuppliersSubTab("list");
                  setShowMobileModulesDrawer(false);
                }}
                className="p-3 rounded-xl border border-[#E6DFD5] bg-white text-left font-semibold"
              >
                Proveedores
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("suppliers");
                  setSuppliersSubTab("debts");
                  setShowMobileModulesDrawer(false);
                }}
                className="p-3 rounded-xl border border-[#E6DFD5] bg-white text-left font-semibold"
              >
                Deudas Proveedores
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("customers");
                  setCustomersSubTab("list");
                  setShowMobileModulesDrawer(false);
                }}
                className="p-3 rounded-xl border border-[#E6DFD5] bg-white text-left font-semibold"
              >
                Clientes
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("customers");
                  setCustomersSubTab("debts");
                  setShowMobileModulesDrawer(false);
                }}
                className="p-3 rounded-xl border border-[#E6DFD5] bg-white text-left font-semibold"
              >
                Deuda de Clientes
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("customers");
                  setCustomersSubTab("credit_notes");
                  setShowMobileModulesDrawer(false);
                }}
                className="p-3 rounded-xl border border-[#E6DFD5] bg-white text-left font-semibold"
              >
                Notas de Crédito
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("catalog");
                  setShowMobileModulesDrawer(false);
                }}
                className="p-3 rounded-xl border border-[#E6DFD5] bg-white text-left font-semibold"
              >
                Catálogo Público
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("employees");
                  setShowMobileModulesDrawer(false);
                }}
                className="p-3 rounded-xl border border-[#E6DFD5] bg-white text-left font-semibold"
              >
                Empleados ({tenantEmployees.length}/{tenantEntitlement?.limite_empleados ?? 2})
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowMobileModulesDrawer(false);
                  openExportModal(null);
                }}
                className="col-span-2 p-3 rounded-xl bg-[#7A1C2E] text-white text-left font-semibold"
              >
                Exportar
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("guide");
                  setShowMobileModulesDrawer(false);
                }}
                className="col-span-2 p-3 rounded-xl border border-[#E6DFD5] bg-white text-left font-semibold flex items-center gap-2 text-[#171412]"
              >
                <BookMarked className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                <span>¿Cómo se usa? (Guía paso a paso)</span>
              </button>
              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("superadmin");
                    setShowMobileModulesDrawer(false);
                  }}
                  className="col-span-2 p-3 rounded-xl bg-[#171412] text-white text-left font-semibold flex items-center justify-between"
                >
                  <span className="inline-flex items-center gap-2">
                    <Crown className="w-4 h-4 text-[#D97706]" />
                    <span>Panel Super-Administrador</span>
                  </span>
                  <span className="text-[10px] font-mono uppercase">Master</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Wine Detail / Edit Modal (Owner only) */}
      {showAppShell && !isEmployee && selectedWineState && (
        <WineDetailModal
          wine={selectedWineState.wine}
          suppliers={suppliers}
          promotions={promotions}
          autoSearchImages={Boolean(selectedWineState.autoSearchImages)}
          isNewDraft={Boolean(selectedWineState.sourceErrorJobId)}
          disableGlobalCatalog={isGlobalCatalogDisabled}
          onClose={() => setSelectedWineState(null)}
          onSave={(savedWine) => {
            if (selectedWineState.sourceErrorJobId) {
              handleWineScanned(savedWine, false);
              dismissJob(selectedWineState.sourceErrorJobId);
            } else {
              handleUpdateWine(savedWine);
            }
          }}
          onDelete={(id) => {
            if (selectedWineState.sourceErrorJobId) {
              dismissJob(selectedWineState.sourceErrorJobId);
            } else {
              handleDeleteWine(id);
            }
          }}
          onCreateIndependentVariant={handleCreateManualWine}
          onOpenPromoBuilderFromWine={handleOpenPromoBuilderFromWine}
        />
      )}

      {/* Cloud Backups & Safe Restore Modal (Owner only) */}
      {showAppShell && !isEmployee && showBackups && tenantUid && user && (
        <BackupRecoveryModal
          uid={tenantUid}
          userEmail={user.email || ""}
          wines={wines}
          lists={customLists}
          pendingSyncCount={syncQueueState?.pendingCount ?? 0}
          actorUid={userUid || tenantUid}
          actorRole={isSuperAdmin ? "superadmin" : "owner"}
          onClose={() => setShowBackups(false)}
        />
      )}

      {/* Publish Public Catalog Modal (Owner only) */}
      {showAppShell && !isEmployee && showPublishCatalog && canUseCatalog && user && (
        <PublishCatalogModal
          wines={activeWines}
          customLists={customLists}
          initialListId={publishCatalogInitialListId}
          initialCatalogId={publishCatalogTargetId}
          secondaryCatalogId={tenantUid ? getSecondaryCatalogIdForOwner(tenantUid) : undefined}
          publishedCatalogs={publishedCatalogs}
          publishedCatalog={publishedCatalog}
          onPublish={handlePublishPublicCatalog}
          onOpenAdminSettings={() => setShowAdminSettings(true)}
          onClose={() => {
            setPublishCatalogTargetId(undefined);
            setShowPublishCatalog(false);
          }}
        />
      )}

      {/* Owner Admin Settings Modal (Owner only) */}
      {showAppShell && !isEmployee && showAdminSettings && user && (
        <AdminSettingsModal
          publishedCatalog={publishedCatalog}
          publishedCatalogs={publishedCatalogs}
          arcaConfig={arcaConfig}
          globalCatalogEnabled={!tenantEntitlement?.disableGlobalCatalog}
          globalCatalogLockedBySuperAdmin={Boolean(globalConfig.disableGlobalCatalogGlobal)}
          compartirEnGlobal={tenantEntitlement?.compartirEnGlobal !== false}
          localProductCount={wines.length}
          pendingSyncCount={syncQueueState?.pendingCount ?? 0}
          onSaveSettings={handleSaveAdminSettings}
          onOpenPublishCatalog={(targetCatId) => {
            setPublishCatalogInitialListId(activeListId);
            setPublishCatalogTargetId(targetCatId);
            setShowPublishCatalog(true);
          }}
          onOpenCatalogDesigner={() => {
            setShowAdminSettings(false);
            setActiveTab("catalog");
          }}
          onOpenArcaSettings={() => {
            setShowAdminSettings(false);
            setActiveTab("arca");
          }}
          onOpenMigrationModal={() => {
            setShowAdminSettings(false);
            setShowTenantMigration(true);
          }}
          onClose={() => setShowAdminSettings(false)}
        />
      )}

      {showAppShell && showPrinterSettings && (
        <PrinterSettingsModal
          open={showPrinterSettings}
          onClose={() => setShowPrinterSettings(false)}
          ticketTemplate={posConfig}
          onSaveTicketTemplate={handleSavePosConfig}
          arcaConfig={arcaConfig}
        />
      )}

      {/* Tenant Dry-Run & Idempotent Migration Modal (Owner only) */}
      {showAppShell && !isEmployee && showTenantMigration && tenantUid && user && (
        <TenantMigrationModal
          tenantUid={tenantUid}
          ownerEmail={user.email || ""}
          displayName={user.displayName || publishedCatalog?.storeName || "Comercio"}
          tenant={tenantEntitlement}
          onClose={() => setShowTenantMigration(false)}
        />
      )}

      {/* Import List (Excel / PDF / Image) Modal (Owner only) */}
      {showAppShell && !isEmployee && showListImport && !isPdfArticleImportDisabled && (
        <ListImportModal
          phase={listImport.phase}
          fileName={listImport.fileName}
          pendingPdfConfig={listImport.pendingPdfConfig}
          lastPdfSession={listImport.lastPdfSession}
          extractProgress={listImport.extractProgress}
          bulkProgress={listImport.bulkProgress}
          diagnostics={listImport.diagnostics}
          errorMessage={listImport.errorMessage}
          partialWarning={listImport.partialWarning}
          canRetry={listImport.canRetry}
          items={listImport.items}
          stats={listImport.stats}
          importWithPrices={listImport.importWithPrices}
          onChangeImportWithPrices={listImport.setImportWithPrices}
          priceImportMode={listImport.priceImportMode}
          onChangePriceImportMode={listImport.setPriceImportMode}
          retailMarginPct={listImport.retailMarginPct}
          onChangeRetailMarginPct={listImport.setRetailMarginPct}
          searchMissingImages={listImport.searchMissingImages}
          onChangeSearchMissingImages={listImport.setSearchMissingImages}
          enrichMissingPrices={listImport.enrichMissingPrices}
          onChangeEnrichMissingPrices={listImport.setEnrichMissingPrices}
          useLocalGlobalMatch={listImport.useLocalGlobalMatch}
          onChangeUseLocalGlobalMatch={listImport.setUseLocalGlobalMatch}
          replaceExistingImages={listImport.replaceExistingImages}
          onChangeReplaceExistingImages={listImport.setReplaceExistingImages}
          duplicateMode={listImport.duplicateMode}
          onChangeDuplicateMode={listImport.setDuplicateMode}
          ivaAdjustmentMode={listImport.ivaAdjustmentMode}
          onChangeIvaAdjustmentMode={listImport.setIvaAdjustmentMode}
          autoResumingQueue={listImport.autoResumingQueue}
          existingWines={wines}
          onStartFile={(file, opts) => {
            if (
              tenantUid &&
              !isEmployee &&
              tenantAccess.allowed &&
              winesRef.current.length > 0 &&
              (typeof navigator === "undefined" || navigator.onLine)
            ) {
              void createCloudBackupSnapshot(
                tenantUid,
                winesRef.current,
                customListsRef.current,
                "auto"
              ).catch(() => undefined);
            }
            void listImport.processFile(file, opts);
          }}
          onConfirmPdfRange={(startPage, endPage, useTextFast) => {
            void listImport.confirmPdfRangeExtraction(startPage, endPage, useTextFast);
          }}
          onProcessNextPdfBatch={() => {
            void listImport.processNextPdfBatch();
          }}
          onDownloadTemplate={downloadMultiCategoryImportTemplate}
          onExportSkippedCsv={exportSkippedImportRowsCsv}
          onToggleSelect={listImport.toggleItemSelected}
          onUpdateExtractedItem={listImport.updateExtractedItem}
          onSelectNonDuplicates={listImport.selectAllNonDuplicates}
          onSelectDuplicatesForUpdate={listImport.selectDuplicatesForUpdate}
          onSelectAll={listImport.selectAllItems}
          onDeselectAll={listImport.deselectAllItems}
          onConfirmSelected={() => {
            void listImport.confirmImportSelected();
          }}
          onCancelImport={listImport.cancelImport}
          onReset={listImport.resetImport}
          onRetry={() => {
            void listImport.retryLastImport();
          }}
          onClose={() => {
            setShowListImport(false);
            if (listImport.phase === "error") {
              listImport.resetImport();
            }
          }}
          onGoToInventory={() => {
            setShowListImport(false);
            setActiveListId("all");
            setActiveTab("articles");
            setArticlesSubTab("inventory");
            setExpandedSidebarGroup("articles");
          }}
          aiFallbackRunning={listImport.aiFallbackRunning}
          onRunAiFallback={() => {
            void listImport.runAiFallbackForUnresolved();
          }}
          pausedCheckpoint={listImport.pausedCheckpoint}
          onResumePausedImport={() => {
            void listImport.resumePausedImport();
          }}
          onDismissPausedCheckpoint={listImport.dismissPausedCheckpoint}
          aiQuota={aiQuotaInfo}
          maxNewProductsAllowed={
            isSuperAdmin || !tenantEntitlement
              ? undefined
              : Math.max(0, tenantEntitlement.limite_productos - wines.length)
          }
        />
      )}

      {showAppShell && !isEmployee && activeDuplicateJob && (
        <DuplicateConfirmModal
          job={activeDuplicateJob}
          pendingCount={confirmDuplicateJobs.length}
          onAddSeparate={() => {
            const jobId = activeDuplicateJob.id;
            setExplicitDuplicateJobId((prev) => (prev === jobId ? null : prev));
            void resolveDuplicateJob(jobId, "add_new");
          }}
          onMergeExisting={() => {
            const jobId = activeDuplicateJob.id;
            setExplicitDuplicateJobId((prev) => (prev === jobId ? null : prev));
            void resolveDuplicateJob(jobId, "merge_existing");
          }}
          onIncorporateGlobalWithPrice={() => {
            const jobId = activeDuplicateJob.id;
            setExplicitDuplicateJobId((prev) => (prev === jobId ? null : prev));
            void resolveGlobalJob(jobId, "incorporate_with_price");
          }}
          onIncorporateGlobalWithoutPrice={() => {
            const jobId = activeDuplicateJob.id;
            setExplicitDuplicateJobId((prev) => (prev === jobId ? null : prev));
            void resolveGlobalJob(jobId, "incorporate_without_price");
          }}
          onKeepScannedGlobal={() => {
            const jobId = activeDuplicateJob.id;
            setExplicitDuplicateJobId((prev) => (prev === jobId ? null : prev));
            void resolveGlobalJob(jobId, "keep_scanned");
          }}
          onDiscard={() => {
            const jobId = activeDuplicateJob.id;
            setExplicitDuplicateJobId((prev) => (prev === jobId ? null : prev));
            dismissJob(jobId);
          }}
          onPostpone={() => {
            const jobId = activeDuplicateJob.id;
            setSnoozedDuplicateIds((prev) => new Set(prev).add(jobId));
            setExplicitDuplicateJobId((prev) => (prev === jobId ? null : prev));
          }}
        />
      )}

      <OfflineIndicator />
      {showAppShell && <PWAUpdateBanner />}
      <PWAInstallGuideModal open={showPwaGuide} onClose={() => setShowPwaGuide(false)} />

      {/* Real-time Floating Alert for Incoming Web Orders */}
      {showAppShell && canUseWebOrders && newOrderToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-6 right-4 z-50 w-[min(360px,calc(100vw-2rem))] bg-white border-2 border-[#7A1C2E] rounded-2xl p-4 shadow-xl flex flex-col gap-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-[#7A1C2E] text-white flex items-center justify-center shrink-0">
                <BellRing className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-wide text-[#7A1C2E]">
                  ¡Nuevo Pedido Web!
                </p>
                <p className="text-sm font-bold text-[#171412] truncate">
                  {newOrderToast.customerName}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setNewOrderToast(null)}
              aria-label="Cerrar notificación"
              className="p-1 rounded-lg text-[#6E655F] hover:text-[#171412]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <span
              className={`px-2 py-0.5 rounded-md font-semibold inline-flex items-center gap-1 ${
                newOrderToast.deliveryMode === "delivery"
                  ? "bg-[#FEF2F2] text-[#7A1C2E]"
                  : "bg-[#ECFDF5] text-[#1E6B43]"
              }`}
            >
              {newOrderToast.deliveryMode === "delivery" ? (
                <Truck className="w-3 h-3" />
              ) : (
                <Store className="w-3 h-3" />
              )}
              <span>
                {newOrderToast.deliveryMode === "delivery"
                  ? `Envío · ${newOrderToast.shippingZoneName || "Domicilio"}`
                  : "Retiro en local"}
              </span>
            </span>

            <span className="font-mono font-bold text-sm text-[#7A1C2E] tabular-nums">
              {formatARS(newOrderToast.total)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setActiveTab("orders");
              setNewOrderToast(null);
            }}
            className="w-full min-h-[38px] px-3 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] transition-colors"
          >
            Ver pedido en Pedidos Web
          </button>
        </div>
      )}

      {printReceiptJob &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="pos-print-only">
            <style>{`@page { size: ${printReceiptJob.template.paperWidthMm}mm auto; margin: 0; }`}</style>
            <ThermalReceiptPreview
              sale={printReceiptJob.sale}
              creditNote={printReceiptJob.creditNote}
              quote={printReceiptJob.quote}
              template={printReceiptJob.template}
              printMode
            />
          </div>,
          document.body
        )}

      {printQuoteA4Job &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="quote-a4-print-only">
            <style>{`@page { size: A4 portrait; margin: 12mm; }`}</style>
            <QuoteA4PrintSheet
              quote={printQuoteA4Job.quote}
              template={printQuoteA4Job.template}
            />
          </div>,
          document.body
        )}
    </div>
  );
}
