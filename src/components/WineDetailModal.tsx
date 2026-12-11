import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Camera,
  Check,
  AlertTriangle,
  Clock,
  ExternalLink,
  Flag,
  Globe,
  History,
  Image as ImageIcon,
  PackageCheck,
  PackageX,
  Plus,
  RefreshCw,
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
  buildIndependentVariantName,
  getAvailableArticleCategories,
  getCategoryFieldProfile,
  inferBeverageCategory,
  saveCustomArticleCategory,
  type ImageSearchApiResponse,
  type ImageSearchOption,
  type StoreMatch,
  type UnavailableSource,
  type WineCategory,
  type WineItem,
} from "../types/wine";
import type { Supplier } from "../types/erp";
import type { PromotionRule, PromotionType } from "../types/promotions";
import {
  formatPromoRuleShortLabel,
  getPromotionsAffectingWine,
} from "../lib/promotionsEngine";
import { generateInternalSku, normalizeBarcode } from "../lib/barcodeUtils";
import { fetchProxiedImageAsDataUrl, formatARS } from "../lib/storage";
import { fetchEnrichWithCache } from "../lib/enrichCache";
import { authFetch } from "../lib/authFetch";
import { auth, formatFirestoreUserError, isVerifiedNonAnonymousUser } from "../lib/firebase";
import {
  classifyEanOrSku,
  normalizeVolumenCanonico,
} from "../lib/catalogIdentity";
import type { CatalogoGlobalDoc } from "../types/globalCatalog";
import {
  autocompleteFromGlobalCatalog,
  reportGlobalCatalogArticle,
} from "../lib/globalCatalogV2";
import ArticlePricingEditor, {
  type ArticlePricingValues,
} from "./ArticlePricingEditor";
import BarcodeCameraModal from "./BarcodeCameraModal";

interface WineDetailModalProps {
  wine: WineItem;
  suppliers?: Supplier[];
  promotions?: PromotionRule[];
  autoSearchImages?: boolean;
  isNewDraft?: boolean;
  disableGlobalCatalog?: boolean;
  onClose: () => void;
  onSave: (updated: WineItem) => void;
  onCreateIndependentVariant?: (newWine: WineItem) => Promise<void> | void;
  onDelete: (id: string) => void;
  onOpenPromoBuilderFromWine?: (wine: WineItem, type: PromotionType) => void;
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

interface IndependentVariantDraft {
  label: string;
  nombre: string;
  tipo: WineCategory;
  cosecha: string;
  volumen: string;
  precio: number | null;
  costo: number | null;
  cantidad: number;
  codigoBarra: string;
  codigoBarraCaja: string;
  unidadesPorCaja: number;
  imageDataUrl: string;
  imageUrl: string;
  useBasePhoto: boolean;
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
  promotions = [],
  autoSearchImages = false,
  isNewDraft = false,
  disableGlobalCatalog = false,
  onClose,
  onSave,
  onCreateIndependentVariant,
  onDelete,
  onOpenPromoBuilderFromWine,
}: WineDetailModalProps) {
  const [form, setForm] = useState<WineItem>({ ...wine });
  const [checkingGlobal, setCheckingGlobal] = useState(false);
  const [globalSyncMatch, setGlobalSyncMatch] =
    useState<CatalogoGlobalDoc | null>(null);
  const [globalSyncStatus, setGlobalSyncStatus] = useState<string | null>(null);
  const [reportDraft, setReportDraft] = useState("");
  const [showReportBox, setShowReportBox] = useState(false);
  const [sendingReport, setSendingReport] = useState(false);
  const [globalSyncSelected, setGlobalSyncSelected] = useState<
    Record<
      | "nombre"
      | "bodega"
      | "varietal"
      | "region"
      | "volumen"
      | "codigoBarra"
      | "codigoBarraCaja"
      | "unidadesPorCaja"
      | "foto",
      boolean
    >
  >({
    nombre: false,
    bodega: false,
    varietal: false,
    region: false,
    volumen: false,
    codigoBarra: false,
    codigoBarraCaja: false,
    unidadesPorCaja: false,
    foto: false,
  });
  const [extraCustomCategories, setExtraCustomCategories] = useState<string[]>([]);
  const [showNewCategoryInput, setShowNewCategoryInput] = useState(false);
  const [newCategoryDraft, setNewCategoryDraft] = useState("");
  const [showExtraSupplierPicker, setShowExtraSupplierPicker] = useState(false);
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
  const [pastedImageUrl, setPastedImageUrl] = useState("");
  const [applyingPastedUrl, setApplyingPastedUrl] = useState(false);
  const [newVariantLabel, setNewVariantLabel] = useState("");
  const [variantDraft, setVariantDraft] = useState<IndependentVariantDraft | null>(null);
  const [variantFeedback, setVariantFeedback] = useState<string | null>(null);
  const [creatingVariant, setCreatingVariant] = useState(false);
  const [imageTargetVariantDraft, setImageTargetVariantDraft] = useState(false);
  const [imageAppliedFeedback, setImageAppliedFeedback] = useState<string | null>(null);
  const [barcodeScannerTarget, setBarcodeScannerTarget] = useState<
    "main" | "box" | "variant_unit" | "variant_box" | null
  >(null);
  const imagePickerSectionRef = useRef<HTMLDivElement | null>(null);
  const variantsSectionRef = useRef<HTMLDivElement | null>(null);
  const autoTriggeredRef = useRef(false);

  const codeClassification = useMemo(
    () => classifyEanOrSku(form.codigoBarra ?? form.sku ?? ""),
    [form.codigoBarra, form.sku]
  );

  const handleCheckGlobalCatalog = async () => {
    if (checkingGlobal || disableGlobalCatalog) return;
    setCheckingGlobal(true);
    setGlobalSyncStatus(null);
    setGlobalSyncMatch(null);
    try {
      const lookup = await autocompleteFromGlobalCatalog({
        eanOrSku: form.codigoBarra,
        nombre: form.nombre,
        marca: form.bodega,
        volumen: form.volumen,
      });
      const match = lookup.exactMatch || lookup.suggestions[0] || null;
      if (!match) {
        setGlobalSyncStatus(
          "No se encontró coincidencia en la Base Global para este producto."
        );
        return;
      }
      const hasLocalPhoto = Boolean(
        form.storeImageDataUrl || form.scannedImageDataUrl || form.storeImageUrl
      );
      const hasGlobalPhoto = Boolean(match.imagenPath);
      setGlobalSyncSelected({
        nombre: !form.nombre?.trim() && Boolean(match.nombre?.trim()),
        bodega: !form.bodega?.trim() && Boolean(match.marca?.trim()),
        varietal: !form.varietal?.trim() && Boolean(match.varietal?.trim()),
        region: !form.region?.trim() && Boolean(match.region?.trim()),
        volumen: !form.volumen?.trim() && Boolean(match.volumen?.trim()),
        codigoBarra: !form.codigoBarra?.trim() && Boolean(match.eanUnidad?.trim()),
        codigoBarraCaja:
          !form.codigoBarraCaja?.trim() && Boolean(match.eanCaja?.trim()),
        unidadesPorCaja:
          !form.unidadesPorCaja && Boolean(match.unidadesPorCaja),
        foto: !hasLocalPhoto && hasGlobalPhoto,
      });
      setGlobalSyncMatch(match);
    } catch {
      setGlobalSyncStatus(
        "No se pudo consultar la Base Global en este momento."
      );
    } finally {
      setCheckingGlobal(false);
    }
  };

  const handleApplyGlobalFields = () => {
    if (!globalSyncMatch) return;
    const m = globalSyncMatch;
    const hasHttpImg = Boolean(m.imagenPath && m.imagenPath.startsWith("http"));
    setForm((prev) => ({
      ...prev,
      globalId: m.articleId,
      ...(globalSyncSelected.nombre && m.nombre ? { nombre: m.nombre } : {}),
      ...(globalSyncSelected.bodega && m.marca ? { bodega: m.marca } : {}),
      ...(globalSyncSelected.varietal && m.varietal ? { varietal: m.varietal } : {}),
      ...(globalSyncSelected.region && m.region ? { region: m.region } : {}),
      ...(globalSyncSelected.volumen && m.volumen ? { volumen: m.volumen } : {}),
      ...(globalSyncSelected.codigoBarra && m.eanUnidad
        ? { codigoBarra: m.eanUnidad, sku: "" }
        : {}),
      ...(globalSyncSelected.codigoBarraCaja && m.eanCaja
        ? { codigoBarraCaja: m.eanCaja }
        : {}),
      ...(globalSyncSelected.unidadesPorCaja && m.unidadesPorCaja
        ? { unidadesPorCaja: m.unidadesPorCaja }
        : {}),
      ...(globalSyncSelected.foto && m.imagenPath
        ? {
            imagenPath: m.imagenPath,
            ...(hasHttpImg ? { storeImageUrl: m.imagenPath, activeImage: "store" as const } : {}),
            enriched: true,
          }
        : {}),
    }));
    setGlobalSyncMatch(null);
    setGlobalSyncStatus(
      "Ficha descriptiva aplicada. Cosecha, precio, costo y stock permanecen privados. Tocá «Guardar cambios» para confirmar."
    );
  };

  const handleSendGlobalReport = async () => {
    const targetId = form.globalId || globalSyncMatch?.articleId || "";
    if (!targetId) {
      setGlobalSyncStatus("Primero vinculá o consultá un artículo de la Base Global.");
      return;
    }
    const currentUser = auth.currentUser;
    if (!currentUser || !isVerifiedNonAnonymousUser(currentUser)) {
      setGlobalSyncStatus("Verificá tu correo electrónico para poder enviar reportes.");
      return;
    }
    setSendingReport(true);
    try {
      await reportGlobalCatalogArticle({
        articleId: targetId,
        motivo: reportDraft,
        uid: currentUser.uid,
      });
      setShowReportBox(false);
      setReportDraft("");
      setGlobalSyncStatus("Reporte enviado a moderación de la Base Global.");
    } catch (err) {
      setGlobalSyncStatus(
        formatFirestoreUserError(err, "No se pudo enviar el reporte.")
      );
    } finally {
      setSendingReport(false);
    }
  };

  const profile = useMemo(() => getCategoryFieldProfile(form.tipo), [form.tipo]);

  const sortedSuppliers = useMemo(
    () => [...suppliers].sort((a, b) => a.name.localeCompare(b.name, "es")),
    [suppliers]
  );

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
      precioSugeridoBodega: form.precioSugeridoBodega ?? null,
    }),
    [
      form.costo,
      form.markupMode,
      form.markupValue,
      form.precio,
      form.wholesaleMarkupMode,
      form.wholesaleMarkupValue,
      form.precioMayorista,
      form.precioSugeridoBodega,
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
      precioSugeridoBodega: nextPricing.precioSugeridoBodega ?? null,
      fuentePrecio:
        nextPricing.precio !== prev.precio && nextPricing.precio !== null
          ? "Manual"
          : prev.fuentePrecio,
    }));
  };

  const handleSetPrimarySupplier = (supId: string) => {
    if (!supId) {
      setForm((prev) => ({
        ...prev,
        supplierIds: [],
        supplierNames: [],
      }));
      setShowExtraSupplierPicker(false);
      return;
    }
    const found = suppliers.find((s) => s.id === supId);
    if (!found) return;
    setForm((prev) => ({
      ...prev,
      supplierIds: [found.id],
      supplierNames: [found.name],
    }));
  };

  const handleAddExtraSupplier = (supId: string) => {
    if (!supId) return;
    const found = suppliers.find((s) => s.id === supId);
    if (!found) return;
    setForm((prev) => {
      const currentIds = Array.isArray(prev.supplierIds) ? prev.supplierIds : [];
      const currentNames = Array.isArray(prev.supplierNames) ? prev.supplierNames : [];
      if (currentIds.includes(found.id) || currentIds.length >= 50) return prev;
      return {
        ...prev,
        supplierIds: [...currentIds, found.id],
        supplierNames: Array.from(new Set([...currentNames, found.name])).slice(0, 50),
      };
    });
    setShowExtraSupplierPicker(false);
  };

  const handleRemoveSupplierById = (supId: string) => {
    const found = suppliers.find((s) => s.id === supId);
    setForm((prev) => ({
      ...prev,
      supplierIds: (prev.supplierIds ?? []).filter((id) => id !== supId),
      supplierNames: found
        ? (prev.supplierNames ?? []).filter((n) => n !== found.name)
        : prev.supplierNames,
    }));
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
        const res = await authFetch("/api/wine/images", {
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
    if (imageTargetVariantDraft && variantDraft) {
      setVariantDraft((prev) =>
        prev
          ? {
              ...prev,
              imageUrl: option.imageUrl,
              imageDataUrl: downloaded || prev.imageDataUrl,
              useBasePhoto: false,
            }
          : prev
      );
      setImageAppliedFeedback(
        `Foto aplicada a la nueva variante «${variantDraft.nombre || variantDraft.label}».`
      );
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

  const handleApplyPastedImageUrl = async () => {
    const cleanUrl = pastedImageUrl.trim();
    if (!cleanUrl || !cleanUrl.startsWith("http")) {
      setImageSearchError("Pegá un enlace válido que empiece con https:// o http://.");
      return;
    }
    setApplyingPastedUrl(true);
    setImageSearchError(null);
    setImageAppliedFeedback(null);
    const downloaded = await fetchProxiedImageAsDataUrl(cleanUrl, 8000);
    if (!downloaded) {
      setImageSearchError(
        "No se pudo descargar la imagen desde ese enlace. Probá abriendo la imagen en una pestaña o eligiendo otra."
      );
      setApplyingPastedUrl(false);
      return;
    }
    if (imageTargetVariantDraft && variantDraft) {
      setVariantDraft((prev) =>
        prev
          ? {
              ...prev,
              imageUrl: cleanUrl,
              imageDataUrl: downloaded,
              useBasePhoto: false,
            }
          : prev
      );
      setImageAppliedFeedback(
        `Foto pegada aplicada a la nueva variante «${variantDraft.nombre || variantDraft.label}».`
      );
    } else {
      setForm((prev) => ({
        ...prev,
        storeImageUrl: cleanUrl,
        storeImageDataUrl: downloaded,
        activeImage: "store",
        updatedAt: new Date().toISOString(),
      }));
      setImageAppliedFeedback("Foto pegada aplicada al producto principal.");
    }
    setPastedImageUrl("");
    setApplyingPastedUrl(false);
  };

  const handlePrepareVariantDraft = (labelRaw: string) => {
    const cleanLabel = labelRaw.trim().slice(0, 120);
    if (!cleanLabel) return;
    setVariantFeedback(null);
    setVariantDraft({
      label: cleanLabel,
      nombre: buildIndependentVariantName(form.nombre, form.varietal, cleanLabel),
      tipo: inferVariantTipo(cleanLabel, form.tipo),
      cosecha: form.cosecha.trim(),
      volumen: form.volumen.trim() || profile.defaultVolume,
      precio: form.precio,
      costo: form.costo ?? null,
      cantidad: Math.max(1, form.cantidad || 1),
      codigoBarra: "",
      codigoBarraCaja: "",
      unidadesPorCaja: form.unidadesPorCaja ?? 6,
      imageDataUrl: "",
      imageUrl: "",
      useBasePhoto: true,
    });
    setNewVariantLabel("");
  };

  const handleSearchPhotoForVariantDraft = () => {
    if (!variantDraft) return;
    const q = dedupeQueryWords(
      [form.bodega, variantDraft.nombre || form.nombre, variantDraft.label]
        .filter(Boolean)
        .join(" ")
    );
    setImageTargetVariantDraft(true);
    setHasEditedImageQuery(true);
    setImageQuery(q);
    imagePickerSectionRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
    void handleImageSearch(q, variantDraft.label, variantDraft.tipo);
  };

  const handleUploadVariantDraftPhoto = async (file: File | undefined) => {
    if (!file || !variantDraft) return;
    try {
      const compressed = await fileToCompressedDataUrl(file, 640);
      setVariantDraft((prev) =>
        prev
          ? {
              ...prev,
              imageDataUrl: compressed,
              imageUrl: "",
              useBasePhoto: false,
            }
          : prev
      );
    } catch {
      // Ignore invalid image files
    }
  };

  const handleCreateVariantArticle = async () => {
    if (!variantDraft) return;
    const cleanName = variantDraft.nombre.trim();
    if (!cleanName) return;

    setCreatingVariant(true);
    setVariantFeedback(null);
    try {
      const nowIso = new Date().toISOString();
      const supplierById = new Map(suppliers.map((s) => [s.id, s.name]));
      const cleanSupplierIds = Array.isArray(form.supplierIds)
        ? Array.from(new Set(form.supplierIds.filter(Boolean))).slice(0, 50)
        : [];
      const syncedNames = cleanSupplierIds
        .map((id) => supplierById.get(id))
        .filter((v): v is string => Boolean(v));
      const cleanSupplierNames = Array.from(
        new Set([...syncedNames, ...(form.supplierNames ?? [])].filter(Boolean))
      ).slice(0, 50);

      const safeCantidad = Math.min(
        100_000,
        Math.max(0, Math.round(Number(variantDraft.cantidad) || 0))
      );
      const useOwnImg = !variantDraft.useBasePhoto && Boolean(variantDraft.imageDataUrl || variantDraft.imageUrl);

      const rawArticle: WineItem = {
        id: `wine_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        nombre: cleanName,
        bodega: form.bodega.trim(),
        varietal: variantDraft.label.trim(),
        tipo: variantDraft.tipo,
        cosecha: variantDraft.cosecha.trim(),
        region: form.region.trim(),
        volumen: variantDraft.volumen.trim() || form.volumen.trim() || "750 ml",
        costo: variantDraft.costo,
        markupMode: form.markupMode ?? "percent",
        markupValue: form.markupValue ?? null,
        precio: variantDraft.precio,
        wholesaleMarkupMode: form.wholesaleMarkupMode ?? "percent",
        wholesaleMarkupValue: form.wholesaleMarkupValue ?? null,
        precioMayorista:
          variantDraft.precio !== null && form.precio && form.precio > 0 && form.precioMayorista
            ? Math.round((variantDraft.precio / form.precio) * form.precioMayorista)
            : form.precioMayorista ?? null,
        precioSugeridoBodega: form.precioSugeridoBodega ?? null,
        precioEtiqueta: form.precioEtiqueta,
        cantidad: safeCantidad,
        fuentePrecio: variantDraft.precio !== null ? form.fuentePrecio || "Manual" : "",
        productoUrl: "",
        notas: form.notas.trim(),
        scannedImageDataUrl: useOwnImg ? "" : form.scannedImageDataUrl,
        storeImageDataUrl: useOwnImg ? variantDraft.imageDataUrl : form.storeImageDataUrl,
        storeImageUrl: useOwnImg ? variantDraft.imageUrl : form.storeImageUrl,
        activeImage: useOwnImg ? "store" : form.activeImage,
        scannedAt: nowIso,
        updatedAt: nowIso,
        enriched: false,
        outOfStock: safeCantidad === 0,
        ...(variantDraft.codigoBarra.trim()
          ? { codigoBarra: normalizeBarcode(variantDraft.codigoBarra.trim()) }
          : {}),
        ...(variantDraft.codigoBarraCaja.trim()
          ? {
              codigoBarraCaja: normalizeBarcode(variantDraft.codigoBarraCaja.trim()),
              unidadesPorCaja: Math.max(1, Math.round(variantDraft.unidadesPorCaja || 6)),
            }
          : { unidadesPorCaja: Math.max(1, Math.round(variantDraft.unidadesPorCaja || 6)) }),
        ...(cleanSupplierIds.length > 0 ? { supplierIds: cleanSupplierIds } : {}),
        ...(cleanSupplierNames.length > 0 ? { supplierNames: cleanSupplierNames } : {}),
      };

      const newWine = appendWinePriceHistoryIfChanged(
        null,
        rawArticle,
        `Variante independiente de ${form.nombre}`
      );

      if (onCreateIndependentVariant) {
        await onCreateIndependentVariant(newWine);
      } else {
        onSave(newWine);
      }

      setVariantFeedback(
        `Artículo independiente «${newWine.nombre}» creado con éxito (Bodega: ${newWine.bodega || "—"}).`
      );
      setVariantDraft(null);
      setImageTargetVariantDraft(false);
    } finally {
      setCreatingVariant(false);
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

  const handleRemoveMainPhoto = () => {
    setSelectedImageId(null);
    setForm((prev) => {
      const hasScanned = Boolean(prev.scannedImageDataUrl);
      const hasStore = Boolean(prev.storeImageDataUrl);
      if (hasScanned && hasStore) {
        if (prev.activeImage === "store") {
          return {
            ...prev,
            storeImageDataUrl: "",
            storeImageUrl: "",
            activeImage: "scanned",
            updatedAt: new Date().toISOString(),
          };
        }
        return {
          ...prev,
          scannedImageDataUrl: "",
          activeImage: "store",
          updatedAt: new Date().toISOString(),
        };
      }
      return {
        ...prev,
        scannedImageDataUrl: "",
        storeImageDataUrl: "",
        storeImageUrl: "",
        activeImage: "scanned",
        updatedAt: new Date().toISOString(),
      };
    });
    setImageAppliedFeedback("Foto eliminada. Presioná Guardar cambios para confirmar.");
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

    const codeInfo = classifyEanOrSku(form.codigoBarra ?? form.sku ?? "");
    const cleanCodigoBarra = codeInfo.kind === "ean" ? codeInfo.ean : codeInfo.kind === "sku" ? codeInfo.sku : "";
    const cleanSku = codeInfo.kind === "sku" ? codeInfo.sku : "";
    const cleanCodigoBarraCaja = String(form.codigoBarraCaja ?? "").replace(/\s+/g, "").slice(0, 64);
    const cleanUnidadesPorCaja = Math.min(
      10_000,
      Math.max(1, Math.round(Number(form.unidadesPorCaja) || 6))
    );

    const cleanCantidad = Math.min(
      100_000,
      Math.max(0, Math.round(Number(form.cantidad) || 0))
    );

    const candidate: WineItem = {
      ...form,
      volumen: normalizeVolumenCanonico(form.volumen, "750 ml"),
      cantidad: cleanCantidad,
      outOfStock: cleanCantidad === 0 ? true : Boolean(form.outOfStock),
      codigoBarra: cleanCodigoBarra,
      sku: cleanSku,
      codigoBarraCaja: cleanCodigoBarraCaja,
      unidadesPorCaja: cleanUnidadesPorCaja,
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

              <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setImageTargetVariantDraft(false);
                    imagePickerSectionRef.current?.scrollIntoView({
                      behavior: "smooth",
                      block: "nearest",
                    });
                    if (imageOptions.length === 0 && !searchingImages) {
                      void handleImageSearch();
                    }
                  }}
                  className="min-h-[42px] px-2 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center justify-center gap-1 transition-colors"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                  <span className="truncate">Buscar web</span>
                </button>

                <label className="min-h-[42px] px-2 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center justify-center gap-1 transition-colors cursor-pointer" title="Sacar foto directamente con la cámara del celular">
                  <Camera className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                  <span className="truncate">Cámara</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadMainPhoto(e.target.files?.[0]);
                      e.currentTarget.value = "";
                    }}
                  />
                </label>

                <label className="min-h-[42px] px-2 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center justify-center gap-1 transition-colors cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                  <span className="truncate">Subir foto</span>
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

                {(activePreview ||
                  form.scannedImageDataUrl ||
                  form.storeImageDataUrl ||
                  form.storeImageUrl) && (
                  <button
                    type="button"
                    onClick={handleRemoveMainPhoto}
                    className="col-span-3 min-h-[40px] px-3 rounded-lg border border-red-200 bg-red-50/70 hover:bg-red-100/80 text-xs font-semibold text-[#B91C1C] inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-4 h-4 shrink-0" />
                    <span>
                      {form.scannedImageDataUrl && form.storeImageDataUrl
                        ? form.activeImage === "store"
                          ? "Eliminar foto elegida"
                          : "Eliminar foto escaneada"
                        : "Eliminar foto"}
                    </span>
                  </button>
                )}
              </div>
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
                    const nextQty = Math.min(
                      100_000,
                      Math.max(0, Math.round(Number(e.target.value) || 0))
                    );
                    setForm({
                      ...form,
                      cantidad: nextQty,
                      outOfStock:
                        nextQty === 0
                          ? true
                          : form.outOfStock && form.cantidad === 0
                            ? false
                            : Boolean(form.outOfStock),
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
                  EAN o SKU (Campo único — conserva ceros a la izquierda)
                </span>
                <div className="flex flex-wrap sm:flex-nowrap gap-2">
                  <input
                    type="text"
                    maxLength={64}
                    value={form.codigoBarra ?? form.sku ?? ""}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        codigoBarra: e.target.value.slice(0, 64),
                      })
                    }
                    placeholder="Escaneá EAN-8 / EAN-13 o ingresá SKU privado..."
                    aria-label="EAN o SKU del producto"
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
                {codeClassification.kind === "ean" && (
                  <span className="text-[11px] font-medium text-[#1E6B43]">
                    EAN válido ({codeClassification.ean.length} dígitos · clave global).
                  </span>
                )}
                {codeClassification.kind === "sku" && (
                  <span className={`text-[11px] font-medium ${codeClassification.warning ? "text-[#92400E]" : "text-[#6E655F]"}`}>
                    {codeClassification.warning || "SKU privado del comercio (no se envía como EAN global)."}
                  </span>
                )}
              </div>

              <div className="sm:col-span-2 flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">
                  Código de barras de caja / pack y equivalencia (POS y Compras)
                </span>
                <div className="flex flex-wrap sm:flex-nowrap gap-2 items-center">
                  <input
                    type="text"
                    maxLength={64}
                    value={form.codigoBarraCaja ?? ""}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        codigoBarraCaja: e.target.value.slice(0, 64),
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        setForm((prev) => ({
                          ...prev,
                          codigoBarraCaja: normalizeBarcode(prev.codigoBarraCaja ?? ""),
                        }));
                      }
                    }}
                    placeholder="Escaneá código de caja o pack (ITF-14 / EAN)..."
                    aria-label="Código de barras de caja o pack del producto"
                    className="flex-1 min-w-[160px] min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-sm font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs text-[#6E655F] whitespace-nowrap">Unid/Caja:</span>
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      value={form.unidadesPorCaja ?? 6}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          unidadesPorCaja: Math.min(
                            10_000,
                            Math.max(1, Math.round(Number(e.target.value) || 1))
                          ),
                        })
                      }
                      aria-label="Unidades por caja o pack"
                      className="w-[78px] min-h-[42px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-sm font-mono font-semibold tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setBarcodeScannerTarget("box")}
                    className="min-h-[42px] px-3 rounded-lg bg-[#171412] hover:bg-[#2F2A27] text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <ScanBarcode className="w-3.5 h-3.5" />
                    <span>Escanear caja</span>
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

              <div className="sm:col-span-2 flex flex-col gap-2 rounded-xl border border-[#E6DFD5] bg-white px-3.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Proveedor (opcional)</span>
                  </span>
                  {sortedSuppliers.length > 0 && (form.supplierIds?.length ?? 0) >= 1 && (
                    <button
                      type="button"
                      onClick={() => setShowExtraSupplierPicker((v) => !v)}
                      className="text-[11px] font-semibold text-[#7A1C2E] hover:underline"
                    >
                      {showExtraSupplierPicker ? "Ocultar adicional" : "+ Agregar otro proveedor"}
                    </button>
                  )}
                </div>

                {sortedSuppliers.length === 0 ? (
                  <p className="text-[11px] text-[#6E655F]">
                    Cargá proveedores en la sección Proveedores para asociarlos desde este desplegable.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {(form.supplierIds?.length ?? 0) <= 1 ? (
                      <select
                        value={form.supplierIds?.[0] ?? ""}
                        onChange={(e) => handleSetPrimarySupplier(e.target.value)}
                        aria-label="Seleccionar proveedor del producto"
                        className="w-full min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                      >
                        <option value="">— Sin proveedor asignado —</option>
                        {sortedSuppliers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {(form.supplierIds ?? []).map((sid) => {
                          const sup = sortedSuppliers.find((s) => s.id === sid);
                          const label = sup?.name || sid;
                          return (
                            <span
                              key={sid}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#7A1C2E]/30 bg-[#7A1C2E]/5 text-xs font-medium text-[#171412]"
                            >
                              <span>{label}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveSupplierById(sid)}
                                aria-label={`Quitar proveedor ${label}`}
                                className="text-[#B91C1C] hover:opacity-80"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {showExtraSupplierPicker && (
                      <select
                        value=""
                        onChange={(e) => handleAddExtraSupplier(e.target.value)}
                        aria-label="Agregar proveedor adicional"
                        className="w-full min-h-[38px] px-3 rounded-lg border border-[#7A1C2E]/40 bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                      >
                        <option value="">Elegí un proveedor adicional para sumar...</option>
                        {sortedSuppliers
                          .filter((s) => !(form.supplierIds ?? []).includes(s.id))
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                      </select>
                    )}
                  </div>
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

          {/* Selective Global Catalog Update Check */}
          {!disableGlobalCatalog && (
            <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Globe className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                  <div>
                    <h3 className="text-sm font-semibold text-[#171412]">
                      Base Global de Productos
                    </h3>
                    <p className="text-xs text-[#6E655F]">
                      Verificá si existen fotos, códigos de barra o ficha más completa sin tocar tu precio, costo ni stock actual.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={checkingGlobal}
                    onClick={() => void handleCheckGlobalCatalog()}
                    className="min-h-[38px] px-3.5 rounded-xl border border-[#7A1C2E]/35 bg-[#7A1C2E]/[0.06] hover:bg-[#7A1C2E]/10 text-xs font-semibold text-[#7A1C2E] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${checkingGlobal ? "animate-spin" : ""}`}
                    />
                    <span>
                      {checkingGlobal
                        ? "Consultando..."
                        : "Autocompletar desde Base Global"}
                    </span>
                  </button>

                  {(form.globalId || globalSyncMatch) && (
                    <button
                      type="button"
                      onClick={() => setShowReportBox((v) => !v)}
                      className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-medium text-[#6E655F] inline-flex items-center gap-1.5"
                    >
                      <Flag className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      <span>Reportar error</span>
                    </button>
                  )}
                </div>
              </div>

              {showReportBox && (
                <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 flex flex-col gap-2">
                  <p className="text-xs font-semibold text-[#92400E]">
                    Reportar error en ficha de Base Global
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      maxLength={500}
                      value={reportDraft}
                      onChange={(e) => setReportDraft(e.target.value)}
                      placeholder="Describí el error detectado (EAN, marca, volumen, nombre)..."
                      className="flex-1 min-h-[36px] px-3 rounded-lg border border-[#FDE68A] bg-white text-xs text-[#171412]"
                    />
                    <button
                      type="button"
                      disabled={sendingReport || reportDraft.trim().length < 3}
                      onClick={() => void handleSendGlobalReport()}
                      className="min-h-[36px] px-3 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      {sendingReport ? "Enviando..." : "Enviar reporte"}
                    </button>
                  </div>
                </div>
              )}

              {globalSyncStatus && (
                <p className="rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] px-3 py-2 text-xs text-[#57534E]">
                  {globalSyncStatus}
                </p>
              )}

              {globalSyncMatch && (
                <div className="rounded-xl border border-[#7A1C2E]/25 bg-[#FAF8F5] p-3.5 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[#171412]">
                      Coincidencia encontrada: <span className="text-[#7A1C2E]">{globalSyncMatch.nombre}</span>
                    </p>
                    <span className="text-[11px] font-medium text-[#1E6B43]">
                      Cosecha, precio, costo y stock permanecen privados
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {(
                      [
                        ["foto", "Foto del producto", globalSyncMatch.imagenPath ? "Disponible en Base Global" : ""],
                        ["bodega", "Marca / Bodega", globalSyncMatch.marca],
                        ["varietal", "Varietal / Tipo", globalSyncMatch.varietal],
                        ["region", "Región", globalSyncMatch.region],
                        ["volumen", "Volumen", globalSyncMatch.volumen],
                        ["codigoBarra", "EAN unidad", globalSyncMatch.eanUnidad],
                        ["codigoBarraCaja", "EAN caja", globalSyncMatch.eanCaja],
                        ["unidadesPorCaja", "Unidades por caja", globalSyncMatch.unidadesPorCaja ? String(globalSyncMatch.unidadesPorCaja) : ""],
                        ["nombre", "Nombre del producto", globalSyncMatch.nombre],
                      ] as const
                    )
                      .filter(([, , val]) => Boolean(val))
                      .map(([key, label, globalVal]) => (
                        <label
                          key={key}
                          className="flex items-start gap-2 rounded-lg border border-[#E6DFD5] bg-white px-2.5 py-2 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={globalSyncSelected[key]}
                            onChange={(e) =>
                              setGlobalSyncSelected((prev) => ({
                                ...prev,
                                [key]: e.target.checked,
                              }))
                            }
                            className="mt-0.5 w-3.5 h-3.5 accent-[#7A1C2E]"
                          />
                          <div className="min-w-0">
                            <p className="font-semibold text-[#171412]">{label}</p>
                            <p className="text-[11px] text-[#6E655F] truncate">
                              {globalVal}
                            </p>
                          </div>
                        </label>
                      ))}
                  </div>

                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setGlobalSyncMatch(null)}
                      className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#6E655F]"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyGlobalFields}
                      className="min-h-[36px] px-3.5 rounded-lg bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Aplicar campos seleccionados</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Independent Variant / Presentation Creator */}
          {!isNewDraft && (
            <div
              ref={variantsSectionRef}
              className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#171412]">
                    Crear variante o presentación como artículo independiente
                  </h3>
                  <p className="text-xs text-[#6E655F]">
                    Copia bodega, proveedor, categoría y márgenes de este artículo, creando un producto separado con código de barras, precio, stock y foto propios.
                  </p>
                </div>
              </div>

              {variantFeedback && (
                <div className="rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-2 text-xs font-medium text-[#1E6B43] flex items-center justify-between gap-2">
                  <span>{variantFeedback}</span>
                  <button
                    type="button"
                    onClick={() => setVariantFeedback(null)}
                    className="font-semibold opacity-75 hover:opacity-100"
                  >
                    Cerrar
                  </button>
                </div>
              )}

              {!variantDraft ? (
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
                          handlePrepareVariantDraft(newVariantLabel);
                        }
                      }}
                      placeholder={
                        profile.isWine
                          ? "Ej. Cabernet Sauvignon, Chardonnay, 375 ml..."
                          : "Ej. 500 ml, Sin alcohol, Lata 473 ml..."
                      }
                      aria-label="Nueva variante o presentación"
                      className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                    <button
                      type="button"
                      disabled={!newVariantLabel.trim()}
                      onClick={() => handlePrepareVariantDraft(newVariantLabel)}
                      className="min-h-[40px] px-3.5 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Preparar variante nueva</span>
                    </button>
                  </div>

                  {profile.isWine && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-medium text-[#6E655F] mr-1">
                        Rápido:
                      </span>
                      {COMMON_CEPA_PRESETS.filter(
                        (preset) =>
                          preset.toLowerCase() !== (form.varietal || "").trim().toLowerCase()
                      )
                        .slice(0, 8)
                        .map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => handlePrepareVariantDraft(preset)}
                            className="min-h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:border-[#7A1C2E] hover:text-[#7A1C2E] text-[11px] font-medium text-[#171412] transition-colors inline-flex items-center gap-1"
                          >
                            <Plus className="w-3 h-3" />
                            <span>{preset}</span>
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-[#7A1C2E]/35 bg-[#FAF8F5] p-3.5 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#7A1C2E]">
                        Nuevo artículo independiente · Hereda Bodega ({form.bodega || "—"}) y Proveedor
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setVariantDraft(null);
                        setImageTargetVariantDraft(false);
                      }}
                      className="text-xs font-medium text-[#6E655F] hover:text-[#171412]"
                    >
                      Cancelar variante
                    </button>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-3 items-start">
                    <div className="flex sm:flex-col items-center gap-2 shrink-0">
                      <div className="w-16 sm:w-20 aspect-[3/4] rounded-lg border border-[#E6DFD5] bg-white overflow-hidden flex items-center justify-center">
                        {(variantDraft.useBasePhoto
                          ? activePreview
                          : variantDraft.imageDataUrl || variantDraft.imageUrl) ? (
                          <img
                            src={
                              variantDraft.useBasePhoto
                                ? activePreview
                                : variantDraft.imageDataUrl || variantDraft.imageUrl
                            }
                            alt={variantDraft.nombre}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <Wine className="w-6 h-6 text-[#C8B9AA]" />
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={handleSearchPhotoForVariantDraft}
                        className="min-h-[30px] px-2 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-medium hover:bg-[#9E2A3F] whitespace-nowrap"
                      >
                        Buscar foto
                      </button>
                      <label className="min-h-[30px] px-2 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[11px] font-medium text-[#171412] cursor-pointer whitespace-nowrap inline-flex items-center">
                        <span>Subir foto</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            void handleUploadVariantDraftPhoto(e.target.files?.[0]);
                            e.currentTarget.value = "";
                          }}
                        />
                      </label>
                      {(variantDraft.useBasePhoto
                        ? Boolean(activePreview)
                        : Boolean(variantDraft.imageDataUrl || variantDraft.imageUrl)) && (
                        <button
                          type="button"
                          onClick={() =>
                            setVariantDraft((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    imageDataUrl: "",
                                    imageUrl: "",
                                    useBasePhoto: false,
                                  }
                                : prev
                            )
                          }
                          className="min-h-[30px] px-2 rounded-lg border border-red-200 bg-red-50/70 hover:bg-red-100/80 text-[11px] font-medium text-[#B91C1C] whitespace-nowrap inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Quitar</span>
                        </button>
                      )}
                    </div>

                    <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      <label className="flex flex-col gap-1 sm:col-span-2">
                        <span className="text-[11px] font-medium text-[#6E655F]">
                          Nombre del nuevo producto
                        </span>
                        <input
                          type="text"
                          value={variantDraft.nombre}
                          onChange={(e) =>
                            setVariantDraft((prev) =>
                              prev ? { ...prev, nombre: e.target.value } : prev
                            )
                          }
                          className="min-h-[38px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412]"
                        />
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium text-[#6E655F]">
                          Varietal / Presentación
                        </span>
                        <input
                          type="text"
                          value={variantDraft.label}
                          onChange={(e) =>
                            setVariantDraft((prev) =>
                              prev ? { ...prev, label: e.target.value } : prev
                            )
                          }
                          className="min-h-[38px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                        />
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium text-[#6E655F]">
                          Categoría
                        </span>
                        <select
                          value={variantDraft.tipo}
                          onChange={(e) =>
                            setVariantDraft((prev) =>
                              prev ? { ...prev, tipo: e.target.value as WineCategory } : prev
                            )
                          }
                          className="min-h-[38px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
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
                        </select>
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium text-[#6E655F]">
                          Precio Minorista ($ ARS)
                        </span>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={variantDraft.precio ?? ""}
                          onChange={(e) => {
                            const nextPrice = e.target.value
                              ? Math.max(0, Math.round(Number(e.target.value)))
                              : null;
                            setVariantDraft((prev) =>
                              prev ? { ...prev, precio: nextPrice } : prev
                            );
                          }}
                          className="min-h-[38px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono tabular-nums text-[#171412]"
                        />
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium text-[#6E655F]">
                          Stock inicial
                        </span>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={variantDraft.cantidad}
                          onChange={(e) =>
                            setVariantDraft((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    cantidad: Math.max(0, Math.round(Number(e.target.value) || 0)),
                                  }
                                : prev
                            )
                          }
                          className="min-h-[38px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono tabular-nums text-[#171412]"
                        />
                      </label>

                      <div className="flex flex-col gap-1 sm:col-span-2 lg:col-span-3">
                        <span className="text-[11px] font-medium text-[#6E655F]">
                          Código de barras propio (Unidad)
                        </span>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            maxLength={64}
                            value={variantDraft.codigoBarra}
                            onChange={(e) =>
                              setVariantDraft((prev) =>
                                prev ? { ...prev, codigoBarra: e.target.value.slice(0, 64) } : prev
                              )
                            }
                            placeholder="Escaneá el código distinto de esta variante..."
                            className="flex-1 min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono tabular-nums text-[#171412]"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setVariantDraft((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      codigoBarra: generateInternalSku(form, prev.label),
                                    }
                                  : prev
                              )
                            }
                            title="Generar SKU"
                            className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#7A1C2E]"
                          >
                            SKU
                          </button>
                          <button
                            type="button"
                            onClick={() => setBarcodeScannerTarget("variant_unit")}
                            title="Escanear con cámara"
                            className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[#171412]"
                          >
                            <ScanBarcode className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-col gap-1 sm:col-span-2 lg:col-span-3">
                        <span className="text-[11px] font-medium text-[#6E655F]">
                          Código de barras de caja (opcional)
                        </span>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            maxLength={64}
                            value={variantDraft.codigoBarraCaja}
                            onChange={(e) =>
                              setVariantDraft((prev) =>
                                prev
                                  ? { ...prev, codigoBarraCaja: e.target.value.slice(0, 64) }
                                  : prev
                              )
                            }
                            placeholder="Código de caja o pack de esta variante..."
                            className="flex-1 min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono tabular-nums text-[#171412]"
                          />
                          <button
                            type="button"
                            onClick={() => setBarcodeScannerTarget("variant_box")}
                            title="Escanear código de caja"
                            className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[#171412]"
                          >
                            <ScanBarcode className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1 border-t border-[#E6DFD5]">
                    <button
                      type="button"
                      disabled={creatingVariant || !variantDraft.nombre.trim()}
                      onClick={() => void handleCreateVariantArticle()}
                      className="min-h-[38px] px-4 rounded-lg bg-[#1E6B43] hover:bg-[#175434] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {creatingVariant ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )}
                      <span>Crear artículo independiente</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 10-Option Web / Google Images Picker */}
          <div
            ref={imagePickerSectionRef}
            className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#171412]">
                  {imageTargetVariantDraft && variantDraft
                    ? `Buscar imagen para variante nueva: ${variantDraft.nombre} (10 opciones)`
                    : "Buscar imagen del producto (10 opciones)"}
                </h3>
                <p className="text-xs text-[#6E655F]">
                  {imageTargetVariantDraft && variantDraft
                    ? `La foto que elijas se guardará en la nueva variante independiente.`
                    : "Elegí la foto de botella que preferís para guardar en este producto."}
                </p>
              </div>
              <a
                href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(
                  (() => {
                    const base = (
                      imageQuery || [form.bodega, form.nombre, form.varietal].filter(Boolean).join(" ")
                    ).trim();
                    if (!base) return profile.isWine ? "vino" : "producto";
                    if (!profile.isWine) return base;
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

            {variantDraft && (
              <div className="flex flex-wrap items-center gap-1.5 p-2 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5]">
                <span className="text-[11px] font-semibold text-[#6E655F] mr-1">
                  Aplicar foto a:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setImageTargetVariantDraft(false);
                    setImageAppliedFeedback(null);
                  }}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors ${
                    !imageTargetVariantDraft
                      ? "bg-[#171412] text-white"
                      : "bg-white border border-[#E6DFD5] text-[#171412] hover:bg-[#F2EEE8]"
                  }`}
                >
                  Producto principal
                </button>
                <button
                  type="button"
                  onClick={() => setImageTargetVariantDraft(true)}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors ${
                    imageTargetVariantDraft
                      ? "bg-[#7A1C2E] text-white"
                      : "bg-white border border-[#E6DFD5] text-[#171412] hover:border-[#7A1C2E]"
                  }`}
                >
                  Nueva variante: {variantDraft.label}
                </button>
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
                      imageTargetVariantDraft && variantDraft ? variantDraft.label : undefined,
                      imageTargetVariantDraft && variantDraft ? variantDraft.tipo : undefined
                    );
                  }
                }}
                aria-label="Consulta para buscar imágenes del producto"
                placeholder={
                  profile.isWine
                    ? "Ej: Gimenez Riili Tío Excéntrico Corte de Tintas..."
                    : "Ej: Cerveza Patagonia Amber Lager 473 ml..."
                }
                className="flex-1 min-h-[42px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
              <button
                type="button"
                disabled={searchingImages}
                onClick={() =>
                  void handleImageSearch(
                    undefined,
                    imageTargetVariantDraft && variantDraft ? variantDraft.label : undefined,
                    imageTargetVariantDraft && variantDraft ? variantDraft.tipo : undefined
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

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                {
                  label: "Bodega/Marca + Nombre",
                  q: dedupeQueryWords([form.bodega, form.nombre].filter(Boolean).join(" ")),
                },
                {
                  label: "Solo Nombre",
                  q: form.nombre.trim(),
                },
                ...(form.varietal.trim()
                  ? [
                      {
                        label: "+ Varietal",
                        q: dedupeQueryWords(
                          [form.bodega, form.nombre, form.varietal].filter(Boolean).join(" ")
                        ),
                      },
                    ]
                  : []),
              ]
                .filter((preset) => Boolean(preset.q))
                .map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={searchingImages}
                    onClick={() => {
                      setHasEditedImageQuery(true);
                      setImageQuery(preset.q);
                      void handleImageSearch(
                        preset.q,
                        imageTargetVariantDraft && variantDraft ? variantDraft.label : undefined,
                        imageTargetVariantDraft && variantDraft ? variantDraft.tipo : undefined
                      );
                    }}
                    className="min-h-[28px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[11px] font-medium text-[#564243] transition-colors"
                  >
                    {preset.label}
                  </button>
                ))}
            </div>

            <div className="flex flex-col sm:flex-row gap-2 pt-1 border-t border-[#F2EEE8]">
              <input
                type="url"
                value={pastedImageUrl}
                onChange={(e) => setPastedImageUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleApplyPastedImageUrl();
                  }
                }}
                aria-label="Pegar enlace directo de imagen"
                placeholder="¿Encontraste la foto en Google Imágenes? Pegá acá la URL de la imagen..."
                className="flex-1 min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
              <button
                type="button"
                disabled={applyingPastedUrl || !pastedImageUrl.trim()}
                onClick={() => void handleApplyPastedImageUrl()}
                className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] whitespace-nowrap shrink-0 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
              >
                {applyingPastedUrl && <RefreshCw className="w-3 h-3 animate-spin" />}
                <span>{applyingPastedUrl ? "Cargando..." : "Usar enlace"}</span>
              </button>
            </div>

            {imageAppliedFeedback && (
              <div className="rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-2 flex items-center justify-between gap-2 text-xs font-medium text-[#065F46]">
                <span>{imageAppliedFeedback}</span>
                {imageTargetVariantDraft && (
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
                    Ver variante nueva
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
                  const targetUrl =
                    imageTargetVariantDraft && variantDraft
                      ? variantDraft.imageUrl
                      : form.storeImageUrl;
                  const targetData =
                    imageTargetVariantDraft && variantDraft
                      ? variantDraft.imageDataUrl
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

          {/* Promotions & Combos Quick Access */}
          {!isNewDraft && (
            <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#171412]">
                  <Tag className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Promociones y Combos</span>
                </div>
                {onOpenPromoBuilderFromWine && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onOpenPromoBuilderFromWine(form, "combo");
                        onClose();
                      }}
                      className="px-2.5 py-1 rounded-lg border border-[#7A1C2E]/30 bg-white hover:bg-[#7A1C2E]/5 text-[#7A1C2E] text-[11px] font-semibold"
                    >
                      + Crear Combo
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenPromoBuilderFromWine(form, "product_qty");
                        onClose();
                      }}
                      className="px-2.5 py-1 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[#171412] text-[11px] font-semibold"
                    >
                      + Promo Producto
                    </button>
                    {form.bodega.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenPromoBuilderFromWine(form, "winery_qty");
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[#171412] text-[11px] font-semibold"
                      >
                        + Promo Bodega {form.bodega.trim()}
                      </button>
                    )}
                    {form.tipo.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenPromoBuilderFromWine(form, "category_qty");
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[#171412] text-[11px] font-semibold"
                      >
                        + Promo Categoría {form.tipo.trim()}
                      </button>
                    )}
                  </div>
                )}
              </div>
              {(() => {
                const activeForWine = getPromotionsAffectingWine(
                  promotions,
                  form,
                  "pos"
                );
                if (activeForWine.length === 0) {
                  return (
                    <p className="text-[11px] text-[#6E655F]">
                      Este producto no participa aún en combos o reglas de descuento activas.
                    </p>
                  );
                }
                return (
                  <div className="flex flex-col gap-1">
                    {activeForWine.map((pr) => (
                      <div
                        key={pr.id}
                        className="text-xs bg-white border border-[#E6DFD5] rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2"
                      >
                        <span className="font-semibold text-[#171412] truncate">
                          {pr.name}
                        </span>
                        <span className="text-[11px] font-medium text-[#1E6B43] shrink-0">
                          {formatPromoRuleShortLabel(pr)}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}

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
          title={
            barcodeScannerTarget === "box" || barcodeScannerTarget === "variant_box"
              ? "Asignar código de barras de caja / pack"
              : "Asignar código de barras / SKU (unidad)"
          }
          subtitle={
            barcodeScannerTarget === "box" || barcodeScannerTarget === "variant_box"
              ? "Apuntá la cámara al código de la caja o dispará con tu lector USB."
              : "Apuntá la cámara al código de la botella o dispará con tu lector USB."
          }
          onDetected={(code) => {
            if (barcodeScannerTarget === "main") {
              setForm((prev) => ({
                ...prev,
                codigoBarra: code,
              }));
            } else if (barcodeScannerTarget === "box") {
              setForm((prev) => ({
                ...prev,
                codigoBarraCaja: code,
              }));
            } else if (barcodeScannerTarget === "variant_unit") {
              setVariantDraft((prev) =>
                prev ? { ...prev, codigoBarra: code } : prev
              );
            } else if (barcodeScannerTarget === "variant_box") {
              setVariantDraft((prev) =>
                prev ? { ...prev, codigoBarraCaja: code } : prev
              );
            }
          }}
          onClose={() => setBarcodeScannerTarget(null)}
        />
      )}
    </div>
  );
}
