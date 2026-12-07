"""Unit test offline untuk AI-Patra/auto_roi_trotoar.py (0 panggilan HLS/Gemini)."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from auto_roi_trotoar import (
    apply_cached_rois_to_catalog,
    parse_roi_response,
    render_roi_preview,
    should_skip_cached,
    validate_and_normalize_polygon,
)


class TestAutoRoiTrotoar(unittest.TestCase):
    def test_validate_normalizes_1000_scale_and_rejects_bad_geometry(self) -> None:
        # Poligon trotoar kiri valid skala 0..1000 (area ~24%)
        poly, msg = validate_and_normalize_polygon([[0, 400], [400, 400], [300, 1000], [0, 1000]])
        self.assertEqual(msg, "ok")
        self.assertEqual(poly, [[0.0, 0.4], [0.4, 0.4], [0.3, 1.0], [0.0, 1.0]])

        # Poligon malas hampir full-frame (area 96% > 78%) -> ditolak
        full, err_full = validate_and_normalize_polygon([[0.01, 0.01], [0.99, 0.01], [0.99, 0.99], [0.01, 0.99]])
        self.assertIsNone(full)
        self.assertIn("terlalu besar", err_full)

        # Poligon terlalu kecil (< 2.5%) -> ditolak
        tiny, err_tiny = validate_and_normalize_polygon([[0.1, 0.8], [0.15, 0.8], [0.15, 0.9], [0.1, 0.9]])
        self.assertIsNone(tiny)
        self.assertIn("terlalu kecil", err_tiny)

        # Trotoar sempit yang valid (area 4.0% >= 2.5%) -> lolos
        narrow, msg_narrow = validate_and_normalize_polygon([[0.0, 0.6], [0.1, 0.6], [0.1, 1.0], [0.0, 1.0]])
        self.assertEqual(msg_narrow, "ok")
        self.assertIsNotNone(narrow)

        # Poligon hanya di langit/atas (max_y = 0.35 < 0.50) -> ditolak
        sky, err_sky = validate_and_normalize_polygon([[0.0, 0.0], [0.9, 0.0], [0.9, 0.35], [0.0, 0.35]])
        self.assertIsNone(sky)
        self.assertIn("atas/langit", err_sky)

    def test_parse_roi_response_handles_usable_and_unusable(self) -> None:
        ok_raw = """```json
        {"usable": true, "side": "right", "reason": "Trotoar kanan jelas", "roi_polygon": [[600, 450], [1000, 450], [1000, 1000], [700, 1000]]}
        ```"""
        poly, side, _ = parse_roi_response(ok_raw)
        self.assertIsNotNone(poly)
        self.assertEqual(side, "right")
        self.assertEqual(len(poly or []), 4)

        bad_raw = '{"usable": false, "side": "", "reason": "Jalan tol tanpa trotoar", "roi_polygon": null}'
        poly2, _, reason2 = parse_roi_response(bad_raw)
        self.assertIsNone(poly2)
        self.assertIn("tol", reason2.lower())

        # Multi-polygon response (bawah + seberang -> kembalikan list of 2 polygons)
        multi_raw = """{"usable": true, "side": "near_and_opposite", "reason": "2 sisi trotoar",
          "roi_polygons": [
            [[0, 720], [1000, 720], [1000, 1000], [0, 1000]],
            [[100, 350], [900, 350], [900, 480], [100, 480]]
          ]}"""
        poly_multi, side_m, _ = parse_roi_response(multi_raw)
        self.assertEqual(side_m, "near_and_opposite")
        self.assertEqual(len(poly_multi), 2)
        self.assertEqual(poly_multi[0][0], [0.0, 0.72])
        self.assertEqual(poly_multi[1][0], [0.1, 0.35])

    def test_apply_cached_rois_preserves_existing_and_creates_backup(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cat_path = root / "cctv_snapshot.json"
            cache_dir = root / "cache"
            cache_dir.mkdir()
            bkp_path = root / "backup.json"

            manual_roi = [[0.0, 0.5], [0.4, 0.5], [0.4, 1.0], [0.0, 1.0]]
            cat_data = {
                "cameras": [
                    {"id": "cam-manual", "name": "Manual", "roi_polygon": manual_roi},
                    {"id": "cam-new", "name": "Baru", "roi_polygon": None},
                ]
            }
            cat_path.write_text(json.dumps(cat_data), encoding="utf-8")

            auto_roi = [[0.6, 0.45], [1.0, 0.45], [1.0, 1.0], [0.7, 1.0]]
            (cache_dir / "cam-manual.json").write_text(
                json.dumps({"camera_id": "cam-manual", "roi_polygon": auto_roi}), encoding="utf-8"
            )
            (cache_dir / "cam-new.json").write_text(
                json.dumps({"camera_id": "cam-new", "roi_polygon": auto_roi}), encoding="utf-8"
            )

            updated, skipped = apply_cached_rois_to_catalog(cat_path, cache_dir, bkp_path, force=False)
            self.assertEqual((updated, skipped), (1, 1))
            self.assertTrue(bkp_path.exists())

            after = json.loads(cat_path.read_text(encoding="utf-8"))["cameras"]
            self.assertEqual(after[0]["roi_polygon"], manual_roi)  # ROI manual tidak tertimpa!
            self.assertEqual(after[1]["roi_polygon"], auto_roi)

    def test_should_skip_cached_respects_retry_flags(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p_off = Path(tmp) / "off.json"
            p_bad = Path(tmp) / "bad.json"
            p_ok = Path(tmp) / "ok.json"
            p_off.write_text(json.dumps({"status": "offline", "roi_polygon": None}), encoding="utf-8")
            p_bad.write_text(json.dumps({"status": "bad_quality", "roi_polygon": None}), encoding="utf-8")
            p_ok.write_text(json.dumps({"status": "roi_ok", "roi_polygon": [[0, 0.5], [0.5, 0.5], [0.5, 1], [0, 1]]}), encoding="utf-8")

            self.assertTrue(should_skip_cached(p_off))
            self.assertFalse(should_skip_cached(p_off, retry_offline=True))
            self.assertTrue(should_skip_cached(p_bad))
            self.assertFalse(should_skip_cached(p_bad, retry_bad=True))
            self.assertTrue(should_skip_cached(p_ok, retry_offline=True, retry_bad=True))
            self.assertFalse(should_skip_cached(p_ok, force=True))

    def test_render_roi_preview_adds_banner(self) -> None:
        frame = np.full((180, 320, 3), 90, dtype=np.uint8)
        vis = render_roi_preview(frame, [[0.0, 0.5], [0.5, 0.5], [0.4, 1.0], [0.0, 1.0]], "Yogya - Malioboro", "left")
        self.assertEqual(vis.shape, (210, 320, 3))
        vis2 = render_roi_preview(
            frame,
            [
                [[0.0, 0.7], [1.0, 0.7], [1.0, 1.0], [0.0, 1.0]],
                [[0.1, 0.35], [0.9, 0.35], [0.9, 0.48], [0.1, 0.48]],
            ],
            "Yogya - 2 Sisi",
            "near_and_opposite",
        )
        self.assertEqual(vis2.shape, (210, 320, 3))


if __name__ == "__main__":
    unittest.main()
