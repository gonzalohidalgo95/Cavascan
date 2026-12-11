import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckSquare,
  Flag,
  Globe,
  RefreshCw,
  Search,
  ShieldCheck,
  Wine,
  X,
} from "lucide-react";
import type { WineItem } from "../types/wine";
import type { CatalogoGlobalDoc } from "../types/globalCatalog";
import { formatFirestoreUserError, isVerifiedNonAnonymousUser, auth } from "../lib/firebase";
import { findStrictInventoryDuplicate } from "../lib/globalCatalog";
import {
  getGlobalCatalogV2SyncMeta,
  reportGlobalCatalogArticle,
  searchGlobalCatalogMiniSearch,
  syncGlobalCatalogIncremental,
} from "../lib/globalCatalogV2";

interface GlobalCatalogModalProps {
  mode?: "import" | "pick";
  wines: WineItem[];
  userUid: string | null;
  onImportWines?: (items: WineItem[]) => Promise<number> | number;
  onPickProduct?: (product: CatalogoGlobalDoc) => void;
  onClose: () => void;
}

export function buildWineItemFromCatalogoGlobal(
  gp: CatalogoGlobalDoc,
  initialQuantity = 1
): WineItem {
  const nowIso = new Date().toISOString();
  const safeQty = Math.min(100_000, Math.max(0, Math.round(initialQuantity) || 0));
  const hasHttpImg = Boolean(gp.imagenPath && gp.imagenPath.startsWith("http"));
  return {
    id: `gl_${gp.articleId}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    globalId: gp.articleId,
    nombre: gp.nombre,
    bodega: gp.marca || "",
    tipo: gp.categoria,
    varietal: gp.varietal || "",
    cosecha: "",
    region: gp.region || "",
    volumen: gp.volumen || "750 ml",
    precioSugeridoBodega: null,
    precio: null,
    precioMayorista: null,
    precioEtiqueta: null,
    cantidad: safeQty,
    stockMinimo: null,
    outOfStock: safeQty === 0,
    fuentePrecio: "",
    productoUrl: "",
    notas: "",
    codigoBarra: gp.eanUnidad || "",
    codigoBarraCaja: gp.eanCaja || "",
    unidadesPorCaja: gp.unidadesPorCaja || 6,
    imagenPath: gp.imagenPath || "",
    scannedImageDataUrl: "",
    storeImageDataUrl: "",
    storeImageUrl: hasHttpImg ? gp.imagenPath : "",
    activeImage: "store",
    scannedAt: nowIso,
    updatedAt: nowIso,
    enriched: Boolean(gp.imagenPath),
  };
}

export default function GlobalCatalogModal({
  mode = "import",
  wines,
  userUid,
  onImportWines,
  onPickProduct,
  onClose,
}: GlobalCatalogModalProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedMarca, setSelectedMarca] = useState("");
  const [allCatalogProducts, setAllCatalogProducts] = useState<CatalogoGlobalDoc[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [syncMeta, setSyncMeta] = useState(() => getGlobalCatalogV2SyncMeta());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [initialQtyStr, setInitialQtyStr] = useState("1");
  const [importing, setImporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [reportingArticle, setReportingArticle] = useState<CatalogoGlobalDoc | null>(null);
  const [reportMotivo, setReportMotivo] = useState("");
  const [sendingReport, setSendingReport] = useState(false);

  const loadCatalogInMemory = useCallback(async (force = false) => {
    setLoadingCatalog(true);
    setErrorMsg(null);
    try {
      const docs = await syncGlobalCatalogIncremental(force);
      setAllCatalogProducts(docs);
      setSyncMeta(getGlobalCatalogV2SyncMeta());
    } catch (err) {
      setErrorMsg(
        formatFirestoreUserError(
          err,
          "No se pudo cargar la Base Global en este momento."
        )
      );
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalogInMemory(false);
  }, [loadCatalogInMemory]);

  const marcas = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of allCatalogProducts) {
      const m = (item.marca || "").trim();
      if (!m) continue;
      counts.set(m, (counts.get(m) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([marca, count]) => ({ marca, count }))
      .sort((a, b) => a.marca.localeCompare(b.marca, "es"));
  }, [allCatalogProducts]);

  const results = useMemo(() => {
    const base = searchGlobalCatalogMiniSearch(allCatalogProducts, searchQuery);
    if (!selectedMarca) return base;
    return base.filter((it) => it.marca === selectedMarca);
  }, [allCatalogProducts, searchQuery, selectedMarca]);

  const annotatedResults = useMemo(() => {
    return results.map((gp) => {
      const dup = findStrictInventoryDuplicate(
        {
          nombre: gp.nombre,
          bodega: gp.marca,
          varietal: gp.varietal,
          volumen: gp.volumen,
          codigoBarra: gp.eanUnidad,
        },
        wines
      );
      return { gp, duplicateWine: dup };
    });
  }, [results, wines]);

  const selectableNonDuplicates = useMemo(
    () => annotatedResults.filter((r) => !r.duplicateWine).map((r) => r.gp.articleId),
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
        .filter((r) => selectedIds.has(r.gp.articleId) && !r.duplicateWine)
        .map((r) => buildWineItemFromCatalogoGlobal(r.gp, qty));
      if (toImport.length === 0) {
        setImporting(false);
        return;
      }
      const importedCount = await onImportWines(toImport);
      setSelectedIds(new Set());
      setStatusMessage(
        `Se importaron ${importedCount} producto(s) al inventario. Completá precio, costo y stock en tu comercio.`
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

  const handleSubmitReport = async () => {
    if (!reportingArticle || !userUid || sendingReport) return;
    if (!isVerifiedNonAnonymousUser(auth.currentUser)) {
      setErrorMsg("Necesitás verificar tu correo para enviar reportes a la Base Global.");
      return;
    }
    setSendingReport(true);
    setErrorMsg(null);
    try {
      await reportGlobalCatalogArticle({
        articleId: reportingArticle.articleId,
        motivo: reportMotivo,
        uid: userUid,
      });
      setStatusMessage(`Reporte enviado para "${reportingArticle.nombre}".`);
      setReportingArticle(null);
      setReportMotivo("");
    } catch (err) {
      setErrorMsg(
        formatFirestoreUserError(err, "No se pudo registrar el reporte.")
      );
    } finally {
      setSendingReport(false);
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
                  : "Base Global Compartida (Solo datos descriptivos)"}
              </h2>
              <p className="text-xs text-[#6E655F] truncate">
                Búsqueda local con MiniSearch + sincronización incremental en IndexedDB ({syncMeta.count} artículos). Sin precios ni stock de otros comercios.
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
                placeholder="Buscar por nombre, marca/bodega, varietal, región o EAN..."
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
              value={selectedMarca}
              onChange={(e) => setSelectedMarca(e.target.value)}
              aria-label="Filtrar por marca o bodega"
              className="min-h-[42px] sm:w-64 px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
            >
              <option value="">Todas las marcas ({marcas.length})</option>
              {marcas.map((m) => (
                <option key={m.marca} value={m.marca}>
                  {m.marca} ({m.count})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void loadCatalogInMemory(true)}
              disabled={loadingCatalog}
              className="min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  loadingCatalog ? "animate-spin text-[#7A1C2E]" : ""
                }`}
              />
              <span className="hidden sm:inline">Sincronizar delta</span>
            </button>
          </div>

          {mode === "import" && (
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <label className="inline-flex items-center gap-1.5 text-xs text-[#6E655F]">
                <span>Stock inicial privado al importar:</span>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  value={initialQtyStr}
                  onChange={(e) => setInitialQtyStr(e.target.value)}
                  className="w-16 min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono font-semibold text-[#171412] text-center"
                />
              </label>

              <div className="flex flex-wrap items-center gap-2">
                {selectableNonDuplicates.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set(selectableNonDuplicates))}
                    className="min-h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-semibold text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-1"
                  >
                    <CheckSquare className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Seleccionar nuevos ({selectableNonDuplicates.length})</span>
                  </button>
                )}

                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="min-h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-medium text-[#6E655F] hover:text-[#171412]"
                  >
                    Limpiar ({selectedIds.size})
                  </button>
                )}
              </div>
            </div>
          )}

          {reportingArticle && (
            <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#92400E]">
                  Reportar error descriptivo en: {reportingArticle.nombre}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setReportingArticle(null);
                    setReportMotivo("");
                  }}
                  className="text-xs font-semibold text-[#92400E]"
                >
                  Cancelar
                </button>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  maxLength={500}
                  value={reportMotivo}
                  onChange={(e) => setReportMotivo(e.target.value)}
                  placeholder="Describí el error (ej: EAN incorrecto, volumen real 1000 ml, marca mal escrita)..."
                  className="flex-1 min-h-[36px] px-3 rounded-lg border border-[#FDE68A] bg-white text-xs text-[#171412]"
                />
                <button
                  type="button"
                  disabled={sendingReport || reportMotivo.trim().length < 3}
                  onClick={() => void handleSubmitReport()}
                  className="min-h-[36px] px-3 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {sendingReport ? "Enviando..." : "Enviar reporte"}
                </button>
              </div>
            </div>
          )}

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
              <span>Sincronizando Base Global desde Firestore / IndexedDB...</span>
            </div>
          ) : annotatedResults.length === 0 ? (
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 text-center flex flex-col items-center gap-2">
              <Globe className="w-8 h-8 text-[#C8B9AA]" />
              <p className="text-sm font-semibold text-[#171412]">
                No se encontraron productos aprobados con ese criterio
              </p>
              <p className="text-xs text-[#6E655F] max-w-md">
                Podés crear el artículo en tu inventario; si tenés activa la opción compartirEnGlobal, se enviará como propuesta moderada.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {annotatedResults.map(({ gp, duplicateWine }) => {
                const isSelected = selectedIds.has(gp.articleId);
                const disabledDuplicate = mode === "import" && Boolean(duplicateWine);

                return (
                  <div
                    key={gp.articleId}
                    onClick={() => {
                      if (mode === "pick" && onPickProduct) {
                        onPickProduct(gp);
                        return;
                      }
                      if (!disabledDuplicate) toggleSelected(gp.articleId);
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
                      {gp.imagenPath && gp.imagenPath.startsWith("http") ? (
                        <img
                          src={gp.imagenPath}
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
                        <span
                          title={`${gp.confirmaciones} confirmación(es)`}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#1E6B43] text-[10px] font-semibold"
                        >
                          <ShieldCheck className="w-3 h-3" />
                          <span>Aprobado ({gp.confirmaciones})</span>
                        </span>
                        {duplicateWine && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] text-[10px] font-semibold">
                            Ya en inventario
                          </span>
                        )}
                      </div>

                      <p className="text-[11px] text-[#6E655F] truncate mt-0.5">
                        {[gp.marca, gp.varietal, gp.categoria, gp.volumen, gp.region]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>

                      <div className="flex flex-wrap items-center justify-between gap-2 mt-1">
                        {gp.eanUnidad ? (
                          <span className="text-[10px] font-mono text-[#6E655F] bg-[#FAF8F5] border border-[#E6DFD5] rounded px-1.5 py-0.5">
                            EAN: {gp.eanUnidad}
                          </span>
                        ) : (
                          <span className="text-[10px] font-mono text-[#8C7E72]">
                            ID: {gp.articleId.slice(0, 12)}
                          </span>
                        )}

                        {userUid && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setReportingArticle(gp);
                            }}
                            title="Reportar error en este artículo global"
                            className="inline-flex items-center gap-1 text-[10px] font-medium text-[#6E655F] hover:text-[#7A1C2E]"
                          >
                            <Flag className="w-3 h-3" />
                            <span>Reportar error</span>
                          </button>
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
