"""Unit test offline untuk AI-Patra/backfill_confusers_gemini.py (0 panggilan Gemini)."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import numpy as np

from backfill_confusers_gemini import (
    apply_backfill_to_label,
    filter_confusers_against_pkl,
    parse_confuser_response,
    render_backfill_preview,
    revert_backfill,
)


class TestBackfillConfusers(unittest.TestCase):
    def test_parse_confuser_response_ignores_gerobak_and_maps_all_six_confusers(self) -> None:
        raw = """```json
        {
          "detections": [
            {"label": "Gerobak", "confidence": 0.99, "box_2d": [500, 500, 700, 700]},
            {"label": "water barrier", "confidence": 0.85, "box_2d": [600, 100, 720, 220]},
            {"label": "street_furniture", "confidence": 0.78, "box_2d": [500, 250, 620, 320]},
            {"label": "motor", "confidence": 0.88, "box_2d": [400, 350, 550, 450]},
            {"label": "light_glare/road_reflection", "confidence": 0.72, "box_2d": [700, 400, 820, 520]},
            {"label": "rambu lalu lintas", "confidence": 0.81, "box_2d": [200, 700, 450, 780]},
            {"label": "bentor", "confidence": 0.91, "box_2d": [480, 780, 680, 920]},
            {"label": "becak", "confidence": 0.30, "box_2d": [100, 100, 200, 200]}
          ]
        }
        ```"""
        dets = parse_confuser_response(raw, min_conf=0.50)
        self.assertEqual([d.class_id for d in dets], [1, 2, 3, 4, 5, 6])

    def test_filter_drops_confuser_overlapping_locked_pkl(self) -> None:
        pkl_boxes = [(0.50, 0.50, 0.20, 0.20)]
        confusers = [
            # Hampir menimpa persis box Gerobak -> harus ditolak (IoU ~0.81 >= 0.35)
            {"class_id": 6, "class_name": "becak", "confidence": 0.92, "cx": 0.51, "cy": 0.50, "w": 0.20, "h": 0.20},
            # Di sisi lain jalan (IoU = 0) -> lolos
            {"class_id": 1, "class_name": "traffic_barrier", "confidence": 0.84, "cx": 0.15, "cy": 0.70, "w": 0.12, "h": 0.10},
        ]
        kept, dropped = filter_confusers_against_pkl(confusers, pkl_boxes, max_pkl_iou=0.35, min_conf=0.50)
        self.assertEqual(dropped, 1)
        self.assertEqual(len(kept), 1)
        self.assertEqual(kept[0]["class_id"], 1)

    def test_apply_is_idempotent_locks_pkl_and_reverts_cleanly(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ds = root / "dataset"
            for sp in ("train", "valid", "test"):
                (ds / sp / "images").mkdir(parents=True)
                (ds / sp / "labels").mkdir(parents=True)
            backup = root / "backup"

            lbl = ds / "train" / "labels" / "cam_01.txt"
            original_content = "0 0.500000 0.500000 0.200000 0.200000\n"
            lbl.write_text(original_content, encoding="utf-8")

            confusers = [
                {"class_id": 6, "class_name": "becak", "confidence": 0.90, "cx": 0.50, "cy": 0.50, "w": 0.20, "h": 0.20},
                {"class_id": 5, "class_name": "roadside_pole_box", "confidence": 0.82, "cx": 0.85, "cy": 0.40, "w": 0.06, "h": 0.22},
            ]

            n_pkl, n_conf, n_drop = apply_backfill_to_label(lbl, backup / "train" / "cam_01.txt", confusers)
            self.assertEqual((n_pkl, n_conf, n_drop), (1, 1, 1))
            lines1 = lbl.read_text(encoding="utf-8").splitlines()
            self.assertEqual(len(lines1), 2)
            self.assertEqual(lines1[0], original_content.strip())
            self.assertTrue(lines1[1].startswith("5 "))

            # Jalankan ulang (re-run): backup asli tetap utuh & jumlah baris tidak mengganda
            n_pkl2, n_conf2, n_drop2 = apply_backfill_to_label(lbl, backup / "train" / "cam_01.txt", confusers)
            self.assertEqual((n_pkl2, n_conf2, n_drop2), (1, 1, 1))
            self.assertEqual(lbl.read_text(encoding="utf-8").splitlines(), lines1)
            self.assertEqual((backup / "train" / "cam_01.txt").read_text(encoding="utf-8"), original_content)

            # Revert mengembalikan label asli dan menyinkronkan data.yaml ke nc: 1
            restored = revert_backfill(ds, backup)
            self.assertEqual(restored, 1)
            self.assertEqual(lbl.read_text(encoding="utf-8"), original_content)
            self.assertIn("nc: 1", (ds / "data.yaml").read_text(encoding="utf-8"))

    def test_render_backfill_preview_adds_banner(self) -> None:
        frame = np.full((180, 320, 3), 100, dtype=np.uint8)
        vis = render_backfill_preview(
            frame,
            [(0.5, 0.5, 0.2, 0.2)],
            [{"class_id": 6, "class_name": "becak", "confidence": 0.88, "cx": 0.2, "cy": 0.6, "w": 0.15, "h": 0.2}],
            "sample_cam",
        )
        self.assertEqual(vis.shape, (210, 320, 3))


if __name__ == "__main__":
    unittest.main()
