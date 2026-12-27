# Options and cache behavior

**English** · [简体中文](./configuration.zh-CN.md) · [Documentation](./README.md)

| Option                                                 | Default                           | Behavior                                                                                                                                                                             |
| ------------------------------------------------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `base`                                                 | `/` or the build tool’s base path | Accepts a same-origin absolute path, `./`, or an empty string. If you use a CDN, specify the same-origin site path explicitly.                                                       |
| `cacheName`                                            | `unplugin-offline`                | Identifies the cache together with the registration scope and version.                                                                                                               |
| `serviceWorkerFileName`                                | `sw.js`                           | JavaScript filename at the deployment root.                                                                                                                                          |
| `preset`                                               | None                              | Choose `'offline-first'` or `'minimal'`.                                                                                                                                             |
| `rangeRequests`                                        | `false`                           | Serves single byte ranges from complete cached responses.                                                                                                                            |
| `injectRegister`                                       | `true`                            | Injects registration into selected HTML files. Regeneration removes old registration markers from deselected pages. Accepts `true`, `'inline'`, `'script'`, `'module'`, and `false`. |
| `precache.include` / `exclude`                         | `['**/*']` / `[]`                 | Matches paths relative to the output directory. Exclusions take precedence. Hidden files are skipped by default.                                                                     |
| `precache.excludeSourceMaps`                           | `true`                            | Exclude `.map` files from the initial manifest and route groups even with custom exclusions. Set to `false` to apply ordinary filters.                                               |
| `precache.additional`                                  | `[]`                              | Adds same-origin URLs with optional revisions, byte counts, and SHA-256 digests.                                                                                                     |
| `precache.required`                                    | `[]`                              | Lists file paths that must appear in the manifest.                                                                                                                                   |
| `precache.publicDir`                                   | `true`                            | Includes public assets copied by Vite.                                                                                                                                               |
| `precache.incremental`                                 | `true`                            | Reuses responses with unchanged digests from the previous version of the same app during installation.                                                                               |
| `precache.maxFileSize` / `maxTotalSize` / `maxEntries` | Unlimited                         | `maxEntries` accepts a nonnegative safe integer. Original file sizes accept bytes or strings with B, KB, MB, or GB using powers of 1024.                                             |
| `precache.routeBudgets`                                | Unlimited                         | Sets `maxFileSize`, `maxTotalSize` and `maxEntries` per complete route group.                                                                                                        |
| `precache.retry`                                       | Disabled                          | Sets per-file attempt count, initial delay, backoff, and maximum wait. See [Download retries](./cache-management.md#download-retries).                                               |
| `strategy`                                             | `cache-first`                     | Sets one of five request strategies for precached pages and static assets. Override it with `rules`.                                                                                 |
| `runtimeCaching`                                       | `false`                           | Accepts `'assets'`, `'same-origin'`, or an options object. A failed cache write still returns the network response.                                                                  |
| `runtimeCaching.maxTotalSize`                          | Unlimited                         | Caps decoded runtime response bytes using least recently used eviction.                                                                                                              |
| `rules[].cache`                                        | Global settings                   | An object enables a dedicated runtime cache. `false` skips runtime caching for this rule. See [Per-rule caching](./caching.md#per-rule-caching).                                     |
| `runtimeCaching.includeOutsideScope`                   | `false`                           | Allow same-origin static assets outside the scope in `assets` mode, subject to `destinations`.                                                                                       |
| `navigateFallback`                                     | `index.html` if present           | Tries the requested page or directory index before the fallback file when offline. Set to `false` to disable.                                                                        |
| `navigateExclude`                                      | `[]`                              | Skips navigation handling for paths and their descendants, for example `['admin']`. Use `precache.exclude` to exclude files too.                                                     |
| `update`                                               | `'prompt'`                        | Waits for user confirmation or for old pages to close. `'auto'` activates immediately after installation. An object enables update checks, events, and automatic reloads.            |
| `update.preserveRoutes`                                | `false`                           | Installs current assets for fully cached routes that still exist in the new version.                                                                                                 |
| `report`                                               | `false`                           | `true` prints a summary. `'json'` writes `offline-report.json`, replacing only reports with this tool’s generator marker.                                                            |

## Versions and integrity checks

The version depends on the selected files’ contents, runtime configuration, and service worker code. During installation, incremental reuse, and route downloads, the worker checks the HTTP status, original byte count, and SHA-256 digest of build assets. Rewriting deployed HTML, scripts, or styles on the server breaks verification. If installation fails, the worker waits for pending writes to finish and removes the newly created cache. The previous version stays active.

On activation, the worker records which cache versions open pages still use. Those pages can load previously cached dynamic modules offline until they reload and switch to the new version. Later activations remove versions that no pages use. Keep old assets on the server if existing pages may still need to download them on demand.

## Navigation fallback and scope

Relative `navigateFallback` paths must refer to files in the initial manifest. A same-origin absolute path such as `/shared/offline.html` automatically joins the manifest and can include a query string. Matching local or `precache.additional` entries are downloaded once. A fallback hosted outside the build must return a cacheable HTTP 200 response during installation. If it changes independently, update its `revision` or `integrity` in `precache.additional`. Run `verify` against a deployment that serves the shared path.

For an app at `/app/`, set `runtimeCaching: { includeOutsideScope: true, destinations: ['image'] }` to cache a same-origin `/shared/logo.png` on demand. The worker uses the browser request destination. Ordinary fetches and navigations outside the scope stay excluded.

---

[Routes and runtime caching](./caching.md) · [Registration and updates](./client.md)
