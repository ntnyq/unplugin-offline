# Verify offline behavior

**English** · [简体中文](./verification.zh-CN.md) · [Documentation](./README.md)

The `verify` command uses Playwright, an optional dependency. Pass a local static directory or a deployed URL. For a local directory, the command starts a temporary server bound to the loopback interface.

```sh
pnpm add -D playwright
pnpm exec playwright install chromium
pnpm exec unplugin-offline verify dist --base /docs/ --route settings --selector main
pnpm exec unplugin-offline verify https://example.com/docs/ --route guide --json
```

Chromium is the default. Repeat `--browser` with `chromium`, `firefox`, or `webkit` to select engines, or use `--browser all`. Each engine runs in an isolated context. The command opens the home page online and waits for the worker to install and take control. It then clears or disables the HTTP cache, closes the page, and goes offline. It opens and reloads the home page and each `--route` in turn. The local preview server also rejects connections during the offline phase.

The command checks document responses, service worker control, page exceptions, and loading failures for scripts, stylesheets, images, and fonts. After each offline navigation, it performs every `--click` in order and waits for `--selector` to become visible. The default selector is `body`. Set `--timeout` in milliseconds per operation. The default is 15000. Any failed check produces exit code 1.

## Route scenarios

Use `--scenario checks.json` to define interactions and assertions for individual routes. Routes in the file use their own steps. Other routes use the shared flags. Paths resolve relative to the site’s home page. This example checks that the home page displays its main content and that search works offline.

```json
{
  "/": [{ "visible": "main" }],
  "search": [
    { "fill": "#query", "value": "offline" },
    { "click": "#submit" },
    { "visible": "#results li" }
  ]
}
```

## Upgrade checks and reports

```sh
pnpm exec playwright install chromium firefox webkit
pnpm exec unplugin-offline verify dist --base /docs/ --browser all \
  --scenario checks.json --upgrade-from dist-previous \
  --artifacts test-results --junit test-results/offline.xml \
  --html test-results/offline.html --json
```

`--upgrade-from` accepts local directories only. Generate offline assets in both directories using the same scope and script name. The command installs the old build, switches to the new build at the same URL, waits for the controller to change, and runs the offline checks. Identical versions cause the upgrade check to time out. Omit this flag to verify only the current version.

`--json` prints a summary and `cases` for each browser and route. The HTML and JUnit reports record individual results. On failure, `--artifacts` saves screenshots and a Playwright trace for each failing engine. Open a trace with `pnpm exec playwright show-trace test-results/chromium-trace.zip`.

---

[CLI and Node.js API](./cli-and-api.md) · [Local development](./development.md)
