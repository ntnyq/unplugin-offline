import type { OfflineDiff, OfflineReport, PrecacheOptions } from '../types'
import { hasSameMetadata } from './additional'
import { parseSize } from './options'

/**
 * @param value - Maximum number of entries in the initial precache.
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
 * @param report - Statistics for the filtered manifest.
 * @param limits - Budgets to check before generation.
 * @returns All validation errors so CI can display them together.
 */
export function validate(report: OfflineReport, limits: PrecacheOptions) {
  const errors = report.missing.map(file => `Missing required asset: ${file}`)
  const maxFile = parseSize(limits.maxFileSize)
  const maxTotal = parseSize(limits.maxTotalSize)
  const maxEntries = parseCount(limits.maxEntries)

  if (!report.entries.length) {
    errors.push('Empty precache manifest')
  }

  for (const entry of report.entries) {
    if (entry.size > maxFile) {
      errors.push(
        `${entry.url}: ${entry.size} bytes exceed maxFileSize (${maxFile})`,
      )
    }
  }

  if (report.totalSize > maxTotal) {
    errors.push(`${report.totalSize} bytes exceed maxTotalSize (${maxTotal})`)
  }

  if (report.entries.length > maxEntries) {
    errors.push(
      `${report.entries.length} files exceed maxEntries (${maxEntries})`,
    )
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
    ...(largest ? [`Largest: ${largest.url} (${largest.size} bytes)`] : []),
    ...Object.entries(report.routes).map(
      ([route, group]) => `Route: ${route} (${group.length} files)`,
    ),
    ...(report.diff
      ? [
          `From ${report.diff.previousVersion}: +${report.diff.added.length} ~${report.diff.changed.length} -${report.diff.removed.length}, download ${report.diff.downloadSize} bytes, reuse ${report.diff.reusedSize} bytes`,
        ]
      : []),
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
