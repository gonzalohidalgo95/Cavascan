import { Calculator, DollarSign, Percent, Sparkles, Tag } from "lucide-react";
import {
  computeCostFromPriceAndMarkup,
  computePriceFromCostAndMarkup,
  type PriceMarkupMode,
} from "../types/wine";
import { formatARS } from "../lib/storage";

export interface ArticlePricingValues {
  costo: number | null;
  markupMode: PriceMarkupMode;
  markupValue: number | null;
  precio: number | null;
  wholesaleMarkupMode: PriceMarkupMode;
  wholesaleMarkupValue: number | null;
  precioMayorista: number | null;
  precioSugeridoBodega?: number | null;
}

interface ArticlePricingEditorProps {
  value: ArticlePricingValues;
  onChange: (next: ArticlePricingValues) => void;
  title?: string;
  compactLayout?: boolean;
  layout?: "default" | "compact" | "modal";
  fourthColumn?: React.ReactNode;
}

const RETAIL_PERCENT_PRESETS = [30, 40, 50, 80] as const;
const RETAIL_FIXED_PRESETS = [500, 1000, 2000, 5000] as const;
const WHOLESALE_PERCENT_PRESETS = [15, 20, 30, 40] as const;
const WHOLESALE_FIXED_PRESETS = [300, 1000, 2000, 3000] as const;

function parseNumericInput(raw: string, allowDecimal = false): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return allowDecimal
    ? Math.min(1_000_000_000, Math.round(num * 100) / 100)
    : Math.min(1_000_000_000, Math.round(num));
}

function getEffectiveMarginInfo(
  cost: number | null,
  price: number | null
): { profit: number; pct: number } | null {
  if (cost === null || price === null) return null;
  const profit = Math.round(price - cost);
  if (cost <= 0) {
    return { profit, pct: 0 };
  }
  const pct = Math.round(((price - cost) / cost) * 1000) / 10;
  return { profit, pct };
}

export default function ArticlePricingEditor({
  value,
  onChange,
  title = "Costo, margen de ganancia y precios (Minorista / Mayorista)",
  compactLayout = false,
  layout,
  fourthColumn,
}: ArticlePricingEditorProps) {
  const resolvedLayout = layout ?? (compactLayout ? "compact" : "default");
  const handleCostChange = (raw: string) => {
    const nextCost = parseNumericInput(raw, true);
    const nextPrecio =
      nextCost !== null && value.markupValue !== null
        ? computePriceFromCostAndMarkup(
            nextCost,
            value.markupMode,
            value.markupValue
          )
        : value.precio;
    const nextMayorista =
      nextCost !== null && value.wholesaleMarkupValue !== null
        ? computePriceFromCostAndMarkup(
            nextCost,
            value.wholesaleMarkupMode,
            value.wholesaleMarkupValue
          )
        : value.precioMayorista;

    onChange({
      ...value,
      costo: nextCost,
      precio: nextPrecio,
      precioMayorista: nextMayorista,
    });
  };

  const updateRetailRule = (mode: PriceMarkupMode, markupVal: number | null) => {
    const computed =
      value.costo !== null && markupVal !== null
        ? computePriceFromCostAndMarkup(value.costo, mode, markupVal)
        : value.precio;
    onChange({
      ...value,
      markupMode: mode,
      markupValue: markupVal,
      precio: computed,
    });
  };

  const updateWholesaleRule = (
    mode: PriceMarkupMode,
    markupVal: number | null
  ) => {
    const computed =
      value.costo !== null && markupVal !== null
        ? computePriceFromCostAndMarkup(value.costo, mode, markupVal)
        : value.precioMayorista;
    onChange({
      ...value,
      wholesaleMarkupMode: mode,
      wholesaleMarkupValue: markupVal,
      precioMayorista: computed,
    });
  };

  const handleDirectRetailPriceChange = (raw: string) => {
    const nextPrice = parseNumericInput(raw, false);
    if (nextPrice === null) {
      onChange({
        ...value,
        precio: null,
      });
      return;
    }

    // Cost remains untouched. Recalculate margin based on fixed cost if present.
    let nextMarkupVal = value.markupValue;
    if (value.costo !== null && value.costo > 0) {
      if (value.markupMode === "percent") {
        nextMarkupVal = Math.round(((nextPrice - value.costo) / value.costo) * 1000) / 10;
      } else {
        nextMarkupVal = Math.max(0, Math.round(nextPrice - value.costo));
      }
    }
    onChange({
      ...value,
      precio: nextPrice,
      markupValue: nextMarkupVal,
    });
  };

  const handleDirectWholesalePriceChange = (raw: string) => {
    const nextPrice = parseNumericInput(raw, false);
    if (nextPrice === null) {
      onChange({
        ...value,
        precioMayorista: null,
      });
      return;
    }

    // Cost remains untouched. Recalculate wholesale margin based on fixed cost if present.
    let nextMarkupVal = value.wholesaleMarkupValue;
    if (value.costo !== null && value.costo > 0) {
      nextMarkupVal =
        value.wholesaleMarkupMode === "percent"
          ? Math.round(((nextPrice - value.costo) / value.costo) * 1000) / 10
          : Math.max(0, Math.round(nextPrice - value.costo));
    }
    onChange({
      ...value,
      precioMayorista: nextPrice,
      wholesaleMarkupValue: nextMarkupVal,
    });
  };

  const handleSuggestedPriceChange = (raw: string) => {
    onChange({
      ...value,
      precioSugeridoBodega: parseNumericInput(raw, false),
    });
  };

  const applySuggestedToRetail = () => {
    if (value.precioSugeridoBodega === null || value.precioSugeridoBodega === undefined) {
      return;
    }
    handleDirectRetailPriceChange(String(value.precioSugeridoBodega));
  };

  const retailMargin = getEffectiveMarginInfo(value.costo, value.precio);
  const wholesaleMargin = getEffectiveMarginInfo(
    value.costo,
    value.precioMayorista
  );

  if (resolvedLayout === "compact") {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5 items-stretch">
        {/* Columna 1: Costos apilados */}
        <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-2.5 flex flex-col justify-between gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-[#171412]">
              Precio de costo ($)
            </span>
            <div className="relative">
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-[#6E655F]">
                $
              </span>
              <input
                id="article-cost-input"
                type="number"
                min={0}
                step="any"
                value={value.costo ?? ""}
                onChange={(e) => handleCostChange(e.target.value)}
                placeholder="Ej. 10000"
                className="w-full h-[34px] pl-6 pr-2.5 rounded-lg border border-[#E6DFD5] bg-white text-right font-mono tabular-nums text-sm font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
            </div>
          </label>

          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-1">
              <label
                htmlFor="article-suggested-price-input"
                className="text-[11px] font-medium text-[#6E655F] truncate"
              >
                Sugerido bodega
              </label>
              {value.precioSugeridoBodega !== null &&
                value.precioSugeridoBodega !== undefined && (
                  <button
                    type="button"
                    onClick={applySuggestedToRetail}
                    className="text-[10px] font-semibold text-[#7A1C2E] hover:underline whitespace-nowrap shrink-0"
                  >
                    Usar en Min.
                  </button>
                )}
            </div>
            <div className="relative">
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-[#6E655F]">
                $
              </span>
              <input
                id="article-suggested-price-input"
                type="number"
                min={0}
                step={1}
                value={value.precioSugeridoBodega ?? ""}
                onChange={(e) => handleSuggestedPriceChange(e.target.value)}
                placeholder="Referencia lista"
                className="w-full h-[34px] pl-6 pr-2.5 rounded-lg border border-[#E6DFD5] bg-white text-right font-mono tabular-nums text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
            </div>
          </div>
        </div>

        {/* Columna 2: Precio Minorista */}
        <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-2.5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#171412] truncate">
              Precio Minorista
            </span>
            <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-[#ECE6DD] rounded-md shrink-0">
              <button
                type="button"
                onClick={() => updateRetailRule("percent", value.markupValue)}
                className={`h-[22px] px-2 rounded text-[11px] font-mono font-semibold transition-colors ${
                  value.markupMode === "percent"
                    ? "bg-white text-[#7A1C2E] shadow-2xs"
                    : "text-[#6E655F] hover:text-[#171412]"
                }`}
              >
                %
              </button>
              <button
                type="button"
                onClick={() => updateRetailRule("fixed", value.markupValue)}
                className={`h-[22px] px-2 rounded text-[11px] font-mono font-semibold transition-colors ${
                  value.markupMode === "fixed"
                    ? "bg-white text-[#7A1C2E] shadow-2xs"
                    : "text-[#6E655F] hover:text-[#171412]"
                }`}
              >
                $
              </button>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1">
            {(value.markupMode === "percent"
              ? RETAIL_PERCENT_PRESETS
              : RETAIL_FIXED_PRESETS
            ).map((preset) => {
              const active = value.markupValue === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => updateRetailRule(value.markupMode, preset)}
                  className={`h-[26px] px-1 rounded-md border text-[11px] font-mono font-semibold transition-colors truncate ${
                    active
                      ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                      : "border-[#E6DFD5] bg-white text-[#171412] hover:border-[#7A1C2E]/60"
                  }`}
                >
                  {value.markupMode === "percent"
                    ? `+${preset}%`
                    : `+$${preset >= 1000 ? `${preset / 1000}k` : preset}`}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex flex-col gap-0.5">
              <span className="text-[11px] font-medium text-[#6E655F]">
                Margen
              </span>
              <div className="relative">
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={value.markupValue ?? ""}
                  onChange={(e) =>
                    updateRetailRule(
                      value.markupMode,
                      parseNumericInput(e.target.value, true)
                    )
                  }
                  placeholder={value.markupMode === "percent" ? "50" : "1500"}
                  className="w-full h-[34px] pl-2.5 pr-6 rounded-lg border border-[#E6DFD5] bg-white font-mono tabular-nums text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-mono font-semibold text-[#6E655F] pointer-events-none">
                  {value.markupMode === "percent" ? "%" : "$"}
                </span>
              </div>
            </label>

            <label className="flex flex-col gap-0.5">
              <span className="text-[11px] font-semibold text-[#7A1C2E] truncate">
                Venta Minorista ($)
              </span>
              <input
                type="number"
                min={0}
                step={1}
                value={value.precio ?? ""}
                onChange={(e) => handleDirectRetailPriceChange(e.target.value)}
                placeholder="Ej. 18500"
                className="w-full h-[34px] px-2 rounded-lg border border-[#7A1C2E]/40 bg-white text-right font-mono tabular-nums text-sm font-bold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
            </label>
          </div>

          <p className="text-[11px] font-mono tabular-nums truncate text-[#6E655F] leading-none pt-0.5">
            {retailMargin ? (
              <span
                className={
                  retailMargin.profit >= 0 ? "text-[#1E6B43]" : "text-[#B91C1C]"
                }
              >
                Ganancia: {retailMargin.profit >= 0 ? "+" : ""}
                {formatARS(retailMargin.profit)}
                {value.costo && value.costo > 0
                  ? ` (${retailMargin.pct >= 0 ? "+" : ""}${retailMargin.pct}%)`
                  : ""}
              </span>
            ) : (
              "Precio público en POS"
            )}
          </p>
        </div>

        {/* Columna 3: Precio Mayorista */}
        <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-2.5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#171412] truncate">
              Precio Mayorista
            </span>
            <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-[#ECE6DD] rounded-md shrink-0">
              <button
                type="button"
                onClick={() =>
                  updateWholesaleRule("percent", value.wholesaleMarkupValue)
                }
                className={`h-[22px] px-2 rounded text-[11px] font-mono font-semibold transition-colors ${
                  value.wholesaleMarkupMode === "percent"
                    ? "bg-white text-[#1E6B43] shadow-2xs"
                    : "text-[#6E655F] hover:text-[#171412]"
                }`}
              >
                %
              </button>
              <button
                type="button"
                onClick={() =>
                  updateWholesaleRule("fixed", value.wholesaleMarkupValue)
                }
                className={`h-[22px] px-2 rounded text-[11px] font-mono font-semibold transition-colors ${
                  value.wholesaleMarkupMode === "fixed"
                    ? "bg-white text-[#1E6B43] shadow-2xs"
                    : "text-[#6E655F] hover:text-[#171412]"
                }`}
              >
                $
              </button>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1">
            {(value.wholesaleMarkupMode === "percent"
              ? WHOLESALE_PERCENT_PRESETS
              : WHOLESALE_FIXED_PRESETS
            ).map((preset) => {
              const active = value.wholesaleMarkupValue === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() =>
                    updateWholesaleRule(value.wholesaleMarkupMode, preset)
                  }
                  className={`h-[26px] px-1 rounded-md border text-[11px] font-mono font-semibold transition-colors truncate ${
                    active
                      ? "border-[#1E6B43] bg-[#1E6B43] text-white"
                      : "border-[#E6DFD5] bg-white text-[#171412] hover:border-[#1E6B43]/60"
                  }`}
                >
                  {value.wholesaleMarkupMode === "percent"
                    ? `+${preset}%`
                    : `+$${preset >= 1000 ? `${preset / 1000}k` : preset}`}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex flex-col gap-0.5">
              <span className="text-[11px] font-medium text-[#6E655F]">
                {value.wholesaleMarkupMode === "percent"
                  ? "Margen (%)"
                  : "Margen ($)"}
              </span>
              <div className="relative">
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={value.wholesaleMarkupValue ?? ""}
                  onChange={(e) =>
                    updateWholesaleRule(
                      value.wholesaleMarkupMode,
                      parseNumericInput(e.target.value, true)
                    )
                  }
                  placeholder={
                    value.wholesaleMarkupMode === "percent" ? "30" : "1000"
                  }
                  className="w-full h-[34px] pl-2.5 pr-6 rounded-lg border border-[#E6DFD5] bg-white font-mono tabular-nums text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#1E6B43]"
                />
                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-mono font-semibold text-[#6E655F] pointer-events-none">
                  {value.wholesaleMarkupMode === "percent" ? "%" : "$"}
                </span>
              </div>
            </label>

            <label className="flex flex-col gap-0.5">
              <span className="text-[11px] font-semibold text-[#1E6B43] truncate">
                Venta Mayorista ($)
              </span>
              <input
                type="number"
                min={0}
                step={1}
                value={value.precioMayorista ?? ""}
                onChange={(e) => handleDirectWholesalePriceChange(e.target.value)}
                placeholder="Opcional"
                className="w-full h-[34px] px-2 rounded-lg border border-[#1E6B43]/40 bg-white text-right font-mono tabular-nums text-sm font-bold text-[#171412] focus:outline-none focus:border-[#1E6B43]"
              />
            </label>
          </div>

          <p className="text-[11px] font-mono tabular-nums truncate text-[#6E655F] leading-none pt-0.5">
            {wholesaleMargin ? (
              <span
                className={
                  wholesaleMargin.profit >= 0
                    ? "text-[#1E6B43]"
                    : "text-[#B91C1C]"
                }
              >
                Ganancia: {wholesaleMargin.profit >= 0 ? "+" : ""}
                {formatARS(wholesaleMargin.profit)}
                {value.costo && value.costo > 0
                  ? ` (${wholesaleMargin.pct >= 0 ? "+" : ""}${wholesaleMargin.pct}%)`
                  : ""}
              </span>
            ) : (
              "Modo Mayorista en POS"
            )}
          </p>
        </div>

        {/* Columna 4: Stock y Etiqueta */}
        {fourthColumn && (
          <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-2.5 flex flex-col justify-between gap-2">
            {fourthColumn}
          </div>
        )}
      </div>
    );
  }

  if (resolvedLayout === "modal") {
    return (
      <div className="bg-white border border-[#E6DFD5] rounded-xl p-3 flex flex-col justify-between gap-2 h-full">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
            <Calculator className="w-3.5 h-3.5 text-[#7A1C2E]" />
            <span>Costos, Márgenes y Precios</span>
          </span>
          <span className="text-[11px] text-[#6E655F] hidden sm:inline">
            Cálculo bidireccional automático
          </span>
        </div>

        {/* Fila superior: Costo ($ ARS) + Sugerido bodega */}
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-0.5">
            <span className="text-[11px] font-medium text-[#6E655F]">
              Costo ($ ARS)
            </span>
            <div className="relative">
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-[#6E655F]">
                $
              </span>
              <input
                id="article-cost-input"
                type="number"
                min={0}
                step="any"
                value={value.costo ?? ""}
                onChange={(e) => handleCostChange(e.target.value)}
                placeholder="Ej. 10000"
                className="w-full h-[34px] pl-6 pr-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-right font-mono tabular-nums text-sm font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              />
            </div>
          </label>

          <div className="flex flex-col gap-0.5">
            <div className="flex items-center justify-between gap-1">
              <label
                htmlFor="article-suggested-price-input"
                className="text-[11px] font-medium text-[#6E655F] truncate"
              >
                Sugerido bodega
              </label>
              {value.precioSugeridoBodega !== null &&
                value.precioSugeridoBodega !== undefined && (
                  <button
                    type="button"
                    onClick={applySuggestedToRetail}
                    className="text-[10px] font-semibold text-[#7A1C2E] hover:underline whitespace-nowrap shrink-0"
                  >
                    Usar en Min.
                  </button>
                )}
            </div>
            <div className="relative">
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-[#6E655F]">
                $
              </span>
              <input
                id="article-suggested-price-input"
                type="number"
                min={0}
                step={1}
                value={value.precioSugeridoBodega ?? ""}
                onChange={(e) => handleSuggestedPriceChange(e.target.value)}
                placeholder="Referencia"
                className="w-full h-[34px] pl-6 pr-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-right font-mono tabular-nums text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              />
            </div>
          </div>
        </div>

        {/* Sub-tarjetas lado a lado: Precio Minorista & Precio Mayorista */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 flex-1">
          {/* Precio Minorista */}
          <div className="rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] p-2.5 flex flex-col justify-between gap-1.5">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-xs font-semibold text-[#171412] truncate">
                Precio Minorista
              </span>
              <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-[#ECE6DD] rounded-md shrink-0">
                <button
                  type="button"
                  onClick={() => updateRetailRule("percent", value.markupValue)}
                  className={`h-[22px] px-2 rounded text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    value.markupMode === "percent"
                      ? "bg-white text-[#7A1C2E] shadow-2xs"
                      : "text-[#6E655F] hover:text-[#171412]"
                  }`}
                >
                  %
                </button>
                <button
                  type="button"
                  onClick={() => updateRetailRule("fixed", value.markupValue)}
                  className={`h-[22px] px-2 rounded text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    value.markupMode === "fixed"
                      ? "bg-white text-[#7A1C2E] shadow-2xs"
                      : "text-[#6E655F] hover:text-[#171412]"
                  }`}
                >
                  $ fijo
                </button>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-1">
              {(value.markupMode === "percent"
                ? RETAIL_PERCENT_PRESETS
                : RETAIL_FIXED_PRESETS
              ).map((preset) => {
                const active = value.markupValue === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => updateRetailRule(value.markupMode, preset)}
                    className={`h-[26px] px-1 rounded-md border text-[11px] font-mono font-semibold transition-colors truncate ${
                      active
                        ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                        : "border-[#E6DFD5] bg-white text-[#171412] hover:border-[#7A1C2E]/60"
                    }`}
                  >
                    {value.markupMode === "percent"
                      ? `+${preset}%`
                      : `+$${preset >= 1000 ? `${preset / 1000}k` : preset}`}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-[#6E655F] truncate">
                  {value.markupMode === "percent" ? "Margen (%)" : "Suma ($)"}
                </span>
                <div className="relative">
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={value.markupValue ?? ""}
                    onChange={(e) =>
                      updateRetailRule(
                        value.markupMode,
                        parseNumericInput(e.target.value, true)
                      )
                    }
                    placeholder={value.markupMode === "percent" ? "50" : "1500"}
                    className="w-full h-[34px] pl-2 pr-5 rounded-lg border border-[#E6DFD5] bg-white font-mono tabular-nums text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                  <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] font-mono font-semibold text-[#6E655F] pointer-events-none">
                    {value.markupMode === "percent" ? "%" : "$"}
                  </span>
                </div>
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] font-semibold text-[#7A1C2E] truncate">
                  Venta Minorista ($)
                </span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={value.precio ?? ""}
                  onChange={(e) => handleDirectRetailPriceChange(e.target.value)}
                  placeholder="Ej. 18500"
                  className="w-full h-[34px] px-2 rounded-lg border border-[#7A1C2E]/40 bg-white text-right font-mono tabular-nums text-sm font-bold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
              </label>
            </div>

            <p className="text-[11px] font-mono tabular-nums truncate text-[#6E655F] leading-tight">
              {retailMargin ? (
                <span
                  className={
                    retailMargin.profit >= 0 ? "text-[#1E6B43]" : "text-[#B91C1C]"
                  }
                >
                  Ganancia: {retailMargin.profit >= 0 ? "+" : ""}
                  {formatARS(retailMargin.profit)}
                  {value.costo && value.costo > 0
                    ? ` (${retailMargin.pct >= 0 ? "+" : ""}${retailMargin.pct}%)`
                    : ""}
                </span>
              ) : (
                "Precio al público por defecto en POS"
              )}
            </p>
          </div>

          {/* Precio Mayorista */}
          <div className="rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] p-2.5 flex flex-col justify-between gap-1.5">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-xs font-semibold text-[#171412] truncate">
                Precio Mayorista
              </span>
              <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-[#ECE6DD] rounded-md shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    updateWholesaleRule("percent", value.wholesaleMarkupValue)
                  }
                  className={`h-[22px] px-2 rounded text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    value.wholesaleMarkupMode === "percent"
                      ? "bg-white text-[#1E6B43] shadow-2xs"
                      : "text-[#6E655F] hover:text-[#171412]"
                  }`}
                >
                  %
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateWholesaleRule("fixed", value.wholesaleMarkupValue)
                  }
                  className={`h-[22px] px-2 rounded text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    value.wholesaleMarkupMode === "fixed"
                      ? "bg-white text-[#1E6B43] shadow-2xs"
                      : "text-[#6E655F] hover:text-[#171412]"
                  }`}
                >
                  $ fijo
                </button>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-1">
              {(value.wholesaleMarkupMode === "percent"
                ? WHOLESALE_PERCENT_PRESETS
                : WHOLESALE_FIXED_PRESETS
              ).map((preset) => {
                const active = value.wholesaleMarkupValue === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() =>
                      updateWholesaleRule(value.wholesaleMarkupMode, preset)
                    }
                    className={`h-[26px] px-1 rounded-md border text-[11px] font-mono font-semibold transition-colors truncate ${
                      active
                        ? "border-[#1E6B43] bg-[#1E6B43] text-white"
                        : "border-[#E6DFD5] bg-white text-[#171412] hover:border-[#1E6B43]/60"
                    }`}
                  >
                    {value.wholesaleMarkupMode === "percent"
                      ? `+${preset}%`
                      : `+$${preset >= 1000 ? `${preset / 1000}k` : preset}`}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-[#6E655F] truncate">
                  {value.wholesaleMarkupMode === "percent"
                    ? "Margen (%)"
                    : "Suma ($)"}
                </span>
                <div className="relative">
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={value.wholesaleMarkupValue ?? ""}
                    onChange={(e) =>
                      updateWholesaleRule(
                        value.wholesaleMarkupMode,
                        parseNumericInput(e.target.value, true)
                      )
                    }
                    placeholder={
                      value.wholesaleMarkupMode === "percent" ? "30" : "1000"
                    }
                    className="w-full h-[34px] pl-2 pr-5 rounded-lg border border-[#E6DFD5] bg-white font-mono tabular-nums text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#1E6B43]"
                  />
                  <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] font-mono font-semibold text-[#6E655F] pointer-events-none">
                    {value.wholesaleMarkupMode === "percent" ? "%" : "$"}
                  </span>
                </div>
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] font-semibold text-[#1E6B43] truncate">
                  Venta Mayorista ($)
                </span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={value.precioMayorista ?? ""}
                  onChange={(e) =>
                    handleDirectWholesalePriceChange(e.target.value)
                  }
                  placeholder="Opcional"
                  className="w-full h-[34px] px-2 rounded-lg border border-[#1E6B43]/40 bg-white text-right font-mono tabular-nums text-sm font-bold text-[#171412] focus:outline-none focus:border-[#1E6B43]"
                />
              </label>
            </div>

            <p className="text-[11px] font-mono tabular-nums truncate text-[#6E655F] leading-tight">
              {wholesaleMargin ? (
                <span
                  className={
                    wholesaleMargin.profit >= 0
                      ? "text-[#1E6B43]"
                      : "text-[#B91C1C]"
                  }
                >
                  Ganancia: {wholesaleMargin.profit >= 0 ? "+" : ""}
                  {formatARS(wholesaleMargin.profit)}
                  {value.costo && value.costo > 0
                    ? ` (${wholesaleMargin.pct >= 0 ? "+" : ""}${wholesaleMargin.pct}%)`
                    : ""}
                </span>
              ) : (
                "Disponible al elegir Mayorista en POS"
              )}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
          <Calculator className="w-3.5 h-3.5 text-[#7A1C2E]" />
          <span>{title}</span>
        </span>
        <span className="text-[11px] text-[#6E655F]">
          Cálculo bidireccional: cargá Costo o Precio Minorista según el margen elegido
        </span>
      </div>

      {/* Cost Input + Optional Suggested Winery Price */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="rounded-lg border border-[#E6DFD5] bg-white p-3 flex flex-col gap-2">
          <div className="min-w-0">
            <label
              htmlFor="article-cost-input"
              className="text-xs font-semibold text-[#171412] block"
            >
              Precio de costo ($ ARS)
            </label>
            <p className="text-[11px] text-[#6E655F]">
              Calcula Minorista y Mayorista, o se deduce al editar Venta Minorista.
            </p>
          </div>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-[#6E655F]">
              $
            </span>
            <input
              id="article-cost-input"
              type="number"
              min={0}
              step="any"
              value={value.costo ?? ""}
              onChange={(e) => handleCostChange(e.target.value)}
              placeholder="Ej. 10000"
              className="w-full min-h-[40px] pl-7 pr-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-right font-mono tabular-nums text-sm font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
            />
          </div>
        </div>

        <div className="rounded-lg border border-[#E6DFD5] bg-white p-3 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="article-suggested-price-input"
              className="text-xs font-semibold text-[#171412] block"
            >
              Precio sugerido por bodega (opcional)
            </label>
            {value.precioSugeridoBodega !== null &&
              value.precioSugeridoBodega !== undefined && (
                <button
                  type="button"
                  onClick={applySuggestedToRetail}
                  className="text-[11px] font-semibold text-[#7A1C2E] hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Usar en Minorista</span>
                </button>
              )}
          </div>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-[#6E655F]">
              $
            </span>
            <input
              id="article-suggested-price-input"
              type="number"
              min={0}
              step={1}
              value={value.precioSugeridoBodega ?? ""}
              onChange={(e) => handleSuggestedPriceChange(e.target.value)}
              placeholder="Referencia lista PDF / bodega"
              className="w-full min-h-[40px] pl-7 pr-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-right font-mono tabular-nums text-sm font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
            />
          </div>
        </div>
      </div>

      {/* Retail & Wholesale Panels */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* MINORISTA */}
        <div className="rounded-lg border border-[#E6DFD5] bg-white p-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-[#7A1C2E]" />
              <span>Precio Minorista</span>
            </span>

            <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-[#F2EEE8] rounded-md shrink-0">
              <button
                type="button"
                onClick={() => updateRetailRule("percent", value.markupValue)}
                className={`min-h-[26px] px-2 rounded text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                  value.markupMode === "percent"
                    ? "bg-white text-[#7A1C2E] shadow-2xs"
                    : "text-[#6E655F] hover:text-[#171412]"
                }`}
              >
                <Percent className="w-3 h-3" />
                <span>%</span>
              </button>
              <button
                type="button"
                onClick={() => updateRetailRule("fixed", value.markupValue)}
                className={`min-h-[26px] px-2 rounded text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                  value.markupMode === "fixed"
                    ? "bg-white text-[#7A1C2E] shadow-2xs"
                    : "text-[#6E655F] hover:text-[#171412]"
                }`}
              >
                <DollarSign className="w-3 h-3" />
                <span>$ fijo</span>
              </button>
            </div>
          </div>

          {/* Presets */}
          <div className="flex flex-wrap gap-1">
            {(value.markupMode === "percent"
              ? RETAIL_PERCENT_PRESETS
              : RETAIL_FIXED_PRESETS
            ).map((preset) => {
              const active = value.markupValue === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => updateRetailRule(value.markupMode, preset)}
                  className={`min-h-[28px] px-2 rounded-md border text-[11px] font-mono font-semibold transition-colors ${
                    active
                      ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                      : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] hover:border-[#7A1C2E]/60"
                  }`}
                >
                  {value.markupMode === "percent"
                    ? `+${preset}%`
                    : `+$${preset.toLocaleString("es-AR")}`}
                </button>
              );
            })}
          </div>

          {/* Custom markup + final retail price */}
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-[#6E655F]">
                {value.markupMode === "percent"
                  ? "Margen (%)"
                  : "Suma fija ($)"}
              </span>
              <div className="relative">
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={value.markupValue ?? ""}
                  onChange={(e) =>
                    updateRetailRule(
                      value.markupMode,
                      parseNumericInput(e.target.value, true)
                    )
                  }
                  placeholder={value.markupMode === "percent" ? "Ej. 50" : "Ej. 1500"}
                  className="w-full min-h-[38px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                />
              </div>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-[#7A1C2E]">
                Venta Minorista ($)
              </span>
              <input
                type="number"
                min={0}
                step={1}
                value={value.precio ?? ""}
                onChange={(e) => handleDirectRetailPriceChange(e.target.value)}
                placeholder="Ej. 18500"
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-[#7A1C2E]/40 bg-white text-right font-mono tabular-nums text-sm font-bold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
            </label>
          </div>

          <p className="text-[11px] text-[#6E655F] font-mono tabular-nums">
            {retailMargin ? (
              <span
                className={
                  retailMargin.profit >= 0 ? "text-[#1E6B43]" : "text-[#B91C1C]"
                }
              >
                Ganancia: {retailMargin.profit >= 0 ? "+" : ""}
                {formatARS(retailMargin.profit)}
                {value.costo && value.costo > 0
                  ? ` (${retailMargin.pct >= 0 ? "+" : ""}${retailMargin.pct}%)`
                  : ""}
              </span>
            ) : value.markupValue !== null && value.costo === null ? (
              "Cargá el costo arriba para calcular automático o escribí el precio."
            ) : (
              "Precio al público por defecto en Caja POS y Catálogo."
            )}
          </p>
        </div>

        {/* MAYORISTA */}
        <div className="rounded-lg border border-[#E6DFD5] bg-white p-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-[#1E6B43]" />
              <span>Precio Mayorista</span>
            </span>

            <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-[#F2EEE8] rounded-md shrink-0">
              <button
                type="button"
                onClick={() =>
                  updateWholesaleRule("percent", value.wholesaleMarkupValue)
                }
                className={`min-h-[26px] px-2 rounded text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                  value.wholesaleMarkupMode === "percent"
                    ? "bg-white text-[#1E6B43] shadow-2xs"
                    : "text-[#6E655F] hover:text-[#171412]"
                }`}
              >
                <Percent className="w-3 h-3" />
                <span>%</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  updateWholesaleRule("fixed", value.wholesaleMarkupValue)
                }
                className={`min-h-[26px] px-2 rounded text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                  value.wholesaleMarkupMode === "fixed"
                    ? "bg-white text-[#1E6B43] shadow-2xs"
                    : "text-[#6E655F] hover:text-[#171412]"
                }`}
              >
                <DollarSign className="w-3 h-3" />
                <span>$ fijo</span>
              </button>
            </div>
          </div>

          {/* Presets */}
          <div className="flex flex-wrap gap-1">
            {(value.wholesaleMarkupMode === "percent"
              ? WHOLESALE_PERCENT_PRESETS
              : WHOLESALE_FIXED_PRESETS
            ).map((preset) => {
              const active = value.wholesaleMarkupValue === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() =>
                    updateWholesaleRule(value.wholesaleMarkupMode, preset)
                  }
                  className={`min-h-[28px] px-2 rounded-md border text-[11px] font-mono font-semibold transition-colors ${
                    active
                      ? "border-[#1E6B43] bg-[#1E6B43] text-white"
                      : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] hover:border-[#1E6B43]/60"
                  }`}
                >
                  {value.wholesaleMarkupMode === "percent"
                    ? `+${preset}%`
                    : `+$${preset.toLocaleString("es-AR")}`}
                </button>
              );
            })}
          </div>

          {/* Custom markup + final wholesale price */}
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-[#6E655F]">
                {value.wholesaleMarkupMode === "percent"
                  ? "Margen (%)"
                  : "Suma fija ($)"}
              </span>
              <input
                type="number"
                min={0}
                step="any"
                value={value.wholesaleMarkupValue ?? ""}
                onChange={(e) =>
                  updateWholesaleRule(
                    value.wholesaleMarkupMode,
                    parseNumericInput(e.target.value, true)
                  )
                }
                placeholder={
                  value.wholesaleMarkupMode === "percent" ? "Ej. 30" : "Ej. 1000"
                }
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#1E6B43] focus:bg-white"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-[#1E6B43]">
                Venta Mayorista ($)
              </span>
              <input
                type="number"
                min={0}
                step={1}
                value={value.precioMayorista ?? ""}
                onChange={(e) => handleDirectWholesalePriceChange(e.target.value)}
                placeholder="Opcional"
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-[#1E6B43]/40 bg-white text-right font-mono tabular-nums text-sm font-bold text-[#171412] focus:outline-none focus:border-[#1E6B43]"
              />
            </label>
          </div>

          <p className="text-[11px] text-[#6E655F] font-mono tabular-nums">
            {wholesaleMargin ? (
              <span
                className={
                  wholesaleMargin.profit >= 0
                    ? "text-[#1E6B43]"
                    : "text-[#B91C1C]"
                }
              >
                Ganancia: {wholesaleMargin.profit >= 0 ? "+" : ""}
                {formatARS(wholesaleMargin.profit)}
                {value.costo && value.costo > 0
                  ? ` (${wholesaleMargin.pct >= 0 ? "+" : ""}${wholesaleMargin.pct}%)`
                  : ""}
              </span>
            ) : (
              "Disponible con 1 clic en Caja POS al elegir modo Mayorista."
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
