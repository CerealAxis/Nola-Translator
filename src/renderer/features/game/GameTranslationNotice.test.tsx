import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { NolaBridge } from '@/bridge/contract'
import * as notifications from '@/components/primitives/notify'
import * as store from '@/store'
import type { GameSnapshot } from '../../../shared/game-translation'
import { screenConfigSchema, type ScreenSnapshot } from '../../../shared/screen-translation'
import { ScreenTranslationNotice } from '../screen/ScreenTranslationNotice'
import { GameTranslationNotice } from './GameTranslationNotice'
import { GAME_OCR_AREA_KEY, loadGameOcrArea } from './game-ocr-area'

const game: GameSnapshot = { version: 1, revision: 0, profiles: [], status: 'idle', lines: [], hookAvailable: true }
const region = { id: '0312be76-9ac2-496d-978b-f59866902071', x: 0.1, y: 0.1, width: 0.3, height: 0.3 }
const screen: ScreenSnapshot = { status: 'ready', sessionId: 'screen', epoch: 0, blocks: [], shortcutError: false,
  config: screenConfigSchema.parse({ captureMode: 'regions', regions: [region] }), frames: 0, ocrMs: 0, translationMs: 0 }

function setup() {
  let gameChanged!: (value: GameSnapshot) => void
  let screenChanged!: (value: ScreenSnapshot) => void
  vi.spyOn(store, 'getBridge').mockReturnValue({
    gameTranslation: { snapshot: async () => game, onChanged: (listener: typeof gameChanged) => { gameChanged = listener; return () => {} } },
    screenTranslation: { snapshot: async () => screen, onChanged: (listener: typeof screenChanged) => { screenChanged = listener; return () => {} } },
  } as unknown as NolaBridge)
  render(<><GameTranslationNotice /><ScreenTranslationNotice /></>)
  return { gameChanged, screenChanged }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.removeItem(GAME_OCR_AREA_KEY)
})

it('shows each runtime failure once, including OCR errors emitted after the game session starts closing', () => {
  const notify = vi.spyOn(notifications, 'notifyError').mockReturnValue('')
  const { gameChanged, screenChanged } = setup()
  const hookFailure: GameSnapshot = { ...game, source: 'hook', status: 'error', error: 'hookExited',
    failure: { correlationId: 'hook-exit', code: 'hookExited', supportCode: 'GAM-002' } }
  const ocrFailure: ScreenSnapshot = { ...screen, status: 'error', error: 'targetUnavailable',
    failure: { correlationId: 'lost-window', code: 'targetUnavailable', supportCode: 'SCR-002', gameId: 'translation' } }
  act(() => {
    gameChanged(hookFailure)
    gameChanged(hookFailure)
    gameChanged({ ...game, source: 'ocr', status: 'error', error: 'targetUnavailable', screen: ocrFailure })
    screenChanged(ocrFailure)
    screenChanged({ ...ocrFailure, errorId: 'later-publish' })
  })
  expect(notify).toHaveBeenCalledTimes(2)
  expect(notify).toHaveBeenNthCalledWith(1, expect.any(String), expect.objectContaining({ supportCode: 'GAM-002' }))
  expect(notify).toHaveBeenNthCalledWith(2, expect.any(String), expect.objectContaining({ supportCode: 'SCR-002' }))
})

it('persists confirmed game regions and acknowledges each operation only once', () => {
  const notify = vi.spyOn(notifications, 'notifySuccess').mockReturnValue('')
  const { screenChanged } = setup()
  act(() => {
    screenChanged({ ...screen, status: 'editing', gameId: 'translation' })
    screenChanged({ ...screen, gameId: 'translation', regionConfirmationId: 'first-save' })
    screenChanged({ ...screen, gameId: 'translation', status: 'running', regionConfirmationId: 'first-save' })
    screenChanged({ ...screen, toolbarStopConfirmationId: 'stopped' })
    screenChanged({ ...screen, toolbarStopConfirmationId: 'stopped' })
  })
  expect(loadGameOcrArea().regions).toEqual([region])
  expect(notify).toHaveBeenCalledTimes(2)
})
