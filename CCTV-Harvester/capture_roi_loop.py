r"""
Tahap 1 | Automation Screenshot CCTV + Crop ROI Setiap 5 Menit.

Mengambil screenshot dari kamera CCTV di katalog secara berkala (default 300 detik / 5 menit),
memisahkan CCTV bagus vs jelek (quality_filter.py), lalu menyimpan gambar hasil crop ROI
(siap dilabeli oleh `label_with_gemini.py` dengan jeda 5 detik).

Contoh penggunaan:
  # 1x putaran (uji cepat 15 kamera)
  .\AI-Patra\.venv\Scripts\python.exe CCTV-Harvester/capture_roi_loop.py --once --max-cameras 15

  # Jalan otomatis tiap 5 menit (300 detik), khusus kota Semarang
  .\AI-Patra\.venv\Scripts\python.exe CCTV-Harvester/capture_roi_loop.py --city Semarang --interval-sec 300 --max-cameras 25

  # Custom ROI kotak (x1,y1,x2,y2 skala 0..1) jika ingin fokus bagian bawah/trotoar
  .\AI-Patra\.venv\Scripts\python.exe CCTV-Harvester/capture_roi_loop.py --roi 0.05,0.45,0.95,0.98 --interval-sec 300

Frame budget (default AKTIF): maks 5 frame per kamera, jeda >= 120 menit antar frame kamera yang sama,
kamera dengan frame paling sedikit diprioritaskan -> dataset menyebar ke ratusan kamera berbeda.
  .\AI-Patra\.venv\Scripts\python.exe CCTV-Harvester/capture_roi_loop.py --max-cameras 40 --skip-known-bad
  .\AI-Patra\.venv\Scripts\python.exe CCTV-Harvester/capture_roi_loop.py --max-frames-per-camera 3 --min-gap-min 180
  .\AI-Patra\.venv\Scripts\python.exe CCTV-Harvester/capture_roi_loop.py --max-frames-per-camera 0   # perilaku lama (tanpa batas)
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.request import Request, urlopen

import cv2
import numpy as np

from config import (
    DEFAULT_CATALOG_PATH,
    DEFAULT_EXCLUDE_CITIES,
    DEFAULT_STATE_DIR,
    filter_and_sort_hls_cameras,
    parse_exclude_cities,
    resolve_external_work_dir,
)
from frame_budget import add_budget_args, budget_from_args
from quality_filter import assess_frame_quality

PANTAUSEMAR_URL = "https://pantausemar.semarangkota.go.id/"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Automation screenshot CCTV + crop ROI setiap 5 menit (simpan staging ke .state/)."
    )
    parser.add_argument("--catalog", type=Path, default=DEFAULT_CATALOG_PATH)
    parser.add_argument(
        "--work-dir",
        type=Path,
        default=None,
        help="Folder kerja EKSTERNAL di luar repo (menyimpan .state/ di sana, 0 file berubah di repo)",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=DEFAULT_STATE_DIR,
        help="Folder staging screenshot & state internal (default: CCTV-Harvester/.state)",
    )
    parser.add_argument("--city", type=str, default="", help="Filter nama kota/kamera (boleh koma-terpisah, mis. 'Yogyakarta,Semarang')")
    parser.add_argument(
        "--exclude-city",
        type=str,
        default=",".join(DEFAULT_EXCLUDE_CITIES),
        help="Kota yang dilewati (koma-terpisah, default: 'jakarta' agar dataset menyebar; isi '' untuk ikutkan semua)",
    )
    parser.add_argument(
        "--max-cameras",
        type=int,
        default=30,
        help="Maksimal kamera yang di-screenshot per putaran (default: 30)",
    )
    parser.add_argument(
        "--interval-sec",
        type=int,
        default=300,
        help="Interval antar putaran screenshot dalam detik (default: 300 = 5 menit)",
    )
    parser.add_argument(
        "--once",
        action="store_true",
        help="Jalankan 1 putaran saja lalu berhenti (default: loop otomatis tiap 5 menit)",
    )
    parser.add_argument(
        "--roi-mode",
        choices=["crop", "mask", "full"],
        default="crop",
        help="crop = potong ke area ROI; mask = gelapkan luar poligon ROI; full = gambar utuh (default: crop)",
    )
    parser.add_argument(
        "--roi",
        type=str,
        default="",
        help="Override kotak ROI manual x1,y1,x2,y2 (skala 0..1), mis. '0.05,0.45,0.95,0.98'",
    )
    parser.add_argument(
        "--default-bottom-roi",
        action="store_true",
        help="Jika kamera belum punya roi_polygon di katalog, crop otomatis area trotoar/jalan bawah (y=0.35..1.0)",
    )
    parser.add_argument(
        "--timeout-ms",
        type=int,
        default=3500,
        help="Timeout buka/baca HLS per kamera (ms, default: 3500)",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=6,
        help="Jumlah thread paralel saat mengambil stream HLS (default: 6)",
    )
    parser.add_argument(
        "--skip-known-bad",
        action="store_true",
        help="Lewati kamera yang sudah pernah masuk daftar cctv_jelek",
    )
    parser.add_argument(
        "--no-rotate",
        action="store_true",
        help="Selalu mulai dari kamera urutan pertama (matikan rotasi round-robin)",
    )
    add_budget_args(parser)
    return parser.parse_args()


def slugify(text: str, max_len: int = 38) -> str:
    clean = re.sub(r"[^a-zA-Z0-9_-]+", "_", text).strip("_")
    return (clean or "cam")[:max_len]


def parse_manual_roi(raw: str) -> list[list[float]] | None:
    if not raw.strip():
        return None
    parts = [float(p.strip()) for p in raw.split(",")]
    if len(parts) != 4:
        raise ValueError("--roi harus berisi 4 angka: x1,y1,x2,y2 (rentang 0..1)")
    x1, y1, x2, y2 = [max(0.0, min(1.0, v)) for v in parts]
    if x2 <= x1 or y2 <= y1:
        raise ValueError("--roi tidak valid: pastikan x2 > x1 dan y2 > y1")
    return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]


def apply_roi_to_frame(
    frame: np.ndarray,
    roi_polygon: Any,
    mode: str = "crop",
    margin_ratio: float = 0.03,
) -> tuple[np.ndarray, dict[str, Any]]:
    """Terapkan 1 atau multi poligon ROI ternormalisasi (0..1) pada frame CCTV."""
    h, w = frame.shape[:2]
    if mode == "full" or not isinstance(roi_polygon, list) or not roi_polygon:
        return frame, {
            "mode": "full",
            "applied": False,
            "crop_box_px": [0, 0, w, h],
            "orig_size": [w, h],
        }

    # Normalisasi 1 poligon [[x,y],...] maupun multi-poligon [[[x,y],...], ...]
    first = roi_polygon[0]
    if isinstance(first, list) and len(first) == 2 and isinstance(first[0], (int, float)):
        polys = [roi_polygon] if len(roi_polygon) >= 3 else []
    else:
        polys = [p for p in roi_polygon if isinstance(p, list) and len(p) >= 3]

    if not polys:
        return frame, {
            "mode": "full",
            "applied": False,
            "crop_box_px": [0, 0, w, h],
            "orig_size": [w, h],
        }

    pts_list = [
        np.array(
            [[int(round(max(0.0, min(1.0, float(p[0]))) * w)), int(round(max(0.0, min(1.0, float(p[1]))) * h))] for p in poly],
            dtype=np.int32,
        )
        for poly in polys
    ]

    if mode == "mask":
        mask = np.zeros((h, w), dtype=np.uint8)
        cv2.fillPoly(mask, pts_list, 255)
        masked = cv2.bitwise_and(frame, frame, mask=mask)
        return masked, {
            "mode": "mask",
            "applied": True,
            "polygon_norm": roi_polygon,
            "crop_box_px": [0, 0, w, h],
            "orig_size": [w, h],
        }

    # Mode "crop": potong frame ke bounding box gabungan seluruh poligon ROI + margin aman
    all_pts = np.vstack(pts_list)
    xs = all_pts[:, 0]
    ys = all_pts[:, 1]
    pad_x = int(round(w * margin_ratio))
    pad_y = int(round(h * margin_ratio))
    x1 = max(0, int(xs.min()) - pad_x)
    y1 = max(0, int(ys.min()) - pad_y)
    x2 = min(w, int(xs.max()) + pad_x)
    y2 = min(h, int(ys.max()) + pad_y)

    # Hindari crop terlalu kecil/korup
    if (x2 - x1) < 160 or (y2 - y1) < 120:
        return frame, {
            "mode": "full_fallback_tiny_roi",
            "applied": False,
            "crop_box_px": [0, 0, w, h],
            "orig_size": [w, h],
        }

    cropped = frame[y1:y2, x1:x2].copy()
    return cropped, {
        "mode": "crop",
        "applied": True,
        "polygon_norm": roi_polygon,
        "crop_box_px": [x1, y1, x2, y2],
        "crop_size": [x2 - x1, y2 - y1],
        "orig_size": [w, h],
    }


def grab_hls_frame(url: str, timeout_ms: int) -> np.ndarray | None:
    os.environ["OPENCV_FFMPEG_CAPTURE_OPTIONS"] = (
        f"timeout;{timeout_ms * 1000}|stimeout;{timeout_ms * 1000}"
    )
    cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG)
    if hasattr(cv2, "CAP_PROP_OPEN_TIMEOUT_MSEC"):
        cap.set(cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, timeout_ms)
    if hasattr(cv2, "CAP_PROP_READ_TIMEOUT_MSEC"):
        cap.set(cv2.CAP_PROP_READ_TIMEOUT_MSEC, timeout_ms)

    if not cap.isOpened():
        cap.release()
        return None

    frame = None
    for _ in range(3):
        ok, f = cap.read()
        if ok and f is not None and f.size > 0:
            frame = f
    cap.release()
    return frame


def extract_semarang_link_id(camera_id: str) -> str | None:
    """Ambil linkId numerik dari ID kamera Semarang (format `smg_<linkId>_...`)."""
    match = re.match(r"^smg_(\d+)_", str(camera_id).strip())
    return match.group(1) if match else None


def is_semarang_live_camera(cam: dict[str, Any]) -> bool:
    """Cek apakah entri kamera berasal dari Kota Semarang / livepantau.semarangkota.go.id."""
    if str(cam.get("city", "")).strip().lower() == "kota semarang":
        return True
    return "livepantau.semarangkota.go.id" in str(cam.get("stream_url", "")).lower()


def parse_pantausemar_html(html: str) -> dict[str, str]:
    """Parse daftar link HLS (.m3u8) terbaru per linkId dari HTML PantauSemar."""
    match = re.search(r"var\s+cctvs\s*=\s*(\[.*?\]);", html, re.S)
    if not match:
        return {}

    try:
        parsed = json.loads(match.group(1))
    except Exception:
        return {}
    if not isinstance(parsed, list):
        return {}

    fresh_by_link_id: dict[str, str] = {}
    for item in parsed:
        if not isinstance(item, dict):
            continue
        raw_links = item.get("links")
        if not isinstance(raw_links, list):
            continue
        for raw_link in raw_links:
            if not isinstance(raw_link, dict):
                continue
            url = str(raw_link.get("url") or "").strip()
            raw_id = raw_link.get("id")
            link_id = str(raw_id).strip() if raw_id is not None else ""
            if not url or ".m3u8" not in url.lower() or not link_id or link_id in fresh_by_link_id:
                continue
            fresh_by_link_id[link_id] = url

    return fresh_by_link_id


def apply_semarang_fresh_urls(
    cameras: list[dict[str, Any]], fresh_by_link_id: dict[str, str]
) -> int:
    """Perbarui `stream_url` kamera Semarang di memori memakai UUID terbaru dari PantauSemar."""
    if not fresh_by_link_id:
        return 0
    updated = 0
    for cam in cameras:
        if not is_semarang_live_camera(cam):
            continue
        link_id = extract_semarang_link_id(str(cam.get("id", "")))
        if not link_id:
            continue
        fresh_url = fresh_by_link_id.get(link_id)
        if fresh_url and fresh_url != cam.get("stream_url"):
            cam["stream_url"] = fresh_url
            updated += 1
    return updated


def refresh_semarang_stream_urls(
    cameras: list[dict[str, Any]], timeout_sec: float = 8.0
) -> int:
    """Ambil UUID stream Semarang terbaru dari PantauSemar bila batch memuat kamera Semarang."""
    if not any(is_semarang_live_camera(c) for c in cameras):
        return 0
    try:
        req = Request(PANTAUSEMAR_URL, headers={"User-Agent": "PATRA-CCTV-Sync/1.0"})
        with urlopen(req, timeout=timeout_sec) as resp:
            if getattr(resp, "status", 200) >= 400:
                return 0
            html = resp.read().decode("utf-8", errors="ignore")
    except Exception as exc:
        print(f"[SemarangSync] Peringatan: gagal menyegarkan URL PantauSemar ({exc}); memakai URL katalog.")
        return 0

    fresh_map = parse_pantausemar_html(html)
    if not fresh_map:
        print("[SemarangSync] Peringatan: HTML PantauSemar tidak memuat daftar `var cctvs`; memakai URL katalog.")
        return 0

    updated = apply_semarang_fresh_urls(cameras, fresh_map)
    print(f"[SemarangSync] Sinkron {len(fresh_map)} link PantauSemar ({updated} URL kamera diperbarui).")
    return updated


def load_json_safe(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def save_json(path: Path, data: Any) -> None:
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def load_cameras(
    catalog_path: Path,
    city_filter: str,
    exclude_cities: tuple[str, ...] = DEFAULT_EXCLUDE_CITIES,
) -> list[dict[str, Any]]:
    raw = json.loads(catalog_path.read_text(encoding="utf-8"))
    cameras = raw.get("cameras", []) if isinstance(raw, dict) else raw
    return filter_and_sort_hls_cameras(cameras, city_filter=city_filter, exclude_cities=exclude_cities)


def select_round_cameras(
    cameras: list[dict[str, Any]],
    max_cameras: int,
    start_cursor: int = 0,
    skip_ids: set[str] | None = None,
    rotate: bool = True,
) -> tuple[list[dict[str, Any]], int]:
    """Pilih batch kamera untuk putaran saat ini dengan rotasi round-robin agar seluruh katalog terjangkau."""
    if max_cameras <= 0 or not cameras:
        return [], 0

    skip = skip_ids or set()
    eligible = [c for c in cameras if str(c.get("id", "")) not in skip]
    if not eligible:
        return [], 0

    total = len(eligible)
    limit = min(max_cameras, total)
    if not rotate:
        return eligible[:limit], 0

    start = start_cursor % total
    selected = [eligible[(start + i) % total] for i in range(limit)]
    next_cursor = (start + limit) % total
    return selected, next_cursor


def main() -> int:
    args = parse_args()
    ext_work = resolve_external_work_dir(args.work_dir)
    if ext_work is not None and args.out_dir == DEFAULT_STATE_DIR:
        args.out_dir = ext_work / ".state"
    manual_roi = parse_manual_roi(args.roi) if args.roi else None
    cameras = load_cameras(args.catalog, args.city, exclude_cities=parse_exclude_cities(args.exclude_city))
    if not cameras:
        print("Tidak ada kamera HLS yang cocok dengan filter.")
        return 1

    raw_roi_dir = args.out_dir / "raw_roi_captures"
    raw_roi_dir.mkdir(parents=True, exist_ok=True)

    quality_report_path = args.out_dir / "camera_quality_report.json"
    budget = budget_from_args(args, args.out_dir, cameras)

    round_num = 1
    try:
        while True:
            report = load_json_safe(
                quality_report_path,
                {"updated_at": None, "round_cursor": 0, "summary": {}, "cctv_bagus": {}, "cctv_jelek": {}},
            )
            known_bad = set(report.get("cctv_jelek", {}).keys())
            skip_ids = known_bad if args.skip_known_bad else None
            cursor = int(report.get("round_cursor", 0) or 0)
            if budget.enabled:
                # Prioritas kamera dengan frame paling sedikit; kamera penuh / dalam jeda dilewati
                batch, bstat = budget.pick(cameras, args.max_cameras, skip_ids=skip_ids)
                next_cursor = cursor
                print(
                    f"[Budget] siap={bstat['ok']} | penuh={bstat['full']} | jeda-antar-frame={bstat['gap']} | "
                    f"jeda-retry={bstat['retry']} | menyerah={bstat['gave_up']} | dilewati-jelek={bstat['skipped_bad']}"
                )
                if not batch:
                    if not budget.has_future_work(cameras, skip_ids):
                        print("[Budget] Semua kamera sudah penuh / tidak menghasilkan frame. Panen selesai.")
                        break
                    if args.once:
                        print("[Budget] Tidak ada kamera yang siap saat ini (semua dalam jeda).")
                        break
                    print(f"[Budget] Semua kamera dalam jeda, menunggu {args.interval_sec} detik...")
                    time.sleep(args.interval_sec)
                    continue
            else:
                batch, next_cursor = select_round_cameras(
                    cameras=cameras,
                    max_cameras=args.max_cameras,
                    start_cursor=cursor,
                    skip_ids=skip_ids,
                    rotate=not args.no_rotate,
                )
            report["round_cursor"] = next_cursor

            checked = len(batch)
            saved_good = 0
            bad_count = 0
            offline_count = 0
            worker_count = max(1, min(16, int(args.workers)))

            print(
                f"\n[Capture ROI Putaran #{round_num}] Batch={checked} kamera (cursor={cursor}->{next_cursor}, "
                f"workers={worker_count}) | roi_mode={args.roi_mode} | interval={args.interval_sec}s"
            )

            refresh_semarang_stream_urls(batch)

            with ThreadPoolExecutor(max_workers=worker_count) as pool:
                frames = list(
                    pool.map(lambda c: grab_hls_frame(str(c["stream_url"]), args.timeout_ms), batch)
                )

            for idx, (cam, frame) in enumerate(zip(batch, frames), start=1):
                cam_id = str(cam.get("id", "cam"))
                cam_name = str(cam.get("name", cam_id))
                cam_city = str(cam.get("city", "-"))
                now_iso = datetime.now(timezone.utc).isoformat()
                ts_tag = datetime.now().strftime("%Y%m%d_%H%M%S")
                stem = f"{slugify(cam_city, 14)}_{slugify(cam_id, 34)}_{ts_tag}"

                if frame is None:
                    offline_count += 1
                    report["cctv_jelek"][cam_id] = {
                        "id": cam_id,
                        "name": cam_name,
                        "city": cam_city,
                        "category": "offline_or_timeout",
                        "reason": "Stream HLS offline atau timeout",
                        "checked_at": now_iso,
                    }
                    print(f"  [{idx:02d}] OFFLINE | {cam_city} | {cam_name}")
                    budget.record_attempt(cam_id, None)
                    continue

                # Cek kualitas frame asli sebelum crop (tanpa simpan sampel gambar jelek ke disk)
                qres = assess_frame_quality(frame)
                if not qres.is_good:
                    bad_count += 1
                    report["cctv_jelek"][cam_id] = {
                        "id": cam_id,
                        "name": cam_name,
                        "city": cam_city,
                        "category": qres.category,
                        "reason": qres.reason,
                        "metrics": qres.to_dict(),
                        "checked_at": now_iso,
                    }
                    print(f"  [{idx:02d}] JELEK   | {cam_city} | {cam_name} ({qres.category})")
                    budget.record_attempt(cam_id, None)
                    continue

                # Tentukan poligon ROI: override manual -> roi_polygon katalog -> opsional default area bawah
                roi_poly = manual_roi or cam.get("roi_polygon")
                if not roi_poly and args.default_bottom_roi:
                    roi_poly = [[0.0, 0.35], [1.0, 0.35], [1.0, 1.0], [0.0, 1.0]]

                processed, roi_info = apply_roi_to_frame(frame, roi_poly, mode=args.roi_mode)
                img_path = raw_roi_dir / f"{stem}.jpg"
                meta_path = raw_roi_dir / f"{stem}.meta.json"

                cv2.imwrite(str(img_path), processed, [cv2.IMWRITE_JPEG_QUALITY, 93])
                save_json(
                    meta_path,
                    {
                        "captured_at": now_iso,
                        "camera_id": cam_id,
                        "camera_name": cam_name,
                        "city": cam_city,
                        "facility_category": cam.get("facility_category"),
                        "roi": roi_info,
                        "quality": qres.to_dict(),
                    },
                )

                report["cctv_bagus"][cam_id] = {
                    "id": cam_id,
                    "name": cam_name,
                    "city": cam_city,
                    "resolution": f"{qres.width}x{qres.height}",
                    "roi_applied": roi_info["applied"],
                    "last_capture": str(img_path.relative_to(args.out_dir)),
                    "checked_at": now_iso,
                }
                report["cctv_jelek"].pop(cam_id, None)
                saved_good += 1
                budget.record_attempt(cam_id, stem)
                roi_tag = f"ROI:{roi_info['mode']}"
                frame_tag = (
                    f", frame {budget.frames_of(cam_id)}/{budget.max_frames}" if budget.enabled else ""
                )
                print(
                    f"  [{idx:02d}] SIMPAN  | {cam_city} | {cam_name} "
                    f"[{roi_tag}, {processed.shape[1]}x{processed.shape[0]}{frame_tag}]"
                )

            report["updated_at"] = datetime.now(timezone.utc).isoformat()
            report["summary"] = {
                "total_cctv_bagus": len(report["cctv_bagus"]),
                "total_cctv_jelek": len(report["cctv_jelek"]),
            }
            save_json(quality_report_path, report)
            if budget.enabled:
                budget.save()

            print(
                f"[Selesai Putaran #{round_num}] Diperiksa={checked} | Tersimpan={saved_good} | "
                f"Jelek={bad_count} | Offline={offline_count} -> {raw_roi_dir}"
            )
            if budget.enabled:
                print("  " + budget.summary_line(cameras))

            if args.once:
                break
            round_num += 1
            print(f"Menunggu {args.interval_sec} detik (5 menit) sebelum putaran berikutnya... (Ctrl+C untuk berhenti)")
            time.sleep(args.interval_sec)
    except KeyboardInterrupt:
        if budget.enabled:
            budget.save()
        print("\nDihentikan oleh pengguna. Semua screenshot ROI aman tersimpan.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
