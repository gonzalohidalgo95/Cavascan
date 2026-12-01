import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Check,
  CheckSquare,
  Globe,
  RefreshCw,
  Search,
  ShieldCheck,
  UploadCloud,
  Wine,
} from "lucide-react";
import type { WineItem } from "../types/wine";
import { formatARS } from "../lib/storage";
import { formatFirestoreUserError } from "../lib/firebase";
import {
  buildWineItemFromGlobalProduct,
  findStrictInventoryDuplicate,
  getAllCachedGlobalCatalogProducts,
  getGlobalCatalogSyncMeta,
  listGlobalCatalogWineries,
  loadNextGlobalCatalogPage,
  searchGlobalCatalogInMemory,
  upsertGlobalCatalogBatchBackground,
  wineItemToGlobalCandidate,
  type GlobalCatalogProduct,
  type GlobalCatalogWinerySummary,
} from "../lib/globalCatalog";

export interface GlobalCatalogImportResult {
  importedCount: number;
  importedIds: string[];
}

interface GlobalCatalogViewProps {
  wines: WineItem[];
  userUid: string | null;
  isSuperAdmin: boolean;
  onImportWines: (
    items: WineItem[]
  ) => Promise<GlobalCatalogImportResult | number> | GlobalCatalogImportResult | number;
  onGoToPendingPricing?: (importedWineIds: string[]) => void;
}

export default function GlobalCatalogView({
  wines,
  userUid,
  isSuperAdmin,
  onImportWines,
  onGoToPendingPricing,
}: GlobalCatalogViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedWineryNorm, setSelectedWineryNorm] = useState("");
  const [wineries, setWineries] = useState<GlobalCatalogWinerySummary[]>([]);
  const [allCatalogProducts, setAllCatalogProducts] = useState<GlobalCatalogProduct[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [loadingWineries, setLoadingWineries] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [syncMeta, setSyncMeta] = useState(() => getGlobalCatalogSyncMeta());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [priceMode, setPriceMode] = useState<"data_only" | "with_reference_price">(
    "data_only"
  );
  const [initialQtyStr, setInitialQtyStr] = useState("1");
  const [importing, setImporting] = useState(false);
  const [syncingMaster, setSyncingMaster] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [lastImportedIds, setLastImportedIds] = useState<string[]>([]);

  const loadCatalogInMemory = useCallback(async (force = false) => {
    setLoadingCatalog(true);
    setLoadingWineries(true);
    setErrorMsg(null);
    try {
      const [procs, wineryList] = await Promise.all([
        getAllCachedGlobalCatalogProducts(force),
        listGlobalCatalogWineries(force),
      ]);
      setAllCatalogProducts(procs);
      setWineries(wineryList);
      setSyncMeta(getGlobalCatalogSyncMeta());
    } catch (err) {
      setErrorMsg(
        formatFirestoreUserError(
          err,
          "No se pudo cargar la Base Global en este momento."
        )
      );
    } finally {
      setLoadingCatalog(false);
      setLoadingWineries(false);
    }
  }, []);

  const handleLoadMorePage = async () => {
    if (loadingMore || !syncMeta.hasMore) return;
    setLoadingMore(true);
    setErrorMsg(null);
    try {
      const pageRes = await loadNextGlobalCatalogPage();
      setAllCatalogProducts(pageRes.items);
      const wineryList = await listGlobalCatalogWineries(false);
      setWineries(wineryList);
      setSyncMeta(getGlobalCatalogSyncMeta());
    } catch (err) {
      setErrorMsg(
        formatFirestoreUserError(
          err,
          "No se pudieron cargar más productos de la Base Global."
        )
      );
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    void loadCatalogInMemory(false);
  }, [loadCatalogInMemory]);

  const results = useMemo(() => {
    return searchGlobalCatalogInMemory(
      allCatalogProducts,
      searchQuery,
      selectedWineryNorm
    );
  }, [allCatalogProducts, searchQuery, selectedWineryNorm]);

  const annotatedResults = useMemo(() => {
    return results.map((gp) => {
      const dup = findStrictInventoryDuplicate(
        {
          nombre: gp.nombre,
          bodega: gp.bodega,
          varietal: gp.varietal,
          volumen: gp.volumen,
          codigoBarra: gp.codigoBarra,
        },
        wines
      );
      return { gp, duplicateWine: dup };
    });
  }, [results, wines]);

  const selectableNonDuplicates = useMemo(
    () => annotatedResults.filter((r) => !r.duplicateWine).map((r) => r.gp.id),
    [annotatedResults]
  );

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectVisibleNonDuplicates = () => {
    setSelectedIds(new Set(selectableNonDuplicates));
  };

  const handleSelectEntireWinery = () => {
    setSelectedIds(new Set(selectableNonDuplicates));
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
  };

  const handleConfirmImport = async () => {
    if (!onImportWines || selectedIds.size === 0 || importing) return;
    setImporting(true);
    setErrorMsg(null);
    try {
      const qty = Math.min(
        100_000,
        Math.max(0, Math.round(Number(initialQtyStr) || 0))
      );
      const toImport = annotatedResults
        .filter((r) => selectedIds.has(r.gp.id) && !r.duplicateWine)
        .map((r) => buildWineItemFromGlobalProduct(r.gp, priceMode, qty));
      if (toImport.length === 0) {
        setImporting(false);
        return;
      }
      const rawRes = await onImportWines(toImport);
      const importedCount =
        typeof rawRes === "number" ? rawRes : rawRes.importedCount;
      const importedIds =
        typeof rawRes === "number"
          ? toImport.slice(0, rawRes).map((w) => w.id)
          : rawRes.importedIds;
      setSelectedIds(new Set());
      setLastImportedIds(importedIds);
      setStatusMessage(
        `Se importaron ${importedCount} producto(s) simultáneamente a tu inventario. Ya podés completar precios y datos uno por uno.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "No se pudieron importar los productos seleccionados."
      );
    } finally {
      setImporting(false);
    }
  };

  const handleSyncSuperAdminMaster = async () => {
    if (!isSuperAdmin || !userUid || syncingMaster) return;
    setSyncingMaster(true);
    setErrorMsg(null);
    setStatusMessage(null);
    setLastImportedIds([]);
    try {
      const candidates = wines.map(wineItemToGlobalCandidate);
      const res = await upsertGlobalCatalogBatchBackground(candidates, {
        uid: userUid,
        isSuperAdmin: true,
        sourceType: "super_admin",
      });
      setStatusMessage(
        `Base Global actualizada: ${res.saved} producto(s) verificados publicados.`
      );
      await loadCatalogInMemory(true);
    } catch (err) {
      setErrorMsg(
        formatFirestoreUserError(
          err,
          "No se pudo publicar el inventario a la Base Global."
        )
      );
    } finally {
      setSyncingMaster(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 pb-12">
      {/* Header Banner */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
            <Globe className="w-6 h-6" />
          </div>
          <div>
            <h1 className="font-serif text-2xl font-semibold text-[#171412]">
              Base Global de Productos (Catálogo Compartido)
            </h1>
            <p className="text-xs text-[#6E655F] mt-0.5">
              Buscá por artículo o bodega, seleccioná productos individuales o bodegas completas (hasta 100+ simultáneos), importá y completá precios o datos faltantes uno por uno.
            </p>
            <p className="text-[11px] font-mono tabular-nums text-[#8C7E72] mt-1">
              {allCatalogProducts.length} producto(s) disponibles en catálogo
              {syncMeta.source === "indexeddb" || syncMeta.source === "memory"
                ? " · Caché local rápida"
                : syncMeta.source === "delta"
                  ? " · Sincronización delta al día"
                  : " · Sincronizado desde la nube"}
              {syncMeta.hasMore ? " · Hay más páginas disponibles" : ""}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadCatalogInMemory(true)}
            disabled={loadingCatalog}
            className="min-h-[40px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-1.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                loadingCatalog ? "animate-spin text-[#7A1C2E]" : ""
              }`}
            />
            <span>Actualizar catálogo</span>
          </button>

          {isSuperAdmin && (
            <button
              type="button"
              disabled={syncingMaster || wines.length === 0}
              onClick={() => void handleSyncSuperAdminMaster()}
              className="min-h-[40px] px-4 rounded-xl bg-[#1E6B43] text-white text-xs font-semibold hover:bg-[#175535] disabled:opacity-50 inline-flex items-center gap-1.5 shadow-xs"
            >
              {syncingMaster ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <UploadCloud className="w-3.5 h-3.5" />
              )}
              <span>Publicar mi inventario ({wines.length})</span>
            </button>
          )}
        </div>
      </div>

      {/* Search & Filters Bar */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col gap-3 shadow-xs">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Búsqueda instantánea en memoria por producto, bodega, varietal, tipo o EAN..."
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[#6E655F] hover:text-[#171412]"
              >
                Limpiar
              </button>
            )}
          </div>

          <select
            value={selectedWineryNorm}
            onChange={(e) => setSelectedWineryNorm(e.target.value)}
            aria-label="Filtrar por bodega"
            className="min-h-[44px] sm:w-72 px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
          >
            <option value="">
              {loadingWineries
                ? "Cargando bodegas..."
                : `Todas las bodegas (${wineries.length})`}
            </option>
            {wineries.map((w) => (
              <option key={w.bodegaNorm} value={w.bodegaNorm}>
                {w.bodega} ({w.count})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#F2EEE8]">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-1">
              <button
                type="button"
                onClick={() => setPriceMode("data_only")}
                className={`min-h-[32px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                  priceMode === "data_only"
                    ? "bg-[#171412] text-white"
                    : "text-[#6E655F] hover:text-[#171412]"
                }`}
              >
                Solo datos del producto
              </button>
              <button
                type="button"
                onClick={() => setPriceMode("with_reference_price")}
                className={`min-h-[32px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                  priceMode === "with_reference_price"
                    ? "bg-[#7A1C2E] text-white"
                    : "text-[#6E655F] hover:text-[#171412]"
                }`}
              >
                Incluir precio ref. / sugerido
              </button>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-[#6E655F]">
              <span>Stock inicial:</span>
              <input
                type="number"
                min={0}
                max={10000}
                value={initialQtyStr}
                onChange={(e) => setInitialQtyStr(e.target.value)}
                className="w-20 min-h-[34px] px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono font-semibold text-[#171412] text-center"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectableNonDuplicates.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleSelectVisibleNonDuplicates}
                  className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-1.5"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Seleccionar nuevos ({selectableNonDuplicates.length})</span>
                </button>

                {selectedWineryNorm && (
                  <button
                    type="button"
                    onClick={handleSelectEntireWinery}
                    className="min-h-[34px] px-3 rounded-lg border border-[#7A1C2E]/30 bg-[#7A1C2E]/10 text-xs font-semibold text-[#7A1C2E] hover:bg-[#7A1C2E]/20 inline-flex items-center gap-1.5"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    <span>Seleccionar bodega completa</span>
                  </button>
                )}

                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs font-medium text-[#6E655F] hover:text-[#171412]"
                  >
                    Limpiar selección ({selectedIds.size})
                  </button>
                )}
              </>
            )}

            {selectedIds.size > 0 && (
              <button
                type="button"
                disabled={importing}
                onClick={() => void handleConfirmImport()}
                className="min-h-[34px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] disabled:opacity-45 inline-flex items-center gap-1.5 shadow-xs"
              >
                {importing ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>Importar seleccionados al inventario ({selectedIds.size})</span>
              </button>
            )}
          </div>
        </div>

        {statusMessage && (
          <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-medium text-[#1E6B43] flex flex-wrap items-center justify-between gap-2.5">
            <span>{statusMessage}</span>
            <div className="flex flex-wrap items-center gap-2">
              {lastImportedIds.length > 0 && onGoToPendingPricing && (
                <button
                  type="button"
                  onClick={() => onGoToPendingPricing(lastImportedIds)}
                  className="min-h-[34px] px-3 rounded-lg bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs"
                >
                  <span>Completar precios y datos uno por uno ({lastImportedIds.length})</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setStatusMessage(null);
                  setLastImportedIds([]);
                }}
                className="font-semibold opacity-75 hover:opacity-100"
              >
                Cerrar
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Catalog Results Grid */}
      <div className="flex-1">
        {loadingCatalog && allCatalogProducts.length === 0 ? (
          <div className="py-20 flex flex-col items-center justify-center gap-3 text-xs text-[#6E655F]">
            <RefreshCw className="w-7 h-7 animate-spin text-[#7A1C2E]" />
            <span>Cargando y sincronizando Base Global en memoria...</span>
          </div>
        ) : annotatedResults.length === 0 ? (
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-12 text-center flex flex-col items-center gap-2">
            <Globe className="w-10 h-10 text-[#C8B9AA]" />
            <p className="text-sm font-semibold text-[#171412]">
              No se encontraron productos con ese criterio
            </p>
            <p className="text-xs text-[#6E655F] max-w-md">
              Probá cambiando el filtro de bodega o el término de búsqueda. La indexación en memoria permite filtrar instantáneamente.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {annotatedResults.map(({ gp, duplicateWine }) => {
              const isSelected = selectedIds.has(gp.id);
              const thumb = gp.imageDataUrl || gp.imageUrl;
              const refPrice = gp.precioReferencia ?? gp.precioSugeridoBodega;
              const disabledDuplicate = Boolean(duplicateWine);

              return (
                <div
                  key={gp.id}
                  onClick={() => {
                    if (!disabledDuplicate) toggleSelected(gp.id);
                  }}
                  className={`rounded-2xl border p-4 flex items-center gap-3.5 transition-colors cursor-pointer ${
                    disabledDuplicate
                      ? "border-[#FDE68A] bg-[#FFFBEB]/60 opacity-80 cursor-not-allowed"
                      : isSelected
                        ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.04]"
                        : "border-[#E6DFD5] bg-white hover:border-[#C8B9AA]"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    disabled={disabledDuplicate}
                    onChange={() => undefined}
                    className="w-4 h-4 accent-[#7A1C2E] shrink-0"
                  />

                  <div className="w-14 h-16 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden flex items-center justify-center shrink-0">
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={gp.nombre}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <Wine className="w-6 h-6 text-[#C8B9AA]" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-xs sm:text-sm font-semibold text-[#171412] truncate">
                        {gp.nombre}
                      </p>
                      {gp.verifiedBySuperAdmin && (
                        <span
                          title="Verificado por administración"
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#1E6B43] text-[10px] font-semibold"
                        >
                          <ShieldCheck className="w-3 h-3" />
                          <span>Verificado</span>
                        </span>
                      )}
                      {duplicateWine && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] text-[10px] font-semibold">
                          Ya en inventario
                        </span>
                      )}
                    </div>

                    <p className="text-[11px] text-[#6E655F] truncate mt-0.5">
                      {[gp.bodega, gp.varietal, gp.tipo, gp.volumen]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>

                    <div className="flex flex-wrap items-center gap-2 mt-1.5">
                      {gp.codigoBarra && (
                        <span className="text-[10px] font-mono text-[#6E655F] bg-[#FAF8F5] border border-[#E6DFD5] rounded px-1.5 py-0.5">
                          {gp.codigoBarra}
                        </span>
                      )}
                      {refPrice !== null && (
                        <span className="text-[11px] font-mono tabular-nums font-semibold text-[#7A1C2E]">
                          Ref. {formatARS(refPrice)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {syncMeta.hasMore && (
          <div className="mt-5 flex justify-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void handleLoadMorePage()}
              className="min-h-[42px] px-5 rounded-xl border border-[#7A1C2E]/35 bg-white hover:bg-[#FAF8F5] text-xs font-semibold text-[#7A1C2E] inline-flex items-center gap-2 shadow-xs disabled:opacity-50"
            >
              {loadingMore && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {loadingMore
                  ? "Cargando más productos..."
                  : `Cargar más productos de Base Global (${allCatalogProducts.length} cargados)`}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
