"""Einstellungen aus Umgebungsvariablen."""

from __future__ import annotations

import os
from dataclasses import dataclass


def _int(name: str, default: int) -> int:
    value = os.environ.get(name, "").strip()
    return int(value) if value else default


@dataclass(frozen=True)
class Settings:
    supabase_url: str
    supabase_service_key: str
    ai_provider: str
    ollama_url: str
    ollama_model: str
    ollama_num_ctx: int
    claude_model: str
    claude_effort: str
    gemini_model: str
    gemini_fallback_model: str
    whisper_model: str
    whisper_compute_type: str
    frame_count: int
    frame_width: int
    poll_seconds: int
    max_video_seconds: int
    image_bucket: str
    heartbeat_file: str

    @classmethod
    def from_env(cls, require_supabase: bool = True) -> "Settings":
        url = os.environ.get("SUPABASE_URL", "").rstrip("/")
        key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
        if require_supabase and (not url or not key):
            raise SystemExit("SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY müssen gesetzt sein.")
        return cls(
            supabase_url=url,
            supabase_service_key=key,
            ai_provider=os.environ.get("KI_ANBIETER", "ollama").strip().lower(),
            ollama_url=os.environ.get("OLLAMA_URL", "http://host.docker.internal:11434"),
            ollama_model=os.environ.get("OLLAMA_MODEL", "qwen3-vl:8b-instruct"),
            ollama_num_ctx=_int("OLLAMA_NUM_CTX", 16384),
            claude_model=os.environ.get("CLAUDE_MODEL", "claude-opus-5-5"),
            claude_effort=os.environ.get("CLAUDE_EFFORT", "medium"),
            gemini_model=os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite"),
            gemini_fallback_model=os.environ.get("GEMINI_FALLBACK_MODEL", "gemini-3.6-flash"),
            whisper_model=os.environ.get("WHISPER_MODEL", "small"),
            whisper_compute_type=os.environ.get("WHISPER_COMPUTE_TYPE", "int8"),
            frame_count=_int("FRAME_COUNT", 4),
            frame_width=_int("FRAME_WIDTH", 512),
            poll_seconds=_int("POLL_SECONDS", 5),
            max_video_seconds=_int("MAX_VIDEO_SECONDS", 900),
            image_bucket=os.environ.get("IMAGE_BUCKET", "rezept-bilder"),
            heartbeat_file=os.environ.get("HEARTBEAT_FILE", "/tmp/worker-heartbeat"),
        )
