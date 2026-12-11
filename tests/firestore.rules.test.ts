import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";

const HAS_EMULATOR = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

function buildValidCatalogoGlobalPayload(articleId: string, overrides: Record<string, unknown> = {}) {
  return {
    articleId,
    nombre: "Rutini Malbec",
    nombreNorm: "RUTINI MALBEC",
    marca: "Rutini Wines",
    categoria: "Tinto",
    varietal: "Malbec",
    volumen: "750 ml",
    region: "Mendoza",
    eanUnidad: articleId.startsWith("k_") ? "" : articleId,
    eanCaja: "",
    unidadesPorCaja: 6,
    imagenPath: "",
    estado: "aprobado",
    confirmaciones: 1,
    huella: "abcdef1234567890",
    creadoEn: serverTimestamp(),
    actualizadoEn: serverTimestamp(),
    ...overrides,
  };
}

function buildValidPropuestaPayload(
  articleId: string,
  uid: string,
  comercioId: string,
  overrides: Record<string, unknown> = {}
) {
  return {
    id: `${articleId}_${uid}`,
    articleId,
    uid,
    comercioId,
    estado: "pendiente",
    nombre: "Rutini Malbec",
    nombreNorm: "RUTINI MALBEC",
    marca: "Rutini Wines",
    categoria: "Tinto",
    varietal: "Malbec",
    volumen: "750 ml",
    region: "Mendoza",
    eanUnidad: articleId.startsWith("k_") ? "" : articleId,
    eanCaja: "",
    unidadesPorCaja: 6,
    imagenPath: "",
    huella: "abcdef1234567890",
    creadoEn: serverTimestamp(),
    ...overrides,
  };
}

function buildValidComercioArticuloPayload(articuloId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: articuloId,
    globalId: "0075678164125",
    nombre: "Rutini Malbec",
    marca: "Rutini Wines",
    categoria: "Tinto",
    varietal: "Malbec",
    volumen: "750 ml",
    cosecha: "2022",
    region: "Mendoza",
    sku: "SKU-001",
    eanUnidad: "0075678164125",
    eanCaja: "",
    unidadesPorCaja: 6,
    costo: 10000,
    margenMinorista: 50,
    margenMayorista: 20,
    precioMinorista: 15000,
    precioMayorista: 12000,
    precioEtiqueta: null,
    precioSugeridoBodega: 15500,
    stock: 12,
    proveedorId: "",
    notas: "Privado",
    imagenPath: "",
    activo: true,
    huella: "abcdef1234567890",
    creadoEn: serverTimestamp(),
    actualizadoEn: serverTimestamp(),
    ...overrides,
  };
}

describe.skipIf(!HAS_EMULATOR)("Firestore security rules (multi-tenant & global catalog)", () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: "cavascan-rules-test",
      firestore: {
        rules: fs.readFileSync(path.resolve(process.cwd(), "firestore.rules"), "utf8"),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  it("isolates tenant articulos strictly and denies superadmin read on private tenant articulos", async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, "comercios/ownerA/articulos/art_1"), buildValidComercioArticuloPayload("art_1"));
    });

    const ownerADb = testEnv.authenticatedContext("ownerA", {
      email: "a@store.com",
      email_verified: true,
    }).firestore();
    const ownerBDb = testEnv.authenticatedContext("ownerB", {
      email: "b@store.com",
      email_verified: true,
    }).firestore();
    const superAdminDb = testEnv.authenticatedContext("sa1", {
      email: "admin@cavascan.app",
      email_verified: true,
      role: "superadmin",
    }).firestore();

    await assertSucceeds(getDoc(doc(ownerADb, "comercios/ownerA/articulos/art_1")));
    await assertFails(getDoc(doc(ownerBDb, "comercios/ownerA/articulos/art_1")));
    await assertFails(getDoc(doc(superAdminDb, "comercios/ownerA/articulos/art_1")));
  });

  it("rejects prices/cost/stock/cosecha/sku in catalogo_global and requires superadmin custom claim", async () => {
    const ownerADb = testEnv.authenticatedContext("ownerA", {
      email: "a@store.com",
      email_verified: true,
    }).firestore();
    const superAdminDb = testEnv.authenticatedContext("sa1", {
      email: "admin@cavascan.app",
      email_verified: true,
      role: "superadmin",
    }).firestore();

    await assertFails(
      setDoc(
        doc(ownerADb, "catalogo_global/0075678164125"),
        buildValidCatalogoGlobalPayload("0075678164125")
      )
    );

    await assertFails(
      setDoc(
        doc(superAdminDb, "catalogo_global/0075678164125"),
        buildValidCatalogoGlobalPayload("0075678164125", { precio: 9999 })
      )
    );

    await assertSucceeds(
      setDoc(
        doc(superAdminDb, "catalogo_global/0075678164125"),
        buildValidCatalogoGlobalPayload("0075678164125")
      )
    );
  });

  it("requires verified non-anonymous email and descriptive-only fields on propuestas", async () => {
    const unverifiedDb = testEnv.authenticatedContext("ownerA", {
      email: "a@store.com",
      email_verified: false,
    }).firestore();
    const verifiedDb = testEnv.authenticatedContext("ownerA", {
      email: "a@store.com",
      email_verified: true,
    }).firestore();

    const docId = "0075678164125_ownerA";

    await assertFails(
      setDoc(
        doc(unverifiedDb, `propuestas/${docId}`),
        buildValidPropuestaPayload("0075678164125", "ownerA", "ownerA")
      )
    );

    await assertFails(
      setDoc(
        doc(verifiedDb, `propuestas/${docId}`),
        buildValidPropuestaPayload("0075678164125", "ownerA", "ownerA", { costo: 5000 })
      )
    );

    await assertSucceeds(
      setDoc(
        doc(verifiedDb, `propuestas/${docId}`),
        buildValidPropuestaPayload("0075678164125", "ownerA", "ownerA")
      )
    );
  });
});
