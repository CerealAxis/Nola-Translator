"""Pinned official Fun-ASR Nano PyTorch snapshots."""
from __future__ import annotations

from .manager import FileEntry, ModelSpec


FUN_ASR_NANO_LANGUAGES = ("zh", "en", "yue", "ja")
FUN_ASR_MLT_NANO_LANGUAGES = (
    "zh", "en", "yue", "ja", "ko", "vi", "id", "th", "ms", "fil", "ar", "hi",
    "bg", "hr", "cs", "da", "nl", "et", "fi", "el", "hu", "ga", "lv", "lt", "mt",
    "pl", "pt", "ro", "sk", "sl", "sv",
)


def _snapshot_files(
    *,
    model_size: int,
    model_sha256: str,
    config_size: int,
    config_blob_sha1: str,
) -> tuple[FileEntry, ...]:
    return (
        FileEntry("model.pt", model_size, model_sha256),
        FileEntry("config.yaml", config_size, blob_sha1=config_blob_sha1),
        FileEntry(
            "configuration.json",
            398,
            "b64a3a55d35bcbe2cf4d31f2d3ef25a423d3ba2ebff203298c27fa055f3c7612",
        ),
        FileEntry("multilingual.tiktoken", 907_395, blob_sha1="ac47fe685d24565030965a94c0d98e00e0331eaa"),
        FileEntry(
            "Qwen3-0.6B/config.json",
            726,
            "660db3b73d788119c04535e48cf9be5f55bc3100841a718637ae695b442f27dd",
        ),
        FileEntry(
            "Qwen3-0.6B/generation_config.json",
            239,
            "2325da0f15bb848e018c5ae071b7943332e9f871d6b60e2ed22ca97d4cb993d2",
        ),
        FileEntry("Qwen3-0.6B/merges.txt", 1_671_853, blob_sha1="31349551d90c7606f325fe0f11bbb8bd5fa0d7c7"),
        FileEntry(
            "Qwen3-0.6B/tokenizer.json",
            11_422_654,
            "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4",
        ),
        FileEntry(
            "Qwen3-0.6B/tokenizer_config.json",
            9_732,
            "d5d09f07b48c3086c508b30d1c9114bd1189145b74e982a265350c923acd8101",
        ),
        FileEntry(
            "Qwen3-0.6B/vocab.json",
            2_776_833,
            "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910",
        ),
    )


FUN_ASR_NANO_2512 = ModelSpec(
    model_id="fun-asr-nano-2512-pytorch",
    directory="fun-asr-nano-2512-pytorch",
    repo="FunAudioLLM/Fun-ASR-Nano-2512",
    revision="272c57b82523ada6fd87095e955f8e29100979ab",
    files=_snapshot_files(
        model_size=1_971_149_431,
        model_sha256="55ae0d2fee369f0f11cce0795f6927934ad17cf11b278a7e56a51272074160bb",
        config_size=3_140,
        config_blob_sha1="1fb7aa3cff4496048cc80d1906c82e0ca5572ac1",
    ),
)

FUN_ASR_MLT_NANO_2512 = ModelSpec(
    model_id="fun-asr-mlt-nano-2512-pytorch",
    directory="fun-asr-mlt-nano-2512-pytorch",
    repo="FunAudioLLM/Fun-ASR-MLT-Nano-2512",
    revision="2c088f535108689beff7e11cdc3d792af7d56552",
    files=_snapshot_files(
        model_size=1_971_090_564,
        model_sha256="36e34a56990559c948af0624b59b1d27fcc091c2df43412ab7fd648f3951d6ba",
        config_size=3_113,
        config_blob_sha1="10558426ddafa4380d744368688937834fb064d0",
    ),
)

FUN_ASR_PYTORCH_SPECS = (FUN_ASR_NANO_2512, FUN_ASR_MLT_NANO_2512)
FUN_ASR_PYTORCH_NAMES = {
    FUN_ASR_NANO_2512.model_id: "Fun-ASR Nano 2512",
    FUN_ASR_MLT_NANO_2512.model_id: "Fun-ASR MLT Nano 2512",
}
FUN_ASR_PYTORCH_LANGUAGES = {
    FUN_ASR_NANO_2512.model_id: FUN_ASR_NANO_LANGUAGES,
    FUN_ASR_MLT_NANO_2512.model_id: FUN_ASR_MLT_NANO_LANGUAGES,
}
