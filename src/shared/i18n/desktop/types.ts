import type { zhCN } from './locales/zh-CN'

type Widen<T> = T extends string
  ? string
  : { readonly [K in keyof T]: Widen<T[K]> }

export type DesktopDictionary = Widen<typeof zhCN>

export type DesktopTranslationKey<T = DesktopDictionary> = T extends string
  ? never
  : { [K in keyof T & string]: T[K] extends string ? K : `${K}.${DesktopTranslationKey<T[K]>}` }[keyof T & string]

export type DesktopTranslationVars = Readonly<Record<string, string | number>>
