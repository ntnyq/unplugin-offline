import process from 'node:process'
import type {
  OfflineDiff,
  Options,
  OfflineReport,
  PrecacheOptions,
  PrecacheEntry,
} from '../types'
import { hasSameMetadata } from './additional'
import { formatDiagnostic } from './diagnostics'
import { parseSize, routeUrl } from './options'

/**
 * @param value - Maximum number of entries in a manifest or route group.
 * @returns A nonnegative safe integer, or Infinity when the limit is omitted.
 */
function parseCount(value?: number) {
  if (value === undefined) {
    return Infinity
  }

  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid maxEntries: ${value}`)
  }

  return value
}

/**
 * @param routes - Dependency groups keyed by deployment path.
 * @param entries - Initial precache after resolving additional resources.
 * @returns Per-route totals assuming no other routes have been downloaded.
 */
export function routeStats(
  routes: OfflineReport['routes'],
  entries: PrecacheEntry[],
): OfflineReport['routeStats'] {
  const initial = new Set(entries.map(item => item.url))

  return Object.fromEntries(
    Object.entries(routes).map(([path, group]) => {
      let totalSize = 0
      let sharedSize = 0

      for (const item of group) {
        totalSize += item.size

        if (initial.has(item.url)) {
          sharedSize += item.size
        }
      }

      return [
        path,
        {
          files: group.length,
          totalSize,
          sharedSize,
          downloadSize: totalSize - sharedSize,
        },
      ]
    }),
  )
}

/**
 * @param report - Statistics for the filtered manifest.
 * @param limits - Budgets to check before generation.
 * @param base - Deployment prefix used to resolve budget keys.
 * @returns All validation errors so CI can display them together.
 */
export function validate(
  report: OfflineReport,
  limits: PrecacheOptions,
  base: string,
) {
  const errors = report.missing.map(file => `Missing required asset: ${file}`)

  if (!report.entries.length) {
    errors.push('Empty precache manifest')
  }

  errors.push(...checkBudget(report.entries, report.totalSize, limits))
  const seen = new Set<string>()

  for (const [route, budget] of Object.entries(limits.routeBudgets ?? {})) {
    const path = routeUrl(base, route)
    const group = report.routes[path]
    const stats = report.routeStats[path]

    if (!group || !stats || seen.has(path)) {
      errors.push(`Unknown or duplicate precache.routeBudgets route: ${route}`)
      continue
    }

    seen.add(path)
    errors.push(
      ...checkBudget(group, stats.totalSize, budget).map(
        message => `Route ${path}: ${message}`,
      ),
    )
  }

  return errors
}

/**
 * @param entries - Initial manifest or one complete route group.
 * @param totalSize - Original bytes across the selected files.
 * @param limits - Independent file, byte and count limits.
 * @returns All exceeded limits for this group.
 */
function checkBudget(
  entries: PrecacheEntry[],
  totalSize: number,
  limits: PrecacheOptions,
) {
  const errors: string[] = []
  const maxFile = parseSize(limits.maxFileSize)
  const maxTotal = parseSize(limits.maxTotalSize)
  const maxEntries = parseCount(limits.maxEntries)

  for (const entry of entries) {
    if (entry.size > maxFile) {
      errors.push(
        `${entry.url}: ${entry.size} bytes exceed maxFileSize (${maxFile})`,
      )
    }
  }

  if (totalSize > maxTotal) {
    errors.push(`${totalSize} bytes exceed maxTotalSize (${maxTotal})`)
  }

  if (entries.length > maxEntries) {
    errors.push(`${entries.length} files exceed maxEntries (${maxEntries})`)
  }

  return errors
}

/**
 * @param report - Precache analysis.
 * @returns A summary of totals, the largest file, and exclusions.
 */
export function formatSummary(report: OfflineReport) {
  const { entries, totalSize, largest, excluded, version } = report

  return [
    `[unplugin-offline] ${version} · ${entries.length} files · ${totalSize} bytes · ${excluded.length} excluded`,
    ...(report.compression
      ? [
          `Initial local files: gzip ${report.compression.initial.gzip} bytes · Brotli ${report.compression.initial.brotli} bytes`,
        ]
      : []),
    ...(largest ? [`Largest: ${largest.url} (${largest.size} bytes)`] : []),
    ...Object.entries(report.routeStats).map(
      ([route, stats]) =>
        `Route: ${route} (${stats.files} files) · ${stats.totalSize} bytes · shared ${stats.sharedSize} bytes · download ${stats.downloadSize} bytes`,
    ),
    ...(report.diff
      ? [
          `From ${report.diff.previousVersion}: +${report.diff.added.length} ~${report.diff.changed.length} -${report.diff.removed.length}, download ${report.diff.downloadSize} bytes, reuse ${report.diff.reusedSize} bytes`,
        ]
      : []),
    ...(report.diagnostics ?? [])
      .filter(issue => issue.severity === 'warn')
      .map(formatDiagnostic),
    ...excluded.map(item => `Excluded: ${item.file} (${item.reason})`),
  ].join('\n')
}

/**
 * Compare initial downloads by URL and digest, excluding assets downloaded only
 * on demand.
 * @param previous - Previous release report.
 * @param current - Manifest to publish.
 * @param incremental - Whether cached responses may be reused.
 * @returns Asset changes and the estimated download size in uncompressed bytes.
 * @example
 * ```typescript
 * import { compareReports, reportOffline } from 'unplugin-offline/core'
 * const diff = compareReports(await reportOffline('old'), await reportOffline('dist'))
 * console.log(diff.downloadSize)
 * ```
 */
export function compareReports(
  previous: Pick<OfflineReport, 'version' | 'entries'>,
  current: Pick<OfflineReport, 'entries'>,
  incremental = true,
): OfflineDiff {
  if (
    typeof previous.version !== 'string' ||
    !Array.isArray(previous.entries)
  ) {
    throw new Error('Invalid previous report')
  }

  const old = new Map(previous.entries.map(entry => [entry.url, entry]))
  const added: string[] = []
  const changed: string[] = []
  let reusedSize = 0
  let downloadSize = 0

  for (const entry of current.entries) {
    const prior = old.get(entry.url)
    const same = hasSameMetadata(prior, entry)

    old.delete(entry.url)

    if (prior === undefined) {
      added.push(entry.url)
    } else if (!same) {
      changed.push(entry.url)
    }

    if (incremental && same && entry.revision !== '') {
      reusedSize += entry.size
    } else {
      downloadSize += entry.size
    }
  }

  return {
    previousVersion: previous.version,
    added,
    changed,
    removed: [...old.keys()],
    downloadSize,
    reusedSize,
  }
}

/**
 * @param report - Final analysis with budgets and dependency findings.
 * @param mode - Print a summary or emit only warnings.
 * @throws When a validation error blocks generation.
 */
export function printReport(report: OfflineReport, mode: Options['report']) {
  if (mode !== true || report.errors.length) {
    for (const issue of report.diagnostics ?? []) {
      if (issue.severity === 'warn') {
        process.stderr.write(`${formatDiagnostic(issue)}\n`)
      }
    }
  }

  if (report.errors.length) {
    throw new Error(report.errors.join('\n'))
  }

  if (mode === true) {
    process.stdout.write(`${formatSummary(report)}\n`)
  }
}
