"""Unit tests untuk AI-Patra/relabel_quarantine_v10b.py (normal + edge cases)."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

import cv2
import numpy as np

AI_ROOT = Path(__file__).resolve().parent
if str(AI_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_ROOT))

from cleanup_dataset_v10 import read_yolo_boxes, verify_cleaned_dataset
from relabel_quarantine_v10b import apply_relabel_v10b, revert_relabel_v10b


def make_img(path: Path, color: tuple[int, int, int]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    ok = cv2.imwrite(str(path), np.full((64, 96, 3), color, dtype=np.uint8))
    assert ok


class RelabelQuarantineV10bTests(unittest.TestCase):
    def test_normal_dry_run_apply_verify_idempotent_and_revert(self) -> None:
        """Skenario normal: dry-run aman, apply pos+hard_neg, verify bersih, idempoten, dan revert."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ds = root / "dataset"
            quar = root / "dataset_quarantine"
            cur = root / "curation"
            cur.mkdir(parents=True, exist_ok=True)
            for sp in ("train", "valid", "test"):
                (ds / sp / "images").mkdir(parents=True, exist_ok=True)
                (ds / sp / "labels").mkdir(parents=True, exist_ok=True)

            # Active clean sample with clean stem
            active_stem = "jakarta__501720_cam_20240118_172812"
            make_img(ds / "train" / "images" / f"{active_stem}.jpg", (10, 10, 10))
            (ds / "train" / "labels" / f"{active_stem}.txt").write_text("0 0.5 0.5 0.1 0.1\n", encoding="utf-8")

            # Quarantined positive & hard_negative
            pos_stem = "501917_JKT_DISHUB_JPO-WISMA_20240119005352_jpg.rf.xyz"
            neg_stem = "Kota_Yogyakart_yogy_011_Yogyakarta_20261127_062946"
            make_img(quar / "v10_cleanup" / "mislabeled" / "train" / "images" / f"{pos_stem}.jpg", (20, 30, 40))
            (quar / "v10_cleanup" / "mislabeled" / "train" / "labels").mkdir(parents=True, exist_ok=True)
            old_pos_lbl = "0 0.1 0.1 0.05 0.05\n"
            (quar / "v10_cleanup" / "mislabeled" / "train" / "labels" / f"{pos_stem}.txt").write_text(old_pos_lbl, encoding="utf-8")

            make_img(quar / "v10_cleanup" / "mislabeled" / "valid" / "images" / f"{neg_stem}.jpg", (50, 60, 70))
            (quar / "v10_cleanup" / "mislabeled" / "valid" / "labels").mkdir(parents=True, exist_ok=True)
            old_neg_lbl = "0 0.8 0.4 0.05 0.1\n"
            (quar / "v10_cleanup" / "mislabeled" / "valid" / "labels" / f"{neg_stem}.txt").write_text(old_neg_lbl, encoding="utf-8")

            manifest = {
                "version": "v10b",
                "restore_positive": [
                    {
                        "split": "train",
                        "from_category": "mislabeled",
                        "stem": pos_stem,
                        "ext": ".jpg",
                        "boxes": [[0, 0.77, 0.26, 0.06, 0.14]],
                    }
                ],
                "restore_hard_negative": [
                    {
                        "split": "valid",
                        "from_category": "mislabeled",
                        "stem": neg_stem,
                        "ext": ".jpg",
                        "reason": "becak bukan PKL",
                    }
                ],
            }
            man_p = cur / "relabel.json"
            man_p.write_text(json.dumps(manifest), encoding="utf-8")

            # Dry-run leaves files in quarantine
            apply_relabel_v10b(man_p, ds, quar, cur, write=False)
            self.assertTrue((quar / "v10_cleanup" / "mislabeled" / "train" / "images" / f"{pos_stem}.jpg").exists())

            # Apply
            res = apply_relabel_v10b(man_p, ds, quar, cur, write=True)
            self.assertEqual(res["restored_positive"], 1)
            self.assertEqual(res["restored_hard_negative"], 1)
            self.assertEqual(res["restored_boxes"], 1)

            self.assertFalse((quar / "v10_cleanup" / "mislabeled" / "train" / "images" / f"{pos_stem}.jpg").exists())
            ok, rep = verify_cleaned_dataset(ds)
            self.assertTrue(ok)
            self.assertEqual(rep["total_images"], 3)
            self.assertEqual(rep["per_split"]["valid"]["neg"], 1)

            # Check relabeled box & empty hard_negative file
            new_pos_lbl = ds / "train" / "labels" / "jakarta__501917_jkt_dishub_jpo-wisma_20240119_005352.txt"
            new_neg_lbl = ds / "valid" / "labels" / "yogyakarta__yogy_011_yogyakarta_20261127_062946.txt"
            self.assertEqual(len(read_yolo_boxes(new_pos_lbl)), 1)
            self.assertEqual(new_neg_lbl.read_text(encoding="utf-8"), "")

            # Idempotent re-apply skips already restored without errors
            res2 = apply_relabel_v10b(man_p, ds, quar, cur, write=True)
            self.assertEqual(res2["restored_positive"], 0)
            self.assertEqual(res2["skipped_missing"], 0)

            # Revert restores files & original pre-relabel labels
            reverted = revert_relabel_v10b(ds, quar, cur, version="v10b")
            self.assertEqual(reverted, 2)
            self.assertEqual(
                (quar / "v10_cleanup" / "mislabeled" / "train" / "labels" / f"{pos_stem}.txt").read_text(encoding="utf-8"),
                old_pos_lbl,
            )
            self.assertEqual(
                (quar / "v10_cleanup" / "mislabeled" / "valid" / "labels" / f"{neg_stem}.txt").read_text(encoding="utf-8"),
                old_neg_lbl,
            )

    def test_edge_rejects_invalid_coords_and_test_split(self) -> None:
        """Edge cases: tolak koordinat OOB / box kosong / pemulihan ke test set."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ds, quar, cur = root / "ds", root / "q", root / "c"
            cur.mkdir(parents=True, exist_ok=True)

            bad_oob = {
                "version": "v10b",
                "restore_positive": [
                    {"split": "train", "from_category": "mislabeled", "stem": "a", "ext": ".jpg", "boxes": [[0, 1.2, 0.5, 0.1, 0.1]]}
                ],
            }
            p1 = cur / "oob.json"
            p1.write_text(json.dumps(bad_oob), encoding="utf-8")
            with self.assertRaises(ValueError):
                apply_relabel_v10b(p1, ds, quar, cur, write=False)

            bad_split = {
                "version": "v10b",
                "restore_hard_negative": [
                    {"split": "test", "from_category": "mislabeled", "stem": "b", "ext": ".jpg"}
                ],
            }
            p2 = cur / "split.json"
            p2.write_text(json.dumps(bad_split), encoding="utf-8")
            with self.assertRaises(ValueError):
                apply_relabel_v10b(p2, ds, quar, cur, write=False)


if __name__ == "__main__":
    unittest.main()
