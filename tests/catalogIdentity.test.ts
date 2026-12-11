import { describe, expect, it } from "vitest";
import {
  buildGlobalArticleId,
  buildStrictDescriptiveFields,
  classifyEanOrSku,
  computeDescriptiveHuella,
  isValidEan8Or13,
  normalizeNombreNorm,
  normalizeVolumenCanonico,
} from "../src/lib/catalogIdentity";

describe("catalogIdentity", () => {
  it("normalizes nombreNorm to uppercase ASCII, unifies 750cc -> 750 ML, and collapses whitespace", () => {
    expect(normalizeNombreNorm("  Malbec   Clásico Álamo  750cc. ")).toBe(
      "MALBEC CLASICO ALAMO 750 ML"
    );
    expect(normalizeNombreNorm("Espumante Extra-Brut / 0.75L")).toBe(
      "ESPUMANTE EXTRA BRUT 750 ML"
    );
  });

  it("canonicalizes volume variants cleanly", () => {
    expect(normalizeVolumenCanonico("750CC")).toBe("750 ml");
    expect(normalizeVolumenCanonico("0.75L")).toBe("750 ml");
    expect(normalizeVolumenCanonico("1.5 lt")).toBe("1500 ml");
    expect(normalizeVolumenCanonico("6 x 473 cc")).toBe("473 ml");
  });

  it("validates EAN-13 and EAN-8 check digits while preserving leading zeros", () => {
    // Standard EAN-13 with leading zero: 077912345678 -> check digit? Let's test known GS1 valid codes
    // 7790895000997 -> digits 7 7 9 0 8 9 5 0 0 0 9 9 | check 7
    expect(isValidEan8Or13("7790895000997")).toBe(true);
    // Leading zero EAN-13: 07501054530107? Let's verify 0075678164125 (Coca-Cola/US UPC-12 with leading 0 -> valid EAN-13 check digit 5)
    expect(isValidEan8Or13("0075678164125")).toBe(true);
    // Valid EAN-8: 96385074
    expect(isValidEan8Or13("96385074")).toBe(true);
    // Invalid check digit
    expect(isValidEan8Or13("7790895000998")).toBe(false);
    // All zeros rejected
    expect(isValidEan8Or13("0000000000000")).toBe(false);
  });

  it("classifies single EAN o SKU field and rejects invalid lengths (16/17 digits) as EAN", () => {
    const validEan = classifyEanOrSku("0075678164125");
    expect(validEan.kind).toBe("ean");
    expect(validEan.ean).toBe("0075678164125");
    expect(validEan.sku).toBe("");

    const badCheckDigit = classifyEanOrSku("0075678164129");
    expect(badCheckDigit.kind).toBe("sku");
    expect(badCheckDigit.ean).toBe("");
    expect(badCheckDigit.sku).toBe("0075678164129");

    const sixteenDigits = classifyEanOrSku("0123456789012345");
    expect(sixteenDigits.kind).toBe("sku");
    expect(sixteenDigits.ean).toBe("");
    expect(sixteenDigits.sku).toBe("0123456789012345");

    const seventeenDigits = classifyEanOrSku("12345678901234567");
    expect(seventeenDigits.kind).toBe("sku");
    expect(seventeenDigits.sku).toBe("12345678901234567");

    const alphanumeric = classifyEanOrSku("00951b-C");
    expect(alphanumeric.kind).toBe("sku");
    expect(alphanumeric.sku).toBe("00951b-C");
  });

  it("builds deterministic global article IDs (EAN when valid, k_ hash fallback otherwise)", () => {
    expect(
      buildGlobalArticleId({
        eanUnidad: "0075678164125",
        marca: "Acme",
        nombre: "Test Wine",
        volumen: "750 ml",
      })
    ).toBe("0075678164125");

    const idA = buildGlobalArticleId({
      eanUnidad: "1234567890123456", // invalid 16-digit EAN -> fallback key
      marca: "Luigi Bosca",
      nombre: "Malbec DOC 750cc",
      volumen: "750cc",
    });
    const idB = buildGlobalArticleId({
      marca: "LUIGI BOSCA",
      nombre: "MALBEC DOC 750 ML",
      volumen: "0.75L",
    });
    expect(idA).toMatch(/^k_[a-f0-9]{16}$/);
    expect(idA).toBe(idB);
  });

  it("strips private fields in buildStrictDescriptiveFields and generates deterministic huella", () => {
    const inputWithPrivateFields = {
      nombre: "Malbec Reserva <script>",
      bodega: "Catena Zapata",
      tipo: "Tinto",
      varietal: "Malbec",
      volumen: "750cc",
      region: "Mendoza",
      eanUnidad: "0075678164125",
      unidadesPorCaja: 6,
      precio: 12000,
      costo: 6000,
      stock: 24,
      cosecha: "2022",
      sku: "PRIV-001",
    } as Record<string, unknown>;

    const clean = buildStrictDescriptiveFields(inputWithPrivateFields);
    expect(clean.nombre).toBe("Malbec Reserva script");
    expect(clean.volumen).toBe("750 ml");
    expect(clean.eanUnidad).toBe("0075678164125");
    expect("precio" in clean).toBe(false);
    expect("costo" in clean).toBe(false);
    expect("stock" in clean).toBe(false);
    expect("cosecha" in clean).toBe(false);
    expect("sku" in clean).toBe(false);

    const h1 = computeDescriptiveHuella(clean);
    const h2 = computeDescriptiveHuella({ ...clean, volumen: "0.75L" });
    expect(h1).toHaveLength(16);
    expect(h1).toBe(h2);
  });
});
