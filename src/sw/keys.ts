import { manifestPath } from '../core/path'
import { scope } from './storage'

/**
 * @param request - Original browser request, also used for network access.
 * @returns A same-origin cache URL without explicitly ignored parameters.
 *   Keep the order, duplicate names and original encoding of other fields.
 */
export function cacheUrl(request: Request) {
  const names = scope.offlineConfig.options.ignoreSearchParams
  const raw = request.url

  if (!names || !raw.includes('?')) {
    return raw
  }

  const url = new URL(raw)

  if (url.origin !== scope.location.origin) {
    return raw
  }

  const parts = url.search.slice(1).split('&')
  const retained = parts.filter(part => {
    // Decode just the name using the browser's form encoding rules.
    const name = new URLSearchParams(`?${part}`).keys().next().value

    return (
      name === undefined ||
      !names.some(rule =>
        rule.endsWith('*') ? name.startsWith(rule.slice(0, -1)) : name === rule,
      )
    )
  })

  if (retained.length === parts.length) {
    return raw
  }

  const path = raw.slice(0, raw.indexOf('?'))
  const key = retained.length ? `${path}?${retained.join('&')}` : path

  // The worker URL stores the runtime cache index and must never be a resource key.
  return key === scope.location.href ? raw : key
}

/**
 * @param request - Browser request with the headers used by Vary.
 * @returns A lookup key for runtime reads and writes, leaving the network URL intact.
 */
export function runtimeRequest(request: Request) {
  const url = OFFLINE_CUSTOM_REQUESTS ? cacheUrl(request) : request.url

  return url === request.url
    ? request
    : new Request(url, { headers: request.headers })
}

/**
 * @param request - Failed navigation within the deployment scope.
 * @returns The document for the longest complete segment prefix, when configured.
 */
export function navigationPage(request: Request) {
  const { base, navigateFallbacks } = scope.offlineConfig.options

  if (!navigateFallbacks) {
    return undefined
  }

  const path = manifestPath(new URL(request.url).pathname, base).slice(
    base.length,
  )
  const match = navigateFallbacks.find(
    ([prefix]) => path === prefix || path.startsWith(`${prefix}/`),
  )

  return match ? base + match[1] : undefined
}
