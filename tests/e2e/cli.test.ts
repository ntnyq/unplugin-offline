import { spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { generateOffline } from 'unplugin-offline/core'
import { expect } from 'vitest'
import { it } from './fixtures'

const verifyPlayground = (selector: string) =>
  spawnSync(
    process.execPath,
    [
      'dist/cli.mjs',
      'verify',
      'playground/dist',
      '--base',
      '/demo/',
      '--route',
      'nested',
      '--click',
      '#lazy',
      '--selector',
      selector,
      '--timeout',
      '2000',
      '--json',
    ],
    { encoding: 'utf8' },
  )

it('verifies dynamic imports on nested routes', () => {
  const pass = verifyPlayground('text=动态模块已加载')

  expect(pass).toMatchObject({ status: 0 })
  expect(pass.stdout).toMatch(/"errors": \[\]/)
})

it('reports missing selectors and exits with an error', () => {
  const fail = verifyPlayground('#missing')

  expect(fail).toMatchObject({ status: 1 })
  expect(fail.stdout).toMatch(/missing/)
})

it('writes upgrade reports and captures screenshots and traces on failure', async ({
  root: dir,
}) => {
  const old = join(dir, 'old')
  const current = join(dir, 'current')
  const scenario = join(dir, 'scenario.json')

  await mkdir(old)
  await mkdir(current)
  await writeFile(join(old, 'index.html'), '<body>old</body>')
  await writeFile(
    join(current, 'index.html'),
    "<body><input><button onclick=\"document.querySelector('output').textContent=document.querySelector('input').value\">OK</button><output></output></body>",
  )
  await writeFile(join(current, 'second.html'), '<body><h1>Second</h1></body>')
  await generateOffline(old)
  await generateOffline(current)
  await writeFile(
    scenario,
    JSON.stringify({
      '/': [
        { fill: 'input', value: 'Saved' },
        { click: 'button' },
        { visible: 'output:text("Saved")' },
      ],
      'second.html': [{ visible: 'h1' }],
    }),
  )
  const run = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [
        'dist/cli.mjs',
        'verify',
        current,
        '--timeout',
        '5000',
        '--json',
        ...args,
      ],
      { encoding: 'utf8' },
    )
  const result = run(
    '--upgrade-from',
    old,
    '--scenario',
    scenario,
    '--junit',
    join(dir, 'result.xml'),
    '--html',
    join(dir, 'result.html'),
  )

  expect(result).toMatchObject({ status: 0 })
  expect(await readFile(join(dir, 'result.xml'), 'utf8')).toMatch(
    /tests="2" failures="0"/,
  )
  const failure = run('--selector', '#missing', '--artifacts', dir)

  expect(failure.status).toBe(1)
  expect((await readFile(join(dir, 'chromium-0.png'))).length).toBeGreaterThan(
    0,
  )
  expect(
    (await readFile(join(dir, 'chromium-trace.zip'))).length,
  ).toBeGreaterThan(0)
})
