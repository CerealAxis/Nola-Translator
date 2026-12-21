import { useEffect, useRef, useState } from 'react'
import { ChevronDown, FolderOpen } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { selectionSummary, useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import { CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogCloseButton } from '@/components/ui/dialog'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { notifyWarning } from '@/components/primitives/notify'
import { SettingSelect, SettingSwitch } from '../settings/SettingsControls'
import { SettingsRow } from '../settings/SettingsRow'
import { outputName, type VideoCommand } from '../../../shared/video-jobs'
import type { VideoCue } from '../../../shared/video-translation'
import { missing, subtitleFormats } from '../../../shared/video-subtitles'
import type { ProjectControls } from './useVideoProject'
import { videoText } from './video-text'

function OutputChoices<T extends string>({ id, label, options, value, onChange }: {
  id: string; label: string; options: { value: T; label: string }[]; value: T[]
  onChange: (next: T[]) => void
}) {
  const { t } = useI18n()
  const labels = options.filter(item => value.includes(item.value)).map(item => item.label)
  return <SettingsRow label={label}>
    <div className="select settings-control-field">
      <Select<T, true> multiple value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="settings-select-trigger" aria-label={label} title={labels.join(' · ')}>
          <SelectValue>{selectionSummary(t, labels) ?? '—'}</SelectValue>
        </SelectTrigger>
        <SelectContent className="settings-select-content" align="start" alignItemWithTrigger={false}>
          <SelectGroup>
            {options.map(item => <SelectItem className="settings-select-item" key={item.value} value={item.value}>{item.label}</SelectItem>)}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  </SettingsRow>
}

export function VideoExportDialog({ controls, mode, close, inspect, masked }: {
  controls: ProjectControls; mode: 'export' | 'render'; close: () => void
  inspect: { overflow: Set<string>; fonts: string[] }; masked: (row: VideoCue) => VideoCue
}) {
  const { project, command, report } = controls
  const { language, t } = useI18n()
  const l = videoText(language)
  const render = mode === 'render'
  const gaps = project.cues.filter(missing)
  const warned = useRef(false)
  useEffect(() => {
    if (!render || warned.current) return
    const overlaps = project.cues.filter((row, i) => project.cues[i - 1]?.end > row.start).length
    const warnings = [
      inspect.overflow.size && l('overflow') + ' ' + inspect.overflow.size,
      inspect.fonts.length && l('font') + ' ' + inspect.fonts.join(', '),
      overlaps && l('overlap') + ' ' + overlaps,
    ].filter(Boolean)
    if (warnings.length) {
      warned.current = true
      notifyWarning(l('video'), { description: warnings.join(' · ') })
    }
  }, [render, inspect, project.cues, l])
  const [modes, setModes] = useState([project.options.display])
  const [folder, setFolder] = useState('')
  const [format, setFormat] = useState<VideoCommand['format']>()
  const [fallback, setFallback] = useState(false)
  const [utf8, setUtf8] = useState(false)
  const [sending, setSending] = useState(false)
  const filenames = (name: string) => {
    const extension = render ? project.options.container.toLowerCase() : format ?? (/\.(vtt|ass|ssa|lrc|sbv)$/i.test(name) ? name.split('.').at(-1)! : 'srt')
    return (render ? ['video'] : modes).map(display => outputName(name, project.target, display, extension))
  }
  const pick = async () => {
    const result = await command({ action: 'folder' })
    if (result.path) setFolder(result.path)
    return result.path
  }
  const start = async () => {
    setSending(true)
    try {
      const path = folder || await pick()
      if (!path) return
      await command({ action: render ? 'render' : 'export', modes, folder: path, format, fallback, utf8 })
      close()
    } catch (error) { report(error) }
    finally { setSending(false) }
  }
  return <Dialog open onOpenChange={value => { if (!value) close() }}>
    <DialogContent size="wide" className="video-job-dialog">
      <DialogHeader><DialogTitle>{render ? l('video') : t('videoTranslation.save')}</DialogTitle><DialogCloseButton /></DialogHeader>
      <CardContent className="video-export-content flex min-h-0 flex-col overflow-x-hidden overflow-y-auto">
        <div>
          {!render && <>
            <SettingsRow label={l('format')}>
              <SettingSelect id="output-format" ariaLabel={l('format')} value={format ?? ''}
                options={[{ value: '', label: l('original') }, ...[...subtitleFormats, 'txt'].map(value => ({ value, label: value.toUpperCase() }))]}
                onChange={value => setFormat((value || undefined) as VideoCommand['format'])} />
            </SettingsRow>
            <OutputChoices id="video-output-modes" label={t('videoTranslation.display')} value={modes} onChange={setModes}
              options={(['source', 'target', 'both'] as const).map(value => ({ value, label: t(`videoTranslation.${value}`) }))} />
            <SettingsRow label={l('encoding')}>
              <SettingSelect id="output-encoding" ariaLabel={l('encoding')} value={utf8 ? 'utf8' : 'original'}
                options={[{ value: 'original', label: l('original') }, { value: 'utf8', label: 'UTF-8' }]}
                onChange={value => setUtf8(value === 'utf8')} />
            </SettingsRow>
            {modes.includes('target') && <SettingsRow label={l('fallback')}>
              <SettingSwitch ariaLabel={l('fallback')} isSelected={fallback} onChange={setFallback} />
            </SettingsRow>}
          </>}
          <SettingsRow label={l('outputFolder')}>
            <InputGroup className="settings-path-input">
              <InputGroupInput readOnly aria-label={l('outputFolder')} value={folder} title={folder}
                placeholder={l('folder')} className="cursor-pointer" onClick={() => void pick().catch(report)} />
              <InputGroupAddon align="inline-end">
                <Button variant="bare" size="icon-sm" tooltip={l('folder')} aria-label={l('folder')} onClick={() => void pick().catch(report)}>
                  <FolderOpen />
                </Button>
              </InputGroupAddon>
            </InputGroup>
          </SettingsRow>
          <SettingsRow label={l('outputs')} desc={render && project.options.embed === 'soft' && t('videoTranslation.softHint')} descriptionTooltip>
            <div className="grid min-w-0 text-end">
              {filenames(project.name).map(name => <span key={name} className="truncate" title={name}>{name}</span>)}
            </div>
          </SettingsRow>
        </div>
        {!!gaps.length && <Collapsible>
          <CollapsibleTrigger className="video-section">{l('missing')} {gaps.length}<ChevronDown className="ms-auto size-4" /></CollapsibleTrigger>
          <CollapsibleContent>{project.cues.map((row, index) => missing(row) && <div key={row.id} className="type-muted">#{row.line ?? index + 1} · {masked(row).source}</div>)}</CollapsibleContent>
        </Collapsible>}
      </CardContent>
      <DialogFooter>
        <Button variant="secondary" onClick={close}>{t('common.cancel')}</Button>
        <Button disabled={!modes.length || sending || render && project.options.dub && !project.cues.some(row => row.target.trim())} onClick={() => void start()}>
          {render ? l('video') : t('videoTranslation.save')}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
