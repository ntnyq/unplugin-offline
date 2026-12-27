import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import type { Options } from '../types'
import {
  queueSchema,
  cacheLimitsSchema,
  retrySchema,
  time,
  size,
} from './cache-schema'
import { CACHE_STRATEGIES } from './options'

/**
 * Nonempty configuration paths, names, and selectors.
 */
const text = z.string().min(1)

/**
 * List of file names, routes, or globs.
 */
const list = z.array(text)

/**
 * Build diagnostic severities. Omitted checks are disabled.
 */
const severity = z.enum(['warn', 'error'])

/**
 * Restrict strategies and destinations to known values so typos cannot silently
 * disable rules.
 */
const strategy = z.enum(CACHE_STRATEGIES)

/**
 * Browser request destination. The empty string includes requests made with `fetch`.
 */
const destination = z.enum([
  '',
  'audio',
  'audioworklet',
  'document',
  'embed',
  'font',
  'frame',
  'iframe',
  'image',
  'manifest',
  'object',
  'paintworklet',
  'report',
  'script',
  'serviceworker',
  'sharedworker',
  'style',
  'track',
  'video',
  'worker',
  'xslt',
])

/**
 * Initial precache and route group options.
 */
const precache = z
  .strictObject({
    additional: z.array(
      z.union([
        text,
        z.strictObject({
          url: text,
          revision: text.optional(),
          size: z.int().nonnegative().optional(),
          integrity: text.optional(),
        }),
      ]),
    ),
    include: list,
    exclude: list,
    excludeSourceMaps: z.boolean(),
    required: list,
    publicDir: z.boolean(),
    routes: z.record(z.string(), list.min(1)),
    discoverRoutes: z.union([
      z.boolean(),
      z.strictObject({ html: z.boolean(), manifest: text }).partial(),
    ]),
    routeBudgets: z.record(
      z.string(),
      z
        .strictObject({
          maxFileSize: size,
          maxTotalSize: size,
          maxEntries: z.int().nonnegative(),
        })
        .partial(),
    ),
    incremental: z.boolean(),
    retry: retrySchema,
    maxFileSize: size,
    maxTotalSize: size,
    maxEntries: z.int().nonnegative(),
    priority: list,
    concurrency: z.int().positive(),
    idleRoutes: list,
  })
  .partial()

/**
 * Expiration and entry limits for resources outside the manifest.
 */
const runtime = z
  .strictObject({
    mode: z.enum(['assets', 'same-origin']),
    ...cacheLimitsSchema.shape,
    destinations: z.array(destination),
    navigations: z.boolean(),
    includeOutsideScope: z.boolean(),
    allowedOrigins: list,
    strategy,
  })
  .partial()

/**
 * Update settings also accept a strategy name as shorthand.
 */
const activation = z.enum(['auto', 'prompt'])

/**
 * Report comparisons use only the version and installation manifest and allow
 * extra statistics.
 */
export const baselineSchema = z.object({
  version: text,
  entries: z.array(
    z.union([
      z.object({
        url: text,
        revision: z.string(),
        size: z.int().nonnegative(),
        additional: z.literal(true),
        integrity: text.optional(),
        empty: z.literal(true).optional(),
      }),
      z.object({ url: text, revision: text, size: z.int().nonnegative() }),
    ]),
  ),
})

/**
 * CLI JSON options. Nested objects also reject unknown fields.
 */
const schema = z
  .strictObject({
    base: z.string(),
    serviceWorkerFileName: text,
    cacheName: text,
    preset: z.enum(['offline-first', 'minimal']),
    rangeRequests: z.boolean(),
    injectRegister: z.union([
      z.boolean(),
      z.enum(['inline', 'script', 'module']),
    ]),
    navigateFallback: z.union([text, z.literal(false)]),
    navigateExclude: list,
    navigateFallbacks: z.record(text, text),
    ignoreSearchParams: list,
    compression: z.boolean(),
    strategy,
    networkTimeout: time,
    fallbacks: z.partialRecord(destination, text),
    rules: z.array(
      z.strictObject({
        strategy,
        extensions: list.optional(),
        pattern: text.optional(),
        destinations: z.array(destination).optional(),
        networkTimeout: time.optional(),
        cache: z.union([z.literal(false), cacheLimitsSchema]).optional(),
      }),
    ),
    runtimeCaching: z.union([
      z.enum(['assets', 'same-origin']),
      z.literal(false),
      runtime,
    ]),
    importScripts: list,
    requestQueue: queueSchema,
    previousReport: baselineSchema,
    devtools: z.boolean(),
    precache,
    update: z.union([
      activation,
      z
        .strictObject({
          strategy: activation,
          preserveRoutes: z.boolean(),
          syncTabs: z.boolean(),
          checkOnStart: z.boolean(),
          checkOnReconnect: z.boolean(),
          reloadOnActivate: z.boolean(),
          eventName: text,
          checkInterval: time,
        })
        .partial(),
    ]),
    diagnostics: z
      .strictObject({
        missingDependencies: severity,
        externalResources: severity,
        dynamicImports: severity,
        unreachableAssets: severity,
        requests: z.boolean(),
      })
      .partial(),
    report: z.union([z.boolean(), z.enum(['json', 'html'])]),
  })
  .partial()

/**
 * Ordered clicks, text input, and visibility assertions for each route.
 */
export const scenarioSchema = z.record(
  z.string(),
  z
    .array(
      z.union([
        z.strictObject({ click: text }),
        z.strictObject({ fill: text, value: z.string() }),
        z.strictObject({ visible: text }),
      ]),
    )
    .min(1),
)

/**
 * @param path - Path to the user-supplied JSON file.
 * @returns Parsed JSON. Parse errors include the file name.
 */
export async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (err) {
    throw new Error(`${path}: ${String(err)}`, { cause: err })
  }
}

/**
 * @param data - Unvalidated JSON data.
 * @param path - File name to display alongside the field path in validation
 *   errors.
 */
export function validateOptions(
  data: unknown,
  path: string,
): asserts data is Options {
  const result = schema.safeParse(data)

  if (!result.success) {
    throw new Error(`${path}: ${z.prettifyError(result.error)}`)
  }
}
