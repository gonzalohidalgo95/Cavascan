import { useState } from "react";
import {
  AlertCircle,
  Bell,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Store,
  Trash2,
  X,
} from "lucide-react";
import type { PublicCatalogSummary } from "../types/wine";
import {
  DEFAULT_NTFY_TOPIC,
  DEFAULT_PUBLIC_CATALOG_ID,
  DEFAULT_WHATSAPP_NUMBER,
  PUBLIC_STORE_NAME,
  getCatalogPublicPath,
  getShareableAppOrigin,
  sanitizeShortUrlAlias,
  suggestAliasFromStoreName,
} from "../lib/firestoreStore";
import { formatFirestoreUserError } from "../lib/firebase";

interface AdminSettingsModalProps {
  publishedCatalog: PublicCatalogSummary | null;
  onSaveSettings: (input: {
    storeName: string;
    ntfyTopic: string;
    whatsappNumber: string;
    shortUrl?: string;
    shortUrlAlias?: string;
  }) => Promise<PublicCatalogSummary>;
  onOpenPublishCatalog: () => void;
  onClose: () => void;
}

type ShortenerProviderOption =
  | "auto"
  | "spoo.me"
  | "v.gd"
  | "da.gd"
  | "is.gd"
  | "tinyurl.com";

export default function AdminSettingsModal({
  publishedCatalog,
  onSaveSettings,
  onOpenPublishCatalog,
  onClose,
}: AdminSettingsModalProps) {
  const initialStoreName = publishedCatalog?.storeName || PUBLIC_STORE_NAME;
  const [storeName, setStoreName] = useState(initialStoreName);
  const [ntfyTopic, setNtfyTopic] = useState(
    publishedCatalog?.ntfyTopic || DEFAULT_NTFY_TOPIC
  );
  const [whatsappNumber, setWhatsappNumber] = useState(
    publishedCatalog?.whatsappNumber || DEFAULT_WHATSAPP_NUMBER
  );
  const [shortUrl, setShortUrl] = useState(publishedCatalog?.shortUrl || "");
  const [customAlias, setCustomAlias] = useState(
    publishedCatalog?.shortUrlAlias || suggestAliasFromStoreName(initialStoreName)
  );
  const [shortenerProvider, setShortenerProvider] =
    useState<ShortenerProviderOption>("auto");
  const [aliasManuallyEdited, setAliasManuallyEdited] = useState(
    Boolean(publishedCatalog?.shortUrlAlias)
  );

  const [saving, setSaving] = useState(false);
  const [generatingShortUrl, setGeneratingShortUrl] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [shortUrlNotice, setShortUrlNotice] = useState<{
    type: "ok" | "err";
    text: string;
    suggestedAlias?: string;
  } | null>(null);

  const [testingNtfy, setTestingNtfy] = useState(false);
  const [testNotice, setTestNotice] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const catalogId = publishedCatalog?.catalogId || DEFAULT_PUBLIC_CATALOG_ID;
  const publicPath = getCatalogPublicPath(
    catalogId,
    storeName.trim() || PUBLIC_STORE_NAME
  );
  const shareableOrigin = getShareableAppOrigin();
  const shareableFullUrl = shareableOrigin
    ? `${shareableOrigin}${publicPath}`
    : publicPath;

  const preferredShareUrl = shortUrl.trim() || shareableFullUrl;
  const cleanAliasPreview = sanitizeShortUrlAlias(customAlias);
  const cleanTopicPreview = ntfyTopic.trim().replace(/[^a-zA-Z0-9_-]/g, "");
  const cleanWaDigits = whatsappNumber.replace(/\D/g, "");

  const handleRestoreDefaults = () => {
    setStoreName(PUBLIC_STORE_NAME);
    setNtfyTopic(DEFAULT_NTFY_TOPIC);
    setWhatsappNumber(DEFAULT_WHATSAPP_NUMBER);
    setCustomAlias(suggestAliasFromStoreName(PUBLIC_STORE_NAME));
    setAliasManuallyEdited(false);
    setError(null);
    setSavedNotice(null);
    setTestNotice(null);
    setShortUrlNotice(null);
  };

  const handleCopyLink = async (textToCopy = preferredShareUrl) => {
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
          Title: "Prueba de pedidos - CavaScan",
          Priority: "default",
          Tags: "wine_glass",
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

  const handleGenerateShortUrl = async (
    overrideAlias?: string,
    allowRandomFallback = false
  ) => {
    setError(null);
    setSavedNotice(null);
    setShortUrlNotice(null);

    const trimmedName = storeName.trim();
    if (!trimmedName) {
      setShortUrlNotice({
        type: "err",
        text: "Ingresá primero el nombre de la empresa.",
      });
      return;
    }

    if (!cleanTopicPreview) {
      setShortUrlNotice({
        type: "err",
        text: "Ingresá un código de ntfy válido antes de guardar.",
      });
      return;
    }

    const trimmedWa = whatsappNumber.trim();
    if (!/^[+\d\s().-]+$/.test(trimmedWa) || cleanWaDigits.length < 8) {
      setShortUrlNotice({
        type: "err",
        text: "Ingresá un número de WhatsApp válido antes de guardar.",
      });
      return;
    }

    const useRandomOnly = allowRandomFallback || shortenerProvider === "tinyurl.com";
    const aliasToUse = useRandomOnly
      ? ""
      : sanitizeShortUrlAlias(overrideAlias ?? customAlias);

    if (!useRandomOnly && aliasToUse.length < 5) {
      setShortUrlNotice({
        type: "err",
        text: "El alias personalizado debe tener al menos 5 caracteres (letras, números o _).",
      });
      return;
    }

    setGeneratingShortUrl(true);
    try {
      const response = await fetch("/api/catalog/short-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetUrl: shareableFullUrl,
          customAlias: aliasToUse,
          allowRandomFallback,
          provider: shortenerProvider,
        }),
      });

      const rawText = await response.text();
      let data: {
        shortUrl?: string;
        aliasUsed?: string;
        provider?: string;
        isCustomAlias?: boolean;
        aliasTaken?: boolean;
        suggestedAlias?: string;
        error?: string;
      } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        data = {};
      }

      if (!response.ok || !data.shortUrl) {
        setShortUrlNotice({
          type: "err",
          text:
            data.error ||
            "No se pudo generar el enlace corto en este momento. Probá cambiar de servicio acortador o usar el enlace directo.",
          suggestedAlias: data.suggestedAlias,
        });
        return;
      }

      const nextAlias = data.aliasUsed || aliasToUse;
      setShortUrl(data.shortUrl);
      if (nextAlias) {
        setCustomAlias(nextAlias);
      }

      await onSaveSettings({
        storeName: trimmedName,
        ntfyTopic: cleanTopicPreview,
        whatsappNumber: trimmedWa,
        shortUrl: data.shortUrl,
        shortUrlAlias: nextAlias,
      });

      setShortUrlNotice({
        type: "ok",
        text: `Enlace corto creado y guardado: ${data.shortUrl}`,
      });
    } catch (err) {
      setShortUrlNotice({
        type: "err",
        text: formatFirestoreUserError(
          err,
          "Error de conexión al generar el enlace corto."
        ),
      });
    } finally {
      setGeneratingShortUrl(false);
    }
  };

  const handleClearShortUrl = async () => {
    setError(null);
    setSavedNotice(null);
    setShortUrlNotice(null);
    const trimmedName = storeName.trim() || PUBLIC_STORE_NAME;
    const trimmedWa = whatsappNumber.trim() || DEFAULT_WHATSAPP_NUMBER;
    const topic = cleanTopicPreview || DEFAULT_NTFY_TOPIC;

    setSaving(true);
    try {
      await onSaveSettings({
        storeName: trimmedName,
        ntfyTopic: topic,
        whatsappNumber: trimmedWa,
        shortUrl: "",
        shortUrlAlias: "",
      });
      setShortUrl("");
      setShortUrlNotice({
        type: "ok",
        text: "Se quitó el enlace corto. Se usará el enlace amigable con el nombre de la empresa.",
      });
    } catch (err) {
      setError(formatFirestoreUserError(err, "No se pudo quitar el enlace corto."));
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedNotice(null);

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
        "Ingresá un número de WhatsApp válido con código de país o área (ej. +5492235246855)."
      );
      return;
    }

    setSaving(true);
    try {
      await onSaveSettings({
        storeName: trimmedName,
        ntfyTopic: cleanTopicPreview,
        whatsappNumber: trimmedWa,
        shortUrl: shortUrl.trim(),
        shortUrlAlias: cleanAliasPreview,
      });
      setNtfyTopic(cleanTopicPreview);
      setSavedNotice(
        "Configuración guardada en la nube. Tu catálogo público ya usa los nuevos datos."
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
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-[#E6DFD5] shadow-xl max-h-[92vh] flex flex-col overflow-hidden">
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
                Panel de administrador
              </h2>
              <p className="text-xs text-[#6E655F] truncate">
                Empresa, alertas ntfy, WhatsApp y URL corta personalizada
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de administrador"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#6E655F] hover:bg-[#FAF8F5] hover:text-[#171412]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 overflow-y-auto">
          <div className="p-5 flex flex-col gap-4">
            {/* Nombre de la empresa */}
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="admin-store-name"
                className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
              >
                <Building2 className="w-3.5 h-3.5 text-[#7A1C2E]" />
                <span>Nombre de la empresa</span>
              </label>
              <input
                id="admin-store-name"
                type="text"
                maxLength={120}
                required
                value={storeName}
                onChange={(e) => {
                  const nextName = e.target.value;
                  setStoreName(nextName);
                  if (!aliasManuallyEdited && !shortUrl) {
                    setCustomAlias(suggestAliasFromStoreName(nextName));
                  }
                  setError(null);
                  setSavedNotice(null);
                }}
                placeholder={PUBLIC_STORE_NAME}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
              <p className="text-[11px] text-[#6E655F]">
                Aparece como título del catálogo, en la vista previa de WhatsApp y en la ruta del sitio.
              </p>
            </div>

            {/* Alias corto personalizado (ShortURL) */}
            <div className="rounded-xl border border-[#7A1C2E]/25 bg-[#7A1C2E]/[0.03] p-3.5 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="admin-short-alias"
                  className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
                >
                  <Link2 className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Alias de enlace corto (ShortURL)</span>
                </label>

                <button
                  type="button"
                  onClick={() => {
                    setCustomAlias(suggestAliasFromStoreName(storeName));
                    setAliasManuallyEdited(false);
                    setShortUrlNotice(null);
                  }}
                  className="text-[11px] font-semibold text-[#7A1C2E] hover:underline"
                >
                  Sugerir con empresa
                </button>
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="admin-shortener-provider"
                  className="text-[11px] font-medium text-[#6E655F]"
                >
                  Servicio acortador
                </label>
                <select
                  id="admin-shortener-provider"
                  value={shortenerProvider}
                  onChange={(e) => {
                    setShortenerProvider(e.target.value as ShortenerProviderOption);
                    setShortUrlNotice(null);
                  }}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-[#E6DFD5] bg-white text-xs text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
                >
                  <option value="auto">Automático (spoo.me → v.gd → da.gd → TinyURL)</option>
                  <option value="spoo.me">spoo.me (recomendado · alias con marca)</option>
                  <option value="v.gd">v.gd (alias con marca)</option>
                  <option value="da.gd">da.gd (alias con marca)</option>
                  <option value="is.gd">is.gd (alias con marca)</option>
                  <option value="tinyurl.com">TinyURL (enlace corto automático)</option>
                </select>
              </div>

              <div className="flex items-stretch gap-2">
                {shortenerProvider !== "tinyurl.com" && (
                  <div className="flex-1 flex items-center rounded-xl border border-[#E6DFD5] bg-white overflow-hidden focus-within:border-[#7A1C2E]">
                    <span className="pl-3 pr-1 text-xs font-mono text-[#6E655F] select-none shrink-0">
                      {shortenerProvider === "auto" ? "spoo.me/" : `${shortenerProvider}/`}
                    </span>
                    <input
                      id="admin-short-alias"
                      type="text"
                      maxLength={30}
                      value={customAlias}
                      onChange={(e) => {
                        setCustomAlias(e.target.value);
                        setAliasManuallyEdited(true);
                        setShortUrlNotice(null);
                      }}
                      placeholder="hermelinda_vinos"
                      className="w-full min-h-[42px] pr-3 bg-transparent font-mono text-xs sm:text-sm text-[#171412] focus:outline-none"
                    />
                  </div>
                )}

                <button
                  type="button"
                  disabled={generatingShortUrl || saving}
                  onClick={() => void handleGenerateShortUrl()}
                  className={`min-h-[42px] px-3.5 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] disabled:opacity-60 inline-flex items-center justify-center gap-1.5 shrink-0 ${
                    shortenerProvider === "tinyurl.com" ? "w-full" : ""
                  }`}
                >
                  {generatingShortUrl ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Creando...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        {shortenerProvider === "tinyurl.com"
                          ? "Crear con TinyURL"
                          : shortUrl
                            ? "Nuevo alias"
                            : "Crear enlace corto"}
                      </span>
                    </>
                  )}
                </button>
              </div>

              <p className="text-[11px] text-[#6E655F]">
                {shortenerProvider === "tinyurl.com" ? (
                  <>TinyURL genera un enlace corto automático y estable sin alias manual.</>
                ) : (
                  <>
                    Mínimo 5 caracteres (letras, números o guion bajo <span className="font-mono">_</span>). Vista previa:{" "}
                    <span className="font-mono text-[#171412]">
                      https://{shortenerProvider === "auto" ? "spoo.me" : shortenerProvider}/
                      {cleanAliasPreview || "..."}
                    </span>
                  </>
                )}
              </p>

              {shortUrl && (
                <div className="rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] p-2.5 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#065F46]">
                      Enlace corto activo para compartir
                    </span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleClearShortUrl()}
                      title="Quitar enlace corto"
                      className="text-[11px] text-[#6E655F] hover:text-[#B91C1C] inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Quitar</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-2 bg-white border border-[#A7F3D0] rounded-lg px-2.5 py-1.5">
                    <input
                      type="text"
                      readOnly
                      value={shortUrl}
                      aria-label="Enlace corto activo"
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 text-xs font-mono font-semibold text-[#065F46] bg-transparent focus:outline-none min-w-0"
                    />
                  </div>
                </div>
              )}

              {shortUrlNotice && (
                <div
                  className={`rounded-xl px-3 py-2 text-xs font-medium border flex flex-col gap-2 ${
                    shortUrlNotice.type === "ok"
                      ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
                      : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                  }`}
                >
                  <span>{shortUrlNotice.text}</span>
                  {shortUrlNotice.type === "err" && shortUrlNotice.suggestedAlias && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={generatingShortUrl}
                        onClick={() => {
                          const next = shortUrlNotice.suggestedAlias || "";
                          setCustomAlias(next);
                          setAliasManuallyEdited(true);
                          void handleGenerateShortUrl(next, false);
                        }}
                        className="min-h-[32px] px-2.5 rounded-lg bg-white border border-[#FECACA] text-[11px] font-semibold text-[#7A1C2E] hover:bg-[#FAF8F5]"
                      >
                        Probar con «{shortUrlNotice.suggestedAlias}»
                      </button>
                      <button
                        type="button"
                        disabled={generatingShortUrl}
                        onClick={() => void handleGenerateShortUrl("", true)}
                        className="min-h-[32px] px-2.5 rounded-lg bg-white border border-[#E6DFD5] text-[11px] font-medium text-[#171412] hover:bg-[#FAF8F5]"
                      >
                        Generar corto automático
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Código de ntfy */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="admin-ntfy-topic"
                  className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
                >
                  <Bell className="w-3.5 h-3.5 text-[#7A1C2E]" />
                  <span>Código / tema de ntfy</span>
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
                  setError(null);
                  setSavedNotice(null);
                  setTestNotice(null);
                }}
                placeholder={DEFAULT_NTFY_TOPIC}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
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

            {/* Número de WhatsApp */}
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="admin-whatsapp-number"
                className="text-xs font-semibold text-[#171412] inline-flex items-center gap-1.5"
              >
                <MessageCircle className="w-3.5 h-3.5 text-[#1E6B43]" />
                <span>Número de WhatsApp para pedidos</span>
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
                  setError(null);
                  setSavedNotice(null);
                }}
                placeholder={DEFAULT_WHATSAPP_NUMBER}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E]"
              />
              <p className="text-[11px] text-[#6E655F] font-mono truncate">
                Enlace generado: https://wa.me/{cleanWaDigits || "..."}
              </p>
            </div>

            {/* Public catalog link summary */}
            <div className="rounded-xl bg-[#FAF8F5] border border-[#E6DFD5] p-3.5 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#171412]">
                  {publishedCatalog?.published
                    ? `Catálogo publicado: «${publishedCatalog.sourceListName}» (${publishedCatalog.itemCount} productos)`
                    : "Catálogo público aún sin listado publicado"}
                </span>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenPublishCatalog();
                  }}
                  className="text-xs font-semibold text-[#7A1C2E] hover:underline inline-flex items-center gap-1"
                >
                  <Store className="w-3.5 h-3.5" />
                  <span>{publishedCatalog?.published ? "Cambiar listado" : "Publicar ahora"}</span>
                </button>
              </div>

              <p className="text-[11px] text-[#6E655F] font-mono truncate">
                URL directa: {shareableFullUrl}
              </p>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleCopyLink(preferredShareUrl)}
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
                      <span>
                        {shortUrl ? "Copiar enlace corto" : "Copiar enlace del catálogo"}
                      </span>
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
              disabled={saving || generatingShortUrl}
              onClick={handleRestoreDefaults}
              className="min-h-[42px] px-3 rounded-xl text-xs font-medium text-[#6E655F] hover:text-[#171412] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Valores iniciales</span>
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
                disabled={saving || generatingShortUrl}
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
