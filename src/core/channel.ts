import { manifestPath } from './path'

/**
 * Maximum wait in milliseconds for a download or resume operation.
 */
const DOWNLOAD_TIMEOUT_MS = 120_000

/**
 * Maximum wait in milliseconds for other cache operations.
 */
const REQUEST_TIMEOUT_MS = 10_000

/**
 * Cache snapshot for the active version. Sizes exclude internal indexes.
 */
export interface CacheInfo {
  /**
   * Active version identifier.
   */
  version: string
  /**
   * Cache hits since the current worker started.
   */
  hits: number
  /**
   * Absolute resource URLs and response body sizes in bytes.
   */
  files: { url: string; size: number }[]
  /**
   * Total size of all resource bodies in bytes.
   */
  cacheSize: number
  /**
   * Whether all initial precache entries are present.
   */
  ready: boolean
  /**
   * Downloadable route paths including the deployment prefix.
   */
  routes: string[]
  /**
   * Progress of the current or most recent manual or background download.
   */
  progress?: DownloadProgress | undefined
}

/**
 * @param worker - Active worker for the current registration.
 * @param action - Cache query, cleanup, or download operation.
 * @param route - Route path including the deployment prefix.
 * @returns Batch progress for a progress query, or a full cache snapshot for
 *   other actions.
 */
export function sendCacheAction(
  worker: ServiceWorker,
  action: 'progress',
): Promise<Pick<CacheInfo, 'progress'>>
export function sendCacheAction(
  worker: ServiceWorker,
  action: CacheAction,
  route?: string,
): Promise<CacheInfo>
export function sendCacheAction(
  worker: ServiceWorker,
  action: CacheAction | 'progress',
  route?: string,
) {
  return new Promise<CacheInfo | Pick<CacheInfo, 'progress'>>(
    (resolve, reject) => {
      const { port1, port2 } = new MessageChannel()
      // Allow extra time for route downloads on slow connections while bounding
      // the wait for an unresponsive worker.
      const timer = setTimeout(
        () => {
          port1.close()
          reject(new Error('Offline worker timed out'))
        },
        action === 'download' || action === 'resume'
          ? DOWNLOAD_TIMEOUT_MS
          : REQUEST_TIMEOUT_MS,
      )

      port1.addEventListener(
        'message',
        (
          event: MessageEvent<
            CacheInfo | Pick<CacheInfo, 'progress'> | { error: string }
          >,
        ) => {
          clearTimeout(timer)
          port1.close()

          if ('error' in event.data) {
            reject(new Error(event.data.error))
          } else {
            resolve(event.data)
          }
        },
      )
      port1.start()
      worker.postMessage({ type: 'unplugin-offline:cache', action, route }, [
        port2,
      ])
    },
  )
}

/**
 * Cache operations supported by the service worker.
 */
export type CacheAction =
  | 'inspect'
  | 'clear'
  | 'download'
  | 'remove'
  | 'pause'
  | 'resume'
  | 'cancel'

/**
 * Batch progress. Completed files include verified files reused from the cache.
 */
export interface DownloadProgress {
  /**
   * Target route. Omitted for the initial precache.
   */
  route?: string | undefined
  /**
   * Current phase of the download.
   */
  status: 'downloading' | 'paused' | 'cancelled' | 'completed' | 'failed'
  /**
   * Number of files verified and cached.
   */
  completed: number
  /**
   * Number of files in the batch manifest.
   */
  total: number
  /**
   * Original size of completed files in bytes.
   */
  bytes: number
  /**
   * Total original size of all files in the batch in bytes.
   */
  totalBytes: number
}

/**
 * @param route - Relative path from the config or prefixed path from a cache
 *   snapshot.
 * @param scope - Absolute scope URL of the current registration.
 * @returns The manifest route path, preserving the trailing slash at the root.
 */
export function routePath(route: string, scope: string) {
  const base = new URL(scope).pathname
  const relative = route.startsWith(base)
    ? route.slice(base.length)
    : route.replace(/^\//, '')

  return manifestPath(
    new URL(relative.replace(/\/$/, ''), scope).pathname,
    base,
  )
}
