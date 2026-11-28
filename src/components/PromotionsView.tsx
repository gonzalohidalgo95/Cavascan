import { useEffect, useMemo, useState } from "react";
import {
  Calendar,
  Check,
  Copy,
  Globe,
  Layers,
  Package,
  Pencil,
  Percent,
  Plus,
  RefreshCw,
  ScanBarcode,
  Search,
  Sparkles,
  Store,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type {
  PromotionBenefitMode,
  PromotionComboComponent,
  PromotionRule,
  PromotionTier,
  PromotionType,
} from "../types/promotions";
import {
  getAvailableArticleCategories,
  type WineItem,
} from "../types/wine";
import {
  formatPromoTierSummary,
  getComboStockAvailability,
  normalizeCategoryKey,
  normalizeWineryKey,
  type PromoStockEntry,
} from "../lib/promotionsEngine";
import { generateInternalSku } from "../lib/barcodeUtils";
import { formatARS, getDisplayImage } from "../lib/storage";

export interface PromoDraftRequest {
  nonce: number;
  type: PromotionType;
  wine?: WineItem;
}

interface PromotionsViewProps {
  wines: WineItem[];
  promotions: PromotionRule[];
  canUseCatalog: boolean;
  initialDraftRequest?: PromoDraftRequest | null;
  onConsumeDraftRequest?: () => void;
  onSavePromotion: (
    promo: Omit<PromotionRule, "id" | "ownerId" | "createdAt" | "updatedAt"> & {
      id?: string;
      ownerId?: string;
      createdAt?: string;
      updatedAt?: string;
    }
  ) => Promise<void>;
  onDeletePromotion: (promoId: string) => Promise<void>;
  onSyncPromotionsToCatalog: () => Promise<{ synced: number }>;
}

function fileToPromoDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.onload = () => {
      const src = typeof reader.result === "string" ? reader.result : "";
      if (!src) {
        reject(new Error("Archivo de imagen vacío."));
        return;
      }
      const img = new Image();
      img.onerror = () => resolve(src);
      img.onload = () => {
        const maxSide = 520;
        const ratio = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.8));
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

function getPromoTypeLabel(type: PromotionType): string {
  if (type === "combo") return "Combo";
  if (type === "product_qty") return "Escala por Producto";
  if (type === "winery_qty") return "Escala por Bodega / Marca";
  return "Escala Mixta";
}

interface PromoFormState {
  id?: string;
  createdAt?: string;
  name: string;
  description: string;
  type: PromotionType;
  active: boolean;
  applyInPos: boolean;
  applyInCatalog: boolean;
  startsAt: string;
  endsAt: string;
  comboBarcode: string;
  comboPrice: string;
  imageDataUrl: string;
  imageUrl: string;
  comboComponents: PromotionComboComponent[];
  targetWineIds: string[];
  targetWineries: string[];
  targetCategories: string[];
  tiers: PromotionTier[];
}

function buildEmptyForm(type: PromotionType, canUseCatalog: boolean): PromoFormState {
  return {
    name: "",
    description: "",
    type,
    active: true,
    applyInPos: true,
    applyInCatalog: canUseCatalog,
    startsAt: "",
    endsAt: "",
    comboBarcode: "",
    comboPrice: "",
    imageDataUrl: "",
    imageUrl: "",
    comboComponents: [],
    targetWineIds: [],
    targetWineries: [],
    targetCategories: [],
    tiers:
      type === "combo"
        ? []
        : [{ minQty: 2, benefitMode: "percent", value: 10 }],
  };
}

export default function PromotionsView({
  wines,
  promotions,
  canUseCatalog,
  initialDraftRequest,
  onConsumeDraftRequest,
  onSavePromotion,
  onDeletePromotion,
  onSyncPromotionsToCatalog,
}: PromotionsViewProps) {
  const [typeFilter, setTypeFilter] = useState<"all" | PromotionType>("all");
  const [channelFilter, setChannelFilter] = useState<"all" | "pos" | "catalog">("all");
  const [search, setSearch] = useState("");
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<PromoFormState>(() =>
    buildEmptyForm("combo", canUseCatalog)
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Modal internal search inputs & mixed-scale selector tab
  const [componentSearch, setComponentSearch] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [winerySearch, setWinerySearch] = useState("");
  const [categorySearch, setCategorySearch] = useState("");
  const [mixSelectorTab, setMixSelectorTab] = useState<
    "categories" | "products" | "wineries"
  >("categories");

  const winesById = useMemo(
    () => new Map(wines.map((w) => [w.id, w])),
    [wines]
  );

  const stockMap = useMemo(() => {
    const map = new Map<string, PromoStockEntry>();
    for (const w of wines) {
      map.set(w.id, {
        nombre: w.nombre,
        stock: Math.max(0, Math.round(Number(w.cantidad) || 0)),
        outOfStock: Boolean(w.outOfStock) || w.cantidad <= 0,
        variants: w.variants,
      });
    }
    return map;
  }, [wines]);

  const distinctWineries = useMemo(() => {
    const grouped = new Map<string, { display: string; count: number }>();
    for (const w of wines) {
      const raw = (w.bodega || "").trim();
      if (!raw) continue;
      const key = normalizeWineryKey(raw);
      const prev = grouped.get(key);
      if (!prev) {
        grouped.set(key, { display: raw, count: 1 });
      } else {
        grouped.set(key, { display: prev.display, count: prev.count + 1 });
      }
    }
    return Array.from(grouped.values()).sort((a, b) =>
      a.display.localeCompare(b.display, "es")
    );
  }, [wines]);

  const distinctCategories = useMemo(() => {
    const grouped = new Map<string, { display: string; count: number }>();
    for (const cat of getAvailableArticleCategories(wines)) {
      const clean = cat.trim();
      if (!clean) continue;
      const key = normalizeCategoryKey(clean);
      if (!grouped.has(key)) {
        grouped.set(key, { display: clean, count: 0 });
      }
    }
    for (const w of wines) {
      const raw = (w.tipo || "").trim();
      if (!raw) continue;
      const key = normalizeCategoryKey(raw);
      const prev = grouped.get(key);
      if (!prev) {
        grouped.set(key, { display: raw, count: 1 });
      } else {
        grouped.set(key, { display: prev.display, count: prev.count + 1 });
      }
    }
    return Array.from(grouped.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.display.localeCompare(b.display, "es");
    });
  }, [wines]);

  const matchedMixWineCount = useMemo(() => {
    if (form.type !== "category_qty") return 0;
    const catKeys = new Set(form.targetCategories.map((c) => normalizeCategoryKey(c)));
    const wineryKeys = new Set(form.targetWineries.map((w) => normalizeWineryKey(w)));
    const prodIds = new Set(form.targetWineIds);
    let count = 0;
    for (const w of wines) {
      if (
        prodIds.has(w.id) ||
        (w.bodega && wineryKeys.has(normalizeWineryKey(w.bodega))) ||
        (w.tipo && catKeys.has(normalizeCategoryKey(w.tipo)))
      ) {
        count++;
      }
    }
    return count;
  }, [form.targetCategories, form.targetWineIds, form.targetWineries, form.type, wines]);

  // Handle cross-navigation draft creation from Articles / WineDetailModal
  useEffect(() => {
    if (!initialDraftRequest) return;
    const base = buildEmptyForm(initialDraftRequest.type, canUseCatalog);
    const w = initialDraftRequest.wine;
    if (w) {
      if (initialDraftRequest.type === "combo") {
        const compImg = getDisplayImage(w);
        base.name = `Combo ${w.nombre}`;
        base.comboComponents = [
          {
            wineId: w.id,
            variantId: "",
            nombre: w.nombre,
            variantLabel: "",
            qty: 1,
          },
        ];
        if (compImg.startsWith("data:image/")) {
          base.imageDataUrl = compImg;
        } else if (compImg.startsWith("http")) {
          base.imageUrl = compImg;
        }
      } else if (initialDraftRequest.type === "product_qty") {
        base.name = `Promo ${w.nombre}`;
        base.targetWineIds = [w.id];
      } else if (initialDraftRequest.type === "winery_qty") {
        const bodegaName = (w.bodega || "").trim();
        base.name = bodegaName ? `Promo Bodega ${bodegaName}` : "Promo por Bodega";
        if (bodegaName) {
          base.targetWineries = [bodegaName];
        }
      } else if (initialDraftRequest.type === "category_qty") {
        const catName = (w.tipo || "").trim();
        base.name = catName ? `Escala Mixta ${catName}` : "Escala Mixta";
        if (catName) {
          base.targetCategories = [catName];
        }
      }
    }
    setForm(base);
    setFormError(null);
    setComponentSearch("");
    setProductSearch("");
    setWinerySearch("");
    setCategorySearch("");
    setMixSelectorTab("categories");
    setModalOpen(true);
    onConsumeDraftRequest?.();
  }, [canUseCatalog, initialDraftRequest, onConsumeDraftRequest]);

  const counts = useMemo(() => {
    let combo = 0;
    let product = 0;
    let winery = 0;
    let category = 0;
    let activeCount = 0;
    for (const p of promotions) {
      if (p.active) activeCount++;
      if (p.type === "combo") combo++;
      else if (p.type === "product_qty") product++;
      else if (p.type === "winery_qty") winery++;
      else if (p.type === "category_qty") category++;
    }
    return {
      total: promotions.length,
      activeCount,
      combo,
      product,
      winery,
      category,
    };
  }, [promotions]);

  const filteredPromotions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return promotions.filter((p) => {
      if (typeFilter !== "all" && p.type !== typeFilter) return false;
      if (channelFilter === "pos" && !p.applyInPos) return false;
      if (channelFilter === "catalog" && !p.applyInCatalog) return false;
      if (!q) return true;
      const compMatch = p.comboComponents.some((c) =>
        `${c.nombre} ${c.variantLabel}`.toLowerCase().includes(q)
      );
      const wineryMatch = p.targetWineries.some((w) =>
        w.toLowerCase().includes(q)
      );
      const categoryMatch = (p.targetCategories ?? []).some((c) =>
        c.toLowerCase().includes(q)
      );
      const prodMatch = p.targetWineIds.some((id) =>
        (winesById.get(id)?.nombre || "").toLowerCase().includes(q)
      );
      return (
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.comboBarcode.toLowerCase().includes(q) ||
        compMatch ||
        wineryMatch ||
        categoryMatch ||
        prodMatch
      );
    });
  }, [channelFilter, promotions, search, typeFilter, winesById]);

  const openCreateModal = (type: PromotionType) => {
    setForm(buildEmptyForm(type, canUseCatalog));
    setFormError(null);
    setComponentSearch("");
    setProductSearch("");
    setWinerySearch("");
    setCategorySearch("");
    setMixSelectorTab("categories");
    setModalOpen(true);
  };

  const openEditModal = (promo: PromotionRule) => {
    setForm({
      id: promo.id,
      createdAt: promo.createdAt,
      name: promo.name,
      description: promo.description,
      type: promo.type,
      active: promo.active,
      applyInPos: promo.applyInPos,
      applyInCatalog: promo.applyInCatalog,
      startsAt: promo.startsAt,
      endsAt: promo.endsAt,
      comboBarcode: promo.comboBarcode,
      comboPrice: promo.comboPrice > 0 ? String(promo.comboPrice) : "",
      imageDataUrl: promo.imageDataUrl,
      imageUrl: promo.imageUrl,
      comboComponents: promo.comboComponents.map((c) => ({ ...c })),
      targetWineIds: [...promo.targetWineIds],
      targetWineries: [...promo.targetWineries],
      targetCategories: [...(promo.targetCategories ?? [])],
      tiers:
        promo.tiers.length > 0
          ? promo.tiers.map((t) => ({ ...t }))
          : [{ minQty: 2, benefitMode: "percent", value: 10 }],
    });
    setFormError(null);
    setComponentSearch("");
    setProductSearch("");
    setWinerySearch("");
    setCategorySearch("");
    setMixSelectorTab(
      (promo.targetCategories ?? []).length > 0
        ? "categories"
        : promo.targetWineIds.length > 0
          ? "products"
          : promo.targetWineries.length > 0
            ? "wineries"
            : "categories"
    );
    setModalOpen(true);
  };

  const openDuplicateModal = (promo: PromotionRule) => {
    setForm({
      name: `${promo.name} (copia)`,
      description: promo.description,
      type: promo.type,
      active: true,
      applyInPos: promo.applyInPos,
      applyInCatalog: promo.applyInCatalog,
      startsAt: promo.startsAt,
      endsAt: promo.endsAt,
      comboBarcode: "",
      comboPrice: promo.comboPrice > 0 ? String(promo.comboPrice) : "",
      imageDataUrl: promo.imageDataUrl,
      imageUrl: promo.imageUrl,
      comboComponents: promo.comboComponents.map((c) => ({ ...c })),
      targetWineIds: [...promo.targetWineIds],
      targetWineries: [...promo.targetWineries],
      targetCategories: [...(promo.targetCategories ?? [])],
      tiers:
        promo.tiers.length > 0
          ? promo.tiers.map((t) => ({ ...t }))
          : [{ minQty: 2, benefitMode: "percent", value: 10 }],
    });
    setFormError(null);
    setComponentSearch("");
    setProductSearch("");
    setWinerySearch("");
    setCategorySearch("");
    setMixSelectorTab(
      (promo.targetCategories ?? []).length > 0
        ? "categories"
        : promo.targetWineIds.length > 0
          ? "products"
          : promo.targetWineries.length > 0
            ? "wineries"
            : "categories"
    );
    setModalOpen(true);
  };

  const handleToggleActive = async (promo: PromotionRule) => {
    setTogglingId(promo.id);
    try {
      await onSavePromotion({
        ...promo,
        active: !promo.active,
      });
    } catch (err) {
      setStatusNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "No se pudo actualizar el estado.",
      });
    } finally {
      setTogglingId(null);
    }
  };

  const handleSyncCatalog = async () => {
    if (!canUseCatalog) return;
    setSyncingCatalog(true);
    setStatusNotice(null);
    try {
      const res = await onSyncPromotionsToCatalog();
      setStatusNotice({
        kind: "ok",
        text:
          res.synced === 0
            ? "Catálogo Web sincronizado (sin promociones web activas o sin catálogo publicado aún)."
            : `${res.synced} ${
                res.synced === 1 ? "promoción publicada" : "promociones publicadas"
              } en el Catálogo Web.`,
      });
    } catch (err) {
      setStatusNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "Error al sincronizar con Catálogo Web.",
      });
    } finally {
      setSyncingCatalog(false);
    }
  };

  // Combo pricing calculation inside modal
  const comboStats = useMemo(() => {
    if (form.type !== "combo") {
      return { regularSum: 0, comboPriceNum: 0, savings: 0, savingsPct: 0, availableCombos: 0 };
    }
    let regularSum = 0;
    for (const comp of form.comboComponents) {
      const w = winesById.get(comp.wineId);
      if (!w) continue;
      let unitP = Number(w.precio ?? 0) || 0;
      if (comp.variantId && Array.isArray(w.variants)) {
        const v = w.variants.find((item) => item.id === comp.variantId);
        if (v && typeof v.precio === "number" && Number.isFinite(v.precio)) {
          unitP = v.precio;
        }
      }
      regularSum += unitP * Math.max(1, comp.qty);
    }
    const comboPriceNum = Math.max(0, Math.round(Number(form.comboPrice) || 0));
    const savings = Math.max(0, regularSum - comboPriceNum);
    const savingsPct =
      regularSum > 0 ? Math.round((savings / regularSum) * 1000) / 10 : 0;
    const avail = getComboStockAvailability(form.comboComponents, stockMap);
    return {
      regularSum,
      comboPriceNum,
      savings,
      savingsPct,
      availableCombos: avail.availableCombos,
      outOfStock: avail.outOfStock,
      limitingComponentName: avail.limitingComponentName,
    };
  }, [form.comboComponents, form.comboPrice, form.type, stockMap, winesById]);

  const modalComponentCandidates = useMemo(() => {
    const q = componentSearch.trim().toLowerCase();
    const list = wines.filter((w) => {
      if (!q) return true;
      return (
        w.nombre.toLowerCase().includes(q) ||
        w.bodega.toLowerCase().includes(q) ||
        (w.codigoBarra || "").toLowerCase().includes(q)
      );
    });
    return list.slice(0, 30);
  }, [componentSearch, wines]);

  const modalProductCandidates = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const list = wines.filter((w) => {
      if (!q) return true;
      return (
        w.nombre.toLowerCase().includes(q) ||
        w.bodega.toLowerCase().includes(q) ||
        (w.codigoBarra || "").toLowerCase().includes(q)
      );
    });
    return list.slice(0, 40);
  }, [productSearch, wines]);

  const modalWineryCandidates = useMemo(() => {
    const q = winerySearch.trim().toLowerCase();
    return distinctWineries.filter((w) =>
      !q ? true : w.display.toLowerCase().includes(q)
    );
  }, [distinctWineries, winerySearch]);

  const modalCategoryCandidates = useMemo(() => {
    const q = categorySearch.trim().toLowerCase();
    return distinctCategories.filter((c) =>
      !q ? true : c.display.toLowerCase().includes(q)
    );
  }, [categorySearch, distinctCategories]);

  const addComboComponent = (w: WineItem) => {
    setForm((prev) => {
      const existingIdx = prev.comboComponents.findIndex(
        (c) => c.wineId === w.id && !c.variantId
      );
      if (existingIdx >= 0) {
        const next = prev.comboComponents.map((c, idx) =>
          idx === existingIdx ? { ...c, qty: c.qty + 1 } : c
        );
        return { ...prev, comboComponents: next };
      }
      const nextComps: PromotionComboComponent[] = [
        ...prev.comboComponents,
        {
          wineId: w.id,
          variantId: "",
          nombre: w.nombre,
          variantLabel: "",
          qty: 1,
        },
      ];
      let nextImage = prev.imageDataUrl;
      let nextImageUrl = prev.imageUrl;
      if (!nextImage && !nextImageUrl) {
        const disp = getDisplayImage(w);
        if (disp.startsWith("data:image/")) nextImage = disp;
        else if (disp.startsWith("http")) nextImageUrl = disp;
      }
      return {
        ...prev,
        comboComponents: nextComps,
        imageDataUrl: nextImage,
        imageUrl: nextImageUrl,
      };
    });
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanName = form.name.trim();
    if (!cleanName) {
      setFormError("Ingresá un nombre para la promoción o combo.");
      return;
    }
    if (!form.applyInPos && !form.applyInCatalog) {
      setFormError("Seleccioná al menos un canal (Caja POS o Catálogo Web).");
      return;
    }
    if (form.startsAt && form.endsAt && form.endsAt < form.startsAt) {
      setFormError("La fecha de fin no puede ser anterior a la fecha de inicio.");
      return;
    }

    if (form.type === "combo") {
      if (form.comboComponents.length === 0) {
        setFormError("Agregá al menos 1 producto componente al combo.");
        return;
      }
      const priceNum = Number(form.comboPrice);
      if (!Number.isFinite(priceNum) || priceNum <= 0) {
        setFormError("Ingresá un precio promocional válido para el combo mayor a $0.");
        return;
      }
    } else if (form.type === "product_qty") {
      if (form.targetWineIds.length === 0) {
        setFormError("Seleccioná al menos 1 producto para esta regla de descuento.");
        return;
      }
    } else if (form.type === "winery_qty") {
      if (form.targetWineries.length === 0) {
        setFormError("Seleccioná al menos 1 bodega o marca para aplicar la escala.");
        return;
      }
    } else if (form.type === "category_qty") {
      if (
        form.targetCategories.length === 0 &&
        form.targetWineIds.length === 0 &&
        form.targetWineries.length === 0
      ) {
        setFormError(
          "Seleccioná al menos 1 categoría, producto individual o bodega para la escala mixta."
        );
        return;
      }
    }

    if (form.type !== "combo") {
      if (form.tiers.length === 0) {
        setFormError("Definí al menos 1 escala de cantidad y beneficio.");
        return;
      }
      for (const t of form.tiers) {
        if (!Number.isFinite(t.minQty) || t.minQty < 2) {
          setFormError("La cantidad mínima por escala debe ser 2 o más unidades.");
          return;
        }
        if (t.benefitMode === "percent" && (t.value <= 0 || t.value > 100)) {
          setFormError("El porcentaje de descuento debe estar entre 1% y 100%.");
          return;
        }
        if (t.benefitMode === "fixed_unit_price" && t.value <= 0) {
          setFormError("El valor promocional por unidad debe ser mayor a $0.");
          return;
        }
      }
    }

    setSaving(true);
    try {
      await onSavePromotion({
        id: form.id,
        createdAt: form.createdAt,
        name: cleanName,
        description: form.description.trim(),
        type: form.type,
        active: form.active,
        applyInPos: form.applyInPos,
        applyInCatalog: canUseCatalog ? form.applyInCatalog : false,
        startsAt: form.startsAt.trim(),
        endsAt: form.endsAt.trim(),
        comboBarcode: form.type === "combo" ? form.comboBarcode.trim() : "",
        comboPrice:
          form.type === "combo"
            ? Math.max(0, Math.round(Number(form.comboPrice) || 0))
            : 0,
        imageDataUrl: form.imageDataUrl,
        imageUrl: form.imageUrl,
        comboComponents: form.type === "combo" ? form.comboComponents : [],
        targetWineIds:
          form.type === "product_qty" || form.type === "category_qty"
            ? form.targetWineIds
            : [],
        targetWineries:
          form.type === "winery_qty" || form.type === "category_qty"
            ? form.targetWineries
            : [],
        targetCategories: form.type === "category_qty" ? form.targetCategories : [],
        tiers: form.type === "combo" ? [] : form.tiers,
      });
      setModalOpen(false);
      setStatusNotice({
        kind: "ok",
        text: form.id
          ? `Promoción «${cleanName}» actualizada.`
          : `Promoción «${cleanName}» creada correctamente.`,
      });
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "No se pudo guardar la promoción."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#171412]">
            Promociones y Combos
          </h1>
          <p className="text-xs sm:text-sm text-[#6E655F]">
            Combos con descuento de stock y escalas por producto, bodega o categoría combinables en Caja POS y Catálogo Web.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canUseCatalog && (
            <button
              type="button"
              onClick={handleSyncCatalog}
              disabled={syncingCatalog}
              className="px-3 py-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-[#7A1C2E] ${
                  syncingCatalog ? "animate-spin" : ""
                }`}
              />
              {syncingCatalog ? "Sincronizando..." : "Sincronizar Catálogo Web"}
            </button>
          )}
          <button
            type="button"
            onClick={() => openCreateModal("winery_qty")}
            className="px-3 py-2 rounded-xl border border-[#7A1C2E]/30 bg-[#7A1C2E]/5 hover:bg-[#7A1C2E]/10 text-[#7A1C2E] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Percent className="w-3.5 h-3.5" />
            + Escala / Descuento
          </button>
          <button
            type="button"
            onClick={() => openCreateModal("combo")}
            className="px-3.5 py-2 rounded-xl bg-[#7A1C2E] hover:bg-[#621524] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shadow-sm"
          >
            <Plus className="w-4 h-4" />
            Nuevo Combo
          </button>
        </div>
      </div>

      {statusNotice && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            statusNotice.kind === "ok"
              ? "bg-[#EAF5EE] border-[#B7DEC7] text-[#1E6B43]"
              : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
          }`}
        >
          <span>{statusNotice.text}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="p-0.5 rounded hover:bg-black/5"
            aria-label="Cerrar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Summary & Filters */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F2EEE8] rounded-xl">
            {(
              [
                { key: "all", label: `Todas (${counts.total})` },
                { key: "combo", label: `Combos (${counts.combo})` },
                { key: "product_qty", label: `Por Producto (${counts.product})` },
                { key: "winery_qty", label: `Escala Bodega (${counts.winery})` },
                { key: "category_qty", label: `Escala Mixta (${counts.category})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setTypeFilter(tab.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  typeFilter === tab.key
                    ? "bg-white text-[#171412] shadow-sm"
                    : "text-[#6E655F] hover:text-[#171412]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl">
              {(
                [
                  { key: "all", label: "Todos" },
                  { key: "pos", label: "POS" },
                  { key: "catalog", label: "Catálogo" },
                ] as const
              ).map((ch) => (
                <button
                  key={ch.key}
                  type="button"
                  onClick={() => setChannelFilter(ch.key)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                    channelFilter === ch.key
                      ? "bg-[#7A1C2E] text-white"
                      : "text-[#6E655F] hover:text-[#171412]"
                  }`}
                >
                  {ch.label}
                </button>
              ))}
            </div>

            <div className="relative min-w-[210px]">
              <Search className="w-3.5 h-3.5 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar promo, producto, bodega o categoría..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
            </div>
          </div>
        </div>

        <p className="text-[11px] text-[#6E655F] tabular-nums">
          {counts.activeCount} promociones activas · Resolución automática: cuando un producto califica en más de una regla o combo, el sistema aplica automáticamente el mayor ahorro para el cliente.
        </p>
      </div>

      {/* Empty state or list */}
      {filteredPromotions.length === 0 ? (
        <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 text-center flex flex-col items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center">
            <Sparkles className="w-6 h-6" />
          </div>
          <div className="max-w-md">
            <h2 className="text-base font-bold text-[#171412]">
              {promotions.length === 0
                ? "Todavía no creaste promociones ni combos"
                : "Sin coincidencias para este filtro"}
            </h2>
            <p className="text-xs text-[#6E655F] mt-1">
              {promotions.length === 0
                ? "Armá combos con descuento de stock o escalas mixtas combinando distintas etiquetas de una bodega o categoría (ej. 3+ u. 15% · 6+ u. 25%)."
                : "Probá limpiar el buscador o cambiar el filtro de tipo o canal."}
            </p>
          </div>
          {promotions.length === 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
              <button
                type="button"
                onClick={() => openCreateModal("combo")}
                className="px-4 py-2 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#621524]"
              >
                Crear primer Combo
              </button>
              <button
                type="button"
                onClick={() => openCreateModal("winery_qty")}
                className="px-4 py-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] text-xs font-semibold hover:bg-[#F2EEE8]"
              >
                Escala por Bodega
              </button>
              <button
                type="button"
                onClick={() => openCreateModal("category_qty")}
                className="px-4 py-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] text-xs font-semibold hover:bg-[#F2EEE8]"
              >
                Escala Mixta
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredPromotions.map((promo) => {
            const avail =
              promo.type === "combo"
                ? getComboStockAvailability(promo.comboComponents, stockMap)
                : null;
            const regularSum =
              promo.type === "combo"
                ? promo.comboComponents.reduce((acc, comp) => {
                    const w = winesById.get(comp.wineId);
                    if (!w) return acc;
                    let price = Number(w.precio ?? 0) || 0;
                    if (comp.variantId && Array.isArray(w.variants)) {
                      const v = w.variants.find((it) => it.id === comp.variantId);
                      if (v && typeof v.precio === "number") price = v.precio;
                    }
                    return acc + price * Math.max(1, comp.qty);
                  }, 0)
                : 0;
            const comboSavings =
              promo.type === "combo" && regularSum > promo.comboPrice
                ? regularSum - promo.comboPrice
                : 0;
            const promoImg = promo.imageDataUrl || promo.imageUrl;

            return (
              <div
                key={promo.id}
                className={`bg-white border rounded-2xl p-4 flex flex-col gap-3 transition-colors ${
                  promo.active
                    ? "border-[#E6DFD5]"
                    : "border-[#E6DFD5] opacity-75"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    {promoImg ? (
                      <img
                        src={promoImg}
                        alt={promo.name}
                        className="w-14 h-14 rounded-xl object-cover border border-[#E6DFD5] shrink-0 bg-[#FAF8F5]"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-xl bg-[#F2EEE8] text-[#7A1C2E] flex items-center justify-center shrink-0">
                        {promo.type === "combo" ? (
                          <Layers className="w-5 h-5" />
                        ) : promo.type === "winery_qty" || promo.type === "category_qty" ? (
                          <Tag className="w-5 h-5" />
                        ) : (
                          <Percent className="w-5 h-5" />
                        )}
                      </div>
                    )}

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7A1C2E]">
                          {getPromoTypeLabel(promo.type)}
                        </span>
                        <span className="text-[#D4C9BA]">·</span>
                        <span
                          className={`text-[11px] font-semibold ${
                            promo.active ? "text-[#1E6B43]" : "text-[#6E655F]"
                          }`}
                        >
                          {promo.active ? "Activa" : "Pausada"}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-[#171412] truncate">
                        {promo.name}
                      </h3>
                      {promo.description && (
                        <p className="text-xs text-[#6E655F] line-clamp-2 mt-0.5">
                          {promo.description}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Active Switch */}
                  <button
                    type="button"
                    onClick={() => void handleToggleActive(promo)}
                    disabled={togglingId === promo.id}
                    aria-label={promo.active ? "Pausar promoción" : "Activar promoción"}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                      promo.active ? "bg-[#1E6B43]" : "bg-[#D4C9BA]"
                    } disabled:opacity-60`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                        promo.active ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                {/* Rule details */}
                {promo.type === "combo" ? (
                  <div className="bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl p-3 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-baseline gap-2">
                        <span className="text-lg font-bold font-mono tabular-nums text-[#7A1C2E]">
                          {formatARS(promo.comboPrice)}
                        </span>
                        {regularSum > promo.comboPrice && (
                          <span className="text-xs font-mono tabular-nums line-through text-[#6E655F]">
                            {formatARS(regularSum)}
                          </span>
                        )}
                        {comboSavings > 0 && (
                          <span className="text-[11px] font-semibold text-[#1E6B43] tabular-nums">
                            Ahorrás {formatARS(comboSavings)}
                          </span>
                        )}
                      </div>

                      {avail && (
                        <span
                          className={`text-[11px] font-semibold tabular-nums ${
                            avail.outOfStock ? "text-[#DC2626]" : "text-[#1E6B43]"
                          }`}
                        >
                          {avail.outOfStock
                            ? avail.missingComponent
                              ? `Falta producto: ${avail.limitingComponentName || ""}`
                              : `Sin stock (${avail.limitingComponentName || "componente agotado"})`
                            : `Disp: ${avail.availableCombos} ${
                                avail.availableCombos === 1 ? "combo" : "combos"
                              }`}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-col gap-1 border-t border-[#E6DFD5] pt-2">
                      {promo.comboComponents.map((comp, idx) => {
                        const liveWine = winesById.get(comp.wineId);
                        const liveStock = liveWine
                          ? Math.max(0, Math.round(Number(liveWine.cantidad) || 0))
                          : 0;
                        return (
                          <div
                            key={`${comp.wineId}_${comp.variantId}_${idx}`}
                            className="flex items-center justify-between gap-2 text-xs"
                          >
                            <span className="text-[#171412] truncate">
                              <strong className="font-mono tabular-nums text-[#7A1C2E]">
                                {comp.qty}x
                              </strong>{" "}
                              {comp.nombre}
                              {comp.variantLabel ? ` (${comp.variantLabel})` : ""}
                            </span>
                            <span
                              className={`text-[11px] font-mono tabular-nums shrink-0 ${
                                !liveWine || liveStock <= 0 || liveWine.outOfStock
                                  ? "text-[#DC2626] font-semibold"
                                  : "text-[#6E655F]"
                              }`}
                            >
                              {liveWine ? `Stock: ${liveStock}` : "No encontrado"}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {promo.comboBarcode && (
                      <div className="flex items-center gap-1.5 text-[11px] font-mono text-[#6E655F] pt-1">
                        <ScanBarcode className="w-3.5 h-3.5" />
                        <span>Código POS: {promo.comboBarcode}</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl p-3 flex flex-col gap-2">
                    <div className="text-xs font-semibold text-[#171412] tabular-nums">
                      {formatPromoTierSummary(promo.tiers)}
                    </div>
                    <div className="text-[11px] text-[#6E655F] leading-relaxed">
                      {promo.type === "product_qty" ? (
                        <>
                          <span className="font-semibold text-[#171412]">
                            Artículos ({promo.targetWineIds.length}):{" "}
                          </span>
                          {promo.targetWineIds
                            .slice(0, 6)
                            .map((id) => winesById.get(id)?.nombre || id)
                            .join(", ")}
                          {promo.targetWineIds.length > 6
                            ? ` +${promo.targetWineIds.length - 6} más`
                            : ""}
                        </>
                      ) : promo.type === "category_qty" ? (
                        <div className="flex flex-col gap-1">
                          {(promo.targetCategories ?? []).length > 0 && (
                            <div>
                              <span className="font-semibold text-[#171412]">
                                Categorías ({(promo.targetCategories ?? []).length}):{" "}
                              </span>
                              {(promo.targetCategories ?? []).join(", ")}
                            </div>
                          )}
                          {promo.targetWineIds.length > 0 && (
                            <div>
                              <span className="font-semibold text-[#171412]">
                                Productos seleccionados ({promo.targetWineIds.length}):{" "}
                              </span>
                              {promo.targetWineIds
                                .slice(0, 5)
                                .map((id) => winesById.get(id)?.nombre || id)
                                .join(", ")}
                              {promo.targetWineIds.length > 5
                                ? ` +${promo.targetWineIds.length - 5} más`
                                : ""}
                            </div>
                          )}
                          {promo.targetWineries.length > 0 && (
                            <div>
                              <span className="font-semibold text-[#171412]">
                                Bodegas / Marcas ({promo.targetWineries.length}):{" "}
                              </span>
                              {promo.targetWineries.join(", ")}
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          <span className="font-semibold text-[#171412]">
                            Bodegas / Marcas combinables ({promo.targetWineries.length}):{" "}
                          </span>
                          {promo.targetWineries.join(", ")}
                        </>
                      )}
                    </div>
                  </div>
                )}

                {/* Meta & Footer actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#F2EEE8]">
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#6E655F]">
                    {promo.applyInPos && (
                      <span className="inline-flex items-center gap-1">
                        <Store className="w-3.5 h-3.5 text-[#7A1C2E]" />
                        Caja POS
                      </span>
                    )}
                    {promo.applyInCatalog && (
                      <span className="inline-flex items-center gap-1">
                        <Globe className="w-3.5 h-3.5 text-[#1E6B43]" />
                        Catálogo Web
                      </span>
                    )}
                    {(promo.startsAt || promo.endsAt) && (
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Calendar className="w-3.5 h-3.5" />
                        {promo.startsAt || "..."} → {promo.endsAt || "sin fin"}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {confirmDeleteId === promo.id ? (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            setDeletingId(promo.id);
                            try {
                              await onDeletePromotion(promo.id);
                              setConfirmDeleteId(null);
                            } finally {
                              setDeletingId(null);
                            }
                          }}
                          disabled={deletingId === promo.id}
                          className="px-2.5 py-1 rounded-lg bg-[#DC2626] text-white text-[11px] font-semibold hover:bg-[#B91C1C]"
                        >
                          {deletingId === promo.id ? "Eliminando..." : "Confirmar"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 rounded-lg border border-[#E6DFD5] text-[11px] font-medium text-[#6E655F]"
                        >
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => openDuplicateModal(promo)}
                          title="Duplicar promoción"
                          className="p-1.5 rounded-lg border border-[#E6DFD5] text-[#6E655F] hover:text-[#171412] hover:bg-[#FAF8F5]"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(promo)}
                          title="Editar promoción"
                          className="px-2.5 py-1 rounded-lg border border-[#E6DFD5] text-[#171412] hover:bg-[#FAF8F5] text-xs font-medium inline-flex items-center gap-1"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(promo.id)}
                          title="Eliminar promoción"
                          className="p-1.5 rounded-lg border border-[#FECACA] text-[#DC2626] hover:bg-[#FEF2F2]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Promotion Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
          onClick={() => !saving && setModalOpen(false)}
        >
          <div
            className="bg-white border border-[#E6DFD5] rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#E6DFD5] flex items-center justify-between gap-3 bg-[#FAF8F5]">
              <div>
                <h2 className="text-lg font-bold text-[#171412]">
                  {form.id ? "Editar Promoción" : "Nueva Promoción"}
                </h2>
                <p className="text-xs text-[#6E655F]">
                  Configurá combos multi-producto o escalas de descuento por producto, bodega o categoría.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !saving && setModalOpen(false)}
                className="p-1.5 rounded-lg text-[#6E655F] hover:text-[#171412] hover:bg-[#F2EEE8]"
                aria-label="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveForm}
              className="p-5 overflow-y-auto flex flex-col gap-4"
            >
              {/* Type selector */}
              {!form.id && (
                <div>
                  <label className="block text-xs font-semibold text-[#171412] mb-1.5">
                    Tipo de promoción
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(
                      [
                        {
                          type: "combo" as const,
                          title: "Combo de Productos",
                          desc: "Ej: Fernet 750cc + Coca 2.25L a precio fijo",
                          icon: Layers,
                        },
                        {
                          type: "product_qty" as const,
                          title: "Escala por Producto (SKU)",
                          desc: "Llevando 2+ unidades del mismo artículo",
                          icon: Package,
                        },
                        {
                          type: "winery_qty" as const,
                          title: "Escala Mixta por Bodega",
                          desc: "Combiná distintas etiquetas de una bodega (ej. 3+ u. 15% · 6+ u. 25%)",
                          icon: Tag,
                        },
                        {
                          type: "category_qty" as const,
                          title: "Escala Mixta (Cat. / Productos / Bodega)",
                          desc: "Combiná por categoría, productos individuales seleccionados o bodega",
                          icon: Percent,
                        },
                      ] as const
                    ).map((opt) => {
                      const Icon = opt.icon;
                      const selected = form.type === opt.type;
                      return (
                        <button
                          key={opt.type}
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              type: opt.type,
                              tiers:
                                opt.type === "combo"
                                  ? []
                                  : prev.tiers.length > 0
                                    ? prev.tiers
                                    : [{ minQty: 2, benefitMode: "percent", value: 10 }],
                            }))
                          }
                          className={`text-left p-3 rounded-xl border transition-colors ${
                            selected
                              ? "border-[#7A1C2E] bg-[#7A1C2E]/5"
                              : "border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8]"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-xs font-bold text-[#171412]">
                            <Icon
                              className={`w-4 h-4 ${
                                selected ? "text-[#7A1C2E]" : "text-[#6E655F]"
                              }`}
                            />
                            {opt.title}
                          </div>
                          <p className="text-[11px] text-[#6E655F] mt-0.5">{opt.desc}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Name & Description */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#171412] mb-1">
                    Nombre de la promoción *
                  </label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder={
                      form.type === "combo"
                        ? "Ej. Combo Fernet 750cc + Coca 2.25L"
                        : form.type === "winery_qty"
                          ? "Ej. Escala Bodega X (3+ 15% · 6+ 25%)"
                          : form.type === "category_qty"
                            ? "Ej. Escala Mixta Tintos / Bodega (3+ 15% · 6+ 25%)"
                            : "Ej. 10% OFF llevando 2+ Malbec"
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#171412] mb-1">
                    Descripción breve (opcional)
                  </label>
                  <input
                    type="text"
                    value={form.description}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, description: e.target.value }))
                    }
                    placeholder="Ej. Válido para mostrador y tienda online"
                    className="w-full px-3 py-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>
              </div>

              {/* COMBO BUILDER */}
              {form.type === "combo" && (
                <div className="border border-[#E6DFD5] rounded-2xl p-4 bg-[#FAF8F5] flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-[#171412]">
                        Productos que integran el Combo
                      </h3>
                      <p className="text-[11px] text-[#6E655F]">
                        Cada venta del combo descontará el stock individual de estos productos.
                      </p>
                    </div>
                    <span className="text-xs font-semibold tabular-nums text-[#171412]">
                      Precio regular sumado:{" "}
                      <span className="font-mono text-[#7A1C2E]">
                        {formatARS(comboStats.regularSum)}
                      </span>
                    </span>
                  </div>

                  {/* Component search & quick add */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={componentSearch}
                      onChange={(e) => setComponentSearch(e.target.value)}
                      placeholder="Buscar artículo para agregar al combo (nombre, bodega o código)..."
                      className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </div>

                  <div className="max-h-40 overflow-y-auto border border-[#E6DFD5] rounded-xl bg-white divide-y divide-[#F2EEE8]">
                    {modalComponentCandidates.map((w) => (
                      <div
                        key={w.id}
                        className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-[#FAF8F5]"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#171412] truncate">
                            {w.nombre}
                          </div>
                          <div className="text-[11px] text-[#6E655F] truncate tabular-nums">
                            {w.bodega || w.tipo} · {w.precio ? formatARS(w.precio) : "Sin precio"} · Stock: {w.cantidad}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => addComboComponent(w)}
                          className="px-2.5 py-1 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-semibold hover:bg-[#621524] shrink-0"
                        >
                          + Agregar
                        </button>
                      </div>
                    ))}
                    {modalComponentCandidates.length === 0 && (
                      <div className="p-3 text-center text-xs text-[#6E655F]">
                        No se encontraron artículos.
                      </div>
                    )}
                  </div>

                  {/* Selected components */}
                  {form.comboComponents.length > 0 && (
                    <div className="flex flex-col gap-2">
                      {form.comboComponents.map((comp, idx) => {
                        const liveWine = winesById.get(comp.wineId);
                        const variants = liveWine?.variants ?? [];
                        return (
                          <div
                            key={`${comp.wineId}_${idx}`}
                            className="bg-white border border-[#E6DFD5] rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-[#171412] truncate">
                                {comp.nombre}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 mt-1">
                                {variants.length > 0 && (
                                  <select
                                    value={comp.variantId}
                                    onChange={(e) => {
                                      const vid = e.target.value;
                                      const v = variants.find((it) => it.id === vid);
                                      setForm((prev) => ({
                                        ...prev,
                                        comboComponents: prev.comboComponents.map((c, cIdx) =>
                                          cIdx === idx
                                            ? {
                                                ...c,
                                                variantId: vid,
                                                variantLabel: v?.label || "",
                                              }
                                            : c
                                        ),
                                      }));
                                    }}
                                    className="px-2 py-1 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-[11px] text-[#171412]"
                                  >
                                    <option value="">Presentación principal</option>
                                    {variants.map((v) => (
                                      <option key={v.id} value={v.id}>
                                        {v.label}
                                      </option>
                                    ))}
                                  </select>
                                )}
                                <span className="text-[11px] text-[#6E655F] tabular-nums">
                                  Stock actual: {liveWine?.cantidad ?? 0}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              <label className="text-[11px] text-[#6E655F]">Cant.</label>
                              <input
                                type="number"
                                min={1}
                                max={100}
                                value={comp.qty}
                                onChange={(e) => {
                                  const q = Math.max(
                                    1,
                                    Math.min(100, Math.round(Number(e.target.value) || 1))
                                  );
                                  setForm((prev) => ({
                                    ...prev,
                                    comboComponents: prev.comboComponents.map((c, cIdx) =>
                                      cIdx === idx ? { ...c, qty: q } : c
                                    ),
                                  }));
                                }}
                                className="w-14 px-2 py-1 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-center tabular-nums"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setForm((prev) => ({
                                    ...prev,
                                    comboComponents: prev.comboComponents.filter(
                                      (_, cIdx) => cIdx !== idx
                                    ),
                                  }))
                                }
                                className="p-1.5 rounded-lg text-[#DC2626] hover:bg-[#FEF2F2]"
                                aria-label="Quitar componente"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Combo Price, Barcode & Image */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    <div>
                      <label className="block text-xs font-semibold text-[#171412] mb-1">
                        Precio final del Combo ($) *
                      </label>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={form.comboPrice}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, comboPrice: e.target.value }))
                        }
                        placeholder="Ej. 14500"
                        className="w-full px-3 py-2 rounded-xl border border-[#E6DFD5] bg-white text-sm font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                      />
                      {comboStats.savings > 0 && (
                        <p className="text-[11px] text-[#1E6B43] font-medium mt-1 tabular-nums">
                          Ahorro: {formatARS(comboStats.savings)} ({comboStats.savingsPct}% OFF)
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#171412] mb-1">
                        Código de barras del Combo
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={form.comboBarcode}
                          onChange={(e) =>
                            setForm((p) => ({ ...p, comboBarcode: e.target.value }))
                          }
                          placeholder="Opcional para escanear en POS"
                          className="w-full px-3 py-2 rounded-xl border border-[#E6DFD5] bg-white text-xs font-mono text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setForm((p) => ({
                              ...p,
                              comboBarcode: generateInternalSku({
                                nombre: form.name || "Combo",
                                bodega: "Combo",
                                varietal: "Promo",
                              }),
                            }))
                          }
                          title="Generar código SKU"
                          className="px-2.5 py-2 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[11px] font-semibold text-[#171412] shrink-0"
                        >
                          SKU
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#171412] mb-1">
                        Imagen del Combo
                      </label>
                      <div className="flex items-center gap-2">
                        {(form.imageDataUrl || form.imageUrl) && (
                          <img
                            src={form.imageDataUrl || form.imageUrl}
                            alt="Preview combo"
                            className="w-9 h-9 rounded-lg object-cover border border-[#E6DFD5] shrink-0"
                          />
                        )}
                        <label className="flex-1 px-3 py-2 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center justify-center gap-1.5 cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          <span>{form.imageDataUrl ? "Cambiar" : "Subir foto"}</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              try {
                                const dataUrl = await fileToPromoDataUrl(file);
                                setForm((p) => ({
                                  ...p,
                                  imageDataUrl: dataUrl,
                                  imageUrl: "",
                                }));
                              } catch {
                                // Ignore
                              }
                            }}
                          />
                        </label>
                        {(form.imageDataUrl || form.imageUrl) && (
                          <button
                            type="button"
                            onClick={() =>
                              setForm((p) => ({ ...p, imageDataUrl: "", imageUrl: "" }))
                            }
                            className="p-2 rounded-xl border border-[#E6DFD5] bg-white text-[#6E655F] hover:text-[#DC2626]"
                            aria-label="Quitar foto"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {form.comboComponents.length > 0 && (
                    <div className="text-[11px] font-medium tabular-nums text-[#6E655F]">
                      Disponibilidad estimada según stock actual:{" "}
                      <strong
                        className={
                          comboStats.outOfStock ? "text-[#DC2626]" : "text-[#1E6B43]"
                        }
                      >
                        {comboStats.outOfStock
                          ? `Sin stock (${comboStats.limitingComponentName || "componente agotado"})`
                          : `${comboStats.availableCombos} combos posibles`}
                      </strong>
                    </div>
                  )}
                </div>
              )}

              {/* PRODUCT QUANTITY TARGETS */}
              {form.type === "product_qty" && (
                <div className="border border-[#E6DFD5] rounded-2xl p-4 bg-[#FAF8F5] flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-[#171412]">
                        Productos incluidos ({form.targetWineIds.length})
                      </h3>
                      <p className="text-[11px] text-[#6E655F]">
                        El descuento aplica cuando el cliente lleva la cantidad mínima de un mismo artículo seleccionado.
                      </p>
                    </div>
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      placeholder="Buscar artículos por nombre, bodega o código..."
                      className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </div>

                  <div className="max-h-48 overflow-y-auto border border-[#E6DFD5] rounded-xl bg-white divide-y divide-[#F2EEE8]">
                    {modalProductCandidates.map((w) => {
                      const checked = form.targetWineIds.includes(w.id);
                      return (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              targetWineIds: checked
                                ? prev.targetWineIds.filter((id) => id !== w.id)
                                : [...prev.targetWineIds, w.id],
                            }))
                          }
                          className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
                            checked ? "bg-[#7A1C2E]/5" : "hover:bg-[#FAF8F5]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#171412] truncate">
                              {w.nombre}
                            </div>
                            <div className="text-[11px] text-[#6E655F] truncate tabular-nums">
                              {w.bodega || w.tipo} · {w.precio ? formatARS(w.precio) : "Sin precio"}
                            </div>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                              checked
                                ? "bg-[#7A1C2E] border-[#7A1C2E] text-white"
                                : "border-[#D4C9BA] bg-white"
                            }`}
                          >
                            {checked && <Check className="w-3.5 h-3.5" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* WINERY QUANTITY TARGETS */}
              {form.type === "winery_qty" && (
                <div className="border border-[#E6DFD5] rounded-2xl p-4 bg-[#FAF8F5] flex flex-col gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#171412]">
                      Bodegas o Marcas incluidas ({form.targetWineries.length})
                    </h3>
                    <p className="text-[11px] text-[#6E655F]">
                      Suma automáticamente distintas etiquetas de la bodega seleccionada (ej. 2 Malbec + 1 Cabernet = 3 botellas) sin forzar a repetir un solo SKU.
                    </p>
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={winerySearch}
                      onChange={(e) => setWinerySearch(e.target.value)}
                      placeholder="Buscar bodega o marca..."
                      className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </div>

                  <div className="max-h-48 overflow-y-auto border border-[#E6DFD5] rounded-xl bg-white divide-y divide-[#F2EEE8]">
                    {modalWineryCandidates.map((entry) => {
                      const key = normalizeWineryKey(entry.display);
                      const checked = form.targetWineries.some(
                        (tw) => normalizeWineryKey(tw) === key
                      );
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              targetWineries: checked
                                ? prev.targetWineries.filter(
                                    (tw) => normalizeWineryKey(tw) !== key
                                  )
                                : [...prev.targetWineries, entry.display],
                            }))
                          }
                          className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
                            checked ? "bg-[#7A1C2E]/5" : "hover:bg-[#FAF8F5]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#171412] truncate">
                              {entry.display}
                            </div>
                            <div className="text-[11px] text-[#6E655F] tabular-nums">
                              {entry.count}{" "}
                              {entry.count === 1 ? "artículo" : "artículos"} en inventario
                            </div>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                              checked
                                ? "bg-[#7A1C2E] border-[#7A1C2E] text-white"
                                : "border-[#D4C9BA] bg-white"
                            }`}
                          >
                            {checked && <Check className="w-3.5 h-3.5" />}
                          </span>
                        </button>
                      );
                    })}
                    {modalWineryCandidates.length === 0 && (
                      <div className="p-3 text-center text-xs text-[#6E655F]">
                        No hay bodegas cargadas con ese nombre.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* MIXED SCALE TARGETS: CATEGORY / INDIVIDUAL PRODUCTS / WINERY */}
              {form.type === "category_qty" && (
                <div className="border border-[#E6DFD5] rounded-2xl p-4 bg-[#FAF8F5] flex flex-col gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-[#171412]">
                        Alcance de la Escala Mixta
                      </h3>
                      <p className="text-[11px] text-[#6E655F]">
                        Elegí por categoría, por productos individuales seleccionados, por bodega o combiná varios criterios en el mismo pool.
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-white border border-[#E6DFD5] text-[11px] font-semibold text-[#7A1C2E] tabular-nums shrink-0">
                      {matchedMixWineCount}{" "}
                      {matchedMixWineCount === 1 ? "producto incluido" : "productos incluidos"}
                    </span>
                  </div>

                  {/* Active selection pills summary across all 3 criteria */}
                  {(form.targetCategories.length > 0 ||
                    form.targetWineIds.length > 0 ||
                    form.targetWineries.length > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5 bg-white border border-[#E6DFD5] rounded-xl p-2">
                      {form.targetCategories.map((cat) => (
                        <button
                          key={`cat_${normalizeCategoryKey(cat)}`}
                          type="button"
                          onClick={() =>
                            setForm((p) => ({
                              ...p,
                              targetCategories: p.targetCategories.filter(
                                (c) => normalizeCategoryKey(c) !== normalizeCategoryKey(cat)
                              ),
                            }))
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#7A1C2E]/10 text-[#7A1C2E] text-[11px] font-semibold hover:bg-[#7A1C2E]/20"
                        >
                          <span>Cat: {cat}</span>
                          <X className="w-3 h-3" />
                        </button>
                      ))}
                      {form.targetWineIds.map((wid) => (
                        <button
                          key={`prod_${wid}`}
                          type="button"
                          onClick={() =>
                            setForm((p) => ({
                              ...p,
                              targetWineIds: p.targetWineIds.filter((id) => id !== wid),
                            }))
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#1E6B43]/10 text-[#1E6B43] text-[11px] font-semibold hover:bg-[#1E6B43]/20"
                        >
                          <span className="max-w-[160px] truncate">
                            Prod: {winesById.get(wid)?.nombre || wid}
                          </span>
                          <X className="w-3 h-3 shrink-0" />
                        </button>
                      ))}
                      {form.targetWineries.map((win) => (
                        <button
                          key={`win_${normalizeWineryKey(win)}`}
                          type="button"
                          onClick={() =>
                            setForm((p) => ({
                              ...p,
                              targetWineries: p.targetWineries.filter(
                                (w) => normalizeWineryKey(w) !== normalizeWineryKey(win)
                              ),
                            }))
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F2EEE8] text-[#171412] text-[11px] font-semibold hover:bg-[#E6DFD5]"
                        >
                          <span>Bodega: {win}</span>
                          <X className="w-3 h-3" />
                        </button>
                      ))}
                    </div>
                  )}

                  {/* 3-criterion selector tabs */}
                  <div className="grid grid-cols-3 gap-1 p-1 bg-[#EFEAE2] rounded-xl">
                    <button
                      type="button"
                      onClick={() => setMixSelectorTab("categories")}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors truncate ${
                        mixSelectorTab === "categories"
                          ? "bg-white text-[#171412] shadow-sm"
                          : "text-[#6E655F] hover:text-[#171412]"
                      }`}
                    >
                      Por Categoría ({form.targetCategories.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setMixSelectorTab("products")}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors truncate ${
                        mixSelectorTab === "products"
                          ? "bg-white text-[#171412] shadow-sm"
                          : "text-[#6E655F] hover:text-[#171412]"
                      }`}
                    >
                      Productos indiv. ({form.targetWineIds.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setMixSelectorTab("wineries")}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors truncate ${
                        mixSelectorTab === "wineries"
                          ? "bg-white text-[#171412] shadow-sm"
                          : "text-[#6E655F] hover:text-[#171412]"
                      }`}
                    >
                      Por Bodega ({form.targetWineries.length})
                    </button>
                  </div>

                  {mixSelectorTab === "categories" && (
                    <>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={categorySearch}
                          onChange={(e) => setCategorySearch(e.target.value)}
                          placeholder="Buscar categoría (ej. Tinto, Blanco, Espumante)..."
                          className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                        />
                      </div>

                      <div className="max-h-48 overflow-y-auto border border-[#E6DFD5] rounded-xl bg-white divide-y divide-[#F2EEE8]">
                        {modalCategoryCandidates.map((entry) => {
                          const key = normalizeCategoryKey(entry.display);
                          const checked = form.targetCategories.some(
                            (tc) => normalizeCategoryKey(tc) === key
                          );
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() =>
                                setForm((prev) => ({
                                  ...prev,
                                  targetCategories: checked
                                    ? prev.targetCategories.filter(
                                        (tc) => normalizeCategoryKey(tc) !== key
                                      )
                                    : [...prev.targetCategories, entry.display],
                                }))
                              }
                              className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
                                checked ? "bg-[#7A1C2E]/5" : "hover:bg-[#FAF8F5]"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-[#171412] truncate">
                                  {entry.display}
                                </div>
                                <div className="text-[11px] text-[#6E655F] tabular-nums">
                                  {entry.count}{" "}
                                  {entry.count === 1 ? "artículo" : "artículos"} en inventario
                                </div>
                              </div>
                              <span
                                className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                                  checked
                                    ? "bg-[#7A1C2E] border-[#7A1C2E] text-white"
                                    : "border-[#D4C9BA] bg-white"
                                }`}
                              >
                                {checked && <Check className="w-3.5 h-3.5" />}
                              </span>
                            </button>
                          );
                        })}
                        {modalCategoryCandidates.length === 0 && (
                          <div className="p-3 text-center text-xs text-[#6E655F]">
                            No hay categorías con ese nombre.
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {mixSelectorTab === "products" && (
                    <>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={productSearch}
                          onChange={(e) => setProductSearch(e.target.value)}
                          placeholder="Buscar productos individuales por nombre, bodega o código..."
                          className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                        />
                      </div>

                      <div className="max-h-48 overflow-y-auto border border-[#E6DFD5] rounded-xl bg-white divide-y divide-[#F2EEE8]">
                        {modalProductCandidates.map((w) => {
                          const checked = form.targetWineIds.includes(w.id);
                          return (
                            <button
                              key={w.id}
                              type="button"
                              onClick={() =>
                                setForm((prev) => ({
                                  ...prev,
                                  targetWineIds: checked
                                    ? prev.targetWineIds.filter((id) => id !== w.id)
                                    : [...prev.targetWineIds, w.id],
                                }))
                              }
                              className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
                                checked ? "bg-[#7A1C2E]/5" : "hover:bg-[#FAF8F5]"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-[#171412] truncate">
                                  {w.nombre}
                                </div>
                                <div className="text-[11px] text-[#6E655F] truncate tabular-nums">
                                  {w.bodega || w.tipo} · {w.precio ? formatARS(w.precio) : "Sin precio"}
                                </div>
                              </div>
                              <span
                                className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                                  checked
                                    ? "bg-[#7A1C2E] border-[#7A1C2E] text-white"
                                    : "border-[#D4C9BA] bg-white"
                                }`}
                              >
                                {checked && <Check className="w-3.5 h-3.5" />}
                              </span>
                            </button>
                          );
                        })}
                        {modalProductCandidates.length === 0 && (
                          <div className="p-3 text-center text-xs text-[#6E655F]">
                            No se encontraron productos con ese criterio.
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {mixSelectorTab === "wineries" && (
                    <>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={winerySearch}
                          onChange={(e) => setWinerySearch(e.target.value)}
                          placeholder="Buscar bodega o marca..."
                          className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                        />
                      </div>

                      <div className="max-h-48 overflow-y-auto border border-[#E6DFD5] rounded-xl bg-white divide-y divide-[#F2EEE8]">
                        {modalWineryCandidates.map((entry) => {
                          const key = normalizeWineryKey(entry.display);
                          const checked = form.targetWineries.some(
                            (tw) => normalizeWineryKey(tw) === key
                          );
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() =>
                                setForm((prev) => ({
                                  ...prev,
                                  targetWineries: checked
                                    ? prev.targetWineries.filter(
                                        (tw) => normalizeWineryKey(tw) !== key
                                      )
                                    : [...prev.targetWineries, entry.display],
                                }))
                              }
                              className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
                                checked ? "bg-[#7A1C2E]/5" : "hover:bg-[#FAF8F5]"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-[#171412] truncate">
                                  {entry.display}
                                </div>
                                <div className="text-[11px] text-[#6E655F] tabular-nums">
                                  {entry.count}{" "}
                                  {entry.count === 1 ? "artículo" : "artículos"} en inventario
                                </div>
                              </div>
                              <span
                                className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                                  checked
                                    ? "bg-[#7A1C2E] border-[#7A1C2E] text-white"
                                    : "border-[#D4C9BA] bg-white"
                                }`}
                              >
                                {checked && <Check className="w-3.5 h-3.5" />}
                              </span>
                            </button>
                          );
                        })}
                        {modalWineryCandidates.length === 0 && (
                          <div className="p-3 text-center text-xs text-[#6E655F]">
                            No hay bodegas cargadas con ese nombre.
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* TIERS BUILDER FOR PRODUCT / WINERY / CATEGORY RULES */}
              {form.type !== "combo" && (
                <div className="border border-[#E6DFD5] rounded-2xl p-4 bg-[#FAF8F5] flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-[#171412]">
                        Escalas de descuento por cantidad
                      </h3>
                      <p className="text-[11px] text-[#6E655F]">
                        {form.type === "winery_qty"
                          ? "Sumando distintas etiquetas de la bodega: agregá uno o varios tramos (ej. 3+ u. 15% OFF y 6+ u. 25% OFF)."
                          : form.type === "category_qty"
                            ? "Sumando cualquier combinación entre las categorías, productos seleccionados o bodegas: agregá uno o varios tramos (ej. 3+ u. 15% OFF y 6+ u. 25% OFF)."
                            : "Elegí porcentaje de descuento o valor fijo por unidad según la cantidad."}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          tiers: [
                            ...p.tiers,
                            {
                              minQty:
                                p.tiers.length > 0
                                  ? p.tiers[p.tiers.length - 1].minQty + 1
                                  : 2,
                              benefitMode: "percent",
                              value: 15,
                            },
                          ],
                        }))
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E6DFD5] hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412]"
                    >
                      + Agregar escala
                    </button>
                  </div>

                  {/* Quick presets: single-tier and multi-tier scales */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-[#6E655F] mr-1">Atajos:</span>
                    {[10, 15, 20].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() =>
                          setForm((p) => ({
                            ...p,
                            tiers: [{ minQty: 2, benefitMode: "percent", value: pct }],
                          }))
                        }
                        className="px-2.5 py-1 rounded-lg border border-[#E6DFD5] bg-white hover:border-[#7A1C2E] text-[11px] font-semibold text-[#171412]"
                      >
                        2+ u. {pct}% OFF
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          tiers: [
                            { minQty: 2, benefitMode: "percent", value: 10 },
                            { minQty: 6, benefitMode: "percent", value: 20 },
                          ],
                        }))
                      }
                      className="px-2.5 py-1 rounded-lg border border-[#7A1C2E]/30 bg-white hover:border-[#7A1C2E] text-[11px] font-semibold text-[#7A1C2E]"
                    >
                      2+ u. 10% · 6+ u. 20%
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          tiers: [
                            { minQty: 3, benefitMode: "percent", value: 15 },
                            { minQty: 6, benefitMode: "percent", value: 25 },
                          ],
                        }))
                      }
                      className="px-2.5 py-1 rounded-lg border border-[#7A1C2E]/30 bg-white hover:border-[#7A1C2E] text-[11px] font-semibold text-[#7A1C2E]"
                    >
                      3+ u. 15% · 6+ u. 25%
                    </button>
                  </div>

                  {form.tiers.length > 0 && (
                    <div className="text-[11px] text-[#1E6B43] font-semibold tabular-nums">
                      Vista previa: {formatPromoTierSummary(form.tiers)}
                    </div>
                  )}

                  <div className="flex flex-col gap-2">
                    {form.tiers.map((tier, idx) => (
                      <div
                        key={idx}
                        className="bg-white border border-[#E6DFD5] rounded-xl p-2.5 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                      >
                        <div className="sm:col-span-3">
                          <label className="block text-[10px] font-semibold text-[#6E655F] mb-0.5">
                            Llevando desde (u.)
                          </label>
                          <input
                            type="number"
                            min={2}
                            max={1000}
                            value={tier.minQty}
                            onChange={(e) => {
                              const minQty = Math.max(
                                2,
                                Math.round(Number(e.target.value) || 2)
                              );
                              setForm((p) => ({
                                ...p,
                                tiers: p.tiers.map((t, tIdx) =>
                                  tIdx === idx ? { ...t, minQty } : t
                                ),
                              }));
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono tabular-nums"
                          />
                        </div>

                        <div className="sm:col-span-5">
                          <label className="block text-[10px] font-semibold text-[#6E655F] mb-0.5">
                            Tipo de beneficio
                          </label>
                          <select
                            value={tier.benefitMode}
                            onChange={(e) => {
                              const benefitMode = e.target.value as PromotionBenefitMode;
                              setForm((p) => ({
                                ...p,
                                tiers: p.tiers.map((t, tIdx) =>
                                  tIdx === idx
                                    ? {
                                        ...t,
                                        benefitMode,
                                        value: benefitMode === "percent" ? 10 : 0,
                                      }
                                    : t
                                ),
                              }));
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                          >
                            <option value="percent">% de Descuento</option>
                            <option value="fixed_unit_price">
                              Valor específico por unidad ($)
                            </option>
                          </select>
                        </div>

                        <div className="sm:col-span-3">
                          <label className="block text-[10px] font-semibold text-[#6E655F] mb-0.5">
                            {tier.benefitMode === "percent"
                              ? "Porcentaje (%)"
                              : "Precio unitario ($)"}
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={tier.benefitMode === "percent" ? 100 : 1000000000}
                            step={tier.benefitMode === "percent" ? "0.5" : "1"}
                            value={tier.value || ""}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value) || 0);
                              setForm((p) => ({
                                ...p,
                                tiers: p.tiers.map((t, tIdx) =>
                                  tIdx === idx ? { ...t, value: val } : t
                                ),
                              }));
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono tabular-nums"
                          />
                        </div>

                        <div className="sm:col-span-1 flex justify-end">
                          {form.tiers.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setForm((p) => ({
                                  ...p,
                                  tiers: p.tiers.filter((_, tIdx) => tIdx !== idx),
                                }))
                              }
                              className="p-1.5 rounded-lg text-[#DC2626] hover:bg-[#FEF2F2]"
                              aria-label="Eliminar escala"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Channels & Dates */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="border border-[#E6DFD5] rounded-xl p-3 flex flex-col gap-2">
                  <span className="text-xs font-semibold text-[#171412]">
                    Canales habilitados
                  </span>
                  <label className="flex items-center gap-2 text-xs text-[#171412] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.applyInPos}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, applyInPos: e.target.checked }))
                      }
                      className="rounded accent-[#7A1C2E]"
                    />
                    <span>Aplicar en Caja POS</span>
                  </label>
                  <label
                    className={`flex items-center gap-2 text-xs ${
                      canUseCatalog
                        ? "text-[#171412] cursor-pointer"
                        : "text-[#6E655F] opacity-60 cursor-not-allowed"
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={!canUseCatalog}
                      checked={canUseCatalog && form.applyInCatalog}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, applyInCatalog: e.target.checked }))
                      }
                      className="rounded accent-[#7A1C2E]"
                    />
                    <span>
                      Publicar en Catálogo Web
                      {!canUseCatalog ? " (Módulo no habilitado)" : ""}
                    </span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-[#171412] cursor-pointer pt-1 border-t border-[#F2EEE8]">
                    <input
                      type="checkbox"
                      checked={form.active}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, active: e.target.checked }))
                      }
                      className="rounded accent-[#1E6B43]"
                    />
                    <span className="font-semibold">Promoción activa ahora</span>
                  </label>
                </div>

                <div className="border border-[#E6DFD5] rounded-xl p-3 flex flex-col gap-2">
                  <span className="text-xs font-semibold text-[#171412]">
                    Vigencia opcional (fechas)
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-[#6E655F] mb-0.5">
                        Desde
                      </label>
                      <input
                        type="date"
                        value={form.startsAt}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, startsAt: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#6E655F] mb-0.5">
                        Hasta
                      </label>
                      <input
                        type="date"
                        value={form.endsAt}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, endsAt: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-[#6E655F]">
                    Dejá vacío para que no tenga fecha de vencimiento.
                  </p>
                </div>
              </div>

              {formError && (
                <div className="px-3.5 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#B91C1C]">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E6DFD5]">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#E6DFD5] text-xs font-semibold text-[#6E655F] hover:text-[#171412]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-[#7A1C2E] hover:bg-[#621524] text-white text-xs font-semibold disabled:opacity-60"
                >
                  {saving
                    ? "Guardando..."
                    : form.id
                      ? "Guardar cambios"
                      : "Crear Promoción"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
