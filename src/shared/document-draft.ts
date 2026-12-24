export type DocumentEntry<Source = File> = {
  file: Source
  range: string
  page: number
  translations: Record<number, string>
  drafts?: Record<string, Record<number, string>>
  completedRanges?: Record<string, string | undefined>
  complete?: boolean
}

export interface DocumentDraftSession<Source = File> {
  files: DocumentEntry<Source>[]
  selected: number
  source: string
  target: string
  model: string
  context: boolean
  original: boolean
  output: string
}

export interface StoredDocumentFile {
  id: string
  name: string
  size: number
  type: string
  lastModified: number
}

export interface DocumentDraftStorage {
  load(): Promise<DocumentDraftSession<StoredDocumentFile> | { files: [] } | null>
  save(state: DocumentDraftSession<StoredDocumentFile>): Promise<void>
  readFile(id: string, offset: number): Promise<string>
  writeFile(id: string, size: number, offset: number, data: string): Promise<void>
}
