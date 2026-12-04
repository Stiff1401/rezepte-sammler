"""Amerikanische/englische Mengenangaben in deutsche Einheiten umrechnen.

Die KI soll das schon selbst tun, kleine lokale Modelle vergessen es aber oft.
Diese Nachbearbeitung läuft deshalb immer nach der KI und ist rein regelbasiert.
"""

from __future__ import annotations

import math
import re
from fractions import Fraction

# Gramm pro US-Cup (240 ml) für typische trockene Zutaten. Reihenfolge zählt: spezifisch vor allgemein.
CUP_GRAMS: list[tuple[tuple[str, ...], int]] = [
    (("puderzucker", "powdered sugar", "icing sugar", "confectioners"), 120),
    (("brauner zucker", "brown sugar", "rohrzucker"), 220),
    (("zucker", "sugar"), 200),
    (("mandelmehl", "gemahlene mandeln", "almond flour", "ground almonds"), 100),
    (("mehl", "flour", "speisestärke", "stärke", "cornstarch"), 125),
    (("kakao", "cocoa"), 85),
    (("haferflocken", "oats"), 90),
    (("reis", "rice"), 185),
    (("butter",), 227),
    (("schokoladen", "schokodrops", "chocolate chips", "schokolade"), 170),
    (("geriebener käse", "käse", "parmesan", "mozzarella", "cheddar", "cheese"), 100),
    (("nüsse", "walnüsse", "haselnüsse", "pekannüsse", "nuts", "walnuts", "pecans"), 120),
    (("rosinen", "raisins"), 150),
    (("semmelbrösel", "paniermehl", "breadcrumbs", "panko"), 60),
    (("kokosraspeln", "coconut"), 80),
    (("honig", "honey", "ahornsirup", "maple syrup", "sirup", "syrup"), 340),
    (("erdnussbutter", "peanut butter"), 260),
    (("frischkäse", "cream cheese", "joghurt", "yogurt", "quark", "schmand", "saure sahne", "sour cream"), 240),
]

# Einheit (klein geschrieben) -> (Art, Faktor)
#   "ml": Faktor in ml, "g": Faktor in g, "cup": Sonderfall, "rename": neuer Einheitenname
UNIT_MAP: dict[str, tuple[str, object]] = {}
for _names, _val in [
    (("cup", "cups", "c", "c.", "tasse", "tassen", "becher (us)"), ("cup", 240)),
    (("tbsp", "tbsp.", "tbs", "tablespoon", "tablespoons", "tbl", "tb"), ("rename", "EL")),
    (("tsp", "tsp.", "teaspoon", "teaspoons"), ("rename", "TL")),
    (("oz", "oz.", "ounce", "ounces", "unze", "unzen"), ("g", 28.35)),
    (("fl oz", "fl. oz.", "fl.oz", "fluid ounce", "fluid ounces"), ("ml", 29.57)),
    (("lb", "lbs", "lb.", "lbs.", "pound", "pounds", "pfund (us)"), ("g", 453.6)),
    (("stick", "sticks"), ("g", 113)),  # Butter
    (("pint", "pints", "pt"), ("ml", 473)),
    (("quart", "quarts", "qt"), ("ml", 946)),
    (("gallon", "gallons"), ("ml", 3785)),
    (("inch", "inches", "in", "zoll", '"'), ("cm", 2.54)),
    (("clove", "cloves"), ("rename", "Zehe")),
    (("pinch", "pinches"), ("rename", "Prise")),
    (("dash", "dashes"), ("rename", "Spritzer")),
    (("can", "cans", "tin", "tins"), ("rename", "Dose")),
    (("package", "packages", "pack", "packet", "pkg"), ("rename", "Packung")),
    (("slice", "slices"), ("rename", "Scheibe")),
    (("piece", "pieces", "pc", "pcs"), ("rename", "Stück")),
    (("bunch", "bunches"), ("rename", "Bund")),
    (("handful", "handfuls"), ("rename", "Handvoll")),
    (("sprig", "sprigs"), ("rename", "Zweig")),
    (("jar", "jars"), ("rename", "Glas")),
    (("gram", "grams", "gr", "gr."), ("rename", "g")),
    (("kilogram", "kilograms", "kilo"), ("rename", "kg")),
    (("milliliter", "milliliters", "millilitre"), ("rename", "ml")),
    (("liter", "liters", "litre", "litres", "ltr"), ("rename", "l")),
    (("el", "el.", "essl.", "esslöffel"), ("rename", "EL")),
    (("tl", "tl.", "teel.", "teelöffel"), ("rename", "TL")),
]:
    for _n in _names:
        UNIT_MAP[_n] = _val

_UNICODE_FRAC = {"½": "1/2", "¼": "1/4", "¾": "3/4", "⅓": "1/3", "⅔": "2/3", "⅛": "1/8"}
_NUM = r"\d+(?:[.,]\d+)?(?:\s+\d+/\d+)?|\d+/\d+"
_RANGE_RE = re.compile(rf"^\s*(?:ca\.?\s*)?({_NUM})(?:\s*[-–]\s*({_NUM}))?\s*$")
_SORTED_UNITS = sorted(UNIT_MAP, key=len, reverse=True)
_AMOUNT_WITH_UNIT_RE = re.compile(
    rf"^\s*((?:ca\.?\s*)?(?:{_NUM})(?:\s*[-–]\s*(?:{_NUM}))?)\s*("
    + "|".join(re.escape(u) for u in _SORTED_UNITS)
    + r")\.?\s*$",
    re.IGNORECASE,
)
_FAHRENHEIT_RE = re.compile(r"(\d{3})\s*°?\s*(?:F\b|Fahrenheit)", re.IGNORECASE)


def _unfrac(s: str) -> str:
    for k, v in _UNICODE_FRAC.items():
        s = s.replace(k, f" {v}")
    return re.sub(r"\s+", " ", s).strip()


def _to_number(s: str) -> float:
    s = s.strip().replace(",", ".")
    total = 0.0
    for part in s.split():
        total += float(Fraction(part)) if "/" in part else float(part)
    return total


def _parse_amount(amount: str) -> tuple[float, float | None] | None:
    m = _RANGE_RE.match(_unfrac(amount))
    if not m:
        return None
    lo = _to_number(m.group(1))
    hi = _to_number(m.group(2)) if m.group(2) else None
    return lo, hi


def _round(x: float, step: float) -> float:
    return math.floor(x / step + 0.5) * step


def _nice(x: float, big: bool = False) -> str:
    if big:  # kg / l: eine Nachkommastelle
        v = _round(x, 0.1)
    elif x >= 250:
        v = _round(x, 10)
    elif x >= 20:
        v = _round(x, 5)
    elif x >= 2:
        v = _round(x, 1)
    else:
        v = _round(x, 0.5) or 0.5
    v = round(v, 1)
    return str(int(v)) if float(v).is_integer() else str(v).replace(".", ",")


def _fmt(lo: float, hi: float | None, factor: float, big: bool = False) -> str:
    out = _nice(lo * factor, big)
    if hi is not None:
        out += "–" + _nice(hi * factor, big)
    return out


def _cup_grams(name: str) -> int | None:
    n = name.lower()
    for keys, grams in CUP_GRAMS:
        if any(k in n for k in keys):
            return grams
    return None


def _metric_unit(base: str, lo: float, hi: float | None, factor: float) -> tuple[str, float]:
    """g/ml ab 1000 in kg/l umschalten."""
    top = (hi or lo) * factor
    if base == "g" and lo * factor >= 1000 and top >= 1000:
        return "kg", factor / 1000
    if base == "ml" and lo * factor >= 1000 and top >= 1000:
        return "l", factor / 1000
    return base, factor


def convert_ingredient(amount: str | None, unit: str | None, name: str) -> tuple[str | None, str | None]:
    """Gibt (amount, unit) in deutschen Einheiten zurück. Unbekanntes bleibt unverändert."""
    if amount and not unit:
        m = _AMOUNT_WITH_UNIT_RE.match(_unfrac(amount))
        if m:
            amount, unit = m.group(1), m.group(2)
    if not unit:
        return amount, unit
    key = unit.strip().lower()
    if key not in UNIT_MAP and key.rstrip(".") in UNIT_MAP:
        key = key.rstrip(".")
    if key not in UNIT_MAP:
        return amount, unit
    kind, val = UNIT_MAP[key]
    if kind == "rename":
        return amount, str(val)
    parsed = _parse_amount(amount) if amount else None
    if kind == "cup":
        grams = _cup_grams(name)
        base, factor = ("g", grams * 1.0) if grams else ("ml", float(val))
    else:
        base, factor = str(kind), float(val)  # type: ignore[arg-type]
    if not parsed:
        # Menge unklar (z. B. "etwas"): Einheit trotzdem eindeutschen, wenn möglich
        return amount, {"cup": "Tasse"}.get(kind, unit)
    lo, hi = parsed
    base, factor = _metric_unit(base, lo, hi, factor)
    return _fmt(lo, hi, factor, base in ("kg", "l")), base


def fahrenheit_to_celsius(text: str) -> str:
    def repl(m: re.Match) -> str:
        f = int(m.group(1))
        if not 200 <= f <= 550:
            return m.group(0)
        c = round((f - 32) * 5 / 9 / 5) * 5
        return f"{c} °C"

    return _FAHRENHEIT_RE.sub(repl, text)


def inches_to_cm(text: str) -> str:
    def repl(m: re.Match) -> str:
        cm = [str(round(_to_number(x) * 2.54)) for x in re.split(r"\s*[x×]\s*", m.group(1))]
        return " × ".join(cm) + " cm"

    return re.sub(
        r"(\d+(?:[.,]\d+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?)?)\s*(?:-?\s*inch(?:es)?\b|-?\s*Zoll\b|″|\")",
        repl,
        text,
        flags=re.IGNORECASE,
    )


def normalize_recipe(recipe) -> None:
    """Rezept (RecipeExtraction) an Ort und Stelle auf deutsche Einheiten bringen."""
    for group in recipe.ingredient_groups:
        for item in group.items:
            item.amount, item.unit = convert_ingredient(item.amount, item.unit, item.name)
    recipe.steps = [inches_to_cm(fahrenheit_to_celsius(s)) for s in recipe.steps]
    if recipe.servings:
        recipe.servings = inches_to_cm(recipe.servings)
