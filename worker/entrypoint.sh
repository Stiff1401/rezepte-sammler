#!/bin/sh
set -e
# Instagram und Facebook ändern ihre Seiten oft. Ein aktuelles yt-dlp hält den Import am Laufen.
if [ "${YTDLP_AUTO_UPDATE:-true}" = "true" ]; then
  pip install --user --quiet --no-cache-dir --upgrade yt-dlp || echo "yt-dlp-Update fehlgeschlagen, nutze vorhandene Version"
fi
exec "$@"
