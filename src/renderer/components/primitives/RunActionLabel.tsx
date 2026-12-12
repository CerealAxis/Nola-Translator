import { Play, Square } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { useI18n } from '@/i18n'

export function RunActionLabel({ active = false, busy = false }: { active?: boolean; busy?: boolean }) {
  const { t } = useI18n()
  const Icon = busy ? Spinner : active ? Square : Play
  return <><Icon data-icon="inline-start" aria-hidden="true" />{t(active ? 'gateway.stop' : 'gateway.start')}</>
}
