import type {
  AuditAction,
  CapacityStatus,
  EnforcementActionType,
  RelocationMatchStatus,
  ReportStatus,
} from '@/types';

const wibDateTimeFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const headerTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

const headerDateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  day: '2-digit',
  month: 'long',
  year: 'numeric',
});

export function formatWibDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return `${wibDateTimeFormatter.format(date)} WIB`;
}

export function formatHeaderClock(now = new Date()): string {
  return `${headerTimeFormatter.format(now)} - ${headerDateFormatter.format(now)}`;
}

export function formatRelativeAge(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return 'Baru saja';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Baru saja';
  if (mins < 60) return `${mins} menit lalu`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  return `${days} hari lalu`;
}

export const REPORT_STATUS_META: Record<
  ReportStatus,
  { label: string; shortLabel: string; badgeClass: string; dotClass: string }
> = {
  NEED_ACTION: {
    label: 'Perlu Ditindak',
    shortLabel: 'Perlu Ditindak',
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
    dotClass: 'bg-red-600',
  },
  NEEDS_REVISION: {
    label: 'Perlu Revisi',
    shortLabel: 'Perlu Revisi',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    dotClass: 'bg-amber-500',
  },
  PENDING_VALIDATION: {
    label: 'Menunggu Validasi Dinas',
    shortLabel: 'Menunggu Validasi',
    badgeClass: 'bg-blue-50 text-primary border-accent',
    dotClass: 'bg-primary',
  },
  VALIDATED: {
    label: 'Tervalidasi',
    shortLabel: 'Tervalidasi',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-600',
  },
};

export const ENFORCEMENT_ACTION_LABELS: Record<EnforcementActionType, string> = {
  EDUCATION_WARNING: 'Pindah Mandiri (Pasca Edukasi)',
  ADMINISTRATIVE_ACTION: 'Menolak / Penindakan Lanjutan',
  RELOCATION_ASSISTANCE: 'Direlokasi ke Lokasi Binaan',
};

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  REPORT_CREATED: 'Laporan Pelanggaran Dibuat',
  INCIDENT_ESCALATED: 'Eskalasi Insiden (Penambahan PKL)',
  MANUAL_EVIDENCE_UPDATED: 'Bukti Manual Diperbarui',
  ACTION_SUBMITTED: 'Hasil Penindakan Dikirim Satpol PP',
  REVISION_REQUESTED: 'Permintaan Revisi dari Dinas',
  REVISION_SUBMITTED: 'Revisi Bukti Dikirim Ulang',
  REPORT_VALIDATED: 'Laporan Divalidasi Dinas',
  RELOCATION_ASSIGNED: 'Lokasi Binaan Relokasi Ditetapkan',
  RELOCATION_OVERRIDDEN: 'Alokasi Relokasi Disesuaikan Sudin',
};

export const CAPACITY_STATUS_META: Record<
  CapacityStatus,
  { label: string; badgeClass: string; barClass: string }
> = {
  AVAILABLE: {
    label: 'Tersedia',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    barClass: 'bg-emerald-500',
  },
  NEAR_FULL: {
    label: 'Hampir Penuh',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    barClass: 'bg-amber-500',
  },
  FULL: {
    label: 'Penuh',
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
    barClass: 'bg-red-500',
  },
};

export const RELOCATION_MATCH_META: Record<
  RelocationMatchStatus,
  { label: string; description: string; badgeClass: string }
> = {
  NEAREST_AVAILABLE: {
    label: 'Terdekat Muat',
    description: 'Lokasi binaan terdekat cukup menampung seluruh PKL.',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  FALLBACK_AVAILABLE: {
    label: 'Dialihkan ke Alternatif Terdekat',
    description: 'Lokasi terdekat penuh/kurang; dialihkan utuh ke alternatif terdekat yang muat.',
    badgeClass: 'bg-blue-50 text-primary border-accent',
  },
  SPLIT_FALLBACK: {
    label: 'Split Darurat (Multi-Lokasi)',
    description: 'Tidak ada satu lokasi yang muat utuh; PKL dibagi ke beberapa lokasi terdekat.',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  PARTIAL_UNACCOMMODATED: {
    label: 'Sebagian Belum Tertampung',
    description: 'Sisa kapasitas kota hanya menampung sebagian PKL; sisanya perlu koordinasi Sudin.',
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
  },
  ALL_SITES_FULL: {
    label: 'Semua Lokasi Penuh',
    description: 'Seluruh lokasi binaan aktif saat ini penuh; perlu penambahan selter oleh Sudin.',
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
  },
};

export function formatSlaDuration(startIso: string, endIso: string | null): string {
  if (!endIso) return '-';
  const diffMin = Math.max(
    1,
    Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60000),
  );
  if (diffMin < 60) return `${diffMin} menit`;
  const hours = Math.floor(diffMin / 60);
  const rem = diffMin % 60;
  return rem === 0 ? `${hours} jam` : `${hours} jam ${rem} mnt`;
}
