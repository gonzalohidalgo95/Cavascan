import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Edit3,
  Flag,
  GitMerge,
  Layers,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import {
  approvePropuestaToGlobal,
  batchApprovePropuestasToGlobal,
  findAutoPromotableProposalGroups,
  listGlobalPropuestas,
  listGlobalReportes,
  mergeGlobalDuplicates,
  rejectPropuesta,
  resolveGlobalReporte,
  syncGlobalCatalogIncremental,
} from "../lib/globalCatalogV2";
import { formatFirestoreUserError } from "../lib/firebase";
import { WINE_CATEGORIES } from "../types/wine";
import type {
  CatalogoGlobalDoc,
  GlobalDescriptiveFields,
  PropuestaGlobalDoc,
  ReporteGlobalDoc,
} from "../types/globalCatalog";

interface GlobalModerationPanelProps {
  actorUid: string;
}

export default function GlobalModerationPanel({ actorUid }: GlobalModerationPanelProps) {
  const [subMode, setSubMode] = useState<"propuestas" | "reportes" | "fusion">("propuestas");
  const [estadoFilter, setEstadoFilter] = useState<"pendiente" | "aprobada" | "rechazada" | "todas">("pendiente");
  const [propuestas, setPropuestas] = useState<PropuestaGlobalDoc[]>([]);
  const [reportes, setReportes] = useState<ReporteGlobalDoc[]>([]);
  const [globalCatalogMap, setGlobalCatalogMap] = useState<Map<string, CatalogoGlobalDoc>>(new Map());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [editingPropuesta, setEditingPropuesta] = useState<PropuestaGlobalDoc | null>(null);
  const [editDraft, setEditDraft] = useState<Partial<GlobalDescriptiveFields>>({});
  const [mergeSourceId, setMergeSourceId] = useState("");
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [propsList, repsList, globalDocs] = await Promise.all([
        listGlobalPropuestas(estadoFilter),
        listGlobalReportes(true),
        syncGlobalCatalogIncremental(false),
      ]);
      setPropuestas(propsList);
      setReportes(repsList);
      setGlobalCatalogMap(new Map(globalDocs.map((g) => [g.articleId, g])));
    } catch (err) {
      setError(
        formatFirestoreUserError(
          err,
          "No se pudieron cargar las propuestas y reportes de Base Global."
        )
      );
    } finally {
      setLoading(false);
    }
  }, [estadoFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const autoPromotableGroups = useMemo(
    () => findAutoPromotableProposalGroups(propuestas),
    [propuestas]
  );

  const autoPromotableIdSet = useMemo(() => {
    const s = new Set<string>();
    for (const g of autoPromotableGroups) {
      for (const p of g.proposals) s.add(p.id);
    }
    return s;
  }, [autoPromotableGroups]);

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleApproveSingle = async (p: PropuestaGlobalDoc, overrides?: Partial<GlobalDescriptiveFields>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const articleId = await approvePropuestaToGlobal({
        actorUid,
        propuesta: p,
        overrides,
      });
      setEditingPropuesta(null);
      setNotice(`Propuesta aprobada y publicada en catalogo_global/${articleId}.`);
      await syncGlobalCatalogIncremental(true);
      await loadData();
    } catch (err) {
      setError(formatFirestoreUserError(err, "No se pudo aprobar la propuesta."));
    } finally {
      setBusy(false);
    }
  };

  const handleRejectSingle = async (p: PropuestaGlobalDoc) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await rejectPropuesta({ actorUid, propuestaId: p.id });
      setNotice(`Propuesta «${p.nombre}» rechazada.`);
      await loadData();
    } catch (err) {
      setError(formatFirestoreUserError(err, "No se pudo rechazar la propuesta."));
    } finally {
      setBusy(false);
    }
  };

  const handleBatchApproveSelected = async (listToApprove: PropuestaGlobalDoc[]) => {
    if (busy || listToApprove.length === 0) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const count = await batchApprovePropuestasToGlobal({
        actorUid,
        propuestas: listToApprove,
      });
      setSelectedIds(new Set());
      setNotice(`Se aprobaron en lote ${count} propuesta(s) hacia catalogo_global.`);
      await syncGlobalCatalogIncremental(true);
      await loadData();
    } catch (err) {
      setError(formatFirestoreUserError(err, "Falló la aprobación en lote."));
    } finally {
      setBusy(false);
    }
  };

  const handleMergeDuplicates = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await mergeGlobalDuplicates({
        actorUid,
        sourceArticleId: mergeSourceId.trim(),
        targetArticleId: mergeTargetId.trim(),
      });
      setNotice(
        `Duplicado ${mergeSourceId.trim()} fusionado en ${mergeTargetId.trim()} (confirmaciones acumuladas).`
      );
      setMergeSourceId("");
      setMergeTargetId("");
      await syncGlobalCatalogIncremental(true);
      await loadData();
    } catch (err) {
      setError(formatFirestoreUserError(err, "No se pudieron fusionar los artículos."));
    } finally {
      setBusy(false);
    }
  };

  const handleResolveReport = async (repId: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await resolveGlobalReporte({ actorUid, reporteId: repId });
      setNotice("Reporte marcado como resuelto.");
      await loadData();
    } catch (err) {
      setError(formatFirestoreUserError(err, "No se pudo resolver el reporte."));
    } finally {
      setBusy(false);
    }
  };

  const pendingProposals = useMemo(
    () => propuestas.filter((p) => p.estado === "pendiente"),
    [propuestas]
  );

  const selectedProposals = useMemo(
    () => pendingProposals.filter((p) => selectedIds.has(p.id)),
    [pendingProposals, selectedIds]
  );

  const allAutoPromotableFlat = useMemo(
    () => autoPromotableGroups.flatMap((g) => g.proposals),
    [autoPromotableGroups]
  );

  return (
    <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6DFD5] pb-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-[#171412]">
            Moderación de Base Global Compartida
          </h2>
          <p className="text-xs text-[#6E655F]">
            Solo datos descriptivos. Promoción automática elegible cuando un EAN válido tiene 2+ comercios distintos con huella coincidente.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-[#F2EEE8] p-1">
            <button
              type="button"
              onClick={() => setSubMode("propuestas")}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold ${
                subMode === "propuestas" ? "bg-white text-[#171412] shadow-xs" : "text-[#6E655F]"
              }`}
            >
              Propuestas ({propuestas.length})
            </button>
            <button
              type="button"
              onClick={() => setSubMode("reportes")}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 ${
                subMode === "reportes" ? "bg-white text-[#171412] shadow-xs" : "text-[#6E655F]"
              }`}
            >
              <span>Reportes</span>
              {reportes.length > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-[#7A1C2E] text-white text-[10px]">
                  {reportes.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSubMode("fusion")}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold ${
                subMode === "fusion" ? "bg-white text-[#171412] shadow-xs" : "text-[#6E655F]"
              }`}
            >
              Fusionar duplicados
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading || busy}
            className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs text-[#B91C1C] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2.5 text-xs text-[#065F46] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {subMode === "propuestas" && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={estadoFilter}
                onChange={(e) => setEstadoFilter(e.target.value as typeof estadoFilter)}
                className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium"
              >
                <option value="pendiente">Pendientes</option>
                <option value="aprobada">Aprobadas</option>
                <option value="rechazada">Rechazadas</option>
                <option value="todas">Todas</option>
              </select>

              {allAutoPromotableFlat.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleBatchApproveSelected(allAutoPromotableFlat)}
                  className="min-h-[36px] px-3 rounded-xl bg-[#1E6B43] hover:bg-[#175535] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    Aprobar auto-promocionables (2+ comercios · {autoPromotableGroups.length} grupo/s)
                  </span>
                </button>
              )}
            </div>

            {selectedProposals.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleBatchApproveSelected(selectedProposals)}
                className="min-h-[36px] px-3.5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Aprobar en lote ({selectedProposals.length})</span>
              </button>
            )}
          </div>

          {propuestas.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#6E655F] border border-dashed border-[#E6DFD5] rounded-xl">
              No hay propuestas en estado «{estadoFilter}».
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {propuestas.map((p) => {
                const existingGlobal = globalCatalogMap.get(p.articleId);
                const isAutoPromotable = autoPromotableIdSet.has(p.id);
                const isEditingThis = editingPropuesta?.id === p.id;
                const isSelected = selectedIds.has(p.id);

                const diffs: Array<{ field: string; currentVal: string; proposedVal: string }> = [];
                if (existingGlobal) {
                  const pairs: Array<[string, string, string]> = [
                    ["Nombre", existingGlobal.nombre, p.nombre],
                    ["Marca", existingGlobal.marca, p.marca],
                    ["Categoría", existingGlobal.categoria, p.categoria],
                    ["Varietal", existingGlobal.varietal, p.varietal],
                    ["Volumen", existingGlobal.volumen, p.volumen],
                    ["Región", existingGlobal.region, p.region],
                    ["EAN unidad", existingGlobal.eanUnidad, p.eanUnidad],
                    ["EAN caja", existingGlobal.eanCaja, p.eanCaja],
                    ["Unid/Caja", String(existingGlobal.unidadesPorCaja), String(p.unidadesPorCaja)],
                  ];
                  for (const [field, curr, prop] of pairs) {
                    if (curr !== prop) {
                      diffs.push({ field, currentVal: curr || "—", proposedVal: prop || "—" });
                    }
                  }
                }

                return (
                  <div
                    key={p.id}
                    className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-2.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        {p.estado === "pendiente" && (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => handleToggleSelect(p.id)}
                            className="mt-1 w-4 h-4 accent-[#7A1C2E]"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-[#171412]">
                              {p.nombre}
                            </span>
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-white border border-[#E6DFD5] text-[#6E655F]">
                              {p.articleId}
                            </span>
                            {isAutoPromotable && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#ECFDF5] text-[#1E6B43]">
                                Auto-promocionable (2+ comercios)
                              </span>
                            )}
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#F2EEE8] text-[#171412]">
                              {p.estado}
                            </span>
                          </div>
                          <p className="text-xs text-[#6E655F] mt-0.5">
                            {[p.marca, p.categoria, p.varietal, p.volumen, p.region]
                              .filter(Boolean)
                              .join(" · ")}{" "}
                            {p.eanUnidad ? `· EAN ${p.eanUnidad}` : ""}
                          </p>
                          <p className="text-[11px] text-[#8C7E72] font-mono mt-0.5">
                            Comercio: {p.comercioId} · Huella: {p.huella}
                          </p>
                        </div>
                      </div>

                      {p.estado === "pendiente" && (
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (isEditingThis) {
                                setEditingPropuesta(null);
                              } else {
                                setEditingPropuesta(p);
                                setEditDraft({
                                  nombre: p.nombre,
                                  marca: p.marca,
                                  categoria: p.categoria,
                                  varietal: p.varietal,
                                  volumen: p.volumen,
                                  region: p.region,
                                  eanUnidad: p.eanUnidad,
                                  eanCaja: p.eanCaja,
                                  unidadesPorCaja: p.unidadesPorCaja,
                                });
                              }
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Editar</span>
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleApproveSingle(p)}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#1E6B43] hover:bg-[#175535] text-white text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Aprobar</span>
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRejectSingle(p)}
                            className="min-h-[32px] px-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Rechazar</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {existingGlobal && (
                      <div className="rounded-lg border border-[#E6DFD5] bg-white p-2.5 text-xs">
                        <p className="font-semibold text-[#7A1C2E] mb-1">
                          Diferencias respecto al registro actual en catalogo_global/{existingGlobal.articleId}:
                        </p>
                        {diffs.length === 0 ? (
                          <p className="text-[#1E6B43]">
                            Sin diferencias descriptivas (suma confirmación si se aprueba).
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                            {diffs.map((d) => (
                              <div key={d.field} className="text-[11px] bg-[#FAF8F5] rounded px-2 py-1">
                                <strong>{d.field}:</strong>{" "}
                                <span className="line-through text-[#8C7E72]">{d.currentVal}</span> →{" "}
                                <span className="text-[#171412] font-semibold">{d.proposedVal}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {isEditingThis && (
                      <div className="rounded-xl border border-[#7A1C2E]/30 bg-white p-3 flex flex-col gap-2.5">
                        <p className="text-xs font-semibold text-[#7A1C2E]">
                          Editar campos descriptivos antes de aprobar
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={editDraft.nombre ?? ""}
                            onChange={(e) => setEditDraft({ ...editDraft, nombre: e.target.value })}
                            placeholder="Nombre"
                            className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] text-xs"
                          />
                          <input
                            type="text"
                            value={editDraft.marca ?? ""}
                            onChange={(e) => setEditDraft({ ...editDraft, marca: e.target.value })}
                            placeholder="Marca / Bodega"
                            className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] text-xs"
                          />
                          <select
                            value={editDraft.categoria ?? "Tinto"}
                            onChange={(e) => setEditDraft({ ...editDraft, categoria: e.target.value })}
                            className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] text-xs"
                          >
                            {WINE_CATEGORIES.map((c) => (
                              <option key={c} value={c}>{c}</option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={editDraft.varietal ?? ""}
                            onChange={(e) => setEditDraft({ ...editDraft, varietal: e.target.value })}
                            placeholder="Varietal"
                            className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] text-xs"
                          />
                          <input
                            type="text"
                            value={editDraft.volumen ?? ""}
                            onChange={(e) => setEditDraft({ ...editDraft, volumen: e.target.value })}
                            placeholder="Volumen (ej. 750 ml)"
                            className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] text-xs"
                          />
                          <input
                            type="text"
                            value={editDraft.region ?? ""}
                            onChange={(e) => setEditDraft({ ...editDraft, region: e.target.value })}
                            placeholder="Región"
                            className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] text-xs"
                          />
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingPropuesta(null)}
                            className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] text-xs"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleApproveSingle(p, editDraft)}
                            className="min-h-[34px] px-3.5 rounded-lg bg-[#7A1C2E] text-white text-xs font-semibold"
                          >
                            Guardar edición y aprobar
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subMode === "reportes" && (
        <div className="flex flex-col gap-2.5">
          {reportes.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#6E655F] border border-dashed border-[#E6DFD5] rounded-xl">
              No hay reportes pendientes de usuarios.
            </div>
          ) : (
            reportes.map((rep) => {
              const targetDoc = globalCatalogMap.get(rep.articleId);
              return (
                <div
                  key={rep.id}
                  className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Flag className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      <span className="text-xs font-semibold text-[#171412]">
                        {targetDoc ? targetDoc.nombre : `Artículo ${rep.articleId}`}
                      </span>
                      <span className="text-[10px] font-mono text-[#6E655F]">
                        ({rep.articleId})
                      </span>
                    </div>
                    <p className="text-xs text-[#171412] mt-1">{rep.motivo}</p>
                    <p className="text-[10px] text-[#8C7E72] font-mono mt-0.5">
                      Reportado por UID: {rep.uid}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleResolveReport(rep.id)}
                    className="min-h-[34px] px-3 rounded-lg bg-[#1E6B43] text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Marcar resuelto</span>
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}

      {subMode === "fusion" && (
        <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <GitMerge className="w-4 h-4 text-[#7A1C2E]" />
            <p className="text-xs font-semibold text-[#171412]">
              Fusionar artículos duplicados en catalogo_global
            </p>
          </div>
          <p className="text-xs text-[#6E655F]">
            Transfiere el contador de confirmaciones del artículo origen al destino y elimina el duplicado de catalogo_global.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={mergeSourceId}
              onChange={(e) => setMergeSourceId(e.target.value)}
              placeholder="articleId origen (duplicado a eliminar)"
              className="min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono"
            />
            <input
              type="text"
              value={mergeTargetId}
              onChange={(e) => setMergeTargetId(e.target.value)}
              placeholder="articleId destino (principal que permanece)"
              className="min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs font-mono"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy || !mergeSourceId.trim() || !mergeTargetId.trim()}
              onClick={() => void handleMergeDuplicates()}
              className="min-h-[38px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold disabled:opacity-50"
            >
              Fusionar duplicado
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
