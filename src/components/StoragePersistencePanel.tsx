import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  HardDrive,
  MonitorDown,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";
import { useStoragePersistence } from "../hooks/useStoragePersistence";
import { formatStorageBytes } from "../lib/storagePersistence";

interface StoragePersistencePanelProps {
  localProductCount?: number;
  pendingSyncCount?: number;
  surface?: "cream" | "white";
}

export default function StoragePersistencePanel({
  localProductCount,
  pendingSyncCount,
  surface = "white",
}: StoragePersistencePanelProps) {
  const { status, requesting, requestPersist } = useStoragePersistence();
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [manualFeedback, setManualFeedback] = useState<string | null>(null);

  const handleProtectClick = async () => {
    setManualFeedback(null);
    const updated = await requestPersist();
    if (updated.persisted) {
      setManualFeedback(
        "Almacenamiento protegido: el navegador no eliminará tus datos locales automáticamente."
      );
    } else if (!updated.supported || updated.attemptState === "unsupported") {
      setManualFeedback(
        "Este navegador no expone la API de almacenamiento persistente; usá los respaldos en la nube y JSON."
      );
    } else if (!isInstalled) {
      setManualFeedback(
        "El navegador mantiene protección estándar en pestaña web. Al instalar la app como PWA suele otorgar protección permanente."
      );
    } else {
      setManualFeedback(
        "El navegador mantuvo el modo estándar por política local del sistema. Tus datos siguen respaldados en la nube."
      );
    }
  };

  const handleInstallClick = async () => {
    if (isInstallable) {
      const ok = await install();
      if (ok) {
        await requestPersist();
      }
    }
  };

  const isChecking = status.attemptState === "checking" || requesting;
  const pct =
    status.usagePercent !== null
      ? Math.max(status.usageBytes && status.usageBytes > 0 ? 1 : 0, Math.round(status.usagePercent * 10) / 10)
      : null;

  const containerClass =
    surface === "cream"
      ? "rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-3"
      : "rounded-xl border border-[#E6DFD5] bg-white p-4 flex flex-col gap-3";

  return (
    <div className={containerClass}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              status.persisted
                ? "bg-[#1E6B43]/10 text-[#1E6B43]"
                : status.attemptState === "unsupported"
                  ? "bg-[#F2EEE8] text-[#6E655F]"
                  : "bg-[#FFFBEB] text-[#9A5B13]"
            }`}
          >
            {status.persisted ? (
              <ShieldCheck className="w-4 h-4" />
            ) : status.attemptState === "unsupported" ? (
              <HardDrive className="w-4 h-4" />
            ) : (
              <AlertCircle className="w-4 h-4" />
            )}
          </div>

          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#171412] leading-snug">
              {status.persisted
                ? "IndexedDB protegido contra borrado automático"
                : status.attemptState === "unsupported"
                  ? "Almacenamiento local estándar"
                  : "Protección persistente pendiente de aprobación"}
            </p>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6E655F] mt-0.5">
              <span>
                {isInstalled || status.isStandalonePwa
                  ? "App instalada en dispositivo"
                  : "Ejecutándose en navegador"}
              </span>
              {typeof localProductCount === "number" && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {localProductCount} artículos en caché
                  </span>
                </>
              )}
              {typeof pendingSyncCount === "number" && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {pendingSyncCount} pendiente(s) de nube
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {status.estimateApiAvailable &&
        (status.usageBytes !== null || status.quotaBytes !== null) && (
          <div className="flex flex-col gap-1.5 pt-1 border-t border-[#E6DFD5]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#6E655F]">Espacio local asignado al equipo</span>
              <span className="font-mono tabular-nums font-medium text-[#171412]">
                {formatStorageBytes(status.usageBytes)} usados /{" "}
                {formatStorageBytes(status.quotaBytes)} disponibles
                {pct !== null ? ` (${pct}%)` : ""}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#E6DFD5] overflow-hidden">
              <div
                className={`h-full transition-all duration-200 ${
                  status.persisted ? "bg-[#1E6B43]" : "bg-[#7A1C2E]"
                }`}
                style={{ width: `${Math.min(100, Math.max(2, pct ?? 2))}%` }}
              />
            </div>
          </div>
        )}

      <p className="text-xs text-[#6E655F] leading-relaxed">
        {status.persisted
          ? "El navegador bloqueó la limpieza automática de IndexedDB aunque el equipo quede con poco disco, conservando inventario, ventas offline y sesión."
          : "Si la PC se queda sin espacio, algunos navegadores pueden limpiar cachés no persistentes. Al instalar la app como PWA o solicitar protección, se blinda el almacenamiento local."}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={isChecking || !status.supported}
          onClick={() => void handleProtectClick()}
          className="min-h-[40px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-[#7A1C2E] ${isChecking ? "animate-spin" : ""}`}
          />
          <span>
            {isChecking
              ? "Verificando..."
              : status.persisted
                ? "Verificar protección"
                : "Proteger almacenamiento ahora"}
          </span>
        </button>

        {!isInstalled && !status.isStandalonePwa && isInstallable && (
          <button
            type="button"
            onClick={() => void handleInstallClick()}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <MonitorDown className="w-3.5 h-3.5" />
            <span>Instalar app en escritorio</span>
          </button>
        )}
      </div>

      {!isInstalled && !status.isStandalonePwa && !isInstallable && !status.persisted && (
        <p className="text-[11px] text-[#6E655F]">
          {isIOS
            ? "En iPhone/iPad: Compartir → Agregar a inicio para proteger el uso sin conexión."
            : isInIframe
              ? "Abrí CavaScan en una pestaña directa de Chrome/Edge e instalala desde la barra de direcciones para maximizar la persistencia."
              : "Tip: desde el menú de Chrome/Edge → Instalar CavaScan activás la app de escritorio y la máxima prioridad de retención local."}
        </p>
      )}

      {manualFeedback && (
        <div
          className={`rounded-xl px-3 py-2 text-xs font-medium border flex items-start gap-2 ${
            status.persisted
              ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
              : "bg-white border-[#E6DFD5] text-[#171412]"
          }`}
        >
          {status.persisted ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#1E6B43]" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#9A5B13]" />
          )}
          <span>{manualFeedback}</span>
        </div>
      )}
    </div>
  );
}
