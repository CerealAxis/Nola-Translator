import type { AssistantRuntime, MessageFormatRepository, RemoteThreadListAdapter } from '@assistant-ui/react'
import type { UIMessage } from 'ai'
import { pathOf } from '@/routes'

type VoiceTurn = { question: string; answer: string }

// The main window can receive a handoff before the lazy workbench has mounted.
const pending: VoiceTurn[][] = []
let receive: ((turns: VoiceTurn[]) => void) | undefined

export function openVoiceThread(turns: VoiceTurn[]): void {
  const completed = turns.filter(turn => turn.question.trim() && turn.answer.trim())
  if (!completed.length) return
  window.location.hash = pathOf('workbench')
  if (receive) receive(completed)
  else pending.push(completed)
}

async function importTurns(runtime: AssistantRuntime, adapter: RemoteThreadListAdapter, turns: VoiceTurn[]) {
  const { threads } = runtime
  await threads.getLoadThreadsPromise()
  // switchToNewThread can point at the user's unsent draft.
  const { remoteId } = await adapter.initialize(crypto.randomUUID())
  await threads.switchToThread(remoteId)
  if (threads.mainItem.getState().remoteId !== remoteId || runtime.thread.getState().messages.length) {
    throw new Error('Voice thread changed before import')
  }

  const history: MessageFormatRepository<UIMessage> = { messages: [] }
  const append = (role: 'user' | 'assistant', text: string) => {
    const id = crypto.randomUUID()
    history.messages.push({ parentId: history.headId ?? null, message: { id, role, parts: [{ type: 'text', text }] } })
    history.headId = id
  }
  for (const { question, answer } of turns) {
    append('user', question)
    append('assistant', answer)
  }
  runtime.thread.importExternalState(history)
}

export function bindVoiceThreads(runtime: AssistantRuntime, adapter: RemoteThreadListAdapter, onError: (cause: unknown) => void) {
  let queue = Promise.resolve()
  const enqueue = (turns: VoiceTurn[]) => {
    queue = queue.then(() => importTurns(runtime, adapter, turns)).catch(onError)
  }
  receive = enqueue
  pending.splice(0).forEach(enqueue)
  return () => { if (receive === enqueue) receive = undefined }
}
