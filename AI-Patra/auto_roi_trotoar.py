"""
PATRA | Auto-ROI Trotoar / Bahu Jalan untuk Katalog CCTV (`cctv_snapshot.json`).

Mengisi `roi_polygon` (poligon ternormalisasi 0..1) secara otomatis untuk kamera CCTV yang masih
Full-Frame dengan mengambil 1 snapshot per kamera (sekali seumur hidup kamera) lalu meminta
Gemini Vision menandai area trotoar / bahu jalan pinggir (membuang langit, gedung, median jalan,
tiang rambu tengah, dan jalur aspal aktif).

Pengaman:
1. Validasi geometri ketat: 3..12 titik dalam 0..1, luas poligon 6%..78% frame (tolak kotak full-frame
   malas atau poligon mikroskopis), dan harus menyentuh area jalan bawah (`max_y >= 0.50`).
2. Default DRY-RUN + PREVIEW: menyimpan cache JSON & gambar preview ber-overlay poligon merah di
   `AI-Patra/.audit_cache/auto_roi/previews/` untuk dicek cepat sebelum `--apply-from-cache`.
3. Backup otomatis `cctv_snapshot.json` sebelum `--apply` + mendukung `--revert`.
4. Memakai limiter aman `CCTV-Harvester/gemini_rate.py` (RPM + TPM + RPD) + `--env-file` & `--rate-state-dir`.

Contoh penggunaan:
  # 1. Generate preview untuk 20 kamera Yogyakarta & Semarang (pakai key ke-2 di AI-Patra/.env)
  .\AI-Patra\.venv\Scripts\python.exe AI-Patra/auto_roi_trotoar.py --city "Yogyakarta,Semarang" --max-cameras 20 --env-file AI-Patra/.env --rate-state-dir AI-Patra\.audit_cache\auto_roi\rate_state

  # 2. Setelah review visual di AI-Patra/.audit_cache/auto_roi/previews/, terapkan ke cctv_snapshot.json
  .\AI-Patra\.venv\Scripts\python.exe AI-Patra/auto_roi_trotoar.py --apply-from-cache

  # 3. Sinkronkan ke DB Supabase via BE-Patra seed (jika perlu), atau batalkan dengan --revert
  .\AI-Patra\.venv\Scripts\python.exe AI-Patra/auto_roi_trotoar.py --revert
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import requests

AI_ROOT = Path(__file__).resolve().parent
REPO_ROOT = AI_ROOT.parent
sys.path.insert(0, str(REPO_ROOT / "CCTV-Harvester"))

from capture_roi_loop import grab_hls_frame, refresh_semarang_stream_urls  # noqa: E402
from config import (  # noqa: E402
    DEFAULT_CATALOG_PATH,
    filter_and_sort_hls_cameras,
    get_gemini_api_key,
    get_gemini_model_chain,
    load_dotenv_file,
    parse_exclude_cities,
)
from gemini_labeler import (  # noqa: E402
    GEMINI_ENDPOINT_TEMPLATE,
    encode_frame_for_gemini,
    extract_json_object,
)
from gemini_rate import (  # noqa: E402
    DailyQuotaReachedError,
    configure_state_dir,
    gemini_post,
    retry_after_sec,
)
from quality_filter import assess_frame_quality  # noqa: E402

DEFAULT_CACHE_ROOT = AI_ROOT / ".audit_cache" / "auto_roi"
DEFAULT_BACKUP_PATH = DEFAULT_CACHE_ROOT / "cctv_snapshot.pre_auto_roi.json"

MIN_ROI_AREA = 0.025
MAX_ROI_AREA = 0.78
MIN_BOTTOM_Y = 0.50
MAX_ROI_POLYGONS = 2

ROI_PROMPT = """Kamu adalah analis CCTV jalanan Indonesia untuk sistem pemantauan Pedagang Kaki Lima (PKL).
Tugasmu: buat **1 atau 2 poligon ROI terpisah** (`roi_polygons`) yang membungkus area TROTOAR / BAHU JALAN PINGGIR tempat PKL berpotensi mangkal pada gambar CCTV ini.

ATURAN WAJIB POLIGON ROI:
1. Jika hanya 1 sisi trotoar/bahu jalan yang jelas, kembalikan **1 poligon**. Jika ada **2 sisi trotoar terpisah** yang sama-sama jelas (misalnya trotoar bawah/dekat kamera DAN trotoar seberang/depan, atau trotoar kiri DAN kanan jalan), kembalikan **2 poligon terpisah** agar jalur aspal tengah & separator tetap berada di LUAR poligon!
2. Setiap poligon terdiri dari 4 sampai 8 titik sudut berurutan searah jarum jam.
3. WAJIB MEMBUANG area berikut dari dalam poligon:
   - langit, kabel udara, tajuk pohon, dan bagian atas bangunan/atap;
   - median/pembatas tengah jalan, water barrier pembatas jalur, dan tiang rambu/lampu lalu lintas di tengah persimpangan;
   - jalur aspal tengah yang murni untuk lalu lintas kendaraan.
4. Total luas gabungan semua poligon sekitar 10% sampai 68% luas gambar (JANGAN membuat kotak hampir full-frame).
5. Jika kamera tidak memperlihatkan trotoar/bahu jalan sama sekali (misal hanya tol/persimpangan jauh/buram/indoor), set `"usable": false` dan `"roi_polygons": []`.
6. Koordinat tiap titik memakai format `[x, y]` bilangan bulat rentang `0` sampai `1000` (x = 0 kiri .. 1000 kanan; y = 0 atas .. 1000 bawah).

Balas HANYA dalam JSON valid tanpa markdown fence:
{
  "usable": true,
  "side": "left" atau "right" atau "bottom" atau "both_sides" atau "near_and_opposite",
  "reason": "penjelasan singkat 1 kalimat lokasi trotoar/bahu jalan",
  "roi_polygons": [
    [[x1, y1], [x2, y2], [x3, y3], [x4, y4]]
  ]
}"""


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Auto-generate ROI Trotoar/Bahu Jalan untuk kamera CCTV di cctv_snapshot.json.")
    p.add_argument("--catalog", type=Path, default=DEFAULT_CATALOG_PATH)
    p.add_argument("--cache-root", type=Path, default=DEFAULT_CACHE_ROOT)
    p.add_argument("--backup-path", type=Path, default=DEFAULT_BACKUP_PATH)
    p.add_argument("--city", type=str, default="", help="Filter kota koma-terpisah (mis. 'Yogyakarta,Semarang,Jakarta')")
    p.add_argument("--exclude-city", type=str, default="", help="Opsional: kota yang dilewati (koma-terpisah)")
    p.add_argument("--batch-size", type=int, default=20, help="Jumlah kamera per batch prefetch HLS (default: 20)")
    p.add_argument("--batch-pause-sec", type=float, default=15.0, help="Jeda antar batch dalam detik (default: 15)")
    p.add_argument("--max-cameras", type=int, default=0, help="Total maks kamera sesi ini (default: 0 = semua kamera sisa)")
    p.add_argument("--timeout-ms", type=int, default=4000, help="Timeout baca stream HLS (ms, default: 4000)")
    p.add_argument("--workers", type=int, default=4, help="Thread paralel grab snapshot HLS (default: 4)")
    p.add_argument("--delay-sec", type=float, default=7.5, help="Jeda antar request Gemini (detik, default: 7.5)")
    p.add_argument("--model", type=str, default="", help="Override model Gemini utama")
    p.add_argument("--env-file", type=Path, default=None, help="Opsional: file .env terpisah (mis. AI-Patra/.env)")
    p.add_argument("--rate-state-dir", type=Path, default=None, help="Opsional: folder state rate limiter terpisah")
    p.add_argument("--retry-offline", action="store_true", help="Coba ulang kamera yang sebelumnya tercatat offline")
    p.add_argument("--retry-bad", action="store_true", help="Coba ulang kamera yang sebelumnya bad_quality (mis. gelap malam)")
    p.add_argument("--force", action="store_true", help="Proses ulang meski kamera sudah punya roi_polygon / cache")
    p.add_argument("--apply", action="store_true", help="Tulis langsung roi_polygon valid ke cctv_snapshot.json (dengan backup)")
    p.add_argument("--apply-from-cache", action="store_true", help="Terapkan hanya dari cache JSON (0 panggilan HLS/Gemini)")
    p.add_argument("--revert", action="store_true", help="Pulihkan cctv_snapshot.json dari backup")
    return p.parse_args()


def polygon_area_norm(pts: list[list[float]]) -> float:
    """Hitung luas poligon ternormalisasi (0..1) menggunakan rumus Shoelace."""
    if len(pts) < 3:
        return 0.0
    acc = 0.0
    n = len(pts)
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        acc += x1 * y2 - x2 * y1
    return abs(acc) * 0.5


def _normalize_single_polygon(raw_poly: Any) -> tuple[list[list[float]] | None, str]:
    """Validasi & normalisasi 1 poligon dari skala 0..1000 atau 0..1 ke [[x, y], ...]."""
    if not isinstance(raw_poly, list) or len(raw_poly) < 3:
        return None, "Poligon kosong atau < 3 titik"
    if len(raw_poly) > 12:
        raw_poly = raw_poly[:12]

    coords: list[tuple[float, float]] = []
    for item in raw_poly:
        if not isinstance(item, (list, tuple)) or len(item) != 2:
            return None, "Format titik bukan [x, y]"
        try:
            x, y = float(item[0]), float(item[1])
        except (TypeError, ValueError):
            return None, "Koordinat bukan angka"
        if not (np.isfinite(x) and np.isfinite(y)):
            return None, "Koordinat NaN/Inf"
        coords.append((x, y))

    max_val = max(max(abs(x), abs(y)) for x, y in coords)
    scale = 1000.0 if max_val > 1.05 else 1.0
    norm: list[list[float]] = []
    for x, y in coords:
        nx = round(max(0.0, min(1.0, x / scale)), 4)
        ny = round(max(0.0, min(1.0, y / scale)), 4)
        if not norm or norm[-1] != [nx, ny]:
            norm.append([nx, ny])
    if len(norm) >= 2 and norm[0] == norm[-1]:
        norm.pop()
    if len(norm) < 3:
        return None, "Titik unik < 3 setelah normalisasi"

    area = polygon_area_norm(norm)
    if area < MIN_ROI_AREA:
        return None, f"Luas poligon terlalu kecil ({area:.3f} < {MIN_ROI_AREA})"
    if area > MAX_ROI_AREA:
        return None, f"Luas poligon terlalu besar / mendekati full-frame ({area:.3f} > {MAX_ROI_AREA})"

    return norm, "ok"


def unpack_roi_polygons(roi: Any) -> list[list[list[float]]]:
    """Ubah format 1 poligon (`[[x,y],...]`) atau multi-poligon (`[[[x,y],...], ...]`) ke list poligon."""
    if not isinstance(roi, list) or not roi:
        return []
    first = roi[0]
    if isinstance(first, (list, tuple)) and len(first) == 2 and isinstance(first[0], (int, float)):
        return [roi]
    return [p for p in roi if isinstance(p, list)]


def validate_and_normalize_polygon(raw_poly: Any) -> tuple[Any, str]:
    """Validasi & normalisasi 1 atau 2 poligon ROI ke format PATRA.

    Mengembalikan:
    - 1 poligon valid -> `[[x, y], ...]`
    - 2 poligon valid -> `[[[x, y], ...], [[x, y], ...]]`
    - tidak valid     -> `None`
    """
    raw_list = unpack_roi_polygons(raw_poly)
    if not raw_list:
        return None, "Poligon kosong atau < 3 titik"

    valid_polys: list[list[list[float]]] = []
    last_err = "Poligon tidak valid"
    for candidate in raw_list[:MAX_ROI_POLYGONS]:
        norm, msg = _normalize_single_polygon(candidate)
        if norm is not None:
            valid_polys.append(norm)
        else:
            last_err = msg

    if not valid_polys:
        return None, last_err

    total_area = sum(polygon_area_norm(p) for p in valid_polys)
    if total_area > MAX_ROI_AREA:
        return None, f"Total luas poligon terlalu besar ({total_area:.3f} > {MAX_ROI_AREA})"

    max_y = max(pt[1] for p in valid_polys for pt in p)
    if max_y < MIN_BOTTOM_Y:
        return None, f"Poligon hanya di bagian atas/langit (max_y={max_y:.2f} < {MIN_BOTTOM_Y})"

    return (valid_polys[0] if len(valid_polys) == 1 else valid_polys), "ok"


def parse_roi_response(raw_text: str) -> tuple[Any, str, str]:
    """Parse respons JSON Gemini -> (roi_polygon_or_multi | None, side, reason)."""
    data = extract_json_object(raw_text)
    usable = bool(data.get("usable", True))
    side = str(data.get("side", "")).strip()
    reason = str(data.get("reason", "")).strip()
    raw_roi = data.get("roi_polygons")
    if not raw_roi:
        raw_roi = data.get("roi_polygon")
    if not usable or not raw_roi:
        return None, side, reason or "Tidak ada area trotoar/bahu jalan yang layak"
    poly, err = validate_and_normalize_polygon(raw_roi)
    if poly is None:
        return None, side, f"Ditolak validasi geometri: {err}"
    return poly, side, reason or "OK"


def query_roi_gemini(
    frame: np.ndarray,
    api_key: str,
    model_chain: list[str],
    cam_meta: dict[str, Any],
    timeout_sec: int = 35,
) -> tuple[str, list[list[float]] | None, str, str]:
    img_b64 = encode_frame_for_gemini(frame)
    cam_hint = f"\nKamera: {cam_meta.get('name', '-')} ({cam_meta.get('city', '-')})."
    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"text": ROI_PROMPT + cam_hint},
                    {"inline_data": {"mime_type": "image/jpeg", "data": img_b64}},
                ],
            }
        ],
        "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"},
    }
    last_error = "Tidak ada model dicoba"
    exhausted_models = 0
    for model in model_chain:
        url = GEMINI_ENDPOINT_TEMPLATE.format(model=model)
        for attempt in range(2):
            try:
                resp = gemini_post(url, api_key, payload, timeout=timeout_sec)
            except DailyQuotaReachedError as exc:
                exhausted_models += 1
                if exhausted_models == len(model_chain):
                    last_error = str(exc)
                break
            except requests.RequestException as exc:
                last_error = f"{model} network/timeout error: {exc}"
                break
            if resp.status_code == 200:
                body = resp.json()
                candidates = body.get("candidates") or []
                parts = ((candidates[0].get("content") or {}).get("parts") or []) if candidates else []
                raw_text = "".join(str(p.get("text", "")) for p in parts if isinstance(p, dict))
                if raw_text.strip():
                    poly, side, reason = parse_roi_response(raw_text)
                    return model, poly, side, reason
                last_error = f"{model} respons kosong"
                break
            if resp.status_code in (429, 500, 503):
                last_error = f"{model} HTTP {resp.status_code}: {resp.text[:160]}"
                if attempt == 0:
                    time.sleep(retry_after_sec(resp, 15.0))
                    continue
                break
            last_error = f"{model} HTTP {resp.status_code}: {resp.text[:160]}"
            break
    if exhausted_models == len(model_chain):
        raise DailyQuotaReachedError(f"Semua model mencapai batas aman harian: {last_error}")
    raise RuntimeError(f"Semua model Gemini gagal: {last_error}")


def render_roi_preview(
    frame: np.ndarray,
    roi_polygon: Any,
    title: str,
    side: str = "",
) -> np.ndarray:
    """Gambar overlay 1 atau 2 poligon ROI semi-transparan + titik sudut bernomor untuk inspeksi cepat."""
    vis = frame.copy()
    h, w = vis.shape[:2]
    polys = unpack_roi_polygons(roi_polygon)
    colors = [((40, 40, 230), (60, 60, 255)), ((20, 115, 245), (40, 155, 255))]
    total_area_pct = 0.0
    for z_idx, poly in enumerate(polys):
        fill_bgr, line_bgr = colors[z_idx % len(colors)]
        pts = np.array([[int(round(p[0] * w)), int(round(p[1] * h))] for p in poly], dtype=np.int32)
        overlay = vis.copy()
        cv2.fillPoly(overlay, [pts], fill_bgr)
        vis = cv2.addWeighted(overlay, 0.28, vis, 0.72, 0)
        cv2.polylines(vis, [pts], True, line_bgr, 2, cv2.LINE_AA)
        for i, (px, py) in enumerate(pts, start=1):
            cv2.circle(vis, (int(px), int(py)), 5, (0, 220, 255), -1)
            tag = f"{z_idx + 1}.{i}" if len(polys) > 1 else str(i)
            cv2.putText(vis, tag, (int(px) + 6, int(py) - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (255, 255, 255), 1, cv2.LINE_AA)
        total_area_pct += polygon_area_norm(poly) * 100.0
    banner = np.full((30, w, 3), (20, 28, 42), dtype=np.uint8)
    txt = f"{title[:38]} | {len(polys)} zona ({side or 'trotoar'}) | area={total_area_pct:.1f}%"
    cv2.putText(banner, txt, (8, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (240, 244, 250), 1, cv2.LINE_AA)
    return np.vstack([banner, vis])


def apply_cached_rois_to_catalog(
    catalog_path: Path,
    cache_dir: Path,
    backup_path: Path,
    *,
    force: bool = False,
) -> tuple[int, int]:
    """Salin `roi_polygon` valid dari cache JSON ke `cctv_snapshot.json` (dengan backup sekali)."""
    raw = json.loads(catalog_path.read_text(encoding="utf-8"))
    cameras = raw.get("cameras", []) if isinstance(raw, dict) else raw
    roi_by_id: dict[str, list[list[float]]] = {}
    for cp in sorted(cache_dir.glob("*.json")):
        try:
            rec = json.loads(cp.read_text(encoding="utf-8"))
        except Exception:
            continue
        cid = str(rec.get("camera_id", "")).strip()
        poly, _ = validate_and_normalize_polygon(rec.get("roi_polygon"))
        if cid and poly is not None:
            roi_by_id[cid] = poly

    if not roi_by_id:
        return 0, 0

    if not backup_path.exists():
        backup_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(catalog_path, backup_path)

    updated = 0
    skipped_existing = 0
    for cam in cameras:
        if not isinstance(cam, dict):
            continue
        cid = str(cam.get("id", ""))
        if cid not in roi_by_id:
            continue
        if cam.get("roi_polygon") and not force:
            skipped_existing += 1
            continue
        cam["roi_polygon"] = roi_by_id[cid]
        updated += 1

    if updated > 0:
        catalog_path.write_text(json.dumps(raw, indent=2, ensure_ascii=False), encoding="utf-8")
    return updated, skipped_existing


def should_skip_cached(
    cache_path: Path,
    *,
    retry_offline: bool = False,
    retry_bad: bool = False,
    force: bool = False,
) -> bool:
    """True jika kamera sudah selesai diproses di cache dan tidak perlu diproses ulang pada sesi ini."""
    if force or not cache_path.exists():
        return False
    try:
        rec = json.loads(cache_path.read_text(encoding="utf-8"))
    except Exception:
        return False
    status = str(rec.get("status") or ("roi_ok" if rec.get("roi_polygon") else "skipped"))
    if status == "offline" and retry_offline:
        return False
    if status == "bad_quality" and retry_bad:
        return False
    return True


def main() -> int:
    args = parse_args()
    if args.revert:
        if not args.backup_path.exists():
            print(f"[INFO] Backup tidak ditemukan: {args.backup_path}")
            return 1
        shutil.copy2(args.backup_path, args.catalog)
        print(f"[OK] Katalog dipulihkan dari {args.backup_path} -> {args.catalog}")
        return 0

    cache_dir = args.cache_root / "cache"
    prev_dir = args.cache_root / "previews"
    cache_dir.mkdir(parents=True, exist_ok=True)
    prev_dir.mkdir(parents=True, exist_ok=True)

    if args.apply_from_cache:
        updated, skipped = apply_cached_rois_to_catalog(
            args.catalog, cache_dir, args.backup_path, force=args.force
        )
        print(f"[OK] Applied dari cache: {updated} kamera diperbarui di {args.catalog} (dilewati sudah ada={skipped}).")
        print(f"     Backup katalog asli: {args.backup_path}")
        return 0

    if args.env_file is not None:
        load_dotenv_file(args.env_file, override=True)
    if args.rate_state_dir is not None:
        configure_state_dir(args.rate_state_dir)

    api_key = get_gemini_api_key()
    model_chain = get_gemini_model_chain(args.model or None)

    raw_cat = json.loads(args.catalog.read_text(encoding="utf-8"))
    all_cams = raw_cat.get("cameras", []) if isinstance(raw_cat, dict) else raw_cat
    cameras = filter_and_sort_hls_cameras(
        all_cams,
        city_filter=args.city,
        exclude_cities=parse_exclude_cities(args.exclude_city),
    )
    if not args.force:
        cameras = [
            c for c in cameras
            if not c.get("roi_polygon")
            and not should_skip_cached(
                cache_dir / f"{c.get('id', '')}.json",
                retry_offline=args.retry_offline,
                retry_bad=args.retry_bad,
                force=args.force,
            )
        ]
    if args.max_cameras > 0:
        cameras = cameras[: args.max_cameras]
    if not cameras:
        print("[INFO] Tidak ada kamera baru yang perlu diproses (semua sudah punya ROI atau cache).")
        return 0

    batch_size = max(1, int(args.batch_size))
    total_cams = len(cameras)
    total_batches = (total_cams + batch_size - 1) // batch_size
    print(
        f"[Auto-ROI Trotoar] total={total_cams} kamera ({total_batches} batch x {batch_size}) "
        f"| model={model_chain[0]} | mode={'APPLY' if args.apply else 'DRY-RUN (preview only)'}"
    )

    ok_roi = 0
    rejected = 0
    offline = 0
    api_calls = 0
    errors = 0
    quota_exhausted = False

    try:
        for b_idx in range(total_batches):
            batch = cameras[b_idx * batch_size : (b_idx + 1) * batch_size]
            print(f"\n--- Batch #{b_idx + 1}/{total_batches} ({len(batch)} kamera) ---")
            refresh_semarang_stream_urls(batch)
            with ThreadPoolExecutor(max_workers=max(1, min(8, args.workers))) as pool:
                frames = list(pool.map(lambda c: grab_hls_frame(str(c["stream_url"]), args.timeout_ms), batch))

            for idx, (cam, frame) in enumerate(zip(batch, frames), start=1):
                cid = str(cam.get("id", f"cam_{b_idx}_{idx}"))
                cname = str(cam.get("name", cid))
                ccity = str(cam.get("city", "-"))
                now_iso = datetime.now(timezone.utc).isoformat()
                if frame is None:
                    offline += 1
                    (cache_dir / f"{cid}.json").write_text(
                        json.dumps(
                            {
                                "camera_id": cid,
                                "name": cname,
                                "city": ccity,
                                "status": "offline",
                                "reason": "Stream HLS offline atau timeout",
                                "roi_polygon": None,
                                "generated_at": now_iso,
                            },
                            indent=2,
                            ensure_ascii=False,
                        ),
                        encoding="utf-8",
                    )
                    print(f"  [{idx:02d}/{len(batch)}] OFFLINE | {ccity} | {cname}")
                    continue
                qres = assess_frame_quality(frame)
                if not qres.is_good:
                    rejected += 1
                    (cache_dir / f"{cid}.json").write_text(
                        json.dumps(
                            {
                                "camera_id": cid,
                                "name": cname,
                                "city": ccity,
                                "status": "bad_quality",
                                "reason": f"{qres.category}: {qres.reason}",
                                "roi_polygon": None,
                                "generated_at": now_iso,
                            },
                            indent=2,
                            ensure_ascii=False,
                        ),
                        encoding="utf-8",
                    )
                    print(f"  [{idx:02d}/{len(batch)}] JELEK   | {ccity} | {cname} ({qres.category})")
                    continue

                if api_calls > 0 and args.delay_sec > 0:
                    time.sleep(args.delay_sec)
                try:
                    model_used, poly, side, reason = query_roi_gemini(frame, api_key, model_chain, cam)
                    api_calls += 1
                except DailyQuotaReachedError as exc:
                    api_calls += 1
                    errors += 1
                    quota_exhausted = True
                    print(f"  [{idx:02d}/{len(batch)}] STOP    | {ccity} | {cname} -> {str(exc)[:140]}")
                    print("[STOP] Kuota aman harian SEMUA model Gemini tercapai. Lanjutkan besok (auto-resume).")
                    break
                except Exception as exc:
                    api_calls += 1
                    errors += 1
                    print(f"  [{idx:02d}/{len(batch)}] ERROR   | {ccity} | {cname} -> {str(exc)[:140]}")
                    continue

                rec = {
                    "camera_id": cid,
                    "name": cname,
                    "city": ccity,
                    "status": "roi_ok" if poly is not None else "skipped",
                    "model_used": model_used,
                    "side": side,
                    "reason": reason,
                    "roi_polygon": poly,
                    "generated_at": now_iso,
                }
                (cache_dir / f"{cid}.json").write_text(json.dumps(rec, indent=2, ensure_ascii=False), encoding="utf-8")

                if poly is not None:
                    ok_roi += 1
                    n_zones = len(unpack_roi_polygons(poly))
                    vis = render_roi_preview(frame, poly, f"{ccity} - {cname}", side=side)
                    cv2.imwrite(str(prev_dir / f"{cid}.jpg"), vis, [cv2.IMWRITE_JPEG_QUALITY, 88])
                    print(f"  [{idx:02d}/{len(batch)}] ROI OK  | {ccity} | {cname} ({side}, {n_zones} zona) -> {reason[:60]}")
                else:
                    rejected += 1
                    print(f"  [{idx:02d}/{len(batch)}] SKIP    | {ccity} | {cname} -> {reason[:70]}")

            if quota_exhausted:
                break
            if b_idx + 1 < total_batches and args.batch_pause_sec > 0:
                print(
                    f"[Batch #{b_idx + 1} selesai] kumulatif: roi_ok={ok_roi} | skip/jelek={rejected} "
                    f"| offline={offline} | err={errors} | jeda {args.batch_pause_sec:.0f}s..."
                )
                time.sleep(args.batch_pause_sec)
    except KeyboardInterrupt:
        print("\n[Dihentikan] Progres batch sudah tersimpan otomatis di cache (tinggal jalankan ulang untuk lanjut).")

    if args.apply and ok_roi > 0:
        updated, skipped = apply_cached_rois_to_catalog(
            args.catalog, cache_dir, args.backup_path, force=args.force
        )
        print(f"\n[OK] {updated} kamera ditulis ke {args.catalog} (dilewati={skipped}). Backup: {args.backup_path}")
    else:
        print(f"\n[DRY-RUN] Preview tersimpan di: {prev_dir}")
        print("          Review preview dulu (hapus file JSON di cache/ kalau ada yang meleset), lalu jalankan:")
        print("          .\\AI-Patra\\.venv\\Scripts\\python.exe AI-Patra/auto_roi_trotoar.py --apply-from-cache")

    print(
        f"Ringkasan: roi_ok={ok_roi} | skip/jelek={rejected} | offline={offline} "
        f"| errors={errors} | api_calls={api_calls}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
