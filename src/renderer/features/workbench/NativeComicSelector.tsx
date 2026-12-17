import { EmptyState } from '@/components/ui/empty'
import { useEffect, useState } from 'react'
import { Library, Check } from 'lucide-react'
import { ComposerMenuItem, ComposerModelTrigger } from '@/components/assistant-ui/native/composer'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { TooltipHint, TooltipProvider } from '@/components/ui/tooltip'
import { getBridge } from '@/store'
import { useI18n } from '@/i18n'
import { notifyError } from '@/components/primitives/notify'
import type { ComicProjectSummary } from '../../../shared/comic'

export function NativeComicSelector({ active = true, value, disabled, onChange }: { active?: boolean; value: string | null; disabled: boolean; onChange: (projectId: string | null) => void }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [books, setBooks] = useState<ComicProjectSummary[]>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => { if (!active) setOpen(false) }, [active])
  useEffect(() => {
    if (!open) return
    let live = true
    const list = getBridge()?.app.listComics
    setBooks(undefined); setFailed(false)
    const report = (cause: unknown) => {
      if (!live) return
      setFailed(true)
      notifyError(t('suite.actionFailed'), { cause, action: { label: t('suite.retry'), onPress: () => setAttempt(value => value + 1) } })
    }
    if (!list) { report(new Error('Comic list unavailable')); return }
    void list().then(value => { if (live) setBooks(value) }).catch(report)
    return () => { live = false }
  }, [open, attempt, t])
  const select = (projectId: string | null) => { onChange(projectId); setOpen(false) }
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger render={<ComposerModelTrigger model={value ? books?.find(book => book.id === value)?.title ?? t('suite.comicContext') : t('suite.noComicContext')} open={open} disabled={disabled && !value} aria-label={t('suite.comicContext')} />} />
    <PopoverContent side="top" align="start" className="max-h-80 max-w-[calc(100vw-1rem)] gap-0.5 overflow-y-auto p-1.5">
      <ComposerMenuItem active={!value} aria-pressed={!value} onClick={() => select(null)}><span className="flex-1 text-start">{t('suite.noComicContext')}</span>{!value && <Check className="size-3.5" aria-hidden="true" />}</ComposerMenuItem>
      {failed ? null : !books ? <p className="px-2.5 py-2 type-body text-muted-foreground">{t('common.loading')}</p> : !books.length ? <EmptyState icon={Library} label={t('suite.emptyBookshelf')} /> : <TooltipProvider>
        {books.map(book => <TooltipHint key={book.id} content={book.title} disabledTrigger={disabled}>
          <ComposerMenuItem active={value === book.id} aria-pressed={value === book.id} disabled={disabled} onClick={() => select(book.id)}>
            <span className="min-w-0 flex-1 truncate text-start">{book.title}</span>
            <span className="shrink-0 whitespace-nowrap type-muted text-muted-foreground tabular-nums">{t('suite.pages', { count: book.pageCount })}</span>
            {value === book.id && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
          </ComposerMenuItem>
        </TooltipHint>)}
      </TooltipProvider>}
    </PopoverContent>
  </Popover>
}
