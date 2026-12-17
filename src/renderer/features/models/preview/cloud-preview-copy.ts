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
  const { t, language } = useI18n()
  const copy = useCloudPreviewCopy()
  return (service: Service) => {
    const name = service === 'aliyun' ? t('settings.providerAliyun')
      : service.startsWith('doubao-') && !language.startsWith('zh') ? 'Doubao'
      : templates[service].name || copy('custom')
    return name.replace(/(?:\s*\(API\)|\s+API)$/i, '').replaceAll('_', ' ') + '(API)'
  }
}

export function speechFieldLabel(language: UiLanguage, field: string) {
  return Object.prototype.hasOwnProperty.call(desktopDictionaries.en.modelSpeechFields, field)
    ? desktopText(language, `modelSpeechFields.${field}`)
    : field
}
