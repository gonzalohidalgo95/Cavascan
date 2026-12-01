import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Globe,
  Layers,
  PlusCircle,
  Sparkles,
  Trash2,
  Wine,
  X,
} from "lucide-react";
import type { BackgroundScanJob } from "../types/wine";
import { formatARS, getDisplayImage } from "../lib/storage";

interface DuplicateConfirmModalProps {
  job: BackgroundScanJob;
  pendingCount: number;
  onAddSeparate: () => void;
  onMergeExisting: () => void;
  onIncorporateGlobalWithPrice?: () => void;
  onIncorporateGlobalWithoutPrice?: () => void;
  onKeepScannedGlobal?: () => void;
  onDiscard: () => void;
  onPostpone: () => void;
}

export default function DuplicateConfirmModal({
  job,
  pendingCount,
  onAddSeparate,
  onMergeExisting,
  onIncorporateGlobalWithPrice,
  onIncorporateGlobalWithoutPrice,
  onKeepScannedGlobal,
  onDiscard,
  onPostpone,
}: DuplicateConfirmModalProps) {
  // 1. Global Catalog match flow
  if (job.status === "confirm_global" && job.globalPrompt) {
    const { globalProduct: gp, incomingWine: inc } = job.globalPrompt;
    const globalImg = gp.imageDataUrl || gp.imageUrl || "";
    const scanImg = inc.scannedImageDataUrl;
    const refPrice = gp.precioReferencia ?? gp.precioSugeridoBodega ?? null;

    return (
      <div
        className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="global-confirm-title"
      >
        <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl max-h-[92vh] overflow-y-auto flex flex-col">
          {/* Header */}
          <div className="sticky top-0 z-10 bg-white/95 backdrop-blur-xs border-b border-[#E6DFD5] px-5 py-4 flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#E8F5E9] border border-[#2E7D32]/30 text-[#1B5E20] flex items-center justify-center shrink-0">
                <Globe className="w-5 h-5 text-[#1E6B43]" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="global-confirm-title"
                    className="text-lg sm:text-xl font-semibold text-[#171412] leading-tight"
                  >
                    Producto encontrado en Base Global
                  </h2>
                  {pendingCount > 1 && (
                    <span className="px-2 py-0.5 rounded-md bg-[#FEF3C7] text-[#92400E] text-[11px] font-semibold tabular-nums">
                      {pendingCount} por confirmar
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#6E655F] mt-1 leading-relaxed">
                  Se identificó una ficha oficial verificada en el catálogo global. Podés incorporarla directamente o guardar solo tu escaneo.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onPostpone}
              aria-label="Decidir después"
              className="min-h-[40px] min-w-[40px] rounded-lg border border-[#E6DFD5] text-[#6E655F] hover:text-[#171412] hover:bg-[#FAF8F5] flex items-center justify-center shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Comparison Cards */}
          <div className="p-5 flex flex-col gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Global Catalog Official Card */}
              <div className="rounded-xl border-2 border-[#1E6B43]/40 bg-[#F4F9F6] p-3.5 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#1E6B43] inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#1E6B43]" />
                    <span>Ficha Base Global</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-white border border-[#C8E6C9] text-[11px] font-medium text-[#1B5E20]">
                    {gp.tipo}
                  </span>
                </div>

                <div className="flex items-start gap-3">
                  <div className="w-16 h-20 rounded-lg border border-[#C8E6C9] bg-white overflow-hidden shrink-0 flex items-center justify-center">
                    {globalImg ? (
                      <img
                        src={globalImg}
                        alt={gp.nombre}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Wine className="w-5 h-5 text-[#81C784]" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[#171412] leading-snug">
                      {gp.nombre}
                    </p>
                    <p className="text-xs text-[#6E655F] mt-1">
                      {gp.bodega || "Bodega verificada"}
                    </p>
                    <p className="text-xs text-[#171412] font-medium mt-1">
                      {[gp.varietal, gp.cosecha, gp.volumen].filter(Boolean).join(" · ")}
                    </p>
                    {gp.codigoBarra && (
                      <p className="text-[11px] font-mono text-[#6E655F] mt-1">
                        EAN: {gp.codigoBarra}
                      </p>
                    )}
                    {refPrice !== null && (
                      <p className="text-xs font-mono font-semibold text-[#1E6B43] mt-1 tabular-nums">
                        Ref: {formatARS(refPrice)}
                      </p>
                    )}
                  </div>
                </div>

                <p className="text-[11px] text-[#2E7D32] bg-white/90 rounded-lg border border-[#C8E6C9] px-2.5 py-1.5 leading-relaxed">
                  Incluye foto en alta definición, código de barras verificado y datos estandarizados.
                </p>
              </div>

              {/* Scanned Card */}
              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#6E655F]">
                    Tu escaneo con cámara
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-white border border-[#E6DFD5] text-[11px] font-medium text-[#171412]">
                    {inc.tipo}
                  </span>
                </div>

                <div className="flex items-start gap-3">
                  <div className="w-16 h-20 rounded-lg border border-[#E6DFD5] bg-white overflow-hidden shrink-0 flex items-center justify-center">
                    {scanImg ? (
                      <img
                        src={scanImg}
                        alt={inc.nombre}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Wine className="w-5 h-5 text-[#C8B9AA]" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[#171412] leading-snug">
                      {inc.nombre}
                    </p>
                    <p className="text-xs text-[#6E655F] mt-1">
                      {inc.bodega || "Bodega detectada"}
                    </p>
                    <p className="text-xs text-[#171412] font-medium mt-1">
                      {[inc.varietal, inc.cosecha, inc.volumen].filter(Boolean).join(" · ")}
                    </p>
                    {inc.precio !== null && (
                      <p className="text-xs font-mono font-semibold text-[#7A1C2E] mt-1 tabular-nums">
                        Precio leído: {formatARS(inc.precio)}
                      </p>
                    )}
                  </div>
                </div>

                {inc.notas && (
                  <p className="text-[11px] text-[#6E655F] bg-white rounded-lg border border-[#E6DFD5] px-2.5 py-1.5 line-clamp-2">
                    {inc.notas}
                  </p>
                )}
              </div>
            </div>

            <p className="text-xs text-[#6E655F] bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl px-3.5 py-2.5 leading-relaxed">
              Elegí <strong className="text-[#171412]">Incorporar de Base Global</strong> para usar la foto de calidad y datos estandarizados, o <strong className="text-[#171412]">Guardar solo mi escaneo</strong> si preferís conservar tu propia foto y descripción.
            </p>
          </div>

          {/* Actions */}
          <div className="border-t border-[#E6DFD5] bg-[#FAF8F5] px-5 py-4 flex flex-col gap-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={onIncorporateGlobalWithPrice || onAddSeparate}
                className="min-h-[48px] px-4 rounded-xl bg-[#1E6B43] hover:bg-[#185937] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2"
              >
                <Sparkles className="w-4 h-4 shrink-0 text-[#A5D6A7]" />
                <span>
                  {refPrice !== null
                    ? "Incorporar de Base Global (con precio)"
                    : "Incorporar de Base Global"}
                </span>
              </button>

              {refPrice !== null ? (
                <button
                  type="button"
                  onClick={onIncorporateGlobalWithoutPrice || onAddSeparate}
                  className="min-h-[48px] px-4 rounded-xl bg-[#171412] hover:bg-[#2E2926] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2"
                >
                  <Globe className="w-4 h-4 shrink-0" />
                  <span>Incorporar ficha (sin precio)</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onKeepScannedGlobal || onAddSeparate}
                  className="min-h-[48px] px-4 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[#171412] text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2"
                >
                  <PlusCircle className="w-4 h-4 shrink-0" />
                  <span>Guardar solo mi escaneo</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                {refPrice !== null && onKeepScannedGlobal && (
                  <button
                    type="button"
                    onClick={onKeepScannedGlobal}
                    className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-[#6E655F] hover:text-[#171412] hover:bg-white border border-transparent hover:border-[#E6DFD5] transition-colors"
                  >
                    Guardar solo mi escaneo
                  </button>
                )}
                <button
                  type="button"
                  onClick={onDiscard}
                  className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] transition-colors inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Descartar foto</span>
                </button>
              </div>

              <button
                type="button"
                onClick={onPostpone}
                className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-[#6E655F] hover:text-[#171412] hover:bg-white border border-transparent hover:border-[#E6DFD5] transition-colors inline-flex items-center gap-1.5"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Decidir después</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2. Local Duplicate in merchant inventory flow
  const prompt = job.duplicatePrompt;
  if (!prompt) return null;

  const { existingWineSnapshot: existing, incomingWine: incoming, reason } = prompt;
  const existingImg = getDisplayImage(existing);
  const incomingImg = incoming.scannedImageDataUrl;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="duplicate-confirm-title"
    >
      <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl max-h-[92vh] overflow-y-auto flex flex-col">
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white/95 backdrop-blur-xs border-b border-[#E6DFD5] px-5 py-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#FEF3C7] border border-[#F59E0B]/35 text-[#B45309] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="duplicate-confirm-title"
                  className="text-lg sm:text-xl font-semibold text-[#171412] leading-tight"
                >
                  ¿Es el mismo producto o uno distinto?
                </h2>
                {pendingCount > 1 && (
                  <span className="px-2 py-0.5 rounded-md bg-[#FEF3C7] text-[#92400E] text-[11px] font-semibold tabular-nums">
                    {pendingCount} por confirmar
                  </span>
                )}
              </div>
              <p className="text-xs text-[#6E655F] mt-1 leading-relaxed">
                {reason}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onPostpone}
            aria-label="Decidir después"
            className="min-h-[40px] min-w-[40px] rounded-lg border border-[#E6DFD5] text-[#6E655F] hover:text-[#171412] hover:bg-[#FAF8F5] flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Comparison Grid */}
        <div className="p-5 flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {/* Incoming Scan */}
            <div className="rounded-xl border-2 border-[#7A1C2E]/35 bg-[#FAF8F5] p-3.5 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[#7A1C2E]">
                  Nuevo escaneo
                </span>
                <span className="px-2 py-0.5 rounded-md bg-white border border-[#E6DFD5] text-[11px] font-medium text-[#171412]">
                  {incoming.tipo}
                </span>
              </div>

              <div className="flex items-start gap-3">
                <div className="w-16 h-20 rounded-lg border border-[#E6DFD5] bg-white overflow-hidden shrink-0 flex items-center justify-center">
                  {incomingImg ? (
                    <img
                      src={incomingImg}
                      alt={incoming.nombre}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Wine className="w-5 h-5 text-[#C8B9AA]" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[#171412] leading-snug">
                    {incoming.nombre}
                  </p>
                  <p className="text-xs text-[#6E655F] mt-1">
                    {incoming.bodega || "Bodega sin especificar"}
                  </p>
                  <p className="text-xs text-[#171412] font-medium mt-1">
                    {[
                      incoming.varietal || "Cepa sin especificar",
                      incoming.cosecha || "Sin cosecha",
                      incoming.volumen,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {incoming.precio !== null && (
                    <p className="text-xs font-mono font-semibold text-[#7A1C2E] mt-1.5 tabular-nums">
                      {formatARS(incoming.precio)}
                    </p>
                  )}
                </div>
              </div>

              {incoming.notas && (
                <p className="text-[11px] text-[#6E655F] bg-white rounded-lg border border-[#E6DFD5] px-2.5 py-1.5 line-clamp-2">
                  {incoming.notas}
                </p>
              )}
            </div>

            {/* Existing Wine in Inventory */}
            <div className="rounded-xl border border-[#E6DFD5] bg-white p-3.5 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[#6E655F]">
                  Ya en tu catálogo
                </span>
                <span className="px-2 py-0.5 rounded-md bg-[#F2EEE8] text-[11px] font-mono font-semibold text-[#171412] tabular-nums">
                  {existing.cantidad} {existing.cantidad === 1 ? "unidad" : "unidades"} · {existing.tipo}
                </span>
              </div>

              <div className="flex items-start gap-3">
                <div className="w-16 h-20 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden shrink-0 flex items-center justify-center">
                  {existingImg ? (
                    <img
                      src={existingImg}
                      alt={existing.nombre}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Wine className="w-5 h-5 text-[#C8B9AA]" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[#171412] leading-snug">
                    {existing.nombre}
                  </p>
                  <p className="text-xs text-[#6E655F] mt-1">
                    {existing.bodega || "Bodega sin especificar"}
                  </p>
                  <p className="text-xs text-[#171412] font-medium mt-1">
                    {[
                      existing.varietal || "Cepa sin especificar",
                      existing.cosecha || "Sin cosecha",
                      existing.volumen,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <p className="text-xs font-mono font-semibold text-[#171412] mt-1.5 tabular-nums">
                    {formatARS(existing.precio)}
                  </p>
                </div>
              </div>

              {existing.notas && (
                <p className="text-[11px] text-[#6E655F] bg-[#FAF8F5] rounded-lg border border-[#E6DFD5] px-2.5 py-1.5 line-clamp-2">
                  {existing.notas}
                </p>
              )}
            </div>
          </div>

          <p className="text-xs text-[#6E655F] bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl px-3.5 py-2.5 leading-relaxed">
            Si pertenece a otra cepa, otra variedad o distinto estilo, elegí{" "}
            <strong className="text-[#171412]">Agregar como producto aparte</strong>. Si es exactamente el mismo artículo, elegí{" "}
            <strong className="text-[#171412]">Sumar +1 al existente</strong>.
          </p>
        </div>

        {/* Actions */}
        <div className="border-t border-[#E6DFD5] bg-[#FAF8F5] px-5 py-4 flex flex-col gap-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onAddSeparate}
              className="min-h-[48px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2"
            >
              <PlusCircle className="w-4 h-4 shrink-0" />
              <span>Agregar como producto aparte</span>
            </button>

            <button
              type="button"
              onClick={onMergeExisting}
              className="min-h-[48px] px-4 rounded-xl bg-[#171412] hover:bg-[#2E2926] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2"
            >
              <Layers className="w-4 h-4 shrink-0" />
              <span>Sumar +1 al existente</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={onDiscard}
              className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] transition-colors inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Descartar esta foto</span>
            </button>

            <button
              type="button"
              onClick={onPostpone}
              className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-[#6E655F] hover:text-[#171412] hover:bg-white border border-transparent hover:border-[#E6DFD5] transition-colors inline-flex items-center gap-1.5"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Decidir después</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

