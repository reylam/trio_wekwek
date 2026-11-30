import type { ReportStatus } from '@/types';

export interface ProfileReportStatsInput {
  totalItems: number;
  sampleReports: ReadonlyArray<{ status: ReportStatus }>;
  exactHandledCount?: number;
  exactResolvedCount?: number;
}

export interface ProfileReportStats {
  total: number;
  handled: number;
  resolved: number;
  handledPct: number;
  resolvedPct: number;
}

function clampCount(value: number, max: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(max, Math.floor(value));
}

function computePercent(part: number, total: number): number {
  if (total <= 0 || part <= 0) return 0;
  return Math.min(100, Math.max(0, (part / total) * 100));
}

/**
 * Menghitung statistik laporan pada ProfilePage agar tetap akurat meskipun
 * jumlah total laporan di kota melebihi batas 50 item per halaman API.
 */
export function computeProfileReportStats(
  input: ProfileReportStatsInput,
): ProfileReportStats {
  const sampleCount = input.sampleReports.length;
  const rawTotal = Number.isFinite(input.totalItems)
    ? Math.max(0, Math.floor(input.totalItems))
    : 0;
  const total = Math.max(rawTotal, sampleCount);

  if (total === 0) {
    return {
      total: 0,
      handled: 0,
      resolved: 0,
      handledPct: 0,
      resolvedPct: 0,
    };
  }

  const sampleResolved = input.sampleReports.filter(
    (r) => r.status === 'VALIDATED',
  ).length;
  const sampleHandled = input.sampleReports.filter(
    (r) => r.status !== 'NEED_ACTION',
  ).length;

  const resolved =
    input.exactResolvedCount !== undefined
      ? Math.max(sampleResolved, clampCount(input.exactResolvedCount, total))
      : sampleResolved;

  const handled =
    input.exactHandledCount !== undefined
      ? Math.max(resolved, sampleHandled, clampCount(input.exactHandledCount, total))
      : Math.max(resolved, sampleHandled);

  return {
    total,
    handled,
    resolved,
    handledPct: computePercent(handled, total),
    resolvedPct: computePercent(resolved, total),
  };
}
