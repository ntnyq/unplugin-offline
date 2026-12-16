import { fileURLToPath } from 'node:url'
import type { AstroIntegration } from 'astro'
import { generateOffline } from './core'
import type { Options } from './types'

/**
 * @param options - Static site options. The base defaults to Astro's deployment
 *   path.
 * @returns An integration that generates offline files after Astro writes the
 *   final pages.
 * @example
 * ```typescript
 * import Offline from 'unplugin-offline/astro'
 * export default { integrations: [Offline()] }
 * ```
 */
export default function astro(options: Options = {}): AstroIntegration {
  let base: string | undefined

  return {
    name: 'unplugin-offline',
    hooks: {
      'astro:config:done'({ config, buildOutput }) {
        base = buildOutput === 'static' ? config.base : undefined
      },
      async 'astro:build:done'({ dir }) {
        if (base !== undefined) {
          await generateOffline(fileURLToPath(dir), { base, ...options })
        }
      },
    },
  }
}
