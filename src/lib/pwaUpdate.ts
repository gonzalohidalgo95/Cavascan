export type ApplyPwaUpdateFn = (reloadPage?: boolean) => Promise<void>;

export type PwaUpdateCheckStatus =
  | "update-available"
  | "up-to-date"
  | "offline"
  | "unsupported"
  | "error";

const UPDATE_AVAILABLE_EVENT = "cavascan:sw-update-available";

let pendingApplyFn: ApplyPwaUpdateFn | null = null;
let swRegistration: ServiceWorkerRegistration | null = null;
let updateAvailable = false;
let userConfirmedReload = false;

function markUpdateAvailable(applyFn?: ApplyPwaUpdateFn | null): void {
  if (applyFn) {
    pendingApplyFn = applyFn;
  }
  updateAvailable = true;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(UPDATE_AVAILABLE_EVENT));
  }
}

export function notifyPwaUpdateAvailable(applyFn: ApplyPwaUpdateFn): void {
  markUpdateAvailable(applyFn);
}

export function setPwaRegistration(
  registration: ServiceWorkerRegistration | undefined
): void {
  if (!registration) return;
  swRegistration = registration;
  if (registration.waiting) {
    markUpdateAvailable();
  }
}

export function hasPendingPwaUpdate(): boolean {
  return updateAvailable;
}

export function isPwaUpdateConfirmedByUser(): boolean {
  return userConfirmedReload;
}

export function subscribePwaUpdateAvailable(callback: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const handler = () => callback();
  window.addEventListener(UPDATE_AVAILABLE_EVENT, handler);
  return () => window.removeEventListener(UPDATE_AVAILABLE_EVENT, handler);
}

async function resolveActiveRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (swRegistration) return swRegistration;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) {
      swRegistration = reg;
      return reg;
    }
  } catch {
    return null;
  }
  return null;
}

function waitForInstallingWorker(
  registration: ServiceWorkerRegistration,
  timeoutMs = 2500
): Promise<boolean> {
  return new Promise((resolve) => {
    const hasController =
      typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      Boolean(navigator.serviceWorker.controller);

    if (registration.waiting) {
      resolve(true);
      return;
    }

    let settled = false;
    let timerId: number | undefined;
    const cleanupFns: Array<() => void> = [];

    const finish = (foundUpdate: boolean) => {
      if (settled) return;
      settled = true;
      if (timerId !== undefined && typeof window !== "undefined") {
        window.clearTimeout(timerId);
      }
      for (const fn of cleanupFns) fn();
      resolve(foundUpdate);
    };

    const watchWorker = (worker: ServiceWorker | null) => {
      if (!worker) return;
      const onStateChange = () => {
        if (worker.state === "installed") {
          if (registration.waiting || hasController) {
            finish(true);
          } else {
            finish(false);
          }
        } else if (worker.state === "redundant") {
          finish(Boolean(registration.waiting));
        }
      };
      worker.addEventListener("statechange", onStateChange);
      cleanupFns.push(() => worker.removeEventListener("statechange", onStateChange));
      if (worker.state === "installed") {
        onStateChange();
      }
    };

    if (registration.installing) {
      watchWorker(registration.installing);
    }

    const onUpdateFound = () => {
      watchWorker(registration.installing);
    };
    registration.addEventListener("updatefound", onUpdateFound);
    cleanupFns.push(() =>
      registration.removeEventListener("updatefound", onUpdateFound)
    );

    if (typeof window !== "undefined") {
      timerId = window.setTimeout(() => {
        finish(Boolean(registration.waiting));
      }, timeoutMs);
    } else {
      finish(Boolean(registration.waiting));
    }
  });
}

export async function checkForPwaUpdateNow(): Promise<PwaUpdateCheckStatus> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return "offline";
  }

  const registration = await resolveActiveRegistration();
  if (updateAvailable || registration?.waiting) {
    markUpdateAvailable();
    return "update-available";
  }

  if (!registration) {
    return "unsupported";
  }

  try {
    const waitPromise = waitForInstallingWorker(registration, 2500);
    await registration.update();

    if (registration.waiting) {
      markUpdateAvailable();
      return "update-available";
    }

    if (!registration.installing) {
      // Give the browser a brief tick in case updatefound fires right after update() resolves
      await new Promise((r) => setTimeout(r, 250));
    }

    const hasWaitingUpdate = registration.installing
      ? await waitPromise
      : Boolean(registration.waiting);

    if (hasWaitingUpdate || registration.waiting || updateAvailable) {
      markUpdateAvailable();
      return "update-available";
    }
    return "up-to-date";
  } catch {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return "offline";
    }
    return "error";
  }
}

export async function applyPendingPwaUpdate(): Promise<void> {
  userConfirmedReload = true;
  if (pendingApplyFn) {
    try {
      await pendingApplyFn(true);
      return;
    } catch {
      // Fall through to waiting worker / reload fallback
    }
  }

  const registration = await resolveActiveRegistration();
  if (registration?.waiting) {
    try {
      await new Promise<void>((resolve) => {
        if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
          resolve();
          return;
        }
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        navigator.serviceWorker.addEventListener("controllerchange", finish, {
          once: true,
        });
        registration.waiting?.postMessage({ type: "SKIP_WAITING" });
        window.setTimeout(finish, 1500);
      });
    } catch {
      // Proceed to reload
    }
  }

  if (typeof window !== "undefined") {
    window.location.reload();
  }
}
