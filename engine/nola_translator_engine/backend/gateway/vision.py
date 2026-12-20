"""Shared model leases for screen captures and the local comic pipeline."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager, contextmanager
from typing import TYPE_CHECKING

from .adapters import Adapter
from .capabilities import GatewayError, ModelCapabilities, ModelKind, Operation
from .definitions import ModelDefinition, ModelInstance, ProviderConfiguration
from .gateway import MatchRequest, ModelGateway
from .lifecycle import Lease

if TYPE_CHECKING:
    from ..screen_ocr import OcrRequest, ScreenOcr


@contextmanager
def _resource_errors():
    # The screen API and comic jobs already map native load errors to user-facing codes.
    try:
        yield
    except GatewayError as error:
        if isinstance(error.__cause__, (ValueError, ImportError)):
            raise error.__cause__
        raise


class VisionAdapter(Adapter):
    adapter_id = "local-vision"
    kinds = frozenset({ModelKind.VISION})
    operations = frozenset({Operation.VISION})

    def __init__(self, gateway: ModelGateway, owner: ScreenOcr):
        self.gateway = gateway
        self.owner = owner
        self._screen: tuple[ModelInstance, Lease] | None = None
        self._lock = asyncio.Lock()
        gateway.adapters.register(self)

    def _register(self, model_id: str) -> ScreenOcr:
        target = self.owner.variant(model_id)
        if self.gateway.registry.get(model_id) is None:
            caps = ModelCapabilities(model_id=model_id, adapter_id=self.adapter_id,
                                     kinds=[ModelKind.VISION], operations=[Operation.VISION])
            self.gateway.registry.register(
                ModelDefinition(model_id, caps.kinds, caps),
                ProviderConfiguration(self.adapter_id, model_id, ModelKind.VISION,
                                      resource_id=model_id, runtime=self.adapter_id),
            )
        return target

    async def load(self, model_id: str) -> ScreenOcr:
        target = self.owner.variant(model_id)
        target._vision = self
        await target.load()
        return target

    @asynccontextmanager
    async def resource(self, model_id: str):
        target = self._register(model_id)
        try:
            await asyncio.wait_for(target.lease.acquire(), timeout=30)
        except TimeoutError as error:
            raise ValueError("resourceBusy") from error
        try:
            with _resource_errors():
                async with self.gateway.vision(model_id) as handle:
                    yield handle
        finally:
            target.lease.release()

    async def _unpin(self):
        if self._screen is not None:
            instance, lease = self._screen
            self._screen = None
            await self.gateway.release(instance, lease)

    async def pin(self, model_id: str):
        target = self._register(model_id)
        async with self._lock:
            if self._screen is None or self._screen[0].definition.model_id != model_id:
                await self._unpin()
                request = MatchRequest(operation=Operation.VISION, model_id=model_id)
                with _resource_errors():
                    instance, lease, _, _ = await self.gateway.acquire(request)
                self._screen = instance, lease
            return await asyncio.to_thread(target.status)

    async def close(self):
        async with self._lock:
            await self._unpin()

    async def release(self, model_id: str):
        async with self._lock:
            if self._screen is not None and self._screen[0].definition.model_id == model_id:
                await self._unpin()
            return await asyncio.to_thread(self.owner.variant(model_id).status)

    async def infer(self, model_id: str, request: OcrRequest):
        if self._screen is None or self._screen[0].definition.model_id != model_id:
            raise ValueError("modelNotLoaded")
        async with self.gateway.vision(model_id, realtime=request.task_mode == "realtime",
                                       concurrency=request.max_concurrency) as handle:
            return await handle.infer(request)
