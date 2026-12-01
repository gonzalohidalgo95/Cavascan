import { normalizeSearchText } from "./storage";

export interface RegionDefinition {
  key: string;
  label: string;
  aliases: string[];
  zones: Array<{
    key: string;
    label: string;
    aliases: string[];
  }>;
}

const REGION_TAXONOMY: RegionDefinition[] = [
  {
    key: "mendoza",
    label: "Mendoza",
    aliases: ["mendoza", "mza", "provincia de mendoza"],
    zones: [
      { key: "valle de uco", label: "Valle de Uco", aliases: ["valle de uco", "uco valley", "uco"] },
      { key: "gualtallary", label: "Gualtallary", aliases: ["gualtallary"] },
      { key: "paraje altamira", label: "Paraje Altamira", aliases: ["paraje altamira", "altamira"] },
      { key: "los chacayes", label: "Los Chacayes", aliases: ["los chacayes", "chacayes"] },
      { key: "tupungato", label: "Tupungato", aliases: ["tupungato"] },
      { key: "tunuyan", label: "Tunuyán", aliases: ["tunuyan"] },
      { key: "san carlos mendoza", label: "San Carlos", aliases: ["san carlos"] },
      { key: "vista flores", label: "Vista Flores", aliases: ["vista flores"] },
      { key: "el cepillo", label: "El Cepillo", aliases: ["el cepillo"] },
      { key: "la consulta", label: "La Consulta", aliases: ["la consulta"] },
      { key: "los arboles", label: "Los Árboles", aliases: ["los arboles"] },
      { key: "el peral", label: "El Peral", aliases: ["el peral"] },
      { key: "san pablo mendoza", label: "San Pablo", aliases: ["san pablo"] },
      { key: "lujan de cuyo", label: "Luján de Cuyo", aliases: ["lujan de cuyo"] },
      { key: "agrelo", label: "Agrelo", aliases: ["agrelo"] },
      { key: "vistalba", label: "Vistalba", aliases: ["vistalba"] },
      { key: "perdriel", label: "Perdriel", aliases: ["perdriel"] },
      { key: "las compuertas", label: "Las Compuertas", aliases: ["las compuertas"] },
      { key: "chacras de coria", label: "Chacras de Coria", aliases: ["chacras de coria"] },
      { key: "ugarteche", label: "Ugarteche", aliases: ["ugarteche"] },
      { key: "maipu", label: "Maipú", aliases: ["maipu"] },
      { key: "lunlunta", label: "Lunlunta", aliases: ["lunlunta"] },
      { key: "barrancas", label: "Barrancas", aliases: ["barrancas"] },
      { key: "coquimbito", label: "Coquimbito", aliases: ["coquimbito"] },
      { key: "russell", label: "Russell", aliases: ["russell"] },
      { key: "cruz de piedra", label: "Cruz de Piedra", aliases: ["cruz de piedra"] },
      { key: "san rafael", label: "San Rafael", aliases: ["san rafael"] },
      { key: "rama caida", label: "Rama Caída", aliases: ["rama caida"] },
      { key: "las paredes", label: "Las Paredes", aliases: ["las paredes"] },
      { key: "medrano", label: "Medrano", aliases: ["medrano"] },
      { key: "san martin mendoza", label: "San Martín", aliases: ["san martin"] },
      { key: "rivadavia", label: "Rivadavia", aliases: ["rivadavia"] },
      { key: "junin", label: "Junín", aliases: ["junin"] },
      { key: "lavalle", label: "Lavalle", aliases: ["lavalle"] },
      { key: "uspallata", label: "Uspallata", aliases: ["uspallata"] },
      { key: "general alvear", label: "General Alvear", aliases: ["general alvear"] },
    ],
  },
  {
    key: "salta",
    label: "Salta",
    aliases: ["salta", "provincia de salta"],
    zones: [
      { key: "cafayate", label: "Cafayate", aliases: ["cafayate"] },
      {
        key: "valles calchaquies",
        label: "Valles Calchaquíes",
        aliases: ["valles calchaquies", "valle calchaqui", "calchaqui"],
      },
      { key: "tolombon", label: "Tolombón", aliases: ["tolombon"] },
      { key: "cachi", label: "Cachi", aliases: ["cachi"] },
      { key: "molinos", label: "Molinos", aliases: ["molinos"] },
      { key: "colome", label: "Colomé", aliases: ["colome"] },
      { key: "animana", label: "Animaná", aliases: ["animana"] },
      { key: "payogasta", label: "Payogasta", aliases: ["payogasta"] },
      { key: "yacochuya", label: "Yacochuya", aliases: ["yacochuya"] },
      { key: "san carlos salta", label: "San Carlos", aliases: ["san carlos"] },
    ],
  },
  {
    key: "buenos aires",
    label: "Buenos Aires",
    aliases: ["buenos aires", "bs as", "bs. as.", "provincia de buenos aires", "pba"],
    zones: [
      { key: "mar del plata", label: "Mar del Plata", aliases: ["mar del plata", "mdp"] },
      { key: "chapadmalal", label: "Chapadmalal", aliases: ["chapadmalal"] },
      { key: "costa atlantica", label: "Costa Atlántica", aliases: ["costa atlantica"] },
      { key: "balcarce", label: "Balcarce", aliases: ["balcarce"] },
      { key: "tandil", label: "Tandil", aliases: ["tandil"] },
      {
        key: "sierra de la ventana",
        label: "Sierra de la Ventana",
        aliases: ["sierra de la ventana", "sierras de la ventana", "tornquist", "saldungaray"],
      },
      { key: "medanos", label: "Médanos", aliases: ["medanos", "villarino"] },
      { key: "coronel suarez", label: "Coronel Suárez", aliases: ["coronel suarez"] },
      { key: "san antonio de areco", label: "San Antonio de Areco", aliases: ["san antonio de areco"] },
      { key: "campana", label: "Campana", aliases: ["campana"] },
      { key: "lujan buenos aires", label: "Luján", aliases: ["lujan"] },
    ],
  },
  {
    key: "cordoba",
    label: "Córdoba",
    aliases: ["cordoba", "provincia de cordoba"],
    zones: [
      {
        key: "calamuchita",
        label: "Calamuchita",
        aliases: ["calamuchita", "valle de calamuchita", "villa general belgrano", "los reartes"],
      },
      {
        key: "traslasierra",
        label: "Traslasierra",
        aliases: ["traslasierra", "valle de traslasierra", "san javier", "yacanto"],
      },
      { key: "colonia caroya", label: "Colonia Caroya", aliases: ["colonia caroya"] },
      { key: "sierras chicas", label: "Sierras Chicas", aliases: ["sierras chicas"] },
      { key: "punilla", label: "Punilla", aliases: ["punilla", "valle de punilla"] },
      { key: "ischilin", label: "Ischilín", aliases: ["ischilin"] },
    ],
  },
  {
    key: "chubut",
    label: "Chubut",
    aliases: ["chubut", "provincia de chubut", "provincia del chubut"],
    zones: [
      { key: "trevelin", label: "Trevelin", aliases: ["trevelin"] },
      { key: "paso del sapo", label: "Paso del Sapo", aliases: ["paso del sapo"] },
      { key: "sarmiento", label: "Sarmiento", aliases: ["sarmiento"] },
      { key: "lago puelo", label: "Lago Puelo", aliases: ["lago puelo"] },
      { key: "el hoyo", label: "El Hoyo", aliases: ["el hoyo"] },
      { key: "gualjaina", label: "Gualjaina", aliases: ["gualjaina"] },
      { key: "esquel", label: "Esquel", aliases: ["esquel"] },
    ],
  },
  {
    key: "rio negro",
    label: "Río Negro",
    aliases: ["rio negro", "provincia de rio negro"],
    zones: [
      { key: "alto valle", label: "Alto Valle", aliases: ["alto valle", "alto valle del rio negro"] },
      { key: "valle medio", label: "Valle Medio", aliases: ["valle medio"] },
      { key: "general roca", label: "General Roca", aliases: ["general roca"] },
      { key: "mainque", label: "Mainqué", aliases: ["mainque"] },
      { key: "villa regina", label: "Villa Regina", aliases: ["villa regina"] },
      { key: "choele choel", label: "Choele Choel", aliases: ["choele choel"] },
      { key: "ingeniero huergo", label: "Ingeniero Huergo", aliases: ["ingeniero huergo"] },
      { key: "cipolletti", label: "Cipolletti", aliases: ["cipolletti"] },
      { key: "cervantes", label: "Cervantes", aliases: ["cervantes"] },
      { key: "allen", label: "Allen", aliases: ["allen"] },
    ],
  },
  {
    key: "neuquen",
    label: "Neuquén",
    aliases: ["neuquen", "provincia de neuquen", "provincia del neuquen"],
    zones: [
      {
        key: "san patricio del chanar",
        label: "San Patricio del Chañar",
        aliases: ["san patricio del chanar", "el chanar", "chanar"],
      },
      { key: "anelo", label: "Añelo", aliases: ["anelo"] },
      { key: "chos malal", label: "Chos Malal", aliases: ["chos malal"] },
    ],
  },
  {
    key: "san juan",
    label: "San Juan",
    aliases: ["san juan", "provincia de san juan"],
    zones: [
      { key: "valle de pedernal", label: "Valle de Pedernal", aliases: ["valle de pedernal", "pedernal"] },
      { key: "calingasta", label: "Calingasta", aliases: ["calingasta", "barreal"] },
      { key: "valle de tulum", label: "Valle de Tulum", aliases: ["valle de tulum", "tulum"] },
      { key: "zonda", label: "Zonda", aliases: ["zonda", "valle de zonda"] },
      { key: "ullum", label: "Ullum", aliases: ["ullum"] },
      { key: "pocito", label: "Pocito", aliases: ["pocito"] },
    ],
  },
  {
    key: "la rioja",
    label: "La Rioja",
    aliases: ["la rioja", "provincia de la rioja"],
    zones: [
      { key: "valle de famatina", label: "Valle de Famatina", aliases: ["valle de famatina", "famatina"] },
      { key: "chilecito", label: "Chilecito", aliases: ["chilecito"] },
      { key: "chanarmuyo", label: "Chañarmuyo", aliases: ["chanarmuyo"] },
    ],
  },
  {
    key: "catamarca",
    label: "Catamarca",
    aliases: ["catamarca", "provincia de catamarca"],
    zones: [
      { key: "tinogasta", label: "Tinogasta", aliases: ["tinogasta"] },
      { key: "fiambala", label: "Fiambalá", aliases: ["fiambala"] },
      { key: "santa maria", label: "Santa María", aliases: ["santa maria"] },
    ],
  },
  {
    key: "tucuman",
    label: "Tucumán",
    aliases: ["tucuman", "provincia de tucuman"],
    zones: [
      { key: "amaicha del valle", label: "Amaicha del Valle", aliases: ["amaicha del valle", "amaicha"] },
      { key: "colalao del valle", label: "Colalao del Valle", aliases: ["colalao del valle", "colalao"] },
      { key: "tafi del valle", label: "Tafí del Valle", aliases: ["tafi del valle"] },
    ],
  },
  {
    key: "jujuy",
    label: "Jujuy",
    aliases: ["jujuy", "provincia de jujuy"],
    zones: [
      {
        key: "quebrada de humahuaca",
        label: "Quebrada de Humahuaca",
        aliases: ["quebrada de humahuaca", "humahuaca"],
      },
      { key: "tilcara", label: "Tilcara", aliases: ["tilcara"] },
      { key: "purmamarca", label: "Purmamarca", aliases: ["purmamarca"] },
      { key: "maimara", label: "Maimará", aliases: ["maimara"] },
    ],
  },
  {
    key: "entre rios",
    label: "Entre Ríos",
    aliases: ["entre rios", "provincia de entre rios"],
    zones: [
      { key: "victoria", label: "Victoria", aliases: ["victoria"] },
      { key: "colon", label: "Colón", aliases: ["colon"] },
      { key: "concordia", label: "Concordia", aliases: ["concordia"] },
    ],
  },
  {
    key: "la pampa",
    label: "La Pampa",
    aliases: ["la pampa", "provincia de la pampa"],
    zones: [
      { key: "casa de piedra", label: "Casa de Piedra", aliases: ["casa de piedra"] },
      { key: "25 de mayo", label: "25 de Mayo", aliases: ["25 de mayo"] },
    ],
  },
  {
    key: "patagonia",
    label: "Patagonia",
    aliases: ["patagonia", "patagonia argentina"],
    zones: [],
  },
  {
    key: "uruguay",
    label: "Uruguay",
    aliases: ["uruguay"],
    zones: [
      { key: "maldonado", label: "Maldonado", aliases: ["maldonado", "garzon", "punta del este"] },
      { key: "canelones", label: "Canelones", aliases: ["canelones"] },
      { key: "carmelo", label: "Carmelo", aliases: ["carmelo", "colonia"] },
    ],
  },
  {
    key: "chile",
    label: "Chile",
    aliases: ["chile"],
    zones: [
      { key: "valle del maipo", label: "Valle del Maipo", aliases: ["valle del maipo", "maipo"] },
      { key: "valle de colchagua", label: "Valle de Colchagua", aliases: ["valle de colchagua", "colchagua"] },
      { key: "valle de casablanca", label: "Valle de Casablanca", aliases: ["valle de casablanca", "casablanca"] },
      { key: "valle central", label: "Valle Central", aliases: ["valle central"] },
    ],
  },
  {
    key: "espana",
    label: "España",
    aliases: ["espana"],
    zones: [
      { key: "rioja", label: "Rioja", aliases: ["rioja", "d.o.ca. rioja", "doca rioja"] },
      { key: "ribera del duero", label: "Ribera del Duero", aliases: ["ribera del duero"] },
      { key: "priorat", label: "Priorat", aliases: ["priorat"] },
      { key: "rias baixas", label: "Rías Baixas", aliases: ["rias baixas"] },
    ],
  },
  {
    key: "francia",
    label: "Francia",
    aliases: ["francia", "france"],
    zones: [
      { key: "bordeaux", label: "Bordeaux", aliases: ["bordeaux", "burdeos"] },
      { key: "borgona", label: "Borgoña", aliases: ["borgona", "bourgogne", "burgundy"] },
      { key: "champagne", label: "Champagne", aliases: ["champagne"] },
      { key: "valle del rodano", label: "Valle del Ródano", aliases: ["valle del rodano", "rodano", "rhone"] },
    ],
  },
  {
    key: "italia",
    label: "Italia",
    aliases: ["italia", "italy"],
    zones: [
      { key: "toscana", label: "Toscana", aliases: ["toscana", "tuscany", "chianti"] },
      { key: "piamonte", label: "Piamonte", aliases: ["piamonte", "piemonte", "barolo", "barbaresco"] },
      { key: "veneto", label: "Véneto", aliases: ["veneto", "prosecco"] },
      { key: "sicilia", label: "Sicilia", aliases: ["sicilia"] },
    ],
  },
  {
    key: "estados unidos",
    label: "Estados Unidos",
    aliases: ["estados unidos", "usa", "eeuu"],
    zones: [
      { key: "napa valley", label: "Napa Valley", aliases: ["napa valley", "napa"] },
      { key: "sonoma", label: "Sonoma", aliases: ["sonoma"] },
      { key: "california", label: "California", aliases: ["california"] },
    ],
  },
];

const IGNORED_SEGMENTS = new Set([
  "argentina",
  "arg",
  "doc",
  "d o c",
  "ig",
  "i g",
  "indicacion geografica",
  "denominacion de origen",
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholePhrase(normalizedHaystack: string, normalizedAlias: string): boolean {
  if (!normalizedHaystack || !normalizedAlias) return false;
  if (normalizedHaystack === normalizedAlias) return true;
  const regex = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(normalizedAlias)}(?:$|[^a-z0-9])`);
  return regex.test(normalizedHaystack);
}

function splitRawRegionParts(rawRegion: string): string[] {
  return rawRegion
    .split(/[,/\-|·•;()]+/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => {
      if (!part) return false;
      const norm = normalizeSearchText(part);
      return Boolean(norm) && !IGNORED_SEGMENTS.has(norm);
    });
}

function toDisplayLabel(raw: string): string {
  const trimmed = raw.replace(/\s+/g, " ").trim();
  if (!trimmed) return "";
  if (trimmed === trimmed.toLowerCase()) {
    return trimmed
      .split(" ")
      .map((w) => (w.length > 2 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
      .join(" ");
  }
  return trimmed;
}

export interface ParsedZoneEntry {
  key: string;
  label: string;
}

export interface ParsedRegionHierarchy {
  raw: string;
  regionKey: string;
  regionLabel: string;
  zones: ParsedZoneEntry[];
}

const NON_GENERIC_PROVINCE_KEYS = new Set(
  REGION_TAXONOMY.map((r) => r.key).filter((k) => k !== "patagonia")
);

export function parseRegionHierarchy(rawRegion?: string | null): ParsedRegionHierarchy | null {
  const raw = (rawRegion || "").trim();
  if (!raw) return null;

  const normFull = normalizeSearchText(raw);
  if (!normFull || IGNORED_SEGMENTS.has(normFull)) return null;

  const rawParts = splitRawRegionParts(raw);
  const normParts = rawParts.map((p) => normalizeSearchText(p));

  // 1. Detect explicit parent region (prefer specific province over generic "patagonia")
  let matchedRegion: RegionDefinition | null = null;
  for (const def of REGION_TAXONOMY) {
    if (def.key === "patagonia") continue;
    const hit = def.aliases.some(
      (alias) =>
        normParts.includes(alias) || containsWholePhrase(normFull, alias)
    );
    if (hit) {
      matchedRegion = def;
      break;
    }
  }

  // 2. If no explicit province matched, infer parent region from known sub-zones
  if (!matchedRegion) {
    for (const def of REGION_TAXONOMY) {
      const zoneHit = def.zones.some((z) =>
        z.aliases.some(
          (alias) =>
            normParts.includes(alias) || containsWholePhrase(normFull, alias)
        )
      );
      if (zoneHit) {
        matchedRegion = def;
        break;
      }
    }
  }

  // 3. Fall back to generic Patagonia only if no specific province matched
  if (!matchedRegion) {
    const patagoniaDef = REGION_TAXONOMY.find((d) => d.key === "patagonia") ?? null;
    if (
      patagoniaDef &&
      patagoniaDef.aliases.some(
        (alias) => normParts.includes(alias) || containsWholePhrase(normFull, alias)
      )
    ) {
      matchedRegion = patagoniaDef;
    }
  }

  const zonesMap = new Map<string, ParsedZoneEntry>();

  if (matchedRegion) {
    // Match known zones within this region first
    for (const z of matchedRegion.zones) {
      const hit = z.aliases.some(
        (alias) =>
          normParts.includes(alias) || containsWholePhrase(normFull, alias)
      );
      if (hit) {
        zonesMap.set(z.key, { key: z.key, label: z.label });
      }
    }

    // Also capture any custom sub-part that isn't the region itself or a matched alias
    for (let i = 0; i < rawParts.length; i++) {
      const part = rawParts[i];
      const normPart = normParts[i];
      if (!normPart) continue;
      if (matchedRegion.aliases.includes(normPart)) continue;
      if (NON_GENERIC_PROVINCE_KEYS.has(normPart) || normPart === "patagonia") continue;
      const alreadyKnownAlias = matchedRegion.zones.some((z) =>
        z.aliases.some((alias) => alias === normPart || containsWholePhrase(normPart, alias))
      );
      if (alreadyKnownAlias) continue;

      if (!zonesMap.has(normPart)) {
        zonesMap.set(normPart, { key: normPart, label: toDisplayLabel(part) });
      }
    }

    return {
      raw,
      regionKey: matchedRegion.key,
      regionLabel: matchedRegion.label,
      zones: Array.from(zonesMap.values()),
    };
  }

  // Unknown region/zone format:
  // If multiple segments (e.g. "Valle Nuevo, Región Sur"), treat last segment as Region and earlier ones as Zones
  if (rawParts.length >= 2) {
    const regionPart = rawParts[rawParts.length - 1];
    const regionKey = normalizeSearchText(regionPart);
    const regionLabel = toDisplayLabel(regionPart);
    for (let i = 0; i < rawParts.length - 1; i++) {
      const zKey = normParts[i];
      if (zKey && zKey !== regionKey && !zonesMap.has(zKey)) {
        zonesMap.set(zKey, { key: zKey, label: toDisplayLabel(rawParts[i]) });
      }
    }
    return {
      raw,
      regionKey,
      regionLabel,
      zones: Array.from(zonesMap.values()),
    };
  }

  return {
    raw,
    regionKey: normFull,
    regionLabel: toDisplayLabel(rawParts[0] || raw),
    zones: [],
  };
}

export interface RegionFilterOption {
  key: string;
  label: string;
  count: number;
}

export interface ZoneFilterOption {
  key: string;
  label: string;
  regionKey: string;
  regionLabel: string;
  count: number;
}

export interface RegionFilterCatalog {
  regions: RegionFilterOption[];
  allZones: ZoneFilterOption[];
  zonesByRegion: Record<string, ZoneFilterOption[]>;
}

export function buildRegionFilterOptions(
  items: ReadonlyArray<{ region?: string | null }>
): RegionFilterCatalog {
  const regionCounts = new Map<string, RegionFilterOption>();
  const zoneCounts = new Map<string, ZoneFilterOption>();

  for (const item of items) {
    const parsed = parseRegionHierarchy(item.region);
    if (!parsed) continue;

    const existingReg = regionCounts.get(parsed.regionKey);
    if (existingReg) {
      existingReg.count += 1;
    } else {
      regionCounts.set(parsed.regionKey, {
        key: parsed.regionKey,
        label: parsed.regionLabel,
        count: 1,
      });
    }

    const seenZonesForItem = new Set<string>();
    for (const z of parsed.zones) {
      const compositeKey = `${parsed.regionKey}::${z.key}`;
      if (seenZonesForItem.has(compositeKey)) continue;
      seenZonesForItem.add(compositeKey);
      const existingZone = zoneCounts.get(compositeKey);
      if (existingZone) {
        existingZone.count += 1;
      } else {
        zoneCounts.set(compositeKey, {
          key: z.key,
          label: z.label,
          regionKey: parsed.regionKey,
          regionLabel: parsed.regionLabel,
          count: 1,
        });
      }
    }
  }

  const regions = Array.from(regionCounts.values()).sort((a, b) =>
    a.label.localeCompare(b.label, "es-AR")
  );

  // Deduplicate zone entries for allZones when keys are unique or keep composite identity
  const allZones = Array.from(zoneCounts.values()).sort((a, b) => {
    const byZone = a.label.localeCompare(b.label, "es-AR");
    if (byZone !== 0) return byZone;
    return a.regionLabel.localeCompare(b.regionLabel, "es-AR");
  });

  const zonesByRegion: Record<string, ZoneFilterOption[]> = {};
  for (const z of allZones) {
    if (!zonesByRegion[z.regionKey]) zonesByRegion[z.regionKey] = [];
    zonesByRegion[z.regionKey].push(z);
  }

  return { regions, allZones, zonesByRegion };
}

export function makeZoneFilterValue(regionKey: string, zoneKey: string): string {
  return `${regionKey}::${zoneKey}`;
}

export function parseZoneFilterValue(
  value: string
): { regionKey: string; zoneKey: string } | null {
  if (!value || value === "all") return null;
  const sepIdx = value.indexOf("::");
  if (sepIdx === -1) {
    return { regionKey: "", zoneKey: value };
  }
  return {
    regionKey: value.slice(0, sepIdx),
    zoneKey: value.slice(sepIdx + 2),
  };
}

export function matchesRegionAndZoneFilter(
  rawRegion: string | null | undefined,
  regionFilter: string,
  zoneFilter: string
): boolean {
  const hasRegion = Boolean(regionFilter && regionFilter !== "all");
  const parsedZoneFilter = parseZoneFilterValue(zoneFilter);
  if (!hasRegion && !parsedZoneFilter) return true;

  const parsed = parseRegionHierarchy(rawRegion);
  if (!parsed) return false;

  if (hasRegion && parsed.regionKey !== regionFilter) {
    return false;
  }

  if (parsedZoneFilter) {
    if (
      parsedZoneFilter.regionKey &&
      parsed.regionKey !== parsedZoneFilter.regionKey
    ) {
      return false;
    }
    return parsed.zones.some((z) => z.key === parsedZoneFilter.zoneKey);
  }

  return true;
}
