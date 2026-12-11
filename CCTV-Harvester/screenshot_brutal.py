r"""
PATRA | Brutal Parallel CCTV Screenshot + Local YOLO ONNX Auto-Labeler.

Menangkap screenshot banyak kamera CCTV secara paralel (ThreadPoolExecutor),
menyaring kualitas frame, lalu langsung melabeli secara lokal memakai model
`AI-Patra/model/best.onnx` (tanpa kuota Gemini API / 0 delay) dan menyimpan
`images/`, `labels/`, `previews/`, serta `data.yaml` ke:
  CCTV-Harvester/.state/screenshot_brutal/

Contoh jalankan:
  # 1 putaran brutal semua kamera (simpan yang terdeteksi Gerobak / becak)
  .\AI-Patra\.venv\Scripts\python.exe CCTV-Harvester/screenshot_brutal.py

  # Loop terus-menerus tiap 2 menit dengan 20 worker paralel
  .\AI-Patra\.venv\Scripts\python.exe CCTV-Harvester/screenshot_brutal.py --loop --interval-sec 120 --workers 20

  # Simpan SEMUA frame bagus (termasuk yang 0 deteksi) khusus kota tertentu
  .\AI-Patra\.venv\Scripts\python.exe CCTV-Harvester/screenshot_brutal.py --city "Bekasi,Bukittinggi,Pematangsiantar" --save-all
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import onnxruntime as ort

HARVESTER_ROOT = Path(__file__).resolve().parent
REPO_ROOT = HARVESTER_ROOT.parent
AI_ROOT = REPO_ROOT / "AI-Patra"
for _p in (str(HARVESTER_ROOT), str(AI_ROOT)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from config import (  # noqa: E402
    CLASS_COLORS_BGR,
    DEFAULT_CATALOG_PATH,
    DEFAULT_STATE_DIR,
    YOLO_CLASS_NAMES,
    filter_and_sort_hls_cameras,
    parse_exclude_cities,
    parse_target_classes,
)
from monitor_cctv import grab_hls_frame, slugify  # noqa: E402
from quality_filter import assess_frame_quality  # noqa: E402
from verify_onnx import letterbox, nms, onnx_input_hw  # noqa: E402

DEFAULT_MODEL_PATH = AI_ROOT / "model" / "best.onnx"
DEFAULT_BRUTAL_DIR = DEFAULT_STATE_DIR / "screenshot_brutal"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Spam screenshot paralel semua CCTV + auto-label lokal pakai best.onnx."
    )
    parser.add_argument("--catalog", type=Path, default=DEFAULT_CATALOG_PATH, help="Path cctv_snapshot.json")
    parser.add_argument("--model", type=Path, default=DEFAULT_MODEL_PATH, help="Path model ONNX lokal (default: AI-Patra/model/best.onnx)")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_BRUTAL_DIR, help="Folder output (default: CCTV-Harvester/.state/screenshot_brutal)")
    parser.add_argument("--city", type=str, default="", help="Filter kota koma-terpisah (kosong = semua kota)")
    parser.add_argument("--exclude-city", type=str, default="", help="Kota yang dilewati (default: kosong / ikut semua)")
    parser.add_argument("--max-cameras", type=int, default=0, help="Batas kamera per putaran (0 = SEMUA kamera)")
    parser.add_argument("--workers", type=int, default=16, help="Jumlah thread parallel grab HLS (default: 16)")
    parser.add_argument("--timeout-ms", type=int, default=4000, help="Timeout baca HLS per kamera dalam ms (default: 4000)")
    parser.add_argument("--conf", type=float, default=0.35, help="Confidence minimal deteksi YOLO (default: 0.35)")
    parser.add_argument("--iou-nms", type=float, default=0.45, help="IoU NMS per kelas (default: 0.45)")
    parser.add_argument(
        "--target-classes",
        type=str,
        default="Gerobak,becak",
        help="Filter simpan hanya frame yang mengandung kelas ini (default: 'Gerobak,becak'). Abaikan jika --save-all aktif.",
    )
    parser.add_argument("--save-all", action="store_true", help="Simpan SEMUA frame bagus termasuk yang 0 deteksi")
    parser.add_argument("--skip-quality", action="store_true", help="Lewati filter kualitas frame (buram/gelap)")
    parser.add_argument("--loop", action="store_true", help="Ulangi terus-menerus hingga Ctrl+C")
    parser.add_argument("--interval-sec", type=int, default=120, help="Jeda antar putaran saat --loop (default: 120s)")
    return parser.parse_args()


def decode_multiclass_onnx(
    raw_out: np.ndarray,
    orig_w: int,
    orig_h: int,
    scale: float,
    pad_left: int,
    pad_top: int,
    conf_thresh: float = 0.35,
    iou_nms: float = 0.45,
) -> list[dict[str, Any]]:
    """Decode output YOLO ONNX ([1, 4+nc, N] raw atau [1, N, 6] end2end) untuk semua kelas 0..nc-1."""
    arr = np.squeeze(raw_out, axis=0)
    dets: list[dict[str, Any]] = []

    if arr.ndim == 2 and arr.shape[1] == 6:
        mask = arr[:, 4] >= conf_thresh
        for row in arr[mask]:
            cid = int(round(float(row[5])))
            if cid < 0 or cid >= len(YOLO_CLASS_NAMES):
                continue
            x1 = max(0.0, min(float(orig_w), (float(row[0]) - pad_left) / scale))
            y1 = max(0.0, min(float(orig_h), (float(row[1]) - pad_top) / scale))
            x2 = max(0.0, min(float(orig_w), (float(row[2]) - pad_left) / scale))
            y2 = max(0.0, min(float(orig_h), (float(row[3]) - pad_top) / scale))
            if (x2 - x1) < 2.0 or (y2 - y1) < 2.0:
                continue
            dets.append(_to_det(cid, float(row[4]), x1, y1, x2, y2, orig_w, orig_h))
        dets.sort(key=lambda d: d["confidence"], reverse=True)
        return dets

    # Raw YOLO head: [4+nc, N] -> transpose ke [N, 4+nc]
    expected_ch = 4 + len(YOLO_CLASS_NAMES)
    if arr.ndim == 2 and (arr.shape[0] == expected_ch and arr.shape[1] != expected_ch or arr.shape[0] < arr.shape[1]):
        arr = arr.T
    if arr.ndim != 2 or arr.shape[1] < 5:
        return []

    cls_scores = arr[:, 4:]
    cls_ids = np.argmax(cls_scores, axis=1)
    max_scores = cls_scores[np.arange(len(arr)), cls_ids]
    keep_mask = max_scores >= conf_thresh
    if not np.any(keep_mask):
        return []

    cand = arr[keep_mask]
    cand_cls = cls_ids[keep_mask]
    cand_scores = max_scores[keep_mask]

    cx, cy, bw, bh = cand[:, 0], cand[:, 1], cand[:, 2], cand[:, 3]
    x1 = np.clip((cx - bw / 2.0 - pad_left) / scale, 0.0, float(orig_w))
    y1 = np.clip((cy - bh / 2.0 - pad_top) / scale, 0.0, float(orig_h))
    x2 = np.clip((cx + bw / 2.0 - pad_left) / scale, 0.0, float(orig_w))
    y2 = np.clip((cy + bh / 2.0 - pad_top) / scale, 0.0, float(orig_h))
    boxes = np.stack([x1, y1, x2, y2], axis=1)

    for cid in sorted(set(int(c) for c in cand_cls)):
        if cid < 0 or cid >= len(YOLO_CLASS_NAMES):
            continue
        idx = np.where(cand_cls == cid)[0]
        kept = nms(boxes[idx], cand_scores[idx], iou_thresh=iou_nms)
        for k in kept:
            bx1, by1, bx2, by2 = boxes[idx[k]]
            if (bx2 - bx1) < 2.0 or (by2 - by1) < 2.0:
                continue
            dets.append(_to_det(cid, float(cand_scores[idx[k]]), float(bx1), float(by1), float(bx2), float(by2), orig_w, orig_h))

    dets.sort(key=lambda d: d["confidence"], reverse=True)
    return dets


def _to_det(cid: int, conf: float, x1: float, y1: float, x2: float, y2: float, w: int, h: int) -> dict[str, Any]:
    return {
        "class_id": cid,
        "class_name": YOLO_CLASS_NAMES[cid],
        "confidence": conf,
        "cx": ((x1 + x2) / 2.0) / w,
        "cy": ((y1 + y2) / 2.0) / h,
        "w": (x2 - x1) / w,
        "h": (y2 - y1) / h,
    }


def infer_frame_onnx(
    sess: ort.InferenceSession,
    frame: np.ndarray,
    in_hw: tuple[int, int],
    conf_thresh: float,
    iou_nms: float,
) -> list[dict[str, Any]]:
    orig_h, orig_w = frame.shape[:2]
    lb, scale, pad_l, pad_t = letterbox(frame, in_hw)
    blob = lb[:, :, ::-1].astype(np.float32) / 255.0
    blob = np.transpose(blob, (2, 0, 1))[None, ...]
    raw_out = sess.run(None, {sess.get_inputs()[0].name: blob})[0]
    return decode_multiclass_onnx(raw_out, orig_w, orig_h, scale, pad_l, pad_t, conf_thresh, iou_nms)


def render_preview(frame: np.ndarray, dets: list[dict[str, Any]], title: str) -> np.ndarray:
    vis = frame.copy()
    h, w = vis.shape[:2]
    for d in dets:
        x1 = max(0, int(round((d["cx"] - d["w"] / 2.0) * w)))
        y1 = max(0, int(round((d["cy"] - d["h"] / 2.0) * h)))
        x2 = min(w - 1, int(round((d["cx"] + d["w"] / 2.0) * w)))
        y2 = min(h - 1, int(round((d["cy"] + d["h"] / 2.0) * h)))
        col = CLASS_COLORS_BGR.get(d["class_id"], (40, 40, 235))
        cv2.rectangle(vis, (x1, y1), (x2, y2), col, 2)
        tag = f"{d['class_name']} {d['confidence']:.2f}"
        (tw, th), _ = cv2.getTextSize(tag, cv2.FONT_HERSHEY_SIMPLEX, 0.52, 1)
        ty = max(th + 6, y1)
        cv2.rectangle(vis, (x1, ty - th - 6), (x1 + tw + 6, ty), col, -1)
        cv2.putText(vis, tag, (x1 + 3, ty - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (255, 255, 255), 1, cv2.LINE_AA)

    banner = cv2.copyMakeBorder(vis, 26, 0, 0, 0, cv2.BORDER_CONSTANT, value=(22, 22, 22))
    pkl_n = sum(1 for d in dets if d["class_id"] == 0)
    conf_n = len(dets) - pkl_n
    cv2.putText(
        banner,
        f"{title} | ONNX | PKL={pkl_n} CONF={conf_n}",
        (8, 18),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.52,
        (240, 240, 240),
        1,
        cv2.LINE_AA,
    )
    return banner


def ensure_brutal_dirs(out_dir: Path) -> dict[str, Path]:
    paths = {
        "root": out_dir,
        "images": out_dir / "images",
        "labels": out_dir / "labels",
        "previews": out_dir / "previews",
    }
    for p in paths.values():
        p.mkdir(parents=True, exist_ok=True)
    yaml_lines = [
        "# PATRA | Screenshot Brutal (Auto-Label Lokal YOLO ONNX)",
        "train: images",
        "val: images",
        "",
        f"nc: {len(YOLO_CLASS_NAMES)}",
        "names:",
        *[f"  {idx}: {name}" for idx, name in enumerate(YOLO_CLASS_NAMES)],
        "",
    ]
    (out_dir / "data.yaml").write_text("\n".join(yaml_lines), encoding="utf-8")
    return paths


def save_sample(paths: dict[str, Path], stem: str, frame: np.ndarray, dets: list[dict[str, Any]]) -> None:
    cv2.imwrite(str(paths["images"] / f"{stem}.jpg"), frame, [cv2.IMWRITE_JPEG_QUALITY, 94])
    lines = [
        f"{d['class_id']} {d['cx']:.6f} {d['cy']:.6f} {d['w']:.6f} {d['h']:.6f}"
        for d in dets
    ]
    (paths["labels"] / f"{stem}.txt").write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
    prev = render_preview(frame, dets, stem)
    cv2.imwrite(str(paths["previews"] / f"{stem}.jpg"), prev, [cv2.IMWRITE_JPEG_QUALITY, 90])


def run_cycle(args: argparse.Namespace, sess: ort.InferenceSession, in_hw: tuple[int, int], paths: dict[str, Path]) -> dict[str, int]:
    raw_cat = json.loads(args.catalog.read_text(encoding="utf-8"))
    all_cams = raw_cat.get("cameras", raw_cat) if isinstance(raw_cat, dict) else raw_cat
    exclude_cities = parse_exclude_cities(args.exclude_city)
    cams = filter_and_sort_hls_cameras(all_cams, city_filter=args.city, exclude_cities=exclude_cities)
    if args.max_cameras > 0:
        cams = cams[: args.max_cameras]

    target_ids = set() if args.save_all else parse_target_classes(args.target_classes)
    stats = {"total": len(cams), "grabbed": 0, "failed": 0, "bad_quality": 0, "saved": 0, "skipped_empty": 0}
    print(
        f"[Brutal] Memulai {len(cams)} kamera paralel (workers={args.workers}, conf={args.conf}, "
        f"target={'ALL' if args.save_all else sorted(target_ids)}) -> {paths['root']}"
    )

    def _grab(cam: dict[str, Any]) -> tuple[dict[str, Any], np.ndarray | None]:
        url = str(cam.get("stream_url") or cam.get("streamUrl") or "").strip()
        return cam, grab_hls_frame(url, args.timeout_ms)

    done = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futs = [pool.submit(_grab, c) for c in cams]
        for fut in concurrent.futures.as_completed(futs):
            done += 1
            cam, frame = fut.result()
            if frame is None:
                stats["failed"] += 1
                continue
            stats["grabbed"] += 1

            if not args.skip_quality:
                q = assess_frame_quality(frame)
                if not q.is_good:
                    stats["bad_quality"] += 1
                    continue

            dets = infer_frame_onnx(sess, frame, in_hw, args.conf, args.iou_nms)
            det_cids = {d["class_id"] for d in dets}
            if not args.save_all and target_ids and not (det_cids & target_ids):
                stats["skipped_empty"] += 1
                continue

            city = str(cam.get("city") or "unknown")
            cname = str(cam.get("name") or cam.get("id") or "cam")
            cid = str(cam.get("id") or "cam")
            ts = datetime.now().strftime("%Y%m%d_%H%M%S")
            stem = f"{slugify(city, 14)}_{slugify(cid, 36)}_{ts}"
            save_sample(paths, stem, frame, dets)
            stats["saved"] += 1
            tags = ", ".join(f"{d['class_name']}({d['confidence']:.2f})" for d in dets[:5]) or "0-det"
            print(f"  [{done:04d}/{len(cams)}] SAVED #{stats['saved']:03d} | {city} | {cname[:34]} -> {tags}")

    print(
        f"[Selesai] total={stats['total']} | grabbed={stats['grabbed']} | saved={stats['saved']} "
        f"| skipped_non_target={stats['skipped_empty']} | bad_quality={stats['bad_quality']} | offline={stats['failed']}"
    )
    return stats


def main() -> int:
    args = parse_args()
    if not args.model.exists():
        raise FileNotFoundError(f"Model ONNX tidak ditemukan: {args.model}")
    if not args.catalog.exists():
        raise FileNotFoundError(f"Katalog CCTV tidak ditemukan: {args.catalog}")

    paths = ensure_brutal_dirs(args.out_dir)
    sess = ort.InferenceSession(str(args.model), providers=["CPUExecutionProvider"])
    in_hw = onnx_input_hw(sess)
    print(f"[Model] {args.model.name} siap (input={in_hw[0]}x{in_hw[1]})")

    cycle = 0
    try:
        while True:
            cycle += 1
            print(f"\n=== Putaran #{cycle} ({datetime.now().strftime('%H:%M:%S')}) ===")
            run_cycle(args, sess, in_hw, paths)
            if not args.loop:
                break
            print(f"[Loop] Menunggu {args.interval_sec} detik sebelum putaran berikutnya (Ctrl+C berhenti)...")
            time.sleep(max(1, args.interval_sec))
    except KeyboardInterrupt:
        print("\n[Stop] Dihentikan oleh pengguna.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
