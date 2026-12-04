# Rezepte Sammler

Rezepte aus Instagram- und Facebook-Reels sammeln. Link einfügen oder an die App teilen, der Server lädt das Reel,
transkribiert den Ton, schaut sich Standbilder an und legt mit einer KI ein deutsches Rezept an (Kategorie Kochen oder Backen).

Dieser Stand enthält **Datenbank und Backend**. Die PWA folgt als nächster Schritt.

## Aufbau

```
PWA (folgt)  ──►  Supabase (self-hosted)  ◄──  rezepte-worker (Docker)
                  ├─ Auth: 3 Logins            ├─ yt-dlp: Caption, Video, Vorschaubild
                  ├─ recipes, import_jobs,     ├─ faster-whisper: Ton → Text (lokal, kostenlos)
                  │  favorites, profiles       ├─ ffmpeg: 4 Standbilder
                  ├─ Storage: rezept-bilder    └─ KI: Caption + Transkript + Bilder → Rezept (JSON)
                  └─ Realtime: Fortschritt         (Ollama lokal als Standard, Claude-API optional)
```

Ablauf eines Imports:

1. Die App legt eine Zeile in `import_jobs` an (`url`, optional `category_hint`).
2. Der Worker holt sie ab (`claim_import_job()`), meldet den Fortschritt in `progress`
   („Reel wird geladen“, „Ton wird transkribiert“, „Rezept wird erstellt“ ...).
3. Ist das Reel schon in der Sammlung, verlinkt der Auftrag einfach das vorhandene Rezept (keine Dubletten).
4. Sonst: Vorschaubild in Storage speichern (Facebook-Links verfallen), Rezept in `recipes` schreiben,
   Auftrag auf `fertig` mit `recipe_id` setzen. Bei Problemen `fehler` mit verständlichem Text in `error`.

Rezepte mit fehlenden oder geratenen Angaben bekommen `needs_review = true`, Hinweise wie
„Salz: Beschreibung 1 TL, im Video 2 TL“ stehen in `review_notes`.

## Einrichtung auf dem Server

### 1. Datenbank

Die Migration `supabase/migrations/20261204120000_init.sql` einmal ausführen, z. B. im Supabase Studio
unter **SQL Editor** (Inhalt einfügen, Run) oder per psql:

```bash
docker exec -i supabase-db psql -U postgres -d postgres < supabase/migrations/20261204120000_init.sql
```

### 2. Logins

Nur ihr drei sollt euch anmelden können:

- In der `.env` von Supabase `DISABLE_SIGNUP=true` setzen und Supabase neu starten.
- Im Studio unter **Authentication → Users → Add user** die drei Konten anlegen
  („Auto confirm user“ anhaken). Den Anzeigenamen setzt ihr danach in der Tabelle `profiles`
  (Standard ist der Teil der E-Mail vor dem @).

### 3. Lokale KI (Ollama)

Standardmäßig nutzt der Worker Ollama auf deinem Server, ohne Kosten und ohne dass Daten den Server verlassen.
Gebraucht wird ein Vision-Modell, weil es auch die Standbilder auswertet:

```bash
ollama pull qwen3-vl:8b-instruct     # ca. 6 GB, läuft auf CPU mit 16 GB RAM
```

- **Ohne Grafikkarte** dauert ein Rezept damit grob 3 bis 10 Minuten. Schneller, aber etwas ungenauer ist
  `qwen3-vl:4b-instruct`. Wichtig ist die `-instruct`-Variante; die „thinking“-Variante ist auf CPU sehr langsam.
- **Ollama direkt auf dem Server installiert:** Ollama hört standardmäßig nur auf `127.0.0.1`. Damit der
  Container es erreicht, in `systemctl edit ollama` `Environment="OLLAMA_HOST=0.0.0.0"` setzen und
  `systemctl restart ollama`. Port 11434 dabei in der Firewall nicht nach außen öffnen.
- **Ollama als Docker-Container:** `OLLAMA_URL=http://ollama:11434` und beide Container ins selbe Netz hängen.
- Lieber Claude statt Ollama? `KI_ANBIETER=claude` und `ANTHROPIC_API_KEY` setzen. Claude ist genauer,
  kostet aber pro Rezept ein paar Cent.

Beim Start prüft der Worker, ob Ollama erreichbar und das Modell vorhanden ist, und schreibt sonst eine klare Meldung ins Log.

### 4. Worker starten

```bash
cp .env.example .env     # SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY und OLLAMA_URL eintragen
docker compose up -d --build
docker compose logs -f rezepte-worker
```

Läuft Supabase auf demselben Server, im `docker-compose.yml` den `networks`-Block aktivieren und
`SUPABASE_URL=http://kong:8000` nutzen. Beim ersten Import lädt der Worker das Whisper-Modell (~500 MB).

### Testen ohne Datenbank

```bash
docker compose run --rm rezepte-worker python -m app.cli "https://www.instagram.com/reel/DghLQcCtwWr/"
# nur laden und transkribieren, ohne KI-Kosten:
docker compose run --rm rezepte-worker python -m app.cli "<link>" --ohne-ki
```

## Für die PWA (nächster Schritt)

Die App nutzt nur den öffentlichen `anon`-Schlüssel, alles Weitere regeln die RLS-Regeln:

| Aktion | Supabase-Aufruf |
|---|---|
| Reel importieren | `insert` in `import_jobs` mit `url` (und optional `category_hint`) |
| Fortschritt anzeigen | Realtime auf `import_jobs` (Spalten `status`, `progress`, `error`, `recipe_id`) |
| Erneut versuchen | `rpc('retry_import_job', { job_id })` |
| Liste Kochen/Backen | `select` auf `recipes` mit `category` |
| Suche | `.textSearch('search', 'langosch', { config: 'german', type: 'websearch' })` |
| Bild anzeigen | `storage.from('rezept-bilder').createSignedUrl(image_path, 3600)` |
| Rezept bearbeiten | `update` auf `recipes` (alle dürfen, gemeinsame Sammlung) |
| Löschen | nur wer das Rezept hinzugefügt hat |
| Favoriten | `favorites` (pro Person) |

## Kosten und Speicher

Mit Ollama läuft alles lokal und kostet nichts. Grober RAM-Bedarf während eines Imports: Whisper „small“ ~1 GB,
`qwen3-vl:8b-instruct` ~8 GB. Mit 16 GB und Supabase auf demselben Server passt das; wird es eng,
`qwen3-vl:4b-instruct` oder `OLLAMA_NUM_CTX=8192` nehmen.

Mit `KI_ANBIETER=claude` ruft der Worker pro Rezept einmal die Anthropic-API auf (Modell über `CLAUDE_MODEL`).
Kommt eine Ablehnung durch die Sicherheitsprüfung des Modells, springt automatisch ein Ersatzmodell ein.
