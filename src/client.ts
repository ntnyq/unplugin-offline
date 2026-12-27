import { sendCacheAction, cacheTarget } from './core/channel'
import type { CacheAction, CacheInfo } from './core/channel'
import {
  registrationState,
  stateChanged,
  publishState,
  initialOfflineState,
  type OfflineState,
} from './core/client-state'
import { scheduleIdle, getStorageEstimate, estimateBytes } from './core/events'
import { parseDuration } from './core/interval'
import * as persistence from './core/persistence'
import {
  observe,
  followRegistration,
  connectAutomatic,
} from './core/registration'
import { getAutoState, bindUpdates } from './core/updates'
import type { RegistrationOptions, UpdateSettings } from './core/updates'

export { initialOfflineState, type OfflineState }
export * from './core/persistence'

/**
 * Subscribers for the lifetime of this page.
 */
const subscribers = new Set<(state: Readonly<OfflineState>) => void>()

/**
 * Stop waiting for external registration when the last subscriber leaves.
 */
let following: AbortController | undefined

/**
 * The page tracks one registration at a time and removes old listeners when it
 * changes.
 */
let registration: ServiceWorkerRegistration | undefined

/**
 * Read-only state snapshot for the current page.
 */
let state: OfflineState = {
  ...initialOfflineState,
  isOnline: typeof window === 'undefined' ? false : window.navigator.onLine,
}

/**
 * Controller for removing listeners and timers tied to the current registration.
 */
let controller: AbortController | undefined

/**
 * One-time activation settings shared with the registration's reload listener.
 */
let updates: UpdateSettings = { checkInterval: 0 }

/**
 * @param error - Error from the last operation. Cleared on success.
 */
function refresh(error: unknown = null) {
  const next: OfflineState = {
    ...registrationState(
      registration,
      inspectedWorker === registration?.active ? snapshot : undefined,
      blocked || Boolean(releaseLock),
    ),
    isOnline: navigator.onLine,
    error,
  }

  if (stateChanged(state, next)) {
    state = Object.freeze(next)
    publishState(state, subscribers)
  }
}

/**
 * @returns The state snapshot after the most recent event.
 * @example
 * ```typescript
 * import { getOfflineState } from 'unplugin-offline/client'
 * const ready = getOfflineState().isOfflineReady
 * ```
 */
export function getOfflineState(): Readonly<OfflineState> {
  return state
}

/**
 * @param listener - Receives the current state immediately and subsequent
 *   network or registration changes.
 * @returns A function that unsubscribes the listener.
 * @example
 * ```typescript
 * import { subscribeOffline } from 'unplugin-offline/client'
 * const stop = subscribeOffline(state => console.log(state.isOnline))
 * stop()
 * ```
 */
export function subscribeOffline(
  listener: (state: Readonly<OfflineState>) => void,
) {
  listener(state)

  if (typeof window === 'undefined') {
    return () => false
  }

  if (!subscribers.size) {
    following =
      !registration && !getAutoState() && 'serviceWorker' in navigator
        ? followRegistration(current => {
            if (!registration) {
              attach(current)
            }
          }, refresh)
        : undefined
  }

  subscribers.add(listener)

  return () => {
    const removed = subscribers.delete(listener)

    if (!subscribers.size) {
      following?.abort()
    }

    return removed
  }
}

/**
 * @returns `true` if the check started. Subscribers receive the installation
 *   result.
 * @example
 * ```typescript
 * import { checkForUpdate } from 'unplugin-offline/client'
 * await checkForUpdate()
 * ```
 */
export async function checkForUpdate() {
  try {
    const current = registration ?? (await activeRegistration())

    if (!current) {
      return false
    }

    await current.update()
    refresh()

    return true
  } catch (err) {
    refresh(err)

    return false
  }
}

/**
 * @param options - `reload` overrides the registration's reload setting for
 *   this activation on this page.
 * @returns `true` if an activation request was sent to the waiting worker.
 * @example
 * ```typescript
 * import { activateUpdate } from 'unplugin-offline/client'
 * const requested = activateUpdate({ reload: false })
 * ```
 */
export function activateUpdate(options: { reload?: boolean } = {}) {
  const auto = getAutoState()

  if (!registration && auto?.registration) {
    attach(auto.registration)
  }

  const waiting = registration?.waiting

  if (!waiting) {
    return false
  }

  if (options.reload !== undefined) {
    updates.activation = { worker: waiting, reload: options.reload }
  }

  waiting.postMessage('unplugin-offline:activate', [])

  return true
}

/**
 * @param current - Registration used by this page.
 * @param settings - Manual update settings. Automatic registration keeps the
 *   script's settings.
 */
function attach(current: ServiceWorkerRegistration, settings?: UpdateSettings) {
  if (registration && registration.scope !== current.scope) {
    releaseLock?.()
    releaseLock = undefined
    blocked = false
  }

  controller?.abort()
  controller = new AbortController()
  registration = current
  const { signal } = controller

  const bound = settings ? undefined : getAutoState()?.settings

  updates = settings ?? bound ?? { checkInterval: 0 }

  if (!bound) {
    bindUpdates(current, updates, signal, refresh)
  }

  observe(current, signal, sync, {
    fail: refresh,
    block(value) {
      blocked = value
    },
  })
}

/**
 * @param url - Worker script URL, including the base path for subdirectory
 *   deployments.
 * @param options - Settings for update checks, notifications, and reloading
 *   after activation.
 * @returns The registration on success, or `undefined` outside a supported
 *   browser.
 * @example
 * ```typescript
 * import { registerOffline } from 'unplugin-offline/client'
 * await registerOffline('/docs/sw.js', { checkInterval: '30m' })
 * ```
 */
export async function registerOffline(
  url = '/sw.js',
  options: RegistrationOptions = {},
) {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return undefined
  }

  const ms = parseDuration(options.checkInterval, 'checkInterval')

  try {
    const current = await navigator.serviceWorker.register(url)

    getAutoState()?.controller.abort()
    attach(current, { ...options, checkInterval: ms })
    scheduleIdle(current).catch(refresh)

    return current
  } catch (err) {
    refresh(err)

    throw err
  }
}

export type { RequestQueueInfo } from './core/channel'
export type { CacheInfo }
export type {
  RequestExplanation,
  DownloadProgress,
  DownloadEstimate,
} from './core/channel'

/**
 * Worker that completed the most recent cache query.
 */
let inspectedWorker: ServiceWorker | undefined
/**
 * Share an in-flight query across repeated state events.
 */
let pendingWorker: ServiceWorker | undefined
/**
 * Most recent cache snapshot.
 */
let snapshot: CacheInfo | undefined
/**
 * Whether another tab blocked this activation.
 */
let blocked = false
/**
 * Prevent the same page from queuing duplicate activation requests.
 */
let retryWorker: ServiceWorker | undefined
/**
 * Callback that releases this page's shared edit lock.
 */
let releaseLock: (() => void) | undefined

/**
 * @param action - Operation to perform on the active version.
 * @param route - Route path relative to the application root.
 * @returns Cache information for the current registration.
 */
async function manage(action: CacheAction, route?: string) {
  const current = registration ?? (await activeRegistration())

  const { worker, path } = cacheTarget(current, route)
  const info = await sendCacheAction(worker, action, path)

  if (worker === registration?.active) {
    inspectedWorker = worker
    snapshot = info

    if (
      state.version !== info.version ||
      state.cacheSize !== info.cacheSize ||
      state.isOfflineReady !== info.ready
    ) {
      refresh()
    }
  }

  return info
}

/**
 * Inspect the active worker's GET policy without fetching or updating caches.
 * Requires diagnostics.requests in the active build.
 * @param url - Absolute URL or path relative to the document.
 * @param destination - Use document for navigations. Defaults to an ordinary fetch.
 * @returns Matching rule, strategy and current cache availability.
 * @example
 * ```typescript
 * import { explainRequest } from 'unplugin-offline/client'
 * console.log((await explainRequest('/app.js', 'script')).cacheKey)
 * ```
 */
export async function explainRequest(
  url: string,
  destination: RequestDestination = '',
) {
  const current = registration ?? (await activeRegistration())
  const target = new URL(url, document.baseURI)

  target.hash = ''

  return sendCacheAction(
    cacheTarget(current).worker,
    'explain',
    target.href,
    destination,
  )
}

/**
 * @returns Cache size, files, and hit count for the active version.
 * @example
 * ```typescript
 * import { getCacheInfo } from 'unplugin-offline/client'
 * console.log((await getCacheInfo()).files)
 * ```
 */
export function getCacheInfo() {
  return manage('inspect')
}

/**
 * @returns The snapshot after clearing the active version's precache and
 *   runtime cache.
 * @example
 * ```typescript
 * import { clearCache } from 'unplugin-offline/client'
 * await clearCache()
 * ```
 */
export function clearCache() {
  return manage('clear')
}

/**
 * @param route - App-relative route or snapshot path. Omit to restore the
 *   initial precache.
 * @returns Cache information after the download finishes.
 * @example
 * ```typescript
 * import { downloadOffline } from 'unplugin-offline/client'
 * await downloadOffline('settings')
 * ```
 */
export function downloadOffline(route?: string) {
  return manage('download', route)
}

/**
 * Hold a shared lock within the registration scope until edits are saved or
 * discarded.
 * @param dirty - Whether the current tab has unsaved changes.
 * @returns A promise that resolves when the shared lock is acquired or
 *   released.
 * @example
 * ```typescript
 * import { setUpdateBlocked } from 'unplugin-offline/client'
 * await setUpdateBlocked(true)
 * await setUpdateBlocked(false)
 * ```
 */
export async function setUpdateBlocked(dirty: boolean) {
  const current = registration ?? (await activeRegistration())

  if (!current || !('locks' in navigator)) {
    throw new Error('Update protection requires a registration and Web Locks')
  }

  if (!dirty) {
    releaseLock?.()
    releaseLock = undefined

    retryActivation()
  } else if (!releaseLock) {
    const scope = current.scope

    await new Promise<void>((resolve, reject) => {
      const held = new Promise<void>(unlock => {
        releaseLock = unlock
      })

      navigator.locks
        .request(`unplugin-offline:${scope}`, { mode: 'shared' }, () => {
          resolve()

          return held
        })
        .catch((err: unknown) => {
          releaseLock = undefined
          reject(err instanceof Error ? err : new Error(String(err)))
        })
    })
  }

  refresh()
}

/**
 * @returns Pending count after expired writes are removed.
 * @example
 * ```typescript
 * import { getRequestQueue } from 'unplugin-offline/client'
 * await getRequestQueue()
 * ```
 */
export async function getRequestQueue() {
  const { worker } = cacheTarget(registration ?? (await activeRegistration()))

  return sendCacheAction(worker, 'queue-inspect')
}

/**
 * @returns Replay counts and the first failure in submission order.
 * @example
 * ```typescript
 * import { flushRequestQueue } from 'unplugin-offline/client'
 * await flushRequestQueue()
 * ```
 */
export async function flushRequestQueue() {
  const { worker } = cacheTarget(registration ?? (await activeRegistration()))

  return sendCacheAction(worker, 'queue-flush')
}

/**
 * @returns Empty snapshot after discarding all pending requests.
 * @example
 * ```typescript
 * import { clearRequestQueue } from 'unplugin-offline/client'
 * await clearRequestQueue()
 * ```
 */
export async function clearRequestQueue() {
  const { worker } = cacheTarget(registration ?? (await activeRegistration()))

  return sendCacheAction(worker, 'queue-clear')
}

/**
 * Client actions shared across framework integrations.
 */
export const offlineActions = {
  ...persistence,
  getRequestQueue,
  flushRequestQueue,
  clearRequestQueue,
  activateUpdate,
  checkForUpdate,
  clearCache,
  downloadOffline,
  downloadRoute,
  estimateDownload,
  explainRequest,
  removeRoute,
  pauseDownload,
  resumeDownload,
  cancelDownload,
  getDownloadProgress,
  getStorageEstimate,
  getCacheEntries,
  getCacheInfo,
  setUpdateBlocked,
  /**
   * Compatibility alias for `activateUpdate`.
   */
  update: activateUpdate,
  /**
   * Compatibility alias for `checkForUpdate`.
   */
  checkUpdate: checkForUpdate,
  /**
   * Compatibility alias for `getStorageEstimate`.
   */
  getCacheEstimate: getStorageEstimate,
}

/**
 * Refresh the cache snapshot on controller changes and merge duplicate
 * activation notifications.
 */
function sync() {
  retryActivation()
  refresh()
  const worker = registration?.active

  if (
    worker?.state === 'activated' &&
    worker !== inspectedWorker &&
    worker !== pendingWorker
  ) {
    pendingWorker = worker
    getCacheInfo()
      .catch(refresh)
      .finally(() => {
        pendingWorker = undefined
      })
  }
}

/**
 * @returns The registration created by the injected script, even without a
 *   state subscription.
 */
async function activeRegistration() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return undefined
  }

  const current = await (getAutoState()?.pending ??
    navigator.serviceWorker.getRegistration())

  if (
    current &&
    !registration &&
    (current.active || current === getAutoState()?.registration)
  ) {
    attach(current)
  }

  return registration
}

export {
  onCacheError,
  onQuotaExceeded,
  onCacheHit,
  onCacheMiss,
  onDownloadProgress,
} from './core/events'

/**
 * @param key - State field to watch.
 * @param listener - Runs if the field is initially true and whenever it becomes
 *   true.
 * @returns A function that unsubscribes the listener.
 */
function onState(
  key: 'isOfflineReady' | 'isUpdateAvailable' | 'isUpdateBlocked',
  listener: (state: Readonly<OfflineState>) => void,
) {
  let previous = false

  return subscribeOffline(current => {
    const notify = current[key] && !previous

    previous = current[key]

    if (notify) {
      listener(current)
    }
  })
}

/**
 * @param listener - Runs when all initial precache entries are ready.
 * @returns A function that unsubscribes the listener.
 * @example
 * ```typescript
 * import { onOfflineReady } from 'unplugin-offline/client'
 * const stop = onOfflineReady(state => console.log(state.version))
 * ```
 */
export function onOfflineReady(
  listener: (state: Readonly<OfflineState>) => void,
) {
  return onState('isOfflineReady', listener)
}
/**
 * @param listener - Runs when an update is waiting for activation.
 * @returns A function that unsubscribes the listener.
 * @example
 * ```typescript
 * import { onUpdateAvailable } from 'unplugin-offline/client'
 * const stop = onUpdateAvailable(state => console.log(state.version))
 * ```
 */
export function onUpdateAvailable(
  listener: (state: Readonly<OfflineState>) => void,
) {
  return onState('isUpdateAvailable', listener)
}
/**
 * @param listener - Runs when an edit lock blocks activation.
 * @returns A function that unsubscribes the listener.
 * @example
 * ```typescript
 * import { onUpdateBlocked } from 'unplugin-offline/client'
 * const stop = onUpdateBlocked(state => console.log(state.version))
 * ```
 */
export function onUpdateBlocked(
  listener: (state: Readonly<OfflineState>) => void,
) {
  return onState('isUpdateBlocked', listener)
}
/**
 * @param route - Route path relative to the application root.
 * @returns The cache snapshot after downloading the route.
 * @example
 * ```typescript
 * import { downloadRoute } from 'unplugin-offline/client'
 * await downloadRoute('settings')
 * ```
 */
export function downloadRoute(route: string) {
  return downloadOffline(route)
}
/**
 * @param route - Route path relative to the application root.
 * @returns The cache snapshot after removing files used only by this route.
 * @example
 * ```typescript
 * import { removeRoute } from 'unplugin-offline/client'
 * await removeRoute('settings')
 * ```
 */
export function removeRoute(route: string) {
  return manage('remove', route)
}
/**
 * @returns The cache snapshot after pausing the current batch.
 * @example
 * ```typescript
 * import { pauseDownload } from 'unplugin-offline/client'
 * await pauseDownload()
 * ```
 */
export function pauseDownload() {
  return manage('pause')
}
/**
 * @param route - App-relative route. Omit to use the worker's last recorded
 *   batch.
 * @returns The cache snapshot after resuming the download and reusing completed
 *   files.
 * @example
 * ```typescript
 * import { resumeDownload } from 'unplugin-offline/client'
 * await resumeDownload('settings')
 * ```
 */
export function resumeDownload(route?: string) {
  return manage('resume', route)
}
/**
 * @returns The cache snapshot after canceling the batch and retaining verified
 *   files.
 * @example
 * ```typescript
 * import { cancelDownload } from 'unplugin-offline/client'
 * await cancelDownload()
 * ```
 */
export function cancelDownload() {
  return manage('cancel')
}
/**
 * @returns Cached files and their sizes in bytes for the current version.
 * @example
 * ```typescript
 * import { getCacheEntries } from 'unplugin-offline/client'
 * console.log(await getCacheEntries())
 * ```
 */
export async function getCacheEntries() {
  return (await getCacheInfo()).files
}
/**
 * @returns Progress for the current or last batch, which may be unavailable
 *   after a worker restart.
 * @example
 * ```typescript
 * import { getDownloadProgress } from 'unplugin-offline/client'
 * console.log(await getDownloadProgress())
 * ```
 */
export async function getDownloadProgress() {
  const current = registration ?? (await activeRegistration())

  return (await sendCacheAction(cacheTarget(current).worker, 'progress'))
    .progress
}

/**
 * @param route - Route to estimate. Omit for the initial precache.
 * @returns File counts, original bytes and optional free origin quota.
 * @example
 * ```typescript
 * import { estimateDownload } from 'unplugin-offline/client'
 * const { downloadSize } = await estimateDownload('settings')
 * console.log(downloadSize)
 * ```
 */
export async function estimateDownload(route?: string) {
  return estimateBytes(registration ?? (await activeRegistration()), route)
}

export { getStorageEstimate, getStorageEstimate as getCacheEstimate }

/**
 * @returns The result of unregistering the worker. Files stay cached and
 *   controlled pages switch on navigation.
 * @example
 * ```typescript
 * import { unregisterOffline } from 'unplugin-offline/client'
 * await unregisterOffline()
 * ```
 */
export async function unregisterOffline() {
  const current = registration ?? (await activeRegistration())

  if (!current || !(await current.unregister())) {
    return false
  }

  controller?.abort()
  releaseLock?.()
  releaseLock = undefined
  getAutoState()?.controller.abort()
  Reflect.deleteProperty(window, 'unpluginOffline')
  registration = undefined
  inspectedWorker = undefined
  snapshot = undefined
  retryWorker = undefined
  blocked = false
  refresh()

  return true
}

/**
 * @returns The result of unregistering after clearing the app's caches, or
 *   `false` if no registration exists.
 * @example
 * ```typescript
 * import { resetOffline } from 'unplugin-offline/client'
 * await resetOffline()
 * ```
 */
export async function resetOffline() {
  if (!(registration ?? (await activeRegistration()))?.active) {
    return false
  }

  await clearCache()

  return unregisterOffline()
}

/**
 * Retry activation after installation if an edit lock blocked the request.
 */
function retryActivation() {
  const waiting = registration?.waiting

  // If automatic updates encounter a lock during installation, queue activation
  // once the worker is waiting so the install event can finish.
  if (blocked && waiting?.state === 'installed' && retryWorker !== waiting) {
    retryWorker = waiting
    waiting.postMessage('unplugin-offline:activate', [])
  }

  if (!waiting && !registration?.installing) {
    retryWorker = undefined
    blocked = false
  }
}

if (typeof window !== 'undefined') {
  // Track connectivity independently of registration and subscriptions. Keep
  // the last installation error while offline.
  const network = () => refresh(state.error)

  window.addEventListener('online', network)
  window.addEventListener('offline', network)

  if ('serviceWorker' in navigator) {
    connectAutomatic(() => registration, attach, refresh)
  }
}
