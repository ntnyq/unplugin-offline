import { cacheKey, prefix, put, scope } from './storage'

/**
 * Maps each client ID to the cache key for the version its page still uses.
 */
type ClientCacheMap = Record<string, string>

/**
 * Page history loaded on demand after the worker starts.
 */
let history: Promise<ClientCacheMap> | undefined

/**
 * @returns Precache keys for the same application and scope, excluding the current key.
 */
async function otherCacheKeys() {
  return (await caches.keys()).filter(
    key => key.startsWith(prefix) && key !== cacheKey,
  )
}

/**
 * @param key - Name of an installed precache.
 * @returns Activation time and page mappings. Installing and waiting workers
 *   are ineligible as baselines.
 */
async function metadata(key: string) {
  const response = await caches.match(scope.location.href, { cacheName: key })

  if (!response) {
    return undefined
  }

  const cache = await caches.open(key)
  const record: unknown = await response.json().catch(() => undefined)

  if (
    record !== null &&
    typeof record === 'object' &&
    'activated' in record &&
    typeof record.activated === 'number' &&
    'clients' in record &&
    record.clients !== null &&
    typeof record.clients === 'object'
  ) {
    const clients = verifiedClients(record.clients)

    return {
      key,
      cache,
      clients,
      activated: record.activated,
      revisions: revisions(record),
      routes: routeMembership(record),
    }
  }

  // Earlier versions stored the installation manifest as an array.
  return Array.isArray(record)
    ? {
        key,
        cache,
        clients: {},
        activated: 0,
        revisions: {},
        routes: undefined,
      }
    : undefined
}

/**
 * @param record - Metadata of an activated cache.
 * @returns Route membership when available in this metadata format.
 */
function routeMembership(record: object) {
  return OFFLINE_ROUTES &&
    'routes' in record &&
    record.routes !== null &&
    typeof record.routes === 'object'
    ? record.routes
    : undefined
}

/**
 * @returns The most recently activated cache. Activation time handles rollbacks
 *   regardless of creation order.
 */
export async function previousVersion() {
  const versions = await Promise.all((await otherCacheKeys()).map(metadata))

  return versions
    .filter(item => item !== undefined)
    .toSorted((a, b) => b.activated - a.activated)[0]
}

/**
 * @param id - Client ID of the page requesting a subresource.
 * @returns The page's previous cache name. Reloaded pages use the current
 *   manifest.
 */
export async function legacyKey(id: string) {
  if (!id) {
    return undefined
  }

  history ??= metadata(cacheKey).then(item => item?.clients ?? {})

  return (await history)[id]
}

/**
 * Keep versions still in use and remove unused ones before claiming clients.
 */
export async function activate() {
  const previous = await previousVersion()
  const clients: ClientCacheMap = {}

  if (previous) {
    const pages = await scope.clients.matchAll({
      includeUncontrolled: true,
      type: 'window',
    })

    for (const page of pages) {
      if (page.url.startsWith(scope.registration.scope)) {
        clients[page.id] = previous.clients[page.id] ?? previous.key
      }
    }
  }

  await saveHistory(clients)
  const keep = new Set(Object.values(clients))
  const obsolete = (await otherCacheKeys()).filter(key => !keep.has(key))
  const stale = (await caches.keys()).filter(
    key =>
      key.startsWith(`runtime:${prefix}`) &&
      !key.startsWith(`runtime:${cacheKey}`),
  )

  await Promise.all([...obsolete, ...stale].map(key => caches.delete(key)))
  await scope.clients.claim()
}

/**
 * Clear active and historical precaches manually, preserving versions waiting
 * for activation.
 */
export async function clearVersions() {
  const old = await otherCacheKeys()
  const versions = await Promise.all(old.map(metadata))

  history = Promise.resolve({})
  await Promise.all([
    caches.delete(cacheKey),
    ...versions.map(item => item && caches.delete(item.key)),
  ])
}

/**
 * @param records - Page-to-version mappings read from the cache.
 * @returns Mappings restricted to cache names owned by this application.
 */
function verifiedClients(records: object) {
  const clients: ClientCacheMap = {}

  for (const [id, name] of Object.entries(records)) {
    if (typeof name === 'string' && name.startsWith(prefix)) {
      clients[id] = name
    }
  }

  return clients
}

/**
 * @param record - Cached metadata for an activated version.
 * @returns Revisions by additional URL, or an empty map for older formats.
 */
function revisions(record: object) {
  return OFFLINE_CUSTOM_REQUESTS &&
    OFFLINE_INCREMENTAL &&
    'revisions' in record &&
    record.revisions !== null &&
    typeof record.revisions === 'object'
    ? record.revisions
    : {}
}

/**
 * @param clients - Pages that need older versions. Pass an empty map after a
 *   manual restore of the initial precache.
 */
export async function saveHistory(clients: ClientCacheMap) {
  history = Promise.resolve(clients)
  await put(
    await caches.open(cacheKey),
    scope.location.href,
    Response.json({
      activated: Date.now(),
      clients,
      // A later release can enable preservation even if this one did not.
      // Store membership only. Completeness can change after activation.
      routes: OFFLINE_ROUTES
        ? Object.fromEntries(
            Object.entries(scope.offlineConfig.routes).map(([path, group]) => [
              path,
              group.map(item => new URL(item.url, scope.location.href).href),
            ]),
          )
        : undefined,
      revisions: OFFLINE_CUSTOM_REQUESTS
        ? Object.fromEntries(
            scope.offlineConfig.entries
              .filter(
                entry => entry.additional === true && entry.revision !== '',
              )
              .map(entry => [entry.url, entry.revision]),
          )
        : undefined,
    }),
  )
}
