import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeInferenceDelayMs,
  decideBufferStallRecovery,
  decideHlsErrorRecovery,
  sanitizeStreamTimeoutMs,
} from './cctvPlaybackHelpers';

test('sanitizeStreamTimeoutMs guards invalid or too-small timeout values', () => {
  assert.equal(sanitizeStreamTimeoutMs(8000), 8000);
  assert.equal(sanitizeStreamTimeoutMs(2500), 2500);
  assert.equal(sanitizeStreamTimeoutMs(Number.NaN), 8000);
  assert.equal(sanitizeStreamTimeoutMs(-100), 8000);
  assert.equal(sanitizeStreamTimeoutMs(200), 1000);
});

test('computeInferenceDelayMs adapts cleanly for webgpu, wasm, slow inference, and inactive states', () => {
  assert.equal(computeInferenceDelayMs('webgpu', 120, true), 1000);
  assert.equal(computeInferenceDelayMs('wasm', 400, true), 1500);
  assert.equal(computeInferenceDelayMs('wasm', 1800, true), 2700);
  assert.equal(computeInferenceDelayMs('wasm', 5000, true), 3000);
  assert.equal(computeInferenceDelayMs('wasm', 2200, false), 1000);
  assert.equal(computeInferenceDelayMs(null, null, true), 1500);
});

test('decideBufferStallRecovery progresses nudge -> recover_media -> ignore cap and resets after healthy window', () => {
  const s1 = decideBufferStallRecovery({ nowMs: 1000, lastRecoveryAtMs: 0, recoveryCount: 0 });
  assert.equal(s1.action, 'nudge');
  assert.equal(s1.nextRecoveryCount, 1);

  // Cooldown (< 2000ms) -> ignore
  const tooSoon = decideBufferStallRecovery({
    nowMs: 2200,
    lastRecoveryAtMs: s1.nextLastRecoveryAtMs,
    recoveryCount: s1.nextRecoveryCount,
  });
  assert.equal(tooSoon.action, 'ignore');

  const s2 = decideBufferStallRecovery({
    nowMs: 3500,
    lastRecoveryAtMs: s1.nextLastRecoveryAtMs,
    recoveryCount: s1.nextRecoveryCount,
  });
  assert.equal(s2.action, 'nudge');
  assert.equal(s2.nextRecoveryCount, 2);

  const s3 = decideBufferStallRecovery({
    nowMs: 6000,
    lastRecoveryAtMs: s2.nextLastRecoveryAtMs,
    recoveryCount: s2.nextRecoveryCount,
  });
  assert.equal(s3.action, 'recover_media');
  assert.equal(s3.nextRecoveryCount, 3);

  const s4 = decideBufferStallRecovery({
    nowMs: 8500,
    lastRecoveryAtMs: s3.nextLastRecoveryAtMs,
    recoveryCount: s3.nextRecoveryCount,
  });
  assert.equal(s4.action, 'recover_media');
  assert.equal(s4.nextRecoveryCount, 4);

  // Cap reached -> ignore until resetWindowMs (30_000ms) elapses
  const capped = decideBufferStallRecovery({
    nowMs: 12_000,
    lastRecoveryAtMs: s4.nextLastRecoveryAtMs,
    recoveryCount: s4.nextRecoveryCount,
  });
  assert.equal(capped.action, 'ignore');

  const resetAfterHealthy = decideBufferStallRecovery({
    nowMs: 40_000,
    lastRecoveryAtMs: s4.nextLastRecoveryAtMs,
    recoveryCount: s4.nextRecoveryCount,
  });
  assert.equal(resetAfterHealthy.action, 'nudge');
  assert.equal(resetAfterHealthy.nextRecoveryCount, 1);
});

test('decideHlsErrorRecovery ignores non-fatal 404 live segments and recovers transient fatal errors before failing offline', () => {
  // Non-fatal 404 segmen sliding-window tidak boleh langsung mematikan stream
  assert.equal(
    decideHlsErrorRecovery({
      fatal: false,
      type: 'networkError',
      httpStatus: 404,
      hasPlayed: true,
      networkRecoveryCount: 0,
      mediaRecoveryCount: 0,
    }),
    'ignore',
  );

  // Fatal networkError saat stream sudah berjalan -> reload live edge hingga 2x lalu fail_offline
  assert.equal(
    decideHlsErrorRecovery({
      fatal: true,
      type: 'networkError',
      httpStatus: 404,
      hasPlayed: true,
      networkRecoveryCount: 0,
      mediaRecoveryCount: 0,
    }),
    'reload_live',
  );
  assert.equal(
    decideHlsErrorRecovery({
      fatal: true,
      type: 'networkError',
      httpStatus: 404,
      hasPlayed: true,
      networkRecoveryCount: 2,
      mediaRecoveryCount: 0,
    }),
    'fail_offline',
  );

  // Fatal networkError awal (transcoder start 404) -> 1x reload_source lalu fail_offline; 403 langsung gagal
  assert.equal(
    decideHlsErrorRecovery({
      fatal: true,
      type: 'networkError',
      httpStatus: 404,
      hasPlayed: false,
      networkRecoveryCount: 0,
      mediaRecoveryCount: 0,
    }),
    'reload_source',
  );
  assert.equal(
    decideHlsErrorRecovery({
      fatal: true,
      type: 'networkError',
      httpStatus: 404,
      hasPlayed: false,
      networkRecoveryCount: 1,
      mediaRecoveryCount: 0,
    }),
    'fail_offline',
  );
  assert.equal(
    decideHlsErrorRecovery({
      fatal: true,
      type: 'networkError',
      httpStatus: 403,
      hasPlayed: false,
      networkRecoveryCount: 0,
      mediaRecoveryCount: 0,
    }),
    'fail_offline',
  );
});
