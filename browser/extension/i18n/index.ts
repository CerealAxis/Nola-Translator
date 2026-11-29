import type { UiLanguage } from '../../../src/shared/languages'
import { en } from './locales/en'
import { ja } from './locales/ja'
import { ko } from './locales/ko'
import { zhCN } from './locales/zh-CN'
import { zhHK } from './locales/zh-HK'
import { zhTW } from './locales/zh-TW'
import type { BrowserDictionary } from './types'

export type { BrowserDictionary, BrowserKey } from './types'
export { en, ja, ko, zhCN, zhHK, zhTW }

export const browserDictionaries: Record<UiLanguage, BrowserDictionary> = {
  en,
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  'zh-HK': zhHK,
  ko,
  ja,
}
