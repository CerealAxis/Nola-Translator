import messages from '../../fixtures/protocol/messages.json'

import { MAX_PROTOCOL_LINE_BYTES, parseCommandLine, parseEventLine } from '../../../src/shared/schemas'
import { HYMT2_COMMUNITY_LLAMA_MODEL_IDS } from '../../../src/shared/hymt2'
import { HYMT3_COMMUNITY_LLAMA_MODEL_IDS } from '../../../src/shared/hymt3'
import { INDEX_TRANSLATE_ADDITIONAL_GGUF_MODEL_IDS } from '../../../src/shared/index-translate'
import { QWEN35_MODEL_IDS } from '../../../src/shared/qwen35'

describe('JSONL 协议校验', () => {
  it('允许完整本地模型目录超过旧的 512 KiB 单行上限', () => {
    const resources = Array.from({ length: 512 }, (_, index) => ({
      resourceId: `test-model-${index}`,
      kind: 'translationModel',
      provider: 'llama.cpp',
      name: `Test model ${index}`,
      description: 'x'.repeat(1024),
      languages: ['en'],
      installed: false,
      installedBytes: 0,
      state: 'idle',
      cancellable: false,
    }))
    const line = JSON.stringify({
      protocolVersion: 1,
      type: 'resources',
      requestId: 'large-model-catalog',
      storagePath: 'D:/models',
      resources,
    })
    expect(new TextEncoder().encode(line).byteLength).toBeGreaterThan(512 * 1024)
    expect(parseEventLine(line)).toMatchObject({ type: 'resources', resources: { length: 512 } })
  })

  it.each(['huggingface', 'hf-mirror', 'modelscope'])('保留模型安装请求中的下载源 %s', downloadSource => {
    expect(parseCommandLine(JSON.stringify({
      protocolVersion: 1, type: 'manageResource', requestId: 'source-check',
      resourceId: 'index-translate-2b-q4-k-m', action: 'install', downloadSource,
    }))).toHaveProperty('downloadSource', downloadSource)
  })

  it.each(['huggingface', 'hf-mirror'])('保留自定义模型安装请求中的下载源 %s', downloadSource => {
    expect(parseCommandLine(JSON.stringify({
      protocolVersion: 1, type: 'installHubRepo', requestId: 'hub-source-check',
      repo: 'owner/model', downloadSource,
    }))).toHaveProperty('downloadSource', downloadSource)
  })

  it('拒绝未知模型下载源', () => {
    expect(() => parseCommandLine(JSON.stringify({
      protocolVersion: 1, type: 'manageResource', requestId: 'bad-source',
      resourceId: 'index-translate-2b-q4-k-m', action: 'install', downloadSource: 'unknown',
    }))).toThrow()
  })

  it('接受 TS 与 Python 共用的全部命令样例', () => {
    for (const command of messages.commands) {
      expect(parseCommandLine(JSON.stringify(command))).toMatchObject(command)
    }
  })

  it('接受 TS 与 Python 共用的全部事件样例', () => {
    for (const event of messages.events) {
      expect(parseEventLine(JSON.stringify(event))).toMatchObject(event)
    }
  })

  it('保留译文里的已确认前缀，不被 zod 剥掉', () => {
    // The schema strips unknown keys, so a field missing from it disappears in the
    // main process: the renderer then never sees it, with no error anywhere.
    const parsed = parseEventLine(JSON.stringify(messages.events[1]))
    expect(parsed).toMatchObject({ segment: { translations: [{ stableText: '你好，' }] } })
  })

  it('拒绝未知类型、缺少 requestId 和负数 revision', () => {
    expect(() =>
      parseCommandLine(JSON.stringify({ protocolVersion: 1, type: 'unknown', requestId: 'req-1' }))
    ).toThrow()
    expect(() => parseCommandLine(JSON.stringify({ protocolVersion: 1, type: 'listDevices' }))).toThrow()

    const caption = structuredClone(messages.events[1]) as { segment: { revision: number } }
    caption.segment.revision = -1
    expect(() => parseEventLine(JSON.stringify(caption))).toThrow()
  })

  it('忽略未知非关键字段以支持向后兼容', () => {
    const command = { ...messages.commands[0], futureOptionalField: true }
    expect(parseCommandLine(JSON.stringify(command))).not.toHaveProperty('futureOptionalField')
  })

  it('拒绝超过 4 MiB 的单行', () => {
    const oversized = JSON.stringify({
      protocolVersion: 1,
      type: 'hello',
      requestId: 'req-large',
      clientVersion: 'x'.repeat(MAX_PROTOCOL_LINE_BYTES)
    })
    expect(() => parseCommandLine(oversized)).toThrow(/4 MiB/)
  })

  it('校验显式资源管理命令和状态事件', () => {
    expect(parseCommandLine(JSON.stringify({
      protocolVersion: 1, type: 'manageResource', requestId: 'install-1',
      resourceId: 'qwen3-asr-1.7b-hf', action: 'install'
    }))).toMatchObject({ type: 'manageResource', action: 'install' })

    expect(parseEventLine(JSON.stringify({
      protocolVersion: 1, type: 'resourceChanged', requestId: 'resource-1',
      resource: {
        resourceId: 'qwen3-asr-1.7b-hf', kind: 'recognitionModel', provider: 'qwen3-asr',
        name: 'Qwen3-ASR 1.7B', description: '本地流式识别模型', languages: ['zh', 'en'],
        installed: false, installedBytes: 0, downloadBytes: 458187351,
        state: 'running', phase: 'download', progress: 0.5, cancellable: true
      }
    }))).toMatchObject({ type: 'resourceChanged', resource: { progress: 0.5 } })
  })

  it('校验本地翻译模型资源记录的枚举', () => {    expect(parseEventLine(JSON.stringify({
      protocolVersion: 1, type: 'resourceChanged', requestId: 'resource-2',
      resource: {
        resourceId: 'hy-mt2-1.8b-q4-k-m', kind: 'translationModel', provider: 'hymt2',
        name: 'Hy-MT2 1.8B Q4_K_M', description: '本地翻译模型', languages: ['zh', 'en'],
        installed: true, installedBytes: 1130000000,
        state: 'idle', cancellable: false
      }
    }))).toMatchObject({ type: 'resourceChanged', resource: { kind: 'translationModel', provider: 'hymt2' } })
  })

  it('接受新增本地翻译权重并拒绝未知档位', () => {
    const supported = [
      'hy-mt2-1.8b-q4-k-m', 'hy-mt2-1.8b-q3-k-m', 'hy-mt2-1.8b-iq2-m',
      ...HYMT2_COMMUNITY_LLAMA_MODEL_IDS,
      ...HYMT3_COMMUNITY_LLAMA_MODEL_IDS,
      ...INDEX_TRANSLATE_ADDITIONAL_GGUF_MODEL_IDS,
      ...QWEN35_MODEL_IDS,
    ]
    for (const id of supported) {
      expect(parseCommandLine(JSON.stringify({
        protocolVersion: 1, type: 'startSession', requestId: `start-${id}`,
        config: {
          audioSource: { kind: 'defaultOutput' }, recognitionMode: 'realtime',
          sourceLanguage: 'auto', targetLanguages: ['en'],
          translationProvider: 'local', translationModelId: id,
        }
      }))).toMatchObject({ type: 'startSession', config: { translationModelId: id } })
    }
    expect(() => parseCommandLine(JSON.stringify({
      protocolVersion: 1, type: 'startSession', requestId: 'start-bad',
      config: {
        audioSource: { kind: 'defaultOutput' }, recognitionMode: 'realtime',
        sourceLanguage: 'auto', targetLanguages: ['en'],
        translationProvider: 'local', translationModelId: 'hy-mt2-1.8b-1.25bit',
      }
    }))).toThrow()
  })

  it('接受 SenseVoiceSmall 作为识别模型并拒绝已移除的 argos 翻译提供方', () => {
    expect(parseCommandLine(JSON.stringify({
      protocolVersion: 1, type: 'startSession', requestId: 'start-sensevoice',
      config: {
        audioSource: { kind: 'defaultOutput' }, recognitionMode: 'realtime',
        recognitionModelId: 'sensevoice-small', sourceLanguage: 'auto', targetLanguages: ['zh'],
      }
    }))).toMatchObject({ type: 'startSession', config: { recognitionModelId: 'sensevoice-small' } })
    expect(() => parseCommandLine(JSON.stringify({
      protocolVersion: 1, type: 'startSession', requestId: 'start-1',
      config: {
        audioSource: { kind: 'defaultOutput' }, recognitionMode: 'realtime',
        recognitionModelId: 'sherpa-zh-en-small', sourceLanguage: 'auto', targetLanguages: ['zh'],
      }
    }))).toThrow()
    expect(() => parseCommandLine(JSON.stringify({
      protocolVersion: 1, type: 'startSession', requestId: 'start-2',
      config: {
        audioSource: { kind: 'defaultOutput' }, recognitionMode: 'realtime',
        sourceLanguage: 'auto', targetLanguages: ['zh'], translationProvider: 'argos',
      }
    }))).toThrow()
  })
})
