import { useCallback, useEffect, useRef, useState } from "react";
import type { WineItem } from "../types/wine";
import {
  clearAllWines,
  clearWineCacheMeta,
  getAllWines,
  getWineCacheMeta,
  setWineCacheMeta,
  syncWinesSnapshotToIndexedDb,
} from "../lib/storage";
import {
  cleanupExpiredEnrichCache,
  clearAllEnrichCache,
} from "../lib/enrichCache";

const SYNC_CHANNEL_NAME = "cavascan_idb_sync_v1";
const SYNC_DEBOUNCE_MS = 400;
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
const VISIBILITY_CLEANUP_MIN_GAP_MS = 5 * 60 * 1000;
const OFFLINE_SYNC_FALLBACK_MS = 2500;

type CrossTabMessage =
  | { type: "wines_updated"; uid: string; tabId: string; at: number }
  | { type: "wines_cleared"; uid: string; tabId: string; at: number };

export interface UseWineCacheSyncOptions {
  uid: string | null;
  authReady: boolean;
  remoteSynced: boolean;
  wines: WineItem[];
  onHydrateWines: (cachedWines: WineItem[]) => void;
  onLegacyLocalWines?: (legacyWines: WineItem[]) => Promise<void> | void;
  onCrossTabWinesUpdated?: (cachedWines: WineItem[]) => void;
}

export interface UseWineCacheSyncReturn {
  hydratedFromCache: boolean;
  flushSyncNow: () => Promise<void>;
  clearWineCache: (options?: { clearEnrich?: boolean }) => Promise<void>;
  runCacheCleanup: () => Promise<void>;
}

export function useWineCacheSync({
  uid,
  authReady,
  remoteSynced,
  wines,
  onHydrateWines,
  onLegacyLocalWines,
  onCrossTabWinesUpdated,
}: UseWineCacheSyncOptions): UseWineCacheSyncReturn {
  const [hydratedUid, setHydratedUid] = useState<string | null>(null);
  const [offlineFallbackUid, setOfflineFallbackUid] = useState<string | null>(null);

  const winesRef = useRef<WineItem[]>(wines);
  winesRef.current = wines;

  const uidRef = useRef<string | null>(uid);
  uidRef.current = uid;

  const remoteSyncedRef = useRef<boolean>(remoteSynced);
  remoteSyncedRef.current = remoteSynced;

  const onHydrateRef = useRef(onHydrateWines);
  onHydrateRef.current = onHydrateWines;

  const onLegacyMigrateRef = useRef(onLegacyLocalWines);
  onLegacyMigrateRef.current = onLegacyLocalWines;

  const onCrossTabUpdatedRef = useRef(onCrossTabWinesUpdated);
  onCrossTabUpdatedRef.current = onCrossTabWinesUpdated;

  const tabIdRef = useRef<string>(
    `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  );
  const channelRef = useRef<BroadcastChannel | null>(null);
  const syncTimerRef = useRef<number | null>(null);
  const syncChainRef = useRef<Promise<void>>(Promise.resolve());
  const dirtyPendingRef = useRef<boolean>(false);
  const lastSyncedSignatureRef = useRef<string>("");
  const lastCleanupAtRef = useRef<number>(0);
  const migratedOrCheckedUidRef = useRef<string | null>(null);

  const buildSnapshotSignature = useCallback((items: WineItem[]): string => {
    if (items.length === 0) return "0";
    // Lightweight signature to skip unnecessary IndexedDB transactions on identical arrays
    return `${items.length}:${items
      .map((w) => `${w.id}@${w.updatedAt}:${w.cantidad}:${w.precio ?? "n"}:${w.enriched ? 1 : 0}:${w.activeImage}`)
      .join("|")}`;
  }, []);

  const broadcastMessage = useCallback((msg: CrossTabMessage) => {
    try {
      channelRef.current?.postMessage(msg);
    } catch {
      // Ignore closed/unsupported BroadcastChannel
    }
  }, []);

  const enqueueSync = useCallback(
    async (items: WineItem[], targetUid: string, force = false): Promise<void> => {
      const signature = buildSnapshotSignature(items);
      if (!force && signature === lastSyncedSignatureRef.current) {
        dirtyPendingRef.current = false;
        return;
      }

      const task = syncChainRef.current
        .catch(() => undefined)
        .then(async () => {
          if (uidRef.current !== targetUid) return;
          const result = await syncWinesSnapshotToIndexedDb(items);
          setWineCacheMeta(targetUid);
          lastSyncedSignatureRef.current = signature;
          dirtyPendingRef.current = false;
          if (result.upserted > 0 || result.deleted > 0) {
            broadcastMessage({
              type: "wines_updated",
              uid: targetUid,
              tabId: tabIdRef.current,
              at: Date.now(),
            });
          }
        })
        .catch(() => {
          // Non-fatal: IndexedDB may be blocked in restricted private browsing modes
        });

      syncChainRef.current = task;
      await task;
    },
    [broadcastMessage, buildSnapshotSignature]
  );

  const flushSyncNow = useCallback(async (): Promise<void> => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    const currentUid = uidRef.current;
    if (!currentUid) return;
    if (hydratedUid !== currentUid) return;
    await enqueueSync(winesRef.current, currentUid, false);
  }, [enqueueSync, hydratedUid]);

  const runCacheCleanup = useCallback(async (): Promise<void> => {
    lastCleanupAtRef.current = Date.now();
    await cleanupExpiredEnrichCache();
  }, []);

  const clearWineCache = useCallback(
    async (options: { clearEnrich?: boolean } = {}): Promise<void> => {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      dirtyPendingRef.current = false;
      lastSyncedSignatureRef.current = "0";
      const activeUid = uidRef.current;

      const task = syncChainRef.current
        .catch(() => undefined)
        .then(async () => {
          await clearAllWines().catch(() => {});
          clearWineCacheMeta();
          if (options.clearEnrich) {
            await clearAllEnrichCache().catch(() => {});
          }
          if (activeUid) {
            broadcastMessage({
              type: "wines_cleared",
              uid: activeUid,
              tabId: tabIdRef.current,
              at: Date.now(),
            });
          }
        });

      syncChainRef.current = task;
      await task;
    },
    [broadcastMessage]
  );

  // 1. Cross-tab synchronization channel
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      channelRef.current = channel;
      channel.onmessage = (event: MessageEvent<CrossTabMessage>) => {
        const msg = event.data;
        if (!msg || msg.tabId === tabIdRef.current) return;
        if (!uidRef.current || msg.uid !== uidRef.current) return;

        if (msg.type === "wines_cleared") {
          lastSyncedSignatureRef.current = "0";
          if (!remoteSyncedRef.current) {
            onCrossTabUpdatedRef.current?.([]);
          }
          return;
        }

        if (msg.type === "wines_updated") {
          void getAllWines().then((cached) => {
            lastSyncedSignatureRef.current = buildSnapshotSignature(cached);
            // Only push into React state if Firestore hasn't taken over or in offline mode
            if (!remoteSyncedRef.current) {
              onCrossTabUpdatedRef.current?.(cached);
            }
          });
        }
      };
    } catch {
      channelRef.current = null;
    }

    return () => {
      if (channel) {
        try {
          channel.close();
        } catch {
          // Ignore
        }
      }
      if (channelRef.current === channel) {
        channelRef.current = null;
      }
    };
  }, [buildSnapshotSignature]);

  // 2. Startup + periodic + visibility-resume cleanup of expired IndexedDB & session caches
  useEffect(() => {
    let cancelled = false;
    const scheduleIdleCleanup = () => {
      if (cancelled) return;
      void runCacheCleanup();
    };

    let idleHandle: number | null = null;
    let timeoutHandle: number | null = null;

    type WindowWithIdle = Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const win: WindowWithIdle | undefined =
      typeof window !== "undefined" ? (window as WindowWithIdle) : undefined;

    if (win && typeof win.requestIdleCallback === "function") {
      idleHandle = win.requestIdleCallback(scheduleIdleCleanup, { timeout: 2500 });
    } else if (win) {
      timeoutHandle = win.setTimeout(scheduleIdleCleanup, 1200);
    }

    const intervalId = window.setInterval(() => {
      void runCacheCleanup();
    }, CLEANUP_INTERVAL_MS);

    const handleVisibilityOrHide = () => {
      if (document.visibilityState === "hidden") {
        if (dirtyPendingRef.current) {
          void flushSyncNow();
        }
        return;
      }
      if (
        document.visibilityState === "visible" &&
        Date.now() - lastCleanupAtRef.current >= VISIBILITY_CLEANUP_MIN_GAP_MS
      ) {
        void runCacheCleanup();
      }
    };

    const handlePageUnload = () => {
      if (dirtyPendingRef.current) {
        void flushSyncNow();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityOrHide);
    window.addEventListener("pagehide", handlePageUnload);
    window.addEventListener("beforeunload", handlePageUnload);

    return () => {
      cancelled = true;
      if (idleHandle !== null && win && typeof win.cancelIdleCallback === "function") {
        win.cancelIdleCallback(idleHandle);
      }
      if (timeoutHandle !== null) {
        window.clearTimeout(timeoutHandle);
      }
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityOrHide);
      window.removeEventListener("pagehide", handlePageUnload);
      window.removeEventListener("beforeunload", handlePageUnload);
    };
  }, [flushSyncNow, runCacheCleanup]);

  // 3. Account-scoped session hydration & legacy migration on login / page reload
  useEffect(() => {
    if (!authReady) return;
    if (!uid) {
      setHydratedUid(null);
      setOfflineFallbackUid(null);
      migratedOrCheckedUidRef.current = null;
      lastSyncedSignatureRef.current = "";
      dirtyPendingRef.current = false;
      return;
    }

    if (migratedOrCheckedUidRef.current === uid) return;
    migratedOrCheckedUidRef.current = uid;

    let active = true;
    let offlineTimer: number | null = null;

    void (async () => {
      const meta = getWineCacheMeta();

      // Different user signed in on the same browser: isolate & purge previous account's local cache
      if (meta && meta.ownerUid !== uid) {
        await clearAllWines().catch(() => {});
        await clearAllEnrichCache().catch(() => {});
        setWineCacheMeta(uid);
        lastSyncedSignatureRef.current = "0";
        if (active) {
          setHydratedUid(uid);
          setOfflineFallbackUid(uid);
        }
        return;
      }

      const localItems = await getAllWines();
      if (!active) return;

      if (meta && meta.ownerUid === uid) {
        // Returning session for the same user: hydrate UI immediately from IndexedDB
        lastSyncedSignatureRef.current = buildSnapshotSignature(localItems);
        if (localItems.length > 0 && !remoteSyncedRef.current && winesRef.current.length === 0) {
          onHydrateRef.current(localItems);
        }
      } else if (!meta) {
        // Legacy browser storage without owner tag: migrate any local items to Firestore once
        if (localItems.length > 0 && onLegacyMigrateRef.current) {
          try {
            await onLegacyMigrateRef.current(localItems);
          } catch {
            // Non-fatal: Firestore listener continues normally
          }
        }
        if (!active) return;
        setWineCacheMeta(uid);
        lastSyncedSignatureRef.current = buildSnapshotSignature(localItems);
        if (localItems.length > 0 && !remoteSyncedRef.current && winesRef.current.length === 0) {
          onHydrateRef.current(localItems);
        }
      }

      if (!active) return;
      setHydratedUid(uid);

      // Enable IndexedDB writes after a brief window even if the device opens offline
      offlineTimer = window.setTimeout(() => {
        if (active) {
          setOfflineFallbackUid(uid);
        }
      }, OFFLINE_SYNC_FALLBACK_MS);
    })();

    return () => {
      active = false;
      if (offlineTimer !== null) {
        window.clearTimeout(offlineTimer);
      }
    };
  }, [authReady, buildSnapshotSignature, uid]);

  // 4. Automatic debounced differential sync to IndexedDB whenever wines change
  const canPersistToIndexedDb =
    Boolean(authReady && uid && hydratedUid === uid) &&
    (remoteSynced || offlineFallbackUid === uid);

  useEffect(() => {
    if (!canPersistToIndexedDb || !uid) return;

    const nextSig = buildSnapshotSignature(wines);
    if (nextSig === lastSyncedSignatureRef.current) {
      dirtyPendingRef.current = false;
      return;
    }

    dirtyPendingRef.current = true;
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
    }

    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = null;
      void enqueueSync(wines, uid, false);
    }, SYNC_DEBOUNCE_MS);

    return () => {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    };
  }, [buildSnapshotSignature, canPersistToIndexedDb, enqueueSync, uid, wines]);

  return {
    hydratedFromCache: Boolean(uid && hydratedUid === uid),
    flushSyncNow,
    clearWineCache,
    runCacheCleanup,
  };
}
