import { devConsole } from './utils';

/**
 * Register the worker behind push notifications and the offline page. Push
 * subscription waits on `navigator.serviceWorker.ready`, which never settles
 * while nothing is registered.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

  // After load, so installing the worker does not compete with the first paint.
  const register = () => {
    navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      devConsole.error('Service worker registration failed:', error);
    });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
