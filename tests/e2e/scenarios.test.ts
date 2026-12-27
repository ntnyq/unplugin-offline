import { spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { generateOffline } from 'unplugin-offline/core'
import { expect } from 'vitest'
import { it } from './fixtures'

function verify(dir: string, ...options: string[]) {
  return spawnSync(
    process.execPath,
    [
      'dist/cli.mjs',
      'verify',
      dir,
      '--base',
      '/docs/',
      '--timeout',
      '5000',
      '--json',
      ...options,
    ],
    { encoding: 'utf8' },
  )
}

async function site(root: string) {
  const dir = join(root, 'dist')

  await mkdir(join(dir, 'guide'), { recursive: true })
  await writeFile(join(dir, 'index.html'), '<body>Home</body>')
  await writeFile(
    join(dir, 'guide/index.html'),
    '<body><script src="./page.js"></script></body>',
  )
  await writeFile(join(dir, 'guide/page.js'), "document.body.id='guide'")
  await generateOffline(dir, {
    base: '/docs/',
    precache: {
      include: ['index.html'],
      discoverRoutes: true,
      retry: { attempts: 2, delay: 10 },
    },
  })

  return dir
}

it('retries a failed route download, repairs missing entries and restarts offline under a storage limit', async ({
  root,
}) => {
  const dir = await site(root)
  const scenario = join(root, 'checks.json')

  await writeFile(
    scenario,
    JSON.stringify({ 'guide/': [{ visible: '#guide' }] }),
  )
  const result = verify(
    dir,
    '--download-route',
    'guide',
    '--scenario',
    scenario,
    '--remove-cache',
    'guide/page.js',
    '--remove-cache',
    'index.html',
    '--fail-request',
    'guide/page.js',
    '--latency',
    '20',
    '--bandwidth',
    '128KB/s',
    '--cold-start',
    '--quota',
    '10MB',
  )

  expect(result.stdout + result.stderr).toContain('"errors": []')
  expect(result.status).toBe(0)
  expect(result.stdout).toContain('/docs/guide/')
  expect(result.stdout).toContain('/docs/"')
})

it('reports unknown downloads, unmatched faults and failed quota-limited installation', async ({
  root,
}) => {
  const dir = await site(root)
  const junit = join(root, 'failure.xml')
  const unknown = verify(dir, '--download-route', 'missing', '--junit', junit)

  expect(unknown.status).toBe(1)
  expect(await readFile(junit, 'utf8')).toContain('Unknown offline route')
  const missed = verify(dir, '--fail-request', 'unused.js')

  expect(missed.status).toBe(1)
  expect(missed.stdout).toContain('unused.js')
  const limited = verify(dir, '--quota', '1B')

  expect(limited.status).toBe(1)
  expect(limited.stdout).toContain('installation failed with --quota 1B')
})

it('checks that the editing tab blocks an upgrade until it releases the shared lock', async ({
  root,
}) => {
  const dir = await site(root)
  const old = join(root, 'old')

  await mkdir(old)
  await writeFile(join(old, 'index.html'), '<body>old</body>')
  await generateOffline(old, { base: '/docs/' })
  const result = verify(
    dir,
    '--upgrade-from',
    old,
    '--multi-tab',
    '--selector',
    'text=Home',
  )

  expect(result.status).toBe(0)
  await generateOffline(dir, { base: '/docs/', update: { syncTabs: false } })
  const failed = verify(dir, '--upgrade-from', old, '--multi-tab')

  expect(failed.status).toBe(1)
  expect(failed.stdout).toContain('edit lock')
})
