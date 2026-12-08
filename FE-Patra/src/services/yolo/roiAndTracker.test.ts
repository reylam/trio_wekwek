import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CameraTracker,
  getRoiBounds,
  isBottomCenterInRoi,
  type RawDetection,
} from './roiAndTracker.ts';

const LEFT_TRAPEZOID: [number, number][] = [
  [0.05, 0.5],
  [0.35, 0.5],
  [0.45, 0.95],
  [0.0, 0.95],
];

const RIGHT_TRAPEZOID: [number, number][] = [
  [0.65, 0.5],
  [0.95, 0.5],
  [1.0, 0.95],
  [0.55, 0.95],
];

function makeDet(cx: number, y2: number, conf = 0.8): RawDetection {
  return {
    className: 'Gerobak/PKL',
    confidence: conf,
    bboxNorm: { x1: cx - 0.04, y1: y2 - 0.12, x2: cx + 0.04, y2 },
  };
}

test('isBottomCenterInRoi dan getRoiBounds mendukung poligon miring, multi-poligon, dan full-frame', () => {
  // Dalam trapesium kiri
  assert.equal(isBottomCenterInRoi(makeDet(0.2, 0.75).bboxNorm, LEFT_TRAPEZOID), true);
  // Di luar sisi kanan miring trapesium kiri (tengah jalan)
  assert.equal(isBottomCenterInRoi(makeDet(0.5, 0.75).bboxNorm, LEFT_TRAPEZOID), false);
  // Multi-poligon: sisi kiri & kanan masuk, tengah jalan tetap ditolak
  const multi = [LEFT_TRAPEZOID, RIGHT_TRAPEZOID];
  assert.equal(isBottomCenterInRoi(makeDet(0.2, 0.75).bboxNorm, multi), true);
  assert.equal(isBottomCenterInRoi(makeDet(0.8, 0.75).bboxNorm, multi), true);
  assert.equal(isBottomCenterInRoi(makeDet(0.5, 0.75).bboxNorm, multi), false);
  // Null / kosong -> full-frame (semua lolos)
  assert.equal(isBottomCenterInRoi(makeDet(0.5, 0.2).bboxNorm, null), true);

  assert.deepEqual(getRoiBounds(multi), { x1: 0, y1: 0.5, x2: 1, y2: 0.95 });
});

test('CameraTracker mengabaikan semua deteksi di luar ROI dan langsung membuang track saat ROI berubah', () => {
  const tracker = new CameraTracker();
  const opts = { violationThresholdSec: 15, occlusionGraceSec: 45, confirmHits: 2, confirmWindow: 3 };

  // 3 frame berturut-turut: 1 di dalam ROI kiri, 1 di tengah jalan (luar ROI)
  const inLeft = makeDet(0.2, 0.8, 0.82);
  const outsideRoad = makeDet(0.5, 0.8, 0.95);

  let step = tracker.update([inLeft, outsideRoad], LEFT_TRAPEZOID, { ...opts, nowMs: 1000 });
  step = tracker.update([inLeft, outsideRoad], LEFT_TRAPEZOID, { ...opts, nowMs: 2000 });
  assert.equal(step.tracks.length, 1);
  assert.equal(step.inRoiCount, 1);
  assert.equal(step.tracks[0]?.inRoi, true);
  assert.ok((step.tracks[0]?.bboxNorm.x2 ?? 1) < 0.3);

  // Oklusi sementara (0 deteksi) selama masih dalam ROI: track dipertahankan oleh grace period
  step = tracker.update([], LEFT_TRAPEZOID, { ...opts, nowMs: 5000 });
  assert.equal(step.tracks.length, 1);

  // Petugas mengubah ROI ke sisi kanan saja -> track lama di sisi kiri langsung dibuang
  step = tracker.update([], RIGHT_TRAPEZOID, { ...opts, nowMs: 6000 });
  assert.equal(step.tracks.length, 0);
  assert.equal(step.inRoiCount, 0);
});
