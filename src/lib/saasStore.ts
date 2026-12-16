import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  limit,
  orderBy,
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
  fetchIsSuperAdminClaim,
  handleFirestoreError,
  isFirestoreOfflineError,
  isFirestoreQuotaError,
  OperationType,
  subscribeIndexedQueryWithFallback,
  subscribeResilientDoc,
  subscribeResilientQuery,
} from "./firebase";
import { idbGetTenantSnapshot, idbSaveTenantSnapshot } from "../db/localDb";
import { sanitizeFirestoreId } from "./firestoreStore";
import {
  DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS,
  DEFAULT_GRANULAR_PERMISSIONS,
  DEFAULT_PENDING_TENANT_CONFIG,
  getCurrentArgentinaMonthKey,
  getPlanPresetConfig,
  getTenantAiUsageDocId,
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
  type TenantAiUsage,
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

export function normalizeSaasTenantStatus(rawStatus: unknown): SaasTenantStatus {
  if (rawStatus === "active") return "active";
  if (rawStatus === "suspended") return "suspended";
  return "pending";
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

  const status = normalizeSaasTenantStatus(data.status);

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
    quotes: typeof modRaw.quotes === "boolean" ? modRaw.quotes : defaultMod,
    arcaFiscal: typeof modRaw.arcaFiscal === "boolean" ? modRaw.arcaFiscal : defaultMod,
    auditTrail: typeof modRaw.auditTrail === "boolean" ? modRaw.auditTrail : defaultMod,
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
    arcaFiscal: {
      view: typeof gpRaw.arcaFiscal?.view === "boolean" ? gpRaw.arcaFiscal.view : DEFAULT_GRANULAR_PERMISSIONS.arcaFiscal!.view,
      issue: typeof gpRaw.arcaFiscal?.issue === "boolean" ? gpRaw.arcaFiscal.issue : DEFAULT_GRANULAR_PERMISSIONS.arcaFiscal!.issue,
      creditNote: typeof gpRaw.arcaFiscal?.creditNote === "boolean" ? gpRaw.arcaFiscal.creditNote : DEFAULT_GRANULAR_PERMISSIONS.arcaFiscal!.creditNote,
      configure: typeof gpRaw.arcaFiscal?.configure === "boolean" ? gpRaw.arcaFiscal.configure : DEFAULT_GRANULAR_PERMISSIONS.arcaFiscal!.configure,
      cashShift: typeof gpRaw.arcaFiscal?.cashShift === "boolean" ? gpRaw.arcaFiscal.cashShift : DEFAULT_GRANULAR_PERMISSIONS.arcaFiscal!.cashShift,
      switchLedgerView: typeof gpRaw.arcaFiscal?.switchLedgerView === "boolean" ? gpRaw.arcaFiscal.switchLedgerView : DEFAULT_GRANULAR_PERMISSIONS.arcaFiscal!.switchLedgerView,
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
    limite_escaneos_mes: clampInt(
      data.limite_escaneos_mes,
      0,
      100_000,
      status === "pending" ? 0 : getPlanPresetConfig(planId).limite_escaneos_mes
    ),
    compartirEnGlobal: data.compartirEnGlobal !== false,
    maxArticulosImportacion: clampInt(
      data.maxArticulosImportacion,
      50,
      50_000,
      planId === "full" ? 10_000 : planId === "comercio" ? 2_500 : 1_000
    ),
    maxEscriturasDia: clampInt(
      data.maxEscriturasDia,
      100,
      100_000,
      planId === "full" ? 20_000 : planId === "comercio" ? 8_000 : 3_000
    ),
    disablePdfArticleImport: Boolean(data.disablePdfArticleImport),
    disablePhotoPurchaseImport: Boolean(data.disablePhotoPurchaseImport),
    disableGlobalCatalog: Boolean(data.disableGlobalCatalog),
    disableAuditPanel: Boolean(data.disableAuditPanel),
    lockAuditPanel: Boolean(data.lockAuditPanel),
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
    arcaFiscal: {
      view: typeof gpRaw.arcaFiscal?.view === "boolean" ? gpRaw.arcaFiscal.view : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.arcaFiscal!.view,
      issue: typeof gpRaw.arcaFiscal?.issue === "boolean" ? gpRaw.arcaFiscal.issue : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.arcaFiscal!.issue,
      creditNote: typeof gpRaw.arcaFiscal?.creditNote === "boolean" ? gpRaw.arcaFiscal.creditNote : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.arcaFiscal!.creditNote,
      configure: typeof gpRaw.arcaFiscal?.configure === "boolean" ? gpRaw.arcaFiscal.configure : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.arcaFiscal!.configure,
      cashShift: typeof gpRaw.arcaFiscal?.cashShift === "boolean" ? gpRaw.arcaFiscal.cashShift : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.arcaFiscal!.cashShift,
      switchLedgerView: typeof gpRaw.arcaFiscal?.switchLedgerView === "boolean" ? gpRaw.arcaFiscal.switchLedgerView : DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS.arcaFiscal!.switchLedgerView,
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
      : "transferencia";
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
    transferReference: clampStr(data.transferReference, 120),
    transferSenderName: clampStr(data.transferSenderName, 120),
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
  const superAdmin = await fetchIsSuperAdminClaim(user);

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
  const superAdmin = await fetchIsSuperAdminClaim(user);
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
        limite_escaneos_mes: DEFAULT_PENDING_TENANT_CONFIG.limite_escaneos_mes,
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
    limite_escaneos_mes: preset.limite_escaneos_mes,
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
      if (superAdmin && parsed.status !== "active") {
        await updateDoc(ref, {
          planId: preset.planId,
          status: "active",
          modules: preset.modules,
          limite_productos: preset.limite_productos,
          limite_ventas_mes: preset.limite_ventas_mes,
          limite_empleados: preset.limite_empleados,
          limite_escaneos_mes: preset.limite_escaneos_mes,
          updatedAt: serverTimestamp(),
        });
        const activated: SaasTenant = {
          ...parsed,
          planId: preset.planId,
          status: "active",
          modules: preset.modules,
          limite_productos: preset.limite_productos,
          limite_ventas_mes: preset.limite_ventas_mes,
          limite_empleados: preset.limite_empleados,
          limite_escaneos_mes: preset.limite_escaneos_mes,
          updatedAt: nowIso,
        };
        saveCachedSaasTenant(safeUid, activated);
        return activated;
      }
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
      limite_escaneos_mes: preset.limite_escaneos_mes,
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

export async function refreshTenantEntitlementFromServer(
  tenantUid: string
): Promise<SaasTenant | null> {
  if (!tenantUid || (typeof navigator !== "undefined" && navigator.onLine === false)) {
    return null;
  }
  const safeUid = sanitizeFirestoreId(tenantUid, "user");
  try {
    const snap = await getDocFromServer(doc(db, "saasTenants", safeUid));
    if (!snap.exists()) return null;
    const parsed = docToSaasTenant(snap.id, snap.data() as Record<string, unknown>);
    saveCachedSaasTenant(safeUid, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export async function revalidateUserTenantSessionFromServer(
  user: User
): Promise<ResolvedTenantSession | null> {
  if (!user || (typeof navigator !== "undefined" && navigator.onLine === false)) {
    return null;
  }
  const emailLower = normalizeEmailDocId(user.email || "");
  const superAdmin = await fetchIsSuperAdminClaim(user);
  if (superAdmin || !isValidEmployeeEmailFormat(emailLower)) {
    return null;
  }
  try {
    const empSnap = await getDocFromServer(doc(db, "employeeDirectory", emailLower));
    if (empSnap.exists()) {
      const emp = docToEmployeeLink(empSnap.id, empSnap.data() as Record<string, unknown>);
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
    const ownerSession: ResolvedTenantSession = {
      userUid: user.uid,
      userEmail: emailLower,
      role: "owner",
      cuentaPadreId: user.uid,
      isSuperAdmin: false,
      employeeRecord: null,
      accessBlockedReason: null,
    };
    saveCachedTenantSession(user.uid, ownerSession);
    return ownerSession;
  } catch {
    return null;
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
        onData(snap.metadata.fromCache ? loadCachedSaasTenant(safeUid) : null);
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
  onError: (err: unknown) => void,
  maxItems = 150
): () => void {
  const safeLimit = Math.max(20, Math.min(500, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, "saasTenants"),
    orderBy("updatedAt", "desc"),
    limit(safeLimit)
  );
  const fallbackQ = query(collection(db, "saasTenants"), limit(safeLimit));
  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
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
  onError: (err: unknown) => void,
  maxItems = 150
): () => void {
  const safeLimit = Math.max(20, Math.min(500, Math.round(maxItems)));
  const indexedQ = query(
    collection(db, "planRequests"),
    orderBy("createdAt", "desc"),
    limit(safeLimit)
  );
  const fallbackQ = query(collection(db, "planRequests"), limit(safeLimit));
  return subscribeIndexedQueryWithFallback(
    indexedQ,
    fallbackQ,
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
    const snap = await getDocFromServer(ref).catch(() => getDoc(ref));
    const gpIn = tenant.granularPermissions;
    const cleanGranularPermissions: GranularPermissionsMap | undefined = gpIn
      ? {
          inventory: {
            view: Boolean(gpIn.inventory?.view),
            create: Boolean(gpIn.inventory?.create),
            edit: Boolean(gpIn.inventory?.edit),
            delete: Boolean(gpIn.inventory?.delete),
            viewCost: Boolean(gpIn.inventory?.viewCost),
          },
          posSales: {
            view: Boolean(gpIn.posSales?.view),
            checkout: Boolean(gpIn.posSales?.checkout),
            applyDiscount: Boolean(gpIn.posSales?.applyDiscount),
            voidSale: Boolean(gpIn.posSales?.voidSale),
            viewCost: Boolean(gpIn.posSales?.viewCost),
          },
          purchases: {
            view: Boolean(gpIn.purchases?.view),
            register: Boolean(gpIn.purchases?.register),
            edit: Boolean(gpIn.purchases?.edit),
            delete: Boolean(gpIn.purchases?.delete),
          },
          suppliers: {
            view: Boolean(gpIn.suppliers?.view),
            create: Boolean(gpIn.suppliers?.create),
            edit: Boolean(gpIn.suppliers?.edit),
            delete: Boolean(gpIn.suppliers?.delete),
          },
          customers: {
            view: Boolean(gpIn.customers?.view),
            create: Boolean(gpIn.customers?.create),
            edit: Boolean(gpIn.customers?.edit),
            delete: Boolean(gpIn.customers?.delete),
          },
          advancedReports: {
            view: Boolean(gpIn.advancedReports?.view),
            exportReport: Boolean(gpIn.advancedReports?.exportReport),
          },
          ...(gpIn.arcaFiscal
            ? {
                arcaFiscal: {
                  view: Boolean(gpIn.arcaFiscal.view),
                  issue: Boolean(gpIn.arcaFiscal.issue),
                  creditNote: Boolean(gpIn.arcaFiscal.creditNote),
                  configure: Boolean(gpIn.arcaFiscal.configure),
                  cashShift: Boolean(gpIn.arcaFiscal.cashShift),
                  switchLedgerView: Boolean(gpIn.arcaFiscal.switchLedgerView),
                },
              }
            : {}),
        }
      : undefined;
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
        ...(typeof tenant.modules.quotes === "boolean" ? { quotes: tenant.modules.quotes } : {}),
        ...(typeof tenant.modules.arcaFiscal === "boolean"
          ? { arcaFiscal: tenant.modules.arcaFiscal }
          : {}),
        ...(typeof tenant.modules.auditTrail === "boolean"
          ? { auditTrail: tenant.modules.auditTrail }
          : {}),
      },
      ...(cleanGranularPermissions ? { granularPermissions: cleanGranularPermissions } : {}),
      limite_productos: clampInt(tenant.limite_productos, 0, 100_000, 150),
      limite_ventas_mes: clampInt(tenant.limite_ventas_mes, 0, 1_000_000, 300),
      limite_empleados: clampInt(tenant.limite_empleados, 0, 500, 1),
      limite_escaneos_mes: clampInt(tenant.limite_escaneos_mes, 0, 100_000, 0),
      compartirEnGlobal: tenant.compartirEnGlobal !== false,
      maxArticulosImportacion: clampInt(
        tenant.maxArticulosImportacion,
        50,
        50_000,
        tenant.planId === "full" ? 10_000 : tenant.planId === "comercio" ? 2_500 : 1_000
      ),
      maxEscriturasDia: clampInt(
        tenant.maxEscriturasDia,
        100,
        100_000,
        tenant.planId === "full" ? 20_000 : tenant.planId === "comercio" ? 8_000 : 3_000
      ),
      disablePdfArticleImport: Boolean(tenant.disablePdfArticleImport),
      disablePhotoPurchaseImport: Boolean(tenant.disablePhotoPurchaseImport),
      disableGlobalCatalog: Boolean(tenant.disableGlobalCatalog),
      disableAuditPanel: Boolean(tenant.disableAuditPanel),
      lockAuditPanel: Boolean(tenant.lockAuditPanel),
      notes: clampStr(tenant.notes, 1000),
      updatedAt: serverTimestamp(),
    };

    if (snap.exists()) {
      const existingData = snap.data();
      await updateDoc(ref, {
        ...payload,
        createdAt:
          existingData.createdAt instanceof Timestamp
            ? existingData.createdAt
            : serverTimestamp(),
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

export async function ensureComercioConfigDoc(
  tenantUid: string,
  tenant: Pick<
    SaasTenant,
    | "ownerUid"
    | "storeName"
    | "planId"
    | "status"
    | "compartirEnGlobal"
    | "maxArticulosImportacion"
    | "maxEscriturasDia"
    | "limite_escaneos_mes"
  >
): Promise<void> {
  const safeUid = sanitizeFirestoreId(tenantUid, "user");
  try {
    const ref = doc(db, "comercios", safeUid);
    const snap = await getDoc(ref);
    const basePayload = {
      comercioId: safeUid,
      ownerUid: safeUid,
      compartirEnGlobal: tenant.compartirEnGlobal !== false,
      nombreComercio: clampStr(tenant.storeName || "Comercio", 120),
      planId: tenant.planId,
      estado: tenant.status,
      maxArticulosImportacion:
        tenant.maxArticulosImportacion ??
        (tenant.planId === "full" ? 10_000 : tenant.planId === "comercio" ? 2_500 : 1_000),
      maxEscriturasDia:
        tenant.maxEscriturasDia ??
        (tenant.planId === "full" ? 20_000 : tenant.planId === "comercio" ? 8_000 : 3_000),
      maxIaMes: Math.max(0, Number(tenant.limite_escaneos_mes) || 0),
      actualizadoEn: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, {
        ...basePayload,
        creadoEn: serverTimestamp(),
      });
    }
  } catch {
    // Non-blocking sync to v2 tenant root
  }
}

export async function updateComercioCompartirGlobal(
  tenantUid: string,
  compartirEnGlobal: boolean
): Promise<void> {
  const safeUid = sanitizeFirestoreId(tenantUid, "user");
  const nextVal = Boolean(compartirEnGlobal);
  try {
    await updateDoc(doc(db, "saasTenants", safeUid), {
      compartirEnGlobal: nextVal,
      updatedAt: serverTimestamp(),
    });
    await setDoc(
      doc(db, "comercios", safeUid),
      {
        comercioId: safeUid,
        ownerUid: safeUid,
        compartirEnGlobal: nextVal,
        actualizadoEn: serverTimestamp(),
      },
      { merge: true }
    );
    const cached = loadCachedSaasTenant(safeUid);
    if (cached) {
      saveCachedSaasTenant(safeUid, {
        ...cached,
        compartirEnGlobal: nextVal,
        updatedAt: new Date().toISOString(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `saasTenants/${safeUid}`);
  }
}

export function subscribeSaasGlobalConfig(
  onData: (config: SaasGlobalConfig) => void,
  onError: (err: unknown) => void
): () => void {
  const path = "saasPlatformConfig/global";
  const emptyConfig = (): SaasGlobalConfig => ({
    disablePdfArticleImportGlobal: false,
    disablePhotoPurchaseImportGlobal: false,
    disableGlobalCatalogGlobal: false,
    disableAuditPanelGlobal: false,
    lockAuditPanelGlobal: false,
    bankTransferHolder: "",
    bankTransferCuit: "",
    bankTransferBank: "",
    bankTransferCbu: "",
    bankTransferAlias: "",
    bankTransferWhatsapp: "",
    bankTransferInstructions: "",
    updatedAt: new Date().toISOString(),
  });
  return subscribeResilientDoc(
    doc(db, "saasPlatformConfig", "global"),
    (snap) => {
      if (!snap.exists()) {
        onData(emptyConfig());
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      onData({
        disablePdfArticleImportGlobal: Boolean(data.disablePdfArticleImportGlobal),
        disablePhotoPurchaseImportGlobal: Boolean(data.disablePhotoPurchaseImportGlobal),
        disableGlobalCatalogGlobal: Boolean(data.disableGlobalCatalogGlobal),
        disableAuditPanelGlobal: Boolean(data.disableAuditPanelGlobal),
        lockAuditPanelGlobal: Boolean(data.lockAuditPanelGlobal),
        bankTransferHolder: clampStr(data.bankTransferHolder, 120),
        bankTransferCuit: clampStr(data.bankTransferCuit, 32),
        bankTransferBank: clampStr(data.bankTransferBank, 120),
        bankTransferCbu: clampStr(data.bankTransferCbu, 40),
        bankTransferAlias: clampStr(data.bankTransferAlias, 80),
        bankTransferWhatsapp: clampStr(data.bankTransferWhatsapp, 40),
        bankTransferInstructions: clampStr(data.bankTransferInstructions, 500),
        updatedAt: tsToIso(data.updatedAt),
      });
    },
    (err) => {
      if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) {
        onData(emptyConfig());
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
  disableAuditPanelGlobal?: boolean;
  lockAuditPanelGlobal?: boolean;
  bankTransferHolder?: string;
  bankTransferCuit?: string;
  bankTransferBank?: string;
  bankTransferCbu?: string;
  bankTransferAlias?: string;
  bankTransferWhatsapp?: string;
  bankTransferInstructions?: string;
}): Promise<void> {
  const path = "saasPlatformConfig/global";
  try {
    const ref = doc(db, "saasPlatformConfig", "global");
    await setDoc(ref, {
      disablePdfArticleImportGlobal: Boolean(config.disablePdfArticleImportGlobal),
      disablePhotoPurchaseImportGlobal: Boolean(config.disablePhotoPurchaseImportGlobal),
      disableGlobalCatalogGlobal: Boolean(config.disableGlobalCatalogGlobal),
      disableAuditPanelGlobal: Boolean(config.disableAuditPanelGlobal),
      lockAuditPanelGlobal: Boolean(config.lockAuditPanelGlobal),
      bankTransferHolder: clampStr(config.bankTransferHolder ?? "", 120),
      bankTransferCuit: clampStr(config.bankTransferCuit ?? "", 32),
      bankTransferBank: clampStr(config.bankTransferBank ?? "", 120),
      bankTransferCbu: clampStr(config.bankTransferCbu ?? "", 40),
      bankTransferAlias: clampStr(config.bankTransferAlias ?? "", 80),
      bankTransferWhatsapp: clampStr(config.bankTransferWhatsapp ?? "", 40),
      bankTransferInstructions: clampStr(config.bankTransferInstructions ?? "", 500),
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
  paymentGateway?: PaymentGatewayChoice;
  transferReference?: string;
  transferSenderName?: string;
  applicantUid?: string;
  notes?: string;
}): Promise<PlanRequest> {
  const plan = SAAS_PLANS.find((p) => p.id === input.planId) ?? SAAS_PLANS[1];
  const storeName = clampStr(input.storeName, 120);
  const contactEmail = normalizeEmailDocId(input.contactEmail);
  const whatsapp = clampStr(input.whatsapp, 30).replace(/[^+\d\s()-]/g, "");
  const gateway: PaymentGatewayChoice = input.paymentGateway || "transferencia";
  const transferReference = clampStr(input.transferReference || "", 120);
  const transferSenderName = clampStr(input.transferSenderName || "", 120);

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
      paymentGateway: gateway,
      transferReference,
      transferSenderName,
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
      paymentGateway: gateway,
      transferReference,
      transferSenderName,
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

function docToTenantAiUsage(id: string, data: Record<string, unknown>): TenantAiUsage {
  const monthKey = clampStr(data.monthKey, 16) || getCurrentArgentinaMonthKey();
  return {
    id,
    ownerId: clampStr(data.ownerId, 128),
    monthKey,
    usedScans: clampInt(data.usedScans, 0, 1_000_000, 0),
    labelScans: clampInt(data.labelScans, 0, 1_000_000, 0),
    listPagesScanned: clampInt(data.listPagesScanned, 0, 1_000_000, 0),
    invoicePagesScanned: clampInt(data.invoicePagesScanned, 0, 1_000_000, 0),
    lastScanAt: tsToIso(data.lastScanAt || data.updatedAt),
    createdAt: tsToIso(data.createdAt),
    updatedAt: tsToIso(data.updatedAt),
  };
}

export function subscribeTenantAiUsage(
  ownerUid: string,
  monthKey: string,
  onData: (usage: TenantAiUsage | null) => void,
  onError?: (err: unknown) => void
): () => void {
  const safeUid = sanitizeFirestoreId(ownerUid, "user");
  const docId = getTenantAiUsageDocId(safeUid, monthKey);
  const path = `tenantAiUsage/${docId}`;
  return subscribeResilientDoc(
    doc(db, "tenantAiUsage", docId),
    (snap) => {
      if (!snap.exists()) {
        onData({
          id: docId,
          ownerId: safeUid,
          monthKey,
          usedScans: 0,
          labelScans: 0,
          listPagesScanned: 0,
          invoicePagesScanned: 0,
          lastScanAt: "",
          createdAt: "",
          updatedAt: "",
        });
        return;
      }
      onData(docToTenantAiUsage(snap.id, snap.data() as Record<string, unknown>));
    },
    (err) => {
      if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) return;
      onError?.(err);
    },
    path
  );
}

export function subscribeAllCurrentMonthAiUsage(
  monthKey: string,
  onData: (usageByOwner: Record<string, TenantAiUsage>) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, "tenantAiUsage"), where("monthKey", "==", monthKey));
  return subscribeResilientQuery(
    q,
    (snap) => {
      const map: Record<string, TenantAiUsage> = {};
      for (const d of snap.docs) {
        const item = docToTenantAiUsage(d.id, d.data() as Record<string, unknown>);
        if (item.ownerId) {
          map[item.ownerId] = item;
        }
      }
      onData(map);
    },
    (err) => {
      if (isFirestoreOfflineError(err) || isFirestoreQuotaError(err)) return;
      onError?.(err);
    },
    `tenantAiUsage(${monthKey})`
  );
}

export async function resetTenantMonthlyAiUsageBySuperAdmin(
  ownerUid: string,
  monthKey: string = getCurrentArgentinaMonthKey()
): Promise<void> {
  const safeUid = sanitizeFirestoreId(ownerUid, "user");
  const docId = getTenantAiUsageDocId(safeUid, monthKey);
  const path = `tenantAiUsage/${docId}`;
  const ref = doc(db, "tenantAiUsage", docId);
  try {
    const snap = await getDocFromServer(ref).catch(() => getDoc(ref));
    if (snap.exists()) {
      const existingData = snap.data() as Record<string, unknown>;
      await updateDoc(ref, {
        usedScans: 0,
        labelScans: 0,
        listPagesScanned: 0,
        invoicePagesScanned: 0,
        lastScanAt: new Date().toISOString(),
        updatedAt: serverTimestamp(),
        createdAt:
          existingData.createdAt instanceof Timestamp
            ? existingData.createdAt
            : serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: docId,
        ownerId: safeUid,
        monthKey,
        usedScans: 0,
        labelScans: 0,
        listPagesScanned: 0,
        invoicePagesScanned: 0,
        lastScanAt: new Date().toISOString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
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
