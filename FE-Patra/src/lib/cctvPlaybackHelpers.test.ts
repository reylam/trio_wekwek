import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeInferenceDelayMs,
  computeStreamAttemptTimeoutMs,
  CORS_FIRST_ATTEMPT_TIMEOUT_MS,
  decideBufferStallRecovery,
} from './cctvPlaybackHelpers';

test('computeStreamAttemptTimeoutMs caps CORS first attempt for faster fallback and guards invalid values', () => {
  assert.equal(computeStreamAttemptTimeoutMs(true, 8000), CORS_FIRST_ATTEMPT_TIMEOUT_MS);
  assert.equal(computeStreamAttemptTimeoutMs(false, 8000), 8000);
  assert.equal(computeStreamAttemptTimeoutMs(true, 2500), 2500);
  assert.equal(computeStreamAttemptTimeoutMs(false, Number.NaN), 8000);
  assert.equal(computeStreamAttemptTimeoutMs(false, 200), 1000);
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
