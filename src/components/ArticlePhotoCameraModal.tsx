import { useEffect, useRef, useState } from "react";
import {
  Camera,
  Check,
  RefreshCw,
  RotateCcw,
  Smartphone,
  SwitchCamera,
  X,
} from "lucide-react";
import { compressDataUrlForFirestore } from "../lib/firestoreStore";

interface ArticlePhotoCameraModalProps {
  onCapture: (dataUrl: string) => void;
  onClose: () => void;
}

export default function ArticlePhotoCameraModal({
  onCapture,
  onClose,
}: ArticlePhotoCameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nativeInputRef = useRef<HTMLInputElement | null>(null);

  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturedPreview, setCapturedPreview] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  // Start video stream when facingMode changes or on mount
  useEffect(() => {
    let cancelled = false;

    const stopCurrentStream = () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };

    const startCamera = async () => {
      stopCurrentStream();
      setCameraActive(false);
      setCameraError(null);

      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("getUserMedia not supported");
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 960 },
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
          try {
            await videoRef.current.play();
          } catch {
            // Autoplay policy fallback
          }
        }
        setCameraActive(true);
      } catch (err) {
        if (cancelled) return;
        setCameraError(
          "No se pudo acceder a la cámara del navegador. Podés usar el disparador directo de tu celular acá abajo."
        );
      }
    };

    if (!capturedPreview) {
      void startCamera();
    }

    return () => {
      cancelled = true;
      stopCurrentStream();
    };
  }, [facingMode, capturedPreview]);

  const toggleFacingMode = () => {
    setFacingMode((prev) => (prev === "environment" ? "user" : "environment"));
  };

  const handleSnap = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement("canvas");
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (facingMode === "user") {
      // Mirror image for front-facing camera selfie
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    setCapturedPreview(dataUrl);

    // Stop stream to conserve battery/CPU while reviewing
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  const handleConfirmPhoto = async () => {
    if (!capturedPreview || isProcessing) return;
    setIsProcessing(true);
    try {
      const compressed = await compressDataUrlForFirestore(capturedPreview, 140_000);
      onCapture(compressed || capturedPreview.slice(0, 140_000));
      onClose();
    } catch {
      onCapture(capturedPreview.slice(0, 140_000));
      onClose();
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRetake = () => {
    setCapturedPreview(null);
  };

  const handleNativeCameraPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsProcessing(true);
    const reader = new FileReader();
    reader.onload = async () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      if (raw) {
        const compressed = await compressDataUrlForFirestore(raw, 140_000);
        onCapture(compressed || raw.slice(0, 140_000));
        onClose();
      }
      setIsProcessing(false);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-modal-title"
    >
      <div className="bg-[#171412] text-white w-full max-w-lg rounded-2xl overflow-hidden border border-white/10 shadow-2xl flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Camera className="w-5 h-5 text-[#E6A15C] shrink-0" />
            <h2 id="camera-modal-title" className="text-sm font-semibold truncate">
              {capturedPreview ? "Revisar foto del artículo" : "Fotografiar artículo"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0"
            aria-label="Cerrar cámara"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Viewfinder / Captured image */}
        <div className="relative bg-black flex-1 min-h-[300px] max-h-[55vh] flex items-center justify-center overflow-hidden">
          {capturedPreview ? (
            <img
              src={capturedPreview}
              alt="Foto capturada"
              className="w-full h-full object-contain max-h-[55vh]"
            />
          ) : cameraError ? (
            <div className="p-6 text-center flex flex-col items-center justify-center gap-3">
              <Camera className="w-10 h-10 text-white/40" />
              <p className="text-xs text-white/80 max-w-xs">{cameraError}</p>
              <button
                type="button"
                onClick={() => nativeInputRef.current?.click()}
                className="mt-2 min-h-[44px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center gap-2 shadow-md transition-colors"
              >
                <Smartphone className="w-4 h-4" />
                <span>Usar cámara nativa del teléfono</span>
              </button>
            </div>
          ) : (
            <>
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className={`w-full h-full object-cover max-h-[55vh] ${
                  facingMode === "user" ? "-scale-x-100" : ""
                }`}
              />
              {/* Aiming guidelines */}
              <div className="pointer-events-none absolute inset-6 border border-white/30 rounded-xl flex items-center justify-center">
                <div className="w-12 h-12 border-t-2 border-l-2 border-[#E6A15C] absolute top-2 left-2 rounded-tl-lg" />
                <div className="w-12 h-12 border-t-2 border-r-2 border-[#E6A15C] absolute top-2 right-2 rounded-tr-lg" />
                <div className="w-12 h-12 border-b-2 border-l-2 border-[#E6A15C] absolute bottom-2 left-2 rounded-bl-lg" />
                <div className="w-12 h-12 border-b-2 border-r-2 border-[#E6A15C] absolute bottom-2 right-2 rounded-br-lg" />
              </div>
            </>
          )}

          {/* Flip camera button overlay when active */}
          {!capturedPreview && cameraActive && !cameraError && (
            <button
              type="button"
              onClick={toggleFacingMode}
              className="absolute top-3 right-3 min-h-[38px] px-3 rounded-full bg-black/60 hover:bg-black/80 backdrop-blur-xs text-white text-xs font-medium inline-flex items-center gap-1.5 border border-white/20 transition-colors"
              title="Cambiar entre cámara trasera y frontal"
            >
              <SwitchCamera className="w-4 h-4 text-[#E6A15C]" />
              <span>Girar</span>
            </button>
          )}
        </div>

        {/* Hidden native camera input */}
        <input
          ref={nativeInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleNativeCameraPick}
          className="hidden"
        />

        {/* Footer actions */}
        <div className="p-4 border-t border-white/10 bg-[#1F1B18] flex flex-col gap-2 shrink-0">
          {capturedPreview ? (
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleRetake}
                disabled={isProcessing}
                className="flex-1 min-h-[44px] px-4 rounded-xl border border-white/20 hover:bg-white/10 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Volver a sacar</span>
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmPhoto()}
                disabled={isProcessing}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#2E7D32] hover:bg-[#1B5E20] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-md transition-colors disabled:opacity-50"
              >
                {isProcessing ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>{isProcessing ? "Guardando..." : "Usar esta foto"}</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={() => nativeInputRef.current?.click()}
                className="w-full sm:w-auto min-h-[40px] px-3 rounded-xl border border-white/15 hover:bg-white/10 text-white/80 hover:text-white text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Smartphone className="w-3.5 h-3.5 text-[#E6A15C]" />
                <span>Cámara nativa del teléfono</span>
              </button>

              <button
                type="button"
                onClick={handleSnap}
                disabled={!cameraActive || !!cameraError}
                className="w-full sm:flex-1 min-h-[46px] px-5 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-lg disabled:opacity-40 transition-colors"
              >
                <Camera className="w-4 h-4 text-white" />
                <span>Capturar foto</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
