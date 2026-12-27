import { withDownloadHeartbeat, type CacheInfo } from '../core/channel'
import { manifestPath } from '../core/path'
import {
  estimateGroup,
  updateGroup,
  enqueue,
  getProgress,
  idle,
  install,
  stop,
} from './download'
import { activate, clearVersions } from './history'
import { entryByUrl } from './policy'
import { singleRange } from './range'
import { hitCount, respond, runtime } from './responses'
import {
  cacheKey,
  notify,
  reportError,
  storedSize,
  scope as self,
} from './storage'

/**
 * The generator prepends the configuration to the script. The browser
 * registration supplies the actual scope.
 */
const { entries, version, options, routes } = self.offlineConfig

if (OFFLINE_CUSTOM_REQUESTS && options.scripts.length) {
  self.importScripts(...options.scripts)
}

/**
 * @param request - Request from a controlled page.
 * @returns Whether to handle a full GET or supported range request. Outside the
 *   scope, only manifest entries or permitted same-origin runtime requests
 *   qualify.
 */
function eligible(request: Request) {
  return (
    request.method === 'GET' &&
    request.url !== self.location.href &&
    (request.url.startsWith(self.registration.scope) ||
      (OFFLINE_CUSTOM_REQUESTS && entryByUrl.has(request.url)) ||
      (OFFLINE_RUNTIME && allowOutsideScope(request))) &&
    handlesRange(request)
  )
}

/**
 * @param request - Request outside both the manifest and registration scope.
 * @returns Whether same-origin mode or an explicitly enabled asset type permits
 *   further policy matching.
 */
function allowOutsideScope(request: Request) {
  const settings = options.runtimeCaching

  return (
    settings !== false &&
    (settings.mode === 'same-origin' ||
      settings.outsideAssets?.includes(request.destination) === true) &&
    new URL(request.url).origin === self.location.origin
  )
}

/**
 * @param installing - During installation, probe the edit lock without delaying
 *   the install event.
 */
async function requestActivation(installing = false) {
  if (!options.syncTabs || !('locks' in self.navigator)) {
    await self.skipWaiting()

    return
  }

  const key = `unplugin-offline:${self.registration.scope}`
  const activated = await self.navigator.locks.request(
    key,
    { ifAvailable: true },
    async lock => {
      if (!lock) {
        return false
      }

      await self.skipWaiting()

      return true
    },
  )

  if (!activated) {
    await notify('unplugin-offline:blocked')

    if (!installing) {
      // Wait for the last shared lock to be released, including automatic
      // release when an editing page closes.
      await self.navigator.locks.request(key, () => self.skipWaiting())
    }
  }
}

/**
 * Verify the initial download before requesting activation under the configured
 * update policy.
 */
async function setup() {
  await install()

  if (options.activation === 'auto') {
    await requestActivation(true)
  }
}

/**
 * @param progress - Result for a specific download. Other queries use the
 *   current progress.
 * @returns Cached files, storage usage, and installation completeness for this
 *   version.
 */
async function inspect(progress = getProgress()): Promise<CacheInfo> {
  // Avoid creating an empty cache when inspecting a site after cleanup.
  const requests = (await caches.has(cacheKey))
    ? await (await caches.open(cacheKey)).keys()
    : []
  const paths = requests.filter(request => request.url !== self.location.href)
  const installed = new Set(paths.map(request => request.url))
  const dynamic = (await runtime?.list()) ?? []
  const files = [...paths, ...dynamic].map(request => {
    const entry = entryByUrl.get(request.url)

    return {
      url: request.url,
      size: entry && !entry.additional ? entry.size : storedSize(request),
    }
  })

  return {
    version,
    hits: hitCount(),
    progress,
    files,
    cacheSize: files.reduce((sum, item) => sum + item.size, 0),
    ready: entries.every(entry =>
      installed.has(new URL(entry.url, self.location.href).href),
    ),
    routes: Object.keys(routes),
  }
}

/**
 * @param action - Operation requested by the client or debug panel.
 * @param route - Full route path from the configuration.
 * @returns Cache state after the operation.
 */
async function manage(action: string, route?: string) {
  if (OFFLINE_MANAGEMENT) {
    return handleDownload(action, route)
  }

  if (action === 'clear') {
    await Promise.all([clearVersions(), runtime?.clear()])
  } else if (action !== 'inspect') {
    throw new Error('Download management requires the full worker')
  }

  return inspect()
}

/**
 * @param action - Cache management command available in the full build.
 * @param route - Optional route path.
 * @returns Cache state after the command runs.
 */
async function handleDownload(action: string, route?: string) {
  switch (action) {
    case 'clear':
      stop('cancelled')
      await enqueue(() => Promise.all([clearVersions(), runtime?.clear()]))
      break
    case 'remove':
    case 'download':
      return inspect(await updateGroup(route, action))
    case 'resume':
      return inspect(await updateGroup(route ?? getProgress()?.route))
    case 'pause':
      stop('paused')
      break
    case 'cancel':
      stop('cancelled')
      break
  }

  return inspect()
}

/**
 * @param data - Cache management command from a controlled page.
 * @param port - Reply channel for progress heartbeats.
 * @returns The final cache snapshot.
 */
function cacheTask(
  data: { action: string; route?: string },
  port: MessagePort,
) {
  const task = manage(data.action, data.route)

  return OFFLINE_MANAGEMENT ? withDownloadHeartbeat(data, port, task) : task
}

self.addEventListener('install', event => event.waitUntil(setup()))
self.addEventListener('activate', event => event.waitUntil(activate()))
self.addEventListener('message', event => {
  const data: unknown = event.data
  const port = event.ports[0]

  if (port && isCacheMessage(data)) {
    // Progress polling needs neither a Cache Storage scan nor runtime cache cleanup.
    if (data.action === 'progress') {
      port.postMessage({ progress: getProgress() })

      return
    }

    const result =
      OFFLINE_MANAGEMENT && data.action === 'estimate'
        ? estimateGroup(data.route)
        : cacheTask(data, port)

    event.waitUntil(
      result.then(
        info => port.postMessage(info),
        async (err: unknown) => {
          port.postMessage({ error: String(err) })
          await reportError(err)
        },
      ),
    )
  }

  if (data === 'unplugin-offline:activate') {
    event.waitUntil(requestActivation())
  }

  if (
    OFFLINE_ROUTES &&
    data === 'unplugin-offline:idle' &&
    options.idleRoutes.length
  ) {
    event.waitUntil(idle().catch((err: unknown) => reportError(err)))
  }
})

self.addEventListener('fetch', event => {
  const { request } = event

  if (event.defaultPrevented || !eligible(request)) {
    return
  }

  if (request.mode === 'navigate') {
    const path = manifestPath(new URL(request.url).pathname, options.base)

    if (
      options.navigateExclude.some(
        route => path === route || path.startsWith(`${route}/`),
      )
    ) {
      return
    }

    if (OFFLINE_ROUTES) {
      const route = routes[path] ? path : path.replace(/\/$/, '')

      if (routes[route]) {
        event.waitUntil(
          updateGroup(route).catch((err: unknown) => reportError(err)),
        )
      }
    }
  }

  event.respondWith(respond(event))
})

/**
 * @param data - Message from any same-origin page.
 * @returns Whether the message requests a recognized cache operation.
 */
function isCacheMessage(
  data: unknown,
): data is { action: string; route?: string } {
  return (
    typeof data === 'object' &&
    data !== null &&
    'type' in data &&
    data.type === 'unplugin-offline:cache' &&
    'action' in data &&
    typeof data.action === 'string' &&
    (!('route' in data) ||
      data.route === undefined ||
      typeof data.route === 'string')
  )
}

/**
 * @param request - GET request from a controlled page.
 * @returns Whether the request is a regular GET or a byte range supported by
 *   this build.
 */
function handlesRange(request: Request) {
  return (
    !request.headers.has('range') || (OFFLINE_RANGE && singleRange(request))
  )
}
