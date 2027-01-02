import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
const tauri = require.resolve('@tauri-apps/cli/tauri.js')
const env = { ...process.env }
const win = process.platform === 'win32'
const mac = process.platform === 'darwin'
if (win) {
  // PowerShell 7 may otherwise hide Windows PowerShell's built-in modules.
  const modules = resolve(env.SystemRoot, 'System32/WindowsPowerShell/v1.0/Modules')
  env.PSModulePath = modules + delimiter + (env.PSModulePath ?? '')
}
if (mac) env.MACOSX_DEPLOYMENT_TARGET = '13.0'
const local = resolve(cwd, '.cache/cargo')
if (existsSync(resolve(local, 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo'))) {
  env.CARGO_HOME = local
  env.RUSTUP_HOME = resolve(cwd, '.cache/rustup')
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH'
  env[pathKey] = resolve(local, 'bin') + delimiter + process.env.PATH
}
function run(cmd, args) {
  const result = spawnSync(cmd, args, { stdio: 'inherit', env, cwd })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
const args = process.argv.slice(2)
const bundleConfig = './artifacts/tauri-base/bundle-config.json'
if (args[0] === 'bundle' && args[1] === '--preloaded') {
  const preloaded = mkdtempSync('artifacts/tauri-base/preloaded-runtime-bundle-')
  run(process.execPath, ['scripts/stage-runtime-bundle.mjs', preloaded])
  const config = JSON.parse(readFileSync(resolve(cwd, bundleConfig), 'utf8'))
  if (win) config.bundle.windows = {
    nsis: { installerHooks: './build/installer-preloaded.nsh', compression: 'zlib' },
  }
  config.bundle.resources[`./${preloaded}/`] = 'runtime-bundle/'
  const game = JSON.parse(readFileSync(resolve(cwd, 'build/game-component.json'), 'utf8'))
  for (const { path } of game.downloads.flatMap(item => item.files)) {
    if (!path.startsWith('game-unity/unity-libs/')) config.bundle.resources['./build/' + path] = path
  }
  const preloadedConfig = './artifacts/tauri-base/preloaded-bundle-config.json'
  writeFileSync(resolve(cwd, preloadedConfig), JSON.stringify(config))
  args.splice(1, 1, '--config', preloadedConfig)
}
if (['build', 'dev'].includes(args[0])) {
  const dev = args[0] === 'dev'
  const modified = path => statSync(resolve(cwd, path), { throwIfNoEntry: false })?.mtimeMs ?? 0
  function prepare(script, outputs, ...inputs) {
    const built = Math.min(...[].concat(outputs).map(output => modified('build/' + output)))
    if (dev && built && [script, ...inputs].every(path => modified(path) <= built)) return
    if (script.endsWith('.ps1')) run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script])
    else run(process.execPath, [script])
  }
  if (win) {
    prepare('scripts/build-game-easyrpg.mjs', ['game-easyrpg/Launcher.exe', 'game-easyrpg/download.json'],
      'src/host/game/offline_launcher.rs')
    prepare('scripts/build-game-rgss.mjs', ['game-rgss/mkxp-z.i686.exe', 'game-rgss/download.json'])
    const hookPrebuilt = 'native/game-hook/prebuilt/'
    const hookPin = require('../' + hookPrebuilt + 'manifest.json')
    prepare('scripts/build-game-hook.ps1', 'game-hook/manifest.json',
      'native/game-hook/main.cpp', 'native/game-hook/advanced.h', 'native/game-hook/CMakeLists.txt', 'scripts/sha256.ps1',
      hookPrebuilt + 'manifest.json', ...Object.keys(hookPin.files).map(path => hookPrebuilt + path))
  }
  prepare(win ? 'scripts/build-game-unity.ps1' : 'scripts/build-game-unity.mjs',
    ['game-unity/mono-x64/manifest.json', 'game-unity/downloads.json'], 'native/game-unity/prebuilt/source.git-blob',
    'native/game-unity/NolaUnityTranslation.cs', 'native/game-unity/libraries.json')
  run(process.execPath, ['scripts/build-game-component.mjs'])
}
if (['audio', 'build', 'dev'].includes(args[0])) {
  run('cargo', ['build', '--locked', '--release', '--manifest-path', 'native/audio-resample/Cargo.toml'])
}
if (args[0] === 'build') {
  run(process.execPath, ['scripts/build-python.mjs'])
  run(process.execPath, ['scripts/build-browser-host.mjs'])
  if (!win) run(process.execPath, ['scripts/build-screen-target.mjs'])
  const game = JSON.parse(readFileSync(resolve(cwd, 'build/game-component.json'), 'utf8'))
  const resources = {
    [`./${env.NOLA_PACKAGE_ENGINE_OUTPUT ?? 'artifacts/tauri-base/engine/dist'}/NolaPythonEngine/`]: 'engine/',
    './build/tray.png': 'tray.png',
    './build/game-component.json': 'game-component.json',
    ...Object.fromEntries(game.files.map(({ path }) => ['./build/' + path, path])),
    ...(win ? {
      './artifacts/browser-host/NolaBrowserHost.exe': 'browser/NolaBrowserHost.exe',
      './build/icon.ico': 'icon.ico',
    } : {
      './artifacts/browser-host/NolaBrowserHost': 'browser/NolaBrowserHost',
      './artifacts/browser-host/host.py': 'browser/host.py',
      './build/screen-target/nola-screen-target': 'screen-target/nola-screen-target',
    }),
  }
  const ffmpeg = win ? 'ffmpeg.exe' : 'ffmpeg'
  for (const suffix of ['', '.LICENSE', '.README']) {
    if (suffix && !existsSync(resolve(cwd, 'node_modules/ffmpeg-static', ffmpeg + suffix))) continue
    resources['./node_modules/ffmpeg-static/' + ffmpeg + suffix] = 'media/' + ffmpeg + suffix
  }
  const { author, description, license } = require('../package.json')
  const bundle = {
    resources, publisher: author, shortDescription: description, license,
    category: mac ? 'Productivity' : 'Utility',
    targets: win ? ['nsis'] : mac ? ['dmg'] : ['deb', 'rpm'],
  }
  if (mac) {
    writeFileSync(resolve(cwd, 'artifacts/tauri-base/Info.plist'), [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<plist version="1.0"><dict>',
      '<key>NSMicrophoneUsageDescription</key>',
      '<string>Nola uses the selected microphone for live translation.</string>',
      '<key>NSScreenCaptureUsageDescription</key>',
      '<string>Nola captures the selected screen or window to translate its text.</string>',
      '<key>NSAudioCaptureUsageDescription</key>',
      '<string>Nola transcribes audio from the selected application or system output.</string>',
      '</dict></plist>',
    ].join('\n'))
    bundle.macOS = {
      infoPlist: './artifacts/tauri-base/Info.plist', minimumSystemVersion: '13.0',
      signingIdentity: '-', hardenedRuntime: false,
    }
  } else if (!win) {
    const common = ['fontconfig', 'pulseaudio-utils', 'xdg-utils']
    bundle.linux = {
      deb: { depends: [...common, 'libwebkit2gtk-4.1-0', 'libayatana-appindicator3-1', 'libsecret-1-0',
        'libpipewire-0.3-0 | libpipewire-0.3-0t64', 'libgbm1', 'libxdo3', 'libx11-6'] },
      rpm: { depends: [...common, 'webkit2gtk4.1', '(libayatana-appindicator-gtk3 or libappindicator-gtk3)',
        'libsecret', 'pipewire-libs', 'mesa-libgbm', 'libxdo', 'libX11'] },
    }
  }
  writeFileSync(resolve(cwd, bundleConfig), JSON.stringify({ bundle }))
  args.push('--config', bundleConfig)
}
if (args[0] !== 'audio') {
  run(process.execPath, [tauri, ...args])
}
