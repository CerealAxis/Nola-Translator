import { useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Button, Input } from '@/components/ui'
import { Textarea } from '@/components/ui/textarea'
import { Choice, SettingSwitch } from './tools-controls'
import { useToolLabels } from './tools-labels'
import type { ToolSource } from './tools-catalog'
import { useToolState } from './tools-state'
import { lookupMemory, lookupSample, sampleLine, type SampleLanguage } from './session'

interface Rule {
  id: string
  name: string
  embed?: boolean
  hook?: boolean
  apply: (value: string, find: string, replacement: string) => string
}
const rules: Rule[] = [
  {
    id: 'replace',
    name: 'gameProcessingRules.replace',
    embed: true,
    apply: (s, find, to) => (find ? s.replaceAll(find, to) : s),
  },
  {
    id: 'japanese',
    name: 'gameProcessingRules.japanese',
    apply: filterJapanese,
  },
  {
    id: 'controls',
    name: 'gameProcessingRules.controls',
    apply: (s) =>
      Array.from(s)
        .filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)
        .join(''),
  },
  {
    id: 'punctuation',
    name: 'gameProcessingRules.punctuation',
    apply: (s) => s.replace(/[!-/:-@\[-`{-~]/gu, ''),
  },
  {
    id: 'quotes',
    name: 'gameProcessingRules.quotes',
    apply: (s) => s.match(/「[^」]*」/gu)?.join('') ?? s,
  },
  {
    id: 'braces',
    name: 'gameProcessingRules.braces',
    embed: true,
    apply: (s) =>
      s.replace(/\{([^{}]*)\}/gu, (_, tag: string) =>
        tag.split(/[:/]/u).length > 1 && !tag.startsWith('/') ? tag.split(/[:/]/u)[0] : '',
      ),
  },
  {
    id: 'normalize',
    name: 'gameProcessingRules.normalize',
    embed: true,
    apply: (s) => s.normalize('NFKC'),
  },
  {
    id: 'lines',
    name: 'gameProcessingRules.lines',
    apply: (s) => s.split(/\r?\n/u).at(-1) ?? s,
  },
  {
    id: 'repeatChars',
    name: 'gameProcessingRules.repeatChars',
    hook: true,
    apply: deduplicateRuns,
  },
  {
    id: 'repeatBlock',
    name: 'gameProcessingRules.repeatBlock',
    hook: true,
    apply: deduplicateBlock,
  },
  {
    id: 'repeatLines',
    name: 'gameProcessingRules.repeatLines',
    hook: true,
    apply: (s) =>
      s
        .split('\n')
        .filter((v, i, lines) => i === 0 || v !== lines[i - 1])
        .join('\n'),
  },
  {
    id: 'tags',
    name: 'gameProcessingRules.tags',
    embed: true,
    apply: (s) => s.replace(/<[^>]*>/g, ''),
  },
  {
    id: 'newlines',
    name: 'gameProcessingRules.newlines',
    embed: true,
    apply: (s) => s.replace(/\r?\n/g, ''),
  },
  { id: 'digits', name: 'gameProcessingRules.digits', apply: (s) => s.replace(/\d/g, '') },
  {
    id: 'letters',
    name: 'gameProcessingRules.letters',
    apply: (s) => s.replace(/[a-z]/gi, ''),
  },
  {
    id: 'suffix',
    name: 'gameProcessingRules.suffix',
    hook: true,
    apply: (s) => unfold(s, false),
  },
  {
    id: 'prefix',
    name: 'gameProcessingRules.prefix',
    hook: true,
    apply: (s) => unfold(s, true),
  },
  {
    id: 'script',
    name: 'gameProcessingRules.script',
    embed: true,
    apply: (s) => s.trim(),
  },
]
let repertoire: Set<string> | undefined
function filterJapanese(text: string) {
  if (!repertoire) {
    const decoder = new TextDecoder('shift_jis')
    const bytes: number[] = []
    for (let i = 0; i < 128; i++) bytes.push(i)
    for (let i = 161; i <= 223; i++) bytes.push(i)
    for (let lead = 129; lead <= 234; lead++) {
      if (lead > 159 && lead < 224) continue
      for (let trail = 64; trail <= 252; trail++) if (trail !== 127) bytes.push(lead, trail)
    }
    repertoire = new Set(decoder.decode(Uint8Array.from(bytes)))
    repertoire.delete('\uFFFD')
  }
  return Array.from(text)
    .filter((c) => repertoire!.has(c))
    .join('')
}
function deduplicateRuns(text: string) {
  const runs = Array.from(text.matchAll(/(.)\1*/gsu), (m) => ({ length: Array.from(m[0]).length, character: m[1] }))
  const frequencies = new Map<number, number>([[1, 1]])
  for (const run of runs) frequencies.set(run.length, (frequencies.get(run.length) ?? 0) + 1)
  const ranked = [...frequencies].sort(([a, ac], [b, bc]) => bc - ac || (a === 1 ? 1 : b === 1 ? -1 : a - b))
  const size = ranked[0][0]
  if (size === 1) return text
  return runs.map((run) => run.character.repeat(Math.floor(run.length / size) + (run.length % size))).join('')
}
function deduplicateBlock(text: string) {
  if (text.length < 2) return text
  const boundary = new Uint32Array(text.length)
  for (let i = 1; i < text.length; i++) {
    let prefix = boundary[i - 1]
    while (prefix && text[i] !== text[prefix]) prefix = boundary[prefix - 1]
    boundary[i] = text[i] === text[prefix] ? prefix + 1 : prefix
  }
  const period = text.length - boundary[text.length - 1]
  return text.length % period === 0 ? text.slice(0, period) : text
}
function unfold(s: string, forward: boolean) {
  const size = (Math.sqrt(1 + 8 * s.length) - 1) / 2
  if (!Number.isInteger(size)) return s
  const base = forward ? s.slice(-size) : s.slice(0, size)
  const ladder = Array.from({ length: size }, (_, i) => (forward ? base.slice(0, i + 1) : base.slice(i)))
  return ladder.join('') === s ? base : s
}
const initialRules = {
  order: rules.map((r) => r.id),
  active: ['normalize', 'repeatChars', 'repeatBlock'],
  find: '',
  replacement: '',
  term: '',
  termValue: '',
  correction: '',
  corrected: '',
}
type Rules = typeof initialRules
type Optimizer = 'before' | 'nouns' | 'correction'
export type TextProcessor = (text: string, stage: 'input' | 'translation', embedded?: boolean) => string
export function processGameText(
  cache: Map<string, unknown>,
  gameId: string,
  source: ToolSource,
  enabled: boolean,
  text: string,
  stage: 'input' | 'translation',
  embedded = false,
) {
  if (!enabled) return text
  const byScope = cache.get('rulesByScope') as Record<string, Rules> | undefined
  const inherit = cache.get('inheritRules') as Record<string, boolean> | undefined
  const key = inherit?.[gameId] === false ? 'game/' + gameId : 'global'
  const config = byScope?.[key] ?? byScope?.global ?? initialRules
  return applyTextRules(config, source, text, stage, embedded)
}
function applyTextRules(
  config: Rules,
  source: ToolSource,
  text: string,
  stage: 'input' | 'translation',
  embedded: boolean,
) {
  const replace = (s: string, from: string, to: string) => (from ? s.replaceAll(from, to) : s)
  if (stage === 'translation') return replace(text, config.correction, config.corrected)
  const input = config.order.reduce((s, id) => {
    const rule = rules.find((item) => item.id === id)
    if (!rule || (rule.hook && source !== 'hook') || (embedded && !rule.embed) || !config.active.includes(id)) return s
    return rule.apply(s, config.find, config.replacement)
  }, text)
  return replace(replace(input, config.find, config.replacement), config.term, config.termValue)
}
export function ProcessingTools({
  source,
  gameId,
  enabled,
  onEnabled,
  optimizer,
  onOptimizer,
}: {
  source: ToolSource
  gameId: string
  enabled: boolean
  onEnabled: (enabled: boolean) => void
  optimizer: Optimizer
  onOptimizer: (name: Optimizer) => void
}) {
  const { label, translate } = useToolLabels()
  const [scope, setScope] = useState<'game' | 'global'>('global')
  const [byScope, setByScope] = useToolState<Record<string, Rules>>('rulesByScope', {})
  const [inherit, setInherit] = useToolState<Record<string, boolean>>('inheritRules', {})
  const [embedded, setEmbedded] = useState(false)
  const [sample, setSample] = useState('ＡＡＢＢ「Tideglass 埠頭」')
  const [open, setOpen] = useState(false)
  const isInherited = scope === 'game' && (inherit[gameId] ?? true)
  const key = scope === 'global' || isInherited ? 'global' : 'game/' + gameId
  const config = byScope[key] ?? byScope.global ?? initialRules
  const update = (patch: Partial<Rules>) => setByScope((current) => ({ ...current, [key]: { ...config, ...patch } }))
  const available = (rule: Rule) => (!rule.hook || source === 'hook') && (!embedded || rule.embed)
  const replacements =
    optimizer === 'before'
      ? (['find', 'replacement'] as const)
      : optimizer === 'nouns'
        ? (['term', 'termValue'] as const)
        : (['correction', 'corrected'] as const)
  const result = enabled
    ? applyTextRules(config, source, sample, optimizer === 'correction' ? 'translation' : 'input', embedded)
    : sample
  function move(id: string, delta: number) {
    const order = [...config.order],
      i = order.indexOf(id)
    if (i + delta < 0 || i + delta >= order.length) return
    ;[order[i], order[i + delta]] = [order[i + delta], order[i]]
    update({ order })
  }
  return (
    <div className="gt-tool-stack">
      <SettingSwitch title={label('rules')} checked={enabled} onChange={onEnabled} />
      <Choice
        title={label('scope')}
        value={scope}
        onChange={setScope}
        options={(['global', 'game'] as const).map((k) => [k, label(k)])}
      />
      {scope === 'game' && (
        <SettingSwitch
          title={label('inherit')}
          checked={isInherited}
          onChange={(v) => setInherit({ ...inherit, [gameId]: v })}
        />
      )}
      <SettingSwitch title={label('embedded')} checked={embedded} onChange={setEmbedded} />
      <label className="gt-tool-field">
        {label('input')}
        <Textarea value={sample} maxLength={512} onChange={(e) => setSample(e.target.value)} />
      </label>
      <Choice
        title={label('rules')}
        value={optimizer}
        onChange={onOptimizer}
        options={[
          ['before', label('replaceBefore')],
          ['nouns', label('proper')],
          ['correction', label('correct')],
        ]}
      />
      <div className="gt-tool-columns">
        {replacements.map((field, i) => (
          <label className="gt-tool-field" key={field}>
            {label(i ? 'replace' : 'find')}
            <Input value={config[field]} disabled={isInherited} onChange={(e) => update({ [field]: e.target.value })} />
          </label>
        ))}
      </div>
      <div>
        <p className="type-body font-semibold">{label('result')}</p>
        <output className="gt-tool-preview">{result || '—'}</output>
      </div>
      <Button variant="secondary" onClick={() => setOpen(!open)} aria-expanded={open}>
        {label('order')}
      </Button>
      {open && (
        <ol className="gt-tool-list">
          {config.order.map((id, i) => {
            const rule = rules.find((r) => r.id === id)!
            const name = translate(rule.name)
            return (
              <li key={id}>
                <SettingSwitch
                  title={name}
                  checked={config.active.includes(id)}
                  disabled={isInherited || !available(rule)}
                  onChange={(v) =>
                    update({ active: v ? [...config.active, id] : config.active.filter((k) => k !== id) })
                  }
                />
                <Button
                  variant="bare"
                  size="icon-sm"
                  aria-label={label('up') + ' ' + name}
                  disabled={isInherited || i === 0}
                  onClick={() => move(id, -1)}
                >
                  <ChevronUp />
                </Button>
                <Button
                  variant="bare"
                  size="icon-sm"
                  aria-label={label('down') + ' ' + name}
                  disabled={isInherited || i === config.order.length - 1}
                  onClick={() => move(id, 1)}
                >
                  <ChevronDown />
                </Button>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

export interface DemoHistoryItem {
  id: number
  original: string
  translation: string
}
export function MemoryTools({
  history,
  enabled,
  onEnabled,
  from,
  to,
  gameId,
}: {
  history: DemoHistoryItem[]
  enabled: boolean
  onEnabled: (value: boolean) => void
  from: SampleLanguage | 'auto'
  to: SampleLanguage
  gameId: string
}) {
  const { label } = useToolLabels()
  const [mode, setMode] = useToolState<'manual' | 'machine' | 'sqlite'>('memoryFile/' + gameId, 'manual')
  const [other, setOther] = useToolState('continueOnMemoryHit', true)
  const first = sampleLine(0, from, to)
  const [input, setInput] = useState<string | null>(null)
  const query = input ?? first.original
  const value = lookupMemory(query,from,to)
  const hit = enabled && value !== undefined
  return (
    <div className="gt-tool-stack">
      <SettingSwitch title={label('memory')} checked={enabled} onChange={onEnabled} />
      <Choice
        title={label('source')}
        value={mode}
        onChange={setMode}
        options={[
          ['manual', 'harbor-edited.json'],
          ['machine', 'harbor-mt.json'],
          ['sqlite', 'harbor.sqlite'],
        ]}
      />
      <SettingSwitch title={label('continue')} checked={other} onChange={setOther} />
      <label className="gt-tool-field">
        {label('input')}
        <Input value={query} onChange={(e) => setInput(e.target.value)} />
      </label>
      <div className="gt-tool-preview" aria-live="polite">
        <b>{label(hit ? 'match' : 'miss')}</b>
        {hit && (
          <p>
            <small>{mode === 'sqlite' ? 'SQLite' : 'JSON · ' + label(mode === 'manual' ? 'manual' : 'machine')}</small>
            <br />
            {value}
          </p>
        )}
        {(!hit || other) && (
          <p>
            <small>{label('gateway')}</small>
            <br />
            {lookupSample(query,to) ?? history.find((row) => row.original === query)?.translation ?? '—'}
          </p>
        )}
      </div>
    </div>
  )
}
