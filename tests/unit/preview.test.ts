import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { preview } from '../../src/core/preview'

it('delays local responses by latency and transfer time and fails only the first matching request', async ({
  onTestFinished,
}) => {
  const dir = await mkdtemp(join(tmpdir(), 'offline-preview-'))
  const body = 'x'.repeat(1024)

  await writeFile(join(dir, 'file.txt'), body)
  const local = await preview(dir, '/docs/', undefined, {
    latency: '100',
    bandwidth: '10KB/s',
    'fail-request': ['file.txt'],
  })

  onTestFinished(async () => {
    local.server.close()
    await rm(dir, { recursive: true, force: true })
  })
  expect((await fetch(`${local.url}file.txt?one`)).status).toBe(503)
  const start = performance.now()

  expect(await (await fetch(`${local.url}file.txt?two`)).text()).toBe(body)
  expect(performance.now() - start).toBeGreaterThanOrEqual(190)
  local.disconnect()
})
