"""Model capability validation, independent of inference library imports."""
from .protocol import ModelConfiguration
from .translation.index_translate_languages import LANGUAGE_NAMES as INDEX_TRANSLATE_LANGUAGE_NAMES
from .models.hymt3_catalog import HYMT3_LANGUAGE_NAMES

QWEN_LANGUAGES = ['zh', 'en', 'yue', 'ar', 'de', 'fr', 'es', 'pt', 'id', 'it', 'ko', 'ru', 'th', 'vi', 'ja', 'tr', 'hi', 'ms', 'nl', 'sv', 'da', 'fi', 'pl', 'cs', 'fil', 'fa', 'el', 'hu', 'mk', 'ro']
FUN_ASR_NANO_LANGUAGES = ['zh', 'en', 'ja', 'yue']
VIBEVOICE_ASR_LANGUAGES = ['en', 'zh', 'es', 'pt', 'de', 'ja', 'ko', 'fr', 'ru', 'id', 'sv', 'it', 'he', 'nl', 'pl', 'no', 'tr', 'th', 'ar', 'hu', 'ca', 'cs', 'da', 'fa', 'af', 'hi', 'fi', 'et', 'el', 'ro', 'vi', 'bg', 'is', 'sl', 'sk', 'lt', 'sw', 'uk', 'lv', 'hr', 'ne', 'sr', 'tl', 'ms', 'ur', 'mn', 'hy', 'jv']
MIMO_ASR_LANGUAGES = ['zh', 'en', 'yue']

def normalize(code: str) -> str:
    key = code.strip().lower()
    if key == "fil": return "tl"
    if key == "nb": return "no"
    if key in {"zh-hant", "zh-tw", "zh-hk", "zh-mo"}: return "zh-Hant"
    if key in {"zh-hans", "zh-cn", "zh-sg"}: return "zh"
    return key

def supports_translation(configuration: ModelConfiguration | None, source: str, target: str) -> bool:
    if configuration is None or configuration.slot != "translation": return False
    source, target = normalize(source), normalize(target)
    if target not in {normalize(code) for code in configuration.targetLanguages}: return False
    supported_sources = {normalize(code) for code in configuration.sourceLanguages}
    if source == "auto":
        if not configuration.supportsAutoDetection or "auto" not in configuration.sourceLanguages: return False
    elif source not in supported_sources: return False
    # A primary-language match can still hide code-switching, so let the selected
    # translator inspect same-language captions instead of silently dropping them.
    if source == target: return True
    pairs = configuration.translationPairs
    return pairs is None or any(normalize(pair.target) == target and (source == "auto" or normalize(pair.source) == source) for pair in pairs)

def configuration_engine(adapter_id: str) -> str:
    if adapter_id in ("llama.cpp", "llama-asr"):
        return "llama"
    if adapter_id.startswith("crisp-"):
        return "crisp"
    if adapter_id.startswith("onnx-") or adapter_id.endswith("-onnx"):
        return "onnx"
    return "pytorch"


def has_language_selection(configuration: ModelConfiguration) -> bool:
    if configuration.slot == "recognition":
        return configuration.supportsAutoDetection or bool(configuration.languages)
    return bool(configuration.sourceLanguages and configuration.targetLanguages)


def recognition_configuration(languages: list[str], engine: str = "pytorch") -> ModelConfiguration:
    return ModelConfiguration(slot="recognition", engine=engine, languages=[normalize(code) for code in languages], supportsAutoDetection=True, sourceLanguages=[], targetLanguages=[])

def translation_configuration(languages: list[str], engine: str) -> ModelConfiguration:
    return ModelConfiguration(slot="translation", engine=engine, languages=[], supportsAutoDetection=True, sourceLanguages=["auto", *languages], targetLanguages=languages)

LANGUAGE_CODES = (frozenset(['ky', 'tg', 'zh', 'en', 'yue', 'ar', 'de', 'fr', 'es', 'pt', 'id', 'it', 'ko', 'ru', 'th', 'vi', 'ja', 'tr', 'hi', 'ms', 'nl', 'sv', 'da', 'fi', 'pl', 'cs', 'tl', 'fa', 'el', 'hu', 'mk', 'ro', 'zh-Hant', 'km', 'my', 'gu', 'ur', 'te', 'mr', 'he', 'bn', 'ta', 'uk', 'bo', 'kk', 'mn', 'ug', 'af', 'am', 'ast', 'az', 'ba', 'be', 'bg', 'br', 'bs', 'ca', 'ceb', 'cy', 'et', 'ff', 'fy', 'ga', 'gd', 'gl', 'ha', 'hr', 'ht', 'hy', 'ig', 'ilo', 'is', 'jv', 'ka', 'kn', 'lb', 'lg', 'ln', 'lo', 'lt', 'lv', 'mg', 'ml', 'ne', 'no', 'ns', 'oc', 'or', 'pa', 'ps', 'sd', 'si', 'sk', 'sl', 'so', 'sq', 'sr', 'ss', 'su', 'sw', 'tn', 'uz', 'wo', 'xh', 'yi', 'yo', 'zu'])
                  | frozenset(INDEX_TRANSLATE_LANGUAGE_NAMES)
                  | frozenset(HYMT3_LANGUAGE_NAMES))
