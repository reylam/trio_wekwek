"""Unit tests untuk AI-Patra/cleanup_dataset_v10.py (normal + edge cases)."""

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

from cleanup_dataset_v10 import (
    apply_cleanup,
    build_clean_stem,
    dedupe_yolo_boxes,
    extract_camera_group,
    read_yolo_boxes,
    revert_cleanup,
    verify_cleaned_dataset,
)


def make_dummy_jpg(path: Path, color: tuple[int, int, int]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img = np.full((64, 96, 3), color, dtype=np.uint8)
    ok = cv2.imwrite(str(path), img)
    assert ok, f"Failed writing {path}"


class CleanupDatasetV10Tests(unittest.TestCase):
    def test_normal_dry_run_apply_verify_and_revert(self) -> None:
        """Skenario normal: dry-run aman, apply bersih + karantina + rename + verify, revert pulih 100%."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ds = root / "dataset"
            quar = root / "dataset_quarantine"
            cur = root / "curation"
            cur.mkdir(parents=True, exist_ok=True)

            # Setup staging dirs at dataset root
            make_dummy_jpg(ds / "dataset_pkl" / "images" / "sample.jpg", (10, 20, 30))

            # Train positive with 1 good box + 1 bad box to delete
            stem_fix = "501733_JKS_DISHUB_JL-RAYA-CASABLANCA-C01_CCTV-03_20240118210956_jpg.rf.abc123"
            make_dummy_jpg(ds / "train" / "images" / f"{stem_fix}.jpg", (100, 120, 140))
            (ds / "train" / "labels").mkdir(parents=True, exist_ok=True)
            lbl_orig = "0 0.177344 0.569531 0.110938 0.179688\n0 0.180469 0.432031 0.142188 0.132812\n"
            (ds / "train" / "labels" / f"{stem_fix}.txt").write_text(lbl_orig, encoding="utf-8")

            # Train mislabeled image to quarantine
            stem_bad = "Kota_Yogyakart_yogy_012_Yogyakarta_CCTV_-_Maliobo_20261126_171830"
            make_dummy_jpg(ds / "train" / "images" / f"{stem_bad}.jpg", (50, 60, 70))
            (ds / "train" / "labels" / f"{stem_bad}.txt").write_text("0 0.371000 0.447000 0.092000 0.222000\n", encoding="utf-8")

            # Valid clean non-timestamp camera + test clean camera (different cam groups -> 0 leakage)
            make_dummy_jpg(ds / "valid" / "images" / "idcctv28_raw.jpg", (80, 90, 100))
            (ds / "valid" / "labels").mkdir(parents=True, exist_ok=True)
            (ds / "valid" / "labels" / "idcctv28_raw.txt").write_text("0 0.452500 0.432500 0.105000 0.215000\n", encoding="utf-8")

            stem_test = "Kota_Jakarta_P_jkt_004_JKP_POLDA_JL_GERBANG_PEMUD_20261126_131808"
            make_dummy_jpg(ds / "test" / "images" / f"{stem_test}.jpg", (20, 30, 40))
            (ds / "test" / "labels").mkdir(parents=True, exist_ok=True)
            (ds / "test" / "labels" / f"{stem_test}.txt").write_text("0 0.232500 0.355500 0.073000 0.095000\n", encoding="utf-8")

            manifest = {
                "version": "v10",
                "delete_boxes": [
                    {
                        "split": "train",
                        "stem": stem_fix,
                        "box": [0, 0.180469, 0.432031, 0.142188, 0.132812],
                        "reason": "atap terpal oranye tanpa gerobak",
                    }
                ],
                "quarantine": [
                    {
                        "category": "mislabeled",
                        "split": "train",
                        "stem": stem_bad,
                        "reason": "bentor bukan gerobak",
                    }
                ],
                "move_staging_dirs": ["dataset_pkl"],
            }
            man_p = cur / "dataset_cleanup_v10.json"
            man_p.write_text(json.dumps(manifest), encoding="utf-8")

            # Dry-run must leave disk unchanged
            apply_cleanup(man_p, ds, quar, cur, write=False)
            self.assertTrue((ds / "train" / "images" / f"{stem_bad}.jpg").exists())
            self.assertTrue((ds / "dataset_pkl").exists())

            # Apply cleanup
            summary = apply_cleanup(man_p, ds, quar, cur, write=True)
            self.assertEqual(summary["deleted_boxes"], 1)
            self.assertEqual(summary["quarantined_images"], 1)
            self.assertEqual(summary["moved_staging_dirs"], 1)

            # Verify quarantined & staging moved & remaining renamed cleanly
            self.assertFalse((ds / "dataset_pkl").exists())
            self.assertTrue((quar / "staging_imports_20261203" / "dataset_pkl").exists())
            self.assertTrue((quar / "v10_cleanup" / "mislabeled" / "train" / "images" / f"{stem_bad}.jpg").exists())

            clean_train = build_clean_stem(stem_fix)
            self.assertTrue(clean_train.startswith("jakarta__501733_"))
            self.assertNotIn(".rf.", clean_train)
            lbl_after = read_yolo_boxes(ds / "train" / "labels" / f"{clean_train}.txt")
            self.assertEqual(len(lbl_after), 1)

            ok, report = verify_cleaned_dataset(ds)
            self.assertTrue(ok)
            self.assertEqual(report["total_images"], 3)
            self.assertEqual(report["leakage"], {"train_valid": [], "train_test": [], "valid_test": []})

            # Revert restores everything 100%
            revert_cleanup(ds, quar, cur, version="v10")
            self.assertTrue((ds / "dataset_pkl").exists())
            self.assertTrue((ds / "train" / "images" / f"{stem_bad}.jpg").exists())
            self.assertTrue((ds / "train" / "images" / f"{stem_fix}.jpg").exists())
            self.assertEqual((ds / "train" / "labels" / f"{stem_fix}.txt").read_text(encoding="utf-8"), lbl_orig)

    def test_edge_non_timestamp_camera_groups_and_collisions(self) -> None:
        """Edge case 1: file non-timestamp tetap terpisah grup kameranya & kolisi nama diselesaikan aman."""
        s1 = build_clean_stem("idcctv22_raw")
        s2 = build_clean_stem("idcctv28_raw")
        self.assertEqual(s1, "jakarta-idcctv22-raw")
        self.assertEqual(s2, "jakarta-idcctv28-raw")
        self.assertNotEqual(extract_camera_group(s1), extract_camera_group(s2))

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ds = root / "dataset"
            quar = root / "dataset_quarantine"
            cur = root / "curation"
            cur.mkdir(parents=True, exist_ok=True)
            for sp in ("train", "valid", "test"):
                (ds / sp / "images").mkdir(parents=True, exist_ok=True)
                (ds / sp / "labels").mkdir(parents=True, exist_ok=True)

            # Two distinct .rf hashes normalizing to exact same clean stem
            f1 = "501720_JKT_DISHUB_JL-CIPAYUNG_20240118172812_jpg.rf.aaa"
            f2 = "501720_JKT_DISHUB_JL-CIPAYUNG_20240118172812_jpg.rf.bbb"
            make_dummy_jpg(ds / "train" / "images" / f"{f1}.jpg", (10, 10, 10))
            make_dummy_jpg(ds / "train" / "images" / f"{f2}.jpg", (20, 20, 20))
            (ds / "train" / "labels" / f"{f1}.txt").write_text("", encoding="utf-8")
            (ds / "train" / "labels" / f"{f2}.txt").write_text("", encoding="utf-8")

            man_p = cur / "empty.json"
            man_p.write_text('{"version":"v10","delete_boxes":[],"quarantine":[],"move_staging_dirs":[]}', encoding="utf-8")
            apply_cleanup(man_p, ds, quar, cur, write=True)

            imgs = sorted(p.stem for p in (ds / "train" / "images").iterdir())
            self.assertEqual(len(imgs), 2)
            self.assertEqual(extract_camera_group(imgs[0]), extract_camera_group(imgs[1]))
            self.assertTrue(imgs[1].endswith("_v2"))

    def test_edge_annotation_normalization_dedup_and_idempotency(self) -> None:
        """Edge case 2: label OOB/poligon dinormalisasi, duplikat box IoU>=0.90 dihapus, & apply idempoten."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ds = root / "dataset"
            quar = root / "dataset_quarantine"
            cur = root / "curation"
            cur.mkdir(parents=True, exist_ok=True)
            for sp in ("train", "valid", "test"):
                (ds / sp / "images").mkdir(parents=True, exist_ok=True)
                (ds / sp / "labels").mkdir(parents=True, exist_ok=True)

            stem = "Kota_Semarang_smg_2798_Jembatan_Mberok_20261127_023531"
            make_dummy_jpg(ds / "train" / "images" / f"{stem}.jpg", (30, 40, 50))
            # Duplicate identical boxes + bad class id 99 (dropped)
            (ds / "train" / "labels" / f"{stem}.txt").write_text(
                "0 0.250500 0.746000 0.211000 0.380000\n"
                "0 0.250600 0.746100 0.211000 0.380000\n"
                "99 0.500000 0.500000 0.100000 0.100000\n",
                encoding="utf-8",
            )

            man_p = cur / "empty.json"
            man_p.write_text('{"version":"v10","delete_boxes":[],"quarantine":[],"move_staging_dirs":[]}', encoding="utf-8")

            res1 = apply_cleanup(man_p, ds, quar, cur, write=True)
            self.assertEqual(res1["deduped_boxes"], 1)

            # Second apply must be idempotent (0 renames, 0 dedups)
            res2 = apply_cleanup(man_p, ds, quar, cur, write=True)
            self.assertEqual(res2["renamed_files"], 0)
            self.assertEqual(res2["deduped_boxes"], 0)

            clean_s = build_clean_stem(stem)
            self.assertEqual(clean_s, "semarang__smg_2798_jembatan_mberok_20261127_023531")
            self.assertEqual(len(read_yolo_boxes(ds / "train" / "labels" / f"{clean_s}.txt")), 1)
            ok, _ = verify_cleaned_dataset(ds)
            self.assertTrue(ok)

    def test_edge_verify_rejects_test_quarantine(self) -> None:
        """Edge case 3: manifest yang mencoba mengkarantina test set ditolak keras."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            man_p = root / "bad.json"
            man_p.write_text(
                '{"version":"v10","quarantine":[{"category":"mislabeled","split":"test","stem":"x","reason":"y"}]}',
                encoding="utf-8",
            )
            with self.assertRaises(ValueError):
                apply_cleanup(man_p, root / "ds", root / "q", root / "c", write=False)


if __name__ == "__main__":
    unittest.main()
