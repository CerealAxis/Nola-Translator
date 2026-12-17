import type { VideoCue } from './video-translation'

const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' })
const words = new Intl.Segmenter(undefined, { granularity: 'word' })
const wordCount = (text: string) => Array.from(words.segment(text)).filter(token => token.isWordLike).length
const maxWords = 20

function clauses(text: string) {
  const parts: string[] = []
  for (const { segment } of sentences.segment(text)) {
    let start = 0
    for (const match of segment.matchAll(/[，,；;]\s*|\s+(?=(?:but|yet|whereas|although|because|while)\s)/gi)) {
      const end = match.index + match[0].length
      const left = segment.slice(start, end).trim()
      const right = segment.slice(end).split(/[，,；;]/, 1)[0]
      if (wordCount(left) <= 3 || wordCount(right) <= 3) continue
      if (!/^[;；]/.test(match[0]) &&
          !/^(?:(?:and|but|yet|whereas|although|because|while|so)\s+)?(?:i|you|she|he|it|we|they|this|that|there)\b/i.test(right) &&
          !/^(?:但|而|因为|所以|如果|我|你|他|她|这|那)/.test(right)) continue
      parts.push(left)
      start = end
    }
    if (segment.slice(start).trim()) parts.push(segment.slice(start).trim())
  }
  return parts
}

function timedParts(cue: VideoCue, parts: string[]) {
  if (parts.length < 2) return [cue]
  const weights = parts.map(part => Math.max(1, wordCount(part)))
  const total = weights.reduce((a, b) => a + b, 0)
  let consumed = 0
  let start = cue.start
  return parts.map((source, index) => {
    consumed += weights[index]
    const end = consumed === total ? cue.end : cue.start + (cue.end - cue.start) * consumed / total
    const row = { ...cue, source, start, end }
    start = end
    return row
  })
}

// VideoLingo's split-by-meaning stage compares two marked copies of a long sentence.
function splitPrompt(text: string) {
  const count = Math.ceil(wordCount(text) / maxWords)
  return [
    'Act as a professional subtitle editor in the language of the transcript.',
    'Divide the transcript into ' + count + ' coherent parts. Aim for 3–20 words per part, balanced in length.',
    'Prefer punctuation or conjunctions. Preserve complete phrases, subjects with predicates and verbs with complements.',
    'For repeated words, divide the repetitions evenly. Insert [br] at each boundary without changing any original text.',
    'Propose two alternatives, compare readability and meaning, then select the better one.',
    'Return one JSON object with analysis (short description), split1 and split2 (marked text), assess (short comparison), choice ("1" or "2").',
    '<transcript>' + text + '</transcript>',
  ].join('\n')
}

function parseAnswer(response: string): Record<string, unknown> {
  const json = response.slice(response.indexOf('{'), response.lastIndexOf('}') + 1)
  try { return JSON.parse(json) ?? {} } catch { return {} }
}

// Project the selected breaks onto the source, including punctuation omitted by small models.
function alignParts(text: string, candidates: string[]) {
  const tokens = Array.from(words.segment(text)).filter(token => token.isWordLike)
  const parts: string[] = []
  let offset = 0
  let index = 0
  for (const candidate of candidates) {
    const terms = Array.from(words.segment(candidate)).filter(token => token.isWordLike)
    if (terms.length < 3) return
    for (const term of terms) {
      if (tokens[index++]?.segment.toLowerCase() !== term.segment.toLowerCase()) return
    }
    const end = tokens[index]?.index ?? text.length
    parts.push(text.slice(offset, end).trim())
    offset = end
  }
  if (index === tokens.length) return parts
}

export async function splitLongSentence(text: string, generate: (prompt: string) => Promise<string>) {
  const result = parseAnswer(await generate(splitPrompt(text)))
  const order = String(result.choice).includes('2') ? ['split2', 'split1'] : ['split1', 'split2']
  for (const key of order) {
    const candidate = result[key]
    if (typeof candidate !== 'string') continue
    const parts = candidate.split(/\s*(?:\[\s*\/?br\s*\/?\]|<\s*br\s*\/?>)\s*/i)
    if (parts.length !== Math.ceil(wordCount(text) / maxWords)) continue
    const aligned = alignParts(text, parts)
    if (aligned) return aligned
  }
  const retry = parseAnswer(await generate(
    'Split this subtitle at ONE natural boundary near the middle. Prefer a comma or a new clause. '
    + 'Keep verbs and complements together. Return JSON {"left":"first half","right":"second half"}. '
    + 'Copy every word exactly once in order, no explanations.\nSubtitle: ' + text))
  if (typeof retry.left === 'string' && typeof retry.right === 'string') {
    return alignParts(text, [retry.left, retry.right]) ?? [text]
  }
  return [text]
}

export async function segmentCues(cues: VideoCue[], generate?: (texts: string[]) => Promise<string[][]>) {
  const rows = cues.flatMap(cue => timedParts(cue, clauses(cue.source)))
  if (!generate) return rows
  const long = rows.filter(row => wordCount(row.source) > maxWords)
  if (!long.length) return rows
  const results = await generate(long.map(row => row.source))
  const answers = new Map(long.map((row, i) => [row, results[i]]))
  return rows.flatMap(row => {
    const parts = answers.get(row)
    return parts ? timedParts(row, parts) : [row]
  })
}

export function speechSpans(log: string, duration: number) {
  const spans: Array<{ start: number; end: number }> = []
  let start = 0
  const add = (end: number) => {
    while (end - start > 24) {
      spans.push({ start, end: start + 20 })
      start += 20
    }
    // Match the 16 kHz PCM offsets used by the clip reader.
    if (Math.round(end * 16000) > Math.round(start * 16000)) spans.push({ start, end })
  }
  for (const match of log.matchAll(/silence_(start|end): ([-\d.]+)/g)) {
    const boundary = Math.max(0, Math.min(duration, Number(match[2])))
    if (match[1] === 'start') add(boundary)
    else start = boundary
  }
  add(duration)
  const joined: typeof spans = []
  for (const span of spans) {
    const previous = joined.at(-1)
    if (previous && span.end - previous.start < 24 && span.start - previous.end < 2) previous.end = span.end
    else joined.push(span)
  }
  return joined
}

export function speechLevels(levels: number[], samples: number, rate: number) {
  const spans: Array<{ start: number; end: number }> = []
  let start = -1
  let last = -1
  let threshold = -50
  function finish() {
    if (start >= 0 && start * 0.04 < samples / rate) {
      spans.push({ start: Math.max(0, start * 0.04 - 0.1), end: Math.min(samples / rate, last * 0.04 + 0.14) })
    }
    start = -1
  }
  for (let i = 0; i < levels.length; i++) {
    if (i % 1500 === 0) {
      const window = levels.slice(Math.max(0, i - 375), i + 1500).sort((a, b) => a - b)
      threshold = Math.max(-55, window[Math.floor(window.length * 0.9)] - 13)
    }
    if (levels[i] < threshold) continue
    if (i - last > 6) finish()
    if (start < 0) start = i
    // Bound ASR input at a local energy minimum when there is no clear pause.
    if (i - start >= 575) {
      let cut = i - 3
      for (let j = i - 125; j < i - 3; j++) if (levels[j] < levels[cut]) cut = j
      spans.push({ start: Math.max(0, start * 0.04 - 0.1), end: cut * 0.04 + 0.02 })
      start = cut + 3
    }
    last = i
  }
  finish()
  return spans
}
