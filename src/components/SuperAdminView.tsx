import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  Globe,
  Landmark,
  Lock,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Store,
  UserCheck,
  X,
} from "lucide-react";
import {
  resetTenantMonthlyAiUsageBySuperAdmin,
  subscribeAllCurrentMonthAiUsage,
  subscribeAllSaasTenants,
  subscribePlanRequests,
  updatePlanRequestBySuperAdmin,
  updateSaasTenantBySuperAdmin,
  subscribeSaasGlobalConfig,
  updateSaasGlobalConfig,
} from "../lib/saasStore";
import { auth, formatFirestoreUserError } from "../lib/firebase";
import { formatARS } from "../lib/storage";
import {
  computeExtendedExpirationIso,
  DEFAULT_GRANULAR_PERMISSIONS,
  getCurrentArgentinaMonthKey,
  GRANULAR_MODULE_DEFINITIONS,
  getPlanPresetConfig,
  isTenantExpired,
  type PlanRequest,
  type PlanRequestStatus,
  type SaasGlobalConfig,
  type SaasModuleFlags,
  type SaasPlanId,
  type SaasTenant,
  type TenantAiUsage,
} from "../types/saas";
import GlobalModerationPanel from "./GlobalModerationPanel";

interface SuperAdminViewProps {
  currentUserEmail: string;
  isSuperAdminClaim: boolean;
}

const PLAN_LABELS: Record<SaasPlanId, string> = {
  trial: "Prueba / Trial",
  inicial: "Plan Inicial",
  comercio: "Plan Comercio",
  full: "Plan Full",
};

const MODULE_LABELS: Array<{
  key: keyof SaasModuleFlags;
  title: string;
  desc: string;
}> = [
  {
    key: "posSales",
    title: "Módulo de Ventas / Caja POS",
    desc: "Habilita Caja POS, cobros rápidos y pantalla de Ventas.",
  },
  {
    key: "publicCatalog",
    title: "Módulo de Catálogo Online",
    desc: "Habilita publicación del catálogo público y enlace corto.",
  },
  {
    key: "webOrders",
    title: "Módulo de Pedidos Web",
    desc: "Habilita recepción y gestión de pedidos entrantes desde el catálogo.",
  },
  {
    key: "advancedReports",
    title: "Módulo de Reportes Avanzados",
    desc: "Habilita analíticas completas, historial de ventas, compras y exportaciones.",
  },
  {
    key: "inventory",
    title: "Módulo de Inventario / Artículos",
    desc: "Habilita gestión de artículos, precios y stock.",
  },
  {
    key: "suppliers",
    title: "Módulo de Proveedores",
    desc: "Habilita directorio y cuentas corrientes de proveedores.",
  },
  {
    key: "customers",
    title: "Módulo de Clientes / Cta. Cte.",
    desc: "Habilita gestión de clientes y cuentas corrientes.",
  },
  {
    key: "purchases",
    title: "Módulo de Compras",
    desc: "Habilita registro y control de órdenes de compra.",
  },
  {
    key: "employees",
    title: "Módulo de Empleados",
    desc: "Habilita vinculación y gestión de personal.",
  },
  {
    key: "quotes",
    title: "Módulo de Presupuestos",
    desc: "Habilita emisión de presupuestos (PDF/A4/80mm) y paso a Caja POS.",
  },
  {
    key: "auditTrail",
    title: "Módulo de Auditoría y Dispositivos",
    desc: "Habilita registro histórico de cambios y gestión de dispositivos autorizados.",
  },
];

export default function SuperAdminView({
  currentUserEmail,
  isSuperAdminClaim,
}: SuperAdminViewProps) {
  const isAuthorized = Boolean(isSuperAdminClaim);

  const [subTab, setSubTab] = useState<"tenants" | "requests" | "global_moderation">("tenants");
  const [tenants, setTenants] = useState<SaasTenant[]>([]);
  const [requests, setRequests] = useState<PlanRequest[]>([]);
  const currentMonthKey = useMemo(() => getCurrentArgentinaMonthKey(), []);
  const [aiUsageByOwner, setAiUsageByOwner] = useState<Record<string, TenantAiUsage>>({});
  const [resettingUsageUid, setResettingUsageUid] = useState<string | null>(null);

  const [loadingTenants, setLoadingTenants] = useState(true);
  const [loadingRequests, setLoadingRequests] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "pending" | "active" | "suspended" | "expired"
  >("all");

  const [selectedTenantUid, setSelectedTenantUid] = useState<string | null>(null);
  const [draft, setDraft] = useState<SaasTenant | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);

  const [globalConfig, setGlobalConfig] = useState<SaasGlobalConfig>({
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
    updatedAt: "",
  });
  const [savingGlobalConfig, setSavingGlobalConfig] = useState(false);

  const handleSaveGlobalConfig = async () => {
    setSavingGlobalConfig(true);
    setErrorMsg(null);
    try {
      const lockedGlobal = Boolean(globalConfig.lockAuditPanelGlobal);
      await updateSaasGlobalConfig({
        disablePdfArticleImportGlobal: globalConfig.disablePdfArticleImportGlobal,
        disablePhotoPurchaseImportGlobal: globalConfig.disablePhotoPurchaseImportGlobal,
        disableGlobalCatalogGlobal: Boolean(globalConfig.disableGlobalCatalogGlobal),
        disableAuditPanelGlobal: lockedGlobal ? false : Boolean(globalConfig.disableAuditPanelGlobal),
        lockAuditPanelGlobal: lockedGlobal,
        bankTransferHolder: globalConfig.bankTransferHolder ?? "",
        bankTransferCuit: globalConfig.bankTransferCuit ?? "",
        bankTransferBank: globalConfig.bankTransferBank ?? "",
        bankTransferCbu: globalConfig.bankTransferCbu ?? "",
        bankTransferAlias: globalConfig.bankTransferAlias ?? "",
        bankTransferWhatsapp: globalConfig.bankTransferWhatsapp ?? "",
        bankTransferInstructions: globalConfig.bankTransferInstructions ?? "",
      });
      setFeedbackMsg("Configuración global y políticas de auditoría guardadas correctamente.");
    } catch (err) {
      setErrorMsg(formatFirestoreUserError(err, "Error al guardar configuración global."));
    } finally {
      setSavingGlobalConfig(false);
    }
  };

  useEffect(() => {
    if (!isAuthorized) return;
    const unsubGlobal = subscribeSaasGlobalConfig(
      (cfg) => setGlobalConfig(cfg),
      (err) => console.warn("Global config warning:", err)
    );
    return () => unsubGlobal();
  }, [isAuthorized]);

  useEffect(() => {
    if (!isAuthorized) return;
    setLoadingTenants(true);
    setLoadingRequests(true);

    const unsubTenants = subscribeAllSaasTenants(
      (list) => {
        setTenants(list);
        setLoadingTenants(false);
        setSelectedTenantUid((prev) => {
          if (prev && list.some((t) => t.ownerUid === prev)) return prev;
          return list[0]?.ownerUid ?? null;
        });
      },
      (err) => {
        setLoadingTenants(false);
        setErrorMsg(
          formatFirestoreUserError(err, "Error al cargar cuentas SaaS.")
        );
      }
    );

    const unsubRequests = subscribePlanRequests(
      (list) => {
        setRequests(list);
        setLoadingRequests(false);
      },
      (err) => {
        setLoadingRequests(false);
        setErrorMsg(
          formatFirestoreUserError(err, "Error al cargar solicitudes de compra.")
        );
      }
    );

    const unsubAiUsage = subscribeAllCurrentMonthAiUsage(
      currentMonthKey,
      (usageMap) => setAiUsageByOwner(usageMap),
      (err) => console.warn("AI usage subscription warning:", err)
    );

    return () => {
      unsubTenants();
      unsubRequests();
      unsubAiUsage();
    };
  }, [currentMonthKey, isAuthorized]);

  useEffect(() => {
    if (!selectedTenantUid) {
      setDraft(null);
      return;
    }
    const found = tenants.find((t) => t.ownerUid === selectedTenantUid) ?? null;
    setDraft(found ? { ...found, modules: { ...found.modules } } : null);
  }, [selectedTenantUid, tenants]);

  const filteredTenants = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenants.filter((t) => {
      const expired = isTenantExpired(t);
      if (statusFilter === "pending" && t.status !== "pending") return false;
      if (statusFilter === "active" && (t.status !== "active" || expired))
        return false;
      if (statusFilter === "suspended" && t.status !== "suspended") return false;
      if (statusFilter === "expired" && !expired) return false;
      if (!q) return true;
      return (
        t.ownerEmail.toLowerCase().includes(q) ||
        t.storeName.toLowerCase().includes(q) ||
        t.ownerUid.toLowerCase().includes(q) ||
        t.planId.toLowerCase().includes(q)
      );
    });
  }, [search, statusFilter, tenants]);

  const stats = useMemo(() => {
    const pendingTenantsCount = tenants.filter((t) => t.status === "pending").length;
    const activeCount = tenants.filter(
      (t) => t.status === "active" && !isTenantExpired(t)
    ).length;
    const suspendedCount = tenants.filter((t) => t.status === "suspended").length;
    const pendingReqCount = requests.filter((r) => r.status === "pending").length;
    return {
      total: tenants.length,
      pendingTenantsCount,
      activeCount,
      suspendedCount,
      pendingReqCount,
    };
  }, [requests, tenants]);

  if (!isAuthorized) {
    return (
      <div className="bg-white border border-[#FECACA] rounded-2xl p-8 text-center max-w-lg mx-auto my-8 flex flex-col items-center gap-3">
        <Lock className="w-8 h-8 text-[#B91C1C]" />
        <h2 className="font-serif text-2xl font-semibold text-[#171412]">
          Acceso restringido
        </h2>
        <p className="text-sm text-[#6E655F]">
          Este panel maestro es exclusivo del Super-Administrador de la plataforma.
        </p>
      </div>
    );
  }

  const handleApplyPlanPreset = (planId: SaasPlanId) => {
    if (!draft) return;
    const preset = getPlanPresetConfig(planId);
    setDraft({
      ...draft,
      planId: preset.planId,
      modules: { ...preset.modules },
      limite_productos: preset.limite_productos,
      limite_ventas_mes: preset.limite_ventas_mes,
      limite_empleados: preset.limite_empleados,
      limite_escaneos_mes: preset.limite_escaneos_mes,
    });
  };

  const handleApprovePendingTenant = async (presetPlanId: SaasPlanId = "trial") => {
    if (!draft || savingDraft) return;
    setSavingDraft(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const preset = getPlanPresetConfig(presetPlanId);
      const nextExpIso = computeExtendedExpirationIso(
        draft.expiresAt,
        presetPlanId === "trial" ? 14 : 30
      );
      const approved: SaasTenant = {
        ...draft,
        status: "active",
        planId: preset.planId,
        expiresAt: nextExpIso,
        modules: { ...preset.modules },
        limite_productos: preset.limite_productos,
        limite_ventas_mes: preset.limite_ventas_mes,
        limite_empleados: preset.limite_empleados,
        limite_escaneos_mes: preset.limite_escaneos_mes,
      };
      setDraft(approved);
      await updateSaasTenantBySuperAdmin(approved);
      setFeedbackMsg(
        `Cuenta de «${approved.storeName || approved.ownerEmail}» aprobada y activada (${PLAN_LABELS[preset.planId]} hasta ${nextExpIso}).`
      );
    } catch (err) {
      setErrorMsg(
        formatFirestoreUserError(err, "No se pudo aprobar la cuenta en la nube.")
      );
    } finally {
      setSavingDraft(false);
    }
  };

  const handleResetMonthlyAiUsage = async (ownerUid: string) => {
    if (!ownerUid || resettingUsageUid) return;
    setResettingUsageUid(ownerUid);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      await resetTenantMonthlyAiUsageBySuperAdmin(ownerUid, currentMonthKey);
      setFeedbackMsg(`Consumo IA del mes ${currentMonthKey} reiniciado a 0.`);
    } catch (err) {
      setErrorMsg(
        formatFirestoreUserError(err, "No se pudo reiniciar el consumo IA del comercio.")
      );
    } finally {
      setResettingUsageUid(null);
    }
  };

  const handleSaveDraft = async () => {
    if (!draft || savingDraft) return;
    setSavingDraft(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      await updateSaasTenantBySuperAdmin(draft);
      setFeedbackMsg(
        `Licencia de «${draft.storeName || draft.ownerEmail}» actualizada en la nube.`
      );
    } catch (err) {
      setErrorMsg(
        formatFirestoreUserError(err, "No se pudo actualizar la licencia del comercio.")
      );
    } finally {
      setSavingDraft(false);
    }
  };

  const handleRequestStatusChange = async (
    req: PlanRequest,
    nextStatus: PlanRequestStatus
  ) => {
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      await updatePlanRequestBySuperAdmin(req.id, nextStatus, req.notes);
      setFeedbackMsg(`Solicitud de «${req.storeName}» marcada como ${nextStatus}.`);
    } catch (err) {
      setErrorMsg(
        formatFirestoreUserError(err, "No se pudo actualizar la solicitud.")
      );
    }
  };

  const handleActivatePlanFromRequest = async (req: PlanRequest) => {
    const matchedTenant = tenants.find(
      (t) =>
        (req.applicantUid && t.ownerUid === req.applicantUid) ||
        t.ownerEmail.toLowerCase() === req.contactEmail.toLowerCase()
    );
    if (!matchedTenant) {
      setErrorMsg(
        `El usuario ${req.contactEmail} todavía no inició sesión con Google en CavaScan. Pedile que ingrese primero y luego aprobá la transferencia.`
      );
      return;
    }
    const preset = getPlanPresetConfig(req.planId);
    const nextExpIso = computeExtendedExpirationIso(matchedTenant.expiresAt, 30);

    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      await updateSaasTenantBySuperAdmin({
        ...matchedTenant,
        storeName: req.storeName || matchedTenant.storeName,
        planId: preset.planId,
        status: "active",
        expiresAt: nextExpIso,
        modules: preset.modules,
        limite_productos: preset.limite_productos,
        limite_ventas_mes: preset.limite_ventas_mes,
        limite_empleados: preset.limite_empleados,
        limite_escaneos_mes: preset.limite_escaneos_mes,
      });
      await updatePlanRequestBySuperAdmin(
        req.id,
        "activated",
        `Transferencia aprobada · Plan ${req.planName} activo hasta ${nextExpIso}`
      );
      setSelectedTenantUid(matchedTenant.ownerUid);
      setSubTab("tenants");
      setFeedbackMsg(
        `Transferencia aprobada: ${req.planName} activo para ${matchedTenant.ownerEmail} hasta ${nextExpIso}.`
      );
    } catch (err) {
      setErrorMsg(
        formatFirestoreUserError(err, "No se pudo aprobar la transferencia en la cuenta.")
      );
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header Banner */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#7A1C2E] text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#7A1C2E]">
              Panel Maestro SaaS · Super-Administrador
            </p>
            <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#171412] leading-tight">
              Control de Licencias, Módulos y Límites
            </h1>
            <p className="text-xs text-[#6E655F] mt-0.5">
              Sesión verificada: {currentUserEmail}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#F2EEE8] rounded-xl shrink-0">
          <button
            type="button"
            onClick={() => setSubTab("tenants")}
            className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === "tenants"
                ? "bg-white text-[#171412] shadow-sm"
                : "text-[#6E655F] hover:text-[#171412]"
            }`}
          >
            Comercios ({stats.total})
          </button>
          <button
            type="button"
            onClick={() => setSubTab("requests")}
            className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
              subTab === "requests"
                ? "bg-white text-[#171412] shadow-sm"
                : "text-[#6E655F] hover:text-[#171412]"
            }`}
          >
            <span>Solicitudes de Plan</span>
            {stats.pendingReqCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-[#7A1C2E] text-white text-[10px] font-mono">
                {stats.pendingReqCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab("global_moderation")}
            className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
              subTab === "global_moderation"
                ? "bg-white text-[#171412] shadow-sm"
                : "text-[#6E655F] hover:text-[#171412]"
            }`}
          >
            <Globe className="w-3.5 h-3.5 text-[#7A1C2E]" />
            <span>Base Global (Moderación)</span>
          </button>
        </div>
      </div>

      {/* Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-[#E6DFD5] rounded-xl p-4">
          <p className="text-xs text-[#6E655F]">Comercios registrados</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#171412] mt-1">
            {stats.total}
          </p>
        </div>
        <div className="bg-white border border-[#E6DFD5] rounded-xl p-4">
          <p className="text-xs text-[#6E655F]">Pendientes de aprobar</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#B45309] mt-1">
            {stats.pendingTenantsCount}
          </p>
        </div>
        <div className="bg-white border border-[#E6DFD5] rounded-xl p-4">
          <p className="text-xs text-[#6E655F]">Licencias activas</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#1E6B43] mt-1">
            {stats.activeCount}
          </p>
        </div>
        <div className="bg-white border border-[#E6DFD5] rounded-xl p-4">
          <p className="text-xs text-[#6E655F]">Cuentas suspendidas</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#B91C1C] mt-1">
            {stats.suspendedCount}
          </p>
        </div>
        <div className="bg-white border border-[#E6DFD5] rounded-xl p-4">
          <p className="text-xs text-[#6E655F]">Solicitudes pendientes</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#7A1C2E] mt-1">
            {stats.pendingReqCount}
          </p>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-3 text-xs sm:text-sm text-[#B91C1C] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {feedbackMsg && (
        <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-4 py-3 text-xs sm:text-sm text-[#065F46] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedbackMsg}</span>
          </div>
          <button type="button" onClick={() => setFeedbackMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Global Scan & Import Control Card */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 mb-5 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-5 h-5 text-[#7A1C2E]" />
            <div>
              <h3 className="text-sm font-bold text-[#171412]">
                Control Global de Escaneo IA y Carga por PDF/Foto
              </h3>
              <p className="text-xs text-[#6E655F]">
                Si desactivás globalmente una opción, desaparecerá para todas las empresas. También podés desactivarla empresa por empresa en su ficha individual.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={savingGlobalConfig}
            onClick={() => void handleSaveGlobalConfig()}
            className="min-h-[38px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
          >
            {savingGlobalConfig && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
            <span>Guardar Global</span>
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-[#F2EEE8]">
          <label className="flex items-center gap-3 p-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] cursor-pointer">
            <input
              type="checkbox"
              checked={globalConfig.disablePdfArticleImportGlobal}
              onChange={(e) =>
                setGlobalConfig({ ...globalConfig, disablePdfArticleImportGlobal: e.target.checked })
              }
              className="w-4 h-4 rounded text-[#7A1C2E] focus:ring-[#7A1C2E]"
            />
            <div className="flex flex-col">
              <span className="text-xs font-semibold text-[#171412]">
                Desactivar Carga de Artículos por PDF (Global)
              </span>
              <span className="text-[10px] text-[#6E655F]">
                Oculta el escaneo/importación de artículos por PDF en todo el sistema.
              </span>
            </div>
          </label>

          <label className="flex items-center gap-3 p-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] cursor-pointer">
            <input
              type="checkbox"
              checked={globalConfig.disablePhotoPurchaseImportGlobal}
              onChange={(e) =>
                setGlobalConfig({ ...globalConfig, disablePhotoPurchaseImportGlobal: e.target.checked })
              }
              className="w-4 h-4 rounded text-[#7A1C2E] focus:ring-[#7A1C2E]"
            />
            <div className="flex flex-col">
              <span className="text-xs font-semibold text-[#171412]">
                Desactivar Carga de Compras por Foto/PDF (Global)
              </span>
              <span className="text-[10px] text-[#6E655F]">
                Oculta el escaneo de facturas de compra en todo el sistema.
              </span>
            </div>
          </label>

          <label className="flex items-center gap-3 p-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(globalConfig.disableGlobalCatalogGlobal)}
              onChange={(e) =>
                setGlobalConfig({ ...globalConfig, disableGlobalCatalogGlobal: e.target.checked })
              }
              className="w-4 h-4 rounded text-[#7A1C2E] focus:ring-[#7A1C2E]"
            />
            <div className="flex flex-col">
              <span className="text-xs font-semibold text-[#171412]">
                Desactivar Base Global de Productos (Global)
              </span>
              <span className="text-[10px] text-[#6E655F]">
                Oculta el sub-anexo Base Global para todas las empresas de la plataforma.
              </span>
            </div>
          </label>

          <label className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer ${
            globalConfig.lockAuditPanelGlobal
              ? "border-[#E6DFD5] bg-[#F3EFEA] opacity-60 cursor-not-allowed"
              : "border-[#E6DFD5] bg-[#FAF8F5]"
          }`}>
            <input
              type="checkbox"
              disabled={Boolean(globalConfig.lockAuditPanelGlobal)}
              checked={!globalConfig.lockAuditPanelGlobal && Boolean(globalConfig.disableAuditPanelGlobal)}
              onChange={(e) =>
                setGlobalConfig({ ...globalConfig, disableAuditPanelGlobal: e.target.checked })
              }
              className="w-4 h-4 rounded text-[#7A1C2E] focus:ring-[#7A1C2E]"
            />
            <div className="flex flex-col">
              <span className="text-xs font-semibold text-[#171412]">
                Desactivar Panel de Auditoría (Global)
              </span>
              <span className="text-[10px] text-[#6E655F]">
                Oculta el panel de Auditoría y Dispositivos a todos los comercios (salvo bloqueo obligatorio).
              </span>
            </div>
          </label>

          <label className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer sm:col-span-2 ${
            globalConfig.lockAuditPanelGlobal
              ? "border-[#7A1C2E]/40 bg-[#FDF8F8]"
              : "border-[#E6DFD5] bg-[#FAF8F5]"
          }`}>
            <input
              type="checkbox"
              checked={Boolean(globalConfig.lockAuditPanelGlobal)}
              onChange={(e) =>
                setGlobalConfig({
                  ...globalConfig,
                  lockAuditPanelGlobal: e.target.checked,
                  disableAuditPanelGlobal: e.target.checked ? false : globalConfig.disableAuditPanelGlobal,
                })
              }
              className="w-4 h-4 rounded text-[#7A1C2E] focus:ring-[#7A1C2E]"
            />
            <div className="flex flex-col">
              <span className="text-xs font-semibold text-[#171412] flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-[#7A1C2E]" />
                Evitar deshabilitar Panel de Auditoría y Dispositivos (Bloqueo Global)
              </span>
              <span className="text-[10px] text-[#6E655F]">
                Garantiza que ningún comercio ni configuración secundaria pueda desactivar o esconder el historial de auditoría y dispositivos.
              </span>
            </div>
          </label>
        </div>

        {/* Bank Transfer Details for SaaS Plan Payments */}
        <div className="pt-3 border-t border-[#F2EEE8] flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Landmark className="w-4 h-4 text-[#7A1C2E]" />
            <div>
              <h4 className="text-xs font-bold text-[#171412] uppercase tracking-wider">
                Datos Bancarios para Cobro por Transferencia (Visibles en Alta y Renovación)
              </h4>
              <p className="text-[11px] text-[#6E655F]">
                Los clientes verán este CBU/Alias al contratar o renovar su plan antes de enviar su comprobante para tu aprobación.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            <div>
              <label className="text-[11px] font-semibold text-[#171412] block mb-1">
                Titular de la cuenta
              </label>
              <input
                type="text"
                maxLength={120}
                value={globalConfig.bankTransferHolder ?? ""}
                onChange={(e) => setGlobalConfig({ ...globalConfig, bankTransferHolder: e.target.value })}
                placeholder="Ej: Gonzalo Hidalgo"
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs focus:outline-none focus:border-[#7A1C2E]"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#171412] block mb-1">
                CUIT / CUIL
              </label>
              <input
                type="text"
                maxLength={32}
                value={globalConfig.bankTransferCuit ?? ""}
                onChange={(e) => setGlobalConfig({ ...globalConfig, bankTransferCuit: e.target.value })}
                placeholder="Ej: 20-12345678-9"
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono focus:outline-none focus:border-[#7A1C2E]"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#171412] block mb-1">
                Banco / Billetera Virtual
              </label>
              <input
                type="text"
                maxLength={120}
                value={globalConfig.bankTransferBank ?? ""}
                onChange={(e) => setGlobalConfig({ ...globalConfig, bankTransferBank: e.target.value })}
                placeholder="Ej: Banco Galicia / Mercado Pago"
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs focus:outline-none focus:border-[#7A1C2E]"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#171412] block mb-1">
                CBU / CVU
              </label>
              <input
                type="text"
                maxLength={40}
                value={globalConfig.bankTransferCbu ?? ""}
                onChange={(e) => setGlobalConfig({ ...globalConfig, bankTransferCbu: e.target.value })}
                placeholder="22 dígitos"
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono focus:outline-none focus:border-[#7A1C2E]"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#171412] block mb-1">
                Alias
              </label>
              <input
                type="text"
                maxLength={80}
                value={globalConfig.bankTransferAlias ?? ""}
                onChange={(e) => setGlobalConfig({ ...globalConfig, bankTransferAlias: e.target.value })}
                placeholder="Ej: CAVASCAN.SAAS"
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono focus:outline-none focus:border-[#7A1C2E]"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#171412] block mb-1">
                WhatsApp para comprobantes
              </label>
              <input
                type="text"
                maxLength={40}
                value={globalConfig.bankTransferWhatsapp ?? ""}
                onChange={(e) => setGlobalConfig({ ...globalConfig, bankTransferWhatsapp: e.target.value })}
                placeholder="Ej: +54 9 11 5555-1234"
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono focus:outline-none focus:border-[#7A1C2E]"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#171412] block mb-1">
              Instrucciones adicionales para el cliente (opcional)
            </label>
            <input
              type="text"
              maxLength={500}
              value={globalConfig.bankTransferInstructions ?? ""}
              onChange={(e) => setGlobalConfig({ ...globalConfig, bankTransferInstructions: e.target.value })}
              placeholder="Ej: Indicá el nombre de tu comercio en el concepto y enviá el comprobante por WhatsApp para activación inmediata."
              className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs focus:outline-none focus:border-[#7A1C2E]"
            />
          </div>
        </div>
      </div>

      {subTab === "tenants" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Tenant List */}
          <div className="lg:col-span-5 bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden flex flex-col">
            <div className="p-4 border-b border-[#E6DFD5] flex flex-col gap-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar por email, comercio o plan..."
                  className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs sm:text-sm focus:outline-none focus:border-[#7A1C2E]"
                />
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {[
                  { id: "all" as const, label: "Todos" },
                  {
                    id: "pending" as const,
                    label:
                      stats.pendingTenantsCount > 0
                        ? `Pendientes (${stats.pendingTenantsCount})`
                        : "Pendientes",
                  },
                  { id: "active" as const, label: "Activos" },
                  { id: "suspended" as const, label: "Suspendidos" },
                  { id: "expired" as const, label: "Vencidos" },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStatusFilter(f.id)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-medium whitespace-nowrap ${
                      statusFilter === f.id
                        ? "bg-[#171412] text-white"
                        : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#6E655F]"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {loadingTenants ? (
              <div className="p-6 text-center text-xs text-[#6E655F]">
                Cargando clientes SaaS...
              </div>
            ) : filteredTenants.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#6E655F]">
                No se encontraron comercios con ese filtro.
              </div>
            ) : (
              <div className="divide-y divide-[#F2EEE8] max-h-[620px] overflow-y-auto">
                {filteredTenants.map((t) => {
                  const expired = isTenantExpired(t);
                  const isSel = t.ownerUid === selectedTenantUid;
                  return (
                    <button
                      key={t.ownerUid}
                      type="button"
                      onClick={() => setSelectedTenantUid(t.ownerUid)}
                      className={`w-full text-left p-4 transition-colors flex items-start justify-between gap-3 ${
                        isSel
                          ? "bg-[#7A1C2E]/[0.06]"
                          : "hover:bg-[#FAF8F5]"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-[#171412] truncate">
                          {t.storeName || "Comercio sin nombre"}
                        </p>
                        <p className="text-xs text-[#6E655F] truncate">
                          {t.ownerEmail || t.ownerUid}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px] font-mono text-[#6E655F]">
                          <span className="font-semibold text-[#7A1C2E]">
                            {PLAN_LABELS[t.planId]}
                          </span>
                          <span>· {t.limite_productos} prod</span>
                          <span>· {t.limite_empleados} emp</span>
                          <span>
                            · {aiUsageByOwner[t.ownerUid]?.usedScans ?? 0}/{t.limite_escaneos_mes} IA
                          </span>
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-md shrink-0 ${
                          t.status === "pending"
                            ? "bg-[#FEF3C7] text-[#92400E]"
                            : t.status === "suspended"
                              ? "bg-[#FEF2F2] text-[#B91C1C]"
                              : expired
                                ? "bg-[#FFFBEB] text-[#B45309]"
                                : "bg-[#ECFDF5] text-[#065F46]"
                        }`}
                      >
                        {t.status === "pending"
                          ? "Pendiente"
                          : t.status === "suspended"
                            ? "Suspendido"
                            : expired
                              ? "Vencido"
                              : "Activo"}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Granular Control Editor */}
          <div className="lg:col-span-7 bg-white border border-[#E6DFD5] rounded-2xl p-5 sm:p-6">
            {!draft ? (
              <div className="py-12 text-center text-sm text-[#6E655F]">
                Seleccioná un comercio del listado para administrar su licencia, módulos y topes.
              </div>
            ) : (
              <div className="flex flex-col gap-5">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E6DFD5]">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Store className="w-4 h-4 text-[#7A1C2E]" />
                      <h2 className="font-serif text-2xl font-semibold text-[#171412] truncate">
                        {draft.storeName || "Comercio"}
                      </h2>
                    </div>
                    <p className="text-xs text-[#6E655F] mt-0.5">
                      {draft.ownerEmail} · UID:{" "}
                      <span className="font-mono">{draft.ownerUid}</span>
                    </p>
                  </div>

                  {/* Pending Approval CTA or Active/Suspended Switch */}
                  <div className="flex flex-wrap items-center gap-2">
                    {draft.status === "pending" && (
                      <button
                        type="button"
                        disabled={savingDraft}
                        onClick={() => void handleApprovePendingTenant("trial")}
                        className="min-h-[42px] px-4 rounded-xl bg-[#1E6B43] hover:bg-[#165434] text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-55"
                      >
                        <UserCheck className="w-4 h-4" />
                        <span>Aprobar cuenta (Activar Trial 14 días)</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          status:
                            draft.status === "active" ? "suspended" : "active",
                        })
                      }
                      className={`min-h-[42px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
                        draft.status === "active"
                          ? "bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] hover:bg-[#D1FAE5]"
                          : draft.status === "pending"
                            ? "bg-[#FEF3C7] border border-[#FCD34D] text-[#92400E] hover:bg-[#FDE68A]"
                            : "bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] hover:bg-[#FEE2E2]"
                      }`}
                    >
                      <Power className="w-4 h-4" />
                      <span>
                        {draft.status === "active"
                          ? "Estado: ACTIVO (clic para suspender)"
                          : draft.status === "pending"
                            ? "Estado: PENDIENTE (clic para activar)"
                            : "Estado: SUSPENDIDO (clic para activar)"}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Quick Plan Presets */}
                <div className="flex flex-col gap-2">
                  <label className="text-xs font-semibold text-[#171412]">
                    Aplicar preset rápido de Plan
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(["trial", "inicial", "comercio", "full"] as SaasPlanId[]).map(
                      (pid) => (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => handleApplyPlanPreset(pid)}
                          className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
                            draft.planId === pid
                              ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                              : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] hover:bg-[#F2EEE8]"
                          }`}
                        >
                          {PLAN_LABELS[pid]}
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Store Name + Expiration Date */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-[#171412] block mb-1">
                      Nombre comercial
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={draft.storeName}
                      onChange={(e) =>
                        setDraft({ ...draft, storeName: e.target.value })
                      }
                      className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#171412] mb-1 flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-[#7A1C2E]" />
                        Fecha de vencimiento
                      </span>
                      {draft.expiresAt && (
                        <button
                          type="button"
                          onClick={() => setDraft({ ...draft, expiresAt: "" })}
                          className="text-[11px] text-[#7A1C2E] hover:underline"
                        >
                          Sin vencimiento
                        </button>
                      )}
                    </label>
                    <input
                      type="date"
                      value={draft.expiresAt}
                      onChange={(e) =>
                        setDraft({ ...draft, expiresAt: e.target.value })
                      }
                      className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </div>
                </div>

                {/* 4 Modular Toggles */}
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-[#7A1C2E]" />
                    <h3 className="text-sm font-semibold text-[#171412]">
                      Interruptores modulares del cliente
                    </h3>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {MODULE_LABELS.map((mod) => {
                      const enabled = draft.modules[mod.key];
                      return (
                        <button
                          key={mod.key}
                          type="button"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              modules: {
                                ...draft.modules,
                                [mod.key]: !enabled,
                              },
                            })
                          }
                          className={`text-left p-3.5 rounded-xl border transition-colors flex items-start justify-between gap-3 ${
                            enabled
                              ? "border-[#7A1C2E]/40 bg-[#FAF8F5]"
                              : "border-[#E6DFD5] bg-white opacity-75"
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#171412]">
                              {mod.title}
                            </p>
                            <p className="text-[11px] text-[#6E655F] mt-0.5 leading-snug">
                              {mod.desc}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 px-2 py-0.5 rounded text-[11px] font-bold ${
                              enabled
                                ? "bg-[#7A1C2E] text-white"
                                : "bg-[#E6DFD5] text-[#6E655F]"
                            }`}
                          >
                            {enabled ? "ON" : "OFF"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Granular Sub-Switches */}
                <div className="flex flex-col gap-2.5 pt-3 border-t border-[#E6DFD5]">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-[#7A1C2E]" />
                    <h3 className="text-sm font-semibold text-[#171412]">
                      Sub-interruptores y permisos granulares
                    </h3>
                  </div>
                  <div className="flex flex-col gap-3">
                    {GRANULAR_MODULE_DEFINITIONS.map((modDef) => {
                      const currentGranular = draft.granularPermissions ?? DEFAULT_GRANULAR_PERMISSIONS;
                      const modState = (currentGranular as any)[modDef.moduleKey] || {};
                      return (
                        <div
                          key={modDef.moduleKey}
                          className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-2"
                        >
                          <p className="text-xs font-bold text-[#171412]">
                            {modDef.title}
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                            {modDef.actions.map((act) => {
                              const allowed = modState[act.key] !== false;
                              return (
                                <button
                                  key={act.key}
                                  type="button"
                                  onClick={() => {
                                    const nextModState = { ...modState, [act.key]: !allowed };
                                    const nextGranular = { ...currentGranular, [modDef.moduleKey]: nextModState };
                                    setDraft({ ...draft, granularPermissions: nextGranular });
                                  }}
                                  className={`px-3 py-2 rounded-lg border text-left flex items-center justify-between gap-2 transition-colors ${
                                    allowed
                                      ? "bg-white border-[#7A1C2E]/30 text-[#171412]"
                                      : "bg-[#F2EEE8] border-[#E6DFD5] text-[#6E655F]"
                                  }`}
                                >
                                  <span className="text-xs font-medium truncate">
                                    {act.label}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                      allowed
                                        ? "bg-[#7A1C2E] text-white"
                                        : "bg-[#D9D0C3] text-[#564243]"
                                    }`}
                                  >
                                    {allowed ? "ON" : "OFF"}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Numeric Limits + Monthly AI Quota Meter */}
                <div className="flex flex-col gap-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="text-xs font-semibold text-[#171412] block mb-1">
                        Límite de productos
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        value={draft.limite_productos}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            limite_productos: Math.max(
                              0,
                              Math.round(Number(e.target.value) || 0)
                            ),
                          })
                        }
                        className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono tabular-nums focus:outline-none focus:border-[#7A1C2E]"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[#171412] block mb-1">
                        Límite ventas / mes
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={1000000}
                        value={draft.limite_ventas_mes}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            limite_ventas_mes: Math.max(
                              0,
                              Math.round(Number(e.target.value) || 0)
                            ),
                          })
                        }
                        className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono tabular-nums focus:outline-none focus:border-[#7A1C2E]"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[#171412] block mb-1">
                        Límite de empleados
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={500}
                        value={draft.limite_empleados}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            limite_empleados: Math.max(
                              0,
                              Math.round(Number(e.target.value) || 0)
                            ),
                          })
                        }
                        className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono tabular-nums focus:outline-none focus:border-[#7A1C2E]"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[#171412] block mb-1">
                        Escaneos IA / mes
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        value={draft.limite_escaneos_mes}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            limite_escaneos_mes: Math.max(
                              0,
                              Math.round(Number(e.target.value) || 0)
                            ),
                          })
                        }
                        className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono tabular-nums focus:outline-none focus:border-[#7A1C2E]"
                      />
                    </div>
                  </div>

                  {(() => {
                    const usage = aiUsageByOwner[draft.ownerUid];
                    const used = usage?.usedScans ?? 0;
                    const limit = Math.max(0, draft.limite_escaneos_mes || 0);
                    const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : used > 0 ? 100 : 0;
                    return (
                      <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex flex-col gap-1 min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <Sparkles className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                            <span className="text-xs font-semibold text-[#171412]">
                              Consumo IA del mes ({currentMonthKey}):{" "}
                              <span className="font-mono font-bold text-[#7A1C2E] tabular-nums">
                                {used} / {limit}
                              </span>{" "}
                              escaneos
                            </span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-[#E6DFD5] overflow-hidden">
                            <div
                              className={`h-full transition-all ${
                                pct >= 100 ? "bg-[#B91C1C]" : pct >= 85 ? "bg-[#B45309]" : "bg-[#7A1C2E]"
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <p className="text-[11px] text-[#6E655F] font-mono">
                            Etiquetas: {usage?.labelScans ?? 0} · Págs. lista: {usage?.listPagesScanned ?? 0} · Págs. factura: {usage?.invoicePagesScanned ?? 0}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={resettingUsageUid === draft.ownerUid || used === 0}
                          onClick={() => void handleResetMonthlyAiUsage(draft.ownerUid)}
                          className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
                        >
                          <RotateCcw className={`w-3.5 h-3.5 ${resettingUsageUid === draft.ownerUid ? "animate-spin" : ""}`} />
                          <span>Resetear consumo mes</span>
                        </button>
                      </div>
                    );
                  })()}
                </div>

                {/* Per-Tenant Scan / Import Disabling */}
                <div className="flex flex-col gap-2 pt-3 border-t border-[#E6DFD5]">
                  <h3 className="text-xs font-bold text-[#171412] uppercase tracking-wider">
                    Disponibilidad de Escaneo e Importación (Excepción para este comercio)
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="flex items-center gap-2.5 p-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.disablePdfArticleImport)}
                        onChange={(e) => setDraft({ ...draft, disablePdfArticleImport: e.target.checked })}
                        className="w-4 h-4 rounded text-[#7A1C2E] focus:ring-[#7A1C2E]"
                      />
                      <div className="flex flex-col">
                        <span className="text-xs font-semibold text-[#171412]">Desactivar Carga por PDF</span>
                        <span className="text-[10px] text-[#6E655F]">Oculta el importador de artículos por PDF</span>
                      </div>
                    </label>

                    <label className="flex items-center gap-2.5 p-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.disablePhotoPurchaseImport)}
                        onChange={(e) => setDraft({ ...draft, disablePhotoPurchaseImport: e.target.checked })}
                        className="w-4 h-4 rounded text-[#7A1C2E] focus:ring-[#7A1C2E]"
                      />
                      <div className="flex flex-col">
                        <span className="text-xs font-semibold text-[#171412]">Desactivar Carga de Compras (Foto/PDF)</span>
                        <span className="text-[10px] text-[#6E655F]">Oculta el escaneo de facturas de compra</span>
                      </div>
                    </label>

                    <label className="flex items-center gap-2.5 p-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.disableGlobalCatalog)}
                        onChange={(e) => setDraft({ ...draft, disableGlobalCatalog: e.target.checked })}
                        className="w-4 h-4 rounded text-[#7A1C2E] focus:ring-[#7A1C2E]"
                      />
                      <div className="flex flex-col">
                        <span className="text-xs font-semibold text-[#171412]">Desactivar Base Global</span>
                        <span className="text-[10px] text-[#6E655F]">Oculta el sub-anexo Base Global para este comercio</span>
                      </div>
                    </label>
                  </div>
                </div>

                {/* Super-Admin Governance: Audit Panel Disable / Mandatory Lock */}
                <div className="flex flex-col gap-2 pt-2 border-t border-[#E6DFD5]">
                  <h3 className="text-xs font-bold text-[#171412] uppercase tracking-wider flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    Gobernanza de Auditoría y Dispositivos (Control Súper-Admin)
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className={`flex items-center gap-2.5 p-3 rounded-xl border cursor-pointer ${
                      draft.lockAuditPanel || globalConfig.lockAuditPanelGlobal
                        ? "border-[#E6DFD5] bg-[#F3EFEA] opacity-60 cursor-not-allowed"
                        : "border-[#E6DFD5] bg-[#FAF8F5]"
                    }`}>
                      <input
                        type="checkbox"
                        disabled={Boolean(draft.lockAuditPanel || globalConfig.lockAuditPanelGlobal)}
                        checked={!draft.lockAuditPanel && !globalConfig.lockAuditPanelGlobal && Boolean(draft.disableAuditPanel)}
                        onChange={(e) => setDraft({ ...draft, disableAuditPanel: e.target.checked })}
                        className="w-4 h-4 rounded text-[#7A1C2E] focus:ring-[#7A1C2E]"
                      />
                      <div className="flex flex-col">
                        <span className="text-xs font-semibold text-[#171412]">Desactivar Panel de Auditoría</span>
                        <span className="text-[10px] text-[#6E655F]">
                          Oculta los paneles de auditoría y dispositivos para este comercio
                        </span>
                      </div>
                    </label>

                    <label className={`flex items-center gap-2.5 p-3 rounded-xl border cursor-pointer ${
                      draft.lockAuditPanel || globalConfig.lockAuditPanelGlobal
                        ? "border-[#7A1C2E]/40 bg-[#FDF8F8]"
                        : "border-[#E6DFD5] bg-[#FAF8F5]"
                    }`}>
                      <input
                        type="checkbox"
                        checked={Boolean(draft.lockAuditPanel)}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            lockAuditPanel: e.target.checked,
                            disableAuditPanel: e.target.checked ? false : draft.disableAuditPanel,
                            modules: e.target.checked
                              ? { ...draft.modules, auditTrail: true }
                              : draft.modules,
                          })
                        }
                        className="w-4 h-4 rounded text-[#7A1C2E] focus:ring-[#7A1C2E]"
                      />
                      <div className="flex flex-col">
                        <span className="text-xs font-semibold text-[#171412] flex items-center gap-1">
                          <Lock className="w-3 h-3 text-[#7A1C2E]" />
                          Evitar deshabilitar el panel
                        </span>
                        <span className="text-[10px] text-[#6E655F]">
                          Bloquea la auditoría como obligatoria (no puede ocultarse ni desactivarse)
                        </span>
                      </div>
                    </label>
                  </div>

                  <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] px-3 py-2 text-[11px] text-[#6E655F]">
                    Aislamiento estricto activo: el panel de plataforma administra licencias, límites y moderación global sin leer dispositivos ni auditoría privada del comercio.
                  </div>
                </div>

                {/* Notes */}
                <div>
                  <label className="text-xs font-semibold text-[#171412] block mb-1">
                    Notas internas de suscripción
                  </label>
                  <input
                    type="text"
                    maxLength={1000}
                    value={draft.notes}
                    onChange={(e) =>
                      setDraft({ ...draft, notes: e.target.value })
                    }
                    placeholder="Ej: Abonó por transferencia bancaria hasta fin de mes..."
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>

                <div className="pt-2 border-t border-[#E6DFD5] flex flex-wrap items-center justify-between gap-3">
                  <p className="text-[11px] text-[#6E655F] flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    Solo el Super-Admin puede modificar este documento en Firestore.
                  </p>
                  <button
                    type="button"
                    disabled={savingDraft}
                    onClick={() => void handleSaveDraft()}
                    className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-60"
                  >
                    {savingDraft ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    <span>
                      {savingDraft
                        ? "Guardando..."
                        : "Guardar cambios de licencia"}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : subTab === "global_moderation" ? (
        <GlobalModerationPanel actorUid={auth.currentUser?.uid || ""} />
      ) : (
        /* Plan Requests Tab */
        <div className="bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden">
          {loadingRequests ? (
            <div className="p-8 text-center text-sm text-[#6E655F]">
              Cargando solicitudes de compra...
            </div>
          ) : requests.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#6E655F]">
              Todavía no ingresaron solicitudes de alta o renovación por transferencia.
            </div>
          ) : (
            <div className="divide-y divide-[#F2EEE8]">
              {requests.map((req) => (
                <div
                  key={req.id}
                  className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="flex flex-col gap-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#171412]">
                        {req.storeName}
                      </span>
                      <span className="text-xs font-semibold text-[#7A1C2E]">
                        · {req.planName} ({formatARS(req.monthlyPriceArs)}/mes)
                      </span>
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#FAF8F5] border border-[#E6DFD5] text-[#6E655F]">
                        {req.paymentGateway === "transferencia" ? "Transferencia Bancaria" : req.paymentGateway}
                      </span>
                    </div>
                    <p className="text-xs text-[#6E655F]">
                      Email: <strong className="text-[#171412]">{req.contactEmail}</strong>{" "}
                      · WhatsApp:{" "}
                      <strong className="text-[#171412]">{req.whatsapp}</strong>
                    </p>
                    {(req.transferSenderName || req.transferReference) && (
                      <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px]">
                        {req.transferSenderName && (
                          <span className="px-2 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] font-medium">
                            Titular: {req.transferSenderName}
                          </span>
                        )}
                        {req.transferReference && (
                          <span className="px-2 py-0.5 rounded bg-[#FAF8F5] border border-[#E6DFD5] text-[#171412] font-mono font-semibold">
                            Comprobante: {req.transferReference}
                          </span>
                        )}
                      </div>
                    )}
                    {req.notes && (
                      <p className="text-xs text-[#6E655F] italic">
                        Nota: {req.notes}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <select
                      value={req.status}
                      onChange={(e) =>
                        void handleRequestStatusChange(
                          req,
                          e.target.value as PlanRequestStatus
                        )
                      }
                      aria-label={`Estado de solicitud de ${req.storeName}`}
                      className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                    >
                      <option value="pending">Pendiente</option>
                      <option value="contacted">Contactado</option>
                      <option value="activated">Activado</option>
                      <option value="rejected">Rechazado</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => void handleActivatePlanFromRequest(req)}
                      className="min-h-[38px] px-3.5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Aprobar transferencia (+30 días)</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
