"""Pinned official Hy-MT3 snapshots for the PyTorch and llama.cpp loaders."""

from __future__ import annotations

from .manager import FileEntry, ModelSpec


def _hf_files(entries: tuple[tuple[str, int, str], ...]) -> tuple[FileEntry, ...]:
    return tuple(
        FileEntry(path, size, digest if len(digest) == 64 else None,
                  blob_sha1=digest if len(digest) == 40 else None)
        for path, size, digest in entries
    )


def _ms_files(entries: tuple[tuple[str, int, str], ...]) -> tuple[FileEntry, ...]:
    return tuple(FileEntry(path, size, digest) for path, size, digest in entries)


def _snapshot(
    model_id: str,
    repo_name: str,
    revision: str,
    files: tuple[tuple[str, int, str], ...],
    modelscope_revision: str,
    modelscope_files: tuple[tuple[str, int, str], ...],
) -> ModelSpec:
    return ModelSpec(
        model_id=model_id,
        directory=model_id,
        repo=f"tencent/{repo_name}",
        revision=revision,
        files=_hf_files(files),
        modelscope_repo=f"Tencent-Hunyuan/{repo_name}",
        modelscope_revision=modelscope_revision,
        modelscope_files=_ms_files(modelscope_files),
    )


HYMT3_1_8B_BF16 = _snapshot(
    "hy-mt3-1.8b-bf16", "Hy-MT3-1.8B", "3e6f986e50bc409f31168973183bf653b236174d",
    (
        ("chat_template.jinja", 654, "11f06996e3fdef5fc75a350af36dc9862e34cbde"),
        ("config.json", 1_348, "c6e85db0902c91fc5d78d14a756f30930308197d"),
        ("generation_config.json", 221, "47115bfcd78eb620a3292f6cbbe5db76df0326ce"),
        ("model.safetensors", 3_582_202_056, "60f9eeed302c887606f4fee9e96a3113b751123a5132651fdcfd39f2a82bf9f6"),
        ("special_tokens_map.json", 488, "ede21e29cb7086f12a84eca01cda0a448e368772"),
        ("tokenizer_config.json", 165_815, "04a620eef4b09f76d35f8a6f4ac331d96f01eee2"),
        ("tokenizer.json", 9_527_287, "bc8fca20a7f6dbb3c6a6d9e814c6efc999ec80fe"),
    ),
    "9ff56556c0e22c9c06b7dd26200e10c04ed801e9",
    (
        ("chat_template.jinja", 654, "b7491ec0e9c869dfce20f2176758099bf248d979dd05530ede99deb21698acee"),
        ("config.json", 1_348, "478ada4b2ad7673c55fb76c1fa2501a2751bf55d545c32807275e3198428f0f6"),
        ("generation_config.json", 221, "726f6353ca88628275c13ecab6e7f337c8573a9aa70776eae0bbd3eed6888035"),
        ("model.safetensors", 3_582_202_056, "60f9eeed302c887606f4fee9e96a3113b751123a5132651fdcfd39f2a82bf9f6"),
        ("special_tokens_map.json", 488, "bb9f59990034dae326581b9c62471523975417869f78a244b7ae2ce8cbb085eb"),
        ("tokenizer_config.json", 165_815, "53bd8581b601a8ee9caefeb988207de50b3fc0b733295bdf5ad68dec4cc0b07c"),
        ("tokenizer.json", 9_527_287, "b475bbef1b0b2fd57dcb865332b546475bd1ede2deb3bb91bafd0c047a8a530a"),
    ),
)

HYMT3_1_8B_FP8 = _snapshot(
    "hy-mt3-1.8b-fp8", "Hy-MT3-1.8B-FP8", "dbb191678ccb915dffcb1405d25429706ebe2895",
    (
        ("chat_template.jinja", 654, "11f06996e3fdef5fc75a350af36dc9862e34cbde"),
        ("config.json", 1_997, "72f409a5e776a2b015f86ded865923d12c9af3c5"),
        ("generation_config.json", 221, "791446b3a90e4fbfe804053cdef60dd8d3f0fd06"),
        ("hf_quant_config.json", 158, "7202762d0f83bd35af58f810e447e3ec2356b837"),
        ("model.safetensors", 2_038_746_952, "491762789f6ac39a145d05a274728fc02d36f3e548e76e817cca31a79ba4e6d9"),
        ("special_tokens_map.json", 488, "ede21e29cb7086f12a84eca01cda0a448e368772"),
        ("tokenizer_config.json", 165_815, "04a620eef4b09f76d35f8a6f4ac331d96f01eee2"),
        ("tokenizer.json", 9_527_574, "ccc1cbafa28c2b264a4db70176bc32ebbf51bac1"),
    ),
    "acf85ac228bb4eda710a7b4b01fd4b1294605395",
    (
        ("chat_template.jinja", 654, "b7491ec0e9c869dfce20f2176758099bf248d979dd05530ede99deb21698acee"),
        ("config.json", 1_997, "bad874c7f2eb34f44abd4edb7f34b2f254fb8eb8a68aed16af3c4da561e25660"),
        ("generation_config.json", 221, "0e28667f1cb4c7b880b9223b2d87978f88e79ed7ae037de1021f826c18d4ed6f"),
        ("hf_quant_config.json", 158, "53ee00e0d886e5d4ff8b67aac0a7a96197ecad61774c04c3263c6d69dd596e7c"),
        ("model.safetensors", 2_038_746_952, "491762789f6ac39a145d05a274728fc02d36f3e548e76e817cca31a79ba4e6d9"),
        ("special_tokens_map.json", 488, "bb9f59990034dae326581b9c62471523975417869f78a244b7ae2ce8cbb085eb"),
        ("tokenizer_config.json", 165_815, "53bd8581b601a8ee9caefeb988207de50b3fc0b733295bdf5ad68dec4cc0b07c"),
        ("tokenizer.json", 9_527_574, "3c4fb9a1848b935921efa9c5fc2ca8e89ba5db36fbaf601893882e5546dae551"),
    ),
)

HYMT3_7B_BF16 = _snapshot(
    "hy-mt3-7b-bf16", "Hy-MT3-7B", "769b1a2c00af445807aa1b623a43f21549b9feae",
    (
        ("chat_template.jinja", 662, "cfa52f550c16e3be14adcf73aa87454840365af2"),
        ("config.json", 1_349, "33721a59fe602c4f126fd8e8c93a6598da3657ca"),
        ("generation_config.json", 217, "6029032f51d6ae962d02e6e291144c1a512ddf94"),
        ("model-00001-of-00004.safetensors", 4_975_984_632, "329711b5f676e499da5a334f81b76dfa5b0f4105383de944b806c0b8d9606aaf"),
        ("model-00002-of-00004.safetensors", 4_915_924_424, "2efc09e614e3a0ec1c37b45ce90c3b77a0d05b404bce6470c264c931295cdf1c"),
        ("model-00003-of-00004.safetensors", 4_915_924_448, "047b53342c4748d365a1a34eba90401223052e786cedf1efc4063056d52f9ea7"),
        ("model-00004-of-00004.safetensors", 201_344_544, "9ce6de4cbb09f8bdf8cf547fdf3be51fade8160e34e8a03ed88eb50a535e0292"),
        ("model.safetensors.index.json", 29_696, "098f303306aad3e905ac21ccc120889f020ad071"),
        ("special_tokens_map.json", 431, "69616c3ce4f112e9b3b7e24bc0b3cfb6e8a85ad0"),
        ("tokenizer_config.json", 37_763, "35aaca5bec41602707a6a10c46faa419ddb2b6ab"),
        ("tokenizer.json", 16_388_221, "4185389a69284fdd3ebf737c6120bbeee36cbed9763151fa5bac5986a39e05d4"),
    ),
    "856d7ba461b8e5cb337aba99b44de7882b8d9742",
    (
        ("chat_template.jinja", 662, "788ac16c5d7bfefc28655928ad524c8f378a44cb24d24fb125d6a5859b167677"),
        ("config.json", 1_349, "fde831b202d5e43429c43a425d9d3d139e9453502a2dd84f64e362fa0dac983a"),
        ("generation_config.json", 217, "f786ed6734246caf78549360455c8bd56f6a8dae891a8e276235edb4a02bef47"),
        ("model-00001-of-00004.safetensors", 4_975_984_632, "329711b5f676e499da5a334f81b76dfa5b0f4105383de944b806c0b8d9606aaf"),
        ("model-00002-of-00004.safetensors", 4_915_924_424, "2efc09e614e3a0ec1c37b45ce90c3b77a0d05b404bce6470c264c931295cdf1c"),
        ("model-00003-of-00004.safetensors", 4_915_924_448, "047b53342c4748d365a1a34eba90401223052e786cedf1efc4063056d52f9ea7"),
        ("model-00004-of-00004.safetensors", 201_344_544, "9ce6de4cbb09f8bdf8cf547fdf3be51fade8160e34e8a03ed88eb50a535e0292"),
        ("model.safetensors.index.json", 29_696, "2615f93095f7c171938910750def0d67c32d1bd92fbbe9dfcfecb9faa5e34392"),
        ("special_tokens_map.json", 431, "c6571f2ee67c36fa93d7f688ee6fd43f5b84784e895f3e6a4eb8c2657379758e"),
        ("tokenizer_config.json", 37_763, "1fffdb809549222938f4a732645dd984c7c0b2973d592c2d01e05425274317da"),
        ("tokenizer.json", 16_388_221, "4185389a69284fdd3ebf737c6120bbeee36cbed9763151fa5bac5986a39e05d4"),
    ),
)

HYMT3_7B_FP8 = _snapshot(
    "hy-mt3-7b-fp8", "Hy-MT3-7B-FP8", "890a023b5ab94a5be510892d68ea2de81865fffd",
    (
        ("chat_template.jinja", 662, "cfa52f550c16e3be14adcf73aa87454840365af2"),
        ("config.json", 1_998, "12fb932ea2048061ecfa4a663eea31ffd40ada9d"),
        ("generation_config.json", 217, "e2fe0cf737a266cfca1de894b1ee8d49366ebaed"),
        ("hf_quant_config.json", 158, "7202762d0f83bd35af58f810e447e3ec2356b837"),
        ("model-00001-of-00002.safetensors", 4_997_139_976, "116a176eb2204653746021ced67854cc204e0e707f6487ae90545b19a374ed34"),
        ("model-00002-of-00002.safetensors", 3_032_764_328, "071ea3f3551831568b70f18284ee375813a17dbc285911aa28f16ec83d0a1d90"),
        ("model.safetensors.index.json", 68_535, "29cab40f7f3c881af60f5e3f22156f86403c1ce6"),
        ("special_tokens_map.json", 431, "69616c3ce4f112e9b3b7e24bc0b3cfb6e8a85ad0"),
        ("tokenizer_config.json", 37_763, "35aaca5bec41602707a6a10c46faa419ddb2b6ab"),
        ("tokenizer.json", 16_388_495, "a07abfc4611977f262d1789910d53ee76af28620f285af80cc4051a8db09b509"),
    ),
    "a8039ba355037025d198c6c06cc036fe6724b423",
    (
        ("chat_template.jinja", 662, "788ac16c5d7bfefc28655928ad524c8f378a44cb24d24fb125d6a5859b167677"),
        ("config.json", 1_998, "b9859f78ec210b41d1fcc9e3d80531cd6bbbe060d76e4cc00c9cb49c5b9739eb"),
        ("generation_config.json", 217, "56cd0974cae79f49ecaec4a02936bcabed2a4c8d8b6a780bf4a94ccbf344a78b"),
        ("hf_quant_config.json", 158, "53ee00e0d886e5d4ff8b67aac0a7a96197ecad61774c04c3263c6d69dd596e7c"),
        ("model-00001-of-00002.safetensors", 4_997_139_976, "116a176eb2204653746021ced67854cc204e0e707f6487ae90545b19a374ed34"),
        ("model-00002-of-00002.safetensors", 3_032_764_328, "071ea3f3551831568b70f18284ee375813a17dbc285911aa28f16ec83d0a1d90"),
        ("model.safetensors.index.json", 68_535, "9197bc9890101ed8c637840563c3da66c5bd9d90a6b8a52e3f1c604839716632"),
        ("special_tokens_map.json", 431, "c6571f2ee67c36fa93d7f688ee6fd43f5b84784e895f3e6a4eb8c2657379758e"),
        ("tokenizer_config.json", 37_763, "1fffdb809549222938f4a732645dd984c7c0b2973d592c2d01e05425274317da"),
        ("tokenizer.json", 16_388_495, "a07abfc4611977f262d1789910d53ee76af28620f285af80cc4051a8db09b509"),
    ),
)

HYMT3_30B_A3B_BF16 = _snapshot(
    "hy-mt3-30b-a3b-bf16", "Hy-MT3-30B-A3B", "e49cfa2853de9219845c81d3e96cb1010cacf133",
    (
        ("chat_template.jinja", 11_259, "1c1513353e96166d29c6e7f6a838854d54290bd2"),
        ("config.json", 1_127, "4f7d1257a14cbf1a3e7587765f28d1ceeb50e9d7"),
        ("model-00001-of-00013.safetensors", 4_998_250_536, "b9bc025fadc4f7217ddbacc0ff92d81528fd25bd77917c27a28f5082f70362ac"),
        ("model-00002-of-00013.safetensors", 4_997_744_064, "d8a50cb1f673517e20d642fb7c02d6f6ca357ede6f27c086d65ecd6692d09ab5"),
        ("model-00003-of-00013.safetensors", 4_997_745_016, "37dc9994edfe24f2c90848590e2487f594074cf3b2df5c1060777964d09bffd4"),
        ("model-00004-of-00013.safetensors", 4_997_745_640, "1081e528cb36774aa788e12a57149ffeab6329670e1e24af6458fb3e6369cf8f"),
        ("model-00005-of-00013.safetensors", 4_997_745_640, "ea9b7623692adaef134cbc1199eab9997e20d69519c016d66b25aa5edafee93f"),
        ("model-00006-of-00013.safetensors", 4_997_745_640, "8d11d538214bbabe26da54ee4dafc2d2681b8f1865cb9d43af7eb22f2132fa78"),
        ("model-00007-of-00013.safetensors", 4_997_745_640, "740503db001aa303277763121873fdb72da983a8ae087583634e4594a351f37c"),
        ("model-00008-of-00013.safetensors", 4_997_745_640, "9c10b2bd6acddd23a25131a3d8657f3b1f83b88f8bbe1e3a22866c9689de6b4d"),
        ("model-00009-of-00013.safetensors", 4_997_745_640, "30e10857b9ac2151152fe4169df9c057da757e856d245520ac8963c75ab7ec74"),
        ("model-00010-of-00013.safetensors", 4_997_745_640, "3be35750ac5916ad4abdc003a72f0d72bd19cc504d5bfb1abce6cce83667f4d7"),
        ("model-00011-of-00013.safetensors", 4_997_745_640, "faf5571f8993fb8072edfe3113d2e2394caa80eb42a919575aeb7e72fbb368a8"),
        ("model-00012-of-00013.safetensors", 4_661_138_848, "c9ed7e26685c84f4040c441659b9f19a0779ec24d721ed7081731e82677f3a5e"),
        ("model-00013-of-00013.safetensors", 494_928_000, "356fa84b194cdf25a65306eb118427609ead6ad894d3624b154c8e442c8745a2"),
        ("model.safetensors.index.json", 1_682_116, "5928020d1306e0be1bc02b04b123e5cdc76007ca"),
        ("special_tokens_map.json", 468, "176dcddc7d68feaa7936f12638172209fd729929"),
        ("tokenizer_config.json", 165_617, "6d23e58718f8d36426f44de2ff11bdba27ca5b46"),
        ("tokenizer.json", 9_527_108, "eabe51e7b9be3ff26b2ff354ad04c946e4f0fa69"),
    ),
    "48ec0c44fdea06359631240f5d7256789b70ad4e",
    (
        ("chat_template.jinja", 11_259, "53e11a67caa40e918de4930d836829024973da39b357cec4f4bf5aa2da96717f"),
        ("config.json", 1_127, "1212e1c3d7e015085d58b14060130e966e94f143218ffcaedf660d8769b51aae"),
        ("model-00001-of-00013.safetensors", 4_998_250_536, "b9bc025fadc4f7217ddbacc0ff92d81528fd25bd77917c27a28f5082f70362ac"),
        ("model-00002-of-00013.safetensors", 4_997_744_064, "d8a50cb1f673517e20d642fb7c02d6f6ca357ede6f27c086d65ecd6692d09ab5"),
        ("model-00003-of-00013.safetensors", 4_997_745_016, "37dc9994edfe24f2c90848590e2487f594074cf3b2df5c1060777964d09bffd4"),
        ("model-00004-of-00013.safetensors", 4_997_745_640, "1081e528cb36774aa788e12a57149ffeab6329670e1e24af6458fb3e6369cf8f"),
        ("model-00005-of-00013.safetensors", 4_997_745_640, "ea9b7623692adaef134cbc1199eab9997e20d69519c016d66b25aa5edafee93f"),
        ("model-00006-of-00013.safetensors", 4_997_745_640, "8d11d538214bbabe26da54ee4dafc2d2681b8f1865cb9d43af7eb22f2132fa78"),
        ("model-00007-of-00013.safetensors", 4_997_745_640, "740503db001aa303277763121873fdb72da983a8ae087583634e4594a351f37c"),
        ("model-00008-of-00013.safetensors", 4_997_745_640, "9c10b2bd6acddd23a25131a3d8657f3b1f83b88f8bbe1e3a22866c9689de6b4d"),
        ("model-00009-of-00013.safetensors", 4_997_745_640, "30e10857b9ac2151152fe4169df9c057da757e856d245520ac8963c75ab7ec74"),
        ("model-00010-of-00013.safetensors", 4_997_745_640, "3be35750ac5916ad4abdc003a72f0d72bd19cc504d5bfb1abce6cce83667f4d7"),
        ("model-00011-of-00013.safetensors", 4_997_745_640, "faf5571f8993fb8072edfe3113d2e2394caa80eb42a919575aeb7e72fbb368a8"),
        ("model-00012-of-00013.safetensors", 4_661_138_848, "c9ed7e26685c84f4040c441659b9f19a0779ec24d721ed7081731e82677f3a5e"),
        ("model-00013-of-00013.safetensors", 494_928_000, "356fa84b194cdf25a65306eb118427609ead6ad894d3624b154c8e442c8745a2"),
        ("model.safetensors.index.json", 1_682_116, "b3313713c3788dc4d52f515ea8de5e63e5b05d3001883c152e4e3a18fe3b70c4"),
        ("special_tokens_map.json", 468, "687791a9ade35069d6ffdd61eb1863839baf1e5ce235d5d48ff61b40dcb72f1a"),
        ("tokenizer_config.json", 165_617, "3b5adc69f617f4999e636a53f0024aaded19d0b1830d2c8b4ac43b7af044fd7f"),
        ("tokenizer.json", 9_527_108, "ad96ef9f641b79bb63807bea87cecf1dd0534325b463dad44cccbb3d0c571db7"),
    ),
)

HYMT3_30B_A3B_FP8 = _snapshot(
    "hy-mt3-30b-a3b-fp8", "Hy-MT3-30B-A3B-FP8", "2f9b56b50b9e0697853a625db6766219493fb96d",
    (
        ("chat_template.jinja", 11_259, "1c1513353e96166d29c6e7f6a838854d54290bd2"),
        ("config.json", 1_938, "f3299b35eaace972f2f5f8e1d5fbd77187e67a4f"),
        ("kv_cache_scales.safetensors", 9_440, "291f68b5d2e53e2b92acd92d92ae2657bbd7ffed640fda6e373fd72d5afdf117"),
        ("model-00001-of-00007.safetensors", 4_999_627_436, "da997efb0747e6c8937cd561ef69e7e24717d4b2da094bfc82a42eb25dc7240e"),
        ("model-00002-of-00007.safetensors", 5_000_798_944, "0f494dacf705abf2ed4f4b13a94a3ce42ddb3447642dc34bffa6d6f3407687ad"),
        ("model-00003-of-00007.safetensors", 4_996_077_640, "2f8ddabfdb59cfb2610a3ac75ae82f9dfacce5c104f6276ddffb702bcd40bb94"),
        ("model-00004-of-00007.safetensors", 5_000_273_312, "72744620151eb2bd4d4f2b32de8a69961a5791f49601cb344190c50e5ad8a1b0"),
        ("model-00005-of-00007.safetensors", 5_000_801_104, "7459ab3d6a47175c892f4b431ec5e962b03bf7acf8d88bfee156f16e9bb460f7"),
        ("model-00006-of-00007.safetensors", 5_000_801_096, "193f3e6a2543ab324d62000115e2710c7c6a3e1fc861f39579bdcd29214369a0"),
        ("model-00007-of-00007.safetensors", 580_412_108, "2f60f0e7675061ec170c83f0b01c1eef466200868295f05c18f7d3a0a910d8f9"),
        ("model.safetensors.index.json", 5_208_326, "ed964efb447e338d2a743997a4dca07836d8594e"),
        ("special_tokens_map.json", 468, "176dcddc7d68feaa7936f12638172209fd729929"),
        ("tokenizer_config.json", 165_617, "6d23e58718f8d36426f44de2ff11bdba27ca5b46"),
        ("tokenizer.json", 9_527_108, "eabe51e7b9be3ff26b2ff354ad04c946e4f0fa69"),
    ),
    "fd025d2b32417b17e512596f37b9da3353d280a0",
    (
        ("chat_template.jinja", 11_259, "53e11a67caa40e918de4930d836829024973da39b357cec4f4bf5aa2da96717f"),
        ("config.json", 1_938, "b6a6fc8c0cfe4037d7367e7e04f4f6e55b913626c5f0948dc4c493c22a46d730"),
        ("kv_cache_scales.safetensors", 9_440, "291f68b5d2e53e2b92acd92d92ae2657bbd7ffed640fda6e373fd72d5afdf117"),
        ("model-00001-of-00007.safetensors", 4_999_627_436, "da997efb0747e6c8937cd561ef69e7e24717d4b2da094bfc82a42eb25dc7240e"),
        ("model-00002-of-00007.safetensors", 5_000_798_944, "0f494dacf705abf2ed4f4b13a94a3ce42ddb3447642dc34bffa6d6f3407687ad"),
        ("model-00003-of-00007.safetensors", 4_996_077_640, "2f8ddabfdb59cfb2610a3ac75ae82f9dfacce5c104f6276ddffb702bcd40bb94"),
        ("model-00004-of-00007.safetensors", 5_000_273_312, "72744620151eb2bd4d4f2b32de8a69961a5791f49601cb344190c50e5ad8a1b0"),
        ("model-00005-of-00007.safetensors", 5_000_801_104, "7459ab3d6a47175c892f4b431ec5e962b03bf7acf8d88bfee156f16e9bb460f7"),
        ("model-00006-of-00007.safetensors", 5_000_801_096, "193f3e6a2543ab324d62000115e2710c7c6a3e1fc861f39579bdcd29214369a0"),
        ("model-00007-of-00007.safetensors", 580_412_108, "2f60f0e7675061ec170c83f0b01c1eef466200868295f05c18f7d3a0a910d8f9"),
        ("model.safetensors.index.json", 5_208_326, "c527611c95549fd99645152eadf79c3dc989c6333f9210f70b33ba98480d996b"),
        ("special_tokens_map.json", 468, "687791a9ade35069d6ffdd61eb1863839baf1e5ce235d5d48ff61b40dcb72f1a"),
        ("tokenizer_config.json", 165_617, "3b5adc69f617f4999e636a53f0024aaded19d0b1830d2c8b4ac43b7af044fd7f"),
        ("tokenizer.json", 9_527_108, "ad96ef9f641b79bb63807bea87cecf1dd0534325b463dad44cccbb3d0c571db7"),
    ),
)


def _gguf(
    model_id: str, repo_name: str, revision: str, modelscope_revision: str,
    filename: str, size: int, digest: str,
) -> ModelSpec:
    files = (FileEntry(filename, size, digest),)
    return ModelSpec(
        model_id=model_id,
        directory=model_id,
        repo=f"tencent/{repo_name}",
        revision=revision,
        files=files,
        modelscope_repo=f"Tencent-Hunyuan/{repo_name}",
        modelscope_revision=modelscope_revision,
        modelscope_files=files,
    )


HYMT3_1_8B_Q4_K_M = _gguf(
    "hy-mt3-1.8b-q4-k-m", "Hy-MT3-1.8B-GGUF", "02969629feae5b30a9c084179517a5de188f8862",
    "ba88b1a5e7d2a60343dae8fd5842819ed039278a", "Hy-MT3-1.8B-Q4_K_M.gguf", 1_348_432_160,
    "bae6e591103654ff43ef0de7d1492f6e6df1f955505f6bb2cc52e86fc399a942",
)
HYMT3_1_8B_Q8_0 = _gguf(
    "hy-mt3-1.8b-q8-0", "Hy-MT3-1.8B-GGUF", "02969629feae5b30a9c084179517a5de188f8862",
    "ba88b1a5e7d2a60343dae8fd5842819ed039278a", "Hy-MT3-1.8B-Q8_0.gguf", 1_908_528_448,
    "03e246991a57d31fe01ac203331e032eabd327ffd0098e570411b811f6119af8",
)
HYMT3_7B_IQ2 = _gguf(
    "hy-mt3-7b-iq2", "Hy-MT3-7B-GGUF", "4447cb3fa166b0a9b7219fe942a7fa979ac46423",
    "0317254bfa04405837d0a6a1da7299484d2e4846", "Hy-MT3-7B-IQ2.gguf", 3_868_365_664,
    "78a1aea29301d7aab917ce9fe29ed22f37713ea4c2a61bd0459d307930977e50",
)
HYMT3_7B_Q4_K_M = _gguf(
    "hy-mt3-7b-q4-k-m", "Hy-MT3-7B-GGUF", "4447cb3fa166b0a9b7219fe942a7fa979ac46423",
    "0317254bfa04405837d0a6a1da7299484d2e4846", "Hy-MT3-7B-Q4_K_M.gguf", 5_145_531_232,
    "e08a5098918c6615e1a84fbe714637237bfdc832e17761bdde4bb65878eb17c9",
)
HYMT3_7B_Q8_0 = _gguf(
    "hy-mt3-7b-q8-0", "Hy-MT3-7B-GGUF", "4447cb3fa166b0a9b7219fe942a7fa979ac46423",
    "0317254bfa04405837d0a6a1da7299484d2e4846", "Hy-MT3-7B-Q8_0.gguf", 8_725_748_608,
    "f116ef733c802630375183ba5f6c8f92506f2d354ed708f5b2b9efb7cf621849",
)
HYMT3_30B_A3B_IQ2 = _gguf(
    "hy-mt3-30b-a3b-iq2", "Hy-MT3-30B-A3B-GGUF", "f42e8581c94e4d1b2259d6171fa199a7fae56edd",
    "2bc72822919dc27b501a399bf38a0d912c199480", "Hy-MT3-30B-A3B-IQ2.gguf", 13_083_836_064,
    "a45671c85a31bfd42bed1c020e5468ab4f5137451a32fc0654d66ed356a92817",
)
HYMT3_30B_A3B_Q4_K_M = _gguf(
    "hy-mt3-30b-a3b-q4-k-m", "Hy-MT3-30B-A3B-GGUF", "f42e8581c94e4d1b2259d6171fa199a7fae56edd",
    "2bc72822919dc27b501a399bf38a0d912c199480", "Hy-MT3-30B-A3B-Q4_K_M.gguf", 19_502_694_048,
    "6e301af0e6d374ff16953dd61665c53e2993ef0b439e2d5ee28f1b6f6570bfea",
)
HYMT3_30B_A3B_Q8_0 = _gguf(
    "hy-mt3-30b-a3b-q8-0", "Hy-MT3-30B-A3B-GGUF", "f42e8581c94e4d1b2259d6171fa199a7fae56edd",
    "2bc72822919dc27b501a399bf38a0d912c199480", "Hy-MT3-30B-A3B-Q8_0.gguf", 32_791_821_792,
    "c4254b824fb707f2d253deda4f86d390c3cc9247f0e98ac3ed01f10298c28d25",
)

HYMT3_TRANSFORMERS_SPECS = (
    HYMT3_1_8B_BF16, HYMT3_1_8B_FP8,
    HYMT3_7B_BF16, HYMT3_7B_FP8,
    HYMT3_30B_A3B_BF16, HYMT3_30B_A3B_FP8,
)
HYMT3_GGUF_SPECS = (
    HYMT3_1_8B_Q4_K_M, HYMT3_1_8B_Q8_0,
    HYMT3_7B_IQ2, HYMT3_7B_Q4_K_M, HYMT3_7B_Q8_0,
    HYMT3_30B_A3B_IQ2, HYMT3_30B_A3B_Q4_K_M, HYMT3_30B_A3B_Q8_0,
)
HYMT3_SPECS = HYMT3_TRANSFORMERS_SPECS + HYMT3_GGUF_SPECS

HYMT3_NAMES = {
    "hy-mt3-1.8b-bf16": "Hy-MT3 1.8B BF16",
    "hy-mt3-1.8b-fp8": "Hy-MT3 1.8B FP8",
    "hy-mt3-7b-bf16": "Hy-MT3 7B BF16",
    "hy-mt3-7b-fp8": "Hy-MT3 7B FP8",
    "hy-mt3-30b-a3b-bf16": "Hy-MT3 30B-A3B BF16",
    "hy-mt3-30b-a3b-fp8": "Hy-MT3 30B-A3B FP8",
    "hy-mt3-1.8b-q4-k-m": "Hy-MT3 1.8B Q4_K_M",
    "hy-mt3-1.8b-q8-0": "Hy-MT3 1.8B Q8_0",
    "hy-mt3-7b-iq2": "Hy-MT3 7B IQ2",
    "hy-mt3-7b-q4-k-m": "Hy-MT3 7B Q4_K_M",
    "hy-mt3-7b-q8-0": "Hy-MT3 7B Q8_0",
    "hy-mt3-30b-a3b-iq2": "Hy-MT3 30B-A3B IQ2",
    "hy-mt3-30b-a3b-q4-k-m": "Hy-MT3 30B-A3B Q4_K_M",
    "hy-mt3-30b-a3b-q8-0": "Hy-MT3 30B-A3B Q8_0",
}

# Full names are part of Hy-MT3's documented prompt contract. Use the existing
# canonical `zh-Hant` and `no` application codes for the official `zh-TR` and `nb` rows.
HYMT3_LANGUAGE_NAMES: dict[str, str] = {
    "zh": "Chinese", "en": "English", "fr": "French", "pt": "Portuguese",
    "es": "Spanish", "ja": "Japanese", "tr": "Turkish", "ru": "Russian",
    "ar": "Arabic", "ko": "Korean", "th": "Thai", "it": "Italian",
    "de": "German", "vi": "Vietnamese", "ms": "Malay", "id": "Indonesian",
    "tl": "Filipino", "hi": "Hindi", "zh-Hant": "Traditional Chinese",
    "pl": "Polish", "cs": "Czech", "nl": "Dutch", "km": "Khmer",
    "my": "Burmese", "fa": "Persian", "gu": "Gujarati", "ur": "Urdu",
    "te": "Telugu", "mr": "Marathi", "he": "Hebrew", "bn": "Bengali",
    "ta": "Tamil", "uk": "Ukrainian", "bo": "Tibetan", "kk": "Arabic Kazakh",
    "mn": "Traditional Mongolian", "ug": "Uyghur", "yue": "Cantonese",
    "el": "Greek", "cy": "Welsh", "si": "Sinhala", "ro": "Romanian",
    "ca": "Catalan", "pa": "Punjabi", "hu": "Hungarian", "gl": "Galician",
    "sd": "Sindhi", "bg": "Bulgarian", "eu": "Basque", "as": "Assamese",
    "sr": "Serbian", "af": "Afrikaans", "or": "Odia", "hr": "Croatian",
    "lb": "Luxembourgish", "kn": "Kannada", "sk": "Slovak", "mt": "Maltese",
    "ml": "Malayalam", "sl": "Slovenian", "eo": "Esperanto", "sa": "Sanskrit",
    "sq": "Albanian", "yi": "Yiddish", "lo": "Lao", "mk": "Macedonian",
    "hy": "Armenian", "jv": "Javanese", "be": "Belarusian", "ka": "Georgian",
    "su": "Sundanese", "lt": "Lithuanian", "az": "Azerbaijani", "ceb": "Cebuano",
    "lv": "Latvian", "uz": "Uzbek", "war": "Waray", "et": "Estonian",
    "ky": "Kyrgyz", "sw": "Swahili", "fi": "Finnish", "tk": "Turkmen",
    "am": "Amharic", "sv": "Swedish", "tg": "Tajik", "so": "Somali",
    "da": "Danish", "tt": "Tatar", "mg": "Malagasy", "no": "Norwegian Bokmal",
    "ba": "Bashkir", "ht": "Haitian Creole", "nn": "Norwegian Nynorsk",
    "ku": "Kurdish", "kk-cyrl": "Cyrillic Kazakh", "is": "Icelandic",
    "ckb": "Central Kurdish", "mn-cyrl": "Cyrillic Mongolian", "ga": "Irish",
    "ps": "Pashto", "gd": "Scottish Gaelic", "ne": "Nepali",
}
