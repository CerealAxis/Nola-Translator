import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ImageTranslation } from './image-translation'
import { DEFAULT_PREFERENCES } from './preferences'
import { showToast } from '../../src/renderer/components/ui/toast'
import { translateImage } from './provider-client'

vi.mock('../../src/renderer/components/ui/toast', () => ({ showToast: vi.fn() }))
vi.mock('./provider-client', () => ({ translateImage: vi.fn() }))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('shows a preview before sending the image', async () => {
  vi.mocked(translateImage).mockResolvedValue('译文')
  const image = 'data:image/png;base64,aGVsbG8='
  const capture = vi.fn().mockResolvedValue(image)
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  const container = document.createElement('div')
  document.body.append(container)
  const view = render(<ImageTranslation initialRect={{ x: 1, y: 2, width: 20, height: 30 }} preferences={{ ...DEFAULT_PREFERENCES, uiLanguage: 'zh-CN' }} container={container} capture={capture} close={vi.fn()} />)
  try {
    expect(screen.queryByText(/index-translate\.bilibili\.com\/v1/)).toBeNull()
    await screen.findByRole('img', { name: '翻译图片' })
    expect(translateImage).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '翻译图片' }))
    await waitFor(() => expect(translateImage).toHaveBeenCalledWith(image, 'zh', expect.any(AbortSignal)))
    expect(await screen.findByText('译文')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '复制译文' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('译文'))
  } finally { view.unmount(); container.remove(); if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard); else Reflect.deleteProperty(navigator, 'clipboard') }
})
