import type {
  EnforcementActionType,
  NearestRelocationSiteDto,
  RelocationAllocationInput,
  ReportStatus,
  ViolationReportDto,
} from '@/types';

export interface PklResponseBreakdownSummary {
  educated: number;
  relocated: number;
  enforced: number;
  totalActual: number;
  relocationRequested: boolean;
  primaryActionType: EnforcementActionType;
  hasInvalidInput: boolean;
}

/**
 * Menghitung ringkasan rincian respons PKL pasca-edukasi (Pindah Mandiri, Direlokasi, Penindakan Lanjutan).
 */
export function computePklResponseSummary(input: {
  educated: number;
  relocated: number;
  enforced: number;
}): PklResponseBreakdownSummary {
  const vals = [input.educated, input.relocated, input.enforced];
  const hasInvalidInput = vals.some(
    (v) => !Number.isFinite(v) || !Number.isInteger(v) || v < 0 || v > 5000,
  );
  const safeEdu = hasInvalidInput ? Math.max(0, Math.trunc(input.educated || 0)) : input.educated;
  const safeRel = hasInvalidInput ? Math.max(0, Math.trunc(input.relocated || 0)) : input.relocated;
  const safeEnf = hasInvalidInput ? Math.max(0, Math.trunc(input.enforced || 0)) : input.enforced;
  const totalActual = safeEdu + safeRel + safeEnf;
  const relocationRequested = safeRel > 0;
  const primaryActionType: EnforcementActionType =
    safeRel > 0
      ? 'RELOCATION_ASSISTANCE'
      : safeEnf > 0
        ? 'ADMINISTRATIVE_ACTION'
        : 'EDUCATION_WARNING';

  return {
    educated: safeEdu,
    relocated: safeRel,
    enforced: safeEnf,
    totalActual,
    relocationRequested,
    primaryActionType,
    hasInvalidInput,
  };
}

export interface ReportStatusCounts {
  all: number;
  NEED_ACTION: number;
  PENDING_VALIDATION: number;
  NEEDS_REVISION: number;
  VALIDATED: number;
}

/**
 * Menghitung ringkasan jumlah laporan per status dalam 1 kali iterasi.
 */
export function computeReportCounts(
  reports: ReadonlyArray<Pick<ViolationReportDto, 'status'>>,
): ReportStatusCounts {
  const counts: ReportStatusCounts = {
    all: reports.length,
    NEED_ACTION: 0,
    PENDING_VALIDATION: 0,
    NEEDS_REVISION: 0,
    VALIDATED: 0,
  };

  for (const rep of reports) {
    if (rep.status in counts) {
      counts[rep.status as ReportStatus] += 1;
    }
  }

  return counts;
}

export function formatCompactMinutes(minutes: number): string {
  const safeMin = Math.max(1, Math.round(minutes));
  if (safeMin < 60) return `${safeMin}m`;
  const hours = Math.floor(safeMin / 60);
  const rem = safeMin % 60;
  return rem === 0 ? `${hours}h` : `${hours}h ${rem}m`;
}

export type DurationTone = 'overdue' | 'due_soon' | 'on_track' | 'resolved';

/**
 * Menghasilkan label durasi/SLA untuk kolom Duration di Laporan & Tindakan.
 */
export function computeDurationDisplay(
  report: Pick<ViolationReportDto, 'status' | 'createdAt' | 'actionSubmittedAt'>,
  nowMs = Date.now(),
): { label: string; tone: DurationTone } {
  const createdMs = new Date(report.createdAt).getTime();
  if (Number.isNaN(createdMs)) {
    return { label: '-', tone: 'on_track' };
  }

  if (report.status === 'VALIDATED' || report.status === 'PENDING_VALIDATION') {
    const endMs = report.actionSubmittedAt
      ? new Date(report.actionSubmittedAt).getTime()
      : nowMs;
    const validEndMs = Number.isNaN(endMs) ? nowMs : endMs;
    const diffMin = Math.max(1, Math.round((validEndMs - createdMs) / 60_000));
    const dur = formatCompactMinutes(diffMin);
    return {
      label: report.status === 'VALIDATED' ? `Resolved in ${dur}` : `Handled in ${dur}`,
      tone: 'resolved',
    };
  }

  const elapsedMin = Math.max(1, Math.round((nowMs - createdMs) / 60_000));
  const dur = formatCompactMinutes(elapsedMin);

  if (elapsedMin <= 45) {
    return { label: `On Track ${dur}`, tone: 'on_track' };
  }
  if (elapsedMin <= 60) {
    return { label: `Due Soon ${dur}`, tone: 'due_soon' };
  }
  return { label: `Overdue ${dur}`, tone: 'overdue' };
}

/**
 * Membangun URL rute Google Maps yang aman untuk koordinat valid.
 */
export function buildGoogleMapsRouteUrl(lat: number, lng: number): string | null {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat},${lng}`)}`;
}

/**
 * Menghasilkan item pagination ringkas (contoh: [1, 2, 'ellipsis', 6, 7]).
 */
export function buildPaginationItems(
  currentPage: number,
  totalPages: number,
): Array<number | 'ellipsis'> {
  if (!Number.isFinite(totalPages) || totalPages <= 1) {
    return totalPages === 1 ? [1] : [];
  }

  const total = Math.floor(totalPages);
  const current = Math.max(1, Math.min(total, Math.floor(currentPage)));

  if (total <= 5) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }

  const items: Array<number | 'ellipsis'> = [1];

  if (current <= 3) {
    items.push(2, 3, 'ellipsis', total - 1, total);
    return items;
  }

  if (current >= total - 2) {
    items.push(2, 'ellipsis', total - 2, total - 1, total);
    return items;
  }

  items.push('ellipsis', current - 1, current, current + 1, 'ellipsis', total);
  return items;
}

/**
 * Memvalidasi input nomor halaman tujuan untuk lompat halaman (clamp ke 1..totalPages).
 */
export function parseJumpPageInput(raw: string, totalPages: number): number | null {
  if (!Number.isFinite(totalPages) || totalPages < 1) {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return null;
  }
  return Math.min(Math.floor(totalPages), parsed);
}

/**
 * Menyusun rencana alokasi awal berbasis algoritma waterfall (urut jarak terdekat)
 * menggunakan sisa kapasitas efektif setiap Lokasi Binaan.
 */
export function buildAutoRelocationAllocations(
  relocatedCount: number,
  sites: ReadonlyArray<Pick<NearestRelocationSiteDto, 'id' | 'effectiveAvailableCapacity'>>,
): Record<string, number> {
  const need = Math.max(0, Math.trunc(relocatedCount));
  if (need <= 0 || sites.length === 0) return {};

  const singleFit = sites.find((s) => s.effectiveAvailableCapacity >= need);
  if (singleFit) {
    return { [singleFit.id]: need };
  }

  const result: Record<string, number> = {};
  let remaining = need;
  for (const site of sites) {
    if (remaining <= 0) break;
    const cap = Math.max(0, Math.trunc(site.effectiveAvailableCapacity));
    if (cap <= 0) continue;
    const take = Math.min(remaining, cap);
    result[site.id] = take;
    remaining -= take;
  }
  return result;
}

export interface RelocationSelectionValidation {
  allocations: RelocationAllocationInput[];
  totalAllocated: number;
  unaccommodated: number;
  totalAvailableCapacity: number;
  error: string | null;
}

/**
 * Memvalidasi pilihan alokasi Lokasi Binaan dari form tindak lanjut Satpol PP
 * sebelum dikirim ke API (dan disimpan ke Supabase).
 */
export function validateRelocationAllocationSelection(
  relocatedCount: number,
  allocationMap: Record<string, number>,
  sites: ReadonlyArray<
    Pick<NearestRelocationSiteDto, 'id' | 'name' | 'effectiveAvailableCapacity' | 'availableCapacity'>
  >,
): RelocationSelectionValidation {
  const need = Math.max(0, Math.trunc(relocatedCount));
  const totalAvailableCapacity = sites.reduce(
    (sum, s) => sum + Math.max(0, Math.trunc(s.effectiveAvailableCapacity)),
    0,
  );

  if (need <= 0) {
    return {
      allocations: [],
      totalAllocated: 0,
      unaccommodated: 0,
      totalAvailableCapacity,
      error: null,
    };
  }

  const allocations: RelocationAllocationInput[] = [];
  for (const site of sites) {
    const raw = allocationMap[site.id] ?? 0;
    if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw < 0) {
      return {
        allocations: [],
        totalAllocated: 0,
        unaccommodated: need,
        totalAvailableCapacity,
        error: `Jumlah slot untuk ${site.name} harus berupa bilangan bulat >= 0.`,
      };
    }
    if (raw === 0) continue;
    const maxAllowed = Math.max(0, Math.trunc(site.availableCapacity));
    if (raw > maxAllowed) {
      return {
        allocations: [],
        totalAllocated: 0,
        unaccommodated: need,
        totalAvailableCapacity,
        error: `Alokasi di ${site.name} (${raw} slot) melebihi sisa kuota tersedia (${maxAllowed} slot).`,
      };
    }
    allocations.push({ relocationSiteId: site.id, allocatedCount: raw });
  }

  const totalAllocated = allocations.reduce((sum, a) => sum + a.allocatedCount, 0);
  if (totalAllocated > need) {
    return {
      allocations,
      totalAllocated,
      unaccommodated: 0,
      totalAvailableCapacity,
      error: `Total alokasi (${totalAllocated} PKL) melebihi jumlah PKL direlokasi (${need} PKL).`,
    };
  }

  if (totalAllocated === 0 && totalAvailableCapacity > 0) {
    return {
      allocations,
      totalAllocated,
      unaccommodated: need,
      totalAvailableCapacity,
      error: 'Pilih minimal 1 Lokasi Binaan terdekat untuk PKL yang direlokasi.',
    };
  }

  return {
    allocations,
    totalAllocated,
    unaccommodated: Math.max(0, need - totalAllocated),
    totalAvailableCapacity,
    error: null,
  };
}
