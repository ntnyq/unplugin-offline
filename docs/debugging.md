# Service worker extensions and debugging

**English** · [简体中文](./debugging.zh-CN.md) · [Documentation](./README.md)

Use `importScripts: ['extension.js']` to load a classic script from the output directory. Include it in the initial precache. Changing its contents changes the version. The extension runs before the built-in event handlers. Add native `install`, `activate`, `message`, or `fetch` listeners and call `respondWith` only for requests the extension handles.

```js
// public/extension.js
self.addEventListener('fetch', event => {
  const url = new URL('offline-status', self.registration.scope)
  if (event.request.url === url.href) {
    event.respondWith(Response.json({ version: self.offlineConfig.version }))
  }
})
```

## Dependency checks

All checks are opt-in. Install the optional parsers for static analysis. Request inspection alone needs no parsers.

```sh
pnpm add -D css-tree@^3.2.1 es-module-lexer@^3.0.6
```

```ts
import Offline from 'unplugin-offline/vite'

Offline({
  report: 'html',
  diagnostics: {
    missingDependencies: 'error',
    externalResources: 'warn',
    dynamicImports: 'warn',
    unreachableAssets: 'warn',
    requests: true,
  },
})
```

The analyzer follows HTML references, CSS imports and URLs, literal JavaScript imports and available bundler links. It visits cyclic dependencies once. Each finding in `report.diagnostics` includes `code`, `severity`, `chain` and `reason`. For example, `index.html → main.js → view.css → logo.png` can end with `Excluded by precache.exclude`.

- `missingDependencies` checks local references against the combined initial and route manifests. Files available only on demand require a route download before offline use.
- `externalResources` flags HTTP(S) URLs outside the deployment base, except matching additional URLs.
- `dynamicImports` flags computed expressions such as `import(name)`. Literal imports are followed directly.
- `unreachableAssets` lists initial files without a static path from an HTML page, required file or route entry. Review files loaded by application code before removing them.

Use `warn` to keep generating files. With `error`, findings enter `report.errors`, generation stops, and CLI checks exit with code 1. See [HTML build reports](./cli-and-api.md#html-build-reports).

## Inspect a request

Enable `diagnostics.requests` and activate the new worker. Pass a URL relative to the document or an absolute URL. The default destination represents `fetch()`. Use `document` for navigation.

```ts
import { explainRequest } from 'unplugin-offline/client'

const result = await explainRequest('/docs/main.js?v=3', 'script')
console.log(
  result.ruleIndex,
  result.strategy,
  result.cacheKey,
  result.hit,
  result.reason,
)
const page = await explainRequest('/docs/', 'document')
```

`ruleIndex` is zero-based or `null` for no matching rule. `cache` identifies `precache`, `runtime` or `null`. A `cache-hit` means the current version has a response under `cacheKey`. A network-first strategy still tries the network first. Other reasons include `cache-miss`, `no-cache`, `network-only`, `unmanaged`, `worker-script`, `outside-scope` and `navigation-excluded`. The lookup simulates a full GET without sending traffic, incrementing hits or changing eviction order. Custom handlers, fallback responses and older tabs' caches are outside its scope.

## Vite DevTools

In a project with [Vite DevTools](https://devtools.vite.dev/kit/devtools-plugin), set `Offline({ devtools: true })` to register the Offline panel. You can also open `<base>__offline/` on the development or preview server. The panel reads the active registration for the current origin and scope and displays the version, update status, cache hits, and file sizes. The development server skips worker installation. To inspect the playground cache, run `pnpm play`, visit the home page, and open `/demo/__offline/` on the same origin.

---

[Verify offline behavior](./verification.md) · [Local development](./development.md)
