import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useI18n } from '@/i18n'
import { GlassBackdrop } from '@/components/primitives/GlassBackdrop'
import { desktopPalette } from '../../../../shared/desktop-appearance'
import { desktopThemeBaseId, desktopThemePalette, type AppearancePrefs } from '../../../../shared/settings'

const pages = ['home', 'workspace', 'records', 'settings'] as const
type PreviewPage = typeof pages[number]

export function AppearanceMiniature({ mode, appearance }: {
  mode: 'light' | 'dark'
  appearance: AppearancePrefs
}) {
  const { t } = useI18n()
  const [page, setPage] = useState<PreviewPage>('home')
  const [direction, setDirection] = useState<'next' | 'previous'>()
  const lastTransition = useRef(appearance.pageTransition)
  const palette = desktopThemePalette(desktopThemeBaseId(appearance), mode, appearance.palette, appearance.importedThemes)

  useEffect(() => {
    if (lastTransition.current === appearance.pageTransition) return
    lastTransition.current = appearance.pageTransition
    setDirection('next')
    setPage(current => pages[(pages.indexOf(current) + 1) % pages.length]!)
  }, [appearance.pageTransition])

  function show(next: PreviewPage) {
    if (next === page) return
    setDirection(pages.indexOf(next) > pages.indexOf(page) ? 'next' : 'previous')
    setPage(next)
  }

  return (
    <Card className="interface-appearance__stage" role="region" aria-label={t('settings.desktopAppearance.preview')}>
      <CardContent>
        <div className="appearance-miniature" data-theme={mode} data-density={appearance.density} data-dock={appearance.bottomBar}
          data-glass={appearance.glass} data-motion={direction && appearance.pageTransition} data-direction={direction} style={desktopPalette(palette) as CSSProperties}>
          <div className="appearance-miniature__sidebar">
            <div className="appearance-miniature__brand" aria-hidden="true">
              <i className="appearance-miniature__dot" /><i className="appearance-miniature__line appearance-miniature__line--strong" />
            </div>
            {page === 'settings' ? (
              <>
                <PreviewNav label={t('nav.home')} onClick={() => show('home')} />
                <div className="appearance-miniature__nav-item" data-active="true" aria-hidden="true"><NavShapes /></div>
                <SketchNavRows count={4} />
              </>
            ) : (
              <>
                <PreviewNav label={t('nav.home')} active={page === 'home'} onClick={() => show('home')} />
                <SketchNavRows count={3} />
                <span className="appearance-miniature__nav-gap" aria-hidden="true" />
                <PreviewNav label={t('nav.workspace')} active={page === 'workspace'} onClick={() => show('workspace')} />
                <SketchNavRows count={4} />
                <PreviewNav label={t('nav.settings')} onClick={() => show('settings')} />
              </>
            )}
            <div className="appearance-miniature__account" aria-hidden="true"><NavShapes /></div>
          </div>
          <div className="appearance-miniature__window">
            <div className="appearance-miniature__titlebar" aria-hidden="true">
              <i className="appearance-miniature__line appearance-miniature__line--strong" />
              <div><i /><i /><i /></div>
            </div>
            <div className="appearance-miniature__panels" data-page={page} key={page}>
              {page === 'home' && <HomeSketch onRecords={() => show('records')} recordsLabel={t('nav.records')} />}
              {page === 'workspace' && <WorkspaceSketch glass={appearance.glass} />}
              {page === 'records' && <RecordsSketch />}
              {page === 'settings' && <SettingsSketch />}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function NavShapes() {
  return <><i className="appearance-miniature__dot" /><i className="appearance-miniature__line" /></>
}

function PreviewNav({ label, active, onClick }: { label: string; active?: boolean; onClick: () => void }) {
  return <Button variant="bare" className="appearance-miniature__nav-item" aria-label={label} aria-pressed={active} onClick={onClick}>
    <NavShapes />
  </Button>
}

function SketchNavRows({ count }: { count: number }) {
  return Array.from({ length: count }, (_, row) => (
    <div key={row} className="appearance-miniature__nav-item" aria-hidden="true"><NavShapes /></div>
  ))
}

function HomeSketch({ onRecords, recordsLabel }: { onRecords: () => void; recordsLabel: string }) {
  return <>
    <div className="appearance-miniature__poster" aria-hidden="true">
      <i className="appearance-miniature__line appearance-miniature__line--strong" />
      <i className="appearance-miniature__line" />
      <div><i className="appearance-miniature__pill" /><i className="appearance-miniature__pill" /></div>
    </div>
    <i className="appearance-miniature__line appearance-miniature__line--strong appearance-miniature__feature-heading" aria-hidden="true" />
    <div className="appearance-miniature__features" aria-hidden="true">
      <div className="appearance-miniature__card">
        <div className="appearance-miniature__model-art"><i /><i /><i /><i /><i /><i /><i /></div>
        <FeatureLines />
      </div>
      <div className="appearance-miniature__card">
        <div className="appearance-miniature__gateway-art">
          <div><i /><i /><i /></div><span /><div><i /><i /><i /></div>
        </div>
        <FeatureLines />
      </div>
    </div>
    <div className="appearance-miniature__features appearance-miniature__features--reversed" aria-hidden="true">
      <div className="appearance-miniature__card">
        <div className="appearance-miniature__quick-art"><i className="appearance-miniature__line" /></div>
        <FeatureLines />
      </div>
      <div className="appearance-miniature__card">
        <div className="appearance-miniature__meeting-art"><NavShapes /></div>
        <FeatureLines />
      </div>
    </div>
    <Button className="appearance-miniature__recent" variant="bare" onClick={onRecords} aria-label={recordsLabel}>
      <i className="appearance-miniature__line" /><i className="appearance-miniature__dot" />
    </Button>
  </>
}

function FeatureLines() {
  return <div className="appearance-miniature__feature-lines">
    <i className="appearance-miniature__line appearance-miniature__line--strong" />
    <i className="appearance-miniature__line" />
  </div>
}

function WorkspaceSketch({ glass }: { glass: AppearancePrefs['glass'] }) {
  return <div className="appearance-miniature__stack" aria-hidden="true">
    <SketchHeading action />
    <div className="appearance-miniature__card">
      <div className="appearance-miniature__caption">
        <div className="appearance-miniature__caption-text"><i className="appearance-miniature__line" /><i className="appearance-miniature__line" /></div>
        <div className="appearance-miniature__caption-tools nola-glass-surface"><GlassBackdrop mode={glass} /><span className="appearance-miniature__dot" /><i /><i /></div>
      </div>
    </div>
    <div className="appearance-miniature__card appearance-miniature__fields">
      <SketchField /><SketchField />
    </div>
  </div>
}

function RecordsSketch() {
  return <div className="appearance-miniature__stack" aria-hidden="true">
    <SketchHeading action />
    <div className="appearance-miniature__search"><NavShapes /></div>
    <div className="appearance-miniature__card appearance-miniature__table">
      {[0, 1, 2, 3, 4].map(row => (
        <div key={row} data-heading={row === 0}>
          <i className="appearance-miniature__line" /><i className="appearance-miniature__line" /><i className="appearance-miniature__line" />
        </div>
      ))}
    </div>
  </div>
}

function SettingsSketch() {
  return <div className="appearance-miniature__stack" aria-hidden="true">
    <SketchHeading />
    <div className="appearance-miniature__fields">
      {[0, 1, 2].map(row => (
        <div className="appearance-miniature__field-group" key={row}>
          <i className="appearance-miniature__line appearance-miniature__line--strong" />
          <SketchField />
        </div>
      ))}
    </div>
  </div>
}

function SketchHeading({ action }: { action?: boolean }) {
  return <div className="appearance-miniature__page-heading">
    <i className="appearance-miniature__line appearance-miniature__line--strong" />
    {action && <i className="appearance-miniature__pill" />}
  </div>
}

function SketchField() {
  return <div className="appearance-miniature__field">
    <i className="appearance-miniature__line" />
    <span><i className="appearance-miniature__line" /><i className="appearance-miniature__dot" /></span>
  </div>
}
