import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Camera,
  CameraOff,
  Check,
  Clock,
  FileText,
  Flashlight,
  Globe,
  ImagePlus,
  Layers,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  SwitchCamera,
  Trash2,
  Upload,
  Zap,
} from "lucide-react";
import type {
  BackgroundScanJob,
  ScannerCaptureMode,
  WineItem,
} from "../types/wine";
import { formatARS } from "../lib/storage";

interface JobStats {
  total: number;
  queued: number;
  scanning: number;
  enriching: number;
  confirmDuplicate?: number;
  confirmGlobal?: number;
  inProgress: number;
  scanPipelineCount: number;
  done: number;
  error: number;
}

interface CameraScannerProps {
  wines: WineItem[];
  captureMode: ScannerCaptureMode;
  onCaptureModeChange: (mode: ScannerCaptureMode) => void;
  rateLimitBanner: string | null;
  onClearRateLimitBanner: () => void;
  jobs: BackgroundScanJob[];
  jobStats: JobStats;
  onEnqueueCapture: (
    dataUrl: string,
    options?: {
      mimeType?: string;
      autoEnrich?: boolean;
      groupDuplicates?: boolean;
    }
  ) => string;
  onResolveDuplicateJob?: (
    jobId: string,
    decision: "add_new" | "merge_existing"
  ) => void;
  onReviewDuplicateJob?: (jobId: string) => void;
  onResolveGlobalJob?: (
    jobId: string,
    decision: "incorporate_with_price" | "incorporate_without_price" | "keep_scanned"
  ) => void;
  onReviewGlobalJob?: (jobId: string) => void;
  onRetryJob: (jobId: string) => void;
  onManualLoadJob?: (job: BackgroundScanJob) => void;
  onDismissJob: (jobId: string) => void;
  onClearFinishedJobs: () => void;
  onSelectWine: (wine: WineItem) => void;
  onGoToInventory: () => void;
  onOpenListImport?: () => void;
  aiQuota?: {
    usedScans: number;
    limit: number;
    remaining: number;
    isSuperAdmin?: boolean;
    monthKey?: string;
  } | null;
}

function downscaleCanvasToJpeg(
  source: HTMLVideoElement | HTMLImageElement,
  maxDim = 840,
  quality = 0.80
): string {
  const srcWidth =
    source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const srcHeight =
    source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;

  if (!srcWidth || !srcHeight) return "";

  const scale = Math.min(1, maxDim / Math.max(srcWidth, srcHeight));
  const width = Math.round(srcWidth * scale);
  const height = Math.round(srcHeight * scale);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.drawImage(source, 0, 0, width, height);
  return canvas.toDataURL("image/jpeg", quality);
}

function sampleFrameStats(
  video: HTMLVideoElement
): { luma: Uint8Array; contrastStd: number } | null {
  if (!video.videoWidth || !video.videoHeight) return null;
  const size = 24;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  const luma = new Uint8Array(size * size);
  let sum = 0;
  for (let i = 0; i < luma.length; i++) {
    const idx = i * 4;
    const val = Math.round(
      0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]
    );
    luma[i] = val;
    sum += val;
  }
  const mean = sum / luma.length;
  let sqDiff = 0;
  for (let i = 0; i < luma.length; i++) {
    const d = luma[i] - mean;
    sqDiff += d * d;
  }
  const contrastStd = Math.sqrt(sqDiff / luma.length);
  return { luma, contrastStd };
}

function computeSignatureDelta(a: Uint8Array, b: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum / a.length;
}

export default function CameraScanner({
  wines,
  captureMode,
  onCaptureModeChange,
  rateLimitBanner,
  onClearRateLimitBanner,
  jobs,
  jobStats,
  onEnqueueCapture,
  onResolveDuplicateJob,
  onReviewDuplicateJob,
  onResolveGlobalJob,
  onReviewGlobalJob,
  onRetryJob,
  onManualLoadJob,
  onDismissJob,
  onClearFinishedJobs,
  onSelectWine,
  onGoToInventory,
  onOpenListImport,
  aiQuota,
}: CameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");

  const [continuousActive, setContinuousActive] = useState(true);
  const [cadenceMs, setCadenceMs] = useState<number>(2000);
  const [autoEnrich, setAutoEnrich] = useState(true);
  const [groupDuplicates, setGroupDuplicates] = useState(true);
  const [showSettings, setShowSettings] = useState(false);

  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomRange, setZoomRange] = useState<{
    min: number;
    max: number;
    step: number;
  } | null>(null);
  const [zoomValue, setZoomValue] = useState<number>(1);

  const [flashPulse, setFlashPulse] = useState(false);
  const [sessionShotCount, setSessionShotCount] = useState(0);
  const [lastFeedback, setLastFeedback] = useState<string>(
    "Iniciando cámara..."
  );

  const lastCaptureSignatureRef = useRef<Uint8Array | null>(null);
  const prevPollSignatureRef = useRef<Uint8Array | null>(null);
  const lastCaptureTimeRef = useRef<number>(0);
  const scanPipelineCountRef = useRef(0);
  scanPipelineCountRef.current = jobStats.scanPipelineCount;

  const quotaExhausted = Boolean(
    aiQuota && !aiQuota.isSuperAdmin && aiQuota.remaining <= 0
  );
  const quotaPct =
    aiQuota && aiQuota.limit > 0
      ? Math.min(100, Math.round((aiQuota.usedScans / aiQuota.limit) * 100))
      : 0;
  const quotaNearLimit = Boolean(
    aiQuota && !aiQuota.isSuperAdmin && !quotaExhausted && quotaPct >= 85
  );

  useEffect(() => {
    if (quotaExhausted && continuousActive) {
      setContinuousActive(false);
    }
  }, [continuousActive, quotaExhausted]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setTorchOn(false);
    setTorchSupported(false);
    setZoomRange(null);
  }, []);

  const refreshDeviceList = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const vids = all.filter((d) => d.kind === "videoinput");
      setVideoDevices(vids);
    } catch {
      // Ignore enumeration failure
    }
  }, []);

  const startCamera = useCallback(
    async (explicitDeviceId?: string) => {
      setCameraError(null);
      setCameraStarting(true);

      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraStarting(false);
        setCameraError(
          "Este navegador no habilitó el acceso a la cámara (revisá HTTPS o permisos). Podés subir fotos directamente."
        );
        return;
      }

      try {
        stopCamera();

        const primaryConstraints: MediaStreamConstraints = {
          video: explicitDeviceId
            ? {
                deviceId: { exact: explicitDeviceId },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              }
            : {
                facingMode: { ideal: "environment" },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
          audio: false,
        };

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia(primaryConstraints);
        } catch (firstErr) {
          if (
            firstErr instanceof DOMException &&
            firstErr.name === "NotAllowedError"
          ) {
            throw firstErr;
          }
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.muted = true;
          video.playsInline = true;
          video.autoplay = true;
          video.srcObject = stream;

          await new Promise<void>((resolve) => {
            if (video.readyState >= 1 && video.videoWidth > 0) {
              resolve();
              return;
            }
            const onReady = () => {
              video.removeEventListener("loadedmetadata", onReady);
              resolve();
            };
            video.addEventListener("loadedmetadata", onReady);
            setTimeout(resolve, 1200);
          });

          try {
            await video.play();
          } catch {
            // Autoplay might settle right after user interaction
          }
        }

        const track = stream.getVideoTracks()[0];
        if (track) {
          const settings = track.getSettings();
          if (settings.deviceId) {
            setSelectedDeviceId(settings.deviceId);
          }
          if (typeof track.getCapabilities === "function") {
            const caps = track.getCapabilities() as MediaTrackCapabilities & {
              torch?: boolean;
              zoom?: { min: number; max: number; step: number };
            };
            setTorchSupported(Boolean(caps.torch));
            if (caps.zoom && caps.zoom.max > caps.zoom.min) {
              setZoomRange({
                min: caps.zoom.min,
                max: caps.zoom.max,
                step: caps.zoom.step || 0.1,
              });
              setZoomValue(caps.zoom.min);
            }
          }
        }

        await refreshDeviceList();
        setCameraActive(true);
        setCameraStarting(false);
        setLastFeedback(
          captureMode === "photo_batch"
            ? "Cámara lista. Sacá foto por foto; el sistema guarda y busca precios en segundo plano."
            : "Cámara lista. Pasá las botellas para escanear automáticamente."
        );
      } catch (err) {
        setCameraStarting(false);
        setCameraActive(false);
        if (err instanceof DOMException && err.name === "NotAllowedError") {
          setCameraError(
            "Permiso de cámara bloqueado. Habilitá el acceso a la cámara en tu navegador o usá Subir fotos."
          );
        } else if (
          err instanceof DOMException &&
          (err.name === "NotFoundError" || err.name === "DevicesNotFoundError")
        ) {
          setCameraError(
            "No se detectó ninguna cámara disponible en este dispositivo. Podés subir fotos de las etiquetas."
          );
        } else {
          setCameraError(
            "No se pudo abrir la cámara (puede estar en uso por otra app). Reintentá o subí fotos desde tu galería."
          );
        }
      }
    },
    [captureMode, refreshDeviceList, stopCamera]
  );

  useEffect(() => {
    void startCamera();
    return () => {
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSwitchCamera = () => {
    if (videoDevices.length < 2) return;
    const currentIdx = videoDevices.findIndex((d) => d.deviceId === selectedDeviceId);
    const nextIdx = (currentIdx + 1) % videoDevices.length;
    void startCamera(videoDevices[nextIdx].deviceId);
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleZoomChange = async (value: number) => {
    setZoomValue(value);
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({
        advanced: [{ zoom: value } as MediaTrackConstraintSet],
      });
    } catch {
      // Ignore unsupported zoom constraint errors
    }
  };

  const handleManualCapture = useCallback(() => {
    if (quotaExhausted) {
      setLastFeedback(
        `Alcanzaste el cupo mensual de ${aiQuota?.limit ?? 0} escaneos IA. Podés usar carga manual, lector de código de barras o importar Excel/CSV.`
      );
      return;
    }
    const video = videoRef.current;
    if (!video || !cameraActive || video.videoWidth === 0) {
      setLastFeedback(
        "La cámara todavía se está preparando. Probá de nuevo o subí una foto."
      );
      return;
    }

    if (video.paused) {
      void video.play().catch(() => {});
    }

    const dataUrl = downscaleCanvasToJpeg(video, 1120, 0.82);
    if (!dataUrl) {
      setLastFeedback("No se pudo capturar el cuadro de video.");
      return;
    }

    const stats = sampleFrameStats(video);
    if (stats) lastCaptureSignatureRef.current = stats.luma;
    lastCaptureTimeRef.current = Date.now();
    onClearRateLimitBanner();

    setFlashPulse(true);
    setTimeout(() => setFlashPulse(false), 160);

    onEnqueueCapture(dataUrl, {
      mimeType: "image/jpeg",
      autoEnrich,
      groupDuplicates,
    });

    setSessionShotCount((c) => {
      const next = c + 1;
      setLastFeedback(
        captureMode === "photo_batch"
          ? `Foto #${next} capturada. Seguí sacando o pasá al listado cuando quieras.`
          : "Etiqueta enviada a lectura en segundo plano..."
      );
      return next;
    });
  }, [
    aiQuota?.limit,
    autoEnrich,
    cameraActive,
    captureMode,
    groupDuplicates,
    onClearRateLimitBanner,
    onEnqueueCapture,
    quotaExhausted,
  ]);

  // Desktop keyboard shortcut: Spacebar snaps a photo quickly in photo_batch mode
  useEffect(() => {
    if (captureMode !== "photo_batch" || !cameraActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") {
        return;
      }
      e.preventDefault();
      handleManualCapture();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cameraActive, captureMode, handleManualCapture]);

  // Continuous fast auto-scan loop (active only in "continuous" mode)
  useEffect(() => {
    if (captureMode !== "continuous" || !cameraActive || !continuousActive || quotaExhausted) {
      return;
    }

    const interval = setInterval(() => {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0 || video.readyState < 2) return;
      if (scanPipelineCountRef.current >= 2) return;

      const now = Date.now();
      if (now - lastCaptureTimeRef.current < cadenceMs) return;

      const stats = sampleFrameStats(video);
      if (!stats) return;

      if (stats.contrastStd < 10) return;

      const prevPoll = prevPollSignatureRef.current;
      prevPollSignatureRef.current = stats.luma;

      if (prevPoll) {
        const motionDelta = computeSignatureDelta(stats.luma, prevPoll);
        if (motionDelta > 22) return;
      }

      if (lastCaptureSignatureRef.current) {
        const sceneChange = computeSignatureDelta(
          stats.luma,
          lastCaptureSignatureRef.current
        );
        if (sceneChange < 4 && now - lastCaptureTimeRef.current < 6000) {
          return;
        }
      }

      const dataUrl = downscaleCanvasToJpeg(video, 960, 0.80);
      if (!dataUrl) return;

      lastCaptureSignatureRef.current = stats.luma;
      lastCaptureTimeRef.current = now;
      setFlashPulse(true);
      setTimeout(() => setFlashPulse(false), 140);

      onEnqueueCapture(dataUrl, {
        mimeType: "image/jpeg",
        autoEnrich,
        groupDuplicates,
      });
    }, 400);

    return () => clearInterval(interval);
  }, [
    autoEnrich,
    cadenceMs,
    cameraActive,
    captureMode,
    continuousActive,
    groupDuplicates,
    onEnqueueCapture,
    quotaExhausted,
  ]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    if (quotaExhausted) {
      setLastFeedback(
        `Alcanzaste el cupo mensual de ${aiQuota?.limit ?? 0} escaneos IA. Podés usar carga manual, lector de código de barras o importar Excel/CSV.`
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (nativeCameraInputRef.current) nativeCameraInputRef.current.value = "";
      return;
    }

    onClearRateLimitBanner();
    let queued = 0;

    for (const file of files) {
      await new Promise<void>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const compressed = downscaleCanvasToJpeg(img, 1120, 0.82);
            if (compressed) {
              onEnqueueCapture(compressed, {
                mimeType: "image/jpeg",
                autoEnrich,
                groupDuplicates,
              });
              queued += 1;
            }
            resolve();
          };
          img.onerror = () => resolve();
          img.src = String(reader.result || "");
        };
        reader.onerror = () => resolve();
        reader.readAsDataURL(file);
      });
    }

    if (queued > 0) {
      setSessionShotCount((c) => c + queued);
      setLastFeedback(
        `${queued} foto${queued > 1 ? "s" : ""} agregada${queued > 1 ? "s" : ""} a la cola en segundo plano.`
      );
    } else {
      setLastFeedback(
        "No se pudo leer la imagen seleccionada (probá con JPG, PNG o WEBP)."
      );
    }

    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const isContinuousRunning = captureMode === "continuous" && continuousActive;

  return (
    <div className="flex flex-col gap-4">
      {/* Capture Mode Switcher + Quick Jump to Inventory */}
      <div className="bg-white border border-[#E6DFD5] rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Modo de cámara"
          className="grid grid-cols-2 gap-1 p-1 bg-[#F2EEE8] rounded-xl w-full sm:w-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={captureMode === "photo_batch"}
            onClick={() => {
              onClearRateLimitBanner();
              onCaptureModeChange("photo_batch");
              setLastFeedback(
                "Modo foto x foto activo. Sacá todas las fotos que necesites; se guardan en segundo plano."
              );
            }}
            className={`min-h-[44px] px-3.5 rounded-lg text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors ${
              captureMode === "photo_batch"
                ? "bg-white text-[#171412] shadow-sm"
                : "text-[#6E655F] hover:text-[#171412]"
            }`}
          >
            <Layers className="w-4 h-4 text-[#7A1C2E] shrink-0" />
            <span>Foto x foto</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={captureMode === "continuous"}
            onClick={() => {
              onClearRateLimitBanner();
              onCaptureModeChange("continuous");
              setContinuousActive(true);
              setLastFeedback(
                "Búsqueda constante activa. Pasá las botellas frente a la cámara."
              );
            }}
            className={`min-h-[44px] px-3.5 rounded-lg text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors ${
              captureMode === "continuous"
                ? "bg-white text-[#171412] shadow-sm"
                : "text-[#6E655F] hover:text-[#171412]"
            }`}
          >
            <Zap className="w-4 h-4 text-[#7A1C2E] shrink-0" />
            <span>Búsqueda constante</span>
          </button>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-3 px-1">
          <div className="text-xs text-[#6E655F] tabular-nums">
            {jobStats.inProgress > 0 ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-[#171412]">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#7A1C2E]" />
                {jobStats.inProgress} en segundo plano
              </span>
            ) : (
              <span>
                {captureMode === "photo_batch"
                  ? "Captura rápida sin esperas"
                  : "Escaneo automático continuo"}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onGoToInventory}
            className="min-h-[44px] px-4 rounded-xl bg-[#171412] hover:bg-[#2E2926] text-white text-xs sm:text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
          >
            <span className="tabular-nums">Ver listado ({wines.length})</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {aiQuota && !aiQuota.isSuperAdmin && (
        <div
          className={`rounded-xl border px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
            quotaExhausted
              ? "bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]"
              : quotaNearLimit
                ? "bg-[#FFFBEB] border-[#FCD34D] text-[#92400E]"
                : "bg-white border-[#E6DFD5] text-[#171412]"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 shrink-0" />
            <span className="leading-snug">
              {quotaExhausted
                ? `Cupo mensual de escaneos IA agotado (${aiQuota.usedScans}/${aiQuota.limit}). Podés seguir cargando por código de barras, Carga Manual o importación Excel/CSV.`
                : `Escaneos IA este mes: ${aiQuota.usedScans} / ${aiQuota.limit} · Quedan ${aiQuota.remaining} disponibles`}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0 sm:w-40">
            <div className="flex-1 h-2 rounded-full bg-black/10 overflow-hidden">
              <div
                className={`h-full transition-all ${
                  quotaExhausted
                    ? "bg-[#B91C1C]"
                    : quotaNearLimit
                      ? "bg-[#D97706]"
                      : "bg-[#1E6B43]"
                }`}
                style={{ width: `${quotaPct}%` }}
              />
            </div>
            <span className="font-mono font-semibold tabular-nums text-[11px]">
              {quotaPct}%
            </span>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Main Camera Viewfinder */}
        <div className="lg:col-span-8 flex flex-col gap-3">
          <div className="relative w-full overflow-hidden rounded-2xl bg-[#171412] border border-[#E6DFD5] aspect-[3/4] sm:aspect-[16/10] max-h-[68vh]">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={cameraError ? "hidden" : "w-full h-full object-cover"}
            />

            {cameraStarting && !cameraError && !cameraActive && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-[#FAF8F5] bg-[#171412]">
                <RefreshCw className="w-8 h-8 animate-spin text-[#C8B9AA] mb-3" />
                <p className="text-sm font-medium">Activando cámara...</p>
              </div>
            )}

            {cameraError ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-[#FAF8F5]">
                <CameraOff className="w-10 h-10 text-[#C8B9AA] mb-3" />
                <p className="text-base font-medium max-w-md mb-2">{cameraError}</p>
                <p className="text-xs text-[#C8B9AA] max-w-md mb-5">
                  También podés subir una o varias fotos de etiquetas desde tu galería para procesarlas en segundo plano.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => void startCamera()}
                    className="min-h-[44px] px-4 py-2 rounded-lg bg-[#7A1C2E] text-white text-sm font-medium hover:bg-[#9E2A3F] transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                  >
                    <RefreshCw className="w-4 h-4" />
                    Reintentar cámara
                  </button>
                  <button
                    type="button"
                    onClick={() => nativeCameraInputRef.current?.click()}
                    className="min-h-[44px] px-4 py-2 rounded-lg bg-[#1E6B43] text-white text-sm font-medium hover:bg-[#185937] transition-colors inline-flex items-center gap-2 whitespace-nowrap shadow-sm"
                  >
                    <Camera className="w-4 h-4" />
                    Cámara del teléfono
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] px-4 py-2 rounded-lg bg-white/10 text-white text-sm font-medium hover:bg-white/20 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                  >
                    <Upload className="w-4 h-4" />
                    Subir fotos
                  </button>
                  {onOpenListImport && (
                    <button
                      type="button"
                      onClick={onOpenListImport}
                      className="min-h-[44px] px-4 py-2 rounded-lg bg-white/10 text-white text-sm font-medium hover:bg-white/20 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      <FileText className="w-4 h-4" />
                      Importar lista (PDF / Img)
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                {flashPulse && (
                  <div className="absolute inset-0 bg-white/35 pointer-events-none transition-opacity duration-150" />
                )}

                {/* Label framing guide */}
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center p-6 sm:p-10">
                  <div className="relative w-full max-w-[300px] sm:max-w-[340px] aspect-[3/4] max-h-[82%] rounded-xl border border-white/45 shadow-[0_0_0_9999px_rgba(12,10,9,0.34)] overflow-hidden">
                    <div className="absolute top-0 left-0 w-5 h-5 border-t-2 border-l-2 border-white rounded-tl-md" />
                    <div className="absolute top-0 right-0 w-5 h-5 border-t-2 border-r-2 border-white rounded-tr-md" />
                    <div className="absolute bottom-0 left-0 w-5 h-5 border-b-2 border-l-2 border-white rounded-bl-md" />
                    <div className="absolute bottom-0 right-0 w-5 h-5 border-b-2 border-r-2 border-white rounded-br-md" />
                    {isContinuousRunning && cameraActive && (
                      <div className="scan-beam absolute inset-x-3 top-0 h-0.5 bg-gradient-to-r from-transparent via-[#F59E0B] to-transparent" />
                    )}
                  </div>
                </div>

                {/* Top Camera Controls Overlay */}
                <div className="absolute top-3 inset-x-3 flex items-center justify-between gap-2">
                  <div className="bg-black/65 backdrop-blur-md text-white text-xs px-3 py-1.5 rounded-lg flex items-center gap-2">
                    {jobStats.inProgress > 0 ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#F59E0B]" />
                        <span className="tabular-nums">
                          Procesando {jobStats.inProgress} en 2° plano
                        </span>
                      </>
                    ) : captureMode === "photo_batch" ? (
                      <span className="tabular-nums">
                        Foto x foto{sessionShotCount > 0 ? ` · ${sessionShotCount} tomadas` : ""}
                      </span>
                    ) : (
                      <span>
                        {continuousActive
                          ? "Búsqueda constante activa"
                          : "Búsqueda constante pausada"}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {videoDevices.length > 1 && (
                      <button
                        type="button"
                        onClick={handleSwitchCamera}
                        aria-label="Cambiar cámara"
                        className="min-h-[44px] min-w-[44px] rounded-lg bg-black/65 text-white hover:bg-black/80 backdrop-blur-md flex items-center justify-center transition-colors"
                      >
                        <SwitchCamera className="w-4 h-4" />
                      </button>
                    )}
                    {torchSupported && (
                      <button
                        type="button"
                        onClick={toggleTorch}
                        aria-label="Alternar linterna"
                        className={`min-h-[44px] min-w-[44px] rounded-lg backdrop-blur-md flex items-center justify-center transition-colors ${
                          torchOn
                            ? "bg-[#F59E0B] text-[#171412]"
                            : "bg-black/65 text-white hover:bg-black/80"
                        }`}
                      >
                        <Flashlight className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowSettings((v) => !v)}
                      aria-label="Ajustes de escaneo"
                      className={`min-h-[44px] min-w-[44px] rounded-lg backdrop-blur-md flex items-center justify-center transition-colors ${
                        showSettings
                          ? "bg-[#7A1C2E] text-white"
                          : "bg-black/65 text-white hover:bg-black/80"
                      }`}
                    >
                      <SlidersHorizontal className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Bottom Camera Action Bar */}
                <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-3 sm:p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[44px] px-3 py-2 rounded-lg bg-white/15 hover:bg-white/25 backdrop-blur-md text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ImagePlus className="w-4 h-4" />
                      <span className="hidden sm:inline">Subir foto</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => nativeCameraInputRef.current?.click()}
                      title="Abrir cámara del teléfono directamente"
                      className="min-h-[44px] px-3 py-2 rounded-lg bg-white/15 hover:bg-white/25 backdrop-blur-md text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Smartphone className="w-4 h-4" />
                      <span className="hidden sm:inline">Cámara móvil</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleManualCapture}
                    aria-label={
                      captureMode === "photo_batch"
                        ? "Sacar foto de etiqueta"
                        : "Capturar etiqueta ahora"
                    }
                    className="w-16 h-16 rounded-full border-4 border-white bg-[#7A1C2E] hover:bg-[#9E2A3F] active:scale-95 transition-transform flex items-center justify-center shadow-lg shrink-0"
                  >
                    <Camera className="w-6 h-6 text-white" />
                  </button>

                  {captureMode === "photo_batch" ? (
                    <button
                      type="button"
                      onClick={onGoToInventory}
                      className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#1E6B43] hover:bg-[#185937] backdrop-blur-md text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <span className="tabular-nums">Ver listado ({wines.length})</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        onClearRateLimitBanner();
                        setContinuousActive((v) => !v);
                      }}
                      className={`min-h-[44px] px-3 py-2 rounded-lg backdrop-blur-md text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                        continuousActive
                          ? "bg-[#1E6B43] text-white hover:bg-[#185937]"
                          : "bg-white/15 text-white hover:bg-white/25"
                      }`}
                    >
                      {continuousActive ? (
                        <Pause className="w-4 h-4" />
                      ) : (
                        <Play className="w-4 h-4" />
                      )}
                      <span>{continuousActive ? "Pausar auto" : "Reanudar"}</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Hidden batch file input */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handleFileUpload}
            className="hidden"
          />

          {/* Hidden native mobile camera direct capture */}
          <input
            ref={nativeCameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleFileUpload}
            className="hidden"
          />

          {/* Clear Error / Rate-limit Alert */}
          {rateLimitBanner && (
            <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-xl p-3.5 flex items-start gap-2.5 text-xs leading-relaxed">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{rateLimitBanner}</span>
            </div>
          )}

          {/* Zoom + Scanner Options Bar */}
          <div className="bg-white border border-[#E6DFD5] rounded-xl p-3.5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E655F]">
              <span className="font-medium text-[#171412]">{lastFeedback}</span>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                {onOpenListImport && (
                  <button
                    type="button"
                    onClick={onOpenListImport}
                    className="text-[#171412] font-medium hover:text-[#7A1C2E] inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#7A1C2E]" />
                    <span>Importar lista PDF / Imagen</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-[#7A1C2E] font-medium hover:underline whitespace-nowrap"
                >
                  + Subir desde galería
                </button>
              </div>
            </div>

            {zoomRange && cameraActive && (
              <div className="flex items-center gap-3 pt-1 border-t border-[#F2EEE8]">
                <span className="text-xs text-[#6E655F] whitespace-nowrap">Zoom</span>
                <input
                  type="range"
                  min={zoomRange.min}
                  max={Math.min(zoomRange.max, 4)}
                  step={zoomRange.step}
                  value={zoomValue}
                  onChange={(e) => handleZoomChange(Number(e.target.value))}
                  className="flex-1 accent-[#7A1C2E]"
                />
                <span className="text-xs font-mono tabular-nums text-[#171412] w-10 text-right">
                  {zoomValue.toFixed(1)}x
                </span>
              </div>
            )}

            {showSettings && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[#F2EEE8]">
                <label className="flex flex-col gap-1 text-xs text-[#6E655F]">
                  <span className="font-medium text-[#171412]">
                    Velocidad (modo constante)
                  </span>
                  <select
                    value={cadenceMs}
                    onChange={(e) => setCadenceMs(Number(e.target.value))}
                    className="min-h-[40px] rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] px-2.5 text-xs text-[#171412]"
                  >
                    <option value={1400}>Turbo (cada 1.4s)</option>
                    <option value={2000}>Rápido (cada 2.0s)</option>
                    <option value={3200}>Estable (cada 3.2s)</option>
                  </select>
                </label>

                <label className="flex items-center gap-2.5 text-xs text-[#171412] cursor-pointer min-h-[40px]">
                  <input
                    type="checkbox"
                    checked={autoEnrich}
                    onChange={(e) => setAutoEnrich(e.target.checked)}
                    className="w-4 h-4 accent-[#7A1C2E]"
                  />
                  <span>Autocompletar precios y fotos de referencia</span>
                </label>

                <label className="flex items-center gap-2.5 text-xs text-[#171412] cursor-pointer min-h-[40px]">
                  <input
                    type="checkbox"
                    checked={groupDuplicates}
                    onChange={(e) => setGroupDuplicates(e.target.checked)}
                    className="w-4 h-4 accent-[#7A1C2E]"
                  />
                  <span>Agrupar etiquetas repetidas (+1 cantidad)</span>
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Right Rail: Background Processing Queue & Recent Captures */}
        <div className="lg:col-span-4 bg-white border border-[#E6DFD5] rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-[#F2EEE8]">
            <div>
              <h2 className="text-xl font-semibold text-[#171412]">
                Cola y lecturas
              </h2>
              <p className="text-xs text-[#6E655F] tabular-nums mt-0.5">
                {(jobStats.confirmDuplicate ?? 0) > 0
                  ? `${jobStats.confirmDuplicate} pendiente${
                      jobStats.confirmDuplicate === 1 ? "" : "s"
                    } de confirmar · ${wines.length} en listado`
                  : jobStats.inProgress > 0
                    ? `${jobStats.inProgress} procesando · ${wines.length} en listado`
                    : `${wines.length} etiqueta${wines.length === 1 ? "" : "s"} en listado`}
              </p>
            </div>
            {(jobStats.done > 0 || jobStats.error > 0) && (
              <button
                type="button"
                onClick={onClearFinishedJobs}
                className="text-xs font-medium text-[#6E655F] hover:text-[#171412] py-1 px-2 rounded-lg hover:bg-[#FAF8F5] transition-colors whitespace-nowrap"
              >
                Limpiar
              </button>
            )}
          </div>

          {jobs.length === 0 ? (
            <div className="py-7 text-center text-xs text-[#6E655F] flex flex-col items-center gap-2">
              <p className="max-w-[250px] leading-relaxed">
                {captureMode === "photo_batch"
                  ? "Sacá foto tras foto con el botón rojo. Cada captura se guarda, se lee y busca precio en segundo plano sin frenarte."
                  : "Pasá las etiquetas frente a la cámara para leerlas en continuo, o cambiá a Foto x foto para capturar a tu ritmo."}
              </p>
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-[#F2EEE8] max-h-[380px] overflow-y-auto pr-0.5">
              {jobs.slice(0, 14).map((job) => {
                const fullWine = job.wineId
                  ? wines.find((w) => w.id === job.wineId)
                  : undefined;

                const statusLabel =
                  job.status === "queued"
                    ? "En cola..."
                    : job.status === "scanning"
                      ? "Leyendo etiqueta..."
                      : job.status === "enriching"
                        ? "Buscando precio..."
                        : job.status === "confirm_duplicate"
                          ? "¿Mismo producto o distinto? Tocá para decidir"
                          : job.status === "confirm_global"
                            ? "Encontrado en Base Global · Tocá para incorporar"
                            : job.status === "error"
                              ? job.errorMessage || "No se pudo leer"
                              : job.wasMerged
                                ? "Sumado (+1 cant.)"
                                : "Guardado";

                if (job.status === "confirm_global") {
                  return (
                    <div
                      key={job.id}
                      className="py-2.5 px-2 my-1 rounded-xl bg-[#F4F9F6] border border-[#2E7D32]/35 flex flex-col gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => onReviewGlobalJob?.(job.id)}
                        className="flex items-center gap-3 min-w-0 text-left w-full"
                      >
                        <img
                          src={job.globalPrompt?.globalProduct.imageDataUrl || job.imageDataUrl}
                          alt={job.title || "Foto capturada"}
                          className="w-12 h-12 rounded-lg object-cover border border-[#2E7D32]/30 shrink-0 bg-white"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <Globe className="w-3.5 h-3.5 text-[#1E6B43] shrink-0" />
                            <p className="text-sm font-semibold text-[#171412] truncate">
                              {job.title || "Encontrado en Base Global"}
                            </p>
                          </div>
                          <p className="text-xs text-[#1E6B43] truncate">
                            {job.subtitle ? `${job.subtitle} · ` : ""}
                            Ficha oficial disponible
                          </p>
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {onResolveGlobalJob && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                onResolveGlobalJob(job.id, "incorporate_with_price")
                              }
                              className="min-h-[34px] px-2.5 rounded-lg bg-[#1E6B43] text-white text-[11px] font-semibold hover:bg-[#185937] transition-colors whitespace-nowrap"
                            >
                              Incorporar
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onResolveGlobalJob(job.id, "keep_scanned")
                              }
                              className="min-h-[34px] px-2.5 rounded-lg bg-[#171412] text-white text-[11px] font-semibold hover:bg-[#2E2926] transition-colors whitespace-nowrap"
                            >
                              Mi escaneo
                            </button>
                          </>
                        )}
                        {onReviewGlobalJob && (
                          <button
                            type="button"
                            onClick={() => onReviewGlobalJob(job.id)}
                            className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[#171412] text-[11px] font-medium hover:bg-[#FAF8F5] whitespace-nowrap"
                          >
                            Ver ficha
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDismissJob(job.id)}
                          aria-label="Descartar foto"
                          className="min-h-[34px] min-w-[34px] ml-auto rounded-lg border border-[#E6DFD5] bg-white text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                }

                if (job.status === "confirm_duplicate") {
                  return (
                    <div
                      key={job.id}
                      className="py-2.5 px-2 my-1 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/45 flex flex-col gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => onReviewDuplicateJob?.(job.id)}
                        className="flex items-center gap-3 min-w-0 text-left w-full"
                      >
                        <img
                          src={job.imageDataUrl}
                          alt={job.title || "Foto capturada"}
                          className="w-12 h-12 rounded-lg object-cover border border-[#F59E0B]/40 shrink-0 bg-white"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
                            <p className="text-sm font-semibold text-[#171412] truncate">
                              {job.title || "Etiqueta por confirmar"}
                            </p>
                          </div>
                          <p className="text-xs text-[#92400E] truncate">
                            {job.subtitle ? `${job.subtitle} · ` : ""}
                            {statusLabel}
                          </p>
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {onResolveDuplicateJob && (
                          <>
                            <button
                              type="button"
                              onClick={() => onResolveDuplicateJob(job.id, "add_new")}
                              className="min-h-[34px] px-2.5 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-semibold hover:bg-[#9E2A3F] transition-colors whitespace-nowrap"
                            >
                              Agregar aparte
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onResolveDuplicateJob(job.id, "merge_existing")
                              }
                              className="min-h-[34px] px-2.5 rounded-lg bg-[#171412] text-white text-[11px] font-semibold hover:bg-[#2E2926] transition-colors whitespace-nowrap"
                            >
                              Sumar +1
                            </button>
                          </>
                        )}
                        {onReviewDuplicateJob && (
                          <button
                            type="button"
                            onClick={() => onReviewDuplicateJob(job.id)}
                            className="min-h-[34px] px-2.5 rounded-lg border border-[#E6DFD5] bg-white text-[#171412] text-[11px] font-medium hover:bg-[#FAF8F5] whitespace-nowrap"
                          >
                            Comparar
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDismissJob(job.id)}
                          aria-label="Descartar foto"
                          className="min-h-[34px] min-w-[34px] ml-auto rounded-lg border border-[#E6DFD5] bg-white text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={job.id}
                    className="py-2.5 flex items-center gap-3 px-1"
                  >
                    <button
                      type="button"
                      disabled={!fullWine && !(job.status === "error" && onManualLoadJob)}
                      onClick={() => {
                        if (fullWine) {
                          onSelectWine(fullWine);
                        } else if (job.status === "error" && onManualLoadJob) {
                          onManualLoadJob(job);
                        }
                      }}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left rounded-lg hover:bg-[#FAF8F5] p-1 -m-1 transition-colors disabled:hover:bg-transparent disabled:cursor-default"
                    >
                      <img
                        src={job.imageDataUrl}
                        alt={job.title || "Foto capturada"}
                        className="w-12 h-12 rounded-lg object-cover border border-[#E6DFD5] shrink-0 bg-[#F2EEE8]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {job.status === "queued" && (
                            <Clock className="w-3.5 h-3.5 text-[#6E655F] shrink-0" />
                          )}
                          {(job.status === "scanning" ||
                            job.status === "enriching") && (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#7A1C2E] shrink-0" />
                          )}
                          {job.status === "done" && (
                            <Check className="w-3.5 h-3.5 text-[#1E6B43] shrink-0" />
                          )}
                          {job.status === "error" && (
                            <AlertCircle className="w-3.5 h-3.5 text-[#B91C1C] shrink-0" />
                          )}
                          <p className="text-sm font-semibold text-[#171412] truncate">
                            {job.title || "Foto capturada"}
                          </p>
                        </div>

                        <p
                          className={`text-xs truncate ${
                            job.status === "error"
                              ? "text-[#B91C1C]"
                              : "text-[#6E655F]"
                          }`}
                        >
                          {job.subtitle
                            ? `${job.subtitle} · ${statusLabel}`
                            : statusLabel}
                        </p>
                      </div>
                    </button>

                    {job.status === "error" ? (
                      <div className="flex items-center gap-1 shrink-0">
                        {onManualLoadJob && (
                          <button
                            type="button"
                            onClick={() => onManualLoadJob(job)}
                            title="Cargar producto manualmente manteniendo esta foto"
                            className="min-h-[36px] px-2.5 rounded-lg bg-[#7A1C2E] text-white text-[11px] font-semibold hover:bg-[#9E2A3F] inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Cargar</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onRetryJob(job.id)}
                          aria-label="Reintentar lectura"
                          className="min-h-[36px] min-w-[36px] rounded-lg border border-[#E6DFD5] text-[#171412] hover:bg-[#FAF8F5] flex items-center justify-center"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDismissJob(job.id)}
                          aria-label="Descartar foto"
                          className="min-h-[36px] min-w-[36px] rounded-lg border border-[#E6DFD5] text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="text-right shrink-0">
                        <p className="text-xs font-mono font-semibold tabular-nums text-[#171412]">
                          {job.status === "enriching" && job.price === null
                            ? "Buscando..."
                            : job.price !== undefined
                              ? formatARS(job.price)
                              : "—"}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Go to Inventory CTA */}
          <div className="pt-2 border-t border-[#F2EEE8] flex flex-col gap-1.5">
            <button
              type="button"
              onClick={onGoToInventory}
              className="w-full min-h-[44px] px-4 rounded-xl bg-[#7A1C2E] hover:bg-[#9E2A3F] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <span className="tabular-nums">
                Pasar al listado ({wines.length})
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
            {jobStats.inProgress > 0 && (
              <p className="text-[11px] text-center text-[#6E655F]">
                Las {jobStats.inProgress} foto{jobStats.inProgress > 1 ? "s" : ""} en curso seguirán procesándose en segundo plano al cambiar al listado.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
