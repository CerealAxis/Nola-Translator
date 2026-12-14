import { randomUUID } from 'node:crypto'
import type { DirectModelRequest, DirectModelResult } from '../shared/agent-workspace'
import type { DirectModelServices } from './direct-model'

// Each line belongs to one parser unit. A model merging two lines must never shift subsequent cells.
export async function translateDocument(
  request: DirectModelRequest,
  infer: NonNullable<DirectModelServices['inferModel']>,
  signal: AbortSignal,
): Promise<DirectModelResult> {
  const { documentContext, text = '', ...model } = request
  const lines = text.split('\n')
  const output = [...lines]
  const translate = async (input: string) => {
    signal.throwIfAborted()
    const result = await infer({ ...model, id: randomUUID(), text: input }, signal)
    signal.throwIfAborted()
    if (!result.text.trim()) throw new Error('DOCUMENT_EMPTY_RESULT')
    return result.text.trim()
  }
  const write = (i: number, value: string) => {
    output[i] = lines[i].replace(/\S[\s\S]*\S|\S/, () => value.replace(/[\r\n]+/g, ' '))
  }
  for (let i = 0; i < lines.length;) {
    const first = lines[i].trim()
    if (!first || !/\p{L}/u.test(first)) { i++; continue }
    if (first.length > 1800) {
      let rest = first
      const parts = []
      while (rest.length > 1800) {
        const candidate = rest.slice(0, 1800)
        const stop = Math.max(candidate.lastIndexOf('。'), candidate.lastIndexOf('. '), candidate.lastIndexOf(' '))
        const end = stop > 900 ? stop + 1 : /[\uD800-\uDBFF]$/.test(candidate) ? 1799 : 1800
        parts.push(await translate(rest.slice(0, end)))
        rest = rest.slice(end).trimStart()
      }
      if (rest) parts.push(await translate(rest))
      write(i++, parts.join(' '))
      continue
    }
    const group = [first]
    let length = first.length
    while (documentContext && group.length < 8) {
      const next = lines[i + group.length]?.trim()
      if (!next || !/\p{L}/u.test(next) || length + next.length > 1800) break
      group.push(next)
      length += next.length + 1
    }
    const result = await translate(group.join('\n'))
    const parts = result.split(/\r?\n/)
    if (group.length === 1) write(i++, result)
    else if (parts.length === group.length && parts.every(part => part.trim())) {
      for (const part of parts) write(i++, part.trim())
    } else {
      for (const part of group) write(i++, await translate(part))
    }
  }
  return { text: output.join('\n') }
}
