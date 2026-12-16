/**
 * Sync Status & Queue Inspector Component (`src/components/SyncStatusIndicator.tsx`)
 * Displays live connection, local-first queue count, and an interactive inspection/recovery modal.
 */

import React, { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  Cloud,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  WifiOff,
  X,
  Trash2,
  ShieldAlert,
  Clock,
} from "lucide-react";
import {
  clearQueuedOps,
  describeQueuedSyncOp,
  discardQueuedOp,
  formatSyncErrorExplanation,
  getSyncQueueSnapshotState,
  retrySingleQueuedOp,
  subscribeSyncQueueState,
  type QueuedSyncOp,
  type SyncErrorKind,
  type SyncQueueSnapshotState,
} from "../lib/offlineSyncQueue";
import { syncWithFirebase } from "../services/syncService";
import type { WineItem } from "../types/wine";

interface SyncStatusIndicatorProps {
  uid: string | null;
  getLatestWines?: () => WineItem[];
  onSyncComplete?: () => void;
  syncStatus?: "idle" | "saving" | "saved" | "error";
  syncMessage?: string | null;
  isSuperAdmin?: boolean;
  syncQuotaExceeded?: boolean;
  upgradeUrl?: string;
}

function getErrorBadgeMeta(kind?: SyncErrorKind): {
  label: string;
  className: string;
} {
  switch (kind) {
    case "offline":
      return {
        label: "Sin conexión",
        className: "bg-stone-100 text-stone-700 border-stone-300",
      };
    case "quota":
      return {
        label: "Límite Firebase",
        className: "bg-rose-50 text-rose-800 border-rose-200",
      };
    case "permission":
      return {
        label: "Permiso / Validación",
        className: "bg-amber-50 text-amber-900 border-amber-300",
      };
    case "other":
      return {
        label: "Error de red/servidor",
        className: "bg-orange-50 text-orange-800 border-orange-200",
      };
    default:
      return {
        label: "En espera",
        className: "bg-[#FAF8F5] text-[#6E655F] border-[#E6DFD5]",
      };
  }
}

export const SyncStatusIndicator: React.FC<SyncStatusIndicatorProps> = ({
  uid,
  getLatestWines,
  onSyncComplete,
  syncStatus = "idle",
  syncMessage = null,
  isSuperAdmin = false,
  syncQuotaExceeded = false,
  upgradeUrl,
}) => {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [queueState, setQueueState] = useState<SyncQueueSnapshotState>(() =>
    getSyncQueueSnapshotState(uid || "")
  );
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [retryingOpId, setRetryingOpId] = useState<string | null>(null);
  const [confirmDiscardOpId, setConfirmDiscardOpId] = useState<string | null>(null);
  const [confirmBulkAction, setConfirmBulkAction] = useState<"permission_only" | "all" | null>(
    null
  );
  const [feedbackMsg, setFeedbackMsg] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!uid) {
      setQueueState(getSyncQueueSnapshotState(""));
      return;
    }
    return subscribeSyncQueueState(uid, (nextState) => {
      setQueueState(nextState);
    });
  }, [uid]);

  const triggerSync = useCallback(
    async (targetUid: string) => {
      if (!targetUid || queueState.flushing) return;
      setFeedbackMsg(null);
      const res = await syncWithFirebase(targetUid, getLatestWines, { force: true });
      if (res.success) {
        onSyncComplete?.();
        setFeedbackMsg({
          type: "success",
          text:
            res.uploadedCount > 0
              ? `Se sincronizaron ${res.uploadedCount} elemento(s) con Firebase.`
              : "Toda la información está sincronizada con Firebase.",
        });
      } else {
        setFeedbackMsg({
          type: "error",
          text:
            res.uploadedCount > 0
              ? `Se subieron ${res.uploadedCount} elemento(s), pero quedan ${res.remainingCount} pendiente(s).`
              : res.error || `Quedan ${res.remainingCount} pendiente(s) por sincronizar.`,
        });
      }
    },
    [getLatestWines, onSyncComplete, queueState.flushing]
  );

  const handleRetrySingle = useCallback(
    async (op: QueuedSyncOp) => {
      if (!uid || retryingOpId || queueState.flushing) return;
      setRetryingOpId(op.id);
      setFeedbackMsg(null);
      try {
        const res = await retrySingleQueuedOp(uid, op.id, getLatestWines ?? (() => []));
        if (res.synced) {
          onSyncComplete?.();
          setFeedbackMsg({
            type: "success",
            text: "Elemento sincronizado correctamente con Firebase.",
          });
        } else {
          setFeedbackMsg({
            type: "error",
            text: res.errorMessage || "No se pudo sincronizar este elemento todavía.",
          });
        }
      } finally {
        setRetryingOpId(null);
      }
    },
    [getLatestWines, onSyncComplete, queueState.flushing, retryingOpId, uid]
  );

  const handleDiscardSingle = useCallback(
    async (opId: string) => {
      if (!uid) return;
      await discardQueuedOp(uid, opId);
      setConfirmDiscardOpId(null);
      setFeedbackMsg({
        type: "success",
        text: "Elemento descartado de la cola local.",
      });
    },
    [uid]
  );

  const handleBulkClear = useCallback(
    async (mode: "permission_only" | "all") => {
      if (!uid) return;
      const count = await clearQueuedOps(uid, mode);
      setConfirmBulkAction(null);
      setFeedbackMsg({
        type: "success",
        text:
          count > 0
            ? `Se descartaron ${count} elemento(s) de la cola local.`
            : "No había elementos para limpiar.",
      });
    },
    [uid]
  );

  const pendingCount = queueState.pendingCount;
  const blockedCount = queueState.ops.filter(
    (o) => o.errorKind === "permission" && o.retryCount >= 3
  ).length;
  const permissionOpsCount = queueState.ops.filter((o) => o.errorKind === "permission").length;
  const isQuotaError = queueState.lastErrorKind === "quota" || syncQuotaExceeded;
  const hasLiveError = syncStatus === "error" && isSuperAdmin;
  const isSavingLive = queueState.flushing || syncStatus === "saving";

  return (
    <>
      <div className="flex items-center gap-1.5">
        {!isOnline ? (
          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="h-8 flex items-center gap-1.5 px-2.5 rounded-full bg-[#171412] hover:bg-[#2B2521] text-white text-[11px] font-medium shrink-0 transition-colors whitespace-nowrap"
            title="Sin conexión a internet. Todos tus registros se guardan primero en esta PC. Tocá para ver la cola."
          >
            <WifiOff className="w-3.5 h-3.5 text-[#D49B54] shrink-0" />
            <span>
              Sin red{pendingCount > 0 ? ` · ${pendingCount}` : ""}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setFeedbackMsg(null);
              setConfirmDiscardOpId(null);
              setConfirmBulkAction(null);
              setIsModalOpen(true);
            }}
            className={`h-8 px-2.5 rounded-full border text-[11px] font-medium transition-colors inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap ${
              pendingCount > 0
                ? isQuotaError || blockedCount > 0
                  ? "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] hover:bg-[#FEE2E2]"
                  : "border-[#FCD34D] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7]"
                : hasLiveError
                  ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2]"
                  : isSavingLive
                    ? "border-[#7A1C2E]/25 bg-[#7A1C2E]/5 text-[#7A1C2E] hover:bg-[#7A1C2E]/10"
                    : "border-[#E6DFD5] bg-white text-[#171412] hover:bg-[#F2EEE8]"
            }`}
            title={
              pendingCount > 0
                ? queueState.lastErrorMessage ||
                  `${pendingCount} cambio(s) guardados en esta PC pendientes de subir a Firebase. Tocá para revisar y reintentar.`
                : hasLiveError
                  ? syncMessage || "Error de guardado en Firebase"
                  : syncStatus === "saved" && syncMessage
                    ? syncMessage
                    : "Nube sincronizada con Firebase. Tocá para ver detalles."
            }
          >
            {isSavingLive ? (
              <RefreshCw className="w-3.5 h-3.5 text-[#7A1C2E] animate-spin shrink-0" />
            ) : (pendingCount > 0 && (isQuotaError || blockedCount > 0)) || hasLiveError ? (
              <AlertCircle className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
            ) : pendingCount > 0 ? (
              <Cloud className="w-3.5 h-3.5 text-[#D49B54] shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#1E6B43] shrink-0" />
            )}
            <span className="hidden sm:inline">
              {queueState.flushing
                ? "Sincronizando..."
                : syncStatus === "saving"
                  ? "Guardando..."
                  : pendingCount > 0
                    ? isQuotaError
                      ? `Límite · ${pendingCount} en PC`
                      : `En PC (${pendingCount})`
                    : hasLiveError
                      ? "Error nube"
                      : syncStatus === "saved"
                        ? "Guardado"
                        : "Sincronizado"}
            </span>
            <span className="sm:hidden">
              {isSavingLive
                ? "Guardando"
                : pendingCount > 0
                  ? `${pendingCount} pend.`
                  : hasLiveError
                    ? "Error"
                    : "Nube OK"}
            </span>
          </button>
        )}
      </div>

      {isModalOpen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sync-inspector-title"
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto"
          >
            <div className="relative w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-[#E6DFD5] flex flex-col max-h-[85vh] my-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E6DFD5] bg-[#FAF8F5]">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                    pendingCount > 0
                      ? "bg-amber-100 text-amber-800"
                      : "bg-emerald-100 text-emerald-800"
                  }`}
                >
                  {isOnline ? (
                    pendingCount > 0 ? (
                      <Cloud className="w-5 h-5" />
                    ) : (
                      <CheckCircle2 className="w-5 h-5" />
                    )
                  ) : (
                    <WifiOff className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <h2
                    id="sync-inspector-title"
                    className="text-base font-bold text-[#171412]"
                  >
                    Estado de Sincronización con la Nube
                  </h2>
                  <p className="text-xs text-[#6E655F]">
                    {isOnline ? "Conectado a internet" : "Sin conexión a internet"} ·{" "}
                    {queueState.lastSyncedAt
                      ? `Última subida: ${new Date(queueState.lastSyncedAt).toLocaleTimeString(
                          "es-AR",
                          { hour: "2-digit", minute: "2-digit" }
                        )}`
                      : "Sin subidas recientes en esta sesión"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                aria-label="Cerrar panel de sincronización"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#6E655F] hover:bg-[#E6DFD5]/60 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Summary & Actions Bar */}
            <div className="px-5 py-3.5 border-b border-[#E6DFD5] bg-white flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className={`px-2.5 py-1 rounded-lg font-semibold border ${
                    pendingCount > 0
                      ? "bg-amber-50 border-amber-200 text-amber-900"
                      : "bg-emerald-50 border-emerald-200 text-emerald-800"
                  }`}
                >
                  {pendingCount === 0
                    ? "0 pendientes"
                    : `${pendingCount} operación(es) en cola local`}
                </span>
                {blockedCount > 0 && (
                  <span className="px-2.5 py-1 rounded-lg font-semibold bg-rose-50 border border-rose-200 text-rose-800 inline-flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    {blockedCount} con error repetido
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {pendingCount > 0 && (
                  <button
                    type="button"
                    disabled={!uid || !isOnline || queueState.flushing}
                    onClick={() => uid && void triggerSync(uid)}
                    className="px-3.5 py-2 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shadow-xs"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${queueState.flushing ? "animate-spin" : ""}`}
                    />
                    <span>{queueState.flushing ? "Reintentando..." : "Reintentar todo ahora"}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-[#FAF8F5]/40">
              {hasLiveError && syncMessage && (
                <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs font-medium text-rose-900 flex flex-wrap items-center justify-between gap-2">
                  <span>{syncMessage}</span>
                  {syncQuotaExceeded && upgradeUrl && (
                    <a
                      href={upgradeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline font-semibold text-[#7A1C2E]"
                    >
                      Ampliar plan en Firebase
                    </a>
                  )}
                </div>
              )}

              {feedbackMsg && (
                <div
                  className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
                    feedbackMsg.type === "success"
                      ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                      : "bg-rose-50 border-rose-200 text-rose-900"
                  }`}
                >
                  <span>{feedbackMsg.text}</span>
                  <button
                    type="button"
                    onClick={() => setFeedbackMsg(null)}
                    className="text-current opacity-70 hover:opacity-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {pendingCount === 0 ? (
                <div className="p-8 bg-white rounded-xl border border-[#E6DFD5] text-center space-y-2">
                  <CheckCircle2 className="w-9 h-9 text-[#1E6B43] mx-auto" />
                  <p className="text-sm font-bold text-[#171412]">
                    Todo sincronizado con Firebase
                  </p>
                  <p className="text-xs text-[#6E655F] max-w-md mx-auto">
                    No hay ventas, movimientos de caja ni cambios guardados únicamente en esta PC. Cualquier cuenta conectada de tu comercio ve la información actualizada.
                  </p>
                </div>
              ) : (
                <>
                  <div className="p-3 rounded-xl bg-white border border-[#E6DFD5] text-xs text-[#6E655F] space-y-1">
                    <p className="font-semibold text-[#171412]">
                      ¿Por qué aparecen operaciones pendientes?
                    </p>
                    <p>
                      CavaScan guarda primero en este equipo para no frenar el cobro si se corta internet. Si un registro falló por permisos o formato anterior, podés presionar <strong>Reintentar todo ahora</strong> o revisar el motivo individual debajo.
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    {queueState.ops.map((op) => {
                      const desc = describeQueuedSyncOp(op);
                      const badge = getErrorBadgeMeta(op.errorKind);
                      const isRetryingThis = retryingOpId === op.id;
                      const isConfirmingDiscard = confirmDiscardOpId === op.id;
                      return (
                        <div
                          key={op.id}
                          className="p-3.5 bg-white rounded-xl border border-[#E6DFD5] space-y-2"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#FAF8F5] border border-[#E6DFD5] text-[#57534E]">
                                  {desc.category}
                                </span>
                                <span
                                  className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${badge.className}`}
                                >
                                  {badge.label}
                                </span>
                                {op.retryCount > 0 && (
                                  <span className="text-[10px] text-[#8C7E72] inline-flex items-center gap-0.5">
                                    <Clock className="w-3 h-3" />
                                    {op.retryCount} reintento(s)
                                  </span>
                                )}
                              </div>
                              <p className="text-sm font-bold text-[#171412] truncate">
                                {desc.title}
                              </p>
                              {desc.detail && (
                                <p className="text-xs text-[#6E655F]">{desc.detail}</p>
                              )}
                              <p className="text-[11px] text-[#8C7E72]">
                                Creado:{" "}
                                {new Date(op.createdAt).toLocaleString("es-AR", {
                                  dateStyle: "short",
                                  timeStyle: "short",
                                })}
                              </p>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={!isOnline || isRetryingThis || queueState.flushing}
                                onClick={() => void handleRetrySingle(op)}
                                className="px-2.5 py-1.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] disabled:opacity-50 text-xs font-semibold text-[#171412] inline-flex items-center gap-1"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 text-[#7A1C2E] ${
                                    isRetryingThis ? "animate-spin" : ""
                                  }`}
                                />
                                <span>{isRetryingThis ? "Subiendo..." : "Reintentar"}</span>
                              </button>

                              {!isConfirmingDiscard ? (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDiscardOpId(op.id)}
                                  title="Descartar de la cola local"
                                  className="px-2.5 py-1.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-rose-50 hover:border-rose-200 text-xs font-medium text-rose-700 inline-flex items-center gap-1"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Descartar</span>
                                </button>
                              ) : (
                                <div className="flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleDiscardSingle(op.id)}
                                    className="text-[11px] font-bold text-rose-700 hover:underline"
                                  >
                                    Confirmar
                                  </button>
                                  <span className="text-rose-300">|</span>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDiscardOpId(null)}
                                    className="text-[11px] text-[#6E655F] hover:text-[#171412]"
                                  >
                                    No
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          {(op.lastError || op.errorKind) && (
                            <div className="p-2 rounded-lg bg-[#FAF8F5] border border-[#E6DFD5] text-[11px] text-[#57534E] break-words">
                              <span className="font-semibold text-[#171412]">Motivo: </span>
                              {formatSyncErrorExplanation(op.errorKind, op.lastError)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {/* Footer with safe bulk cleanup */}
            <div className="px-5 py-3 border-t border-[#E6DFD5] bg-[#FAF8F5] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {pendingCount > 0 && permissionOpsCount > 0 && confirmBulkAction !== "permission_only" && (
                  <button
                    type="button"
                    onClick={() => setConfirmBulkAction("permission_only")}
                    className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900"
                  >
                    Limpiar bloqueados ({permissionOpsCount})
                  </button>
                )}
                {pendingCount > 0 && confirmBulkAction !== "all" && (
                  <button
                    type="button"
                    onClick={() => setConfirmBulkAction("all")}
                    className="px-3 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-xs font-medium text-rose-700"
                  >
                    Vaciar cola local
                  </button>
                )}
                {confirmBulkAction && (
                  <div className="flex items-center gap-2 bg-rose-50 border border-rose-200 rounded-lg px-3 py-1.5 text-xs">
                    <span className="text-rose-900 font-medium">
                      {confirmBulkAction === "permission_only"
                        ? "¿Descartar solo los ítems con error de permiso/validación?"
                        : "¿Descartar TODA la cola sin subir a la nube?"}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleBulkClear(confirmBulkAction)}
                      className="font-bold text-rose-700 hover:underline"
                    >
                      Sí, limpiar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBulkAction(null)}
                      className="text-[#6E655F] hover:text-[#171412]"
                    >
                      Cancelar
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] transition-colors ml-auto"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};
