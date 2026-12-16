import { buildSync } from 'esbuild'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'

const assets = resolve('out/tauri')
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.json': 'application/json' }

// Serve the production UI to a debug host with isolated application and WebView storage.
export async function runDesktop(check, input = {}, route = '/home', setup) {
  const base = resolve('artifacts/tauri-e2e')
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(resolve(base, 'run-'))
  await writeFile(resolve(root, 'settings.json'), JSON.stringify({ version: 3, uiLanguage: 'zh-CN', onboardingStatus: 'completed' }))
  await setup?.(root)
  const token = randomUUID()
  const html = (await readFile(resolve(assets, 'index.html'), 'utf8')).replace('<head>', '<head><script src="/' + token + '.js"></script>')
  let result
  const surfaces = new Map()
  const { text } = buildSync({ stdin: { contents: "import {listen} from '@tauri-apps/api/event'; window.listen = listen", resolveDir: process.cwd() }, bundle: true, write: false }).outputFiles[0]
  const script = `
    ${text}
    const errors = []
    const report = data => fetch('/${token}', { method: 'POST', body: JSON.stringify(data) })
    addEventListener('error', e => { if (e.message) errors.push(e.message) })
    addEventListener('unhandledrejection', e => errors.push(String(e.reason)))
    location.hash = ${JSON.stringify(route)}
    const rpc = (channel, ...args) => window.__TAURI_INTERNALS__.invoke('desktop', {channel, args})
    const sleep = ms => new Promise(done => setTimeout(done, ms))
    async function until(fn, message, timeout = 20000) {
      const deadline = performance.now() + timeout
      while (performance.now() < deadline) {
        const value = await fn()
        if(value) return value
        await sleep(50)
      }
      throw Error(message + ' ' + location.hash + ' ' + document.body.innerText.slice(0,180))
    }
    const surface = async role => (await fetch('/${token}/surface/' + role)).json()
    ;(async () => {
      try {
        const api = await until(() => window.nolaTranslator?.getSettings && window.nolaTranslator, 'Bridge startup')
        await until(() => document.getElementById('root')?.childElementCount && !document.getElementById('splash'), 'Render')
        const value = await (${check.toString()})(api, ${JSON.stringify(input)}, { until, rpc, sleep, listen: window.listen, surface })
        await report({ value, errors })
      } catch(e) { await report({ error:String(e), stack:e?.stack?.slice(0,500), errors }) }
      finally { await rpc('app:confirm-quit') }
    })()
  `
  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0]
    if (path === '/screen.html' || path === '/performance-monitor.html' || (path === '/index.html' && req.url.includes('overlay'))) {
      const page = await readFile(resolve(assets, path.slice(1)), 'utf8')
      res.setHeader('Content-Type', 'text/html')
      return res.end(page.replace('<head>', '<head><script src="/' + token + '-surface.js"></script>'))
    }
    if (path === '/' + token + '-surface.js') {
      res.setHeader('Content-Type', 'text/javascript')
      return res.end(`
        const role = new URLSearchParams(location.search).get('role') ?? (location.pathname.includes('performance') ? 'performance' : 'overlay')
        let previous
        const send = () => {
          const root = document.getElementById('root')
          const state = JSON.stringify({ text: root?.innerText, children: root?.childElementCount, width: innerWidth })
          if (previous !== state) {
            previous = state
            fetch('/${token}/surface/' + role, { method:'POST', body:state })
          }
        }
        addEventListener('DOMContentLoaded', () => {
          new MutationObserver(send).observe(document.body, { childList:true, subtree:true, characterData:true })
          send()
        })
      `)
    }
    if (path.startsWith('/' + token + '/surface/')) {
      const role = path.split('/').pop()
      if (req.method === 'POST') {
        let data = ''
        for await (const part of req) data += part
        surfaces.set(role, data)
      }
      res.setHeader('Cache-Control', 'no-store')
      return res.end(surfaces.get(role) ?? '{}')
    }
    if (path === '/' + token && req.method === 'POST') {
      let data = ''
      for await (const part of req) data += part
      result = JSON.parse(data)
      return res.end()
    }
    if (path === '/' + token + '.js') {
      res.setHeader('Content-Type', 'text/javascript')
      return res.end(script)
    }
    const file = resolve(assets, '.' + path)
    if (path === '/' || path === '/index.html') {
      res.setHeader('Content-Type', 'text/html')
      return res.end(html)
    }
    if (file.startsWith(assets + sep)) {
      try {
        const bytes = await readFile(file)
        res.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream')
        return res.end(bytes)
      } catch {}
    }
    res.writeHead(404).end()
  })
  server.listen(1420, 'localhost')
  await once(server, 'listening')
  try {
    const child = spawn(resolve('src-tauri/target/debug/nola-translator' + (process.platform === 'win32' ? '.exe' : '')), [],
      { windowsHide: true, stdio: 'inherit', env: { ...process.env, NOLA_DEV_DATA_ROOT: root, TEMP: root, TMP: root } })
    const timer = setTimeout(() => child.kill(), 120000)
    try {
      const [code] = await once(child, 'exit')
      if (code !== 0 || !result || result.error || result.errors?.length) {
        throw new Error('Desktop exit ' + code + ' ' + JSON.stringify(result))
      }
      return result.value
    } finally { clearTimeout(timer) }
  } finally { server.close(); server.closeAllConnections() }
}

export async function withFixture(bits, run) {
  const { createInterface } = await import('node:readline')
  const executable = resolve('build/game-hook-build/helper-' + bits + '/Release/nola-game-hook-test-target.exe')
  const target = spawn(executable, ['--visible'], { windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] })
  try {
    const lines = createInterface({ input: target.stdout })
    const state = { embedded: false, expired: false }
    const [line] = await Promise.race([once(lines, 'line'), once(target, 'exit').then(() => { throw Error('Fixture stopped') })])
    const fixture = JSON.parse(line)
    lines.on('line', line => Object.assign(state, JSON.parse(line)))
    await run({ ...fixture, executable, sourceId: 'window:' + fixture.handle + ':0', bits }, state)
    if (target.exitCode !== null) throw Error('Fixture exited prematurely')
  } finally { target.kill() }
}
