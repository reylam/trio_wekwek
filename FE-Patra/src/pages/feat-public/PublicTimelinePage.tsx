import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, ChevronDown, Loader2, RefreshCw } from 'lucide-react';
import {
  normalizeCityParam,
  resolvePublicTimelineRow,
  type TimelineCellTone,
} from '@/lib/publicHelpers';
import { publicApi } from '@/services/publicApi';
import { cn } from '@/lib/utils';

const TONE_TEXT_CLASS: Record<TimelineCellTone, string> = {
  primary: 'text-[#043FA5]',
  amber: 'text-[#D97706]',
  danger: 'text-[#B91C1C]',
};

export default function PublicTimelinePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedCity, setSelectedCity] = useState<string>(
    () => searchParams.get('city') || 'all',
  );

  const citiesQuery = useQuery({
    queryKey: ['public', 'cities'],
    queryFn: () => publicApi.listCities(),
    staleTime: 10 * 60_000,
  });

  const cityQueryArg = normalizeCityParam(selectedCity);

  const auditQuery = useQuery({
    queryKey: ['public', 'audit-feed', selectedCity],
    queryFn: () => publicApi.getAuditFeed({ city: cityQueryArg, limit: 50 }),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const cities = citiesQuery.data ?? [];
  const items = auditQuery.data?.items ?? [];

  const handleCityChange = (nextCity: string) => {
    setSelectedCity(nextCity);
    if (nextCity === 'all') {
      setSearchParams({});
    } else {
      setSearchParams({ city: nextCity });
    }
  };

  return (
    <div className="relative flex min-h-[calc(100vh-4rem-48px)] flex-col justify-center overflow-hidden bg-white px-4 py-8 sm:px-6 sm:py-10 lg:px-10">
      {/* Latar Ilustrasi Perkotaan, Rumput & Jalan Beraspal (Sesuai Public - Timeline.png) */}
      <svg
        viewBox="0 0 1440 420"
        preserveAspectRatio="xMidYMax slice"
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-0 h-[360px] w-full select-none sm:h-[420px] lg:h-[460px]"
      >
        {/* Siluet Gedung Latar Halus */}
        <g fill="#E5EFFB" opacity="0.7">
          <rect x="0" y="95" width="76" height="175" rx="4" />
          <rect x="64" y="65" width="90" height="205" rx="4" />
          <rect x="145" y="125" width="65" height="145" rx="4" />
          <rect x="1210" y="110" width="80" height="160" rx="4" />
          <rect x="1282" y="75" width="95" height="195" rx="4" />
          <rect x="1365" y="135" width="75" height="135" rx="4" />
        </g>
        <g fill="#F4E2D8" opacity="0.55">
          <rect x="38" y="135" width="74" height="135" rx="4" />
          <rect x="1140" y="145" width="84" height="125" rx="4" />
        </g>

        {/* Semak & Rumput Tepi Jalan Atas */}
        <path
          d="M0,255 Q45,232 95,248 Q145,228 210,248 Q260,238 310,255 L1440,255 L1440,285 L0,285 Z"
          fill="#9FD13B"
        />
        <rect x="0" y="266" width="1440" height="18" fill="#8CC42B" />

        {/* Jalan Raya Abu-Abu dengan Marka Putih */}
        <rect x="0" y="280" width="1440" height="140" fill="#8C9094" />
        <g fill="#FFFFFF" opacity="0.9">
          <ellipse cx="30" cy="346" rx="34" ry="8" />
          <ellipse cx="215" cy="346" rx="34" ry="8" />
          <ellipse cx="400" cy="346" rx="34" ry="8" />
          <ellipse cx="585" cy="346" rx="34" ry="8" />
          <ellipse cx="770" cy="346" rx="34" ry="8" />
          <ellipse cx="955" cy="346" rx="34" ry="8" />
          <ellipse cx="1140" cy="346" rx="34" ry="8" />
          <ellipse cx="1325" cy="346" rx="34" ry="8" />
        </g>

        {/* Aksen Rumput Bawah */}
        <path
          d="M0,420 L0,396 Q35,382 65,402 Q95,388 130,408 L180,420 Z
             M340,420 L375,392 Q410,384 440,406 L485,420 Z
             M620,420 Q655,394 695,404 Q740,382 780,406 L825,420 Z
             M950,420 L985,394 Q1025,380 1065,402 Q1105,390 1135,420 Z
             M1275,420 Q1315,386 1355,404 Q1395,388 1440,408 L1440,420 Z"
          fill="#9FD13B"
        />
      </svg>

      {/* Konten Utama */}
      <div className="relative z-10 mx-auto w-full max-w-6xl">
        {/* Filter Wilayah Ringkas (Kanan Atas di Atas Tabel) */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
          <p className="text-xs font-semibold text-slate-500">
            Menampilkan{' '}
            <span className="font-bold text-primary">{items.length}</span> catatan
            terbaru{cityQueryArg ? ` di ${cityQueryArg}` : ' lintas wilayah'}
          </p>

          <div className="flex items-center gap-2">
            <div className="relative">
              <select
                aria-label="Filter wilayah timeline publik"
                value={selectedCity}
                onChange={(e) => handleCityChange(e.target.value)}
                className="appearance-none rounded-full border border-slate-200 bg-white py-1.5 pl-3.5 pr-8 text-xs font-semibold text-primary shadow-sm outline-none transition hover:border-primary/40 focus:border-primary focus:ring-2 focus:ring-primary/15"
              >
                <option value="all">Semua Wilayah ({cities.length || 17})</option>
                {cities.map((c) => (
                  <option key={c.id} value={c.city}>
                    {c.city}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-primary/70"
                aria-hidden="true"
              />
            </div>

            <button
              type="button"
              onClick={() => void auditQuery.refetch()}
              disabled={auditQuery.isFetching}
              aria-label="Muat ulang data timeline"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-primary shadow-sm transition hover:border-primary/40 hover:bg-[#EEF4FC] disabled:opacity-60"
            >
              <RefreshCw
                className={cn(
                  'h-3.5 w-3.5',
                  auditQuery.isFetching && 'animate-spin',
                )}
              />
            </button>
          </div>
        </div>

        {/* Kartu Tabel Timeline Publik */}
        <div className="overflow-hidden rounded-3xl bg-white shadow-[0_20px_55px_-16px_rgba(4,63,165,0.24)] ring-1 ring-slate-200/70">
          {/* Header Biru Cobalt (Desktop 4 Kolom / Mobile Ringkas) */}
          <div className="bg-[#043FA5] px-5 py-4 text-white sm:px-7 md:grid md:grid-cols-[1.65fr_0.95fr_1.15fr_1.15fr] md:items-center md:gap-4 md:px-8 md:py-5">
            <span className="hidden text-sm font-bold md:block lg:text-base">
              Lokasi Terdeteksi
            </span>
            <span className="hidden text-center text-sm font-bold md:block lg:text-base">
              Waktu Terdeteksi
            </span>
            <span className="hidden text-center text-sm font-bold md:block lg:text-base">
              Penindakan Satpol PP
            </span>
            <span className="hidden text-center text-sm font-bold md:block lg:text-base">
              Tervalidasi Dinas
            </span>

            {/* Mobile Header */}
            <div className="flex items-center justify-between md:hidden">
              <h1 className="text-sm font-bold">
                Timeline Penindakan &amp; Validasi
              </h1>
              <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold">
                {items.length} data
              </span>
            </div>
          </div>

          {/* Body Tabel dengan Scrollbar Biru PATRA */}
          {auditQuery.isLoading ? (
            <div className="flex min-h-[280px] items-center justify-center gap-2.5 text-xs font-semibold text-primary">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Memuat rekam jejak real-time...</span>
            </div>
          ) : auditQuery.isError ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 px-6 py-10 text-center">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#B91C1C]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>Gagal memuat data Timeline publik dari server.</span>
              </div>
              <button
                type="button"
                onClick={() => void auditQuery.refetch()}
                className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#002870]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Coba Lagi</span>
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="flex min-h-[240px] items-center justify-center px-6 py-12 text-center text-xs font-medium text-slate-500">
              Belum ada rekam jejak penindakan untuk wilayah yang dipilih.
            </div>
          ) : (
            <div className="patra-blue-scroll max-h-[380px] overflow-y-auto sm:max-h-[420px]">
              {items.map((item) => {
                const row = resolvePublicTimelineRow(item);
                return (
                  <div
                    key={item.id}
                    className="odd:bg-white even:bg-[#EAF2FC] transition-colors"
                  >
                    {/* Tampilan Desktop / Tablet (4 Kolom Sejajar Sesuai Mockup) */}
                    <div className="hidden md:grid md:grid-cols-[1.65fr_0.95fr_1.15fr_1.15fr] md:items-center md:gap-4 md:px-8 md:py-4">
                      <div className="min-w-0">
                        <p
                          title={`${row.location} (${item.city} • ${item.reportCode})`}
                          className="truncate text-xs font-semibold text-[#043FA5] lg:text-[13.5px]"
                        >
                          {row.location}
                        </p>
                      </div>

                      <p className="text-center text-xs font-semibold text-[#043FA5] tabular-nums lg:text-[13.5px]">
                        {row.detectedTime}
                      </p>

                      <p
                        className={cn(
                          'text-center text-xs font-semibold tabular-nums lg:text-[13.5px]',
                          TONE_TEXT_CLASS[row.satpol.tone],
                        )}
                      >
                        {row.satpol.text}
                      </p>

                      <p
                        className={cn(
                          'text-center text-xs font-semibold tabular-nums lg:text-[13.5px]',
                          TONE_TEXT_CLASS[row.dinas.tone],
                        )}
                      >
                        {row.dinas.text}
                      </p>
                    </div>

                    {/* Tampilan Mobile (< md) */}
                    <div className="space-y-2.5 px-4 py-3.5 md:hidden">
                      <div>
                        <p className="text-xs font-bold leading-snug text-[#043FA5]">
                          {row.location}
                        </p>
                        <p className="mt-0.5 text-[10.5px] font-medium text-slate-500">
                          {item.city} • {item.reportCode}
                        </p>
                      </div>

                      <div className="grid grid-cols-3 gap-2 rounded-xl bg-white/80 p-2.5 text-center ring-1 ring-slate-200/60">
                        <div>
                          <span className="block text-[9.5px] font-semibold uppercase tracking-wide text-slate-400">
                            Terdeteksi
                          </span>
                          <span className="mt-0.5 block text-[11px] font-bold text-[#043FA5] tabular-nums">
                            {row.detectedTime}
                          </span>
                        </div>

                        <div>
                          <span className="block text-[9.5px] font-semibold uppercase tracking-wide text-slate-400">
                            Satpol PP
                          </span>
                          <span
                            className={cn(
                              'mt-0.5 block text-[11px] font-bold leading-tight tabular-nums',
                              TONE_TEXT_CLASS[row.satpol.tone],
                            )}
                          >
                            {row.satpol.text}
                          </span>
                        </div>

                        <div>
                          <span className="block text-[9.5px] font-semibold uppercase tracking-wide text-slate-400">
                            Dinas
                          </span>
                          <span
                            className={cn(
                              'mt-0.5 block text-[11px] font-bold leading-tight tabular-nums',
                              TONE_TEXT_CLASS[row.dinas.tone],
                            )}
                          >
                            {row.dinas.text}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Keterangan Transparan di Atas Jalan Raya (Sesuai Mockup Public - Timeline.png) */}
        <div className="mx-auto mt-5 w-fit max-w-3xl rounded-xl border border-white/45 bg-slate-600/35 px-4 py-2 text-center shadow-sm backdrop-blur-sm sm:mt-6 sm:px-6 sm:py-2.5">
          <p className="text-[11px] font-medium italic leading-relaxed text-white sm:text-xs lg:text-[13px]">
            Tabel diatas adalah rekam jejak penertiban Satpol PP hingga validasi
            relokasi Dinas UMKM secara real-time.
          </p>
        </div>
      </div>
    </div>
  );
}
