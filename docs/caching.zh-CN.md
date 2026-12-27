# 路由与运行时缓存

[English](./caching.md) · **简体中文** · [文档目录](./README.zh-CN.md)

使用 `precache.routes` 分析 HTML、CSS 或 JavaScript 依赖时，在构建项目中安装两个可选解析器。普通预缓存和运行时缓存可直接使用。

```sh
pnpm add -D css-tree@^3.2.1 es-module-lexer@^3.0.6
```

将首页必需的文件放入 `precache.include`，把其他页面的资源按路由分组。下例在首次安装时缓存首页和共享样式，在浏览器导航到 `settings` 或 `guide` 时再下载对应资源。

```ts
import Offline from 'unplugin-offline/vite'

const plugin = Offline({
  base: '/docs/',
  precache: {
    include: ['index.html', 'assets/index-*.js', 'assets/*.css'],
    routes: {
      settings: ['assets/settings-*.js', 'images/settings/**'],
      guide: ['guide/index.html', 'assets/guide-*.js'],
    },
    routeBudgets: {
      settings: { maxTotalSize: '5MB', maxEntries: 30 },
      guide: { maxFileSize: '1MB', maxTotalSize: '2MB' },
    },
  },
  runtimeCaching: {
    strategy: 'network-first',
    maxEntries: 100,
    maxTotalSize: '50MB',
    maxAge: '7d',
  },
  update: { strategy: 'prompt', preserveRoutes: true },
})
```

- `include` 决定首次安装的文件。默认匹配全部非隐藏文件，按需下载时应收窄范围，并保留首页需要的共享模块、样式和字体。顶层预缓存预算和 `required` 针对首次安装清单。
- `routes` 的键相对部署目录，值为发布文件的 glob 或正则表达式。工具递归解析 JS 和 MJS 内可静态确定的相对路径或站点路径导入，包括字面量动态导入。还会解析 HTML 的脚本、内联模块、样式、行内样式、响应式图片候选项和视频封面等媒体引用，以及 CSS 的 `@import` 和 `url()`，递归收集本地字体和图片。Vite、Rollup、Rolldown 和 esbuild 还会提供构建分块信息。生成的工作线程保留路由涉及的分块关系，供目录模式下的 `check` 和 `report` 重新计算清单。运行时拼接的路径需显式匹配。`exclude` 优先。没有匹配文件的路由会使生成失败。
- 受控页面发生匹配的文档导航时，工作线程在后台补齐该组资源。SPA 路由切换可主动调用 `downloadOffline('settings')`，等待完成后再断网。
- 运行时缓存默认关闭。有效期 `maxAge` 接受毫秒数或带 `s`、`m`、`h`、`d` 的字符串，按最近写入时间计算。读取、写入或查询缓存时移除过期项。超过 `maxEntries` 时按 LRU 顺序移除最久未访问的资源，命中不会重置有效期。

## 路由自动发现

设置 `precache.discoverRoutes: true` 扫描 HTML 构建产物。扫描时跳过根目录的 `index.html`。当 `base: '/docs/'` 时，`guide/index.html` 对应资源组 `/docs/guide`，`about.html` 对应 `/docs/about.html`。访问目录首页时请保留末尾的斜杠，例如 `/docs/guide/`。自动发现沿用 `precache.include` 的首次安装范围。按需下载时请缩小该范围，并安装本页开头的可选解析器。

使用 Vite 页面模块时，开启 `build.manifest` 并指定清单在发布目录中的路径。设置 `html: false` 可仅从清单发现路由。

```ts
import Offline from 'unplugin-offline/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  build: { manifest: true },
  plugins: [
    Offline({
      base: '/docs/',
      precache: {
        include: ['index.html', 'assets/index-*.js', 'assets/index-*.css'],
        discoverRoutes: { manifest: '.vite/manifest.json' },
        routes: { account: ['assets/account-*.js'] },
        routeBudgets: { guide: { maxTotalSize: '2MB' } },
      },
    }),
  ],
})
```

Vite 清单解析器读取源文件路径或清单键，识别 HTML 入口以及 `pages/` 下的 Vue、Svelte、Astro、JS、JSX、TS 和 TSX 页面。例如，`src/pages/guide/index.vue` 对应 `guide`。解析器递归收集静态导入、动态导入、CSS 和资源文件。`pages/[id].vue` 等参数化路径需手动指定具体路由。

其他框架可导出以下格式的 JSON 文件。设置 `discoverRoutes: { manifest: 'routes.json' }`，并在发布目录内保留清单，供后续 `check` 和 `report` 读取。数组中的每一项均按文件路径精确匹配。

```json
{
  "routes": {
    "products/42": ["products/42/index.html", "assets/product.js"],
    "editor": ["assets/editor.js", "images/toolbar.svg"]
  }
}
```

同一路由的自动发现结果会合并。路径规范化后，手写的 `precache.routes` 会覆盖同名自动发现结果。排除规则会过滤资源，过滤后为空的自动发现组会被跳过。请保留可读取的清单，通过 `include` 控制其是否进入首次安装清单。可在 `report.routes` 和 `report.routeStats` 中核对结果，再[验收离线路由](./verification.zh-CN.md#联网准备与故障模拟)。

## 路由预算与下载量

`precache.routeBudgets` 的键与 `routes` 使用相同的路径规则。未知路由、规范化后重复的预算键或超出任一上限都会使生成失败。各路由独立统计完整依赖，同一路由中的文件只计一次。多个路由共用的文件分别计入各自预算。仅修改预算不会改变版本号。

构建摘要和 JSON 报告按部署路径列出统计结果。例如 `report.routeStats['/docs/settings']` 包含文件数 `files`、原始总字节数 `totalSize`、与初始预缓存共享的字节数 `sharedSize`，以及两者之差 `downloadSize`。后者假设初始预缓存完整且尚未下载其他路由。

## 运行时缓存容量

`runtimeCaching.maxTotalSize` 接受非负字节数或带 B、KB、MB、GB 的字符串，按 1024 进位，默认不限。仅统计当前版本运行时缓存的解码后响应正文。单个响应超过总量或单文件上限时，浏览器仍会收到网络响应，已有缓存保持不变。写入时先清理过期项，再按最近最少使用顺序淘汰，直到同时满足数量和容量上限。

## 分规则缓存

```ts
import Offline from 'unplugin-offline/vite'

const plugin = Offline({
  runtimeCaching: { mode: 'assets', maxFileSize: '2MB', maxAge: '7d' },
  rules: [
    { pattern: 'api/account/**', strategy: 'network-only' },
    {
      pattern: 'api/public/**',
      strategy: 'network-first',
      cache: { maxEntries: 50, maxAge: '1h' },
    },
    {
      destinations: ['image'],
      strategy: 'cache-first',
      cache: { maxTotalSize: '30MB', maxAge: '30d' },
    },
  ],
})
```

首条匹配的规则生效。省略 `cache` 时沿用全局运行时缓存。传入对象（包括 `{}`）会为该规则启用独立缓存，即使全局运行时缓存已关闭也生效。示例中，公共 API 和图片分别维护访问顺序和容量，均继承全局的 2 MB 单文件上限。可覆盖 `maxFileSize`、`maxTotalSize`、`maxEntries` 和 `maxAge`。总量上限分别应用于各缓存，所有缓存的总和可能超过全局配置的数值。

`cache: false` 会跳过该规则的运行时缓存读写。预缓存清单、同源限制和作用域检查仍然生效。私有接口请使用 `network-only`。`getCacheInfo()` 和 `clearCache()` 覆盖全部规则缓存。

## 升级时保留路由

默认情况下，新版本激活后需要重新下载按需路由。启用 `update.preserveRoutes` 后，安装时检查上一个已激活版本的路由清单和缓存。仅迁移旧资源全部存在且新版本仍定义的路由。若旧版工作线程未记录路由清单，本次升级跳过迁移。

新版本按当前清单安装，多个路由的共享文件只处理一次。启用增量复用时，工作线程校验并复用未变化的文件，下载新增或变化的文件。关闭 `precache.incremental` 后仍保留路由，所需文件从网络获取。迁移失败会中止安装，旧版本继续运行。

## 额外 URL 与动态页面

```ts
import Offline from 'unplugin-offline/vite'

const plugin = Offline({
  base: '/docs/',
  precache: {
    exclude: [/(^|\/)drafts\//i],
    additional: [
      'data.json?lang=zh',
      { url: '/shared/catalog.json', revision: 'v2' },
    ],
  },
  runtimeCaching: {
    mode: 'assets',
    navigations: true,
    maxEntries: 50,
    maxAge: '1d',
  },
  navigateExclude: ['account'],
  rules: [
    {
      pattern: /^api\/public\//i,
      destinations: [''],
      strategy: 'network-first',
    },
  ],
})
```

`precache.additional` 在安装时请求同源资源。示例中的两个地址分别为 `/docs/data.json?lang=zh` 和 `/shared/catalog.json`。构建时不访问网络。每个额外 URL 计入 `maxEntries`。声明 `size` 后，原始字节数计入单文件预算、总预算、下载进度和增量报告。未提供大小时，报告按 0 字节计算，安装后可用 `getCacheInfo()` 查询实际大小。显式声明 `size: 0` 要求正文为空。

可从与线上响应正文一致的本地文件计算完整性摘要。

```ts
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

const data = await readFile('shared/catalog.json')
const additional = [
  {
    url: '/shared/catalog.json',
    size: data.byteLength,
    integrity: `sha256-${createHash('sha256').update(data).digest('base64')}`,
  },
]
```

安装需要完整且可缓存的 HTTP 200 响应。下载、复用和后台更新都会核对声明的大小与 SHA-256 摘要。校验失败会阻止新版本安装，原有活动版本继续运行。开启增量更新时，URL 和非空版本号一致才会尝试复用。省略 `revision` 时使用 `integrity` 作为版本号，两者均省略时每次安装新版本都会重新请求。同一 URL 已在本地清单中时沿用构建文件的摘要。

插件和 Node.js API 的 `include`、`exclude`、`priority`、`routes` 及 `rules[].pattern` 均支持正则表达式。CLI 的 JSON 配置使用 glob。

- `'assets'` 处理作用域内的脚本、样式、图片、字体、音频、视频、Web App Manifest、Worker 和 SharedWorker。可用 `destinations` 覆盖默认列表。启用运行时缓存后，显式匹配的 `rules` 也可以纳入其他请求，例如示例中的公开 API。
- `navigations: true` 缓存已访问的动态页面。清单外导航默认优先访问网络，断网时先按含查询参数的 URL 查找页面，再尝试预缓存的页面、目录首页和导航回退。使用 `navigateExclude` 跳过指定路径。
- `runtimeCaching: 'same-origin'` 默认包含页面和受控页面发起的全部同源 GET，包括作用域外的同源接口。需要限制数量或有效期时使用 `{ mode: 'same-origin', maxEntries: 50, maxAge: '1d' }`。缓存按应用和版本隔离，登录用户切换时仍可能共用。建议对私有接口使用 `network-only`，或仅匹配允许离线的公开接口。
- 运行时缓存仅写入完整的 HTTP 200 响应，跳过重定向、`Cache-Control: no-store` 和 `Vary: *`。`runtimeCaching.maxFileSize` 限制单个响应解码后的字节数，超限时仍返回网络响应。

## 离线音视频

启用 `rangeRequests: true` 后，可以从已完整缓存的资源中读取单个字节范围。例如 `Range: bytes=100-199`、`bytes=100-` 或 `bytes=-100`。命中时返回 HTTP 206 以及 `Accept-Ranges`、`Content-Range` 和 `Content-Length`。越界时返回 HTTP 416。多范围、格式无效或带有 `If-Range` 的请求交给服务器处理。

媒体文件可加入预缓存或先通过完整 GET 写入运行时缓存。分段响应不会写入完整文件缓存。切片需要读取完整正文，建议按文件大小设置 `precache.maxFileSize` 和 `runtimeCaching.maxFileSize`。

## 下载顺序与请求策略

```ts
import Offline from 'unplugin-offline/vite'

const plugin = Offline({
  precache: {
    include: ['index.html', 'assets/main-*', 'placeholder.svg'],
    priority: ['index.html', 'assets/main-*.css'],
    concurrency: 4,
    routes: { guide: ['guide/index.html'] },
    idleRoutes: ['guide'],
  },
  strategy: 'cache-first',
  runtimeCaching: { maxEntries: 80, maxAge: '7d' },
  networkTimeout: '3s',
  rules: [
    { pattern: 'live/**', strategy: 'network-only' },
    { extensions: ['woff2'], strategy: 'cache-only' },
    { destinations: ['image'], strategy: 'stale-while-revalidate' },
    { pattern: 'news/**', strategy: 'network-first', networkTimeout: 1500 },
  ],
  fallbacks: { image: 'placeholder.svg' },
})
```

- `priority` 在首次安装清单内调整顺序，默认优先处理 HTML、CSS 和 JS。单批次并发上限 `concurrency` 默认为 6。浏览器报告节省流量模式或 2G 连接时，下载改为串行并跳过空闲预取。
- `idleRoutes` 默认为空。配置后，自动注入的注册脚本和 `registerOffline()` 会在页面空闲时通知工作线程依次下载指定路由。需要确保可离线使用时，显式等待 `downloadRoute()` 完成。
- `rules` 按顺序使用首条命中的规则。同一规则内的路径、扩展名和请求目标需同时满足。`pattern` 使用相对部署目录的 glob 或正则表达式，作用域外的同源路径保留开头的斜线，忽略查询参数。`extensions` 不带点号，`destinations` 对应 `Request.destination`，空字符串可匹配普通 `fetch()`。
- `networkTimeout` 接受毫秒数或带 `s`、`m`、`h` 的时长。局部规则可以覆盖全局值。超时按网络失败处理。未匹配规则时，预缓存页面及对应的目录首页与静态资源共用 `strategy`，默认使用 `cache-first`。新版本等待激活期间，页面和同名脚本继续使用当前版本。清单外导航默认使用 `network-first`。
- `fallbacks` 按请求目标指定首次安装清单内的文件。网络和目标缓存均不可用时，先尝试对应类型的回退文件，再按导航设置回退。没有可用副本时返回 503。`network-only` 直接返回网络结果或异常。

| 策略                     | 请求行为                                                                     |
| ------------------------ | ---------------------------------------------------------------------------- |
| `cache-first`            | 命中即返回，未命中时请求网络                                                 |
| `network-first`          | 优先请求网络，连接失败或超时后读取缓存                                       |
| `stale-while-revalidate` | 命中时立即返回副本，同时后台刷新。清单内的构建产物仍须通过当前版本的摘要校验 |
| `network-only`           | 跳过工作线程缓存与离线回退                                                   |
| `cache-only`             | 只查询缓存和回退文件，未命中时不发起网络请求                                 |

运行时缓存写入遇到 `QuotaExceededError` 时，工作线程通知页面，清理同作用域、同应用的运行时缓存，并重试一次。预缓存和历史版本保留。运行时写入最终失败会发出错误通知，页面仍能收到本次网络响应。

---

[选项与缓存行为](./configuration.zh-CN.md) · [缓存管理和多标签页更新](./cache-management.zh-CN.md)

## 跨域运行时缓存

`allowedOrigins` 默认为空。逐项填写 HTTP 或 HTTPS 源，包括非默认端口。配置不接受通配符、用户信息或路径。仅添加提供公开资源的源。请求目标筛选也适用于同源请求。

```js
const options = {
  runtimeCaching: {
    allowedOrigins: ['https://cdn.example.org'],
    destinations: ['image', 'font', ''],
    strategy: 'cache-first',
    maxEntries: 80,
    maxAge: '1d',
  },
}
```

CDN 需要通过 CORS 允许站点读取响应。图片使用 `<img crossorigin="anonymous" ...>`，空字符串匹配 `fetch()`。Service Worker 跳过 `mode: 'no-cors'`、`credentials: 'include'` 或含 Authorization 请求头的请求。仅缓存状态码为 200、未重定向且可读取的 CORS 响应，跳过带有 `private`、`no-store` 或可见的 `Vary: *` 的响应。缓存键包含完整 URL 和查询参数，使用全局运行时策略与容量限制。相对作用域的 `rules` 仅匹配同源请求。

## 离线请求队列

仅对服务端支持幂等重试的匿名写入启用[请求队列](./client.zh-CN.md#请求队列)。队列依赖 IndexedDB 和 Web Locks。清理缓存时保留待发送请求。

## 查询参数与导航回退

```js
const options = {
  base: '/app/',
  runtimeCaching: { navigations: true, maxEntries: 50 },
  ignoreSearchParams: ['utm_*', 'gclid'],
  navigateFallbacks: {
    admin: 'admin.html',
    'admin/users': 'users.html',
  },
  navigateFallback: 'index.html',
  navigateExclude: ['admin/private'],
}
```

`ignoreSearchParams` 按解码后的参数名区分大小写匹配。末尾的 `*` 表示前缀匹配，禁止单独使用 `*`。Service Worker 优先匹配清单中的完整 URL。同源缓存查找和运行时缓存写入会移除所有命中的参数，保留其余参数的顺序、重复值与编码。网络请求和跨域缓存键保留原始查询参数。静态资源仍沿用原有匹配规则。

例如，`/app/catalog?lang=en&utm_source=email` 与 `/app/catalog?lang=en&gclid=42` 共用一个运行时缓存键，`lang=fr` 使用独立的键。启用 `diagnostics.requests` 后，可通过 `explainRequest(url)` 查看缓存键。仅忽略不影响内容和权限的参数，保留签名、用户标识、语言和版本参数。

`navigateFallbacks` 将相对部署目录的路径前缀映射到初始预缓存中的文件，配置时填写未编码路径。导航失败且未命中缓存页面或目录首页时，按完整路径段选择最长匹配前缀。示例中，`/app/admin/users/42` 返回 `users.html`，`/app/admin/logs` 返回 `admin.html`，`/app/administrator` 返回 `index.html`。未匹配的路径依次使用 `fallbacks.document` 和 `navigateFallback`。`navigateFallback: false` 关闭默认回退页，保留显式路径映射。`navigateExclude` 指定的路径跳过导航处理。目标文件缺失或被排除时，生成操作会失败。
