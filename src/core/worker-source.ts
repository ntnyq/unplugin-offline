// Both the build and test plugins compile the worker into a standalone script string.
// oxlint-disable-next-line import/default
import queueSource from '../sw/queue.ts?offline-queue'
// oxlint-disable-next-line import/default
import workerSource from '../sw/worker.ts?offline'
import type { Options, OfflineReport, PrecacheEntry } from '../types'
import { createMatcher, type ResolvedOptions } from './options'

/**
 * @param payload - Final manifest and runtime settings.
 * @param options - Requested features and preset.
 * @param routes - Whether the build includes on-demand route groups.
 * @returns The precompiled script for the enabled features.
 */
export function generateWorker(
  payload: ReturnType<typeof workerConfig>,
  options: Options,
  routes: boolean,
) {
  const config = payload.options

  const source = workerSource({
    runtime:
      Boolean(config.runtimeCaching) ||
      config.rules.some(rule => Boolean(rule.cache)),
    retry: Boolean(config.retry),
    routes,
    incremental: config.incremental,
    range: options.rangeRequests === true,
    diagnostics: options.diagnostics?.requests === true,
    custom: [
      config.ignoreSearchParams,
      config.navigateFallbacks,
      options.diagnostics?.requests === true,
      options.preset === 'minimal' &&
        config.strategy === 'stale-while-revalidate',
      config.rules.length,
      config.scripts.length,
      payload.entries.some(entry => entry.additional),
    ].some(Boolean),
    management: options.preset !== 'minimal' || routes,
  })

  return appendQueue(source, Boolean(config.requestQueue))
}

/**
 * @param source - Compiled service worker.
 * @param enabled - Whether the application opted into deferred writes.
 * @returns Worker with optional queue support.
 */
function appendQueue(source: string, enabled: boolean) {
  return enabled ? `${source}\n${queueSource}` : source
}

/**
 * @param config - Validated service worker settings.
 * @param report - Build report kept in file name order.
 * @param precache - Precache priorities and incremental update settings.
 * @param fallback - Fallback page for offline navigation.
 * @returns The installation manifest in priority order and the runtime
 *   configuration.
 */
export function workerConfig(
  config: ResolvedOptions,
  report: OfflineReport,
  precache: NonNullable<Options['precache']>,
  fallback: string | false,
) {
  const priority = createMatcher(
    precache.priority ?? ['**/*.html', '**/*.css', '**/*.js'],
  )

  const rank = (item: PrecacheEntry) =>
    Number(
      !item.additional &&
        priority(decodeURIComponent(item.url.slice(config.base.length))),
    )

  return {
    // The registration script already contains the page update settings. Only
    // custom extensions may need these fields.
    options: {
      ...config,
      update: config.scripts.length ? config.update : undefined,
      incremental: precache.incremental !== false,
    },
    entries: report.entries.toSorted((a, b) => rank(b) - rank(a)),
    routes: report.routes,
    fallback,
  }
}
