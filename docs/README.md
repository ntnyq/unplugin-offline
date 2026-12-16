# unplugin-offline guide

**English** · [简体中文](./README.zh-CN.md) · [Project home](../README.md)

`unplugin-offline` generates a service worker for static sites. After the first successful installation, visitors can reopen pages, refresh routes, and load precached modules offline. The build plugins, Node.js API, and CLI use the same file filters, content hashes, and budget checks. The examples use `/docs/` as the deployment path. The playground uses `/demo/`.

## Getting started

- [Vite quick start](./getting-started.md)
  - [Registration and presets](./getting-started.md#registration-and-presets)
- [Build tools and frameworks](./integrations.md)
  - [Build tools](./integrations.md#build-tools)
  - [Nuxt and Astro](./integrations.md#nuxt-and-astro)
  - [Migrate from vite-plugin-offline](./integrations.md#migrate-from-vite-plugin-offline)
- [CLI and Node.js API](./cli-and-api.md)
  - [CLI](./cli-and-api.md#cli)
  - [Node.js API](./cli-and-api.md#nodejs-api)
  - [Compare builds](./cli-and-api.md#compare-builds)

## Caching

- [Options and cache behavior](./configuration.md)
  - [Versions and integrity checks](./configuration.md#versions-and-integrity-checks)
  - [Navigation fallback and scope](./configuration.md#navigation-fallback-and-scope)
- [Routes and runtime caching](./caching.md)
  - [Additional URLs and dynamic pages](./caching.md#additional-urls-and-dynamic-pages)
  - [Offline audio and video](./caching.md#offline-audio-and-video)
  - [Download order and request strategies](./caching.md#download-order-and-request-strategies)

## Client

- [Registration and updates](./client.md)
  - [Manual registration](./client.md#manual-registration)
  - [Vue and React](./client.md#vue-and-react)
- [Cache management and updates across tabs](./cache-management.md)
  - [Download controls and events](./cache-management.md#download-controls-and-events)

## Debugging and testing

- [Service worker extensions and debugging](./debugging.md)
  - [Vite DevTools](./debugging.md#vite-devtools)
- [Verify offline behavior](./verification.md)
  - [Route scenarios](./verification.md#route-scenarios)
  - [Upgrade checks and reports](./verification.md#upgrade-checks-and-reports)
- [Local development](./development.md)
  - [Repository layout](./development.md#repository-layout)
  - [Run the playground](./development.md#run-the-playground)
  - [Run checks](./development.md#run-checks)
  - [Browser tests](./development.md#browser-tests)
