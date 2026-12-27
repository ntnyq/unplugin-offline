# 选项与缓存行为

[English](./configuration.md) · **简体中文** · [文档目录](./README.zh-CN.md)

| 选项                                                   | 默认值                  | 行为                                                                                                                              |
| ------------------------------------------------------ | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `base`                                                 | `/` 或构建工具推导值    | 同源绝对路径、`./` 或空字符串。CDN 部署需显式指定同源站点路径                                                                     |
| `cacheName`                                            | `unplugin-offline`      | 与注册作用域、版本共同确定缓存名称                                                                                                |
| `serviceWorkerFileName`                                | `sw.js`                 | 发布目录根部的 JS 文件名                                                                                                          |
| `preset`                                               | 无                      | 可选 `'offline-first'` 或 `'minimal'`                                                                                             |
| `runtimeCaching.allowedOrigins`                        | `[]`                    | 按完整 HTTP(S) 源允许[跨域运行时缓存](./caching.zh-CN.md#跨域运行时缓存)。                                                        |
| `requestQueue`                                         | 关闭                    | 通过[请求队列](./client.zh-CN.md#请求队列)保存并重试带幂等键的匿名写入。                                                          |
| `hooks`                                                | 无                      | 在插件和 Node.js API 中使用[构建生命周期钩子](./cli-and-api.zh-CN.md#构建生命周期钩子)。                                          |
| `rangeRequests`                                        | `false`                 | 从完整缓存返回单范围响应                                                                                                          |
| `injectRegister`                                       | `true`                  | 在选中的 HTML 内注入注册脚本，重新生成时移除未选中页面的旧注册标记。支持 `true`、`'inline'`、`'script'`、`'module'` 和 `false`    |
| `precache.include` / `exclude`                         | `['**/*']` / `[]`       | 匹配发布目录相对路径，排除优先。默认跳过隐藏文件                                                                                  |
| `precache.excludeSourceMaps`                           | `true`                  | 独立排除首次安装和路由组中的 `.map` 文件。自定义 `exclude` 后仍生效，设为 `false` 可交给普通筛选规则处理                          |
| `precache.additional`                                  | `[]`                    | 额外同源 URL，可指定版本号、字节数和 SHA-256 摘要                                                                                 |
| `precache.required`                                    | `[]`                    | 必须出现在清单中的文件路径                                                                                                        |
| `precache.publicDir`                                   | `true`                  | 是否收集 Vite 复制的公共资源                                                                                                      |
| `precache.incremental`                                 | `true`                  | 安装时复用同一应用上一版本中摘要未变化的响应                                                                                      |
| `precache.maxFileSize` / `maxTotalSize` / `maxEntries` | 无上限                  | `maxEntries` 接受非负安全整数。文件大小按原始字节数计算，支持数字或 B、KB、MB、GB，按 1024 进位                                   |
| `precache.discoverRoutes`                              | `false`                 | 根据 HTML、Vite 构建清单或框架导出的映射[自动发现路由](./caching.zh-CN.md#路由自动发现)。                                         |
| `precache.routeBudgets`                                | 无上限                  | 按路由设置完整资源组的 `maxFileSize`、`maxTotalSize` 和 `maxEntries`。                                                            |
| `precache.retry`                                       | 关闭                    | 按文件设置请求总次数、初始等待时间、退避方式和最长等待时间。详见[下载重试](./cache-management.zh-CN.md#下载重试)。                |
| `strategy`                                             | `cache-first`           | 支持五种策略。预缓存页面与静态资源共用此策略，可通过 `rules` 覆盖                                                                 |
| `runtimeCaching`                                       | `false`                 | 支持 `'assets'`、`'same-origin'` 或运行时缓存选项对象。写入失败仍返回网络响应                                                     |
| `runtimeCaching.maxTotalSize`                          | 无上限                  | 限制运行时缓存的解码后正文总字节数，超限时按 LRU 顺序淘汰。                                                                       |
| `rules[].cache`                                        | 沿用全局设置            | 对象为该规则启用独立的运行时缓存，`false` 禁用该规则的运行时缓存。详见[分规则缓存](./caching.zh-CN.md#分规则缓存)。               |
| `runtimeCaching.includeOutsideScope`                   | `false`                 | 允许 `assets` 模式缓存作用域外的同源静态资源，仍受 `destinations` 限制                                                            |
| `ignoreSearchParams`                                   | `[]`                    | 按参数名或前缀从[同源缓存键](./caching.zh-CN.md#查询参数与导航回退)移除指定查询参数。                                             |
| `navigateFallbacks`                                    | `{}`                    | 将[路径前缀](./caching.zh-CN.md#查询参数与导航回退)映射到初始预缓存中的文件。                                                     |
| `compression`                                          | `false`                 | 在报告中加入 [gzip 和 Brotli 体积估算](./cli-and-api.zh-CN.md#压缩体积估算)。                                                     |
| `navigateFallback`                                     | 存在时使用 `index.html` | 断网时先匹配实际页面或目录首页，再使用指定文件。设为 `false` 关闭回退                                                             |
| `navigateExclude`                                      | `[]`                    | 跳过指定路径及子路径的导航，例如 `['admin']`。排除文件还需配置 `precache.exclude`                                                 |
| `update`                                               | `'prompt'`              | 等待用户确认或旧页面关闭。`'auto'` 安装后立即激活。对象形式支持主动检查、事件及自动刷新                                           |
| `update.preserveRoutes`                                | `false`                 | 安装新版本时保留上一版本中缓存完整且仍存在的路由。                                                                                |
| `report`                                               | `false`                 | `true` 打印摘要，`'json'` 写入 `offline-report.json`，`'html'` 写入 [offline-report.html](./cli-and-api.zh-CN.md#html-构建报告)。 |
| `diagnostics`                                          | `{}`                    | 配置[依赖完整性分析和缓存诊断](./debugging.zh-CN.md#依赖完整性分析)。                                                             |

## 版本与完整性校验

版本由过滤后的文件内容、运行配置和 Service Worker 代码共同决定。首次安装、增量复用和路由下载会检查构建文件的 HTTP 状态、原始字节数和 SHA-256。服务器改写已发布的 HTML、脚本或样式会导致校验失败。新版本安装失败后，工作线程等待并发写入结束，删除本次新建的缓存，旧版继续运行。

激活时，工作线程记录仍打开的旧页面及对应的缓存版本。旧页面可继续离线加载已缓存的旧版动态模块，刷新后使用新版本。后续激活时会清理没有页面使用的历史版本。要保留旧页面尚未下载的按需资源，部署时需保留对应的旧文件。

## 导航回退与作用域

`navigateFallback` 的相对路径必须指向首次安装的发布文件。以 `/` 开头的同源绝对路径（如 `/shared/offline.html`）自动加入安装清单，可包含查询参数。与本地清单或 `precache.additional` 中的地址重合时只下载一次。发布目录外的回退页需要在安装时提供可缓存的 HTTP 200 响应。页面内容单独更新时，在 `precache.additional` 中为同一地址指定新的 `revision` 或 `integrity`。请使用能访问共享路径的部署地址执行 `verify`。

应用部署到 `/app/` 后，设置 `runtimeCaching: { includeOutsideScope: true, destinations: ['image'] }` 可在访问时缓存同源的 `/shared/logo.png`。该选项按浏览器请求目标筛选，作用域外的普通 `fetch` 和导航均不在范围内。

---

[路由与运行时缓存](./caching.zh-CN.md) · [注册与更新](./client.zh-CN.md)
