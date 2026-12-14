import { describe, expect, it } from "vitest";
import {
  classifyImportRowDiff,
  cleanAndDedupeExtractedItems,
  computeImportQualityScore,
  deduceBrandFromDescription,
  parseArgentineNumber,
} from "../src/lib/importer/cleaningAndClassifier";
import {
  parsePdfPriceListLines,
  stripRepeatedPdfHeaders,
} from "../src/lib/importer/pdfPriceListParser";
import {
  buildComercioArticuloWritePayload,
  buildDeterministicImportArticleId,
  clearActiveImportQueue,
  loadActiveImportQueue,
  MAX_WRITE_BATCH_DOCS,
  saveActiveImportQueue,
  SERIAL_WRITE_CHUNK_DOCS,
} from "../src/lib/importer/batchWriter";
import { classifyKnownColumnHeader } from "../src/lib/importer/columnMapper";
import {
  computeEffectiveImportPrices,
  getIvaMultiplier,
} from "../src/hooks/useListImport";
import type { WineItem } from "../src/types/wine";

describe("importer pipeline (browser-first, 0 AI)", () => {
  it("parses Argentine number formats, negatives, and zero accurately", () => {
    expect(parseArgentineNumber("1.234,56")).toBe(1234.56);
    expect(parseArgentineNumber("$ 12.500")).toBe(12500);
    expect(parseArgentineNumber("-1.500,00")).toBe(-1500);
    expect(parseArgentineNumber("(450,25)")).toBe(-450.25);
    expect(parseArgentineNumber("0")).toBe(0);
    expect(parseArgentineNumber("N/A")).toBeNull();
  });

  it("discards non-product service rows and zero/negative prices and dedupes by nombreNorm", () => {
    const res = cleanAndDedupeExtractedItems([
      {
        extracted: {
          nombre: "Luigi Bosca Malbec 750cc",
          bodega: "",
          varietal: "",
          tipo: "Otro",
          cosecha: "",
          region: "",
          volumen: "750cc",
          costo: 9500,
          precio: 14500,
          cantidad: 6,
          notas: "",
          codigoBarra: "0075678164125",
        },
      },
      {
        extracted: {
          nombre: "LUIGI BOSCA MALBEC 750 ML",
          bodega: "",
          varietal: "",
          tipo: "Otro",
          cosecha: "",
          region: "",
          volumen: "0.75L",
          costo: 9500,
          precio: 14500,
          cantidad: 6,
          notas: "",
        },
      },
      {
        extracted: {
          nombre: "Recargo envío CABA",
          bodega: "",
          varietal: "",
          tipo: "Otro",
          cosecha: "",
          region: "",
          volumen: "",
          precio: 2500,
          cantidad: 1,
          notas: "",
        },
      },
      {
        extracted: {
          nombre: "Ajuste redondeo",
          bodega: "",
          varietal: "",
          tipo: "Otro",
          cosecha: "",
          region: "",
          volumen: "",
          precio: -100,
          cantidad: 1,
          notas: "",
        },
      },
      {
        extracted: {
          nombre: "Fernet Branca 750ml",
          bodega: "",
          varietal: "",
          tipo: "Otro",
          cosecha: "",
          region: "",
          volumen: "750ml",
          precio: 0,
          cantidad: 1,
          notas: "",
        },
      },
    ]);

    const active = res.kept.filter((r) => !r.discarded);
    expect(active).toHaveLength(1);
    expect(active[0].extracted.bodega).toBe("Luigi Bosca");
    expect(active[0].extracted.tipo).toBe("Tinto");
    expect(active[0].extracted.varietal).toBe("Malbec");
    expect(active[0].extracted.volumen).toBe("750 ml");
    expect(res.duplicateInBatchCount).toBe(1);
    expect(res.discarded.length).toBeGreaterThanOrEqual(4);
  });

  it("ignores PDF section headers as marca and parses irregular price list codes", () => {
    expect(deduceBrandFromDescription("Rutini Malbec 750ml", "VINOS TINTOS")).toBe(
      "Rutini Wines"
    );

    const pages = [
      [
        "DISTRIBUIDORA SUR - LISTA DE PRECIOS",
        "VINOS TINTOS",
        "COPA CRISTAL  Copa Cristal Degustación $ 4.500",
        "951b Luigi Bosca Malbec Reserva 750cc $ 12.345,60",
        "3124-C Catena Zapata Chardonnay 750 ml $ 18.900",
      ].join("\n"),
      [
        "DISTRIBUIDORA SUR - LISTA DE PRECIOS",
        "007412 Blend Patagónico 750 ml $ 5.000",
        "Luz / Envase retornable $ 1.200",
        "Varios ajuste -$ 300,00",
      ].join("\n"),
    ];

    const stripped = stripRepeatedPdfHeaders(pages);
    expect(stripped[0]).not.toContain("DISTRIBUIDORA SUR");
    expect(stripped[1]).not.toContain("DISTRIBUIDORA SUR");

    const parsed = parsePdfPriceListLines(stripped.join("\n"));
    const names = parsed.items.map((i) => i.nombre);
    expect(names.some((n) => n.includes("Copa Cristal"))).toBe(true);
    expect(names.some((n) => n.includes("Luigi Bosca Malbec"))).toBe(true);
    expect(names.some((n) => n.includes("Catena Zapata Chardonnay"))).toBe(true);
    expect(names.some((n) => n.includes("Blend Patagónico"))).toBe(true);

    const leadingZeroRow = parsed.items.find((i) => i.nombre.includes("Blend Patagónico"));
    expect(leadingZeroRow?.codigoProveedor).toBe("007412");

    const copaRow = parsed.items.find((i) => i.nombre.includes("Copa Cristal"));
    expect(copaRow?.codigoProveedor).toBe("COPA CRISTAL");

    const suffixRow = parsed.items.find((i) => i.nombre.includes("Luigi Bosca"));
    expect(suffixRow?.codigoProveedor).toBe("951b");
    expect(suffixRow?.precio).toBe(12346);
    expect(suffixRow?.bodega).toBe("Luigi Bosca");
  });

  it("marks qualityScore < 80% as mappingFailed", () => {
    const score = computeImportQualityScore([
      { extracted: { nombre: "Producto Valido", precio: 1000, costo: null, precioSugeridoBodega: null } },
      { extracted: { nombre: "Sin Precio", precio: null, costo: null, precioSugeridoBodega: null } },
      { extracted: { nombre: "Luz", precio: 500, costo: null, precioSugeridoBodega: null }, discarded: true },
    ]);
    expect(score.qualityScore).toBe(33);
    expect(score.mappingFailed).toBe(true);
  });

  it("classifies import row diffs (nuevo, modificado, sin_cambios, descartado) and enforces batch cap <= 400", () => {
    expect(MAX_WRITE_BATCH_DOCS).toBe(400);
    expect(classifyKnownColumnHeader("EAN / Código")).toBe("codigoBarra");

    const existing: WineItem = {
      id: "art_0075678164125",
      nombre: "Rutini Malbec 750 ml",
      bodega: "Rutini Wines",
      varietal: "Malbec",
      tipo: "Tinto",
      cosecha: "2022",
      region: "Mendoza",
      volumen: "750 ml",
      costo: 10000,
      precio: 15000,
      precioEtiqueta: null,
      cantidad: 12,
      fuentePrecio: "Lista",
      productoUrl: "",
      notas: "",
      scannedImageDataUrl: "",
      storeImageDataUrl: "",
      storeImageUrl: "",
      activeImage: "store",
      scannedAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      enriched: false,
      codigoBarra: "0075678164125",
    };

    const unchanged = classifyImportRowDiff({
      extracted: {
        nombre: "Rutini Malbec 750 ml",
        bodega: "Rutini Wines",
        varietal: "Malbec",
        tipo: "Tinto",
        cosecha: "2022",
        region: "Mendoza",
        volumen: "750 ml",
        codigoBarra: "0075678164125",
        precio: 15000,
        costo: 10000,
        cantidad: 12,
        notas: "",
      },
      existingWines: [existing],
      effectiveRetailPrice: 15000,
      effectiveCost: 10000,
      effectiveWholesale: null,
      effectiveSuggested: null,
    });
    expect(unchanged.diffStatus).toBe("sin_cambios");

    const modified = classifyImportRowDiff({
      extracted: {
        nombre: "Rutini Malbec 750 ml",
        bodega: "Rutini Wines",
        varietal: "Malbec",
        tipo: "Tinto",
        cosecha: "2022",
        region: "Mendoza",
        volumen: "750 ml",
        codigoBarra: "0075678164125",
        precio: 16500,
        costo: 11000,
        cantidad: 12,
        notas: "",
      },
      existingWines: [existing],
      effectiveRetailPrice: 16500,
      effectiveCost: 11000,
      effectiveWholesale: null,
      effectiveSuggested: null,
    });
    expect(modified.diffStatus).toBe("modificado");

    const artId = buildDeterministicImportArticleId({
      codigoBarra: "0075678164125",
      nombre: "Rutini Malbec 750 ml",
    });
    expect(artId).toBe("art_0075678164125");

    const writePayload = buildComercioArticuloWritePayload(existing, artId, modified.huella, false);
    expect(writePayload.eanUnidad).toBe("0075678164125");
    expect(writePayload.precioMinorista).toBe(15000);
    expect(writePayload.cosecha).toBe("2022");
  });

  it("scales unit/box cost and margin prices by IVA multiplier accurately", () => {
    expect(getIvaMultiplier("included")).toBe(1);
    expect(getIvaMultiplier("add_21")).toBe(1.21);
    expect(getIvaMultiplier("add_10_5")).toBe(1.105);

    const effective = computeEffectiveImportPrices(
      {
        nombre: "Casa Ambrosía Malbec",
        bodega: "Casa Ambrosía",
        varietal: "Malbec",
        tipo: "Tinto",
        cosecha: "",
        region: "Mendoza",
        volumen: "750 ml",
        costo: 10000,
        precio: 12000,
        unidadesPorCaja: 6,
        cantidad: 6,
        notas: "",
      },
      true,
      "cost_plus_margin",
      30,
      1.21
    );

    expect(effective.costo).toBe(12100);
    expect(effective.costoCaja).toBe(72600);
    expect(effective.retailPrice).toBe(Math.round(12100 * 1.3));
    expect(effective.isCalculatedFromCost).toBe(true);
  });

  it("persists and clears active mobile import queues without duplicating committed IDs", async () => {
    expect(SERIAL_WRITE_CHUNK_DOCS).toBe(100);

    const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
    const store = new Map<string, string>();
    (globalThis as { localStorage: Storage }).localStorage = {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (k: string) => store.get(k) ?? null,
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      removeItem: (k: string) => {
        store.delete(k);
      },
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    try {
      await saveActiveImportQueue({
        importId: "imp_test_123",
        archivo: "lista_dic.pdf",
        comercioId: "tenant_1",
        entries: [],
        nextBatchIndex: 0,
        sinCambios: 0,
        descartados: 0,
        createdIds: ["art_1"],
        updatedIds: [],
        committedWineIds: ["art_1"],
        queueMode: "active",
        savedAt: Date.now(),
      });

      const loaded = await loadActiveImportQueue("tenant_1");
      expect(loaded).not.toBeNull();
      expect(loaded?.importId).toBe("imp_test_123");
      expect(loaded?.committedWineIds).toEqual(["art_1"]);
      expect(loaded?.queueMode).toBe("active");

      await clearActiveImportQueue("tenant_1");
      const cleared = await loadActiveImportQueue("tenant_1");
      expect(cleared).toBeNull();
    } finally {
      if (prevStorage === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        (globalThis as { localStorage: Storage }).localStorage = prevStorage;
      }
    }
  });
});
