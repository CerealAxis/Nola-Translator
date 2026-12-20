import type { TranslationKey } from '@/i18n'
import { INDEX_TRANSLATE_MODEL_IDS, INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS } from '../../../../shared/index-translate'
import { placeholderPattern, renderTemplate, type Variable } from '../../../../shared/text-processing'

const indexBindings = new Set([
  'cloud:index-translate',
  ...[...INDEX_TRANSLATE_MODEL_IDS, ...INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS].map(id => 'resource:' + id),
])

export function previewModelFor(binding = '') {
  if (indexBindings.has(binding)) return 'index'
  if (binding.startsWith('mt-custom:') || binding.startsWith('resource:qwen35-')) return 'chat'
  return 'hy'
}

export const scenes = {
  general: 'suite.promptGeneral',
  'quick-interpret': 'nav.workspace',
  meeting: 'meeting.navTitle',
  'voice-input': 'workbench.voiceInput',
  recording: 'recording.title',
  'game:voice': 'gameVoice',
  'game:text': 'gameText',
  screen: 'screen.title',
  video: 'suite.videoTitle',
  document: 'documents.title',
  'comic:text': 'suite.comicTitle',
} satisfies Record<string, TranslationKey | 'gameVoice' | 'gameText'>

export type Scene = keyof typeof scenes
export function previewPrompt(scene: Scene, system: string, user: string, background: string, model: string) {
  const [glossary, previous, translated, text] = scene.startsWith('game:')
    ? ['A Ramp → A 坡', 'Where are they?', '他们在哪？', 'Two on A Ramp.']
    : ['hunger → 饥饿', 'Some elephants were suffering.', '一些大象饱受折磨。', 'From hunger.']
  const data: Record<Variable, string> = {
    source: '英语', target: '简体中文', background, text, glossary,
    contextOriginal: previous, contextTranslation: translated,
    contextBoth: previous + '\n' + translated,
  }
  const render = (template: string) => renderTemplate(template, data)
  const input = render(user)
  if (model === 'chat') {
    const instructions = render(system)
    return [instructions && 'System\n' + instructions, 'User\n' + input].filter(Boolean).join('\n\n')
  }

  // 专用模型只取模板中选用的参考信息，翻译指令由模型格式提供。
  const tags = Array.from(system.matchAll(placeholderPattern))
  const terms = tags.some(match => match[1] === 'glossary') ? glossary : ''
  const reference = tags.filter(match => match[1] === 'background' || match[1].startsWith('context'))
    .map(match => render(match[0])).filter(Boolean).join('\n')
  if (model !== 'index') {
    return [
      reference && '【背景信息】\n' + reference,
      terms && '参考下面的翻译：\n' + terms.replace(' → ', ' 翻译成 '),
      '将以下文本翻译为简体中文，注意只需要输出翻译后的结果，不要额外解释：\n\n' + input,
    ].filter(Boolean).join('\n\n')
  }
  const constraints = [
    terms && '【硬性要求】专名/术语对照：' + terms,
    reference && '【注意】' + reference,
  ].filter(Boolean).map((line, index) => (index + 1) + '. ' + line)
  if (!constraints.length) return '请将以下英语文本翻译为简体中文，直接输出翻译结果，不要进行任何解释。\n\n' + input
  return '请将以下英语文本翻译成简体中文，并且严格遵循所有约束要求。\n\n【源文】\n' + input
    + '\n\n【约束要求】\n' + constraints.join('\n') + '\n\n只输出译文，不要有任何额外说明。'
}
