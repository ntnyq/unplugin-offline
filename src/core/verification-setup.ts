import type { BrowserContext, Page } from 'playwright'
import { routePath } from './channel'
import { parseSize } from './options'

/**
 * Optional preparation steps executed before the offline navigation checks.
 */
export type SetupOptions = {
  /**
   * Download these route groups while online.
   */
  'download-route'?: string[]
  /**
   * Remove these cache entries and verify that downloading restores them.
   */
  'remove-cache'?: string[]
  /**
   * Stop running workers after closing the installation page.
   */
  'cold-start'?: boolean
  /**
   * Origin storage quota in bytes or a size with a unit.
   */
  quota?: string
  /**
   * Hold an edit lock in another tab during an upgrade.
   */
  'multi-tab'?: boolean
  /**
   * Local preview delay in milliseconds.
   */
  latency?: string
  /**
   * Simulated per-response transfer rate in bytes per second.
   */
  bandwidth?: string
  /**
   * Paths that should fail once during the online phase.
   */
  'fail-request'?: string[]
}

/**
 * @param settings - Requested preparation steps.
 * @param engines - All selected browser engines.
 * @param remote - Whether a remote deployment supplies the responses.
 * @param upgrade - Whether an earlier local build will be installed first.
 */
export function validateSetup(
  settings: SetupOptions,
  engines: string[],
  remote: boolean,
  upgrade: boolean,
) {
  if (settings['multi-tab'] === true && !upgrade) {
    throw new Error('--multi-tab requires --upgrade-from')
  }

  if (
    (settings['cold-start'] === true || settings.quota !== undefined) &&
    engines.some(engine => engine !== 'chromium')
  ) {
    throw new Error('--cold-start and --quota require Chromium only')
  }

  if (
    remote &&
    [settings.latency, settings.bandwidth, settings['fail-request']].some(
      value => value !== undefined,
    )
  ) {
    throw new Error(
      '--latency, --bandwidth and --fail-request require a local target directory',
    )
  }
}

/**
 * @param page - Blank page used to configure Chromium before installation.
 * @param url - Installation URL identifying the storage origin.
 * @param quota - Requested quota, including the zero-byte case.
 */
async function limitStorage(page: Page, url: string, quota: string) {
  const session = await page.context().newCDPSession(page)

  await session.send('Storage.overrideQuotaForOrigin', {
    origin: new URL(url).origin,
    quotaSize: parseSize(quota),
  })
}

/**
 * @param context - Chromium context with all application pages closed.
 * @returns Once workers stop, the next offline navigation starts a new instance.
 */
export async function stopWorkers(context: BrowserContext) {
  const blank = await context.newPage()

  try {
    const session = await context.newCDPSession(blank)

    await session.send('ServiceWorker.enable')
    await session.send('ServiceWorker.stopAllWorkers')
  } finally {
    await blank.close()
  }
}

/**
 * @param page - Online controlled page.
 * @param route - Full deployment path, or omit to restore the initial group.
 * @param timeout - Maximum silence on the message port in milliseconds.
 * @returns Active version identifier after a completed download.
 */
async function download(
  page: Page,
  route: string | undefined,
  timeout: number,
) {
  return page.evaluate(
    async args => {
      const worker = navigator.serviceWorker.controller

      if (!worker) {
        throw new Error('Missing Service Worker controller')
      }

      const { port1, port2 } = new MessageChannel()

      try {
        return await new Promise<string>((resolve, reject) => {
          const expire = () => reject(new Error('Offline download timed out'))
          let timer = setTimeout(expire, args.timeout)

          port1.addEventListener(
            'message',
            ({
              data,
            }: {
              data: {
                heartbeat?: boolean
                error?: string
                version: string
                progress?: { status: string }
              }
            }) => {
              clearTimeout(timer)

              if (data.heartbeat === true) {
                timer = setTimeout(expire, args.timeout)
              } else if (data.error !== undefined) {
                reject(new Error(data.error))
              } else if (data.progress?.status !== 'completed') {
                reject(new Error('Offline download did not complete'))
              } else {
                resolve(data.version)
              }
            },
          )
          port1.start()
          worker.postMessage(
            {
              type: 'unplugin-offline:cache',
              action: 'download',
              route: args.route,
              heartbeat: true,
            },
            [port2],
          )
        })
      } finally {
        port1.close()
      }
    },
    { route, timeout },
  )
}

/**
 * @param page - Controlled installation page.
 * @param scope - Active registration scope.
 * @param version - Current precache version, excluding runtime and older caches.
 * @param paths - Output-relative assets to remove.
 * @returns Exact keys to check after the recovery download.
 */
async function removeCached(
  page: Page,
  scope: string,
  version: string,
  paths: string[],
) {
  return page.evaluate(
    async args => {
      const keys = (await caches.keys()).filter(
        key =>
          key.startsWith(`unplugin-offline:[${JSON.stringify(args.scope)},`) &&
          key.endsWith(`:${args.version}`),
      )
      const name = keys[0]

      if (name === undefined || keys.length !== 1) {
        throw new Error('Expected one active precache')
      }

      const cache = await caches.open(name)
      const urls = [
        ...new Set(
          args.paths.map(
            path => new URL(path.replace(/^\//, ''), args.scope).href,
          ),
        ),
      ]

      await Promise.all(
        urls.map(async url => {
          if (
            url === navigator.serviceWorker.controller?.scriptURL ||
            !(await cache.delete(url, { ignoreVary: true }))
          ) {
            throw new Error(`Cannot remove cached resource: ${url}`)
          }
        }),
      )

      return {
        name,
        urls,
      }
    },
    { scope, version, paths },
  )
}

/**
 * @param page - Controlled page after any upgrade.
 * @param settings - Route downloads and optional cache recovery checks.
 * @param timeout - Worker response timeout in milliseconds.
 */
export async function prepareCache(
  page: Page,
  settings: SetupOptions,
  timeout: number,
) {
  const paths = settings['remove-cache'] ?? []
  const groups = settings['download-route'] ?? []

  if (!paths.length && !groups.length) {
    return
  }

  const scope = await page.evaluate(
    async () => (await navigator.serviceWorker.ready).scope,
  )
  const routes = new Set(groups.map(group => routePath(group, scope)))

  async function populate() {
    let version = ''

    for (const route of routes) {
      // Serialize route downloads so one failed group stops preparation.
      // oxlint-disable-next-line no-await-in-loop
      version = await download(page, route, timeout)
    }

    return version
  }

  const version = await populate()

  if (paths.length) {
    const removed = await removeCached(
      page,
      scope,
      version || (await download(page, undefined, timeout)),
      paths,
    )

    await download(page, undefined, timeout)
    await populate()
    await page.evaluate(async ({ name, urls }) => {
      await Promise.all(
        urls.map(async url => {
          if (!(await caches.match(url, { cacheName: name }))) {
            throw new Error(`Cache recovery failed: ${url}`)
          }
        }),
      )
    }, removed)
  }
}

/**
 * @param first - Controlled tab using the previous build.
 * @returns A second tab holding the same shared edit lock as setUpdateBlocked.
 * The blocked notification releases the lock so the upgrade can finish.
 */
export async function editingTab(first: Page) {
  const tab = await first.context().newPage()

  await tab.goto(first.url())
  await tab.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    const controller = navigator.serviceWorker.controller

    if (!controller || !('locks' in navigator)) {
      throw new Error(
        'Multi-tab verification requires a controlled tab and Web Locks',
      )
    }

    await new Promise<void>((resolve, reject) => {
      navigator.locks
        .request(
          `unplugin-offline:${registration.scope}`,
          { mode: 'shared' },
          () =>
            new Promise<void>(release => {
              navigator.serviceWorker.addEventListener('message', event => {
                if (
                  event.data === 'unplugin-offline:blocked' &&
                  navigator.serviceWorker.controller === controller
                ) {
                  document.documentElement.dataset['offlineBlocked'] = 'yes'
                  release()
                }
              })
              resolve()
            }),
        )
        .catch(reject)
    })
  })

  return tab
}

/**
 * @param page - First online tab, before the worker is registered.
 * @param url - Deployment URL.
 * @param quota - Optional Chromium quota for the isolated origin.
 */
export async function installPage(page: Page, url: string, quota?: string) {
  if (quota !== undefined) {
    await limitStorage(page, url, quota)
  }

  // Installation errors can arrive before goto resolves. Fail promptly on
  // the final cacheError, allowing recoverable quota notifications to retry.
  await page.addInitScript(() => {
    navigator.serviceWorker.addEventListener(
      'message',
      (event: MessageEvent<{ type?: string; value?: unknown } | null>) => {
        if (
          event.data?.type === 'cacheError' &&
          !navigator.serviceWorker.controller
        ) {
          Reflect.set(window, '__offlineInstallError', String(event.data.value))
        }
      },
    )
  })

  try {
    await page.goto(url)
    await page.waitForFunction(() => {
      const failure: unknown = Reflect.get(window, '__offlineInstallError')

      if (typeof failure === 'string') {
        throw new Error(failure)
      }

      return navigator.serviceWorker.controller?.state === 'activated'
    })
  } catch (cause) {
    const limit = quota === undefined ? '' : ` with --quota ${quota}`

    throw new Error(
      `Service Worker installation failed${limit}: ${String(cause)}`,
      { cause },
    )
  }
}
