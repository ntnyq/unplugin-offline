import type { DownloadProgress, DownloadEstimate } from '../core/channel'
import type { PrecacheEntry } from '../types'
import { previousVersion, saveHistory } from './history'
import { fetchWithRetry } from './retry'
import {
  cacheKey,
  fetchEntry,
  notify,
  put,
  reportError,
  storedSize,
  scope,
  valid,
} from './storage'

/**
 * Initial installation and on-demand downloads share asset digests and
 * concurrency limits.
 */
const { entries, routes, options } = scope.offlineConfig

/**
 * Current or most recent batch. The worker can rebuild it by route after a restart.
 */
let progress: DownloadProgress | undefined

/**
 * Controller for canceling requests in the current batch.
 */
let controller: AbortController | undefined

/**
 * Serialize changes to asset groups while downloading files concurrently within
 * a batch.
 */
let pending = Promise.resolve()

/**
 * @returns The current download snapshot, or `undefined` if none is available.
 */
export function getProgress() {
  return OFFLINE_MANAGEMENT ? progress : undefined
}

/**
 * @returns Whether data saver mode or a 2G connection requires sequential
 *   downloads.
 */
function constrained() {
  const connection = (
    scope.navigator as WorkerNavigator & {
      connection?: { saveData?: boolean; effectiveType?: string }
    }
  ).connection

  return (
    connection?.saveData === true ||
    /^(slow-)?2g$/.test(connection?.effectiveType ?? '')
  )
}

/**
 * @param group - Assets to verify in this batch.
 * @param route - Optional full route path.
 * @returns A fresh progress record for the batch. Reused files count toward
 *   completion.
 */
function begin(group: PrecacheEntry[], route?: string): DownloadProgress {
  return {
    route,
    status: 'downloading',
    completed: 0,
    total: group.length,
    bytes: 0,
    totalBytes: group.reduce((sum, item) => sum + item.size, 0),
  }
}

/**
 * @param entry - File to download.
 * @param cache - Precache for the current version.
 * @param signal - Cancellation signal for this batch.
 * @param batch - Baseline for incremental installation. Omitted for manual
 *   restores.
 */
async function save(
  entry: PrecacheEntry,
  cache: Cache,
  signal: AbortSignal,
  batch?: { previous: Awaited<ReturnType<typeof previousVersion>> },
) {
  // A rollback may reuse a cache from an earlier installation. Fetch
  // unversioned additional assets again.
  const refresh =
    batch !== undefined && entry.additional === true && !entry.revision
  const existing = refresh ? undefined : await cache.match(entry.url)

  if (existing && (await valid(entry, existing))) {
    return
  }

  const copy = OFFLINE_INCREMENTAL
    ? await reusableResponse(entry, batch?.previous)
    : undefined
  const fetchAsset = OFFLINE_RETRY ? fetchWithRetry : fetchEntry
  const response = copy ?? (await fetchAsset(entry, signal))

  signal.throwIfAborted()
  await put(cache, entry.url, response, entry.additional)
}

/**
 * @param group - All files in an installation or route batch.
 * @param cancel - Aborts concurrent requests in the same batch.
 * @param batch - Context for reusing files during incremental installation.
 * @param complete - Tracks each file when download management is enabled.
 */
async function transfer(
  group: PrecacheEntry[],
  cancel: AbortController,
  batch?: { previous: Awaited<ReturnType<typeof previousVersion>> },
  complete?: (entry: PrecacheEntry) => Promise<void>,
) {
  const cache = await caches.open(cacheKey)
  const queue = group.values()
  const concurrency = Math.min(
    group.length,
    constrained() ? 1 : options.concurrency,
  )
  const workers = Array.from({ length: concurrency }, async () => {
    for (const entry of queue) {
      cancel.signal.throwIfAborted()
      // Each concurrent task holds only one response body at a time.
      // oxlint-disable-next-line no-await-in-loop
      await save(entry, cache, cancel.signal, batch)

      if (OFFLINE_MANAGEMENT && complete) {
        // oxlint-disable-next-line no-await-in-loop
        await complete(entry)
      }
    }
  })

  try {
    await Promise.all(workers)
    cancel.signal.throwIfAborted()
  } catch (err) {
    // Wait for all in-flight writes before rollback so late writes cannot leave
    // a partial cache.
    cancel.abort()
    await Promise.allSettled(workers)

    throw err
  }
}

/**
 * @param group - All files in an installation or route batch.
 * @param route - Route selected by the user.
 * @param batch - Context for reusing files during incremental installation.
 * @returns An independent progress snapshot at the end of this batch.
 */
async function download(
  group: PrecacheEntry[],
  route?: string,
  batch?: { previous: Awaited<ReturnType<typeof previousVersion>> },
) {
  const task = begin(group, route)
  const cancel = new AbortController()
  const publish = () => notify({ type: 'downloadProgress', value: task })

  progress = task
  controller = cancel

  try {
    await publish()
    await transfer(group, cancel, batch, entry => {
      task.completed++
      task.bytes += entry.size

      return publish()
    })
    task.status = 'completed'
  } catch (err) {
    // Manual batches can resume later. An interrupted installation must reject
    // the install event before a partial version can take control.
    if (batch || task.status === 'downloading') {
      task.status = 'failed'

      throw err
    }
  } finally {
    controller = undefined
    await publish()
  }

  return {
    ...task,
  }
}

/**
 * @param previous - Last activated version of this application.
 * @returns Initial files plus the current dependencies of previously complete
 *   routes. Older workers without group metadata contribute no routes.
 */
async function installationEntries(
  previous: Awaited<ReturnType<typeof previousVersion>>,
) {
  if (!previous?.routes) {
    return entries
  }

  const cached = new Set(
    (await previous.cache.keys()).map(request => request.url),
  )
  const selected = new Map(entries.map(item => [item.url, item]))

  for (const [path, group] of Object.entries(routes)) {
    const files: unknown = Reflect.get(previous.routes, path)

    if (
      Array.isArray(files) &&
      files.length &&
      files.every(url => typeof url === 'string' && cached.has(url))
    ) {
      for (const item of group) {
        selected.set(item.url, item)
      }
    }
  }

  return [...selected.values()]
}

/**
 * If verification fails, delete only the newly created cache. Keep the active
 * version and older versions still in use.
 */
export async function install() {
  const existed = await caches.has(cacheKey)

  try {
    const preserve = OFFLINE_ROUTES && options.preserveRoutes === true
    const previous =
      OFFLINE_INCREMENTAL || preserve ? await previousVersion() : undefined

    if (OFFLINE_MANAGEMENT) {
      const group = preserve ? await installationEntries(previous) : entries

      await download(group, undefined, { previous })
    } else {
      await transfer(entries, new AbortController(), { previous })
    }
  } catch (err) {
    if (!existed) {
      await caches.delete(cacheKey)
    }

    await reportError(err)

    throw err
  }
}

/**
 * @param route - Full route path. Omit to restore the initial precache.
 * @returns The matching manifest. Unknown routes throw an error.
 */
function groupFor(route?: string) {
  const group = route === undefined ? entries : routes[route]

  if (!Array.isArray(group)) {
    throw new Error(`Unknown offline route: ${route}`)
  }

  return group
}

/**
 * @param route - Full route path, or the initial manifest when omitted.
 * @returns A read-only snapshot based on cache keys. Missing additional URLs
 *   without declared sizes contribute zero bytes.
 */
export async function estimateGroup(route?: string): Promise<DownloadEstimate> {
  const group = groupFor(route)
  const keys = (await caches.has(cacheKey))
    ? await (await caches.open(cacheKey)).keys()
    : []
  const cached = new Map(keys.map(key => [key.url, key]))
  let downloadSize = 0
  let reusedSize = 0
  let missingFiles = 0

  for (const entry of group) {
    const key = cached.get(new URL(entry.url, scope.location.href).href)

    if (key) {
      reusedSize += entry.size || storedSize(key)
    } else {
      missingFiles++
      downloadSize += entry.size
    }
  }

  return {
    totalSize: downloadSize + reusedSize,
    downloadSize,
    reusedSize,
    totalFiles: group.length,
    missingFiles,
  }
}

/**
 * @param route - Route to remove. Retain files shared with the initial precache
 *   or other downloaded routes.
 */
async function remove(route: string) {
  const group = groupFor(route)
  const cache = await caches.open(cacheKey)
  const files = new Set((await cache.keys()).map(request => request.url))
  const keep = new Set(entries.map(entry => entry.url))

  for (const [path, items] of Object.entries(routes)) {
    if (
      path !== route &&
      items.every(item =>
        files.has(new URL(item.url, scope.location.href).href),
      )
    ) {
      items.forEach(item => keep.add(item.url))
    }
  }

  await Promise.all(
    group
      .filter(item => !keep.has(item.url))
      .map(item => cache.delete(item.url)),
  )
}

/**
 * @param action - Mutation to run in sequence.
 * @returns The result of this operation. Failures leave the queue free to run
 *   the next operation.
 */
export function enqueue<T>(action: () => Promise<T>) {
  const next = pending.then(action)

  pending = next.then(
    () => undefined,
    () => undefined,
  )

  return next
}

/**
 * @param route - Asset group to complete or remove.
 * @param action - Operation to perform. Removal keeps dependencies of other
 *   complete routes.
 * @returns The result of the queued cache change.
 */
export function updateGroup(route?: string, action = 'download') {
  return enqueue(async () => {
    if (action === 'remove') {
      if (!OFFLINE_ROUTES || route === undefined) {
        throw new Error('Expected a route to remove')
      }

      await remove(route)

      return undefined
    }

    // Ignore late prefetch messages after a clear. Only an explicit restore may
    // recreate the cache.
    if (action === 'idle' && !(await caches.has(cacheKey))) {
      return undefined
    }

    const result = await download(groupFor(route), route)

    if (
      route === undefined &&
      result.status === 'completed' &&
      !(await caches.match(scope.location.href, { cacheName: cacheKey }))
    ) {
      await saveHistory({})
    }

    return result
  })
}

/**
 * @param status - Pause or cancel the batch, keeping verified files for reuse.
 */
export function stop(status: 'paused' | 'cancelled') {
  if (progress && (controller || progress.status === 'paused')) {
    progress.status = status
    controller?.abort()
  }
}

/**
 * Download optional routes when the page is idle. Keep only the initial
 * downloads on constrained connections.
 */
export async function idle() {
  for (const route of options.idleRoutes) {
    if (
      constrained() ||
      progress?.status === 'paused' ||
      progress?.status === 'cancelled'
    ) {
      break
    }

    // Download idle routes in sequence to avoid competing with manual tasks for
    // download slots.
    // oxlint-disable-next-line no-await-in-loop
    await updateGroup(route, 'idle')
  }
}

/**
 * @param entry - Target asset in the current manifest.
 * @param previous - Previously activated version used for incremental
 *   installation.
 * @returns A verified cached response, skipping additional assets without a
 *   revision.
 */
async function reusableResponse(
  entry: PrecacheEntry,
  previous: Awaited<ReturnType<typeof previousVersion>>,
) {
  const reusable =
    previous !== undefined &&
    (!OFFLINE_CUSTOM_REQUESTS ||
      !entry.additional ||
      (entry.revision !== '' &&
        Reflect.get(previous.revisions, entry.url) === entry.revision))

  const copy = reusable ? await previous.cache.match(entry.url) : undefined

  return copy && (await valid(entry, copy)) ? copy : undefined
}
