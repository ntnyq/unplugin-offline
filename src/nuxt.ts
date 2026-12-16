import { defineNuxtModule } from '@nuxt/kit'
import type { NuxtModule } from '@nuxt/schema'
import { generateOffline } from './core'
import type { Options } from './types'

/**
 * Nuxt static generation module that processes the output directory after Nitro
 * finishes prerendering.
 * @example
 * ```typescript
 * import Offline from 'unplugin-offline/nuxt'
 * export default { modules: [[Offline, { report: true }]] }
 * ```
 */
const offline: NuxtModule<Options> = defineNuxtModule<Options>({
  meta: { name: 'unplugin-offline', configKey: 'offline' },
  setup(options, nuxt) {
    if (nuxt.options.dev) {
      return
    }

    nuxt.hook('nitro:init', nitro => {
      nitro.hooks.hook('compiled', async () => {
        const dir: unknown = nitro.options.output['publicDir']

        if (nitro.options.static === true && typeof dir === 'string') {
          await generateOffline(dir, {
            base: nuxt.options.app.baseURL,
            ...options,
          })
        }
      })
    })
  },
})

export default offline
