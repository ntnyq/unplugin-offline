# 本地开发与验收

[English](./development.md) · **简体中文** · [文档目录](./README.zh-CN.md)

插件要求 Node.js 22.22.0 或更高版本。本地开发建议使用最新的 Node.js LTS 版本，以满足 Astro 和发布工具的版本要求。使用 [package.json](../package.json) 中 `packageManager` 指定的 pnpm 版本。本文命令均在仓库根目录执行。

## 目录结构

| 路径                              | 内容                                                                                          |
| --------------------------------- | --------------------------------------------------------------------------------------------- |
| [src/](../src/)                   | 包入口、[公共类型](../src/types.ts)、[浏览器客户端](../src/client.ts) 和 [CLI](../src/cli.ts) |
| [src/adapters/](../src/adapters/) | 各构建工具的适配逻辑                                                                          |
| [src/core/](../src/core/)         | 预缓存清单生成、依赖解析、构建报告和离线验收                                                  |
| [src/sw/](../src/sw/)             | Service Worker 的安装、下载、缓存管理和请求处理                                               |
| [playground/](../playground/)     | 通过 pnpm 的 `workspace:*` 使用本地构建的 Vite 示例应用                                       |
| [tests/](../tests/)               | Vitest [单元测试与集成测试](../tests/unit/)和[浏览器端到端测试](../tests/e2e/)                |

## 运行示例

```sh
pnpm install
pnpm play
```

打开终端输出的 `/demo/` 地址。等待“离线资源已就绪”，在浏览器开发者工具中切换网络到离线，刷新后点击“加载动态模块”。页面会显示当前缓存中的文件及大小。使用常规刷新，强制刷新可能绕过 Service Worker。

`pnpm build` 生成发布包和类型声明，`pnpm dev` 在源码变化时重新构建。修改源码后，重新运行 `pnpm play` 可构建并预览最新示例。只需构建时运行 `pnpm play:build`。`dist/` 和 `playground/dist/` 都是构建产物。

## 运行检查

首次运行全部测试前，执行 `pnpm exec playwright install chromium` 安装 Chromium。

```sh
pnpm test
pnpm typecheck
pnpm lint
pnpm format:check
```

`pnpm test` 构建一次发布包和示例应用，运行两个 Vitest 项目。`pnpm test:unit` 单独运行 `tests/unit/` 下的单元测试与集成测试，无需安装浏览器。所有测试统一使用 Vitest 的 `it` 和 `expect`。

## 浏览器测试

修改 Service Worker 后，安装浏览器并运行 [Vitest 端到端测试](../tests/e2e/)。

```sh
pnpm exec playwright install chromium firefox webkit
pnpm test:e2e
```

`pnpm test:e2e` 构建发布包和示例应用，运行 Vitest 的 `e2e` 项目。

端到端测试通过 Playwright 控制独立的 Chromium 上下文，覆盖断网重开、嵌套路由、动态导入、样式和图片、增量更新、缓存隔离、写入异常、运行时淘汰、按需下载、多标签页保护、Vue 与 React 状态、调试面板和 CLI 验收。

要在 Chromium、Firefox 和 WebKit 中单独验收示例的嵌套路由和动态导入，可执行以下命令。

```sh
pnpm play:build
node dist/cli.mjs verify playground/dist --base /demo/ --browser all --route nested \
  --click '#lazy' --selector 'text=动态模块已加载'
```

---

[浏览器离线验收](./verification.zh-CN.md) · [Vite DevTools](./debugging.zh-CN.md#vite-devtools)
