"""Haas-ja v1.0 single-utterance inference for the pinned NeMo and OneCompression exports."""
from __future__ import annotations

import json
from pathlib import Path
from threading import RLock

import numpy as np

from ..compute import cpu_threads, release_device_cache
from ..models.manager import ModelManager
from ..models.workspace_catalog import HAAS_ONNX, HAAS_TORCH
from ..translation.onnx_causal import open_onnx_session


def _features(audio, window, filters):
    # NeMo counts only complete hops for per-channel normalization.
    count = len(audio) // 160
    signal = audio.copy()
    signal[1:] -= 0.97 * audio[:-1]
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(signal, 256), 512)[::160]
    spectrum = np.fft.rfft(frames * np.pad(window, 56), axis=-1)
    mel = np.log(filters @ (np.abs(spectrum) ** 2).astype(np.float32).T + 2 ** -24)
    valid = mel[:, :count]
    valid -= valid.mean(axis=1, keepdims=True)
    valid /= valid.std(axis=1, ddof=1, keepdims=True) + 1e-5
    mel[:, count:] = 0
    return np.pad(mel, ((0, 0), (0, -mel.shape[1] % 16)))[None], count


def _text(pieces, ids):
    # SentencePiece reserves IDs 1..256 for individual UTF-8 bytes in this vocabulary.
    raw = b"".join(bytes([i - 1]) if 1 <= i <= 256 else pieces[i].encode() for i in ids)
    return raw.decode("utf-8", errors="replace").replace("▁", " ")


def _decode(model, audio):
    mel, count = _features(audio, model.window, model.filters)
    frames = model.encode(mel, count)
    prediction, state = model.predict(3072, None)
    ids = []
    frame = repeats = 0
    while frame < len(frames):
        logits = model.joint(frames[frame], prediction)
        token = int(logits[:3073].argmax())
        duration = int(logits[3073:].argmax())
        if token != 3072:
            ids.append(token)
            prediction, state = model.predict(token, state)
            repeats += 1
        # TDT can emit multiple tokens per frame. Blanks must always advance.
        if token == 3072 or repeats >= 10:
            duration = max(1, duration)
        if duration:
            frame += duration
            repeats = 0
    return _text(model.pieces, ids).strip()


class _Onnx:
    def __init__(self, root, threads, encoder):
        import onnxruntime as ort

        def session(path, n=1):
            def options():
                opts = ort.SessionOptions()
                opts.intra_op_num_threads = n
                opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
                return opts
            return open_onnx_session(path, requested="cpu", options_factory=options)

        common = root / "common"
        config = json.loads((common / "frontend.json").read_text("utf-8"))
        self.window = np.asarray(config["window"], dtype=np.float32)
        self.filters = np.asarray(config["mel_filter"], dtype=np.float32)
        self.pieces = json.loads((common / "tokens.json").read_text("utf-8"))["pieces"]
        encoder = encoder or next(spec.files[-2].path for spec in HAAS_ONNX if (root / spec.files[-2].path).is_file())
        self.encoder = session(root / encoder, threads)
        self.predictor = session(common / "prediction.onnx")
        self.joiner = session(common / "joint.onnx")

    def encode(self, mel, count):
        frames, lengths = self.encoder.run(None, {"mel": mel, "mel_length": np.array([count], np.int64)})
        return frames[0, :int(lengths[0])]

    def predict(self, token, state):
        if state is None:
            state = np.zeros((2, 1, 5, 64, 64), np.float32), np.zeros((2, 1, 3, 320, 4), np.float32)
        pred, rec, conv = self.predictor.run(None, {
            "token": np.array([token], np.int64), "kda_state": state[0], "conv_state": state[1],
        })
        return pred, (rec, conv)

    def joint(self, frame, pred):
        return self.joiner.run(None, {"enc_frame": frame[None], "pred_proj": pred})[0][0]



class _Torch:
    """Batch-one FastConformer encoder and recurrent Kimi Delta Attention predictor."""

    def __init__(self, root, device, threads):
        import tarfile
        import torch

        weight = HAAS_TORCH.files[0]
        path = root / weight.path
        ModelManager._verify_file(path, weight)
        torch.set_num_threads(threads)
        with tarfile.open(path, "r:") as archive:
            vocab = next(item for item in archive if item.name.endswith("_tokenizer.vocab"))
            with archive.extractfile(vocab) as stream:
                self.pieces = [line.decode().split("\t")[0] for line in stream]
            with archive.extractfile("./model_weights.ckpt") as stream:
                params = torch.load(stream, map_location="cpu", weights_only=True)
        self.filters = params.pop("preprocessor.featurizer.fb")[0].float().numpy()
        self.window = params.pop("preprocessor.featurizer.window").float().numpy()
        self.weights = {}
        # Keep the small recurrent decoder on CPU to avoid a GPU sync per symbol.
        while params:
            key, tensor = params.popitem()
            target = device if key.startswith(("encoder.", "joint.enc.")) else "cpu"
            self.weights[key] = tensor.to(device=target, dtype=torch.float32)

    def _linear(self, x, name):
        from torch.nn.functional import linear
        return linear(x, self.weights[name + ".weight"], self.weights.get(name + ".bias"))

    def _norm(self, x, name):
        from torch.nn.functional import layer_norm
        return layer_norm(x, (x.size(-1),), self.weights[name + ".weight"], self.weights[name + ".bias"])

    def encode(self, mel, count):
        import torch
        from torch.nn import functional as F

        w = self.weights
        device = w["encoder.pre_encode.out.weight"].device
        x = torch.from_numpy(mel[:, :, :count]).transpose(1, 2).unsqueeze(1).to(device)
        for i in (0, 2, 3, 5, 6):
            name = f"encoder.pre_encode.conv.{i}"
            pointwise = i in (3, 6)
            x = F.conv2d(x, w[name + ".weight"], w[name + ".bias"],
                         stride=1 if pointwise else 2, padding=0 if pointwise else 1,
                         groups=256 if i in (2, 5) else 1)
            if pointwise or i == 0:
                x = F.relu(x)
        x = self._linear(x.transpose(1, 2).flatten(2), "encoder.pre_encode.out") * 32
        length = x.size(1)
        t = torch.arange(length - 1, -length, -1, device=device, dtype=torch.float32)
        phase = t[:, None] * 10000 ** (-torch.arange(512, device=device, dtype=torch.float32) / 512)
        positions = torch.stack((phase.sin(), phase.cos()), dim=-1).flatten(1)
        for i in range(24):
            base = f"encoder.layers.{i}."
            x = self._feed_forward(x, base + "feed_forward1", base + "norm_feed_forward1")
            norm = self._norm(x, base + "norm_self_att")
            att = base + "self_attn."
            q, k, v = (self._linear(norm, att + "linear_" + key).view(length, 8, 128).transpose(0, 1)
                       for key in "qkv")
            pos = self._linear(positions, att + "linear_pos").view(-1, 8, 128).transpose(0, 1)
            content = (q + w[att + "pos_bias_u"][:, None]) @ k.transpose(1, 2)
            relative = (q + w[att + "pos_bias_v"][:, None]) @ pos.transpose(1, 2)
            # Shift each row so column j uses the embedding for relative position i - j.
            relative = F.pad(relative, (1, 0)).view(8, -1, length)[:, 1:].reshape_as(relative)
            scores = (content + relative[:, :, :length]) * (128 ** -0.5)
            value = (scores.softmax(-1) @ v).transpose(0, 1).reshape(1, length, 1024)
            x = x + self._linear(value, att + "linear_out")

            conv = base + "conv."
            y = self._norm(x, base + "norm_conv").transpose(1, 2)
            y = F.glu(F.conv1d(y, w[conv + "pointwise_conv1.weight"]), dim=1)
            y = F.conv1d(y, w[conv + "depthwise_conv.weight"], padding=4, groups=1024)
            y = F.batch_norm(y, *(w[conv + "batch_norm." + key]
                                  for key in ("running_mean", "running_var", "weight", "bias")))
            x = x + F.conv1d(F.silu(y), w[conv + "pointwise_conv2.weight"]).transpose(1, 2)
            x = self._feed_forward(x, base + "feed_forward2", base + "norm_feed_forward2")
            x = self._norm(x, base + "norm_out")
        return self._linear(x[0], "joint.enc").cpu()

    def _feed_forward(self, x, name, norm):
        from torch.nn.functional import silu
        hidden = self._linear(self._norm(x, norm), name + ".linear1")
        return x + 0.5 * self._linear(silu(hidden), name + ".linear2")

    def predict(self, token, state):
        import torch
        from torch.nn import functional as F

        w = self.weights
        base = "decoder.prediction.dec_rnn."
        x = w["decoder.prediction.embed.weight"][token]
        if state is None:
            state = [(torch.zeros(5, 64, 64), torch.zeros(3, 320, 4)) for _ in range(2)]
        updated = []
        for i, (memory, history) in enumerate(state):
            layer = base + f"layers.{i}."
            h = self._norm(x, base + f"norms.{i}")
            projections = torch.stack([self._linear(h, layer + key + "_proj") for key in "qkv"])
            history = torch.cat((history[:, :, 1:], projections.unsqueeze(-1)), dim=-1)
            kernels = torch.stack([w[layer + key + "_conv1d.weight"][:, 0] for key in "qkv"])
            q, k, v = F.silu((history * kernels).sum(-1)).view(3, 5, 64)
            q = q * torch.rsqrt(q.square().sum(-1, keepdim=True) + 1e-6) / 8
            k = k * torch.rsqrt(k.square().sum(-1, keepdim=True) + 1e-6)
            forget = self._linear(self._linear(h, layer + "f_proj.0"), layer + "f_proj.1")
            decay = F.softplus(forget + w[layer + "dt_bias"]).view(5, 64)
            memory = memory * (-w[layer + "A_log"].exp()[:, None] * decay).exp()[:, None]
            beta = self._linear(h, layer + "b_proj").sigmoid()
            delta = (v - (memory * k[:, None]).sum(-1)) * beta[:, None]
            memory = memory + delta[:, :, None] * k[:, None]
            updated.append((memory, history))
            value = (memory * q[:, None]).sum(-1)
            value = value * torch.rsqrt(value.square().mean(-1, keepdim=True) + 1e-5) * w[layer + "o_norm.weight"]
            gate = self._linear(self._linear(h, layer + "g_proj.0"), layer + "g_proj.1")
            x = x + self._linear(value.flatten() * gate.sigmoid(), layer + "o_proj")
        return self._linear(self._norm(x, base + "final_norm"), "joint.pred"), updated

    def joint(self, frame, pred):
        return self._linear((frame + pred).relu(), "joint.joint_net.2")


class HaasRuntime:
    def __init__(self, root: Path, *, device="cpu", threads=0, onnx=False, encoder=None):
        self.root = root
        self.device = device or "cpu"
        self.threads = cpu_threads(threads or 4)
        self.onnx = onnx
        self.encoder = encoder
        self._lock = RLock()
        self._model = None

    @property
    def loaded(self):
        return self._model is not None

    def describe(self):
        if not self.loaded:
            return "unloaded"
        return "Haas/ONNX/cpu" if self.onnx else f"Haas/PyTorch/{self.device}"

    def load(self):
        with self._lock:
            if not self.loaded:
                self._model = _Onnx(self.root, self.threads, self.encoder) if self.onnx else _Torch(self.root, self.device, self.threads)

    def transcribe(self, samples, *, prefix=None, language=None):
        audio = np.asarray(samples, dtype=np.float32).reshape(-1)
        if not np.isfinite(audio).all():
            raise ValueError("Invalid Haas audio")
        with self._lock:
            self.load()
            chunks = (audio[i:i + 480000] for i in range(0, len(audio), 480000))
            return "".join(_decode(self._model, x) for x in chunks if len(x) >= 320), "ja"

    def wait_idle(self):
        with self._lock:
            pass

    def unload(self):
        with self._lock:
            self._model = None
            if not self.onnx:
                release_device_cache(self.device)
