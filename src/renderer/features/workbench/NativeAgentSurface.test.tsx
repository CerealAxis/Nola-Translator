import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ToolCallMessagePart } from '@assistant-ui/react'
import { NativeMediaStep } from './NativeAgentSurface'

vi.mock('@/i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
afterEach(cleanup)

const failedPart = (message: string): ToolCallMessagePart => ({
  type: 'tool-call', toolCallId: 'call-1', toolName: 'nola_transcribe_audio',
  args: {}, argsText: '{}', isError: true, result: { message },
} as unknown as ToolCallMessagePart)

it('keeps a raw tool error message out of the alert body and inside technical details', () => {
  render(<NativeMediaStep part={failedPart('boom at 0x7f3a')} running={false} />)
  expect(screen.getByText('boom at 0x7f3a').closest('details')).not.toBeNull()
  expect(screen.getByText('common.technicalDetails')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.getByText(/workbench.taskFailed/)).toHaveTextContent('(ERR-999)')
})
it('shows the catalog cause and support code for a classified failure', () => {
  render(<NativeMediaStep part={failedPart('resourceBusy')} running={false} />)
  const alert = screen.getByRole('alert')
  expect(alert).toHaveTextContent('errors.prewarm.resourceBusy')
  expect(alert).toHaveTextContent('(MDL-015)')
  expect(screen.getByText('resourceBusy').closest('details')).not.toBeNull()
})
