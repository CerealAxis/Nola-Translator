"use client"

import { Toast as BaseToast } from '@base-ui/react/toast'
import { CheckCircle2, CircleX, Info, LoaderCircle, TriangleAlert, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from './button'
import { Card } from './card'
import { useI18n } from '@/i18n'

export type ToastType = 'success' | 'info' | 'warning' | 'error' | 'loading'
export interface ToastAction { children: string; onClick: () => void }
export interface ToastPayload {
  type: ToastType
  description: string
  title?: string
  actionProps?: ToastAction
  secondaryAction?: ToastAction
  onRemove?: () => void
  duration?: number
}

export interface ToastData { secondaryAction?: ToastAction }

const DEFAULT_DURATION: Record<ToastType, number> = {
  success: 4000,
  info: 6000,
  warning: 8000,
  error: 10000,
  loading: 8000,
}

const manager = BaseToast.createToastManager<ToastData>()
const undoManager = BaseToast.createToastManager<ToastData>()
const undoToastId = 'deferred-delete'

export function showUndoToast(description: string, actionProps: ToastAction) {
  undoManager.add({ id: undoToastId, type: 'success', description, actionProps, timeout: 0 })
}

export function closeUndoToast() { undoManager.close(undoToastId) }

export function toastTimeoutFor(payload: ToastPayload): number {
  const duration = payload.duration
  return duration !== undefined && Number.isFinite(duration) && duration > 0
    ? Math.min(duration, 12000)
    : DEFAULT_DURATION[payload.type]
}

function toastContent({ duration: _duration, title, description, secondaryAction, ...payload }: ToastPayload) {
  const props = { ...payload, data: { secondaryAction } }
  const heading = title?.trim()
  const body = description.trim()
  if (!heading || heading === body) return { ...props, title: undefined, description: body }
  // Keep dynamic names and full sentences readable without truncating the diagnostic.
  const titleText = props.type === 'loading' ? heading.replace(/\s+\d{1,3}%$/, '') : heading
  const eastAsian = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(titleText)
  const tooLong = eastAsian
    ? Array.from(titleText.replace(/\s/gu, '')).length > 8
    : titleText.length > 24 || titleText.split(/\s+/u).length > 3
  if (tooLong || /[\r\n。！？；]|[.!?](?:\s|$)/u.test(heading)) {
    return { ...props, title: undefined, description: [heading, body].filter(Boolean).join('\n') }
  }
  return { ...props, title: heading, description: body }
}

export function showToast(payload: ToastPayload): string {
  const content = toastContent(payload)
  return manager.add({ ...content, timeout: toastTimeoutFor(payload), priority: payload.type === 'error' ? 'high' : 'low' })
}

export function updateToast(id: string, payload: ToastPayload): string {
  const content = toastContent(payload)
  manager.update(id, { ...content, actionProps: payload.actionProps, timeout: toastTimeoutFor(payload), priority: payload.type === 'error' ? 'high' : 'low' })
  return id
}

export function closeToast(id: string): void { manager.close(id) }

interface ToastProviderProps {
  onEmpty?: () => void
  container?: BaseToast.Portal.Props['container']
  closeLabel?: string
}

function ToastViewport({ onEmpty, closeLabel, undo }: ToastProviderProps & { undo?: boolean }) {
  const { t } = useI18n()
  const { toasts } = BaseToast.useToastManager<ToastData>()
  const [focusedToast, setFocusedToast] = useState<string>()
  const previousCount = useRef(toasts.length)
  useEffect(() => {
    if (previousCount.current > 0 && toasts.length === 0) onEmpty?.()
    previousCount.current = toasts.length
  }, [onEmpty, toasts.length])
  return (
    <BaseToast.Viewport className="relative outline-none" data-slot="toast-viewport" data-undo={undo && toasts.length > 0 ? true : undefined}>
      {toasts.map(toast => <BaseToast.Root key={toast.id} toast={toast} render={<Card size="sm" data-slot="toast" />} className="nola-toast" data-slot="toast" data-type={toast.type ?? 'info'}
        swipeDirection={undo ? [] : undefined}
        {...(focusedToast === toast.id ? { 'aria-hidden': false } : {})}
        onFocus={() => setFocusedToast(toast.id)}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            setFocusedToast(current => current === toast.id ? undefined : current)
          }
        }}>
        <BaseToast.Content className="nola-toast-content">
          {toast.type === 'success' ? <CheckCircle2 className="nola-toast-icon" aria-hidden="true" /> : null}
          {toast.type === 'info' ? <Info className="nola-toast-icon" aria-hidden="true" /> : null}
          {toast.type === 'warning' ? <TriangleAlert className="nola-toast-icon" aria-hidden="true" /> : null}
          {toast.type === 'error' ? <CircleX className="nola-toast-icon" aria-hidden="true" /> : null}
          {toast.type === 'loading' ? <LoaderCircle className="nola-toast-icon nola-toast-icon-loading" aria-hidden="true" /> : null}
          <div className="nola-toast-copy">
            {toast.title ? <BaseToast.Title render={<p />} className="nola-toast-title" /> : null}
            {toast.description ? <BaseToast.Description className="nola-toast-description whitespace-pre-line" /> : null}
            {toast.data?.secondaryAction && <Button type="button" size="sm" variant="bare" className="mt-1 h-auto whitespace-normal"
              onMouseDown={event => event.preventDefault()} onClick={toast.data.secondaryAction.onClick}>
              {toast.data.secondaryAction.children}
            </Button>}
          </div>
          {/* Base UI can hide a high-priority toast from assistive technology during pointer interaction. */}
          {toast.actionProps ? <BaseToast.Action className="nola-toast-action" onMouseDown={event => event.preventDefault()} render={<Button variant="secondary" />} /> : null}
          {!undo && <BaseToast.Close onMouseDown={event => event.preventDefault()} render={<Button size="icon" variant="secondary" className="nola-toast-close border-transparent bg-transparent hover:bg-transparent aria-expanded:bg-transparent text-nola-ui-muted-foreground!" aria-label={closeLabel ?? t('common.close')}><X aria-hidden="true" /></Button>} />}
        </BaseToast.Content>
      </BaseToast.Root>)}
    </BaseToast.Viewport>
  )
}

export function ToastProvider(props: ToastProviderProps = {}) {
  return <BaseToast.Portal container={props.container} className="nola-toast-viewport z-toast">
    <BaseToast.Provider toastManager={manager}><ToastViewport {...props} /></BaseToast.Provider>
    <BaseToast.Provider toastManager={undoManager} limit={1}><ToastViewport undo /></BaseToast.Provider>
  </BaseToast.Portal>
}
