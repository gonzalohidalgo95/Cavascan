/**
 * Synchronization Service (`src/services/syncService.ts`)
 * Delegates offline/quota-resilient Firebase uploads to `offlineSyncQueue`.
 */

import {
  flushPendingSyncQueue,
  formatPendingSyncNotice,
} from "../lib/offlineSyncQueue";
import type { WineItem } from "../types/wine";

export interface SyncResult {
  success: boolean;
  uploadedCount: number;
  remainingCount: number;
  downloadedCount: number;
  error?: string;
}

export async function syncWithFirebase(
  uid: string,
  getLatestWines?: () => WineItem[],
  options: { force?: boolean } = {}
): Promise<SyncResult> {
  if (!uid) {
    return {
      success: true,
      uploadedCount: 0,
      remainingCount: 0,
      downloadedCount: 0,
    };
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return {
      success: false,
      uploadedCount: 0,
      remainingCount: 0,
      downloadedCount: 0,
      error: formatPendingSyncNotice("offline"),
    };
  }

  const res = await flushPendingSyncQueue(uid, getLatestWines ?? (() => []), options);
  return {
    success: res.remainingCount === 0 && !res.errorKind,
    uploadedCount: res.syncedCount,
    remainingCount: res.remainingCount,
    downloadedCount: 0,
    ...(res.errorMessage ? { error: res.errorMessage } : {}),
  };
}
