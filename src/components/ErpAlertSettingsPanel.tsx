import { useEffect, useState } from "react";
import { BellRing, Check, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import {
  DEFAULT_ERP_ALERT_CONFIG,
  sanitizeErpAlertConfig,
  type ErpAlertConfig,
} from "../types/erp";

interface ErpAlertSettingsPanelProps {
  scope: "suppliers" | "customers";
  config: ErpAlertConfig;
  onSaveConfig: (next: ErpAlertConfig) => Promise<void>;
  onClose: () => void;
}

const DAY_PRESETS = [3, 7, 15, 30] as const;

export default function ErpAlertSettingsPanel({
  scope,
  config,
  onSaveConfig,
  onClose,
}: ErpAlertSettingsPanelProps) {
  const [draft, setDraft] = useState<ErpAlertConfig>(() => sanitizeErpAlertConfig(config));
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDraft(sanitizeErpAlertConfig(config));
  }, [config]);

  const isSuppliers = scope === "suppliers";
  const checksEnabled = isSuppliers
    ? draft.suppliersChecksEnabled
    : draft.customersChecksEnabled;
  const checksDays = isSuppliers
    ? draft.suppliersChecksDays
    : draft.customersChecksDays;
  const debtsEnabled = isSuppliers
    ? draft.suppliersDebtsEnabled
    : draft.customersDebtsEnabled;
  const debtsDays = isSuppliers ? draft.suppliersDebtsDays : draft.customersDebtsDays;
  const overdueEnabled = isSuppliers
    ? draft.suppliersOverdueEnabled
    : draft.customersOverdueEnabled;

  const updateField = <K extends keyof ErpAlertConfig>(
    key: K,
    value: ErpAlertConfig[K]
  ) => {
    setSavedNotice(false);
    setDraft((prev) => sanitizeErpAlertConfig({ ...prev, [key]: value }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      await onSaveConfig(sanitizeErpAlertConfig(draft));
      setSavedNotice(true);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setSavedNotice(false);
    setDraft((prev) =>
      sanitizeErpAlertConfig(
        isSuppliers
          ? {
              ...prev,
              suppliersChecksEnabled: DEFAULT_ERP_ALERT_CONFIG.suppliersChecksEnabled,
              suppliersChecksDays: DEFAULT_ERP_ALERT_CONFIG.suppliersChecksDays,
              suppliersDebtsEnabled: DEFAULT_ERP_ALERT_CONFIG.suppliersDebtsEnabled,
              suppliersDebtsDays: DEFAULT_ERP_ALERT_CONFIG.suppliersDebtsDays,
              suppliersOverdueEnabled: DEFAULT_ERP_ALERT_CONFIG.suppliersOverdueEnabled,
            }
          : {
              ...prev,
              customersChecksEnabled: DEFAULT_ERP_ALERT_CONFIG.customersChecksEnabled,
              customersChecksDays: DEFAULT_ERP_ALERT_CONFIG.customersChecksDays,
              customersDebtsEnabled: DEFAULT_ERP_ALERT_CONFIG.customersDebtsEnabled,
              customersDebtsDays: DEFAULT_ERP_ALERT_CONFIG.customersDebtsDays,
              customersOverdueEnabled: DEFAULT_ERP_ALERT_CONFIG.customersOverdueEnabled,
            }
      )
    );
  };

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      className="bg-[#FAF8F5] border border-[#DFD6C7] rounded-2xl p-4 sm:p-5 flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6DFD5]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#171412]">
              Configuración de alertas visuales ·{" "}
              {isSuppliers ? "Proveedores" : "Clientes"}
            </h3>
            <p className="text-[11px] text-[#6E655F]">
              Definí cuántos días antes resaltar cheques diferidos y deudas próximas a su vencimiento en la vista de pagos y listados.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar configuración de alertas"
          className="h-8 w-8 rounded-lg border border-[#E6DFD5] bg-white text-[#6E655F] hover:text-[#171412] flex items-center justify-center"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {/* Cheques diferidos */}
        <div className="bg-white border border-[#E6DFD5] rounded-xl p-3.5 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="text-xs font-semibold text-[#171412] block">
                Cheques diferidos
              </span>
              <span className="text-[11px] text-[#6E655F]">
                {isSuppliers
                  ? "Alertar cheques emitidos cuya fecha de cobro esté próxima."
                  : "Alertar cheques recibidos de clientes próximos a acreditarse."}
              </span>
            </div>
            <label className="inline-flex items-center gap-1.5 cursor-pointer shrink-0 select-none">
              <input
                type="checkbox"
                checked={checksEnabled}
                onChange={(e) =>
                  updateField(
                    isSuppliers ? "suppliersChecksEnabled" : "customersChecksEnabled",
                    e.target.checked
                  )
                }
                className="w-4 h-4 accent-[#7A1C2E]"
              />
              <span className="text-[11px] font-semibold text-[#171412]">
                {checksEnabled ? "Activa" : "Inactiva"}
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#6E655F] mr-1">Anticipación:</span>
            {DAY_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={!checksEnabled}
                onClick={() =>
                  updateField(
                    isSuppliers ? "suppliersChecksDays" : "customersChecksDays",
                    preset
                  )
                }
                className={`min-h-[28px] px-2.5 rounded-lg text-[11px] font-mono font-semibold border transition-colors disabled:opacity-40 ${
                  checksDays === preset
                    ? "bg-[#7A1C2E] border-[#7A1C2E] text-white"
                    : "bg-[#FAF8F5] border-[#E6DFD5] text-[#171412] hover:bg-[#F2EEE8]"
                }`}
              >
                {preset}d
              </button>
            ))}
            <div className="inline-flex items-center gap-1 ml-auto">
              <input
                type="number"
                min={1}
                max={90}
                disabled={!checksEnabled}
                value={checksDays}
                onChange={(e) =>
                  updateField(
                    isSuppliers ? "suppliersChecksDays" : "customersChecksDays",
                    Math.min(90, Math.max(1, Number(e.target.value) || 1))
                  )
                }
                className="w-16 min-h-[28px] px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-center text-[#171412] disabled:opacity-40"
              />
              <span className="text-[11px] text-[#6E655F]">días</span>
            </div>
          </div>
        </div>

        {/* Deudas por vencer */}
        <div className="bg-white border border-[#E6DFD5] rounded-xl p-3.5 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="text-xs font-semibold text-[#171412] block">
                Deudas próximas a vencer
              </span>
              <span className="text-[11px] text-[#6E655F]">
                {isSuppliers
                  ? "Resaltar boletas con saldo pendiente dentro de la ventana."
                  : "Resaltar fiados o cuentas corrientes próximas a su fecha límite."}
              </span>
            </div>
            <label className="inline-flex items-center gap-1.5 cursor-pointer shrink-0 select-none">
              <input
                type="checkbox"
                checked={debtsEnabled}
                onChange={(e) =>
                  updateField(
                    isSuppliers ? "suppliersDebtsEnabled" : "customersDebtsEnabled",
                    e.target.checked
                  )
                }
                className="w-4 h-4 accent-[#7A1C2E]"
              />
              <span className="text-[11px] font-semibold text-[#171412]">
                {debtsEnabled ? "Activa" : "Inactiva"}
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#6E655F] mr-1">Ventana:</span>
            {DAY_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={!debtsEnabled}
                onClick={() =>
                  updateField(
                    isSuppliers ? "suppliersDebtsDays" : "customersDebtsDays",
                    preset
                  )
                }
                className={`min-h-[28px] px-2.5 rounded-lg text-[11px] font-mono font-semibold border transition-colors disabled:opacity-40 ${
                  debtsDays === preset
                    ? "bg-[#7A1C2E] border-[#7A1C2E] text-white"
                    : "bg-[#FAF8F5] border-[#E6DFD5] text-[#171412] hover:bg-[#F2EEE8]"
                }`}
              >
                {preset}d
              </button>
            ))}
            <div className="inline-flex items-center gap-1 ml-auto">
              <input
                type="number"
                min={1}
                max={90}
                disabled={!debtsEnabled}
                value={debtsDays}
                onChange={(e) =>
                  updateField(
                    isSuppliers ? "suppliersDebtsDays" : "customersDebtsDays",
                    Math.min(90, Math.max(1, Number(e.target.value) || 1))
                  )
                }
                className="w-16 min-h-[28px] px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-mono text-center text-[#171412] disabled:opacity-40"
              />
              <span className="text-[11px] text-[#6E655F]">días</span>
            </div>
          </div>
        </div>
      </div>

      {/* Overdue toggle + actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <label className="inline-flex items-center gap-2 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={overdueEnabled}
            onChange={(e) =>
              updateField(
                isSuppliers ? "suppliersOverdueEnabled" : "customersOverdueEnabled",
                e.target.checked
              )
            }
            className="w-4 h-4 accent-[#B91C1C]"
          />
          <span className="text-xs font-medium text-[#171412]">
            Resaltar también deudas y cheques ya vencidos en rojo
          </span>
        </label>

        <div className="flex flex-wrap items-center gap-2">
          {savedNotice && (
            <span className="text-xs font-semibold text-[#1E6B43] inline-flex items-center gap-1">
              <BellRing className="w-3.5 h-3.5" />
              Preferencias guardadas
            </span>
          )}
          <button
            type="button"
            onClick={handleReset}
            className="min-h-[34px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#6E655F] hover:text-[#171412] inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Por defecto (7 días)</span>
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[34px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{saving ? "Guardando..." : "Guardar alertas"}</span>
          </button>
        </div>
      </div>
    </form>
  );
}
