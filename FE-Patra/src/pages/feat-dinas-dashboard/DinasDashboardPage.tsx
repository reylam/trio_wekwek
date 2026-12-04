import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import L from 'leaflet';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Compass,
  FileBarChart2,
  Loader2,
  MapPin,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { DinasTopHeader } from '@/components/layout/DinasLayout';
import { useAuth } from '@/context/AuthContext';
import { getUserScopeKey } from '@/lib/capacityHelpers';
import { computeHotspotRadius, escapeHtml, formatKpiSla } from '@/lib/dinasHelpers';
import { CAPACITY_STATUS_META } from '@/lib/formatters';
import { dinasAnalyticsApi } from '@/services/dinasApi';
import { cn } from '@/lib/utils';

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

export default function DinasDashboardPage() {
  const { user } = useAuth();
  const [showHotspots, setShowHotspots] = useState(true);
  const [showSites, setShowSites] = useState(true);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const hotspotLayerRef = useRef<L.LayerGroup | null>(null);
  const siteLayerRef = useRef<L.LayerGroup | null>(null);

  const analyticsQuery = useQuery({
    queryKey: ['dinas', 'analytics', getUserScopeKey(user)],
    queryFn: () => dinasAnalyticsApi.getAnalytics(),
    staleTime: 30_000,
  });

  const data = analyticsQuery.data;

  const topPeakHour = useMemo(() => {
    if (!data?.peakHoursWib.length) return null;
    return data.peakHoursWib.reduce((best, curr) =>
      curr.count > best.count ? curr : best,
    );
  }, [data?.peakHoursWib]);

  // Inisialisasi Peta Penataan & Evaluasi (TANPA PIN CCTV)
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: [
        user?.region.centerLat ?? -6.1864,
        user?.region.centerLng ?? 106.834,
      ],
      zoom: user?.region.defaultZoom ?? 13,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const hotspotLayer = L.layerGroup().addTo(map);
    const siteLayer = L.layerGroup().addTo(map);

    mapRef.current = map;
    hotspotLayerRef.current = hotspotLayer;
    siteLayerRef.current = siteLayer;

    return () => {
      map.remove();
      mapRef.current = null;
      hotspotLayerRef.current = null;
      siteLayerRef.current = null;
    };
  }, [user?.region.centerLat, user?.region.centerLng, user?.region.defaultZoom]);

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
        // Lingkaran halo luar untuk efek intensitas kerawanan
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

    if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
    } else if (bounds.length === 1) {
      map.setView(bounds[0], 14);
    }
  }, [data, showHotspots, showSites]);

  const maxStreetCount = useMemo(() => {
    if (!data?.topHotspotStreets.length) return 1;
    return Math.max(...data.topHotspotStreets.map((s) => s.count), 1);
  }, [data?.topHotspotStreets]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <DinasTopHeader />

      {analyticsQuery.isLoading ? (
        <div className="flex min-h-[420px] items-center justify-center rounded-3xl border border-accent/40 bg-white p-8 shadow-sm">
          <div className="flex items-center gap-3 text-sm font-semibold text-primary">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span>Memuat analitik penataan ruang publik...</span>
          </div>
        </div>
      ) : analyticsQuery.isError || !data ? (
        <div className="rounded-3xl border border-red-200 bg-white p-8 text-center shadow-sm">
          <AlertCircle className="mx-auto h-10 w-10 text-red-500" />
          <h2 className="mt-3 text-lg font-bold text-slate-900">
            Gagal Memuat Dashboard Analitik
          </h2>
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
        <div className="space-y-6">
          {/* 4 Kartu KPI Strategis */}
          <section
            data-tour="dinas-kpi"
            aria-label="Indikator Kinerja Utama"
            className="patra-stagger grid grid-cols-1 gap-4 rounded-2xl sm:grid-cols-2 xl:grid-cols-4"
          >
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Total Laporan Masuk
                </span>
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E9F1FD] text-primary">
                  <FileBarChart2 className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 font-mono text-3xl font-extrabold text-slate-900">
                {data.kpi.totalIncomingReports}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Laporan pelanggaran di wilayah {user?.region.city}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Tingkat Validasi
                </span>
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 font-mono text-3xl font-extrabold text-emerald-700">
                {data.kpi.validatedPercent}%
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Persentase laporan berstatus Tervalidasi
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Rata-Rata SLA Respons
                </span>
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                  <Clock className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 font-mono text-3xl font-extrabold text-slate-900">
                {formatKpiSla(data.kpi.avgResponseSlaMinutes)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Waktu deteksi hingga bukti After terunggah
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Arahan Relokasi
                </span>
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E9F1FD] text-primary">
                  <Compass className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 font-mono text-3xl font-extrabold text-primary">
                {data.kpi.totalRelocationDirected}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Penetapan Lokasi Binaan telah diterbitkan
              </p>
            </div>
          </section>

          {/* Rekap Hasil Respons PKL Pasca-Edukasi (Tervalidasi) */}
          <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Rekap Hasil Respons PKL (Laporan Tervalidasi)
                </h2>
                <p className="text-xs text-slate-500">
                  Seluruh PKL menerima edukasi awal, kemudian dipetakan berdasarkan
                  respons akhir di lapangan
                </p>
              </div>
              <span className="rounded-full bg-canvas px-3 py-1 font-mono text-[11px] font-bold text-primary">
                Total Aktual: {data.actionSummary.totalActualPkl} PKL
              </span>
            </div>

            <div className="patra-stagger grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-emerald-200/70 bg-emerald-50/50 p-4">
                <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                  Pindah Mandiri (Selesai)
                </p>
                <p className="mt-1 font-mono text-2xl font-extrabold text-emerald-800">
                  {data.actionSummary.educatedPklTotal} PKL
                </p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Mengosongkan lokasi sendiri tanpa butuh lapak baru
                </p>
              </div>

              <div className="rounded-2xl border border-primary/20 bg-[#E9F1FD]/60 p-4">
                <p className="text-[10px] font-bold uppercase tracking-wide text-primary">
                  Direlokasi ke Lokasi Binaan
                </p>
                <p className="mt-1 font-mono text-2xl font-extrabold text-primary">
                  {data.actionSummary.relocatedPklTotal} PKL
                </p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Kooperatif pindah &amp; masuk alokasi slot Sudin PPKUKM
                </p>
              </div>

              <div className="rounded-2xl border border-amber-200/70 bg-amber-50/60 p-4">
                <p className="text-[10px] font-bold uppercase tracking-wide text-amber-800">
                  Menolak / Penindakan Lanjutan
                </p>
                <p className="mt-1 font-mono text-2xl font-extrabold text-amber-900">
                  {data.actionSummary.enforcedPklTotal} PKL
                </p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Pelanggar bertahan / berulang (titik tetap dipantau)
                </p>
              </div>
            </div>
          </section>

          {/* Ringkasan Kapasitas Lokasi Binaan Kota */}
          <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Kapasitas Lokasi Binaan Kota ({data.capacityOverview.totalSites} Lokasi)
                </h2>
                <p className="text-xs text-slate-500">
                  Kontrol okupansi slot, alokasi pending validasi, dan peringatan lokasi penuh
                </p>
              </div>
              <Link
                to="/dinas/lokasi-binaan"
                className="inline-flex items-center gap-1.5 rounded-xl border border-primary/25 bg-[#E9F1FD] px-3.5 py-2 text-xs font-bold text-primary transition hover:bg-primary hover:text-white"
              >
                <MapPin className="h-3.5 w-3.5" />
                <span>Kelola Kapasitas Lokasi</span>
              </Link>
            </div>

            {(() => {
              const cap = data.capacityOverview;
              const utilization =
                cap.totalMaxCapacity > 0
                  ? Math.min(100, Math.round((cap.totalOccupiedCapacity / cap.totalMaxCapacity) * 100))
                  : 0;
              return (
                <>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    <div className="rounded-2xl border border-slate-100 bg-canvas/70 p-3.5">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        Total Kapasitas
                      </p>
                      <p className="mt-1 font-mono text-xl font-extrabold text-slate-900">
                        {cap.totalMaxCapacity}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-100 bg-canvas/70 p-3.5">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        Slot Terisi
                      </p>
                      <p className="mt-1 font-mono text-xl font-extrabold text-primary">
                        {cap.totalOccupiedCapacity}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-100 bg-canvas/70 p-3.5">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        Pending Validasi
                      </p>
                      <p className="mt-1 font-mono text-xl font-extrabold text-amber-700">
                        {cap.totalPendingCapacity}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-100 bg-canvas/70 p-3.5">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        Sisa Tersedia
                      </p>
                      <p className="mt-1 font-mono text-xl font-extrabold text-emerald-700">
                        {cap.totalAvailableCapacity}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-100 bg-canvas/70 p-3.5">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        Hampir / Penuh
                      </p>
                      <p className="mt-1 font-mono text-xl font-extrabold text-red-700">
                        {cap.nearFullSitesCount} / {cap.fullSitesCount}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-100 bg-canvas/70 p-3.5">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        Split / Belum Muat
                      </p>
                      <p className="mt-1 font-mono text-xl font-extrabold text-slate-900">
                        {cap.splitRelocationReportsCount} / {cap.unaccommodatedPklTotal}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-600">
                        Okupansi Keseluruhan Lokasi Binaan
                      </span>
                      <span className="font-mono font-bold text-primary">
                        {utilization}% ({cap.totalOccupiedCapacity}/{cap.totalMaxCapacity} slot)
                      </span>
                    </div>
                    <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all',
                          utilization >= 100
                            ? 'bg-red-500'
                            : utilization >= 80
                              ? 'bg-amber-500'
                              : 'bg-emerald-500',
                        )}
                        style={{ width: `${utilization}%` }}
                      />
                    </div>
                    {cap.unaccommodatedPklTotal > 0 && (
                      <p className="mt-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                        Perhatian: terdapat {cap.unaccommodatedPklTotal} PKL belum tertampung
                        karena kapasitas penuh. Pertimbangkan penambahan slot atau lokasi
                        binaan baru.
                      </p>
                    )}
                  </div>
                </>
              );
            })()}
          </section>

          {/* Monitoring Kinerja Regu Patroli Satpol PP */}
          <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Monitoring Kinerja Regu Patroli Satpol PP
                </h2>
                <p className="text-xs text-slate-500">
                  Evaluasi beban laporan, kecepatan SLA, dan tingkat revisi per tim kecamatan
                </p>
              </div>
              <span className="rounded-full bg-canvas px-3 py-1 font-mono text-[11px] font-semibold text-primary">
                {data.teamPerformance.length} Regu Aktif
              </span>
            </div>

            {data.teamPerformance.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-canvas/60 px-6 py-8 text-center text-xs text-slate-500">
                Belum ada data regu patroli kecamatan yang tercatat untuk kota ini.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                      <th className="py-2.5 pr-4">Regu &amp; Wilayah Kecamatan</th>
                      <th className="px-3 py-2.5 text-right">Total</th>
                      <th className="px-3 py-2.5 text-right">Perlu Tindak</th>
                      <th className="px-3 py-2.5 text-right">Menunggu Validasi</th>
                      <th className="px-3 py-2.5 text-right">Revisi</th>
                      <th className="px-3 py-2.5 text-right">Tervalidasi</th>
                      <th className="px-3 py-2.5 text-right">Rata-Rata SLA</th>
                      <th className="pl-3 py-2.5 text-right">Tingkat Revisi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.teamPerformance.map((team) => (
                      <tr key={team.teamId} className="hover:bg-canvas/50">
                        <td className="py-3 pr-4">
                          <p className="font-bold text-slate-900">{team.teamName}</p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {team.assignedDistricts.length > 0
                              ? team.assignedDistricts.join(', ')
                              : 'Lintas Kecamatan'}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-bold text-slate-900">
                          {team.totalReports}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-red-700">
                          {team.needActionCount}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-primary">
                          {team.pendingValidationCount}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-amber-700">
                          {team.needsRevisionCount}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-emerald-700">
                          {team.validatedCount}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-slate-700">
                          {formatKpiSla(team.avgResponseSlaMinutes)}
                        </td>
                        <td className="pl-3 py-3 text-right font-mono font-semibold text-slate-700">
                          {team.revisionRatePercent}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 2 Grafik Recharts */}
          <section data-tour="dinas-charts" className="grid grid-cols-1 gap-6 rounded-3xl lg:grid-cols-2">
            <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex items-center justify-between gap-2 pb-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Tren Pelanggaran 30 Hari Terakhir
                  </h2>
                  <p className="text-xs text-slate-500">
                    Agregasi harian zona waktu Asia/Jakarta (WIB)
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-canvas px-2.5 py-1 text-[11px] font-semibold text-primary">
                  <TrendingUp className="h-3.5 w-3.5" />
                  <span>30 Hari</span>
                </span>
              </div>

              <div className="h-[260px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={data.dailyTrend}
                    margin={{ top: 8, right: 12, left: -18, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="patraTrendFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#043FA5" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#9EC1EB" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="date"
                      tickFormatter={formatShortDay}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={22}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '12px',
                        borderColor: '#9EC1EB',
                        fontSize: '12px',
                      }}
                      labelFormatter={(label) => `Tanggal ${formatShortDay(String(label))}`}
                      formatter={(val) => [`${val ?? 0} laporan`, 'Jumlah']}
                    />
                    <Area
                      type="monotone"
                      dataKey="count"
                      stroke="#043FA5"
                      strokeWidth={2.5}
                      fill="url(#patraTrendFill)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex items-center justify-between gap-2 pb-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Distribusi Jam Rawan (00–23 WIB)
                  </h2>
                  <p className="text-xs text-slate-500">
                    {topPeakHour && topPeakHour.count > 0
                      ? `Puncak pelanggaran pada pukul ${topPeakHour.label} WIB`
                      : 'Frekuensi deteksi per jam operasional'}
                  </p>
                </div>
                <span className="rounded-full bg-canvas px-2.5 py-1 font-mono text-[11px] font-semibold text-primary">
                  WIB
                </span>
              </div>

              <div className="h-[260px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.peakHoursWib}
                    margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: '#64748B' }}
                      tickLine={false}
                      axisLine={false}
                      interval={2}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '12px',
                        borderColor: '#9EC1EB',
                        fontSize: '12px',
                      }}
                      labelFormatter={(label) => `Pukul ${String(label)} WIB`}
                      formatter={(val) => [`${val ?? 0} kejadian`, 'Intensitas']}
                    />
                    <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                      {data.peakHoursWib.map((entry) => (
                        <Cell
                          key={entry.hour}
                          fill={
                            topPeakHour &&
                            entry.hour === topPeakHour.hour &&
                            entry.count > 0
                              ? '#043FA5'
                              : '#73A6E9'
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>

          {/* Bottom Section: Top 5 Ruas Jalan & Peta Penataan Lokasi Binaan */}
          <section data-tour="dinas-planning-map" className="grid grid-cols-1 gap-6 rounded-3xl lg:grid-cols-12">
            {/* Top 5 Ruas Jalan */}
            <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6 lg:col-span-5">
              <div className="flex items-center justify-between gap-2 pb-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Top 5 Ruas Jalan Paling Rawan
                  </h2>
                  <p className="text-xs text-slate-500">
                    Prioritas penataan koridor & penyediaan lokasi binaan
                  </p>
                </div>
                <Link
                  to="/dinas/validasi"
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  Lihat Laporan
                </Link>
              </div>

              {data.topHotspotStreets.length === 0 ? (
                <div className="flex h-64 items-center justify-center rounded-2xl bg-canvas text-xs text-slate-500">
                  Belum ada data agregasi ruas jalan di kota ini.
                </div>
              ) : (
                <div className="space-y-4">
                  {data.topHotspotStreets.map((street, index) => {
                    const ratio = Math.round((street.count / maxStreetCount) * 100);
                    return (
                      <div
                        key={street.address}
                        className="rounded-2xl border border-slate-100 bg-canvas/60 p-3.5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-white">
                              {index + 1}
                            </span>
                            <p className="line-clamp-2 text-xs font-semibold text-slate-800">
                              {street.address}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="font-mono text-sm font-bold text-primary">
                              {street.count}
                            </p>
                            <p className="text-[10px] text-emerald-700 font-semibold">
                              {street.validatedCount} valid
                            </p>
                          </div>
                        </div>
                        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-200/80">
                          <div
                            className="h-full rounded-full bg-primary transition-all"
                            style={{ width: `${Math.max(8, ratio)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Peta Penataan & Evaluasi (Titik Pelanggaran Valid + Lokasi Binaan, TANPA CCTV) */}
            <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Peta Penataan & Evaluasi Relokasi
                  </h2>
                  <p className="text-xs text-slate-500">
                    Sebaran pelanggaran tervalidasi disandingkan dengan Lokasi Binaan resmi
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
                    <span>Hotspot Valid ({data.planningMap.validatedPoints.length})</span>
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
                </div>
              </div>

              <div
                ref={mapContainerRef}
                className="h-[340px] w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100"
              />
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
