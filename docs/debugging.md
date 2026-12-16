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

## Vite DevTools

In a project with [Vite DevTools](https://devtools.vite.dev/kit/devtools-plugin), set `Offline({ devtools: true })` to register the Offline panel. You can also open `<base>__offline/` on the development or preview server. The panel reads the active registration for the current origin and scope and displays the version, update status, cache hits, and file sizes. The development server skips worker installation. To inspect the playground cache, run `pnpm play`, visit the home page, and open `/demo/__offline/` on the same origin.

---

[Verify offline behavior](./verification.md) · [Local development](./development.md)
