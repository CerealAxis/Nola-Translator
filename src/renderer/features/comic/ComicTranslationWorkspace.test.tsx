import { cleanup, act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as store from '@/store'
import { useAvailableModels } from '@/available-models'
import type { NolaBridge } from '@/bridge'
import { ComicTranslationWorkspace } from './ComicTranslationWorkspace'
import { createComicTestBridge } from './comic-test-fixture'
import { flushComicSaves } from './comic-data'
import * as notices from '@/components/primitives/notify'

vi.mock('@/available-models', () => ({
  useGatewaySnapshot: () => ({ state: 'running' }),
  useAvailableModels: vi.fn(() => ({
    mt: [],
    llm: [],
    asr: [],
    tts: [],
    ocr: [],
  })),
}))
afterEach(() => {
  cleanup()
  vi.mocked(useAvailableModels).mockReturnValue({
    mt: [],
    llm: [],
    asr: [],
    tts: [],
    ocr: [],
  })
  vi.restoreAllMocks()
})
function setup(fixture = createComicTestBridge()) {
  vi.spyOn(store, 'getBridge').mockReturnValue({
    comic: fixture.api,
  } as unknown as NolaBridge)
  render(
    <TooltipProvider>
      <ComicTranslationWorkspace
        projectId={fixture.book().id}
        onBook={() => {}}
      />
    </TooltipProvider>,
  )
  return fixture
}
it('edits the selected bubble and confines OCR to that bubble', async () => {
  const fixture = setup()
  await screen.findByText('图片概览')
  fireEvent.click(screen.getByRole('button', { name: '进入编辑' }))
  await screen.findByLabelText('原文 · OCR 结果')
  const target = document.getElementById('comic-target-text')!
  fireEvent.change(target, { target: { value: '下一站，晴天。' } })
  await flushComicSaves(fixture.book().id)
  expect(fixture.book().pages[0].regions[0].targetText).toBe('下一站，晴天。')
  fireEvent.keyDown(target, { key: 'Delete', isComposing: true })
  expect(fixture.book().pages[0].regions).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: '重新 OCR' }))
  await waitFor(() =>
    expect(fixture.api.run).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'ocr',
        regionIds: [fixture.book().pages[0].regions[0].id],
      }),
    ),
  )
})

it('keeps user input when saving fails and exposes retry', async () => {
  const notify = vi.spyOn(notices, 'notifyError').mockReturnValue('save-error')
  const fixture = setup()
  await screen.findByText('图片概览')
  fireEvent.click(screen.getByRole('button', { name: '进入编辑' }))
  const target = await screen.findByLabelText('译文')
  vi.mocked(fixture.api.edit).mockRejectedValueOnce(new Error('diskFull'))
  fireEvent.change(target, { target: { value: '保留这个输入' } })
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith(
      '保存失败',
      expect.objectContaining({
        action: expect.objectContaining({ label: '重试' }),
      }),
    ),
  )
  expect(screen.queryByText('保存失败')).not.toBeInTheDocument()
  expect(target).toHaveValue('保留这个输入')
  await act(async () => {
    notify.mock.calls.at(-1)?.[1]?.action?.onPress()
  })
  await waitFor(() =>
    expect(fixture.book().pages[0].regions[0].targetText).toBe('保留这个输入'),
  )
})
