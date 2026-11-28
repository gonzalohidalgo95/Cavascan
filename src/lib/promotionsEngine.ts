import type {
  PromotionComboComponent,
  PromotionRule,
  PromotionTier,
  PromotionType,
  PublicCatalogPromotion,
} from "../types/promotions";
import {
  computePosItemLineTotals,
  type OrderComboComponent,
  type PosItemDiscountType,
  type WineVariant,
} from "../types/wine";

export function normalizeWineryKey(raw: string | null | undefined): string {
  return (raw || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

export function normalizeCategoryKey(raw: string | null | undefined): string {
  return normalizeWineryKey(raw);
}

export function getTodayPromoIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isPromotionActiveNow(
  promo: PromotionRule | PublicCatalogPromotion,
  channel: "pos" | "catalog",
  todayIso = getTodayPromoIsoDate()
): boolean {
  if (!promo.active) return false;
  if ("published" in promo && promo.published === false) return false;
  if (channel === "pos" && "applyInPos" in promo && !promo.applyInPos) return false;
  if (channel === "catalog" && "applyInCatalog" in promo && !promo.applyInCatalog) return false;
  const startsAt = (promo.startsAt || "").trim();
  const endsAt = (promo.endsAt || "").trim();
  if (startsAt && todayIso < startsAt) return false;
  if (endsAt && todayIso > endsAt) return false;
  if (promo.type === "combo") {
    return (
      Array.isArray(promo.comboComponents) &&
      promo.comboComponents.length > 0 &&
      Number.isFinite(promo.comboPrice) &&
      promo.comboPrice >= 0
    );
  }
  return Array.isArray(promo.tiers) && promo.tiers.length > 0;
}

export interface PromoStockEntry {
  nombre?: string;
  stock: number | null;
  outOfStock?: boolean;
  variants?: WineVariant[];
}

export interface ComboStockAvailability {
  availableCombos: number;
  outOfStock: boolean;
  missingComponent: boolean;
  limitingComponentName?: string;
}

export function getComboStockAvailability(
  components: PromotionComboComponent[],
  stockMap: Map<string, PromoStockEntry>
): ComboStockAvailability {
  if (!components || components.length === 0) {
    return { availableCombos: 0, outOfStock: true, missingComponent: true };
  }
  const qtyByWineId = new Map<string, { qty: number; label: string; variantIds: Set<string> }>();
  for (const comp of components) {
    if (!comp.wineId) {
      return { availableCombos: 0, outOfStock: true, missingComponent: true };
    }
    const prev = qtyByWineId.get(comp.wineId);
    const variantIds = prev?.variantIds ?? new Set<string>();
    if (comp.variantId) variantIds.add(comp.variantId);
    qtyByWineId.set(comp.wineId, {
      qty: (prev?.qty ?? 0) + Math.max(1, Math.round(Number(comp.qty) || 1)),
      label: prev?.label || comp.nombre || "Producto",
      variantIds,
    });
  }

  let minCombos = Number.POSITIVE_INFINITY;
  let limitingName: string | undefined;

  for (const [wineId, req] of qtyByWineId.entries()) {
    const entry = stockMap.get(wineId);
    if (!entry) {
      return {
        availableCombos: 0,
        outOfStock: true,
        missingComponent: true,
        limitingComponentName: req.label,
      };
    }
    if (entry.outOfStock) {
      return {
        availableCombos: 0,
        outOfStock: true,
        missingComponent: false,
        limitingComponentName: entry.nombre || req.label,
      };
    }
    if (req.variantIds.size > 0 && Array.isArray(entry.variants)) {
      for (const vid of req.variantIds) {
        const v = entry.variants.find((item) => item.id === vid);
        if (v && v.outOfStock) {
          return {
            availableCombos: 0,
            outOfStock: true,
            missingComponent: false,
            limitingComponentName: `${entry.nombre || req.label} (${v.label})`,
          };
        }
      }
    }
    if (typeof entry.stock === "number" && Number.isFinite(entry.stock)) {
      const safeStock = Math.max(0, Math.round(entry.stock));
      const possible = Math.floor(safeStock / req.qty);
      if (possible < minCombos) {
        minCombos = possible;
        limitingName = entry.nombre || req.label;
      }
    }
  }

  const resolved = Number.isFinite(minCombos) ? Math.max(0, minCombos) : 9999;
  return {
    availableCombos: resolved,
    outOfStock: resolved <= 0,
    missingComponent: false,
    ...(limitingName ? { limitingComponentName: limitingName } : {}),
  };
}

export function computeCartComponentConsumption(
  lines: Array<{
    wineId: string;
    qty: number;
    comboComponents?: OrderComboComponent[];
  }>
): Map<string, number> {
  const consumption = new Map<string, number>();
  for (const line of lines) {
    const qty = Math.max(0, Math.round(Number(line.qty) || 0));
    if (qty <= 0) continue;
    if (Array.isArray(line.comboComponents) && line.comboComponents.length > 0) {
      for (const comp of line.comboComponents) {
        if (!comp.wineId) continue;
        const unitQty = Math.max(1, Math.round(Number(comp.qty) || 1)) * qty;
        consumption.set(comp.wineId, (consumption.get(comp.wineId) ?? 0) + unitQty);
      }
    } else if (line.wineId) {
      consumption.set(line.wineId, (consumption.get(line.wineId) ?? 0) + qty);
    }
  }
  return consumption;
}

export function getRemainingMaxCombosForCart(
  components: PromotionComboComponent[],
  stockMap: Map<string, PromoStockEntry>,
  currentConsumption: Map<string, number>
): { maxAddable: number; limitingName?: string } {
  const remainingMap = new Map<string, PromoStockEntry>();
  for (const [wineId, entry] of stockMap.entries()) {
    const used = currentConsumption.get(wineId) ?? 0;
    const remStock =
      typeof entry.stock === "number" && Number.isFinite(entry.stock)
        ? Math.max(0, Math.round(entry.stock) - used)
        : null;
    remainingMap.set(wineId, {
      ...entry,
      stock: remStock,
      outOfStock: Boolean(entry.outOfStock) || remStock === 0,
    });
  }
  const avail = getComboStockAvailability(components, remainingMap);
  return {
    maxAddable: avail.availableCombos,
    limitingName: avail.limitingComponentName,
  };
}

export function formatPromoTierSummary(tiers: PromotionTier[]): string {
  if (!Array.isArray(tiers) || tiers.length === 0) return "";
  const sorted = [...tiers].sort((a, b) => a.minQty - b.minQty);
  return sorted
    .map((t) => {
      if (t.benefitMode === "fixed_unit_price") {
        return `${t.minQty}+ u. $${Math.round(t.value).toLocaleString("es-AR")} c/u`;
      }
      return `${t.minQty}+ u. ${t.value}% OFF`;
    })
    .join(" · ");
}

export function formatPromoRuleShortLabel(
  promo: PromotionRule | PublicCatalogPromotion
): string {
  if (promo.type === "combo") {
    return `Combo $${Math.round(promo.comboPrice).toLocaleString("es-AR")}`;
  }
  const tierTxt = formatPromoTierSummary(promo.tiers);
  if (promo.type === "winery_qty") {
    return tierTxt ? `Bodega mixta · ${tierTxt}` : "Escala mixta Bodega";
  }
  if (promo.type === "category_qty") {
    return tierTxt ? `Escala mixta · ${tierTxt}` : "Escala mixta";
  }
  return tierTxt || "Promo Cantidad";
}

export function doesCategoryMixPromoMatchWine(
  promo: PromotionRule | PublicCatalogPromotion,
  wine: { id: string; bodega: string; tipo?: string }
): boolean {
  const wineryKey = normalizeWineryKey(wine.bodega);
  const categoryKey = normalizeCategoryKey(wine.tipo);
  if (promo.targetWineIds.includes(wine.id)) return true;
  if (
    wineryKey &&
    promo.targetWineries.some((w) => normalizeWineryKey(w) === wineryKey)
  ) {
    return true;
  }
  if (
    categoryKey &&
    (promo.targetCategories ?? []).some(
      (c) => normalizeCategoryKey(c) === categoryKey
    )
  ) {
    return true;
  }
  return false;
}

export function getPromotionsAffectingWine(
  promotions: Array<PromotionRule | PublicCatalogPromotion>,
  wine: { id: string; bodega: string; tipo?: string },
  channel: "pos" | "catalog"
): Array<PromotionRule | PublicCatalogPromotion> {
  const wineryKey = normalizeWineryKey(wine.bodega);
  return promotions.filter((p) => {
    if (!isPromotionActiveNow(p, channel)) return false;
    if (p.type === "combo") {
      return p.comboComponents.some((c) => c.wineId === wine.id);
    }
    if (p.type === "product_qty") {
      return p.targetWineIds.includes(wine.id);
    }
    if (p.type === "winery_qty") {
      return Boolean(wineryKey) && p.targetWineries.some((w) => normalizeWineryKey(w) === wineryKey);
    }
    if (p.type === "category_qty") {
      return doesCategoryMixPromoMatchWine(p, wine);
    }
    return false;
  });
}

export interface PromoInputCartLine {
  key: string;
  wineId: string;
  variantId: string;
  nombre: string;
  variantLabel: string;
  bodega: string;
  tipo?: string;
  codigoBarra: string;
  unitPrice: number;
  qty: number;
  imageUrl?: string;
  stockAvailable?: number | null;
  skipStockDecrement?: boolean;
  isBonus?: boolean;
  manualDiscountLocked?: boolean;
  discountType?: PosItemDiscountType;
  discountValue?: number;
  discountOpen?: boolean;
  explicitComboId?: string;
  comboComponents?: OrderComboComponent[];
}

export interface EvaluatedPromoCartLine {
  key: string;
  sourceKeys: string[];
  wineId: string;
  variantId: string;
  nombre: string;
  variantLabel: string;
  bodega: string;
  codigoBarra: string;
  qty: number;
  unitPrice: number;
  regularUnitPrice: number;
  discountType?: PosItemDiscountType;
  discountValue?: number;
  discountAmount: number;
  lineTotal: number;
  imageUrl?: string;
  stockAvailable?: number | null;
  skipStockDecrement?: boolean;
  isBonus?: boolean;
  manualDiscountLocked?: boolean;
  discountOpen?: boolean;
  isCombo: boolean;
  isAutoCombo?: boolean;
  promoId?: string;
  promoName?: string;
  promoType?: PromotionType;
  comboComponents?: OrderComboComponent[];
}

export interface AppliedPromoSummary {
  promoId: string;
  promoName: string;
  promoType: PromotionType;
  count: number;
  savings: number;
}

export interface CartPromotionEvaluation {
  lines: EvaluatedPromoCartLine[];
  totalGross: number;
  totalPromoSavings: number;
  totalNet: number;
  appliedPromos: AppliedPromoSummary[];
  componentStockRequired: Map<string, number>;
}

interface UnitToken {
  idx: number;
  sourceKey: string;
  wineId: string;
  variantId: string;
  nombre: string;
  variantLabel: string;
  bodega: string;
  wineryKey: string;
  categoryKey: string;
  codigoBarra: string;
  unitPrice: number;
  imageUrl?: string;
  stockAvailable?: number | null;
  skipStockDecrement?: boolean;
}

function getBestQualifyingTier(
  tiers: PromotionTier[],
  qty: number,
  unitPrice: number
): { tier: PromotionTier; discountPerUnit: number } | null {
  if (qty <= 0 || unitPrice <= 0) return null;
  let bestTier: PromotionTier | null = null;
  let bestDiscountPerUnit = 0;

  for (const tier of tiers) {
    if (qty < tier.minQty) continue;
    let dpu = 0;
    if (tier.benefitMode === "percent") {
      const pct = Math.min(100, Math.max(0, Number(tier.value) || 0));
      dpu = (unitPrice * pct) / 100;
    } else {
      const fixedUnit = Math.max(0, Number(tier.value) || 0);
      dpu = Math.max(0, unitPrice - fixedUnit);
    }
    if (dpu > bestDiscountPerUnit) {
      bestDiscountPerUnit = dpu;
      bestTier = tier;
    }
  }

  return bestTier && bestDiscountPerUnit > 0
    ? { tier: bestTier, discountPerUnit: bestDiscountPerUnit }
    : null;
}

interface IndividualTokenAssignment {
  promoId?: string;
  promoName?: string;
  promoType?: "product_qty" | "winery_qty" | "category_qty";
  benefitMode?: PromotionTier["benefitMode"];
  benefitValue?: number;
  discountAmount: number;
}

interface IndividualEvalResult {
  totalDiscount: number;
  assignments: Map<number, IndividualTokenAssignment>;
}

function evalSharedPoolForPromo(
  promo: PromotionRule | PublicCatalogPromotion,
  poolTokens: UnitToken[]
): {
  total: number;
  perToken: number[];
  mode?: PromotionTier["benefitMode"];
  val?: number;
} {
  const qty = poolTokens.length;
  if (qty === 0) {
    return { total: 0, perToken: [] };
  }
  const per: number[] = [];
  let tot = 0;
  let tierHit: PromotionTier | null = null;
  for (const tok of poolTokens) {
    const res = getBestQualifyingTier(promo.tiers, qty, tok.unitPrice);
    const d = res ? Math.round(res.discountPerUnit) : 0;
    per.push(d);
    tot += d;
    if (res && !tierHit) tierHit = res.tier;
  }
  return {
    total: tot,
    perToken: per,
    mode: tierHit?.benefitMode,
    val: tierHit?.value,
  };
}

function evaluateBestIndividualDiscounts(
  tokens: UnitToken[],
  productPromos: Array<PromotionRule | PublicCatalogPromotion>,
  wineryPromos: Array<PromotionRule | PublicCatalogPromotion>,
  categoryPromos: Array<PromotionRule | PublicCatalogPromotion>
): IndividualEvalResult {
  const assignments = new Map<number, IndividualTokenAssignment>();
  if (tokens.length === 0) return { totalDiscount: 0, assignments };

  const tokensByWine = new Map<string, UnitToken[]>();
  for (const t of tokens) {
    const arr = tokensByWine.get(t.wineId) ?? [];
    arr.push(t);
    tokensByWine.set(t.wineId, arr);
  }

  const bestProductRuleForWine = (
    wineId: string,
    wineTokens: UnitToken[]
  ): {
    promo?: PromotionRule | PublicCatalogPromotion;
    totalDiscount: number;
    perTokenDiscount: number[];
    benefitMode?: PromotionTier["benefitMode"];
    benefitValue?: number;
  } => {
    const qty = wineTokens.length;
    let bestPromo: PromotionRule | PublicCatalogPromotion | undefined;
    let bestTotal = 0;
    let bestPerToken = wineTokens.map(() => 0);
    let bestMode: PromotionTier["benefitMode"] | undefined;
    let bestVal: number | undefined;

    for (const promo of productPromos) {
      if (!promo.targetWineIds.includes(wineId)) continue;
      const candidatePerToken: number[] = [];
      let total = 0;
      let chosenTier: PromotionTier | null = null;
      for (const tok of wineTokens) {
        const res = getBestQualifyingTier(promo.tiers, qty, tok.unitPrice);
        const d = res ? Math.round(res.discountPerUnit) : 0;
        candidatePerToken.push(d);
        total += d;
        if (res && !chosenTier) chosenTier = res.tier;
      }
      if (total > bestTotal && chosenTier) {
        bestTotal = total;
        bestPromo = promo;
        bestPerToken = candidatePerToken;
        bestMode = chosenTier.benefitMode;
        bestVal = chosenTier.value;
      }
    }
    return {
      promo: bestPromo,
      totalDiscount: bestTotal,
      perTokenDiscount: bestPerToken,
      benefitMode: bestMode,
      benefitValue: bestVal,
    };
  };

  const sharedPromos = [...wineryPromos, ...categoryPromos];
  const sharedPromoById = new Map<string, PromotionRule | PublicCatalogPromotion>();
  for (const sp of sharedPromos) sharedPromoById.set(sp.id, sp);

  const distinctWineIds = Array.from(tokensByWine.keys());
  const wineProductEvals = new Map<string, ReturnType<typeof bestProductRuleForWine>>();
  const matchingSharedIdsByWine = new Map<string, string[]>();

  for (const wid of distinctWineIds) {
    const wTokens = tokensByWine.get(wid) ?? [];
    wineProductEvals.set(wid, bestProductRuleForWine(wid, wTokens));
    const sample = wTokens[0];
    const matchedIds: string[] = [];
    if (sample) {
      for (const wp of wineryPromos) {
        if (
          sample.wineryKey &&
          wp.targetWineries.some((w) => normalizeWineryKey(w) === sample.wineryKey)
        ) {
          matchedIds.push(wp.id);
        }
      }
      for (const cp of categoryPromos) {
        const matchesWine = cp.targetWineIds.includes(wid);
        const matchesWinery =
          Boolean(sample.wineryKey) &&
          cp.targetWineries.some((w) => normalizeWineryKey(w) === sample.wineryKey);
        const matchesCategory =
          Boolean(sample.categoryKey) &&
          (cp.targetCategories ?? []).some(
            (c) => normalizeCategoryKey(c) === sample.categoryKey
          );
        if ((matchesWine || matchesWinery || matchesCategory) && !matchedIds.includes(cp.id)) {
          matchedIds.push(cp.id);
        }
      }
    }
    matchingSharedIdsByWine.set(wid, matchedIds);
  }

  // Group wines into connected components that share at least one winery/category promo
  const visited = new Set<string>();
  let totalDiscount = 0;

  for (const startWid of distinctWineIds) {
    if (visited.has(startWid)) continue;
    const compWines: string[] = [];
    const queue: string[] = [startWid];
    visited.add(startWid);

    while (queue.length > 0) {
      const curr = queue.shift()!;
      compWines.push(curr);
      const currPromos = matchingSharedIdsByWine.get(curr) ?? [];
      if (currPromos.length === 0) continue;
      for (const other of distinctWineIds) {
        if (visited.has(other)) continue;
        const otherPromos = matchingSharedIdsByWine.get(other) ?? [];
        if (otherPromos.some((pid) => currPromos.includes(pid))) {
          visited.add(other);
          queue.push(other);
        }
      }
    }

    const compSharedIds = Array.from(
      new Set(compWines.flatMap((wid) => matchingSharedIdsByWine.get(wid) ?? []))
    );

    // Fast path: no shared winery/category promos for this component
    if (compSharedIds.length === 0) {
      for (const wid of compWines) {
        const wTokens = tokensByWine.get(wid) ?? [];
        const ev = wineProductEvals.get(wid)!;
        if (ev.promo && ev.totalDiscount > 0) {
          totalDiscount += ev.totalDiscount;
          wTokens.forEach((tok, idx) => {
            assignments.set(tok.idx, {
              promoId: ev.promo!.id,
              promoName: ev.promo!.name,
              promoType: "product_qty",
              benefitMode: ev.benefitMode,
              benefitValue: ev.benefitValue,
              discountAmount: ev.perTokenDiscount[idx] ?? 0,
            });
          });
        }
      }
      continue;
    }

    // Choice per wine: null = product_qty (or none), or a shared promoId
    const optionsPerWine: Array<Array<string | null>> = compWines.map((wid) => [
      null,
      ...(matchingSharedIdsByWine.get(wid) ?? []),
    ]);

    const scoreChoices = (choices: Array<string | null>): number => {
      let sum = 0;
      const pools = new Map<string, UnitToken[]>();
      for (let i = 0; i < compWines.length; i++) {
        const wid = compWines[i];
        const chosenId = choices[i];
        if (!chosenId) {
          sum += wineProductEvals.get(wid)?.totalDiscount ?? 0;
        } else {
          const arr = pools.get(chosenId) ?? [];
          arr.push(...(tokensByWine.get(wid) ?? []));
          pools.set(chosenId, arr);
        }
      }
      for (const [pid, poolTokens] of pools.entries()) {
        const promo = sharedPromoById.get(pid);
        if (!promo) continue;
        sum += evalSharedPoolForPromo(promo, poolTokens).total;
      }
      return sum;
    };

    let searchSpace = 1;
    for (const opts of optionsPerWine) {
      searchSpace *= opts.length;
      if (searchSpace > 4096) break;
    }

    let bestChoices: Array<string | null> = compWines.map(() => null);
    let bestScore = -1;

    if (searchSpace <= 4096) {
      const current: Array<string | null> = new Array(compWines.length).fill(null);
      const dfs = (depth: number) => {
        if (depth === compWines.length) {
          const s = scoreChoices(current);
          if (s > bestScore) {
            bestScore = s;
            bestChoices = [...current];
          }
          return;
        }
        for (const opt of optionsPerWine[depth]) {
          current[depth] = opt;
          dfs(depth + 1);
        }
      };
      dfs(0);
    } else {
      // Heuristic comparison for very large carts (>4096 combinations):
      // Compare pure product_qty, pure single shared promo, and greedy local search
      const candidates: Array<Array<string | null>> = [
        compWines.map(() => null),
        ...compSharedIds.map((pid) =>
          compWines.map((wid) =>
            (matchingSharedIdsByWine.get(wid) ?? []).includes(pid) ? pid : null
          )
        ),
      ];
      for (const cand of candidates) {
        const s = scoreChoices(cand);
        if (s > bestScore) {
          bestScore = s;
          bestChoices = cand;
        }
      }
      let improved = true;
      while (improved) {
        improved = false;
        for (let i = 0; i < compWines.length; i++) {
          for (const opt of optionsPerWine[i]) {
            if (bestChoices[i] === opt) continue;
            const trial = [...bestChoices];
            trial[i] = opt;
            const s = scoreChoices(trial);
            if (s > bestScore) {
              bestScore = s;
              bestChoices = trial;
              improved = true;
            }
          }
        }
      }
    }

    // Apply winning choices for this component
    const winningPools = new Map<string, UnitToken[]>();
    for (let i = 0; i < compWines.length; i++) {
      const wid = compWines[i];
      const chosenId = bestChoices[i];
      const wTokens = tokensByWine.get(wid) ?? [];
      if (!chosenId) {
        const ev = wineProductEvals.get(wid)!;
        if (ev.promo && ev.totalDiscount > 0) {
          totalDiscount += ev.totalDiscount;
          wTokens.forEach((tok, idx) => {
            assignments.set(tok.idx, {
              promoId: ev.promo!.id,
              promoName: ev.promo!.name,
              promoType: "product_qty",
              benefitMode: ev.benefitMode,
              benefitValue: ev.benefitValue,
              discountAmount: ev.perTokenDiscount[idx] ?? 0,
            });
          });
        }
      } else {
        const arr = winningPools.get(chosenId) ?? [];
        arr.push(...wTokens);
        winningPools.set(chosenId, arr);
      }
    }

    for (const [pid, poolTokens] of winningPools.entries()) {
      const promo = sharedPromoById.get(pid);
      if (!promo) continue;
      const ev = evalSharedPoolForPromo(promo, poolTokens);
      if (ev.total > 0) {
        totalDiscount += ev.total;
        const pType: "winery_qty" | "category_qty" =
          promo.type === "category_qty" ? "category_qty" : "winery_qty";
        poolTokens.forEach((tok, idx) => {
          assignments.set(tok.idx, {
            promoId: promo.id,
            promoName: promo.name,
            promoType: pType,
            benefitMode: ev.mode,
            benefitValue: ev.val,
            discountAmount: ev.perToken[idx] ?? 0,
          });
        });
      }
    }
  }

  return { totalDiscount, assignments };
}

function tryConsumeComboFromPool(
  pool: UnitToken[],
  combo: PromotionRule | PublicCatalogPromotion
): { consumed: UnitToken[]; remaining: UnitToken[] } | null {
  const usedIndices = new Set<number>();
  const consumed: UnitToken[] = [];

  for (const comp of combo.comboComponents) {
    const needed = Math.max(1, Math.round(Number(comp.qty) || 1));
    let found = 0;
    for (const tok of pool) {
      if (usedIndices.has(tok.idx)) continue;
      if (tok.wineId !== comp.wineId) continue;
      if (comp.variantId && tok.variantId !== comp.variantId) continue;
      usedIndices.add(tok.idx);
      consumed.push(tok);
      found += 1;
      if (found === needed) break;
    }
    if (found < needed) {
      return null;
    }
  }

  const remaining = pool.filter((t) => !usedIndices.has(t.idx));
  return { consumed, remaining };
}

export function evaluateCartPromotions(input: {
  lines: PromoInputCartLine[];
  promotions: Array<PromotionRule | PublicCatalogPromotion>;
  channel: "pos" | "catalog";
  unitPriceLookup?: Map<string, number>;
}): CartPromotionEvaluation {
  const { lines, promotions, channel, unitPriceLookup } = input;
  const activePromos = promotions.filter((p) => isPromotionActiveNow(p, channel));
  const comboPromos = activePromos.filter((p) => p.type === "combo");
  const productPromos = activePromos.filter((p) => p.type === "product_qty");
  const wineryPromos = activePromos.filter((p) => p.type === "winery_qty");
  const categoryPromos = activePromos.filter((p) => p.type === "category_qty");

  const evaluatedLines: EvaluatedPromoCartLine[] = [];
  const rawTokens: UnitToken[] = [];
  let tokenCounter = 0;

  const lookupRegularComponentPrice = (comp: OrderComboComponent): number => {
    if (!unitPriceLookup) return 0;
    if (comp.variantId) {
      const varPrice = unitPriceLookup.get(`${comp.wineId}::${comp.variantId}`);
      if (varPrice !== undefined) return varPrice;
    }
    return unitPriceLookup.get(comp.wineId) ?? 0;
  };

  for (const line of lines) {
    const safeQty = Math.max(1, Math.round(Number(line.qty) || 1));
    const isExplicitCombo =
      Boolean(line.explicitComboId) ||
      (Array.isArray(line.comboComponents) && line.comboComponents.length > 0);

    if (isExplicitCombo) {
      const comps = line.comboComponents ?? [];
      const unitComboPrice = Math.max(0, Math.round(Number(line.unitPrice) || 0));
      const regularOneCombo = comps.reduce(
        (acc, c) => acc + lookupRegularComponentPrice(c) * Math.max(1, c.qty),
        0
      );
      const calc = computePosItemLineTotals(
        safeQty,
        unitComboPrice,
        line.manualDiscountLocked ? line.discountType : undefined,
        line.manualDiscountLocked ? line.discountValue : undefined
      );
      const explicitComboSavings =
        regularOneCombo > unitComboPrice
          ? (regularOneCombo - unitComboPrice) * safeQty
          : 0;
      const matchingPromo = comboPromos.find((p) => p.id === line.explicitComboId);

      evaluatedLines.push({
        key: line.key,
        sourceKeys: [line.key],
        wineId: line.wineId || matchingPromo?.id || line.explicitComboId || line.key,
        variantId: line.variantId || "",
        nombre: line.nombre,
        variantLabel: line.variantLabel,
        bodega: line.bodega,
        codigoBarra: line.codigoBarra,
        qty: safeQty,
        unitPrice: unitComboPrice,
        regularUnitPrice: regularOneCombo > unitComboPrice ? regularOneCombo : unitComboPrice,
        ...(line.manualDiscountLocked && calc.discountAmount > 0
          ? {
              discountType: line.discountType,
              discountValue: calc.normalizedValue,
              discountAmount: calc.discountAmount,
            }
          : {
              discountAmount: explicitComboSavings,
            }),
        lineTotal: calc.netTotal,
        imageUrl: line.imageUrl,
        stockAvailable: line.stockAvailable ?? null,
        skipStockDecrement: line.skipStockDecrement,
        isBonus: line.isBonus,
        manualDiscountLocked: line.manualDiscountLocked,
        discountOpen: line.discountOpen,
        isCombo: true,
        isAutoCombo: false,
        promoId: line.explicitComboId || matchingPromo?.id,
        promoName: line.nombre,
        promoType: "combo",
        comboComponents: comps,
      });
      continue;
    }

    if (line.manualDiscountLocked) {
      const calc = computePosItemLineTotals(
        safeQty,
        line.unitPrice,
        line.discountType,
        line.discountValue
      );
      evaluatedLines.push({
        key: line.key,
        sourceKeys: [line.key],
        wineId: line.wineId,
        variantId: line.variantId,
        nombre: line.nombre,
        variantLabel: line.variantLabel,
        bodega: line.bodega,
        codigoBarra: line.codigoBarra,
        qty: safeQty,
        unitPrice: Math.max(0, Math.round(Number(line.unitPrice) || 0)),
        regularUnitPrice: Math.max(0, Math.round(Number(line.unitPrice) || 0)),
        ...(calc.discountAmount > 0
          ? {
              discountType: line.discountType,
              discountValue: calc.normalizedValue,
            }
          : {}),
        discountAmount: calc.discountAmount,
        lineTotal: calc.netTotal,
        imageUrl: line.imageUrl,
        stockAvailable: line.stockAvailable ?? null,
        skipStockDecrement: line.skipStockDecrement,
        isBonus: line.isBonus,
        manualDiscountLocked: true,
        discountOpen: line.discountOpen,
        isCombo: false,
      });
      continue;
    }

    // Expand loose items into unit tokens for auto-combo + product/winery/category optimization
    const wKey = normalizeWineryKey(line.bodega);
    const cKey = normalizeCategoryKey(line.tipo);
    for (let q = 0; q < safeQty; q++) {
      rawTokens.push({
        idx: tokenCounter++,
        sourceKey: line.key,
        wineId: line.wineId,
        variantId: line.variantId,
        nombre: line.nombre,
        variantLabel: line.variantLabel,
        bodega: line.bodega,
        wineryKey: wKey,
        categoryKey: cKey,
        codigoBarra: line.codigoBarra,
        unitPrice: Math.max(0, Math.round(Number(line.unitPrice) || 0)),
        imageUrl: line.imageUrl,
        stockAvailable: line.stockAvailable ?? null,
        skipStockDecrement: line.skipStockDecrement,
      });
    }
  }

  // Greedily form auto-combos whenever forming a combo yields strictly greater total savings
  // than keeping those units eligible for product/winery discounts
  let remainingPool = [...rawTokens];
  const autoCombosFormed: Array<{
    promo: PromotionRule | PublicCatalogPromotion;
    consumed: UnitToken[];
    regularSum: number;
    savings: number;
  }> = [];

  if (comboPromos.length > 0 && remainingPool.length > 0) {
    let keepChecking = true;
    while (keepChecking) {
      keepChecking = false;
      const baselineEval = evaluateBestIndividualDiscounts(
        remainingPool,
        productPromos,
        wineryPromos,
        categoryPromos
      );

      let bestCandidate: {
        promo: PromotionRule | PublicCatalogPromotion;
        consumed: UnitToken[];
        remaining: UnitToken[];
        regularSum: number;
        comboSavings: number;
        netGain: number;
      } | null = null;

      for (const combo of comboPromos) {
        const attempt = tryConsumeComboFromPool(remainingPool, combo);
        if (!attempt) continue;
        const regularSum = attempt.consumed.reduce((acc, t) => acc + t.unitPrice, 0);
        const comboSavings = regularSum - Math.round(combo.comboPrice);
        if (comboSavings <= 0) continue;

        const afterEval = evaluateBestIndividualDiscounts(
          attempt.remaining,
          productPromos,
          wineryPromos,
          categoryPromos
        );
        const totalWithCombo = comboSavings + afterEval.totalDiscount;
        const netGain = totalWithCombo - baselineEval.totalDiscount;

        if (netGain > 0 && (!bestCandidate || netGain > bestCandidate.netGain)) {
          bestCandidate = {
            promo: combo,
            consumed: attempt.consumed,
            remaining: attempt.remaining,
            regularSum,
            comboSavings,
            netGain,
          };
        }
      }

      if (bestCandidate) {
        autoCombosFormed.push({
          promo: bestCandidate.promo,
          consumed: bestCandidate.consumed,
          regularSum: bestCandidate.regularSum,
          savings: bestCandidate.comboSavings,
        });
        remainingPool = bestCandidate.remaining;
        keepChecking = true;
      }
    }
  }

  // Group auto-formed combos by promoId
  const autoComboByPromoId = new Map<
    string,
    {
      promo: PromotionRule | PublicCatalogPromotion;
      count: number;
      regularUnitSum: number;
      savingsTotal: number;
      sourceKeys: Set<string>;
      skipStockDecrement: boolean;
    }
  >();

  for (const fc of autoCombosFormed) {
    const prev = autoComboByPromoId.get(fc.promo.id);
    const sKeys = prev?.sourceKeys ?? new Set<string>();
    for (const t of fc.consumed) sKeys.add(t.sourceKey);
    autoComboByPromoId.set(fc.promo.id, {
      promo: fc.promo,
      count: (prev?.count ?? 0) + 1,
      regularUnitSum: fc.regularSum,
      savingsTotal: (prev?.savingsTotal ?? 0) + fc.savings,
      sourceKeys: sKeys,
      skipStockDecrement: fc.consumed.every((t) => Boolean(t.skipStockDecrement)),
    });
  }

  for (const grp of autoComboByPromoId.values()) {
    const comboPrice = Math.max(0, Math.round(Number(grp.promo.comboPrice) || 0));
    const comps: OrderComboComponent[] = grp.promo.comboComponents.map((c) => ({
      wineId: c.wineId,
      variantId: c.variantId,
      nombre: c.nombre,
      variantLabel: c.variantLabel,
      qty: c.qty,
    }));
    const compLabel = comps
      .map((c) => `${c.qty > 1 ? `${c.qty}x ` : ""}${c.nombre}`)
      .join(" + ");

    evaluatedLines.push({
      key: `auto_combo::${grp.promo.id}`,
      sourceKeys: Array.from(grp.sourceKeys),
      wineId: grp.promo.id,
      variantId: "",
      nombre: grp.promo.name,
      variantLabel: compLabel,
      bodega: "",
      codigoBarra: "comboBarcode" in grp.promo ? grp.promo.comboBarcode : "",
      qty: grp.count,
      unitPrice: comboPrice,
      regularUnitPrice: grp.regularUnitSum > comboPrice ? grp.regularUnitSum : comboPrice,
      discountAmount: Math.max(0, grp.savingsTotal),
      lineTotal: comboPrice * grp.count,
      imageUrl: grp.promo.imageDataUrl || grp.promo.imageUrl || undefined,
      stockAvailable: null,
      skipStockDecrement: grp.skipStockDecrement,
      manualDiscountLocked: false,
      isCombo: true,
      isAutoCombo: true,
      promoId: grp.promo.id,
      promoName: grp.promo.name,
      promoType: "combo",
      comboComponents: comps,
    });
  }

  // Evaluate best individual discounts on remaining loose tokens
  const individualEval = evaluateBestIndividualDiscounts(
    remainingPool,
    productPromos,
    wineryPromos,
    categoryPromos
  );

  // Re-aggregate remaining tokens by original sourceKey (preserving order from input `lines`)
  const tokensBySourceKey = new Map<string, UnitToken[]>();
  for (const tok of remainingPool) {
    const arr = tokensBySourceKey.get(tok.sourceKey) ?? [];
    arr.push(tok);
    tokensBySourceKey.set(tok.sourceKey, arr);
  }

  for (const origLine of lines) {
    const lineTokens = tokensBySourceKey.get(origLine.key);
    if (!lineTokens || lineTokens.length === 0) continue;

    const qty = lineTokens.length;
    const unitPrice = Math.max(0, Math.round(Number(origLine.unitPrice) || 0));
    const gross = unitPrice * qty;

    let discountSum = 0;
    let winningPromoId: string | undefined;
    let winningPromoName: string | undefined;
    let winningPromoType: "product_qty" | "winery_qty" | "category_qty" | undefined;
    let uniformPercent: number | undefined;
    let allPercentSame = true;

    for (const tok of lineTokens) {
      const assign = individualEval.assignments.get(tok.idx);
      if (!assign || assign.discountAmount <= 0) {
        allPercentSame = false;
        continue;
      }
      discountSum += assign.discountAmount;
      if (!winningPromoId) {
        winningPromoId = assign.promoId;
        winningPromoName = assign.promoName;
        winningPromoType = assign.promoType;
      }
      if (assign.benefitMode === "percent" && assign.benefitValue !== undefined) {
        if (uniformPercent === undefined) {
          uniformPercent = assign.benefitValue;
        } else if (uniformPercent !== assign.benefitValue) {
          allPercentSame = false;
        }
      } else {
        allPercentSame = false;
      }
    }

    discountSum = Math.min(gross, Math.max(0, Math.round(discountSum)));
    let discountType: PosItemDiscountType | undefined;
    let discountValue: number | undefined;
    let finalDiscountAmount = 0;
    let lineTotal = gross;

    if (discountSum > 0) {
      if (allPercentSame && uniformPercent !== undefined && uniformPercent > 0) {
        const calc = computePosItemLineTotals(qty, unitPrice, "percent", uniformPercent);
        discountType = "percent";
        discountValue = calc.normalizedValue;
        finalDiscountAmount = calc.discountAmount;
        lineTotal = calc.netTotal;
      } else {
        const calc = computePosItemLineTotals(qty, unitPrice, "amount", discountSum);
        discountType = "amount";
        discountValue = calc.normalizedValue;
        finalDiscountAmount = calc.discountAmount;
        lineTotal = calc.netTotal;
      }
    }

    evaluatedLines.push({
      key: origLine.key,
      sourceKeys: [origLine.key],
      wineId: origLine.wineId,
      variantId: origLine.variantId,
      nombre: origLine.nombre,
      variantLabel: origLine.variantLabel,
      bodega: origLine.bodega,
      codigoBarra: origLine.codigoBarra,
      qty,
      unitPrice,
      regularUnitPrice: unitPrice,
      ...(discountType ? { discountType, discountValue } : {}),
      discountAmount: finalDiscountAmount,
      lineTotal,
      imageUrl: origLine.imageUrl,
      stockAvailable: origLine.stockAvailable ?? null,
      skipStockDecrement: origLine.skipStockDecrement,
      manualDiscountLocked: false,
      discountOpen: origLine.discountOpen,
      isCombo: false,
      ...(winningPromoId
        ? {
            promoId: winningPromoId,
            promoName: winningPromoName,
            promoType: winningPromoType,
          }
        : {}),
    });
  }

  // Compute totals, applied promos summary, and physical component stock requirements
  let totalGross = 0;
  let totalPromoSavings = 0;
  let totalNet = 0;
  const appliedMap = new Map<string, AppliedPromoSummary>();
  const componentStockRequired = new Map<string, number>();

  for (const ev of evaluatedLines) {
    if (ev.isCombo) {
      const reg = ev.regularUnitPrice * ev.qty;
      const lineNet = ev.lineTotal;
      const lineSavings = Math.max(0, reg - lineNet);
      totalGross += Math.max(reg, lineNet);
      totalNet += lineNet;
      if (ev.promoId && ev.promoName && ev.promoType) {
        totalPromoSavings += lineSavings;
        const prev = appliedMap.get(ev.promoId);
        appliedMap.set(ev.promoId, {
          promoId: ev.promoId,
          promoName: ev.promoName,
          promoType: ev.promoType,
          count: (prev?.count ?? 0) + ev.qty,
          savings: (prev?.savings ?? 0) + lineSavings,
        });
      }
      for (const comp of ev.comboComponents ?? []) {
        if (!comp.wineId) continue;
        const needed = Math.max(1, Math.round(comp.qty)) * ev.qty;
        componentStockRequired.set(
          comp.wineId,
          (componentStockRequired.get(comp.wineId) ?? 0) + needed
        );
      }
    } else {
      const gross = ev.unitPrice * ev.qty;
      totalGross += gross;
      totalNet += ev.lineTotal;
      if (!ev.manualDiscountLocked && ev.promoId && ev.promoName && ev.promoType && ev.discountAmount > 0) {
        totalPromoSavings += ev.discountAmount;
        const prev = appliedMap.get(ev.promoId);
        appliedMap.set(ev.promoId, {
          promoId: ev.promoId,
          promoName: ev.promoName,
          promoType: ev.promoType,
          count: (prev?.count ?? 0) + ev.qty,
          savings: (prev?.savings ?? 0) + ev.discountAmount,
        });
      }
      if (ev.wineId) {
        componentStockRequired.set(
          ev.wineId,
          (componentStockRequired.get(ev.wineId) ?? 0) + ev.qty
        );
      }
    }
  }

  return {
    lines: evaluatedLines,
    totalGross,
    totalPromoSavings,
    totalNet,
    appliedPromos: Array.from(appliedMap.values()),
    componentStockRequired,
  };
}
