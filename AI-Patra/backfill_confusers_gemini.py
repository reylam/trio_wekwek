"""
PATRA | Backfill Label Confuser (kelas 1..6) pada Dataset Lama Tanpa Mengubah Box PKL (kelas 0).

Tujuan:
Melengkapi 272 gambar lama (`dataset/train` + `dataset/valid`) dengan box confuser non-PKL
(`1: traffic_barrier`, `2: street_furniture`, `3: motorcycle_rider`, `4: light_glare`,
`5: roadside_pole_box`, `6: becak`) lewat Gemini Vision agar konsisten dengan hasil panen baru.

Pengaman wajib:
1. LOCK kelas 0 (`Gerobak`): seluruh baris `0 ...` yang sudah ada TIDAK pernah diubah/dihapus.
2. ANTI-OVERLAP (`--max-pkl-iou 0.35`): box confuser dari Gemini yang bertabrakan dengan box `0`
   otomatis ditolak agar Gerobak PKL tidak pernah salah dilabeli sebagai becak/furniture.
3. DRY-RUN + PREVIEW: secara default hanya membuat cache JSON & gambar preview berwarna di
   `AI-Patra/.audit_cache/confuser_backfill/previews/` untuk audit visual sebelum `--apply`.
4. BACKUP & REVERT: `--apply` selalu mem-backup label asli ke
   `AI-Patra/dataset_quarantine/label_backup_confuser_backfill/` dan bisa dibatalkan lewat `--revert`.
5. RATE LIMIT AMAN: memakai `CCTV-Harvester/gemini_rate.py` (RPM + TPM + RPD per model + auto-fallback).

Contoh penggunaan (jalankan SAAT harvester sedang tidak aktif / pakai --env-file terpisah):
  .\AI-Patra\.venv\Scripts\python.exe AI-Patra/backfill_confusers_gemini.py                     # dry-run + preview
  .\AI-Patra\.venv\Scripts\python.exe AI-Patra/backfill_confusers_gemini.py --apply-from-cache  # terapkan dari cache setelah cek preview
  .\AI-Patra\.venv\Scripts\python.exe AI-Patra/backfill_confusers_gemini.py --revert            # pulihkan label asli
"""

from __future__ import annotations

import argparse
import csv
import json
import shutil
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import requests

AI_ROOT = Path(__file__).resolve().parent
REPO_ROOT = AI_ROOT.parent
sys.path.insert(0, str(REPO_ROOT / "CCTV-Harvester"))

from config import (  # noqa: E402
    CLASS_COLORS_BGR,
    PKL_CLASS_ID,
    YOLO_CLASS_NAMES,
    get_gemini_api_key,
    get_gemini_model_chain,
    load_dotenv_file,
    resolve_class_id,
)
from gemini_labeler import (  # noqa: E402
    GEMINI_ENDPOINT_TEMPLATE,
    YoloDetection,
    box2d_to_yolo,
    encode_frame_for_gemini,
    extract_json_object,
)
from gemini_rate import (  # noqa: E402
    DailyQuotaReachedError,
    configure_state_dir,
    gemini_post,
    retry_after_sec,
)
from prepare_dataset import DATASET_DIR, IMG_EXTS, write_data_yaml  # noqa: E402

DEFAULT_CACHE_ROOT = AI_ROOT / ".audit_cache" / "confuser_backfill"
DEFAULT_BACKUP_DIR = AI_ROOT / "dataset_quarantine" / "label_backup_confuser_backfill"
DEFAULT_LOG_PATH = AI_ROOT / "curation" / "confuser_backfill_log.csv"

CONFUSER_PROMPT = """Kamu adalah annotator dataset computer vision CCTV jalanan Indonesia.
Pada gambar CCTV ini, objek target PKL ("Gerobak") SUDAH dilabeli terpisah.
Tugasmu HANYA mendeteksi objek PENGGANGGU (confuser non-PKL) berikut yang tampak jelas di trotoar/bahu jalan/pinggir jalan:
- "traffic_barrier": water barrier oranye/kuning, separator jalan beton/plastik, pembatas jalur, traffic cone.
- "street_furniture": bangku taman/galon, tong sampah pinggir jalan, pot tanaman besar, pos polisi/satpam kecil.
- "motorcycle_rider": sepeda motor bersama pengendaranya atau motor yang berhenti/parkir di bahu jalan/trotoar (maks 8 terdekat bila sangat ramai).
- "light_glare": silau lampu jalan/lampu kendaraan atau pantulan cahaya terang di aspal/jalan basah (road_reflection) yang membentuk gumpalan terang mencolok.
- "roadside_pole_box": tiang rambu lalu lintas, rambu jalan, kotak panel listrik/utilitas/box CCTV di pinggir jalan.
- "becak": becak kayuh penumpang maupun becak motor (bentor).

ATURAN WAJIB:
- JANGAN melabeli Gerobak PKL (gerobak jualan bakso/gorengan/kopi/dll). Jika ragu antara gerobak PKL vs objek lain, LEWATI.
- JANGAN melabeli mobil, pickup, truk, bus, angkot, pejalan kaki, bangunan toko, atau pohon.
- Box harus KETAT membungkus objek, tidak terlalu kecil/blob gelap yang tidak jelas.
- Koordinat `box_2d` memakai format Gemini: [ymin, xmin, ymax, xmax] bilangan bulat 0..1000.

Balas HANYA dalam JSON valid tanpa markdown fence:
{
  "detections": [
    {
      "label": "traffic_barrier",
      "confidence": 0.85,
      "box_2d": [ymin, xmin, ymax, xmax],
      "note": "deskripsi singkat"
    }
  ]
}
Jika tidak ada satupun confuser yang jelas, kembalikan {"detections": []}."""


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(
        description="Backfill label confuser (1..6) pada dataset lama sambil mengunci box kelas 0 (Gerobak)."
    )
    p.add_argument("--dataset-dir", type=Path, default=DATASET_DIR)
    p.add_argument("--splits", nargs="+", default=["train", "valid"], choices=("train", "valid", "test"))
    p.add_argument("--cache-root", type=Path, default=DEFAULT_CACHE_ROOT)
    p.add_argument("--backup-dir", type=Path, default=DEFAULT_BACKUP_DIR)
    p.add_argument("--log-path", type=Path, default=DEFAULT_LOG_PATH)
    p.add_argument("--min-conf", type=float, default=0.50, help="Confidence minimal confuser (default: 0.50)")
    p.add_argument("--max-pkl-iou", type=float, default=0.35, help="Tolak confuser jika IoU vs box Gerobak >= nilai ini")
    p.add_argument("--delay-sec", type=float, default=7.5, help="Jeda antar request Gemini (detik, default: 7.5)")
    p.add_argument("--max-images", type=int, default=0, help="Batasi jumlah gambar diproses sesi ini (0 = semua)")
    p.add_argument("--model", type=str, default="", help="Override model Gemini utama")
    p.add_argument("--env-file", type=Path, default=None, help="Opsional: file .env terpisah (API key berbeda dari harvester)")
    p.add_argument("--rate-state-dir", type=Path, default=None, help="Opsional: folder state rate limiter terpisah")
    p.add_argument("--force", action="store_true", help="Panggil ulang Gemini meski cache JSON sudah ada")
    p.add_argument("--apply", action="store_true", help="Terapkan hasil (dengan backup otomatis) ke dataset/<split>/labels/")
    p.add_argument("--apply-from-cache", action="store_true", help="Terapkan hanya dari cache yang sudah ada (0 panggilan Gemini)")
    p.add_argument("--revert", action="store_true", help="Batalkan backfill dan pulihkan label asli dari backup")
    return p.parse_args()


def parse_existing_labels(lbl_path: Path) -> tuple[list[tuple[float, float, float, float]], list[str]]:
    """Baca file label YOLO: kembalikan (daftar bbox kelas 0, daftar baris kelas 0 asli yang dikunci).

    Baris kelas > 0 (jika pernah di-backfill sebelumnya) tidak ikut dikunci agar re-run idempoten.
    """
    if not lbl_path.exists():
        return [], []
    pkl_boxes: list[tuple[float, float, float, float]] = []
    locked_lines: list[str] = []
    for raw in lbl_path.read_text(encoding="utf-8").splitlines():
        parts = raw.split()
        if len(parts) != 5:
            continue
        try:
            cls_id = int(float(parts[0]))
            cx, cy, w, h = (float(v) for v in parts[1:])
        except ValueError:
            continue
        if cls_id == PKL_CLASS_ID:
            pkl_boxes.append((cx, cy, w, h))
            locked_lines.append(f"0 {cx:.6f} {cy:.6f} {w:.6f} {h:.6f}")
    return pkl_boxes, locked_lines


def has_existing_confusers(lbl_path: Path) -> bool:
    """True jika file label sudah memiliki minimal 1 box kelas confuser (> 0)."""
    if not lbl_path.exists():
        return False
    for raw in lbl_path.read_text(encoding="utf-8").splitlines():
        parts = raw.split()
        if len(parts) != 5:
            continue
        try:
            if int(float(parts[0])) > PKL_CLASS_ID:
                return True
        except ValueError:
            continue
    return False


def box_iou_yolo(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ax1, ay1, ax2, ay2 = a[0] - a[2] / 2, a[1] - a[3] / 2, a[0] + a[2] / 2, a[1] + a[3] / 2
    bx1, by1, bx2, by2 = b[0] - b[2] / 2, b[1] - b[3] / 2, b[0] + b[2] / 2, b[1] + b[3] / 2
    inter = max(0.0, min(ax2, bx2) - max(ax1, bx1)) * max(0.0, min(ay2, by2) - max(ay1, by1))
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, a[2] * a[3])
    area_b = max(0.0, b[2] * b[3])
    return inter / max(1e-9, area_a + area_b - inter)


def filter_confusers_against_pkl(
    confusers: list[dict[str, Any]],
    pkl_boxes: list[tuple[float, float, float, float]],
    *,
    max_pkl_iou: float = 0.35,
    min_conf: float = 0.50,
) -> tuple[list[dict[str, Any]], int]:
    """Pertahankan HANYA confuser kelas 1..6 yang lolos threshold dan tidak bertabrakan dengan box Gerobak (0)."""
    kept: list[dict[str, Any]] = []
    dropped_overlap = 0
    for d in confusers:
        cid = int(d.get("class_id", -1))
        if cid <= PKL_CLASS_ID or cid >= len(YOLO_CLASS_NAMES):
            continue
        if float(d.get("confidence", 0.0)) < min_conf:
            continue
        cand = (float(d["cx"]), float(d["cy"]), float(d["w"]), float(d["h"]))
        if any(box_iou_yolo(cand, pkl) >= max_pkl_iou for pkl in pkl_boxes):
            dropped_overlap += 1
            continue
        kept.append(d)
    return kept, dropped_overlap


def parse_confuser_response(raw_text: str, min_conf: float = 0.50) -> list[YoloDetection]:
    """Parse respons JSON Gemini khusus kelas confuser 1..6 (kelas 0 Gerobak selalu diabaikan)."""
    data = extract_json_object(raw_text)
    raw_dets = data.get("detections") or []
    out: list[YoloDetection] = []
    if not isinstance(raw_dets, list):
        return out
    for item in raw_dets:
        if not isinstance(item, dict):
            continue
        cid = resolve_class_id(str(item.get("label", "")), single_class=False)
        if cid is None or cid == PKL_CLASS_ID:
            continue
        try:
            conf = max(0.0, min(1.0, float(item.get("confidence", 0.75))))
        except (TypeError, ValueError):
            conf = 0.75
        if conf < min_conf:
            continue
        conv = box2d_to_yolo(item.get("box_2d"))
        if conv is None:
            continue
        cx, cy, w, h, clamped = conv
        out.append(
            YoloDetection(
                class_id=cid,
                class_name=YOLO_CLASS_NAMES[cid],
                confidence=round(conf, 3),
                cx=round(cx, 6),
                cy=round(cy, 6),
                w=round(w, 6),
                h=round(h, 6),
                box_2d=clamped,
                note=str(item.get("note", "")).strip(),
            )
        )
    return out


def query_confusers_gemini(
    frame: np.ndarray,
    api_key: str,
    model_chain: list[str],
    min_conf: float = 0.50,
    timeout_sec: int = 35,
) -> tuple[str, list[YoloDetection]]:
    img_b64 = encode_frame_for_gemini(frame)
    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"text": CONFUSER_PROMPT},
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
                    return model, parse_confuser_response(raw_text, min_conf=min_conf)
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


def render_backfill_preview(
    frame: np.ndarray,
    pkl_boxes: list[tuple[float, float, float, float]],
    confusers: list[dict[str, Any]],
    title: str,
) -> np.ndarray:
    """Gambar box Gerobak terkunci (merah tebal) + box confuser baru (warna per kelas) untuk audit visual."""
    vis = frame.copy()
    h, w = vis.shape[:2]

    def _draw(cx: float, cy: float, bw: float, bh: float, color: tuple[int, int, int], text: str, thick: int) -> None:
        x1 = max(0, int(round((cx - bw / 2.0) * w)))
        y1 = max(0, int(round((cy - bh / 2.0) * h)))
        x2 = min(w - 1, int(round((cx + bw / 2.0) * w)))
        y2 = min(h - 1, int(round((cy + bh / 2.0) * h)))
        cv2.rectangle(vis, (x1, y1), (x2, y2), color, thick)
        (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
        top_y = max(th + 6, y1)
        cv2.rectangle(vis, (x1, top_y - th - 6), (x1 + tw + 6, top_y), color, -1)
        cv2.putText(vis, text, (x1 + 3, top_y - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)

    for d in confusers:
        cid = int(d["class_id"])
        name = str(d.get("class_name") or YOLO_CLASS_NAMES[cid])
        _draw(
            float(d["cx"]),
            float(d["cy"]),
            float(d["w"]),
            float(d["h"]),
            CLASS_COLORS_BGR.get(cid, (180, 180, 180)),
            f"{name} {float(d.get('confidence', 0.0)):.2f}",
            2,
        )
    for cx, cy, bw, bh in pkl_boxes:
        _draw(cx, cy, bw, bh, CLASS_COLORS_BGR[PKL_CLASS_ID], "Gerobak [LOCK]", 3)

    banner = np.full((30, w, 3), (20, 28, 42), dtype=np.uint8)
    txt = f"{title[:44]} | PKL(lock)={len(pkl_boxes)} | +CONF={len(confusers)}"
    cv2.putText(banner, txt, (8, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (240, 244, 250), 1, cv2.LINE_AA)
    return np.vstack([banner, vis])


def apply_backfill_to_label(
    lbl_path: Path,
    backup_path: Path,
    confusers: list[dict[str, Any]],
    *,
    max_pkl_iou: float = 0.35,
    min_conf: float = 0.50,
) -> tuple[int, int, int]:
    """Backup label asli (sekali saja), lalu tulis gabungan box kelas 0 terkunci + confuser 1..6.

    Mengembalikan `(jumlah_pkl_terkunci, jumlah_confuser_ditambah, jumlah_ditolak_overlap)`.
    """
    pkl_boxes, locked_lines = parse_existing_labels(lbl_path)
    kept, dropped = filter_confusers_against_pkl(
        confusers, pkl_boxes, max_pkl_iou=max_pkl_iou, min_conf=min_conf
    )
    if not backup_path.exists():
        backup_path.parent.mkdir(parents=True, exist_ok=True)
        if lbl_path.exists():
            shutil.copy2(lbl_path, backup_path)
        else:
            backup_path.write_text("", encoding="utf-8")

    conf_lines = [
        f"{int(d['class_id'])} {float(d['cx']):.6f} {float(d['cy']):.6f} {float(d['w']):.6f} {float(d['h']):.6f}"
        for d in kept
    ]
    all_lines = locked_lines + conf_lines
    lbl_path.write_text(("\n".join(all_lines) + "\n") if all_lines else "", encoding="utf-8")
    return len(locked_lines), len(kept), dropped


def revert_backfill(dataset_dir: Path, backup_dir: Path) -> int:
    """Pulihkan seluruh file label dari backup dan sinkronkan ulang data.yaml."""
    if not backup_dir.exists():
        print(f"[INFO] Folder backup tidak ditemukan: {backup_dir}")
        return 0
    restored = 0
    for split_dir in sorted(backup_dir.iterdir()):
        if not split_dir.is_dir():
            continue
        dst_lbl_dir = dataset_dir / split_dir.name / "labels"
        if not dst_lbl_dir.exists():
            continue
        for bkp in sorted(split_dir.glob("*.txt")):
            shutil.copy2(bkp, dst_lbl_dir / bkp.name)
            restored += 1
    write_data_yaml(dataset_dir)
    print(f"[OK] Dipulihkan {restored} file label asli & data.yaml disinkronkan.")
    return restored


def main() -> int:
    args = parse_args()
    if args.revert:
        revert_backfill(args.dataset_dir, args.backup_dir)
        return 0

    if args.env_file is not None:
        load_dotenv_file(args.env_file, override=True)
    if args.rate_state_dir is not None:
        configure_state_dir(args.rate_state_dir)

    cache_dir = args.cache_root / "cache"
    prev_root = args.cache_root / "previews"
    cache_dir.mkdir(parents=True, exist_ok=True)

    targets: list[tuple[str, Path, Path]] = []
    for sp in args.splits:
        img_dir = args.dataset_dir / sp / "images"
        lbl_dir = args.dataset_dir / sp / "labels"
        if not img_dir.exists():
            continue
        for img in sorted(img_dir.iterdir()):
            if img.is_file() and img.suffix.lower() in IMG_EXTS:
                targets.append((sp, img, lbl_dir / f"{img.stem}.txt"))

    if args.max_images > 0:
        targets = targets[: args.max_images]
    if not targets:
        print("[INFO] Tidak ada gambar ditemukan pada split target.")
        return 0

    api_key = ""
    model_chain: list[str] = []
    if not args.apply_from_cache:
        api_key = get_gemini_api_key()
        model_chain = get_gemini_model_chain(args.model or None)

    do_apply = args.apply or args.apply_from_cache
    mode_label = "APPLY-FROM-CACHE" if args.apply_from_cache else ("APPLY" if args.apply else "DRY-RUN (preview only)")
    print(
        f"[Backfill Confuser] mode={mode_label} | splits={args.splits} | gambar={len(targets)} "
        f"| min_conf={args.min_conf} | max_pkl_iou={args.max_pkl_iou}"
    )

    api_calls = 0
    resumed = 0
    skipped_already_7cls = 0
    missing_cache = 0
    total_conf_added = 0
    total_overlap_dropped = 0
    cls_counts: Counter[str] = Counter()
    log_rows: list[dict[str, Any]] = []

    for idx, (sp, img_path, lbl_path) in enumerate(targets, start=1):
        cache_path = cache_dir / f"{sp}__{img_path.stem}.json"
        record: dict[str, Any] | None = None

        if not args.force and not cache_path.exists() and has_existing_confusers(lbl_path):
            skipped_already_7cls += 1
            continue

        if cache_path.exists() and not args.force:
            record = json.loads(cache_path.read_text(encoding="utf-8"))
            resumed += 1
        elif args.apply_from_cache:
            missing_cache += 1
            continue
        else:
            frame = cv2.imread(str(img_path))
            if frame is None:
                continue
            if api_calls > 0 and args.delay_sec > 0:
                time.sleep(args.delay_sec)
            try:
                model_used, dets = query_confusers_gemini(
                    frame=frame,
                    api_key=api_key,
                    model_chain=model_chain,
                    min_conf=args.min_conf,
                )
            except Exception as exc:
                print(f"  [{idx:03d}/{len(targets)}] ERROR | {sp}/{img_path.name} -> {exc}")
                api_calls += 1
                continue
            api_calls += 1
            record = {
                "split": sp,
                "image": img_path.name,
                "model_used": model_used,
                "labeled_at": datetime.now(timezone.utc).isoformat(),
                "detections": [d.to_dict() for d in dets],
            }
            cache_path.write_text(json.dumps(record, indent=2, ensure_ascii=False), encoding="utf-8")

        pkl_boxes, _ = parse_existing_labels(lbl_path)
        kept, dropped = filter_confusers_against_pkl(
            record.get("detections") or [],
            pkl_boxes,
            max_pkl_iou=args.max_pkl_iou,
            min_conf=args.min_conf,
        )
        total_overlap_dropped += dropped
        for d in kept:
            cls_counts[YOLO_CLASS_NAMES[int(d["class_id"])]] += 1

        # Render preview untuk setiap gambar yang punya confuser (atau baru diproses)
        if kept:
            prev_dir = prev_root / sp
            prev_dir.mkdir(parents=True, exist_ok=True)
            prev_path = prev_dir / f"{img_path.stem}.jpg"
            if not prev_path.exists() or args.force:
                frame = cv2.imread(str(img_path))
                if frame is not None:
                    vis = render_backfill_preview(frame, pkl_boxes, kept, img_path.stem)
                    cv2.imwrite(str(prev_path), vis, [cv2.IMWRITE_JPEG_QUALITY, 88])

        if do_apply:
            bkp_path = args.backup_dir / sp / lbl_path.name
            n_pkl, n_conf, n_drop = apply_backfill_to_label(
                lbl_path,
                bkp_path,
                record.get("detections") or [],
                max_pkl_iou=args.max_pkl_iou,
                min_conf=args.min_conf,
            )
            total_conf_added += n_conf
            log_rows.append(
                {
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "split": sp,
                    "image": img_path.name,
                    "pkl_locked": n_pkl,
                    "confusers_added": n_conf,
                    "overlap_dropped": n_drop,
                    "model_used": record.get("model_used", ""),
                }
            )
        else:
            total_conf_added += len(kept)

        if idx % 20 == 0 or idx == len(targets):
            print(
                f"  [{idx:03d}/{len(targets)}] api={api_calls} resume={resumed} "
                f"| +conf={total_conf_added} | overlap_ditolak={total_overlap_dropped}"
            )

    if do_apply:
        if log_rows:
            args.log_path.parent.mkdir(parents=True, exist_ok=True)
            with args.log_path.open("w", encoding="utf-8", newline="") as f:
                w = csv.DictWriter(
                    f,
                    fieldnames=["timestamp", "split", "image", "pkl_locked", "confusers_added", "overlap_dropped", "model_used"],
                )
                w.writeheader()
                w.writerows(log_rows)
        write_data_yaml(args.dataset_dir)
        print(f"\n[OK] Applied! Label ditulis & data.yaml disinkronkan. Backup: {args.backup_dir}")
    else:
        print(f"\n[DRY-RUN] Preview tersimpan di: {prev_root}")
        print("          Review preview dulu, lalu terapkan tanpa panggil API lagi:")
        print("          .\\AI-Patra\\.venv\\Scripts\\python.exe AI-Patra/backfill_confusers_gemini.py --apply-from-cache")

    print(
        f"Ringkasan: api_calls={api_calls} | resumed={resumed} | missing_cache={missing_cache} "
        f"| confuser_total={total_conf_added} | ditolak_overlap_pkl={total_overlap_dropped}"
    )
    if cls_counts:
        print("Distribusi confuser:", dict(cls_counts.most_common()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
