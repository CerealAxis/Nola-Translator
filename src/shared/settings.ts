import { LANGUAGE_CODES } from './languages'
import { COMMUNITY_DESKTOP_THEMES } from './desktop-theme-presets'
import { TWEAKCN_DESKTOP_THEMES } from './tweakcn-desktop-themes'
import type { ModelPolicy } from './model-policy'
import type { ModelWorkspace } from './model-workspace'
import { DEFAULT_MODEL_GATEWAY, type ModelGatewaySettings } from './model-gateway'
import { DEFAULT_COMPUTE_SETTINGS, type ComputeSettings } from './compute'
import { DEFAULT_STORAGE_POLICY, type StoragePolicy } from './desktop-data'
import { GITHUB_PROXY_AUTO } from './github-proxies'
import { PYPI_MIRROR_AUTO, PYTORCH_WHEEL_MIRROR_AUTO } from './pypi-mirrors'

export type OverlaySettings = {
  mode: 'free' | 'top' | 'bottom'
  colorScheme: 'dark' | 'light'
  alwaysOnTop: boolean
  fontSize: number
  fontWeight: number
  translationFontSize: number
  translationFontWeight: number
  sourceColor: string
  translationColor: string
  backgroundColor: string
  backgroundOpacity: number
  lineHeight: number
  translationLineHeight: number
  showSource: boolean
  showTranslation: boolean
  /** `rolling` scrolls both streams up as one block; `sentence` breaks per segment. */
  layout: 'rolling' | 'sentence'
}

/**
 * The caption block drawn inside a browser video. A single-member `layout` union: the block always
 * pairs each source segment with its translation, so there is no other arrangement to store.
 */
/**
 * Where the browser extension's caption audio comes from. `tab` is the page's own playback,
 * captured in the tab; `system` is captured by the desktop from an output device, which is why it
 * also carries a device id. The extension reads this to fill `source` and `deviceId` on `start`.
 */
export type VideoCaptionAudioSource = 'tab' | 'system'

export type VideoCaptionSettings = {
  showSource: boolean
  showTranslation: boolean
  /** Per-segment bilingual pairing; the video overlay has no rolling mode. */
  layout: 'sentence'
  fontSize: number
  /** Percent of the video height where the caption block's bottom edge sits, 0..100. */
  position: number
  /**
   * `tab` alone, or `system` plus the device id in `audioDeviceId`. Same convention as
   * `RecognitionSettings.audioSource`: the device is only meaningful for a desktop-side capture,
   * so the two fields stay separate instead of overloading one string with a sentinel.
   *
   * Optional because the browser extension builds its own config object on this type and merges the
   * desktop's copy field by field, across independently shipped versions — the desktop always writes
   * a value (`DEFAULT_SETTINGS`, then sanitized on load and on write), the extension tolerates its
   * absence. Required here would break every extension build on the field's introduction.
   */
  audioSource?: VideoCaptionAudioSource
  /** The output device for `audioSource: 'system'`; absent or ignored when it is `tab`. */
  audioDeviceId?: string
}

/** Appearance preferences for captions rendered by the browser extension. */
export type BrowserCaptionStyleSettings = {
  showSource: boolean
  showTranslation: boolean
  colorScheme: 'dark' | 'light'
  fontFamily: string
  sourceFontSize: number
  translationFontSize: number
  lineHeight: number
  sourceColor: string
  translationColor: string
  backgroundColor: string
  backgroundOpacity: number
  /** Percent of video height between its bottom edge and the caption block, 0..30. */
  bottomOffset: number
}

/** Network sources and proxying for every outbound download the app makes. */
export type NetworkSettings = {
  /** Whether Hugging Face downloads use the region-aware automatic mirror route. */
  useHuggingFaceMirror: boolean
  /** Legacy switch retained for settings-file compatibility; pypiMirrorUrl now controls PyPI alone. */
  usePypiMirror: boolean
  /** `off`, automatic routing, or a manually selected pip index. */
  pypiMirrorUrl: string
  /**
   * Wheel host for component packages such as torch. Holds a `PYTORCH_WHEEL_MIRROR_NODES` entry:
   * `off`, automatic routing, a manually selected mirror, or the official PyTorch wheel source.
   */
  pytorchWheelMirrorUrl: string
  /** Legacy switch retained for settings-file compatibility; githubAccelerateUrl now controls routing. */
  useGithubAccelerate: boolean
  /**
   * Prefixed onto a GitHub release asset URL (`prefix + url`). Holds a `GITHUB_PROXY_NODES` entry or
   * `GITHUB_PROXY_AUTO`, which probes the catalog in mainland China and uses direct downloads elsewhere.
   * `off`, `auto`, or a manually selected node.
   */
  githubAccelerateUrl: string
  /** Empty disables proxying whatever the three scope switches below say. */
  proxyUrl: string
  proxyForPip: boolean
  proxyForModelDownload: boolean
  proxyForRuntimeDownload: boolean
}

export type AppSettings = {
  version: 3
  onboardingStatus?: 'pending' | 'completed' | 'dismissed'
  theme: 'system' | 'light' | 'dark'
  uiLanguage: 'auto' | 'zh-CN' | 'zh-TW' | 'zh-HK' | 'ko' | 'ja' | 'en'
  modelStoragePath: string
  network: NetworkSettings
  recognition: RecognitionSettings
  recording: RecordingSettings
  storagePolicy: StoragePolicy
  appearance: AppearancePrefs
  videoShortcuts: Record<VideoShortcutCommand, string>
  comicShortcuts: ComicShortcutSettings
  overlay: OverlaySettings
  videoCaptions: VideoCaptionSettings
  browserCaptions: BrowserCaptionStyleSettings
  translation: TranslationSettings
  compute: ComputeSettings
  browserConnection: { enabled: boolean }
  synthesis: { modelId: string; voice: string; voiceRef?: import('./tts/voice-ref').TtsVoiceRef;
    legacyVoice?: import('./tts/migration').LegacyVoiceOrigin }
  realtime?: RealtimeSettings
  voiceAssistant?: import('./voice-assistant').AssistantSettings
  meetingMode?: import('./meeting-mode').MeetingModeSettings
  modelGateway: ModelGatewaySettings
  modelPolicy?: ModelPolicy
  modelWorkspace?: ModelWorkspace
  closeBehavior: 'tray' | 'quit'
}

export const REALTIME_S2S_MODELS = ['qwen3.8-livetranslate-flash-realtime', 'qwen3.5-livetranslate-flash-realtime'] as const
export type RealtimeS2sModel = typeof REALTIME_S2S_MODELS[number]

export type RealtimeSettings = {
  captionsEnabled?: boolean
  outputMode?: 'source' | 'translation' | 'speech'
  speechOutputDeviceId?: string
  extraTargets?: string[]
  speechTargetLanguage?: string
  s2sModel?: RealtimeS2sModel | null
  // 省略时沿用原同传默认模型，显式置空时不自动切换服务。
  desktopS2sModel?: import('./live-translation').DirectTranslator | null
  quickS2sModel?: import('./live-translation').DesktopS2sModel | null
  workspaceS2sModel?: RealtimeS2sModel | null
  browserS2sModel?: import('./live-translation').DesktopS2sModel | null
  defaultPipeline?: 'cascade' | 's2s'
  virtualInputDeviceId?: string
}

export function defaultRealtimeS2s(settings: AppSettings): RealtimeS2sModel | null {
  const realtime = settings.realtime
  if (realtime?.defaultPipeline === 'cascade' || realtime?.s2sModel === null) return null
  return realtime?.s2sModel ?? (realtime?.defaultPipeline === 's2s' ? REALTIME_S2S_MODELS[0] : null)
}

export type RecordingSettings = {
  /** Saved under the original key for compatibility. Controls the realtime caption and audio record. */
  keepAudio: boolean
  transcribeOnly?: boolean
}

export type UiFont = string

export const TYPOGRAPHY_STYLES = ['h1', 'h2', 'h3', 'h4', 'body', 'small', 'muted', 'code'] as const
export type TypographyStyle = typeof TYPOGRAPHY_STYLES[number]
export type TypographyPreferences = Partial<Record<TypographyStyle, { font?: UiFont; size?: number | null }>>
export const TYPOGRAPHY_SIZE = { min: 10, max: 72 } as const

export const PALETTE_COLORS = ['white', 'blue', 'gray', 'red', 'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5'] as const
export type PaletteColor = typeof PALETTE_COLORS[number]
export const THEME_SURFACE_COLORS = ['surface', 'ink', 'card'] as const
const DESKTOP_PALETTE_KEYS = [...PALETTE_COLORS, ...THEME_SURFACE_COLORS]
export type PalettePreferences = Partial<Record<typeof DESKTOP_PALETTE_KEYS[number], string | null>>

const NOLA_THEME = {
  id: 'nola',
  label: 'Nola Translator',
  light: {} as PalettePreferences,
  dark: {} as PalettePreferences,
} as const

export const DESKTOP_THEMES = [NOLA_THEME, ...COMMUNITY_DESKTOP_THEMES, ...TWEAKCN_DESKTOP_THEMES] as const
export const DESKTOP_PRESET_IDS = DESKTOP_THEMES.map(theme => theme.id)
export const DESKTOP_THEME_IDS = [...DESKTOP_PRESET_IDS, 'custom'] as const

export type ImportedDesktopThemeId = `imported-${string}`
type DesktopPresetId = typeof DESKTOP_PRESET_IDS[number] | ImportedDesktopThemeId
export type DesktopColorMode = 'light' | 'dark'

export type DesktopThemeDocument = {
  label: string
  light: PalettePreferences
  dark: PalettePreferences
  typography: TypographyPreferences
}

export type ImportedDesktopTheme = DesktopThemeDocument & { id: ImportedDesktopThemeId }

type DesktopThemeStyle = {
  palette: PalettePreferences
  typography: TypographyPreferences
}

export type AppearancePrefs = DesktopThemeStyle & {
  themeId: DesktopPresetId | 'custom'
  customTheme?: DesktopThemeStyle & { baseThemeId?: DesktopPresetId }
  importedThemes?: ImportedDesktopTheme[]
  bottomBar: 'fixed' | 'floating'
  pageTransition: 'slide' | 'fade'
  glass: 'off' | 'standard' | 'ultra'
  density: 'compact' | 'comfortable'
  reduceMotion: boolean
}

export const DEFAULT_APPEARANCE: AppearancePrefs = {
  themeId: NOLA_THEME.id,
  palette: Object.fromEntries(PALETTE_COLORS.map(color => [color, null])),
  typography: Object.fromEntries(TYPOGRAPHY_STYLES.map(style => [style, { font: 'system', size: null }])),
  bottomBar: 'fixed',
  pageTransition: 'fade',
  glass: 'ultra',
  density: 'compact',
  reduceMotion: false,
}

export function desktopThemeBaseId(appearance: AppearancePrefs): DesktopPresetId {
  return appearance.themeId === 'custom' ? appearance.customTheme?.baseThemeId ?? NOLA_THEME.id : appearance.themeId
}

export function desktopThemePalette(
  themeId: DesktopPresetId, mode: DesktopColorMode, overrides?: PalettePreferences,
  importedThemes?: readonly ImportedDesktopTheme[],
): PalettePreferences {
  const importedPreset = importedThemes?.find(theme => theme.id === themeId)
  const preset = importedPreset ?? DESKTOP_THEMES.find(theme => theme.id === themeId) ?? NOLA_THEME
  const palette: PalettePreferences = { ...preset[mode] }
  // Preserve the first series color of older built-in presets before applying user overrides.
  if (!importedPreset && palette['chart-1'] == null && palette.blue != null) palette['chart-1'] = palette.blue
  for (const color of DESKTOP_PALETTE_KEYS) {
    const value = overrides?.[color]
    if (value != null) palette[color] = value
  }
  if (overrides?.white != null) {
    const role = mode === 'dark' ? 'ink' : 'card'
    if (overrides[role] == null) delete palette[role]
  }
  return palette
}

function saveCustomTheme(appearance: AppearancePrefs, baseThemeId: DesktopPresetId): AppearancePrefs {
  const { palette, typography } = appearance
  return { ...appearance, themeId: 'custom', customTheme: { palette, typography, baseThemeId } }
}

export function restoreSavedDesktopTheme(appearance: AppearancePrefs): AppearancePrefs {
  if (appearance.themeId.startsWith('imported-') &&
      !appearance.importedThemes?.some(theme => theme.id === appearance.themeId)) {
    return { ...appearance, themeId: NOLA_THEME.id, palette: DEFAULT_APPEARANCE.palette,
      typography: DEFAULT_APPEARANCE.typography }
  }
  if (appearance.themeId === 'custom') return saveCustomTheme(appearance, desktopThemeBaseId(appearance))
  if (appearance.customTheme || appearance.themeId !== NOLA_THEME.id) return appearance

  const changedPalette = PALETTE_COLORS.some(color => appearance.palette[color] != null)
  const changedTypography = Object.values(appearance.typography).some(style =>
    (style.font ?? 'system') !== 'system' || style.size != null,
  )
  return changedPalette || changedTypography ? saveCustomTheme(appearance, NOLA_THEME.id) : appearance
}

export function mergeAppearance(base: AppearancePrefs, patch?: Partial<AppearancePrefs>): AppearancePrefs {
  if (!patch) return base

  const custom = patch.customTheme ?? base.customTheme
  const importedThemes = patch.importedThemes ?? base.importedThemes
  const imported = importedThemes?.find(theme => theme.id === patch.themeId)
  const source = patch.themeId === undefined ? base : patch.themeId === 'custom' ? custom ?? base : {
    palette: DEFAULT_APPEARANCE.palette,
    typography: imported?.typography ?? DEFAULT_APPEARANCE.typography,
  }
  const palette = patch.palette ? { ...source.palette, ...patch.palette } : source.palette
  const typography = patch.typography ? { ...source.typography } : source.typography
  for (const style of TYPOGRAPHY_STYLES) {
    const change = patch.typography?.[style]
    if (change) typography[style] = { ...typography[style], ...change }
  }

  const editsTheme = Object.keys(patch.palette ?? {}).length > 0 || Object.keys(patch.typography ?? {}).length > 0
  const themeId = patch.themeId ?? (editsTheme ? 'custom' : base.themeId)
  const appearance = { ...base, ...patch, themeId, palette, typography }
  const baseThemeId = patch.themeId === 'custom' && custom ? custom.baseThemeId ?? NOLA_THEME.id : desktopThemeBaseId(base)
  return themeId === 'custom' ? saveCustomTheme(appearance, baseThemeId) : appearance
}

export const VIDEO_SHORTCUT_COMMANDS = ['lineBreak', 'splitCue', 'mergeCue'] as const
export type VideoShortcutCommand = typeof VIDEO_SHORTCUT_COMMANDS[number]

export const COMIC_SHORTCUT_COMMANDS = ['previous', 'next', 'applyNext', 'delete', 'undo', 'redo', 'selection'] as const
export type ComicShortcutCommand = typeof COMIC_SHORTCUT_COMMANDS[number]
export type ComicShortcutSettings = Record<ComicShortcutCommand, string>

/**
 * A shipped recognition model, or a `hub:<owner>/<name>` id for a model installed from Hugging
 * Face. The trailing `string & {}` keeps autocomplete on the known ids while still accepting a
 * custom one; `settings-schema.ts` is the runtime mirror of this union.
 */
export type RecognitionModelId = 'qwen3-asr-1.7b-hf' | 'qwen3-asr-0.6b-hf' | 'sensevoice-small' | (string & {})

export type RecognitionSettings = {
  max_segment_ms?: number
  silence_end_ms?: number
  provider?: RecognitionProvider
  aliyunAsrEndpoint?: string
  aliyunS2sEndpoint?: string
  aliyunWorkspaceId?: string
  aliyunRegion?: 'cn-beijing' | 'ap-southeast-1'
  aliyunModel?: AliyunRecognitionModel
  /**
   * MiniMax ASR address. `api.minimax.cn` serves mainland accounts and `api.minimax.io` serves
   * international ones against the same `/v1/speech_to_text` path, so this is a setting rather
   * than a constant. Aliyun derives its address from the workspace and region instead.
   */
  minimaxEndpoint?: string
  minimaxModel?: MinimaxRecognitionModel
  modelId: RecognitionModelId
  sourceLanguage: string
  /** `defaultOutput` or an audio device id; shared so the overlay can start a session with the same source. */
  audioSource: string
}

/** Cloud recognition selects its remote model independently of the saved local model id. */
export type RecognitionProvider = 'local' | 'aliyun' | 'minimax' | 'deepseek'
export const ALIYUN_ASR_MODELS = ['qwen3-asr-flash-realtime', 'fun-asr-realtime', 'qwen-audio-3.1-asr-flash-streaming'] as const
export type AliyunRecognitionModel = typeof REALTIME_S2S_MODELS[number] | typeof ALIYUN_ASR_MODELS[number]
export const ALIYUN_RECOGNITION_MODELS: readonly AliyunRecognitionModel[] = [...ALIYUN_ASR_MODELS, ...REALTIME_S2S_MODELS]
/** `asr-1.0` is the only model the endpoint enumerates. */
export type MinimaxRecognitionModel = 'asr-1.0'
export const MINIMAX_RECOGNITION_MODELS: readonly MinimaxRecognitionModel[] = ['asr-1.0']
export const RECOGNITION_PROVIDERS: readonly RecognitionProvider[] = ['local', 'aliyun', 'minimax', 'deepseek']

/** Native recognition translation reuses the Aliyun socket; other providers run separately. */
export type TranslationProvider = 'local' | 'cloud' | 'microsoft' | 'mymemory' | 'google' | 'index-translate' | 'recognition'
/** Native recognition translation is not an independent service that can be retried as a backup. */
export type FallbackTranslationProvider = Exclude<TranslationProvider, 'recognition'>

/**
 * The HTTP protocol a cloud endpoint actually speaks.
 */
export type CloudApiFormat = 'chat-completions' | 'chat-responses' | 'anthropic' | 'ollama'

/**
 * The providers that need an API key — the top-level keys of `credentials.json`. `local` has no
 * key slot at all, and `cloud` may hold none either: the OpenAI-shaped and Ollama endpoints omit
 * the Authorization header when the key is empty, while the Anthropic, Microsoft, and Google
 * shapes refuse without one.
 */
export const MIMO_TTS_MODEL = 'mimo-v2.5-tts'
export const MIMO_TTS_BINDING = `cloud:${MIMO_TTS_MODEL}`
export const MIMO_TTS_NAME = 'MiMo TTS(API)'
export const MIMO_TTS_LANGUAGES = ['zh', 'zh-Hant', 'en'] as const
export type CredentialProvider = 'cloud' | 'fallback-cloud' | 'microsoft' | 'google' | 'fallback-google' | 'aliyun-asr' | 'minimax-asr' | 'deepseek-asr' | 'mimo-tts' | `cloud-model:${string}` | `live-s2s:${string}`
export const CREDENTIAL_PROVIDERS: readonly CredentialProvider[] = ['cloud', 'fallback-cloud', 'aliyun-asr', 'minimax-asr', 'deepseek-asr', 'mimo-tts', 'live-s2s:openai', 'live-s2s:gemini']

export function isCredentialProvider(value: unknown): value is CredentialProvider {
  return typeof value === 'string' && (CREDENTIAL_PROVIDERS.includes(value as CredentialProvider) || /^cloud-model:[a-zA-Z0-9_-]{1,64}$/.test(value))
}

export interface CustomTranslationModel {
  id: string
  name: string
  endpoint: string
  model: string
  apiFormat: CloudApiFormat
  contextWindow: number
  maxOutputTokens: number
  languages: string[]
  sourceLanguages?: string[]
  images?: boolean
}

/**
 * Recommended Hy-MT2 sizes and quantizations, or a hub id for an installed GGUF.
 * Only meaningful when provider is `local`.
 */
export type Hymt2ModelId = 'hy-mt2-1.8b-q4-k-m' | 'hy-mt2-1.8b-q3-k-m' | 'hy-mt2-1.8b-iq2-m' | 'hy-mt2-7b-q4-k-m' | (string & {})

export type TranslationSettings = {
  providerOverrides?: Partial<Record<'google' | 'microsoft' | 'index-translate', { endpoint: string; model?: string }>>
  provider: TranslationProvider
  localModelId: string
  /** Only read when provider is `cloud`. Passed through as a base; the engine appends the path its format needs. */
  cloudEndpoint: string
  cloudModel: string
  cloudApiFormat: CloudApiFormat
  /** A display label for the user's own cloud configurations; never sent to the engine. */
  cloudName: string
  cloudContextWindow: number
  cloudMaxOutputTokens: number
  customModels?: CustomTranslationModel[]
  customModelId?: string
  cloudLanguages?: string[]
  cloudSourceLanguages?: string[]
  microsoftEndpoint: string
  microsoftRegion: string
  mymemoryEndpoint?: string
  mymemoryEmail?: string
  translateIntermediate: boolean
  intermediateTranslationIntervalMs: number
  targetLanguage: string
  /** Optional provider used only after every final-caption attempt with the primary has failed. */
  fallback: FallbackTranslationSettings
}

/** Independent connection settings for the final-caption fallback translator. */
export type FallbackTranslationSettings = {
  provider: FallbackTranslationProvider | 'disabled'
  cloudEndpoint: string
  cloudModel: string
  cloudApiFormat: CloudApiFormat
  cloudContextWindow: number
  cloudMaxOutputTokens: number
  microsoftEndpoint: string
  microsoftRegion: string
  mymemoryEndpoint: string
  mymemoryEmail: string
}

/**
 * A fresh configuration for one API format: endpoint plus model id. The field names match
 * `TranslationSettings` so the pair can be applied as an `AppSettingsPatch.translation` directly.
 */
export type CloudFormatDefaults = {
  cloudEndpoint: string
  cloudModel: string
}

export type AppSettingsPatch = Omit<Partial<AppSettings>, 'recognition' | 'recording' | 'storagePolicy' | 'appearance' | 'videoShortcuts' | 'comicShortcuts' | 'overlay' | 'videoCaptions' | 'browserCaptions' | 'translation' | 'compute' | 'network' | 'modelStoragePath' | 'version' | 'browserConnection' | 'synthesis' | 'modelGateway' | 'realtime'> & {
  synthesis?: Partial<AppSettings['synthesis']>
  realtime?: Partial<RealtimeSettings>
  modelGateway?: Partial<ModelGatewaySettings>
  network?: Partial<NetworkSettings>
  compute?: Partial<ComputeSettings>
  recognition?: Partial<RecognitionSettings>
  recording?: Partial<RecordingSettings>
  storagePolicy?: Partial<StoragePolicy>
  appearance?: Partial<AppearancePrefs>
  videoShortcuts?: Partial<AppSettings['videoShortcuts']>
  comicShortcuts?: Partial<ComicShortcutSettings>
  overlay?: Partial<OverlaySettings>
  videoCaptions?: Partial<VideoCaptionSettings>
  browserCaptions?: Partial<BrowserCaptionStyleSettings>
  translation?: Omit<Partial<TranslationSettings>, 'fallback'> & { fallback?: Partial<FallbackTranslationSettings> }
}

export const RECOGNITION_MODEL_IDS = [
  'qwen3-asr-1.7b-hf', 'qwen3-asr-0.6b-hf', 'sensevoice-small',
  'qwen3-asr-0.6b-gguf-q4-k-m', 'qwen3-asr-1.7b-gguf-q4-k-m', 'qwen3-asr-0.6b-gguf-q8-0',
  'qwen3-asr-0.6b-gguf-bf16', 'qwen3-asr-1.7b-gguf-q8-0', 'qwen3-asr-1.7b-gguf-bf16',
  'qwen3-asr-0.6b-gguf-iq4-xs', 'qwen3-asr-0.6b-gguf-q3-k-l',
  'qwen3-asr-0.6b-gguf-q3-k-m', 'qwen3-asr-0.6b-gguf-q4-k-s',
  'qwen3-asr-0.6b-gguf-q5-k-m', 'qwen3-asr-0.6b-gguf-q5-k-s', 'qwen3-asr-0.6b-gguf-q6-k',
  'qwen3-asr-1.7b-gguf-iq4-xs', 'qwen3-asr-1.7b-gguf-q2-k', 'qwen3-asr-1.7b-gguf-q3-k-l',
  'qwen3-asr-1.7b-gguf-q3-k-m', 'qwen3-asr-1.7b-gguf-q3-k-s', 'qwen3-asr-1.7b-gguf-q4-k-s',
  'qwen3-asr-1.7b-gguf-q5-k-m', 'qwen3-asr-1.7b-gguf-q5-k-s', 'qwen3-asr-1.7b-gguf-q6-k',
  'fun-asr-nano-2512-pytorch', 'fun-asr-mlt-nano-2512-pytorch',
  'sensevoice-small-crisp-q4-k', 'sensevoice-small-crisp-q8-0', 'sensevoice-small-crisp-f16',
  'qwen3-asr-0.6b-crisp-q4-k', 'qwen3-asr-0.6b-crisp-q8-0', 'qwen3-asr-0.6b-crisp-f16',
  'qwen3-asr-1.7b-crisp-q4-k', 'qwen3-asr-1.7b-crisp-q8-0', 'qwen3-asr-1.7b-crisp-f16',
  'fun-asr-nano-q4-k', 'fun-asr-nano-q8-0', 'fun-asr-nano-f16',
  'vibevoice-asr-q4-k', 'vibevoice-asr-q8-0', 'vibevoice-asr-f16',
  'whisper-tiny-pytorch', 'whisper-base-pytorch', 'whisper-small-pytorch', 'whisper-medium-pytorch', 'whisper-large-v3-turbo-pytorch',
  'whisper-tiny-onnx-int8', 'whisper-base-onnx-int8', 'whisper-small-onnx-int8', 'whisper-medium-onnx-int8', 'whisper-large-v3-turbo-onnx-int8', 'whisper-large-v3-onnx-int8',
  'whisper-tiny', 'whisper-base', 'whisper-small', 'whisper-medium', 'whisper-large-v3-turbo-q5-0', 'whisper-large-v3-q5-0',
  'haas-ja-v1.0-pytorch', 'haas-ja-v1.0-onnx-int4', 'haas-ja-v1.0-onnx-int8', 'haas-ja-v1.0-onnx-fp32',
  'haas-ja-v1.0-crisp-q8-0', 'haas-ja-v1.0-crisp-q4-k', 'haas-ja-v1.0-crisp-q3-mixed', 'haas-ja-v1.0-crisp-f16',
  'moss-transcribe-diarize-0.9b-crisp-q4-k', 'moss-transcribe-diarize-0.9b-crisp-q8-0',
  'moss-transcribe-diarize-0.9b-pytorch-bf16', 'moss-transcribe-diarize-0.9b-onnx-int4',
  'mimo-v2.5-asr-q4-k', 'mimo-v2.5-asr-f16',
] as const satisfies readonly RecognitionModelId[]

export const RECOGNITION_MODEL_LABELS: Record<RecognitionModelId, string> = {
  'qwen3-asr-1.7b-hf': 'Qwen3-ASR 1.7B',
  'qwen3-asr-0.6b-hf': 'Qwen3-ASR 0.6B',
  'sensevoice-small': 'SenseVoiceSmall',
  ...Object.fromEntries(RECOGNITION_MODEL_IDS.filter(id => !['qwen3-asr-1.7b-hf', 'qwen3-asr-0.6b-hf', 'sensevoice-small'].includes(id)).map(id => [id, id])),
}

export const TRANSLATION_PROVIDERS: readonly TranslationProvider[] = ['local', 'cloud', 'index-translate', 'microsoft', 'mymemory', 'google', 'recognition']

export const CLOUD_API_FORMATS: readonly CloudApiFormat[] = ['chat-completions', 'chat-responses', 'anthropic', 'ollama']

/** Recommended Hy-MT2 presets; ids come from the engine's models/catalog.py. */
export const HYMT2_MODEL_IDS: readonly Hymt2ModelId[] = ['hy-mt2-1.8b-q4-k-m', 'hy-mt2-1.8b-q3-k-m', 'hy-mt2-1.8b-iq2-m', 'hy-mt2-7b-q4-k-m']

export const HYMT2_MODEL_LABELS: Record<Hymt2ModelId, string> = {
  'hy-mt2-1.8b-q4-k-m': 'Q4_K_M · 1.13 GB · 质量基准',
  'hy-mt2-1.8b-q3-k-m': 'Q3_K_M · 951 MB · 专名最稳',
  'hy-mt2-1.8b-iq2-m': 'UD-IQ2_M · 723 MB · 体积最小',
  'hy-mt2-7b-q4-k-m': '7B · Q4_K_M · 4.62 GB',
}

/** Catalog fallback for remote providers and persisted language validation. */
export const SOURCE_LANGUAGE_OPTIONS: readonly string[] = ['auto', ...LANGUAGE_CODES]
export const NO_TRANSLATION_LANGUAGE = 'none'
export const TARGET_LANGUAGE_OPTIONS: readonly string[] = [NO_TRANSLATION_LANGUAGE, ...LANGUAGE_CODES]

const DEFAULT_OPENAI_TRANSLATION_MODEL = 'gpt-6-luna'

export const DEFAULT_SETTINGS: AppSettings = {
  compute: { ...DEFAULT_COMPUTE_SETTINGS },
  browserConnection: { enabled: true },
  synthesis: { modelId: '', voice: '' },
  realtime: { outputMode: 'translation', speechOutputDeviceId: '' },
  modelGateway: { ...DEFAULT_MODEL_GATEWAY },
  closeBehavior: 'tray',
  version: 3,
  theme: 'system',
  uiLanguage: 'auto',
  modelStoragePath: '',
  network: {
    useHuggingFaceMirror: true,
    usePypiMirror: true,
    pypiMirrorUrl: PYPI_MIRROR_AUTO,
    pytorchWheelMirrorUrl: PYTORCH_WHEEL_MIRROR_AUTO,
    useGithubAccelerate: true,
    githubAccelerateUrl: GITHUB_PROXY_AUTO,
    proxyUrl: '',
    proxyForPip: false,
    proxyForModelDownload: false,
    proxyForRuntimeDownload: false,
  },
  recognition: {
    max_segment_ms: 10000,
    silence_end_ms: 800,
    provider: 'local',
    aliyunWorkspaceId: '',
    aliyunRegion: 'cn-beijing',
    aliyunModel: ALIYUN_ASR_MODELS[0],
    minimaxEndpoint: 'https://api.minimax.cn/v1/speech_to_text',
    minimaxModel: 'asr-1.0',
    modelId: 'qwen3-asr-1.7b-hf',
    sourceLanguage: 'auto',
    audioSource: 'defaultOutput',
  },
  recording: {
    keepAudio: false,
  },
  storagePolicy: { ...DEFAULT_STORAGE_POLICY },
  appearance: { ...DEFAULT_APPEARANCE },
  videoShortcuts: { lineBreak: 'Shift+Enter', splitCue: 'Enter', mergeCue: 'Backspace' },
  comicShortcuts: {
    previous: 'A',
    next: 'D',
    applyNext: 'CommandOrControl+Enter',
    delete: 'Delete',
    undo: 'CommandOrControl+Z',
    redo: 'CommandOrControl+Shift+Z',
    selection: 'Escape',
  },
  overlay: {
    mode: 'bottom',
    colorScheme: 'dark',
    alwaysOnTop: true,
    fontSize: 17,
    fontWeight: 500,
    translationFontSize: 16,
    translationFontWeight: 400,
    sourceColor: '#F7F7F7',
    translationColor: '#D7DEE8',
    backgroundColor: '#0D0E10',
    backgroundOpacity: 0.96,
    lineHeight: 1.3,
    translationLineHeight: 1.35,
    showSource: true,
    showTranslation: true,
    layout: 'rolling',
  },
  videoCaptions: {
    showSource: true,
    showTranslation: true,
    layout: 'sentence',
    fontSize: 24,
    position: 82,
    audioSource: 'system',
  },
  browserCaptions: {
    showSource: true,
    showTranslation: true,
    colorScheme: 'dark',
    fontFamily: 'Segoe UI Variable',
    sourceFontSize: 20,
    translationFontSize: 16,
    lineHeight: 1.3,
    sourceColor: '#F7F7F7',
    translationColor: '#D7DEE8',
    backgroundColor: '#0D0E10',
    backgroundOpacity: 0.85,
    bottomOffset: 5,
  },
  translation: {
    provider: 'local',
    localModelId: 'hy-mt2-1.8b-q3-k-m',
    cloudEndpoint: 'https://api.openai.com/v1',
    cloudModel: DEFAULT_OPENAI_TRANSLATION_MODEL,
    cloudApiFormat: 'chat-completions',
    cloudName: '',
    cloudContextWindow: 128000,
    cloudMaxOutputTokens: 4096,
    microsoftEndpoint: 'https://edge.microsoft.com/translate',
    microsoftRegion: '',
    mymemoryEndpoint: 'https://api.mymemory.translated.net/get',
    mymemoryEmail: '',
    translateIntermediate: true,
    intermediateTranslationIntervalMs: 500,
    targetLanguage: 'zh',
    fallback: {
      provider: 'disabled',
      cloudEndpoint: 'https://api.openai.com/v1',
      cloudModel: DEFAULT_OPENAI_TRANSLATION_MODEL,
      cloudApiFormat: 'chat-completions',
      cloudContextWindow: 128000,
      cloudMaxOutputTokens: 4096,
      microsoftEndpoint: 'https://edge.microsoft.com/translate',
      microsoftRegion: '',
      mymemoryEndpoint: 'https://api.mymemory.translated.net/get',
      mymemoryEmail: '',
    },
  },
}

/**
 * A fresh configuration per API format: endpoint plus model id. These follow the **format**, not
 * the vendor — the engine appends the path each format needs (`/chat/completions`, `/responses`,
 * `/v1/messages`, `/api/chat`), so a base left over from another format is silently wrong.
 * `DEFAULT_SETTINGS.translation` is the `chat-completions` row, the starting value for a new install.
 */
export const CLOUD_FORMAT_DEFAULTS: Record<CloudApiFormat, CloudFormatDefaults> = {
  'chat-completions': { cloudEndpoint: 'https://api.openai.com/v1', cloudModel: DEFAULT_OPENAI_TRANSLATION_MODEL },
  'chat-responses': { cloudEndpoint: 'https://api.openai.com/v1', cloudModel: DEFAULT_OPENAI_TRANSLATION_MODEL },
  // Anthropic takes a bare origin: the engine appends `/v1/messages`, so there is no `/v1` here.
  anthropic: { cloudEndpoint: 'https://api.anthropic.com', cloudModel: 'claude-haiku-4-5' },
  // `/api/chat` carries its own version segment, so this base stops at the host; the default is the local server.
  ollama: { cloudEndpoint: 'http://127.0.0.1:11434', cloudModel: 'qwen3:4b' },
}
