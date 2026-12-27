import { once } from 'node:events'
import { createServer } from 'node:http'
import sirv from 'sirv'
import { previewNetwork } from './preview-network'
import type { SetupOptions } from './verification-setup'

/**
 * @param dir - Static site directory to verify.
 * @param base - Deployment path prefix.
 * @param previous - Optional directory containing the previous version.
 * @param settings - Local network simulation options.
 * @returns A temporary same-origin preview server that can switch versions and
 *   simulate offline access.
 */
export async function preview(
  dir: string,
  base: string,
  previous?: string,
  settings: SetupOptions = {},
) {
  const network = previewNetwork(settings)
  const current = sirv(dir, network)
  let serve = previous === undefined ? current : sirv(previous, network)
  let offline = false
  const server = createServer((request, response) => {
    if (offline) {
      response.destroy()

      return
    }

    const path = request.url ?? '/'

    if (!path.startsWith(base)) {
      response.writeHead(404).end()

      return
    }

    response.setHeader('Cache-Control', 'no-cache')
    const relative = path.slice(base.length - 1)

    if (network.fail(relative)) {
      response.writeHead(503).end()

      return
    }

    Object.assign(request, { url: relative })
    serve(request, response)
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()

  if (address === null || typeof address === 'string') {
    server.close()

    throw new Error('Missing preview server address')
  }

  return {
    server,
    url: `http://127.0.0.1:${address.port}${base}`,
    upgrade() {
      serve = current
    },
    disconnect() {
      network.check()
      offline = true
    },
  }
}
