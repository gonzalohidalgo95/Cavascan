import { useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Camera,
  Check,
  Globe,
  ImagePlus,
  Plus,
  RefreshCw,
  ScanBarcode,
  Smartphone,
  Sparkles,
  Tag,
  Trash2,
} from "lucide-react";
import {
  ARTICLE_CATEGORY_GROUPS,
  WINE_CATEGORIES,
  appendWinePriceHistoryIfChanged,
  getAvailableArticleCategories,
  getCategoryFieldProfile,
  saveCustomArticleCategory,
  type WineCategory,
  type WineItem,
} from "../types/wine";
import type { Supplier } from "../types/erp";
import { generateInternalSku, normalizeBarcode } from "../lib/barcodeUtils";
import { compressDataUrlForFirestore } from "../lib/firestoreStore";
import { findStrictInventoryDuplicate } from "../lib/globalCatalog";
import { autocompleteFromGlobalCatalog } from "../lib/globalCatalogV2";
import {
  classifyEanOrSku,
  normalizeVolumenCanonico,
} from "../lib/catalogIdentity";
import { validateAndUploadImageToStorage } from "../lib/storageUpload";
import ArticlePricingEditor, {
  type ArticlePricingValues,
} from "./ArticlePricingEditor";
import ArticlePhotoCameraModal from "./ArticlePhotoCameraModal";
import BarcodeCameraModal from "./BarcodeCameraModal";
import GlobalCatalogModal from "./GlobalCatalogModal";

interface ManualArticleViewProps {
  wines: WineItem[];
  suppliers?: Supplier[];
  userUid?: string | null;
  isSuperAdmin?: boolean;
  disableGlobalCatalog?: boolean;
  globalAutocompleteRequestTick?: number;
  onAutocompletingGlobalChange?: (loading: boolean) => void;
  onCreateWine: (wine: WineItem) => Promise<void>;
  onOpenWineDetail: (wine: WineItem) => void;
  onGoToInventory: () => void;
}

export default function ManualArticleView({
  wines,
  suppliers = [],
  userUid = null,
  disableGlobalCatalog = false,
  globalAutocompleteRequestTick = 0,
  onAutocompletingGlobalChange,
  onCreateWine,
  onOpenWineDetail,
  onGoToInventory,
}: ManualArticleViewProps) {
  const [nombre, setNombre] = useState("");
  const [bodega, setBodega] = useState("");
  const [varietal, setVarietal] = useState("");
  const [tipo, setTipo] = useState<WineCategory>("Tinto");
  const [cosecha, setCosecha] = useState("");
  const [region, setRegion] = useState("");
  const [volumen, setVolumen] = useState("750 ml");
  const [hasEditedVolumen, setHasEditedVolumen] = useState(false);
  const [pricing, setPricing] = useState<ArticlePricingValues>({
    costo: null,
    markupMode: "percent",
    markupValue: 50,
    precio: null,
    wholesaleMarkupMode: "percent",
    wholesaleMarkupValue: 30,
    precioMayorista: null,
    precioSugeridoBodega: null,
  });
  const [precioEtiquetaStr, setPrecioEtiquetaStr] = useState("");
  const [cantidadStr, setCantidadStr] = useState("1");
  const [codigoBarra, setCodigoBarra] = useState("");
  const [codigoBarraCaja, setCodigoBarraCaja] = useState("");
  const [unidadesPorCajaStr, setUnidadesPorCajaStr] = useState("6");
  const [notas, setNotas] = useState("");
  const [imageDataUrl, setImageDataUrl] = useState("");
  const [imagenPath, setImagenPath] = useState("");
  const [linkedGlobalId, setLinkedGlobalId] = useState("");
  const [autocompletingGlobal, setAutocompletingGlobal] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [selectedSupplierIds, setSelectedSupplierIds] = useState<string[]>([]);
  const [showExtraSupplierPicker, setShowExtraSupplierPicker] = useState(false);
  const [extraCustomCategories, setExtraCustomCategories] = useState<string[]>([]);
  const [showNewCategoryInput, setShowNewCategoryInput] = useState(false);
  const [newCategoryDraft, setNewCategoryDraft] = useState("");

  const [saving, setSaving] = useState(false);
  const [showBarcodeCam, setShowBarcodeCam] = useState<"unit" | "box" | null>(null);
  const [showPhotoCameraModal, setShowPhotoCameraModal] = useState(false);
  const [showGlobalPicker, setShowGlobalPicker] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraDirectInputRef = useRef<HTMLInputElement | null>(null);
  const nombreInputRef = useRef<HTMLInputElement | null>(null);
  const lastHandledGlobalTickRef = useRef(0);

  const codeClassification = useMemo(
    () => classifyEanOrSku(codigoBarra),
    [codigoBarra]
  );

  const duplicateWarning = useMemo(() => {
    if (!nombre.trim() && !codigoBarra.trim()) return null;
    return findStrictInventoryDuplicate(
      { nombre, bodega, varietal, volumen, codigoBarra },
      wines
    );
  }, [bodega, codigoBarra, nombre, varietal, volumen, wines]);

  const profile = useMemo(() => getCategoryFieldProfile(tipo), [tipo]);

  const allAvailableCategories = useMemo(
    () => getAvailableArticleCategories(wines, extraCustomCategories),
    [wines, extraCustomCategories]
  );

  const customCategoriesOnly = useMemo(() => {
    const builtinSet = new Set<string>(
      WINE_CATEGORIES.map((c) => c.toLowerCase())
    );
    return allAvailableCategories.filter(
      (c) => !builtinSet.has(c.toLowerCase())
    );
  }, [allAvailableCategories]);

  const handleSelectCategory = (nextTipo: WineCategory) => {
    setTipo(nextTipo);
    if (!hasEditedVolumen) {
      setVolumen(getCategoryFieldProfile(nextTipo).defaultVolume);
    }
  };

  const handleCreateCustomCategory = () => {
    const saved = saveCustomArticleCategory(newCategoryDraft);
    if (!saved) return;
    setExtraCustomCategories((prev) =>
      prev.some((c) => c.toLowerCase() === saved.toLowerCase())
        ? prev
        : [...prev, saved]
    );
    handleSelectCategory(saved);
    setNewCategoryDraft("");
    setShowNewCategoryInput(false);
  };

  const sortedSuppliers = useMemo(
    () => [...suppliers].sort((a, b) => a.name.localeCompare(b.name, "es")),
    [suppliers]
  );

  const resetForm = () => {
    setNombre("");
    setBodega("");
    setVarietal("");
    setTipo("Tinto");
    setCosecha("");
    setRegion("");
    setVolumen("750 ml");
    setHasEditedVolumen(false);
    setPricing({
      costo: null,
      markupMode: "percent",
      markupValue: 50,
      precio: null,
      wholesaleMarkupMode: "percent",
      wholesaleMarkupValue: 30,
      precioMayorista: null,
      precioSugeridoBodega: null,
    });
    setPrecioEtiquetaStr("");
    setCantidadStr("1");
    setCodigoBarra("");
    setCodigoBarraCaja("");
    setUnidadesPorCajaStr("6");
    setNotas("");
    setImageDataUrl("");
    setImagenPath("");
    setLinkedGlobalId("");
    setSelectedSupplierIds([]);
    setShowExtraSupplierPicker(false);
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setNotice({ type: "err", text: "La imagen no debe superar los 2 MB." });
      e.target.value = "";
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type.toLowerCase())) {
      setNotice({ type: "err", text: "Formato inválido. Usá JPEG, PNG o WEBP." });
      e.target.value = "";
      return;
    }

    if (userUid) {
      setUploadingImage(true);
      try {
        const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
        const path = `comercios/${userUid}/articulos/art_${Date.now()}.${ext}`;
        const uploaded = await validateAndUploadImageToStorage(file, path);
        setImagenPath(uploaded.downloadUrl);
      } catch {
        // Fallback to compressed preview if Storage bucket isn't enabled yet
      } finally {
        setUploadingImage(false);
      }
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      if (!raw) return;
      const compressed = await compressDataUrlForFirestore(raw, 140_000);
      setImageDataUrl(compressed || raw.slice(0, 140_000));
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleQuickAutocompleteGlobal = async () => {
    if (disableGlobalCatalog || autocompletingGlobal) return;
    if (!codigoBarra.trim() && !nombre.trim()) {
      setShowGlobalPicker(true);
      return;
    }
    setAutocompletingGlobal(true);
    onAutocompletingGlobalChange?.(true);
    setNotice(null);
    try {
      const lookup = await autocompleteFromGlobalCatalog({
        eanOrSku: codigoBarra.trim(),
        nombre: nombre.trim(),
        marca: bodega.trim(),
        volumen: volumen.trim(),
      });
      if (lookup.exactMatch) {
        const gp = lookup.exactMatch;
        setLinkedGlobalId(gp.articleId);
        setTipo(gp.categoria);
        setNombre(gp.nombre);
        setBodega(gp.marca || bodega);
        setVarietal(gp.varietal || varietal);
        setRegion(gp.region || region);
        setVolumen(gp.volumen || "750 ml");
        setHasEditedVolumen(true);
        if (gp.eanUnidad) setCodigoBarra(gp.eanUnidad);
        if (gp.eanCaja) setCodigoBarraCaja(gp.eanCaja);
        setUnidadesPorCajaStr(String(gp.unidadesPorCaja || 6));
        if (gp.imagenPath) setImagenPath(gp.imagenPath);
        setNotice({
          type: "ok",
          text: `Ficha vinculada desde Base Global («${gp.nombre}»). Tus precios y stock siguen siendo privados.`,
        });
      } else {
        setShowGlobalPicker(true);
      }
    } finally {
      setAutocompletingGlobal(false);
      onAutocompletingGlobalChange?.(false);
    }
  };

  const handleQuickAutocompleteGlobalRef = useRef(handleQuickAutocompleteGlobal);
  handleQuickAutocompleteGlobalRef.current = handleQuickAutocompleteGlobal;

  useEffect(() => {
    if (
      globalAutocompleteRequestTick > 0 &&
      globalAutocompleteRequestTick !== lastHandledGlobalTickRef.current
    ) {
      lastHandledGlobalTickRef.current = globalAutocompleteRequestTick;
      void handleQuickAutocompleteGlobalRef.current();
    }
  }, [globalAutocompleteRequestTick]);

  const handleGenerateSku = () => {
    const sku = generateInternalSku(
      { nombre: nombre || "ART", bodega, varietal },
      undefined
    );
    setCodigoBarra(sku);
  };

  const saveArticle = async (goInventoryAfter: boolean) => {
    const cleanName = nombre.trim();
    if (!cleanName) {
      setNotice({ type: "err", text: "Ingresá el nombre del artículo." });
      nombreInputRef.current?.focus();
      return;
    }

    setSaving(true);
    setNotice(null);
    const nowIso = new Date().toISOString();
    const parsedPrecio = pricing.precio;
    const parsedPrecioEtiqueta =
      precioEtiquetaStr.trim() !== "" && Number.isFinite(Number(precioEtiquetaStr))
        ? Math.max(0, Math.round(Number(precioEtiquetaStr)))
        : null;
    const parsedCantidad = Math.min(
      100_000,
      Math.max(0, Math.round(Number(cantidadStr) || 0))
    );

    const selectedSups = suppliers.filter((s) =>
      selectedSupplierIds.includes(s.id)
    );

    const codeInfo = classifyEanOrSku(codigoBarra);
    const canonicalVolumen = normalizeVolumenCanonico(
      volumen.trim() || profile.defaultVolume,
      profile.defaultVolume
    );

    const draftWine: WineItem = {
      id: `wine_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      ...(linkedGlobalId ? { globalId: linkedGlobalId } : {}),
      nombre: cleanName,
      bodega: bodega.trim(),
      varietal: profile.showVarietal ? varietal.trim() : "",
      tipo,
      cosecha: profile.showCosecha ? cosecha.trim() : "",
      region: profile.showRegion ? region.trim() : "",
      volumen: canonicalVolumen,
      costo: pricing.costo,
      markupMode: pricing.markupMode,
      markupValue: pricing.markupValue,
      precio: parsedPrecio,
      wholesaleMarkupMode: pricing.wholesaleMarkupMode,
      wholesaleMarkupValue: pricing.wholesaleMarkupValue,
      precioMayorista: pricing.precioMayorista,
      precioSugeridoBodega: pricing.precioSugeridoBodega ?? null,
      precioEtiqueta: parsedPrecioEtiqueta,
      cantidad: parsedCantidad,
      fuentePrecio: parsedPrecio !== null ? "Manual" : "",
      productoUrl: "",
      notas: notas.trim(),
      ...(imagenPath ? { imagenPath } : {}),
      scannedImageDataUrl: imageDataUrl,
      storeImageDataUrl: "",
      storeImageUrl: imagenPath.startsWith("http") ? imagenPath : "",
      activeImage: imagenPath.startsWith("http") && !imageDataUrl ? "store" : "scanned",
      scannedAt: nowIso,
      updatedAt: nowIso,
      enriched: Boolean(imagenPath),
      outOfStock: parsedCantidad === 0,
      ...(codeInfo.kind === "ean"
        ? { codigoBarra: codeInfo.ean, sku: "" }
        : codeInfo.kind === "sku"
          ? { codigoBarra: codeInfo.sku, sku: codeInfo.sku }
          : {}),
      ...(codigoBarraCaja.trim()
        ? {
            codigoBarraCaja: codigoBarraCaja.trim().replace(/\s+/g, "").slice(0, 64),
            unidadesPorCaja: Math.max(1, Math.round(Number(unidadesPorCajaStr) || 6)),
          }
        : {}),
      ...(selectedSups.length > 0
        ? {
            supplierIds: selectedSups.map((s) => s.id),
            supplierNames: selectedSups.map((s) => s.name),
          }
        : {}),
    };

    const newWine = appendWinePriceHistoryIfChanged(
      null,
      draftWine,
      "Alta manual"
    );

    try {
      await onCreateWine(newWine);
      resetForm();
      if (goInventoryAfter) {
        onGoToInventory();
      } else {
        setNotice({
          type: "ok",
          text: `«${newWine.nombre}» guardado en Artículos e Inventario (sincronizado con POS y Compras).`,
        });
        nombreInputRef.current?.focus();
      }
    } catch (err) {
      setNotice({
        type: "err",
        text:
          err instanceof Error ? err.message : "No se pudo guardar el artículo.",
      });
    } finally {
      setSaving(false);
    }
  };

  const previewPhotoUrl = imageDataUrl || (imagenPath.startsWith("http") ? imagenPath : "");

  return (
    <div className="lg:flex-1 lg:min-h-0 flex flex-col gap-2.5">
      {duplicateWarning && (
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-1.5 text-xs text-[#92400E] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span>
            <strong>Posible duplicado detectado:</strong> ya tenés «{duplicateWarning.nombre}»
            {duplicateWarning.bodega ? ` (${duplicateWarning.bodega})` : ""} en tu inventario.
          </span>
          <button
            type="button"
            onClick={() => onOpenWineDetail(duplicateWarning)}
            className="font-semibold underline hover:no-underline whitespace-nowrap"
          >
            Ver artículo existente
          </button>
        </div>
      )}

      {notice && (
        <div
          className={`rounded-xl border px-3.5 py-1.5 text-xs font-medium flex items-center justify-between gap-3 shrink-0 ${
            notice.type === "ok"
              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#1E6B43]"
              : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-current opacity-70 hover:opacity-100 font-semibold whitespace-nowrap"
          >
            Cerrar
          </button>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void saveArticle(false);
        }}
        className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto flex flex-col gap-2.5"
      >
        {/* Tarjeta 1: Datos del Producto */}
        <section className="bg-white border border-[#E6DFD5] rounded-2xl p-3.5 flex flex-col gap-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-[#7A1C2E]" />
              <span>Datos del Producto</span>
            </h2>
            {linkedGlobalId && (
              <span className="text-[11px] font-medium text-[#1E6B43] inline-flex items-center gap-1">
                <Globe className="w-3 h-3" />
                <span>Vinculado a Base Global</span>
              </span>
            )}
          </div>

          {/* Fila 1: Categoría * (+ Nueva) | Nombre del producto * | Proveedor (opcional) */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-start">
            <div className="md:col-span-3 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#171412]">
                  Categoría *
                </span>
                <button
                  type="button"
                  onClick={() => setShowNewCategoryInput((v) => !v)}
                  className="text-[11px] font-semibold text-[#7A1C2E] hover:underline whitespace-nowrap"
                >
                  {showNewCategoryInput ? "Cancelar" : "+ Nueva"}
                </button>
              </div>
              <select
                value={tipo}
                onChange={(e) => handleSelectCategory(e.target.value)}
                className="h-[36px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              >
                {ARTICLE_CATEGORY_GROUPS.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.items.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </optgroup>
                ))}
                {customCategoriesOnly.length > 0 && (
                  <optgroup label="Categorías personalizadas">
                    {customCategoriesOnly.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              {showNewCategoryInput && (
                <div className="flex items-center gap-1.5 pt-0.5">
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
                    className="flex-1 min-w-0 h-[30px] px-2.5 rounded-lg border border-[#7A1C2E]/50 bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                  <button
                    type="button"
                    disabled={!newCategoryDraft.trim()}
                    onClick={handleCreateCustomCategory}
                    className="h-[30px] px-2.5 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-semibold hover:bg-[#9E2A3F] disabled:opacity-45 whitespace-nowrap"
                  >
                    Crear
                  </button>
                </div>
              )}
            </div>

            <label className="md:col-span-6 flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-[#171412]">
                Nombre del producto *
              </span>
              <input
                ref={nombreInputRef}
                type="text"
                required
                maxLength={200}
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder={profile.namePlaceholder}
                className="h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-medium text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              />
            </label>

            <div className="md:col-span-3 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[#6E655F] inline-flex items-center gap-1 truncate">
                  <Building2 className="w-3 h-3 text-[#7A1C2E] shrink-0" />
                  <span className="truncate">Proveedor (opcional)</span>
                </span>
                {sortedSuppliers.length > 1 && selectedSupplierIds.length >= 1 && (
                  <button
                    type="button"
                    onClick={() => setShowExtraSupplierPicker((v) => !v)}
                    className="text-[11px] font-semibold text-[#7A1C2E] hover:underline whitespace-nowrap shrink-0"
                  >
                    {showExtraSupplierPicker ? "Ocultar" : "+ Otro"}
                  </button>
                )}
              </div>

              {sortedSuppliers.length === 0 ? (
                <select
                  disabled
                  aria-label="Sin proveedores cargados"
                  className="h-[36px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#6E655F] opacity-75"
                >
                  <option value="">Sin proveedores cargados</option>
                </select>
              ) : selectedSupplierIds.length <= 1 ? (
                <select
                  value={selectedSupplierIds[0] ?? ""}
                  onChange={(e) =>
                    setSelectedSupplierIds(e.target.value ? [e.target.value] : [])
                  }
                  aria-label="Seleccionar proveedor del artículo"
                  className="h-[36px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                >
                  <option value="">— Sin proveedor —</option>
                  {sortedSuppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="min-h-[36px] px-2 py-1 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] flex flex-wrap items-center gap-1">
                  {selectedSupplierIds.map((sid) => {
                    const sup = sortedSuppliers.find((s) => s.id === sid);
                    return (
                      <button
                        key={sid}
                        type="button"
                        onClick={() =>
                          setSelectedSupplierIds((prev) =>
                            prev.filter((id) => id !== sid)
                          )
                        }
                        className="h-[24px] px-2 rounded-md border border-[#7A1C2E]/35 bg-white text-[11px] font-medium text-[#171412] inline-flex items-center gap-1 hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
                      >
                        <span className="truncate max-w-[110px]">{sup?.name || sid}</span>
                        <Trash2 className="w-2.5 h-2.5 shrink-0" />
                      </button>
                    );
                  })}
                </div>
              )}

              {showExtraSupplierPicker && sortedSuppliers.length > 1 && (
                <select
                  value=""
                  onChange={(e) => {
                    const nextId = e.target.value;
                    if (nextId) {
                      setSelectedSupplierIds((prev) =>
                        prev.includes(nextId) || prev.length >= 50
                          ? prev
                          : [...prev, nextId]
                      );
                      setShowExtraSupplierPicker(false);
                    }
                  }}
                  aria-label="Agregar proveedor adicional"
                  className="h-[30px] px-2.5 rounded-lg border border-[#7A1C2E]/40 bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                >
                  <option value="">Sumar otro proveedor...</option>
                  {sortedSuppliers
                    .filter((s) => !selectedSupplierIds.includes(s.id))
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              )}
            </div>
          </div>

          {/* Fila 2: 6 columnas en una sola línea (Bodega, Varietal, Volumen, Cosecha, Región, Notas / Ubicación) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:items-end gap-2.5">
            <label className="flex flex-col gap-1 lg:flex-1 lg:min-w-0">
              <span className="text-[11px] font-medium text-[#6E655F] truncate">
                {profile.brandLabel}
              </span>
              <input
                type="text"
                maxLength={150}
                value={bodega}
                onChange={(e) => setBodega(e.target.value)}
                placeholder={profile.brandPlaceholder}
                className="h-[34px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              />
            </label>

            {profile.showVarietal && (
              <label className="flex flex-col gap-1 lg:flex-1 lg:min-w-0">
                <span className="text-[11px] font-medium text-[#6E655F] truncate">
                  {profile.varietalLabel}
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={varietal}
                  onChange={(e) => setVarietal(e.target.value)}
                  placeholder={profile.varietalPlaceholder}
                  className="h-[34px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                />
              </label>
            )}

            <label className="flex flex-col gap-1 lg:w-28 lg:shrink-0">
              <span className="text-[11px] font-medium text-[#6E655F] truncate">
                {profile.volumeLabel}
              </span>
              <input
                type="text"
                maxLength={40}
                value={volumen}
                onChange={(e) => {
                  setHasEditedVolumen(true);
                  setVolumen(e.target.value);
                }}
                placeholder={profile.volumePlaceholder}
                className="h-[34px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              />
            </label>

            {profile.showCosecha && (
              <label className="flex flex-col gap-1 lg:w-24 lg:shrink-0">
                <span className="text-[11px] font-medium text-[#6E655F] truncate">
                  Cosecha / Año
                </span>
                <input
                  type="text"
                  maxLength={32}
                  value={cosecha}
                  onChange={(e) => setCosecha(e.target.value)}
                  placeholder="Ej. 2022"
                  className="h-[34px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                />
              </label>
            )}

            {profile.showRegion && (
              <label className="flex flex-col gap-1 lg:flex-1 lg:min-w-0">
                <span className="text-[11px] font-medium text-[#6E655F] truncate">
                  Región / Origen
                </span>
                <input
                  type="text"
                  maxLength={150}
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  placeholder="Ej. Valle de Uco"
                  className="h-[34px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                />
              </label>
            )}

            <label className="flex flex-col gap-1 col-span-2 sm:col-span-3 lg:flex-[1.25] lg:min-w-0">
              <span className="text-[11px] font-medium text-[#6E655F] truncate">
                Notas / Ubicación
              </span>
              <input
                type="text"
                maxLength={1000}
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                placeholder="Góndola, estante, detalle..."
                className="h-[34px] px-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              />
            </label>
          </div>
        </section>

        {/* Tarjeta 2: Costos, Márgenes y Precios (4 columnas horizontales limpias) */}
        <section className="bg-white border border-[#E6DFD5] rounded-2xl p-3.5 flex flex-col gap-2 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-[#171412]">
              Costos, Márgenes y Precios
            </h2>
          </div>

          <ArticlePricingEditor
            value={pricing}
            onChange={setPricing}
            compactLayout
            fourthColumn={
              <>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-[#171412] truncate">
                    Stock inicial (unidades)
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    step={1}
                    value={cantidadStr}
                    onChange={(e) => setCantidadStr(e.target.value)}
                    className="w-full h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-right font-mono tabular-nums text-sm font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[#6E655F] truncate">
                    Precio etiqueta / ref. ($ ARS)
                  </span>
                  <div className="relative">
                    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-[#6E655F]">
                      $
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={precioEtiquetaStr}
                      onChange={(e) => setPrecioEtiquetaStr(e.target.value)}
                      placeholder="Opcional"
                      className="w-full h-[34px] pl-6 pr-2.5 rounded-lg border border-[#E6DFD5] bg-white text-right font-mono tabular-nums text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                  </div>
                </label>
              </>
            }
          />
        </section>

        {/* Tarjeta 3: Códigos, Foto y Acciones */}
        <section className="bg-white border border-[#E6DFD5] rounded-2xl p-3.5 flex flex-col gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-[#171412]">
              Códigos, Foto y Acciones
            </h2>
            {codeClassification.kind === "ean" && (
              <span className="text-[11px] font-medium text-[#1E6B43]">
                EAN válido ({codeClassification.ean.length} dígitos · clave global)
              </span>
            )}
            {codeClassification.kind === "sku" && (
              <span
                className={`text-[11px] font-medium ${
                  codeClassification.warning ? "text-[#92400E]" : "text-[#6E655F]"
                }`}
              >
                {codeClassification.warning || "SKU privado del comercio"}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-stretch">
            {/* EAN / SKU */}
            <div className="lg:col-span-4 flex flex-col justify-between gap-1">
              <span className="text-[11px] font-medium text-[#6E655F]">
                EAN o SKU (conserva ceros a la izquierda)
              </span>
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <ScanBarcode className="w-3.5 h-3.5 text-[#6E655F] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    maxLength={64}
                    value={codigoBarra}
                    onChange={(e) => setCodigoBarra(e.target.value)}
                    placeholder="EAN-8/13 o SKU"
                    className="w-full h-[36px] pl-8 pr-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowBarcodeCam("unit")}
                  className="h-[36px] px-2.5 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  title="Escanear con cámara"
                >
                  <Camera className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Cámara</span>
                </button>
                <button
                  type="button"
                  onClick={handleGenerateSku}
                  className="h-[36px] px-2.5 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  title="Generar SKU interno"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Generar SKU</span>
                </button>
              </div>
            </div>

            {/* Código de caja */}
            <div className="lg:col-span-4 flex flex-col justify-between gap-1">
              <span className="text-[11px] font-medium text-[#6E655F]">
                Código de barras de caja y Unid/Caja
              </span>
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <ScanBarcode className="w-3.5 h-3.5 text-[#6E655F] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    maxLength={64}
                    value={codigoBarraCaja}
                    onChange={(e) => setCodigoBarraCaja(e.target.value)}
                    placeholder="ITF-14 / EAN-14 caja"
                    className="w-full h-[36px] pl-8 pr-2.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                  />
                </div>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={unidadesPorCajaStr}
                  onChange={(e) => setUnidadesPorCajaStr(e.target.value)}
                  aria-label="Unidades por caja"
                  title="Unidades por caja"
                  className="w-16 h-[36px] px-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-center text-xs font-mono tabular-nums font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white shrink-0"
                />
                <button
                  type="button"
                  onClick={() => setShowBarcodeCam("box")}
                  className="h-[36px] px-2.5 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  title="Escanear código de caja con cámara"
                >
                  <Camera className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Cámara caja</span>
                </button>
              </div>
            </div>

            {/* Foto del producto compacta */}
            <div className="lg:col-span-4 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] px-2.5 py-1.5 flex items-center gap-2.5">
              {/* Hidden native mobile camera input */}
              <input
                ref={cameraDirectInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => void handleImagePick(e)}
                className="hidden"
              />
              {/* Hidden gallery / file picker input */}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleImagePick(e)}
                className="hidden"
              />

              <div className="relative w-12 h-12 rounded-lg border border-[#E6DFD5] bg-white shrink-0 overflow-hidden flex items-center justify-center">
                {previewPhotoUrl ? (
                  <>
                    <img
                      src={previewPhotoUrl}
                      alt="Vista previa del artículo"
                      className="w-full h-full object-contain"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setImageDataUrl("");
                        setImagenPath("");
                      }}
                      aria-label="Quitar imagen"
                      className="absolute top-0.5 right-0.5 h-5 w-5 rounded bg-white/95 border border-[#E6DFD5] text-[#B91C1C] flex items-center justify-center hover:bg-white"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </>
                ) : (
                  <Camera className="w-4 h-4 text-[#9C928B]" />
                )}
              </div>

              <div className="flex-1 min-w-0 flex flex-col justify-between gap-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold text-[#171412] truncate">
                    Foto del producto
                  </span>
                  <span
                    className={`text-[10px] font-medium shrink-0 ${
                      previewPhotoUrl ? "text-[#1E6B43]" : "text-[#6E655F]"
                    }`}
                  >
                    {previewPhotoUrl ? "Foto lista" : "Opcional"}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={() => setShowPhotoCameraModal(true)}
                    className="h-[28px] px-1.5 rounded-lg border border-[#7A1C2E]/30 bg-white hover:bg-[#FAF3F0] text-[11px] font-semibold text-[#7A1C2E] inline-flex items-center justify-center gap-1 whitespace-nowrap"
                  >
                    <Camera className="w-3 h-3 shrink-0" />
                    <span className="truncate">Cámara</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => cameraDirectInputRef.current?.click()}
                    className="h-[28px] px-1.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[11px] font-medium text-[#171412] inline-flex items-center justify-center gap-1 whitespace-nowrap"
                    title="Abre la cámara nativa de tu teléfono Android / iOS"
                  >
                    <Smartphone className="w-3 h-3 text-[#7A1C2E] shrink-0" />
                    <span className="truncate">Celular</span>
                  </button>
                  <button
                    type="button"
                    disabled={uploadingImage}
                    onClick={() => fileInputRef.current?.click()}
                    className="h-[28px] px-1.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[11px] font-medium text-[#171412] inline-flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-60"
                  >
                    <ImagePlus className="w-3 h-3 text-[#7A1C2E] shrink-0" />
                    <span className="truncate">
                      {uploadingImage ? "..." : "Archivo"}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-[#F2EEE8] flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-[#6E655F] hidden sm:inline">
              Se sincroniza al instante con Inventario, Compras y Caja POS.
            </span>
            <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
              <button
                type="button"
                onClick={resetForm}
                disabled={saving}
                className="h-[36px] px-3.5 rounded-xl border border-[#E6DFD5] text-xs font-medium text-[#6E655F] hover:text-[#171412] whitespace-nowrap shrink-0"
              >
                Limpiar formulario
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveArticle(true)}
                className="h-[36px] px-4 rounded-xl border border-[#7A1C2E] text-xs font-semibold text-[#7A1C2E] hover:bg-[#7A1C2E]/5 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Guardar e ir al Inventario</span>
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-[36px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {saving ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>Guardar y agregar otro</span>
              </button>
            </div>
          </div>
        </section>
      </form>

      {showBarcodeCam !== null && (
        <BarcodeCameraModal
          title={
            showBarcodeCam === "box"
              ? "Escanear código de barras de caja / pack"
              : "Escanear código de barras de unidad"
          }
          subtitle={
            showBarcodeCam === "box"
              ? "Apuntá la cámara al código de barras de la caja o dispará con tu lector USB."
              : "Apuntá la cámara al código de la botella o dispará con tu lector USB."
          }
          onDetected={(code) => {
            const clean = normalizeBarcode(code);
            if (showBarcodeCam === "box") {
              setCodigoBarraCaja(clean);
            } else {
              setCodigoBarra(clean);
            }
            setShowBarcodeCam(null);
          }}
          onClose={() => setShowBarcodeCam(null)}
        />
      )}

      {!disableGlobalCatalog && showGlobalPicker && (
        <GlobalCatalogModal
          mode="pick"
          wines={wines}
          userUid={userUid}
          onPickProduct={(gp) => {
            setLinkedGlobalId(gp.articleId);
            setTipo(gp.categoria);
            setNombre(gp.nombre);
            setBodega(gp.marca);
            setVarietal(gp.varietal);
            setRegion(gp.region);
            setVolumen(gp.volumen || "750 ml");
            setHasEditedVolumen(true);
            setCodigoBarra(gp.eanUnidad || "");
            setCodigoBarraCaja(gp.eanCaja || "");
            setUnidadesPorCajaStr(String(gp.unidadesPorCaja || 6));
            if (gp.imagenPath) {
              setImagenPath(gp.imagenPath);
            }
            setShowGlobalPicker(false);
            setNotice({
              type: "ok",
              text: `Ficha descriptiva cargada desde Base Global para «${gp.nombre}». Completá cosecha, costo, precios y stock.`,
            });
          }}
          onClose={() => setShowGlobalPicker(false)}
        />
      )}

      {showPhotoCameraModal && (
        <ArticlePhotoCameraModal
          onCapture={(compressedDataUrl) => setImageDataUrl(compressedDataUrl)}
          onClose={() => setShowPhotoCameraModal(false)}
        />
      )}
    </div>
  );
}
