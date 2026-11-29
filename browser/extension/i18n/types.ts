import type { en } from './locales/en'

type Widen<T> = T extends string ? string : { readonly [K in keyof T]: Widen<T[K]> }

export type BrowserDictionary = Widen<typeof en>
export type BrowserKey = keyof BrowserDictionary
