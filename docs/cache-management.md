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
