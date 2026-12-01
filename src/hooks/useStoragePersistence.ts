import { useCallback, useEffect, useState } from "react";
import {
  getStoragePersistenceSnapshot,
  refreshStorageEstimate,
  requestPersistentStorageNow,
  subscribeStoragePersistence,
  type StoragePersistenceStatus,
} from "../lib/storagePersistence";

export function useStoragePersistence() {
  const [status, setStatus] = useState<StoragePersistenceStatus>(() =>
    getStoragePersistenceSnapshot()
  );
  const [requesting, setRequesting] = useState(false);

  useEffect(() => {
    const unsub = subscribeStoragePersistence(setStatus);
    void refreshStorageEstimate();
    return unsub;
  }, []);

  const requestPersist = useCallback(async () => {
    setRequesting(true);
    try {
      return await requestPersistentStorageNow();
    } finally {
      setRequesting(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    return refreshStorageEstimate();
  }, []);

  return {
    status,
    requesting,
    requestPersist,
    refresh,
  };
}
