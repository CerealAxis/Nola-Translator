import { getBridge } from '@/store'

// Older injected bridges expose the same IPC operations on app.
export function inferenceGateway() {
  const bridge = getBridge()
  if (!bridge) return
  if (bridge.gateway?.infer) return bridge.gateway
  const { app } = bridge
  return {
    infer: app?.directModel, stream: app?.streamLanguageModel, cancel: app?.cancelLanguageModel,
    probe: app?.probeCloudModel, resolveAudio: app?.resolveLanguageModelAudio, onStream: app?.onLanguageModelStream,
  }
}
