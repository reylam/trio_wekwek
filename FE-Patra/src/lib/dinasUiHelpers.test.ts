import assert from 'node:assert/strict';
import test from 'node:test';
import type { DinasAnalyticsData } from '../types/dinas.ts';
import {
  buildAnalyticsCsv,
  buildTeamLabelMap,
  classifyResponseSpeed,
  computeResponseMinutes,
  findPeakIndex,
  formatResponseBadgeLabel,
  formatTeamTitle,
  formatWibClockTime,
  formatWibHeaderClock,
  getCenteredWindow,
  resolveReporterLabel,
  stepCircularIndex,
} from './dinasUiHelpers.ts';

test('formatWibHeaderClock memakai jam 24 WIB dan bulan Indonesia', () => {
  // 02:10 UTC = 09:10 WIB
  assert.equal(
    formatWibHeaderClock(new Date('2026-09-22T02:10:00Z')),
    '09:10 WIB - 22 September 2026',
  );
  // Melewati pergantian hari: 17:30 UTC 31 Des = 00:30 WIB 1 Jan
  assert.equal(
    formatWibHeaderClock(new Date('2026-12-31T17:30:00Z')),
    '00:30 WIB - 1 Januari 2027',
  );
  assert.equal(formatWibHeaderClock(new Date('invalid')), '-');
});

test('formatWibClockTime mengembalikan HH:MM dan placeholder untuk input kosong/invalid', () => {
  assert.equal(formatWibClockTime('2026-09-22T01:15:00Z'), '08:15');
  assert.equal(formatWibClockTime(null), '--:--');
  assert.equal(formatWibClockTime('bukan-tanggal'), '--:--');
});

test('computeResponseMinutes menghitung selisih menit dan menolak data tidak valid', () => {
  assert.equal(computeResponseMinutes('2026-09-22T01:15:00Z', '2026-09-22T01:30:00Z'), 15);
  assert.equal(computeResponseMinutes('2026-09-22T01:15:00Z', null), null);
  assert.equal(computeResponseMinutes('2026-09-22T01:30:00Z', '2026-09-22T01:15:00Z'), null);
  assert.equal(computeResponseMinutes('rusak', '2026-09-22T01:15:00Z'), null);
});

test('classifyResponseSpeed membedakan respons cepat, lambat, dan tanpa data', () => {
  assert.equal(classifyResponseSpeed(15), 'fast');
  assert.equal(classifyResponseSpeed(30), 'fast');
  assert.equal(classifyResponseSpeed(52), 'slow');
  assert.equal(classifyResponseSpeed(null), 'none');
  assert.equal(classifyResponseSpeed(-3), 'none');
  assert.equal(classifyResponseSpeed(Number.NaN), 'none');
});

test('resolveReporterLabel memetakan tim (termasuk format ber-pipe) dan memberi fallback aman', () => {
  const labels = buildTeamLabelMap([
    { teamId: 't1', teamName: 'Tim Bravo | Kec. Tanah Abang & Gambir', assignedDistricts: ['Tanah Abang', 'Gambir'] },
    { teamId: 't2', teamName: 'Tim Charlie', assignedDistricts: [] },
    { teamId: 't3', teamName: 'Tim Delta', assignedDistricts: ['Menteng'] },
  ]);
  assert.equal(resolveReporterLabel('t1', labels), 'Tim Bravo • Tanah Abang');
  assert.equal(resolveReporterLabel('t2', labels), 'Tim Charlie');
  assert.equal(resolveReporterLabel('t3', labels), 'Tim Delta • Menteng');
  assert.equal(resolveReporterLabel('tidak-ada', labels), 'Regu Satpol PP');
  assert.equal(resolveReporterLabel(null, labels), 'Belum ditugaskan');
});

test('formatResponseBadgeLabel memformat menit/jam secara ringkas dan mengabaikan input invalid', () => {
  assert.equal(formatResponseBadgeLabel(0), '0 Menit');
  assert.equal(formatResponseBadgeLabel(15), '15 Menit');
  assert.equal(formatResponseBadgeLabel(52), '52 Menit');
  assert.equal(formatResponseBadgeLabel(60), '1 Jam');
  assert.equal(formatResponseBadgeLabel(95), '1j 35m');
  assert.equal(formatResponseBadgeLabel(null), null);
  assert.equal(formatResponseBadgeLabel(-5), null);
  assert.equal(formatResponseBadgeLabel(Number.NaN), null);
});

test('formatTeamTitle menghindari duplikasi kecamatan bila nama tim sudah memakai pipe', () => {
  assert.equal(
    formatTeamTitle('Tim Bravo | Kec. Menteng & Gambir', ['Menteng', 'Gambir']),
    'Tim Bravo | Kec. Menteng & Gambir',
  );
  assert.equal(
    formatTeamTitle('Tim Alpha', ['Tanah Abang']),
    'Tim Alpha | Kec. Tanah Abang',
  );
  assert.equal(formatTeamTitle('Tim Lintas', []), 'Tim Lintas');
});

test('findPeakIndex memilih puncak pertama dan -1 untuk data kosong', () => {
  assert.equal(findPeakIndex([{ count: 1 }, { count: 4 }, { count: 4 }, { count: 0 }]), 1);
  assert.equal(findPeakIndex([]), -1);
  assert.equal(findPeakIndex([{ count: 0 }]), 0);
});

test('getCenteredWindow memusatkan fokus dan menjepit di tepi data', () => {
  const hours = Array.from({ length: 24 }, (_, i) => i);
  assert.deepEqual(getCenteredWindow(hours, 10, 9), { start: 6, items: [6, 7, 8, 9, 10, 11, 12, 13, 14] });
  assert.equal(getCenteredWindow(hours, 0, 9).start, 0);
  assert.equal(getCenteredWindow(hours, 23, 9).start, 15);
  assert.equal(getCenteredWindow(hours, 99, 9).start, 15);
  assert.deepEqual(getCenteredWindow([1, 2], 5, 9), { start: 0, items: [1, 2] });
  assert.deepEqual(getCenteredWindow([], 0, 9), { start: 0, items: [] });
});

test('stepCircularIndex membungkus jam 23->0 dan 0->23 serta menangani input tidak valid', () => {
  assert.equal(stepCircularIndex(10, 1, 24), 11);
  assert.equal(stepCircularIndex(10, -1, 24), 9);
  assert.equal(stepCircularIndex(23, 1, 24), 0);
  assert.equal(stepCircularIndex(0, -1, 24), 23);
  assert.equal(stepCircularIndex(22, 5, 24), 3);
  assert.equal(stepCircularIndex(1, -5, 24), 20);

  // Edge / failure cases
  assert.equal(stepCircularIndex(0, 1, 0), 0);
  assert.equal(stepCircularIndex(5, -1, -3), 0);
  assert.equal(stepCircularIndex(5, 1, Number.NaN), 0);
  assert.equal(stepCircularIndex(0, 1, 1), 0);
  assert.equal(stepCircularIndex(0, -1, 1), 0);
  assert.equal(stepCircularIndex(Number.NaN, -1, 24), 23);
  assert.equal(stepCircularIndex(5, Number.NaN, 24), 5);
});

function makeAnalytics(): DinasAnalyticsData {
  return {
    kpi: {
      totalIncomingReports: 12,
      validatedPercent: 50,
      avgResponseSlaMinutes: 392,
      totalRelocationDirected: 2,
    },
    actionSummary: {
      totalActualPkl: 13,
      educatedPklTotal: 3,
      relocatedPklTotal: 10,
      enforcedPklTotal: 0,
    },
    capacityOverview: {
      totalSites: 1,
      totalMaxCapacity: 135,
      totalOccupiedCapacity: 62,
      totalPendingCapacity: 0,
      totalAvailableCapacity: 73,
      nearFullSitesCount: 0,
      fullSitesCount: 1,
      splitRelocationReportsCount: 0,
      unaccommodatedPklTotal: 0,
    },
    teamPerformance: [
      {
        teamId: 't1',
        teamCode: 'B',
        teamName: 'Tim "Bravo", Menteng',
        assignedDistricts: ['Menteng'],
        totalReports: 1,
        needActionCount: 1,
        pendingValidationCount: 0,
        needsRevisionCount: 0,
        validatedCount: 0,
        avgResponseSlaMinutes: null,
        revisionRatePercent: 0,
      },
    ],
    dailyTrend: [{ date: '2026-11-06', count: 2 }],
    peakHoursWib: [],
    topHotspotStreets: [{ address: '=HYPERLINK("x")', count: 3, validatedCount: 1 }],
    planningMap: { validatedPoints: [], relocationSites: [] },
  };
}

test('buildAnalyticsCsv rapi: pemisah ;, meng-escape kutip/titik koma, menetralkan formula injection', () => {
  const csv = buildAnalyticsCsv(makeAnalytics(), 'Sudin PPKUKM Jakarta Pusat', {
    city: 'Kota Jakarta Pusat',
    printedAt: new Date('2026-12-06T05:58:00Z'),
  });
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'sep=;');
  assert.equal(lines[1], 'LAPORAN DASBOR ANALITIK');
  assert.ok(lines.includes('Instansi;Sudin PPKUKM Jakarta Pusat'));
  assert.ok(lines.includes('Dicetak;6 Desember 2026, 12:58 WIB'));
  assert.ok(lines.includes('Total Laporan Masuk;12;laporan'));
  assert.ok(lines.includes('6 Nov 2026;2'));
  assert.ok(lines.includes('1;"Tim ""Bravo"", Menteng";1;1;0;0;0;-;0'));
  assert.ok(lines.includes(`1;"'=HYPERLINK(""x"")";3;1`));
  // SLA null tidak boleh menjadi teks "null"
  const emptySla = { ...makeAnalytics(), kpi: { ...makeAnalytics().kpi, avgResponseSlaMinutes: null } };
  assert.ok(buildAnalyticsCsv(emptySla, 'X').split('\r\n').includes('Rata-rata SLA Respons;-;menit'));
});
