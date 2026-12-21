"""Pinned translation weights that extend the built-in low-risk model matrix."""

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


# Official IndexTeam GGUF repositories, Apache-2.0. Q4_K_M already lives in catalog.py.
# Every added main weight is one GGUF file; the Q8 projector is the official image companion.
_INDEX_ROWS = (
    (
        "2b",
        "2B",
        "Index-Translate-2B",
        "IndexTeam/Index-Translate-2B-GGUF",
        "3a0eca6ce931d88d00614d427ab3ed8ff0743902",
        "b92a7c7bf499a6f05da1a66fab8549da3de5b603",
        (
            "Index-Translate-2B.mmproj-Q8_0.gguf",
            361_518_144,
            "b100ca29aaf437461d0b22ada7492d5d2dfeaa15959e329c4267598ddebe446d",
        ),
        (
            ("IQ4_XS", 1_234_377_216, "9040932150572dc8e06eb2a172c50cf59839d6ad794233bca2dec0e95f701d07"),
            ("Q2_K", 990_491_136, "e2d453d72013f99a02600eec952aa00c82fc9864081fec64b937acd95fe84f9e"),
            ("Q3_K_L", 1_195_304_448, "0f8a527753659f5108a75d7a5147c7672a3b3c95fb959200473034d5ce7c23a3"),
            ("Q3_K_M", 1_127_802_368, "230306b90b65af599dd86a003b170824f694952ae1e8e7addacdababfc750de5"),
            ("Q3_K_S", 1_046_349_312, "41fa346116911c2f0b4968f57ebb4f65ff18bd6799c1690f892cef846b34e6f8"),
            ("Q4_K_S", 1_246_308_864, "e8c8c79bbbc66d92eb64082b3aac6d472f33bd380756064cadf7ea7fe76c872c"),
            ("Q5_K_M", 1_454_787_072, "2a869b5e374ff6121ee5191629fba8ff4a081951d56eec90d89771d7971465ee"),
            ("Q5_K_S", 1_415_932_416, "8d1c992f8b38b50ccfb13d1702c0e9505d9ccfa54de569f398505402c30b170e"),
            ("Q6_K", 1_606_323_712, "3ec6fa4e5a5efa25620f17ecfce8daec1ec8fb35a53c82b419a6707581a505b9"),
            ("Q8_0", 2_076_674_560, "a09d287f41d297206947a2e51acc29dd03c8b22356111fdb1e289c0c97c173f3"),
            ("f16", 3_897_387_520, "f9ab1279d1169ad18655a7b8085a9111bef12a0e2eb733aaa2234186241e5ad7"),
        ),
    ),
    (
        "9b",
        "9B",
        "Index-Translate-9B",
        "IndexTeam/Index-Translate-9B-GGUF",
        "645939fbab839a656f1bc39975a872bc8ad749f8",
        "e97205e0e68986a643eab5ebfd75cebeb67234d0",
        (
            "Index-Translate-9B.mmproj-Q8_0.gguf",
            620_690_272,
            "0c654bbb219cea5dbb80656ec506e308c82b06aac7287f7636b9b6d06a44b957",
        ),
        (
            ("IQ4_XS", 5_357_874_624, "874e47a25f38c236be8ac5bec03aa9d47432a31036b60a00c8ca381750aaa619"),
            ("Q2_K", 3_914_968_512, "ddbd8e3e128b8234de229d0e10cc042c4cb25374c76e4addf172863417b9a717"),
            ("Q3_K_L", 5_048_511_936, "e2591796f10e2a65d6143cc78b4ca34eed84bfb9768899fd754489cce1875af1"),
            ("Q3_K_M", 4_737_609_152, "7144b4aeb76febd2d6295bbade0f8fa5eb047bb20c11f94bc03ad5fa9a5071c0"),
            ("Q3_K_S", 4_364_021_184, "a17af6816ac19f366ca61d463b923de2574992b54162a55b8b9837f5cbd474a5"),
            ("Q4_K_S", 5_488_553_408, "c4c36b678087908e02f06202eb862d2bbf370252b8e255ed91e316e0f4cb5b0e"),
            ("Q5_K_M", 6_642_544_064, "46910038bdc6a1c95f18d4e87651ce8df408aa7759757bfac5347bbf69f64439"),
            ("Q5_K_S", 6_472_641_984, "82eb4242dd8383c7236d756c2e901ea83247beabc0694f5b600c46cc6272a42a"),
            ("Q6_K", 7_558_901_184, "5e47c636c75de6c5065f8550869a744e049451ac591a001968872d5c8b4b7898"),
            ("Q8_0", 9_786_060_224, "21c65d2f8402ee03cb90135b29d8b9eceba7d6ed4ef680c8fcede2def77b5184"),
            ("f16", 18_407_321_024, "3f7ab45f7f2c189676e25ceadb1f08958290e90e524d210620f1f4152f371dba"),
        ),
    ),
    (
        "35b-a3b",
        "35B-A3B preview",
        "Index-Translate-35B-A3B-preview",
        "IndexTeam/Index-Translate-35B-A3B-preview-GGUF",
        "3319ce338363a181c6c20c06b7379063d9baf484",
        "91f6e204309d1808f3779d4a3822f8ce011785bb",
        (
            "Index-Translate-35B-A3B-preview.mmproj-Q8_0.gguf",
            610_655_072,
            "b476ad3bd07dd13a1064de4d0af68fdb7faeec826fc233084b50b207e97c3c0a",
        ),
        (
            ("IQ4_XS", 19_390_055_552, "143f683a8ab9a0c4734b0c472a0857df45d697de22d6450b686fbe20e377b63d"),
            ("Q2_K", 13_247_181_952, "855b9717a5ae079fdc1577bc444571d01dcf45b2d168a21e89de72dbd7260ea2"),
            ("Q3_K_L", 18_552_089_728, "a6b3bdcf87af8fbf33186633a010237c80f58db1138027c22ea71057244d9ec0"),
            ("Q3_K_M", 17_166_658_688, "2bd08cb7b84d31ad0be2cbd20b3130c7997be5b96f615f83957ff7ba5cd6c7ab"),
            ("Q3_K_S", 15_547_034_752, "83c8df7fae39b4a3ef75e9f8233938b41b7c136790e083f5d1a7ac3b72b3e45c"),
            ("Q4_K_S", 20_366_861_440, "ff61cc0b7b028679897e56987f84ee4c4765bb8ca7170112f449a5e786155b0b"),
            ("Q5_K_M", 25_347_531_904, "deb753880e9e5c2571875882d2bfe244fc89bf78ff78190d6bf7c498de3478c0"),
            ("Q5_K_S", 24_563_754_112, "d3c881c434bff56c9264667ffd9d1ad327b0f24e7b6ebb17a8bacd42a6207e1e"),
            ("Q6_K", 29_208_730_752, "c8333181183ec0c5a38340d0d4ff9a867d2d430589dfde9af45db975744f6a4e"),
            ("Q8_0", 37_802_148_992, "066fe7db409c1fb41f5b0016e8c43cd1b683b6c6f61eb037283e4ad0a4ceac2a"),
        ),
    ),
)


def _build_index_catalog() -> tuple[tuple[ModelSpec, ...], dict[str, str]]:
    specs: list[ModelSpec] = []
    names: dict[str, str] = {}
    for size_id, size_name, prefix, repo, revision, modelscope_revision, projector, rows in _INDEX_ROWS:
        for quant, size, digest in rows:
            quant_id = quant.replace("_", "-").lower()
            model_id = f"index-translate-{size_id}-{quant_id}"
            files = (
                FileEntry(f"{prefix}.{quant}.gguf", size, digest),
                FileEntry(*projector),
            )
            specs.append(ModelSpec(
                model_id=model_id,
                directory=model_id,
                repo=repo,
                revision=revision,
                files=files,
                modelscope_repo=repo,
                modelscope_revision=modelscope_revision,
                modelscope_files=files,
            ))
            names[model_id] = f"Index-Translate {size_name} {quant.upper()}"
    return tuple(specs), names


INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS, INDEX_TRANSLATE_ADDITIONAL_NAMES = (
    _build_index_catalog()
)


# Apache-2.0 community conversions. Official quantization labels already present in
# catalog.py, hymt2_official_catalog.py, or hymt3_catalog.py are excluded here.
_HYMT2_COMMUNITY_ROWS = (
    (
        "1.8b",
        "1.8B",
        "unsloth/Hy-MT2-1.8B-GGUF",
        "0378cc2780f462f0fd397d0cdd244d2f769de40e",
        "Hy-MT2-1.8B",
        (
            ("BF16", 3_587_534_560, "3782e25037d6e85aff19505a412de061084aaa1d012fc2088e215a1029f7677d"),
            ("IQ4_NL", 1_081_045_984, "c43d6cc41250cae3ae8f96709fe24e3d7835f648598bfae75f06b3cd876ce769"),
            ("IQ4_XS", 1_033_860_064, "55ef9f9b1136249682aaff424d45fbe1db4982208ebfc576275a2b4271e3db2f"),
            ("Q3_K_S", 871_855_072, "a8cb4c9b826c3f29da49a3b8657bcf9a18b50e437ec7a2d63bfeac2c4d3d6ebe"),
            ("Q4_0", 1_079_997_408, "5458acf22435287fb9aa7a5bf6cc041806df15d54cea020cbad25ac95e2d8a21"),
            ("Q4_1", 1_173_320_672, "e183632d141ccdc634e011a6eccabc59897adc6260077eacece10ef7a22a75ec"),
            ("Q4_K_S", 1_083_667_424, "0c687e6d655fc33cf993c7469e57375ae640644eb6d7a53d2b3d5456423437d4"),
            ("Q5_K_M", 1_298_756_576, "fed671df49936c64d0f655a73954447c877b1ec282863f50a6fff41836849aa4"),
            ("Q5_K_S", 1_269_789_664, "c32c3a6d91404cd495d63a2f804a639a00557fd46fc5eca571b75aa9cc216dcb"),
        ),
    ),
    (
        "7b",
        "7B",
        "unsloth/Hy-MT2-7B-GGUF",
        "818a655121a71debd854df6ae252f94380e28d61",
        "Hy-MT2-7B",
        (
            ("BF16", 15_017_205_312, "724e4e77a8b2e38e6abee4eeec3d566a42d01aa7c70d861c2c3487aa0778d334"),
            ("IQ4_NL", 4_381_904_672, "db5dee49dd279603a68c494a29f1a3a4db35bdb61004fc92b1d59a68e2f8626b"),
            ("IQ4_XS", 4_167_995_168, "6d4ba36c9b09a1aa97bd334ba96131d88b1e0fac434bb50ebeba426adc61d2df"),
            ("Q3_K_M", 3_792_604_960, "390fcea06b82347968a1341780e486961d4792364a696cc2e4d834d2bccc3edc"),
            ("Q3_K_S", 3_438_186_272, "19fdd7803daa90661c6a6b34b92bc2350fbd8e187f343ef6b0fe35432c2609cc"),
            ("Q4_0", 4_379_807_520, "c8fc46dd1a7c5b07ce1e1189e049c356771868c153a7aae40bdde8d4f8292851"),
            ("Q4_1", 4_801_335_072, "f337ad29a5aa849e5a5e88713b92688a63b42dfd87202752bebb6211b3600c00"),
            ("Q4_K_S", 4_396_584_736, "715f7b2cfebb351c7e6171665df31a085a56facadbe6a0cb81aa742de22488f1"),
            ("Q5_K_M", 5_371_236_128, "b37a1b004e82670aef7adb018bfadb297d0a897e6c74c0eb61db352fcd82d1e9"),
            ("Q5_K_S", 5_237_542_688, "8d808681b9c907702e5fe3872d6c33d63abd830ee7dff5106442bde84e95f27f"),
        ),
    ),
    (
        "30b-a3b",
        "30B-A3B",
        "mradermacher/Hy-MT2-30B-A3B-GGUF",
        "468483162c9db6fc901512a9e70e09bf016bb107",
        "Hy-MT2-30B-A3B",
        (
            ("IQ4_XS", 16_260_628_736, "6de89890039fe948b9f062184e5b809045f9108c79bed488e0f0d414530cc887"),
            ("Q2_K", 11_060_609_280, "825dadb2487f85e201da602f065ed05a03528224ea4d74506005e7b736c4f079"),
            ("Q3_K_L", 15_644_000_512, "4cf55d9a2bb6308a49a46ac95144111493f37b0a278cc254948a339caa4dd0ae"),
            ("Q3_K_M", 14_446_330_112, "44f0a8720d7cea14a69bed6a7a24184d167311e7b68b3a8b63e84f8d6caabed2"),
            ("Q3_K_S", 13_064_995_072, "8c2df543eb1b8fa8918cec9ec3c80b991799f81ea67e01a7b330575201576116"),
            ("Q4_K_S", 17_152_540_928, "d2ba5e8d0480802f1441f59e5d4b0e6be11530de34782a826ec97213137366d7"),
            ("Q5_K_M", 21_374_042_368, "80acb58c80ef4ef47e9e04d64d786f88fc5a0f16380dfdddcc5f623530de7d81"),
            ("Q5_K_S", 20_749_025_536, "ace73f7fb06c32c013145ff168f6d384f260e72d59174b3c046baefcdfe85211"),
            ("Q6_K", 24_707_465_472, "00c40c1330a5e9e48a2c9e78403a6d63218aed4c7099576c483aa06da45005fe"),
        ),
    ),
)


_HYMT3_COMMUNITY_ROWS = (
    (
        "1.8b",
        "1.8B",
        "mradermacher/Hy-MT3-1.8B-GGUF",
        "6b6982b3dedf8f2c44dd77459dac2b2c40d225b7",
        "Hy-MT3-1.8B",
        (
            ("IQ4_XS", 1_041_725_024, "193d86f147f295938cf3341eb1c4df018f352e256c9bcb2dc0a296b2cd91be88"),
            ("Q2_K", 777_483_872, "eb539814ced68f23885830240f1399a4b5daba8db8c52e81ead98f363e0469d5"),
            ("Q3_K_L", 1_018_918_496, "0891d66cf8ab86e0fe2a3d6657160db111338310f1ba3b4e5b1189ded9962abe"),
            ("Q3_K_M", 951_023_200, "067d11ac85d0a3921211f946165038b99b53bd1540009020d31546beab21a3d4"),
            ("Q3_K_S", 871_855_712, "a1c189b8a2590adc3120c6999d9041106f7d33aa1a716196a661be3e959f86c5"),
            ("Q4_K_S", 1_083_668_064, "6e1c140db0ebfc37880068f95ddb6b400221628231219e2408a0cc97415dc364"),
            ("Q5_K_M", 1_298_757_216, "fe15cf786e3b0d1597790d57a3674b27e4d4fc1098b408ea532e9b31def538c7"),
            ("Q5_K_S", 1_269_790_304, "edfc8cc0cdf432ad350616a5f213d01dc9eadafe7e82be9bc0c12f213d23168b"),
            ("Q6_K", 1_474_786_912, "073bc2f998f9644ef853800e8fff799537006b92b92a09b7a2b0a0c882c3dbe1"),
            ("f16", 3_587_535_424, "0b8788407658364062891000ed7e57f6918384a3bf79abf1ecd90d55f077f84a"),
        ),
    ),
    (
        "7b",
        "7B",
        "mradermacher/Hy-MT3-7B-GGUF",
        "29a510b1399f74619ccc0b7e505628e15d82b597",
        "Hy-MT3-7B",
        (
            ("IQ4_XS", 4_204_695_936, "7bcb543fda91a2c0a155d50535fb7f17ccfd8bae934cb4e326ab51f734abd43b"),
            ("Q2_K", 3_006_173_568, "912f1ad05b37d30b41adb97835c9694cff48336630a3274fb7cbb523c56af94d"),
            ("Q3_K_L", 4_095_644_032, "d61ede49a17598a340bae2c55b65df49aa12e1aa347883f25a9e905d7759f4ec"),
            ("Q3_K_M", 3_792_605_568, "8b12850a847a7bb513407025648db54a137cb4ec4e1c03fedce4426c809fd378"),
            ("Q3_K_S", 3_438_186_880, "432d6fd235284c02b0138e52b564d3a9a4e5e35351a3f2cea060038eaf06de69"),
            ("Q4_K_S", 4_396_585_344, "40d5ada0abb719b7056be40a481fff94d17f979ffe3d9d6152269a368bf6615f"),
            ("Q5_K_M", 5_371_236_736, "4bca9860e5968d7796f88a50ca3edb514487bfd16d5db52e1e5022a5a9877291"),
            ("Q5_K_S", 5_237_543_296, "541c89936386819662c8e39b8adb87acbdc6b842f26c62b1c13336401e6cba9e"),
            ("Q6_K", 6_164_484_480, "b560e7e9bc35af6097f5d848a056910b2b8a6be43235a9b9b7607000b9b40ec8"),
            ("f16", 15_017_206_176, "907dd7c0593d6f04628b19b7774c2b5ff93a23176030cbad91ae066e0bdde548"),
        ),
    ),
    (
        "30b-a3b",
        "30B-A3B",
        "mradermacher/Hy-MT3-30B-A3B-GGUF",
        "01dfa055f10112bb5cdaafb07ef9e22d041d0566",
        "Hy-MT3-30B-A3B",
        (
            ("IQ4_XS", 16_260_629_504, "d8bd27e83dc2d404a2af4dfb8f92b6c822bbef726045c20692575ef2a09b4f3d"),
            ("Q2_K", 11_060_610_048, "c775239526212438a7c8d7e3a3e7aa35874123813ea5471fdc402f66e8a0f4d3"),
            ("Q3_K_L", 15_644_001_280, "738a4fb9e4396e33ce6fb03f77c7f80a8c97b2097e8edeb39cfe92d863c25ddd"),
            ("Q3_K_M", 14_446_330_880, "6cb2da27c8bec2977501cf276940cf9bafcd40909d60be3fa78ec4800cc3b29c"),
            ("Q3_K_S", 13_064_995_840, "bf3cab9758c29903c6eb19021847eced51b797e6fcac90af54fe72784a390f52"),
            ("Q4_K_S", 17_152_541_696, "045c0d2bdd3085ca3c66f754e7b1311b9c570a9e011b86458d4af2fff75c9b2d"),
            ("Q5_K_M", 21_374_043_136, "e691d936433dac3074d045596c400bb37e2f8f64686c1f898af58b6bcd69adcb"),
            ("Q5_K_S", 20_749_026_304, "4fabba121a12d4a8739e9badad550d3b2e6cb4f06f2d30361fd5010a3fb47f6e"),
            ("Q6_K", 24_707_466_240, "4bc2fd5f74dd382d5d701661f0d2f19e00a50f2b6144bc76ebccd6a0628474b7"),
        ),
    ),
)


def _build_hymt_catalog(
    family_id: str,
    family_name: str,
    rows: tuple,
) -> tuple[tuple[ModelSpec, ...], dict[str, str]]:
    specs: list[ModelSpec] = []
    names: dict[str, str] = {}
    for size_id, size_name, repo, revision, prefix, quant_rows in rows:
        for quant, size, digest in quant_rows:
            quant_id = quant.replace("_", "-").lower()
            # Hy-MT2's official PyTorch resource already owns the plain ``-bf16`` id.
            model_id = (
                f"{family_id}-{size_id}-{quant_id}-gguf"
                if quant == "BF16"
                else f"{family_id}-{size_id}-{quant_id}"
            )
            filename = f"{prefix}-{quant}.gguf" if repo.startswith("unsloth/") else f"{prefix}.{quant}.gguf"
            specs.append(with_modelscope_mirror(ModelSpec(
                model_id=model_id,
                directory=model_id,
                repo=repo,
                revision=revision,
                files=(FileEntry(filename, size, digest),),
            )))
            names[model_id] = f"{family_name} {size_name} {quant.upper()}"
    return tuple(specs), names


HYMT2_COMMUNITY_GGUF_SPECS, HYMT2_COMMUNITY_NAMES = _build_hymt_catalog(
    "hy-mt2", "Hy-MT2", _HYMT2_COMMUNITY_ROWS
)
HYMT3_COMMUNITY_GGUF_SPECS, HYMT3_COMMUNITY_NAMES = _build_hymt_catalog(
    "hy-mt3", "Hy-MT3", _HYMT3_COMMUNITY_ROWS
)

# These pinned GGUF revisions mark the dollar-sign token as EOS.
_HYMT3_COMMUNITY_EOS_BY_REVISION = {
    "6b6982b3dedf8f2c44dd77459dac2b2c40d225b7": 120020,
    "29a510b1399f74619ccc0b7e505628e15d82b597": 127960,
}
HYMT3_COMMUNITY_GGUF_EOS_TOKEN_IDS = {
    spec.model_id: _HYMT3_COMMUNITY_EOS_BY_REVISION[spec.revision]
    for spec in HYMT3_COMMUNITY_GGUF_SPECS
    if spec.revision in _HYMT3_COMMUNITY_EOS_BY_REVISION
}

MT_EXPANSION_SPECS = (
    *INDEX_TRANSLATE_ADDITIONAL_GGUF_SPECS,
    *HYMT2_COMMUNITY_GGUF_SPECS,
    *HYMT3_COMMUNITY_GGUF_SPECS,
)
MT_EXPANSION_NAMES = {
    **INDEX_TRANSLATE_ADDITIONAL_NAMES,
    **HYMT2_COMMUNITY_NAMES,
    **HYMT3_COMMUNITY_NAMES,
}
