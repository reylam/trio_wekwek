r"""
Bersihkan `.state/screenshot_brutal/` dari gambar yang sudah diproses Gemini.

Untuk setiap gambar di screenshot_brutal/images yang stem-nya ada di cache Gemini
(`.state/brutal_gemini_cache/<stem>.json`) ATAU sudah ada di `screenshot_brutal_gemini/images`:
  - dihapus dari screenshot_brutal (images, labels, previews).
Gambar yang belum diproses Gemini dibiarkan.

Default DRY RUN. Tambahkan --apply untuk menghapus.

  .\AI-Patra\.venv\Scripts\python.exe CCTV-Harvester/sync_brutal_gemini.py
  .\AI-Patra\.venv\Scripts\python.exe CCTV-Harvester/sync_brutal_gemini.py --apply
"""

from __future__ import annotations

import argparse
from pathlib import Path

STATE = Path(__file__).resolve().parent / ".state"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=STATE / "screenshot_brutal")
    ap.add_argument("--dst", type=Path, default=STATE / "screenshot_brutal_gemini")
    ap.add_argument("--cache", type=Path, default=STATE / "brutal_gemini_cache")
    ap.add_argument("--apply", action="store_true", help="Benar-benar hapus (default dry run)")
    args = ap.parse_args()

    done = {p.stem for p in args.cache.glob("*.json")}
    done |= {p.stem for p in (args.dst / "images").glob("*") if p.is_file()}

    n_del = n_keep = 0
    for img in sorted((args.src / "images").glob("*")):
        if not img.is_file():
            continue
        if img.stem not in done:
            n_keep += 1
            continue
        n_del += 1
        if args.apply:
            img.unlink()
            for sub in ("labels", "previews"):
                for f in (args.src / sub).glob(img.stem + ".*"):
                    f.unlink()
    verb = "dihapus" if args.apply else "akan dihapus (dry run)"
    print(f"{verb}: {n_del} | dibiarkan (belum diproses Gemini): {n_keep}")


if __name__ == "__main__":
    main()
