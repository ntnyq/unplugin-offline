import type { ResolvedOptions } from '../core/options'
import { manifestPath } from '../core/path'
import type { PrecacheEntry } from '../types'

/**
 * Asset manifest and policies embedded at build time.
 */
declare const self: ServiceWorkerGlobalScope & {
  offlineConfig: {
    entries: PrecacheEntry[]
    routes: Record<string, PrecacheEntry[]>
    version: string
    fallback: string | false
    options: Omit<ResolvedOptions, 'update'> & {
      incremental: boolean
      update?: ResolvedOptions['update']
    }
  }
}

/**
 * Service worker global scope provided by the browser.
 */
export const scope = self

// The Cache API and importScripts resolve relative URLs against the worker script.
// Only paths compared directly with a request's pathname need expansion at startup.
if (scope.offlineConfig.options.base === './') {
  const config = scope.offlineConfig
  const resolve = (path: string) => new URL(path, scope.location.href).pathname

  config.options.base = resolve('./')
  config.options.navigateExclude = config.options.navigateExclude.map(resolve)

  if (OFFLINE_ROUTES) {
    config.options.idleRoutes = config.options.idleRoutes.map(resolve)
    config.routes = Object.fromEntries(
      Object.entries(config.routes).map(([path, items]) => [
        resolve(path),
        items,
      ]),
    )
  }

  if (OFFLINE_CUSTOM_REQUESTS) {
    resolveEntries()
  }
}

/**
 * With a relative base, a root-relative URL may refer to a local file.
 * Deduplicate resolved URLs and include route-only fallbacks in the initial
 * precache.
 */
function resolveEntries() {
  const config = scope.offlineConfig
  const href = scope.location.href
  const local = new Map(
    [...config.entries, ...Object.values(config.routes).flat()]
      .filter(item => !item.additional)
      .map(item => [new URL(item.url, href).href, item]),
  )
  const entries = new Map<string, PrecacheEntry>()

  for (const entry of config.entries) {
    const url = new URL(entry.url, href)
    const fallback = entry.url === config.fallback

    if (url.href === href) {
      if (fallback) {
        throw new Error('Invalid navigateFallback URL')
      }

      continue
    }

    // Queries are part of dynamic cache keys. Only paths without a query can
    // match local build files.
    const key = url.origin + manifestPath(url.pathname, config.options.base)
    const item = url.search ? entry : (local.get(key) ?? entry)

    if (fallback) {
      config.fallback = item.url
    }

    entries.set(new URL(item.url, href).href, item)
  }

  config.entries = [...entries.values()]
}

/**
 * The application name and registration scope identify the caches this worker
 * manages.
 */
export const prefix = `unplugin-offline:${JSON.stringify([scope.registration.scope, scope.offlineConfig.options.cacheName])}:`

/**
 * The version digest covers asset contents, policies, and worker code.
 */
export const cacheKey = prefix + scope.offlineConfig.version

/**
 * The runtime cache can be cleared independently.
 */
export const runtimeKey = `runtime:${cacheKey}`

/**
 * @param data - Notification sent only to pages belonging to this application.
 */
export async function notify(data: unknown) {
  const clients = await scope.clients.matchAll({
    includeUncontrolled: true,
    type: 'window',
  })

  for (const client of clients) {
    if (client.url.startsWith(scope.registration.scope)) {
      client.postMessage(data, [])
    }
  }
}

/**
 * @param err - Cause of a write, verification, or download failure.
 * @param type - Event type. Quota events precede cleanup and retry.
 */
export function reportError(err: unknown, type = 'cacheError') {
  return notify({ type, value: String(err) })
}

/**
 * @param write - Complete operation that can be retried once. The caller
 *   retains an unused response.
 * @returns The write result. On quota errors, cleanup affects only this
 *   application's runtime cache.
 */
export async function withQuotaRetry<T>(write: () => Promise<T>) {
  try {
    return await write()
  } catch (err) {
    if (!(err instanceof DOMException && err.name === 'QuotaExceededError')) {
      throw err
    }

    await reportError(err, 'quotaExceeded')
    const disposable = (await caches.keys()).filter(key =>
      key.startsWith(`runtime:${prefix}`),
    )

    await Promise.all(disposable.map(key => caches.delete(key)))

    return write()
  }
}

/**
 * Store the decoded body size on the cache key so the response served to the
 * page stays unchanged.
 */
const SIZE_HEADER = 'x-unplugin-offline-size'

/**
 * @param request - Precache URL or runtime request.
 * @param response - Response measured only on the initial write.
 * @returns A cache key with the byte count and the runtime request headers
 *   needed for `Vary` matching.
 */
export async function sizedRequest(
  request: Request | string,
  response: Response,
) {
  const url = typeof request === 'string' ? request : request.url
  const headers = new Headers(
    typeof request === 'string' ? undefined : request.headers,
  )

  headers.set(SIZE_HEADER, String((await response.clone().blob()).size))

  return new Request(url, { headers })
}

/**
 * @param request - Cache key returned by `Cache.keys()`.
 * @returns Response body size in bytes recorded at write time.
 */
export function storedSize(request: Request) {
  return Number(request.headers.get(SIZE_HEADER))
}

/**
 * @param cache - Precache for the target version.
 * @param url - Asset or internal index URL.
 * @param response - Complete response to store.
 * @param measure - Measure additional assets before writing when the build
 *   lacks size information.
 * @default false
 */
export async function put(
  cache: Cache,
  url: string,
  response: Response,
  measure = false,
) {
  const key =
    OFFLINE_CUSTOM_REQUESTS && measure ? await sizedRequest(url, response) : url

  await withQuotaRetry(() => cache.put(key, response.clone()))
}

/**
 * @param entry - Manifest entry based on the final published bytes.
 * @param response - Downloaded response or cached response considered for
 *   reuse.
 * @returns Whether size and SHA-256 match for build files, or declared
 *   constraints and caching rules hold for additional URLs.
 */
export async function valid(entry: PrecacheEntry, response: Response) {
  if (response.status !== 200 || response.redirected) {
    return false
  }

  if (OFFLINE_CUSTOM_REQUESTS && entry.additional) {
    return cacheable(response) && validAdditional(entry, response)
  }

  const body = await response.clone().arrayBuffer()

  if (body.byteLength !== entry.size) {
    return false
  }

  const hash = await crypto.subtle.digest('SHA-256', body)

  return (
    Array.from(new Uint8Array(hash), byte =>
      byte.toString(16).padStart(2, '0'),
    ).join('') === entry.revision
  )
}

/**
 * @param entry - Asset in the target version.
 * @param signal - Aborts the request on pause, cancellation, or failure
 *   elsewhere in the batch.
 * @returns The verified response. A failure prevents the cache write.
 */
export async function fetchEntry(entry: PrecacheEntry, signal: AbortSignal) {
  const response = await fetch(entry.url, {
    cache: 'reload',
    // Manual redirects yield a non-cacheable response. With 'error', fetch
    // rejects with the same TypeError as a transient network failure.
    redirect: OFFLINE_RETRY ? 'manual' : 'error',
    signal,
  })

  if (!(await valid(entry, response))) {
    const error = new Error(
      `Precache integrity check failed: ${entry.url} (${response.status})`,
    )

    // Keep the status and Retry-After header available without retaining a
    // potentially large error body during the backoff interval.
    if (OFFLINE_RETRY && response.status !== 200) {
      await response.body?.cancel().catch(() => undefined)

      throw Object.assign(error, { response })
    }

    throw error
  }

  return response
}

/**
 * @param response - Response to a cacheable GET request.
 * @returns Whether the full response can be stored, excluding redirects and
 *   responses that forbid storage.
 */
export function cacheable(response: Response) {
  return (
    response.status === 200 &&
    !response.redirected &&
    response.headers.get('vary') !== '*' &&
    !/no-store/i.test(response.headers.get('cache-control') ?? '')
  )
}

/**
 * @param entry - Same-origin URL, size, and integrity metadata declared at
 *   build time.
 * @param response - Complete response from a download, incremental reuse, or
 *   background update.
 * @returns Whether the response satisfies all declared constraints for storage.
 */
async function validAdditional(entry: PrecacheEntry, response: Response) {
  const measured = entry.size > 0 || entry.empty === true

  if (entry.integrity === undefined) {
    return !measured || (await response.clone().blob()).size === entry.size
  }

  const body = await response.clone().arrayBuffer()

  if (measured && body.byteLength !== entry.size) {
    return false
  }

  const hash = await crypto.subtle.digest('SHA-256', body)

  return (
    `sha256-${btoa(String.fromCharCode(...new Uint8Array(hash)))}` ===
    entry.integrity
  )
}
