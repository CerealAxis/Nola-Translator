import HuggingFace from '@lobehub/icons/es/HuggingFace/components/Color'
import ModelScope from '@lobehub/icons/es/ModelScope/components/Color'
import type { ReactNode } from 'react'
import { useI18n } from '@/i18n'
import { TabsList, TabsRoot, TabsTrigger } from '@/components/ui'
import type { ModelDownloadSource } from '@/bridge'
import type { DownloadSourceOption } from '../../../shared/model-download-sources'

export interface DownloadSourceTabsProps {
  options: readonly DownloadSourceOption[]
  value: ModelDownloadSource | 'auto'
  onValueChange: (source: ModelDownloadSource | 'auto') => void
  ariaLabel: string
  getLabel: (option: DownloadSourceOption) => ReactNode
}

export function DownloadSourceTabs({ options, value, onValueChange, ariaLabel, getLabel }: DownloadSourceTabsProps) {
  const { t } = useI18n()
  return (
    <TabsRoot value={value} onValueChange={source => {
      if (source) onValueChange(source as ModelDownloadSource | 'auto')
    }}>
      <TabsList className="models-family-dialog__sources" aria-label={ariaLabel}>
        <TabsTrigger value="auto">{t('settings.pytorchWheelMirrorAuto')}</TabsTrigger>
        {options.map(option => <TabsTrigger key={option.source} value={option.source}>
          {option.source === 'modelscope' ? <ModelScope aria-hidden="true" /> : <HuggingFace aria-hidden="true" />}
          {getLabel(option)}
        </TabsTrigger>)}
      </TabsList>
    </TabsRoot>
  )
}
