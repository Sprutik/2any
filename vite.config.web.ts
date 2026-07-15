import { resolve } from 'path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// Standalone web build of the shared renderer (no Electron).
// `pnpm dev:web` / `pnpm build:web` → out/web
export default defineConfig({
  root: 'src/renderer',
  base: './',
  resolve: {
    alias: {
      '@renderer': resolve(__dirname, 'src/renderer/src')
    }
  },
  plugins: [vue()],
  define: {
    __IS_ELECTRON_BUILD__: 'false'
  },
  // Pre-bundling breaks @ffmpeg/ffmpeg's internal worker resolution in dev
  optimizeDeps: {
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util']
  },
  build: {
    outDir: resolve(__dirname, 'out/web'),
    emptyOutDir: true
  }
})
