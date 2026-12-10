const ALLOWED_UPSTREAMS: Record<string, string> = {
  'bandung-atcs': 'https://atcs-dishub.bandung.go.id:1990',
  'magelang-restreamer': 'https://restreamer.magelangkota.go.id',
  indramayu: 'https://cctv.indramayukab.go.id',
  balangan: 'https://cctv.balangankab.go.id',
};

const PASS_THROUGH_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
] as const;

const UPSTREAM_TIMEOUT_MS = 12_000;
const MAX_SAME_ORIGIN_REDIRECTS = 2;

export type ProxyTargetResult =
  | { ok: true; targetUrl: string; origin: string }
  | { ok: false; status: number; error: string };

function hasUnsafePathSegment(rawPath: string): boolean {
  if (!rawPath || rawPath.includes('\0') || rawPath.includes('\\') || rawPath.includes('://')) {
    return true;
  }
  const checkSegments = (value: string) =>
    value.split('/').some((seg) => seg === '..' || seg === '.');

  if (checkSegments(rawPath)) return true;
  try {
    const decoded = decodeURIComponent(rawPath);
    if (decoded.includes('\0') || decoded.includes('\\') || checkSegments(decoded)) {
      return true;
    }
  } catch {
    return true;
  }
  return false;
}

export function resolveProxyTarget(requestUrl: string): ProxyTargetResult {
  let parsedReq: URL;
  try {
    parsedReq = new URL(requestUrl);
  } catch {
    return { ok: false, status: 400, error: 'URL permintaan tidak valid.' };
  }

  const slug = (parsedReq.searchParams.get('slug') ?? '').trim().toLowerCase();
  const upstreamBase = ALLOWED_UPSTREAMS[slug];
  if (!upstreamBase) {
    return { ok: false, status: 403, error: 'Host CCTV tidak terdaftar dalam allowlist proxy.' };
  }

  const rawParam = parsedReq.searchParams.get('path') ?? '';
  if (rawParam.startsWith('//')) {
    return { ok: false, status: 400, error: 'Path stream CCTV tidak valid.' };
  }
  const rawPath = rawParam.replace(/^\/+/, '');
  if (hasUnsafePathSegment(rawPath)) {
    return { ok: false, status: 400, error: 'Path stream CCTV tidak valid.' };
  }

  const baseUrl = new URL(upstreamBase);
  const target = new URL(`/${rawPath}`, baseUrl);
  if (target.origin !== baseUrl.origin) {
    return { ok: false, status: 400, error: 'Origin target tidak cocok dengan allowlist.' };
  }

  for (const [key, value] of parsedReq.searchParams.entries()) {
    if (key === 'slug' || key === 'path') continue;
    target.searchParams.append(key, value);
  }

  return { ok: true, targetUrl: target.toString(), origin: baseUrl.origin };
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

  try {
    let currentUrl = resolved.targetUrl;
    let upstream: Response | null = null;

    for (let hop = 0; hop <= MAX_SAME_ORIGIN_REDIRECTS; hop++) {
      upstream = await fetch(currentUrl, {
        headers: forwardHeaders,
        redirect: 'manual',
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        const loc = upstream.headers.get('location');
        if (!loc || hop === MAX_SAME_ORIGIN_REDIRECTS) break;
        const nextUrl = new URL(loc, currentUrl);
        if (nextUrl.origin !== resolved.origin) {
          return new Response('Redirect lintas domain ditolak oleh proxy.', {
            status: 502,
            headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
          });
        }
        currentUrl = nextUrl.toString();
        continue;
      }
      break;
    }

    if (!upstream) {
      return new Response('Upstream CCTV tidak merespons.', { status: 502 });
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
    return new Response('Gagal menghubungi server CCTV upstream.', {
      status: 502,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
}
