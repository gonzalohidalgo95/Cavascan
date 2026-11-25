import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowUp,
  CheckCircle2,
  MapPin,
  MessageCircle,
  Minus,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Trash2,
  Truck,
  Wine,
  X,
} from "lucide-react";
import {
  getAvailableArticleCategories,
  getWineVariantImage,
  type PublicCatalogItem,
  type PublicCatalogSummary,
  type WebOrderDeliveryMode,
  type WebOrderItem,
  type WineCategory,
  type WineVariant,
} from "../types/wine";
import {
  createPublicWebOrderInFirestore,
  DEFAULT_PUBLIC_CATALOG_ID,
  fetchPublicCatalog,
  subscribePublicCatalogHeader,
} from "../lib/firestoreStore";
import { formatARS, normalizeSearchText } from "../lib/storage";

const NTFY_TOPIC = "hermelinda-pedidos";
const OWNER_WHATSAPP_NUMBER = "+5492235246855";
const DEFAULT_STORE_NAME = "Hermelinda – Almacén de vinos";

export interface CartLineItem {
  key: string;
  item: PublicCatalogItem;
  variant?: WineVariant | null;
  unitPrice: number;
  quantity: number;
}

export function makeCartKey(itemId: string, variantId?: string): string {
  return variantId ? `${itemId}::${variantId}` : itemId;
}

export function parseCartKey(key: string): { itemId: string; variantId?: string } {
  const sepIdx = key.indexOf("::");
  if (sepIdx === -1) return { itemId: key };
  return {
    itemId: key.slice(0, sepIdx),
    variantId: key.slice(sepIdx + 2) || undefined,
  };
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

export function buildNtfyOrderBody(input: {
  customerName: string;
  whatsapp: string;
  deliveryMode: WebOrderDeliveryMode;
  shippingZoneName?: string;
  shippingCost: number;
  streetAddress?: string;
  floorApartment?: string;
  references?: string;
  lines: CartLineItem[];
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

  return [
    `Cliente: ${input.customerName.trim()}`,
    `WhatsApp: ${input.whatsapp.trim()}`,
    ...modalityLines,
    "",
    "Detalle:",
    ...buildOrderDetailLines(input.lines),
    "",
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
  lines: CartLineItem[];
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

  return [
    `Hola! Acabo de hacer un pedido en ${labelStore}.`,
    `Cliente: ${input.customerName.trim()}`,
    ...modalityLines,
    "",
    "Detalle:",
    ...buildOrderDetailLines(input.lines),
    "",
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

function PublicWineCard({
  item,
  cart,
  onSetQuantity,
  activeTypeFilter,
  activeVarietalFilter,
  searchQuery,
}: {
  item: PublicCatalogItem;
  cart: Record<string, number>;
  onSetQuantity: (cartKey: string, nextQty: number) => void;
  activeTypeFilter: "Todos" | WineCategory;
  activeVarietalFilter: string;
  searchQuery: string;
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
  const isParentOutOfStock = Boolean(item.outOfStock);
  const allVariantsOutOfStock =
    hasVariants && variants.every((v) => Boolean(v.outOfStock));
  const isActiveVariantOutOfStock = Boolean(activeVariant?.outOfStock);
  const isOutOfStock =
    isParentOutOfStock || allVariantsOutOfStock || isActiveVariantOutOfStock;
  const activeCartKey = makeCartKey(item.id, activeVariant?.id);
  const quantity = cart[activeCartKey] ?? 0;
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

  return (
    <article
      className={`rounded-2xl p-3.5 sm:p-4 flex gap-3.5 items-stretch shadow-[0_1px_2px_rgba(23,20,18,0.03)] border ${
        isOutOfStock
          ? "bg-[#FAF8F5]/80 border-[#E6DFD5]"
          : "bg-white border-[#E6DFD5]"
      }`}
    >
      {showImage && (
        <div
          className={`w-20 sm:w-24 aspect-[3/4] rounded-xl bg-[#FAF8F5] border border-[#E6DFD5]/80 overflow-hidden shrink-0 flex items-center justify-center self-center ${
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

      <div className="flex-1 min-w-0 flex flex-col justify-between gap-2.5">
        <div className="flex flex-col gap-1">
          <div className="flex items-start justify-between gap-2">
            <h2
              className={`font-editorial text-lg sm:text-xl font-semibold leading-snug break-words ${
                isOutOfStock ? "text-[#6E655F]" : "text-[#171412]"
              }`}
            >
              {item.nombre}
            </h2>
            {isOutOfStock && (
              <span className="shrink-0 mt-0.5 text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#92400E]">
                {isParentOutOfStock || allVariantsOutOfStock
                  ? "Sin stock"
                  : "Cepa sin stock"}
              </span>
            )}
          </div>

          {hasBodega && (
            <p className="text-xs font-medium text-[#6E655F] leading-snug">
              {item.bodega}
            </p>
          )}

          {(displayVarietal || displayCosecha) && (
            <p className="text-xs text-[#6E655F] leading-snug">
              {[displayVarietal, displayCosecha].filter(Boolean).join(" · ")}
              {activeVariant && activeVariant.tipo !== item.tipo
                ? ` · ${activeVariant.tipo}`
                : ""}
            </p>
          )}

          {/* Selectable subproducts / cepas */}
          {hasVariants && (
            <div className="pt-1.5 flex flex-col gap-1">
              <span className="text-[11px] font-medium text-[#6E655F]">
                Elegí cepa / variante:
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
                            ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                            : vQty > 0
                              ? "border-[#7A1C2E]/45 bg-[#7A1C2E]/[0.06] text-[#7A1C2E]"
                              : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] hover:border-[#7A1C2E]/55"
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
                              : "bg-[#7A1C2E] text-white"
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
              className={`font-mono text-base sm:text-lg font-bold tabular-nums ${
                isOutOfStock ? "text-[#6E655F] line-through decoration-1" : "text-[#7A1C2E]"
              }`}
            >
              {formatARS(effectivePrice)}
            </span>

            {isOutOfStock ? (
              <span className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-[#F2EEE8] text-xs font-semibold text-[#6E655F] inline-flex items-center">
                Sin stock
              </span>
            ) : (
              <div
                className={`inline-flex items-center rounded-xl border ${
                  quantity > 0
                    ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.04]"
                    : "border-[#E6DFD5] bg-[#FAF8F5]"
                }`}
              >
                <button
                  type="button"
                  disabled={quantity === 0}
                  onClick={() => onSetQuantity(activeCartKey, quantity - 1)}
                  aria-label={`Quitar una botella de ${item.nombre}${
                    activeVariant ? ` ${activeVariant.label}` : ""
                  }`}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center text-[#171412] disabled:opacity-35 hover:bg-black/5 rounded-l-xl transition-colors"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span
                  aria-label={`Cantidad de ${item.nombre}${
                    activeVariant ? ` ${activeVariant.label}` : ""
                  }`}
                  className={`min-w-[28px] text-center font-mono text-sm font-semibold tabular-nums ${
                    quantity > 0 ? "text-[#7A1C2E]" : "text-[#6E655F]"
                  }`}
                >
                  {quantity}
                </span>
                <button
                  type="button"
                  onClick={() => onSetQuantity(activeCartKey, quantity + 1)}
                  aria-label={`Agregar una botella de ${item.nombre}${
                    activeVariant ? ` ${activeVariant.label}` : ""
                  }`}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center text-[#7A1C2E] hover:bg-[#7A1C2E]/10 rounded-r-xl transition-colors"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {variantsInCartSummary.length > 0 && (
            <p className="text-[11px] font-medium text-[#7A1C2E] tabular-nums">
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
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"Todos" | WineCategory>("Todos");
  const [wineryFilter, setWineryFilter] = useState<string>("all");
  const [varietalFilter, setVarietalFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"default" | "price_asc" | "price_desc" | "name_asc">(
    "default"
  );
  const [showMobileExtraFilters, setShowMobileExtraFilters] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);

  const [cart, setCart] = useState<Record<string, number>>({});
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [showCheckoutForm, setShowCheckoutForm] = useState(false);

  const [customerName, setCustomerName] = useState("");
  const [customerWhatsApp, setCustomerWhatsApp] = useState("");
  const [deliveryMode, setDeliveryMode] = useState<WebOrderDeliveryMode | null>(null);
  const [selectedZoneId, setSelectedZoneId] = useState("");
  const [streetAddress, setStreetAddress] = useState("");
  const [floorApartment, setFloorApartment] = useState("");
  const [references, setReferences] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [sendingOrder, setSendingOrder] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const [submittedConfirmation, setSubmittedConfirmation] = useState<{
    customerName: string;
    waHref: string;
    deliveryMode: WebOrderDeliveryMode;
    shippingZoneName?: string;
    totalAmount: number;
  } | null>(null);

  const activeStoreName = catalog?.storeName?.trim() || DEFAULT_STORE_NAME;
  const activeNtfyTopic = catalog?.ntfyTopic?.trim() || NTFY_TOPIC;
  const activeWhatsAppNumber = catalog?.whatsappNumber?.trim() || OWNER_WHATSAPP_NUMBER;
  const shippingZones = useMemo(
    () => catalog?.shippingZones ?? [],
    [catalog?.shippingZones]
  );

  useEffect(() => {
    document.title = `${activeStoreName} | Catálogo`;
  }, [activeStoreName]);

  const loadCatalog = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchPublicCatalog(requestedCatalogId);
      setCatalog(data.catalog);
      setItems(data.items);
    } catch {
      setLoadError(
        "No pudimos cargar el catálogo en este momento. Verificá tu conexión e intentá nuevamente."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCatalog();
    const unsubHeader = subscribePublicCatalogHeader(requestedCatalogId, (liveHeader) => {
      if (liveHeader) {
        setCatalog(liveHeader);
      }
    });
    return () => {
      unsubHeader();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedCatalogId]);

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

  const catalogTypeTabs = useMemo<Array<"Todos" | WineCategory>>(
    () => ["Todos", ...getAvailableArticleCategories(items)],
    [items]
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { Todos: items.length };
    for (const tab of catalogTypeTabs) {
      if (tab !== "Todos") counts[tab] = 0;
    }
    for (const it of items) {
      const cats = new Set<WineCategory>([it.tipo]);
      if (Array.isArray(it.variants)) {
        for (const v of it.variants) cats.add(v.tipo);
      }
      for (const c of cats) {
        counts[c] = (counts[c] ?? 0) + 1;
      }
    }
    return counts;
  }, [catalogTypeTabs, items]);

  const filterOptions = useMemo(() => {
    const wineries = Array.from(
      new Set(items.map((w) => w.bodega.trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, "es"));
    const varietalSet = new Set<string>();
    for (const w of items) {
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
    return { wineries, varietals };
  }, [items]);

  const filteredItems = useMemo(() => {
    const normQuery = normalizeSearchText(search);
    const tokens = normQuery ? normQuery.split(" ").filter(Boolean) : [];

    const matched = items.filter((item) => {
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

      if (tokens.length > 0) {
        const variantsText = Array.isArray(item.variants)
          ? item.variants
              .map((v) => `${v.label} ${v.tipo} ${v.cosecha || ""}`)
              .join(" ")
          : "";
        const haystack = normalizeSearchText(
          `${item.nombre} ${item.bodega} ${item.varietal} ${variantsText}`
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
  }, [items, search, sortBy, typeFilter, varietalFilter, wineryFilter]);

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const cartLines = useMemo<CartLineItem[]>(() => {
    const lines: CartLineItem[] = [];
    for (const [key, qty] of Object.entries(cart)) {
      if (qty <= 0) continue;
      const { itemId, variantId } = parseCartKey(key);
      const found = itemMap.get(itemId);
      if (!found || found.outOfStock) continue;
      const variant = variantId
        ? found.variants?.find((v) => v.id === variantId) ?? null
        : null;
      if (variant?.outOfStock) continue;
      const unitPrice = getEffectiveVariantPrice(found, variant);
      lines.push({ key, item: found, variant, unitPrice, quantity: qty });
    }
    return lines;
  }, [cart, itemMap]);

  const totalBottles = useMemo(
    () => cartLines.reduce((acc, l) => acc + l.quantity, 0),
    [cartLines]
  );

  const totalAmount = useMemo(
    () => cartLines.reduce((acc, l) => acc + l.unitPrice * l.quantity, 0),
    [cartLines]
  );

  const selectedZone = useMemo(
    () =>
      deliveryMode === "delivery"
        ? shippingZones.find((z) => z.id === selectedZoneId) ?? null
        : null,
    [deliveryMode, selectedZoneId, shippingZones]
  );

  const shippingCost = deliveryMode === "delivery" && selectedZone ? selectedZone.cost : 0;
  const grandTotal = totalAmount + shippingCost;

  const setItemQuantity = (cartKey: string, nextQty: number) => {
    const { itemId, variantId } = parseCartKey(cartKey);
    const found = itemMap.get(itemId);
    const variant = variantId
      ? found?.variants?.find((v) => v.id === variantId) ?? null
      : null;
    if ((found?.outOfStock || variant?.outOfStock) && nextQty > 0) return;

    setCart((prev) => {
      const safe = Math.max(0, Math.round(nextQty));
      if (safe === 0) {
        if (!(cartKey in prev)) return prev;
        const copy = { ...prev };
        delete copy[cartKey];
        return copy;
      }
      return { ...prev, [cartKey]: safe };
    });
  };

  const hasActiveFilters =
    Boolean(search.trim()) ||
    typeFilter !== "Todos" ||
    wineryFilter !== "all" ||
    varietalFilter !== "all" ||
    sortBy !== "default";

  const resetFilters = () => {
    setSearch("");
    setTypeFilter("Todos");
    setWineryFilter("all");
    setVarietalFilter("all");
    setSortBy("default");
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSendError(null);

    if (cartLines.length === 0) {
      setFormError("Agregá al menos un producto antes de confirmar el pedido.");
      return;
    }

    if (!deliveryMode) {
      setFormError("Seleccioná la modalidad de entrega: Retiro en local o Envío a domicilio.");
      return;
    }

    if (deliveryMode === "delivery") {
      if (shippingZones.length === 0) {
        setFormError(
          "Todavía no hay zonas de envío configuradas. Elegí Retiro en local o consultanos por WhatsApp."
        );
        return;
      }
      if (!selectedZone) {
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

    const orderItems: WebOrderItem[] = cartLines.map(({ item, variant, unitPrice, quantity }) => ({
      wineId: item.id,
      variantId: variant?.id || "",
      nombre: item.nombre,
      variantLabel: variant
        ? [variant.label, variant.cosecha].filter(Boolean).join(" · ")
        : [item.varietal, item.cosecha].filter(Boolean).join(" · "),
      qty: quantity,
      unitPrice,
      lineTotal: unitPrice * quantity,
    }));

    const body = buildNtfyOrderBody({
      customerName: cleanName,
      whatsapp: cleanWa,
      deliveryMode,
      shippingZoneName: selectedZone?.name,
      shippingCost,
      streetAddress: streetAddress.trim(),
      floorApartment: floorApartment.trim(),
      references: references.trim(),
      lines: cartLines,
      totalBottles,
      subtotal: totalAmount,
      totalAmount: grandTotal,
    });

    const waMessage = buildWhatsAppOrderMessage({
      customerName: cleanName,
      deliveryMode,
      shippingZoneName: selectedZone?.name,
      shippingCost,
      streetAddress: streetAddress.trim(),
      floorApartment: floorApartment.trim(),
      references: references.trim(),
      lines: cartLines,
      totalBottles,
      subtotal: totalAmount,
      totalAmount: grandTotal,
      storeName: activeStoreName,
    });

    setSendingOrder(true);
    try {
      await createPublicWebOrderInFirestore({
        ownerId,
        catalogId: catalog?.catalogId || requestedCatalogId,
        storeName: activeStoreName,
        customerName: cleanName,
        customerPhone: cleanWa,
        deliveryMode,
        shippingZoneId: selectedZone?.id || "",
        shippingZoneName: selectedZone?.name || "",
        shippingCost,
        streetAddress: deliveryMode === "delivery" ? streetAddress.trim() : "",
        floorApartment: deliveryMode === "delivery" ? floorApartment.trim() : "",
        references: deliveryMode === "delivery" ? references.trim() : "",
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
              `Nuevo pedido (${deliveryMode === "delivery" ? selectedZone?.name || "Envío" : "Retiro"}) - ${cleanName}`
            ) || "Nuevo pedido",
          Priority: "high",
          Tags: deliveryMode === "delivery" ? "truck" : "wine_glass",
          "Content-Type": "text/plain; charset=utf-8",
        },
        body,
      }).catch(() => undefined);

      setCart({});
      setShowOrderModal(false);
      setShowCheckoutForm(false);
      setSubmittedConfirmation({
        customerName: cleanName,
        waHref: getWhatsAppHref(waMessage, activeWhatsAppNumber),
        deliveryMode,
        shippingZoneName: selectedZone?.name,
        totalAmount: grandTotal,
      });
    } catch {
      setSendError(
        "No pudimos registrar el pedido en este momento (error de conexión o del servidor). Tu pedido sigue guardado en el carrito para que puedas reintentar."
      );
    } finally {
      setSendingOrder(false);
    }
  };

  if (submittedConfirmation) {
    return (
      <div className="min-h-screen flex flex-col bg-[#FAF8F5] text-[#171412]">
        <header className="sticky top-0 z-30 bg-[#FAF8F5]/95 backdrop-blur-md border-b border-[#E6DFD5]">
          <div className="max-w-4xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
            <h1 className="font-editorial text-2xl sm:text-3xl font-bold tracking-tight text-[#7A1C2E]">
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
                  ? `Envío a domicilio (${submittedConfirmation.shippingZoneName || "Zona"}) · Total ${formatARS(submittedConfirmation.totalAmount)}`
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
        <div className="max-w-5xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-editorial text-2xl sm:text-3xl font-bold tracking-tight text-[#7A1C2E] leading-tight">
              {activeStoreName}
            </h1>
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
              className="min-h-[40px] px-3 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-1.5 shrink-0 tabular-nums"
            >
              <ShoppingBag className="w-4 h-4" />
              <span>{totalBottles}</span>
            </button>
          )}
        </div>
      </header>

      <main
        className={`flex-1 max-w-5xl w-full mx-auto px-4 py-4 flex flex-col gap-4 ${
          totalBottles > 0 ? "pb-28" : "pb-10"
        }`}
      >
        {loading ? (
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 flex flex-col items-center justify-center gap-3 text-sm text-[#6E655F]">
            <RefreshCw className="w-5 h-5 animate-spin text-[#7A1C2E]" />
            <span>Cargando catálogo...</span>
          </div>
        ) : loadError ? (
          <div className="bg-white border border-[#FECACA] rounded-2xl p-6 flex flex-col items-center text-center gap-3">
            <AlertCircle className="w-6 h-6 text-[#B91C1C]" />
            <p className="text-sm text-[#171412] font-medium">{loadError}</p>
            <button
              type="button"
              onClick={() => void loadCatalog()}
              className="min-h-[44px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F]"
            >
              Reintentar
            </button>
          </div>
        ) : !catalog || items.length === 0 ? (
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 flex flex-col items-center text-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center">
              <Wine className="w-6 h-6" />
            </div>
            <h2 className="font-editorial text-2xl font-semibold text-[#171412]">
              Catálogo en preparación
            </h2>
            <p className="text-sm text-[#6E655F] max-w-md">
              Todavía no hay vinos publicados en este catálogo. Volvé a consultarlo en unos minutos.
            </p>
          </div>
        ) : (
          <>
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
                  aria-label="Buscar por nombre, bodega o variedad"
                  placeholder="Buscar por nombre de vino, bodega o variedad..."
                  className="w-full min-h-[44px] pl-10 pr-10 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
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
                          ? "bg-[#7A1C2E] text-white"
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
                      wineryFilter !== "all" || varietalFilter !== "all"
                        ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.06] text-[#7A1C2E]"
                        : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412]"
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>
                      Bodega / Variedad
                      {wineryFilter !== "all" || varietalFilter !== "all" ? " •" : ""}
                    </span>
                  </button>

                  <span className="text-xs text-[#6E655F] tabular-nums">
                    {filteredItems.length === items.length
                      ? `${items.length} ${items.length === 1 ? "vino" : "vinos"}`
                      : `${filteredItems.length} de ${items.length} vinos`}
                  </span>

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="text-xs font-semibold text-[#7A1C2E] hover:underline"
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
                  aria-label="Ordenar vinos"
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                >
                  <option value="default">Orden destacado</option>
                  <option value="price_asc">Menor precio</option>
                  <option value="price_desc">Mayor precio</option>
                  <option value="name_asc">Nombre A–Z</option>
                </select>
              </div>

              {/* Dropdowns: Bodega y Variedad (always visible on sm+, toggleable on mobile) */}
              <div
                className={`${
                  showMobileExtraFilters ? "grid" : "hidden sm:grid"
                } grid-cols-1 sm:grid-cols-2 gap-2.5 pt-0.5`}
              >
                <select
                  value={wineryFilter}
                  onChange={(e) => setWineryFilter(e.target.value)}
                  aria-label="Filtrar por bodega"
                  className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                >
                  <option value="all">Todas las bodegas</option>
                  {filterOptions.wineries.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>

                <select
                  value={varietalFilter}
                  onChange={(e) => setVarietalFilter(e.target.value)}
                  aria-label="Filtrar por variedad"
                  className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                >
                  <option value="all">Todas las variedades</option>
                  {filterOptions.varietals.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            </section>

            {/* Wine Grid */}
            {filteredItems.length === 0 ? (
              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 flex flex-col items-center text-center gap-3">
                <p className="text-sm font-medium text-[#171412]">
                  No encontramos vinos con esos filtros.
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#7A1C2E] hover:bg-[#F2EEE8]"
                  >
                    Limpiar filtros
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {filteredItems.map((item) => (
                  <PublicWineCard
                    key={item.id}
                    item={item}
                    cart={cart}
                    onSetQuantity={setItemQuantity}
                    activeTypeFilter={typeFilter}
                    activeVarietalFilter={varietalFilter}
                    searchQuery={search}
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
          className={`fixed right-4 z-30 min-h-[42px] px-3 rounded-full bg-white/95 border border-[#E6DFD5] shadow-md text-xs font-semibold text-[#7A1C2E] hover:bg-[#FAF8F5] inline-flex items-center gap-1 transition-all ${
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
                {totalBottles} {totalBottles === 1 ? "botella" : "botellas"}
              </span>
              <span className="font-mono text-lg font-bold text-[#171412] tabular-nums">
                {formatARS(totalAmount)}
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                setShowCheckoutForm(false);
                setFormError(null);
                setSendError(null);
                setShowOrderModal(true);
              }}
              className="min-h-[46px] px-5 rounded-xl bg-[#7A1C2E] text-white text-sm font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-2 shrink-0"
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
                  {totalBottles} {totalBottles === 1 ? "botella" : "botellas"} ·{" "}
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

            {cartLines.length === 0 ? (
              <div className="p-8 text-center flex flex-col items-center gap-3">
                <p className="text-sm text-[#6E655F]">Tu pedido está vacío.</p>
                <button
                  type="button"
                  onClick={() => setShowOrderModal(false)}
                  className="min-h-[44px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold"
                >
                  Seguir eligiendo vinos
                </button>
              </div>
            ) : !showCheckoutForm ? (
              <>
                <div className="p-4 sm:p-5 overflow-y-auto flex flex-col gap-3">
                  {cartLines.map(({ key, item, variant, unitPrice, quantity }) => {
                    const lineLabel = variant
                      ? `${item.nombre} · ${variant.label}`
                      : item.nombre;
                    const lineVarietal = variant ? variant.label : item.varietal;
                    const lineCosecha = (variant?.cosecha || item.cosecha || "").trim();
                    return (
                      <div
                        key={key}
                        className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex flex-col gap-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="font-editorial text-base font-semibold text-[#171412] leading-snug">
                              {lineLabel}
                            </p>
                            {(item.bodega || lineVarietal || lineCosecha) && (
                              <p className="text-xs text-[#6E655F]">
                                {[item.bodega, lineVarietal, lineCosecha]
                                  .map((s) => s.trim())
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            )}
                            <p className="text-xs font-mono text-[#6E655F] tabular-nums mt-0.5">
                              Precio unitario: {formatARS(unitPrice)}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => setItemQuantity(key, 0)}
                            aria-label={`Quitar ${lineLabel} del pedido`}
                            className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#B91C1C] hover:bg-[#FEF2F2]"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#E6DFD5]/70">
                          <div className="inline-flex items-center rounded-xl border border-[#E6DFD5] bg-white">
                            <button
                              type="button"
                              onClick={() => setItemQuantity(key, quantity - 1)}
                              aria-label={`Restar una botella de ${lineLabel}`}
                              className="min-h-[38px] min-w-[38px] flex items-center justify-center text-[#171412] hover:bg-[#FAF8F5] rounded-l-xl"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="min-w-[28px] text-center font-mono text-sm font-semibold tabular-nums">
                              {quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => setItemQuantity(key, quantity + 1)}
                              aria-label={`Sumar una botella de ${lineLabel}`}
                              className="min-h-[38px] min-w-[38px] flex items-center justify-center text-[#7A1C2E] hover:bg-[#7A1C2E]/10 rounded-r-xl"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <span className="font-mono text-sm font-bold text-[#171412] tabular-nums">
                            {formatARS(unitPrice * quantity)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="px-5 py-4 border-t border-[#E6DFD5] bg-white flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-[#6E655F]">
                      Total ({totalBottles}{" "}
                      {totalBottles === 1 ? "botella" : "botellas"})
                    </span>
                    <span className="font-mono text-xl font-bold text-[#7A1C2E] tabular-nums">
                      {formatARS(totalAmount)}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setFormError(null);
                      setSendError(null);
                      setShowCheckoutForm(true);
                    }}
                    className="w-full min-h-[48px] px-5 rounded-xl bg-[#7A1C2E] text-white text-sm font-semibold hover:bg-[#9E2A3F] transition-colors"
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
                            ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.06] ring-1 ring-[#7A1C2E]/30"
                            : "border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#7A1C2E]/50"
                        }`}
                      >
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            deliveryMode === "pickup"
                              ? "bg-[#7A1C2E] text-white"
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
                            ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.06] ring-1 ring-[#7A1C2E]/30"
                            : "border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#7A1C2E]/50"
                        }`}
                      >
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            deliveryMode === "delivery"
                              ? "bg-[#7A1C2E] text-white"
                              : "bg-white border border-[#E6DFD5] text-[#6E655F]"
                          }`}
                        >
                          <Truck className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#171412]">
                            Envío a domicilio
                          </p>
                          <p className="text-[11px] text-[#6E655F]">
                            {selectedZone
                              ? selectedZone.cost === 0
                                ? `${selectedZone.name} · Gratis`
                                : `${selectedZone.name} · ${formatARS(selectedZone.cost)}`
                              : shippingZones.length > 0
                                ? "Elegí tu zona"
                                : "Consultar zonas"}
                          </p>
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* Delivery Address & Shipping Zone Form */}
                  {deliveryMode === "delivery" && (
                    <div className="rounded-xl border border-[#7A1C2E]/25 bg-[#FAF8F5] p-3.5 flex flex-col gap-3">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#7A1C2E]">
                        <MapPin className="w-3.5 h-3.5" />
                        <span>Datos para el envío a domicilio</span>
                      </div>

                      {shippingZones.length === 0 ? (
                        <div className="rounded-lg border border-[#F59E0B]/40 bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
                          Todavía no hay zonas de envío cargadas. Podés elegir &quot;Retiro en local&quot; o consultarnos por WhatsApp.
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
                                {zone.name} — {zone.cost === 0 ? "Gratis" : formatARS(zone.cost)}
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
                    {cartLines.map(({ key, item, variant, unitPrice, quantity }) => (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-2 tabular-nums"
                      >
                        <span className="truncate">
                          {quantity} × {item.nombre}
                          {variant ? ` (${variant.label})` : ""}
                        </span>
                        <span className="font-mono font-medium text-[#171412] shrink-0">
                          {formatARS(unitPrice * quantity)}
                        </span>
                      </div>
                    ))}
                    <div className="pt-1.5 mt-1 border-t border-[#E6DFD5] flex flex-col gap-1 tabular-nums">
                      <div className="flex items-center justify-between text-[#6E655F]">
                        <span>
                          Subtotal ({totalBottles}{" "}
                          {totalBottles === 1 ? "producto" : "productos"})
                        </span>
                        <span className="font-mono font-medium text-[#171412]">
                          {formatARS(totalAmount)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[#6E655F]">
                        <span>
                          {deliveryMode === "delivery"
                            ? `Envío (${selectedZone?.name || "seleccioná zona"})`
                            : deliveryMode === "pickup"
                              ? "Retiro en local"
                              : "Envío / Retiro"}
                        </span>
                        <span className="font-mono font-medium text-[#171412]">
                          {deliveryMode === "pickup"
                            ? "Gratis ($0)"
                            : deliveryMode === "delivery"
                              ? selectedZone
                                ? selectedZone.cost === 0
                                  ? "Gratis ($0)"
                                  : formatARS(shippingCost)
                                : "A definir"
                              : "—"}
                        </span>
                      </div>
                      <div className="pt-1 border-t border-[#E6DFD5] flex items-center justify-between font-bold text-sm text-[#171412]">
                        <span>Total</span>
                        <span className="font-mono text-[#7A1C2E]">
                          {formatARS(grandTotal)}
                        </span>
                      </div>
                    </div>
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
                    className="flex-1 min-h-[46px] px-5 rounded-xl bg-[#7A1C2E] text-white text-sm font-semibold hover:bg-[#9E2A3F] disabled:opacity-60 inline-flex items-center justify-center gap-2"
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
