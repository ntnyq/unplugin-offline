import type { ResolvedOptions } from '../core/options'
import { openQueue, type QueuedWrite } from './queue-store'

/**
 * This script is appended only when the generated configuration has a queue.
 */
declare const self: ServiceWorkerGlobalScope & {
  offlineConfig: {
    options: {
      cacheName: string
      requestQueue: NonNullable<ResolvedOptions['requestQueue']>
    }
  }
}

/**
 * Serialized queue configuration for this deployment.
 */
const { requestQueue: policy, cacheName } = self.offlineConfig.options

/**
 * Keep writes across releases, isolated by application and registration scope.
 */
const name = `unplugin-offline:queue:${JSON.stringify([self.registration.scope, cacheName])}`

/**
 * Exact URLs prevent accidental replay of query tokens or unrelated routes.
 */
const endpoints = new Set(
  policy.paths.map(path => new URL(path, self.registration.scope).href),
)

/**
 * @param url - Absolute URL without credentials.
 * @param method - HTTP request method.
 * @returns Whether this release permits the endpoint and method.
 */
function allowed(url: string, method: string) {
  return endpoints.has(url) && policy.methods.some(value => value === method)
}

/**
 * @param operation - Queue read or mutation, serialized across worker upgrades.
 * @returns Result after committed writes and removal of expired records.
 */
async function locked<T>(
  operation: (
    db: Awaited<ReturnType<typeof openQueue>>,
    items: QueuedWrite[],
  ) => Promise<T>,
) {
  return self.navigator.locks.request(name, async () => {
    const db = await openQueue(name)

    try {
      const items = await db.list()
      const cutoff = Date.now() - policy.maxAge
      const expired = items.filter(item => item.created <= cutoff)

      await Promise.all(expired.map(item => db.remove(item.id)))

      return await operation(
        db,
        items.filter(item => item.created > cutoff),
      )
    } finally {
      db.close()
    }
  })
}

/**
 * @param previous - Pending operation using the same idempotency key.
 * @param next - Proposed retry.
 * @returns Whether the client repeated exactly the same write.
 */
function identical(previous: QueuedWrite, next: Omit<QueuedWrite, 'id'>) {
  const bytes = new Uint8Array(next.body)

  return (
    previous.url === next.url &&
    previous.method === next.method &&
    previous.contentType === next.contentType &&
    previous.body.byteLength === bytes.length &&
    new Uint8Array(previous.body).every((byte, index) => bytes[index] === byte)
  )
}

/**
 * @param request - Original, unconsumed write.
 * @param key - Explicit idempotency key supplied by the caller.
 * @returns The network response or a local acknowledgement after persistence.
 */
async function submit(request: Request, key: string) {
  try {
    return await fetch(request.clone())
  } catch (error) {
    // Only transport failures are retried. HTTP responses and intentional
    // cancellation must not turn into deferred writes.
    if (!(error instanceof TypeError) || request.signal.aborted) {
      throw error
    }
  }

  const body = await request.arrayBuffer()

  if (body.byteLength > policy.maxBodySize) {
    return new Response('Request body too large', { status: 413 })
  }

  const item = {
    url: request.url,
    method: request.method,
    key,
    contentType: request.headers.get('content-type'),
    created: Date.now(),
    body,
  }
  const result = await locked(async (db, items) => {
    const previous = items.find(entry => entry.key === key)

    if (previous && !identical(previous, item)) {
      return new Response('Idempotency key conflict', { status: 409 })
    }

    if (!previous) {
      if (items.length >= policy.maxEntries) {
        return new Response('Request queue full', { status: 507 })
      }

      await db.add(item)
    }

    return Response.json({ queued: true, key }, { status: 202 })
  })

  if (result.status === 202) {
    await schedule()
  }

  return result
}

/**
 * Use Background Sync when available. The online listener and manual client
 * command remain available when the browser denies registration.
 */
async function schedule() {
  const registration = self.registration as ServiceWorkerRegistration & {
    sync?: { register: (tag: string) => Promise<void> }
  }

  try {
    await registration.sync?.register(name)
  } catch {
    // A denied sync registration must not invalidate a committed write.
  }
}

/**
 * @param item - Previously queued write.
 * @returns HTTP status, or zero when delivery failed before a response.
 */
async function replay(item: QueuedWrite) {
  const headers = new Headers({ 'Idempotency-Key': item.key })

  if (item.contentType !== null) {
    headers.set('Content-Type', item.contentType)
  }

  try {
    const response = await fetch(item.url, {
      method: item.method,
      body: item.body,
      headers,
      credentials: 'omit',
      redirect: 'error',
      mode: 'same-origin',
      signal: AbortSignal.timeout(15000),
    })

    return response.status
  } catch {
    return 0
  }
}

/**
 * @param action - Inspect, retry or explicitly discard pending requests.
 * @returns Queue size and the first failed status, without exposing bodies.
 */
async function manage(action: string) {
  return locked(async (db, items) => {
    let sent = 0
    let failedStatus: number | undefined

    if (action === 'clear') {
      await db.clear()

      return {
        pending: 0,
        sent,
        failedStatus,
      }
    }

    if (action === 'flush') {
      for (const item of items) {
        // A new deployment may have revoked an endpoint since enqueue time.
        if (
          !allowed(item.url, item.method) ||
          item.body.byteLength > policy.maxBodySize
        ) {
          failedStatus = 0
          break
        }

        // Preserve submission order and commit each success before proceeding.
        // oxlint-disable-next-line no-await-in-loop
        const status = await replay(item)

        if (status < 200 || status >= 300) {
          failedStatus = status
          break
        }

        // oxlint-disable-next-line no-await-in-loop
        await db.remove(item.id)
        sent++
      }
    }

    return {
      pending: items.length - sent,
      sent,
      failedStatus,
    }
  })
}

self.addEventListener('fetch', event => {
  const { request } = event
  const key = request.headers.get('idempotency-key')

  if (key === null || key.trim() === '') {
    return
  }

  if (
    !event.defaultPrevented &&
    request.credentials === 'omit' &&
    !request.headers.has('authorization') &&
    allowed(request.url, request.method)
  ) {
    event.respondWith(submit(request, key))
  }
})

self.addEventListener('message', event => {
  const data: unknown = event.data
  const port = event.ports[0]

  if (data === 'unplugin-offline:flush') {
    event.waitUntil(manage('flush'))
  } else if (
    port &&
    typeof data === 'object' &&
    data !== null &&
    'type' in data &&
    data.type === 'unplugin-offline:queue' &&
    'action' in data &&
    typeof data.action === 'string'
  ) {
    // A replay can span many requests or wait behind another tab.
    const heartbeat = () => port.postMessage({ heartbeat: true })

    heartbeat()
    const timer = setInterval(heartbeat, 30000)

    event.waitUntil(
      manage(data.action)
        .finally(() => clearInterval(timer))
        .then(
          value => port.postMessage(value),
          (error: unknown) => port.postMessage({ error: String(error) }),
        ),
    )
  }
})

self.addEventListener('sync', event => {
  if (
    event instanceof ExtendableEvent &&
    'tag' in event &&
    event.tag === name
  ) {
    event.waitUntil(
      manage('flush').then(result => {
        if (result.failedStatus !== undefined) {
          throw new Error('Request replay incomplete')
        }

        return result
      }),
    )
  }
})
