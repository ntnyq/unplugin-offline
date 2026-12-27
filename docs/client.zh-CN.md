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

## 请求队列

向插件或生成器传入 `requestQueue`。以下示例使用默认作用域 `/`，网络故障时将匿名反馈写入队列。每次业务操作生成一个幂等键，重试时复用该键。连接中断前服务端可能已经完成写入，服务端必须按键去重。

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

- `paths` 精确匹配相对注册作用域的未编码路径，排除查询参数和通配符。`methods` 默认为 `['POST']`，还可选 PUT、PATCH 和 DELETE。示例中的其他限制均为默认值。
- 请求必须设置 `credentials: 'omit'` 和非空 `Idempotency-Key`，且不含 Authorization 请求头。仅在网络传输失败时入队，HTTP 错误直接返回。IndexedDB 保存 URL、方法、正文、内容类型、幂等键和入队时间。正文和键中应避免敏感数据。重放时丢弃其他请求头。
- 本地返回 202 和 `{ queued: true, key }` 表示已保存。同键同内容的待发送请求共用一条记录。键冲突返回 409，正文超限返回 413，队列已满返回 507。作用域与 `cacheName` 相同的版本共用队列，每次操作清理过期记录。
- 自动注册脚本在联网启动和恢复网络时重试，浏览器支持时还会使用 Background Sync。手动注册时可在恢复网络后调用 `flushRequestQueue()`。按入队顺序逐条重放，每收到一次 2xx 删除对应记录。首次失败时停止，保留失败请求和后续记录。
- 启用队列后，`getRequestQueue()`、`flushRequestQueue()` 和 `clearRequestQueue()` 均返回 `{ pending, sent, failedStatus }`，依次表示剩余数量、本次成功数量和首次失败状态。成功时状态为 undefined，HTTP 失败时为响应状态码，网络失败或策略变更阻止重放时为 0。清空操作会删除全部待发送请求。需要删除本地记录时，请在注销前清空队列。
