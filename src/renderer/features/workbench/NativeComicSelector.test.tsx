import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as store from '@/store'
import type { NolaBridge } from '@/bridge'
import { NativeComicSelector } from './NativeComicSelector'
import { notifyError } from '@/components/primitives/notify'

vi.mock('@/components/primitives/notify', () => ({ notifyError: vi.fn() }))
beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.mocked(notifyError).mockClear(); vi.unstubAllGlobals() })
it('does not authorize a comic until the user selects a real listed book', async () => {
  const onChange = vi.fn()
  const listComics = vi.fn(async () => [{ id: 'book-id', title: 'Imported comic', pageCount: 12, chapterCount: 1, revision: 1, updatedAt: '' }])
  vi.spyOn(store, 'getBridge').mockReturnValue({ app: { listComics } } as unknown as NolaBridge)
  render(<div data-testid="native-composer"><NativeComicSelector value={null} disabled={false} onChange={onChange} /></div>)
  expect(listComics).not.toHaveBeenCalled()
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '漫画只读上下文' }))
  fireEvent.click(await screen.findByRole('button', { name: /Imported comic/ }))
  expect(onChange).toHaveBeenCalledExactlyOnceWith('book-id')
})
it('lets the user revoke the selected comic without exposing another book', async () => {
  const onChange = vi.fn()
  vi.spyOn(store, 'getBridge').mockReturnValue({ app: { listComics: async () => [] } } as unknown as NolaBridge)
  render(<div data-testid="native-composer"><NativeComicSelector value="book-id" disabled={true} onChange={onChange} /></div>)
  fireEvent.click(screen.getByRole('button', { name: '漫画只读上下文' }))
  fireEvent.click(await screen.findByRole('button', { name: '不关联漫画' }))
  await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith(null))
})
it('renders the menu in a portal and closes it with Escape', async () => {
  vi.spyOn(store, 'getBridge').mockReturnValue({ app: { listComics: async () => [] } } as unknown as NolaBridge)
  const view = render(<NativeComicSelector value={null} disabled={false} onChange={vi.fn()} />)
  const trigger = screen.getByRole('button', { name: '漫画只读上下文' })
  fireEvent.click(trigger)
  const menu = await screen.findByRole('dialog')
  expect(view.container).not.toContainElement(menu)
  expect(menu).not.toHaveTextContent('漫画只读上下文')
  expect(screen.getByRole('button', { name: '不关联漫画' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: '不关联漫画' })).toHaveAttribute('data-selected', 'true')
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'))
  fireEvent.click(trigger)
  await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'))
  view.rerender(<NativeComicSelector active={false} value={null} disabled={false} onChange={vi.fn()} />)
  await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'))
})

it('reports a failed comic list only through a retryable Toast', async () => {
  const failure = new Error('books unavailable')
  const listComics = vi.fn().mockRejectedValueOnce(failure).mockResolvedValue([{ id: 'book-id', title: 'Recovered comic', pageCount: 3, chapterCount: 1, revision: 1, updatedAt: '' }])
  vi.spyOn(store, 'getBridge').mockReturnValue({ app: { listComics } } as unknown as NolaBridge)
  render(<NativeComicSelector value={null} disabled={false} onChange={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: '漫画只读上下文' }))
  await waitFor(() => expect(notifyError).toHaveBeenCalledWith('操作失败，请重试。', expect.objectContaining({
    cause: failure,
    action: expect.objectContaining({ label: '重试', onPress: expect.any(Function) }),
  })))
  expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()
  const retry = vi.mocked(notifyError).mock.calls.at(-1)?.[1]?.action?.onPress
  act(() => retry?.())
  expect(await screen.findByRole('button', { name: /Recovered comic/ })).toBeInTheDocument()
})
