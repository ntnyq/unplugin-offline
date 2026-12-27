import { manifestPath } from '../core/path'
import type { PrecacheEntry } from '../types'
import { cacheUrl } from './keys'
import { scope } from './storage'

/**
 * Precache manifest and same-origin request rules.
 */
const { options, entries, routes } = scope.offlineConfig

/**
 * The build converts configured globs to regular expressions.
 */
const rules = OFFLINE_CUSTOM_REQUESTS
  ? options.rules.map((rule, index) => ({
      index,
      cacheIndex: typeof rule.cache === 'object' ? index : undefined,
      ...rule,
      match:
        rule.pattern === undefined
          ? undefined
          : new RegExp(rule.pattern, rule.flags),
    }))
  : []

/**
 * Index the manifest by absolute URL so navigation fallbacks and runtime
 * caching leave its entries intact.
 */
export const entryByUrl = new Map(
  [...entries, ...Object.values(routes).flat()].map(entry => [
    new URL(entry.url, scope.location.href).href,
    entry,
  ]),
)

/**
 * @param request - GET request in the worker's scope.
 * @returns The first rule matching the path, extension, and request
 *   destination.
 */
function matchRule(request: Request) {
  const { origin, pathname } = new URL(request.url)

  // Scope-relative rules only apply to the application origin.
  if (origin !== scope.location.origin) {
    return undefined
  }

  const path = pathname.startsWith(options.base)
    ? pathname.slice(options.base.length)
    : pathname
  let decoded = path

  try {
    decoded = decodeURIComponent(path)
  } catch {
    // Match the original path if it contains malformed escape sequences.
  }

  const extension = /\.([^./]+)$/.exec(decoded)?.[1]?.toLowerCase() ?? ''

  return rules.find(rule => {
    const { match } = rule

    if (match) {
      match.lastIndex = 0
    }

    return (
      match?.test(decoded) !== false &&
      rule.extensions?.includes(extension) !== false &&
      rule.destinations?.includes(request.destination) !== false
    )
  })
}

/**
 * Cache strategy, timeout, and manifest match for one request.
 */
export type RequestPolicy = ReturnType<typeof resolvePolicy>

/**
 * @param request - Incoming request.
 * @returns The effective policy for a navigation, known file, or optional
 *   runtime asset.
 */
export function resolvePolicy(request: Request) {
  const rule = OFFLINE_CUSTOM_REQUESTS ? matchRule(request) : undefined
  const navigate = request.mode === 'navigate'
  const runtime = OFFLINE_RUNTIME && matchesRuntime(request, rule)
  const entry = manifestEntry(request, navigate && runtime)
  const dynamic = runtime && !entry
  const strategy = defaultStrategy(dynamic, navigate, entry)

  return {
    entry,
    rule,
    cacheIndex: rule?.cacheIndex,
    dynamic,
    navigate,
    managed: [
      rule,
      entry,
      navigate,
      dynamic,
      options.fallbacks[request.destination],
    ].some(Boolean),
    strategy: rule?.strategy ?? strategy,
    timeout: rule?.networkTimeout ?? options.networkTimeout,
  }
}

/**
 * @param request - Request to evaluate for runtime caching.
 * @param rule - First matching rule, if present.
 * @returns Whether the rule, destination, or navigation settings allow runtime
 *   caching.
 */
function matchesRuntime(request: Request, rule: ReturnType<typeof matchRule>) {
  if (rule?.cache !== undefined) {
    return rule.cache !== false
  }

  const matched = Boolean(rule)
  const settings = options.runtimeCaching

  if (settings === false) {
    return false
  }

  if (request.mode === 'navigate') {
    return settings.navigations || matched
  }

  return (
    matched ||
    settings.destinations === null ||
    settings.destinations.includes(request.destination)
  )
}

/**
 * @param dynamic - Whether this request uses runtime caching.
 * @param navigate - Whether the request is a navigation.
 * @param entry - Matching precache entry. Local pages and static assets share a
 *   build version.
 * @returns The strategy to use when no explicit rule matches.
 */
function defaultStrategy(
  dynamic: boolean,
  navigate: boolean,
  entry: PrecacheEntry | undefined,
) {
  if (navigate && (!entry || entry.additional === true)) {
    return 'network-first'
  }

  return dynamic && options.runtimeCaching !== false
    ? options.runtimeCaching.strategy
    : options.strategy
}

/**
 * @param request - Static asset request that may include a build identifier.
 * @param dynamicPage - Whether query parameters distinguish dynamically cached
 *   pages.
 * @returns An exact URL match, or a local file matched by normalized path after
 *   ignoring build parameters.
 */
function manifestEntry(request: Request, dynamicPage: boolean) {
  const url = OFFLINE_CUSTOM_REQUESTS ? cacheUrl(request) : request.url
  const exact = OFFLINE_CUSTOM_REQUESTS
    ? matchUrl(request, url)
    : entryByUrl.get(request.url)

  if (exact || (dynamicPage && url.includes('?'))) {
    return exact
  }

  const entry = entryByUrl.get(staticKey(request, url))

  return entry?.additional === true ? undefined : entry
}

/**
 * @param request - Same-origin manifest candidate, possibly outside the scope.
 * @param url - Lookup URL after removing configured parameters.
 * @returns Explicit manifest URLs take precedence over normalized aliases.
 */
export function matchUrl(request: Request, url = cacheUrl(request)) {
  return (
    entryByUrl.get(request.url) ??
    (url !== request.url ? entryByUrl.get(url) : undefined)
  )
}

/**
 * @param request - Local asset requested by a current or older page.
 * @param raw - Normalized lookup URL shared with manifest matching.
 * @returns The build URL. Directory navigations use the index page and ordinary
 *   requests retain their query.
 */
export function staticKey(
  request: Request,
  raw = OFFLINE_CUSTOM_REQUESTS ? cacheUrl(request) : request.url,
) {
  const url = new URL(raw)
  const path = manifestPath(url.pathname, options.base)
  const key = url.origin + path

  if (request.mode === 'navigate') {
    return path.endsWith('/') ? `${key}index.html` : key
  }

  return canIgnoreQuery(url, request.destination) ? key : raw
}

/**
 * @param url - Resource URL requested by the browser.
 * @param destination - Request destination. Ordinary `fetch` requests retain
 *   their query.
 * @returns Whether the query is absent or can be ignored for a static asset or
 *   Nuxt payload.
 */
function canIgnoreQuery(url: URL, destination: RequestDestination) {
  return (
    !url.search ||
    ['script', 'style', 'image', 'font'].includes(destination) ||
    (url.pathname.endsWith('/_payload.json') &&
      /^\?_b=[\w-]+$/.test(url.search))
  )
}
