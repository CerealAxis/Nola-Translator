"""Pinned local model sources for the model workspace."""

from .manager import FileEntry, ModelSpec
from .modelscope_mirrors import with_modelscope_mirror

WHISPER_LANGUAGES = tuple((
    "en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr "
    "bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn "
    "yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su"
).split())
TRANSLATEGEMMA_LANGUAGES = tuple((
    "ar bn pt bg fr ca zh zh-Hant hr cs da nl et tl fi de el gu he hi hu is id it ja kn ko lv lt ml mr "
    "es no fa pl pa ro ru sr sk sl sw sv ta te th tr uk ur vi zu en"
).split())

def _shared_snapshot(model_id, repo, revision, mirror, mirror_revision, files, *, directory=None):
    return ModelSpec(model_id, directory or model_id, repo, revision, files,
                     modelscope_repo=mirror, modelscope_revision=mirror_revision, modelscope_files=files)


def _modelscope_snapshot(model_id, repo, revision, files):
    return ModelSpec(model_id, model_id, "", revision, files,
                     modelscope_repo=repo, modelscope_revision=revision, modelscope_files=files)


WHISPER_SPECS = (
    ModelSpec(
        "whisper-tiny", "whisper-tiny",
        "ggerganov/whisper.cpp", "5359861c739e955e79d9a303bcbc70fb988958b1",
        (
            FileEntry("ggml-tiny.bin", 77691713, sha256="be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21"),
        ),
    ),
    ModelSpec(
        "whisper-base", "whisper-base",
        "ggerganov/whisper.cpp", "5359861c739e955e79d9a303bcbc70fb988958b1",
        (
            FileEntry("ggml-base.bin", 147951465, sha256="60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe"),
        ),
    ),
    ModelSpec(
        "whisper-small", "whisper-small",
        "ggerganov/whisper.cpp", "5359861c739e955e79d9a303bcbc70fb988958b1",
        (
            FileEntry("ggml-small.bin", 487601967, sha256="1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b"),
        ),
    ),
    ModelSpec(
        "whisper-medium", "whisper-medium",
        "ggerganov/whisper.cpp", "5359861c739e955e79d9a303bcbc70fb988958b1",
        (
            FileEntry("ggml-medium.bin", 1533763059, sha256="6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208"),
        ),
    ),
    ModelSpec(
        "whisper-large-v3-turbo-q5-0", "whisper-large-v3-turbo-q5-0",
        "ggerganov/whisper.cpp", "5359861c739e955e79d9a303bcbc70fb988958b1",
        (
            FileEntry("ggml-large-v3-turbo-q5_0.bin", 574041195, sha256="394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2"),
        ),
    ),
    ModelSpec(
        "whisper-large-v3-q5-0", "whisper-large-v3-q5-0",
        "ggerganov/whisper.cpp", "5359861c739e955e79d9a303bcbc70fb988958b1",
        (FileEntry("ggml-large-v3-q5_0.bin", 1_081_140_203,
                   sha256="d75795ecff3f83b5faa89d1900604ad8c780abd5739fae406de19f23ecd98ad1"),),
    ),
)

TRANSLATEGEMMA_SPECS = (
    ModelSpec(
        "translategemma-4b-q4-k-m", "translategemma-4b-q4-k-m",
        "mradermacher/translategemma-4b-it-GGUF", "d37868f759d2f817a43d28dd80cf9f982ffa62fd",
        (
            FileEntry("translategemma-4b-it.Q4_K_M.gguf", 2489909760, sha256="81200d03e843d2ec1ece6eeafe7d13cb6e5211e1fcd336ade55790b683a08330"),
        ),
    ),
    ModelSpec(
        "translategemma-12b-q4-k-m", "translategemma-12b-q4-k-m",
        "mradermacher/translategemma-12b-it-GGUF", "41d7c8aa650b26791225ad9d0597e674e680da96",
        (
            FileEntry("translategemma-12b-it.Q4_K_M.gguf", 7300794112, sha256="b7aac4b4be7ab0c49b6556c29c4467e74313df7f1e95d9f9676bb2adf0afa528"),
        ),
    ),
)

HUNYUAN_OCR = _shared_snapshot(
    "hunyuan-ocr-q8-0",
    "ggml-org/HunyuanOCR-GGUF", "8e070c9ad79e4ca97a9b4daa2f1ce17e8759afb1",
    "ggml-org/HunyuanOCR-GGUF", "bd1e962bd5f0c7e2ae6c011572dcc6b74248c530",
    (
        FileEntry("HunyuanOCR-Q8_0.gguf", 577949408, sha256="cdafc794cafeae377868d7a40a70e282a737e39abe77c0d8b73614447b364a21"),
        FileEntry("mmproj-HunyuanOCR-Q8_0.gguf", 732938240, sha256="b77913164ff73d4c0dc4d994e236ed72bacbbe5c5db1ec9b2828627b46c32804"),
    ),
)
HUNYUAN_OCR_BF16 = _shared_snapshot(
    "hunyuan-ocr-bf16",
    "ggml-org/HunyuanOCR-GGUF", "8e070c9ad79e4ca97a9b4daa2f1ce17e8759afb1",
    "ggml-org/HunyuanOCR-GGUF", "bd1e962bd5f0c7e2ae6c011572dcc6b74248c530",
    (
        FileEntry("HunyuanOCR-bf16.gguf", 1_083_218_528, sha256="a160215620dbd0ab43ec6faa28259654fd24c929953aa97c765176f7c0363217"),
        FileEntry("mmproj-HunyuanOCR-bf16.gguf", 997_235_840, sha256="46401739a91d0778d86369bb952db685b215512d61a941c3b859f337f6014fcd"),
    ),
)
HUNYUAN_OCR_GGUF_SPECS = (HUNYUAN_OCR, HUNYUAN_OCR_BF16)

MOSS_TTS = ModelSpec(
    "tts-moss-tts-nano-100m-onnx", "tts-moss-tts-nano-100m-onnx",
    "OpenMOSS-Team/MOSS-TTS-Nano-100M-ONNX", "1a901c370ea95b087bb36ed0b6e227c51c9801ef",
    (
        FileEntry("browser_poc_manifest.json", 503354, blob_sha1="8a04b980c3b9ea2f56747650ea255efe421ada38"),
        FileEntry("moss_tts_decode_step.onnx", 291483, sha256="698cbc2fc1c2feca16e5895614ed52bbb32ded10f236c076f477b2e69abf32d8"),
        FileEntry("moss_tts_global_shared.data", 440813568, sha256="bce8312c3df6a44545302cae229b61054fe0672e0b252ba59cba47adeed831dc"),
        FileEntry("moss_tts_local_cached_step.onnx", 53685, sha256="aa9035fefc1c138a951a8bcfc0374fb03a25f1ece67f7f7f53bce349b84a1dd5"),
        FileEntry("moss_tts_local_decoder.onnx", 49231, sha256="51aa754301b38550a5f9adda0ad93bd3dc95819afb511e6dcabf4a90b345a454"),
        FileEntry("moss_tts_local_fixed_sampled_frame.onnx", 471262, sha256="40cdb00efc171c450cf91468e01429caa41b0252222cd308e978f58fe354afa8"),
        FileEntry("moss_tts_local_shared.data", 229678080, sha256="bae7782032c0fb12490ab42afe009f87ae6c75a0f0596fc7b5c08e4d5ee93916"),
        FileEntry("moss_tts_prefill.onnx", 283305, sha256="d56126dcd0574c2f15d98fc6b35eda68d0386b5bd9c5e38e28548d6f2ea8f3db"),
        FileEntry("tokenizer.model", 470897, sha256="c353ee1479b536bf414c1b247f5542b6607fb8ae91320e5af1781fee200fddff"),
        FileEntry("tts_browser_onnx_meta.json", 4487, blob_sha1="883597607ce139b2c4871468396af2c088ed2fe0"),
        FileEntry("codec_browser_onnx_meta.json", 17036, blob_sha1="886953a56489516b847b7c1c953bde063eb78faa",
                repo="OpenMOSS-Team/MOSS-Audio-Tokenizer-Nano-ONNX", revision="ceff0d0749bfb3fa2d61149794ec6feef0d1e1ae"),
        FileEntry("moss_audio_tokenizer_decode_full.onnx", 681902, sha256="0fbbafe3fd4afa2a019af5c5ced204af6e2d1db044fa40f021525d2aee95b4ac",
                repo="OpenMOSS-Team/MOSS-Audio-Tokenizer-Nano-ONNX", revision="ceff0d0749bfb3fa2d61149794ec6feef0d1e1ae"),
        FileEntry("moss_audio_tokenizer_decode_shared.data", 44198912, sha256="e69d52e0f4e84ca27850557ee54face46632d3a5a16c89bd246c7c408466dcad",
                repo="OpenMOSS-Team/MOSS-Audio-Tokenizer-Nano-ONNX", revision="ceff0d0749bfb3fa2d61149794ec6feef0d1e1ae"),
        FileEntry("moss_audio_tokenizer_decode_step.onnx", 351400, sha256="9527c86a29e1837edec1f74db57d5eeaadb3a715af3382703566460afed25855",
                repo="OpenMOSS-Team/MOSS-Audio-Tokenizer-Nano-ONNX", revision="ceff0d0749bfb3fa2d61149794ec6feef0d1e1ae"),
    ),
    modelscope_repo="OpenMOSS/MOSS-TTS-Nano-100M-ONNX",
    modelscope_revision="1217aa317eb0018e323f5bf6d2d2d777774b7132",
    modelscope_files=(
        FileEntry("browser_poc_manifest.json", 470720, sha256="803716e58b71fe2a770af1495ca74797d38c181b41cfeeaf9e524adc15910a20"),
        FileEntry("moss_tts_decode_step.onnx", 291483, sha256="698cbc2fc1c2feca16e5895614ed52bbb32ded10f236c076f477b2e69abf32d8"),
        FileEntry("moss_tts_global_shared.data", 440813568, sha256="bce8312c3df6a44545302cae229b61054fe0672e0b252ba59cba47adeed831dc"),
        FileEntry("moss_tts_local_cached_step.onnx", 53685, sha256="aa9035fefc1c138a951a8bcfc0374fb03a25f1ece67f7f7f53bce349b84a1dd5"),
        FileEntry("moss_tts_local_decoder.onnx", 49231, sha256="51aa754301b38550a5f9adda0ad93bd3dc95819afb511e6dcabf4a90b345a454"),
        FileEntry("moss_tts_local_fixed_sampled_frame.onnx", 471262, sha256="40cdb00efc171c450cf91468e01429caa41b0252222cd308e978f58fe354afa8"),
        FileEntry("moss_tts_local_shared.data", 229678080, sha256="bae7782032c0fb12490ab42afe009f87ae6c75a0f0596fc7b5c08e4d5ee93916"),
        FileEntry("moss_tts_prefill.onnx", 283305, sha256="d56126dcd0574c2f15d98fc6b35eda68d0386b5bd9c5e38e28548d6f2ea8f3db"),
        FileEntry("tokenizer.model", 470897, sha256="c353ee1479b536bf414c1b247f5542b6607fb8ae91320e5af1781fee200fddff"),
        FileEntry("tts_browser_onnx_meta.json", 4302, sha256="1dacbf4d59732ae1fb1253139b70a4ca07415246fb6473919c9947d489a59e04"),
        FileEntry("codec_browser_onnx_meta.json", 16461, sha256="c40eb144a4f50453ac0437944cbdeee1467845b886e90197ff1eada1353303db",
                  modelscope_repo="OpenMOSS/MOSS-Audio-Tokenizer-Nano-ONNX",
                  modelscope_revision="cdc5681db01f898ae287476667debff9b589bdcb"),
        FileEntry("moss_audio_tokenizer_decode_full.onnx", 681902, sha256="0fbbafe3fd4afa2a019af5c5ced204af6e2d1db044fa40f021525d2aee95b4ac",
                  modelscope_repo="OpenMOSS/MOSS-Audio-Tokenizer-Nano-ONNX",
                  modelscope_revision="cdc5681db01f898ae287476667debff9b589bdcb"),
        FileEntry("moss_audio_tokenizer_decode_shared.data", 44198912, sha256="e69d52e0f4e84ca27850557ee54face46632d3a5a16c89bd246c7c408466dcad",
                  modelscope_repo="OpenMOSS/MOSS-Audio-Tokenizer-Nano-ONNX",
                  modelscope_revision="cdc5681db01f898ae287476667debff9b589bdcb"),
        FileEntry("moss_audio_tokenizer_decode_step.onnx", 351400, sha256="9527c86a29e1837edec1f74db57d5eeaadb3a715af3382703566460afed25855",
                  modelscope_repo="OpenMOSS/MOSS-Audio-Tokenizer-Nano-ONNX",
                  modelscope_revision="cdc5681db01f898ae287476667debff9b589bdcb"),
    ),
)

WHISPER_PYTORCH_SPECS = (
    with_modelscope_mirror(ModelSpec(
        "whisper-tiny-pytorch", "whisper-tiny-pytorch", "openai/whisper-tiny", "169d4a4341b33bc18d8881c4b69c2e104e1cc0af",
        (
            FileEntry("added_tokens.json", 34604, blob_sha1="e3d256c988462aa153dcabe2aa38b8e9b436c06f"),
            FileEntry("config.json", 1983, blob_sha1="417aa9de49a132dd3eb6a56d3be2718b15f08917"),
            FileEntry("generation_config.json", 3747, blob_sha1="4b26dd66b8f7bca37d851d259fdc118315cacc62"),
            FileEntry("merges.txt", 493869, blob_sha1="6038932a2a1f09a66991b1c2adae0d14066fa29e"),
            FileEntry("model.safetensors", 151061672, sha256="7ebd0e69e78190ffe1438491fa05cc1f5c1aa3a4c4db3bc1723adbb551ea2395"),
            FileEntry("normalizer.json", 52666, blob_sha1="dd6ae819ad738ac1a546e9f9282ef325c33b9ea0"),
            FileEntry("preprocessor_config.json", 184990, blob_sha1="c2048dfa9fd94a052e62e908d2c4dfb18534b4d2"),
            FileEntry("special_tokens_map.json", 2194, blob_sha1="bf69932dca4b3719b59fdd8f6cc1978109509f6c"),
            FileEntry("tokenizer.json", 2480466, blob_sha1="1e95340ff836fad1b5932e800fb7b8c5e6d78a74"),
            FileEntry("tokenizer_config.json", 282683, blob_sha1="d13b786c04765fb1a06492b53587752cd67665ea"),
            FileEntry("vocab.json", 835550, blob_sha1="d7016e21da8776c8a9d577d0f559600f09a240eb"),
        ),
    )),
    with_modelscope_mirror(ModelSpec(
        "whisper-base-pytorch", "whisper-base-pytorch", "openai/whisper-base", "e37978b90ca9030d5170a5c07aadb050351a65bb",
        (
            FileEntry("added_tokens.json", 34604, blob_sha1="e3d256c988462aa153dcabe2aa38b8e9b436c06f"),
            FileEntry("config.json", 1983, blob_sha1="708cca09e7e8a9364e444efe8b4f9c2691fc5f51"),
            FileEntry("generation_config.json", 3807, blob_sha1="38eda87a0b22fdb85af5dfa14cf065147337137a"),
            FileEntry("merges.txt", 493869, blob_sha1="6038932a2a1f09a66991b1c2adae0d14066fa29e"),
            FileEntry("model.safetensors", 290403936, sha256="07cadb9f25677c8d50df603e66a98fbd842cce45047139baeb16e6219a1e807b"),
            FileEntry("normalizer.json", 52666, blob_sha1="dd6ae819ad738ac1a546e9f9282ef325c33b9ea0"),
            FileEntry("preprocessor_config.json", 184990, blob_sha1="c2048dfa9fd94a052e62e908d2c4dfb18534b4d2"),
            FileEntry("special_tokens_map.json", 2194, blob_sha1="bf69932dca4b3719b59fdd8f6cc1978109509f6c"),
            FileEntry("tokenizer.json", 2480466, blob_sha1="1e95340ff836fad1b5932e800fb7b8c5e6d78a74"),
            FileEntry("tokenizer_config.json", 282683, blob_sha1="d13b786c04765fb1a06492b53587752cd67665ea"),
            FileEntry("vocab.json", 835550, blob_sha1="d7016e21da8776c8a9d577d0f559600f09a240eb"),
        ),
    )),
    with_modelscope_mirror(ModelSpec(
        "whisper-small-pytorch", "whisper-small-pytorch", "openai/whisper-small", "973afd24965f72e36ca33b3055d56a652f456b4d",
        (
            FileEntry("added_tokens.json", 34604, blob_sha1="e3d256c988462aa153dcabe2aa38b8e9b436c06f"),
            FileEntry("config.json", 1967, blob_sha1="113bb3efe3a7396f2ea629eef12637bd8085238d"),
            FileEntry("generation_config.json", 3868, blob_sha1="d3823179a367fa912e3b911b3d2e71ab2a028290"),
            FileEntry("merges.txt", 493869, blob_sha1="6038932a2a1f09a66991b1c2adae0d14066fa29e"),
            FileEntry("model.safetensors", 966995080, sha256="1d7734884874f1a1513ed9aa760a4f8e97aaa02fd6d93a3a85d27b2ae9ca596b"),
            FileEntry("normalizer.json", 52666, blob_sha1="dd6ae819ad738ac1a546e9f9282ef325c33b9ea0"),
            FileEntry("preprocessor_config.json", 184990, blob_sha1="c2048dfa9fd94a052e62e908d2c4dfb18534b4d2"),
            FileEntry("special_tokens_map.json", 2194, blob_sha1="bf69932dca4b3719b59fdd8f6cc1978109509f6c"),
            FileEntry("tokenizer.json", 2480466, blob_sha1="1e95340ff836fad1b5932e800fb7b8c5e6d78a74"),
            FileEntry("tokenizer_config.json", 282683, blob_sha1="d13b786c04765fb1a06492b53587752cd67665ea"),
            FileEntry("vocab.json", 835550, blob_sha1="d7016e21da8776c8a9d577d0f559600f09a240eb"),
        ),
    )),
    with_modelscope_mirror(ModelSpec(
        "whisper-medium-pytorch", "whisper-medium-pytorch", "openai/whisper-medium", "abdf7c39ab9d0397620ccaea8974cc764cd0953e",
        (
            FileEntry("added_tokens.json", 34604, blob_sha1="e3d256c988462aa153dcabe2aa38b8e9b436c06f"),
            FileEntry("config.json", 1991, blob_sha1="eda91ab1edc34a7c54512ed7a53e643b202387af"),
            FileEntry("generation_config.json", 3755, blob_sha1="dda8239f83dec12c4a47e4b4c82af3e7f3391855"),
            FileEntry("merges.txt", 493869, blob_sha1="6038932a2a1f09a66991b1c2adae0d14066fa29e"),
            FileEntry("model.safetensors", 3055544304, sha256="62f73550fa6db24b0c6f6c5962bd0dae80fa644e93cde9cd9c3792971b47fd28"),
            FileEntry("normalizer.json", 52666, blob_sha1="dd6ae819ad738ac1a546e9f9282ef325c33b9ea0"),
            FileEntry("preprocessor_config.json", 184990, blob_sha1="c2048dfa9fd94a052e62e908d2c4dfb18534b4d2"),
            FileEntry("special_tokens_map.json", 2194, blob_sha1="bf69932dca4b3719b59fdd8f6cc1978109509f6c"),
            FileEntry("tokenizer.json", 2480466, blob_sha1="1e95340ff836fad1b5932e800fb7b8c5e6d78a74"),
            FileEntry("tokenizer_config.json", 282683, blob_sha1="d13b786c04765fb1a06492b53587752cd67665ea"),
            FileEntry("vocab.json", 835550, blob_sha1="d7016e21da8776c8a9d577d0f559600f09a240eb"),
        ),
    )),
    _shared_snapshot(
        "whisper-large-v3-turbo-pytorch", "openai/whisper-large-v3-turbo", "41f01f3fe87f28c78e2fbf8b568835947dd65ed9",
        "AI-ModelScope/whisper-large-v3-turbo", "5401dbb81e5b4ae81a7045d7b02f022a9288da47",
        (
            FileEntry("added_tokens.json", 34648, sha256="3c51f66c4c21f9e126970078f11ae77a78c74aee8df606ee9daba86e467108e0"),
            FileEntry("config.json", 1256, sha256="c5b526b3e3cd64cd8940dabb45e8ba726629e22d8ed389c29b552f9140daf04a"),
            FileEntry("generation_config.json", 3772, sha256="cce11bfe3aaa6ae9e072ea2637caaec8795e68d9b67e655a5af16ee509681a4c"),
            FileEntry("merges.txt", 493869, sha256="2df2990a395e35e8dfbc7511e08c12d56018d8d04691e0133e5d63b21e154dc6"),
            FileEntry("model.safetensors", 1617824864, sha256="542566a422ae4f3fd23f1ba11add198fca01bbf82e66e6a2857b3f608b1eb9d1"),
            FileEntry("normalizer.json", 52666, sha256="bf1c507dc8724ca9cf9903640dacfb69dae2f00edee4f21ceba106a7392f26dd"),
            FileEntry("preprocessor_config.json", 340, sha256="7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711"),
            FileEntry("special_tokens_map.json", 2186, sha256="baea4ea09372eb4fca86b4e4346139fd73cb807d5087e9de0948e971739c3e74"),
            FileEntry("tokenizer.json", 2710337, sha256="297b13372ac43916285644fb9687add3cc62ee2a1adb60da3dc25cc94c1871fd"),
            FileEntry("tokenizer_config.json", 282843, sha256="844b642c73a91359722f47b35705f7174686df33d252695d8572cf9ac03a6389"),
            FileEntry("vocab.json", 1036558, sha256="e2aa043ef015641d363d8288e7c241c85e36a5c761fb303598e0710233344387"),
        ),
    ),
)

WHISPER_ONNX_SPECS = (
    _shared_snapshot(
        "whisper-tiny-onnx-int8", "onnx-community/whisper-tiny", "ff4177021cc41f7db950912b73ea4fdf7d01d8e7",
        "onnx-community/whisper-tiny", "4181c73e99dc2ed865e408f9e88fece7aecfa9c4",
        (
            FileEntry("config.json", 2243, sha256="46aeea0a406afbeb563fc8e59ca10609203df4299af6a83f73752fef369efd2d"),
            FileEntry("generation_config.json", 3772, sha256="f5c67e5a4f7102f8cb4d058bc95da276bbc19eeec997267c3bb0f25ef68facd1"),
            FileEntry("onnx/decoder_model_merged_quantized.onnx", 30719241, sha256="25e807a962b6349356d0ea5d0dfe530b7e5bf0e2a484aeca0359d03143faddd3"),
            FileEntry("onnx/encoder_model_quantized.onnx", 10124990, sha256="2af4a414ca47aa30f61246017e5fe82b0a8d229281d1255ba666a2a7f6b84d19"),
            FileEntry("preprocessor_config.json", 339, sha256="a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d"),
            FileEntry("tokenizer.json", 2480466, sha256="27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566"),
        ),
    ),
    _shared_snapshot(
        "whisper-base-onnx-int8", "onnx-community/whisper-base", "27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c",
        "onnx-community/whisper-base", "214d81235fb38012eaf89cc3eaa23d91761e6cea",
        (
            FileEntry("config.json", 2243, sha256="f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b"),
            FileEntry("generation_config.json", 3832, sha256="61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0"),
            FileEntry("onnx/decoder_model_merged_quantized.onnx", 53693315, sha256="fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b"),
            FileEntry("onnx/encoder_model_quantized.onnx", 23201314, sha256="5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46"),
            FileEntry("preprocessor_config.json", 339, sha256="a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d"),
            FileEntry("tokenizer.json", 2480466, sha256="27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566"),
        ),
    ),
    _shared_snapshot(
        "whisper-small-onnx-int8", "onnx-community/whisper-small", "36050c46d777d46dc4b5f43f6d90574fc38f8732",
        "onnx-community/whisper-small", "f8a093aae5c16262b64e8c3cbce963feb9dc60c5",
        (
            FileEntry("config.json", 2227, sha256="457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18"),
            FileEntry("generation_config.json", 3893, sha256="f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0"),
            FileEntry("onnx/decoder_model_merged_quantized.onnx", 156750845, sha256="ec07c3cbb64172c39791e26ee870a65ac22b458c36722bfe2776b3dbf741e0c9"),
            FileEntry("onnx/encoder_model_quantized.onnx", 92326160, sha256="a43a83f3c5361cd591cfa7c36f14b43cf7cb22f47a415cc14a8d557be800fa92"),
            FileEntry("preprocessor_config.json", 339, sha256="a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d"),
            FileEntry("tokenizer.json", 2480466, sha256="27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566"),
        ),
    ),
    _shared_snapshot(
        "whisper-medium-onnx-int8", "Xenova/whisper-medium", "8c5b90880ab9f79487ab33613413431bf661d595",
        "Xenova/whisper-medium", "eba6f1d8b335441064fd099f210490cbd04404a5",
        (
            FileEntry("config.json", 2256, sha256="a9c2ef0290a8fa3d203231dd01a074891b7f595d5d305ead2aac8ac5e6e47105"),
            FileEntry("generation_config.json", 3694, sha256="c57f39da43ff86f60451a1c978743ca48fd995ac5d7e3c3534f856d0bed57770"),
            FileEntry("onnx/decoder_model_merged_quantized.onnx", 462661606, sha256="2cdd6d06ebdf9d993d21117bfeeb7e9b399521b7766d3df77c54a85d6dcf3c08"),
            FileEntry("onnx/encoder_model_quantized.onnx", 313468028, sha256="7d6b4a00e441271646327f8a71b6e1bd1a305013cd914b51ddd76919c59ee3af"),
            FileEntry("preprocessor_config.json", 339, sha256="a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d"),
            FileEntry("tokenizer.json", 2480466, sha256="27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566"),
        ),
    ),
    _shared_snapshot(
        "whisper-large-v3-turbo-onnx-int8", "onnx-community/whisper-large-v3-turbo", "360ebcde2559d60bb474678be3c1de9ef347d01a",
        "onnx-community/whisper-large-v3-turbo", "e373b2573ba46a01f235a0dfe98334edd867bdcc",
        (
            FileEntry("config.json", 1332, sha256="35cd83669f75bc2867f3b3a4461850392d5e308cd6ea951c3700539883c28df1"),
            FileEntry("generation_config.json", 3897, sha256="16f95291d2f47c944d3c2b19390bba7965666555c1ea2a0bdc850d1fab45612f"),
            FileEntry("onnx/decoder_model_merged_quantized.onnx", 439936716, sha256="61481bd3be3a445d5a4b9070e8f8b2c6cc4fbbbbdc9f0e7ed048a132b8b84e0d"),
            FileEntry("onnx/encoder_model_quantized.onnx", 644822195, sha256="d2f853dc3254fdc0079f55dd4433ea716ac98ec5574d3b475f288f2a77cebba9"),
            FileEntry("preprocessor_config.json", 340, sha256="7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711"),
            FileEntry("tokenizer.json", 2480617, sha256="6d8cbd7cd0d8d5815e478dac67b85a26bbe77c1f5e0c6d76d1ce2abc0e5f21ca"),
        ),
    ),
    _shared_snapshot(
        "whisper-large-v3-onnx-int8", "onnx-community/whisper-large-v3-ONNX", "3b6257ad5e67aa523c7c07f4fea04d445eecc4a6",
        "onnx-community/whisper-large-v3-ONNX", "8efc40b7810a18dcbe300f1783dbea9db8531b07",
        (
            FileEntry("config.json", 1_288, sha256="a306bdf86d5f79595082755649214d8ba2b4e2cb2a7c124c6325c3acb7abf303"),
            FileEntry("generation_config.json", 3_896, sha256="33ff6901e35fd6ff9d7ac219a7c88118d383dac59f4a48c1bca46b86a11e20c9"),
            FileEntry("onnx/decoder_model_merged_quantized.onnx", 1_177_130_831, sha256="f0d0fd460448a18ef7835d2ba53fe40aeca244d18715e46fae68f149fb22e2d6"),
            FileEntry("onnx/encoder_model_quantized.onnx", 644_795_348, sha256="f438cff17ce55089f5046c7392421ec646cdf3081098a6510558578321a15c3f"),
            FileEntry("preprocessor_config.json", 340, sha256="7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711"),
            FileEntry("tokenizer.json", 3_930_645, sha256="5c1bf30c9e716e1477bedef846b01be0013daecb89e9e3ef7ab89b23c178df1b"),
        ),
    ),
)

TRANSLATEGEMMA_PYTORCH_SPECS = (
    _modelscope_snapshot(
        "translategemma-4b-pytorch", "google/translategemma-4b-it", "109136e166427105dc469a01f8992ce8b01a0d10",
        (
            FileEntry("added_tokens.json", 35, sha256="50b2f405ba56a26d4913fd772089992252d7f942123cc0a034d96424221ba946"),
            FileEntry("chat_template.jinja", 16982, sha256="5e85514635b80a62b64c9982810bfdfbdd482be9a59ed12c25ded2bf3aabddaf"),
            FileEntry("config.json", 2618, sha256="a8d4b2823d5b707c63bd6ba58c6dbd1b96ff682a08f71e6aeab8934a1393dee4"),
            FileEntry("generation_config.json", 156, sha256="8253bb5888a2df76c3591c8be9098f6fa905ad57225bb1abdbb78fed36993331"),
            FileEntry("model-00001-of-00002.safetensors", 4961251752, sha256="6187566ec8d00990103cd9243b306aceaa352697abfa3bb6fcbc5ce7a64ce142"),
            FileEntry("model-00002-of-00002.safetensors", 3639026128, sha256="40c6a896b2275866e8bf56abc1da85f37a0d1d8fee824ad3008ea3231f4a3b70"),
            FileEntry("model.safetensors.index.json", 90594, sha256="7914bdb0a6717f05e0baa9e569f34add03e455ceca43f8015951cd2d378a74a0"),
            FileEntry("preprocessor_config.json", 570, sha256="5b2f684b616a25f3cd4a700e5e471a07fcaabc5ec07871d2231b7e376e8648ce"),
            FileEntry("processor_config.json", 70, sha256="3ffd5f11778dc73e2b69b3c00535e4121e1badf7018136263cd17b5b34fbaa53"),
            FileEntry("special_tokens_map.json", 662, sha256="2f7b0adf4fb469770bb1490e3e35df87b1dc578246c5e7e6fc76ecf33213a397"),
            FileEntry("tokenizer.json", 33384570, sha256="7d4046bf0505a327dd5a0abbb427ecd4fc82f99c2ceaa170bc61ecde12809b0c"),
            FileEntry("tokenizer.model", 4689074, sha256="1299c11d7cf632ef3b4e11937501358ada021bbdf7c47638d13c0ee982f2e79c"),
            FileEntry("tokenizer_config.json", 1155415, sha256="88269475414d45d3e59892d3519b0d4e28ec6416fecf6b523fb986cbe452075f"),
        ),
    ),
    _modelscope_snapshot(
        "translategemma-12b-pytorch", "google/translategemma-12b-it", "c1a61ac7b12017d6ba29892fca1382bdd193da9f",
        (
            FileEntry("added_tokens.json", 35, sha256="50b2f405ba56a26d4913fd772089992252d7f942123cc0a034d96424221ba946"),
            FileEntry("chat_template.jinja", 16982, sha256="5e85514635b80a62b64c9982810bfdfbdd482be9a59ed12c25ded2bf3aabddaf"),
            FileEntry("config.json", 2988, sha256="b6e73409f3a5314667bef7acc4d2a18bf08317f146c71ba36031254589b14970"),
            FileEntry("generation_config.json", 156, sha256="8253bb5888a2df76c3591c8be9098f6fa905ad57225bb1abdbb78fed36993331"),
            FileEntry("model-00001-of-00005.safetensors", 4979902192, sha256="a0aa409b89fc9d20ab61cef1e53452ea19740c97f186f3e4a25c63c320b9478b"),
            FileEntry("model-00002-of-00005.safetensors", 4931296592, sha256="1bbc97175699b70b8e5a41e65161ed2d84bad21326e10711937fe80afcb5613e"),
            FileEntry("model-00003-of-00005.safetensors", 4931296656, sha256="a38ccb9f007f6eebbe78e2e0956b9c7da85e3ca8988bd7289f83c8abed5a1881"),
            FileEntry("model-00004-of-00005.safetensors", 4931296656, sha256="09ad5b66ae6c5387569d513d289b953d8dfe9064b5eed5c4556141d1b21ae29d"),
            FileEntry("model-00005-of-00005.safetensors", 4601000928, sha256="e9eb9ff07215c525fc85e05e51335cc7a77e8baebef24aafb60ae769af5fdfa2"),
            FileEntry("model.safetensors.index.json", 108642, sha256="f78927ea86275e3759e535a96eadf296871eaf0443e500a17707b3dd7fa8f682"),
            FileEntry("preprocessor_config.json", 570, sha256="5b2f684b616a25f3cd4a700e5e471a07fcaabc5ec07871d2231b7e376e8648ce"),
            FileEntry("processor_config.json", 70, sha256="3ffd5f11778dc73e2b69b3c00535e4121e1badf7018136263cd17b5b34fbaa53"),
            FileEntry("special_tokens_map.json", 662, sha256="2f7b0adf4fb469770bb1490e3e35df87b1dc578246c5e7e6fc76ecf33213a397"),
            FileEntry("tokenizer.json", 33384570, sha256="7d4046bf0505a327dd5a0abbb427ecd4fc82f99c2ceaa170bc61ecde12809b0c"),
            FileEntry("tokenizer.model", 4689074, sha256="1299c11d7cf632ef3b4e11937501358ada021bbdf7c47638d13c0ee982f2e79c"),
            FileEntry("tokenizer_config.json", 1155415, sha256="88269475414d45d3e59892d3519b0d4e28ec6416fecf6b523fb986cbe452075f"),
        ),
    ),
)

HUNYUAN_OCR_PYTORCH = ModelSpec(
    "hunyuan-ocr-pytorch", "hunyuan-ocr-pytorch", "tencent/HunyuanOCR", "f6af82ee007fe6091b29fb3bb287b491ead41c82",
    (
        FileEntry("config.json", 1893, blob_sha1="ba15ed7b171336aa60e4188069760f8f7969a3de"),
        FileEntry("generation_config.json", 205, blob_sha1="309b1a88b5a5c17c4f6c604bb07bb86770923dce"),
        FileEntry("model-00001-of-00004.safetensors", 439600816, sha256="e7a0f4cb7fdfe4dc2686f8554310a34b4859ae464ec948f89d954318e382382d"),
        FileEntry("model-00002-of-00004.safetensors", 453346288, sha256="fbfd70bed291d7920c65aacf4f07c8ea55e60dda253a529860880c5a7e4c00bd"),
        FileEntry("model-00003-of-00004.safetensors", 461590008, sha256="53d0b9f9a85aa21b3454f16f19845294fff7bab8e13aeaf3f7992b85fd35c473"),
        FileEntry("model-00004-of-00004.safetensors", 637958736, sha256="fd82d09583ee16037f04532808d0f00332301fc6ed18aa0b75b902fa014402aa"),
        FileEntry("model.safetensors.index.json", 58249, blob_sha1="34d50fb4758e403e0717abfb7b28ccaf942f78c5"),
        FileEntry("preprocessor_config.json", 370, blob_sha1="9fd78f0b7b9c59a54144c39d973ba91cad6670f7"),
        FileEntry("special_tokens_map.json", 146, blob_sha1="0e501fd4c9b4d06fcbb9b89ca87a3d8d663211b5"),
        FileEntry("tokenizer.json", 6054315, blob_sha1="1943bfad0554879d54b488eb6a38b8b3c6281832"),
        FileEntry("tokenizer_config.json", 167145, blob_sha1="0afe044979e2c40a08f70baff042ae28ab54d515"),
    ),
)

TRANSLATEGEMMA_ONNX_SPECS = (
    with_modelscope_mirror(ModelSpec(
        "translategemma-4b-onnx-q4f16", "translategemma-4b-onnx-q4f16",
        "onnx-community/translategemma-text-4b-it-ONNX", "f7874a1ac60758872a4f78aac0df95b17b776994",
        (
            FileEntry("chat_template.jinja", 16982, blob_sha1="d571968f9770221512d29627697012202451983c"),
            FileEntry("config.json", 2206, blob_sha1="3cbc4ba73aaf27256d57d44d18d0e920ebe223a3"),
            FileEntry("generation_config.json", 155, blob_sha1="8e16d7175543bd3e1090640a9863fc43485c5a7a"),
            FileEntry("onnx/model_q4f16.onnx", 614211, sha256="b27f071be86ca65b86b379ad3e0f9b9713eab1e975ce12ec5cca997d475d63b0"),
            FileEntry("onnx/model_q4f16.onnx_data", 2090805760, sha256="89b95cf56b8274d6e89e11079e30a5ea15a29cb0cd4cbc5f9948d4a9430f436d"),
            FileEntry("onnx/model_q4f16.onnx_data_1", 623575040, sha256="3b8661788a46bd898bf3fa0bef1b4e21237155d516fc5b158840e11fcd46a62e"),
            FileEntry("tokenizer.json", 20323013, sha256="55da1312bdf1d7d8fe8d9d1b3eed04086261149e6034e0ac3f8c633b67f5aac8"),
            FileEntry("tokenizer_config.json", 20771, blob_sha1="7b4bcf415e023887c1e92b15e67044b63427ef6d"),
        ),
    )),
    ModelSpec(
        "translategemma-12b-onnx-int4", "translategemma-12b-onnx-int4",
        "Menterium/translategemma-12b-it-onnx-int4-dml", "1a5c40b7dcba90ce95563907f6da2698c92c7430",
        (
            FileEntry("GEMMA_TERMS_OF_USE.txt", 13425, blob_sha1="3f4db082183c918f2f31f55382e9568175e26d10"),
            FileEntry("NOTICE", 97, blob_sha1="27fe1d325f98f3f4643f3ba5735584cffd2553dd"),
            FileEntry("chat_template.jinja", 17623, blob_sha1="447222333317d12ac7cb0e38cac00897d554ceb4"),
            FileEntry("genai_config.json", 1452, blob_sha1="8c2bcaa3511b2016a81df7be0dd9a8c97a2bac59"),
            FileEntry("model.onnx", 788254, sha256="791add9a8cf6ecee3f28c8543778dafe1ab91b5ca8aaf6f03deb0363ae0b4a58"),
            FileEntry("model.onnx.data", 8776155136, sha256="8f7e1dc5629dd1759689cf8c8227905b179dd5e4015ee2d3eae8c78cb80ab799"),
            FileEntry("tokenizer.json", 33384568, sha256="4667f2089529e8e7657cfb6d1c19910ae71ff5f28aa7ab2ff2763330affad795"),
            FileEntry("tokenizer_config.json", 1206738, blob_sha1="078307879bba4de6f1c90fd3c6618ef336dac33c"),
        ),
    ),
)

WHISPER_ALL = WHISPER_SPECS + WHISPER_PYTORCH_SPECS + WHISPER_ONNX_SPECS
TRANSLATEGEMMA_ALL = TRANSLATEGEMMA_SPECS + TRANSLATEGEMMA_PYTORCH_SPECS + TRANSLATEGEMMA_ONNX_SPECS

# Languages named in the model card and the MLC-SLM evaluation.
MOSS_ASR_LANGUAGES = tuple("zh en fr de it es ja ko ru th vi tl ur tr".split())
MOSS_ASR_PYTORCH = _shared_snapshot(
    "moss-transcribe-diarize-0.9b-pytorch-bf16",
    "OpenMOSS-Team/MOSS-Transcribe-Diarize", "10304d926740cf5a5cee05a268086e3265197910",
    "OpenMOSS/MOSS-Transcribe-Diarize", "128f95f4ac16b0c4a1968888fc7770c4d12d62fb",
    (
        FileEntry("added_tokens.json", 707, sha256="c0284b582e14987fbd3d5a2cb2bd139084371ed9acbae488829a1c900833c680"),
        FileEntry("chat_template.jinja", 4_762, sha256="8641466a16b184ebaf7c4903391e607cfd532ab937e81a64120628ab79d827f4"),
        FileEntry("config.json", 2_335, sha256="2b2b7a6e61334152bdd7ecf8a4da3073b4940a097e193d1d2b22093e77535234"),
        FileEntry("configuration_moss_transcribe_diarize.py", 2_663, sha256="b4d12b0f4609af69b61c2fe3aa5fbaf476af22278369e4540745bc47d1d37892"),
        FileEntry("generation_config.json", 107, sha256="e53a4b3ce4f944230cf1ca8fed0c42f4ff0d8c1443eaf98b5315d987334dd9e4"),
        FileEntry("merges.txt", 1_671_853, sha256="8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5"),
        FileEntry("model-00000-of-00001.safetensors", 1_817_113_576, sha256="9a0ceb4ab7330357db3ff583dba8d83625d5b733b00e1d55d6970e11b07026c4"),
        FileEntry("model.safetensors.index.json", 65_401, sha256="0345ac5d8f360abe4e9adadb5fecd38e7730052b75f64bb58182818b1544cc36"),
        FileEntry("modeling_moss_transcribe_diarize.py", 15_101, sha256="a01da90fe1f7cb88942b8c56f443e7b4ecd307ed4b4c356ac08d7503dd7422c1"),
        FileEntry("preprocessor_config.json", 315, sha256="ba2e601484abc80f4cded977f9a4fd4a53175b7d35c2f2511f0cfc3a32ad2499"),
        FileEntry("processing_moss_transcribe_diarize.py", 10_975, sha256="6f228d22d9379e2f6a6830b18ce7336b22da8267547e96e65545d871d7f48766"),
        FileEntry("processor_config.json", 292, sha256="a978c2dd54a65b576c3dae4b654fe9bcbac1184c6db2df0afb2c90fcdc872ae7"),
        FileEntry("special_tokens_map.json", 613, sha256="76862e765266b85aa9459767e33cbaf13970f327a0e88d1c65846c2ddd3a1ecd"),
        FileEntry("tokenizer.json", 11_423_222, sha256="bcf03774334462d6e34b5005cb11120a62275f146ee2953e68731ecdbce84fbb"),
        FileEntry("tokenizer_config.json", 503, sha256="61d04c96104177240688396655ae3f7cf38ce2ea036db867a1d2b6883e27c3d5"),
        FileEntry("vocab.json", 2_776_833, sha256="ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910"),
    ),
    directory="moss-td-pt",  # Transformers expands punctuation in its Windows module cache paths.
)
MOSS_ASR_CRISP = with_modelscope_mirror(ModelSpec(
    "moss-transcribe-diarize-0.9b-crisp-q4-k", "moss-transcribe-diarize-0.9b-crisp-q4-k",
    "cstr/MOSS-Transcribe-Diarize-GGUF", "17b039a39e4cfd4e5f24c26c2a53c4e7ac28f651",
    (FileEntry("moss-transcribe-diarize-0.9b-q4_k.gguf", 1_190_110_816,
               sha256="1801a463daffd3c4f40d7178c75425fc75260362b6f2653815f0a16a508c932e"),),
))
MOSS_ASR_CRISP_Q8 = with_modelscope_mirror(ModelSpec(
    "moss-transcribe-diarize-0.9b-crisp-q8-0", "moss-transcribe-diarize-0.9b-crisp-q8-0",
    "cstr/MOSS-Transcribe-Diarize-GGUF", "17b039a39e4cfd4e5f24c26c2a53c4e7ac28f651",
    (FileEntry("moss-transcribe-diarize-0.9b-q8_0.gguf", 1_410_311_776,
               sha256="80cb31198a07e0c456460658e3264b9a829095c07ad8454bdc9f1f999c277154"),),
))
MOSS_ASR_CRISP_SPECS = (MOSS_ASR_CRISP, MOSS_ASR_CRISP_Q8)
MOSS_ASR_ONNX = ModelSpec(
    "moss-transcribe-diarize-0.9b-onnx-int4", "moss-transcribe-diarize-0.9b-onnx-int4",
    "moonbox-dev/MOSS-Transcribe-Diarize-ONNX", "31cef6bda556ba4b7af6bdec36e04d97dd790211",
    (
        FileEntry("int4/audio_encoder.onnx", 207_950_949, sha256="5c36628ab816a4f6f1120e554fcae37088952a32bd5dad36b9400ebb0e38e04d"),
        FileEntry("int4/config.json", 513, sha256="ff871a0acfb3ea4b8e2c50be0612c24a0f742cc20fe5a873e8925e56c1278f89"),
        FileEntry("int4/decoder.onnx", 326_171, sha256="a32e48e28d56bb04f2d03b82eb6ff6673f3938d9fb6ec31b002af60e2808cd15"),
        FileEntry("int4/decoder.onnx.data", 368_926_720, sha256="9d181399f6d6b4dbb8f83e796f6db326892709bf2f9dc0ab6d2808cce4cdde3a"),
        FileEntry("int4/embed.onnx", 155_886_643, sha256="3d1def98d7abd218ac8fa7a0b2d8bc11d942e30d8484673c6bee9d8fc97b2f84"),
        FileEntry("int4/tokenizer.json", 11_423_222, sha256="bcf03774334462d6e34b5005cb11120a62275f146ee2953e68731ecdbce84fbb"),
    ),
)
MOSS_ASR_SPECS = (*MOSS_ASR_CRISP_SPECS, MOSS_ASR_PYTORCH, MOSS_ASR_ONNX)


HAAS_TORCH = with_modelscope_mirror(ModelSpec(
    "haas-ja-v1.0-pytorch", "haas-ja-v1.0-pytorch",
    "third-intelligence/Haas-ja-v1.0", "660728d39019e5e065046154beca44ac9a66a540",
    (
        FileEntry("Haas-ja-v1.0.nemo", 1_232_384_000, sha256="c6ed38698300a371a86eadab4b56d5458f47623f7fc4a5f1e938b5adbe8458aa"),
    ),
))
HAAS_INT4 = ModelSpec(
    "haas-ja-v1.0-onnx-int4", "haas-ja-v1.0-onnx-int4",
    "kizuna-intelligence/Haas-ja-v1.0-OneCompression-ONNX", "e46a4b107ffba60336eb3de9745da6f628cfae35",
    (
        FileEntry("common/frontend.json", 377_057, sha256="0e5a2769db71a146f3d12229c1b6cf3399718b0f71bf43221807de05dd2def8c"),
        FileEntry("common/joint.onnx", 7_892_424, sha256="e54701abe6809dbddf243212b9f4640c4dc1db6d7adc8f6644a55f4e3651fd93"),
        FileEntry("common/prediction.onnx", 17_155_566, sha256="db831ff923cb96d4e9fc856fd989fa7ae6714c0541c16a76f25257f25f9a1520"),
        FileEntry("common/tokens.json", 36_037, sha256="3f8f996ce5cfeca0f6091395d3b030d9e7e8f49f0f775a05673e58185ba1a286"),
        FileEntry("int4-onecomp/encoder.onnx", 1_114_166, sha256="0b817b90f6187bacc5d0a09c3760b4ded4bb450d10b03837c70ded6863b6cc12"),
        FileEntry("int4-onecomp/encoder.onnx.data", 353_733_120, sha256="f153731fe6054e5d7d851ac3e8317cd1dbecb9f1a60ebc97d121bc9b35b3dc21"),
    ),
)
HAAS_INT8 = ModelSpec(
    "haas-ja-v1.0-onnx-int8", "haas-ja-v1.0-onnx-int8", HAAS_INT4.repo, HAAS_INT4.revision,
    (*HAAS_INT4.files[:-2],
        FileEntry("int8/encoder.onnx", 3_917_201, sha256="8a98a19cb6b8e9a35ff317ab577a0d04522ced1ffb37aa7b20055f0cae0495a5"),
        FileEntry("int8/encoder.onnx.data", 634_489_344, sha256="b46ed1174207b22c45cb03cd43aa365492750b0b52b615386b93a3b648eccc97"),
    ),
)
HAAS_FP32 = ModelSpec(
    "haas-ja-v1.0-onnx-fp32", "haas-ja-v1.0-onnx-fp32", HAAS_INT4.repo, HAAS_INT4.revision,
    (*HAAS_INT4.files[:-2],
        FileEntry("fp32/encoder.onnx", 1_017_168, sha256="321690626318f3fb6b663a47cc4a32b6ba8494c4d427ea8c2385c6dabfaaf0bf"),
        FileEntry("fp32/encoder.onnx.data", 2_446_428_672, sha256="c910cb3cd141d52d377f06c7148a41b5836b488bb8f033251e78e4352a3c0519"),
    ),
)
HAAS_Q3 = ModelSpec(
    "haas-ja-v1.0-crisp-q3-mixed", "haas-ja-v1.0-crisp-q3-mixed",
    "strangelab/Haas-ja-v1.0-CrispASR-GGUF-Q3-mixed", "8d3b7ab9dd31624b72dd52fe63453ef668d0e66c",
    (FileEntry("haas-ja-v1.0-q3_k-midff-q2_k.gguf", 295_117_888,
               sha256="f498cf80e0a7dc1efc1457daeb859a6495ec19c956f85093150a60107ca78732"),),
)
HAAS_Q8 = ModelSpec(
    "haas-ja-v1.0-crisp-q8-0", "haas-ja-v1.0-crisp-q8-0",
    "cstr/Haas-ja-v1.0-GGUF", "607fa1450398d589643fbb0e8bb1d0424af68d11",
    (
        FileEntry("haas-ja-v1.0-q8_0.gguf", 656_182_656, sha256="630fb47ac99d5111b0f99a7488857405611f05d7acae0fb2ceba4847ae1f9a2c"),
    ),
)
HAAS_Q4 = ModelSpec(
    "haas-ja-v1.0-crisp-q4-k", "haas-ja-v1.0-crisp-q4-k",
    "cstr/Haas-ja-v1.0-GGUF", "607fa1450398d589643fbb0e8bb1d0424af68d11",
    (
        FileEntry("haas-ja-v1.0-q4_k.gguf", 386_398_272, sha256="873bff08c312edcfc5651709d4a52ca8526cc7abedcf162b7f3f27f245db85fe"),
    ),
)
HAAS_F16 = ModelSpec(
    "haas-ja-v1.0-crisp-f16", "haas-ja-v1.0-crisp-f16",
    "cstr/Haas-ja-v1.0-GGUF", "607fa1450398d589643fbb0e8bb1d0424af68d11",
    (
        FileEntry("haas-ja-v1.0-f16.gguf", 1_232_807_488, sha256="69dce16668e9bfeaa611562443e52a3bf7000590c6d5870363ac16afedf92923"),
    ),
)
HAAS_CRISP = (HAAS_Q8, HAAS_Q4, HAAS_Q3, HAAS_F16)
HAAS_ONNX = (HAAS_INT4, HAAS_INT8, HAAS_FP32)
HAAS_SPECS = (HAAS_TORCH, *HAAS_ONNX, *HAAS_CRISP)

PRESET_NAMES = {
    HAAS_TORCH.model_id: "Haas-ja-v1.0 BF16 · PyTorch",
    HAAS_INT4.model_id: "Haas-ja-v1.0 INT4 · ONNX",
    HAAS_INT8.model_id: "Haas-ja-v1.0 INT8 · ONNX",
    HAAS_FP32.model_id: "Haas-ja-v1.0 FP32 · ONNX",
    HAAS_Q3.model_id: "Haas-ja-v1.0 Q3_K / Q2_K",
    HAAS_Q8.model_id: "Haas-ja-v1.0 Q8_0",
    HAAS_Q4.model_id: "Haas-ja-v1.0 Q4_K",
    HAAS_F16.model_id: "Haas-ja-v1.0 F16",
    MOSS_ASR_CRISP.model_id: "MOSS-Transcribe-Diarize 0.9B Q4_K",
    MOSS_ASR_CRISP_Q8.model_id: "MOSS-Transcribe-Diarize 0.9B Q8_0",
    MOSS_ASR_PYTORCH.model_id: "MOSS-Transcribe-Diarize 0.9B BF16 · PyTorch",
    MOSS_ASR_ONNX.model_id: "MOSS-Transcribe-Diarize 0.9B INT4 · ONNX",
    "translategemma-4b-onnx-q4f16": "TranslateGemma 4B Q4F16",
    "translategemma-12b-onnx-int4": "TranslateGemma 12B INT4",
    "whisper-tiny-pytorch": "Whisper tiny · PyTorch",
    "whisper-base-pytorch": "Whisper base · PyTorch",
    "whisper-small-pytorch": "Whisper small · PyTorch",
    "whisper-medium-pytorch": "Whisper medium · PyTorch",
    "whisper-large-v3-turbo-pytorch": "Whisper large-v3-turbo · PyTorch",
    "whisper-tiny-onnx-int8": "Whisper tiny INT8",
    "whisper-base-onnx-int8": "Whisper base INT8",
    "whisper-small-onnx-int8": "Whisper small INT8",
    "whisper-medium-onnx-int8": "Whisper medium INT8",
    "whisper-large-v3-turbo-onnx-int8": "Whisper large-v3-turbo INT8",
    "whisper-large-v3-onnx-int8": "Whisper large-v3 INT8",
    "translategemma-4b-pytorch": "TranslateGemma 4B · PyTorch",
    "translategemma-12b-pytorch": "TranslateGemma 12B · PyTorch",
    "hunyuan-ocr-pytorch": "HunyuanOCR 1B · PyTorch",
    "whisper-tiny": "Whisper tiny",
    "whisper-base": "Whisper base",
    "whisper-small": "Whisper small",
    "whisper-medium": "Whisper medium",
    "whisper-large-v3-turbo-q5-0": "Whisper large-v3-turbo Q5_0",
    "whisper-large-v3-q5-0": "Whisper large-v3 Q5_0",
    "translategemma-4b-q4-k-m": "TranslateGemma 4B Q4_K_M",
    "translategemma-12b-q4-k-m": "TranslateGemma 12B Q4_K_M",
    "hunyuan-ocr-q8-0": "HunyuanOCR Q8_0",
    "hunyuan-ocr-bf16": "HunyuanOCR BF16",
    "tts-moss-tts-nano-100m-onnx": "MOSS-TTS Nano 100M",
}
