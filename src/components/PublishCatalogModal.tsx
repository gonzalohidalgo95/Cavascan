import { useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  Globe,
  RefreshCw,
  SlidersHorizontal,
  Store,
  X,
} from "lucide-react";
import type { CustomWineList, PublicCatalogSummary, WineItem } from "../types/wine";
import {
  DEFAULT_NTFY_TOPIC,
  DEFAULT_PUBLIC_CATALOG_ID,
  DEFAULT_WHATSAPP_NUMBER,
  PUBLIC_STORE_NAME,
  getCatalogPublicPath,
  getShareableAppOrigin,
} from "../lib/firestoreStore";
import { formatFirestoreUserError } from "../lib/firebase";

interface PublishCatalogModalProps {
  wines: WineItem[];
  customLists: CustomWineList[];
  initialListId: string;
  publishedCatalog: PublicCatalogSummary | null;
  onPublish: (input: {
    listId: string;
    listName: string;
    wines: WineItem[];
  }) => Promise<PublicCatalogSummary>;
  onOpenAdminSettings?: () => void;
  onClose: () => void;
}

export default function PublishCatalogModal({
  wines,
  customLists,
  initialListId,
  publishedCatalog,
  onPublish,
  onOpenAdminSettings,
  onClose,
}: PublishCatalogModalProps) {
  const defaultSelectedId = useMemo(() => {
    if (
      initialListId &&
      (initialListId === "all" || customLists.some((l) => l.id === initialListId))
    ) {
      return initialListId;
    }
    if (
      publishedCatalog?.sourceListId &&
      (publishedCatalog.sourceListId === "all" ||
        customLists.some((l) => l.id === publishedCatalog.sourceListId))
    ) {
      return publishedCatalog.sourceListId;
    }
    return "all";
  }, [customLists, initialListId, publishedCatalog?.sourceListId]);

  const [selectedListId, setSelectedListId] = useState<string>(defaultSelectedId);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justPublished, setJustPublished] = useState<PublicCatalogSummary | null>(null);
  const [copied, setCopied] = useState(false);

  const wineMap = useMemo(() => new Map(wines.map((w) => [w.id, w])), [wines]);

  const listOptions = useMemo(() => {
    const computeStats = (items: WineItem[]) => {
      const withPrice = items.filter(
        (w) => typeof w.precio === "number" && Number.isFinite(w.precio) && w.precio > 0
      );
      return {
        total: items.length,
        withPriceCount: withPrice.length,
        withoutPriceCount: items.length - withPrice.length,
        scopedWines: items,
      };
    };

    const allStats = computeStats(wines);
    const opts = [
      {
        id: "all",
        name: "Inventario completo",
        description: "Todos tus productos que tengan precio cargado",
        ...allStats,
      },
    ];

    for (const l of customLists) {
      const members = l.wineIds
        .map((id) => wineMap.get(id))
        .filter((w): w is WineItem => Boolean(w));
      opts.push({
        id: l.id,
        name: l.name,
        description: l.description || "Listado personalizado",
        ...computeStats(members),
      });
    }

    return opts;
  }, [customLists, wineMap, wines]);

  const selectedOption =
    listOptions.find((o) => o.id === selectedListId) ?? listOptions[0];

  const activeCatalogSummary = justPublished ?? publishedCatalog;
  const catalogId = activeCatalogSummary?.catalogId || DEFAULT_PUBLIC_CATALOG_ID;
  const activeStoreName = activeCatalogSummary?.storeName || PUBLIC_STORE_NAME;
  const publicPath = getCatalogPublicPath(catalogId, activeStoreName);
  const shareableOrigin = getShareableAppOrigin();
  const fullPublicUrl = shareableOrigin ? `${shareableOrigin}${publicPath}` : publicPath;
  const publicUrl = activeCatalogSummary?.shortUrl?.trim() || fullPublicUrl;

  const handlePublish = async () => {
    if (!selectedOption || selectedOption.withPriceCount === 0) return;
    setPublishing(true);
    setError(null);
    try {
      const summary = await onPublish({
        listId: selectedOption.id,
        listName: selectedOption.name,
        wines: selectedOption.scopedWines,
      });
      setJustPublished(summary);
    } catch (err) {
      setError(
        formatFirestoreUserError(
          err,
          "No se pudo publicar el catálogo. Verificá tu conexión e intentá de nuevo."
        )
      );
    } finally {
      setPublishing(false);
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setError("No se pudo copiar automáticamente. Copiá el enlace mostrado abajo.");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="publish-catalog-title"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-[#E6DFD5] shadow-xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E6DFD5] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <Store className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="publish-catalog-title"
                className="text-lg font-semibold text-[#171412] leading-tight"
              >
                Publicar catálogo público
              </h2>
              <p className="text-xs text-[#6E655F] truncate">
                Elegí qué listado verán tus clientes sin iniciar sesión
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#6E655F] hover:bg-[#FAF8F5] hover:text-[#171412]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex flex-col gap-4">
          <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] px-3.5 py-2.5 text-xs text-[#6E655F] leading-relaxed flex flex-col gap-2">
            <span>
              Se publicarán foto, nombre, marca, variante, detalle, precio unitario y disponibilidad de stock para evitar sobreventa. Los productos sin precio, costos, tu email y fuentes internas nunca se muestran.
            </span>
            {onOpenAdminSettings && (
              <div className="pt-2 border-t border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="truncate text-[#171412]">
                  <strong>{publishedCatalog?.storeName || PUBLIC_STORE_NAME}</strong> · ntfy:{" "}
                  <span className="font-mono">{publishedCatalog?.ntfyTopic || DEFAULT_NTFY_TOPIC}</span> · WA:{" "}
                  <span className="font-mono">{publishedCatalog?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER}</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAdminSettings();
                  }}
                  className="font-semibold text-[#7A1C2E] hover:underline inline-flex items-center gap-1 shrink-0"
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>Configurar comercio</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-xs font-semibold text-[#171412]">
              Seleccioná el listado a publicar
            </p>
            <div className="flex flex-col gap-2 max-h-[260px] overflow-y-auto pr-1">
              {listOptions.map((opt) => {
                const isSelected = selectedListId === opt.id;
                const isCurrentlyPublished =
                  publishedCatalog?.published &&
                  publishedCatalog.sourceListId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setSelectedListId(opt.id);
                      setError(null);
                    }}
                    className={`w-full text-left p-3.5 rounded-xl border transition-colors flex items-start justify-between gap-3 ${
                      isSelected
                        ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.04]"
                        : "border-[#E6DFD5] bg-white hover:bg-[#FAF8F5]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#171412]">
                          {opt.name}
                        </span>
                        {isCurrentlyPublished && (
                          <span className="px-2 py-0.5 rounded-md bg-[#ECFDF5] border border-[#A7F3D0] text-[10px] font-semibold text-[#065F46]">
                            Publicado ahora
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#6E655F] mt-0.5 tabular-nums">
                        {opt.withPriceCount} producto
                        {opt.withPriceCount === 1 ? "" : "s"} con precio
                        {opt.withoutPriceCount > 0
                          ? ` · ${opt.withoutPriceCount} sin precio no se incluirán`
                          : ""}
                      </p>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${
                        isSelected
                          ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                          : "border-[#D6CFC5] bg-white"
                      }`}
                    >
                      {isSelected && <Check className="w-3 h-3" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {(justPublished || publishedCatalog?.published) && (
            <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] p-3.5 flex flex-col gap-2.5">
              <div className="flex items-start gap-2 text-xs text-[#065F46]">
                <Globe className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {justPublished
                      ? `¡Catálogo publicado con «${justPublished.sourceListName}»!`
                      : `Catálogo público activo: «${publishedCatalog?.sourceListName}»`}
                  </p>
                  <p className="text-[11px] opacity-90 mt-0.5">
                    {activeCatalogSummary?.itemCount ?? 0} producto
                    {activeCatalogSummary?.itemCount === 1 ? "" : "s"} visibles para tus clientes
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 bg-white border border-[#A7F3D0] rounded-lg px-2.5 py-1.5">
                <input
                  type="text"
                  readOnly
                  value={publicUrl}
                  aria-label="Enlace público del catálogo"
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 text-xs font-mono font-semibold text-[#171412] bg-transparent focus:outline-none min-w-0"
                />
              </div>

              {activeCatalogSummary?.shortUrl ? (
                <p className="text-[11px] text-[#065F46]/80 font-mono truncate">
                  URL directa: {fullPublicUrl}
                </p>
              ) : (
                onOpenAdminSettings && (
                  <p className="text-[11px] text-[#065F46]/85">
                    ¿Querés una URL más corta con tu marca?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAdminSettings();
                      }}
                      className="font-semibold underline hover:text-[#047857]"
                    >
                      Crear ShortURL en Panel Admin
                    </button>
                  </p>
                )
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="min-h-[38px] px-3 rounded-lg bg-[#065F46] text-white text-xs font-semibold hover:bg-[#047857] transition-colors inline-flex items-center gap-1.5"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>¡Enlace copiado!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>
                        {activeCatalogSummary?.shortUrl
                          ? "Copiar enlace corto"
                          : "Copiar enlace del catálogo"}
                      </span>
                    </>
                  )}
                </button>

                <a
                  href={publicPath}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-3 rounded-lg border border-[#A7F3D0] bg-white text-[#065F46] text-xs font-semibold hover:bg-[#F0FDF4] transition-colors inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Abrir catálogo</span>
                </a>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-[#E6DFD5] bg-[#FAF8F5] flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8]"
          >
            Cerrar
          </button>
          <button
            type="button"
            disabled={publishing || !selectedOption || selectedOption.withPriceCount === 0}
            onClick={handlePublish}
            className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] disabled:opacity-50 inline-flex items-center gap-2"
          >
            {publishing ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Publicando...</span>
              </>
            ) : (
              <>
                <Globe className="w-4 h-4" />
                <span>
                  {publishedCatalog?.published
                    ? `Actualizar catálogo (${selectedOption?.withPriceCount ?? 0})`
                    : `Publicar catálogo (${selectedOption?.withPriceCount ?? 0})`}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
