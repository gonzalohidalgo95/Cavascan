import { useEffect, useRef, useState } from "react";
import { Camera, Check, ScanBarcode, X } from "lucide-react";
import {
  isNativeBarcodeDetectorSupported,
  normalizeBarcode,
  playPosBeep,
} from "../lib/barcodeUtils";

interface BarcodeCameraModalProps {
  title?: string;
  subtitle?: string;
  onDetected: (code: string) => void;
  onClose: () => void;
}

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<DetectedBarcode[]>;
}

export default function BarcodeCameraModal({
  title = "Escanear código de barras",
  subtitle = "Apuntá la cámara al código EAN-13 / Code128 o dispará con tu lector USB.",
  onDetected,
  onClose,
}: BarcodeCameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const handledRef = useRef(false);

  const [manualCode, setManualCode] = useState("");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);

  const detectorSupported = isNativeBarcodeDetectorSupported();

  useEffect(() => {
    if (!detectorSupported) {
      setCameraError(
        "Este navegador no incluye lector nativo por cámara. Podés usar un escáner USB/Bluetooth directo acá abajo o escribir el código."
      );
      return;
    }

    let cancelled = false;

    const startCamera = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCameraActive(true);

        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector: new (opts?: { formats?: string[] }) => BarcodeDetectorLike;
          }
        ).BarcodeDetector;
        const detector = new DetectorCtor({
          formats: [
            "ean_13",
            "ean_8",
            "upc_a",
            "upc_e",
            "code_128",
            "code_39",
            "itf",
            "qr_code",
          ],
        });

        let lastScanTs = 0;
        const tick = async (ts: number) => {
          if (cancelled || handledRef.current) return;
          if (
            videoRef.current &&
            videoRef.current.readyState >= 2 &&
            ts - lastScanTs > 180
          ) {
            lastScanTs = ts;
            try {
              const results = await detector.detect(videoRef.current);
              const first = results.find((r) => r.rawValue && r.rawValue.trim());
              if (first?.rawValue) {
                const clean = normalizeBarcode(first.rawValue);
                if (clean) {
                  handledRef.current = true;
                  playPosBeep("ok");
                  onDetected(clean);
                  onClose();
                  return;
                }
              }
            } catch {
              // Ignore single-frame detection errors
            }
          }
          rafRef.current = window.requestAnimationFrame(tick);
        };

        rafRef.current = window.requestAnimationFrame(tick);
      } catch {
        setCameraError(
          "No se pudo abrir la cámara. Verificá los permisos del navegador o usá tu lector USB."
        );
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [detectorSupported, onClose, onDetected]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeBarcode(manualCode);
    if (!clean) return;
    playPosBeep("ok");
    onDetected(clean);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-[#E6DFD5] shadow-2xl overflow-hidden flex flex-col">
        <div className="px-5 py-4 border-b border-[#E6DFD5] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#171412] flex items-center gap-2">
              <Camera className="w-4 h-4 text-[#7A1C2E]" />
              <span>{title}</span>
            </h2>
            <p className="text-xs text-[#6E655F] mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar lector"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#6E655F] hover:bg-[#FAF8F5]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-4">
          {detectorSupported && !cameraError ? (
            <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-[#171412] border border-[#E6DFD5]">
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center p-6">
                <div className="w-full max-w-[260px] h-28 rounded-xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.32)] relative overflow-hidden">
                  <div className="absolute left-0 right-0 h-0.5 bg-[#DC2626] scan-beam" />
                </div>
              </div>
              {cameraActive && (
                <span className="absolute bottom-2.5 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-md bg-black/70 text-white text-[11px] font-medium whitespace-nowrap">
                  Buscando código de barras...
                </span>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] p-4 flex items-start gap-3">
              <ScanBarcode className="w-5 h-5 text-[#7A1C2E] shrink-0 mt-0.5" />
              <p className="text-xs text-[#6E655F] leading-relaxed">
                {cameraError}
              </p>
            </div>
          )}

          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <input
              type="text"
              autoFocus
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Escaneá con USB o escribí el código..."
              className="flex-1 min-h-[44px] px-3 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] font-mono text-sm text-[#171412] focus:outline-none focus:border-[#7A1C2E] focus:bg-white"
            />
            <button
              type="submit"
              disabled={!manualCode.trim()}
              className="min-h-[44px] px-4 rounded-xl bg-[#7A1C2E] text-white text-xs font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45"
            >
              <Check className="w-4 h-4" />
              <span>Usar</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
