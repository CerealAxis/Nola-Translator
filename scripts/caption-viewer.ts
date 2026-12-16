import { resolve } from 'node:path'
import { build, normalizePath, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// LAN clients have no desktop bridge. Bundle just the viewer and its UI dependencies.
export function captionViewer(): Plugin {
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
