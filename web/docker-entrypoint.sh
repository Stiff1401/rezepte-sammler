#!/bin/sh
# Schreibt die Supabase-Adresse aus den Umgebungsvariablen in config.js,
# damit dasselbe Image ohne Neubau mit anderen Werten läuft.
set -eu
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
cat > /usr/share/nginx/html/config.js <<CFG
window.REZEPTE_CONFIG = {
  supabaseUrl: "$(esc "${SUPABASE_PUBLIC_URL:-}")",
  supabaseAnonKey: "$(esc "${SUPABASE_ANON_KEY:-}")",
}
CFG
if [ -z "${SUPABASE_PUBLIC_URL:-}" ] || [ -z "${SUPABASE_ANON_KEY:-}" ]; then
  echo "rezepte-app: SUPABASE_PUBLIC_URL oder SUPABASE_ANON_KEY fehlt, die App startet im Demo-Modus." >&2
fi
