import assert from 'node:assert/strict';
import test from 'node:test';
import { computeProfileReportStats } from './profileStatsHelpers.ts';

test('computeProfileReportStats menghitung akurat saat total laporan <= 50', () => {
  const res = computeProfileReportStats({
    totalItems: 4,
    sampleReports: [
      { status: 'VALIDATED' },
      { status: 'PENDING_VALIDATION' },
      { status: 'NEEDS_REVISION' },
      { status: 'NEED_ACTION' },
    ],
  });

  assert.deepEqual(res, {
    total: 4,
    handled: 3,
    resolved: 1,
    handledPct: 75,
    resolvedPct: 25,
  });
});

test('computeProfileReportStats memakai hitungan agregat penuh saat total laporan > 50', () => {
  // Simulasi 60 laporan: halaman 1 (50 terbaru) hanya punya 5 VALIDATED & 20 ditangani,
  // sementara halaman 2 (10 laporan lama) seluruhnya VALIDATED.
  const page1 = [
    ...Array.from({ length: 5 }, () => ({ status: 'VALIDATED' as const })),
    ...Array.from({ length: 15 }, () => ({ status: 'PENDING_VALIDATION' as const })),
    ...Array.from({ length: 30 }, () => ({ status: 'NEED_ACTION' as const })),
  ];

  const res = computeProfileReportStats({
    totalItems: 60,
    sampleReports: page1,
    exactResolvedCount: 15,
    exactHandledCount: 30,
  });

  assert.deepEqual(res, {
    total: 60,
    handled: 30,
    resolved: 15,
    handledPct: 50,
    resolvedPct: 25,
  });
});

test('computeProfileReportStats menangani data kosong dan angka di luar batas secara aman', () => {
  assert.deepEqual(
    computeProfileReportStats({
      totalItems: 0,
      sampleReports: [],
    }),
    {
      total: 0,
      handled: 0,
      resolved: 0,
      handledPct: 0,
      resolvedPct: 0,
    },
  );

  // Angka negatif / melebihi total tetap ter-clamp ke rentang valid 0..total
  const clamped = computeProfileReportStats({
    totalItems: 10,
    sampleReports: [{ status: 'VALIDATED' }],
    exactResolvedCount: 99,
    exactHandledCount: -5,
  });

  assert.equal(clamped.total, 10);
  assert.equal(clamped.resolved, 10);
  assert.equal(clamped.handled, 10);
  assert.equal(clamped.resolvedPct, 100);
  assert.equal(clamped.handledPct, 100);
});
