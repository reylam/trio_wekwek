export const CORS_FIRST_ATTEMPT_TIMEOUT_MS = 3800;

/**
 * Menghitung batas waktu percobaan koneksi stream HLS.
 * Percobaan pertama dengan CORS diberi timeout lebih singkat (~3,8 detik) agar
 * fallback ke non-CORS berjalan cepat saat server Pemda lambat merespons header CORS.
 */
export function computeStreamAttemptTimeoutMs(
  withCors: boolean,
  baseTimeoutMs: number,
): number {
  const safeBase =
    Number.isFinite(baseTimeoutMs) && baseTimeoutMs > 0
      ? Math.max(1000, Math.round(baseTimeoutMs))
      : 8000;
  return withCors ? Math.min(safeBase, CORS_FIRST_ATTEMPT_TIMEOUT_MS) : safeBase;
}

/**
 * Menghitung jeda antar-inferensi agar inferensi WASM tidak menumpuk
 * dan tidak membebani dekoder video di perangkat tanpa WebGPU.
 */
export function computeInferenceDelayMs(
  backend: 'webgpu' | 'wasm' | null,
  lastInferenceMs: number | null,
  isActive: boolean,
): number {
  if (!isActive) return 1000;
  if (backend === 'webgpu') return 1000;

  const adaptive =
    typeof lastInferenceMs === 'number' &&
    Number.isFinite(lastInferenceMs) &&
    lastInferenceMs > 0
      ? Math.round(lastInferenceMs * 1.5)
      : 1500;
  return Math.min(3000, Math.max(1500, adaptive));
}

export type BufferStallRecoveryAction = 'ignore' | 'nudge' | 'recover_media';

export interface BufferStallRecoveryDecision {
  action: BufferStallRecoveryAction;
  nextRecoveryCount: number;
  nextLastRecoveryAtMs: number;
}

/**
 * Menentukan aksi pemulihan ringan saat `Hls.ErrorDetails.BUFFER_STALLED_ERROR` terjadi,
 * dengan cooldown dan batas percobaan agar tidak memicu loop pemulihan berulang.
 */
export function decideBufferStallRecovery(opts: {
  nowMs: number;
  lastRecoveryAtMs: number;
  recoveryCount: number;
  maxRecoveries?: number;
  cooldownMs?: number;
  resetWindowMs?: number;
}): BufferStallRecoveryDecision {
  const maxRecoveries = opts.maxRecoveries ?? 4;
  const cooldownMs = opts.cooldownMs ?? 2000;
  const resetWindowMs = opts.resetWindowMs ?? 30_000;

  const effectiveCount =
    opts.lastRecoveryAtMs > 0 && opts.nowMs - opts.lastRecoveryAtMs >= resetWindowMs
      ? 0
      : Math.max(0, opts.recoveryCount);

  if (opts.lastRecoveryAtMs > 0 && opts.nowMs - opts.lastRecoveryAtMs < cooldownMs) {
    return {
      action: 'ignore',
      nextRecoveryCount: effectiveCount,
      nextLastRecoveryAtMs: opts.lastRecoveryAtMs,
    };
  }

  if (effectiveCount >= maxRecoveries) {
    return {
      action: 'ignore',
      nextRecoveryCount: effectiveCount,
      nextLastRecoveryAtMs: opts.lastRecoveryAtMs,
    };
  }

  return {
    action: effectiveCount < 2 ? 'nudge' : 'recover_media',
    nextRecoveryCount: effectiveCount + 1,
    nextLastRecoveryAtMs: opts.nowMs,
  };
}
