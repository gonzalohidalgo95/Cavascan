import type { PosSale } from "./wine";

export const SUPER_ADMIN_EMAIL = "gonzalohidalgo1995@gmail.com";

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
}

export interface GranularPermissionsMap {
  inventory: { view: boolean; create: boolean; edit: boolean; delete: boolean; viewCost: boolean };
  posSales: { view: boolean; checkout: boolean; applyDiscount: boolean; voidSale: boolean; viewCost: boolean };
  purchases: { view: boolean; register: boolean; edit: boolean; delete: boolean };
  suppliers: { view: boolean; create: boolean; edit: boolean; delete: boolean };
  customers: { view: boolean; create: boolean; edit: boolean; delete: boolean };
  advancedReports: { view: boolean; exportReport: boolean };
}

export const DEFAULT_GRANULAR_PERMISSIONS: GranularPermissionsMap = {
  inventory: { view: true, create: true, edit: true, delete: true, viewCost: true },
  posSales: { view: true, checkout: true, applyDiscount: true, voidSale: true, viewCost: true },
  purchases: { view: true, register: true, edit: true, delete: true },
  suppliers: { view: true, create: true, edit: true, delete: true },
  customers: { view: true, create: true, edit: true, delete: true },
  advancedReports: { view: true, exportReport: true },
};

export const DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS: GranularPermissionsMap = {
  inventory: { view: true, create: false, edit: false, delete: false, viewCost: false },
  posSales: { view: true, checkout: true, applyDiscount: true, voidSale: false, viewCost: false },
  purchases: { view: false, register: false, edit: false, delete: false },
  suppliers: { view: false, create: false, edit: false, delete: false },
  customers: { view: true, create: true, edit: true, delete: false },
  advancedReports: { view: false, exportReport: false },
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
  disablePdfArticleImport?: boolean;
  disablePhotoPurchaseImport?: boolean;
  disableGlobalCatalog?: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface SaasGlobalConfig {
  disablePdfArticleImportGlobal: boolean;
  disablePhotoPurchaseImportGlobal: boolean;
  disableGlobalCatalogGlobal?: boolean;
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
  modules: SaasModuleFlags;
  highlights: string[];
  mercadoPagoUrl?: string;
  stripeCheckoutUrl?: string;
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
    },
    highlights: [
      "Hasta 150 productos en inventario",
      "Hasta 300 ventas mensuales en Caja POS",
      "1 cuenta de empleado incluida",
      "Catálogo Online Público con enlace corto",
      "Funcionamiento Offline-First en navegador o PWA",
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
    },
    highlights: [
      "Hasta 1.000 productos con variantes y listas de precio",
      "Hasta 2.000 ventas mensuales en Caja POS",
      "Hasta 3 cuentas de empleados con permisos restringidos",
      "Recepción de Pedidos Web en tiempo real + Zonas de Envío",
      "Impresión térmica ESC/POS 80mm / 58mm y envío por WhatsApp",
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
    },
    highlights: [
      "Hasta 10.000 productos con auditoría histórica de costos",
      "Hasta 15.000 ventas mensuales con múltiples medios de cobro",
      "Hasta 15 cuentas de empleados vinculadas en tiempo real",
      "Todos los módulos: POS, Catálogo, Pedidos Web y Reportes Avanzados",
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
  },
  limite_productos: 150,
  limite_ventas_mes: 300,
  limite_empleados: 2,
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
  },
  limite_productos: 0,
  limite_ventas_mes: 0,
  limite_empleados: 0,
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

export function isSuperAdminEmail(email: string | null | undefined): boolean {
  return (email || "").trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

export function getPlanPresetConfig(planId: SaasPlanId): {
  planId: SaasPlanId;
  modules: SaasModuleFlags;
  limite_productos: number;
  limite_ventas_mes: number;
  limite_empleados: number;
} {
  if (planId === "trial") {
    return {
      planId: "trial",
      modules: { ...DEFAULT_TRIAL_TENANT_CONFIG.modules },
      limite_productos: DEFAULT_TRIAL_TENANT_CONFIG.limite_productos,
      limite_ventas_mes: DEFAULT_TRIAL_TENANT_CONFIG.limite_ventas_mes,
      limite_empleados: DEFAULT_TRIAL_TENANT_CONFIG.limite_empleados,
    };
  }
  const found = SAAS_PLANS.find((p) => p.id === planId) ?? SAAS_PLANS[1];
  return {
    planId: found.id,
    modules: { ...found.modules },
    limite_productos: found.limite_productos,
    limite_ventas_mes: found.limite_ventas_mes,
    limite_empleados: found.limite_empleados,
  };
}

export function getTodayLocalIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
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
        "Tu cuenta fue registrada correctamente y aguarda aprobación del administrador o activación de un plan para comenzar a operar.",
    };
  }
  if (tenant.status === "suspended") {
    return {
      allowed: false,
      reason: "suspended",
      message:
        "Esta cuenta se encuentra suspendida temporalmente. Comunicate con el administrador de la plataforma para reactivar tu suscripción.",
    };
  }
  if (isTenantExpired(tenant)) {
    return {
      allowed: false,
      reason: "expired",
      message: `La licencia del comercio venció el ${tenant.expiresAt}. Renová tu plan para continuar operando.`,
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
  return Boolean(tenant.modules[moduleKey]);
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
  return true;
}

