"""Pinned official Index-Translate Omni and Index-Nailong GGUF checkpoints."""

from __future__ import annotations

from .manager import FileEntry, ModelSpec
from .modelscope_mirrors import with_modelscope_mirror


def _file(path: str, size: int, digest: str) -> FileEntry:
    return FileEntry(
        path,
        size,
        digest if len(digest) == 64 else None,
        blob_sha1=digest if len(digest) == 40 else None,
    )


_OMNI_ROWS = (
    (
        "2b",
        "2B",
        "IndexTeam/Index-Translate-omni-2B-GGUF",
        "41eb7bb3ad13308d2c2c07be76775d2fa31c43a5",
        "Index-Translate-omni-2B",
        ("Index-Translate-omni-2B.mmproj-Q8_0.gguf", 361_518_144,
         "2002ba83845586e17ff3a3c780ff2a0c8380873970191e436b5b3796d42de4c2"),
        (
            ("IQ4_XS", (("Index-Translate-omni-2B.IQ4_XS.gguf", 1_472_032_512, "8daac35efc6d9194ab89db7b420580d2e3267ace963f01b277f8852830987743"),)),
            ("Q2_K", (("Index-Translate-omni-2B.Q2_K.gguf", 1_135_412_992, "4e8cff655543d68e0238ab0058c7868c3b709d3e7d08cad874507c8cc2b9fc5a"),)),
            ("Q3_K_S", (("Index-Translate-omni-2B.Q3_K_S.gguf", 1_238_694_656, "66bac279240aa65e7670bb5251b418a640fa9cb982c2af1eae452e58e8c60f28"),)),
            ("Q3_K_M", (("Index-Translate-omni-2B.Q3_K_M.gguf", 1_317_780_224, "80f20613b371017fac79a7b8c49737b2b50e7777d10b429dc5641517c5be1538"),)),
            ("Q3_K_L", (("Index-Translate-omni-2B.Q3_K_L.gguf", 1_383_054_080, "e9edb1b9bfde5fcab3e1117a13e51e3714e4b678f61a7dbb1b3010ca905b5c07"),)),
            ("Q4_K_S", (("Index-Translate-omni-2B.Q4_K_S.gguf", 1_498_119_936, "f2532af9b64337646c5a7695e4186d397506b7d656a5270ed8b57b8b0bf96374"),)),
            ("Q4_K_M", (("Index-Translate-omni-2B.Q4_K_M.gguf", 1_560_461_056, "f1fe242ec23021f848c4a6c1a1dd5f41ec4e7dfe35577b8e1023cac6059b003c"),)),
            ("Q5_K_S", (("Index-Translate-omni-2B.Q5_K_S.gguf", 1_723_711_232, "5c3c1b2ac7a49606d31628f7b2c3b6bf9fba790fe2d6288706aee49c6050fdeb"),)),
            ("Q5_K_M", (("Index-Translate-omni-2B.Q5_K_M.gguf", 1_760_755_456, "aa32729829a3cc4c5dfa0b5d1fd9db7468e68eb854d9770c7f2ad30da206c4a0"),)),
            ("Q6_K", (("Index-Translate-omni-2B.Q6_K.gguf", 1_973_568_256, "142cd8a880328244cfeb78da0e0f355a0b0582f4c5764d85b4c4065aace54073"),)),
            ("Q8_0", (("Index-Translate-omni-2B.Q8_0.gguf", 2_552_356_608, "b8f051121f927cb0d8933f6e4c9811a427f4131f220c55fd7092d99f65da3b69"),)),
            ("f16", (("Index-Translate-omni-2B.f16.gguf", 4_792_827_648, "79fe1d4d3ed240a3bfa6b0aabb0cc0763ff01726b87529198de88396620d8311"),)),
        ),
    ),
    (
        "9b",
        "9B",
        "IndexTeam/Index-Translate-omni-9B-GGUF",
        "69f4182223e55eb3e636fc7ae6b83bc6e7c5d87f",
        "Index-Translate-omni-9B",
        ("Index-Translate-omni-9B.mmproj-Q8_0.gguf", 620_690_272,
         "f78c40945daba8524ca3274804a4fa121ba41f80a455af6aef33dff70458cc9a"),
        (
            ("IQ4_XS", (("Index-Translate-omni-9B.IQ4_XS.gguf", 5_227_897_504, "e672e8c2c18631d4612a99614a53647ed5f7f2e3aad49e10eb78891bbe8079b0"),)),
            ("Q2_K", (("Index-Translate-omni-9B.Q2_K.gguf", 3_827_262_112, "1f0109962c511c652e1978c13e754880d451bce9242a3199e1ba5f9b79fcf41c"),)),
            ("Q3_K_S", (("Index-Translate-omni-9B.Q3_K_S.gguf", 4_259_406_496, "0e91b6e8781044816b04454b30ee42e1fd58aa9ae0e23e2e2a967da0ae84c254"),)),
            ("Q3_K_M", (("Index-Translate-omni-9B.Q3_K_M.gguf", 4_623_524_512, "05566e4513bd339e427457273e4b57360b65098dcc1d6a18c7b49b1c3a6a6a5d"),)),
            ("Q3_K_L", (("Index-Translate-omni-9B.Q3_K_L.gguf", 4_925_514_400, "dc67fafee176f48db033bbfbbabac53ef7f88513993eca60e026e8f618d641ad"),)),
            ("Q4_K_S", (("Index-Translate-omni-9B.Q4_K_S.gguf", 5_351_629_472, "eb7252ca87afc670880e1d96186d3f98e9d9d314315fa87b591bcea5b5152199"),)),
            ("Q4_K_M", (("Index-Translate-omni-9B.Q4_K_M.gguf", 5_629_108_896, "442c1fcf5292ff9ba152b4be4d5626ef5fb87d05db18260519d1bdd949b082da"),)),
            ("Q5_K_S", (("Index-Translate-omni-9B.Q5_K_S.gguf", 6_305_309_344, "ec0686f2fa3bf83dafbac1486e3f8775ae77d987dcd27081451ee64f419b1f97"),)),
            ("Q5_K_M", (("Index-Translate-omni-9B.Q5_K_M.gguf", 6_467_969_696, "9e372ad3955053917e41284661278816b7be57c33db299a365cf3d7319496708"),)),
            ("Q6_K", (("Index-Translate-omni-9B.Q6_K.gguf", 7_359_259_296, "8fddc8fe89776206cee6c691b0554d9cb2ed6d3e6deb5cd1d3a7641419269768"),)),
            ("Q8_0", (("Index-Translate-omni-9B.Q8_0.gguf", 9_527_501_472, "62301fc471a68cb0b9c76a6a6b7674839f988a4b52aaf3f36507f1a63058ee92"),)),
            ("f16", (("Index-Translate-omni-9B.f16.gguf", 17_920_696_992, "2fc783620a7e2b4074785a05baa43b6d268113e92aade645a96127afdd227d4b"),)),
        ),
    ),
    (
        "35b",
        "35B",
        "IndexTeam/Index-Translate-omni-35B-GGUF",
        "7f065c67e4026f1f56696bcbef1b6ecc778e7ea2",
        "Index-Translate-omni-35B",
        ("Index-Translate-omni-35B.mmproj-Q8_0.gguf", 610_655_072,
         "f3e4a19516e90588d957bdb23e85b758b3ecceb2fcb639dddd1939bf29826d2f"),
        (
            ("IQ4_XS", (("Index-Translate-omni-35B.IQ4_XS.gguf", 18_939_312_064, "649064814facc007d9dd233e5d04653da65aa32d757481112431b8970d1fd6e2"),)),
            ("Q2_K", (("Index-Translate-omni-35B.Q2_K.gguf", 12_939_593_664, "43c94497441a23ba6807d1c5d115531c30aa78436f896cfe18c9fccfeafb657b"),)),
            ("Q3_K_S", (("Index-Translate-omni-35B.Q3_K_S.gguf", 15_182_184_384, "a94edb8e72892c6b84f9366f846b04f9860e3746ec089a2a4bada8b1d871760d"),)),
            ("Q3_K_M", (("Index-Translate-omni-35B.Q3_K_M.gguf", 16_764_764_096, "2a773f232ffbb9ee25f955390e3f16477dc08c8dd5fe3f2ae4d50ce00eb61711"),)),
            ("Q3_K_L", (("Index-Translate-omni-35B.Q3_K_L.gguf", 18_115_329_984, "a89f99c4e0b77a72264736463b84dac2e8574047d38497537fe1321ec9ca97ac"),)),
            ("Q4_K_S", (("Index-Translate-omni-35B.Q4_K_S.gguf", 19_889_903_552, "98e0fa68185a62b06125a4bfed5c2cbd8a43be8cbe1ddffb8a80d3f55c3a5813"),)),
            ("Q4_K_M", (("Index-Translate-omni-35B.Q4_K_M.gguf", 21_166_757_824, "036b23bb497352caa9950a465c71fb4a4827a8ccc2ba1d87b9a97b9effa306b1"),)),
            ("Q5_K_S", (("Index-Translate-omni-35B.Q5_K_S.gguf", 23_981_283_264, "40233819970845a188c7ef6ea4126da62ae9cf219eafffb06630b46096bb6248"),)),
            ("Q5_K_M", (("Index-Translate-omni-35B.Q5_K_M.gguf", 24_729_130_944, "725c66bb9e06655a16660bac41ada0d6d8f3f694ccbf4e5d3d1318099951e180"),)),
            ("Q6_K", (("Index-Translate-omni-35B.Q6_K.gguf", 28_514_152_384, "fdeb3647d772205cfde1d48a395a4bd4f1820ee4a4e7a5f1ba08a8d0f5dd7556"),)),
            ("Q8_0", (("Index-Translate-omni-35B.Q8_0.gguf", 36_903_139_264, "c2b27d3f3c299c1a6dc58971d969ba0c9f47bb7293eb5bad2ddbc8e88620beb3"),)),
            ("f16", (
                ("Index-Translate-omni-35B.f16-00001-of-00002.gguf", 44_667_458_624, "8f2e9b0eff0cb9062a104ed0a8ddd1cb4c44f09e1a91eb82d8bcdee1175616dc"),
                ("Index-Translate-omni-35B.f16-00002-of-00002.gguf", 24_709_178_464, "dcd5ac1a6f671439a4df68b6b2ddace5ae2a1d0475493bd659829f279b892afe"),
            )),
        ),
    ),
)


_NAILONG_ROWS = (
    ("IQ4_XS", "Index-Nailong-9B.IQ4_XS.gguf", 5_227_897_408, "3e718474ab3b51814dc9c416a92b49305b18ad4f1a861ee4235e6e9940e45848"),
    ("Q2_K", "Index-Nailong-9B.Q2_K.gguf", 3_827_262_016, "8f65d16a836c7baea1994e14ddc179a3462a536e28d86af6034074feb4ea9150"),
    ("Q3_K_S", "Index-Nailong-9B.Q3_K_S.gguf", 4_259_406_400, "2192070e0bb1a7f253b681779045832353a259b45cb184a2a7832333e5e0d60e"),
    ("Q3_K_M", "Index-Nailong-9B.Q3_K_M.gguf", 4_623_524_416, "0a8ed5025cb98a460d0f257bfc30fb73add9c045e613049ab7d526b20d3d776c"),
    ("Q3_K_L", "Index-Nailong-9B.Q3_K_L.gguf", 4_925_514_304, "353b5e582fcfc360713433a37ec88e0c49956c3949cdcbfa34cae6a8824b7a62"),
    ("Q4_K_S", "Index-Nailong-9B.Q4_K_S.gguf", 5_351_629_376, "b38974fceea94c5ee0c3a942cb57b5791ebe336cc7dc433765761538ff424297"),
    ("Q4_K_M", "Index-Nailong-9B.Q4_K_M.gguf", 5_629_108_800, "8ae7b1b66f52a854a3bfb65fff30ffc6bbda6db071b3c4d98972c2a3e61525f7"),
    ("Q5_K_S", "Index-Nailong-9B.Q5_K_S.gguf", 6_305_309_248, "16064de8aa848cd83292bce77957590b820ae9fc62a657809d12f090ec231e34"),
    ("Q5_K_M", "Index-Nailong-9B.Q5_K_M.gguf", 6_467_969_600, "5881cbe8c521e8434861cdb540a65e80115b637788ad86d9c343c896b75c59ee"),
    ("Q6_K", "Index-Nailong-9B.Q6_K.gguf", 7_359_259_200, "be787b943e44d6ca2f86c174b73f68e2a847f1d22f17bcf141fb81be71ecd204"),
    ("Q8_0", "Index-Nailong-9B.Q8_0.gguf", 9_527_501_376, "16919d05a6ad98ace20254f8be8792bcd89fefa615f0c64166d77832f41ac0bc"),
    ("f16", "Index-Nailong-9B.f16.gguf", 17_920_696_896, "47472b14a0d5afc9b32d6e062ac18924c3a5b315f80b6fef1c27935ec6827025"),
)


INDEX_NAILONG_9B_BF16 = with_modelscope_mirror(ModelSpec(
    model_id="index-nailong-9b-bf16",
    directory="index-nailong-9b-bf16",
    repo="IndexTeam/Index-Nailong-9B",
    revision="b1eb976718173316d254756d73d5eb1a7d87ab61",
    files=tuple(_file(*row) for row in (
        ("chat_template.jinja", 7_756, "a585dec894e63da457d9440ec6aa7caa16d20860"),
        ("config.json", 1_981, "5c68c9486c0489be9c59e7bd1fdb9f4642cecb04"),
        ("model.safetensors-00001-of-00004.safetensors", 5_276_436_016, "627bfcc086f3f9cd3f2b8b9c2403dd1fefa9e5856279484dea3c0dc4b1c2d3e5"),
        ("model.safetensors-00002-of-00004.safetensors", 5_335_160_776, "7f4a80b2a9245cb9275c15afd1afe818d8365af6f503b5968dce3901aea540a1"),
        ("model.safetensors-00003-of-00004.safetensors", 4_932_508_344, "74242eea7ba9e42b13b3473ca30cb2dce4e05c6a00016aa58d05eadc76b2a4a9"),
        ("model.safetensors-00004-of-00004.safetensors", 2_363_550_592, "a922a84f7376660ce4ab87b5860c78ac4d8755f487e844426bec1b8a7f5d46b5"),
        ("model.safetensors.index.json", 42_469, "fda212eb4b13d708f751c20d11fe03c08ed5772b"),
        ("tokenizer_config.json", 1_126, "d6b53ef32096233f2f5f60477e1fb1eea02897d1"),
        ("tokenizer.json", 19_989_325, "06b9509352d2af50381ab2247e083b80d32d5c0aba91c272ca9ff729b6a0e523"),
    )),
))

INDEX_NAILONG_9B_FP8 = with_modelscope_mirror(ModelSpec(
    model_id="index-nailong-9b-fp8",
    directory="index-nailong-9b-fp8",
    repo="IndexTeam/Index-Nailong-9B-FP8",
    revision="0d1afd4b6be3b7bec4264a71da3a19c8ed9cb5cb",
    files=tuple(_file(*row) for row in (
        ("chat_template.jinja", 7_756, "a585dec894e63da457d9440ec6aa7caa16d20860"),
        ("config.json", 3_288, "39d5694fe896c0f0f80604b19258ebbe75254838"),
        ("generation_config.json", 134, "485b34d238860c0599d860a8e562a75e5c8d4add"),
        ("model-00001-of-00003.safetensors", 4_966_963_672, "2091e4712d06e1772928aa5fdfb8130016b9f9a4027fab8a058df9f2e9c985aa"),
        ("model-00002-of-00003.safetensors", 3_990_833_608, "077009dee725062226d3c66490418a9a09947e3ddc45b98519123e30f307c869"),
        ("model-00003-of-00003.safetensors", 2_034_237_568, "47b5d48c36e41b92eb115b5e58f8af0831e82396cbc09835ce7860321183e8d4"),
        ("model.safetensors.index.json", 57_928, "d31c901274da4f3ceb7219cd87ae515e1a92a518"),
        ("tokenizer_config.json", 1_126, "d6b53ef32096233f2f5f60477e1fb1eea02897d1"),
        ("tokenizer.json", 19_989_325, "06b9509352d2af50381ab2247e083b80d32d5c0aba91c272ca9ff729b6a0e523"),
    )),
))

INDEX_NAILONG_9B_FP4 = with_modelscope_mirror(ModelSpec(
    model_id="index-nailong-9b-fp4",
    directory="index-nailong-9b-fp4",
    repo="IndexTeam/Index-Nailong-9B-FP4",
    revision="cac1e1cfe53769b5174bd58b746380a899232a56",
    files=tuple(_file(*row) for row in (
        ("chat_template.jinja", 7_756, "a585dec894e63da457d9440ec6aa7caa16d20860"),
        ("config.json", 8_978, "c39f3c2bb313307e8c94b0b646b3cb09e2eebe63"),
        ("generation_config.json", 134, "485b34d238860c0599d860a8e562a75e5c8d4add"),
        ("model-00001-of-00003.safetensors", 4_997_006_336, "1df98ee59c6eb0e371b5ae9ad5e59465330b3b2a7c92dd84069064119832d34d"),
        ("model-00002-of-00003.safetensors", 3_255_405_720, "2de73ef7888bb53789df2deebac9c12ec476f9d648e57df5662e5320ef237a06"),
        ("model-00003-of-00003.safetensors", 2_034_237_568, "47b5d48c36e41b92eb115b5e58f8af0831e82396cbc09835ce7860321183e8d4"),
        ("model.safetensors.index.json", 71_228, "29ffa52d04128cf02f7dc8ef7e8d01bfeffe26a9"),
        ("tokenizer_config.json", 1_126, "d6b53ef32096233f2f5f60477e1fb1eea02897d1"),
        ("tokenizer.json", 19_989_325, "06b9509352d2af50381ab2247e083b80d32d5c0aba91c272ca9ff729b6a0e523"),
    )),
))

INDEX_NAILONG_PYTORCH_SPECS = (
    INDEX_NAILONG_9B_BF16,
    INDEX_NAILONG_9B_FP8,
    INDEX_NAILONG_9B_FP4,
)
INDEX_NAILONG_PYTORCH_NAMES = {
    INDEX_NAILONG_9B_BF16.model_id: "Index-Nailong 9B BF16",
    INDEX_NAILONG_9B_FP8.model_id: "Index-Nailong 9B FP8",
    INDEX_NAILONG_9B_FP4.model_id: "Index-Nailong 9B FP4",
}


def _quant_id(quantization: str) -> str:
    return quantization.replace("_", "-").lower()


def _build_omni_catalog() -> tuple[tuple[ModelSpec, ...], dict[str, str]]:
    specs: list[ModelSpec] = []
    names: dict[str, str] = {}
    for size_id, size_name, repo, revision, _prefix, projector, quantizations in _OMNI_ROWS:
        for quantization, main_files in quantizations:
            model_id = f"index-translate-omni-{size_id}-{_quant_id(quantization)}"
            files = tuple(FileEntry(path, size, digest) for path, size, digest in (*main_files, projector))
            specs.append(with_modelscope_mirror(ModelSpec(
                model_id=model_id,
                directory=model_id,
                repo=repo,
                revision=revision,
                files=files,
            )))
            names[model_id] = f"Index-Translate Omni {size_name} {quantization.upper()}"
    return tuple(specs), names


def _build_nailong_catalog() -> tuple[tuple[ModelSpec, ...], dict[str, str]]:
    repo = "IndexTeam/Index-Nailong-9B-GGUF"
    revision = "6a495efa273b70f41ac94ce649b1bdb2465dc520"
    specs: list[ModelSpec] = []
    names: dict[str, str] = {}
    for quantization, path, size, digest in _NAILONG_ROWS:
        model_id = f"index-nailong-9b-{_quant_id(quantization)}"
        specs.append(with_modelscope_mirror(ModelSpec(
            model_id=model_id,
            directory=model_id,
            repo=repo,
            revision=revision,
            files=(FileEntry(path, size, digest),),
        )))
        names[model_id] = f"Index-Nailong 9B {quantization.upper()}"
    return tuple(specs), names


INDEX_TRANSLATE_OMNI_GGUF_SPECS, INDEX_TRANSLATE_OMNI_NAMES = _build_omni_catalog()
INDEX_NAILONG_GGUF_SPECS, INDEX_NAILONG_NAMES = _build_nailong_catalog()

INDEX_OMNI_NAILONG_SPECS = (
    *INDEX_TRANSLATE_OMNI_GGUF_SPECS,
    *INDEX_NAILONG_GGUF_SPECS,
    *INDEX_NAILONG_PYTORCH_SPECS,
)
INDEX_OMNI_NAILONG_NAMES = {
    **INDEX_TRANSLATE_OMNI_NAMES,
    **INDEX_NAILONG_NAMES,
    **INDEX_NAILONG_PYTORCH_NAMES,
}
