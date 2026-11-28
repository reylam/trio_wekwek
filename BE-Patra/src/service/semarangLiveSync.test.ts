import assert from 'node:assert/strict';
import test from 'node:test';
import type { CctvCameraDto } from '../interface/index.js';
import {
  createSemarangLiveResolver,
  extractSemarangLinkId,
  parsePantauSemarHtml,
  type SemarangLiveIndex,
} from './semarangLiveSync.service.js';

function makeSemarangCamera(overrides: Partial<CctvCameraDto>): CctvCameraDto {
  return {
    id: 'smg_310_BANGKONG',
    name: 'BANGKONG',
    city: 'Kota Semarang',
    province: 'Jawa Tengah',
    regionLabel: 'Kota Semarang, Jawa Tengah',
    district: 'Semarang Tengah',
    subdistrict: null,
    facilityCategory: 'Jalan & Lalu Lintas',
    streamUrl: 'https://livepantau.semarangkota.go.id/old-expired-uuid/index.m3u8',
    playbackUrl: 'https://livepantau.semarangkota.go.id/old-expired-uuid/index.m3u8',
    streamType: 'hls',
    lat: -6.99,
    lng: 110.42,
    coordsExact: true,
    needsCorsProxy: false,
    attribution: 'Diskominfo Kota Semarang',
    sourcePortal: 'https://pantausemar.semarangkota.go.id/',
    roiPolygon: null,
    thumbnailUrl: null,
    fallbackVideoUrl: null,
    hasActiveReport: false,
    ...overrides,
  };
}

test('parsePantauSemarHtml mengekstrak link m3u8 dan extractSemarangLinkId mengambil ID numerik', () => {
  const html = `
    <script>
      var cctvs = [
        {
          "cctv_id": 414,
          "owner_name": "KYAI SALEH",
          "links": [
            {"id": 307, "name": "KYAI SALEH", "url": "https://livepantau.semarangkota.go.id/new-uuid-307/index.m3u8"},
            {"id": 310, "name": "BANGKONG", "url": "https://livepantau.semarangkota.go.id/new-uuid-310/index.m3u8"}
          ]
        }
      ];
    </script>
  `;
  const links = parsePantauSemarHtml(html);
  assert.equal(links.length, 2);
  assert.equal(links[0]?.linkId, '307');
  assert.equal(links[1]?.url, 'https://livepantau.semarangkota.go.id/new-uuid-310/index.m3u8');

  assert.equal(extractSemarangLinkId('smg_310_BANGKONG'), '310');
  assert.equal(extractSemarangLinkId('jkt_035_UOB'), null);
});

test('createSemarangLiveResolver memperbarui URL rotasi UUID dan membuang kamera 404', async () => {
  const mockIndex: SemarangLiveIndex = {
    aliveByLinkId: new Map([
      ['310', 'https://livepantau.semarangkota.go.id/fresh-uuid-310/index.m3u8'],
    ]),
    deadLinkIds: new Set(['314']),
    probedAt: Date.now(),
  };

  const resolver = createSemarangLiveResolver({
    getIndex: async () => mockIndex,
    probeUrl: async (url) => url.includes('alive'),
  });

  const cameras: CctvCameraDto[] = [
    makeSemarangCamera({ id: 'smg_310_BANGKONG', name: 'BANGKONG' }),
    makeSemarangCamera({ id: 'smg_314_KARIADI', name: 'SIMPANG KARIADI' }),
    makeSemarangCamera({
      id: 'smg_001_SIMPANG_LIMA_UTARA',
      name: 'SIMPANG LIMA',
      streamUrl: 'https://livepantau.semarangkota.go.id/dead-404/index.m3u8',
      playbackUrl: 'https://livepantau.semarangkota.go.id/dead-404/index.m3u8',
    }),
  ];

  const filtered = await resolver.filterAndRefreshList(cameras);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0]?.id, 'smg_310_BANGKONG');
  assert.equal(
    filtered[0]?.playbackUrl,
    'https://livepantau.semarangkota.go.id/fresh-uuid-310/index.m3u8',
  );

  const single = await resolver.refreshSingle(cameras[0]!);
  assert.equal(
    single.streamUrl,
    'https://livepantau.semarangkota.go.id/fresh-uuid-310/index.m3u8',
  );
});
