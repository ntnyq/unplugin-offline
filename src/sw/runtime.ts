import type { ResolvedOptions } from '../core/options'
import { sizedRequest, storedSize, withQuotaRetry } from './storage'

/**
 * @param key - Runtime cache name specific to the scope, application, and
 *   version.
 * @param rules - Entry count and lifetime limits.
 * @returns Serialized runtime cache operations independent of the installation
 *   manifest.
 */
export function createRuntime(key: string, rules: RuntimeConfig) {
  const index = location.href
  let pending = Promise.resolve()

  // Network requests can finish together. Serialize access order updates so one
  // request cannot overwrite another's timestamp.
  async function access(request?: Request, response?: Response) {
    if (rules === false || (!response && !(await caches.has(key)))) {
      return undefined
    }

    const cache = await caches.open(key)
    const timestamps = await readIndex(cache, index)
    const now = Date.now()

    const hit = await touch(cache, timestamps, request, response)
    const evicted = evict(timestamps, now, rules)

    if (hit || response || evicted.length) {
      await Promise.all(
        evicted.map(url => cache.delete(url, { ignoreVary: true })),
      )
      await cache.put(index, Response.json([...timestamps]))
    }

    return request && evicted.includes(request.url) ? undefined : hit
  }

  function run<T>(action: () => Promise<T>) {
    const result = pending.then(action)

    pending = result.then(
      () => undefined,
      () => undefined,
    )

    return result
  }

  return {
    read: (request: Request) => run(() => access(request)),
    write(request: Request, response: Response) {
      return run(async () => {
        const limit = rules === false ? null : rules.maxFileSize

        // Skip reading uncompressed bodies known to exceed the limit. Measure
        // the decoded size for all other responses.
        if (
          limit !== null &&
          !response.headers.has('content-encoding') &&
          Number(response.headers.get('content-length')) > limit
        ) {
          return undefined
        }

        const stored = await sizedRequest(request, response)

        if (limit !== null && storedSize(stored) > limit) {
          return undefined
        }

        return withQuotaRetry(() => access(stored, response.clone()))
      })
    },
    clear: () => run(() => caches.delete(key)),
    list() {
      return run(async () => {
        await access()

        if (!(await caches.has(key))) {
          return []
        }

        const cache = await caches.open(key)

        return (await cache.keys()).filter(request => request.url !== index)
      })
    },
  }
}

/**
 * `false` disables runtime caching.
 */
type RuntimeConfig = ResolvedOptions['runtimeCaching']

/**
 * @param cache - Runtime cache for this version.
 * @param index - Internal key for write timestamps.
 * @returns URLs in access order with their write timestamps.
 */
async function readIndex(cache: Cache, index: string) {
  const records: unknown = await (await cache.match(index))?.json()
  const timestamps = new Map<string, number>()

  if (Array.isArray(records)) {
    for (const pair of records) {
      if (
        Array.isArray(pair) &&
        typeof pair[0] === 'string' &&
        typeof pair[1] === 'number'
      ) {
        timestamps.set(pair[0], pair[1])
      }
    }
  }

  return timestamps
}

/**
 * @param timestamps - Index updated in place to remove invalid entries.
 * @param now - Current timestamp in milliseconds.
 * @param rules - Configured capacity and lifetime.
 * @returns URLs to remove from the cache.
 */
function evict(
  timestamps: Map<string, number>,
  now: number,
  rules: Exclude<RuntimeConfig, false>,
) {
  const evicted: string[] = []

  for (const [url, time] of timestamps) {
    if (rules.maxAge !== null && now - time >= rules.maxAge) {
      timestamps.delete(url)
      evicted.push(url)
    }
  }

  // Remove all expired entries first to avoid evicting valid, infrequently used
  // files.
  for (const url of timestamps.keys()) {
    if (rules.maxEntries === null || timestamps.size <= rules.maxEntries) {
      break
    }

    timestamps.delete(url)
    evicted.push(url)
  }

  return evicted
}

/**
 * @param cache - Current runtime cache.
 * @param timestamps - Write timestamps maintained in access order.
 * @param request - Omit to perform cleanup only.
 * @param response - Copy of the network response to store.
 * @returns The cached response on a hit, or `undefined` on a write.
 */
async function touch(
  cache: Cache,
  timestamps: Map<string, number>,
  request?: Request,
  response?: Response,
) {
  if (!request) {
    return undefined
  }

  if (response) {
    await cache.put(request, response)
    timestamps.delete(request.url)
    timestamps.set(request.url, Date.now())

    return undefined
  }

  const written = timestamps.get(request.url)

  if (written === undefined) {
    return undefined
  }

  const hit = await cache.match(request)

  if (hit) {
    // A hit updates LRU order without extending the lifetime measured from the
    // original write.
    timestamps.delete(request.url)
    timestamps.set(request.url, written)
  }

  return hit
}
