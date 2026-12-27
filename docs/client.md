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

## Request queue

Pass `requestQueue` to the plugin or generator. With the default scope `/`, the following example queues anonymous feedback when the network fails. Generate one key per operation and reuse it across retries. The server must deduplicate by key because it may have committed the write before the connection failed.

```js
const options = {
  requestQueue: {
    paths: ['api/feedback'],
    methods: ['POST'],
    maxEntries: 50,
    maxBodySize: '256KB',
    maxAge: '1d',
  },
}
```

```js
const key = crypto.randomUUID()
const response = await fetch('/api/feedback', {
  method: 'POST',
  credentials: 'omit',
  headers: { 'Idempotency-Key': key, 'Content-Type': 'application/json' },
  body: JSON.stringify({ rating: 5 }),
})
```

- `paths` contains exact, unencoded paths relative to the registration scope. Queries and wildcards are excluded. `methods` defaults to `['POST']` and also supports PUT, PATCH and DELETE. The other settings above show the defaults.
- Only a transport failure on a request with `credentials: 'omit'`, a nonempty `Idempotency-Key` and no Authorization header can enqueue a write. HTTP errors pass through. The worker retains the URL, method, body, content type, key and enqueue time in IndexedDB. Keep sensitive data out of the body and key. Other headers are discarded on replay.
- A local 202 with `{ queued: true, key }` confirms storage. Identical pending writes share one entry. Conflicting keys return 409, oversized bodies 413 and a full queue 507. The scope and `cacheName` identify the queue across releases. Queue operations remove expired entries.
- The injected registration retries on online startup and reconnect. The worker requests Background Sync where available. With manual registration, call `flushRequestQueue()` on reconnect. Replays run in insertion order. Each 2xx removes one entry. The first failure stops the batch and preserves the remaining entries.
- With the queue enabled, `getRequestQueue()`, `flushRequestQueue()` and `clearRequestQueue()` return `{ pending, sent, failedStatus }`. The status is undefined on success, an HTTP code on rejection or 0 for a transport failure or a changed policy. Clearing discards all pending writes. Call it before unregistering if you want to remove stored data.
