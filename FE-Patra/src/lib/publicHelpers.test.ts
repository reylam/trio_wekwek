import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPublicAuditStages,
  containsPublicPhotoLeak,
  formatWibClockTime,
  normalizeCityParam,
  partitionCitySuggestions,
  resolvePublicTimelineRow,
  toLeafletPolygonLatLngs,
} from './publicHelpers.ts';

test('normalizeCityParam menormalkan nama kota valid dan mengubah nilai kosong/all menjadi undefined', () => {
  assert.equal(normalizeCityParam('  Kota Semarang  '), 'Kota Semarang');
  assert.equal(normalizeCityParam(''), undefined);
  assert.equal(normalizeCityParam('   '), undefined);
  assert.equal(normalizeCityParam('all'), undefined);
  assert.equal(normalizeCityParam('Semua Kota'), undefined);
  assert.equal(normalizeCityParam(null), undefined);
});

test('toLeafletPolygonLatLngs membalik [lng, lat] menjadi [lat, lng] dan menyaring titik korup', () => {
  const valid = toLeafletPolygonLatLngs([
    [110.42, -6.99],
    [110.425, -6.991],
    [110.422, -6.995],
  ]);
  assert.deepEqual(valid, [
    [-6.99, 110.42],
    [-6.991, 110.425],
    [-6.995, 110.422],
  ]);

  // Koordinat di luar rentang atau < 3 titik valid ditolak dengan aman
  const corrupted = toLeafletPolygonLatLngs([
    [110.42, -6.99],
    [999, -6.99],
    [110.422, Number.NaN],
    [110.423, -6.994],
  ]);
  assert.deepEqual(corrupted, []);
});

test('buildPublicAuditStages menghasilkan status 3 tahap SDG 16 untuk seluruh ReportStatus', () => {
  const validatedStages = buildPublicAuditStages({
    id: 'rep-1',
    reportCode: 'PTR-202611-001',
    city: 'Kota Semarang',
    address: 'Jl. Pandanaran',
    status: 'VALIDATED',
    detectedAt: '2026-11-23T02:00:00.000Z',
    actionSubmittedAt: '2026-11-23T02:20:00.000Z',
    validatedAt: '2026-11-23T02:45:00.000Z',
    responseSlaMinutes: 20,
    relocationSiteName: 'Selter Taman KB',
  });
  assert.deepEqual(
    validatedStages.map((s) => s.state),
    ['done', 'done', 'done'],
  );

  const pendingValidationStages = buildPublicAuditStages({
    id: 'rep-2',
    reportCode: 'PTR-202611-002',
    city: 'Kota Semarang',
    address: 'Jl. Pemuda',
    status: 'PENDING_VALIDATION',
    detectedAt: '2026-11-23T02:00:00.000Z',
    actionSubmittedAt: '2026-11-23T02:15:00.000Z',
    validatedAt: null,
    responseSlaMinutes: 15,
    relocationSiteName: null,
  });
  assert.deepEqual(
    pendingValidationStages.map((s) => s.state),
    ['done', 'done', 'active'],
  );

  const revisionStages = buildPublicAuditStages({
    id: 'rep-3',
    reportCode: 'PTR-202611-003',
    city: 'Kota Jakarta Pusat',
    address: 'Jl. M.H. Thamrin',
    status: 'NEEDS_REVISION',
    detectedAt: '2026-11-23T02:00:00.000Z',
    actionSubmittedAt: '2026-11-23T02:30:00.000Z',
    validatedAt: null,
    responseSlaMinutes: 30,
    relocationSiteName: null,
  });
  assert.deepEqual(
    revisionStages.map((s) => s.state),
    ['done', 'active', 'revision'],
  );

  const needActionStages = buildPublicAuditStages({
    id: 'rep-4',
    reportCode: 'PTR-202611-004',
    city: 'Kota Jakarta Pusat',
    address: 'Jl. Kebon Sirih',
    status: 'NEED_ACTION',
    detectedAt: '2026-11-23T02:00:00.000Z',
    actionSubmittedAt: null,
    validatedAt: null,
    responseSlaMinutes: null,
    relocationSiteName: null,
  });
  assert.deepEqual(
    needActionStages.map((s) => s.state),
    ['done', 'active', 'pending'],
  );
});

test('containsPublicPhotoLeak mendeteksi kebocoran URL foto pada struktur bersarang', () => {
  const safePayload = {
    hotspots: [{ id: 'h1', reportCode: 'PTR-1', address: 'Jl. Sudirman' }],
    items: [{ id: 'a1', status: 'VALIDATED' }],
  };
  assert.equal(containsPublicPhotoLeak(safePayload), false);

  const leakyBefore = {
    hotspots: [{ id: 'h1', beforeImageUrl: 'https://supabase.co/raw.jpg' }],
  };
  assert.equal(containsPublicPhotoLeak(leakyBefore), true);

  const leakyAfter = {
    nested: [{ afterImageUrl: 'https://supabase.co/after.jpg' }],
  };
  assert.equal(containsPublicPhotoLeak(leakyAfter), true);
});

test('partitionCitySuggestions memprioritaskan saran yang cocok sambil tetap menyertakan sisa daftar kota', () => {
  const cities = [
    {
      id: '1',
      code: 'padang',
      city: 'Kota Padang',
      province: 'Sumatera Barat',
      centerLat: -0.947,
      centerLng: 100.417,
      defaultZoom: 13,
    },
    {
      id: '2',
      code: 'semarang',
      city: 'Kota Semarang',
      province: 'Jawa Tengah',
      centerLat: -6.984,
      centerLng: 110.409,
      defaultZoom: 13,
    },
    {
      id: '3',
      code: 'bandung',
      city: 'Kota Bandung',
      province: 'Jawa Barat',
      centerLat: -6.917,
      centerLng: 107.619,
      defaultZoom: 13,
    },
  ];

  const empty = partitionCitySuggestions(cities, '   ');
  assert.equal(empty.hasQuery, false);
  assert.equal(empty.suggestions.length, 0);
  assert.equal(empty.others.length, 3);

  const byCity = partitionCitySuggestions(cities, 'padang');
  assert.equal(byCity.hasQuery, true);
  assert.deepEqual(
    byCity.suggestions.map((c) => c.city),
    ['Kota Padang'],
  );
  assert.equal(byCity.others.length, 2);

  const byProvince = partitionCitySuggestions(cities, 'jawa');
  assert.deepEqual(
    byProvince.suggestions.map((c) => c.city),
    ['Kota Bandung', 'Kota Semarang'],
  );
  assert.deepEqual(
    byProvince.others.map((c) => c.city),
    ['Kota Padang'],
  );
});

test('formatWibClockTime memformat ISO valid menjadi HH:mm WIB dan menolak input kosong/korup', () => {
  assert.equal(formatWibClockTime('2026-11-23T01:19:00.000Z'), '08:19 WIB');
  assert.equal(formatWibClockTime('2026-11-23T07:32:00.000Z'), '14:32 WIB');
  assert.equal(formatWibClockTime(null), '-');
  assert.equal(formatWibClockTime('invalid-date'), '-');
});

test('resolvePublicTimelineRow memetakan keempat status laporan ke kolom Timeline secara valid', () => {
  const validated = resolvePublicTimelineRow({
    id: 't1',
    reportCode: 'PTR-202611-001',
    city: 'Kota Jakarta Barat',
    address: 'Jl. Raya Kb. Jeruk, Kemanggisan',
    status: 'VALIDATED',
    detectedAt: '2026-11-23T01:19:00.000Z',
    actionSubmittedAt: '2026-11-23T03:21:00.000Z',
    validatedAt: '2026-11-23T07:32:00.000Z',
    responseSlaMinutes: 122,
    relocationSiteName: null,
  });
  assert.deepEqual(validated, {
    location: 'Jl. Raya Kb. Jeruk, Kemanggisan',
    detectedTime: '08:19 WIB',
    satpol: { text: '10:21 WIB', tone: 'primary' },
    dinas: { text: '14:32 WIB', tone: 'primary' },
  });

  const pendingCheck = resolvePublicTimelineRow({
    id: 't2',
    reportCode: 'PTR-202611-002',
    city: 'Kota Semarang',
    address: 'Jl. Pandanaran',
    status: 'PENDING_VALIDATION',
    detectedAt: '2026-11-23T01:19:00.000Z',
    actionSubmittedAt: '2026-11-23T03:21:00.000Z',
    validatedAt: null,
    responseSlaMinutes: 122,
    relocationSiteName: null,
  });
  assert.equal(pendingCheck.satpol.tone, 'primary');
  assert.deepEqual(pendingCheck.dinas, {
    text: 'Sedang Dalam Pengecekan',
    tone: 'amber',
  });

  const needsRevision = resolvePublicTimelineRow({
    id: 't3',
    reportCode: 'PTR-202611-003',
    city: 'Kota Semarang',
    address: '',
    status: 'NEEDS_REVISION',
    detectedAt: '2026-11-23T01:19:00.000Z',
    actionSubmittedAt: '2026-11-23T03:21:00.000Z',
    validatedAt: null,
    responseSlaMinutes: 122,
    relocationSiteName: null,
  });
  assert.equal(needsRevision.location, 'Kota Semarang');
  assert.deepEqual(needsRevision.satpol, {
    text: 'Sedang Dalam Penindakan',
    tone: 'amber',
  });
  assert.deepEqual(needsRevision.dinas, {
    text: 'Belum Tervalidasi',
    tone: 'danger',
  });

  const needAction = resolvePublicTimelineRow({
    id: 't4',
    reportCode: 'PTR-202611-004',
    city: 'Kota Jakarta Pusat',
    address: 'Jl. Thamrin',
    status: 'NEED_ACTION',
    detectedAt: 'invalid',
    actionSubmittedAt: null,
    validatedAt: null,
    responseSlaMinutes: null,
    relocationSiteName: null,
  });
  assert.equal(needAction.detectedTime, '-');
  assert.deepEqual(needAction.satpol, {
    text: 'Belum Ditindak',
    tone: 'danger',
  });
  assert.deepEqual(needAction.dinas, {
    text: 'Belum Tervalidasi',
    tone: 'danger',
  });
});
