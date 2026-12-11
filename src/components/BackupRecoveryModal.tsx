import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Cloud,
  Download,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import type {
  BackupSnapshotSummary,
  BackupVerificationReport,
  CustomWineList,
  WineItem,
} from "../types/wine";
import {
  createCloudBackupSnapshot,
  downloadLocalJsonBackup,
  restoreMissingFromCloudBackup,
  subscribeUserBackups,
  verifyCloudBackupInSandbox,
} from "../lib/firestoreStore";
import {
  logTenantAuditEvent,
  subscribeTenantAuditLogs,
  type AuditActionType,
  type AuditLogEntry,
} from "../lib/auditLogStore";
import { formatFirestoreUserError } from "../lib/firebase";
import StoragePersistencePanel from "./StoragePersistencePanel";

interface BackupRecoveryModalProps {
  uid: string;
  userEmail: string;
  actorUid?: string;
  actorRole?: "owner" | "employee" | "superadmin";
  wines: WineItem[];
  lists: CustomWineList[];
  pendingSyncCount?: number;
  onClose: () => void;
}

type ModalTab = "backups" | "audit";
type AuditFilterGroup = "all" | "catalog" | "sales" | "security";

const ACTION_LABELS: Record<AuditActionType, string> = {
  wine_create: "Producto creado",
  wine_update: "Producto editado",
  wine_batch_price_update: "Precios en lote",
  wine_batch_stock_update: "Stock en lote",
  wine_delete: "Producto eliminado",
  wine_clear_all: "Vaciado de inventario",
  pos_sale_create: "Venta POS creada",
  pos_sale_update: "Venta POS editada",
  pos_sale_void: "Ticket POS anulado",
  pos_sale_delete: "Ticket POS eliminado",
  purchase_create: "Compra registrada",
  purchase_update: "Compra editada",
  purchase_delete: "Compra eliminada",
  supplier_payment_create: "Pago a proveedor",
  supplier_payment_check_update: "Pago cheque actualizado",
  supplier_payment_delete: "Pago eliminado",
  customer_create: "Cliente registrado",
  customer_update: "Cliente editado",
  customer_delete: "Cliente eliminado",
  web_order_confirm: "Pedido Web confirmado",
  web_order_cancel: "Pedido Web cancelado",
  employee_add: "Empleado agregado",
  employee_toggle: "Estado de empleado",
  employee_remove: "Empleado quitado",
  device_register: "Dispositivo registrado",
  device_rename: "Dispositivo renombrado",
  device_revoke: "Dispositivo revocado",
  device_restore: "Dispositivo restaurado",
  backup_restore: "Respaldo restaurado",
  import_commit: "Importación masiva",
  arca_config_update: "Configuración ARCA",
  arca_invoice_emit: "Factura ARCA emitida",
  arca_credit_note_emit: "Nota de crédito ARCA",
  audit_governance_update: "Gobernanza de auditoría",
};

const ROLE_LABELS: Record<AuditLogEntry["actorRole"], string> = {
  owner: "Dueño",
  employee: "Empleado",
  superadmin: "Super-Admin",
};

function matchesAuditGroup(action: AuditActionType, group: AuditFilterGroup): boolean {
  if (group === "all") return true;
  if (group === "catalog") {
    return (
      action === "wine_create" ||
      action === "wine_update" ||
      action === "wine_batch_price_update" ||
      action === "wine_batch_stock_update" ||
      action === "wine_delete" ||
      action === "wine_clear_all" ||
      action === "import_commit" ||
      action === "customer_create" ||
      action === "customer_update" ||
      action === "customer_delete"
    );
  }
  if (group === "sales") {
    return (
      action === "pos_sale_create" ||
      action === "pos_sale_update" ||
      action === "pos_sale_void" ||
      action === "pos_sale_delete" ||
      action === "purchase_create" ||
      action === "purchase_update" ||
      action === "purchase_delete" ||
      action === "supplier_payment_create" ||
      action === "supplier_payment_check_update" ||
      action === "supplier_payment_delete" ||
      action === "web_order_confirm" ||
      action === "web_order_cancel" ||
      action === "arca_invoice_emit" ||
      action === "arca_credit_note_emit"
    );
  }
  return (
    action === "employee_add" ||
    action === "employee_toggle" ||
    action === "employee_remove" ||
    action === "backup_restore" ||
    action === "arca_config_update" ||
    action === "device_register" ||
    action === "device_rename" ||
    action === "device_revoke" ||
    action === "device_restore" ||
    action === "audit_governance_update"
  );
}

export default function BackupRecoveryModal({
  uid,
  userEmail,
  actorUid,
  actorRole = "owner",
  wines,
  lists,
  pendingSyncCount,
  onClose,
}: BackupRecoveryModalProps) {
  const [activeTab, setActiveTab] = useState<ModalTab>("backups");
  const [backups, setBackups] = useState<BackupSnapshotSummary[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(true);
  const [creating, setCreating] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [report, setReport] = useState<BackupVerificationReport | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(true);
  const [auditFilter, setAuditFilter] = useState<AuditFilterGroup>("all");

  const lastAutoBackupDate = useMemo(() => {
    if (typeof localStorage === "undefined") return "";
    try {
      return localStorage.getItem(`cavascan_auto_backup_date:${uid}`) || "";
    } catch {
      return "";
    }
  }, [uid]);

  useEffect(() => {
    setLoadingBackups(true);
    const unsub = subscribeUserBackups(
      uid,
      (items) => {
        setBackups(items);
        setLoadingBackups(false);
      },
      (err) => {
        setLoadingBackups(false);
        setFeedback({
          type: "err",
          text: formatFirestoreUserError(
            err,
            "No se pudieron cargar las copias de seguridad desde Firestore."
          ),
        });
      }
    );
    return unsub;
  }, [uid]);

  useEffect(() => {
    setLoadingAudit(true);
    const unsub = subscribeTenantAuditLogs(
      uid,
      (entries) => {
        setAuditLogs(entries);
        setLoadingAudit(false);
      },
      () => {
        setLoadingAudit(false);
      },
      150
    );
    return unsub;
  }, [uid]);

  const filteredAuditLogs = useMemo(
    () => auditLogs.filter((entry) => matchesAuditGroup(entry.action, auditFilter)),
    [auditFilter, auditLogs]
  );

  const handleCreateBackup = async () => {
    setCreating(true);
    setFeedback(null);
    try {
      const created = await createCloudBackupSnapshot(uid, wines, lists, "manual");
      setFeedback({
        type: "ok",
        text: `Copia de seguridad guardada en la nube (${created.wineCount} productos, ${created.listCount} listados).`,
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: formatFirestoreUserError(
          err,
          "No se pudo guardar la copia en la nube. Verificá tu conexión e intentá nuevamente."
        ),
      });
    } finally {
      setCreating(false);
    }
  };

  const handleVerifySandbox = async (backupId: string) => {
    setVerifyingId(backupId);
    setFeedback(null);
    setReport(null);
    try {
      const res = await verifyCloudBackupInSandbox(uid, backupId);
      setReport(res);
    } catch (err) {
      setFeedback({
        type: "err",
        text: formatFirestoreUserError(
          err,
          "No se pudo verificar el respaldo en el entorno de prueba."
        ),
      });
    } finally {
      setVerifyingId(null);
    }
  };

  const handleRestoreMissing = async (backupId: string) => {
    setRestoringId(backupId);
    setFeedback(null);
    try {
      const res = await restoreMissingFromCloudBackup(uid, backupId, wines, lists);
      const totalRestored = res.restoredWines + res.restoredLists + res.restoredEntries;
      if (totalRestored > 0) {
        void logTenantAuditEvent({
          ownerId: uid,
          actorUid: actorUid || uid,
          actorEmail: userEmail,
          actorRole,
          action: "backup_restore",
          targetType: "backup",
          targetId: backupId,
          summary: `Restauración de faltantes desde respaldo: ${res.restoredWines} producto(s), ${res.restoredLists} listado(s)`,
        });
      }
      setFeedback({
        type: "ok",
        text:
          totalRestored === 0
            ? "Tu inventario actual ya contiene todos los registros de esta copia."
            : `Restauración completada: ${res.restoredWines} producto(s), ${res.restoredLists} listado(s) y ${res.restoredEntries} asignación(es) recuperadas.`,
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: formatFirestoreUserError(
          err,
          "No se pudo completar la restauración. Los datos actuales no fueron alterados."
        ),
      });
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Respaldos, seguridad y auditoría en la nube"
    >
      <div className="bg-[#FAF8F5] w-full sm:max-w-xl max-h-[92vh] rounded-t-3xl sm:rounded-2xl border border-[#E6DFD5] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-5 py-4 bg-white border-b border-[#E6DFD5] flex items-center justify-between shrink-0">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold text-[#171412]">
              Base de datos y seguridad
            </h2>
            <p className="text-xs text-[#6E655F] truncate">
              Sincronizado en Firestore · {userEmail}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-[#F2EEE8] flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="px-5 pt-2.5 bg-white border-b border-[#E6DFD5] flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab("backups")}
            className={`min-h-[40px] px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 ${
              activeTab === "backups"
                ? "border-[#7A1C2E] text-[#171412]"
                : "border-transparent text-[#6E655F] hover:text-[#171412]"
            }`}
          >
            <Cloud className="w-3.5 h-3.5 text-[#1E6B43]" />
            <span>Copias de seguridad ({backups.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("audit")}
            className={`min-h-[40px] px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 ${
              activeTab === "audit"
                ? "border-[#7A1C2E] text-[#171412]"
                : "border-transparent text-[#6E655F] hover:text-[#171412]"
            }`}
          >
            <History className="w-3.5 h-3.5 text-[#7A1C2E]" />
            <span>Auditoría y Seguridad ({auditLogs.length})</span>
          </button>
        </div>

        {activeTab === "backups" ? (
          <div className="p-5 flex flex-col gap-4 overflow-y-auto">
            <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-[#1E6B43]/10 text-[#1E6B43] flex items-center justify-center shrink-0">
                  <Cloud className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[#171412]">
                    Persistencia permanente y respaldo diario activo
                  </p>
                  <p className="text-xs text-[#6E655F] mt-0.5 leading-relaxed">
                    Tus productos, precios y listados se guardan en tiempo real en Firestore. Además, el sistema genera un respaldo automático diario en la nube y antes de importaciones masivas.
                  </p>
                  {lastAutoBackupDate && (
                    <p className="text-[11px] font-mono text-[#1E6B43] font-medium mt-1 tabular-nums">
                      Último respaldo automático diario: {lastAutoBackupDate}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={creating}
                  onClick={handleCreateBackup}
                  className="min-h-[44px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {creating ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  <span>
                    {creating ? "Guardando copia..." : "Crear copia de seguridad"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => downloadLocalJsonBackup(wines, lists)}
                  className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-[#171412] text-xs font-semibold hover:bg-[#F2EEE8] transition-colors inline-flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Descargar archivo JSON</span>
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold text-[#6E655F]">
                Almacenamiento local protegido (IndexedDB)
              </h3>
              <StoragePersistencePanel
                localProductCount={wines.length}
                pendingSyncCount={pendingSyncCount}
                surface="white"
              />
            </div>

            {feedback && (
              <div
                className={`rounded-xl px-4 py-3 text-xs font-medium border ${
                  feedback.type === "ok"
                    ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
                    : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                }`}
              >
                {feedback.text}
              </div>
            )}

            {report && (
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                    <CheckCircle2
                      className={`w-4 h-4 ${report.ok ? "text-[#1E6B43]" : "text-[#B91C1C]"}`}
                    />
                    Resultado prueba de restauración (sin modificar producción)
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-[#6E655F]">
                    {new Date(report.verifiedAt).toLocaleTimeString("es-AR")}
                  </span>
                </div>
                <p className="text-xs text-[#6E655F]">{report.details}</p>
                <div className="grid grid-cols-3 gap-2 pt-1 text-center font-mono tabular-nums text-xs">
                  <div className="p-2 rounded-lg bg-[#FAF8F5] border border-[#F2EEE8]">
                    <p className="text-[10px] text-[#6E655F]">Productos</p>
                    <p className="font-semibold text-[#171412]">
                      {report.foundWines}/{report.expectedWines}
                    </p>
                  </div>
                  <div className="p-2 rounded-lg bg-[#FAF8F5] border border-[#F2EEE8]">
                    <p className="text-[10px] text-[#6E655F]">Listados</p>
                    <p className="font-semibold text-[#171412]">
                      {report.foundLists}/{report.expectedLists}
                    </p>
                  </div>
                  <div className="p-2 rounded-lg bg-[#FAF8F5] border border-[#F2EEE8]">
                    <p className="text-[10px] text-[#6E655F]">Vínculos</p>
                    <p className="font-semibold text-[#171412]">
                      {report.foundEntries}/{report.expectedEntries}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold text-[#6E655F]">
                Copias protegidas en Firestore ({backups.length})
              </h3>
              {loadingBackups && backups.length === 0 ? (
                <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 text-xs text-[#6E655F] flex items-center justify-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#7A1C2E]" />
                  <span>Cargando copias de seguridad...</span>
                </div>
              ) : backups.length === 0 ? (
                <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 text-xs text-[#6E655F] text-center">
                  Todavía no creaste copias manuales en la nube. Creá la primera arriba para probar la verificación y recuperación.
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {backups.map((b) => (
                    <div
                      key={b.id}
                      className="bg-white border border-[#E6DFD5] rounded-xl p-3.5 flex flex-col gap-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#171412] truncate">
                            {b.label}
                          </p>
                          <p className="text-[11px] text-[#6E655F] tabular-nums">
                            {b.wineCount} productos · {b.listCount} listados · {b.totalBottles} unidades
                          </p>
                        </div>
                        <span
                          className={`text-[11px] font-medium shrink-0 ${
                            b.status === "verified" ? "text-[#1E6B43]" : "text-[#6E655F]"
                          }`}
                        >
                          {b.status === "verified" ? "Verificada" : "Guardada"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#F2EEE8]">
                        <button
                          type="button"
                          disabled={verifyingId === b.id}
                          onClick={() => handleVerifySandbox(b.id)}
                          className="min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-1.5"
                        >
                          {verifyingId === b.id ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ShieldCheck className="w-3.5 h-3.5 text-[#1E6B43]" />
                          )}
                          <span>Probar restauración</span>
                        </button>

                        <button
                          type="button"
                          disabled={restoringId === b.id}
                          onClick={() => handleRestoreMissing(b.id)}
                          className="min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs font-medium text-[#7A1C2E] hover:bg-[#FAF8F5] inline-flex items-center gap-1.5"
                        >
                          {restoringId === b.id ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="w-3.5 h-3.5" />
                          )}
                          <span>Recuperar faltantes</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="p-5 flex flex-col gap-4 overflow-y-auto">
            <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                <Lock className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#171412]">
                  Registro inmutable de movimientos
                </p>
                <p className="text-xs text-[#6E655F] mt-0.5 leading-relaxed">
                  Cada modificación de precios, eliminación de productos, anulación o borrado de tickets POS, confirmación/cancelación de pedidos y cambios de empleados queda registrada con usuario y horario del servidor. Nadie puede editar ni borrar este historial.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: "Todos" },
                  { id: "catalog", label: "Precios e Inventario" },
                  { id: "sales", label: "POS y Pedidos Web" },
                  { id: "security", label: "Empleados y Respaldos" },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setAuditFilter(f.id)}
                  className={`min-h-[34px] px-3 rounded-lg border text-xs font-medium transition-colors ${
                    auditFilter === f.id
                      ? "bg-[#7A1C2E] border-[#7A1C2E] text-white"
                      : "bg-white border-[#E6DFD5] text-[#6E655F] hover:text-[#171412]"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {loadingAudit && auditLogs.length === 0 ? (
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-5 text-xs text-[#6E655F] flex items-center justify-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#7A1C2E]" />
                <span>Cargando historial de auditoría...</span>
              </div>
            ) : filteredAuditLogs.length === 0 ? (
              <div className="bg-white border border-[#E6DFD5] rounded-xl p-6 text-xs text-[#6E655F] text-center">
                No hay eventos registrados en esta categoría todavía.
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {filteredAuditLogs.map((entry) => (
                  <div
                    key={entry.id}
                    className="bg-white border border-[#E6DFD5] rounded-xl p-3.5 flex flex-col gap-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E6DFD5] text-[11px] font-semibold text-[#7A1C2E]">
                          {ACTION_LABELS[entry.action] || entry.action}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#F2EEE8] text-[10px] font-semibold text-[#171412]">
                          {ROLE_LABELS[entry.actorRole] || "Dueño"}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-[#6E655F]">
                        {new Date(entry.createdAt).toLocaleString("es-AR", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-[#171412] leading-snug">
                      {entry.summary}
                    </p>
                    <p className="text-[11px] font-mono text-[#6E655F] truncate">
                      Usuario: {entry.actorEmail}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

