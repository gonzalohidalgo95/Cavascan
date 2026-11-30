import { useMemo, useState } from "react";
import {
  Banknote,
  BookOpen,
  Check,
  CreditCard,
  QrCode,
  RefreshCw,
  Smartphone,
  Split,
  X,
} from "lucide-react";
import type {
  PosItemDiscountType,
  PosPaymentMethod,
  PosPaymentSplit,
  PosSale,
  PosSaleItem,
  PosSinglePaymentMethod,
} from "../types/wine";
import { computePosItemLineTotals } from "../types/wine";
import { formatTicketNumber } from "../lib/posPrinter";
import { formatARS } from "../lib/storage";

const SINGLE_PAYMENT_METHODS: PosSinglePaymentMethod[] = [
  "Efectivo",
  "Transferencia",
  "QR Mercado Pago",
  "QR Cuenta DNI",
  "QR MODO",
  "QR Otros",
  "Posnet Debito",
  "Posnet Credito",
  "Cuenta Corriente",
];

function getMethodIcon(method: PosPaymentMethod) {
  switch (method) {
    case "Efectivo":
      return <Banknote className="w-3.5 h-3.5" />;
    case "Transferencia":
      return <Smartphone className="w-3.5 h-3.5" />;
    case "QR":
    case "QR Mercado Pago":
    case "QR Cuenta DNI":
    case "QR MODO":
    case "QR Otros":
      return <QrCode className="w-3.5 h-3.5" />;
    case "Posnet Debito":
    case "Posnet Credito":
      return <CreditCard className="w-3.5 h-3.5" />;
    case "Cuenta Corriente":
      return <BookOpen className="w-3.5 h-3.5" />;
    case "Mixto":
      return <Split className="w-3.5 h-3.5" />;
  }
}

interface PosEditSaleModalProps {
  sale: PosSale;
  onSave: (updated: PosSale) => Promise<void>;
  onClose: () => void;
}

export default function PosEditSaleModal({
  sale,
  onSave,
  onClose,
}: PosEditSaleModalProps) {
  const [customerName, setCustomerName] = useState(sale.customerName);
  const [notes, setNotes] = useState(sale.notes);
  const [items, setItems] = useState<PosSaleItem[]>(() =>
    sale.items.map((it) => ({ ...it }))
  );

  const [adjMode, setAdjMode] = useState<"none" | "discount" | "surcharge">(
    sale.adjustmentAmount < 0
      ? "discount"
      : sale.adjustmentAmount > 0
        ? "surcharge"
        : "none"
  );
  const [adjAmountStr, setAdjAmountStr] = useState(
    sale.adjustmentAmount !== 0 ? String(Math.abs(sale.adjustmentAmount)) : ""
  );
  const [adjLabel, setAdjLabel] = useState(sale.adjustmentLabel);

  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>(
    sale.paymentMethod
  );
  const [singleRef, setSingleRef] = useState(
    sale.paymentMethod !== "Mixto" ? sale.payments[0]?.reference || "" : ""
  );
  const [cashTenderedStr, setCashTenderedStr] = useState(
    sale.cashTendered !== null && sale.cashTendered !== undefined
      ? String(sale.cashTendered)
      : ""
  );
  const [splits, setSplits] = useState<PosPaymentSplit[]>(() => {
    if (sale.paymentMethod === "Mixto" && sale.payments.length >= 2) {
      return sale.payments.map((p) => ({ ...p }));
    }
    return [
      {
        method:
          sale.paymentMethod === "Mixto" ? "Efectivo" : sale.paymentMethod,
        amount: sale.total,
        reference: sale.payments[0]?.reference || "",
      },
      { method: "Transferencia", amount: 0, reference: "" },
    ];
  });

  const [openDiscountIdx, setOpenDiscountIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const subtotal = useMemo(
    () =>
      items.reduce(
        (acc, it) =>
          acc +
          computePosItemLineTotals(
            it.qty,
            it.unitPrice,
            it.discountType,
            it.discountValue
          ).netTotal,
        0
      ),
    [items]
  );

  const adjustmentAmount = useMemo(() => {
    if (adjMode === "none" || subtotal <= 0) return 0;
    const raw = Math.max(0, Math.round(Number(adjAmountStr) || 0));
    if (raw <= 0) return 0;
    return adjMode === "discount" ? -Math.min(subtotal, raw) : raw;
  }, [adjAmountStr, adjMode, subtotal]);

  const total = Math.max(0, subtotal + adjustmentAmount);

  const cashTendered = useMemo(() => {
    const trimmed = cashTenderedStr.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) return null;
    return Math.round(num);
  }, [cashTenderedStr]);

  const changeDue = useMemo(() => {
    if (paymentMethod !== "Efectivo" || cashTendered === null) return null;
    return Math.max(0, cashTendered - total);
  }, [cashTendered, paymentMethod, total]);

  const splitsSum = useMemo(
    () =>
      splits.reduce(
        (acc, s) => acc + Math.max(0, Math.round(Number(s.amount) || 0)),
        0
      ),
    [splits]
  );
  const splitsDiff = total - splitsSum;

  const canSave = useMemo(() => {
    if (saving || items.length === 0) return false;
    if (paymentMethod === "Mixto") {
      return splits.some((s) => s.amount > 0) && Math.abs(splitsDiff) <= 1;
    }
    if (
      paymentMethod === "Efectivo" &&
      cashTendered !== null &&
      cashTendered < total
    ) {
      return false;
    }
    return true;
  }, [cashTendered, items.length, paymentMethod, saving, splits, splitsDiff, total]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setErrorText(null);

    const nextItems: PosSaleItem[] = items.map((it) => {
      const unitPrice = Math.max(0, Math.round(it.unitPrice || 0));
      const calc = computePosItemLineTotals(
        it.qty,
        unitPrice,
        it.discountType,
        it.discountValue
      );
      const hasDiscount = Boolean(it.discountType) && calc.discountAmount > 0;
      const baseItem: PosSaleItem = {
        wineId: it.wineId,
        variantId: it.variantId,
        nombre: it.nombre,
        variantLabel: it.variantLabel,
        codigoBarra: it.codigoBarra,
        qty: it.qty,
        unitPrice,
        lineTotal: calc.netTotal,
      };
      if (hasDiscount) {
        baseItem.discountType = it.discountType;
        baseItem.discountValue = calc.normalizedValue;
        baseItem.discountAmount = calc.discountAmount;
      }
      return baseItem;
    });

    const nextPayments: PosPaymentSplit[] =
      paymentMethod === "Mixto"
        ? splits
            .filter((s) => s.amount > 0)
            .map((s) => ({
              method: s.method,
              amount: Math.round(s.amount),
              reference: s.reference.trim(),
            }))
        : [
            {
              method: paymentMethod,
              amount: total,
              reference: singleRef.trim(),
            },
          ];

    const updatedSale: PosSale = {
      ...sale,
      customerName: customerName.trim(),
      notes: notes.trim(),
      items: nextItems,
      subtotal,
      adjustmentAmount,
      adjustmentLabel:
        adjustmentAmount === 0
          ? ""
          : adjLabel.trim() ||
            (adjustmentAmount < 0 ? "Descuento" : "Recargo"),
      total,
      paymentMethod,
      payments: nextPayments,
      cashTendered: paymentMethod === "Efectivo" ? cashTendered : null,
      changeDue: paymentMethod === "Efectivo" ? changeDue : null,
      updatedAt: new Date().toISOString(),
    };

    try {
      await onSave(updatedSale);
      onClose();
    } catch (err) {
      setErrorText(
        err instanceof Error ? err.message : "No se pudo guardar el cobro."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Editar cobro ${formatTicketNumber(sale.ticketNumber)}`}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-[#FAF8F5] w-full sm:max-w-xl max-h-[92vh] rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="px-5 py-4 bg-white border-b border-[#E6DFD5] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#171412]">
              Editar cobro {formatTicketNumber(sale.ticketNumber)}
            </h2>
            <p className="text-xs text-[#6E655F]">
              Modificá el medio de pago, montos, comprobantes o datos del cliente
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar edición de cobro"
            className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-[#6E655F] hover:bg-[#FAF8F5]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-4">
          {errorText && (
            <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]">
              {errorText}
            </div>
          )}

          {/* Customer & notes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">Cliente</span>
              <input
                type="text"
                maxLength={120}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Nombre del cliente (opcional)"
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-[#6E655F]">Notas internas</span>
              <input
                type="text"
                maxLength={300}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Observación de caja (opcional)"
                className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
            </label>
          </div>

          {/* Item unit prices & individual discounts */}
          <div className="bg-white border border-[#E6DFD5] rounded-xl p-3.5 flex flex-col gap-2">
            <span className="text-xs font-semibold text-[#171412]">
              Detalle cobrado (podés ajustar precio o descuento por producto)
            </span>
            <div className="divide-y divide-[#F2EEE8]">
              {items.map((it, idx) => {
                const calc = computePosItemLineTotals(
                  it.qty,
                  it.unitPrice,
                  it.discountType,
                  it.discountValue
                );
                const hasDto = calc.discountAmount > 0;
                const activeType: PosItemDiscountType =
                  it.discountType ?? "percent";
                const isOpen = openDiscountIdx === idx;

                return (
                  <div
                    key={`${it.wineId}_${it.variantId}_${idx}`}
                    className="py-2 flex flex-col gap-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-[#171412] truncate">
                          <span className="font-mono tabular-nums font-semibold">
                            {it.qty}x
                          </span>{" "}
                          {it.nombre}
                        </p>
                        {it.variantLabel && (
                          <p className="text-[11px] text-[#6E655F] truncate">
                            {it.variantLabel}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setOpenDiscountIdx((prev) =>
                            prev === idx ? null : idx
                          );
                          if (!it.discountType) {
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, discountType: "percent" }
                                  : row
                              )
                            );
                          }
                        }}
                        className={`min-h-[28px] px-2 rounded-lg border text-[11px] font-mono tabular-nums font-semibold shrink-0 ${
                          hasDto
                            ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#1E6B43]"
                            : isOpen
                              ? "border-[#7A1C2E] bg-[#7A1C2E]/5 text-[#7A1C2E]"
                              : "border-[#E6DFD5] bg-[#FAF8F5] text-[#6E655F] hover:text-[#171412]"
                        }`}
                      >
                        {hasDto
                          ? activeType === "percent"
                            ? `-${calc.normalizedValue}%`
                            : `-${formatARS(calc.discountAmount)}`
                          : "Dto."}
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[11px] text-[#6E655F] font-mono">$</span>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={it.unitPrice}
                          aria-label={`Precio unitario de ${it.nombre}`}
                          onChange={(e) => {
                            const val = Math.max(
                              0,
                              Math.round(Number(e.target.value) || 0)
                            );
                            setItems((prev) =>
                              prev.map((row, i) => {
                                if (i !== idx) return row;
                                const nextCalc = computePosItemLineTotals(
                                  row.qty,
                                  val,
                                  row.discountType,
                                  row.discountValue
                                );
                                return {
                                  ...row,
                                  unitPrice: val,
                                  discountAmount: nextCalc.discountAmount,
                                  lineTotal: nextCalc.netTotal,
                                };
                              })
                            );
                          }}
                          className="w-20 sm:w-24 min-h-[34px] px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-right font-mono tabular-nums text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
                        />
                      </div>

                      <div className="w-20 text-right font-mono tabular-nums shrink-0 flex flex-col items-end">
                        {hasDto && (
                          <span className="text-[10px] text-[#6E655F] line-through leading-none mb-0.5">
                            {formatARS(calc.grossTotal)}
                          </span>
                        )}
                        <span className="font-semibold text-[#171412]">
                          {formatARS(calc.netTotal)}
                        </span>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] px-2.5 py-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-1 min-w-[160px]">
                          <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-[#F2EEE8] rounded-lg shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setItems((prev) =>
                                  prev.map((row, i) => {
                                    if (i !== idx) return row;
                                    const nextCalc = computePosItemLineTotals(
                                      row.qty,
                                      row.unitPrice,
                                      "percent",
                                      row.discountValue
                                    );
                                    return {
                                      ...row,
                                      discountType: "percent",
                                      discountValue: nextCalc.normalizedValue,
                                      discountAmount: nextCalc.discountAmount,
                                      lineTotal: nextCalc.netTotal,
                                    };
                                  })
                                )
                              }
                              className={`min-h-[28px] w-7 rounded text-[11px] font-mono font-semibold ${
                                activeType === "percent"
                                  ? "bg-white text-[#171412] shadow-xs"
                                  : "text-[#6E655F]"
                              }`}
                            >
                              %
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setItems((prev) =>
                                  prev.map((row, i) => {
                                    if (i !== idx) return row;
                                    const nextCalc = computePosItemLineTotals(
                                      row.qty,
                                      row.unitPrice,
                                      "amount",
                                      row.discountValue
                                    );
                                    return {
                                      ...row,
                                      discountType: "amount",
                                      discountValue: nextCalc.normalizedValue,
                                      discountAmount: nextCalc.discountAmount,
                                      lineTotal: nextCalc.netTotal,
                                    };
                                  })
                                )
                              }
                              className={`min-h-[28px] w-7 rounded text-[11px] font-mono font-semibold ${
                                activeType === "amount"
                                  ? "bg-white text-[#171412] shadow-xs"
                                  : "text-[#6E655F]"
                              }`}
                            >
                              $
                            </button>
                          </div>

                          <input
                            type="number"
                            min={0}
                            max={activeType === "percent" ? 100 : undefined}
                            step={activeType === "percent" ? "any" : 1}
                            value={it.discountValue ? it.discountValue : ""}
                            placeholder={
                              activeType === "percent" ? "Ej. 10%" : "Dto. $"
                            }
                            onChange={(e) => {
                              const raw = Math.max(0, Number(e.target.value) || 0);
                              setItems((prev) =>
                                prev.map((row, i) => {
                                  if (i !== idx) return row;
                                  const nextCalc = computePosItemLineTotals(
                                    row.qty,
                                    row.unitPrice,
                                    activeType,
                                    raw
                                  );
                                  return {
                                    ...row,
                                    discountType: activeType,
                                    discountValue: nextCalc.normalizedValue,
                                    discountAmount: nextCalc.discountAmount,
                                    lineTotal: nextCalc.netTotal,
                                  };
                                })
                              );
                            }}
                            className="flex-1 min-w-[70px] min-h-[30px] px-2 rounded-lg border border-[#E6DFD5] bg-white font-mono tabular-nums text-xs font-semibold text-[#171412]"
                          />
                        </div>

                        <div className="flex items-center gap-2 shrink-0 ml-auto">
                          {hasDto && (
                            <span className="text-[11px] font-mono tabular-nums font-semibold text-[#1E6B43]">
                              -{formatARS(calc.discountAmount)}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        discountType: undefined,
                                        discountValue: undefined,
                                        discountAmount: undefined,
                                        lineTotal: Math.max(
                                          0,
                                          Math.round(row.qty * row.unitPrice)
                                        ),
                                      }
                                    : row
                                )
                              );
                              setOpenDiscountIdx(null);
                            }}
                            className="min-h-[28px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-[11px] font-medium text-[#6E655F] hover:text-[#B91C1C]"
                          >
                            {hasDto ? "Quitar" : "Cerrar"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Discount / Surcharge */}
          <div className="bg-white border border-[#E6DFD5] rounded-xl p-3.5 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#171412]">
                Ajuste / Descuento / Recargo
              </span>
              <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#F2EEE8] rounded-lg">
                {(
                  [
                    ["none", "Sin ajuste"],
                    ["discount", "Descuento"],
                    ["surcharge", "Recargo"],
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setAdjMode(m)}
                    className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-medium ${
                      adjMode === m
                        ? "bg-white text-[#171412] shadow-xs font-semibold"
                        : "text-[#6E655F]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {adjMode !== "none" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={adjAmountStr}
                  onChange={(e) => setAdjAmountStr(e.target.value)}
                  placeholder="Monto $ ARS"
                  className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-xs text-[#171412]"
                />
                <input
                  type="text"
                  maxLength={80}
                  value={adjLabel}
                  onChange={(e) => setAdjLabel(e.target.value)}
                  placeholder="Motivo (ej. Dto. efectivo)"
                  className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                />
              </div>
            )}

            <div className="flex items-baseline justify-between pt-2 border-t border-[#F2EEE8]">
              <span className="text-xs font-semibold text-[#6E655F]">
                Total del ticket
              </span>
              <span className="text-xl font-mono font-bold tabular-nums text-[#7A1C2E]">
                {formatARS(total)}
              </span>
            </div>
          </div>

          {/* Payment Method & Splits */}
          <div className="bg-white border border-[#E6DFD5] rounded-xl p-3.5 flex flex-col gap-2.5">
            <span className="text-xs font-semibold text-[#171412]">
              Modo de pago
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {([...SINGLE_PAYMENT_METHODS, "Mixto"] as PosPaymentMethod[]).map(
                (method) => {
                  const active = paymentMethod === method;
                  return (
                    <button
                      key={method}
                      type="button"
                      onClick={() => {
                        setPaymentMethod(method);
                        if (
                          method === "Mixto" &&
                          splits.reduce((a, b) => a + b.amount, 0) === 0
                        ) {
                          setSplits([
                            { method: "Efectivo", amount: total, reference: "" },
                            { method: "Transferencia", amount: 0, reference: "" },
                          ]);
                        }
                      }}
                      className={`min-h-[38px] px-2 rounded-xl border text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                        active
                          ? "border-[#7A1C2E] bg-[#7A1C2E] text-white"
                          : "border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] hover:bg-[#F2EEE8]"
                      }`}
                    >
                      {getMethodIcon(method)}
                      <span className="truncate">
                        {method === "Posnet Debito"
                          ? "Débito"
                          : method === "Posnet Credito"
                            ? "Crédito"
                            : method === "QR Mercado Pago"
                              ? "Mercado Pago"
                              : method === "QR Cuenta DNI"
                                ? "Cuenta DNI"
                                : method === "QR MODO"
                                  ? "MODO"
                                  : method === "QR Otros"
                                    ? "Otros QR"
                                    : method === "Cuenta Corriente"
                                      ? "Cta. Cte."
                                      : method}
                      </span>
                    </button>
                  );
                }
              )}
            </div>

            {paymentMethod === "Efectivo" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#6E655F]">
                    Abona con $ (opcional)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={cashTenderedStr}
                    onChange={(e) => setCashTenderedStr(e.target.value)}
                    placeholder={String(total)}
                    className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] font-mono tabular-nums text-xs font-semibold text-[#171412]"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#6E655F]">
                    Referencia / Nota (opcional)
                  </span>
                  <input
                    type="text"
                    maxLength={80}
                    value={singleRef}
                    onChange={(e) => setSingleRef(e.target.value)}
                    placeholder="Ej. Caja mostrador"
                    className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                  />
                </label>
                {cashTendered !== null && (
                  <p
                    className={`sm:col-span-2 text-xs font-mono tabular-nums font-semibold ${
                      cashTendered < total ? "text-[#B91C1C]" : "text-[#1E6B43]"
                    }`}
                  >
                    {cashTendered < total
                      ? `Falta cubrir ${formatARS(total - cashTendered)}`
                      : `Vuelto: ${formatARS(changeDue ?? 0)}`}
                  </p>
                )}
              </div>
            )}

            {paymentMethod !== "Efectivo" && paymentMethod !== "Mixto" && (
              <input
                type="text"
                maxLength={80}
                value={singleRef}
                onChange={(e) => setSingleRef(e.target.value)}
                placeholder="N° lote / cupón / comprobante / titular (opcional)"
                className="min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
              />
            )}

            {paymentMethod === "Mixto" && (
              <div className="flex flex-col gap-2 pt-1">
                {splits.map((sp, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 sm:grid-cols-[135px_100px_1fr_28px] gap-1.5 items-center"
                  >
                    <select
                      value={sp.method}
                      onChange={(e) =>
                        setSplits((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? {
                                  ...row,
                                  method: e.target.value as PosSinglePaymentMethod,
                                }
                              : row
                          )
                        )
                      }
                      className="min-h-[36px] px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs font-medium text-[#171412]"
                    >
                      {SINGLE_PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={sp.amount || ""}
                      placeholder="0"
                      onChange={(e) => {
                        const val = Math.max(
                          0,
                          Math.round(Number(e.target.value) || 0)
                        );
                        setSplits((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, amount: val } : row
                          )
                        );
                      }}
                      className="min-h-[36px] px-2 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-right font-mono tabular-nums text-xs font-semibold text-[#171412]"
                    />
                    <input
                      type="text"
                      maxLength={80}
                      value={sp.reference}
                      placeholder="Comprobante / lote"
                      onChange={(e) =>
                        setSplits((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, reference: e.target.value } : row
                          )
                        )
                      }
                      className="min-h-[36px] px-2.5 rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412]"
                    />
                    {splits.length > 2 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setSplits((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="Quitar medio de pago"
                        className="h-7 w-7 rounded text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center justify-center"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <span />
                    )}
                  </div>
                ))}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2">
                    {splits.length < 5 && (
                      <button
                        type="button"
                        onClick={() =>
                          setSplits((prev) => [
                            ...prev,
                            {
                              method: "QR Mercado Pago",
                              amount: Math.max(0, splitsDiff),
                              reference: "",
                            },
                          ])
                        }
                        className="text-[#7A1C2E] font-semibold hover:underline"
                      >
                        + Agregar medio
                      </button>
                    )}
                    {splitsDiff > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setSplits((prev) =>
                            prev.map((row, i) =>
                              i === prev.length - 1
                                ? { ...row, amount: row.amount + splitsDiff }
                                : row
                            )
                          )
                        }
                        className="text-[#171412] font-medium underline"
                      >
                        Completar {formatARS(splitsDiff)}
                      </button>
                    )}
                  </div>
                  <span
                    className={`font-mono tabular-nums font-semibold ${
                      Math.abs(splitsDiff) <= 1 ? "text-[#1E6B43]" : "text-[#B91C1C]"
                    }`}
                  >
                    {Math.abs(splitsDiff) <= 1
                      ? "Cubierto"
                      : splitsDiff > 0
                        ? `Falta ${formatARS(splitsDiff)}`
                        : `Sobra ${formatARS(Math.abs(splitsDiff))}`}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 bg-white border-t border-[#E6DFD5] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD5] text-xs font-medium text-[#6E655F] hover:text-[#171412]"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={!canSave}
            className="min-h-[42px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5 disabled:opacity-45"
          >
            {saving ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            <span>Guardar cambios</span>
          </button>
        </div>
      </form>
    </div>
  );
}
