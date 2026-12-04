import { useEffect, useState } from 'react';

const staticImageModules = import.meta.glob<string>('../assets/images/*.webp', {
  eager: true,
  import: 'default',
});

const decodedUrls = new Set<string>();
let preloadScheduled = false;

function decodeOne(url: string): Promise<void> {
  if (!url || decodedUrls.has(url)) return Promise.resolve();
  return new Promise((resolve) => {
    const img = new Image();
    const done = () => {
      decodedUrls.add(url);
      resolve();
    };
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(done, done);
      } else {
        done();
      }
    };
    img.onerror = done;
    img.src = url;
    if (img.complete && img.naturalWidth > 0) {
      done();
    }
  });
}

/**
 * Preload semua ilustrasi PNG statis di background saat browser idle
 * agar saat pindah halaman gambar sudah ter-decode di memori (0ms pop-in).
 */
export function scheduleStaticAssetPreload(): void {
  if (preloadScheduled || typeof window === 'undefined') return;
  preloadScheduled = true;

  const urls = Object.values(staticImageModules).filter(Boolean);
  const run = () => {
    for (const url of urls) {
      void decodeOne(url);
    }
  };

  const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
    .requestIdleCallback;
  if (typeof ric === 'function') {
    ric(run, { timeout: 1500 });
  } else {
    window.setTimeout(run, 250);
  }
}

/**
 * Tahan render halaman sebentar (maks. maxWaitMs) sampai gambar utama selesai decode
 * agar pengguna tidak masuk halaman dengan kotak gambar masih kosong.
 */
export function useImagesReady(urls: string[], maxWaitMs = 450): boolean {
  const key = urls.filter(Boolean).join('|');
  const allDecoded = urls.every((u) => !u || decodedUrls.has(u));
  const [ready, setReady] = useState(allDecoded);

  useEffect(() => {
    const valid = urls.filter(Boolean);
    if (valid.length === 0 || valid.every((u) => decodedUrls.has(u))) {
      setReady(true);
      return;
    }
    let cancelled = false;
    setReady(false);
    const timer = window.setTimeout(() => {
      if (!cancelled) setReady(true);
    }, maxWaitMs);

    Promise.all(valid.map(decodeOne)).then(() => {
      if (!cancelled) {
        window.clearTimeout(timer);
        setReady(true);
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, maxWaitMs]);

  return ready;
}

/**
 * Pasang fade-in otomatis untuk seluruh <img> yang belum selesai load di DOM.
 * Gambar yang sudah cache/complete langsung tampil tanpa kedip; gambar jaringan
 * masuk mulus (opacity 0 -> 1) begitu load, dengan failsafe 2.5 detik.
 */
export function useGlobalSmoothImages(): void {
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const markImage = (img: HTMLImageElement) => {
      if (img.dataset.patraImg === 'loaded' || img.dataset.noFade === 'true') return;
      if (img.complete && img.naturalWidth > 0) {
        img.dataset.patraImg = 'loaded';
        return;
      }
      img.dataset.patraImg = 'loading';
      window.setTimeout(() => {
        if (img.dataset.patraImg === 'loading') {
          img.dataset.patraImg = 'loaded';
        }
      }, 2500);
    };

    const scanNode = (node: Node) => {
      if (node instanceof HTMLImageElement) {
        markImage(node);
      } else if (node instanceof Element) {
        node.querySelectorAll('img').forEach((el) => markImage(el as HTMLImageElement));
      }
    };

    scanNode(document.body);

    const onLoadOrError = (e: Event) => {
      if (e.target instanceof HTMLImageElement) {
        e.target.dataset.patraImg = 'loaded';
      }
    };

    document.addEventListener('load', onLoadOrError, true);
    document.addEventListener('error', onLoadOrError, true);

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        m.addedNodes.forEach(scanNode);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      document.removeEventListener('load', onLoadOrError, true);
      document.removeEventListener('error', onLoadOrError, true);
      observer.disconnect();
    };
  }, []);
}
