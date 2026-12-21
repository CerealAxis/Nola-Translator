"""Verified ModelScope snapshots for checkpoints shared with the Hugging Face catalog."""

from dataclasses import replace

from .manager import FileEntry, ModelSpec


# Hugging Face repo and pinned revision -> ModelScope repo and pinned revision.
_REPOS = {
    ("IndexTeam/Index-Nailong-9B", "b1eb976718173316d254756d73d5eb1a7d87ab61"):
        ("IndexTeam/Index-Nailong-9B", "b7a584c193833e73e4f7d86cc117a238bf7531b8"),
    ("IndexTeam/Index-Nailong-9B-FP4", "cac1e1cfe53769b5174bd58b746380a899232a56"):
        ("IndexTeam/Index-Nailong-9B-FP4", "aba04dd8890cd8dc16c1e53a14e865950076afde"),
    ("IndexTeam/Index-Nailong-9B-FP8", "0d1afd4b6be3b7bec4264a71da3a19c8ed9cb5cb"):
        ("IndexTeam/Index-Nailong-9B-FP8", "9a28a89cce944a70633fef3d2c8de7471bd8727a"),
    ("IndexTeam/Index-Nailong-9B-GGUF", "6a495efa273b70f41ac94ce649b1bdb2465dc520"):
        ("IndexTeam/Index-Nailong-9B-GGUF", "6587c532378a6c441a70e3080e1ded17a0cfb1ec"),
    ("IndexTeam/Index-Translate-omni-2B-GGUF", "41eb7bb3ad13308d2c2c07be76775d2fa31c43a5"):
        ("IndexTeam/Index-Translate-omni-2B-GGUF", "8c8d23ed3fb6f1598bcd5e9826d976fa6b9fe0d4"),
    ("IndexTeam/Index-Translate-omni-35B-GGUF", "7f065c67e4026f1f56696bcbef1b6ecc778e7ea2"):
        ("IndexTeam/Index-Translate-omni-35B-GGUF", "138bbd76a286b7971d85b260598f5b57bd1af73d"),
    ("IndexTeam/Index-Translate-omni-9B-GGUF", "69f4182223e55eb3e636fc7ae6b83bc6e7c5d87f"):
        ("IndexTeam/Index-Translate-omni-9B-GGUF", "f01d9ac250cfa7d82129f5652ef89666550977f6"),
    ("PaddlePaddle/PP-OCRv6_medium_rec_onnx", "50c7eacafc52fa7bcf4194e8cd08e46f8558504b"):
        ("PaddlePaddle/PP-OCRv6_medium_rec_onnx", "db5d610d492a14e3c34dc1fd4e9339bd369f79e6"),
    ("PaddlePaddle/PP-OCRv6_medium_rec_safetensors", "024cad6a831de75c2c3c26e711ba8c4a82ccd24b"):
        ("PaddlePaddle/PP-OCRv6_medium_rec_safetensors", "bfc538fda4b18a56bdaaa15ef10fe203d5e24a3e"),
    ("PaddlePaddle/PP-OCRv6_small_rec_onnx", "b8f84f0b80c529de40b4fbb3544b84fa7233a513"):
        ("PaddlePaddle/PP-OCRv6_small_rec_onnx", "296d43bc0ebced0fd9c605174aa5962e49810ab6"),
    ("PaddlePaddle/PP-OCRv6_small_rec_safetensors", "fe049fb103f57443fe8840c54ed06b702f3c1de5"):
        ("PaddlePaddle/PP-OCRv6_small_rec_safetensors", "0061838901e35db44cd9db16bdcf4df469c9b75e"),
    ("PaddlePaddle/PP-OCRv6_tiny_det_onnx", "2ba1506c0380b8f0b03dd142459aac66d4421f6c"):
        ("PaddlePaddle/PP-OCRv6_tiny_det_onnx", "7d7f5d128d9309ebf6de4f21f404dd583afdbae3"),
    ("PaddlePaddle/PP-OCRv6_tiny_rec_onnx", "2612ab37152ae0a677521bae4e1e3d4fb4cf7c30"):
        ("PaddlePaddle/PP-OCRv6_tiny_rec_onnx", "afba04b618200c5f4824531c6e42c957c6439d9a"),
    ("PaddlePaddle/PP-OCRv6_tiny_rec_safetensors", "6f2d2d51b4b4226d7a2329a02f416f4994106f3a"):
        ("PaddlePaddle/PP-OCRv6_tiny_rec_safetensors", "8dea38a985f6e30e6b546c0545c7f759459b41d0"),
    ("cstr/MOSS-Transcribe-Diarize-GGUF", "17b039a39e4cfd4e5f24c26c2a53c4e7ac28f651"):
        ("mysteriov/MOSS-Transcribe-Diarize-GGUF", "f100e8a9c8c66d1c2169946f860bc67821775023"),
    ("cstr/cosyvoice3-0.5b-2512-GGUF", "aa0ea5eb7279bcf54668bcbaa7348019de7d7178"):
        ("mysteriov/cosyvoice3-0.5b-2512-GGUF", "dd888b2cc495eb9c5de5dc0bd5453ca37172a5e4"),
    ("cstr/funasr-nano-GGUF", "5d4346e47c268ba91a332a148a1fd39b766408ac"):
        ("mysteriov/funasr-nano-GGUF", "3f2de6036b42eae197f5e47a5db03a3695bb0a1e"),
    ("cstr/kokoro-82m-GGUF", "ab19534a3b5cc12bc2741478e9790eadb328654a"):
        ("mysteriov/kokoro-82m-GGUF", "1583b681322fb62fdb0490f82af05b0bf371bccf"),
    ("cstr/mimo-asr-GGUF", "e2d7dfebf0afd8076771903e92958039c5074eab"):
        ("mysteriov/mimo-asr-GGUF", "43b8423752583c3dfafdf036be2e71a0ab2fd50d"),
    ("cstr/piper-voices-GGUF", "d1f80d187a377bb70fe06a064f49856e0972a98a"):
        ("mysteriov/piper-voices-GGUF", "1af3d1266e50ed6e18ba0a114d987b557d759aa6"),
    ("cstr/qwen3-asr-0.6b-GGUF", "58bd3202f835f46b24b17142cb503b0860c737a5"):
        ("mysteriov/qwen3-asr-0.6b-GGUF", "27e5b56c812f799d208cc948a89f745c1c57a08a"),
    ("cstr/qwen3-asr-1.7b-GGUF", "674df5d44b50a63e7102a18895ed20e3f91de301"):
        ("mysteriov/qwen3-asr-1.7b-GGUF", "d6c746c8a8b53311795bc7b524b827b88e819f83"),
    ("cstr/qwen3-tts-0.6b-base-GGUF", "94072f5c394b4dc4d98e97cc874800dde6ecacda"):
        ("mysteriov/qwen3-tts-0.6b-base-GGUF", "c6e0d1ee2cdbb71be85d38517a5aec9915f2eefc"),
    ("cstr/qwen3-tts-0.6b-customvoice-GGUF", "29094dcb46f19b0898616aa9aeb876aa9aa6e086"):
        ("mysteriov/qwen3-tts-0.6b-customvoice-GGUF", "e0a826c78bf78b84d518149e2431de994c9d991d"),
    ("cstr/qwen3-tts-1.7b-base-GGUF", "1d9fa40e85c64e699f3f9fea5aa7fc69a7b2d4ff"):
        ("mysteriov/qwen3-tts-1.7b-base-GGUF", "03a93917b2949f11a2133e9df21a70b7b33f196a"),
    ("cstr/qwen3-tts-1.7b-customvoice-GGUF", "4b5b1f6433ab161098601c0bcdc8a69dbf0830ad"):
        ("mysteriov/qwen3-tts-1.7b-customvoice-GGUF", "8328d08e431485b39846474649fe371eb52b4b0d"),
    ("cstr/qwen3-tts-1.7b-voicedesign-GGUF", "e3646df398d00b77f0e907a19a44f1a3723af14d"):
        ("mysteriov/qwen3-tts-1.7b-voicedesign-GGUF", "00651ce2499a787406fca2aefd984631eb05145e"),
    ("cstr/vibevoice-asr-GGUF", "f316299d4b39b2990d751c55b3dd6daab61677c7"):
        ("mysteriov/vibevoice-asr-GGUF", "742b7f39f7825b1d68d5b4013a82cf47533312f4"),
    ("ggml-org/Kokoro-82M-GGUF", "ed4a98eab16351c7d803ff011e88267a5b036666"):
        ("ggml-org/Kokoro-82M-GGUF", "8ef578490cdbd25f8cea2671f66e4652bd3a6a7a"),
    ("ggml-org/Qwen3-TTS-12Hz-1.7B-Base-GGUF", "ca27d74bc954b73dadab5b71ca265d87fc861a7c"):
        ("ggml-org/Qwen3-TTS-12Hz-1.7B-Base-GGUF", "fa870b8a0b6cbcd9ba4a86970d82d3c9d11c643a"),
    ("ggml-org/VibeVoice-ASR-GGUF", "e010fe1a89c48d696c11e57816c1da1b8406c305"):
        ("ggml-org/VibeVoice-ASR-GGUF", "0839f0b6a5d217569f8d6503ec3a5409e9051d63"),
    ("hexgrad/Kokoro-82M", "f3ff3571791e39611d31c381e3a41a3af07b4987"):
        ("hexgrad/Kokoro-82M", "cfde5827441f4e33047bf05b966f46b105c5881d"),
    ("microsoft/VibeVoice-ASR-HF", "f22241c2062b3b25272bf117397e03d73381037a"):
        ("microsoft/VibeVoice-ASR-HF", "1ad289062eb38026329d67710e846984f58d7a1c"),
    ("onnx-community/Kokoro-82M-v1.0-ONNX", "1939ad2a8e416c0acfeecc08a694d14ef25f2231"):
        ("onnx-community/Kokoro-82M-v1.0-ONNX", "6874c86e40d508f7527fa512b263b054a6b81aa8"),
    ("onnx-community/translategemma-text-4b-it-ONNX", "f7874a1ac60758872a4f78aac0df95b17b776994"):
        ("onnx-community/translategemma-text-4b-it-ONNX", "3a80304d60221ef38dd4bdd4516814b34368ef09"),
    ("openai/whisper-base", "e37978b90ca9030d5170a5c07aadb050351a65bb"):
        ("openai-mirror/whisper-base", "e3cb7dcb58568d717a9fe5b8b2ad01633d94526b"),
    ("openai/whisper-medium", "abdf7c39ab9d0397620ccaea8974cc764cd0953e"):
        ("openai-mirror/whisper-medium", "574419aa496bc40cf70f53700b6d25435824740d"),
    ("openai/whisper-small", "973afd24965f72e36ca33b3055d56a652f456b4d"):
        ("openai-mirror/whisper-small", "7d141bef7cdfdb3fb1ab0dbb324dd6d1f2c820db"),
    ("openai/whisper-tiny", "169d4a4341b33bc18d8881c4b69c2e104e1cc0af"):
        ("openai-mirror/whisper-tiny", "689008f4159ef574fdce4c0b245c5c008f33374e"),
    ("rhasspy/piper-voices", "613b6e5ad36ddca4e70e171957291483dc244d9f"):
        ("rhasspy/piper-voices", "450234b046fd90d76644b02ebf6cd1f9432ab9d3"),
    ("third-intelligence/Haas-ja-v1.0", "660728d39019e5e065046154beca44ac9a66a540"):
        ("third-intelligence/Haas-ja-v1.0", "54910b30b9ec170037d4f6b7e43a175074758c45"),
    ("unsloth/Hy-MT2-1.8B-GGUF", "0378cc2780f462f0fd397d0cdd244d2f769de40e"):
        ("unsloth/Hy-MT2-1.8B-GGUF", "2296e9a29c0a1fbb4f48c36c95339e227f627e3e"),
    ("unsloth/Hy-MT2-7B-GGUF", "818a655121a71debd854df6ae252f94380e28d61"):
        ("unsloth/Hy-MT2-7B-GGUF", "3a1070be9d3366387728889b5f6af9eede59bb4b"),
    ("unsloth/Qwen3.5-0.8B-GGUF", "6ab461498e2023f6e3c1baea90a8f0fe38ab64d0"):
        ("unsloth/Qwen3.5-0.8B-GGUF", "88467eb7c8e3b6e7894c794f373050d4dbc6ae8a"),
    ("unsloth/Qwen3.5-27B-GGUF", "3221f178a6b842d04f1fb42f1c413534adcc0a6a"):
        ("unsloth/Qwen3.5-27B-GGUF", "ca3f523baabdf157f0f424069160c7ba61b39941"),
    ("unsloth/Qwen3.5-2B-GGUF", "f6d5376be1edb4d416d56da11e5397a961aca8ae"):
        ("unsloth/Qwen3.5-2B-GGUF", "90057e31161eb95cc0bc1413c4f53b44de9b49c8"),
    ("unsloth/Qwen3.5-4B-GGUF", "e87f176479d0855a907a41277aca2f8ee7a09523"):
        ("unsloth/Qwen3.5-4B-GGUF", "167b4afc359863325cb4164418c715421b4e9118"),
    ("unsloth/Qwen3.5-9B-GGUF", "3885219b6810b007914f3a7950a8d1b469d598a5"):
        ("unsloth/Qwen3.5-9B-GGUF", "ae90f0d1c1be2b9250b0ef68265615f6fe3c777b"),
}

_DEPENDENCIES = {
    ("cstr/kokoro-voices-GGUF", "1c98db113c69e3feef9644cf0aaec5c0bea02a8e"):
        ("mysteriov/kokoro-voices-GGUF", "03e0646233c9d6fd6d970eaf8a7b9bd74e207702"),
    ("cstr/mimo-tokenizer-GGUF", "fa380f4c49a8e8c62c02c00d0da5e263fc5b0dcf"):
        ("mysteriov/mimo-tokenizer-GGUF", "fb68ba816edc57aa57f6d8e2b8d62e42a46d355a"),
    ("cstr/qwen3-tts-tokenizer-12hz-GGUF", "344e279551177654762e5c7d39e217834325f222"):
        ("mysteriov/qwen3-tts-tokenizer-12hz-GGUF", "fa586fa7ae5d8ccd0299795847148fb1e53aced0"),
    ("cstr/qwen3-tts-voices-GGUF", "6ee1102f782cab1f17842983044ac51cf57884d8"):
        ("mysteriov/qwen3-tts-voices-GGUF", "a27f19b872ffc29fab11bce70b4c65095de5cc28"),
}

# Metadata files whose size or SHA-256 is defined by the ModelScope snapshot.
_FILE_OVERRIDES = {
    "IndexTeam/Index-Nailong-9B": {
        "chat_template.jinja": (7_756, "a4aee8afcf2e0711942cf848899be66016f8d14a889ff9ede07bca099c28f715"),
        "config.json": (1_981, "e673432d4090538b482fbce2701a61ddb15154d94253cfa1a7549978f58359b6"),
        "model.safetensors.index.json": (42_469, "b1114fd504150d999c5a2ec059347a06624024e06850e23846f00fd878af8060"),
        "tokenizer_config.json": (1_126, "353c083805d863719e54973335a38e252a92e1ac64d32b83bb0b333cc1644ef2"),
    },
    "IndexTeam/Index-Nailong-9B-FP4": {
        "chat_template.jinja": (7_756, "a4aee8afcf2e0711942cf848899be66016f8d14a889ff9ede07bca099c28f715"),
        "config.json": (8_978, "5edbc26d28a4e2bec12b74dca60c75d71222c72755aba2703b768b2849ac495c"),
        "generation_config.json": (134, "689f4070fa9e3e9836da906ac4a41d5442936ae0a133c76255922c3540b18256"),
        "model.safetensors.index.json": (71_228, "bd48b9bbdf540b68f44be732b54483a66da072446e9938fe8234eca808c25792"),
        "tokenizer_config.json": (1_126, "353c083805d863719e54973335a38e252a92e1ac64d32b83bb0b333cc1644ef2"),
    },
    "IndexTeam/Index-Nailong-9B-FP8": {
        "chat_template.jinja": (7_756, "a4aee8afcf2e0711942cf848899be66016f8d14a889ff9ede07bca099c28f715"),
        "config.json": (3_288, "48f65022e8f8369e1cc199eaab97153d0fac66262cbcdc6f747e9879fa0f8f2b"),
        "generation_config.json": (134, "689f4070fa9e3e9836da906ac4a41d5442936ae0a133c76255922c3540b18256"),
        "model.safetensors.index.json": (57_928, "d7537fcf8755f7b19618240c0f7a130fc87ed0730843fd36dc4c097824962b86"),
        "tokenizer_config.json": (1_126, "353c083805d863719e54973335a38e252a92e1ac64d32b83bb0b333cc1644ef2"),
    },
    "PaddlePaddle/PP-OCRv6_medium_rec_onnx": {
        "inference.yml": (150_580, "991b700facf5b50a7de193468207d5f4255b538dde0d312ae3b7c7a9b6873129"),
    },
    "cstr/qwen3-tts-voices-GGUF": {
        "qwen3-tts-voice-default.gguf": (11_104, "031c1b7f397b5f11db237dd39671042f994f1dd6b55369b64e4e72bc723efb28"),
    },
    "hexgrad/Kokoro-82M": {
        "config.json": (2_351, "5abb01e2403b072bf03d04fde160443e209d7a0dad49a423be15196b9b43c17f"),
    },
    "microsoft/VibeVoice-ASR-HF": {
        "chat_template.jinja": (1_243, "facaa74472ce1cc68fd19be60062e202ec5ce8b7b87c28a28a7d27f6adfef58d"),
        "config.json": (2_920, "89e5f9e4932e72cd8ace355e80b8c5c0e4ac6f6a92e97bf47e8b8ffdca1035e0"),
        "generation_config.json": (281, "0d18916d2ae79a3cebc7b05d99fd66203c6180a64dfeb4586856c104bcd46e32"),
        "model.safetensors.index.json": (91_965, "c807b82f9bb711f0fd3cc9cc138abccb3bcb1e27a002605cc4fbb3c113d322f3"),
        "processor_config.json": (537, "918e2554dde40a1558a2c9c5f1ae4e077b594c00c14276f776ad67c73a2eb6a6"),
        "tokenizer_config.json": (714, "64029a57ca4f977c2f50fe95dda323a923d4b5f9e31836257610c0362c8e683c"),
    },
    "onnx-community/Kokoro-82M-v1.0-ONNX": {
        "config.json": (44, "df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f"),
        "tokenizer.json": (3_497, "77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34"),
    },
    "onnx-community/translategemma-text-4b-it-ONNX": {
        "chat_template.jinja": (16_982, "5e85514635b80a62b64c9982810bfdfbdd482be9a59ed12c25ded2bf3aabddaf"),
        "config.json": (2_206, "47c790c9167f1e47af7d643663b8eee844c29a8dfd89710b53aaa533d876d723"),
        "generation_config.json": (155, "0c3b39f63a158ad99851855d492a00c298fae927c4addd0b4e8e7256f4c014a8"),
        "tokenizer_config.json": (20_771, "12dc84a6949bdbd5736568bf57fa2f9f321c47d9e16a481461f69a9262c75d24"),
    },
    "openai/whisper-base": {
        "added_tokens.json": (34_604, "9715fd2243b6f06a5858b5e32950d2853f73dd5bc201aafcf76f5082a2d8acd1"),
        "config.json": (1_983, "a153c53883a6799b6f056b4a8d1a515c9926d03994682ba88a7616618d7da0c1"),
        "generation_config.json": (3_807, "444b3f636d2fff89dd9ecf549e2a085b61f7ff0fa0246d4628bac6a3b8cc9ba4"),
        "merges.txt": (493_869, "2df2990a395e35e8dfbc7511e08c12d56018d8d04691e0133e5d63b21e154dc6"),
        "normalizer.json": (52_666, "bf1c507dc8724ca9cf9903640dacfb69dae2f00edee4f21ceba106a7392f26dd"),
        "preprocessor_config.json": (184_990, "9b5cd03a36fbb8a627c64d98a5b5b126ead95a77720723944487311f0110b666"),
        "special_tokens_map.json": (2_194, "e67ae3a0aaa99abcd9f187138e12db1f65c16a14761c50ef10eef2c174a7a691"),
        "tokenizer.json": (2_480_466, "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566"),
        "tokenizer_config.json": (282_683, "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce"),
        "vocab.json": (835_550, "8f680bba319e01a653d2e8a5dbc17a9157179e0576e6ce74ce0c06356c6e24f9"),
    },
    "openai/whisper-medium": {
        "added_tokens.json": (34_604, "9715fd2243b6f06a5858b5e32950d2853f73dd5bc201aafcf76f5082a2d8acd1"),
        "config.json": (1_991, "18706810eb740d1dc54d1db181358d5f8578600d0f449e51dfd4798c0223a1f5"),
        "generation_config.json": (3_755, "503290bc2da3923915d96a96ab96ddaa76e7ea18fbd4c5c1822a2947c82c86db"),
        "merges.txt": (493_869, "2df2990a395e35e8dfbc7511e08c12d56018d8d04691e0133e5d63b21e154dc6"),
        "normalizer.json": (52_666, "bf1c507dc8724ca9cf9903640dacfb69dae2f00edee4f21ceba106a7392f26dd"),
        "preprocessor_config.json": (184_990, "9b5cd03a36fbb8a627c64d98a5b5b126ead95a77720723944487311f0110b666"),
        "special_tokens_map.json": (2_194, "e67ae3a0aaa99abcd9f187138e12db1f65c16a14761c50ef10eef2c174a7a691"),
        "tokenizer.json": (2_480_466, "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566"),
        "tokenizer_config.json": (282_683, "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce"),
        "vocab.json": (835_550, "8f680bba319e01a653d2e8a5dbc17a9157179e0576e6ce74ce0c06356c6e24f9"),
    },
    "openai/whisper-small": {
        "added_tokens.json": (34_604, "9715fd2243b6f06a5858b5e32950d2853f73dd5bc201aafcf76f5082a2d8acd1"),
        "config.json": (1_967, "e6a2b489da1b5aed65a8eb8d1e7466fa867ad5643a8bc138ba708bd56b2875c4"),
        "generation_config.json": (3_868, "71565b8ef50d0bf7a1193ed4bbed195b94e70c18894d81bba2f1233dcec3ab53"),
        "merges.txt": (493_869, "2df2990a395e35e8dfbc7511e08c12d56018d8d04691e0133e5d63b21e154dc6"),
        "normalizer.json": (52_666, "bf1c507dc8724ca9cf9903640dacfb69dae2f00edee4f21ceba106a7392f26dd"),
        "preprocessor_config.json": (184_990, "9b5cd03a36fbb8a627c64d98a5b5b126ead95a77720723944487311f0110b666"),
        "special_tokens_map.json": (2_194, "e67ae3a0aaa99abcd9f187138e12db1f65c16a14761c50ef10eef2c174a7a691"),
        "tokenizer.json": (2_480_466, "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566"),
        "tokenizer_config.json": (282_683, "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce"),
        "vocab.json": (835_550, "8f680bba319e01a653d2e8a5dbc17a9157179e0576e6ce74ce0c06356c6e24f9"),
    },
    "openai/whisper-tiny": {
        "added_tokens.json": (34_604, "9715fd2243b6f06a5858b5e32950d2853f73dd5bc201aafcf76f5082a2d8acd1"),
        "config.json": (1_983, "ffdccec4f3211f4c63310f2b7098f309fe70f3952cedc5e4d11e43f5b2379b98"),
        "generation_config.json": (3_747, "a5d5325911f16e74001a72fa13d6e208eee51548f994646de1f4b4cc8b35b512"),
        "merges.txt": (493_869, "2df2990a395e35e8dfbc7511e08c12d56018d8d04691e0133e5d63b21e154dc6"),
        "normalizer.json": (52_666, "bf1c507dc8724ca9cf9903640dacfb69dae2f00edee4f21ceba106a7392f26dd"),
        "preprocessor_config.json": (184_990, "9b5cd03a36fbb8a627c64d98a5b5b126ead95a77720723944487311f0110b666"),
        "special_tokens_map.json": (2_194, "e67ae3a0aaa99abcd9f187138e12db1f65c16a14761c50ef10eef2c174a7a691"),
        "tokenizer.json": (2_480_466, "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566"),
        "tokenizer_config.json": (282_683, "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce"),
        "vocab.json": (835_550, "8f680bba319e01a653d2e8a5dbc17a9157179e0576e6ce74ce0c06356c6e24f9"),
    },
    "rhasspy/piper-voices": {
        "de/de_DE/eva_k/x_low/de_DE-eva_k-x_low.onnx.json": (4_158, "ef14b3dcb279ab4b18422a7a132877bee7a148821bd91152fb7ae9c4b3d79625"),
        "de/de_DE/karlsson/low/de_DE-karlsson-low.onnx.json": (4_159, "3b2095adbfeede316f22007a0a09d4bfc25514b7189850740b06800a6cfb9838"),
        "de/de_DE/kerstin/low/de_DE-kerstin-low.onnx.json": (4_158, "56e708556b7b9b7a53c4f8957e021421e69f11a600962bba554cffbe72cf2d47"),
        "de/de_DE/mls/medium/de_DE-mls-medium.onnx.json": (8_948, "b0af1c89ddfdc72d32e015729b0e89b99eec13c2c8caa1db7488d98e9e570b40"),
        "de/de_DE/ramona/low/de_DE-ramona-low.onnx.json": (4_157, "64906ab7a050ac685fa3dcea044baa798f67ed77be164f9c668a69298c6487d2"),
        "de/de_DE/thorsten/high/de_DE-thorsten-high.onnx.json": (4_875, "6de734444e4c3f9e33b7ebe2746dbc19b71e85f613e79c65acf623200b99a76a"),
        "de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx.json": (6_455, "e5bb7410dcbbcc0be6f4544f6bc66612b315ab5cb3099ec44bb46d860bc7cca9"),
        "de/de_DE/thorsten_emotional/medium/de_DE-thorsten_emotional-medium.onnx.json": (5_031, "92895b9e99f7cfc13f4a9879da615c3d6e0baa4d660e26d7b685abdd27a6d1d3"),
        "en/en_GB/cori/medium/en_GB-cori-medium.onnx.json": (6_354, "7204f5ead17759278419129290e51ebb414f09f7ac6cd0e567532592956bbbac"),
        "en/en_US/libritts_r/medium/en_US-libritts_r-medium.onnx.json": (20_123, "b471dc60d2d8335e819c393d196d6fbf792817f40051257b269878505bc9afb3"),
        "es/es_ES/davefx/medium/es_ES-davefx-medium.onnx.json": (6_175, "7d82d069eccca0f87963bd23c33166fe1ef6d24a6b231543931bfe692397f256"),
        "fr/fr_FR/mls/medium/fr_FR-mls-medium.onnx.json": (7_036, "252b0b0a6e4cc4949e23eccb956f9c779986c32f934f2f7e2191e5fdc2edca61"),
        "it/it_IT/paola/medium/it_IT-paola-medium.onnx.json": (6_114, "10e46e8534dd2d4051f1534ba6542f189f854454acea44a6d45ff464a83260fa"),
        "ja/ja_JP/hi_fi_captain/medium/ja_JP-hi_fi_captain-medium.onnx.json": (6_057, "e798dc33c968722517210bf9001330db7a0bf662dc55f68732663d1e46b3e3cb"),
        "ko/ko_KR/kss/medium/ko_KR-kss-medium.onnx.json": (6_222, "e48e17b31111ab49e1f2f22cd93954fb0cfdd22a5df338673ef776fd4d4d6508"),
        "pt/pt_BR/cadu/medium/pt_BR-cadu-medium.onnx.json": (6_256, "28c27ae86debf5e304176c5be533bbb3a483e456f42272eeb7dbfede48dae741"),
        "ru/ru_RU/denis/medium/ru_RU-denis-medium.onnx.json": (6_196, "5891b94580ae739a8cdc5d17591db6800333f85164d13599aca893883d99b9eb"),
    },
}


def with_modelscope_mirror(spec: ModelSpec) -> ModelSpec:
    source = _REPOS.get((spec.repo, spec.revision))
    if spec.modelscope_repo or source is None:
        return spec
    repo, revision = source
    files: list[FileEntry] = []
    for entry in spec.files:
        metadata = _FILE_OVERRIDES.get(entry.repo or spec.repo, {})
        size, digest = metadata.get(entry.path, (entry.size, entry.sha256))
        if entry.repo:
            dependency = _DEPENDENCIES.get((entry.repo, entry.revision))
            if dependency is None:
                return spec
            dependency_repo, dependency_revision = dependency
            files.append(FileEntry(
                entry.path, size, digest,
                modelscope_repo=dependency_repo, modelscope_revision=dependency_revision,
            ))
        elif entry.path in metadata:
            files.append(FileEntry(entry.path, size, digest))
        else:
            files.append(entry)
    return replace(spec, modelscope_repo=repo, modelscope_revision=revision, modelscope_files=tuple(files))
