export const HYMT2_ADDITIONAL_TRANSFORMERS_MODEL_IDS = [
  'hy-mt2-1.8b-bf16', 'hy-mt2-1.8b-fp8',
  'hy-mt2-7b-bf16', 'hy-mt2-7b-fp8',
  'hy-mt2-30b-a3b-bf16', 'hy-mt2-30b-a3b-fp8',
] as const

export const HYMT2_ONNX_MODEL_IDS = ['hy-mt2-1.8b-onnx-q4-k-m'] as const

export const HYMT2_COMMUNITY_LLAMA_MODEL_IDS = [
  'hy-mt2-1.8b-bf16-gguf', 'hy-mt2-1.8b-iq4-nl', 'hy-mt2-1.8b-iq4-xs',
  'hy-mt2-1.8b-q3-k-s', 'hy-mt2-1.8b-q4-0', 'hy-mt2-1.8b-q4-1',
  'hy-mt2-1.8b-q4-k-s', 'hy-mt2-1.8b-q5-k-m', 'hy-mt2-1.8b-q5-k-s',
  'hy-mt2-7b-bf16-gguf', 'hy-mt2-7b-iq4-nl', 'hy-mt2-7b-iq4-xs',
  'hy-mt2-7b-q3-k-m', 'hy-mt2-7b-q3-k-s', 'hy-mt2-7b-q4-0', 'hy-mt2-7b-q4-1',
  'hy-mt2-7b-q4-k-s', 'hy-mt2-7b-q5-k-m', 'hy-mt2-7b-q5-k-s',
  'hy-mt2-30b-a3b-iq4-xs', 'hy-mt2-30b-a3b-q2-k',
  'hy-mt2-30b-a3b-q3-k-l', 'hy-mt2-30b-a3b-q3-k-m', 'hy-mt2-30b-a3b-q3-k-s',
  'hy-mt2-30b-a3b-q4-k-s', 'hy-mt2-30b-a3b-q5-k-m',
  'hy-mt2-30b-a3b-q5-k-s', 'hy-mt2-30b-a3b-q6-k',
] as const

export const HYMT2_ADDITIONAL_LLAMA_MODEL_IDS = [
  'hy-mt2-1.8b-q6-k', 'hy-mt2-1.8b-q8-0',
  'hy-mt2-7b-q6-k', 'hy-mt2-7b-q8-0',
  'hy-mt2-30b-a3b-q4-k-m', 'hy-mt2-30b-a3b-q8-0',
  ...HYMT2_COMMUNITY_LLAMA_MODEL_IDS,
] as const

export const HYMT2_ADDITIONAL_MODEL_IDS = [
  ...HYMT2_ADDITIONAL_TRANSFORMERS_MODEL_IDS,
  ...HYMT2_ADDITIONAL_LLAMA_MODEL_IDS,
  ...HYMT2_ONNX_MODEL_IDS,
] as const
