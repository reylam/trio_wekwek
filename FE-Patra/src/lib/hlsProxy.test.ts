import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildProxiedHlsUrl,
  resolveProxyTarget,
  rewriteM3u8Playlist,
} from '../../api/hls-proxy';

test('resolveProxyTarget menerima seluruh host CCTV Pemda di allowlist dan menolak host luar / SSRF', () => {
  const valid = resolveProxyTarget(
    `https://patra-fe.vercel.app/api/hls-proxy?url=${encodeURIComponent(
      'https://atcs-dishub.bandung.go.id:1990/Batununggal/video1_stream.m3u8?session=abc123',
    )}`,
  );
  assert.deepEqual(valid, {
    ok: true,
    targetUrl: 'https://atcs-dishub.bandung.go.id:1990/Batununggal/video1_stream.m3u8?session=abc123',
    hostname: 'atcs-dishub.bandung.go.id',
  });

  for (const badTarget of [
    '',
    'https://evil.example.com/live.m3u8',
    'http://127.0.0.1:8080/internal',
    'http://169.254.169.254/latest/meta-data/',
    'file:///etc/passwd',
    'https://user:pass@atcs-dishub.bandung.go.id:1990/index.m3u8',
  ]) {
    const res = resolveProxyTarget(
      `https://patra-fe.vercel.app/api/hls-proxy?url=${encodeURIComponent(badTarget)}`,
    );
    assert.equal(res.ok, false, `Expected rejection for ${badTarget}`);
  }
});

test('rewriteM3u8Playlist mengubah segmen relatif, absolut, dan URI EXT-X-MAP menjadi same-origin proxy', () => {
  const baseUrl = 'https://cctv.indramayukab.go.id/hls-stream/0km/video1_stream.m3u8?session=s1';
  const raw = [
    '#EXTM3U',
    '#EXT-X-VERSION:10',
    '#EXT-X-MAP:URI="init.mp4?session=s1"',
    '#EXT-X-PART:DURATION=0.2,URI="part0.mp4?session=s1"',
    '#EXTINF:1.0,',
    'seg1.mp4?session=s1',
    '#EXTINF:1.0,',
    'https://cctv.indramayukab.go.id/hls-stream/0km/seg2.mp4',
    'https://evil.example.com/steal.ts',
  ].join('\n');

  const rewritten = rewriteM3u8Playlist(raw, baseUrl);
  assert.ok(
    rewritten.includes(
      `#EXT-X-MAP:URI="${buildProxiedHlsUrl('https://cctv.indramayukab.go.id/hls-stream/0km/init.mp4?session=s1')}"`,
    ),
  );
  assert.ok(
    rewritten.includes(
      `#EXT-X-PART:DURATION=0.2,URI="${buildProxiedHlsUrl('https://cctv.indramayukab.go.id/hls-stream/0km/part0.mp4?session=s1')}"`,
    ),
  );
  assert.ok(
    rewritten.includes(
      buildProxiedHlsUrl('https://cctv.indramayukab.go.id/hls-stream/0km/seg1.mp4?session=s1'),
    ),
  );
  assert.ok(
    rewritten.includes(
      buildProxiedHlsUrl('https://cctv.indramayukab.go.id/hls-stream/0km/seg2.mp4'),
    ),
  );
  // Host di luar allowlist tidak boleh dibungkus ke proxy
  assert.ok(!rewritten.includes(encodeURIComponent('https://evil.example.com/steal.ts')));
});
