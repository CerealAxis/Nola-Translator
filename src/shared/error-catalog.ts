/** Stable support codes are a user-facing contract; wire error names may change independently. */

/**
 * One registry, two indexes.
 *
 * Every entry names the copy that belongs to the code, the engine causes that resolve to it and
 * the extra message keys that show the same failure. The indexes below are derived from these
 * entries, so the code behind a message and the code behind a cause come out of the same lookup
 * and cannot drift apart.
 *
 * A message key belongs to exactly one code and a cause token belongs to exactly one code, which
 * is what lets a user-visible code be found from either side.
 */
interface SupportErrorEntry {
  readonly messageKey: string
  readonly retryable: boolean
  /** Engine causes that resolve to this code, in the spelling the engine uses. */
  readonly causes: readonly string[]
  /** Message keys that show the same failure under a different wording. */
  readonly aliases?: readonly string[]
  /**
   * The generic codes this one replaces, and the operations where the replacement applies. A cause
   * that already names a specific failure keeps its own code, so an operation never overrules a
   * cause that says what actually went wrong.
   */
  readonly refines?: { readonly from: readonly string[]; readonly operations: readonly string[] }
}

export const SUPPORT_ERROR_CATALOG = {
  'MT-023': { messageKey: 'suite.unsupportedMtTerms', retryable: false, causes: ['GLOSSARYUNSUPPORTED'] },
  'MT-024': { messageKey: 'suite.glossaryBudget', retryable: false, causes: ['GLOSSARYBUDGETEXCEEDED'] },
  'MT-025': { messageKey: 'suite.syncGlossaryFailed', retryable: true, causes: ['REALTIMEGLOSSARYSYNCFAILED'] },
  'MT-026': { messageKey: 'suite.savedSyncFailed', retryable: true, causes: ['REALTIMEGLOSSARYSAVEDSYNCFAILED', 'WORDRULESSAVEDSYNCFAILED'] },
  'MT-027': { messageKey: 'suite.legacyTermsUnavailable', retryable: false, causes: ['REALTIMEGLOSSARYLEGACYUNSUPPORTED'] },
  'STO-032': { messageKey: 'desktopData.writers', retryable: false, causes: ['DATA_WRITERS_NOT_CLOSED'] },
  'STO-031': { messageKey: 'desktopData.changed', retryable: false, causes: ['DATA_BACKUP_CHANGED'] },
  'STO-030': { messageKey: 'desktopData.links', retryable: false, causes: ['DATA_LINK_UNSUPPORTED'] },
  'STO-029': { messageKey: 'desktopData.location', retryable: false, causes: ['DATA_BACKUP_LOCATION'] },
  'STO-028': { messageKey: 'desktopData.busy', retryable: false, causes: ['DATA_OPERATION_BUSY'] },
  'STO-027': { messageKey: 'desktopData.passwordInvalid', retryable: false, causes: ['DATA_PASSWORD_INVALID'] },
  'STO-026': { messageKey: 'desktopData.passwordRequired', retryable: false, causes: ['DATA_PASSWORD_REQUIRED'] },
  'STO-025': { messageKey: 'desktopData.invalid', retryable: false, causes: ['DATA_BACKUP_INVALID'] },
  'MDL-024': { messageKey: 'modelsPolicy.modelDisabled', retryable: false, causes: ['MODELDISABLED', 'providerDisabled'] },
  'MDL-025': { messageKey: 'modelsPolicy.modelNotLoaded', retryable: false, causes: ['MODELNOTLOADED', 'MODELNOTFOUND', 'ocrNotReady', 'translationModelNotReady'] },
  'ARG-001': { messageKey: 'errors.invalidArgument', retryable: false, causes: ['INVALID_ARGUMENT', 'INVALID_REQUEST', 'INVALID_REQUEST_ERROR', 'invalidConfig', 'invalidText', 'sameLanguage', 'regionsMissing', 'presetNameExists'], aliases: ['screen.errors.invalidConfig', 'screen.errors.sameLanguage', 'screen.errors.regionsMissing', 'screen.presetNameExists'] },
  'ARG-002': { messageKey: 'errors.meetingNameEmpty', retryable: false, causes: ['MEETING_NAME_EMPTY'] },
  'ARG-003': { messageKey: 'errors.meetingNotFound', retryable: false, causes: ['MEETING_NOT_FOUND'] },
  'ARG-004': { messageKey: 'errors.invalidCredential', retryable: false, causes: ['INVALID_CREDENTIAL', 'AUTHENTICATION_FAILED', 'providerAuthentication'] },
  'ARG-005': { messageKey: 'errors.credentialDecryptFailed', retryable: false, causes: ['CREDENTIAL_DECRYPT_FAILED'] },
  'ARG-006': { messageKey: 'errors.credentialEncryptionUnavailable', retryable: true, causes: ['CREDENTIAL_ENCRYPTION_UNAVAILABLE'] },
  'ASR-001': { messageKey: 'errors.cloudRecognitionCredentialMissing', retryable: false, causes: ['CLOUDRECOGNITIONCREDENTIALMISSING'] },
  // MiniMax separates a spent account from a rejected key, and the two need different user action.
  // https://platform.minimax.io/docs/api-reference/speech-to-text → 402 / 429.
  'ASR-002': { messageKey: 'errors.cloudRecognitionInsufficientBalance', retryable: false, causes: ['CLOUDRECOGNITIONINSUFFICIENTBALANCE'] },
  'ASR-003': { messageKey: 'errors.cloudRecognitionRateLimited', retryable: true, causes: ['CLOUDRECOGNITIONRATELIMITED'] },
  'ASR-004': { messageKey: 'errors.cloudRecognitionNetworkUnavailable', retryable: true, causes: ['RECOGNITIONNETWORKUNAVAILABLE'] },
  'ASR-005': { messageKey: 'errors.cloudRecognitionTimeout', retryable: true, causes: ['RECOGNITIONTIMEOUT'] },
  'ASR-006': { messageKey: 'errors.cloudRecognitionInvalidResponse', retryable: false, causes: ['RECOGNITIONINVALIDRESPONSE'] },
  'ASR-007': { messageKey: 'errors.cloudRecognitionClosed', retryable: true, causes: ['RECOGNITIONCLOSED'] },
  'ASR-008': { messageKey: 'errors.cloudRecognitionBufferOverflow', retryable: true, causes: ['RECOGNITIONBUFFEROVERFLOW'] },
  'ASR-009': { messageKey: 'gateway.vadUnavailable', retryable: true, causes: ['VADUNAVAILABLE'] },
  'ASR-010': { messageKey: 'errors.recognitionOutputLimit', retryable: true, causes: ['recognitionOutputLimit'] },
  'ASR-011': { messageKey: 'errors.recognitionFailed', retryable: true, causes: ['recognitionFailed'] },
  'AUD-001': { messageKey: 'errors.audioDeviceEnumerationFailed', retryable: true, causes: ['AUDIODEVICEENUMERATIONFAILED'], refines: { from: ['ENG-003', 'ERR-999'], operations: ['listDevices', 'engine:list-devices'] } },
  'AUD-002': { messageKey: 'errors.deviceNotFound', retryable: false, causes: ['AUDIODEVICEUNAVAILABLE'] },
  'AUD-003': { messageKey: 'errors.audioDeviceDisconnected', retryable: false, causes: ['AUDIODEVICEDISCONNECTED'] },
  'AUD-004': { messageKey: 'errors.audioBufferOverflow', retryable: true, causes: ['AUDIOBUFFEROVERFLOW'] },
  'AUD-005': { messageKey: 'errors.systemAudioSpeechUnavailable', retryable: false, causes: ['SYSTEMAUDIOSPEECHUNAVAILABLE'] },
  'AUD-006': { messageKey: 'gateway.audioRouteConflict', retryable: false, causes: ['AUDIOROUTECONFLICT'] },
  'AUD-007': { messageKey: 'gateway.audioPlaybackUnavailable', retryable: true, causes: ['AUDIOPLAYBACKUNAVAILABLE'] },
  'AUD-008': { messageKey: 'gateway.playbackUnconfirmed', retryable: true, causes: ['PLAYBACKUNCONFIRMED'] },
  'AUD-009': { messageKey: 'gateway.audioCaptureStartFailed', retryable: true, causes: ['AUDIOCAPTURESTARTFAILED'] },
  'ENG-001': { messageKey: 'errors.engineNotReady', retryable: true, causes: ['ENGINENOTREADY'] },
  'ENG-002': { messageKey: 'errors.engineLost', retryable: false, causes: ['ENGINELOST'] },
  'ENG-003': { messageKey: 'errors.engineOperationFailed', retryable: true, causes: ['INTERNALERROR'] },
  'ENG-004': { messageKey: 'errors.engineTransportUnavailable', retryable: true, causes: ['ENGINETRANSPORTUNAVAILABLE'] },
  'ENG-005': { messageKey: 'errors.engineUnavailable', retryable: true, causes: ['ENGINE_UNAVAILABLE', 'REALTIMEBACKENDUNAVAILABLE', 'backendUnavailable'], aliases: ['screen.errors.backendUnavailable'] },
  'ENG-006': { messageKey: 'errors.engineProtocolMismatch', retryable: false, causes: ['UNSUPPORTEDPROTOCOL'] },
  'ENG-007': { messageKey: 'errors.engineProtocolInvalid', retryable: true, causes: ['INVALIDMESSAGE', 'LINE_TOO_LARGE', 'PROTOCOLVALIDATIONFAILED', 'ENGINEPROTOCOLERROR', 'browserProtocolMismatch'] },
  'DOC-001': { messageKey: 'documents.lineCount', retryable: false, causes: ['DOCUMENT_LINE_COUNT'] },
  'VID-001': { messageKey: 'videoTranslation.invalidInput', retryable: false, causes: ['VIDEO_INPUT'] },
  'VID-002': { messageKey: 'videoTranslation.samePath', retryable: false, causes: ['VIDEO_SAME_PATH'] },
  'VID-003': { messageKey: 'workbench.noSpeechDetected', retryable: true, causes: ['VIDEO_NO_SPEECH'] },
  'VID-004': { messageKey: 'workbench.noAudioResult', retryable: true, causes: ['VIDEO_NO_AUDIO'] },
  'VID-005': { messageKey: 'gateway.modelNoneHint', retryable: false, causes: ['VIDEO_MODEL_asr', 'VIDEO_MODEL_mt', 'VIDEO_MODEL_tts', 'VIDEO_MODEL_llm'] },
  'MT-028': { messageKey: 'workbench.emptyResult', retryable: true, causes: ['VIDEO_EMPTY_TRANSLATION', 'DOCUMENT_EMPTY_RESULT'] },
  'ERR-999': { messageKey: 'errors.unknownFailure', retryable: true, causes: [] },
  'EXP-009': { messageKey: 'errors.exportFailed', retryable: true, causes: ['documentExportFailed', 'PDF_PRINT_UNAVAILABLE', 'PDF_PAGE_MISMATCH', 'PDF_RENDER_FAILED', 'DOCUMENT_FONT_UNAVAILABLE'] },
  'GTW-001': { messageKey: 'gateway.notStarted', retryable: false, causes: ['GATEWAYNOTRUNNING', 'gatewayNotReady'] },
  'GAM-001': { messageKey: 'suite.hookUnavailable', retryable: false, causes: ['hookUnavailable', 'unsupportedHookCodePage'] },
  'GAM-002': { messageKey: 'suite.hookConnectionFailed', retryable: true, causes: ['hookConnectionFailed', 'hookTimeout', 'hookExited', 'hookProtocolError'] },
  'GAM-003': { messageKey: 'suite.gamePermissionDenied', retryable: false, causes: ['permissionDenied'] },
  'GAM-004': { messageKey: 'suite.hookThreadUnavailable', retryable: true, causes: ['threadUnavailable'] },
  'GAM-005': { messageKey: 'suite.invalidHook', retryable: false, causes: ['invalidHook', 'invalidCommand'] },
  'GAM-006': { messageKey: 'suite.hookThreadLimit', retryable: false, causes: ['hookThreadLimit'] },
  'GAM-007': { messageKey: 'suite.gameSessionEnded', retryable: true, causes: ['staleSession', 'unityConnectionLost', 'unitySessionClosed'] },
  'GAM-008': { messageKey: 'suite.gameTargetMismatch', retryable: false, causes: ['targetMismatch'] },
  'GAM-009': { messageKey: 'suite.gameRecordError', retryable: true, causes: ['recordWriteFailed'] },
  'GAM-010': { messageKey: 'suite.invalidExecutable', retryable: false, causes: ['invalidExecutable', 'notUnity', 'multipleGames', 'runtimeUnverified', 'unityUnsupported'] },
  'GAM-011': { messageKey: 'suite.unityBundleUnavailable', retryable: false, causes: ['unityBundleUnavailable', 'unityBundleInvalid', 'unityBundleHashMismatch'] },
  'GAM-012': { messageKey: 'suite.unityComponentConflict', retryable: false, causes: ['unityInstallationPartial', 'unityInstallationConflict', 'unityDirectoryLinked', 'unityInstallationIdentityChanged', 'unitySessionConfigConflict'] },
  'GAM-013': { messageKey: 'suite.unityConnectionRequired', retryable: true, causes: ['unityConnectionRequired', 'unitySessionUnavailable', 'unityInstallationUnavailable'] },
  'GAM-014': { messageKey: 'suite.unityRestoreUnconfirmed', retryable: true, causes: ['unityRestoreUnconfirmed'] },
  'GAM-015': { messageKey: 'suite.unityGameRunning', retryable: true, causes: ['unityGameRunning'] },
  'S2S-001': { messageKey: 'session.s2sModelRequired', retryable: false, causes: ['S2S_CONFIGURATION_MISSING'] },
  'S2S-002': { messageKey: 'gateway.s2sConnectionLost', retryable: true, causes: ['S2SCONNECTIONLOST'] },
  'TTS-001': { messageKey: 'gateway.synthesisFailed', retryable: true, causes: ['SYNTHESISFAILED'] },
  'MDL-003': { messageKey: 'errors.modelMissing', retryable: false, causes: ['MODELUNAVAILABLE', 'MODELMISSING', 'ocrMissing', 'translationModelMissing'], aliases: ['screen.errors.ocrMissing'] },
  'MDL-012': { messageKey: 'errors.prewarm.modelUnavailable', retryable: false, causes: [], aliases: ['shellUi.error.llamaServerUnavailable'] },
  'MDL-013': { messageKey: 'errors.prewarm.resourceUnavailable', retryable: true, causes: ['RESOURCEUNAVAILABLE'], aliases: ['shellUi.error.resourceUnavailable'] },
  'MDL-014': { messageKey: 'errors.prewarm.invalidConfiguration', retryable: false, causes: ['INVALIDCONFIGURATION', 'providerCapability'], aliases: ['errors.unsupportedRecognitionLanguage', 'shellUi.error.unsupportedLanguagePair'] },
  'MDL-015': { messageKey: 'errors.prewarm.resourceBusy', retryable: true, causes: ['RESOURCEBUSY', 'RESOURCEINUSE'] },
  'MDL-017': { messageKey: 'errors.modelLoadFailed', retryable: true, causes: ['MODELLOADFAILED'] },
  'MDL-018': { messageKey: 'errors.modelDependencyMissing', retryable: false, causes: ['MODELDEPENDENCYMISSING', 'ocrRuntimeUnavailable'], aliases: ['screen.errors.ocrRuntimeUnavailable'] },
  'MDL-019': { messageKey: 'errors.modelWeightsInvalid', retryable: false, causes: ['MODELWEIGHTSINVALID', 'ocrCorrupt'], aliases: ['screen.errors.ocrCorrupt'] },
  'MDL-020': { messageKey: 'errors.modelOutOfMemory', retryable: false, causes: ['MODELOUTOFMEMORY', 'OUT_OF_MEMORY'] },
  'MDL-021': { messageKey: 'errors.modelRemoveFailed', retryable: true, causes: ['RESOURCEREMOVEFAILED'] },
  'MDL-022': { messageKey: 'errors.modelInstallFailed', retryable: true, causes: ['INSTALLFAILED'] },
  'MDL-023': { messageKey: 'errors.resourceNotFound', retryable: false, causes: ['RESOURCENOTFOUND'] },
  'MT-007': { messageKey: 'errors.translateFailed', retryable: true, causes: ['TRANSLATIONUNAVAILABLE', 'translationFailed', 'providerRequestFailed'], aliases: ['shellUi.error.translationUnavailable', 'screen.errors.translationFailed'] },
  'MT-008': { messageKey: 'shellUi.error.URLError', retryable: true, causes: ['URLERROR', 'CONNECTIONERROR'], aliases: ['shellUi.error.ConnectionError'] },
  'MT-009': { messageKey: 'shellUi.error.HTTPError', retryable: true, causes: ['HTTPERROR'] },
  'MT-010': { messageKey: 'shellUi.error.translationRateLimited', retryable: true, causes: ['TRANSLATIONRATELIMITED', 'browserTranslationRateLimited', 'providerRateLimit'] },
  'MT-011': { messageKey: 'shellUi.error.translationTimeout', retryable: true, causes: ['TRANSLATIONTIMEOUT', 'TIMEOUTERROR', 'browserTranslationTimeout'], aliases: ['shellUi.error.TimeoutError'] },
  'MT-012': { messageKey: 'shellUi.error.RuntimeError', retryable: true, causes: [] },
  'MT-013': { messageKey: 'shellUi.error.ValueError', retryable: false, causes: [] },
  'MT-014': { messageKey: 'errors.translationProviderUnavailable', retryable: true, causes: ['TRANSLATIONPROVIDERUNAVAILABLE'] },
  'MT-015': { messageKey: 'errors.translationNetworkUnavailable', retryable: true, causes: ['TRANSLATIONNETWORKUNAVAILABLE'] },
  'MT-016': { messageKey: 'errors.translationInvalidResponse', retryable: false, causes: ['TRANSLATIONINVALIDRESPONSE', 'providerEmpty'] },
  'MT-017': { messageKey: 'errors.translationUnsupportedLanguagePair', retryable: false, causes: ['TRANSLATIONUNSUPPORTEDLANGUAGEPAIR'] },
  'MT-018': { messageKey: 'errors.translationInputTooLong', retryable: false, causes: ['TRANSLATIONINPUTTOOLONG', 'textTooLong'] },
  'MT-019': { messageKey: 'errors.translationOutputTooLong', retryable: false, causes: ['TRANSLATIONOUTPUTTOOLONG'] },
  'MT-020': { messageKey: 'errors.translationSourceLanguageRequired', retryable: false, causes: ['TRANSLATIONSOURCELANGUAGEREQUIRED'] },
  'MT-021': { messageKey: 'errors.translationRejected', retryable: true, causes: ['TRANSLATIONREJECTED'] },
  'MT-022': { messageKey: 'errors.translationCancelled', retryable: true, causes: ['TRANSLATIONCANCELLED'] },
  'NET-006': { messageKey: 'errors.downloadFailed', retryable: true, causes: ['RESOURCEVERIFICATIONFAILED'], refines: { from: ['ENG-003', 'ERR-999'], operations: ['installHubRepo', 'manageResource:install', 'hub:install'] } },
  'NET-007': { messageKey: 'errors.searchFailed', retryable: true, causes: [], refines: { from: ['ENG-003', 'ERR-999'], operations: ['searchHubModels', 'hub:search'] } },
  'NET-008': { messageKey: 'errors.requestTimeout', retryable: true, causes: ['REQUEST_TIMEOUT', 'providerTimeout'] },
  'NET-009': { messageKey: 'errors.networkUnavailable', retryable: true, causes: ['NETWORK_UNAVAILABLE', 'providerNetwork'] },
  'NET-010': { messageKey: 'errors.modelIntegrityCheckFailed', retryable: false, causes: ['INTEGRITYCHECKFAILED'] },
  'RNT-001': { messageKey: 'errors.torchRuntimeUnavailable', retryable: true, causes: ['RUNTIMETORCH'] },
  'RNT-002': { messageKey: 'errors.llamaRuntimeUnavailable', retryable: true, causes: ['RUNTIMELLAMA'] },
  'RNT-003': { messageKey: 'errors.crispRuntimeUnavailable', retryable: true, causes: ['RUNTIMECRISP'] },
  'RNT-004': { messageKey: 'offline.busy', retryable: true, causes: ['runtimeInstallInProgress'] },
  'RNT-005': { messageKey: 'runtime.pipDependencyTimeout', retryable: true, causes: ['PYTORCH_DEPENDENCY_TIMEOUT'] },
  'SES-004': { messageKey: 'errors.startFailed', retryable: true, causes: ['SESSIONERROR', 'startFailed'] },
  'SCR-001': { messageKey: 'screen.errors.captureFailed', retryable: true, causes: ['captureFailed', 'captureUnavailable'] },
  'SCR-002': { messageKey: 'screen.errors.targetUnavailable', retryable: true, causes: ['targetUnavailable'] },
  'SCR-003': { messageKey: 'screen.errors.targetChanged', retryable: false, causes: ['targetChanged'] },
  'SCR-004': { messageKey: 'screen.errors.ocrFailed', retryable: true, causes: ['ocrFailed'] },
  'SCR-005': { messageKey: 'screen.errors.shortcutConflict', retryable: false, causes: ['shortcutConflict'] },
  'SCR-006': { messageKey: 'screen.errors.s2sUnsupported', retryable: false, causes: ['s2sUnsupported'] },
  'SES-005': { messageKey: 'errors.sessionStreamDesynced', retryable: false, causes: ['SESSIONINVALIDSTREAM', 'SESSIONSTALEEPOCH', 'SESSIONAUDIOOUTOFORDER'] },
  'SES-008': { messageKey: 'gateway.realtimeSessionBusy', retryable: true, causes: ['SESSIONALREADYRUNNING'], aliases: ['errors.serviceConflict', 'errors.prewarm.sessionAlreadyRunning'] },
  'SES-009': { messageKey: 'errors.sessionNotRunning', retryable: false, causes: ['SESSIONNOTRUNNING'] },
  'STO-008': { messageKey: 'errors.storageChanged', retryable: false, causes: [] },
  'STO-018': { messageKey: 'errors.settingsWriteDenied', retryable: false, causes: [] },
  'STO-019': { messageKey: 'errors.settingsFileLocked', retryable: true, causes: [] },
  'STO-020': { messageKey: 'errors.settingsDiskFull', retryable: false, causes: [] },
  'STO-021': { messageKey: 'errors.settingsSaveFailed', retryable: true, causes: [] },
  'STO-022': { messageKey: 'errors.diskSpaceInsufficient', retryable: false, causes: ['RESOURCEDISKSPACEINSUFFICIENT', 'DISKSPACEINSUFFICIENT'] },
  'STO-023': { messageKey: 'errors.fileNotFound', retryable: false, causes: ['FILE_NOT_FOUND'] },
  'STO-024': { messageKey: 'errors.fileNotAccessible', retryable: false, causes: ['FILE_NOT_ACCESSIBLE', 'directoryUnavailable'] },
  'UIP-010': { messageKey: 'errors.pageCrashed', retryable: true, causes: [] },
  'UIP-011': { messageKey: 'errors.engineNotConnected', retryable: true, causes: [] },
  'UIP-017': { messageKey: 'videoCaptions.errorOpeningBrowser', retryable: true, causes: [] },
  'UIP-022': { messageKey: 'errors.captionServiceToggleFailed', retryable: true, causes: [] },
  'UIP-023': { messageKey: 'errors.captionServiceStopFailed', retryable: true, causes: [] },
  'UIP-024': { messageKey: 'errors.windowStateFailed', retryable: true, causes: [] },
  'UIP-025': { messageKey: 'errors.languageChangeFailed', retryable: true, causes: [] },
  'UIP-026': { messageKey: 'errors.meetingsLoadFailed', retryable: true, causes: [] },
  'UIP-027': { messageKey: 'errors.runtimeSettingsFailed', retryable: true, causes: [] },
  'UIP-028': { messageKey: 'errors.browserServiceUnavailable', retryable: true, causes: ['browserConnectionUnavailable', 'browserConnectionLost'] },
  'UIP-029': { messageKey: 'errors.copyDiagnosticsFailed', retryable: true, causes: [] },
  'UIP-030': { messageKey: 'errors.notesSaveFailed', retryable: true, causes: [] },
  'UIP-031': { messageKey: 'errors.modelsLoadFailed', retryable: true, causes: [] },
  'UIP-033': { messageKey: 'errors.settingsStoragePickFailed', retryable: true, causes: [] },
  'UIP-034': { messageKey: 'errors.settingsStorageRestartFailed', retryable: true, causes: [] },
  'UIP-035': { messageKey: 'errors.settingsCaptionStopFailed', retryable: true, causes: [] },
} as const

export type SupportErrorCode = keyof typeof SUPPORT_ERROR_CATALOG
export const SUPPORT_ERROR_CODES = Object.keys(SUPPORT_ERROR_CATALOG) as [SupportErrorCode, ...SupportErrorCode[]]

export function appendSupportCode(message: string, code?: string): string {
  const suffix = code?.trim()
  return suffix && /^(?:[A-Z]+-\d{3}|[45]\d{2})$/.test(suffix) ? `${message.trimEnd()} (${suffix})` : message
}

/**
 * Internal error spellings fold to one token: uppercase, separators removed. A cause therefore
 * reads the same whether the engine wrote `MODEL_MISSING`, `modelMissing` or `MODELMISSING`, and a
 * Chinese sentence contributes nothing because it holds no ASCII identifier.
 */
function normalizeCause(cause: string): string {
  return cause.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

const causeCodes = new Map<string, SupportErrorCode>()
const messageCodes = new Map<string, SupportErrorCode>()
const operationRefinements = new Map<string, Map<string, SupportErrorCode>>()

for (const code of SUPPORT_ERROR_CODES) {
  const entry: SupportErrorEntry = SUPPORT_ERROR_CATALOG[code]
  messageCodes.set(entry.messageKey, code)
  for (const alias of entry.aliases ?? []) messageCodes.set(alias, code)
  for (const cause of entry.causes) causeCodes.set(normalizeCause(cause), code)
  const refines = entry.refines
  if (!refines) continue
  for (const operation of refines.operations) {
    let byGeneric = operationRefinements.get(operation)
    if (!byGeneric) {
      byGeneric = new Map<string, SupportErrorCode>()
      operationRefinements.set(operation, byGeneric)
    }
    for (const generic of refines.from) byGeneric.set(generic, code)
  }
}

/** The operation a failure happened in, as the catalog names it. */
export interface SupportErrorOperation {
  commandType?: string
  action?: string
}

function operationToken(operation: SupportErrorOperation | undefined): string | undefined {
  if (!operation?.commandType) return undefined
  return operation.action ? `${operation.commandType}:${operation.action}` : operation.commandType
}

/**
 * The code a cause belongs to; a cause nobody claims stays the generic failure.
 *
 * The operation only refines a generic code. A cause that names its own failure keeps that code,
 * so the same protocol code reads differently in the operation that gives it a meaning and in the
 * one that does not.
 */
export function supportErrorCodeForCause(cause: string | null | undefined, operation?: SupportErrorOperation): SupportErrorCode {
  if (!cause) return 'ERR-999'
  const direct = Object.hasOwn(SUPPORT_ERROR_CATALOG, cause)
    ? cause as SupportErrorCode : causeCodes.get(normalizeCause(cause)) ?? 'ERR-999'
  const token = operationToken(operation)
  if (!token) return direct
  return operationRefinements.get(token)?.get(direct) ?? direct
}

/** The code a message key belongs to; a key outside the catalog has no code. */
export function supportErrorCodeForMessage(messageKey: string): SupportErrorCode | undefined {
  return messageCodes.get(messageKey)
}
