import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NativeAgentSettings } from './NativeAgentSettings'
import type { AgentWorkspaceSnapshot } from '../../../shared/agent-workspace'

vi.mock('@/i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
afterEach(cleanup)

it('keeps the subagent editor open after a failed save', async () => {
  const onAction = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  render(<NativeAgentSettings page="subagents" snapshot={null} onAction={onAction} busy={false}
    model="" onPrompt={() => {}} memories={[]} onMemories={() => {}} />)
  fireEvent.click(screen.getByText('workbench.addSubagent'))
  const name = screen.getByRole('textbox', { name: 'workbench.agentName' })
  fireEvent.change(name, { target: { value: 'Editor' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'workbench.instructions' }), { target: { value: 'Help edit.' } })
  fireEvent.submit(name.closest('form')!)
  await waitFor(() => expect(onAction).toHaveBeenCalledOnce())
  expect(name).toHaveValue('Editor')
  fireEvent.submit(name.closest('form')!)
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'workbench.agentName' })).not.toBeInTheDocument())
})

const snapshotOf = (sandbox: AgentWorkspaceSnapshot['sandbox']): AgentWorkspaceSnapshot => ({ projects: [], selectedProject: null, skills: [], subagents: [], activity: [], sandbox })

it('maps a sandbox reason code to localized copy and keeps the raw message inside technical details', () => {
  render(<NativeAgentSettings page="sandbox" snapshot={snapshotOf({ available: false, backend: 'OpenAI Codex native Windows sandbox', reason: 'spawn ENOENT codex.exe stack', reasonCode: 'probeFailed' })}
    onAction={vi.fn()} busy={false} model="" onPrompt={() => {}} memories={[]} onMemories={() => {}} />)
  expect(screen.getByText('workbench.sandboxReasonProbeFailed')).toBeInTheDocument()
  expect(screen.getByText('spawn ENOENT codex.exe stack').closest('details')).not.toBeNull()
  expect(screen.getByText('common.technicalDetails')).toBeInTheDocument()
})
it('falls back to the unknown reason copy when the main process could not classify the failure', () => {
  render(<NativeAgentSettings page="sandbox" snapshot={snapshotOf({ available: false, backend: 'OpenAI Codex native Windows sandbox', reason: 'weird crash' })}
    onAction={vi.fn()} busy={false} model="" onPrompt={() => {}} memories={[]} onMemories={() => {}} />)
  expect(screen.getByText('workbench.sandboxReasonUnknown')).toBeInTheDocument()
})
it('shows the plain sandbox hint when the sandbox is available', () => {
  render(<NativeAgentSettings page="sandbox" snapshot={snapshotOf({ available: true, backend: 'OpenAI Codex native Windows sandbox' })}
    onAction={vi.fn()} busy={false} model="" onPrompt={() => {}} memories={[]} onMemories={() => {}} />)
  expect(screen.getByText('workbench.sandboxHint')).toBeInTheDocument()
  expect(screen.queryByText('common.technicalDetails')).not.toBeInTheDocument()
})
