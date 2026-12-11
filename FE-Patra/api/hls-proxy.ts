const ALLOWED_HOSTS = new Set<string>([
  'api.bandaacehkota.go.id',
  'atcs-dishub.bandung.go.id',
  'atcs.banjarmasinkota.go.id',
  'atcs.cianjurkab.go.id',
  'atcs.tanahbumbukab.go.id',
  'atcs.tasikmalayakota.go.id',
  'cctv.balangankab.go.id',
  'cctv.dev.banyumaskab.go.id',
  'cctv.indramayukab.go.id',
  'cctv.paserkab.go.id',
  'cctv.pekalongankota.go.id',
  'cctv.pekanbaru.go.id',
  'cctv.serangkota.go.id',
  'cctv.tabalongkab.go.id',
  'cctvjss.jogjakota.go.id',
  'cctvsamarinda.iconpln.co.id',
  'dev.cctv.magelangkota.go.id',
  'dki-jkt.balitower.co.id',
  'eofficev2.bekasikota.go.id',
  'hls.bukittinggikota.go.id',
  'jakcctv.jakarta.go.id',
  'livepantau.semarangkota.go.id',
  'pantausemar.semarangkota.go.id',
  'relay-cctv.mataramkota.go.id',
  'restreamer.kotabogor.go.id',
  'restreamer.magelangkota.go.id',
  'restreamer2.kotabogor.go.id',
  'restreamer3.kotabogor.go.id',
  'restreamer4.kotabogor.go.id',
  'restreamer5.kotabogor.go.id',
  'restreamer6.kotabogor.go.id',
  'restreamer7.kotabogor.go.id',
  'restreamer8.kotabogor.go.id',
  'sintang.go.id',
  'stream.bimakota.go.id',
  'stream.palembang.go.id',
  'stream.rekasadigital.id',
  'streamcctv.padang.go.id',
  'transcode.baliprov.go.id',
  'web.sintang.go.id',
  'wxyz.nganjukkab.go.id',
]);

const PASS_THROUGH_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
] as const;

const UPSTREAM_CONNECT_TIMEOUT_MS = 12_000;
const MAX_ALLOWLISTED_REDIRECTS = 3;

export type ProxyTargetResult =
  | { ok: true; targetUrl: string; hostname: string }
  | { ok: false; status: number; error: string };

export function isAllowedProxyHost(hostname: string): boolean {
  return ALLOWED_HOSTS.has(hostname.trim().toLowerCase());
}

export function buildProxiedHlsUrl(targetUrl: string): string {
  return `/hls-proxy?url=${encodeURIComponent(targetUrl)}`;
}

export function resolveProxyTarget(requestUrl: string): ProxyTargetResult {
  let parsedReq: URL;
  try {
    parsedReq = new URL(requestUrl);
  } catch {
    return { ok: false, status: 400, error: 'URL permintaan tidak valid.' };
  }

  const rawTarget = (parsedReq.searchParams.get('url') ?? '').trim();
  if (!rawTarget) {
    return { ok: false, status: 400, error: 'Parameter url wajib diisi.' };
  }

  let target: URL;
  try {
    target = new URL(rawTarget);
  } catch {
    return { ok: false, status: 400, error: 'URL stream CCTV tidak valid.' };
  }

  if (target.protocol !== 'https:' && target.protocol !== 'http:') {
    return { ok: false, status: 400, error: 'Hanya protokol HTTP/HTTPS yang diizinkan.' };
  }

  if (target.username || target.password) {
    return { ok: false, status: 400, error: 'Kredensial dalam URL tidak diizinkan.' };
  }

  const hostname = target.hostname.toLowerCase();
  if (!isAllowedProxyHost(hostname)) {
    return { ok: false, status: 403, error: 'Host CCTV tidak terdaftar dalam allowlist proxy.' };
  }

  return { ok: true, targetUrl: target.toString(), hostname };
}

function rewriteTargetUri(rawUri: string, baseUrl: string): string {
  const trimmed = rawUri.trim();
  if (!trimmed) return rawUri;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (
      (resolved.protocol === 'https:' || resolved.protocol === 'http:') &&
      isAllowedProxyHost(resolved.hostname)
    ) {
      return buildProxiedHlsUrl(resolved.toString());
    }
  } catch {
    // Biarkan URI yang tidak dapat di-resolve apa adanya
  }
  return rawUri;
}

/**
 * Mengubah seluruh URL segmen, sub-playlist, dan atribut `URI="..."` (`#EXT-X-MAP`, `#EXT-X-KEY`,
 * `#EXT-X-PART`, dll.) pada playlist M3U8 agar seluruh request lanjutan tetap same-origin.
 */
export function rewriteM3u8Playlist(playlistText: string, baseUrl: string): string {
  return playlistText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        if (!trimmed.includes('URI="')) return line;
        return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
          return `URI="${rewriteTargetUri(uri, baseUrl)}"`;
        });
      }
      return rewriteTargetUri(trimmed, baseUrl);
    })
    .join('\n');
}

function isM3u8Response(contentType: string, finalUrl: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('mpegurl') || ct.includes('x-mpegurl')) return true;
  try {
    return new URL(finalUrl).pathname.toLowerCase().endsWith('.m3u8');
  } catch {
    return false;
  }
}

export async function GET(request: Request): Promise<Response> {
  const resolved = resolveProxyTarget(request.url);
  if (!resolved.ok) {
    return new Response(resolved.error, {
      status: resolved.status,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  }

  const forwardHeaders = new Headers();
  const range = request.headers.get('range');
  if (range) forwardHeaders.set('range', range);

  const connectController = new AbortController();
  const onClientAbort = () => connectController.abort();
  request.signal.addEventListener('abort', onClientAbort, { once: true });
  const connectTimer = setTimeout(() => connectController.abort(), UPSTREAM_CONNECT_TIMEOUT_MS);

  try {
    let currentUrl = resolved.targetUrl;
    let upstream: Response | null = null;

    for (let hop = 0; hop <= MAX_ALLOWLISTED_REDIRECTS; hop++) {
      upstream = await fetch(currentUrl, {
        headers: forwardHeaders,
        redirect: 'manual',
        signal: connectController.signal,
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        const loc = upstream.headers.get('location');
        if (!loc || hop === MAX_ALLOWLISTED_REDIRECTS) break;
        const nextUrl = new URL(loc, currentUrl);
        if (
          (nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') ||
          !isAllowedProxyHost(nextUrl.hostname)
        ) {
          return new Response('Redirect ke host di luar allowlist ditolak.', {
            status: 502,
            headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
          });
        }
        currentUrl = nextUrl.toString();
        continue;
      }
      break;
    }

    clearTimeout(connectTimer);

    if (!upstream) {
      return new Response('Upstream CCTV tidak merespons.', { status: 502 });
    }

    const contentType = upstream.headers.get('content-type') ?? '';
    if (upstream.ok && isM3u8Response(contentType, currentUrl)) {
      const rawText = await upstream.text();
      const rewritten = rewriteM3u8Playlist(rawText, currentUrl);
      return new Response(rewritten, {
        status: upstream.status,
        headers: {
          'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
          'cache-control': 'no-store',
        },
      });
    }

    const responseHeaders = new Headers();
    for (const key of PASS_THROUGH_HEADERS) {
      const value = upstream.headers.get(key);
      if (value) responseHeaders.set(key, value);
    }
    responseHeaders.set('cache-control', 'no-store');

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch {
    clearTimeout(connectTimer);
    return new Response('Gagal menghubungi server CCTV upstream.', {
      status: 502,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  } finally {
    request.signal.removeEventListener('abort', onClientAbort);
  }
}
