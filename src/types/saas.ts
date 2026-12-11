import type { PosSale } from "./wine";

export type SaasPlanId = "trial" | "inicial" | "comercio" | "full";
export type SaasTenantStatus = "pending" | "active" | "suspended";
export type PaymentGatewayChoice = "mercadopago" | "stripe" | "transferencia";
export type PlanRequestStatus = "pending" | "contacted" | "activated" | "rejected";

export interface SaasModuleFlags {
  posSales: boolean;
  publicCatalog: boolean;
  webOrders: boolean;
  advancedReports: boolean;
  inventory: boolean;
  suppliers: boolean;
  customers: boolean;
  purchases: boolean;
  employees: boolean;
  quotes?: boolean;
  arcaFiscal?: boolean;
  auditTrail?: boolean;
}

export interface GranularPermissionsMap {
  inventory: { view: boolean; create: boolean; edit: boolean; delete: boolean; viewCost: boolean };
  posSales: { view: boolean; checkout: boolean; applyDiscount: boolean; voidSale: boolean; viewCost: boolean };
  purchases: { view: boolean; register: boolean; edit: boolean; delete: boolean };
  suppliers: { view: boolean; create: boolean; edit: boolean; delete: boolean };
  customers: { view: boolean; create: boolean; edit: boolean; delete: boolean };
  advancedReports: { view: boolean; exportReport: boolean };
  arcaFiscal?: {
    view: boolean;
    issue: boolean;
    creditNote: boolean;
    configure: boolean;
    cashShift: boolean;
    switchLedgerView: boolean;
  };
}

export const DEFAULT_GRANULAR_PERMISSIONS: GranularPermissionsMap = {
  inventory: { view: true, create: true, edit: true, delete: true, viewCost: true },
  posSales: { view: true, checkout: true, applyDiscount: true, voidSale: true, viewCost: true },
  purchases: { view: true, register: true, edit: true, delete: true },
  suppliers: { view: true, create: true, edit: true, delete: true },
  customers: { view: true, create: true, edit: true, delete: true },
  advancedReports: { view: true, exportReport: true },
  arcaFiscal: {
    view: true,
    issue: true,
    creditNote: true,
    configure: true,
    cashShift: true,
    switchLedgerView: true,
  },
};

export const DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS: GranularPermissionsMap = {
  inventory: { view: true, create: false, edit: false, delete: false, viewCost: false },
  posSales: { view: true, checkout: true, applyDiscount: true, voidSale: false, viewCost: false },
  purchases: { view: false, register: false, edit: false, delete: false },
  suppliers: { view: false, create: false, edit: false, delete: false },
  customers: { view: true, create: true, edit: true, delete: false },
  advancedReports: { view: false, exportReport: false },
  arcaFiscal: {
    view: true,
    issue: true,
    creditNote: false,
    configure: false,
    cashShift: true,
    switchLedgerView: false,
  },
};

export const GRANULAR_MODULE_DEFINITIONS: Array<{
  moduleKey: keyof GranularPermissionsMap;
  title: string;
  actions: Array<{ key: string; label: string }>;
}> = [
  {
    moduleKey: "inventory",
    title: "Inventario / Artículos",
    actions: [
      { key: "view", label: "Ver listado" },
      { key: "create", label: "Crear artículo" },
      { key: "edit", label: "Editar artículo" },
      { key: "delete", label: "Eliminar artículo" },
      { key: "viewCost", label: "Ver costo y margen" },
    ],
  },
  {
    moduleKey: "posSales",
    title: "Caja / POS",
    actions: [
      { key: "view", label: "Ver Caja" },
      { key: "checkout", label: "Registrar venta / Cobrar" },
      { key: "applyDiscount", label: "Aplicar descuentos" },
      { key: "voidSale", label: "Anular ventas" },
      { key: "viewCost", label: "Ver costo en POS" },
    ],
  },
  {
    moduleKey: "arcaFiscal",
    title: "Facturación AFIP / ARCA (F9)",
    actions: [
      { key: "view", label: "Ver comprobantes fiscales" },
      { key: "issue", label: "Emitir Facturas ARCA (F9)" },
      { key: "creditNote", label: "Emitir Notas de Crédito" },
      { key: "cashShift", label: "Operar Caja Fiscal" },
      { key: "configure", label: "Configurar certificados ARCA" },
      { key: "switchLedgerView", label: "Usar atajos Alt+B / N / T" },
    ],
  },
  {
    moduleKey: "purchases",
    title: "Compras y Proveedores",
    actions: [
      { key: "view", label: "Ver compras" },
      { key: "register", label: "Registrar / Escanear factura" },
      { key: "edit", label: "Editar compras" },
      { key: "delete", label: "Eliminar compras" },
    ],
  },
  {
    moduleKey: "advancedReports",
    title: "Reportes Avanzados",
    actions: [
      { key: "view", label: "Ver analíticas" },
      { key: "exportReport", label: "Exportar Excel / PDF" },
    ],
  },
];

export interface SaasTenant {
  ownerUid: string;
  ownerEmail: string;
  storeName: string;
  planId: SaasPlanId;
  status: SaasTenantStatus;
  expiresAt: string; // "" for sin vencimiento, or YYYY-MM-DD
  modules: SaasModuleFlags;
  granularPermissions?: GranularPermissionsMap;
  limite_productos: number;
  limite_ventas_mes: number;
  limite_empleados: number;
  limite_escaneos_mes: number;
  compartirEnGlobal?: boolean;
  maxArticulosImportacion?: number;
  maxEscriturasDia?: number;
  disablePdfArticleImport?: boolean;
  disablePhotoPurchaseImport?: boolean;
  disableGlobalCatalog?: boolean;
  disableAuditPanel?: boolean;
  lockAuditPanel?: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface SaasGlobalConfig {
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
  updatedAt: string;
}

export interface TenantAiUsage {
  id: string; // `${ownerId}_${YYYYMM}`
  ownerId: string;
  monthKey: string; // "YYYY-MM"
  usedScans: number;
  labelScans: number;
  listPagesScanned: number;
  invoicePagesScanned: number;
  lastScanAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeLink {
  id: string; // lowercase email
  email: string;
  displayName: string;
  cuenta_padre_id: string;
  ownerEmail: string;
  ownerStoreName: string;
  role: "employee";
  active: boolean;
  granularPermissions?: GranularPermissionsMap;
  createdAt: string;
  updatedAt: string;
}

export interface PlanRequest {
  id: string;
  planId: Exclude<SaasPlanId, "trial">;
  planName: string;
  monthlyPriceArs: number;
  storeName: string;
  contactEmail: string;
  whatsapp: string;
  paymentGateway: PaymentGatewayChoice;
  transferReference?: string;
  transferSenderName?: string;
  applicantUid: string;
  status: PlanRequestStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface SaasPlanDefinition {
  id: Exclude<SaasPlanId, "trial">;
  name: string;
  audience: string;
  monthlyPriceArs: number;
  recommended?: boolean;
  limite_productos: number;
  limite_ventas_mes: number;
  limite_empleados: number;
  limite_escaneos_mes: number;
  modules: SaasModuleFlags;
  highlights: string[];
}

export const SAAS_PLANS: SaasPlanDefinition[] = [
  {
    id: "inicial",
    name: "Plan Inicial",
    audience: "Para emprendedores y comercios en arranque",
    monthlyPriceArs: 19900,
    limite_productos: 150,
    limite_ventas_mes: 300,
    limite_empleados: 1,
    limite_escaneos_mes: 150,
    modules: {
      posSales: true,
      publicCatalog: true,
      webOrders: false,
      advancedReports: false,
      inventory: true,
      suppliers: true,
      customers: true,
      purchases: true,
      employees: true,
      quotes: true,
      arcaFiscal: false,
      auditTrail: true,
    },
    highlights: [
      "Hasta 150 productos en inventario",
      "Hasta 300 ventas mensuales en Caja POS",
      "Hasta 150 escaneos IA mensuales (etiquetas, listas y facturas)",
      "1 cuenta de empleado incluida",
      "Catálogo Online Público y funcionamiento Offline-First",
    ],
  },
  {
    id: "comercio",
    name: "Plan Comercio",
    audience: "Para locales con venta diaria y pedidos web",
    monthlyPriceArs: 34900,
    recommended: true,
    limite_productos: 1000,
    limite_ventas_mes: 2000,
    limite_empleados: 3,
    limite_escaneos_mes: 600,
    modules: {
      posSales: true,
      publicCatalog: true,
      webOrders: true,
      advancedReports: false,
      inventory: true,
      suppliers: true,
      customers: true,
      purchases: true,
      employees: true,
      quotes: true,
      arcaFiscal: true,
      auditTrail: true,
    },
    highlights: [
      "Hasta 1.000 productos con variantes y listas de precio",
      "Hasta 2.000 ventas mensuales en Caja POS",
      "Hasta 600 escaneos IA mensuales compartidos con tu equipo",
      "Hasta 3 cuentas de empleados con permisos restringidos",
      "Pedidos Web en tiempo real, Zonas de Envío e Impresión 80mm",
    ],
  },
  {
    id: "full",
    name: "Plan Full",
    audience: "Para vinotecas, distribuidoras y operaciones multi-caja",
    monthlyPriceArs: 54900,
    limite_productos: 10000,
    limite_ventas_mes: 15000,
    limite_empleados: 15,
    limite_escaneos_mes: 2500,
    modules: {
      posSales: true,
      publicCatalog: true,
      webOrders: true,
      advancedReports: true,
      inventory: true,
      suppliers: true,
      customers: true,
      purchases: true,
      employees: true,
      quotes: true,
      arcaFiscal: true,
      auditTrail: true,
    },
    highlights: [
      "Hasta 10.000 productos con auditoría histórica de costos",
      "Hasta 15.000 ventas mensuales con múltiples medios de cobro",
      "Hasta 2.500 escaneos IA mensuales para lotes y facturas",
      "Hasta 15 cuentas de empleados + Reportes Avanzados + AFIP/ARCA",
      "Gestión completa de Proveedores, Compras, Clientes y Respaldos",
    ],
  },
];

export const DEFAULT_TRIAL_TENANT_CONFIG = {
  planId: "trial" as const,
  status: "active" as const,
  expiresAt: "",
  modules: {
    posSales: true,
    publicCatalog: true,
    webOrders: true,
    advancedReports: true,
    inventory: true,
    suppliers: true,
    customers: true,
    purchases: true,
    employees: true,
    quotes: true,
    arcaFiscal: true,
    auditTrail: true,
  },
  limite_productos: 150,
  limite_ventas_mes: 300,
  limite_empleados: 2,
  limite_escaneos_mes: 25,
};

export const DEFAULT_PENDING_TENANT_CONFIG = {
  planId: "trial" as const,
  status: "pending" as const,
  expiresAt: "",
  modules: {
    posSales: false,
    publicCatalog: false,
    webOrders: false,
    advancedReports: false,
    inventory: false,
    suppliers: false,
    customers: false,
    purchases: false,
    employees: false,
    arcaFiscal: false,
    auditTrail: false,
  },
  limite_productos: 0,
  limite_ventas_mes: 0,
  limite_empleados: 0,
  limite_escaneos_mes: 0,
};

export type UserTenantRole = "owner" | "employee";

export interface ResolvedTenantSession {
  userUid: string;
  userEmail: string;
  role: UserTenantRole;
  cuentaPadreId: string;
  isSuperAdmin: boolean;
  employeeRecord: EmployeeLink | null;
  accessBlockedReason: "employee_paused" | null;
}

export function getPlanPresetConfig(planId: SaasPlanId): {
  planId: SaasPlanId;
  modules: SaasModuleFlags;
  limite_productos: number;
  limite_ventas_mes: number;
  limite_empleados: number;
  limite_escaneos_mes: number;
} {
  if (planId === "trial") {
    return {
      planId: "trial",
      modules: { ...DEFAULT_TRIAL_TENANT_CONFIG.modules },
      limite_productos: DEFAULT_TRIAL_TENANT_CONFIG.limite_productos,
      limite_ventas_mes: DEFAULT_TRIAL_TENANT_CONFIG.limite_ventas_mes,
      limite_empleados: DEFAULT_TRIAL_TENANT_CONFIG.limite_empleados,
      limite_escaneos_mes: DEFAULT_TRIAL_TENANT_CONFIG.limite_escaneos_mes,
    };
  }
  const found = SAAS_PLANS.find((p) => p.id === planId) ?? SAAS_PLANS[1];
  return {
    planId: found.id,
    modules: { ...found.modules },
    limite_productos: found.limite_productos,
    limite_ventas_mes: found.limite_ventas_mes,
    limite_empleados: found.limite_empleados,
    limite_escaneos_mes: found.limite_escaneos_mes,
  };
}

export function getTodayLocalIsoDate(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Argentina/Buenos_Aires",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
}

export function getCurrentArgentinaMonthKey(date: Date = new Date()): string {
  try {
    const formatted = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Argentina/Buenos_Aires",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
    return formatted.slice(0, 7);
  } catch {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    return `${y}-${m}`;
  }
}

export function getTenantAiUsageDocId(ownerUid: string, monthKey: string): string {
  const safeUid = (ownerUid || "user").replace(/[^a-zA-Z0-9_-]/g, "");
  const compactMonth = monthKey.replace(/[^0-9]/g, "");
  return `${safeUid}_${compactMonth}`;
}

export function computeExtendedExpirationIso(
  currentExpiresAt: string | undefined,
  daysToAdd = 30
): string {
  const todayIso = getTodayLocalIsoDate();
  const baseIso =
    currentExpiresAt && /^\d{4}-\d{2}-\d{2}$/.test(currentExpiresAt) && currentExpiresAt > todayIso
      ? currentExpiresAt
      : todayIso;
  const [y, m, d] = baseIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + daysToAdd);
  return dt.toISOString().slice(0, 10);
}

export function isTenantExpired(tenant: SaasTenant | null | undefined): boolean {
  if (!tenant) return false;
  const exp = (tenant.expiresAt || "").trim();
  if (!exp) return false;
  return exp < getTodayLocalIsoDate();
}

export function checkTenantAccess(
  tenant: SaasTenant | null | undefined,
  session: ResolvedTenantSession | null
): { allowed: boolean; reason: "pending" | "suspended" | "expired" | "employee_paused" | null; message: string } {
  if (session?.accessBlockedReason === "employee_paused") {
    return {
      allowed: false,
      reason: "employee_paused",
      message:
        "Tu acceso como empleado está pausado por el titular de la cuenta. Pedile al dueño que lo reactive desde Gestionar Empleados.",
    };
  }
  if (session?.isSuperAdmin) {
    return { allowed: true, reason: null, message: "" };
  }
  if (!tenant) {
    return {
      allowed: false,
      reason: "pending",
      message:
        "Tu cuenta está pendiente de aprobación administrativa para operar en la plataforma.",
    };
  }
  if (tenant.status === "pending") {
    return {
      allowed: false,
      reason: "pending",
      message:
        "Tu cuenta fue registrada correctamente y aguarda aprobación del administrador o acreditación de transferencia para comenzar a operar.",
    };
  }
  if (tenant.status === "suspended") {
    return {
      allowed: false,
      reason: "suspended",
      message:
        "Esta cuenta se encuentra suspendida temporalmente. Podés informar una transferencia o comunicarte con el administrador para reactivarla.",
    };
  }
  if (isTenantExpired(tenant)) {
    return {
      allowed: false,
      reason: "expired",
      message: `La licencia del comercio venció el ${tenant.expiresAt}. Enviá el comprobante de transferencia para renovar tu plan.`,
    };
  }
  return { allowed: true, reason: null, message: "" };
}

export function isModuleEnabledForTenant(
  tenant: SaasTenant | null | undefined,
  moduleKey: keyof SaasModuleFlags,
  isSuperAdmin = false
): boolean {
  if (isSuperAdmin) return true;
  if (!tenant) return true;
  if (moduleKey === "quotes") {
    return tenant.modules.quotes ?? Boolean(tenant.modules.posSales && tenant.modules.inventory);
  }
  if (moduleKey === "arcaFiscal") {
    return tenant.modules.arcaFiscal ?? Boolean(tenant.modules.posSales && tenant.status === "active");
  }
  if (moduleKey === "auditTrail") {
    return tenant.modules.auditTrail ?? true;
  }
  return Boolean(tenant.modules[moduleKey]);
}

export function isAuditPanelLockedForTenant(
  tenant: SaasTenant | null | undefined,
  globalConfig?: SaasGlobalConfig | null
): boolean {
  return Boolean(globalConfig?.lockAuditPanelGlobal || tenant?.lockAuditPanel);
}

export function isAuditPanelEnabledForTenant(
  tenant: SaasTenant | null | undefined,
  globalConfig?: SaasGlobalConfig | null,
  isSuperAdmin = false
): boolean {
  if (isSuperAdmin) return true;
  if (isAuditPanelLockedForTenant(tenant, globalConfig)) return true;
  if (globalConfig?.disableAuditPanelGlobal) return false;
  if (tenant?.disableAuditPanel) return false;
  if (tenant && tenant.modules.auditTrail === false) return false;
  return true;
}

export function countCurrentMonthCompletedSales(sales: PosSale[]): number {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  let count = 0;
  for (const s of sales) {
    if (s.status === "voided") continue;
    const d = new Date(s.createdAt);
    if (d.getFullYear() === currentYear && d.getMonth() === currentMonth) {
      count += 1;
    }
  }
  return count;
}

export function validateCanCreateProduct(
  tenant: SaasTenant | null | undefined,
  currentProductCount: number,
  isSuperAdmin = false
): { ok: boolean; message: string } {
  if (isSuperAdmin || !tenant) return { ok: true, message: "" };
  if (tenant.status === "pending") {
    return {
      ok: false,
      message: "Tu cuenta está pendiente de aprobación por el administrador.",
    };
  }
  if (tenant.status === "suspended") {
    return {
      ok: false,
      message: "Tu cuenta está suspendida. No podés cargar nuevos artículos.",
    };
  }
  if (isTenantExpired(tenant)) {
    return {
      ok: false,
      message: `Tu licencia venció el ${tenant.expiresAt}. Renová tu plan para cargar nuevos artículos.`,
    };
  }
  if (currentProductCount >= tenant.limite_productos) {
    return {
      ok: false,
      message: `Alcanzaste el límite de ${tenant.limite_productos} artículos de tu plan actual. Solicitá una ampliación para seguir cargando productos.`,
    };
  }
  return { ok: true, message: "" };
}

export function validateCanRegisterPosSale(
  tenant: SaasTenant | null | undefined,
  sales: PosSale[],
  isSuperAdmin = false
): { ok: boolean; message: string } {
  if (isSuperAdmin || !tenant) return { ok: true, message: "" };
  if (tenant.status === "pending") {
    return {
      ok: false,
      message: "Cuenta pendiente de aprobación: no es posible registrar ventas.",
    };
  }
  if (tenant.status === "suspended") {
    return {
      ok: false,
      message: "Cuenta suspendida: no es posible registrar ventas en Caja POS.",
    };
  }
  if (isTenantExpired(tenant)) {
    return {
      ok: false,
      message: `Licencia vencida el ${tenant.expiresAt}: no es posible registrar ventas.`,
    };
  }
  if (!tenant.modules.posSales) {
    return {
      ok: false,
      message: "El Módulo de Ventas / Caja POS está desactivado para tu cuenta.",
    };
  }
  const monthlyCount = countCurrentMonthCompletedSales(sales);
  if (monthlyCount >= tenant.limite_ventas_mes) {
    return {
      ok: false,
      message: `Alcanzaste el límite de ${tenant.limite_ventas_mes} ventas mensuales de tu plan. Ampliá tu plan para continuar facturando este mes.`,
    };
  }
  return { ok: true, message: "" };
}

export function validateCanAddEmployee(
  tenant: SaasTenant | null | undefined,
  currentEmployeesCount: number,
  isSuperAdmin = false
): { ok: boolean; message: string } {
  if (isSuperAdmin || !tenant) return { ok: true, message: "" };
  if (tenant.status === "pending") {
    return {
      ok: false,
      message: "Cuenta pendiente de aprobación: no podés agregar empleados.",
    };
  }
  if (tenant.status === "suspended") {
    return {
      ok: false,
      message: "Cuenta suspendida: no podés agregar empleados.",
    };
  }
  if (isTenantExpired(tenant)) {
    return {
      ok: false,
      message: `Licencia vencida el ${tenant.expiresAt}.`,
    };
  }
  if (currentEmployeesCount >= tenant.limite_empleados) {
    return {
      ok: false,
      message: `Alcanzaste el límite de ${tenant.limite_empleados} empleado(s) habilitados en tu plan actual.`,
    };
  }
  return { ok: true, message: "" };
}

export function validateCanUseAiScan(
  tenant: SaasTenant | null | undefined,
  usedScans: number,
  unitsNeeded = 1,
  isSuperAdmin = false
): { ok: boolean; remaining: number; limit: number; message: string } {
  if (isSuperAdmin) {
    return { ok: true, remaining: 999999, limit: 999999, message: "" };
  }
  if (!tenant) {
    return {
      ok: false,
      remaining: 0,
      limit: 0,
      message: "Tu comercio aguarda habilitación para usar el escáner con IA.",
    };
  }
  const limit = Math.max(0, Number(tenant.limite_escaneos_mes) || 0);
  const remaining = Math.max(0, limit - Math.max(0, usedScans));
  if (tenant.status !== "active") {
    return {
      ok: false,
      remaining: 0,
      limit,
      message: "Tu licencia no está activa. Solo el acceso activo habilita lecturas con IA.",
    };
  }
  if (isTenantExpired(tenant)) {
    return {
      ok: false,
      remaining: 0,
      limit,
      message: `Tu licencia venció el ${tenant.expiresAt}. Renová tu plan para continuar usando el escaneo IA.`,
    };
  }
  if (usedScans + unitsNeeded > limit) {
    return {
      ok: false,
      remaining,
      limit,
      message: `Alcanzaste tu cupo mensual de ${limit} escaneos IA (disponibles: ${remaining}). Podés seguir usando carga manual, código de barras o Excel/CSV, o pedir ampliación de cupo.`,
    };
  }
  return { ok: true, remaining, limit, message: "" };
}

export function checkGranularPermission(
  session: ResolvedTenantSession | null,
  tenant: SaasTenant | null | undefined,
  moduleKey: keyof GranularPermissionsMap,
  actionKey: string,
  isSuperAdmin = false
): boolean {
  if (isSuperAdmin) return true;
  if (session?.role === "owner") {
    const tenantGp = tenant?.granularPermissions as Record<string, Record<string, boolean>> | undefined;
    if (tenantGp?.[moduleKey]?.[actionKey] === false) {
      return false;
    }
    return true;
  }
  const empPerms = (session?.employeeRecord?.granularPermissions ?? DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS) as unknown as Record<string, Record<string, boolean>>;
  const modPerms = empPerms?.[moduleKey];
  if (modPerms && typeof modPerms[actionKey] === "boolean") {
    return modPerms[actionKey];
  }
  const defaultEmpMod = (DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS as unknown as Record<string, Record<string, boolean>>)[moduleKey];
  if (defaultEmpMod && typeof defaultEmpMod[actionKey] === "boolean") {
    return defaultEmpMod[actionKey];
  }
  return true;
}

