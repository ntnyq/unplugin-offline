# Vite quick start

**English** · [简体中文](./getting-started.zh-CN.md) · [Documentation](./README.md)

Use Node.js 22.22.0 or later. Install the plugin in your Vite project and configure the path where you plan to serve the site.

```sh
pnpm add -D unplugin-offline
```

```ts
// vite.config.ts
import Offline from 'unplugin-offline/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  base: '/docs/',
  plugins: [Offline()],
})
```

Run `pnpm exec vite build`. The plugin generates `dist/sw.js` and injects a registration script into each HTML file in the precache manifest. It skips the dev server and SSR builds.

Deploy the contents of `dist/` at `/docs/` over HTTPS or localhost. Vite’s `base` tells both the home page and nested pages to register `/docs/sw.js`. For a site at the origin root, omit `base`. Open the site online, wait for the worker to activate and take control, then disconnect and reload normally.

Use `base: './'` or `base: ''` when the deployment path can change. For example, `index.html` registers `./sw.js` and `guide/index.html` registers `../sw.js`. You can deploy the same build to different subdirectories. Browsers resolve these URLs against the document URL, so use a fixed absolute base path for single-page apps that support direct visits to deeply nested routes.

## Registration and presets

If your site uses `Content-Security-Policy: script-src 'self'`, choose a same-origin external script. This example also caches static assets and dynamic pages as visitors access them.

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

- `injectRegister: 'script'` generates a classic script. Use `'module'` for an ES module. All selected HTML files reference the same `offline-register.js` at the deployment root, including nested pages. This file counts toward the initial precache budget. Generation fails if a custom file already uses that name. Use `true` or `'inline'` for inline registration, or `false` to disable injection.
- `preset: 'offline-first'` uses a network-first strategy for in-scope static assets outside the manifest and for pages that users visit. Cache keys include the query string. The preset checks for updates on startup and reconnection, dispatches `offline-first:update` when a new version is waiting, and reloads after activation. Users still confirm updates. Explicit options override the preset. Set `runtimeCaching: false` to disable runtime caching and use `navigateExclude` to exclude pages with personal data.
- `preset: 'minimal'` disables incremental reuse by default. Without route groups, the worker omits manual downloads, pause, resume, cancellation, and progress notifications. Automatic installation, updates, cache queries, and cleanup remain available. Defining route groups enables all download controls. Set `precache.incremental: true` to enable reuse independently.

---

[Other build tools and frameworks](./integrations.md) · [Options and cache behavior](./configuration.md) · [Verify offline behavior](./verification.md)
