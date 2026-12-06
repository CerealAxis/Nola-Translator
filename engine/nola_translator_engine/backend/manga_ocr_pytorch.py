"""PyTorch manga-ocr recognizer for complete Japanese comic paragraphs."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
import re
from typing import Any

from ..optional_components import opencv
from .screen_ocr import MangaOcr
from ..compute import release_device_cache, resolve_dtype


_HALF_WIDTH_ASCII = str.maketrans(
    {chr(code): chr(code + 0xFEE0) for code in range(0x21, 0x7F)}
)


def post_process_manga_text(text: str) -> str:
    text = "".join(text.split()).replace("…", "...")
    text = re.sub(r"[・.]{2,}", lambda match: "." * len(match.group(0)), text)
    return text.translate(_HALF_WIDTH_ASCII)


@dataclass(slots=True)
class _TorchMangaBundle:
    model: Any
    processor: Any
    tokenizer: Any


class MangaOcrPyTorch(MangaOcr):
    """Use the safetensors manga-ocr checkpoint through Transformers."""

    def __init__(self, model_root, spec, *, device: str = "auto", precision: str = "auto"):
        super().__init__(model_root, spec)
        self._requested_device = device
        self.device = device
        self.precision = precision

    async def load(self):
        if (
            self._closed
            or self._lock.locked()
            or self._inference_gate.active(self.spec.model_id)
            or self._install
            and not self._install.done()
        ):
            raise ValueError("resourceBusy")
        async with self._lock:
            def weights():
                import torch
                from transformers import (
                    BertTokenizer,
                    GenerationMixin,
                    ViTImageProcessor,
                    VisionEncoderDecoderModel,
                )

                from ..translation.transformers_causal import load_verified_model

                class MangaOcrModel(VisionEncoderDecoderModel, GenerationMixin):
                    pass

                directory = self._verify()
                self.device = self._automatic_torch_device(directory) if self._requested_device == "auto" else self._requested_device
                processor = ViTImageProcessor.from_pretrained(
                    str(directory), local_files_only=True
                )
                # Generation only decodes IDs, so the base WordPiece tokenizer avoids
                # pulling a MeCab dictionary that is never used for OCR inference.
                tokenizer = BertTokenizer.from_pretrained(
                    str(directory), local_files_only=True, do_lower_case=False
                )
                model = load_verified_model(
                    MangaOcrModel,
                    directory,
                    torch_dtype=resolve_dtype(self.device, self.precision),
                ).to(self.device).eval()
                self._sessions["torch-model"] = _TorchMangaBundle(
                    model=model, processor=processor, tokenizer=tokenizer
                )

            task = asyncio.create_task(asyncio.to_thread(weights))
            try:
                await asyncio.shield(task)
                self._loaded = True
            except BaseException:
                try:
                    await task
                finally:
                    self._loaded = False
                    self._sessions.clear()
                    release_device_cache(self.device)
                raise
        return await asyncio.to_thread(self.status)

    def _paragraph(self, image, quads):
        cv2 = opencv()
        import numpy as np
        from PIL import Image
        import torch

        points = np.asarray([point for quad in quads for point in quad], dtype=np.float32)
        left, top = np.maximum(0, np.floor(points.min(axis=0))).astype(int)
        right, bottom = np.minimum(
            [image.shape[1], image.shape[0]], np.ceil(points.max(axis=0))
        ).astype(int)
        if right <= left or bottom <= top:
            return [("", 0.0)]
        crop_pixels = image[top:bottom, left:right].copy()
        polygon = np.zeros(crop_pixels.shape[:2], np.uint8)
        for quad in quads:
            cv2.fillConvexPoly(
                polygon,
                np.rint(np.asarray(quad) - [left, top]).astype(np.int32),
                255,
            )
        crop_pixels[polygon == 0] = 255
        crop = Image.fromarray(cv2.cvtColor(crop_pixels, cv2.COLOR_BGR2RGB))
        crop = crop.convert("L").convert("RGB")

        bundle = self._sessions.get("torch-model")
        if bundle is None:
            raise ValueError("modelNotLoaded")
        pixels = bundle.processor(crop, return_tensors="pt").pixel_values.to(
            device=self.device, dtype=resolve_dtype(self.device, self.precision)
        )
        with torch.inference_mode():
            output = bundle.model.generate(pixels, max_length=300)[0].cpu()
        text = bundle.tokenizer.decode(output, skip_special_tokens=True)
        return [(post_process_manga_text(text), 1.0)]

    async def release(self) -> dict:
        result = await super().release()
        release_device_cache(self.device)
        return result
