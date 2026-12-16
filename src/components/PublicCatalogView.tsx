import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUp,
  Banknote,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  ExternalLink,
  Instagram,
  MapPin,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Tag,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import {
  getAvailableArticleCategories,
  getWineVariantImage,
  type PublicCatalogAccentTheme,
  type PublicCatalogCardLayout,
  type PublicCatalogItem,
  type PublicCatalogSummary,
  type WebOrderDeliveryMode,
  type WebOrderItem,
  type WineCategory,
  type WineVariant,
} from "../types/wine";
import type { PublicCatalogPromotion } from "../types/promotions";
import {
  CatalogStockConflictError,
  createPublicWebOrderInFirestore,
  DEFAULT_PUBLIC_CATALOG_ID,
  fetchPublicCatalog,
  subscribePublicCatalogHeader,
  subscribePublicCatalogItems,
  subscribePublicCatalogPromotions,
} from "../lib/firestoreStore";
import {
  computeCartComponentConsumption,
  evaluateCartPromotions,
  formatPromoRuleShortLabel,
  formatPromoTierSummary,
  getComboStockAvailability,
  getPromotionsAffectingWine,
  getRemainingMaxCombosForCart,
  isPromotionActiveNow,
  type EvaluatedPromoCartLine,
  type PromoInputCartLine,
  type PromoStockEntry,
} from "../lib/promotionsEngine";
import { formatARS, normalizeSearchText } from "../lib/storage";
import {
  buildRegionFilterOptions,
  makeZoneFilterValue,
  matchesRegionAndZoneFilter,
} from "../lib/regionFilter";
import { usePWAInstall } from "../hooks/usePWAInstall";

const NTFY_TOPIC = "hermelinda-pedidos";
const OWNER_WHATSAPP_NUMBER = "+5492235246855";
const DEFAULT_STORE_NAME = "Hermelinda – Almacén de vinos";

type CatalogThemeTokens = {
  text: string;
  btn: string;
  btnSoft: string;
  badgeSoft: string;
  borderActive: string;
  ringActive: string;
  tabActive: string;
  focusBorder: string;
  iconTintBg: string;
  hoverSoft: string;
  pillSolid: string;
  cardHighlightBorder: string;
};

const CATALOG_THEME_STYLES: Record<PublicCatalogAccentTheme, CatalogThemeTokens> = {
  burgundy: {
    text: "text-[#7A1C2E]",
    btn: "bg-[#7A1C2E] hover:bg-[#9E2A3F]",
    btnSoft: "bg-[#7A1C2E]/[0.06] border-[#7A1C2E] text-[#7A1C2E]",
    badgeSoft: "bg-[#7A1C2E]/10 text-[#7A1C2E] border-[#7A1C2E]/25",
    borderActive: "border-[#7A1C2E]",
    ringActive: "border-[#7A1C2E] bg-[#7A1C2E]/[0.06] ring-1 ring-[#7A1C2E]/30",
    tabActive: "bg-[#7A1C2E] text-white",
    focusBorder: "focus:border-[#7A1C2E]",
    iconTintBg: "bg-[#7A1C2E]/10 text-[#7A1C2E]",
    hoverSoft: "hover:bg-[#7A1C2E]/10",
    pillSolid: "bg-[#7A1C2E] text-white",
    cardHighlightBorder: "border-[#7A1C2E]/25",
  },
  emerald: {
    text: "text-[#1E6B43]",
    btn: "bg-[#1E6B43] hover:bg-[#165434]",
    btnSoft: "bg-[#1E6B43]/[0.06] border-[#1E6B43] text-[#1E6B43]",
    badgeSoft: "bg-[#1E6B43]/10 text-[#1E6B43] border-[#1E6B43]/25",
    borderActive: "border-[#1E6B43]",
    ringActive: "border-[#1E6B43] bg-[#1E6B43]/[0.06] ring-1 ring-[#1E6B43]/30",
    tabActive: "bg-[#1E6B43] text-white",
    focusBorder: "focus:border-[#1E6B43]",
    iconTintBg: "bg-[#1E6B43]/10 text-[#1E6B43]",
    hoverSoft: "hover:bg-[#1E6B43]/10",
    pillSolid: "bg-[#1E6B43] text-white",
    cardHighlightBorder: "border-[#1E6B43]/25",
  },
  navy: {
    text: "text-[#1E3A5F]",
    btn: "bg-[#1E3A5F] hover:bg-[#152B47]",
    btnSoft: "bg-[#1E3A5F]/[0.06] border-[#1E3A5F] text-[#1E3A5F]",
    badgeSoft: "bg-[#1E3A5F]/10 text-[#1E3A5F] border-[#1E3A5F]/25",
    borderActive: "border-[#1E3A5F]",
    ringActive: "border-[#1E3A5F] bg-[#1E3A5F]/[0.06] ring-1 ring-[#1E3A5F]/30",
    tabActive: "bg-[#1E3A5F] text-white",
    focusBorder: "focus:border-[#1E3A5F]",
    iconTintBg: "bg-[#1E3A5F]/10 text-[#1E3A5F]",
    hoverSoft: "hover:bg-[#1E3A5F]/10",
    pillSolid: "bg-[#1E3A5F] text-white",
    cardHighlightBorder: "border-[#1E3A5F]/25",
  },
  charcoal: {
    text: "text-[#1F2937]",
    btn: "bg-[#1F2937] hover:bg-[#111827]",
    btnSoft: "bg-[#1F2937]/[0.06] border-[#1F2937] text-[#1F2937]",
    badgeSoft: "bg-[#1F2937]/10 text-[#1F2937] border-[#1F2937]/25",
    borderActive: "border-[#1F2937]",
    ringActive: "border-[#1F2937] bg-[#1F2937]/[0.06] ring-1 ring-[#1F2937]/30",
    tabActive: "bg-[#1F2937] text-white",
    focusBorder: "focus:border-[#1F2937]",
    iconTintBg: "bg-[#1F2937]/10 text-[#1F2937]",
    hoverSoft: "hover:bg-[#1F2937]/10",
    pillSolid: "bg-[#1F2937] text-white",
    cardHighlightBorder: "border-[#1F2937]/25",
  },
  gold: {
    text: "text-[#9A6700]",
    btn: "bg-[#9A6700] hover:bg-[#7D5300]",
    btnSoft: "bg-[#9A6700]/[0.08] border-[#9A6700] text-[#9A6700]",
    badgeSoft: "bg-[#9A6700]/10 text-[#9A6700] border-[#9A6700]/25",
    borderActive: "border-[#9A6700]",
    ringActive: "border-[#9A6700] bg-[#9A6700]/[0.08] ring-1 ring-[#9A6700]/30",
    tabActive: "bg-[#9A6700] text-white",
    focusBorder: "focus:border-[#9A6700]",
    iconTintBg: "bg-[#9A6700]/10 text-[#9A6700]",
    hoverSoft: "hover:bg-[#9A6700]/10",
    pillSolid: "bg-[#9A6700] text-white",
    cardHighlightBorder: "border-[#9A6700]/25",
  },
};

export interface CartLineItem {
  key: string;
  item: PublicCatalogItem;
  variant?: WineVariant | null;
  unitPrice: number;
  quantity: number;
}

export function makeComboCartKey(promoId: string): string {
  return `combo::${promoId}`;
}

export function isComboCartKey(key: string): boolean {
  return key.startsWith("combo::");
}

export function parseComboCartKey(key: string): string | null {
  if (!key.startsWith("combo::")) return null;
  return key.slice(7) || null;
}

export function makeCartKey(itemId: string, variantId?: string): string {
  return variantId ? `${itemId}::${variantId}` : itemId;
}

export function parseCartKey(key: string): { itemId: string; variantId?: string } {
  if (isComboCartKey(key)) return { itemId: "" };
  const sepIdx = key.indexOf("::");
  if (sepIdx === -1) return { itemId: key };
  return {
    itemId: key.slice(0, sepIdx),
    variantId: key.slice(sepIdx + 2) || undefined,
  };
}

export function getEffectiveCatalogStock(item: PublicCatalogItem): number | null {
  if (item.outOfStock) return 0;
  if (typeof item.stock === "number" && Number.isFinite(item.stock)) {
    return Math.max(0, Math.round(item.stock));
  }
  return null;
}

export function getEffectiveVariantPrice(
  item: PublicCatalogItem,
  variant?: WineVariant | null
): number {
  if (variant && typeof variant.precio === "number" && Number.isFinite(variant.precio) && variant.precio > 0) {
    return variant.precio;
  }
  return item.precio;
}

export function formatPlainARS(amount: number): string {
  return `$${Math.round(amount).toLocaleString("es-AR")}`;
}

export function sanitizeNtfyHeader(value: string): string {
  return Array.from(value)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code <= 255 && code !== 127;
    })
    .join("")
    .trim();
}

export function isValidArgentineWhatsApp(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (!/^[+\d\s().-]+$/.test(trimmed)) return false;

  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return false;

  // Accept local AR (10 digits like 11 2345 6789 / 223 524 6855, or 011..., 11 15..., +54 9...)
  if (digits.startsWith("54")) {
    const rest = digits.slice(2);
    const normalizedRest = rest.startsWith("9") ? rest.slice(1) : rest;
    return normalizedRest.length >= 10 && normalizedRest.length <= 11;
  }
  if (digits.startsWith("0")) {
    const rest = digits.slice(1);
    return rest.length >= 10 && rest.length <= 12;
  }
  return digits.length >= 10 && digits.length <= 12;
}

function formatLineMeta(
  item: PublicCatalogItem,
  variant?: WineVariant | null
): string {
  const varietalLabel = variant ? variant.label.trim() : item.varietal.trim();
  const cosechaLabel = (variant?.cosecha || item.cosecha || "").trim();
  const varietalCosecha = [varietalLabel, cosechaLabel].filter(Boolean).join(" ");
  const parts = [item.bodega.trim(), varietalCosecha].filter(Boolean);
  return parts.length > 0 ? ` (${parts.join(", ")})` : "";
}

export function buildOrderDetailLines(lines: CartLineItem[]): string[] {
  return lines.map(
    ({ item, variant, unitPrice, quantity }) =>
      `- ${quantity} x ${item.nombre}${formatLineMeta(item, variant)} - ${formatPlainARS(
        unitPrice * quantity
      )}`
  );
}

export function buildEvaluatedOrderDetailLines(lines: EvaluatedPromoCartLine[]): string[] {
  const out: string[] = [];
  for (const ev of lines) {
    if (ev.isCombo) {
      out.push(
        `- ${ev.qty} x [COMBO] ${ev.nombre} - ${formatPlainARS(ev.lineTotal)}`
      );
      if (ev.comboComponents && ev.comboComponents.length > 0) {
        const compTxt = ev.comboComponents
          .map(
            (c) =>
              `${c.qty * ev.qty}x ${c.nombre}${c.variantLabel ? ` (${c.variantLabel})` : ""}`
          )
          .join(" + ");
        out.push(`  Incluye: ${compTxt}`);
      }
    } else {
      const meta = [ev.bodega.trim(), ev.variantLabel.trim()].filter(Boolean).join(", ");
      const promoTag =
        ev.discountAmount > 0 && ev.promoName ? ` [Promo: ${ev.promoName}]` : "";
      out.push(
        `- ${ev.qty} x ${ev.nombre}${meta ? ` (${meta})` : ""}${promoTag} - ${formatPlainARS(
          ev.lineTotal
        )}`
      );
    }
  }
  return out;
}

export function buildNtfyOrderBody(input: {
  customerName: string;
  whatsapp: string;
  deliveryMode: WebOrderDeliveryMode;
  shippingZoneName?: string;
  shippingCost: number;
  streetAddress?: string;
  floorApartment?: string;
  references?: string;
  paymentMethod?: string;
  lines: CartLineItem[];
  evaluatedLines?: EvaluatedPromoCartLine[];
  promoSavings?: number;
  totalBottles: number;
  subtotal: number;
  totalAmount: number;
}): string {
  const bottleLabel = input.totalBottles === 1 ? "unidad" : "unidades";
  const modalityLines =
    input.deliveryMode === "delivery"
      ? [
          `Modalidad: ENVÍO A DOMICILIO (${input.shippingZoneName || "Zona"})`,
          `Dirección: ${input.streetAddress?.trim() || "-"}${
            input.floorApartment?.trim() ? ` · Piso/Depto: ${input.floorApartment.trim()}` : ""
          }`,
          `Entre calles / Ref.: ${input.references?.trim() || "-"}`,
        ]
      : ["Modalidad: RETIRO EN LOCAL (Gratis)"];

  const detailLines =
    input.evaluatedLines && input.evaluatedLines.length > 0
      ? buildEvaluatedOrderDetailLines(input.evaluatedLines)
      : buildOrderDetailLines(input.lines);

  const savingsLines =
    input.promoSavings && input.promoSavings > 0
      ? [`Ahorro promociones/combos: -${formatPlainARS(input.promoSavings)}`]
      : [];

  return [
    `Cliente: ${input.customerName.trim()}`,
    `WhatsApp: ${input.whatsapp.trim()}`,
    ...modalityLines,
    `Forma de pago: ${input.paymentMethod || "Efectivo"}`,
    "",
    "Detalle:",
    ...detailLines,
    "",
    ...savingsLines,
    `Subtotal (${input.totalBottles} ${bottleLabel}): ${formatPlainARS(input.subtotal)}`,
    input.deliveryMode === "delivery"
      ? `Envío (${input.shippingZoneName || "Zona"}): ${
          input.shippingCost > 0 ? formatPlainARS(input.shippingCost) : "Gratis"
        }`
      : "Envío: $0 (Retiro en local)",
    `TOTAL: ${formatPlainARS(input.totalAmount)}`,
  ].join("\n");
}

export function buildWhatsAppOrderMessage(input: {
  customerName: string;
  deliveryMode: WebOrderDeliveryMode;
  shippingZoneName?: string;
  shippingCost: number;
  streetAddress?: string;
  floorApartment?: string;
  references?: string;
  paymentMethod?: string;
  lines: CartLineItem[];
  evaluatedLines?: EvaluatedPromoCartLine[];
  promoSavings?: number;
  totalBottles: number;
  subtotal: number;
  totalAmount: number;
  storeName?: string;
}): string {
  const bottleLabel = input.totalBottles === 1 ? "unidad" : "unidades";
  const labelStore = input.storeName?.trim() || "Hermelinda";
  const modalityLines =
    input.deliveryMode === "delivery"
      ? [
          `Modalidad: Envío a domicilio (${input.shippingZoneName || "Zona"})`,
          `Dirección: ${input.streetAddress?.trim() || "-"}${
            input.floorApartment?.trim() ? ` (${input.floorApartment.trim()})` : ""
          }`,
          `Entre calles / Ref.: ${input.references?.trim() || "-"}`,
        ]
      : ["Modalidad: Retiro en local (Gratis)"];

  const detailLines =
    input.evaluatedLines && input.evaluatedLines.length > 0
      ? buildEvaluatedOrderDetailLines(input.evaluatedLines)
      : buildOrderDetailLines(input.lines);

  const savingsLines =
    input.promoSavings && input.promoSavings > 0
      ? [`Ahorro aplicado en promociones: -${formatPlainARS(input.promoSavings)}`]
      : [];

  return [
    `Hola! Acabo de hacer un pedido en ${labelStore}.`,
    `Cliente: ${input.customerName.trim()}`,
    ...modalityLines,
    `Forma de pago: ${input.paymentMethod || "Efectivo"}`,
    "",
    "Detalle:",
    ...detailLines,
    "",
    ...savingsLines,
    `Subtotal (${input.totalBottles} ${bottleLabel}): ${formatPlainARS(input.subtotal)}`,
    input.deliveryMode === "delivery"
      ? `Envío: ${input.shippingCost > 0 ? formatPlainARS(input.shippingCost) : "Gratis"}`
      : "Envío: Gratis (Retiro en local)",
    `Total: ${formatPlainARS(input.totalAmount)}`,
  ].join("\n");
}

function getWhatsAppHref(message: string, whatsappNumber = OWNER_WHATSAPP_NUMBER): string {
  const cleanDigits = whatsappNumber.replace(/\D/g, "");
  return `https://wa.me/${cleanDigits}?text=${encodeURIComponent(message)}`;
}

function getSafeHttpHref(raw?: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    return "";
  }
  return "";
}

function PublicWineCard({
  item,
  cart,
  cartConsumption,
  promoHints,
  onSetQuantity,
  activeTypeFilter,
  activeVarietalFilter,
  searchQuery,
  themeStyles,
  cardLayout,
  showStockQty,
}: {
  item: PublicCatalogItem;
  cart: Record<string, number>;
  cartConsumption: Map<string, number>;
  promoHints: PublicCatalogPromotion[];
  onSetQuantity: (cartKey: string, nextQty: number) => void;
  activeTypeFilter: "Todos" | WineCategory;
  activeVarietalFilter: string;
  searchQuery: string;
  themeStyles: CatalogThemeTokens;
  cardLayout: PublicCatalogCardLayout;
  showStockQty: boolean;
}) {
  const variants = useMemo(() => item.variants ?? [], [item.variants]);
  const hasVariants = variants.length > 0;

  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(() => {
    const firstAvailable = variants.find((v) => !v.outOfStock);
    return firstAvailable?.id ?? variants[0]?.id ?? null;
  });
  const [imgFailed, setImgFailed] = useState(false);

  // Auto-select a matching variant when user filters by varietal, category, or search
  useEffect(() => {
    if (!hasVariants) return;
    if (activeVarietalFilter !== "all") {
      const match = variants.find((v) => v.label.trim() === activeVarietalFilter);
      if (match) {
        setSelectedVariantId(match.id);
        return;
      }
    }
    const normSearch = normalizeSearchText(searchQuery);
    if (normSearch) {
      const match = variants.find((v) =>
        normalizeSearchText(`${v.label} ${v.tipo}`).includes(normSearch)
      );
      if (match) {
        setSelectedVariantId(match.id);
        return;
      }
    }
    if (activeTypeFilter !== "Todos" && item.tipo !== activeTypeFilter) {
      const match =
        variants.find((v) => v.tipo === activeTypeFilter && !v.outOfStock) ??
        variants.find((v) => v.tipo === activeTypeFilter);
      if (match) {
        setSelectedVariantId(match.id);
      }
    }
  }, [activeTypeFilter, activeVarietalFilter, hasVariants, item.tipo, searchQuery, variants]);

  const activeVariant = useMemo(() => {
    if (!hasVariants) return null;
    return variants.find((v) => v.id === selectedVariantId) ?? variants[0] ?? null;
  }, [hasVariants, selectedVariantId, variants]);

  const parentRawSrc = item.imageDataUrl || item.imageUrl || "";
  const rawSrc = activeVariant
    ? getWineVariantImage(activeVariant, parentRawSrc)
    : parentRawSrc;

  useEffect(() => {
    setImgFailed(false);
  }, [rawSrc]);

  const showImage = Boolean(rawSrc) && !imgFailed;
  const effectiveStock = getEffectiveCatalogStock(item);
  const isParentOutOfStock = Boolean(item.outOfStock) || effectiveStock === 0;
  const allVariantsOutOfStock =
    hasVariants && variants.every((v) => Boolean(v.outOfStock));
  const isActiveVariantOutOfStock = Boolean(activeVariant?.outOfStock);
  const isOutOfStock =
    isParentOutOfStock || allVariantsOutOfStock || isActiveVariantOutOfStock;
  const activeCartKey = makeCartKey(item.id, activeVariant?.id);
  const quantity = cart[activeCartKey] ?? 0;
  const totalParentQtyInCart = cartConsumption.get(item.id) ?? 0;
  const remainingParentStock =
    effectiveStock !== null ? Math.max(0, effectiveStock - totalParentQtyInCart) : null;
  const isAtStockLimit =
    !isOutOfStock && remainingParentStock !== null && remainingParentStock <= 0;
  const effectivePrice = getEffectiveVariantPrice(item, activeVariant);

  const hasBodega = Boolean(item.bodega.trim());
  const displayVarietal = (activeVariant ? activeVariant.label : item.varietal).trim();
  const displayCosecha = (activeVariant?.cosecha || item.cosecha || "").trim();

  const variantsInCartSummary = useMemo(() => {
    if (!hasVariants || isParentOutOfStock) return [];
    return variants
      .filter((v) => !v.outOfStock)
      .map((v) => ({
        variant: v,
        qty: cart[makeCartKey(item.id, v.id)] ?? 0,
      }))
      .filter((entry) => entry.qty > 0);
  }, [cart, hasVariants, isParentOutOfStock, item.id, variants]);

  const isCompact = cardLayout === "compact";

  return (
    <article
      className={`rounded-2xl flex items-stretch shadow-[0_1px_2px_rgba(23,20,18,0.03)] border ${
        isCompact ? "p-2.5 sm:p-3 gap-2.5" : "p-3.5 sm:p-4 gap-3.5"
      } ${
        isOutOfStock
          ? "bg-[#FAF8F5]/80 border-[#E6DFD5]"
          : "bg-white border-[#E6DFD5]"
      }`}
    >
      {showImage && (
        <div
          className={`${
            isCompact ? "w-14 sm:w-16" : "w-20 sm:w-24"
          } aspect-[3/4] rounded-xl bg-[#FAF8F5] border border-[#E6DFD5]/80 overflow-hidden shrink-0 flex items-center justify-center self-center ${
            isOutOfStock ? "opacity-55 grayscale-[25%]" : ""
          }`}
        >
          <img
            src={rawSrc}
            alt={activeVariant ? `${item.nombre} ${activeVariant.label}` : item.nombre}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-contain"
          />
        </div>
      )}

      <div className={`flex-1 min-w-0 flex flex-col justify-between ${isCompact ? "gap-1.5" : "gap-2.5"}`}>
        <div className="flex flex-col gap-1">
          <div className="flex items-start justify-between gap-2">
            <h2
              className={`font-editorial font-semibold leading-snug break-words ${
                isCompact ? "text-base sm:text-lg" : "text-lg sm:text-xl"
              } ${isOutOfStock ? "text-[#6E655F]" : "text-[#171412]"}`}
            >
              {item.nombre}
            </h2>
            {isOutOfStock && (
              <span className="shrink-0 mt-0.5 text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#92400E]">
                {isParentOutOfStock || allVariantsOutOfStock
                  ? "Sin stock"
                  : "Opción sin stock"}
              </span>
            )}
          </div>

          {hasBodega && (
            <p className="text-xs font-medium text-[#6E655F] leading-snug">
              {item.bodega}
            </p>
          )}

          {(displayVarietal || displayCosecha || item.region?.trim()) && (
            <p className="text-xs text-[#6E655F] leading-snug">
              {[displayVarietal, displayCosecha, item.region?.trim()]
                .filter(Boolean)
                .join(" · ")}
              {activeVariant && activeVariant.tipo !== item.tipo
                ? ` · ${activeVariant.tipo}`
                : ""}
            </p>
          )}

          {promoHints.length > 0 && !isOutOfStock && (
            <p className="text-[11px] font-semibold text-[#1E6B43] leading-snug truncate">
              Promo: {promoHints.slice(0, 2).map(formatPromoRuleShortLabel).join(" · ")}
            </p>
          )}

          {/* Selectable subproducts / variants */}
          {hasVariants && (
            <div className="pt-1 flex flex-col gap-1">
              <span className="text-[11px] font-medium text-[#6E655F]">
                Elegí variante / opción:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {variants.map((v) => {
                  const isActive = activeVariant?.id === v.id;
                  const vOut = isParentOutOfStock || Boolean(v.outOfStock);
                  const vQty = vOut ? 0 : (cart[makeCartKey(item.id, v.id)] ?? 0);
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setSelectedVariantId(v.id)}
                      aria-pressed={isActive}
                      className={`min-h-[30px] px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors inline-flex items-center gap-1 ${
                        vOut
                          ? isActive
                            ? "border-[#D97706] bg-[#FEF3C7] text-[#92400E]"
                            : "border-[#E6DFD5] bg-[#F2EEE8]/70 text-[#8C827A]"
                          : isActive
                            ? `${themeStyles.borderActive} ${themeStyles.tabActive}`
                            : vQty > 0
                              ? `${themeStyles.btnSoft}`
                              : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] hover:border-[#6E655F]"
                      }`}
                    >
                      <span className={vOut ? "line-through" : ""}>{v.label}</span>
                      {vOut && (
                        <span className="text-[10px] font-semibold">
                          · Sin stock
                        </span>
                      )}
                      {!vOut && vQty > 0 && (
                        <span
                          className={`text-[10px] font-mono font-bold tabular-nums px-1 rounded ${
                            isActive
                              ? "bg-white/20 text-white"
                              : themeStyles.pillSolid
                          }`}
                        >
                          {vQty}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="pt-1 flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span
              className={`font-mono font-bold tabular-nums ${
                isCompact ? "text-sm sm:text-base" : "text-base sm:text-lg"
              } ${isOutOfStock ? "text-[#6E655F] line-through decoration-1" : themeStyles.text}`}
            >
              {formatARS(effectivePrice)}
            </span>

            {isOutOfStock ? (
              <span className="min-h-[34px] px-3 rounded-xl border border-[#E6DFD5] bg-[#F2EEE8] text-xs font-semibold text-[#6E655F] inline-flex items-center">
                Sin stock
              </span>
            ) : (
              <div
                className={`inline-flex items-center rounded-xl border ${
                  quantity > 0
                    ? themeStyles.btnSoft
                    : "border-[#E6DFD5] bg-[#FAF8F5]"
                }`}
              >
                <button
                  type="button"
                  disabled={quantity === 0}
                  onClick={() => onSetQuantity(activeCartKey, quantity - 1)}
                  aria-label={`Quitar una unidad de ${item.nombre}${
                    activeVariant ? ` ${activeVariant.label}` : ""
                  }`}
                  className={`${
                    isCompact ? "min-h-[34px] min-w-[34px]" : "min-h-[40px] min-w-[40px]"
                  } flex items-center justify-center text-[#171412] disabled:opacity-35 hover:bg-black/5 rounded-l-xl transition-colors`}
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span
                  aria-label={`Cantidad de ${item.nombre}${
                    activeVariant ? ` ${activeVariant.label}` : ""
                  }`}
                  className={`min-w-[28px] text-center font-mono text-sm font-semibold tabular-nums ${
                    quantity > 0 ? themeStyles.text : "text-[#6E655F]"
                  }`}
                >
                  {quantity}
                </span>
                <button
                  type="button"
                  disabled={isAtStockLimit}
                  onClick={() => onSetQuantity(activeCartKey, quantity + 1)}
                  title={
                    isAtStockLimit
                      ? "Alcanzaste el límite de stock disponible"
                      : undefined
                  }
                  aria-label={`Agregar una unidad de ${item.nombre}${
                    activeVariant ? ` ${activeVariant.label}` : ""
                  }`}
                  className={`${
                    isCompact ? "min-h-[34px] min-w-[34px]" : "min-h-[40px] min-w-[40px]"
                  } flex items-center justify-center ${themeStyles.text} disabled:opacity-35 disabled:cursor-not-allowed ${themeStyles.hoverSoft} rounded-r-xl transition-colors`}
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {!isOutOfStock &&
            effectiveStock !== null &&
            (isAtStockLimit || (showStockQty && effectiveStock <= 6)) && (
              <p
                className={`text-[11px] font-medium tabular-nums ${
                  isAtStockLimit ? "text-[#92400E]" : "text-[#6E655F]"
                }`}
              >
                {isAtStockLimit
                  ? showStockQty
                    ? `Stock máximo alcanzado (${effectiveStock} disp.)`
                    : "Stock máximo alcanzado"
                  : `Disponibles: ${remainingParentStock} de ${effectiveStock}`}
              </p>
            )}

          {variantsInCartSummary.length > 0 && (
            <p className={`text-[11px] font-medium ${themeStyles.text} tabular-nums`}>
              En tu pedido:{" "}
              {variantsInCartSummary
                .map((e) => `${e.variant.label} (${e.qty})`)
                .join(" · ")}
            </p>
          )}
        </div>
      </div>
    </article>
  );
}

export default function PublicCatalogView() {
  const requestedCatalogId = useMemo(() => {
    if (typeof window === "undefined") return DEFAULT_PUBLIC_CATALOG_ID;
    const params = new URLSearchParams(window.location.search);
    return params.get("c")?.trim() || DEFAULT_PUBLIC_CATALOG_ID;
  }, []);

  const [catalog, setCatalog] = useState<PublicCatalogSummary | null>(null);
  const [items, setItems] = useState<PublicCatalogItem[]>([]);
  const [promotions, setPromotions] = useState<PublicCatalogPromotion[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"Todos" | WineCategory>("Todos");
  const [wineryFilter, setWineryFilter] = useState<string>("all");
  const [varietalFilter, setVarietalFilter] = useState<string>("all");
  const [regionFilter, setRegionFilter] = useState<string>("all");
  const [zoneFilter, setZoneFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"default" | "price_asc" | "price_desc" | "name_asc">(
    "default"
  );
  const [showMobileExtraFilters, setShowMobileExtraFilters] = useState(false);
  const [showStoreInfo, setShowStoreInfo] = useState(false);
  const [logoLoadFailed, setLogoLoadFailed] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const [dismissedInstallBanner, setDismissedInstallBanner] = useState(false);

  const [cart, setCart] = useState<Record<string, number>>({});
  const [reloadSeq, setReloadSeq] = useState(0);
  const [stockNotice, setStockNotice] = useState<string | null>(null);
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [showCheckoutForm, setShowCheckoutForm] = useState(false);

  const [customerName, setCustomerName] = useState("");
  const [customerWhatsApp, setCustomerWhatsApp] = useState("");
  const [deliveryMode, setDeliveryMode] = useState<WebOrderDeliveryMode | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<string>("Efectivo");
  const [selectedZoneId, setSelectedZoneId] = useState("");
  const [streetAddress, setStreetAddress] = useState("");
  const [floorApartment, setFloorApartment] = useState("");
  const [references, setReferences] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [sendingOrder, setSendingOrder] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [hpCompanyWebsite, setHpCompanyWebsite] = useState("");
  const checkoutOpenedAtRef = useRef<number>(0);

  useEffect(() => {
    if (showCheckoutForm) {
      checkoutOpenedAtRef.current = Date.now();
    }
  }, [showCheckoutForm]);

  const [submittedConfirmation, setSubmittedConfirmation] = useState<{
    customerName: string;
    waHref: string;
    deliveryMode: WebOrderDeliveryMode;
    shippingZoneName?: string;
    totalAmount: number;
  } | null>(null);

  const activeStoreName = catalog?.storeName?.trim() || DEFAULT_STORE_NAME;
  const catalogLabel = (catalog?.catalogLabel || "").trim();
  const isWholesaleCatalog = catalog?.priceTier === "wholesale";
  const accentTheme: PublicCatalogAccentTheme = catalog?.accentTheme ?? "burgundy";
  const themeStyles =
    CATALOG_THEME_STYLES[accentTheme] ?? CATALOG_THEME_STYLES.burgundy;
  const cardLayout: PublicCatalogCardLayout =
    catalog?.cardLayout === "compact" ? "compact" : "grid";
  const showOutOfStock = catalog?.showOutOfStock !== false;
  const showStockQty = catalog?.showStockQty !== false;
  const applyPromotions = catalog?.applyPromotions !== false;
  const minOrderAmount = Math.max(0, Math.round(Number(catalog?.minOrderAmount ?? 0)));
  const minOrderUnits = Math.max(0, Math.round(Number(catalog?.minOrderUnits ?? 0)));
  const heroBadge = (catalog?.heroBadge || "").trim();
  const heroSubtitle = (catalog?.heroSubtitle || "").trim();
  const bannerDataUrl = (catalog?.bannerDataUrl || "").trim();
  const displayStoreTitle = catalogLabel
    ? `${activeStoreName} (${catalogLabel})`
    : activeStoreName;

  const activeNtfyTopic = catalog?.ntfyTopic?.trim() || NTFY_TOPIC;
  const activeWhatsAppNumber = catalog?.whatsappNumber?.trim() || OWNER_WHATSAPP_NUMBER;
  const activeLogoSrc = (catalog?.logoDataUrl || catalog?.logoUrl || "").trim();
  const storeAddress = (catalog?.storeAddress || "").trim();
  const safeMapsHref = useMemo(
    () => getSafeHttpHref(catalog?.googleMapsUrl),
    [catalog?.googleMapsUrl]
  );
  const safeInstagramHref = useMemo(
    () => getSafeHttpHref(catalog?.instagramUrl),
    [catalog?.instagramUrl]
  );
  const instagramLabel = useMemo(() => {
    if (!safeInstagramHref) return "";
    try {
      const parsed = new URL(safeInstagramHref);
      const host = parsed.hostname.toLowerCase();
      if (host.includes("instagram.com") || host.includes("instagr.am")) {
        const segment = parsed.pathname
          .split("/")
          .map((s) => s.trim())
          .find(Boolean);
        if (segment && !["p", "reel", "stories", "explore"].includes(segment.toLowerCase())) {
          return `@${segment.replace(/^@+/, "")}`;
        }
      }
    } catch {
      return "Instagram";
    }
    return "Instagram";
  }, [safeInstagramHref]);
  const storeInfoText = (catalog?.storeInfoText || "").trim();
  const storeTelHref = useMemo(() => {
    const digits = activeWhatsAppNumber.replace(/[^\d+]/g, "");
    return digits ? `tel:${digits}` : "";
  }, [activeWhatsAppNumber]);
  const storeWaHref = useMemo(
    () =>
      getWhatsAppHref(
        `Hola ${displayStoreTitle}, tengo una consulta sobre el catálogo.`,
        activeWhatsAppNumber
      ),
    [activeWhatsAppNumber, displayStoreTitle]
  );
  const defaultShippingCost = Math.max(0, Number(catalog?.defaultShippingCost ?? 0));
  const freeShippingEnabled = Boolean(catalog?.freeShippingEnabled);
  const freeShippingThreshold = Math.max(0, Number(catalog?.freeShippingThreshold ?? 0));
  const shippingZones = useMemo(
    () => catalog?.shippingZones ?? [],
    [catalog?.shippingZones]
  );

  useEffect(() => {
    setLogoLoadFailed(false);
  }, [activeLogoSrc]);

  useEffect(() => {
    document.title = catalogLabel
      ? `${activeStoreName} · ${catalogLabel} | Catálogo`
      : `${activeStoreName} | Catálogo`;
  }, [activeStoreName, catalogLabel]);

  const loadCatalog = () => {
    setReloadSeq((n) => n + 1);
  };

  useEffect(() => {
    setLoading(true);
    setLoadError(null);
    let active = true;
    let headerLoaded = false;
    let itemsLoaded = false;
    const maybeFinishLoading = () => {
      if (active && headerLoaded && itemsLoaded) {
        setLoading(false);
      }
    };

    const unsubHeader = subscribePublicCatalogHeader(
      requestedCatalogId,
      (liveHeader) => {
        if (!active) return;
        setCatalog(liveHeader);
        headerLoaded = true;
        maybeFinishLoading();
      },
      () => {
        headerLoaded = true;
        maybeFinishLoading();
      }
    );

    const unsubItems = subscribePublicCatalogItems(
      requestedCatalogId,
      (liveItems) => {
        if (!active) return;
        setItems(liveItems);
        setLoadError(null);
        itemsLoaded = true;
        maybeFinishLoading();
      },
      () => {
        void (async () => {
          try {
            const data = await fetchPublicCatalog(requestedCatalogId);
            if (!active) return;
            setCatalog(data.catalog);
            setItems(data.items);
          } catch {
            if (!active) return;
            setLoadError(
              "No pudimos cargar el catálogo en este momento. Verificá tu conexión e intentá nuevamente."
            );
          } finally {
            if (active) {
              headerLoaded = true;
              itemsLoaded = true;
              setLoading(false);
            }
          }
        })();
      }
    );

    const unsubPromos = subscribePublicCatalogPromotions(
      requestedCatalogId,
      (livePromos) => {
        if (!active) return;
        setPromotions(livePromos);
      },
      () => {
        // Promotions are optional; fail silently on read error
      }
    );

    return () => {
      active = false;
      unsubHeader();
      unsubItems();
      unsubPromos();
    };
  }, [reloadSeq, requestedCatalogId]);

  useEffect(() => {
    if (
      selectedZoneId &&
      shippingZones.length > 0 &&
      !shippingZones.some((z) => z.id === selectedZoneId)
    ) {
      setSelectedZoneId("");
    }
  }, [selectedZoneId, shippingZones]);

  useEffect(() => {
    const onScroll = () => {
      setShowScrollTop(window.scrollY > 360);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const visibleItems = useMemo(() => {
    if (showOutOfStock) return items;
    return items.filter((it) => {
      const stock = getEffectiveCatalogStock(it);
      const parentOut = Boolean(it.outOfStock) || stock === 0;
      if (parentOut) return false;
      if (Array.isArray(it.variants) && it.variants.length > 0) {
        return it.variants.some((v) => !v.outOfStock);
      }
      return true;
    });
  }, [items, showOutOfStock]);

  const catalogTypeTabs = useMemo<Array<"Todos" | WineCategory>>(
    () => ["Todos", ...getAvailableArticleCategories(visibleItems)],
    [visibleItems]
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { Todos: visibleItems.length };
    for (const tab of catalogTypeTabs) {
      if (tab !== "Todos") counts[tab] = 0;
    }
    for (const it of visibleItems) {
      const cats = new Set<WineCategory>([it.tipo]);
      if (Array.isArray(it.variants)) {
        for (const v of it.variants) cats.add(v.tipo);
      }
      for (const c of cats) {
        counts[c] = (counts[c] ?? 0) + 1;
      }
    }
    return counts;
  }, [catalogTypeTabs, visibleItems]);

  const filterOptions = useMemo(() => {
    const wineries = Array.from(
      new Set(visibleItems.map((w) => w.bodega.trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, "es"));
    const varietalSet = new Set<string>();
    for (const w of visibleItems) {
      if (w.varietal.trim()) varietalSet.add(w.varietal.trim());
      if (Array.isArray(w.variants)) {
        for (const v of w.variants) {
          if (v.label.trim()) varietalSet.add(v.label.trim());
        }
      }
    }
    const varietals = Array.from(varietalSet).sort((a, b) =>
      a.localeCompare(b, "es")
    );
    const regionCatalog = buildRegionFilterOptions(visibleItems);
    return { wineries, varietals, regionCatalog };
  }, [visibleItems]);

  const availableZoneOptions = useMemo(
    () =>
      regionFilter === "all"
        ? filterOptions.regionCatalog.allZones
        : filterOptions.regionCatalog.zonesByRegion[regionFilter] ?? [],
    [filterOptions.regionCatalog, regionFilter]
  );

  const filteredItems = useMemo(() => {
    const normQuery = normalizeSearchText(search);
    const tokens = normQuery ? normQuery.split(" ").filter(Boolean) : [];

    const matched = visibleItems.filter((item) => {
      if (
        typeFilter !== "Todos" &&
        item.tipo !== typeFilter &&
        !item.variants?.some((v) => v.tipo === typeFilter)
      ) {
        return false;
      }
      if (wineryFilter !== "all" && item.bodega.trim() !== wineryFilter) return false;
      if (
        varietalFilter !== "all" &&
        item.varietal.trim() !== varietalFilter &&
        !item.variants?.some((v) => v.label.trim() === varietalFilter)
      ) {
        return false;
      }
      if (!matchesRegionAndZoneFilter(item.region, regionFilter, zoneFilter)) {
        return false;
      }

      if (tokens.length > 0) {
        const variantsText = Array.isArray(item.variants)
          ? item.variants
              .map((v) => `${v.label} ${v.tipo} ${v.cosecha || ""}`)
              .join(" ")
          : "";
        const haystack = normalizeSearchText(
          `${item.nombre} ${item.bodega} ${item.varietal} ${item.tipo} ${item.region || ""} ${variantsText}`
        );
        const matchesAll = tokens.every((tok) => {
          if (tok === "rose" || tok === "rosado") {
            return haystack.includes("rose") || haystack.includes("rosado");
          }
          return haystack.includes(tok);
        });
        if (!matchesAll) return false;
      }

      return true;
    });

    if (sortBy === "price_asc") {
      return [...matched].sort((a, b) => a.precio - b.precio);
    }
    if (sortBy === "price_desc") {
      return [...matched].sort((a, b) => b.precio - a.precio);
    }
    if (sortBy === "name_asc") {
      return [...matched].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
    }
    return matched;
  }, [
    regionFilter,
    search,
    sortBy,
    typeFilter,
    varietalFilter,
    visibleItems,
    wineryFilter,
    zoneFilter,
  ]);

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const activeCatalogPromos = useMemo(
    () =>
      applyPromotions
        ? promotions.filter((p) => isPromotionActiveNow(p, "catalog"))
        : [],
    [applyPromotions, promotions]
  );

  const promoMap = useMemo(
    () => new Map(activeCatalogPromos.map((p) => [p.id, p])),
    [activeCatalogPromos]
  );

  const stockMap = useMemo(() => {
    const map = new Map<string, PromoStockEntry>();
    for (const it of items) {
      map.set(it.id, {
        nombre: it.nombre,
        stock: getEffectiveCatalogStock(it),
        outOfStock: Boolean(it.outOfStock),
        variants: it.variants,
      });
    }
    return map;
  }, [items]);

  const unitPriceLookup = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of items) {
      map.set(it.id, it.precio);
      if (Array.isArray(it.variants)) {
        for (const v of it.variants) {
          map.set(`${it.id}::${v.id}`, getEffectiveVariantPrice(it, v));
        }
      }
    }
    return map;
  }, [items]);

  const activeComboPromos = useMemo(
    () => activeCatalogPromos.filter((p) => p.type === "combo"),
    [activeCatalogPromos]
  );

  const activeDiscountRules = useMemo(
    () => activeCatalogPromos.filter((p) => p.type !== "combo"),
    [activeCatalogPromos]
  );

  // Real-time cart reconciliation when live catalog stock, outOfStock, or active combos update
  useEffect(() => {
    if (loading) return;
    setCart((prev) => {
      const entries = Object.entries(prev);
      if (entries.length === 0) return prev;
      const adjusted: Record<string, number> = {};
      const usedByParent = new Map<string, number>();
      const reasons: string[] = [];
      let changed = false;

      // 1. Validate explicit combo lines first
      for (const [key, qty] of entries) {
        if (!isComboCartKey(key)) continue;
        if (qty <= 0) {
          changed = true;
          continue;
        }
        const promoId = parseComboCartKey(key);
        const promo = promoId ? promoMap.get(promoId) : undefined;
        if (!promo || promo.type !== "combo") {
          changed = true;
          reasons.push("Una promoción combo dejó de estar vigente y se quitó del pedido");
          continue;
        }
        const { maxAddable, limitingName } = getRemainingMaxCombosForCart(
          promo.comboComponents,
          stockMap,
          usedByParent
        );
        if (maxAddable <= 0) {
          changed = true;
          reasons.push(
            limitingName
              ? `El combo «${promo.name}» se quedó sin stock (${limitingName})`
              : `El combo «${promo.name}» se quedó sin stock`
          );
          continue;
        }
        const clamped = Math.min(qty, maxAddable);
        if (clamped !== qty) {
          changed = true;
          reasons.push(`El combo «${promo.name}» se ajustó a ${clamped} según stock`);
        }
        adjusted[key] = clamped;
        for (const comp of promo.comboComponents) {
          const need = Math.max(1, Math.round(comp.qty)) * clamped;
          usedByParent.set(comp.wineId, (usedByParent.get(comp.wineId) ?? 0) + need);
        }
      }

      // 2. Validate loose product lines sharing remaining stock
      for (const [key, qty] of entries) {
        if (isComboCartKey(key)) continue;
        if (qty <= 0) {
          changed = true;
          continue;
        }
        const { itemId, variantId } = parseCartKey(key);
        const found = itemMap.get(itemId);
        const variant = variantId
          ? found?.variants?.find((v) => v.id === variantId) ?? null
          : null;
        const effectiveStock = found ? getEffectiveCatalogStock(found) : 0;

        if (!found || found.outOfStock || variant?.outOfStock || effectiveStock === 0) {
          changed = true;
          if (found) {
            reasons.push(`«${found.nombre}» pasó a Sin stock y se quitó de tu pedido`);
          }
          continue;
        }

        if (effectiveStock !== null) {
          const alreadyUsed = usedByParent.get(itemId) ?? 0;
          const remaining = Math.max(0, effectiveStock - alreadyUsed);
          const clamped = Math.min(qty, remaining);
          if (clamped !== qty) {
            changed = true;
            reasons.push(
              clamped === 0
                ? `«${found.nombre}» alcanzó el límite de stock (${effectiveStock} disp.)`
                : `«${found.nombre}» se ajustó a ${clamped} u. según stock disponible`
            );
          }
          if (clamped > 0) {
            adjusted[key] = clamped;
            usedByParent.set(itemId, alreadyUsed + clamped);
          }
        } else {
          adjusted[key] = qty;
        }
      }

      if (reasons.length > 0) {
        setStockNotice(
          reasons[0] +
            (reasons.length > 1 ? ` (y ${reasons.length - 1} ajuste(s) más)` : "") +
            "."
        );
      }

      return changed ? adjusted : prev;
    });
  }, [itemMap, loading, promoMap, stockMap]);

  const cartLines = useMemo<CartLineItem[]>(() => {
    const lines: CartLineItem[] = [];
    for (const [key, qty] of Object.entries(cart)) {
      if (qty <= 0 || isComboCartKey(key)) continue;
      const { itemId, variantId } = parseCartKey(key);
      const found = itemMap.get(itemId);
      if (!found || found.outOfStock || getEffectiveCatalogStock(found) === 0) continue;
      const variant = variantId
        ? found.variants?.find((v) => v.id === variantId) ?? null
        : null;
      if (variant?.outOfStock) continue;
      const unitPrice = getEffectiveVariantPrice(found, variant);
      lines.push({ key, item: found, variant, unitPrice, quantity: qty });
    }
    return lines;
  }, [cart, itemMap]);

  const promoInputLines = useMemo<PromoInputCartLine[]>(() => {
    const input: PromoInputCartLine[] = [];
    for (const [key, qty] of Object.entries(cart)) {
      if (qty <= 0) continue;
      if (isComboCartKey(key)) {
        const promoId = parseComboCartKey(key);
        const promo = promoId ? promoMap.get(promoId) : undefined;
        if (!promo || promo.type !== "combo") continue;
        const avail = getComboStockAvailability(promo.comboComponents, stockMap);
        if (avail.outOfStock) continue;
        const compLabel = promo.comboComponents
          .map((c) => `${c.qty > 1 ? `${c.qty}x ` : ""}${c.nombre}`)
          .join(" + ");
        input.push({
          key,
          wineId: promo.id,
          variantId: "",
          nombre: promo.name,
          variantLabel: compLabel,
          bodega: "",
          codigoBarra: "",
          unitPrice: promo.comboPrice,
          qty,
          imageUrl: promo.imageDataUrl || promo.imageUrl || undefined,
          explicitComboId: promo.id,
          comboComponents: promo.comboComponents,
        });
        continue;
      }

      const { itemId, variantId } = parseCartKey(key);
      const found = itemMap.get(itemId);
      if (!found || found.outOfStock || getEffectiveCatalogStock(found) === 0) continue;
      const variant = variantId
        ? found.variants?.find((v) => v.id === variantId) ?? null
        : null;
      if (variant?.outOfStock) continue;
      const unitPrice = getEffectiveVariantPrice(found, variant);
      input.push({
        key,
        wineId: found.id,
        variantId: variant?.id || "",
        nombre: found.nombre,
        variantLabel: variant
          ? [variant.label, variant.cosecha].filter(Boolean).join(" · ")
          : [found.varietal, found.cosecha].filter(Boolean).join(" · "),
        bodega: found.bodega || "",
        tipo: variant?.tipo || found.tipo || "",
        codigoBarra: "",
        unitPrice,
        qty,
        imageUrl: variant
          ? getWineVariantImage(variant, found.imageDataUrl || found.imageUrl || "")
          : found.imageDataUrl || found.imageUrl || undefined,
        stockAvailable: getEffectiveCatalogStock(found),
      });
    }
    return input;
  }, [cart, itemMap, promoMap, stockMap]);

  const evalResult = useMemo(
    () =>
      evaluateCartPromotions({
        lines: promoInputLines,
        promotions: activeCatalogPromos,
        channel: "catalog",
        unitPriceLookup,
      }),
    [activeCatalogPromos, promoInputLines, unitPriceLookup]
  );

  const cartConsumption = evalResult.componentStockRequired;

  const totalBottles = useMemo(
    () =>
      evalResult.lines.reduce(
        (acc, l) =>
          acc +
          (l.isCombo
            ? (l.comboComponents?.reduce(
                (s, c) => s + Math.max(1, Math.round(Number(c.qty) || 1)),
                0
              ) ?? 1) * l.qty
            : l.qty),
        0
      ),
    [evalResult.lines]
  );

  const totalAmount = Math.round(evalResult.totalNet);
  const promoSavings = Math.round(evalResult.totalPromoSavings);
  const missingMinAmount =
    minOrderAmount > 0 ? Math.max(0, minOrderAmount - totalAmount) : 0;
  const missingMinUnits =
    minOrderUnits > 0 ? Math.max(0, minOrderUnits - totalBottles) : 0;
  const meetsMinOrder = missingMinAmount === 0 && missingMinUnits === 0;

  const selectedZone = useMemo(
    () =>
      deliveryMode === "delivery"
        ? shippingZones.find((z) => z.id === selectedZoneId) ?? null
        : null,
    [deliveryMode, selectedZoneId, shippingZones]
  );

  const hasShippingZones = shippingZones.length > 0;
  const freeShippingRuleActive = freeShippingEnabled && freeShippingThreshold > 0;
  const hasFreeShipping =
    freeShippingEnabled &&
    totalAmount > 0 &&
    (freeShippingThreshold <= 0 || totalAmount >= freeShippingThreshold);
  const missingForFreeShipping = freeShippingRuleActive
    ? Math.max(0, freeShippingThreshold - totalAmount)
    : 0;
  const freeShippingProgressPct = freeShippingRuleActive
    ? Math.min(100, Math.round((totalAmount / freeShippingThreshold) * 100))
    : 0;

  const baseShippingCost =
    deliveryMode === "delivery"
      ? hasShippingZones
        ? selectedZone
          ? selectedZone.cost
          : 0
        : defaultShippingCost
      : 0;
  const shippingCost = Math.round(
    deliveryMode === "delivery" ? (hasFreeShipping ? 0 : baseShippingCost) : 0
  );
  const effectiveShippingZoneId = hasShippingZones ? selectedZone?.id || "" : "standard";
  const effectiveShippingZoneName = hasShippingZones
    ? selectedZone?.name || ""
    : "Envío estándar";
  const grandTotal = Math.round(totalAmount + shippingCost);

  const computeConsumptionFromCartObj = (
    cartObj: Record<string, number>,
    excludeKey?: string
  ): Map<string, number> => {
    const lines: Array<{
      wineId: string;
      qty: number;
      comboComponents?: PublicCatalogPromotion["comboComponents"];
    }> = [];
    for (const [k, q] of Object.entries(cartObj)) {
      if (q <= 0 || k === excludeKey) continue;
      if (isComboCartKey(k)) {
        const pid = parseComboCartKey(k);
        const promo = pid ? promoMap.get(pid) : undefined;
        if (promo) {
          lines.push({
            wineId: promo.id,
            qty: q,
            comboComponents: promo.comboComponents,
          });
        }
      } else {
        const { itemId } = parseCartKey(k);
        if (itemId) lines.push({ wineId: itemId, qty: q });
      }
    }
    return computeCartComponentConsumption(lines);
  };

  const setItemQuantity = (cartKey: string, nextQty: number) => {
    const { itemId, variantId } = parseCartKey(cartKey);
    const found = itemMap.get(itemId);
    const variant = variantId
      ? found?.variants?.find((v) => v.id === variantId) ?? null
      : null;
    const effectiveStock = found ? getEffectiveCatalogStock(found) : 0;
    if ((!found || found.outOfStock || variant?.outOfStock || effectiveStock === 0) && nextQty > 0) {
      return;
    }

    setCart((prev) => {
      const safe = Math.max(0, Math.round(nextQty));
      let bounded = safe;
      if (safe > 0 && found && effectiveStock !== null) {
        const otherConsumption = computeConsumptionFromCartObj(prev, cartKey);
        const alreadyUsed = otherConsumption.get(itemId) ?? 0;
        const maxForThisLine = Math.max(0, effectiveStock - alreadyUsed);
        if (safe > maxForThisLine) {
          bounded = maxForThisLine;
          setStockNotice(
            `Límite de stock para «${found.nombre}»: ${effectiveStock} ${
              effectiveStock === 1 ? "unidad disponible" : "unidades disponibles"
            }.`
          );
        }
      }
      if (bounded === 0) {
        if (!(cartKey in prev)) return prev;
        const copy = { ...prev };
        delete copy[cartKey];
        return copy;
      }
      return { ...prev, [cartKey]: bounded };
    });
  };

  const setComboQuantity = (promo: PublicCatalogPromotion, nextQty: number) => {
    const comboKey = makeComboCartKey(promo.id);
    const avail = getComboStockAvailability(promo.comboComponents, stockMap);
    if (avail.outOfStock && nextQty > 0) return;

    setCart((prev) => {
      const safe = Math.max(0, Math.round(nextQty));
      let bounded = safe;
      if (safe > 0) {
        const otherConsumption = computeConsumptionFromCartObj(prev, comboKey);
        const { maxAddable, limitingName } = getRemainingMaxCombosForCart(
          promo.comboComponents,
          stockMap,
          otherConsumption
        );
        if (safe > maxAddable) {
          bounded = maxAddable;
          setStockNotice(
            limitingName
              ? `Stock máximo alcanzado en «${limitingName}» para el combo «${promo.name}».`
              : `Stock máximo alcanzado para el combo «${promo.name}».`
          );
        }
      }
      if (bounded === 0) {
        if (!(comboKey in prev)) return prev;
        const copy = { ...prev };
        delete copy[comboKey];
        return copy;
      }
      return { ...prev, [comboKey]: bounded };
    });
  };

  const adjustAutoComboQty = (ev: EvaluatedPromoCartLine, delta: number) => {
    const comps = ev.comboComponents ?? [];
    if (comps.length === 0 || delta === 0) return;

    setCart((prev) => {
      if (delta > 0) {
        const currentConsumption = computeConsumptionFromCartObj(prev);
        const { maxAddable, limitingName } = getRemainingMaxCombosForCart(
          comps,
          stockMap,
          currentConsumption
        );
        if (maxAddable < delta) {
          setStockNotice(
            limitingName
              ? `Stock máximo alcanzado en «${limitingName}» para sumar otro combo.`
              : "Stock máximo alcanzado para sumar otro combo."
          );
          return prev;
        }
        const next = { ...prev };
        for (const comp of comps) {
          const addCount = Math.max(1, Math.round(comp.qty)) * delta;
          const existingKey =
            ev.sourceKeys.find((k) => {
              const p = parseCartKey(k);
              return p.itemId === comp.wineId && (!comp.variantId || p.variantId === comp.variantId);
            }) ?? makeCartKey(comp.wineId, comp.variantId || undefined);
          next[existingKey] = (next[existingKey] ?? 0) + addCount;
        }
        return next;
      }

      const removeSets = Math.abs(delta);
      const next = { ...prev };
      for (const comp of comps) {
        let toRemove = Math.max(1, Math.round(comp.qty)) * removeSets;
        for (const k of ev.sourceKeys) {
          if (toRemove <= 0) break;
          const p = parseCartKey(k);
          if (p.itemId !== comp.wineId) continue;
          if (comp.variantId && p.variantId !== comp.variantId) continue;
          const curr = next[k] ?? 0;
          if (curr <= 0) continue;
          const take = Math.min(curr, toRemove);
          if (curr - take <= 0) delete next[k];
          else next[k] = curr - take;
          toRemove -= take;
        }
      }
      return next;
    });
  };

  const removeEvaluatedLine = (ev: EvaluatedPromoCartLine) => {
    if (ev.isCombo && !ev.isAutoCombo) {
      setCart((prev) => {
        if (!(ev.key in prev)) return prev;
        const copy = { ...prev };
        delete copy[ev.key];
        return copy;
      });
      return;
    }
    if (ev.isCombo && ev.isAutoCombo) {
      adjustAutoComboQty(ev, -ev.qty);
      return;
    }
    setItemQuantity(ev.key, 0);
  };

  const hasActiveFilters =
    Boolean(search.trim()) ||
    typeFilter !== "Todos" ||
    wineryFilter !== "all" ||
    varietalFilter !== "all" ||
    regionFilter !== "all" ||
    zoneFilter !== "all" ||
    sortBy !== "default";

  const resetFilters = () => {
    setSearch("");
    setTypeFilter("Todos");
    setWineryFilter("all");
    setVarietalFilter("all");
    setRegionFilter("all");
    setZoneFilter("all");
    setSortBy("default");
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSendError(null);

    // Silent bot/spam protection: honeypot + minimum human dwell time + 15s cooldown
    if (hpCompanyWebsite.trim().length > 0) {
      setFormError("No pudimos validar el formulario. Verificá tus datos e intentá nuevamente.");
      return;
    }

    if (checkoutOpenedAtRef.current > 0 && Date.now() - checkoutOpenedAtRef.current < 1200) {
      setFormError("Revisá los datos de tu pedido e intentá confirmarlo nuevamente.");
      return;
    }

    const activeCatalogKey = catalog?.catalogId || requestedCatalogId;
    const cooldownStorageKey = `cavascan_order_last_ts_v1:${activeCatalogKey}`;
    try {
      const lastOrderTs = Number(localStorage.getItem(cooldownStorageKey) || "0");
      if (Number.isFinite(lastOrderTs) && Date.now() - lastOrderTs < 15_000) {
        setFormError("Ya enviaste un pedido recién. Esperá unos segundos antes de enviar otro.");
        return;
      }
    } catch {
      // Ignore storage access errors
    }

    if (evalResult.lines.length === 0) {
      setFormError("Agregá al menos un producto antes de confirmar el pedido.");
      return;
    }

    if (minOrderAmount > 0 && totalAmount < minOrderAmount) {
      setFormError(
        `La compra mínima para este catálogo es de ${formatARS(minOrderAmount)}. Te faltan ${formatARS(minOrderAmount - totalAmount)}.`
      );
      return;
    }

    if (minOrderUnits > 0 && totalBottles < minOrderUnits) {
      const remUnits = minOrderUnits - totalBottles;
      setFormError(
        `El pedido mínimo para este catálogo es de ${minOrderUnits} ${minOrderUnits === 1 ? "unidad" : "unidades"}. Te ${remUnits === 1 ? "falta 1 unidad" : `faltan ${remUnits} unidades`}.`
      );
      return;
    }

    if (!deliveryMode) {
      setFormError("Seleccioná la modalidad de entrega: Retiro en local o Envío a domicilio.");
      return;
    }

    if (deliveryMode === "delivery") {
      if (hasShippingZones && !selectedZone) {
        setFormError("Seleccioná tu zona o barrio de envío.");
        return;
      }
      if (streetAddress.trim().length < 3) {
        setFormError("Ingresá la calle y altura para el envío.");
        return;
      }
      if (references.trim().length < 2) {
        setFormError("Ingresá las entre calles o referencias del domicilio.");
        return;
      }
    }

    const cleanName = customerName.trim();
    if (!cleanName) {
      setFormError("Por favor ingresá tu nombre.");
      return;
    }

    const cleanWa = customerWhatsApp.trim();
    if (!isValidArgentineWhatsApp(cleanWa)) {
      setFormError(
        "Ingresá un número de teléfono / WhatsApp válido (ej. 11 2345 6789 o 223 524 6855)."
      );
      return;
    }

    const ownerId = catalog?.ownerId?.trim();
    if (!ownerId) {
      setSendError(
        "No se pudo identificar el comercio del catálogo. Recargá la página e intentá nuevamente."
      );
      return;
    }

    const orderItems: WebOrderItem[] = evalResult.lines.map((ev) => ({
      wineId: ev.wineId,
      variantId: ev.variantId || "",
      nombre: ev.nombre,
      variantLabel: ev.variantLabel,
      qty: ev.qty,
      unitPrice: ev.unitPrice,
      lineTotal: ev.lineTotal,
      ...(ev.promoId ? { promoId: ev.promoId } : {}),
      ...(ev.promoName ? { promoName: ev.promoName } : {}),
      ...(ev.promoType ? { promoType: ev.promoType } : {}),
      ...(ev.comboComponents && ev.comboComponents.length > 0
        ? { comboComponents: ev.comboComponents }
        : {}),
    }));

    const body = buildNtfyOrderBody({
      customerName: cleanName,
      whatsapp: cleanWa,
      deliveryMode,
      shippingZoneName: effectiveShippingZoneName,
      shippingCost,
      streetAddress: streetAddress.trim(),
      floorApartment: floorApartment.trim(),
      references: references.trim(),
      paymentMethod,
      lines: cartLines,
      evaluatedLines: evalResult.lines,
      promoSavings,
      totalBottles,
      subtotal: totalAmount,
      totalAmount: grandTotal,
    });

    const waMessage = buildWhatsAppOrderMessage({
      customerName: cleanName,
      deliveryMode,
      shippingZoneName: effectiveShippingZoneName,
      shippingCost,
      streetAddress: streetAddress.trim(),
      floorApartment: floorApartment.trim(),
      references: references.trim(),
      paymentMethod,
      lines: cartLines,
      evaluatedLines: evalResult.lines,
      promoSavings,
      totalBottles,
      subtotal: totalAmount,
      totalAmount: grandTotal,
      storeName: displayStoreTitle,
    });

    setSendingOrder(true);
    try {
      await createPublicWebOrderInFirestore({
        ownerId,
        catalogId: catalog?.catalogId || requestedCatalogId,
        storeName: displayStoreTitle,
        customerName: cleanName,
        customerPhone: cleanWa,
        deliveryMode,
        shippingZoneId: effectiveShippingZoneId,
        shippingZoneName: effectiveShippingZoneName,
        shippingCost,
        streetAddress: deliveryMode === "delivery" ? streetAddress.trim() : "",
        floorApartment: deliveryMode === "delivery" ? floorApartment.trim() : "",
        references: deliveryMode === "delivery" ? references.trim() : "",
        paymentMethod,
        items: orderItems,
        subtotal: totalAmount,
        total: grandTotal,
        totalUnits: totalBottles,
      });

      // Push notification via ntfy (best-effort after order persisted in Firestore)
      await fetch(`https://ntfy.sh/${activeNtfyTopic}`, {
        method: "POST",
        headers: {
          Title:
            sanitizeNtfyHeader(
              `Nuevo pedido (${deliveryMode === "delivery" ? effectiveShippingZoneName || "Envío" : "Retiro"}) - ${cleanName}`
            ) || "Nuevo pedido",
          Priority: "high",
          Tags: deliveryMode === "delivery" ? "truck" : "shopping_bags",
          "Content-Type": "text/plain; charset=utf-8",
        },
        body,
      }).catch(() => undefined);

      try {
        localStorage.setItem(cooldownStorageKey, String(Date.now()));
      } catch {
        // Ignore storage quota
      }

      setCart({});
      setShowOrderModal(false);
      setShowCheckoutForm(false);
      setSubmittedConfirmation({
        customerName: cleanName,
        waHref: getWhatsAppHref(waMessage, activeWhatsAppNumber),
        deliveryMode,
        shippingZoneName: effectiveShippingZoneName,
        totalAmount: grandTotal,
      });
    } catch (err) {
      if (
        err instanceof CatalogStockConflictError ||
        (err && typeof err === "object" && "code" in err && (err as { code?: string }).code === "CATALOG_STOCK_CONFLICT")
      ) {
        setSendError(
          err instanceof Error
            ? err.message
            : "El stock disponible cambió en tiempo real. Revisá tu carrito e intentá nuevamente."
        );
      } else {
        setSendError(
          "No pudimos registrar el pedido en este momento (error de conexión o del servidor). Tu pedido sigue guardado en el carrito para que puedas reintentar."
        );
      }
    } finally {
      setSendingOrder(false);
    }
  };

  if (submittedConfirmation) {
    return (
      <div className="min-h-screen flex flex-col bg-[#FAF8F5] text-[#171412]">
        <header className="sticky top-0 z-30 bg-[#FAF8F5]/95 backdrop-blur-md border-b border-[#E6DFD5]">
          <div className="max-w-4xl mx-auto px-4 py-3 flex items-center gap-3.5">
            {activeLogoSrc && !logoLoadFailed && (
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl border border-[#E6DFD5] bg-white overflow-hidden shrink-0 flex items-center justify-center shadow-[0_1px_2px_rgba(23,20,18,0.04)]">
                <img
                  src={activeLogoSrc}
                  alt={`Logo de ${activeStoreName}`}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoLoadFailed(true)}
                  className="w-full h-full object-contain p-1"
                />
              </div>
            )}
            <h1
              className={`font-editorial text-2xl sm:text-3xl font-bold tracking-tight ${themeStyles.text} leading-tight`}
            >
              {activeStoreName}
            </h1>
          </div>
        </header>

        <main className="flex-1 max-w-lg w-full mx-auto px-4 py-10 flex items-center">
          <div className="w-full bg-white border border-[#E6DFD5] rounded-2xl p-6 sm:p-8 shadow-sm flex flex-col items-center text-center gap-5">
            <div className="w-14 h-14 rounded-2xl bg-[#ECFDF5] text-[#1E6B43] flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <div className="flex flex-col gap-2">
              <h2 className="font-editorial text-2xl sm:text-3xl font-bold text-[#171412]">
                ¡Gracias, {submittedConfirmation.customerName}! Tu pedido fue enviado. Te confirmamos por WhatsApp.
              </h2>
              <p className="text-xs text-[#6E655F]">
                {submittedConfirmation.deliveryMode === "delivery"
                  ? `Envío a domicilio (${submittedConfirmation.shippingZoneName || "Envío estándar"}) · Total ${formatARS(submittedConfirmation.totalAmount)}`
                  : `Retiro en local (Gratis) · Total ${formatARS(submittedConfirmation.totalAmount)}`}
              </p>
            </div>

            <div className="w-full flex flex-col gap-2.5 pt-2">
              <a
                href={submittedConfirmation.waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[48px] px-5 rounded-xl bg-[#1E6B43] text-white text-sm font-semibold hover:bg-[#165434] transition-colors inline-flex items-center justify-center gap-2"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Escribinos por WhatsApp</span>
              </a>

              <button
                type="button"
                onClick={() => {
                  setSubmittedConfirmation(null);
                  setCustomerName("");
                  setCustomerWhatsApp("");
                  setDeliveryMode(null);
                  setSelectedZoneId("");
                  setStreetAddress("");
                  setFloorApartment("");
                  setReferences("");
                }}
                className="w-full min-h-[46px] px-5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] text-sm font-medium hover:bg-[#F2EEE8] transition-colors"
              >
                Volver al catálogo
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F5] text-[#171412]">
      {/* Brand Header */}
      <header className="sticky top-0 z-30 bg-[#FAF8F5]/95 backdrop-blur-md border-b border-[#E6DFD5]">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-3.5">
            {activeLogoSrc && !logoLoadFailed && (
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl border border-[#E6DFD5] bg-white overflow-hidden shrink-0 flex items-center justify-center shadow-[0_1px_2px_rgba(23,20,18,0.04)]">
                <img
                  src={activeLogoSrc}
                  alt={`Logo de ${activeStoreName}`}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoLoadFailed(true)}
                  className="w-full h-full object-contain p-1"
                />
              </div>
            )}
            <div className="min-w-0 flex items-center gap-2">
              <h1
                className={`font-editorial text-2xl sm:text-3xl font-bold tracking-tight ${themeStyles.text} leading-tight truncate`}
              >
                {activeStoreName}
              </h1>
              {(catalogLabel || isWholesaleCatalog) && (
                <span
                  className={`shrink-0 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${themeStyles.badgeSoft}`}
                >
                  {catalogLabel || "Mayorista"}
                </span>
              )}
            </div>
          </div>

          {totalBottles > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowCheckoutForm(false);
                setFormError(null);
                setSendError(null);
                setShowOrderModal(true);
              }}
              className={`min-h-[40px] px-3 rounded-xl ${themeStyles.btn} text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 shrink-0 tabular-nums`}
            >
              <ShoppingBag className="w-4 h-4" />
              <span>{totalBottles}</span>
            </button>
          )}
        </div>
      </header>

      {isInstallable && !isInstalled && !dismissedInstallBanner && (
        <div className="bg-[#171412] text-white px-4 py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm shadow-md border-b border-[#2A2623]">
          <div className="max-w-5xl mx-auto w-full px-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Store className="w-4 h-4 text-[#D97706] shrink-0" />
              <span className="truncate">
                Instalación rápida: llevá <strong>{activeStoreName}</strong> como App en tu PC o celular.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void install()}
                className={`px-3 py-1.5 rounded-lg ${themeStyles.btn} text-white font-semibold transition-colors`}
              >
                Instalar App
              </button>
              <button
                type="button"
                onClick={() => setDismissedInstallBanner(true)}
                className="p-1 rounded-lg text-white/70 hover:text-white"
                aria-label="Cerrar aviso"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      <main
        className={`flex-1 max-w-5xl w-full mx-auto px-4 py-4 flex flex-col gap-4 ${
          totalBottles > 0 ? "pb-28" : "pb-10"
        }`}
      >
        {/* Custom Hero Banner / Storefront Copy */}
        {!loading &&
          !loadError &&
          catalog &&
          catalog.published !== false &&
          (bannerDataUrl ||
            heroBadge ||
            heroSubtitle ||
            minOrderAmount > 0 ||
            minOrderUnits > 0) && (
            <section
              aria-label="Presentación del catálogo"
              className="bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(23,20,18,0.03)]"
            >
              {bannerDataUrl && (
                <div className="w-full max-h-56 sm:max-h-68 overflow-hidden bg-[#FAF8F5] border-b border-[#E6DFD5]">
                  <img
                    src={bannerDataUrl}
                    alt={heroBadge || activeStoreName}
                    className="w-full h-full max-h-56 sm:max-h-68 object-cover"
                  />
                </div>
              )}
              {(heroBadge || heroSubtitle || minOrderAmount > 0 || minOrderUnits > 0) && (
                <div className="px-4 py-3.5 sm:px-5 sm:py-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 flex flex-col gap-1">
                    {heroBadge && (
                      <span
                        className={`text-[11px] font-bold uppercase tracking-wider ${themeStyles.text}`}
                      >
                        {heroBadge}
                      </span>
                    )}
                    {heroSubtitle && (
                      <p className="text-xs sm:text-sm text-[#171412] font-medium leading-relaxed">
                        {heroSubtitle}
                      </p>
                    )}
                  </div>
                  {(minOrderAmount > 0 || minOrderUnits > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {minOrderAmount > 0 && (
                        <span
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold tabular-nums ${themeStyles.badgeSoft}`}
                        >
                          Compra mín. {formatARS(minOrderAmount)}
                        </span>
                      )}
                      {minOrderUnits > 0 && (
                        <span
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold tabular-nums ${themeStyles.badgeSoft}`}
                        >
                          Mín. {minOrderUnits} {minOrderUnits === 1 ? "unidad" : "unidades"}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

        {/* Collapsible Store Information Card */}
        {!loading && !loadError && catalog && (
          <section
            aria-label="Información del local"
            className="bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden"
          >
            <button
              type="button"
              onClick={() => setShowStoreInfo((prev) => !prev)}
              aria-expanded={showStoreInfo}
              className="w-full min-h-[48px] px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[#FAF8F5]/70 transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-8 h-8 rounded-lg ${themeStyles.iconTintBg} flex items-center justify-center shrink-0`}
                >
                  <Store className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-semibold text-[#171412] leading-tight">
                    Información del local
                  </p>
                  <p className="text-[11px] text-[#6E655F] truncate">
                    {storeAddress || "Ubicación, horarios y contacto directo"}
                  </p>
                </div>
              </div>

              <span className={`inline-flex items-center gap-1 text-xs font-semibold ${themeStyles.text} shrink-0`}>
                <span>{showStoreInfo ? "Ocultar" : "Ver info"}</span>
                {showStoreInfo ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </span>
            </button>

            {showStoreInfo && (
              <div className="border-t border-[#E6DFD5] px-4 py-3.5 bg-[#FAF8F5]/55 flex flex-col gap-3">
                {(storeAddress || safeMapsHref) && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <MapPin className={`w-4 h-4 ${themeStyles.text} shrink-0 mt-0.5`} />
                      {safeMapsHref ? (
                        <a
                          href={safeMapsHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs sm:text-sm font-medium text-[#171412] underline decoration-[#E6DFD5] inline-flex items-center gap-1.5"
                        >
                          <span>{storeAddress || "Ver ubicación en Google Maps"}</span>
                          <ExternalLink className={`w-3.5 h-3.5 ${themeStyles.text} shrink-0`} />
                        </a>
                      ) : (
                        <span className="text-xs sm:text-sm text-[#171412]">
                          {storeAddress}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={storeWaHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#1E6B43] hover:bg-[#165434] text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>Contactar por WhatsApp</span>
                  </a>

                  {safeInstagramHref && (
                    <a
                      href={safeInstagramHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-2 transition-colors"
                    >
                      <Instagram className={`w-4 h-4 ${themeStyles.text}`} />
                      <span>{instagramLabel || "Instagram"}</span>
                      <ExternalLink className="w-3 h-3 text-[#6E655F]" />
                    </a>
                  )}

                  {storeTelHref && (
                    <a
                      href={storeTelHref}
                      className="min-h-[40px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 font-mono tabular-nums"
                    >
                      <Phone className={`w-3.5 h-3.5 ${themeStyles.text}`} />
                      <span>{activeWhatsAppNumber}</span>
                    </a>
                  )}
                </div>

                {storeInfoText && (
                  <div className="rounded-xl border border-[#E6DFD5] bg-white px-3.5 py-2.5">
                    <p className="text-xs sm:text-sm text-[#564243] whitespace-pre-line leading-relaxed">
                      {storeInfoText}
                    </p>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {loading ? (
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 flex flex-col items-center justify-center gap-3 text-sm text-[#6E655F]">
            <RefreshCw className={`w-5 h-5 animate-spin ${themeStyles.text}`} />
            <span>Cargando catálogo...</span>
          </div>
        ) : loadError ? (
          <div className="bg-white border border-[#FECACA] rounded-2xl p-6 flex flex-col items-center text-center gap-3">
            <AlertCircle className="w-6 h-6 text-[#B91C1C]" />
            <p className="text-sm text-[#171412] font-medium">{loadError}</p>
            <button
              type="button"
              onClick={() => void loadCatalog()}
              className={`min-h-[44px] px-4 rounded-xl ${themeStyles.btn} text-white text-xs font-semibold`}
            >
              Reintentar
            </button>
          </div>
        ) : !catalog || catalog.published === false || visibleItems.length === 0 ? (
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 flex flex-col items-center text-center gap-3">
            <div className={`w-12 h-12 rounded-2xl ${themeStyles.iconTintBg} flex items-center justify-center`}>
              <Store className="w-6 h-6" />
            </div>
            <h2 className="font-editorial text-2xl font-semibold text-[#171412]">
              {catalog && catalog.published === false
                ? "Catálogo pausado temporalmente"
                : "Catálogo en preparación"}
            </h2>
            <p className="text-sm text-[#6E655F] max-w-md">
              {catalog && catalog.published === false
                ? "Este catálogo no está recibiendo pedidos en este momento. Consultanos por WhatsApp si necesitás ayuda."
                : "Todavía no hay productos publicados en este catálogo. Volvé a consultarlo en unos minutos."}
            </p>
          </div>
        ) : (
          <>
            {stockNotice && (
              <div
                role="status"
                className="bg-[#FFFBEB] border border-[#F59E0B]/45 rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-[#92400E]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 text-[#D97706]" />
                  <span className="font-medium">{stockNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setStockNotice(null)}
                  aria-label="Cerrar aviso de stock"
                  className="min-h-[30px] min-w-[30px] rounded-lg flex items-center justify-center hover:bg-[#FEF3C7] shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {/* Search & Filters */}
            <section
              aria-label="Buscador y filtros del catálogo"
              className="bg-white border border-[#E6DFD5] rounded-2xl p-3 sm:p-4 flex flex-col gap-2.5"
            >
              <div className="relative">
                <Search className="w-4 h-4 text-[#6E655F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Buscar producto, marca, región o categoría"
                  placeholder="Buscar producto, marca, región o zona..."
                  className={`w-full min-h-[44px] pl-10 pr-10 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none ${themeStyles.focusBorder}`}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Limpiar búsqueda"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#6E655F] hover:text-[#171412]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Type Tabs with counts */}
              <div
                role="tablist"
                aria-label="Filtrar por categoría"
                className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
              >
                {catalogTypeTabs.map((tab) => {
                  const active = typeFilter === tab;
                  const count = categoryCounts[tab] ?? 0;
                  if (tab !== "Todos" && count === 0) return null;
                  return (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setTypeFilter(tab)}
                      className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                        active
                          ? themeStyles.tabActive
                          : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#171412] hover:bg-[#F2EEE8]"
                      }`}
                    >
                      {tab} ({count})
                    </button>
                  );
                })}
              </div>

              {/* Compact Mobile Filter Toggle + Sort + Counter */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowMobileExtraFilters((v) => !v)}
                    className={`sm:hidden min-h-[36px] px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
                      wineryFilter !== "all" ||
                      varietalFilter !== "all" ||
                      regionFilter !== "all" ||
                      zoneFilter !== "all"
                        ? themeStyles.btnSoft
                        : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412]"
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>
                      Marca / Región
                      {wineryFilter !== "all" ||
                      varietalFilter !== "all" ||
                      regionFilter !== "all" ||
                      zoneFilter !== "all"
                        ? " •"
                        : ""}
                    </span>
                  </button>

                  <span className="text-xs text-[#6E655F] tabular-nums">
                    {filteredItems.length === visibleItems.length
                      ? `${visibleItems.length} ${visibleItems.length === 1 ? "producto" : "productos"}`
                      : `${filteredItems.length} de ${visibleItems.length} productos`}
                  </span>

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className={`text-xs font-semibold ${themeStyles.text} hover:underline`}
                    >
                      Limpiar
                    </button>
                  )}
                </div>

                <select
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(
                      e.target.value as "default" | "price_asc" | "price_desc" | "name_asc"
                    )
                  }
                  aria-label="Ordenar productos"
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                >
                  <option value="default">Orden destacado</option>
                  <option value="price_asc">Menor precio</option>
                  <option value="price_desc">Mayor precio</option>
                  <option value="name_asc">Nombre A–Z</option>
                </select>
              </div>

              {/* Dropdowns: Marca, Variante, Región y Zona (always visible on sm+, toggleable on mobile) */}
              <div
                className={`${
                  showMobileExtraFilters ? "grid" : "hidden sm:grid"
                } grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-0.5`}
              >
                <select
                  value={wineryFilter}
                  onChange={(e) => setWineryFilter(e.target.value)}
                  aria-label="Filtrar por marca"
                  className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                >
                  <option value="all">Todas las marcas</option>
                  {filterOptions.wineries.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>

                <select
                  value={varietalFilter}
                  onChange={(e) => setVarietalFilter(e.target.value)}
                  aria-label="Filtrar por variante"
                  className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                >
                  <option value="all">Todas las variantes</option>
                  {filterOptions.varietals.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>

                <div className="relative flex items-center">
                  <MapPin className="w-3.5 h-3.5 text-[#7A1C2E] absolute left-3 pointer-events-none" />
                  <select
                    value={regionFilter}
                    onChange={(e) => {
                      const nextRegion = e.target.value;
                      setRegionFilter(nextRegion);
                      if (nextRegion !== "all" && zoneFilter !== "all") {
                        const validInRegion = (
                          filterOptions.regionCatalog.zonesByRegion[nextRegion] ?? []
                        ).some(
                          (z) => makeZoneFilterValue(z.regionKey, z.key) === zoneFilter
                        );
                        if (!validInRegion) setZoneFilter("all");
                      }
                    }}
                    aria-label="Filtrar por región o provincia"
                    className={`w-full min-h-[42px] pl-8 pr-3 rounded-xl border text-xs font-medium tabular-nums ${
                      regionFilter !== "all"
                        ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.06] text-[#7A1C2E]"
                        : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412]"
                    }`}
                  >
                    <option value="all">
                      {filterOptions.regionCatalog.regions.length > 0
                        ? "Todas las regiones"
                        : "Región: Sin regiones"}
                    </option>
                    {filterOptions.regionCatalog.regions.map((r) => (
                      <option key={r.key} value={r.key}>
                        {r.label} ({r.count})
                      </option>
                    ))}
                  </select>
                </div>

                <select
                  value={zoneFilter}
                  disabled={availableZoneOptions.length === 0}
                  onChange={(e) => setZoneFilter(e.target.value)}
                  aria-label="Filtrar por zona o subregión"
                  className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium tabular-nums disabled:opacity-60 disabled:cursor-not-allowed ${
                    zoneFilter !== "all"
                      ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.06] text-[#7A1C2E]"
                      : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412]"
                  }`}
                >
                  <option value="all">
                    {availableZoneOptions.length === 0
                      ? regionFilter === "all"
                        ? "Todas las zonas"
                        : "Sin subzonas en esta región"
                      : regionFilter === "all"
                        ? "Todas las zonas"
                        : "Todas las zonas de la región"}
                  </option>
                  {availableZoneOptions.map((z) => {
                    const val = makeZoneFilterValue(z.regionKey, z.key);
                    return (
                      <option key={val} value={val}>
                        {regionFilter === "all"
                          ? `${z.label} · ${z.regionLabel} (${z.count})`
                          : `${z.label} (${z.count})`}
                      </option>
                    );
                  })}
                </select>
              </div>
            </section>

            {/* Promotions & Combos Showcase */}
            {(activeComboPromos.length > 0 || activeDiscountRules.length > 0) && (
              <section
                aria-label="Promociones y combos vigentes"
                className="flex flex-col gap-3"
              >
                <div className="flex items-baseline justify-between gap-2 px-0.5">
                  <div className="flex items-center gap-2">
                    <Tag className="w-4 h-4 text-[#7A1C2E]" />
                    <h2 className="font-editorial text-xl sm:text-2xl font-bold text-[#171412]">
                      Promociones y Combos
                    </h2>
                  </div>
                  <span className="text-xs text-[#6E655F] tabular-nums">
                    {activeCatalogPromos.length}{" "}
                    {activeCatalogPromos.length === 1 ? "vigente" : "vigentes"}
                  </span>
                </div>

                {activeComboPromos.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {activeComboPromos.map((promo) => {
                      const avail = getComboStockAvailability(promo.comboComponents, stockMap);
                      const comboKey = makeComboCartKey(promo.id);
                      const qtyInCart = cart[comboKey] ?? 0;
                      const otherConsumption = computeConsumptionFromCartObj(cart, comboKey);
                      const remaining = getRemainingMaxCombosForCart(
                        promo.comboComponents,
                        stockMap,
                        otherConsumption
                      );
                      const atLimit = avail.outOfStock || qtyInCart >= remaining.maxAddable;
                      const regularSum = promo.comboComponents.reduce((acc, c) => {
                        const unit =
                          (c.variantId
                            ? unitPriceLookup.get(`${c.wineId}::${c.variantId}`)
                            : undefined) ??
                          unitPriceLookup.get(c.wineId) ??
                          0;
                        return acc + unit * Math.max(1, c.qty);
                      }, 0);
                      const savings = Math.max(0, regularSum - promo.comboPrice);
                      const imgSrc = promo.imageDataUrl || promo.imageUrl || "";

                      return (
                        <article
                          key={promo.id}
                          className={`rounded-2xl p-3.5 sm:p-4 flex gap-3.5 items-stretch border shadow-[0_1px_2px_rgba(23,20,18,0.03)] ${
                            avail.outOfStock
                              ? "bg-[#FAF8F5]/80 border-[#E6DFD5]"
                              : "bg-white border-[#7A1C2E]/25"
                          }`}
                        >
                          {imgSrc && (
                            <div
                              className={`w-20 sm:w-22 aspect-[3/4] rounded-xl bg-[#FAF8F5] border border-[#E6DFD5]/80 overflow-hidden shrink-0 flex items-center justify-center self-center ${
                                avail.outOfStock ? "opacity-55 grayscale-[25%]" : ""
                              }`}
                            >
                              <img
                                src={imgSrc}
                                alt={promo.name}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-contain"
                              />
                            </div>
                          )}

                          <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                            <div className="flex flex-col gap-1">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#7A1C2E]">
                                    Combo armado
                                  </span>
                                  <h3
                                    className={`font-editorial text-lg font-semibold leading-snug break-words ${
                                      avail.outOfStock ? "text-[#6E655F]" : "text-[#171412]"
                                    }`}
                                  >
                                    {promo.name}
                                  </h3>
                                </div>
                                {avail.outOfStock && (
                                  <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#92400E]">
                                    Sin stock
                                  </span>
                                )}
                              </div>

                              {promo.description && (
                                <p className="text-xs text-[#6E655F] leading-snug">
                                  {promo.description}
                                </p>
                              )}

                              <ul className="text-[11px] text-[#564243] space-y-0.5 pt-0.5">
                                {promo.comboComponents.map((comp, idx) => (
                                  <li key={`${comp.wineId}-${idx}`} className="truncate">
                                    · {comp.qty} × {comp.nombre}
                                    {comp.variantLabel ? ` (${comp.variantLabel})` : ""}
                                  </li>
                                ))}
                              </ul>
                            </div>

                            <div className="pt-1 flex flex-col gap-1.5">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex flex-col tabular-nums">
                                  {savings > 0 && (
                                    <span className="font-mono text-[11px] text-[#6E655F] line-through">
                                      {formatARS(regularSum)}
                                    </span>
                                  )}
                                  <span
                                    className={`font-mono text-base sm:text-lg font-bold ${
                                      avail.outOfStock
                                        ? "text-[#6E655F] line-through"
                                        : "text-[#7A1C2E]"
                                    }`}
                                  >
                                    {formatARS(promo.comboPrice)}
                                  </span>
                                  {savings > 0 && !avail.outOfStock && (
                                    <span className="text-[11px] font-semibold text-[#1E6B43]">
                                      Ahorrás {formatARS(savings)}
                                    </span>
                                  )}
                                </div>

                                {avail.outOfStock ? (
                                  <span className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-[#F2EEE8] text-xs font-semibold text-[#6E655F] inline-flex items-center">
                                    Sin stock
                                  </span>
                                ) : (
                                  <div
                                    className={`inline-flex items-center rounded-xl border ${
                                      qtyInCart > 0
                                        ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.04]"
                                        : "border-[#E6DFD5] bg-[#FAF8F5]"
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      disabled={qtyInCart === 0}
                                      onClick={() => setComboQuantity(promo, qtyInCart - 1)}
                                      aria-label={`Quitar un combo ${promo.name}`}
                                      className="min-h-[38px] min-w-[38px] flex items-center justify-center text-[#171412] disabled:opacity-35 hover:bg-black/5 rounded-l-xl transition-colors"
                                    >
                                      <Minus className="w-4 h-4" />
                                    </button>
                                    <span className="min-w-[26px] text-center font-mono text-sm font-semibold tabular-nums text-[#7A1C2E]">
                                      {qtyInCart}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={atLimit}
                                      onClick={() => setComboQuantity(promo, qtyInCart + 1)}
                                      aria-label={`Agregar un combo ${promo.name}`}
                                      className="min-h-[38px] min-w-[38px] flex items-center justify-center text-[#7A1C2E] disabled:opacity-35 disabled:cursor-not-allowed hover:bg-[#7A1C2E]/10 rounded-r-xl transition-colors"
                                    >
                                      <Plus className="w-4 h-4" />
                                    </button>
                                  </div>
                                )}
                              </div>

                              {!avail.outOfStock && remaining.maxAddable <= 5 && (
                                <p className="text-[11px] font-medium text-[#6E655F] tabular-nums">
                                  Disponibles ahora: {Math.max(0, remaining.maxAddable - qtyInCart)}
                                </p>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}

                {activeDiscountRules.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {activeDiscountRules.map((rule) => (
                      <div
                        key={rule.id}
                        className="rounded-xl border border-[#1E6B43]/25 bg-white px-3.5 py-2.5 flex flex-col gap-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#171412] truncate">
                            {rule.name}
                          </span>
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-[#1E6B43] shrink-0">
                            Automática
                          </span>
                        </div>
                        <p className="text-[11px] font-semibold text-[#1E6B43] tabular-nums">
                          {formatPromoTierSummary(rule.tiers)}
                        </p>
                        <p className="text-[11px] text-[#6E655F] truncate">
                          {rule.type === "winery_qty"
                            ? `Bodega / Marca (combinables): ${rule.targetWineries.join(", ")}`
                            : rule.type === "category_qty"
                              ? [
                                  (rule.targetCategories ?? []).length > 0
                                    ? `Cat.: ${(rule.targetCategories ?? []).join(", ")}`
                                    : "",
                                  rule.targetWineIds.length > 0
                                    ? `${rule.targetWineIds.length} ${
                                        rule.targetWineIds.length === 1 ? "producto" : "productos"
                                      }`
                                    : "",
                                  rule.targetWineries.length > 0
                                    ? `Bodega: ${rule.targetWineries.join(", ")}`
                                    : "",
                                ]
                                  .filter(Boolean)
                                  .join(" · ") || "Escala mixta"
                              : `${rule.targetWineIds.length} ${
                                  rule.targetWineIds.length === 1 ? "producto incluido" : "productos incluidos"
                                }`}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Wine Grid */}
            {filteredItems.length === 0 ? (
              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 flex flex-col items-center text-center gap-3">
                <p className="text-sm font-medium text-[#171412]">
                  No encontramos productos con esos filtros.
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className={`min-h-[42px] px-4 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold ${themeStyles.text} hover:bg-[#F2EEE8]`}
                  >
                    Limpiar filtros
                  </button>
                )}
              </div>
            ) : (
              <div
                className={
                  cardLayout === "compact"
                    ? "grid grid-cols-1 md:grid-cols-2 gap-2.5"
                    : "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5"
                }
              >
                {filteredItems.map((item) => (
                  <PublicWineCard
                    key={item.id}
                    item={item}
                    cart={cart}
                    cartConsumption={cartConsumption}
                    promoHints={
                      getPromotionsAffectingWine(
                        activeCatalogPromos,
                        { id: item.id, bodega: item.bodega, tipo: item.tipo },
                        "catalog"
                      ) as PublicCatalogPromotion[]
                    }
                    onSetQuantity={setItemQuantity}
                    activeTypeFilter={typeFilter}
                    activeVarietalFilter={varietalFilter}
                    searchQuery={search}
                    themeStyles={themeStyles}
                    cardLayout={cardLayout}
                    showStockQty={showStockQty}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {/* Scroll to top floating shortcut */}
      {showScrollTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          aria-label="Volver arriba"
          className={`fixed right-4 z-30 min-h-[42px] px-3 rounded-full bg-white/95 border border-[#E6DFD5] shadow-md text-xs font-semibold ${themeStyles.text} hover:bg-[#FAF8F5] inline-flex items-center gap-1 transition-all ${
            totalBottles > 0 ? "bottom-22" : "bottom-5"
          }`}
        >
          <ArrowUp className="w-3.5 h-3.5" />
          <span>Subir</span>
        </button>
      )}

      {/* Fixed Bottom Cart Bar */}
      {totalBottles > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#E6DFD5] shadow-[0_-4px_16px_rgba(23,20,18,0.08)] pb-safe">
          <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex flex-col min-w-0">
              <span className="text-xs font-medium text-[#6E655F] tabular-nums">
                {totalBottles} {totalBottles === 1 ? "unidad" : "unidades"}
                {promoSavings > 0 ? ` · Ahorrás ${formatARS(promoSavings)}` : ""}
              </span>
              <span className="font-mono text-lg font-bold text-[#171412] tabular-nums">
                {formatARS(totalAmount)}
              </span>
              {!meetsMinOrder && (
                <span className="text-[11px] font-semibold text-[#92400E] truncate tabular-nums">
                  {missingMinAmount > 0 && missingMinUnits > 0
                    ? `Faltan ${formatARS(missingMinAmount)} y ${missingMinUnits} u. para el mínimo`
                    : missingMinAmount > 0
                      ? `Te faltan ${formatARS(missingMinAmount)} para el mínimo`
                      : `Te faltan ${missingMinUnits} ${missingMinUnits === 1 ? "unidad" : "unidades"} para el mínimo`}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setShowCheckoutForm(false);
                setFormError(null);
                setSendError(null);
                setShowOrderModal(true);
              }}
              className={`min-h-[46px] px-5 rounded-xl ${themeStyles.btn} text-white text-sm font-semibold transition-colors inline-flex items-center gap-2 shrink-0`}
            >
              <ShoppingBag className="w-4 h-4" />
              <span>Ver pedido</span>
            </button>
          </div>
        </div>
      )}

      {/* Order Review & Checkout Modal */}
      {showOrderModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="order-modal-title"
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-[#E6DFD5] shadow-xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E6DFD5] flex items-center justify-between gap-3">
              <div>
                <h2
                  id="order-modal-title"
                  className="font-editorial text-2xl font-bold text-[#171412]"
                >
                  {showCheckoutForm ? "Confirmar pedido" : "Tu pedido"}
                </h2>
                <p className="text-xs text-[#6E655F] tabular-nums">
                  {totalBottles} {totalBottles === 1 ? "unidad" : "unidades"} ·{" "}
                  {formatARS(totalAmount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOrderModal(false)}
                aria-label="Cerrar pedido"
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#6E655F] hover:bg-[#FAF8F5] hover:text-[#171412]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {evalResult.lines.length === 0 ? (
              <div className="p-8 text-center flex flex-col items-center gap-3">
                <p className="text-sm text-[#6E655F]">Tu pedido está vacío.</p>
                <button
                  type="button"
                  onClick={() => setShowOrderModal(false)}
                  className="min-h-[44px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold"
                >
                  Seguir viendo productos
                </button>
              </div>
            ) : !showCheckoutForm ? (
              <>
                <div className="p-4 sm:p-5 overflow-y-auto flex flex-col gap-3">
                  {stockNotice && (
                    <div
                      role="status"
                      className="rounded-xl border border-[#F59E0B]/45 bg-[#FFFBEB] px-3 py-2.5 flex items-center justify-between gap-2 text-xs text-[#92400E]"
                    >
                      <span>{stockNotice}</span>
                      <button
                        type="button"
                        onClick={() => setStockNotice(null)}
                        aria-label="Cerrar aviso"
                        className="p-1 rounded hover:bg-[#FEF3C7] shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  {evalResult.lines.map((ev) => {
                    const promoRule = ev.promoId ? promoMap.get(ev.promoId) : undefined;
                    const foundItem = !ev.isCombo ? itemMap.get(ev.wineId) : undefined;
                    const effectiveStock = foundItem ? getEffectiveCatalogStock(foundItem) : null;
                    const totalParentUsed = !ev.isCombo ? cartConsumption.get(ev.wineId) ?? 0 : 0;

                    let lineAtStockLimit = false;
                    if (ev.isCombo && ev.comboComponents) {
                      const rem = getRemainingMaxCombosForCart(
                        ev.comboComponents,
                        stockMap,
                        cartConsumption
                      );
                      lineAtStockLimit = rem.maxAddable <= 0;
                    } else if (effectiveStock !== null) {
                      lineAtStockLimit = totalParentUsed >= effectiveStock;
                    }

                    const grossLineTotal = ev.isCombo
                      ? ev.regularUnitPrice * ev.qty
                      : ev.unitPrice * ev.qty;
                    const hasLineSavings = grossLineTotal > ev.lineTotal;

                    return (
                      <div
                        key={ev.key}
                        className={`rounded-xl border p-3 flex flex-col gap-2 ${
                          ev.isCombo
                            ? "border-[#7A1C2E]/30 bg-[#FAF8F5]"
                            : "border-[#E6DFD5] bg-[#FAF8F5]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="font-editorial text-base font-semibold text-[#171412] leading-snug">
                              {ev.nombre}
                              {!ev.isCombo && ev.variantLabel ? ` · ${ev.variantLabel}` : ""}
                            </p>
                            {!ev.isCombo && ev.bodega && (
                              <p className="text-xs text-[#6E655F]">{ev.bodega}</p>
                            )}
                            {ev.isCombo && (
                              <p className="text-[11px] font-semibold text-[#7A1C2E] mt-0.5">
                                {ev.isAutoCombo ? "Combo aplicado automáticamente" : "Combo promocional"}
                              </p>
                            )}
                            {ev.isCombo && ev.comboComponents && ev.comboComponents.length > 0 && (
                              <ul className="text-[11px] text-[#564243] space-y-0.5 mt-0.5">
                                {ev.comboComponents.map((c, idx) => (
                                  <li key={`${c.wineId}-${idx}`}>
                                    · {c.qty * ev.qty} × {c.nombre}
                                    {c.variantLabel ? ` (${c.variantLabel})` : ""}
                                  </li>
                                ))}
                              </ul>
                            )}
                            {!ev.isCombo && ev.promoName && ev.discountAmount > 0 && (
                              <p className="text-[11px] font-semibold text-[#1E6B43] mt-0.5 tabular-nums">
                                Promo: {ev.promoName} (−{formatARS(ev.discountAmount)})
                              </p>
                            )}
                            <p className="text-xs font-mono text-[#6E655F] tabular-nums mt-0.5">
                              {ev.isCombo ? "Precio combo" : "Precio unitario"}: {formatARS(ev.unitPrice)}
                              {!ev.isCombo && effectiveStock !== null
                                ? ` · Máx. ${effectiveStock} disp.`
                                : ""}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => removeEvaluatedLine(ev)}
                            aria-label={`Quitar ${ev.nombre} del pedido`}
                            className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#B91C1C] hover:bg-[#FEF2F2]"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#E6DFD5]/70">
                          <div className="inline-flex items-center rounded-xl border border-[#E6DFD5] bg-white">
                            <button
                              type="button"
                              onClick={() => {
                                if (ev.isCombo && ev.isAutoCombo) {
                                  adjustAutoComboQty(ev, -1);
                                } else if (ev.isCombo && promoRule) {
                                  setComboQuantity(promoRule, ev.qty - 1);
                                } else {
                                  setItemQuantity(ev.key, ev.qty - 1);
                                }
                              }}
                              aria-label={`Restar uno de ${ev.nombre}`}
                              className="min-h-[38px] min-w-[38px] flex items-center justify-center text-[#171412] hover:bg-[#FAF8F5] rounded-l-xl"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="min-w-[28px] text-center font-mono text-sm font-semibold tabular-nums">
                              {ev.qty}
                            </span>
                            <button
                              type="button"
                              disabled={lineAtStockLimit}
                              onClick={() => {
                                if (ev.isCombo && ev.isAutoCombo) {
                                  adjustAutoComboQty(ev, 1);
                                } else if (ev.isCombo && promoRule) {
                                  setComboQuantity(promoRule, ev.qty + 1);
                                } else {
                                  setItemQuantity(ev.key, ev.qty + 1);
                                }
                              }}
                              title={
                                lineAtStockLimit ? "Stock límite alcanzado" : undefined
                              }
                              aria-label={`Sumar uno de ${ev.nombre}`}
                              className="min-h-[38px] min-w-[38px] flex items-center justify-center text-[#7A1C2E] disabled:opacity-35 disabled:cursor-not-allowed hover:bg-[#7A1C2E]/10 rounded-r-xl"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="text-right tabular-nums">
                            {hasLineSavings && (
                              <span className="block font-mono text-[11px] text-[#6E655F] line-through">
                                {formatARS(grossLineTotal)}
                              </span>
                            )}
                            <span className="font-mono text-sm font-bold text-[#171412]">
                              {formatARS(ev.lineTotal)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="px-5 py-4 border-t border-[#E6DFD5] bg-white flex flex-col gap-3">
                  {promoSavings > 0 && (
                    <div className="flex items-center justify-between text-xs font-semibold text-[#1E6B43] tabular-nums">
                      <span>Ahorro en promociones / combos</span>
                      <span className="font-mono">−{formatARS(promoSavings)}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-[#6E655F]">
                      Total ({totalBottles}{" "}
                      {totalBottles === 1 ? "unidad" : "unidades"})
                    </span>
                    <span className={`font-mono text-xl font-bold ${themeStyles.text} tabular-nums`}>
                      {formatARS(totalAmount)}
                    </span>
                  </div>

                  {!meetsMinOrder && (
                    <div
                      role="status"
                      className="rounded-xl border border-[#F59E0B]/45 bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E] flex items-start gap-2 tabular-nums"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 text-[#D97706] mt-0.5" />
                      <span>
                        {missingMinAmount > 0 && missingMinUnits > 0
                          ? `Pedido mínimo: ${formatARS(minOrderAmount)} y ${minOrderUnits} unidades. Te faltan ${formatARS(missingMinAmount)} y ${missingMinUnits} u.`
                          : missingMinAmount > 0
                            ? `La compra mínima para este catálogo es de ${formatARS(minOrderAmount)}. Te faltan ${formatARS(missingMinAmount)}.`
                            : `El pedido mínimo para este catálogo es de ${minOrderUnits} ${minOrderUnits === 1 ? "unidad" : "unidades"}. Te ${missingMinUnits === 1 ? "falta 1 unidad" : `faltan ${missingMinUnits} unidades`}.`}
                      </span>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={!meetsMinOrder}
                    onClick={() => {
                      setFormError(null);
                      setSendError(null);
                      setShowCheckoutForm(true);
                    }}
                    className={`w-full min-h-[48px] px-5 rounded-xl ${themeStyles.btn} text-white text-sm font-semibold disabled:opacity-45 disabled:cursor-not-allowed transition-colors`}
                  >
                    Confirmar pedido
                  </button>
                </div>
              </>
            ) : (
              <form
                onSubmit={handleSubmitOrder}
                className="flex flex-col flex-1 overflow-y-auto"
                noValidate
              >
                <div className="p-5 flex flex-col gap-4">
                  {/* Mandatory Delivery Modality Selector */}
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-semibold text-[#171412]">
                      Modalidad de entrega *
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setDeliveryMode("pickup");
                          if (formError) setFormError(null);
                        }}
                        aria-pressed={deliveryMode === "pickup"}
                        className={`p-3 rounded-xl border text-left transition-all flex items-start gap-2.5 ${
                          deliveryMode === "pickup"
                            ? themeStyles.ringActive
                            : "border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#6E655F]"
                        }`}
                      >
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            deliveryMode === "pickup"
                              ? themeStyles.pillSolid
                              : "bg-white border border-[#E6DFD5] text-[#6E655F]"
                          }`}
                        >
                          <Store className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#171412]">
                            Retiro en local
                          </p>
                          <p className="text-[11px] font-semibold text-[#1E6B43]">
                            Gratis
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setDeliveryMode("delivery");
                          if (formError) setFormError(null);
                        }}
                        aria-pressed={deliveryMode === "delivery"}
                        className={`p-3 rounded-xl border text-left transition-all flex items-start gap-2.5 ${
                          deliveryMode === "delivery"
                            ? themeStyles.ringActive
                            : "border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#6E655F]"
                        }`}
                      >
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            deliveryMode === "delivery"
                              ? themeStyles.pillSolid
                              : "bg-white border border-[#E6DFD5] text-[#6E655F]"
                          }`}
                        >
                          <Truck className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#171412]">
                            Envío a domicilio
                          </p>
                          <p
                            className={`text-[11px] ${
                              hasFreeShipping
                                ? "font-semibold text-[#1E6B43]"
                                : "text-[#6E655F]"
                            }`}
                          >
                            {hasFreeShipping
                              ? "¡Envío gratis!"
                              : hasShippingZones
                                ? selectedZone
                                  ? selectedZone.cost === 0
                                    ? `${selectedZone.name} · Gratis`
                                    : `${selectedZone.name} · ${formatARS(selectedZone.cost)}`
                                  : "Elegí tu zona"
                                : defaultShippingCost === 0
                                  ? "Envío estándar · Gratis"
                                  : `Envío estándar · ${formatARS(defaultShippingCost)}`}
                          </p>
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* Payment Method Selector */}
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-semibold text-[#171412]">
                      Forma de pago *
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {[
                        { id: "Efectivo", label: "Efectivo", desc: "Pago al recibir / retirar", icon: Banknote },
                        { id: "Transferencia / QR", label: "Transferencia / QR", desc: "Alias o código QR", icon: QrCode },
                        { id: "Tarjeta", label: "Tarjeta", desc: "Débito o crédito", icon: CreditCard },
                      ].map((opt) => {
                        const Icon = opt.icon;
                        const active = paymentMethod === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setPaymentMethod(opt.id);
                              if (formError) setFormError(null);
                            }}
                            aria-pressed={active}
                            className={`p-2.5 rounded-xl border text-left transition-all flex items-start gap-2 ${
                              active
                                ? themeStyles.ringActive
                                : "border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#6E655F]"
                            }`}
                          >
                            <div
                              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                active
                                  ? themeStyles.pillSolid
                                  : "bg-white border border-[#E6DFD5] text-[#6E655F]"
                              }`}
                            >
                              <Icon className="w-3.5 h-3.5" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[#171412] truncate">
                                {opt.label}
                              </p>
                              <p className="text-[10px] text-[#6E655F] truncate">
                                {opt.desc}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Delivery Address & Shipping Zone Form */}
                  {deliveryMode === "delivery" && (
                    <div className="rounded-xl border border-[#7A1C2E]/25 bg-[#FAF8F5] p-3.5 flex flex-col gap-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#7A1C2E]">
                        <MapPin className="w-3.5 h-3.5" />
                        <span>Datos para el envío a domicilio</span>
                      </div>

                      {freeShippingEnabled && (
                        hasFreeShipping ? (
                          <div
                            role="status"
                            className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3 flex flex-col gap-2"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#065F46]">
                              <span className="inline-flex items-center gap-1.5">
                                <CheckCircle2 className="w-4 h-4 text-[#1E6B43] shrink-0" />
                                <span>¡Tenés envío gratis!</span>
                              </span>
                              <span className="font-mono text-[#1E6B43]">$0</span>
                            </div>
                            {freeShippingRuleActive && (
                              <div className="w-full h-2 rounded-full bg-[#D1FAE5] overflow-hidden">
                                <div className="h-full w-full bg-[#1E6B43] rounded-full" />
                              </div>
                            )}
                          </div>
                        ) : freeShippingRuleActive ? (
                          <div
                            role="status"
                            className="rounded-xl border border-[#E6DFD5] bg-white p-3 flex flex-col gap-2"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs text-[#171412] tabular-nums">
                              <span className="font-medium">
                                Te faltan{" "}
                                <strong className="font-mono font-bold text-[#7A1C2E]">
                                  {formatARS(missingForFreeShipping)}
                                </strong>{" "}
                                para tener envío gratis
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-[#6E655F] shrink-0">
                                {freeShippingProgressPct}%
                              </span>
                            </div>
                            <div
                              role="progressbar"
                              aria-valuenow={freeShippingProgressPct}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-label="Progreso hacia envío gratis"
                              className="w-full h-2 rounded-full bg-[#E6DFD5] overflow-hidden"
                            >
                              <div
                                className="h-full bg-[#7A1C2E] rounded-full transition-all duration-300"
                                style={{ width: `${freeShippingProgressPct}%` }}
                              />
                            </div>
                            <p className="text-[11px] text-[#6E655F] tabular-nums">
                              Envío gratis a domicilio superando {formatARS(freeShippingThreshold)}.
                            </p>
                          </div>
                        ) : null
                      )}

                      {!hasShippingZones ? (
                        <div className="rounded-xl border border-[#E6DFD5] bg-white px-3 py-2.5 flex items-center justify-between gap-2 text-xs tabular-nums">
                          <span className="font-medium text-[#171412]">
                            Envío estándar a domicilio
                          </span>
                          <span className="font-mono font-semibold text-[#171412]">
                            {hasFreeShipping && baseShippingCost > 0 ? (
                              <>
                                <span className="line-through text-[#6E655F] mr-1.5">
                                  {formatARS(baseShippingCost)}
                                </span>
                                <span className="text-[#1E6B43]">Gratis ($0)</span>
                              </>
                            ) : shippingCost === 0 ? (
                              <span className="text-[#1E6B43]">Gratis ($0)</span>
                            ) : (
                              formatARS(shippingCost)
                            )}
                          </span>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          <label
                            htmlFor="order-shipping-zone"
                            className="text-xs font-semibold text-[#171412]"
                          >
                            Zona de envío *
                          </label>
                          <select
                            id="order-shipping-zone"
                            value={selectedZoneId}
                            onChange={(e) => {
                              setSelectedZoneId(e.target.value);
                              if (formError) setFormError(null);
                            }}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                          >
                            <option value="">Seleccioná tu zona o barrio...</option>
                            {shippingZones.map((zone) => (
                              <option key={zone.id} value={zone.id}>
                                {zone.name} —{" "}
                                {hasFreeShipping || zone.cost === 0
                                  ? "Gratis"
                                  : formatARS(zone.cost)}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className="sm:col-span-2 flex flex-col gap-1">
                          <label
                            htmlFor="order-street-address"
                            className="text-xs font-semibold text-[#171412]"
                          >
                            Calle y altura *
                          </label>
                          <input
                            id="order-street-address"
                            type="text"
                            maxLength={200}
                            value={streetAddress}
                            onChange={(e) => {
                              setStreetAddress(e.target.value);
                              if (formError) setFormError(null);
                            }}
                            placeholder="Ej. Av. Colón 2450"
                            className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                          />
                        </div>

                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor="order-floor-apt"
                            className="text-xs font-medium text-[#6E655F]"
                          >
                            Piso / Depto
                          </label>
                          <input
                            id="order-floor-apt"
                            type="text"
                            maxLength={80}
                            value={floorApartment}
                            onChange={(e) => setFloorApartment(e.target.value)}
                            placeholder="Ej. 4° B (opc.)"
                            className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                          />
                        </div>
                      </div>

                      <div className="flex flex-col gap-1">
                        <label
                          htmlFor="order-references"
                          className="text-xs font-semibold text-[#171412]"
                        >
                          Entre calles / Referencias *
                        </label>
                        <input
                          id="order-references"
                          type="text"
                          maxLength={250}
                          value={references}
                          onChange={(e) => {
                            setReferences(e.target.value);
                            if (formError) setFormError(null);
                          }}
                          placeholder="Ej. Entre Córdoba y Santiago del Estero, portón negro"
                          className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                        />
                      </div>
                    </div>
                  )}

                  {/* Order Breakdown Summary */}
                  <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3 text-xs text-[#6E655F] flex flex-col gap-1">
                    <span className="font-semibold text-[#171412]">
                      Resumen del pedido
                    </span>
                    {evalResult.lines.map((ev) => (
                      <div
                        key={ev.key}
                        className="flex items-center justify-between gap-2 tabular-nums"
                      >
                        <span className="truncate">
                          {ev.qty} × {ev.isCombo ? `[Combo] ${ev.nombre}` : ev.nombre}
                          {!ev.isCombo && ev.variantLabel ? ` (${ev.variantLabel})` : ""}
                          {!ev.isCombo && ev.discountAmount > 0 && ev.promoName
                            ? ` · ${ev.promoName}`
                            : ""}
                        </span>
                        <span className="font-mono font-medium text-[#171412] shrink-0">
                          {formatARS(ev.lineTotal)}
                        </span>
                      </div>
                    ))}
                    <div className="pt-1.5 mt-1 border-t border-[#E6DFD5] flex flex-col gap-1 tabular-nums">
                      {promoSavings > 0 && (
                        <div className="flex items-center justify-between text-[#1E6B43] font-semibold">
                          <span>Ahorro en promociones</span>
                          <span className="font-mono">−{formatARS(promoSavings)}</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between text-[#6E655F]">
                        <span>
                          Subtotal ({totalBottles}{" "}
                          {totalBottles === 1 ? "unidad" : "unidades"})
                        </span>
                        <span className="font-mono font-medium text-[#171412]">
                          {formatARS(totalAmount)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[#6E655F]">
                        <span>
                          {deliveryMode === "delivery"
                            ? `Envío (${hasShippingZones ? selectedZone?.name || "seleccioná zona" : "estándar"})`
                            : deliveryMode === "pickup"
                              ? "Retiro en local"
                              : "Envío / Retiro"}
                        </span>
                        <span className="font-mono font-medium text-[#171412]">
                          {deliveryMode === "pickup" ? (
                            "Gratis ($0)"
                          ) : deliveryMode === "delivery" ? (
                            hasShippingZones && !selectedZone ? (
                              hasFreeShipping ? (
                                <span className="text-[#1E6B43] font-semibold">
                                  Gratis ($0)
                                </span>
                              ) : (
                                "A definir"
                              )
                            ) : hasFreeShipping ? (
                              <>
                                {baseShippingCost > 0 && (
                                  <span className="line-through text-[#6E655F] mr-1.5">
                                    {formatARS(baseShippingCost)}
                                  </span>
                                )}
                                <span className="text-[#1E6B43] font-semibold">
                                  Gratis ($0)
                                </span>
                              </>
                            ) : shippingCost === 0 ? (
                              "Gratis ($0)"
                            ) : (
                              formatARS(shippingCost)
                            )
                          ) : (
                            "—"
                          )}
                        </span>
                      </div>
                      <div className="pt-1 border-t border-[#E6DFD5] flex items-center justify-between font-bold text-sm text-[#171412]">
                        <span>Total</span>
                        <span className={`font-mono ${themeStyles.text}`}>
                          {formatARS(grandTotal)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="sr-only" aria-hidden="true">
                    <label htmlFor="order-company-website">Sitio web</label>
                    <input
                      id="order-company-website"
                      name="company_website"
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      value={hpCompanyWebsite}
                      onChange={(e) => setHpCompanyWebsite(e.target.value)}
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="order-customer-name"
                      className="text-xs font-semibold text-[#171412]"
                    >
                      Tu nombre *
                    </label>
                    <input
                      id="order-customer-name"
                      type="text"
                      required
                      maxLength={80}
                      value={customerName}
                      onChange={(e) => {
                        setCustomerName(e.target.value);
                        if (formError) setFormError(null);
                      }}
                      placeholder="Ej. María Gómez"
                      className="w-full min-h-[46px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="order-customer-whatsapp"
                      className="text-xs font-semibold text-[#171412]"
                    >
                      Teléfono / WhatsApp de contacto *
                    </label>
                    <input
                      id="order-customer-whatsapp"
                      type="tel"
                      inputMode="tel"
                      required
                      maxLength={25}
                      value={customerWhatsApp}
                      onChange={(e) => {
                        setCustomerWhatsApp(e.target.value);
                        if (formError) setFormError(null);
                      }}
                      placeholder="Ej. 11 2345 6789"
                      className="w-full min-h-[46px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                    <p className="text-[11px] text-[#6E655F]">
                      Sin 0 ni 15 o con código de área argentino (ej. 11 2345 6789).
                    </p>
                  </div>

                  {formError && (
                    <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{formError}</span>
                    </div>
                  )}

                  {sendError && (
                    <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-3 text-xs font-medium text-[#B91C1C] flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{sendError}</span>
                    </div>
                  )}
                </div>

                <div className="px-5 py-4 border-t border-[#E6DFD5] bg-[#FAF8F5] flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={sendingOrder}
                    onClick={() => {
                      setShowCheckoutForm(false);
                      setFormError(null);
                      setSendError(null);
                    }}
                    className="min-h-[46px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8] disabled:opacity-50"
                  >
                    Volver
                  </button>

                  <button
                    type="submit"
                    disabled={sendingOrder}
                    className={`flex-1 min-h-[46px] px-5 rounded-xl ${themeStyles.btn} text-white text-sm font-semibold disabled:opacity-60 inline-flex items-center justify-center gap-2`}
                  >
                    {sendingOrder ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Enviando pedido...</span>
                      </>
                    ) : sendError ? (
                      <span>Reintentar envío</span>
                    ) : (
                      <span>Enviar pedido · {formatARS(grandTotal)}</span>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
