from app.units import convert_ingredient, fahrenheit_to_celsius, inches_to_cm


def test_cups_dry_to_grams():
    assert convert_ingredient("2", "cups", "Weizenmehl") == ("250", "g")
    assert convert_ingredient("1/2", "cup", "Zucker") == ("100", "g")
    assert convert_ingredient("1 1/2", "cups", "Brauner Zucker") == ("330", "g")
    assert convert_ingredient("½", "cup", "Butter, weich") == ("115", "g")


def test_cups_liquid_to_ml():
    assert convert_ingredient("1", "cup", "Milch") == ("240", "ml")
    assert convert_ingredient("1/4", "cup", "Olivenöl") == ("60", "ml")
    assert convert_ingredient("5", "cups", "Gemüsebrühe") == ("1,2", "l")


def test_spoons_and_weights():
    assert convert_ingredient("2", "tbsp", "Olivenöl") == ("2", "EL")
    assert convert_ingredient("1/2", "tsp", "Salz") == ("1/2", "TL")
    assert convert_ingredient("8", "oz", "Frischkäse") == ("225", "g")
    assert convert_ingredient("1", "lb", "Hackfleisch") == ("450", "g")
    assert convert_ingredient("2", "lbs", "Kartoffeln") == ("910", "g")
    assert convert_ingredient("3", "lbs", "Kartoffeln") == ("1,4", "kg")
    assert convert_ingredient("1", "stick", "Butter") == ("115", "g")
    assert convert_ingredient("1-2", "cups", "Wasser") == ("240–480", "ml")


def test_unit_inside_amount_and_renames():
    assert convert_ingredient("1 cup", None, "Reis") == ("185", "g")
    assert convert_ingredient("3", "cloves", "Knoblauch") == ("3", "Zehe")
    assert convert_ingredient("1", "can", "Kichererbsen") == ("1", "Dose")
    assert convert_ingredient("1", "pinch", "Salz") == ("1", "Prise")


def test_german_stays():
    assert convert_ingredient("500", "g", "Mehl") == ("500", "g")
    assert convert_ingredient("2", "EL", "Öl") == ("2", "EL")
    assert convert_ingredient("3", None, "Eier") == ("3", None)
    assert convert_ingredient(None, None, "Salz") == (None, None)
    assert convert_ingredient("etwas", "cup", "Wasser") == ("etwas", "Tasse")


def test_text():
    assert fahrenheit_to_celsius("Bei 350°F 25 Minuten backen.") == "Bei 175 °C 25 Minuten backen."
    assert fahrenheit_to_celsius("Ofen auf 425 F vorheizen") == "Ofen auf 220 °C vorheizen"
    assert fahrenheit_to_celsius("180 °C") == "180 °C"
    assert inches_to_cm("In eine 9x13 inch Form geben") == "In eine 23 × 33 cm Form geben"
