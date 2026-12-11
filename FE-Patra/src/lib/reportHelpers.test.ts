import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAutoRelocationAllocations,
  buildGoogleMapsRouteUrl,
  buildPaginationItems,
  parseJumpPageInput,
  computeDurationDisplay,
  computePklResponseSummary,
  computeReportCounts,
  validateRelocationAllocationSelection,
} from './reportHelpers.ts';

test('computePklResponseSummary menghitung rincian respons pasca-edukasi dan menolak angka negatif/non-integer', () => {
  const mixed = computePklResponseSummary({ educated: 1, relocated: 3, enforced: 1 });
  assert.deepEqual(mixed, {
    educated: 1,
    relocated: 3,
    enforced: 1,
    totalActual: 5,
    relocationRequested: true,
    primaryActionType: 'RELOCATION_ASSISTANCE',
    hasInvalidInput: false,
  });

  const selfVacateOnly = computePklResponseSummary({ educated: 2, relocated: 0, enforced: 0 });
  assert.equal(selfVacateOnly.totalActual, 2);
  assert.equal(selfVacateOnly.relocationRequested, false);
  assert.equal(selfVacateOnly.primaryActionType, 'EDUCATION_WARNING');

  const zeroAll = computePklResponseSummary({ educated: 0, relocated: 0, enforced: 0 });
  assert.equal(zeroAll.totalActual, 0);
  assert.equal(zeroAll.relocationRequested, false);
  assert.equal(zeroAll.hasInvalidInput, false);

  const negative = computePklResponseSummary({ educated: -1, relocated: 2, enforced: 0 });
  assert.equal(negative.hasInvalidInput, true);

  const decimal = computePklResponseSummary({ educated: 1.5, relocated: 0, enforced: 0 });
  assert.equal(decimal.hasInvalidInput, true);
});

test('computeReportCounts menghitung total dan setiap status dengan tepat termasuk array kosong', () => {
  const counts = computeReportCounts([
    { status: 'NEED_ACTION' },
    { status: 'NEED_ACTION' },
    { status: 'PENDING_VALIDATION' },
    { status: 'NEEDS_REVISION' },
    { status: 'VALIDATED' },
  ]);
  assert.deepEqual(counts, {
    all: 5,
    NEED_ACTION: 2,
    PENDING_VALIDATION: 1,
    NEEDS_REVISION: 1,
    VALIDATED: 1,
  });

  assert.deepEqual(computeReportCounts([]), {
    all: 0,
    NEED_ACTION: 0,
    PENDING_VALIDATION: 0,
    NEEDS_REVISION: 0,
    VALIDATED: 0,
  });
});

test('computeDurationDisplay menghitung status On Track, Due Soon, Overdue, dan Resolved serta tanggal korup', () => {
  const baseMs = Date.parse('2026-11-24T10:00:00.000Z');

  assert.deepEqual(
    computeDurationDisplay(
      {
        status: 'NEED_ACTION',
        createdAt: new Date(baseMs - 25 * 60_000).toISOString(),
        actionSubmittedAt: null,
      },
      baseMs,
    ),
    { label: 'On Track 25m', tone: 'on_track' },
  );

  assert.deepEqual(
    computeDurationDisplay(
      {
        status: 'NEED_ACTION',
        createdAt: new Date(baseMs - 55 * 60_000).toISOString(),
        actionSubmittedAt: null,
      },
      baseMs,
    ),
    { label: 'Due Soon 55m', tone: 'due_soon' },
  );

  assert.deepEqual(
    computeDurationDisplay(
      {
        status: 'NEEDS_REVISION',
        createdAt: new Date(baseMs - 95 * 60_000).toISOString(),
        actionSubmittedAt: null,
      },
      baseMs,
    ),
    { label: 'Overdue 1h 35m', tone: 'overdue' },
  );

  assert.deepEqual(
    computeDurationDisplay(
      {
        status: 'VALIDATED',
        createdAt: new Date(baseMs - 40 * 60_000).toISOString(),
        actionSubmittedAt: new Date(baseMs - 10 * 60_000).toISOString(),
      },
      baseMs,
    ),
    { label: 'Resolved in 30m', tone: 'resolved' },
  );

  assert.deepEqual(
    computeDurationDisplay(
      {
        status: 'NEED_ACTION',
        createdAt: 'not-a-valid-date',
        actionSubmittedAt: null,
      },
      baseMs,
    ),
    { label: '-', tone: 'on_track' },
  );
});

test('buildGoogleMapsRouteUrl memvalidasi koordinat dan menolak nilai di luar rentang/NaN', () => {
  assert.equal(
    buildGoogleMapsRouteUrl(-6.1872, 106.8235),
    'https://www.google.com/maps/dir/?api=1&destination=-6.1872%2C106.8235',
  );
  assert.equal(buildGoogleMapsRouteUrl(999, 106.8235), null);
  assert.equal(buildGoogleMapsRouteUrl(Number.NaN, 106.8235), null);
});

test('buildPaginationItems menghasilkan daftar halaman ringkas untuk berbagai panjang halaman', () => {
  assert.deepEqual(buildPaginationItems(1, 0), []);
  assert.deepEqual(buildPaginationItems(1, 1), [1]);
  assert.deepEqual(buildPaginationItems(2, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(buildPaginationItems(1, 7), [1, 2, 3, 'ellipsis', 6, 7]);
  assert.deepEqual(buildPaginationItems(4, 7), [1, 'ellipsis', 3, 4, 5, 'ellipsis', 7]);
  assert.deepEqual(buildPaginationItems(7, 7), [1, 2, 'ellipsis', 5, 6, 7]);
});

test('parseJumpPageInput memvalidasi nomor halaman tujuan dan meng-clamp ke totalPages', () => {
  assert.equal(parseJumpPageInput('2', 7), 2);
  assert.equal(parseJumpPageInput(' 6 ', 7), 6);
  assert.equal(parseJumpPageInput('99', 7), 7);
  assert.equal(parseJumpPageInput('0', 7), null);
  assert.equal(parseJumpPageInput('', 7), null);
  assert.equal(parseJumpPageInput('abc', 7), null);
  assert.equal(parseJumpPageInput('-3', 7), null);
  assert.equal(parseJumpPageInput('2', 0), null);
});

test('buildAutoRelocationAllocations memilih lokasi terdekat yang cukup dan otomatis split bila perlu', () => {
  const sites = [
    { id: 's1', effectiveAvailableCapacity: 0 },
    { id: 's2', effectiveAvailableCapacity: 3 },
    { id: 's3', effectiveAvailableCapacity: 10 },
  ];

  assert.deepEqual(buildAutoRelocationAllocations(0, sites), {});
  assert.deepEqual(buildAutoRelocationAllocations(2, sites), { s2: 2 });
  assert.deepEqual(buildAutoRelocationAllocations(5, sites), { s3: 5 });
  assert.deepEqual(buildAutoRelocationAllocations(12, sites), { s2: 3, s3: 9 });
});

test('validateRelocationAllocationSelection memvalidasi batas kuota, over-allocation, dan pilihan wajib', () => {
  const sites = [
    { id: 's1', name: 'Lokbin A', availableCapacity: 4, effectiveAvailableCapacity: 3 },
    { id: 's2', name: 'Lokbin B', availableCapacity: 6, effectiveAvailableCapacity: 6 },
  ];

  const valid = validateRelocationAllocationSelection(5, { s1: 2, s2: 3 }, sites);
  assert.equal(valid.error, null);
  assert.equal(valid.totalAllocated, 5);
  assert.equal(valid.unaccommodated, 0);
  assert.deepEqual(valid.allocations, [
    { relocationSiteId: 's1', allocatedCount: 2 },
    { relocationSiteId: 's2', allocatedCount: 3 },
  ]);

  const overNeed = validateRelocationAllocationSelection(3, { s1: 2, s2: 2 }, sites);
  assert.ok(overNeed.error?.includes('melebihi jumlah PKL direlokasi'));

  const overCap = validateRelocationAllocationSelection(6, { s1: 5 }, sites);
  assert.ok(overCap.error?.includes('melebihi sisa kuota tersedia'));

  const emptySel = validateRelocationAllocationSelection(2, {}, sites);
  assert.ok(emptySel.error?.includes('Pilih minimal 1 Lokasi Binaan'));
});
