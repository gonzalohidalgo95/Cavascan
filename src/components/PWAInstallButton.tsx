import { useEffect, useState } from "react";
import { ExternalLink, MonitorDown, Share2, WifiOff, X } from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) return;
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        aria-label="Descargar como app de Chrome"
        className="min-h-[40px] px-3 rounded-lg border border-[#E6DFD5] bg-white text-[#171412] text-xs sm:text-sm font-medium hover:bg-[#F2EEE8] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
      >
        <MonitorDown className="w-4 h-4 text-[#7A1C2E]" />
        <span className="hidden sm:inline">Instalar app</span>
        <span className="sm:hidden">App</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Instalar CavaScan como app"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-[#E6DFD5] p-5 sm:p-6 flex flex-col gap-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold text-[#171412]">
                  {isIOS ? "Instalar en iPhone / iPad" : "Descargar como app de Chrome"}
                </h2>
                <p className="text-xs text-[#6E655F] mt-1">
                  Usá CavaScan en pantalla completa desde tu escritorio o pantalla de inicio.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Cerrar"
                className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-[#F2EEE8] flex items-center justify-center text-[#171412] shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isIOS ? (
              <ol className="text-sm text-[#171412] flex flex-col gap-2.5 bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl p-4">
                <li className="flex items-start gap-2">
                  <span className="font-mono font-semibold text-[#7A1C2E]">1.</span>
                  <span>
                    Tocá el botón <Share2 className="w-3.5 h-3.5 inline mx-0.5 text-[#7A1C2E]" />{" "}
                    <strong>Compartir</strong> en la barra de Safari.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-mono font-semibold text-[#7A1C2E]">2.</span>
                  <span>
                    Deslizá hacia abajo y tocá <strong>Agregar a inicio</strong>.
                  </span>
                </li>
              </ol>
            ) : (
              <div className="flex flex-col gap-3">
                <ol className="text-sm text-[#171412] flex flex-col gap-2.5 bg-[#FAF8F5] border border-[#E6DFD5] rounded-xl p-4">
                  {isInIframe && (
                    <li className="flex items-start gap-2">
                      <span className="font-mono font-semibold text-[#7A1C2E]">1.</span>
                      <span>
                        Como estás viendo una vista previa embebida, primero abrí CavaScan en una pestaña directa de Chrome.
                      </span>
                    </li>
                  )}
                  <li className="flex items-start gap-2">
                    <span className="font-mono font-semibold text-[#7A1C2E]">
                      {isInIframe ? "2." : "1."}
                    </span>
                    <span>
                      En <strong>Chrome</strong> (celular o PC), tocá el ícono de{" "}
                      <strong>Instalar</strong> en la barra de direcciones o abrí el menú{" "}
                      <strong>⋮</strong> → <strong>Instalar CavaScan / Agregar a pantalla principal</strong>.
                    </span>
                  </li>
                </ol>

                {isInIframe && typeof window !== "undefined" && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[46px] px-4 rounded-xl bg-[#7A1C2E] text-white text-sm font-medium hover:bg-[#9E2A3F] transition-colors inline-flex items-center justify-center gap-2"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Abrir en pestaña de Chrome</span>
                  </a>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="min-h-[44px] px-4 rounded-xl border border-[#E6DFD5] bg-white text-sm font-medium text-[#171412] hover:bg-[#F2EEE8] transition-colors"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 md:bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-[#171412] px-3 py-2 text-xs font-medium text-white shadow-lg border border-[#E6DFD5]/20">
      <WifiOff className="w-3.5 h-3.5 text-[#D49B54]" />
      <span>Sin conexión — usando inventario local</span>
    </div>
  );
}
