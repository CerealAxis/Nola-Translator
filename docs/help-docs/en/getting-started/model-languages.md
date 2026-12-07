---
description: "Look up language codes for local and cloud ASR, MT, TTS, OCR, and S2S models."
---

# Model Languages

Language options depend on the model used for recognition, translation, or synthesis.

## ASR

### Local {#local-asr}

| Model | Supported Languages |
| --- | --- |
| Qwen3-ASR | auto, zh, en, yue, ar, de, fr, es, pt, id, it, ko, ru, th, vi, ja, tr, hi, ms, nl, sv, da, fi, pl, cs, tl, fa, el, hu, mk, ro |
| SenseVoiceSmall | auto, zh, en, yue, ja, ko |
| Fun-ASR Nano | auto, zh, en, ja, yue |
| Fun-ASR MLT Nano | auto, zh, en, yue, ja, ko, vi, id, th, ms, tl, ar, hi, bg, hr, cs, da, nl, et, fi, el, hu, ga, lv, lt, mt, pl, pt, ro, sk, sl, sv |
| VibeVoice-ASR | auto, en, zh, es, pt, de, ja, ko, fr, ru, id, sv, it, he, nl, pl, no, tr, th, ar, hu, ca, cs, da, fa, af, hi, fi, et, el, ro, vi, bg, is, sl, sk, lt, sw, uk, lv, hr, ne, sr, tl, ms, ur, mn, hy, jv |
| MiMo-V2.5-ASR | auto, zh, en, yue |

### Cloud {#cloud-asr}

| Model | Supported Languages |
| --- | --- |
| whisper-1 | en, zh, de, es, ru, ko, fr, ja, pt, tr, pl, ca, nl, ar, sv, it, id, hi, fi, vi, he, uk, el, ms, cs, ro, da, hu, ta, no, th, ur, hr, bg, lt, la, mi, ml, cy, sk, te, fa, lv, bn, sr, az, sl, kn, et, mk, br, eu, is, hy, ne, mn, bs, kk, sq, sw, gl, mr, pa, si, km, sn, yo, so, af, oc, ka, be, tg, sd, gu, am, yi, lo, uz, fo, ht, ps, tk, nn, mt, sa, lb, my, bo, tl, mg, as, tt, haw, ln, ha, ba, jw, su |
| mimo-v2.5-asr | zh, en, yue, wuu, nan, zh-sichuan |
| qwen3-asr-flash-realtime | auto, zh, yue, en, ja, de, ko, ru, fr, pt, ar, it, es, hi, id, th, tr, uk, vi, cs, da, tl, fi, is, ms, no, pl, sv |
| fun-asr-realtime | auto, zh, en, ja, ko, vi, th, id, ms, tl, hi, ar, fr, de, es, pt, ru, it, nl, sv, da, fi, no, el, pl, cs, hu, ro, bg, hr, sk |
| qwen-audio-3.1-asr-flash-streaming | auto, zh, en, ja, ko, vi, th, id, ms, tl, hi, ar, fr, de, es, pt, ru, it, nl, sv, da, fi, no, el, pl, cs, hu, ro, bg, hr, sk |
| asr-1.0 | auto, zh, yue, en, fr, de, es, it, pt, pl, ru, uk, ja, ko, th, vi, id, ms, tl, ar, tr |

## MT

### Local {#local-mt}

| Model | Supported Languages |
| --- | --- |
| HY-MT3 | auto, zh, en, fr, pt, es, ja, tr, ru, ar, ko, th, it, de, vi, ms, id, tl, hi, zh-Hant, pl, cs, nl, km, my, fa, gu, ur, te, mr, he, bn, ta, uk, bo, kk, mn, ug, yue, el, cy, si, ro, ca, pa, hu, gl, sd, bg, eu, as, sr, af, or, hr, lb, kn, sk, mt, ml, sl, eo, sa, sq, yi, lo, mk, hy, jv, be, ka, su, lt, az, ceb, lv, uz, war, et, ky, sw, fi, tk, am, sv, tg, so, da, tt, mg, no, ba, ht, nn, ku, kk-cyrl, is, ckb, mn-cyrl, ga, ps, gd, ne |
| HY-MT2 | auto, zh, en, fr, pt, es, ja, tr, ru, ar, ko, th, it, de, vi, ms, id, tl, hi, zh-Hant, pl, cs, nl, km, my, fa, gu, ur, te, mr, he, bn, ta, uk, bo, kk, mn, ug, yue |
| Index-Translate | auto, en, zh, de, fr, es, ja, ko, pt, ru, ar, it, nl, pl, ro, sv, tr, hi, vi, th, id, ms, tl, uk, fa, cs, el, da, hu, fi, no, sk, bg, bos-latn, cat-latn, ben-beng, heb-hebr, lit-latn, slv-latn, ekk-latn, als-latn, lvs-latn, azj-latn, hrv-latn, tam-taml, npi-deva, urd-arab, mkd-cyrl, srp-cyrl, mar-deva, kat-geor, mal-mlym, kaz-cyrl, isl-latn, glg-latn, kan-knda, ary-arab, guj-gujr, bel-cyrl, afr-latn, hye-armn, khk-cyrl, khm-khmr, eus-latn, mya-mymr, lat-latn, uzn-cyrl, tel-telu, ory-orya, nno-latn, uzn-latn, swh-latn, sin-sinh, kir-cyrl, som-latn, pan-guru, arz-arab, cym-latn, nrm-latn, pbt-arab, gle-latn, srp-latn, hau-latn, ckb-arab, mlt-latn, yue-hani, tgk-cyrl, kmr-latn, bew-latn, amh-ethi, lao-laoo, ltz-latn, fry-latn, div-thaa, epo-latn, kin-latn, ars-arab, fao-latn, plt-latn, asm-beng, snd-arab, xho-latn, tuk-latn, hat-latn, gla-latn, ceb-latn, ydd-hebr, jav-latn, bak-cyrl, pap-latn, mri-latn, uig-arab, tat-cyrl, bod-tibt, mww-latn, hyw-armn, yor-latn, zul-latn, sdh-arab, smo-latn, cos-latn, hif-latn, sun-latn, nya-latn, ibo-latn, haw-latn, sot-latn, lus-latn, sna-latn, chv-cyrl, azb-arab, roh-latn, run-latn, hin-latn, sah-cyrl, tir-ethi, ast-latn, oci-latn, cnh-latn, sme-latn, nds-latn, oss-cyrl, urd-latn, gsw-latn, anp-deva, apc-arab, gaz-latn, nap-latn, hsb-latn, hil-latn, kal-latn |
| Qwen3.5 | auto, ky, tg, zh, en, yue, ar, de, fr, es, pt, id, it, ko, ru, th, vi, ja, tr, hi, ms, nl, sv, da, fi, pl, cs, tl, fa, el, hu, mk, ro, zh-Hant, km, my, gu, ur, te, mr, he, bn, ta, uk, bo, kk, mn, ug, af, am, ast, az, ba, be, bg, br, bs, ca, ceb, cy, et, ff, fy, ga, gd, gl, ha, hr, ht, hy, ig, ilo, is, jv, ka, kn, lb, lg, ln, lo, lt, lv, mg, ml, ne, no, ns, oc, or, pa, ps, sd, si, sk, sl, so, sq, sr, ss, su, sw, tn, uz, wo, xh, yi, yo, zu, as, eu, mt, eo, sa, war, tk, tt, nn, ku, ckb, kk-cyrl, mn-cyrl |

### Cloud {#cloud-mt}

| Model | Supported Languages |
| --- | --- |
| Index-Translate | auto, [Same list as the local model](#local-mt) |
| MyMemory | See the provider’s list for languages and directions |
| Microsoft Translator | See the provider’s list for languages and directions |
| Google Translate | See the provider’s list for languages and directions |
| LLM API (including compatible endpoints) | Translation languages depend on the chat model. |

## TTS

### Local {#local-tts}

| Model | Supported Languages |
| --- | --- |
| Qwen3-TTS | zh, en, ja, ko, de, fr, ru, pt, es, it |
| Kokoro-82M (CrispASR) | en, es, fr, hi, it, ja, pt, zh |
| Kokoro-82M (llama.cpp, PyTorch, ONNX) | en |
| Piper (CrispASR) | en, de (Each voice has one language) |
| Piper (ONNX) | en, de, zh, ja, ko, es, fr, it, pt, ru (Each voice has one language) |
| CosyVoice3 0.5B | zh, en, ja, ko, de, fr, es, it, ru (zh includes dialects) |

### Cloud {#cloud-tts}

| Model | Supported Languages |
| --- | --- |
| tts-1, tts-1-hd, gpt-4o-mini-tts, gpt-4o-mini-tts-2025-03-20, gpt-4o-mini-tts-2025-12-15 | af, ar, hy, az, be, bs, bg, ca, zh, hr, cs, da, nl, en, et, fi, fr, gl, de, el, he, hi, hu, is, id, it, ja, kn, kk, ko, lv, lt, mk, ms, mr, mi, ne, no, fa, pl, pt, ro, ru, sr, sk, sl, es, sw, sv, tl, ta, th, tr, uk, ur, vi, cy |
| mimo-v2.5-tts, mimo-v2.5-tts-voicedesign, mimo-v2.5-tts-voiceclone | zh, en |
| Edge TTS | af-ZA, sq-AL, am-ET, ar-DZ, ar-BH, ar-EG, ar-IQ, ar-JO, ar-KW, ar-LB, ar-LY, ar-MA, ar-OM, ar-QA, ar-SA, ar-SY, ar-TN, ar-AE, ar-YE, az-AZ, bn-BD, bn-IN, bs-BA, bg-BG, my-MM, ca-ES, yue-HK, zh-CN, zh-CN-liaoning, zh-TW, zh-CN-shaanxi, hr-HR, cs-CZ, da-DK, nl-BE, nl-NL, en-AU, en-CA, en-HK, en-IN, en-IE, en-KE, en-NZ, en-NG, en-PH, en-SG, en-ZA, en-TZ, en-GB, en-US, et-EE, fil-PH, fi-FI, fr-BE, fr-CA, fr-FR, fr-CH, gl-ES, ka-GE, de-AT, de-DE, de-CH, el-GR, gu-IN, he-IL, hi-IN, hu-HU, is-IS, id-ID, iu-Latn-CA, iu-Cans-CA, ga-IE, it-IT, ja-JP, jv-ID, kn-IN, kk-KZ, km-KH, ko-KR, lo-LA, lv-LV, lt-LT, mk-MK, ms-MY, ml-IN, mt-MT, mr-IN, mn-MN, ne-NP, nb-NO, ps-AF, fa-IR, pl-PL, pt-BR, pt-PT, ro-RO, ru-RU, sr-RS, si-LK, sk-SK, sl-SI, so-SO, es-AR, es-BO, es-CL, es-ES, es-CO, es-CR, es-CU, es-DO, es-EC, es-SV, es-GQ, es-GT, es-HN, es-MX, es-NI, es-PA, es-PY, es-PE, es-PR, es-US, es-UY, es-VE, su-ID, sw-KE, sw-TZ, sv-SE, ta-IN, ta-MY, ta-SG, ta-LK, te-IN, th-TH, tr-TR, uk-UA, ur-IN, ur-PK, uz-UZ, vi-VN, cy-GB, zu-ZA (Depends on the voice) |
| s2.1-pro, s2.1-pro-free, s2-pro, s1 | ja, en, zh, ko, es, pt, ar, ru, fr, de, sv, it, tr, nl, hi, th, vi |
| qwen3-tts-flash | zh, en, ja, ko, de, fr, ru, pt, es, it, yue |
| qwen3-tts-flash-2025-11-27, qwen3-tts-vc-2026-01-22, qwen3-tts-vd-2026-01-26 | zh, en, ja, ko, de, fr, ru, pt, es, it |
| qwen-tts, qwen-tts-latest | zh, en |
| qwen-audio-3.1-tts-plus, qwen-audio-3.0-tts-plus, qwen-audio-3.0-tts-flash | zh, en, ja, ko, de, fr, ru, pt, es, it, th, id, vi, ms, tl, ar, yue |
| qwen-audio-3.1-tts-flash | zh, en, ja, ko, de, fr, ru, pt, es, it, th, id, vi, ms, tl, ar, yue, bg, nl, hu, ro, da, hr, el, cs, nn, sv, hi, sk, fi, ur, sr, es-mx, lt, lv, tr, fa, he, mn, sl, az, pl, ca, km, pt-br, lo, ka, af, ne, be, ml, lb, sq, ta, si, te, et, ceb, bs, my, hy, la, is, mt, sw, kk, crs, uk |
| cosyvoice-v3.5-plus, cosyvoice-v3.5-flash, cosyvoice-v3-plus, cosyvoice-v3-flash, cosyvoice-v2 | zh, en, ja, ko, de, fr, ru, es, it, yue |
| cosyvoice-v1 | zh, en, ja, ko, yue |
| Azure TTS | af-ZA, am-ET, ar-AE, ar-BH, ar-DZ, ar-EG, ar-IQ, ar-JO, ar-KW, ar-LB, ar-LY, ar-MA, ar-OM, ar-QA, ar-SA, ar-SY, ar-TN, ar-YE, as-IN, az-AZ, bg-BG, bn-BD, bn-IN, bs-BA, ca-ES, cs-CZ, cy-GB, da-DK, de-AT, de-CH, de-DE, el-GR, en-AU, en-CA, en-GB, en-HK, en-IE, en-IN, en-KE, en-NG, en-NZ, en-PH, en-SG, en-TZ, en-US, en-ZA, es-AR, es-BO, es-CL, es-CO, es-CR, es-CU, es-DO, es-EC, es-ES, es-GQ, es-GT, es-HN, es-MX, es-NI, es-PA, es-PE, es-PR, es-PY, es-SV, es-US, es-UY, es-VE, et-EE, eu-ES, fa-IR, fi-FI, fil-PH, fr-BE, fr-CA, fr-CH, fr-FR, ga-IE, gl-ES, gu-IN, he-IL, hi-IN, hr-HR, hu-HU, hy-AM, id-ID, is-IS, it-IT, ja-JP, jv-ID, ka-GE, kk-KZ, km-KH, kn-IN, ko-KR, lo-LA, lt-LT, lv-LV, mk-MK, ml-IN, mn-MN, mr-IN, ms-MY, mt-MT, my-MM, nb-NO, ne-NP, nl-BE, nl-NL, or-IN, pa-IN, pl-PL, ps-AF, pt-BR, pt-PT, ro-RO, ru-RU, si-LK, sk-SK, sl-SI, so-SO, sq-AL, sr-RS, su-ID, sv-SE, sw-KE, sw-TZ, ta-IN, ta-LK, ta-MY, ta-SG, te-IN, th-TH, tr-TR, uk-UA, ur-IN, ur-PK, uz-UZ, vi-VN, wuu-CN, yue-CN, zh-CN, yue-HK, zh-TW, zu-ZA (Depends on the voice) |
| speech-2.8-hd, speech-2.8-turbo, speech-2.6-hd, speech-2.6-turbo | zh, yue, en, ar, ru, es, fr, pt, de, tr, nl, uk, vi, id, ja, it, ko, th, pl, ro, el, cs, fi, hi, bg, da, he, ms, sk, sv, hr, hu, no, sl, ca, nn, af, fa, fil, ta |
| speech-02-hd, speech-02-turbo, speech-01-hd, speech-01-turbo | zh, yue, en, ar, ru, es, fr, pt, de, tr, nl, uk, vi, id, ja, it, ko, th, pl, ro, el, cs, fi, hi, bg, da, he, ms, sk, sv, hr, hu, no, sl, ca, nn, af |
| Volcengine TTS | zh, en, ja, pt, es, id, th, vi, yue (Depends on the voice) |
| gemini-3.1-flash-tts-preview, gemini-2.5-flash-preview-tts, gemini-2.5-pro-preview-tts | ar, bn, nl, en, fr, de, hi, id, it, ja, ko, mr, pl, pt, ro, ru, es, ta, te, th, tr, uk, vi, zh |
| eleven_v3 | af, ar, hy, as, ast, az, be, bn, bs, bg, my, yue, ca, ceb, ny, hr, cs, da, nl, en, et, fil, fi, fr, gl, ka, de, el, gu, ha, he, hi, hu, is, id, ga, it, ja, jv, kn, kk, ky, ko, lv, ln, lt, lb, mk, ms, ml, mt, zh, mi, mr, mn, ne, no, oc, or, ps, fa, pl, pt, pa, ro, ru, sr, sd, sk, sl, so, es, sw, sv, tg, ta, te, th, tr, uk, ur, uz, vi, cy, yo |
| eleven_multilingual_v2 | en, zh, es, hi, pt, fr, de, ja, ar, ru, ko, id, it, nl, tr, pl, sv, fil, ms, ro, uk, el, cs, da, fi, bg, hr, sk, ta |
| eleven_flash_v2_5, eleven_turbo_v2_5 | en, zh, es, hi, pt, fr, de, ja, ar, ru, ko, id, it, nl, tr, pl, sv, fil, ms, ro, uk, el, cs, da, fi, bg, hr, sk, ta, hu, no, vi |
| eleven_flash_v2, eleven_turbo_v2 | en |

## OCR

### Local {#local-ocr}

| Model | Supported Languages |
| --- | --- |
| PP-OCRv5 Mobile (Legacy) | zh, zh-Hant, en, ja, ko |
| PP-OCRv5 Mobile (Chinese, English, Japanese) | zh, zh-Hant, en, ja |
| PP-OCRv5 Mobile (Korean) | ko, en |
| PP-OCRv5 Mobile (Latin script) | af, az, bs, ca, cs, cy, da, de, es, et, eu, fi, fr, ga, gl, hr, hu, id, is, it, ku, la, lb, lt, lv, mi, ms, mt, nl, no, oc, pi, pl, pt, qu, rm, ro, sr-Latn, sk, sl, sq, sv, sw, tl, tr, uz, vi |
| PP-OCRv5 Mobile (East Slavic) | be, ru, uk, en |
| PP-OCRv5 Mobile (English) | en |
| PP-OCRv5 Mobile (Thai) | th, en |
| PP-OCRv5 Mobile (Greek) | el, en |
| PP-OCRv5 Mobile (Arabic script) | ar, bal, fa, ku, ps, sd, ug, ur, en |
| PP-OCRv5 Mobile (Cyrillic) | abq, ady, ava, ba, be, bg, bua, che, cv, dar, inh, kaa, kbd, kk, kv, ky, lbe, lez, mhr, mk, mn, mo, os, sr, ru, sah, tab, tg, tt, tyv, udm, uk, xal, en |
| PP-OCRv5 Mobile (Devanagari) | ang, bgc, bh, bho, gom, hi, mah, mai, mr, ne, new, sa, sck, en |
| PP-OCRv5 Mobile (Tamil) | ta, en |
| PP-OCRv5 Mobile (Telugu) | te, en |
| PP-OCRv6 Tiny | zh, zh-Hant, en, af, az, bs, ca, cs, cy, da, de, es, et, eu, fi, fr, ga, gl, hr, hu, id, is, it, ku, la, lb, lt, lv, mi, ms, mt, nl, no, oc, pi, pl, pt, qu, rm, ro, sr-Latn, sk, sl, sq, sv, sw, tl, tr, uz, vi |
| PP-OCRv6 Small, Medium | zh, zh-Hant, en, af, az, bs, ca, cs, cy, da, de, es, et, eu, fi, fr, ga, gl, hr, hu, id, is, it, ku, la, lb, lt, lv, mi, ms, mt, nl, no, oc, pi, pl, pt, qu, rm, ro, sr-Latn, sk, sl, sq, sv, sw, tl, tr, uz, vi, ja |
| Manga OCR | ja |
| Baberu OCR | ja, zh, zh-Hant, ko, en |
| PaddleOCR-VL 1.6 | zh, zh-Hant, ja, ko, en |

## S2S

### Cloud {#cloud-s2s}

| Model | Supported Languages |
| --- | --- |
| qwen3.8-livetranslate-flash-realtime | auto<br>Text: zh, en, ar, de, fr, es, pt, id, it, ko, ru, th, vi, ja, tr, hi, ms, nl, ur, no, sv, da, he, fi, pl, is, cs, tl, fa, yue, el, af, ast, be, bg, bn, bs, ca, ceb, et, gl, gu, hr, hu, jv, kk, kn, ky, lv, mk, ml, mr, pa, ro, sk, sl, sw, tg, az, uk<br>Speech: zh, en, ar, de, fr, es, pt, id, it, ko, ru, th, vi, ja, tr, hi, ms, nl, ur, no, sv, da, he, fi, pl, is, cs, tl, fa |
| qwen3.5-livetranslate-flash-realtime | auto<br>Text: zh, en, ar, de, fr, es, pt, id, it, ko, ru, th, vi, ja, tr, hi, ms, nl, ur, no, sv, da, he, fi, pl, is, cs, tl, fa, yue, el, af, ast, be, bg, bn, bs, ca, ceb, et, gl, gu, hr, hu, jv, kk, kn, ky, lv, mk, ml, mr, pa, ro, sk, sl, sw, tg, az, uk<br>Speech: zh, en, ar, de, fr, es, pt, id, it, ko, ru, th, vi, ja, tr, hi, ms, nl, ur, no, sv, da, he, fi, pl, is, cs, tl, fa |
