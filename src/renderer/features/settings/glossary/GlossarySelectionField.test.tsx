import { useState } from 'react'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import * as store from '@/store'
import type { NolaBridge } from '@/bridge'
import type { GlossarySelection } from '../../../../shared/glossary'
import { GlossarySelectionField } from './GlossarySelectionField'
import { notifyError } from '@/components/primitives/notify'

vi.mock('@/components/primitives/notify', () => ({ notifyError: vi.fn() }))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.mocked(notifyError).mockClear() })
it('binds library IDs to the scene without editing or duplicating the shared library', async () => {
  const command = vi.fn(), changed = vi.fn()
  vi.spyOn(store, 'getBridge').mockReturnValue({ glossary: { snapshot: async () => ({ revision: 1, libraries: [{ id: 'library', name: 'Game names', enabled: true }] }), command, onChanged: () => () => {} } } as unknown as NolaBridge)
  function Harness() {
    const [value, setValue] = useState<GlossarySelection>({ mode: 'auto' })
    return <GlossarySelectionField value={value} onChange={next => { changed(next); setValue(next) }} />
  }
  render(<Harness />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('combobox', { name: '术语表' }))
  await waitFor(() => expect(screen.getByRole('option', { name: '选择术语库' })).toBeEnabled())
  await user.click(screen.getByRole('option', { name: '选择术语库' }))
  await user.click(screen.getByRole('button', { name: '已选 0 个库' }))
  await user.click(await screen.findByRole('switch', { name: 'Game names' }))
  expect(changed).toHaveBeenLastCalledWith({ mode: 'selected', libraryIds: ['library'] })
  expect(command).not.toHaveBeenCalled()
})

it('reports a failed library snapshot only through a retryable Toast', async () => {
  const failure = new Error('glossary unavailable')
  const snapshot = vi.fn().mockRejectedValueOnce(failure).mockResolvedValue({ revision: 1, libraries: [] })
  vi.spyOn(store, 'getBridge').mockReturnValue({ glossary: { snapshot, command: vi.fn(), onChanged: () => () => {} } } as unknown as NolaBridge)
  render(<GlossarySelectionField value={{ mode: 'auto' }} onChange={vi.fn()} />)
  await waitFor(() => expect(notifyError).toHaveBeenCalledWith('操作失败，请重试。', expect.objectContaining({
    cause: failure,
    action: expect.objectContaining({ label: '重试', onPress: expect.any(Function) }),
  })))
  expect(screen.queryByText('操作失败，请重试。')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()
  const retry = vi.mocked(notifyError).mock.calls.at(-1)?.[1]?.action?.onPress
  act(() => retry?.())
  await waitFor(() => expect(snapshot).toHaveBeenCalledTimes(2))
})
