"""Unit test untuk filter kualitas CCTV dan konversi label Gemini -> YOLO."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path

import cv2
import numpy as np

from capture_roi_loop import apply_roi_to_frame, load_cameras, parse_manual_roi, select_round_cameras
from config import parse_target_classes, resolve_external_work_dir
from gemini_labeler import SYSTEM_PROMPT, box2d_to_yolo, parse_gemini_response
from gemini_rate import DailyQuotaReachedError, acquire_slot, configure_state_dir, model_quota, record_actual_tokens
from label_with_gemini import build_roboflow_coco, export_labeled_record
from monitor_cctv import ensure_output_dirs
from quality_filter import assess_frame_quality


class TestCctvHarvester(unittest.TestCase):
    def test_quality_filter_rejects_dark_and_low_res(self) -> None:
        dark = np.zeros((480, 640, 3), dtype=np.uint8)
        res_dark = assess_frame_quality(dark)
        self.assertFalse(res_dark.is_good)
        self.assertEqual(res_dark.category, "dark_or_blank")

        tiny = np.random.default_rng(42).integers(0, 255, (180, 320, 3), dtype=np.uint8)
        res_tiny = assess_frame_quality(tiny)
        self.assertFalse(res_tiny.is_good)
        self.assertEqual(res_tiny.category, "low_res")

    def test_quality_filter_accepts_sharp_frame(self) -> None:
        rng = np.random.default_rng(7)
        sharp = rng.integers(40, 215, (720, 1280, 3), dtype=np.uint8)
        res = assess_frame_quality(sharp)
        self.assertTrue(res.is_good)
        self.assertEqual(res.category, "good")

    def test_box2d_to_yolo_conversion(self) -> None:
        conv = box2d_to_yolo([200, 100, 600, 500])
        self.assertIsNotNone(conv)
        cx, cy, w, h, clamped = conv  # type: ignore[misc]
        self.assertAlmostEqual(cx, 0.3, places=4)
        self.assertAlmostEqual(cy, 0.4, places=4)
        self.assertAlmostEqual(w, 0.4, places=4)
        self.assertAlmostEqual(h, 0.4, places=4)
        self.assertEqual(clamped, [200, 100, 600, 500])

        # Box terbalik atau terlalu kecil harus ditolak
        self.assertIsNone(box2d_to_yolo([600, 100, 200, 500]))
        self.assertIsNone(box2d_to_yolo([100, 100, 102, 102]))

    def test_parse_gemini_response_with_fence_and_aliases(self) -> None:
        raw = """```json
        {
          "camera_quality": "good",
          "quality_reason": "Jalan dan trotoar tampak jelas",
          "scene_summary": "Terlihat gerobak, becak, barrier, motor, rambu, dan silau lampu",
          "has_pkl": true,
          "detections": [
            {"label": "Gerobak", "confidence": 0.91, "box_2d": [500, 200, 750, 400], "note": "gerobak bakso"},
            {"label": "traffic_barrier", "confidence": 0.86, "box_2d": [550, 420, 700, 560], "note": "water barrier"},
            {"label": "street_furniture", "confidence": 0.81, "box_2d": [520, 580, 680, 680], "note": "tong sampah"},
            {"label": "Sepeda-motor", "confidence": 0.92, "box_2d": [320, 120, 520, 320], "note": "motor pinggir jalan"},
            {"label": "light_glare/road_reflection", "confidence": 0.78, "box_2d": [650, 100, 820, 250], "note": "silau aspal"},
            {"label": "roadside_pole_box", "confidence": 0.84, "box_2d": [200, 750, 520, 830], "note": "tiang rambu"},
            {"label": "becak", "confidence": 0.89, "box_2d": [480, 680, 720, 850], "note": "becak jogja"},
            {"label": "Mobil", "confidence": 0.95, "box_2d": [300, 100, 500, 300], "note": "harus diabaikan"},
            {"label": "Gerobak sampah", "confidence": 0.90, "box_2d": [400, 400, 550, 550], "note": "harus diabaikan"},
            {"label": "Gerobak", "confidence": 0.20, "box_2d": [100, 100, 200, 200], "note": "conf rendah"}
          ]
        }
        ```"""
        parsed = parse_gemini_response(raw, model_used="gemini-3.5-flash-lite", min_conf=0.45)
        self.assertEqual(parsed.camera_quality, "good")
        self.assertTrue(parsed.has_pkl)
        # Default: kelas 3 (motorcycle_rider) diabaikan agar tidak memicu label noise pada jalan ramai
        self.assertEqual([d.class_id for d in parsed.detections], [0, 1, 2, 4, 5, 6])
        self.assertTrue(parsed.detections[0].to_yolo_line().startswith("0 0.300000 0.625000"))

        # Bila ignore_class_ids dikosongkan eksplisit, pemetaan ID 0..6 tetap utuh
        parsed_all = parse_gemini_response(
            raw,
            model_used="gemini-3.5-flash-lite",
            min_conf=0.45,
            ignore_class_ids=frozenset(),
        )
        self.assertEqual([d.class_id for d in parsed_all.detections], [0, 1, 2, 3, 4, 5, 6])

        # Frame hanya berisi motorcycle_rider / motor -> tidak ada deteksi dan has_pkl False
        motor_only_raw = """{"camera_quality":"good","quality_reason":"ok","scene_summary":"motor saja","has_pkl":false,"detections":[{"label":"motorcycle_rider","confidence":0.95,"box_2d":[300,300,600,600]},{"label":"motor","confidence":0.9,"box_2d":[100,100,300,300]}]}"""
        parsed_motor = parse_gemini_response(motor_only_raw, model_used="gemini-3.5-flash-lite", min_conf=0.45)
        self.assertEqual(parsed_motor.detections, [])
        self.assertFalse(parsed_motor.has_pkl)

        # Mode single_class: HANYA kelas 0 (Gerobak) yang lolos; confuser 1..6 TIDAK boleh jadi kelas 0
        parsed_single = parse_gemini_response(raw, model_used="gemini-3.5-flash-lite", min_conf=0.45, single_class=True)
        self.assertEqual(len(parsed_single.detections), 1)
        self.assertEqual(parsed_single.detections[0].class_id, 0)

        # Frame hanya berisi confuser (becak + barrier, 0 Gerobak) -> has_pkl harus False
        conf_only_raw = """{"camera_quality":"good","quality_reason":"ok","scene_summary":"becak saja","has_pkl":true,"detections":[{"label":"becak","confidence":0.9,"box_2d":[400,400,700,700]}]}"""
        parsed_conf = parse_gemini_response(conf_only_raw, model_used="gemini-3.5-flash-lite", min_conf=0.45)
        self.assertFalse(parsed_conf.has_pkl)
        self.assertEqual([d.class_id for d in parsed_conf.detections], [6])

    def test_roi_crop_and_roboflow_coco_export(self) -> None:
        frame = np.zeros((720, 1280, 3), dtype=np.uint8)
        roi = parse_manual_roi("0.1,0.5,0.9,1.0")
        cropped, info = apply_roi_to_frame(frame, roi, mode="crop", margin_ratio=0.0)
        self.assertTrue(info["applied"])
        self.assertEqual(cropped.shape[0], 360)
        self.assertEqual(cropped.shape[1], 1024)

        coco = build_roboflow_coco(
            [
                {
                    "file_name": "sample.jpg",
                    "width": 1000,
                    "height": 500,
                    "detections": [
                        {"class_id": 0, "cx": 0.5, "cy": 0.5, "w": 0.2, "h": 0.4}
                    ],
                }
            ],
            single_class=False,
        )
        self.assertEqual(len(coco["categories"]), 7)
        self.assertEqual(len(coco["images"]), 1)
        self.assertEqual(coco["annotations"][0]["bbox"], [400.0, 150.0, 200.0, 200.0])

    def test_select_round_cameras_rotates_and_skips_bad(self) -> None:
        cams = [{"id": f"cam-{i}"} for i in range(1, 6)]

        b1, cur1 = select_round_cameras(cams, max_cameras=2, start_cursor=0)
        self.assertEqual([c["id"] for c in b1], ["cam-1", "cam-2"])
        self.assertEqual(cur1, 2)

        b2, cur2 = select_round_cameras(cams, max_cameras=2, start_cursor=cur1)
        self.assertEqual([c["id"] for c in b2], ["cam-3", "cam-4"])
        self.assertEqual(cur2, 4)

        b3, cur3 = select_round_cameras(cams, max_cameras=2, start_cursor=cur2)
        self.assertEqual([c["id"] for c in b3], ["cam-5", "cam-1"])
        self.assertEqual(cur3, 1)

        # Skip known bad cameras
        b_skip, cur_skip = select_round_cameras(
            cams, max_cameras=2, start_cursor=0, skip_ids={"cam-2"}
        )
        self.assertEqual([c["id"] for c in b_skip], ["cam-1", "cam-3"])
        self.assertEqual(cur_skip, 2)

        # Edge cases: empty list, max_cameras <= 0, all skipped, rotate=False
        self.assertEqual(select_round_cameras([], max_cameras=5), ([], 0))
        self.assertEqual(select_round_cameras(cams, max_cameras=0), ([], 0))
        self.assertEqual(
            select_round_cameras(cams, max_cameras=2, skip_ids={f"cam-{i}" for i in range(1, 6)}),
            ([], 0),
        )
        no_rot, cur_no_rot = select_round_cameras(cams, max_cameras=2, start_cursor=3, rotate=False)
        self.assertEqual([c["id"] for c in no_rot], ["cam-1", "cam-2"])
        self.assertEqual(cur_no_rot, 0)

    def test_export_labeled_record_pkl_only_and_edge_cases(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            out_dir = root / "dataset_pkl"
            neg_dir = root / "dataset_negatif_bersih"
            frame = np.full((120, 200, 3), 128, dtype=np.uint8)
            img_path = root / "cam_pkl.jpg"
            cv2.imwrite(str(img_path), frame)

            pkl_record = {
                "camera_quality": "good",
                "detections": [
                    {
                        "class_id": 0,
                        "class_name": "Gerobak",
                        "confidence": 0.92,
                        "cx": 0.5,
                        "cy": 0.5,
                        "w": 0.3,
                        "h": 0.4,
                    },
                    {
                        "class_id": 6,
                        "class_name": "becak",
                        "confidence": 0.85,
                        "cx": 0.2,
                        "cy": 0.6,
                        "w": 0.15,
                        "h": 0.2,
                    },
                ],
            }

            # Normal case: PKL detected -> image, label, preview saved to dataset_pkl
            res1 = export_labeled_record(
                img_path,
                frame,
                pkl_record,
                out_dir,
                neg_dir=neg_dir,
                include_empty=True,
                overwrite_preview=True,
            )
            self.assertEqual(res1, "pkl")
            self.assertTrue((out_dir / "images" / "cam_pkl.jpg").exists())
            self.assertTrue((out_dir / "labels" / "cam_pkl.txt").exists())
            prev_path = out_dir / "previews" / "cam_pkl.jpg"
            self.assertTrue(prev_path.exists())
            vis = cv2.imread(str(prev_path))
            self.assertIsNotNone(vis)
            self.assertEqual(vis.shape[0], 150)  # 120px frame + 30px status banner

            # Idempotent re-run & missing preview recovery on resume
            prev_path.unlink()
            res2 = export_labeled_record(
                img_path,
                frame,
                pkl_record,
                out_dir,
                neg_dir=neg_dir,
                overwrite_preview=False,
            )
            self.assertEqual(res2, "pkl")
            self.assertTrue(prev_path.exists())
            self.assertEqual(len(list((out_dir / "images").iterdir())), 1)

            # Edge case 1: 0-PKL good frame must NEVER enter dataset_pkl/previews
            empty_path = root / "cam_empty.jpg"
            cv2.imwrite(str(empty_path), frame)
            empty_record = {"camera_quality": "good", "detections": []}
            self.assertEqual(
                export_labeled_record(empty_path, frame, empty_record, out_dir, neg_dir=neg_dir, include_empty=False),
                "empty",
            )
            self.assertFalse((out_dir / "previews" / "cam_empty.jpg").exists())
            self.assertFalse((neg_dir / "images" / "cam_empty.jpg").exists())

            self.assertEqual(
                export_labeled_record(empty_path, frame, empty_record, out_dir, neg_dir=neg_dir, include_empty=True),
                "empty",
            )
            self.assertFalse((out_dir / "images" / "cam_empty.jpg").exists())
            self.assertFalse((out_dir / "previews" / "cam_empty.jpg").exists())
            self.assertTrue((neg_dir / "images" / "cam_empty.jpg").exists())
            self.assertTrue((neg_dir / "labels" / "cam_empty.txt").exists())

            # Edge case 1b: confuser-only frame (0 PKL, ada becak) masuk ke neg_dir + preview, BUKAN dataset_pkl
            conf_path = root / "cam_becak_only.jpg"
            cv2.imwrite(str(conf_path), frame)
            conf_record = {
                "camera_quality": "good",
                "detections": [
                    {"class_id": 6, "class_name": "becak", "confidence": 0.88, "cx": 0.5, "cy": 0.5, "w": 0.2, "h": 0.2}
                ],
            }
            self.assertEqual(
                export_labeled_record(conf_path, frame, conf_record, out_dir, neg_dir=neg_dir, include_empty=True),
                "empty",
            )
            self.assertFalse((out_dir / "images" / "cam_becak_only.jpg").exists())
            self.assertTrue((neg_dir / "images" / "cam_becak_only.jpg").exists())
            self.assertTrue((neg_dir / "labels" / "cam_becak_only.txt").read_text(encoding="utf-8").startswith("6 "))
            self.assertTrue((neg_dir / "previews" / "cam_becak_only.jpg").exists())

            # Edge case 1c: --target-classes becak hanya menyimpan frame yang ada becak (walau include_empty=False)
            self.assertEqual(parse_target_classes("becak,0"), {0, 6})
            with self.assertRaises(ValueError):
                parse_target_classes("pesawat_terbang")

            t_neg = root / "target_neg"
            motor_path = root / "cam_motor_only.jpg"
            cv2.imwrite(str(motor_path), frame)
            motor_rec = {
                "camera_quality": "good",
                "detections": [
                    {"class_id": 3, "class_name": "motorcycle_rider", "confidence": 0.9, "cx": 0.5, "cy": 0.5, "w": 0.2, "h": 0.2}
                ],
            }
            # Tidak ada becak -> tidak disimpan
            self.assertEqual(
                export_labeled_record(motor_path, frame, motor_rec, out_dir, neg_dir=t_neg, include_empty=False, target_class_ids={6}),
                "empty",
            )
            self.assertFalse((t_neg / "images" / "cam_motor_only.jpg").exists())
            # Ada becak -> otomatis disimpan lengkap dengan preview meski include_empty=False
            self.assertEqual(
                export_labeled_record(conf_path, frame, conf_record, out_dir, neg_dir=t_neg, include_empty=False, target_class_ids={6}),
                "target",
            )
            self.assertTrue((t_neg / "images" / "cam_becak_only.jpg").exists())
            self.assertTrue((t_neg / "previews" / "cam_becak_only.jpg").exists())

            # Edge case 2: bad quality frame writes nothing anywhere
            bad_path = root / "cam_bad.jpg"
            cv2.imwrite(str(bad_path), frame)
            bad_record = {"camera_quality": "bad", "detections": pkl_record["detections"]}
            self.assertEqual(
                export_labeled_record(bad_path, frame, bad_record, out_dir, neg_dir=neg_dir, include_empty=True),
                "bad",
            )
            self.assertFalse((out_dir / "images" / "cam_bad.jpg").exists())
            self.assertFalse((out_dir / "previews" / "cam_bad.jpg").exists())
            self.assertFalse((neg_dir / "images" / "cam_bad.jpg").exists())

    def test_monitor_output_dir_only_creates_dataset_pkl(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            out_dir = root / "output"
            state_dir = root / ".state"
            dirs = ensure_output_dirs(out_dir, single_class=False, state_dir=state_dir)

            self.assertEqual([p.name for p in out_dir.iterdir()], ["dataset_pkl"])
            self.assertTrue((dirs["dataset_pkl"] / "images").is_dir())
            self.assertTrue((dirs["dataset_pkl"] / "labels").is_dir())
            self.assertTrue((dirs["dataset_pkl"] / "previews").is_dir())
            self.assertTrue((dirs["dataset_pkl"] / "data.yaml").is_file())
            self.assertTrue(state_dir.is_dir())

    def test_load_cameras_excludes_jakarta_by_default_and_spreads_cities(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cat = Path(tmp) / "catalog.json"
            cat.write_text(
                json.dumps(
                    {
                        "cameras": [
                            {"id": "jkt-1", "city": "Kota Jakarta Pusat", "stream_type": "hls", "stream_url": "http://a.m3u8"},
                            {"id": "smg-1", "city": "Kota Semarang", "stream_type": "hls", "stream_url": "http://b.m3u8"},
                            {"id": "jog-1", "city": "Kota Yogyakarta", "stream_type": "hls", "stream_url": "http://c.m3u8"},
                        ]
                    }
                ),
                encoding="utf-8",
            )
            # Default: Jakarta dilewati, Yogyakarta prioritas teratas
            cams = load_cameras(cat, "")
            self.assertEqual([c["id"] for c in cams], ["jog-1", "smg-1"])
            # Jika user eksplisit minta --city Jakarta, tetap dilayani
            jkt = load_cameras(cat, "Jakarta")
            self.assertEqual([c["id"] for c in jkt], ["jkt-1"])
            # Multi-kota koma-terpisah
            multi = load_cameras(cat, "Semarang, Yogyakarta")
            self.assertEqual([c["id"] for c in multi], ["jog-1", "smg-1"])

    def test_gemini_rate_enforces_per_model_rpm_tpm_rpd(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            state_dir = Path(tmp) / ".state"
            configure_state_dir(state_dir)
            old_rpm = os.environ.get("GEMINI_MAX_RPM")
            old_rpd = os.environ.get("GEMINI_MAX_RPD")
            try:
                os.environ["GEMINI_MAX_RPM"] = "12"
                os.environ["GEMINI_MAX_RPD"] = "2"
                # 3.8-flash harus dikunci maks 3 RPM walau GEMINI_MAX_RPM=12
                self.assertEqual(model_quota("gemini-3.8-flash")["rpm"], 3)
                # 3.5-flash-lite dikunci plafon aman 10 RPM (hard limit 15)
                self.assertEqual(model_quota("gemini-3.5-flash-lite")["rpm"], 10)
                # RPD cap 2: request ke-1 sukses, token aktual tercatat; set RPD=1 untuk cek blok harian
                os.environ["GEMINI_MAX_RPD"] = "1"
                _, ev_ts = acquire_slot("gemini-3.5-flash-lite", est_tokens=3000)
                record_actual_tokens(ev_ts, "gemini-3.5-flash-lite", 2450)
                with self.assertRaises(DailyQuotaReachedError):
                    acquire_slot("gemini-3.5-flash-lite", est_tokens=3000)
                # Model fallback (3.1-flash-lite) punya kuota harian sendiri & tetap bisa jalan
                _, ev_ts2 = acquire_slot("gemini-3.1-flash-lite", est_tokens=3000)
                self.assertGreater(ev_ts2, 0)
            finally:
                if old_rpm is None:
                    os.environ.pop("GEMINI_MAX_RPM", None)
                else:
                    os.environ["GEMINI_MAX_RPM"] = old_rpm
                if old_rpd is None:
                    os.environ.pop("GEMINI_MAX_RPD", None)
                else:
                    os.environ["GEMINI_MAX_RPD"] = old_rpd

    def test_external_work_dir_loads_isolated_dotenv(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ext = Path(tmp) / "patra-harvest-temen"
            ext.mkdir()
            (ext / ".env").write_text("GEMINI_API_KEY=TEST_FRIEND_KEY_123\n", encoding="utf-8")
            old_key = os.environ.get("GEMINI_API_KEY")
            try:
                os.environ["GEMINI_API_KEY"] = "REPO_KEY"
                resolved = resolve_external_work_dir(ext)
                self.assertEqual(resolved, ext.resolve())
                self.assertEqual(os.environ.get("GEMINI_API_KEY"), "TEST_FRIEND_KEY_123")
            finally:
                if old_key is None:
                    os.environ.pop("GEMINI_API_KEY", None)
                else:
                    os.environ["GEMINI_API_KEY"] = old_key

    def test_system_prompt_excludes_known_fp_classes(self) -> None:
        prompt_lower = SYSTEM_PROMPT.lower()
        self.assertNotIn("motorcycle_rider", prompt_lower)
        for kw in (
            "traffic_barrier",
            "street_furniture",
            "light_glare",
            "roadside_pole_box",
            "becak",
            "bentor",
            "sepeda motor",
            "pickup",
            "viar",
            "gerobak sampah",
            "water barrier",
            "pertamini",
            "1 box = 1 gerobak",
            "blok privasi",
        ):
            self.assertIn(kw, prompt_lower, f"Keyword larangan/aturan hilang dari SYSTEM_PROMPT: {kw}")
        for field in ("camera_quality", "has_pkl", "detections", "box_2d"):
            self.assertIn(field, SYSTEM_PROMPT, f"Field JSON wajib hilang dari SYSTEM_PROMPT: {field}")

    def test_screenshot_brutal_decode_and_save(self) -> None:
        from screenshot_brutal import decode_multiclass_onnx, ensure_brutal_dirs, save_sample

        # Simulasi output raw [1, 11, 3] (4 bbox + 7 kelas): 1 Gerobak (cls 0), 1 becak (cls 6), 1 noise low-conf
        raw = np.zeros((1, 11, 3), dtype=np.float32)
        raw[0, 0:4, 0] = [480.0, 272.0, 120.0, 100.0]
        raw[0, 4 + 0, 0] = 0.82
        raw[0, 0:4, 1] = [200.0, 200.0, 80.0, 90.0]
        raw[0, 4 + 6, 1] = 0.65
        raw[0, 0:4, 2] = [100.0, 100.0, 50.0, 50.0]
        raw[0, 4 + 0, 2] = 0.12

        dets = decode_multiclass_onnx(raw, orig_w=960, orig_h=544, scale=1.0, pad_left=0, pad_top=0, conf_thresh=0.35)
        self.assertEqual([d["class_id"] for d in dets], [0, 6])
        self.assertAlmostEqual(dets[0]["cx"], 0.5, places=4)

        with tempfile.TemporaryDirectory() as tmp:
            paths = ensure_brutal_dirs(Path(tmp))
            frame = np.full((544, 960, 3), 120, dtype=np.uint8)
            save_sample(paths, "test_cam_01", frame, dets)
            self.assertTrue((paths["images"] / "test_cam_01.jpg").exists())
            self.assertTrue((paths["previews"] / "test_cam_01.jpg").exists())
            lbl_lines = (paths["labels"] / "test_cam_01.txt").read_text(encoding="utf-8").strip().splitlines()
            self.assertEqual(len(lbl_lines), 2)
            self.assertTrue(lbl_lines[0].startswith("0 0.500000"))
            self.assertTrue(lbl_lines[1].startswith("6 "))
            self.assertTrue((Path(tmp) / "data.yaml").exists())


if __name__ == "__main__":
    unittest.main()
