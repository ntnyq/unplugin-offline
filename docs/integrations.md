# Build tools and frameworks

**English** · [简体中文](./integrations.zh-CN.md) · [Documentation](./README.md)

## Build tools

Each entry point exports a plugin factory as its default export. You can also import `{ Offline }` from `unplugin-offline` and call the method for your build tool, such as `Offline.vite(options)`.

| Entry point                                            | Build integration                                                                                  |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `unplugin-offline/vite`                                | Reads `base` and collects client assets and public files that Vite copies to the output directory. |
| `unplugin-offline/rollup`, `unplugin-offline/rolldown` | Runs late in `generateBundle`. Place it after plugins that generate HTML.                          |
| `unplugin-offline/webpack`, `unplugin-offline/rspack`  | Processes compilation assets in `processAssets`. Skips development mode.                           |
| `unplugin-offline/rsbuild`                             | Scans the web output directory after the build. Use a dedicated client output directory.           |
| `unplugin-offline/esbuild`                             | Requires `outdir` and uses the current build’s output list. Supports `write: false`.               |

`unplugin-offline/rollup` supports Rollup 4 and 5 with the same configuration.

If your build produces only JavaScript, [register the worker manually](./client.md#manual-registration) in the application entry point. If other tools copy files, prerender pages, or rewrite HTML, run the [CLI](./cli-and-api.md#cli) after those steps.

## Nuxt and Astro

For Nuxt 4, install matching versions of `@nuxt/kit` and `@nuxt/schema` and register the module in `nuxt.config.ts`. During `nuxt generate`, the module processes the public output directory after Nitro finishes static generation. It uses `app.baseURL` as the deployment path.

```ts
export default defineNuxtConfig({
  modules: ['unplugin-offline/nuxt'],
  offline: { update: 'prompt' },
})
```

For static Astro builds, the integration processes the final output directory in `astro:build:done` and uses Astro’s `base`.

```ts
// astro.config.ts
import { defineConfig } from 'astro/config'
import Offline from 'unplugin-offline/astro'

export default defineConfig({ integrations: [Offline()] })
```

Both integrations skip development servers and server output. If your application depends on dynamic server endpoints, provide a source of data for offline use.

## Migrate from vite-plugin-offline

Import the plugin from `unplugin-offline/vite` and the client from `unplugin-offline/client`. To keep network-first navigation and cache same-origin static assets outside the scope, use the following configuration.

```ts
import Offline from 'unplugin-offline/vite'

const plugin = Offline({
  preset: 'offline-first',
  runtimeCaching: { includeOutsideScope: true },
  rules: [{ destinations: ['document'], strategy: 'network-first' }],
})
```

| Legacy option or API                               | Current equivalent                                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `precacheAssets` / `precachePublicAssets`          | `precache.additional` / `precache.publicDir`                                             |
| `excludeAssets`                                    | `precache.exclude` interprets strings as globs.                                          |
| `enableUpdateCheck`                                | Set both `update.checkOnStart` and `update.checkOnReconnect`.                            |
| `updateEventName`                                  | `update.eventName`                                                                       |
| `getOfflineFirstState` / `subscribeToOfflineFirst` | `getOfflineState` / `subscribeOffline`                                                   |
| `registerOfflineFirst({ serviceWorkerUrl })`       | `registerOffline(serviceWorkerUrl)` with `injectRegister: false` for manual registration |
| `checkForOfflineFirstUpdate()`                     | `checkForUpdate()` returns `Promise<boolean>`.                                           |
| `activateOfflineFirstUpdate(options)`              | `activateUpdate(options)` synchronously returns whether activation was requested.        |
| `offline-first:statechange`                        | `offline:statechange`                                                                    |

---

[Vite quick start](./getting-started.md) · [Options and cache behavior](./configuration.md)
