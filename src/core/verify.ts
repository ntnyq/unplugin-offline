import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { BrowserContext, Page, Response } from 'playwright'
import { preview } from './preview'
import { readJson, scenarioSchema } from './schema'
import { writeReports } from './verification-report'
import type { VerificationCase } from './verification-report'
import {
  installPage,
  editingTab,
  prepareCache,
  stopWorkers,
  validateSetup,
  type SetupOptions,
} from './verification-setup'

/**
 * Playwright engines supported for offline verification.
 */
const ENGINES = ['chromium', 'firefox', 'webkit'] as const

/**
 * Name of a single browser engine.
 */
type Engine = (typeof ENGINES)[number]

/**
 * Interactions and assertions for one route.
 */
type Steps = ReturnType<typeof scenarioSchema.parse>[string]

/**
 * Optional verification settings from the CLI.
 */
type VerifyOptions = SetupOptions & {
  /**
   * Additional routes relative to the home page.
   */
  route?: string[]
  /**
   * Element to wait for when the route has no custom assertions.
   * @default 'body'
   */
  selector?: string
  /**
   * Elements to click in order when the route has no custom steps.
   */
  click?: string[]
  /**
   * Timeout in milliseconds for each browser operation.
   * @default '15000'
   */
  timeout?: string
  /**
   * Browser engines to test. Use `all` to run all three.
   * @default ['chromium']
   */
  browser?: string[]
  /**
   * File containing route-specific steps.
   */
  scenario?: string
  /**
   * Previous build directory for local upgrade tests.
   */
  'upgrade-from'?: string
  /**
   * Output directory for failure screenshots and traces.
   */
  artifacts?: string
  /**
   * JUnit XML output file name.
   */
  junit?: string
  /**
   * HTML report file name.
   */
  html?: string
}

/**
 * @param page - Page reopened or reloaded offline.
 * @param steps - User actions and visibility assertions in execution order.
 */
async function checkPage(page: Page, steps: Steps) {
  for (const step of steps) {
    // Each action depends on the page state left by the previous step.
    // oxlint-disable-next-line no-await-in-loop
    await perform(page, step)
  }

  await page.evaluate(async () => {
    await document.fonts.ready

    if (
      [...document.images].some(
        image =>
          image.loading !== 'lazy' && image.src !== '' && !image.naturalWidth,
      )
    ) {
      throw new Error('Broken offline image')
    }
  })
}

/**
 * @param page - Current offline page.
 * @param step - One interaction or assertion.
 * @returns The corresponding Playwright operation.
 */
function perform(page: Page, step: Steps[number]) {
  if ('click' in step) {
    return page.locator(step.click).click()
  }

  if ('fill' in step) {
    return page.locator(step.fill).fill(step.value)
  }

  return page.locator(step.visible).waitFor({ state: 'visible' })
}

/**
 * @param page - Current page.
 * @param response - Navigation response.
 * @param engine - Browser engine.
 */
async function checkNavigation(
  page: Page,
  response: Response | null,
  engine: Engine,
) {
  // Firefox and WebKit lack Chromium's response source flag. Check the page
  // controller while offline.
  const controlled =
    engine === 'chromium'
      ? response?.fromServiceWorker()
      : await page.evaluate(
          () => navigator.serviceWorker.controller?.state === 'activated',
        )

  if (response?.ok() !== true || controlled !== true) {
    throw new Error('Expected a successful Service Worker response')
  }
}

/**
 * @param page - Page to monitor for loading and script errors.
 * @returns Errors collected during verification of this route.
 */
function observe(page: Page) {
  const errors = new Set<string>()
  const critical = new Set([
    'stylesheet',
    'image',
    'font',
    'script',
    'document',
  ])

  page.on('pageerror', err => errors.add(err.message))
  page.on('requestfailed', request => {
    if (critical.has(request.resourceType())) {
      errors.add(`Failed: ${request.url()}`)
    }
  })
  page.on('response', response => {
    if (
      critical.has(response.request().resourceType()) &&
      response.status() >= 400
    ) {
      errors.add(`${response.status()} ${response.url()}`)
    }
  })

  return errors
}

/**
 * @param context - Isolated browser context already set to offline mode.
 * @param url - URL to reopen and reload.
 * @param steps - Steps for this route.
 * @param output - Engine name and screenshot path for failures.
 * @returns The verification result for this page.
 */
async function verifyRoute(
  context: BrowserContext,
  url: string,
  steps: Steps,
  output: { engine: Engine; screenshot: string | undefined },
): Promise<VerificationCase> {
  const page = await context.newPage()
  const errors = observe(page)

  try {
    await checkNavigation(page, await page.goto(url), output.engine)
    await checkPage(page, steps)
    await checkNavigation(page, await page.reload(), output.engine)
    await checkPage(page, steps)
  } catch (err) {
    errors.add(String(err))
  } finally {
    if (errors.size && output.screenshot !== undefined) {
      await page
        .screenshot({ path: output.screenshot })
        .catch((err: unknown) => errors.add(String(err)))
    }

    await page.close()
  }

  return {
    browser: output.engine,
    url,
    errors: [...errors],
  }
}

/**
 * @param page - Page controlled by the previous version.
 * @param timeout - Maximum wait for a controller change in milliseconds.
 */
async function upgrade(page: Page, timeout: number) {
  await page.evaluate(async ms => {
    const registration = await navigator.serviceWorker.ready
    const before = navigator.serviceWorker.controller

    await registration.update()
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Service Worker upgrade timed out')),
        ms,
      )

      function check() {
        if (
          navigator.serviceWorker.controller !== before &&
          navigator.serviceWorker.controller?.state === 'activated'
        ) {
          clearTimeout(timer)
          resolve()

          return
        }

        registration.waiting?.postMessage('unplugin-offline:activate', [])
      }

      navigator.serviceWorker.addEventListener('controllerchange', check)
      registration.installing?.addEventListener('statechange', check)
      registration.waiting?.addEventListener('statechange', check)
      registration.active?.addEventListener('statechange', check)
      check()
    })
  }, timeout)
}

/**
 * Settings shared across a verification run.
 */
type VerifyPlan = {
  /**
   * Local directory or remote URL under test.
   */
  target: string
  /**
   * Base path for local deployment.
   */
  base: string
  /**
   * Command-line options.
   */
  settings: VerifyOptions
  /**
   * Actions and assertions by route. The root uses the common steps by default.
   */
  steps: Map<string, Steps>
}

/**
 * @param context - Fresh browser context that has yet to visit the site.
 * @param plan - Site and verification steps.
 * @param engine - Current browser engine.
 * @param local - Temporary preview server, omitted for remote sites.
 * @returns Offline verification results for each route.
 */
async function run(
  context: BrowserContext,
  plan: VerifyPlan,
  engine: Engine,
  local?: Awaited<ReturnType<typeof preview>>,
) {
  const { settings } = plan
  const url = local?.url ?? plan.target
  const timeout = operationTimeout(settings)

  context.setDefaultTimeout(timeout)

  // Routing disables the HTTP cache in WebKit. Firefox disables it at launch to
  // preserve native navigation.
  if (engine === 'webkit') {
    await context.route('**/*', route => route.continue())
  }

  const first = await context.newPage()

  await installPage(first, url, settings.quota)

  if (settings['upgrade-from'] !== undefined && local) {
    await checkUpgrade(first, local, timeout, settings['multi-tab'] === true)
  }

  await prepareCache(first, settings, timeout)

  if (engine === 'chromium') {
    const session = await context.newCDPSession(first)

    await session.send('Network.clearBrowserCache')
  }

  await first.close()
  local?.disconnect()
  await context.setOffline(true)

  if (settings['cold-start'] === true) {
    await stopWorkers(context)
  }

  return runRoutes(context, url, engine, plan)
}

/**
 * @param context - Isolated offline browser context.
 * @param url - URL of the page used to install the worker.
 * @param engine - Current browser engine.
 * @param plan - Scenarios and output directory.
 * @returns Assertion results for each route.
 */
async function runRoutes(
  context: BrowserContext,
  url: string,
  engine: Engine,
  plan: VerifyPlan,
) {
  const { settings } = plan
  const cases: VerificationCase[] = []
  const routes = new Map(
    [...plan.steps].map(([path, steps]) => [
      new URL(path.replace(/^\//, ''), url).href,
      steps,
    ]),
  )

  for (const [route, steps] of routes) {
    const screenshot =
      settings.artifacts === undefined
        ? undefined
        : join(settings.artifacts, `${engine}-${cases.length}.png`)

    // Open pages sequentially in each engine to isolate tab state.
    // oxlint-disable-next-line no-await-in-loop
    cases.push(await verifyRoute(context, route, steps, { engine, screenshot }))
  }

  return cases
}

/**
 * @param plan - Site and verification steps.
 * @param engine - Current browser engine.
 * @returns Verification cases, including a separate CI failure if the browser
 *   fails to launch.
 */
async function runBrowser(
  plan: VerifyPlan,
  engine: Engine,
): Promise<VerificationCase[]> {
  const { target, base, settings } = plan
  const dir = settings.artifacts
  const remote = /^https?:\/\//.test(target)
  const local = remote
    ? undefined
    : await preview(
        target,
        base === './' ? '/' : base,
        settings['upgrade-from'],
        settings,
      )
  const cases: VerificationCase[] = []

  try {
    const playwright = await import('playwright')
    const browser = await playwright[engine].launch(
      engine === 'firefox'
        ? {
            firefoxUserPrefs: {
              'browser.cache.disk.enable': false,
              'browser.cache.memory.enable': false,
            },
          }
        : {},
    )

    try {
      const context = await browser.newContext()

      if (dir !== undefined) {
        await context.tracing.start({ screenshots: true, snapshots: true })
      }

      try {
        cases.push(...(await run(context, plan, engine, local)))
      } catch (err) {
        cases.push({ browser: engine, url: target, errors: [String(err)] })
        await captureInstallation(context, dir, engine)
      }

      if (dir !== undefined) {
        const failed = cases.some(item => item.errors.length)

        await context.tracing.stop(
          failed ? { path: join(dir, `${engine}-trace.zip`) } : {},
        )
      }
    } finally {
      await browser.close()
    }
  } catch (err) {
    cases.push({ browser: engine, url: target, errors: [String(err)] })
  } finally {
    local?.server.close()
  }

  return cases
}

/**
 * @param settings - Common steps and optional scenario file.
 * @returns Common steps expanded per route, with overrides from the scenario
 *   file.
 */
async function scenarios(settings: VerifyOptions) {
  const common: Steps = [
    ...(settings.click ?? []).map(click => ({
      click,
    })),
    { visible: settings.selector ?? 'body' },
  ]
  const steps = new Map(
    ['', ...(settings.route ?? [])].map(route => [route, common]),
  )

  if (settings.scenario !== undefined) {
    const data = scenarioSchema.parse(await readJson(settings.scenario))

    for (const [path, actions] of Object.entries(data)) {
      steps.set(path, actions)
    }
  }

  return steps
}

/**
 * @param names - Browser names, which may repeat.
 * @returns The selected supported engines without duplicates.
 */
function browsers(names: string[] = ['chromium']) {
  for (const name of names) {
    if (name !== 'all' && !ENGINES.some(engine => engine === name)) {
      throw new Error(`Unknown browser: ${name}`)
    }
  }

  return ENGINES.filter(
    engine => names.includes('all') || names.includes(engine),
  )
}

/**
 * @param target - Local directory or site URL.
 * @param base - Deployment path for the local preview.
 * @param settings - Verification settings.
 * @returns Per-route results and a summary compatible with the single-browser
 *   command.
 */
export async function verify(
  target: string,
  base: string,
  settings: VerifyOptions,
) {
  if (settings['upgrade-from'] !== undefined && /^https?:\/\//.test(target)) {
    throw new Error('--upgrade-from requires a local target directory')
  }

  if (settings.artifacts !== undefined) {
    await mkdir(settings.artifacts, { recursive: true })
  }

  const engines = browsers(settings.browser)

  validateSetup(
    settings,
    engines,
    /^https?:\/\//.test(target),
    settings['upgrade-from'] !== undefined,
  )
  const plan = { target, base, settings, steps: await scenarios(settings) }
  const cases = (
    await Promise.all(engines.map(engine => runBrowser(plan, engine)))
  ).flat()

  await writeReports(cases, settings)

  return {
    routes: [...new Set(cases.map(item => item.url))],
    errors: cases.flatMap(item =>
      item.errors.map(message => `[${item.browser}] ${item.url}: ${message}`),
    ),
    cases,
  }
}

/**
 * @param context - Browser context where installation or upgrade failed.
 * @param dir - User-specified diagnostics directory.
 * @param engine - Engine name used to distinguish screenshots from concurrent
 *   runs.
 */
async function captureInstallation(
  context: BrowserContext,
  dir: string | undefined,
  engine: Engine,
) {
  const page = context.pages()[0]

  if (dir !== undefined && page) {
    await page.screenshot({ path: join(dir, `${engine}-install.png`) })
  }
}

/**
 * @param settings - Operation timeout supplied on the command line.
 * @returns A positive integer in milliseconds. Zero would disable browser
 *   timeouts.
 */
function operationTimeout(settings: VerifyOptions) {
  const timeout = Number(settings.timeout ?? 15_000)

  if (!Number.isSafeInteger(timeout) || timeout <= 0) {
    throw new Error('Expected a positive timeout in milliseconds')
  }

  return timeout
}

/**
 * @param first - Controlled page on the previous deployment.
 * @param local - Preview serving both releases at the same origin.
 * @param timeout - Maximum wait for activation in milliseconds.
 * @param multiTab - Verify that an edit lock blocks the first activation.
 */
async function checkUpgrade(
  first: Page,
  local: Awaited<ReturnType<typeof preview>>,
  timeout: number,
  multiTab: boolean,
) {
  const editor = multiTab ? await editingTab(first) : undefined

  local.upgrade()
  await upgrade(first, timeout)

  if (editor) {
    if (
      !(await editor.evaluate(
        () => document.documentElement.dataset['offlineBlocked'] === 'yes',
      ))
    ) {
      throw new Error('Upgrade did not respect the edit lock')
    }

    await editor.close()
  }
}
