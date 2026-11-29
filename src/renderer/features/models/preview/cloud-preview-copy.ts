import { useI18n } from '@/i18n'
import { desktopDictionaries, desktopText, type DesktopDictionary, type DesktopTranslationKey } from '../../../../shared/i18n/desktop'
import type { UiLanguage } from '../../../../shared/languages'
import { templates, type Service } from './cloud-preview-data'

type CloudPreviewKey = keyof DesktopDictionary['modelCloudPreview']

export function useCloudPreviewCopy() {
  const { t } = useI18n()
  return (key: CloudPreviewKey) => t(`modelCloudPreview.${key}` as DesktopTranslationKey)
}
export function useCloudTemplateName() {
  const { t } = useI18n()
  const copy = useCloudPreviewCopy()
  return (service: Service) => service === 'aliyun' ? t('settings.providerAliyun') : templates[service].name || copy('custom')
}

export function speechFieldLabel(language: UiLanguage, field: string) {
  return Object.prototype.hasOwnProperty.call(desktopDictionaries.en.modelSpeechFields, field)
    ? desktopText(language, `modelSpeechFields.${field}`)
    : field
}
