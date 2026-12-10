import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCctvListUrl,
  buildHlsProxyFallbackUrl,
  clearSavedCctvListViewState,
  clearUnavailableCameras,
  consumeSavedCctvScrollY,
  extractHlsErrorHttpStatus,
  getSavedCctvListViewState,
  getUnavailableCameraIdsSnapshot,
  isCameraUnavailable,
  isFatalHttpStatus,
  isThumbnailFailureFresh,
  markCameraUnavailable,
  paginateList,
  parseCctvListSearchParams,
  resolveCameraThumbnailInitialState,
  resolveCctvReturnPath,
  resolveHlsPlaybackUrl,
  resolveThumbnailGrabStrategy,
  sanitizeCctvPage,
  saveCctvListViewState,
  setBoundedCacheEntry,
  sortCamerasByAvailability,
  subscribeUnavailableCameras,
} from './cameraThumbnailHelpers.ts';

test('resolveThumbnailGrabStrategy selalu memakai mode CORS penuh (termasuk saat flag DB lama needsCorsProxy true)', () => {
  const normal = resolveThumbnailGrabStrategy(
    {
      playbackUrl: 'https://cctv.example.go.id/live/cam1/index.m3u8',
      streamUrl: 'https://cctv.example.go.id/raw/cam1.m3u8',
      streamType: 'hls',
      needsCorsProxy: false,
    },
    'https:',
  );
  assert.deepEqual(normal, {
    canGrab: true,
    startWithCors: true,
    sourceUrl: 'https://cctv.example.go.id/live/cam1/index.m3u8',
  });

  const staleCorsFlagCam = resolveThumbnailGrabStrategy(
    {
      streamUrl: 'https://api.bandaacehkota.go.id/cctv/memfs/cam2.m3u8',
      streamType: 'hls',
      needsCorsProxy: true,
    },
    'https:',
  );
  assert.deepEqual(staleCorsFlagCam, {
    canGrab: true,
    startWithCors: true,
    sourceUrl: 'https://api.bandaacehkota.go.id/cctv/memfs/cam2.m3u8',
  });
});

test('resolveHlsPlaybackUrl & buildHlsProxyFallbackUrl memetakan host bermasalah CORS ke same-origin proxy', () => {
  assert.deepEqual(
    resolveHlsPlaybackUrl(
      'https://restreamer.magelangkota.go.id/memfs/e87d2aad-61a2-464c-b49e-07734a664710.m3u8',
    ),
    {
      url: '/hls-proxy/magelang-restreamer/memfs/e87d2aad-61a2-464c-b49e-07734a664710.m3u8',
      proxied: true,
      corsSafeHost: true,
    },
  );

  const bandungUrl = 'https://atcs-dishub.bandung.go.id:1990/Batununggal/index.m3u8';
  assert.deepEqual(resolveHlsPlaybackUrl(bandungUrl), {
    url: `/hls-proxy?url=${encodeURIComponent(bandungUrl)}`,
    proxied: true,
    corsSafeHost: true,
  });

  const indramayuUrl = 'https://cctv.indramayukab.go.id/hls-stream/0km/index.m3u8';
  assert.deepEqual(resolveHlsPlaybackUrl(indramayuUrl), {
    url: `/hls-proxy?url=${encodeURIComponent(indramayuUrl)}`,
    proxied: true,
    corsSafeHost: true,
  });

  const balanganUrl = 'https://cctv.balangankab.go.id/hls/bundaran-paringin-area/index.m3u8';
  assert.deepEqual(resolveHlsPlaybackUrl(balanganUrl), {
    url: `/hls-proxy?url=${encodeURIComponent(balanganUrl)}`,
    proxied: true,
    corsSafeHost: true,
  });

  const sintangUrl = 'https://web.sintang.go.id/go2rtc/api/stream.m3u8?src=SIMPANG_PERINDAKOP_01';
  assert.deepEqual(resolveHlsPlaybackUrl(sintangUrl), {
    url: `/hls-proxy?url=${encodeURIComponent(sintangUrl)}`,
    proxied: true,
    corsSafeHost: true,
  });

  assert.equal(
    buildHlsProxyFallbackUrl('https://livepantau.semarangkota.go.id/abc/index.m3u8'),
    `/hls-proxy?url=${encodeURIComponent('https://livepantau.semarangkota.go.id/abc/index.m3u8')}`,
  );
  assert.equal(buildHlsProxyFallbackUrl('/hls-proxy?url=abc'), null);
  assert.equal(buildHlsProxyFallbackUrl('javascript:alert(1)'), null);

  const bandungStrategy = resolveThumbnailGrabStrategy(
    {
      streamUrl: bandungUrl,
      streamType: 'hls',
      needsCorsProxy: true,
    },
    'https:',
  );
  assert.deepEqual(bandungStrategy, {
    canGrab: true,
    startWithCors: true,
    sourceUrl: `/hls-proxy?url=${encodeURIComponent(bandungUrl)}`,
  });
});

test('resolveThumbnailGrabStrategy menolak URL kosong, stream non-HLS, dan mixed-content HTTP di HTTPS', () => {
  assert.deepEqual(
    resolveThumbnailGrabStrategy(
      { streamUrl: '   ', streamType: 'hls' },
      'http:',
    ),
    { canGrab: false, reason: 'NO_SOURCE' },
  );

  assert.deepEqual(
    resolveThumbnailGrabStrategy(
      { streamUrl: 'https://cctv.example.go.id/feed.mp4', streamType: 'mp4' },
      'https:',
    ),
    { canGrab: false, reason: 'UNSUPPORTED_STREAM' },
  );

  assert.deepEqual(
    resolveThumbnailGrabStrategy(
      { streamUrl: 'http://103.10.10.10/live/cam.m3u8', streamType: 'hls' },
      'https:',
    ),
    { canGrab: false, reason: 'MIXED_CONTENT' },
  );
});

test('isThumbnailFailureFresh menghormati TTL dan menghapus entri kedaluwarsa atau korup', () => {
  const failed = new Map<string, number>();
  failed.set('cam-1', 1_000);
  failed.set('cam-nan', Number.NaN);
  failed.set('cam-future', 9_000);

  assert.equal(isThumbnailFailureFresh(failed, 'cam-1', 30_000, 60_000), true);
  assert.equal(isThumbnailFailureFresh(failed, 'cam-1', 61_000, 60_000), false);
  assert.equal(failed.has('cam-1'), false);

  assert.equal(isThumbnailFailureFresh(failed, 'cam-nan', 5_000, 60_000), false);
  assert.equal(failed.has('cam-nan'), false);

  assert.equal(isThumbnailFailureFresh(failed, 'cam-future', 5_000, 60_000), false);
  assert.equal(failed.has('cam-future'), false);
});

test('setBoundedCacheEntry membatasi ukuran cache dan mengeluarkan entri terlama', () => {
  const cache = new Map<string, string>();
  setBoundedCacheEntry(cache, 'a', '1', 2);
  setBoundedCacheEntry(cache, 'b', '2', 2);
  setBoundedCacheEntry(cache, 'a', '1-new', 2);
  setBoundedCacheEntry(cache, 'c', '3', 2);

  assert.deepEqual(Array.from(cache.entries()), [
    ['a', '1-new'],
    ['c', '3'],
  ]);
});

test('paginateList membagi 34 item menjadi 3 halaman @12 item serta menangani array kosong dan input di luar batas', () => {
  const cameras = Array.from({ length: 34 }, (_, idx) => `cam-${idx + 1}`);

  const p1 = paginateList(cameras, 1, 12);
  assert.equal(p1.currentPage, 1);
  assert.equal(p1.totalPages, 3);
  assert.equal(p1.totalItems, 34);
  assert.equal(p1.items.length, 12);
  assert.equal(p1.startIndex, 1);
  assert.equal(p1.endIndex, 12);

  const p3 = paginateList(cameras, 3, 12);
  assert.equal(p3.currentPage, 3);
  assert.equal(p3.items.length, 10);
  assert.equal(p3.startIndex, 25);
  assert.equal(p3.endIndex, 34);

  // Edge / failure cases: array kosong, halaman negatif/NaN/kelebihan, pageSize <= 0
  const empty = paginateList([], 2, 12);
  assert.deepEqual(empty, {
    items: [],
    currentPage: 1,
    totalPages: 1,
    totalItems: 0,
    startIndex: 0,
    endIndex: 0,
  });

  const clampedHigh = paginateList(cameras, 99, 12);
  assert.equal(clampedHigh.currentPage, 3);

  const clampedLow = paginateList(cameras, -5, 12);
  assert.equal(clampedLow.currentPage, 1);

  const nanInputs = paginateList(cameras, Number.NaN, 0);
  assert.equal(nanInputs.currentPage, 1);
  assert.equal(nanInputs.totalPages, 34);
  assert.equal(nanInputs.items.length, 1);
});

test('isFatalHttpStatus, extractHlsErrorHttpStatus, dan store unavailableCameraIds menandai & membersihkan kamera 404/offline', () => {
  assert.equal(isFatalHttpStatus(404), true);
  assert.equal(isFatalHttpStatus(503), true);
  assert.equal(isFatalHttpStatus(200), false);
  assert.equal(isFatalHttpStatus(undefined), false);
  assert.equal(extractHlsErrorHttpStatus({ response: { code: 404 } }), 404);
  assert.equal(extractHlsErrorHttpStatus({ response: { code: 0 }, networkDetails: { status: 404 } }), 404);
  assert.equal(extractHlsErrorHttpStatus({}), undefined);

  clearUnavailableCameras();
  let notifications = 0;
  const unsub = subscribeUnavailableCameras(() => {
    notifications += 1;
  });

  markCameraUnavailable('smg-dead-1', 'https://livepantau.semarangkota.go.id/old-uuid/index.m3u8');
  markCameraUnavailable('smg-dead-1', 'https://livepantau.semarangkota.go.id/old-uuid/index.m3u8'); // duplikat tidak memicu notifikasi ulang
  assert.equal(notifications, 1);
  assert.equal(
    isCameraUnavailable(getUnavailableCameraIdsSnapshot(), {
      id: 'smg-dead-1',
      playbackUrl: 'https://livepantau.semarangkota.go.id/old-uuid/index.m3u8',
    }),
    true,
  );
  // Begitu URL rotasi UUID baru diterima dari backend, kamera otomatis tampil lagi
  assert.equal(
    isCameraUnavailable(getUnavailableCameraIdsSnapshot(), {
      id: 'smg-dead-1',
      playbackUrl: 'https://livepantau.semarangkota.go.id/new-uuid/index.m3u8',
    }),
    false,
  );

  clearUnavailableCameras();
  assert.equal(notifications, 2);
  assert.equal(getUnavailableCameraIdsSnapshot().size, 0);
  unsub();
});

test('buildCctvListUrl dan parseCctvListSearchParams menjaga halaman serta filter dengan URL bersih', () => {
  assert.equal(
    buildCctvListUrl({ page: 1, searchQuery: '  ', selectedDistrict: '' }),
    '/satpol/cctv',
  );

  const url = buildCctvListUrl({
    page: 3,
    searchQuery: ' gerbang ',
    selectedDistrict: 'Tanah Abang',
  });
  assert.equal(url, '/satpol/cctv?page=3&q=gerbang&district=Tanah+Abang');

  const parsed = parseCctvListSearchParams(new URLSearchParams(url.split('?')[1]));
  assert.deepEqual(parsed, {
    hasParams: true,
    page: 3,
    searchQuery: 'gerbang',
    selectedDistrict: 'Tanah Abang',
  });

  const emptyParsed = parseCctvListSearchParams(new URLSearchParams());
  assert.deepEqual(emptyParsed, {
    hasParams: false,
    page: 1,
    searchQuery: '',
    selectedDistrict: '',
  });
});

test('saveCctvListViewState dan consumeSavedCctvScrollY memulihkan halaman dan scroll per wilayah', () => {
  clearSavedCctvListViewState();
  saveCctvListViewState({
    regionId: 'reg-jkp',
    page: 2,
    searchQuery: 'pasar',
    selectedDistrict: 'Menteng',
    scrollY: 642.6,
  });

  assert.deepEqual(getSavedCctvListViewState('reg-jkp'), {
    regionId: 'reg-jkp',
    page: 2,
    searchQuery: 'pasar',
    selectedDistrict: 'Menteng',
    scrollY: 643,
  });
  // Wilayah berbeda tidak boleh mewarisi halaman/scroll wilayah sebelumnya
  assert.equal(getSavedCctvListViewState('reg-smg'), null);

  // ScrollY dikonsumsi sekali lalu di-reset ke 0 agar navigasi berikutnya bersih
  assert.equal(consumeSavedCctvScrollY('reg-jkp'), 643);
  assert.equal(consumeSavedCctvScrollY('reg-jkp'), null);
  assert.equal(getSavedCctvListViewState('reg-jkp')?.page, 2);

  clearSavedCctvListViewState();
});

test('sanitizeCctvPage dan parseCctvListSearchParams menolak input halaman korup atau negatif', () => {
  for (const bad of ['abc', '-3', '0', 'NaN', '', null, undefined, Number.POSITIVE_INFINITY]) {
    assert.equal(sanitizeCctvPage(bad), 1);
  }
  assert.equal(sanitizeCctvPage('2.8'), 2);

  const parsedBad = parseCctvListSearchParams(new URLSearchParams('page=-9&q='));
  assert.deepEqual(parsedBad, {
    hasParams: true,
    page: 1,
    searchQuery: '',
    selectedDistrict: '',
  });
});

test('resolveCctvReturnPath menerima path CCTV yang sah dan menolak redirect berbahaya/luar rute', () => {
  const saved = {
    regionId: 'reg-jkp',
    page: 2,
    searchQuery: '',
    selectedDistrict: '',
    scrollY: 320,
  };

  assert.equal(
    resolveCctvReturnPath('/satpol/cctv?page=3&q=pasar', saved),
    '/satpol/cctv?page=3&q=pasar',
  );

  for (const unsafe of [
    'https://evil.com/phish',
    '//evil.com/satpol/cctv',
    '/satpol/laporan',
    'javascript:alert(1)',
    '/satpol/cctv#hash',
  ]) {
    assert.equal(resolveCctvReturnPath(unsafe, saved), '/satpol/cctv?page=2');
    assert.equal(resolveCctvReturnPath(unsafe, null), '/satpol/cctv');
  }
});

test('resolveCameraThumbnailInitialState memisahkan cache failed & snapshot per URL rotasi', () => {
  const thumbnailCache = new Map<string, string>();
  const failedCache = new Map<string, number>();
  const nowMs = 100_000;

  // URL lama gagal & masuk failedCache
  const oldKey = 'smg-310::https://livepantau.semarangkota.go.id/old-uuid/index.m3u8';
  failedCache.set(oldKey, nowMs - 5_000);

  const staleState = resolveCameraThumbnailInitialState({
    cameraId: 'smg-310',
    streamUrl: 'https://livepantau.semarangkota.go.id/old-uuid/index.m3u8',
    thumbnailCache,
    failedCache,
    nowMs,
  });
  assert.equal(staleState.initialStatus, 'offline');
  assert.equal(staleState.initialCapturedUrl, null);

  // Saat URL rotasi baru datang, status harus langsung kembali idle (tidak terblokir failedCache URL lama)
  const rotatedState = resolveCameraThumbnailInitialState({
    cameraId: 'smg-310',
    streamUrl: 'https://livepantau.semarangkota.go.id/new-uuid/index.m3u8',
    thumbnailCache,
    failedCache,
    nowMs,
  });
  assert.equal(rotatedState.initialStatus, 'idle');
  assert.equal(rotatedState.initialCapturedUrl, null);

  // Snapshot cached pada URL baru terbaca sebagai ready, sedangkan URL kosong fallback ke cameraId saja
  thumbnailCache.set(rotatedState.streamKey, 'data:image/jpeg;base64,abc');
  const cachedState = resolveCameraThumbnailInitialState({
    cameraId: 'smg-310',
    streamUrl: 'https://livepantau.semarangkota.go.id/new-uuid/index.m3u8',
    thumbnailCache,
    failedCache,
    nowMs,
  });
  assert.equal(cachedState.initialStatus, 'ready');
  assert.equal(cachedState.initialCapturedUrl, 'data:image/jpeg;base64,abc');

  const emptyUrlState = resolveCameraThumbnailInitialState({
    cameraId: 'smg-310',
    streamUrl: '',
    thumbnailCache,
    failedCache,
    nowMs,
  });
  assert.equal(emptyUrlState.streamKey, 'smg-310');
  assert.equal(emptyUrlState.initialStatus, 'idle');
});

test('sortCamerasByAvailability menempatkan kamera aktif di depan dan unavailable di belakang secara deterministik', () => {
  const input = [
    { id: 'cam-1', playbackUrl: 'https://cctv.example/1.m3u8' },
    { id: 'cam-2', playbackUrl: 'https://cctv.example/2.m3u8' },
    { id: 'cam-3', streamUrl: 'https://cctv.example/3.m3u8' },
    { id: 'cam-4', playbackUrl: 'https://cctv.example/4.m3u8' },
    { id: 'cam-5', playbackUrl: 'https://cctv.example/5.m3u8' },
  ];
  const snapshotBefore = input.map((c) => c.id);

  // Skenario normal: campuran key `id::url` (cam-1) dan legacy key `id` (cam-3)
  const unavailable = new Set<string>([
    'cam-1::https://cctv.example/1.m3u8',
    'cam-3',
  ]);
  const sorted = sortCamerasByAvailability(input, unavailable);

  assert.equal(sorted.length, input.length);
  assert.deepEqual(
    sorted.map((c) => c.id),
    ['cam-2', 'cam-4', 'cam-5', 'cam-1', 'cam-3'],
  );
  // Array input tidak boleh termutasi
  assert.deepEqual(
    input.map((c) => c.id),
    snapshotBefore,
  );
});

test('sortCamerasByAvailability menangani edge case array kosong, snapshot kosong, semua unavailable, dan rotasi URL', () => {
  // Edge case 1a: array kosong
  assert.deepEqual(sortCamerasByAvailability([], new Set(['cam-1'])), []);

  // Edge case 1b: snapshot kosong mengembalikan salinan urutan asli
  const cameras = [
    { id: 'cam-1', playbackUrl: 'https://cctv.example/new-1.m3u8' },
    { id: 'cam-2', playbackUrl: 'https://cctv.example/2.m3u8' },
  ];
  const withEmptySnapshot = sortCamerasByAvailability(cameras, new Set());
  assert.notEqual(withEmptySnapshot, cameras);
  assert.deepEqual(
    withEmptySnapshot.map((c) => c.id),
    ['cam-1', 'cam-2'],
  );

  // Edge case 2: semua kamera unavailable tetap utuh dan urutan relatif asli terjaga
  const allUnavailable = sortCamerasByAvailability(
    cameras,
    new Set([
      'cam-1::https://cctv.example/new-1.m3u8',
      'cam-2::https://cctv.example/2.m3u8',
    ]),
  );
  assert.equal(allUnavailable.length, 2);
  assert.deepEqual(
    allUnavailable.map((c) => c.id),
    ['cam-1', 'cam-2'],
  );

  // Edge case 3: rotasi URL (URL lama cam-1 gagal, tetapi cam-1 kini memakai URL baru & cam-2 gagal)
  const rotatedSnapshot = new Set([
    'cam-1::https://cctv.example/old-1.m3u8',
    'cam-2::https://cctv.example/2.m3u8',
  ]);
  const rotatedSorted = sortCamerasByAvailability(
    [cameras[1], cameras[0]],
    rotatedSnapshot,
  );
  assert.deepEqual(
    rotatedSorted.map((c) => c.id),
    ['cam-1', 'cam-2'],
  );
});
