"""Unit test untuk AI-Patra/add_hard_negatives.py."""

from __future__ import annotations

import csv
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

import cv2
import numpy as np

from add_hard_negatives import extract_camera_group, import_hard_negatives


def _make_dataset_skeleton(root: Path) -> Path:
    ds = root / "dataset"
    for sp in ("train", "valid", "test"):
        (ds / sp / "images").mkdir(parents=True, exist_ok=True)
        (ds / sp / "labels").mkdir(parents=True, exist_ok=True)
    return ds


def _write_dummy_image(path: Path, width: int = 640, height: int = 360) -> None:
    frame = np.full((height, width, 3), 120, dtype=np.uint8)
    ok = cv2.imwrite(str(path), frame)
    if not ok:
        raise RuntimeError(f"Failed writing test image: {path}")


class TestAddHardNegatives(unittest.TestCase):
    def test_dry_run_then_apply_normal(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ds = _make_dataset_skeleton(root)
            src = root / "inbox"
            src.mkdir()
            archive = root / "archive"
            log_path = root / "curation" / "manual_fp_log.csv"

            _write_dummy_image(src / "shot_01.png", 1280, 720)
            _write_dummy_image(src / "shot_02.jpg", 960, 540)

            fixed_now = datetime(2026, 12, 5, 16, 0, 0)
            dry = import_hard_negatives(
                city="Kota Semarang",
                camera="Bukit Sari #1",
                src_dir=src,
                dataset_dir=ds,
                archive_dir=archive,
                log_path=log_path,
                apply=False,
                now=fixed_now,
            )
            self.assertEqual(dry["status"], "dry_run")
            self.assertEqual(dry["found"], 2)
            self.assertEqual(dry["valid"], 2)
            self.assertEqual(dry["rejected"], 0)
            self.assertEqual(dry["imported"], 0)
            self.assertEqual(list((ds / "train" / "images").iterdir()), [])
            self.assertTrue((src / "shot_01.png").exists())
            self.assertFalse(log_path.exists())

            applied = import_hard_negatives(
                city="Kota Semarang",
                camera="Bukit Sari #1",
                src_dir=src,
                dataset_dir=ds,
                archive_dir=archive,
                log_path=log_path,
                apply=True,
                now=fixed_now,
            )
            self.assertEqual(applied["status"], "applied")
            self.assertEqual(applied["imported"], 2)
            self.assertEqual(len(applied["imported_files"]), 2)

            imgs = sorted((ds / "train" / "images").glob("*.jpg"))
            lbls = sorted((ds / "train" / "labels").glob("*.txt"))
            self.assertEqual(len(imgs), 2)
            self.assertEqual(len(lbls), 2)
            self.assertEqual(
                [p.stem for p in imgs],
                [
                    "kota-semarang__manual_bukit_sari_1_20261205_160000",
                    "kota-semarang__manual_bukit_sari_1_20261205_160001",
                ],
            )
            for lbl in lbls:
                self.assertEqual(lbl.stat().st_size, 0)
                self.assertEqual(lbl.read_text(encoding="utf-8"), "")
            for img in imgs:
                self.assertEqual(extract_camera_group(img.stem), "kota-semarang__manual_bukit_sari_1")

            self.assertEqual(list(src.iterdir()), [])
            self.assertTrue((archive / "shot_01.png").exists())
            self.assertTrue((archive / "shot_02.jpg").exists())
            with log_path.open("r", encoding="utf-8", newline="") as f:
                rows = list(csv.DictReader(f))
            self.assertEqual(len(rows), 2)
            self.assertEqual(rows[0]["width"], "1280")
            self.assertEqual(rows[1]["height"], "540")

    def test_rejects_corrupt_and_low_resolution_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ds = _make_dataset_skeleton(root)
            src = root / "inbox"
            src.mkdir()
            archive = root / "archive"
            log_path = root / "log.csv"

            (src / "corrupt.jpg").write_bytes(b"not-a-valid-jpeg-payload")
            _write_dummy_image(src / "tiny.png", 100, 80)
            _write_dummy_image(src / "good.jpg", 640, 360)

            res = import_hard_negatives(
                city="semarang",
                camera="tugu_muda",
                src_dir=src,
                dataset_dir=ds,
                archive_dir=archive,
                log_path=log_path,
                apply=True,
                now=datetime(2026, 12, 5, 16, 10, 0),
            )
            self.assertEqual(res["found"], 3)
            self.assertEqual(res["valid"], 1)
            self.assertEqual(res["rejected"], 2)
            self.assertEqual(res["imported"], 1)

            rejected_names = {r["file"] for r in res["rejected_files"]}
            self.assertEqual(rejected_names, {"corrupt.jpg", "tiny.png"})
            self.assertEqual(len(list((ds / "train" / "images").iterdir())), 1)
            self.assertEqual(len(list((ds / "train" / "labels").iterdir())), 1)

    def test_blocks_camera_leakage_against_valid_and_test(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ds = _make_dataset_skeleton(root)
            src = root / "inbox"
            src.mkdir()
            _write_dummy_image(src / "fp.jpg", 640, 360)
            _write_dummy_image(ds / "valid" / "images" / "semarang__manual_bukit_sari_20261205_100000.jpg")

            with self.assertRaises(ValueError):
                import_hard_negatives(
                    city="semarang",
                    camera="bukit_sari",
                    src_dir=src,
                    dataset_dir=ds,
                    apply=True,
                )
            self.assertEqual(list((ds / "train" / "images").iterdir()), [])
            self.assertTrue((src / "fp.jpg").exists())

            # Leakage terhadap test/ juga harus ditolak
            (ds / "valid" / "images" / "semarang__manual_bukit_sari_20261205_100000.jpg").unlink()
            _write_dummy_image(ds / "test" / "images" / "semarang__manual_bukit_sari_20261205_110000.jpg")
            with self.assertRaises(ValueError):
                import_hard_negatives(
                    city="semarang",
                    camera="bukit_sari",
                    src_dir=src,
                    dataset_dir=ds,
                    apply=True,
                )
            self.assertEqual(list((ds / "train" / "images").iterdir()), [])

    def test_invalid_slug_and_empty_inbox_edge_cases(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ds = _make_dataset_skeleton(root)
            src = root / "inbox"
            src.mkdir()

            with self.assertRaises(ValueError):
                import_hard_negatives(city="!!!", camera="cam1", src_dir=src, dataset_dir=ds)
            with self.assertRaises(ValueError):
                import_hard_negatives(city="semarang", camera="---", src_dir=src, dataset_dir=ds)

            empty_res = import_hard_negatives(
                city="semarang",
                camera="bukit_sari",
                src_dir=src,
                dataset_dir=ds,
                apply=True,
            )
            self.assertEqual(empty_res["status"], "empty")
            self.assertEqual(empty_res["imported"], 0)
            self.assertEqual(empty_res["found"], 0)


    def test_sidecar_label_keeps_real_pkl_and_rejects_bad_label(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ds = _make_dataset_skeleton(root)
            src = root / "inbox"
            src.mkdir()
            _write_dummy_image(src / "mixed.jpg")
            (src / "mixed.txt").write_text("0 0.5 0.6 0.1 0.2\n", encoding="utf-8")
            _write_dummy_image(src / "badlbl.jpg")
            (src / "badlbl.txt").write_text("1 0.5 0.5 0.1 0.1\n", encoding="utf-8")
            _write_dummy_image(src / "pure_fp.jpg")
            res = import_hard_negatives(
                city="semarang", camera="cam_x", src_dir=src, dataset_dir=ds,
                archive_dir=root / "archive", log_path=root / "log.csv", apply=True,
                now=datetime(2026, 12, 5, 10, 0, 0),
            )
            self.assertEqual(res["imported"], 2)
            self.assertEqual(res["rejected"], 1)
            labels = sorted((ds / "train" / "labels").glob("*.txt"))
            contents = sorted(l.read_text(encoding="utf-8") for l in labels)
            self.assertEqual(contents, ["", "0 0.500000 0.600000 0.100000 0.200000\n"])
            self.assertFalse((src / "mixed.txt").exists())
            self.assertTrue((src / "badlbl.txt").exists())


if __name__ == "__main__":
    unittest.main()
