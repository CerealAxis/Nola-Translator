"""Pinned Piper ONNX voices matching the built-in CrispASR choices."""
from __future__ import annotations

from .manager import FileEntry, ModelSpec
from .modelscope_mirrors import with_modelscope_mirror


PIPER_ONNX_REPO = "rhasspy/piper-voices"
PIPER_ONNX_REVISION = "613b6e5ad36ddca4e70e171957291483dc244d9f"

_ROWS = (
    ("en-gb-cori-medium", "English (UK) Cori Medium", "en",
     "en/en_GB/cori/medium/en_GB-cori-medium", 63_221_984,
     "2e0a55e140de672aa19b182602b407607bd2e6c35fc6020c0b1516053c02e995",
     6_354, "a47e8f7e69350ede18e714dd08c4c96d769b81cf"),
    ("de-de-eva-k-x-low", "German Eva K X-Low", "de",
     "de/de_DE/eva_k/x_low/de_DE-eva_k-x_low", 20_628_813,
     "e88cf290fbfb768bf111330d2e8a46e376b0d85e3423a28bfebbc863a260dad8",
     4_158, "f6e08730748ef4dd26d7477544f1386f4112a32a"),
    ("de-de-karlsson-low", "German Karlsson Low", "de",
     "de/de_DE/karlsson/low/de_DE-karlsson-low", 63_104_526,
     "f9793bf7e461a472b3916cf260774bfc9812e9eb72601b147ed649d01064e8fe",
     4_159, "045aec0753965f021e5bc769f55ca231fd2108e9"),
    ("de-de-kerstin-low", "German Kerstin Low", "de",
     "de/de_DE/kerstin/low/de_DE-kerstin-low", 63_104_526,
     "d352a7641892cebf2903859af94e9ba81a141110215fe3943bcda7f7da401b7a",
     4_158, "b673a5cfc6c61aa724c5a2526cd416db385b7268"),
    ("de-de-mls-medium", "German MLS Medium", "de",
     "de/de_DE/mls/medium/de_DE-mls-medium", 76_961_079,
     "69cd1d2aa5a35839a518966fcc4924b5f93e5f8c948ed0752b1a616ad53f65bf",
     8_948, "e19ff0af14302b97b23eeb730c851503f4cfe9fb"),
    ("de-de-ramona-low", "German Ramona Low", "de",
     "de/de_DE/ramona/low/de_DE-ramona-low", 63_104_526,
     "a1068592532aad8c49bf3d1a01b8749c11d7dba726689ee28ad64e7b627ae4c5",
     4_157, "5a4c493fea278cf0eb79f7321b1e9c4d0a840f8a"),
    ("de-de-thorsten-high", "German Thorsten High", "de",
     "de/de_DE/thorsten/high/de_DE-thorsten-high", 113_895_201,
     "9df1c43c61149ef9b39e618e2b861fbe41e1fcea9390b2dac62e8761573ea4f1",
     4_875, "2329bd2dfa0c3d7aac10f25fb8fabf754a01ffcf"),
    ("de-de-thorsten-medium", "German Thorsten Medium", "de",
     "de/de_DE/thorsten/medium/de_DE-thorsten-medium", 63_221_984,
     "fd270eb3d1ebf91d763f8a0f949b1b1bebdfefaea18c3aaf8577dd34536e064f",
     6_455, "b1cb33f3c82ff46c225e760037988d4133f3bfda"),
    ("de-de-thorsten-emotional-medium", "German Thorsten Emotional Medium", "de",
     "de/de_DE/thorsten_emotional/medium/de_DE-thorsten_emotional-medium", 76_745_905,
     "c1764e652266cd6dcebf1b95c61973df5970a5f5272e94b655ff1ddf9a99d1ff",
     5_031, "a84f9e201f1f499bd2a51a1dd62ce332376fdccc"),
    ("en-us-libritts-r-medium", "English (US) LibriTTS-R Medium", "en",
     "en/en_US/libritts_r/medium/en_US-libritts_r-medium", 78_580_914,
     "10bb85e071d616fcf4071f369f1799d0491492ab3c5d552ec19fb548fac13195",
     20_123, "f877428b44f80af0017343815f453d7830a22864"),
)


def _catalog() -> tuple[tuple[ModelSpec, ...], dict[str, str], dict[str, tuple[str, ...]]]:
    specs: list[ModelSpec] = []
    names: dict[str, str] = {}
    languages: dict[str, tuple[str, ...]] = {}
    for suffix, name, language, stem, model_size, model_sha, config_size, config_blob in _ROWS:
        model_id = f"tts-piper-onnx-{suffix}"
        specs.append(with_modelscope_mirror(ModelSpec(
            model_id=model_id,
            directory=model_id,
            repo=PIPER_ONNX_REPO,
            revision=PIPER_ONNX_REVISION,
            files=(
                FileEntry(f"{stem}.onnx", model_size, model_sha),
                FileEntry(f"{stem}.onnx.json", config_size, blob_sha1=config_blob),
            ),
        )))
        names[model_id] = f"Piper {name} · ONNX Runtime"
        languages[model_id] = (language,)
    return tuple(specs), names, languages


PIPER_ONNX_SPECS, PIPER_ONNX_NAMES, PIPER_ONNX_LANGUAGES = _catalog()
