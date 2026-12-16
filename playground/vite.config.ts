import Offline from 'unplugin-offline/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  base: '/demo/',
  plugins: [
    Offline({
      devtools: true,
      injectRegister: false,
      precache: {
        maxTotalSize: '1MB',
        required: ['signal.svg'],
      },
      report: true,
      update: 'prompt',
    }),
  ],
})
