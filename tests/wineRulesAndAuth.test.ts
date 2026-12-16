import { describe, expect, it } from "vitest";
import type { User } from "firebase/auth";
import { isVerifiedSuperAdminUser } from "../src/lib/firebase";
import {
  clampNumberOrNull,
  findWinePayloadRuleViolations,
  normalizeWinePayloadForTest,
} from "../src/lib/firestoreStore";
import { normalizeSaasTenantStatus } from "../src/lib/saasStore";
import type { WineItem } from "../src/types/wine";

function makeMockUser(overrides: Partial<User>): User {
  return {
    uid: "uid_123",
    email: "user@example.com",
    emailVerified: true,
    isAnonymous: false,
    ...overrides,
  } as User;
}

describe("Wine Firestore payload normalization & rule compliance", () => {
  it("normalizes edge-case values without -0 and passes all isValidWineRecord constraints", async () => {
    const rawWine: WineItem = {
      id: "1796785186311-2220-70ac",
      nombre: "Limpieza Salón ñandú ".repeat(20),
      bodega: "",
      varietal: "",
      tipo: "Categoría súper larga con eñes y tildes para probar límite",
      cosecha: "",
      region: "",
      volumen: "",
      costo: -0,
      markupMode: "percent",
      markupValue: -0,
      precio: 2500.456,
      precioMayorista: 2000,
      wholesaleMarkupMode: "fixed",
      wholesaleMarkupValue: 0,
      precioSugeridoBodega: null,
      precioEtiqueta: null,
      cantidad: -0.001 as unknown as number,
      fuentePrecio: "Manual",
      productoUrl: "",
      notas: "Sin notas extras",
      scannedImageDataUrl: "",
      storeImageDataUrl: "",
      storeImageUrl: "",
      activeImage: "scanned",
      scannedAt: "2026-12-14T20:00:00.000Z",
      updatedAt: "2026-12-14T20:00:00.000Z",
      enriched: false,
      outOfStock: false,
      unidadesPorCaja: 6,
      priceHistory: [
        {
          id: "ph_1",
          changedAt: "2026-12-14T20:00:00.000Z",
          previousCost: null,
          newCost: 0,
          previousRetailPrice: null,
          newRetailPrice: 2500.46,
          previousWholesalePrice: null,
          newWholesalePrice: 2000,
          source: "Edición",
        },
      ],
      historialCambios: [],
    };

    const { id, fields } = await normalizeWinePayloadForTest(
      "dzX9FFfUAzc9GqqBnANo4Mu314Z2",
      rawWine
    );
    expect(id).toBe("1796785186311-2220-70ac");
    expect(Object.is(fields.cantidad, -0)).toBe(false);
    expect(fields.cantidad).toBe(0);
    expect(Object.is(fields.costo, -0)).toBe(false);
    expect(fields.costo).toBe(0);
    expect(fields.outOfStock).toBe(true);
    expect(fields.volumen).toBe("Unidad");
    expect(findWinePayloadRuleViolations(fields, id)).toEqual([]);
  });

  it("never produces -0 from clampNumberOrNull", () => {
    const val = clampNumberOrNull(-0);
    expect(Object.is(val, -0)).toBe(false);
    expect(val).toBe(0);
    expect(clampNumberOrNull(-5)).toBeNull();
  });
});

describe("SaaS tenant status & superadmin authorization", () => {
  it("maps missing or unknown tenant status to pending instead of active", () => {
    expect(normalizeSaasTenantStatus("active")).toBe("active");
    expect(normalizeSaasTenantStatus("suspended")).toBe("suspended");
    expect(normalizeSaasTenantStatus("pending")).toBe("pending");
    expect(normalizeSaasTenantStatus("")).toBe("pending");
    expect(normalizeSaasTenantStatus(undefined)).toBe("pending");
    expect(normalizeSaasTenantStatus(null)).toBe("pending");
  });

  it("authorizes verified non-anonymous superadmin via custom claim or bootstrapped email", () => {
    expect(
      isVerifiedSuperAdminUser(
        makeMockUser({ email: "GonzaloHidalgo1995@gmail.com", emailVerified: true })
      )
    ).toBe(true);

    expect(
      isVerifiedSuperAdminUser(
        makeMockUser({ email: "gonzalohidalgo1995@gmail.com", emailVerified: false })
      )
    ).toBe(false);

    expect(
      isVerifiedSuperAdminUser(
        makeMockUser({
          email: "gonzalohidalgo1995@gmail.com",
          emailVerified: true,
          isAnonymous: true,
        })
      )
    ).toBe(false);

    expect(
      isVerifiedSuperAdminUser(makeMockUser({ email: "other@gmail.com", emailVerified: true }), {
        role: "superadmin",
      })
    ).toBe(true);

    expect(
      isVerifiedSuperAdminUser(makeMockUser({ email: "other@gmail.com", emailVerified: true }), {
        role: "owner",
      })
    ).toBe(false);
  });
});
