import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import * as notices from '@/components/primitives/notify'
import { actions, stores } from '@/store'
import { RecordsPage } from './RecordsPage'

const initialMeetings = stores.meetings.getState()

afterEach(() => {
  cleanup()
  stores.meetings.setState(initialMeetings)
  location.hash = ''
  vi.restoreAllMocks()
})

it('reports record-list loading failures only through Toast', async () => {
  location.hash = '#/records'
  const load = vi.spyOn(actions.meetings, 'loadMeetings').mockRejectedValue(new Error('records unavailable'))
  const notify = vi.spyOn(notices, 'notifyError').mockReturnValue('records-error')
  stores.meetings.setState({ meetings: [], loaded: false, loading: false, error: 'records unavailable' })

  render(<RecordsPage />)

  await waitFor(() => expect(notify).toHaveBeenCalledWith('记录加载失败，请重试。', expect.objectContaining({
    cause: 'records unavailable',
    action: expect.objectContaining({ label: '重试', onPress: expect.any(Function) }),
  })))
  expect(screen.queryByText('记录加载失败，请重试。')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()
  const retry = notify.mock.calls.at(-1)?.[1]?.action?.onPress
  act(() => retry?.())
  expect(load).toHaveBeenCalled()
})
