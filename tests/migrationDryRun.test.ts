import { describe, expect, it } from "vitest";
import { wineDocToComercioArticulo } from "../src/lib/migrationDryRun";

describe("migrationDryRun", () => {
  it("maps legacy wine doc into strict comercio articulo preserving private fields and leading-zero codes", () => {
    const mapped = wineDocToComercioArticulo(
      "wine_123",
      {
        nombre: "Salentein Reserve Malbec 750cc",
        bodega: "Bodegas Salentein",
        varietal: "Malbec",
        tipo: "Tinto",
        cosecha: "2021",
        region: "Valle de Uco",
        volumen: "750CC",
        codigoBarra: "0075678164125",
        sku: "PRIV-77",
        costo: 8200,
        precio: 12900,
        precioMayorista: 11000,
        cantidad: 18,
        notas: "Estiba A-3",
      },
      { useServerTimestamps: false }
    );

    expect(mapped.id).toBe("wine_123");
    expect(mapped.globalId).toBe("0075678164125");
    expect(mapped.eanUnidad).toBe("0075678164125");
    expect(mapped.sku).toBe("PRIV-77");
    expect(mapped.volumen).toBe("750 ml");
    expect(mapped.cosecha).toBe("2021");
    expect(mapped.costo).toBe(8200);
    expect(mapped.precioMinorista).toBe(12900);
    expect(mapped.precioMayorista).toBe(11000);
    expect(mapped.stock).toBe(18);
    expect(mapped.notas).toBe("Estiba A-3");
    expect(mapped.activo).toBe(true);
  });

  it("rejects 16-digit numeric barcode as EAN and stores it as private sku + k_ fallback globalId", () => {
    const mapped = wineDocToComercioArticulo(
      "wine_16d",
      {
        nombre: "Gin Patagónico Artesanal",
        bodega: "Bosque",
        tipo: "Gin",
        volumen: "500cc",
        codigoBarra: "0012345678901234",
        precio: 19500,
        cantidad: 4,
      },
      { useServerTimestamps: false }
    );

    expect(mapped.eanUnidad).toBe("");
    expect(mapped.sku).toBe("0012345678901234");
    expect(String(mapped.globalId)).toMatch(/^k_[a-f0-9]{16}$/);
    expect(mapped.volumen).toBe("500 ml");
  });
});
