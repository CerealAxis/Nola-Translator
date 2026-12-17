"""DeepSeek accepts a complete WAV per VAD segment and returns one final transcript."""

from ..protocol import ModelSelection
from .aliyun import CloudRecognitionError
from .minimax import MiniMaxRecognizer, _Segment, _wav


DEEPSEEK_LANGUAGES = frozenset("zh yue en ja ko de fr es pt it ru ar hi id vi th tr ms tl pl hu".split())


class DeepSeekRecognizer(MiniMaxRecognizer):
    provider = "deepseek"

    @staticmethod
    def resolve(config: ModelSelection) -> tuple[str, str, str, None]:
        if config.translationProvider == "recognition":
            raise ValueError("DeepSeek ASR has no native translation")
        if config.sourceLanguage != "auto" and config.sourceLanguage not in DEEPSEEK_LANGUAGES:
            raise ValueError("Unsupported DeepSeek recognition source language")
        key = config.recognitionOptions.apiKey if config.recognitionOptions else ""
        return "https://api.deepseek.com/v1/tools/asr", "deepseek-asr", key, None

    async def _request(self, state: _Segment) -> None:
        response = await self._client().post(
            self.url, headers={"Authorization": f"Bearer {self.api_key}"},
            files={"file": ("segment.wav", _wav(state.samples), "audio/wav")},
        )
        if response.status_code in (408, 504):
            raise CloudRecognitionError("recognitionTimeout")
        if response.status_code != 200:
            await self._raise_status(response)
        data = response.json()
        state.text = self._text(data.get("text") if isinstance(data, dict) else None)
        await self._publish(state, True)

    async def flush(self, ended_at_ms: float):
        updates = await super().flush(ended_at_ms)
        if self._failure is not None and self.on_error is None:
            raise self._failure
        return updates
