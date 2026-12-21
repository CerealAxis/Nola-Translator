"""Pinned speech and comic-model snapshots with verified native loaders."""
from __future__ import annotations

from .manager import FileEntry, ModelSpec
from .modelscope_mirrors import with_modelscope_mirror


_VIBEVOICE_GGUF_REPO = "ggml-org/VibeVoice-ASR-GGUF"
_VIBEVOICE_GGUF_REVISION = "e010fe1a89c48d696c11e57816c1da1b8406c305"
_VIBEVOICE_PROJECTOR_Q8 = FileEntry(
    "mmproj-VibeVoice-ASR-Q8_0.gguf",
    840_093_952,
    "407164bebeda21fb6fc574ffcde3802dd58699819a47337b1ec6428f356861d6",
)
VIBEVOICE_ASR_Q4_K_M = with_modelscope_mirror(ModelSpec(
    model_id="vibevoice-asr-8b-llama-q4-k-m",
    directory="vibevoice-asr-8b-llama-q4-k-m",
    repo=_VIBEVOICE_GGUF_REPO,
    revision=_VIBEVOICE_GGUF_REVISION,
    files=(
        FileEntry(
            "VibeVoice-ASR-Q4_K_M.gguf",
            4_683_072_192,
            "63249da322c675e0c41a70d62097a0f7f346af5f31bdf5cba47f6adf0d89628e",
        ),
        _VIBEVOICE_PROJECTOR_Q8,
    ),
))
VIBEVOICE_ASR_Q8_0 = with_modelscope_mirror(ModelSpec(
    model_id="vibevoice-asr-8b-llama-q8-0",
    directory="vibevoice-asr-8b-llama-q8-0",
    repo=_VIBEVOICE_GGUF_REPO,
    revision=_VIBEVOICE_GGUF_REVISION,
    files=(
        FileEntry(
            "VibeVoice-ASR-Q8_0.gguf",
            8_098_523_840,
            "4cc2e0c53513d8125d2a4bbe82f5910ee904841a231586b0bbf3c61b9d03025c",
        ),
        _VIBEVOICE_PROJECTOR_Q8,
    ),
))
VIBEVOICE_ASR_BF16 = with_modelscope_mirror(ModelSpec(
    model_id="vibevoice-asr-8b-llama-bf16",
    directory="vibevoice-asr-8b-llama-bf16",
    repo=_VIBEVOICE_GGUF_REPO,
    revision=_VIBEVOICE_GGUF_REVISION,
    files=(
        FileEntry(
            "VibeVoice-ASR-BF16.gguf",
            15_237_851_840,
            "39c50baa6ee57ef8dd91e13c43378595d945620723554a5d9e0ee45f641ca1a5",
        ),
        FileEntry(
            "mmproj-VibeVoice-ASR-BF16.gguf",
            1_431_039_232,
            "a071ff1724fe58105d1b656703b1fdce138ed90d05c69d646c0796db2894f31f",
        ),
    ),
))
VIBEVOICE_ASR_GGUF_SPECS = (
    VIBEVOICE_ASR_Q4_K_M,
    VIBEVOICE_ASR_Q8_0,
    VIBEVOICE_ASR_BF16,
)


VIBEVOICE_ASR_PYTORCH = with_modelscope_mirror(ModelSpec(
    model_id="vibevoice-asr-8b-pytorch-bf16",
    directory="vibevoice-asr-8b-pytorch-bf16",
    repo="microsoft/VibeVoice-ASR-HF",
    revision="f22241c2062b3b25272bf117397e03d73381037a",
    files=(
        FileEntry("chat_template.jinja", 1_243, blob_sha1="7f32a3bac623b628f0ce9d212e5583607a9841e5"),
        FileEntry("config.json", 2_920, blob_sha1="31a7f439f4d179a6812e106182dbabc54192e90e"),
        FileEntry("generation_config.json", 281, blob_sha1="6a19aaa17efc616bb3d7c5edaa2a13b920494b28"),
        FileEntry(
            "model-00001-of-00008.safetensors", 2_488_346_304,
            "580189757a1c737ecc6fad16e633b922bc73220268356e31362c24365f081095",
        ),
        FileEntry(
            "model-00002-of-00008.safetensors", 2_389_316_008,
            "65e419d28fc8c87d6938ec611c7b425b38e391c80a2df59c2b4935f6fd65c7c2",
        ),
        FileEntry(
            "model-00003-of-00008.safetensors", 2_466_376_400,
            "30f574c764550d26c654cc3f5dd000b90b0c3305db955267c577001c1013fdf7",
        ),
        FileEntry(
            "model-00004-of-00008.safetensors", 2_466_376_432,
            "8fa3d9350f0a8cc97524617ff582e451159bfdba2ef0b2e372a627518ef681b1",
        ),
        FileEntry(
            "model-00005-of-00008.safetensors", 2_499_431_160,
            "5015ecacc86d897d20d5e42ba52ef83355d42f587d3b158ff897ec94847bd083",
        ),
        FileEntry(
            "model-00006-of-00008.safetensors", 1_831_435_704,
            "7463d75607185c118925cea6a60a5698aaa6f428e626bcee774572bdc28ef55d",
        ),
        FileEntry(
            "model-00007-of-00008.safetensors", 2_482_226_384,
            "b52aa2fab9640bcac5201a278f540b018c439ed4e99516d9ff30ea1ae399525e",
        ),
        FileEntry(
            "model-00008-of-00008.safetensors", 37_262_376,
            "a66ced85b619507e1970dc51be45786ff55803ccc63658765e412ea23d9a8ace",
        ),
        FileEntry(
            "model.safetensors.index.json", 91_965,
            blob_sha1="f561f7de1dc8d6ef3b071dc06bb7fba8e81a8e2b",
        ),
        FileEntry("processor_config.json", 537, blob_sha1="c6dd299f9d3cb6beb737b92bee63b7ed5f85743d"),
        FileEntry(
            "tokenizer.json", 11_421_892,
            "3fd169731d2cbde95e10bf356d66d5997fd885dd8dbb6fb4684da3f23b2585d8",
        ),
        FileEntry("tokenizer_config.json", 714, blob_sha1="6dd91914eff1204550a117eec5479027e50a8ff9"),
    ),
))


MANGA_OCR_PYTORCH = ModelSpec(
    model_id="manga-ocr-pytorch",
    directory="manga-ocr-pytorch",
    repo="mayocream/manga-ocr",
    revision="4380edba990b959c508752350955350c1c80c31c",
    files=(
        FileEntry("config.json", 77_546, blob_sha1="deb78906462c7ea5a5b891c7873461c5fed28d0d"),
        FileEntry(
            "model.safetensors", 462_959_024,
            "75cbff89aa1c03330b966b24867fd656a953a7df7e8f938a7a061d2b0eb4eb67",
        ),
        FileEntry(
            "preprocessor_config.json", 228,
            blob_sha1="b7414e73cf93e2818ed2c82d3d7bfc0d85991c13",
        ),
        FileEntry(
            "special_tokens_map.json", 112,
            blob_sha1="e7b0375001f109a6b8873d756ad4f7bbb15fbaa5",
        ),
        FileEntry(
            "tokenizer_config.json", 486,
            blob_sha1="a1f0a30b78d408adee24357ac88c51c65b4eaed6",
        ),
        FileEntry("vocab.txt", 24_072, blob_sha1="c2bd4e463e91d61f0c6e9a0cdaa221a50384c4dc"),
    ),
)


_PIPER_REPO = "rhasspy/piper-voices"
_PIPER_REVISION = "613b6e5ad36ddca4e70e171957291483dc244d9f"
PIPER_G2PW_ARCHIVE = FileEntry(
    "zh/zh_CN/_resources/g2pw.tar.gz", 112_991_734,
    "252c6f561c11014fbb243d70aec993a816d82109887b91edcda0261ab9967060",
    repo="datasets/rhasspy/piper-checkpoints", revision="d9dcad1bab528e4cb78c823999b7fb4a591ce11e",
)
_BERT_REPO = "google-bert/bert-base-chinese"
_BERT_REVISION = "8f23c25b06e129b6c986331a13d8d025a92cf0ea"
PIPER_G2PW_TOKENIZER_FILES = (
    FileEntry("tokenizer.json", 268_943, blob_sha1="dd9401af0a4713df0e75066ae78d5bf6fa6c7116",
              repo=_BERT_REPO, revision=_BERT_REVISION),
    FileEntry("tokenizer_config.json", 49, blob_sha1="2ba5de7675473164e07f3b3531748c9a6f113a2c",
              repo=_BERT_REPO, revision=_BERT_REVISION),
    FileEntry("vocab.txt", 109_540, blob_sha1="ca4f9781030019ab9b253c6dcb8c7878b6dc87a5",
              repo=_BERT_REPO, revision=_BERT_REVISION),
)
_PIPER_ROWS = (
    ("zh-cn-chaowen-medium", "Chinese Chaowen Medium", "zh", "zh/zh_CN/chaowen/medium/zh_CN-chaowen-medium", 63_221_984, "83a5268616ad0aa2d3e2b67158824b5e23b24e0973473ce28859c059457b824e", 4_360, "e9a4595ba70c0fef57f45598dc236c41afcb064f"),
    ("ja-jp-hi-fi-captain-medium", "Japanese Hi-Fi Captain Medium", "ja", "ja/ja_JP/hi_fi_captain/medium/ja_JP-hi_fi_captain-medium", 76_753_841, "03353b7ccece261223ad74de482eb7fcc7477214eae481e4202350529082258c", 6_057, "95888b2553bb0ebbfe858a77e0d2b8ba25ce88ad"),
    ("ko-kr-kss-medium", "Korean KSS Medium", "ko", "ko/ko_KR/kss/medium/ko_KR-kss-medium", 63_221_984, "4c734a734ae97d708ef94f147ad920d92b625a8a195b2c045ab3064c29ee0281", 6_222, "79843fc412440485a52d4632c4fa69f9e02be8d2"),
    ("es-es-davefx-medium", "Spanish DaveFX Medium", "es", "es/es_ES/davefx/medium/es_ES-davefx-medium", 63_221_984, "d2c9224e122321aac3c33343957fff4d0f465226cb74c66b0f520ca3f8c0dd07", 6_175, "ad50e483216781ad2393d17d941446320a8f97d4"),
    ("fr-fr-mls-medium", "French MLS Medium", "fr", "fr/fr_FR/mls/medium/fr_FR-mls-medium", 76_733_750, "0ed223f78466917f2bae05ee90096ce69ab1fdeb251f55590d0e7422d234e162", 7_036, "1d116b39932174613709e8ed25dd98879d6fb61b"),
    ("it-it-paola-medium", "Italian Paola Medium", "it", "it/it_IT/paola/medium/it_IT-paola-medium", 63_221_984, "f9b8658aa8c01f8280aa88488f6e7643a639b6225a81514c40440a01f6364a20", 6_114, "b6744e1851e24b73e449d7fdc6726d958552ab62"),
    ("pt-br-cadu-medium", "Portuguese Cadu Medium", "pt", "pt/pt_BR/cadu/medium/pt_BR-cadu-medium", 63_221_984, "d5a662e3f606d5a49dd29ba9ce90c304ae45dd9543f8b0c773bcb0de282499de", 6_256, "c73606251d490ee14e70b394c92bb7ef5812353d"),
    ("ru-ru-denis-medium", "Russian Denis Medium", "ru", "ru/ru_RU/denis/medium/ru_RU-denis-medium", 63_221_984, "879bc365cb14d1380e3f5ed6044162ccf54c99f6161871569b7f830aec3ce841", 6_196, "59da8d82e1416c9b53095278419c410ad2ed324b"),
)


def _piper_catalog() -> tuple[tuple[ModelSpec, ...], dict[str, str], dict[str, tuple[str, ...]]]:
    specs: list[ModelSpec] = []
    names: dict[str, str] = {}
    languages: dict[str, tuple[str, ...]] = {}
    for suffix, name, language, stem, size, digest, config_size, config_blob in _PIPER_ROWS:
        model_id = f"tts-piper-onnx-{suffix}"
        files = (
            FileEntry(f"{stem}.onnx", size, digest),
            FileEntry(f"{stem}.onnx.json", config_size, blob_sha1=config_blob),
        )
        if language == "zh":
            files += (PIPER_G2PW_ARCHIVE, *PIPER_G2PW_TOKENIZER_FILES)
        specs.append(with_modelscope_mirror(ModelSpec(
            model_id=model_id,
            directory=model_id,
            repo=_PIPER_REPO,
            revision=_PIPER_REVISION,
            files=files,
        )))
        names[model_id] = f"Piper {name} · ONNX Runtime"
        languages[model_id] = (language,)
    return tuple(specs), names, languages


PIPER_MULTILINGUAL_ONNX_SPECS, PIPER_MULTILINGUAL_ONNX_NAMES, PIPER_MULTILINGUAL_ONNX_LANGUAGES = (
    _piper_catalog()
)

SPEECH_VISION_EXPANSION_SPECS = (
    *VIBEVOICE_ASR_GGUF_SPECS,
    VIBEVOICE_ASR_PYTORCH,
    MANGA_OCR_PYTORCH,
    *PIPER_MULTILINGUAL_ONNX_SPECS,
)

