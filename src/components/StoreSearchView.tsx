import { useState } from "react";
import {
  AlertTriangle,
  Building2,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  Wine,
  X,
} from "lucide-react";
import {
  inferBeverageCategory,
  type StoreMatch,
  type UnavailableSource,
  type WineItem,
} from "../types/wine";
import { fetchProxiedImageAsDataUrl, formatARS } from "../lib/storage";
import { fetchEnrichWithCache } from "../lib/enrichCache";

interface StoreSearchViewProps {
  onAddWine: (wine: WineItem) => void;
}

const PRESET_VARIETALS = [
  "Malbec",
  "Cabernet Sauvignon",
  "Cabernet Franc",
  "Pinot Noir",
  "Chardonnay",
  "Torrontés",
  "Sauvignon Blanc",
  "Syrah",
  "Blend",
] as const;

const PRESET_REGIONS = [
  "Valle de Uco",
  "Luján de Cuyo",
  "Gualtallary",
  "Paraje Altamira",
  "Salta",
  "Patagonia",
  "San Juan",
  "Mendoza",
] as const;

const PRESET_WINERIES = [
  "Catena Zapata",
  "Zuccardi",
  "Luigi Bosca",
  "Rutini",
  "Susana Balbo",
  "El Enemigo",
  "Salentein",
  "Trapiche",
  "Norton",
  "Colomé",
  "Domaine Bousquet",
  "Viña Cobos",
  "Durigutti",
  "Familia Schroeder",
] as const;

function dedupeQueryWords(text: string): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of text.trim().split(/\s+/)) {
    const key = raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    kept.push(raw);
  }
  return kept.join(" ");
}

export default function StoreSearchView({ onAddWine }: StoreSearchViewProps) {
  const [nombre, setNombre] = useState("");
  const [bodega, setBodega] = useState("");
  const [selectedVarietal, setSelectedVarietal] = useState("");
  const [selectedRegion, setSelectedRegion] = useState("");
  const [loading, setLoading] = useState(false);
  const [matches, setMatches] = useState<StoreMatch[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [unavailableSources, setUnavailableSources] = useState<UnavailableSource[]>([]);
  const [addingIdx, setAddingIdx] = useState<number | null>(null);
  const [addedIds, setAddedIds] = useState<Set<number>>(new Set());
  const [brokenImages, setBrokenImages] = useState<Set<number>>(new Set());

  const hasFilters = Boolean(
    nombre.trim() || bodega.trim() || selectedVarietal || selectedRegion
  );
  const canSearch = hasFilters;

  const executeSearch = async () => {
    if (!canSearch) return;
    setLoading(true);
    setError(null);
    setUnavailableSources([]);
    setBrokenImages(new Set());
    setAddedIds(new Set());
    try {
      const combinedQuery = dedupeQueryWords(
        [bodega.trim(), nombre.trim(), selectedVarietal, selectedRegion]
          .filter(Boolean)
          .join(" ")
      );
      const data = await fetchEnrichWithCache({
        nombre: nombre.trim(),
        bodega: bodega.trim(),
        varietal: selectedVarietal,
        region: selectedRegion,
        strictFilters: {
          varietal: Boolean(selectedVarietal),
          region: Boolean(selectedRegion),
        },
        query: combinedQuery,
      });
      const list = data.matches || [];
      setMatches(list);
      if (Array.isArray(data.unavailableSources) && data.unavailableSources.length > 0) {
        setUnavailableSources(data.unavailableSources);
      }
      if (list.length === 0) {
        setError(
          "Sin coincidencias exactas para esa combinación de filtros. Probá quitando alguna etiqueta o verificando el nombre."
        );
      }
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : "No se pudo conectar con el servidor de búsqueda. Verificá tu conexión e intentá nuevamente."
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void executeSearch();
  };

  const handleClearAll = () => {
    setNombre("");
    setBodega("");
    setSelectedVarietal("");
    setSelectedRegion("");
    setMatches([]);
    setError(null);
    setUnavailableSources([]);
    setBrokenImages(new Set());
  };

  const handleAddMatch = async (m: StoreMatch, idx: number) => {
    setAddingIdx(idx);
    const downloadedImg = m.imagenUrl
      ? await fetchProxiedImageAsDataUrl(m.imagenUrl)
      : null;

    const technicalNotes = [
      m.crianza,
      m.alcohol ? `Alc. ${m.alcohol}` : "",
      m.descripcion,
    ]
      .filter(Boolean)
      .join(" · ");

    const nowIso = new Date().toISOString();
    const item: WineItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      nombre: m.titulo,
      bodega: m.bodega || bodega.trim(),
      varietal: m.varietal || selectedVarietal || "",
      tipo: inferBeverageCategory(
        "",
        `${m.titulo} ${m.varietal || ""} ${selectedVarietal} ${m.bodega || bodega.trim()} ${m.descripcion || ""}`
      ),
      cosecha: m.cosecha || "",
      region: m.region || selectedRegion || "Argentina",
      volumen: "750 ml",
      precio: m.precio,
      precioEtiqueta: null,
      cantidad: 1,
      fuentePrecio: m.precio !== null ? m.fuente : "",
      productoUrl: m.productoUrl || "",
      notas: technicalNotes,
      scannedImageDataUrl: downloadedImg || "",
      storeImageDataUrl: downloadedImg || undefined,
      storeImageUrl: m.imagenUrl || "",
      activeImage: downloadedImg ? "store" : "scanned",
      scannedAt: nowIso,
      updatedAt: nowIso,
      enriched: true,
    };

    onAddWine(item);
    setAddingIdx(null);
    setAddedIds((prev) => new Set(prev).add(idx));
  };

  const activeFilterSummary = [
    selectedVarietal ? `Uva: ${selectedVarietal}` : "",
    selectedRegion ? `Región: ${selectedRegion}` : "",
    bodega.trim() ? `Bodega: ${bodega.trim()}` : "",
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-6">
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 sm:p-6 flex flex-col gap-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#171412]">
            Búsqueda en vinotecas online
          </h1>
          <p className="text-sm text-[#6E655F] mt-1">
            Combiná nombre, bodega y categorías predefinidas para obtener fotos y precios actualizados en{" "}
            <span className="text-[#171412] font-medium">espaciovino.com.ar</span>,{" "}
            <span className="text-[#171412] font-medium">bebiendoestrellas.com.ar</span>,{" "}
            <span className="text-[#171412] font-medium">enotek.com.ar</span>,{" "}
            <span className="text-[#171412] font-medium">ligier.com.ar</span> y{" "}
            <span className="text-[#171412] font-medium">vinosdelnorte.com.ar</span>.
          </p>
        </div>

        <form onSubmit={handleSearch} className="flex flex-col gap-4">
          {/* Primary Text Inputs + CTA */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <div className="md:col-span-5 relative">
              <Wine className="w-4 h-4 text-[#6E655F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                aria-label="Nombre del producto o vino"
                placeholder="Nombre del producto (ej: Angelica Zapata)"
                className="w-full min-h-[46px] pl-10 pr-4 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
            </div>

            <div className="md:col-span-4 relative">
              <Building2 className="w-4 h-4 text-[#6E655F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={bodega}
                onChange={(e) => setBodega(e.target.value)}
                aria-label="Nombre de la bodega"
                placeholder="Bodega (o elegí abajo)"
                className="w-full min-h-[46px] pl-10 pr-4 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
            </div>

            <button
              type="submit"
              disabled={loading || !canSearch}
              className="md:col-span-3 min-h-[46px] px-5 rounded-xl bg-[#7A1C2E] text-white text-sm font-medium hover:bg-[#9E2A3F] transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
            >
              {loading ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Search className="w-4 h-4" />
              )}
              <span>{loading ? "Buscando..." : "Buscar precio y foto"}</span>
            </button>
          </div>

          {/* Predefined Category Filter Matrix (Varietal / Region / Bodega) */}
          <div className="flex flex-col gap-3 pt-3 border-t border-[#F2EEE8]">
            {/* Varietal */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[#6E655F]">Tipo de uva</span>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
                {PRESET_VARIETALS.map((varietal) => {
                  const active = selectedVarietal === varietal;
                  return (
                    <button
                      key={varietal}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedVarietal(active ? "" : varietal)}
                      className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? "bg-[#7A1C2E] text-white border-[#7A1C2E]"
                          : "bg-[#FAF8F5] text-[#171412] border-[#E6DFD5] hover:border-[#7A1C2E]/50"
                      }`}
                    >
                      {varietal}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Region */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[#6E655F]">Región</span>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
                {PRESET_REGIONS.map((region) => {
                  const active = selectedRegion === region;
                  return (
                    <button
                      key={region}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedRegion(active ? "" : region)}
                      className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? "bg-[#7A1C2E] text-white border-[#7A1C2E]"
                          : "bg-[#FAF8F5] text-[#171412] border-[#E6DFD5] hover:border-[#7A1C2E]/50"
                      }`}
                    >
                      {region}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Winery */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[#6E655F]">Bodega</span>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
                {PRESET_WINERIES.map((winery) => {
                  const active = bodega.trim().toLowerCase() === winery.toLowerCase();
                  return (
                    <button
                      key={winery}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setBodega(active ? "" : winery)}
                      className={`min-h-[44px] sm:min-h-[36px] px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? "bg-[#171412] text-white border-[#171412]"
                          : "bg-[#FAF8F5] text-[#171412] border-[#E6DFD5] hover:border-[#171412]/40"
                      }`}
                    >
                      {winery}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Active Filters Summary & Clear Bar */}
          {hasFilters && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F2EEE8]">
              <span className="text-xs text-[#6E655F]">
                {activeFilterSummary.length > 0
                  ? `Filtros: ${activeFilterSummary.join(" · ")}`
                  : "Búsqueda por nombre"}
              </span>
              <button
                type="button"
                onClick={handleClearAll}
                className="min-h-[40px] px-2 text-xs text-[#6E655F] hover:text-[#171412] inline-flex items-center gap-1 underline underline-offset-2 whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" />
                <span>Limpiar filtros</span>
              </button>
            </div>
          )}
        </form>

        {/* Inactive/Unreachable Site Warnings */}
        {unavailableSources.length > 0 && (
          <div className="pt-3 border-t border-[#F2EEE8] flex flex-wrap items-start justify-between gap-2 text-xs text-[#6E655F]">
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-[#9A5B13] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-medium text-[#171412]">
                  Vinotecas que no respondieron en esta consulta:
                </p>
                <p className="mt-0.5">
                  {unavailableSources
                    .map((u) => `${u.fuente} (${u.motivo})`)
                    .join(" · ")}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() => void executeSearch()}
              className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap shrink-0"
            >
              Reintentar
            </button>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 text-xs text-[#7A1C2E]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <p>{error}</p>
          </div>
        )}
      </div>

      {matches.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {matches.map((m, idx) => {
            const added = addedIds.has(idx);
            const showFallbackImg = !m.imagenUrl || brokenImages.has(idx);
            const detailLine = [
              m.crianza,
              m.alcohol ? `Alc. ${m.alcohol}` : "",
              m.descripcion,
            ]
              .filter(Boolean)
              .join(" · ");

            return (
              <div
                key={`${m.fuente}-${m.titulo}-${idx}`}
                className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col justify-between gap-4"
              >
                <div className="flex flex-col gap-3">
                  <div className="flex gap-3.5 items-start">
                    <div className="w-20 h-24 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] overflow-hidden shrink-0 flex items-center justify-center">
                      {!showFallbackImg ? (
                        <img
                          src={m.imagenUrl}
                          alt={m.titulo}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setBrokenImages((prev) => new Set(prev).add(idx))
                          }
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <Wine className="w-6 h-6 text-[#C8B9AA]" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs mb-1 truncate text-[#6E655F]">
                        {m.fuente}
                      </p>
                      <h3 className="text-sm font-semibold text-[#171412] leading-snug line-clamp-2">
                        {m.titulo}
                      </h3>
                      <p className="text-xs text-[#6E655F] mt-1 truncate">
                        {[m.bodega, m.varietal, m.cosecha, m.region]
                          .filter(Boolean)
                          .join(" · ") || "Producto de vinoteca"}
                      </p>
                    </div>
                  </div>

                  {detailLine && (
                    <p className="text-xs text-[#6E655F] leading-relaxed line-clamp-2">
                      {detailLine}
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-[#F2EEE8] flex items-center justify-between gap-2">
                  <span className="text-sm font-mono font-semibold tabular-nums text-[#171412]">
                    {formatARS(m.precio)}
                  </span>

                  <div className="flex items-center gap-2">
                    {m.productoUrl && (
                      <a
                        href={m.productoUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="Abrir página del producto"
                        className="min-h-[44px] min-w-[44px] rounded-lg border border-[#E6DFD5] flex items-center justify-center text-[#6E655F] hover:text-[#171412]"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    )}
                    <button
                      type="button"
                      disabled={addingIdx === idx || added}
                      onClick={() => handleAddMatch(m, idx)}
                      className={`min-h-[44px] px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                        added
                          ? "bg-[#1E6B43] text-white"
                          : "bg-[#7A1C2E] text-white hover:bg-[#9E2A3F]"
                      }`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>
                        {addingIdx === idx
                          ? "Agregando..."
                          : added
                            ? "Agregado"
                            : "Al inventario"}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
