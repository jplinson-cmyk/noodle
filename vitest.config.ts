import { defineConfig } from 'vitest/config'
import { unfinishedModules } from './tests/kit/unfinished.ts'

export default defineConfig({
  plugins: [unfinishedModules],
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: 'tests/kit/setup.ts',
    setupFiles: 'tests/kit/env.ts',
    // The workers of one run share this number, and no other run has it.
    env: { TEST_RUN: String(process.pid) },
    // Each worker has its own database and up to five connections, and a server gives out 60 to 100.
    maxWorkers: 3,
    // Generous, because several runs share a PC. Whoever waits for something wrong only waits longer.
    testTimeout: 30_000,
    hookTimeout: 180_000,
    expect: { poll: { timeout: 15_000 } },
  },
})
