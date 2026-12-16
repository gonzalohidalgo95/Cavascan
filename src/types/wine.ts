export const WINE_CATEGORIES = [
  "Tinto",
  "Blanco",
  "Rosado",
  "Espumante",
  "Dulce",
  "Vermut",
  "Aperitivo",
  "Cerveza",
  "Whisky",
  "Gin",
  "Vodka",
  "Ron",
  "Tequila",
  "Cognac",
  "Licor",
  "Destilado",
  "Gaseosas",
  "Aguas",
  "Snacks",
  "Quesos",
  "Salames",
  "Galletitas",
  "Alfajores",
  "Chocolates",
  "Conservas",
  "Hielo",
  "Congelados",
  "Tabacos",
  "Filtros",
  "Papelillos",
  "Habanos",
  "Otro",
] as const;

export type BuiltinArticleCategory = (typeof WINE_CATEGORIES)[number];
export type WineCategory = string;

export const ARTICLE_CATEGORY_GROUPS: Array<{
  label: string;
  items: readonly BuiltinArticleCategory[];
}> = [
  {
    label: "Vinos y Espumantes",
    items: ["Tinto", "Blanco", "Rosado", "Espumante", "Dulce", "Vermut"],
  },
  {
    label: "Cervezas y Destilados",
    items: [
      "Cerveza",
      "Aperitivo",
      "Whisky",
      "Gin",
      "Vodka",
      "Ron",
      "Tequila",
      "Cognac",
      "Licor",
      "Destilado",
    ],
  },
  {
    label: "Bebidas sin alcohol y Hielo",
    items: ["Gaseosas", "Aguas", "Hielo"],
  },
  {
    label: "Almacén, Fiambrería y Kiosco",
    items: [
      "Snacks",
      "Quesos",
      "Salames",
      "Galletitas",
      "Alfajores",
      "Chocolates",
      "Conservas",
      "Congelados",
    ],
  },
  {
    label: "Tabaquería",
    items: ["Tabacos", "Filtros", "Papelillos", "Habanos"],
  },
  {
    label: "General",
    items: ["Otro"],
  },
];

const WINE_ONLY_CATEGORIES = new Set<string>([
  "Tinto",
  "Blanco",
  "Rosado",
  "Espumante",
  "Dulce",
  "Vermut",
]);

const SPIRITS_AND_BEER_CATEGORIES = new Set<string>([
  "Aperitivo",
  "Cerveza",
  "Whisky",
  "Gin",
  "Vodka",
  "Ron",
  "Tequila",
  "Cognac",
  "Licor",
  "Destilado",
]);

export interface CategoryFieldProfile {
  isWine: boolean;
  isSpiritOrBeer: boolean;
  showVarietal: boolean;
  showCosecha: boolean;
  showRegion: boolean;
  showStoreEnrich: boolean;
  showVariants: boolean;
  brandLabel: string;
  brandPlaceholder: string;
  varietalLabel: string;
  varietalPlaceholder: string;
  volumeLabel: string;
  volumePlaceholder: string;
  defaultVolume: string;
  namePlaceholder: string;
  notesPlaceholder: string;
  variantsSectionTitle: string;
  variantsSectionHint: string;
}

export function getCategoryFieldProfile(rawTipo: string): CategoryFieldProfile {
  const tipo = (rawTipo || "").trim();
  if (WINE_ONLY_CATEGORIES.has(tipo)) {
    return {
      isWine: true,
      isSpiritOrBeer: false,
      showVarietal: true,
      showCosecha: true,
      showRegion: true,
      showStoreEnrich: true,
      showVariants: true,
      brandLabel: "Bodega",
      brandPlaceholder: "Ej. Bodega Catena Zapata",
      varietalLabel: "Varietal / Cepa",
      varietalPlaceholder: "Ej. Malbec / Extra Brut",
      volumeLabel: "Volumen",
      volumePlaceholder: "750 ml",
      defaultVolume: "750 ml",
      namePlaceholder: "Ej. Catena Zapata Malbec Argentino",
      notesPlaceholder: "Notas de cata, ubicación en estantería o detalle comercial...",
      variantsSectionTitle: "Subproductos / Cepas (mismo precio o variantes)",
      variantsSectionHint:
        "Si este producto viene en otras cepas o variantes, agregalas acá para que aparezcan en el catálogo y POS.",
    };
  }
  if (SPIRITS_AND_BEER_CATEGORIES.has(tipo)) {
    return {
      isWine: false,
      isSpiritOrBeer: true,
      showVarietal: true,
      showCosecha: false,
      showRegion: false,
      showStoreEnrich: true,
      showVariants: true,
      brandLabel: "Marca",
      brandPlaceholder: "Ej. Patagonia, Beefeater, Branca...",
      varietalLabel: "Estilo / Variedad",
      varietalPlaceholder: "Ej. Amber Ale, London Dry, Single Malt...",
      volumeLabel: "Volumen / Envase",
      volumePlaceholder: tipo === "Cerveza" ? "Ej. 473 ml / 1 L" : "Ej. 700 ml / 750 ml",
      defaultVolume: tipo === "Cerveza" ? "473 ml" : "700 ml",
      namePlaceholder:
        tipo === "Cerveza"
          ? "Ej. Cerveza Patagonia Amber Lager 473 ml"
          : "Ej. Gin Beefeater London Dry 700 ml",
      notesPlaceholder: "Envase, grado alcohólico, promo o ubicación en góndola...",
      variantsSectionTitle: "Presentaciones / Sabores",
      variantsSectionHint:
        "Agregá estilos o tamaños distintos (ej. Lata 473 ml, Botella 710 ml, Pack x6) si aplica.",
    };
  }
  const lower = tipo.toLowerCase();
  let defaultVolume = "Unidad";
  let volumePlaceholder = "Ej. 150 g, 500 ml, Atado x20";
  let namePlaceholder = "Ej. Salame picado fino Paladini, Papas Lay's Clásicas...";
  let brandPlaceholder = "Ej. Paladini, Lay's, Coca-Cola, OCB, Milka...";
  if (lower === "gaseosas" || lower === "aguas") {
    defaultVolume = "500 ml";
    volumePlaceholder = "Ej. 500 ml, 1.5 L, 2.25 L";
    namePlaceholder = "Ej. Coca-Cola Sabor Original 1.5 L";
    brandPlaceholder = "Ej. Coca-Cola, Pepsi, Villavicencio...";
  } else if (lower === "salames" || lower === "quesos") {
    defaultVolume = "100 g";
    volumePlaceholder = "Ej. 150 g, Horma, Pieza, Feteado";
    namePlaceholder =
      lower === "salames"
        ? "Ej. Salamín Tandilero Picado Fino"
        : "Ej. Queso Provoleta Estacionado";
    brandPlaceholder = "Ej. Cagnoli, Paladini, La Serenísima...";
  } else if (lower === "hielo" || lower === "congelados") {
    defaultVolume = "2 kg";
    volumePlaceholder = "Ej. Bolsa 2 kg, Bolsa 4 kg, Caja";
    namePlaceholder = "Ej. Bolsa de Hielo Rolito 4 kg";
    brandPlaceholder = "Ej. Hielos del Sur, Paty, McCain...";
  } else if (
    lower === "tabacos" ||
    lower === "filtros" ||
    lower === "papelillos" ||
    lower === "habanos"
  ) {
    defaultVolume = "Unidad";
    volumePlaceholder = "Ej. Paquete 30 g, Librillo x50, Bolsa x120";
    namePlaceholder = "Ej. Papelillos OCB X-Pert Slim";
    brandPlaceholder = "Ej. OCB, Raw, Cerrito, Pueblo...";
  }
  return {
    isWine: false,
    isSpiritOrBeer: false,
    showVarietal: false,
    showCosecha: false,
    showRegion: false,
    showStoreEnrich: false,
    showVariants: true,
    brandLabel: "Marca",
    brandPlaceholder,
    varietalLabel: "Variante",
    varietalPlaceholder: "",
    volumeLabel: "Peso / Contenido / Presentación",
    volumePlaceholder,
    defaultVolume,
    namePlaceholder,
    notesPlaceholder: "Sabores, vencimiento, ubicación en heladera o mostrador...",
    variantsSectionTitle: "Variantes / Sabores / Tamaños",
    variantsSectionHint:
      "Opcional: agregá sabores o presentaciones alternativas (ej. Clásico, Queso y Cebolla, 150 g / 250 g).",
  };
}

const CUSTOM_CATEGORIES_KEY = "cavascan_custom_categories_v1";

export function loadSavedCustomCategories(): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(CUSTOM_CATEGORIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((x) => (typeof x === "string" ? x.trim().slice(0, 40) : ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function saveCustomArticleCategory(rawCat: string): string {
  const clean = rawCat.trim().slice(0, 40);
  if (!clean) return "";
  const builtinLower = new Set(WINE_CATEGORIES.map((c) => c.toLowerCase()));
  if (builtinLower.has(clean.toLowerCase())) {
    return WINE_CATEGORIES.find((c) => c.toLowerCase() === clean.toLowerCase()) || clean;
  }
  if (typeof localStorage !== "undefined") {
    try {
      const existing = loadSavedCustomCategories();
      if (!existing.some((c) => c.toLowerCase() === clean.toLowerCase())) {
        localStorage.setItem(
          CUSTOM_CATEGORIES_KEY,
          JSON.stringify([...existing, clean].slice(0, 80))
        );
      }
    } catch {
      // Ignore storage failure
    }
  }
  return clean;
}

export function getAvailableArticleCategories(
  wines: Array<{ tipo?: string }> = [],
  extraCustomCategories: string[] = []
): string[] {
  const seenLower = new Set<string>(WINE_CATEGORIES.map((c) => c.toLowerCase()));
  const custom: string[] = [];
  const candidates = [
    ...loadSavedCustomCategories(),
    ...extraCustomCategories,
    ...wines.map((w) => w.tipo || ""),
  ];
  for (const raw of candidates) {
    const clean = (raw || "").trim().slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seenLower.has(key)) continue;
    seenLower.add(key);
    custom.push(clean);
  }
  custom.sort((a, b) => a.localeCompare(b, "es"));
  return [...WINE_CATEGORIES, ...custom];
}

export function inferBeverageCategory(
  rawTipo: string,
  contextText = ""
): WineCategory {
  const cleanRaw = (rawTipo || "").trim().slice(0, 40);
  const normalizedRaw = cleanRaw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  const exact = WINE_CATEGORIES.find(
    (c) =>
      c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") ===
      normalizedRaw
  );
  if (exact && exact !== "Destilado" && exact !== "Otro") {
    return exact;
  }

  const combined = `${normalizedRaw} ${(contextText || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")}`;

  if (/\b(whisky|whiskey|scotch|bourbon|single malt)\b/.test(combined)) return "Whisky";
  if (/\b(gin|ginebra|london dry)\b/.test(combined)) return "Gin";
  if (/\b(vodka)\b/.test(combined)) return "Vodka";
  if (/\b(ron|rum|cachaca)\b/.test(combined)) return "Ron";
  if (/\b(tequila|mezcal)\b/.test(combined)) return "Tequila";
  if (/\b(cognac|conac|brandy|armagnac)\b/.test(combined)) return "Cognac";
  if (/\b(vermut|vermouth|cinzano|carpano|martini rosso|martini bianco)\b/.test(combined)) return "Vermut";
  if (/\b(fernet|aperitivo|campari|aperol|cynar|gancia|amaro)\b/.test(combined)) return "Aperitivo";
  if (/\b(cerveza|cervezas|beer|ipa|apa|lager|stout|pilsner|porter|weisse)\b/.test(combined)) return "Cerveza";
  if (/\b(licor|liqueur|baileys|amarula|jagermeister|limoncello|cointreau|sambuca|triple sec)\b/.test(combined)) return "Licor";
  if (/\b(destilado|destilados|grappa|pisco|spirit|spirits)\b/.test(combined)) return "Destilado";
  if (/\b(gaseosa|gaseosas|coca|pepsi|sprite|fanta|seven up|7up|pomelo|tonica)\b/.test(combined)) return "Gaseosas";
  if (/\b(agua|aguas|mineral|soda|villavicencio|eco de los andes)\b/.test(combined)) return "Aguas";
  if (/\b(galletita|galletitas|galleta|galletas|cracker|crackers|biscotti|cantuccini|grissini|grisines|cremoso|oreo|pepitos|tostadas|bizcocho)\b/.test(combined)) return "Galletitas";
  if (/\b(alfajor|alfajores)\b/.test(combined)) return "Alfajores";
  if (/\b(chocolate|chocolates|bombon|bombones|tableta)\b/.test(combined)) return "Chocolates";
  if (/\b(snack|snacks|papas|lays|doritos|cheetos|mani|nachos|palitos|chizitos)\b/.test(combined)) return "Snacks";
  if (/\b(queso|quesos|provoleta|parmesano|reggianito|rodambo|roquefort|brie|camembert)\b/.test(combined)) return "Quesos";
  if (/\b(salame|salames|salamin|salamines|longaniza|fuet|bondiola|jamon|fiambre)\b/.test(combined)) return "Salames";
  if (/\b(conserva|conservas|aceitunas|escabeche|pickles|berberechos|atun|pate|pasta|pastas|spaghetti|penne|fusilli|paccheri|fideo|fideos|polenta|porotos|lentejas|arroz|harina|yerba|salsa|salsas|pesto|passata|pomodoro|bolognesa|napoletana|aceite|oliva|aceto|vinagre|almacen)\b/.test(combined)) return "Conservas";
  if (/\b(hielo|rolito)\b/.test(combined)) return "Hielo";
  if (/\b(congelado|congelados|freezer|hamburguesa|nuggets|empanada)\b/.test(combined)) return "Congelados";
  if (/\b(tabaco|tabacos|cerrito|pueblo|sasso)\b/.test(combined)) return "Tabacos";
  if (/\b(filtro|filtros|boquilla)\b/.test(combined)) return "Filtros";
  if (/\b(papelillo|papelillos|seda|sedas|ocb|raw)\b/.test(combined)) return "Papelillos";
  if (/\b(habano|habanos|puro|puros|cigarro|cigarros)\b/.test(combined)) return "Habanos";
  if (cleanRaw && cleanRaw !== "Otro" && exact) return exact;
  if (cleanRaw && cleanRaw !== "Otro") return cleanRaw;
  if (/\b(espumante|champagne|champana|brut nature|extra brut|demi sec|prosecco|spumante|spritz|cava|sparkling)\b/.test(combined)) return "Espumante";
  if (/\b(rose|rosado|rosada|rosato)\b/.test(combined)) return "Rosado";
  if (/\b(tardio|dulce|sweet|cosecha tardia|oporto|port|jerez|sherry|moscato)\b/.test(combined)) return "Dulce";
  if (/\b(blanco|chardonnay|sauvignon blanc|torrontes|viognier|semillon|pinot grigio|chenin|riesling|gewurztraminer|moscatel|trebbiano|pecorino|blanc de blancs)\b/.test(combined)) return "Blanco";
  if (/\b(tinto|malbec|cabernet|merlot|syrah|pinot noir|bonarda|tempranillo|tannat|petit verdot|sangiovese|montepulciano|carmenere|criolla|corte de tintas)\b/.test(combined)) return "Tinto";

  return /\b(vino|wine|bodega|cosecha|doc|igt|750 ml|375 ml)\b/.test(combined) ? "Tinto" : (exact || "Otro");
}

export type ActiveImagePreference = 'scanned' | 'store';

export type PriceMarkupMode = 'percent' | 'fixed';

export type WineLifecycleStatus = 'activo' | 'eliminado';

export type WineChangeHistoryTipo =
  | 'stock'
  | 'costo'
  | 'precio_venta'
  | 'sin_stock'
  | 'eliminado'
  | 'restaurado';

export interface WineChangeHistoryEntry {
  id: string;
  fechaHora: string;
  tipo: WineChangeHistoryTipo;
  valorAnterior: string | number | null;
  valorNuevo: string | number | null;
  origen: string;
  usuario: string;
}

export interface WinePriceHistoryEntry {
  id: string;
  changedAt: string;
  previousCost: number | null;
  newCost: number | null;
  previousRetailPrice: number | null;
  newRetailPrice: number | null;
  previousWholesalePrice: number | null;
  newWholesalePrice: number | null;
  source: string;
}

export function isWineDiscontinued(
  wine: Pick<WineItem, 'estado' | 'discontinuado'> | null | undefined
): boolean {
  return Boolean(wine && (wine.discontinuado === true || wine.estado === 'eliminado'));
}

export function appendWineChangeHistory(
  prevHistory: WineChangeHistoryEntry[] | undefined,
  entry: Omit<WineChangeHistoryEntry, 'id' | 'fechaHora'> & {
    id?: string;
    fechaHora?: string;
  }
): WineChangeHistoryEntry[] {
  const safeId = (
    entry.id || `hc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  )
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 128);
  const normalizeVal = (v: string | number | null): string | number | null => {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') {
      return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
    }
    return String(v).slice(0, 110);
  };
  const nextEntry: WineChangeHistoryEntry = {
    id: safeId || `hc_${Date.now()}`,
    fechaHora: (entry.fechaHora || new Date().toISOString()).slice(0, 64),
    tipo: entry.tipo,
    valorAnterior: normalizeVal(entry.valorAnterior),
    valorNuevo: normalizeVal(entry.valorNuevo),
    origen: (entry.origen || 'Panel Inventario').slice(0, 80),
    usuario: (entry.usuario || 'Operador').slice(0, 120),
  };
  return [nextEntry, ...(Array.isArray(prevHistory) ? prevHistory : [])].slice(0, 80);
}

export function computePriceFromCostAndMarkup(
  cost: number | null | undefined,
  mode: PriceMarkupMode | undefined,
  value: number | null | undefined
): number | null {
  if (cost === null || cost === undefined || !Number.isFinite(cost) || cost < 0) {
    return null;
  }
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) {
    return null;
  }
  if (mode === 'fixed') {
    return Math.round(cost + value);
  }
  return Math.round(cost * (1 + value / 100));
}

export function computeCostFromPriceAndMarkup(
  price: number | null | undefined,
  mode: PriceMarkupMode | undefined,
  value: number | null | undefined
): number | null {
  if (price === null || price === undefined || !Number.isFinite(price) || price < 0) {
    return null;
  }
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) {
    return null;
  }
  if (mode === 'fixed') {
    return Math.max(0, Math.round((price - value) * 100) / 100);
  }
  const divisor = 1 + value / 100;
  if (divisor <= 0) return null;
  return Math.max(0, Math.round((price / divisor) * 100) / 100);
}

export function appendWinePriceHistoryIfChanged(
  prevWine: Pick<WineItem, 'costo' | 'precio' | 'precioMayorista' | 'priceHistory'> | null,
  nextWine: WineItem,
  source: string
): WineItem {
  const nextCost =
    nextWine.costo !== undefined && nextWine.costo !== null && Number.isFinite(nextWine.costo)
      ? Math.round(nextWine.costo * 100) / 100
      : null;
  const nextRetail =
    nextWine.precio !== undefined && nextWine.precio !== null && Number.isFinite(nextWine.precio)
      ? Math.round(nextWine.precio * 100) / 100
      : null;
  const nextWholesale =
    nextWine.precioMayorista !== undefined &&
    nextWine.precioMayorista !== null &&
    Number.isFinite(nextWine.precioMayorista)
      ? Math.round(nextWine.precioMayorista * 100) / 100
      : null;

  const existingHistory = Array.isArray(nextWine.priceHistory)
    ? nextWine.priceHistory
    : Array.isArray(prevWine?.priceHistory)
      ? prevWine.priceHistory
      : [];

  if (!prevWine) {
    if (nextCost === null && nextRetail === null && nextWholesale === null) {
      return nextWine;
    }
    const entry: WinePriceHistoryEntry = {
      id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      changedAt: nextWine.scannedAt || new Date().toISOString(),
      previousCost: null,
      newCost: nextCost,
      previousRetailPrice: null,
      newRetailPrice: nextRetail,
      previousWholesalePrice: null,
      newWholesalePrice: nextWholesale,
      source: source.slice(0, 80) || "Alta inicial",
    };
    return {
      ...nextWine,
      priceHistory: [entry, ...existingHistory].slice(0, 60),
    };
  }

  const prevCost =
    prevWine.costo !== undefined && prevWine.costo !== null && Number.isFinite(prevWine.costo)
      ? Math.round(prevWine.costo * 100) / 100
      : null;
  const prevRetail =
    prevWine.precio !== undefined && prevWine.precio !== null && Number.isFinite(prevWine.precio)
      ? Math.round(prevWine.precio * 100) / 100
      : null;
  const prevWholesale =
    prevWine.precioMayorista !== undefined &&
    prevWine.precioMayorista !== null &&
    Number.isFinite(prevWine.precioMayorista)
      ? Math.round(prevWine.precioMayorista * 100) / 100
      : null;

  if (
    prevCost === nextCost &&
    prevRetail === nextRetail &&
    prevWholesale === nextWholesale
  ) {
    return nextWine;
  }

  const entry: WinePriceHistoryEntry = {
    id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    changedAt: new Date().toISOString(),
    previousCost: prevCost,
    newCost: nextCost,
    previousRetailPrice: prevRetail,
    newRetailPrice: nextRetail,
    previousWholesalePrice: prevWholesale,
    newWholesalePrice: nextWholesale,
    source: source.slice(0, 80) || "Actualización",
  };

  return {
    ...nextWine,
    priceHistory: [entry, ...existingHistory].slice(0, 60),
  };
}

export interface WineVariant {
  id: string;
  label: string;
  tipo: WineCategory;
  cosecha?: string;
  precio?: number | null;
  codigoBarra?: string;
  imageDataUrl?: string;
  imageUrl?: string;
  outOfStock?: boolean;
}

export function getWineVariantImage(
  variant: Pick<WineVariant, 'imageDataUrl' | 'imageUrl'> | null | undefined,
  fallbackParentImage: string
): string {
  if (!variant) return fallbackParentImage;
  if (variant.imageDataUrl && variant.imageDataUrl.trim()) {
    return variant.imageDataUrl;
  }
  if (variant.imageUrl && variant.imageUrl.trim()) {
    return variant.imageUrl;
  }
  return fallbackParentImage;
}

export interface StoreMatch {
  fuente: string;
  titulo: string;
  bodega: string;
  varietal?: string;
  cosecha?: string;
  region?: string;
  crianza?: string;
  alcohol?: string;
  precio: number | null;
  moneda: string;
  imagenUrl: string;
  productoUrl: string;
  descripcion?: string;
}

export interface WineItem {
  id: string;
  nombre: string;
  bodega: string;
  varietal: string;
  tipo: WineCategory;
  cosecha: string;
  region: string;
  volumen: string;
  costo?: number | null;
  markupMode?: PriceMarkupMode;
  markupValue?: number | null;
  precio: number | null;
  wholesaleMarkupMode?: PriceMarkupMode;
  wholesaleMarkupValue?: number | null;
  precioMayorista?: number | null;
  precioSugeridoBodega?: number | null;
  precioEtiqueta: number | null;
  cantidad: number;
  fuentePrecio: string;
  productoUrl: string;
  notas: string;
  scannedImageDataUrl: string;
  storeImageDataUrl?: string;
  storeImageUrl?: string;
  activeImage: ActiveImagePreference;
  scannedAt: string;
  updatedAt: string;
  enriched: boolean;
  outOfStock?: boolean;
  codigoBarra?: string;
  sku?: string;
  globalId?: string;
  imagenPath?: string;
  codigoBarraCaja?: string;
  unidadesPorCaja?: number;
  stockMinimo?: number | null;
  variants?: WineVariant[];
  supplierIds?: string[];
  supplierNames?: string[];
  priceHistory?: WinePriceHistoryEntry[];
  estado?: WineLifecycleStatus;
  discontinuado?: boolean;
  fechaEliminacion?: string | null;
  historialCambios?: WineChangeHistoryEntry[];
}

function escapeRegExpForWineName(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildIndependentVariantName(
  baseName: string,
  baseVarietal: string,
  variantLabel: string
): string {
  const cleanBase = baseName.trim();
  const cleanVariant = variantLabel.trim();
  if (!cleanVariant) return cleanBase;
  if (!cleanBase) return cleanVariant;

  const cleanBaseVar = baseVarietal.trim();
  if (cleanBaseVar) {
    const regex = new RegExp(`\\b${escapeRegExpForWineName(cleanBaseVar)}\\b`, 'i');
    if (regex.test(cleanBase)) {
      return cleanBase.replace(regex, cleanVariant).replace(/\s+/g, ' ').trim();
    }
  }

  const alreadyRegex = new RegExp(`\\b${escapeRegExpForWineName(cleanVariant)}\\b`, 'i');
  if (alreadyRegex.test(cleanBase)) return cleanBase;
  return `${cleanBase} ${cleanVariant}`.replace(/\s+/g, ' ').trim();
}

export function migrateLegacyWineVariantsToIndependentArticles(wines: WineItem[]): {
  nextWines: WineItem[];
  changedWines: WineItem[];
  createdArticles: WineItem[];
  didMigrate: boolean;
} {
  const existingIds = new Set(wines.map((w) => w.id));
  const nextWines: WineItem[] = [];
  const changedWines: WineItem[] = [];
  const createdArticles: WineItem[] = [];
  let didMigrate = false;
  const nowIso = new Date().toISOString();

  for (const parent of wines) {
    const rawVariants = Array.isArray(parent.variants) ? parent.variants : [];
    if (rawVariants.length === 0) {
      nextWines.push(parent);
      continue;
    }

    didMigrate = true;
    const parentVarNorm = (parent.varietal || '').trim().toLowerCase();
    let matchedParentIdx = rawVariants.findIndex(
      (v) => v.label.trim().toLowerCase() === parentVarNorm && parentVarNorm.length > 0
    );
    if (matchedParentIdx < 0) matchedParentIdx = 0;

    const primaryVariant = rawVariants[matchedParentIdx];
    const updatedParent: WineItem = {
      ...parent,
      varietal: parent.varietal.trim() || primaryVariant?.label.trim() || parent.varietal,
      codigoBarra: parent.codigoBarra || primaryVariant?.codigoBarra || '',
      precio: parent.precio ?? primaryVariant?.precio ?? null,
      variants: undefined,
      updatedAt: nowIso,
    };
    delete updatedParent.variants;
    nextWines.push(updatedParent);
    changedWines.push(updatedParent);

    for (let i = 0; i < rawVariants.length; i++) {
      if (i === matchedParentIdx) continue;
      const v = rawVariants[i];
      const cleanLabel = (v.label || '').trim();
      if (!cleanLabel) continue;

      const rawDetId = `var_${parent.id}_${v.id || i}`
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .slice(0, 128);
      if (existingIds.has(rawDetId)) {
        continue;
      }
      existingIds.add(rawDetId);

      const variantOutOfStock = Boolean(v.outOfStock) || parent.cantidad === 0;
      const hasVariantImage = Boolean(
        (v.imageDataUrl && v.imageDataUrl.trim()) || (v.imageUrl && v.imageUrl.trim())
      );

      const newArticle: WineItem = {
        ...parent,
        id: rawDetId,
        nombre: buildIndependentVariantName(parent.nombre, parent.varietal, cleanLabel),
        varietal: cleanLabel,
        tipo: v.tipo || parent.tipo,
        cosecha: (v.cosecha || parent.cosecha || '').trim(),
        precio: v.precio ?? parent.precio,
        codigoBarra: (v.codigoBarra || '').trim(),
        codigoBarraCaja: '',
        cantidad: variantOutOfStock ? 0 : Math.max(0, parent.cantidad),
        outOfStock: variantOutOfStock,
        scannedImageDataUrl: hasVariantImage
          ? ''
          : parent.scannedImageDataUrl,
        storeImageDataUrl: hasVariantImage
          ? v.imageDataUrl || ''
          : parent.storeImageDataUrl,
        storeImageUrl: hasVariantImage ? v.imageUrl || '' : parent.storeImageUrl,
        activeImage: hasVariantImage ? 'store' : parent.activeImage,
        variants: undefined,
        scannedAt: nowIso,
        updatedAt: nowIso,
        priceHistory: [],
      };
      delete newArticle.variants;

      const withHistory = appendWinePriceHistoryIfChanged(
        null,
        newArticle,
        'Conversión de variante independiente'
      );
      nextWines.push(withHistory);
      createdArticles.push(withHistory);
      changedWines.push(withHistory);
    }
  }

  return {
    nextWines,
    changedWines,
    createdArticles,
    didMigrate,
  };
}

export interface ScanApiResponse {
  isWineLabel: boolean;
  reason?: string;
  wine?: {
    nombre: string;
    bodega: string;
    varietal: string;
    tipo: WineCategory;
    cosecha: string;
    region: string;
    volumen: string;
    precioEtiqueta: number | null;
    notas: string;
    textoEtiqueta?: string;
  };
  matches?: StoreMatch[];
  bestMatch?: StoreMatch | null;
}

export type AppTab =
  | 'dashboard'
  | 'articles'
  | 'stocks'
  | 'promotions'
  | 'suppliers'
  | 'customers'
  | 'purchases'
  | 'sales'
  | 'arca'
  | 'quotes'
  | 'pos'
  | 'orders'
  | 'catalog'
  | 'export'
  | 'employees'
  | 'superadmin'
  | 'guide';

export type SortOption = 'recent' | 'price_desc' | 'price_asc' | 'winery_asc' | 'name_asc';

export interface UnavailableSource {
  fuente: string;
  motivo: string;
}

export interface EnrichApiResponse {
  query: string;
  matches: StoreMatch[];
  bestMatch: StoreMatch | null;
  unavailableSources?: UnavailableSource[];
}

export type ScannerCaptureMode = 'continuous' | 'photo_batch';

export type ScanJobStatus =
  | 'queued'
  | 'scanning'
  | 'enriching'
  | 'confirm_duplicate'
  | 'confirm_global'
  | 'done'
  | 'error';

export interface DuplicatePromptInfo {
  existingWineId: string;
  existingWineSnapshot: WineItem;
  incomingWine: WineItem;
  reason: string;
  autoEnrich: boolean;
}

export interface GlobalCatalogPromptInfo {
  globalProduct: {
    id: string;
    nombre: string;
    bodega: string;
    varietal: string;
    tipo: WineCategory;
    cosecha: string;
    region: string;
    volumen: string;
    codigoBarra?: string;
    codigoBarraCaja?: string;
    unidadesPorCaja?: number;
    imageDataUrl?: string;
    imageUrl?: string;
    precioReferencia?: number | null;
    precioSugeridoBodega?: number | null;
    verifiedBySuperAdmin?: boolean;
  };
  incomingWine: WineItem;
  autoEnrich: boolean;
}

export interface BackgroundScanJob {
  id: string;
  imageDataUrl: string;
  mimeType: string;
  status: ScanJobStatus;
  wineId?: string;
  title?: string;
  subtitle?: string;
  price?: number | null;
  wasMerged?: boolean;
  errorMessage?: string;
  duplicatePrompt?: DuplicatePromptInfo;
  globalPrompt?: GlobalCatalogPromptInfo;
  createdAt: number;
}

export interface ImageSearchOption {
  id: string;
  title: string;
  imageUrl: string;
  thumbUrl: string;
  pageUrl: string;
  sourceHost: string;
  width?: number;
  height?: number;
}

export interface ImageSearchApiResponse {
  query: string;
  images: ImageSearchOption[];
}

export interface ExtractedImageBox {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export type ExtractedPriceBasis =
  | 'costo_unitario'
  | 'costo_caja'
  | 'sugerido'
  | 'ambos_costo_sugerido'
  | 'venta'
  | 'consultar';

export interface ExtractedListItem {
  nombre: string;
  bodega: string;
  varietal: string;
  tipo: WineCategory;
  cosecha: string;
  region: string;
  volumen: string;
  costo?: number | null;
  costoCaja?: number | null;
  precio: number | null;
  precioMayorista?: number | null;
  precioSugeridoBodega?: number | null;
  codigoBarra?: string;
  codigoProveedor?: string;
  unidadesPorCaja?: number;
  cantidad: number;
  outOfStock?: boolean;
  discountPct?: number | null;
  priceBasis?: ExtractedPriceBasis;
  notas: string;
  imageBox?: ExtractedImageBox | null;
}

export interface ImportListApiResponse {
  totalFound: number;
  items: ExtractedListItem[];
  truncated?: boolean;
}

export interface ListImportDiagnostics {
  sourceKind: 'excel' | 'csv' | 'pdf' | 'image' | null;
  totalPages: number;
  pagesProcessed: number;
  localParsedPages: number;
  localOcrPages?: number;
  aiCallsCount: number;
  aiCacheHits?: number;
  truncatedResponsesCount: number;
  rawExtractedCount: number;
  duplicateInInventoryCount: number;
  duplicateInBatchCount: number;
  skippedSheetOrHeaderRows: number;
  cleanedDiscardedCount?: number;
  newCount?: number;
  modifiedCount?: number;
  unchangedCount?: number;
  qualityScore?: number;
  mappingFailed?: boolean;
  providerMappingKey?: string;
  importCheckpointId?: string;
  lastSaveReport: {
    created: number;
    updated: number;
    skippedQuota: number;
    failed: number;
    skippedReasons: Array<{ nombre: string; motivo: string }>;
  } | null;
}

export type ImportItemStatus =
  | 'pending'
  | 'searching_image'
  | 'importing'
  | 'done'
  | 'error'
  | 'skipped';

export type ImportRowDiffStatus = 'nuevo' | 'modificado' | 'sin_cambios' | 'descartado';

export interface ListImportItem {
  id: string;
  extracted: ExtractedListItem;
  selected: boolean;
  diffStatus?: ImportRowDiffStatus;
  discardReason?: string;
  huella?: string;
  needsAiResolution?: boolean;
  isDuplicateInInventory?: boolean;
  isDuplicateInBatch?: boolean;
  duplicateWineId?: string;
  duplicateWineName?: string;
  globalMatchId?: string;
  globalImageDataUrl?: string;
  globalImageUrl?: string;
  croppedImageDataUrl?: string;
  foundImageDataUrl?: string;
  foundImageUrl?: string;
  status: ImportItemStatus;
  statusDetail?: string;
  wineId?: string;
}

export interface CustomWineList {
  id: string;
  name: string;
  description: string;
  wineIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface BackupSnapshotSummary {
  id: string;
  label: string;
  source: 'manual' | 'auto';
  status: 'completed' | 'verified';
  wineCount: number;
  listCount: number;
  entryCount: number;
  totalBottles: number;
  checksum: string;
  createdAt: string;
  verifiedAt: string | null;
}

export interface BackupVerificationReport {
  backupId: string;
  verifiedAt: string;
  ok: boolean;
  expectedWines: number;
  foundWines: number;
  expectedLists: number;
  foundLists: number;
  expectedEntries: number;
  foundEntries: number;
  orphanEntries: number;
  details: string;
}

export interface ShippingZone {
  id: string;
  name: string;
  cost: number;
}

export type PublicCatalogPriceTier = 'retail' | 'wholesale';

export type PublicCatalogAccentTheme =
  | 'burgundy'
  | 'emerald'
  | 'navy'
  | 'charcoal'
  | 'gold';

export type PublicCatalogCardLayout = 'grid' | 'compact';

export interface PublicCatalogSummary {
  catalogId: string;
  ownerId?: string;
  catalogLabel?: string;
  priceTier?: PublicCatalogPriceTier;
  storeName: string;
  heroBadge?: string;
  heroSubtitle?: string;
  bannerDataUrl?: string;
  accentTheme?: PublicCatalogAccentTheme;
  cardLayout?: PublicCatalogCardLayout;
  showOutOfStock?: boolean;
  showStockQty?: boolean;
  applyPromotions?: boolean;
  minOrderAmount?: number;
  minOrderUnits?: number;
  ntfyTopic: string;
  whatsappNumber: string;
  shortUrl?: string;
  shortUrlAlias?: string;
  logoDataUrl?: string;
  logoUrl?: string;
  storeAddress?: string;
  googleMapsUrl?: string;
  instagramUrl?: string;
  storeInfoText?: string;
  defaultShippingCost?: number;
  freeShippingEnabled?: boolean;
  freeShippingThreshold?: number;
  shippingZones?: ShippingZone[];
  sourceListId: string;
  sourceListName: string;
  itemCount: number;
  published: boolean;
  publishedAt: string;
  updatedAt: string;
}

export type WebOrderDeliveryMode = 'pickup' | 'delivery';

export type WebOrderStatus =
  | 'recibido'
  | 'preparado'
  | 'facturado'
  | 'cobrado'
  | 'entregado'
  | 'finalizado'
  | 'Pendiente'
  | 'Confirmado'
  | 'Preparado'
  | 'En camino / Listo'
  | 'Completado'
  | 'Cancelado';

export type WebOrderStatusHistoryActorRole =
  | 'owner'
  | 'employee'
  | 'superadmin'
  | 'customer'
  | 'system';

export interface WebOrderStatusHistoryEntry {
  fromStatus: WebOrderStatus | null;
  toStatus: WebOrderStatus;
  timestamp: string;
  actorUid?: string;
  actorName: string;
  actorRole?: WebOrderStatusHistoryActorRole;
  note?: string;
}

export interface OrderComboComponent {
  wineId: string;
  variantId: string;
  nombre: string;
  variantLabel: string;
  qty: number;
}

export interface WebOrderItem {
  wineId: string;
  variantId: string;
  nombre: string;
  variantLabel: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  promoId?: string;
  promoName?: string;
  promoType?: 'combo' | 'product_qty' | 'winery_qty' | 'category_qty';
  comboComponents?: OrderComboComponent[];
}

export interface WebOrder {
  id: string;
  ownerId: string;
  catalogId: string;
  storeName: string;
  customerName: string;
  customerPhone: string;
  deliveryMode: WebOrderDeliveryMode;
  shippingZoneId: string;
  shippingZoneName: string;
  shippingCost: number;
  streetAddress: string;
  floorApartment: string;
  references: string;
  items: WebOrderItem[];
  subtotal: number;
  total: number;
  totalUnits: number;
  paymentMethod?: string;
  status: WebOrderStatus;
  statusHistory?: WebOrderStatusHistoryEntry[];
  stockDeducted: boolean;
  posSaleId: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublicCatalogItem {
  id: string;
  catalogId: string;
  nombre: string;
  bodega: string;
  varietal: string;
  tipo: WineCategory;
  cosecha: string;
  region?: string;
  precio: number;
  imageDataUrl: string;
  imageUrl: string;
  orderIndex: number;
  stock?: number;
  outOfStock?: boolean;
  variants?: WineVariant[];
}

export type PosSinglePaymentMethod =
  | 'Efectivo'
  | 'Transferencia'
  | 'QR'
  | 'QR Mercado Pago'
  | 'QR Cuenta DNI'
  | 'QR MODO'
  | 'QR Otros'
  | 'Posnet Debito'
  | 'Posnet Credito'
  | 'Cuenta Corriente';

export type PosPaymentMethod = PosSinglePaymentMethod | 'Mixto';

export interface PosPaymentSplit {
  method: PosSinglePaymentMethod;
  amount: number;
  reference: string;
}

export type PosItemDiscountType = 'percent' | 'amount';

export interface PosSaleItem {
  wineId: string;
  variantId: string;
  nombre: string;
  variantLabel: string;
  codigoBarra: string;
  qty: number;
  unitPrice: number;
  discountType?: PosItemDiscountType;
  discountValue?: number;
  discountAmount?: number;
  lineTotal: number;
  promoId?: string;
  promoName?: string;
  promoType?: 'combo' | 'product_qty' | 'winery_qty' | 'category_qty';
  comboComponents?: OrderComboComponent[];
}

export function computePosItemLineTotals(
  qty: number,
  unitPrice: number,
  discountType?: PosItemDiscountType,
  discountValue?: number
): {
  grossTotal: number;
  discountAmount: number;
  netTotal: number;
  normalizedValue: number;
} {
  const safeQty = Math.max(1, Math.round(Number(qty) || 1));
  const safePrice = Math.max(0, Math.round(Number(unitPrice) || 0));
  const grossTotal = safeQty * safePrice;
  const rawVal = Math.max(0, Number(discountValue) || 0);
  if (!discountType || rawVal <= 0 || grossTotal <= 0) {
    return {
      grossTotal,
      discountAmount: 0,
      netTotal: grossTotal,
      normalizedValue: 0,
    };
  }
  if (discountType === 'percent') {
    const pct = Math.min(100, Math.round(rawVal * 100) / 100);
    const discountAmount = Math.min(
      grossTotal,
      Math.round((grossTotal * pct) / 100)
    );
    return {
      grossTotal,
      discountAmount,
      netTotal: Math.max(0, grossTotal - discountAmount),
      normalizedValue: pct,
    };
  }
  const fixed = Math.min(grossTotal, Math.round(rawVal));
  return {
    grossTotal,
    discountAmount: fixed,
    netTotal: Math.max(0, grossTotal - fixed),
    normalizedValue: fixed,
  };
}

export interface PosSale {
  id: string;
  ticketNumber: number;
  customerId?: string;
  customerName: string;
  customerCuitOrDni?: string;
  customerTaxStatus?: string;
  customerAddress?: string;
  notes: string;
  items: PosSaleItem[];
  subtotal: number;
  adjustmentAmount: number;
  adjustmentLabel: string;
  total: number;
  paymentMethod: PosPaymentMethod;
  payments: PosPaymentSplit[];
  priceTier?: 'retail' | 'wholesale';
  cashTendered: number | null;
  changeDue: number | null;
  stockUpdated: boolean;
  status: 'completed' | 'voided';
  soldByUid?: string;
  soldByName?: string;
  soldByRole?: 'owner' | 'employee' | 'superadmin';
  createdAt: string;
  updatedAt: string;
}

export interface PosTicketTemplate {
  paperWidthMm: 80 | 58;
  fontSize: 'compact' | 'normal' | 'large';
  storeTitle: string;
  storeSubtitle: string;
  address: string;
  phone: string;
  cuitOrSocial: string;
  nonFiscalLegend: string;
  footerLine1: string;
  footerLine2: string;
  showLogoMonogram: boolean;
  showTicketNumber: boolean;
  showTimestamp: boolean;
  showCustomerName: boolean;
  showSku: boolean;
  showUnitBreakdown: boolean;
  showPaymentBreakdown: boolean;
  autoCut: boolean;
  transferAlias: string;
  nextTicketNumber: number;
  nextQuoteNumber?: number;
  updatedAt?: string;
}

