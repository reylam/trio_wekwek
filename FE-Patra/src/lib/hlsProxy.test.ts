import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveProxyTarget } from '../../api/hls-proxy';

test('resolveProxyTarget memetakan slug allowlist dan meneruskan query parameter stream', () => {
  const res = resolveProxyTarget(
    'https://patra-fe.vercel.app/api/hls-proxy?slug=bandung-atcs&path=Batununggal/video1_stream.m3u8&session=abc123',
  );
  assert.deepEqual(res, {
    ok: true,
    targetUrl: 'https://atcs-dishub.bandung.go.id:1990/Batununggal/video1_stream.m3u8?session=abc123',
    origin: 'https://atcs-dishub.bandung.go.id:1990',
  });
});

test('resolveProxyTarget menolak slug di luar allowlist dan path traversal / SSRF', () => {
  assert.equal(
    resolveProxyTarget('https://patra-fe.vercel.app/api/hls-proxy?slug=evil&path=index.m3u8').ok,
    false,
  );
  assert.equal(
    resolveProxyTarget('https://patra-fe.vercel.app/api/hls-proxy?slug=bandung-atcs&path=../secret').ok,
    false,
  );
  assert.equal(
    resolveProxyTarget('https://patra-fe.vercel.app/api/hls-proxy?slug=bandung-atcs&path=%2e%2e/secret').ok,
    false,
  );
  assert.equal(
    resolveProxyTarget('https://patra-fe.vercel.app/api/hls-proxy?slug=bandung-atcs&path=//evil.com/x').ok,
    false,
  );
  assert.equal(
    resolveProxyTarget('https://patra-fe.vercel.app/api/hls-proxy?slug=bandung-atcs&path=').ok,
    false,
  );
});
