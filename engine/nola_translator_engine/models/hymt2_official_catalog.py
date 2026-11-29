"""Additional official Hy-MT2 snapshots supported by the bundled loaders."""

from __future__ import annotations

from .manager import FileEntry, ModelSpec


def _files(entries: tuple[tuple[str, int, str], ...]) -> tuple[FileEntry, ...]:
    return tuple(
        FileEntry(path, size, digest if len(digest) == 64 else None,
                  blob_sha1=digest if len(digest) == 40 else None)
        for path, size, digest in entries
    )


def _snapshot(
    model_id: str, repo_name: str, revision: str,
    entries: tuple[tuple[str, int, str], ...],
    *,
    modelscope_repo: str,
    modelscope_revision: str,
    modelscope_entries: tuple[tuple[str, int, str], ...],
) -> ModelSpec:
    return ModelSpec(
        model_id=model_id, directory=model_id, repo=f"tencent/{repo_name}",
        revision=revision, files=_files(entries),
        modelscope_repo=modelscope_repo, modelscope_revision=modelscope_revision,
        modelscope_files=_files(modelscope_entries),
    )


HYMT2_1_8B_BF16 = _snapshot(
    "hy-mt2-1.8b-bf16", "Hy-MT2-1.8B", "9a341cd1b679d3efd23b46e847b01745a71ed792",
    (
        ("chat_template.jinja", 654, "11f06996e3fdef5fc75a350af36dc9862e34cbde"),
        ("config.json", 1_348, "8250f033fcb42d9d7ded47c0293392515331799f"),
        ("generation_config.json", 221, "791446b3a90e4fbfe804053cdef60dd8d3f0fd06"),
        ("model.safetensors", 4_077_072_784, "29e9117a44c79f81857613601968ff482d8a23c2d6736a1710bba9e5ca4762e5"),
        ("special_tokens_map.json", 488, "ede21e29cb7086f12a84eca01cda0a448e368772"),
        ("tokenizer_config.json", 165_815, "04a620eef4b09f76d35f8a6f4ac331d96f01eee2"),
        ("tokenizer.json", 9_527_287, "bc8fca20a7f6dbb3c6a6d9e814c6efc999ec80fe"),
    ),
    modelscope_repo="Tencent-Hunyuan/Hy-MT2-1.8B",
    modelscope_revision="09fd81b4d8952bad2906e5c72f167bc84b0c6921",
    modelscope_entries=(
        ("chat_template.jinja", 654, "b7491ec0e9c869dfce20f2176758099bf248d979dd05530ede99deb21698acee"),
        ("config.json", 1_348, "da40c514cc74a5748a2e591b1b95fca4b7e94de05349abe4ea4164a82641de1a"),
        ("generation_config.json", 221, "0e28667f1cb4c7b880b9223b2d87978f88e79ed7ae037de1021f826c18d4ed6f"),
        ("model.safetensors", 4_077_072_784, "29e9117a44c79f81857613601968ff482d8a23c2d6736a1710bba9e5ca4762e5"),
        ("special_tokens_map.json", 488, "bb9f59990034dae326581b9c62471523975417869f78a244b7ae2ce8cbb085eb"),
        ("tokenizer_config.json", 165_815, "53bd8581b601a8ee9caefeb988207de50b3fc0b733295bdf5ad68dec4cc0b07c"),
        ("tokenizer.json", 9_527_287, "b475bbef1b0b2fd57dcb865332b546475bd1ede2deb3bb91bafd0c047a8a530a"),
    ),
)
HYMT2_1_8B_FP8 = _snapshot(
    "hy-mt2-1.8b-fp8", "Hy-MT2-1.8B-FP8", "b3f6f590920726d69a5504293bd4f36d50e5f681",
    (
        ("chat_template.jinja", 654, "11f06996e3fdef5fc75a350af36dc9862e34cbde"),
        ("config.json", 2_003, "4998308bb7e5bf91de76a5ba0ed1475e7002d8f5"),
        ("generation_config.json", 221, "791446b3a90e4fbfe804053cdef60dd8d3f0fd06"),
        ("hf_quant_config.json", 158, "7202762d0f83bd35af58f810e447e3ec2356b837"),
        ("model.safetensors", 2_038_746_952, "4534576a48c99a1e200952fc4eb367489157134b11a698e1703eb313c4aa6485"),
        ("special_tokens_map.json", 488, "ede21e29cb7086f12a84eca01cda0a448e368772"),
        ("tokenizer_config.json", 165_815, "04a620eef4b09f76d35f8a6f4ac331d96f01eee2"),
        ("tokenizer.json", 9_527_574, "ccc1cbafa28c2b264a4db70176bc32ebbf51bac1"),
    ),
    modelscope_repo="Tencent-Hunyuan/Hy-MT2-1.8B-FP8",
    modelscope_revision="52737a44f7a7232deec2b901a29bd0e11b80f790",
    modelscope_entries=(
        ("chat_template.jinja", 654, "b7491ec0e9c869dfce20f2176758099bf248d979dd05530ede99deb21698acee"),
        ("config.json", 2_003, "918388dc27a1360c72e7fc07de6daf4f2e8136bd8d06a04ce006bbedcbe08a2e"),
        ("generation_config.json", 221, "0e28667f1cb4c7b880b9223b2d87978f88e79ed7ae037de1021f826c18d4ed6f"),
        ("hf_quant_config.json", 158, "53ee00e0d886e5d4ff8b67aac0a7a96197ecad61774c04c3263c6d69dd596e7c"),
        ("model.safetensors", 2_038_746_952, "4534576a48c99a1e200952fc4eb367489157134b11a698e1703eb313c4aa6485"),
        ("special_tokens_map.json", 488, "bb9f59990034dae326581b9c62471523975417869f78a244b7ae2ce8cbb085eb"),
        ("tokenizer_config.json", 165_815, "53bd8581b601a8ee9caefeb988207de50b3fc0b733295bdf5ad68dec4cc0b07c"),
        ("tokenizer.json", 9_527_574, "3c4fb9a1848b935921efa9c5fc2ca8e89ba5db36fbaf601893882e5546dae551"),
    ),
)
HYMT2_7B_BF16 = _snapshot(
    "hy-mt2-7b-bf16", "Hy-MT2-7B", "9b0eb4e8f001def3e5ff6469a0ac96fdb39ec223",
    (
        ("chat_template.jinja", 662, "cfa52f550c16e3be14adcf73aa87454840365af2"),
        ("config.json", 1_349, "add1ed0f3602591ef1ebd82ba46dbc6a14f71124"),
        ("generation_config.json", 217, "e2fe0cf737a266cfca1de894b1ee8d49366ebaed"),
        ("model-00001-of-00004.safetensors", 4_949_503_392, "eb51c57590920e9fe28116d26fdf4dd7945951849faabb3788dfafeef0bcfdc0"),
        ("model-00002-of-00004.safetensors", 4_967_588_264, "ecdbc6cab7125d31f19ad540afc235b856bd6691679853b594b33d79e5eb3285"),
        ("model-00003-of-00004.safetensors", 4_925_662_096, "1286f0a1d50f61e397211153d4d188ad67ef77733cf24557cd097d28f3119d97"),
        ("model-00004-of-00004.safetensors", 1_216_368_504, "596bcdd619fddb7e5ef3ad8764b083f214556638c70fd81105cca96700b9fbb6"),
        ("model.safetensors.index.json", 29_790, "fbe985f731947b902d4138937d1135eb3e4eb8f2"),
        ("special_tokens_map.json", 431, "69616c3ce4f112e9b3b7e24bc0b3cfb6e8a85ad0"),
        ("tokenizer_config.json", 37_763, "35aaca5bec41602707a6a10c46faa419ddb2b6ab"),
        ("tokenizer.json", 16_388_221, "4185389a69284fdd3ebf737c6120bbeee36cbed9763151fa5bac5986a39e05d4"),
    ),
    modelscope_repo="Tencent-Hunyuan/Hy-MT2-7B",
    modelscope_revision="e4352246d81541283e5b27590c9ca2833ac6ca06",
    modelscope_entries=(
        ("chat_template.jinja", 662, "788ac16c5d7bfefc28655928ad524c8f378a44cb24d24fb125d6a5859b167677"),
        ("config.json", 1_349, "42ed02c39f281192535511c94be1a86a93cedca5a995ab4ad886cd36955602c0"),
        ("generation_config.json", 217, "56cd0974cae79f49ecaec4a02936bcabed2a4c8d8b6a780bf4a94ccbf344a78b"),
        ("model-00001-of-00004.safetensors", 4_949_503_392, "eb51c57590920e9fe28116d26fdf4dd7945951849faabb3788dfafeef0bcfdc0"),
        ("model-00002-of-00004.safetensors", 4_967_588_264, "ecdbc6cab7125d31f19ad540afc235b856bd6691679853b594b33d79e5eb3285"),
        ("model-00003-of-00004.safetensors", 4_925_662_096, "1286f0a1d50f61e397211153d4d188ad67ef77733cf24557cd097d28f3119d97"),
        ("model-00004-of-00004.safetensors", 1_216_368_504, "596bcdd619fddb7e5ef3ad8764b083f214556638c70fd81105cca96700b9fbb6"),
        ("model.safetensors.index.json", 29_790, "f2b678f7a99a0b9471252cebed0a60dfb570bf71a6f4d6c478b7553471ac29c8"),
        ("special_tokens_map.json", 431, "c6571f2ee67c36fa93d7f688ee6fd43f5b84784e895f3e6a4eb8c2657379758e"),
        ("tokenizer_config.json", 37_763, "1fffdb809549222938f4a732645dd984c7c0b2973d592c2d01e05425274317da"),
        ("tokenizer.json", 16_388_221, "4185389a69284fdd3ebf737c6120bbeee36cbed9763151fa5bac5986a39e05d4"),
    ),
)
HYMT2_7B_FP8 = _snapshot(
    "hy-mt2-7b-fp8", "Hy-MT2-7B-FP8", "883d09eb21d9be92058556cd0a4016d8a648c7db",
    (
        ("chat_template.jinja", 662, "cfa52f550c16e3be14adcf73aa87454840365af2"),
        ("config.json", 2_004, "0b585e94c179bf49ee34a5cc903f6a88104f8c8e"),
        ("generation_config.json", 217, "e2fe0cf737a266cfca1de894b1ee8d49366ebaed"),
        ("hf_quant_config.json", 158, "7202762d0f83bd35af58f810e447e3ec2356b837"),
        ("model-00001-of-00002.safetensors", 4_997_139_976, "8c9af976e108b1266d84c2b4b3a4ccf3bd3180e58a510b2061effcef5971b913"),
        ("model-00002-of-00002.safetensors", 3_032_764_328, "edd1ee48b180966a55b5ec86db1b16b31590ee4b3c2588ef3e51a9732c104ef8"),
        ("model.safetensors.index.json", 68_535, "29cab40f7f3c881af60f5e3f22156f86403c1ce6"),
        ("special_tokens_map.json", 431, "69616c3ce4f112e9b3b7e24bc0b3cfb6e8a85ad0"),
        ("tokenizer_config.json", 37_763, "35aaca5bec41602707a6a10c46faa419ddb2b6ab"),
        ("tokenizer.json", 16_388_495, "a07abfc4611977f262d1789910d53ee76af28620f285af80cc4051a8db09b509"),
    ),
    modelscope_repo="Tencent-Hunyuan/Hy-MT2-7B-FP8",
    modelscope_revision="2fd3d902b49508fb8e7d3b9123156922f8b6cefe",
    modelscope_entries=(
        ("chat_template.jinja", 662, "788ac16c5d7bfefc28655928ad524c8f378a44cb24d24fb125d6a5859b167677"),
        ("config.json", 2_004, "d8157d51a5ddb0d7d81b36d9704320f2dff07726dd7ef0c927c967bb28913f59"),
        ("generation_config.json", 217, "56cd0974cae79f49ecaec4a02936bcabed2a4c8d8b6a780bf4a94ccbf344a78b"),
        ("hf_quant_config.json", 158, "53ee00e0d886e5d4ff8b67aac0a7a96197ecad61774c04c3263c6d69dd596e7c"),
        ("model-00001-of-00002.safetensors", 4_997_139_976, "8c9af976e108b1266d84c2b4b3a4ccf3bd3180e58a510b2061effcef5971b913"),
        ("model-00002-of-00002.safetensors", 3_032_764_328, "edd1ee48b180966a55b5ec86db1b16b31590ee4b3c2588ef3e51a9732c104ef8"),
        ("model.safetensors.index.json", 68_535, "9197bc9890101ed8c637840563c3da66c5bd9d90a6b8a52e3f1c604839716632"),
        ("special_tokens_map.json", 431, "c6571f2ee67c36fa93d7f688ee6fd43f5b84784e895f3e6a4eb8c2657379758e"),
        ("tokenizer_config.json", 37_763, "1fffdb809549222938f4a732645dd984c7c0b2973d592c2d01e05425274317da"),
        ("tokenizer.json", 16_388_495, "a07abfc4611977f262d1789910d53ee76af28620f285af80cc4051a8db09b509"),
    ),
)


def _shards(raw: str) -> tuple[tuple[str, int, str], ...]:
    rows = [line.split() for line in raw.splitlines() if line.strip()]
    return tuple(
        (f"model-{index:05d}-of-00051.safetensors", int(size), digest)
        for index, (size, digest) in enumerate(rows)
    )


_HYMT2_30B_BF16_SHARDS = _shards("""
1208006264 793bf864a477891623566cee895f0127352a1429a1b9de53e5f15729abd24da7
1208006264 9dc3d6079429a49b60666ca2a154e30efc9ea07a513d6e37bc004dd7bb2934a5
1208006648 c83e7907b71d0674a3bb45b65b9d972efe5a5d6005bcbe615905cd110b991787
1208006648 a1bae45d3b62a63dc068f3133ec5beb3c9913e6dee5660d97796f9cfac43c7f0
1208006648 363978d8b203b4070bc1d3fe9aeda910898c667982cb79a06a13e140cd5c4c73
1208006648 ace002c376432bd6d3bcec5b1844b8318397c5846d7c7e04d28b9edf0eb28498
1022335384 b0e97f7f688e3e4ab08b7efba38d76116ef7704ad427de874fdab18130813a0f
1208006264 1f31994e207c38967e0799a5e392054ab17f43632780c9e4621dff67b002eb5e
1208006648 c5abdbbc0eceb990ec404484a2c649952089abfc6a8d0e17b562dd66b2db99a7
1208006648 3f3829f1cf8b844bc79ccfff1cce305cfd0006c1d9f830ecdc90a857d5c0a224
1208006648 01048840c438b209dd0e469efcb1ad0b85b33e89a82cec68361a92d0f2ceee49
1208006648 f748b17cd7fc520bcb857c440dc88edcbd73c326abca3816c1ce65d68132ad31
1208006648 fc9aa360c12c6877a228a5616672f581144f65fbd602f8ef3bebe2654b7cf8d5
197135040 57da846a4836ce88c524db035921b77587d283a7183dfde30d0a428ed8ad044b
1208006264 9689b63963b0f586d907735aeb4f9ca412bf6a7619fdaf34c7ee0766cd09b789
1208006648 f6599b3d7cd033b0c92531cecd0860303df9f664bf3888883469558d9d69eb26
1208006648 067902b68230b5ac941ad68aa84366a4d3f2a1b537a23744b89a1f0509631397
1208006648 fbaf386189ed02223e0de84f4ec43f78b3cc6095ffcdc14dcdb1bd559cf62718
1208006648 a71fe5562184290e89a1deabf0618621de788feb6ddc68ab1373960b9e54ee23
1208006648 58c804ba58acfad14e166cb3b9c19c418ee0ccc512b1f4bf36da1d8e5506fbfe
1208006264 9684324fa3f4fbbfa5368ead1b61018d8ce9954ec05c389c29f75cac76d34e9b
1208006648 46bb25f496f168fc37aaf8c312d1bb8697a6e5aa23716c4808db1c8e6a540be0
1208006648 9c51289c6c8ed4042204bbac67e8fb7bd4133fcb2e67b29ffa2c001ef9f87c6a
1208006648 dc6dabec7c5b801c074cf259adf524f9b352876048fac968b74914dffede51d9
1208006648 36c957c0611716bbbb050bfb303d59b11b2e47f2aaa10c8877d11797f271c57b
1208006648 44c31661f31fbd56fd3decbaadf75e19fa44c45c95540a5f1d9a0819b65c7d26
1208006264 89f78fba418967a7cb520ac42d92706cfe8f31d4da5ad9e589ad68f959868506
1208006648 ff2984fa0532c42c6f6998a4481019a9cf604e1526403f4944eb90ccf2edf60e
1208006648 949bb1abd62f0c60a291b8844eb6fa388b27649da6a8d2b15ed06972b5232b31
1208006648 c6e507472e75af43e2a1cdf308216b4b652600dd65c819839ee6e22c03578691
1208006648 f1117e0aff6be158b9b17f7e84bff38c1bb0f909441700e30f28abbbbe5cde89
1208006648 4b78b046f61b4a877a180aaf1db442a2ba250f77eaa1a615a103355c7bafe1f4
1208006264 74c124ae60be41cd82f2bb238d64fb436bb599b145c904d32c62b82cacd2315d
1208006648 f40965ad05fde8116c37bdadb2005a778e797b696858391aceac027fc69fc369
1208006648 006850bd2c92a7522a2e990e4cff9e8d899a202cdce0ce1ac5de234c2b9ca4ae
1208006648 bdb5ac8c7f2a12ec4857949aad6c30c778c45788de62fceb937f53135d19c1d3
1208006648 ab1be4691361c8b5d047746df645f7a602365d0fec1159d8792d56cec760cf70
1208006648 7ce09cf8bb8dc43d188a5aadae26f45ba8d8f6c28d6c8bbc1ee49ba331ed442f
1208006264 daceff3b9015d1e8f60a11f67b523e4723f28256c20c3b081b377daca79f5e4a
1208006648 7bc2f3b59fcc65f297cfa5f4e532a6f60923d5ccd65e1cfd74487e3aa47e2f29
1208006648 4155e48a4dbc31764d58769bd175ed782808a62342e8985005bb96cd190ebbfa
1208006648 a25103d246664f67e4b684131196983e45c0fadccd689e605b2e7967802d2a85
1208006648 7634740a920474fd41eeea5f172070109dcfd54ba56e96c32be7cd71fa43a658
1208006648 704a4eb87ed88aa8a4202fff023a95fecc65c4b6ac8d5bfd3f68b9e904883c13
1208006264 80ffd3747d16b0eac9e1bdbe1bb04d57673dd09efc0e667c030158b4381af6f5
1208006648 c550af73fb8c708ee20076f524e0e5ad4e7f325b30b242d775dce570b7600027
1208006648 2912a04d06d2c365a033fb22e9af8a895fa9d95172622ec3edaafa0db7a4b7fc
1208006648 cff4353e83b0bc2e4393b45dbe47ca491bc3356f1e61b8005b5f8445eba13ffb
1208006648 75e2762c1eefb0c3280d5fc63c89ef1dbf136005b1ef6ffe3755b9ec6de8d0ed
1072708800 7663117d2f33ae8956bb4cbfbf4bf5df2875109adc8f462ec8c7454b3d29d640
1063256608 cb7b37c7b79a80968b05da100353f23fef67b71d82c440e201b07199cd8d91d1
""")

_HYMT2_30B_FP8_SHARDS = _shards("""
604113656 edd840a2677533e53bf0ba372417c76135916b87e46cf997ace0cecffd38c0ed
604113656 b43c41872fd0bc7af6e8c05569632595cea586600aab544005579360fd04aaf9
604114808 69105d2982bba2906d9334441969ef43876e0e9d28103ef73341b3f08c0b1c78
604114808 7ac86c3928f3920efa705f3e835380bbc2a4b5ad698a0e4ade75524372443ca5
604114808 81e51f3ce60e546c55c520782575f134c74a8527d63566337d5ddafac9d92a74
604114808 1a3ce3e283c70a950ce8e1dfab8713831f5992997076c83f982a6db28d4c8737
523776944 5464276cef030112109ee13e9c2777a357aa8e7401c015870d691892079a7234
604113656 e2ce57579a523f9af96638d9fda1d1931dff4e08fdd091dabc9f563abd11d9cc
604114808 271d1c06e72af478b41f56212346b2a0bc0189e6c0bffba6032b76b547db5318
604114808 ece8c48af1288e2ac2abb4fbdd802cbc04d13837b3f9a420636909fb45904e45
604114808 170ea95c16d0a2cc78a209dbb2cf1b8e774ab35a5326f39dbcc7bd02a08d866f
604114808 ef3369e489043d5628f8617bc61e01b9bbf7ec94fd3e6ed229583827c9ed1aae
604114808 093ea611e894686c56d20e980c19779b0d1c3841de9cad5bf17d2dbd9d8bcc16
98573904 0ec1584d534aacfdc277258c302a299754bc04d20069d2a2278b24eff2d91bb6
604113656 6d5dd025ad59d1ea15bbf768fb896f100b3ffabd36eef82624aa9dd48b5ef197
604114808 ae6e124b4af09df2944a0999c1f43cf8b121e4e1299425ddf198f33fc103f54e
604114808 f294266d9785fe3bd3d14f51d9bad4e602b6f5055c4b39e6d854d848cbeb01a6
604114808 648c8d0e34dd25939ec61f3b43dbbd1c295e1e14cf76c3d3dfb169f4e6771b06
604114808 b132b4796bfd8fb2ec1ef0fa8ae894e409ec3b27b530156edc61fa3296b19b4d
604114808 7ca4edb5144408572b2d2f418eacefc819f4ebacd2e4d980434ed33c1378bd32
604113656 b77842886004c9e40045783aca217c5c3dd58e37890fa70c9338e4e86c2d2b6a
604114808 d4d66132b81d0f5aaf45ecc499bec30140e5b29afdb683aa2cf9bfce6fc9d4c9
604114808 14c9ae857e4687c993f0f1125966aa189cd1627863977c7d914b6db604e0b95b
604114808 f7cb10aa3f69e05e51e2fbab4a9ac7df4720d21b1e10c4e856c4b28cc0e20bea
604114808 a1bbb3caea034f982fa1d72c10145c58644409d6f4773b6f9e03399025575591
604114808 b65b097541a3636998018dad2f8d29bc0a5dd3f468cd7f5fd4f47a07dce3989c
604113656 e077a9687ba710a15029c24a5e32874738b8a859a98dcacad1ac9fc01cd69496
604114808 6806f5939196512337df1d3e0b51d34466ffb9ad67861903bf112e460efbcf28
604114808 ea10691b1ec7342a869d633ffb2db272b2d23cc87368537edcfd52860df2674a
604114808 531daba89de644e0fb8fadf69ff1dc55a9153304e452977b35b312718eab5393
604114808 a439f71a36d717d7858d967ebe656d7a7a37a4ca9e0ed1e49bb5b080879c88ed
604114808 49956c3832c79c716c431223fcffa38c49540e584226a2a441df524c3312c8b0
604113656 4892c81c82da954fc3c1b05551de5f09215070db9598a681b0b1907c096ee95f
604114808 76bb632f65e210eef8d1ba83a914ceb5228c15751335e92adaf9d77677ed4cdc
604114808 7c47b4a33aac476f0aa433ef3fd6dfbb3e7974d8a699b3805aa2fa2ea9d3694e
604114808 9d90b2b54b2bd178f670358f866d785779ad6ddf8de918aa80f20cc3dfb41354
604114808 c23bfff53d4bdbe302d3d00f846e5a2bcdddce98f51d482ae04760407e28a9f1
604114808 9b9b4d4c3b08dc42b29d335697cdb736647a32df2a0a16c547425ed767f7bf3e
604113656 cab248628ff03cf78b73b7b630a5f2d650fbe9c85c63dcd28c6f1b91b0e44e1d
604114808 df4088f7e50faf1247867aeb66199db1ff9e003ef6159d383c2852b7b8cb38f6
604114808 9a4c17c158f0645b93ef55b99e787a82dca9b4b91dacbc9187590a6038c6c38f
604114808 8bd33d479e723fcddb57d1bf012686c7c78cfb5e40439a1d62d6816480ac6c11
604114808 a68bad3bfbc042122b4caf3b68a2ce99e69aa26f95dfc98f90e99e30b0d668cf
604114808 7a57132403d37633d0a37573eb2018ee293159c38dfdc0e134f12c7e5b2c8807
604113656 ac5b009c58e8a98bc8f1f679449e71daf4e913f178a51b32728f51265ff32897
604114808 d8080e17cc611bcb29c034965fe814667f82888beafe53b977c913a03594930c
604114808 b3dc69c3a7899194572d97f2b1182fb42ff13044da2876e6079a0636ef361d74
604114808 777f17e137cf28ea58973f1d1c1bf75ec11a00a5b01cbf58ff0afab1cec8c658
604114808 db07e497cbccb172a6f2b5c165c589ed921591cf794133447ba0f3ea43d4754e
536390672 a85fa3212d7f223ab07e98ba44b6700b236b4f0ed49eace2062107c474b42192
1026557048 768e56c47f630dc1dd548be17bb9a1dcebf2c28d3dc45424b4cfadc9bb659c7b
""")

HYMT2_30B_A3B_BF16 = _snapshot(
    "hy-mt2-30b-a3b-bf16", "Hy-MT2-30B-A3B", "d3ead4dba61c09aac60a261a96ad1df3e705febb",
    (
        ("chat_template.jinja", 11_259, "1c1513353e96166d29c6e7f6a838854d54290bd2"),
        ("config.json", 1_127, "95ff3177e34ccdb944dacd3cdf565d54a005a98a"),
        *_HYMT2_30B_BF16_SHARDS,
        ("model.safetensors.index.json", 1_607_405, "2e0093228866eb9e7f93e007ddc2e87158c47ed0"),
        ("special_tokens_map.json", 468, "176dcddc7d68feaa7936f12638172209fd729929"),
        ("tokenizer_config.json", 165_617, "6d23e58718f8d36426f44de2ff11bdba27ca5b46"),
        ("tokenizer.json", 9_527_108, "eabe51e7b9be3ff26b2ff354ad04c946e4f0fa69"),
    ),
    modelscope_repo="Tencent-Hunyuan/Hy-MT2-30B-A3B",
    modelscope_revision="029949401901ef0820e41cf5f11b5a692ed98fef",
    # The weight shards are byte-identical; ModelScope's Git-managed files use its own SHA-256.
    modelscope_entries=(
        ("chat_template.jinja", 11_259, "53e11a67caa40e918de4930d836829024973da39b357cec4f4bf5aa2da96717f"),
        ("config.json", 1_127, "a89b1e461fffb2e9a93138e2ada37f98b7fba77fe2159f73ffd8419dc5a5d3ff"),
        *_HYMT2_30B_BF16_SHARDS,
        ("model.safetensors.index.json", 1_607_405, "c1ec317762cef521f07236d5b81ee02a01c9dd728571e5f9480cc29d3ac63e29"),
        ("special_tokens_map.json", 468, "687791a9ade35069d6ffdd61eb1863839baf1e5ce235d5d48ff61b40dcb72f1a"),
        ("tokenizer_config.json", 165_617, "3b5adc69f617f4999e636a53f0024aaded19d0b1830d2c8b4ac43b7af044fd7f"),
        ("tokenizer.json", 9_527_108, "ad96ef9f641b79bb63807bea87cecf1dd0534325b463dad44cccbb3d0c571db7"),
    ),
)
HYMT2_30B_A3B_FP8 = _snapshot(
    "hy-mt2-30b-a3b-fp8", "Hy-MT2-30B-A3B-FP8", "b69671c83c2137c6982209715030df82f0093ee1",
    (
        ("chat_template.jinja", 11_259, "1c1513353e96166d29c6e7f6a838854d54290bd2"),
        ("config.json", 1_938, "f3299b35eaace972f2f5f8e1d5fbd77187e67a4f"),
        ("kv_cache_scales.safetensors", 9_440, "62e1c683f88d65c3a7434f07505ba39e2f1e5f9de4c9447d12e60973eaffd739"),
        *_HYMT2_30B_FP8_SHARDS,
        ("model.safetensors.index.json", 5_208_292, "84883900c1f280677183cc5b1fcf0f91a030f682"),
        ("special_tokens_map.json", 468, "176dcddc7d68feaa7936f12638172209fd729929"),
        ("tokenizer_config.json", 165_617, "6d23e58718f8d36426f44de2ff11bdba27ca5b46"),
        ("tokenizer.json", 9_527_108, "eabe51e7b9be3ff26b2ff354ad04c946e4f0fa69"),
    ),
    modelscope_repo="Tencent-Hunyuan/Hy-MT2-30B-A3B-FP8",
    modelscope_revision="edc237b796e010d009257083b67ea4119aa01c15",
    modelscope_entries=(
        ("chat_template.jinja", 11_259, "53e11a67caa40e918de4930d836829024973da39b357cec4f4bf5aa2da96717f"),
        ("config.json", 1_938, "b6a6fc8c0cfe4037d7367e7e04f4f6e55b913626c5f0948dc4c493c22a46d730"),
        ("kv_cache_scales.safetensors", 9_440, "62e1c683f88d65c3a7434f07505ba39e2f1e5f9de4c9447d12e60973eaffd739"),
        *_HYMT2_30B_FP8_SHARDS,
        ("model.safetensors.index.json", 5_208_292, "05001abdb3a7b519d4f88dd4e83e7d7332012346ef57fb5df805d419c9e65ed5"),
        ("special_tokens_map.json", 468, "687791a9ade35069d6ffdd61eb1863839baf1e5ce235d5d48ff61b40dcb72f1a"),
        ("tokenizer_config.json", 165_617, "3b5adc69f617f4999e636a53f0024aaded19d0b1830d2c8b4ac43b7af044fd7f"),
        ("tokenizer.json", 9_527_108, "ad96ef9f641b79bb63807bea87cecf1dd0534325b463dad44cccbb3d0c571db7"),
    ),
)


def _gguf(
    model_id: str, repo_name: str, revision: str, filename: str, size: int, digest: str,
    *, modelscope_repo: str, modelscope_revision: str, modelscope_digest: str,
) -> ModelSpec:
    return ModelSpec(
        model_id=model_id, directory=model_id, repo=f"tencent/{repo_name}", revision=revision,
        files=(FileEntry(filename, size, digest),),
        modelscope_repo=modelscope_repo, modelscope_revision=modelscope_revision,
        modelscope_files=(FileEntry(filename, size, modelscope_digest),),
    )


HYMT2_1_8B_Q6_K = _gguf(
    "hy-mt2-1.8b-q6-k", "Hy-MT2-1.8B-GGUF", "a0c709d9fac510f2c807aa3af52872340dc37a4a",
    "Hy-MT2-1.8B-Q6_K.gguf", 1_474_785_120,
    "d98fe604dec1f28f58f80d7d560f7177e584d3b8e5835862687660e5ff97cb40",
    modelscope_repo="Tencent-Hunyuan/Hy-MT2-1.8B-GGUF",
    modelscope_revision="e97e6af0ec0950385644d7c0a8e5c899071f722b",
    modelscope_digest="d98fe604dec1f28f58f80d7d560f7177e584d3b8e5835862687660e5ff97cb40",
)
HYMT2_1_8B_Q8_0 = _gguf(
    "hy-mt2-1.8b-q8-0", "Hy-MT2-1.8B-GGUF", "a0c709d9fac510f2c807aa3af52872340dc37a4a",
    "Hy-MT2-1.8B-Q8_0.gguf", 1_908_528_192,
    "5c3fe0b1408a5ceb0143184ef247b11b579c525f4b02b060e6c851bb76fef1a4",
    modelscope_repo="Tencent-Hunyuan/Hy-MT2-1.8B-GGUF",
    modelscope_revision="e97e6af0ec0950385644d7c0a8e5c899071f722b",
    modelscope_digest="5c3fe0b1408a5ceb0143184ef247b11b579c525f4b02b060e6c851bb76fef1a4",
)
HYMT2_7B_Q6_K = _gguf(
    "hy-mt2-7b-q6-k", "Hy-MT2-7B-GGUF", "ab8472660ac61fac25f1af43fac2599d52a8a775",
    "HY-MT2-7B-Q6_K.gguf", 6_164_482_720,
    "88ef0aba59952a4cfe4be36cb5baf797dbb370bc60e9dcbd7297036021e52831",
    modelscope_repo="Tencent-Hunyuan/Hy-MT2-7B-GGUF",
    modelscope_revision="47b1dd35c1f984e23ec7b3c72e5d01620dce8f40",
    modelscope_digest="88ef0aba59952a4cfe4be36cb5baf797dbb370bc60e9dcbd7297036021e52831",
)
HYMT2_7B_Q8_0 = _gguf(
    "hy-mt2-7b-q8-0", "Hy-MT2-7B-GGUF", "ab8472660ac61fac25f1af43fac2599d52a8a775",
    "HY-MT2-7B-Q8_0.gguf", 7_981_928_896,
    "58b3ad55dd6f6fa08c695cddc34fb5f8f708a844f78ae10508071914b0ed67c0",
    modelscope_repo="Tencent-Hunyuan/Hy-MT2-7B-GGUF",
    modelscope_revision="47b1dd35c1f984e23ec7b3c72e5d01620dce8f40",
    modelscope_digest="58b3ad55dd6f6fa08c695cddc34fb5f8f708a844f78ae10508071914b0ed67c0",
)
HYMT2_30B_A3B_Q4_K_M = _gguf(
    "hy-mt2-30b-a3b-q4-k-m", "Hy-MT2-30B-A3B-GGUF", "fd3dcbb6b31e9e03923ef4f9f42500f74c3851c3",
    "Hy-MT2-30B-A3B-Q4_K_M.gguf", 18_236_702_880,
    "bb44b11bb0f7cd3d1321645b41e911cd3de2e473731227fc6bf37aa18b543f88",
    modelscope_repo="AngelSlim/Hy-MT2-30B-A3B-GGUF",
    modelscope_revision="f791d3e16ee33532eebb72b844039a0439f38578",
    modelscope_digest="bb44b11bb0f7cd3d1321645b41e911cd3de2e473731227fc6bf37aa18b543f88",
)
HYMT2_30B_A3B_Q8_0 = _gguf(
    "hy-mt2-30b-a3b-q8-0", "Hy-MT2-30B-A3B-GGUF", "fd3dcbb6b31e9e03923ef4f9f42500f74c3851c3",
    "Hy-MT2-30B-A3B-Q8_0.gguf", 31_985_729_376,
    "d4e74d3b9479db5a7e2e4728879e15554b385e9549b411cc8b0ad03b2970ce98",
    modelscope_repo="AngelSlim/Hy-MT2-30B-A3B-GGUF",
    modelscope_revision="f791d3e16ee33532eebb72b844039a0439f38578",
    modelscope_digest="d4e74d3b9479db5a7e2e4728879e15554b385e9549b411cc8b0ad03b2970ce98",
)

HYMT2_TRANSFORMERS_SPECS = (
    HYMT2_1_8B_BF16, HYMT2_1_8B_FP8,
    HYMT2_7B_BF16, HYMT2_7B_FP8,
    HYMT2_30B_A3B_BF16, HYMT2_30B_A3B_FP8,
)
HYMT2_ADDITIONAL_GGUF_SPECS = (
    HYMT2_1_8B_Q6_K, HYMT2_1_8B_Q8_0,
    HYMT2_7B_Q6_K, HYMT2_7B_Q8_0,
    HYMT2_30B_A3B_Q4_K_M, HYMT2_30B_A3B_Q8_0,
)
HYMT2_ADDITIONAL_SPECS = HYMT2_TRANSFORMERS_SPECS + HYMT2_ADDITIONAL_GGUF_SPECS

HYMT2_ADDITIONAL_NAMES = {
    "hy-mt2-1.8b-bf16": "Hy-MT2 1.8B BF16",
    "hy-mt2-1.8b-fp8": "Hy-MT2 1.8B FP8",
    "hy-mt2-7b-bf16": "Hy-MT2 7B BF16",
    "hy-mt2-7b-fp8": "Hy-MT2 7B FP8",
    "hy-mt2-30b-a3b-bf16": "Hy-MT2 30B-A3B BF16",
    "hy-mt2-30b-a3b-fp8": "Hy-MT2 30B-A3B FP8",
    "hy-mt2-1.8b-q6-k": "Hy-MT2 1.8B Q6_K",
    "hy-mt2-1.8b-q8-0": "Hy-MT2 1.8B Q8_0",
    "hy-mt2-7b-q6-k": "Hy-MT2 7B Q6_K",
    "hy-mt2-7b-q8-0": "Hy-MT2 7B Q8_0",
    "hy-mt2-30b-a3b-q4-k-m": "Hy-MT2 30B-A3B Q4_K_M",
    "hy-mt2-30b-a3b-q8-0": "Hy-MT2 30B-A3B Q8_0",
}
