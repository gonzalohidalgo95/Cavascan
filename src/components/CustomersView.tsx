import { useMemo, useState } from "react";
import {
  AlertTriangle,
  BellRing,
  Check,
  CheckCircle2,
  FileText,
  ListChecks,
  Pencil,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Users,
  Wallet,
} from "lucide-react";
import {
  CUSTOMER_PAYMENT_METHODS,
  DEFAULT_ERP_ALERT_CONFIG,
  getEffectiveCheckStatus,
  getTodayIsoDate,
  isEffectiveCustomerSettlement,
  type CheckStatus,
  type CreditNote,
  type CreditNoteItem,
  type Customer,
  type CustomerDebtMovement,
  type CustomerMovementPaymentMethod,
  type CustomersSubTab,
  type ErpAlertConfig,
} from "../types/erp";
import type { PosSale } from "../types/wine";
import { formatARS } from "../lib/storage";
import { evaluateCustomerAlerts } from "../lib/erpAlerts";
import ErpAlertSettingsPanel from "./ErpAlertSettingsPanel";

interface CustomersViewProps {
  activeSubTab: CustomersSubTab;
  onChangeSubTab: (sub: CustomersSubTab) => void;
  customers: Customer[];
  debtMovements: CustomerDebtMovement[];
  posSales: PosSale[];
  creditNotes?: CreditNote[];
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
  onUpdateDebtCheckStatus?: (
    movement: CustomerDebtMovement,
    nextStatus: CheckStatus,
    rejectionReason?: string
  ) => Promise<void>;
  onDeleteDebtMovement: (movementId: string) => Promise<void>;
  onCreateCreditNote?: (input: {
    sale: PosSale;
    items: CreditNoteItem[];
    creditToAccount: boolean;
    notes: string;
    movementDate: string;
  }) => Promise<CreditNote>;
  onPrintCreditNote?: (note: CreditNote) => void;
  alertConfig?: ErpAlertConfig;
  onSaveAlertConfig?: (next: ErpAlertConfig) => Promise<void>;
}

export default function CustomersView({
  activeSubTab,
  onChangeSubTab,
  customers,
  debtMovements,
  posSales,
  creditNotes = [],
  onSaveCustomer,
  onDeleteCustomer,
  onCreateDebtMovement,
  onUpdateDebtCheckStatus,
  onDeleteDebtMovement,
  onCreateCreditNote,
  onPrintCreditNote,
  alertConfig = DEFAULT_ERP_ALERT_CONFIG,
  onSaveAlertConfig,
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
  const [movCheckNumber, setMovCheckNumber] = useState("");
  const [movCheckBank, setMovCheckBank] = useState("");
  const [movCheckDueDate, setMovCheckDueDate] = useState(() => getTodayIsoDate());
  const [movReference, setMovReference] = useState("");
  const [movNotes, setMovNotes] = useState("");
  const [savingMov, setSavingMov] = useState(false);
  const [debtFilterCustomerId, setDebtFilterCustomerId] = useState<string>("all");
  const [confirmDeleteMovId, setConfirmDeleteMovId] = useState<string | null>(null);
  const [rejectingCheckId, setRejectingCheckId] = useState<string | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState("");
  const [updatingCheckId, setUpdatingCheckId] = useState<string | null>(null);

  // Credit Notes builder state
  const [ncCustomerFilter, setNcCustomerFilter] = useState<string>("all");
  const [ncSelectedSaleId, setNcSelectedSaleId] = useState<string>("");
  const [ncReturnQtyByIdx, setNcReturnQtyByIdx] = useState<Record<number, number>>({});
  const [ncCreditToAccount, setNcCreditToAccount] = useState<boolean>(true);
  const [ncDate, setNcDate] = useState(() => getTodayIsoDate());
  const [ncNotes, setNcNotes] = useState("");
  const [savingNc, setSavingNc] = useState(false);
  const [lastCreatedNote, setLastCreatedNote] = useState<CreditNote | null>(null);

  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );
  const [showAlertConfig, setShowAlertConfig] = useState(false);

  const customerAlerts = useMemo(
    () => evaluateCustomerAlerts(customers, debtMovements, alertConfig),
    [alertConfig, customers, debtMovements]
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
        pendingChecksAmount: number;
        currentDebt: number;
      }
    >();

    for (const c of customers) {
      map.set(c.id, {
        salesCount: 0,
        salesTotal: 0,
        totalDebtCharged: 0,
        totalPaid: 0,
        pendingChecksAmount: 0,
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

    const todayIso = getTodayIsoDate();
    for (const m of debtMovements) {
      const cur = map.get(m.customerId) ?? {
        salesCount: 0,
        salesTotal: 0,
        totalDebtCharged: 0,
        totalPaid: 0,
        pendingChecksAmount: 0,
        currentDebt: 0,
      };
      if (m.kind === "debt") {
        cur.totalDebtCharged += m.amount;
      } else {
        if (isEffectiveCustomerSettlement(m, todayIso)) {
          cur.totalPaid += m.amount;
        } else if (
          m.paymentMethod === "Cheque" &&
          getEffectiveCheckStatus(
            {
              paymentMethod: m.paymentMethod,
              checkDueDate: m.checkDueDate,
              checkStatus: m.checkStatus,
            },
            todayIso
          ) === "pending"
        ) {
          cur.pendingChecksAmount += m.amount;
        }
      }
      cur.currentDebt = Math.max(
        0,
        Math.round((cur.totalDebtCharged - cur.totalPaid) * 100) / 100
      );
      map.set(m.customerId, cur);
    }

    return map;
  }, [customers, debtMovements, posSales]);

  const customerChecksPortfolio = useMemo(() => {
    const todayIso = getTodayIsoDate();
    return debtMovements
      .filter((m) => m.kind === "payment" && m.paymentMethod === "Cheque")
      .map((m) => ({
        movement: m,
        effectiveStatus: getEffectiveCheckStatus(
          {
            paymentMethod: m.paymentMethod,
            checkDueDate: m.checkDueDate,
            checkStatus: m.checkStatus,
          },
          todayIso
        ),
      }))
      .sort((a, b) =>
        (a.movement.checkDueDate || a.movement.movementDate).localeCompare(
          b.movement.checkDueDate || b.movement.movementDate
        )
      );
  }, [debtMovements]);

  const pendingCustomerChecksTotal = useMemo(() => {
    return customerChecksPortfolio
      .filter((c) => c.effectiveStatus === "pending")
      .reduce((acc, c) => acc + c.movement.amount, 0);
  }, [customerChecksPortfolio]);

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

  const openMovementFor = (
    customerId: string,
    kind: "payment" | "debt",
    overrideAmount?: number
  ) => {
    setMovCustomerId(customerId);
    setMovKind(kind);
    if (kind === "payment") {
      const bal =
        typeof overrideAmount === "number" && overrideAmount > 0
          ? Math.round(overrideAmount * 100) / 100
          : (customerStatsMap.get(customerId)?.currentDebt ?? 0);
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
      const todayIso = getTodayIsoDate();
      const isCheck = movKind === "payment" && movMethod === "Cheque";
      const effectiveDueDate = isCheck
        ? movCheckDueDate || movDate || todayIso
        : movKind === "debt"
          ? movDueDate
          : "";
      const initialCheckStatus: CheckStatus | undefined = isCheck
        ? effectiveDueDate <= todayIso
          ? "cleared"
          : "pending"
        : undefined;

      await onCreateDebtMovement({
        id: `cdm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        customerId: customer.id,
        customerName: customer.name,
        kind: movKind,
        saleId: "",
        ticketLabel: movKind === "debt" ? "Cargo manual" : "Cobro de deuda",
        movementDate: movDate || todayIso,
        dueDate: movKind === "debt" ? movDueDate : "",
        amount,
        paymentMethod: movKind === "debt" ? "Cuenta Corriente" : movMethod,
        reference: movReference.trim(),
        notes: movNotes.trim(),
        ...(isCheck
          ? {
              checkNumber: movCheckNumber.trim(),
              checkBank: movCheckBank.trim(),
              checkDueDate: effectiveDueDate,
              checkStatus: initialCheckStatus,
            }
          : {}),
      });
      setNotice({
        type: "ok",
        text:
          movKind === "payment"
            ? isCheck && initialCheckStatus === "pending"
              ? `Cheque diferido de ${formatARS(amount)} de «${customer.name}» registrado (vence ${effectiveDueDate}; descontará deuda al acreditarse).`
              : `Cobro de ${formatARS(amount)} registrado a cuenta de «${customer.name}».`
            : `Deuda de ${formatARS(amount)} cargada a «${customer.name}».`,
      });
      setMovAmountStr("");
      setMovReference("");
      setMovNotes("");
      setMovCheckNumber("");
      setMovCheckBank("");
      setMovCheckDueDate(todayIso);
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "No se pudo registrar el movimiento.",
      });
    } finally {
      setSavingMov(false);
    }
  };

  const handleCustomerCheckAction = async (
    movement: CustomerDebtMovement,
    nextStatus: CheckStatus,
    reason = ""
  ) => {
    if (!onUpdateDebtCheckStatus) return;
    setUpdatingCheckId(movement.id);
    setNotice(null);
    try {
      await onUpdateDebtCheckStatus(movement, nextStatus, reason);
      setNotice({
        type: "ok",
        text:
          nextStatus === "cleared"
            ? `Cheque de ${formatARS(movement.amount)} (${movement.customerName}) acreditado.`
            : `Cheque de ${formatARS(movement.amount)} (${movement.customerName}) rechazado. El saldo volvió a quedar como deuda exigible.`,
      });
      setRejectingCheckId(null);
      setRejectReasonInput("");
    } catch (err) {
      setNotice({
        type: "err",
        text:
          err instanceof Error
            ? err.message
            : "No se pudo actualizar el estado del cheque.",
      });
    } finally {
      setUpdatingCheckId(null);
    }
  };

  // Credit Note helpers & selection
  const eligibleSalesForCreditNote = useMemo(() => {
    return posSales
      .filter((s) => s.status !== "voided" && s.items.length > 0)
      .filter((s) =>
        ncCustomerFilter === "all" ? true : s.customerId === ncCustomerFilter
      )
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }, [ncCustomerFilter, posSales]);

  const selectedSaleForNc = useMemo(
    () => eligibleSalesForCreditNote.find((s) => s.id === ncSelectedSaleId) ?? null,
    [eligibleSalesForCreditNote, ncSelectedSaleId]
  );

  const alreadyReturnedByKeyForSale = useMemo(() => {
    const map = new Map<string, number>();
    if (!selectedSaleForNc) return map;
    for (const cn of creditNotes) {
      if (cn.saleId !== selectedSaleForNc.id) continue;
      for (const it of cn.items) {
        const key = `${it.wineId}::${it.variantId}::${it.nombre}`;
        map.set(key, (map.get(key) ?? 0) + it.qty);
      }
    }
    return map;
  }, [creditNotes, selectedSaleForNc]);

  const ncDraftLines = useMemo(() => {
    if (!selectedSaleForNc) return [];
    const saleMultiplier =
      selectedSaleForNc.subtotal > 0
        ? Math.max(0, selectedSaleForNc.total / selectedSaleForNc.subtotal)
        : 1;
    return selectedSaleForNc.items.map((item, idx) => {
      const key = `${item.wineId}::${item.variantId}::${item.nombre}`;
      const alreadyReturned = alreadyReturnedByKeyForSale.get(key) ?? 0;
      const maxReturnable = Math.max(0, item.qty - alreadyReturned);
      const rawReturnQty = ncReturnQtyByIdx[idx] ?? 0;
      const returnQty = Math.min(maxReturnable, Math.max(0, Math.round(rawReturnQty)));
      const effectiveUnitPrice =
        Math.round(
          (item.lineTotal / Math.max(1, item.qty)) * saleMultiplier * 100
        ) / 100;
      const returnTotal =
        Math.round(returnQty * effectiveUnitPrice * 100) / 100;
      return {
        idx,
        item,
        alreadyReturned,
        maxReturnable,
        returnQty,
        effectiveUnitPrice,
        returnTotal,
      };
    });
  }, [alreadyReturnedByKeyForSale, ncReturnQtyByIdx, selectedSaleForNc]);

  const ncDraftTotal = useMemo(() => {
    return (
      Math.round(
        ncDraftLines.reduce((acc, l) => acc + l.returnTotal, 0) * 100
      ) / 100
    );
  }, [ncDraftLines]);

  const handleSubmitCreditNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateCreditNote || !selectedSaleForNc) return;
    const selectedItems: CreditNoteItem[] = ncDraftLines
      .filter((l) => l.returnQty > 0)
      .map((l) => ({
        wineId: l.item.wineId,
        variantId: l.item.variantId,
        nombre: l.item.nombre,
        variantLabel: l.item.variantLabel,
        codigoBarra: l.item.codigoBarra,
        qty: l.returnQty,
        unitPrice: l.effectiveUnitPrice,
        lineTotal: l.returnTotal,
        ...(l.item.comboComponents && l.item.comboComponents.length > 0
          ? {
              comboComponents: l.item.comboComponents.map((c) => ({
                wineId: c.wineId,
                variantId: c.variantId,
                nombre: c.nombre,
                variantLabel: c.variantLabel,
                qty: c.qty,
              })),
            }
          : {}),
      }));

    if (selectedItems.length === 0) {
      setNotice({
        type: "err",
        text: "Indicá al menos 1 artículo y cantidad a devolver.",
      });
      return;
    }

    setSavingNc(true);
    setNotice(null);
    try {
      const created = await onCreateCreditNote({
        sale: selectedSaleForNc,
        items: selectedItems,
        creditToAccount: Boolean(selectedSaleForNc.customerId && ncCreditToAccount),
        notes: ncNotes.trim(),
        movementDate: ncDate || getTodayIsoDate(),
      });
      setLastCreatedNote(created);
      setNotice({
        type: "ok",
        text: `Nota de Crédito #${String(created.noteNumber).padStart(5, "0")} emitida por ${formatARS(created.total)} con reposición de stock.`,
      });
      setNcReturnQtyByIdx({});
      setNcNotes("");
      setNcSelectedSaleId("");
    } catch (err) {
      setNotice({
        type: "err",
        text:
          err instanceof Error
            ? err.message
            : "No se pudo emitir la Nota de Crédito.",
      });
    } finally {
      setSavingNc(false);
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
              Cartera de clientes sincronizada con Caja POS y Ventas. Registrá fiados en Cuenta Corriente, cobros, cheques diferidos y Notas de Crédito.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {onSaveAlertConfig && (
              <button
                type="button"
                onClick={() => setShowAlertConfig((prev) => !prev)}
                className={`min-h-[38px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  showAlertConfig
                    ? "bg-[#171412] border-[#171412] text-white"
                    : customerAlerts.totalAlertsCount > 0
                      ? "bg-[#FFFBEB] border-[#FDE68A] text-[#9A5B13] hover:bg-[#FEF3C7]"
                      : "bg-[#FAF8F5] border-[#E6DFD5] text-[#171412] hover:bg-[#F2EEE8]"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Alertas visuales</span>
                {customerAlerts.totalAlertsCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-[#7A1C2E] text-white text-[10px] font-mono tabular-nums">
                    {customerAlerts.totalAlertsCount}
                  </span>
                )}
              </button>
            )}
            <div className="text-right">
              <span className="text-[11px] uppercase tracking-wider text-[#6E655F] block">
                Total a cobrar a clientes
              </span>
              <span className="text-xl font-mono tabular-nums font-bold text-[#7A1C2E]">
                {formatARS(debtKpis.totalCurrentDebt)}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#F2EEE8]">
          {(
            [
              ["add", editingCustomerId ? "Editar cliente" : "Agregar clientes", Plus, 0],
              ["list", `Listado de clientes (${customers.length})`, ListChecks, 0],
              [
                "debts",
                `Deuda de clientes (${customersWithBalance.length})`,
                Wallet,
                customerAlerts.totalAlertsCount,
              ],
              ["credit_notes", `Notas de Crédito (${creditNotes.length})`, FileText, 0],
            ] as const
          ).map(([id, label, Icon, alertBadge]) => {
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
                {alertBadge > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                      active
                        ? "bg-white/20 text-white"
                        : "bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13]"
                    }`}
                  >
                    {alertBadge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {showAlertConfig && onSaveAlertConfig && (
          <ErpAlertSettingsPanel
            scope="customers"
            config={alertConfig}
            onSaveConfig={onSaveAlertConfig}
            onClose={() => setShowAlertConfig(false)}
          />
        )}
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
                const alertSum = customerAlerts.customerAlertSummaryMap.get(c.id);
                const hasAlerts = (alertSum?.totalAlertsCount ?? 0) > 0;
                return (
                  <div
                    key={c.id}
                    className={`py-3.5 flex flex-wrap items-center justify-between gap-3 ${
                      alertSum && alertSum.overdueDebtsCount > 0
                        ? "border-l-4 border-l-[#B91C1C] bg-[#FEF2F2]/40 pl-3 rounded-r-xl"
                        : hasAlerts
                          ? "border-l-4 border-l-[#D97706] bg-[#FFFBEB]/50 pl-3 rounded-r-xl"
                          : ""
                    }`}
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
                        {alertSum && alertSum.overdueDebtsCount > 0 && (
                          <span className="text-[10px] px-2 py-0.5 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] font-semibold inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            {alertSum.overdueDebtsCount} vencida(s)
                          </span>
                        )}
                        {alertSum && alertSum.upcomingDebtsCount > 0 && (
                          <span className="text-[10px] px-2 py-0.5 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13] font-semibold inline-flex items-center gap-1">
                            <BellRing className="w-3 h-3" />
                            {alertSum.upcomingDebtsCount} próx. vencer
                          </span>
                        )}
                        {alertSum && alertSum.upcomingChecksCount > 0 && (
                          <span className="text-[10px] px-2 py-0.5 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13] font-semibold">
                            {alertSum.upcomingChecksCount} cheque(s) próx.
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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
              <span className="text-[11px] font-medium text-[#9A5B13]">
                Vence próx. {alertConfig.customersDebtsDays} d / cheques
              </span>
              <p className="text-2xl font-mono tabular-nums font-bold text-[#9A5B13] mt-1">
                {formatARS(
                  customerAlerts.overdueDebtsAmount +
                    customerAlerts.upcomingDebtsAmount +
                    customerAlerts.upcomingChecksAmount
                )}
              </p>
              {customerAlerts.totalAlertsCount > 0 && (
                <p className="text-[11px] text-[#6E655F] mt-0.5 font-mono">
                  {customerAlerts.urgentDebts.length} deuda(s) · {customerAlerts.urgentChecks.length} cheque(s)
                </p>
              )}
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

          {(customerAlerts.urgentDebts.length > 0 ||
            customerAlerts.urgentChecks.length > 0) && (
            <div className="bg-white border border-[#FDE68A] rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-8 h-8 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13] flex items-center justify-center shrink-0">
                    <BellRing className="w-4 h-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-[#171412]">
                      Alertas próximas en cobros y cheques diferidos
                    </h2>
                    <p className="text-[11px] text-[#6E655F]">
                      Deudas con vencimiento dentro de {alertConfig.customersDebtsDays} días y cheques diferidos dentro de {alertConfig.customersChecksDays} días.
                    </p>
                  </div>
                </div>
                {onSaveAlertConfig && (
                  <button
                    type="button"
                    onClick={() => setShowAlertConfig(true)}
                    className="min-h-[30px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-[11px] font-semibold text-[#171412] hover:bg-[#F2EEE8]"
                  >
                    Configurar días
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {customerAlerts.urgentDebts.length > 0 && (
                  <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#171412]">
                        Deudas próximas / vencidas ({customerAlerts.urgentDebts.length})
                      </span>
                      <span className="text-[11px] font-mono font-bold text-[#7A1C2E]">
                        {formatARS(
                          customerAlerts.overdueDebtsAmount +
                            customerAlerts.upcomingDebtsAmount
                        )}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto pr-0.5">
                      {customerAlerts.urgentDebts.map(
                        ({ movement, remainingAmount, alert }) => {
                          const isOver = alert.status === "overdue";
                          return (
                            <div
                              key={movement.id}
                              className={`rounded-xl border p-2.5 flex flex-wrap items-center justify-between gap-2 ${
                                isOver
                                  ? "border-[#FECACA] bg-[#FEF2F2]"
                                  : "border-[#FDE68A] bg-[#FFFBEB]"
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-semibold text-[#171412] truncate">
                                    {movement.customerName}
                                  </span>
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                                      isOver
                                        ? "bg-[#B91C1C] text-white"
                                        : "bg-[#9A5B13] text-white"
                                    }`}
                                  >
                                    {alert.label}
                                  </span>
                                </div>
                                <p className="text-[11px] font-mono text-[#6E655F] mt-0.5">
                                  {movement.ticketLabel || "Deuda"} · Vence{" "}
                                  {movement.dueDate || "—"}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-xs font-mono tabular-nums font-bold text-[#171412]">
                                  {formatARS(remainingAmount)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openMovementFor(
                                      movement.customerId,
                                      "payment",
                                      remainingAmount
                                    )
                                  }
                                  className="min-h-[28px] px-2.5 rounded-lg bg-[#1E6B43] text-white text-[11px] font-semibold hover:bg-[#175434]"
                                >
                                  Cobrar
                                </button>
                              </div>
                            </div>
                          );
                        }
                      )}
                    </div>
                  </div>
                )}

                {customerAlerts.urgentChecks.length > 0 && (
                  <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#171412]">
                        Cheques diferidos próximos ({customerAlerts.urgentChecks.length})
                      </span>
                      <span className="text-[11px] font-mono font-bold text-[#9A5B13]">
                        {formatARS(customerAlerts.upcomingChecksAmount)}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto pr-0.5">
                      {customerAlerts.urgentChecks.map(
                        ({ movement, checkDueDate, alert }) => {
                          const isOver = alert.status === "overdue";
                          const busy = updatingCheckId === movement.id;
                          return (
                            <div
                              key={movement.id}
                              className={`rounded-xl border p-2.5 flex flex-wrap items-center justify-between gap-2 ${
                                isOver
                                  ? "border-[#FECACA] bg-[#FEF2F2]"
                                  : "border-[#FDE68A] bg-[#FFFBEB]"
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-semibold text-[#171412] truncate">
                                    {movement.customerName}
                                  </span>
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                                      isOver
                                        ? "bg-[#B91C1C] text-white"
                                        : "bg-[#9A5B13] text-white"
                                    }`}
                                  >
                                    {alert.label}
                                  </span>
                                </div>
                                <p className="text-[11px] font-mono text-[#6E655F] mt-0.5">
                                  {movement.checkNumber
                                    ? `Ch. #${movement.checkNumber}`
                                    : "Cheque"}{" "}
                                  {movement.checkBank ? `(${movement.checkBank})` : ""} ·
                                  Cobro {checkDueDate}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-xs font-mono tabular-nums font-bold text-[#171412]">
                                  {formatARS(movement.amount)}
                                </span>
                                {onUpdateDebtCheckStatus && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void handleCustomerCheckAction(
                                        movement,
                                        "cleared"
                                      )
                                    }
                                    className="min-h-[28px] px-2.5 rounded-lg bg-[#1E6B43] text-white text-[11px] font-semibold hover:bg-[#175434] disabled:opacity-50"
                                  >
                                    Cobrar hoy
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        }
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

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
                    const alertSum = customerAlerts.customerAlertSummaryMap.get(c.id);
                    const alertTag =
                      alertSum && alertSum.overdueDebtsCount > 0
                        ? " · [VENCIDA]"
                        : alertSum && alertSum.totalAlertsCount > 0
                          ? " · [PRÓX. VENC.]"
                          : "";
                    return (
                      <option key={c.id} value={c.id}>
                        {c.name} {bal > 0 ? `(Debe ${formatARS(bal)})` : "(Sin deuda)"}{alertTag}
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
                <>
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

                  {movMethod === "Cheque" && (
                    <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex flex-col gap-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium text-[#6E655F]">
                            N° de Cheque
                          </span>
                          <input
                            type="text"
                            maxLength={64}
                            value={movCheckNumber}
                            onChange={(e) => setMovCheckNumber(e.target.value)}
                            placeholder="Ej. 00091234"
                            className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white font-mono text-xs text-[#171412]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium text-[#6E655F]">
                            Banco
                          </span>
                          <input
                            type="text"
                            maxLength={100}
                            value={movCheckBank}
                            onChange={(e) => setMovCheckBank(e.target.value)}
                            placeholder="Ej. Macro / Santander"
                            className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                          />
                        </label>
                      </div>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-semibold text-[#171412]">
                          Fecha de cobro / vencimiento
                        </span>
                        <input
                          type="date"
                          required
                          value={movCheckDueDate}
                          onChange={(e) => setMovCheckDueDate(e.target.value)}
                          className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white font-mono text-xs text-[#171412]"
                        />
                      </label>
                      <p className="text-[11px] text-[#9A5B13]">
                        {(movCheckDueDate || movDate) > getTodayIsoDate()
                          ? "Cheque diferido: queda en cartera pendiente y descuenta la deuda al acreditarse."
                          : "Fecha igual o anterior a hoy: acredita el pago de inmediato."}
                      </p>
                    </div>
                  )}
                </>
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

            {/* Right column: clients with debt + checks + ledger */}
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
                      const pendingCh = stats?.pendingChecksAmount ?? 0;
                      const alertSum = customerAlerts.customerAlertSummaryMap.get(customer.id);
                      const urgentBadge =
                        alertSum?.mostUrgentDebtAlert ?? alertSum?.mostUrgentCheckAlert;
                      const isOver = Boolean(
                        urgentBadge?.isAlert && urgentBadge.status === "overdue"
                      );
                      const isUrgent = Boolean(urgentBadge?.isAlert);
                      return (
                        <div
                          key={customer.id}
                          className={`py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                            isOver
                              ? "border-l-4 border-l-[#B91C1C] bg-[#FEF2F2]/60 px-3 rounded-r-xl"
                              : isUrgent
                                ? "border-l-4 border-l-[#D97706] bg-[#FFFBEB]/70 px-3 rounded-r-xl"
                                : ""
                          }`}
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-sm font-semibold text-[#171412]">
                                {customer.name}
                              </p>
                              {alertSum?.mostUrgentDebtAlert?.isAlert && (
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded font-semibold border ${
                                    alertSum.mostUrgentDebtAlert.status === "overdue"
                                      ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                                      : "bg-[#FFFBEB] border-[#FDE68A] text-[#9A5B13]"
                                  }`}
                                >
                                  {alertSum.mostUrgentDebtAlert.label}
                                </span>
                              )}
                              {alertSum?.mostUrgentCheckAlert?.isAlert && (
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded font-semibold border ${
                                    alertSum.mostUrgentCheckAlert.status === "overdue"
                                      ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                                      : "bg-[#FFFBEB] border-[#FDE68A] text-[#9A5B13]"
                                  }`}
                                >
                                  {alertSum.mostUrgentCheckAlert.label}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] font-mono text-[#6E655F]">
                              Cargado: {formatARS(stats?.totalDebtCharged ?? 0)} · Acreditado:{" "}
                              {formatARS(stats?.totalPaid ?? 0)}
                              {pendingCh > 0
                                ? ` · Cheques en cartera: ${formatARS(pendingCh)}`
                                : ""}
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

              {customerChecksPortfolio.length > 0 && (
                <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-[#171412]">
                        Cartera de cheques de clientes
                      </h3>
                      <p className="text-[11px] text-[#6E655F]">
                        Acreditación automática en la fecha de cobro. Si un cheque es rechazado, la deuda del cliente se reactiva automáticamente.
                      </p>
                    </div>
                    {pendingCustomerChecksTotal > 0 && (
                      <span className="text-xs font-mono tabular-nums font-semibold px-2.5 py-1 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[#9A5B13]">
                        En cartera diferida: {formatARS(pendingCustomerChecksTotal)}
                      </span>
                    )}
                  </div>

                  <div className="divide-y divide-[#F2EEE8]">
                    {customerChecksPortfolio.map(({ movement, effectiveStatus }) => {
                      const isRejecting = rejectingCheckId === movement.id;
                      const busy = updatingCheckId === movement.id;
                      const checkAlert =
                        effectiveStatus === "pending"
                          ? customerAlerts.checkAlertMap.get(movement.id)
                          : undefined;
                      const isUrgentCheck = Boolean(checkAlert?.isAlert);
                      const isOverdueCheck = Boolean(
                        checkAlert?.isAlert && checkAlert.status === "overdue"
                      );
                      return (
                        <div
                          key={movement.id}
                          className={`py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                            isOverdueCheck
                              ? "border-l-4 border-l-[#B91C1C] bg-[#FEF2F2]/60 px-3 rounded-r-xl"
                              : isUrgentCheck
                                ? "border-l-4 border-l-[#D97706] bg-[#FFFBEB]/70 px-3 rounded-r-xl"
                                : ""
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-[#171412]">
                                {movement.customerName}
                              </span>
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded font-semibold border ${
                                  effectiveStatus === "cleared"
                                    ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#1E6B43]"
                                    : effectiveStatus === "rejected"
                                      ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                                      : "bg-[#FFFBEB] border-[#FDE68A] text-[#9A5B13]"
                                }`}
                              >
                                {effectiveStatus === "cleared"
                                  ? "Cobrado"
                                  : effectiveStatus === "rejected"
                                    ? "Rechazado"
                                    : "Pendiente"}
                              </span>
                              {isUrgentCheck && checkAlert && (
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded font-semibold border inline-flex items-center gap-1 ${
                                    isOverdueCheck
                                      ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                                      : "bg-[#FFFBEB] border-[#FDE68A] text-[#9A5B13]"
                                  }`}
                                >
                                  <BellRing className="w-3 h-3" />
                                  {checkAlert.label}
                                </span>
                              )}
                              {movement.checkNumber && (
                                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#FAF8F5] border border-[#E6DFD5]">
                                  Ch. #{movement.checkNumber}
                                </span>
                              )}
                              {movement.checkBank && (
                                <span className="text-[11px] text-[#6E655F]">
                                  {movement.checkBank}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] font-mono text-[#6E655F] mt-0.5">
                              Recibido: {movement.movementDate} · Cobro:{" "}
                              {movement.checkDueDate || movement.movementDate}
                              {movement.checkRejectionReason
                                ? ` · Motivo: ${movement.checkRejectionReason}`
                                : ""}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <span className="text-sm font-mono tabular-nums font-bold text-[#171412]">
                              {formatARS(movement.amount)}
                            </span>
                            {onUpdateDebtCheckStatus && effectiveStatus !== "cleared" && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleCustomerCheckAction(movement, "cleared")
                                }
                                className="min-h-[28px] px-2.5 rounded-lg bg-[#1E6B43] text-white text-[11px] font-semibold hover:bg-[#175434]"
                              >
                                Cobrar hoy
                              </button>
                            )}
                            {onUpdateDebtCheckStatus &&
                              effectiveStatus !== "rejected" &&
                              (isRejecting ? (
                                <div className="inline-flex flex-wrap items-center gap-1">
                                  <input
                                    type="text"
                                    maxLength={160}
                                    value={rejectReasonInput}
                                    onChange={(e) => setRejectReasonInput(e.target.value)}
                                    placeholder="Motivo rechazo"
                                    className="min-h-[28px] px-2 rounded border border-[#E6DFD5] bg-[#FAF8F5] text-[11px] w-32"
                                  />
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void handleCustomerCheckAction(
                                        movement,
                                        "rejected",
                                        rejectReasonInput.trim()
                                      )
                                    }
                                    className="min-h-[28px] px-2 rounded bg-[#B91C1C] text-white text-[11px] font-semibold"
                                  >
                                    Confirmar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRejectingCheckId(null);
                                      setRejectReasonInput("");
                                    }}
                                    className="min-h-[28px] px-1.5 rounded border border-[#E6DFD5] text-[11px] text-[#6E655F]"
                                  >
                                    No
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setRejectingCheckId(movement.id);
                                    setRejectReasonInput("");
                                  }}
                                  className="min-h-[28px] px-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-[11px] font-semibold"
                                >
                                  Rechazar cheque
                                </button>
                              ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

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
                      const isCheck =
                        m.kind === "payment" && m.paymentMethod === "Cheque";
                      const checkEff = isCheck
                        ? getEffectiveCheckStatus({
                            paymentMethod: m.paymentMethod,
                            checkDueDate: m.checkDueDate,
                            checkStatus: m.checkStatus,
                          })
                        : null;
                      const movAlert =
                        m.kind === "debt"
                          ? customerAlerts.debtAlertMap.get(m.id)
                          : checkEff === "pending"
                            ? customerAlerts.checkAlertMap.get(m.id)
                            : undefined;
                      const isUrgentMov = Boolean(movAlert?.isAlert);
                      const isOverMov = Boolean(
                        movAlert?.isAlert && movAlert.status === "overdue"
                      );
                      return (
                        <div
                          key={m.id}
                          className={`py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                            isOverMov
                              ? "border-l-4 border-l-[#B91C1C] bg-[#FEF2F2]/60 px-3 rounded-r-xl"
                              : isUrgentMov
                                ? "border-l-4 border-l-[#D97706] bg-[#FFFBEB]/70 px-3 rounded-r-xl"
                                : ""
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-[#171412]">
                                {m.customerName}
                              </span>
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                                  m.kind === "payment"
                                    ? m.paymentMethod === "Nota de Credito"
                                      ? "bg-[#EFF6FF] text-[#1D4ED8]"
                                      : "bg-[#ECFDF5] text-[#1E6B43]"
                                    : "bg-[#FEF2F2] text-[#B91C1C]"
                                }`}
                              >
                                {m.kind === "payment"
                                  ? m.paymentMethod === "Nota de Credito"
                                    ? "Nota de Crédito"
                                    : "Cobro / Entrega"
                                  : "Deuda"}
                              </span>
                              <span className="text-[11px] text-[#6E655F]">
                                {m.ticketLabel || m.paymentMethod}
                              </span>
                              {checkEff && (
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded font-semibold border ${
                                    checkEff === "cleared"
                                      ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#1E6B43]"
                                      : checkEff === "rejected"
                                        ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                                        : "bg-[#FFFBEB] border-[#FDE68A] text-[#9A5B13]"
                                  }`}
                                >
                                  {checkEff === "cleared"
                                    ? "Cheque cobrado"
                                    : checkEff === "rejected"
                                      ? "Cheque rechazado"
                                      : "Cheque pendiente"}
                                </span>
                              )}
                              {isUrgentMov && movAlert && (
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded font-semibold border inline-flex items-center gap-1 ${
                                    isOverMov
                                      ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                                      : "bg-[#FFFBEB] border-[#FDE68A] text-[#9A5B13]"
                                  }`}
                                >
                                  <BellRing className="w-3 h-3" />
                                  {movAlert.label}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] font-mono text-[#6E655F] mt-0.5">
                              {m.movementDate}
                              {m.dueDate ? ` · Vence ${m.dueDate}` : ""}
                              {isCheck && m.checkNumber ? ` · Ch. #${m.checkNumber}` : ""}
                              {isCheck && m.checkDueDate ? ` · Cobro ${m.checkDueDate}` : ""}
                              {m.notes ? ` · ${m.notes}` : ""}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`text-sm font-mono tabular-nums font-bold ${
                                checkEff === "rejected"
                                  ? "text-[#B91C1C] line-through"
                                  : checkEff === "pending"
                                    ? "text-[#9A5B13]"
                                    : m.kind === "payment"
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

      {/* SUBTAB 4: Notas de Crédito */}
      {activeSubTab === "credit_notes" && (
        <div className="grid grid-cols-1 lg:grid-cols-[440px_1fr] gap-5 items-start">
          <form
            onSubmit={(e) => void handleSubmitCreditNote(e)}
            className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3.5"
          >
            <div>
              <h2 className="text-base font-semibold text-[#171412] flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#7A1C2E]" />
                <span>Emitir Nota de Crédito</span>
              </h2>
              <p className="text-xs text-[#6E655F] mt-0.5">
                Seleccioná el ticket de venta, elegí los artículos devueltos y el sistema repondrá el stock automáticamente.
              </p>
            </div>

            {lastCreatedNote && onPrintCreditNote && (
              <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-[#1E6B43]">
                  <p className="font-semibold">
                    NC #{String(lastCreatedNote.noteNumber).padStart(5, "0")} emitida
                  </p>
                  <p className="font-mono">
                    {formatARS(lastCreatedNote.total)} · Stock repuesto
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onPrintCreditNote(lastCreatedNote)}
                  className="min-h-[34px] px-3 rounded-lg bg-[#1E6B43] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#175434]"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Imprimir NC</span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">
                  Filtrar por cliente
                </span>
                <select
                  value={ncCustomerFilter}
                  onChange={(e) => {
                    setNcCustomerFilter(e.target.value);
                    setNcSelectedSaleId("");
                    setNcReturnQtyByIdx({});
                  }}
                  className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                >
                  <option value="all">Todos / Consumidor Final</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#6E655F]">Fecha</span>
                <input
                  type="date"
                  required
                  value={ncDate}
                  onChange={(e) => setNcDate(e.target.value)}
                  className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono text-xs text-[#171412]"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-[#171412]">
                Ticket de venta de origen *
              </span>
              <select
                required
                value={ncSelectedSaleId}
                onChange={(e) => {
                  setNcSelectedSaleId(e.target.value);
                  setNcReturnQtyByIdx({});
                }}
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
              >
                <option value="">Seleccionar venta...</option>
                {eligibleSalesForCreditNote.slice(0, 80).map((s) => (
                  <option key={s.id} value={s.id}>
                    #{String(s.ticketNumber).padStart(5, "0")} ·{" "}
                    {new Date(s.createdAt).toLocaleDateString("es-AR")} ·{" "}
                    {s.customerName || "Consumidor Final"} · {formatARS(s.total)}
                  </option>
                ))}
              </select>
            </label>

            {selectedSaleForNc && (
              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#171412]">
                    Artículos del ticket #{String(selectedSaleForNc.ticketNumber).padStart(5, "0")}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<number, number> = {};
                      for (const line of ncDraftLines) {
                        if (line.maxReturnable > 0) next[line.idx] = line.maxReturnable;
                      }
                      setNcReturnQtyByIdx(next);
                    }}
                    className="text-[11px] font-semibold text-[#7A1C2E] hover:underline"
                  >
                    Devolver todo
                  </button>
                </div>

                <div className="divide-y divide-[#E6DFD5] max-h-60 overflow-y-auto">
                  {ncDraftLines.map((line) => (
                    <div
                      key={`${line.item.wineId}_${line.idx}`}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-[#171412] truncate">
                          {line.item.nombre}
                          {line.item.variantLabel ? ` (${line.item.variantLabel})` : ""}
                        </p>
                        <p className="text-[11px] font-mono text-[#6E655F]">
                          Vendido: {line.item.qty}
                          {line.alreadyReturned > 0
                            ? ` · Ya devuelto: ${line.alreadyReturned}`
                            : ""}{" "}
                          · {formatARS(line.effectiveUnitPrice)} c/u
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <input
                          type="number"
                          min={0}
                          max={line.maxReturnable}
                          disabled={line.maxReturnable === 0}
                          value={line.returnQty}
                          onChange={(e) => {
                            const val = Math.max(
                              0,
                              Math.min(
                                line.maxReturnable,
                                Math.round(Number(e.target.value) || 0)
                              )
                            );
                            setNcReturnQtyByIdx((prev) => ({
                              ...prev,
                              [line.idx]: val,
                            }));
                          }}
                          className="w-16 min-h-[34px] px-2 rounded-lg border border-[#E6DFD5] bg-white font-mono text-center text-xs font-bold text-[#171412] disabled:opacity-40"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="pt-2 border-t border-[#E6DFD5] flex items-center justify-between text-xs">
                  <span className="font-medium text-[#6E655F]">Total Nota de Crédito</span>
                  <span className="text-base font-mono tabular-nums font-bold text-[#7A1C2E]">
                    {formatARS(ncDraftTotal)}
                  </span>
                </div>
              </div>
            )}

            <label
              className={`flex items-start gap-2.5 p-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs ${
                selectedSaleForNc && !selectedSaleForNc.customerId
                  ? "opacity-55 cursor-not-allowed"
                  : "cursor-pointer"
              }`}
            >
              <input
                type="checkbox"
                checked={
                  selectedSaleForNc
                    ? Boolean(selectedSaleForNc.customerId && ncCreditToAccount)
                    : ncCreditToAccount
                }
                disabled={Boolean(selectedSaleForNc && !selectedSaleForNc.customerId)}
                onChange={(e) => setNcCreditToAccount(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#7A1C2E] shrink-0"
              />
              <div>
                <span className="font-semibold text-[#171412] block">
                  Acreditar saldo a Cuenta Corriente del cliente
                </span>
                <span className="text-[11px] text-[#6E655F]">
                  {selectedSaleForNc && !selectedSaleForNc.customerId
                    ? "Este ticket fue a Consumidor Final sin cliente asignado (solo reintegra stock)."
                    : "Descuenta deuda en Cuenta Corriente o deja saldo a favor del cliente."}
                </span>
              </div>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">
                Motivo / Observaciones
              </span>
              <input
                type="text"
                maxLength={500}
                value={ncNotes}
                onChange={(e) => setNcNotes(e.target.value)}
                placeholder="Ej. Cambio de cosecha, botella defectuosa..."
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
              />
            </label>

            <button
              type="submit"
              disabled={savingNc || !selectedSaleForNc || ncDraftTotal <= 0 || !onCreateCreditNote}
              className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center justify-center gap-2 disabled:opacity-45"
            >
              {savingNc ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>Emitir Nota de Crédito y reponer stock</span>
            </button>
          </form>

          {/* Emitted Credit Notes history */}
          <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-[#171412]">
                Historial de Notas de Crédito emitidas
              </h3>
              <span className="text-xs font-mono tabular-nums text-[#6E655F]">
                {creditNotes.length} comprobante(s)
              </span>
            </div>

            {creditNotes.length === 0 ? (
              <p className="text-xs text-[#6E655F] py-8 text-center">
                Aún no se emitieron Notas de Crédito. Podés emitir una desde un ticket de venta existente.
              </p>
            ) : (
              <div className="divide-y divide-[#F2EEE8]">
                {creditNotes.map((cn) => (
                  <div
                    key={cn.id}
                    className="py-3.5 flex flex-wrap items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-mono font-bold text-[#171412]">
                          NC #{String(cn.noteNumber).padStart(5, "0")}
                        </span>
                        <span className="text-xs font-semibold text-[#171412]">
                          {cn.customerName}
                        </span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-md font-semibold ${
                            cn.creditToAccount
                              ? "bg-[#ECFDF5] text-[#1E6B43]"
                              : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#6E655F]"
                          }`}
                        >
                          {cn.creditToAccount ? "Acreditado en Cta. Cte." : "Devolución"}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-[#6E655F] mt-0.5">
                        {cn.movementDate} · Ref. Ticket #{String(cn.saleTicketNumber).padStart(5, "0")}
                        {cn.notes ? ` · ${cn.notes}` : ""}
                      </p>
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {cn.items.map((it, i) => (
                          <span
                            key={`${it.wineId}_${i}`}
                            className="text-[11px] px-2 py-0.5 rounded bg-[#FAF8F5] border border-[#E6DFD5] text-[#171412]"
                          >
                            {it.qty}x {it.nombre}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="text-sm font-mono tabular-nums font-bold text-[#1E6B43]">
                        {formatARS(cn.total)}
                      </span>
                      {onPrintCreditNote && (
                        <button
                          type="button"
                          onClick={() => onPrintCreditNote(cn)}
                          className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Imprimir</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
