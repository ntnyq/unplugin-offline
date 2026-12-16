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
