# unplugin-offline

**English** · [简体中文](./README.zh-CN.md)

Generate a native service worker for your static site. Once the service worker installs during an online visit, users can reopen pages, reload routes, and load precached modules through dynamic imports while offline.

## Installation

Building your site requires Node.js 22.22.0 or later.

```sh
pnpm add -D unplugin-offline
```

## Documentation

- **Getting started** · [Vite quick start](https://github.com/ntnyq/unplugin-offline/blob/main/docs/getting-started.md) · [Build tools and frameworks](https://github.com/ntnyq/unplugin-offline/blob/main/docs/integrations.md) · [CLI and Node.js API](https://github.com/ntnyq/unplugin-offline/blob/main/docs/cli-and-api.md)
- **Caching** · [Options and cache behavior](https://github.com/ntnyq/unplugin-offline/blob/main/docs/configuration.md) · [Routes and runtime caching](https://github.com/ntnyq/unplugin-offline/blob/main/docs/caching.md)
- **Client** · [Registration and updates](https://github.com/ntnyq/unplugin-offline/blob/main/docs/client.md) · [Cache management and updates across tabs](https://github.com/ntnyq/unplugin-offline/blob/main/docs/cache-management.md)
- **Debugging and testing** · [Service worker extensions and debugging](https://github.com/ntnyq/unplugin-offline/blob/main/docs/debugging.md) · [Verify offline behavior](https://github.com/ntnyq/unplugin-offline/blob/main/docs/verification.md) · [Local development](https://github.com/ntnyq/unplugin-offline/blob/main/docs/development.md)

[Full table of contents](https://github.com/ntnyq/unplugin-offline/blob/main/docs/README.md)

## Credits

Thanks to [vite-plugin-offline](https://www.npmjs.com/package/vite-plugin-offline) for inspiring this project.

## License

[MIT](./LICENSE) © 2026 [ntnyq](https://github.com/ntnyq)
