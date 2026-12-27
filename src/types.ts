/**
 * Numbers represent bytes. Each successive unit is 1024 times the previous one.
 */
export type Size = number | `${number}${'B' | 'KB' | 'MB' | 'GB'}`

/**
 * Duration in milliseconds or a string in seconds, minutes, or hours.
 */
export type Duration = number | `${number}${'s' | 'm' | 'h'}`

/**
 * Glob or regular expression matched against paths relative to the output
 * directory.
 */
export type AssetPattern = string | RegExp

/**
 * Same-origin asset fetched at installation without reading its response at
 * build time.
 */
export interface AdditionalAsset {
  /**
   * URL relative to the deployment directory or an absolute same-origin path
   * starting with a slash.
   */
  url: string
  /**
   * Publisher-supplied revision. Defaults to `integrity`. Without either value,
   * each new installation fetches the asset again.
   */
  revision?: string
  /**
   * Response body size in bytes, counted toward build budgets and verified at
   * installation.
   */
  size?: number
  /**
   * SHA-256 integrity metadata consisting of `sha256-` followed by the
   * Base64-encoded digest.
   */
  integrity?: string
}

/**
 * Asset rules relative to the output directory and budgets for the build.
 */
export interface PrecacheOptions {
  /**
   * Globs or regular expressions that select files for precaching.
   *
   * @default ['**\/*']
   */
  include?: AssetPattern[]
  /**
   * Additional same-origin URLs to fetch at installation. String entries omit
   * the revision.
   *
   * @default [ ]
   */
  additional?: (string | AdditionalAsset)[]
  /**
   * Maps routes to extra file patterns. Visiting or downloading a route caches
   * matching files and their module dependencies.
   *
   * @default {}
   */
  routes?: Record<string, AssetPattern[]>
  /**
   * Discover output HTML pages and optionally read a route manifest. Explicit
   * routes take precedence after base path normalization.
   *
   * @default false
   */
  discoverRoutes?:
    | boolean
    | {
        /**
         * Include HTML outputs other than the root index.
         *
         * @default true
         */
        html?: boolean
        /**
         * Output-relative Vite manifest or framework route map.
         */
        manifest?: string
      }
  /**
   * Independent limits for complete route groups, including shared
   * dependencies. Keys follow the same path rules as routes. Omit for unlimited
   * groups.
   */
  routeBudgets?: Record<
    string,
    Pick<PrecacheOptions, 'maxFileSize' | 'maxTotalSize' | 'maxEntries'>
  >
  /**
   * Exclusion patterns take precedence over inclusions and apply independently
   * of the source map setting.
   *
   * @default [ ]
   */
  exclude?: AssetPattern[]
  /**
   * Exclude `.map` files before selecting assets for the initial precache and
   * route groups.
   *
   * @default true
   */
  excludeSourceMaps?: boolean
  /**
   * Files required in the manifest, relative to the output directory.
   *
   * @default [ ]
   */
  required?: string[]
  /**
   * Whether to include public files copied by Vite.
   *
   * @default true
   */
  publicDir?: boolean
  /**
   * Maximum size of a single file in bytes.
   */
  maxFileSize?: Size
  /**
   * Maximum combined size of all precached files in bytes.
   */
  maxTotalSize?: Size
  /**
   * Maximum number of precached files. Use a nonnegative safe integer or omit
   * for no limit.
   */
  maxEntries?: number
  /**
   * Reuse cached responses with matching digests when installing a new version.
   *
   * @default true
   */
  incremental?: boolean
  /**
   * Retry transient download failures per file. Omit to try once.
   */
  retry?: {
    /**
     * Total attempts including the first request.
     *
     * @default 3
     */
    attempts?: number
    /**
     * Initial wait between attempts.
     *
     * @default '1s'
     */
    delay?: Duration
    /**
     * Grow the delay after each failure or keep it constant.
     *
     * @default 'exponential'
     */
    backoff?: 'fixed' | 'exponential'
    /**
     * Maximum wait per retry. A longer Retry-After stops the download.
     *
     * @default '30s'
     */
    maxDelay?: Duration
  }
  /**
   * Patterns for files to download first during installation.
   *
   * @default Files with HTML, CSS, or JavaScript extensions
   */
  priority?: AssetPattern[]
  /**
   * Maximum concurrent requests per batch. Downloads run sequentially in data
   * saver mode or on 2G connections.
   *
   * @default 6
   */
  concurrency?: number
  /**
   * Routes to download in order while the page is idle. Skipped in data saver
   * mode or on 2G connections.
   *
   * @default [ ]
   */
  idleRoutes?: string[]
}

/**
 * Options shared by the plugin, standalone core, and CLI configuration file.
 */
export interface Options {
  /**
   * Build-only callbacks. Omit to use the standard generation pipeline.
   */
  hooks?: BuildHooks
  /**
   * Persist explicitly allowed offline writes. Disabled when omitted.
   */
  requestQueue?: RequestQueueOptions
  /**
   * `offline-first` enables runtime caching for pages and assets plus update
   * checks. `minimal` reduces download management features.
   */
  preset?: 'offline-first' | 'minimal'
  /**
   * Serve a single byte range from a complete cached response.
   *
   * @default false
   */
  rangeRequests?: boolean
  /**
   * Deployment base path. Use an empty string or `./` for relative deployment.
   * Vite defaults to the project's `base`.
   *
   * @default '/'
   */
  base?: string
  /**
   * Name that distinguishes applications within the same scope.
   *
   * @default 'unplugin-offline'
   */
  cacheName?: string
  /**
   * Service worker file name at the root of the output directory.
   *
   * @default 'sw.js'
   */
  serviceWorkerFileName?: string
  /**
   * Registration in HTML. Use `true` or `inline` to embed code, `script` or
   * `module` for an external same-origin file, or `false` to disable
   * injection.
   *
   * @default true
   */
  injectRegister?: boolean | 'inline' | 'script' | 'module'
  /**
   * Offline navigation fallback. Relative files must be in the initial
   * precache. Absolute same-origin paths are added automatically. Defaults to
   * `index.html` when present.
   */
  navigateFallback?: string | false
  /**
   * Map deployment-relative path prefixes to initial precache files. The
   * longest matching path wins.
   *
   * @default {}
   */
  navigateFallbacks?: Record<string, string>
  /**
   * Exact query names or prefixes ending in * to omit from same-origin cache
   * keys.
   *
   * @default [ ]
   */
  ignoreSearchParams?: string[]
  /**
   * Estimate gzip and Brotli sizes of local outputs in build reports.
   *
   * @default false
   */
  compression?: boolean
  /**
   * Path prefixes to skip for navigation handling, relative to the deployment
   * directory.
   *
   * @default [ ]
   */
  navigateExclude?: string[]
  /**
   * Strategy for precached files and directory indexes. Unlisted navigations
   * default to network-first.
   *
   * @default 'cache-first'
   */
  strategy?: CacheStrategy
  /**
   * Network timeout. Numbers represent milliseconds. Omit to use the browser
   * default.
   */
  networkTimeout?: Duration
  /**
   * Rules for in-scope GET requests, evaluated in order until the first match.
   *
   * @default [ ]
   */
  rules?: CacheRule[]
  /**
   * Fallback files by request destination. Paths are relative to the output
   * directory and must be in the initial precache.
   *
   * @default {}
   */
  fallbacks?: Partial<Record<RequestDestination, string>>
  /**
   * Enable runtime caching for unlisted assets by type or for same-origin GET
   * requests.
   *
   * @default false
   */
  runtimeCaching?: 'assets' | 'same-origin' | false | RuntimeOptions
  /**
   * Classic scripts to load before the built-in event handlers. Paths are
   * relative to the output directory and must be in the initial precache.
   *
   * @default [ ]
   */
  importScripts?: string[]
  /**
   * Previous build report used to estimate incremental download size.
   */
  previousReport?: Pick<OfflineReport, 'version' | 'entries'>
  /**
   * Enable the offline panel for the current scope on Vite dev and preview
   * servers.
   *
   * @default false
   */
  devtools?: boolean
  /**
   * File selection, reuse, and size limits.
   */
  precache?: PrecacheOptions
  /**
   * Update activation policy and check interval.
   *
   * @default 'prompt'
   */
  update?: UpdateOptions | 'auto' | 'prompt'
  /**
   * Enable selected build checks or request inspection.
   */
  diagnostics?: DiagnosticsOptions
  /**
   * Print a summary or emit offline-report.json or offline-report.html.
   *
   * @default false
   */
  report?: boolean | 'json' | 'html'
}

/**
 * Browser update settings.
 */
export interface UpdateOptions {
  /**
   * Install the new manifests of fully cached routes from the previous version.
   *
   * @default false
   */
  preserveRoutes?: boolean
  /**
   * `prompt` waits for user confirmation or for old pages to close. `auto`
   * requests activation immediately after installation.
   *
   * @default 'prompt'
   */
  strategy?: 'auto' | 'prompt'
  /**
   * Check all tabs in the same scope for unsaved changes before activation.
   *
   * @default true
   */
  syncTabs?: boolean
  /**
   * Check for updates once after successful registration.
   *
   * @default false
   */
  checkOnStart?: boolean
  /**
   * Check for updates when the browser comes back online.
   *
   * @default false
   */
  checkOnReconnect?: boolean
  /**
   * Reload a controlled page once when the new version takes control.
   *
   * @default false
   */
  reloadOnActivate?: boolean
  /**
   * Custom event to dispatch on `window` when an update is waiting. Disabled by
   * default unless the preset supplies a name.
   */
  eventName?: string
  /**
   * Interval between explicit update checks. Numbers represent milliseconds.
   * Omit to rely on browser checks.
   */
  checkInterval?: Duration
}

/**
 * Published metadata for a precached file.
 */
export interface PrecacheEntry {
  /**
   * Encoded same-origin URL including the deployment path.
   */
  url: string
  /**
   * Whether the entry comes from an additional same-origin URL.
   */
  additional?: true
  /**
   * SHA-256 integrity metadata declared for an additional asset.
   */
  integrity?: string | undefined
  /**
   * Marks an explicit size of zero to distinguish empty assets from those with
   * an unknown size.
   */
  empty?: true | undefined
  /**
   * File's SHA-256 digest or revision of an additional URL. An empty string
   * means no revision was specified.
   */
  revision: string
  /**
   * Original size in bytes. Additional URLs with no declared size count as
   * zero.
   */
  size: number
}

/**
 * Analysis results for build logs and CI checks.
 */
export interface OfflineReport {
  /**
   * Estimates for known local files when compression analysis is enabled.
   */
  compression?: {
    /**
     * Local files in the initial installation.
     */
    initial: CompressedSizes
    /**
     * All local files counted once per URL.
     */
    total: CompressedSizes
    /**
     * Complete route groups, including shared files.
     */
    routes: Record<string, CompressedSizes>
    /**
     * Individual local resources indexed by manifest URL.
     */
    files: Record<string, CompressedSizes>
  }
  /**
   * Findings when static diagnostics are enabled.
   */
  diagnostics?: DependencyDiagnostic[]
  /**
   * Cache version derived from the manifest and runtime behavior.
   */
  version: string
  /**
   * Precache manifest sorted by path.
   */
  entries: PrecacheEntry[]
  /**
   * Route assets grouped by deployment path, including shared files.
   */
  routes: Record<string, PrecacheEntry[]>
  /**
   * Route sizes in original bytes, relative to a complete initial precache.
   */
  routeStats: Record<
    string,
    {
      /**
       * Number of distinct files in the group.
       */
      files: number
      /**
       * Combined size of all group files.
       */
      totalSize: number
      /**
       * Bytes already present in the initial precache.
       */
      sharedSize: number
      /**
       * Additional bytes needed before downloading any other route.
       */
      downloadSize: number
    }
  >
  /**
   * Changes to the initial precache relative to the supplied baseline.
   */
  diff?: OfflineDiff
  /**
   * Total precache size in bytes.
   */
  totalSize: number
  /**
   * Largest precached file, or `null` for an empty manifest.
   */
  largest: PrecacheEntry | null
  /**
   * Files omitted from the manifest and the reason for each exclusion.
   */
  excluded: { file: string; reason: string }[]
  /**
   * Required files that are missing or excluded.
   */
  missing: string[]
  /**
   * Budget or manifest errors that prevent generation.
   */
  errors: string[]
}

/**
 * Text, binary content, or a lazy reader supplied by the bundler.
 */
export type Asset = string | Uint8Array | (() => Promise<Uint8Array>)

/**
 * Caching policy for resources outside the manifest. Numeric durations are in
 * milliseconds.
 */
export interface RuntimeOptions {
  /**
   * Exact HTTP(S) origins for credential-free CORS reads.
   *
   * @default [ ]
   */
  allowedOrigins?: string[]
  /**
   * Cache in-scope static assets by default. `same-origin` also covers
   * same-origin GET requests and visited pages.
   *
   * @default 'assets'
   */
  mode?: 'assets' | 'same-origin'
  /**
   * In `assets` mode, allow same-origin assets outside the scope, subject to
   * `destinations`.
   *
   * @default false
   */
  includeOutsideScope?: boolean
  /**
   * Override the default destinations. An empty string covers `fetch` requests
   * and `document` covers pages.
   */
  destinations?: RequestDestination[]
  /**
   * Cache visited pages by full URL. Defaults to whether explicit destinations
   * include `document`, or otherwise to `same-origin` mode or the
   * `offline-first` preset.
   */
  navigations?: boolean
  /**
   * Runtime lookup strategy. Inherits the site strategy when set.
   */
  strategy?: CacheStrategy
  /**
   * Maximum bytes per cached response. Larger responses are served from the
   * network without being cached.
   */
  maxFileSize?: Size
  /**
   * Maximum combined decoded response bytes. Omit for no byte limit.
   */
  maxTotalSize?: Size
  /**
   * Maximum number of recently accessed resources to keep. Omit for no limit.
   */
  maxEntries?: number
  /**
   * Lifetime from the time of writing. Entries never expire if omitted.
   */
  maxAge?: Duration | `${number}d`
}

/**
 * Manifest changes between builds of the same application in the same scope.
 */
export interface OfflineDiff {
  /**
   * Version of the baseline report.
   */
  previousVersion: string
  /**
   * URLs of newly added files.
   */
  added: string[]
  /**
   * Files whose digests changed at the same path.
   */
  changed: string[]
  /**
   * Files removed from the current manifest.
   */
  removed: string[]
  /**
   * Estimated download size in bytes. Includes all files when incremental
   * updates are disabled.
   */
  downloadSize: number
  /**
   * Estimated number of bytes that can be reused.
   */
  reusedSize: number
}

/**
 * Cache lookup and network strategies for requests within the worker's scope.
 */
export type CacheStrategy =
  | 'cache-first'
  | 'network-first'
  | 'stale-while-revalidate'
  | 'network-only'
  | 'cache-only'

/**
 * A request must satisfy every condition specified in the rule.
 */
export interface CacheRule {
  /**
   * Give matching runtime responses a separate cache with inherited limits. Use
   * false to skip runtime caching or omit to share the global cache.
   */
  cache?:
    | false
    | Pick<
        RuntimeOptions,
        'maxEntries' | 'maxFileSize' | 'maxTotalSize' | 'maxAge'
      >
  /**
   * Glob or regular expression relative to the deployment directory. Ignores
   * the query string.
   */
  pattern?: AssetPattern
  /**
   * Case-insensitive file extensions without leading dots.
   */
  extensions?: string[]
  /**
   * Request destinations such as `image` or `script`. An empty string covers
   * `fetch` requests.
   */
  destinations?: RequestDestination[]
  /**
   * Strategy to use when this rule matches.
   */
  strategy: CacheStrategy
  /**
   * Override the global network timeout. Numbers represent milliseconds.
   */
  networkTimeout?: Duration
}

/**
 * Build checks are independent and disabled unless a severity is supplied.
 */
export interface DiagnosticsOptions {
  /**
   * Local dependencies absent from the offline manifest.
   */
  missingDependencies?: 'warn' | 'error'
  /**
   * HTTP resources outside the deployment base.
   */
  externalResources?: 'warn' | 'error'
  /**
   * Imports with a computed module specifier.
   */
  dynamicImports?: 'warn' | 'error'
  /**
   * Initial files unreachable from HTML, required files and route roots.
   */
  unreachableAssets?: 'warn' | 'error'
  /**
   * Include read-only request inspection in the generated worker.
   *
   * @default false
   */
  requests?: boolean
}

/**
 * One static analysis finding with an output-relative reference chain.
 */
export interface DependencyDiagnostic {
  /**
   * Configuration key that enabled the check.
   */
  code: Exclude<keyof DiagnosticsOptions, 'requests'>
  /**
   * Only errors block generation.
   */
  severity: 'warn' | 'error'
  /**
   * Reference path ending with the problematic file, URL or expression.
   */
  chain: string[]
  /**
   * Reason for the finding, including any matching filter.
   */
  reason: string
}

/**
 * Retry policy for public, credential-free writes with an Idempotency-Key.
 */
export interface RequestQueueOptions {
  /**
   * Exact endpoint paths relative to the registration scope. Queries and
   * fragments are excluded.
   */
  paths: string[]
  /**
   * HTTP methods eligible for replay.
   *
   * @default ['POST']
   */
  methods?: ('POST' | 'PUT' | 'PATCH' | 'DELETE')[]
  /**
   * Maximum pending requests per registration scope and cache name.
   *
   * @default 50
   */
  maxEntries?: number
  /**
   * Maximum stored body size for one request.
   *
   * @default '256KB'
   */
  maxBodySize?: Size
  /**
   * Retention since enqueue time, in milliseconds or with a unit suffix.
   *
   * @default '1d'
   */
  maxAge?: Duration | `${number}d`
}

/**
 * Build-time callbacks for plugins and the Node API. Each callback may be
 * async.
 */
export interface BuildHooks {
  /**
   * Inspect sorted output names before applying the precache filters.
   */
  beforeBuild?: (files: readonly string[]) => void | Promise<void>
  /**
   * Return initial file names before hashing. Only available outputs may be
   * selected. The generator still enforces required files and budgets.
   */
  transformManifest?: (
    selected: readonly string[],
    available: readonly string[],
  ) => readonly string[] | Promise<readonly string[]>
  /**
   * Inspect an isolated copy of the final analysis before publishing files.
   */
  afterBuild?: (report: OfflineReport) => void | Promise<void>
  /**
   * Observe a thrown build or hook error before it propagates.
   */
  onError?: (error: unknown) => void | Promise<void>
}

/**
 * Transfer size estimates in bytes, with each resource compressed separately.
 */
export interface CompressedSizes {
  /**
   * Gzip at the default compression level.
   */
  gzip: number
  /**
   * Brotli at quality level four.
   */
  brotli: number
}
