# 浏览器离线验收

[English](./verification.md) · **简体中文** · [文档目录](./README.zh-CN.md)

`verify` 使用可选依赖 Playwright，接受本地静态目录或已部署的站点 URL。本地目录会通过仅监听回环地址的临时服务器打开。

```sh
pnpm add -D playwright
pnpm exec playwright install chromium
pnpm exec unplugin-offline verify dist --base /docs/ --route settings --selector main
pnpm exec unplugin-offline verify https://example.com/docs/ --route guide --json
```

默认使用 Chromium，可重复传入 `--browser chromium`、`--browser firefox` 和 `--browser webkit`，或使用 `--browser all`。每个引擎使用独立上下文。首页联网安装并受控后，命令清除或禁用 HTTP 缓存，关闭首页并断网，再依次新开和刷新首页与每条 `--route` 路由。本地预览服务在断网阶段也会拒绝连接。

命令检查文档响应、Service Worker 控制状态、页面脚本异常，以及脚本、样式、图片和字体的加载错误。每次断网导航后按顺序执行所有 `--click`，再等待 `--selector` 可见，默认等待 `body`。每个操作的超时由 `--timeout` 指定，默认 15000 毫秒。任一检查失败时退出码为 1。

## 路由测试场景

使用 `--scenario checks.json` 为不同路由分别定义交互和断言。场景文件中列出的路由使用各自的步骤，其他路由继续使用通用参数。路径相对站点首页解析。以下示例要求首页显示主内容，并验证搜索页可以离线查询。

```json
{
  "/": [{ "visible": "main" }],
  "search": [
    { "fill": "#query", "value": "离线" },
    { "click": "#submit" },
    { "visible": "#results li" }
  ]
}
```

## 联网准备与故障模拟

联网时下载[自动发现或手动配置的路由](./caching.zh-CN.md#路由自动发现)，再删除指定缓存并检查恢复结果。以下示例中，`guide/index.html` 引用了 `guide/page.js`，首页和指南页都包含 `main` 元素。

```sh
pnpm exec unplugin-offline verify dist --base /docs/ \
  --download-route guide --route guide/ --selector main \
  --remove-cache guide/page.js --cold-start --json
```

- 重复传入 `--download-route`，可在安装或升级完成后依次下载多个资源组。命令等待每个资源组下载完成。通过 `--route` 或 `--scenario` 指定断网后打开的页面。指定未知资源组会导致准备失败。
- `--remove-cache` 接收相对于注册作用域的资源路径，可重复传入。验收程序在独立浏览器上下文中删除当前版本的指定预缓存条目，重新下载首次安装资源组和选定路由，确认条目已恢复后再断网。此项检查要求 Worker 支持下载管理。
- `--cold-start` 在联网标签页关闭后停止运行中的 Service Worker。断网后的首次导航需依靠已存储的数据重新启动 Worker。`--quota 10MB` 在安装前设置该来源的存储配额。两项参数均仅支持单独运行 Chromium。配额不足导致安装失败时，验收也会失败。

测试重试行为时，先在构建配置中启用 `precache.retry`，再选择下载期间会请求的文件。

```sh
pnpm exec unplugin-offline verify dist --base /docs/ \
  --download-route guide --route guide/ --fail-request guide/page.js \
  --latency 200 --bandwidth 128KB/s --timeout 30000
```

三个网络参数仅适用于本地目录。预览服务器按文件延迟发送正文，等待时间为 `--latency` 指定的毫秒数加上文件大小除以 `--bandwidth` 指定的每秒字节数。并发请求独立计算。每个浏览器首次请求 `--fail-request` 指定的路径时，服务器返回 HTTP 503。路径相对于部署目录，匹配时忽略查询参数，可重复指定多个路径。指定路径未被请求时验收失败。

使用 `--upgrade-from dist-previous --multi-tab` 在切换版本前由第二个标签页持有编辑锁。验收要求浏览器支持 Web Locks，并检查旧版 Worker 控制页面期间是否收到激活受阻通知，以及释放锁后新版是否成功激活。请保持 `update.syncTabs` 开启。准备阶段的失败信息会写入 JSON、HTML 和 JUnit 报告。

## 升级验收与报告

```sh
pnpm exec playwright install chromium firefox webkit
pnpm exec unplugin-offline verify dist --base /docs/ --browser all \
  --scenario checks.json --upgrade-from dist-previous \
  --artifacts test-results --junit test-results/offline.xml \
  --html test-results/offline.html --json
```

`--upgrade-from` 仅用于本地目录。两个目录都需预先生成离线产物，并使用相同的作用域和脚本名。命令先安装旧版，在同一地址换用新版，等待控制器切换后执行断网验收。两个版本相同时升级检查会超时。省略此参数可直接验收当前版本。

`--json` 输出汇总及逐浏览器、逐路由的 `cases`。HTML 和 JUnit 文件记录各项结果。`--artifacts` 在失败时保留页面截图与每个失败引擎的 Playwright Trace，可用 `pnpm exec playwright show-trace test-results/chromium-trace.zip` 查看。

---

[CLI 与 Node.js API](./cli-and-api.zh-CN.md) · [本地开发与验收](./development.zh-CN.md)
