import { useSyncExternalStore } from "react";

/** Registers the service worker (production builds only: in dev it would cache Vite's modules). */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Not fatal: the app works the same without it, it just can't open offline.
    });
  });
}

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** False while the device has no network connection. */
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
