import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Minus, PanelRight, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useI18n } from '@/i18n'

export type ReaderZoom = number | 'page' | 'width'

function ComicToolbarValue({ label, value, suffix, onCommit }: {
  label: string
  value: number
  suffix: string
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const editing = draft !== null

  useLayoutEffect(() => {
    if (editing) input.current?.select()
  }, [editing])

  return <Input
    ref={input}
    className="comic-toolbar-edit"
    aria-label={label}
    type="text"
    inputMode="numeric"
    spellCheck={false}
    value={draft ?? `${value}${suffix}`}
    onMouseDown={event => {
      if (event.button === 0 && !editing) {
        event.preventDefault()
        event.currentTarget.focus()
      }
    }}
    onFocus={() => setDraft(String(value))}
    onChange={event => setDraft(event.currentTarget.value)}
    onBlur={event => {
      const text = event.currentTarget.value.trim()
      const number = Number(text)
      if (editing && /^\d+$/.test(text) && Number.isSafeInteger(number)) onCommit(number)
      setDraft(null)
    }}
    onKeyDown={event => {
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (event.key === 'Escape') event.currentTarget.value = ''
        event.currentTarget.blur()
      }
    }}
  />
}

export function ReaderControls({ scale, setZoom, pageIndex, pageCount, jump }: {
  scale: number
  setZoom: (value: ReaderZoom) => void
  pageIndex: number
  pageCount: number
  jump: (index: number) => void
}) {
  const { t } = useI18n()
  const [zoomMenu, setZoomMenu] = useState(false)
  return (
    <div className="comic-toolbar-center">
      <div className="comic-toolbar-group comic-toolbar-controls">
        <Button
          variant="bare"
          size="icon-sm"
          aria-label={t('suite.comicZoomOut')}
          onClick={() => setZoom(Math.max(0.1, scale / 1.2))}
        >
          <Minus />
        </Button>
        <ComicToolbarValue
          label={t('suite.comicZoomValue')}
          value={Math.max(10, Math.round(scale * 100))}
          suffix="%"
          onCommit={value => setZoom(Math.min(8, Math.max(0.1, value / 100)))}
        />
        <Button
          variant="bare"
          size="icon-sm"
          aria-label={t('suite.comicZoomIn')}
          onClick={() => setZoom(Math.min(8, scale * 1.2))}
        >
          <Plus />
        </Button>
        <Popover open={zoomMenu} onOpenChange={setZoomMenu}>
          <PopoverTrigger
            render={
              <Button
                variant="bare"
                size="icon-sm"
                aria-label={t('suite.comicZoomMode')}
              />
            }
          >
            <PanelRight />
          </PopoverTrigger>
          <PopoverContent className="comic-action-menu">
            {(['width', 'page', 1] as const).map((value) => (
              <Button
                key={value}
                variant="bare"
                size="sm"
                onClick={() => {
                  setZoom(value)
                  setZoomMenu(false)
                }}
              >
                {t(
                  value === 'width'
                    ? 'suite.comicFitWidth'
                    : value === 'page'
                      ? 'suite.comicFitPage'
                      : 'suite.comicOriginalScale',
                )}
              </Button>
            ))}
          </PopoverContent>
        </Popover>
      </div>
      <div className="comic-toolbar-group comic-toolbar-controls">
        <Button
          variant="bare"
          size="icon-sm"
          aria-label={t('suite.previous')}
          disabled={pageIndex === 0}
          onClick={() => jump(pageIndex - 1)}
        >
          <ChevronLeft />
        </Button>
        <ComicToolbarValue
          label={t('suite.comicJumpToPage')}
          value={pageIndex + 1}
          suffix={`/${pageCount}`}
          onCommit={value => jump(value - 1)}
        />
        <Button
          variant="bare"
          size="icon-sm"
          aria-label={t('suite.next')}
          disabled={pageIndex >= pageCount - 1}
          onClick={() => jump(pageIndex + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  )
}
