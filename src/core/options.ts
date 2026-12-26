import picomatch from 'picomatch'
import type {
  Options,
  UpdateOptions,
  CacheRule,
  AssetPattern,
  RuntimeOptions,
} from '../types'
import { parseDuration, parseQuantity } from './interval'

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
    strategy,
    ...runtimeTargets(rules, offlineFirst),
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
 * @param timeout - Global timeout to use when the rule omits its own.
 * @returns Path regex and request conditions ready for the service worker.
 */
function resolveRule(rule: CacheRule, timeout: Options['networkTimeout']) {
  if (!CACHE_STRATEGIES.includes(rule.strategy)) {
    throw new Error('Invalid rules strategy')
  }

  const pattern =
    typeof rule.pattern === 'string'
      ? picomatch.makeRe(rule.pattern)
      : rule.pattern

  return {
    strategy: rule.strategy,
    pattern: pattern?.source,
    flags: pattern?.flags.replace('g', ''),
    extensions: rule.extensions?.map(value => value.toLowerCase()),
    destinations: rule.destinations,
    networkTimeout: parseDuration(
      rule.networkTimeout ?? timeout,
      'networkTimeout',
    ),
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
    rules: (options.rules ?? []).map(rule =>
      resolveRule(rule, options.networkTimeout),
    ),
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
    // The custom destinations "document" and "" apply only within the worker's scope.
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
