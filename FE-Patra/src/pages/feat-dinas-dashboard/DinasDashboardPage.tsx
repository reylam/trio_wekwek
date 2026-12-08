import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import L from 'leaflet';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Clock,
  Download,
  FileText,
  Loader2,
  MapPin,
  Maximize2,
  RefreshCw,
  Target,
  UserCheck,
  X,
} from 'lucide-react';
import { DinasTopHeader } from '@/components/layout/DinasLayout';
import { useAuth } from '@/context/AuthContext';
import { getUserScopeKey } from '@/lib/capacityHelpers';
import { computeHotspotRadius, escapeHtml, formatKpiSla } from '@/lib/dinasHelpers';
import {
  buildAnalyticsCsv,
  findPeakIndex,
  formatTeamTitle,
  getCenteredWindow,
  stepCircularIndex,
} from '@/lib/dinasUiHelpers';
import { CAPACITY_STATUS_META } from '@/lib/formatters';
import { dinasAnalyticsApi } from '@/services/dinasApi';
import { cn } from '@/lib/utils';
import { downloadAnalyticsPdf } from '@/lib/dinasAnalyticsPdf';
import Reveal from '@/components/ui/Reveal';
import rekapPindahMandiriUrl from '@/assets/images/Rekap Pindah Mandiri.webp';
import rekapDirelokasikanUrl from '@/assets/images/Rekap Direlokasikan.webp';
import rekapPenindakanUrl from '@/assets/images/Rekap Penindakan.webp';

const STREET_COLORS = ['#0B3A93', '#F07C12', '#D9B80B', '#1E9E3A', '#4F46B5'];
const STREET_PIE_PADDING = 3;
const STREET_BADGE_GRADIENTS = [
  'from-[#0B3A93] to-[#1D5BD8]',
  'from-[#C2410C] to-[#F59E0B]',
  'from-[#B8960A] to-[#E8CA2E]',
  'from-[#15803D] to-[#22C55E]',
  'from-[#3730A3] to-[#6D63D9]',
];
const PEAK_WINDOW_SIZE = 9;

function formatShortDay(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const monthNames = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'Mei',
    'Jun',
    'Jul',
    'Agu',
    'Sep',
    'Okt',
    'Nov',
    'Des',
  ];
  const m = Number.parseInt(parts[1], 10);
  const d = Number.parseInt(parts[2], 10);
  if (Number.isNaN(m) || Number.isNaN(d)) return isoDate;
  return `${d} ${monthNames[m - 1] ?? parts[1]}`;
}

function createRelocationSitePinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'patra-map-pin',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
    html: `<div style="width:28px;height:28px;border-radius:9999px;background:#059669;border:2.5px solid #FFFFFF;box-shadow:0 4px 12px rgba(5,150,105,0.45);display:flex;align-items:center;justify-content:center;">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
        <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/>
        <circle cx="12" cy="10" r="3"/>
      </svg>
    </div>`,
  });
}

function TrendTooltip({ active, payload }: Partial<TooltipContentProps<number, string>>) {
  if (!active || !payload?.length) return null;
  const point = payload[0];
  const date = String((point.payload as { date?: string } | undefined)?.date ?? '');
  return (
    <div className="rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-white shadow-lg">
      {point.value ?? 0} Laporan
      <span className="ml-1 font-normal text-white/75">• {formatShortDay(date)}</span>
    </div>
  );
}

export default function DinasDashboardPage() {
  const { user } = useAuth();
  const [showHotspots, setShowHotspots] = useState(true);
  const [showSites, setShowSites] = useState(true);
  const [isMapExpanded, setIsMapExpanded] = useState(false);
  const [peakFocus, setPeakFocus] = useState<number | null>(null);
  const [activeStreet, setActiveStreet] = useState(0);
  const [isDownloadMenuOpen, setIsDownloadMenuOpen] = useState(false);
  const downloadMenuRef = useRef<HTMLDivElement | null>(null);
  const [peakHover, setPeakHover] = useState<number | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const hotspotLayerRef = useRef<L.LayerGroup | null>(null);
  const siteLayerRef = useRef<L.LayerGroup | null>(null);
  const lastBoundsRef = useRef<L.LatLngTuple[]>([]);

  const analyticsQuery = useQuery({
    queryKey: ['dinas', 'analytics', getUserScopeKey(user)],
    queryFn: () => dinasAnalyticsApi.getAnalytics(),
    staleTime: 30_000,
  });

  const data = analyticsQuery.data;
  const hasData = Boolean(data);
  const agencyTitle = user?.region.umkmAgencyName ?? 'Suku Dinas PPKUKM';

  const peakHours = useMemo(() => data?.peakHoursWib ?? [], [data?.peakHoursWib]);
  const peakIndex = useMemo(() => findPeakIndex(peakHours), [peakHours]);
  const focusIndex = peakFocus ?? Math.max(0, peakIndex);
  const peakMax = useMemo(
    () => Math.max(1, ...peakHours.map((p) => p.count)),
    [peakHours],
  );
  const peakWindow = useMemo(
    () => getCenteredWindow(peakHours, focusIndex, PEAK_WINDOW_SIZE),
    [peakHours, focusIndex],
  );
  // Bar aktif = yang sedang di-hover, kalau tidak ada pakai yang difokuskan (diklik).
  // Hover tidak menggeser jendela jam (biar bar tidak "lari" dari kursor);
  // klik baru memfokuskan & memusatkan jendela.
  const peakHoverInWindow =
    peakHover !== null &&
    peakHover >= peakWindow.start &&
    peakHover < peakWindow.start + peakWindow.items.length
      ? peakHover
      : null;
  const peakActiveIndex = peakHoverInWindow ?? focusIndex;
  const peakActiveHour = peakHours[peakActiveIndex];
  const peakActivePos = useMemo(() => {
    const n = peakWindow.items.length;
    const i = peakActiveIndex - peakWindow.start;
    const point = peakWindow.items[i];
    if (!point || n === 0) return null;
    const gap = 6; // px, sama dengan gap-1.5
    const heightPct = Math.max(4, Math.round((point.count / peakMax) * 100));
    return {
      left: `calc((100% - ${(n - 1) * gap}px) * ${(i + 0.5) / n} + ${i * gap}px)`,
      // 2rem = pt-8 (ruang untuk badge di atas bar tertinggi)
      bottom: `calc((100% - 2rem) * ${heightPct / 100} + 6px)`,
    };
  }, [peakWindow, peakActiveIndex, peakMax]);

  const streets = useMemo(() => data?.topHotspotStreets ?? [], [data?.topHotspotStreets]);
  const activeStreetIndex = Math.min(activeStreet, Math.max(0, streets.length - 1));
  const activeStreetData = streets[activeStreetIndex];
  // Sudut tengah tiap slice (meniru perhitungan Recharts: mulai 0° di arah jam 3,
  // berlawanan jarum jam, dengan paddingAngle di antara slice) supaya badge
  // "N Laporan" bisa ditempatkan tepat di slice yang sedang aktif.
  const streetMidAngles = useMemo(() => {
    const total = streets.reduce((sum, s) => sum + (s.count || 0), 0);
    const nonZero = streets.filter((s) => (s.count || 0) > 0).length;
    if (total <= 0) return streets.map(() => 0);
    const padding = nonZero > 1 ? STREET_PIE_PADDING : 0;
    const usable = 360 - padding * nonZero;
    let cursor = 0;
    return streets.map((s, i) => {
      const angle = ((s.count || 0) / total) * usable;
      const start = i === 0 ? cursor : cursor + (angle > 0 ? padding : 0);
      cursor = start + angle;
      return start + angle / 2;
    });
  }, [streets]);
  const activeStreetBadgePos = useMemo(() => {
    const rad = ((streetMidAngles[activeStreetIndex] ?? 0) * Math.PI) / 180;
    const r = 42; // % dari lebar box (outerRadius 92% x 50% ≈ 46%)
    return { left: `${50 + r * Math.cos(rad)}%`, top: `${50 - r * Math.sin(rad)}%` };
  }, [streetMidAngles, activeStreetIndex]);
  const activeStreetColor = STREET_COLORS[activeStreetIndex % STREET_COLORS.length];

  // Inisialisasi Peta Penataan & Evaluasi (TANPA PIN CCTV)
  useEffect(() => {
    if (!hasData) return;
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: [user?.region.centerLat ?? -6.1864, user?.region.centerLng ?? 106.834],
      zoom: user?.region.defaultZoom ?? 13,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    hotspotLayerRef.current = L.layerGroup().addTo(map);
    siteLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      hotspotLayerRef.current = null;
      siteLayerRef.current = null;
    };
  }, [hasData, user?.region.centerLat, user?.region.centerLng, user?.region.defaultZoom]);

  // Sinkronisasi marker titik pelanggaran valid & lokasi binaan (tanpa pin CCTV)
  useEffect(() => {
    const map = mapRef.current;
    const hotspotLayer = hotspotLayerRef.current;
    const siteLayer = siteLayerRef.current;
    if (!map || !hotspotLayer || !siteLayer || !data) return;

    hotspotLayer.clearLayers();
    siteLayer.clearLayers();
    const bounds: L.LatLngTuple[] = [];

    if (showHotspots) {
      for (const pt of data.planningMap.validatedPoints) {
        const radius = computeHotspotRadius(pt.weight);
        L.circleMarker([pt.lat, pt.lng], {
          radius: radius + 7,
          color: 'transparent',
          fillColor: '#EF4444',
          fillOpacity: 0.16,
          interactive: false,
        }).addTo(hotspotLayer);

        const core = L.circleMarker([pt.lat, pt.lng], {
          radius,
          color: '#FFFFFF',
          weight: 2,
          fillColor: '#DC2626',
          fillOpacity: 0.72,
        }).addTo(hotspotLayer);

        core.bindPopup(
          `<div style="font-family:'Plus Jakarta Sans',sans-serif;min-width:190px;">
            <p style="margin:0;font-size:11px;font-weight:700;color:#DC2626;">TITIK PELANGGARAN VALID</p>
            <p style="margin:4px 0 0;font-size:12px;font-weight:600;color:#0F172A;">${escapeHtml(pt.address)}</p>
            <p style="margin:4px 0 0;font-size:11px;color:#475569;">Bobot intensitas: <strong>${pt.weight}</strong> PKL</p>
          </div>`,
        );
        bounds.push([pt.lat, pt.lng]);
      }
    }

    if (showSites) {
      const siteIcon = createRelocationSitePinIcon();
      for (const site of data.planningMap.relocationSites) {
        const statusMeta = CAPACITY_STATUS_META[site.capacityStatus];
        const facilitiesHtml = site.facilities
          .slice(0, 4)
          .map(
            (f) =>
              `<span style="display:inline-block;margin:2px 4px 0 0;padding:2px 6px;border-radius:9999px;background:#ECFDF5;color:#047857;font-size:10px;font-weight:600;">${escapeHtml(f)}</span>`,
          )
          .join('');

        const marker = L.marker([site.lat, site.lng], { icon: siteIcon }).addTo(siteLayer);
        marker.bindPopup(
          `<div style="font-family:'Plus Jakarta Sans',sans-serif;min-width:225px;">
            <p style="margin:0;font-size:11px;font-weight:700;color:#059669;">LOKASI BINAAN RESMI • ${escapeHtml(statusMeta.label.toUpperCase())}</p>
            <p style="margin:4px 0 0;font-size:13px;font-weight:700;color:#043FA5;">${escapeHtml(site.name)}</p>
            <p style="margin:3px 0 5px;font-size:11px;color:#475569;">${escapeHtml(site.address)}</p>
            <p style="margin:0 0 6px;font-size:11px;color:#0F172A;"><strong>Kapasitas:</strong> ${site.occupiedCapacity}/${site.maxCapacity} terisi • Sisa efektif ${site.effectiveAvailableCapacity} slot</p>
            <div>${facilitiesHtml}</div>
          </div>`,
        );
        bounds.push([site.lat, site.lng]);
      }
    }

    lastBoundsRef.current = bounds;
    if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [28, 28], maxZoom: 15 });
    } else if (bounds.length === 1) {
      map.setView(bounds[0], 14);
    }
  }, [data, showHotspots, showSites]);

  // Sinkronisasi ukuran peta Leaflet & tombol Escape saat modal peta diperbesar/diperkecil
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMapExpanded(false);
    };

    if (isMapExpanded) {
      document.body.style.overflow = 'hidden';
      window.addEventListener('keydown', onKeyDown);
    }

    const syncMapSize = () => {
      const map = mapRef.current;
      if (!map) return;
      map.invalidateSize({ animate: false });
      const bounds = lastBoundsRef.current;
      if (bounds.length > 1) {
        map.fitBounds(bounds, {
          padding: isMapExpanded ? [40, 40] : [28, 28],
          maxZoom: 15,
        });
      } else if (bounds.length === 1) {
        map.setView(bounds[0], 14);
      }
    };

    const rafId = window.requestAnimationFrame(syncMapSize);
    const timer = window.setTimeout(syncMapSize, 160);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timer);
      if (isMapExpanded) {
        document.body.style.overflow = prevOverflow;
        window.removeEventListener('keydown', onKeyDown);
      }
    };
  }, [isMapExpanded]);

  const handleDownload = (format: 'pdf' | 'csv') => {
    setIsDownloadMenuOpen(false);
    if (!data) return;
    const stamp = new Date().toISOString().slice(0, 10);
    const city = user?.region.city ?? 'Wilayah';
    const citySlug = city.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const baseName = `laporan-dasbor-analitik-${citySlug}-${stamp}`;
    if (format === 'pdf') {
      downloadAnalyticsPdf(data, { agencyName: agencyTitle, city, filename: `${baseName}.pdf` });
      return;
    }
    const blob = new Blob([`﻿${buildAnalyticsCsv(data, agencyTitle, { city })}`], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${baseName}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  useEffect(() => {
    if (!isDownloadMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!downloadMenuRef.current?.contains(e.target as Node)) setIsDownloadMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsDownloadMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [isDownloadMenuOpen]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <DinasTopHeader title="Dasbor Analitik" />

      {analyticsQuery.isLoading ? (
        <div className="flex min-h-[420px] items-center justify-center rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="flex items-center gap-3 text-sm font-semibold text-primary">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span>Memuat analitik penataan ruang publik...</span>
          </div>
        </div>
      ) : analyticsQuery.isError || !data ? (
        <div className="rounded-3xl border border-red-200 bg-white p-8 text-center shadow-sm">
          <AlertCircle className="mx-auto h-10 w-10 text-red-500" />
          <h2 className="mt-3 text-lg font-bold text-slate-900">Gagal Memuat Dasbor Analitik</h2>
          <p className="mt-1 text-sm text-slate-500">
            {(analyticsQuery.error as Error | null)?.message ??
              'Terjadi gangguan saat mengambil data dari server.'}
          </p>
          <button
            type="button"
            onClick={() => void analyticsQuery.refetch()}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary/90"
          >
            <RefreshCw className="h-4 w-4" />
            <span>Coba Lagi</span>
          </button>
        </div>
      ) : (
        <div className="space-y-6 lg:space-y-8">
          {/* Hero + 4 KPI Strategis */}
          <Reveal>
          <section
            data-tour="dinas-kpi"
            aria-label="Indikator Kinerja Utama"
            className="relative overflow-hidden rounded-[22px] bg-gradient-to-br from-[#6C9BE3] via-[#0E3F9E] to-[#062F86] p-5 text-white shadow-[0_18px_40px_-18px_rgba(4,63,165,0.65)] sm:p-7"
          >
            <div className="pointer-events-none absolute -left-16 -top-24 h-64 w-64 rounded-full bg-white/15 blur-3xl" />
            <div className="relative flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <h2 className="text-xl font-bold leading-snug sm:text-[26px]">{agencyTitle}</h2>
                <p className="mt-1 text-sm text-white/85">
                  Ringkasan tren 30 hari dan titik rawan Anda
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <div ref={downloadMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setIsDownloadMenuOpen((v) => !v)}
                    aria-haspopup="menu"
                    aria-expanded={isDownloadMenuOpen}
                    className="inline-flex items-center gap-1.5 rounded-md border border-white/40 bg-white/15 px-3 py-1.5 text-xs font-medium text-white backdrop-blur transition hover:bg-white/25"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Unduh</span>
                    <ChevronDown
                      className={cn('h-3.5 w-3.5 transition-transform', isDownloadMenuOpen && 'rotate-180')}
                    />
                  </button>
                  {isDownloadMenuOpen && (
                    <div
                      role="menu"
                      className="absolute right-0 z-20 mt-2 w-52 origin-top-right animate-[patraPopIn_160ms_ease-out] overflow-hidden rounded-lg border border-slate-200 bg-white p-1 text-slate-700 shadow-lg"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => handleDownload('pdf')}
                        className="flex w-full flex-col rounded-md px-3 py-2 text-left transition hover:bg-slate-50"
                      >
                        <span className="text-xs font-semibold text-primary">Dokumen PDF</span>
                        <span className="text-[11px] text-slate-500">Laporan formal siap cetak</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => handleDownload('csv')}
                        className="flex w-full flex-col rounded-md px-3 py-2 text-left transition hover:bg-slate-50"
                      >
                        <span className="text-xs font-semibold text-primary">Spreadsheet CSV</span>
                        <span className="text-[11px] text-slate-500">Data tabel untuk Excel</span>
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void analyticsQuery.refetch()}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/40 bg-white/15 text-white backdrop-blur transition hover:bg-white/25"
                  aria-label="Muat ulang data analitik"
                >
                  <RefreshCw
                    className={cn('h-4 w-4', analyticsQuery.isFetching && 'animate-spin')}
                  />
                </button>
              </div>
            </div>

            <div className="patra-stagger relative mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
              {[
                {
                  icon: FileText,
                  label: 'Total Laporan Masuk',
                  value: String(data.kpi.totalIncomingReports),
                  caption: `Wilayah ${user?.region.city ?? '-'}`,
                },
                {
                  icon: UserCheck,
                  label: 'Tingkat Validasi',
                  value: `${data.kpi.validatedPercent}%`,
                  caption: 'Laporan berstatus tervalidasi',
                },
                {
                  icon: Clock,
                  label: 'Rata-rata SLA Respons',
                  value: formatKpiSla(data.kpi.avgResponseSlaMinutes),
                  caption: 'Deteksi hingga bukti After',
                },
                {
                  icon: Target,
                  label: 'Arahan Relokasi',
                  value: String(data.kpi.totalRelocationDirected),
                  caption: 'Penetapan lokasi binaan',
                },
              ].map(({ icon: Icon, label, value, caption }) => (
                <div
                  key={label}
                  className="patra-lift cursor-default rounded-lg border border-white/35 bg-white/10 p-3.5 backdrop-blur-sm transition-colors hover:border-white/60 hover:bg-white/20 sm:p-4"
                >
                  <p className="flex items-center gap-1.5 text-[11px] text-white/90 sm:text-xs">
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </p>
                  <p className="mt-2 text-2xl font-semibold sm:text-[30px]">{value}</p>
                  <p className="mt-1 truncate text-[10px] text-white/65">{caption}</p>
                </div>
              ))}
            </div>
          </section>
          </Reveal>

          {/* Rekap Hasil Penanganan PKL (Tervalidasi) */}
          <Reveal>
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition-shadow duration-300 hover:shadow-md sm:p-8">
            <h2 className="text-lg font-bold text-primary sm:text-xl">
              Rekap Hasil Penanganan PKL (Laporan Tervalidasi)
            </h2>
            <p className="text-xs text-slate-500 sm:text-sm">
              Distribusi tindak lanjut setelah edukasi lapangan
            </p>

            <div className="patra-stagger mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3 lg:gap-7">
              {[
                {
                  title: 'Pindah Mandiri',
                  desc: 'Mengosongkan lapak atas kesadaran sendiri',
                  value: data.actionSummary.educatedPklTotal,
                  gradient: 'from-[#3F9A4C] to-[#86CD84]',
                  image: rekapPindahMandiriUrl,
                  imgOpacity: 'opacity-75',
                },
                {
                  title: 'Direlokasikan',
                  desc: 'Diajukan masuk kuota selter Sudin PPKUKM',
                  value: data.actionSummary.relocatedPklTotal,
                  gradient: 'from-[#0A3EA8] to-[#6EA3EC]',
                  image: rekapDirelokasikanUrl,
                  imgOpacity: 'opacity-45',
                },
                {
                  title: 'Penindakan Lanjutan',
                  desc: 'Menolak pindah dan masuk pantauan rutin',
                  value: data.actionSummary.enforcedPklTotal,
                  gradient: 'from-[#C42B2B] to-[#EE8080]',
                  image: rekapPenindakanUrl,
                  imgOpacity: 'opacity-50',
                },
              ].map((card) => (
                <div
                  key={card.title}
                  className={cn(
                    'patra-lift group relative min-h-[88px] cursor-default overflow-hidden rounded-xl bg-gradient-to-r px-4 py-3.5 text-white shadow-[0_10px_22px_-12px_rgba(15,23,42,0.55)] hover:shadow-[0_16px_28px_-12px_rgba(15,23,42,0.6)]',
                    card.gradient,
                  )}
                >
                  <img
                    src={card.image}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                    className={cn(
                      'pointer-events-none absolute -right-2 bottom-0 h-[115%] w-auto origin-bottom-right select-none object-contain transition-transform duration-500 ease-out [mask-image:linear-gradient(to_right,transparent_0%,black_40%)] group-hover:scale-105',
                      card.imgOpacity,
                    )}
                  />
                  <div className="relative z-10">
                    <p className="text-sm font-semibold">{card.title}</p>
                    <p className="max-w-[75%] text-[9px] leading-tight text-white/85">
                      {card.desc}
                    </p>
                    <p className="mt-1.5 text-[22px] font-semibold leading-tight">
                      {card.value} Pedagang
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>
          </Reveal>

          {/* Kapasitas Lokasi Binaan + Peta Penataan */}
          <Reveal>
          <section
            data-tour="dinas-planning-map"
            className="grid grid-cols-1 gap-6 lg:grid-cols-5"
          >
            <div className="lg:col-span-3">
              <div className="flex items-center justify-between gap-3 pb-3">
                <h2 className="text-xl font-bold text-primary">Kapasitas Lokasi Binaan</h2>
                <Link
                  to="/dinas/lokasi-binaan"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                >
                  <MapPin className="h-3.5 w-3.5" />
                  <span>Kelola ({data.capacityOverview.totalSites} lokasi)</span>
                </Link>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:gap-4">
                {[
                  {
                    value: data.capacityOverview.totalMaxCapacity,
                    label: 'Total Kapasitas',
                    tone: 'text-[#0B2A6B]',
                    labelTone: 'text-[#0B2A6B]',
                  },
                  {
                    value: data.capacityOverview.totalOccupiedCapacity,
                    label: 'Slot Terisi',
                    tone: 'text-primary',
                    labelTone: 'text-primary',
                  },
                  {
                    value: data.capacityOverview.totalPendingCapacity,
                    label: 'Menunggu Validasi',
                    tone: 'text-red-700',
                    labelTone: 'text-red-700',
                  },
                  {
                    value: data.capacityOverview.totalAvailableCapacity,
                    label: 'Sisa Tersedia',
                    tone: 'text-green-700',
                    labelTone: 'text-green-700',
                  },
                  {
                    value: `${data.capacityOverview.nearFullSitesCount}/${data.capacityOverview.fullSitesCount}`,
                    label: 'Hampir Penuh / Penuh',
                    tone: 'text-red-700',
                    labelTone: 'text-red-700',
                  },
                  {
                    value: `${data.capacityOverview.splitRelocationReportsCount}/${data.capacityOverview.unaccommodatedPklTotal}`,
                    label: 'Split / Belum Muat',
                    tone: 'text-slate-500',
                    labelTone: 'text-slate-500',
                  },
                ].map((tile) => (
                  <div
                    key={tile.label}
                    className="patra-lift cursor-default rounded-xl border border-slate-100 bg-white px-4 py-3.5 shadow-[0_6px_18px_-10px_rgba(15,23,42,0.25)] hover:border-primary/25 hover:shadow-[0_12px_24px_-12px_rgba(4,63,165,0.35)] sm:px-6"
                  >
                    <p className={cn('text-2xl font-bold sm:text-[28px]', tile.tone)}>
                      {tile.value}
                    </p>
                    <p className={cn('mt-0.5 text-xs font-medium sm:text-[13px]', tile.labelTone)}>
                      {tile.label}
                    </p>
                  </div>
                ))}
              </div>
              {data.capacityOverview.unaccommodatedPklTotal > 0 && (
                <p className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                  Perhatian: {data.capacityOverview.unaccommodatedPklTotal} PKL belum
                  tertampung karena kapasitas penuh. Pertimbangkan penambahan slot atau lokasi
                  binaan baru.
                </p>
              )}
            </div>

            {isMapExpanded && (
              <div className="hidden lg:col-span-2 lg:block" aria-hidden="true" />
            )}

            <div
              className={
                isMapExpanded
                  ? 'fixed inset-0 z-[1000] flex flex-col bg-white'
                  : 'flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2'
              }
            >
              {isMapExpanded ? (
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
                  <div>
                    <h3 className="text-base font-bold text-primary sm:text-lg">
                      Peta Penataan &amp; Evaluasi Relokasi
                    </h3>
                    <p className="text-xs text-slate-500">
                      Sebaran titik pelanggaran tervalidasi dan lokasi binaan resmi
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowHotspots((v) => !v)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition',
                        showHotspots
                          ? 'border-red-200 bg-red-50 text-red-700'
                          : 'border-slate-200 bg-white text-slate-400',
                      )}
                    >
                      <span className="h-2.5 w-2.5 rounded-full bg-red-600" />
                      <span>Hotspot ({data.planningMap.validatedPoints.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSites((v) => !v)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition',
                        showSites
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-white text-slate-400',
                      )}
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      <span>Lokasi Binaan ({data.planningMap.relocationSites.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsMapExpanded(false)}
                      className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 hover:text-primary"
                      aria-label="Tutup tampilan peta layar penuh"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Tutup</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <h3 className="text-center text-sm font-semibold text-primary">
                    Peta Penataan &amp; Evaluasi Relokasi
                  </h3>
                  <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowHotspots((v) => !v)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition',
                        showHotspots
                          ? 'border-red-200 bg-red-50 text-red-700'
                          : 'border-slate-200 bg-white text-slate-400',
                      )}
                    >
                      <span className="h-2 w-2 rounded-full bg-red-600" />
                      <span>Hotspot ({data.planningMap.validatedPoints.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSites((v) => !v)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition',
                        showSites
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-white text-slate-400',
                      )}
                    >
                      <MapPin className="h-3 w-3" />
                      <span>Lokasi Binaan ({data.planningMap.relocationSites.length})</span>
                    </button>
                  </div>
                </>
              )}

              <div
                className={cn(
                  'relative isolate z-0 w-full flex-1 overflow-hidden bg-slate-100',
                  isMapExpanded
                    ? 'min-h-0'
                    : 'mt-3 h-[260px] rounded-xl border border-slate-200 lg:min-h-[240px]',
                )}
              >
                <div ref={mapContainerRef} className="h-full w-full" />
                {!isMapExpanded && (
                  <button
                    type="button"
                    onClick={() => setIsMapExpanded(true)}
                    aria-label="Klik untuk memperbesar Peta Penataan & Evaluasi Relokasi"
                    className="group absolute inset-0 z-[400] flex cursor-zoom-in items-end justify-end bg-transparent p-2.5 transition hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                  >
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1 text-[10px] font-semibold text-primary shadow-sm ring-1 ring-slate-200/80 transition group-hover:bg-primary group-hover:text-white">
                      <Maximize2 className="h-3 w-3" />
                      <span>Perbesar Peta</span>
                    </span>
                  </button>
                )}
              </div>
            </div>
          </section>
          </Reveal>

          {/* Monitoring Kinerja Regu Patroli Satpol PP */}
          <Reveal>
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-[#062B78] to-[#0A47C2] px-5 py-4 text-white sm:px-6">
              <div>
                <h2 className="text-base font-semibold sm:text-lg">
                  Monitoring Kinerja Regu Patroli Satpol PP
                </h2>
                <p className="text-[11px] text-white/85 sm:text-xs">
                  Evaluasi beban laporan, kecepatan SLA, dan tingkat revisi per tim kecamatan
                </p>
              </div>
              <span className="rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-primary transition-transform duration-200 hover:scale-105 sm:text-sm">
                Total Tim Aktif: {data.teamPerformance.length}
              </span>
            </div>

            {data.teamPerformance.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                Belum ada data regu patroli kecamatan yang tercatat untuk kota ini.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-left text-xs sm:text-[13px]">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-600">
                      <th className="px-6 py-3 font-medium">Regu &amp; Wilayah Kecamatan</th>
                      <th className="px-3 py-3 text-center font-medium">Total</th>
                      <th className="px-3 py-3 text-center font-medium">Perlu Tindak</th>
                      <th className="px-3 py-3 text-center font-medium">Menunggu Validasi</th>
                      <th className="px-3 py-3 text-center font-medium">Revisi</th>
                      <th className="px-3 py-3 text-center font-medium">Tervalidasi</th>
                      <th className="px-3 py-3 pr-6 text-center font-medium">Tingkat Revisi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.teamPerformance.map((team) => (
                      <tr
                        key={team.teamId}
                        className="group cursor-default transition-colors duration-200 even:bg-slate-50 hover:bg-[#E3EBF7]/70"
                      >
                        <td className="relative px-6 py-3.5 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:origin-center before:scale-y-0 before:bg-primary before:transition-transform before:duration-200 group-hover:before:scale-y-100">
                          <p className="font-medium text-primary transition-transform duration-200 group-hover:translate-x-0.5">
                            {formatTeamTitle(team.teamName, team.assignedDistricts)}
                          </p>
                          <p className="mt-0.5 text-[10px] text-primary/70">
                            {team.assignedDistricts.length > 0
                              ? team.assignedDistricts.join(', ')
                              : 'Lintas Kecamatan'}
                            {team.avgResponseSlaMinutes !== null && (
                              <span> • SLA {formatKpiSla(team.avgResponseSlaMinutes)}</span>
                            )}
                          </p>
                        </td>
                        <td className="px-3 py-3.5 text-center text-primary transition-all duration-200 group-hover:font-semibold">{team.totalReports}</td>
                        <td className="px-3 py-3.5 text-center text-red-700 transition-all duration-200 group-hover:font-semibold">
                          {team.needActionCount}
                        </td>
                        <td className="px-3 py-3.5 text-center text-primary transition-all duration-200 group-hover:font-semibold">
                          {team.pendingValidationCount}
                        </td>
                        <td className="px-3 py-3.5 text-center text-red-700 transition-all duration-200 group-hover:font-semibold">
                          {team.needsRevisionCount}
                        </td>
                        <td className="px-3 py-3.5 text-center text-green-700 transition-all duration-200 group-hover:font-semibold">
                          {team.validatedCount}
                        </td>
                        <td className="px-3 py-3.5 pr-6 text-center text-primary transition-all duration-200 group-hover:font-semibold">
                          {team.revisionRatePercent}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          </Reveal>

          {/* Tren 30 Hari + Distribusi Jam Rawan */}
          <Reveal>
          <section
            data-tour="dinas-charts"
            className="grid grid-cols-1 gap-6 lg:grid-cols-[1.45fr_1fr]"
          >
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
              <h2 className="text-lg font-bold text-primary sm:text-xl">
                Tren Pelanggaran 30 Hari Terakhir
              </h2>
              <p className="text-[11px] text-slate-500">
                Agregasi harian zona waktu Asia/Jakarta (WIB)
              </p>

              <div className="mt-4 h-[220px] w-full min-w-0 sm:h-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={data.dailyTrend}
                    margin={{ top: 28, right: 8, left: -24, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="patraTrendFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3B7BE8" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#9EC1EB" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="4 4" stroke="#D5DCE7" vertical={false} />
                    <XAxis
                      dataKey="date"
                      tickFormatter={formatShortDay}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={24}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      content={<TrendTooltip />}
                      cursor={{ stroke: '#0B3A93', strokeDasharray: '3 3' }}
                    />
                    <Area
                      type="monotone"
                      dataKey="count"
                      stroke="#1F5FD1"
                      strokeWidth={2}
                      fill="url(#patraTrendFill)"
                      activeDot={{ r: 6, fill: '#0B3A93', stroke: '#FFFFFF', strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-[#E3EBF7] p-5 shadow-sm">
              <p className="text-center text-sm font-medium text-slate-800">
                Distribusi Jam Rawan
              </p>
              <div className="mt-1 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPeakHover(null);
                    setPeakFocus(stepCircularIndex(focusIndex, -1, peakHours.length));
                  }}
                  disabled={peakHours.length <= 1}
                  className="rounded-full p-1.5 text-primary transition hover:bg-white/60 disabled:opacity-30"
                  aria-label="Jam sebelumnya"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <div className="text-center">
                  <p className="text-2xl font-semibold text-primary">
                    {peakActiveHour?.count ?? 0} Kejadian
                  </p>
                  <p className="text-[11px] text-primary/70">
                    {peakActiveHour ? `Pukul ${peakActiveHour.label} WIB` : 'Belum ada data'}
                    {peakActiveIndex === peakIndex && (peakActiveHour?.count ?? 0) > 0 && ' • Puncak'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPeakHover(null);
                    setPeakFocus(stepCircularIndex(focusIndex, 1, peakHours.length));
                  }}
                  disabled={peakHours.length <= 1}
                  className="rounded-full p-1.5 text-primary transition hover:bg-white/60 disabled:opacity-30"
                  aria-label="Jam berikutnya"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </div>

              <div
                className="mt-4 flex min-h-[170px] flex-1 flex-col"
                onMouseLeave={() => setPeakHover(null)}
              >
                {/* Baris bar + badge melayang */}
                <div className="relative flex min-h-[140px] flex-1 items-end gap-1.5 pt-8">
                  {peakWindow.items.map((point, i) => {
                    const idx = peakWindow.start + i;
                    const isActive = idx === peakActiveIndex;
                    const heightPct = Math.max(4, Math.round((point.count / peakMax) * 100));
                    return (
                      <button
                        key={point.hour}
                        type="button"
                        onMouseEnter={() => setPeakHover(idx)}
                        onFocus={() => setPeakHover(idx)}
                        onClick={() => setPeakFocus(idx)}
                        className="flex h-full min-w-0 flex-1 items-end rounded-t-sm outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                        aria-label={`Pukul ${point.label} WIB: ${point.count} kejadian`}
                        aria-pressed={idx === focusIndex}
                      >
                        <span
                          className={cn(
                            'w-full rounded-t-sm bg-gradient-to-b transition-all duration-300 ease-out',
                            isActive
                              ? 'from-[#0B3A93] to-[#9EC1EB]'
                              : 'from-[#9DB9E6] to-[#EEF3FB] opacity-80',
                          )}
                          style={{ height: `${heightPct}%` }}
                        />
                      </button>
                    );
                  })}
                  {peakActivePos && peakActiveHour && (
                    <span
                      className="pointer-events-none absolute z-10 animate-[peakBadgeIn_250ms_ease-out] whitespace-nowrap rounded-full bg-[#0B3A93] px-2.5 py-1 text-[10px] font-semibold text-white shadow-md transition-[left,bottom] duration-300 ease-out"
                      style={{
                        left: peakActivePos.left,
                        bottom: peakActivePos.bottom,
                        transform: 'translateX(-50%)',
                      }}
                    >
                      {peakActiveHour.count} Kejadian
                    </span>
                  )}
                </div>
                {/* Baris label jam */}
                <div className="mt-1.5 flex gap-1.5">
                  {peakWindow.items.map((point, i) => {
                    const idx = peakWindow.start + i;
                    return (
                      <span
                        key={point.hour}
                        className={cn(
                          'min-w-0 flex-1 text-center text-[9px] transition-colors sm:text-[10px]',
                          idx === peakActiveIndex ? 'font-semibold text-primary' : 'text-slate-500',
                        )}
                      >
                        {point.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>
          </Reveal>

          {/* 5 Ruas Jalan Paling Rawan */}
          <Reveal>
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition-shadow duration-300 hover:shadow-md sm:p-8">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold text-primary sm:text-xl">
                {streets.length > 0 ? `${streets.length} ` : ''}Ruas Jalan Paling Rawan
              </h2>
              <Link
                to="/dinas/validasi"
                className="text-xs font-semibold text-primary hover:underline"
              >
                Lihat Laporan
              </Link>
            </div>

            {streets.length === 0 ? (
              <div className="mt-4 flex h-40 items-center justify-center rounded-xl bg-canvas text-xs text-slate-500">
                Belum ada data agregasi ruas jalan di kota ini.
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-1 items-center gap-6 md:grid-cols-[1fr_240px]">
                <ol className="space-y-2.5">
                  {streets.map((street, index) => (
                    <li key={street.address}>
                      <button
                        type="button"
                        onMouseEnter={() => setActiveStreet(index)}
                        onFocus={() => setActiveStreet(index)}
                        onClick={() => setActiveStreet(index)}
                        className={cn(
                          'flex w-full items-center gap-3 rounded-lg px-1 py-1 text-left transition',
                          activeStreet === index ? 'bg-slate-50' : 'hover:bg-slate-50',
                        )}
                      >
                        <span
                          className={cn(
                            'flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-gradient-to-b text-sm font-semibold text-white',
                            STREET_BADGE_GRADIENTS[index % STREET_BADGE_GRADIENTS.length],
                          )}
                        >
                          {index + 1}
                        </span>
                        <span className="min-w-0 flex-1 text-xs font-medium text-primary sm:text-sm">
                          {street.address}
                        </span>
                        <span className="shrink-0 text-[11px] text-slate-500">
                          {street.count} laporan
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>

                <div className="relative mx-auto h-[220px] w-[220px] sm:h-[240px] sm:w-[240px] [&_*:focus]:outline-none [&_*:focus-visible]:outline-none">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={streets}
                        dataKey="count"
                        nameKey="address"
                        innerRadius="58%"
                        outerRadius="92%"
                        paddingAngle={STREET_PIE_PADDING}
                        cornerRadius={6}
                        stroke="none"
                        rootTabIndex={-1}
                        onMouseEnter={(_, index) => setActiveStreet(index)}
                        onClick={(_, index) => setActiveStreet(index)}
                      >
                        {streets.map((street, index) => (
                          <Cell
                            key={street.address}
                            fill={STREET_COLORS[index % STREET_COLORS.length]}
                            opacity={activeStreetIndex === index ? 1 : 0.55}
                            style={{ outline: 'none', cursor: 'pointer', transition: 'opacity 250ms ease' }}
                          />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                  {activeStreetData && (
                    <span
                      className="pointer-events-none absolute animate-[streetBadgeIn_250ms_ease-out] whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-semibold shadow-md transition-[left,top,background-color,color] duration-300 ease-out"
                      style={{
                        left: activeStreetBadgePos.left,
                        top: activeStreetBadgePos.top,
                        transform: 'translate(-50%, -50%)',
                        backgroundColor: activeStreetColor,
                        color: activeStreetColor === '#D9B80B' ? '#1f2937' : '#ffffff',
                      }}
                    >
                      {activeStreetData.count} Laporan
                    </span>
                  )}
                </div>
              </div>
            )}
          </section>
          </Reveal>
        </div>
      )}
    </div>
  );
}
