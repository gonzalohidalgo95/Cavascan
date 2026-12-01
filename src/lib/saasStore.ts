import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from "firebase/firestore";
import type { User } from "firebase/auth";
import {
  db,
  handleFirestoreError,
  isFirestoreOfflineError,
  isFirestoreQuotaError,
  OperationType,
  subscribeResilientDoc,
  subscribeResilientQuery,
} from "./firebase";
import { idbGetTenantSnapshot, idbSaveTenantSnapshot } from "../db/localDb";
import { sanitizeFirestoreId } from "./firestoreStore";
import {
  DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS,
  DEFAULT_GRANULAR_PERMISSIONS,
  DEFAULT_PENDING_TENANT_CONFIG,
  getPlanPresetConfig,
  isSuperAdminEmail,
  SAAS_PLANS,
  type EmployeeLink,
  type GranularPermissionsMap,
  type PaymentGatewayChoice,
  type PlanRequest,
  type PlanRequestStatus,
  type ResolvedTenantSession,
  type SaasGlobalConfig,
  type SaasModuleFlags,
  type SaasPlanId,
  type SaasTenant,
  type SaasTenantStatus,
} from "../types/saas";

function clampStr(val: unknown, maxLen: number): string {
  if (typeof val !== "string") return "";
  return val.trim().slice(0, maxLen);
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function tsToIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === "string") return value;
  return new Date().toISOString();
}

export function normalizeEmailDocId(email: string): string {
  return (email || "").trim().toLowerCase().slice(0, 200);
}

export function isValidEmployeeEmailFormat(email: string): boolean {
  const clean = normalizeEmailDocId(email);
  return /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(clean);
}

const SESSION_CACHE_PREFIX = "cavascan_session_cache_v1:";
const TENANT_CACHE_PREFIX = "cavascan_tenant_cache_v1:";

export function loadCachedTenantSession(userUid: string): ResolvedTenantSession | null {
  if (typeof localStorage === "undefined" || !userUid) return null;
  try {
    const raw = localStorage.getItem(`${SESSION_CACHE_PREFIX}${userUid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ResolvedTenantSession;
    if (!parsed || typeof parsed.cuentaPadreId !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedTenantSession(
  userUid: string,
  session: ResolvedTenantSession
): void {
  if (!userUid) return;
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(`${SESSION_CACHE_PREFIX}${userUid}`, JSON.stringify(session));
    } catch {
      // Ignore storage quota
    }
  }
  void idbSaveTenantSnapshot(userUid, "authTenantSession", session);
}

export async function loadCachedTenantSessionAsync(
  userUid: string
): Promise<ResolvedTenantSession | null> {
  const fromLs = loadCachedTenantSession(userUid);
  if (fromLs) return fromLs;
  if (!userUid) return null;
  const fromIdb = await idbGetTenantSnapshot<ResolvedTenantSession>(
    userUid,
    "authTenantSession"
  );
  if (fromIdb && typeof fromIdb.cuentaPadreId === "string") {
    return fromIdb;
  }
  return null;
}

export function loadCachedSaasTenant(tenantUid: string): SaasTenant | null {
  if (typeof localStorage === "undefined" || !tenantUid) return null;
  try {
    const raw = localStorage.getItem(`${TENANT_CACHE_PREFIX}${tenantUid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SaasTenant;
    if (!parsed || typeof parsed.ownerUid !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedSaasTenant(tenantUid: string, tenant: SaasTenant): void {
  if (!tenantUid) return;
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(`${TENANT_CACHE_PREFIX}${tenantUid}`, JSON.stringify(tenant));
    } catch {
      // Ignore storage quota
    }
  }
  void idbSaveTenantSnapshot(tenantUid, "authSaasTenant", tenant);
}

export async function loadCachedSaasTenantAsync(
  tenantUid: string
): Promise<SaasTenant | null> {
  const fromLs = loadCachedSaasTenant(tenantUid);
  if (fromLs) return fromLs;
  if (!tenantUid) return null;
  const fromIdb = await idbGetTenantSnapshot<SaasTenant>(
    tenantUid,
    "authSaasTenant"
  );
  if (fromIdb && typeof fromIdb.ownerUid === "string") {
    return fromIdb;
  }
  return null;
}

function docToSaasTenant(id: string, data: Record<string, unknown>): SaasTenant {
  const planIdRaw = data.planId;
  const planId: SaasPlanId =
    planIdRaw === "inicial" ||
    planIdRaw === "comercio" ||
    planIdRaw === "full" ||
    planIdRaw === "trial"
      ? planIdRaw
      : "trial";

  const status: SaasTenantStatus =
    data.status === "suspended"
      ? "suspended"
      : data.status === "pending"
        ? "pending"
        : "active";

  const defaultMod = status === "active";
  const modRaw = (data.modules as Record<string, unknown> | undefined) ?? {};
  const modules: SaasModuleFlags = {
    posSales: typeof modRaw.posSales === "boolean" ? modRaw.posSales : defaultMod,
    publicCatalog: typeof modRaw.publicCatalog === "boolean" ? modRaw.publicCatalog : defaultMod,
    webOrders: typeof modRaw.webOrders === "boolean" ? modRaw.webOrders : defaultMod,
    advancedReports: typeof modRaw.advancedReports === "boolean" ? modRaw.advancedReports : defaultMod,
    inventory: typeof modRaw.inventory === "boolean" ? modRaw.inventory : defaultMod,
    suppliers: typeof modRaw.suppliers === "boolean" ? modRaw.suppliers : defaultMod,
    customers: typeof modRaw.customers === "boolean" ? modRaw.customers : defaultMod,
    purchases: typeof modRaw.purchases === "boolean" ? modRaw.purchases : defaultMod,
    employees: typeof modRaw.employees === "boolean" ? modRaw.employees : defaultMod,
  };

  const gpRaw = (data.granularPermissions as Record<string, any> | undefined) ?? {};
  const granularPermissions: GranularPermissionsMap = {
    inventory: {
      view: typeof gpRaw.inventory?.view === "boolean" ? gpRaw.inventory.view : DEFAULT_GRANULAR_PERMISSIONS.inventory.view,
      create: typeof gpRaw.inventory?.create === "boolean" ? gpRaw.inventory.create : DEFAULT_GRANULAR_PERMISSIONS.inventory.create,
      edit: typeof gpRaw.inventory?.edit === "boolean" ? gpRaw.inventory.edit : DEFAULT_GRANULAR_PERMISSIONS.inventory.edit,
      delete: typeof gpRaw.inventory?.delete === "boolean" ? gpRaw.inventory.delete : DEFAULT_GRANULAR_PERMISSIONS.inventory.delete,
      viewCost: typeof gpRaw.inventory?.viewCost === "boolean" ? gpRaw.inventory.viewCost : DEFAULT_GRANULAR_PERMISSIONS.inventory.viewCost,
    },
    posSales: {
      view: typeof gpRaw.posSales?.view === "boolean" ? gpRaw.posSales.view : DEFAULT_GRANULAR_PERMISSIONS.posSales.view,
      checkout: typeof gpRaw.posSales?.checkout === "boolean" ? gpRaw.posSales.checkout : DEFAULT_GRANULAR_PERMISSIONS.posSales.checkout,
      applyDiscount: typeof gpRaw.posSales?.applyDiscount === "boolean" ? gpRaw.posSales.applyDiscount : DEFAULT_GRANULAR_PERMISSIONS.posSales.applyDiscount,
      voidSale: typeof gpRaw.posSales?.voidSale === "boolean" ? gpRaw.posSales.voidSale : DEFAULT_GRANULAR_PERMISSIONS.posSales.voidSale,
      viewCost: typeof gpRaw.posSales?.viewCost === "boolean" ? gpRaw.posSales.viewCost : DEFAULT_GRANULAR_PERMISSIONS.posSales.viewCost,
    },
    purchases: {
      view: typeof gpRaw.purchases?.view === "boolean" ? gpRaw.purchases.view : DEFAULT_GRANULAR_PERMISSIONS.purchases.view,
      register: typeof gpRaw.purchases?.register === "boolean" ? gpRaw.purchases.register : DEFAULT_GRANULAR_PERMISSIONS.purchases.register,
      edit: typeof gpRaw.purchases?.edit === "boolean" ? gpRaw.purchases.edit : DEFAULT_GRANULAR_PERMISSIONS.purchases.edit,
      delete: typeof gpRaw.purchases?.delete === "boolean" ? gpRaw.purchases.delete : DEFAULT_GRANULAR_PERMISSIONS.purchases.delete,
    },
    suppliers: {
      view: typeof gpRaw.suppliers?.view === "boolean" ? gpRaw.suppliers.view : DEFAULT_GRANULAR_PERMISSIONS.suppliers.view,
      create: typeof gpRaw.suppliers?.create === "boolean" ? gpRaw.suppliers.create : DEFAULT_GRANULAR_PERMISSIONS.suppliers.create,
      edit: typeof gpRaw.suppliers?.edit === "boolean" ? gpRaw.suppliers.edit : DEFAULT_GRANULAR_PERMISSIONS.suppliers.edit,
      delete: typeof gpRaw.suppliers?.delete === "boolean" ? gpRaw.suppliers.delete : DEFAULT_GRANULAR_PERMISSIONS.suppliers.delete,
    },
    customers: {
      view: typeof gpRaw.customers?.view === "boolean" ? gpRaw.customers.view : DEFAULT_GRANULAR_PERMISSIONS.customers.view,
      create: typeof gpRaw.customers?.create === "boolean" ? gpRaw.customers.create : DEFAULT_GRANULAR_PERMISSIONS.customers.create,
      edit: typeof gpRaw.customers?.edit === "boolean" ? gpRaw.customers.edit : DEFAULT_GRANULAR_PERMISSIONS.customers.edit,
      delete: typeof gpRaw.customers?.delete === "boolean" ? gpRaw.customers.delete : DEFAULT_GRANULAR_PERMISSIONS.customers.delete,
    },
    advancedReports: {
      view: typeof gpRaw.advancedReports?.view === "boolean" ? gpRaw.advancedReports.view : DEFAULT_GRANULAR_PERMISSIONS.advancedReports.view,
      exportReport: typeof gpRaw.advancedReports?.exportReport === "boolean" ? gpRaw.advancedReports.exportReport : DEFAULT_GRANULAR_PERMISSIONS.advancedReports.exportReport,
    },
  };

  return {
    ownerUid: clampStr(data.ownerUid, 128) || id,
    ownerEmail: clampStr(data.ownerEmail, 200),
    storeName: clampStr(data.storeName, 120),
    planId,
    status,
    expiresAt: clampStr(data.expiresAt, 32),
    modules,
    granularPermissions,
    limite_productos: clampInt(data.limite_productos, 0, 100_000, 150),
    limite_ventas_mes: clampInt(data.limite_ventas_mes, 0, 1_000_000, 300),
    limite_empleados: clampInt(data.limite_empleados, 0, 500, 2),
    disablePdfArticleImport: Boolean(data.disablePdfArticleImport),
    disablePhotoPurchaseImport: Boolean(data.disablePhotoPurchaseImport),
    disableGlobalCatalog: Boolean(data.disableGlobalCatalog),
    notes: clampStr(data.notes, 1000),
    createdAt: tsToIso(data.createdAt),
    updatedAt: tsToIso(data.updatedAt),
  };
}

function docToEmployeeLink(id: string, data: Record<string, unknown>): EmployeeLink {
  const gpRaw = (data.granularPermissions as Record<string, any> | undefined) ?? {};
  const granularPermissions: GranularPermissionsMap = {
    inventory: {
      view: typeof gpRaw.inventory?.view === "boolean" ? gpRaw.inventory.view : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.inventory.view,
      create: typeof gpRaw.inventory?.create === "boolean" ? gpRaw.inventory.create : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.inventory.create,
      edit: typeof gpRaw.inventory?.edit === "boolean" ? gpRaw.inventory.edit : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.inventory.edit,
      delete: typeof gpRaw.inventory?.delete === "boolean" ? gpRaw.inventory.delete : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.inventory.delete,
      viewCost: typeof gpRaw.inventory?.viewCost === "boolean" ? gpRaw.inventory.viewCost : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.inventory.viewCost,
    },
    posSales: {
      view: typeof gpRaw.posSales?.view === "boolean" ? gpRaw.posSales.view : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.posSales.view,
      checkout: typeof gpRaw.posSales?.checkout === "boolean" ? gpRaw.posSales.checkout : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.posSales.checkout,
      applyDiscount: typeof gpRaw.posSales?.applyDiscount === "boolean" ? gpRaw.posSales.applyDiscount : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.posSales.applyDiscount,
      voidSale: typeof gpRaw.posSales?.voidSale === "boolean" ? gpRaw.posSales.voidSale : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.posSales.voidSale,
      viewCost: typeof gpRaw.posSales?.viewCost === "boolean" ? gpRaw.posSales.viewCost : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.posSales.viewCost,
    },
    purchases: {
      view: typeof gpRaw.purchases?.view === "boolean" ? gpRaw.purchases.view : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.purchases.view,
      register: typeof gpRaw.purchases?.register === "boolean" ? gpRaw.purchases.register : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.purchases.register,
      edit: typeof gpRaw.purchases?.edit === "boolean" ? gpRaw.purchases.edit : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.purchases.edit,
      delete: typeof gpRaw.purchases?.delete === "boolean" ? gpRaw.purchases.delete : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.purchases.delete,
    },
    suppliers: {
      view: typeof gpRaw.suppliers?.view === "boolean" ? gpRaw.suppliers.view : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.suppliers.view,
      create: typeof gpRaw.suppliers?.create === "boolean" ? gpRaw.suppliers.create : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.suppliers.create,
      edit: typeof gpRaw.suppliers?.edit === "boolean" ? gpRaw.suppliers.edit : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.suppliers.edit,
      delete: typeof gpRaw.suppliers?.delete === "boolean" ? gpRaw.suppliers.delete : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.suppliers.delete,
    },
    customers: {
      view: typeof gpRaw.customers?.view === "boolean" ? gpRaw.customers.view : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.customers.view,
      create: typeof gpRaw.customers?.create === "boolean" ? gpRaw.customers.create : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.customers.create,
      edit: typeof gpRaw.customers?.edit === "boolean" ? gpRaw.customers.edit : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.customers.edit,
      delete: typeof gpRaw.customers?.delete === "boolean" ? gpRaw.customers.delete : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.customers.delete,
    },
    advancedReports: {
      view: typeof gpRaw.advancedReports?.view === "boolean" ? gpRaw.advancedReports.view : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.advancedReports.view,
      exportReport: typeof gpRaw.advancedReports?.exportReport === "boolean" ? gpRaw.advancedReports.exportReport : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.advancedReports.exportReport,
    },
  };

  return {
    id,
    email: normalizeEmailDocId(String(data.email || id)),
    displayName: clampStr(data.displayName, 120) || id,
    cuenta_padre_id: clampStr(data.cuenta_padre_id, 128),
    ownerEmail: clampStr(data.ownerEmail, 200),
    ownerStoreName: clampStr(data.ownerStoreName, 120),
    role: "employee",
    active: data.active !== false,
    granularPermissions,
    createdAt: tsToIso(data.createdAt),
    updatedAt: tsToIso(data.updatedAt),
  };
}

function docToPlanRequest(id: string, data: Record<string, unknown>): PlanRequest {
  const planIdRaw = data.planId;
  const planId: Exclude<SaasPlanId, "trial"> =
    planIdRaw === "inicial" || planIdRaw === "comercio" || planIdRaw === "full"
      ? planIdRaw
      : "comercio";
  const gwRaw = data.paymentGateway;
  const paymentGateway: PaymentGatewayChoice =
    gwRaw === "mercadopago" || gwRaw === "stripe" || gwRaw === "transferencia"
      ? gwRaw
      : "mercadopago";
  const statusRaw = data.status;
  const status: PlanRequestStatus =
    statusRaw === "contacted" ||
    statusRaw === "activated" ||
    statusRaw === "rejected"
      ? statusRaw
      : "pending";

  return {
    id,
    planId,
    planName: clampStr(data.planName, 80) || "Plan Comercio",
    monthlyPriceArs: clampInt(data.monthlyPriceArs, 0, 1_000_000_000, 0),
    storeName: clampStr(data.storeName, 120),
    contactEmail: clampStr(data.contactEmail, 200),
    whatsapp: clampStr(data.whatsapp, 30),
    paymentGateway,
    applicantUid: clampStr(data.applicantUid, 128),
    status,
    notes: clampStr(data.notes, 500),
    createdAt: tsToIso(data.createdAt),
    updatedAt: tsToIso(data.updatedAt),
  };
}

export async function resolveUserTenantSession(
  user: User
): Promise<ResolvedTenantSession> {
  const emailLower = normalizeEmailDocId(user.email || "");
  const superAdmin = isSuperAdminEmail(emailLower);

  const fallbackOwner: ResolvedTenantSession = {
    userUid: user.uid,
    userEmail: emailLower,
    role: "owner",
    cuentaPadreId: user.uid,
    isSuperAdmin: superAdmin,
    employeeRecord: null,
    accessBlockedReason: null,
  };

  if (superAdmin || !isValidEmployeeEmailFormat(emailLower)) {
    saveCachedTenantSession(user.uid, fallbackOwner);
    return fallbackOwner;
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return (await loadCachedTenantSessionAsync(user.uid)) ?? fallbackOwner;
  }

  const empPath = `employeeDirectory/${emailLower}`;
  try {
    const empSnap = await getDoc(doc(db, "employeeDirectory", emailLower));
    if (empSnap.exists()) {
      const emp = docToEmployeeLink(
        empSnap.id,
        empSnap.data() as Record<string, unknown>
      );
      if (emp.cuenta_padre_id && emp.cuenta_padre_id !== user.uid) {
        const session: ResolvedTenantSession = {
          userUid: user.uid,
          userEmail: emailLower,
          role: "employee",
          cuentaPadreId: emp.cuenta_padre_id,
          isSuperAdmin: false,
          employeeRecord: emp,
          accessBlockedReason: emp.active ? null : "employee_paused",
        };
        saveCachedTenantSession(user.uid, session);
        return session;
      }
    }
    saveCachedTenantSession(user.uid, fallbackOwner);
    return fallbackOwner;
  } catch (err) {
    if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) {
      return (await loadCachedTenantSessionAsync(user.uid)) ?? fallbackOwner;
    }
    console.warn(`Employee lookup warning (${empPath}):`, err);
    return (await loadCachedTenantSessionAsync(user.uid)) ?? fallbackOwner;
  }
}

export async function ensureSaasTenantForOwner(
  user: User,
  storeName?: string
): Promise<SaasTenant> {
  const safeUid = sanitizeFirestoreId(user.uid, "user");
  const path = `saasTenants/${safeUid}`;
  const ref = doc(db, "saasTenants", safeUid);
  const superAdmin = isSuperAdminEmail(user.email);
  const cleanEmail = normalizeEmailDocId(user.email || "");
  const cleanStoreName =
    clampStr(storeName || user.displayName || cleanEmail.split("@")[0] || "Mi Comercio", 120);

  const preset = superAdmin
    ? getPlanPresetConfig("full")
    : {
        planId: DEFAULT_PENDING_TENANT_CONFIG.planId,
        modules: { ...DEFAULT_PENDING_TENANT_CONFIG.modules },
        limite_productos: DEFAULT_PENDING_TENANT_CONFIG.limite_productos,
        limite_ventas_mes: DEFAULT_PENDING_TENANT_CONFIG.limite_ventas_mes,
        limite_empleados: DEFAULT_PENDING_TENANT_CONFIG.limite_empleados,
      };
  const initialStatus: SaasTenantStatus = superAdmin ? "active" : "pending";

  const nowIso = new Date().toISOString();
  const localFallback: SaasTenant = {
    ownerUid: safeUid,
    ownerEmail: cleanEmail,
    storeName: cleanStoreName,
    planId: preset.planId,
    status: initialStatus,
    expiresAt: "",
    modules: preset.modules,
    limite_productos: preset.limite_productos,
    limite_ventas_mes: preset.limite_ventas_mes,
    limite_empleados: preset.limite_empleados,
    notes: "",
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return (await loadCachedSaasTenantAsync(safeUid)) ?? localFallback;
  }

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const parsed = docToSaasTenant(snap.id, snap.data() as Record<string, unknown>);
      saveCachedSaasTenant(safeUid, parsed);
      return parsed;
    }

    await setDoc(ref, {
      ownerUid: safeUid,
      ownerEmail: cleanEmail,
      storeName: cleanStoreName,
      planId: preset.planId,
      status: initialStatus,
      expiresAt: "",
      modules: preset.modules,
      limite_productos: preset.limite_productos,
      limite_ventas_mes: preset.limite_ventas_mes,
      limite_empleados: preset.limite_empleados,
      notes: "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    saveCachedSaasTenant(safeUid, localFallback);
    return localFallback;
  } catch (err) {
    if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) {
      return (await loadCachedSaasTenantAsync(safeUid)) ?? localFallback;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeCurrentEmployeeLink(
  userEmail: string,
  onUpdate: (emp: EmployeeLink | null) => void
): () => void {
  const emailLower = normalizeEmailDocId(userEmail);
  if (!isValidEmployeeEmailFormat(emailLower)) {
    return () => undefined;
  }
  const path = `employeeDirectory/${emailLower}`;
  return subscribeResilientDoc(
    doc(db, "employeeDirectory", emailLower),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(docToEmployeeLink(snap.id, snap.data() as Record<string, unknown>));
    },
    (err) => {
      if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) return;
      console.warn(`Employee realtime link warning (${path}):`, err);
    },
    path
  );
}

export function subscribeTenantEntitlement(
  tenantUid: string,
  onData: (tenant: SaasTenant | null) => void,
  onError: (err: unknown) => void
): () => void {
  const safeUid = sanitizeFirestoreId(tenantUid, "user");
  const path = `saasTenants/${safeUid}`;
  return subscribeResilientDoc(
    doc(db, "saasTenants", safeUid),
    (snap) => {
      if (!snap.exists()) {
        onData(loadCachedSaasTenant(safeUid));
        return;
      }
      const parsed = docToSaasTenant(snap.id, snap.data() as Record<string, unknown>);
      saveCachedSaasTenant(safeUid, parsed);
      onData(parsed);
    },
    (err) => {
      if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) {
        const cached = loadCachedSaasTenant(safeUid);
        if (cached) onData(cached);
        return;
      }
      onError(err);
      console.warn(`Error listening ${path}:`, err);
    },
    path
  );
}

export function subscribeAllSaasTenants(
  onData: (tenants: SaasTenant[]) => void,
  onError: (err: unknown) => void
): () => void {
  return subscribeResilientQuery(
    collection(db, "saasTenants"),
    (snap) => {
      const items = snap.docs
        .map((d) => docToSaasTenant(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onData(items);
    },
    (err) => {
      onError(err);
    },
    "saasTenants"
  );
}

export function subscribePlanRequests(
  onData: (requests: PlanRequest[]) => void,
  onError: (err: unknown) => void
): () => void {
  return subscribeResilientQuery(
    collection(db, "planRequests"),
    (snap) => {
      const items = snap.docs
        .map((d) => docToPlanRequest(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(items);
    },
    (err) => {
      onError(err);
    },
    "planRequests"
  );
}

export async function updateSaasTenantBySuperAdmin(
  tenant: SaasTenant
): Promise<void> {
  const safeUid = sanitizeFirestoreId(tenant.ownerUid, "user");
  const path = `saasTenants/${safeUid}`;
  const cleanExp = clampStr(tenant.expiresAt, 32);
  if (cleanExp && !/^\d{4}-\d{2}-\d{2}$/.test(cleanExp)) {
    throw new Error("La fecha de vencimiento debe tener formato AAAA-MM-DD o estar vacía.");
  }

  try {
    const ref = doc(db, "saasTenants", safeUid);
    const snap = await getDoc(ref);
    const payload = {
      ownerUid: safeUid,
      ownerEmail: normalizeEmailDocId(tenant.ownerEmail),
      storeName: clampStr(tenant.storeName, 120) || "Comercio",
      planId: tenant.planId,
      status:
        tenant.status === "suspended"
          ? "suspended"
          : tenant.status === "pending"
            ? "pending"
            : "active",
      expiresAt: cleanExp,
      modules: {
        posSales: Boolean(tenant.modules.posSales),
        publicCatalog: Boolean(tenant.modules.publicCatalog),
        webOrders: Boolean(tenant.modules.webOrders),
        advancedReports: Boolean(tenant.modules.advancedReports),
        inventory: Boolean(tenant.modules.inventory),
        suppliers: Boolean(tenant.modules.suppliers),
        customers: Boolean(tenant.modules.customers),
        purchases: Boolean(tenant.modules.purchases),
        employees: Boolean(tenant.modules.employees),
      },
      limite_productos: clampInt(tenant.limite_productos, 0, 100_000, 150),
      limite_ventas_mes: clampInt(tenant.limite_ventas_mes, 0, 1_000_000, 300),
      limite_empleados: clampInt(tenant.limite_empleados, 0, 500, 1),
      disablePdfArticleImport: Boolean(tenant.disablePdfArticleImport),
      disablePhotoPurchaseImport: Boolean(tenant.disablePhotoPurchaseImport),
      disableGlobalCatalog: Boolean(tenant.disableGlobalCatalog),
      notes: clampStr(tenant.notes, 1000),
      updatedAt: serverTimestamp(),
    };

    if (snap.exists()) {
      const existingData = snap.data();
      await updateDoc(ref, {
        ...payload,
        createdAt: existingData.createdAt ?? serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateTenantGlobalCatalogSetting(
  tenantUid: string,
  disableGlobalCatalog: boolean
): Promise<void> {
  const safeUid = sanitizeFirestoreId(tenantUid, "user");
  const path = `saasTenants/${safeUid}`;
  try {
    await updateDoc(doc(db, "saasTenants", safeUid), {
      disableGlobalCatalog: Boolean(disableGlobalCatalog),
      updatedAt: serverTimestamp(),
    });
    const cached = loadCachedSaasTenant(safeUid);
    if (cached) {
      saveCachedSaasTenant(safeUid, {
        ...cached,
        disableGlobalCatalog: Boolean(disableGlobalCatalog),
        updatedAt: new Date().toISOString(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeSaasGlobalConfig(
  onData: (config: SaasGlobalConfig) => void,
  onError: (err: unknown) => void
): () => void {
  const path = "saasPlatformConfig/global";
  return subscribeResilientDoc(
    doc(db, "saasPlatformConfig", "global"),
    (snap) => {
      if (!snap.exists()) {
        onData({
          disablePdfArticleImportGlobal: false,
          disablePhotoPurchaseImportGlobal: false,
          disableGlobalCatalogGlobal: false,
          updatedAt: new Date().toISOString(),
        });
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      onData({
        disablePdfArticleImportGlobal: Boolean(data.disablePdfArticleImportGlobal),
        disablePhotoPurchaseImportGlobal: Boolean(data.disablePhotoPurchaseImportGlobal),
        disableGlobalCatalogGlobal: Boolean(data.disableGlobalCatalogGlobal),
        updatedAt: tsToIso(data.updatedAt),
      });
    },
    (err) => {
      if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) {
        onData({
          disablePdfArticleImportGlobal: false,
          disablePhotoPurchaseImportGlobal: false,
          disableGlobalCatalogGlobal: false,
          updatedAt: new Date().toISOString(),
        });
        return;
      }
      onError(err);
    },
    path
  );
}

export async function updateSaasGlobalConfig(config: {
  disablePdfArticleImportGlobal: boolean;
  disablePhotoPurchaseImportGlobal: boolean;
  disableGlobalCatalogGlobal?: boolean;
}): Promise<void> {
  const path = "saasPlatformConfig/global";
  try {
    const ref = doc(db, "saasPlatformConfig", "global");
    await setDoc(ref, {
      disablePdfArticleImportGlobal: Boolean(config.disablePdfArticleImportGlobal),
      disablePhotoPurchaseImportGlobal: Boolean(config.disablePhotoPurchaseImportGlobal),
      disableGlobalCatalogGlobal: Boolean(config.disableGlobalCatalogGlobal),
      updatedAt: serverTimestamp(),
    }, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createPlanRequest(input: {
  planId: Exclude<SaasPlanId, "trial">;
  storeName: string;
  contactEmail: string;
  whatsapp: string;
  paymentGateway: PaymentGatewayChoice;
  applicantUid?: string;
  notes?: string;
}): Promise<PlanRequest> {
  const plan = SAAS_PLANS.find((p) => p.id === input.planId) ?? SAAS_PLANS[1];
  const storeName = clampStr(input.storeName, 120);
  const contactEmail = normalizeEmailDocId(input.contactEmail);
  const whatsapp = clampStr(input.whatsapp, 30).replace(/[^+\d\s()-]/g, "");

  if (!storeName) {
    throw new Error("Ingresá el nombre de tu comercio o vinoteca.");
  }
  if (!isValidEmployeeEmailFormat(contactEmail)) {
    throw new Error("Ingresá un correo electrónico de Google válido.");
  }
  const waDigits = whatsapp.replace(/\D/g, "");
  if (whatsapp.length < 6 || waDigits.length < 6) {
    throw new Error("Ingresá un WhatsApp de contacto válido (mínimo 6 dígitos).");
  }

  const reqId = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `planRequests/${reqId}`;
  const nowIso = new Date().toISOString();

  try {
    await setDoc(doc(db, "planRequests", reqId), {
      id: reqId,
      planId: plan.id,
      planName: plan.name,
      monthlyPriceArs: plan.monthlyPriceArs,
      storeName,
      contactEmail,
      whatsapp,
      paymentGateway: input.paymentGateway,
      applicantUid: clampStr(input.applicantUid || "", 128),
      status: "pending",
      notes: clampStr(input.notes || "", 500),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id: reqId,
      planId: plan.id,
      planName: plan.name,
      monthlyPriceArs: plan.monthlyPriceArs,
      storeName,
      contactEmail,
      whatsapp,
      paymentGateway: input.paymentGateway,
      applicantUid: clampStr(input.applicantUid || "", 128),
      status: "pending",
      notes: clampStr(input.notes || "", 500),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updatePlanRequestBySuperAdmin(
  requestId: string,
  status: PlanRequestStatus,
  notes: string
): Promise<void> {
  const safeId = sanitizeFirestoreId(requestId, "req");
  const path = `planRequests/${safeId}`;
  try {
    await updateDoc(doc(db, "planRequests", safeId), {
      status,
      notes: clampStr(notes, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeTenantEmployees(
  ownerUid: string,
  onData: (employees: EmployeeLink[]) => void,
  onError: (err: unknown) => void
): () => void {
  const q = query(
    collection(db, "employeeDirectory"),
    where("cuenta_padre_id", "==", ownerUid)
  );
  return subscribeResilientQuery(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => docToEmployeeLink(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(list);
    },
    (err) => {
      onError(err);
    },
    `employeeDirectory(${ownerUid})`
  );
}

export async function addTenantEmployee(params: {
  ownerUid: string;
  ownerEmail: string;
  ownerStoreName: string;
  employeeEmail: string;
  displayName: string;
}): Promise<EmployeeLink> {
  const cleanEmail = normalizeEmailDocId(params.employeeEmail);
  const cleanOwnerEmail = normalizeEmailDocId(params.ownerEmail);
  const cleanName = clampStr(params.displayName, 120);

  if (!isValidEmployeeEmailFormat(cleanEmail)) {
    throw new Error("Ingresá un correo de Google válido para el empleado.");
  }
  if (cleanEmail === cleanOwnerEmail) {
    throw new Error("No podés agregarte a vos mismo como empleado.");
  }
  if (isSuperAdminEmail(cleanEmail)) {
    throw new Error("Ese correo corresponde al Super-Administrador de la plataforma.");
  }
  if (!cleanName) {
    throw new Error("Ingresá el nombre del empleado.");
  }

  const path = `employeeDirectory/${cleanEmail}`;
  const nowIso = new Date().toISOString();
  try {
    await setDoc(doc(db, "employeeDirectory", cleanEmail), {
      id: cleanEmail,
      email: cleanEmail,
      displayName: cleanName,
      cuenta_padre_id: params.ownerUid,
      ownerEmail: cleanOwnerEmail,
      ownerStoreName: clampStr(params.ownerStoreName, 120) || "Comercio",
      role: "employee",
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id: cleanEmail,
      email: cleanEmail,
      displayName: cleanName,
      cuenta_padre_id: params.ownerUid,
      ownerEmail: cleanOwnerEmail,
      ownerStoreName: clampStr(params.ownerStoreName, 120) || "Comercio",
      role: "employee",
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function toggleTenantEmployeeActive(
  employeeEmail: string,
  active: boolean
): Promise<void> {
  const cleanEmail = normalizeEmailDocId(employeeEmail);
  const path = `employeeDirectory/${cleanEmail}`;
  try {
    await updateDoc(doc(db, "employeeDirectory", cleanEmail), {
      active: Boolean(active),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeTenantEmployee(employeeEmail: string): Promise<void> {
  const cleanEmail = normalizeEmailDocId(employeeEmail);
  const path = `employeeDirectory/${cleanEmail}`;
  try {
    await deleteDoc(doc(db, "employeeDirectory", cleanEmail));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function updateEmployeeGranularPermissions(
  employeeEmail: string,
  granularPermissions: GranularPermissionsMap
): Promise<void> {
  const cleanEmail = normalizeEmailDocId(employeeEmail);
  const path = `employeeDirectory/${cleanEmail}`;
  try {
    await updateDoc(doc(db, "employeeDirectory", cleanEmail), {
      granularPermissions,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
