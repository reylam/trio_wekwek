"""
PATRA | Pemulihan Selektif & Relabel Terverifikasi Visual dari Karantina v10 (v10b).

Memulihkan gambar berkualitas baik dari `AI-Patra/dataset_quarantine/v10_cleanup/`
berdasarkan `AI-Patra/curation/dataset_relabel_v10b.json`:
- `restore_positive`     : dipulihkan dengan koordinat YOLO baru hasil verifikasi visual 2 tahap.
- `restore_hard_negative`: dipulihkan sebagai hard negative bersih (`.txt` kosong 0 byte).
- Gambar `poor_quality` dan gambar padat/ambigu tetap dipertahankan di karantina.

Aman & dapat dibatalkan (`--revert`) melalui `AI-Patra/curation/v10b_recovery_log.csv`
dan `AI-Patra/dataset_quarantine/label_backup_v10b/`.
"""

from __future__ import annotations

import argparse
import csv
import json
import shutil
import sys
from pathlib import Path
from typing import Any

AI_ROOT = Path(__file__).resolve().parent
if str(AI_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_ROOT))

from cleanup_dataset_v10 import (
    CLASS_NAMES,
    DEFAULT_CURATION_DIR,
    DEFAULT_DATASET_DIR,
    DEFAULT_QUAR_ROOT,
    IMG_EXTS,
    SPLITS,
    build_clean_stem,
    dedupe_yolo_boxes,
    verify_cleaned_dataset,
    write_yolo_boxes,
)

DEFAULT_RELABEL_MANIFEST = DEFAULT_CURATION_DIR / "dataset_relabel_v10b.json"


def _collect_existing_stems(dataset_dir: Path) -> set[str]:
    stems: set[str] = set()
    for sp in SPLITS:
        img_d = dataset_dir / sp / "images"
        if not img_d.exists():
            continue
        for p in img_d.iterdir():
            if p.is_file() and p.suffix.lower() in IMG_EXTS:
                stems.add(p.stem)
    return stems


def _validate_boxes(boxes: list[list[float]], stem: str) -> list[list[float]]:
    validated: list[list[float]] = []
    for box in boxes:
        if len(box) != 5:
            raise ValueError(f"Box harus 5 kolom di {stem}: {box}")
        cid = int(box[0])
        cx, cy, bw, bh = [float(v) for v in box[1:]]
        if cid not in CLASS_NAMES:
            raise ValueError(f"class_id tidak valid ({cid}) di {stem}")
        if not (0.0 <= cx <= 1.0 and 0.0 <= cy <= 1.0 and 0.0 < bw <= 1.0 and 0.0 < bh <= 1.0):
            raise ValueError(f"Koordinat bbox di luar batas 0..1 pada {stem}: {box}")
        validated.append([float(cid), cx, cy, bw, bh])
    return dedupe_yolo_boxes(validated, iou_thr=0.90)


def apply_relabel_v10b(
    manifest_path: Path,
    dataset_dir: Path,
    quar_root: Path,
    curation_dir: Path,
    write: bool = False,
) -> dict[str, int]:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    version = manifest.get("version", "v10b")
    quar_clean_dir = quar_root / "v10_cleanup"
    backup_dir = quar_root / f"label_backup_{version}"
    log_path = curation_dir / f"{version}_recovery_log.csv"
    mode_lbl = "APPLY" if write else "DRY-RUN"

    used_stems = _collect_existing_stems(dataset_dir)
    restored_pos = 0
    restored_neg = 0
    restored_boxes = 0
    skipped_missing = 0
    log_rows: list[list[str]] = []

    print(f"=== RELABEL RECOVERY {version.upper()} [{mode_lbl}] ===")

    entries: list[tuple[str, dict[str, Any]]] = [
        ("positive", item) for item in manifest.get("restore_positive", [])
    ] + [
        ("hard_negative", item) for item in manifest.get("restore_hard_negative", [])
    ]

    for kind, item in entries:
        sp = item["split"]
        if sp not in ("train", "valid"):
            raise ValueError(f"Pemulihan hanya diizinkan ke train/valid, dapat {sp}")
        cat = item["from_category"]
        old_stem = item["stem"]
        ext = item["ext"]

        boxes = _validate_boxes(item.get("boxes", []), old_stem) if kind == "positive" else []
        if kind == "positive" and not boxes:
            raise ValueError(f"restore_positive harus punya >=1 box valid: {old_stem}")

        src_img = quar_clean_dir / cat / sp / "images" / f"{old_stem}{ext}"
        src_lbl = quar_clean_dir / cat / sp / "labels" / f"{old_stem}.txt"
        if not src_img.exists():
            clean_candidate = build_clean_stem(old_stem)
            already_active = (dataset_dir / sp / "images" / f"{clean_candidate}{ext}").exists()
            if already_active:
                print(f"[ok   {kind:13s}] sudah aktif (idempoten): {clean_candidate[:55]}")
                continue
            print(f"[SKIP {kind:13s}] tidak ditemukan di karantina: {src_img}")
            skipped_missing += 1
            continue

        cand = build_clean_stem(old_stem)
        final_stem = cand
        n = 2
        while final_stem in used_stems:
            final_stem = f"{cand}_v{n}"
            n += 1
        used_stems.add(final_stem)

        dst_img = dataset_dir / sp / "images" / f"{final_stem}{ext}"
        dst_lbl = dataset_dir / sp / "labels" / f"{final_stem}.txt"

        print(f"[RESTORE:{kind:13s}] {sp:5s} <- {cat:19s} | boxes={len(boxes)} | {final_stem[:55]}")
        log_rows.append([kind, cat, sp, old_stem, final_stem, ext, str(len(boxes))])
        if kind == "positive":
            restored_pos += 1
            restored_boxes += len(boxes)
        else:
            restored_neg += 1

        if write:
            dst_img.parent.mkdir(parents=True, exist_ok=True)
            dst_lbl.parent.mkdir(parents=True, exist_ok=True)
            if src_lbl.exists():
                b_lbl = backup_dir / sp / f"{old_stem}.txt"
                if not b_lbl.exists():
                    b_lbl.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src_lbl, b_lbl)
                src_lbl.unlink()
            shutil.move(str(src_img), str(dst_img))
            write_yolo_boxes(dst_lbl, boxes)

    if write and log_rows:
        curation_dir.mkdir(parents=True, exist_ok=True)
        existing_rows: list[list[str]] = []
        if log_path.exists():
            with log_path.open("r", encoding="utf-8", newline="") as f:
                rdr = list(csv.reader(f))
                if rdr and rdr[0] == ["kind", "from_category", "split", "old_stem", "new_stem", "ext", "boxes"]:
                    existing_rows = rdr[1:]
        seen_new = {(r[2], r[4]) for r in existing_rows}
        append_rows = [r for r in log_rows if (r[2], r[4]) not in seen_new]
        with log_path.open("w", encoding="utf-8", newline="") as f:
            w = csv.writer(f)
            w.writerow(["kind", "from_category", "split", "old_stem", "new_stem", "ext", "boxes"])
            w.writerows(existing_rows + append_rows)

    summary = {
        "restored_positive": restored_pos,
        "restored_hard_negative": restored_neg,
        "restored_boxes": restored_boxes,
        "skipped_missing": skipped_missing,
    }
    print(f"Summary ({mode_lbl}): {summary}\n")
    return summary


def revert_relabel_v10b(
    dataset_dir: Path,
    quar_root: Path,
    curation_dir: Path,
    version: str = "v10b",
) -> int:
    log_path = curation_dir / f"{version}_recovery_log.csv"
    quar_clean_dir = quar_root / "v10_cleanup"
    backup_dir = quar_root / f"label_backup_{version}"
    if not log_path.exists():
        print("[REVERT] Log recovery tidak ditemukan; tidak ada yang dikembalikan.")
        return 0

    reverted = 0
    with log_path.open("r", encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        cat, sp, old_s, new_s, ext = r["from_category"], r["split"], r["old_stem"], r["new_stem"], r["ext"]
        cur_img = dataset_dir / sp / "images" / f"{new_s}{ext}"
        cur_lbl = dataset_dir / sp / "labels" / f"{new_s}.txt"
        q_img = quar_clean_dir / cat / sp / "images" / f"{old_s}{ext}"
        q_lbl = quar_clean_dir / cat / sp / "labels" / f"{old_s}.txt"
        b_lbl = backup_dir / sp / f"{old_s}.txt"
        if cur_img.exists():
            q_img.parent.mkdir(parents=True, exist_ok=True)
            q_lbl.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(cur_img), str(q_img))
            if b_lbl.exists():
                shutil.copy2(b_lbl, q_lbl)
                if cur_lbl.exists():
                    cur_lbl.unlink()
            elif cur_lbl.exists():
                shutil.move(str(cur_lbl), str(q_lbl))
            reverted += 1

    if backup_dir.exists():
        shutil.rmtree(backup_dir)
    log_path.unlink()
    print(f"[REVERT {version.upper()} OK] {reverted} gambar dikembalikan ke karantina.")
    return reverted


def main() -> int:
    p = argparse.ArgumentParser(description="Restore & relabel verified samples from v10 quarantine (v10b)")
    p.add_argument("--manifest", type=Path, default=DEFAULT_RELABEL_MANIFEST)
    p.add_argument("--dataset-dir", type=Path, default=DEFAULT_DATASET_DIR)
    p.add_argument("--quar-root", type=Path, default=DEFAULT_QUAR_ROOT)
    p.add_argument("--curation-dir", type=Path, default=DEFAULT_CURATION_DIR)
    p.add_argument("--apply", action="store_true", help="Terapkan pemulihan & relabel (default dry-run)")
    p.add_argument("--revert", action="store_true", help="Kembalikan pemulihan v10b ke karantina")
    args = p.parse_args()

    if args.revert:
        revert_relabel_v10b(args.dataset_dir, args.quar_root, args.curation_dir, version="v10b")
        ok, _ = verify_cleaned_dataset(args.dataset_dir)
        return 0 if ok else 1

    apply_relabel_v10b(args.manifest, args.dataset_dir, args.quar_root, args.curation_dir, write=args.apply)
    if args.apply:
        ok, _ = verify_cleaned_dataset(args.dataset_dir)
        return 0 if ok else 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
