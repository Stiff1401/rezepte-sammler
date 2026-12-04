"""Import-Worker: holt Aufträge aus public.import_jobs und legt Rezepte an."""

from __future__ import annotations

import logging
import signal
import tempfile
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

from supabase import Client, create_client

from . import media, pipeline, transcribe, urls
from .config import Settings
from .extract import AIConfigError, AIUnavailable, ExtractionRefused, NotARecipe, make_extractor

log = logging.getLogger("worker")

MAX_ATTEMPTS = 3
_stop = False


class JobCancelled(Exception):
    """Der Auftrag wurde in der App gelöscht, während er lief."""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _handle_signal(signum, _frame):
    global _stop
    log.info("Signal %s erhalten, beende nach aktuellem Auftrag", signum)
    _stop = True


class Worker:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.db: Client = create_client(settings.supabase_url, settings.supabase_service_key)
        self.extractor = make_extractor(settings)

    # -- Datenbank-Helfer ---------------------------------------------------
    def _update_job(self, job_id: str, **fields) -> None:
        self.db.table("import_jobs").update(fields).eq("id", job_id).execute()

    def _existing_recipe(self, key: str) -> str | None:
        rows = self.db.table("recipes").select("id").eq("source_url_key", key).limit(1).execute().data
        return rows[0]["id"] if rows else None

    def _finish(self, job_id: str, recipe_id: str, progress: str) -> None:
        self._update_job(job_id, status="fertig", recipe_id=recipe_id, progress=progress, finished_at=_now(), error=None)

    def _fail(self, job_id: str, message: str) -> None:
        self._update_job(job_id, status="fehler", error=message, progress=None, finished_at=_now())

    # -- Ablauf --------------------------------------------------------------
    def claim(self) -> dict | None:
        rows = self.db.rpc("claim_import_job").execute().data
        return rows[0] if rows else None

    def process(self, job: dict) -> None:
        job_id = job["id"]
        url = urls.extract_first_url(job["url"]) or job["url"].strip()
        log.info("Auftrag %s: %s", job_id, url)

        def progress(msg: str) -> None:
            log.info("  %s", msg)
            rows = self.db.table("import_jobs").update({"progress": msg}).eq("id", job_id).execute().data
            if not rows:
                raise JobCancelled()

        try:
            with tempfile.TemporaryDirectory(prefix="reel-") as tmp:
                workdir = Path(tmp)

                key = urls.quick_key(url)
                if key is None:
                    key = urls.key_from_info(url, media.probe(url, workdir))
                if existing := self._existing_recipe(key):
                    self._finish(job_id, existing, "Rezept war schon vorhanden")
                    return

                result = pipeline.run(
                    url, workdir, self.settings,
                    extractor=self.extractor, category_hint=job.get("category_hint"), progress=progress,
                )

                progress("Rezept wird gespeichert")
                recipe_id = str(uuid.uuid4())
                image_path = None
                if result.cover:
                    ext = {"image/png": "png", "image/webp": "webp"}.get(result.cover_mime, "jpg")
                    image_path = f"{recipe_id}/cover.{ext}"
                    self.db.storage.from_(self.settings.image_bucket).upload(
                        image_path, result.cover,
                        {"content-type": result.cover_mime, "upsert": "true"},
                    )

                r = result.recipe
                row = {
                    "id": recipe_id,
                    "source_url": url,
                    "source_url_key": key,
                    "platform": urls.platform_of(url),
                    "source_author": result.media.author,
                    "source_title": result.media.title,
                    "title": r.title,
                    "summary": r.summary,
                    "category": r.category,
                    "servings": r.servings,
                    "prep_minutes": r.prep_minutes,
                    "total_minutes": r.total_minutes,
                    "ingredient_groups": [g.model_dump() for g in r.ingredient_groups],
                    "steps": r.steps,
                    "tags": r.tags,
                    "original_language": r.original_language,
                    "needs_review": r.needs_review,
                    "review_notes": r.review_notes,
                    "image_path": image_path,
                    "caption_raw": result.media.caption or None,
                    "transcript_raw": result.transcript.text if result.transcript else None,
                    "ai_model": result.model,
                    "added_by": job.get("requested_by"),
                }
                try:
                    self.db.table("recipes").insert(row).execute()
                except Exception as exc:  # noqa: BLE001
                    # Gleichzeitig von jemand anderem importiert? Dann das vorhandene Rezept verlinken.
                    if (existing := self._existing_recipe(key)) is not None:
                        self._finish(job_id, existing, "Rezept war schon vorhanden")
                        if image_path:
                            self.db.storage.from_(self.settings.image_bucket).remove([image_path])
                        return
                    raise exc
                self._finish(job_id, recipe_id, "Fertig")
                log.info("  Rezept angelegt: %s (%s)", r.title, recipe_id)

        except JobCancelled:
            log.info("  Auftrag wurde in der App gelöscht, Ergebnis wird verworfen")
        except (media.ReelUnavailable, NotARecipe, ExtractionRefused) as exc:
            self._fail(job_id, str(exc))
        except AIUnavailable as exc:
            log.warning("KI vorübergehend nicht verfügbar: %s", exc)
            if job.get("attempts", 1) < MAX_ATTEMPTS:
                self._update_job(job_id, status="wartend", progress="Wird gleich erneut versucht", started_at=None)
                time.sleep(30)
            else:
                self._fail(job_id, "Die KI war mehrfach nicht erreichbar. Bitte später erneut versuchen.")
        except AIConfigError as exc:
            log.error("%s", exc)
            self._fail(job_id, str(exc))
        except Exception as exc:  # noqa: BLE001
            log.exception("Unerwarteter Fehler")
            self._fail(job_id, f"Unerwarteter Fehler: {type(exc).__name__}: {str(exc)[:300]}")

    def resume_interrupted(self) -> None:
        """Aufträge, die beim letzten Stopp mitten in der Arbeit waren, sofort wieder einreihen.

        Es läuft genau ein Worker; was beim Start noch auf "laeuft" steht, wurde also unterbrochen
        (z. B. durch docker compose restart) und müsste sonst 45 Minuten warten.
        """
        try:
            rows = (
                self.db.table("import_jobs")
                .update({"status": "wartend", "started_at": None, "progress": "Wird fortgesetzt"})
                .eq("status", "laeuft")
                .execute()
                .data
            )
            if rows:
                log.info("%s unterbrochene(n) Auftrag/Aufträge wieder eingereiht", len(rows))
        except Exception as exc:  # noqa: BLE001
            log.warning("Unterbrochene Aufträge konnten nicht zurückgesetzt werden: %s", exc)

    def warm_up(self) -> None:
        """Whisper-Modell gleich beim Start laden (beim ersten Mal ~500 MB Download).

        So hängt ein langsamer Download nicht mitten in einem Auftrag, und das Log zeigt sofort, ob es klappt.
        """
        log.info("Lade Spracherkennung vorab ...")
        try:
            transcribe._get_model(self.settings.whisper_model, self.settings.whisper_compute_type)
            log.info("Spracherkennung bereit")
        except Exception as exc:  # noqa: BLE001
            log.error("Spracherkennung konnte nicht geladen werden: %s", exc)

    def loop(self) -> None:
        hb = Path(self.settings.heartbeat_file)
        log.info("Worker läuft (KI: %s), prüfe alle %ss auf neue Aufträge",
                 self.settings.ai_provider, self.settings.poll_seconds)
        try:
            self.extractor.check()
        except (AIUnavailable, AIConfigError) as exc:
            log.error("KI-Prüfung beim Start: %s", exc)  # Worker läuft trotzdem weiter
        self.resume_interrupted()
        self.warm_up()
        while not _stop:
            hb.touch()
            try:
                job = self.claim()
            except Exception as exc:  # noqa: BLE001 - z. B. Supabase kurz nicht erreichbar
                log.warning("Aufträge konnten nicht abgefragt werden: %s", exc)
                time.sleep(max(self.settings.poll_seconds, 15))
                continue
            if job:
                self.process(job)
            else:
                time.sleep(self.settings.poll_seconds)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    signal.signal(signal.SIGTERM, _handle_signal)
    signal.signal(signal.SIGINT, _handle_signal)
    Worker(Settings.from_env()).loop()


if __name__ == "__main__":
    main()
