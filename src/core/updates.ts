import type { UpdateOptions } from '../types'

/**
 * Page settings accepted by manual registration. Activation, tab coordination
 * and route migration are configured when generating the worker.
 */
export type RegistrationOptions = Omit<
  UpdateOptions,
  'strategy' | 'syncTabs' | 'preserveRoutes'
>

/**
 * Client update settings with the check interval converted to milliseconds.
 */
export type UpdateSettings = Omit<RegistrationOptions, 'checkInterval'> & {
  /**
   * Interval between checks in milliseconds. Zero disables periodic checks.
   */
  checkInterval: number
  /**
   * Reload override for this page when the specified worker takes control.
   */
  activation?: { worker: ServiceWorker; reload: boolean }
}

/**
 * @param current - Registration used by the page.
 * @param settings - Update checks, events, and reload settings.
 * @param signal - Removes listeners and timers on re-registration or
 *   unregistration.
 * @param onError - Reports check errors to client state for manual
 *   registrations.
 */
export function bindUpdates(
  current: ServiceWorkerRegistration,
  settings: UpdateSettings,
  signal: AbortSignal,
  onError: (error: unknown) => void = () => undefined,
) {
  const check = () => {
    current.update().catch(onError)
  }

  if (settings.checkOnStart === true) {
    check()
  }

  if (settings.checkOnReconnect === true) {
    window.addEventListener('online', check, { signal })
  }

  if (settings.checkInterval) {
    const timer = window.setInterval(check, settings.checkInterval)

    signal.addEventListener('abort', () => window.clearInterval(timer))
  }

  reloadOnChange(current, signal, settings)

  if (settings.eventName !== undefined) {
    notifyWaiting(current, settings.eventName, signal)
  }
}

/**
 * @param current - Current registration.
 * @param signal - Controls the lifetime of update listeners.
 * @param settings - Registration defaults and the one-time reload override for
 *   this page.
 */
function reloadOnChange(
  current: ServiceWorkerRegistration,
  signal: AbortSignal,
  settings: UpdateSettings,
) {
  const container = navigator.serviceWorker
  let previous = container.controller
  let reloading = false

  container.addEventListener(
    'controllerchange',
    () => {
      const next = container.controller

      // The first installation has no previous controller, so skip the initial
      // reload.
      if (
        previous &&
        next &&
        next !== previous &&
        next === current.active &&
        !reloading
      ) {
        const reload =
          settings.activation?.worker === next
            ? settings.activation.reload
            : settings.reloadOnActivate

        Reflect.deleteProperty(settings, 'activation')

        if (reload === true) {
          reloading = true
          window.location.reload()
        }
      }

      previous = next
    },
    { signal },
  )
}

/**
 * @param current - Current registration.
 * @param name - Event name for notifying the page of an update waiting for
 *   activation.
 * @param signal - Controls the lifetime of update listeners.
 */
function notifyWaiting(
  current: ServiceWorkerRegistration,
  name: string,
  signal: AbortSignal,
) {
  let last: ServiceWorker | undefined

  function publish() {
    const worker = current.waiting

    if (
      current.active &&
      worker &&
      worker !== last &&
      worker.state === 'installed'
    ) {
      last = worker
      window.dispatchEvent(
        new CustomEvent(name, { detail: { registration: current, worker } }),
      )
    }
  }

  function watch() {
    current.installing?.addEventListener('statechange', publish, { signal })
    publish()
  }

  current.addEventListener('updatefound', watch, { signal })
  watch()
}

/**
 * Registration state saved by the injected script for callers without a state
 * subscription.
 */
type AutoRegisterState = {
  /**
   * Update settings bound by the automatic script. The client supplies missing
   * listeners.
   */
  settings?: UpdateSettings
  /**
   * Completed registration for synchronous access to the waiting worker.
   */
  registration?: ServiceWorkerRegistration
  /**
   * Update checks made during registration wait for this promise.
   */
  pending: Promise<ServiceWorkerRegistration>
  /**
   * Stops automatic checks on manual takeover or unregistration.
   */
  controller: AbortController
}

/**
 * @returns Automatic registration state for this page, or `undefined` during
 *   server rendering.
 */
export function getAutoState() {
  return typeof window === 'undefined'
    ? undefined
    : (window as Window & { unpluginOffline?: AutoRegisterState })
        .unpluginOffline
}
