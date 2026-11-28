import type { CctvCameraDto } from '../interface/index.js';

const PANTAUSEMAR_URL = 'https://pantausemar.semarangkota.go.id/';
const CACHE_TTL_MS = 5 * 60_000;
const PROBE_TIMEOUT_MS = 3_500;
const PROBE_CONCURRENCY = 20;

interface FreshSemarangLink {
  linkId: string;
  name: string;
  url: string;
}

export interface SemarangLiveIndex {
  aliveByLinkId: Map<string, string>;
  deadLinkIds: Set<string>;
  probedAt: number;
}

interface ProbeCacheEntry {
  alive: boolean;
  checkedAt: number;
}

let cachedIndex: SemarangLiveIndex | null = null;
let inFlightIndexPromise: Promise<SemarangLiveIndex | null> | null = null;
const singleUrlProbeCache = new Map<string, ProbeCacheEntry>();

export function extractSemarangLinkId(cameraId: string): string | null {
  const match = cameraId.match(/^smg_(\d+)_/);
  return match ? match[1]! : null;
}

export function isSemarangLivePantauCamera(camera: Pick<CctvCameraDto, 'city' | 'streamUrl' | 'playbackUrl'>): boolean {
  if (camera.city.trim().toLowerCase() === 'kota semarang') return true;
  const url = (camera.playbackUrl || camera.streamUrl || '').toLowerCase();
  return url.includes('livepantau.semarangkota.go.id');
}

export function parsePantauSemarHtml(html: string): FreshSemarangLink[] {
  const match = html.match(/var\s+cctvs\s*=\s*(\[.*?\]);/s);
  if (!match) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(match[1]!);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const links: FreshSemarangLink[] = [];
  const seenLinkIds = new Set<string>();

  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const rawLinks = (item as { links?: unknown }).links;
    if (!Array.isArray(rawLinks)) continue;
    const fallbackOwner = String((item as { owner_name?: unknown }).owner_name ?? '').trim();

    for (const rawLink of rawLinks) {
      if (!rawLink || typeof rawLink !== 'object') continue;
      const linkObj = rawLink as { id?: unknown; name?: unknown; url?: unknown };
      const url = typeof linkObj.url === 'string' ? linkObj.url.trim() : '';
      const linkId = linkObj.id !== undefined && linkObj.id !== null ? String(linkObj.id).trim() : '';
      if (!url || !url.toLowerCase().includes('.m3u8') || !linkId || seenLinkIds.has(linkId)) {
        continue;
      }
      seenLinkIds.add(linkId);
      links.push({
        linkId,
        name: String(linkObj.name ?? fallbackOwner).trim(),
        url,
      });
    }
  }

  return links;
}

async function probeHlsManifestAlive(url: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const cached = singleUrlProbeCache.get(url);
  const now = Date.now();
  if (cached && now - cached.checkedAt < CACHE_TTL_MS) {
    return cached.alive;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) {
      singleUrlProbeCache.set(url, { alive: false, checkedAt: now });
      return false;
    }
    const text = await res.text();
    const alive = text.includes('#EXTM3U');
    singleUrlProbeCache.set(url, { alive, checkedAt: now });
    return alive;
  } catch {
    singleUrlProbeCache.set(url, { alive: false, checkedAt: now });
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function buildSemarangLiveIndex(
  fetchImpl: typeof fetch = fetch,
): Promise<SemarangLiveIndex | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5_000);
  let html: string;
  try {
    const res = await fetchImpl(PANTAUSEMAR_URL, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'PATRA-CCTV-Sync/1.0',
      },
    });
    if (!res.ok) return null;
    html = await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }

  const freshLinks = parsePantauSemarHtml(html);
  if (freshLinks.length === 0) return null;

  const aliveByLinkId = new Map<string, string>();
  const deadLinkIds = new Set<string>();

  for (let i = 0; i < freshLinks.length; i += PROBE_CONCURRENCY) {
    const batch = freshLinks.slice(i, i + PROBE_CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (link) => ({
        link,
        alive: await probeHlsManifestAlive(link.url, fetchImpl),
      })),
    );
    for (const { link, alive } of results) {
      if (alive) {
        aliveByLinkId.set(link.linkId, link.url);
      } else {
        deadLinkIds.add(link.linkId);
      }
    }
  }

  return {
    aliveByLinkId,
    deadLinkIds,
    probedAt: Date.now(),
  };
}

export async function getSemarangLiveIndex(
  fetchImpl: typeof fetch = fetch,
): Promise<SemarangLiveIndex | null> {
  if (cachedIndex && Date.now() - cachedIndex.probedAt < CACHE_TTL_MS) {
    return cachedIndex;
  }
  if (!inFlightIndexPromise) {
    inFlightIndexPromise = buildSemarangLiveIndex(fetchImpl)
      .then((idx) => {
        if (idx) {
          cachedIndex = idx;
        }
        return idx;
      })
      .finally(() => {
        inFlightIndexPromise = null;
      });
  }
  return inFlightIndexPromise;
}

export function clearSemarangLiveCache(): void {
  cachedIndex = null;
  inFlightIndexPromise = null;
  singleUrlProbeCache.clear();
}

export interface LiveStreamResolver {
  filterAndRefreshList(cameras: CctvCameraDto[]): Promise<CctvCameraDto[]>;
  refreshSingle(camera: CctvCameraDto): Promise<CctvCameraDto>;
}

export function createSemarangLiveResolver(options?: {
  getIndex?: () => Promise<SemarangLiveIndex | null>;
  probeUrl?: (url: string) => Promise<boolean>;
}): LiveStreamResolver {
  const getIndex = options?.getIndex ?? (() => getSemarangLiveIndex());
  const probeUrl = options?.probeUrl ?? ((url: string) => probeHlsManifestAlive(url));

  return {
    async filterAndRefreshList(cameras: CctvCameraDto[]): Promise<CctvCameraDto[]> {
      if (cameras.length === 0) return cameras;
      const hasSemarang = cameras.some(isSemarangLivePantauCamera);
      if (!hasSemarang) return cameras;

      const liveIndex = await getIndex();
      if (!liveIndex) return cameras;

      const resolved = await Promise.all(
        cameras.map(async (cam): Promise<CctvCameraDto | null> => {
          if (!isSemarangLivePantauCamera(cam)) return cam;

          const linkId = extractSemarangLinkId(cam.id);
          if (linkId && liveIndex.aliveByLinkId.has(linkId)) {
            const freshUrl = liveIndex.aliveByLinkId.get(linkId)!;
            return {
              ...cam,
              streamUrl: freshUrl,
              playbackUrl: freshUrl,
            };
          }

          if (linkId && liveIndex.deadLinkIds.has(linkId)) {
            return null;
          }

          // Kamera Semarang tanpa padanan linkId (mis. seed pilot lama): cek apakah URL-nya hidup,
          // buang jika 404 agar tidak dipaksa masuk ke daftar CCTV.
          const currentUrl = cam.playbackUrl || cam.streamUrl;
          if (!currentUrl) return null;
          const alive = await probeUrl(currentUrl);
          return alive ? cam : null;
        }),
      );

      return resolved.filter((cam): cam is CctvCameraDto => cam !== null);
    },

    async refreshSingle(camera: CctvCameraDto): Promise<CctvCameraDto> {
      if (!isSemarangLivePantauCamera(camera)) return camera;
      const liveIndex = await getIndex();
      if (!liveIndex) return camera;

      const linkId = extractSemarangLinkId(camera.id);
      if (linkId && liveIndex.aliveByLinkId.has(linkId)) {
        const freshUrl = liveIndex.aliveByLinkId.get(linkId)!;
        return {
          ...camera,
          streamUrl: freshUrl,
          playbackUrl: freshUrl,
        };
      }
      return camera;
    },
  };
}

export const defaultSemarangLiveResolver = createSemarangLiveResolver();
