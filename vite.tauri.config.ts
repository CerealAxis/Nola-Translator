import { captionViewer } from './scripts/caption-viewer'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const renderer = resolve('src/renderer')
export default defineConfig({
  root: renderer,
  base: './',
  cacheDir: resolve('node_modules/.vite-tauri'),
  server: { host: 'localhost', port: 1420, strictPort: true, fs: { allow: [resolve('src'), resolve('node_modules')] } },
  resolve: { alias: { '@renderer': renderer, '@': renderer } },
  build: {
    target: 'es2022',
    outDir: resolve('out/tauri'), emptyOutDir: true,
    rollupOptions: { input: ['index.html', 'screen.html', 'assistant.html', 'performance-monitor.html'].map(file => resolve(renderer, file)) },
  },
  plugins: [
    { ...captionViewer(), apply: 'build' },
    {
      name: 'pdf-image-decoders',
      apply: 'build',
      buildStart() {
        // PDF.js imports these names directly from its worker, outside Vite's module graph.
        for (const name of [
          'openjpeg_nowasm_fallback.js', 'jbig2_nowasm_fallback.js',
          'LICENSE_OPENJPEG', 'LICENSE_PDFJS_OPENJPEG', 'LICENSE_JBIG2', 'LICENSE_PDFJS_JBIG2',
        ]) {
          const source = readFileSync(resolve('node_modules/pdfjs-dist/wasm', name))
          this.emitFile({ type: 'asset', fileName: `pdf-decoders/${name}`, source })
        }
      },
    },
    react(),
    tailwindcss(),
  ],
})
