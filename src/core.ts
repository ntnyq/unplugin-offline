import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { scanAssets, writeFiles } from './core/directory'
import { analyze, prepare } from './core/manifest'
import type { Asset, Options } from './types'

export type * from './types'

/**
 * Process static assets in memory without modifying the input.
 * @param assets - Asset map keyed by paths relative to the output directory.
 * @param options - Precaching, navigation, and update options.
 * @returns Files to add or replace and the report. Exceeding a budget throws an
 *   error.
 * @example
 * ```typescript
 * import { buildOffline } from 'unplugin-offline/core'
 * const result = await buildOffline(new Map([['index.html', '<main>Home</main>']]))
 * console.log(result.files.has('sw.js')) // true
 * ```
 */
export function buildOffline(
  assets: Map<string, Asset>,
  options: Options = {},
) {
  return prepare(assets, options)
}

/**
 * Analyze the output directory without modifying files.
 * @param dir - Directory containing the built site.
 * @param options - Same rules used for generation.
 * @returns The precache manifest, exclusions, and budget check results.
 * @example
 * ```typescript
 * import { reportOffline } from 'unplugin-offline/core'
 * const report = await reportOffline('dist')
 * console.log(report.totalSize)
 * ```
 */
export async function reportOffline(dir: string, options: Options = {}) {
  return (await analyze(await scanAssets(dir), options)).report
}

/**
 * Recompute the expected output to detect missing or outdated files.
 * @param dir - Output directory with previously generated offline files.
 * @param options - Configuration used for generation.
 * @returns The report including any verification errors.
 * @example
 * ```typescript
 * import { checkOffline } from 'unplugin-offline/core'
 * const report = await checkOffline('dist')
 * console.log(report.errors)
 * ```
 */
export async function checkOffline(dir: string, options: Options = {}) {
  const { files, report } = await analyze(await scanAssets(dir), options)

  await Promise.all(
    [...files].map(async ([name, expected]) => {
      const actual = await readFile(join(dir, name), 'utf8').catch(() => null)

      if (actual !== expected) {
        report.errors.push(`Missing or stale output: ${name}`)
      }
    }),
  )

  return report
}

/**
 * Generate a service worker and update the site's HTML as configured.
 * @param dir - Dedicated output directory for the static site.
 * @param options - Generation settings. Failed budget checks leave the original
 *   files intact.
 * @returns The precache report after successful generation.
 * @example
 * ```typescript
 * import { generateOffline } from 'unplugin-offline/core'
 * await generateOffline('dist', { base: '/docs/' })
 * ```
 */
export async function generateOffline(dir: string, options: Options = {}) {
  const { files, report } = await prepare(await scanAssets(dir), options)

  await writeFiles(dir, files)

  return report
}
export { compareReports } from './core/report'
