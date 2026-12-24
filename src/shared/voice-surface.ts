import type { Action } from './voice-assistant'
import type { UiLanguage } from './languages'
import type { AppearancePrefs, AppSettings } from './settings'

export type Shape = 'hidden' | 'orb' | 'menu' | 'recording' | 'progress' | 'success' | 'preview' | 'answer' | 'bubble' | 'history' | 'notice'
export type Phase = 'preparing' | 'listening' | 'recognizing' | 'translating' | 'editing' | 'thinking' | 'writing' | 'done' | 'copied'
export interface VoiceView {
  seq: number
  shape: Shape
  phase: Phase
  action: Action
  enabledActions: readonly Action[]
  locale: UiLanguage
  appearance?: AppearancePrefs
  theme: AppSettings['theme']
  size: number
  opacity: number
  levels: number[]
  target: string
  result: string
  question: string
  turns: { question: string; answer: string }[]
  streaming: boolean
  pinned: boolean
  speaking: boolean
  ocr: boolean
  history: boolean
  canRetry: boolean
  copiedAt?: number
  notice?: { id: number; message: string }
}
export interface VoiceCommand {
  action: 'start' | 'stop' | 'cancel' | 'close' | 'menu' | 'pin' | 'fold' | 'expand' | 'settings' |
    'moved' | 'copy' | 'speak' | 'follow' | 'followText' | 'retry' | 'workbench' | 'history' | 'clearHistory' |
    'hide' | 'stopAnswer' | 'selectHistory' | 'new' | 'focus' | 'blur'
  task?: Action
  text?: string
  index?: number
}
