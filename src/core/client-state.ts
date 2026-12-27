import type { CacheInfo } from './channel'

/**
 * Network, installation, and update status for the current page.
 */
export interface OfflineState {
  /**
   * Network connectivity as reported by the browser.
   */
  isOnline: boolean
  /**
   * Whether the current version is active and all initial assets are cached.
   */
  isOfflineReady: boolean
  /**
   * Whether a new version is installed and waiting for activation.
   */
  isUpdateAvailable: boolean
  /**
   * Error from registration, installation, or an update check.
   */
  error: unknown
  /**
   * Whether the browser is installing or activating a new version.
   */
  isUpdating: boolean
  /**
   * Whether this page has unsaved changes or another page blocked the last
   * activation request.
   */
  isUpdateBlocked: boolean
  /**
   * Cache size in bytes as of the last query.
   */
  cacheSize: number
  /**
   * Digest of the active version. Empty until the first query completes.
   */
  version: string
}

/**
 * Initial snapshot shared by server rendering and browser hydration.
 */
export const initialOfflineState: Readonly<OfflineState> = Object.freeze({
  isOnline: false,
  isOfflineReady: false,
  isUpdateAvailable: false,
  error: null,
  isUpdating: false,
  isUpdateBlocked: false,
  cacheSize: 0,
  version: '',
})

/**
 * @param current - Current registration.
 * @param info - Cache snapshot for the current active worker.
 * @param protectedEdits - Whether activation is blocked by unsaved edits.
 * @returns Cache, installation and update state for the registration.
 */
export function registrationState(
  current: ServiceWorkerRegistration | undefined,
  info: CacheInfo | undefined,
  protectedEdits: boolean,
) {
  return {
    ...cacheState(current?.active, info),
    isUpdating:
      Boolean(current?.installing) || current?.active?.state === 'activating',
    isUpdateBlocked: protectedEdits,
    isUpdateAvailable:
      current?.waiting?.state === 'installed' && Boolean(current.active),
  }
}

/**
 * @param active - Active worker after this state change.
 * @param info - Cache snapshot for that worker.
 * @returns Cache state for the current version.
 */
function cacheState(
  active: ServiceWorker | null | undefined,
  info: CacheInfo | undefined,
) {
  return {
    version: info?.version ?? '',
    cacheSize: info?.cacheSize ?? 0,
    isOfflineReady: active?.state === 'activated' && info?.ready === true,
  }
}

/**
 * @param state - Last published snapshot.
 * @param next - Candidate snapshot.
 * @returns Whether any observable field changed.
 */
export function stateChanged(
  state: Readonly<OfflineState>,
  next: OfflineState,
) {
  return Object.entries(next).some(
    ([key, value]) => !Object.is(Reflect.get(state, key), value),
  )
}

/**
 * @param state - Newly committed snapshot.
 * @param subscribers - Active page subscriptions.
 */
export function publishState(
  state: Readonly<OfflineState>,
  subscribers: Set<(state: Readonly<OfflineState>) => void>,
) {
  window.dispatchEvent(
    new CustomEvent('offline:statechange', { detail: state }),
  )

  for (const listener of subscribers) {
    listener(state)
  }
}
