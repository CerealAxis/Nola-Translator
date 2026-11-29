import { useI18n } from '@/i18n'
import type { DesktopDictionary, DesktopTranslationKey } from '../../../shared/i18n/desktop'

export type ComicPrototypeText = keyof DesktopDictionary['comicPrototype']

export function useComicPrototypeText() {
  const { t } = useI18n()
  return (key: ComicPrototypeText): string => t(`comicPrototype.${key}` as DesktopTranslationKey)
}
