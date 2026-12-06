"""
PATRA | Helper Impor Manual Hard-Negative (Screenshot False Positive -> GT=0).

Mengubah screenshot FP yang bersih (tanpa overlay UI/kotak YOLO) dari `AI-Patra/manual_fp_inbox/`
menjadi sampel Hard Negative terstandarisasi di `AI-Patra/dataset/train/` (`<new_stem>.jpg` + `.txt` 0 byte),
lengkap dengan pengecekan gambar korup/resolusi minimum, anti camera-leakage vs `valid`/`test`,
pengarsipan file asal, dan pencatatan audit CSV.

Penggunaan:
  python AI-Patra/add_hard_negatives.py                                          # dry-run semua isi inbox
  python AI-Patra/add_hard_negatives.py --apply                                  # impor semua sekaligus (tanpa perlu city/camera)
  python AI-Patra/add_hard_negatives.py --city semarang --camera bukit_sari --apply  # mode spesifik 1 kamera
"""

from __future__ import annotations

import argparse
import csv
import re
import shutil
import sys
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import cv2

AI_ROOT = Path(__file__).resolve().parent
DEFAULT_SRC_DIR = AI_ROOT / "manual_fp_inbox"
DEFAULT_DATASET_DIR = AI_ROOT / "dataset"
DEFAULT_ARCHIVE_DIR = AI_ROOT / "dataset_quarantine" / "manual_fp_imported"
DEFAULT_LOG_PATH = AI_ROOT / "curation" / "manual_fp_log.csv"
IMG_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def slugify_city(raw: str) -> str:
    """Normalisasi nama kota ke slug lowercase [a-z0-9-]."""
    slug = re.sub(r"[^a-z0-9-]+", "-", raw.strip().lower())
    slug = re.sub(r"-{2,}", "-", slug).strip("-")
    if not slug:
        raise ValueError(f"Nama kota tidak valid setelah normalisasi: {raw!r}")
    return slug


def slugify_camera(raw: str) -> str:
    """Normalisasi nama kamera ke slug lowercase [a-z0-9_-]."""
    slug = re.sub(r"[^a-z0-9_-]+", "_", raw.strip().lower())
    slug = re.sub(r"_{2,}", "_", slug).strip("_-")
    if not slug:
        raise ValueError(f"Nama kamera tidak valid setelah normalisasi: {raw!r}")
    return slug


def extract_camera_group(stem: str) -> str:
    """Ambil ID kamera CCTV unik sebelum timestamp (identik dengan prepare_dataset.py)."""
    orig = stem.split(".rf.")[0]
    m = re.match(r"^(.+?)_20\d{6}(?:_?\d{6})", orig)
    if m:
        return m.group(1)
    prefix = orig.split("_")[0].strip().lower()
    return f"noncctv_{prefix}"


def collect_protected_camera_groups(dataset_dir: Path) -> set[str]:
    """Kumpulkan semua grup kamera yang sudah ada di split valid dan test."""
    protected: set[str] = set()
    for split in ("valid", "test"):
        img_dir = dataset_dir / split / "images"
        if not img_dir.is_dir():
            continue
        for p in img_dir.iterdir():
            if p.is_file() and p.suffix.lower() in IMG_EXTS:
                protected.add(extract_camera_group(p.stem))
    return protected


def resolve_file_city_camera(
    img_path: Path,
    src_dir: Path,
    default_city: str | None,
    default_camera: str | None,
) -> tuple[str, str]:
    """Tentukan pasangan slug (city, camera) dari folder relatif, pola nama file, atau fallback aman."""
    rel = img_path.relative_to(src_dir)
    if len(rel.parts) >= 3:
        raw_city = default_city if default_city is not None else rel.parts[0]
        raw_camera = default_camera if default_camera is not None else rel.parts[1]
        return slugify_city(raw_city), slugify_camera(raw_camera)

    if len(rel.parts) == 2:
        raw_city = default_city if default_city is not None else "umum"
        raw_camera = default_camera if default_camera is not None else rel.parts[0]
        return slugify_city(raw_city), slugify_camera(raw_camera)

    if default_city is None and default_camera is None and "__" in img_path.stem:
        city_part, rest = img_path.stem.split("__", 1)
        cam_part = rest.split("_", 1)[0] if "_" in rest else rest
        try:
            return slugify_city(city_part), slugify_camera(cam_part)
        except ValueError:
            pass

    return slugify_city(default_city or "umum"), slugify_camera(default_camera or "inbox")


def _next_unique_stem(
    camera_group: str,
    ts: datetime,
    existing_stems: set[str],
) -> tuple[str, datetime]:
    """Hasilkan stem `<city>__manual_<camera>_<YYYYMMDD>_<HHMMSS>` yang belum dipakai."""
    cur = ts
    while True:
        stem = f"{camera_group}_{cur:%Y%m%d}_{cur:%H%M%S}"
        if stem not in existing_stems:
            existing_stems.add(stem)
            return stem, cur + timedelta(seconds=1)
        cur += timedelta(seconds=1)


def _archive_destination(archive_dir: Path, src_name: str, new_stem: str) -> Path:
    dest = archive_dir / src_name
    if not dest.exists():
        return dest
    src_path = Path(src_name)
    return archive_dir / f"{new_stem}_{src_path.stem}{src_path.suffix}"


def _prune_empty_subdirs(src_dir: Path) -> None:
    """Hapus subfolder kosong yang tersisa di dalam src_dir setelah impor (src_dir tetap utuh)."""
    if not src_dir.is_dir():
        return
    subdirs = sorted(
        (d for d in src_dir.rglob("*") if d.is_dir()),
        key=lambda p: len(p.parts),
        reverse=True,
    )
    for d in subdirs:
        if not any(d.iterdir()):
            d.rmdir()


def read_sidecar_label(img_path: Path) -> tuple[str, str | None]:
    """Label opsional `<nama>.txt` di samping screenshot (frame yang JUGA berisi PKL asli).

    Kembalikan (isi_label_ternormalisasi, alasan_tolak). Tanpa file -> ("", None) = GT kosong.
    Box FP (separator, becak, dll.) cukup TIDAK dilabeli; hanya PKL asli yang ditulis.
    """
    lbl = img_path.with_suffix(".txt")
    if not lbl.is_file():
        return "", None
    lines: list[str] = []
    for i, raw in enumerate(lbl.read_text(encoding="utf-8").splitlines(), 1):
        parts = raw.split()
        if not parts:
            continue
        if len(parts) != 5:
            return "", f"{lbl.name} baris {i}: harus 5 angka 'cls cx cy w h'"
        try:
            cls = int(float(parts[0]))
            cx, cy, w, h = (float(v) for v in parts[1:])
        except ValueError:
            return "", f"{lbl.name} baris {i}: bukan angka"
        if cls != 0:
            return "", f"{lbl.name} baris {i}: kelas harus 0 (PKL)"
        if not all(0.0 <= v <= 1.0 for v in (cx, cy, w, h)) or w <= 0 or h <= 0:
            return "", f"{lbl.name} baris {i}: koordinat harus ternormalisasi 0..1"
        lines.append(f"0 {cx:.6f} {cy:.6f} {w:.6f} {h:.6f}")
    return ("\n".join(lines) + "\n") if lines else "", None


def _append_csv_rows(log_path: Path, rows: list[dict[str, Any]]) -> None:
    if not rows:
        return
    log_path.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = ["timestamp", "city", "camera", "original_file", "new_stem", "width", "height", "pkl_boxes"]
    needs_header = not log_path.exists() or log_path.stat().st_size == 0
    with log_path.open("a", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        if needs_header:
            writer.writeheader()
        writer.writerows(rows)


def import_hard_negatives(
    city: str | None = None,
    camera: str | None = None,
    src_dir: Path = DEFAULT_SRC_DIR,
    dataset_dir: Path = DEFAULT_DATASET_DIR,
    archive_dir: Path = DEFAULT_ARCHIVE_DIR,
    log_path: Path = DEFAULT_LOG_PATH,
    apply: bool = False,
    min_width: int = 320,
    min_height: int = 180,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Validasi dan impor screenshot FP bersih dari src_dir menjadi sampel train/."""
    explicit_mode = city is not None and camera is not None
    default_city = slugify_city(city) if city is not None else None
    default_camera = slugify_camera(camera) if camera is not None else None
    protected_groups = collect_protected_camera_groups(dataset_dir)

    if explicit_mode:
        assert default_city is not None and default_camera is not None
        explicit_group = f"{default_city}__manual_{default_camera}"
        if explicit_group in protected_groups:
            raise ValueError(
                f"Camera leakage terdeteksi: grup '{explicit_group}' sudah ada di valid/ atau test/. "
                "Gunakan nama kamera lain atau pisahkan split dengan benar."
            )
        src_files = (
            sorted(p for p in src_dir.iterdir() if p.is_file() and p.suffix.lower() in IMG_EXTS)
            if src_dir.is_dir()
            else []
        )
    else:
        explicit_group = (
            f"{default_city}__manual_{default_camera}"
            if (default_city and default_camera)
            else "auto"
        )
        src_files = (
            sorted(p for p in src_dir.rglob("*") if p.is_file() and p.suffix.lower() in IMG_EXTS)
            if src_dir.is_dir()
            else []
        )

    if not src_files:
        return {
            "status": "empty",
            "city": default_city or "auto",
            "camera": default_camera or "auto",
            "camera_group": explicit_group,
            "apply": apply,
            "found": 0,
            "valid": 0,
            "rejected": 0,
            "imported": 0,
            "imported_files": [],
            "rejected_files": [],
        }

    train_img_dir = dataset_dir / "train" / "images"
    train_lbl_dir = dataset_dir / "train" / "labels"
    existing_stems: set[str] = set()
    if train_img_dir.is_dir():
        existing_stems = {p.stem for p in train_img_dir.iterdir() if p.is_file()}

    cur_ts = now or datetime.now()
    valid_items: list[dict[str, Any]] = []
    rejected_items: list[dict[str, str]] = []
    seen_groups: set[tuple[str, str, str]] = set()

    for img_path in src_files:
        rel_name = img_path.relative_to(src_dir).as_posix() if not explicit_mode else img_path.name
        if explicit_mode:
            assert default_city is not None and default_camera is not None
            file_city, file_camera = default_city, default_camera
            camera_group = explicit_group
        else:
            try:
                file_city, file_camera = resolve_file_city_camera(
                    img_path, src_dir, default_city, default_camera
                )
            except ValueError as exc:
                rejected_items.append({"file": rel_name, "reason": str(exc)})
                continue
            camera_group = f"{file_city}__manual_{file_camera}"
            if camera_group in protected_groups:
                rejected_items.append(
                    {
                        "file": rel_name,
                        "reason": f"camera leakage: grup '{camera_group}' sudah ada di valid/ atau test/",
                    }
                )
                continue

        frame = cv2.imread(str(img_path))
        if frame is None:
            rejected_items.append({"file": rel_name, "reason": "file korup / tidak terbaca OpenCV"})
            continue
        height, width = frame.shape[:2]
        if width < min_width or height < min_height:
            rejected_items.append(
                {
                    "file": rel_name,
                    "reason": f"resolusi terlalu kecil ({width}x{height} < {min_width}x{min_height})",
                }
            )
            continue

        label_text, label_err = read_sidecar_label(img_path)
        if label_err:
            rejected_items.append({"file": rel_name, "reason": label_err})
            continue

        new_stem, cur_ts = _next_unique_stem(camera_group, cur_ts, existing_stems)
        seen_groups.add((file_city, file_camera, camera_group))
        valid_items.append(
            {
                "src_path": img_path,
                "rel_name": rel_name,
                "city": file_city,
                "camera": file_camera,
                "camera_group": camera_group,
                "label_text": label_text,
                "frame": frame,
                "new_stem": new_stem,
                "width": int(width),
                "height": int(height),
            }
        )

    imported_records: list[dict[str, Any]] = []
    if apply and valid_items:
        train_img_dir.mkdir(parents=True, exist_ok=True)
        train_lbl_dir.mkdir(parents=True, exist_ok=True)
        archive_dir.mkdir(parents=True, exist_ok=True)

        csv_rows: list[dict[str, Any]] = []
        run_iso = (now or datetime.now()).isoformat(timespec="seconds")
        for item in valid_items:
            new_stem = item["new_stem"]
            dest_img = train_img_dir / f"{new_stem}.jpg"
            dest_lbl = train_lbl_dir / f"{new_stem}.txt"

            ok = cv2.imwrite(str(dest_img), item["frame"], [cv2.IMWRITE_JPEG_QUALITY, 95])
            if not ok:
                raise RuntimeError(f"Gagal menulis gambar JPEG ke {dest_img}")
            dest_lbl.write_text(item["label_text"], encoding="utf-8")

            src_path: Path = item["src_path"]
            arch_dest = _archive_destination(archive_dir, src_path.name, new_stem)
            shutil.move(str(src_path), str(arch_dest))
            side_lbl = src_path.with_suffix(".txt")
            if side_lbl.is_file():
                shutil.move(str(side_lbl), str(arch_dest.with_suffix(".txt")))

            row = {
                "timestamp": run_iso,
                "city": item["city"],
                "camera": item["camera"],
                "original_file": item["rel_name"],
                "new_stem": new_stem,
                "width": item["width"],
                "height": item["height"],
                "pkl_boxes": item["label_text"].count("\n"),
            }
            csv_rows.append(row)
            imported_records.append(row)

        _append_csv_rows(log_path, csv_rows)
        if not explicit_mode:
            _prune_empty_subdirs(src_dir)

    if explicit_mode:
        assert default_city is not None and default_camera is not None
        out_city, out_camera, out_group = default_city, default_camera, explicit_group
    elif len(seen_groups) == 1:
        out_city, out_camera, out_group = next(iter(seen_groups))
    else:
        out_city = default_city or "auto"
        out_camera = default_camera or "auto"
        out_group = "auto"

    return {
        "status": "applied" if apply else "dry_run",
        "city": out_city,
        "camera": out_camera,
        "camera_group": out_group,
        "apply": apply,
        "found": len(src_files),
        "valid": len(valid_items),
        "rejected": len(rejected_items),
        "imported": len(imported_records),
        "imported_files": imported_records if apply else [
            {
                "city": it["city"],
                "camera": it["camera"],
                "original_file": it["rel_name"],
                "new_stem": it["new_stem"],
                "width": it["width"],
                "height": it["height"],
                "pkl_boxes": it["label_text"].count("\n"),
            }
            for it in valid_items
        ],
        "rejected_files": rejected_items,
    }


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(
        description=(
            "Impor screenshot bersih dari manual_fp_inbox ke dataset/train/ "
            "(tanpa wajib --city/--camera, mendukung batch subfolder maupun file langsung)."
        )
    )
    p.add_argument("--city", default=None, help="Opsional: nama kota default (mis. semarang)")
    p.add_argument("--camera", default=None, help="Opsional: nama/ID kamera default (mis. bukit_sari)")
    p.add_argument("--src", type=Path, default=DEFAULT_SRC_DIR, help="Folder sumber screenshot bersih")
    p.add_argument("--dataset", type=Path, default=DEFAULT_DATASET_DIR, help="Root dataset YOLO")
    p.add_argument("--archive", type=Path, default=DEFAULT_ARCHIVE_DIR, help="Folder arsip file sumber")
    p.add_argument("--log", type=Path, default=DEFAULT_LOG_PATH, help="File CSV log audit")
    p.add_argument("--apply", action="store_true", help="Terapkan impor (default dry-run)")
    p.add_argument("--min-width", type=int, default=320, help="Lebar minimum gambar (px)")
    p.add_argument("--min-height", type=int, default=180, help="Tinggi minimum gambar (px)")
    return p.parse_args()


def main() -> int:
    args = parse_args()
    try:
        res = import_hard_negatives(
            city=args.city,
            camera=args.camera,
            src_dir=args.src,
            dataset_dir=args.dataset,
            archive_dir=args.archive,
            log_path=args.log,
            apply=args.apply,
            min_width=args.min_width,
            min_height=args.min_height,
        )
    except ValueError as exc:
        print(f"[ERR] {exc}", file=sys.stderr)
        return 1

    if res["status"] == "empty":
        print(f"[INFO] Inbox kosong atau belum ada gambar di: {args.src}")
        return 0

    mode = "APPLY" if args.apply else "DRY-RUN"
    group_label = "multi-grup (otomatis)" if res["camera_group"] == "auto" else res["camera_group"]
    print(f"=== MANUAL HARD-NEGATIVE IMPORTER ({mode}) ===")
    print(f"Grup kamera : {group_label}")
    print(f"Ditemukan   : {res['found']} file | Valid: {res['valid']} | Ditolak: {res['rejected']}")

    for item in res["imported_files"]:
        print(
            f"  + {item['original_file']} -> {item['new_stem']}.jpg ({item['width']}x{item['height']}, "
            f"{'GT=0' if not item.get('pkl_boxes') else str(item['pkl_boxes']) + ' PKL asli'})"
        )
    for rej in res["rejected_files"]:
        print(f"  - [SKIP] {rej['file']}: {rej['reason']}")

    if not args.apply:
        print("\nMode dry-run: belum ada file yang dipindahkan/ditulis. Tambahkan --apply untuk menerapkan.")
    else:
        print(f"\nSelesai! {res['imported']} sampel ditambahkan ke {args.dataset / 'train'}.")
        print("Langkah berikutnya:")
        print("  1. python AI-Patra/prepare_dataset.py --verify")
        print("  2. python AI-Patra/kfold_camera.py full")
        print("  3. python AI-Patra/yolo.py --preset v5_960 --data AI-Patra/folds/full/data.yaml --name v11_960_full --eval-split none")
        print("  4. python AI-Patra/export_onnx.py --imgsz 544 960")
    return 0


if __name__ == "__main__":
    sys.exit(main())
