"""Pinned ONNX translation packages with documented inference recipes."""

from __future__ import annotations

from .manager import FileEntry, ModelSpec


def _file(path: str, size: int, digest: str) -> FileEntry:
    return FileEntry(
        path,
        size,
        digest if len(digest) == 64 else None,
        blob_sha1=digest if len(digest) == 40 else None,
    )


def _spec(
    model_id: str,
    repo: str,
    revision: str,
    files: tuple[tuple[str, int, str], ...],
) -> ModelSpec:
    return ModelSpec(
        model_id=model_id,
        directory=model_id,
        repo=repo,
        revision=revision,
        files=tuple(_file(*entry) for entry in files),
    )


HYMT2_1_8B_ONNX_Q4_K_M = _spec(
    "hy-mt2-1.8b-onnx-q4-k-m",
    "justinchuby/Hy-MT2-1.8B-ONNX",
    "1dce4d01540a1406ef01958d43e7996827769724",
    (
        ("Q4_KQuant_tie/cpu/chat_template.jinja", 654, "11f06996e3fdef5fc75a350af36dc9862e34cbde"),
        ("Q4_KQuant_tie/cpu/genai_config.json", 1_378, "b09cbbae58d0fe4f29eb465ebef4e8cc027f5e63"),
        ("Q4_KQuant_tie/cpu/model.onnx", 539_028, "3419f0be34bd588f43f7660ad36f0bf4adf1e7d164922641eea9eb4784c701c7"),
        ("Q4_KQuant_tie/cpu/model.onnx.data", 1_282_070_592, "498d41f5d6224babcb61856cd5762d9f87a32a2c196937f73c54098f94306933"),
        ("Q4_KQuant_tie/cpu/tokenizer.json", 9_527_287, "bc8fca20a7f6dbb3c6a6d9e814c6efc999ec80fe"),
        ("Q4_KQuant_tie/cpu/tokenizer_config.json", 166_491, "11b6d4f45b9bf48af0d6e8e5c7e8423eb70e9f66"),
    ),
)

MT_ONNX_SPECS = (HYMT2_1_8B_ONNX_Q4_K_M,)
MT_ONNX_NAMES = {
    HYMT2_1_8B_ONNX_Q4_K_M.model_id: "Hy-MT2 1.8B ONNX Q4_K_M",
}
MT_ONNX_ADAPTERS = {
    HYMT2_1_8B_ONNX_Q4_K_M.model_id: "onnx-genai",
}
