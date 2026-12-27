# Registration and updates

**English** · [简体中文](./client.zh-CN.md) · [Documentation](./README.md)

Once the client loads, automatic and manual registration share a state snapshot. You can read `getOfflineState()` or call `checkForUpdate()` before subscribing. The initial cache query runs asynchronously and updates `isOfflineReady`, `version`, and `cacheSize` when it completes. Whenever a field changes, the client dispatches `offline:statechange` on `window`. The event’s `detail` contains the new read-only snapshot.

```js
import { activateUpdate, getOfflineState } from 'unplugin-offline/client'

window.addEventListener('offline:statechange', event => {
  console.log(event.detail.version, event.detail.isOfflineReady)
})

if (getOfflineState().isUpdateAvailable) {
  activateUpdate({ reload: false })
}
```

`activateUpdate()` returns a boolean synchronously indicating whether it sent an activation request to a waiting worker. Pass `{ reload: true }` or `{ reload: false }` to override reload behavior for this activation in the current page. Otherwise, `reloadOnActivate` applies. Other tabs follow their own settings.

```ts
import Offline from 'unplugin-offline/vite'

const plugin = Offline({
  update: {
    strategy: 'prompt',
    checkOnStart: true,
    checkOnReconnect: true,
    checkInterval: '30m',
    reloadOnActivate: false,
    eventName: 'offline:update',
  },
})
```

`checkOnStart` checks once after registration succeeds. `checkOnReconnect` checks when the browser fires `online`. `reloadOnActivate` reloads a controlled page once when a new version takes control. It skips the first installation. All three options default to `false`. If you set `eventName`, the client dispatches a `CustomEvent` with that name on `window` when a new version is waiting. Its `detail` contains `registration` and `worker`.

See [explainRequest](./debugging.md#inspect-a-request) to inspect the active worker’s cache policy.

## Manual registration

Set `Offline({ injectRegister: false })` and register the worker in the browser entry point. Use milliseconds or strings such as `30s`, `30m`, or `1h` for the update interval. Pass check, event, and reload options as the second argument to `registerOffline`. The build configuration still controls `strategy` and `syncTabs`.

```ts
import {
  activateUpdate,
  checkForUpdate,
  getOfflineState,
  registerOffline,
  subscribeOffline,
} from 'unplugin-offline/client'

const stop = subscribeOffline(state => {
  console.log(
    state.isOnline,
    state.isOfflineReady,
    state.isUpdateAvailable,
    state.error,
  )
})

await registerOffline('/docs/sw.js', { checkInterval: '30m' })
await checkForUpdate()

// Call after confirmation. Wait for controllerchange before reloading if needed.
function applyUpdate() {
  if (getOfflineState().isUpdateAvailable) {
    activateUpdate()
  }
}

// Call stop() when the component unmounts.
```

## Vue and React

Install Vue 3.3+ or React 18+ for your application. With automatic HTML registration, the client observes registration and installation. If the first installation fails, `error` exposes the exception and `isOnline` continues to track the browser’s network status. If you disable injection, call `registerOffline` in your application entry point.

```ts
// Inside a Vue component’s setup function
import { useOffline } from 'unplugin-offline/vue'
const { isOnline, isOfflineReady, isUpdateAvailable, activateUpdate } =
  useOffline()
```

```tsx
import { useOffline } from 'unplugin-offline/react'

export function Update() {
  const { isUpdateAvailable, activateUpdate } = useOffline()
  return (
    isUpdateAvailable && (
      <button onClick={() => activateUpdate()}>Apply update</button>
    )
  )
}
```

Vue exposes state as refs. React returns the current snapshot. Both integrations expose `version`, `cacheSize`, `isUpdating`, and `error`, along with `checkForUpdate`, `activateUpdate`, `getStorageEstimate`, `getCacheInfo`, `downloadOffline`, `clearCache`, and `setUpdateBlocked`.

For compatibility, `useOffline()` and `offlineActions` retain `checkUpdate`, `update`, and `getCacheEstimate` as aliases for `checkForUpdate`, `activateUpdate`, and `getStorageEstimate`, respectively.

---

[Cache management and updates across tabs](./cache-management.md) · [Service worker extensions and debugging](./debugging.md)
