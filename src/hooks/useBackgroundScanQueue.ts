import { useCallback, useMemo, useRef, useState } from "react";
import type {
  BackgroundScanJob,
  GlobalCatalogPromptInfo,
  ScanApiResponse,
  WineCategory,
  WineItem,
} from "../types/wine";
import { authFetch } from "../lib/authFetch";
import { fetchProxiedImageAsDataUrl, findDuplicateCandidate } from "../lib/storage";
import {
  findBestGlobalMatchForWine,
  findStrictInventoryDuplicate,
} from "../lib/globalCatalog";
import {
  attachCachedImageToEnrichCache,
  fetchEnrichWithCache,
  findEnrichedMatchInInventory,
  getCachedScanByImage,
  saveScanToCache,
} from "../lib/enrichCache";

const MAX_CONCURRENT_SCANS = 2;
const MAX_KEPT_JOBS = 40;
const NON_RETRYABLE_AI_CODES = new Set([
  "QUOTA_EXCEEDED_MONTHLY",
  "TENANT_INACTIVE",
  "TENANT_EXPIRED",
  "FEATURE_DISABLED",
  "MODULE_DISABLED",
  "EMPLOYEE_PAUSED",
  "PERMISSION_DENIED",
]);

interface QueuedTask {
  jobId: string;
  dataUrl: string;
  mimeType: string;
  autoEnrich: boolean;
  groupDuplicates: boolean;
}

interface UseBackgroundScanQueueOptions {
  getWines: () => WineItem[];
  disableGlobalCatalog?: boolean;
  onWineScanned: (
    wine: WineItem,
    mergeIfExists: boolean
  ) => { id: string; merged: boolean; wine?: WineItem; persisted?: Promise<boolean> };
  onMergeIntoExisting?: (
    existingWineId: string,
    incoming: WineItem
  ) => { id: string; merged: boolean; wine?: WineItem; persisted?: Promise<boolean> };
  onUpdateWineById: (
    id: string,
    updater: (latest: WineItem) => WineItem
  ) => WineItem | null;
  onRateLimit?: () => void;
  onQuotaOrAccessBlock?: (message: string, code?: string) => void;
}

export function useBackgroundScanQueue({
  getWines,
  disableGlobalCatalog = false,
  onWineScanned,
  onMergeIntoExisting,
  onUpdateWineById,
  onRateLimit,
  onQuotaOrAccessBlock,
}: UseBackgroundScanQueueOptions) {
  const [jobs, setJobs] = useState<BackgroundScanJob[]>([]);
  const jobsRef = useRef<BackgroundScanJob[]>([]);
  jobsRef.current = jobs;

  const pendingTasksRef = useRef<QueuedTask[]>([]);
  const activeWorkersRef = useRef(0);
  const rateLimitCooldownUntilRef = useRef<number>(0);
  const resolvingJobIdsRef = useRef<Set<string>>(new Set());
  const taskParamsMapRef = useRef<
    Map<string, { autoEnrich: boolean; groupDuplicates: boolean }>
  >(new Map());

  const updateJob = useCallback(
    (jobId: string, patch: Partial<BackgroundScanJob>) => {
      setJobs((prev) =>
        prev.map((job) => (job.id === jobId ? { ...job, ...patch } : job))
      );
    },
    []
  );

  const enrichWineInBackground = useCallback(
    async (
      jobId: string,
      savedId: string,
      baseItem: WineItem,
      persistedPromise?: Promise<boolean>
    ) => {
      try {
        const persistedOk = persistedPromise ? await persistedPromise : true;
        if (!persistedOk) {
          updateJob(jobId, {
            status: "error",
            errorMessage:
              "Se leyó la etiqueta, pero no se pudo guardar en la base de datos. Reintentá.",
          });
          return;
        }

        const query = [baseItem.bodega, baseItem.nombre, baseItem.varietal]
          .filter(Boolean)
          .join(" ")
          .trim();

        if (!query) {
          updateJob(jobId, { status: "done" });
          return;
        }

        // 1. Check if another identical wine in local inventory already has store metadata/price
        const localInventoryMatch = findEnrichedMatchInInventory(
          baseItem,
          getWines().filter((w) => w.id !== savedId)
        );
        if (localInventoryMatch) {
          const updatedLocal = onUpdateWineById(savedId, (latest) => ({
            ...latest,
            bodega: latest.bodega || localInventoryMatch.bodega || "",
            varietal: latest.varietal || localInventoryMatch.varietal || "",
            cosecha: latest.cosecha || localInventoryMatch.cosecha || "",
            region: latest.region || localInventoryMatch.region || "",
            precio: latest.precio ?? localInventoryMatch.precio ?? null,
            fuentePrecio: latest.precio
              ? latest.fuentePrecio
              : localInventoryMatch.precio
                ? localInventoryMatch.fuentePrecio
                : latest.fuentePrecio,
            productoUrl: latest.productoUrl || localInventoryMatch.productoUrl || "",
            storeImageUrl: latest.storeImageUrl || localInventoryMatch.storeImageUrl || "",
            storeImageDataUrl:
              latest.storeImageDataUrl || localInventoryMatch.storeImageDataUrl,
            enriched: true,
            updatedAt: new Date().toISOString(),
          }));
          const finalLocal = updatedLocal ?? baseItem;
          updateJob(jobId, {
            status: "done",
            price: finalLocal.precio,
            subtitle: [finalLocal.bodega, finalLocal.varietal, finalLocal.cosecha]
              .filter(Boolean)
              .join(" · "),
          });
          return;
        }

        // 2. Check IndexedDB / sessionStorage cache before calling server
        const enrichParams = {
          nombre: baseItem.nombre,
          bodega: baseItem.bodega,
          varietal: baseItem.varietal,
          region: baseItem.region,
          query,
          fast: true,
        };

        const data = await fetchEnrichWithCache(enrichParams);
        const bestMatch = data.bestMatch ?? data.matches?.[0] ?? null;

        if (!bestMatch) {
          updateJob(jobId, { status: "done" });
          return;
        }

        let storeImageDataUrl: string | undefined =
          data.cachedImageDataUrl || undefined;
        if (!storeImageDataUrl && bestMatch.imagenUrl) {
          const downloaded = await fetchProxiedImageAsDataUrl(bestMatch.imagenUrl);
          if (downloaded) {
            storeImageDataUrl = downloaded;
            void attachCachedImageToEnrichCache(
              enrichParams,
              bestMatch.imagenUrl,
              downloaded
            );
          }
        }

        const updatedWine = onUpdateWineById(savedId, (latest) => {
          const nextPrice = latest.precio ?? bestMatch.precio ?? null;
          return {
            ...latest,
            bodega: latest.bodega || bestMatch.bodega || "",
            varietal: latest.varietal || bestMatch.varietal || "",
            cosecha: latest.cosecha || bestMatch.cosecha || "",
            region: latest.region || bestMatch.region || "",
            precio: nextPrice,
            fuentePrecio: latest.precio
              ? latest.fuentePrecio
              : bestMatch.precio
                ? bestMatch.fuente
                : latest.fuentePrecio,
            productoUrl: latest.productoUrl || bestMatch.productoUrl || "",
            storeImageUrl: latest.storeImageUrl || bestMatch.imagenUrl || "",
            storeImageDataUrl: latest.storeImageDataUrl || storeImageDataUrl,
            enriched: true,
            updatedAt: new Date().toISOString(),
          };
        });

        const finalWine = updatedWine ?? baseItem;
        updateJob(jobId, {
          status: "done",
          price: finalWine.precio,
          subtitle: [
            finalWine.bodega,
            finalWine.varietal,
            finalWine.cosecha,
          ]
            .filter(Boolean)
            .join(" · "),
        });
      } catch {
        updateJob(jobId, { status: "done" });
      }
    },
    [getWines, onUpdateWineById, updateJob]
  );

  const runNextTask = useCallback(() => {
    while (
      activeWorkersRef.current < MAX_CONCURRENT_SCANS &&
      pendingTasksRef.current.length > 0
    ) {
      const task = pendingTasksRef.current.shift();
      if (!task) break;

      activeWorkersRef.current += 1;
      updateJob(task.jobId, { status: "scanning", errorMessage: undefined });

      void (async () => {
        try {
          let payload = (await getCachedScanByImage(task.dataUrl)) as
            | (ScanApiResponse & { error?: string; code?: string })
            | null;

          if (!payload) {
            const maxScanRetries = 2;
            let lastStatus = 0;
            let lastPayload: (ScanApiResponse & { error?: string; code?: string }) | null = null;

            for (let attempt = 0; attempt <= maxScanRetries; attempt++) {
              const waitBeforeSend = rateLimitCooldownUntilRef.current - Date.now();
              if (waitBeforeSend > 0) {
                await new Promise((r) => setTimeout(r, waitBeforeSend));
              }

              const res = await authFetch("/api/wine/scan", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  imageBase64: task.dataUrl,
                  mimeType: task.mimeType,
                }),
              });

              lastStatus = res.status;
              lastPayload = (await res.json().catch(() => ({}))) as ScanApiResponse & {
                error?: string;
                code?: string;
              };

              if (res.ok) {
                payload = lastPayload;
                break;
              }

              const errCode = lastPayload?.code || "";
              if (res.status === 403 || NON_RETRYABLE_AI_CODES.has(errCode)) {
                break;
              }

              if ((res.status === 429 || res.status === 503) && attempt < maxScanRetries) {
                const retryHeader = res.headers.get("Retry-After");
                const parsedSec = retryHeader ? parseInt(retryHeader, 10) : NaN;
                const waitSec =
                  Number.isFinite(parsedSec) && parsedSec > 0 && parsedSec <= 15
                    ? parsedSec
                    : 3.5 + attempt * 2;
                const waitMs = waitSec * 1000;
                rateLimitCooldownUntilRef.current = Math.max(
                  rateLimitCooldownUntilRef.current,
                  Date.now() + waitMs
                );
                await new Promise((r) => setTimeout(r, waitMs));
                continue;
              }

              break;
            }

            if (!payload) {
              const errCode = lastPayload?.code || "";
              const errMsg = lastPayload?.error || "Error al procesar la imagen.";
              if (lastStatus === 403 || NON_RETRYABLE_AI_CODES.has(errCode)) {
                const dropped = pendingTasksRef.current.splice(0, pendingTasksRef.current.length);
                for (const queuedTask of dropped) {
                  updateJob(queuedTask.jobId, {
                    status: "error",
                    errorMessage: errMsg,
                  });
                }
                if (onQuotaOrAccessBlock) {
                  onQuotaOrAccessBlock(errMsg, errCode);
                } else {
                  onRateLimit?.();
                }
              } else if (lastStatus === 429) {
                onRateLimit?.();
              }
              updateJob(task.jobId, {
                status: "error",
                errorMessage: errMsg,
              });
              return;
            }

            if (payload.isWineLabel && payload.wine) {
              void saveScanToCache(task.dataUrl, payload);
            }
          }

          if (!payload.isWineLabel || !payload.wine) {
            updateJob(task.jobId, {
              status: "error",
              errorMessage:
                payload.reason ||
                "No se reconoció una etiqueta legible en la foto.",
            });
            return;
          }

          const w = payload.wine;
          const nowIso = new Date().toISOString();
          const newItem: WineItem = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            nombre: w.nombre,
            bodega: w.bodega || "",
            varietal: w.varietal || "",
            tipo: (w.tipo || "Tinto") as WineCategory,
            cosecha: w.cosecha || "",
            region: w.region || "",
            volumen: w.volumen || "750 ml",
            precio: w.precioEtiqueta,
            precioEtiqueta: w.precioEtiqueta,
            cantidad: 1,
            fuentePrecio: w.precioEtiqueta ? "Etiqueta" : "",
            productoUrl: "",
            notas: w.notas || "",
            scannedImageDataUrl: task.dataUrl,
            activeImage: "scanned",
            scannedAt: nowIso,
            updatedAt: nowIso,
            enriched: false,
          };

          const subtitle = [newItem.bodega, newItem.varietal, newItem.cosecha]
            .filter(Boolean)
            .join(" · ");

          if (task.groupDuplicates) {
            // 1. Strict barcode / identity duplicate check in local merchant inventory
            const strictDup = findStrictInventoryDuplicate(newItem, getWines());
            const candidateDup = findDuplicateCandidate(newItem, getWines());
            const dup =
              strictDup
                ? { kind: "exact" as const, existing: strictDup }
                : candidateDup;

            if (dup.kind === "ambiguous") {
              updateJob(task.jobId, {
                title: newItem.nombre,
                subtitle,
                price: newItem.precio,
                wasMerged: false,
                errorMessage: undefined,
                status: "confirm_duplicate",
                duplicatePrompt: {
                  existingWineId: dup.existing.id,
                  existingWineSnapshot: dup.existing,
                  incomingWine: newItem,
                  reason: dup.reason,
                  autoEnrich: task.autoEnrich,
                },
              });
              return;
            }

            if (dup.kind === "exact") {
              const mergeResult = onMergeIntoExisting
                ? onMergeIntoExisting(dup.existing.id, newItem)
                : onWineScanned(newItem, true);

              const alreadyComplete =
                (dup.existing.precio !== null || newItem.precio !== null) &&
                Boolean(dup.existing.storeImageDataUrl || dup.existing.enriched);
              const shouldEnrich = task.autoEnrich && !alreadyComplete;

              updateJob(task.jobId, {
                wineId: mergeResult.id,
                title: newItem.nombre,
                subtitle,
                price: dup.existing.precio ?? newItem.precio,
                wasMerged: mergeResult.merged,
                duplicatePrompt: undefined,
                status: shouldEnrich ? "enriching" : "scanning",
              });

              if (shouldEnrich) {
                void enrichWineInBackground(
                  task.jobId,
                  mergeResult.id,
                  newItem,
                  mergeResult.persisted
                );
              } else {
                const persistedOk = mergeResult.persisted
                  ? await mergeResult.persisted
                  : true;
                if (!persistedOk) {
                  updateJob(task.jobId, {
                    status: "error",
                    errorMessage:
                      "Se leyó la etiqueta, pero no se pudo guardar en la base de datos. Reintentá.",
                  });
                } else {
                  updateJob(task.jobId, { status: "done" });
                }
              }
              return;
            }
          }

          // 2. Check if product exists in Global Catalog for seamless incorporation
          if (!disableGlobalCatalog) {
            try {
              const globalMatch = await findBestGlobalMatchForWine(newItem);
              if (globalMatch) {
                updateJob(task.jobId, {
                  title: globalMatch.nombre,
                  subtitle:
                    [globalMatch.bodega, globalMatch.varietal, globalMatch.cosecha]
                      .filter(Boolean)
                      .join(" · ") || subtitle,
                  price:
                    globalMatch.precioReferencia ??
                    globalMatch.precioSugeridoBodega ??
                    newItem.precio,
                  wasMerged: false,
                  errorMessage: undefined,
                  status: "confirm_global",
                  globalPrompt: {
                    globalProduct: globalMatch,
                    incomingWine: newItem,
                    autoEnrich: task.autoEnrich,
                  },
                });
                return;
              }
            } catch {
              // Proceed with normal scan storage if global lookup encounters transient error
            }
          }

          // 3. Product is not in local catalog and not in Global Catalog -> save normally as new item
          const result = onWineScanned(newItem, false);
          updateJob(task.jobId, {
            wineId: result.id,
            title: newItem.nombre,
            subtitle,
            price: newItem.precio,
            wasMerged: result.merged,
            duplicatePrompt: undefined,
            status: task.autoEnrich ? "enriching" : "scanning",
          });

          if (task.autoEnrich) {
            void enrichWineInBackground(
              task.jobId,
              result.id,
              newItem,
              result.persisted
            );
          } else {
            const persistedOk = result.persisted ? await result.persisted : true;
            if (!persistedOk) {
              updateJob(task.jobId, {
                status: "error",
                errorMessage:
                  "Se leyó la etiqueta, pero no se pudo guardar en la base de datos. Reintentá.",
              });
            } else {
              updateJob(task.jobId, { status: "done" });
            }
          }
        } catch {
          updateJob(task.jobId, {
            status: "error",
            errorMessage: "No se pudo conectar con el servidor de análisis.",
          });
        } finally {
          activeWorkersRef.current = Math.max(0, activeWorkersRef.current - 1);
          runNextTask();
        }
      })();
    }
  }, [
    disableGlobalCatalog,
    enrichWineInBackground,
    getWines,
    onMergeIntoExisting,
    onQuotaOrAccessBlock,
    onRateLimit,
    onWineScanned,
    updateJob,
  ]);

  const resolveDuplicateJob = useCallback(
    async (jobId: string, decision: "add_new" | "merge_existing") => {
      if (resolvingJobIdsRef.current.has(jobId)) return;
      const job = jobsRef.current.find((j) => j.id === jobId);
      const prompt = job?.duplicatePrompt;
      if (!job || job.status !== "confirm_duplicate" || !prompt) return;

      resolvingJobIdsRef.current.add(jobId);
      try {
        if (decision === "add_new") {
          const result = onWineScanned(prompt.incomingWine, false);
          updateJob(jobId, {
            wineId: result.id,
            wasMerged: false,
            duplicatePrompt: undefined,
            errorMessage: undefined,
            status: prompt.autoEnrich ? "enriching" : "scanning",
          });

          if (prompt.autoEnrich) {
            void enrichWineInBackground(
              jobId,
              result.id,
              prompt.incomingWine,
              result.persisted
            );
          } else {
            const persistedOk = result.persisted ? await result.persisted : true;
            if (!persistedOk) {
              updateJob(jobId, {
                status: "error",
                errorMessage:
                  "Se leyó la etiqueta, pero no se pudo guardar en la base de datos. Reintentá.",
              });
            } else {
              updateJob(jobId, { status: "done" });
            }
          }
          return;
        }

        const mergeResult = onMergeIntoExisting
          ? onMergeIntoExisting(prompt.existingWineId, prompt.incomingWine)
          : onWineScanned(prompt.incomingWine, true);

        updateJob(jobId, {
          wineId: mergeResult.id,
          title: mergeResult.wine?.nombre || prompt.existingWineSnapshot.nombre,
          wasMerged: mergeResult.merged,
          duplicatePrompt: undefined,
          errorMessage: undefined,
          status: "scanning",
        });

        const persistedOk = mergeResult.persisted
          ? await mergeResult.persisted
          : true;
        if (!persistedOk) {
          updateJob(jobId, {
            status: "error",
            errorMessage:
              "No se pudo actualizar el producto en la base de datos. Reintentá.",
          });
        } else {
          updateJob(jobId, { status: "done" });
        }
      } finally {
        resolvingJobIdsRef.current.delete(jobId);
      }
    },
    [enrichWineInBackground, onMergeIntoExisting, onWineScanned, updateJob]
  );

  const resolveGlobalJob = useCallback(
    async (
      jobId: string,
      decision: "incorporate_with_price" | "incorporate_without_price" | "keep_scanned"
    ) => {
      if (resolvingJobIdsRef.current.has(jobId)) return;
      const job = jobsRef.current.find((j) => j.id === jobId);
      const prompt = job?.globalPrompt;
      if (!job || job.status !== "confirm_global" || !prompt) return;

      resolvingJobIdsRef.current.add(jobId);
      try {
        const gp = prompt.globalProduct;
        const inc = prompt.incomingWine;

        if (decision === "keep_scanned") {
          const result = onWineScanned(inc, false);
          updateJob(jobId, {
            wineId: result.id,
            title: inc.nombre,
            wasMerged: false,
            globalPrompt: undefined,
            errorMessage: undefined,
            status: prompt.autoEnrich ? "enriching" : "scanning",
          });

          if (prompt.autoEnrich) {
            void enrichWineInBackground(
              jobId,
              result.id,
              inc,
              result.persisted
            );
          } else {
            const persistedOk = result.persisted ? await result.persisted : true;
            if (!persistedOk) {
              updateJob(jobId, {
                status: "error",
                errorMessage:
                  "Se leyó la etiqueta, pero no se pudo guardar en la base de datos. Reintentá.",
              });
            } else {
              updateJob(jobId, { status: "done" });
            }
          }
          return;
        }

        const refPrice =
          decision === "incorporate_with_price"
            ? gp.precioReferencia ?? gp.precioSugeridoBodega ?? inc.precio
            : inc.precio;

        const mergedFromGlobal: WineItem = {
          ...inc,
          nombre: gp.nombre || inc.nombre,
          bodega: gp.bodega || inc.bodega,
          varietal: gp.varietal || inc.varietal,
          tipo: gp.tipo || inc.tipo,
          cosecha: gp.cosecha || inc.cosecha,
          region: gp.region || inc.region,
          volumen: gp.volumen || inc.volumen,
          codigoBarra: gp.codigoBarra || inc.codigoBarra || "",
          codigoBarraCaja: gp.codigoBarraCaja || inc.codigoBarraCaja || "",
          unidadesPorCaja: gp.unidadesPorCaja || inc.unidadesPorCaja || 6,
          storeImageDataUrl: gp.imageDataUrl || inc.storeImageDataUrl || "",
          storeImageUrl: gp.imageUrl || inc.storeImageUrl || "",
          activeImage: gp.imageDataUrl || gp.imageUrl ? "store" : inc.activeImage,
          precio: refPrice,
          precioSugeridoBodega: gp.precioSugeridoBodega ?? inc.precioSugeridoBodega,
          fuentePrecio:
            decision === "incorporate_with_price" && gp.precioReferencia !== null
              ? "Base Global"
              : inc.fuentePrecio,
          enriched: true,
        };

        const result = onWineScanned(mergedFromGlobal, false);
        updateJob(jobId, {
          wineId: result.id,
          title: mergedFromGlobal.nombre,
          price: mergedFromGlobal.precio,
          wasMerged: false,
          globalPrompt: undefined,
          errorMessage: undefined,
          status: "scanning",
        });

        const persistedOk = result.persisted ? await result.persisted : true;
        if (!persistedOk) {
          updateJob(jobId, {
            status: "error",
            errorMessage:
              "Se incorporó de Base Global, pero no se pudo persistir en la base de datos. Reintentá.",
          });
        } else {
          updateJob(jobId, { status: "done" });
        }
      } finally {
        resolvingJobIdsRef.current.delete(jobId);
      }
    },
    [enrichWineInBackground, onWineScanned, updateJob]
  );

  const enqueueCapture = useCallback(
    (
      dataUrl: string,
      options?: {
        mimeType?: string;
        autoEnrich?: boolean;
        groupDuplicates?: boolean;
      }
    ): string => {
      const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const mimeType = options?.mimeType ?? "image/jpeg";
      const autoEnrich = options?.autoEnrich ?? true;
      const groupDuplicates = options?.groupDuplicates ?? true;

      taskParamsMapRef.current.set(jobId, { autoEnrich, groupDuplicates });

      const newJob: BackgroundScanJob = {
        id: jobId,
        imageDataUrl: dataUrl,
        mimeType,
        status: "queued",
        createdAt: Date.now(),
      };

      setJobs((prev) => {
        const next = [newJob, ...prev];
        if (next.length <= MAX_KEPT_JOBS) return next;
        // Keep all active/confirm/error jobs and trim oldest finished ones
        const activeOrErr = next.filter((j) => j.status !== "done");
        const done = next.filter((j) => j.status === "done");
        const remainingDoneSlots = Math.max(0, MAX_KEPT_JOBS - activeOrErr.length);
        return [...activeOrErr, ...done.slice(0, remainingDoneSlots)].sort(
          (a, b) => b.createdAt - a.createdAt
        );
      });

      pendingTasksRef.current.push({
        jobId,
        dataUrl,
        mimeType,
        autoEnrich,
        groupDuplicates,
      });

      runNextTask();
      return jobId;
    },
    [runNextTask]
  );

  const retryJob = useCallback(
    (jobId: string) => {
      const target = jobs.find((j) => j.id === jobId);
      if (!target || target.status !== "error") return;
      const params = taskParamsMapRef.current.get(jobId) ?? {
        autoEnrich: true,
        groupDuplicates: true,
      };
      updateJob(jobId, {
        status: "queued",
        errorMessage: undefined,
        duplicatePrompt: undefined,
      });
      pendingTasksRef.current.push({
        jobId,
        dataUrl: target.imageDataUrl,
        mimeType: target.mimeType,
        autoEnrich: params.autoEnrich,
        groupDuplicates: params.groupDuplicates,
      });
      runNextTask();
    },
    [jobs, runNextTask, updateJob]
  );

  const retryAllErrorJobs = useCallback(() => {
    const errorJobs = jobsRef.current.filter((j) => j.status === "error");
    if (errorJobs.length === 0) return;

    const errorIds = new Set(errorJobs.map((j) => j.id));
    setJobs((prev) =>
      prev.map((job) =>
        errorIds.has(job.id)
          ? {
              ...job,
              status: "queued",
              errorMessage: undefined,
              duplicatePrompt: undefined,
            }
          : job
      )
    );

    for (const target of errorJobs) {
      const params = taskParamsMapRef.current.get(target.id) ?? {
        autoEnrich: true,
        groupDuplicates: true,
      };
      pendingTasksRef.current.push({
        jobId: target.id,
        dataUrl: target.imageDataUrl,
        mimeType: target.mimeType,
        autoEnrich: params.autoEnrich,
        groupDuplicates: params.groupDuplicates,
      });
    }
    runNextTask();
  }, [runNextTask]);

  const dismissJob = useCallback((jobId: string) => {
    pendingTasksRef.current = pendingTasksRef.current.filter(
      (t) => t.jobId !== jobId
    );
    taskParamsMapRef.current.delete(jobId);
    setJobs((prev) => prev.filter((j) => j.id !== jobId));
  }, []);

  const clearFinishedJobs = useCallback(() => {
    setJobs((prev) =>
      prev.filter((j) => j.status !== "done" && j.status !== "error")
    );
  }, []);

  const stats = useMemo(() => {
    let queued = 0;
    let scanning = 0;
    let enriching = 0;
    let confirmDuplicate = 0;
    let confirmGlobal = 0;
    let done = 0;
    let error = 0;
    for (const j of jobs) {
      if (j.status === "queued") queued++;
      else if (j.status === "scanning") scanning++;
      else if (j.status === "enriching") enriching++;
      else if (j.status === "confirm_duplicate") confirmDuplicate++;
      else if (j.status === "confirm_global") confirmGlobal++;
      else if (j.status === "done") done++;
      else if (j.status === "error") error++;
    }
    return {
      total: jobs.length,
      queued,
      scanning,
      enriching,
      confirmDuplicate,
      confirmGlobal,
      inProgress: queued + scanning + enriching,
      scanPipelineCount: queued + scanning,
      done,
      error,
    };
  }, [jobs]);

  return {
    jobs,
    stats,
    enqueueCapture,
    resolveDuplicateJob,
    resolveGlobalJob,
    retryJob,
    retryAllErrorJobs,
    dismissJob,
    clearFinishedJobs,
  };
}
