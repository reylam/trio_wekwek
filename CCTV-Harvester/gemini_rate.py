"""
Pembatas laju (rate limiter) Gemini API bersama untuk SEMUA skrip PATRA yang memakai API key yang sama
(`label_with_gemini.py`, `monitor_cctv.py`, `AI-Patra/audit_dataset_gemini.py`).

Melindungi 3 batas kuota sekaligus per model (main aman di bawah batas keras Google):
- RPM (Request Per Minute) : sliding window 60 detik + jarak minimal 60/RPM detik (anti-burst)
- TPM (Tokens Per Minute)  : sliding window 60 detik, reservasi konservatif sebelum request lalu
                             diperbarui dengan `usageMetadata.totalTokenCount` asli dari respons
- RPD (Requests Per Day)   : counter harian UTC per model; jika batas aman harian tercapai, melempar
                             `DailyQuotaReachedError` agar pemanggil langsung fallback ke model berikutnya
                             tanpa membuang request/retry.

Aman untuk multi-thread DAN multi-proses (file lock pada `<state_dir>/gemini_rate_log.json`).
API key dikirim lewat header `x-goog-api-key` (tidak muncul di URL / log).
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import requests

from config import DEFAULT_STATE_DIR, load_dotenv_file

WINDOW_SEC = 60.0
DEFAULT_MAX_RPM = 8
DEFAULT_MAX_TPM = 180_000
DEFAULT_EST_TOKENS_PER_REQ = 4_000

# Batas AMAN per model (sengaja di bawah hard limit Google: RPM/TPM/RPD)
MODEL_SAFE_QUOTAS: dict[str, dict[str, int]] = {
    # Hard limit: 15 RPM | 250K TPM | 500 RPD
    "gemini-3.5-flash-lite": {"rpm": 10, "tpm": 180_000, "rpd": 450},
    "gemini-3.1-flash-lite": {"rpm": 10, "tpm": 180_000, "rpd": 450},
    # Hard limit: 10 RPM | 250K TPM | 20 RPD
    "gemini-2.5-flash-lite": {"rpm": 6, "tpm": 180_000, "rpd": 16},
    # Hard limit: 5 RPM | 250K TPM | 20 RPD
    "gemini-3.8-flash": {"rpm": 3, "tpm": 180_000, "rpd": 16},
    "gemini-3.6-flash": {"rpm": 3, "tpm": 180_000, "rpd": 16},
    "gemini-3-flash": {"rpm": 3, "tpm": 180_000, "rpd": 16},
    "gemini-4-hydrogen": {"rpm": 3, "tpm": 180_000, "rpd": 16},
}
_FALLBACK_QUOTA = {"rpm": 5, "tpm": 150_000, "rpd": 100}

_MODEL_FROM_URL_RE = re.compile(r"/models/([^/:?]+)")
_LOG_PATH = DEFAULT_STATE_DIR / "gemini_rate_log.json"
_LOCK_PATH = DEFAULT_STATE_DIR / "gemini_rate_log.lock"
_thread_lock = threading.Lock()


class DailyQuotaReachedError(RuntimeError):
    """Dilempar sebelum HTTP dikirim bila batas aman RPD model untuk hari ini sudah tercapai."""


def configure_state_dir(state_dir: Path) -> None:
    """Arahkan file log & lock rate limiter ke folder state eksternal (mis. --work-dir)."""
    global _LOG_PATH, _LOCK_PATH
    with _thread_lock:
        _LOG_PATH = state_dir / "gemini_rate_log.json"
        _LOCK_PATH = state_dir / "gemini_rate_log.lock"


def extract_model_from_url(url: str) -> str:
    m = _MODEL_FROM_URL_RE.search(url)
    return m.group(1).strip().lower() if m else "unknown"


def _env_int(name: str, default: int) -> int:
    load_dotenv_file()
    try:
        return int(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default


def model_quota(model: str) -> dict[str, int]:
    """Kembalikan batas efektif {rpm, tpm, rpd} untuk model, tidak pernah melampaui plafon aman."""
    base = MODEL_SAFE_QUOTAS.get(model.strip().lower(), _FALLBACK_QUOTA)
    user_rpm = max(1, _env_int("GEMINI_MAX_RPM", DEFAULT_MAX_RPM))
    user_tpm = max(10_000, _env_int("GEMINI_MAX_TPM", DEFAULT_MAX_TPM))
    user_rpd = _env_int("GEMINI_MAX_RPD", 0)
    return {
        "rpm": min(user_rpm, base["rpm"]),
        "tpm": min(user_tpm, base["tpm"]),
        "rpd": min(user_rpd, base["rpd"]) if user_rpd > 0 else base["rpd"],
    }


def max_rpm(model: str = "gemini-3.5-flash-lite") -> int:
    return model_quota(model)["rpm"]


class _FileLock:
    """Lock antar-proses sederhana berbasis file eksklusif (Windows & Linux)."""

    def __init__(self, path: Path, stale_sec: float = 30.0) -> None:
        self.path = path
        self.stale_sec = stale_sec
        self.fd: int | None = None

    def __enter__(self) -> "_FileLock":
        self.path.parent.mkdir(parents=True, exist_ok=True)
        while True:
            try:
                self.fd = os.open(str(self.path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                return self
            except FileExistsError:
                try:  # lock yatim (proses crash) dibersihkan otomatis
                    if time.time() - self.path.stat().st_mtime > self.stale_sec:
                        self.path.unlink(missing_ok=True)
                        continue
                except FileNotFoundError:
                    continue
                time.sleep(0.05)

    def __exit__(self, *exc: Any) -> None:
        if self.fd is not None:
            os.close(self.fd)
        self.path.unlink(missing_ok=True)


def _today_utc() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _read_state() -> dict[str, Any]:
    """Baca log laju (kompatibel otomatis dengan format list timestamp versi lama)."""
    try:
        raw = json.loads(_LOG_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {"events": [], "daily": {}}

    if isinstance(raw, list):
        events = [
            {"ts": float(t), "model": "unknown", "tokens": DEFAULT_EST_TOKENS_PER_REQ}
            for t in raw
            if isinstance(t, (int, float))
        ]
        return {"events": events, "daily": {}}

    if isinstance(raw, dict):
        events = raw.get("events") if isinstance(raw.get("events"), list) else []
        daily = raw.get("daily") if isinstance(raw.get("daily"), dict) else {}
        return {"events": events, "daily": daily}
    return {"events": [], "daily": {}}


def _write_state(state: dict[str, Any]) -> None:
    _LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    # Simpan hanya counter harian 3 hari terakhir agar file tetap kecil
    daily = state.get("daily", {})
    if len(daily) > 3:
        keep_days = sorted(daily.keys())[-3:]
        state["daily"] = {d: daily[d] for d in keep_days}
    _LOG_PATH.write_text(json.dumps(state), encoding="utf-8")


def acquire_slot(
    model: str = "gemini-3.5-flash-lite",
    est_tokens: int = DEFAULT_EST_TOKENS_PER_REQ,
) -> tuple[float, float]:
    """Blok sampai boleh mengirim 1 request untuk `model` (menghormati RPM, TPM, dan RPD).

    Mengembalikan `(lama_menunggu_detik, timestamp_event)`.
    Melempar `DailyQuotaReachedError` jika batas aman RPD model untuk hari ini sudah habis.
    """
    m = model.strip().lower() or "unknown"
    quota = model_quota(m)
    rpm = quota["rpm"]
    tpm = quota["tpm"]
    rpd = quota["rpd"]
    min_spacing = WINDOW_SEC / rpm
    waited = 0.0

    with _thread_lock:
        while True:
            with _FileLock(_LOCK_PATH):
                now = time.time()
                today = _today_utc()
                state = _read_state()
                events = [
                    e for e in state["events"]
                    if isinstance(e, dict) and now - float(e.get("ts", 0.0)) < WINDOW_SEC
                ]
                day_counts = state["daily"].setdefault(today, {})
                used_today = int(day_counts.get(m, 0))
                if used_today >= rpd:
                    raise DailyQuotaReachedError(
                        f"Batas aman harian model {m} tercapai ({used_today}/{rpd} RPD)."
                    )

                model_events = [e for e in events if e.get("model") == m]
                wait = 0.0
                # 1) Anti-burst spacing antar request model yang sama
                if model_events:
                    wait = max(wait, float(model_events[-1]["ts"]) + min_spacing - now)
                # 2) Sliding window RPM per model
                if len(model_events) >= rpm:
                    wait = max(wait, float(model_events[-rpm]["ts"]) + WINDOW_SEC - now)
                # 3) Sliding window TPM per model
                tokens_in_window = sum(int(e.get("tokens", DEFAULT_EST_TOKENS_PER_REQ)) for e in model_events)
                if tokens_in_window + est_tokens > tpm and model_events:
                    # Tunggu event tertua keluar dari jendela 60 detik sampai muat
                    acc = tokens_in_window
                    for ev in model_events:
                        acc -= int(ev.get("tokens", DEFAULT_EST_TOKENS_PER_REQ))
                        wait = max(wait, float(ev["ts"]) + WINDOW_SEC - now)
                        if acc + est_tokens <= tpm:
                            break

                if wait <= 0:
                    events.append({"ts": now, "model": m, "tokens": int(est_tokens)})
                    day_counts[m] = used_today + 1
                    state["events"] = events
                    _write_state(state)
                    return waited, now

            sleep_for = min(max(wait, 0.05), 5.0)
            time.sleep(sleep_for)
            waited += sleep_for


def record_actual_tokens(event_ts: float, model: str, total_tokens: int) -> None:
    """Perbarui estimasi token pada event terakhir dengan total token aktual dari respons Gemini."""
    if total_tokens <= 0:
        return
    m = model.strip().lower() or "unknown"
    with _thread_lock:
        with _FileLock(_LOCK_PATH):
            state = _read_state()
            for ev in reversed(state["events"]):
                if ev.get("model") == m and abs(float(ev.get("ts", 0.0)) - event_ts) < 1e-3:
                    ev["tokens"] = int(total_tokens)
                    _write_state(state)
                    return


def refund_daily_count(model: str) -> None:
    """Kembalikan 1 hitungan RPD lokal bila server Google mengembalikan 500/503 (bukan sukses/429)."""
    m = model.strip().lower() or "unknown"
    with _thread_lock:
        with _FileLock(_LOCK_PATH):
            state = _read_state()
            day_counts = state.get("daily", {}).get(_today_utc())
            if isinstance(day_counts, dict) and int(day_counts.get(m, 0)) > 0:
                day_counts[m] = int(day_counts[m]) - 1
                _write_state(state)


def gemini_post(url: str, api_key: str, payload: dict[str, Any], timeout: float) -> requests.Response:
    """`requests.post` ke Gemini yang selalu lewat pembatas laju RPM+TPM+RPD per model."""
    model = extract_model_from_url(url)
    _, ev_ts = acquire_slot(model=model)
    resp = requests.post(
        url,
        headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
        json=payload,
        timeout=timeout,
    )
    if resp.status_code == 200:
        try:
            usage = (resp.json().get("usageMetadata") or {})
            total = int(usage.get("totalTokenCount") or 0)
            if total > 0:
                record_actual_tokens(ev_ts, model, total)
        except Exception:
            pass
    elif resp.status_code in (500, 503):
        refund_daily_count(model)
    return resp


def retry_after_sec(resp: requests.Response, default: float) -> float:
    """Hormati header Retry-After dari 429 (bila ada)."""
    try:
        return max(default, float(resp.headers.get("Retry-After", default)))
    except (TypeError, ValueError):
        return default
