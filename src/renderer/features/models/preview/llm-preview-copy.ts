import { desktopDictionaries, type DesktopDictionary } from '../../../../shared/i18n/desktop'
import type { UiLanguage } from '../../../../shared/languages'

export const llmPreviewCopy = {
  'zh-CN': desktopDictionaries['zh-CN'].modelLlmPreview,
  'zh-TW': desktopDictionaries['zh-TW'].modelLlmPreview,
  'zh-HK': desktopDictionaries['zh-HK'].modelLlmPreview,
  en: desktopDictionaries.en.modelLlmPreview,
  ja: desktopDictionaries.ja.modelLlmPreview,
  ko: desktopDictionaries.ko.modelLlmPreview,
} satisfies Record<UiLanguage, DesktopDictionary['modelLlmPreview']>
