import type { DownloadProgress } from './channel'

/**
 * Cache notifications from the worker and the payload for each event.
 */
type EventMap = {
  cacheHit: string
  cacheMiss: string
  cacheError: string
  quotaExceeded: string
  downloadProgress: DownloadProgress
}

/**
 * @param type - Cache event name.
 * @param listener - Receives messages only from the controlling worker or a
 *   worker updating the registration.
 * @returns A function that removes the browser message listener.
 */
function listen<K extends keyof EventMap>(
  type: K,
  listener: (value: EventMap[K]) => void,
) {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return () => undefined
  }

  const container = navigator.serviceWorker
  const receive = async (
    event: MessageEvent<{ type: string; value: EventMap[K] } | null>,
  ) => {
    const data = event.data

    if (!data || data.type !== type || !event.source) {
      return
    }

    if (event.source !== container.controller) {
      const current = await container.getRegistration()

      if (
        !current ||
        ![current.installing, current.waiting, current.active].some(
          worker => worker === event.source,
        )
      ) {
        return
      }
    }

    listener(data.value)
  }

  function message(
    event: MessageEvent<{ type: string; value: EventMap[K] } | null>,
  ) {
    receive(event).catch((err: unknown) => window.reportError(err))
  }

  container.addEventListener('message', message)

  return () => container.removeEventListener('message', message)
}

/**
 * @param listener - Receives the request URL when the worker serves a cached
 *   response.
 * @returns A function that unsubscribes the listener.
 * @example
 * ```typescript
 * import { onCacheHit } from 'unplugin-offline/client'
 * const stop = onCacheHit(value => console.log(value))
 * ```
 */
export function onCacheHit(listener: (value: EventMap['cacheHit']) => void) {
  return listen('cacheHit', listener)
}

/**
 * @param listener - Receives the request URL on a cache miss.
 * @returns A function that unsubscribes the listener.
 * @example
 * ```typescript
 * import { onCacheMiss } from 'unplugin-offline/client'
 * const stop = onCacheMiss(value => console.log(value))
 * ```
 */
export function onCacheMiss(listener: (value: EventMap['cacheMiss']) => void) {
  return listen('cacheMiss', listener)
}

/**
 * @param listener - Receives the error message when a cache operation fails.
 * @returns A function that unsubscribes the listener.
 * @example
 * ```typescript
 * import { onCacheError } from 'unplugin-offline/client'
 * const stop = onCacheError(value => console.log(value))
 * ```
 */
export function onCacheError(
  listener: (value: EventMap['cacheError']) => void,
) {
  return listen('cacheError', listener)
}

/**
 * @param listener - Receives the quota error before the worker clears the
 *   runtime cache.
 * @returns A function that unsubscribes the listener.
 * @example
 * ```typescript
 * import { onQuotaExceeded } from 'unplugin-offline/client'
 * const stop = onQuotaExceeded(value => console.log(value))
 * ```
 */
export function onQuotaExceeded(
  listener: (value: EventMap['quotaExceeded']) => void,
) {
  return listen('quotaExceeded', listener)
}

/**
 * @param listener - Receives progress at batch start, after each file, and at
 *   batch end.
 * @returns A function that unsubscribes the listener.
 * @example
 * ```typescript
 * import { onDownloadProgress } from 'unplugin-offline/client'
 * const stop = onDownloadProgress(value => console.log(value))
 * ```
 */
export function onDownloadProgress(
  listener: (value: EventMap['downloadProgress']) => void,
) {
  return listen('downloadProgress', listener)
}

/**
 * @returns Estimated storage usage and quota for the entire origin, or
 *   `undefined` if unsupported.
 * @example
 * ```typescript
 * import { getStorageEstimate } from 'unplugin-offline/client'
 * console.log(await getStorageEstimate())
 * ```
 */
export async function getStorageEstimate() {
  return typeof navigator === 'undefined' ||
    !('storage' in navigator) ||
    !('estimate' in navigator.storage)
    ? undefined
    : navigator.storage.estimate()
}

/**
 * @param current - Manual service worker registration.
 * @returns A promise that resolves after scheduling idle route prefetch if the
 *   ready registration matches the current scope.
 */
export async function scheduleIdle(current: ServiceWorkerRegistration) {
  const ready = await navigator.serviceWorker.ready

  if (ready.scope === current.scope) {
    const run = () => ready.active?.postMessage('unplugin-offline:idle', [])

    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run)
    } else {
      window.setTimeout(run)
    }
  }
}
