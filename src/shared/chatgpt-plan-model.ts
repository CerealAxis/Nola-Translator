import { wrapLanguageModel } from 'ai'

export function wrapChatGptPlan(model: Parameters<typeof wrapLanguageModel>[0]['model']) {
  return wrapLanguageModel({
    model,
    middleware: [
      { specificationVersion: 'v4', transformParams: async ({ params }) => {
        // Disable stored references before the SDK converts local conversation history.
        const openai = { ...params.providerOptions?.openai }
        delete openai.conversation
        delete openai.previousResponseId
        const tools = params.tools?.map(tool => {
          if (tool.type !== 'function' || tool.providerOptions?.openai?.namespace) return tool
          return { ...tool, providerOptions: { ...tool.providerOptions, openai: {
            ...tool.providerOptions?.openai,
            namespace: { name: 'nola', description: 'Nola Translator tools' },
          } } }
        })
        return { ...params, tools, providerOptions: { ...params.providerOptions,
          openai: { ...openai, store: false, systemMessageMode: 'developer' },
        } }
      }, wrapStream: async ({ params, model }) => {
        const result = await model.doStream({ ...params, includeRawChunks: true })
        let terminal = false
        return { ...result, stream: result.stream.pipeThrough(new TransformStream({
          transform(part, controller) {
            if (part.type === 'raw') {
              const event = part.rawValue as { type?: string } | undefined
              terminal ||= event?.type === 'response.completed' || event?.type === 'response.incomplete'
                || event?.type === 'response.failed' || event?.type === 'error'
              if (!params.includeRawChunks) return
            }
            if (part.type === 'error') terminal = true
            if (part.type === 'finish' && !terminal) throw new Error('CHATGPT_RESPONSE_INTERRUPTED')
            controller.enqueue(part)
          },
        })) }
      } },
    ]
  })
}
