import { useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Clock,
  FileText,
  Image as ImageIcon,
  RefreshCw,
  Upload,
  Wine,
  X,
} from "lucide-react";
import type { ListImportItem } from "../types/wine";
import { formatARS } from "../lib/storage";

interface ListImportStats {
  total: number;
  pending: number;
  processing: number;
  done: number;
  error: number;
  isRunning: boolean;
}

interface ListImportModalProps {
  phase: "idle" | "extracting" | "importing" | "completed" | "error";
  fileName: string;
  errorMessage: string | null;
  items: ListImportItem[];
  stats: ListImportStats;
  onStartFile: (
    file: File,
    options: { searchMissingImages: boolean; enrichMissingPrices: boolean }
  ) => void;
  onCancelImport: () => void;
  onReset: () => void;
  onClose: () => void;
  onGoToInventory: () => void;
}

export default function ListImportModal({
  phase,
  fileName,
  errorMessage,
  items,
  stats,
  onStartFile,
  onCancelImport,
  onReset,
  onClose,
  onGoToInventory,
}: ListImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [searchMissingImages, setSearchMissingImages] = useState(true);
  const [enrichMissingPrices, setEnrichMissingPrices] = useState(true);
  const [isDragging, setIsDragging] = useState(false);

  const handleSelectedFile = (file: File | undefined | null) => {
    if (!file) return;
    onStartFile(file, { searchMissingImages, enrichMissingPrices });
  };

  const progressPct =
    stats.total > 0 ? Math.round(((stats.done + stats.error) / stats.total) * 100) : 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Importar lista desde PDF o imagen"
    >
      <div className="bg-[#FAF8F5] w-full sm:max-w-2xl max-h-[92vh] rounded-t-3xl sm:rounded-2xl border border-[#E6DFD5] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 bg-white border-b border-[#E6DFD5] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-semibold text-[#171412] truncate">
              Importar lista de vinos y destilados
            </h2>
            <p className="text-xs text-[#6E655F] truncate">
              Subí un PDF o imagen; el sistema extrae cada producto y busca su foto si falta.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar importador"
            className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-[#F2EEE8] flex items-center justify-center text-[#171412] shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 p-5 flex flex-col gap-4">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf,image/*"
            onChange={(e) => {
              handleSelectedFile(e.target.files?.[0]);
              if (fileInputRef.current) fileInputRef.current.value = "";
            }}
            className="hidden"
          />

          {(phase === "idle" || phase === "error") && (
            <>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  handleSelectedFile(e.dataTransfer.files?.[0]);
                }}
                className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center flex flex-col items-center gap-3 transition-colors ${
                  isDragging
                    ? "border-[#7A1C2E] bg-[#7A1C2E]/5"
                    : "border-[#D6CDC1] bg-white"
                }`}
              >
                <div className="flex items-center gap-2 text-[#7A1C2E]">
                  <FileText className="w-7 h-7" />
                  <ImageIcon className="w-7 h-7" />
                </div>
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-semibold text-[#171412]">
                    Elegí un archivo PDF o imagen de tu lista
                  </p>
                  <p className="text-xs text-[#6E655F] max-w-md">
                    Catálogos, cartas de restaurante, listas de precios de distribuidoras o capturas de pantalla con vinos y destilados.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-1 min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-sm font-medium hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <Upload className="w-4 h-4" />
                  <span>Seleccionar PDF o Imagen</span>
                </button>
              </div>

              <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-2.5">
                <label className="flex items-center gap-2.5 text-xs text-[#171412] cursor-pointer min-h-[36px]">
                  <input
                    type="checkbox"
                    checked={searchMissingImages}
                    onChange={(e) => setSearchMissingImages(e.target.checked)}
                    className="w-4 h-4 accent-[#7A1C2E]"
                  />
                  <span>
                    Buscar y agregar foto de botella automáticamente cuando el archivo no tenga imagen
                  </span>
                </label>

                <label className="flex items-center gap-2.5 text-xs text-[#171412] cursor-pointer min-h-[36px]">
                  <input
                    type="checkbox"
                    checked={enrichMissingPrices}
                    onChange={(e) => setEnrichMissingPrices(e.target.checked)}
                    className="w-4 h-4 accent-[#7A1C2E]"
                  />
                  <span>
                    Consultar precio en vinotecas online para los vinos sin precio en el archivo
                  </span>
                </label>
              </div>

              {phase === "error" && errorMessage && (
                <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-xl p-3.5 flex items-start gap-2.5 text-xs leading-relaxed">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}
            </>
          )}

          {phase === "extracting" && (
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-8 flex flex-col items-center text-center gap-3">
              <RefreshCw className="w-8 h-8 animate-spin text-[#7A1C2E]" />
              <div className="flex flex-col gap-1">
                <p className="text-sm font-semibold text-[#171412]">
                  Leyendo {fileName || "archivo"}...
                </p>
                <p className="text-xs text-[#6E655F]">
                  Extrayendo uno por uno los vinos y destilados de la lista.
                </p>
              </div>
            </div>
          )}

          {(phase === "importing" || phase === "completed") && items.length > 0 && (
            <>
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#171412] truncate">
                      {fileName || "Lista cargada"}
                    </p>
                    <p className="text-xs text-[#6E655F] tabular-nums">
                      {phase === "importing"
                        ? `Cargando ${Math.min(stats.total, stats.done + stats.error + stats.processing)} de ${stats.total} productos por separado...`
                        : `${stats.done} de ${stats.total} producto${
                            stats.total === 1 ? "" : "s"
                          } agregado${stats.done === 1 ? "" : "s"} al listado`}
                    </p>
                  </div>
                  <span className="text-xs font-mono font-semibold tabular-nums text-[#7A1C2E]">
                    {progressPct}%
                  </span>
                </div>

                <div className="w-full h-2 rounded-full bg-[#F2EEE8] overflow-hidden">
                  <div
                    className="h-full bg-[#7A1C2E] transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              <div className="bg-white border border-[#E6DFD5] rounded-xl divide-y divide-[#F2EEE8] max-h-[46vh] overflow-y-auto">
                {items.map((item, idx) => {
                  const thumb = item.croppedImageDataUrl || item.foundImageDataUrl;
                  const ext = item.extracted;

                  return (
                    <div
                      key={item.id}
                      className="p-3 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-11 h-14 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden flex items-center justify-center shrink-0">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={ext.nombre}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <Wine className="w-4 h-4 text-[#C8B9AA]" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="text-xs sm:text-sm font-semibold text-[#171412] truncate">
                            <span className="font-mono tabular-nums text-[#6E655F] mr-1.5">
                              #{idx + 1}
                            </span>
                            {ext.nombre}
                          </p>
                          <p className="text-[11px] text-[#6E655F] truncate">
                            {[
                              ext.bodega,
                              ext.varietal || ext.tipo,
                              ext.tipo,
                              ext.cosecha,
                              ext.volumen,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                          <p
                            className={`text-[11px] mt-0.5 truncate ${
                              item.status === "error"
                                ? "text-[#B91C1C]"
                                : item.status === "done"
                                  ? "text-[#1E6B43]"
                                  : "text-[#6E655F]"
                            }`}
                          >
                            {item.status === "pending"
                              ? "En espera..."
                              : item.status === "searching_image" ||
                                  item.status === "importing"
                                ? item.statusDetail || "Cargando producto..."
                                : item.status === "done"
                                  ? item.statusDetail || "Agregado"
                                  : item.statusDetail || "No se pudo agregar"}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <div className="text-right">
                          <p className="text-xs font-mono font-semibold tabular-nums text-[#171412]">
                            {formatARS(ext.precio)}
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-[#6E655F]">
                            x{ext.cantidad}
                          </p>
                        </div>

                        <div className="w-6 flex items-center justify-center shrink-0">
                          {item.status === "pending" && (
                            <Clock className="w-4 h-4 text-[#C8B9AA]" />
                          )}
                          {(item.status === "searching_image" ||
                            item.status === "importing") && (
                            <RefreshCw className="w-4 h-4 animate-spin text-[#7A1C2E]" />
                          )}
                          {item.status === "done" && (
                            <Check className="w-4 h-4 text-[#1E6B43]" />
                          )}
                          {item.status === "error" && (
                            <AlertCircle className="w-4 h-4 text-[#B91C1C]" />
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-white border-t border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2 shrink-0">
          {phase === "importing" ? (
            <>
              <button
                type="button"
                onClick={onCancelImport}
                className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] whitespace-nowrap"
              >
                Detener carga
              </button>
              <button
                type="button"
                onClick={onGoToInventory}
                className="min-h-[44px] px-4 rounded-xl bg-[#171412] text-white text-xs font-semibold hover:bg-[#2E2926] whitespace-nowrap"
              >
                Seguir en segundo plano
              </button>
            </>
          ) : phase === "completed" ? (
            <>
              <button
                type="button"
                onClick={onReset}
                className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
              >
                Importar otro archivo
              </button>
              <button
                type="button"
                onClick={onGoToInventory}
                className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] whitespace-nowrap"
              >
                Ver listado ({stats.done} cargados)
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="ml-auto min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
            >
              Cerrar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
