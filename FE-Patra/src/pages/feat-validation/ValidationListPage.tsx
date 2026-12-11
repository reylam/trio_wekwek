import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Clock,
  Compass,
  FileText,
  Loader2,
  Search,
  Timer,
  X,
} from 'lucide-react';
import { DinasTopHeader } from '@/components/layout/DinasLayout';
import { PaginationEllipsisInput } from '@/components/ui/PaginationEllipsisInput';
import { useAuth } from '@/context/AuthContext';
import { getUserScopeKey } from '@/lib/capacityHelpers';
import {
  buildTeamLabelMap,
  classifyResponseSpeed,
  computeResponseMinutes,
  formatResponseBadgeLabel,
  formatWibClockTime,
  resolveReporterLabel,
  VALIDATION_STATUS_DISPLAY,
} from '@/lib/dinasUiHelpers';
import { buildPaginationItems } from '@/lib/reportHelpers';
import { dinasAnalyticsApi, dinasReportApi } from '@/services/dinasApi';
import type { ReportStatus } from '@/types';
import { cn } from '@/lib/utils';

type ValidationTabKey =
  | 'PENDING_VALIDATION'
  | 'RELOCATION_QUEUE'
  | 'VALIDATED'
  | 'NEEDS_REVISION';

const VALIDATION_TABS: Array<{ key: ValidationTabKey; label: string; short: string }> = [
  { key: 'PENDING_VALIDATION', label: 'Menunggu Validasi', short: 'Menunggu' },
  { key: 'RELOCATION_QUEUE', label: 'Pengajuan Relokasi', short: 'Relokasi' },
  { key: 'VALIDATED', label: 'Tervalidasi', short: 'Tervalidasi' },
  { key: 'NEEDS_REVISION', label: 'Ditolak / Revisi', short: 'Revisi' },
];

const INACTIVE_FOLDER_FILLS = ['#E5F0FE', '#CAE0FC', '#AED0FA'];

const FOLDER_TAB_FIRST_PATH =
  'M 0 54 L 0 18 Q 0 2 18 2 L 128 2 Q 140 2 144 14 L 153 46 Q 156 54 160 54 Z';

const FOLDER_TAB_MIDDLE_PATH =
  'M 0 54 Q 4 54 7 46 L 16 14 Q 20 2 32 2 L 128 2 Q 140 2 144 14 L 153 46 Q 156 54 160 54 Z';

function TabCount({ value, selected }: { value: number | undefined; selected: boolean }) {
  if (value === undefined) return null;
  return (
    <span
      className={cn(
        'inline-flex min-w-[20px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums transition-colors',
        selected ? 'bg-white/25 text-current md:bg-primary/10 md:text-primary' : 'bg-primary/10 text-primary',
      )}
    >
      {value}
    </span>
  );
}

export default function ValidationListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<ValidationTabKey>('PENDING_VALIDATION');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);

  const buildQueryParams = (tab: ValidationTabKey, pageNo: number, pageSize: number) => {
    const base = {
      search: appliedSearch || undefined,
      page: pageNo,
      pageSize,
    };
    if (tab === 'RELOCATION_QUEUE') {
      return {
        ...base,
        relocationRequested: true,
        statuses: ['PENDING_VALIDATION', 'VALIDATED'] as ReportStatus[],
      };
    }
    return {
      ...base,
      statuses: [tab] as ReportStatus[],
    };
  };
  const queryParams = buildQueryParams(activeTab, page, 10);

  // Jumlah laporan per tab (ikut pencarian) untuk lencana di tiap tab
  const tabCountQueries = useQueries({
    queries: VALIDATION_TABS.map((tab) => ({
      queryKey: ['dinas', 'reports', 'count', getUserScopeKey(user), tab.key, appliedSearch],
      queryFn: () => dinasReportApi.list(buildQueryParams(tab.key, 1, 1)),
      enabled: Boolean(user),
      staleTime: 30_000,
    })),
  });

  const reportsQuery = useQuery({
    queryKey: ['dinas', 'reports', 'list', getUserScopeKey(user), activeTab, appliedSearch, page],
    queryFn: () => dinasReportApi.list(queryParams),
    placeholderData: (prev) => prev,
  });

  const tabCounts = VALIDATION_TABS.map((tab, i) => {
    const total = tabCountQueries[i]?.data?.pagination.totalItems;
    return tab.key === activeTab && reportsQuery.data
      ? reportsQuery.data.pagination.totalItems
      : total;
  });

  // Gunakan endpoint analitik yang sudah ada untuk memetakan teamId -> Nama Tim & Kecamatan
  const analyticsQuery = useQuery({
    queryKey: ['dinas', 'analytics', getUserScopeKey(user)],
    queryFn: () => dinasAnalyticsApi.getAnalytics(),
    enabled: Boolean(user),
    staleTime: 60_000,
  });

  const teamLabelMap = useMemo(
    () => buildTeamLabelMap(analyticsQuery.data?.teamPerformance ?? []),
    [analyticsQuery.data?.teamPerformance],
  );

  const reports = reportsQuery.data?.reports ?? [];
  const pagination = reportsQuery.data?.pagination ?? {
    page: 1,
    pageSize: 10,
    totalItems: 0,
    totalPages: 0,
  };

  const paginationItems = useMemo(
    () =>
      pagination.totalPages > 1
        ? buildPaginationItems(pagination.page, pagination.totalPages)
        : [],
    [pagination.page, pagination.totalPages],
  );

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  const handleTabChange = (nextTab: ValidationTabKey) => {
    setActiveTab(nextTab);
    setPage(1);
  };

  const activeIdx = VALIDATION_TABS.findIndex((t) => t.key === activeTab);
  let inactiveSlot = 0;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <DinasTopHeader />

      <section data-tour="dinas-validation-panel">
        {/* Baris Tab Folder + Pencarian */}
        <div className="flex flex-col-reverse gap-3 xl:flex-row xl:items-end xl:justify-between xl:gap-4">
          {/* Tab Folder: 4 tab selalu terlihat penuh (label ringkas + angka bertumpuk di HP) */}
          <div
            className="flex items-end gap-0 pt-2"
            role="tablist"
            aria-label="Filter status validasi"
          >
            {VALIDATION_TABS.map((tab, idx) => {
              const isSelected = activeTab === tab.key;
              const fillColor = isSelected
                ? '#FFFFFF'
                : INACTIVE_FOLDER_FILLS[
                    Math.min(inactiveSlot++, INACTIVE_FOLDER_FILLS.length - 1)
                  ];
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => handleTabChange(tab.key)}
                  style={{ zIndex: isSelected ? 30 : 20 - Math.abs(idx - activeIdx) }}
                  className={cn(
                    'group relative -mb-px flex h-[52px] min-w-0 flex-1 items-center justify-center text-center text-xs leading-tight transition md:min-w-[140px] md:flex-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 lg:min-w-[140px]',
                    idx > 0 && '-ml-3.5',
                    idx === 0 ? 'pl-2 pr-4 md:pl-4 md:pr-6' : 'px-3 md:px-5',
                    isSelected
                      ? 'font-semibold text-primary drop-shadow-[0_-2px_6px_rgba(15,23,42,0.08)]'
                      : 'font-medium text-[#6B7E9E] hover:text-primary',
                  )}
                >
                  <svg
                    viewBox="0 0 160 54"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                  >
                    <path
                      d={idx === 0 ? FOLDER_TAB_FIRST_PATH : FOLDER_TAB_MIDDLE_PATH}
                      fill={fillColor}
                    />
                  </svg>
                  <span className="relative z-10 flex flex-col items-center gap-0.5 md:flex-row md:gap-1.5">
                    <span className="whitespace-nowrap">
                      <span className="md:hidden">{tab.short}</span>
                      <span className="hidden md:inline">{tab.label}</span>
                    </span>
                    <TabCount value={tabCounts[idx]} selected={isSelected} />
                  </span>
                </button>
              );
            })}
          </div>

          {/* Search Pill + Button */}
          <form
            onSubmit={handleSearchSubmit}
            className="flex w-full items-center gap-2 md:w-auto md:self-end xl:self-auto xl:pb-2.5"
          >
            <div className="relative flex-1 md:w-56 lg:w-64">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchInput(val);
                  if (val === '' && appliedSearch !== '') {
                    setPage(1);
                    setAppliedSearch('');
                  }
                }}
                placeholder="Cari laporan..."
                aria-label="Cari kode laporan atau ruas jalan"
                className="w-full rounded-full bg-[#ECEEF2] py-2 pl-10 pr-8 text-xs text-slate-800 placeholder:text-slate-400 outline-none transition focus:bg-white focus:ring-2 focus:ring-primary/25"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    if (appliedSearch !== '') {
                      setPage(1);
                      setAppliedSearch('');
                    }
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-primary"
                  aria-label="Hapus pencarian"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="submit"
              className="shrink-0 rounded-full bg-[#06327D] px-6 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-primary"
            >
              Cari
            </button>
          </form>
        </div>

        {/* Kartu Utama Tabel & Daftar Mobile */}
        <div
          className={cn(
            'relative z-10 rounded-2xl bg-white p-4 shadow-[0_10px_35px_-15px_rgba(15,23,42,0.14)] sm:p-6',
            activeTab === 'PENDING_VALIDATION' && 'rounded-tl-none',
          )}
        >
          {reportsQuery.isLoading ? (
            <div className="flex min-h-[280px] items-center justify-center gap-3 text-sm font-semibold text-primary">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>Memuat daftar laporan validasi...</span>
            </div>
          ) : reportsQuery.isError ? (
            <div className="py-12 text-center">
              <AlertCircle className="mx-auto h-9 w-9 text-red-500" />
              <p className="mt-2 text-sm font-semibold text-slate-800">
                Gagal memuat daftar laporan
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {(reportsQuery.error as Error | null)?.message}
              </p>
            </div>
          ) : reports.length === 0 ? (
            <div className="my-4 rounded-2xl border border-dashed border-slate-200 bg-canvas/60 px-6 py-12 text-center">
              <FileText className="mx-auto h-9 w-9 text-secondary" />
              <p className="mt-2.5 text-sm font-semibold text-slate-700">
                Tidak ada laporan pada kategori ini
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Pilih tab status lain atau ubah kata kunci pencarian Anda.
              </p>
            </div>
          ) : (
            <>
              {/* Tabel Desktop (md+) */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[780px] border-collapse text-left">
                  <thead>
                    <tr className="text-xs font-semibold text-slate-600">
                      <th className="bg-[#D9DFE9] py-3 pl-4 pr-3 first:rounded-l-xl">
                        ID Laporan
                      </th>
                      <th className="bg-[#D9DFE9] px-3 py-3">Ruas Jalan</th>
                      <th className="bg-[#D9DFE9] px-3 py-3">Nama Pelapor</th>
                      <th className="bg-[#D9DFE9] px-3 py-3 text-center">
                        Waktu Deteksi &amp; Tindak
                      </th>
                      <th className="bg-[#D9DFE9] px-3 py-3 text-center">Relokasi</th>
                      <th className="bg-[#D9DFE9] px-3 py-3 text-center">Status</th>
                      <th className="bg-[#D9DFE9] py-3 pl-3 pr-4 text-center last:rounded-r-xl">
                        Aksi
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {reports.map((rep) => {
                      const statusDisplay = VALIDATION_STATUS_DISPLAY[rep.status];
                      const reporterLabel = resolveReporterLabel(rep.assignedTeamId, teamLabelMap);
                      const responseMinutes = computeResponseMinutes(
                        rep.createdAt,
                        rep.actionSubmittedAt,
                      );
                      const speed = classifyResponseSpeed(responseMinutes);
                      const speedLabel = formatResponseBadgeLabel(responseMinutes);

                      return (
                        <tr
                          key={rep.id}
                          onClick={() => navigate(`/dinas/validasi/${rep.id}`)}
                          className="cursor-pointer transition hover:bg-canvas/70"
                        >
                          <td className="py-4 pl-4 pr-3 align-middle">
                            <span className="block max-w-[115px] break-words font-mono text-[11px] font-semibold leading-snug text-primary">
                              {rep.reportCode}
                            </span>
                          </td>

                          <td className="max-w-[210px] px-3 py-4 align-middle">
                            <p
                              title={rep.address}
                              className="line-clamp-2 font-medium leading-snug text-primary"
                            >
                              {rep.address}
                            </p>
                          </td>

                          <td className="max-w-[160px] px-3 py-4 align-middle">
                            <p className="line-clamp-2 font-medium leading-snug text-primary">
                              {reporterLabel}
                            </p>
                          </td>

                          <td className="px-3 py-4 text-center align-middle">
                            <div className="inline-flex flex-col items-center gap-1">
                              <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-semibold text-primary">
                                <span>AI: {formatWibClockTime(rep.createdAt)}</span>
                                <ArrowRight className="h-3 w-3 shrink-0 text-primary/70" />
                                <span>
                                  {rep.actionSubmittedAt
                                    ? formatWibClockTime(rep.actionSubmittedAt)
                                    : 'Belum'}
                                </span>
                              </span>

                              {speed !== 'none' && speedLabel && (
                                <span
                                  className={cn(
                                    'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold',
                                    speed === 'fast'
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                      : 'border-slate-300 bg-slate-50 text-slate-500',
                                  )}
                                >
                                  {speed === 'fast' ? (
                                    <Timer className="h-2.5 w-2.5" />
                                  ) : (
                                    <Clock className="h-2.5 w-2.5" />
                                  )}
                                  <span>{speedLabel}</span>
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="px-3 py-4 text-center align-middle">
                            {rep.relocationSiteId ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                <Compass className="h-3 w-3 shrink-0" />
                                <span>Ditetapkan</span>
                              </span>
                            ) : rep.relocationRequested ? (
                              <span className="font-semibold text-primary">Diajukan</span>
                            ) : (
                              <span className="text-slate-400">Tidak</span>
                            )}
                          </td>

                          <td className="px-3 py-4 text-center align-middle">
                            <span
                              className={cn(
                                'inline-flex whitespace-nowrap rounded-full border px-3 py-1 text-[11px] font-semibold',
                                statusDisplay.badgeClass,
                              )}
                            >
                              {statusDisplay.label}
                            </span>
                          </td>

                          <td className="py-4 pl-3 pr-4 text-center align-middle">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(`/dinas/validasi/${rep.id}`);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#0B47A9] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-primary"
                            >
                              <span>Detail</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Kartu Mobile (< md) */}
              <div className="space-y-3 md:hidden">
                {reports.map((rep) => {
                  const statusDisplay = VALIDATION_STATUS_DISPLAY[rep.status];
                  const reporterLabel = resolveReporterLabel(rep.assignedTeamId, teamLabelMap);
                  const responseMinutes = computeResponseMinutes(
                    rep.createdAt,
                    rep.actionSubmittedAt,
                  );
                  const speed = classifyResponseSpeed(responseMinutes);
                  const speedLabel = formatResponseBadgeLabel(responseMinutes);

                  return (
                    <div
                      key={rep.id}
                      onClick={() => navigate(`/dinas/validasi/${rep.id}`)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navigate(`/dinas/validasi/${rep.id}`);
                        }
                      }}
                      className="cursor-pointer rounded-2xl border border-slate-200/80 bg-canvas/50 p-4 transition hover:border-primary/50 hover:bg-white"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-primary">
                          {rep.reportCode}
                        </span>
                        <span
                          className={cn(
                            'rounded-full border px-2.5 py-0.5 text-[10px] font-semibold',
                            statusDisplay.badgeClass,
                          )}
                        >
                          {statusDisplay.label}
                        </span>
                      </div>

                      <p className="mt-2 text-sm font-semibold leading-snug text-primary">
                        {rep.address}
                      </p>
                      <p className="mt-1 text-xs font-medium text-slate-600">{reporterLabel}</p>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-3">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="inline-flex items-center gap-1 font-semibold text-primary">
                            <span>AI: {formatWibClockTime(rep.createdAt)}</span>
                            <ArrowRight className="h-3 w-3" />
                            <span>
                              {rep.actionSubmittedAt
                                ? formatWibClockTime(rep.actionSubmittedAt)
                                : 'Belum'}
                            </span>
                          </span>
                          {speed !== 'none' && speedLabel && (
                            <span
                              className={cn(
                                'inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                                speed === 'fast'
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                  : 'border-slate-300 bg-slate-50 text-slate-500',
                              )}
                            >
                              {speed === 'fast' ? (
                                <Timer className="h-2.5 w-2.5" />
                              ) : (
                                <Clock className="h-2.5 w-2.5" />
                              )}
                              <span>{speedLabel}</span>
                            </span>
                          )}
                          {rep.relocationSiteId ? (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                              Relokasi Ditetapkan
                            </span>
                          ) : rep.relocationRequested ? (
                            <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-primary">
                              Relokasi Diajukan
                            </span>
                          ) : null}
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(`/dinas/validasi/${rep.id}`);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#0B47A9] px-3 py-1.5 text-[11px] font-semibold text-white"
                        >
                          <span>Detail</span>
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pagination (selaras ReportsListPage pill pagination) */}
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs text-slate-500">
                <span>
                  Total <strong className="text-slate-800">{pagination.totalItems}</strong>{' '}
                  laporan
                </span>

                {pagination.totalPages > 1 && (
                  <div className="flex items-center gap-2">
                    {pagination.page > 1 && (
                      <button
                        type="button"
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E9F1FD] text-primary transition hover:bg-primary hover:text-white"
                        aria-label="Halaman sebelumnya"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <div className="inline-flex items-center gap-1 rounded-full bg-[#E9F1FD] px-2 py-1">
                      {paginationItems.map((item, idx) =>
                        item === 'ellipsis' ? (
                          <PaginationEllipsisInput
                            key={`ellipsis-${idx}`}
                            totalPages={pagination.totalPages}
                            onJump={setPage}
                            compact
                          />
                        ) : (
                          <button
                            key={item}
                            type="button"
                            onClick={() => setPage(item)}
                            className={cn(
                              'flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition',
                              pagination.page === item
                                ? 'bg-white text-primary shadow-sm'
                                : 'text-primary/75 hover:bg-white/60',
                            )}
                          >
                            {item}
                          </button>
                        ),
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={pagination.page >= pagination.totalPages}
                      onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E9F1FD] text-primary transition hover:bg-primary hover:text-white disabled:opacity-40"
                      aria-label="Halaman berikutnya"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
