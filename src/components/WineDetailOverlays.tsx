import {
  Check,
  ExternalLink,
  Flag,
  Globe,
  Image as ImageIcon,
  RefreshCw,
  ScanBarcode,
  Search,
  Trash2,
  Wine,
  X,
} from "lucide-react";
import {
  ARTICLE_CATEGORY_GROUPS,
  type ImageSearchOption,
  type WineCategory,
  type WineItem,
} from "../types/wine";
import type { CatalogoGlobalDoc } from "../types/globalCatalog";
import { generateInternalSku } from "../lib/barcodeUtils";

export interface IndependentVariantDraft {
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

interface ImageSearchOverlayProps {
  open: boolean;
  form: WineItem;
  isWineCategory: boolean;
  imageQuery: string;
  onChangeImageQuery: (q: string) => void;
  searchingImages: boolean;
  imageOptions: ImageSearchOption[];
  imageSearchError: string | null;
  imageAppliedFeedback: string | null;
  applyingImageId: string | null;
  selectedImageId: string | null;
  brokenImageIds: Record<string, boolean>;
  onMarkBroken: (id: string) => void;
  pastedImageUrl: string;
  onChangePastedImageUrl: (url: string) => void;
  applyingPastedUrl: boolean;
  variantDraft: IndependentVariantDraft | null;
  imageTargetVariantDraft: boolean;
  onChangeImageTargetVariantDraft: (v: boolean) => void;
  onRunSearch: (overrideQuery?: string) => void;
  onSelectImageOption: (option: ImageSearchOption) => void;
  onApplyPastedImageUrl: () => void;
  onClose: () => void;
  dedupeWords: (text: string) => string;
}

export function ImageSearchOverlay({
  open,
  form,
  isWineCategory,
  imageQuery,
  onChangeImageQuery,
  searchingImages,
  imageOptions,
  imageSearchError,
  imageAppliedFeedback,
  applyingImageId,
  selectedImageId,
  brokenImageIds,
  onMarkBroken,
  pastedImageUrl,
  onChangePastedImageUrl,
  applyingPastedUrl,
  variantDraft,
  imageTargetVariantDraft,
  onChangeImageTargetVariantDraft,
  onRunSearch,
  onSelectImageOption,
  onApplyPastedImageUrl,
  onClose,
  dedupeWords,
}: ImageSearchOverlayProps) {
  if (!open) return null;

  const googleSearchQuery = (() => {
    const base = (
      imageQuery || [form.bodega, form.nombre, form.varietal].filter(Boolean).join(" ")
    ).trim();
    if (!base) return isWineCategory ? "vino" : "producto";
    if (!isWineCategory) return base;
    return /\b(vino|wine|espumante|champagne)\b/i.test(base) ? base : `${base} vino`;
  })();

  const presets = [
    {
      label: "Bodega/Marca + Nombre",
      q: dedupeWords([form.bodega, form.nombre].filter(Boolean).join(" ")),
    },
    {
      label: "Solo Nombre",
      q: form.nombre.trim(),
    },
    ...(form.varietal.trim()
      ? [
          {
            label: "+ Varietal",
            q: dedupeWords(
              [form.bodega, form.nombre, form.varietal].filter(Boolean).join(" ")
            ),
          },
        ]
      : []),
  ].filter((preset) => Boolean(preset.q));

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Buscar imagen del producto"
    >
      <div className="bg-[#FAF8F5] w-full max-w-4xl max-h-[88vh] rounded-2xl border border-[#E6DFD5] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3 bg-white border-b border-[#E6DFD5] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[#171412] truncate">
              {imageTargetVariantDraft && variantDraft
                ? `Buscar imagen para variante: ${variantDraft.nombre}`
                : "Buscar imagen del producto (10 opciones)"}
            </h3>
            <p className="text-[11px] text-[#6E655F] truncate">
              Elegí la foto preferida para guardarla en el producto o pegá un enlace directo.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(googleSearchQuery)}`}
              target="_blank"
              rel="noreferrer"
              className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <span>Ver en Google</span>
              <ExternalLink className="w-3.5 h-3.5 text-[#6E655F]" />
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar buscador de imágenes"
              className="w-9 h-9 rounded-lg hover:bg-[#F2EEE8] flex items-center justify-center text-[#171412]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 overflow-y-auto flex-1 flex flex-col gap-3">
          {variantDraft && (
            <div className="flex flex-wrap items-center gap-1.5 p-2 rounded-xl bg-white border border-[#E6DFD5]">
              <span className="text-[11px] font-semibold text-[#6E655F] mr-1">
                Aplicar foto a:
              </span>
              <button
                type="button"
                onClick={() => onChangeImageTargetVariantDraft(false)}
                className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors ${
                  !imageTargetVariantDraft
                    ? "bg-[#171412] text-white"
                    : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#171412]"
                }`}
              >
                Producto principal
              </button>
              <button
                type="button"
                onClick={() => onChangeImageTargetVariantDraft(true)}
                className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors ${
                  imageTargetVariantDraft
                    ? "bg-[#7A1C2E] text-white"
                    : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#171412]"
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
              onChange={(e) => onChangeImageQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onRunSearch();
                }
              }}
              aria-label="Consulta para buscar imágenes del producto"
              placeholder={
                isWineCategory
                  ? "Ej: Gimenez Riili Tío Excéntrico Corte de Tintas..."
                  : "Ej: Cerveza Patagonia Amber Lager 473 ml..."
              }
              className="flex-1 min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
            />
            <button
              type="button"
              disabled={searchingImages}
              onClick={() => onRunSearch()}
              className="min-h-[38px] px-4 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {searchingImages ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ImageIcon className="w-3.5 h-3.5" />
              )}
              <span>{searchingImages ? "Buscando..." : "Buscar 10 imágenes"}</span>
            </button>
          </div>

          {presets.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {presets.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={searchingImages}
                  onClick={() => {
                    onChangeImageQuery(preset.q);
                    onRunSearch(preset.q);
                  }}
                  className="min-h-[28px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[11px] font-medium text-[#564243]"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={pastedImageUrl}
              onChange={(e) => onChangePastedImageUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onApplyPastedImageUrl();
                }
              }}
              aria-label="Pegar enlace directo de imagen"
              placeholder="Pegar URL de la imagen..."
              className="flex-1 min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
            />
            <button
              type="button"
              disabled={applyingPastedUrl || !pastedImageUrl.trim()}
              onClick={onApplyPastedImageUrl}
              className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] whitespace-nowrap shrink-0 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
            >
              {applyingPastedUrl && <RefreshCw className="w-3 h-3 animate-spin" />}
              <span>{applyingPastedUrl ? "Cargando..." : "Usar enlace"}</span>
            </button>
          </div>

          {imageAppliedFeedback && (
            <div className="rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-2 flex items-center justify-between gap-2 text-xs font-medium text-[#065F46]">
              <span>{imageAppliedFeedback}</span>
              <button
                type="button"
                onClick={onClose}
                className="font-semibold underline whitespace-nowrap"
              >
                Volver al producto
              </button>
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
                    onClick={() => onSelectImageOption(option)}
                    className={`group relative rounded-xl border p-1.5 flex flex-col gap-1.5 text-left transition-colors ${
                      isSelected
                        ? "border-[#7A1C2E] ring-2 ring-[#7A1C2E]/25 bg-[#7A1C2E]/5"
                        : "border-[#E6DFD5] bg-white hover:border-[#7A1C2E]/60"
                    }`}
                  >
                    <div className="relative aspect-[3/4] w-full rounded-lg bg-[#FAF8F5] overflow-hidden flex items-center justify-center border border-[#F2EEE8]">
                      {!isBroken ? (
                        <img
                          src={option.thumbUrl || option.imageUrl}
                          alt={option.title}
                          referrerPolicy="no-referrer"
                          onError={() => onMarkBroken(option.id)}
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
                        <span className="truncate">{option.sourceHost || "web"}</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface GlobalCatalogOverlayProps {
  globalSyncMatch: CatalogoGlobalDoc | null;
  globalSyncSelected: Record<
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
  >;
  onToggleField: (
    key:
      | "nombre"
      | "bodega"
      | "varietal"
      | "region"
      | "volumen"
      | "codigoBarra"
      | "codigoBarraCaja"
      | "unidadesPorCaja"
      | "foto",
    checked: boolean
  ) => void;
  onApply: () => void;
  onCloseMatch: () => void;
  showReportBox: boolean;
  reportDraft: string;
  onChangeReportDraft: (val: string) => void;
  sendingReport: boolean;
  onSendReport: () => void;
  onCloseReport: () => void;
}

export function GlobalCatalogOverlay({
  globalSyncMatch,
  globalSyncSelected,
  onToggleField,
  onApply,
  onCloseMatch,
  showReportBox,
  reportDraft,
  onChangeReportDraft,
  sendingReport,
  onSendReport,
  onCloseReport,
}: GlobalCatalogOverlayProps) {
  if (!globalSyncMatch && !showReportBox) return null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Base Global de Productos"
    >
      <div className="bg-white w-full max-w-2xl max-h-[86vh] rounded-2xl border border-[#E6DFD5] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E6DFD5] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Globe className="w-4 h-4 text-[#7A1C2E] shrink-0" />
            <h3 className="text-sm font-semibold text-[#171412] truncate">
              {globalSyncMatch
                ? `Coincidencia en Base Global: ${globalSyncMatch.nombre}`
                : "Reportar error en Base Global"}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              onCloseMatch();
              onCloseReport();
            }}
            aria-label="Cerrar"
            className="w-8 h-8 rounded-lg hover:bg-[#F2EEE8] flex items-center justify-center text-[#171412]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex flex-col gap-3">
          {globalSyncMatch && (
            <>
              <p className="text-xs font-medium text-[#1E6B43]">
                Cosecha, precio, costo y stock permanecen privados. Elegí qué campos descriptivos aplicar:
              </p>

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
                    [
                      "unidadesPorCaja",
                      "Unidades por caja",
                      globalSyncMatch.unidadesPorCaja
                        ? String(globalSyncMatch.unidadesPorCaja)
                        : "",
                    ],
                    ["nombre", "Nombre del producto", globalSyncMatch.nombre],
                  ] as const
                )
                  .filter(([, , val]) => Boolean(val))
                  .map(([key, label, globalVal]) => (
                    <label
                      key={key}
                      className="flex items-start gap-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] px-2.5 py-2 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={globalSyncSelected[key]}
                        onChange={(e) => onToggleField(key, e.target.checked)}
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

              <div className="flex justify-end gap-2 pt-2 border-t border-[#E6DFD5]">
                <button
                  type="button"
                  onClick={onCloseMatch}
                  className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#6E655F]"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={onApply}
                  className="min-h-[36px] px-4 rounded-lg bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Aplicar campos seleccionados</span>
                </button>
              </div>
            </>
          )}

          {showReportBox && (
            <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 flex flex-col gap-2">
              <p className="text-xs font-semibold text-[#92400E] inline-flex items-center gap-1.5">
                <Flag className="w-3.5 h-3.5" />
                <span>Reportar error en ficha de Base Global</span>
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  maxLength={500}
                  value={reportDraft}
                  onChange={(e) => onChangeReportDraft(e.target.value)}
                  placeholder="Describí el error detectado (EAN, marca, volumen, nombre)..."
                  className="flex-1 min-h-[36px] px-3 rounded-lg border border-[#FDE68A] bg-white text-xs text-[#171412]"
                />
                <button
                  type="button"
                  disabled={sendingReport || reportDraft.trim().length < 3}
                  onClick={onSendReport}
                  className="min-h-[36px] px-3 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {sendingReport ? "Enviando..." : "Enviar reporte"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}


interface VariantDraftOverlayProps {
  variantDraft: IndependentVariantDraft | null;
  form: WineItem;
  activePreview: string;
  creatingVariant: boolean;
  onUpdateDraft: (
    updater: (prev: IndependentVariantDraft) => IndependentVariantDraft
  ) => void;
  onSearchPhoto: () => void;
  onUploadPhoto: (file: File | undefined) => void;
  onOpenScanner: (target: "variant_unit" | "variant_box") => void;
  onCreate: () => void;
  onCancel: () => void;
}

export function VariantDraftOverlay({
  variantDraft,
  form,
  activePreview,
  creatingVariant,
  onUpdateDraft,
  onSearchPhoto,
  onUploadPhoto,
  onOpenScanner,
  onCreate,
  onCancel,
}: VariantDraftOverlayProps) {
  if (!variantDraft) return null;

  const previewSrc = variantDraft.useBasePhoto
    ? activePreview
    : variantDraft.imageDataUrl || variantDraft.imageUrl;

  return (
    <div
      className="fixed inset-0 z-[58] bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Crear variante independiente"
    >
      <div className="bg-[#FAF8F5] w-full max-w-3xl max-h-[88vh] rounded-2xl border border-[#E6DFD5] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3 bg-white border-b border-[#E6DFD5] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[#7A1C2E] truncate">
              Nuevo artículo independiente · Hereda Bodega ({form.bodega || "—"}) y Proveedor
            </h3>
            <p className="text-[11px] text-[#6E655F] truncate">
              Completá los datos propios de esta presentación o varietal antes de guardarlo.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancelar variante"
            className="w-8 h-8 rounded-lg hover:bg-[#F2EEE8] flex items-center justify-center text-[#171412]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row gap-3 items-start">
            <div className="flex sm:flex-col items-center gap-2 shrink-0">
              <div className="w-20 aspect-[3/4] rounded-lg border border-[#E6DFD5] bg-white overflow-hidden flex items-center justify-center">
                {previewSrc ? (
                  <img
                    src={previewSrc}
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
                onClick={onSearchPhoto}
                className="min-h-[30px] px-2.5 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-medium hover:bg-[#9E2A3F] whitespace-nowrap"
              >
                Buscar foto
              </button>
              <label className="min-h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[11px] font-medium text-[#171412] cursor-pointer whitespace-nowrap inline-flex items-center">
                <span>Subir foto</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    onUploadPhoto(e.target.files?.[0]);
                    e.currentTarget.value = "";
                  }}
                />
              </label>
              {previewSrc && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateDraft((prev) => ({
                      ...prev,
                      imageDataUrl: "",
                      imageUrl: "",
                      useBasePhoto: false,
                    }))
                  }
                  className="min-h-[30px] px-2.5 rounded-lg border border-red-200 bg-red-50/70 hover:bg-red-100/80 text-[11px] font-medium text-[#B91C1C] whitespace-nowrap inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Quitar</span>
                </button>
              )}
            </div>

            <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              <label className="flex flex-col gap-1 sm:col-span-2">
                <span className="text-[11px] font-medium text-[#6E655F]">
                  Nombre del nuevo producto
                </span>
                <input
                  type="text"
                  value={variantDraft.nombre}
                  onChange={(e) =>
                    onUpdateDraft((prev) => ({ ...prev, nombre: e.target.value }))
                  }
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412]"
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
                    onUpdateDraft((prev) => ({ ...prev, label: e.target.value }))
                  }
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#6E655F]">
                  Categoría
                </span>
                <select
                  value={variantDraft.tipo}
                  onChange={(e) =>
                    onUpdateDraft((prev) => ({
                      ...prev,
                      tipo: e.target.value as WineCategory,
                    }))
                  }
                  className="min-h-[36px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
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
                    onUpdateDraft((prev) => ({ ...prev, precio: nextPrice }));
                  }}
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono tabular-nums text-[#171412]"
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
                    onUpdateDraft((prev) => ({
                      ...prev,
                      cantidad: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    }))
                  }
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono tabular-nums text-[#171412]"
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
                      onUpdateDraft((prev) => ({
                        ...prev,
                        codigoBarra: e.target.value.slice(0, 64),
                      }))
                    }
                    placeholder="Escaneá el código distinto de esta variante..."
                    className="flex-1 min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono tabular-nums text-[#171412]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateDraft((prev) => ({
                        ...prev,
                        codigoBarra: generateInternalSku(form, prev.label),
                      }))
                    }
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-medium text-[#7A1C2E]"
                  >
                    SKU
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenScanner("variant_unit")}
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
                      onUpdateDraft((prev) => ({
                        ...prev,
                        codigoBarraCaja: e.target.value.slice(0, 64),
                      }))
                    }
                    placeholder="Código de caja o pack de esta variante..."
                    className="flex-1 min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono tabular-nums text-[#171412]"
                  />
                  <button
                    type="button"
                    onClick={() => onOpenScanner("variant_box")}
                    title="Escanear código de caja"
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[#171412]"
                  >
                    <ScanBarcode className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="px-4 py-3 bg-white border-t border-[#E6DFD5] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[38px] px-3.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8]"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={creatingVariant || !variantDraft.nombre.trim()}
            onClick={onCreate}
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
    </div>
  );
}
