import {
  ArrowRight,
  Banknote,
  BookMarked,
  BookOpen,
  Calculator,
  Camera,
  CheckCircle2,
  Clock,
   CreditCard,
  Download,
  FileText,
  Globe,
  History,
  Keyboard,
  Package,
  Printer,
  QrCode,
  Receipt,
  Repeat,
  ScanBarcode,
  ShoppingBag,
  Sparkles,
  Store,
  TrendingUp,
  Truck,
  Users,
} from "lucide-react";
import type { AppTab } from "../types/wine";
import type {
  ArticlesSubTab,
  CustomersSubTab,
  PurchasesSubTab,
  SuppliersSubTab,
} from "../types/erp";
import heroWorkflowImg from "../assets/images/guide_hero_workflow_1795468984621.jpg";
import articlesPricingImg from "../assets/images/guide_articles_pricing_1795468986165.jpg";
import posCheckoutImg from "../assets/images/guide_pos_checkout_1795468986411.jpg";

interface HowToUseViewProps {
  onNavigate: (
    tab: AppTab,
    options?: {
      articlesSubTab?: ArticlesSubTab;
      suppliersSubTab?: SuppliersSubTab;
      customersSubTab?: CustomersSubTab;
      purchasesSubTab?: PurchasesSubTab;
    }
  ) => void;
}

const GUIDE_SECTIONS = [
  { id: "guia-articulos", label: "1. Artículos y Precios" },
  { id: "guia-base-global", label: "1b. Base Global" },
  { id: "guia-proveedores", label: "2. Proveedores y Cheques" },
  { id: "guia-compras", label: "3. Compras y Stock" },
  { id: "guia-pos", label: "4. Caja POS, Bonos y Último Pedido" },
  { id: "guia-clientes", label: "5. Clientes y Cta. Cte." },
  { id: "guia-ventas-catalogo", label: "6. Ventas y Pedidos Web" },
  { id: "guia-promos", label: "7. Promociones y Combos" },
  { id: "guia-respaldo", label: "8. Respaldo y Ajustes" },
] as const;

export default function HowToUseView({ onNavigate }: HowToUseViewProps) {
  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div className="flex flex-col gap-6 pb-8">
      {/* Hero Banner */}
      <section className="bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 shadow-2xs">
        <div className="lg:col-span-7 p-5 sm:p-7 flex flex-col justify-between gap-5">
          <div className="flex flex-col gap-3">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#7A1C2E]">
              <BookMarked className="w-4 h-4" />
              <span>Manual Didáctico Paso a Paso · Explicación Sencilla</span>
            </div>
            <h1 className="font-editorial text-3xl sm:text-4xl font-bold text-[#171412] leading-tight tracking-tight">
              ¿Cómo se usa el sistema?
            </h1>
            <p className="text-sm text-[#6E655F] leading-relaxed max-w-2xl">
              Bienvenido a la guía oficial. Aquí aprenderás de forma muy fácil y paso a paso cómo funciona cada rincón de tu sistema: desde cargar productos con fotos o listas de precios, registrar facturas de proveedores, cobrar en la Caja POS con bonificaciones y repetición de último pedido, hasta vender por internet y controlar cuentas corrientes.
            </p>
          </div>

          {/* Quick Jump Index */}
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6E655F]">
              Índice rápido de secciones
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
              {GUIDE_SECTIONS.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => scrollToSection(sec.id)}
                  className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#7A1C2E] hover:bg-[#7A1C2E]/[0.04] text-left text-xs font-semibold text-[#171412] flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="truncate">{sec.label}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 relative min-h-[220px] lg:min-h-[300px] bg-[#F2EEE8] border-t lg:border-t-0 lg:border-l border-[#E6DFD5]">
          <img
            src={heroWorkflowImg}
            alt="Mostrador de comercio con lector de códigos e impresora térmica"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-4 text-white">
            <p className="text-xs font-semibold">
              Todo conectado y en la nube
            </p>
            <p className="text-[11px] text-white/85">
              Cualquier cambio que hagas en stock, precios o ventas se actualiza al instante en todos tus dispositivos.
            </p>
          </div>
        </div>
      </section>

      {/* 4 Core Workflow Steps */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            step: "Paso 1",
            title: "Cargá tus Artículos",
            desc: "Creá productos manuales, escaneá códigos o importá listas en PDF/imagen con tus costos y ganancias.",
            actionLabel: "Ir a Artículos",
            onClick: () => onNavigate("articles", { articlesSubTab: "manual" }),
          },
          {
            step: "Paso 2",
            title: "Proveedores y Stock",
            desc: "Registrá facturas de proveedores y actualiza tu inventario de forma automática al recibir mercadería.",
            actionLabel: "Ir a Compras",
            onClick: () => onNavigate("purchases", { purchasesSubTab: "register" }),
          },
          {
            step: "Paso 3",
            title: "Cobrá en Caja POS",
            desc: "Escaneá con pistola o cámara, aplicá bonificaciones 100% sin cargo o repetí el último pedido al toque.",
            actionLabel: "Abrir Caja POS",
            onClick: () => onNavigate("pos"),
          },
          {
            step: "Paso 4",
            title: "Ventas y Catálogo Web",
            desc: "Monitoreá caja diaria, cuentas corrientes y recibí pedidos online directos a tu WhatsApp.",
            actionLabel: "Ver Ventas",
            onClick: () => onNavigate("sales"),
          },
        ].map((item) => (
          <div
            key={item.step}
            className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col justify-between gap-3 shadow-2xs"
          >
            <div className="flex flex-col gap-1">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#7A1C2E]">
                {item.step}
              </span>
              <h2 className="text-base font-bold text-[#171412]">
                {item.title}
              </h2>
              <p className="text-xs text-[#6E655F] leading-relaxed">
                {item.desc}
              </p>
            </div>
            <button
              type="button"
              onClick={item.onClick}
              className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#7A1C2E] text-xs font-semibold text-[#7A1C2E] inline-flex items-center justify-between gap-1.5 transition-colors"
            >
              <span>{item.actionLabel}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </section>

      {/* SECTION 1: ARTICULOS */}
      <section
        id="guia-articulos"
        className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 sm:p-6 flex flex-col gap-5 shadow-2xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2EEE8] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <Package className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-editorial text-2xl font-bold text-[#171412]">
                1. Artículos, Costos y Precios
              </h2>
              <p className="text-xs text-[#6E655F]">
                Cómo dar de alta productos, definir márgenes Minorista y Mayorista y controlar el stock.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("articles", { articlesSubTab: "manual" })}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5"
          >
            <span>Crear Artículo Manual</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 rounded-xl overflow-hidden border border-[#E6DFD5] bg-[#FAF8F5]">
            <img
              src={articlesPricingImg}
              alt="Artículos y planillas de precios"
              referrerPolicy="no-referrer"
              className="w-full aspect-[4/3] object-cover"
            />
            <div className="p-3 bg-[#FAF8F5] border-t border-[#E6DFD5] text-[11px] text-[#6E655F]">
              Podés elegir categorías predeterminadas (Vinos, Cervezas, Salames, Quesos, Snacks, Gaseosas, Tabacos, etc.) o crear categorías propias.
            </div>
          </div>

          <div className="lg:col-span-7 flex flex-col gap-3 text-xs text-[#6E655F] leading-relaxed">
            <p>
              El módulo de <strong className="text-[#171412]">Artículos</strong> es el corazón de tu comercio. Aquí organizas todo lo que vendes:
            </p>
            <ul className="flex flex-col gap-2">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#7A1C2E] shrink-0 mt-0.5" />
                <span>
                  <strong className="text-[#171412]">Categorías Inteligentes:</strong> Al elegir una categoría como Vinos, el formulario te pide añada (cosecha) y varietal. Si elegís Quesos, Fiambres o Snacks, cambia automáticamente a marca y peso/contenido. También podés crear nuevas categorías con el botón «+ Nueva categoría».
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#7A1C2E] shrink-0 mt-0.5" />
                <span>
                  <strong className="text-[#171412]">Costo y Ganancia:</strong> Ingresas el costo de compra y el sistema calcula o te permite fijar el porcentaje (%) o monto fijo ($) de ganancia para venta <strong className="text-[#171412]">Minorista</strong> (mostrador) y <strong className="text-[#171412]">Mayorista</strong> (revendedores).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#7A1C2E] shrink-0 mt-0.5" />
                <span>
                  <strong className="text-[#171412]">Escáner de Lotes y Archivos:</strong> Podés usar la cámara de tu celular para escanear etiquetas o importar listas completas en PDF / foto con extracción automática de productos.
                </span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* SECTION 1B: BASE GLOBAL */}
      <section
        id="guia-base-global"
        className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 sm:p-6 flex flex-col gap-4 shadow-2xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2EEE8] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-editorial text-2xl font-bold text-[#171412]">
                Base Global de Productos (Sub-anexo de Artículos)
              </h2>
              <p className="text-xs text-[#6E655F]">
                Catálogo compartido a pantalla completa para buscar por artículo o bodega e importar directo a tu inventario.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("articles", { articlesSubTab: "global_catalog" })}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5"
          >
            <span>Abrir Base Global</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-[#6E655F] leading-relaxed">
          <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-2">
            <h3 className="font-bold text-[#171412] text-sm">Cómo buscar e importar sin salir de la pestaña</h3>
            <ul className="flex flex-col gap-1.5">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#7A1C2E] shrink-0 mt-0.5" />
                <span>
                  Ingresá desde la barra lateral izquierda en <strong className="text-[#171412]">Artículos → Base Global</strong> para abrir el catálogo a pantalla completa.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#7A1C2E] shrink-0 mt-0.5" />
                <span>
                  Usá el buscador por nombre, varietal o código de barras, o elegí una <strong className="text-[#171412]">Bodega</strong> en el filtro desplegable.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#7A1C2E] shrink-0 mt-0.5" />
                <span>
                  Marcá artículos uno por uno o tocá <strong className="text-[#171412]">Seleccionar bodega completa</strong>. Elegí si importar solo datos o incluir precio de referencia y stock inicial, y presioná <strong className="text-[#171412]">Importar seleccionados</strong>.
                </span>
              </li>
            </ul>
          </div>

          <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-2">
            <h3 className="font-bold text-[#171412] text-sm">Edición posterior y control de activación</h3>
            <ul className="flex flex-col gap-1.5">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#1E6B43] shrink-0 mt-0.5" />
                <span>
                  Al importar no salís de la pantalla: podés seguir buscando otras bodegas y luego ir a <strong className="text-[#171412]">Artículos → Inventario</strong> para completar costos, márgenes y precios uno por uno.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#1E6B43] shrink-0 mt-0.5" />
                <span>
                  Los productos nuevos o actualizados por la administración principal se mantienen sincronizados en la Base Global con sus fotos y fichas.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#1E6B43] shrink-0 mt-0.5" />
                <span>
                  El dueño puede habilitar o deshabilitar este sub-anexo desde <strong className="text-[#171412]">Configuración del Comercio (Admin)</strong>, y el Super Administrador puede hacerlo de forma global o por empresa desde la <strong className="text-[#171412]">Consola SaaS</strong>.
                </span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* SECTION 2: PROVEEDORES Y CHEQUES */}
      <section
        id="guia-proveedores"
        className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 sm:p-6 flex flex-col gap-4 shadow-2xs"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[#F2EEE8] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-editorial text-2xl font-bold text-[#171412]">
                2. Proveedores y Cheques
              </h2>
              <p className="text-xs text-[#6E655F]">
                Gestión de cuentas corrientes de proveedores y control automático de cheques emitidos/recibidos.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("suppliers", { suppliersSubTab: "list" })}
            className="min-h-[38px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8]"
          >
            Abrir Proveedores →
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-[#6E655F] leading-relaxed">
          <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-2">
            <h3 className="font-bold text-[#171412] text-sm">Directorio y Cuentas de Proveedores</h3>
            <p>
              Registrá a cada distribuidor o bodega con sus datos de contacto. Cuando cargues facturas o realices pagos, el sistema mantendrá al día la cuenta corriente y saldo pendiente con cada proveedor.
            </p>
          </div>
          <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-2">
            <h3 className="font-bold text-[#171412] text-sm">Gestión de Cheques (Automática y Manual)</h3>
            <p>
              Cuando recibís o entregas cheques con fecha de cobro diferida, el sistema acredita el pago automáticamente en la deuda al llegar la fecha correspondiente, incluyendo la opción de registrar un rechazo manual de forma sencilla.
            </p>
          </div>
        </div>
      </section>

      {/* SECTION 3: COMPRAS */}
      <section
        id="guia-compras"
        className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 sm:p-6 flex flex-col gap-4 shadow-2xs"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[#F2EEE8] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-editorial text-2xl font-bold text-[#171412]">
                3. Compras e Ingreso de Stock
              </h2>
              <p className="text-xs text-[#6E655F]">
                Registro de facturas, desglose de impuestos y actualización automática de inventario.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("purchases", { purchasesSubTab: "register" })}
            className="min-h-[38px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8]"
          >
            Registrar Compra →
          </button>
        </div>

        <p className="text-xs text-[#6E655F] leading-relaxed">
          Cada vez que reabasteces tu negocio, vas al módulo de <strong className="text-[#171412]">Compras</strong>, seleccionas el proveedor, cargas los ítems de la factura y el sistema sumará de forma automática las unidades a tu stock disponible y registrará el movimiento financiero en tus costos.
        </p>
      </section>

      {/* SECTION 4: CAJA POS */}
      <section
        id="guia-pos"
        className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 sm:p-6 flex flex-col gap-5 shadow-2xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2EEE8] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-editorial text-2xl font-bold text-[#171412]">
                4. Caja / POS: Cobros, Bonificación y Último Pedido
              </h2>
              <p className="text-xs text-[#6E655F]">
                Escaneo rápido, listas minorista/mayorista, bonos sin cargo, repetición de ventas e impresión térmica.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("pos")}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5"
          >
            <span>Ir a Caja POS</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 flex flex-col gap-3 text-xs text-[#6E655F] leading-relaxed">
            <p>
              La <strong className="text-[#171412]">Caja POS</strong> es donde atendés a tus clientes en el mostrador de forma veloz:
            </p>
            <ul className="flex flex-col gap-2.5">
              <li className="flex items-start gap-2">
                <ScanBarcode className="w-4 h-4 text-[#7A1C2E] shrink-0 mt-0.5" />
                <span>
                  <strong className="text-[#171412]">Búsqueda y Escaneo:</strong> Podés usar un lector de código de barras USB / Bluetooth, buscar por nombre o tipear para agregar productos al carrito.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#1E6B43] shrink-0 mt-0.5" />
                <span>
                  <strong className="text-[#171412]">Botón Bonificación (Sin Cargo):</strong> Al activar el botón <strong className="text-[#171412]">Bonificar</strong> en la barra superior de la caja, cualquier producto que escanees o elijas se agrega en un campo separado etiquetado como <strong className="text-[#171412]">Bonificado</strong> con valor $0 (sin mezclarse con las unidades cobradas).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Repeat className="w-4 h-4 text-[#1E6B43] shrink-0 mt-0.5" />
                <span>
                  <strong className="text-[#171412]">Botón Último Pedido:</strong> Si querés repetir la última venta realizada, hacé clic en <strong className="text-[#171412]">Último pedido</strong> y todos los artículos se cargarán de inmediato al carrito para facturarlos o modificarlos en un segundo.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Banknote className="w-4 h-4 text-[#7A1C2E] shrink-0 mt-0.5" />
                <span>
                  <strong className="text-[#171412]">Medios de Pago:</strong> Acepta Efectivo (con cálculo automático de vuelto), Transferencia, QR Interoperable, Tarjetas (Débito/Crédito), Cuenta Corriente o pagos Mixtos divididos.
                </span>
              </li>
            </ul>
          </div>

          <div className="lg:col-span-5 rounded-xl overflow-hidden border border-[#E6DFD5] bg-[#FAF8F5]">
            <img
              src={posCheckoutImg}
              alt="Caja POS y impresora térmica"
              referrerPolicy="no-referrer"
              className="w-full aspect-[4/3] object-cover"
            />
            <div className="p-3 bg-[#FAF8F5] border-t border-[#E6DFD5] text-[11px] text-[#6E655F]">
              Atajos de teclado en PC: <kbd className="px-1 bg-white border border-[#E6DFD5] rounded font-mono">F2</kbd> Buscar · <kbd className="px-1 bg-white border border-[#E6DFD5] rounded font-mono">F4</kbd> Cliente · <kbd className="px-1 bg-white border border-[#E6DFD5] rounded font-mono">F12</kbd> Cobrar / Confirmar.
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 5 & 6: CLIENTES Y VENTAS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section
          id="guia-clientes"
          className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5 shadow-2xs"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#F2EEE8] pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-editorial text-xl font-bold text-[#171412]">
                  5. Clientes y Cuenta Corriente
                </h2>
                <p className="text-xs text-[#6E655F]">
                  Saldos deudores, pagos parciales y notas de crédito.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("customers", { customersSubTab: "debts" })}
              className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#7A1C2E] hover:border-[#7A1C2E]"
            >
              Abrir →
            </button>
          </div>
          <p className="text-xs text-[#6E655F] leading-relaxed">
            Lleva el registro de clientes que compran fiado o en cuenta corriente. Cada vez que vendes a cuenta, la deuda se acumula en su perfil y podrás registrar cobros totales o parciales en cualquier momento con total transparencia.
          </p>
        </section>

        <section
          id="guia-ventas-catalogo"
          className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5 shadow-2xs"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#F2EEE8] pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                <BookOpen className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-editorial text-xl font-bold text-[#171412]">
                  6. Ventas y Pedidos Web Online
                </h2>
                <p className="text-xs text-[#6E655F]">
                  Historial de ventas y tienda online con alertas WhatsApp.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onNavigate("catalog")}
                className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#7A1C2E]"
              >
                Catálogo
              </button>
              <button
                type="button"
                onClick={() => onNavigate("sales")}
                className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#171412]"
              >
                Ventas
              </button>
            </div>
          </div>
          <p className="text-xs text-[#6E655F] leading-relaxed">
            Consulta el reporte de ventas por día, semana o mes, filtrado por medio de pago. Publica tu <strong className="text-[#171412]">Catálogo Público</strong> para que tus clientes te pidan por la web: los pedidos entran con alerta sonora al instante y se cargan a la caja con un clic.
          </p>
        </section>
      </div>

      {/* SECTION 7 & 8: PROMOS Y RESPALDO */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section
          id="guia-promos"
          className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5 shadow-2xs"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#F2EEE8] pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-editorial text-xl font-bold text-[#171412]">
                  7. Promociones y Combos
                </h2>
                <p className="text-xs text-[#6E655F]">
                  Descuentos por cantidad y combos armados.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("promotions")}
              className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#7A1C2E]"
            >
              Promos →
            </button>
          </div>
          <p className="text-xs text-[#6E655F] leading-relaxed">
            Crea ofertas especiales como 2x1, 3 por 2 o combos de vino + picada. El sistema los detecta y aplica automáticamente cuando vendes en la Caja POS o en el Catálogo Web.
          </p>
        </section>

        <section
          id="guia-respaldo"
          className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5 shadow-2xs"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#F2EEE8] pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                <Download className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-editorial text-xl font-bold text-[#171412]">
                  8. Respaldo, Exportación y Ajustes
                </h2>
                <p className="text-xs text-[#6E655F]">
                  Sincronización en la nube y reportes en Excel/PDF.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("export")}
              className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#171412]"
            >
              Exportar →
            </button>
          </div>
          <p className="text-xs text-[#6E655F] leading-relaxed">
            Tus datos están seguros con guardado automático en la nube. Puedes exportar inventarios y reportes completos en formato Excel (CSV) o PDF para imprimir o compartir en segundos.
          </p>
        </section>
      </div>
    </div>
  );
}
