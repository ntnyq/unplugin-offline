import type { RequestQueueOptions } from '../types'
import { queueSchema } from './cache-schema'
import { parseQuantity } from './interval'

/**
 * @param origins - Explicit public CORS origins, without paths or wildcards.
 * @returns Normalized origins for exact scheme, host and port matching.
 */
export function allowedOrigins(origins?: string[]) {
  if (origins === undefined) {
    return undefined
  }

  const result = new Set<string>()

  for (const origin of origins) {
    if (
      !/^https?:\/\/[^/?#@*\\\s]+\/?$/i.test(origin) ||
      !URL.canParse(origin)
    ) {
      throw new Error(`Invalid runtimeCaching.allowedOrigins: ${origin}`)
    }

    result.add(new URL(origin).origin)
  }

  return [...result].toSorted()
}

/**
 * @param value - Explicit queue configuration.
 * @returns Validated endpoint paths and finite storage bounds for the worker.
 */
export function queueOptions(value?: RequestQueueOptions) {
  if (value === undefined) {
    return undefined
  }

  const parsed = queueSchema.safeParse(value)

  if (!parsed.success) {
    throw new Error(`Invalid requestQueue: ${parsed.error.message}`)
  }

  const {
    methods = ['POST'],
    maxEntries = 50,
    maxBodySize = '256KB',
    maxAge = '1d',
  } = parsed.data
  const paths = parsed.data.paths.map(path => {
    if (
      /[?#*%\\]/.test(path) ||
      path.split('/').some(part => !part || part === '.' || part === '..')
    ) {
      throw new Error(`Invalid requestQueue path: ${path}`)
    }

    return path.split('/').map(encodeURIComponent).join('/')
  })
  const bytes = parseQuantity(
    maxBodySize,
    { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 },
    'requestQueue.maxBodySize',
  )
  const ms = parseQuantity(
    maxAge,
    { s: 1000, m: 60000, h: 3600000, d: 86400000 },
    'requestQueue.maxAge',
  )

  if (!ms || !bytes) {
    throw new Error('Expected positive requestQueue limits')
  }

  return {
    paths: [...new Set(paths)].toSorted(),
    methods: [...new Set(methods)].toSorted(),
    maxEntries,
    maxBodySize: bytes,
    maxAge: ms,
  }
}

/**
 * @param names - Query names or trailing wildcard prefixes.
 * @returns Sorted rules without duplicates. Reject a wildcard that erases every key.
 */
export function searchNames(names?: string[]) {
  if (!names || names.length === 0) {
    return undefined
  }

  for (const name of names) {
    if (!/^[^*?&#=\s]+\*?$/.test(name)) {
      throw new Error(`Invalid ignoreSearchParams name: ${name}`)
    }
  }

  return [...new Set(names)].toSorted()
}
