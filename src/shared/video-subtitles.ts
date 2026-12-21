import type { VideoCue, VideoOptions } from './video-translation'

export const subtitleFormats = ['srt', 'vtt', 'ass', 'ssa', 'sbv', 'lrc'] as const
export const subtitleEncodings = ['utf-8', 'utf-16le', 'utf-16be', 'gbk', 'shift_jis'] as const
export type SubtitleFormat = typeof subtitleFormats[number]
type Display = VideoOptions['display']
type Block = { first: number; last: number; body: number; prefix: string; timing: string; text: string }
export interface SubtitleDocument {
  format: SubtitleFormat
  encoding: string
  raw: string
  blocks: Block[]
  cues: VideoCue[]
  issues: number[]
}

export function decodeSubtitle(bytes: Uint8Array, preferred?: string) {
  const decode = (encoding: string) => {
    const raw = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes)
    if (raw.includes('\0')) throw new Error('SUBTITLE_ENCODING')
    return { raw, encoding }
  }
  if (preferred) return decode(preferred)
  if (bytes[0] === 255 && bytes[1] === 254 || bytes[1] === 0) return decode('utf-16le')
  if (bytes[0] === 254 && bytes[1] === 255 || bytes[0] === 0) return decode('utf-16be')
  try { return decode('utf-8') } catch {
    const candidates = ['gbk', 'shift_jis'].flatMap(key => {
      try {
        const value = decode(key)
        const score = (value.raw.match(/[\u3040-\u30ff]/g)?.length ?? 0) * 2
          - (value.raw.match(/[\uff61-\uff9f\ue000-\uf8ff]/g)?.length ?? 0)
        return [{ ...value, score }]
      } catch { return [] }
    })
    if (!candidates.length) throw new Error('SUBTITLE_ENCODING')
    return candidates.sort((a, b) => b.score - a.score)[0]
  }
}

export function parseTime(value: string) {
  if (!/^(?:(?:\d+:[0-5]?\d|\d+):)?[0-5]?\d(?:[,.]\d{1,3})?$/.test(value)
    && !/^\d+(?:\.\d{1,3})?$/.test(value)) return NaN
  return value.replace(',', '.').split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
}

export function timestamp(seconds: number, format = 'srt') {
  const ass = format === 'ass' || format === 'ssa'
  const precision = ass ? 100 : 1000
  const units = Math.round(seconds * precision)
  const total = Math.floor(units / precision)
  const pad = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(total / 3600)
  const hm = format === 'lrc' ? pad(Math.floor(total / 60))
    : (ass || format === 'sbv' ? String(hours) : pad(hours)) + ':' + pad(Math.floor(total / 60) % 60)
  return hm + ':' + pad(total % 60) + (format === 'srt' ? ',' : '.') + String(units % precision).padStart(ass ? 2 : 3, '0')
}

const tags = /<(?:(?:\/?[a-z][^<>]*)|(?:\d[\d:.]+))>|\{\\[^}]*\}/gi
const lrcTags = /^(?:\[\d+:\d{2}(?:[.:]\d{1,3})?\])+/
const plain = (text: string) => text.replace(tags, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

function detect(raw: string): SubtitleFormat {
  if (/^WEBVTT\b/.test(raw.trimStart())) return 'vtt'
  if (/^Dialogue\s*:/im.test(raw)) return /^\[V4 Styles\]|^Dialogue:\s*Marked=/im.test(raw) ? 'ssa' : 'ass'
  if (/^\d+:\d+:\d+\.\d+,\d+:/m.test(raw)) return 'sbv'
  if (/^\[\d+:\d\d[.:\]]/m.test(raw)) return 'lrc'
  return 'srt'
}

export function parseSubtitles(input: string | Uint8Array, encoding?: string): SubtitleDocument {
  const decoded = typeof input === 'string' ? { raw: input, encoding: encoding ?? 'utf-8' } : decodeSubtitle(input, encoding)
  const { raw } = decoded
  const content = raw.replace(/^\ufeff/, '')
  const format = detect(content)
  const lines = content.split(/\r\n?|\n/)
  const issues: number[] = []
  const blocks: Block[] = []
  const cues: VideoCue[] = []
  function add(block: Block, start: number, end: number, protectedLine = false, suffix = '') {
    if (!(end > start && start >= 0 && Number.isFinite(end))) {
      if (issues.at(-1) !== block.first + 1) issues.push(block.first + 1)
      return
    }
    const id = 'line-' + block.first + suffix
    const source = protectedLine && /\\p[1-9]/i.test(block.text) ? '' : plain(block.text)
    cues.push({ id, start, end, source, target: '', line: block.body + 1, protected: protectedLine || undefined })
    blocks.push(block)
  }
  let fields = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text']
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) continue
    if (format === 'ass' || format === 'ssa') {
      if (/^Format:.*\bStart\b.*\bText\s*$/i.test(line)) fields = line.slice(7).toLowerCase().split(',').map(v => v.trim())
      if (!/^Dialogue\s*:/i.test(line)) continue
      const parts = line.split(',')
      if (parts.length < fields.length) { issues.push(i + 1); continue }
      const text = parts.slice(fields.length - 1).join(',')
      const prefix = line.slice(0, line.length - text.length)
      const locked = /\{[^}]*\\(?:[kK][fot]?\s*\d|p\s*[1-9])/.test(text)
      add({ first: i, last: i, body: i, prefix, text, timing: prefix },
        parseTime(parts[fields.indexOf('start')]?.trim() ?? ''), parseTime(parts[fields.indexOf('end')]?.trim() ?? ''), locked)
      continue
    }
    if (format === 'lrc') {
      const prefix = line.match(lrcTags)?.[0]
      if (!prefix) { if (!/^\[[a-z]+:/i.test(line)) issues.push(i + 1); continue }
      const text = line.slice(prefix.length)
      const timings = prefix.match(/\[[^\]]+\]/g) ?? []
      for (const [index, timing] of timings.entries()) {
        const start = parseTime(timing.slice(1, -1).replace(/^(\d+:\d+):/, '$1.'))
        add({ first: i, last: i, body: i, prefix: timing, text, timing }, start, start + 3,
          false, timings.length > 1 ? '-' + index : '')
      }
      continue
    }
    const first = i
    while (i + 1 < lines.length && lines[i + 1].trim()) i++
    if (format === 'vtt' && /^(WEBVTT|NOTE|STYLE|REGION)\b/.test(line)) continue
    const at = format !== 'sbv' && !line.includes('-->') ? first + 1 : first
    const timing = lines[at]?.trim() ?? ''
    const parts = timing.split(format === 'sbv' ? /,/ : /\s*-->\s*/)
    if (at >= i || parts.length !== 2) { issues.push(first + 1); continue }
    add({ first, last: i, body: at + 1, prefix: '', text: lines.slice(at + 1, i + 1).join('\n'), timing },
      parseTime(parts[0]), parseTime(parts[1].split(/\s/)[0]))
  }
  if (format === 'lrc') {
    const timeline = cues.map((cue, i) => ({ cue, block: blocks[i] })).sort((a, b) => a.cue.start - b.cue.start)
    let nextStart: number | undefined
    for (let i = timeline.length - 2; i >= 0; i--) {
      const { cue } = timeline[i]
      const next = timeline[i + 1].cue.start
      if (next > cue.start) nextStart = next
      if (nextStart !== undefined) cue.end = nextStart
    }
    return { ...decoded, format, cues: timeline.map(row => row.cue), issues, blocks: timeline.map(row => row.block) }
  }
  return { ...decoded, format, cues, issues, blocks }
}

export function restoreLrcRepeats(doc: SubtitleDocument, cues: VideoCue[]) {
  if (doc.format !== 'lrc') return cues
  const repeats = new Map<string, VideoCue[]>()
  for (const cue of doc.cues) {
    const legacyId = /^line-\d+(?=-\d+$)/.exec(cue.id ?? '')?.[0]
    if (!legacyId) continue
    const group = repeats.get(legacyId) ?? []
    group.push(cue)
    repeats.set(legacyId, group)
  }
  if (!cues.some(cue => cue.id && repeats.has(cue.id))) return cues
  return cues.flatMap(cue => {
    if (!cue.id) return cue
    const group = repeats.get(cue.id)
    const first = group?.find(row => row.id === cue.id + '-0')
    if (!group || !first) return cue
    return group.map(row => row === first ? {
      ...cue, id: row.id, end: cue.start === first.start ? Math.min(cue.end, first.end) : cue.end,
    } : { ...cue, id: row.id, start: row.start, end: row.end })
  }).sort((a, b) => a.start - b.start)
}

export function captionText(cue: VideoCue, display: Display, targetFirst = false) {
  const target = missing(cue) ? '' : cue.target
  if (display !== 'both') return display === 'target' ? target : cue.source
  return (targetFirst ? [target, cue.source] : [cue.source, target]).filter(Boolean).join('\n')
}

export function translatable(cue: VideoCue) {
  return !cue.protected && /[\p{L}\p{N}]/u.test(cue.source)
}

export function missing(cue: VideoCue) {
  return translatable(cue) && !cue.keepEmpty && !cue.target.replace(/[\s\u200b-\u200d\ufeff]/g, '')
}

function escapeText(value: string, format: string) {
  if (format === 'ass' || format === 'ssa') return value.replace(/\\/g, '\\\u2060').replace(/[{}]/g, '\\$&').replace(/\r\n?|\n/g, '\\N')
  if (format === 'lrc') return value.replace(/\n/g, ' / ')
  if (format === 'sbv' || format === 'txt') return value
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function styledText(value: string, original: string, format: string) {
  const tokens = [...original.matchAll(tags)]
  if (!tokens.length) return escapeText(value, format)
  const size = plain(original).length || 1
  const segments = Array.from(value)
  let cursor = 0, out = ''
  for (const match of tokens) {
    const position = Math.round(plain(original.slice(0, match.index)).length / size * segments.length)
    out += escapeText(segments.slice(cursor, position).join(''), format) + match[0]
    cursor = position
  }
  return out + escapeText(segments.slice(cursor).join(''), format)
}

export function writeSubtitles(doc: SubtitleDocument | undefined, cues: VideoCue[], display: Display, format: string = doc?.format ?? 'srt',
  targetFirst = false) {
  if (doc?.format === 'lrc') cues = restoreLrcRepeats(doc, cues)
  const ass = format === 'ass' || format === 'ssa'
  const textFor = (cue: VideoCue) => captionText(cue, display, targetFirst)
  if (format === 'txt') return cues.map(textFor).filter(s => s.trim()).join('\n')
  const make = (cue: VideoCue, index: number) => {
    const text = escapeText(textFor(cue), format)
    const start = timestamp(cue.start, format), end = timestamp(cue.end, format)
    if (ass) return 'Dialogue: ' + (format === 'ssa' ? 'Marked=0' : '0') + ',' + start + ',' + end + ',Default,,0,0,0,,' + text
    if (format === 'lrc') return '[' + start + ']' + text
    if (format === 'sbv') return start + ',' + end + '\n' + text
    return (format === 'srt' ? (index + 1) + '\n' : '') + start + ' --> ' + end + '\n' + text
  }
  if (doc?.format === 'lrc' && format === 'lrc') {
    const lines = doc.raw.replace(/^\ufeff/, '').split(/(\r\n?|\n)/)
    const eol = lines[1] ?? '\n'
    const originals = new Map(doc.cues.map((cue, i) => [cue.id, { cue, block: doc.blocks[i] }]))
    const lyricLines = [...new Set(doc.blocks.map(block => block.first))].sort((a, b) => a - b)
    const rendered: string[] = []
    for (const cue of [...cues].sort((a, b) => a.start - b.start)) {
      const original = originals.get(cue.id)
      if (!original) {
        if (textFor(cue).trim()) rendered.push(make(cue, 0))
        continue
      }
      const { block } = original
      const prefix = cue.start === original.cue.start ? block.prefix : '[' + timestamp(cue.start, format) + ']'
      if (cue.source === original.cue.source && (display === 'source' || display === 'both' && !cue.target)) {
        rendered.push(prefix + block.text)
        continue
      }
      if (!textFor(cue).trim()) continue
      const src = cue.source === original.cue.source ? block.text : styledText(cue.source, block.text, format)
      const tgt = cue.target.trim() ? styledText(captionText(cue, 'target'), block.text, format) : ''
      const texts = display === 'both' ? (targetFirst ? [tgt, src] : [src, tgt]) : [display === 'source' ? src : tgt]
      rendered.push(prefix + texts.filter(value => plain(value).trim()).join(' / '))
    }
    for (const [index, line] of lyricLines.entries()) {
      lines[line * 2] = index === lyricLines.length - 1 ? rendered.slice(index).join(eol) : rendered[index] ?? ''
    }
    const content = lines.join('')
    const output = (doc.raw.startsWith('\ufeff') ? '\ufeff' : '') + content
    if (lyricLines.length || !rendered.length) return output
    return output + (content && !content.endsWith(eol) ? eol : '') + rendered.join(eol)
  }
  if (doc && format === doc.format) {
    const lines = doc.raw.replace(/^\ufeff/, '').split(/(\r\n?|\n)/)
    const lookup = new Map(doc.cues.map((cue, index) => [cue.id, index]))
    const result: string[] = [doc.raw.startsWith('\ufeff') ? '\ufeff' : '']
    const eol = lines[1] ?? '\n'
    const sep = ass ? eol : eol.repeat(2)
    const existing = new Set(cues.map(row => row.id))
    for (const [index, row] of doc.cues.entries()) {
      if (existing.has(row.id)) continue
      const block = doc.blocks[index]
      lines.fill('', block.first * 2, block.last * 2 + 1)
    }
    let cursor = 0
    let written = 0
    let newRows: string[] = []
    for (const cue of cues) {
      const idx = lookup.get(cue.id)
      if (idx === undefined) {
        if (textFor(cue).trim()) newRows.push(make(cue, written++).replaceAll('\n', eol))
        continue
      }
      const block = doc.blocks[idx], original = doc.cues[idx]
      const from = 2 * block.first, to = 2 * block.last + 1
      result.push(lines.slice(cursor, from).join(''))
      if (newRows.length) { result.push(newRows.join(sep) + sep); newRows = [] }
      cursor = to
      const unchanged = cue.start === original.start && cue.end === original.end
      const preserve = cue.source === original.source &&
        (cue.protected || unchanged && (display === 'source' || display === 'both' && !cue.target))
      if (!(preserve || textFor(cue).trim())) continue
      const bodyStart = format === 'srt' ? 2 * (block.body - 1) : from
      if (format === 'srt') result.push(String(++written) + eol)
      if (preserve) {
        result.push(lines.slice(bodyStart, to).join(''))
        continue
      }
      let header = lines.slice(bodyStart, block.body * 2).join('') + block.prefix
      if (!unchanged) {
        let count = 0
        const next = block.timing.replace(/\d+(?::\d+){0,2}(?:[.,]\d{1,3})?/g, value => {
          if (ass && !value.includes(':') || count > 1) return value
          return timestamp(count++ ? cue.end : cue.start, format)
        })
        header = header.replace(block.timing, next)
      }
      const src = original.source === cue.source ? block.text : styledText(cue.source, block.text, format)
      const tgt = styledText(captionText(cue, 'target'), block.text, format)
      const texts = display === 'both' ? (targetFirst ? [tgt, src] : [src, tgt]) : [display === 'source' ? src : tgt]
      result.push(header + texts.filter(value => plain(value).trim()).join(ass ? '\\N' : '\n').replaceAll('\n', eol))
    }
    if (newRows.length) result.push(sep + newRows.join(sep))
    result.push(lines.slice(cursor).join(''))
    return result.join('')
  }
  const header = format === 'vtt' ? 'WEBVTT\n\n' : ass
    ? '[Script Info]\nScriptType: ' + (format === 'ssa' ? 'v4.00' : 'v4.00+') + '\n[Events]\nFormat: ' +
      (format === 'ssa' ? 'Marked' : 'Layer') + ', Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n' : ''
  return header + cues.filter(row => textFor(row).trim()).map(make).join(ass || format === 'lrc' ? '\n' : '\n\n')
}
