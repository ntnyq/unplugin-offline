import { defineConfig } from 'vitest/config'
import { workerSource } from './scripts/plugins/worker-source.ts'

export default defineConfig({
  plugins: [workerSource],
  test: {
    projects: [
      {
        test: {
          include: ['tests/unit/**/*.test.ts'],
          name: 'unit',
        },
      },
      {
        test: {
          expect: { poll: { timeout: 8000 } },
          fileParallelism: false,
          include: ['tests/e2e/**/*.test.ts'],
          name: 'e2e',
          testTimeout: 60_000,
        },
      },
    ],
    watch: false,
  },
})
