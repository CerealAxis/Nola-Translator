import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { app, BrowserWindow, desktopCapturer, ipcMain, nativeImage, screen } from 'electron'
import { build } from 'esbuild'
import { startScreenCaptureBackend } from './screen-capture-backend.mjs'

// Native capture/input acceptance uses a controlled visible target, with stubbed OCR/translation only.
// The solid source box lets the test locate its physical bounds independently of overlay geometry.
const output = resolve('artifacts/screen-native')
app.setPath('userData', resolve(output, `electron-cache-${process.pid}`))
app.disableHardwareAcceleration()
app.on('window-all-closed', () => {})
await mkdir(output, { recursive: true })
await build({ stdin: { contents: `export { ScreenTranslation } from './src/main/screen-translation'; export { ModelGateway } from './src/main/model-gateway'; export { BackendScreenOcr } from './src/main/backend-direct-model';`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: resolve(output, 'screen-service.cjs') })
const defaults = await build({ entryPoints: ['src/shared/settings.ts'], bundle: true, platform: 'node', format: 'esm', write: false })
const { DEFAULT_SETTINGS } = await import(`data:text/javascript;base64,${Buffer.from(defaults.outputFiles[0].text).toString('base64')}`)
const { ScreenTranslation, ModelGateway, BackendScreenOcr } = createRequire(import.meta.url)(resolve(output, 'screen-service.cjs'))
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const until = async (condition, label, timeout = 15000) => {
  const started = Date.now()
  while (!await condition()) {
    if (Date.now() - started > timeout) throw new Error(`Timed out: ${label}`)
    await wait(150)
  }
}
const evidence = [], diagnostics = []
let actualFrames = 0, target, service, server, gateway, ocrClient, captureBackend
void app.whenReady().then(async () => {
try {
  captureBackend = await startScreenCaptureBackend()
  ipcMain.handle('app:get-settings', () => DEFAULT_SETTINGS)
  app.on('web-contents-created', (_event, contents) => contents.on('console-message', details => diagnostics.push({ message: details.message, level: details.level })))
  server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    response.setHeader('Content-Type', 'application/json')
    if (request.method === 'POST' && request.url === '/api/v2/screen/ocr') {
      const frame = JSON.parse(body), image = nativeImage.createFromDataURL(frame.image), size = image.getSize()
      assert(size.width > 100 && size.height > 100)
      const pixels = image.toBitmap()
      let left = size.width, top = size.height, right = -1, bottom = -1
      for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
        const offset = (y * size.width + x) * 4
        if (Math.abs(pixels[offset] - 58) <= 2 && Math.abs(pixels[offset + 1] - 34) <= 2 && Math.abs(pixels[offset + 2] - 23) <= 2) {
          left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y)
        }
      }
      const nonBlack = right > left && bottom > top
      if (nonBlack) {
        actualFrames++
      }
      response.end(JSON.stringify({ ...size, blocks: nonBlack ? [{ id: 'dialogue', text: 'Screen capture 123', confidence: 0.99, quad: [[left, top], [right + 1, top], [right + 1, bottom + 1], [left, bottom + 1]] }] : [] }))
    } else response.end(JSON.stringify({ installed: true, state: 'idle', languages: ['auto', 'zh', 'en', 'ja', 'ko'] }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  target = new BrowserWindow({ width: 800, height: 500, x: 220, y: 150, frame: false, show: true, alwaysOnTop: true, webPreferences: { contextIsolation: true, nodeIntegration: false } })
  await target.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent('<!doctype html><title>Nola Native Capture Fixture</title><body style="margin:0;background:#eef4ff;color:#17223a;font:32px sans-serif"><div style="position:absolute;left:30px;top:60px;width:420px;height:40px;font:32px sans-serif;background:#17223a;color:#eef4ff">Screen capture 123</div><script>window.inputCounts={};for(const name of ["mousedown","mouseup","dblclick","contextmenu","wheel","keydown"])document.addEventListener(name,e=>{inputCounts[name]=(inputCounts[name]||0)+1;if(name==="contextmenu")e.preventDefault()});</script></body>')}`)
  const selected = (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } })).find(source => source.name === 'Nola Native Capture Fixture')
  assert(selected, 'Controlled target must be discoverable')
  const settings = { ...DEFAULT_SETTINGS, modelGateway: { ...DEFAULT_SETTINGS.modelGateway, asr: false, mt: false, tts: false,
    externalEnabled: false, ocr: true, ocrModel: 'resource:pp-ocrv5-mobile-onnx' },
    modelPolicy: { enabled: { 'ocr:resource:pp-ocrv5-mobile-onnx': true }, defaults: {}, selections: {} } }
  ocrClient = new BackendScreenOcr({ backend: () => ({ ready: true, baseUrl, authorizationHeader: () => ({}) }), ensureBackend: async () => {}, settings: () => settings, changed: () => {} })
  gateway = new ModelGateway({ getSettings: () => settings, directLaunch: async () => { throw new Error('No legacy worker expected') },
    listResources: async () => [{ resourceId: 'pp-ocrv5-mobile-onnx', kind: 'ocrModel', name: 'PP-OCRv5 mobile', installed: true, languages: ['en'] }],
    getKey: async () => 'fixture-key', setKey: async () => {}, ocr: ocrClient })
  await gateway.start()
  service = new ScreenTranslation({ mainDir: resolve('out/main'), configPath: resolve(output, `screen-translation-${process.pid}.json`), settings: () => DEFAULT_SETTINGS,
    gatewaySnapshot: () => ({ state: gateway.snapshot().state, availableModels: { mt: [
      { binding: 'cloud:google', kind: 'mt', name: 'Fixture MT', origin: 'cloud', free: true },
    ] } }),
    prepareOcr: async () => gateway.acquireOcr(), inferOcr: (request, signal) => gateway.inferOcr(request, signal),
    captureScreen: captureBackend.capture,
    inferModel: async () => ({ text: '屏幕文字已翻译 123' }), publish: snapshot => { diagnostics.push({ status: snapshot.status, error: snapshot.error, frames: snapshot.frames }) },
  })
  const display = screen.getDisplayMatching(target.getBounds())
  const desktop = (await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:0,height:0}})).find(item=>item.display_id===String(display.id))
  assert(desktop)
  const fixtureBounds = target.getContentBounds()
  const fixedRegion = { id: '8ddba01d-f7dd-4ea2-b24e-0a3220212420',
    x: (fixtureBounds.x - display.bounds.x) / display.bounds.width,
    y: (fixtureBounds.y - display.bounds.y) / display.bounds.height,
    width: fixtureBounds.width / display.bounds.width, height: fixtureBounds.height / display.bounds.height }
  await service.configure({ captureMode: 'regions', display: { id:String(display.id),width:display.bounds.width,height:display.bounds.height,scale:display.scaleFactor }, sourceId: desktop.id, sourceName: desktop.name, sourceLanguage: 'en', targetLanguage: 'zh', model: 'cloud:google', processingMode: 'cascade', intervalMs: 250 })
  await service.configure({ ...service.snapshot().config, regions: [fixedRegion] })
  await service.start()
  assert.equal(target.isContentProtected(), false, 'Normal application windows remain capturable'); target.focus()
  await until(() => service.snapshot().blocks.some(block => block.status === 'ready'), 'real capture → OCR transport → translation → overlay', 20000)
  assert(actualFrames > 0)
  let translatedBox
  await until(async () => {
    translatedBox = await service.overlay.webContents.executeJavaScript(`(() => {
    const element = document.querySelector('.screen-overlay__block'); const rect = element?.getBoundingClientRect();
    return rect ? { x: rect.x, y: rect.y, width: rect.width, text: element.textContent } : null;
  })()`)
    return !!translatedBox
  }, 'translated overlay DOM')
  const overlayBounds = service.overlay.getBounds(), sourceBounds = target.getContentBounds()
  assert(Math.abs(overlayBounds.x + translatedBox.x - sourceBounds.x - 30) < 2, JSON.stringify({ translatedBox, overlayBounds, sourceBounds }))
  assert(Math.abs(overlayBounds.y + translatedBox.y - sourceBounds.y - 60) < 2, JSON.stringify({ translatedBox, overlayBounds, sourceBounds }))
  assert.equal(translatedBox.text, '屏幕文字已翻译 123')
  evidence.push({ check: 'translation is anchored at the captured foreign text coordinates', passed: true, translatedBox })
  await service.pause()
  assert(!service.overlay.isVisible(), 'Pause hides translated text')
  await service.resume()
  await until(() => service.snapshot().blocks.some(block => block.status === 'ready'), 'translation resumes')
  await service.stop()
  assert.equal(service.snapshot().status, 'ready')
  assert.equal(service.overlay, undefined)
  evidence.push({ check: 'pause, resume and stop the screen translation session', passed: true })
  await writeFile(resolve(output, 'report.json'), JSON.stringify({ passed: true, evidence, diagnostics }, null, 2))
  console.log(JSON.stringify({ passed: true, evidence, output }, null, 2))
} catch (error) {
  await writeFile(resolve(output, 'report.json'), JSON.stringify({ passed: false, error: String(error), evidence, diagnostics, snapshot: service?.snapshot() }, null, 2))
  console.error(error)
  process.exitCode = 1
} finally {
  await service?.dispose()
  captureBackend?.close()
  await gateway?.dispose()
  ocrClient?.dispose()
  if (target && !target.isDestroyed()) target.destroy()
  server?.closeAllConnections()
  await new Promise(resolve => server ? server.close(resolve) : resolve())
  app.exit(process.exitCode ?? 0)
}
})
