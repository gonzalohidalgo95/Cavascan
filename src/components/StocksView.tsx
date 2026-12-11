import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Boxes,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Filter,
  Loader2,
  Minus,
  PackageCheck,
  Plus,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  X,
  XCircle,
} from "lucide-react";
import { WINE_CATEGORIES, type WineItem } from "../types/wine";

export type StockStatusFilter = "all" | "in_stock" | "low_stock" | "out_of_stock";
export type BulkStockMode = "set" | "adjust";

export interface StockUpdateEntry {
  wineId: string;
  nextCantidad: number;
}

interface StocksViewProps {
  wines: WineItem[];
  lowStockThreshold: number;
  onChangeLowStockThreshold: (nextThreshold: number) => void;
  onApplyStockUpdates: (updates: StockUpdateEntry[]) => Promise<{
    updatedCount: number;
    failedCount: number;
    queuedOffline: boolean;
  }>;
  onOpenWineDetail?: (wine: WineItem) => void;
}

const PAGE_SIZE = 100;
const MAX_STOCK = 100_000;

function clampNonNegativeStock(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_STOCK, Math.max(0, Math.round(value)));
}

function getStockStatus(
  cantidad: number,
  threshold: number
): "in_stock" | "low_stock" | "out_of_stock" {
  if (cantidad <= 0) return "out_of_stock";
  if (cantidad <= threshold) return "low_stock";
  return "in_stock";
}

function getPrimarySku(wine: WineItem): string {
  return (
    wine.codigoBarra?.trim() ||
    wine.codigoBarraCaja?.trim() ||
    wine.id.slice(0, 12)
  );
}

export default function StocksView({
  wines,
  lowStockThreshold,
  onChangeLowStockThreshold,
  onApplyStockUpdates,
  onOpenWineDetail,
}: StocksViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StockStatusFilter>("all");
  const [page, setPage] = useState(1);

  // Local threshold draft so typing doesn't jump awkwardly
  const [thresholdInput, setThresholdInput] = useState<string>(
    String(lowStockThreshold)
  );
  useEffect(() => {
    setThresholdInput(String(lowStockThreshold));
  }, [lowStockThreshold]);

  // Per-row unsaved numeric drafts: wineId -> string
  const [draftStocks, setDraftStocks] = useState<Record<string, string>>({});
  const [savingRowIds, setSavingRowIds] = useState<Set<string>>(() => new Set());

  // Bulk selection across ALL filtered items
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkMode, setBulkMode] = useState<BulkStockMode>("set");
  const [bulkValueInput, setBulkValueInput] = useState<string>("0");
  const [bulkSaving, setBulkSaving] = useState(false);

  // Success / error feedback banner
  const [feedbackBanner, setFeedbackBanner] = useState<{
    tone: "success" | "warn" | "error";
    text: string;
  } | null>(null);

  const feedbackTimerRef = useRef<number | null>(null);
  const showFeedback = useCallback(
    (tone: "success" | "warn" | "error", text: string) => {
      if (feedbackTimerRef.current) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      setFeedbackBanner({ tone, text });
      feedbackTimerRef.current = window.setTimeout(() => {
        setFeedbackBanner(null);
      }, 6500);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  // Remove deleted wines from drafts/selection automatically
  useEffect(() => {
    const validIds = new Set(wines.map((w) => w.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setDraftStocks((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next: Record<string, string> = {};
      for (const id of keys) {
        if (validIds.has(id)) {
          next[id] = prev[id];
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [wines]);

  // Distinct categories present in inventory + built-in categories
  const categoryOptions = useMemo(() => {
    const map = new Map<string, number>();
    for (const cat of WINE_CATEGORIES) {
      map.set(cat, 0);
    }
    for (const w of wines) {
      const cat = (w.tipo || "Otro").trim() || "Otro";
      map.set(cat, (map.get(cat) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .filter(([, count]) => count > 0)
      .sort((a, b) => a[0].localeCompare(b[0], "es"));
  }, [wines]);

  // Global stock KPIs
  const summaryStats = useMemo(() => {
    let inStockCount = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    let negativeCount = 0;
    let totalUnits = 0;

    for (const w of wines) {
      const qty = Math.round(Number(w.cantidad) || 0);
      const status = getStockStatus(qty, lowStockThreshold);
      if (status === "in_stock") inStockCount += 1;
      else if (status === "low_stock") lowStockCount += 1;
      else outOfStockCount += 1;

      if (qty < 0) negativeCount += 1;
      if (qty > 0) totalUnits += qty;
    }

    return {
      totalProducts: wines.length,
      inStockCount,
      lowStockCount,
      outOfStockCount,
      negativeCount,
      totalUnits,
    };
  }, [lowStockThreshold, wines]);

  // Filtered list
  const filteredWines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return wines.filter((w) => {
      if (categoryFilter !== "all") {
        const cat = (w.tipo || "Otro").trim() || "Otro";
        if (cat !== categoryFilter) return false;
      }

      if (statusFilter !== "all") {
        const qty = Math.round(Number(w.cantidad) || 0);
        const st = getStockStatus(qty, lowStockThreshold);
        if (st !== statusFilter) return false;
      }

      if (!q) return true;
      const haystack = [
        w.nombre,
        w.bodega,
        w.varietal,
        w.tipo,
        w.codigoBarra,
        w.codigoBarraCaja,
        w.id,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [categoryFilter, lowStockThreshold, searchQuery, statusFilter, wines]);

  // Reset pagination when filters change
  useEffect(() => {
    setPage(1);
  }, [searchQuery, categoryFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredWines.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  const pageWines = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredWines.slice(start, start + PAGE_SIZE);
  }, [filteredWines, safePage]);

  // Master checkbox state over ALL filtered products
  const filteredSelectedCount = useMemo(() => {
    if (selectedIds.size === 0 || filteredWines.length === 0) return 0;
    let count = 0;
    for (const w of filteredWines) {
      if (selectedIds.has(w.id)) count += 1;
    }
    return count;
  }, [filteredWines, selectedIds]);

  const allFilteredSelected =
    filteredWines.length > 0 && filteredSelectedCount === filteredWines.length;
  const someFilteredSelected =
    filteredSelectedCount > 0 && filteredSelectedCount < filteredWines.length;

  const masterCheckboxRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (masterCheckboxRef.current) {
      masterCheckboxRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected]);

  const toggleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const w of filteredWines) {
          next.delete(w.id);
        }
      } else {
        for (const w of filteredWines) {
          next.add(w.id);
        }
      }
      return next;
    });
  };

  const toggleRowSelection = (wineId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(wineId)) {
        next.delete(wineId);
      } else {
        next.add(wineId);
      }
      return next;
    });
  };

  // Row draft helpers
  const getRowDisplayStock = (wine: WineItem): string => {
    if (Object.prototype.hasOwnProperty.call(draftStocks, wine.id)) {
      return draftStocks[wine.id];
    }
    return String(Math.round(Number(wine.cantidad) || 0));
  };

  const getRowTargetStock = (wine: WineItem): number => {
    const raw = getRowDisplayStock(wine).trim();
    if (raw === "") return 0;
    const parsed = Number(raw);
    return clampNonNegativeStock(parsed);
  };

  const isRowDirty = (wine: WineItem): boolean => {
    if (!Object.prototype.hasOwnProperty.call(draftStocks, wine.id)) {
      return false;
    }
    const target = getRowTargetStock(wine);
    const current = Math.round(Number(wine.cantidad) || 0);
    return target !== current;
  };

  const handleRowInputChange = (wineId: string, rawValue: string) => {
    // Allow temporary empty while typing, strip negative signs and decimals
    const cleaned = rawValue.replace(/[^0-9]/g, "");
    setDraftStocks((prev) => ({
      ...prev,
      [wineId]: cleaned,
    }));
  };

  const handleRowStep = (wine: WineItem, delta: number) => {
    const currentDisplay = Object.prototype.hasOwnProperty.call(
      draftStocks,
      wine.id
    )
      ? Number(draftStocks[wine.id] || 0)
      : Math.round(Number(wine.cantidad) || 0);
    const base = Number.isFinite(currentDisplay)
      ? Math.max(0, Math.round(currentDisplay))
      : 0;
    const nextVal = clampNonNegativeStock(base + delta);
    setDraftStocks((prev) => ({
      ...prev,
      [wine.id]: String(nextVal),
    }));
  };

  const revertRowDraft = (wineId: string) => {
    setDraftStocks((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, wineId)) return prev;
      const next = { ...prev };
      delete next[wineId];
      return next;
    });
  };

  const saveSingleRow = async (wine: WineItem) => {
    const nextCantidad = getRowTargetStock(wine);
    const current = Math.round(Number(wine.cantidad) || 0);
    if (nextCantidad === current) {
      revertRowDraft(wine.id);
      return;
    }

    setSavingRowIds((prev) => {
      const next = new Set(prev);
      next.add(wine.id);
      return next;
    });

    try {
      const res = await onApplyStockUpdates([
        { wineId: wine.id, nextCantidad },
      ]);
      revertRowDraft(wine.id);
      if (res.failedCount > 0) {
        showFeedback(
          "error",
          `No se pudo guardar el stock de «${wine.nombre}». Revisá tu conexión e intentá nuevamente.`
        );
      } else if (res.queuedOffline) {
        showFeedback(
          "warn",
          `Stock de «${wine.nombre}» actualizado en ${nextCantidad} u. (en cola para subir a la nube).`
        );
      } else {
        showFeedback(
          "success",
          `Stock de «${wine.nombre}» actualizado a ${nextCantidad} u.`
        );
      }
    } catch {
      showFeedback(
        "error",
        `Error al actualizar el stock de «${wine.nombre}».`
      );
    } finally {
      setSavingRowIds((prev) => {
        const next = new Set(prev);
        next.delete(wine.id);
        return next;
      });
    }
  };

  // Save all pending individual edits at once if user clicked multiple +1/-1
  const dirtyRowUpdates = useMemo<StockUpdateEntry[]>(() => {
    const list: StockUpdateEntry[] = [];
    for (const w of wines) {
      if (!Object.prototype.hasOwnProperty.call(draftStocks, w.id)) continue;
      const raw = (draftStocks[w.id] ?? "").trim();
      const target = raw === "" ? 0 : clampNonNegativeStock(Number(raw));
      const current = Math.round(Number(w.cantidad) || 0);
      if (target !== current) {
        list.push({ wineId: w.id, nextCantidad: target });
      }
    }
    return list;
  }, [draftStocks, wines]);

  const saveAllDirtyRows = async () => {
    if (dirtyRowUpdates.length === 0 || bulkSaving) return;
    setBulkSaving(true);
    try {
      const res = await onApplyStockUpdates(dirtyRowUpdates);
      setDraftStocks({});
      if (res.failedCount > 0) {
        showFeedback(
          "warn",
          `Se guardaron ${res.updatedCount} ajuste(s), con ${res.failedCount} error(es).`
        );
      } else if (res.queuedOffline) {
        showFeedback(
          "warn",
          `${res.updatedCount} cambio(s) guardados localmente (pendientes de sincronizar).`
        );
      } else {
        showFeedback(
          "success",
          `Se guardaron ${res.updatedCount} ajuste(s) individuales de stock.`
        );
      }
    } catch {
      showFeedback("error", "No se pudieron guardar los cambios pendientes.");
    } finally {
      setBulkSaving(false);
    }
  };

  // Bulk apply handler
  const parsedBulkNumber = useMemo(() => {
    const trimmed = bulkValueInput.trim();
    if (trimmed === "" || trimmed === "-" || trimmed === "+") return null;
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return null;
    return Math.round(n);
  }, [bulkValueInput]);

  const handleBulkApply = async () => {
    if (selectedIds.size === 0 || parsedBulkNumber === null || bulkSaving) return;

    const selectedWines = wines.filter((w) => selectedIds.has(w.id));
    if (selectedWines.length === 0) return;

    const updates: StockUpdateEntry[] = selectedWines.map((w) => {
      const currentQty = Math.round(Number(w.cantidad) || 0);
      const nextCantidad =
        bulkMode === "set"
          ? clampNonNegativeStock(parsedBulkNumber)
          : clampNonNegativeStock(currentQty + parsedBulkNumber);
      return {
        wineId: w.id,
        nextCantidad,
      };
    });

    setBulkSaving(true);
    try {
      const res = await onApplyStockUpdates(updates);
      // Clear matching drafts so updated values show cleanly
      setDraftStocks((prev) => {
        const next = { ...prev };
        for (const u of updates) {
          delete next[u.wineId];
        }
        return next;
      });

      if (res.failedCount > 0 && res.updatedCount === 0) {
        showFeedback(
          "error",
          `No se pudo actualizar la selección (${res.failedCount} error/es).`
        );
      } else if (res.failedCount > 0) {
        showFeedback(
          "warn",
          `Se actualizó el stock de ${res.updatedCount} artículo(s) (${res.failedCount} no se pudieron guardar).`
        );
      } else if (res.queuedOffline) {
        showFeedback(
          "warn",
          `Stock actualizado en ${res.updatedCount} artículo(s) (en cola offline para la nube).`
        );
      } else {
        const actionDesc =
          bulkMode === "set"
            ? `fijado en ${clampNonNegativeStock(parsedBulkNumber)} u.`
            : parsedBulkNumber >= 0
              ? `incrementado en +${parsedBulkNumber} u.`
              : `reducido en ${parsedBulkNumber} u. (mínimo 0)`;
        showFeedback(
          "success",
          `Stock ${actionDesc} para ${res.updatedCount} artículo(s) correctamente.`
        );
      }
    } catch {
      showFeedback("error", "Ocurrió un error al aplicar el ajuste masivo de stock.");
    } finally {
      setBulkSaving(false);
    }
  };

  const commitThresholdInput = () => {
    const parsed = Math.round(Number(thresholdInput));
    const safe =
      Number.isFinite(parsed) && parsed >= 1
        ? Math.min(500, parsed)
        : 3;
    setThresholdInput(String(safe));
    onChangeLowStockThreshold(safe);
  };

  return (
    <div className="flex flex-col gap-5 pb-10">
      {/* Header */}
      <section className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <Boxes className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-editorial text-2xl sm:text-3xl font-bold text-[#171412] leading-tight">
                Control de Stock
              </h1>
              <p className="text-xs sm:text-sm text-[#6E655F]">
                Ajuste rápido individual o masivo sincronizado en tiempo real con Artículos y Caja POS.
              </p>
            </div>
          </div>
        </div>

        {/* Configurable low stock threshold */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-2 bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl px-3 py-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
            <label
              htmlFor="low-stock-threshold-input"
              className="text-xs font-medium text-[#564243] whitespace-nowrap"
            >
              Stock bajo ≤
            </label>
            <input
              id="low-stock-threshold-input"
              type="number"
              min={1}
              max={500}
              value={thresholdInput}
              onChange={(e) => setThresholdInput(e.target.value)}
              onBlur={commitThresholdInput}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.currentTarget.blur();
                }
              }}
              className="w-16 h-8 px-2 rounded-lg border border-[#D9D0C3] bg-white text-center font-mono text-xs font-semibold text-[#171412] tabular-nums focus:outline-none focus:border-[#7A1C2E]"
            />
            <span className="text-[11px] text-[#6E655F]">u.</span>
          </div>

          {dirtyRowUpdates.length > 0 && (
            <button
              type="button"
              disabled={bulkSaving}
              onClick={saveAllDirtyRows}
              className="h-10 px-3.5 rounded-xl bg-[#7A1C2E] hover:bg-[#611423] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
            >
              {bulkSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>Guardar {dirtyRowUpdates.length} editado(s)</span>
            </button>
          )}
        </div>
      </section>

      {/* KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setStatusFilter("all")}
          className={`text-left bg-white rounded-2xl border p-4 transition-colors ${
            statusFilter === "all"
              ? "border-[#7A1C2E] ring-1 ring-[#7A1C2E]/20"
              : "border-[#E6DFD5] hover:border-[#CBBFB0]"
          }`}
        >
          <span className="text-[11px] font-medium text-[#6E655F] uppercase tracking-wider">
            Total artículos
          </span>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl font-bold text-[#171412] tabular-nums">
              {summaryStats.totalProducts.toLocaleString("es-AR")}
            </span>
            <span className="font-mono text-[11px] text-[#6E655F] tabular-nums">
              {summaryStats.totalUnits.toLocaleString("es-AR")} u.
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter("in_stock")}
          className={`text-left bg-white rounded-2xl border p-4 transition-colors ${
            statusFilter === "in_stock"
              ? "border-[#1E6B43] ring-1 ring-[#1E6B43]/20"
              : "border-[#E6DFD5] hover:border-[#CBBFB0]"
          }`}
        >
          <span className="text-[11px] font-medium text-[#1E6B43] uppercase tracking-wider flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            En stock
          </span>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl font-bold text-[#171412] tabular-nums">
              {summaryStats.inStockCount.toLocaleString("es-AR")}
            </span>
            <span className="text-[11px] text-[#6E655F] tabular-nums">
              &gt; {lowStockThreshold} u.
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter("low_stock")}
          className={`text-left bg-white rounded-2xl border p-4 transition-colors ${
            statusFilter === "low_stock"
              ? "border-[#B45309] ring-1 ring-[#B45309]/25"
              : "border-[#E6DFD5] hover:border-[#CBBFB0]"
          }`}
        >
          <span className="text-[11px] font-medium text-[#B45309] uppercase tracking-wider flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            Stock bajo
          </span>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl font-bold text-[#171412] tabular-nums">
              {summaryStats.lowStockCount.toLocaleString("es-AR")}
            </span>
            <span className="text-[11px] text-[#6E655F] tabular-nums">
              1 – {lowStockThreshold} u.
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter("out_of_stock")}
          className={`text-left bg-white rounded-2xl border p-4 transition-colors ${
            statusFilter === "out_of_stock"
              ? "border-[#B91C1C] ring-1 ring-[#B91C1C]/20"
              : "border-[#E6DFD5] hover:border-[#CBBFB0]"
          }`}
        >
          <span className="text-[11px] font-medium text-[#B91C1C] uppercase tracking-wider flex items-center gap-1.5">
            <XCircle className="w-3.5 h-3.5 shrink-0" />
            Sin stock
          </span>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl font-bold text-[#171412] tabular-nums">
              {summaryStats.outOfStockCount.toLocaleString("es-AR")}
            </span>
            {summaryStats.negativeCount > 0 ? (
              <span className="font-mono text-[11px] font-semibold text-[#B91C1C] tabular-nums">
                {summaryStats.negativeCount} en saldo neg. POS
              </span>
            ) : (
              <span className="text-[11px] text-[#6E655F]">0 u.</span>
            )}
          </div>
        </button>
      </section>

      {/* Feedback Banner */}
      {feedbackBanner && (
        <div
          role="status"
          className={`rounded-2xl border px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm font-medium ${
            feedbackBanner.tone === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : feedbackBanner.tone === "warn"
                ? "bg-amber-50 border-amber-200 text-amber-900"
                : "bg-red-50 border-red-200 text-red-900"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {feedbackBanner.tone === "success" ? (
              <PackageCheck className="w-4 h-4 shrink-0 text-emerald-700" />
            ) : feedbackBanner.tone === "warn" ? (
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0 text-red-700" />
            )}
            <span>{feedbackBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            aria-label="Cerrar aviso"
            className="p-1 rounded-lg hover:bg-black/5 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search & Filters Toolbar */}
      <section className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col gap-3">
        <div className="flex flex-col md:flex-row md:items-center gap-3">
          {/* Search input */}
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por nombre, SKU, código de barras o marca..."
              className="w-full h-10 pl-9 pr-9 rounded-xl border border-[#D9D0C3] bg-[#FAF8F5] text-sm text-[#171412] placeholder:text-[#8E847C] focus:outline-none focus:bg-white focus:border-[#7A1C2E]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Limpiar búsqueda"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[#6E655F] hover:text-[#171412]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Category filter */}
          <div className="flex items-center gap-2 shrink-0">
            <Filter className="w-4 h-4 text-[#6E655F] shrink-0" />
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filtrar por categoría"
              className="h-10 px-3 rounded-xl border border-[#D9D0C3] bg-[#FAF8F5] text-xs sm:text-sm font-medium text-[#171412] focus:outline-none focus:bg-white focus:border-[#7A1C2E]"
            >
              <option value="all">Todas las categorías ({wines.length})</option>
              {categoryOptions.map(([cat, count]) => (
                <option key={cat} value={cat}>
                  {cat} ({count})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Stock Status segmented filter + clear filters */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#F0EAE0]">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", "Todos"],
                ["in_stock", "En stock"],
                ["low_stock", "Stock bajo"],
                ["out_of_stock", "Sin stock"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors ${
                  statusFilter === key
                    ? "bg-[#7A1C2E] text-white"
                    : "bg-[#FAF8F5] text-[#564243] border border-[#E6DFD5] hover:bg-[#F2EEE8]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 text-xs text-[#6E655F]">
            <span className="font-mono tabular-nums">
              Mostrando {filteredWines.length.toLocaleString("es-AR")} de{" "}
              {wines.length.toLocaleString("es-AR")}
            </span>
            {(searchQuery || categoryFilter !== "all" || statusFilter !== "all") && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setCategoryFilter("all");
                  setStatusFilter("all");
                }}
                className="text-[#7A1C2E] hover:underline font-semibold inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                Limpiar filtros
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Bulk Action Bar (visible when >= 1 selected) */}
      {selectedIds.size > 0 && (
        <section
          aria-label="Barra de acciones masivas de stock"
          className="bg-[#FDF8F6] border-2 border-[#7A1C2E]/35 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 font-semibold text-sm text-[#7A1C2E]">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span className="font-mono tabular-nums">{selectedIds.size}</span>{" "}
              producto{selectedIds.size === 1 ? "" : "s"} seleccionado
              {selectedIds.size === 1 ? "" : "s"}
            </span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="text-xs font-medium text-[#6E655F] hover:text-[#171412] underline"
            >
              Deseleccionar todos
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Bulk Mode Toggle */}
            <div className="inline-flex rounded-xl border border-[#D9D0C3] bg-white p-0.5">
              <button
                type="button"
                onClick={() => {
                  setBulkMode("set");
                  if (bulkValueInput.startsWith("-")) {
                    setBulkValueInput(bulkValueInput.slice(1) || "0");
                  }
                }}
                className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors ${
                  bulkMode === "set"
                    ? "bg-[#7A1C2E] text-white"
                    : "text-[#564243] hover:bg-[#FAF8F5]"
                }`}
              >
                Fijar stock en X
              </button>
              <button
                type="button"
                onClick={() => setBulkMode("adjust")}
                className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors ${
                  bulkMode === "adjust"
                    ? "bg-[#7A1C2E] text-white"
                    : "text-[#564243] hover:bg-[#FAF8F5]"
                }`}
              >
                Sumar / Restar X
              </button>
            </div>

            {/* Value Input */}
            <div className="flex items-center gap-1.5 bg-white border border-[#D9D0C3] rounded-xl px-2.5 h-9">
              {bulkMode === "adjust" && (
                <button
                  type="button"
                  onClick={() => {
                    const n = parsedBulkNumber ?? 0;
                    setBulkValueInput(String(n === 0 ? -1 : -Math.abs(n)));
                  }}
                  title="Convertir a resta (-)"
                  className="w-6 h-6 rounded-md bg-[#FAF8F5] hover:bg-[#EFE9E0] text-[#564243] flex items-center justify-center text-xs font-bold"
                >
                  −
                </button>
              )}
              <input
                type="number"
                min={bulkMode === "set" ? 0 : -MAX_STOCK}
                max={MAX_STOCK}
                step={1}
                value={bulkValueInput}
                onChange={(e) => {
                  const val = e.target.value;
                  if (bulkMode === "set") {
                    setBulkValueInput(val.replace(/[^0-9]/g, ""));
                  } else {
                    setBulkValueInput(val.replace(/[^0-9-]/g, ""));
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleBulkApply();
                  }
                }}
                aria-label={
                  bulkMode === "set"
                    ? "Cantidad fija de stock"
                    : "Cantidad a sumar o restar"
                }
                placeholder={bulkMode === "set" ? "Ej. 24" : "Ej. +10 o -5"}
                className="w-24 text-center font-mono text-sm font-semibold text-[#171412] tabular-nums focus:outline-none"
              />
              {bulkMode === "adjust" && (
                <button
                  type="button"
                  onClick={() => {
                    const n = parsedBulkNumber ?? 0;
                    setBulkValueInput(String(n === 0 ? 1 : Math.abs(n)));
                  }}
                  title="Convertir a suma (+)"
                  className="w-6 h-6 rounded-md bg-[#FAF8F5] hover:bg-[#EFE9E0] text-[#564243] flex items-center justify-center text-xs font-bold"
                >
                  +
                </button>
              )}
            </div>

            <button
              type="button"
              disabled={bulkSaving || parsedBulkNumber === null}
              onClick={() => void handleBulkApply()}
              className="h-9 px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#611423] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              {bulkSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>Confirmar y aplicar</span>
            </button>
          </div>
        </section>
      )}

      {/* Products Stock Table */}
      <section className="bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden">
        {filteredWines.length === 0 ? (
          <div className="p-10 text-center flex flex-col items-center gap-2">
            <Boxes className="w-9 h-9 text-[#CBBFB0]" />
            <p className="text-sm font-semibold text-[#171412]">
              No hay productos que coincidan con los filtros actuales
            </p>
            <p className="text-xs text-[#6E655F]">
              Probá limpiar la búsqueda o cambiar la categoría y estado seleccionado.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAF8F5] border-b border-[#E6DFD5] text-[11px] font-semibold text-[#6E655F] uppercase tracking-wider">
                  <th className="py-3 pl-4 pr-2 w-10">
                    <input
                      ref={masterCheckboxRef}
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      aria-label={`Seleccionar todos los ${filteredWines.length} productos filtrados`}
                      title={`Seleccionar todos los ${filteredWines.length} productos filtrados`}
                      className="w-4 h-4 rounded border-[#CBBFB0] text-[#7A1C2E] focus:ring-[#7A1C2E] cursor-pointer"
                    />
                  </th>
                  <th className="py-3 px-3 whitespace-nowrap">ID / SKU</th>
                  <th className="py-3 px-3 min-w-[220px]">Nombre</th>
                  <th className="py-3 px-3 whitespace-nowrap">Categoría</th>
                  <th className="py-3 px-3 whitespace-nowrap">Stock actual</th>
                  <th className="py-3 pl-3 pr-4 whitespace-nowrap">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EAE0] text-sm">
                {pageWines.map((wine) => {
                  const isSelected = selectedIds.has(wine.id);
                  const savedQty = Math.round(Number(wine.cantidad) || 0);
                  const status = getStockStatus(savedQty, lowStockThreshold);
                  const dirty = isRowDirty(wine);
                  const isSavingRow = savingRowIds.has(wine.id);
                  const displayStock = getRowDisplayStock(wine);
                  const primarySku = getPrimarySku(wine);

                  return (
                    <tr
                      key={wine.id}
                      className={`transition-colors ${
                        isSelected
                          ? "bg-[#7A1C2E]/[0.04]"
                          : "hover:bg-[#FAF8F5]/70"
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="py-3 pl-4 pr-2 align-middle">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleRowSelection(wine.id)}
                          aria-label={`Seleccionar ${wine.nombre}`}
                          className="w-4 h-4 rounded border-[#CBBFB0] text-[#7A1C2E] focus:ring-[#7A1C2E] cursor-pointer"
                        />
                      </td>

                      {/* ID / SKU */}
                      <td className="py-3 px-3 align-middle">
                        <div className="flex flex-col">
                          <span className="font-mono text-xs font-medium text-[#171412] tabular-nums">
                            {primarySku}
                          </span>
                          {wine.codigoBarra &&
                            wine.codigoBarra !== primarySku && (
                              <span className="font-mono text-[10px] text-[#6E655F] tabular-nums">
                                EAN {wine.codigoBarra}
                              </span>
                            )}
                        </div>
                      </td>

                      {/* Nombre */}
                      <td className="py-3 px-3 align-middle">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-[#171412] leading-snug">
                              {wine.nombre}
                            </p>
                            {(wine.bodega || wine.varietal || wine.volumen) && (
                              <p className="text-xs text-[#6E655F] truncate max-w-[340px]">
                                {[wine.bodega, wine.varietal, wine.volumen]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            )}
                          </div>
                          {onOpenWineDetail && (
                            <button
                              type="button"
                              onClick={() => onOpenWineDetail(wine)}
                              title="Ver ficha completa en Artículos"
                              aria-label={`Ver detalle de ${wine.nombre}`}
                              className="p-1 rounded-md text-[#8E847C] hover:text-[#7A1C2E] hover:bg-[#FAF8F5] shrink-0"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>

                      {/* Categoría */}
                      <td className="py-3 px-3 align-middle whitespace-nowrap text-xs font-medium text-[#564243]">
                        {(wine.tipo || "Otro").trim() || "Otro"}
                      </td>

                      {/* Stock actual: -1 / numeric input / +1 + Save */}
                      <td className="py-3 px-3 align-middle">
                        <div className="flex items-center gap-1.5">
                          <div className="inline-flex items-center rounded-xl border border-[#D9D0C3] bg-white overflow-hidden">
                            <button
                              type="button"
                              disabled={
                                isSavingRow || getRowTargetStock(wine) <= 0
                              }
                              onClick={() => handleRowStep(wine, -1)}
                              aria-label={`Restar 1 a ${wine.nombre}`}
                              className="w-8 h-8 flex items-center justify-center text-[#564243] hover:bg-[#FAF8F5] disabled:opacity-35 transition-colors border-r border-[#E6DFD5]"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <input
                              type="number"
                              min={0}
                              max={MAX_STOCK}
                              step={1}
                              value={displayStock}
                              disabled={isSavingRow}
                              onChange={(e) =>
                                handleRowInputChange(wine.id, e.target.value)
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  void saveSingleRow(wine);
                                } else if (e.key === "Escape") {
                                  revertRowDraft(wine.id);
                                  e.currentTarget.blur();
                                }
                              }}
                              aria-label={`Stock de ${wine.nombre}`}
                              className={`w-16 h-8 px-1.5 text-center font-mono text-sm font-semibold tabular-nums focus:outline-none ${
                                savedQty < 0 && !dirty
                                  ? "text-[#B91C1C] bg-red-50/60"
                                  : "text-[#171412]"
                              }`}
                            />
                            <button
                              type="button"
                              disabled={
                                isSavingRow ||
                                getRowTargetStock(wine) >= MAX_STOCK
                              }
                              onClick={() => handleRowStep(wine, 1)}
                              aria-label={`Sumar 1 a ${wine.nombre}`}
                              className="w-8 h-8 flex items-center justify-center text-[#564243] hover:bg-[#FAF8F5] disabled:opacity-35 transition-colors border-l border-[#E6DFD5]"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {dirty && (
                            <button
                              type="button"
                              disabled={isSavingRow}
                              onClick={() => void saveSingleRow(wine)}
                              title="Guardar cambio (o presioná Enter)"
                              className="h-8 px-2.5 rounded-lg bg-[#7A1C2E] hover:bg-[#611423] text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-50"
                            >
                              {isSavingRow ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Save className="w-3.5 h-3.5" />
                              )}
                              <span>Guardar</span>
                            </button>
                          )}

                          {!dirty && isSavingRow && (
                            <Loader2 className="w-4 h-4 animate-spin text-[#7A1C2E]" />
                          )}
                        </div>
                        {savedQty < 0 && (
                          <p className="mt-1 text-[11px] font-mono text-[#B91C1C] tabular-nums">
                            Venta en POS dejó saldo {savedQty} u. (ajustar ≥ 0)
                          </p>
                        )}
                      </td>

                      {/* Estado (no pills, clean icon + color semantic text) */}
                      <td className="py-3 pl-3 pr-4 align-middle whitespace-nowrap">
                        {status === "in_stock" ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E6B43]">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>En stock</span>
                          </span>
                        ) : status === "low_stock" ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B45309]">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>Stock bajo</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B91C1C]">
                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>Sin stock</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        {filteredWines.length > PAGE_SIZE && (
          <div className="px-4 py-3 border-t border-[#E6DFD5] bg-[#FAF8F5] flex items-center justify-between gap-3 text-xs">
            <span className="font-mono text-[#6E655F] tabular-nums">
              Página {safePage} de {totalPages} ·{" "}
              {((safePage - 1) * PAGE_SIZE + 1).toLocaleString("es-AR")}–
              {Math.min(
                safePage * PAGE_SIZE,
                filteredWines.length
              ).toLocaleString("es-AR")}{" "}
              de {filteredWines.length.toLocaleString("es-AR")}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-8 px-2.5 rounded-lg border border-[#D9D0C3] bg-white text-[#171412] font-medium inline-flex items-center gap-1 disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Anterior</span>
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="h-8 px-2.5 rounded-lg border border-[#D9D0C3] bg-white text-[#171412] font-medium inline-flex items-center gap-1 disabled:opacity-40"
              >
                <span>Siguiente</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
