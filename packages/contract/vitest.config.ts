import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Property tests use a fixed fast-check seed (FC_SEED overrides).
    setupFiles: ['./test/fast-check-seed.ts'],
  },
})
