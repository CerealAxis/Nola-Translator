# Keep translations as data. Never evaluate text as a Python or Ren'Py script.
init 999 python hide:
    import json

    with renpy.file("nola-translations.json") as catalog:
        translations = json.loads(catalog.read().decode("utf-8"))

    def translate(text, lookup=translations, previous=config.say_menu_text_filter):
        result = lookup.get(text, text)
        return previous(result) if previous else result

    config.say_menu_text_filter = translate

    for font in ("nola-translation-font.ttf", "nola-translation-font.otf"):
        if renpy.loadable(font):
            for original in ("DejaVuSans.ttf", "LiberationSans.ttf", "Roboto-Regular.ttf", "OpenSans-Regular.ttf"):
                config.font_replacement_map[original, False, False] = (font, False, False)
            break
