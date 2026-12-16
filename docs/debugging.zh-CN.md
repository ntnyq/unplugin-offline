# 自定义 Service Worker 和调试

[English](./debugging.md) · **简体中文** · [文档目录](./README.zh-CN.md)

通过 `importScripts: ['extension.js']` 加载发布目录内的经典脚本。文件需纳入首次安装清单，内容变更会改变版本。扩展在内置事件处理器之前运行，可通过原生 `install`、`activate`、`message`、`fetch` 监听器扩展功能。只对自己处理的请求调用 `respondWith`。

```js
// public/extension.js
self.addEventListener('fetch', event => {
  const url = new URL('offline-status', self.registration.scope)
  if (event.request.url === url.href) {
    event.respondWith(Response.json({ version: self.offlineConfig.version }))
  }
})
```

## Vite DevTools

Vite 插件设置 `Offline({ devtools: true })` 后，在启用 [Vite DevTools](https://devtools.vite.dev/kit/devtools-plugin) 的项目中注册 Offline 面板。也可在开发或预览服务器直接打开 `<base>__offline/`。面板读取同源、当前作用域的活动注册，展示版本、更新状态、命中次数和文件大小。开发服务器不会主动安装 Service Worker。运行 `pnpm play` 并访问示例首页后，可在同一地址打开 `/demo/__offline/` 查看缓存。

---

[浏览器离线验收](./verification.zh-CN.md) · [本地开发与验收](./development.zh-CN.md)
