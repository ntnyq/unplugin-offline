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
