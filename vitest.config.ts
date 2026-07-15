import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.spec.ts'],
    setupFiles: ['tests/setup.ts'],
    // real FFmpeg encodes + pdf generation are slow
    testTimeout: 120_000,
    hookTimeout: 120_000
  }
})
