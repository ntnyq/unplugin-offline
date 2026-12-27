# CLI and Node.js API

**English** · [简体中文](./cli-and-api.zh-CN.md) · [Documentation](./README.md)

## CLI

Run these commands after building your site. The directory defaults to `dist`.

```sh
pnpm exec unplugin-offline report dist --base /docs/ --json
pnpm exec unplugin-offline generate dist --base /docs/ --max-total-size 10MB
pnpm exec unplugin-offline check dist --base /docs/ --max-total-size 10MB
```

- `report` previews the manifest and checks budgets. Add `--json` to print the complete report to standard output.
- `generate` updates the HTML and service worker in the output directory. Subsequent runs replace only registration scripts marked by this tool. Generation stops if it encounters a custom service worker or a report with the same filename but no generator marker. Move any unmarked reports from older versions out of the output directory before upgrading.
- `check` recomputes the expected output with the same options. It checks for missing or stale files, registration issues, and budget violations. It exits with code 1 on failure. Use [`verify`](./verification.md) to test offline behavior in a browser.

All four commands accept `--config offline.json`. Keep the file outside the output directory and use the same options as the plugin. The CLI validates field names, types, and nested options. Errors include the filename and field path. Command-line flags take precedence. Other flags include `--cache-name`, `--sw`, `--no-inject`, and `--max-file-size`.

## HTML build reports

Set `report: 'html'` to generate `offline-report.html`. The plugin reserves this filename, excludes it from the precache and replaces only marked reports. For a CI artifact outside the site, pass `--html` to `report`, `check` or a successful `generate`. Both `report` and `check` write the artifact even on budget or dependency failures. `--json` still prints JSON to stdout.

```sh
pnpm exec unplugin-offline report dist --config offline.json --html artifacts/build.html
pnpm exec unplugin-offline check dist --previous previous.json --html artifacts/check.html --json
```

Open the standalone file offline. The treemap shows up to 32 largest resources by known bytes. Totals count each URL once across initial and on-demand caches. Tables show route sharing, budget usage, identical local files, exclusions and [dependency findings](./debugging.md#dependency-checks). With `--previous`, the report compares initial bytes and estimates download and reuse.

## Node.js API

Preview the manifest with `reportOffline`, check the budget, and call `generateOffline` to write the files. Run `checkOffline` with the same options to validate the result. For assets already in memory, use `buildOffline` directly.

```ts
import {
  buildOffline,
  checkOffline,
  generateOffline,
  reportOffline,
} from 'unplugin-offline/core'
import type { Options } from 'unplugin-offline/core'

const options: Options = {
  base: '/docs/',
  cacheName: 'docs',
  navigateExclude: ['admin'],
  precache: {
    include: ['**/*.{html,js,css,svg,woff2}'],
    exclude: ['admin/**'],
    required: ['index.html'],
    maxFileSize: '2MB',
    maxTotalSize: '10MB',
    maxEntries: 150,
  },
  update: { strategy: 'prompt', checkInterval: '30m' },
  report: 'json',
}

const preview = await reportOffline('dist', options)
if (preview.errors.length) {
  throw new Error(preview.errors.join('\n'))
}
await generateOffline('dist', options)
const { errors } = await checkOffline('dist', options)

// For in-memory builds, merge the returned files into the asset map before publishing.
const assets = new Map([['index.html', '<body>Home</body>']])
const { files, report } = await buildOffline(assets)
```

`reportOffline` and `checkOffline` only read files. `generateOffline` and `buildOffline` throw if the manifest is empty, a required file is missing, or a budget is exceeded. The report lists the URL, SHA-256 digest, and byte count of each file, along with the total size, largest file, reasons for exclusions, and missing files.

## Compare builds

Save the JSON report from the previous release and pass it to `--previous` after the next build.

```sh
pnpm exec unplugin-offline report dist --json > previous.json
# Run after the next build.
pnpm exec unplugin-offline report dist --previous previous.json --json
```

The core API and plugins accept a `previousReport` object. You can also call `compareReports(previous, current, incremental)` directly. The result lists added, changed, and removed URLs. It estimates `downloadSize` and `reusedSize` in original file bytes, assuming a successful previous installation and an intact cache for the same app and scope. With incremental reuse disabled, the download includes the entire initial precache. The baseline report has no effect on the version identifier.

---

[Options and cache behavior](./configuration.md) · [Verify offline behavior](./verification.md)

## Build hooks

Pass `hooks` to a bundler plugin or the Node.js API. The CLI JSON schema excludes callbacks. The generator awaits each hook in order.

```js
import { generateOffline } from 'unplugin-offline/core'

await generateOffline('dist', {
  hooks: {
    beforeBuild: files => console.log(files.length),
    transformManifest: (selected, available) =>
      available.includes('help.html') ? [...selected, 'help.html'] : selected,
    afterBuild: report => console.log(report.version),
    onError: error => console.error(error),
  },
})
```

`beforeBuild` receives sorted output paths. `transformManifest` runs after filtering and before hashing. Return initial precache paths from `available`, which includes files outside `include` and omits excluded files. The generator deduplicates and sorts the result, applies required-file checks and budgets, and resolves route groups separately. Use deterministic callbacks for generation, reports and stale-output checks.

`afterBuild` receives a copy of the final analysis before files are written or compared. `onError` observes errors thrown during analysis, generation checks or callbacks. The error propagates after the handler returns.

## Compression estimates

Enable `compression: true` in plugin options, the Node.js API or a CLI JSON configuration file. The default is `false` to avoid extra build work.

```js
import { reportOffline } from 'unplugin-offline/core'

const report = await reportOffline('dist', { compression: true })
console.log(report.compression?.initial)
console.table(report.compression?.files)
```

Each size pair contains `gzip` and `brotli` bytes. The generator compresses each local file independently after registration injection, using the default gzip level and Brotli quality 4. The compression section contains `initial`, complete route groups in `routes`, individual URLs in `files`, and `total` across all unique local URLs. Additional resources without local bytes are omitted. Shared files count in each applicable route and only once in the total.

The CLI summary displays initial estimates. JSON and HTML reports include the breakdown. Compression analysis leaves worker bytes, cache versions and original-size budgets unchanged. Actual transfer sizes depend on server settings.
