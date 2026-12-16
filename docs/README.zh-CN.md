# unplugin-offline 使用与开发文档

[English](./README.md) · **简体中文** · [项目首页](../README.zh-CN.md)

为静态站点生成原生 Service Worker。首次联网安装成功后，用户可以断网重开页面、刷新路由并加载预缓存的动态模块。构建插件、Node.js API 和 CLI 共用文件筛选、内容摘要和预算检查逻辑。文档示例以部署路径 `/docs/` 为例，仓库自带的示例应用使用 `/demo/`。

## 项目接入

- [Vite 快速上手](./getting-started.zh-CN.md)
  - [注册方式与预设](./getting-started.zh-CN.md#注册方式与预设)
- [构建工具与框架](./integrations.zh-CN.md)
  - [构建工具](./integrations.zh-CN.md#构建工具)
  - [Nuxt 与 Astro](./integrations.zh-CN.md#nuxt-与-astro)
  - [从 vite-plugin-offline 迁移](./integrations.zh-CN.md#从-vite-plugin-offline-迁移)
- [CLI 与 Node.js API](./cli-and-api.zh-CN.md)
  - [CLI](./cli-and-api.zh-CN.md#cli)
  - [Node.js API](./cli-and-api.zh-CN.md#nodejs-api)
  - [构建版本对比](./cli-and-api.zh-CN.md#构建版本对比)

## 缓存配置

- [选项与缓存行为](./configuration.zh-CN.md)
  - [版本与完整性校验](./configuration.zh-CN.md#版本与完整性校验)
  - [导航回退与作用域](./configuration.zh-CN.md#导航回退与作用域)
- [路由与运行时缓存](./caching.zh-CN.md)
  - [额外 URL 与动态页面](./caching.zh-CN.md#额外-url-与动态页面)
  - [离线音视频](./caching.zh-CN.md#离线音视频)
  - [下载顺序与请求策略](./caching.zh-CN.md#下载顺序与请求策略)

## 客户端

- [注册与更新](./client.zh-CN.md)
  - [手动注册](./client.zh-CN.md#手动注册)
  - [Vue 与 React](./client.zh-CN.md#vue-与-react)
- [缓存管理和多标签页更新](./cache-management.zh-CN.md)
  - [下载控制和事件](./cache-management.zh-CN.md#下载控制和事件)

## 调试与测试

- [自定义 Service Worker 和调试](./debugging.zh-CN.md)
  - [Vite DevTools](./debugging.zh-CN.md#vite-devtools)
- [浏览器离线验收](./verification.zh-CN.md)
  - [路由测试场景](./verification.zh-CN.md#路由测试场景)
  - [升级验收与报告](./verification.zh-CN.md#升级验收与报告)
- [本地开发与验收](./development.zh-CN.md)
  - [目录结构](./development.zh-CN.md#目录结构)
  - [运行示例](./development.zh-CN.md#运行示例)
  - [运行检查](./development.zh-CN.md#运行检查)
  - [浏览器测试](./development.zh-CN.md#浏览器测试)
