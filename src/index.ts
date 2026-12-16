import { existsSync } from 'node:fs'
import { createUnplugin } from 'unplugin'
import type { UnpluginInstance, VitePlugin } from 'unplugin'
import { processBundle } from './adapters/bundle'
import { attachCompiler } from './adapters/compiler'
import { devtoolsHooks } from './adapters/devtools'
import { setupEsbuild } from './adapters/esbuild'
import { generateOffline } from './core'
import type { Options } from './types'

export type * from './types'

/**
 * Bundler adapters that share the same precache rules across all entry points.
 * @example
 * ```typescript
 * import { Offline } from 'unplugin-offline'
 * const plugins = [Offline.vite({ base: '/docs/' })]
 * ```
 */
export const Offline: UnpluginInstance<Options | undefined, false> =
  createUnplugin<Options | undefined, false>((options = {}) => {
    return {
      name: 'unplugin-offline',
      enforce: 'post',
      vite: viteHooks(options),
      rollup: bundleHooks(options),
      rolldown: bundleHooks(options),
      webpack(compiler) {
        attachCompiler(compiler, options)
      },
      rspack(compiler) {
        attachCompiler(compiler, options)
      },
      rsbuild: {
        setup(api) {
          // Read the final directory because Rsbuild copies public files
          // outside Rspack's asset list.
          api.onAfterBuild(async ({ environments, stats }) => {
            if (stats?.hasErrors() === true) {
              return
            }

            const sites = new Map<string, string>()

            for (const { config, distPath } of Object.values(environments)) {
              if (config.output.target === 'web') {
                const path = config.output.assetPrefix

                sites.set(distPath, path.startsWith('/') ? path : '/')
              }
            }

            await Promise.all(
              [...sites].map(([dir, base]) =>
                generateOffline(dir, { base, ...options }),
              ),
            )
          })
        },
      },
      esbuild: {
        setup(build) {
          setupEsbuild(build, options)
        },
      },
    }
  })

export default Offline

/**
 * @param options - Explicit options take precedence over values inferred from
 *   Vite.
 * @returns Client build hooks and an optional development panel.
 */
function viteHooks(options: Options): Partial<VitePlugin> {
  let viteBase = '/'
  let viteOptions = options
  let publicDir: string | undefined

  return {
    ...(options.devtools === true ? devtoolsHooks(() => viteBase) : {}),
    apply(_config, env) {
      if (env.command === 'serve') {
        return options.devtools === true
      }

      return env.isSsrBuild !== true
    },
    applyToEnvironment(environment) {
      return environment.config.consumer === 'client'
    },
    configResolved(config) {
      viteBase = config.base

      viteOptions = { base: config.base, ...options }

      if (
        config.publicDir &&
        config.build.copyPublicDir &&
        existsSync(config.publicDir) &&
        options.precache?.publicDir !== false
      ) {
        publicDir = config.publicDir
      }
    },
    generateBundle: {
      order: 'post',
      async handler(_, bundle, write) {
        await processBundle(
          bundle,
          viteOptions,
          (fileName, source) =>
            this.emitFile({ type: 'asset', fileName, source }),
          write ? publicDir : undefined,
        )
      },
    },
  }
}

/**
 * @param options - Shared deployment settings.
 * @returns Hooks that process final chunks late in the Rollup and Rolldown
 *   output phase.
 */
function bundleHooks(options: Options) {
  return {
    generateBundle: {
      order: 'post' as const,
      async handler(
        this: {
          emitFile: (asset: {
            type: 'asset'
            fileName: string
            source: string
          }) => string
        },
        _: unknown,
        bundle: Parameters<typeof processBundle>[0],
      ) {
        await processBundle(bundle, options, (fileName, source) =>
          this.emitFile({ type: 'asset', fileName, source }),
        )
      },
    },
  }
}
