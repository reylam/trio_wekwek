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

/**
 * Menggeser indeks secara melingkar (wrap-around) dalam rentang [0, length - 1].
 * Mengembalikan 0 bila length <= 0 atau input tidak valid.
 */
export function stepCircularIndex(current: number, delta: number, length: number): number {
  const safeLength = Math.floor(length);
  if (!Number.isFinite(safeLength) || safeLength <= 0) return 0;
  const safeCurrent = Number.isFinite(current) ? Math.trunc(current) : 0;
  const safeDelta = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return (((safeCurrent + safeDelta) % safeLength) + safeLength) % safeLength;
}

const CSV_SEP = ';';

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  // Netralkan formula injection spreadsheet (=, +, -, @) pada teks bebas.
  const guarded = str !== '-' && /^[=+\-@]/.test(str) && !/^-?\d+(\.\d+)?$/.test(str) ? `'${str}` : str;
  return /[";\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

function csvDate(iso: string): string {
  const [y, m, d] = iso.split('-').map((v) => Number.parseInt(v, 10));
  if (!y || !m || !d) return iso;
  return `${d} ${ID_MONTHS[m - 1]?.slice(0, 3) ?? m} ${y}`;
}

/** Angka desimal gaya Indonesia (koma), mis. 53,8. */
function csvDecimal(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? '-'
    : String(Math.round(value * 10) / 10).replace('.', ',');
}

function csvMinutes(value: number | null | undefined): string | number {
  return value === null || value === undefined || !Number.isFinite(value) ? '-' : Math.round(value);
}

/**
 * Menyusun CSV Dasbor Analitik untuk tombol "Unduh" (sepenuhnya dari data kontrak).
 * Pemisah titik koma + baris `sep=;` agar langsung rapi dalam kolom di Excel (lokale Indonesia maupun Inggris).
 */
export function buildAnalyticsCsv(
  data: DinasAnalyticsData,
  agencyName: string,
  options: { city?: string; printedAt?: Date } = {},
): string {
  const printedAt = options.printedAt ?? new Date();
  const p = getWibParts(printedAt);
  const printedLabel = p
    ? `${p.day} ${ID_MONTHS[p.month - 1]} ${p.year}, ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')} WIB`
    : printedAt.toISOString();

  const rows: Array<Array<string | number | null>> = [];
  const section = (title: string, header: string[]) => {
    rows.push([]);
    rows.push([title]);
    rows.push(header);
  };

  rows.push(['LAPORAN DASBOR ANALITIK']);
  rows.push(['Instansi', agencyName]);
  if (options.city) rows.push(['Wilayah', options.city]);
  rows.push(['Periode', '30 hari terakhir']);
  rows.push(['Dicetak', printedLabel]);

  section('I. INDIKATOR KINERJA UTAMA', ['Indikator', 'Nilai', 'Satuan']);
  rows.push(['Total Laporan Masuk', data.kpi.totalIncomingReports, 'laporan']);
  rows.push(['Tingkat Validasi', csvDecimal(data.kpi.validatedPercent), '%']);
  rows.push(['Rata-rata SLA Respons', csvMinutes(data.kpi.avgResponseSlaMinutes), 'menit']);
  rows.push(['Arahan Relokasi', data.kpi.totalRelocationDirected, 'penetapan']);

  section('II. REKAP PENANGANAN PKL (LAPORAN TERVALIDASI)', ['Kategori', 'Jumlah', 'Satuan']);
  rows.push(['Total PKL Aktual', data.actionSummary.totalActualPkl, 'pedagang']);
  rows.push(['Pindah Mandiri', data.actionSummary.educatedPklTotal, 'pedagang']);
  rows.push(['Direlokasikan', data.actionSummary.relocatedPklTotal, 'pedagang']);
  rows.push(['Penindakan Lanjutan', data.actionSummary.enforcedPklTotal, 'pedagang']);

  const cap = data.capacityOverview;
  section('III. KAPASITAS LOKASI BINAAN', ['Uraian', 'Jumlah', 'Satuan']);
  rows.push(['Jumlah Lokasi Binaan', cap.totalSites, 'lokasi']);
  rows.push(['Kapasitas Maksimum', cap.totalMaxCapacity, 'lapak']);
  rows.push(['Terisi', cap.totalOccupiedCapacity, 'lapak']);
  rows.push(['Menunggu', cap.totalPendingCapacity, 'lapak']);
  rows.push(['Tersedia', cap.totalAvailableCapacity, 'lapak']);
  rows.push(['Lokasi Hampir Penuh', cap.nearFullSitesCount, 'lokasi']);
  rows.push(['Lokasi Penuh', cap.fullSitesCount, 'lokasi']);
  rows.push(['PKL Belum Tertampung', cap.unaccommodatedPklTotal, 'pedagang']);

  section('IV. TREN LAPORAN HARIAN', ['Tanggal', 'Jumlah Laporan']);
  for (const d of data.dailyTrend) rows.push([csvDate(d.date), d.count]);

  section('V. DISTRIBUSI JAM RAWAN (WIB)', ['Pukul', 'Jumlah Kejadian']);
  for (const h of data.peakHoursWib) rows.push([h.label, h.count]);

  section('VI. RUAS JALAN PALING RAWAN', ['No', 'Ruas Jalan', 'Jumlah Laporan', 'Tervalidasi']);
  data.topHotspotStreets.forEach((s, i) => rows.push([i + 1, s.address, s.count, s.validatedCount]));

  section('VII. KINERJA REGU LAPANGAN', [
    'No',
    'Regu',
    'Total Laporan',
    'Perlu Tindak',
    'Menunggu Validasi',
    'Perlu Revisi',
    'Tervalidasi',
    'Rata-rata SLA (menit)',
    'Tingkat Revisi (%)',
  ]);
  data.teamPerformance.forEach((t, i) =>
    rows.push([
      i + 1,
      t.teamName,
      t.totalReports,
      t.needActionCount,
      t.pendingValidationCount,
      t.needsRevisionCount,
      t.validatedCount,
      csvMinutes(t.avgResponseSlaMinutes),
      csvDecimal(t.revisionRatePercent),
    ]),
  );

  return [`sep=${CSV_SEP}`, ...rows.map((r) => r.map(csvCell).join(CSV_SEP))].join('\r\n');
}
