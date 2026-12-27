# 注册与更新

[English](./client.md) · **简体中文** · [文档目录](./README.zh-CN.md)

加载客户端后，自动注册和手动注册共用状态快照。无需先订阅即可读取 `getOfflineState()` 或调用 `checkForUpdate()`。首次缓存查询异步完成，完成后 `isOfflineReady`、`version` 和 `cacheSize` 随快照更新。状态字段发生变化时，客户端在 `window` 上派发 `offline:statechange`，事件的 `detail` 为新的只读快照。

```js
import { activateUpdate, getOfflineState } from 'unplugin-offline/client'

window.addEventListener('offline:statechange', event => {
  console.log(event.detail.version, event.detail.isOfflineReady)
})

if (getOfflineState().isUpdateAvailable) {
  activateUpdate({ reload: false })
}
```

`activateUpdate()` 同步返回是否已向等待中的版本发送激活请求。传入 `{ reload: true }` 或 `{ reload: false }` 仅覆盖本次激活在当前页面的刷新行为。省略时沿用 `reloadOnActivate`，其他标签页各自遵循本页设置。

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

`checkOnStart` 在注册成功时检查一次，`checkOnReconnect` 在浏览器触发 `online` 时检查，`reloadOnActivate` 在已有控制器的页面切换到新版本时刷新一次，首次安装跳过刷新。三者默认关闭。设置 `eventName` 后，新版本等待激活时会在 `window` 上派发同名 `CustomEvent`，`detail` 包含 `registration` 和 `worker`。

使用 [explainRequest](./debugging.zh-CN.md#缓存诊断) 查看当前 Service Worker 的缓存策略。

## 手动注册

配置 `Offline({ injectRegister: false })` 后，在浏览器入口注册。主动检查间隔支持毫秒数或 `30s`、`30m`、`1h` 等字符串。手动注册时，检查、事件和刷新选项传给 `registerOffline` 的第二个参数。`strategy` 和 `syncTabs` 仍由构建配置决定。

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

// 在用户确认更新时调用。等待 controllerchange 后再按需刷新。
function applyUpdate() {
  if (getOfflineState().isUpdateAvailable) {
    activateUpdate()
  }
}

// 页面组件卸载时调用 stop()。
```

## Vue 与 React

按项目安装 Vue 3.3+ 或 React 18+。HTML 自动注册时，客户端会观察注册和安装过程，首次安装失败时可通过 `error` 读取异常，`isOnline` 继续跟随浏览器网络状态。关闭自动注入时，在应用入口调用 `registerOffline`。

```ts
// Vue 组件的 setup 中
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
      <button onClick={() => activateUpdate()}>应用更新</button>
    )
  )
}
```

Vue 返回状态的 ref，React 返回当前快照。两个入口均提供 `version`、`cacheSize`、`isUpdating`、`error` 及 `checkForUpdate`、`activateUpdate`、`getStorageEstimate`、`getCacheInfo`、`downloadOffline`、`clearCache`、`setUpdateBlocked`。

为兼容已有代码，`useOffline()` 和 `offlineActions` 保留 `checkUpdate`、`update` 和 `getCacheEstimate`，分别指向 `checkForUpdate`、`activateUpdate` 和 `getStorageEstimate`。

---

[缓存管理和多标签页更新](./cache-management.zh-CN.md) · [自定义 Service Worker 和调试](./debugging.zh-CN.md)
