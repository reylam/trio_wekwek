"""
PATRA | Pembersihan, Karantina, Perapian Penamaan, Normalisasi & Audit Dataset (v10).

Fitur:
1. --dry-run (default): pratinjau seluruh perubahan tanpa menyentuh disk.
2. --apply:
   - Backup label asli ke `AI-Patra/dataset_quarantine/label_backup_v10/<split>/`.
   - Hapus bounding box salah/duplikat/unverifiable sesuai `curation/dataset_cleanup_v10.json`.
   - Pindahkan gambar+label yang tidak layak ke `AI-Patra/dataset_quarantine/v10_cleanup/<category>/<split>/`
     (mislabeled / poor_quality / inconsistent_labels) tanpa menghapus permanen.
   - Pindahkan folder staging lama (`dataset_negatif_bersih`, `dataset_pkl`) dari root `dataset/`
     ke `AI-Patra/dataset_quarantine/staging_imports_20261203/`.
   - Rapikan penamaan file secara seragam (`<city>__<camera_slug>_<YYYYMMDD>_<HHMMSS>`) bebas
     `.rf.<hash>` dan terdata di `curation/v10_rename_map.csv`.
   - Normalisasi seluruh label ke format standar YOLO 5-kolom (`0 cx cy w h` 6 desimal,
     dedupe IoU >= 0.90) dan jalankan verifikasi akhir.
3. --revert: batalkan seluruh aksi v10 dan pulihkan nama file & label asli dari backup/karantina.
4. --verify-only: jalankan audit integritas, format, duplikat MD5, 0% camera leakage, dan ringkasan kota.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import shutil
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import cv2

AI_ROOT = Path(__file__).resolve().parent
DEFAULT_DATASET_DIR = AI_ROOT / "dataset"
DEFAULT_QUAR_ROOT = AI_ROOT / "dataset_quarantine"
DEFAULT_CURATION_DIR = AI_ROOT / "curation"
DEFAULT_MANIFEST_PATH = DEFAULT_CURATION_DIR / "dataset_cleanup_v10.json"

SPLITS = ("train", "valid", "test")
IMG_EXTS = (".jpg", ".jpeg", ".png", ".webp", ".bmp")
COORD_TOL = 2e-4
CLASS_NAMES = {0: "Gerobak"}

_TS_RE = re.compile(r"^(.+?)_?(20\d{6})_?(\d{6})(?:_(v\d+))?$")
_CLEAN_TS_RE = re.compile(r"^([a-z0-9-]+)__([a-z0-9_-]+)_(20\d{6})_(\d{6})(?:_(v\d+))?$")
_CITY_PREFIX_STRIP_RES = (
    re.compile(r"^kota_(?:jakarta_[a-z]|semarang|yogyakart[a]?|bandung|bogor|samarinda|banjarmas(?:in)?|pekanbaru|palembang|banda_aceh?|pekalonga[n]?|mataram|tasikmala(?:ya)?|magelang|denpasar)_", re.IGNORECASE),
    re.compile(r"^kabupaten_(?:ngan(?:juk)?|cian(?:jur)?|indr(?:amayu)?|bala(?:ngan)?|pase(?:r)?|tana(?:h[-_]bumbu)?|sint(?:ang)?)_", re.IGNORECASE),
)


def extract_camera_group(stem: str) -> str:
    """Identik dengan `prepare_dataset.py`: ambil ID kamera unik sebelum timestamp."""
    orig = stem.split(".rf.")[0]
    m = re.match(r"^(.+?)_20\d{6}(?:_?\d{6})", orig)
    if m:
        return m.group(1)
    prefix = orig.split("_")[0].strip().lower()
    return f"noncctv_{prefix}"


def classify_city_slug(stem: str) -> str:
    """Petakan stem file ke slug kota yang konsisten."""
    s = stem.lower()
    if s.startswith("jakarta__") or s.startswith("jakarta-"):
        return "jakarta"
    if any(k in s for k in ("kota_jakarta", "_jkt_", "_jku_", "_jkb_", "_jkp_", "_jks_", "jkt_dishub", "jku_dishub", "idcctv", "jpo-", "jakarta")):
        return "jakarta"
    if s.startswith("semarang__") or any(k in s for k in ("kota_semarang", "_smg_", "semarang")):
        return "semarang"
    if s.startswith("yogyakarta__") or any(k in s for k in ("kota_yogyakart", "_yogy_", "yogyakarta", "jogja")):
        return "yogyakarta"
    if s.startswith("bandung__") or any(k in s for k in ("kota_bandung", "bandung")):
        return "bandung"
    if s.startswith("nganjuk__") or any(k in s for k in ("kabupaten_ngan", "ngjk_")):
        return "nganjuk"
    if s.startswith("bogor__") or any(k in s for k in ("kota_bogor", "bgr_")):
        return "bogor"
    if s.startswith("samarinda__") or "samarinda" in s:
        return "samarinda"
    if s.startswith("banjarmasin__") or any(k in s for k in ("banjarmas", "banjarmasin")):
        return "banjarmasin"
    if s.startswith("balangan__") or any(k in s for k in ("balangan", "kabupaten_bala")):
        return "balangan"
    if s.startswith("paser__") or any(k in s for k in ("paser", "kabupaten_pase")):
        return "paser"
    if s.startswith("tanah-bumbu__") or any(k in s for k in ("tanah-bumbu", "kabupaten_tana")):
        return "tanah-bumbu"
    if s.startswith("sintang__") or any(k in s for k in ("sintang", "kabupaten_sint")):
        return "sintang"
    if s.startswith("pekanbaru__") or any(k in s for k in ("pekanbaru", "pku_")):
        return "pekanbaru"
    if s.startswith("palembang__") or any(k in s for k in ("palembang", "pale_")):
        return "palembang"
    if s.startswith("cianjur__") or any(k in s for k in ("cianjur", "cian_")):
        return "cianjur"
    if s.startswith("indramayu__") or any(k in s for k in ("indramayu", "kabupaten_indr", "idmy_")):
        return "indramayu"
    if s.startswith("banda-aceh__") or any(k in s for k in ("banda_ace", "banda-aceh", "bna_")):
        return "banda-aceh"
    if s.startswith("magelang__") or "magelang" in s:
        return "magelang"
    if s.startswith("pekalongan__") or any(k in s for k in ("pekalonga", "pekalongan", "pkl_")):
        return "pekalongan"
    if s.startswith("mataram__") or any(k in s for k in ("kota_mataram", "mataram", "mtr_")):
        return "mataram"
    if s.startswith("tasikmalaya__") or any(k in s for k in ("kota_tasikmala", "tasikmalaya", "tasi_")):
        return "tasikmalaya"
    if s.startswith("denpasar__") or any(k in s for k in ("denpasar", "bali")):
        return "denpasar"
    return "other"


def _slugify_camera(raw: str) -> str:
    txt = raw.strip().lower()
    for pat in _CITY_PREFIX_STRIP_RES:
        txt = pat.sub("", txt, count=1)
    txt = re.sub(r"[^a-z0-9_-]+", "_", txt)
    txt = re.sub(r"_+", "_", txt).strip("_-")
    return txt or "cam"


def build_clean_stem(stem: str) -> str:
    """Bangun stem seragam `<city>__<camera_slug>_<YYYYMMDD>_<HHMMSS>` (atau `<city>-<id>` non-TS)."""
    city = classify_city_slug(stem)
    base = stem.split(".rf.")[0]
    base = re.sub(r"_(?:jpg|jpeg|png|webp)$", "", base, flags=re.IGNORECASE)

    # Jika sudah pernah dirapikan sebelumnya (idempoten)
    m_clean = _CLEAN_TS_RE.match(base)
    if m_clean:
        c_slug, cam_part, d_part, t_part, ver = m_clean.groups()
        out = f"{c_slug}__{_slugify_camera(cam_part)}_{d_part}_{t_part}"
        return f"{out}_{ver}" if ver else out

    m_ts = _TS_RE.match(base)
    if m_ts:
        cam_raw, d_part, t_part, ver = m_ts.groups()
        cam_slug = _slugify_camera(cam_raw)
        out = f"{city}__{cam_slug}_{d_part}_{t_part}"
        return f"{out}_{ver}" if ver else out

    # Non-timestamp (mis. idcctv28_raw -> jakarta-idcctv28-raw): gunakan '-' agar split('_')[0] unik per kamera
    if base.startswith(f"{city}-"):
        return re.sub(r"[^a-z0-9-]+", "-", base.lower()).strip("-")
    non_ts = re.sub(r"[^a-z0-9]+", "-", base.lower()).strip("-")
    return f"{city}-{non_ts or 'sample'}"


def iou_xywh(a: list[float], b: list[float]) -> float:
    ax1, ay1, ax2, ay2 = a[0] - a[2] / 2, a[1] - a[3] / 2, a[0] + a[2] / 2, a[1] + a[3] / 2
    bx1, by1, bx2, by2 = b[0] - b[2] / 2, b[1] - b[3] / 2, b[0] + b[2] / 2, b[1] + b[3] / 2
    iw = max(0.0, min(ax2, bx2) - max(ax1, bx1))
    ih = max(0.0, min(ay2, by2) - max(ay1, by1))
    inter = iw * ih
    return inter / max(1e-9, a[2] * a[3] + b[2] * b[3] - inter)


def read_yolo_boxes(lbl_path: Path) -> list[list[float]]:
    rows: list[list[float]] = []
    if not lbl_path.exists():
        return rows
    for ln in lbl_path.read_text(encoding="utf-8").splitlines():
        parts = ln.strip().split()
        if not parts:
            continue
        cls_id = int(float(parts[0]))
        coords = [float(x) for x in parts[1:]]
        if len(coords) == 4:
            cx, cy, bw, bh = coords
        elif len(coords) >= 6 and len(coords) % 2 == 0:
            xs, ys = coords[0::2], coords[1::2]
            x1, x2 = max(0.0, min(1.0, min(xs))), max(0.0, min(1.0, max(xs)))
            y1, y2 = max(0.0, min(1.0, min(ys))), max(0.0, min(1.0, max(ys)))
            bw, bh = x2 - x1, y2 - y1
            cx, cy = x1 + bw / 2.0, y1 + bh / 2.0
        else:
            raise ValueError(f"Format baris label tidak valid di {lbl_path}: {ln}")
        cx = max(0.0, min(1.0, cx))
        cy = max(0.0, min(1.0, cy))
        bw = max(0.0, min(1.0, bw))
        bh = max(0.0, min(1.0, bh))
        if cls_id in CLASS_NAMES and bw > 1e-6 and bh > 1e-6:
            rows.append([float(cls_id), cx, cy, bw, bh])
    return rows


def dedupe_yolo_boxes(rows: list[list[float]], iou_thr: float = 0.90) -> list[list[float]]:
    kept: list[list[float]] = []
    for row in rows:
        if any(int(row[0]) == int(k[0]) and iou_xywh(row[1:], k[1:]) >= iou_thr for k in kept):
            continue
        kept.append(row)
    return kept


def write_yolo_boxes(lbl_path: Path, rows: list[list[float]]) -> None:
    text = "\n".join(f"{int(r[0])} {r[1]:.6f} {r[2]:.6f} {r[3]:.6f} {r[4]:.6f}" for r in rows)
    lbl_path.write_text((text + "\n") if rows else "", encoding="utf-8", newline="\n")


def find_sample(dataset_dir: Path, stem: str, preferred_split: str | None = None) -> tuple[str, Path, Path] | None:
    order = (preferred_split, *(s for s in SPLITS if s != preferred_split)) if preferred_split in SPLITS else SPLITS
    for sp in order:
        lbl = dataset_dir / sp / "labels" / f"{stem}.txt"
        if not lbl.exists():
            continue
        for ext in IMG_EXTS:
            img = dataset_dir / sp / "images" / f"{stem}{ext}"
            if img.exists():
                return sp, img, lbl
    return None


def _backup_label(lbl_path: Path, split: str, backup_dir: Path) -> None:
    dst = backup_dir / split / lbl_path.name
    if not dst.exists():
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(lbl_path, dst)


def apply_cleanup(
    manifest_path: Path,
    dataset_dir: Path,
    quar_root: Path,
    curation_dir: Path,
    write: bool = False,
) -> dict[str, Any]:
    """Terapkan (atau dry-run) pembersihan v10: delete box, karantina, rapikan folder/nama, dan normalisasi."""
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    version = manifest.get("version", "v10")
    backup_dir = quar_root / f"label_backup_{version}"
    quar_clean_dir = quar_root / f"{version}_cleanup"
    staging_archive_dir = quar_root / "staging_imports_20261203"
    curation_dir.mkdir(parents=True, exist_ok=True)

    mode_lbl = "APPLY" if write else "DRY-RUN"
    print(f"=== DATASET CLEANUP {version.upper()} [{mode_lbl}] ===")

    # 1. Delete individual bad boxes
    edits: dict[Path, tuple[str, list[list[float]]]] = {}
    deleted_boxes = 0
    missing_refs = 0
    for item in manifest.get("delete_boxes", []):
        hit = find_sample(dataset_dir, item["stem"], item.get("split"))
        if hit is None:
            print(f"[SKIP del_box] tidak ditemukan (mungkin sudah di-rename/karantina): {item['stem']}")
            continue
        sp, _, lbl_p = hit
        if lbl_p not in edits:
            edits[lbl_p] = (sp, read_yolo_boxes(lbl_p))
        rows = edits[lbl_p][1]
        target = item["box"]
        match_i = next(
            (i for i, r in enumerate(rows) if int(r[0]) == int(target[0]) and all(abs(r[k] - target[k]) <= COORD_TOL for k in range(1, 5))),
            None,
        )
        if match_i is not None:
            rows.pop(match_i)
            deleted_boxes += 1
            print(f"[DEL_BOX] {sp:5s} | {item['stem'][:60]} | {item['reason']}")

    if write:
        for lbl_p, (sp, rows) in edits.items():
            _backup_label(lbl_p, sp, backup_dir)
            write_yolo_boxes(lbl_p, rows)

    # 2. Quarantine non-eligible train/valid samples (test untouched)
    quarantined = 0
    quar_rows: list[list[str]] = []
    for item in manifest.get("quarantine", []):
        sp_hint = item.get("split")
        if sp_hint == "test":
            raise ValueError(f"Kebijakan v10 melarang karantina test set: {item['stem']}")
        cat = item["category"]
        hit = find_sample(dataset_dir, item["stem"], sp_hint)
        if hit is None:
            already = list((quar_clean_dir / cat).glob(f"*/labels/{item['stem']}.txt"))
            if already:
                continue
            print(f"[WARN quar] tidak ditemukan: {item['stem']}")
            missing_refs += 1
            continue
        sp, img_p, lbl_p = hit
        dst_img = quar_clean_dir / cat / sp / "images" / img_p.name
        dst_lbl = quar_clean_dir / cat / sp / "labels" / lbl_p.name
        print(f"[QUAR:{cat:19s}] {sp:5s} | {img_p.name[:60]} | {item['reason']}")
        quar_rows.append([cat, sp, item["stem"], img_p.suffix.lower(), item["reason"]])
        quarantined += 1
        if write:
            _backup_label(lbl_p, sp, backup_dir)
            dst_img.parent.mkdir(parents=True, exist_ok=True)
            dst_lbl.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(img_p), str(dst_img))
            shutil.move(str(lbl_p), str(dst_lbl))

    # 3. Move clutter staging dirs out of dataset/ root into dataset_quarantine/
    moved_dirs = 0
    for dname in manifest.get("move_staging_dirs", []):
        src_d = dataset_dir / dname
        dst_d = staging_archive_dir / dname
        if src_d.exists():
            print(f"[MOVE_DIR] {src_d} -> {dst_d}")
            moved_dirs += 1
            if write:
                staging_archive_dir.mkdir(parents=True, exist_ok=True)
                if dst_d.exists():
                    shutil.rmtree(dst_d)
                shutil.move(str(src_d), str(dst_d))

    # 4. Plan & apply deterministic uniform renaming across remaining dataset/{train,valid,test}
    rename_plan: list[tuple[str, Path, Path, Path, Path, str]] = []
    used_stems: set[str] = set()

    for sp in SPLITS:
        img_d = dataset_dir / sp / "images"
        lbl_d = dataset_dir / sp / "labels"
        if not img_d.exists():
            continue
        for img_p in sorted(img_d.iterdir()):
            if not img_p.is_file() or img_p.suffix.lower() not in IMG_EXTS:
                continue
            lbl_p = lbl_d / f"{img_p.stem}.txt"
            candidate = build_clean_stem(img_p.stem)
            final_stem = candidate
            n = 2
            while final_stem in used_stems:
                final_stem = f"{candidate}_v{n}"
                n += 1
            used_stems.add(final_stem)
            if final_stem != img_p.stem:
                new_img = img_d / f"{final_stem}{img_p.suffix.lower()}"
                new_lbl = lbl_d / f"{final_stem}.txt"
                rename_plan.append((sp, img_p, new_img, lbl_p, new_lbl, img_p.suffix.lower()))

    print(f"[RENAME_PLAN] {len(rename_plan)} file akan dirapikan penamaannya.")
    if write and rename_plan:
        # Step A: rename to temporary unique names first to avoid case/swap collisions on Windows
        tmp_records: list[tuple[str, Path, Path, Path, Path, str, str]] = []
        for idx, (sp, old_img, new_img, old_lbl, new_lbl, ext) in enumerate(rename_plan):
            tmp_img = old_img.with_name(f"__tmp_v10_{idx}{ext}")
            tmp_lbl = old_lbl.with_name(f"__tmp_v10_{idx}.txt") if old_lbl.exists() else None
            old_stem = old_img.stem
            old_img.rename(tmp_img)
            if tmp_lbl is not None:
                old_lbl.rename(tmp_lbl)
            tmp_records.append((sp, tmp_img, new_img, tmp_lbl, new_lbl, old_stem, new_img.stem, ext))  # type: ignore[arg-type]

        for sp, tmp_img, new_img, tmp_lbl, new_lbl, old_stem, new_stem, ext in tmp_records:  # type: ignore[misc]
            tmp_img.rename(new_img)
            if tmp_lbl is not None:
                tmp_lbl.rename(new_lbl)

        map_path = curation_dir / f"{version}_rename_map.csv"
        existing_rows: list[list[str]] = []
        if map_path.exists():
            with map_path.open("r", encoding="utf-8", newline="") as f:
                rdr = list(csv.reader(f))
                if rdr and rdr[0] == ["split", "old_stem", "new_stem", "ext"]:
                    existing_rows = rdr[1:]
        known_new = {(r[0], r[2]) for r in existing_rows}
        new_rows = [[sp, old_s, new_s, ext] for sp, _ti, _ni, _tl, _nl, old_s, new_s, ext in tmp_records if (sp, new_s) not in known_new]
        with map_path.open("w", encoding="utf-8", newline="") as f:
            w = csv.writer(f)
            w.writerow(["split", "old_stem", "new_stem", "ext"])
            w.writerows(existing_rows + new_rows)

    if write and quar_rows:
        qlog_path = curation_dir / f"{version}_quarantine_log.csv"
        with qlog_path.open("w", encoding="utf-8", newline="") as f:
            w = csv.writer(f)
            w.writerow(["category", "split", "stem", "ext", "reason"])
            w.writerows(quar_rows)

    # 5. Normalize all active annotation files (5-column YOLO, dedup IoU >= 0.90)
    normalized_files = 0
    deduped_boxes = 0
    for sp in SPLITS:
        lbl_d = dataset_dir / sp / "labels"
        if not lbl_d.exists():
            continue
        for lbl_p in sorted(lbl_d.glob("*.txt")):
            raw_rows = read_yolo_boxes(lbl_p)
            deduped = dedupe_yolo_boxes(raw_rows, iou_thr=0.90)
            deduped_boxes += len(raw_rows) - len(deduped)
            normalized_files += 1
            if write:
                if len(deduped) != len(raw_rows):
                    _backup_label(lbl_p, sp, backup_dir)
                write_yolo_boxes(lbl_p, deduped)

    summary = {
        "mode": mode_lbl,
        "deleted_boxes": deleted_boxes,
        "quarantined_images": quarantined,
        "moved_staging_dirs": moved_dirs,
        "renamed_files": len(rename_plan),
        "normalized_label_files": normalized_files,
        "deduped_boxes": deduped_boxes,
        "missing_refs": missing_refs,
    }
    print(f"Summary ({mode_lbl}): {summary}\n")
    return summary


def revert_cleanup(
    dataset_dir: Path,
    quar_root: Path,
    curation_dir: Path,
    version: str = "v10",
) -> None:
    """Pulihkan seluruh perubahan v10 (rename, karantina, backup label, dan staging dirs)."""
    map_path = curation_dir / f"{version}_rename_map.csv"
    backup_dir = quar_root / f"label_backup_{version}"
    quar_clean_dir = quar_root / f"{version}_cleanup"
    staging_archive_dir = quar_root / "staging_imports_20261203"

    # 1. Revert renames first
    reverted_renames = 0
    if map_path.exists():
        with map_path.open("r", encoding="utf-8", newline="") as f:
            rows = list(csv.DictReader(f))
        if rows:
            tmp_list: list[tuple[Path, Path, Path | None, Path | None]] = []
            for idx, r in enumerate(rows):
                sp, old_s, new_s, ext = r["split"], r["old_stem"], r["new_stem"], r["ext"]
                cur_img = dataset_dir / sp / "images" / f"{new_s}{ext}"
                cur_lbl = dataset_dir / sp / "labels" / f"{new_s}.txt"
                dst_img = dataset_dir / sp / "images" / f"{old_s}{ext}"
                dst_lbl = dataset_dir / sp / "labels" / f"{old_s}.txt"
                if cur_img.exists():
                    t_img = cur_img.with_name(f"__rev_{idx}{ext}")
                    cur_img.rename(t_img)
                    t_lbl = None
                    if cur_lbl.exists():
                        t_lbl = cur_lbl.with_name(f"__rev_{idx}.txt")
                        cur_lbl.rename(t_lbl)
                    tmp_list.append((t_img, dst_img, t_lbl, dst_lbl))
            for t_img, dst_img, t_lbl, dst_lbl in tmp_list:
                t_img.rename(dst_img)
                if t_lbl is not None and dst_lbl is not None:
                    t_lbl.rename(dst_lbl)
                reverted_renames += 1
        map_path.unlink()

    # 2. Restore quarantined images & labels
    restored_quar = 0
    if quar_clean_dir.exists():
        for cat_d in quar_clean_dir.iterdir():
            if not cat_d.is_dir():
                continue
            for sp in SPLITS:
                q_img_d = cat_d / sp / "images"
                q_lbl_d = cat_d / sp / "labels"
                if not q_img_d.exists():
                    continue
                for img_p in list(q_img_d.iterdir()):
                    if not img_p.is_file():
                        continue
                    dst_img = dataset_dir / sp / "images" / img_p.name
                    dst_img.parent.mkdir(parents=True, exist_ok=True)
                    shutil.move(str(img_p), str(dst_img))
                    lbl_p = q_lbl_d / f"{img_p.stem}.txt"
                    if lbl_p.exists():
                        dst_lbl = dataset_dir / sp / "labels" / lbl_p.name
                        dst_lbl.parent.mkdir(parents=True, exist_ok=True)
                        shutil.move(str(lbl_p), str(dst_lbl))
                    restored_quar += 1
        shutil.rmtree(quar_clean_dir)

    # 3. Restore backed-up labels
    restored_lbls = 0
    if backup_dir.exists():
        for sp in SPLITS:
            b_sp = backup_dir / sp
            if not b_sp.exists():
                continue
            for b_lbl in b_sp.glob("*.txt"):
                dst_lbl = dataset_dir / sp / "labels" / b_lbl.name
                dst_lbl.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(b_lbl, dst_lbl)
                restored_lbls += 1
        shutil.rmtree(backup_dir)

    # 4. Restore staging dirs
    restored_dirs = 0
    if staging_archive_dir.exists():
        for d in list(staging_archive_dir.iterdir()):
            if d.is_dir():
                shutil.move(str(d), str(dataset_dir / d.name))
                restored_dirs += 1
        shutil.rmtree(staging_archive_dir)

    qlog = curation_dir / f"{version}_quarantine_log.csv"
    if qlog.exists():
        qlog.unlink()

    print(
        f"[REVERT OK] rename={reverted_renames} | restored_quar={restored_quar} | "
        f"restored_labels={restored_lbls} | restored_dirs={restored_dirs}"
    )


def verify_cleaned_dataset(dataset_dir: Path) -> tuple[bool, dict[str, Any]]:
    """Audit lengkap dataset aktif: integritas gambar/label, MD5 dup, 0% camera leakage, dan ringkasan kota."""
    all_ok = True
    split_cameras: dict[str, set[str]] = {}
    md5_seen: dict[str, list[str]] = defaultdict(list)
    total_images = 0
    per_split: dict[str, Any] = {}

    print("\n================ DATASET V10 VERIFICATION REPORT ================")
    for sp in SPLITS:
        img_d = dataset_dir / sp / "images"
        lbl_d = dataset_dir / sp / "labels"
        imgs = sorted(p for p in img_d.iterdir() if p.is_file() and p.suffix.lower() in IMG_EXTS) if img_d.exists() else []
        lbls = sorted(p for p in lbl_d.iterdir() if p.is_file() and p.suffix.lower() == ".txt") if lbl_d.exists() else []

        img_stems = {p.stem for p in imgs}
        lbl_stems = {p.stem for p in lbls}
        missing_lbl = img_stems - lbl_stems
        orphan_lbl = lbl_stems - img_stems

        corrupt = 0
        for p in imgs:
            im = cv2.imread(str(p))
            if im is None or im.size == 0:
                corrupt += 1
            md5 = hashlib.md5(p.read_bytes()).hexdigest()
            md5_seen[md5].append(f"{sp}/{p.name}")

        bad_fmt = 0
        bg_count = 0
        pos_count = 0
        boxes_count = 0
        cams: set[str] = set()
        city_counts: Counter[str] = Counter()
        city_pos: Counter[str] = Counter()
        city_neg: Counter[str] = Counter()

        for p in lbls:
            cams.add(extract_camera_group(p.stem))
            city = classify_city_slug(p.stem)
            city_counts[city] += 1
            lines = [ln.strip() for ln in p.read_text(encoding="utf-8").splitlines() if ln.strip()]
            if not lines:
                bg_count += 1
                city_neg[city] += 1
            else:
                pos_count += 1
                city_pos[city] += 1
            for ln in lines:
                parts = ln.split()
                if len(parts) != 5:
                    bad_fmt += 1
                    continue
                try:
                    cid = int(parts[0])
                    vals = [float(x) for x in parts[1:]]
                except ValueError:
                    bad_fmt += 1
                    continue
                if cid not in CLASS_NAMES or any(v < 0.0 or v > 1.0 for v in vals) or vals[2] <= 0 or vals[3] <= 0:
                    bad_fmt += 1
                else:
                    boxes_count += 1

        split_cameras[sp] = cams
        total_images += len(imgs)
        if missing_lbl or orphan_lbl or corrupt or bad_fmt:
            all_ok = False

        per_split[sp] = {
            "images": len(imgs),
            "pos": pos_count,
            "neg": bg_count,
            "boxes": boxes_count,
            "cameras": len(cams),
            "missing_lbl": len(missing_lbl),
            "orphan_lbl": len(orphan_lbl),
            "corrupt": corrupt,
            "bad_fmt": bad_fmt,
            "cities": {
                c: {"total": city_counts[c], "pos": city_pos[c], "neg": city_neg[c]}
                for c in sorted(city_counts)
            },
        }
        print(
            f"[{sp.upper():5s}] images={len(imgs):3d} (pos={pos_count:3d}, neg={bg_count:2d}) | "
            f"boxes={boxes_count:3d} | cameras={len(cams):3d} | corrupt={corrupt} bad_fmt={bad_fmt}"
        )
        print(
            f"        Jakarta={city_counts['jakarta']} (pos={city_pos['jakarta']}, neg={city_neg['jakarta']}) | "
            f"Semarang={city_counts['semarang']} (pos={city_pos['semarang']}, neg={city_neg['semarang']})"
        )

    tv = split_cameras["train"] & split_cameras["valid"]
    tt = split_cameras["train"] & split_cameras["test"]
    vt = split_cameras["valid"] & split_cameras["test"]
    leak_total = len(tv) + len(tt) + len(vt)
    exact_dups = {k: v for k, v in md5_seen.items() if len(v) > 1}
    if leak_total > 0 or exact_dups:
        all_ok = False

    extra_root_dirs = sorted(
        p.name for p in dataset_dir.iterdir() if p.is_dir() and p.name not in SPLITS
    )
    if extra_root_dirs:
        all_ok = False

    print(f"\nTotal active images  : {total_images}")
    print(f"Camera leakage check : train∩valid={len(tv)}, train∩test={len(tt)}, valid∩test={len(vt)}")
    print(f"Exact MD5 duplicates : {len(exact_dups)}")
    print(f"Non-split root dirs  : {extra_root_dirs}")
    print(f"Audit status         : {'PASSED (CLEAN & READY)' if all_ok else 'FAILED'}")
    print("=================================================================\n")
    return all_ok, {
        "ok": all_ok,
        "total_images": total_images,
        "per_split": per_split,
        "leakage": {"train_valid": sorted(tv), "train_test": sorted(tt), "valid_test": sorted(vt)},
        "exact_dups": len(exact_dups),
        "extra_root_dirs": extra_root_dirs,
    }


def main() -> int:
    p = argparse.ArgumentParser(description="Clean, quarantine, standardize names, and verify PATRA dataset (v10)")
    p.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST_PATH)
    p.add_argument("--dataset-dir", type=Path, default=DEFAULT_DATASET_DIR)
    p.add_argument("--quar-root", type=Path, default=DEFAULT_QUAR_ROOT)
    p.add_argument("--curation-dir", type=Path, default=DEFAULT_CURATION_DIR)
    p.add_argument("--apply", action="store_true", help="Terapkan perubahan (default dry-run)")
    p.add_argument("--revert", action="store_true", help="Batalkan pembersihan v10")
    p.add_argument("--verify-only", action="store_true", help="Hanya jalankan audit verifikasi")
    args = p.parse_args()

    if args.verify_only:
        ok, _ = verify_cleaned_dataset(args.dataset_dir)
        return 0 if ok else 1

    if args.revert:
        revert_cleanup(args.dataset_dir, args.quar_root, args.curation_dir, version="v10")
        ok, _ = verify_cleaned_dataset(args.dataset_dir)
        return 0 if ok else 1

    apply_cleanup(args.manifest, args.dataset_dir, args.quar_root, args.curation_dir, write=args.apply)
    if args.apply:
        ok, _ = verify_cleaned_dataset(args.dataset_dir)
        return 0 if ok else 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
