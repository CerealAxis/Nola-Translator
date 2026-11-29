import { describe, expect, it } from 'vitest'

import { normalizeThrownError, stripIpcErrorMessage } from '../../../src/shared/ipc-error'

describe('normalizeThrownError', () => {
  it('preserves backend retryability over the support catalog default', () => {
    const error = Object.assign(new Error('translationProviderUnavailable'), {
      engineCode: 'translationProviderUnavailable', backendRetryable: false, correlationId: 'backend-id',
    })
    expect(normalizeThrownError(error)).toMatchObject({ retryable: false, correlationId: 'backend-id', supportCode: 'MT-014' })
  })
  it.each([
    ['INVALID_ARGUMENT', 'ARG-001'], ['MEETING_NAME_EMPTY', 'ARG-002'],
    ['MEETING_NOT_FOUND', 'ARG-003'], ['INVALID_CREDENTIAL', 'ARG-004'],
    ['CREDENTIAL_DECRYPT_FAILED', 'ARG-005'],
  ])('preserves validation cause %s across IPC', (code, supportCode) => {
    expect(normalizeThrownError(new Error(code))).toMatchObject({ code, supportCode, retryable: false })
  })
  it('distinguishes unavailable encryption and full disks from invalid credentials', () => {
    expect(normalizeThrownError(new Error('CREDENTIAL_ENCRYPTION_UNAVAILABLE'))).toMatchObject({ supportCode: 'ARG-006', retryable: true })
    for (const code of ['ENOSPC', 'EDQUOT']) {
      expect(normalizeThrownError(Object.assign(new Error('write failed'), { code }))).toMatchObject({ code: 'DISK_SPACE_INSUFFICIENT', supportCode: 'STO-022', retryable: false })
    }
  })
  it('preserves distinct runtime failures and support codes', () => {
    expect(normalizeThrownError(new Error('RUNTIME_TORCH: 尚未安装 PyTorch'))).toMatchObject({
      code: 'RUNTIME_TORCH', supportCode: 'RNT-001',
    })
    expect(normalizeThrownError(new Error('RUNTIME_LLAMA: 尚未安装 llama.cpp'))).toMatchObject({
      code: 'RUNTIME_LLAMA', supportCode: 'RNT-002',
    })
    expect(normalizeThrownError(new Error('RUNTIME_SHERPA: 基础运行时缺少 sherpa-onnx'))).toMatchObject({
      code: 'RUNTIME_SHERPA', supportCode: 'RNT-004',
    })
  })
  it('preserves a known cause before free-form details', () => {
    expect(normalizeThrownError(new Error('CLOUD_RECOGNITION_CREDENTIAL_MISSING: API key is required'))).toMatchObject({
      code: 'CLOUD_RECOGNITION_CREDENTIAL_MISSING', supportCode: 'ASR-001',
    })
  })
  it('classifies the session-start refusal during component installs as a busy resource', () => {
    // src/main/index.ts prepareEnvironment: the wait-for-install refusal reaches the start dialog.
    expect(normalizeThrownError(new Error('resourceBusy'))).toMatchObject({
      code: 'resourceBusy', supportCode: 'MDL-015', retryable: true,
    })
  })
  it('classifies model and engine mismatches as an invalid configuration, not the unknown failure', () => {
    // src/main/index.ts prepareEnvironment: recognition and translation refusals, one token, two logs.
    for (const message of [
      'invalidConfiguration: recognition model does not match the selected engine',
      'invalidConfiguration: translation model does not match the selected engine',
    ]) {
      expect(normalizeThrownError(new Error(message))).toMatchObject({
        code: 'invalidConfiguration', supportCode: 'MDL-014', retryable: false,
      })
    }
  })
  it('keeps the engine process stop and handshake sentences on the engine-unavailable code', () => {
    // src/main/engine-process.ts refuses in Chinese but names the engine, so the recogniser
    // resolves each one to ENGINE_UNAVAILABLE before the message can reach the unknown failure.
    for (const message of ['引擎已停止', '引擎在握手期间退出', 'Python 引擎尚未运行']) {
      expect(normalizeThrownError(new Error(message))).toMatchObject({ code: 'ENGINE_UNAVAILABLE', supportCode: 'ENG-005' })
    }
  })
})

describe('stripIpcErrorMessage', () => {
  it('剥掉 Electron 的通道包装和错误类前缀', () => {
    expect(
      stripIpcErrorMessage(
        "Error invoking remote method 'engine:start-session': StaleCredentialError: 已保存的 API 密钥无法解密"
      )
    ).toBe('已保存的 API 密钥无法解密')
  })

  it('剥掉普通 Error 包装', () => {
    expect(
      stripIpcErrorMessage(
        "Error invoking remote method 'engine:start-session': Error: Error while decrypting the ciphertext provided to safeStorage.decryptString."
      )
    ).toBe('Error while decrypting the ciphertext provided to safeStorage.decryptString.')
  })

  it('剥掉不带错误类名的包装', () => {
    expect(stripIpcErrorMessage("Error invoking remote method 'app:update-settings': 资源操作参数无效")).toBe(
      '资源操作参数无效'
    )
  })

  it('非 IPC 错误原样返回', () => {
    expect(stripIpcErrorMessage('普通错误消息')).toBe('普通错误消息')
    expect(stripIpcErrorMessage('')).toBe('')
  })
})
