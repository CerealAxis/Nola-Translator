import { build, transformWithEsbuild } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { copyFile, cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const release = JSON.parse(await readFile(resolve(root, '../version.json'), 'utf8'))
const firefox = process.argv.includes('--firefox')
const identity = await readFile(resolve(root, '../../src/shared/browser.ts'), 'utf8')
const key = identity.match(/BROWSER_EXTENSION_KEY = '([^']+)'/)?.[1]
const firefoxId = identity.match(/FIREFOX_EXTENSION_ID = '([^']+)'/)?.[1]
if (!key || (firefox && !firefoxId)) throw new Error('Missing extension identity')
const outDir = resolve(root, firefox ? 'dist-firefox' : 'dist')
const common = { configFile: false, root, resolve: { alias: [
  // Shared UI primitives use the renderer hook for their default labels. Keep that dependency on
  // the extension catalog instead of bundling the complete desktop catalog into every surface.
  { find: /^@\/i18n$/, replacement: resolve(root, 'i18n-shim.ts') },
  { find: '@', replacement: resolve(root, '../../src/renderer') },
] }, define: { ...(firefox ? { chrome: 'globalThis.browser' } : {}), 'process.env.NODE_ENV': JSON.stringify('production') }, plugins: [react(), tailwindcss()], build: { outDir, emptyOutDir: false, minify: true } }
await build({ ...common, base: './', build: { ...common.build, emptyOutDir: true, rollupOptions: { input: ['popup.html', 'options.html', 'sidepanel.html', 'document.html', ...(firefox ? [] : ['offscreen.html'])].map(path => resolve(root, path)) } } })
for (const name of ['background', 'content', 'capture-handle', 'worklet']) {
  await build({ ...common, build: { ...common.build, lib: { entry: resolve(root, `${name}.${name === 'content' ? 'tsx' : 'ts'}`), name: `Nola_${name.replace('-', '_')}`, formats: ['iife'], fileName: () => `${name}.js` }, rollupOptions: { output: { inlineDynamicImports: true } } } })
}
await mkdir(outDir, { recursive: true })
await cp(resolve(root, '../../node_modules/pdfjs-dist/standard_fonts'), resolve(outDir, 'pdf-standard-fonts'), { recursive: true })
await mkdir(resolve(outDir, 'licenses'), { recursive: true })
await copyFile(resolve(root, 'assets/fonts/OFL-Noto-CJK.txt'), resolve(outDir, 'licenses/OFL-Noto-CJK.txt'))
// Chrome loads no SVG for extension icons, so the shipped PNGs stand in for the project logo.
await mkdir(resolve(outDir, 'icons'), { recursive: true })
const iconNames = (await readdir(resolve(root, 'icons'))).filter(name => name.endsWith('.png'))
const icon = size => `icons/${iconNames.find(name => name === `icon-${size}.png`) ?? ''}`
const icons = Object.fromEntries([16, 32, 48, 128].map(size => [size, icon(size)]))
await Promise.all(iconNames.map(name => copyFile(resolve(root, 'icons', name), resolve(outDir, 'icons', name))))
const webPages = ['http://*/*', 'https://*/*']
// The manifest strings come from the extension dictionary so no third hand-maintained translation set exists.
const manifestLocales = { en: 'en', zh_CN: 'zh-CN', zh_TW: 'zh-TW', zh_HK: 'zh-HK', ja: 'ja', ko: 'ko' }
const manifestKeys = ['manifestName', 'manifestDescription', 'manifestCmdTranslatePage', 'manifestCmdTranslateSelection', 'manifestCmdToggleSubtitles', 'actionTitle']
for (const [folder, locale] of Object.entries(manifestLocales)) {
  const source = await readFile(resolve(root, 'i18n/locales', `${locale}.ts`), 'utf8')
  const { code } = await transformWithEsbuild(source, `${locale}.ts`, { loader: 'ts', format: 'esm' })
  const dictionary = Object.values(await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(code)}`)).find(value => value && typeof value === 'object')
  const missing = manifestKeys.filter(key => !dictionary?.[key])
  if (missing.length) throw new Error(`Manifest copy missing in ${locale}: ${missing.join(', ')}`)
  await mkdir(resolve(outDir, '_locales', folder), { recursive: true })
  await writeFile(resolve(outDir, '_locales', folder, 'messages.json'), JSON.stringify(Object.fromEntries(manifestKeys.map(key => [key, { message: dictionary[key] }])), null, 2))
}
await writeFile(resolve(outDir, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: '__MSG_manifestName__', default_locale: 'en', version: release.version, ...(firefox ? { browser_specific_settings: { gecko: { id: firefoxId, strict_min_version: '128.0' } } } : { key, minimum_chrome_version: '116.0' }), description: '__MSG_manifestDescription__', icons, permissions: ['nativeMessaging', 'scripting', 'activeTab', 'storage', 'contextMenus', 'declarativeNetRequestWithHostAccess', ...(firefox ? [] : ['tabCapture', 'offscreen', 'sidePanel'])], host_permissions: webPages, commands: { togglePageTranslation: { suggested_key: { default: 'Alt+T' }, description: '__MSG_manifestCmdTranslatePage__' }, translateSelection: { suggested_key: { default: 'Alt+S' }, description: '__MSG_manifestCmdTranslateSelection__' }, toggleSubtitles: { suggested_key: { default: 'Alt+V' }, description: '__MSG_manifestCmdToggleSubtitles__' } }, background: firefox ? { scripts: ['background.js'] } : { service_worker: 'background.js' }, options_ui: { page: 'options.html', open_in_tab: true }, ...(firefox ? { sidebar_action: { default_panel: 'sidepanel.html', default_title: '__MSG_actionTitle__' } } : { side_panel: { default_path: 'sidepanel.html' } }), action: { default_popup: 'popup.html', default_title: '__MSG_actionTitle__', default_icon: Object.fromEntries([16, 24, 32].map(size => [size, icon(size)])) }, content_scripts: [{ matches: webPages, js: ['capture-handle.js'], run_at: 'document_start', world: 'MAIN' }, { matches: webPages, js: ['content.js'], run_at: 'document_idle' }], web_accessible_resources: [{ resources: ['worklet.js'], matches: webPages }] }, null, 2))
