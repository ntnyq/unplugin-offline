import { defineConfig } from 'tsdown'
import { workerSource } from './scripts/plugins/worker-source.ts'

export default defineConfig({
  clean: true,
  deps: { neverBundle: ['@nuxt/schema'] },
  dts: true,
  entry: ['src/*.ts', '!src/types.ts'],
  platform: 'node',
  plugins: [workerSource],
})
