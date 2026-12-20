"""Local causal-LM translation independent of the recommended model families."""
from __future__ import annotations

import asyncio
import gc
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .base import ProviderTranslation
from ..compute import cpu_threads, release_device_cache, resolve_dtype
from .index_translate_languages import LANGUAGE_NAMES


# ISO 639-1 -> 639-3 identifiers used by multilingual tokenizer language tokens.
_ISO3 = dict(item.split('=') for item in (
    'aa=aar ab=abk ae=ave af=afr ak=aka am=amh an=arg ar=ara as=asm av=ava ay=aym az=aze ba=bak be=bel bg=bul bi=bis bm=bam bn=ben bo=bod br=bre bs=bos ca=cat ce=che ch=cha co=cos cr=cre cs=ces cu=chu cv=chv cy=cym da=dan de=deu dv=div dz=dzo ee=ewe el=ell en=eng eo=epo es=spa et=est eu=eus fa=fas ff=ful fi=fin fj=fij fo=fao fr=fra fy=fry ga=gle gd=gla gl=glg gn=grn gu=guj gv=glv ha=hau he=heb hi=hin ho=hmo hr=hrv ht=hat hu=hun hy=hye hz=her ia=ina id=ind ie=ile ig=ibo ii=iii ik=ipk io=ido is=isl it=ita iu=iku ja=jpn jv=jav ka=kat kg=kon ki=kik kj=kua kk=kaz kl=kal km=khm kn=kan ko=kor kr=kau ks=kas ku=kur kv=kom kw=cor ky=kir la=lat lb=ltz lg=lug li=lim ln=lin lo=lao lt=lit lu=lub lv=lav mg=mlg mh=mah mi=mri mk=mkd ml=mal mn=mon mr=mar ms=msa mt=mlt my=mya na=nau nb=nob nd=nde ne=nep ng=ndo nl=nld nn=nno no=nor nr=nbl nv=nav ny=nya oc=oci oj=oji om=orm or=ori os=oss pa=pan pi=pli pl=pol ps=pus pt=por qu=que rm=roh rn=run ro=ron ru=rus rw=kin sa=san sc=srd sd=snd se=sme sg=sag sh=hbs si=sin sk=slk sl=slv sm=smo sn=sna so=som sq=sqi sr=srp ss=ssw st=sot su=sun sv=swe sw=swa ta=tam te=tel tg=tgk th=tha ti=tir tk=tuk tl=tgl tn=tsn to=ton tr=tur ts=tso tt=tat tw=twi ty=tah ug=uig uk=ukr ur=urd uz=uzb ve=ven vi=vie vo=vol wa=wln wo=wol xh=xho yi=yid yo=yor za=zha zh=zho zu=zul'
).split())
_LANGUAGE_VARIANTS = {'ar': 'arb', 'et': 'ekk', 'fa': 'pes', 'ku': 'kmr', 'lv': 'lvs', 'mg': 'plt',
                      'mn': 'khk', 'ms': 'zsm', 'ne': 'npi', 'no': 'nob', 'ps': 'pbt', 'sq': 'als', 'sw': 'swh', 'uz': 'uzn'}


@dataclass(slots=True)
class _Bundle:
    model: Any
    tokenizer: Any


class TransformersTranslationRuntime:
    model_label = "Transformers translation"

    def __init__(self, model_dir: Path, *, device: str | None = None,
                 precision: str = "auto", threads: int = 0) -> None:
        self.model_dir = Path(model_dir)
        self._lock = threading.Lock()
        self._inference_lock = threading.Lock()
        self._loaded = False
        self._bundle: _Bundle | None = None
        self.device = device
        self.precision = precision
        self.threads = threads

    @property
    def loaded(self) -> bool:
        return self._loaded

    def load(self) -> None:
        with self._lock:
            if self._loaded:
                return
            try:
                bundle = self._load_bundle()
            except Exception as error:
                raise RuntimeError(
                    f"无法从 {self.model_dir} 加载 {self.model_label} 模型：{type(error).__name__}: {error}"
                ) from error
            self._bundle = bundle
            self._loaded = True

    def wait_idle(self) -> None:
        with self._inference_lock:
            pass

    def unload(self) -> None:
        with self._inference_lock:
            with self._lock:
                bundle = self._bundle
                self._bundle = None
                self._loaded = False
            del bundle
            gc.collect()
            release_device_cache(self.device)

    def translate_sync(self, text: str, source: str, target: str) -> str:
        with self._inference_lock:
            return self._translate_locked(text, source, target)

    def translate_batch_sync(self, texts: list[str], source: str, target: str) -> list[str]:
        with self._inference_lock:
            return self._translate_batch_locked(texts, source, target)


def tokenizer_language(tokenizer, code: str) -> str:
    from ..model_capabilities import normalize

    tokens = list(getattr(tokenizer, 'lang_code_to_id', {}))
    tokens += list(getattr(tokenizer, 'additional_special_tokens', []))
    key = normalize(code)
    if key == 'auto':
        return getattr(tokenizer, 'src_lang', None) or tokenizer_language(tokenizer, 'en')
    exact = next((token for token in tokens if token.casefold().replace('_', '-') == key.casefold()), None)
    if exact:
        return exact
    prefixes = {key, _ISO3.get(key, key), _LANGUAGE_VARIANTS.get(key, key)}
    candidates = [token for token in tokens if token.split('_')[0] in prefixes]
    if key in ('zh', 'zh-Hant'):
        candidates = [token for token in tokens if token.startswith(('zh_', 'zho_')) and
                      token.rsplit('_', 1)[-1] in (('Hant', 'TW') if key == 'zh-Hant' else ('Hans', 'CN'))]
    return candidates[0] if candidates else code


def load_verified_model(loader, directory, *, trust_remote_code=False, **options):
    model, loading = loader.from_pretrained(str(directory), local_files_only=True,
        trust_remote_code=trust_remote_code, output_loading_info=True, **options)
    missing = loading.get('missing_keys', [])
    if missing:
        # A generated result from randomly initialized parameters does not validate a checkpoint.
        raise ValueError(f'Model weights are incomplete: {len(missing)} missing parameters, first: {missing[0]}')
    return model


class CausalTranslationRuntime(TransformersTranslationRuntime):
    model_label = "Transformers causal LM"

    def __init__(self, model_dir, *, context_size=8192, max_new_tokens=None, **options):
        super().__init__(model_dir, **options)
        self.context_size = context_size
        self.max_new_tokens = max_new_tokens
        self.generation_options = {} if max_new_tokens is None else {"max_new_tokens": max_new_tokens}

    def _load_bundle(self):
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        self.device = self.device or "cpu"
        torch.set_num_threads(cpu_threads(self.threads))
        tokenizer = AutoTokenizer.from_pretrained(str(self.model_dir), local_files_only=True, trust_remote_code=False)
        loader = AutoModelForCausalLM
        if self.model_dir.name.startswith("translategemma-"):
            from transformers import Gemma3ForConditionalGeneration
            loader = Gemma3ForConditionalGeneration
        model = load_verified_model(loader, self.model_dir,
            torch_dtype=resolve_dtype(self.device, self.precision)).to(self.device).eval()
        return _Bundle(model=model, tokenizer=tokenizer)

    def _translate_batch_locked(self, texts, source, target):
        import torch
        from ..model_capabilities import normalize
        from ..models.hymt3_catalog import HYMT3_LANGUAGE_NAMES

        self.load()
        bundle = self._bundle
        target_name = HYMT3_LANGUAGE_NAMES.get(normalize(target)) or LANGUAGE_NAMES.get(normalize(target), target)
        from .hymt2 import translation_prompt
        if self.model_dir.name.startswith("translategemma-"):
            from .translategemma import render
            rendered = [render(text, source, target) for text in texts]
        else:
            prompts = [translation_prompt(text, normalize(target), target_name) for text in texts]
            rendered = [bundle.tokenizer.apply_chat_template([{"role": "user", "content": prompt}], tokenize=False,
                add_generation_prompt=True, enable_thinking=False) if bundle.tokenizer.chat_template else prompt + '\n' for prompt in prompts]
        previous_padding = bundle.tokenizer.padding_side
        previous_pad_token = bundle.tokenizer.pad_token
        try:
            bundle.tokenizer.padding_side = "left"
            if bundle.tokenizer.pad_token is None:
                bundle.tokenizer.pad_token = bundle.tokenizer.eos_token
            inputs = bundle.tokenizer(rendered, return_tensors="pt", add_special_tokens=False, padding=True).to(self.device)
            count = inputs["input_ids"].shape[1]
            limit = min(self.context_size, getattr(bundle.model.config, "max_position_embeddings", self.context_size))
            output_tokens = min(self.max_new_tokens or limit, limit - count)
            if output_tokens < 1:
                raise ValueError("Translation batch exceeds the model context window")
            with torch.inference_mode():
                output = bundle.model.generate(**inputs, max_new_tokens=output_tokens, do_sample=False)
            generated = output[:, count:]
            if generated.shape[1] >= output_tokens:
                raise ValueError("Translation batch reached the output limit")
            return [item.strip() for item in bundle.tokenizer.batch_decode(generated, skip_special_tokens=True)]
        finally:
            bundle.tokenizer.padding_side = previous_padding
            bundle.tokenizer.pad_token = previous_pad_token

    def _translate_locked(self, text, source, target):
        if self.model_dir.name.startswith("translategemma-"):
            return self._translate_batch_locked([text], source, target)[0]
        import torch
        from ..model_capabilities import normalize
        from ..models.hymt3_catalog import HYMT3_LANGUAGE_NAMES

        self.load()
        bundle = self._bundle
        target_name = HYMT3_LANGUAGE_NAMES.get(normalize(target)) or LANGUAGE_NAMES.get(normalize(target), target)
        from .hymt2 import translation_prompt
        prompt = translation_prompt(text, normalize(target), target_name)
        rendered = (bundle.tokenizer.apply_chat_template([{"role": "user", "content": prompt}],
            tokenize=False, add_generation_prompt=True, enable_thinking=False)
            if bundle.tokenizer.chat_template else prompt + '\n')
        inputs = bundle.tokenizer(rendered, return_tensors="pt", add_special_tokens=False).to(self.device)
        count = inputs['input_ids'].shape[1]
        limit = min(self.context_size, getattr(bundle.model.config, 'max_position_embeddings', self.context_size))
        output_tokens = min(self.max_new_tokens or limit, limit - count)
        if output_tokens < 1:
            raise ValueError("翻译原文超过模型上下文长度，请缩短原文或增大上下文窗口。")
        with torch.inference_mode():
            output = bundle.model.generate(**inputs, max_new_tokens=output_tokens, do_sample=False)
        generated = output[0, count:]
        if len(generated) >= output_tokens:
            raise ValueError("翻译达到输出上限，请缩短原文或增大上下文窗口。")
        return bundle.tokenizer.decode(generated, skip_special_tokens=True).strip()


class CausalTranslationProvider:
    name = "transformers-causal"

    def __init__(self, model_dir, **options):
        self.runtime = CausalTranslationRuntime(model_dir, **options)

    async def translate(self, text, source, target):
        content = await asyncio.to_thread(self.runtime.translate_sync, text, source, target)
        return ProviderTranslation(content, (source, target))

    async def translate_batch(self, texts, source, target):
        results = await asyncio.to_thread(self.runtime.translate_batch_sync, texts, source, target)
        return [ProviderTranslation(content, (source, target)) for content in results]


class Seq2SeqTranslationRuntime(CausalTranslationRuntime):
    model_label = "Transformers sequence-to-sequence"

    def _load_bundle(self):
        import torch
        from transformers import AutoModelForSeq2SeqLM, AutoTokenizer

        self.device = self.device or "cpu"
        torch.set_num_threads(cpu_threads(self.threads))
        tokenizer = AutoTokenizer.from_pretrained(str(self.model_dir), local_files_only=True, trust_remote_code=False)
        model = load_verified_model(AutoModelForSeq2SeqLM, self.model_dir,
            torch_dtype=resolve_dtype(self.device, self.precision)).to(self.device).eval()
        return _Bundle(model=model, tokenizer=tokenizer)

    def _translate_batch_locked(self, texts, source, target):
        import torch

        self.load()
        tokenizer = self._bundle.tokenizer
        build_translation = getattr(tokenizer, '_build_translation_inputs', None)
        if build_translation is not None and hasattr(tokenizer, 'src_lang'):
            inputs = build_translation(texts, return_tensors='pt', padding=True,
                src_lang=tokenizer_language(tokenizer, source), tgt_lang=tokenizer_language(tokenizer, target))
        else:
            params = getattr(self._bundle.model.config, 'task_specific_params', None) or {}
            prefix = params.get(f'translation_{source}_to_{target}', {}).get('prefix', getattr(self._bundle.model.config, 'prefix', None))
            prompts = [(prefix or f'translate {LANGUAGE_NAMES.get(source, source)} to {LANGUAGE_NAMES.get(target, target)}: ') + text for text in texts]
            inputs = tokenizer(prompts, return_tensors='pt', padding=True)
        inputs = {key: value.to(self.device) if hasattr(value, 'to') else value for key, value in inputs.items()}
        if inputs["input_ids"].shape[1] > self.context_size:
            raise ValueError("Translation exceeds the model context window")
        with torch.inference_mode():
            output = self._bundle.model.generate(**inputs, do_sample=False, **self.generation_options)
        return [item.strip() for item in tokenizer.batch_decode(output, skip_special_tokens=True)]

    def _translate_locked(self, text, source, target):
        import torch

        self.load()
        bundle = self._bundle
        tokenizer = bundle.tokenizer
        # Multilingual tokenizers own the source/target prefix and BOS protocol.
        build_translation = getattr(tokenizer, '_build_translation_inputs', None)
        if build_translation is not None and hasattr(tokenizer, 'src_lang'):
            inputs = build_translation(text, return_tensors='pt',
                src_lang=tokenizer_language(tokenizer, source), tgt_lang=tokenizer_language(tokenizer, target))
        else:
            source_name = LANGUAGE_NAMES.get(source, source)
            target_name = LANGUAGE_NAMES.get(target, target)
            task_params = getattr(bundle.model.config, 'task_specific_params', None) or {}
            task = task_params.get(f'translation_{source}_to_{target}', {})
            prefix = task.get('prefix', getattr(bundle.model.config, 'prefix', None))
            prompt = text if prefix else f'translate {source_name} to {target_name}: {text}'
            inputs = tokenizer((prefix or '') + prompt, return_tensors='pt')
        inputs = {key: value.to(self.device) if hasattr(value, 'to') else value for key, value in inputs.items()}
        if inputs["input_ids"].shape[1] > self.context_size:
            raise ValueError("Translation exceeds the model context window")
        with torch.inference_mode():
            output = bundle.model.generate(**inputs, do_sample=False, **self.generation_options)
        return tokenizer.batch_decode(output, skip_special_tokens=True)[0].strip()


class Seq2SeqTranslationProvider(CausalTranslationProvider):
    name = "transformers-seq2seq"

    def __init__(self, model_dir, **options):
        self.runtime = Seq2SeqTranslationRuntime(model_dir, **options)
