# Cache management and updates across tabs

**English** · [简体中文](./cache-management.zh-CN.md) · [Documentation](./README.md)

```ts
import {
  activateUpdate,
  clearCache,
  downloadOffline,
  getCacheInfo,
  registerOffline,
  setUpdateBlocked,
} from 'unplugin-offline/client'

await registerOffline('/docs/sw.js')
await navigator.serviceWorker.ready
const { files, cacheSize, routes, hits, version } = await getCacheInfo()
await downloadOffline('settings')

// Block activation when the form first changes.
await setUpdateBlocked(true)
// Release the lock once the user saves or discards the changes.
await setUpdateBlocked(false)

// In prompt mode, request activation after the user confirms.
activateUpdate()

// Run when the user clears the cache. Restoring the precache requires a connection.
async function resetCache() {
  await clearCache()
  await downloadOffline()
}
```

`getCacheInfo()` returns the active version’s files, byte count, routes, version identifier, and cache hits since the worker last started. `clearCache()` removes the active app version’s precache, on-demand downloads, runtime cache, and associated historical caches. It preserves the registration and other apps’ caches. After clearing, `isOfflineReady` becomes `false`.

`update.syncTabs` is on by default. In browsers with Web Locks, an editing lock in any tab delays both automatic and manual activation. Tabs use registration events to synchronize waiting and activation state. When a lock blocks activation, `isUpdateBlocked` becomes `true`. Pending activation resumes automatically when the last editing lock is released.

In browsers without Web Locks, `setUpdateBlocked` returns a rejected promise. Use the default prompt strategy in those browsers. By default, the application decides when to reload.

## Estimating downloads

```ts
import { estimateDownload } from 'unplugin-offline/client'

const estimate = await estimateDownload('guide')
const { downloadSize, availableStorage, missingFiles } = estimate
console.log(missingFiles, downloadSize, availableStorage)
```

Call `estimateDownload()` without a route to estimate restoring the initial precache. A route includes its full dependency group. An active worker with download management is required. The `minimal` preset omits management when no routes are defined. Unknown routes reject the promise.

The returned `DownloadEstimate` includes `totalFiles`, `missingFiles`, `totalSize`, `reusedSize`, and `downloadSize`. Optional `availableStorage` is the browser’s estimated origin quota minus usage. All sizes are in bytes. If the storage API fails or takes longer than one second, the result omits `availableStorage`.

The estimate reads current precache keys, including shared files, without network requests. Sizes refer to decoded bodies. Additional URLs without declared sizes contribute zero bytes when missing and their measured size when cached. Actual downloads verify cached contents and fetch corrupt files again.

## Download retries

```ts
import Offline from 'unplugin-offline/vite'

const plugin = Offline({
  precache: {
    retry: {
      attempts: 3,
      delay: '1s',
      backoff: 'exponential',
      maxDelay: '30s',
    },
  },
})
```

Downloads make one request by default. Set `retry: {}` to use the defaults above. `attempts` counts all requests per file, including the first. Exponential backoff waits one second, then two seconds, doubling up to `maxDelay`. Use `backoff: 'fixed'` for a constant interval. Durations accept milliseconds or strings ending in `s`, `m`, or `h`. Set `maxDelay` at least as high as `delay`.

Installation, upgrade migration, manual downloads, and background prefetch retry network failures, HTTP 429, and 5xx responses. The worker honors `Retry-After` in seconds or as an HTTP date. A wait above the maximum ends the download. Redirects, other HTTP errors, integrity mismatches, and cache write failures skip download retries. Pausing or cancelling interrupts the wait. Progress counts each successful file once. Failed installations leave the previous version active.

## Download controls and events

```ts
import {
  downloadRoute,
  getDownloadProgress,
  onDownloadProgress,
  pauseDownload,
  removeRoute,
  resumeDownload,
} from 'unplugin-offline/client'

const stop = onDownloadProgress(({ route, status, completed, total }) => {
  console.log(route, status, completed, total)
})
const task = downloadRoute('guide')
// Pause the current batch when the user clicks the pause button.
document
  .querySelector('#pause')
  ?.addEventListener('click', () => pauseDownload())
await task
if ((await getDownloadProgress())?.status === 'paused') {
  await resumeDownload('guide')
}
stop()
// Run when the user removes the downloaded chapter.
await removeRoute('guide')
```

- Downloads run in queued batches. Each download resolves with the progress of its own batch. `getDownloadProgress()` returns progress for the current or most recent batch. `pauseDownload()` and `cancelDownload()` stop the active batch and keep completed files. The original promise resolves with a snapshot whose `progress` has status `paused` or `cancelled`. Resuming verifies and reuses existing files individually. After the worker restarts, pass the route explicitly to `resumeDownload(route)`.
- Each download or resume request receives a heartbeat every 30 seconds, including while queued. After 120 seconds without a reply, the client rejects with `error.name === 'TimeoutError'`. The worker may still be downloading. Check `getDownloadProgress()` before retrying.
- `removeRoute(route)` keeps the initial precache and files that other fully downloaded routes need. `getCacheEntries()` lists files in the current version. `getStorageEstimate()` returns the browser’s estimated storage usage and quota for the entire origin in bytes. The client also exports the original name, `getCacheEstimate()`, as an alias.
- `unregisterOffline()` removes the registration and keeps the cache. `resetOffline()` clears the cache before unregistering. Opening a page with automatic registration installs the worker again.
- `onOfflineReady`, `onUpdateAvailable`, and `onUpdateBlocked` notify subscribers when the corresponding state becomes true. `onCacheHit` and `onCacheMiss` provide the request URL. `onCacheError` and `onQuotaExceeded` provide error details. Every subscription returns an unsubscribe function.

---

[Registration and updates](./client.md) · [Routes and runtime caching](./caching.md)

## Persistent storage

Use `isStoragePersisted()` to check the current origin. Call `requestPersistentStorage()` from a user action such as saving content for offline use. The client never requests permission automatically.

```js
import {
  isStoragePersisted,
  requestPersistentStorage,
} from 'unplugin-offline/client'

const persisted = await isStoragePersisted()
if (persisted === false) {
  document
    .querySelector('#keep-offline')
    ?.addEventListener('click', async () => {
      const granted = await requestPersistentStorage()
      console.log(granted)
    })
}
```

Both methods return a promise. A boolean reports the current state or the browser's decision. Unsupported APIs and server rendering return `undefined`. Browser errors reject the promise. Vue and React expose both methods through `useOffline()`.

Persistence applies to the entire origin, including Cache Storage and IndexedDB. It reduces the risk of eviction under storage pressure. Quota limits, explicit cache cleanup and user-initiated deletion still apply.
