import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  BellRing,
  BookMarked,
  BookOpen,
  Building2,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Cloud,
  Crown,
  Download,
  FileUp,
  History,
  LayoutGrid,
  ListChecks,
  Lock,
  LogIn,
  LogOut,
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
  Store,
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
  appendWinePriceHistoryIfChanged,
  type AppTab,
  type BackgroundScanJob,
  type CustomWineList,
  type PosSale,
  type PosTicketTemplate,
  type PublicCatalogSummary,
  type ScannerCaptureMode,
  type ShippingZone,
  type WebOrder,
  type WineItem,
} from "./types/wine";
import type {
  ArticlesSubTab,
  Customer,
  CustomerDebtMovement,
  CustomersSubTab,
  PurchaseRecord,
  PurchasesSubTab,
  Supplier,
  SupplierPayment,
  SuppliersSubTab,
} from "./types/erp";
import { findDuplicateCandidate, formatARS } from "./lib/storage";
import {
  auth,
  ensureUserProfile,
  FIRESTORE_UPGRADE_URL,
  formatFirestoreUserError,
  googleProvider,
  isFirestoreQuotaError,
} from "./lib/firebase";
import {
  addWinesToCustomList,
  batchUpdateWinePricesInFirestore,
  cancelWebOrderWithStockInFirestore,
  clearAllWinesInFirestore,
  commitPosSaleWithStockUpdate,
  completeWebOrderInFirestore,
  confirmWebOrderWithStockInFirestore,
  createCustomerDebtMovementInFirestore,
  createCustomWineList,
  createSupplierPaymentInFirestore,
  createWineInFirestore,
  deleteCustomerDebtMovementInFirestore,
  deleteCustomerInFirestore,
  deleteCustomWineList,
  deletePosSaleInFirestore,
  deletePurchaseWithStockInFirestore,
  deleteSupplierInFirestore,
  deleteSupplierPaymentInFirestore,
  deleteWineInFirestore,
  incrementPosTicketNumberInFirestore,
  loadPosConfigFromFirestore,
  migrateLocalWinesToFirestore,
  publishListToPublicCatalog,
  removeWineFromCustomList,
  sanitizeFirestoreId,
  saveCustomerInFirestore,
  savePosConfigToFirestore,
  savePublicCatalogShippingZones,
  savePublicStorefrontSettings,
  savePurchaseWithStockInFirestore,
  saveSupplierInFirestore,
  setCustomWineListProducts,
  subscribeUserCustomerDebtMovements,
  subscribeUserCustomers,
  subscribeUserPosSales,
  subscribeUserPublicCatalog,
  subscribeUserPurchases,
  subscribeUserSupplierPayments,
  subscribeUserSuppliers,
  subscribeUserWebOrders,
  subscribeUserWineLists,
  subscribeUserWines,
  updateCustomWineListMetadata,
  updatePosSaleInFirestore,
  updateWineInFirestore,
  voidPosSaleInFirestore,
  type BatchWinePriceUpdate,
  type PosStockDecrementUpdate,
} from "./lib/firestoreStore";
import {
  loadLocalPosSalesCache,
  loadLocalPosTicketTemplate,
  saveLocalPosSalesCache,
  saveLocalPosTicketTemplate,
} from "./lib/posPrinter";
import {
  loadWebOrdersSoundMuted,
  playNewWebOrderChime,
  saveWebOrdersSoundMuted,
} from "./lib/webAudioAlert";
import {
  ensureSaasTenantForOwner,
  loadCachedSaasTenant,
  loadCachedTenantSession,
  resolveUserTenantSession,
  subscribeTenantEmployees,
  subscribeTenantEntitlement,
} from "./lib/saasStore";
import {
  checkTenantAccess,
  isModuleEnabledForTenant,
  isSuperAdminEmail,
  validateCanCreateProduct,
  validateCanRegisterPosSale,
  type EmployeeLink,
  type ResolvedTenantSession,
  type SaasTenant,
} from "./types/saas";
import { useBackgroundScanQueue } from "./hooks/useBackgroundScanQueue";
import { useListImport } from "./hooks/useListImport";
import { useWineCacheSync } from "./hooks/useWineCacheSync";
import CameraScanner from "./components/CameraScanner";
import CatalogHubView from "./components/CatalogHubView";
import CustomersView from "./components/CustomersView";
import EmployeesView from "./components/EmployeesView";
import InventoryView from "./components/InventoryView";
import LandingPageView from "./components/LandingPageView";
import ManualArticleView from "./components/ManualArticleView";
import PosView from "./components/PosView";
import PurchasesView from "./components/PurchasesView";
import SalesView from "./components/SalesView";
import SuperAdminView from "./components/SuperAdminView";
import SuppliersView from "./components/SuppliersView";
import ThermalReceiptPreview from "./components/ThermalReceiptPreview";
import WebOrdersView from "./components/WebOrdersView";
import WineDetailModal from "./components/WineDetailModal";
import ExportView from "./components/ExportView";
import ListImportModal from "./components/ListImportModal";
import BackupRecoveryModal from "./components/BackupRecoveryModal";
import DuplicateConfirmModal from "./components/DuplicateConfirmModal";
import PublishCatalogModal from "./components/PublishCatalogModal";
import AdminSettingsModal from "./components/AdminSettingsModal";
import PublicCatalogView from "./components/PublicCatalogView";
import HowToUseView from "./components/HowToUseView";
import { OfflineIndicator, PWAInstallButton } from "./components/PWAInstallButton";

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
    return <PublicCatalogView />;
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
  const [tenantEmployees, setTenantEmployees] = useState<EmployeeLink[]>([]);

  const [activeTab, setActiveTab] = useState<AppTab>("articles");
  const [articlesSubTab, setArticlesSubTab] = useState<ArticlesSubTab>("scanner");
  const [suppliersSubTab, setSuppliersSubTab] = useState<SuppliersSubTab>("list");
  const [customersSubTab, setCustomersSubTab] = useState<CustomersSubTab>("list");
  const [purchasesSubTab, setPurchasesSubTab] = useState<PurchasesSubTab>("register");
  const [expandedSidebarGroup, setExpandedSidebarGroup] = useState<
    "articles" | "suppliers" | "customers" | "purchases" | null
  >("articles");
  const [showMobileModulesDrawer, setShowMobileModulesDrawer] = useState(false);

  const [captureMode, setCaptureMode] = useState<ScannerCaptureMode>("photo_batch");
  const [wines, setWines] = useState<WineItem[]>([]);
  const winesRef = useRef<WineItem[]>([]);
  const [customLists, setCustomLists] = useState<CustomWineList[]>([]);
  const customListsRef = useRef<CustomWineList[]>([]);
  const [activeListId, setActiveListId] = useState<string>("all");
  const [publishedCatalog, setPublishedCatalog] = useState<PublicCatalogSummary | null>(null);
  const storeNameRef = useRef<string | undefined>(undefined);
  storeNameRef.current = publishedCatalog?.storeName;
  const [loading, setLoading] = useState(true);

  // ERP State (Firestore-synced)
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [supplierPayments, setSupplierPayments] = useState<SupplierPayment[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerDebtMovements, setCustomerDebtMovements] = useState<CustomerDebtMovement[]>([]);
  const [editingPurchase, setEditingPurchase] = useState<PurchaseRecord | null>(null);
  const [preselectedPurchaseSupplierId, setPreselectedPurchaseSupplierId] = useState<string | null>(null);
  const [purchaseControlSupplierFilter, setPurchaseControlSupplierFilter] = useState<string>("all");

  const [syncStatus, setSyncStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncQuotaExceeded, setSyncQuotaExceeded] = useState(false);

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
  const [publishCatalogInitialListId, setPublishCatalogInitialListId] = useState<string>("all");
  const [rateLimitBanner, setRateLimitBanner] = useState<string | null>(null);
  const [snoozedDuplicateIds, setSnoozedDuplicateIds] = useState<Set<string>>(
    () => new Set()
  );
  const [explicitDuplicateJobId, setExplicitDuplicateJobId] = useState<
    string | null
  >(null);
  const [remoteSyncedUid, setRemoteSyncedUid] = useState<string | null>(null);
  const [posSales, setPosSales] = useState<PosSale[]>([]);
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
  const [savingPosConfig, setSavingPosConfig] = useState(false);
  const [printReceiptJob, setPrintReceiptJob] = useState<{
    sale: PosSale;
    template: PosTicketTemplate;
  } | null>(null);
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
  const pendingWinesRef = useRef<Map<string, WineItem>>(new Map());
  const pendingDeletesRef = useRef<Set<string>>(new Set());
  const pendingOpsCountRef = useRef<Map<string, number>>(new Map());
  const pendingResetToAllRef = useRef<boolean>(false);

  const mergeWithPendingWines = useCallback((remoteItems: WineItem[]): WineItem[] => {
    const mergedMap = new Map<string, WineItem>();
    for (const item of remoteItems) {
      if (pendingDeletesRef.current.has(item.id)) continue;
      mergedMap.set(item.id, item);
    }
    for (const [id, pendingItem] of pendingWinesRef.current.entries()) {
      if (pendingDeletesRef.current.has(id)) continue;
      const inFlight = (pendingOpsCountRef.current.get(id) ?? 0) > 0;
      const remoteHasIt = mergedMap.has(id);
      if (inFlight || !remoteHasIt) {
        mergedMap.set(id, pendingItem);
      } else {
        // Remote snapshot now includes the confirmed item and no local write is in flight
        pendingWinesRef.current.delete(id);
      }
    }
    const merged = Array.from(mergedMap.values());
    merged.sort((a, b) => new Date(b.scannedAt).getTime() - new Date(a.scannedAt).getTime());
    return merged;
  }, []);

  const isSuperAdmin = Boolean(
    user && (tenantSession?.isSuperAdmin || isSuperAdminEmail(user.email))
  );
  const isEmployee = Boolean(
    user && tenantSessionReady && tenantSession?.role === "employee" && !isSuperAdmin
  );
  const userUid = user?.uid ?? null;
  const userRef = useRef<User | null>(user);
  userRef.current = user;
  const tenantUid =
    userUid && tenantSessionReady && tenantSession ? tenantSession.cuentaPadreId : null;
  const tenantAccess = checkTenantAccess(tenantEntitlement, tenantSession);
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
        setPublishedCatalog(null);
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
        setEditingPurchase(null);
        setRemoteSyncedUid(null);
        setActiveListId("all");
        setSyncQuotaExceeded(false);
        setTenantSession(null);
        setTenantSessionReady(false);
        setTenantEntitlement(null);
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
    }

    let unsubEntitlement: (() => void) | null = null;
    let unsubEmployees: (() => void) | null = null;

    void resolveUserTenantSession(currentUser).then((resolved) => {
      if (!active) return;
      setTenantSession(resolved);
      setTenantSessionReady(true);

      if (resolved.role === "owner" && !resolved.accessBlockedReason) {
        void ensureSaasTenantForOwner(currentUser, storeNameRef.current)
          .then((ensured) => {
            if (!active) return;
            setTenantEntitlement(ensured);
          })
          .catch(() => undefined);
      }

      unsubEntitlement = subscribeTenantEntitlement(
        resolved.cuentaPadreId,
        (tenant) => {
          if (!active) return;
          if (tenant) setTenantEntitlement(tenant);
        },
        () => undefined
      );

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
    };
  }, [authReady, userUid]);

  // Enforce strict role-based tab isolation for employees and non-superadmins
  useEffect(() => {
    if (!userUid || !tenantSessionReady) return;
    if (isEmployee) {
      if (activeTab === "articles" && articlesSubTab !== "inventory") {
        setActiveTab("pos");
        setArticlesSubTab("inventory");
      } else if (
        activeTab !== "pos" &&
        activeTab !== "orders" &&
        activeTab !== "articles"
      ) {
        setActiveTab("pos");
      }
    } else if (activeTab === "superadmin" && !isSuperAdmin) {
      setActiveTab("articles");
    }
  }, [activeTab, articlesSubTab, isEmployee, isSuperAdmin, tenantSessionReady, userUid]);

  useEffect(() => {
    if (!authReady || !userUid || !tenantSessionReady || !tenantUid || !tenantAccess.allowed) {
      if (authReady && userUid && tenantSessionReady && !tenantAccess.allowed) {
        setLoading(false);
      }
      return;
    }
    setLoading(true);
    let active = true;

    const listsCacheKey = `cavascan_lists_cache_v1:${tenantUid}`;
    const catalogCacheKey = `cavascan_catalog_cache_v1:${tenantUid}`;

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
        const parsedCat = JSON.parse(cachedCatRaw) as PublicCatalogSummary;
        if (parsedCat && typeof parsedCat === "object") {
          setPublishedCatalog((prev) => prev ?? parsedCat);
        }
      }
    } catch {
      // Ignore malformed/unavailable localStorage
    }

    const reportSyncError = (err: unknown, fallback: string) => {
      if (!active) return;
      setSyncStatus("error");
      if (isFirestoreQuotaError(err)) {
        setSyncQuotaExceeded(true);
      }
      setSyncMessage(formatFirestoreUserError(err, fallback));
    };

    const syncUserProfile = () => {
      const currentUser = userRef.current ?? auth.currentUser;
      if (!currentUser) return;
      void ensureUserProfile(currentUser).catch((err) => {
        reportSyncError(err, "No se pudo verificar tu perfil en la base de datos.");
      });
    };
    syncUserProfile();

    const handleOnline = () => {
      if (!active) return;
      syncUserProfile();
    };
    window.addEventListener("online", handleOnline);

    const unsubWines = subscribeUserWines(
      tenantUid,
      (items) => {
        if (!active) return;
        const next = mergeWithPendingWines(items);
        winesRef.current = next;
        setWines(next);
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

    const unsubPublicCatalog = subscribeUserPublicCatalog(
      tenantUid,
      (catalog) => {
        if (!active) return;
        setPublishedCatalog(catalog);
        try {
          if (catalog) {
            localStorage.setItem(catalogCacheKey, JSON.stringify(catalog));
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

    const unsubSuppliers = !isEmployee
      ? subscribeUserSuppliers(
          tenantUid,
          (items) => {
            if (!active) return;
            setSuppliers(items);
          },
          (err) => reportSyncError(err, "Error al sincronizar proveedores.")
        )
      : () => undefined;

    const unsubPurchases = !isEmployee
      ? subscribeUserPurchases(
          tenantUid,
          (items) => {
            if (!active) return;
            setPurchases(items);
          },
          (err) => reportSyncError(err, "Error al sincronizar compras.")
        )
      : () => undefined;

    const unsubSupplierPayments = !isEmployee
      ? subscribeUserSupplierPayments(
          tenantUid,
          (items) => {
            if (!active) return;
            setSupplierPayments(items);
          },
          (err) => reportSyncError(err, "Error al sincronizar pagos a proveedores.")
        )
      : () => undefined;

    const unsubCustomers = subscribeUserCustomers(
      tenantUid,
      (items) => {
        if (!active) return;
        setCustomers(items);
      },
      (err) => reportSyncError(err, "Error al sincronizar clientes.")
    );

    const unsubCustomerDebts = subscribeUserCustomerDebtMovements(
      tenantUid,
      (items) => {
        if (!active) return;
        setCustomerDebtMovements(items);
      },
      (err) => reportSyncError(err, "Error al sincronizar cuentas corrientes de clientes.")
    );

    webOrdersLoadedRef.current = false;
    knownWebOrderIdsRef.current.clear();

    const unsubWebOrders = subscribeUserWebOrders(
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
      (err) => reportSyncError(err, "Error al sincronizar pedidos web.")
    );

    return () => {
      active = false;
      window.removeEventListener("online", handleOnline);
      unsubWines();
      unsubLists();
      unsubPublicCatalog();
      unsubSuppliers();
      unsubPurchases();
      unsubSupplierPayments();
      unsubCustomers();
      unsubCustomerDebts();
      unsubWebOrders();
    };
  }, [authReady, isEmployee, tenantAccess.allowed, tenantSessionReady, tenantUid, userUid]);

  // Eagerly sync POS sales & ticket template for Ventas, Clientes (Cta. Cte.) & Caja POS
  useEffect(() => {
    if (!authReady || !userUid || !tenantSessionReady || !tenantUid || !tenantAccess.allowed) {
      return;
    }
    let active = true;

    const cachedSales = loadLocalPosSalesCache(tenantUid);
    if (cachedSales.length > 0) {
      setPosSales((prev) => (prev.length === 0 ? cachedSales : prev));
    }

    void loadPosConfigFromFirestore(tenantUid, storeNameRef.current)
      .then((remoteTpl) => {
        if (!active || !remoteTpl) return;
        setPosConfig(remoteTpl);
        saveLocalPosTicketTemplate(remoteTpl);
      })
      .catch(() => undefined);

    const unsubPosSales = subscribeUserPosSales(
      tenantUid,
      (items) => {
        if (!active) return;
        setPosSales(items);
        saveLocalPosSalesCache(tenantUid, items);
      },
      (err) => {
        if (!active) return;
        if (isFirestoreQuotaError(err)) {
          setSyncQuotaExceeded(true);
        }
        setSyncStatus("error");
        setSyncMessage(
          formatFirestoreUserError(err, "No se pudo sincronizar la caja POS.")
        );
      }
    );

    return () => {
      active = false;
      unsubPosSales();
    };
  }, [authReady, tenantAccess.allowed, tenantSessionReady, tenantUid, userUid]);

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

  const trackWineMutation = useCallback(
    (wineId: string, op: () => Promise<void>, rollbackOnFail = false): Promise<boolean> => {
      const prevCount = pendingOpsCountRef.current.get(wineId) ?? 0;
      pendingOpsCountRef.current.set(wineId, prevCount + 1);
      return persistMutation(op).then((ok) => {
        const currentCount = (pendingOpsCountRef.current.get(wineId) ?? 1) - 1;
        if (currentCount <= 0) {
          pendingOpsCountRef.current.delete(wineId);
        } else {
          pendingOpsCountRef.current.set(wineId, currentCount);
        }
        if (!ok && rollbackOnFail && currentCount <= 0) {
          pendingWinesRef.current.delete(wineId);
          const cleaned = winesRef.current.filter((w) => w.id !== wineId);
          winesRef.current = cleaned;
          setWines(cleaned);
        }
        return ok;
      });
    },
    [persistMutation]
  );

  const handleWineScanned = useCallback(
    (
      incoming: WineItem,
      mergeIfExists: boolean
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
          const persisted = uid
            ? trackWineMutation(existing.id, () => updateWineInFirestore(uid, merged), false)
            : Promise.resolve(true);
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
      const persisted = uid
        ? trackWineMutation(
            safeIncoming.id,
            () => createWineInFirestore(uid, safeIncoming),
            true
          )
        : Promise.resolve(true);
      return { id: safeIncoming.id, merged: false, persisted };
    },
    [isEmployee, isSuperAdmin, tenantEntitlement, tenantUid, trackWineMutation]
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
      const persisted = uid
        ? trackWineMutation(existing.id, () => updateWineInFirestore(uid, merged), false)
        : Promise.resolve(true);
      return { id: existing.id, merged: true, wine: merged, persisted };
    },
    [handleWineScanned, isEmployee, tenantUid, trackWineMutation]
  );

  const handleUpdateWine = useCallback(
    (updated: WineItem) => {
      const uid = tenantUid;
      const prevWine =
        winesRef.current.find((w) => w.id === updated.id) ??
        pendingWinesRef.current.get(updated.id) ??
        null;
      const alreadyLogged =
        (updated.priceHistory?.length ?? 0) > (prevWine?.priceHistory?.length ?? 0);
      const finalWine = alreadyLogged
        ? updated
        : appendWinePriceHistoryIfChanged(prevWine, updated, "Edición");

      pendingWinesRef.current.set(finalWine.id, finalWine);
      const nextWines = winesRef.current.map((w) =>
        w.id === finalWine.id ? finalWine : w
      );
      winesRef.current = nextWines;
      setWines(nextWines);
      if (uid) {
        void trackWineMutation(
          finalWine.id,
          () => updateWineInFirestore(uid, finalWine),
          false
        );
      }
    },
    [tenantUid, trackWineMutation]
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
      if (uid) {
        void trackWineMutation(id, () => updateWineInFirestore(uid, updated), false);
      }
      return updated;
    },
    [tenantUid, trackWineMutation]
  );

  const handleBatchUpdateWinePrices = useCallback(
    async (updates: Array<{ wineId: string; precio: number | null }>): Promise<number> => {
      if (isEmployee) return 0;
      if (updates.length === 0) return 0;
      const uid = tenantUid;
      const updateMap = new Map(updates.map((u) => [u.wineId, u.precio]));
      const nowIso = new Date().toISOString();

      const previousWines = winesRef.current;
      const firestorePayload: BatchWinePriceUpdate[] = [];
      const nextWines = previousWines.map((w) => {
        if (!updateMap.has(w.id)) return w;
        const nextPrice = updateMap.get(w.id) ?? null;
        const nextFuente = nextPrice !== null ? "Manual" : "";
        const updatedBase: WineItem = {
          ...w,
          precio: nextPrice,
          fuentePrecio: nextFuente,
          updatedAt: nowIso,
        };
        const updated = appendWinePriceHistoryIfChanged(
          w,
          updatedBase,
          "Edición rápida en lote"
        );
        pendingWinesRef.current.set(w.id, updated);
        pendingOpsCountRef.current.set(
          w.id,
          (pendingOpsCountRef.current.get(w.id) ?? 0) + 1
        );
        firestorePayload.push({
          wineId: w.id,
          precio: nextPrice,
          fuentePrecio: nextFuente,
          priceHistory: updated.priceHistory,
        });
        return updated;
      });

      winesRef.current = nextWines;
      setWines(nextWines);

      if (!uid) {
        for (const item of firestorePayload) {
          pendingOpsCountRef.current.delete(item.wineId);
        }
        return firestorePayload.length;
      }

      setSyncStatus("saving");
      setSyncMessage(null);
      try {
        const count = await batchUpdateWinePricesInFirestore(firestorePayload);
        for (const item of firestorePayload) {
          const left = (pendingOpsCountRef.current.get(item.wineId) ?? 1) - 1;
          if (left <= 0) pendingOpsCountRef.current.delete(item.wineId);
          else pendingOpsCountRef.current.set(item.wineId, left);
        }
        setSyncStatus("saved");
        setSyncMessage(`Se actualizaron ${count} precio(s) en lote.`);
        return count;
      } catch (err) {
        for (const item of firestorePayload) {
          const left = (pendingOpsCountRef.current.get(item.wineId) ?? 1) - 1;
          if (left <= 0) pendingOpsCountRef.current.delete(item.wineId);
          else pendingOpsCountRef.current.set(item.wineId, left);
          pendingWinesRef.current.delete(item.wineId);
        }
        winesRef.current = previousWines;
        setWines(previousWines);
        setSyncStatus("error");
        if (isFirestoreQuotaError(err)) {
          setSyncQuotaExceeded(true);
        }
        const msg = formatFirestoreUserError(
          err,
          "No se pudieron guardar los precios en lote."
        );
        setSyncMessage(msg);
        throw new Error(msg);
      }
    },
    [isEmployee, tenantUid]
  );

  const handleDeleteWine = useCallback(
    (id: string) => {
      if (isEmployee) return;
      pendingDeletesRef.current.add(id);
      pendingWinesRef.current.delete(id);
      const nextWines = winesRef.current.filter((w) => w.id !== id);
      winesRef.current = nextWines;
      setWines(nextWines);
      const containingListIds = customListsRef.current
        .filter((l) => l.wineIds.includes(id))
        .map((l) => l.id);
      if (tenantUid) {
        void persistMutation(() => deleteWineInFirestore(id, containingListIds)).finally(() => {
          pendingDeletesRef.current.delete(id);
        });
      } else {
        pendingDeletesRef.current.delete(id);
      }
    },
    [isEmployee, persistMutation, tenantUid]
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
      void persistMutation(() => clearAllWinesInFirestore(prevWines, prevLists));
    }
  }, [clearWineCache, isEmployee, persistMutation, tenantUid]);

  const handleRateLimit = useCallback(() => {
    setCaptureMode("photo_batch");
    setRateLimitBanner(
      "Se alcanzó momentáneamente el límite de lecturas. Se pausó el escaneo continuo; podés seguir sacando foto por foto."
    );
  }, []);

  const {
    jobs: backgroundJobs,
    stats: backgroundStats,
    enqueueCapture,
    resolveDuplicateJob,
    retryJob,
    retryAllErrorJobs,
    dismissJob,
    clearFinishedJobs,
  } = useBackgroundScanQueue({
    getWines: getWinesSnapshot,
    onWineScanned: handleWineScanned,
    onMergeIntoExisting: handleMergeIntoExistingWine,
    onUpdateWineById: handleUpdateWineById,
    onRateLimit: handleRateLimit,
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
    (j) => j.status === "confirm_duplicate" && j.duplicatePrompt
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
    (wine: WineItem) => {
      handleWineScanned(wine, false);
    },
    [handleWineScanned]
  );

  const listImport = useListImport({
    onImportWine: handleImportSeparateWine,
  });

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
      setActiveTab("articles");
      setArticlesSubTab("inventory");
      setExpandedSidebarGroup("articles");
      setShowListImport(true);
      return;
    }
    if (sub === "inventory" && pendingResetToAllRef.current) {
      setActiveListId("all");
      pendingResetToAllRef.current = false;
    }
    setActiveTab("articles");
    setArticlesSubTab(sub);
    setExpandedSidebarGroup("articles");
  }, [isEmployee]);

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
      const res = handleWineScanned(wine, false);
      const ok = await (res.persisted ?? Promise.resolve(true));
      if (!ok) {
        throw new Error("No se pudo guardar el artículo en Firestore.");
      }
    },
    [handleWineScanned, isEmployee, isSuperAdmin, tenantEntitlement]
  );

  // ---------- ERP Persistence Handlers ----------
  const handleSaveSupplier = useCallback(
    async (
      supplier: Omit<Supplier, "createdAt" | "updatedAt"> & {
        createdAt?: string;
        updatedAt?: string;
      }
    ) => {
      if (!tenantUid) throw new Error("Iniciá sesión para guardar proveedores.");
      setSyncStatus("saving");
      try {
        const saved = await saveSupplierInFirestore(tenantUid, supplier);
        setSyncStatus("saved");
        setSyncMessage(`Proveedor "${saved.name}" guardado.`);
        return saved;
      } catch (err) {
        setSyncStatus("error");
        const msg = formatFirestoreUserError(err, "No se pudo guardar el proveedor.");
        setSyncMessage(msg);
        throw new Error(msg);
      }
    },
    [tenantUid]
  );

  const handleDeleteSupplier = useCallback(async (supplierId: string) => {
    setSyncStatus("saving");
    try {
      await deleteSupplierInFirestore(supplierId);
      setSyncStatus("saved");
      setSyncMessage("Proveedor eliminado.");
    } catch (err) {
      setSyncStatus("error");
      const msg = formatFirestoreUserError(err, "No se pudo eliminar el proveedor.");
      setSyncMessage(msg);
      throw new Error(msg);
    }
  }, []);

  const handleCreateSupplierPayment = useCallback(
    async (
      payment: Omit<SupplierPayment, "createdAt" | "updatedAt">,
      linkedPurchase?: PurchaseRecord | null
    ) => {
      if (!tenantUid) throw new Error("Iniciá sesión para registrar pagos.");
      setSyncStatus("saving");
      try {
        const saved = await createSupplierPaymentInFirestore(
          tenantUid,
          payment,
          linkedPurchase
        );
        setSyncStatus("saved");
        setSyncMessage(`Pago a ${saved.supplierName} registrado.`);
        return saved;
      } catch (err) {
        setSyncStatus("error");
        const msg = formatFirestoreUserError(err, "No se pudo registrar el pago.");
        setSyncMessage(msg);
        throw new Error(msg);
      }
    },
    [tenantUid]
  );

  const handleDeleteSupplierPayment = useCallback(
    async (payment: SupplierPayment, linkedPurchase?: PurchaseRecord | null) => {
      setSyncStatus("saving");
      try {
        await deleteSupplierPaymentInFirestore(payment, linkedPurchase);
        setSyncStatus("saved");
        setSyncMessage("Pago eliminado.");
      } catch (err) {
        setSyncStatus("error");
        const msg = formatFirestoreUserError(err, "No se pudo eliminar el pago.");
        setSyncMessage(msg);
        throw new Error(msg);
      }
    },
    []
  );

  const handleSaveCustomer = useCallback(
    async (
      customer: Omit<Customer, "createdAt" | "updatedAt"> & {
        createdAt?: string;
        updatedAt?: string;
      }
    ) => {
      if (!tenantUid) throw new Error("Iniciá sesión para guardar clientes.");
      setSyncStatus("saving");
      try {
        const saved = await saveCustomerInFirestore(tenantUid, customer);
        setSyncStatus("saved");
        setSyncMessage(`Cliente "${saved.name}" guardado.`);
        return saved;
      } catch (err) {
        setSyncStatus("error");
        const msg = formatFirestoreUserError(err, "No se pudo guardar el cliente.");
        setSyncMessage(msg);
        throw new Error(msg);
      }
    },
    [tenantUid]
  );

  const handleDeleteCustomer = useCallback(async (customerId: string) => {
    setSyncStatus("saving");
    try {
      await deleteCustomerInFirestore(customerId);
      setSyncStatus("saved");
      setSyncMessage("Cliente eliminado.");
    } catch (err) {
      setSyncStatus("error");
      const msg = formatFirestoreUserError(err, "No se pudo eliminar el cliente.");
      setSyncMessage(msg);
      throw new Error(msg);
    }
  }, []);

  const handleCreateCustomerDebtMovement = useCallback(
    async (movement: Omit<CustomerDebtMovement, "createdAt" | "updatedAt">) => {
      if (!tenantUid) throw new Error("Iniciá sesión para registrar movimientos.");
      setSyncStatus("saving");
      try {
        const saved = await createCustomerDebtMovementInFirestore(tenantUid, movement);
        setSyncStatus("saved");
        setSyncMessage("Movimiento de cuenta corriente guardado.");
        return saved;
      } catch (err) {
        setSyncStatus("error");
        const msg = formatFirestoreUserError(err, "No se pudo registrar el movimiento.");
        setSyncMessage(msg);
        throw new Error(msg);
      }
    },
    [tenantUid]
  );

  const handleDeleteCustomerDebtMovement = useCallback(async (movementId: string) => {
    setSyncStatus("saving");
    try {
      await deleteCustomerDebtMovementInFirestore(movementId);
      setSyncStatus("saved");
      setSyncMessage("Movimiento eliminado.");
    } catch (err) {
      setSyncStatus("error");
      const msg = formatFirestoreUserError(err, "No se pudo eliminar el movimiento.");
      setSyncMessage(msg);
      throw new Error(msg);
    }
  }, []);

  const handleSavePurchase = useCallback(
    async (
      purchase: Omit<PurchaseRecord, "createdAt" | "updatedAt"> & {
        createdAt?: string;
        updatedAt?: string;
      },
      previousPurchase?: PurchaseRecord | null
    ) => {
      if (!tenantUid) throw new Error("Iniciá sesión para guardar compras.");
      setSyncStatus("saving");
      try {
        const saved = await savePurchaseWithStockInFirestore(
          tenantUid,
          purchase,
          winesRef.current,
          previousPurchase
        );
        setSyncStatus("saved");
        setSyncMessage(`Compra de ${saved.supplierName} guardada.`);
        return saved;
      } catch (err) {
        setSyncStatus("error");
        const msg = formatFirestoreUserError(err, "No se pudo guardar la compra.");
        setSyncMessage(msg);
        throw new Error(msg);
      }
    },
    [tenantUid]
  );

  const handleDeletePurchase = useCallback(
    async (purchase: PurchaseRecord, revertStock: boolean) => {
      setSyncStatus("saving");
      try {
        await deletePurchaseWithStockInFirestore(
          purchase,
          winesRef.current,
          revertStock
        );
        setSyncStatus("saved");
        setSyncMessage("Compra eliminada.");
      } catch (err) {
        setSyncStatus("error");
        const msg = formatFirestoreUserError(err, "No se pudo eliminar la compra.");
        setSyncMessage(msg);
        throw new Error(msg);
      }
    },
    []
  );

  const openExportModal = useCallback((initialListId: string | null = null) => {
    setExportInitialListId(initialListId);
    setActiveTab("export");
    setShowMobileModulesDrawer(false);
  }, []);

  const handlePublishPublicCatalog = useCallback(
    async (input: { listId: string; listName: string; wines: WineItem[] }) => {
      if (!tenantUid) throw new Error("Iniciá sesión para publicar el catálogo.");
      setSyncStatus("saving");
      try {
        const summary = await publishListToPublicCatalog(tenantUid, input);
        setPublishedCatalog(summary);
        setSyncStatus("saved");
        setSyncMessage(`Catálogo público actualizado (${summary.itemCount} productos).`);
        return summary;
      } catch (err) {
        setSyncStatus("error");
        setSyncMessage(
          formatFirestoreUserError(err, "No se pudo publicar el catálogo en la nube.")
        );
        throw err;
      }
    },
    [tenantUid]
  );

  const handleSaveAdminSettings = useCallback(
    async (input: {
      storeName: string;
      ntfyTopic: string;
      whatsappNumber: string;
      shortUrl?: string;
      shortUrlAlias?: string;
    }) => {
      if (!tenantUid) throw new Error("Iniciá sesión para guardar la configuración.");
      setSyncStatus("saving");
      try {
        const summary = await savePublicStorefrontSettings(tenantUid, input);
        setPublishedCatalog(summary);
        setSyncStatus("saved");
        setSyncMessage("Configuración de empresa, ntfy, WhatsApp y enlace corto guardada.");
        return summary;
      } catch (err) {
        setSyncStatus("error");
        setSyncMessage(
          formatFirestoreUserError(
            err,
            "No se pudo guardar la configuración del panel de administrador."
          )
        );
        throw err;
      }
    },
    [tenantUid]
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
    async (zones: ShippingZone[]) => {
      if (!tenantUid) throw new Error("Iniciá sesión para guardar zonas de envío.");
      setSyncStatus("saving");
      try {
        const updated = await savePublicCatalogShippingZones(tenantUid, zones);
        setPublishedCatalog(updated);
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
    [tenantUid]
  );

  const handleConfirmWebOrder = useCallback(async (order: WebOrder) => {
    setSyncStatus("saving");
    setSyncMessage(null);
    try {
      const stockUpdates = await confirmWebOrderWithStockInFirestore(
        order,
        winesRef.current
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
      setSyncStatus("saved");
      setSyncMessage(`Pedido web de ${order.customerName} confirmado y stock descontado.`);
    } catch (err) {
      setSyncStatus("error");
      const msg = formatFirestoreUserError(err, "No se pudo confirmar el pedido web.");
      setSyncMessage(msg);
      throw new Error(msg);
    }
  }, []);

  const handleCancelWebOrder = useCallback(async (order: WebOrder) => {
    setSyncStatus("saving");
    setSyncMessage(null);
    try {
      const stockRestorations = await cancelWebOrderWithStockInFirestore(
        order,
        winesRef.current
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
  }, []);

  const handleSendWebOrderToPos = useCallback((order: WebOrder) => {
    setPendingWebOrderForPos(order);
    setActiveTab("pos");
  }, []);

  const handleWebOrderBilled = useCallback(
    async (orderId: string, posSaleId: string, stockAlreadyDeducted: boolean) => {
      try {
        await completeWebOrderInFirestore(orderId, posSaleId, stockAlreadyDeducted);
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
    []
  );

  const handleCompletePosSale = useCallback(
    async (sale: PosSale, stockUpdates: PosStockDecrementUpdate[]) => {
      const uid = tenantUid;
      if (!uid) throw new Error("Iniciá sesión para registrar ventas.");
      const prevSales = posSales;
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

      const optimisticSales = [sale, ...prevSales];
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
      }

      setSyncStatus("saving");
      setSyncMessage(null);
      try {
        await commitPosSaleWithStockUpdate(uid, sale, stockUpdates);
        for (const st of stockUpdates) {
          const left = (pendingOpsCountRef.current.get(st.wineId) ?? 1) - 1;
          if (left <= 0) pendingOpsCountRef.current.delete(st.wineId);
          else pendingOpsCountRef.current.set(st.wineId, left);
        }
        setSyncStatus("saved");
        setSyncMessage(`Venta #${String(sale.ticketNumber).padStart(5, "0")} registrada.`);
      } catch (err) {
        setPosSales(prevSales);
        saveLocalPosSalesCache(uid, prevSales);
        for (const st of stockUpdates) {
          const left = (pendingOpsCountRef.current.get(st.wineId) ?? 1) - 1;
          if (left <= 0) pendingOpsCountRef.current.delete(st.wineId);
          else pendingOpsCountRef.current.set(st.wineId, left);
          pendingWinesRef.current.delete(st.wineId);
        }
        winesRef.current = prevWines;
        setWines(prevWines);
        setSyncStatus("error");
        if (isFirestoreQuotaError(err)) {
          setSyncQuotaExceeded(true);
        }
        const msg = formatFirestoreUserError(
          err,
          "No se pudo guardar la venta en la nube."
        );
        setSyncMessage(msg);
        throw new Error(msg);
      }
    },
    [isSuperAdmin, posSales, tenantEntitlement, tenantUid]
  );

  const handleVoidPosSale = useCallback(
    async (saleId: string) => {
      if (!tenantUid) throw new Error("Iniciá sesión para anular tickets.");
      await voidPosSaleInFirestore(saleId);
      setPosSales((prev) => {
        const next = prev.map((s) =>
          s.id === saleId
            ? { ...s, status: "voided" as const, updatedAt: new Date().toISOString() }
            : s
        );
        saveLocalPosSalesCache(tenantUid, next);
        return next;
      });
    },
    [tenantUid]
  );

  const handleUpdatePosSale = useCallback(
    async (updatedSale: PosSale) => {
      if (!tenantUid) throw new Error("Iniciá sesión para editar cobros.");
      const prevSales = posSales;
      const nowIso = new Date().toISOString();
      const nextSale: PosSale = { ...updatedSale, updatedAt: nowIso };
      const optimisticSales = prevSales.map((s) =>
        s.id === nextSale.id ? nextSale : s
      );
      setPosSales(optimisticSales);
      saveLocalPosSalesCache(tenantUid, optimisticSales);

      setSyncStatus("saving");
      setSyncMessage(null);
      try {
        await updatePosSaleInFirestore(nextSale);
        setSyncStatus("saved");
        setSyncMessage(
          `Cobro #${String(nextSale.ticketNumber).padStart(5, "0")} actualizado.`
        );
      } catch (err) {
        setPosSales(prevSales);
        saveLocalPosSalesCache(tenantUid, prevSales);
        setSyncStatus("error");
        if (isFirestoreQuotaError(err)) {
          setSyncQuotaExceeded(true);
        }
        const msg = formatFirestoreUserError(
          err,
          "No se pudo actualizar el cobro en la nube."
        );
        setSyncMessage(msg);
        throw new Error(msg);
      }
    },
    [posSales, tenantUid]
  );

  const handleDeletePosSale = useCallback(
    async (saleId: string, stockRestorations: PosStockDecrementUpdate[]) => {
      if (!tenantUid) throw new Error("Iniciá sesión para eliminar cobros.");
      const prevSales = posSales;
      const prevWines = winesRef.current;
      const nowIso = new Date().toISOString();
      const restoreMap = new Map(stockRestorations.map((s) => [s.wineId, s]));

      const optimisticSales = prevSales.filter((s) => s.id !== saleId);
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
      }

      setSyncStatus("saving");
      setSyncMessage(null);
      try {
        const linkedDebtMovementIds = customerDebtMovements
          .filter((m) => m.saleId === saleId)
          .map((m) => m.id);
        await deletePosSaleInFirestore(
          saleId,
          stockRestorations,
          linkedDebtMovementIds
        );
        for (const st of stockRestorations) {
          const left = (pendingOpsCountRef.current.get(st.wineId) ?? 1) - 1;
          if (left <= 0) pendingOpsCountRef.current.delete(st.wineId);
          else pendingOpsCountRef.current.set(st.wineId, left);
        }
        setSyncStatus("saved");
        setSyncMessage("Cobro eliminado del registro de caja.");
      } catch (err) {
        setPosSales(prevSales);
        saveLocalPosSalesCache(tenantUid, prevSales);
        for (const st of stockRestorations) {
          const left = (pendingOpsCountRef.current.get(st.wineId) ?? 1) - 1;
          if (left <= 0) pendingOpsCountRef.current.delete(st.wineId);
          else pendingOpsCountRef.current.set(st.wineId, left);
          pendingWinesRef.current.delete(st.wineId);
        }
        winesRef.current = prevWines;
        setWines(prevWines);
        setSyncStatus("error");
        if (isFirestoreQuotaError(err)) {
          setSyncQuotaExceeded(true);
        }
        const msg = formatFirestoreUserError(
          err,
          "No se pudo eliminar el cobro de la nube."
        );
        setSyncMessage(msg);
        throw new Error(msg);
      }
    },
    [customerDebtMovements, posSales, tenantUid]
  );

  const handleSavePosConfig = useCallback(
    async (nextTpl: PosTicketTemplate) => {
      setPosConfig(nextTpl);
      saveLocalPosTicketTemplate(nextTpl);
      if (!tenantUid) return;
      setSavingPosConfig(true);
      try {
        if (isEmployee) {
          await incrementPosTicketNumberInFirestore(
            tenantUid,
            nextTpl.nextTicketNumber
          );
        } else {
          const saved = await savePosConfigToFirestore(tenantUid, nextTpl);
          setPosConfig(saved);
          saveLocalPosTicketTemplate(saved);
        }
      } finally {
        setSavingPosConfig(false);
      }
    },
    [isEmployee, tenantUid]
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

  const activeTabLabel = (() => {
    if (activeTab === "articles") {
      if (articlesSubTab === "manual") return "Artículos · Agregar manual";
      if (articlesSubTab === "inventory") return "Artículos · Inventario";
      if (articlesSubTab === "import_file") return "Artículos · Cargar PDF o Imagen";
      return "Artículos · Escáner / Lotes";
    }
    if (activeTab === "suppliers") {
      if (suppliersSubTab === "add") return "Proveedores · Agregar";
      if (suppliersSubTab === "debts") return "Proveedores · Deudas";
      if (suppliersSubTab === "payments") return "Proveedores · Registro de pagos";
      return "Proveedores · Listado";
    }
    if (activeTab === "customers") {
      if (customersSubTab === "add") return "Clientes · Agregar";
      if (customersSubTab === "debts") return "Clientes · Deuda de clientes";
      return "Clientes · Listado";
    }
    if (activeTab === "purchases") {
      return purchasesSubTab === "control"
        ? "Compras · Control de compras"
        : "Compras · Registro de compras";
    }
    if (activeTab === "sales") return "Ventas y Registro de Cobros";
    if (activeTab === "pos") return "Caja / Punto de Venta";
    if (activeTab === "orders") return "Pedidos Web";
    if (activeTab === "catalog") return "Catálogo Público y Vinotecas";
    if (activeTab === "employees") return "Empleados y Cajeros";
    if (activeTab === "superadmin") return "Panel Super-Administrador";
    if (activeTab === "guide") return "¿Cómo se usa? · Guía de uso";
    return "Exportar inventario";
  })();

  const pendingWebOrdersCount = webOrders.filter((o) => o.status === "Pendiente").length;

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

  return (
    <div className="min-h-screen flex flex-col bg-[#fbf9f6] text-[#171412]">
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
                      {wines.length}
                    </span>
                  </button>
                </>
              ) : (
                <>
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
                          {wines.length}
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
                        <button
                          type="button"
                          onClick={() => handleOpenArticlesSection("import_file")}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-left text-[#564243] hover:bg-[#eae8e5]"
                        >
                          <FileUp className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Cargar PDF o imagen</span>
                        </button>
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
                      </div>
                    )}
                  </div>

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
                      {expandedSidebarGroup === "suppliers" ? (
                        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                      )}
                    </button>
                    {expandedSidebarGroup === "suppliers" && (
                      <div className="mt-1 ml-3 pl-2.5 border-l border-[#D9D0C3] flex flex-col gap-0.5">
                        {(
                          [
                            ["add", "Agregar proveedor"],
                            ["list", "Listado"],
                            ["debts", "Deudas a proveedores"],
                            ["payments", "Registro de pagos"],
                          ] as const
                        ).map(([sub, label]) => (
                          <button
                            key={sub}
                            type="button"
                            onClick={() => {
                              setActiveTab("suppliers");
                              setSuppliersSubTab(sub);
                            }}
                            className={`w-full px-2.5 py-1.5 rounded-md text-xs text-left truncate ${
                              activeTab === "suppliers" && suppliersSubTab === sub
                                ? "bg-[#7A1C2E]/12 text-[#7A1C2E] font-semibold"
                                : "text-[#564243] hover:bg-[#eae8e5]"
                            }`}
                          >
                            {label}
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
                      {expandedSidebarGroup === "customers" ? (
                        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                      )}
                    </button>
                    {expandedSidebarGroup === "customers" && (
                      <div className="mt-1 ml-3 pl-2.5 border-l border-[#D9D0C3] flex flex-col gap-0.5">
                        {(
                          [
                            ["add", "Agregar clientes"],
                            ["list", "Listado"],
                            ["debts", "Deuda de clientes"],
                          ] as const
                        ).map(([sub, label]) => (
                          <button
                            key={sub}
                            type="button"
                            onClick={() => {
                              setActiveTab("customers");
                              setCustomersSubTab(sub);
                            }}
                            className={`w-full px-2.5 py-1.5 rounded-md text-xs text-left truncate ${
                              activeTab === "customers" && customersSubTab === sub
                                ? "bg-[#7A1C2E]/12 text-[#7A1C2E] font-semibold"
                                : "text-[#564243] hover:bg-[#eae8e5]"
                            }`}
                          >
                            {label}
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
                    ) : publishedCatalog?.published ? (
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
                    syncStatus === "error"
                      ? "text-[#B91C1C]"
                      : syncStatus === "saving"
                        ? "text-[#7A1C2E]"
                        : "text-[#1E6B43]"
                  }`}
                >
                  {syncStatus === "saving"
                    ? "GUARDANDO"
                    : syncStatus === "error"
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
        className={`flex flex-col min-h-screen transition-[padding] duration-200 ease-out ${
          showAppShell && !sidebarCollapsed ? "lg:pl-64" : "lg:pl-0"
        }`}
      >
        {/* PC Desktop Fixed Top Bar (lg+ when authenticated & allowed) */}
        {showAppShell && (
          <header
            className={`hidden lg:flex fixed top-0 right-0 h-16 bg-[#fbf9f6]/92 backdrop-blur-xl z-30 px-6 items-center justify-between gap-4 border-b border-[#E6DFD5]/80 transition-[left] duration-200 ease-out ${
              sidebarCollapsed ? "left-0" : "left-64"
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              {sidebarCollapsed && (
                <>
                  <button
                    type="button"
                    onClick={toggleSidebarCollapsed}
                    title="Mostrar panel lateral"
                    aria-label="Mostrar panel lateral"
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 shrink-0 transition-colors"
                  >
                    <PanelLeftOpen className="w-4 h-4 text-[#7A1C2E]" />
                    <span>Menú</span>
                  </button>
                  <span className="font-editorial text-xl font-bold text-[#171412] shrink-0">
                    CavaScan
                  </span>
                  <span className="text-[#E6DFD5]">|</span>
                </>
              )}
              <span className="text-xs font-mono text-[#6E655F] truncate">
                {posConfig.storeTitle || "CavaScan"} ·{" "}
                <strong className="text-[#171412] font-semibold">{activeTabLabel}</strong>
              </span>
              <span className="text-[#E6DFD5]">|</span>
              {syncStatus === "saving" ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-[#7A1C2E] font-medium whitespace-nowrap">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Guardando en Firestore...</span>
                </span>
              ) : syncStatus === "error" ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-[#B91C1C] font-medium truncate">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{syncMessage || "Error de guardado"}</span>
                  {syncQuotaExceeded && (
                    <a
                      href={FIRESTORE_UPGRADE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline font-semibold text-[#7A1C2E] shrink-0"
                    >
                      Ampliar
                    </a>
                  )}
                </span>
              ) : syncStatus === "saved" ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-[#1E6B43] font-medium truncate">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{syncMessage || "Guardado en la nube"}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs text-[#1E6B43] font-mono whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#1E6B43]" />
                  <span>Nube sincronizada</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <PWAInstallButton />
              {!isEmployee && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowAdminSettings(true)}
                    title="Panel de administrador (empresa, ntfy y WhatsApp)"
                    className="min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Admin</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBackups(true)}
                    title="Base de datos y respaldos"
                    className="min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-[#1E6B43]" />
                    <span>Nube</span>
                  </button>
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
                    className="min-h-[38px] px-3.5 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Exportar</span>
                  </button>
                </>
              )}

              <div className="h-6 w-px bg-[#E6DFD5] mx-1" />

              <div className="flex items-center gap-2.5">
                <div className="text-right leading-tight">
                  <p className="text-xs font-semibold text-[#171412] max-w-[160px] truncate flex items-center justify-end gap-1.5">
                    <span className="truncate">
                      {user?.displayName || user?.email?.split("@")[0] || "Usuario"}
                    </span>
                    {isEmployee && (
                      <span className="px-1.5 py-0.5 rounded bg-[#7A1C2E]/10 text-[#7A1C2E] text-[9px] font-bold uppercase shrink-0">
                        Empleado
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] text-[#6E655F] max-w-[160px] truncate">
                    {user?.email}
                  </p>
                </div>
                {user?.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || "Usuario"}
                    referrerPolicy="no-referrer"
                    className="w-8 h-8 rounded-full border border-[#E6DFD5] object-cover shrink-0"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-[#7A1C2E] text-white flex items-center justify-center shrink-0">
                    <UserIcon className="w-4 h-4" />
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleSignOut}
                  title="Cerrar sesión"
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#6E655F] hover:text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-1 shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Salir</span>
                </button>
              </div>
            </div>
          </header>
        )}

        {/* Mobile / Tablet Top Bar (only when app shell is visible) */}
        {showAppShell && (
          <header className="lg:hidden sticky top-0 z-30 h-13 sm:h-16 bg-[#FAF8F5]/92 backdrop-blur-md border-b border-[#E6DFD5]">
            <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4">
              <button
                type="button"
                onClick={() =>
                  isEmployee ? setActiveTab("pos") : handleOpenArticlesSection("scanner")
                }
                className="font-editorial text-2xl font-bold tracking-tight text-[#171412] whitespace-nowrap shrink-0"
              >
                CavaScan
              </button>

              <nav className="hidden md:flex items-center gap-4 text-xs font-medium text-[#6E655F] overflow-x-auto">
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
                      Inventario ({wines.length})
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveTab("articles")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === "articles"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      Artículos ({wines.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("suppliers")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === "suppliers"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      Proveedores
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("customers")}
                      className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === "customers"
                          ? "border-[#7A1C2E] text-[#171412]"
                          : "border-transparent hover:text-[#171412]"
                      }`}
                    >
                      Clientes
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

              <div className="flex items-center gap-2 shrink-0">
                <PWAInstallButton />
                {!isEmployee && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowAdminSettings(true)}
                      aria-label="Panel de administrador"
                      title="Panel de administrador (empresa, ntfy y WhatsApp)"
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <SlidersHorizontal className="w-4 h-4 text-[#7A1C2E]" />
                      <span className="hidden sm:inline">Admin</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowBackups(true)}
                      aria-label="Respaldos en la nube"
                      title="Base de datos y respaldos"
                      className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-[#171412] text-xs font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <ShieldCheck className="w-4 h-4 text-[#1E6B43]" />
                      <span className="hidden sm:inline">Nube</span>
                    </button>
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
                      className="min-h-[40px] px-4 rounded-lg bg-[#7A1C2E] text-white text-xs sm:text-sm font-medium hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                    >
                      <Download className="w-4 h-4" />
                      <span>Exportar</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </header>
        )}

      {/* Main Content Viewport */}
      <main
        className={`flex-1 w-full mx-auto px-4 sm:px-6 py-5 pb-24 md:pb-10 ${
          showAppShell
            ? sidebarCollapsed
              ? "lg:pt-20 lg:px-8 max-w-[1920px]"
              : "lg:pt-20 lg:px-7 max-w-[1720px]"
            : "max-w-7xl"
        }`}
      >
        {!authReady || (user && !tenantSessionReady) ? (
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 flex items-center justify-center gap-3 text-sm text-[#6E655F]">
            <RefreshCw className="w-4 h-4 animate-spin text-[#7A1C2E]" />
            <span>Verificando sesión, permisos y licencia en Firestore...</span>
          </div>
        ) : !tenantAccess.allowed ? (
          <div className="max-w-xl mx-auto my-10 bg-white border-2 border-[#FECACA] rounded-2xl p-7 sm:p-9 shadow-sm flex flex-col gap-5">
            <div className="w-12 h-12 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] flex items-center justify-center">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-[11px] font-mono uppercase tracking-widest text-[#B91C1C] font-bold">
                {tenantAccess.reason === "expired"
                  ? "Licencia vencida"
                  : tenantAccess.reason === "employee_paused"
                    ? "Acceso de empleado pausado"
                    : "Cuenta suspendida"}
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
                  <strong className="text-[#171412]">{tenantEntitlement.storeName}</strong> · Plan{" "}
                  <strong className="uppercase">{tenantEntitlement.planId}</strong>
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleSignOut}
                className="min-h-[42px] px-4 rounded-xl bg-[#171412] text-white text-xs font-semibold hover:bg-[#3A3531] inline-flex items-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                <span>Cerrar sesión</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Authenticated Cloud Sync Strip & Save Confirmation (Mobile / Tablet) */}
            <div className="mb-4 flex lg:hidden flex-wrap items-center justify-between gap-2 text-xs text-[#6E655F]">
              <div className="flex items-center gap-2 min-w-0">
                {syncStatus === "saving" ? (
                  <span className="inline-flex items-center gap-1.5 text-[#7A1C2E] font-medium">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Guardando en Firestore...</span>
                  </span>
                ) : syncStatus === "error" ? (
                  <span className="inline-flex flex-wrap items-center gap-1.5 text-[#B91C1C] font-medium">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{syncMessage || "Error de guardado en la nube"}</span>
                    {syncQuotaExceeded && (
                      <a
                        href={FIRESTORE_UPGRADE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline font-semibold text-[#7A1C2E] hover:text-[#9E2A3F]"
                      >
                        Ampliar plan en Firebase
                      </a>
                    )}
                  </span>
                ) : syncStatus === "saved" ? (
                  <span className="inline-flex items-center gap-1.5 text-[#1E6B43] font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{syncMessage || "Guardado en la nube"}</span>
                  </span>
                ) : (
                  <span className="truncate">
                    Sesión activa: <strong className="text-[#171412] font-medium">{user?.email}</strong>
                    {isEmployee && " (Empleado)"}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleSignOut}
                className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#6E655F] hover:text-[#171412] inline-flex items-center gap-1.5 shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Salir</span>
              </button>
            </div>

            {/* 1. ARTICULOS */}
            {activeTab === "articles" && (
              <div className="flex flex-col gap-4">
                {isEmployee ? (
                  <div className="bg-white border border-[#E6DFD5] rounded-2xl px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#171412] inline-flex items-center gap-2">
                      <ListChecks className="w-4 h-4 text-[#7A1C2E]" />
                      <span>Inventario de productos ({wines.length})</span>
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-[#FAF8F5] border border-[#E6DFD5] text-[#6E655F] font-medium">
                      Solo lectura (Empleado)
                    </span>
                  </div>
                ) : (
                  <div className="bg-white border border-[#E6DFD5] rounded-2xl p-2 flex flex-wrap items-center gap-1.5">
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
                    <button
                      type="button"
                      onClick={() => setShowListImport(true)}
                      className="min-h-[36px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 text-[#564243] hover:bg-[#FAF8F5]"
                    >
                      <FileUp className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      <span>Cargar PDF o imagen</span>
                    </button>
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
                      <span>Inventario ({wines.length})</span>
                    </button>
                  </div>
                )}

                {!isEmployee && articlesSubTab === "manual" && (
                  <ManualArticleView
                    wines={wines}
                    suppliers={suppliers}
                    onCreateWine={handleCreateManualWine}
                    onOpenWineDetail={(wine) => setSelectedWineState({ wine })}
                    onGoToInventory={handleOpenInventoryTab}
                  />
                )}

                {!isEmployee && articlesSubTab === "scanner" && (
                  <CameraScanner
                    wines={wines}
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
                    onRetryJob={retryJob}
                    onManualLoadJob={handleManualLoadFromJob}
                    onDismissJob={dismissJob}
                    onClearFinishedJobs={clearFinishedJobs}
                    onSelectWine={(wine) => setSelectedWineState({ wine })}
                    onGoToInventory={handleOpenInventoryTab}
                    onOpenListImport={() => setShowListImport(true)}
                  />
                )}

                {(isEmployee || articlesSubTab === "inventory") && (
                  <InventoryView
                    wines={wines}
                    suppliers={suppliers}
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
                    onRetryJob={retryJob}
                    onRetryAllErrorJobs={retryAllErrorJobs}
                    onManualLoadJob={handleManualLoadFromJob}
                    onDismissJob={dismissJob}
                    onClearFinishedJobs={clearFinishedJobs}
                    onUpdateWine={handleUpdateWine}
                    onBatchUpdatePrices={handleBatchUpdateWinePrices}
                    onDeleteWine={handleDeleteWine}
                    onClearAll={handleClearAll}
                    onSelectWine={(wine, options) => {
                      if (isEmployee) return;
                      setSelectedWineState({
                        wine,
                        autoSearchImages: options?.openImagePicker,
                      });
                    }}
                    onGoToScanner={() => handleOpenArticlesSection("scanner")}
                    onOpenListImport={() => setShowListImport(true)}
                    listImportStatus={{
                      isRunning: listImport.stats.isRunning,
                      done: listImport.stats.done,
                      total: listImport.stats.total,
                      fileName: listImport.fileName,
                    }}
                    readOnlyEmployee={isEmployee}
                  />
                )}
              </div>
            )}

            {/* 2. PROVEEDORES */}
            {!isEmployee && activeTab === "suppliers" && (
              <SuppliersView
                activeSubTab={suppliersSubTab}
                onChangeSubTab={setSuppliersSubTab}
                suppliers={suppliers}
                wines={wines}
                purchases={purchases}
                supplierPayments={supplierPayments}
                preselectedPaymentTarget={preselectedPaymentTarget}
                onClearPreselectedPaymentTarget={() => setPreselectedPaymentTarget(null)}
                onSaveSupplier={handleSaveSupplier}
                onDeleteSupplier={handleDeleteSupplier}
                onCreateSupplierPayment={handleCreateSupplierPayment}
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
              />
            )}

            {/* 3. CLIENTES */}
            {!isEmployee && activeTab === "customers" && (
              <CustomersView
                activeSubTab={customersSubTab}
                onChangeSubTab={setCustomersSubTab}
                customers={customers}
                debtMovements={customerDebtMovements}
                posSales={posSales}
                onSaveCustomer={handleSaveCustomer}
                onDeleteCustomer={handleDeleteCustomer}
                onCreateDebtMovement={handleCreateCustomerDebtMovement}
                onDeleteDebtMovement={handleDeleteCustomerDebtMovement}
              />
            )}

            {/* 4. COMPRAS */}
            {!isEmployee && activeTab === "purchases" && (
              <PurchasesView
                activeSubTab={purchasesSubTab}
                onChangeSubTab={setPurchasesSubTab}
                suppliers={suppliers}
                wines={wines}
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
                onGoToPayPurchase={(supId, purchaseId) => {
                  setPreselectedPurchaseSupplierId(supId);
                  setPreselectedPaymentTarget({ supplierId: supId, purchaseId });
                  setActiveTab("suppliers");
                  setSuppliersSubTab("payments");
                  setExpandedSidebarGroup("suppliers");
                }}
                onGoToManualArticle={() => handleOpenArticlesSection("manual")}
              />
            )}

            {/* 5. VENTAS */}
            {!isEmployee && activeTab === "sales" && (
              canUsePos ? (
                <SalesView
                  wines={wines}
                  sales={posSales}
                  ticketTemplate={posConfig}
                  onUpdateSale={handleUpdatePosSale}
                  onDeleteSale={handleDeletePosSale}
                  onVoidSale={handleVoidPosSale}
                  onTriggerSystemPrint={handleTriggerSystemPrint}
                  onGoToPos={() => setActiveTab("pos")}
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
                  wines={wines}
                  sales={posSales}
                  customers={customers}
                  ticketTemplate={posConfig}
                  savingTemplate={savingPosConfig}
                  onSaveTicketTemplate={handleSavePosConfig}
                  onCompleteSale={handleCompletePosSale}
                  onTriggerSystemPrint={handleTriggerSystemPrint}
                  onOpenWineDetail={
                    isEmployee ? undefined : (wine) => setSelectedWineState({ wine })
                  }
                  onGoToSales={isEmployee ? undefined : () => setActiveTab("sales")}
                  pendingWebOrder={pendingWebOrderForPos}
                  onClearPendingWebOrder={() => setPendingWebOrderForPos(null)}
                  onWebOrderBilled={handleWebOrderBilled}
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

            {/* 7. PEDIDOS WEB */}
            {activeTab === "orders" && (
              canUseWebOrders ? (
                <WebOrdersView
                  orders={webOrders}
                  wines={wines}
                  soundMuted={soundMuted}
                  onToggleSoundMute={handleToggleSoundMuted}
                  onConfirmOrder={handleConfirmWebOrder}
                  onSendToPos={handleSendWebOrderToPos}
                  onCancelOrder={handleCancelWebOrder}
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
                  wines={wines}
                  customLists={customLists}
                  publishedCatalog={publishedCatalog}
                  onOpenPublishCatalog={(initialListId) => {
                    setPublishCatalogInitialListId(initialListId || activeListId);
                    setShowPublishCatalog(true);
                  }}
                  onOpenAdminSettings={() => setShowAdminSettings(true)}
                  onSaveShippingZones={handleSaveShippingZones}
                  onAddWineFromStoreSearch={(wine) => {
                    handleWineScanned(wine, true);
                  }}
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
              />
            )}

            {/* 10. EXPORTAR */}
            {!isEmployee && activeTab === "export" && (
              canUseAdvancedReports ? (
                <ExportView
                  wines={wines}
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
                  if (options?.articlesSubTab) setArticlesSubTab(options.articlesSubTab);
                  if (options?.suppliersSubTab) setSuppliersSubTab(options.suppliersSubTab);
                  if (options?.customersSubTab) setCustomersSubTab(options.customersSubTab);
                  if (options?.purchasesSubTab) setPurchasesSubTab(options.purchasesSubTab);
                }}
              />
            )}

            {/* 12. SUPER-ADMIN CONSOLE */}
            {isSuperAdmin && activeTab === "superadmin" && user && (
              <SuperAdminView currentUserEmail={user.email || ""} />
            )}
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
            <div className="grid grid-cols-3 items-center h-15">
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
                onClick={() => setActiveTab("orders")}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
                  activeTab === "orders" ? "text-[#7A1C2E]" : "text-[#6E655F]"
                }`}
              >
                <ClipboardList className="w-5 h-5" />
                {pendingWebOrdersCount > 0 && (
                  <span className="absolute top-1.5 right-6 min-w-[16px] h-4 px-1 rounded-full bg-[#DC2626] text-white font-mono text-[9px] font-bold flex items-center justify-center tabular-nums">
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
                  Inventario
                </span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-5 items-center h-15">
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
                onClick={() => setActiveTab("purchases")}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
                  activeTab === "purchases" ? "text-[#7A1C2E]" : "text-[#6E655F]"
                }`}
              >
                <ShoppingBag className="w-5 h-5" />
                <span className="text-[10px] font-medium whitespace-nowrap">
                  Compras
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
                  activeTab === "suppliers" ||
                  activeTab === "customers" ||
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
                {pendingWebOrdersCount > 0 && (
                  <span className="absolute top-1.5 right-3.5 min-w-[16px] h-4 px-1 rounded-full bg-[#DC2626] text-white font-mono text-[9px] font-bold flex items-center justify-center tabular-nums">
                    {pendingWebOrdersCount}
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
          autoSearchImages={Boolean(selectedWineState.autoSearchImages)}
          isNewDraft={Boolean(selectedWineState.sourceErrorJobId)}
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
        />
      )}

      {/* Cloud Backups & Safe Restore Modal (Owner only) */}
      {showAppShell && !isEmployee && showBackups && tenantUid && user && (
        <BackupRecoveryModal
          uid={tenantUid}
          userEmail={user.email || ""}
          wines={wines}
          lists={customLists}
          onClose={() => setShowBackups(false)}
        />
      )}

      {/* Publish Public Catalog Modal (Owner only) */}
      {showAppShell && !isEmployee && showPublishCatalog && canUseCatalog && user && (
        <PublishCatalogModal
          wines={wines}
          customLists={customLists}
          initialListId={publishCatalogInitialListId}
          publishedCatalog={publishedCatalog}
          onPublish={handlePublishPublicCatalog}
          onOpenAdminSettings={() => setShowAdminSettings(true)}
          onClose={() => setShowPublishCatalog(false)}
        />
      )}

      {/* Owner Admin Settings Modal (Owner only) */}
      {showAppShell && !isEmployee && showAdminSettings && user && (
        <AdminSettingsModal
          publishedCatalog={publishedCatalog}
          onSaveSettings={handleSaveAdminSettings}
          onOpenPublishCatalog={() => {
            setPublishCatalogInitialListId(activeListId);
            setShowPublishCatalog(true);
          }}
          onClose={() => setShowAdminSettings(false)}
        />
      )}

      {/* Import List (PDF / Image) Modal (Owner only) */}
      {showAppShell && !isEmployee && showListImport && (
        <ListImportModal
          phase={listImport.phase}
          fileName={listImport.fileName}
          errorMessage={listImport.errorMessage}
          items={listImport.items}
          stats={listImport.stats}
          onStartFile={(file, opts) => {
            void listImport.processFile(file, opts);
          }}
          onCancelImport={listImport.cancelImport}
          onReset={listImport.resetImport}
          onClose={() => setShowListImport(false)}
          onGoToInventory={() => {
            setShowListImport(false);
            setActiveListId("all");
            setActiveTab("articles");
            setArticlesSubTab("inventory");
            setExpandedSidebarGroup("articles");
          }}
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
              template={printReceiptJob.template}
              printMode
            />
          </div>,
          document.body
        )}
    </div>
  );
}
