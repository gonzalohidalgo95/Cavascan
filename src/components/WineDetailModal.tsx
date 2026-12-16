import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Building2,
  Camera,
  Check,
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
  appendWineChangeHistory,
  appendWinePriceHistoryIfChanged,
  buildIndependentVariantName,
  getAvailableArticleCategories,
  getCategoryFieldProfile,
  inferBeverageCategory,
  saveCustomArticleCategory,
  type ImageSearchApiResponse,
  type ImageSearchOption,
  type WineCategory,
  type WineChangeHistoryTipo,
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
import {
  GlobalCatalogOverlay,
  ImageSearchOverlay,
  VariantDraftOverlay,
  type IndependentVariantDraft,
} from "./WineDetailOverlays";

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

function formatCompactAuditTime(iso: string | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("es-AR", {
    day: "2-digit",
    month: "2-digit",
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
  const [processingImage, setProcessingImage] = useState(false);

  const [imageQuery, setImageQuery] = useState(() =>
    dedupeQueryWords([wine.bodega, wine.nombre, wine.varietal].filter(Boolean).join(" "))
  );
  const [hasEditedImageQuery, setHasEditedImageQuery] = useState(false);
  const [searchingImages, setSearchingImages] = useState(false);
  const [showImageSearchOverlay, setShowImageSearchOverlay] = useState(false);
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
      "Ficha descriptiva aplicada. Tocá «Guardar cambios» para confirmar."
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
    async (
      overrideQuery?: string,
      overrideVarietal?: string,
      overrideTipo?: WineCategory,
      openModal = true
    ) => {
      const q = (overrideQuery ?? imageQuery).trim();
      if (!q && !form.nombre.trim() && !form.bodega.trim()) {
        setImageSearchError("Completá el nombre o bodega para buscar imágenes.");
        return;
      }

      if (openModal) {
        setShowImageSearchOverlay(true);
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
    if (autoSearchImages) {
      setShowImageSearchOverlay(true);
      void handleImageSearch(undefined, undefined, undefined, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSearchImages]);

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
        "No se pudo descargar la imagen desde ese enlace."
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
    void handleImageSearch(q, variantDraft.label, variantDraft.tipo, true);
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
      const useOwnImg =
        !variantDraft.useBasePhoto &&
        Boolean(variantDraft.imageDataUrl || variantDraft.imageUrl);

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
          variantDraft.precio !== null &&
          form.precio &&
          form.precio > 0 &&
          form.precioMayorista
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
        `Variante «${newWine.nombre}» creada con éxito.`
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
      setImageAppliedFeedback("Foto cargada correctamente.");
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
    const cleanCodigoBarra =
      codeInfo.kind === "ean" ? codeInfo.ean : codeInfo.kind === "sku" ? codeInfo.sku : "";
    const cleanSku = codeInfo.kind === "sku" ? codeInfo.sku : "";
    const cleanCodigoBarraCaja = String(form.codigoBarraCaja ?? "")
      .replace(/\s+/g, "")
      .slice(0, 64);
    const cleanUnidadesPorCaja = Math.min(
      10_000,
      Math.max(1, Math.round(Number(form.unidadesPorCaja) || 6))
    );

    const cleanCantidad = Math.min(
      100_000,
      Math.max(0, Math.round(Number(form.cantidad) || 0))
    );

    let nextHistorial = Array.isArray(form.historialCambios)
      ? form.historialCambios
      : Array.isArray(wine.historialCambios)
        ? wine.historialCambios
        : [];
    const operatorLabel =
      auth.currentUser?.displayName?.trim() ||
      auth.currentUser?.email?.trim() ||
      "Operador";
    if (!isNewDraft) {
      if (wine.cantidad !== cleanCantidad) {
        nextHistorial = appendWineChangeHistory(nextHistorial, {
          tipo: cleanCantidad === 0 ? "sin_stock" : "stock",
          valorAnterior: wine.cantidad,
          valorNuevo: cleanCantidad,
          origen: "Ficha de producto",
          usuario: operatorLabel,
        });
      }
      if ((wine.costo ?? null) !== (form.costo ?? null)) {
        nextHistorial = appendWineChangeHistory(nextHistorial, {
          tipo: "costo",
          valorAnterior: wine.costo ?? null,
          valorNuevo: form.costo ?? null,
          origen: "Ficha de producto",
          usuario: operatorLabel,
        });
      }
      if ((wine.precio ?? null) !== (form.precio ?? null)) {
        nextHistorial = appendWineChangeHistory(nextHistorial, {
          tipo: "precio_venta",
          valorAnterior: wine.precio ?? null,
          valorNuevo: form.precio ?? null,
          origen: "Ficha de producto",
          usuario: operatorLabel,
        });
      }
    }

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
      historialCambios: nextHistorial,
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

  const combinedAuditRows = useMemo(() => {
    const tipoLabels: Record<WineChangeHistoryTipo, { label: string; isMoney: boolean }> = {
      stock: { label: "Stock", isMoney: false },
      costo: { label: "Costo", isMoney: true },
      precio_venta: { label: "Minorista", isMoney: true },
      sin_stock: { label: "Sin stock", isMoney: false },
      eliminado: { label: "Discontinuado", isMoney: false },
      restaurado: { label: "Restaurado", isMoney: false },
    };

    const fmtVal = (val: string | number | null, isMoney: boolean) => {
      if (val === null || val === undefined || val === "") return "—";
      if (typeof val === "number") {
        return isMoney ? formatARS(val) : String(val);
      }
      return val;
    };

    const rows: Array<{
      id: string;
      at: string;
      text: string;
      user?: string;
      tone: "burgundy" | "emerald" | "amber" | "red";
    }> = [];

    const auditEvents = form.historialCambios ?? [];
    for (const ev of auditEvents) {
      const meta = tipoLabels[ev.tipo] || tipoLabels.stock;
      const origin = ev.origen || "Edición";
      const prevStr = fmtVal(ev.valorAnterior, meta.isMoney);
      const nextStr = fmtVal(ev.valorNuevo, meta.isMoney);
      const detail =
        ev.valorAnterior !== null && ev.valorAnterior !== undefined && ev.valorAnterior !== ""
          ? `${meta.label}: ${prevStr} -> ${nextStr}`
          : `${meta.label} -> ${nextStr}`;
      rows.push({
        id: `hc_${ev.id}`,
        at: ev.fechaHora,
        text: `${origin}: ${detail}`,
        user: ev.usuario,
        tone:
          ev.tipo === "precio_venta" || ev.tipo === "restaurado"
            ? "emerald"
            : ev.tipo === "costo"
              ? "amber"
              : ev.tipo === "sin_stock" || ev.tipo === "eliminado"
                ? "red"
                : "burgundy",
      });
    }

    const priceEvents = form.priceHistory ?? [];
    for (const p of priceEvents) {
      const pMs = new Date(p.changedAt).getTime();
      const alreadyInAudit = auditEvents.some((ev) => {
        const evMs = new Date(ev.fechaHora).getTime();
        return (
          (ev.tipo === "costo" || ev.tipo === "precio_venta") &&
          Math.abs(evMs - pMs) <= 2500
        );
      });
      if (alreadyInAudit) continue;

      const parts: string[] = [];
      if (p.previousRetailPrice !== p.newRetailPrice && p.newRetailPrice !== null) {
        parts.push(`Minorista -> ${formatARS(p.newRetailPrice)}`);
      }
      if (p.previousCost !== p.newCost && p.newCost !== null) {
        parts.push(`Costo -> ${formatARS(p.newCost)}`);
      }
      if (p.previousWholesalePrice !== p.newWholesalePrice && p.newWholesalePrice !== null) {
        parts.push(`Mayorista -> ${formatARS(p.newWholesalePrice)}`);
      }
      if (parts.length === 0 && p.newRetailPrice !== null) {
        parts.push(`Minorista -> ${formatARS(p.newRetailPrice)}`);
      }
      rows.push({
        id: `ph_${p.id}`,
        at: p.changedAt,
        text: `${p.source || "Actualización"}: ${parts.join(" · ") || "Registro"}`,
        tone: "burgundy",
      });
    }

    return rows.sort((a, b) => (b.at || "").localeCompare(a.at || ""));
  }, [form.historialCambios, form.priceHistory]);

  const activePromosForWine = useMemo(
    () => getPromotionsAffectingWine(promotions, form, "pos"),
    [promotions, form]
  );

  const showWineMetaRow =
    profile.showVarietal ||
    profile.showCosecha ||
    profile.showRegion ||
    Boolean(form.varietal.trim()) ||
    Boolean(form.cosecha.trim()) ||
    Boolean(form.region.trim());

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-3"
      role="dialog"
      aria-modal="true"
      aria-label={`Detalle de ${form.nombre}`}
    >
      <div className="bg-[#FAF8F5] w-[95vw] max-w-[1440px] max-h-[94vh] rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] flex flex-col overflow-hidden shadow-2xl">
        {/* Header fijo */}
        <div className="px-4 sm:px-5 py-2.5 bg-white border-b border-[#E6DFD5] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-[#171412] truncate">
              {form.nombre || (isNewDraft ? "Cargar producto manualmente" : "Editar etiqueta")}
            </h2>
            <p className="text-xs text-[#6E655F] truncate">
              {isNewDraft
                ? "Conservando tu foto capturada · Completá los datos del producto"
                : "Completá los datos del producto"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="w-9 h-9 rounded-lg hover:bg-[#F2EEE8] flex items-center justify-center text-[#171412] shrink-0 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex-1 min-h-0 flex flex-col overflow-hidden"
        >
          {/* Cuerpo organizado en 3 franjas horizontales apiladas */}
          <div className="flex-1 min-h-0 flex flex-col gap-3 p-3 sm:p-4 overflow-y-auto">
            {/* FRANJA 1 (Superior): Imagen + Búsqueda Web (~36%) e Información Básica (~64%) */}
            <div className="grid grid-cols-1 lg:grid-cols-[36fr_64fr] gap-2.5 items-stretch shrink-0">
              {/* Tarjeta Izquierda (~36%): Imagen del producto + Buscar en Google */}
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Imagen del producto</span>
                  </span>
                  <a
                    href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(
                      (() => {
                        const base = (
                          imageQuery ||
                          [form.bodega, form.nombre, form.varietal].filter(Boolean).join(" ")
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
                    className="text-[11px] font-medium text-[#7A1C2E] hover:underline whitespace-nowrap shrink-0"
                  >
                    Ver en Google
                  </a>
                </div>

                <div className="flex gap-3 items-stretch flex-1">
                  {/* Preview compacto + 3 botones debajo */}
                  <div className="w-[116px] shrink-0 flex flex-col gap-1.5 justify-between">
                    <div className="relative aspect-square w-[116px] rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden flex items-center justify-center">
                      {activePreview ? (
                        <img
                          src={activePreview}
                          alt={form.nombre}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <Wine className="w-7 h-7 text-[#C8B9AA]" />
                      )}

                      {activePreview && (
                        <button
                          type="button"
                          onClick={handleRemoveMainPhoto}
                          title="Eliminar foto"
                          aria-label="Eliminar foto"
                          className="absolute top-1 right-1 w-6 h-6 rounded-md bg-white/90 hover:bg-red-50 border border-[#E6DFD5] text-[#B91C1C] flex items-center justify-center shadow-2xs"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}

                      {form.scannedImageDataUrl && form.storeImageDataUrl && (
                        <div className="absolute bottom-1 left-1 flex gap-0.5 p-0.5 rounded bg-white/90 border border-[#E6DFD5]">
                          <button
                            type="button"
                            onClick={() => setForm((p) => ({ ...p, activeImage: "scanned" }))}
                            className={`px-1 py-0.5 rounded text-[9px] font-semibold ${
                              form.activeImage === "scanned"
                                ? "bg-[#7A1C2E] text-white"
                                : "text-[#6E655F]"
                            }`}
                          >
                            Esc.
                          </button>
                          <button
                            type="button"
                            onClick={() => setForm((p) => ({ ...p, activeImage: "store" }))}
                            className={`px-1 py-0.5 rounded text-[9px] font-semibold ${
                              form.activeImage === "store"
                                ? "bg-[#7A1C2E] text-white"
                                : "text-[#6E655F]"
                            }`}
                          >
                            Web
                          </button>
                        </div>
                      )}

                      {form.scannedImageDataUrl && form.activeImage === "scanned" && (
                        <div className="absolute bottom-1 right-1 flex gap-0.5">
                          <button
                            type="button"
                            disabled={processingImage}
                            onClick={handleRotateImage}
                            title="Rotar 90°"
                            className="w-5 h-5 rounded bg-white/90 border border-[#E6DFD5] flex items-center justify-center text-[#171412]"
                          >
                            <RotateCw className="w-2.5 h-2.5" />
                          </button>
                          <button
                            type="button"
                            disabled={processingImage}
                            onClick={handleEnhanceImage}
                            title="Mejorar contraste"
                            className="w-5 h-5 rounded bg-white/90 border border-[#E6DFD5] flex items-center justify-center text-[#171412]"
                          >
                            <Sliders className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setImageTargetVariantDraft(false);
                          setShowImageSearchOverlay(true);
                          if (imageOptions.length === 0 && !searchingImages) {
                            void handleImageSearch(undefined, undefined, undefined, true);
                          }
                        }}
                        title="Buscar en galería web"
                        className="h-[30px] px-1 rounded-md border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[10px] font-semibold text-[#171412] inline-flex items-center justify-center gap-0.5 truncate"
                      >
                        <Search className="w-3 h-3 text-[#7A1C2E] shrink-0" />
                        <span className="truncate">Buscar</span>
                      </button>

                      <label
                        title="Sacar foto con cámara"
                        className="h-[30px] px-1 rounded-md border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[10px] font-semibold text-[#171412] inline-flex items-center justify-center gap-0.5 cursor-pointer truncate"
                      >
                        <Camera className="w-3 h-3 text-[#7A1C2E] shrink-0" />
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

                      <label
                        title="Subir archivo desde equipo"
                        className="h-[30px] px-1 rounded-md border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[10px] font-semibold text-[#171412] inline-flex items-center justify-center gap-0.5 cursor-pointer truncate"
                      >
                        <Upload className="w-3 h-3 text-[#7A1C2E] shrink-0" />
                        <span className="truncate">Subir</span>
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
                  </div>

                  {/* Derecha: Bloque Buscar en Google + Pegar URL */}
                  <div className="flex-1 min-w-0 flex flex-col justify-between gap-1.5">
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[11px] font-medium text-[#6E655F]">
                        Buscar en Google
                      </span>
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
                            void handleImageSearch(undefined, undefined, undefined, true);
                          }
                        }}
                        placeholder="Nombre o bodega..."
                        aria-label="Consulta para buscar imágenes en Google"
                        className="w-full h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                      />
                      <button
                        type="button"
                        disabled={searchingImages}
                        onClick={() => {
                          setImageTargetVariantDraft(false);
                          void handleImageSearch(undefined, undefined, undefined, true);
                        }}
                        className="w-full h-[32px] px-3 rounded-lg bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                      >
                        {searchingImages ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Search className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {searchingImages ? "Buscando..." : "Buscar 10 imágenes"}
                        </span>
                      </button>
                    </div>

                    <div className="flex flex-col gap-1">
                      <div className="flex gap-1.5">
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
                          aria-label="Pegar URL de la imagen"
                          placeholder="Pegar URL de la imagen..."
                          className="flex-1 min-w-0 h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[11px] text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                        />
                        <button
                          type="button"
                          disabled={applyingPastedUrl || !pastedImageUrl.trim()}
                          onClick={() => void handleApplyPastedImageUrl()}
                          className="h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[11px] font-semibold text-[#171412] whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          {applyingPastedUrl ? "..." : "Usar enlace"}
                        </button>
                      </div>
                      {(imageAppliedFeedback || imageSearchError || imageOptions.length > 0) && (
                        <div className="flex items-center justify-between gap-2 text-[11px] min-h-[16px]">
                          <span
                            className={`truncate ${
                              imageSearchError
                                ? "text-[#B91C1C]"
                                : imageAppliedFeedback
                                  ? "text-[#1E6B43] font-medium"
                                  : "text-[#6E655F]"
                            }`}
                          >
                            {imageSearchError ||
                              imageAppliedFeedback ||
                              `${imageOptions.length} fotos listas para elegir`}
                          </span>
                          {imageOptions.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setShowImageSearchOverlay(true)}
                              className="text-[11px] font-semibold text-[#7A1C2E] hover:underline whitespace-nowrap shrink-0"
                            >
                              Ver galería
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Tarjeta Derecha (~64%): Información Básica */}
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-3 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Información Básica</span>
                  </span>
                </div>

                {/* Fila 1: Categoría + Nombre del producto * + Proveedor (opcional) */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                  <div className="sm:col-span-4 flex flex-col gap-0.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-medium text-[#6E655F] truncate">
                        Categoría del artículo
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowNewCategoryInput((v) => !v)}
                        className="text-[10px] font-semibold text-[#7A1C2E] hover:underline whitespace-nowrap shrink-0"
                      >
                        {showNewCategoryInput ? "Cancelar" : "+ Nueva categoría"}
                      </button>
                    </div>
                    {showNewCategoryInput ? (
                      <div className="flex items-center gap-1">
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
                          placeholder="Nueva categoría..."
                          className="flex-1 min-w-0 h-[34px] px-2.5 rounded-lg border border-[#7A1C2E]/50 bg-white text-xs text-[#171412] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={!newCategoryDraft.trim()}
                          onClick={handleCreateCustomCategory}
                          className="h-[34px] px-2.5 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-semibold disabled:opacity-45 shrink-0"
                        >
                          Crear
                        </button>
                      </div>
                    ) : (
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
                        className="w-full h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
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
                    )}
                  </div>

                  <label className="sm:col-span-5 flex flex-col gap-0.5">
                    <span className="text-[11px] font-medium text-[#6E655F]">
                      Nombre del producto *
                    </span>
                    <input
                      type="text"
                      required
                      autoFocus={isNewDraft}
                      placeholder={isNewDraft ? profile.namePlaceholder : ""}
                      value={form.nombre}
                      onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                      className="w-full h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </label>

                  <div className="sm:col-span-3 flex flex-col gap-0.5 relative">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-medium text-[#6E655F] inline-flex items-center gap-1 truncate">
                        <Building2 className="w-3 h-3 text-[#7A1C2E] shrink-0" />
                        <span className="truncate">Proveedor (opcional)</span>
                      </span>
                      {sortedSuppliers.length > 0 && (form.supplierIds?.length ?? 0) >= 1 && (
                        <button
                          type="button"
                          onClick={() => setShowExtraSupplierPicker((v) => !v)}
                          className="text-[10px] font-semibold text-[#7A1C2E] hover:underline whitespace-nowrap shrink-0"
                        >
                          {showExtraSupplierPicker ? "Cerrar" : `+ Otro (${form.supplierIds?.length})`}
                        </button>
                      )}
                    </div>
                    {sortedSuppliers.length === 0 ? (
                      <div className="h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-[11px] text-[#6E655F] flex items-center truncate">
                        Sin proveedores cargados
                      </div>
                    ) : (form.supplierIds?.length ?? 0) <= 1 ? (
                      <select
                        value={form.supplierIds?.[0] ?? ""}
                        onChange={(e) => handleSetPrimarySupplier(e.target.value)}
                        aria-label="Seleccionar proveedor del producto"
                        className="w-full h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                      >
                        <option value="">— Sin proveedor —</option>
                        {sortedSuppliers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowExtraSupplierPicker((v) => !v)}
                        className="w-full h-[34px] px-2.5 rounded-lg border border-[#7A1C2E]/35 bg-[#7A1C2E]/5 text-xs font-semibold text-[#171412] text-left truncate"
                      >
                        {(form.supplierIds ?? [])
                          .map((sid) => sortedSuppliers.find((s) => s.id === sid)?.name || sid)
                          .join(", ")}
                      </button>
                    )}

                    {showExtraSupplierPicker && sortedSuppliers.length > 0 && (
                      <div className="absolute right-0 top-full mt-1 z-30 w-64 bg-white rounded-xl border border-[#E6DFD5] shadow-xl p-2.5 flex flex-col gap-2">
                        {(form.supplierIds?.length ?? 0) > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {(form.supplierIds ?? []).map((sid) => {
                              const sup = sortedSuppliers.find((s) => s.id === sid);
                              const label = sup?.name || sid;
                              return (
                                <span
                                  key={sid}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#7A1C2E]/30 bg-[#7A1C2E]/5 text-[11px] font-medium text-[#171412]"
                                >
                                  <span className="truncate max-w-[160px]">{label}</span>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveSupplierById(sid)}
                                    className="text-[#B91C1C]"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              );
                            })}
                          </div>
                        )}
                        <select
                          value=""
                          onChange={(e) => handleAddExtraSupplier(e.target.value)}
                          aria-label="Agregar proveedor adicional"
                          className="w-full h-[32px] px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                        >
                          <option value="">Sumar otro proveedor...</option>
                          {sortedSuppliers
                            .filter((s) => !(form.supplierIds ?? []).includes(s.id))
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}
                  </div>
                </div>

                {/* Fila 2: Marca / Bodega + Peso / Presentación + Stock (unidades) + Disponibilidad para venta */}
                <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end">
                  <label className="col-span-2 sm:col-span-4 flex flex-col gap-0.5">
                    <span className="text-[11px] font-medium text-[#6E655F] truncate">
                      {profile.isWine ? "Marca / Bodega" : profile.brandLabel}
                    </span>
                    <input
                      type="text"
                      value={form.bodega}
                      placeholder={profile.brandPlaceholder}
                      onChange={(e) => setForm({ ...form, bodega: e.target.value })}
                      className="w-full h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </label>

                  <label className="sm:col-span-3 flex flex-col gap-0.5">
                    <span className="text-[11px] font-medium text-[#6E655F] truncate">
                      Peso / Presentación
                    </span>
                    <input
                      type="text"
                      value={form.volumen}
                      onChange={(e) => setForm({ ...form, volumen: e.target.value })}
                      placeholder={profile.volumePlaceholder}
                      className="w-full h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </label>

                  <label className="sm:col-span-2 flex flex-col gap-0.5">
                    <span className="text-[11px] font-medium text-[#6E655F] truncate">
                      Stock (unidades)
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
                      className="w-full h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono font-semibold tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </label>

                  <div className="col-span-2 sm:col-span-3 flex flex-col gap-0.5">
                    <span className="text-[11px] font-medium text-[#6E655F] truncate">
                      Disponibilidad para venta
                    </span>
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
                      className={`w-full h-[34px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                        form.outOfStock
                          ? "bg-[#FEF3C7] border-[#F59E0B]/50 text-[#92400E] hover:bg-[#ECFDF5] hover:border-[#A7F3D0] hover:text-[#065F46]"
                          : "bg-[#ECFDF5] border-[#A7F3D0] text-[#1E6B43] hover:bg-[#FFFBEB] hover:border-[#F59E0B]/40 hover:text-[#92400E]"
                      }`}
                    >
                      {form.outOfStock ? (
                        <>
                          <PackageX className="w-3.5 h-3.5 shrink-0" />
                          <span>Sin stock</span>
                        </>
                      ) : (
                        <>
                          <PackageCheck className="w-3.5 h-3.5 shrink-0" />
                          <span>✓ En stock</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Fila opcional compacta para Varietal, Añada y Región en bebidas */}
                {showWineMetaRow && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-0.5">
                    <label className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[11px] font-medium text-[#6E655F] shrink-0">
                        {profile.varietalLabel}:
                      </span>
                      <input
                        type="text"
                        value={form.varietal}
                        placeholder={profile.varietalPlaceholder}
                        onChange={(e) => setForm({ ...form, varietal: e.target.value })}
                        className="flex-1 min-w-0 h-[30px] px-2 rounded-md border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                      />
                    </label>

                    <label className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[11px] font-medium text-[#6E655F] shrink-0">
                        Añada:
                      </span>
                      <input
                        type="text"
                        value={form.cosecha}
                        placeholder="Ej. 2021"
                        onChange={(e) => setForm({ ...form, cosecha: e.target.value })}
                        className="flex-1 min-w-0 h-[30px] px-2 rounded-md border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                      />
                    </label>

                    <label className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[11px] font-medium text-[#6E655F] shrink-0">
                        Región:
                      </span>
                      <input
                        type="text"
                        value={form.region}
                        placeholder="Valle de Uco, Mendoza"
                        onChange={(e) => setForm({ ...form, region: e.target.value })}
                        className="flex-1 min-w-0 h-[30px] px-2 rounded-md border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                      />
                    </label>
                  </div>
                )}
              </div>
            </div>



            {/* FRANJA 2 (Central): Costos/Precios (50%) y Códigos/Detalles (50%) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 items-stretch shrink-0">
              {/* Tarjeta Izquierda (50%): Costos, Márgenes y Precios */}
              <ArticlePricingEditor
                value={pricingValue}
                onChange={handlePricingChange}
                layout="modal"
              />

              {/* Tarjeta Derecha (50%): Códigos de Barra, Detalles y Base Global */}
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-3 flex flex-col justify-between gap-2 h-full">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                    <ScanBarcode className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Códigos de Barra, Detalles y Base Global</span>
                  </span>
                  {codeClassification.kind === "ean" ? (
                    <span className="text-[11px] font-medium text-[#1E6B43] whitespace-nowrap">
                      EAN válido ({codeClassification.ean.length} dígitos)
                    </span>
                  ) : codeClassification.kind === "sku" ? (
                    <span
                      className={`text-[11px] font-medium whitespace-nowrap truncate max-w-[200px] ${
                        codeClassification.warning ? "text-[#92400E]" : "text-[#6E655F]"
                      }`}
                    >
                      {codeClassification.warning || "SKU privado"}
                    </span>
                  ) : null}
                </div>

                {/* Fila 1: EAN o SKU (Unidad) + [SKU] + [Escanear] */}
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-[#6E655F]">
                    EAN o SKU (Unidad)
                  </span>
                  <div className="flex items-center gap-1.5">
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
                      className="flex-1 min-w-0 h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          codigoBarra: generateInternalSku(prev),
                        }))
                      }
                      className="h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      <span>SKU</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setBarcodeScannerTarget("main")}
                      className="h-[34px] px-2.5 rounded-lg bg-[#171412] hover:bg-[#2F2A27] text-white text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <ScanBarcode className="w-3.5 h-3.5" />
                      <span>Escanear</span>
                    </button>
                  </div>
                </div>

                {/* Fila 2: Código de barras de caja + Unid/Caja + [Caja] */}
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-[#6E655F]">
                    Código de barras de caja
                  </span>
                  <div className="flex items-center gap-1.5">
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
                      placeholder="Código de caja o pack (ITF-14 / EAN)..."
                      aria-label="Código de barras de caja o pack del producto"
                      className="flex-1 min-w-0 h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                    />
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[11px] text-[#6E655F] whitespace-nowrap">
                        Unid/Caja
                      </span>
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
                        className="w-[60px] h-[34px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-center text-xs font-mono font-semibold tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setBarcodeScannerTarget("box")}
                      className="h-[34px] px-2.5 rounded-lg bg-[#171412] hover:bg-[#2F2A27] text-white text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <ScanBarcode className="w-3.5 h-3.5" />
                      <span>Caja</span>
                    </button>
                  </div>
                </div>

                {/* Fila 3: Notas / Detalles en una sola línea */}
                <label className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-[#6E655F]">
                    Notas / Detalles
                  </span>
                  <input
                    type="text"
                    value={form.notas}
                    onChange={(e) => setForm({ ...form, notas: e.target.value })}
                    placeholder="Crianza, notas de cata, ubicación en depósito o aclaraciones..."
                    className="w-full h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </label>

                {/* Fila 4: Botón compacto Autocompletar desde Base Global */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-2 min-w-0">
                    {!disableGlobalCatalog && (
                      <button
                        type="button"
                        disabled={checkingGlobal}
                        onClick={() => void handleCheckGlobalCatalog()}
                        className="h-[34px] px-3 rounded-lg border border-[#7A1C2E]/35 bg-[#7A1C2E]/[0.06] hover:bg-[#7A1C2E]/10 text-xs font-semibold text-[#7A1C2E] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                      >
                        <Globe className={`w-3.5 h-3.5 ${checkingGlobal ? "animate-spin" : ""}`} />
                        <span>
                          {checkingGlobal
                            ? "Consultando..."
                            : "Autocompletar desde Base Global"}
                        </span>
                      </button>
                    )}

                    {(form.globalId || globalSyncMatch) && !disableGlobalCatalog && (
                      <button
                        type="button"
                        onClick={() => setShowReportBox(true)}
                        className="h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-[11px] font-medium text-[#6E655F] inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <Flag className="w-3 h-3 text-[#7A1C2E]" />
                        <span>Reportar error</span>
                      </button>
                    )}
                  </div>

                  {globalSyncStatus && (
                    <span className="text-[11px] text-[#57534E] truncate max-w-[260px]">
                      {globalSyncStatus}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* FRANJA 3 (Inferior): Historial, Promociones y Variantes (3 tarjetas iguales, 33% c/u) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5 items-stretch shrink-0">
              {/* Tarjeta 1: Historial de cambios (N) */}
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-3 flex flex-col gap-1.5 min-h-[126px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 truncate">
                    <History className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                    <span>Historial de cambios ({combinedAuditRows.length})</span>
                  </span>
                </div>

                <div className="flex items-center gap-2 text-[10px] font-mono tabular-nums text-[#6E655F] truncate">
                  <span className="truncate">
                    Creado: <strong className="text-[#171412]">{formatAuditDateTime(form.scannedAt)}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">
                    Modificado: <strong className="text-[#1E6B43]">{formatAuditDateTime(form.updatedAt)}</strong>
                  </span>
                </div>

                <div className="h-[68px] overflow-y-auto border border-[#EFEAE2] rounded-lg divide-y divide-[#F2EEE8] bg-[#FAF8F5]/70">
                  {combinedAuditRows.length === 0 ? (
                    <div className="h-full px-2.5 flex items-center text-[11px] text-[#6E655F]">
                      Sin ediciones registradas aún.
                    </div>
                  ) : (
                    combinedAuditRows.map((row) => (
                      <div
                        key={row.id}
                        className="px-2.5 py-1 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span
                          className={`truncate font-medium ${
                            row.tone === "emerald"
                              ? "text-[#1E6B43]"
                              : row.tone === "red"
                                ? "text-[#B91C1C]"
                                : row.tone === "amber"
                                  ? "text-[#92400E]"
                                  : "text-[#171412]"
                          }`}
                          title={row.text}
                        >
                          {row.text}
                        </span>
                        <span className="font-mono tabular-nums text-[10px] text-[#6E655F] shrink-0">
                          {formatCompactAuditTime(row.at)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Tarjeta 2: Promociones y Combos */}
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-3 flex flex-col justify-between gap-1.5 min-h-[126px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Promociones y Combos</span>
                  </span>
                  {activePromosForWine.length > 0 && (
                    <span className="text-[10px] font-mono font-semibold text-[#1E6B43]">
                      {activePromosForWine.length} activa(s)
                    </span>
                  )}
                </div>

                {!isNewDraft && onOpenPromoBuilderFromWine ? (
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onOpenPromoBuilderFromWine(form, "combo");
                        onClose();
                      }}
                      className="h-[30px] px-2 rounded-lg border border-[#7A1C2E]/30 bg-[#7A1C2E]/[0.05] hover:bg-[#7A1C2E]/10 text-[#7A1C2E] text-[11px] font-semibold truncate"
                    >
                      + Crear Combo
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenPromoBuilderFromWine(form, "product_qty");
                        onClose();
                      }}
                      className="h-[30px] px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412] text-[11px] font-semibold truncate"
                    >
                      + Promo Producto
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenPromoBuilderFromWine(form, "category_qty");
                        onClose();
                      }}
                      className="h-[30px] px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412] text-[11px] font-semibold truncate"
                    >
                      + Promo Categoría
                    </button>
                  </div>
                ) : (
                  <p className="text-[11px] text-[#6E655F]">
                    Guardá el producto para asociarlo a combos o promos.
                  </p>
                )}

                <div className="h-[52px] overflow-y-auto border border-[#EFEAE2] rounded-lg bg-[#FAF8F5]/70 px-2.5 py-1 flex flex-col justify-center">
                  {activePromosForWine.length === 0 ? (
                    <span className="text-[11px] text-[#6E655F]">
                      Sin combos ni descuentos activos para este artículo.
                    </span>
                  ) : (
                    <div className="flex flex-col gap-0.5">
                      {activePromosForWine.map((pr) => (
                        <div
                          key={pr.id}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="font-semibold text-[#171412] truncate">
                            {pr.name}
                          </span>
                          <span className="font-mono text-[10px] font-semibold text-[#1E6B43] shrink-0">
                            {formatPromoRuleShortLabel(pr)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Tarjeta 3: Crear Variante */}
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-3 flex flex-col justify-between gap-1.5 min-h-[126px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Crear Variante</span>
                  </span>
                  {variantFeedback && (
                    <span className="text-[10px] font-semibold text-[#1E6B43] truncate max-w-[180px]">
                      {variantFeedback}
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-[#6E655F] truncate">
                  Crea un artículo independiente heredando bodega, proveedor y márgenes.
                </p>

                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    disabled={isNewDraft}
                    value={newVariantLabel}
                    maxLength={120}
                    onChange={(e) => setNewVariantLabel(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handlePrepareVariantDraft(newVariantLabel);
                      }
                    }}
                    placeholder="Ej. 500 ml, Lata 473 ml..."
                    aria-label="Nombre de la nueva variante o presentación"
                    className="flex-1 min-w-0 h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white disabled:opacity-50"
                  />
                  <button
                    type="button"
                    disabled={isNewDraft || !newVariantLabel.trim()}
                    onClick={() => handlePrepareVariantDraft(newVariantLabel)}
                    className="h-[34px] px-3 rounded-lg bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-45"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Preparar variante</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Footer fijo */}
          <div className="px-4 sm:px-5 py-2.5 bg-white border-t border-[#E6DFD5] flex items-center justify-between gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                onDelete(form.id);
                onClose();
              }}
              className="h-[38px] px-4 rounded-lg border border-red-200 bg-red-50/75 text-xs font-semibold text-[#B91C1C] hover:bg-red-100/80 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{isNewDraft ? "Descartar foto" : "Eliminar"}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-[38px] px-4 rounded-lg border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="h-[38px] px-5 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{isNewDraft ? "Agregar al listado" : "Guardar cambios"}</span>
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Overlays modales secundarios (sin alterar el layout fijo sin scroll del modal principal) */}
      <ImageSearchOverlay
        open={showImageSearchOverlay}
        form={form}
        isWineCategory={profile.isWine}
        imageQuery={imageQuery}
        onChangeImageQuery={(q) => {
          setHasEditedImageQuery(true);
          setImageQuery(q);
        }}
        searchingImages={searchingImages}
        imageOptions={imageOptions}
        imageSearchError={imageSearchError}
        imageAppliedFeedback={imageAppliedFeedback}
        applyingImageId={applyingImageId}
        selectedImageId={selectedImageId}
        brokenImageIds={brokenImageIds}
        onMarkBroken={(id) =>
          setBrokenImageIds((prev) => ({ ...prev, [id]: true }))
        }
        pastedImageUrl={pastedImageUrl}
        onChangePastedImageUrl={setPastedImageUrl}
        applyingPastedUrl={applyingPastedUrl}
        variantDraft={variantDraft}
        imageTargetVariantDraft={imageTargetVariantDraft}
        onChangeImageTargetVariantDraft={(v) => {
          setImageTargetVariantDraft(v);
          setImageAppliedFeedback(null);
        }}
        onRunSearch={(overrideQ) =>
          void handleImageSearch(
            overrideQ,
            imageTargetVariantDraft && variantDraft ? variantDraft.label : undefined,
            imageTargetVariantDraft && variantDraft ? variantDraft.tipo : undefined,
            true
          )
        }
        onSelectImageOption={(opt) => void handleSelectImageOption(opt)}
        onApplyPastedImageUrl={() => void handleApplyPastedImageUrl()}
        onClose={() => setShowImageSearchOverlay(false)}
        dedupeWords={dedupeQueryWords}
      />

      <GlobalCatalogOverlay
        globalSyncMatch={globalSyncMatch}
        globalSyncSelected={globalSyncSelected}
        onToggleField={(key, checked) =>
          setGlobalSyncSelected((prev) => ({ ...prev, [key]: checked }))
        }
        onApply={handleApplyGlobalFields}
        onCloseMatch={() => setGlobalSyncMatch(null)}
        showReportBox={showReportBox}
        reportDraft={reportDraft}
        onChangeReportDraft={setReportDraft}
        sendingReport={sendingReport}
        onSendReport={() => void handleSendGlobalReport()}
        onCloseReport={() => setShowReportBox(false)}
      />

      <VariantDraftOverlay
        variantDraft={variantDraft}
        form={form}
        activePreview={activePreview}
        creatingVariant={creatingVariant}
        onUpdateDraft={(updater) =>
          setVariantDraft((prev) => (prev ? updater(prev) : prev))
        }
        onSearchPhoto={handleSearchPhotoForVariantDraft}
        onUploadPhoto={(file) => void handleUploadVariantDraftPhoto(file)}
        onOpenScanner={(target) => setBarcodeScannerTarget(target)}
        onCreate={() => void handleCreateVariantArticle()}
        onCancel={() => {
          setVariantDraft(null);
          setImageTargetVariantDraft(false);
        }}
      />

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
