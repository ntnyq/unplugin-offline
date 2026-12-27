import { legacyKey } from './history'
import { navigationPage, runtimeRequest } from './keys'
import { resolvePolicy, staticKey, entryByUrl } from './policy'
import type { RequestPolicy } from './policy'
import { partialResponse } from './range'
import { createRuntime } from './runtime'
import {
  cacheable,
  cacheKey,
  put,
  reportError,
  runtimeKey,
  scope,
  valid,
} from './storage'

/**
 * Request settings and offline navigation fallback URL for this version.
 */
const { options, fallback } = scope.offlineConfig

/**
 * Keep the global cache and each configured rule in separate LRU queues.
 * Rule positions are stable within a version. An omitted index selects the global cache.
 */
function runtimeCaches() {
  const stores = new Map<number | undefined, ReturnType<typeof createRuntime>>()

  if (options.runtimeCaching !== false) {
    stores.set(undefined, createRuntime(runtimeKey, options.runtimeCaching))
  }

  if (OFFLINE_CUSTOM_REQUESTS) {
    options.rules.forEach((rule, index) => {
      if (typeof rule.cache === 'object') {
        stores.set(
          index,
          createRuntime(`${runtimeKey}:rule:${index}`, rule.cache),
        )
      }
    })
  }

  return {
    read(index: number | undefined, request: Request, inspect = false) {
      return stores.get(index)?.read(request, inspect)
    },
    write(index: number | undefined, request: Request, response: Response) {
      return stores.get(index)?.write(request, response)
    },
    clear: () => Promise.all([...stores.values()].map(store => store.clear())),
    async list() {
      return (
        await Promise.all([...stores.values()].map(store => store.list()))
      ).flat()
    },
  }
}

/**
 * Runtime cache operations for this worker version.
 */
export const runtime = OFFLINE_RUNTIME ? runtimeCaches() : undefined

/**
 * Cached responses served during the lifetime of this worker.
 */
let hits = 0

/**
 * @returns The number of responses served from cache.
 */
export function hitCount() {
  return hits
}

/**
 * @param request - Resource or document request from the active page.
 * @param policy - Manifest and runtime cache matches.
 * @returns An exact cache hit or the directory index for a navigation, if
 *   available.
 */
async function cached(request: Request, policy: RequestPolicy) {
  if (OFFLINE_RUNTIME && policy.dynamic) {
    const hit = await runtime?.read(policy.cacheIndex, runtimeRequest(request))

    if (hit || !policy.navigate) {
      return hit
    }
    // A dynamic page miss can still fall back to a precached directory index.
  }

  const entry = lookupEntry(request, policy)

  return entry ? caches.match(entry.url, { cacheName: cacheKey }) : undefined
}

/**
 * @param request - Request for which both the network and target cache are
 *   unavailable.
 * @returns A destination-specific fallback, the navigation fallback, or a 503
 *   response.
 */
async function unavailable(request: Request) {
  const file =
    (OFFLINE_CUSTOM_REQUESTS && request.mode === 'navigate'
      ? navigationPage(request)
      : undefined) ??
    options.fallbacks[request.destination] ??
    (request.mode === 'navigate' && fallback)
  const response =
    typeof file === 'string'
      ? await caches.match(file, { cacheName: cacheKey })
      : undefined

  return response ?? new Response('Offline', { status: 503 })
}

/**
 * @param request - Resource request.
 * @param policy - Policy for the current request.
 * @param response - Copy of the network response.
 */
async function update(
  request: Request,
  policy: RequestPolicy,
  response: Response,
) {
  // Cache only complete responses so partial content cannot replace an existing
  // entry.
  if (OFFLINE_RANGE && request.headers.has('range')) {
    return
  }

  if (OFFLINE_RUNTIME && policy.dynamic && runtimeResponse(request, response)) {
    await runtime?.write(policy.cacheIndex, runtimeRequest(request), response)
  } else if (policy.entry && policy.strategy === 'stale-while-revalidate') {
    if (!(await valid(policy.entry, response))) {
      throw new Error(`Precache integrity check failed: ${policy.entry.url}`)
    }

    await put(
      await caches.open(cacheKey),
      policy.entry.url,
      response,
      policy.entry.additional,
    )
  }
}

/**
 * @param request - Original request.
 * @param policy - Timeout and HTTP cache settings from the policy.
 * @returns A network request that aborts when the timeout expires.
 */
async function network(request: Request, policy: RequestPolicy) {
  const controller = new AbortController()
  const timer = policy.timeout
    ? setTimeout(() => controller.abort(), policy.timeout)
    : undefined

  try {
    return await fetch(request, {
      cache:
        policy.dynamic ||
        policy.strategy === 'network-only' ||
        policy.strategy === 'stale-while-revalidate'
          ? 'no-store'
          : request.cache,
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * @param event - Fetch event identifying the client to notify of a hit or miss.
 * @param response - Result of the cache lookup.
 * @returns The full response, the requested byte range, or `undefined` on a miss.
 */
function handleCacheResult(
  event: FetchEvent,
  response: Response,
): Response | Promise<Response>
function handleCacheResult(
  event: FetchEvent,
  response: Response | undefined,
): Response | Promise<Response> | undefined

function handleCacheResult(event: FetchEvent, response?: Response) {
  if (response) {
    hits++
  }

  if (event.clientId) {
    event.waitUntil(
      scope.clients.get(event.clientId).then(client =>
        client?.postMessage(
          {
            type: response ? 'cacheHit' : 'cacheMiss',
            value: event.request.url,
          },
          [],
        ),
      ),
    )
  }

  if (OFFLINE_RANGE && response?.status === 200) {
    const range = event.request.headers.get('range')

    if (range !== null) {
      return partialResponse(range, response)
    }
  }

  return response
}

/**
 * @param event - Request from a controlled page.
 * @param policy - Policy matched by path and request type.
 * @returns A cached or network response. Background update failures leave the
 *   returned content intact.
 */
async function resolveResponse(event: FetchEvent, policy: RequestPolicy) {
  const { request } = event
  const { strategy } = policy
  const read = async () =>
    handleCacheResult(
      event,
      await cached(request, policy).catch(async (err: unknown) => {
        await reportError(err)

        return undefined
      }),
    )

  if (strategy === 'cache-only') {
    return (await read()) ?? unavailable(request)
  }

  if (strategy !== 'network-first') {
    const hit = await read()

    if (hit) {
      if (OFFLINE_REVALIDATE && strategy === 'stale-while-revalidate') {
        event.waitUntil(
          network(request, policy)
            .then(response => update(request, policy, response))
            .catch((err: unknown) => reportError(err)),
        )
      }

      return hit
    }
  }

  try {
    const response = await network(request, policy)

    if (OFFLINE_REVALIDATE) {
      storeResponse(event, policy, response)
    }

    return response
  } catch {
    const copy = await read()

    return copy ?? unavailable(request)
  }
}

/**
 * @param event - Fetch event that keeps the background write alive.
 * @param policy - Runtime caching and background update policy.
 * @param response - Network response served immediately to the page. Only a
 *   clone is cached.
 */
function storeResponse(
  event: FetchEvent,
  policy: RequestPolicy,
  response: Response,
) {
  if (policy.dynamic || policy.strategy === 'stale-while-revalidate') {
    event.waitUntil(
      update(event.request, policy, response.clone()).catch((err: unknown) =>
        reportError(err),
      ),
    )
  }
}

/**
 * @param event - Request that passed scope, request type, and custom handler
 *   checks.
 * @returns A response that favors the original build for older pages. Unmanaged
 *   requests go to the network.
 */
export async function respond(event: FetchEvent) {
  const { request } = event
  const policy = resolvePolicy(request)

  if (policy.managed && policy.strategy === 'network-only') {
    return network(request, policy)
  }

  if (!policy.navigate && event.clientId) {
    const old = await legacyResponse(event)

    if (old) {
      return handleCacheResult(event, old)
    }
  }

  if (!policy.managed) {
    return fetch(request)
  }

  return resolveResponse(event, policy)
}

/**
 * @param event - Subresource request from a page using an older build.
 * @returns An older file by exact URL, then by build path, even if absent from
 *   the new manifest.
 */
async function legacyResponse(event: FetchEvent) {
  const cacheName = await legacyKey(event.clientId)

  if (cacheName === undefined) {
    return undefined
  }

  const { request } = event
  const exact = await caches.match(request.url, { cacheName })
  const key = staticKey(request)

  if (exact || key === request.url || key === scope.location.href) {
    return exact
  }

  return caches.match(key, { cacheName })
}

/**
 * @param request - GET request evaluated by the fetch or inspection handler.
 * @param policy - Resolved policy after runtime lookup.
 * @returns The manifest entry or a directory index for a navigation miss.
 */
export function lookupEntry(request: Request, policy: RequestPolicy) {
  const page =
    OFFLINE_RUNTIME && policy.navigate
      ? entryByUrl.get(staticKey(request))
      : undefined

  return policy.entry ?? page
}

/**
 * @param request - Eligible runtime GET.
 * @param response - Network response before writing to Cache Storage.
 * @returns Whether the response is complete and, for other origins, public
 * and readable through CORS at the requested URL.
 */
function runtimeResponse(request: Request, response: Response) {
  if (!cacheable(response)) {
    return false
  }

  return (
    new URL(request.url).origin === scope.location.origin ||
    (response.type === 'cors' &&
      response.url === request.url &&
      !/\bprivate\b/i.test(response.headers.get('cache-control') ?? ''))
  )
}
