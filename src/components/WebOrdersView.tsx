import { useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Banknote,
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  ClipboardList,
  Clock,
  CreditCard,
  History,
  MessageCircle,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  Store,
  Truck,
  User,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from "lucide-react";
import type {
  WebOrder,
  WebOrderStatus,
  WebOrderStatusHistoryActorRole,
  WebOrderStatusHistoryEntry,
  WineItem,
} from "../types/wine";
import { formatARS } from "../lib/storage";
import { playNewWebOrderChime } from "../lib/webAudioAlert";

interface WebOrdersViewProps {
  orders: WebOrder[];
  wines: WineItem[];
  soundMuted: boolean;
  onToggleSoundMute: () => void;
  onConfirmOrder: (order: WebOrder) => Promise<void>;
  onSendToPos: (order: WebOrder) => void;
  onCancelOrder: (order: WebOrder, note?: string) => Promise<void>;
  onUpdateOrderStatus?: (
    orderId: string,
    nextStatus: WebOrderStatus,
    note?: string
  ) => Promise<void>;
}

type CanonicalWebOrderStatus =
  | "Pendiente"
  | "Confirmado"
  | "Preparado"
  | "En camino / Listo"
  | "Completado"
  | "Cancelado";

type DeliveryFilterMode = "all" | "pickup" | "delivery";

interface CancelConfirmationState {
  order: WebOrder;
  viaStatusSelect: boolean;
  note: string;
}

const SIX_STATUS_OPTIONS: readonly CanonicalWebOrderStatus[] = [
  "Pendiente",
  "Confirmado",
  "Preparado",
  "En camino / Listo",
  "Completado",
  "Cancelado",
];

const STATUS_FILTERS: Array<"Todos" | CanonicalWebOrderStatus> = [
  "Todos",
  ...SIX_STATUS_OPTIONS,
];

function normalizeToSixStatus(status: WebOrderStatus): CanonicalWebOrderStatus {
  switch (status) {
    case "Pendiente":
    case "recibido":
      return "Pendiente";
    case "Confirmado":
    case "facturado":
    case "cobrado":
      return "Confirmado";
    case "Preparado":
    case "preparado":
      return "Preparado";
    case "En camino / Listo":
    case "entregado":
      return "En camino / Listo";
    case "Completado":
    case "finalizado":
      return "Completado";
    case "Cancelado":
      return "Cancelado";
    default:
      return "Pendiente";
  }
}

function formatOrderStatusLabel(status: WebOrderStatus): string {
  switch (status) {
    case "recibido":
      return "Recibido";
    case "preparado":
      return "Preparado";
    case "facturado":
      return "Facturado";
    case "cobrado":
      return "Cobrado";
    case "entregado":
      return "Entregado";
    case "finalizado":
      return "Finalizado";
    default:
      return status;
  }
}

function getStatusBadgeStyle(status: CanonicalWebOrderStatus): {
  pill: string;
  dot: string;
} {
  switch (status) {
    case "Pendiente":
      return {
        pill: "bg-[#FEF3C7] border-[#FDE68A] text-[#B45309]",
        dot: "bg-[#D97706]",
      };
    case "Confirmado":
      return {
        pill: "bg-[#E0F2FE] border-[#BAE6FD] text-[#0369A1]",
        dot: "bg-[#0284C7]",
      };
    case "Preparado":
      return {
        pill: "bg-[#F3E8FF] border-[#E9D5FF] text-[#7E22CE]",
        dot: "bg-[#9333EA]",
      };
    case "En camino / Listo":
      return {
        pill: "bg-[#CCFBF1] border-[#99F6E4] text-[#0F766E]",
        dot: "bg-[#0D9488]",
      };
    case "Completado":
      return {
        pill: "bg-[#ECFDF5] border-[#A7F3D0] text-[#1E6B43]",
        dot: "bg-[#16A34A]",
      };
    case "Cancelado":
      return {
        pill: "bg-[#F5F3F0] border-[#E6DFD5] text-[#6E655F]",
        dot: "bg-[#9CA3AF]",
      };
  }
}

function cleanVariantLabel(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  const trimmed = String(raw).trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "null" || lower === "undefined") return "";
  return trimmed;
}

function formatDateTimeShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatActorRoleLabel(role?: WebOrderStatusHistoryActorRole): string {
  switch (role) {
    case "owner":
      return "Propietario";
    case "employee":
      return "Empleado";
    case "superadmin":
      return "Admin";
    case "customer":
      return "Cliente";
    case "system":
      return "Sistema / POS";
    default:
      return "";
  }
}

function buildWhatsAppCustomerLink(phone: string, order: WebOrder): string {
  const digits = phone.replace(/\D/g, "");
  const cleanDigits = digits.startsWith("54")
    ? digits
    : `549${digits.replace(/^0+/, "")}`;
  const msg = `Hola ${order.customerName}! Te escribimos por tu pedido #${order.id
    .slice(-6)
    .toUpperCase()} en ${order.storeName} por ${formatARS(order.total)}.`;
  return `https://wa.me/${cleanDigits}?text=${encodeURIComponent(msg)}`;
}

function getSortedStatusHistory(order: WebOrder): WebOrderStatusHistoryEntry[] {
  if (!Array.isArray(order.statusHistory) || order.statusHistory.length === 0) {
    return [];
  }
  return [...order.statusHistory].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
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
  const [statusFilter, setStatusFilter] = useState<"Todos" | CanonicalWebOrderStatus>(
    "Todos"
  );
  const [hideZeroStatuses, setHideZeroStatuses] = useState(false);
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryFilterMode>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedOrderIds, setExpandedOrderIds] = useState<Set<string>>(() => new Set());
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [orderErrors, setOrderErrors] = useState<Record<string, string>>({});
  const [cancelConfirm, setCancelConfirm] = useState<CancelConfirmationState | null>(
    null
  );

  const winesById = useMemo(() => new Map(wines.map((w) => [w.id, w])), [wines]);

  const counts = useMemo(() => {
    const c: Record<"Todos" | CanonicalWebOrderStatus, number> = {
      Todos: orders.length,
      Pendiente: 0,
      Confirmado: 0,
      Preparado: 0,
      "En camino / Listo": 0,
      Completado: 0,
      Cancelado: 0,
    };
    for (const o of orders) {
      const canonical = normalizeToSixStatus(o.status);
      c[canonical] += 1;
    }
    return c;
  }, [orders]);

  const visibleStatusFilters = useMemo(() => {
    if (!hideZeroStatuses) return STATUS_FILTERS;
    return STATUS_FILTERS.filter(
      (tab) => tab === "Todos" || tab === statusFilter || (counts[tab] ?? 0) > 0
    );
  }, [counts, hideZeroStatuses, statusFilter]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, "");
    const qCode = q.replace(/^#/, "");

    const sorted = [...orders].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return sorted.filter((order) => {
      if (
        statusFilter !== "Todos" &&
        normalizeToSixStatus(order.status) !== statusFilter
      ) {
        return false;
      }
      if (deliveryFilter !== "all" && order.deliveryMode !== deliveryFilter) {
        return false;
      }
      if (q) {
        const nameMatch = order.customerName.toLowerCase().includes(q);
        const codeMatch =
          order.id.toLowerCase().includes(qCode) ||
          order.id.slice(-6).toLowerCase().includes(qCode);
        const phoneStr = (order.customerPhone || "").toLowerCase();
        const phoneDigits = phoneStr.replace(/\D/g, "");
        const phoneMatch =
          phoneStr.includes(q) || (qDigits.length >= 3 && phoneDigits.includes(qDigits));
        if (!nameMatch && !codeMatch && !phoneMatch) {
          return false;
        }
      }
      return true;
    });
  }, [deliveryFilter, orders, searchQuery, statusFilter]);

  const hasActiveSearchOrModality =
    deliveryFilter !== "all" || searchQuery.trim().length > 0;

  const toggleOrderExpanded = (orderId: string) => {
    setExpandedOrderIds((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) {
        next.delete(orderId);
      } else {
        next.add(orderId);
      }
      return next;
    });
  };

  const clearOrderError = (orderId: string) => {
    setOrderErrors((prev) => {
      if (!(orderId in prev)) return prev;
      const next = { ...prev };
      delete next[orderId];
      return next;
    });
  };

  const handleConfirm = async (order: WebOrder) => {
    setBusyOrderId(order.id);
    clearOrderError(order.id);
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

  const handleExecuteCancel = async () => {
    if (!cancelConfirm) return;
    const { order, viaStatusSelect, note } = cancelConfirm;
    const trimmedNote = note.trim() || undefined;
    setBusyOrderId(order.id);
    clearOrderError(order.id);
    try {
      if (viaStatusSelect && onUpdateOrderStatus && !order.stockDeducted) {
        await onUpdateOrderStatus(order.id, "Cancelado", trimmedNote);
      } else {
        await onCancelOrder(order, trimmedNote);
      }
      setCancelConfirm(null);
    } catch (err) {
      setOrderErrors((prev) => ({
        ...prev,
        [order.id]:
          err instanceof Error ? err.message : "No se pudo cancelar el pedido.",
      }));
      setCancelConfirm(null);
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleStatusDropdownChange = async (
    order: WebOrder,
    nextStatus: CanonicalWebOrderStatus
  ) => {
    const currentCanonical = normalizeToSixStatus(order.status);
    if (nextStatus === currentCanonical && nextStatus === order.status) return;
    if (nextStatus === "Cancelado") {
      setCancelConfirm({ order, viaStatusSelect: true, note: "" });
      return;
    }
    if (!onUpdateOrderStatus) return;
    setBusyOrderId(order.id);
    clearOrderError(order.id);
    try {
      await onUpdateOrderStatus(order.id, nextStatus);
    } catch (err) {
      setOrderErrors((prev) => ({
        ...prev,
        [order.id]:
          err instanceof Error
            ? err.message
            : "No se pudo actualizar el estado del pedido.",
      }));
    } finally {
      setBusyOrderId(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Header & Sound Control */}
      <section className="bg-white border border-[#E6DFD5] rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-editorial text-2xl sm:text-3xl font-bold text-[#171412]">
              Pedidos Web
            </h1>
            {counts.Pendiente > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-[#DC2626] text-white text-xs font-mono font-bold tabular-nums whitespace-nowrap">
                {counts.Pendiente}{" "}
                {counts.Pendiente === 1 ? "pendiente" : "pendientes"}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-[#6E655F]">
            Gestioná en tiempo real los pedidos del Catálogo Público, confirmá stock o pasalos a Caja POS para facturar.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleSoundMute}
            aria-pressed={soundMuted}
            className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
              soundMuted
                ? "border-[#E6DFD5] bg-[#FAF8F5] text-[#6E655F] hover:bg-[#F2EEE8]"
                : "border-[#A7F3D0] bg-[#ECFDF5] text-[#1E6B43] hover:bg-[#D1FAE5]"
            }`}
          >
            {soundMuted ? (
              <VolumeX className="w-4 h-4 shrink-0" />
            ) : (
              <Volume2 className="w-4 h-4 shrink-0" />
            )}
            <span>{soundMuted ? "Alerta silenciada" : "Alerta sonora activa"}</span>
          </button>

          <button
            type="button"
            onClick={() => playNewWebOrderChime()}
            title="Reproducir sonido de alerta de nuevo pedido"
            className="min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-medium text-[#171412] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <BellRing className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
            <span>Probar timbre</span>
          </button>
        </div>
      </section>

      {/* Flujo Operativo, Search & Modality Filter */}
      <section className="bg-white border border-[#E6DFD5] rounded-2xl p-3.5 flex flex-col gap-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          {/* Quick Search */}
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#6E655F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por cliente, teléfono o código (#...)"
              aria-label="Buscar pedidos web por cliente, teléfono o código"
              className="w-full min-h-[40px] pl-9 pr-9 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs sm:text-sm text-[#171412] placeholder:text-[#8B817A] focus:outline-none focus:border-[#7A1C2E] focus:bg-white transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Limpiar búsqueda"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md text-[#6E655F] hover:text-[#171412] hover:bg-[#E6DFD5]/50 inline-flex items-center justify-center"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Modality Filter */}
          <div
            role="group"
            aria-label="Filtrar por modalidad de entrega"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] self-start md:self-auto overflow-x-auto max-w-full"
          >
            {(
              [
                { id: "all", label: "Todos", icon: null },
                { id: "pickup", label: "Retiro en local", icon: Store },
                { id: "delivery", label: "Envío a domicilio", icon: Truck },
              ] as const
            ).map((opt) => {
              const active = deliveryFilter === opt.id;
              const IconComp = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDeliveryFilter(opt.id)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? "bg-white text-[#7A1C2E] border border-[#E6DFD5] shadow-2xs"
                      : "text-[#6E655F] hover:text-[#171412]"
                  }`}
                >
                  {IconComp && <IconComp className="w-3.5 h-3.5 shrink-0" />}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Flujo Operativo Header & 6 Status Pills */}
        <div className="pt-2.5 border-t border-[#E6DFD5]/70 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#6E655F]">
              Flujo operativo
            </span>
            <label className="inline-flex items-center gap-1.5 text-xs text-[#6E655F] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideZeroStatuses}
                onChange={(e) => setHideZeroStatuses(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-[#CFC6BA] accent-[#7A1C2E]"
              />
              <span>Ocultar estados en 0</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {visibleStatusFilters.map((tab) => {
              const active = statusFilter === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`min-h-[36px] px-3.5 rounded-full border text-xs font-semibold inline-flex items-center gap-2 transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                    active
                      ? "bg-[#7A1C2E] border-[#7A1C2E] text-white"
                      : "bg-white border-[#E6DFD5] text-[#171412] hover:bg-[#FAF8F5]"
                  }`}
                >
                  <span>{tab}</span>
                  <span
                    className={`min-w-[20px] h-5 px-1.5 rounded-full font-mono text-[11px] inline-flex items-center justify-center ${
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
          </div>
        </div>
      </section>

      {/* Orders Feed */}
      {filteredOrders.length === 0 ? (
        <div className="bg-white border border-[#E6DFD5] rounded-2xl p-10 text-center flex flex-col items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center">
            <ClipboardList className="w-6 h-6" />
          </div>
          <h2 className="font-editorial text-xl font-bold text-[#171412]">
            {orders.length === 0
              ? "Todavía no hay pedidos web"
              : hasActiveSearchOrModality || statusFilter !== "Todos"
                ? "No hay pedidos que coincidan con el filtro"
                : `No hay pedidos en estado "${statusFilter}"`}
          </h2>
          <p className="text-xs sm:text-sm text-[#6E655F] max-w-md">
            {orders.length === 0
              ? "Cuando tus clientes confirmen un pedido desde el Catálogo Público, aparecerá acá al instante con una alerta sonora."
              : "Probá cambiando el estado, la modalidad o limpiando el texto de búsqueda."}
          </p>
          {(hasActiveSearchOrModality || statusFilter !== "Todos") && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter("Todos");
                setDeliveryFilter("all");
                setSearchQuery("");
              }}
              className="mt-1 min-h-[40px] px-4 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412]"
            >
              Mostrar todos los pedidos
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          {filteredOrders.map((order) => {
            const isBusy = busyOrderId === order.id;
            const errMsg = orderErrors[order.id];
            const isExpanded = expandedOrderIds.has(order.id);
            const createdLabel = formatDateTimeShort(order.createdAt);
            const isDelivery = order.deliveryMode === "delivery";
            const canonicalStatus = normalizeToSixStatus(order.status);
            const badgeStyle = getStatusBadgeStyle(canonicalStatus);
            const isClosed =
              order.status === "Completado" || order.status === "Cancelado";
            const sortedHistory = getSortedStatusHistory(order);
            const latestHistory =
              sortedHistory.length > 0
                ? sortedHistory[sortedHistory.length - 1]
                : null;

            const deliveryLine = isDelivery
              ? [
                  `${order.shippingZoneName || "Envío"} (${
                    order.shippingCost > 0 ? formatARS(order.shippingCost) : "Gratis"
                  })`,
                  order.streetAddress,
                  order.floorApartment ? `Piso/Depto: ${order.floorApartment}` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")
              : "Retira personalmente en el local (sin costo de envío)";

            let hasStockIssue = false;
            const itemStockHints = new Map<number, string>();
            if (order.status === "Pendiente") {
              order.items.forEach((item, idx) => {
                const isCombo = Boolean(
                  item.comboComponents && item.comboComponents.length > 0
                );
                if (isCombo) {
                  const lacking: string[] = [];
                  for (const comp of item.comboComponents!) {
                    const compWine = winesById.get(comp.wineId);
                    const needed = Math.max(1, Math.round(comp.qty || 1)) * item.qty;
                    if (
                      compWine &&
                      (compWine.outOfStock || compWine.cantidad < needed)
                    ) {
                      lacking.push(`${compWine.nombre}: ${compWine.cantidad}`);
                    }
                  }
                  if (lacking.length > 0) {
                    hasStockIssue = true;
                    itemStockHints.set(idx, `Stock ${lacking.join(", ")}`);
                  }
                } else {
                  const wine = winesById.get(item.wineId);
                  if (wine && (wine.outOfStock || wine.cantidad < item.qty)) {
                    hasStockIssue = true;
                    itemStockHints.set(idx, `Stock: ${wine.cantidad}`);
                  }
                }
              });
            }

            return (
              <article
                key={order.id}
                className={`bg-white border rounded-2xl p-4 sm:p-5 flex flex-col gap-3 shadow-2xs transition-colors ${
                  canonicalStatus === "Pendiente"
                    ? "border-[#EAB308]/55 ring-1 ring-[#FEF3C7]"
                    : "border-[#E6DFD5]"
                }`}
              >
                {/* Row 1: Order Code + Timestamp + Status Pill */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-mono text-xs font-bold text-[#7A1C2E]">
                      #{order.id.slice(-6).toUpperCase()}
                    </span>
                    <span className="text-xs text-[#6E655F] font-mono tabular-nums">
                      {createdLabel}
                    </span>
                    {hasStockIssue && (
                      <span className="px-2 py-0.5 rounded-full bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] text-[10px] font-semibold inline-flex items-center gap-1 whitespace-nowrap">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>Revisar stock</span>
                      </span>
                    )}
                  </div>

                  <span
                    className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${badgeStyle.pill}`}
                  >
                    <span
                      aria-hidden="true"
                      className={`w-1.5 h-1.5 rounded-full ${badgeStyle.dot}`}
                    />
                    <span>{canonicalStatus}</span>
                  </span>
                </div>

                {/* Row 2: Modality & Payment Method Chips */}
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2.5 py-1 rounded-xl border text-[11px] font-bold tracking-wide inline-flex items-center gap-1.5 whitespace-nowrap ${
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
                  </span>

                  <span className="px-2.5 py-1 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-[#171412] text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap">
                    {order.paymentMethod?.includes("Tarjeta") ? (
                      <CreditCard className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                    ) : order.paymentMethod?.includes("Transferencia") ||
                      order.paymentMethod?.includes("QR") ? (
                      <QrCode className="w-3.5 h-3.5 text-[#7A1C2E] shrink-0" />
                    ) : (
                      <Banknote className="w-3.5 h-3.5 text-[#1E6B43] shrink-0" />
                    )}
                    <span>{order.paymentMethod || "Efectivo"}</span>
                  </span>
                </div>

                {/* Row 3: Customer Summary Box */}
                <div className="rounded-2xl bg-[#FAF8F5]/75 border border-[#E6DFD5] p-3.5 flex flex-col gap-2.5">
                  <div className="flex flex-col gap-1 min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                      <h2 className="font-editorial text-xl font-bold text-[#171412] leading-snug truncate">
                        {order.customerName}
                      </h2>
                      {order.customerPhone && (
                        <span className="text-xs text-[#6E655F] font-mono">
                          · {order.customerPhone}
                        </span>
                      )}
                    </div>

                    <p
                      className={`text-xs ${
                        isExpanded ? "" : "truncate"
                      } ${
                        isDelivery
                          ? "text-[#7A1C2E] font-medium"
                          : "text-[#1E6B43] font-medium"
                      }`}
                    >
                      {deliveryLine}
                    </p>
                  </div>

                  <div className="flex items-end justify-between gap-3 pt-0.5">
                    <div className="flex flex-col gap-0.5 tabular-nums">
                      <span className="text-xs text-[#6E655F]">
                        {order.totalUnits}{" "}
                        {order.totalUnits === 1 ? "ítem" : "ítems"}
                      </span>
                      <span className="font-mono text-xl font-bold text-[#7A1C2E] leading-none">
                        {formatARS(order.total)}
                      </span>
                    </div>

                    {order.customerPhone && (
                      <a
                        href={buildWhatsAppCustomerLink(order.customerPhone, order)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Escribir por WhatsApp a ${order.customerName}`}
                        className="min-h-[38px] px-3.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#1E6B43] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>WhatsApp</span>
                      </a>
                    )}
                  </div>
                </div>

                {/* Expanded Details (References, Line Items, Subtotals, Status History) */}
                {isExpanded && (
                  <div className="flex flex-col gap-3">
                    {isDelivery && order.references && (
                      <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] px-3.5 py-2.5 text-xs text-[#171412]">
                        <span className="font-semibold">
                          Referencia de entrega:{" "}
                        </span>
                        <span className="text-[#6E655F]">{order.references}</span>
                      </div>
                    )}

                    {/* Line Items & Breakdown */}
                    <div className="rounded-xl border border-[#E6DFD5] bg-white overflow-hidden text-xs">
                      <div className="divide-y divide-[#F2EEE8]">
                        {order.items.map((item, idx) => {
                          const isCombo = Boolean(
                            item.comboComponents && item.comboComponents.length > 0
                          );
                          const safeVariant = cleanVariantLabel(item.variantLabel);
                          const stockHint = itemStockHints.get(idx) ?? null;

                          return (
                            <div
                              key={`${item.wineId}_${item.variantId}_${idx}`}
                              className="px-3.5 py-2.5 flex items-start justify-between gap-2 tabular-nums"
                            >
                              <div className="min-w-0 flex-1 flex flex-col">
                                <div className="flex flex-wrap items-center gap-x-1.5">
                                  <span className="font-semibold text-[#171412]">
                                    {item.qty} × {item.nombre}
                                  </span>
                                  {isCombo && (
                                    <span className="text-[10px] font-semibold uppercase tracking-wide text-[#7A1C2E]">
                                      · Combo
                                    </span>
                                  )}
                                  {!isCombo && safeVariant && (
                                    <span className="text-[#6E655F]">
                                      ({safeVariant})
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
                                  <div className="pl-3 mt-1 flex flex-col gap-0.5 text-[11px] text-[#6E655F]">
                                    {item.comboComponents!.map((comp, cIdx) => {
                                      const safeCompVariant = cleanVariantLabel(
                                        comp.variantLabel
                                      );
                                      return (
                                        <span
                                          key={`${comp.wineId}_${comp.variantId}_${cIdx}`}
                                        >
                                          - {comp.qty * item.qty} × {comp.nombre}
                                          {safeCompVariant
                                            ? ` (${safeCompVariant})`
                                            : ""}
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                              <span className="font-mono font-semibold text-[#171412] shrink-0">
                                {formatARS(item.lineTotal)}
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      <div className="border-t border-[#E6DFD5] bg-[#FAF8F5]/60 px-3.5 py-2.5 flex flex-col gap-1 tabular-nums">
                        <div className="flex items-center justify-between text-[#6E655F]">
                          <span>Subtotal ({order.totalUnits} unid.)</span>
                          <span className="font-mono">
                            {formatARS(order.subtotal)}
                          </span>
                        </div>
                        {isDelivery && (
                          <div className="flex items-center justify-between text-[#6E655F]">
                            <span>
                              Envío ({order.shippingZoneName || "Zona"})
                            </span>
                            <span className="font-mono">
                              {order.shippingCost > 0
                                ? formatARS(order.shippingCost)
                                : "Gratis"}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-between text-sm font-bold text-[#171412] pt-0.5">
                          <span>Total del pedido</span>
                          <span className="font-mono text-base text-[#7A1C2E]">
                            {formatARS(order.total)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* POS & Stock Status Summary */}
                    <div className="flex flex-col gap-1 text-xs px-0.5">
                      {order.status === "Completado" ? (
                        <span className="inline-flex items-center gap-1.5 text-[#1E6B43] font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Facturado en Caja / POS</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[#6E655F]">
                          <Circle className="w-3.5 h-3.5 shrink-0 text-[#9CA3AF]" />
                          <span>Pendiente de facturar en POS</span>
                        </span>
                      )}

                      <span
                        className={`text-xs font-medium ${
                          order.stockDeducted
                            ? "text-[#1E6B43]"
                            : "text-[#B45309]"
                        }`}
                      >
                        {order.stockDeducted
                          ? "Stock descontado"
                          : "Stock sin descontar / devuelto"}
                      </span>
                    </div>

                    {/* Cumulative Status History Timeline */}
                    <div className="rounded-xl bg-[#FAF8F5]/80 border border-[#E6DFD5] p-3 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#6E655F] inline-flex items-center gap-1.5">
                          <History className="w-3.5 h-3.5 text-[#7A1C2E]" />
                          <span>Historial de cambios</span>
                        </h3>
                        {sortedHistory.length > 0 && (
                          <span className="text-[11px] font-mono text-[#6E655F] tabular-nums">
                            {sortedHistory.length}{" "}
                            {sortedHistory.length === 1 ? "evento" : "eventos"}
                          </span>
                        )}
                      </div>

                      {sortedHistory.length > 0 ? (
                        <ol className="flex flex-col gap-2 pl-2 border-l border-[#E6DFD5]">
                          {sortedHistory.map((entry, hIdx) => {
                            const roleLabel = formatActorRoleLabel(entry.actorRole);
                            return (
                              <li
                                key={`${entry.timestamp}_${entry.toStatus}_${hIdx}`}
                                className="relative pl-3 text-xs flex flex-col gap-0.5"
                              >
                                <span
                                  aria-hidden="true"
                                  className="w-2 h-2 rounded-full bg-[#7A1C2E] absolute -left-[4.5px] top-1.5 ring-2 ring-[#FAF8F5]"
                                />
                                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1 font-semibold text-[#171412]">
                                    {entry.fromStatus ? (
                                      <>
                                        <span className="text-[#6E655F] font-medium">
                                          {formatOrderStatusLabel(entry.fromStatus)}
                                        </span>
                                        <ArrowRight className="w-3 h-3 text-[#6E655F] shrink-0" />
                                        <span>
                                          {formatOrderStatusLabel(entry.toStatus)}
                                        </span>
                                      </>
                                    ) : (
                                      <span>
                                        Creación ·{" "}
                                        {formatOrderStatusLabel(entry.toStatus)}
                                      </span>
                                    )}
                                  </div>
                                  <span className="font-mono text-[11px] text-[#6E655F] tabular-nums">
                                    {formatDateTimeShort(entry.timestamp)}
                                  </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#6E655F]">
                                  <User className="w-3 h-3 text-[#7A1C2E]/75 shrink-0" />
                                  <span className="font-medium text-[#171412]">
                                    {entry.actorName}
                                  </span>
                                  {roleLabel && <span>({roleLabel})</span>}
                                </div>

                                {entry.note && (
                                  <p className="text-[11px] text-[#564243] italic">
                                    {entry.note}
                                  </p>
                                )}
                              </li>
                            );
                          })}
                        </ol>
                      ) : (
                        <div className="text-[11px] text-[#6E655F] tabular-nums">
                          Ingresado el {createdLabel} · Estado actual:{" "}
                          <strong className="text-[#171412]">
                            {canonicalStatus}
                          </strong>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {errMsg && (
                  <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs font-medium text-[#B91C1C] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errMsg}</span>
                  </div>
                )}

                {/* Primary Actions */}
                {!isClosed && (
                  <div className="flex flex-col gap-2">
                    {order.status === "Pendiente" ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleConfirm(order)}
                        className="w-full min-h-[44px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs sm:text-sm font-semibold disabled:opacity-55 inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                      >
                        {isBusy ? (
                          <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                        ) : null}
                        <span>Confirmar pedido y stock</span>
                        {!isBusy && <ArrowRight className="w-4 h-4 shrink-0" />}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onSendToPos(order)}
                        className="w-full min-h-[44px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs sm:text-sm font-semibold disabled:opacity-55 inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <Receipt className="w-4 h-4 shrink-0" />
                        <span>Facturar / Pasar a Caja</span>
                        <ArrowRight className="w-4 h-4 shrink-0" />
                      </button>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      {order.status === "Pendiente" && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onSendToPos(order)}
                          className="flex-1 min-h-[40px] px-3 rounded-xl border border-[#7A1C2E]/30 bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#7A1C2E] text-xs font-semibold disabled:opacity-55 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <Receipt className="w-3.5 h-3.5 shrink-0" />
                          <span>Facturar / Pasar a Caja</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          setCancelConfirm({
                            order,
                            viaStatusSelect: false,
                            note: "",
                          })
                        }
                        title={
                          order.stockDeducted
                            ? "Cancelar pedido y devolver las unidades al stock"
                            : "Cancelar pedido"
                        }
                        className={`${
                          order.status === "Pendiente" ? "flex-1" : "w-full"
                        } min-h-[40px] px-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2]/60 hover:bg-[#FEF2F2] text-[#B91C1C] text-xs font-semibold disabled:opacity-55 inline-flex items-center justify-center gap-1.5 whitespace-nowrap`}
                      >
                        <span>
                          {order.stockDeducted
                            ? "Cancelar y devolver stock"
                            : "Cancelar pedido"}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Bottom Footer: Latest Change Line + Ver detalle + 6-Option Status Selector */}
                <div className="pt-2.5 border-t border-[#E6DFD5]/80 flex flex-col gap-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#6E655F] min-w-0">
                    <Clock className="w-3.5 h-3.5 text-[#7A1C2E]/65 shrink-0" />
                    {latestHistory ? (
                      <span className="truncate tabular-nums">
                        Último cambio:{" "}
                        <strong className="font-semibold text-[#171412]">
                          {formatOrderStatusLabel(latestHistory.toStatus)}
                        </strong>
                        {" · "}
                        {formatDateTimeShort(latestHistory.timestamp)}
                        {" por "}
                        {latestHistory.actorName}
                      </span>
                    ) : (
                      <span className="truncate tabular-nums">
                        Último cambio:{" "}
                        <strong className="font-semibold text-[#171412]">
                          {canonicalStatus}
                        </strong>
                        {" · "}
                        {createdLabel}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => toggleOrderExpanded(order.id)}
                      className={`min-h-[38px] px-3.5 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                        isExpanded
                          ? "border-[#7A1C2E]/35 bg-[#7A1C2E]/5 text-[#7A1C2E]"
                          : "border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-[#171412]"
                      }`}
                    >
                      <span>{isExpanded ? "Ocultar detalle" : "Ver detalle"}</span>
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                      )}
                    </button>

                    {onUpdateOrderStatus && (
                      <select
                        value={canonicalStatus}
                        disabled={isBusy || isClosed}
                        onChange={(e) =>
                          void handleStatusDropdownChange(
                            order,
                            e.target.value as CanonicalWebOrderStatus
                          )
                        }
                        aria-label={`Cambiar estado del pedido #${order.id
                          .slice(-6)
                          .toUpperCase()}`}
                        className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412] focus:outline-none focus:border-[#7A1C2E] disabled:opacity-55 disabled:cursor-not-allowed"
                      >
                        {SIX_STATUS_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Preventive Confirmation Modal for Cancellation */}
      {cancelConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-web-order-title"
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-white border border-[#E6DFD5] rounded-2xl p-5 shadow-xl flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="flex flex-col gap-1 min-w-0">
                <h2
                  id="cancel-web-order-title"
                  className="font-editorial text-xl font-bold text-[#171412]"
                >
                  Confirmar cancelación de pedido
                </h2>
                <p className="text-xs text-[#6E655F]">
                  Pedido{" "}
                  <span className="font-mono font-bold text-[#7A1C2E]">
                    #{cancelConfirm.order.id.slice(-6).toUpperCase()}
                  </span>{" "}
                  de{" "}
                  <strong className="text-[#171412]">
                    {cancelConfirm.order.customerName}
                  </strong>{" "}
                  por{" "}
                  <strong className="font-mono text-[#171412] tabular-nums">
                    {formatARS(cancelConfirm.order.total)}
                  </strong>
                  .
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs text-[#991B1B]">
              {cancelConfirm.order.stockDeducted ? (
                <span>
                  Al confirmar, el pedido pasará a <strong>Cancelado</strong> y se devolverán automáticamente las unidades descontadas al inventario. Esta acción no se puede deshacer.
                </span>
              ) : (
                <span>
                  Al confirmar, el pedido pasará a <strong>Cancelado</strong> de forma definitiva y ya no podrá reabrirse.
                </span>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="cancel-order-note"
                className="text-xs font-medium text-[#171412]"
              >
                Motivo o nota (opcional)
              </label>
              <input
                id="cancel-order-note"
                type="text"
                maxLength={200}
                value={cancelConfirm.note}
                onChange={(e) =>
                  setCancelConfirm((prev) =>
                    prev ? { ...prev, note: e.target.value } : null
                  )
                }
                placeholder="Ej: Cliente solicitó cancelar por WhatsApp"
                className="w-full min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-xs text-[#171412] placeholder:text-[#8B817A] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busyOrderId === cancelConfirm.order.id}
                onClick={() => setCancelConfirm(null)}
                className="min-h-[40px] px-4 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-semibold text-[#171412] disabled:opacity-55"
              >
                Mantener pedido
              </button>
              <button
                type="button"
                disabled={busyOrderId === cancelConfirm.order.id}
                onClick={() => void handleExecuteCancel()}
                className="min-h-[40px] px-4 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-55"
              >
                {busyOrderId === cancelConfirm.order.id ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {cancelConfirm.order.stockDeducted
                    ? "Cancelar y devolver stock"
                    : "Confirmar cancelación"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
