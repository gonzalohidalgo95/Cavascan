import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import {
  isPwaUpdateConfirmedByUser,
  notifyPwaUpdateAvailable,
  setPwaRegistration,
} from './lib/pwaUpdate';
import {initStoragePersistenceProtection} from './lib/storagePersistence';
import './index.css';

void initStoragePersistenceProtection();

const hadInitialSwController =
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  Boolean(navigator.serviceWorker.controller);

if (import.meta.env.DEV) {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker
      .getRegistrations()
      .then(async (regs) => {
        if (regs.length === 0) return;
        await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
        if (typeof caches !== 'undefined') {
          const keys = await caches.keys().catch(() => []);
          await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
        }
        try {
          if (!sessionStorage.getItem('cavascan_dev_sw_cleaned')) {
            sessionStorage.setItem('cavascan_dev_sw_cleaned', '1');
            window.location.reload();
          }
        } catch {
          // Ignore storage errors
        }
      })
      .catch(() => undefined);
  }
} else {
  let swReloadTriggered = false;
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadInitialSwController || swReloadTriggered) return;
      try {
        const lastReload = Number(
          sessionStorage.getItem('cavascan_sw_reloaded_at') || '0'
        );
        if (Date.now() - lastReload < 5000) return;
        sessionStorage.setItem('cavascan_sw_reloaded_at', String(Date.now()));
      } catch {
        // Ignore storage errors
      }
      swReloadTriggered = true;
      window.location.reload();
    });
  }

  const updateSW = registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      setPwaRegistration(registration);
      if (registration) {
        void registration.update().catch(() => undefined);
        if (typeof document !== 'undefined') {
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              void registration.update().catch(() => undefined);
            }
          });
        }
      }
    },
    onNeedRefresh() {
      notifyPwaUpdateAvailable(updateSW);
      void updateSW(true).catch(() => undefined);
    },
    onNeedReload() {
      if (isPwaUpdateConfirmedByUser() || hadInitialSwController) {
        window.location.reload();
      }
    },
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
