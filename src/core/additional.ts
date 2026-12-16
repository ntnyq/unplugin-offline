import type { AdditionalAsset, OfflineReport, PrecacheEntry } from '../types'
import { encodePath } from './options'
import { manifestPath } from './path'

/**
 * @param raw - URL relative to the deployment path or the site root.
 * @param base - Build-time base path, which may be relative.
 * @returns The normalized path and query. URLs with a scheme, host, or fragment
 *   are rejected.
 */
function resourceUrl(raw: string, base: string) {
  if (
    !raw ||
    raw !== raw.trim() ||
    /^(?:[a-z][\w+.-]*:|\/\/)|[\\#\r\n\t]/i.test(raw)
  ) {
    throw new Error('Invalid precache.additional URL')
  }

  const relative = base === './' && !raw.startsWith('/')
  const parent = new URL(relative ? '/app/' : base, 'https://offline.invalid')
  const url = new URL(raw, parent)

  if (
    url.pathname.startsWith('//') ||
    (relative && !url.pathname.startsWith(parent.pathname))
  ) {
    throw new Error('Invalid precache.additional URL')
  }

  const path = relative
    ? `./${url.pathname.slice(parent.pathname.length)}`
    : url.pathname

  return path + url.search
}

/**
 * @param report - Manifest and route groups generated from build outputs.
 * @param assets - Same-origin resources outside the build directory.
 * @param config - Base path and reserved worker URL.
 * @param page - Output-relative file name or root-relative navigation fallback
 *   URL.
 * @returns The merged, deduplicated installation manifest and the fallback's
 *   cache key.
 */
export function addResources(
  report: Pick<OfflineReport, 'entries' | 'routes'>,
  assets: (string | AdditionalAsset)[],
  config: { base: string; file: string },
  page: string | false,
) {
  const target = fallbackTarget(page, config)

  if (!assets.length && typeof target !== 'object') {
    return {
      entries: report.entries,
      fallback: target,
    }
  }

  const entryByUrl = new Map(
    [...report.entries, ...Object.values(report.routes).flat()].map(item => [
      item.url,
      item,
    ]),
  )
  const entries = new Map<string, PrecacheEntry>(
    report.entries.map(item => [item.url, item]),
  )

  for (const asset of assets) {
    const item = normalize(asset, config)
    const { url } = item
    // Raw and encoded paths to a local file share the same verified content.
    const local = localEntry(entryByUrl, url, config.base)
    const existing = local ?? entries.get(url)

    if (existing?.additional && !hasSameMetadata(existing, item)) {
      throw new Error(`Conflicting precache.additional metadata for ${url}`)
    }

    // Keep the build output's size and digest checks even if an extra revision
    // is supplied.
    const entry = existing ?? item

    entries.set(entry.url, entry)
  }

  const fallback =
    typeof target === 'object'
      ? addFallback(target, entryByUrl, entries, config.base)
      : target

  return {
    entries: [...entries.values()].toSorted((a, b) => (a.url < b.url ? -1 : 1)),
    fallback,
  }
}

/**
 * @param page - Fallback file, absolute same-origin path, or `false` to disable
 *   the fallback.
 * @param config - Base path and reserved worker URL.
 * @returns The manifest path for a local file, an additional entry for a
 *   root-relative URL, or `false`.
 */
function fallbackTarget(
  page: string | false,
  config: { base: string; file: string },
) {
  if (page === false) {
    return false as const
  }

  if (!page.startsWith('/')) {
    return config.base + encodePath(page)
  }

  try {
    return normalize(page, config)
  } catch (err) {
    throw new Error(`Invalid navigateFallback URL: ${page}`, { cause: err })
  }
}

/**
 * @param entryByUrl - Local files in the initial precache and route groups.
 * @param url - Normalized URL of the additional resource.
 * @param base - Deployment path prefix.
 * @returns The matching build entry. URLs with a query string are cached
 *   separately.
 */
function localEntry(
  entryByUrl: Map<string, PrecacheEntry>,
  url: string,
  base: string,
) {
  return url.includes('?') ? undefined : entryByUrl.get(manifestPath(url, base))
}

/**
 * @param page - Navigation fallback relative to the site root.
 * @param entryByUrl - Local files and route entries.
 * @param entries - Installation manifest to update.
 * @param base - Deployment path prefix.
 * @returns The cache key, preferring local build metadata and then explicit
 *   resource metadata.
 */
function addFallback(
  page: PrecacheEntry,
  entryByUrl: Map<string, PrecacheEntry>,
  entries: Map<string, PrecacheEntry>,
  base: string,
) {
  const entry =
    localEntry(entryByUrl, page.url, base) ?? entries.get(page.url) ?? page

  entries.set(entry.url, entry)

  return entry.url
}

/**
 * @param asset - Additional resource URL and optional revision.
 * @param config - Base path and reserved worker URL.
 * @returns An entry keyed for incremental reuse by revision or integrity
 *   digest, if available.
 */
function normalize(
  asset: string | AdditionalAsset,
  config: { base: string; file: string },
): PrecacheEntry {
  const {
    url: raw,
    revision,
    size,
    integrity,
  } = typeof asset === 'string' ? { url: asset } : asset
  const url = resourceUrl(raw, config.base)

  validateResource(
    { url, revision, size, integrity },
    config.base + config.file,
  )

  return {
    url,
    revision: revision ?? integrity ?? '',
    size: size ?? 0,
    additional: true,
    ...(size === 0 && { empty: true }),
    ...(integrity !== undefined && { integrity }),
  }
}

/**
 * @param asset - Additional resource with a resolved same-origin path.
 * @param reserved - URL reserved for the worker itself.
 */
function validateResource(
  asset: {
    url: string
    revision: string | undefined
    size: number | undefined
    integrity: string | undefined
  },
  reserved: string,
) {
  const { url, revision, size, integrity } = asset

  if (
    url === reserved ||
    (revision !== undefined &&
      (typeof revision !== 'string' || !revision.trim()))
  ) {
    throw new Error('Invalid precache.additional entry')
  }

  if (size !== undefined && (!Number.isSafeInteger(size) || size < 0)) {
    throw new Error(`Invalid precache.additional size for ${url}`)
  }

  // A 32-byte SHA-256 digest encodes to 43 Base64 characters and one padding
  // character. The two unused bits in the last character must be zero.
  if (integrity !== undefined && !validIntegrity(integrity)) {
    throw new Error(`Invalid precache.additional integrity for ${url}`)
  }
}

/**
 * @param value - Standard Base64 digest with its algorithm prefix.
 * @returns Whether the value is canonical SHA-256 integrity metadata.
 */
function validIntegrity(value: string) {
  return (
    typeof value === 'string' &&
    /^sha256-[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/.test(value)
  )
}

/**
 * @param previous - Entry for this URL in the previous release or the same
 *   manifest.
 * @param current - New entry.
 * @returns Whether the resource type, revision, size, and integrity
 *   requirements match.
 */
export function hasSameMetadata(
  previous: PrecacheEntry | undefined,
  current: PrecacheEntry,
) {
  return (
    previous !== undefined &&
    previous.additional === current.additional &&
    previous.revision === current.revision &&
    previous.size === current.size &&
    previous.empty === current.empty &&
    previous.integrity === current.integrity
  )
}
