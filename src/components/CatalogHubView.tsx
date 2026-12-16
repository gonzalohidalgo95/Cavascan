import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bell,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  LayoutGrid,
  List,
  MapPin,
  MessageCircle,
  Palette,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Store,
  Trash2,
  Truck,
  Upload,
  X,
} from "lucide-react";
import type {
  CustomWineList,
  PublicCatalogAccentTheme,
  PublicCatalogCardLayout,
  PublicCatalogPriceTier,
  PublicCatalogSummary,
  ShippingZone,
  WineItem,
} from "../types/wine";
import {
  DEFAULT_NTFY_TOPIC,
  DEFAULT_PUBLIC_CATALOG_ID,
  DEFAULT_WHATSAPP_NUMBER,
  MAX_PUBLIC_CATALOGS_PER_OWNER,
  PUBLIC_STORE_NAME,
  compressDataUrlForFirestore,
  getCatalogDisplaySlugSource,
  getCatalogPublicPath,
  getShareableAppOrigin,
  normalizeInstagramUrlInput,
} from "../lib/firestoreStore";
import { formatFirestoreUserError } from "../lib/firebase";
import { formatARS } from "../lib/storage";

export interface SaveCatalogSettingsInput {
  catalogId?: string;
  catalogLabel?: string;
  priceTier?: PublicCatalogPriceTier;
  storeName: string;
  heroBadge?: string;
  heroSubtitle?: string;
  bannerDataUrl?: string;
  accentTheme?: PublicCatalogAccentTheme;
  cardLayout?: PublicCatalogCardLayout;
  showOutOfStock?: boolean;
  showStockQty?: boolean;
  applyPromotions?: boolean;
  minOrderAmount?: number;
  minOrderUnits?: number;
  ntfyTopic: string;
  whatsappNumber: string;
  shortUrl?: string;
  shortUrlAlias?: string;
  logoDataUrl?: string;
  logoUrl?: string;
  storeAddress?: string;
  googleMapsUrl?: string;
  instagramUrl?: string;
  storeInfoText?: string;
  defaultShippingCost?: number;
  freeShippingEnabled?: boolean;
  freeShippingThreshold?: number;
}

interface CatalogHubViewProps {
  wines: WineItem[];
  customLists: CustomWineList[];
  publishedCatalogs: PublicCatalogSummary[];
  onOpenPublishCatalog: (initialListId?: string, targetCatalogId?: string) => void;
  onOpenAdminSettings: () => void;
  onSaveCatalogSettings: (
    input: SaveCatalogSettingsInput
  ) => Promise<PublicCatalogSummary>;
  onSaveShippingZones: (zones: ShippingZone[], catalogId?: string) => Promise<void>;
  onToggleCatalogPublished: (catalogId: string, published: boolean) => Promise<void>;
  onCreateSecondaryCatalog: () => Promise<PublicCatalogSummary>;
  onDeleteSecondaryCatalog: (catalogId: string) => Promise<void>;
}

const ACCENT_THEME_OPTIONS: Array<{
  id: PublicCatalogAccentTheme;
  label: string;
  hex: string;
}> = [
  { id: "burgundy", label: "Bordó clásico", hex: "#7A1C2E" },
  { id: "emerald", label: "Verde bodega", hex: "#1E6B43" },
  { id: "navy", label: "Azul nocturno", hex: "#1E3A5F" },
  { id: "charcoal", label: "Carbón editorial", hex: "#1F2937" },
  { id: "gold", label: "Dorado reserva", hex: "#9A6700" },
];

type HubEditorTab = "publish" | "design" | "shipping";

export default function CatalogHubView({
  wines,
  customLists,
  publishedCatalogs,
  onOpenPublishCatalog,
  onOpenAdminSettings,
  onSaveCatalogSettings,
  onSaveShippingZones,
  onToggleCatalogPublished,
  onCreateSecondaryCatalog,
  onDeleteSecondaryCatalog,
}: CatalogHubViewProps) {
  const [selectedCatalogId, setSelectedCatalogId] = useState<string>(
    () => publishedCatalogs[0]?.catalogId || DEFAULT_PUBLIC_CATALOG_ID
  );
  const [editorTab, setEditorTab] = useState<HubEditorTab>("publish");
  const [copiedCatalogId, setCopiedCatalogId] = useState<string | null>(null);
  const [creatingSecondary, setCreatingSecondary] = useState(false);
  const [togglingPublishId, setTogglingPublishId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingSecondary, setDeletingSecondary] = useState(false);
  const [slotNotice, setSlotNotice] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Keep selectedCatalogId valid when publishedCatalogs changes
  useEffect(() => {
    if (publishedCatalogs.length === 0) {
      setSelectedCatalogId(DEFAULT_PUBLIC_CATALOG_ID);
      return;
    }
    if (!publishedCatalogs.some((c) => c.catalogId === selectedCatalogId)) {
      setSelectedCatalogId(publishedCatalogs[0].catalogId);
    }
  }, [publishedCatalogs, selectedCatalogId]);

  const activeCatalog = useMemo<PublicCatalogSummary | null>(() => {
    if (publishedCatalogs.length === 0) return null;
    return (
      publishedCatalogs.find((c) => c.catalogId === selectedCatalogId) ??
      publishedCatalogs[0]
    );
  }, [publishedCatalogs, selectedCatalogId]);

  const activeIndex = activeCatalog
    ? Math.max(
        0,
        publishedCatalogs.findIndex((c) => c.catalogId === activeCatalog.catalogId)
      )
    : 0;
  const isSecondarySelected = activeIndex > 0;
  const canDeleteSelected =
    Boolean(activeCatalog) &&
    isSecondarySelected &&
    activeCatalog?.catalogId !== DEFAULT_PUBLIC_CATALOG_ID;

  // Shipping Zones state
  const zones = activeCatalog?.shippingZones ?? [];
  const [newZoneName, setNewZoneName] = useState("");
  const [newZoneCost, setNewZoneCost] = useState("");
  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);
  const [editingZoneName, setEditingZoneName] = useState("");
  const [editingZoneCost, setEditingZoneCost] = useState("");
  const [savingZones, setSavingZones] = useState(false);
  const [zoneError, setZoneError] = useState<string | null>(null);
  const [zoneFeedback, setZoneFeedback] = useState<string | null>(null);

  // Page Designer & Storefront Form state
  const bannerFileInputRef = useRef<HTMLInputElement | null>(null);
  const logoFileInputRef = useRef<HTMLInputElement | null>(null);

  const [catalogLabel, setCatalogLabel] = useState("");
  const [priceTier, setPriceTier] = useState<PublicCatalogPriceTier>("retail");
  const [storeName, setStoreName] = useState(PUBLIC_STORE_NAME);
  const [heroBadge, setHeroBadge] = useState("");
  const [heroSubtitle, setHeroSubtitle] = useState("");
  const [bannerDataUrl, setBannerDataUrl] = useState("");
  const [accentTheme, setAccentTheme] =
    useState<PublicCatalogAccentTheme>("burgundy");
  const [cardLayout, setCardLayout] = useState<PublicCatalogCardLayout>("grid");
  const [showOutOfStock, setShowOutOfStock] = useState(true);
  const [showStockQty, setShowStockQty] = useState(true);
  const [applyPromotions, setApplyPromotions] = useState(true);
  const [minOrderAmountStr, setMinOrderAmountStr] = useState("0");
  const [minOrderUnitsStr, setMinOrderUnitsStr] = useState("0");
  const [logoDataUrl, setLogoDataUrl] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [whatsappNumber, setWhatsappNumber] = useState(DEFAULT_WHATSAPP_NUMBER);
  const [ntfyTopic, setNtfyTopic] = useState(DEFAULT_NTFY_TOPIC);
  const [storeAddress, setStoreAddress] = useState("");
  const [googleMapsUrl, setGoogleMapsUrl] = useState("");
  const [instagramUrl, setInstagramUrl] = useState("");
  const [storeInfoText, setStoreInfoText] = useState("");
  const [defaultShippingCostStr, setDefaultShippingCostStr] = useState("0");
  const [freeShippingEnabled, setFreeShippingEnabled] = useState(false);
  const [freeShippingThresholdStr, setFreeShippingThresholdStr] = useState("0");

  const [processingBanner, setProcessingBanner] = useState(false);
  const [processingLogo, setProcessingLogo] = useState(false);
  const [savingDesign, setSavingDesign] = useState(false);
  const [designError, setDesignError] = useState<string | null>(null);
  const [designSavedMsg, setDesignSavedMsg] = useState<string | null>(null);

  const syncFormFromCatalog = (cat: PublicCatalogSummary | null) => {
    setCatalogLabel(cat?.catalogLabel || "");
    setPriceTier(cat?.priceTier || "retail");
    setStoreName(cat?.storeName || PUBLIC_STORE_NAME);
    setHeroBadge(cat?.heroBadge || "");
    setHeroSubtitle(cat?.heroSubtitle || "");
    setBannerDataUrl(cat?.bannerDataUrl || "");
    setAccentTheme(cat?.accentTheme || "burgundy");
    setCardLayout(cat?.cardLayout || "grid");
    setShowOutOfStock(cat?.showOutOfStock !== false);
    setShowStockQty(cat?.showStockQty !== false);
    setApplyPromotions(cat?.applyPromotions !== false);
    setMinOrderAmountStr(
      cat?.minOrderAmount !== undefined ? String(cat.minOrderAmount) : "0"
    );
    setMinOrderUnitsStr(
      cat?.minOrderUnits !== undefined ? String(cat.minOrderUnits) : "0"
    );
    setLogoDataUrl(cat?.logoDataUrl || "");
    setLogoUrl(cat?.logoUrl || "");
    setWhatsappNumber(cat?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER);
    setNtfyTopic(cat?.ntfyTopic || DEFAULT_NTFY_TOPIC);
    setStoreAddress(cat?.storeAddress || "");
    setGoogleMapsUrl(cat?.googleMapsUrl || "");
    setInstagramUrl(cat?.instagramUrl || "");
    setStoreInfoText(cat?.storeInfoText || "");
    setDefaultShippingCostStr(
      cat?.defaultShippingCost !== undefined ? String(cat.defaultShippingCost) : "0"
    );
    setFreeShippingEnabled(Boolean(cat?.freeShippingEnabled));
    setFreeShippingThresholdStr(
      cat?.freeShippingThreshold !== undefined
        ? String(cat.freeShippingThreshold)
        : "0"
    );
    setDesignError(null);
    setDesignSavedMsg(null);
  };

  useEffect(() => {
    syncFormFromCatalog(activeCatalog);
    setEditingZoneId(null);
    setZoneError(null);
    setZoneFeedback(null);
    setConfirmDeleteId(null);
  }, [activeCatalog]);

  const buildCatalogUrlParts = (cat: PublicCatalogSummary | null, slotFallbackId: string) => {
    const id = cat?.catalogId || slotFallbackId;
    const slugSource = getCatalogDisplaySlugSource(cat);
    const path = getCatalogPublicPath(id, slugSource);
    const origin = getShareableAppOrigin();
    const fullUrl =
      cat?.shortUrl?.trim() || (origin ? `${origin}${path}` : path);
    return { id, path, fullUrl };
  };

  const activeUrlParts = buildCatalogUrlParts(
    activeCatalog,
    selectedCatalogId || DEFAULT_PUBLIC_CATALOG_ID
  );

  const handleCopyUrl = async (catalogId: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCatalogId(catalogId);
      window.setTimeout(() => setCopiedCatalogId(null), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCreateSecond = async () => {
    setSlotNotice(null);
    setCreatingSecondary(true);
    try {
      const created = await onCreateSecondaryCatalog();
      setSelectedCatalogId(created.catalogId);
      setEditorTab("design");
      setSlotNotice({
        type: "ok",
        text: "Segundo catálogo creado. Ahora elegí el listado de productos y personalizá su diseño.",
      });
    } catch (err) {
      setSlotNotice({
        type: "err",
        text: formatFirestoreUserError(
          err,
          "No se pudo crear el segundo catálogo."
        ),
      });
    } finally {
      setCreatingSecondary(false);
    }
  };

  const handleTogglePublished = async (cat: PublicCatalogSummary) => {
    setSlotNotice(null);
    setTogglingPublishId(cat.catalogId);
    try {
      await onToggleCatalogPublished(cat.catalogId, !cat.published);
      setSlotNotice({
        type: "ok",
        text: !cat.published
          ? `Catálogo «${cat.catalogLabel || cat.storeName}» puesto en línea.`
          : `Catálogo «${cat.catalogLabel || cat.storeName}» pausado temporalmente.`,
      });
    } catch (err) {
      setSlotNotice({
        type: "err",
        text: formatFirestoreUserError(
          err,
          "No se pudo cambiar el estado del catálogo."
        ),
      });
    } finally {
      setTogglingPublishId(null);
    }
  };

  const handleDeleteSecondary = async (catalogId: string) => {
    setSlotNotice(null);
    setDeletingSecondary(true);
    try {
      await onDeleteSecondaryCatalog(catalogId);
      setConfirmDeleteId(null);
      setSelectedCatalogId(publishedCatalogs[0]?.catalogId || DEFAULT_PUBLIC_CATALOG_ID);
      setSlotNotice({
        type: "ok",
        text: "Segundo catálogo eliminado correctamente.",
      });
    } catch (err) {
      setSlotNotice({
        type: "err",
        text: formatFirestoreUserError(
          err,
          "No se pudo eliminar el segundo catálogo."
        ),
      });
    } finally {
      setDeletingSecondary(false);
    }
  };

  const handleBannerFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setDesignError("Seleccioná una imagen válida para el banner (PNG, JPG o WEBP).");
      return;
    }
    setDesignError(null);
    setDesignSavedMsg(null);
    setProcessingBanner(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const raw = typeof reader.result === "string" ? reader.result : "";
        if (!raw) {
          setDesignError("No se pudo leer la imagen de portada.");
          return;
        }
        const compressed = await compressDataUrlForFirestore(raw, 130_000);
        if (
          !compressed ||
          !/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(
            compressed
          )
        ) {
          setDesignError(
            "La imagen de portada es muy pesada. Probá con un archivo JPG o WEBP más liviano."
          );
          return;
        }
        setBannerDataUrl(compressed);
      } finally {
        setProcessingBanner(false);
      }
    };
    reader.onerror = () => {
      setProcessingBanner(false);
      setDesignError("No se pudo leer el archivo seleccionado.");
    };
    reader.readAsDataURL(file);
  };

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setDesignError("Seleccioná un archivo de imagen válido para el logo.");
      return;
    }
    setDesignError(null);
    setDesignSavedMsg(null);
    setProcessingLogo(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const raw = typeof reader.result === "string" ? reader.result : "";
        if (!raw) return;
        const compressed = await compressDataUrlForFirestore(raw, 130_000);
        if (
          !compressed ||
          !/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(
            compressed
          )
        ) {
          setDesignError("La imagen del logo es demasiado pesada.");
          return;
        }
        setLogoDataUrl(compressed);
        setLogoUrl("");
      } finally {
        setProcessingLogo(false);
      }
    };
    reader.onerror = () => {
      setProcessingLogo(false);
      setDesignError("Error al leer el logo seleccionado.");
    };
    reader.readAsDataURL(file);
  };

  const handleSaveDesign = async (e: React.FormEvent) => {
    e.preventDefault();
    setDesignError(null);
    setDesignSavedMsg(null);

    const trimmedName = storeName.trim();
    if (!trimmedName) {
      setDesignError("El nombre del comercio no puede quedar vacío.");
      return;
    }
    const cleanTopic = ntfyTopic.trim().replace(/[^a-zA-Z0-9_-]/g, "");
    if (!cleanTopic) {
      setDesignError("Ingresá un código de notificaciones ntfy válido.");
      return;
    }
    const trimmedWa = whatsappNumber.trim();
    if (!/^[+\d\s().-]+$/.test(trimmedWa) || trimmedWa.replace(/\D/g, "").length < 8) {
      setDesignError("Ingresá un número de WhatsApp válido (mínimo 8 dígitos).");
      return;
    }

    let normalizedIg = "";
    if (instagramUrl.trim()) {
      try {
        normalizedIg = normalizeInstagramUrlInput(instagramUrl);
      } catch (err) {
        setDesignError(
          err instanceof Error ? err.message : "El enlace de Instagram no es válido."
        );
        return;
      }
    }

    const parsedMinAmount = Number(
      minOrderAmountStr.trim() === "" ? 0 : minOrderAmountStr
    );
    if (!Number.isFinite(parsedMinAmount) || parsedMinAmount < 0) {
      setDesignError("Ingresá un monto mínimo válido ($0 o mayor).");
      return;
    }

    const parsedMinUnits = Number(
      minOrderUnitsStr.trim() === "" ? 0 : minOrderUnitsStr
    );
    if (!Number.isFinite(parsedMinUnits) || parsedMinUnits < 0) {
      setDesignError("Ingresá una cantidad mínima de unidades válida (0 o mayor).");
      return;
    }

    const parsedDefaultShip = Number(
      defaultShippingCostStr.trim() === "" ? 0 : defaultShippingCostStr
    );
    if (!Number.isFinite(parsedDefaultShip) || parsedDefaultShip < 0) {
      setDesignError("Ingresá un costo de envío estándar válido.");
      return;
    }

    const parsedFreeThreshold = Number(
      freeShippingThresholdStr.trim() === "" ? 0 : freeShippingThresholdStr
    );
    if (!Number.isFinite(parsedFreeThreshold) || parsedFreeThreshold < 0) {
      setDesignError("Ingresá un monto mínimo para envío gratis válido.");
      return;
    }
    if (freeShippingEnabled && parsedFreeThreshold <= 0) {
      setDesignError("Si activás el envío gratis, indicá un monto mínimo mayor a $0.");
      return;
    }

    setSavingDesign(true);
    try {
      const saved = await onSaveCatalogSettings({
        catalogId: activeCatalog?.catalogId || selectedCatalogId,
        catalogLabel: catalogLabel.trim(),
        priceTier,
        storeName: trimmedName,
        heroBadge: heroBadge.trim(),
        heroSubtitle: heroSubtitle.trim(),
        bannerDataUrl: bannerDataUrl.trim(),
        accentTheme,
        cardLayout,
        showOutOfStock,
        showStockQty,
        applyPromotions,
        minOrderAmount: Math.round(parsedMinAmount * 100) / 100,
        minOrderUnits: Math.round(parsedMinUnits),
        ntfyTopic: cleanTopic,
        whatsappNumber: trimmedWa,
        logoDataUrl: logoDataUrl.trim(),
        logoUrl: logoUrl.trim(),
        storeAddress: storeAddress.trim(),
        googleMapsUrl: googleMapsUrl.trim(),
        instagramUrl: normalizedIg,
        storeInfoText: storeInfoText.trim(),
        defaultShippingCost: Math.round(parsedDefaultShip * 100) / 100,
        freeShippingEnabled,
        freeShippingThreshold: Math.round(parsedFreeThreshold * 100) / 100,
      });
      setInstagramUrl(normalizedIg);
      setNtfyTopic(cleanTopic);
      setSelectedCatalogId(saved.catalogId);
      setDesignSavedMsg("Diseño y configuración de la página guardados en la nube.");
    } catch (err) {
      setDesignError(
        formatFirestoreUserError(err, "No se pudo guardar el diseño del catálogo.")
      );
    } finally {
      setSavingDesign(false);
    }
  };

  // Shipping zone mutations
  const commitZones = async (nextZones: ShippingZone[], feedbackText: string) => {
    setZoneError(null);
    setZoneFeedback(null);
    setSavingZones(true);
    try {
      await onSaveShippingZones(
        nextZones,
        activeCatalog?.catalogId || selectedCatalogId
      );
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
    const ok = await commitZones(
      [...zones, nextZone],
      `Zona "${cleanName}" agregada.`
    );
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

  const otherCatalogWithZones = useMemo(() => {
    if (!activeCatalog) return null;
    return (
      publishedCatalogs.find(
        (c) =>
          c.catalogId !== activeCatalog.catalogId &&
          (c.shippingZones?.length ?? 0) > 0
      ) ?? null
    );
  }, [activeCatalog, publishedCatalogs]);

  const primaryCatalog = publishedCatalogs[0] ?? null;
  const secondaryCatalog = publishedCatalogs[1] ?? null;

  const renderSlotCard = (
    cat: PublicCatalogSummary | null,
    slotNumber: 1 | 2
  ) => {
    const fallbackId =
      slotNumber === 1 ? DEFAULT_PUBLIC_CATALOG_ID : "cat_secondary_2";
    const isSelected = cat
      ? activeCatalog?.catalogId === cat.catalogId
      : slotNumber === 1 && !activeCatalog;
    const urlParts = buildCatalogUrlParts(cat, fallbackId);
    const displayLabel =
      cat?.catalogLabel?.trim() ||
      (slotNumber === 1 ? "Catálogo Principal" : "Catálogo Secundario");
    const tierLabel = cat?.priceTier === "wholesale" ? "Mayorista" : "Minorista";
    const swatchHex =
      ACCENT_THEME_OPTIONS.find((t) => t.id === (cat?.accentTheme || "burgundy"))
        ?.hex || "#7A1C2E";

    return (
      <div
        key={cat?.catalogId || `slot-${slotNumber}`}
        onClick={() => {
          if (cat) setSelectedCatalogId(cat.catalogId);
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && cat) {
            e.preventDefault();
            setSelectedCatalogId(cat.catalogId);
          }
        }}
        className={`rounded-2xl border p-4 flex flex-col gap-3 transition-colors cursor-pointer ${
          isSelected
            ? "bg-white border-[#7A1C2E] shadow-xs"
            : "bg-white/80 border-[#E6DFD5] hover:border-[#7A1C2E]/50"
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-3.5 h-10 rounded-full shrink-0"
              style={{ backgroundColor: swatchHex }}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#6E655F]">
                  Catálogo {slotNumber}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-[#FAF8F5] border border-[#E6DFD5] text-[10px] font-semibold text-[#171412]">
                  Lista {tierLabel}
                </span>
              </div>
              <h2 className="text-sm sm:text-base font-bold text-[#171412] truncate mt-0.5">
                {displayLabel}
              </h2>
            </div>
          </div>

          <span
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 ${
              cat?.published
                ? "bg-[#ECFDF5] text-[#1E6B43]"
                : cat
                  ? "bg-[#FEF3C7] text-[#92400E]"
                  : "bg-[#F2EEE8] text-[#6E655F]"
            }`}
          >
            {cat?.published
              ? "En línea"
              : cat && cat.itemCount > 0
                ? "Pausado"
                : "Sin publicar"}
          </span>
        </div>

        <div className="text-xs text-[#6E655F] flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
          <span className="truncate font-medium text-[#171412]">
            {cat?.storeName || PUBLIC_STORE_NAME}
          </span>
          <span>
            · {cat?.itemCount ?? 0} producto{(cat?.itemCount ?? 0) === 1 ? "" : "s"}
          </span>
          {cat?.sourceListName && (
            <span className="truncate">· {cat.sourceListName}</span>
          )}
        </div>

        <div
          className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] px-3 py-2 flex items-center gap-2 text-xs"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="flex-1 min-w-0 font-mono text-[11px] text-[#171412] truncate">
            {urlParts.fullUrl}
          </span>
          <button
            type="button"
            onClick={() => void handleCopyUrl(urlParts.id, urlParts.fullUrl)}
            className="min-h-[32px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
          >
            {copiedCatalogId === urlParts.id ? (
              <Check className="w-3.5 h-3.5 text-[#1E6B43]" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedCatalogId === urlParts.id ? "Copiado" : "Copiar"}</span>
          </button>
          <a
            href={urlParts.path}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[32px] px-2.5 rounded-lg bg-[#171412] text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Abrir</span>
          </a>
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
          <span
            className={`font-semibold ${
              isSelected ? "text-[#7A1C2E]" : "text-[#6E655F]"
            }`}
          >
            {isSelected ? "Editando este catálogo" : "Tocar para editar"}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenPublishCatalog(cat?.sourceListId || "all", cat?.catalogId);
            }}
            className="min-h-[34px] px-3 rounded-lg bg-[#7A1C2E]/10 hover:bg-[#7A1C2E]/15 text-[#7A1C2E] text-xs font-semibold inline-flex items-center gap-1"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>{cat?.published ? "Actualizar productos" : "Publicar"}</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#171412]">
            Catálogo Público
          </h1>
          <p className="text-xs sm:text-sm text-[#6E655F]">
            Publicá hasta {MAX_PUBLIC_CATALOGS_PER_OWNER} catálogos independientes con URLs distintas (ej. Minorista y Mayorista), personalizá el diseño de cada página y definí sus zonas de envío.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenAdminSettings}
          className="min-h-[40px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 shrink-0"
        >
          <SlidersHorizontal className="w-4 h-4 text-[#7A1C2E]" />
          <span>Ajustes del comercio</span>
        </button>
      </div>

      {slotNotice && (
        <div
          className={`rounded-2xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
            slotNotice.type === "ok"
              ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
              : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {slotNotice.type === "ok" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{slotNotice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setSlotNotice(null)}
            className="p-1 rounded-lg hover:bg-black/5 shrink-0"
            aria-label="Cerrar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Dual Catalog Slots */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {renderSlotCard(primaryCatalog, 1)}

        {secondaryCatalog ? (
          renderSlotCard(secondaryCatalog, 2)
        ) : (
          <div className="rounded-2xl border border-dashed border-[#D6CCC0] bg-[#FAF8F5] p-5 flex flex-col justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-bold text-[#171412]">
                  Segundo catálogo con URL propia
                </h2>
                <p className="text-xs text-[#6E655F] mt-1 leading-relaxed">
                  Creá un segundo enlace independiente (por ejemplo <strong>Catálogo Mayorista</strong>) con precios mayoristas, selección de productos propia, compra mínima y diseño personalizado.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={creatingSecondary}
              onClick={() => void handleCreateSecond()}
              className="min-h-[42px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 self-start"
            >
              {creatingSecondary ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Creando 2° catálogo...</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  <span>Crear 2° catálogo (ej. Mayorista)</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Selected Catalog Workspace */}
      <section className="bg-white border border-[#E6DFD5] rounded-2xl overflow-hidden flex flex-col">
        {/* Workspace Toolbar & Sub-tabs */}
        <div className="px-4 sm:px-5 py-4 border-b border-[#E6DFD5] bg-[#FAF8F5]/70 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0 overflow-hidden border border-[#E6DFD5]">
                {activeCatalog?.logoDataUrl || activeCatalog?.logoUrl ? (
                  <img
                    src={activeCatalog.logoDataUrl || activeCatalog.logoUrl}
                    alt={activeCatalog.storeName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain bg-white"
                  />
                ) : (
                  <Store className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wide text-[#7A1C2E]">
                  Editando Catálogo {activeIndex + 1}
                </p>
                <h2 className="text-base font-bold text-[#171412] truncate">
                  {activeCatalog?.catalogLabel?.trim() ||
                    activeCatalog?.storeName ||
                    PUBLIC_STORE_NAME}
                </h2>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeCatalog && (
                <button
                  type="button"
                  disabled={togglingPublishId === activeCatalog.catalogId}
                  onClick={() => void handleTogglePublished(activeCatalog)}
                  className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 ${
                    activeCatalog.published
                      ? "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7]"
                      : "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] hover:bg-[#D1FAE5]"
                  }`}
                >
                  {activeCatalog.published ? (
                    <>
                      <PauseCircle className="w-4 h-4" />
                      <span>Pausar catálogo</span>
                    </>
                  ) : (
                    <>
                      <PlayCircle className="w-4 h-4" />
                      <span>Activar catálogo</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  onOpenPublishCatalog(
                    activeCatalog?.sourceListId || "all",
                    activeCatalog?.catalogId
                  )
                }
                className="min-h-[38px] px-3.5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <BookOpen className="w-4 h-4" />
                <span>Publicar / Elegir listado</span>
              </button>

              {canDeleteSelected && activeCatalog && (
                confirmDeleteId === activeCatalog.catalogId ? (
                  <div className="inline-flex items-center gap-1.5 bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-2.5 py-1">
                    <span className="text-[11px] font-semibold text-[#B91C1C]">
                      ¿Eliminar?
                    </span>
                    <button
                      type="button"
                      disabled={deletingSecondary}
                      onClick={() =>
                        void handleDeleteSecondary(activeCatalog.catalogId)
                      }
                      className="min-h-[30px] px-2.5 rounded-lg bg-[#B91C1C] text-white text-[11px] font-semibold disabled:opacity-50"
                    >
                      {deletingSecondary ? "Eliminando..." : "Confirmar"}
                    </button>
                    <button
                      type="button"
                      disabled={deletingSecondary}
                      onClick={() => setConfirmDeleteId(null)}
                      className="min-h-[30px] px-2 rounded-lg bg-white border border-[#E6DFD5] text-[11px] font-semibold text-[#171412]"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(activeCatalog.catalogId)}
                    className="min-h-[38px] px-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Eliminar 2° catálogo</span>
                  </button>
                )
              )}
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Secciones del editor de catálogo"
            className="flex flex-wrap items-center gap-1.5"
          >
            {[
              { id: "publish" as const, label: "Publicación y URL", icon: BookOpen },
              { id: "design" as const, label: "Diseño y página", icon: Palette },
              {
                id: "shipping" as const,
                label: `Zonas de envío (${zones.length})`,
                icon: Truck,
              },
            ].map((t) => {
              const Icon = t.icon;
              const isActive = editorTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setEditorTab(t.id)}
                  className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                    isActive
                      ? "bg-[#171412] text-white"
                      : "bg-white border border-[#E6DFD5] text-[#564243] hover:bg-[#FAF8F5]"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab 1: Publish & URL */}
        {editorTab === "publish" && (
          <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="flex flex-col gap-4">
              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 flex flex-col gap-2 text-xs">
                <span className="text-[11px] font-semibold text-[#6E655F]">
                  URL pública de este catálogo ({activeCatalog?.priceTier === "wholesale" ? "Lista Mayorista" : "Lista Minorista"})
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex-1 min-w-0 font-mono text-[#171412] truncate">
                    {activeUrlParts.fullUrl}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyUrl(activeUrlParts.id, activeUrlParts.fullUrl)
                    }
                    className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold inline-flex items-center gap-1"
                  >
                    {copiedCatalogId === activeUrlParts.id ? (
                      <Check className="w-3.5 h-3.5 text-[#1E6B43]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedCatalogId === activeUrlParts.id ? "Copiado" : "Copiar"}
                    </span>
                  </button>
                  <a
                    href={activeUrlParts.path}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[36px] px-3 rounded-lg bg-[#171412] text-white text-xs font-semibold inline-flex items-center gap-1"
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
                    {activeCatalog?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER}
                  </p>
                </div>
                <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3">
                  <div className="flex items-center gap-1.5 text-[#6E655F] mb-1">
                    <Bell className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Alertas ntfy</span>
                  </div>
                  <p className="font-mono font-semibold text-[#171412] truncate">
                    {activeCatalog?.ntfyTopic || DEFAULT_NTFY_TOPIC}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-3.5 text-xs flex flex-col gap-1.5">
                <span className="font-semibold text-[#171412]">
                  Resumen visual y reglas activas
                </span>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[#564243]">
                  <span>
                    Precios:{" "}
                    <strong>
                      {activeCatalog?.priceTier === "wholesale"
                        ? "Mayorista"
                        : "Minorista"}
                    </strong>
                  </span>
                  <span>
                    Vista:{" "}
                    <strong>
                      {activeCatalog?.cardLayout === "compact"
                        ? "Compacta"
                        : "Grilla"}
                    </strong>
                  </span>
                  <span>
                    Sin stock:{" "}
                    <strong>
                      {activeCatalog?.showOutOfStock === false
                        ? "Ocultos"
                        : "Visibles"}
                    </strong>
                  </span>
                  <span>
                    Promos:{" "}
                    <strong>
                      {activeCatalog?.applyPromotions === false
                        ? "Desactivadas"
                        : "Activas"}
                    </strong>
                  </span>
                  {(activeCatalog?.minOrderAmount ?? 0) > 0 && (
                    <span>
                      Mínimo: <strong>{formatARS(activeCatalog!.minOrderAmount!)}</strong>
                    </span>
                  )}
                  {(activeCatalog?.minOrderUnits ?? 0) > 0 && (
                    <span>
                      Mín. unidades: <strong>{activeCatalog!.minOrderUnits}</strong>
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setEditorTab("design")}
                  className="text-xs font-semibold text-[#7A1C2E] hover:underline self-start mt-1"
                >
                  Personalizar página y diseño →
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold text-[#171412]">
                Listados disponibles para publicar aquí ({customLists.length + 1})
              </h3>
              <p className="text-xs text-[#6E655F]">
                Elegí qué listado de productos querés publicar en{" "}
                <strong>
                  {activeCatalog?.catalogLabel?.trim() ||
                    `Catálogo ${activeIndex + 1}`}
                </strong>
                . Podés publicar listados distintos en cada URL.
              </p>
              <div className="flex flex-col gap-2 max-h-[320px] overflow-y-auto pr-1">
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
                    onClick={() =>
                      onOpenPublishCatalog("all", activeCatalog?.catalogId)
                    }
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
                      onClick={() =>
                        onOpenPublishCatalog(list.id, activeCatalog?.catalogId)
                      }
                      className="min-h-[34px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:border-[#7A1C2E] text-xs font-semibold text-[#7A1C2E] shrink-0"
                    >
                      Publicar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Page Designer & Visibility Rules */}
        {editorTab === "design" && (
          <form onSubmit={(e) => void handleSaveDesign(e)} className="p-4 sm:p-5 flex flex-col gap-5">
            {/* Identidad y Portada */}
            <div className="rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#7A1C2E]">
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Identidad, textos de portada y banner</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hub-catalog-label"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Etiqueta del catálogo (también arma la URL)
                  </label>
                  <input
                    id="hub-catalog-label"
                    type="text"
                    maxLength={60}
                    value={catalogLabel}
                    onChange={(e) => {
                      setCatalogLabel(e.target.value);
                      setDesignSavedMsg(null);
                    }}
                    placeholder="Ej. Minorista o Mayorista"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hub-store-name"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Nombre del comercio *
                  </label>
                  <input
                    id="hub-store-name"
                    type="text"
                    required
                    maxLength={120}
                    value={storeName}
                    onChange={(e) => {
                      setStoreName(e.target.value);
                      setDesignSavedMsg(null);
                    }}
                    placeholder={PUBLIC_STORE_NAME}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hub-hero-badge"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Etiqueta destacada de portada (opcional)
                  </label>
                  <input
                    id="hub-hero-badge"
                    type="text"
                    maxLength={60}
                    value={heroBadge}
                    onChange={(e) => {
                      setHeroBadge(e.target.value);
                      setDesignSavedMsg(null);
                    }}
                    placeholder="Ej. Venta Minorista · Envíos en el día"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hub-hero-subtitle"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Subtítulo o mensaje de bienvenida
                  </label>
                  <input
                    id="hub-hero-subtitle"
                    type="text"
                    maxLength={200}
                    value={heroSubtitle}
                    onChange={(e) => {
                      setHeroSubtitle(e.target.value);
                      setDesignSavedMsg(null);
                    }}
                    placeholder="Ej. Elegí tus etiquetas favoritas y recibí en el día."
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>
              </div>

              {/* Banner Upload */}
              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold text-[#171412]">
                  Banner / Imagen de portada (opcional)
                </span>
                {bannerDataUrl && (
                  <div className="relative rounded-xl border border-[#E6DFD5] overflow-hidden bg-white h-32 sm:h-40">
                    <img
                      src={bannerDataUrl}
                      alt="Vista previa del banner"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={bannerFileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleBannerFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={processingBanner}
                    onClick={() => bannerFileInputRef.current?.click()}
                    className="min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {processingBanner ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#7A1C2E]" />
                    ) : (
                      <Upload className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    )}
                    <span>{bannerDataUrl ? "Cambiar banner" : "Subir banner"}</span>
                  </button>
                  {bannerDataUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setBannerDataUrl("");
                        setDesignSavedMsg(null);
                      }}
                      className="min-h-[38px] px-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Quitar banner</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Logo Upload */}
              <div className="flex flex-col gap-2 pt-2 border-t border-[#E6DFD5]">
                <span className="text-xs font-semibold text-[#171412]">
                  Logo del catálogo
                </span>
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="w-14 h-14 rounded-xl border border-[#E6DFD5] bg-white flex items-center justify-center overflow-hidden shrink-0">
                    {logoDataUrl || logoUrl ? (
                      <img
                        src={logoDataUrl || logoUrl}
                        alt="Logo"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain p-1"
                      />
                    ) : (
                      <Store className="w-5 h-5 text-[#A39991]" />
                    )}
                  </div>
                  <div className="flex-1 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={logoFileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={handleLogoFileChange}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={processingLogo}
                        onClick={() => logoFileInputRef.current?.click()}
                        className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
                      >
                        <Upload className="w-3.5 h-3.5 text-[#7A1C2E]" />
                        <span>{logoDataUrl ? "Cambiar logo" : "Subir logo"}</span>
                      </button>
                      {(logoDataUrl || logoUrl) && (
                        <button
                          type="button"
                          onClick={() => {
                            setLogoDataUrl("");
                            setLogoUrl("");
                          }}
                          className="min-h-[36px] px-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#B91C1C]"
                        >
                          Quitar
                        </button>
                      )}
                    </div>
                    <input
                      type="url"
                      maxLength={1000}
                      value={logoUrl}
                      onChange={(e) => {
                        setLogoUrl(e.target.value);
                        if (e.target.value.trim()) setLogoDataUrl("");
                      }}
                      placeholder="O pegá la URL de tu logo (https://...)"
                      className="w-full min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs text-[#171412]"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Estilo visual y visibilidad */}
            <div className="rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#7A1C2E]">
                <Palette className="w-3.5 h-3.5" />
                <span>Estilo visual, precios y visibilidad</span>
              </div>

              {/* Color Swatches */}
              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold text-[#171412]">
                  Color principal de la página
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {ACCENT_THEME_OPTIONS.map((theme) => {
                    const selected = accentTheme === theme.id;
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        onClick={() => setAccentTheme(theme.id)}
                        aria-pressed={selected}
                        className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-colors ${
                          selected
                            ? "border-[#171412] bg-white shadow-xs text-[#171412]"
                            : "border-[#E6DFD5] bg-white/70 text-[#564243] hover:bg-white"
                        }`}
                      >
                        <span
                          className="w-4 h-4 rounded-full shrink-0 border border-black/10"
                          style={{ backgroundColor: theme.hex }}
                        />
                        <span className="truncate">{theme.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Layout */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-[#171412]">
                    Presentación de productos
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setCardLayout("grid")}
                      aria-pressed={cardLayout === "grid"}
                      className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                        cardLayout === "grid"
                          ? "border-[#7A1C2E] bg-[#7A1C2E]/10 text-[#7A1C2E]"
                          : "border-[#E6DFD5] bg-white text-[#564243]"
                      }`}
                    >
                      <LayoutGrid className="w-4 h-4" />
                      <span>Grilla clásica</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCardLayout("compact")}
                      aria-pressed={cardLayout === "compact"}
                      className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                        cardLayout === "compact"
                          ? "border-[#7A1C2E] bg-[#7A1C2E]/10 text-[#7A1C2E]"
                          : "border-[#E6DFD5] bg-white text-[#564243]"
                      }`}
                    >
                      <List className="w-4 h-4" />
                      <span>Lista compacta</span>
                    </button>
                  </div>
                </div>

                {/* Price Tier */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-[#171412]">
                    Lista de precios al publicar
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPriceTier("retail")}
                      aria-pressed={priceTier === "retail"}
                      className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold ${
                        priceTier === "retail"
                          ? "border-[#7A1C2E] bg-[#7A1C2E]/10 text-[#7A1C2E]"
                          : "border-[#E6DFD5] bg-white text-[#564243]"
                      }`}
                    >
                      Minorista
                    </button>
                    <button
                      type="button"
                      onClick={() => setPriceTier("wholesale")}
                      aria-pressed={priceTier === "wholesale"}
                      className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold ${
                        priceTier === "wholesale"
                          ? "border-[#7A1C2E] bg-[#7A1C2E]/10 text-[#7A1C2E]"
                          : "border-[#E6DFD5] bg-white text-[#564243]"
                      }`}
                    >
                      Mayorista
                    </button>
                  </div>
                </div>
              </div>

              {/* Visibility Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {[
                  {
                    label: "Mostrar sin stock",
                    hint: "Ver etiquetas agotadas",
                    checked: showOutOfStock,
                    onToggle: () => setShowOutOfStock((v) => !v),
                  },
                  {
                    label: "Mostrar stock exacto",
                    hint: "Avisar unidades disponibles",
                    checked: showStockQty,
                    onToggle: () => setShowStockQty((v) => !v),
                  },
                  {
                    label: "Promociones y combos",
                    hint: "Mostrar promos en esta URL",
                    checked: applyPromotions,
                    onToggle: () => setApplyPromotions((v) => !v),
                  },
                ].map((tog) => (
                  <button
                    key={tog.label}
                    type="button"
                    role="switch"
                    aria-checked={tog.checked}
                    onClick={tog.onToggle}
                    className="rounded-xl border border-[#E6DFD5] bg-white p-3 text-left flex items-center justify-between gap-2 hover:border-[#7A1C2E]/50"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#171412] truncate">
                        {tog.label}
                      </p>
                      <p className="text-[11px] text-[#6E655F] truncate">
                        {tog.hint}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold shrink-0 ${
                        tog.checked
                          ? "bg-[#1E6B43] text-white"
                          : "bg-[#F2EEE8] text-[#6E655F]"
                      }`}
                    >
                      {tog.checked ? "Sí" : "No"}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Reglas de compra mínima, envíos y contacto */}
            <div className="rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#7A1C2E]">
                <Eye className="w-3.5 h-3.5" />
                <span>Mínimos de compra, envíos y contacto</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hub-min-order-amount"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Compra mínima ($ ARS)
                  </label>
                  <input
                    id="hub-min-order-amount"
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={minOrderAmountStr}
                    onChange={(e) => setMinOrderAmountStr(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white font-mono text-sm tabular-nums text-[#171412]"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hub-min-order-units"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Mínimo de unidades
                  </label>
                  <input
                    id="hub-min-order-units"
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={minOrderUnitsStr}
                    onChange={(e) => setMinOrderUnitsStr(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white font-mono text-sm tabular-nums text-[#171412]"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hub-default-shipping"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Envío estándar ($)
                  </label>
                  <input
                    id="hub-default-shipping"
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={defaultShippingCostStr}
                    onChange={(e) => setDefaultShippingCostStr(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white font-mono text-sm tabular-nums text-[#171412]"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-1">
                    <label
                      htmlFor="hub-free-threshold"
                      className="text-xs font-semibold text-[#171412]"
                    >
                      Envío gratis desde ($)
                    </label>
                    <button
                      type="button"
                      onClick={() => setFreeShippingEnabled((v) => !v)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                        freeShippingEnabled
                          ? "bg-[#1E6B43] text-white"
                          : "bg-white border border-[#E6DFD5] text-[#6E655F]"
                      }`}
                    >
                      {freeShippingEnabled ? "Activo" : "Off"}
                    </button>
                  </div>
                  <input
                    id="hub-free-threshold"
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    disabled={!freeShippingEnabled}
                    value={freeShippingThresholdStr}
                    onChange={(e) => setFreeShippingThresholdStr(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white font-mono text-sm tabular-nums text-[#171412] disabled:bg-[#F2EEE8]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hub-whatsapp"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    WhatsApp de pedidos *
                  </label>
                  <input
                    id="hub-whatsapp"
                    type="tel"
                    required
                    maxLength={25}
                    value={whatsappNumber}
                    onChange={(e) => setWhatsappNumber(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white font-mono text-sm text-[#171412]"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hub-ntfy"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Código ntfy de alertas *
                  </label>
                  <input
                    id="hub-ntfy"
                    type="text"
                    required
                    maxLength={80}
                    value={ntfyTopic}
                    onChange={(e) => setNtfyTopic(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white font-mono text-sm text-[#171412]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hub-address"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Dirección del local
                  </label>
                  <input
                    id="hub-address"
                    type="text"
                    maxLength={240}
                    value={storeAddress}
                    onChange={(e) => setStoreAddress(e.target.value)}
                    placeholder="Ej. Av. Colón 2450"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412]"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hub-maps"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Enlace Google Maps
                  </label>
                  <input
                    id="hub-maps"
                    type="url"
                    maxLength={500}
                    value={googleMapsUrl}
                    onChange={(e) => setGoogleMapsUrl(e.target.value)}
                    placeholder="https://maps.app.goo.gl/..."
                    className="w-full min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412]"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="hub-instagram"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Instagram
                  </label>
                  <input
                    id="hub-instagram"
                    type="text"
                    maxLength={300}
                    value={instagramUrl}
                    onChange={(e) => setInstagramUrl(e.target.value)}
                    placeholder="@mi_vinoteca"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412]"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="hub-info-text"
                  className="text-xs font-semibold text-[#171412]"
                >
                  Información adicional visible al cliente (horarios, condiciones, formas de pago)
                </label>
                <textarea
                  id="hub-info-text"
                  rows={2}
                  maxLength={1500}
                  value={storeInfoText}
                  onChange={(e) => setStoreInfoText(e.target.value)}
                  placeholder="Ej. Horarios de atención, condiciones mayoristas, envíos programados..."
                  className="w-full px-3 py-2 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] resize-y"
                />
              </div>
            </div>

            {designError && (
              <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{designError}</span>
              </div>
            )}

            {designSavedMsg && (
              <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2.5 text-xs font-medium text-[#065F46] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{designSavedMsg}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={savingDesign}
                onClick={() => syncFormFromCatalog(activeCatalog)}
                className="min-h-[42px] px-4 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#FAF8F5] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restablecer cambios</span>
              </button>

              <button
                type="submit"
                disabled={savingDesign || processingBanner || processingLogo}
                className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {savingDesign ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Guardando...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>Guardar diseño y configuración</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {/* Tab 3: Shipping Zones scoped to selected catalog */}
        {editorTab === "shipping" && (
          <div className="p-4 sm:p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[#171412]">
                  Zonas de Envío de «{activeCatalog?.catalogLabel?.trim() || `Catálogo ${activeIndex + 1}`}» ({zones.length})
                </h3>
                <p className="text-xs text-[#6E655F]">
                  Definí barrios o zonas con su costo de entrega para este catálogo.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {otherCatalogWithZones && (
                  <button
                    type="button"
                    disabled={savingZones}
                    onClick={() =>
                      void commitZones(
                        otherCatalogWithZones.shippingZones ?? [],
                        `Se copiaron ${otherCatalogWithZones.shippingZones?.length ?? 0} zona(s) desde «${otherCatalogWithZones.catalogLabel || otherCatalogWithZones.storeName}».`
                      )
                    }
                    className="min-h-[36px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] disabled:opacity-50"
                  >
                    Copiar zonas del otro catálogo
                  </button>
                )}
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
                    {(activeCatalog?.defaultShippingCost ?? 0) === 0
                      ? "Gratis ($0)"
                      : formatARS(activeCatalog?.defaultShippingCost ?? 0)}
                  </strong>
                </span>
                <span>
                  Envío gratis:{" "}
                  <strong className="font-mono text-[#1E6B43]">
                    {activeCatalog?.freeShippingEnabled &&
                    (activeCatalog?.freeShippingThreshold ?? 0) > 0
                      ? `Desde ${formatARS(activeCatalog.freeShippingThreshold ?? 0)}`
                      : "Desactivado"}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditorTab("design")}
                className="text-xs font-semibold text-[#7A1C2E] hover:underline"
              >
                Editar reglas de envío
              </button>
            </div>

            {zones.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D9D0C3] bg-[#FAF8F5]/70 p-6 text-center text-xs text-[#6E655F]">
                No tenés zonas por barrio cargadas en este catálogo: los clientes usarán automáticamente el envío estándar ({(activeCatalog?.defaultShippingCost ?? 0) === 0 ? "Gratis" : formatARS(activeCatalog?.defaultShippingCost ?? 0)}).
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
          </div>
        )}
      </section>
    </div>
  );
}
