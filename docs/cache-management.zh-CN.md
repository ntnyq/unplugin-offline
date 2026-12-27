# 缓存管理和多标签页更新

[English](./cache-management.md) · **简体中文** · [文档目录](./README.zh-CN.md)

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

// 由应用在表单首次修改时标记，在保存或放弃编辑时解除。
await setUpdateBlocked(true)
// 保存成功后
await setUpdateBlocked(false)

// 手动更新模式下，在用户确认后请求激活。
activateUpdate()

// 在用户选择清除缓存后执行。恢复首次安装清单需要联网。
async function resetCache() {
  await clearCache()
  await downloadOffline()
}
```

`getCacheInfo()` 返回当前活动版本的资源列表、字节数、路由、版本和工作线程本次启动以来的命中次数。`clearCache()` 清除当前应用活动版本的预缓存、按需下载、运行时缓存及关联历史缓存，保留注册及其他应用的缓存。清空后 `isOfflineReady` 变为 `false`。

`update.syncTabs` 默认开启。支持 Web Locks 的浏览器中，任一标签页持有编辑锁时，自动激活和手动激活都会延后。各页面通过注册事件同步等待和激活状态。激活被阻止后，`isUpdateBlocked` 为 `true`。最后一个编辑锁释放后，已请求的激活自动继续。没有 Web Locks 时，`setUpdateBlocked` 返回拒绝的 Promise，建议使用默认的手动更新策略。默认由应用决定何时刷新页面。

## 下载容量预估

```ts
import { estimateDownload } from 'unplugin-offline/client'

const estimate = await estimateDownload('guide')
const { downloadSize, availableStorage, missingFiles } = estimate
console.log(missingFiles, downloadSize, availableStorage)
```

省略路由时，`estimateDownload()` 预估恢复初始预缓存所需的下载量。传入路由时，结果包含该组的完整依赖。需要活动的工作线程和下载管理功能。未配置路由的 `minimal` 预设会移除下载管理。未知路由会使 Promise 拒绝。

返回的 `DownloadEstimate` 包含总文件数 `totalFiles`、缺失文件数 `missingFiles`、总字节数 `totalSize`、可复用字节数 `reusedSize` 和预计下载字节数 `downloadSize`。可选的 `availableStorage` 为浏览器估算的同源配额减去已用空间，单位为字节。配额查询失败或超过一秒时，结果会省略 `availableStorage`。

预估只读取当前版本的预缓存键，包含已下载的共享文件，不发起网络请求。大小按解码后正文计算。未声明大小的额外 URL 在缺失时按 0 字节计算，已缓存时采用实测值。实际下载会重新校验缓存内容，损坏的文件需要重新获取。

## 下载重试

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

默认只请求一次。设置 `retry: {}` 采用示例中的默认值。`attempts` 是每个文件的请求总次数，包含首次请求。指数退避时等待时间依次为 1 秒、2 秒，直到达到 `maxDelay`。`backoff: 'fixed'` 始终使用初始间隔。时间可用毫秒数或带 `s`、`m`、`h` 的字符串，`maxDelay` 须大于或等于 `delay`。

安装、升级迁移、手动下载和后台预取遇到网络错误、HTTP 429 或 5xx 时可重试。工作线程遵守 `Retry-After` 的秒数或 HTTP 日期，等待时间超过上限时直接返回失败。重定向、其他 HTTP 错误、完整性校验失败和缓存写入错误不触发下载重试。暂停或取消会中断等待。每个文件成功后只计一次进度。安装失败时旧版本继续运行。

## 下载控制和事件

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
// 用户点击暂停按钮时调用 pauseDownload()。
document
  .querySelector('#pause')
  ?.addEventListener('click', () => pauseDownload())
await task
if ((await getDownloadProgress())?.status === 'paused') {
  await resumeDownload('guide')
}
stop()
// 用户删除本地章节时调用。
await removeRoute('guide')
```

- 下载按批次排队。每次下载返回该批次结束时的进度。`getDownloadProgress()` 只读取当前或最近一次批次的进度。`pauseDownload()` 和 `cancelDownload()` 中止当前批次，已完成的文件保留。原下载 Promise 返回含 `progress` 的快照，状态为 `paused` 或 `cancelled`。恢复时逐文件校验并复用已有副本。工作线程重启后，请向 `resumeDownload(route)` 明确传入路由。
- 下载和恢复请求在排队和执行期间每 30 秒收到一次心跳。连续 120 秒未收到回复时，客户端抛出通信超时错误（`error.name === 'TimeoutError'`）。工作线程可能仍在下载，重试前可调用 `getDownloadProgress()` 查看进度。
- `removeRoute(route)` 保留首次安装文件和其他已完整下载路由依赖的文件。`getCacheEntries()` 返回当前版本的文件列表。`getStorageEstimate()` 返回浏览器对整个源的用量和配额估算，单位为字节。客户端仍导出兼容别名 `getCacheEstimate()`。
- `unregisterOffline()` 注销注册并保留缓存。`resetOffline()` 先清理缓存再注销。再次打开带有自动注册脚本的页面时会重新安装。
- `onOfflineReady`、`onUpdateAvailable`、`onUpdateBlocked` 在对应状态变为真时通知。`onCacheHit`、`onCacheMiss` 提供请求 URL。`onCacheError`、`onQuotaExceeded` 提供错误信息。所有订阅函数都返回取消订阅的函数。

---

[注册与更新](./client.zh-CN.md) · [路由与运行时缓存](./caching.zh-CN.md)

## 持久化存储

使用 `isStoragePersisted()` 查询当前源的存储状态。用户主动保存离线内容时，可调用 `requestPersistentStorage()` 申请持久化。客户端不会自动申请权限。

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

两个方法均返回 Promise。布尔值表示当前状态或浏览器的授权结果。服务端渲染或浏览器缺少对应接口时返回 `undefined`，浏览器抛出的异常会使 Promise 拒绝。Vue 和 React 的 `useOffline()` 均提供这两个方法。

持久化作用于整个源，包括 Cache Storage 和 IndexedDB，可降低存储空间紧张时数据被浏览器清除的风险。存储配额、显式缓存清理和用户主动删除仍然生效。
