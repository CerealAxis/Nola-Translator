export const HYMT3_TRANSFORMERS_MODEL_IDS = [
  'hy-mt3-1.8b-bf16', 'hy-mt3-1.8b-fp8',
  'hy-mt3-7b-bf16', 'hy-mt3-7b-fp8',
  'hy-mt3-30b-a3b-bf16', 'hy-mt3-30b-a3b-fp8',
] as const

export const HYMT3_ONNX_MODEL_IDS = ['hy-mt3-1.8b-onnx-q4f16'] as const

export const HYMT3_COMMUNITY_LLAMA_MODEL_IDS = [
  'hy-mt3-1.8b-iq4-xs', 'hy-mt3-1.8b-q2-k',
  'hy-mt3-1.8b-q3-k-l', 'hy-mt3-1.8b-q3-k-m', 'hy-mt3-1.8b-q3-k-s',
  'hy-mt3-1.8b-q4-k-s', 'hy-mt3-1.8b-q5-k-m', 'hy-mt3-1.8b-q5-k-s',
  'hy-mt3-1.8b-q6-k', 'hy-mt3-1.8b-f16',
  'hy-mt3-7b-iq4-xs', 'hy-mt3-7b-q2-k',
  'hy-mt3-7b-q3-k-l', 'hy-mt3-7b-q3-k-m', 'hy-mt3-7b-q3-k-s',
  'hy-mt3-7b-q4-k-s', 'hy-mt3-7b-q5-k-m', 'hy-mt3-7b-q5-k-s',
  'hy-mt3-7b-q6-k', 'hy-mt3-7b-f16',
  'hy-mt3-30b-a3b-iq4-xs', 'hy-mt3-30b-a3b-q2-k',
  'hy-mt3-30b-a3b-q3-k-l', 'hy-mt3-30b-a3b-q3-k-m', 'hy-mt3-30b-a3b-q3-k-s',
  'hy-mt3-30b-a3b-q4-k-s', 'hy-mt3-30b-a3b-q5-k-m',
  'hy-mt3-30b-a3b-q5-k-s', 'hy-mt3-30b-a3b-q6-k',
] as const

export const HYMT3_LLAMA_MODEL_IDS = [
  'hy-mt3-1.8b-q4-k-m', 'hy-mt3-1.8b-q8-0',
  'hy-mt3-7b-iq2', 'hy-mt3-7b-q4-k-m', 'hy-mt3-7b-q8-0',
  'hy-mt3-30b-a3b-iq2', 'hy-mt3-30b-a3b-q4-k-m', 'hy-mt3-30b-a3b-q8-0',
  ...HYMT3_COMMUNITY_LLAMA_MODEL_IDS,
] as const

export const HYMT3_MODEL_IDS = [
  ...HYMT3_TRANSFORMERS_MODEL_IDS,
  ...HYMT3_LLAMA_MODEL_IDS,
  ...HYMT3_ONNX_MODEL_IDS,
] as const

const HYMT2_LANGUAGES = [
  'zh', 'en', 'fr', 'pt', 'es', 'ja', 'tr', 'ru', 'ar', 'ko', 'th', 'it',
  'de', 'vi', 'ms', 'id', 'tl', 'hi', 'zh-Hant', 'pl', 'cs', 'nl', 'km',
  'my', 'fa', 'gu', 'ur', 'te', 'mr', 'he', 'bn', 'ta', 'uk', 'bo', 'kk',
  'mn', 'ug', 'yue',
] as const

export const HYMT3_LANGUAGES: readonly string[] = [
  ...HYMT2_LANGUAGES,
  'el', 'cy', 'si', 'ro', 'ca', 'pa', 'hu', 'gl', 'sd', 'bg', 'eu', 'as',
  'sr', 'af', 'or', 'hr', 'lb', 'kn', 'sk', 'mt', 'ml', 'sl', 'eo', 'sa',
  'sq', 'yi', 'lo', 'mk', 'hy', 'jv', 'be', 'ka', 'su', 'lt', 'az', 'ceb',
  'lv', 'uz', 'war', 'et', 'ky', 'sw', 'fi', 'tk', 'am', 'sv', 'tg', 'so',
  'da', 'tt', 'mg', 'no', 'ba', 'ht', 'nn', 'ku', 'kk-cyrl', 'is', 'ckb',
  'mn-cyrl', 'ga', 'ps', 'gd', 'ne',
]
