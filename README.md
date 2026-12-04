# Rezepte Sammler

Rezepte aus Instagram- und Facebook-Reels sammeln. Link einfügen oder an die App teilen, der Server lädt das Reel,
transkribiert den Ton, schaut sich Standbilder an und legt mit einer KI ein deutsches Rezept an (Kategorie Kochen oder Backen).

Enthalten sind **Datenbank, Import-Dienst und die App (PWA)** für Android.

## Aufbau

```
PWA (web/)   ──►  Supabase (self-hosted)  ◄──  rezepte-worker (Docker)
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
- **Schnell und kostenlos: Google Gemini.** `KI_ANBIETER=gemini` und `GEMINI_API_KEY` (von
  https://aistudio.google.com/apikey) setzen. Ein Rezept dauert dann etwa eine Minute. Die kostenlose Stufe hat
  ein Tageslimit, das für eine Familie reicht; Google darf Daten aus der Gratis-Stufe zur Verbesserung nutzen.
  Mit 16 GB RAM und Supabase auf demselben Server ist das meist die bessere Wahl als Ollama.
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

## Die App (PWA)

Liegt in `web/`: Rezeptliste mit Kochen/Backen, Suche, Favoriten pro Person, Link einfügen,
Import-Fortschritt live, Rezept mit Link zum Video, Hinweis „Bitte prüfen“, Bearbeiten, Löschen
und **PDF zum Ausdrucken** (helles A4-Layout mit Kästchen zum Abhaken; auf dem Handy öffnet sich das
Teilen-Menü, so lässt sich das PDF z. B. per WhatsApp oder Mail weiterschicken). „Drucken“ öffnet den
Druckdialog von Android direkt.

### Starten

1. In der `.env` `SUPABASE_PUBLIC_URL` (öffentliche HTTPS-Adresse von Supabase) und `SUPABASE_ANON_KEY` eintragen.
2. `docker compose up -d --build rezepte-app`. Die App läuft dann auf Port 8080.
3. Im Nginx Proxy Manager einen Proxy Host anlegen, z. B. `rezepte.deine-domain.de` → `rezepte-app:80`
   (oder `server-ip:8080`) mit SSL-Zertifikat. **Ohne HTTPS lässt sich die App nicht installieren.**
4. In Supabase unter Authentication → URL Configuration die App-Adresse als Site URL eintragen.

### Aufs Handy holen (Android)

Die Adresse in **Chrome** öffnen, anmelden, dann Menü ⋮ → **App installieren**. Danach steht „Rezepte“
auf dem Startbildschirm und im **Teilen-Menü** von Instagram und Facebook: Reel → Teilen → Rezepte,
der Import startet von selbst. Falls „Rezepte“ im Teilen-Menü fehlt: einmal die App öffnen und Chrome
neu starten; Android nimmt neue Teilen-Ziele manchmal erst danach auf.

### Entwickeln

```bash
cd web && npm install
npm run dev            # ohne Eintrag in public/config.js startet der Demo-Modus mit Beispielrezepten
npm test               # Tests für Link-Erkennung und Zutaten-Umwandlung
```

`http://localhost:5173/?demo` erzwingt den Demo-Modus, auch wenn Supabase eingetragen ist.

### Supabase-Aufrufe der App

Die App nutzt nur den öffentlichen `anon`-Schlüssel, alles Weitere regeln die RLS-Regeln:

| Aktion | Supabase-Aufruf |
|---|---|
| Reel importieren | `insert` in `import_jobs` mit `url` (und optional `category_hint`) |
| Fortschritt anzeigen | Realtime auf `import_jobs` (Spalten `status`, `progress`, `error`, `recipe_id`) |
| Erneut versuchen | `rpc('retry_import_job', { job_id })` |
| Liste Kochen/Backen | `select` auf `recipes` mit `category` |
| Suche | in der App über Titel, Schlagwörter und Zutaten (die Sammlung ist klein) |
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
