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

const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    setPwaRegistration(registration);
  },
  onNeedRefresh() {
    notifyPwaUpdateAvailable(updateSW);
  },
  onNeedReload() {
    if (isPwaUpdateConfirmedByUser()) {
      window.location.reload();
    }
  },
});

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
