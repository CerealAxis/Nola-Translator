export function modelCardExcerpt(markdown: string): string {
  const content = markdown
    .replace(/^\uFEFF/, '')
    .replace(/^---\s*\r?\n[\s\S]*?\r?\n---\s*(?:\r?\n|$)/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
  const paragraphs = content.split(/\r?\n\s*\r?\n/)
    .map((paragraph) => paragraph.split(/\r?\n/)
      .filter((line) => !/^\s*(?:#{1,6}\s|\||https?:\/\/|\[.*\]:|[-=]{3,}\s*$)/.test(line))
      .join(' ').replace(/\s+/g, ' ').trim())
    .filter((paragraph) => paragraph.length >= 30 && !/^(?:Model card for|Table of contents|License:)/i.test(paragraph))
  return paragraphs.join(' ').slice(0, 600).trim()
}
