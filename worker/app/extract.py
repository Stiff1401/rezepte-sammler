"""Aus Beschreibung, Transkript und Standbildern per KI ein strukturiertes deutsches Rezept machen.

Zwei Anbieter: Ollama (lokal auf dem eigenen Server, Standard) oder Claude (Anthropic-API, optional).
"""

from __future__ import annotations

import base64
import logging
from typing import Literal, Optional

import httpx
from pydantic import BaseModel, Field, ValidationError

from .media import Frame
from .transcribe import Transcript

log = logging.getLogger(__name__)


class Ingredient(BaseModel):
    amount: Optional[str] = Field(description="Menge als Text, z. B. '500', '1/2', '2-3'. null, wenn unbekannt.")
    unit: Optional[str] = Field(description="Einheit metrisch/deutsch: g, kg, ml, l, EL, TL, Prise, Stück, Päckchen. null wenn keine.")
    name: str = Field(description="Zutat auf Deutsch, z. B. 'Weizenmehl (Type 405)'.")
    note: Optional[str] = Field(description="Zusatz, z. B. 'zimmerwarm', 'im Video: 2 TL', 'vermutlich'. null wenn keiner.")


class IngredientGroup(BaseModel):
    title: Optional[str] = Field(description="Gruppenname wie 'Teig', 'Füllung', 'Soße'. null bei nur einer Gruppe.")
    items: list[Ingredient]


class RecipeExtraction(BaseModel):
    is_recipe: bool = Field(description="false, wenn das Video gar kein Rezept enthält.")
    title: str = Field(description="Kurzer deutscher Rezepttitel ohne Emojis und Hashtags.")
    summary: Optional[str] = Field(description="Ein bis zwei Sätze, was das Gericht ausmacht.")
    category: Literal["kochen", "backen"]
    servings: Optional[str] = Field(description="z. B. '4 Portionen', '1 Blech (20×20 cm)', '6–8 Stück'.")
    prep_minutes: Optional[int] = Field(description="Arbeitszeit in Minuten, nur wenn ableitbar.")
    total_minutes: Optional[int] = Field(description="Gesamtzeit inkl. Backen/Ruhen/Kühlen in Minuten, nur wenn ableitbar.")
    ingredient_groups: list[IngredientGroup]
    steps: list[str] = Field(description="Zubereitungsschritte, je ein ganzer deutscher Satz oder kurzer Absatz.")
    tags: list[str] = Field(description="3 bis 6 kurze deutsche Schlagwörter, klein geschrieben, z. B. 'vegetarisch', 'ofengericht'.")
    original_language: str = Field(description="ISO-639-1-Code der Originalsprache, z. B. 'de', 'en'.")
    needs_review: bool = Field(description="true, wenn Mengen oder Schritte fehlen oder geraten wurden.")
    review_notes: list[str] = Field(description="Kurze deutsche Hinweise für den Nutzer, z. B. Abweichungen zwischen Beschreibung und Video.")


SYSTEM_PROMPT = """\
Du wandelst Koch- und Back-Reels von Instagram und Facebook in saubere deutsche Rezepte für eine private Rezeptsammlung um.

Quellen und wie viel du ihnen trauen kannst:
1. Die Beschreibung (Caption) des Reels ist die verlässlichste Quelle. Mengen und Zutaten von dort haben Vorrang.
2. Das Transkript des Gesprochenen stammt von einer automatischen Spracherkennung. Es enthält Hörfehler, und bei reiner Musik erfindet die Erkennung manchmal einzelne Sätze. Nutze es als Ergänzung, vor allem für Schritte, Reihenfolge, Temperaturen und Zeiten, die in der Caption fehlen.
3. Die Standbilder zeigen, was im Video passiert, und Texteinblendungen. Nutze sie, um Schritte und Zutaten zu bestätigen oder zu ergänzen.

Regeln:
- Schreibe alles auf Deutsch. Übersetze fremdsprachige Rezepte sinngemäß und nutze deutsche Zutatennamen, die man im deutschen Supermarkt findet.
- Alle Mengen in deutschen Einheiten: g, kg, ml, l, EL, TL, Prise, Stück, Zehe, Dose, Päckchen, Bund. Niemals cup, oz, lb, tbsp, tsp, stick, °F oder inch. Beispiele: 1 cup Mehl = 125 g, 1 cup Zucker = 200 g, 1 cup Milch = 240 ml, 1 tbsp = 1 EL, 1 tsp = 1 TL, 350 °F = 175 °C. Die Einheit gehört in das Feld unit, nicht in amount.
- Erfinde nichts stillschweigend. Wenn du etwas ergänzen musst, schreibe es in die note ("vermutlich") und setze needs_review auf true.
- Wenn Caption und Gesprochenes/Bilder sich widersprechen (z. B. 1 TL Salz vs. 2 TL), übernimm die Caption und schreibe einen kurzen Hinweis in review_notes, z. B. "Salz: Beschreibung 1 TL, im Video 2 TL".
- Fehlen Mengen oder wichtige Schritte, setze needs_review auf true und erkläre es in review_notes.
- Kategorie: "backen" für alles aus Teig, Kuchen, Torten, Brot, Brötchen, Gebäck, Kekse und süße Desserts (auch ohne Backen, z. B. No-Bake-Cheesecake). "kochen" für alles andere: Hauptgerichte, Beilagen, Suppen, Salate, Snacks, Saucen, herzhafte Ofengerichte und Frittiertes.
- Ignoriere Werbung, Hashtags, Aufrufe zum Folgen/Liken und Rabattcodes.
- Wenn das Video kein Rezept enthält, setze is_recipe auf false und fülle die übrigen Felder so knapp wie möglich.
"""


class NotARecipe(Exception):
    pass


class ExtractionRefused(Exception):
    pass


class AIUnavailable(Exception):
    """KI vorübergehend nicht erreichbar (Auftrag wird später erneut versucht)."""


class AIConfigError(Exception):
    """KI falsch eingerichtet (z. B. Modell fehlt, Schlüssel ungültig). Erneut versuchen hilft nicht."""


def build_prompt(
    *,
    url: str,
    author: str | None,
    title: str | None,
    caption: str,
    transcript: Transcript | None,
    frames: list[Frame],
    category_hint: str | None,
) -> str:
    if transcript:
        transcript_block = (
            f"<transkript sprache=\"{transcript.language}\" sicherheit=\"{transcript.language_probability}\" "
            f"sprechdauer_s=\"{transcript.speech_seconds}\">\n{transcript.text}\n</transkript>"
        )
    else:
        transcript_block = "<transkript>Keine Sprache erkannt (vermutlich nur Musik).</transkript>"
    frames_note = (
        f"Dazu kommen {len(frames)} Standbilder aus dem Video (bei "
        + ", ".join(f"{f.seconds:.0f} s" for f in frames) + ").\n"
        if frames else ""
    )
    hint = f"\nDer Nutzer hat die Kategorie \"{category_hint}\" vorgegeben. Verwende sie." if category_hint else ""
    return (
        f"<quelle>\nLink: {url}\nKanal: {author or 'unbekannt'}\nTitel: {title or '-'}\n</quelle>\n"
        f"<caption>\n{caption or '(keine Beschreibung)'}\n</caption>\n"
        f"{transcript_block}\n{frames_note}\n"
        f"Erstelle daraus das Rezept.{hint}"
    )


def _b64(data: bytes) -> str:
    return base64.standard_b64encode(data).decode()


# ---------------------------------------------------------------------------
# Ollama (lokal)
# ---------------------------------------------------------------------------
def _inline_refs(schema: dict) -> dict:
    """Pydantic-Schema ohne $ref/$defs, damit jede Ollama-Version es als Ausgabeformat versteht."""
    defs = schema.get("$defs", {})

    def resolve(node):
        if isinstance(node, dict):
            if "$ref" in node:
                return resolve(defs[node["$ref"].split("/")[-1]])
            return {k: resolve(v) for k, v in node.items() if k != "$defs"}
        if isinstance(node, list):
            return [resolve(v) for v in node]
        return node

    return resolve(schema)


RECIPE_SCHEMA = _inline_refs(RecipeExtraction.model_json_schema())


class OllamaExtractor:
    def __init__(self, base_url: str, model: str, num_ctx: int = 16384, timeout: float = 1800):
        self.model = model
        self.num_ctx = num_ctx
        self.http = httpx.Client(base_url=base_url.rstrip("/"), timeout=httpx.Timeout(timeout, connect=10))

    def check(self) -> None:
        """Prüft beim Start, ob Ollama läuft und das Modell geladen ist."""
        try:
            tags = self.http.get("/api/tags").json().get("models", [])
        except httpx.HTTPError as exc:
            raise AIUnavailable(f"Ollama unter {self.http.base_url} nicht erreichbar: {exc}") from exc
        names = {m.get("name") for m in tags} | {m.get("model") for m in tags}
        if self.model not in names and f"{self.model}:latest" not in names:
            raise AIConfigError(
                f"Ollama-Modell '{self.model}' fehlt. Auf dem Server ausführen: ollama pull {self.model}"
            )

    def extract(self, prompt: str, frames: list[Frame]) -> tuple[RecipeExtraction, str]:
        payload = {
            "model": self.model,
            "stream": False,
            "think": False,
            "format": RECIPE_SCHEMA,
            "keep_alive": "10m",
            "options": {"temperature": 0.2, "num_ctx": self.num_ctx},
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": prompt + "\n\nAntworte ausschließlich mit dem JSON-Objekt.",
                    "images": [_b64(f.jpeg) for f in frames],
                },
            ],
        }
        last_error: Exception | None = None
        for attempt in range(2):  # kleine Modelle liefern gelegentlich unvollständiges JSON
            try:
                resp = self.http.post("/api/chat", json=payload)
            except httpx.TimeoutException as exc:
                raise AIUnavailable("Die lokale KI hat zu lange gebraucht.") from exc
            except httpx.HTTPError as exc:
                raise AIUnavailable(f"Ollama nicht erreichbar: {exc}") from exc
            if resp.status_code == 404:
                raise AIConfigError(f"Ollama-Modell '{self.model}' fehlt. Ausführen: ollama pull {self.model}")
            if resp.status_code >= 500:
                raise AIUnavailable(f"Ollama-Fehler {resp.status_code}: {resp.text[:200]}")
            resp.raise_for_status()
            data = resp.json()
            text = (data.get("message") or {}).get("content", "")
            try:
                recipe = RecipeExtraction.model_validate_json(text)
            except ValidationError as exc:
                last_error = exc
                log.warning("Ollama-Antwort ungültig (Versuch %s): %s", attempt + 1, str(exc)[:200])
                continue
            log.info(
                "Ollama %s: %s Prompt- / %s Antwort-Tokens in %.0f s",
                self.model, data.get("prompt_eval_count"), data.get("eval_count"),
                (data.get("total_duration") or 0) / 1e9,
            )
            return recipe, f"ollama:{self.model}"
        raise RuntimeError(f"Die lokale KI hat kein gültiges Rezept geliefert: {str(last_error)[:200]}")


# ---------------------------------------------------------------------------
# Claude (Anthropic-API, optional)
# ---------------------------------------------------------------------------
class ClaudeExtractor:
    def __init__(self, model: str, effort: str):
        import anthropic  # nur nötig, wenn Claude genutzt wird

        self._anthropic = anthropic
        self.client = anthropic.Anthropic(max_retries=4)
        self.model = model
        self.effort = effort

    def check(self) -> None:
        pass

    def extract(self, prompt: str, frames: list[Frame]) -> tuple[RecipeExtraction, str]:
        a = self._anthropic
        content: list[dict] = []
        for frame in frames:
            content.append({"type": "text", "text": f"Standbild bei {frame.seconds:.0f} s:"})
            content.append({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": _b64(frame.jpeg)}})
        content.append({"type": "text", "text": prompt})
        try:
            response = self.client.beta.messages.parse(
                model=self.model,
                max_tokens=16000,
                thinking={"type": "adaptive"},
                output_config={"effort": self.effort},
                # Falls die Sicherheitsprüfung des Modells fälschlich anschlägt, übernimmt automatisch ein Ersatzmodell
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
                system=SYSTEM_PROMPT,
                messages=[{"role": "user", "content": content}],
                output_format=RecipeExtraction,
            )
        except (a.RateLimitError, a.APIConnectionError, a.InternalServerError) as exc:
            raise AIUnavailable(f"Claude vorübergehend nicht erreichbar: {exc}") from exc
        except a.AuthenticationError as exc:
            raise AIConfigError("Der Anthropic-API-Schlüssel auf dem Server ist ungültig.") from exc
        if response.stop_reason == "refusal":
            raise ExtractionRefused("Die KI hat das Rezept abgelehnt.")
        if response.stop_reason == "max_tokens" or response.parsed_output is None:
            raise RuntimeError(f"KI-Antwort unvollständig (stop_reason={response.stop_reason}).")
        log.info("Claude: %s in / %s out Tokens, Modell %s",
                 response.usage.input_tokens, response.usage.output_tokens, response.model)
        return response.parsed_output, response.model


# ---------------------------------------------------------------------------
# Google Gemini (kostenlose Stufe reicht für ein paar Rezepte am Tag)
# ---------------------------------------------------------------------------
class GeminiExtractor:
    def __init__(self, model: str, fallback_model: str = ""):
        import os

        from google import genai  # nur nötig, wenn Gemini genutzt wird
        from google.genai import errors, types

        key = os.environ.get("GEMINI_API_KEY", "").strip()
        if not key:
            raise SystemExit("KI_ANBIETER=gemini, aber GEMINI_API_KEY ist leer (Schlüssel: https://aistudio.google.com/apikey).")
        self._errors = errors
        self._types = types
        self.client = genai.Client(api_key=key)
        self.model = model
        # Bei "high demand" (503) oder Minutenlimit (429) einmal mit einem anderen Gratis-Modell versuchen
        self.models = [m for m in dict.fromkeys([model, fallback_model]) if m]

    def check(self) -> None:
        pass

    def _generate(self, contents, config):
        """Erst das Hauptmodell, bei Überlastung (503) oder Limit (429) das Ersatzmodell."""
        errors = self._errors
        for i, model in enumerate(self.models):
            try:
                return self.client.models.generate_content(model=model, contents=contents, config=config), model
            except errors.APIError as exc:
                if exc.code in (429, 500, 503) and i + 1 < len(self.models):
                    log.warning("Gemini %s ausgelastet (%s), versuche %s", model, exc.code, self.models[i + 1])
                    continue
                raise
        raise AssertionError("unreachable")

    def extract(self, prompt: str, frames: list[Frame]) -> tuple[RecipeExtraction, str]:
        t, errors = self._types, self._errors
        contents: list = []
        for frame in frames:
            contents.append(f"Standbild bei {frame.seconds:.0f} s:")
            contents.append(t.Part.from_bytes(data=frame.jpeg, mime_type="image/jpeg"))
        contents.append(prompt)
        config = t.GenerateContentConfig(
            system_instruction=SYSTEM_PROMPT,
            temperature=0.2,
            response_mime_type="application/json",
            response_json_schema=RECIPE_SCHEMA,
        )
        last_error: Exception | None = None
        for attempt in range(2):
            try:
                resp, model = self._generate(contents, config)
            except errors.ServerError as exc:
                raise AIUnavailable(f"Gemini vorübergehend nicht erreichbar: {exc}") from exc
            except errors.ClientError as exc:
                if exc.code == 429:
                    raise AIUnavailable("Gemini-Tageslimit oder Minutenlimit erreicht, später erneut versuchen.") from exc
                if exc.code in (401, 403) or "API_KEY" in str(exc).upper():
                    raise AIConfigError("Der Gemini-API-Schlüssel auf dem Server ist ungültig.") from exc
                if exc.code == 404:
                    raise AIConfigError(f"Gemini-Modell '{self.model}' gibt es nicht. GEMINI_MODEL in der .env prüfen.") from exc
                raise
            except Exception as exc:  # noqa: BLE001 - Netzwerkfehler
                if "timeout" in type(exc).__name__.lower() or "connect" in type(exc).__name__.lower():
                    raise AIUnavailable(f"Gemini nicht erreichbar: {exc}") from exc
                raise
            try:
                recipe = RecipeExtraction.model_validate_json(resp.text or "")
            except ValidationError as exc:
                last_error = exc
                log.warning("Gemini-Antwort ungültig (Versuch %s): %s", attempt + 1, str(exc)[:200])
                continue
            usage = resp.usage_metadata
            log.info("Gemini %s: %s Prompt- / %s Antwort-Tokens", model,
                     getattr(usage, "prompt_token_count", None), getattr(usage, "candidates_token_count", None))
            return recipe, f"gemini:{model}"
        raise RuntimeError(f"Gemini hat kein gültiges Rezept geliefert: {str(last_error)[:200]}")


def make_extractor(settings) -> "OllamaExtractor | ClaudeExtractor | GeminiExtractor":
    if settings.ai_provider == "gemini":
        return GeminiExtractor(settings.gemini_model, settings.gemini_fallback_model)
    if settings.ai_provider == "claude":
        return ClaudeExtractor(settings.claude_model, settings.claude_effort)
    if settings.ai_provider == "ollama":
        return OllamaExtractor(settings.ollama_url, settings.ollama_model, settings.ollama_num_ctx)
    raise SystemExit(f"Unbekannter KI_ANBIETER '{settings.ai_provider}' (erlaubt: ollama, gemini, claude)")
