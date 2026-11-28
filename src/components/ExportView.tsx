import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  CheckSquare,
  Download,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Search,
  Square,
  Tag,
} from "lucide-react";
import type { CustomWineList, WineItem } from "../types/wine";
import {
  countPriceTags,
  exportPriceTagsToPDF,
  exportToExcel,
  exportToPDF,
  type SubproductTagMode,
} from "../lib/exportUtils";
import { formatARS } from "../lib/storage";

interface ExportViewProps {
  wines: WineItem[];
  customLists?: CustomWineList[];
  initialListId?: string | null;
  onBackToInventory?: () => void;
}

function getIdsForScope(
  scopeId: string,
  wines: WineItem[],
  customLists: CustomWineList[]
): Set<string> {
  if (scopeId && scopeId !== "all") {
    const target = customLists.find((l) => l.id === scopeId);
    if (target) {
      const allowed = new Set(target.wineIds);
      return new Set(wines.filter((w) => allowed.has(w.id)).map((w) => w.id));
    }
  }
  return new Set(wines.map((w) => w.id));
}

export default function ExportView({
  wines,
  customLists = [],
  initialListId = null,
  onBackToInventory,
}: ExportViewProps) {
  const [activeListId, setActiveListId] = useState<string>(initialListId || "all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() =>
    getIdsForScope(initialListId || "all", wines, customLists)
  );
  const [filterText, setFilterText] = useState("");
  const [includePhotosInPdf, setIncludePhotosInPdf] = useState(true);
  const [repeatTagsByQuantity, setRepeatTagsByQuantity] = useState(false);
  const [subproductTagMode, setSubproductTagMode] =
    useState<SubproductTagMode>("include_in_tag");
  const [excludeOutOfStockVariants, setExcludeOutOfStockVariants] = useState(true);
  const [onlyOutOfStock, setOnlyOutOfStock] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingTagsPdf, setExportingTagsPdf] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  useEffect(() => {
    const nextScope = initialListId || "all";
    setActiveListId(nextScope);
    const baseIds = getIdsForScope(nextScope, wines, customLists);
    if (onlyOutOfStock) {
      setSelectedIds(
        new Set(
          wines
            .filter(
              (w) =>
                baseIds.has(w.id) && (w.cantidad <= 0 || Boolean(w.outOfStock))
            )
            .map((w) => w.id)
        )
      );
    } else {
      setSelectedIds(baseIds);
    }
    // Only re-scope automatically when initialListId changes from navigation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialListId]);

  const listScopedWines = useMemo(() => {
    if (activeListId === "all") return wines;
    const list = customLists.find((l) => l.id === activeListId);
    if (!list) return wines;
    const idSet = new Set(list.wineIds);
    return wines.filter((w) => idSet.has(w.id));
  }, [activeListId, customLists, wines]);

  const outOfStockInListCount = useMemo(
    () =>
      listScopedWines.filter((w) => w.cantidad <= 0 || Boolean(w.outOfStock))
        .length,
    [listScopedWines]
  );

  const scopedWines = useMemo(() => {
    if (!onlyOutOfStock) return listScopedWines;
    return listScopedWines.filter(
      (w) => w.cantidad <= 0 || Boolean(w.outOfStock)
    );
  }, [listScopedWines, onlyOutOfStock]);

  const selectedWines = useMemo(
    () => scopedWines.filter((w) => selectedIds.has(w.id)),
    [scopedWines, selectedIds]
  );

  const filteredWines = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return scopedWines;
    return scopedWines.filter(
      (w) =>
        w.nombre.toLowerCase().includes(q) ||
        w.bodega.toLowerCase().includes(q) ||
        w.varietal.toLowerCase().includes(q) ||
        (w.codigoBarra ?? "").toLowerCase().includes(q) ||
        (w.codigoBarraCaja ?? "").toLowerCase().includes(q)
    );
  }, [scopedWines, filterText]);

  const allSelected =
    scopedWines.length > 0 && selectedWines.length === scopedWines.length;
  const noneSelected = selectedWines.length === 0;

  const totalBottles = selectedWines.reduce((acc, w) => acc + w.cantidad, 0);
  const totalValue = selectedWines.reduce(
    (acc, w) => acc + (w.precio ?? 0) * w.cantidad,
    0
  );
  const winesWithVariantsCount = useMemo(
    () => selectedWines.filter((w) => (w.variants?.length ?? 0) > 0).length,
    [selectedWines]
  );
  const hasOutOfStockVariants = useMemo(
    () => selectedWines.some((w) => w.variants?.some((v) => v.outOfStock)),
    [selectedWines]
  );
  const totalTagCount = useMemo(
    () =>
      countPriceTags(selectedWines, {
        repeatByQuantity: repeatTagsByQuantity,
        subproductMode: subproductTagMode,
        excludeOutOfStockVariants,
      }),
    [
      selectedWines,
      repeatTagsByQuantity,
      subproductTagMode,
      excludeOutOfStockVariants,
    ]
  );

  const handleChangeScope = (nextListId: string) => {
    setActiveListId(nextListId);
    const baseIds = getIdsForScope(nextListId, wines, customLists);
    if (onlyOutOfStock) {
      setSelectedIds(
        new Set(
          wines
            .filter(
              (w) =>
                baseIds.has(w.id) && (w.cantidad <= 0 || Boolean(w.outOfStock))
            )
            .map((w) => w.id)
        )
      );
    } else {
      setSelectedIds(baseIds);
    }
    setExportNotice(null);
  };

  const handleToggleOnlyOutOfStock = (checked: boolean) => {
    setOnlyOutOfStock(checked);
    const nextScoped = checked
      ? listScopedWines.filter((w) => w.cantidad <= 0 || Boolean(w.outOfStock))
      : listScopedWines;
    setSelectedIds(new Set(nextScoped.map((w) => w.id)));
    setExportNotice(null);
  };

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    setSelectedIds(new Set(scopedWines.map((w) => w.id)));
  };

  const handleDeselectAll = () => {
    setSelectedIds(new Set());
  };

  const handleExcel = async () => {
    if (noneSelected || exportingExcel) return;
    setExportingExcel(true);
    setExportNotice(null);
    try {
      await exportToExcel(selectedWines, { onlyOutOfStock });
      setExportNotice(
        `Excel (.xlsx) descargado con ${selectedWines.length} artículo(s)${
          onlyOutOfStock ? " sin stock" : ""
        }.`
      );
    } finally {
      setExportingExcel(false);
    }
  };

  const handlePdf = async () => {
    if (noneSelected) return;
    setExportingPdf(true);
    setExportNotice(null);
    try {
      await exportToPDF(selectedWines, {
        includePhotos: includePhotosInPdf,
        onlyOutOfStock,
      });
      setExportNotice(
        `Catálogo PDF descargado con ${selectedWines.length} artículo(s)${
          onlyOutOfStock ? " sin stock" : ""
        }.`
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePriceTagsPdf = async () => {
    if (noneSelected || totalTagCount === 0) return;
    setExportingTagsPdf(true);
    setExportNotice(null);
    try {
      await exportPriceTagsToPDF(selectedWines, {
        repeatByQuantity: repeatTagsByQuantity,
        subproductMode: subproductTagMode,
        excludeOutOfStockVariants,
      });
      setExportNotice(
        `Etiquetas PDF A4 descargadas (${totalTagCount} etiqueta${totalTagCount === 1 ? "" : "s"}).`
      );
    } finally {
      setExportingTagsPdf(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Page Header */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold text-[#171412] flex items-center gap-2">
            <Download className="w-5 h-5 text-[#7A1C2E]" />
            <span>Exportar inventario y etiquetas</span>
          </h1>
          <p className="text-xs sm:text-sm text-[#6E655F] mt-0.5 tabular-nums">
            {selectedWines.length} de {scopedWines.length} seleccionados ·{" "}
            {totalBottles} botellas · {formatARS(totalValue)}
          </p>
        </div>

        {onBackToInventory && (
          <button
            type="button"
            onClick={onBackToInventory}
            className="min-h-[40px] px-4 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-medium text-[#171412] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Volver al Inventario</span>
          </button>
        )}
      </div>

      {exportNotice && (
        <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-xs font-medium text-[#1E6B43] flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{exportNotice}</span>
          </span>
          <button
            type="button"
            onClick={() => setExportNotice(null)}
            className="font-semibold opacity-75 hover:opacity-100"
          >
            Cerrar
          </button>
        </div>
      )}

      {wines.length === 0 ? (
        <div className="bg-white border border-[#E6DFD5] rounded-2xl p-10 text-center">
          <p className="text-sm text-[#6E655F]">
            Todavía no hay vinos cargados en el inventario para exportar.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-5 items-start">
          {/* Left Column: Scope & Product Checklist */}
          <div className="flex flex-col gap-4">
            {customLists.length > 0 && (
              <div className="rounded-2xl bg-white border border-[#E6DFD5] p-4 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-semibold text-[#171412] shrink-0">
                  Listado a exportar
                </span>
                <select
                  value={activeListId}
                  onChange={(e) => handleChangeScope(e.target.value)}
                  aria-label="Elegir listado a exportar"
                  className="min-h-[40px] min-w-[220px] flex-1 sm:max-w-xs px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                >
                  <option value="all">Inventario completo ({wines.length})</option>
                  {customLists.map((list) => (
                    <option key={list.id} value={list.id}>
                      {list.name} ({list.wineIds.length})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="rounded-2xl bg-white border border-[#E6DFD5] overflow-hidden">
              <div className="px-4 py-3 bg-[#FAF8F5] border-b border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={allSelected ? handleDeselectAll : handleSelectAll}
                  className="min-h-[36px] inline-flex items-center gap-2 text-xs font-semibold text-[#171412] hover:text-[#7A1C2E] transition-colors"
                >
                  {allSelected ? (
                    <CheckSquare className="w-4 h-4 text-[#7A1C2E]" />
                  ) : (
                    <Square className="w-4 h-4 text-[#6E655F]" />
                  )}
                  <span>
                    {allSelected ? "Todos seleccionados" : "Seleccionar todos"}
                  </span>
                </button>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-mono tabular-nums text-[#6E655F]">
                    {selectedWines.length}/{scopedWines.length}
                  </span>
                  {!noneSelected && (
                    <button
                      type="button"
                      onClick={handleDeselectAll}
                      className="min-h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[#6E655F] text-[11px] font-medium hover:text-[#171412] whitespace-nowrap"
                    >
                      Desmarcar todos
                    </button>
                  )}
                </div>
              </div>

              <div className="px-4 py-2.5 border-b border-[#F2EEE8] bg-white flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-[#171412] cursor-pointer min-h-[30px]">
                  <input
                    type="checkbox"
                    checked={onlyOutOfStock}
                    onChange={(e) => handleToggleOnlyOutOfStock(e.target.checked)}
                    className="w-4 h-4 accent-[#7A1C2E]"
                  />
                  <span>Solo productos sin stock</span>
                </label>
                <span className="text-[11px] font-mono tabular-nums text-[#6E655F]">
                  {outOfStockInListCount} sin stock
                </span>
              </div>

              {scopedWines.length > 5 && (
                <div className="px-4 py-2.5 border-b border-[#F2EEE8] flex items-center gap-2">
                  <Search className="w-4 h-4 text-[#6E655F] shrink-0" />
                  <input
                    type="text"
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                    placeholder="Filtrar productos por nombre, bodega, varietal o código..."
                    className="w-full text-xs bg-transparent text-[#171412] placeholder:text-[#9A9086] focus:outline-none"
                  />
                </div>
              )}

              <div className="max-h-[520px] overflow-y-auto divide-y divide-[#F2EEE8]">
                {filteredWines.length === 0 ? (
                  <p className="p-4 text-xs text-[#6E655F] text-center">
                    {onlyOutOfStock && scopedWines.length === 0
                      ? "Todos los productos de esta lista tienen stock disponible."
                      : `No hay productos que coincidan con "${filterText}".`}
                  </p>
                ) : (
                  filteredWines.map((wine) => {
                    const isChecked = selectedIds.has(wine.id);
                    return (
                      <label
                        key={wine.id}
                        className="px-4 py-2.5 min-h-[46px] flex items-center justify-between gap-3 cursor-pointer hover:bg-[#FAF8F5] transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleItem(wine.id)}
                            className="w-4 h-4 accent-[#7A1C2E] shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-[#171412] truncate">
                              {wine.nombre}
                            </p>
                            <p className="text-[11px] text-[#6E655F] truncate">
                              {[
                                wine.bodega,
                                wine.varietal || wine.tipo,
                                `x${wine.cantidad}`,
                                wine.variants && wine.variants.length > 0
                                  ? `${wine.variants.length} cepas`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          </div>
                        </div>
                        <span className="text-xs font-mono font-semibold tabular-nums text-[#171412] shrink-0">
                          {formatARS(wine.precio)}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Right Column: Export Actions */}
          <div className="flex flex-col gap-3.5">
            {noneSelected && (
              <p className="text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 text-center">
                Marcá al menos un producto para habilitar la exportación.
              </p>
            )}

            <button
              type="button"
              disabled={exportingExcel || noneSelected}
              onClick={() => void handleExcel()}
              className="w-full min-h-[64px] p-4 rounded-2xl bg-white border border-[#E6DFD5] hover:border-[#1E6B43] text-left flex items-center gap-3.5 transition-colors disabled:opacity-50 disabled:pointer-events-none"
            >
              <div className="w-11 h-11 rounded-xl bg-[#1E6B43]/10 text-[#1E6B43] flex items-center justify-center shrink-0">
                {exportingExcel ? (
                  <RefreshCw className="w-5 h-5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#171412]">
                  {exportingExcel ? "Generando Excel..." : "Descargar Excel (.xlsx)"}
                </p>
                <p className="text-xs text-[#6E655F]">
                  Listado detallado con precios unitarios, subtotales y resumen por bodega.
                </p>
              </div>
            </button>

            <div
              className={`p-4 rounded-2xl bg-white border border-[#E6DFD5] flex flex-col gap-3 ${
                noneSelected ? "opacity-50" : ""
              }`}
            >
              <button
                type="button"
                disabled={exportingPdf || noneSelected}
                onClick={handlePdf}
                className="w-full min-h-[48px] text-left flex items-center gap-3.5 disabled:opacity-60"
              >
                <div className="w-11 h-11 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                  {exportingPdf ? (
                    <RefreshCw className="w-5 h-5 animate-spin" />
                  ) : (
                    <FileText className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[#171412]">
                    {exportingPdf ? "Generando documento PDF..." : "Descargar PDF (.pdf)"}
                  </p>
                  <p className="text-xs text-[#6E655F]">
                    Catálogo impreso con listado de vinos y valorización total en ARS.
                  </p>
                </div>
              </button>

              <label className="pt-2 border-t border-[#F2EEE8] flex items-center gap-2.5 text-xs text-[#171412] cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={includePhotosInPdf}
                  onChange={(e) => setIncludePhotosInPdf(e.target.checked)}
                  disabled={noneSelected}
                  className="w-4 h-4 accent-[#7A1C2E]"
                />
                <span>Incluir miniaturas de fotos de etiquetas en cada fila</span>
              </label>
            </div>

            <div
              className={`p-4 rounded-2xl bg-white border border-[#E6DFD5] flex flex-col gap-3 ${
                noneSelected ? "opacity-50" : ""
              }`}
            >
              <button
                type="button"
                disabled={exportingTagsPdf || noneSelected || totalTagCount === 0}
                onClick={handlePriceTagsPdf}
                className="w-full min-h-[48px] text-left flex items-center gap-3.5 disabled:opacity-60"
              >
                <div className="w-11 h-11 rounded-xl bg-[#171412]/8 text-[#171412] flex items-center justify-center shrink-0">
                  {exportingTagsPdf ? (
                    <RefreshCw className="w-5 h-5 animate-spin" />
                  ) : (
                    <Tag className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[#171412]">
                    {exportingTagsPdf
                      ? "Generando etiquetas A4..."
                      : "Etiquetas de precio para botellas (PDF A4)"}
                  </p>
                  <p className="text-xs text-[#6E655F]">
                    Tamaño adaptable al nombre y precio (máx. 8 × 6 cm, margen de 0,5 cm) en hoja A4 con logo Hermelinda ({totalTagCount}{" "}
                    {totalTagCount === 1 ? "etiqueta" : "etiquetas"}).
                  </p>
                </div>
              </button>

              {winesWithVariantsCount > 0 && (
                <div className="pt-2.5 border-t border-[#F2EEE8] flex flex-col gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6E655F]">
                    Productos con subproductos ({winesWithVariantsCount})
                  </p>

                  <div
                    className="flex flex-col gap-1.5"
                    role="radiogroup"
                    aria-label="Cómo imprimir etiquetas de subproductos"
                  >
                    <label
                      className={`p-2.5 rounded-lg border flex items-start gap-2.5 cursor-pointer transition-colors ${
                        subproductTagMode === "include_in_tag"
                          ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.04]"
                          : "border-[#E6DFD5] bg-[#FAF8F5]/60 hover:bg-[#FAF8F5]"
                      }`}
                    >
                      <input
                        type="radio"
                        name="subproduct-tag-mode"
                        value="include_in_tag"
                        checked={subproductTagMode === "include_in_tag"}
                        onChange={() => setSubproductTagMode("include_in_tag")}
                        disabled={noneSelected}
                        className="mt-0.5 w-4 h-4 accent-[#7A1C2E] shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-[#171412]">
                            Etiqueta única indicando cepas incluidas
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-[#7A1C2E]/10 text-[#7A1C2E] text-[10px] font-semibold">
                            Recomendada
                          </span>
                        </div>
                        <p className="text-[11px] text-[#6E655F] mt-0.5">
                          1 etiqueta por producto listando las cepas (ahorra papel y evita repetir precios iguales en góndola).
                        </p>
                      </div>
                    </label>

                    <label
                      className={`p-2.5 rounded-lg border flex items-start gap-2.5 cursor-pointer transition-colors ${
                        subproductTagMode === "all_variants"
                          ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.04]"
                          : "border-[#E6DFD5] bg-[#FAF8F5]/60 hover:bg-[#FAF8F5]"
                      }`}
                    >
                      <input
                        type="radio"
                        name="subproduct-tag-mode"
                        value="all_variants"
                        checked={subproductTagMode === "all_variants"}
                        onChange={() => setSubproductTagMode("all_variants")}
                        disabled={noneSelected}
                        className="mt-0.5 w-4 h-4 accent-[#7A1C2E] shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <span className="text-xs font-semibold text-[#171412] block">
                          Una etiqueta por cada subproducto
                        </span>
                        <p className="text-[11px] text-[#6E655F] mt-0.5">
                          Imprime una etiqueta individual para cada cepa con su propio precio.
                        </p>
                      </div>
                    </label>

                    <label
                      className={`p-2.5 rounded-lg border flex items-start gap-2.5 cursor-pointer transition-colors ${
                        subproductTagMode === "main_only"
                          ? "border-[#7A1C2E] bg-[#7A1C2E]/[0.04]"
                          : "border-[#E6DFD5] bg-[#FAF8F5]/60 hover:bg-[#FAF8F5]"
                      }`}
                    >
                      <input
                        type="radio"
                        name="subproduct-tag-mode"
                        value="main_only"
                        checked={subproductTagMode === "main_only"}
                        onChange={() => setSubproductTagMode("main_only")}
                        disabled={noneSelected}
                        className="mt-0.5 w-4 h-4 accent-[#7A1C2E] shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <span className="text-xs font-semibold text-[#171412] block">
                          Solo producto principal
                        </span>
                        <p className="text-[11px] text-[#6E655F] mt-0.5">
                          Imprime únicamente la etiqueta principal sin mencionar variantes.
                        </p>
                      </div>
                    </label>
                  </div>

                  {hasOutOfStockVariants && subproductTagMode !== "main_only" && (
                    <label className="pt-1 flex items-center gap-2.5 text-xs text-[#171412] cursor-pointer min-h-[32px]">
                      <input
                        type="checkbox"
                        checked={excludeOutOfStockVariants}
                        onChange={(e) =>
                          setExcludeOutOfStockVariants(e.target.checked)
                        }
                        disabled={noneSelected}
                        className="w-4 h-4 accent-[#7A1C2E]"
                      />
                      <span>Omitir subproductos marcados sin stock</span>
                    </label>
                  )}
                </div>
              )}

              <label className="pt-2 border-t border-[#F2EEE8] flex items-center gap-2.5 text-xs text-[#171412] cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={repeatTagsByQuantity}
                  onChange={(e) => setRepeatTagsByQuantity(e.target.checked)}
                  disabled={noneSelected}
                  className="w-4 h-4 accent-[#7A1C2E]"
                />
                <span>
                  Generar una etiqueta por cada botella en stock ({totalBottles} en total)
                </span>
              </label>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
