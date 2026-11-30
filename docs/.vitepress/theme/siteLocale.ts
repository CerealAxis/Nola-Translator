import { localeNames, type Locale } from './content'

export const defaultLocale: Locale = 'zh-CN'

export function localeOfPath(pathname: string, base: string): Locale {
  const first = pathname.slice(base.length).split('/')[0]
  if (first === 'vis') return 'zh-CN'
  return Object.hasOwn(localeNames, first) ? first as Locale : defaultLocale
}

export function homePath(locale: Locale, base: string): string {
  return locale === defaultLocale ? base : `${base}${locale}/`
}
