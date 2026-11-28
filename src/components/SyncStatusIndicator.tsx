/**
 * Sync Status & Manual Backup Component (`src/components/SyncStatusIndicator.tsx`)
 * Displays live connection, local-first queue count, and manual retry button.
 */

import React, { useState, useEffect, useCallback } from "react";
import { Cloud, RefreshCw, CheckCircle2, AlertCircle, WifiOff } from "lucide-react";
import {
  getSyncQueueSnapshotState,
  subscribeSyncQueueState,
  type SyncQueueSnapshotState,
} from "../lib/offlineSyncQueue";
import { syncWithFirebase } from "../services/syncService";
import type { WineItem } from "../types/wine";

interface SyncStatusIndicatorProps {
  uid: string | null;
  getLatestWines?: () => WineItem[];
  onSyncComplete?: () => void;
}

export const SyncStatusIndicator: React.FC<SyncStatusIndicatorProps> = ({
  uid,
  getLatestWines,
  onSyncComplete,
}) => {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [queueState, setQueueState] = useState<SyncQueueSnapshotState>(() =>
    getSyncQueueSnapshotState(uid || "")
  );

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
      const res = await syncWithFirebase(targetUid, getLatestWines, { force: true });
      if (res.success) {
        onSyncComplete?.();
      }
    },
    [getLatestWines, onSyncComplete, queueState.flushing]
  );

  const pendingCount = queueState.pendingCount;
  const isQuotaError = queueState.lastErrorKind === "quota";

  if (!isOnline) {
    return (
      <div
        className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#171412] text-white text-xs font-medium shrink-0"
        title="Sin conexión a internet. Todos tus registros se guardan primero en esta PC."
      >
        <WifiOff className="w-3.5 h-3.5 text-[#D49B54] shrink-0" />
        <span>
          Sin internet{pendingCount > 0 ? ` · ${pendingCount} en PC` : " · Guardado en PC"}
        </span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => uid && void triggerSync(uid)}
        disabled={queueState.flushing || !uid}
        className={`min-h-[36px] px-3 rounded-lg border text-xs font-medium transition-colors inline-flex items-center gap-1.5 shrink-0 ${
          pendingCount > 0
            ? isQuotaError
              ? "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] hover:bg-[#FEE2E2]"
              : "border-[#FCD34D] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7]"
            : "border-[#E6DFD5] bg-white text-[#171412] hover:bg-[#F2EEE8]"
        }`}
        title={
          pendingCount > 0
            ? queueState.lastErrorMessage ||
              `${pendingCount} cambio(s) guardados en esta PC pendientes de subir a Firebase. Tocá para reintentar.`
            : "Sincronización al día con Firebase"
        }
      >
        {queueState.flushing ? (
          <RefreshCw className="w-3.5 h-3.5 text-[#7A1C2E] animate-spin shrink-0" />
        ) : pendingCount > 0 && isQuotaError ? (
          <AlertCircle className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
        ) : pendingCount > 0 ? (
          <Cloud className="w-3.5 h-3.5 text-[#D49B54] shrink-0" />
        ) : (
          <CheckCircle2 className="w-3.5 h-3.5 text-[#1E6B43] shrink-0" />
        )}
        <span className="hidden sm:inline">
          {queueState.flushing
            ? "Sincronizando..."
            : pendingCount > 0
              ? isQuotaError
                ? `Límite Firebase · ${pendingCount} en PC`
                : `En PC (${pendingCount} pend.) · Reintentar`
              : "Sincronizado"}
        </span>
        <span className="sm:hidden">
          {queueState.flushing
            ? "Sync..."
            : pendingCount > 0
              ? `${pendingCount} pend.`
              : "Sync OK"}
        </span>
      </button>
    </div>
  );
};
