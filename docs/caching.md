# Routes and runtime caching

**English** · [简体中文](./caching.zh-CN.md) · [Documentation](./README.md)

Install the two optional parsers in your build project when using `precache.routes` to analyze HTML, CSS, or JavaScript dependencies. Basic precaching and runtime caching work without them.

```sh
pnpm add -D css-tree@^3.2.1 es-module-lexer@^3.0.6
```

Use `precache.include` for files the home page needs and group other assets by route. This configuration precaches the home page and shared styles during installation. The worker downloads the resources for `settings` and `guide` when the browser navigates to those routes.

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

- `include` selects files for installation. It matches all non-hidden files by default. For on-demand downloads, narrow the list while keeping shared modules, styles, and fonts needed by the home page. Top-level precache budgets and `required` apply to the initial precache manifest.
- `routes` maps paths relative to the deployment directory to globs or regular expressions that match output files. Exclusions take precedence. Generation fails if a route matches no files. Explicitly include paths constructed at runtime.
- When a controlled page navigates to a matching document, the worker downloads the rest of the route group in the background. For client-side routing, call `downloadOffline('settings')` and wait for it to finish before going offline.
- Runtime caching is off by default. `maxAge` accepts milliseconds or strings ending in `s`, `m`, `h`, or `d`. Entries expire relative to the last write. Cache reads, writes, and queries remove expired entries. When the cache exceeds `maxEntries`, the worker evicts the least recently used entries. Cache hits preserve the original expiration time.

The plugin follows relative and root-relative imports in JS and MJS files, including dynamic imports with literal paths. It also follows scripts, inline modules, stylesheets, inline styles, responsive image candidates, video posters, and other media references in HTML. It resolves CSS `@import` and `url()` references recursively to collect local fonts and images.

Vite, Rollup, Rolldown, and esbuild also provide chunk metadata. The generated worker retains the chunk relationships for each route so `check` and `report` can reconstruct the manifest from the output directory.

## Route discovery

Set `precache.discoverRoutes: true` to scan HTML outputs. The root `index.html` stays outside discovery. With `base: '/docs/'`, `guide/index.html` creates the group `/docs/guide` and `about.html` creates `/docs/about.html`. Navigate to `/docs/guide/` with the trailing slash to load the directory index. Discovery leaves `precache.include` unchanged. Narrow it to keep route files out of the initial download. Install the optional parsers above.

To include Vite page chunks, enable `build.manifest` and pass its output path. Set `html: false` to read only the manifest.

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

The Vite reader uses the source path or manifest key. It recognizes HTML entries and files under `pages/` with Vue, Svelte, Astro, JS, JSX, TS or TSX extensions. For example, `src/pages/guide/index.vue` maps to `guide`. The reader follows static and dynamic chunk links and collects CSS and assets. Parameterized paths such as `pages/[id].vue` need concrete mappings.

Other frameworks can emit a JSON file like the following. Set `discoverRoutes: { manifest: 'routes.json' }` and keep the file in the build output for subsequent `check` and `report` commands. Values are literal output paths.

```json
{
  "routes": {
    "products/42": ["products/42/index.html", "assets/product.js"],
    "editor": ["assets/editor.js", "images/toolbar.svg"]
  }
}
```

Files discovered for the same route are merged. Explicit `precache.routes` replace discovered entries for the same normalized path. Excluded files are skipped, and groups with no remaining files are omitted. Keep the manifest readable by the plugin. Use `include` to keep it out of the initial cache. Check `report.routes` and `report.routeStats` before [testing a route offline](./verification.md#online-preparation-and-faults).

## Route budgets and download estimates

Keys in `precache.routeBudgets` follow the same path rules as `routes`. Generation fails for unknown routes, duplicate normalized budget keys, or exceeded limits. Each budget counts the full dependency graph once per file. A shared file counts toward each route that needs it. Changing only the budgets leaves the version unchanged.

The build summary and JSON report list statistics by deployment path. For example, `report.routeStats['/docs/settings']` contains the file count (`files`), original bytes (`totalSize`), bytes shared with the initial precache (`sharedSize`), and their difference (`downloadSize`). The estimate assumes a complete initial precache and no other downloaded routes.

## Runtime cache capacity

`runtimeCaching.maxTotalSize` accepts nonnegative bytes or strings ending in B, KB, MB, or GB in powers of 1024. The default is unlimited. Only decoded response bodies in the current version’s runtime cache count. A response exceeding either byte limit reaches the page without displacing cached entries. On writes, the worker removes expired entries first, then evicts the least recently used URLs until both count and size limits are met.

## Per-rule caching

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

The first matching rule wins. Omit `cache` to use the global runtime cache. An object (including `{}`) enables a separate cache even if global runtime caching is off. In this example, public API responses and images have independent eviction order and capacity. Both inherit the 2 MB file limit. Override `maxFileSize`, `maxTotalSize`, `maxEntries`, and `maxAge` as needed. Each cache applies its own limits, so combined usage can exceed the configured global value.

`cache: false` skips runtime reads and writes for that rule. Precache handling, same-origin checks, and scope restrictions still apply. Use `network-only` for private endpoints. Both `getCacheInfo()` and `clearCache()` include all rule caches.

## Keeping routes across updates

By default, download on-demand routes again after activation. With `update.preserveRoutes`, installation checks the last activated version’s route manifests and cache. A route qualifies when all its old files are present and its path still exists. Workers that did not record route membership provide no routes to migrate.

Installation uses the new manifest and processes shared files once. Incremental reuse verifies unchanged files and downloads new or changed ones. With `precache.incremental: false`, the worker still preserves routes and fetches their files from the network. A failed migration aborts installation and leaves the old version active.

## Additional URLs and dynamic pages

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

`precache.additional` fetches same-origin resources during installation. The two URLs above resolve to `/docs/data.json?lang=zh` and `/shared/catalog.json`. The build makes no network requests for these resources. Each URL counts toward `maxEntries`. If you specify `size`, the original byte count contributes to file and total size budgets, download progress, and incremental reports. If you omit it, reports count zero bytes. Call `getCacheInfo()` after installation to see the actual size. An explicit `size: 0` requires an empty response body.

To calculate the integrity digest, use a local file whose contents match the deployed response body exactly.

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

Installation requires a complete, cacheable HTTP 200 response. Downloads, reuse, and background updates all verify the declared size and SHA-256 digest. A mismatch blocks installation of the new version and leaves the active version running.

With incremental reuse enabled, the worker attempts reuse only when both the URL and a nonempty revision match. If you omit `revision`, the worker uses `integrity` as the revision. If you omit both, each new installation fetches the resource again. If the local manifest already includes the URL, the build asset’s digest takes precedence.

The plugins and Node.js API accept regular expressions for `include`, `exclude`, `priority`, `routes`, and `rules[].pattern`. Use globs in CLI JSON configuration.

- `'assets'` covers in-scope scripts, stylesheets, images, fonts, audio, video, web app manifests, workers, and shared workers. Use `destinations` to override the default list. With runtime caching enabled, explicit `rules` can include other requests, such as the public API in the example.
- `navigations: true` caches dynamic pages that users visit. Navigations outside the manifest try the network first by default. Offline, the worker looks up the full URL including the query string, then tries a precached page, a directory index, and the navigation fallback in order. Use `navigateExclude` to skip paths.
- `runtimeCaching: 'same-origin'` includes pages and all same-origin GET requests from controlled pages by default, including endpoints outside the scope. To limit entries or age, use `{ mode: 'same-origin', maxEntries: 50, maxAge: '1d' }`. Caches are separate by app and version. Users switching accounts can still share a cache. Use `network-only` for private endpoints or match only public endpoints suitable for offline use.
- The runtime cache stores complete HTTP 200 responses only. It skips redirects, `Cache-Control: no-store`, and `Vary: *`. `runtimeCaching.maxFileSize` limits the decoded size of each response. If the response exceeds the limit, the page still receives the network response.

## Offline audio and video

Enable `rangeRequests: true` to serve a single byte range from a fully cached resource. Supported forms include `Range: bytes=100-199`, `bytes=100-`, and `bytes=-100`. A hit returns HTTP 206 with `Accept-Ranges`, `Content-Range`, and `Content-Length`. An unsatisfiable range returns HTTP 416. The worker forwards multiple ranges, malformed ranges, and requests with `If-Range` to the server.

Precache the media file or populate the runtime cache with a full GET request. Partial responses never populate the full-file cache. Serving a range requires reading the entire body, so set `precache.maxFileSize` and `runtimeCaching.maxFileSize` according to your media sizes.

## Download order and request strategies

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

- `priority` orders the initial precache. HTML, CSS, and JavaScript come first by default. `concurrency` defaults to 6 downloads per batch. When the browser reports data saver mode or a 2G connection, the worker downloads files serially and skips idle prefetching.
- `idleRoutes` defaults to an empty list. Both the injected registration script and `registerOffline()` ask the worker to download configured routes in sequence when the page is idle. To ensure a route is ready before going offline, explicitly await `downloadRoute()`.
- The first matching entry in `rules` wins. All specified path, extension, and destination conditions in a rule must match. `pattern` accepts a glob or regular expression relative to the deployment path. Same-origin paths outside the scope retain their leading slash. Matching ignores query strings. Omit the dot in `extensions`. `destinations` matches `Request.destination`, where an empty string matches ordinary `fetch()` requests.
- `networkTimeout` accepts milliseconds or durations ending in `s`, `m`, or `h`. A rule can override the global timeout. Timeouts count as network failures. When no rule matches, precached pages, their directory indexes, and static assets use `strategy`, which defaults to `cache-first`. While a new version waits for activation, pages and scripts with unchanged filenames continue using the active version. Navigations outside the manifest default to `network-first`.
- `fallbacks` maps request destinations to files in the initial precache. When the network and requested cache entry are unavailable, the worker tries the destination fallback, then the navigation fallback if applicable. It returns 503 when neither is available. `network-only` returns the network result or propagates the error directly.

| Strategy                 | Request behavior                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `cache-first`            | Return a cache hit immediately. On a miss, try the network.                                                                           |
| `network-first`          | Try the network, then read the cache on failure or timeout.                                                                           |
| `stale-while-revalidate` | Return a cached response immediately and refresh it in the background. Manifest assets must still match the current version’s digest. |
| `network-only`           | Bypass the worker’s cache and offline fallbacks.                                                                                      |
| `cache-only`             | Use only cached responses and fallback files. A miss never triggers a network request.                                                |

If a runtime write raises `QuotaExceededError`, the worker notifies the page, clears the runtime cache for the same app and scope, and retries once. It preserves the precache and historical versions. If the retry fails, the worker reports the error and still returns the network response to the page.

---

[Options and cache behavior](./configuration.md) · [Cache management and updates across tabs](./cache-management.md)

## Cross-origin runtime caching

List exact HTTP or HTTPS origins, including any non-default port. Wildcards, user information and paths are rejected. The default list is empty. Only enable this for public resources. The destination filter also applies to same-origin requests.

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

The CDN must allow your site through CORS. For images use `<img crossorigin="anonymous" ...>`. The empty destination matches `fetch()`. The worker bypasses requests with `mode: 'no-cors'`, `credentials: 'include'` or an Authorization header. It stores readable, non-redirected CORS responses with status 200 and skips `private`, `no-store` and visible `Vary: *` responses. The full URL, including its query, identifies the runtime entry. Global strategy and capacity limits apply. Scope-relative `rules` only match same-origin requests.

## Offline request queue

Enable [queue management](./client.md#request-queue) only for anonymous writes that the server can safely retry. The queue requires IndexedDB and Web Locks. Cache cleanup leaves queued writes intact.

## Query parameters and navigation fallbacks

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

`ignoreSearchParams` matches decoded, case-sensitive names. A trailing `*` matches a prefix. A bare `*` is invalid. The worker tries exact manifest URLs first. For same-origin cache lookup and runtime writes, it removes all occurrences of matching names and keeps the order, duplicate values and encoding of the remaining parameters. Network requests and cross-origin keys retain the original query. Existing static asset matching rules still apply.

For example, `/app/catalog?lang=en&utm_source=email` and `/app/catalog?lang=en&gclid=42` share a runtime key. `lang=fr` stays separate. With `diagnostics.requests` enabled, inspect the key with `explainRequest(url)`. Ignore only parameters that have no effect on content or permissions. Keep signatures, user IDs, locale and version parameters.

`navigateFallbacks` maps deployment-relative prefixes to unencoded files in the initial precache. When a navigation fails and no requested page or directory index is cached, the longest complete path prefix wins. The example uses `users.html` for `/app/admin/users/42`, `admin.html` for `/app/admin/logs`, and `index.html` for `/app/administrator`. Unmatched paths use `fallbacks.document` then `navigateFallback`. Setting `navigateFallback: false` disables the default page while keeping explicit mappings. `navigateExclude` bypasses handling entirely. A missing or excluded target fails generation.
