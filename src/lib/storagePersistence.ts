export type StorageAttemptState =
  | "idle"
  | "checking"
  | "granted"
  | "denied"
  | "unsupported";

export interface StoragePersistenceStatus {
  supported: boolean;
  persistedApiAvailable: boolean;
  persistApiAvailable: boolean;
  estimateApiAvailable: boolean;
  persisted: boolean;
  attemptState: StorageAttemptState;
  usageBytes: number | null;
  quotaBytes: number | null;
  usagePercent: number | null;
  isStandalonePwa: boolean;
  lastCheckedAt: string | null;
}

type StorageListener = (status: StoragePersistenceStatus) => void;

const listeners = new Set<StorageListener>();
let initialized = false;
let inFlightCheck: Promise<StoragePersistenceStatus> | null = null;

function detectStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}

let currentStatus: StoragePersistenceStatus = {
  supported: typeof navigator !== "undefined" && "storage" in navigator,
  persistedApiAvailable:
    typeof navigator !== "undefined" &&
    typeof navigator.storage?.persisted === "function",
  persistApiAvailable:
    typeof navigator !== "undefined" &&
    typeof navigator.storage?.persist === "function",
  estimateApiAvailable:
    typeof navigator !== "undefined" &&
    typeof navigator.storage?.estimate === "function",
  persisted: false,
  attemptState: "idle",
  usageBytes: null,
  quotaBytes: null,
  usagePercent: null,
  isStandalonePwa: detectStandaloneMode(),
  lastCheckedAt: null,
};

function emitStatus(next: StoragePersistenceStatus): void {
  currentStatus = next;
  for (const listener of listeners) {
    try {
      listener(currentStatus);
    } catch {
      // Ignore subscriber failure
    }
  }
}

export function getStoragePersistenceSnapshot(): StoragePersistenceStatus {
  return currentStatus;
}

export function subscribeStoragePersistence(
  listener: StorageListener
): () => void {
  listeners.add(listener);
  listener(currentStatus);
  return () => {
    listeners.delete(listener);
  };
}

export function formatStorageBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) {
    return "—";
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  }
  const gb = mb / 1024;
  return `${gb.toFixed(gb >= 10 ? 1 : 2)} GB`;
}

async function readEstimate(): Promise<{
  usageBytes: number | null;
  quotaBytes: number | null;
  usagePercent: number | null;
}> {
  if (
    typeof navigator === "undefined" ||
    typeof navigator.storage?.estimate !== "function"
  ) {
    return { usageBytes: null, quotaBytes: null, usagePercent: null };
  }
  try {
    const estimate = await navigator.storage.estimate();
    const usageBytes =
      typeof estimate.usage === "number" && Number.isFinite(estimate.usage)
        ? Math.max(0, estimate.usage)
        : null;
    const quotaBytes =
      typeof estimate.quota === "number" &&
      Number.isFinite(estimate.quota) &&
      estimate.quota > 0
        ? estimate.quota
        : null;
    const usagePercent =
      usageBytes !== null && quotaBytes !== null && quotaBytes > 0
        ? Math.min(100, Math.max(0, (usageBytes / quotaBytes) * 100))
        : null;
    return { usageBytes, quotaBytes, usagePercent };
  } catch {
    return { usageBytes: null, quotaBytes: null, usagePercent: null };
  }
}

async function inspectAndOptionallyPersist(
  requestPersist: boolean
): Promise<StoragePersistenceStatus> {
  if (inFlightCheck) return inFlightCheck;

  inFlightCheck = (async () => {
    const supported =
      typeof navigator !== "undefined" && "storage" in navigator;
    const persistedApiAvailable =
      supported && typeof navigator.storage?.persisted === "function";
    const persistApiAvailable =
      supported && typeof navigator.storage?.persist === "function";
    const estimateApiAvailable =
      supported && typeof navigator.storage?.estimate === "function";
    const isStandalonePwa = detectStandaloneMode();

    if (!supported) {
      const next: StoragePersistenceStatus = {
        supported: false,
        persistedApiAvailable: false,
        persistApiAvailable: false,
        estimateApiAvailable: false,
        persisted: false,
        attemptState: "unsupported",
        usageBytes: null,
        quotaBytes: null,
        usagePercent: null,
        isStandalonePwa,
        lastCheckedAt: new Date().toISOString(),
      };
      emitStatus(next);
      return next;
    }

    emitStatus({
      ...currentStatus,
      supported,
      persistedApiAvailable,
      persistApiAvailable,
      estimateApiAvailable,
      isStandalonePwa,
      attemptState: "checking",
    });

    let persisted = false;
    try {
      if (persistedApiAvailable) {
        persisted = await navigator.storage.persisted();
      }
    } catch {
      persisted = false;
    }

    if (!persisted && requestPersist && persistApiAvailable) {
      try {
        persisted = await navigator.storage.persist();
      } catch {
        persisted = false;
      }
    }

    const estimate = await readEstimate();
    const attemptState: StorageAttemptState = !persistedApiAvailable && !persistApiAvailable
      ? "unsupported"
      : persisted
        ? "granted"
        : "denied";

    const next: StoragePersistenceStatus = {
      supported,
      persistedApiAvailable,
      persistApiAvailable,
      estimateApiAvailable,
      persisted,
      attemptState,
      usageBytes: estimate.usageBytes,
      quotaBytes: estimate.quotaBytes,
      usagePercent: estimate.usagePercent,
      isStandalonePwa,
      lastCheckedAt: new Date().toISOString(),
    };
    emitStatus(next);
    return next;
  })();

  try {
    return await inFlightCheck;
  } finally {
    inFlightCheck = null;
  }
}

export async function initStoragePersistenceProtection(): Promise<StoragePersistenceStatus> {
  if (typeof window !== "undefined" && !initialized) {
    initialized = true;

    const handleInstalledOrFocus = () => {
      if (!currentStatus.persisted) {
        void inspectAndOptionallyPersist(true);
      } else {
        void refreshStorageEstimate();
      }
    };

    window.addEventListener("appinstalled", handleInstalledOrFocus);
    window.addEventListener("focus", handleInstalledOrFocus);

    try {
      const mq = window.matchMedia("(display-mode: standalone)");
      mq.addEventListener?.("change", handleInstalledOrFocus);
    } catch {
      // Ignore matchMedia listener errors in older browsers
    }
  }

  return inspectAndOptionallyPersist(true);
}

export async function requestPersistentStorageNow(): Promise<StoragePersistenceStatus> {
  return inspectAndOptionallyPersist(true);
}

export async function refreshStorageEstimate(): Promise<StoragePersistenceStatus> {
  return inspectAndOptionallyPersist(false);
}
