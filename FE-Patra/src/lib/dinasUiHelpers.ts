import type { DinasAnalyticsData, DinasTeamPerformanceDto } from '@/types/dinas';
import type { ReportStatus } from '@/types/common';

const ID_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const wibPartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function getWibParts(date: Date): {
  year: number;
  month: number;
  day: number;
  hour: string;
  minute: string;
} | null {
  if (Number.isNaN(date.getTime())) return null;
  const parts = wibPartsFormatter.formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  // Beberapa runtime mengembalikan jam "24" untuk tengah malam pada mode 24 jam.
  const rawHour = pick('hour');
  return {
    year: Number(pick('year')),
    month: Number(pick('month')),
    day: Number(pick('day')),
    hour: rawHour === '24' ? '00' : rawHour.padStart(2, '0'),
    minute: pick('minute').padStart(2, '0'),
  };
}

/**
 * Header portal Sudin sesuai mockup: "09:10 WIB - 22 September 2026" (zona Asia/Jakarta).
 */
export function formatWibHeaderClock(now: Date = new Date()): string {
  const p = getWibParts(now);
  if (!p) return '-';
  return `${p.hour}:${p.minute} WIB - ${p.day} ${ID_MONTHS[p.month - 1] ?? ''} ${p.year}`;
}

/**
 * Jam WIB singkat "HH:MM" untuk kolom Waktu Deteksi & Tindak. Mengembalikan "--:--" bila kosong/invalid.
 */
export function formatWibClockTime(iso: string | null | undefined): string {
  if (!iso) return '--:--';
  const p = getWibParts(new Date(iso));
  if (!p) return '--:--';
  return `${p.hour}:${p.minute}`;
}

/**
 * Durasi respons (menit, dibulatkan) dari deteksi AI hingga tindakan Satpol PP dikirim.
 * Null bila salah satu waktu kosong, invalid, atau urutan waktunya terbalik.
 */
export function computeResponseMinutes(
  detectedIso: string | null | undefined,
  actionIso: string | null | undefined,
): number | null {
  if (!detectedIso || !actionIso) return null;
  const start = new Date(detectedIso).getTime();
  const end = new Date(actionIso).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.round((end - start) / 60000);
}

export type ResponseSpeed = 'fast' | 'slow' | 'none';

/**
 * Mengklasifikasi kecepatan respons terhadap batas SLA (default 30 menit).
 */
export function classifyResponseSpeed(
  minutes: number | null,
  slaMinutes = 30,
): ResponseSpeed {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return 'none';
  return minutes <= slaMinutes ? 'fast' : 'slow';
}

/**
 * Label status pada tabel Validasi Laporan (mockup Sudin), terpisah dari label Satpol PP.
 */
export const VALIDATION_STATUS_DISPLAY: Record<
  ReportStatus,
  { label: string; badgeClass: string }
> = {
  NEED_ACTION: {
    label: 'Perlu Tindakan',
    badgeClass: 'border-red-300 bg-red-50 text-red-700',
  },
  PENDING_VALIDATION: {
    label: 'Perlu Verifikasi',
    badgeClass: 'border-red-300 bg-red-100/70 text-red-700',
  },
  NEEDS_REVISION: {
    label: 'Perlu Revisi',
    badgeClass: 'border-amber-300 bg-amber-50 text-amber-600',
  },
  VALIDATED: {
    label: 'Tervalidasi',
    badgeClass: 'border-emerald-300 bg-emerald-50 text-emerald-700',
  },
};

export type TeamLabelMap = Map<string, string>;

/**
 * Mengubah durasi respons (menit) menjadi label ringkas pada lencana tabel validasi.
 */
export function formatResponseBadgeLabel(minutes: number | null): string | null {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return null;
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded} Menit`;
  const hours = Math.floor(rounded / 60);
  const rem = rounded % 60;
  return rem === 0 ? `${hours} Jam` : `${hours}j ${rem}m`;
}

/**
 * Memformat judul regu patroli tanpa menduplikasi "Kec. ..." bila teamName sudah memuat "|".
 */
export function formatTeamTitle(teamName: string, assignedDistricts: string[]): string {
  if (teamName.includes('|') || assignedDistricts.length === 0) return teamName;
  return `${teamName} | Kec. ${assignedDistricts.join(' & ')}`;
}

/**
 * Membentuk peta teamId -> "Nama Tim • Kecamatan utama" dari data teamPerformance analitik.
 */
export function buildTeamLabelMap(
  teams: Array<Pick<DinasTeamPerformanceDto, 'teamId' | 'teamName' | 'assignedDistricts'>>,
): TeamLabelMap {
  const map: TeamLabelMap = new Map();
  for (const team of teams) {
    const baseName = team.teamName.split('|')[0]?.trim() || team.teamName;
    const district = team.assignedDistricts[0]?.trim();
    map.set(team.teamId, district ? `${baseName} • ${district}` : baseName);
  }
  return map;
}

/**
 * Nama pelapor untuk baris laporan; fallback aman bila tim belum ditugaskan / tidak dikenal.
 */
export function resolveReporterLabel(
  teamId: string | null | undefined,
  labels: TeamLabelMap,
): string {
  if (!teamId) return 'Belum ditugaskan';
  return labels.get(teamId) ?? 'Regu Satpol PP';
}

/**
 * Indeks jam dengan kejadian terbanyak (pertama bila seri). -1 bila data kosong.
 */
export function findPeakIndex(points: Array<{ count: number }>): number {
  let best = -1;
  let bestCount = -Infinity;
  points.forEach((p, i) => {
    if (p.count > bestCount) {
      best = i;
      bestCount = p.count;
    }
  });
  return best;
}

/**
 * Jendela batang yang ditampilkan pada carousel "Distribusi Jam Rawan" dengan fokus di tengah.
 */
export function getCenteredWindow<T>(
  items: T[],
  focusIndex: number,
  size: number,
): { start: number; items: T[] } {
  const safeSize = Math.max(1, Math.floor(size));
  if (items.length <= safeSize) return { start: 0, items: [...items] };
  const clampedFocus = Math.min(items.length - 1, Math.max(0, focusIndex));
  const maxStart = items.length - safeSize;
  const start = Math.min(maxStart, Math.max(0, clampedFocus - Math.floor(safeSize / 2)));
  return { start, items: items.slice(start, start + safeSize) };
}

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  // Netralkan formula injection spreadsheet (=, +, -, @) pada teks bebas.
  const guarded = /^[=+\-@]/.test(str) && !/^-?\d+(\.\d+)?$/.test(str) ? `'${str}` : str;
  return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

/**
 * Menyusun CSV ringkasan Dasbor Analitik untuk tombol "Unduh" (sepenuhnya dari data kontrak).
 */
export function buildAnalyticsCsv(data: DinasAnalyticsData, agencyName: string): string {
  const rows: Array<Array<string | number | null>> = [];
  rows.push(['Ringkasan Dasbor Analitik', agencyName]);
  rows.push([]);
  rows.push(['Indikator', 'Nilai']);
  rows.push(['Total Laporan Masuk', data.kpi.totalIncomingReports]);
  rows.push(['Tingkat Validasi (%)', data.kpi.validatedPercent]);
  rows.push(['Rata-rata SLA Respons (menit)', data.kpi.avgResponseSlaMinutes]);
  rows.push(['Arahan Relokasi', data.kpi.totalRelocationDirected]);
  rows.push(['Pindah Mandiri (PKL)', data.actionSummary.educatedPklTotal]);
  rows.push(['Direlokasikan (PKL)', data.actionSummary.relocatedPklTotal]);
  rows.push(['Penindakan Lanjutan (PKL)', data.actionSummary.enforcedPklTotal]);
  rows.push([]);
  rows.push(['Tren Harian', 'Jumlah Laporan']);
  for (const d of data.dailyTrend) rows.push([d.date, d.count]);
  rows.push([]);
  rows.push(['Ruas Jalan Paling Rawan', 'Jumlah', 'Tervalidasi']);
  for (const s of data.topHotspotStreets) rows.push([s.address, s.count, s.validatedCount]);
  rows.push([]);
  rows.push([
    'Regu',
    'Total',
    'Perlu Tindak',
    'Menunggu Validasi',
    'Revisi',
    'Tervalidasi',
    'Rata-rata SLA (menit)',
    'Tingkat Revisi (%)',
  ]);
  for (const t of data.teamPerformance) {
    rows.push([
      t.teamName,
      t.totalReports,
      t.needActionCount,
      t.pendingValidationCount,
      t.needsRevisionCount,
      t.validatedCount,
      t.avgResponseSlaMinutes,
      t.revisionRatePercent,
    ]);
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}
