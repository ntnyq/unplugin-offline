# Local development

**English** · [简体中文](./development.zh-CN.md) · [Documentation](./README.md)

The plugin requires Node.js 22.22.0 or later. For local development, use the latest Node.js LTS release to meet the requirements of Astro and the release tools. Use the pnpm version pinned by `packageManager` in [package.json](../package.json). Run all commands in this guide from the repository root.

## Repository layout

| Path                              | Contents                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| [src/](../src/)                   | Package entry points, [shared types](../src/types.ts), [browser client](../src/client.ts), and [CLI](../src/cli.ts) |
| [src/adapters/](../src/adapters/) | Build tool integrations                                                                                             |
| [src/core/](../src/core/)         | Precache manifests, dependency resolution, build reports, and offline verification                                  |
| [src/sw/](../src/sw/)             | Service worker installation, downloads, cache management, and request handling                                      |
| [playground/](../playground/)     | Vite demo that consumes the local build through pnpm’s `workspace:*` protocol                                       |
| [tests/](../tests/)               | Vitest [unit and integration tests](../tests/unit/) and [end-to-end tests](../tests/e2e/)                           |

## Run the playground

```sh
pnpm install
pnpm play
```

Open the `/demo/` URL printed in the terminal. Wait for “离线资源已就绪” (offline assets ready), switch the browser to offline mode in DevTools, reload, and click “加载动态模块” (load dynamic module). The page lists cached files and their sizes. Use a normal reload because a hard reload can bypass the service worker.

`pnpm build` builds the package and type declarations. `pnpm dev` rebuilds the package as source files change. After editing the source, rerun `pnpm play` to rebuild and preview the demo. Use `pnpm play:build` to build without starting the preview server. Both `dist/` and `playground/dist/` contain generated files.

## Run checks

Install Chromium once with `pnpm exec playwright install chromium` before running the full suite.

```sh
pnpm test
pnpm typecheck
pnpm lint
pnpm format:check
```

`pnpm test` builds the package and playground once and runs both Vitest projects. Run `pnpm test:unit` for the unit and integration tests in `tests/unit/` without installing browsers. Use Vitest’s `it` and `expect` for all tests.

## Browser tests

After changing the service worker, install the browsers and run the [Vitest end-to-end tests](../tests/e2e/).

```sh
pnpm exec playwright install chromium firefox webkit
pnpm test:e2e
```

`pnpm test:e2e` builds the package and playground and runs the Vitest `e2e` project.

The suite uses Playwright to control isolated Chromium contexts to test offline reopening, nested routes, dynamic imports, styles and images, incremental updates, cache isolation, write failures, runtime eviction, on-demand downloads, editing locks across tabs, Vue and React state, the debug panel, and CLI verification.

To verify nested routes and dynamic imports in the playground across Chromium, Firefox, and WebKit, run the following commands.

```sh
pnpm play:build
node dist/cli.mjs verify playground/dist --base /demo/ --browser all --route nested \
  --click '#lazy' --selector 'text=动态模块已加载'
```

---

[Verify offline behavior](./verification.md) · [Vite DevTools](./debugging.md#vite-devtools)
