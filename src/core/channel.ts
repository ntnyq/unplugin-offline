import type { CacheStrategy } from '../types'
import { manifestPath } from './path'

/**
 * Maximum silence in milliseconds on a download or resume port.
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
 * Snapshot of a route or the initial manifest before a download.
 */
export interface DownloadEstimate {
  /**
   * Original bytes in the selected manifest.
   */
  totalSize: number
  /**
   * Bytes missing from this version's precache.
   */
  downloadSize: number
  /**
   * Bytes already cached, including shared files.
   */
  reusedSize: number
  /**
   * Number of distinct files in the group.
   */
  totalFiles: number
  /**
   * Files absent from this version's precache.
   */
  missingFiles: number
  /**
   * Estimated free origin quota in bytes, when available.
   */
  availableStorage?: number
}

/**
 * Successful responses to worker cache commands.
 */
type CacheResult =
  | RequestQueueInfo
  | RequestExplanation
  | DownloadEstimate
  | CacheInfo
  | Pick<CacheInfo, 'progress'>

/**
 * @param worker - Active worker for the current registration.
 * @param action - Cache, download or request queue operation.
 * @param route - Route path or absolute URL for inspection.
 * @param destination - Browser request type for inspection.
 * @returns Request explanation, estimate, progress, cache or queue snapshot.
 */
export function sendCacheAction(
  worker: ServiceWorker,
  action: QueueAction,
): Promise<RequestQueueInfo>
export function sendCacheAction(
  worker: ServiceWorker,
  action: 'explain',
  route: string,
  destination: RequestDestination,
): Promise<RequestExplanation>
export function sendCacheAction(
  worker: ServiceWorker,
  action: 'estimate',
  route?: string,
): Promise<DownloadEstimate>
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
  action: QueueAction | CacheAction | 'progress' | 'estimate' | 'explain',
  route?: string,
  destination?: RequestDestination,
) {
  return new Promise<CacheResult>((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    const heartbeat = action === 'download' || action === 'resume'
    const queue = action.startsWith('queue-')
    const timeout = heartbeat ? DOWNLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS
    const onTimeout = () => {
      port1.close()
      const error = new Error('Offline worker timed out')

      error.name = 'TimeoutError'
      reject(error)
    }
    let timer = setTimeout(onTimeout, timeout)

    port1.addEventListener(
      'message',
      (
        event: MessageEvent<
          CacheResult | { error: string } | { heartbeat: true }
        >,
      ) => {
        if ('heartbeat' in event.data) {
          if (heartbeat || queue) {
            clearTimeout(timer)
            timer = setTimeout(onTimeout, DOWNLOAD_TIMEOUT_MS)
          }

          return
        }

        clearTimeout(timer)
        port1.close()

        if ('error' in event.data) {
          reject(new Error(event.data.error))
        } else if (action === 'explain' && !('reason' in event.data)) {
          reject(new Error('Enable diagnostics.requests in the active worker'))
        } else {
          resolve(event.data)
        }
      },
    )
    port1.start()
    worker.postMessage(
      {
        type: queue ? 'unplugin-offline:queue' : 'unplugin-offline:cache',
        action: queue ? action.slice(6) : action,
        route,
        heartbeat,
        ...(action === 'explain' ? { destination } : {}),
      },
      [port2],
    )
  })
}

/**
 * Keep the request port active while a batch waits in the queue or fetches a
 * single slow file. Only clients that opt in understand intermediate replies.
 * @param request - Cache command with optional heartbeat support.
 * @param port - Reply port dedicated to this request.
 * @param task - Cache operation including the final inspection.
 * @returns The original result or failure after stopping the heartbeat.
 */
export function withDownloadHeartbeat(
  request: { action: unknown },
  port: MessagePort,
  task: Promise<CacheInfo>,
) {
  if (
    (request.action !== 'download' && request.action !== 'resume') ||
    !('heartbeat' in request) ||
    request.heartbeat !== true
  ) {
    return task
  }

  // Send four heartbeats per timeout window to tolerate delayed delivery.
  const timer = setInterval(
    () => port.postMessage({ heartbeat: true }),
    DOWNLOAD_TIMEOUT_MS / 4,
  )

  return task.finally(() => clearInterval(timer))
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

/**
 * @param current - Registration resolved for the current page.
 * @param route - Optional route relative to the registration scope.
 * @returns Active worker and normalized path for cache commands.
 */
export function cacheTarget(
  current: ServiceWorkerRegistration | undefined,
  route?: string,
) {
  if (!current?.active) {
    throw new Error('No active offline worker')
  }

  return {
    worker: current.active,
    path: route === undefined ? undefined : routePath(route, current.scope),
  }
}

/**
 * Current-version lookup for a simulated GET, without a network request.
 */
export interface RequestExplanation {
  /**
   * Absolute request URL without a fragment.
   */
  url: string
  /**
   * First matching rule, zero-based, or null for the default policy.
   */
  ruleIndex: number | null
  /**
   * Effective strategy, or null when the worker bypasses the request.
   */
  strategy: CacheStrategy | null
  /**
   * Selected cache, or null when reads are disabled.
   */
  cache: 'precache' | 'runtime' | null
  /**
   * Absolute lookup key, including any query retained by the policy.
   */
  cacheKey: string | null
  /**
   * Whether a matching response is available now.
   */
  hit: boolean
  /**
   * Outcome of the scope, strategy and cache checks.
   */
  reason:
    | 'outside-scope'
    | 'worker-script'
    | 'navigation-excluded'
    | 'unmanaged'
    | 'network-only'
    | 'cache-hit'
    | 'cache-miss'
    | 'no-cache'
}

/**
 * Operations on anonymous writes stored separately from Cache Storage.
 */
export type QueueAction = 'queue-inspect' | 'queue-clear' | 'queue-flush'

/**
 * Queue snapshot after a command completes.
 */
export interface RequestQueueInfo {
  /**
   * Number of requests still waiting.
   */
  pending: number
  /**
   * Requests acknowledged during this command.
   */
  sent: number
  /**
   * First failed HTTP status, zero for policy or network failures.
   */
  failedStatus: number | undefined
}
