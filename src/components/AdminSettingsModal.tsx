import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Bell,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  Instagram,
  MapPin,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Trash2,
  Truck,
  Upload,
  X,
} from "lucide-react";
import type { PublicCatalogSummary } from "../types/wine";
import {
  DEFAULT_NTFY_TOPIC,
  DEFAULT_PUBLIC_CATALOG_ID,
  DEFAULT_WHATSAPP_NUMBER,
  PUBLIC_STORE_NAME,
  compressDataUrlForFirestore,
  getCatalogDisplaySlugSource,
  getCatalogPublicPath,
  getShareableAppOrigin,
  normalizeInstagramUrlInput,
} from "../lib/firestoreStore";
import {
  applyPendingPwaUpdate,
  checkForPwaUpdateNow,
  hasPendingPwaUpdate,
  subscribePwaUpdateAvailable,
  type PwaUpdateCheckStatus,
} from "../lib/pwaUpdate";
import { formatFirestoreUserError } from "../lib/firebase";
import { formatARS } from "../lib/storage";
import { formatCuitDisplay, type ArcaConfig } from "../types/arca";
import StoragePersistencePanel from "./StoragePersistencePanel";

interface AdminSettingsModalProps {
  publishedCatalog: PublicCatalogSummary | null;
  publishedCatalogs?: PublicCatalogSummary[];
  arcaConfig?: ArcaConfig | null;
  globalCatalogEnabled?: boolean;
  globalCatalogLockedBySuperAdmin?: boolean;
  compartirEnGlobal?: boolean;
  onSaveSettings: (input: {
    catalogId?: string;
    storeName: string;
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
    globalCatalogEnabled?: boolean;
    compartirEnGlobal?: boolean;
  }) => Promise<PublicCatalogSummary>;
  localProductCount?: number;
  pendingSyncCount?: number;
  onOpenPublishCatalog: (catalogId?: string) => void;
  onOpenCatalogDesigner?: () => void;
  onOpenArcaSettings?: () => void;
  onOpenMigrationModal?: () => void;
  onClose: () => void;
}

export default function AdminSettingsModal({
  publishedCatalog,
  publishedCatalogs,
  arcaConfig = null,
  globalCatalogEnabled = true,
  globalCatalogLockedBySuperAdmin = false,
  compartirEnGlobal = true,
  localProductCount,
  pendingSyncCount,
  onSaveSettings,
  onOpenPublishCatalog,
  onOpenCatalogDesigner,
  onOpenArcaSettings,
  onOpenMigrationModal,
  onClose,
}: AdminSettingsModalProps) {
  const logoFileInputRef = useRef<HTMLInputElement | null>(null);
  const availableCatalogs =
    publishedCatalogs && publishedCatalogs.length > 0
      ? publishedCatalogs
      : publishedCatalog
        ? [publishedCatalog]
        : [];
  const [selectedCatalogId, setSelectedCatalogId] = useState<string>(
    availableCatalogs[0]?.catalogId || DEFAULT_PUBLIC_CATALOG_ID
  );
  const activeCatalog =
    availableCatalogs.find((c) => c.catalogId === selectedCatalogId) ??
    publishedCatalog;

  const [storeName, setStoreName] = useState(
    activeCatalog?.storeName || PUBLIC_STORE_NAME
  );
  const [logoDataUrl, setLogoDataUrl] = useState(
    activeCatalog?.logoDataUrl || ""
  );
  const [logoUrl, setLogoUrl] = useState(activeCatalog?.logoUrl || "");
  const [logoPreviewError, setLogoPreviewError] = useState(false);

  const [whatsappNumber, setWhatsappNumber] = useState(
    activeCatalog?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER
  );
  const [storeAddress, setStoreAddress] = useState(
    activeCatalog?.storeAddress || ""
  );
  const [googleMapsUrl, setGoogleMapsUrl] = useState(
    activeCatalog?.googleMapsUrl || ""
  );
  const [instagramUrl, setInstagramUrl] = useState(
    activeCatalog?.instagramUrl || ""
  );
  const [storeInfoText, setStoreInfoText] = useState(
    activeCatalog?.storeInfoText || ""
  );

  const [defaultShippingCostStr, setDefaultShippingCostStr] = useState(
    activeCatalog?.defaultShippingCost !== undefined
      ? String(activeCatalog.defaultShippingCost)
      : "0"
  );
  const [freeShippingEnabled, setFreeShippingEnabled] = useState(
    Boolean(activeCatalog?.freeShippingEnabled)
  );
  const [freeShippingThresholdStr, setFreeShippingThresholdStr] = useState(
    activeCatalog?.freeShippingThreshold !== undefined
      ? String(activeCatalog.freeShippingThreshold)
      : "0"
  );

  const [ntfyTopic, setNtfyTopic] = useState(
    activeCatalog?.ntfyTopic || DEFAULT_NTFY_TOPIC
  );
  const [globalCatalogEnabledState, setGlobalCatalogEnabledState] = useState(
    globalCatalogEnabled
  );
  const [compartirEnGlobalState, setCompartirEnGlobalState] = useState(
    compartirEnGlobal
  );

  const syncFieldsFromCatalog = (cat: PublicCatalogSummary | null | undefined) => {
    setStoreName(cat?.storeName || PUBLIC_STORE_NAME);
    setLogoDataUrl(cat?.logoDataUrl || "");
    setLogoUrl(cat?.logoUrl || "");
    setLogoPreviewError(false);
    setWhatsappNumber(cat?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER);
    setStoreAddress(cat?.storeAddress || "");
    setGoogleMapsUrl(cat?.googleMapsUrl || "");
    setInstagramUrl(cat?.instagramUrl || "");
    setStoreInfoText(cat?.storeInfoText || "");
    setDefaultShippingCostStr(
      cat?.defaultShippingCost !== undefined ? String(cat.defaultShippingCost) : "0"
    );
    setFreeShippingEnabled(Boolean(cat?.freeShippingEnabled));
    setFreeShippingThresholdStr(
      cat?.freeShippingThreshold !== undefined ? String(cat.freeShippingThreshold) : "0"
    );
    setNtfyTopic(cat?.ntfyTopic || DEFAULT_NTFY_TOPIC);
  };

  useEffect(() => {
    setGlobalCatalogEnabledState(globalCatalogEnabled);
  }, [globalCatalogEnabled]);

  useEffect(() => {
    setCompartirEnGlobalState(compartirEnGlobal);
  }, [compartirEnGlobal]);

  const [processingLogo, setProcessingLogo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [testingNtfy, setTestingNtfy] = useState(false);
  const [testNotice, setTestNotice] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [updateCheckStatus, setUpdateCheckStatus] = useState<
    "idle" | "checking" | PwaUpdateCheckStatus
  >(() => (hasPendingPwaUpdate() ? "update-available" : "idle"));
  const [applyingUpdate, setApplyingUpdate] = useState(false);

  useEffect(() => {
    return subscribePwaUpdateAvailable(() => {
      setUpdateCheckStatus("update-available");
    });
  }, []);

  const handleCheckSystemUpdate = async () => {
    setUpdateCheckStatus("checking");
    const status = await checkForPwaUpdateNow();
    setUpdateCheckStatus(status);
  };

  const catalogId = activeCatalog?.catalogId || DEFAULT_PUBLIC_CATALOG_ID;
  const publicPath = getCatalogPublicPath(
    catalogId,
    getCatalogDisplaySlugSource({
      storeName: storeName.trim() || PUBLIC_STORE_NAME,
      catalogLabel: activeCatalog?.catalogLabel,
    })
  );
  const shareableOrigin = getShareableAppOrigin();
  const shareableFullUrl = shareableOrigin
    ? `${shareableOrigin}${publicPath}`
    : publicPath;

  const cleanTopicPreview = ntfyTopic.trim().replace(/[^a-zA-Z0-9_-]/g, "");
  const cleanWaDigits = whatsappNumber.replace(/\D/g, "");
  const effectiveLogoPreview = logoDataUrl.trim() || logoUrl.trim();

  const clearFeedback = () => {
    setError(null);
    setSavedNotice(null);
  };

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Seleccioná un archivo de imagen válido (PNG, JPG o WEBP).");
      return;
    }

    clearFeedback();
    setProcessingLogo(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const raw = typeof reader.result === "string" ? reader.result : "";
        if (!raw) {
          setError("No se pudo leer la imagen seleccionada.");
          return;
        }
        const compressed = await compressDataUrlForFirestore(raw, 130_000);
        if (
          !compressed ||
          !/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(
            compressed
          )
        ) {
          setError(
            "La imagen elegida no pudo procesarse o es muy pesada. Probá con un PNG o JPG más liviano."
          );
          return;
        }
        setLogoDataUrl(compressed);
        setLogoUrl("");
        setLogoPreviewError(false);
      } finally {
        setProcessingLogo(false);
      }
    };
    reader.onerror = () => {
      setProcessingLogo(false);
      setError("Ocurrió un error al leer el archivo del logo.");
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveLogo = () => {
    setLogoDataUrl("");
    setLogoUrl("");
    setLogoPreviewError(false);
    clearFeedback();
  };

  const handleResetToSaved = () => {
    syncFieldsFromCatalog(activeCatalog);
    setGlobalCatalogEnabledState(globalCatalogEnabled);
    setCompartirEnGlobalState(compartirEnGlobal);
    setError(null);
    setSavedNotice(null);
    setTestNotice(null);
  };

  const handleCopyLink = async (textToCopy = shareableFullUrl) => {
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      setError(`No se pudo copiar automáticamente. Copiá este enlace: ${textToCopy}`);
    }
  };

  const handleTestNtfy = async () => {
    setTestNotice(null);
    if (!cleanTopicPreview) {
      setTestNotice({
        type: "err",
        text: "Ingresá primero un código de ntfy válido (letras, números, - o _).",
      });
      return;
    }

    setTestingNtfy(true);
    try {
      const res = await fetch(`https://ntfy.sh/${cleanTopicPreview}`, {
        method: "POST",
        headers: {
          Title: "Prueba de pedidos",
          Priority: "default",
          Tags: "shopping_bags",
          "Content-Type": "text/plain; charset=utf-8",
        },
        body: `Notificación de prueba desde ${storeName.trim() || PUBLIC_STORE_NAME}. Si recibiste este aviso, tu código "${cleanTopicPreview}" está funcionando bien.`,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      setTestNotice({
        type: "ok",
        text: `Notificación de prueba enviada a ntfy.sh/${cleanTopicPreview}.`,
      });
    } catch {
      setTestNotice({
        type: "err",
        text: "No se pudo conectar con ntfy.sh en este momento. Verificá tu conexión.",
      });
    } finally {
      setTestingNtfy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();

    const trimmedName = storeName.trim();
    if (!trimmedName) {
      setError("Ingresá el nombre de la empresa.");
      return;
    }

    if (!cleanTopicPreview) {
      setError(
        "El código de ntfy solo puede contener letras, números, guiones (-) o guiones bajos (_)."
      );
      return;
    }

    const trimmedWa = whatsappNumber.trim();
    if (!/^[+\d\s().-]+$/.test(trimmedWa) || cleanWaDigits.length < 8) {
      setError(
        "Ingresá un número de teléfono / WhatsApp válido con código de país o área (ej. +5492235246855)."
      );
      return;
    }

    const trimmedLogoUrl = logoUrl.trim();
    if (trimmedLogoUrl) {
      try {
        const parsed = new URL(trimmedLogoUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          setError("La URL del logo debe comenzar con https:// o http://.");
          return;
        }
      } catch {
        setError("La URL del logo no es válida. Debe comenzar con https:// o http://.");
        return;
      }
    }

    const trimmedMapsUrl = googleMapsUrl.trim();
    if (trimmedMapsUrl) {
      try {
        const parsed = new URL(trimmedMapsUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          setError("El enlace de Google Maps debe comenzar con https:// o http://.");
          return;
        }
      } catch {
        setError(
          "El enlace de Google Maps no es válido. Pegá una URL completa (ej. https://maps.app.goo.gl/...)."
        );
        return;
      }
    }

    let normalizedInstagramUrl = "";
    if (instagramUrl.trim()) {
      try {
        normalizedInstagramUrl = normalizeInstagramUrlInput(instagramUrl);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "El enlace o usuario de Instagram no es válido."
        );
        return;
      }
    }

    const parsedDefaultShipping = Number(
      defaultShippingCostStr.trim() === "" ? 0 : defaultShippingCostStr
    );
    if (!Number.isFinite(parsedDefaultShipping) || parsedDefaultShipping < 0) {
      setError("Ingresá un costo de envío estándar válido ($0 o mayor).");
      return;
    }

    const parsedFreeThreshold = Number(
      freeShippingThresholdStr.trim() === "" ? 0 : freeShippingThresholdStr
    );
    if (!Number.isFinite(parsedFreeThreshold) || parsedFreeThreshold < 0) {
      setError("Ingresá un monto mínimo válido para Envío Gratis ($0 o mayor).");
      return;
    }
    if (freeShippingEnabled && parsedFreeThreshold <= 0) {
      setError(
        "Si activás el envío gratis por monto mínimo, ingresá un monto mayor a $0."
      );
      return;
    }

    setSaving(true);
    try {
      await onSaveSettings({
        catalogId: activeCatalog?.catalogId,
        storeName: trimmedName,
        ntfyTopic: cleanTopicPreview,
        whatsappNumber: trimmedWa,
        shortUrl: "",
        shortUrlAlias: "",
        logoDataUrl: logoDataUrl.trim(),
        logoUrl: trimmedLogoUrl,
        storeAddress: storeAddress.trim(),
        googleMapsUrl: trimmedMapsUrl,
        instagramUrl: normalizedInstagramUrl,
        storeInfoText: storeInfoText.trim(),
        defaultShippingCost: Math.round(parsedDefaultShipping * 100) / 100,
        freeShippingEnabled,
        freeShippingThreshold: Math.round(parsedFreeThreshold * 100) / 100,
        globalCatalogEnabled: globalCatalogEnabledState,
        compartirEnGlobal: compartirEnGlobalState,
      });
      setInstagramUrl(normalizedInstagramUrl);
      setNtfyTopic(cleanTopicPreview);
      setSavedNotice(
        "Configuración del comercio guardada correctamente."
      );
    } catch (err) {
      setError(
        formatFirestoreUserError(
          err,
          "No se pudo guardar la configuración. Intentá nuevamente."
        )
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-settings-title"
    >
      <div className="bg-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-2xl border border-[#E6DFD5] shadow-xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E6DFD5] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#7A1C2E]/10 text-[#7A1C2E] flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="admin-settings-title"
                className="text-lg font-semibold text-[#171412] leading-tight"
              >
                Configuración del Comercio
              </h2>
              <p className="text-xs text-[#6E655F] truncate">
                Marca, logo, ubicación, envíos y alertas del catálogo público
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar configuración del comercio"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#6E655F] hover:bg-[#FAF8F5] hover:text-[#171412]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 overflow-y-auto">
          <div className="p-5 flex flex-col gap-5">
            {availableCatalogs.length > 1 && (
              <div className="rounded-2xl border border-[#7A1C2E]/25 bg-[#7A1C2E]/[0.04] p-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col gap-1 min-w-0">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#7A1C2E]">
                    Catálogo seleccionado
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {availableCatalogs.map((cat, idx) => {
                      const active = cat.catalogId === catalogId;
                      return (
                        <button
                          key={cat.catalogId}
                          type="button"
                          onClick={() => {
                            setSelectedCatalogId(cat.catalogId);
                            syncFieldsFromCatalog(cat);
                            clearFeedback();
                          }}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold border ${
                            active
                              ? "bg-[#7A1C2E] border-[#7A1C2E] text-white"
                              : "bg-white border-[#E6DFD5] text-[#171412]"
                          }`}
                        >
                          {idx + 1}. {cat.catalogLabel?.trim() || (cat.priceTier === "wholesale" ? "Mayorista" : "Minorista")}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {onOpenCatalogDesigner && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenCatalogDesigner();
                    }}
                    className="min-h-[34px] px-3 rounded-lg border border-[#7A1C2E]/40 bg-white text-xs font-semibold text-[#7A1C2E] hover:bg-[#FAF8F5]"
                  >
                    Editar diseño y portada →
                  </button>
                )}
              </div>
            )}

            {/* Sección 1: Identidad y Logo */}
            <section className="rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-3.5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#7A1C2E]">
                <Building2 className="w-3.5 h-3.5" />
                <span>Identidad del comercio</span>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="admin-store-name"
                  className="text-xs font-semibold text-[#171412]"
                >
                  Nombre de la empresa *
                </label>
                <input
                  id="admin-store-name"
                  type="text"
                  maxLength={120}
                  required
                  value={storeName}
                  onChange={(e) => {
                    setStoreName(e.target.value);
                    clearFeedback();
                  }}
                  placeholder={PUBLIC_STORE_NAME}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
                <p className="text-[11px] text-[#6E655F]">
                  Se muestra en el encabezado del catálogo, en la vista previa al compartir y en los pedidos.
                </p>
              </div>

              {/* Sección AFIP / ARCA */}
              <div className="pt-3 border-t border-[#E6DFD5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>Facturación AFIP / ARCA</span>
                    </span>
                    {arcaConfig?.cuit &&
                    ((arcaConfig.hasCertificate && arcaConfig.hasPrivateKey) ||
                      arcaConfig.hasApiToken) ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                        Listo para facturar
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-semibold">
                        Pendiente de configurar
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#6E655F] truncate">
                    {arcaConfig?.cuit
                      ? `CUIT ${formatCuitDisplay(arcaConfig.cuit)} · PV ${String(
                          arcaConfig.pointOfSale || 1
                        ).padStart(4, "0")} · ${
                          arcaConfig.environment === "produccion"
                            ? "Producción"
                            : "Homologación"
                        }`
                      : "Cargá CUIT, punto de venta y certificado digital o token AFIP."}
                  </p>
                </div>
                {onOpenArcaSettings && (
                  <button
                    type="button"
                    onClick={onOpenArcaSettings}
                    className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors shadow-sm shrink-0"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Configurar AFIP</span>
                  </button>
                )}
              </div>

              {/* Logo de la empresa */}
              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Logo de la empresa (opcional)</span>
                </span>

                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="w-16 h-16 rounded-xl border border-[#E6DFD5] bg-white flex items-center justify-center overflow-hidden shrink-0">
                    {effectiveLogoPreview && !logoPreviewError ? (
                      <img
                        src={effectiveLogoPreview}
                        alt="Vista previa del logo"
                        referrerPolicy="no-referrer"
                        onError={() => setLogoPreviewError(true)}
                        className="w-full h-full object-contain p-1"
                      />
                    ) : (
                      <Store className="w-6 h-6 text-[#A39991]" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0 flex flex-col gap-2">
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
                        className="min-h-[38px] px-3 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {processingLogo ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#7A1C2E]" />
                        ) : (
                          <Upload className="w-3.5 h-3.5 text-[#7A1C2E]" />
                        )}
                        <span>{logoDataUrl ? "Cambiar imagen" : "Subir imagen"}</span>
                      </button>

                      {effectiveLogoPreview && (
                        <button
                          type="button"
                          onClick={handleRemoveLogo}
                          className="min-h-[38px] px-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Quitar logo</span>
                        </button>
                      )}
                    </div>

                    <input
                      id="admin-logo-url"
                      type="url"
                      maxLength={1000}
                      value={logoUrl}
                      onChange={(e) => {
                        setLogoUrl(e.target.value);
                        if (e.target.value.trim()) {
                          setLogoDataUrl("");
                        }
                        setLogoPreviewError(false);
                        clearFeedback();
                      }}
                      placeholder="O pegá la URL directa de tu logo (https://...)"
                      aria-label="URL del logo"
                      className="w-full min-h-[40px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                    />
                    {logoPreviewError && effectiveLogoPreview && (
                      <p className="text-[11px] text-[#B91C1C]">
                        No se pudo previsualizar la URL ingresada. Verificá que sea un enlace directo a una imagen.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </section>

            {/* Sección 2: Contacto, Ubicación y Texto libre */}
            <section className="rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-3.5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#7A1C2E]">
                <MapPin className="w-3.5 h-3.5" />
                <span>Contacto, ubicación e información del local</span>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="admin-whatsapp-number"
                  className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
                >
                  <MessageCircle className="w-3.5 h-3.5 text-[#1E6B43]" />
                  <span>Teléfono / WhatsApp de contacto y pedidos *</span>
                </label>
                <input
                  id="admin-whatsapp-number"
                  type="tel"
                  inputMode="tel"
                  maxLength={25}
                  required
                  value={whatsappNumber}
                  onChange={(e) => {
                    setWhatsappNumber(e.target.value);
                    clearFeedback();
                  }}
                  placeholder={DEFAULT_WHATSAPP_NUMBER}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white font-mono text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
                <p className="text-[11px] text-[#6E655F] font-mono truncate">
                  Enlace WhatsApp: https://wa.me/{cleanWaDigits || "..."}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="admin-store-address"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Dirección física del local
                  </label>
                  <input
                    id="admin-store-address"
                    type="text"
                    maxLength={240}
                    value={storeAddress}
                    onChange={(e) => {
                      setStoreAddress(e.target.value);
                      clearFeedback();
                    }}
                    placeholder="Ej. Av. Colón 2450, Mar del Plata"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="admin-google-maps-url"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Enlace de Google Maps
                  </label>
                  <input
                    id="admin-google-maps-url"
                    type="url"
                    maxLength={500}
                    value={googleMapsUrl}
                    onChange={(e) => {
                      setGoogleMapsUrl(e.target.value);
                      clearFeedback();
                    }}
                    placeholder="https://maps.app.goo.gl/..."
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="admin-instagram-url"
                  className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
                >
                  <Instagram className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Instagram (usuario o enlace)</span>
                </label>
                <input
                  id="admin-instagram-url"
                  type="text"
                  maxLength={300}
                  value={instagramUrl}
                  onChange={(e) => {
                    setInstagramUrl(e.target.value);
                    clearFeedback();
                  }}
                  placeholder="@mi_comercio o https://instagram.com/mi_comercio"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
                <p className="text-[11px] text-[#6E655F]">
                  Podés pegar el enlace completo o escribir directamente @usuario.
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="admin-store-info-text"
                  className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Información adicional (horarios, medios de pago, avisos)</span>
                </label>
                <textarea
                  id="admin-store-info-text"
                  rows={3}
                  maxLength={1500}
                  value={storeInfoText}
                  onChange={(e) => {
                    setStoreInfoText(e.target.value);
                    clearFeedback();
                  }}
                  placeholder="Ej. Lunes a sábado de 9 a 20 hs. Aceptamos efectivo, transferencia, débito y QR."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E6DFD5] bg-white text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] resize-y"
                />
                <p className="text-[11px] text-[#6E655F] text-right tabular-nums">
                  {storeInfoText.length} / 1500
                </p>
              </div>
            </section>

            {/* Sección 3: Configuración de envíos */}
            <section className="rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-3.5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#7A1C2E]">
                <Truck className="w-3.5 h-3.5" />
                <span>Configuración de envíos</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="admin-default-shipping-cost"
                    className="text-xs font-semibold text-[#171412]"
                  >
                    Costo de envío estándar ($ ARS)
                  </label>
                  <input
                    id="admin-default-shipping-cost"
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={defaultShippingCostStr}
                    onChange={(e) => {
                      setDefaultShippingCostStr(e.target.value);
                      clearFeedback();
                    }}
                    placeholder="0"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white font-mono text-sm tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                  />
                  <p className="text-[11px] text-[#6E655F]">
                    Se aplica cuando no definís zonas por barrio o como tarifa base de envío a domicilio.
                  </p>
                </div>

                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="admin-free-shipping-threshold"
                      className="text-xs font-semibold text-[#171412]"
                    >
                      Monto mínimo para Envío Gratis ($)
                    </label>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={freeShippingEnabled}
                      onClick={() => {
                        setFreeShippingEnabled((prev) => !prev);
                        clearFeedback();
                      }}
                      className={`min-h-[28px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                        freeShippingEnabled
                          ? "bg-[#1E6B43] border-[#1E6B43] text-white"
                          : "bg-white border-[#E6DFD5] text-[#6E655F]"
                      }`}
                    >
                      {freeShippingEnabled ? "Activo" : "Desactivado"}
                    </button>
                  </div>

                  <input
                    id="admin-free-shipping-threshold"
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    disabled={!freeShippingEnabled}
                    value={freeShippingThresholdStr}
                    onChange={(e) => {
                      setFreeShippingThresholdStr(e.target.value);
                      clearFeedback();
                    }}
                    placeholder="Ej. 45000"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white font-mono text-sm tabular-nums text-[#171412] focus:outline-none focus:border-[#7A1C2E] disabled:bg-[#F2EEE8] disabled:text-[#8C827A]"
                  />
                  <p className="text-[11px] text-[#6E655F]">
                    {freeShippingEnabled
                      ? Number(freeShippingThresholdStr) > 0
                        ? `Envío en $0 al superar ${formatARS(Number(freeShippingThresholdStr))}.`
                        : "Ingresá un monto mínimo mayor a $0."
                      : "Activá esta regla para bonificar el envío según el subtotal del carrito."}
                  </p>
                </div>
              </div>
            </section>

            {/* Sección 4: Notificaciones ntfy & Enlace público */}
            <section className="rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-3.5">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="admin-ntfy-topic"
                    className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
                  >
                    <Bell className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Código / tema de notificaciones ntfy *</span>
                  </label>

                  <button
                    type="button"
                    disabled={testingNtfy || !cleanTopicPreview}
                    onClick={() => void handleTestNtfy()}
                    className="text-[11px] font-semibold text-[#7A1C2E] hover:underline disabled:opacity-40"
                  >
                    {testingNtfy ? "Enviando prueba..." : "Probar notificación"}
                  </button>
                </div>
                <input
                  id="admin-ntfy-topic"
                  type="text"
                  maxLength={80}
                  required
                  value={ntfyTopic}
                  onChange={(e) => {
                    setNtfyTopic(e.target.value);
                    clearFeedback();
                    setTestNotice(null);
                  }}
                  placeholder={DEFAULT_NTFY_TOPIC}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white font-mono text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                />
                <p className="text-[11px] text-[#6E655F] font-mono truncate">
                  Destino: https://ntfy.sh/{cleanTopicPreview || "..."}
                </p>
                {testNotice && (
                  <div
                    className={`rounded-xl px-3 py-2 text-xs font-medium border ${
                      testNotice.type === "ok"
                        ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
                        : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                    }`}
                  >
                    {testNotice.text}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-[#E6DFD5] flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#171412]">
                    {activeCatalog?.published
                      ? `Catálogo publicado: «${activeCatalog.sourceListName}» (${activeCatalog.itemCount} productos)`
                      : "Catálogo público aún sin listado publicado"}
                  </span>

                  <div className="flex items-center gap-3">
                    {onOpenCatalogDesigner && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenCatalogDesigner();
                        }}
                        className="text-xs font-semibold text-[#171412] hover:underline"
                      >
                        Personalizar página
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenPublishCatalog(activeCatalog?.catalogId);
                      }}
                      className="text-xs font-semibold text-[#7A1C2E] hover:underline inline-flex items-center gap-1"
                    >
                      <Store className="w-3.5 h-3.5" />
                      <span>
                        {activeCatalog?.published ? "Cambiar listado" : "Publicar ahora"}
                      </span>
                    </button>
                  </div>
                </div>

                <p className="text-[11px] text-[#6E655F] font-mono truncate">
                  URL directa: {shareableFullUrl}
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyLink(shareableFullUrl)}
                    className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-1.5"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#1E6B43]" />
                        <span className="text-[#065F46]">¡Enlace copiado!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#7A1C2E]" />
                        <span>Copiar enlace del catálogo</span>
                      </>
                    )}
                  </button>

                  <a
                    href={publicPath}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[36px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8] inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#6E655F]" />
                    <span>Vista previa</span>
                  </a>
                </div>
              </div>
            </section>

            {/* Sección 5: Base Global de Productos (Artículos) */}
            <section className="rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#7A1C2E]">
                  <Globe className="w-3.5 h-3.5" />
                  <span>Base Global de Productos</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={globalCatalogEnabledState && !globalCatalogLockedBySuperAdmin}
                  disabled={globalCatalogLockedBySuperAdmin}
                  onClick={() => {
                    setGlobalCatalogEnabledState((prev) => !prev);
                    clearFeedback();
                  }}
                  className={`min-h-[30px] px-3 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 ${
                    globalCatalogEnabledState && !globalCatalogLockedBySuperAdmin
                      ? "bg-[#1E6B43] border-[#1E6B43] text-white"
                      : "bg-white border-[#E6DFD5] text-[#6E655F]"
                  }`}
                >
                  {globalCatalogLockedBySuperAdmin
                    ? "Bloqueado por plataforma"
                    : globalCatalogEnabledState
                      ? "Habilitada"
                      : "Deshabilitada"}
                </button>
              </div>

              <p className="text-xs text-[#6E655F] leading-relaxed">
                Controla si el sub-anexo <strong className="text-[#171412]">Base Global</strong> aparece en la sección Artículos para buscar e importar productos o bodegas completas directo a tu inventario.
              </p>

              <div className="rounded-xl border border-[#E6DFD5] bg-white p-3.5 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#171412]">
                      Proponer artículos nuevos a la Base Global (compartirEnGlobal)
                    </p>
                    <p className="text-[11px] text-[#6E655F] mt-0.5">
                      Al crear un producto que no está en la Base Global, se envía como propuesta moderada.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={compartirEnGlobalState}
                    onClick={() => {
                      setCompartirEnGlobalState((prev) => !prev);
                      clearFeedback();
                    }}
                    className={`min-h-[30px] px-3 rounded-lg text-xs font-semibold border transition-colors shrink-0 ${
                      compartirEnGlobalState
                        ? "bg-[#1E6B43] border-[#1E6B43] text-white"
                        : "bg-[#FAF8F5] border-[#E6DFD5] text-[#6E655F]"
                    }`}
                  >
                    {compartirEnGlobalState ? "Activo" : "Apagado"}
                  </button>
                </div>

                <div className="rounded-lg bg-[#FAF8F5] border border-[#E6DFD5] px-3 py-2 text-[11px] text-[#57504B] leading-relaxed">
                  <p>
                    <strong className="text-[#171412]">Qué se comparte:</strong> únicamente datos descriptivos (nombre, marca, categoría, varietal, volumen, región, EAN unidad/caja, unidades por caja e imagen).
                  </p>
                  <p className="mt-1">
                    <strong className="text-[#7A1C2E]">Nunca se comparte (100% privado):</strong> precios, costos, márgenes, stock, proveedores, SKU propio, cosecha ni notas internas.
                  </p>
                </div>
              </div>

              {onOpenMigrationModal && (
                <div className="rounded-xl border border-[#E6DFD5] bg-white p-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-[#171412]">
                      Migración segura al esquema multi-comercio (Simulación Dry-Run)
                    </p>
                    <p className="text-[11px] text-[#6E655F]">
                      Exportá respaldo JSON completo y simulá cuántos registros pasarán a tu espacio aislado sin borrar datos originales.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenMigrationModal}
                    className="min-h-[34px] px-3 rounded-lg border border-[#7A1C2E]/30 bg-[#FAF8F5] hover:bg-[#F2EEE8] text-xs font-semibold text-[#7A1C2E]"
                  >
                    Abrir asistente
                  </button>
                </div>
              )}

              {globalCatalogLockedBySuperAdmin && (
                <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2 text-xs font-medium text-[#92400E] flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    Esta función fue desactivada globalmente por la administración de la plataforma.
                  </span>
                </div>
              )}
            </section>

            {/* Sección 6: PWA, Almacenamiento protegido y Actualizaciones del sistema */}
            <section className="rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex flex-col gap-3">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#7A1C2E]">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>App instalada (PWA), datos locales y actualizaciones</span>
              </div>

              <StoragePersistencePanel
                localProductCount={localProductCount}
                pendingSyncCount={pendingSyncCount}
                surface="white"
              />

              <p className="text-xs text-[#6E655F] leading-relaxed">
                Cuando publiquemos mejoras, las actualizaciones solo renuevan la aplicación en tu dispositivo. Tu base de datos en la nube e IndexedDB local no se modifican ni se borran.
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={updateCheckStatus === "checking" || applyingUpdate}
                  onClick={() => void handleCheckSystemUpdate()}
                  className="min-h-[40px] px-3.5 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F2EEE8] text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-[#7A1C2E] ${
                      updateCheckStatus === "checking" ? "animate-spin" : ""
                    }`}
                  />
                  <span>
                    {updateCheckStatus === "checking"
                      ? "Buscando..."
                      : "Buscar actualización"}
                  </span>
                </button>

                {updateCheckStatus === "update-available" && (
                  <button
                    type="button"
                    disabled={applyingUpdate}
                    onClick={() => {
                      setApplyingUpdate(true);
                      void applyPendingPwaUpdate();
                    }}
                    className="min-h-[40px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${applyingUpdate ? "animate-spin" : ""}`}
                    />
                    <span>
                      {applyingUpdate ? "Actualizando..." : "Actualizar ahora"}
                    </span>
                  </button>
                )}
              </div>

              {updateCheckStatus === "up-to-date" && (
                <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-2 text-xs font-medium text-[#065F46] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Tenés la última versión instalada. Tus datos siguen intactos.</span>
                </div>
              )}

              {updateCheckStatus === "update-available" && (
                <div className="rounded-xl bg-white border border-[#E6DFD5] px-3 py-2 text-xs font-medium text-[#171412] flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 text-[#7A1C2E] shrink-0" />
                  <span>
                    Hay una nueva actualización lista para aplicar sin alterar tu base de datos.
                  </span>
                </div>
              )}

              {updateCheckStatus === "offline" && (
                <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2 text-xs font-medium text-[#92400E] flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>Sin conexión a internet. Conectate para verificar actualizaciones.</span>
                </div>
              )}

              {updateCheckStatus === "unsupported" && (
                <div className="rounded-xl bg-white border border-[#E6DFD5] px-3 py-2 text-xs text-[#6E655F] flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    La verificación automática no está disponible en esta vista; recargá la página si necesitás ver cambios recientes.
                  </span>
                </div>
              )}

              {updateCheckStatus === "error" && (
                <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs font-medium text-[#B91C1C] flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    No pudimos verificar actualizaciones en este momento. Intentá nuevamente.
                  </span>
                </div>
              )}
            </section>

            {error && (
              <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {savedNotice && (
              <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2.5 text-xs font-medium text-[#065F46] flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{savedNotice}</span>
              </div>
            )}
          </div>

          <div className="px-5 py-4 border-t border-[#E6DFD5] bg-[#FAF8F5] flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleResetToSaved}
              className="min-h-[42px] px-3 rounded-xl text-xs font-medium text-[#6E655F] hover:text-[#171412] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restablecer</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-xs font-semibold text-[#171412] hover:bg-[#F2EEE8]"
              >
                Cerrar
              </button>

              <button
                type="submit"
                disabled={saving || processingLogo}
                className="min-h-[44px] px-5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] disabled:opacity-60 inline-flex items-center gap-2"
              >
                {saving ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Guardando...</span>
                  </>
                ) : (
                  <span>Guardar cambios</span>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
