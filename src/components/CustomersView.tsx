import { useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  ListChecks,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
  Wallet,
} from "lucide-react";
import {
  CUSTOMER_PAYMENT_METHODS,
  getTodayIsoDate,
  type Customer,
  type CustomerDebtMovement,
  type CustomerMovementPaymentMethod,
  type CustomersSubTab,
} from "../types/erp";
import type { PosSale } from "../types/wine";
import { formatARS } from "../lib/storage";

interface CustomersViewProps {
  activeSubTab: CustomersSubTab;
  onChangeSubTab: (sub: CustomersSubTab) => void;
  customers: Customer[];
  debtMovements: CustomerDebtMovement[];
  posSales: PosSale[];
  onSaveCustomer: (
    customer: Omit<Customer, "createdAt" | "updatedAt"> & {
      createdAt?: string;
      updatedAt?: string;
    }
  ) => Promise<Customer>;
  onDeleteCustomer: (customerId: string) => Promise<void>;
  onCreateDebtMovement: (
    movement: Omit<CustomerDebtMovement, "createdAt" | "updatedAt">
  ) => Promise<CustomerDebtMovement>;
  onDeleteDebtMovement: (movementId: string) => Promise<void>;
}

export default function CustomersView({
  activeSubTab,
  onChangeSubTab,
  customers,
  debtMovements,
  posSales,
  onSaveCustomer,
  onDeleteCustomer,
  onCreateDebtMovement,
  onDeleteDebtMovement,
}: CustomersViewProps) {
  // Add / Edit Customer
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [taxId, setTaxId] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [creditLimitStr, setCreditLimitStr] = useState("");
  const [notes, setNotes] = useState("");
  const [savingCustomer, setSavingCustomer] = useState(false);

  // List filter
  const [search, setSearch] = useState("");
  const [confirmDeleteCustomerId, setConfirmDeleteCustomerId] = useState<string | null>(
    null
  );

  // Debt movement form
  const [movCustomerId, setMovCustomerId] = useState("");
  const [movKind, setMovKind] = useState<"payment" | "debt">("payment");
  const [movAmountStr, setMovAmountStr] = useState("");
  const [movDate, setMovDate] = useState(() => getTodayIsoDate());
  const [movDueDate, setMovDueDate] = useState("");
  const [movMethod, setMovMethod] =
    useState<CustomerMovementPaymentMethod>("Efectivo");
  const [movReference, setMovReference] = useState("");
  const [movNotes, setMovNotes] = useState("");
  const [savingMov, setSavingMov] = useState(false);
  const [debtFilterCustomerId, setDebtFilterCustomerId] = useState<string>("all");
  const [confirmDeleteMovId, setConfirmDeleteMovId] = useState<string | null>(null);

  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  // Synced sales & cuenta corriente balances per customer
  const customerStatsMap = useMemo(() => {
    const map = new Map<
      string,
      {
        salesCount: number;
        salesTotal: number;
        totalDebtCharged: number;
        totalPaid: number;
        currentDebt: number;
      }
    >();

    for (const c of customers) {
      map.set(c.id, {
        salesCount: 0,
        salesTotal: 0,
        totalDebtCharged: 0,
        totalPaid: 0,
        currentDebt: 0,
      });
    }

    const nameLookup = new Map(
      customers.map((c) => [c.name.trim().toLowerCase(), c.id])
    );

    for (const sale of posSales) {
      if (sale.status === "voided") continue;
      const matchedId =
        (sale.customerId && map.has(sale.customerId) ? sale.customerId : "") ||
        (sale.customerName
          ? nameLookup.get(sale.customerName.trim().toLowerCase()) || ""
          : "");
      if (!matchedId) continue;
      const cur = map.get(matchedId);
      if (cur) {
        cur.salesCount += 1;
        cur.salesTotal += sale.total;
      }
    }

    for (const m of debtMovements) {
      const cur = map.get(m.customerId) ?? {
        salesCount: 0,
        salesTotal: 0,
        totalDebtCharged: 0,
        totalPaid: 0,
        currentDebt: 0,
      };
      if (m.kind === "debt") {
        cur.totalDebtCharged += m.amount;
      } else {
        cur.totalPaid += m.amount;
      }
      cur.currentDebt = Math.max(
        0,
        Math.round((cur.totalDebtCharged - cur.totalPaid) * 100) / 100
      );
      map.set(m.customerId, cur);
    }

    return map;
  }, [customers, debtMovements, posSales]);

  const debtKpis = useMemo(() => {
    let totalCurrentDebt = 0;
    let clientsWithDebt = 0;
    let totalCollected = 0;
    for (const st of customerStatsMap.values()) {
      if (st.currentDebt > 0.01) {
        totalCurrentDebt += st.currentDebt;
        clientsWithDebt += 1;
      }
      totalCollected += st.totalPaid;
    }
    return {
      totalCurrentDebt: Math.round(totalCurrentDebt * 100) / 100,
      clientsWithDebt,
      totalCollected: Math.round(totalCollected * 100) / 100,
    };
  }, [customerStatsMap]);

  const resetCustomerForm = () => {
    setEditingCustomerId(null);
    setName("");
    setTaxId("");
    setPhone("");
    setEmail("");
    setAddress("");
    setCreditLimitStr("");
    setNotes("");
  };

  const handleStartEditCustomer = (c: Customer) => {
    setEditingCustomerId(c.id);
    setName(c.name);
    setTaxId(c.taxId);
    setPhone(c.phone);
    setEmail(c.email);
    setAddress(c.address);
    setCreditLimitStr(c.creditLimit > 0 ? String(c.creditLimit) : "");
    setNotes(c.notes);
    onChangeSubTab("add");
  };

  const handleSubmitCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setNotice({ type: "err", text: "Ingresá el nombre o razón social del cliente." });
      return;
    }

    setSavingCustomer(true);
    setNotice(null);
    const existing = editingCustomerId
      ? customers.find((c) => c.id === editingCustomerId)
      : undefined;

    try {
      const saved = await onSaveCustomer({
        id:
          editingCustomerId ||
          `cli_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        taxId: taxId.trim(),
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
        creditLimit: Math.max(0, Math.round(Number(creditLimitStr) || 0)),
        notes: notes.trim(),
        ...(existing ? { createdAt: existing.createdAt } : {}),
      });
      setNotice({
        type: "ok",
        text: editingCustomerId
          ? `Cliente «${saved.name}» actualizado.`
          : `Cliente «${saved.name}» agregado (disponible en Caja POS y Ventas).`,
      });
      resetCustomerForm();
      onChangeSubTab("list");
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "No se pudo guardar el cliente.",
      });
    } finally {
      setSavingCustomer(false);
    }
  };

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.taxId.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
    );
  }, [customers, search]);

  const customersWithBalance = useMemo(() => {
    return customers
      .map((c) => ({
        customer: c,
        stats: customerStatsMap.get(c.id),
      }))
      .filter((entry) => (entry.stats?.currentDebt ?? 0) > 0.01)
      .sort(
        (a, b) =>
          (b.stats?.currentDebt ?? 0) - (a.stats?.currentDebt ?? 0)
      );
  }, [customerStatsMap, customers]);

  const visibleMovements = useMemo(() => {
    if (debtFilterCustomerId === "all") return debtMovements;
    return debtMovements.filter((m) => m.customerId === debtFilterCustomerId);
  }, [debtFilterCustomerId, debtMovements]);

  const openMovementFor = (customerId: string, kind: "payment" | "debt") => {
    setMovCustomerId(customerId);
    setMovKind(kind);
    if (kind === "payment") {
      const bal = customerStatsMap.get(customerId)?.currentDebt ?? 0;
      setMovAmountStr(bal > 0 ? String(bal) : "");
      setMovMethod("Efectivo");
    } else {
      setMovAmountStr("");
      setMovMethod("Cuenta Corriente");
    }
    setDebtFilterCustomerId(customerId);
    onChangeSubTab("debts");
  };

  const handleSubmitMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    const customer = customers.find((c) => c.id === movCustomerId);
    if (!customer) {
      setNotice({ type: "err", text: "Seleccioná un cliente." });
      return;
    }

    const amount = Math.round((Number(movAmountStr) || 0) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) {
      setNotice({ type: "err", text: "Ingresá un monto mayor a $0." });
      return;
    }

    setSavingMov(true);
    setNotice(null);
    try {
      await onCreateDebtMovement({
        id: `cdm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        customerId: customer.id,
        customerName: customer.name,
        kind: movKind,
        saleId: "",
        ticketLabel: movKind === "debt" ? "Cargo manual" : "Cobro de deuda",
        movementDate: movDate || getTodayIsoDate(),
        dueDate: movKind === "debt" ? movDueDate : "",
        amount,
        paymentMethod: movKind === "debt" ? "Cuenta Corriente" : movMethod,
        reference: movReference.trim(),
        notes: movNotes.trim(),
      });
      setNotice({
        type: "ok",
        text:
          movKind === "payment"
            ? `Cobro de ${formatARS(amount)} registrado a cuenta de «${customer.name}».`
            : `Deuda de ${formatARS(amount)} cargada a «${customer.name}».`,
      });
      setMovAmountStr("");
      setMovReference("");
      setMovNotes("");
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "No se pudo registrar el movimiento.",
      });
    } finally {
      setSavingMov(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold text-[#171412]">
              Clientes y cuenta corriente
            </h1>
            <p className="text-xs sm:text-sm text-[#6E655F] mt-0.5">
              Cartera de clientes sincronizada con Caja POS y Ventas. Registrá fiados en Cuenta Corriente y cobros parciales o totales.
            </p>
          </div>
          <div className="text-right">
            <span className="text-[11px] uppercase tracking-wider text-[#6E655F] block">
              Total a cobrar a clientes
            </span>
            <span className="text-xl font-mono tabular-nums font-bold text-[#7A1C2E]">
              {formatARS(debtKpis.totalCurrentDebt)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#F2EEE8]">
          {(
            [
              ["add", editingCustomerId ? "Editar cliente" : "Agregar clientes", Plus],
              ["list", `Listado de clientes (${customers.length})`, ListChecks],
              ["debts", `Deuda de clientes (${customersWithBalance.length})`, Wallet],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = activeSubTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onChangeSubTab(id)}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? "bg-[#7A1C2E] text-white"
                    : "bg-[#FAF8F5] text-[#6E655F] border border-[#E6DFD5] hover:text-[#171412]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
            notice.type === "ok"
              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#1E6B43]"
              : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-current opacity-75 hover:opacity-100 font-semibold"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* SUBTAB 1: Agregar / Editar Cliente */}
      {activeSubTab === "add" && (
        <form
          onSubmit={(e) => void handleSubmitCustomer(e)}
          className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4 max-w-3xl"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#171412]">
              {editingCustomerId ? "Editar cliente" : "Nuevo cliente"}
            </h2>
            {editingCustomerId && (
              <button
                type="button"
                onClick={resetCustomerForm}
                className="text-xs font-medium text-[#7A1C2E] hover:underline"
              >
                Cancelar edición
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-semibold text-[#171412]">
                Nombre y Apellido / Razón Social *
              </span>
              <input
                type="text"
                required
                maxLength={150}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. María Laura Gómez"
                className="min-h-[42px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">DNI / CUIT</span>
              <input
                type="text"
                maxLength={32}
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                placeholder="DNI o CUIT"
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono text-sm text-[#171412]"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">
                Teléfono / WhatsApp
              </span>
              <input
                type="text"
                maxLength={40}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+54 9 223..."
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">Email</span>
              <input
                type="email"
                maxLength={150}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="cliente@correo.com"
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">
                Límite Cuenta Corriente ($ ARS)
              </span>
              <input
                type="number"
                min={0}
                step={100}
                value={creditLimitStr}
                onChange={(e) => setCreditLimitStr(e.target.value)}
                placeholder="0 = sin tope"
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-sm text-[#171412]"
              />
            </label>

            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-medium text-[#6E655F]">Dirección</span>
              <input
                type="text"
                maxLength={200}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Domicilio de entrega o facturación"
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
              />
            </label>

            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-medium text-[#6E655F]">Notas</span>
              <textarea
                rows={2}
                maxLength={600}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Preferencias de vinos, condición IVA, observaciones..."
                className="p-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412]"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#F2EEE8]">
            <button
              type="button"
              onClick={resetCustomerForm}
              className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD5] text-xs font-medium text-[#6E655F]"
            >
              Limpiar
            </button>
            <button
              type="submit"
              disabled={savingCustomer}
              className="min-h-[42px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {savingCustomer ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>{editingCustomerId ? "Guardar cambios" : "Guardar cliente"}</span>
            </button>
          </div>
        </form>
      )}

      {/* SUBTAB 2: Listado de Clientes */}
      {activeSubTab === "list" && (
        <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <Search className="w-4 h-4 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar cliente por nombre, DNI/CUIT, teléfono..."
                className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                resetCustomerForm();
                onChangeSubTab("add");
              }}
              className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo cliente</span>
            </button>
          </div>

          {filteredCustomers.length === 0 ? (
            <div className="py-12 text-center flex flex-col items-center gap-2 text-[#6E655F]">
              <Users className="w-8 h-8 text-[#B8AFA6]" />
              <p className="text-sm font-medium text-[#171412]">
                {customers.length === 0
                  ? "Todavía no hay clientes cargados"
                  : "Sin coincidencias"}
              </p>
              <p className="text-xs">
                Cargá clientes para seleccionarlos rápido en Caja POS y llevar su Cuenta Corriente.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#F2EEE8]">
              {filteredCustomers.map((c) => {
                const st = customerStatsMap.get(c.id);
                const debt = st?.currentDebt ?? 0;
                const confirmingDel = confirmDeleteCustomerId === c.id;
                return (
                  <div
                    key={c.id}
                    className="py-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#171412]">
                          {c.name}
                        </span>
                        {c.taxId && (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E6DFD5] font-mono text-[#6E655F]">
                            {c.taxId}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-xs text-[#6E655F]">
                        {c.phone && (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3 h-3" />
                            {c.phone}
                          </span>
                        )}
                        {c.email && <span>{c.email}</span>}
                        <span className="font-mono tabular-nums">
                          {st?.salesCount ?? 0} venta(s) POS · Total{" "}
                          {formatARS(st?.salesTotal ?? 0)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="text-right mr-2">
                        <span className="text-[10px] uppercase text-[#6E655F] block">
                          Deuda Cta. Cte.
                        </span>
                        <span
                          className={`text-sm font-mono tabular-nums font-bold ${
                            debt > 0.01 ? "text-[#7A1C2E]" : "text-[#1E6B43]"
                          }`}
                        >
                          {formatARS(debt)}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => openMovementFor(c.id, debt > 0 ? "payment" : "debt")}
                        className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412] hover:bg-[#F2EEE8] whitespace-nowrap"
                      >
                        {debt > 0 ? "Cobrar deuda" : "Cuenta corriente"}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleStartEditCustomer(c)}
                        aria-label={`Editar ${c.name}`}
                        className="h-8 w-8 rounded-lg border border-[#E6DFD5] bg-white text-[#6E655F] hover:text-[#171412] flex items-center justify-center"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>

                      {confirmingDel ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              void onDeleteCustomer(c.id);
                              setConfirmDeleteCustomerId(null);
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#B91C1C] text-white text-[11px] font-semibold"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCustomerId(null)}
                            className="min-h-[32px] px-2 rounded-lg border border-[#E6DFD5] text-[11px] text-[#6E655F]"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCustomerId(c.id)}
                          aria-label={`Eliminar ${c.name}`}
                          className="h-8 w-8 rounded-lg border border-[#E6DFD5] bg-white text-[#6E655F] hover:text-[#B91C1C] flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 3: Deuda de Clientes */}
      {activeSubTab === "debts" && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4">
              <span className="text-[11px] font-medium text-[#6E655F]">
                Deuda total pendiente
              </span>
              <p className="text-2xl font-mono tabular-nums font-bold text-[#7A1C2E] mt-1">
                {formatARS(debtKpis.totalCurrentDebt)}
              </p>
            </div>
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4">
              <span className="text-[11px] font-medium text-[#6E655F]">
                Clientes con saldo deudor
              </span>
              <p className="text-2xl font-mono tabular-nums font-bold text-[#171412] mt-1">
                {debtKpis.clientsWithDebt}
              </p>
            </div>
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4">
              <span className="text-[11px] font-medium text-[#1E6B43]">
                Total cobrado en cuenta corriente
              </span>
              <p className="text-2xl font-mono tabular-nums font-bold text-[#1E6B43] mt-1">
                {formatARS(debtKpis.totalCollected)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[400px_1fr] gap-5 items-start">
            {/* Registrar cobro o deuda manual */}
            <form
              onSubmit={(e) => void handleSubmitMovement(e)}
              className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5"
            >
              <h2 className="text-base font-semibold text-[#171412]">
                Movimiento de cuenta corriente
              </h2>

              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#F2EEE8]">
                <button
                  type="button"
                  onClick={() => {
                    setMovKind("payment");
                    setMovMethod("Efectivo");
                  }}
                  className={`min-h-[34px] rounded-lg text-xs font-semibold ${
                    movKind === "payment"
                      ? "bg-white text-[#1E6B43] shadow-xs"
                      : "text-[#6E655F]"
                  }`}
                >
                  Cobrar deuda (Entrega)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMovKind("debt");
                    setMovMethod("Cuenta Corriente");
                  }}
                  className={`min-h-[34px] rounded-lg text-xs font-semibold ${
                    movKind === "debt"
                      ? "bg-white text-[#7A1C2E] shadow-xs"
                      : "text-[#6E655F]"
                  }`}
                >
                  Cargar deuda manual
                </button>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[#171412]">Cliente *</span>
                <select
                  required
                  value={movCustomerId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setMovCustomerId(id);
                    if (movKind === "payment") {
                      const bal = customerStatsMap.get(id)?.currentDebt ?? 0;
                      if (bal > 0) setMovAmountStr(String(bal));
                    }
                  }}
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                >
                  <option value="">Seleccionar cliente...</option>
                  {customers.map((c) => {
                    const bal = customerStatsMap.get(c.id)?.currentDebt ?? 0;
                    return (
                      <option key={c.id} value={c.id}>
                        {c.name} {bal > 0 ? `(Debe ${formatARS(bal)})` : "(Sin deuda)"}
                      </option>
                    );
                  })}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-semibold text-[#171412]">
                    Monto ($ ARS) *
                  </span>
                  <input
                    type="number"
                    required
                    min={0.01}
                    step="any"
                    value={movAmountStr}
                    onChange={(e) => setMovAmountStr(e.target.value)}
                    placeholder="0"
                    className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-sm font-bold text-[#171412]"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">Fecha</span>
                  <input
                    type="date"
                    required
                    value={movDate}
                    onChange={(e) => setMovDate(e.target.value)}
                    className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono text-xs text-[#171412]"
                  />
                </label>
              </div>

              {movKind === "payment" ? (
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Medio de cobro
                  </span>
                  <select
                    value={movMethod}
                    onChange={(e) =>
                      setMovMethod(e.target.value as CustomerMovementPaymentMethod)
                    }
                    className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                  >
                    {CUSTOMER_PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-[#6E655F]">
                    Fecha de vencimiento (opcional)
                  </span>
                  <input
                    type="date"
                    value={movDueDate}
                    onChange={(e) => setMovDueDate(e.target.value)}
                    className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono text-xs text-[#171412]"
                  />
                </label>
              )}

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">
                  Referencia / Comprobante
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={movReference}
                  onChange={(e) => setMovReference(e.target.value)}
                  placeholder="Opcional"
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">Notas</span>
                <input
                  type="text"
                  maxLength={500}
                  value={movNotes}
                  onChange={(e) => setMovNotes(e.target.value)}
                  placeholder="Detalle del cobro o fiado"
                  className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                />
              </label>

              <button
                type="submit"
                disabled={savingMov || !movCustomerId}
                className={`min-h-[42px] px-5 rounded-xl text-white text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-45 ${
                  movKind === "payment"
                    ? "bg-[#1E6B43] hover:bg-[#175434]"
                    : "bg-[#7A1C2E] hover:bg-[#9E2A3F]"
                }`}
              >
                {savingMov ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>
                  {movKind === "payment" ? "Registrar cobro" : "Registrar deuda"}
                </span>
              </button>
            </form>

            {/* Right column: clients with debt + ledger */}
            <div className="flex flex-col gap-4">
              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3">
                <h3 className="text-sm font-semibold text-[#171412]">
                  Saldos pendientes por cliente
                </h3>
                {customersWithBalance.length === 0 ? (
                  <div className="py-6 text-center flex flex-col items-center gap-1.5 text-[#6E655F]">
                    <CheckCircle2 className="w-6 h-6 text-[#1E6B43]" />
                    <p className="text-xs font-medium text-[#171412]">
                      No hay clientes con saldo deudor en Cuenta Corriente.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#F2EEE8]">
                    {customersWithBalance.map(({ customer, stats }) => {
                      const bal = stats?.currentDebt ?? 0;
                      return (
                        <div
                          key={customer.id}
                          className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div>
                            <p className="text-sm font-semibold text-[#171412]">
                              {customer.name}
                            </p>
                            <p className="text-[11px] font-mono text-[#6E655F]">
                              Cargado: {formatARS(stats?.totalDebtCharged ?? 0)} · Pagado:{" "}
                              {formatARS(stats?.totalPaid ?? 0)}
                            </p>
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span className="text-sm font-mono tabular-nums font-bold text-[#7A1C2E]">
                              {formatARS(bal)}
                            </span>
                            <button
                              type="button"
                              onClick={() => openMovementFor(customer.id, "payment")}
                              className="min-h-[32px] px-3 rounded-lg bg-[#1E6B43] text-white text-xs font-semibold hover:bg-[#175434]"
                            >
                              Cobrar
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#171412]">
                    Historial de movimientos
                  </h3>
                  <select
                    value={debtFilterCustomerId}
                    onChange={(e) => setDebtFilterCustomerId(e.target.value)}
                    className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                  >
                    <option value="all">Todos los clientes</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                {visibleMovements.length === 0 ? (
                  <p className="text-xs text-[#6E655F] py-6 text-center">
                    Sin movimientos registrados todavía. Cuando cobres en Caja POS como «Cuenta Corriente», aparecerán aquí automáticamente.
                  </p>
                ) : (
                  <div className="divide-y divide-[#F2EEE8]">
                    {visibleMovements.map((m) => {
                      const confirmingDel = confirmDeleteMovId === m.id;
                      return (
                        <div
                          key={m.id}
                          className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-[#171412]">
                                {m.customerName}
                              </span>
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                                  m.kind === "payment"
                                    ? "bg-[#ECFDF5] text-[#1E6B43]"
                                    : "bg-[#FEF2F2] text-[#B91C1C]"
                                }`}
                              >
                                {m.kind === "payment" ? "Cobro / Entrega" : "Deuda"}
                              </span>
                              <span className="text-[11px] text-[#6E655F]">
                                {m.ticketLabel || m.paymentMethod}
                              </span>
                            </div>
                            <p className="text-[11px] font-mono text-[#6E655F] mt-0.5">
                              {m.movementDate}
                              {m.dueDate ? ` · Vence ${m.dueDate}` : ""}
                              {m.notes ? ` · ${m.notes}` : ""}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`text-sm font-mono tabular-nums font-bold ${
                                m.kind === "payment"
                                  ? "text-[#1E6B43]"
                                  : "text-[#B91C1C]"
                              }`}
                            >
                              {m.kind === "payment" ? "-" : "+"}
                              {formatARS(m.amount)}
                            </span>
                            {confirmingDel ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    void onDeleteDebtMovement(m.id);
                                    setConfirmDeleteMovId(null);
                                  }}
                                  className="min-h-[28px] px-2 rounded bg-[#B91C1C] text-white text-[11px] font-semibold"
                                >
                                  Borrar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteMovId(null)}
                                  className="min-h-[28px] px-2 rounded border border-[#E6DFD5] text-[11px] text-[#6E655F]"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteMovId(m.id)}
                                aria-label="Eliminar movimiento"
                                className="h-7 w-7 rounded-lg border border-[#E6DFD5] text-[#6E655F] hover:text-[#B91C1C] flex items-center justify-center"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
