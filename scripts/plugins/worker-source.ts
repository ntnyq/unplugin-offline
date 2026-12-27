import { Buffer } from 'node:buffer'
import { dirname } from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import { build } from 'esbuild'

/**
 * Bundle the update script and service worker as standalone scripts for embedding.
 */
const buildOptions = {
  bundle: true,
  format: 'iife',
  minify: true,
  target: 'es2020',
  write: false,
} as const

/**
 * Provide tsdown and Vitest with the update script and precompiled workers for
 * each feature combination.
 */
export const workerSource = {
  enforce: 'pre' as const,
  async load(id: string) {
    if (id.endsWith('updates.ts?raw')) {
      // The injected script supplies registration settings and shares update
      // logic with manual registration.
      const { outputFiles } = await build({
        ...buildOptions,
        stdin: {
          contents:
            "import { bindUpdates } from './updates.ts'; bindUpdates(current,settings,signal)",
          resolveDir: dirname(id),
        },
      })

      return `export default ${JSON.stringify(outputFiles[0]?.text)}`
    }

    // Compile the queue once instead of multiplying every worker variant.
    if (id.endsWith('queue.ts?offline-queue')) {
      const { outputFiles } = await build({
        ...buildOptions,
        entryPoints: [id.slice(0, -'?offline-queue'.length)],
      })

      return `export default ${JSON.stringify(outputFiles[0]?.text)}`
    }

    if (!id.endsWith('worker.ts?offline')) {
      return null
    }

    // Strip unused features when packaging the plugin so site builds need no
    // further esbuild calls.
    const sources = await Promise.all(
      variants().map(features => compileWorker(id, features)),
    )

    // The variants share most of their code. Ship the compressed table in the
    // npm package and decompress it once on the first build.
    const data = brotliCompressSync(
      Buffer.from(JSON.stringify(Object.fromEntries(sources))),
      {
        params: { [constants.BROTLI_PARAM_QUALITY]: 6 },
      },
    ).toString('base64')

    return `
      import { Buffer } from 'node:buffer'
      import { brotliDecompressSync } from 'node:zlib'
      let sources
      export default function workerSource({runtime, routes, incremental, range, management, custom, retry, diagnostics}) {
        sources ??= JSON.parse(brotliDecompressSync(Buffer.from('${data}', 'base64')).toString())
        return sources[[runtime, routes, incremental, range, management, custom, retry, diagnostics].join()]
      }
    `
  },
  name: 'offline-worker-source',
}

/**
 * @returns Worker feature combinations to precompile, skipping route groups
 *   without download management.
 */
function variants() {
  const switches = [false, true]
  const base = switches.flatMap(runtime =>
    switches.flatMap(routes =>
      switches.map(incremental => ({
        incremental,
        routes,
        runtime,
      })),
    ),
  )

  // Group extra URLs and custom rules under one flag to limit the number of variants.
  const requests = switches.flatMap(range =>
    switches.flatMap(custom =>
      switches.map(retry => ({
        retry,
        range,
        custom,
      })),
    ),
  )

  // Request inspection always includes the custom policy matcher.
  const policies = requests.flatMap(({ custom, range, retry }) =>
    (custom ? switches : [false]).map(diagnostics => ({
      custom,
      range,
      retry,
      diagnostics,
    })),
  )

  return base.flatMap(({ runtime, routes, incremental }) =>
    (routes ? [true] : switches).flatMap(management =>
      policies.map(({ custom, range, retry, diagnostics }) => ({
        runtime,
        routes,
        incremental,
        management,
        custom,
        range,
        retry,
        diagnostics,
      })),
    ),
  )
}

/**
 * @param id - Worker entry with the offline loader suffix.
 * @param features - One combination of compile-time feature switches.
 * @returns The lookup key and its standalone worker source.
 */
async function compileWorker(
  id: string,
  features: ReturnType<typeof variants>[number],
) {
  const {
    runtime,
    routes,
    incremental,
    range,
    management,
    custom,
    retry,
    diagnostics,
  } = features
  const { outputFiles } = await build({
    ...buildOptions,
    define: {
      OFFLINE_CUSTOM_REQUESTS: String(custom),
      OFFLINE_DIAGNOSTICS: String(diagnostics),
      // The minimal preset keeps background updates only for runtime
      // writes or custom policies.
      OFFLINE_REVALIDATE: String(management || runtime || custom),
      OFFLINE_RANGE: String(range),
      OFFLINE_MANAGEMENT: String(management),
      OFFLINE_INCREMENTAL: String(incremental),
      OFFLINE_ROUTES: String(routes),
      OFFLINE_RETRY: String(retry),
      OFFLINE_RUNTIME: String(runtime),
    },
    entryPoints: [id.slice(0, -'?offline'.length)],
  })

  return [
    [
      runtime,
      routes,
      incremental,
      range,
      management,
      custom,
      retry,
      diagnostics,
    ].join(),
    outputFiles[0]?.text,
  ]
}
