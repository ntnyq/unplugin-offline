# unplugin-offline

[English](./README.md) · **简体中文**

为静态站点生成原生 Service Worker。首次联网安装成功后，用户可以断网重开页面、刷新路由并加载预缓存的动态模块。

## 安装

构建环境需要 Node.js 22.22.0 或更高版本。

```sh
pnpm add -D unplugin-offline
```

## 文档

- **项目接入** · [Vite 快速上手](https://github.com/ntnyq/unplugin-offline/blob/main/docs/getting-started.zh-CN.md) · [构建工具与框架](https://github.com/ntnyq/unplugin-offline/blob/main/docs/integrations.zh-CN.md) · [CLI 与 Node.js API](https://github.com/ntnyq/unplugin-offline/blob/main/docs/cli-and-api.zh-CN.md)
- **缓存配置** · [选项与缓存行为](https://github.com/ntnyq/unplugin-offline/blob/main/docs/configuration.zh-CN.md) · [路由与运行时缓存](https://github.com/ntnyq/unplugin-offline/blob/main/docs/caching.zh-CN.md)
- **客户端** · [注册与更新](https://github.com/ntnyq/unplugin-offline/blob/main/docs/client.zh-CN.md) · [缓存管理和多标签页更新](https://github.com/ntnyq/unplugin-offline/blob/main/docs/cache-management.zh-CN.md)
- **调试与测试** · [自定义 Service Worker 和调试](https://github.com/ntnyq/unplugin-offline/blob/main/docs/debugging.zh-CN.md) · [浏览器离线验收](https://github.com/ntnyq/unplugin-offline/blob/main/docs/verification.zh-CN.md) · [本地开发与验收](https://github.com/ntnyq/unplugin-offline/blob/main/docs/development.zh-CN.md)

[完整文档目录](https://github.com/ntnyq/unplugin-offline/blob/main/docs/README.zh-CN.md)

## 致谢

感谢 [vite-plugin-offline](https://www.npmjs.com/package/vite-plugin-offline) 为本项目提供设计灵感。

## 许可证

[MIT](./LICENSE) © 2026 [ntnyq](https://github.com/ntnyq)
