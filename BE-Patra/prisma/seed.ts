// Script SEED idempoten untuk PATRA (2 Kota Pilot: Kota Jakarta Pusat & Kota Semarang)
// Jalankan: npm --prefix BE-Patra run prisma:seed
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { getPrisma } from '../src/config/prisma.js';
import {
  EXTRA_PUBLIC_RELOCATION_SITES,
  parseCctvSnapshotItems,
  SEED_CAMERAS,
  SEED_PATROL_TEAMS,
  SEED_REGIONS,
  SEED_RELOCATION_SITES,
  KALIMANTAN_RELOCATION_SITES,
  SEED_REPORTS,
  SEED_USERS,
  SEED_ZONES,
} from '../src/config/seedData.js';
import { CCTV_DERIVED_ZONES } from '../src/config/cctvZones.generated.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'PatraDemo2026!';

const SEED_PHONE_PREFIXES = [
  '811',
  '812',
  '813',
  '821',
  '822',
  '852',
  '853',
  '856',
  '857',
  '858',
  '877',
  '878',
  '895',
  '896',
  '818',
  '819',
] as const;

function buildDefaultNoTelp(seedKey: string): string {
  let h = 2166136261;
  for (let i = 0; i < seedKey.length; i++) {
    h ^= seedKey.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const prefix = SEED_PHONE_PREFIXES[h % SEED_PHONE_PREFIXES.length]!;
  const h2 = Math.imul(h ^ 0x9e3779b9, 2246822519) >>> 0;
  const h3 = Math.imul(h2 ^ 0x85ebca6b, 3266489917) >>> 0;
  const mid = String(1000 + (h2 % 8999)).padStart(4, '0');
  const tail = String(1000 + (h3 % 8999)).padStart(4, '0');
  return `+62 ${prefix} ${mid} ${tail}`;
}

// 15 kota/kabupaten publik tambahan dari katalog indonesia_sources.py (total 17 kota, 594 CCTV)
const EXTRA_PUBLIC_REGIONS = [
  {
    code: 'yogyakarta',
    city: 'Kota Yogyakarta',
    province: 'DI Yogyakarta',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kota Yogyakarta',
    umkmAgencyName: 'Dinas Perdagangan & Koperasi UMKM Kota Yogyakarta',
    centerLat: -7.79963,
    centerLng: 110.37152,
    defaultZoom: 13,
  },
  {
    code: 'pekanbaru',
    city: 'Kota Pekanbaru',
    province: 'Riau',
    island: 'Sumatera',
    satpolAgencyName: 'Satpol PP Kota Pekanbaru',
    umkmAgencyName: 'Dinas Koperasi dan UMKM Kota Pekanbaru',
    centerLat: 0.5072,
    centerLng: 101.44767,
    defaultZoom: 13,
  },
  {
    code: 'pekalongan',
    city: 'Kota Pekalongan',
    province: 'Jawa Tengah',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kota Pekalongan',
    umkmAgencyName: 'Dindagkop UKM Kota Pekalongan',
    centerLat: -6.89521,
    centerLng: 109.67294,
    defaultZoom: 13,
  },
  {
    code: 'cianjur',
    city: 'Kabupaten Cianjur',
    province: 'Jawa Barat',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kabupaten Cianjur',
    umkmAgencyName: 'Diskumdagin Kabupaten Cianjur',
    centerLat: -6.79982,
    centerLng: 107.12414,
    defaultZoom: 12,
  },
  {
    code: 'magelang',
    city: 'Kota Magelang',
    province: 'Jawa Tengah',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kota Magelang',
    umkmAgencyName: 'Disperindagkop UKM Kota Magelang',
    centerLat: -7.47156,
    centerLng: 110.21771,
    defaultZoom: 14,
  },
  {
    code: 'banda-aceh',
    city: 'Kota Banda Aceh',
    province: 'Aceh',
    island: 'Sumatera',
    satpolAgencyName: 'Satpol PP dan WH Kota Banda Aceh',
    umkmAgencyName: 'Diskopukmdag Kota Banda Aceh',
    centerLat: 5.54904,
    centerLng: 95.31116,
    defaultZoom: 13,
  },
  {
    code: 'bandung',
    city: 'Kota Bandung',
    province: 'Jawa Barat',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kota Bandung',
    umkmAgencyName: 'Dinas Koperasi dan UKM Kota Bandung',
    centerLat: -6.9261,
    centerLng: 107.62107,
    defaultZoom: 13,
  },
  {
    code: 'palembang',
    city: 'Kota Palembang',
    province: 'Sumatera Selatan',
    island: 'Sumatera',
    satpolAgencyName: 'Satpol PP Kota Palembang',
    umkmAgencyName: 'Dinas Koperasi dan UKM Kota Palembang',
    centerLat: -2.98371,
    centerLng: 104.75023,
    defaultZoom: 13,
  },
  {
    code: 'mataram',
    city: 'Kota Mataram',
    province: 'Nusa Tenggara Barat',
    island: 'Bali & Nusa Tenggara',
    satpolAgencyName: 'Satpol PP Kota Mataram',
    umkmAgencyName: 'Dinas Perindustrian, Koperasi & UKM Kota Mataram',
    centerLat: -8.5879,
    centerLng: 116.11257,
    defaultZoom: 13,
  },
  {
    code: 'jkt-selatan',
    city: 'Kota Jakarta Selatan',
    province: 'DKI Jakarta',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kota Administrasi Jakarta Selatan',
    umkmAgencyName: 'Suku Dinas PPKUKM Jakarta Selatan',
    centerLat: -6.235,
    centerLng: 106.82,
    defaultZoom: 13,
  },
  {
    code: 'tasikmalaya',
    city: 'Kota Tasikmalaya',
    province: 'Jawa Barat',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kota Tasikmalaya',
    umkmAgencyName: 'Dinas KUMKM Perindag Kota Tasikmalaya',
    centerLat: -7.32638,
    centerLng: 108.22062,
    defaultZoom: 13,
  },
  {
    code: 'bengkulu',
    city: 'Kota Bengkulu',
    province: 'Bengkulu',
    island: 'Sumatera',
    satpolAgencyName: 'Satpol PP Kota Bengkulu',
    umkmAgencyName: 'Dinas Koperasi dan UKM Kota Bengkulu',
    centerLat: -3.80604,
    centerLng: 102.28475,
    defaultZoom: 13,
  },
  {
    code: 'padang',
    city: 'Kota Padang',
    province: 'Sumatera Barat',
    island: 'Sumatera',
    satpolAgencyName: 'Satpol PP Kota Padang',
    umkmAgencyName: 'Dinas Koperasi dan UKM Kota Padang',
    centerLat: -0.92147,
    centerLng: 100.38818,
    defaultZoom: 13,
  },
  {
    code: 'jkt-barat',
    city: 'Kota Jakarta Barat',
    province: 'DKI Jakarta',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kota Administrasi Jakarta Barat',
    umkmAgencyName: 'Suku Dinas PPKUKM Jakarta Barat',
    centerLat: -6.17799,
    centerLng: 106.79264,
    defaultZoom: 13,
  },
  {
    code: 'jkt-timur',
    city: 'Kota Jakarta Timur',
    province: 'DKI Jakarta',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kota Administrasi Jakarta Timur',
    umkmAgencyName: 'Suku Dinas PPKUKM Jakarta Timur',
    centerLat: -6.22951,
    centerLng: 106.90083,
    defaultZoom: 13,
  },
  {
    code: 'nganjuk',
    city: 'Kabupaten Nganjuk',
    province: 'Jawa Timur',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kabupaten Nganjuk',
    umkmAgencyName: 'Dinas Koperasi dan UM Kabupaten Nganjuk',
    centerLat: -7.6051,
    centerLng: 111.9035,
    defaultZoom: 12,
  },
  {
    code: 'bogor',
    city: 'Kota Bogor',
    province: 'Jawa Barat',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kota Bogor',
    umkmAgencyName: 'Dinas Koperasi UKM Perdagangan dan Perindustrian Kota Bogor',
    centerLat: -6.5971,
    centerLng: 106.806,
    defaultZoom: 13,
  },
  {
    code: 'indramayu',
    city: 'Kabupaten Indramayu',
    province: 'Jawa Barat',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kabupaten Indramayu',
    umkmAgencyName: 'Diskopdagin Kabupaten Indramayu',
    centerLat: -6.3276,
    centerLng: 108.3249,
    defaultZoom: 12,
  },
  {
    code: 'bali',
    city: 'Kota Denpasar & Bali',
    province: 'Bali',
    island: 'Bali & Nusa Tenggara',
    satpolAgencyName: 'Satpol PP Provinsi Bali',
    umkmAgencyName: 'Dinas Koperasi dan UKM Provinsi Bali',
    centerLat: -8.65,
    centerLng: 115.2167,
    defaultZoom: 11,
  },
  {
    code: 'samarinda',
    city: 'Kota Samarinda',
    province: 'Kalimantan Timur',
    island: 'Kalimantan',
    satpolAgencyName: 'Satpol PP Kota Samarinda',
    umkmAgencyName: 'Dinas Koperasi UKM Perindustrian dan Perdagangan Kota Samarinda',
    centerLat: -0.49489,
    centerLng: 117.14636,
    defaultZoom: 13,
  },
  {
    code: 'banjarmasin',
    city: 'Kota Banjarmasin',
    province: 'Kalimantan Selatan',
    island: 'Kalimantan',
    satpolAgencyName: 'Satpol PP Kota Banjarmasin',
    umkmAgencyName: 'Dinas Koperasi dan UMKM Kota Banjarmasin',
    centerLat: -3.32137,
    centerLng: 114.59444,
    defaultZoom: 13,
  },
  {
    code: 'paser',
    city: 'Kabupaten Paser',
    province: 'Kalimantan Timur',
    island: 'Kalimantan',
    satpolAgencyName: 'Satpol PP Kabupaten Paser',
    umkmAgencyName: 'Dinas Koperasi UKM Perindustrian dan Perdagangan Kabupaten Paser',
    centerLat: -1.90789,
    centerLng: 116.19433,
    defaultZoom: 12,
  },
  {
    code: 'balangan',
    city: 'Kabupaten Balangan',
    province: 'Kalimantan Selatan',
    island: 'Kalimantan',
    satpolAgencyName: 'Satpol PP Kabupaten Balangan',
    umkmAgencyName: 'Dinas Koperasi UKM Perindustrian dan Perdagangan Kabupaten Balangan',
    centerLat: -2.34002,
    centerLng: 115.46124,
    defaultZoom: 12,
  },
  {
    code: 'tabalong',
    city: 'Kabupaten Tabalong',
    province: 'Kalimantan Selatan',
    island: 'Kalimantan',
    satpolAgencyName: 'Satpol PP Kabupaten Tabalong',
    umkmAgencyName: 'Dinas Koperasi dan UKM Kabupaten Tabalong',
    centerLat: -2.16607,
    centerLng: 115.39818,
    defaultZoom: 12,
  },
  {
    code: 'tanah-bumbu',
    city: 'Kabupaten Tanah Bumbu',
    province: 'Kalimantan Selatan',
    island: 'Kalimantan',
    satpolAgencyName: 'Satpol PP Kabupaten Tanah Bumbu',
    umkmAgencyName: 'Dinas Koperasi dan UKM Kabupaten Tanah Bumbu',
    centerLat: -3.4369,
    centerLng: 115.99347,
    defaultZoom: 12,
  },
  {
    code: 'sintang',
    city: 'Kabupaten Sintang',
    province: 'Kalimantan Barat',
    island: 'Kalimantan',
    satpolAgencyName: 'Satpol PP Kabupaten Sintang',
    umkmAgencyName: 'Dinas Koperasi UKM Perindustrian dan Perdagangan Kabupaten Sintang',
    centerLat: 0.06336,
    centerLng: 111.49504,
    defaultZoom: 12,
  },
  {
    code: 'pematangsiantar',
    city: 'Kota Pematangsiantar',
    province: 'Sumatera Utara',
    island: 'Sumatera',
    satpolAgencyName: 'Satpol PP Kota Pematangsiantar',
    umkmAgencyName: 'Dinas Koperasi UKM dan Perdagangan Kota Pematangsiantar',
    centerLat: 2.9595,
    centerLng: 99.0687,
    defaultZoom: 13,
  },
  {
    code: 'bukittinggi',
    city: 'Kota Bukittinggi',
    province: 'Sumatera Barat',
    island: 'Sumatera',
    satpolAgencyName: 'Satpol PP Kota Bukittinggi',
    umkmAgencyName: 'Dinas Koperasi UKM dan Perdagangan Kota Bukittinggi',
    centerLat: -0.3056,
    centerLng: 100.3692,
    defaultZoom: 14,
  },
  {
    code: 'banyumas',
    city: 'Kabupaten Banyumas',
    province: 'Jawa Tengah',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kabupaten Banyumas',
    umkmAgencyName: 'Dinas Tenaga Kerja Koperasi dan UKM Kabupaten Banyumas',
    centerLat: -7.4243,
    centerLng: 109.2396,
    defaultZoom: 13,
  },
  {
    code: 'bekasi',
    city: 'Kota Bekasi',
    province: 'Jawa Barat',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kota Bekasi',
    umkmAgencyName: 'Dinas Koperasi dan UKM Kota Bekasi',
    centerLat: -6.2383,
    centerLng: 106.9924,
    defaultZoom: 13,
  },
  {
    code: 'serang',
    city: 'Kota Serang',
    province: 'Banten',
    island: 'Jawa',
    satpolAgencyName: 'Satpol PP Kota Serang',
    umkmAgencyName: 'Dinas Koperasi UKM Perindustrian dan Perdagangan Kota Serang',
    centerLat: -6.1104,
    centerLng: 106.164,
    defaultZoom: 13,
  },
  {
    code: 'bima',
    city: 'Kota Bima',
    province: 'Nusa Tenggara Barat',
    island: 'Bali & Nusa Tenggara',
    satpolAgencyName: 'Satpol PP Kota Bima',
    umkmAgencyName: 'Dinas Koperasi Perindustrian dan Perdagangan Kota Bima',
    centerLat: -8.4606,
    centerLng: 118.7267,
    defaultZoom: 13,
  },
] as const;

function loadExternalCctvSnapshot() {
  const snapshotPath = path.resolve(
    process.cwd(),
    '../AI-Patra/cctv_catalog/cctv_snapshot.json',
  );
  if (!fs.existsSync(snapshotPath)) {
    return [];
  }
  try {
    const raw = JSON.parse(fs.readFileSync(snapshotPath, 'utf-8'));
    const items = Array.isArray(raw) ? raw : Array.isArray(raw?.cameras) ? raw.cameras : [];
    const { valid, skippedCount } = parseCctvSnapshotItems(items);
    console.log(
      `[seed] Membaca cctv_snapshot.json: ${valid.length} kamera valid (${skippedCount} dilewati).`,
    );
    return valid;
  } catch (err) {
    console.warn('[seed] Gagal membaca cctv_snapshot.json, gunakan kamera pilot bawaan:', err);
    return [];
  }
}

async function main() {
  const prisma = getPrisma();
  console.log('[seed] Memulai seeding database PATRA (idempoten)...');

  // 1. Upsert 2 Region pilot + 15 Region publik Indonesia (total 17 kota)
  const allRegions = [...SEED_REGIONS, ...EXTRA_PUBLIC_REGIONS];
  const regionByCode = new Map<string, { id: string; city: string }>();
  const regionByCity = new Map<string, string>();
  for (const r of allRegions) {
    const row = await prisma.region.upsert({
      where: { code: r.code },
      update: {
        city: r.city,
        province: r.province,
        island: r.island,
        satpolAgencyName: r.satpolAgencyName,
        umkmAgencyName: r.umkmAgencyName,
        centerLat: r.centerLat,
        centerLng: r.centerLng,
        defaultZoom: r.defaultZoom,
      },
      create: r,
    });
    regionByCode.set(r.code, { id: row.id, city: row.city });
    regionByCity.set(row.city.trim().toLowerCase(), row.id);
  }

  // 1b. Upsert PatrolTeam per wilayah kecamatan (kota pilot)
  const teamByCode = new Map<string, string>();
  for (const team of SEED_PATROL_TEAMS) {
    const region = regionByCode.get(team.regionCode);
    if (!region) continue;
    const row = await prisma.patrolTeam.upsert({
      where: { code: team.code },
      update: {
        regionId: region.id,
        name: team.name,
        assignedDistricts: team.assignedDistricts,
        isActive: true,
      },
      create: {
        regionId: region.id,
        code: team.code,
        name: team.name,
        assignedDistricts: team.assignedDistricts,
        isActive: true,
      },
    });
    teamByCode.set(team.code, row.id);
  }

  // 2. Upsert 6 User demo pilot (multi-tim + Sudin) + User demo Satpol PP & Sudin kota publik (bcrypt hash)
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const allDemoUsers = [
    ...SEED_USERS,
    ...EXTRA_PUBLIC_REGIONS.flatMap((r) => [
      {
        regionCode: r.code,
        teamCode: null,
        email: `satpol.${r.code}@patra.demo`,
        fullName: `Petugas ${r.satpolAgencyName}`,
        role: 'SATPOL_PP' as const,
        isDemo: true,
        demoKey: `satpol-${r.code}`,
      },
      {
        regionCode: r.code,
        teamCode: null,
        email: `dinas.${r.code}@patra.demo`,
        fullName: `Admin ${r.umkmAgencyName}`,
        role: 'DINAS_UMKM' as const,
        isDemo: true,
        demoKey: `dinas-${r.code}`,
      },
    ]),
  ];
  const userByDemoKey = new Map<string, string>();
  for (const u of allDemoUsers) {
    const region = regionByCode.get(u.regionCode);
    if (!region) continue;
    const teamId = u.teamCode ? (teamByCode.get(u.teamCode) ?? null) : null;
    const row = await prisma.user.upsert({
      where: { email: u.email },
      update: {
        regionId: region.id,
        teamId,
        fullName: u.fullName,
        role: u.role,
        isDemo: u.isDemo,
        demoKey: u.demoKey,
      },
      create: {
        regionId: region.id,
        teamId,
        email: u.email,
        passwordHash,
        fullName: u.fullName,
        noTelp: buildDefaultNoTelp(u.demoKey ?? u.email),
        role: u.role,
        isDemo: u.isDemo,
        demoKey: u.demoKey,
      },
    });
    if (!row.noTelp) {
      await prisma.user.update({
        where: { id: row.id },
        data: { noTelp: buildDefaultNoTelp(u.demoKey ?? u.email) },
      });
    }
    userByDemoKey.set(u.demoKey, row.id);
  }

  // 3. Upsert CctvCamera (gabungan pilot + snapshot eksternal jika tersedia untuk kota terdaftar)
  const externalCameras = loadExternalCctvSnapshot();
  const mergedCameraMap = new Map(SEED_CAMERAS.map((cam) => [cam.id, cam]));
  for (const ext of externalCameras) {
    mergedCameraMap.set(ext.id, ext);
  }

  let syncedCameras = 0;
  for (const cam of mergedCameraMap.values()) {
    const regionId = regionByCity.get(cam.city.trim().toLowerCase());
    if (!regionId) continue;

    await prisma.cctvCamera.upsert({
      where: { id: cam.id },
      update: {
        regionId,
        name: cam.name,
        city: cam.city,
        province: cam.province,
        island: cam.island,
        regionLabel: cam.region,
        district: cam.district ?? null,
        subdistrict: cam.subdistrict ?? null,
        facilityCategory: cam.facility_category ?? null,
        streamUrl: cam.stream_url,
        playbackUrl: cam.playback_url,
        streamType: cam.stream_type,
        lat: cam.lat,
        lng: cam.lng,
        coordsExact: cam.coords_exact,
        needsCorsProxy: cam.needs_cors_proxy,
        attribution: cam.attribution,
        sourcePortal: cam.source_portal,
        roiPolygon: cam.roi_polygon ?? undefined,
        thumbnailUrl: cam.thumbnail_url ?? null,
        fallbackVideoUrl: cam.fallback_video_url ?? null,
        isActive: true,
        syncedAt: new Date(),
      },
      create: {
        id: cam.id,
        regionId,
        name: cam.name,
        city: cam.city,
        province: cam.province,
        island: cam.island,
        regionLabel: cam.region,
        district: cam.district ?? null,
        subdistrict: cam.subdistrict ?? null,
        facilityCategory: cam.facility_category ?? null,
        streamUrl: cam.stream_url,
        playbackUrl: cam.playback_url,
        streamType: cam.stream_type,
        lat: cam.lat,
        lng: cam.lng,
        coordsExact: cam.coords_exact,
        needsCorsProxy: cam.needs_cors_proxy,
        attribution: cam.attribution,
        sourcePortal: cam.source_portal,
        roiPolygon: cam.roi_polygon ?? undefined,
        thumbnailUrl: cam.thumbnail_url ?? null,
        fallbackVideoUrl: cam.fallback_video_url ?? null,
        isActive: true,
      },
    });
    syncedCameras++;
  }

  // Nonaktifkan kamera lama yang sudah dihapus dari snapshot (mis. stream 404 mati) agar tidak muncul di API
  if (externalCameras.length > 0) {
    const activeIds = Array.from(mergedCameraMap.keys());
    const deactivated = await prisma.cctvCamera.updateMany({
      where: {
        id: { notIn: activeIds },
        isActive: true,
      },
      data: { isActive: false },
    });
    if (deactivated.count > 0) {
      console.log(`[seed] Menonaktifkan ${deactivated.count} kamera CCTV 404/tidak aktif.`);
    }
  }

  // 4. Upsert RestrictedZone (idempoten berdasarkan regionId + name)
  const zoneByKey = new Map<string, string>();
  const allZones = [...SEED_ZONES, ...CCTV_DERIVED_ZONES];
  for (const z of allZones) {
    const region = regionByCode.get(z.regionCode);
    if (!region) continue;
    const existing = await prisma.restrictedZone.findFirst({
      where: { regionId: region.id, name: z.name },
    });
    const row = existing
      ? await prisma.restrictedZone.update({
          where: { id: existing.id },
          data: {
            district: z.district,
            description: z.description,
            points: z.points,
            isActive: true,
          },
        })
      : await prisma.restrictedZone.create({
          data: {
            regionId: region.id,
            district: z.district,
            name: z.name,
            description: z.description,
            points: z.points,
            isActive: true,
          },
        });
    zoneByKey.set(`${z.regionCode}::${z.name}`, row.id);
  }

  // Nonaktifkan zona hasil generate lama ("Zona Merah ...") yang tidak ada lagi di daftar saat ini
  const activeDerivedKeys = new Set(CCTV_DERIVED_ZONES.map((z) => `${z.regionCode}::${z.name}`));
  const staleDerived = await prisma.restrictedZone.findMany({
    where: { name: { startsWith: 'Zona Merah ' }, isActive: true },
    select: { id: true, name: true, region: { select: { code: true } } },
  });
  const staleIds = staleDerived
    .filter((z) => !activeDerivedKeys.has(`${z.region.code}::${z.name}`))
    .map((z) => z.id);
  if (staleIds.length > 0) {
    await prisma.restrictedZone.updateMany({
      where: { id: { in: staleIds } },
      data: { isActive: false },
    });
    console.log(`[seed] Menonaktifkan ${staleIds.length} zona merah lama.`);
  }

  // 5. Upsert RelocationSite (idempoten berdasarkan regionId + name, dengan kapasitas)
  const allRelocationSites = [
    ...SEED_RELOCATION_SITES,
    ...EXTRA_PUBLIC_RELOCATION_SITES,
    ...KALIMANTAN_RELOCATION_SITES,
  ];
  const siteByKey = new Map<string, string>();
  for (const s of allRelocationSites) {
    const region = regionByCode.get(s.regionCode);
    if (!region) continue;
    const existing = await prisma.relocationSite.findFirst({
      where: { regionId: region.id, name: s.name },
    });
    const row = existing
      ? await prisma.relocationSite.update({
          where: { id: existing.id },
          data: {
            address: s.address,
            lat: s.lat,
            lng: s.lng,
            tradeCategories: s.tradeCategories,
            facilities: s.facilities,
            maxCapacity: s.maxCapacity,
            occupiedCapacity: s.occupiedCapacity,
            isActive: true,
          },
        })
      : await prisma.relocationSite.create({
          data: {
            regionId: region.id,
            name: s.name,
            address: s.address,
            lat: s.lat,
            lng: s.lng,
            tradeCategories: s.tradeCategories,
            facilities: s.facilities,
            maxCapacity: s.maxCapacity,
            occupiedCapacity: s.occupiedCapacity,
            isActive: true,
          },
        });
    siteByKey.set(`${s.regionCode}::${s.name}`, row.id);
  }

  // 6. Seed 8 ViolationReport + ReportRelocationAllocation + AuditLog
  let createdReports = 0;
  const nowMs = Date.now();
  for (const rep of SEED_REPORTS) {
    const exists = await prisma.violationReport.findUnique({
      where: { reportCode: rep.reportCode },
      select: { id: true },
    });
    if (exists) continue;

    const region = regionByCode.get(rep.regionCode);
    if (!region) continue;

    const createdAt = new Date(nowMs - rep.createdHoursAgo * 60 * 60 * 1000);
    const actionSubmittedAt =
      rep.actionOffsetMinutes !== undefined
        ? new Date(createdAt.getTime() + rep.actionOffsetMinutes * 60 * 1000)
        : null;
    const validatedAt =
      rep.validatedOffsetMinutes !== undefined
        ? new Date(createdAt.getTime() + rep.validatedOffsetMinutes * 60 * 1000)
        : null;
    const relocationAssignedAt =
      rep.relocationOffsetMinutes !== undefined
        ? new Date(createdAt.getTime() + rep.relocationOffsetMinutes * 60 * 1000)
        : null;

    const zoneId = zoneByKey.get(`${rep.regionCode}::${rep.zoneName}`) ?? null;
    const assignedTeamId = rep.assignedTeamCode
      ? (teamByCode.get(rep.assignedTeamCode) ?? null)
      : null;
    const recommendedRelocationSiteId = rep.recommendedSiteName
      ? (siteByKey.get(`${rep.regionCode}::${rep.recommendedSiteName}`) ?? null)
      : null;
    const relocationSiteId = rep.relocationSiteName
      ? (siteByKey.get(`${rep.regionCode}::${rep.relocationSiteName}`) ?? null)
      : null;
    const allocationSiteId = relocationSiteId ?? recommendedRelocationSiteId;
    const allocationCount = Math.max(1, rep.relocatedPklCount ?? rep.actualPklCount ?? rep.detectedCount);
    const seedActual = rep.actualPklCount ?? null;
    const seedEducated =
      rep.educatedPklCount ??
      (seedActual !== null && !rep.relocationRequested && rep.actionType !== 'ADMINISTRATIVE_ACTION'
        ? seedActual
        : 0);
    const seedRelocated =
      rep.relocatedPklCount ?? (seedActual !== null && rep.relocationRequested ? seedActual : 0);
    const seedEnforced =
      rep.enforcedPklCount ??
      (seedActual !== null && !rep.relocationRequested && rep.actionType === 'ADMINISTRATIVE_ACTION'
        ? seedActual
        : 0);

    await prisma.violationReport.create({
      data: {
        reportCode: rep.reportCode,
        regionId: region.id,
        cameraId: rep.cameraId,
        zoneId,
        assignedTeamId,
        source: rep.source,
        status: rep.status,
        address: rep.address,
        lat: rep.lat,
        lng: rep.lng,
        detectedCount: rep.detectedCount,
        maxConfidence: rep.maxConfidence,
        beforeImageUrl: rep.beforeImageUrl,
        isSimulationMode: rep.isSimulationMode,
        afterImageUrl: rep.afterImageUrl ?? null,
        actionType: rep.actionType ?? null,
        actualPklCount: seedActual,
        educatedPklCount: seedEducated,
        relocatedPklCount: seedRelocated,
        enforcedPklCount: seedEnforced,
        educationNotes: rep.educationNotes ?? null,
        relocationRequested: rep.relocationRequested,
        actionByUserId: rep.actionByDemoKey ? (userByDemoKey.get(rep.actionByDemoKey) ?? null) : null,
        actionSubmittedAt,
        validatedByUserId: rep.validatedByDemoKey ? (userByDemoKey.get(rep.validatedByDemoKey) ?? null) : null,
        validatedAt,
        revisionReason: rep.revisionReason ?? null,
        recommendedRelocationSiteId,
        relocationSiteId,
        relocationMatchStatus: rep.relocationMatchStatus ?? null,
        relocationCapacityCommitted: rep.relocationCapacityCommitted ?? false,
        relocationAssignedAt,
        createdAt,
        ...(allocationSiteId
          ? {
              relocationAllocations: {
                create: [
                  {
                    relocationSiteId: allocationSiteId,
                    allocatedCount: allocationCount,
                    rankOrder: 1,
                    isRecommended: true,
                  },
                ],
              },
            }
          : {}),
        auditLogs: {
          create: rep.auditLogs.map((log) => ({
            actorId: log.actorDemoKey ? (userByDemoKey.get(log.actorDemoKey) ?? null) : null,
            actorRole: log.actorRole,
            actorName: log.actorName,
            action: log.action,
            fromStatus: log.fromStatus,
            toStatus: log.toStatus,
            note: log.note,
            metadata: log.metadata as object | undefined,
            createdAt: new Date(createdAt.getTime() + log.offsetMinutesFromCreated * 60 * 1000),
          })),
        },
      },
    });
    createdReports++;
  }

  console.log(
    `[seed] Selesai! Regions=${allRegions.length}, DemoUsers=${allDemoUsers.length}, CamerasSynced=${syncedCameras}, Zones=${allZones.length}, RelocationSites=${allRelocationSites.length}, NewReports=${createdReports}.`,
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[seed] ERROR:', err);
    process.exit(1);
  });
