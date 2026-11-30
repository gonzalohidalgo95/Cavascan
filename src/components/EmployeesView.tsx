import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Lock,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  addTenantEmployee,
  removeTenantEmployee,
  toggleTenantEmployeeActive,
  updateEmployeeGranularPermissions,
} from "../lib/saasStore";
import { logTenantAuditEvent } from "../lib/auditLogStore";
import { formatFirestoreUserError } from "../lib/firebase";
import {
  DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS,
  GRANULAR_MODULE_DEFINITIONS,
  validateCanAddEmployee,
  type EmployeeLink,
  type GranularPermissionsMap,
  type SaasTenant,
} from "../types/saas";

interface EmployeesViewProps {
  ownerUid: string;
  ownerEmail: string;
  ownerStoreName: string;
  tenant: SaasTenant | null;
  employees: EmployeeLink[];
  isSuperAdmin: boolean;
  actorUid?: string;
  actorEmail?: string;
  actorRole?: "owner" | "employee" | "superadmin";
}

export default function EmployeesView({
  ownerUid,
  ownerEmail,
  ownerStoreName,
  tenant,
  employees,
  isSuperAdmin,
  actorUid,
  actorEmail,
  actorRole,
}: EmployeesViewProps) {
  const [employeeEmail, setEmployeeEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const [editingGranularEmp, setEditingGranularEmp] = useState<EmployeeLink | null>(null);
  const [tempGranular, setTempGranular] = useState<GranularPermissionsMap | null>(null);
  const [savingGranular, setSavingGranular] = useState(false);

  const maxEmployees = tenant?.limite_empleados ?? 2;
  const quotaCheck = validateCanAddEmployee(
    tenant,
    employees.length,
    isSuperAdmin
  );

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setErrorMsg(null);
    setOkMsg(null);

    if (!quotaCheck.ok) {
      setErrorMsg(quotaCheck.message);
      return;
    }

    setSaving(true);
    try {
      const created = await addTenantEmployee({
        ownerUid,
        ownerEmail,
        ownerStoreName,
        employeeEmail,
        displayName,
      });
      void logTenantAuditEvent({
        ownerId: ownerUid,
        actorUid: actorUid || ownerUid,
        actorEmail: actorEmail || ownerEmail,
        actorRole: actorRole || (isSuperAdmin ? "superadmin" : "owner"),
        action: "employee_add",
        targetType: "employee",
        targetId: created.id,
        summary: `Empleado vinculado: ${created.displayName} (${created.email})`,
      });
      setEmployeeEmail("");
      setDisplayName("");
      setOkMsg(
        `Empleado «${created.displayName}» (${created.email}) vinculado. Ya puede ingresar con su cuenta de Google.`
      );
    } catch (err) {
      setErrorMsg(
        formatFirestoreUserError(
          err,
          "No se pudo vincular al empleado en la base de datos."
        )
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (emp: EmployeeLink) => {
    if (busyId) return;
    setBusyId(emp.id);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      const nextActive = !emp.active;
      await toggleTenantEmployeeActive(emp.id, nextActive);
      void logTenantAuditEvent({
        ownerId: ownerUid,
        actorUid: actorUid || ownerUid,
        actorEmail: actorEmail || ownerEmail,
        actorRole: actorRole || (isSuperAdmin ? "superadmin" : "owner"),
        action: "employee_toggle",
        targetType: "employee",
        targetId: emp.id,
        summary: nextActive
          ? `Acceso reactivado para empleado ${emp.displayName} (${emp.email})`
          : `Acceso pausado para empleado ${emp.displayName} (${emp.email})`,
      });
      setOkMsg(
        emp.active
          ? `Acceso pausado para ${emp.displayName}.`
          : `Acceso reactivado para ${emp.displayName}.`
      );
    } catch (err) {
      setErrorMsg(
        formatFirestoreUserError(err, "No se pudo cambiar el estado del empleado.")
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (emp: EmployeeLink) => {
    if (busyId) return;
    setBusyId(emp.id);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      await removeTenantEmployee(emp.id);
      void logTenantAuditEvent({
        ownerId: ownerUid,
        actorUid: actorUid || ownerUid,
        actorEmail: actorEmail || ownerEmail,
        actorRole: actorRole || (isSuperAdmin ? "superadmin" : "owner"),
        action: "employee_remove",
        targetType: "employee",
        targetId: emp.id,
        summary: `Empleado desvinculado: ${emp.displayName} (${emp.email})`,
      });
      setConfirmDeleteId(null);
      setOkMsg(`Se desvinculó a ${emp.displayName} (${emp.email}).`);
    } catch (err) {
      setErrorMsg(
        formatFirestoreUserError(err, "No se pudo eliminar al empleado.")
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenGranularModal = (emp: EmployeeLink) => {
    setEditingGranularEmp(emp);
    setTempGranular(emp.granularPermissions ?? DEFAULT_EMPLOYEE_GRANULAR_PERMISSIONS);
  };

  const handleSaveGranularModal = async () => {
    if (!editingGranularEmp || !tempGranular || savingGranular) return;
    setSavingGranular(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      await updateEmployeeGranularPermissions(editingGranularEmp.id, tempGranular);
      void logTenantAuditEvent({
        ownerId: ownerUid,
        actorUid: actorUid || ownerUid,
        actorEmail: actorEmail || ownerEmail,
        actorRole: actorRole || (isSuperAdmin ? "superadmin" : "owner"),
        action: "employee_toggle",
        targetType: "employee",
        targetId: editingGranularEmp.id,
        summary: `Permisos granulares actualizados para empleado ${editingGranularEmp.displayName}`,
      });
      setOkMsg(`Permisos granulares actualizados para ${editingGranularEmp.displayName}.`);
      setEditingGranularEmp(null);
    } catch (err) {
      setErrorMsg(formatFirestoreUserError(err, "No se pudieron actualizar los permisos del empleado."));
    } finally {
      setSavingGranular(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#171412] leading-tight">
              Gestionar Empleados
            </h1>
            <p className="text-xs sm:text-sm text-[#6E655F] mt-0.5">
              Creá sub-cuentas vinculadas a tu comercio para operar en mostrador con permisos controlados.
            </p>
          </div>
        </div>

        <div className="bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl px-4 py-2.5 shrink-0">
          <p className="text-[11px] text-[#6E655F]">Cupo del plan actual</p>
          <p className="text-lg font-mono font-bold tabular-nums text-[#171412]">
            {employees.length} / {isSuperAdmin ? "∞" : maxEmployees} empleados
          </p>
        </div>
      </div>

      {/* Security Rules Summary */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[#1E6B43] shrink-0 mt-0.5" />
          <div className="text-xs text-[#6E655F] leading-relaxed">
            <p className="font-semibold text-[#171412] mb-1">
              Accesos configurables por empleado
            </p>
            <p>
              Podés habilitar o restringir con interruptores granulares cada acción (crear, editar, eliminar, ver costos, aplicar descuentos y exportar reportes) para cada cajero o vendedor.
            </p>
          </div>
        </div>
        <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 flex items-start gap-3">
          <Lock className="w-5 h-5 text-[#7A1C2E] shrink-0 mt-0.5" />
          <div className="text-xs text-[#6E655F] leading-relaxed">
            <p className="font-semibold text-[#171412] mb-1">
              Control total en la nube
            </p>
            <p>
              Cualquier cambio de permisos o pausa de acceso se aplica al instante en los dispositivos del personal vinculado.
            </p>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-3 text-xs sm:text-sm text-[#B91C1C] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {okMsg && (
        <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-4 py-3 text-xs sm:text-sm text-[#065F46] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{okMsg}</span>
          </div>
          <button type="button" onClick={() => setOkMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Add Employee Form */}
      <form
        onSubmit={(e) => void handleAdd(e)}
        className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4"
      >
        <div className="flex items-center gap-2">
          <UserPlus className="w-4 h-4 text-[#7A1C2E]" />
          <h2 className="text-base font-semibold text-[#171412]">
            Vincular nueva cuenta de empleado
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="text-xs font-semibold text-[#171412] block mb-1">
              Nombre del vendedor / cajero *
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Ej: Lucas Caja Turno Tarde"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#7A1C2E]"
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-[#171412] block mb-1">
              Correo de Google del empleado *
            </label>
            <input
              type="email"
              required
              maxLength={200}
              value={employeeEmail}
              onChange={(e) => setEmployeeEmail(e.target.value)}
              placeholder="vendedor@gmail.com"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#7A1C2E]"
            />
          </div>

          <button
            type="submit"
            disabled={saving || !quotaCheck.ok}
            className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-55"
          >
            {saving ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <UserPlus className="w-4 h-4" />
            )}
            <span>{saving ? "Vinculando..." : "Agregar empleado"}</span>
          </button>
        </div>

        {!quotaCheck.ok && (
          <p className="text-xs font-medium text-[#B91C1C]">
            {quotaCheck.message}
          </p>
        )}
      </form>

      {/* Employees Directory */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E6DFD5] bg-[#FAF8F5] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[#171412]">
            Cuentas vinculadas ({employees.length})
          </h3>
        </div>

        {employees.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#6E655F]">
            Todavía no vinculaste empleados. Agregá arriba el correo de Google de tu vendedor para que acceda al sistema.
          </div>
        ) : (
          <div className="divide-y divide-[#F2EEE8]">
            {employees.map((emp) => (
              <div
                key={emp.id}
                className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold text-[#171412] truncate">
                      {emp.displayName}
                    </p>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                        emp.active
                          ? "bg-[#ECFDF5] text-[#065F46]"
                          : "bg-[#FEF3C7] text-[#92400E]"
                      }`}
                    >
                      {emp.active ? "Activo" : "Pausado"}
                    </span>
                  </div>
                  <p className="text-xs text-[#6E655F] font-mono truncate mt-0.5">
                    {emp.email}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleOpenGranularModal(emp)}
                    className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#7A1C2E] hover:bg-white inline-flex items-center gap-1.5"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Permisos granulares</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyId === emp.id}
                    onClick={() => void handleToggleActive(emp)}
                    className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                      emp.active
                        ? "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] hover:bg-[#FEF3C7]"
                        : "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] hover:bg-[#D1FAE5]"
                    }`}
                  >
                    {emp.active ? (
                      <>
                        <PauseCircle className="w-3.5 h-3.5" />
                        <span>Pausar</span>
                      </>
                    ) : (
                      <>
                        <PlayCircle className="w-3.5 h-3.5" />
                        <span>Reactivar</span>
                      </>
                    )}
                  </button>

                  {confirmDeleteId === emp.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === emp.id}
                        onClick={() => void handleRemove(emp)}
                        className="min-h-[38px] px-3 rounded-xl bg-[#B91C1C] text-white text-xs font-semibold hover:bg-[#991B1B]"
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[38px] px-2.5 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#6E655F]"
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(emp.id)}
                      aria-label={`Desvincular a ${emp.displayName}`}
                      className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] inline-flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Quitar</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Granular Permissions Modal */}
      {editingGranularEmp && tempGranular && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E6DFD5] max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 flex flex-col gap-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E6DFD5] pb-3">
              <div>
                <h3 className="text-base font-bold text-[#171412]">
                  Permisos granulares: {editingGranularEmp.displayName}
                </h3>
                <p className="text-xs text-[#6E655F] font-mono">
                  {editingGranularEmp.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingGranularEmp(null)}
                className="w-8 h-8 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-[#6E655F] hover:bg-[#F2EEE8] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col gap-4">
              {GRANULAR_MODULE_DEFINITIONS.map((modDef) => {
                const modState = (tempGranular as any)[modDef.moduleKey] || {};
                return (
                  <div
                    key={modDef.moduleKey}
                    className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-2.5"
                  >
                    <p className="text-xs font-bold text-[#171412]">
                      {modDef.title}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {modDef.actions.map((act) => {
                        const allowed = modState[act.key] !== false;
                        return (
                          <button
                            key={act.key}
                            type="button"
                            onClick={() => {
                              const nextModState = { ...modState, [act.key]: !allowed };
                              const nextGranular = { ...tempGranular, [modDef.moduleKey]: nextModState };
                              setTempGranular(nextGranular);
                            }}
                            className={`px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors ${
                              allowed
                                ? "bg-white border-[#7A1C2E]/30 text-[#171412]"
                                : "bg-[#F2EEE8] border-[#E6DFD5] text-[#6E655F]"
                            }`}
                          >
                            <span className="text-xs font-medium truncate">
                              {act.label}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                                allowed
                                  ? "bg-[#7A1C2E] text-white"
                                  : "bg-[#D9D0C3] text-[#564243]"
                              }`}
                            >
                              {allowed ? "ON" : "OFF"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-3 border-t border-[#E6DFD5] flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setEditingGranularEmp(null)}
                className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-semibold text-[#6E655F] hover:bg-[#F2EEE8]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingGranular}
                onClick={() => void handleSaveGranularModal()}
                className="min-h-[42px] px-5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-50"
              >
                {savingGranular ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>{savingGranular ? "Guardando..." : "Guardar permisos"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
