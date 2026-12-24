import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './index.css';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { ConvexAuthProvider } from '@convex-dev/auth/react';
import { ConvexReactClient } from 'convex/react';
import { api } from '@convex/_generated/api';
import { registerServiceWorker } from './lib/serviceWorker';

// Provide a fallback URL for CI environment
const convexUrl =
  import.meta.env.VITE_CONVEX_URL ||
  (import.meta.env.MODE === 'production'
    ? 'https://enchanted-cuttlefish-433.convex.cloud'
    : 'https://localhost:3000');

const convex = new ConvexReactClient(convexUrl);

// A tab left open across a deploy asks for page chunks that no longer exist.
// Reload once to pick up the new build; a second failure in the same minute is a
// real outage, so let the error boundary show it.
window.addEventListener('vite:preloadError', (event) => {
  const key = 'cpk:chunk-reload';
  const last = Number(sessionStorage.getItem(key) || 0);
  if (!navigator.onLine || Date.now() - last < 60_000) return;
  sessionStorage.setItem(key, String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ConvexAuthProvider
      client={convex}
      // Not the default: a tab still running Convex Auth 1 uses that one, and
      // would delete the new session of the other tabs.
      storageNamespace={`v2 ${convex.url}`}
      api={{
        refreshSession: api.auth.refreshSession,
        signOut: api.auth.signOut,
        isAuthenticated: api.auth.isAuthenticated,
      }}
    >
      <I18nextProvider i18n={i18n}>
        <App />
      </I18nextProvider>
    </ConvexAuthProvider>
  </React.StrictMode>,
);

registerServiceWorker();
