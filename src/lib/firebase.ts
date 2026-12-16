import { initializeApp } from "firebase/app";
import {
  getToken as getAppCheckToken,
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  ReCaptchaV3Provider,
  type AppCheck,
} from "firebase/app-check";
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  type User,
} from "firebase/auth";
import {
  clearIndexedDbPersistence,
  disableNetwork,
  doc,
  enableNetwork,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  onSnapshot,
  persistentLocalCache,
  persistentMultipleTabManager,
  serverTimestamp,
  setDoc,
  setLogLevel,
  terminate,
  updateDoc,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Query,
  type QuerySnapshot,
  type Unsubscribe,
} from "firebase/firestore";
import { getStorage, type FirebaseStorage } from "firebase/storage";
import rawAppletConfig from "../../firebase-applet-config.json";

const firebaseConfig = {
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY || rawAppletConfig.apiKey || "").trim(),
  authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || rawAppletConfig.authDomain || "").trim(),
  projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID || rawAppletConfig.projectId || "").trim(),
  storageBucket: (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || rawAppletConfig.storageBucket || "").trim(),
  messagingSenderId: (
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ||
    rawAppletConfig.messagingSenderId ||
    ""
  ).trim(),
  appId: (import.meta.env.VITE_FIREBASE_APP_ID || rawAppletConfig.appId || "").trim(),
  firestoreDatabaseId: (
    import.meta.env.VITE_FIREBASE_DATABASE_ID ||
    rawAppletConfig.firestoreDatabaseId ||
    ""
  ).trim(),
  recaptchaSiteKey: (
    import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY ||
    rawAppletConfig.recaptchaSiteKey ||
    ""
  ).trim(),
};

const app = initializeApp(firebaseConfig);

let appCheckInstance: AppCheck | null = null;
if (typeof window !== "undefined") {
  const debugTokenEnv = (import.meta.env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN || "").trim();
  const isLocalDev =
    import.meta.env.DEV ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1";

  if (debugTokenEnv || isLocalDev) {
    (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      debugTokenEnv && debugTokenEnv !== "true" ? debugTokenEnv : true;
  }

  const appCheckSiteKey = firebaseConfig.recaptchaSiteKey;
  if (appCheckSiteKey) {
    try {
      const providerMode = (import.meta.env.VITE_FIREBASE_APPCHECK_PROVIDER || "").trim().toLowerCase();
      const provider =
        providerMode === "enterprise"
          ? new ReCaptchaEnterpriseProvider(appCheckSiteKey)
          : new ReCaptchaV3Provider(appCheckSiteKey);

      appCheckInstance = initializeAppCheck(app, {
        provider,
        isTokenAutoRefreshEnabled: true,
      });
    } catch {
      // Non-blocking in restricted iframes / test environments
    }
  }
}

export async function getAppCheckTokenSafe(): Promise<string | null> {
  if (!appCheckInstance) return null;
  try {
    const res = await getAppCheckToken(appCheckInstance, false);
    return res?.token || null;
  } catch {
    return null;
  }
}

// Suppress internal @firebase/firestore console.error spam on transient offline/WebChannel drops;
// app-level permission/validation failures still log via handleFirestoreError.
setLogLevel("silent");

function createFirestoreInstance(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        experimentalForceLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    try {
      return initializeFirestore(
        app,
        {
          experimentalForceLongPolling: true,
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
}

export const db: Firestore = createFirestoreInstance();
export const auth = getAuth(app);
export const storage: FirebaseStorage = getStorage(
  app,
  firebaseConfig.storageBucket ? `gs://${firebaseConfig.storageBucket}` : undefined
);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export async function signInWithEmailPassword(
  email: string,
  password: string
): Promise<User> {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}

export async function registerWithEmailPassword(
  email: string,
  password: string
): Promise<User> {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (cred.user && !cred.user.emailVerified) {
    await sendEmailVerification(cred.user);
  }
  return cred.user;
}

export async function resendCurrentUserVerification(): Promise<void> {
  if (!auth.currentUser) throw new Error("No hay sesión iniciada.");
  await sendEmailVerification(auth.currentUser);
}

export async function requestPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export function isVerifiedNonAnonymousUser(user: User | null): boolean {
  return Boolean(user && !user.isAnonymous && user.emailVerified);
}

const BOOTSTRAPPED_SUPERADMIN_EMAIL = "gonzalohidalgo1995@gmail.com";

export function isVerifiedSuperAdminUser(
  user: User | null,
  claims?: Record<string, unknown> | null
): boolean {
  if (!user || user.isAnonymous || !user.emailVerified) return false;
  if (claims?.role === "superadmin") return true;
  const email = (user.email || "").trim().toLowerCase();
  return email === BOOTSTRAPPED_SUPERADMIN_EMAIL;
}

export async function fetchIsSuperAdminClaim(
  user: User | null,
  forceRefresh = false
): Promise<boolean> {
  if (!user || user.isAnonymous || !user.emailVerified) return false;
  try {
    const tokenResult = await user.getIdTokenResult(forceRefresh);
    return isVerifiedSuperAdminUser(
      user,
      tokenResult.claims as Record<string, unknown>
    );
  } catch {
    return isVerifiedSuperAdminUser(user, null);
  }
}

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function extractFirestoreErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error || "");
  try {
    const parsed = JSON.parse(error.message) as { error?: string };
    if (parsed && typeof parsed.error === "string" && parsed.error.trim()) {
      return parsed.error;
    }
  } catch {
    // Plain Error message
  }
  return error.message || "";
}

export function isFirestoreQuotaError(error: unknown): boolean {
  const msg = extractFirestoreErrorMessage(error).toLowerCase();
  return (
    msg.includes("quota limit exceeded") ||
    msg.includes("quota exceeded") ||
    msg.includes("resource-exhausted") ||
    msg.includes("free daily read units")
  );
}

export const FIRESTORE_UPGRADE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;
export const FIRESTORE_PRICING_URL = "https://firebase.google.com/pricing#cloud-firestore";

export function isFirestoreOfflineError(error: unknown): boolean {
  const msg = extractFirestoreErrorMessage(error).toLowerCase();
  return (
    msg.includes("the client is offline") ||
    msg.includes("could not reach cloud firestore backend") ||
    msg.includes("backend didn't respond") ||
    msg.includes("unavailable") ||
    msg.includes("failed to get document because the client is offline")
  );
}

export function isFirestoreTargetConflictError(error: unknown): boolean {
  const msg = extractFirestoreErrorMessage(error).toLowerCase();
  return msg.includes("target id already exists");
}

export function isFirestoreIndexError(error: unknown): boolean {
  const msg = extractFirestoreErrorMessage(error).toLowerCase();
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code || "").toLowerCase()
      : "";
  return (
    code === "failed-precondition" ||
    msg.includes("requires an index") ||
    msg.includes("failed-precondition") ||
    msg.includes("no matching index")
  );
}

const IDB_RECOVERY_COOLDOWN_KEY = "cavascan_idb_reset_ts_v1";
let idbRecoveryInFlight: Promise<boolean> | null = null;

export async function recoverCorruptedFirestoreCacheOnce(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (idbRecoveryInFlight) return idbRecoveryInFlight;

  idbRecoveryInFlight = (async () => {
    try {
      if (typeof sessionStorage !== "undefined") {
        const lastResetRaw = sessionStorage.getItem(IDB_RECOVERY_COOLDOWN_KEY);
        const lastReset = lastResetRaw ? Number(lastResetRaw) : 0;
        if (Number.isFinite(lastReset) && Date.now() - lastReset < 60_000) {
          return false;
        }
        sessionStorage.setItem(IDB_RECOVERY_COOLDOWN_KEY, String(Date.now()));
      }

      console.warn(
        "Firestore target cache desync detected; clearing local IndexedDB persistence and reloading."
      );
      await terminate(db).catch(() => undefined);
      await clearIndexedDbPersistence(db).catch(() => undefined);
      window.location.reload();
      return true;
    } catch {
      return false;
    }
  })();

  return idbRecoveryInFlight;
}

export function subscribeResilientSnapshot<T>(
  subscribeFn: (
    onNext: (snapshot: T) => void,
    onError: (error: unknown) => void
  ) => Unsubscribe,
  onNext: (snapshot: T) => void,
  onError: (error: unknown) => void,
  pathLabel: string
): Unsubscribe {
  let disposed = false;
  let currentUnsub: Unsubscribe | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryCount = 0;
  const MAX_RETRIES = 5;

  const attach = () => {
    if (disposed) return;
    let localUnsub: Unsubscribe | null = null;
    localUnsub = subscribeFn(
      (snapshot) => {
        if (disposed) return;
        retryCount = 0;
        onNext(snapshot);
      },
      (err) => {
        if (disposed) return;
        if (isFirestoreTargetConflictError(err)) {
          if (localUnsub) {
            const toUnsub = localUnsub;
            localUnsub = null;
            if (currentUnsub === toUnsub) currentUnsub = null;
            try {
              toUnsub();
            } catch {
              // Ignore teardown error on conflicted listener
            }
          }
          if (retryCount < MAX_RETRIES) {
            retryCount += 1;
            const delayMs = 300 * retryCount + Math.floor(Math.random() * 500);
            if (retryCount === 1) {
              console.warn(
                `Firestore listener target conflict on ${pathLabel}; re-subscribing...`
              );
            }
            retryTimer = setTimeout(() => {
              retryTimer = null;
              attach();
            }, delayMs);
            return;
          }
          console.warn(
            `Firestore listener target conflict persisted on ${pathLabel}; keeping active session without auto-reload.`
          );
          onError(err);
          return;
        }
        onError(err);
      }
    );
    if (disposed) {
      try {
        localUnsub();
      } catch {
        // Ignore
      }
    } else if (localUnsub) {
      currentUnsub = localUnsub;
    }
  };

  attach();

  return () => {
    disposed = true;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (currentUnsub) {
      const toUnsub = currentUnsub;
      currentUnsub = null;
      try {
        toUnsub();
      } catch {
        // Ignore
      }
    }
  };
}

export function subscribeResilientQuery<T = DocumentData>(
  target: Query<T>,
  onNext: (snapshot: QuerySnapshot<T>) => void,
  onError: (error: unknown) => void,
  pathLabel: string
): Unsubscribe {
  return subscribeResilientSnapshot<QuerySnapshot<T>>(
    (next, errCb) => onSnapshot(target, next, errCb),
    onNext,
    onError,
    pathLabel
  );
}

export function subscribeIndexedQueryWithFallback<T = DocumentData>(
  indexedQuery: Query<T>,
  fallbackQuery: Query<T>,
  onNext: (snapshot: QuerySnapshot<T>) => void,
  onError: (error: unknown) => void,
  pathLabel: string
): Unsubscribe {
  let disposed = false;
  let activeUnsub: Unsubscribe | null = null;
  let fellBack = false;

  const attachFallback = () => {
    if (disposed || fellBack) return;
    fellBack = true;
    activeUnsub = subscribeResilientQuery(
      fallbackQuery,
      onNext,
      onError,
      `${pathLabel}:fallback`
    );
  };

  activeUnsub = subscribeResilientQuery(
    indexedQuery,
    onNext,
    (err) => {
      if (disposed) return;
      if (!fellBack && isFirestoreIndexError(err)) {
        if (activeUnsub) {
          const prev = activeUnsub;
          activeUnsub = null;
          try {
            prev();
          } catch {
            // Ignore cleanup failure
          }
        }
        console.info(
          `Firestore index pending for ${pathLabel}; using fallback query until indexes are deployed.`
        );
        attachFallback();
        return;
      }
      onError(err);
    },
    pathLabel
  );

  return () => {
    disposed = true;
    if (activeUnsub) {
      const toUnsub = activeUnsub;
      activeUnsub = null;
      try {
        toUnsub();
      } catch {
        // Ignore cleanup failure
      }
    }
  };
}

export function subscribeResilientDoc<T = DocumentData>(
  target: DocumentReference<T>,
  onNext: (snapshot: DocumentSnapshot<T>) => void,
  onError: (error: unknown) => void,
  pathLabel: string
): Unsubscribe {
  return subscribeResilientSnapshot<DocumentSnapshot<T>>(
    (next, errCb) => onSnapshot(target, next, errCb),
    onNext,
    onError,
    pathLabel
  );
}

export function formatFirestoreUserError(error: unknown, fallback: string): string {
  if (isFirestoreQuotaError(error)) {
    return "Se alcanzó el límite diario gratuito de lecturas de Firestore (plan Spark). El cupo se restablece mañana o podés ampliar el plan en Firebase Console.";
  }
  if (isFirestoreOfflineError(error)) {
    return "Sin conexión momentánea con la nube. Tus datos locales siguen disponibles y se sincronizarán al reconectar.";
  }
  if (isFirestoreTargetConflictError(error)) {
    return "Sincronización local reajustándose con la nube. Recargá si persiste unos segundos.";
  }
  const raw = extractFirestoreErrorMessage(error).trim();
  if (!raw) return fallback;
  return raw;
}

let quotaWarnLogged = false;

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  if (isFirestoreQuotaError(error)) {
    if (!quotaWarnLogged) {
      quotaWarnLogged = true;
      console.warn("Firestore free-tier daily quota reached:", path);
    }
  } else if (isFirestoreTargetConflictError(error)) {
    console.warn("Firestore target ID conflict:", path);
  } else if (isFirestoreOfflineError(error)) {
    console.warn("Firestore offline/unavailable (local-first mode):", path);
  } else {
    console.error("Firestore Error: ", JSON.stringify(errInfo));
  }
  throw new Error(JSON.stringify(errInfo));
}

const SESSION_CONN_KEY = "cavascan_firestore_conn_checked_v1";

export async function testConnection(): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return false;
    }
    if (
      typeof sessionStorage !== "undefined" &&
      sessionStorage.getItem(SESSION_CONN_KEY) === "1"
    ) {
      return true;
    }
    await getDocFromServer(doc(db, "test", "connection"));
    if (typeof sessionStorage !== "undefined") {
      try {
        sessionStorage.setItem(SESSION_CONN_KEY, "1");
      } catch {
        // Ignore
      }
    }
    return true;
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      console.warn("Firestore connection check: operating offline until backend responds.");
      return false;
    }
    return true;
  }
}

if (typeof window !== "undefined") {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    void disableNetwork(db).catch(() => undefined);
  } else {
    void testConnection();
  }

  window.addEventListener("offline", () => {
    void disableNetwork(db).catch(() => undefined);
  });

  window.addEventListener("online", () => {
    void enableNetwork(db)
      .catch(() => undefined)
      .finally(() => {
        void testConnection().catch(() => undefined);
      });
  });
} else {
  void testConnection();
}

export async function ensureUserProfile(user: User): Promise<void> {
  const displayName = (user.displayName || user.email?.split("@")[0] || "Usuario").slice(0, 120);
  const email = (user.email || "").slice(0, 200);
  const fingerprint = `${displayName}|${email}`;
  const storageKey = `cavascan_profile_synced_v2:${user.uid}`;

  if (typeof localStorage !== "undefined") {
    try {
      if (localStorage.getItem(storageKey) === fingerprint) {
        return;
      }
    } catch {
      // Ignore
    }
  }

  const path = `users/${user.uid}`;
  const ref = doc(db, "users", user.uid);

  try {
    let snap = null;
    try {
      const cached = await getDocFromCache(ref);
      if (cached.exists()) {
        snap = cached;
      }
    } catch {
      // Cache miss; fall through to network getDoc
    }
    if (!snap) {
      snap = await getDoc(ref);
    }

    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        email,
        role: "owner",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data() as Record<string, unknown>;
      if (existing.displayName !== displayName || existing.email !== email) {
        await updateDoc(ref, {
          displayName,
          email,
          updatedAt: serverTimestamp(),
        });
      }
    }
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(storageKey, fingerprint);
      } catch {
        // Ignore
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
