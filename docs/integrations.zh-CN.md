# 构建工具与框架

[English](./integrations.md) · **简体中文** · [文档目录](./README.zh-CN.md)

## 构建工具

每个子路径默认导出插件工厂，也可以从包根导入 `{ Offline }` 后调用 `Offline.vite(options)` 等方法。

| 入口                                                   | 产物来源与配置                                              |
| ------------------------------------------------------ | ----------------------------------------------------------- |
| `unplugin-offline/vite`                                | 客户端构建产物和实际启用复制的公共目录，读取 Vite 的 `base` |
| `unplugin-offline/rollup`、`unplugin-offline/rolldown` | 在 `generateBundle` 后期处理输出，放在生成 HTML 的插件之后  |
| `unplugin-offline/webpack`、`unplugin-offline/rspack`  | 在 `processAssets` 处理编译产物，跳过 development 模式      |
| `unplugin-offline/rsbuild`                             | 构建完成后扫描 Web 环境的发布目录，使用独立的客户端输出目录 |
| `unplugin-offline/esbuild`                             | 指定 `outdir`，使用本次构建的输出列表，支持 `write: false`  |

`unplugin-offline/rollup` 支持 Rollup 4 和 5，两个版本的插件配置相同。

对于只有 JS 产物的构建，在应用入口[手动注册](./client.zh-CN.md#手动注册)。若其他工具还会复制文件、预渲染或改写 HTML，可在所有处理完成后使用 [CLI](./cli-and-api.zh-CN.md#cli) 统一生成。

## Nuxt 与 Astro

Nuxt 4 项目安装对应版本的 `@nuxt/kit` 和 `@nuxt/schema`，在 `nuxt.config.ts` 注册模块。执行 `nuxt generate` 时，模块在 Nitro 完成静态生成后处理公共输出目录，并沿用 `app.baseURL`。

```ts
export default defineNuxtConfig({
  modules: ['unplugin-offline/nuxt'],
  offline: { update: 'prompt' },
})
```

Astro 静态构建在 `astro:build:done` 处理最终输出目录，沿用 `base`。

```ts
// astro.config.ts
import { defineConfig } from 'astro/config'
import Offline from 'unplugin-offline/astro'

export default defineConfig({ integrations: [Offline()] })
```

两个集成都跳过开发服务器和服务端输出。动态服务端接口需要应用自行提供断网时的数据来源。

## 从 vite-plugin-offline 迁移

将 Vite 插件改为从 `unplugin-offline/vite` 导入，客户端改为从 `unplugin-offline/client` 导入。需要保留网络优先导航和作用域外同源静态资源缓存时，可使用以下配置。

```ts
import Offline from 'unplugin-offline/vite'

const plugin = Offline({
  preset: 'offline-first',
  runtimeCaching: { includeOutsideScope: true },
  rules: [{ destinations: ['document'], strategy: 'network-first' }],
})
```

| 原配置或接口                                       | 对应配置或接口                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------- |
| `precacheAssets` / `precachePublicAssets`          | `precache.additional` / `precache.publicDir`                              |
| `excludeAssets`                                    | `precache.exclude`，字符串按 glob 解析                                    |
| `enableUpdateCheck`                                | 同时设置 `update.checkOnStart` 和 `update.checkOnReconnect`               |
| `updateEventName`                                  | `update.eventName`                                                        |
| `getOfflineFirstState` / `subscribeToOfflineFirst` | `getOfflineState` / `subscribeOffline`                                    |
| `registerOfflineFirst({ serviceWorkerUrl })`       | `registerOffline(serviceWorkerUrl)`，手动注册时设 `injectRegister: false` |
| `checkForOfflineFirstUpdate()`                     | `checkForUpdate()` 返回 `Promise<boolean>`                                |
| `activateOfflineFirstUpdate(options)`              | `activateUpdate(options)` 同步返回是否已请求激活                          |
| `offline-first:statechange`                        | `offline:statechange`                                                     |

---

[Vite 快速上手](./getting-started.zh-CN.md) · [选项与缓存行为](./configuration.zh-CN.md)
