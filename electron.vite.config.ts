import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { build, normalizePath, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

async function prepareWindowsDevElectron() {
  const source: string = createRequire(import.meta.url)('electron')
  const icon = readFileSync(resolve('build/icon.ico'))
  const { size, mtimeMs } = statSync(source)
  const fingerprint = createHash('sha256').update(icon).update(`${source}:${size}:${mtimeMs}`).digest('hex').slice(0, 16)
  const cache = resolve('node_modules/.cache/nola-electron')
  const directory = join(cache, fingerprint)
  const executable = join(directory, basename(source))
  if (!existsSync(executable)) {
    const { Data, NtExecutable, NtExecutableResource, Resource } = await import('resedit')
    const binary = NtExecutable.from(readFileSync(source), { ignoreCert: true })
    const resources = NtExecutableResource.from(binary)
    const icons = Data.IconFile.from(icon).icons.map(item => item.data)
    const groups = resources.entries.filter(entry => entry.type === 14)
    for (const { id, lang } of groups) {
      Resource.IconGroupEntry.replaceIconsForResource(resources.entries, id, lang, icons)
    }
    resources.outputResource(binary)

    mkdirSync(cache, { recursive: true })
    const staging = mkdtempSync(join(cache, 'staging-'))
    try {
      // Keep electron.exe and its sibling resources so Electron still runs in development mode.
      cpSync(dirname(source), staging, { recursive: true, filter: path => path !== source })
      writeFileSync(join(staging, basename(source)), Buffer.from(binary.generate()))
      renameSync(staging, directory)
    } catch (error) {
      if (!existsSync(executable)) throw error
    } finally {
      rmSync(staging, { recursive: true, force: true })
    }
  }
  process.env.ELECTRON_EXEC_PATH = executable
}

// LAN clients have no Electron bridge. Bundle just the viewer and its UI dependencies.
function captionViewer(): Plugin {
  return {
    name: 'nola-caption-viewer',
    async buildStart() {
      const result = await build({
        configFile: false,
        logLevel: 'warn',
        publicDir: false,
        resolve: { alias: { '@': resolve('src/renderer') } },
        plugins: [react(), tailwindcss()],
        define: { 'process.env.NODE_ENV': JSON.stringify('production') },
        build: {
          write: false,
          assetsInlineLimit: Infinity,
          rollupOptions: {
            input: resolve('src/renderer/features/workspace/CaptionViewer.tsx'),
            output: { entryFileNames: 'viewer.js', assetFileNames: 'viewer.[ext]' },
          },
        },
      })
      const sourceRoot = normalizePath(resolve('src')) + '/'
      this.addWatchFile(resolve('src/renderer/theme/caption-viewer.css'))
      for (const bundle of [result].flat()) {
        if (!('output' in bundle)) continue
        for (const file of bundle.output) {
          if (file.type === 'chunk') {
            for (const id of file.moduleIds) if (normalizePath(id).startsWith(sourceRoot)) this.addWatchFile(id)
          }
          this.emitFile({ type: 'asset', fileName: file.fileName, source: file.type === 'chunk' ? file.code : file.source })
        }
      }
    },
  }
}

const config = defineConfig({
  main: {
    plugins: [externalizeDepsPlugin(), captionViewer()],
    build: {
      rollupOptions: {
        output: {
          // Keep each locale in its own resource chunk. Besides avoiding one oversized main-process
          // bundle on Windows, this preserves the same per-locale boundary used by the source tree.
          manualChunks(id) {
            const match = id.replaceAll('\\', '/').match(/\/src\/shared\/i18n\/desktop\/locales\/([^/]+)\.ts$/)
            return match ? `desktop-i18n-${match[1]}` : undefined
          },
        },
      },
    },
  },
  // 注意：不要动这一段的 `format: 'cjs'` / `entryFileNames: '[name].cjs'`。
  // `src/main/window-options.ts:6` 依赖 preload 产物就叫 `index.cjs`。
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs'
        }
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        // `@renderer` 是主仓原有的；`@` 是新 UI 带来的。
        // **两处（这里与 vitest.config.ts）都要声明** —— Vite 不读 tsconfig 的 paths，
        // 只配 tsconfig 的话 tsc 能过但 vite dev / vitest 全部解析失败。
        '@renderer': resolve('src/renderer'),
        '@': resolve('src/renderer')
      }
    },
    // Base UI components use the existing Tailwind pipeline and product theme cascade.
    // Caption windows share index.html; the agent workbench stays in the main renderer.
    build: { rollupOptions: { input: { main: resolve('src/renderer/index.html'), performanceMonitor: resolve('src/renderer/performance-monitor.html'), screen: resolve('src/renderer/screen.html') } } },
    plugins: [react(), tailwindcss()]
  }
})

export default defineConfig(async ({ command }) => {
  if (command === 'serve' && process.platform === 'win32' && !process.env.ELECTRON_EXEC_PATH) {
    await prepareWindowsDevElectron()
  }
  return config
})
