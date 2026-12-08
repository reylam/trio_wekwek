"""Unit test untuk detector ONNX, filter ROI poligon, dan logika hemat tulis DB."""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone

import numpy as np

from db_writer import decide_write_action, generate_report_code, point_in_geo_polygon
from detector import decode_onnx_output, filter_detections_by_roi, letterbox


class TestHfWorker(unittest.TestCase):
    def test_decode_end2end_and_roi_filter(self) -> None:
        # 2 deteksi: satu di bawah (dalam ROI), satu di atas (luar ROI)
        raw = np.zeros((1, 2, 6), dtype=np.float32)
        raw[0, 0] = [100, 400, 200, 560, 0.88, 0]  # bottom-center y ~ 560/640 = 0.875 (dalam ROI)
        raw[0, 1] = [100, 50, 200, 150, 0.91, 0]   # bottom-center y ~ 150/640 = 0.234 (luar ROI)

        dets = decode_onnx_output(raw, orig_w=640, orig_h=640, scale=1.0, pad_left=0, pad_top=0, conf_thresh=0.30)
        self.assertEqual(len(dets), 2)

        roi = [[0.0, 0.5], [1.0, 0.5], [1.0, 1.0], [0.0, 1.0]]
        inside = filter_detections_by_roi(dets, 640, 640, roi)
        self.assertEqual(len(inside), 1)
        self.assertAlmostEqual(inside[0].score, 0.88, places=2)

        # Multi-polygon ROI (2 zona terpisah: bawah + seberang atas -> keduanya harus lolos)
        multi_roi = [
            [[0.0, 0.7], [1.0, 0.7], [1.0, 1.0], [0.0, 1.0]],
            [[0.0, 0.1], [1.0, 0.1], [1.0, 0.35], [0.0, 0.35]],
        ]
        inside_multi = filter_detections_by_roi(dets, 640, 640, multi_roi)
        self.assertEqual(len(inside_multi), 2)

        # Poligon trapesium miring (menguji sisi miring dengan yj < yi)
        trapezoid = [[0.2, 0.5], [0.6, 0.5], [0.8, 0.9], [0.0, 0.9]]
        raw_trap = np.array(
            [
                [
                    [260, 350, 340, 448, 0.85, 0],  # bc=(0.47, 0.70) di dalam trapesium
                    [520, 350, 600, 448, 0.90, 0],  # bc=(0.875, 0.70) di luar sisi kanan miring
                ]
            ],
            dtype=np.float32,
        )
        dets_trap = decode_onnx_output(raw_trap, 640, 640, 1.0, 0, 0, conf_thresh=0.30)
        inside_trap = filter_detections_by_roi(dets_trap, 640, 640, trapezoid)
        self.assertEqual(len(inside_trap), 1)
        self.assertAlmostEqual(inside_trap[0].score, 0.85, places=2)

    def test_decode_ignores_confuser_classes_non_zero(self) -> None:
        # Format end2end: cls 0 lolos, cls 6 (becak) & cls 1 (barrier) dibuang
        raw_e2e = np.array([[[100, 200, 200, 300, 0.82, 0], [300, 200, 400, 300, 0.94, 6]]], dtype=np.float32)
        dets_e2e = decode_onnx_output(raw_e2e, 640, 640, 1.0, 0, 0, conf_thresh=0.30)
        self.assertEqual(len(dets_e2e), 1)
        self.assertEqual(dets_e2e[0].class_id, 0)

        # Format raw [1, 4+7, 12]: anchor 0 = Gerobak (cls 0), anchor 1 = Becak (cls 6 menang atas cls 0)
        raw_head = np.zeros((1, 11, 12), dtype=np.float32)
        raw_head[0, 0:4, 0] = [150, 250, 80, 80]
        raw_head[0, 4, 0] = 0.75
        raw_head[0, 0:4, 1] = [400, 250, 80, 80]
        raw_head[0, 4, 1] = 0.40
        raw_head[0, 10, 1] = 0.90  # cls 6 (becak)
        dets_raw = decode_onnx_output(raw_head, 640, 640, 1.0, 0, 0, conf_thresh=0.30)
        self.assertEqual(len(dets_raw), 1)
        self.assertAlmostEqual(dets_raw[0].score, 0.75, places=2)

    def test_decide_write_action_only_writes_on_new_or_increase(self) -> None:
        now = datetime.now(timezone.utc)
        self.assertEqual(decide_write_action(0, None, None, 30, now), "SKIP_ZERO")
        self.assertEqual(decide_write_action(2, None, None, 30, now), "CREATE")

        # Cooldown pasca penindakan aktif
        recent_action = now - timedelta(seconds=10)
        self.assertEqual(decide_write_action(2, None, recent_action, 30, now), "COOLDOWN_SKIP")

        # Sudah ada laporan aktif hari ini dengan 2 PKL
        active = {"id": "rep-1", "reportCode": "PTR-202611-ABCDE", "detectedCount": 2, "createdAt": now}
        self.assertEqual(decide_write_action(2, active, None, 30, now), "MERGED_NOOP")
        self.assertEqual(decide_write_action(1, active, None, 30, now), "MERGED_NOOP")
        # Jumlah PKL bertambah 2 -> 3 di hari yang sama: baru tulis eskalasi!
        self.assertEqual(decide_write_action(3, active, None, 30, now), "ESCALATE")
        # Laporan aktif dari hari sebelumnya (WIB) dianggap kasus baru -> CREATE
        yesterday_active = {**active, "createdAt": now - timedelta(days=1)}
        self.assertEqual(decide_write_action(1, yesterday_active, None, 30, now), "CREATE")

    def test_letterbox_supports_rectangular_544x960_and_square(self) -> None:
        frame = np.zeros((720, 1280, 3), dtype=np.uint8)
        padded_rect, scale_rect, pad_l, pad_t = letterbox(frame, (544, 960))
        self.assertEqual(padded_rect.shape, (544, 960, 3))
        self.assertAlmostEqual(scale_rect, 0.75, places=4)
        self.assertEqual(pad_l, 0)
        self.assertEqual(pad_t, 2)

        padded_sq, _, _, _ = letterbox(frame, 640)
        self.assertEqual(padded_sq.shape, (640, 640, 3))

    def test_geo_polygon_and_report_code(self) -> None:
        code = generate_report_code()
        self.assertRegex(code, r"^PTR-\d{6}-[A-Z2-9]{5}$")

        zone = [[110.42, -6.99], [110.43, -6.99], [110.43, -6.98], [110.42, -6.98]]
        self.assertTrue(point_in_geo_polygon(-6.985, 110.425, zone))
        self.assertFalse(point_in_geo_polygon(-6.970, 110.425, zone))


if __name__ == "__main__":
    unittest.main()
