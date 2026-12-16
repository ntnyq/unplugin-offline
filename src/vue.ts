import {
  getCurrentInstance,
  onMounted,
  onScopeDispose,
  shallowReactive,
  toRefs,
} from 'vue'
import { initialOfflineState, offlineActions, subscribeOffline } from './client'

/**
 * @returns A state ref and cache actions. The subscription ends with the Vue
 *   scope.
 * @example
 * ```typescript
 * import { useOffline } from 'unplugin-offline/vue'
 * const { isOnline, activateUpdate } = useOffline()
 * console.log(isOnline.value)
 * ```
 */
export function useOffline() {
  const state = shallowReactive({ ...initialOfflineState })
  let stop: (() => boolean) | undefined

  function start() {
    stop = subscribeOffline(next => Object.assign(state, next))
  }

  // Sync browser connectivity after hydration. A standalone effectScope can
  // subscribe immediately.
  if (getCurrentInstance()) {
    onMounted(start)
  } else {
    start()
  }

  onScopeDispose(() => stop?.())

  return {
    ...toRefs(state),
    ...offlineActions,
  }
}
