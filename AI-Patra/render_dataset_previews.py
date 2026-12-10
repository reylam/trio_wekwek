"""Render preview gambar + bounding box label YOLO untuk dataset utama AI-Patra/dataset/.

Menghasilkan `AI-Patra/dataset/{train,valid,test}/previews/<stem>.jpg` dengan palet warna
dan banner status yang konsisten dengan CCTV-Harvester.

Contoh:
  .\\AI-Patra\\.venv\\Scripts\\python.exe AI-Patra/render_dataset_previews.py
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import cv2
import numpy as np

AI_ROOT = Path(__file__).resolve().parent
REPO_ROOT = AI_ROOT.parent
sys.path.insert(0, str(REPO_ROOT / "CCTV-Harvester"))

from config import CLASS_COLORS_BGR, PKL_CLASS_ID, YOLO_CLASS_NAMES  # noqa: E402

IMG_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
SPLITS = ("train", "valid", "test")


def parse_yolo_label(label_path: Path) -> list[tuple[int, float, float, float, float]]:
    """Parse file label YOLO menjadi daftar (class_id, cx, cy, bw, bh)."""
    if not label_path.is_file():
        return []
    boxes: list[tuple[int, float, float, float, float]] = []
    for raw in label_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        parts = raw.strip().split()
        if len(parts) < 5:
            continue
        try:
            cid = int(float(parts[0]))
            cx, cy, bw, bh = (float(x) for x in parts[1:5])
        except ValueError:
            continue
        if bw <= 0 or bh <= 0:
            continue
        boxes.append((cid, cx, cy, bw, bh))
    return boxes


def draw_dataset_preview(
    frame: np.ndarray,
    boxes: list[tuple[int, float, float, float, float]],
    title: str,
    split: str,
) -> np.ndarray:
    """Gambar bounding box kelas YOLO + banner ringkasan di atas frame."""
    vis = frame.copy()
    h, w = vis.shape[:2]
    pkl_n = 0
    conf_n = 0

    for cid, cx, cy, bw, bh in boxes:
        if cid == PKL_CLASS_ID:
            pkl_n += 1
        else:
            conf_n += 1

        x1 = max(0, int(round((cx - bw / 2.0) * w)))
        y1 = max(0, int(round((cy - bh / 2.0) * h)))
        x2 = min(w - 1, int(round((cx + bw / 2.0) * w)))
        y2 = min(h - 1, int(round((cy + bh / 2.0) * h)))
        color = CLASS_COLORS_BGR.get(cid, (40, 40, 235))
        cname = YOLO_CLASS_NAMES[cid] if 0 <= cid < len(YOLO_CLASS_NAMES) else f"cls_{cid}"

        cv2.rectangle(vis, (x1, y1), (x2, y2), color, 2)
        (tw, th), _ = cv2.getTextSize(cname, cv2.FONT_HERSHEY_SIMPLEX, 0.52, 1)
        top_y = max(th + 8, y1)
        cv2.rectangle(vis, (x1, top_y - th - 8), (min(w - 1, x1 + tw + 8), top_y), color, -1)
        cv2.putText(
            vis,
            cname,
            (x1 + 4, top_y - 5),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.52,
            (255, 255, 255),
            1,
            cv2.LINE_AA,
        )

    header_h = 30
    banner = np.full((header_h, w, 3), (20, 28, 42), dtype=np.uint8)
    summary = f"PKL={pkl_n} CONF={conf_n}" if boxes else "BACKGROUND (0 box)"
    status_txt = f"[{split.upper()}] {title[:44]} | {summary}"
    cv2.putText(
        banner,
        status_txt,
        (8, 20),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.5,
        (240, 244, 250),
        1,
        cv2.LINE_AA,
    )
    return np.vstack([banner, vis])


def render_split(dataset_dir: Path, split: str) -> tuple[int, int]:
    img_dir = dataset_dir / split / "images"
    lbl_dir = dataset_dir / split / "labels"
    prev_dir = dataset_dir / split / "previews"
    if not img_dir.is_dir():
        return 0, 0
    prev_dir.mkdir(parents=True, exist_ok=True)

    images = sorted(p for p in img_dir.iterdir() if p.is_file() and p.suffix.lower() in IMG_EXTS)
    valid_stems = {p.stem for p in images}
    for stale in prev_dir.iterdir():
        if stale.is_file() and stale.stem not in valid_stems:
            stale.unlink()

    rendered = 0
    total_boxes = 0
    for img_path in images:
        frame = cv2.imread(str(img_path))
        if frame is None:
            continue
        boxes = parse_yolo_label(lbl_dir / f"{img_path.stem}.txt")
        vis = draw_dataset_preview(frame, boxes, img_path.stem, split)
        out_path = prev_dir / f"{img_path.stem}.jpg"
        cv2.imwrite(str(out_path), vis, [cv2.IMWRITE_JPEG_QUALITY, 90])
        rendered += 1
        total_boxes += len(boxes)

    return rendered, total_boxes


def main() -> int:
    parser = argparse.ArgumentParser(description="Render preview bounding box untuk AI-Patra/dataset.")
    parser.add_argument("--dataset-dir", type=Path, default=AI_ROOT / "dataset")
    parser.add_argument("--self-check", action="store_true", help="Jalankan verifikasi fungsi render.")
    args = parser.parse_args()

    if args.self_check:
        dummy = np.zeros((360, 640, 3), dtype=np.uint8)
        out = draw_dataset_preview(dummy, [(0, 0.5, 0.5, 0.2, 0.2), (6, 0.2, 0.3, 0.1, 0.1)], "sample", "train")
        assert out.shape == (390, 640, 3), f"Unexpected shape: {out.shape}"
        assert out[30:].sum() > 0, "Bounding boxes must be drawn onto image"
        empty = draw_dataset_preview(dummy, [], "bg", "valid")
        assert empty.shape == (390, 640, 3)
        print("[OK] render_dataset_previews self-check passed")
        return 0

    grand_imgs = 0
    grand_boxes = 0
    for split in SPLITS:
        n_img, n_box = render_split(args.dataset_dir, split)
        grand_imgs += n_img
        grand_boxes += n_box
        print(f"  {split:5s}: {n_img:3d} previews rendered ({n_box} boxes) -> {args.dataset_dir / split / 'previews'}")
    print(f"Total: {grand_imgs} previews ({grand_boxes} boxes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
