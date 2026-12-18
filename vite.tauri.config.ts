import { captionViewer } from './scripts/caption-viewer'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const renderer = resolve('src/renderer')
export default defineConfig({
  root: renderer,
  base: './',
  server: { host: 'localhost', port: 1420, strictPort: true, fs: { allow: [resolve('src'), resolve('node_modules')] } },
  resolve: { alias: { '@renderer': renderer, '@': renderer } },
  build: {
    target: 'es2022',
    outDir: resolve('out/tauri'), emptyOutDir: true,
    rollupOptions: { input: ['index.html', 'screen.html', 'assistant.html', 'performance-monitor.html'].map(file => resolve(renderer, file)) },
  },
  plugins: [{ ...captionViewer(), apply: 'build' }, react(), tailwindcss()],
})
