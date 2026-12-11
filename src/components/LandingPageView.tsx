import { useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowRight,
  BellRing,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  HardDrive,
  Landmark,
  LogIn,
  Printer,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Store,
  Users,
  WifiOff,
  X,
} from "lucide-react";
import { createPlanRequest, subscribeSaasGlobalConfig } from "../lib/saasStore";
import { formatARS } from "../lib/storage";
import {
  SAAS_PLANS,
  type PlanRequest,
  type SaasGlobalConfig,
  type SaasPlanDefinition,
  type SaasPlanId,
} from "../types/saas";
import {
  formatFirestoreUserError,
  registerWithEmailPassword,
  requestPasswordReset,
  signInWithEmailPassword,
} from "../lib/firebase";
import heroCellarImg from "../assets/images/cellar_welcome_hero_1794509464952.jpg";

interface LandingPageViewProps {
  onSignIn: () => void;
  signingIn: boolean;
  authError: string | null;
}

const CAPABILITIES = [
  {
    icon: Printer,
    title: "Punto de Venta Rápido",
    desc: "Facturación ágil con lector de código de barras, múltiples medios de pago, impresión térmica ESC/POS de 80mm / 58mm y envío de comprobantes por WhatsApp.",
  },
  {
    icon: Globe,
    title: "Catálogo Online Autogestionable",
    desc: "Publicá tus listados de precios minoristas o mayoristas con enlace corto personalizado, fotos, variantes y zonas de envío configurables al instante.",
  },
  {
    icon: BellRing,
    title: "Pedidos Web en Tiempo Real",
    desc: "Recibí pedidos desde el catálogo directo en el panel con alerta sonora, control de retiro o envío a domicilio y descuento automático de stock.",
  },
  {
    icon: WifiOff,
    title: "Arquitectura Offline-First",
    desc: "Seguí vendiendo y consultando stock incluso si se corta internet. La caché local de Firestore sincroniza automáticamente con la nube al reconectar.",
  },
];

export default function LandingPageView({
  onSignIn,
  signingIn,
  authError,
}: LandingPageViewProps) {
  const [checkoutPlan, setCheckoutPlan] = useState<SaasPlanDefinition | null>(null);
  const [storeName, setStoreName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [transferSenderName, setTransferSenderName] = useState("");
  const [transferReference, setTransferReference] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdRequest, setCreatedRequest] = useState<PlanRequest | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [globalConfig, setGlobalConfig] = useState<SaasGlobalConfig | null>(null);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [emailAuthMode, setEmailAuthMode] = useState<"login" | "register" | "reset">("login");
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [emailAuthLoading, setEmailAuthLoading] = useState(false);
  const [emailAuthError, setEmailAuthError] = useState<string | null>(null);
  const [emailAuthNotice, setEmailAuthNotice] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribeSaasGlobalConfig(
      (cfg) => setGlobalConfig(cfg),
      () => undefined
    );
    return () => unsub();
  }, []);

  const hasBankTransferDetails = Boolean(
    globalConfig?.bankTransferCbu ||
      globalConfig?.bankTransferAlias ||
      globalConfig?.bankTransferHolder ||
      globalConfig?.bankTransferBank
  );

  const handleCopyField = (key: string, value: string | undefined) => {
    if (!value || typeof navigator === "undefined" || !navigator.clipboard) return;
    navigator.clipboard.writeText(value).then(() => {
      setCopiedField(key);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === key ? null : prev));
      }, 1800);
    }).catch(() => undefined);
  };

  const openCheckoutForPlan = (planId: Exclude<SaasPlanId, "trial">) => {
    const found = SAAS_PLANS.find((p) => p.id === planId) ?? SAAS_PLANS[1];
    setCheckoutPlan(found);
    setSubmitError(null);
    setCreatedRequest(null);
  };

  const handleSubmitCheckout = async (e: FormEvent) => {
    e.preventDefault();
    if (!checkoutPlan || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const req = await createPlanRequest({
        planId: checkoutPlan.id,
        storeName,
        contactEmail,
        whatsapp,
        paymentGateway: "transferencia",
        transferSenderName,
        transferReference,
        notes,
      });
      setCreatedRequest(req);
    } catch (err) {
      setSubmitError(
        formatFirestoreUserError(
          err,
          "No se pudo registrar tu solicitud. Revisá los datos e intentá nuevamente."
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (emailAuthLoading) return;
    setEmailAuthError(null);
    setEmailAuthNotice(null);
    const cleanEmail = emailInput.trim();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      setEmailAuthError("Ingresá un correo electrónico válido.");
      return;
    }
    setEmailAuthLoading(true);
    try {
      if (emailAuthMode === "reset") {
        await requestPasswordReset(cleanEmail);
        setEmailAuthNotice("Te enviamos un correo para restablecer tu contraseña.");
      } else if (emailAuthMode === "register") {
        if (passwordInput.length < 6) {
          setEmailAuthError("La contraseña debe tener al menos 6 caracteres.");
          return;
        }
        await registerWithEmailPassword(cleanEmail, passwordInput);
        setEmailAuthNotice(
          "Cuenta creada. Revisá tu casilla para verificar el correo antes de enviar artículos a la Base Global."
        );
      } else {
        await signInWithEmailPassword(cleanEmail, passwordInput);
        setEmailModalOpen(false);
      }
    } catch (err) {
      setEmailAuthError(
        formatFirestoreUserError(err, "No se pudo completar la autenticación. Revisá tus datos.")
      );
    } finally {
      setEmailAuthLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#171412] flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-[#FAF8F5]/95 backdrop-blur-md border-b border-[#E6DFD5]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#7A1C2E] text-white flex items-center justify-center font-serif text-lg font-semibold shrink-0">
              C
            </div>
            <div className="min-w-0">
              <span className="font-serif text-xl font-semibold tracking-tight text-[#171412] block leading-none">
                CavaScan
              </span>
              <span className="text-[11px] text-[#6E655F] hidden sm:block">
                Gestión Comercial · POS · Catálogo &amp; Pedidos Web
              </span>
            </div>
          </div>

          <nav
            aria-label="Navegación comercial"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-[#6E655F]"
          >
            <a href="#funciones" className="hover:text-[#171412] transition-colors">
              Funcionalidades
            </a>
            <a href="#planes" className="hover:text-[#171412] transition-colors">
              Planes y Precios
            </a>
            <a href="#offline" className="hover:text-[#171412] transition-colors">
              Offline-First
            </a>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onSignIn}
              disabled={signingIn}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[#171412] text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {signingIn ? (
                <RefreshCw className="w-4 h-4 animate-spin text-[#7A1C2E]" />
              ) : (
                <LogIn className="w-4 h-4 text-[#7A1C2E]" />
              )}
              <span>{signingIn ? "Conectando..." : "Ingresar"}</span>
            </button>
            <button
              type="button"
              onClick={() => openCheckoutForPlan("comercio")}
              className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <span>Comprar / Contratar</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {authError && (
        <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 pt-4">
          <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-3 text-xs sm:text-sm text-[#B91C1C] flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{authError}</span>
          </div>
        </div>
      )}

      {/* Hero Editorial Split */}
      <section className="max-w-6xl mx-auto w-full px-4 sm:px-6 pt-10 sm:pt-14 pb-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          <div className="lg:col-span-7 flex flex-col gap-5">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#7A1C2E]">
              Plataforma SaaS para Comercios, Vinotecas y Distribuidoras
            </p>
            <h1 className="font-serif text-4xl sm:text-5xl lg:text-[54px] font-semibold text-[#171412] leading-[1.06] tracking-tight">
              Tu caja POS, catálogo online y pedidos web funcionando aún sin internet
            </h1>
            <p className="text-base sm:text-lg text-[#6E655F] leading-relaxed max-w-2xl">
              Centralizá inventario con código de barras, ventas en mostrador con tickets térmicos de 80mm, catálogo público autogestionable, proveedores, clientes y empleados con permisos granulares.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => openCheckoutForPlan("comercio")}
                className="min-h-[48px] px-6 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
              >
                <Landmark className="w-4 h-4" />
                <span>Comprar / Contratar ahora</span>
              </button>
              <button
                type="button"
                onClick={onSignIn}
                disabled={signingIn}
                className="min-h-[48px] px-5 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[#171412] text-sm font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-60"
              >
                {signingIn ? (
                  <RefreshCw className="w-4 h-4 animate-spin text-[#7A1C2E]" />
                ) : (
                  <LogIn className="w-4 h-4 text-[#7A1C2E]" />
                )}
                <span>Ingresar con Google</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmailAuthError(null);
                  setEmailAuthNotice(null);
                  setEmailModalOpen(true);
                }}
                disabled={signingIn}
                className="min-h-[48px] px-5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412] text-sm font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-60"
              >
                <span>Ingresar con Email</span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-4 pt-4 border-t border-[#E6DFD5] max-w-xl">
              <div>
                <p className="font-mono text-lg sm:text-xl font-bold text-[#171412] tabular-nums">
                  100%
                </p>
                <p className="text-xs text-[#6E655F]">Operación Offline-First</p>
              </div>
              <div>
                <p className="font-mono text-lg sm:text-xl font-bold text-[#171412] tabular-nums">
                  80mm
                </p>
                <p className="text-xs text-[#6E655F]">Tickets ESC/POS &amp; WhatsApp</p>
              </div>
              <div>
                <p className="font-mono text-lg sm:text-xl font-bold text-[#7A1C2E] tabular-nums">
                  Multi-Caja
                </p>
                <p className="text-xs text-[#6E655F]">Dueño + Empleados</p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-2xl overflow-hidden border border-[#E6DFD5] bg-white shadow-sm">
              <div className="aspect-[4/3] bg-[#F2EEE8] overflow-hidden">
                <img
                  src={heroCellarImg}
                  alt="CavaScan Sistema de Ventas, Catálogo Online y Pedidos Web"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-5 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#7A1C2E]">
                    Respaldo en la nube + caché local
                  </span>
                  <span className="text-xs font-mono text-[#6E655F]">
                    Firebase Firestore
                  </span>
                </div>
                <p className="text-sm font-semibold text-[#171412]">
                  Tus empleados cobran en Caja POS y reciben Pedidos Web sin ver costos ni borrar inventario.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Capabilities Grid */}
      <section
        id="funciones"
        className="border-t border-[#E6DFD5] bg-white py-12 sm:py-16"
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col gap-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#7A1C2E]">
              Módulos integrados
            </p>
            <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#171412] mt-1">
              Todo lo que necesita tu comercio en un solo lugar
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {CAPABILITIES.map((cap) => {
              const Icon = cap.icon;
              return (
                <div
                  key={cap.title}
                  className="rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-5 flex flex-col gap-3"
                >
                  <div className="w-10 h-10 rounded-xl bg-white border border-[#E6DFD5] flex items-center justify-center text-[#7A1C2E]">
                    <Icon className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-semibold text-[#171412]">
                    {cap.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-[#6E655F] leading-relaxed">
                    {cap.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Offline-First & Employee Security Callout */}
      <section id="offline" className="border-t border-[#E6DFD5] bg-[#FAF8F5] py-12">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="rounded-2xl border border-[#E6DFD5] bg-white p-6 flex flex-col gap-3">
            <div className="flex items-center gap-2.5 text-[#7A1C2E]">
              <HardDrive className="w-5 h-5" />
              <h3 className="text-lg font-semibold text-[#171412]">
                Motor Offline-First con Firestore Local
              </h3>
            </div>
            <p className="text-sm text-[#6E655F] leading-relaxed">
              Cada lectura y venta se guarda en la base local del dispositivo con IndexedDB. Si se cae la conexión del local, la caja sigue emitiendo tickets, descontando stock y encolando operaciones para sincronizarlas automáticamente apenas vuelve internet.
            </p>
          </div>

          <div className="rounded-2xl border border-[#E6DFD5] bg-white p-6 flex flex-col gap-3">
            <div className="flex items-center gap-2.5 text-[#7A1C2E]">
              <Users className="w-5 h-5" />
              <h3 className="text-lg font-semibold text-[#171412]">
                Sub-cuentas de Empleados con Permisos Estrictos
              </h3>
            </div>
            <p className="text-sm text-[#6E655F] leading-relaxed">
              Vinculá el correo de Google de tus vendedores desde tu panel. Ellos comparten tu stock en tiempo real para cobrar en POS y gestionar Pedidos Web, pero nunca pueden ver tus costos, márgenes, ganancias ni eliminar artículos o cambiar precios base.
            </p>
          </div>
        </div>
      </section>

      {/* Pricing Section */}
      <section
        id="planes"
        className="border-t border-[#E6DFD5] bg-white py-12 sm:py-16"
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col gap-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-[#7A1C2E]">
                Suscripciones mensuales
              </p>
              <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#171412] mt-1">
                Elegí el plan ideal para tu comercio
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-[#6E655F] max-w-sm">
              Pago mensual por transferencia bancaria con verificación rápida y respaldo en la nube.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
            {SAAS_PLANS.map((plan) => (
              <div
                key={plan.id}
                className={`rounded-2xl p-6 flex flex-col justify-between gap-6 border ${
                  plan.recommended
                    ? "border-[#7A1C2E] bg-[#FAF8F5] shadow-md"
                    : "border-[#E6DFD5] bg-white"
                }`}
              >
                <div className="flex flex-col gap-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-serif text-2xl font-semibold text-[#171412]">
                        {plan.name}
                      </h3>
                      <p className="text-xs text-[#6E655F] mt-1">{plan.audience}</p>
                    </div>
                    {plan.recommended && (
                      <span className="text-[11px] font-semibold text-[#7A1C2E] bg-[#7A1C2E]/10 px-2.5 py-1 rounded-lg shrink-0">
                        Recomendado
                      </span>
                    )}
                  </div>

                  <div className="pt-2 border-t border-[#E6DFD5]">
                    <div className="flex items-baseline gap-1.5">
                      <span className="font-mono text-3xl font-bold tabular-nums text-[#171412]">
                        {formatARS(plan.monthlyPriceArs)}
                      </span>
                      <span className="text-xs text-[#6E655F]">/ mes</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center bg-white border border-[#E6DFD5] rounded-xl p-2.5">
                    <div>
                      <p className="font-mono text-sm font-bold tabular-nums text-[#171412]">
                        {plan.limite_productos.toLocaleString("es-AR")}
                      </p>
                      <p className="text-[11px] text-[#6E655F]">Productos</p>
                    </div>
                    <div className="border-x border-[#E6DFD5]">
                      <p className="font-mono text-sm font-bold tabular-nums text-[#171412]">
                        {plan.limite_ventas_mes.toLocaleString("es-AR")}
                      </p>
                      <p className="text-[11px] text-[#6E655F]">Ventas/mes</p>
                    </div>
                    <div>
                      <p className="font-mono text-sm font-bold tabular-nums text-[#171412]">
                        {plan.limite_empleados}
                      </p>
                      <p className="text-[11px] text-[#6E655F]">
                        Empleado{plan.limite_empleados === 1 ? "" : "s"}
                      </p>
                    </div>
                  </div>

                  <ul className="flex flex-col gap-2.5 text-xs sm:text-sm text-[#171412]">
                    {plan.highlights.map((item) => (
                      <li key={item} className="flex items-start gap-2">
                        <Check className="w-4 h-4 text-[#7A1C2E] shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => openCheckoutForPlan(plan.id)}
                  className={`w-full min-h-[46px] px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
                    plan.recommended
                      ? "bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white"
                      : "bg-[#171412] hover:bg-[#2E2926] text-white"
                  }`}
                >
                  <ShoppingBag className="w-4 h-4" />
                  <span>Comprar / Contratar ahora</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="mt-auto border-t border-[#E6DFD5] bg-[#FAF8F5] py-6">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#6E655F]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#7A1C2E]" />
            <span>
              CavaScan SaaS · Persistencia local Offline-First + respaldo seguro en Firebase
            </span>
          </div>
          <button
            type="button"
            onClick={onSignIn}
            className="font-semibold text-[#7A1C2E] hover:underline"
          >
            Ya tengo cuenta · Ingresar con Google
          </button>
        </div>
      </footer>

      {/* Checkout / Contrata Modal */}
      {checkoutPlan && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-[#E6DFD5] rounded-2xl max-w-lg w-full shadow-2xl overflow-hidden my-auto">
            <div className="px-5 py-4 border-b border-[#E6DFD5] bg-[#FAF8F5] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Store className="w-5 h-5 text-[#7A1C2E] shrink-0" />
                <div className="min-w-0">
                  <h3 className="font-serif text-xl font-semibold text-[#171412] truncate">
                    Contratar {checkoutPlan.name}
                  </h3>
                  <p className="text-xs text-[#6E655F] font-mono tabular-nums">
                    {formatARS(checkoutPlan.monthlyPriceArs)} / mes · Hasta{" "}
                    {checkoutPlan.limite_productos} productos
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutPlan(null)}
                aria-label="Cerrar ventana"
                className="min-h-[38px] min-w-[38px] rounded-xl border border-[#E6DFD5] bg-white flex items-center justify-center text-[#6E655F] hover:text-[#171412]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createdRequest ? (
              <div className="p-6 flex flex-col gap-4">
                <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] p-4 flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-[#065F46] shrink-0 mt-0.5" />
                  <div className="text-xs sm:text-sm text-[#065F46]">
                    <p className="font-semibold">
                      Solicitud registrada correctamente ({createdRequest.planName})
                    </p>
                    <p className="mt-1">
                      Referencia:{" "}
                      <span className="font-mono font-bold">{createdRequest.id}</span>
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 text-xs sm:text-sm text-[#171412] flex flex-col gap-2">
                  <p className="font-semibold">Pasos para activar tu licencia:</p>
                  <p className="text-[#6E655F]">
                    1. Ingresá a la plataforma usando tu cuenta de Google{" "}
                    <strong className="text-[#171412]">
                      {createdRequest.contactEmail}
                    </strong>{" "}
                    para vincular tu comercio automáticamente.
                  </p>
                  <p className="text-[#6E655F]">
                    2. Medio de pago:{" "}
                    <strong className="text-[#171412]">Transferencia Bancaria</strong>{" "}
                    ({formatARS(createdRequest.monthlyPriceArs)} / mes).
                    {createdRequest.transferReference && (
                      <>
                        {" "}Comprobante informado:{" "}
                        <span className="font-mono font-semibold text-[#171412]">
                          {createdRequest.transferReference}
                        </span>.
                      </>
                    )}
                    {" "}Apenas verifiquemos la transferencia, habilitaremos tus límites completos desde el Panel Maestro.
                  </p>
                  {hasBankTransferDetails && globalConfig && (
                    <div className="mt-1 pt-2.5 border-t border-[#E6DFD5] text-xs space-y-1 text-[#171412]">
                      {globalConfig.bankTransferBank && (
                        <p>Banco / Billetera: <strong>{globalConfig.bankTransferBank}</strong></p>
                      )}
                      {globalConfig.bankTransferHolder && (
                        <p>Titular: <strong>{globalConfig.bankTransferHolder}</strong>{globalConfig.bankTransferCuit ? ` · CUIT ${globalConfig.bankTransferCuit}` : ""}</p>
                      )}
                      {globalConfig.bankTransferCbu && (
                        <p className="font-mono">CBU/CVU: <strong>{globalConfig.bankTransferCbu}</strong></p>
                      )}
                      {globalConfig.bankTransferAlias && (
                        <p className="font-mono">Alias: <strong>{globalConfig.bankTransferAlias}</strong></p>
                      )}
                      {globalConfig.bankTransferWhatsapp && (
                        <p>WhatsApp comprobantes: <strong>{globalConfig.bankTransferWhatsapp}</strong></p>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setCheckoutPlan(null);
                      onSignIn();
                    }}
                    className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>Ingresar ahora con Google</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCheckoutPlan(null)}
                    className="min-h-[46px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-sm font-medium text-[#171412] hover:bg-[#F2EEE8]"
                  >
                    Cerrar
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmitCheckout(e)} className="p-5 flex flex-col gap-4">
                <div>
                  <label className="text-xs font-semibold text-[#171412] block mb-1.5">
                    Plan seleccionado
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {SAAS_PLANS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setCheckoutPlan(p)}
                        className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-left transition-colors ${
                          checkoutPlan.id === p.id
                            ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.06] text-[#7A1C2E]"
                            : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412]"
                        }`}
                      >
                        <p className="text-xs font-semibold truncate">{p.name}</p>
                        <p className="text-[11px] font-mono tabular-nums opacity-85">
                          {formatARS(p.monthlyPriceArs)}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-[#171412] block mb-1">
                      Nombre del comercio *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={storeName}
                      onChange={(e) => setStoreName(e.target.value)}
                      placeholder="Ej: Vinoteca Hermelinda"
                      className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#171412] block mb-1">
                      WhatsApp de contacto *
                    </label>
                    <input
                      type="tel"
                      required
                      maxLength={30}
                      value={whatsapp}
                      onChange={(e) => setWhatsapp(e.target.value)}
                      placeholder="Ej: +54 9 11 5555-1234"
                      className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-semibold text-[#171412] block mb-1">
                    Correo de Google con el que vas a ingresar *
                  </label>
                  <input
                    type="email"
                    required
                    maxLength={200}
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="tucomercio@gmail.com"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>

                {/* Bank Transfer Instructions & Receipt Info */}
                <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                      <Landmark className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      Pago por Transferencia Bancaria
                    </span>
                    <span className="text-xs font-mono font-bold text-[#7A1C2E] tabular-nums">
                      {formatARS(checkoutPlan.monthlyPriceArs)}
                    </span>
                  </div>

                  {hasBankTransferDetails && globalConfig ? (
                    <div className="grid grid-cols-1 gap-1.5 text-xs text-[#171412] bg-white border border-[#E6DFD5] rounded-xl p-3">
                      {globalConfig.bankTransferBank && (
                        <p>
                          <span className="text-[#6E655F]">Banco / Billetera:</span>{" "}
                          <strong>{globalConfig.bankTransferBank}</strong>
                        </p>
                      )}
                      {globalConfig.bankTransferHolder && (
                        <p>
                          <span className="text-[#6E655F]">Titular:</span>{" "}
                          <strong>{globalConfig.bankTransferHolder}</strong>
                          {globalConfig.bankTransferCuit ? ` · CUIT ${globalConfig.bankTransferCuit}` : ""}
                        </p>
                      )}
                      {globalConfig.bankTransferCbu && (
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate">
                            <span className="text-[#6E655F]">CBU / CVU:</span>{" "}
                            <strong className="font-mono">{globalConfig.bankTransferCbu}</strong>
                          </p>
                          <button
                            type="button"
                            onClick={() => handleCopyField("cbu", globalConfig.bankTransferCbu)}
                            className="px-2 py-1 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[11px] font-medium inline-flex items-center gap-1 shrink-0"
                          >
                            {copiedField === "cbu" ? <Check className="w-3 h-3 text-[#1E6B43]" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedField === "cbu" ? "Copiado" : "Copiar"}</span>
                          </button>
                        </div>
                      )}
                      {globalConfig.bankTransferAlias && (
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate">
                            <span className="text-[#6E655F]">Alias:</span>{" "}
                            <strong className="font-mono">{globalConfig.bankTransferAlias}</strong>
                          </p>
                          <button
                            type="button"
                            onClick={() => handleCopyField("alias", globalConfig.bankTransferAlias)}
                            className="px-2 py-1 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[11px] font-medium inline-flex items-center gap-1 shrink-0"
                          >
                            {copiedField === "alias" ? <Check className="w-3 h-3 text-[#1E6B43]" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedField === "alias" ? "Copiado" : "Copiar"}</span>
                          </button>
                        </div>
                      )}
                      {globalConfig.bankTransferWhatsapp && (
                        <p>
                          <span className="text-[#6E655F]">WhatsApp comprobantes:</span>{" "}
                          <strong className="font-mono">{globalConfig.bankTransferWhatsapp}</strong>
                        </p>
                      )}
                      {globalConfig.bankTransferInstructions && (
                        <p className="text-[11px] text-[#6E655F] pt-1 border-t border-[#F2EEE8]">
                          {globalConfig.bankTransferInstructions}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#6E655F]">
                      Registrá tu solicitud para recibir los datos bancarios por WhatsApp y activar tu comercio apenas acreditada la transferencia.
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <div>
                      <label className="text-[11px] font-semibold text-[#171412] block mb-1">
                        Titular que transfiere (opcional)
                      </label>
                      <input
                        type="text"
                        maxLength={120}
                        value={transferSenderName}
                        onChange={(e) => setTransferSenderName(e.target.value)}
                        placeholder="Nombre o razón social"
                        className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs focus:outline-none focus:border-[#7A1C2E]"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-[#171412] block mb-1">
                        N° comprobante / operación (opcional)
                      </label>
                      <input
                        type="text"
                        maxLength={120}
                        value={transferReference}
                        onChange={(e) => setTransferReference(e.target.value)}
                        placeholder="Ej: 000459128 o Mercado Pago"
                        className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs focus:outline-none focus:border-[#7A1C2E]"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-semibold text-[#171412] block mb-1">
                    Comentarios o cantidad de cajas (opcional)
                  </label>
                  <input
                    type="text"
                    maxLength={300}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Ej: 1 caja principal + 2 vendedores"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>

                {submitError && (
                  <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2.5 text-xs text-[#B91C1C]">
                    {submitError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setCheckoutPlan(null)}
                    className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs sm:text-sm font-medium text-[#6E655F]"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-60"
                  >
                    {submitting ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    <span>
                      {submitting ? "Registrando..." : "Confirmar solicitud de plan"}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {emailModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Acceso con correo y contraseña"
        >
          <div className="bg-white w-full max-w-md rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E6DFD5] flex items-center justify-between">
              <div>
                <h2 className="font-serif text-lg font-semibold text-[#171412]">
                  {emailAuthMode === "register"
                    ? "Crear cuenta con Email"
                    : emailAuthMode === "reset"
                      ? "Recuperar contraseña"
                      : "Ingresar con Email"}
                </h2>
                <p className="text-xs text-[#6E655F]">
                  Acceso seguro con correo verificado (sin usuarios anónimos).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEmailModalOpen(false)}
                className="p-2 rounded-lg text-[#6E655F] hover:bg-[#F2EEE8]"
                aria-label="Cerrar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleEmailAuthSubmit} className="p-5 flex flex-col gap-3.5">
              <div className="flex items-center gap-1.5 bg-[#FAF8F5] p-1 rounded-xl border border-[#E6DFD5]">
                <button
                  type="button"
                  onClick={() => {
                    setEmailAuthMode("login");
                    setEmailAuthError(null);
                  }}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    emailAuthMode === "login"
                      ? "bg-[#7A1C2E] text-white"
                      : "text-[#6E655F] hover:text-[#171412]"
                  }`}
                >
                  Ingresar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmailAuthMode("register");
                    setEmailAuthError(null);
                  }}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    emailAuthMode === "register"
                      ? "bg-[#7A1C2E] text-white"
                      : "text-[#6E655F] hover:text-[#171412]"
                  }`}
                >
                  Registrarme
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmailAuthMode("reset");
                    setEmailAuthError(null);
                  }}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    emailAuthMode === "reset"
                      ? "bg-[#7A1C2E] text-white"
                      : "text-[#6E655F] hover:text-[#171412]"
                  }`}
                >
                  Olvidé clave
                </button>
              </div>

              <div>
                <label className="text-xs font-semibold text-[#171412] block mb-1">
                  Correo electrónico
                </label>
                <input
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="comercio@ejemplo.com"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#7A1C2E]"
                />
              </div>

              {emailAuthMode !== "reset" && (
                <div>
                  <label className="text-xs font-semibold text-[#171412] block mb-1">
                    Contraseña
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>
              )}

              {emailAuthError && (
                <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs text-[#B91C1C]">
                  {emailAuthError}
                </div>
              )}

              {emailAuthNotice && (
                <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-2 text-xs text-[#065F46]">
                  {emailAuthNotice}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setEmailModalOpen(false);
                    onSignIn();
                  }}
                  className="text-xs font-semibold text-[#7A1C2E] hover:underline"
                >
                  Usar cuenta de Google
                </button>
                <button
                  type="submit"
                  disabled={emailAuthLoading}
                  className="min-h-[42px] px-5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-60"
                >
                  {emailAuthLoading && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {emailAuthMode === "register"
                      ? "Crear cuenta"
                      : emailAuthMode === "reset"
                        ? "Enviar enlace"
                        : "Ingresar"}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
