import type { ResolvedOptions } from '../core/options'
import { sizedRequest, storedSize, withQuotaRetry } from './storage'

/**
 * @param key - Runtime cache name specific to the scope, application, and
 *   version.
 * @param rules - Entry count, byte and lifetime limits.
 * @returns Serialized runtime cache operations independent of the installation
 *   manifest.
 */
export function createRuntime(key: string, rules: RuntimeConfig) {
  const index = location.href
  let pending = Promise.resolve()

  // Network requests can finish together. Serialize access order updates so one
  // request cannot overwrite another's timestamp.
  async function access(
    request?: Request,
    response?: Response,
    inspect = false,
  ) {
    if (!response && !(await caches.has(key))) {
      return undefined
    }

    const cache = await caches.open(key)
    const timestamps = await readIndex(cache, index)

    const hit = await touch(cache, timestamps, request, response)
    const evicted = await evict(cache, timestamps, rules, response)

    // Inspection changes only the in-memory index, preserving stored LRU order.
    if (!inspect && (hit || response || evicted.length)) {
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
    read(request: Request, inspect = false) {
      return run(() => access(request, undefined, inspect))
    },
    write(request: Request, response: Response) {
      return run(async () => {
        const limit = responseLimit(rules)

        // Skip reading uncompressed bodies known to exceed the limit. Measure
        // the decoded size for all other responses.
        if (
          !response.headers.has('content-encoding') &&
          Number(response.headers.get('content-length')) > limit
        ) {
          return undefined
        }

        const stored = await sizedRequest(request, response)

        if (storedSize(stored) > limit) {
          return undefined
        }

        return withQuotaRetry(() => access(stored, response.clone()))
      })
    },
    clear: () => run(() => caches.delete(key)),
    list() {
      return run(async () => {
        await access()

        return listResponses(key, index)
      })
    },
  }
}

/**
 * Limits for a single enabled runtime cache, global or rule-specific.
 */
type RuntimeConfig = Pick<
  Exclude<ResolvedOptions['runtimeCaching'], false>,
  'maxFileSize' | 'maxTotalSize' | 'maxAge' | 'maxEntries'
>

/**
 * @param rules - Limits for the current application version.
 * @returns Largest response that can fit within both byte limits.
 */
function responseLimit(rules: RuntimeConfig) {
  return Math.min(rules.maxFileSize ?? Infinity, rules.maxTotalSize ?? Infinity)
}

/**
 * @param cache - Runtime cache after writing the response.
 * @param timestamps - Access order reconciled with the stored cache keys.
 * @param evicted - Unindexed URLs to remove with other evicted entries.
 * @param limit - Byte limit on writes. Omitted when no size check is needed.
 * @returns Decoded bytes per URL, including all Vary variants.
 */
async function runtimeSizes(
  cache: Cache,
  timestamps: Map<string, number>,
  evicted: string[],
  limit?: number,
) {
  if (limit === undefined) {
    return () => 0
  }

  const sizes = new Map<string, number>()

  for (const key of await cache.keys()) {
    if (key.url !== location.href) {
      sizes.set(key.url, (sizes.get(key.url) ?? 0) + storedSize(key))
    }
  }

  // A worker can stop between writing a response and updating its index.
  // Unindexed responses have no reliable age and cannot be served by touch.
  for (const url of sizes.keys()) {
    if (!timestamps.has(url)) {
      evicted.push(url)
    }
  }

  for (const url of timestamps.keys()) {
    if (!sizes.has(url)) {
      timestamps.delete(url)
    }
  }

  return (url: string) => sizes.get(url) ?? 0
}

/**
 * @param cache - Runtime cache for this version.
 * @param index - Internal key for write timestamps.
 * @returns URLs in access order with their write timestamps.
 */
async function readIndex(cache: Cache, index: string) {
  const response = await cache.match(index)
  const records: unknown = await response?.json().catch(() => undefined)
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
 * @param cache - Runtime cache for this version.
 * @param timestamps - Index updated in place to remove invalid entries.
 * @param rules - Configured capacity and lifetime.
 * @param response - Only writes can increase the combined size.
 * @returns URLs to remove from the cache.
 */
async function evict(
  cache: Cache,
  timestamps: Map<string, number>,
  rules: RuntimeConfig,
  response?: Response,
) {
  const now = Date.now()
  const evicted: string[] = []
  const sizes = await runtimeSizes(
    cache,
    timestamps,
    evicted,
    response && rules.maxTotalSize,
  )

  let total = 0

  for (const [url, time] of timestamps) {
    if (rules.maxAge !== null && now - time >= rules.maxAge) {
      timestamps.delete(url)
      evicted.push(url)
    } else {
      total += sizes(url)
    }
  }

  // Remove all expired entries first to avoid evicting valid, infrequently used
  // files.
  for (const url of timestamps.keys()) {
    if (
      timestamps.size <= (rules.maxEntries ?? Infinity) &&
      total <= (rules.maxTotalSize ?? Infinity)
    ) {
      break
    }

    total -= sizes(url)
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

/**
 * @param key - Cache for the selected rule or global runtime policy.
 * @param index - Internal key excluded from resource lists.
 * @returns Stored request keys without recreating a cleared cache.
 */
async function listResponses(key: string, index: string) {
  if (!(await caches.has(key))) {
    return []
  }

  const cache = await caches.open(key)

  return (await cache.keys()).filter(request => request.url !== index)
}
