export type DocumentEntry = {
  file: File
  range: string
  page: number
  translations: Record<number, string>
  drafts?: Record<string, Record<number, string>>
  completedRanges?: Record<string, string | undefined>
  complete?: boolean
}
