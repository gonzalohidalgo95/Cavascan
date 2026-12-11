import { useMemo, useRef, useState } from "react";
import {
  Building2,
  Camera,
  Check,
  Globe,
  ImagePlus,
  PackagePlus,
  Plus,
  RefreshCw,
  ScanBarcode,
  Smartphone,
  Sparkles,
  Tag,
  Trash2,
  Wine,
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
import { formatARS, getDisplayImage } from "../lib/storage";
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
  onCreateWine: (wine: WineItem) => Promise<void>;
  onOpenWineDetail: (wine: WineItem) => void;
  onGoToInventory: () => void;
}

export default function ManualArticleView({
  wines,
  suppliers = [],
  userUid = null,
  disableGlobalCatalog = false,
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
    }
  };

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

  const recentWines = wines.slice(0, 6);

  return (
    <div className="flex flex-col gap-5">
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold text-[#171412]">
            Agregar artículo manual
          </h1>
          <p className="text-xs sm:text-sm text-[#6E655F] mt-0.5">
            Cargá un producto nuevo con código de barras, precio y stock inicial. Queda disponible al instante en Inventario, Compras y Caja POS.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!disableGlobalCatalog && (
            <button
              type="button"
              disabled={autocompletingGlobal}
              onClick={() => void handleQuickAutocompleteGlobal()}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#7A1C2E]/30 bg-[#7A1C2E]/[0.06] text-xs font-semibold text-[#7A1C2E] hover:bg-[#7A1C2E]/10 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              {autocompletingGlobal ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Globe className="w-4 h-4" />
              )}
              <span>Autocompletar desde Base Global</span>
            </button>
          )}
          <button
            type="button"
            onClick={onGoToInventory}
            className="min-h-[40px] px-4 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
          >
            Ver inventario ({wines.length})
          </button>
        </div>
      </div>

      {duplicateWarning && (
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E] flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Posible duplicado detectado:</strong> ya tenés «{duplicateWarning.nombre}»
            {duplicateWarning.bodega ? ` (${duplicateWarning.bodega})` : ""} en tu inventario.
          </span>
          <button
            type="button"
            onClick={() => onOpenWineDetail(duplicateWarning)}
            className="font-semibold underline hover:no-underline"
          >
            Ver artículo existente
          </button>
        </div>
      )}

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
            notice.type === "ok"
              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#1E6B43]"
              : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-current opacity-70 hover:opacity-100 font-semibold"
          >
            Cerrar
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-5 items-start">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveArticle(false);
          }}
          className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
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
                      ? "Cancelar nueva categoría"
                      : "+ Agregar categoría personalizada"}
                  </span>
                </button>
              </div>

              <select
                value={tipo}
                onChange={(e) => handleSelectCategory(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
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
                    placeholder="Ej. Energizantes, Regalería, Mascotas..."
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

            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-semibold text-[#171412]">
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
                className="min-h-[42px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">
                {profile.brandLabel}
              </span>
              <input
                type="text"
                maxLength={150}
                value={bodega}
                onChange={(e) => setBodega(e.target.value)}
                placeholder={profile.brandPlaceholder}
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              />
            </label>

            {profile.showVarietal && (
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">
                  {profile.varietalLabel}
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={varietal}
                  onChange={(e) => setVarietal(e.target.value)}
                  placeholder={profile.varietalPlaceholder}
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                />
              </label>
            )}

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">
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
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              />
            </label>

            {profile.showCosecha && (
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">
                  Cosecha / Año
                </span>
                <input
                  type="text"
                  maxLength={32}
                  value={cosecha}
                  onChange={(e) => setCosecha(e.target.value)}
                  placeholder="Ej. 2022"
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] font-mono focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                />
              </label>
            )}

            {profile.showRegion && (
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">
                  Región / Origen
                </span>
                <input
                  type="text"
                  maxLength={150}
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  placeholder="Ej. Valle de Uco, Mendoza"
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                />
              </label>
            )}

            <div className="sm:col-span-2">
              <ArticlePricingEditor value={pricing} onChange={setPricing} />
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">
                Stock inicial (unidades)
              </span>
              <input
                type="number"
                min={0}
                max={100000}
                step={1}
                value={cantidadStr}
                onChange={(e) => setCantidadStr(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono tabular-nums font-semibold text-[#171412]"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">
                Precio etiqueta / ref. ($ ARS)
              </span>
              <input
                type="number"
                min={0}
                step={1}
                value={precioEtiquetaStr}
                onChange={(e) => setPrecioEtiquetaStr(e.target.value)}
                placeholder="Opcional"
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono tabular-nums text-[#171412]"
              />
            </label>

            <div className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-medium text-[#6E655F]">
                EAN o SKU (Campo único — conserva ceros a la izquierda)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <ScanBarcode className="w-4 h-4 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    maxLength={64}
                    value={codigoBarra}
                    onChange={(e) => setCodigoBarra(e.target.value)}
                    placeholder="Escaneá EAN-8 / EAN-13 o ingresá SKU privado"
                    className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono text-[#171412]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowBarcodeCam("unit")}
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Camera className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Cámara</span>
                </button>
                <button
                  type="button"
                  onClick={handleGenerateSku}
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Generar SKU</span>
                </button>
              </div>
              {codeClassification.kind === "ean" && (
                <span className="text-[11px] font-medium text-[#1E6B43]">
                  EAN válido ({codeClassification.ean.length} dígitos, dígito verificador correcto · clave global).
                </span>
              )}
              {codeClassification.kind === "sku" && (
                <span className={`text-[11px] font-medium ${codeClassification.warning ? "text-[#92400E]" : "text-[#6E655F]"}`}>
                  {codeClassification.warning || "SKU privado del comercio (no se envía como EAN a la Base Global)."}
                </span>
              )}
            </div>

            <div className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-medium text-[#6E655F]">
                Código de barras de caja (Caja completa / Pack) y Equivalencia
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <ScanBarcode className="w-4 h-4 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    maxLength={64}
                    value={codigoBarraCaja}
                    onChange={(e) => setCodigoBarraCaja(e.target.value)}
                    placeholder="Ej. ITF-14 o EAN-14 de caja"
                    className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono text-[#171412]"
                  />
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-xs text-[#6E655F] whitespace-nowrap">Unid/Caja:</span>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={unidadesPorCajaStr}
                    onChange={(e) => setUnidadesPorCajaStr(e.target.value)}
                    className="w-[82px] min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-mono font-semibold text-[#171412]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowBarcodeCam("box")}
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Camera className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Cámara caja</span>
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:col-span-2 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Proveedor (opcional)</span>
                </span>
                {sortedSuppliers.length > 0 && selectedSupplierIds.length >= 1 && (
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
                  Todavía no cargaste proveedores. Podés dejar este campo vacío y asignarlos luego desde Editar artículo.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {selectedSupplierIds.length <= 1 ? (
                    <select
                      value={selectedSupplierIds[0] ?? ""}
                      onChange={(e) =>
                        setSelectedSupplierIds(e.target.value ? [e.target.value] : [])
                      }
                      aria-label="Seleccionar proveedor del artículo"
                      className="w-full min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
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
                            className="min-h-[30px] px-2.5 rounded-lg border border-[#7A1C2E]/35 bg-white text-xs font-medium text-[#171412] inline-flex items-center gap-1.5 hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
                          >
                            <span>{sup?.name || sid}</span>
                            <Trash2 className="w-3 h-3" />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {showExtraSupplierPicker && (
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
                      className="w-full min-h-[38px] px-3 rounded-xl border border-[#7A1C2E]/40 bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    >
                      <option value="">Elegí un proveedor adicional para sumar...</option>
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
              )}
            </div>

            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-medium text-[#6E655F]">
                Notas / Observaciones
              </span>
              <textarea
                rows={2}
                maxLength={1000}
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                placeholder={profile.notesPlaceholder}
                className="p-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] resize-y focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              />
            </label>
          </div>

          <div className="pt-2 border-t border-[#F2EEE8] flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={resetForm}
              disabled={saving}
              className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD5] text-xs font-medium text-[#6E655F] hover:text-[#171412] whitespace-nowrap shrink-0"
            >
              Limpiar formulario
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveArticle(true)}
              className="min-h-[42px] px-4 rounded-xl border border-[#7A1C2E] text-xs font-semibold text-[#7A1C2E] hover:bg-[#7A1C2E]/5 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>Guardar e ir al Inventario</span>
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {saving ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              <span>Guardar y agregar otro</span>
            </button>
          </div>
        </form>

        {/* Image Upload & Recent Articles */}
        <div className="flex flex-col gap-4">
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-[#7A1C2E]" />
                <span>Imagen del producto (opcional)</span>
              </span>
              {imageDataUrl && (
                <span className="text-[11px] text-[#166534] font-medium inline-flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" /> Foto lista
                </span>
              )}
            </div>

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

            {imageDataUrl ? (
              <div className="flex flex-col gap-2">
                <div className="relative rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden aspect-[4/3] flex items-center justify-center">
                  <img
                    src={imageDataUrl}
                    alt="Vista previa del artículo"
                    className="w-full h-full object-contain"
                  />
                  <button
                    type="button"
                    onClick={() => setImageDataUrl("")}
                    aria-label="Quitar imagen"
                    className="absolute top-2 right-2 h-8 w-8 rounded-lg bg-white/90 border border-[#E6DFD5] text-[#B91C1C] flex items-center justify-center hover:bg-white shadow-xs transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPhotoCameraModal(true)}
                    className="min-h-[40px] px-2.5 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Camera className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Cambiar con cámara</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[40px] px-2.5 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Cambiar de archivo</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {/* Primary Button: In-app camera viewfinder */}
                <button
                  type="button"
                  onClick={() => setShowPhotoCameraModal(true)}
                  className="w-full min-h-[50px] py-3 px-4 rounded-xl border-2 border-[#7A1C2E]/25 bg-[#FAF3F0] hover:bg-[#F5E6E1] flex items-center justify-center gap-2.5 text-center transition-colors group cursor-pointer"
                >
                  <div className="w-8 h-8 rounded-lg bg-[#7A1C2E] text-white flex items-center justify-center shrink-0 shadow-xs group-hover:scale-105 transition-transform">
                    <Camera className="w-4 h-4" />
                  </div>
                  <div className="flex flex-col items-start text-left min-w-0">
                    <span className="text-xs font-semibold text-[#7A1C2E]">
                      Sacar foto con la cámara
                    </span>
                    <span className="text-[11px] text-[#6E655F]">
                      Visor en pantalla con captura inmediata
                    </span>
                  </div>
                </button>

                <div className="grid grid-cols-2 gap-2">
                  {/* Secondary: Direct mobile phone camera */}
                  <button
                    type="button"
                    onClick={() => cameraDirectInputRef.current?.click()}
                    className="min-h-[42px] px-2.5 py-2 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    title="Abre la cámara nativa de tu teléfono Android / iOS"
                  >
                    <Smartphone className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                    <span className="truncate">Cámara del celular</span>
                  </button>

                  {/* Tertiary: Gallery / Disk upload */}
                  <button
                    type="button"
                    disabled={uploadingImage}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[42px] px-2.5 py-2 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                    <span className="truncate">
                      {uploadingImage ? "Subiendo..." : "Subir de archivo"}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                <PackagePlus className="w-4 h-4 text-[#7A1C2E]" />
                <span>Últimos artículos cargados</span>
              </span>
              <span className="text-[11px] font-mono tabular-nums text-[#6E655F]">
                {wines.length} total
              </span>
            </div>
            {recentWines.length === 0 ? (
              <p className="text-xs text-[#6E655F] py-3">
                Todavía no hay artículos cargados en el inventario.
              </p>
            ) : (
              <div className="divide-y divide-[#F2EEE8]">
                {recentWines.map((w) => {
                  const img = getDisplayImage(w);
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => onOpenWineDetail(w)}
                      className="w-full py-2 flex items-center gap-2.5 text-left hover:bg-[#FAF8F5] rounded-lg px-1.5 -mx-1.5 transition-colors"
                    >
                      <div className="w-9 h-9 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden shrink-0 flex items-center justify-center">
                        {img ? (
                          <img
                            src={img}
                            alt={w.nombre}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Wine className="w-4 h-4 text-[#9C928B]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-[#171412] truncate">
                          {w.nombre}
                        </p>
                        <p className="text-[11px] text-[#6E655F] truncate">
                          {[w.tipo, `${w.cantidad} unid.`].join(" · ")}
                        </p>
                      </div>
                      <span className="text-xs font-mono tabular-nums font-semibold text-[#171412] shrink-0">
                        {w.precio !== null ? formatARS(w.precio) : "Sin $"}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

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
