import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckSquare,
  Globe,
  RefreshCw,
  Search,
  ShieldCheck,
  UploadCloud,
  Wine,
  X,
} from "lucide-react";
import type { WineItem } from "../types/wine";
import { formatARS } from "../lib/storage";
import { formatFirestoreUserError } from "../lib/firebase";
import {
  buildWineItemFromGlobalProduct,
  findStrictInventoryDuplicate,
  getAllCachedGlobalCatalogProducts,
  listGlobalCatalogWineries,
  searchGlobalCatalogInMemory,
  upsertGlobalCatalogBatchBackground,
  wineItemToGlobalCandidate,
  type GlobalCatalogProduct,
  type GlobalCatalogWinerySummary,
} from "../lib/globalCatalog";

interface GlobalCatalogModalProps {
  mode?: "import" | "pick";
  wines: WineItem[];
  userUid: string | null;
  isSuperAdmin: boolean;
  onImportWines?: (items: WineItem[]) => Promise<number> | number;
  onPickProduct?: (
    product: GlobalCatalogProduct,
    priceMode: "data_only" | "with_reference_price"
  ) => void;
  onClose: () => void;
}

export default function GlobalCatalogModal({
  mode = "import",
  wines,
  userUid,
  isSuperAdmin,
  onImportWines,
  onPickProduct,
  onClose,
}: GlobalCatalogModalProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedWineryNorm, setSelectedWineryNorm] = useState("");
  const [wineries, setWineries] = useState<GlobalCatalogWinerySummary[]>([]);
  const [allCatalogProducts, setAllCatalogProducts] = useState<GlobalCatalogProduct[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [loadingWineries, setLoadingWineries] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [priceMode, setPriceMode] = useState<"data_only" | "with_reference_price">(
    "data_only"
  );
  const [initialQtyStr, setInitialQtyStr] = useState("1");
  const [importing, setImporting] = useState(false);
  const [syncingMaster, setSyncingMaster] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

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

  useEffect(() => {
    void loadCatalogInMemory(false);
  }, [loadCatalogInMemory]);

  // Instant in-memory search derivation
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
      const importedCount = await onImportWines(toImport);
      setSelectedIds(new Set());
      setStatusMessage(
        `Se importaron ${importedCount} producto(s) simultáneamente al inventario. Ya podés actualizar precios y datos individualmente.`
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
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Base Global de Productos"
    >
      <div className="bg-[#FAF8F5] w-full sm:max-w-4xl max-h-[92vh] rounded-t-3xl sm:rounded-2xl border border-[#E6DFD5] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 bg-white border-b border-[#E6DFD5] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <Globe className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-[#171412] truncate">
                {mode === "pick"
                  ? "Autocompletar desde Base Global"
                  : "Base Global de Productos"}
              </h2>
              <p className="text-xs text-[#6E655F] truncate">
                {mode === "pick"
                  ? "Buscá por nombre, bodega o código de barras para completar la ficha con 1 clic."
                  : "Buscá por producto o bodega, seleccioná múltiples o bodegas completas (hasta 100+ simultáneos), importá y completá precios o datos faltantes uno por uno."}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar Base Global"
            className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-[#F2EEE8] flex items-center justify-center text-[#171412] shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search & Filters */}
        <div className="p-4 bg-white border-b border-[#E6DFD5] flex flex-col gap-3 shrink-0">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Búsqueda instantánea en memoria (producto, bodega, varietal o EAN)..."
                className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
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
              className="min-h-[42px] sm:w-64 px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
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

            <button
              type="button"
              onClick={() => void loadCatalogInMemory(true)}
              disabled={loadingCatalog}
              title="Actualizar catálogo global"
              className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  loadingCatalog ? "animate-spin text-[#7A1C2E]" : ""
                }`}
              />
              <span className="hidden sm:inline">Actualizar</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-1">
                <button
                  type="button"
                  onClick={() => setPriceMode("data_only")}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors ${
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
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors ${
                    priceMode === "with_reference_price"
                      ? "bg-[#7A1C2E] text-white"
                      : "text-[#6E655F] hover:text-[#171412]"
                  }`}
                >
                  Incluir precio ref. / sugerido
                </button>
              </div>

              {mode === "import" && (
                <label className="inline-flex items-center gap-1.5 text-xs text-[#6E655F]">
                  <span>Stock inicial:</span>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    value={initialQtyStr}
                    onChange={(e) => setInitialQtyStr(e.target.value)}
                    className="w-16 min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono font-semibold text-[#171412] text-center"
                  />
                </label>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {mode === "import" && selectableNonDuplicates.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleSelectVisibleNonDuplicates}
                    className="min-h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-semibold text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-1"
                  >
                    <CheckSquare className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Seleccionar todos ({selectableNonDuplicates.length})</span>
                  </button>

                  {selectedWineryNorm && (
                    <button
                      type="button"
                      onClick={handleSelectEntireWinery}
                      className="min-h-[32px] px-2.5 rounded-lg border border-[#7A1C2E]/30 bg-[#7A1C2E]/10 text-[11px] font-semibold text-[#7A1C2E] hover:bg-[#7A1C2E]/20 inline-flex items-center gap-1"
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                      <span>Seleccionar bodega completa</span>
                    </button>
                  )}

                  {selectedIds.size > 0 && (
                    <button
                      type="button"
                      onClick={handleClearSelection}
                      className="min-h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-medium text-[#6E655F] hover:text-[#171412]"
                    >
                      Limpiar ({selectedIds.size})
                    </button>
                  )}
                </>
              )}

              {isSuperAdmin && mode === "import" && (
                <button
                  type="button"
                  disabled={syncingMaster || wines.length === 0}
                  onClick={() => void handleSyncSuperAdminMaster()}
                  className="min-h-[32px] px-3 rounded-lg bg-[#1E6B43] text-white text-[11px] font-semibold hover:bg-[#175535] disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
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

          {statusMessage && (
            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs font-medium text-[#1E6B43] flex items-center justify-between gap-2">
              <span>{statusMessage}</span>
              <button
                type="button"
                onClick={() => setStatusMessage(null)}
                className="font-semibold opacity-75 hover:opacity-100"
              >
                Cerrar
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto p-4">
          {loadingCatalog && allCatalogProducts.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-[#6E655F]">
              <RefreshCw className="w-6 h-6 animate-spin text-[#7A1C2E]" />
              <span>Cargando Base Global en memoria...</span>
            </div>
          ) : annotatedResults.length === 0 ? (
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 text-center flex flex-col items-center gap-2">
              <Globe className="w-8 h-8 text-[#C8B9AA]" />
              <p className="text-sm font-semibold text-[#171412]">
                No se encontraron productos con ese criterio
              </p>
              <p className="text-xs text-[#6E655F] max-w-md">
                Probá cambiando el filtro de bodega o el término de búsqueda. La indexación en memoria permite filtrar instantáneamente.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {annotatedResults.map(({ gp, duplicateWine }) => {
                const isSelected = selectedIds.has(gp.id);
                const thumb = gp.imageDataUrl || gp.imageUrl;
                const refPrice = gp.precioReferencia ?? gp.precioSugeridoBodega;
                const disabledDuplicate = mode === "import" && Boolean(duplicateWine);

                return (
                  <div
                    key={gp.id}
                    onClick={() => {
                      if (mode === "pick" && onPickProduct) {
                        onPickProduct(gp, priceMode);
                        return;
                      }
                      if (!disabledDuplicate) toggleSelected(gp.id);
                    }}
                    className={`rounded-xl border p-3 flex items-center gap-3 transition-colors ${
                      disabledDuplicate
                        ? "border-[#FDE68A] bg-[#FFFBEB]/60 opacity-80 cursor-not-allowed"
                        : isSelected
                          ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.04] cursor-pointer"
                          : "border-[#E6DFD5] bg-white hover:border-[#C8B9AA] cursor-pointer"
                    }`}
                  >
                    {mode === "import" && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={disabledDuplicate}
                        onChange={() => undefined}
                        className="w-4 h-4 accent-[#7A1C2E] shrink-0"
                      />
                    )}

                    <div className="w-12 h-14 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden flex items-center justify-center shrink-0">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={gp.nombre}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <Wine className="w-5 h-5 text-[#C8B9AA]" />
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

                      <div className="flex flex-wrap items-center gap-2 mt-1">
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

                    {mode === "pick" && (
                      <span className="px-2.5 py-1.5 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-semibold shrink-0 inline-flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" />
                        <span>Usar</span>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-white border-t border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="text-xs text-[#6E655F] tabular-nums">
            {annotatedResults.length} resultado{annotatedResults.length === 1 ? "" : "s"}
            {mode === "import" && selectedIds.size > 0
              ? ` · ${selectedIds.size} seleccionado${selectedIds.size === 1 ? "" : "s"}`
              : ""}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8]"
            >
              Cerrar
            </button>

            {mode === "import" && (
              <button
                type="button"
                disabled={selectedIds.size === 0 || importing}
                onClick={() => void handleConfirmImport()}
                className="min-h-[42px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] disabled:opacity-45 inline-flex items-center gap-1.5"
              >
                {importing ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>Importar seleccionados ({selectedIds.size})</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
