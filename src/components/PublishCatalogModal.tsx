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
import type {
  CustomWineList,
  PublicCatalogPriceTier,
  PublicCatalogSummary,
  WineItem,
} from "../types/wine";
import {
  DEFAULT_NTFY_TOPIC,
  DEFAULT_PUBLIC_CATALOG_ID,
  DEFAULT_WHATSAPP_NUMBER,
  PUBLIC_STORE_NAME,
  getCatalogDisplaySlugSource,
  getCatalogPublicPath,
  getShareableAppOrigin,
  resolveWinePriceForTier,
} from "../lib/firestoreStore";
import { formatFirestoreUserError } from "../lib/firebase";

interface PublishCatalogModalProps {
  wines: WineItem[];
  customLists: CustomWineList[];
  initialListId: string;
  initialCatalogId?: string;
  secondaryCatalogId?: string;
  publishedCatalogs?: PublicCatalogSummary[];
  publishedCatalog?: PublicCatalogSummary | null;
  onPublish: (input: {
    catalogId?: string;
    catalogLabel?: string;
    priceTier?: PublicCatalogPriceTier;
    fallbackToRetail?: boolean;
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
  initialCatalogId,
  secondaryCatalogId,
  publishedCatalogs,
  publishedCatalog = null,
  onPublish,
  onOpenAdminSettings,
  onClose,
}: PublishCatalogModalProps) {
  const catalogList = useMemo<PublicCatalogSummary[]>(() => {
    if (publishedCatalogs && publishedCatalogs.length > 0) return publishedCatalogs;
    return publishedCatalog ? [publishedCatalog] : [];
  }, [publishedCatalog, publishedCatalogs]);

  const slot1Catalog = catalogList[0] ?? null;
  const slot2Catalog = catalogList[1] ?? null;
  const slot1Id = slot1Catalog?.catalogId || DEFAULT_PUBLIC_CATALOG_ID;
  const slot2Id = slot2Catalog?.catalogId || secondaryCatalogId || "";

  const initialTargetId = useMemo(() => {
    if (initialCatalogId) return initialCatalogId;
    return slot1Id;
  }, [initialCatalogId, slot1Id]);

  const initialTargetCatalog =
    catalogList.find((c) => c.catalogId === initialTargetId) ?? null;

  const [targetCatalogId, setTargetCatalogId] = useState<string>(initialTargetId);
  const [priceTier, setPriceTier] = useState<PublicCatalogPriceTier>(
    initialTargetCatalog?.priceTier ||
      (slot2Id && initialTargetId === slot2Id ? "wholesale" : "retail")
  );
  const [fallbackToRetail, setFallbackToRetail] = useState<boolean>(true);
  const [catalogLabel, setCatalogLabel] = useState<string>(
    initialTargetCatalog?.catalogLabel ||
      (slot2Id && initialTargetId === slot2Id ? "Mayorista" : "")
  );

  const defaultSelectedId = useMemo(() => {
    if (
      initialListId &&
      (initialListId === "all" || customLists.some((l) => l.id === initialListId))
    ) {
      return initialListId;
    }
    if (
      initialTargetCatalog?.sourceListId &&
      (initialTargetCatalog.sourceListId === "all" ||
        customLists.some((l) => l.id === initialTargetCatalog.sourceListId))
    ) {
      return initialTargetCatalog.sourceListId;
    }
    return "all";
  }, [customLists, initialListId, initialTargetCatalog?.sourceListId]);

  const [selectedListId, setSelectedListId] = useState<string>(defaultSelectedId);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justPublished, setJustPublished] = useState<PublicCatalogSummary | null>(null);
  const [copied, setCopied] = useState(false);

  const handleSelectTargetSlot = (nextId: string, isSecondSlot: boolean) => {
    setTargetCatalogId(nextId);
    setJustPublished(null);
    setError(null);
    const existing = catalogList.find((c) => c.catalogId === nextId) ?? null;
    if (existing) {
      setPriceTier(existing.priceTier || (isSecondSlot ? "wholesale" : "retail"));
      setCatalogLabel(existing.catalogLabel || "");
      if (
        existing.sourceListId &&
        (existing.sourceListId === "all" ||
          customLists.some((l) => l.id === existing.sourceListId))
      ) {
        setSelectedListId(existing.sourceListId);
      }
    } else {
      setPriceTier(isSecondSlot ? "wholesale" : "retail");
      setCatalogLabel(isSecondSlot ? "Mayorista" : "Minorista");
    }
  };

  const wineMap = useMemo(() => new Map(wines.map((w) => [w.id, w])), [wines]);

  const listOptions = useMemo(() => {
    const computeStats = (items: WineItem[]) => {
      const withPrice = items.filter(
        (w) => resolveWinePriceForTier(w, priceTier, fallbackToRetail) > 0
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
        description: "Todos tus productos con precio disponible",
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
  }, [customLists, fallbackToRetail, priceTier, wineMap, wines]);

  const selectedOption =
    listOptions.find((o) => o.id === selectedListId) ?? listOptions[0];

  const targetExistingSummary =
    catalogList.find((c) => c.catalogId === targetCatalogId) ?? null;
  const activeCatalogSummary = justPublished ?? targetExistingSummary;
  const effectiveCatalogId = activeCatalogSummary?.catalogId || targetCatalogId;
  const activeStoreName =
    activeCatalogSummary?.storeName || slot1Catalog?.storeName || PUBLIC_STORE_NAME;
  const publicPath = getCatalogPublicPath(
    effectiveCatalogId,
    getCatalogDisplaySlugSource({
      storeName: activeStoreName,
      catalogLabel: catalogLabel.trim() || activeCatalogSummary?.catalogLabel,
    })
  );
  const shareableOrigin = getShareableAppOrigin();
  const fullPublicUrl = shareableOrigin ? `${shareableOrigin}${publicPath}` : publicPath;
  const publicUrl = activeCatalogSummary?.shortUrl?.trim() || fullPublicUrl;

  const handlePublish = async () => {
    if (!selectedOption || selectedOption.withPriceCount === 0) return;
    setPublishing(true);
    setError(null);
    try {
      const summary = await onPublish({
        catalogId: targetCatalogId,
        catalogLabel: catalogLabel.trim(),
        priceTier,
        fallbackToRetail,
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
                Elegí en qué URL publicar, la lista de precios y qué productos mostrar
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
          {/* Target Catalog Selector (Slot 1 vs Slot 2) */}
          {slot2Id && (
            <div className="flex flex-col gap-2">
              <p className="text-xs font-semibold text-[#171412]">
                Destino de publicación (hasta 2 URLs independientes)
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectTargetSlot(slot1Id, false)}
                  className={`p-3 rounded-xl border text-left transition-colors ${
                    targetCatalogId === slot1Id
                      ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.05]"
                      : "border-[#E6DFD5] bg-white hover:bg-[#FAF8F5]"
                  }`}
                >
                  <p className="text-xs font-bold text-[#171412] truncate">
                    1 · {slot1Catalog?.catalogLabel?.trim() || "Catálogo Principal"}
                  </p>
                  <p className="text-[11px] text-[#6E655F] mt-0.5 truncate">
                    {slot1Catalog?.published
                      ? `${slot1Catalog.itemCount} prod. · ${slot1Catalog.priceTier === "wholesale" ? "Mayorista" : "Minorista"}`
                      : "Sin publicar"}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectTargetSlot(slot2Id, true)}
                  className={`p-3 rounded-xl border text-left transition-colors ${
                    targetCatalogId === slot2Id
                      ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.05]"
                      : "border-[#E6DFD5] bg-white hover:bg-[#FAF8F5]"
                  }`}
                >
                  <p className="text-xs font-bold text-[#171412] truncate">
                    2 · {slot2Catalog?.catalogLabel?.trim() || "2° Catálogo (Mayorista)"}
                  </p>
                  <p className="text-[11px] text-[#6E655F] mt-0.5 truncate">
                    {slot2Catalog?.published
                      ? `${slot2Catalog.itemCount} prod. · ${slot2Catalog.priceTier === "wholesale" ? "Mayorista" : "Minorista"}`
                      : slot2Catalog
                        ? "Listo para publicar"
                        : "Nuevo (URL propia)"}
                  </p>
                </button>
              </div>
            </div>
          )}

          {/* Label & Price Tier */}
          <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3.5 flex flex-col gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="publish-catalog-label"
                  className="text-xs font-semibold text-[#171412]"
                >
                  Etiqueta / Título del catálogo
                </label>
                <input
                  id="publish-catalog-label"
                  type="text"
                  maxLength={60}
                  value={catalogLabel}
                  onChange={(e) => setCatalogLabel(e.target.value)}
                  placeholder={priceTier === "wholesale" ? "Ej. Mayorista" : "Ej. Minorista"}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                />
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[#171412]">
                  Lista de precios a publicar
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPriceTier("retail")}
                    className={`min-h-[38px] px-2.5 rounded-lg border text-xs font-semibold ${
                      priceTier === "retail"
                        ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                        : "border-[#E6DFD5] bg-white text-[#171412]"
                    }`}
                  >
                    Minorista
                  </button>
                  <button
                    type="button"
                    onClick={() => setPriceTier("wholesale")}
                    className={`min-h-[38px] px-2.5 rounded-lg border text-xs font-semibold ${
                      priceTier === "wholesale"
                        ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                        : "border-[#E6DFD5] bg-white text-[#171412]"
                    }`}
                  >
                    Mayorista
                  </button>
                </div>
              </div>
            </div>

            {priceTier === "wholesale" && (
              <label className="flex items-center gap-2 text-xs text-[#564243] cursor-pointer">
                <input
                  type="checkbox"
                  checked={fallbackToRetail}
                  onChange={(e) => setFallbackToRetail(e.target.checked)}
                  className="rounded border-[#D6CFC5] text-[#7A1C2E]"
                />
                <span>
                  Si un artículo no tiene precio mayorista cargado, publicar su precio minorista
                </span>
              </label>
            )}

            <div className="text-[11px] text-[#6E655F] font-mono truncate border-t border-[#E6DFD5] pt-2">
              URL resultante: {fullPublicUrl}
            </div>

            {onOpenAdminSettings && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="truncate text-[#171412]">
                  <strong>{activeStoreName}</strong> · ntfy:{" "}
                  <span className="font-mono">
                    {activeCatalogSummary?.ntfyTopic || DEFAULT_NTFY_TOPIC}
                  </span>{" "}
                  · WA:{" "}
                  <span className="font-mono">
                    {activeCatalogSummary?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER}
                  </span>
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
            <div className="flex flex-col gap-2 max-h-[240px] overflow-y-auto pr-1">
              {listOptions.map((opt) => {
                const isSelected = selectedListId === opt.id;
                const isCurrentlyPublished =
                  targetExistingSummary?.published &&
                  targetExistingSummary.sourceListId === opt.id;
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

          {(justPublished || targetExistingSummary?.published) && (
            <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] p-3.5 flex flex-col gap-2.5">
              <div className="flex items-start gap-2 text-xs text-[#065F46]">
                <Globe className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {justPublished
                      ? `¡Catálogo publicado con «${justPublished.sourceListName}»!`
                      : `Catálogo público activo: «${targetExistingSummary?.sourceListName}»`}
                  </p>
                  <p className="text-[11px] opacity-90 mt-0.5">
                    {activeCatalogSummary?.itemCount ?? 0} producto
                    {activeCatalogSummary?.itemCount === 1 ? "" : "s"} visibles · Lista{" "}
                    {activeCatalogSummary?.priceTier === "wholesale"
                      ? "Mayorista"
                      : "Minorista"}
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
                      <span>Copiar enlace del catálogo</span>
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
                  {targetExistingSummary?.published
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
