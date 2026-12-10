export const FAILED_CACHE_TTL_MS = 60_000;
export const MAX_THUMBNAIL_CACHE_ENTRIES = 60;
const LEGACY_UNAVAILABLE_STORAGE_KEY = 'patra_unavailable_cameras_v1';
const UNAVAILABLE_STORAGE_KEY = 'patra_unavailable_cameras_v2';
const UNAVAILABLE_TTL_MS = 10 * 60_000;

export function buildUnavailableCameraKey(cameraId: string, streamUrl?: string): string {
  const id = cameraId.trim();
  const url = streamUrl?.trim() ?? '';
  return url ? `${id}::${url}` : id;
}

function loadPersistedUnavailableMap(nowMs = Date.now()): Map<string, number> {
  const result = new Map<string, number>();
  if (typeof window === 'undefined') return result;
  try {
    // Hapus cache v1 lama (yang hanya memakai camera.id tanpa URL sehingga mengunci kamera pasca rotasi UUID)
    window.sessionStorage.removeItem(LEGACY_UNAVAILABLE_STORAGE_KEY);
    const raw = window.sessionStorage.getItem(UNAVAILABLE_STORAGE_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return result;
    for (const [key, ts] of Object.entries(parsed)) {
      if (typeof ts === 'number' && Number.isFinite(ts) && nowMs >= ts && nowMs - ts < UNAVAILABLE_TTL_MS) {
        result.set(key, ts);
      }
    }
  } catch {
    // Abaikan keterbatasan storage browser
  }
  return result;
}

function persistUnavailableMap(entries: Map<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    if (entries.size === 0) {
      window.sessionStorage.removeItem(UNAVAILABLE_STORAGE_KEY);
      return;
    }
    const obj: Record<string, number> = {};
    for (const [key, ts] of entries) {
      obj[key] = ts;
    }
    window.sessionStorage.setItem(UNAVAILABLE_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Abaikan keterbatasan storage browser
  }
}

// Reactive session-level set of unavailable camera+URL keys so rotated UUIDs reappear automatically.
const unavailableTimestamps = loadPersistedUnavailableMap();
let unavailableCameraIds = new Set<string>(unavailableTimestamps.keys());
const unavailableListeners = new Set<() => void>();

function notifyUnavailableListeners(): void {
  for (const listener of unavailableListeners) {
    listener();
  }
}

export function isFatalHttpStatus(code?: number): boolean {
  return typeof code === 'number' && Number.isFinite(code) && code >= 400;
}

export function extractHlsErrorHttpStatus(data: unknown): number | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const record = data as {
    response?: { code?: unknown };
    networkDetails?: { status?: unknown };
  };
  const fromResponse = record.response?.code;
  if (typeof fromResponse === 'number' && Number.isFinite(fromResponse) && fromResponse > 0) {
    return fromResponse;
  }
  const fromNetwork = record.networkDetails?.status;
  if (typeof fromNetwork === 'number' && Number.isFinite(fromNetwork) && fromNetwork > 0) {
    return fromNetwork;
  }
  return undefined;
}

export function markCameraUnavailable(cameraId: string, streamUrl?: string): void {
  const key = buildUnavailableCameraKey(cameraId, streamUrl);
  if (!key || unavailableCameraIds.has(key)) return;
  unavailableTimestamps.set(key, Date.now());
  persistUnavailableMap(unavailableTimestamps);
  const next = new Set(unavailableCameraIds);
  next.add(key);
  unavailableCameraIds = next;
  notifyUnavailableListeners();
}

export function isCameraUnavailable(
  snapshot: ReadonlySet<string>,
  camera: { id: string; playbackUrl?: string; streamUrl?: string },
): boolean {
  if (snapshot.size === 0) return false;
  const id = camera.id.trim();
  if (snapshot.has(id)) return true;
  const url = (camera.playbackUrl || camera.streamUrl || '').trim();
  return url ? snapshot.has(buildUnavailableCameraKey(id, url)) : false;
}

/**
 * Mengurutkan kamera secara deterministik tanpa menghapus satu pun elemen:
 * kamera aktif/normal ditempatkan di urutan depan, sedangkan kamera yang
 * tercatat gagal/unavailable pada snapshot ditempatkan di urutan belakang
 * dengan menjaga urutan relatif asli masing-masing kelompok.
 */
export function sortCamerasByAvailability<
  T extends { id: string; playbackUrl?: string; streamUrl?: string },
>(cameras: readonly T[], unavailableSnapshot: ReadonlySet<string>): T[] {
  if (cameras.length <= 1 || unavailableSnapshot.size === 0) {
    return [...cameras];
  }
  const active: T[] = [];
  const unavailable: T[] = [];
  for (const camera of cameras) {
    if (isCameraUnavailable(unavailableSnapshot, camera)) {
      unavailable.push(camera);
    } else {
      active.push(camera);
    }
  }
  return [...active, ...unavailable];
}

export function clearUnavailableCameras(): void {
  if (unavailableCameraIds.size === 0 && unavailableTimestamps.size === 0) return;
  unavailableTimestamps.clear();
  persistUnavailableMap(unavailableTimestamps);
  unavailableCameraIds = new Set<string>();
  notifyUnavailableListeners();
}

export function getUnavailableCameraIdsSnapshot(): ReadonlySet<string> {
  return unavailableCameraIds;
}

export function subscribeUnavailableCameras(listener: () => void): () => void {
  unavailableListeners.add(listener);
  return () => {
    unavailableListeners.delete(listener);
  };
}

export type ThumbnailGrabStrategy =
  | {
      canGrab: true;
      startWithCors: boolean;
      sourceUrl: string;
    }
  | {
      canGrab: false;
      reason: 'NO_SOURCE' | 'UNSUPPORTED_STREAM' | 'MIXED_CONTENT';
    };

/**
 * Inserts or refreshes a bounded cache entry and evicts oldest keys beyond `maxEntries`.
 */
export function setBoundedCacheEntry<K, V>(
  cache: Map<K, V>,
  key: K,
  value: V,
  maxEntries = MAX_THUMBNAIL_CACHE_ENTRIES,
): void {
  const limit = Math.max(1, Math.floor(maxEntries));
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, value);
  while (cache.size > limit) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

/**
 * Returns true if a failed thumbnail attempt is still within its cooldown TTL;
 * evicts expired or corrupted timestamps so the thumbnail can retry automatically.
 */
export function isThumbnailFailureFresh(
  failedCache: Map<string, number>,
  cacheKey: string,
  nowMs = Date.now(),
  ttlMs = FAILED_CACHE_TTL_MS,
): boolean {
  const failedAt = failedCache.get(cacheKey);
  if (failedAt === undefined) return false;
  if (
    !Number.isFinite(failedAt) ||
    failedAt <= 0 ||
    !Number.isFinite(nowMs) ||
    nowMs < failedAt ||
    nowMs - failedAt >= ttlMs
  ) {
    failedCache.delete(cacheKey);
    return false;
  }
  return true;
}

export interface CameraThumbnailInitialState {
  streamKey: string;
  initialCapturedUrl: string | null;
  initialStatus: 'idle' | 'ready' | 'offline';
}

/**
 * Menentukan key cache & status awal thumbnail berdasarkan `cameraId + streamUrl`,
 * sehingga rotasi URL stream (mis. Semarang UUID) otomatis melewati cache gagal/gambar URL lama.
 */
export function resolveCameraThumbnailInitialState(params: {
  cameraId: string;
  streamUrl?: string | null;
  thumbnailUrl?: string | null;
  thumbnailCache: Map<string, string>;
  failedCache: Map<string, number>;
  nowMs?: number;
}): CameraThumbnailInitialState {
  const streamKey = buildUnavailableCameraKey(
    params.cameraId,
    params.streamUrl ?? undefined,
  );
  const directThumbnail = params.thumbnailUrl?.trim() || null;
  const cachedDataUrl = directThumbnail ?? params.thumbnailCache.get(streamKey) ?? null;

  if (cachedDataUrl) {
    return {
      streamKey,
      initialCapturedUrl: cachedDataUrl,
      initialStatus: 'ready',
    };
  }

  if (isThumbnailFailureFresh(params.failedCache, streamKey, params.nowMs)) {
    return {
      streamKey,
      initialCapturedUrl: null,
      initialStatus: 'offline',
    };
  }

  return {
    streamKey,
    initialCapturedUrl: null,
    initialStatus: 'idle',
  };
}

const STATIC_EDGE_HLS_PROXIES: ReadonlyArray<{
  host: string;
  prefix: string;
}> = [
  {
    host: 'restreamer.magelangkota.go.id',
    prefix: '/hls-proxy/magelang-restreamer',
  },
];

// Host Pemda yang tanpa/duplikat header CORS atau redirect lintas-origin -> langsung lewat `/hls-proxy?url=...`
const FUNCTION_PROXIED_HLS_HOSTS = new Set<string>([
  'atcs-dishub.bandung.go.id',
  'cctv.indramayukab.go.id',
  'cctv.balangankab.go.id',
  'web.sintang.go.id',
  'transcode.baliprov.go.id',
]);

export interface ResolvedHlsUrl {
  url: string;
  proxied: boolean;
  corsSafeHost: boolean;
}

/**
 * Membangun URL fallback same-origin `/hls-proxy?url=...` untuk stream HTTP/HTTPS eksternal
 * bila koneksi langsung di browser gagal akibat CORS atau mixed-content.
 */
export function buildHlsProxyFallbackUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('/hls-proxy')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return `/hls-proxy?url=${encodeURIComponent(trimmed)}`;
  } catch {
    return null;
  }
}

/**
 * Mengubah URL stream HLS dari host Pemda yang tidak mengirim / menduplikasi header CORS
 * ke rute same-origin proxy (`/hls-proxy/...`) agar `hls.js`, kanvas YOLO AI, dan Capture berjalan penuh.
 */
export function resolveHlsPlaybackUrl(rawUrl: string): ResolvedHlsUrl {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { url: '', proxied: false, corsSafeHost: false };
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();

    for (const entry of STATIC_EDGE_HLS_PROXIES) {
      if (host === entry.host) {
        return {
          url: `${entry.prefix}${parsed.pathname}${parsed.search}`,
          proxied: true,
          corsSafeHost: true,
        };
      }
    }

    if (FUNCTION_PROXIED_HLS_HOSTS.has(host)) {
      return {
        url: `/hls-proxy?url=${encodeURIComponent(trimmed)}`,
        proxied: true,
        corsSafeHost: true,
      };
    }

    return {
      url: trimmed,
      proxied: false,
      corsSafeHost: true,
    };
  } catch {
    // URL relatif atau tidak valid, kembalikan apa adanya
  }

  const isProxied = trimmed.startsWith('/hls-proxy');
  return {
    url: trimmed,
    proxied: isProxied,
    corsSafeHost: isProxied,
  };
}

/**
 * Resolves how `CameraThumbnail` should connect to a camera stream, routing hosts with
 * missing/duplicate CORS headers through the same-origin HLS proxy so canvas capture works.
 */
export function resolveThumbnailGrabStrategy(
  camera: {
    playbackUrl?: string;
    streamUrl: string;
    streamType: string;
    needsCorsProxy?: boolean;
  },
  pageProtocol = typeof window !== 'undefined' ? window.location.protocol : 'http:',
): ThumbnailGrabStrategy {
  const rawSourceUrl = (camera.playbackUrl || camera.streamUrl || '').trim();
  if (!rawSourceUrl) {
    return { canGrab: false, reason: 'NO_SOURCE' };
  }
  if (camera.streamType !== 'hls') {
    return { canGrab: false, reason: 'UNSUPPORTED_STREAM' };
  }

  const resolved = resolveHlsPlaybackUrl(rawSourceUrl);
  if (!resolved.proxied && pageProtocol === 'https:' && resolved.url.startsWith('http://')) {
    return { canGrab: false, reason: 'MIXED_CONTENT' };
  }

  return {
    canGrab: true,
    startWithCors: true,
    sourceUrl: resolved.url,
  };
}

export interface PaginatedSlice<T> {
  items: T[];
  currentPage: number;
  totalPages: number;
  totalItems: number;
  startIndex: number;
  endIndex: number;
}

/**
 * Slices a list deterministically for client-side pagination with safe bounds.
 */
export function paginateList<T>(
  items: readonly T[],
  page: number,
  pageSize: number,
): PaginatedSlice<T> {
  const safePageSize = Number.isFinite(pageSize) && pageSize >= 1 ? Math.floor(pageSize) : 1;
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const rawPage = Number.isFinite(page) ? Math.floor(page) : 1;
  const currentPage = Math.min(totalPages, Math.max(1, rawPage));
  const offset = (currentPage - 1) * safePageSize;
  const slice = items.slice(offset, offset + safePageSize);

  return {
    items: slice,
    currentPage,
    totalPages,
    totalItems,
    startIndex: totalItems === 0 ? 0 : offset + 1,
    endIndex: offset + slice.length,
  };
}

export interface CctvListViewState {
  regionId: string;
  page: number;
  searchQuery: string;
  selectedDistrict: string;
  scrollY: number;
}

export interface ParsedCctvListParams {
  hasParams: boolean;
  page: number;
  searchQuery: string;
  selectedDistrict: string;
}

let savedCctvListState: CctvListViewState | null = null;

/**
 * Menormalkan nomor halaman daftar CCTV menjadi bilangan bulat >= 1.
 */
export function sanitizeCctvPage(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : Number.NaN;
  if (!Number.isFinite(num) || num < 1) {
    return 1;
  }
  return Math.floor(num);
}

export function parseCctvListSearchParams(params: URLSearchParams): ParsedCctvListParams {
  const hasParams = params.has('page') || params.has('q') || params.has('district');
  return {
    hasParams,
    page: sanitizeCctvPage(params.get('page')),
    searchQuery: params.get('q') ?? '',
    selectedDistrict: params.get('district') ?? '',
  };
}

export function buildCctvListSearchParams(state: {
  page: number;
  searchQuery: string;
  selectedDistrict: string;
}): URLSearchParams {
  const params = new URLSearchParams();
  const safePage = sanitizeCctvPage(state.page);
  if (safePage > 1) {
    params.set('page', String(safePage));
  }
  const q = state.searchQuery.trim();
  if (q) {
    params.set('q', q);
  }
  const district = state.selectedDistrict.trim();
  if (district) {
    params.set('district', district);
  }
  return params;
}

export function buildCctvListUrl(state: {
  page: number;
  searchQuery: string;
  selectedDistrict: string;
}): string {
  const qs = buildCctvListSearchParams(state).toString();
  return qs ? `/satpol/cctv?${qs}` : '/satpol/cctv';
}

export function saveCctvListViewState(state: CctvListViewState): void {
  savedCctvListState = {
    regionId: state.regionId,
    page: sanitizeCctvPage(state.page),
    searchQuery: state.searchQuery,
    selectedDistrict: state.selectedDistrict,
    scrollY: Number.isFinite(state.scrollY) && state.scrollY > 0 ? Math.round(state.scrollY) : 0,
  };
}

export function getSavedCctvListViewState(regionId?: string | null): CctvListViewState | null {
  if (!savedCctvListState) return null;
  if (regionId && savedCctvListState.regionId !== regionId) {
    return null;
  }
  return { ...savedCctvListState };
}

export function consumeSavedCctvScrollY(regionId?: string | null): number | null {
  if (!savedCctvListState) return null;
  if (regionId && savedCctvListState.regionId !== regionId) {
    return null;
  }
  if (savedCctvListState.scrollY <= 0) {
    return null;
  }
  const y = savedCctvListState.scrollY;
  savedCctvListState = { ...savedCctvListState, scrollY: 0 };
  return y;
}

export function clearSavedCctvListViewState(): void {
  savedCctvListState = null;
}

const SAFE_CCTV_LIST_PATH_RE = /^\/satpol\/cctv(\?[^#]*)?$/;

/**
 * Memvalidasi path kembali ke daftar CCTV agar tidak menerima URL eksternal / route lain.
 */
export function resolveCctvReturnPath(
  candidateReturnTo: unknown,
  savedState?: CctvListViewState | null,
): string {
  if (typeof candidateReturnTo === 'string' && SAFE_CCTV_LIST_PATH_RE.test(candidateReturnTo)) {
    return candidateReturnTo;
  }
  if (savedState) {
    return buildCctvListUrl(savedState);
  }
  return '/satpol/cctv';
}
