import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import L from 'leaflet';
import {
  AlertTriangle,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { DinasTopHeader } from '@/components/layout/DinasLayout';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/context/AuthContext';
import { ApiError } from '@/lib/apiClient';
import { computeSiteCapacityMetrics, getUserScopeKey } from '@/lib/capacityHelpers';
import {
  escapeHtml,
  parseCommaTags,
  validateRelocationSiteForm,
} from '@/lib/dinasHelpers';
import { CAPACITY_STATUS_META } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import { relocationSiteApi } from '@/services/dinasApi';
import type { RelocationSiteDto } from '@/types';
import rekapDirelokasikanUrl from '@/assets/images/Rekap Direlokasikan.webp';

function createRelocationMarkerIcon(highlighted = false): L.DivIcon {
  const bg = highlighted ? '#043FA5' : '#059669';
  const haloBg = highlighted ? 'rgba(4, 63, 165, 0.22)' : 'rgba(16, 185, 129, 0.22)';
  const haloBorder = highlighted ? '#043FA5' : '#10B981';

  return L.divIcon({
    className: 'patra-map-pin',
    iconSize: [52, 52],
    iconAnchor: [26, 26],
    popupAnchor: [0, -22],
    html: `<div style="width:52px;height:52px;border-radius:9999px;background:${haloBg};border:1.5px solid ${haloBorder};display:flex;align-items:center;justify-content:center;">
      <div style="width:28px;height:28px;border-radius:9999px;background:${bg};border:2.5px solid #FFFFFF;box-shadow:0 4px 12px rgba(5,150,105,0.45);display:flex;align-items:center;justify-content:center;">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/>
          <circle cx="12" cy="10" r="3"/>
        </svg>
      </div>
    </div>`,
  });
}

interface SiteFormState {
  name: string;
  address: string;
  lat: string;
  lng: string;
  tradeCategoriesRaw: string;
  facilitiesRaw: string;
  maxCapacity: string;
  occupiedCapacity: string;
}

export default function RelocationSitesPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [search, setSearch] = useState('');
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingSite, setEditingSite] = useState<RelocationSiteDto | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RelocationSiteDto | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const defaultLat = user?.region.centerLat ?? -6.1864;
  const defaultLng = user?.region.centerLng ?? 106.834;

  const [formState, setFormState] = useState<SiteFormState>({
    name: '',
    address: '',
    lat: String(defaultLat),
    lng: String(defaultLng),
    tradeCategoriesRaw: 'Kuliner, Minuman',
    facilitiesRaw: 'Listrik, Air Bersih, Toilet',
    maxCapacity: '20',
    occupiedCapacity: '0',
  });

  // Overview map refs
  const overviewMapContainerRef = useRef<HTMLDivElement | null>(null);
  const overviewMapRef = useRef<L.Map | null>(null);
  const overviewLayerRef = useRef<L.LayerGroup | null>(null);
  const overviewMarkersRef = useRef<Map<string, L.Marker>>(new Map());

  // Click-to-pin picker map refs (inside modal)
  const pickerMapContainerRef = useRef<HTMLDivElement | null>(null);
  const pickerMapRef = useRef<L.Map | null>(null);
  const pickerMarkerRef = useRef<L.Marker | null>(null);

  const sitesQuery = useQuery({
    queryKey: ['dinas', 'relocation-sites', getUserScopeKey(user)],
    queryFn: () => relocationSiteApi.list(),
  });

  const sites = useMemo(() => sitesQuery.data ?? [], [sitesQuery.data]);

  const filteredSites = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sites;
    return sites.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.address.toLowerCase().includes(q) ||
        s.tradeCategories.some((c) => c.toLowerCase().includes(q)) ||
        s.facilities.some((f) => f.toLowerCase().includes(q)),
    );
  }, [sites, search]);

  // Init overview Leaflet map
  useEffect(() => {
    const container = overviewMapContainerRef.current;
    if (!container || overviewMapRef.current) return;

    const map = L.map(container, {
      center: [defaultLat, defaultLng],
      zoom: user?.region.defaultZoom ?? 13,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const layer = L.layerGroup().addTo(map);
    overviewMapRef.current = map;
    overviewLayerRef.current = layer;

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      overviewMapRef.current = null;
      overviewLayerRef.current = null;
      overviewMarkersRef.current.clear();
    };
  }, [defaultLat, defaultLng, user?.region.defaultZoom]);

  // Sync overview markers
  useEffect(() => {
    const map = overviewMapRef.current;
    const layer = overviewLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    overviewMarkersRef.current.clear();

    const bounds: L.LatLngTuple[] = [];
    const icon = createRelocationMarkerIcon(false);

    for (const site of filteredSites) {
      const statusMeta = CAPACITY_STATUS_META[site.capacityStatus];
      const marker = L.marker([site.lat, site.lng], { icon }).addTo(layer);
      marker.bindPopup(
        `<div style="font-family:'Plus Jakarta Sans',sans-serif;min-width:220px;">
          <p style="margin:0;font-size:13px;font-weight:700;color:#043FA5;">${escapeHtml(site.name)}</p>
          <p style="margin:4px 0;font-size:11px;color:#475569;">${escapeHtml(site.address)}</p>
          <p style="margin:4px 0;font-size:11px;color:#0F172A;"><strong>Kapasitas:</strong> ${site.occupiedCapacity}/${site.maxCapacity} terisi • Sisa efektif ${site.effectiveAvailableCapacity} slot (${escapeHtml(statusMeta.label)})</p>
          <p style="margin:4px 0 0;font-size:11px;color:#0F172A;"><strong>Kategori:</strong> ${escapeHtml(site.tradeCategories.join(', '))}</p>
          <p style="margin:2px 0 0;font-size:11px;color:#0F172A;"><strong>Fasilitas:</strong> ${escapeHtml(site.facilities.join(', '))}</p>
        </div>`,
      );
      overviewMarkersRef.current.set(site.id, marker);
      bounds.push([site.lat, site.lng]);
    }

    if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
    } else if (bounds.length === 1) {
      map.setView(bounds[0], 14);
    }
  }, [filteredSites]);

  // Init Click-to-Pin Picker Map inside modal
  useEffect(() => {
    if (!formModalOpen) return;
    const container = pickerMapContainerRef.current;
    if (!container) return;

    const initLat = Number.parseFloat(formState.lat) || defaultLat;
    const initLng = Number.parseFloat(formState.lng) || defaultLng;

    const map = L.map(container, {
      center: [initLat, initLng],
      zoom: 14,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    const marker = L.marker([initLat, initLng], {
      icon: createRelocationMarkerIcon(true),
      draggable: true,
    }).addTo(map);

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      setFormState((prev) => ({
        ...prev,
        lat: pos.lat.toFixed(6),
        lng: pos.lng.toFixed(6),
      }));
    });

    map.on('click', (evt: L.LeafletMouseEvent) => {
      marker.setLatLng(evt.latlng);
      setFormState((prev) => ({
        ...prev,
        lat: evt.latlng.lat.toFixed(6),
        lng: evt.latlng.lng.toFixed(6),
      }));
    });

    pickerMapRef.current = map;
    pickerMarkerRef.current = marker;

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      pickerMapRef.current = null;
      pickerMarkerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formModalOpen]);

  // Sync manual lat/lng typing back to picker marker
  useEffect(() => {
    const map = pickerMapRef.current;
    const marker = pickerMarkerRef.current;
    if (!map || !marker || !formModalOpen) return;
    const latNum = Number(formState.lat);
    const lngNum = Number(formState.lng);
    if (
      Number.isFinite(latNum) &&
      Number.isFinite(lngNum) &&
      latNum >= -90 &&
      latNum <= 90 &&
      lngNum >= -180 &&
      lngNum <= 180
    ) {
      marker.setLatLng([latNum, lngNum]);
      map.panTo([latNum, lngNum]);
    }
  }, [formState.lat, formState.lng, formModalOpen]);

  const invalidateSitesAndDashboard = async () => {
    await queryClient.invalidateQueries({ queryKey: ['dinas', 'relocation-sites'] });
    await queryClient.invalidateQueries({ queryKey: ['dinas', 'analytics'] });
    await queryClient.invalidateQueries({ queryKey: ['dinas', 'reports'] });
  };

  const saveMutation = useMutation({
    mutationFn: async (
      payload: ReturnType<typeof validateRelocationSiteForm>['value'],
    ) => {
      if (!payload) throw new Error('Data form tidak valid.');
      if (editingSite) {
        return relocationSiteApi.update(editingSite.id, payload);
      }
      return relocationSiteApi.create(payload);
    },
    onSuccess: async (saved) => {
      setFormModalOpen(false);
      await invalidateSitesAndDashboard();
      pushToast({
        variant: 'success',
        title: editingSite ? 'Lokasi Binaan Diperbarui' : 'Lokasi Binaan Ditambahkan',
        description: saved.name,
      });
    },
    onError: (err) => {
      pushToast({
        variant: 'error',
        title: 'Gagal Menyimpan Lokasi Binaan',
        description:
          err instanceof ApiError
            ? err.message
            : 'Terjadi kesalahan saat menyimpan data lokasi binaan.',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => relocationSiteApi.remove(id),
    onSuccess: async (res) => {
      const targetName = deleteTarget?.name ?? 'Lokasi Binaan';
      setDeleteTarget(null);
      await invalidateSitesAndDashboard();
      pushToast({
        variant: res.archived ? 'info' : 'success',
        title: res.archived
          ? 'Lokasi Binaan Diarsipkan'
          : 'Lokasi Binaan Dihapus Permanen',
        description: res.archived
          ? `${targetName} diarsipkan karena sudah terikat pada Berita Acara tervalidasi.`
          : `${targetName} berhasil dihapus dari daftar aktif.`,
      });
    },
    onError: (err) => {
      pushToast({
        variant: 'error',
        title: 'Gagal Menghapus Lokasi Binaan',
        description:
          err instanceof ApiError
            ? err.message
            : 'Tidak dapat menghapus data lokasi binaan.',
      });
    },
  });

  const openCreateModal = () => {
    setEditingSite(null);
    setFormErrors({});
    setFormState({
      name: '',
      address: '',
      lat: defaultLat.toFixed(6),
      lng: defaultLng.toFixed(6),
      tradeCategoriesRaw: 'Kuliner, Minuman',
      facilitiesRaw: 'Listrik, Air Bersih, Toilet',
      maxCapacity: '20',
      occupiedCapacity: '0',
    });
    setFormModalOpen(true);
  };

  const openEditModal = (site: RelocationSiteDto) => {
    setEditingSite(site);
    setFormErrors({});
    setFormState({
      name: site.name,
      address: site.address,
      lat: site.lat.toFixed(6),
      lng: site.lng.toFixed(6),
      tradeCategoriesRaw: site.tradeCategories.join(', '),
      facilitiesRaw: site.facilities.join(', '),
      maxCapacity: String(site.maxCapacity),
      occupiedCapacity: String(site.occupiedCapacity),
    });
    setFormModalOpen(true);
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    const check = validateRelocationSiteForm(formState);
    if (!check.valid || !check.value) {
      setFormErrors(check.errors);
      return;
    }
    setFormErrors({});
    saveMutation.mutate(check.value);
  };

  const focusSiteOnMap = (site: RelocationSiteDto) => {
    const map = overviewMapRef.current;
    const marker = overviewMarkersRef.current.get(site.id);
    if (!map) return;
    map.setView([site.lat, site.lng], 15, { animate: true });
    marker?.openPopup();
    overviewMapContainerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const previewCategories = parseCommaTags(formState.tradeCategoriesRaw);
  const previewFacilities = parseCommaTags(formState.facilitiesRaw);
  const previewCapacity = useMemo(() => {
    const parsedMax = Number(formState.maxCapacity);
    const parsedOcc = Number(formState.occupiedCapacity);
    const safeMax = Number.isFinite(parsedMax) && parsedMax >= 1 ? parsedMax : 1;
    const safeOcc = Number.isFinite(parsedOcc) && parsedOcc >= 0 ? parsedOcc : 0;
    return computeSiteCapacityMetrics(safeMax, safeOcc, editingSite?.pendingCapacity ?? 0);
  }, [formState.maxCapacity, formState.occupiedCapacity, editingSite?.pendingCapacity]);

  const capacitySummary = useMemo(() => {
    return sites.reduce(
      (acc, site) => {
        acc.totalMax += site.maxCapacity;
        acc.totalOccupied += site.occupiedCapacity;
        acc.totalPending += site.pendingCapacity;
        acc.totalEffectiveAvailable += site.effectiveAvailableCapacity;
        return acc;
      },
      {
        totalMax: 0,
        totalOccupied: 0,
        totalPending: 0,
        totalEffectiveAvailable: 0,
      },
    );
  }, [sites]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <DinasTopHeader />

      {/* Tata Letak 2 Kolom sesuai Mockup Data Lokasi Binaan */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Kolom Kiri: Peta Sebaran + 4 Kartu Ringkasan Slot */}
        <div className="lg:col-span-7 xl:col-span-8">
          <section
            data-tour="dinas-sites-map"
            aria-label={`Peta Lokasi Binaan Resmi ${user?.region.city ?? ''}`}
            className="relative isolate z-0 overflow-hidden rounded-[24px] border border-slate-200/80 bg-slate-100 shadow-[0_14px_34px_-18px_rgba(15,23,42,0.22)]"
          >
            <div
              ref={overviewMapContainerRef}
              className="h-[320px] w-full sm:h-[420px] lg:h-[520px]"
            />

            <button
              type="button"
              onClick={openCreateModal}
              className="absolute right-3.5 top-3.5 z-[400] inline-flex items-center gap-1.5 rounded-full bg-[#3C6BC5]/90 px-4 py-2 text-xs font-semibold text-white shadow-md backdrop-blur-sm transition hover:bg-primary"
            >
              <Plus className="h-4 w-4" />
              <span>Tambah Lokasi Binaan</span>
            </button>
          </section>

          {/* 4 Kartu Ringkasan Kapasitas Slot */}
          <section
            aria-label="Ringkasan Kapasitas Slot Lokasi Binaan"
            className="patra-stagger mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4"
          >
            <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-100 bg-white px-3 py-4 text-center shadow-[0_8px_22px_-12px_rgba(15,23,42,0.18)]">
              <p className="text-[11px] font-semibold text-slate-600">Total Slot Kota</p>
              <p className="mt-1 font-mono text-2xl font-extrabold text-slate-700 sm:text-3xl">
                {capacitySummary.totalMax}
              </p>
            </div>

            <div className="flex flex-col items-center justify-center rounded-2xl border border-blue-100 bg-[#E9F1FD]/90 px-3 py-4 text-center shadow-[0_8px_22px_-12px_rgba(4,63,165,0.2)]">
              <p className="text-[11px] font-semibold text-primary">Slot Terisi</p>
              <p className="mt-1 font-mono text-2xl font-extrabold text-primary sm:text-3xl">
                {capacitySummary.totalOccupied}
              </p>
            </div>

            <div className="flex flex-col items-center justify-center rounded-2xl border border-red-100 bg-[#FDECEC]/90 px-3 py-4 text-center shadow-[0_8px_22px_-12px_rgba(185,28,28,0.18)]">
              <p className="text-[11px] font-semibold leading-tight text-red-700">
                Pending Validasi
              </p>
              <p className="mt-1 font-mono text-2xl font-extrabold text-red-700 sm:text-3xl">
                {capacitySummary.totalPending}
              </p>
            </div>

            <div className="flex flex-col items-center justify-center rounded-2xl border border-emerald-100 bg-[#E7F5EA]/90 px-3 py-4 text-center shadow-[0_8px_22px_-12px_rgba(21,128,61,0.18)]">
              <p className="text-[11px] font-semibold leading-tight text-emerald-700">
                Sisa Slot Efektif
              </p>
              <p className="mt-1 font-mono text-2xl font-extrabold text-emerald-700 sm:text-3xl">
                {capacitySummary.totalEffectiveAvailable}
              </p>
            </div>
          </section>
        </div>

        {/* Kolom Kanan: Panel Pencarian & Daftar Lokasi Binaan */}
        <aside className="rounded-[24px] border border-slate-200/70 bg-[#F2F6FC] p-4 shadow-sm lg:col-span-5 lg:flex lg:max-h-[660px] lg:flex-col xl:col-span-4">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari alamat atau kategori..."
              aria-label="Cari lokasi binaan berdasarkan nama, alamat, kategori, atau fasilitas"
              className="w-full rounded-full border border-slate-200/80 bg-white py-2.5 pl-10 pr-8 text-xs text-slate-800 placeholder:text-slate-400 shadow-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-primary"
                aria-label="Hapus pencarian lokasi binaan"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {sitesQuery.isLoading ? (
            <div className="flex min-h-[260px] items-center justify-center gap-3 text-sm font-semibold text-primary">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>Memuat data lokasi binaan...</span>
            </div>
          ) : filteredSites.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-slate-300/80 bg-white/80 px-5 py-12 text-center">
              <MapPin className="mx-auto h-8 w-8 text-secondary" />
              <p className="mt-2.5 text-sm font-semibold text-slate-700">
                Belum ada Lokasi Binaan yang cocok
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Tambahkan Lokasi Binaan baru lewat tombol di peta atau ubah kata kunci pencarian.
              </p>
            </div>
          ) : (
            <div className="patra-blue-scroll patra-stagger mt-4 space-y-4 lg:flex-1 lg:overflow-y-auto lg:pr-1">
              {filteredSites.map((site) => {
                const capMeta = CAPACITY_STATUS_META[site.capacityStatus];
                const barWidthPct = Math.min(100, Math.max(0, site.occupancyPercent));
                const fillBarColor =
                  site.capacityStatus === 'FULL'
                    ? 'bg-red-600'
                    : site.capacityStatus === 'NEAR_FULL'
                      ? 'bg-amber-500'
                      : 'bg-[#1A5AD9]';

                return (
                  <article
                    key={site.id}
                    className="overflow-hidden rounded-2xl border border-slate-200/70 bg-white shadow-[0_8px_24px_-14px_rgba(15,23,42,0.2)] transition hover:border-primary/40"
                  >
                    {/* Cover Ilustrasi + Tombol Edit & Hapus Mengambang */}
                    <div className="relative h-36 w-full overflow-hidden bg-gradient-to-br from-[#0E3F9E] via-[#3A6EC7] to-[#7DA9EA]">
                      <img
                        src={rekapDirelokasikanUrl}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                        className="h-full w-full select-none object-cover opacity-85"
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-900/45 via-transparent to-transparent" />

                      <button
                        type="button"
                        onClick={() => openEditModal(site)}
                        className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-white/95 px-3 py-1 text-[11px] font-semibold text-slate-700 shadow-sm transition hover:bg-white hover:text-primary"
                      >
                        <Pencil className="h-3 w-3" />
                        <span>Edit</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setDeleteTarget(site)}
                        className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full border border-red-200 bg-white/95 px-3 py-1 text-[11px] font-semibold text-red-600 shadow-sm transition hover:bg-red-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Hapus</span>
                      </button>

                      <span
                        className={cn(
                          'absolute bottom-2.5 right-3 rounded-full border px-2.5 py-0.5 text-[10px] font-bold shadow-sm',
                          capMeta.badgeClass,
                        )}
                      >
                        {capMeta.label}
                      </span>
                    </div>

                    {/* Isi Kartu */}
                    <div className="p-4">
                      <button
                        type="button"
                        onClick={() => focusSiteOnMap(site)}
                        className="text-left text-sm font-bold leading-snug text-primary hover:underline"
                      >
                        {site.name}
                      </button>
                      <p className="mt-0.5 text-[11px] leading-snug text-primary/80">
                        {site.address}
                      </p>
                      <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                        {site.lat.toFixed(5)}, {site.lng.toFixed(5)}
                      </p>

                      {/* Progress Bar Kapasitas dengan Kontras Ganda */}
                      <div className="relative mt-3 h-7 w-full overflow-hidden rounded-md bg-[#EBF1FA]">
                        <div className="flex h-full items-center px-2.5">
                          <span className="font-mono text-[11px] font-bold text-primary">
                            Terisi {site.occupiedCapacity}/{site.maxCapacity}
                          </span>
                        </div>
                        <div
                          className={cn(
                            'pointer-events-none absolute inset-y-0 left-0 overflow-hidden transition-all',
                            fillBarColor,
                          )}
                          style={{ width: `${barWidthPct}%` }}
                          aria-hidden="true"
                        >
                          <div className="flex h-full items-center px-2.5">
                            <span className="whitespace-nowrap font-mono text-[11px] font-bold text-white">
                              Terisi {site.occupiedCapacity}/{site.maxCapacity}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500">
                        <span>
                          Pending:{' '}
                          <strong className="font-mono text-amber-700">
                            {site.pendingCapacity}
                          </strong>
                        </span>
                        <span>
                          Sisa efektif:{' '}
                          <strong className="font-mono text-emerald-700">
                            {site.effectiveAvailableCapacity} slot
                          </strong>
                        </span>
                      </div>

                      {/* Kategori & Fasilitas */}
                      <div className="mt-3 space-y-1.5 text-[10px]">
                        <div className="grid grid-cols-[56px_10px_1fr] items-start gap-y-1">
                          <span className="pt-0.5 font-medium text-slate-400">Kategori</span>
                          <span className="pt-0.5 text-slate-400">:</span>
                          <div className="flex flex-wrap gap-1">
                            {site.tradeCategories.map((cat) => (
                              <span
                                key={cat}
                                className="rounded-full bg-[#E9F1FD] px-2.5 py-0.5 font-medium text-primary"
                              >
                                {cat}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-[56px_10px_1fr] items-start gap-y-1">
                          <span className="pt-0.5 font-medium text-slate-400">Fasilitas</span>
                          <span className="pt-0.5 text-slate-400">:</span>
                          <div className="flex flex-wrap gap-1">
                            {site.facilities.map((fac) => (
                              <span
                                key={fac}
                                className="rounded-full bg-[#E7F5EA] px-2.5 py-0.5 font-medium text-emerald-700"
                              >
                                {fac}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </aside>
      </div>

      {/* Modal Tambah / Edit Lokasi Binaan dengan Click-to-Pin */}
      {formModalOpen && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-[1px]">
          <div className="my-8 w-full max-w-2xl rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-lg font-bold text-primary">
                  {editingSite ? 'Edit Lokasi Binaan' : 'Tambah Lokasi Binaan Baru'}
                </h2>
                <p className="text-xs text-slate-500">
                  Klik atau seret pin di peta untuk menetapkan titik koordinat yang akurat.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                aria-label="Tutup form lokasi binaan"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleFormSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Nama Lokasi Binaan / Selter
                </label>
                <input
                  type="text"
                  value={formState.name}
                  onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))}
                  placeholder="Contoh: Selter PKL Taman Menteri Supeno"
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-canvas/60 px-3.5 py-2 text-xs text-slate-900 outline-none focus:border-primary focus:bg-white"
                />
                {formErrors.name && (
                  <p className="mt-1 text-[11px] text-red-600">{formErrors.name}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Alamat Lengkap
                </label>
                <input
                  type="text"
                  value={formState.address}
                  onChange={(e) =>
                    setFormState((s) => ({ ...s, address: e.target.value }))
                  }
                  placeholder="Contoh: Jl. Taman Menteri Supeno No. 1, Semarang"
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-canvas/60 px-3.5 py-2 text-xs text-slate-900 outline-none focus:border-primary focus:bg-white"
                />
                {formErrors.address && (
                  <p className="mt-1 text-[11px] text-red-600">{formErrors.address}</p>
                )}
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    Pilih Koordinat (Click-to-Pin Peta)
                  </span>
                  <span className="font-mono text-[11px] text-primary">
                    {formState.lat}, {formState.lng}
                  </span>
                </div>
                <div
                  ref={pickerMapContainerRef}
                  className="relative isolate z-0 h-52 w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100"
                />
                <div className="mt-2.5 grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500">
                      Latitude
                    </label>
                    <input
                      type="text"
                      value={formState.lat}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, lat: e.target.value }))
                      }
                      className="mt-0.5 w-full rounded-xl border border-slate-200 bg-canvas/60 px-3 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-primary focus:bg-white"
                    />
                    {formErrors.lat && (
                      <p className="mt-1 text-[11px] text-red-600">{formErrors.lat}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500">
                      Longitude
                    </label>
                    <input
                      type="text"
                      value={formState.lng}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, lng: e.target.value }))
                      }
                      className="mt-0.5 w-full rounded-xl border border-slate-200 bg-canvas/60 px-3 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-primary focus:bg-white"
                    />
                    {formErrors.lng && (
                      <p className="mt-1 text-[11px] text-red-600">{formErrors.lng}</p>
                    )}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-canvas/50 p-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="site-max-capacity"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Kapasitas Maksimal (Total Slot)
                    </label>
                    <input
                      id="site-max-capacity"
                      type="number"
                      min={1}
                      max={5000}
                      step={1}
                      value={formState.maxCapacity}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, maxCapacity: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 font-mono text-xs font-semibold text-slate-900 outline-none focus:border-primary"
                    />
                    {formErrors.maxCapacity && (
                      <p className="mt-1 text-[11px] text-red-600">
                        {formErrors.maxCapacity}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="site-occupied-capacity"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Slot Terisi Saat Ini
                    </label>
                    <input
                      id="site-occupied-capacity"
                      type="number"
                      min={0}
                      max={5000}
                      step={1}
                      value={formState.occupiedCapacity}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, occupiedCapacity: e.target.value }))
                      }
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 font-mono text-xs font-semibold text-slate-900 outline-none focus:border-primary"
                    />
                    {formErrors.occupiedCapacity && (
                      <p className="mt-1 text-[11px] text-red-600">
                        {formErrors.occupiedCapacity}
                      </p>
                    )}
                  </div>
                </div>

                {(() => {
                  const previewMeta = CAPACITY_STATUS_META[previewCapacity.capacityStatus];
                  return (
                    <div className="mt-3 rounded-xl border border-slate-200/70 bg-white p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-slate-700">
                          Pratinjau: {previewCapacity.occupiedCapacity}/
                          {previewCapacity.maxCapacity} terisi • Pending{' '}
                          {previewCapacity.pendingCapacity} • Sisa efektif{' '}
                          <strong className="text-emerald-700">
                            {previewCapacity.effectiveAvailableCapacity} slot
                          </strong>
                        </span>
                        <span
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-[10px] font-bold',
                            previewMeta.badgeClass,
                          )}
                        >
                          {previewMeta.label} ({previewCapacity.occupancyPercent}%)
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={cn('h-full rounded-full transition-all', previewMeta.barClass)}
                          style={{
                            width: `${Math.min(100, previewCapacity.occupancyPercent)}%`,
                          }}
                        />
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Kategori Dagangan (pisahkan koma)
                  </label>
                  <input
                    type="text"
                    value={formState.tradeCategoriesRaw}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        tradeCategoriesRaw: e.target.value,
                      }))
                    }
                    placeholder="Kuliner, Minuman, Aksesoris"
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-canvas/60 px-3.5 py-2 text-xs text-slate-900 outline-none focus:border-primary focus:bg-white"
                  />
                  {formErrors.tradeCategories && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {formErrors.tradeCategories}
                    </p>
                  )}
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {previewCategories.map((c) => (
                      <span
                        key={c}
                        className="rounded-full bg-[#E9F1FD] px-2 py-0.5 text-[10px] font-semibold text-primary"
                      >
                        {c}
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Fasilitas Tersedia (pisahkan koma)
                  </label>
                  <input
                    type="text"
                    value={formState.facilitiesRaw}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, facilitiesRaw: e.target.value }))
                    }
                    placeholder="Listrik, Air Bersih, Toilet"
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-canvas/60 px-3.5 py-2 text-xs text-slate-900 outline-none focus:border-primary focus:bg-white"
                  />
                  {formErrors.facilities && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {formErrors.facilities}
                    </p>
                  )}
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {previewFacilities.map((f) => (
                      <span
                        key={f}
                        className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2.5 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setFormModalOpen(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saveMutation.isPending}
                  className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2 text-xs font-bold text-white hover:bg-primary/90 disabled:opacity-50"
                >
                  {saveMutation.isPending && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>{editingSite ? 'Simpan Perubahan' : 'Simpan Lokasi Binaan'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus / Arsip */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Hapus Lokasi Binaan?
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Anda akan menghapus <strong>{deleteTarget.name}</strong>. Jika lokasi ini
                  sudah tercantum pada Berita Acara laporan tervalidasi, sistem otomatis
                  mengarsipkannya agar arsip dokumen tetap utuh.
                </p>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate(deleteTarget.id)}
                className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleteMutation.isPending && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>Ya, Hapus / Arsipkan</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
