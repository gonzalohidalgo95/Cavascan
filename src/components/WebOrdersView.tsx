import { useMemo, useState } from "react";
import {
  AlertCircle,
  Banknote,
  BellRing,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  MapPin,
  MessageCircle,
  Phone,
  QrCode,
  Receipt,
  RefreshCw,
  Store,
  Truck,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";
import type { WebOrder, WebOrderStatus, WineItem } from "../types/wine";
import { formatARS } from "../lib/storage";
import { playNewWebOrderChime } from "../lib/webAudioAlert";

interface WebOrdersViewProps {
  orders: WebOrder[];
  wines: WineItem[];
  soundMuted: boolean;
  onToggleSoundMute: () => void;
  onConfirmOrder: (order: WebOrder) => Promise<void>;
  onSendToPos: (order: WebOrder) => void;
  onCancelOrder: (order: WebOrder) => Promise<void>;
  onUpdateOrderStatus?: (orderId: string, nextStatus: WebOrderStatus) => Promise<void>;
}

const STATUS_FILTERS: Array<"Todos" | WebOrderStatus> = [
  "Todos",
  "recibido",
  "preparado",
  "facturado",
  "cobrado",
  "entregado",
  "finalizado",
  "Pendiente",
  "Confirmado",
  "Completado",
  "Cancelado",
];

function getStatusBadgeClass(status: WebOrderStatus): string {
  switch (status) {
    case "recibido":
    case "Pendiente":
      return "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]";
    case "preparado":
    case "Confirmado":
      return "bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]";
    case "facturado":
      return "bg-[#F3E8FF] border-[#E9D5FF] text-[#7E22CE]";
    case "cobrado":
      return "bg-[#FEF3C7] border-[#FDE68A] text-[#B45309]";
    case "entregado":
    case "Completado":
      return "bg-[#ECFDF5] border-[#A7F3D0] text-[#1E6B43]";
    case "finalizado":
      return "bg-[#E0F2FE] border-[#BAE6FD] text-[#0369A1]";
    case "Cancelado":
      return "bg-[#F5F3F0] border-[#E6DFD5] text-[#6E655F]";
    default:
      return "bg-[#FAF8F5] border-[#E6DFD5] text-[#171412]";
  }
}

function buildWhatsAppCustomerLink(phone: string, order: WebOrder): string {
  const digits = phone.replace(/\D/g, "");
  const cleanDigits = digits.startsWith("54") ? digits : `549${digits.replace(/^0+/, "")}`;
  const msg = `Hola ${order.customerName}! Te escribimos por tu pedido en ${order.storeName} por ${formatARS(
    order.total
  )}.`;
  return `https://wa.me/${cleanDigits}?text=${encodeURIComponent(msg)}`;
}

export default function WebOrdersView({
  orders,
  wines,
  soundMuted,
  onToggleSoundMute,
  onConfirmOrder,
  onSendToPos,
  onCancelOrder,
  onUpdateOrderStatus,
}: WebOrdersViewProps) {
  const [statusFilter, setStatusFilter] = useState<"Todos" | WebOrderStatus>("Todos");
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [orderErrors, setOrderErrors] = useState<Record<string, string>>({});

  const winesById = useMemo(() => new Map(wines.map((w) => [w.id, w])), [wines]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {
      Todos: orders.length,
      Pendiente: 0,
      Confirmado: 0,
      Completado: 0,
      Cancelado: 0,
    };
    for (const o of orders) {
      c[o.status] = (c[o.status] ?? 0) + 1;
    }
    return c;
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const sorted = [...orders].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    if (statusFilter === "Todos") return sorted;
    return sorted.filter((o) => o.status === statusFilter);
  }, [orders, statusFilter]);

  const handleConfirm = async (order: WebOrder) => {
    setBusyOrderId(order.id);
    setOrderErrors((prev) => {
      const next = { ...prev };
      delete next[order.id];
      return next;
    });
    try {
      await onConfirmOrder(order);
    } catch (err) {
      setOrderErrors((prev) => ({
        ...prev,
        [order.id]:
          err instanceof Error ? err.message : "No se pudo confirmar el pedido.",
      }));
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleCancel = async (order: WebOrder) => {
    setBusyOrderId(order.id);
    setOrderErrors((prev) => {
      const next = { ...prev };
      delete next[order.id];
      return next;
    });
    try {
      await onCancelOrder(order);
    } catch (err) {
      setOrderErrors((prev) => ({
        ...prev,
        [order.id]:
          err instanceof Error ? err.message : "No se pudo cancelar el pedido.",
      }));
    } finally {
      setBusyOrderId(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header & Sound Control */}
      <section className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-editorial text-2xl sm:text-3xl font-bold text-[#171412]">
              Pedidos Web
            </h1>
            {counts.Pendiente > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-[#DC2626] text-white text-xs font-mono font-bold tabular-nums">
                {counts.Pendiente}{" "}
                {counts.Pendiente === 1 ? "pendiente" : "pendientes"}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-[#6E655F]">
            Gestioná en tiempo real los pedidos que ingresan desde tu Catálogo Público, confirmá stock o pasalos directo a Caja POS para facturar.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleSoundMute}
            aria-pressed={soundMuted}
            className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
              soundMuted
                ? "border-[#E6DFD5] bg-[#FAF8F5] text-[#6E655F] hover:bg-[#F2EEE8]"
                : "border-[#A7F3D0] bg-[#ECFDF5] text-[#1E6B43] hover:bg-[#D1FAE5]"
            }`}
          >
            {soundMuted ? (
              <VolumeX className="w-4 h-4" />
            ) : (
              <Volume2 className="w-4 h-4" />
            )}
            <span>{soundMuted ? "Alerta silenciada" : "Alerta sonora activa"}</span>
          </button>

          <button
            type="button"
            onClick={() => playNewWebOrderChime()}
            title="Reproducir sonido de alerta de nuevo pedido"
            className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-medium text-[#171412] inline-flex items-center gap-1.5"
          >
            <BellRing className="w-3.5 h-3.5 text-[#7A1C2E]" />
            <span>Probar timbre</span>
          </button>
        </div>
      </section>

      {/* Filter Bar */}
      <section className="bg-white border border-[#E6DFD5] rounded-2xl p-2 flex flex-wrap items-center gap-1.5">
        {STATUS_FILTERS.map((tab) => {
          const active = statusFilter === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors tabular-nums ${
                active
                  ? "bg-[#7A1C2E] text-white"
                  : "text-[#564243] hover:bg-[#FAF8F5]"
              }`}
            >
              <span>{tab}</span>
              <span
                className={`px-1.5 py-0.2 rounded font-mono text-[11px] ${
                  active
                    ? "bg-white/20 text-white"
                    : "bg-[#F2EEE8] text-[#6E655F]"
                }`}
              >
                {counts[tab] ?? 0}
              </span>
            </button>
          );
        })}
      </section>

      {/* Orders Feed */}
      {filteredOrders.length === 0 ? (
        <div className="bg-white border border-[#E6DFD5] rounded-2xl p-10 text-center flex flex-col items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center">
            <ClipboardList className="w-6 h-6" />
          </div>
          <h2 className="font-editorial text-xl font-bold text-[#171412]">
            {statusFilter === "Todos"
              ? "Todavía no hay pedidos web"
              : `No hay pedidos en estado "${statusFilter}"`}
          </h2>
          <p className="text-xs sm:text-sm text-[#6E655F] max-w-md">
            Cuando tus clientes confirmen un pedido desde el Catálogo Público, aparecerá acá al instante con una alerta sonora.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredOrders.map((order) => {
            const isBusy = busyOrderId === order.id;
            const errMsg = orderErrors[order.id];
            const createdLabel = new Date(order.createdAt).toLocaleString("es-AR", {
              day: "2-digit",
              month: "2-digit",
              year: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
            });
            const isDelivery = order.deliveryMode === "delivery";

            return (
              <article
                key={order.id}
                className={`bg-white border rounded-2xl p-4 sm:p-5 flex flex-col gap-3.5 shadow-2xs ${
                  order.status === "Pendiente"
                    ? "border-[#7A1C2E]/45 ring-1 ring-[#7A1C2E]/10"
                    : "border-[#E6DFD5]"
                }`}
              >
                {/* Card Top Header: ID + Timestamp + Status + Delivery Badge */}
                <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#E6DFD5]/80">
                  <div className="flex flex-col gap-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#7A1C2E]">
                        #{order.id.slice(-6).toUpperCase()}
                      </span>
                      <span className="text-xs text-[#6E655F] font-mono tabular-nums">
                        {createdLabel}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${getStatusBadgeClass(
                          order.status
                        )}`}
                      >
                        {order.status}
                      </span>
                    </div>

                    <h2 className="font-editorial text-xl font-bold text-[#171412] leading-snug truncate">
                      {order.customerName}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {/* Visual Modality Distinction */}
                    <div
                      className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold tracking-wide inline-flex items-center gap-1.5 ${
                        isDelivery
                          ? "bg-[#FEF2F2] border-[#FECACA] text-[#7A1C2E]"
                          : "bg-[#ECFDF5] border-[#A7F3D0] text-[#1E6B43]"
                      }`}
                    >
                      {isDelivery ? (
                        <Truck className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Store className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {isDelivery ? "ENVÍO A DOMICILIO" : "RETIRO EN LOCAL"}
                      </span>
                    </div>

                    {/* Payment Method Badge */}
                    <div className="px-2.5 py-1.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] text-[11px] font-bold tracking-wide inline-flex items-center gap-1.5">
                      {order.paymentMethod?.includes("Tarjeta") ? (
                        <CreditCard className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                      ) : order.paymentMethod?.includes("Transferencia") || order.paymentMethod?.includes("QR") ? (
                        <QrCode className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                      ) : (
                        <Banknote className="w-3.5 h-3.5 text-[#1E6B43] shrink-0" />
                      )}
                      <span>{order.paymentMethod || "Efectivo"}</span>
                    </div>
                  </div>
                </div>

                {/* Contact & Delivery Address Block */}
                <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3 flex flex-col gap-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#171412]">
                      <Phone className="w-3.5 h-3.5 text-[#7A1C2E]" />
                      <span className="font-mono">{order.customerPhone || "Sin teléfono"}</span>
                    </span>
                    {order.customerPhone && (
                      <a
                        href={buildWhatsAppCustomerLink(order.customerPhone, order)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1E6B43] hover:underline"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>Escribir por WhatsApp</span>
                      </a>
                    )}
                  </div>

                  {isDelivery ? (
                    <div className="pt-1.5 mt-1 border-t border-[#E6DFD5]/80 flex flex-col gap-1 text-[#171412]">
                      <div className="flex items-start gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0 mt-0.5" />
                        <div className="flex flex-col gap-0.5">
                          <span className="font-semibold">
                            Zona: {order.shippingZoneName || "Sin especificar"} (
                            {order.shippingCost > 0
                              ? formatARS(order.shippingCost)
                              : "Gratis"}
                            )
                          </span>
                          <span>
                            {order.streetAddress}
                            {order.floorApartment
                              ? ` · Piso/Depto: ${order.floorApartment}`
                              : ""}
                          </span>
                          {order.references && (
                            <span className="text-[#6E655F]">
                              Ref / Entre calles: {order.references}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#1E6B43] font-medium pt-0.5">
                      Retira personalmente en el local (sin costo de envío).
                    </p>
                  )}
                </div>

                {/* Line Items & Breakdown */}
                <div className="flex flex-col gap-1.5 text-xs">
                  {order.items.map((item, idx) => {
                    const isCombo = Boolean(
                      item.comboComponents && item.comboComponents.length > 0
                    );
                    let stockHint: string | null = null;
                    if (order.status === "Pendiente") {
                      if (isCombo) {
                        const lacking: string[] = [];
                        for (const comp of item.comboComponents!) {
                          const compWine = winesById.get(comp.wineId);
                          const needed = Math.max(1, Math.round(comp.qty || 1)) * item.qty;
                          if (compWine && (compWine.outOfStock || compWine.cantidad < needed)) {
                            lacking.push(`${compWine.nombre}: ${compWine.cantidad}`);
                          }
                        }
                        if (lacking.length > 0) {
                          stockHint = `Stock ${lacking.join(", ")}`;
                        }
                      } else {
                        const wine = winesById.get(item.wineId);
                        if (wine && (wine.outOfStock || wine.cantidad < item.qty)) {
                          stockHint = `Stock: ${wine.cantidad}`;
                        }
                      }
                    }
                    return (
                      <div
                        key={`${item.wineId}_${item.variantId}_${idx}`}
                        className="flex items-start justify-between gap-2 py-1 border-b border-[#F2EEE8] last:border-b-0 tabular-nums"
                      >
                        <div className="min-w-0 flex-1 flex flex-col">
                          <div className="flex flex-wrap items-center gap-x-1">
                            <span className="font-semibold text-[#171412]">
                              {item.qty} × {item.nombre}
                            </span>
                            {isCombo && (
                              <span className="text-[10px] font-semibold uppercase tracking-wide text-[#7A1C2E]">
                                · Combo
                              </span>
                            )}
                            {!isCombo && item.variantLabel && (
                              <span className="text-[#6E655F]">
                                ({item.variantLabel})
                              </span>
                            )}
                            {!isCombo && item.promoName && (
                              <span className="text-[11px] font-medium text-[#1E6B43]">
                                · {item.promoName}
                              </span>
                            )}
                            {stockHint && (
                              <span className="px-1.5 py-0.2 rounded bg-[#FEF3C7] text-[#92400E] text-[10px] font-semibold">
                                {stockHint}
                              </span>
                            )}
                          </div>
                          {isCombo && (
                            <div className="pl-3 mt-0.5 flex flex-col gap-0.5 text-[11px] text-[#6E655F]">
                              {item.comboComponents!.map((comp, cIdx) => (
                                <span key={`${comp.wineId}_${comp.variantId}_${cIdx}`}>
                                  - {comp.qty * item.qty} × {comp.nombre}
                                  {comp.variantLabel ? ` (${comp.variantLabel})` : ""}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <span className="font-mono font-semibold text-[#171412] shrink-0">
                          {formatARS(item.lineTotal)}
                        </span>
                      </div>
                    );
                  })}

                  <div className="pt-2 mt-1 border-t border-[#E6DFD5] flex flex-col gap-1 tabular-nums">
                    <div className="flex items-center justify-between text-[#6E655F]">
                      <span>Subtotal ({order.totalUnits} unid.)</span>
                      <span className="font-mono">{formatARS(order.subtotal)}</span>
                    </div>
                    {isDelivery && (
                      <div className="flex items-center justify-between text-[#6E655F]">
                        <span>Envío ({order.shippingZoneName || "Zona"})</span>
                        <span className="font-mono">
                          {order.shippingCost > 0
                            ? formatARS(order.shippingCost)
                            : "Gratis"}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between text-sm font-bold text-[#171412]">
                      <span>Total del pedido</span>
                      <span className="font-mono text-base text-[#7A1C2E]">
                        {formatARS(order.total)}
                      </span>
                    </div>
                  </div>
                </div>

                {errMsg && (
                  <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs font-medium text-[#B91C1C] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errMsg}</span>
                  </div>
                )}

                {/* Action Buttons */}
                {(order.status === "Pendiente" || order.status === "Confirmado") && (
                  <div className="pt-2 border-t border-[#E6DFD5]/70 flex flex-wrap items-center gap-2">
                    {order.status === "Pendiente" && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleConfirm(order)}
                        className="min-h-[40px] px-3.5 rounded-xl bg-[#1E6B43] text-white text-xs font-semibold hover:bg-[#165434] disabled:opacity-55 inline-flex items-center gap-1.5"
                      >
                        {isBusy ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        <span>Confirmar pedido</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onSendToPos(order)}
                      className="flex-1 min-h-[40px] px-3.5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] disabled:opacity-55 inline-flex items-center justify-center gap-1.5"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      <span>Facturar / Pasar a Caja</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleCancel(order)}
                      title={
                        order.stockDeducted
                          ? "Cancelar pedido y devolver las unidades al stock"
                          : "Cancelar pedido"
                      }
                      className="min-h-[40px] px-3 rounded-xl border border-[#FECACA] bg-white text-[#B91C1C] text-xs font-semibold hover:bg-[#FEF2F2] disabled:opacity-55 inline-flex items-center gap-1.5"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>
                        {order.stockDeducted ? "Cancelar y devolver stock" : "Cancelar"}
                      </span>
                    </button>
                  </div>
                )}

                {order.status === "Completado" && (
                  <div className="pt-2 border-t border-[#E6DFD5]/70 flex items-center justify-between text-[11px] text-[#1E6B43] font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Facturado en Caja / POS</span>
                    </span>
                    {order.stockDeducted && (
                      <span className="font-mono text-[#6E655F]">Stock descontado</span>
                    )}
                  </div>
                )}

                {/* Status Selector & Flow */}
                {onUpdateOrderStatus && (
                  <div className="pt-2 border-t border-[#E6DFD5]/70 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#6E655F]">
                      Cambiar estado del pedido:
                    </span>
                    <select
                      value={order.status}
                      disabled={isBusy}
                      onChange={(e) => void onUpdateOrderStatus(order.id, e.target.value as WebOrderStatus)}
                      className="min-h-[38px] px-3 rounded-xl border border-[#7A1C2E]/40 bg-[#FAF8F5] text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    >
                      <option value="recibido">Recibido</option>
                      <option value="preparado">Preparado</option>
                      <option value="facturado">Facturado</option>
                      <option value="cobrado">Cobrado</option>
                      <option value="entregado">Entregado</option>
                      <option value="finalizado">Finalizado</option>
                      <option value="Pendiente">Pendiente</option>
                      <option value="Confirmado">Confirmado</option>
                      <option value="Completado">Completado</option>
                      <option value="Cancelado">Cancelado</option>
                    </select>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
