import type { WineCategory } from "./wine";

export type GlobalCatalogEstado = "aprobado";
export type PropuestaEstado = "pendiente" | "aprobada" | "rechazada";
export type MiembroRol = "dueno" | "admin" | "empleado";

export interface GlobalDescriptiveFields {
  nombre: string;
  nombreNorm: string;
  marca: string;
  categoria: WineCategory;
  varietal: string;
  volumen: string;
  region: string;
  eanUnidad: string;
  eanCaja: string;
  unidadesPorCaja: number;
  imagenPath: string;
}

export interface CatalogoGlobalDoc extends GlobalDescriptiveFields {
  articleId: string;
  estado: GlobalCatalogEstado;
  confirmaciones: number;
  huella: string;
  creadoEn: string;
  actualizadoEn: string;
}

export interface PropuestaGlobalDoc extends GlobalDescriptiveFields {
  id: string; // `${articleId}_${uid}`
  articleId: string;
  uid: string;
  comercioId: string;
  estado: PropuestaEstado;
  huella: string;
  creadoEn: string;
}

export interface ReporteGlobalDoc {
  id: string;
  articleId: string;
  motivo: string;
  uid: string;
  creadoEn: string;
  resuelto?: boolean;
}

export interface ComercioConfigDoc {
  comercioId: string;
  ownerUid: string;
  compartirEnGlobal: boolean;
  nombreComercio: string;
  planId: "trial" | "inicial" | "comercio" | "full";
  estado: "pending" | "active" | "suspended";
  maxArticulosImportacion: number;
  maxEscriturasDia: number;
  maxIaMes: number;
  escriturasHoyFecha?: string;
  escriturasHoyCantidad?: number;
  creadoEn: string;
  actualizadoEn: string;
}

export interface ComercioMiembroDoc {
  uid: string;
  email: string;
  displayName: string;
  rol: MiembroRol;
  activo: boolean;
  creadoEn: string;
  actualizadoEn: string;
}

export interface ArticuloPrivadoDoc {
  id: string;
  globalId: string;
  nombre: string;
  marca: string;
  categoria: WineCategory;
  varietal: string;
  volumen: string;
  cosecha: string; // Siempre privada
  region: string;
  sku: string; // Siempre privado (string, conserva ceros a la izquierda)
  eanUnidad: string;
  eanCaja: string;
  unidadesPorCaja: number;
  costo: number | null;
  margenMinorista: number | null;
  margenMayorista: number | null;
  precioMinorista: number | null;
  precioMayorista: number | null;
  precioEtiqueta: number | null;
  precioSugeridoBodega: number | null;
  stock: number;
  proveedorId: string;
  notas: string;
  imagenPath: string;
  activo: boolean;
  huella?: string;
  creadoEn: string;
  actualizadoEn: string;
}

export interface ImportacionCheckpointDoc {
  id: string;
  archivo: string;
  estado: "en_progreso" | "pausada_cuota" | "completada" | "error";
  total: number;
  procesados: number;
  creados: number;
  modificados: number;
  sinCambios: number;
  descartados: number;
  errores: number;
  ultimoLote: number;
  mensajeError?: string;
  creadoEn: string;
  actualizadoEn: string;
}

export interface SuperadminAuditLogDoc {
  id: string;
  actorUid: string;
  action:
    | "approve_proposal"
    | "batch_approve_proposals"
    | "reject_proposal"
    | "edit_approve_proposal"
    | "merge_global_articles"
    | "resolve_report";
  targetId: string;
  summary: string;
  createdAt: string;
}

export const GLOBAL_FORBIDDEN_PRIVATE_KEYS = [
  "precio",
  "costo",
  "costoCaja",
  "margenMinorista",
  "margenMayorista",
  "markupValue",
  "wholesaleMarkupValue",
  "precioMinorista",
  "precioMayorista",
  "precioEtiqueta",
  "precioSugeridoBodega",
  "precioReferencia",
  "stock",
  "cantidad",
  "cosecha",
  "sku",
  "proveedorId",
  "supplierIds",
  "notas",
] as const;
