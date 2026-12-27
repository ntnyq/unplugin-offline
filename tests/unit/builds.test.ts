import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRsbuild } from '@rsbuild/core'
import { rspack } from '@rspack/core'
import { build as esbuild } from 'esbuild'
import { rolldown } from 'rolldown'
import { rollup } from 'rollup'
import { build } from 'vite'
import { expect, it, beforeEach, afterEach } from 'vitest'
import webpack from 'webpack'
import { checkOffline } from '../../src/core'
import { Offline } from '../../src/index'

let root: string
let entry: string
let out: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'offline-build-'))
  out = join(root, 'dist')
  entry = join(root, 'main.js')
  await writeFile(entry, 'globalThis.example = 1')
  await writeFile(
    join(root, 'index.html'),
    '<body><script type="module" src="/main.js"></script></body>',
  )
  await mkdir(join(root, 'public'))
  await writeFile(join(root, 'public', 'asset.txt'), 'asset')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

it.each([
  ['public', true, true],
  ['public', false, false],
  [false, true, false],
] as const)(
  'uses published Vite files for publicDir=%s copyPublicDir=%s',
  async (enabled, copy, expected) => {
    await build({
      root,
      configFile: false,
      base: '/app/',
      publicDir: enabled,
      build: { copyPublicDir: copy },
      plugins: [Offline.vite()],
      logLevel: 'silent',
    })
    const report = await checkOffline(out, { base: '/app/' })

    expect(report.errors).toStrictEqual([])
    expect(report.entries.some(file => file.url.endsWith('asset.txt'))).toBe(
      expected,
    )
    expect(await readFile(join(out, 'index.html'), 'utf8')).toContain(
      'register("/app/sw.js")',
    )
  },
)

it('skips Vite SSR builds', async () => {
  await build({
    root,
    configFile: false,
    build: { ssr: entry },
    plugins: [Offline.vite()],
    logLevel: 'silent',
  })
  await expect(readFile(join(out, 'sw.js'))).rejects.toThrow('ENOENT')
})

it('generates from Rollup chunks and HTML assets', async () => {
  const bundle = await rollup({
    input: entry,
    strictDeprecations: true,
    plugins: [
      {
        name: 'html',
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'index.html',
            source: '<body>app</body>',
          })
        },
      },
      Offline.rollup(),
    ],
  })

  try {
    await bundle.write({ dir: out })
    expect((await checkOffline(out)).errors).toStrictEqual([])
    expect(await readFile(join(out, 'index.html'), 'utf8')).toContain(
      'register(',
    )
  } finally {
    await bundle.close()
  }
})

it('includes dynamic Rollup chunks in offline routes for CommonJS output', async () => {
  await writeFile(entry, "import('./lazy.js')")
  await writeFile(join(root, 'lazy.js'), 'globalThis.lazy = true')
  const options = { precache: { routes: { docs: ['main.js'] } } }
  const bundle = await rollup({
    input: entry,
    plugins: [Offline.rollup(options)],
  })

  try {
    await bundle.write({ dir: out, format: 'cjs', chunkFileNames: '[name].js' })
    const report = await checkOffline(out, options)

    expect(report.errors).toStrictEqual([])
    expect(report.routes['/docs']?.map(file => file.url)).toStrictEqual([
      '/lazy.js',
      '/main.js',
    ])
  } finally {
    await bundle.close()
  }
})

it('generates from Rolldown chunks', async () => {
  const bundle = await rolldown({ input: entry, plugins: [Offline.rolldown()] })

  try {
    await bundle.write({ dir: out })
    expect((await checkOffline(out)).errors).toStrictEqual([])
  } finally {
    await bundle.close()
  }
})

it('returns esbuild outputs without requiring disk writes', async () => {
  const result = await esbuild({
    entryPoints: [entry],
    outdir: out,
    write: false,
    plugins: [Offline.esbuild()],
  })

  expect(result.outputFiles.map(file => file.path)).toContain(
    join(out, 'sw.js'),
  )
})

function completed(resolve: () => void, reject: (err: Error) => void) {
  return (
    err: Error | null | undefined,
    stats?: { hasErrors: () => boolean; toString: () => string },
  ) => {
    if (err || stats?.hasErrors() === true) {
      reject(err ?? new Error(stats?.toString()))
    } else {
      resolve()
    }
  }
}

it('emits a worker with Webpack', async () => {
  await new Promise<void>((resolve, reject) => {
    webpack(
      {
        mode: 'production',
        entry,
        output: { path: out },
        plugins: [Offline.webpack()],
      },
      completed(resolve, reject),
    )
  })
  expect((await checkOffline(out)).errors).toStrictEqual([])
})

it('emits a worker with Rspack', async () => {
  await new Promise<void>((resolve, reject) => {
    rspack(
      {
        mode: 'production',
        entry,
        output: { path: out },
        plugins: [Offline.rspack()],
      },
      completed(resolve, reject),
    )
  })
  expect((await checkOffline(out)).errors).toStrictEqual([])
})

it('emits a worker with Rsbuild', async () => {
  const instance = await createRsbuild({
    cwd: root,
    config: {
      source: { entry: { index: entry } },
      plugins: [Offline.rsbuild()],
    },
  })
  const result = await instance.build()

  try {
    expect((await checkOffline(out)).errors).toStrictEqual([])
  } finally {
    await result.close()
  }
})

it('builds without a public directory', async () => {
  await rm(join(root, 'public'), { recursive: true })
  await build({
    root,
    configFile: false,
    plugins: [Offline.vite()],
    logLevel: 'silent',
  })
  expect((await checkOffline(out)).errors).toStrictEqual([])
})

it('generates a worker for esbuild on disk', async () => {
  await esbuild({
    entryPoints: [entry],
    outdir: out,
    plugins: [Offline.esbuild()],
  })
  expect((await checkOffline(out)).errors).toStrictEqual([])
})

it.each(['offline-report.json', 'sw.js'])(
  'preserves existing %s outside esbuild output metadata',
  async name => {
    await mkdir(out)
    await writeFile(join(out, name), 'original')
    await expect(
      esbuild({
        entryPoints: [entry],
        outdir: out,
        logLevel: 'silent',
        plugins: [Offline.esbuild({ report: 'json' })],
      }),
    ).rejects.toThrow('Refusing to overwrite existing')
    expect(await readFile(join(out, name), 'utf8')).toBe('original')
  },
)

it('discovers Vite page chunks and reproduces the same groups in directory checks', async () => {
  await mkdir(join(root, 'pages'))
  await writeFile(
    entry,
    "document.onclick = () => import('./pages/settings.js')",
  )
  await writeFile(
    join(root, 'pages/settings.js'),
    "import './page.css'; export const title='Settings'",
  )
  await writeFile(join(root, 'pages/page.css'), 'h1{color:blue}')
  const precache = {
    include: ['index.html'],
    discoverRoutes: { manifest: '.vite/manifest.json' },
  }

  await build({
    root,
    configFile: false,
    build: { manifest: true },
    plugins: [Offline.vite({ precache })],
    logLevel: 'silent',
  })
  const report = await checkOffline(out, { precache })

  expect(report.errors).toStrictEqual([])
  expect(report.routes['/settings']?.map(file => file.url)).toStrictEqual(
    expect.arrayContaining([
      expect.stringMatching(/\.js$/),
      expect.stringMatching(/\.css$/),
    ]),
  )
})
