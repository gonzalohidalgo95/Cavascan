import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Play,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import type { SaasTenant } from "../types/saas";
import {
  executeIdempotentTenantMigration,
  exportTenantFullBackupJson,
  runTenantMigrationDryRun,
  type MigrationExecuteProgress,
  type MigrationExecuteResult,
  type TenantMigrationDryRunReport,
} from "../lib/migrationDryRun";

interface TenantMigrationModalProps {
  tenantUid: string;
  ownerEmail: string;
  displayName: string;
  tenant: SaasTenant | null;
  onClose: () => void;
}

export default function TenantMigrationModal({
  tenantUid,
  ownerEmail,
  displayName,
  tenant,
  onClose,
}: TenantMigrationModalProps) {
  const [backingUp, setBackingUp] = useState(false);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [dryRunReport, setDryRunReport] = useState<TenantMigrationDryRunReport | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [progress, setProgress] = useState<MigrationExecuteProgress | null>(null);
  const [result, setResult] = useState<MigrationExecuteResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleBackup = async () => {
    setError(null);
    setBackingUp(true);
    try {
      const res = await exportTenantFullBackupJson(tenantUid);
      setBackupNotice(`Respaldo descargado (${res.totalDocs} documentos en ${res.fileName}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo descargar el respaldo JSON.");
    } finally {
      setBackingUp(false);
    }
  };

  const handleDryRun = async () => {
    setError(null);
    setResult(null);
    setSimulating(true);
    try {
      const report = await runTenantMigrationDryRun(tenantUid);
      setDryRunReport(report);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo simular la migración.");
    } finally {
      setSimulating(false);
    }
  };

  const handleExecuteMigration = async () => {
    if (!confirmed) return;
    setError(null);
    setMigrating(true);
    setProgress(null);
    try {
      const res = await executeIdempotentTenantMigration({
        tenantUid,
        ownerEmail,
        displayName,
        tenant,
        confirmedByUser: true,
        onProgress: (p) => setProgress(p),
      });
      setResult(res);
      const updatedReport = await runTenantMigrationDryRun(tenantUid);
      setDryRunReport(updatedReport);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo ejecutar la migración.");
    } finally {
      setMigrating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tenant-migration-title"
    >
      <div className="bg-white w-full sm:max-w-3xl rounded-t-3xl sm:rounded-2xl border border-[#E6DFD5] shadow-xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E6DFD5] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <Database className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id="tenant-migration-title" className="text-lg font-semibold text-[#171412] leading-tight">
                Migración a Espacio Multi-Comercio Aislado
              </h2>
              <p className="text-xs text-[#6E655F] truncate">
                Simulación Dry-Run previa, respaldo JSON e idempotencia sin borrar datos originales
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar asistente de migración"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#6E655F] hover:bg-[#FAF8F5]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex flex-col gap-4">
          <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 text-xs text-[#57504B] leading-relaxed">
            <div className="flex items-center gap-2 font-semibold text-[#171412] mb-1">
              <ShieldCheck className="w-4 h-4 text-[#1E6B43]" />
              <span>Política de migración segura</span>
            </div>
            Los registros históricos se copian hacia{" "}
            <code className="font-mono text-[#7A1C2E]">comercios/{tenantUid}/*</code>{" "}
            de forma idempotente (lotes de hasta 400 docs). Las colecciones originales no se borran automáticamente y el POS/facturación actual sigue funcionando sin cortes.
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={backingUp || migrating}
              onClick={() => void handleBackup()}
              className="min-h-[42px] px-4 rounded-xl border border-[#D6CDC1] bg-white hover:bg-[#FAF8F5] text-xs font-semibold text-[#171412] inline-flex items-center gap-2 disabled:opacity-50"
            >
              {backingUp ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4 text-[#7A1C2E]" />}
              <span>1. Descargar respaldo completo (.json)</span>
            </button>

            <button
              type="button"
              disabled={simulating || migrating}
              onClick={() => void handleDryRun()}
              className="min-h-[42px] px-4 rounded-xl bg-[#171412] hover:bg-[#2F2A26] text-xs font-semibold text-white inline-flex items-center gap-2 disabled:opacity-50"
            >
              {simulating ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              <span>2. Simular migración (Dry-Run)</span>
            </button>
          </div>

          {backupNotice && (
            <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2.5 text-xs text-[#065F46] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{backupNotice}</span>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs text-[#B91C1C] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {dryRunReport && (
            <div className="border border-[#E6DFD5] rounded-2xl overflow-hidden">
              <div className="px-4 py-3 bg-[#FAF8F5] border-b border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#171412]">
                  Resultado de simulación (0 escrituras realizadas)
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                  <span className="px-2 py-0.5 rounded-md bg-white border border-[#E6DFD5]">
                    Origen: <strong>{dryRunReport.totalLegacyDocs}</strong>
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]">
                    Ya migrados: <strong>{dryRunReport.totalAlreadyInV2}</strong>
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]">
                    Por copiar: <strong>{dryRunReport.totalToCopy}</strong>
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E6DFD5] bg-white text-[#6E655F]">
                      <th className="py-2 px-3">Colección</th>
                      <th className="py-2 px-3 text-right">Origen</th>
                      <th className="py-2 px-3 text-right">En V2</th>
                      <th className="py-2 px-3 text-right">A copiar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dryRunReport.collections.map((row) => (
                      <tr key={row.key} className="border-b border-[#F2EEE8] last:border-b-0">
                        <td className="py-2 px-3 font-medium text-[#171412]">
                          {row.label}
                          <span className="block text-[10px] font-mono text-[#8C827A]">
                            {row.legacyCollection} → comercios/{tenantUid.slice(0, 6)}…/{row.v2Subcollection}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{row.legacyCount}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[#1E6B43]">
                          {row.alreadyInV2Count}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-[#7A1C2E]">
                          {row.toCopyCount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="px-4 py-2.5 bg-[#FAF8F5] border-t border-[#E6DFD5] text-[11px] text-[#57504B]">
                Candidatos descriptivos detectados en artículos: <strong>{dryRunReport.globalCatalogCandidates.withValidEan}</strong> con EAN válido ·{" "}
                <strong>{dryRunReport.globalCatalogCandidates.withFallbackKey}</strong> con clave de respaldo (<code className="font-mono">k_…</code>).
              </div>
            </div>
          )}

          {dryRunReport && (
            <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-3">
              <label className="flex items-start gap-2.5 text-xs text-[#171412] cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="w-4 h-4 accent-[#7A1C2E] mt-0.5 shrink-0"
                />
                <span>
                  Confirmo copiar los <strong>{dryRunReport.totalToCopy}</strong> documento(s) faltante(s) al esquema aislado sin borrar ningún dato original.
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!confirmed || migrating || dryRunReport.totalToCopy === 0}
                  onClick={() => void handleExecuteMigration()}
                  className="min-h-[42px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
                >
                  {migrating ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Database className="w-4 h-4" />}
                  <span>
                    {migrating
                      ? "Migrando en lotes..."
                      : dryRunReport.totalToCopy === 0
                        ? "Todo ya está sincronizado en V2"
                        : `3. Ejecutar migración idempotente (${dryRunReport.totalToCopy})`}
                  </span>
                </button>

                {progress && (
                  <span className="text-xs text-[#57504B] tabular-nums">
                    Lote #{progress.batchNumber} ({progress.collectionLabel}): {progress.processed} / {progress.totalToCopy}
                  </span>
                )}
              </div>
            </div>
          )}

          {result && (
            <div
              className={`rounded-xl border p-3.5 text-xs ${
                result.errors.length > 0 || result.stoppedByQuota
                  ? "bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]"
                  : "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
              }`}
            >
              <p className="font-semibold">
                Migración finalizada: {result.copied} copiado(s), {result.skippedAlreadyExisting} ya existentes omitidos. Los originales permanecen intactos.
              </p>
              {result.errors.map((e, idx) => (
                <p key={idx} className="mt-1">
                  • {e}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
