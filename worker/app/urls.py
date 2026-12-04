"""Links erkennen und auf einen eindeutigen Schlüssel bringen (gegen Dubletten)."""

from __future__ import annotations

import re
from urllib.parse import parse_qs, urlparse

_IG = re.compile(r"instagram\.com/(?:[^/]+/)?(?:reel|reels|p|tv)/([A-Za-z0-9_-]+)", re.I)
_FB_REEL = re.compile(r"facebook\.com/(?:reel|watch/reel)/(\d+)", re.I)
_FB_VIDEO = re.compile(r"facebook\.com/(?:[^/]+/)?videos/(?:[^/]+/)?(\d+)", re.I)


def platform_of(url: str) -> str:
    host = (urlparse(url).hostname or "").lower()
    if host.endswith("instagram.com") or host == "instagr.am":
        return "instagram"
    if host.endswith("facebook.com") or host.endswith("fb.watch") or host == "fb.com":
        return "facebook"
    return "andere"


def quick_key(url: str) -> str | None:
    """Schlüssel direkt aus dem Link, ohne Netzwerk. None, wenn der Link erst aufgelöst werden muss
    (z. B. fb.watch- oder facebook.com/share-Kurzlinks)."""
    url = url.strip()
    if m := _IG.search(url):
        return f"instagram:{m.group(1)}"
    if m := _FB_REEL.search(url):
        return f"facebook:{m.group(1)}"
    if m := _FB_VIDEO.search(url):
        return f"facebook:{m.group(1)}"
    parsed = urlparse(url)
    if (parsed.hostname or "").endswith("facebook.com") and parsed.path.startswith("/watch"):
        if vid := parse_qs(parsed.query).get("v"):
            return f"facebook:{vid[0]}"
    return None


def key_from_info(url: str, info: dict) -> str:
    """Schlüssel aus den yt-dlp-Metadaten (nach dem Auflösen)."""
    for candidate in (info.get("webpage_url"), info.get("original_url"), url):
        if candidate and (key := quick_key(candidate)):
            return key
    extractor = (info.get("extractor_key") or info.get("extractor") or "web").lower()
    return f"{extractor}:{info.get('id') or url}"


def extract_first_url(text: str) -> str | None:
    """Beim Teilen aus Apps kommt oft Text plus Link. Holt den ersten Link heraus."""
    m = re.search(r"https?://\S+", text or "")
    return m.group(0).rstrip(").,;!") if m else None
