"""Reel abrufen (yt-dlp), Ton dekodieren, Standbilder und Vorschaubild erzeugen."""

from __future__ import annotations

import logging
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import yt_dlp

log = logging.getLogger(__name__)


class ReelUnavailable(Exception):
    """Reel lässt sich nicht laden (privat, gelöscht, Login nötig, ...)."""


@dataclass
class Frame:
    seconds: float
    jpeg: bytes


@dataclass
class ReelMedia:
    url: str
    info: dict
    video_path: Path | None
    caption: str
    title: str | None
    author: str | None
    duration: float | None
    thumbnail: bytes | None = None
    thumbnail_mime: str = "image/jpeg"
    frames: list[Frame] = field(default_factory=list)


def _ydl_opts(workdir: Path) -> dict:
    return {
        "quiet": True,
        "noprogress": True,
        "no_warnings": True,
        "noplaylist": True,
        "outtmpl": str(workdir / "video.%(ext)s"),
        # Kleines Video reicht für Ton und Standbilder
        "format": "bv*[height<=720]+ba/b[height<=720]/bv*+ba/b",
        "merge_output_format": "mp4",
        "socket_timeout": 30,
        "retries": 3,
    }


def probe(url: str, workdir: Path) -> dict:
    """Nur Metadaten holen (für die Dubletten-Prüfung bei Kurzlinks)."""
    try:
        with yt_dlp.YoutubeDL(_ydl_opts(workdir)) as ydl:
            return ydl.extract_info(url, download=False)
    except yt_dlp.utils.DownloadError as exc:
        raise ReelUnavailable(_friendly_error(str(exc))) from exc


def fetch(url: str, workdir: Path, max_seconds: int) -> ReelMedia:
    workdir.mkdir(parents=True, exist_ok=True)
    try:
        with yt_dlp.YoutubeDL(_ydl_opts(workdir)) as ydl:
            info = ydl.extract_info(url, download=False)
            if info.get("_type") == "playlist" and info.get("entries"):
                info = next(e for e in info["entries"] if e)
            duration = info.get("duration")
            video_path = None
            if duration is None or duration <= max_seconds:
                info = ydl.process_ie_result(info, download=True)
                video_path = _find_video(workdir)
            else:
                log.warning("Video zu lang (%ss), lade nur Metadaten", duration)
            thumb, mime = _download_thumbnail(ydl, info)
    except yt_dlp.utils.DownloadError as exc:
        raise ReelUnavailable(_friendly_error(str(exc))) from exc

    return ReelMedia(
        url=url,
        info=info,
        video_path=video_path,
        caption=(info.get("description") or "").strip(),
        title=info.get("title"),
        author=info.get("uploader") or info.get("channel") or info.get("uploader_id"),
        duration=info.get("duration"),
        thumbnail=thumb,
        thumbnail_mime=mime,
    )


def _find_video(workdir: Path) -> Path | None:
    files = sorted(workdir.glob("video.*"), key=lambda p: p.stat().st_size, reverse=True)
    return files[0] if files else None


def _download_thumbnail(ydl: yt_dlp.YoutubeDL, info: dict) -> tuple[bytes | None, str]:
    candidates = [info.get("thumbnail")] + [t.get("url") for t in reversed(info.get("thumbnails") or [])]
    for url in filter(None, dict.fromkeys(candidates)):
        try:
            with ydl.urlopen(url) as resp:
                data = resp.read()
                mime = (resp.headers.get("Content-Type") or "image/jpeg").split(";")[0].strip()
            if data and mime.startswith("image/"):
                if mime not in ("image/jpeg", "image/png", "image/webp"):
                    data, mime = to_jpeg(data), "image/jpeg"
                return data, mime
        except Exception as exc:  # noqa: BLE001 - nächstes Vorschaubild versuchen
            log.info("Vorschaubild %s nicht ladbar: %s", url[:80], exc)
    return None, "image/jpeg"


def to_jpeg(data: bytes) -> bytes:
    return subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-i", "pipe:0", "-frames:v", "1", "-f", "image2", "-c:v", "mjpeg", "pipe:1"],
        input=data, capture_output=True, check=True,
    ).stdout


def decode_audio(video_path: Path, sample_rate: int = 16000) -> np.ndarray | None:
    """Ton als 16-kHz-Mono-float32 für Whisper. None, wenn das Video keinen Ton hat."""
    proc = subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-nostdin", "-i", str(video_path),
         "-vn", "-ac", "1", "-ar", str(sample_rate), "-f", "s16le", "pipe:1"],
        capture_output=True,
    )
    if proc.returncode != 0 or not proc.stdout:
        log.info("Kein Ton dekodierbar: %s", proc.stderr.decode(errors="ignore")[:200])
        return None
    return np.frombuffer(proc.stdout, np.int16).astype(np.float32) / 32768.0


def extract_frames(video_path: Path, duration: float | None, count: int, width: int = 768) -> list[Frame]:
    """Gleichmäßig verteilte Standbilder, damit die KI auch sieht, was im Video passiert."""
    if count <= 0:
        return []
    if not duration:
        duration = _probe_duration(video_path) or 0
    if duration <= 0:
        return []
    frames: list[Frame] = []
    for i in range(count):
        t = duration * (i + 0.5) / count
        proc = subprocess.run(
            ["ffmpeg", "-loglevel", "error", "-nostdin", "-ss", f"{t:.2f}", "-i", str(video_path),
             "-frames:v", "1", "-vf", f"scale='min({width},iw)':-2", "-q:v", "4",
             "-f", "image2", "-c:v", "mjpeg", "pipe:1"],
            capture_output=True,
        )
        if proc.returncode == 0 and proc.stdout:
            frames.append(Frame(seconds=round(t, 1), jpeg=proc.stdout))
    return frames


def _probe_duration(video_path: Path) -> float | None:
    proc = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(video_path)],
        capture_output=True, text=True,
    )
    try:
        return float(proc.stdout.strip())
    except ValueError:
        return None


def _friendly_error(message: str) -> str:
    low = message.lower()
    if "login" in low or "private" in low or "cookies" in low:
        return "Das Reel ist nicht öffentlich oder verlangt einen Login."
    if "404" in low or "not found" in low or "unavailable" in low or "removed" in low:
        return "Das Reel wurde nicht gefunden oder ist gelöscht."
    if "unsupported url" in low:
        return "Dieser Link wird nicht unterstützt."
    return "Das Reel konnte nicht geladen werden: " + message.replace("ERROR: ", "")[:300]
