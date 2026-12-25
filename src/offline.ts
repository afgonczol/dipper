import { log } from './device/headband';

/**
 * Makes the website installable and able to open without a connection. Done
 * from here rather than in index.html, because a copy of the page opened from
 * disk has neither of these files beside it and doesn't need them.
 */
export function keepOffline(): void {
  if (!import.meta.env.PROD || !location.protocol.startsWith('http')) return;
  for (const [rel, href] of [['manifest', 'manifest.webmanifest'], ['apple-touch-icon', 'icon-192.png']]) {
    const link = document.createElement('link');
    link.rel = rel;
    link.href = href;
    document.head.append(link);
  }
  navigator.serviceWorker?.register('sw.js').catch((error) => log(`Won't open offline: ${error}`));
}
