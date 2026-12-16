import { useSyncExternalStore } from 'react'
import {
  getOfflineState,
  initialOfflineState,
  offlineActions,
  subscribeOffline,
} from './client'

/**
 * @returns Current offline state and cache actions for React components.
 * @example
 * ```typescript
 * import { useOffline } from 'unplugin-offline/react'
 * function Status() {
 *   const { isOnline } = useOffline()
 *   return isOnline ? 'Online' : 'Offline'
 * }
 * ```
 */
export function useOffline() {
  const state = useSyncExternalStore(
    subscribeOffline,
    getOfflineState,
    () => initialOfflineState,
  )

  return {
    ...state,
    ...offlineActions,
  }
}
