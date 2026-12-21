import { Component, useEffect, useRef, useState } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { Check, FileWarning, RotateCw } from 'lucide-react'

import { Button } from '../ui/button'
import { Empty } from '../ui/empty'
import { notifyError } from './notify'
import { useI18n } from '@/i18n'
import { getBridge } from '@/store'

/** How long the button shows a checkmark. The feedback is inline, not a toast. */
const COPIED_FEEDBACK_MS = 1500

export interface ErrorBoundaryProps {
  children: ReactNode
  /** Clears the error when it changes. Pass the route path or any page identity. */
  resetKey?: string
  fullWindow?: boolean
}

interface ErrorBoundaryState {
  error: Error | null
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[nola] page crashed', error.name, info.componentStack)
  }

  override componentDidUpdate(previous: ErrorBoundaryProps): void {
    if (this.state.error !== null && previous.resetKey !== this.props.resetKey) {
      this.setState({ error: null })
    }
  }

  override render(): ReactNode {
    const { error } = this.state
    if (error === null) return this.props.children
    // The fallback needs hooks for its copy, so it lives in a function component, not inline.
    return <CrashFallback fullWindow={this.props.fullWindow} />
  }
}

/** Separate component: a class cannot call hooks, and the copy must go through `useI18n`. */
function CrashFallback({ fullWindow }: { fullWindow?: boolean }): ReactNode {
  const { t } = useI18n()
  useEffect(() => {
    notifyError(t('errors.pageCrashed'), { supportCode: 'UIP-010' })
  }, [t])

  return (
    <Empty data-page-crash="" className={fullWindow ? 'min-h-dvh' : 'min-h-[calc(var(--space-8)*3)]'}>
      <FileWarning className="size-[var(--space-4)] text-muted-foreground" aria-hidden="true" />
      <h4>{t('errors.pageCrashed')}</h4>
      <div className="flex flex-wrap items-center justify-center gap-[var(--label-gap)]">
        <Button variant="default" size="sm" onClick={() => window.location.reload()}>
          <RotateCw aria-hidden="true" />{t('errors.pageCrashedAction')}
        </Button>
        <CopyDiagnosticsButton />
      </div>
    </Empty>
  )
}

function CopyDiagnosticsButton(): ReactNode {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!copied) return
    timer.current = setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS)
    return () => {
      if (timer.current !== null) clearTimeout(timer.current)
    }
  }, [copied])

  const onClick = (): void => {
    void (async () => {
      const bridge = getBridge()
      if (bridge) {
        try {
          await bridge.diagnostics.copy({ supportCode: 'UIP-010' })
          setCopied(true)
          return
        } catch {
        // A failed diagnostics channel falls back to a static report without page text.
        }
      }
      try {
        await navigator.clipboard.writeText(JSON.stringify({ supportCode: 'UIP-010', diagnostics: 'unavailable' }, null, 2))
        setCopied(true)
      } catch (cause) {
        setCopied(false)
        notifyError(t('errors.copyDiagnosticsFailed'), { cause })
      }
    })()
  }

  return (
    <Button variant="bare" size="sm" onClick={onClick} disabled={copied}>
      {copied && <Check aria-hidden="true" />}
      {copied ? t('settings.copied') : t('errors.copyDiagnosticsAction')}
    </Button>
  )
}
