import type { UiLanguage } from '@/i18n'

const LEGAL_DOCUMENTS = [
  ['terms', 'user-agreement'],
  ['privacy', 'privacy-policy'],
  ['billing', 'billing'],
  ['acceptableUse', 'acceptable-use'],
] as const

export function getLegalDocuments(language: UiLanguage) {
  return LEGAL_DOCUMENTS.map(([key, path]) => ({
    key,
    href: `https://docs.nolax.org/${language}/legal/${path}`,
  }))
}
