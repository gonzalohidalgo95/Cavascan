import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Check,
  CheckSquare,
  Flag,
  Globe,
  RefreshCw,
  Search,
  ShieldCheck,
  Wine,
} from "lucide-react";
import type { WineItem } from "../types/wine";
import type { CatalogoGlobalDoc } from "../types/globalCatalog";
import {
  auth,
  formatFirestoreUserError,
  isVerifiedNonAnonymousUser,
} from "../lib/firebase";
import { findStrictInventoryDuplicate } from "../lib/globalCatalog";
import {
  getGlobalCatalogV2SyncMeta,
  reportGlobalCatalogArticle,
  searchGlobalCatalogMiniSearch,
  syncGlobalCatalogIncremental,
} from "../lib/globalCatalogV2";
import { buildWineItemFromCatalogoGlobal } from "./GlobalCatalogModal";

export interface GlobalCatalogImportResult {
  importedCount: number;
  importedIds: string[];
}

interface GlobalCatalogViewProps {
  wines: WineItem[];
  userUid: string | null;
  onImportWines: (
    items: WineItem[]
  ) => Promise<GlobalCatalogImportResult | number> | GlobalCatalogImportResult | number;
  onGoToPendingPricing?: (importedWineIds: string[]) => void;
}

export default function GlobalCatalogView({
  wines,
  userUid,
  onImportWines,
  onGoToPendingPricing,
}: GlobalCatalogViewProps) {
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
  const [lastImportedIds, setLastImportedIds] = useState<string[]>([]);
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
        `Se importaron ${importedCount} producto(s) al inventario. Completá precios, costos y stock propios en cada ficha.`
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
      setErrorMsg("Necesitás verificar tu correo electrónico para reportar artículos.");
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
        formatFirestoreUserError(err, "No se pudo enviar el reporte.")
      );
    } finally {
      setSendingReport(false);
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
              Contiene únicamente ficha descriptiva aprobada (sin precios, costos, stock ni cosecha). Sincronizado incrementalmente en IndexedDB e indexado localmente con MiniSearch.
            </p>
            <p className="text-[11px] font-mono tabular-nums text-[#8C7E72] mt-1">
              {allCatalogProducts.length} producto(s) aprobados en copia local
              {syncMeta.lastSyncIso
                ? ` · Última sincronización: ${new Date(syncMeta.lastSyncIso).toLocaleString("es-AR")}`
                : ""}
            </p>
          </div>
        </div>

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
          <span>Sincronizar novedades</span>
        </button>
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
              placeholder="Búsqueda local con MiniSearch por producto, marca, varietal, región o EAN..."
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
            value={selectedMarca}
            onChange={(e) => setSelectedMarca(e.target.value)}
            aria-label="Filtrar por marca o bodega"
            className="min-h-[44px] sm:w-72 px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
          >
            <option value="">Todas las marcas ({marcas.length})</option>
            {marcas.map((m) => (
              <option key={m.marca} value={m.marca}>
                {m.marca} ({m.count})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#F2EEE8]">
          <label className="inline-flex items-center gap-2 text-xs text-[#6E655F]">
            <span>Stock inicial privado al importar:</span>
            <input
              type="number"
              min={0}
              max={10000}
              value={initialQtyStr}
              onChange={(e) => setInitialQtyStr(e.target.value)}
              className="w-20 min-h-[34px] px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono font-semibold text-[#171412] text-center"
            />
          </label>

          <div className="flex flex-wrap items-center gap-2">
            {selectableNonDuplicates.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set(selectableNonDuplicates))}
                  className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412] hover:bg-[#FAF8F5] inline-flex items-center gap-1.5"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Seleccionar nuevos ({selectableNonDuplicates.length})</span>
                </button>

                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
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

        {reportingArticle && (
          <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#92400E]">
                Reportar error en ficha global: {reportingArticle.nombre}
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
                placeholder="Detalle del error (ej: EAN equivocado, marca o volumen incorrecto)..."
                className="flex-1 min-h-[36px] px-3 rounded-lg border border-[#FDE68A] bg-white text-xs text-[#171412]"
              />
              <button
                type="button"
                disabled={sendingReport || reportMotivo.trim().length < 3}
                onClick={() => void handleSubmitReport()}
                className="min-h-[36px] px-3.5 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold disabled:opacity-50"
              >
                {sendingReport ? "Enviando..." : "Enviar reporte"}
              </button>
            </div>
          </div>
        )}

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
            <span>Sincronizando Base Global incremental...</span>
          </div>
        ) : annotatedResults.length === 0 ? (
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-12 text-center flex flex-col items-center gap-2">
            <Globe className="w-10 h-10 text-[#C8B9AA]" />
            <p className="text-sm font-semibold text-[#171412]">
              No se encontraron productos aprobados con ese criterio
            </p>
            <p className="text-xs text-[#6E655F] max-w-md">
              La búsqueda usa la copia local en IndexedDB sin consumir lecturas repetidas en Firestore.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {annotatedResults.map(({ gp, duplicateWine }) => {
              const isSelected = selectedIds.has(gp.articleId);
              const disabledDuplicate = Boolean(duplicateWine);

              return (
                <div
                  key={gp.articleId}
                  onClick={() => {
                    if (!disabledDuplicate) toggleSelected(gp.articleId);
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
                    {gp.imagenPath && gp.imagenPath.startsWith("http") ? (
                      <img
                        src={gp.imagenPath}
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

                    <div className="flex flex-wrap items-center justify-between gap-2 mt-1.5">
                      {gp.eanUnidad ? (
                        <span className="text-[10px] font-mono text-[#6E655F] bg-[#FAF8F5] border border-[#E6DFD5] rounded px-1.5 py-0.5">
                          EAN: {gp.eanUnidad}
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono text-[#8C7E72]">
                          {gp.articleId.slice(0, 12)}
                        </span>
                      )}

                      {userUid && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setReportingArticle(gp);
                          }}
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-[#6E655F] hover:text-[#7A1C2E]"
                        >
                          <Flag className="w-3 h-3" />
                          <span>Reportar error</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
