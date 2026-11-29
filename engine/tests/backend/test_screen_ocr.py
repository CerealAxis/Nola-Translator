"""Screen OCR contracts, real image operators, bounded scheduling and resource lifecycle."""

import asyncio
import base64
from dataclasses import replace
from hashlib import sha256
from types import SimpleNamespace
import threading

import numpy as np
import pytest

from nola_translator_engine.backend import screen_ocr
from nola_translator_engine.models.manager import FileEntry, ModelManager
from nola_translator_engine.models.ocr_catalog import PP_OCRV5_MOBILE


@pytest.fixture
def tiny_spec(monkeypatch):
    files = tuple(FileEntry(entry.path, 5, sha256(b"model").hexdigest()) for entry in PP_OCRV5_MOBILE.files)
    spec = replace(PP_OCRV5_MOBILE, files=files, modelscope_files=files)
    monkeypatch.setattr(screen_ocr, "PP_OCRV5_MOBILE", spec)
    return spec


def install_files(root, spec):
    directory = root / spec.directory
    for entry in spec.files:
        target = directory / entry.path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"model")
    return directory


def image_url():
    import cv2

    image = np.full((64, 128, 3), 255, dtype=np.uint8)
    cv2.putText(image, "AB", (15, 40), cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 0, 0), 2)
    success, encoded = cv2.imencode(".png", image)
    assert success
    return "data:image/png;base64," + base64.b64encode(encoded).decode()


async def test_real_preprocessing_detection_crop_and_ctc_without_model_download(tmp_path, tiny_spec, monkeypatch):
    install_files(tmp_path, tiny_spec)
    service = screen_ocr.ScreenOcr(tmp_path)
    created = []

    class Session:
        def __init__(self, path):
            self.detector = "_det_" in str(path)
            created.append(str(path))

        def get_inputs(self):
            return [SimpleNamespace(name="image", shape=[None, 3, 48, None])]

        def get_providers(self):
            return ["CPUExecutionProvider"]

        def get_modelmeta(self):
            return SimpleNamespace(custom_metadata_map={"character": "A\nB"})

        def run(self, names, inputs):
            assert inputs["image"].dtype == np.float32
            if self.detector:
                result = np.zeros((1, 1, 64, 128), dtype=np.float32)
                result[:, :, 15:45, 12:90] = 0.95
                return [result]
            return [np.eye(4, dtype=np.float32)[[1, 1, 0, 2, 2]][None]]

    import onnxruntime

    monkeypatch.setattr(onnxruntime, "InferenceSession", lambda path, *args, **kwargs: Session(path))
    request = screen_ocr.OcrRequest(image=image_url(), language="ja")
    await service.load()
    result = await service.infer(request)
    assert result["width"] == 128 and result["height"] == 64
    assert result["blocks"][0]["text"] == "AB"
    assert result["blocks"][0]["confidence"] == 1
    await service.infer(request)
    assert len(created) == 3
    await service.infer(request.model_copy(update={"language": "ko"}))
    assert len(created) == 3
    assert any("korean" in path for path in created)
    with pytest.raises(ValueError, match="resourceBusy"):
        await service.remove()
    with pytest.raises(ValueError, match="resourceBusy"):
        await service.install()
    await service.release()
    assert not service._sessions
    with pytest.raises(ValueError, match="modelNotLoaded"):
        await service.infer(request)


async def test_install_uses_existing_verified_atomic_manager_and_cancel(tmp_path, tiny_spec):
    started = threading.Event()
    finish = threading.Event()

    def fetch(url, path, progress):
        assert "modelscope.cn" in url and tiny_spec.revision in url
        started.set()
        assert finish.wait(3)
        progress(1, 5)
        path.write_bytes(b"model")
        progress(5, 5)

    manager = ModelManager(tmp_path, fetcher=fetch)
    service = screen_ocr.ScreenOcr(tmp_path, manager)
    status = await service.install()
    assert status["state"] == "running"
    assert status["resource"]["kind"] == "ocrModel"
    assert await asyncio.to_thread(started.wait, 3)
    cancel = asyncio.create_task(service.cancel_install())
    await asyncio.sleep(0)
    finish.set()
    assert (await cancel)["installed"] is False
    assert not list(tmp_path.glob(".pp-ocrv5-*"))
    await service.install()
    await service._install
    assert service.status()["installed"] is True
    await service.remove()
    assert service.status()["installed"] is False


def test_overlay_blurs_only_the_source_text_quad_and_preserves_foreground_color():
    import cv2

    image = np.full((128, 320, 3), (42, 32, 16), dtype=np.uint8)
    cv2.putText(image, "North Entrance", (20, 66), cv2.FONT_HERSHEY_SIMPLEX,
                0.9, (195, 230, 255), 2, cv2.LINE_AA)
    transform = cv2.getRotationMatrix2D((140, 54), 11, 1)
    source_quad = np.array([[17, 43], [245, 43], [245, 71], [17, 71]], dtype=np.float32)
    tilted = cv2.warpAffine(image, transform, (320, 128), borderMode=cv2.BORDER_REPLICATE)
    block = {"quad": cv2.transform(source_quad[None], transform)[0].tolist()}
    screen_ocr._add_overlay_patches(tilted, [block])
    patch = block["patches"][0]
    pixels = cv2.imdecode(np.frombuffer(base64.b64decode(patch["image"].split(",", 1)[1]), np.uint8),
                         cv2.IMREAD_UNCHANGED)
    x, y = round(patch["x"] * 320), round(patch["y"] * 128)
    h, w = pixels.shape[:2]
    opaque = pixels[:, :, 3] == 255
    assert block["ink"] == "#ffe6c3"
    assert np.count_nonzero(opaque) > 0 and pixels[0, 0, 3] == 0
    assert pixels[:, :, :3][opaque].std() < tilted[y:y + h, x:x + w][opaque].std()
    assert w < 320 and h < 128
