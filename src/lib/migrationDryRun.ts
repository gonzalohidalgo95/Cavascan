import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
  type WriteBatch,
} from "firebase/firestore";
import { db, isFirestoreQuotaError } from "./firebase";
import {
  buildGlobalArticleId,
  buildStrictDescriptiveFields,
  classifyEanOrSku,
  computeDescriptiveHuella,
  normalizeVolumenCanonico,
  sanitizeDisplayText,
} from "./catalogIdentity";
import { ensureComercioConfigDoc } from "./saasStore";
import { inferBeverageCategory } from "../types/wine";
import type { SaasTenant } from "../types/saas";

export interface MigrationCollectionMapping {
  key: string;
  label: string;
  legacyCollection: string;
  v2Subcollection: string;
}

export const TENANT_MIGRATION_MAPPINGS: MigrationCollectionMapping[] = [
  { key: "wines", label: "Artículos / Inventario", legacyCollection: "wines", v2Subcollection: "articulos" },
  { key: "wineLists", label: "Listados personalizados", legacyCollection: "wineLists", v2Subcollection: "listas" },
  { key: "suppliers", label: "Proveedores", legacyCollection: "suppliers", v2Subcollection: "proveedores" },
  { key: "purchases", label: "Compras", legacyCollection: "purchases", v2Subcollection: "compras" },
  { key: "supplierPayments", label: "Pagos a proveedores", legacyCollection: "supplierPayments", v2Subcollection: "pagos_proveedores" },
  { key: "customers", label: "Clientes", legacyCollection: "customers", v2Subcollection: "clientes" },
  { key: "customerDebtMovements", label: "Movimientos de clientes", legacyCollection: "customerDebtMovements", v2Subcollection: "movimientos_clientes" },
  { key: "creditNotes", label: "Notas de crédito", legacyCollection: "creditNotes", v2Subcollection: "notas_credito" },
  { key: "promotions", label: "Promociones", legacyCollection: "promotions", v2Subcollection: "promociones" },
  { key: "quotes", label: "Presupuestos", legacyCollection: "quotes", v2Subcollection: "presupuestos" },
  { key: "posSales", label: "Ventas POS", legacyCollection: "posSales", v2Subcollection: "ventas" },
  { key: "cashShifts", label: "Turnos de caja", legacyCollection: "cashShifts", v2Subcollection: "turnos_caja" },
  { key: "webOrders", label: "Pedidos web", legacyCollection: "webOrders", v2Subcollection: "pedidos_web" },
  { key: "auditLogs", label: "Auditoría", legacyCollection: "auditLogs", v2Subcollection: "audit_logs" },
];

export interface DryRunCollectionReport {
  key: string;
  label: string;
  legacyCollection: string;
  v2Subcollection: string;
  legacyCount: number;
  alreadyInV2Count: number;
  toCopyCount: number;
  samples: string[];
}

export interface TenantMigrationDryRunReport {
  tenantUid: string;
  checkedAt: string;
  totalLegacyDocs: number;
  totalAlreadyInV2: number;
  totalToCopy: number;
  globalCatalogCandidates: {
    withValidEan: number;
    withFallbackKey: number;
  };
  collections: DryRunCollectionReport[];
}

export interface MigrationExecuteProgress {
  collectionLabel: string;
  processed: number;
  totalToCopy: number;
  batchNumber: number;
}

export interface MigrationExecuteResult {
  copied: number;
  skippedAlreadyExisting: number;
  errors: string[];
  stoppedByQuota: boolean;
  originalsPreserved: true;
}

const MAX_BATCH_SIZE = 400;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function commitBatchWithRetry(batch: WriteBatch, maxRetries = 3): Promise<void> {
  let attempt = 0;
  while (true) {
    try {
      await batch.commit();
      return;
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        throw err;
      }
      attempt += 1;
      if (attempt >= maxRetries) {
        throw err;
      }
      await sleep(500 * Math.pow(2, attempt - 1));
    }
  }
}

function clampNullableNum(raw: unknown, max = 1_000_000_000): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(max, Math.round(n * 100) / 100);
}

/**
 * Pure mapper from legacy `wines/{id}` doc to strict `comercios/{comercioId}/articulos/{id}`.
 * Preserves prices, costs, stock, cosecha and private SKU strictly inside the tenant document.
 */
export function wineDocToComercioArticulo(
  docId: string,
  data: Record<string, unknown>,
  options?: { useServerTimestamps?: boolean }
): Record<string, unknown> {
  const nombre = sanitizeDisplayText(data.nombre, 200) || "Producto";
  const marca = sanitizeDisplayText(data.bodega ?? data.marca, 150);
  const varietal = sanitizeDisplayText(data.varietal, 120);
  const region = sanitizeDisplayText(data.region, 150);
  const volumen = normalizeVolumenCanonico(String(data.volumen || ""), "750 ml");
  const categoria = inferBeverageCategory(
    sanitizeDisplayText(data.tipo ?? data.categoria, 40),
    `${nombre} ${varietal} ${marca}`
  );

  const codeCheck = classifyEanOrSku(
    String(data.eanUnidad ?? data.codigoBarra ?? data.sku ?? "")
  );
  const eanUnidad = codeCheck.kind === "ean" ? codeCheck.ean : "";
  const explicitSku = sanitizeDisplayText(data.sku, 64);
  const sku = codeCheck.kind === "sku" ? codeCheck.sku : explicitSku;

  const rawBox = String(data.eanCaja ?? data.codigoBarraCaja ?? "")
    .replace(/\s+/g, "")
    .slice(0, 64);
  const eanCaja = /^\d{8,14}$/.test(rawBox) ? rawBox : "";
  const unidadesPorCaja = Math.min(
    10_000,
    Math.max(1, Math.round(Number(data.unidadesPorCaja) || 6))
  );
  const imagenPath = sanitizeDisplayText(
    data.imagenPath ?? data.storeImageUrl ?? "",
    500
  );

  const descriptive = buildStrictDescriptiveFields({
    nombre,
    marca,
    categoria,
    varietal,
    volumen,
    region,
    eanUnidad,
    eanCaja,
    unidadesPorCaja,
    imagenPath,
  });

  const globalId =
    sanitizeDisplayText(data.globalId, 128) ||
    buildGlobalArticleId({
      eanUnidad: descriptive.eanUnidad,
      marca: descriptive.marca,
      nombreNorm: descriptive.nombreNorm,
      volumen: descriptive.volumen,
    });
  const huella = computeDescriptiveHuella(descriptive);

  const stockRaw = Math.round(Number(data.cantidad ?? data.stock ?? 0) || 0);
  const stock = Math.min(100_000, Math.max(-100_000, stockRaw));

  const supplierIds = Array.isArray(data.supplierIds)
    ? data.supplierIds.filter((s): s is string => typeof s === "string")
    : [];
  const proveedorId = sanitizeDisplayText(data.proveedorId ?? supplierIds[0] ?? "", 128);

  const createdTs =
    options?.useServerTimestamps === false
      ? data.createdAt instanceof Timestamp
        ? data.createdAt
        : Timestamp.now()
      : data.createdAt instanceof Timestamp
        ? data.createdAt
        : serverTimestamp();
  const updatedTs =
    options?.useServerTimestamps === false
      ? data.updatedAt instanceof Timestamp
        ? data.updatedAt
        : Timestamp.now()
      : serverTimestamp();

  return {
    id: docId,
    globalId,
    nombre: descriptive.nombre,
    marca: descriptive.marca,
    categoria: descriptive.categoria,
    varietal: descriptive.varietal,
    volumen: descriptive.volumen,
    cosecha: sanitizeDisplayText(data.cosecha, 32),
    region: descriptive.region,
    sku,
    eanUnidad: descriptive.eanUnidad,
    eanCaja: descriptive.eanCaja,
    unidadesPorCaja: descriptive.unidadesPorCaja,
    costo: clampNullableNum(data.costo),
    margenMinorista: clampNullableNum(data.markupValue ?? data.margenMinorista, 1_000_000),
    margenMayorista: clampNullableNum(
      data.wholesaleMarkupValue ?? data.margenMayorista,
      1_000_000
    ),
    precioMinorista: clampNullableNum(data.precio ?? data.precioMinorista),
    precioMayorista: clampNullableNum(data.precioMayorista),
    precioEtiqueta: clampNullableNum(data.precioEtiqueta),
    precioSugeridoBodega: clampNullableNum(data.precioSugeridoBodega),
    stock,
    proveedorId,
    notas: sanitizeDisplayText(data.notas, 1000),
    imagenPath: descriptive.imagenPath,
    activo: data.activo !== undefined ? Boolean(data.activo) : !Boolean(data.outOfStock && stock <= 0),
    huella,
    creadoEn: createdTs,
    actualizadoEn: updatedTs,
  };
}

function serializeFirestoreValue(val: unknown): unknown {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (Array.isArray(val)) return val.map(serializeFirestoreValue);
  if (val && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = serializeFirestoreValue(v);
    }
    return out;
  }
  return val;
}

/**
 * Generates and downloads a complete JSON backup of all tenant documents prior to migration.
 */
export async function exportTenantFullBackupJson(tenantUid: string): Promise<{
  fileName: string;
  totalDocs: number;
}> {
  const backupData: Record<string, unknown[]> = {};
  let totalDocs = 0;

  for (const mapping of TENANT_MIGRATION_MAPPINGS) {
    try {
      const snap = await getDocs(
        query(collection(db, mapping.legacyCollection), where("ownerId", "==", tenantUid))
      );
      const rows = snap.docs.map((d) => ({
        __id: d.id,
        ...(serializeFirestoreValue(d.data()) as Record<string, unknown>),
      }));
      backupData[mapping.legacyCollection] = rows;
      totalDocs += rows.length;
    } catch {
      backupData[mapping.legacyCollection] = [];
    }
  }

  const singleDocs: Record<string, unknown> = {};
  const singletonCollections = ["saasTenants", "comercios", "posConfigs", "erpAlertConfigs", "arcaConfigs"];
  for (const col of singletonCollections) {
    try {
      const s = await getDoc(doc(db, col, tenantUid));
      if (s.exists()) {
        singleDocs[col] = serializeFirestoreValue(s.data());
        totalDocs += 1;
      }
    } catch {
      // Optional singleton might not exist
    }
  }

  const payload = {
    version: "cavascan-v2-full-backup",
    exportedAt: new Date().toISOString(),
    tenantUid,
    totalDocs,
    singletons: singleDocs,
    collections: backupData,
  };

  const json = JSON.stringify(payload, null, 2);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const fileName = `cavascan-respaldo-${tenantUid.slice(0, 8)}-${stamp}.json`;

  if (typeof document !== "undefined" && typeof URL !== "undefined") {
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return { fileName, totalDocs };
}

/**
 * DRY-RUN ONLY (0 Firestore writes): compares legacy root collections (`ownerId == tenantUid`)
 * against `comercios/{tenantUid}/*` to compute exact idempotent migration counts.
 */
export async function runTenantMigrationDryRun(
  tenantUid: string
): Promise<TenantMigrationDryRunReport> {
  const reports: DryRunCollectionReport[] = [];
  let totalLegacyDocs = 0;
  let totalAlreadyInV2 = 0;
  let totalToCopy = 0;
  let withValidEan = 0;
  let withFallbackKey = 0;

  for (const mapping of TENANT_MIGRATION_MAPPINGS) {
    const [legacySnap, v2Snap] = await Promise.all([
      getDocs(query(collection(db, mapping.legacyCollection), where("ownerId", "==", tenantUid))),
      getDocs(collection(db, "comercios", tenantUid, mapping.v2Subcollection)),
    ]);

    const existingV2Ids = new Set(v2Snap.docs.map((d) => d.id));
    let toCopyCount = 0;
    const samples: string[] = [];

    for (const d of legacySnap.docs) {
      const data = d.data() as Record<string, unknown>;
      if (!existingV2Ids.has(d.id)) {
        toCopyCount += 1;
        if (samples.length < 3) {
          const title = String(
            data.nombre ?? data.name ?? data.customerName ?? data.invoiceNumber ?? d.id
          ).slice(0, 60);
          samples.push(title);
        }
      }
      if (mapping.key === "wines") {
        const codeCheck = classifyEanOrSku(
          String(data.eanUnidad ?? data.codigoBarra ?? data.sku ?? "")
        );
        if (codeCheck.kind === "ean") withValidEan += 1;
        else withFallbackKey += 1;
      }
    }

    const legacyCount = legacySnap.docs.length;
    const alreadyInV2Count = legacyCount - toCopyCount;
    totalLegacyDocs += legacyCount;
    totalAlreadyInV2 += alreadyInV2Count;
    totalToCopy += toCopyCount;

    reports.push({
      key: mapping.key,
      label: mapping.label,
      legacyCollection: mapping.legacyCollection,
      v2Subcollection: mapping.v2Subcollection,
      legacyCount,
      alreadyInV2Count,
      toCopyCount,
      samples,
    });
  }

  return {
    tenantUid,
    checkedAt: new Date().toISOString(),
    totalLegacyDocs,
    totalAlreadyInV2,
    totalToCopy,
    globalCatalogCandidates: {
      withValidEan,
      withFallbackKey,
    },
    collections: reports,
  };
}

/**
 * Executes an idempotent, non-destructive migration into `comercios/{tenantUid}/*`.
 * Original root documents are NEVER deleted.
 */
export async function executeIdempotentTenantMigration(input: {
  tenantUid: string;
  ownerEmail: string;
  displayName: string;
  tenant: SaasTenant | null;
  confirmedByUser: boolean;
  onProgress?: (p: MigrationExecuteProgress) => void;
}): Promise<MigrationExecuteResult> {
  if (!input.confirmedByUser) {
    throw new Error("La migración requiere confirmación explícita del usuario.");
  }

  const { tenantUid } = input;
  const fallbackTenant =
    input.tenant ??
    ({
      ownerUid: tenantUid,
      ownerEmail: input.ownerEmail,
      storeName: input.displayName || "Comercio",
      planId: "trial",
      status: "active",
      expiresAt: "",
      modules: {
        posSales: true,
        publicCatalog: true,
        webOrders: true,
        advancedReports: true,
        inventory: true,
        suppliers: true,
        customers: true,
        purchases: true,
        employees: true,
      },
      limite_productos: 150,
      limite_ventas_mes: 300,
      limite_empleados: 2,
      limite_escaneos_mes: 25,
      compartirEnGlobal: true,
      notes: "",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } satisfies SaasTenant);

  await ensureComercioConfigDoc(tenantUid, fallbackTenant);

  // Ensure owner member doc exists under comercios/{tenantUid}/miembros/{tenantUid}
  const ownerMemberRef = doc(db, "comercios", tenantUid, "miembros", tenantUid);
  const ownerMemberSnap = await getDoc(ownerMemberRef);
  if (!ownerMemberSnap.exists()) {
    await setDoc(ownerMemberRef, {
      uid: tenantUid,
      email: (input.ownerEmail || "").trim().toLowerCase().slice(0, 200),
      displayName: (input.displayName || "Titular").trim().slice(0, 120),
      rol: "dueno",
      activo: true,
      creadoEn: serverTimestamp(),
      actualizadoEn: serverTimestamp(),
    });
  }

  // First inspect what needs to be copied (idempotent check)
  const pendingByMapping: Array<{
    mapping: MigrationCollectionMapping;
    docs: Array<{ id: string; data: Record<string, unknown> }>;
    alreadyCount: number;
  }> = [];

  let totalToCopy = 0;
  let skippedAlreadyExisting = 0;

  for (const mapping of TENANT_MIGRATION_MAPPINGS) {
    const [legacySnap, v2Snap] = await Promise.all([
      getDocs(query(collection(db, mapping.legacyCollection), where("ownerId", "==", tenantUid))),
      getDocs(collection(db, "comercios", tenantUid, mapping.v2Subcollection)),
    ]);
    const existingIds = new Set(v2Snap.docs.map((d) => d.id));
    const missing = legacySnap.docs
      .filter((d) => !existingIds.has(d.id))
      .map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));

    skippedAlreadyExisting += legacySnap.docs.length - missing.length;
    totalToCopy += missing.length;
    if (missing.length > 0) {
      pendingByMapping.push({
        mapping,
        docs: missing,
        alreadyCount: legacySnap.docs.length - missing.length,
      });
    }
  }

  let copied = 0;
  let batchNumber = 0;
  let stoppedByQuota = false;
  const errors: string[] = [];

  for (const bucket of pendingByMapping) {
    for (let i = 0; i < bucket.docs.length; i += MAX_BATCH_SIZE) {
      const chunk = bucket.docs.slice(i, i + MAX_BATCH_SIZE);
      batchNumber += 1;
      const batch = writeBatch(db);
      for (const item of chunk) {
        const targetRef = doc(db, "comercios", tenantUid, bucket.mapping.v2Subcollection, item.id);
        if (bucket.mapping.key === "wines") {
          batch.set(targetRef, wineDocToComercioArticulo(item.id, item.data));
        } else {
          batch.set(targetRef, {
            ...item.data,
            migratedFromLegacy: bucket.mapping.legacyCollection,
            migratedAt: serverTimestamp(),
          });
        }
      }

      try {
        await commitBatchWithRetry(batch, 3);
        copied += chunk.length;
        input.onProgress?.({
          collectionLabel: bucket.mapping.label,
          processed: copied,
          totalToCopy,
          batchNumber,
        });
      } catch (err) {
        if (isFirestoreQuotaError(err)) {
          stoppedByQuota = true;
          errors.push("Cuota diaria de Firestore alcanzada durante la migración. Podés reanudar mañana sin duplicados.");
          return {
            copied,
            skippedAlreadyExisting,
            errors,
            stoppedByQuota,
            originalsPreserved: true,
          };
        }
        errors.push(
          `Error en ${bucket.mapping.label}: ${err instanceof Error ? err.message : "Error de escritura"}`
        );
      }
    }
  }

  return {
    copied,
    skippedAlreadyExisting,
    errors,
    stoppedByQuota,
    originalsPreserved: true,
  };
}
