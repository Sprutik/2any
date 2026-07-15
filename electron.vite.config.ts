import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import type { Plugin } from 'vite'

// The desktop build never runs the wasm adapter, but Vite emits worker/wasm
// assets at transform time (before tree-shaking), so the 32 MB @ffmpeg/core
// would land in the installer anyway. Stub the module out of the graph.
function stubWebConverter(): Plugin {
  return {
    name: 'stub-web-converter',
    enforce: 'pre', // must beat vite:resolve to the specifier
    resolveId(id) {
      return id.endsWith('converter.web') ? '\0stub-web-converter' : undefined
    },
    load(id) {
      return id === '\0stub-web-converter' ? 'export const WebConverter = null' : undefined
    }
  }
}

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [vue(), stubWebConverter()],
    define: {
      __IS_ELECTRON_BUILD__: 'true'
    },
    optimizeDeps: {
      exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util']
    }
  }
})
