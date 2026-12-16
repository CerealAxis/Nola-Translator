export interface ParsedDocument {
  protectedCount?: number
  rejectedCount?: () => number
  chunks: string[]
  exportFile: (translations: Record<number, string>, bilingual: boolean) => Promise<Blob>
}

export type Values = (index: number) => string | undefined
export type Replacement = (values: Values) => string | undefined

export function translatable(text: string) {
  return /\p{L}/u.test(text) && !/^(?:https?:\/\/|mailto:|www\.|[\w.+%-]+@)\S+$/i.test(text.trim())
}

// One public line per translatable segment. Separators and protected data stay in the file.
export class DocumentUnits {
  private readonly pages: number[][] = [[]]
  private readonly source: string[] = []

  nextPage() {
    this.pages.push([])
  }

  add(text: string) {
    const index = this.source.push(text) - 1
    this.pages[this.pages.length - 1].push(index)
    return index
  }

  lines(text: string): Replacement {
    const parts = text.split(/(\r\n|\n|\r)/)
    const indexes = parts.map(part => translatable(part) ? this.add(part.trim()) : -1)
    return values => {
      if (!indexes.some(index => values(index) !== undefined)) return undefined
      return parts.map((part, i) => {
        const translated = values(indexes[i])
        return translated === undefined ? part : part.replace(/\S.*\S|\S/u, () => translated)
      }).join('')
    }
  }

  finish(write: (values: Values) => Promise<Blob>, paginate = false): ParsedDocument {
    const pages: number[][] = []
    for (const page of this.pages) {
      let batch: number[] = []
      let size = 0
      for (const id of page) {
        if (paginate && size && size + this.source[id].length > 4000) {
          pages.push(batch)
          batch = []
          size = 0
        }
        batch.push(id)
        size += this.source[id].length + 1
      }
      pages.push(batch)
    }
    return {
      chunks: pages.map(page => page.map(id => this.source[id]).join('\n')),
      exportFile: async (translations, bilingual) => {
        const output = new Map<number, string>()
        pages.forEach((page, i) => {
          const value = translations[i]
          if (!value?.trim()) return
          const lines = value.split(/\r\n|\r|\n/)
          if (lines.length !== page.length) throw new Error('DOCUMENT_LINE_COUNT')
          lines.forEach((line, j) => {
            const id = page[j]
            if (line.trim() && this.source[id].trim()) {
              output.set(id, bilingual ? this.source[id] + ' / ' + line.trim() : line.trim())
            }
          })
        })
        return write(id => output.get(id))
      },
    }
  }
}
