import {
  ArrowRight,
  BookMarked,
  BookOpen,
  Building2,
  Calculator,
  Camera,
  CheckCircle2,
  Download,
  FileText,
  History,
  Keyboard,
  Package,
  Printer,
  Receipt,
  ScanBarcode,
  ShoppingBag,
  Sparkles,
  TrendingUp,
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
import purchasesSuppliersImg from "../assets/images/guide_purchases_suppliers_1795468987456.jpg";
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
  { id: "guia-articulos", label: "1. Artículos, Costos y Precios" },
  { id: "guia-proveedores", label: "2. Proveedores y Pagos" },
  { id: "guia-compras", label: "3. Compras e Impuestos" },
  { id: "guia-pos", label: "4. Caja / POS e Impresora" },
  { id: "guia-clientes", label: "5. Clientes y Cta. Cte." },
  { id: "guia-ventas-catalogo", label: "6. Ventas, Catálogo y Exportar" },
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
              <span>Manual didáctico paso a paso</span>
            </div>
            <h1 className="font-editorial text-3xl sm:text-4xl font-bold text-[#171412] leading-tight tracking-tight">
              ¿Cómo se usa el sistema?
            </h1>
            <p className="text-sm text-[#6E655F] leading-relaxed max-w-2xl">
              Guía práctica para operar todo tu negocio desde el celular o la PC: cargá vinos, cervezas, snacks, fiambres o tabacos con su costo y márgenes Minorista / Mayorista, registrá facturas de proveedores, cobrá rápido en Caja POS e imprimí tickets de 80mm o compartilos por WhatsApp.
            </p>
          </div>

          {/* Quick Jump Index */}
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6E655F]">
              Ir directo a una sección
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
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
            alt="Mostrador de vinoteca y almacén con lector de códigos e impresora térmica"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-4 text-white">
            <p className="text-xs font-semibold">
              Todo sincronizado en tiempo real
            </p>
            <p className="text-[11px] text-white/85">
              Cada venta, compra o cambio de precio actualiza automáticamente tu stock, cuentas y respaldo en la nube.
            </p>
          </div>
        </div>
      </section>

      {/* Big-Picture Flow Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            step: "Paso 1",
            title: "Cargá tus Artículos",
            desc: "Manual, por foto o importando PDF/imagen. Definí costo, % o $ de ganancia Minorista y Mayorista.",
            actionLabel: "Ir a Artículos",
            onClick: () => onNavigate("articles", { articlesSubTab: "manual" }),
          },
          {
            step: "Paso 2",
            title: "Proveedores y Compras",
            desc: "Cargá tus boletas con impuestos, plazos de pago y sumá stock de forma automática.",
            actionLabel: "Ir a Compras",
            onClick: () =>
              onNavigate("purchases", { purchasesSubTab: "register" }),
          },
          {
            step: "Paso 3",
            title: "Cobrá en Caja POS",
            desc: "Escaneá con lector USB o cámara, elegí Minorista o Mayorista, aplicá descuentos e imprimí.",
            actionLabel: "Abrir Caja POS",
            onClick: () => onNavigate("pos"),
          },
          {
            step: "Paso 4",
            title: "Controlá Ventas y Deudas",
            desc: "Revisá caja por medio de pago, cuenta corriente de clientes y publicá tu catálogo online.",
            actionLabel: "Ver Ventas",
            onClick: () => onNavigate("sales"),
          },
        ].map((item) => (
          <div
            key={item.step}
            className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col justify-between gap-3"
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
        className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 sm:p-6 flex flex-col gap-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2EEE8] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <Package className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-editorial text-2xl font-bold text-[#171412]">
                1. Artículos: Categorías Adaptativas, Costos, Márgenes e Historial
              </h2>
              <p className="text-xs text-[#6E655F]">
                Submódulos: Agregar manual · Escáner / Lotes · Cargar archivo PDF o Imagen · Inventario
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate("articles", { articlesSubTab: "manual" })}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5"
            >
              <span>Agregar artículo manual</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                onNavigate("articles", { articlesSubTab: "inventory" })
              }
              className="min-h-[38px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8]"
            >
              Ir a Inventario
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 rounded-xl overflow-hidden border border-[#E6DFD5] bg-[#FAF8F5]">
            <img
              src={articlesPricingImg}
              alt="Productos variados de almacén y vinoteca con etiquetas de precios y planilla de costos"
              referrerPolicy="no-referrer"
              className="w-full aspect-[4/3] object-cover"
            />
            <div className="p-3 bg-[#FAF8F5] border-t border-[#E6DFD5] text-[11px] text-[#6E655F]">
              Podés cargar vinos, cervezas, gaseosas, snacks, quesos, salames, alfajores, tabacos o crear tus propias categorías personalizadas.
            </div>
          </div>

          <div className="lg:col-span-7 flex flex-col gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-[#171412]">
                  <Sparkles className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Categorías y formularios inteligentes</span>
                </div>
                <p className="text-xs text-[#6E655F] leading-relaxed">
                  Al elegir categorías como <strong className="text-[#171412]">Salames, Quesos, Snacks, Gaseosas, Aguas, Tabacos, Hielo</strong> o una <strong className="text-[#171412]">categoría nueva que vos crees</strong> (botón «+ Nueva categoría»), el sistema oculta Varietal, Cosecha y Región y adapta los campos a «Marca» y «Peso / Contenido».
                </p>
              </div>

              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-[#171412]">
                  <Calculator className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Costo + % o $ fijo (Minorista y Mayorista)</span>
                </div>
                <p className="text-xs text-[#6E655F] leading-relaxed">
                  Cargá el <strong className="text-[#171412]">Costo</strong> y elegí sumar un porcentaje (ej. <strong className="text-[#171412]">+30%, +40%, +50%, +80%</strong>) o un monto fijo (ej. <strong className="text-[#171412]">+$1.000</strong> o más) tanto para <strong className="text-[#171412]">Precio Minorista</strong> como para <strong className="text-[#171412]">Precio Mayorista</strong>. También podés escribir el precio final a mano en cualquier momento.
                </p>
              </div>

              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-[#171412]">
                  <History className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Registro de creación y cambios de precios</span>
                </div>
                <p className="text-xs text-[#6E655F] leading-relaxed">
                  Dentro de cada artículo (haciendo clic en el producto) ves la <strong className="text-[#171412]">fecha de creación</strong>, la <strong className="text-[#171412]">última modificación</strong> y la línea de tiempo con cada cambio de <strong className="text-[#171412]">Costo, Minorista y Mayorista</strong> (incluyendo cambios desde ficha, edición rápida en tabla o compras).
                </p>
              </div>

              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-[#171412]">
                  <Camera className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Escáner, PDF / Imagen y Edición rápida</span>
                </div>
                <p className="text-xs text-[#6E655F] leading-relaxed">
                  Usá <strong className="text-[#171412]">Escáner / Lotes</strong> para sacar fotos en serie, <strong className="text-[#171412]">Cargar PDF o Imagen</strong> para importar listas completas de proveedores, y <strong className="text-[#171412]">Edición rápida</strong> en Inventario para actualizar precios en lote con Enter.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#E6DFD5] bg-[#F2EEE8]/60 p-3.5 flex flex-wrap items-center gap-3 text-xs text-[#171412]">
              <CheckCircle2 className="w-4 h-4 text-[#1E6B43] shrink-0" />
              <span>
                <strong>Tip:</strong> Cada producto puede quedar sin proveedor o asociado a uno o varios proveedores desde su ficha o al crearlo manualmente.
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 2 & 3: PROVEEDORES & COMPRAS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section
          id="guia-proveedores"
          className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#F2EEE8] pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-editorial text-xl font-bold text-[#171412]">
                  2. Proveedores, Plazos y Pagos
                </h2>
                <p className="text-xs text-[#6E655F]">
                  Agregar · Listado · Deudas · Registro de pagos
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onNavigate("suppliers", { suppliersSubTab: "debts" })
              }
              className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#7A1C2E] hover:border-[#7A1C2E]"
            >
              Abrir →
            </button>
          </div>

          <ol className="flex flex-col gap-2.5 text-xs text-[#171412] leading-relaxed">
            <li className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3">
              <strong>1. Ficha del proveedor:</strong> Cargá razón social, teléfono, CUIT/alias, plazo habitual (Contado, 7, 15, 30, 60, 90 días u otro personalizado) y opcionalmente qué bodegas, marcas o artículos vende.
            </li>
            <li className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3">
              <strong>2. Deudas a proveedores:</strong> Muestra automáticamente cada boleta pendiente, días para el vencimiento, estado (al día o vencida) y el saldo pendiente real.
            </li>
            <li className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3">
              <strong>3. Pagos parciales o totales:</strong> Desde <em>Registro de pagos</em> podés abonar un monto parcial (ej. seña o entrega a cuenta) o cancelar el total de una factura, eligiendo medio de pago y comprobante.
            </li>
          </ol>
        </section>

        <section
          id="guia-compras"
          className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#F2EEE8] pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                <ShoppingBag className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-editorial text-xl font-bold text-[#171412]">
                  3. Compras e Impuestos
                </h2>
                <p className="text-xs text-[#6E655F]">
                  Registro de compras · Control de compras
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onNavigate("purchases", { purchasesSubTab: "register" })
              }
              className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#7A1C2E] hover:border-[#7A1C2E]"
            >
              Abrir →
            </button>
          </div>

          <div className="rounded-xl overflow-hidden border border-[#E6DFD5] bg-[#FAF8F5] grid grid-cols-1 sm:grid-cols-12">
            <img
              src={purchasesSuppliersImg}
              alt="Control de mercadería y boletas de proveedor en depósito"
              referrerPolicy="no-referrer"
              className="sm:col-span-5 w-full h-36 sm:h-full object-cover"
            />
            <div className="sm:col-span-7 p-3 flex flex-col justify-center gap-2 text-xs text-[#6E655F]">
              <p>
                <strong className="text-[#171412]">Por unidad o por caja:</strong> Elegí si ingresás precios unitarios o por caja/bulto (indicando unidades por caja); el sistema calcula el costo unitario y suma automáticamente el stock al inventario.
              </p>
              <p>
                <strong className="text-[#171412]">Impuestos automáticos:</strong> Cargá precios <em>Sin impuestos</em> o <em>Con impuestos</em> y marcá IVA (21% / 10.5%), Ingresos Brutos, Impuestos Internos o percepciones para calcular el total exacto de la boleta.
              </p>
            </div>
          </div>

          <p className="text-xs text-[#6E655F] leading-relaxed">
            Si la compra se carga <strong className="text-[#171412]">a plazo</strong>, genera automáticamente la deuda y cuotas en el módulo de Proveedores según la fecha de vencimiento elegida.
          </p>
        </section>
      </div>

      {/* SECTION 4: CAJA POS */}
      <section
        id="guia-pos"
        className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 sm:p-6 flex flex-col gap-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2EEE8] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-editorial text-2xl font-bold text-[#171412]">
                4. Caja / POS: Venta Rápida, Minorista / Mayorista e Impresión 80mm
              </h2>
              <p className="text-xs text-[#6E655F]">
                Pensada para cobrar en segundos con lector de código de barras, teclado o celular
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate("pos")}
            className="min-h-[38px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5"
          >
            <span>Abrir Caja / POS</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 flex flex-col gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-1">
                <span className="font-bold text-[#171412] inline-flex items-center gap-1.5">
                  <ScanBarcode className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Buscador y 6 más consumidos</span>
                </span>
                <p className="text-[#6E655F] leading-relaxed">
                  Al entrar a Caja POS el cursor se posiciona directo en el buscador y ves los 6 productos más vendidos. Dispará con tu lector USB/Bluetooth o tocá <strong className="text-[#171412]">Lector Cámara</strong>.
                </p>
              </div>

              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-1">
                <span className="font-bold text-[#171412] inline-flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4 text-[#1E6B43]" />
                  <span>Cambio fácil Minorista / Mayorista</span>
                </span>
                <p className="text-[#6E655F] leading-relaxed">
                  Con el selector superior <strong className="text-[#171412]">Minorista | Mayorista</strong> cambiás al instante los precios de todo el catálogo y de los productos ya cargados en el ticket.
                </p>
              </div>

              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-1">
                <span className="font-bold text-[#171412] inline-flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Descuento individual o global</span>
                </span>
                <p className="text-[#6E655F] leading-relaxed">
                  Cada ítem del ticket tiene su botón <strong className="text-[#171412]">+ Desc.</strong> para aplicar % o $ fijo por producto. Además abajo podés sumar descuento o recargo global y cobrar en Efectivo, Transferencia, QR, Débito, Crédito, Cta. Cte. o Pago Mixto.
                </p>
              </div>

              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-1">
                <span className="font-bold text-[#171412] inline-flex items-center gap-1.5">
                  <Printer className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Impresión automática y WhatsApp</span>
                </span>
                <p className="text-[#6E655F] leading-relaxed">
                  Activá <em>Imprimir ESC/POS</em> para enviar directo a tu impresora 80mm/58mm USB o del sistema al confirmar (<kbd className="px-1 bg-white border border-[#E6DFD5] rounded font-mono">F12</kbd>). Luego podés enviar el comprobante por WhatsApp como <strong className="text-[#171412]">imagen PNG o PDF</strong>.
                </p>
              </div>
            </div>

            {/* Keyboard shortcuts strip */}
            <div className="rounded-xl border border-[#E6DFD5] bg-[#F2EEE8]/70 p-3.5 flex flex-wrap items-center gap-3 text-xs">
              <span className="font-semibold text-[#171412] inline-flex items-center gap-1.5">
                <Keyboard className="w-4 h-4 text-[#7A1C2E]" />
                <span>Atajos en PC:</span>
              </span>
              <span className="text-[#6E655F]">
                <kbd className="px-1.5 py-0.5 rounded bg-white border border-[#E6DFD5] font-mono text-[#171412] font-semibold">F2</kbd> Buscar producto
              </span>
              <span className="text-[#6E655F]">
                <kbd className="px-1.5 py-0.5 rounded bg-white border border-[#E6DFD5] font-mono text-[#171412] font-semibold">F4</kbd> Cliente
              </span>
              <span className="text-[#6E655F]">
                <kbd className="px-1.5 py-0.5 rounded bg-white border border-[#E6DFD5] font-mono text-[#171412] font-semibold">F8</kbd> Venta en espera
              </span>
              <span className="text-[#6E655F]">
                <kbd className="px-1.5 py-0.5 rounded bg-white border border-[#E6DFD5] font-mono text-[#171412] font-semibold">F12</kbd> Confirmar cobro
              </span>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl overflow-hidden border border-[#E6DFD5] bg-[#FAF8F5]">
            <img
              src={posCheckoutImg}
              alt="Caja POS con ticket térmico de 80mm, lector de códigos y terminal de pago"
              referrerPolicy="no-referrer"
              className="w-full aspect-[4/3] object-cover"
            />
            <div className="p-3 bg-[#FAF8F5] border-t border-[#E6DFD5] text-[11px] text-[#6E655F]">
              En pantallas de escritorio podés ocultar el panel lateral izquierdo con el botón de la esquina superior para trabajar con toda la Caja POS expandida.
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 5 & 6: CLIENTES, VENTAS, CATALOGO Y EXPORTAR */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section
          id="guia-clientes"
          className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5"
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
                  Agregar clientes · Listado · Deuda de clientes
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onNavigate("customers", { customersSubTab: "debts" })
              }
              className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#7A1C2E] hover:border-[#7A1C2E]"
            >
              Abrir →
            </button>
          </div>

          <p className="text-xs text-[#6E655F] leading-relaxed">
            Cuando cobrás una venta en Caja POS seleccionando el medio <strong className="text-[#171412]">Cuenta Corriente</strong> y un cliente, el saldo deudor se suma automáticamente en <strong className="text-[#171412]">Deuda de clientes</strong>. Desde ahí podés registrar entregas o pagos totales y consultar el historial completo de cada cliente.
          </p>
        </section>

        <section
          id="guia-ventas-catalogo"
          className="scroll-mt-20 bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#F2EEE8] pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                <BookOpen className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-editorial text-xl font-bold text-[#171412]">
                  6. Ventas, Catálogo Público y Exportar
                </h2>
                <p className="text-xs text-[#6E655F]">
                  Reportes · Tienda online WhatsApp · Excel / PDF
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onNavigate("catalog")}
                className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#7A1C2E] hover:border-[#7A1C2E]"
              >
                Catálogo
              </button>
              <button
                type="button"
                onClick={() => onNavigate("export")}
                className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#171412] hover:border-[#7A1C2E] inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Exportar</span>
              </button>
            </div>
          </div>

          <ul className="flex flex-col gap-2 text-xs text-[#6E655F] leading-relaxed">
            <li className="flex items-start gap-2">
              <TrendingUp className="w-4 h-4 text-[#7A1C2E] shrink-0 mt-0.5" />
              <span>
                <strong className="text-[#171412]">Ventas:</strong> Totales filtrados por Hoy, 7 días, Mes y por medio de pago (Efectivo, Transferencia, QR, Posnet, Cta. Cte.). Podés reimprimir, enviar por WhatsApp, editar o anular tickets restaurando stock.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <BookOpen className="w-4 h-4 text-[#7A1C2E] shrink-0 mt-0.5" />
              <span>
                <strong className="text-[#171412]">Catálogo Público:</strong> Publicá tus artículos en un enlace corto para que tus clientes armen su pedido desde el celular y te llegue directo a WhatsApp y notificaciones.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <FileText className="w-4 h-4 text-[#7A1C2E] shrink-0 mt-0.5" />
              <span>
                <strong className="text-[#171412]">Exportar:</strong> Descargá el inventario completo o un listado específico en Excel/CSV o PDF profesional listo para imprimir o compartir.
              </span>
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
}
