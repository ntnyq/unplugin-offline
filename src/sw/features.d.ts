/**
 * Remove runtime caching code at compile time when disabled.
 */
declare const OFFLINE_RUNTIME: boolean

/**
 * Include the optional request inspection command.
 */
declare const OFFLINE_DIAGNOSTICS: boolean

/**
 * Strip retry timers from workers configured for a single attempt.
 */
declare const OFFLINE_RETRY: boolean

/**
 * Skip idle downloads and group cleanup when no routes are configured.
 */
declare const OFFLINE_ROUTES: boolean

/**
 * Remove cross-version response reuse when incremental updates are disabled.
 */
declare const OFFLINE_INCREMENTAL: boolean

/**
 * Bundle response slicing only when byte range requests are enabled.
 */
declare const OFFLINE_RANGE: boolean

/**
 * The minimal preset omits download controls and progress events when there are
 * no routes.
 */
declare const OFFLINE_MANAGEMENT: boolean

/**
 * Keep matching and validation for additional URLs, custom request rules, or
 * extension scripts when configured.
 */
declare const OFFLINE_CUSTOM_REQUESTS: boolean

/**
 * The minimal preset writes only during installation when runtime writes and
 * background updates are disabled.
 */
declare const OFFLINE_REVALIDATE: boolean

/**
 * Select a precompiled worker based on cache and download options.
 */
declare module '*?offline' {
  /**
   * @param features - Flags for runtime caching, routes, incremental updates,
   *   ranges, retries, download management, and custom requests.
   * @returns A standalone classic script with no external dependencies.
   */
  export default function workerSource(features: {
    /**
     * Compile read-only inspection alongside custom request policies.
     */
    diagnostics: boolean
    /**
     * Include retry scheduling for transient download failures.
     */
    retry: boolean
    runtime: boolean
    routes: boolean
    incremental: boolean
    range: boolean
    management: boolean
    custom: boolean
  }): string
}

/**
 * Standalone IndexedDB queue appended only for sites that opt in.
 */
declare module '*?offline-queue' {
  /**
   * Minified classic script containing queue event listeners.
   */
  const source: string

  export default source
}
