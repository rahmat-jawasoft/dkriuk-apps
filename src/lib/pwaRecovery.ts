/**
 * Membersihkan service worker dan CacheStorage lalu memuat ulang halaman.
 * Data toko di IndexedDB/localStorage tidak disentuh.
 */
export async function clearAppCacheAndReload(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    }
  } catch {
    // Lanjutkan pembersihan cache lain walau service worker tidak bisa diakses.
  }
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch {
    // Cache bisa diblokir browser; reload tetap dicoba.
  }
  window.location.reload();
}
