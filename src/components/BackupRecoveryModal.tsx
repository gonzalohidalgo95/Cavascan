import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Cloud,
  Download,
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
import { formatFirestoreUserError } from "../lib/firebase";

interface BackupRecoveryModalProps {
  uid: string;
  userEmail: string;
  wines: WineItem[];
  lists: CustomWineList[];
  onClose: () => void;
}

export default function BackupRecoveryModal({
  uid,
  userEmail,
  wines,
  lists,
  onClose,
}: BackupRecoveryModalProps) {
  const [backups, setBackups] = useState<BackupSnapshotSummary[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(true);
  const [creating, setCreating] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [report, setReport] = useState<BackupVerificationReport | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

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
      setFeedback({
        type: "ok",
        text:
          res.restoredWines + res.restoredLists + res.restoredEntries === 0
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
      aria-label="Respaldos y persistencia en la nube"
    >
      <div className="bg-[#FAF8F5] w-full sm:max-w-xl max-h-[92vh] rounded-t-3xl sm:rounded-2xl border border-[#E6DFD5] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-5 py-4 bg-white border-b border-[#E6DFD5] flex items-center justify-between shrink-0">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold text-[#171412]">
              Base de datos y copias de seguridad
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

        <div className="p-5 flex flex-col gap-4 overflow-y-auto">
          <div className="bg-white border border-[#E6DFD5] rounded-xl p-4 flex flex-col gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-[#1E6B43]/10 text-[#1E6B43] flex items-center justify-center shrink-0">
                <Cloud className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#171412]">
                  Persistencia permanente activa
                </p>
                <p className="text-xs text-[#6E655F] mt-0.5 leading-relaxed">
                  Todos tus vinos, precios, listados personalizados y copias de respaldo se guardan en tiempo real en Firestore y quedan disponibles al recargar o iniciar sesión desde otro dispositivo.
                </p>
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
                          {b.wineCount} productos · {b.listCount} listados · {b.totalBottles} botellas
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
      </div>
    </div>
  );
}
