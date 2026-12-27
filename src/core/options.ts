import picomatch from 'picomatch'
import type {
  Options,
  PrecacheOptions,
  UpdateOptions,
  CacheRule,
  AssetPattern,
  RuntimeOptions,
} from '../types'
import { cacheLimitsSchema, retrySchema } from './cache-schema'
import { parseDuration, parseQuantity } from './interval'
import { allowedOrigins, queueOptions, searchNames } from './request-options'

/**
 * @param value - Size limit for a single file or the entire cache.
 * @returns The limit in bytes, with no limit when omitted.
 */
export function parseSize(value?: string | number) {
  return value === undefined
    ? Infinity
    : parseQuantity(value, { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 })
}

/**
 * @param path - Unencoded path relative to the output directory.
 * @returns A URL path with directory separators preserved.
 */
export function encodePath(path: string) {
  const parts = path.split('/')

  if (
    parts.some(
      part => !part || part === '.' || part === '..' || part.includes('\\'),
    )
  ) {
    throw new Error(`Invalid asset path: ${path}`)
  }

  return parts.map(encodeURIComponent).join('/')
}

/**
 * @param options - Runtime cache mode, request destinations, entry limits, and
 *   expiration settings.
 * @returns Serializable runtime cache rules. A `null` limit means no cap.
 */
function runtimeOptions(options: Options) {
  const offlineFirst = options.preset === 'offline-first'
  const value = options.runtimeCaching ?? (offlineFirst && 'assets')

  if (value === false) {
    return false as const
  }

  const rules = normalizeRuntime(value)
  const strategy =
    rules.strategy ??
    options.strategy ??
    (offlineFirst ? 'network-first' : 'cache-first')

  return {
    strategy,
    ...runtimeTargets(rules, offlineFirst),
    allowedOrigins: allowedOrigins(rules.allowedOrigins),
    ...runtimeLimits(rules, strategy),
  }
}

/**
 * @param rules - Global or per-rule runtime limits.
 * @param strategy - Effective request strategy to validate.
 * @returns Capacity and lifetime limits shared by both cache types.
 */
function runtimeLimits(rules: RuntimeOptions, strategy: CacheRule['strategy']) {
  const maxEntries = rules.maxEntries ?? null
  const maxAge =
    rules.maxAge === undefined
      ? null
      : parseQuantity(rules.maxAge, {
          s: 1000,
          m: 60_000,
          h: 3_600_000,
          d: 86_400_000,
        })

  checkRuntime(strategy, maxAge, maxEntries)

  return {
    maxTotalSize: runtimeSize(rules.maxTotalSize),
    maxFileSize: runtimeSize(rules.maxFileSize) ?? null,
    maxAge,
    maxEntries,
  }
}

/**
 * @param value - Optional runtime byte limit.
 * @returns Decoded bytes, omitting unset limits from the worker payload.
 */
function runtimeSize(value: RuntimeOptions['maxTotalSize']) {
  return value === undefined ? undefined : parseSize(value)
}

/**
 * @param strategy - Runtime cache lookup strategy.
 * @param maxAge - Lifetime in milliseconds.
 * @param maxEntries - Maximum number of files.
 */
function checkRuntime(
  strategy: (typeof CACHE_STRATEGIES)[number],
  maxAge: number | null,
  maxEntries: number | null,
) {
  if (
    !CACHE_STRATEGIES.includes(strategy) ||
    maxAge === 0 ||
    (maxEntries !== null &&
      (!Number.isSafeInteger(maxEntries) || maxEntries <= 0))
  ) {
    throw new Error('Invalid runtimeCaching limits or strategy')
  }
}

/**
 * Validated build options with defaults and normalized paths and durations.
 */
export type ResolvedOptions = ReturnType<typeof resolveOptions>

/**
 * @param options - User options.
 * @returns Validated same-origin scope, script URL, and update behavior.
 */
export function resolveOptions(options: Options) {
  const { base, file } = locationOptions(options)

  validateModes(options)
  const update = updateOptions(options)
  const strategy = options.strategy ?? 'cache-first'
  const activation = update.strategy ?? 'prompt'

  if (
    !['prompt', 'auto'].includes(activation) ||
    !CACHE_STRATEGIES.includes(strategy)
  ) {
    throw new Error('Invalid update or cache strategy')
  }

  return {
    base,
    file,
    strategy,
    ...downloadOptions(options, base),
    ...requestOptions(options, base),
    activation,
    update: {
      checkInterval: parseDuration(update.checkInterval, 'checkInterval'),
      checkOnStart: update.checkOnStart,
      checkOnReconnect: update.checkOnReconnect,
      reloadOnActivate: update.reloadOnActivate,
      eventName: update.eventName,
    },
    cacheName: options.cacheName ?? 'unplugin-offline',
    runtimeCaching: runtimeOptions(options),
    requestQueue: queueOptions(options.requestQueue),
    preserveRoutes: update.preserveRoutes === true ? true : undefined,
    syncTabs: update.syncTabs !== false,
    scripts: (options.importScripts ?? []).map(name => base + encodePath(name)),
    navigateExclude: (options.navigateExclude ?? []).map(
      path => base + encodePath(path.replace(/^\/|\/$/g, '')),
    ),
  }
}

/**
 * @param options - Site configuration.
 * @returns Same-origin deployment path and script file name at the deployment
 *   root.
 */
function locationOptions(options: Options) {
  const raw = options.base ?? '/'
  const file = options.serviceWorkerFileName ?? 'sw.js'

  const relative = ['', './', '.'].includes(raw)

  if (!relative && (!/^\/(?!\/)/.test(raw) || /[?#\\]|%2f|%5c/i.test(raw))) {
    throw new Error(
      `Expected an absolute same-origin base path, received "${raw}"`,
    )
  }

  if (!/^[\w-][\w.-]*\.js$/.test(file)) {
    throw new Error(`Invalid serviceWorkerFileName: ${file}`)
  }

  const base = relative
    ? './'
    : new URL(raw.endsWith('/') ? raw : `${raw}/`, 'https://offline.invalid')
        .pathname

  if (base.startsWith('//')) {
    throw new Error('Invalid base path')
  }

  return {
    base,
    file,
  }
}

/**
 * Strategy names shared by the build and CLI validators.
 */
export const CACHE_STRATEGIES = [
  'network-first',
  'cache-first',
  'stale-while-revalidate',
  'network-only',
  'cache-only',
] as const

/**
 * @param rule - One request rule.
 * @param options - Global timeout and runtime limits inherited by the rule.
 * @returns Path regex and request conditions ready for the service worker.
 */
function resolveRule(rule: CacheRule, options: Options) {
  if (!CACHE_STRATEGIES.includes(rule.strategy)) {
    throw new Error('Invalid rules strategy')
  }

  const pattern =
    typeof rule.pattern === 'string'
      ? picomatch.makeRe(rule.pattern)
      : rule.pattern

  return {
    strategy: rule.strategy,
    cache: ruleCache(rule, options.runtimeCaching),
    pattern: pattern?.source,
    flags: pattern?.flags.replace('g', ''),
    extensions: rule.extensions?.map(value => value.toLowerCase()),
    destinations: rule.destinations,
    networkTimeout: parseDuration(
      rule.networkTimeout ?? options.networkTimeout,
      'networkTimeout',
    ),
  }
}

/**
 * @param rule - First-match policy with optional cache overrides.
 * @param global - Global defaults for limits omitted from the rule.
 * @returns An isolated set of limits, false to opt out, or undefined to share.
 */
function ruleCache(rule: CacheRule, global: Options['runtimeCaching']) {
  if (rule.cache === undefined || rule.cache === false) {
    return rule.cache
  }

  const result = cacheLimitsSchema.safeParse(rule.cache)

  if (!result.success) {
    throw new Error(`Invalid rules[].cache: ${result.error.message}`)
  }

  const defaults = typeof global === 'object' ? global : {}
  const overrides = Object.fromEntries(
    Object.entries(result.data).filter(([, value]) => value !== undefined),
  )

  return runtimeLimits({ ...defaults, ...overrides }, rule.strategy)
}

/**
 * @param retry - Per-file retry settings, disabled when omitted.
 * @returns A validated attempt count and timer delays in milliseconds.
 */
function retryOptions(retry: PrecacheOptions['retry']) {
  if (retry === undefined) {
    return undefined
  }

  const result = retrySchema.safeParse(retry)

  if (!result.success) {
    throw new Error(`Invalid precache.retry: ${result.error.message}`)
  }

  const { attempts = 3, backoff = 'exponential' } = retry
  const delay = parseDuration(retry.delay ?? '1s', 'retry.delay')
  const maxDelay = parseDuration(retry.maxDelay ?? '30s', 'retry.maxDelay')

  if (maxDelay < delay) {
    throw new Error('Invalid precache.retry: maxDelay must be at least delay')
  }

  return {
    attempts,
    delay,
    maxDelay,
    backoff,
  }
}

/**
 * @param options - Precache download options.
 * @param base - Normalized deployment path.
 * @returns The concurrency limit and full paths of routes to download while
 *   idle.
 */
function downloadOptions(options: Options, base: string) {
  const concurrency = options.precache?.concurrency ?? 6

  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new Error('Expected a positive integer for precache.concurrency')
  }

  const idleRoutes = (options.precache?.idleRoutes ?? []).map(route =>
    routeUrl(base, route),
  )

  return {
    concurrency,
    retry: retryOptions(options.precache?.retry),
    idleRoutes,
  }
}

/**
 * @param options - Request rules and destination-specific fallback options.
 * @param base - Deployment base path.
 * @returns Request settings ready for the browser.
 */
function requestOptions(options: Options, base: string) {
  return {
    networkTimeout: parseDuration(options.networkTimeout, 'networkTimeout'),
    ignoreSearchParams: searchNames(options.ignoreSearchParams),
    navigateFallbacks: navigationPages(options.navigateFallbacks),
    rules: (options.rules ?? []).map(rule => resolveRule(rule, options)),
    fallbacks: Object.fromEntries(
      Object.entries(options.fallbacks ?? {}).map(([key, path]) => [
        key,
        base + encodePath(path),
      ]),
    ),
  }
}

/**
 * @param base - Deployment base path.
 * @param route - Relative route from the configuration.
 * @returns The route path including the deployment prefix.
 */
export function routeUrl(base: string, route: string) {
  const path = route.replace(/^\/|\/$/g, '')

  return base + (path ? encodePath(path) : '')
}

/**
 * @param patterns - Patterns that match paths relative to the output directory.
 * @param dot - Whether globs may match hidden files.
 * @returns A stateless matcher that gives consistent results for repeated tests
 *   of the same path.
 */
export function createMatcher(patterns: AssetPattern[], dot = false) {
  const globs = picomatch(
    patterns.filter(item => typeof item === 'string'),
    { dot },
  )
  const expressions = patterns
    .filter(item => item instanceof RegExp)
    .map(item => {
      const pattern = new RegExp(item)

      return (name: string) => {
        pattern.lastIndex = 0

        return pattern.test(name)
      }
    })

  return (name: string) => globs(name) || expressions.some(test => test(name))
}

/**
 * @param value - Runtime caching shorthand or options object.
 * @returns Runtime settings with a validated mode.
 */
function normalizeRuntime(
  value: string | RuntimeOptions | null,
): RuntimeOptions {
  if (
    typeof value === 'object' &&
    value !== null &&
    ['assets', 'same-origin'].includes(value.mode ?? 'assets')
  ) {
    return value
  }

  if (value === 'assets' || value === 'same-origin') {
    return {
      mode: value,
    }
  }

  throw new Error('Invalid runtimeCaching')
}

/**
 * @param rules - Validated cache mode and overrides.
 * @param offlineFirst - Whether to cache visited pages by default.
 * @returns Navigation settings and default destinations. A `null` list allows
 *   all same-origin requests.
 */
function runtimeTargets(rules: RuntimeOptions, offlineFirst: boolean) {
  const mode = rules.mode ?? 'assets'

  const assets: RequestDestination[] = [
    'script',
    'style',
    'image',
    'font',
    'audio',
    'video',
    'manifest',
    'worker',
    'sharedworker',
  ]
  const destinations = rules.destinations ?? (mode === 'assets' ? assets : null)

  return {
    mode,
    destinations,
    // Outside the scope, same-origin asset mode allows static destinations only.
    outsideAssets:
      rules.includeOutsideScope === true
        ? destinations?.filter(target => assets.includes(target))
        : undefined,
    navigations:
      rules.navigations ??
      rules.destinations?.includes('document') ??
      (offlineFirst || mode === 'same-origin'),
  }
}

/**
 * @param options - Mode and registration settings from the plugin or Node.js
 *   API.
 */
function validateModes(options: Options) {
  if (
    options.preset !== undefined &&
    !['offline-first', 'minimal'].includes(options.preset)
  ) {
    throw new Error('Invalid preset')
  }

  if (
    ![undefined, true, false, 'inline', 'script', 'module'].includes(
      options.injectRegister,
    )
  ) {
    throw new Error('Invalid injectRegister')
  }
}

/**
 * @param options - Preset and user-supplied update policy.
 * @returns Update settings with explicit overrides applied.
 */
function updateOptions(options: Options): UpdateOptions {
  const setting = options.update ?? 'prompt'
  const update: UpdateOptions = {
    ...(options.preset === 'offline-first' && {
      checkOnStart: true,
      checkOnReconnect: true,
      reloadOnActivate: true,
      eventName: 'offline-first:update',
    }),
    ...(typeof setting === 'object' ? setting : { strategy: setting }),
  }

  return update
}

/**
 * @param pages - Deployment-relative prefixes and their offline documents.
 * @returns Encoded paths ordered by specificity, independent of the deployed base.
 */
function navigationPages(pages: Options['navigateFallbacks']) {
  const result = new Map<string, string>()

  for (const [prefix, file] of Object.entries(pages ?? {})) {
    const path = prefix.replace(/^\/|\/$/g, '')

    if (!path || /[?#*]/.test(path)) {
      throw new Error(`Invalid navigateFallbacks prefix: ${prefix}`)
    }

    const key = encodePath(path)

    if (result.has(key)) {
      throw new Error(`Duplicate navigateFallbacks prefix: ${prefix}`)
    }

    result.set(key, encodePath(file))
  }

  return result.size
    ? [...result].toSorted(
        ([a], [b]) => b.length - a.length || (a < b ? -1 : 1),
      )
    : undefined
}
