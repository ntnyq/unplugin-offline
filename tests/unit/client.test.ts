import { afterEach, assert, expect, expectTypeOf, it, vi } from 'vitest'
import { withDownloadHeartbeat } from '../../src/core/channel'
import type { CacheInfo } from '../../src/core/channel'

function worker(state: ServiceWorkerState) {
  return Object.assign(new EventTarget(), {
    state,
    postMessage: vi.fn<(data: unknown, ports: MessagePort[]) => void>(),
  })
}

async function browser() {
  vi.useFakeTimers()
  const active = worker('activating')
  const registration = Object.assign(new EventTarget(), {
    scope: 'https://example.org/app/',
    active,
    installing: null,
    waiting: null as ReturnType<typeof worker> | null,
    update: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    unregister: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
  })
  const serviceWorker = Object.assign(new EventTarget(), {
    controller: null as ReturnType<typeof worker> | null,
    register: vi
      .fn<() => Promise<typeof registration>>()
      .mockResolvedValue(registration),
    getRegistration: vi
      .fn<() => Promise<typeof registration | undefined>>()
      .mockResolvedValue(registration),
    ready: Promise.resolve(registration),
  })
  const navigator = { onLine: true, serviceWorker }
  const page = Object.assign(new EventTarget(), {
    navigator,
    location: { reload: vi.fn<() => void>() },
    setInterval,
    clearInterval,
    setTimeout,
  })

  vi.stubGlobal('window', page)
  vi.stubGlobal('navigator', navigator)
  const client = await import('../../src/client')

  return {
    client,
    page,
    serviceWorker,
    registration,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('declines cache operations and edit protection without a registration', async () => {
  const { client, serviceWorker } = await browser()

  serviceWorker.getRegistration.mockResolvedValue(undefined)
  expect(await client.unregisterOffline()).toBe(false)
  expect(await client.resetOffline()).toBe(false)
  await expect(client.getCacheInfo()).rejects.toThrow(
    'No active offline worker',
  )
  await expect(client.estimateDownload()).rejects.toThrow(
    'No active offline worker',
  )
  await expect(client.getDownloadProgress()).rejects.toThrow(
    'No active offline worker',
  )
  await expect(client.setUpdateBlocked(true)).rejects.toThrow(
    'requires a registration',
  )
  expect(serviceWorker.register).not.toHaveBeenCalled()
})

it('accepts cache events only from the controller or the current registration until unsubscribed', async () => {
  const { client, serviceWorker, registration } = await browser()
  const listener = vi.fn<(url: string) => void>()
  const stop = client.onCacheHit(listener)
  const send = (source: ReturnType<typeof worker> | null, value: string) =>
    serviceWorker.dispatchEvent(
      Object.assign(new Event('message'), {
        data: { type: 'cacheHit', value },
        source,
      }),
    )

  serviceWorker.controller = registration.active
  registration.waiting = worker('installed')
  send(null, 'missing')
  send(worker('activated'), 'unrelated')
  send(serviceWorker.controller, 'current')
  send(registration.waiting, 'waiting')
  await vi.advanceTimersByTimeAsync(0)
  stop()
  send(serviceWorker.controller, 'late')
  expect(listener.mock.calls).toStrictEqual([['current'], ['waiting']])
})

it('reports an invalid check interval before registering a worker', async () => {
  const { client, serviceWorker } = await browser()

  await expect(
    client.registerOffline('/app/sw.js', { checkInterval: '0.0001s' }),
  ).rejects.toThrow('Invalid checkInterval: 0.0001s')
  expect(serviceWorker.register).not.toHaveBeenCalled()
})

it('replaces periodic and reconnect checks on registration and stops both on unregister', async () => {
  const { client, page, registration } = await browser()
  const { update } = registration

  await client.registerOffline('/app/sw.js', {
    checkInterval: '1.5s',
    checkOnStart: true,
    checkOnReconnect: true,
  })
  expect(update).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1499)
  expect(update).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1)
  expect(update).toHaveBeenCalledTimes(2)
  page.dispatchEvent(new Event('online'))
  expect(update).toHaveBeenCalledTimes(3)

  await client.registerOffline('/app/sw.js', {
    checkInterval: 3000,
    checkOnReconnect: true,
  })
  vi.advanceTimersByTime(3000)
  expect(update).toHaveBeenCalledTimes(4)
  page.dispatchEvent(new Event('online'))
  expect(update).toHaveBeenCalledTimes(5)
  expect(await client.unregisterOffline()).toBe(true)
  vi.advanceTimersByTime(3000)
  page.dispatchEvent(new Event('online'))
  expect(update).toHaveBeenCalledTimes(5)
})

it('keeps a registration error across network changes and clears it after retry', async () => {
  const { client, page, serviceWorker } = await browser()
  const failure = new Error('Registration rejected')

  serviceWorker.register.mockRejectedValueOnce(failure)
  await expect(client.registerOffline()).rejects.toBe(failure)
  expect(client.getOfflineState().error).toBe(failure)
  page.navigator.onLine = false
  page.dispatchEvent(new Event('offline'))
  expect(client.getOfflineState()).toMatchObject({
    isOnline: false,
    error: failure,
  })
  page.navigator.onLine = true
  page.dispatchEvent(new Event('online'))
  expect(client.getOfflineState().error).toBe(failure)

  await client.registerOffline()
  expect(client.getOfflineState()).toMatchObject({
    isOnline: true,
    error: null,
  })
})

it('publishes changed snapshots once and stops notifying after unsubscribe', async () => {
  const { client, page, registration } = await browser()

  await client.registerOffline()
  const listener = vi.fn<Parameters<typeof client.subscribeOffline>[0]>()
  const event = vi.fn<EventListener>()
  const stop = client.subscribeOffline(listener)

  page.addEventListener('offline:statechange', event)
  expect(listener).toHaveBeenCalledExactlyOnceWith(client.getOfflineState())
  const failure = new Error('Check failed')

  registration.update.mockRejectedValueOnce(failure)
  expect(await client.checkForUpdate()).toBe(false)
  const snapshot = client.getOfflineState()

  expect(snapshot.error).toBe(failure)
  expect(Object.isFrozen(snapshot)).toBe(true)
  expect(listener).toHaveBeenLastCalledWith(snapshot)
  expect(event).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ detail: snapshot }),
  )
  page.dispatchEvent(new Event('online'))
  expect(client.getOfflineState()).toBe(snapshot)
  expect(listener).toHaveBeenCalledTimes(2)
  expect(event).toHaveBeenCalledTimes(1)

  stop()
  expect(await client.checkForUpdate()).toBe(true)
  expect(client.getOfflineState().error).toBeNull()
  expect(listener).toHaveBeenCalledTimes(2)
  expect(event).toHaveBeenCalledTimes(2)
})

it('notifies once per waiting worker and once per transition to an available update', async () => {
  const { client, page, registration } = await browser()
  const event = vi.fn<EventListener>()
  const available = vi.fn<Parameters<typeof client.onUpdateAvailable>[0]>()

  page.addEventListener('app:update', event)
  await client.registerOffline('/app/sw.js', { eventName: 'app:update' })
  const stop = client.onUpdateAvailable(available)
  const first = worker('installed')

  registration.waiting = first
  registration.dispatchEvent(new Event('updatefound'))
  registration.dispatchEvent(new Event('updatefound'))
  expect(event).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      detail: { registration, worker: first },
    }),
  )
  expect(available).toHaveBeenCalledTimes(1)
  registration.waiting = worker('installed')
  registration.dispatchEvent(new Event('updatefound'))
  expect(event).toHaveBeenCalledTimes(2)
  expect(available).toHaveBeenCalledTimes(1)

  registration.waiting = null
  registration.dispatchEvent(new Event('updatefound'))
  registration.waiting = worker('installed')
  registration.dispatchEvent(new Event('updatefound'))
  expect(available).toHaveBeenCalledTimes(2)
  stop()
})

it('skips the first controller and applies a reload override to one activation only', async () => {
  const { client, page, serviceWorker, registration } = await browser()
  const change = () => {
    serviceWorker.controller = registration.active
    serviceWorker.dispatchEvent(new Event('controllerchange'))
  }

  await client.registerOffline('/app/sw.js', { reloadOnActivate: true })
  change()
  expect(page.location.reload).not.toHaveBeenCalled()
  const next = worker('installed')

  registration.waiting = next
  expect(client.activateUpdate({ reload: false })).toBe(true)
  expect(next.postMessage).toHaveBeenCalledExactlyOnceWith(
    'unplugin-offline:activate',
    [],
  )
  registration.waiting = null
  registration.active = next
  next.state = 'activating'
  change()
  expect(page.location.reload).not.toHaveBeenCalled()
  registration.active = worker('activating')
  change()
  registration.active = worker('activating')
  change()
  expect(page.location.reload).toHaveBeenCalledTimes(1)
})

it.each([
  ['getDownloadProgress', 10_000],
  ['downloadOffline', 120_000],
  ['resumeDownload', 120_000],
] as const)(
  'times out %s only after %i ms without a worker reply',
  async (action, timeout) => {
    const { client, registration } = await browser()

    await client.registerOffline()
    vi.advanceTimersByTime(0)
    registration.active.postMessage.mockImplementation((_data, [port]) => {
      port?.close()
    })
    const rejected = vi.fn<(reason: Error) => void>()
    const pending = client[action]().catch(rejected)

    await vi.advanceTimersByTimeAsync(timeout - 1)
    expect(rejected).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await pending
    expect(rejected).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        name: 'TimeoutError',
        message: 'Offline worker timed out',
      }),
    )
  },
)

it('keeps a slow download and a queued resume alive until their own replies', async () => {
  const { client, registration } = await browser()
  const settled = vi.fn<() => void>()

  await client.registerOffline()
  vi.advanceTimersByTime(0)
  const baseline = vi.getTimerCount()

  const info: CacheInfo = {
    version: 'v1',
    hits: 0,
    files: [],
    cacheSize: 0,
    ready: true,
    routes: [],
  }

  const first = new Promise<CacheInfo>(resolve => {
    setTimeout(() => resolve(info), 180_000)
  })
  const queued = first.then(
    () =>
      new Promise<CacheInfo>((_, reject) => {
        setTimeout(() => reject(new Error('Transfer failed')), 150_000)
      }),
  )

  const replies: Promise<void>[] = []
  const reply =
    (task: Promise<CacheInfo>) =>
    (data: unknown, [port]: MessagePort[]) => {
      assert.isDefined(port)
      assert(typeof data === 'object')
      assert(data !== null)
      assert('action' in data)
      replies.push(
        withDownloadHeartbeat(data, port, task).then(
          snapshot => port.postMessage(snapshot),
          (error: unknown) => port.postMessage({ error: String(error) }),
        ),
      )
    }

  registration.active.postMessage
    .mockImplementationOnce(reply(first))
    .mockImplementationOnce(reply(queued))
  const download = client.downloadRoute('slow').finally(settled)
  const resume = client
    .resumeDownload('queued')
    .finally(settled)
    .catch((error: unknown) => error)

  await vi.advanceTimersByTimeAsync(179_999)
  expect(settled).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await expect(download).resolves.toStrictEqual(info)
  await vi.advanceTimersByTimeAsync(149_999)
  expect(settled).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  await expect(resume).resolves.toStrictEqual(
    new Error('Error: Transfer failed'),
  )
  await Promise.all(replies)
  expect(vi.getTimerCount()).toBe(baseline)
})

it('excludes worker-only upgrade options from manual registration', async () => {
  const { registerOffline } = await import('../../src/client')

  expectTypeOf(registerOffline)
    .parameter(1)
    .exclude<undefined>()
    .not.toHaveProperty('preserveRoutes')
})

it.each([
  ['rejects', () => Promise.reject(new Error('unavailable'))],
  ['stalls', () => new Promise<StorageEstimate>(() => {})],
] as const)(
  'estimates scoped route downloads when the storage API %s',
  async (_, getQuota) => {
    const { client, registration, page } = await browser()
    const estimate = {
      missingFiles: 1,
      totalFiles: 2,
      totalSize: 50,
      downloadSize: 40,
      reusedSize: 10,
    }

    Object.assign(page.navigator, {
      storage: { estimate: getQuota },
    })
    registration.active.postMessage.mockImplementation((data, [port]) => {
      expect(data).toMatchObject({ action: 'estimate', route: '/app/guide' })
      port?.postMessage(estimate)
    })
    const pending = client.estimateDownload('guide')

    await vi.advanceTimersByTimeAsync(1000)
    await expect(pending).resolves.toStrictEqual(estimate)
  },
)
