#!/usr/bin/env node

import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { checkOffline, generateOffline, reportOffline } from './core'
import { HTML_MARKER, renderBuildReport } from './core/build-report'
import { parseSize, resolveOptions } from './core/options'
import { formatSummary } from './core/report'
import { baselineSchema, readJson, validateOptions } from './core/schema'
import { verify } from './core/verify'
import type { Options } from './types'

/**
 * Supported subcommands and arguments. The directory defaults to `dist`.
 */
const HELP = `unplugin-offline <generate|check|report|verify> [dir or URL] [options]

  generate   Write a service worker and inject HTML registration
  check      Check generated files and budgets without writing
  report     Analyze the manifest without changing the site
  verify     Use Playwright to reopen and reload pages offline

  --browser <engine>       chromium (default), firefox, webkit or all (repeatable)
  --scenario <file>        JSON map of routes to steps (click, fill, visible)
  --upgrade-from <dir>     Install an older local build before upgrading
  --artifacts <dir>        Save failure screenshots and traces
  --junit <file>           Write JUnit XML results
  --html <file>            Write a build or verification report
  --previous <file>        Compare with a previous JSON report
  --download-route <path>  Download a route before disconnecting (repeatable)
  --remove-cache <path>    Delete and restore a precached file (repeatable)
  --latency <ms>           Local preview delay per response
  --bandwidth <size>       Local transfer rate per response, e.g. 128KB/s
  --fail-request <path>    Return one local HTTP 503 per path (repeatable)
  --cold-start             Stop the worker before reopening (Chromium)
  --quota <size>           Override origin storage quota (Chromium)
  --multi-tab              Verify update blocking in a second tab during upgrade
  --route <path>           Additional offline route (repeatable)
  --click <selector>       Click after each offline navigation (repeatable)
  --selector <selector>    Require a visible element after loading
  --timeout <ms>           Browser operation timeout (default 15000)
  --config <file>          Read shared options from JSON
  --base <path>            Deployment path, e.g. /docs/
  --cache-name <name>      Application cache identifier
  --sw <name>              Service worker filename
  --no-inject              Register manually
  --max-file-size <size>   Per-file limit (bytes or 2MB)
  --max-total-size <size>  Total limit (bytes or 10MB)
  --json                   Print a machine-readable report
  -h, --help               Print help
`

/**
 * @param path - Optional path to a JSON config file.
 * @returns Configuration in the same format as the plugin options.
 */
async function readConfig(path?: string): Promise<Options> {
  if (path === undefined) {
    return {}
  }

  const data = await readJson(path)

  validateOptions(data, path)

  return data
}

/**
 * @returns The selected command, target, and explicit option overrides.
 */
function parse() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      json: { type: 'boolean' },
      config: { type: 'string' },
      previous: { type: 'string' },
      route: { type: 'string', multiple: true },
      'download-route': { type: 'string', multiple: true },
      'remove-cache': { type: 'string', multiple: true },
      'fail-request': { type: 'string', multiple: true },
      latency: { type: 'string' },
      bandwidth: { type: 'string' },
      quota: { type: 'string' },
      'cold-start': { type: 'boolean' },
      'multi-tab': { type: 'boolean' },
      click: { type: 'string', multiple: true },
      browser: { type: 'string', multiple: true },
      scenario: { type: 'string' },
      'upgrade-from': { type: 'string' },
      artifacts: { type: 'string' },
      junit: { type: 'string' },
      html: { type: 'string' },
      selector: { type: 'string' },
      timeout: { type: 'string' },
      base: { type: 'string' },
      sw: { type: 'string' },
      'cache-name': { type: 'string' },
      'no-inject': { type: 'boolean' },
      'max-file-size': { type: 'string' },
      'max-total-size': { type: 'string' },
    },
  })

  return {
    values,
    positionals,
  }
}

/**
 * @param values - Parsed command-line options.
 * @returns Options with explicit overrides applied.
 */
async function resolveCliOptions(values: ReturnType<typeof parse>['values']) {
  const options = await readConfig(values.config)

  if (values.previous !== undefined) {
    options.previousReport = await readBaseline(values.previous)
  }

  if (values.base !== undefined) {
    options.base = values.base
  }

  if (values['cache-name'] !== undefined) {
    options.cacheName = values['cache-name']
  }

  if (values.sw !== undefined) {
    options.serviceWorkerFileName = values.sw
  }

  if (values['no-inject'] === true) {
    options.injectRegister = false
  }

  const precache = options.precache ?? {}

  if (values['max-file-size'] !== undefined) {
    precache.maxFileSize = parseSize(values['max-file-size'])
  }

  if (values['max-total-size'] !== undefined) {
    precache.maxTotalSize = parseSize(values['max-total-size'])
  }

  options.precache = precache

  if (options.report === true) {
    options.report = false
  }

  return options
}

/**
 * Run the selected command and return a nonzero exit code to CI if checks fail.
 */
async function main() {
  const { values, positionals } = parse()
  const [command, target = 'dist'] = positionals

  if (values.help === true || command === undefined) {
    process.stdout.write(HELP)

    return
  }

  if (positionals.length > 2) {
    throw new Error(HELP)
  }

  if (command === 'verify') {
    await runVerification(target, values)

    return
  }

  if (!isCommand(command)) {
    throw new Error(HELP)
  }

  const options = await resolveCliOptions(values)
  const run = {
    generate: generateOffline,
    check: checkOffline,
    report: reportOffline,
  }[command]
  const report = await run(target, options)

  if (values.html !== undefined) {
    await writeBuildReport(values.html, renderBuildReport(report, options))
  }

  const output =
    values.json === true
      ? JSON.stringify(report, null, 2)
      : [formatSummary(report), ...report.errors].join('\n')

  process.stdout.write(`${output}\n`)

  if (report.errors.length) {
    process.exitCode = 1
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
  process.exitCode = 1
})

/**
 * @param target - Site URL or output directory.
 * @param values - Browser verification options.
 */
async function runVerification(
  target: string,
  values: ReturnType<typeof parse>['values'],
) {
  const result = await verify(
    target,
    resolveOptions(await resolveCliOptions(values)).base,
    values,
  )
  const output =
    values.json === true
      ? JSON.stringify(result, null, 2)
      : [
          ...result.cases.map(
            item =>
              `[${item.browser}] ${item.errors.length ? 'Failed' : 'Passed'}: ${item.url}`,
          ),
          ...result.errors,
        ].join('\n')

  process.stdout.write(`${output}\n`)

  if (result.errors.length) {
    process.exitCode = 1
  }
}

/**
 * @param path - Path to the previous build report.
 * @returns The validated version and initial precache manifest.
 */
async function readBaseline(path: string) {
  const result = baselineSchema.safeParse(await readJson(path))

  if (!result.success) {
    throw new Error(
      `Invalid previous report: ${path} (${result.error.message})`,
    )
  }

  return result.data
}

/**
 * @param command - CLI subcommand.
 * @returns Whether the command can call the static site API directly.
 */
function isCommand(command: string) {
  return command === 'generate' || command === 'report' || command === 'check'
}

/**
 * @param path - Explicit report destination, typically outside the site.
 * @param html - Standalone build analysis.
 */
async function writeBuildReport(path: string, html: string) {
  await mkdir(dirname(path), { recursive: true })

  try {
    await writeFile(path, html, { flag: 'wx' })
  } catch (err) {
    if (!(err instanceof Error && 'code' in err && err.code === 'EEXIST')) {
      throw err
    }

    if (!(await readFile(path, 'utf8')).startsWith(HTML_MARKER)) {
      throw new Error(`Refusing to overwrite existing ${path}`, { cause: err })
    }

    await writeFile(path, html)
  }
}
