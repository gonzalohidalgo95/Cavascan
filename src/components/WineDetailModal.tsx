import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Camera,
  Check,
  AlertTriangle,
  Clock,
  ExternalLink,
  History,
  Image as ImageIcon,
  PackageCheck,
  PackageX,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ScanBarcode,
  Search,
  Sliders,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Wine,
  X,
} from "lucide-react";
import {
  ARTICLE_CATEGORY_GROUPS,
  WINE_CATEGORIES,
  appendWinePriceHistoryIfChanged,
  getAvailableArticleCategories,
  getCategoryFieldProfile,
  getWineVariantImage,
  inferBeverageCategory,
  saveCustomArticleCategory,
  type ImageSearchApiResponse,
  type ImageSearchOption,
  type StoreMatch,
  type UnavailableSource,
  type WineCategory,
  type WineItem,
  type WineVariant,
} from "../types/wine";
import type { Supplier } from "../types/erp";
import { generateInternalSku, normalizeBarcode } from "../lib/barcodeUtils";
import { fetchProxiedImageAsDataUrl, formatARS } from "../lib/storage";
import { fetchEnrichWithCache } from "../lib/enrichCache";
import ArticlePricingEditor, {
  type ArticlePricingValues,
} from "./ArticlePricingEditor";
import BarcodeCameraModal from "./BarcodeCameraModal";

interface WineDetailModalProps {
  wine: WineItem;
  suppliers?: Supplier[];
  autoSearchImages?: boolean;
  isNewDraft?: boolean;
  onClose: () => void;
  onSave: (updated: WineItem) => void;
  onDelete: (id: string) => void;
}

function formatAuditDateTime(iso: string | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function transformDataUrl(
  dataUrl: string,
  options: { rotateDeg?: number; enhance?: boolean }
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const rotate = options.rotateDeg || 0;
      const swap = rotate % 180 !== 0;
      const canvas = document.createElement("canvas");
      canvas.width = swap ? img.height : img.width;
      canvas.height = swap ? img.width : img.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(dataUrl);
        return;
      }

      if (options.enhance) {
        ctx.filter = "contrast(1.16) brightness(1.06) saturate(1.08)";
      }

      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((rotate * Math.PI) / 180);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      resolve(canvas.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function dedupeQueryWords(text: string): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of text.trim().split(/\s+/)) {
    const key = raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    kept.push(raw);
  }
  return kept.join(" ");
}

const COMMON_CEPA_PRESETS = [
  "Malbec",
  "Cabernet Franc",
  "Pinot Noir",
  "Merlot",
  "Cabernet Sauvignon",
  "Syrah",
  "Blend",
  "Blanco",
  "Chardonnay",
  "Sauvignon Blanc",
  "Torrontés",
  "Rosado",
] as const;

function createVariantId(index: number): string {
  return `var_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 6)}`;
}

function inferVariantTipo(label: string, fallbackTipo: WineCategory): WineCategory {
  const norm = label
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (/\b(blanco|chardonnay|sauvignon blanc|torrontes|viognier|semillon|chenin|pinot grigio|riesling)\b/.test(norm)) {
    return "Blanco";
  }
  if (/\b(rosado|rose)\b/.test(norm)) return "Rosado";
  if (/\b(espumante|champagne|brut|extra brut|prosecco|cava)\b/.test(norm)) return "Espumante";
  if (/\b(dulce|tardio)\b/.test(norm)) return "Dulce";
  if (/\b(malbec|merlot|cabernet|pinot noir|syrah|tannat|bonarda|tempranillo|blend)\b/.test(norm)) {
    return "Tinto";
  }
  if (
    fallbackTipo === "Tinto" ||
    fallbackTipo === "Blanco" ||
    fallbackTipo === "Rosado" ||
    fallbackTipo === "Espumante" ||
    fallbackTipo === "Dulce"
  ) {
    return fallbackTipo;
  }
  return inferBeverageCategory(label, fallbackTipo);
}

function fileToCompressedDataUrl(file: File, maxSide = 640): Promise<string> {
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
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

export default function WineDetailModal({
  wine,
  suppliers = [],
  autoSearchImages = false,
  isNewDraft = false,
  onClose,
  onSave,
  onDelete,
}: WineDetailModalProps) {
  const [form, setForm] = useState<WineItem>({ ...wine });
  const [extraCustomCategories, setExtraCustomCategories] = useState<string[]>([]);
  const [showNewCategoryInput, setShowNewCategoryInput] = useState(false);
  const [newCategoryDraft, setNewCategoryDraft] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState<StoreMatch[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [unavailableSources, setUnavailableSources] = useState<UnavailableSource[]>([]);
  const [applyingMatchIdx, setApplyingMatchIdx] = useState<number | null>(null);
  const [processingImage, setProcessingImage] = useState(false);

  const [imageQuery, setImageQuery] = useState(() =>
    dedupeQueryWords([wine.bodega, wine.nombre, wine.varietal].filter(Boolean).join(" "))
  );
  const [hasEditedImageQuery, setHasEditedImageQuery] = useState(false);
  const [searchingImages, setSearchingImages] = useState(false);
  const [imageOptions, setImageOptions] = useState<ImageSearchOption[]>([]);
  const [imageSearchError, setImageSearchError] = useState<string | null>(null);
  const [applyingImageId, setApplyingImageId] = useState<string | null>(null);
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null);
  const [brokenImageIds, setBrokenImageIds] = useState<Record<string, boolean>>({});
  const [newVariantLabel, setNewVariantLabel] = useState("");
  const [activeImageTargetVariantId, setActiveImageTargetVariantId] = useState<string | null>(null);
  const [imageAppliedFeedback, setImageAppliedFeedback] = useState<string | null>(null);
  const [barcodeScannerTarget, setBarcodeScannerTarget] = useState<"main" | string | null>(null);
  const imagePickerSectionRef = useRef<HTMLDivElement | null>(null);
  const variantsSectionRef = useRef<HTMLDivElement | null>(null);
  const autoTriggeredRef = useRef(false);

  const profile = useMemo(() => getCategoryFieldProfile(form.tipo), [form.tipo]);

  const allAvailableCategories = useMemo(
    () => getAvailableArticleCategories([form], extraCustomCategories),
    [form, extraCustomCategories]
  );

  const customCategoriesOnly = useMemo(() => {
    const builtinSet = new Set<string>(
      WINE_CATEGORIES.map((c) => c.toLowerCase())
    );
    return allAvailableCategories.filter(
      (c) => !builtinSet.has(c.toLowerCase())
    );
  }, [allAvailableCategories]);

  const handleCreateCustomCategory = () => {
    const saved = saveCustomArticleCategory(newCategoryDraft);
    if (!saved) return;
    setExtraCustomCategories((prev) =>
      prev.some((c) => c.toLowerCase() === saved.toLowerCase())
        ? prev
        : [...prev, saved]
    );
    setForm((prev) => ({
      ...prev,
      tipo: saved,
      volumen:
        prev.volumen === "750 ml"
          ? getCategoryFieldProfile(saved).defaultVolume
          : prev.volumen,
    }));
    setNewCategoryDraft("");
    setShowNewCategoryInput(false);
  };

  const pricingValue: ArticlePricingValues = useMemo(
    () => ({
      costo: form.costo ?? null,
      markupMode: form.markupMode ?? "percent",
      markupValue: form.markupValue ?? null,
      precio: form.precio ?? null,
      wholesaleMarkupMode: form.wholesaleMarkupMode ?? "percent",
      wholesaleMarkupValue: form.wholesaleMarkupValue ?? null,
      precioMayorista: form.precioMayorista ?? null,
    }),
    [
      form.costo,
      form.markupMode,
      form.markupValue,
      form.precio,
      form.wholesaleMarkupMode,
      form.wholesaleMarkupValue,
      form.precioMayorista,
    ]
  );

  const handlePricingChange = (nextPricing: ArticlePricingValues) => {
    setForm((prev) => ({
      ...prev,
      costo: nextPricing.costo,
      markupMode: nextPricing.markupMode,
      markupValue: nextPricing.markupValue,
      precio: nextPricing.precio,
      wholesaleMarkupMode: nextPricing.wholesaleMarkupMode,
      wholesaleMarkupValue: nextPricing.wholesaleMarkupValue,
      precioMayorista: nextPricing.precioMayorista,
      fuentePrecio:
        nextPricing.precio !== prev.precio && nextPricing.precio !== null
          ? "Manual"
          : prev.fuentePrecio,
    }));
  };

  const toggleFormSupplier = (sup: Supplier) => {
    setForm((prev) => {
      const currentIds = Array.isArray(prev.supplierIds) ? prev.supplierIds : [];
      const currentNames = Array.isArray(prev.supplierNames) ? prev.supplierNames : [];
      const hasId = currentIds.includes(sup.id);
      if (hasId) {
        const nextIds = currentIds.filter((id) => id !== sup.id);
        const nextNames = currentNames.filter((n) => n !== sup.name);
        return { ...prev, supplierIds: nextIds, supplierNames: nextNames };
      }
      if (currentIds.length >= 50) return prev;
      const nextIds = [...currentIds, sup.id];
      const nextNames = Array.from(new Set([...currentNames, sup.name])).slice(0, 50);
      return { ...prev, supplierIds: nextIds, supplierNames: nextNames };
    });
  };

  const removeLegacySupplier = (legacyIdOrName: string, isId: boolean) => {
    setForm((prev) => ({
      ...prev,
      supplierIds: isId
        ? (prev.supplierIds ?? []).filter((id) => id !== legacyIdOrName)
        : prev.supplierIds,
      supplierNames: !isId
        ? (prev.supplierNames ?? []).filter((n) => n !== legacyIdOrName)
        : prev.supplierNames,
    }));
  };

  const variantsList = form.variants ?? [];
  const activeTargetVariant =
    activeImageTargetVariantId
      ? variantsList.find((v) => v.id === activeImageTargetVariantId) ?? null
      : null;

  useEffect(() => {
    if (hasEditedImageQuery) return;
    setImageQuery(
      dedupeQueryWords([form.bodega, form.nombre, form.varietal].filter(Boolean).join(" "))
    );
  }, [form.bodega, form.nombre, form.varietal, hasEditedImageQuery]);

  const activePreview =
    form.activeImage === "store" && form.storeImageDataUrl
      ? form.storeImageDataUrl
      : form.scannedImageDataUrl || form.storeImageDataUrl || "";

  const handleImageSearch = useCallback(
    async (overrideQuery?: string, overrideVarietal?: string, overrideTipo?: WineCategory) => {
      const q = (overrideQuery ?? imageQuery).trim();
      if (!q && !form.nombre.trim() && !form.bodega.trim()) {
        setImageSearchError("Completá el nombre o bodega para buscar imágenes.");
        return;
      }

      setSearchingImages(true);
      setImageSearchError(null);
      setImageAppliedFeedback(null);
      setImageOptions([]);
      setSelectedImageId(null);
      setBrokenImageIds({});

      try {
        const res = await fetch("/api/wine/images", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: q,
            nombre: form.nombre.trim(),
            bodega: form.bodega.trim(),
            varietal: (overrideVarietal ?? form.varietal).trim(),
            cosecha: form.cosecha.trim(),
            tipo: overrideTipo ?? form.tipo,
          }),
        });

        const data = (await res.json()) as Partial<ImageSearchApiResponse> & {
          error?: string;
        };

        if (!res.ok) {
          setImageSearchError(data.error || "No se pudieron obtener imágenes.");
          return;
        }

        const list = (data.images || []).slice(0, 10);
        setImageOptions(list);
        if (list.length === 0) {
          setImageSearchError(
            "No se encontraron imágenes para esta búsqueda. Probá ajustando el nombre o bodega."
          );
        }
      } catch {
        setImageSearchError("No se pudo conectar para buscar imágenes.");
      } finally {
        setSearchingImages(false);
      }
    },
    [form.bodega, form.cosecha, form.nombre, form.tipo, form.varietal, imageQuery]
  );

  useEffect(() => {
    if (autoSearchImages && !autoTriggeredRef.current) {
      autoTriggeredRef.current = true;
      void handleImageSearch();
      setTimeout(() => {
        imagePickerSectionRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      }, 150);
    }
  }, [autoSearchImages, handleImageSearch]);

  const handleSelectImageOption = async (option: ImageSearchOption) => {
    setApplyingImageId(option.id);
    setImageSearchError(null);
    setImageAppliedFeedback(null);

    let downloaded = await fetchProxiedImageAsDataUrl(option.imageUrl);
    if (!downloaded && option.thumbUrl && option.thumbUrl !== option.imageUrl) {
      downloaded = await fetchProxiedImageAsDataUrl(option.thumbUrl);
    }

    if (!downloaded) {
      setImageSearchError(
        "Ese sitio bloqueó la descarga directa; elegí otra de las 10 opciones."
      );
      setApplyingImageId(null);
      return;
    }

    setSelectedImageId(option.id);
    if (activeImageTargetVariantId) {
      let appliedLabel = "";
      setForm((prev) => ({
        ...prev,
        variants: (prev.variants ?? []).map((v) => {
          if (v.id !== activeImageTargetVariantId) return v;
          appliedLabel = v.label;
          return {
            ...v,
            imageUrl: option.imageUrl,
            imageDataUrl: downloaded,
          };
        }),
        updatedAt: new Date().toISOString(),
      }));
      if (appliedLabel) {
        setImageAppliedFeedback(`Foto aplicada al subproducto «${appliedLabel}».`);
      }
    } else {
      setForm((prev) => ({
        ...prev,
        storeImageUrl: option.imageUrl,
        storeImageDataUrl: downloaded || prev.storeImageDataUrl,
        activeImage: "store",
        updatedAt: new Date().toISOString(),
      }));
      setImageAppliedFeedback("Foto aplicada al producto principal.");
    }
    setApplyingImageId(null);
  };

  const handleEnableVariants = () => {
    if (variantsList.length > 0) return;
    const baseLabel =
      form.varietal.trim() ||
      (form.tipo === "Otro" ? form.nombre.trim() : form.tipo) ||
      "Original";
    const initialVariant: WineVariant = {
      id: createVariantId(1),
      label: baseLabel,
      tipo: form.tipo,
      cosecha: form.cosecha.trim(),
      precio: null,
      imageDataUrl: "",
      imageUrl: "",
      outOfStock: false,
    };
    setForm((prev) => ({
      ...prev,
      variants: [initialVariant],
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleAddVariant = (labelRaw: string) => {
    const cleanLabel = labelRaw.trim().slice(0, 120);
    if (!cleanLabel) return;
    const exists = variantsList.some(
      (v) => v.label.trim().toLowerCase() === cleanLabel.toLowerCase()
    );
    if (exists) {
      setNewVariantLabel("");
      return;
    }
    if (variantsList.length >= 20) return;

    const nextVariant: WineVariant = {
      id: createVariantId(variantsList.length + 1),
      label: cleanLabel,
      tipo: inferVariantTipo(cleanLabel, form.tipo),
      cosecha: form.cosecha.trim(),
      precio: null,
      imageDataUrl: "",
      imageUrl: "",
      outOfStock: false,
    };
    setForm((prev) => ({
      ...prev,
      variants: [...(prev.variants ?? []), nextVariant],
      updatedAt: new Date().toISOString(),
    }));
    setNewVariantLabel("");
  };

  const handleUpdateVariant = (variantId: string, patch: Partial<WineVariant>) => {
    setForm((prev) => ({
      ...prev,
      variants: (prev.variants ?? []).map((v) =>
        v.id === variantId ? { ...v, ...patch } : v
      ),
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleRemoveVariant = (variantId: string) => {
    if (activeImageTargetVariantId === variantId) {
      setActiveImageTargetVariantId(null);
    }
    setForm((prev) => ({
      ...prev,
      variants: (prev.variants ?? []).filter((v) => v.id !== variantId),
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleSearchPhotoForVariant = (variant: WineVariant) => {
    const q = dedupeQueryWords(
      [form.bodega, form.nombre, variant.label].filter(Boolean).join(" ")
    );
    setActiveImageTargetVariantId(variant.id);
    setHasEditedImageQuery(true);
    setImageQuery(q);
    imagePickerSectionRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
    void handleImageSearch(q, variant.label, variant.tipo);
  };

  const handleUploadVariantPhoto = async (
    variantId: string,
    file: File | undefined
  ) => {
    if (!file) return;
    try {
      const compressed = await fileToCompressedDataUrl(file, 520);
      handleUpdateVariant(variantId, {
        imageDataUrl: compressed,
        imageUrl: "",
      });
    } catch {
      // Ignore invalid image files
    }
  };

  const handleUploadMainPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      const compressed = await fileToCompressedDataUrl(file, 760);
      setForm((prev) => ({
        ...prev,
        storeImageDataUrl: compressed,
        storeImageUrl: "",
        activeImage: "store",
        updatedAt: new Date().toISOString(),
      }));
    } catch {
      // Ignore invalid image files
    }
  };

  const handleStoreLookup = async () => {
    setSearching(true);
    setSearchError(null);
    setUnavailableSources([]);
    try {
      const query = dedupeQueryWords([form.bodega, form.nombre].filter(Boolean).join(" "));
      const data = await fetchEnrichWithCache({
        nombre: form.nombre.trim(),
        bodega: form.bodega.trim(),
        varietal: form.varietal.trim(),
        region: form.region.trim(),
        query,
      });
      const list = data.matches || [];
      setMatches(list);
      if (Array.isArray(data.unavailableSources) && data.unavailableSources.length > 0) {
        setUnavailableSources(data.unavailableSources);
      }
      if (list.length === 0) {
        setSearchError(
          "No se encontraron coincidencias exactas para este vino. Probá editando el nombre o bodega e intentar de nuevo."
        );
      }
    } catch (err) {
      setSearchError(
        err instanceof Error && err.message
          ? err.message
          : "No se pudo conectar para consultar vinotecas online."
      );
    } finally {
      setSearching(false);
    }
  };

  const applyMatch = async (match: StoreMatch, idx: number) => {
    setApplyingMatchIdx(idx);
    let downloadedImage = form.storeImageDataUrl;
    if (match.imagenUrl) {
      const proxied = await fetchProxiedImageAsDataUrl(match.imagenUrl);
      if (proxied) downloadedImage = proxied;
    }

    const extraNotes = [
      match.crianza,
      match.alcohol ? `Alc. ${match.alcohol}` : "",
      match.descripcion,
    ]
      .filter(Boolean)
      .join(" · ");

    setForm((prev) => ({
      ...prev,
      nombre: prev.nombre || match.titulo,
      bodega: match.bodega || prev.bodega,
      varietal: match.varietal || prev.varietal,
      cosecha: match.cosecha || prev.cosecha,
      region: match.region || prev.region,
      notas:
        extraNotes && extraNotes.length > (prev.notas || "").length
          ? extraNotes
          : prev.notas || extraNotes,
      precio: match.precio ?? prev.precio,
      fuentePrecio: match.precio !== null ? match.fuente : prev.fuentePrecio,
      productoUrl: match.productoUrl || prev.productoUrl,
      storeImageUrl: match.imagenUrl || prev.storeImageUrl,
      storeImageDataUrl: downloadedImage,
      activeImage: downloadedImage ? "store" : prev.activeImage,
      enriched: true,
      updatedAt: new Date().toISOString(),
    }));
    setApplyingMatchIdx(null);
  };

  const handleRotateImage = async () => {
    if (!form.scannedImageDataUrl) return;
    setProcessingImage(true);
    const updated = await transformDataUrl(form.scannedImageDataUrl, { rotateDeg: 90 });
    setForm((prev) => ({
      ...prev,
      scannedImageDataUrl: updated,
      activeImage: "scanned",
    }));
    setProcessingImage(false);
  };

  const handleEnhanceImage = async () => {
    if (!form.scannedImageDataUrl) return;
    setProcessingImage(true);
    const updated = await transformDataUrl(form.scannedImageDataUrl, { enhance: true });
    setForm((prev) => ({
      ...prev,
      scannedImageDataUrl: updated,
      activeImage: "scanned",
    }));
    setProcessingImage(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSupplierIds = Array.isArray(form.supplierIds)
      ? Array.from(new Set(form.supplierIds.filter(Boolean))).slice(0, 50)
      : [];
    const supplierById = new Map(suppliers.map((s) => [s.id, s.name]));
    const syncedNames = cleanSupplierIds
      .map((id) => supplierById.get(id))
      .filter((v): v is string => Boolean(v));
    const legacyNames = (form.supplierNames ?? []).filter(
      (n) => !suppliers.some((s) => s.name === n)
    );
    const cleanSupplierNames = Array.from(
      new Set([...syncedNames, ...legacyNames].filter(Boolean))
    ).slice(0, 50);

    const candidate: WineItem = {
      ...form,
      supplierIds: cleanSupplierIds,
      supplierNames: cleanSupplierNames,
      updatedAt: new Date().toISOString(),
    };
    const withHistory = appendWinePriceHistoryIfChanged(
      isNewDraft ? null : wine,
      candidate,
      isNewDraft ? "Alta manual desde foto" : "Edición de ficha"
    );

    onSave(withHistory);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Detalle de ${form.nombre}`}
    >
      <div className="bg-[#FAF8F5] w-full sm:max-w-3xl max-h-[92vh] rounded-t-3xl sm:rounded-2xl border border-[#E6DFD5] flex flex-col overflow-hidden shadow-2xl">
        {/* Top Sheet Header */}
        <div className="px-5 py-4 bg-white border-b border-[#E6DFD5] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold text-[#171412] truncate">
              {form.nombre || (isNewDraft ? "Cargar producto manualmente" : "Editar etiqueta")}
            </h2>
            <p className="text-xs text-[#6E655F] truncate">
              {[form.bodega, form.varietal, form.cosecha].filter(Boolean).join(" · ") ||
                (isNewDraft
                  ? "Conservando tu foto capturada · completá los datos que quieras"
                  : "Completá los datos del producto")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-[#F2EEE8] flex items-center justify-center text-[#171412] shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto flex-1 p-5 flex flex-col gap-6">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
            {/* Image Column */}
            <div className="md:col-span-5 flex flex-col gap-2.5">
              <div className="relative aspect-[3/4] w-full rounded-xl overflow-hidden border border-[#E6DFD5] bg-white flex items-center justify-center">
                {activePreview ? (
                  <img
                    src={activePreview}
                    alt={form.nombre}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <span className="text-xs text-[#6E655F]">Sin imagen disponible</span>
                )}
              </div>

              {/* Source image switcher */}
              {form.scannedImageDataUrl && form.storeImageDataUrl && (
                <div className="grid grid-cols-2 gap-1 p-1 bg-[#F2EEE8] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, activeImage: "scanned" }))}
                    className={`min-h-[38px] rounded-md text-xs font-medium transition-colors ${
                      form.activeImage === "scanned"
                        ? "bg-white text-[#171412] shadow-sm"
                        : "text-[#6E655F]"
                    }`}
                  >
                    Foto escaneada
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, activeImage: "store" }))}
                    className={`min-h-[38px] rounded-md text-xs font-medium transition-colors ${
                      form.activeImage === "store"
                        ? "bg-white text-[#171412] shadow-sm"
                        : "text-[#6E655F]"
                    }`}
                  >
                    Foto elegida
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveImageTargetVariantId(null);
                    imagePickerSectionRef.current?.scrollIntoView({
                      behavior: "smooth",
                      block: "nearest",
                    });
                    if (imageOptions.length === 0 && !searchingImages) {
                      void handleImageSearch();
                    }
                  }}
                  className="min-h-[42px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <ImageIcon className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                  <span>Buscar (10 opc.)</span>
                </button>

                <label className="min-h-[42px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer">
                  <Upload className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                  <span>Subir foto</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadMainPhoto(e.target.files?.[0]);
                      e.currentTarget.value = "";
                    }}
                  />
                </label>
              </div>

              {form.scannedImageDataUrl && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={processingImage}
                    onClick={handleRotateImage}
                    className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center justify-center gap-1.5"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    Rotar 90°
                  </button>
                  <button
                    type="button"
                    disabled={processingImage}
                    onClick={handleEnhanceImage}
                    className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center justify-center gap-1.5"
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    Mejorar lectura
                  </button>
                </div>
              )}
            </div>

            {/* Editable Fields */}
            <div className="md:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2 flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#6E655F] inline-flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Categoría del artículo</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowNewCategoryInput((v) => !v)}
                    className="text-[11px] font-semibold text-[#7A1C2E] hover:underline inline-flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>
                      {showNewCategoryInput
                        ? "Cancelar nueva"
                        : "+ Nueva categoría"}
                    </span>
                  </button>
                </div>

                <select
                  value={form.tipo}
                  onChange={(e) => {
                    const nextTipo = e.target.value as WineCategory;
                    setForm((prev) => ({
                      ...prev,
                      tipo: nextTipo,
                      volumen:
                        prev.volumen === "750 ml" &&
                        !getCategoryFieldProfile(nextTipo).isWine
                          ? getCategoryFieldProfile(nextTipo).defaultVolume
                          : prev.volumen,
                    }));
                  }}
                  className="min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                >
                  {ARTICLE_CATEGORY_GROUPS.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.items.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                  {customCategoriesOnly.length > 0 && (
                    <optgroup label="Categorías personalizadas">
                      {customCategoriesOnly.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>

                {showNewCategoryInput && (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      maxLength={40}
                      value={newCategoryDraft}
                      onChange={(e) => setNewCategoryDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleCreateCustomCategory();
                        }
                      }}
                      placeholder="Ej. Energizantes, Regalería..."
                      className="flex-1 min-h-[36px] px-3 rounded-lg border border-[#7A1C2E]/50 bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                    <button
                      type="button"
                      disabled={!newCategoryDraft.trim()}
                      onClick={handleCreateCustomCategory}
                      className="min-h-[36px] px-3 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] disabled:opacity-45 whitespace-nowrap"
                    >
                      Crear y usar
                    </button>
                  </div>
                )}
              </div>

              <label className="sm:col-span-2 flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">Nombre del producto</span>
                <input
                  type="text"
                  required
                  autoFocus={isNewDraft}
                  placeholder={isNewDraft ? profile.namePlaceholder : ""}
                  value={form.nombre}
                  onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                  className="min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">{profile.brandLabel}</span>
                <input
                  type="text"
                  value={form.bodega}
                  placeholder={profile.brandPlaceholder}
                  onChange={(e) => setForm({ ...form, bodega: e.target.value })}
                  className="min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
              </label>

              {(profile.showVarietal || Boolean(form.varietal.trim())) && (
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">{profile.varietalLabel}</span>
                  <input
                    type="text"
                    value={form.varietal}
                    placeholder={profile.varietalPlaceholder}
                    onChange={(e) => setForm({ ...form, varietal: e.target.value })}
                    className="min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </label>
              )}

              {(profile.showCosecha || Boolean(form.cosecha.trim())) && (
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Añada / Cosecha</span>
                  <input
                    type="text"
                    value={form.cosecha}
                    onChange={(e) => setForm({ ...form, cosecha: e.target.value })}
                    placeholder="Ej. 2021"
                    className="min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-sm font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </label>
              )}

              {(profile.showRegion || Boolean(form.region.trim())) && (
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Región</span>
                  <input
                    type="text"
                    value={form.region}
                    onChange={(e) => setForm({ ...form, region: e.target.value })}
                    placeholder="Valle de Uco, Mendoza"
                    className="min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </label>
              )}

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">{profile.volumeLabel}</span>
                <input
                  type="text"
                  value={form.volumen}
                  onChange={(e) => setForm({ ...form, volumen: e.target.value })}
                  placeholder={profile.volumePlaceholder}
                  className="min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">
                  {profile.isWine ? "Cantidad de botellas" : "Stock disponible (unidades)"}
                </span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={form.cantidad}
                  onChange={(e) => {
                    const nextQty = Math.max(0, Math.round(Number(e.target.value) || 0));
                    setForm({
                      ...form,
                      cantidad: nextQty,
                      ...(nextQty > 0 && form.outOfStock ? { outOfStock: false } : {}),
                    });
                  }}
                  className="min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-sm font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
              </label>

              <div className="sm:col-span-2">
                <ArticlePricingEditor
                  value={pricingValue}
                  onChange={handlePricingChange}
                />
              </div>

              <div className="sm:col-span-2 flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">
                  Código de barras / SKU (para Caja POS y escáner)
                </span>
                <div className="flex flex-wrap sm:flex-nowrap gap-2">
                  <input
                    type="text"
                    maxLength={64}
                    value={form.codigoBarra ?? ""}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        codigoBarra: e.target.value.slice(0, 64),
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        setForm((prev) => ({
                          ...prev,
                          codigoBarra: normalizeBarcode(prev.codigoBarra ?? ""),
                        }));
                      }
                    }}
                    placeholder="Escaneá con lector USB o generá un código interno..."
                    aria-label="Código de barras o SKU del producto"
                    className="flex-1 min-w-[180px] min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-sm font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        codigoBarra: generateInternalSku(prev),
                      }))
                    }
                    className="min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Generar SKU</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBarcodeScannerTarget("main")}
                    className="min-h-[42px] px-3 rounded-lg bg-[#171412] hover:bg-[#2F2A27] text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <ScanBarcode className="w-3.5 h-3.5" />
                    <span>Escanear</span>
                  </button>
                </div>
              </div>

              <div className="sm:col-span-2 flex items-center justify-between gap-3 rounded-xl border border-[#E6DFD5] bg-white px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#171412]">
                    Disponibilidad del producto
                  </p>
                  <p className="text-[11px] text-[#6E655F]">
                    {form.outOfStock
                      ? "Marcado como sin stock (no se podrá pedir en el catálogo público)."
                      : "Disponible en stock para venta y catálogo."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => {
                      const nextOut = !prev.outOfStock;
                      return {
                        ...prev,
                        outOfStock: nextOut,
                        cantidad: !nextOut && prev.cantidad === 0 ? 1 : prev.cantidad,
                      };
                    })
                  }
                  aria-pressed={Boolean(form.outOfStock)}
                  className={`min-h-[38px] px-3.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    form.outOfStock
                      ? "bg-[#FEF3C7] border-[#F59E0B]/50 text-[#92400E] hover:bg-[#ECFDF5] hover:border-[#A7F3D0] hover:text-[#065F46]"
                      : "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46] hover:bg-[#FFFBEB] hover:border-[#F59E0B]/40 hover:text-[#92400E]"
                  }`}
                >
                  {form.outOfStock ? (
                    <>
                      <PackageX className="w-4 h-4" />
                      <span>Sin stock</span>
                    </>
                  ) : (
                    <>
                      <PackageCheck className="w-4 h-4" />
                      <span>En stock</span>
                    </>
                  )}
                </button>
              </div>

              <div className="sm:col-span-2 flex flex-col gap-2 rounded-xl border border-[#E6DFD5] bg-white px-3.5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Proveedores (opcional)</span>
                  </span>
                  <span className="text-[11px] text-[#6E655F]">
                    {(form.supplierIds?.length ?? 0) === 0 && (form.supplierNames?.length ?? 0) === 0
                      ? "Sin asignar · podés elegir 0, 1 o más"
                      : `${Math.max(form.supplierIds?.length ?? 0, form.supplierNames?.length ?? 0)} asociado(s)`}
                  </span>
                </div>

                {suppliers.length === 0 ? (
                  <p className="text-[11px] text-[#6E655F]">
                    Cargá proveedores en la sección Proveedores para asociar este producto con uno o varios.
                  </p>
                ) : (
                  <>
                    {suppliers.length > 6 && (
                      <input
                        type="text"
                        value={supplierFilter}
                        onChange={(e) => setSupplierFilter(e.target.value)}
                        placeholder="Filtrar proveedores..."
                        className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                      />
                    )}
                    <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                      {suppliers
                        .filter((s) =>
                          !supplierFilter.trim()
                            ? true
                            : s.name
                                .toLowerCase()
                                .includes(supplierFilter.trim().toLowerCase())
                        )
                        .map((s) => {
                          const checked = Boolean(form.supplierIds?.includes(s.id));
                          return (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => toggleFormSupplier(s)}
                              aria-pressed={checked}
                              className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                                checked
                                  ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                                  : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] hover:border-[#7A1C2E]/60"
                              }`}
                            >
                              {checked && <Check className="w-3 h-3 shrink-0" />}
                              <span>{s.name}</span>
                            </button>
                          );
                        })}
                    </div>
                  </>
                )}

                {(form.supplierNames ?? [])
                  .filter((n) => !suppliers.some((s) => s.name === n))
                  .map((legacyName) => (
                    <div
                      key={legacyName}
                      className="inline-flex items-center gap-1.5 self-start text-[11px] px-2 py-1 rounded-md border border-[#E6DFD5] bg-[#FAF8F5] text-[#6E655F]"
                    >
                      <span>Anterior: {legacyName}</span>
                      <button
                        type="button"
                        onClick={() => removeLegacySupplier(legacyName, false)}
                        aria-label={`Quitar ${legacyName}`}
                        className="text-[#B91C1C] hover:opacity-80"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
              </div>

              <label className="sm:col-span-2 flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">Notas / Detalles</span>
                <textarea
                  rows={2}
                  value={form.notas}
                  onChange={(e) => setForm({ ...form, notas: e.target.value })}
                  className="p-3 rounded-lg border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
              </label>
            </div>
          </div>

          {/* Subproductos / Cepas Section */}
          <div
            ref={variantsSectionRef}
            className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#171412]">
                  {profile.variantsSectionTitle}
                </h3>
                <p className="text-xs text-[#6E655F]">
                  {variantsList.length === 0
                    ? profile.variantsSectionHint
                    : `${variantsList.length} ${variantsList.length === 1 ? "variante cargada" : "variantes cargadas"} · Cada una puede mantener el precio general o usar su propia foto.`}
                </p>
              </div>

              {variantsList.length === 0 && (
                <button
                  type="button"
                  onClick={handleEnableVariants}
                  className="min-h-[40px] px-4 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>
                    {profile.isWine
                      ? "Crear subproductos / cepas"
                      : "Crear variantes / presentaciones"}
                  </span>
                </button>
              )}
            </div>

            {variantsList.length > 0 && (
              <>
                {/* Quick add bar + preset cepa buttons */}
                <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3 flex flex-col gap-2.5">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={newVariantLabel}
                      maxLength={120}
                      onChange={(e) => setNewVariantLabel(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddVariant(newVariantLabel);
                        }
                      }}
                      placeholder={
                        profile.isWine
                          ? "Nueva cepa o subproducto (ej. Malbec, Cabernet Franc, Blanco)..."
                          : "Nueva variante, sabor o tamaño (ej. 500 ml, Clásico, Picante)..."
                      }
                      aria-label="Nombre del nuevo subproducto o variante"
                      className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                    <button
                      type="button"
                      disabled={!newVariantLabel.trim() || variantsList.length >= 20}
                      onClick={() => handleAddVariant(newVariantLabel)}
                      className="min-h-[40px] px-3.5 rounded-lg bg-[#171412] text-white text-xs font-semibold hover:bg-[#2F2A27] transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{profile.isWine ? "Agregar cepa" : "Agregar variante"}</span>
                    </button>
                  </div>

                  {profile.isWine && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-medium text-[#6E655F] mr-1">
                        Rápido:
                      </span>
                      {COMMON_CEPA_PRESETS.filter(
                        (preset) =>
                          !variantsList.some(
                            (v) => v.label.trim().toLowerCase() === preset.toLowerCase()
                          )
                      )
                        .slice(0, 9)
                        .map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            disabled={variantsList.length >= 20}
                            onClick={() => handleAddVariant(preset)}
                            className="min-h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:border-[#7A1C2E] hover:text-[#7A1C2E] text-[11px] font-medium text-[#171412] transition-colors inline-flex items-center gap-1"
                          >
                            <Plus className="w-3 h-3" />
                            <span>{preset}</span>
                          </button>
                        ))}
                    </div>
                  )}
                </div>

                {/* Variant Cards */}
                <div className="flex flex-col gap-3">
                  {variantsList.map((variant, idx) => {
                    const variantPreview = getWineVariantImage(variant, activePreview);
                    const hasCustomPhoto = Boolean(
                      variant.imageDataUrl?.trim() || variant.imageUrl?.trim()
                    );
                    const isSearchingThisVariant =
                      activeImageTargetVariantId === variant.id;
                    const isVariantOutOfStock = Boolean(variant.outOfStock);

                    return (
                      <div
                        key={variant.id}
                        className={`rounded-xl border p-3 flex flex-col sm:flex-row gap-3 transition-colors ${
                          isSearchingThisVariant
                            ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.03]"
                            : isVariantOutOfStock
                              ? "border-[#F59E0B]/50 bg-[#FFFBEB]/60"
                              : "border-[#E6DFD5] bg-[#FAF8F5]"
                        }`}
                      >
                        {/* Variant Photo Thumbnail */}
                        <div className="flex sm:flex-col items-center gap-2.5 shrink-0">
                          <div
                            className={`w-16 sm:w-20 aspect-[3/4] rounded-lg border border-[#E6DFD5] bg-white overflow-hidden flex items-center justify-center ${
                              isVariantOutOfStock ? "opacity-55 grayscale-[25%]" : ""
                            }`}
                          >
                            {variantPreview ? (
                              <img
                                src={variantPreview}
                                alt={`${form.nombre} ${variant.label}`}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <Wine className="w-6 h-6 text-[#C8B9AA]" />
                            )}
                          </div>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${
                              hasCustomPhoto
                                ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
                                : "bg-white border-[#E6DFD5] text-[#6E655F]"
                            }`}
                          >
                            {hasCustomPhoto ? "Foto propia" : "Foto principal"}
                          </span>
                        </div>

                        {/* Variant Fields & Photo Actions */}
                        <div className="flex-1 min-w-0 flex flex-col gap-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] font-semibold text-[#7A1C2E]">
                                Subproducto #{idx + 1}
                                {idx === 0 ? " (escaneado / base)" : ""}
                              </span>
                              {isVariantOutOfStock && (
                                <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#92400E]">
                                  Sin stock
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateVariant(variant.id, {
                                    outOfStock: !isVariantOutOfStock,
                                  })
                                }
                                aria-pressed={isVariantOutOfStock}
                                className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                                  isVariantOutOfStock
                                    ? "bg-[#FEF3C7] border-[#F59E0B]/50 text-[#92400E] hover:bg-[#ECFDF5] hover:border-[#A7F3D0] hover:text-[#065F46]"
                                    : "bg-white border-[#E6DFD5] text-[#6E655F] hover:border-[#F59E0B]/50 hover:bg-[#FFFBEB] hover:text-[#92400E]"
                                }`}
                              >
                                {isVariantOutOfStock ? (
                                  <>
                                    <PackageCheck className="w-3.5 h-3.5" />
                                    <span>Reponer</span>
                                  </>
                                ) : (
                                  <>
                                    <PackageX className="w-3.5 h-3.5" />
                                    <span>Sin stock</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveVariant(variant.id)}
                                aria-label={`Quitar subproducto ${variant.label}`}
                                className="min-h-[32px] px-2 rounded-lg text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] inline-flex items-center gap-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Quitar</span>
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                            <label className="flex flex-col gap-1 lg:col-span-2">
                              <span className="text-[11px] font-medium text-[#6E655F]">
                                Cepa / Subproducto
                              </span>
                              <input
                                type="text"
                                required
                                maxLength={120}
                                value={variant.label}
                                onChange={(e) =>
                                  handleUpdateVariant(variant.id, {
                                    label: e.target.value,
                                  })
                                }
                                placeholder="Ej. Merlot, Malbec, Blanco..."
                                className="min-h-[38px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                              />
                            </label>

                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] font-medium text-[#6E655F]">
                                Categoría
                              </span>
                              <select
                                value={variant.tipo}
                                onChange={(e) =>
                                  handleUpdateVariant(variant.id, {
                                    tipo: e.target.value as WineCategory,
                                  })
                                }
                                className="min-h-[38px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                              >
                                {ARTICLE_CATEGORY_GROUPS.map((group) => (
                                  <optgroup key={group.label} label={group.label}>
                                    {group.items.map((c) => (
                                      <option key={c} value={c}>
                                        {c}
                                      </option>
                                    ))}
                                  </optgroup>
                                ))}
                                {customCategoriesOnly.length > 0 && (
                                  <optgroup label="Personalizadas">
                                    {customCategoriesOnly.map((c) => (
                                      <option key={c} value={c}>
                                        {c}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                              </select>
                            </label>

                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] font-medium text-[#6E655F]">
                                Precio (opcional)
                              </span>
                              <input
                                type="number"
                                min={0}
                                step={1}
                                value={variant.precio ?? ""}
                                onChange={(e) =>
                                  handleUpdateVariant(variant.id, {
                                    precio: e.target.value
                                      ? Math.round(Number(e.target.value))
                                      : null,
                                  })
                                }
                                placeholder={
                                  form.precio ? `Mismo ($${form.precio})` : "Mismo precio"
                                }
                                className="min-h-[38px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                              />
                            </label>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {(profile.showCosecha || Boolean(variant.cosecha?.trim())) && (
                              <input
                                type="text"
                                maxLength={32}
                                value={variant.cosecha ?? ""}
                                onChange={(e) =>
                                  handleUpdateVariant(variant.id, {
                                    cosecha: e.target.value,
                                  })
                                }
                                aria-label={`Año o cosecha de ${variant.label}`}
                                placeholder={`Año (ej. ${form.cosecha || "2022"})`}
                                className="w-28 min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                              />
                            )}

                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                maxLength={64}
                                value={variant.codigoBarra ?? ""}
                                onChange={(e) =>
                                  handleUpdateVariant(variant.id, {
                                    codigoBarra: e.target.value.slice(0, 64),
                                  })
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    handleUpdateVariant(variant.id, {
                                      codigoBarra: normalizeBarcode(variant.codigoBarra ?? ""),
                                    });
                                  }
                                }}
                                aria-label={`Código de barras de ${variant.label}`}
                                placeholder="Código barras / SKU"
                                className="w-36 min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateVariant(variant.id, {
                                    codigoBarra: generateInternalSku(form, variant.label),
                                  })
                                }
                                title="Generar SKU interno para esta cepa"
                                aria-label={`Generar SKU para ${variant.label}`}
                                className="min-h-[36px] min-w-[34px] rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] flex items-center justify-center text-[#7A1C2E]"
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setBarcodeScannerTarget(variant.id)}
                                title="Escanear código con cámara o lector"
                                aria-label={`Escanear código para ${variant.label}`}
                                className="min-h-[36px] min-w-[34px] rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] flex items-center justify-center text-[#171412]"
                              >
                                <ScanBarcode className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleSearchPhotoForVariant(variant)}
                              className="min-h-[36px] px-3 rounded-lg bg-[#7A1C2E] text-white text-xs font-medium hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Search className="w-3.5 h-3.5" />
                              <span>Buscar foto</span>
                            </button>

                            <label className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
                              <Camera className="w-3.5 h-3.5 text-[#7A1C2E]" />
                              <span>Subir / cambiar foto</span>
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => {
                                  void handleUploadVariantPhoto(
                                    variant.id,
                                    e.target.files?.[0]
                                  );
                                  e.currentTarget.value = "";
                                }}
                              />
                            </label>

                            {hasCustomPhoto && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateVariant(variant.id, {
                                    imageDataUrl: "",
                                    imageUrl: "",
                                  })
                                }
                                className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#6E655F] hover:text-[#171412] inline-flex items-center gap-1 whitespace-nowrap"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Usar foto principal</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* 10-Option Web / Google Images Picker */}
          <div
            ref={imagePickerSectionRef}
            className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#171412]">
                  {activeTargetVariant
                    ? `Buscar imagen para subproducto: ${activeTargetVariant.label} (10 opciones)`
                    : "Buscar imagen del producto (10 opciones)"}
                </h3>
                <p className="text-xs text-[#6E655F]">
                  {activeTargetVariant
                    ? `La foto que elijas se guardará directamente en «${activeTargetVariant.label}».`
                    : "Elegí la foto de botella que preferís para guardar en este producto."}
                </p>
              </div>
              <a
                href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(
                  (() => {
                    const base = (
                      imageQuery || [form.bodega, form.nombre, form.varietal].filter(Boolean).join(" ")
                    ).trim();
                    if (!base) return "vino";
                    return /\b(vino|wine|espumante|champagne)\b/i.test(base)
                      ? base
                      : `${base} vino`;
                  })()
                )}`}
                target="_blank"
                rel="noreferrer"
                className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <span>Ver en Google Imágenes</span>
                <ExternalLink className="w-3.5 h-3.5 text-[#6E655F]" />
              </a>
            </div>

            {variantsList.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 p-2 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5]">
                <span className="text-[11px] font-semibold text-[#6E655F] mr-1">
                  Aplicar foto a:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveImageTargetVariantId(null);
                    setImageAppliedFeedback(null);
                    const q = dedupeQueryWords(
                      [form.bodega, form.nombre, form.varietal].filter(Boolean).join(" ")
                    );
                    setHasEditedImageQuery(true);
                    setImageQuery(q);
                  }}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors ${
                    activeImageTargetVariantId === null
                      ? "bg-[#171412] text-white"
                      : "bg-white border border-[#E6DFD5] text-[#171412] hover:bg-[#F2EEE8]"
                  }`}
                >
                  Producto principal
                </button>
                {variantsList.map((v) => {
                  const isTarget = activeImageTargetVariantId === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => handleSearchPhotoForVariant(v)}
                      className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors ${
                        isTarget
                          ? "bg-[#7A1C2E] text-white"
                          : "bg-white border border-[#E6DFD5] text-[#171412] hover:border-[#7A1C2E]"
                      }`}
                    >
                      {v.label}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={imageQuery}
                onChange={(e) => {
                  setHasEditedImageQuery(true);
                  setImageQuery(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleImageSearch(
                      undefined,
                      activeTargetVariant?.label,
                      activeTargetVariant?.tipo
                    );
                  }
                }}
                aria-label="Consulta para buscar imágenes del vino"
                placeholder="Ej: Catena Zapata Malbec vino..."
                className="flex-1 min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
              <button
                type="button"
                disabled={searchingImages}
                onClick={() =>
                  void handleImageSearch(
                    undefined,
                    activeTargetVariant?.label,
                    activeTargetVariant?.tipo
                  )
                }
                className="min-h-[42px] px-4 rounded-lg bg-[#7A1C2E] text-white text-xs font-medium hover:bg-[#9E2A3F] transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                {searchingImages ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ImageIcon className="w-3.5 h-3.5" />
                )}
                <span>{searchingImages ? "Buscando 10 fotos..." : "Buscar 10 imágenes"}</span>
              </button>
            </div>

            {imageAppliedFeedback && (
              <div className="rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-2 flex items-center justify-between gap-2 text-xs font-medium text-[#065F46]">
                <span>{imageAppliedFeedback}</span>
                {activeTargetVariant && (
                  <button
                    type="button"
                    onClick={() =>
                      variantsSectionRef.current?.scrollIntoView({
                        behavior: "smooth",
                        block: "nearest",
                      })
                    }
                    className="font-semibold underline whitespace-nowrap"
                  >
                    Ver subproductos
                  </button>
                )}
              </div>
            )}

            {imageSearchError && (
              <p className="text-xs text-[#B91C1C]">{imageSearchError}</p>
            )}

            {searchingImages && imageOptions.length === 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {Array.from({ length: 10 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="aspect-[3/4] rounded-xl border border-[#E6DFD5] bg-[#F2EEE8] animate-pulse"
                  />
                ))}
              </div>
            )}

            {imageOptions.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {imageOptions.map((option, idx) => {
                  const targetUrl = activeTargetVariant
                    ? activeTargetVariant.imageUrl
                    : form.storeImageUrl;
                  const targetData = activeTargetVariant
                    ? activeTargetVariant.imageDataUrl
                    : form.storeImageDataUrl;
                  const isSelected =
                    selectedImageId === option.id ||
                    (targetUrl === option.imageUrl && Boolean(targetData));
                  const isApplying = applyingImageId === option.id;
                  const isBroken = brokenImageIds[option.id];

                  return (
                    <button
                      key={option.id}
                      type="button"
                      disabled={Boolean(applyingImageId)}
                      onClick={() => void handleSelectImageOption(option)}
                      className={`group relative rounded-xl border p-1.5 flex flex-col gap-1.5 text-left transition-colors min-h-[44px] ${
                        isSelected
                          ? "border-[#7A1C2E] ring-2 ring-[#7A1C2E]/25 bg-[#7A1C2E]/5"
                          : "border-[#E6DFD5] bg-[#FAF8F5] hover:border-[#7A1C2E]/60"
                      }`}
                    >
                      <div className="relative aspect-[3/4] w-full rounded-lg bg-white overflow-hidden flex items-center justify-center border border-[#F2EEE8]">
                        {!isBroken ? (
                          <img
                            src={option.thumbUrl || option.imageUrl}
                            alt={option.title}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setBrokenImageIds((prev) => ({
                                ...prev,
                                [option.id]: true,
                              }))
                            }
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <Wine className="w-6 h-6 text-[#C8B9AA]" />
                        )}

                        {isApplying && (
                          <div className="absolute inset-0 bg-black/55 text-white text-[11px] font-medium flex flex-col items-center justify-center gap-1">
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            <span>Cargando...</span>
                          </div>
                        )}

                        {isSelected && !isApplying && (
                          <div className="absolute top-1.5 right-1.5 w-6 h-6 rounded-md bg-[#7A1C2E] text-white flex items-center justify-center shadow">
                            <Check className="w-3.5 h-3.5" />
                          </div>
                        )}
                      </div>

                      <div className="px-0.5 flex flex-col gap-0.5">
                        <p className="text-[11px] font-medium text-[#171412] line-clamp-1">
                          {option.title}
                        </p>
                        <div className="flex items-center justify-between gap-1 text-[10px] text-[#6E655F]">
                          <span className="font-mono tabular-nums font-semibold text-[#171412]">
                            #{idx + 1}
                          </span>
                          <span className="truncate">
                            {option.sourceHost || "web"}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Store Enrichment Section (only wines / spirits / beers) */}
          {profile.showStoreEnrich && (
            <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#171412]">
                    Consultar precio y foto en vinotecas
                  </h3>
                  <p className="text-xs text-[#6E655F]">
                    Buscá foto del producto, detalles y precio de referencia en vinotecas online.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={searching}
                  onClick={handleStoreLookup}
                  className="min-h-[42px] px-4 rounded-lg bg-[#171412] text-white text-xs font-medium hover:bg-[#2F2A27] transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  {searching ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  <span>{searching ? "Buscando..." : "Buscar precio y foto"}</span>
                </button>
              </div>

              {unavailableSources.length > 0 && (
                <div className="flex items-start gap-2 text-[11px] text-[#6E655F]">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#9A5B13] shrink-0 mt-0.5" />
                  <span>
                    Sitios sin respuesta:{" "}
                    {unavailableSources.map((u) => `${u.fuente} (${u.motivo})`).join(" · ")}
                  </span>
                </div>
              )}

              {searchError && <p className="text-xs text-[#7A1C2E]">{searchError}</p>}

              {matches.length > 0 && (
                <div className="flex flex-col divide-y divide-[#F2EEE8]">
                  {matches.map((m, idx) => (
                    <div
                      key={`${m.fuente}-${m.titulo}-${idx}`}
                      className="py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {m.imagenUrl ? (
                          <img
                            src={m.imagenUrl}
                            alt={m.titulo}
                            referrerPolicy="no-referrer"
                            className="w-11 h-11 rounded-lg object-contain border border-[#E6DFD5] bg-[#FAF8F5] shrink-0"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-lg border border-[#E6DFD5] bg-[#F2EEE8] shrink-0" />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#171412] truncate">
                            {m.titulo}
                          </p>
                          <p className="text-[11px] text-[#6E655F] truncate">
                            {[m.bodega, m.fuente].filter(Boolean).join(" · ")}
                          </p>
                          {(m.region || m.crianza) && (
                            <p className="text-[11px] text-[#6E655F] truncate">
                              {[m.region, m.crianza].filter(Boolean).join(" · ")}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-mono font-semibold tabular-nums text-[#171412]">
                          {formatARS(m.precio)}
                        </span>
                        {m.productoUrl && (
                          <a
                            href={m.productoUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label="Abrir página del producto"
                            className="min-h-[36px] min-w-[36px] rounded-lg border border-[#E6DFD5] flex items-center justify-center text-[#6E655F] hover:text-[#171412]"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          disabled={applyingMatchIdx === idx}
                          onClick={() => applyMatch(m, idx)}
                          className="min-h-[36px] px-3 rounded-lg bg-[#7A1C2E] text-white text-xs font-medium hover:bg-[#9E2A3F] inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{applyingMatchIdx === idx ? "Aplicando..." : "Aplicar"}</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Audit Timestamps & Cost / Price History */}
          <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#171412] inline-flex items-center gap-1.5">
                <History className="w-4 h-4 text-[#7A1C2E]" />
                <span>Registro de creación, modificación y precios</span>
              </h3>
              <span className="text-[11px] font-mono text-[#6E655F]">
                {(form.priceHistory?.length ?? 0)} registro(s)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] px-3 py-2 flex items-center gap-2">
                <Clock className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                <div className="min-w-0">
                  <span className="text-[11px] text-[#6E655F] block">
                    Creado en inventario
                  </span>
                  <span className="font-mono font-semibold text-[#171412]">
                    {formatAuditDateTime(form.scannedAt)}
                  </span>
                </div>
              </div>
              <div className="rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] px-3 py-2 flex items-center gap-2">
                <Clock className="w-3.5 h-3.5 text-[#1E6B43] shrink-0" />
                <div className="min-w-0">
                  <span className="text-[11px] text-[#6E655F] block">
                    Última modificación
                  </span>
                  <span className="font-mono font-semibold text-[#171412]">
                    {formatAuditDateTime(form.updatedAt)}
                  </span>
                </div>
              </div>
            </div>

            {!form.priceHistory || form.priceHistory.length === 0 ? (
              <p className="text-xs text-[#6E655F]">
                Cada modificación que hagas en el costo, precio minorista o precio mayorista quedará registrada acá automáticamente con fecha y hora.
              </p>
            ) : (
              <div className="max-h-52 overflow-y-auto border border-[#E6DFD5] rounded-lg divide-y divide-[#F2EEE8]">
                {form.priceHistory.map((entry) => {
                  const costChanged = entry.previousCost !== entry.newCost;
                  const retailChanged =
                    entry.previousRetailPrice !== entry.newRetailPrice;
                  const wholesaleChanged =
                    entry.previousWholesalePrice !== entry.newWholesalePrice;
                  return (
                    <div
                      key={entry.id}
                      className="px-3 py-2 flex flex-col gap-1 text-xs bg-[#FAF8F5]/55"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#171412]">
                          {entry.source || "Actualización"}
                        </span>
                        <span className="font-mono text-[11px] text-[#6E655F]">
                          {formatAuditDateTime(entry.changedAt)}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-[#6E655F]">
                        {(costChanged || entry.newCost !== null) && (
                          <span>
                            Costo:{" "}
                            {entry.previousCost !== null
                              ? formatARS(entry.previousCost)
                              : "—"}{" "}
                            →{" "}
                            <strong className="text-[#171412]">
                              {entry.newCost !== null
                                ? formatARS(entry.newCost)
                                : "—"}
                            </strong>
                          </span>
                        )}
                        {(retailChanged || entry.newRetailPrice !== null) && (
                          <span>
                            Minorista:{" "}
                            {entry.previousRetailPrice !== null
                              ? formatARS(entry.previousRetailPrice)
                              : "—"}{" "}
                            →{" "}
                            <strong className="text-[#7A1C2E]">
                              {entry.newRetailPrice !== null
                                ? formatARS(entry.newRetailPrice)
                                : "—"}
                            </strong>
                          </span>
                        )}
                        {(wholesaleChanged ||
                          entry.newWholesalePrice !== null) && (
                          <span>
                            Mayorista:{" "}
                            {entry.previousWholesalePrice !== null
                              ? formatARS(entry.previousWholesalePrice)
                              : "—"}{" "}
                            →{" "}
                            <strong className="text-[#1E6B43]">
                              {entry.newWholesalePrice !== null
                                ? formatARS(entry.newWholesalePrice)
                                : "—"}
                            </strong>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sticky Action Footer */}
          <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#E6DFD5]">
            <button
              type="button"
              onClick={() => {
                onDelete(form.id);
                onClose();
              }}
              className="min-h-[44px] px-4 rounded-lg border border-[#E6DFD5] bg-white text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Trash2 className="w-4 h-4" />
              <span>{isNewDraft ? "Descartar foto" : "Eliminar"}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-lg border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] whitespace-nowrap"
              >
                {isNewDraft ? "Agregar al listado" : "Guardar cambios"}
              </button>
            </div>
          </div>
        </form>
      </div>

      {barcodeScannerTarget !== null && (
        <BarcodeCameraModal
          title="Asignar código de barras / SKU"
          subtitle="Apuntá la cámara al código de la botella o dispará con tu lector USB."
          onDetected={(code) => {
            if (barcodeScannerTarget === "main") {
              setForm((prev) => ({
                ...prev,
                codigoBarra: code,
              }));
            } else {
              handleUpdateVariant(barcodeScannerTarget, {
                codigoBarra: code,
              });
            }
          }}
          onClose={() => setBarcodeScannerTarget(null)}
        />
      )}
    </div>
  );
}
