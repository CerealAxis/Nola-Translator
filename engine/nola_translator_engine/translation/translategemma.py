"""TranslateGemma text prompts shared by GGUF, Transformers and ONNX."""

from ..model_capabilities import normalize

CHAT_TEMPLATE = (
    "{{ bos_token }}{% for message in messages %}"
    "{{ '<start_of_turn>user\\n' + message['content'] + '<end_of_turn>\\n' }}"
    "{% endfor %}{{ '<start_of_turn>model\\n' }}"
)


def prompt(text: str, source: str, target: str) -> str:
    from ..recognition.qwen_runtime import CODE_TO_NAME

    def label(code):
        key = normalize(code)
        if key == "zh-Hant":
            return "Traditional Chinese (zh-TW)"
        if key == "zh":
            return "Simplified Chinese (zh-CN)"
        name = CODE_TO_NAME.get(key)
        return f"{name} ({key})" if name else key

    origin = "the original language" if not source or source == "auto" else label(source)
    destination = label(target)
    return (
        f"You are a professional translator from {origin} to {destination}. "
        f"Preserve the meaning, tone and formatting. Output only the {destination} translation.\n"
        f"Translate this text from {origin} into {destination}:\n\n\n{text.strip()}"
    )


def render(text: str, source: str, target: str) -> str:
    return f"<bos><start_of_turn>user\n{prompt(text, source, target)}<end_of_turn>\n<start_of_turn>model\n"
