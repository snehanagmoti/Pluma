// Registers the offline service worker in production builds only (in dev it
// would cache modules Vite is still changing), and clears the offline reading
// cache when the reader signs out on this device.
export const registerServiceWorker = () => {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
  window.addEventListener("pluma:logout", () => {
    navigator.serviceWorker.controller?.postMessage({ type: "clear-reading-cache" });
  });
};
