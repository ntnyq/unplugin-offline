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

## 依赖完整性分析

各项检查默认关闭。静态分析需要安装可选解析器。单独启用请求诊断时无需安装解析器。

```sh
pnpm add -D css-tree@^3.2.1 es-module-lexer@^3.0.6
```

```ts
import Offline from 'unplugin-offline/vite'

Offline({
  report: 'html',
  diagnostics: {
    missingDependencies: 'error',
    externalResources: 'warn',
    dynamicImports: 'warn',
    unreachableAssets: 'warn',
    requests: true,
  },
})
```

分析器沿 HTML 引用、CSS 导入和 URL、JavaScript 字面量导入以及构建工具提供的依赖关系遍历文件，遇到循环依赖时每个文件只解析一次。`report.diagnostics` 中的每项包含检查项 `code`、级别 `severity`、引用链 `chain` 和原因 `reason`。例如，`index.html → main.js → view.css → logo.png` 的原因可能是 `Excluded by precache.exclude`。

- `missingDependencies` 检查本地引用是否包含在首次安装清单或路由清单中。仅支持按需下载的文件需要先下载对应路由才能离线使用。
- `externalResources` 检查部署路径以外的 HTTP(S) 资源，跳过已匹配的附加资源。
- `dynamicImports` 报告 `import(name)` 等运行时计算的导入表达式。分析器会继续解析使用字面量路径的动态导入。
- `unreachableAssets` 列出从 HTML 页面、必需文件或路由入口无法静态访问的首次安装文件。删除前需核对应用代码是否在运行时加载这些文件。

`warn` 只发出警告。`error` 将问题写入 `report.errors`，停止生成文件，CLI 检查以状态码 1 退出。详见 [HTML 构建报告](./cli-and-api.zh-CN.md#html-构建报告)。

## 缓存诊断

启用 `diagnostics.requests` 并激活新版本的 Service Worker。URL 可使用相对当前文档的路径或绝对地址。默认按普通 `fetch()` 请求匹配，导航请求传入 `document`。

```ts
import { explainRequest } from 'unplugin-offline/client'

const result = await explainRequest('/docs/main.js?v=3', 'script')
console.log(
  result.ruleIndex,
  result.strategy,
  result.cacheKey,
  result.hit,
  result.reason,
)
const page = await explainRequest('/docs/', 'document')
```

`ruleIndex` 为首条匹配规则的下标，从 0 开始，未匹配时为 `null`。`cache` 为 `precache`、`runtime` 或 `null`。`cache-hit` 表示当前版本在 `cacheKey` 下有可用响应。网络优先策略仍会先请求网络。其他原因包括 `cache-miss`、`no-cache`、`network-only`、`unmanaged`、`worker-script`、`outside-scope` 和 `navigation-excluded`。诊断模拟完整 GET 请求，不发送网络请求、不增加命中次数，也不改变缓存淘汰顺序。诊断范围不含自定义处理器、回退响应和旧标签页缓存。

## Vite DevTools

Vite 插件设置 `Offline({ devtools: true })` 后，在启用 [Vite DevTools](https://devtools.vite.dev/kit/devtools-plugin) 的项目中注册 Offline 面板。也可在开发或预览服务器直接打开 `<base>__offline/`。面板读取同源、当前作用域的活动注册，展示版本、更新状态、命中次数和文件大小。开发服务器不会主动安装 Service Worker。运行 `pnpm play` 并访问示例首页后，可在同一地址打开 `/demo/__offline/` 查看缓存。

---

[浏览器离线验收](./verification.zh-CN.md) · [本地开发与验收](./development.zh-CN.md)
