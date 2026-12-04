import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, RefreshCw } from 'lucide-react';
import publicFooterCharactersUrl from '@/assets/images/Public Footer.webp';
import publicFooterSceneryUrl from '@/assets/images/Public Footer 2.webp';
import publicHeaderBgUrl from '@/assets/images/Public Header.webp';
import CitySearchCombobox from '@/components/public/CitySearchCombobox';
import Reveal from '@/components/ui/Reveal';
import { useImagesReady } from '@/lib/imagePreloader';
import { SatpolRadioOfficerSvg } from '@/components/reports/SatpolIllustrations';
import { formatKpiSla } from '@/lib/dinasHelpers';
import { publicApi } from '@/services/publicApi';
import { cn } from '@/lib/utils';

const TIMELINE_STEPS = [
  {
    id: 'step-1',
    title: '1. Pemantauan Koridor',
    description:
      'Pantau kepadatan dan potensi pelanggaran trotoar secara internal rekaman CCTV serta foto mentah warga tetap aman dan tidak dipublikasikan.',
    desktopSide: 'left' as const,
  },
  {
    id: 'step-2',
    title: '2. Pendekatan Persuasif',
    description:
      'Satpol PP turun langsung ke lapangan secara persuasif sekaligus mendata pedagang yang butuh tempat usaha resmi.',
    desktopSide: 'right' as const,
  },
  {
    id: 'step-3',
    title: '3. Relokasi ke Zona Hijau',
    description:
      'Dinas UMKM mengarahkan pedagang ke lokasi binaan resmi yang legal, tertata, dan tetap ramai pembeli.',
    desktopSide: 'left' as const,
  },
] as const;

export default function PublicHomePage() {
  const [selectedCity, setSelectedCity] = useState<string>('all');

  const citiesQuery = useQuery({
    queryKey: ['public', 'cities'],
    queryFn: () => publicApi.listCities(),
    staleTime: 10 * 60_000,
  });

  const cityQueryArg = selectedCity === 'all' ? undefined : selectedCity;

  const overviewQuery = useQuery({
    queryKey: ['public', 'overview', selectedCity],
    queryFn: () => publicApi.getOverview(cityQueryArg),
    staleTime: 60_000,
  });

  const cities = citiesQuery.data ?? [];
  const kpi = overviewQuery.data?.kpi;
  const resolutionPercent = Math.max(
    0,
    Math.min(100, kpi?.resolutionRatePercent ?? 0),
  );
  const activeRegionLabel =
    selectedCity === 'all'
      ? 'Seluruh Kota'
      : (overviewQuery.data?.city ?? selectedCity);

  const kpiCards = [
    {
      key: 'violations',
      title: 'Total Pelanggaran Bulan Ini',
      subtitle: 'Insiden trotoar tercatat pada periode berjalan',
      value: overviewQuery.isLoading
        ? '...'
        : String(kpi?.totalViolationsThisMonth ?? 0),
      titleClass: 'text-[#991B1B]',
      valueClass: 'text-[#991B1B]',
      glowColor: 'rgba(239, 68, 68, 0.16)',
    },
    {
      key: 'resolution',
      title: 'Tingkat Penyelesaian',
      subtitle: 'Diverifikasi silang Satpol PP & Dinas UMKM',
      value: overviewQuery.isLoading ? '...' : `${resolutionPercent}%`,
      titleClass: 'text-[#15803D]',
      valueClass: 'text-[#15803D]',
      glowColor: 'rgba(34, 197, 94, 0.17)',
    },
    {
      key: 'sla',
      title: 'Rata-rata SLA Respons',
      subtitle: 'Jeda deteksi hingga unggah bukti penindakan',
      value: overviewQuery.isLoading
        ? '...'
        : formatKpiSla(kpi?.avgResponseSlaMinutes ?? null),
      titleClass: 'text-[#043FA5]',
      valueClass: 'text-[#043FA5]',
      glowColor: 'rgba(4, 63, 165, 0.16)',
    },
    {
      key: 'relocation',
      title: 'PKL Diarahkan Relokasi',
      subtitle: 'PKL diarahkan ke Lokasi Binaan resmi',
      value: overviewQuery.isLoading
        ? '...'
        : String(kpi?.totalPklDirectedToRelocation ?? 0),
      titleClass: 'text-slate-600',
      valueClass: 'text-slate-500',
      glowColor: 'rgba(100, 116, 139, 0.16)',
    },
  ] as const;

  const heroReady = useImagesReady([publicHeaderBgUrl]);

  return (
    <div className={heroReady ? 'animate-patra-page bg-white' : 'bg-white opacity-0'}>
      {/* HERO BANNER (Public Header.png + Blue Overlay + Officer + Cloud Wave) */}
      <section className="relative z-30 overflow-x-clip bg-[#043FA5]">
        {/* Lapisan background terklip agar dropdown kota bebas menjulur ke bawah tanpa terpotong */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          <img
            src={publicHeaderBgUrl}
            alt=""
            aria-hidden="true"
            decoding="async"
            className="animate-patra-bg h-full w-full select-none object-cover object-center"
          />

          {/* Lapisan gradien biru PATRA agar tipografi putih terbaca kontras */}
          <div className="animate-patra-overlay absolute inset-0 bg-gradient-to-r from-[#043FA5]/90 via-[#0C4AB2]/75 to-[#1559C4]/40" />
          <div className="animate-patra-overlay absolute inset-0 bg-gradient-to-b from-[#043FA5]/35 via-transparent to-[#043FA5]/40" />
        </div>

        <div className="relative mx-auto max-w-7xl px-4 pt-9 pb-28 sm:px-6 sm:pt-12 sm:pb-32 md:pt-14 md:pb-32 lg:px-10 lg:pb-36">
          <div className="relative z-30 max-w-xl md:max-w-[58%] lg:max-w-[54%]">
            <h1
              style={{ ['--enter-delay' as string]: '60ms' }}
              className="animate-patra-text text-[26px] font-extrabold leading-[1.13] tracking-[-0.02em] text-white drop-shadow-sm sm:text-[36px] lg:text-[42px] xl:text-[46px]">
              Mewujudkan Indonesia
              <br />
              Transparan dan Teratur
              <br />
              Melalui Pengawasan
              <br />
              Ruang Publik
            </h1>

            <p
              style={{ ['--enter-delay' as string]: '200ms' }}
              className="animate-patra-text mt-3.5 max-w-[500px] text-xs leading-relaxed text-white/90 sm:mt-4 sm:text-[13.5px] lg:text-sm">
              PATRA (Pantauan Transparan Ruang Publik) dirancang untuk
              menjembatani ketertiban trotoar dan pemberdayaan ekonomi mikro
              secara terukur, terverifikasi lintas instansi, dan menghormati
              privasi warga.
            </p>

            {/* City / Province Searchable Combobox Dropdown (selalu membuka ke bawah) */}
            <div
              data-tour="public-city-filter"
              style={{ ['--enter-delay' as string]: '340ms' }}
              className="animate-patra-text relative mt-8 w-[68%] min-w-[220px] max-w-[270px] sm:w-[320px] sm:max-w-none md:w-[350px]"
            >
              <CitySearchCombobox
                cities={cities}
                value={selectedCity}
                onChange={setSelectedCity}
                isLoading={citiesQuery.isLoading}
                placeholder="Pilih atau ketik Provinsi & Kota..."
                allLabel="Semua Provinsi & Kabupaten/Kota"
              />
            </div>
          </div>

          {/* Ilustrasi Petugas Satpol PP di Kanan Hero (Tuck di belakang awan bawah) */}
          <SatpolRadioOfficerSvg className="animate-patra-rise pointer-events-none absolute bottom-3 right-0 z-10 h-[168px] w-[135px] sm:bottom-1 sm:right-4 sm:h-[290px] sm:w-[235px] md:bottom-0 md:right-4 md:h-[365px] md:w-[295px] lg:right-8 lg:h-[420px] lg:w-[335px] xl:right-10 xl:h-[450px] xl:w-[360px]" />
        </div>

        {/* Pembatas Awan Putih Halus di Bawah Hero */}
        <svg
          viewBox="0 0 1440 120"
          preserveAspectRatio="none"
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -bottom-px z-20 h-14 w-full sm:h-20 lg:h-24"
        >
          <path
            d="M0,120 L0,64
               C28,38 72,38 102,60
               C126,28 178,24 210,56
               C238,34 282,36 306,64
               C338,44 386,48 412,72
               C446,52 496,54 526,76
               C558,54 612,52 644,74
               C678,56 728,58 756,78
               C792,50 848,48 880,72
               C914,42 968,42 1000,68
               C1036,34 1094,32 1126,64
               C1160,28 1222,26 1256,58
               C1292,22 1356,22 1392,56
               C1414,42 1430,44 1440,56
               L1440,120 Z"
            fill="#FFFFFF"
          />
        </svg>
      </section>

      {/* RINGKASAN KINERJA (4 Kartu dengan Glow Warna Lembut) */}
      <section
        id="ringkasan-kpi"
        data-tour="public-kpi"
        className="mx-auto max-w-7xl px-4 pt-6 pb-8 sm:px-6 sm:pt-8 sm:pb-10 lg:px-10 lg:pt-10 lg:pb-12"
      >
        <h2 className="text-lg font-extrabold tracking-tight text-primary sm:text-2xl">
          Ringkasan Kinerja ({activeRegionLabel})
        </h2>

        {overviewQuery.isError ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/60 px-5 py-4">
            <div className="flex items-center gap-2.5 text-xs font-semibold text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>Gagal memuat ringkasan KPI publik dari server.</span>
            </div>
            <button
              type="button"
              onClick={() => void overviewQuery.refetch()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#002870]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Muat Ulang</span>
            </button>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:mt-5 lg:grid-cols-4 lg:gap-5">
            {kpiCards.map((card, cardIndex) => (
              <Reveal key={card.key} delay={cardIndex * 90} className="h-full">
              <div
                style={{
                  backgroundImage: `radial-gradient(circle at 86% 14%, ${card.glowColor}, transparent 68%)`,
                }}
                className="patra-lift flex h-full flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_6px_22px_-10px_rgba(15,23,42,0.14)] hover:shadow-[0_14px_30px_-12px_rgba(15,23,42,0.22)] sm:p-5"
              >
                <div>
                  <h3
                    className={cn(
                      'text-xs font-extrabold leading-snug sm:text-[13px]',
                      card.titleClass,
                    )}
                  >
                    {card.title}
                  </h3>
                  <p className="mt-0.5 text-[10.5px] leading-snug text-slate-500 sm:text-[11px]">
                    {card.subtitle}
                  </p>
                </div>

                <p
                  className={cn(
                    'mt-4 text-2xl font-extrabold tracking-tight tabular-nums sm:mt-5 sm:text-3xl',
                    card.valueClass,
                  )}
                >
                  {card.value}
                </p>
              </div>
              </Reveal>
            ))}
          </div>
        )}
      </section>

      {/* ALUR PENATAAN TERPADU + ILUSTRASI FOOTER TAMAN & JALAN */}
      <section
        id="alur-penataan"
        className="scroll-mt-16 overflow-hidden bg-gradient-to-b from-white via-[#F1F6FE] to-[#BBD8FC] pt-4 sm:pt-6"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-10">
          <h2 className="text-lg font-extrabold tracking-tight text-primary sm:text-2xl">
            Alur Penataan Terpadu
          </h2>

          {/* Timeline Vertikal (Left Track di Mobile, Alternating Zigzag Center Track di Desktop) */}
          <div className="relative mx-auto mt-7 max-w-5xl sm:mt-9">
            {/* Pilar Vertikal Abu-abu Berkelanjutan hingga Menyatu dengan Trotoar Taman */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-16 left-[25px] top-6 z-0 w-5 rounded-t-full bg-slate-200/95 sm:left-[29px] sm:w-6 md:-bottom-24 md:left-1/2 md:top-7 md:w-8 md:-translate-x-1/2"
            />

            <div>
              {TIMELINE_STEPS.map((step, index) => {
                const isRightDesktop = step.desktopSide === 'right';
                return (
                  <Reveal
                    key={step.id}
                    from={isRightDesktop ? 'right' : 'left'}
                    delay={index * 60}
                  >
                  <div
                    className={cn(
                      'relative grid grid-cols-[56px_1fr] items-center gap-3.5 sm:grid-cols-[64px_1fr] sm:gap-5 md:grid-cols-[1fr_92px_1fr] md:gap-6',
                      index < TIMELINE_STEPS.length - 1
                        ? 'pb-7 sm:pb-9 md:pb-12'
                        : 'pb-8 sm:pb-10 md:pb-14',
                    )}
                  >
                    {/* Node Lingkaran Biru */}
                    <div
                      className={cn(
                        'relative z-10 flex justify-center md:col-start-2 md:row-start-1',
                      )}
                    >
                      <span className="patra-node h-11 w-11 rounded-full border-[4px] border-[#043FA5] bg-[#649EEB] shadow-[0_6px_16px_-4px_rgba(4,63,165,0.45)] sm:h-12 sm:w-12 md:h-14 md:w-14 md:border-[5px]" />
                    </div>

                    {/* Kartu Dialog Speech-Bubble */}
                    <div
                      className={cn(
                        'patra-lift relative z-10 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_12px_28px_-14px_rgba(4,63,165,0.22)] hover:shadow-[0_18px_34px_-14px_rgba(4,63,165,0.32)] sm:p-5 md:row-start-1 md:p-6',
                        isRightDesktop ? 'md:col-start-3' : 'md:col-start-1',
                      )}
                    >
                      {/* Segitiga Penunjuk ke Node */}
                      <span
                        aria-hidden="true"
                        className={cn(
                          'pointer-events-none absolute top-1/2 h-0 w-0 -translate-y-1/2 border-y-[10px] border-y-transparent drop-shadow-sm md:border-y-[12px]',
                          isRightDesktop
                            ? '-left-3.5 border-r-[15px] border-r-white md:-left-4 md:border-r-[18px]'
                            : '-left-3.5 border-r-[15px] border-r-white md:left-auto md:-right-4 md:border-r-0 md:border-l-[18px] md:border-l-white',
                        )}
                      />

                      <h3 className="text-sm font-extrabold text-primary sm:text-base lg:text-lg">
                        {step.title}
                      </h3>
                      <p className="mt-1.5 text-[11.5px] leading-relaxed text-primary/80 sm:text-xs lg:text-[13px]">
                        {step.description}
                      </p>
                    </div>
                  </div>
                  </Reveal>
                );
              })}
            </div>
          </div>
        </div>

        {/* Ilustrasi Footer Taman, Pejalan Kaki, PKL & Satpol PP Menyatu di Atas Jalan */}
        <Reveal className="relative z-10 -mt-6 w-full overflow-hidden sm:-mt-8 md:-mt-10">
          <div className="relative mx-auto w-full max-w-[1600px]">
            <img
              src={publicFooterSceneryUrl}
              alt=""
              aria-hidden="true"
              decoding="async"
              draggable={false}
              className="patra-fade pointer-events-none block h-[175px] w-full select-none object-cover object-bottom sm:h-[235px] md:h-auto md:aspect-[3790/1328]"
            />

            <img
              src={publicFooterCharactersUrl}
              alt="Ilustrasi suasana taman kota tertib bersama masyarakat, pedagang binaan, dan petugas Satpol PP"
              decoding="async"
              draggable={false}
              className="patra-rise pointer-events-none absolute -left-[2%] bottom-[31%] z-10 w-[104%] max-w-none select-none object-contain md:inset-x-0 md:mx-auto md:w-[92%] md:max-w-[1440px]"
            />
          </div>
        </Reveal>
      </section>
    </div>
  );
}
