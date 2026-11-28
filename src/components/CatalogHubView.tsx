import { useState } from "react";
import {
  AlertCircle,
  Bell,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  MapPin,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Store,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import type {
  CustomWineList,
  PublicCatalogSummary,
  ShippingZone,
  WineItem,
} from "../types/wine";
import {
  DEFAULT_NTFY_TOPIC,
  DEFAULT_PUBLIC_CATALOG_ID,
  DEFAULT_WHATSAPP_NUMBER,
  PUBLIC_STORE_NAME,
  getCatalogPublicPath,
  getShareableAppOrigin,
} from "../lib/firestoreStore";
import { formatARS } from "../lib/storage";
import StoreSearchView from "./StoreSearchView";

interface CatalogHubViewProps {
  wines: WineItem[];
  customLists: CustomWineList[];
  publishedCatalog: PublicCatalogSummary | null;
  onOpenPublishCatalog: (initialListId?: string) => void;
  onOpenAdminSettings: () => void;
  onSaveShippingZones: (zones: ShippingZone[]) => Promise<void>;
  onAddWineFromStoreSearch: (wine: WineItem) => void;
}

export default function CatalogHubView({
  wines,
  customLists,
  publishedCatalog,
  onOpenPublishCatalog,
  onOpenAdminSettings,
  onSaveShippingZones,
  onAddWineFromStoreSearch,
}: CatalogHubViewProps) {
  const [subMode, setSubMode] = useState<"public" | "stores">("public");
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Shipping Zones state
  const zones = publishedCatalog?.shippingZones ?? [];
  const [newZoneName, setNewZoneName] = useState("");
  const [newZoneCost, setNewZoneCost] = useState("");
  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);
  const [editingZoneName, setEditingZoneName] = useState("");
  const [editingZoneCost, setEditingZoneCost] = useState("");
  const [savingZones, setSavingZones] = useState(false);
  const [zoneError, setZoneError] = useState<string | null>(null);
  const [zoneFeedback, setZoneFeedback] = useState<string | null>(null);

  const catalogId = publishedCatalog?.catalogId || DEFAULT_PUBLIC_CATALOG_ID;
  const publicPath = getCatalogPublicPath(
    catalogId,
    publishedCatalog?.shortUrlAlias
  );
  const fullUrl =
    publishedCatalog?.shortUrl?.trim() ||
    `${getShareableAppOrigin()}${publicPath}`;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const commitZones = async (nextZones: ShippingZone[], feedbackText: string) => {
    setZoneError(null);
    setZoneFeedback(null);
    setSavingZones(true);
    try {
      await onSaveShippingZones(nextZones);
      setZoneFeedback(feedbackText);
      window.setTimeout(() => setZoneFeedback(null), 3000);
      return true;
    } catch (err) {
      setZoneError(
        err instanceof Error
          ? err.message
          : "No se pudieron guardar las zonas de envío."
      );
      return false;
    } finally {
      setSavingZones(false);
    }
  };

  const handleAddZone = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newZoneName.trim().slice(0, 80);
    const parsedCost = Number(newZoneCost === "" ? 0 : newZoneCost);
    if (!cleanName) {
      setZoneError("Ingresá el nombre de la zona o barrio.");
      return;
    }
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      setZoneError("Ingresá un costo de envío válido ($0 o mayor).");
      return;
    }
    if (zones.some((z) => z.name.toLowerCase() === cleanName.toLowerCase())) {
      setZoneError("Ya existe una zona con ese nombre.");
      return;
    }

    const nextZone: ShippingZone = {
      id: `zone_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      cost: Math.round(parsedCost * 100) / 100,
    };
    const ok = await commitZones([...zones, nextZone], `Zona "${cleanName}" agregada.`);
    if (ok) {
      setNewZoneName("");
      setNewZoneCost("");
    }
  };

  const handleStartEditZone = (zone: ShippingZone) => {
    setZoneError(null);
    setEditingZoneId(zone.id);
    setEditingZoneName(zone.name);
    setEditingZoneCost(String(zone.cost));
  };

  const handleSaveEditZone = async (zoneId: string) => {
    const cleanName = editingZoneName.trim().slice(0, 80);
    const parsedCost = Number(editingZoneCost === "" ? 0 : editingZoneCost);
    if (!cleanName) {
      setZoneError("El nombre de la zona no puede quedar vacío.");
      return;
    }
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      setZoneError("Ingresá un costo de envío válido ($0 o mayor).");
      return;
    }
    if (
      zones.some(
        (z) => z.id !== zoneId && z.name.toLowerCase() === cleanName.toLowerCase()
      )
    ) {
      setZoneError("Ya existe otra zona con ese nombre.");
      return;
    }

    const nextZones = zones.map((z) =>
      z.id === zoneId
        ? { ...z, name: cleanName, cost: Math.round(parsedCost * 100) / 100 }
        : z
    );
    const ok = await commitZones(nextZones, `Zona "${cleanName}" actualizada.`);
    if (ok) {
      setEditingZoneId(null);
    }
  };

  const handleDeleteZone = async (zone: ShippingZone) => {
    const nextZones = zones.filter((z) => z.id !== zone.id);
    if (editingZoneId === zone.id) setEditingZoneId(null);
    await commitZones(nextZones, `Zona "${zone.name}" eliminada.`);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#171412]">
              Catálogo Público y Vinotecas
            </h1>
            <p className="text-xs sm:text-sm text-[#6E655F]">
              Publicá tu vidriera online, configurá zonas de envío en tiempo real o compará precios en vinotecas externas.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSubMode("public")}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 ${
                subMode === "public"
                  ? "bg-[#7A1C2E] text-white"
                  : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#564243]"
              }`}
            >
              <BookOpen className="w-4 h-4" />
              <span>Catálogo Público</span>
            </button>
            <button
              type="button"
              onClick={() => setSubMode("stores")}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 ${
                subMode === "stores"
                  ? "bg-[#7A1C2E] text-white"
                  : "bg-[#FAF8F5] border border-[#E6DFD5] text-[#564243]"
              }`}
            >
              <Globe className="w-4 h-4" />
              <span>Buscador Vinotecas</span>
            </button>
          </div>
        </div>
      </div>

      {subMode === "public" ? (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center overflow-hidden shrink-0 border border-[#E6DFD5]/60">
                    {publishedCatalog?.logoDataUrl || publishedCatalog?.logoUrl ? (
                      <img
                        src={publishedCatalog.logoDataUrl || publishedCatalog.logoUrl}
                        alt={publishedCatalog.storeName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain bg-white"
                      />
                    ) : (
                      <Store className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-[#171412] truncate">
                      {publishedCatalog?.storeName || PUBLIC_STORE_NAME}
                    </h2>
                    <p className="text-xs text-[#6E655F]">
                      {publishedCatalog?.published
                        ? `Publicado · ${publishedCatalog.itemCount} producto(s)`
                        : "Todavía no publicado en línea"}
                    </p>
                  </div>
                </div>
                {publishedCatalog?.published && (
                  <span className="px-2.5 py-1 rounded-lg bg-[#ECFDF5] text-[#1E6B43] text-xs font-semibold shrink-0">
                    En línea
                  </span>
                )}
              </div>

              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-2 text-xs">
                <span className="text-[11px] font-medium text-[#6E655F]">
                  Enlace público de clientes
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex-1 min-w-0 font-mono text-[#171412] truncate">
                    {fullUrl}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyLink()}
                    className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold inline-flex items-center gap-1"
                  >
                    {copiedUrl ? (
                      <Check className="w-3.5 h-3.5 text-[#1E6B43]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedUrl ? "Copiado" : "Copiar"}</span>
                  </button>
                  <a
                    href={publicPath}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[34px] px-3 rounded-lg bg-[#171412] text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Abrir</span>
                  </a>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3">
                  <div className="flex items-center gap-1.5 text-[#6E655F] mb-1">
                    <MessageCircle className="w-3.5 h-3.5 text-[#1E6B43]" />
                    <span>WhatsApp de pedidos</span>
                  </div>
                  <p className="font-mono font-semibold text-[#171412]">
                    {publishedCatalog?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER}
                  </p>
                </div>
                <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3">
                  <div className="flex items-center gap-1.5 text-[#6E655F] mb-1">
                    <Bell className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Alertas ntfy</span>
                  </div>
                  <p className="font-mono font-semibold text-[#171412] truncate">
                    {publishedCatalog?.ntfyTopic || DEFAULT_NTFY_TOPIC}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onOpenPublishCatalog("all")}
                  className="min-h-[42px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <BookOpen className="w-4 h-4" />
                  <span>Publicar / Actualizar catálogo</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenAdminSettings}
                  className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
                >
                  <SlidersHorizontal className="w-4 h-4 text-[#7A1C2E]" />
                  <span>Configurar comercio y envíos</span>
                </button>
              </div>
            </div>

            <div className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-3">
              <h2 className="text-sm font-semibold text-[#171412]">
                Listados disponibles para publicar ({customLists.length + 1})
              </h2>
              <p className="text-xs text-[#6E655F]">
                Elegí cualquier listado personalizado o todo el inventario ({wines.length} artículos) para actualizar la vidriera pública.
              </p>
              <div className="flex flex-col gap-2">
                <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-semibold text-[#171412]">
                      Todo el inventario
                    </p>
                    <p className="text-[#6E655F] font-mono">
                      {wines.length} producto(s)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenPublishCatalog("all")}
                    className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:border-[#7A1C2E] text-xs font-semibold text-[#7A1C2E]"
                  >
                    Publicar
                  </button>
                </div>
                {customLists.map((list) => (
                  <div
                    key={list.id}
                    className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#171412] truncate">
                        {list.name}
                      </p>
                      <p className="text-[#6E655F] font-mono">
                        {list.wineIds.length} producto(s)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenPublishCatalog(list.id)}
                      className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:border-[#7A1C2E] text-xs font-semibold text-[#7A1C2E] shrink-0"
                    >
                      Publicar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Configuración de Zonas de Envío */}
          <section
            aria-label="Configuración de Zonas de Envío"
            className="bg-white border border-[#E6DFD5] rounded-2xl p-5 flex flex-col gap-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-[#171412]">
                    Zonas de Envío ({zones.length})
                  </h2>
                  <p className="text-xs text-[#6E655F]">
                    Definí barrios o zonas con su costo de entrega. Los clientes las ven en tiempo real al elegir «Envío a domicilio» en el catálogo.
                  </p>
                </div>
              </div>

              {savingZones ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7A1C2E]">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Sincronizando...</span>
                </span>
              ) : zoneFeedback ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E6B43]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{zoneFeedback}</span>
                </span>
              ) : null}
            </div>

            <form
              onSubmit={(e) => void handleAddZone(e)}
              className="grid grid-cols-1 sm:grid-cols-[1fr_180px_auto] gap-2.5 items-end bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl p-3.5"
            >
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="shipping-zone-name"
                  className="text-xs font-semibold text-[#171412]"
                >
                  Nombre de la zona / barrio
                </label>
                <input
                  id="shipping-zone-name"
                  type="text"
                  maxLength={80}
                  value={newZoneName}
                  onChange={(e) => {
                    setNewZoneName(e.target.value);
                    if (zoneError) setZoneError(null);
                  }}
                  placeholder="Ej. Centro, Zona Norte, Playa Grande"
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="shipping-zone-cost"
                  className="text-xs font-semibold text-[#171412]"
                >
                  Costo de envío ($)
                </label>
                <input
                  id="shipping-zone-cost"
                  type="number"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  value={newZoneCost}
                  onChange={(e) => {
                    setNewZoneCost(e.target.value);
                    if (zoneError) setZoneError(null);
                  }}
                  placeholder="Ej. 2500"
                  className="w-full min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-sm font-mono tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
              </div>

              <button
                type="submit"
                disabled={savingZones || zones.length >= 50}
                className="min-h-[40px] px-4 rounded-lg bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Agregar zona</span>
              </button>
            </form>

            {zoneError && (
              <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{zoneError}</span>
              </div>
            )}

            <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#564243] tabular-nums">
                <span>
                  Envío estándar:{" "}
                  <strong className="font-mono text-[#171412]">
                    {(publishedCatalog?.defaultShippingCost ?? 0) === 0
                      ? "Gratis ($0)"
                      : formatARS(publishedCatalog?.defaultShippingCost ?? 0)}
                  </strong>
                </span>
                <span>
                  Envío gratis:{" "}
                  <strong className="font-mono text-[#1E6B43]">
                    {publishedCatalog?.freeShippingEnabled &&
                    (publishedCatalog?.freeShippingThreshold ?? 0) > 0
                      ? `Desde ${formatARS(publishedCatalog.freeShippingThreshold ?? 0)}`
                      : "Desactivado"}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenAdminSettings}
                className="text-xs font-semibold text-[#7A1C2E] hover:underline"
              >
                Editar reglas de envío
              </button>
            </div>

            {zones.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D9D0C3] bg-[#FAF8F5]/70 p-6 text-center text-xs text-[#6E655F]">
                No tenés zonas por barrio cargadas: los clientes usarán automáticamente el envío estándar ({(publishedCatalog?.defaultShippingCost ?? 0) === 0 ? "Gratis" : formatARS(publishedCatalog?.defaultShippingCost ?? 0)}). Si querés tarifas diferenciadas por barrio, agregá zonas arriba.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {zones.map((zone) => {
                  const isEditing = editingZoneId === zone.id;
                  return (
                    <div
                      key={zone.id}
                      className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3 flex items-center justify-between gap-2.5"
                    >
                      {isEditing ? (
                        <div className="flex-1 flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            maxLength={80}
                            value={editingZoneName}
                            onChange={(e) => setEditingZoneName(e.target.value)}
                            aria-label="Editar nombre de zona"
                            className="flex-1 min-w-[140px] min-h-[36px] px-2.5 rounded-lg border border-[#7A1C2E]/60 bg-white text-xs font-semibold text-[#171412]"
                          />
                          <input
                            type="number"
                            min="0"
                            step="1"
                            inputMode="numeric"
                            value={editingZoneCost}
                            onChange={(e) => setEditingZoneCost(e.target.value)}
                            aria-label="Editar costo de envío"
                            className="w-28 min-h-[36px] px-2.5 rounded-lg border border-[#7A1C2E]/60 bg-white text-xs font-mono tabular-nums text-[#171412]"
                          />
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={savingZones}
                              onClick={() => void handleSaveEditZone(zone.id)}
                              title="Guardar cambios"
                              className="min-h-[34px] px-2.5 rounded-lg bg-[#1E6B43] text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Guardar</span>
                            </button>
                            <button
                              type="button"
                              disabled={savingZones}
                              onClick={() => {
                                setEditingZoneId(null);
                                setZoneError(null);
                              }}
                              title="Cancelar edición"
                              className="min-h-[34px] px-2 rounded-lg border border-[#E6DFD5] bg-white text-[#6E655F] hover:text-[#171412]"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-white border border-[#E6DFD5] text-[#7A1C2E] flex items-center justify-center shrink-0">
                              <MapPin className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-[#171412] truncate">
                                {zone.name}
                              </p>
                              <p className="text-xs font-mono font-semibold text-[#7A1C2E] tabular-nums">
                                {zone.cost === 0
                                  ? "Envío gratis ($0)"
                                  : formatARS(zone.cost)}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={savingZones}
                              onClick={() => handleStartEditZone(zone)}
                              title="Editar zona"
                              aria-label={`Editar zona ${zone.name}`}
                              className="min-h-[34px] min-w-[34px] rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[#171412] inline-flex items-center justify-center"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={savingZones}
                              onClick={() => void handleDeleteZone(zone)}
                              title="Eliminar zona"
                              aria-label={`Eliminar zona ${zone.name}`}
                              className="min-h-[34px] min-w-[34px] rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] inline-flex items-center justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : (
        <StoreSearchView onAddWine={onAddWineFromStoreSearch} />
      )}
    </div>
  );
}

