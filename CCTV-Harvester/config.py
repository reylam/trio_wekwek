"""Konfigurasi dasar CCTV-Harvester (selaras dengan kelas dataset PATRA)."""

from __future__ import annotations

import os
from pathlib import Path

HARVESTER_ROOT = Path(__file__).resolve().parent
REPO_ROOT = HARVESTER_ROOT.parent
DEFAULT_CATALOG_PATH = REPO_ROOT / "AI-Patra" / "cctv_catalog" / "cctv_snapshot.json"
DEFAULT_OUTPUT_DIR = HARVESTER_ROOT / "output"
DEFAULT_STATE_DIR = HARVESTER_ROOT / ".state"

# Pemetaan 7 kelas YOLO identik dengan AI-Patra/prepare_dataset.py:
# Kelas 0 = target PKL; kelas 1..6 = confuser non-PKL (diabaikan FE & HF-Worker saat inferensi).
YOLO_CLASS_NAMES: list[str] = [
    "Gerobak",
    "traffic_barrier",
    "street_furniture",
    "motorcycle_rider",
    "light_glare",
    "roadside_pole_box",
    "becak",
]
PKL_CLASS_ID = 0

CLASS_NAME_TO_ID: dict[str, int] = {
    name.lower(): idx for idx, name in enumerate(YOLO_CLASS_NAMES)
}

# Alias tambahan bila Gemini mengembalikan variasi ejaan (Indonesia / Inggris / slash)
CLASS_ALIASES: dict[str, int] = {
    # 0: Gerobak PKL
    "gerobak": 0,
    "gerobak pkl": 0,
    "gerobak dorong": 0,
    "cart": 0,
    # 1: traffic_barrier
    "traffic_barrier": 1,
    "traffic-barrier": 1,
    "traffic barrier": 1,
    "water barrier": 1,
    "water-barrier": 1,
    "road barrier": 1,
    "separator": 1,
    "separator jalan": 1,
    "pembatas jalan": 1,
    "traffic cone": 1,
    "cone": 1,
    # 2: street_furniture
    "street_furniture": 2,
    "street-furniture": 2,
    "street furniture": 2,
    "bangku taman": 2,
    "tong sampah": 2,
    "pos satpam": 2,
    "pos polisi": 2,
    # 3: motorcycle_rider
    "motorcycle_rider": 3,
    "motorcycle-rider": 3,
    "motorcycle rider": 3,
    "motorcycle": 3,
    "sepeda motor": 3,
    "sepeda-motor": 3,
    "motor": 3,
    "pemotor": 3,
    # 4: light_glare / road_reflection
    "light_glare": 4,
    "light-glare": 4,
    "light glare": 4,
    "light_glare/road_reflection": 4,
    "light-glare/road-reflection": 4,
    "road_reflection": 4,
    "road-reflection": 4,
    "road reflection": 4,
    "glare": 4,
    "silau": 4,
    # 5: roadside_pole_box
    "roadside_pole_box": 5,
    "roadside-pole-box": 5,
    "roadside pole box": 5,
    "rambu": 5,
    "rambu lalu lintas": 5,
    "traffic sign": 5,
    "tiang rambu": 5,
    "panel box": 5,
    "utility box": 5,
    # 6: becak
    "becak": 6,
    "bentor": 6,
    "becak motor": 6,
    "pedicab": 6,
}

# Warna BGR per kelas untuk gambar preview bounding box
CLASS_COLORS_BGR: dict[int, tuple[int, int, int]] = {
    0: (40, 40, 235),    # Gerobak (merah - target PKL)
    1: (0, 140, 255),    # traffic_barrier (oranye)
    2: (180, 180, 40),   # street_furniture (toska)
    3: (230, 130, 40),   # motorcycle_rider (biru)
    4: (0, 220, 235),    # light_glare (kuning)
    5: (210, 70, 190),   # roadside_pole_box (ungu)
    6: (60, 195, 70),    # becak (hijau)
}

# Default penyebaran kota: hindari Jakarta karena dataset sudah dominan Jakarta (~60%)
DEFAULT_EXCLUDE_CITIES: tuple[str, ...] = ("jakarta",)
NON_JAKARTA_CITY_PRIORITY: dict[str, int] = {
    "Kota Yogyakarta": 0,
    "Kota Semarang": 1,
    "Kota Bandung": 2,
    "Kota Denpasar & Bali": 3,
    "Kota Bogor": 4,
    "Kota Magelang": 5,
    "Kota Pekalongan": 6,
    "Kota Samarinda": 7,
    "Kota Banjarmasin": 8,
    "Kota Palembang": 9,
    "Kota Pekanbaru": 10,
    "Kota Padang": 11,
    "Kota Mataram": 12,
    "Kota Banda Aceh": 13,
    "Kota Tasikmalaya": 14,
}

# Ambang batas pre-check kualitas gambar (sebelum panggil Gemini)
MIN_WIDTH = 480
MIN_HEIGHT = 270
MIN_STD_CONTRAST = 16.0
MIN_BRIGHTNESS = 28.0
MAX_BRIGHTNESS = 242.0
MIN_LAPLACIAN_VAR = 40.0

DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
DEFAULT_FALLBACK_MODELS = [
    "gemini-3.1-flash-lite",
    "gemini-3.8-flash",
]


def load_dotenv_file(env_path: Path | None = None, *, override: bool = False) -> None:
    """Muat file .env sederhana tanpa butuh dependensi python-dotenv."""
    env_override = os.environ.get("HARVEST_ENV_FILE", "").strip()
    path = env_path or (Path(env_override) if env_override else (HARVESTER_ROOT / ".env"))
    if not path.exists():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and (override or key not in os.environ):
            os.environ[key] = val


def resolve_external_work_dir(work_dir: Path | None) -> Path | None:
    """Resolve folder kerja eksternal dari argumen --work-dir atau env HARVEST_WORK_DIR.

    Jika `<work_dir>/.env` ada, otomatis dimuat (menimpa setting repo) agar kontributor/teman
    bisa memakai API key & folder output di luar repo tanpa menyentuh file proyek sama sekali.
    """
    load_dotenv_file()
    resolved = work_dir
    if resolved is None:
        raw = os.environ.get("HARVEST_WORK_DIR", "").strip()
        if raw:
            resolved = Path(raw)
    if resolved is None:
        return None
    resolved = resolved.expanduser().resolve()
    ext_env = resolved / ".env"
    if ext_env.exists():
        load_dotenv_file(ext_env, override=True)
    return resolved


def get_gemini_api_key() -> str:
    load_dotenv_file()
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        raise RuntimeError(
            "GEMINI_API_KEY belum diatur. Isi di CCTV-Harvester/.env atau environment variable."
        )
    return key


def get_gemini_model_chain(primary_override: str | None = None) -> list[str]:
    load_dotenv_file()
    primary = (primary_override or os.environ.get("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL).strip()
    raw_fallbacks = os.environ.get("GEMINI_FALLBACK_MODELS", "")
    fallbacks = [m.strip() for m in raw_fallbacks.split(",") if m.strip()] or list(DEFAULT_FALLBACK_MODELS)

    chain: list[str] = []
    for m in [primary, *fallbacks]:
        if m and m not in chain:
            chain.append(m)
    return chain


def resolve_class_id(label: str, single_class: bool = False) -> int | None:
    """Konversi nama kelas dari Gemini ke ID YOLO (0..6; jika single_class hanya loloskan kelas 0 Gerobak)."""
    raw = label.strip().lower()
    variants = (raw, raw.replace("_", " "), raw.replace("-", " "), raw.replace("_", "-"))
    matched: int | None = None
    for v in variants:
        if v in CLASS_NAME_TO_ID:
            matched = CLASS_NAME_TO_ID[v]
            break
        if v in CLASS_ALIASES:
            matched = CLASS_ALIASES[v]
            break
    if matched is None:
        # Substring fallback hanya untuk kata kunci panjang agar tidak salah cocok (mis. "gerobak sampah")
        if "sampah" in raw and "gerobak" in raw:
            return None
        for alias, cid in CLASS_ALIASES.items():
            if len(alias) >= 5 and alias in variants[1]:
                matched = cid
                break
    if matched is None:
        return None
    if single_class:
        return PKL_CLASS_ID if matched == PKL_CLASS_ID else None
    return matched


def parse_city_filters(raw: str) -> tuple[str, ...]:
    """Parse argumen `--city` atau `--exclude-city` (koma-terpisah) menjadi tuple lowercase bersih."""
    return tuple(p.strip().lower() for p in raw.split(",") if p.strip())


def parse_target_classes(raw: str) -> set[int]:
    """Parse `--target-classes` (koma-terpisah, nama kelas atau ID 0..6) menjadi set class_id.

    String kosong mengembalikan set kosong (= mode standar, menyimpan frame yang mengandung Gerobak/0).
    """
    if not raw or not raw.strip():
        return set()
    ids: set[int] = set()
    for token in raw.split(","):
        tok = token.strip()
        if not tok:
            continue
        if tok.isdigit():
            cid = int(tok)
            if 0 <= cid < len(YOLO_CLASS_NAMES):
                ids.add(cid)
                continue
            raise ValueError(f"ID kelas tidak valid: {tok!r} (harus 0..{len(YOLO_CLASS_NAMES) - 1})")
        cid = resolve_class_id(tok, single_class=False)
        if cid is None:
            valid = ", ".join(f"{i}:{n}" for i, n in enumerate(YOLO_CLASS_NAMES))
            raise ValueError(f"Nama kelas tidak dikenal: {tok!r}. Pilihan: {valid}")
        ids.add(cid)
    return ids


parse_exclude_cities = parse_city_filters


def filter_and_sort_hls_cameras(
    cameras: list[Any],
    city_filter: str = "",
    exclude_cities: tuple[str, ...] = DEFAULT_EXCLUDE_CITIES,
) -> list[dict[str, Any]]:
    """Filter kamera HLS dengan dukungan multi-kota koma-terpisah & pengecualian default Jakarta."""
    include_terms = parse_city_filters(city_filter)
    # Jika user eksplisit meminta kota tertentu lewat --city, jangan tolak kota itu lewat exclude default
    excludes = tuple(
        ex for ex in exclude_cities if ex and not any(ex in inc for inc in include_terms)
    )
    filtered: list[dict[str, Any]] = []
    for c in cameras:
        if not isinstance(c, dict) or c.get("stream_type") != "hls" or not c.get("stream_url"):
            continue
        city_l = str(c.get("city", "")).lower()
        name_l = str(c.get("name", "")).lower()
        if include_terms and not any(t in city_l or t in name_l for t in include_terms):
            continue
        if any(ex in city_l for ex in excludes):
            continue
        filtered.append(c)
    filtered.sort(key=lambda c: (NON_JAKARTA_CITY_PRIORITY.get(str(c.get("city", "")), 99), str(c.get("id", ""))))
    return filtered
