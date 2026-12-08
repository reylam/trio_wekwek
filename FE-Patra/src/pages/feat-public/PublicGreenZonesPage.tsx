import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import L from 'leaflet';
import {
  AlertCircle,
  ExternalLink,
  List,
  Loader2,
  MapPin,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import CitySearchCombobox from '@/components/public/CitySearchCombobox';
import StyledSelect from '@/components/public/StyledSelect';
import { escapeHtml } from '@/lib/dinasHelpers';
import {
  CAPACITY_STATUS_META,
  formatWibDateTime,
  REPORT_STATUS_META,
} from '@/lib/formatters';
import { toLeafletPolygonLatLngs } from '@/lib/publicHelpers';
import { buildGoogleMapsRouteUrl } from '@/lib/reportHelpers';
import { publicApi } from '@/services/publicApi';
import { cn } from '@/lib/utils';

const COMMON_FACILITIES = [
  'Listrik',
  'Air Bersih',
  'Toilet',
  'Parkir',
  'Area Teduh',
] as const;

// Kotak merah kecil penanda zona terlarang (ukuran piksel tetap di semua level zoom)
const ZONE_BOX_ICON = L.divIcon({
  className: 'patra-map-pin',
  html: '<div style="width:12px;height:12px;background:#DC2626;border:2px solid #fff;border-radius:3px;box-shadow:0 1px 4px rgba(15,23,42,0.4);"></div>',
  iconSize: [12, 12],
  iconAnchor: [6, 6],
});

function createGreenZonePin(selected = false): L.DivIcon {
  const size = selected ? 34 : 28;
  const half = size / 2;
  const ring = selected
    ? 'box-shadow:0 0 0 5px rgba(5,150,105,0.28), 0 4px 12px rgba(15,23,42,0.32);'
    : 'box-shadow:0 3px 10px rgba(15,23,42,0.26);';

  return L.divIcon({
    className: 'patra-map-pin',
    iconSize: [size, size],
    iconAnchor: [half, half],
    popupAnchor: [0, -half],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:#059669;border:2.5px solid #FFFFFF;${ring}display:flex;align-items:center;justify-content:center;">
      <svg width="${selected ? 16 : 13}" height="${selected ? 16 : 13}" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
        <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/>
        <circle cx="12" cy="10" r="3"/>
      </svg>
    </div>`,
  });
}

function createHotspotPin(): L.DivIcon {
  return L.divIcon({
    className: 'patra-map-pin',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
    html: `<div style="width:28px;height:28px;border-radius:9999px;background:#DC2626;border:2.5px solid #FFFFFF;box-shadow:0 3px 10px rgba(220,38,38,0.38);display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-weight:800;font-size:14px;font-family:'Plus Jakarta Sans',sans-serif;">!</div>`,
  });
}

export default function PublicGreenZonesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCity = searchParams.get('city') || 'all';

  const [selectedCity, setSelectedCity] = useState<string>(initialCity);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchFocused, setSearchFocused] = useState(false);

  // 3 layer toggle pills sesuai mockup Peta Transparansi (patuh kontrak PublicMapData)
  const [showGreenZones, setShowGreenZones] = useState(true);
  const [showForbiddenZones, setShowForbiddenZones] = useState(false);
  const [showHotspots, setShowHotspots] = useState(false);

  // Drawer direktori opsional agar peta awal bersih penuh seperti mockup
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedFacility, setSelectedFacility] = useState<string>('all');
  const [focusedSiteId, setFocusedSiteId] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const sitesLayerRef = useRef<L.LayerGroup | null>(null);
  const zonesLayerRef = useRef<L.LayerGroup | null>(null);
  const hotspotsLayerRef = useRef<L.LayerGroup | null>(null);
  const markerMapRef = useRef<Map<string, L.Marker>>(new Map());

  useEffect(() => {
    const paramCity = searchParams.get('city') || 'all';
    if (paramCity !== selectedCity) {
      setSelectedCity(paramCity);
      setFocusedSiteId(null);
    }
  }, [searchParams, selectedCity]);

  const handleCityChange = (nextCity: string) => {
    setSelectedCity(nextCity);
    setFocusedSiteId(null);
    if (nextCity === 'all') {
      setSearchParams({});
    } else {
      setSearchParams({ city: nextCity });
    }
  };

  const citiesQuery = useQuery({
    queryKey: ['public', 'cities'],
    queryFn: () => publicApi.listCities(),
    staleTime: 10 * 60_000,
  });

  const cityQueryArg = selectedCity === 'all' ? undefined : selectedCity;

  const mapQuery = useQuery({
    queryKey: ['public', 'map', selectedCity],
    queryFn: () => publicApi.getMap(cityQueryArg),
    staleTime: 60_000,
  });

  const cities = citiesQuery.data ?? [];
  const allSites = mapQuery.data?.relocationSites ?? [];
  const allZones = mapQuery.data?.zones ?? [];
  const allHotspots = mapQuery.data?.hotspots ?? [];

  const availableCategories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const site of allSites) {
      for (const cat of site.tradeCategories) {
        counts.set(cat, (counts.get(cat) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 8)
      .map(([name]) => name);
  }, [allSites]);

  const filteredSites = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allSites.filter((site) => {
      if (
        selectedCategory !== 'all' &&
        !site.tradeCategories.includes(selectedCategory)
      ) {
        return false;
      }
      if (
        selectedFacility !== 'all' &&
        !site.facilities.some((f) =>
          f.toLowerCase().includes(selectedFacility.toLowerCase()),
        )
      ) {
        return false;
      }
      if (!q) return true;
      return (
        site.name.toLowerCase().includes(q) ||
        site.address.toLowerCase().includes(q) ||
        site.tradeCategories.some((c) => c.toLowerCase().includes(q)) ||
        site.facilities.some((f) => f.toLowerCase().includes(q))
      );
    });
  }, [allSites, searchQuery, selectedCategory, selectedFacility]);

  // Autocomplete gabungan lokasi binaan, zona terlarang, hotspot, dan kota
  const searchSuggestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];

    const results: Array<{
      id: string;
      kind: 'site' | 'zone' | 'hotspot' | 'city';
      badge: string;
      title: string;
      subtitle: string;
      lat: number;
      lng: number;
      zoom?: number;
      cityValue?: string;
    }> = [];

    for (const site of allSites) {
      if (
        site.name.toLowerCase().includes(q) ||
        site.address.toLowerCase().includes(q)
      ) {
        results.push({
          id: site.id,
          kind: 'site',
          badge: 'Zona Hijau',
          title: site.name,
          subtitle: site.address,
          lat: site.lat,
          lng: site.lng,
          zoom: 16,
        });
      }
    }

    for (const zone of allZones) {
      const poly = toLeafletPolygonLatLngs(zone.points);
      if (poly.length >= 3 && zone.name.toLowerCase().includes(q)) {
        const [lat, lng] = poly[0]!;
        results.push({
          id: zone.id,
          kind: 'zone',
          badge: 'Zona Terlarang',
          title: zone.name,
          subtitle: 'Area larangan berdagang di trotoar',
          lat,
          lng,
          zoom: 15,
        });
      }
    }

    for (const h of allHotspots) {
      if (
        h.address.toLowerCase().includes(q) ||
        h.reportCode.toLowerCase().includes(q)
      ) {
        results.push({
          id: h.id,
          kind: 'hotspot',
          badge: 'Pelanggaran',
          title: h.address,
          subtitle: `${h.reportCode} • ${h.detectedCount} PKL`,
          lat: h.lat,
          lng: h.lng,
          zoom: 16,
        });
      }
    }

    for (const c of cities) {
      if (
        c.city.toLowerCase().includes(q) ||
        c.province.toLowerCase().includes(q)
      ) {
        results.push({
          id: c.id,
          kind: 'city',
          badge: 'Wilayah',
          title: c.city,
          subtitle: c.province,
          lat: c.centerLat,
          lng: c.centerLng,
          zoom: c.defaultZoom,
          cityValue: c.city,
        });
      }
    }

    return results.slice(0, 7);
  }, [searchQuery, allSites, allZones, allHotspots, cities]);

  const hasActiveFilters =
    selectedCity !== 'all' ||
    searchQuery.trim() !== '' ||
    selectedCategory !== 'all' ||
    selectedFacility !== 'all';

  const resetFilters = () => {
    setSelectedCity('all');
    setSearchQuery('');
    setSelectedCategory('all');
    setSelectedFacility('all');
    setFocusedSiteId(null);
    setSearchParams({});
  };

  // Init Leaflet once (Zoom Control di bottomright agar atas tetap bersih sesuai mockup)
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: [-6.75, 108.6],
      zoom: 6,
      zoomControl: false,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const zonesLayer = L.layerGroup().addTo(map);
    const sitesLayer = L.layerGroup().addTo(map);
    const hotspotsLayer = L.layerGroup().addTo(map);

    mapRef.current = map;
    zonesLayerRef.current = zonesLayer;
    sitesLayerRef.current = sitesLayer;
    hotspotsLayerRef.current = hotspotsLayer;

    return () => {
      map.remove();
      mapRef.current = null;
      zonesLayerRef.current = null;
      sitesLayerRef.current = null;
      hotspotsLayerRef.current = null;
      markerMapRef.current.clear();
    };
  }, []);

  // Sinkronkan 3 layer PublicMapData (Zona Hijau, Zona Terlarang, Pelanggaran Aktif)
  useEffect(() => {
    const map = mapRef.current;
    const sitesLayer = sitesLayerRef.current;
    const zonesLayer = zonesLayerRef.current;
    const hotspotsLayer = hotspotsLayerRef.current;
    const mapData = mapQuery.data;
    if (!map || !sitesLayer || !zonesLayer || !hotspotsLayer || !mapData) return;

    sitesLayer.clearLayers();
    zonesLayer.clearLayers();
    hotspotsLayer.clearLayers();
    markerMapRef.current.clear();

    const bounds: L.LatLngTuple[] = [];

    // 1. Layer Zona Terlarang (Poligon)
    if (showForbiddenZones) {
      for (const zone of allZones) {
        const latLngs = toLeafletPolygonLatLngs(zone.points);
        if (latLngs.length < 3) continue;

        const polygon = L.polygon(latLngs, {
          color: '#DC2626',
          weight: 2,
          dashArray: '6 5',
          fillColor: '#EF4444',
          fillOpacity: 0.16,
        }).addTo(zonesLayer);

        const zonePopupHtml = `<div style="font-family:'Plus Jakarta Sans',sans-serif;min-width:200px;padding:10px 12px;">
            <p style="margin:0;font-size:10px;font-weight:700;letter-spacing:0.05em;color:#DC2626;">ZONA TERLARANG TROTOAR</p>
            <p style="margin:4px 0 0;font-size:13px;font-weight:700;color:#0F172A;">${escapeHtml(zone.name)}</p>
            <p style="margin:3px 0 0;font-size:11px;color:#475569;line-height:1.35;">Area pengawasan tertib ruang publik tanpa lapak permanen di bahu jalan/trotoar.</p>
          </div>`;
        polygon.bindPopup(zonePopupHtml);

        // Poligon kecil tidak terlihat saat zoom jauh: tambahkan kotak merah berukuran piksel tetap
        const centerLat = latLngs.reduce((sum, pt) => sum + pt[0], 0) / latLngs.length;
        const centerLng = latLngs.reduce((sum, pt) => sum + pt[1], 0) / latLngs.length;
        L.marker([centerLat, centerLng], { icon: ZONE_BOX_ICON, keyboard: false })
          .bindPopup(zonePopupHtml)
          .addTo(zonesLayer);

        for (const pt of latLngs) bounds.push(pt);
      }
    }

    // 2. Layer Zona Hijau / Lokasi Binaan Resmi
    if (showGreenZones) {
      for (const site of filteredSites) {
        const isSelected = focusedSiteId === site.id;

        L.circle([site.lat, site.lng], {
          radius: 140,
          color: '#059669',
          weight: isSelected ? 2 : 1.5,
          fillColor: '#10B981',
          fillOpacity: isSelected ? 0.24 : 0.14,
        }).addTo(sitesLayer);

        const marker = L.marker([site.lat, site.lng], {
          icon: createGreenZonePin(isSelected),
        }).addTo(sitesLayer);

        const gmapsUrl = buildGoogleMapsRouteUrl(site.lat, site.lng);
        const statusMeta = CAPACITY_STATUS_META[site.capacityStatus];
        const routeLinkHtml = gmapsUrl
          ? `<p style="margin:6px 0 0;"><a href="${escapeHtml(gmapsUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:11px;font-weight:700;color:#043FA5;text-decoration:underline;">Buka Rute di Google Maps &rarr;</a></p>`
          : '';

        marker.bindPopup(
          `<div style="font-family:'Plus Jakarta Sans',sans-serif;min-width:225px;padding:10px 12px;">
            <p style="margin:0;font-size:10px;font-weight:700;letter-spacing:0.05em;color:#059669;">ZONA HIJAU · ${escapeHtml(statusMeta.label.toUpperCase())}</p>
            <p style="margin:4px 0 0;font-size:13px;font-weight:700;color:#0F172A;">${escapeHtml(site.name)}</p>
            <p style="margin:3px 0 6px;font-size:11px;color:#475569;line-height:1.35;">${escapeHtml(site.address)}</p>
            <p style="margin:0 0 4px;font-size:11px;color:#0F172A;"><strong>Kapasitas:</strong> ${site.occupiedCapacity}/${site.maxCapacity} terisi • Sisa efektif ${site.effectiveAvailableCapacity} slot</p>
            <p style="margin:0;font-size:11px;color:#0F172A;"><strong>Kategori:</strong> ${escapeHtml(site.tradeCategories.join(', '))}</p>
            <p style="margin:2px 0 0;font-size:11px;color:#0F172A;"><strong>Fasilitas:</strong> ${escapeHtml(site.facilities.join(', '))}</p>
            ${routeLinkHtml}
          </div>`,
        );

        marker.on('click', () => setFocusedSiteId(site.id));
        markerMapRef.current.set(site.id, marker);
        bounds.push([site.lat, site.lng]);
      }
    }

    // 3. Layer Pelanggaran Aktif / Hotspot (Ketat Privasi: Tanpa Foto Mentah)
    if (showHotspots) {
      for (const h of allHotspots) {
        const marker = L.marker([h.lat, h.lng], {
          icon: createHotspotPin(),
        }).addTo(hotspotsLayer);

        const statusMeta = REPORT_STATUS_META[h.status];
        marker.bindPopup(
          `<div style="font-family:'Plus Jakarta Sans',sans-serif;min-width:215px;padding:10px 12px;">
            <p style="margin:0;font-size:10px;font-weight:700;letter-spacing:0.05em;color:#DC2626;">HOTSPOT PUBLIK · ${escapeHtml(statusMeta.shortLabel.toUpperCase())}</p>
            <p style="margin:4px 0 0;font-size:12.5px;font-weight:700;color:#0F172A;">${escapeHtml(h.address)}</p>
            <p style="margin:4px 0 0;font-size:11px;color:#475569;">Kode Tiket: <strong>${escapeHtml(h.reportCode)}</strong></p>
            <p style="margin:2px 0 0;font-size:11px;color:#475569;">Terdeteksi: <strong>${h.detectedCount} PKL</strong> • ${escapeHtml(formatWibDateTime(h.createdAt))}</p>
          </div>`,
        );

        bounds.push([h.lat, h.lng]);
      }
    }

    if (focusedSiteId && showGreenZones) {
      const target = markerMapRef.current.get(focusedSiteId);
      if (target) {
        map.flyTo(target.getLatLng(), Math.max(map.getZoom(), 15), {
          duration: 0.55,
        });
        target.openPopup();
        return;
      }
    }

    if (selectedCity !== 'all') {
      map.setView(
        [mapData.region.centerLat, mapData.region.centerLng],
        mapData.region.defaultZoom,
        { animate: true },
      );
    } else if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [54, 54], maxZoom: 13 });
    } else if (bounds.length === 1) {
      map.setView(bounds[0], 15);
    } else {
      map.setView(
        [mapData.region.centerLat, mapData.region.centerLng],
        mapData.region.defaultZoom,
      );
    }
  }, [
    filteredSites,
    allZones,
    allHotspots,
    mapQuery.data,
    focusedSiteId,
    selectedCity,
    showGreenZones,
    showForbiddenZones,
    showHotspots,
  ]);

  const handleSelectSuggestion = (item: (typeof searchSuggestions)[number]) => {
    setSearchFocused(false);
    if (item.kind === 'city' && item.cityValue) {
      handleCityChange(item.cityValue);
      return;
    }
    if (item.kind === 'site') {
      setShowGreenZones(true);
      setFocusedSiteId(item.id);
    } else if (item.kind === 'zone') {
      setShowForbiddenZones(true);
    } else if (item.kind === 'hotspot') {
      setShowHotspots(true);
    }
    mapRef.current?.flyTo([item.lat, item.lng], item.zoom ?? 15, {
      duration: 0.65,
    });
  };

  const focusSiteOnMap = (siteId: string) => {
    setShowGreenZones(true);
    setFocusedSiteId(siteId);
    // Di layar kecil drawer menutupi peta, jadi tutup agar lokasi terlihat.
    if (window.matchMedia('(max-width: 767px)').matches) setDrawerOpen(false);
  };

  return (
    <div className="relative h-[calc(100vh-4rem-56px)] min-h-[540px] w-full overflow-hidden bg-slate-100">
      {/* Peta Full-Bleed */}
      <div ref={mapContainerRef} className="z-0 h-full w-full" />

      {/* Loading Indicator */}
      {mapQuery.isFetching && (
        <div className="pointer-events-none absolute right-3 top-3 z-[400] inline-flex items-center gap-1.5 rounded-full border border-white/80 bg-white/90 px-3 py-1.5 text-[11px] font-semibold text-primary shadow-md backdrop-blur-md">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>Memuat peta...</span>
        </div>
      )}

      {/* Overlay Pencarian & 3 Pill Layer di Tengah Atas (Sesuai Mockup Public - Peta Transparansi.png) */}
      <div className="pointer-events-none absolute inset-x-0 top-3.5 z-[400] flex flex-col items-center px-3 sm:top-5">
        <div
          data-tour="public-green-filters"
          className="pointer-events-auto flex w-full max-w-lg flex-col items-center gap-2.5"
        >
          {/* Search Pill */}
          <div className="relative w-full max-w-md">
            <Search
              className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => window.setTimeout(() => setSearchFocused(false), 180)}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari jalan atau lokasi..."
              aria-label="Cari jalan, lokasi binaan, zona, atau kota"
              className="w-full rounded-full border border-white/80 bg-white/85 py-2.5 pl-10 pr-9 text-xs font-medium text-slate-800 shadow-[0_8px_28px_rgba(15,23,42,0.14)] backdrop-blur-md placeholder:text-slate-400 outline-none transition focus:border-primary/40 focus:bg-white focus:ring-2 focus:ring-primary/20 sm:py-3"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Hapus pencarian"
                className="absolute right-3.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            {/* Dropdown Hasil Pencarian Instan */}
            {searchFocused && searchSuggestions.length > 0 && (
              <div className="absolute inset-x-0 top-12 z-50 max-h-72 overflow-y-auto rounded-2xl border border-slate-200/80 bg-white/95 p-1.5 shadow-xl backdrop-blur-md">
                {searchSuggestions.map((item) => (
                  <button
                    key={`${item.kind}-${item.id}`}
                    type="button"
                    onClick={() => handleSelectSuggestion(item)}
                    className="flex w-full items-start justify-between gap-2.5 rounded-xl px-3 py-2 text-left transition hover:bg-[#EEF4FD]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-slate-900">
                        {item.title}
                      </p>
                      <p className="truncate text-[10.5px] text-slate-500">
                        {item.subtitle}
                      </p>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold',
                        item.kind === 'site'
                          ? 'bg-emerald-50 text-emerald-700'
                          : item.kind === 'zone'
                            ? 'bg-red-50 text-red-700'
                            : item.kind === 'hotspot'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-blue-50 text-primary',
                      )}
                    >
                      {item.badge}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 3 Floating Layer Toggle Pills */}
          <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={() => setShowGreenZones((v) => !v)}
              aria-pressed={showGreenZones}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold backdrop-blur-md transition sm:px-3.5 sm:text-xs',
                showGreenZones
                  ? 'border-[1.5px] border-primary bg-white text-primary shadow-sm'
                  : 'border border-white/80 bg-white/75 text-slate-500 shadow-sm hover:bg-white hover:text-slate-700',
              )}
            >
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <span>Zona Hijau</span>
            </button>

            <button
              type="button"
              onClick={() => setShowForbiddenZones((v) => !v)}
              aria-pressed={showForbiddenZones}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold backdrop-blur-md transition sm:px-3.5 sm:text-xs',
                showForbiddenZones
                  ? 'border-[1.5px] border-primary bg-white text-primary shadow-sm'
                  : 'border border-white/80 bg-white/75 text-slate-500 shadow-sm hover:bg-white hover:text-slate-700',
              )}
            >
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              <span>Zona Terlarang</span>
            </button>

            <button
              type="button"
              onClick={() => setShowHotspots((v) => !v)}
              aria-pressed={showHotspots}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold backdrop-blur-md transition sm:px-3.5 sm:text-xs',
                showHotspots
                  ? 'border-[1.5px] border-primary bg-white text-primary shadow-sm'
                  : 'border border-white/80 bg-white/75 text-slate-500 shadow-sm hover:bg-white hover:text-slate-700',
              )}
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>Pelanggaran Aktif</span>
            </button>
          </div>
        </div>
      </div>

      {/* Kontrol Bawah Kiri Minimal: Pemilih Kota & Toggle Direktori Lokasi Binaan */}
      <div className="pointer-events-none absolute bottom-4 left-3 z-[400] flex max-w-[calc(100vw-5.5rem)] flex-wrap items-center gap-2 sm:left-4">
        <div className="pointer-events-auto w-[240px] sm:w-[300px]">
          <CitySearchCombobox
            cities={cities}
            value={selectedCity}
            onChange={handleCityChange}
            isLoading={citiesQuery.isLoading}
            inlineDropdown
            onOpenChange={(open) => {
              if (open) setDrawerOpen(false);
            }}
            placeholder="Pilih atau ketik Provinsi & Kota..."
            allLabel="Semua Provinsi & Kabupaten/Kota"
          />
        </div>

        <button
          type="button"
          onClick={() => {
            // Panel pilih kota (portal) ditutup otomatis lewat klik-luar; drawer hanya toggle
            setDrawerOpen((v) => !v);
          }}
          className={cn(
            'pointer-events-auto inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-[11px] font-semibold shadow-md backdrop-blur-md transition sm:text-xs',
            drawerOpen
              ? 'border-primary bg-primary text-white'
              : 'border-white/85 bg-white/90 text-slate-700 hover:bg-white hover:text-primary',
          )}
        >
          <List className="h-3.5 w-3.5" />
          <span>Direktori ({filteredSites.length})</span>
        </button>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-white/85 bg-white/90 px-3 py-2 text-[11px] font-semibold text-slate-600 shadow-md backdrop-blur-md transition hover:bg-white hover:text-primary"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {/* Floating Direktori Drawer (Opsional saat user klik Direktori) */}
      {drawerOpen && (
        <aside className="animate-patra-drawer absolute bottom-16 left-3 right-3 z-[410] flex max-h-[58vh] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white/95 shadow-2xl backdrop-blur-md sm:bottom-16 sm:left-4 sm:right-auto sm:w-[370px] sm:max-h-[calc(100vh-12rem)]">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div>
              <h1 className="text-xs font-extrabold text-primary sm:text-sm">
                Direktori Zona Hijau ({filteredSites.length})
              </h1>
              <p className="text-[10.5px] text-slate-500">
                Lokasi binaan UMKM resmi beserta rute &amp; kapasitas
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/panduan-pkl"
                className="text-[10.5px] font-bold text-primary hover:underline"
              >
                Panduan PKL
              </Link>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Tutup daftar direktori"
                className="flex h-7 w-7 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Filter Kategori & Fasilitas ringkas */}
          <div className="space-y-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <StyledSelect
                ariaLabel="Filter fasilitas lokasi"
                value={selectedFacility}
                onChange={(next) => {
                  setSelectedFacility(next);
                  setFocusedSiteId(null);
                }}
                options={[
                  { value: 'all', label: 'Semua Fasilitas' },
                  ...COMMON_FACILITIES.map((fac) => ({
                    value: fac,
                    label: `Fasilitas: ${fac}`,
                  })),
                ]}
                className="w-full"
              />
            </div>

            {availableCategories.length > 0 && (
              <div className="patra-blue-scroll flex gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('all');
                    setFocusedSiteId(null);
                  }}
                  className={cn(
                    'shrink-0 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold transition',
                    selectedCategory === 'all'
                      ? 'border-emerald-700 bg-emerald-700 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300',
                  )}
                >
                  Semua
                </button>
                {availableCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(cat);
                      setFocusedSiteId(null);
                    }}
                    className={cn(
                      'shrink-0 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold transition',
                      selectedCategory === cat
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300',
                    )}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* List Kartu Lokasi Binaan */}
          <div className="patra-blue-scroll flex-1 divide-y divide-slate-100 overflow-y-auto">
            {mapQuery.isLoading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />
                <span>Memuat lokasi binaan...</span>
              </div>
            ) : filteredSites.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-slate-500">
                Tidak ada lokasi binaan yang cocok dengan filter ini.
              </div>
            ) : (
              filteredSites.map((site) => {
                const isFocused = focusedSiteId === site.id;
                const routeUrl = buildGoogleMapsRouteUrl(site.lat, site.lng);
                const capMeta = CAPACITY_STATUS_META[site.capacityStatus];

                return (
                  <article
                    key={site.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => focusSiteOnMap(site.id)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        focusSiteOnMap(site.id);
                      }
                    }}
                    className={cn(
                      'cursor-pointer p-3.5 transition-colors',
                      isFocused ? 'bg-emerald-50/70' : 'hover:bg-slate-50',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="text-xs font-bold text-slate-900">
                          {site.name}
                        </h2>
                        <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                          {site.address}
                        </p>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 rounded-full border px-2 py-0.5 text-[9.5px] font-bold',
                          capMeta.badgeClass,
                        )}
                      >
                        {capMeta.label}
                      </span>
                    </div>

                    <div className="mt-2">
                      <div className="flex items-center justify-between text-[10px] font-semibold text-slate-600">
                        <span>
                          Terisi {site.occupiedCapacity}/{site.maxCapacity}
                        </span>
                        <span className="text-emerald-700">
                          Sisa {site.effectiveAvailableCapacity} slot
                        </span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className={cn('h-full rounded-full', capMeta.barClass)}
                          style={{ width: `${Math.min(100, site.occupancyPercent)}%` }}
                        />
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          focusSiteOnMap(site.id);
                        }}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-slate-700 transition hover:border-emerald-500 hover:text-emerald-700"
                      >
                        {isFocused ? 'Disorot di Peta' : 'Lihat di Peta'}
                      </button>

                      {routeUrl && (
                        <a
                          href={routeUrl}
                          onClick={(e) => e.stopPropagation()}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg bg-[#EEF4FD] px-2.5 py-1 text-[10.5px] font-bold text-primary transition hover:bg-primary hover:text-white"
                        >
                          <span>Rute</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
