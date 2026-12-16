# Vite 快速上手

[English](./getting-started.md) · **简体中文** · [文档目录](./README.zh-CN.md)

构建环境需要 Node.js 22.22.0 或更高版本。

```sh
pnpm add -D unplugin-offline
```

以部署到 `/docs/` 的站点为例，在 Vite 配置中添加插件。部署到站点根目录时可省略 `base`。

```ts
// vite.config.ts
import Offline from 'unplugin-offline/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  base: '/docs/',
  plugins: [Offline()],
})
```

运行 `pnpm exec vite build`。插件生成 `dist/sw.js`，并在预缓存清单内的 HTML 中注入注册脚本。开发服务器和 SSR 构建会跳过这一步。

首页和嵌套页面都注册 `/docs/sw.js`。将整个 `dist/` 目录的内容部署到 `/docs/`，通过 HTTPS 或 localhost 访问。首次联网打开页面，等 Service Worker 激活并接管页面后，断网并常规刷新，确认页面能正常加载。

部署目录由使用方决定时，可设 `base: './'` 或 `base: ''`。例如 `index.html` 注册 `./sw.js`，`guide/index.html` 注册 `../sw.js`。同一份产物可部署到不同子目录。相对地址按浏览器中的文档地址解析，使用多层 SPA 路由并允许直接访问深层地址时，建议指定固定的绝对部署路径。

## 注册方式与预设

站点使用 `Content-Security-Policy: script-src 'self'` 时，选择同源外部脚本。以下配置还会缓存访问过的静态资源和动态页面。

```ts
import Offline from 'unplugin-offline/vite'

const plugin = Offline({
  injectRegister: 'script',
  preset: 'offline-first',
  navigateExclude: ['account'],
  runtimeCaching: { maxEntries: 80, maxFileSize: '8MB' },
  update: { reloadOnActivate: false },
})
```

- `injectRegister: 'script'` 和 `'module'` 分别生成经典脚本和 ES 模块。所有选中的 HTML 共用发布根目录的 `offline-register.js`。该文件计入首次安装清单和预算，嵌套页面按部署路径引用它。已有同名自定义文件时生成失败。`true` 和 `'inline'` 保留内联注册，`false` 关闭注入。
- `preset: 'offline-first'` 默认以网络优先策略缓存作用域内的清单外静态资源和已访问页面，按完整 URL 区分查询参数。它保留手动确认更新，启用启动检查、恢复联网检查和激活后刷新，并在新版本等待激活时派发 `offline-first:update`。显式选项优先，设置 `runtimeCaching: false` 可关闭运行时缓存。含个人数据的页面应通过 `navigateExclude` 排除。
- `preset: 'minimal'` 默认关闭增量复用。未配置路由时，工作线程移除手动下载、暂停、恢复、取消和进度通知，保留自动安装、更新、缓存查询和清理。配置路由组会启用完整的下载管理。可用 `precache.incremental: true` 单独恢复增量复用。

---

[其他构建工具与框架](./integrations.zh-CN.md) · [选项与缓存行为](./configuration.zh-CN.md) · [浏览器离线验收](./verification.zh-CN.md)
