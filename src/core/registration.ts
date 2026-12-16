import { getAutoState } from './updates'

/**
 * @param attach - Adopts an external registration once it is ready.
 * @param fail - Reports why the browser rejected registration.
 * @returns A controller that stops waiting for external registration.
 */
export function followRegistration(
  attach: (current: ServiceWorkerRegistration) => void,
  fail: (err: unknown) => void,
) {
  const controller = new AbortController()
  const { signal } = controller

  function follow() {
    if (getAutoState()) {
      return
    }

    navigator.serviceWorker.ready
      .then(current => {
        if (!signal.aborted && !getAutoState()) {
          attach(current)
        }

        return current
      })
      .catch((err: unknown) => {
        if (!signal.aborted && !getAutoState()) {
          fail(err)
        }
      })
  }

  // An active registration may be ready before the injected script runs. Wait
  // for document parsing to finish before adopting it.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', follow, {
      once: true,
      signal,
    })
  } else {
    follow()
  }

  return controller
}

/**
 * @param current - Registration for the current site.
 * @param signal - Removes all old listeners when a new registration takes over.
 * @param sync - Refreshes the client snapshot when the registration changes.
 * @param handlers - Handle installation failures and edit locks across tabs.
 */
export function observe(
  current: ServiceWorkerRegistration,
  signal: AbortSignal,
  sync: () => void,
  handlers: { fail: (err: Error) => void; block: (value: boolean) => void },
) {
  function watch(worker: ServiceWorker | null) {
    let previous = worker?.state

    worker?.addEventListener(
      'statechange',
      () => {
        if (worker.state === 'redundant' && previous === 'installing') {
          handlers.fail(new Error('Service worker installation failed'))
        } else {
          sync()
        }

        previous = worker.state
      },
      { signal },
    )
  }

  watch(current.installing)
  watch(current.waiting)
  watch(current.active)
  current.addEventListener(
    'updatefound',
    () => {
      watch(current.installing)
      sync()
    },
    { signal },
  )
  navigator.serviceWorker.addEventListener(
    'controllerchange',
    () => {
      handlers.block(false)
      sync()
    },
    { signal },
  )
  navigator.serviceWorker.addEventListener(
    'message',
    event => {
      if (
        event.data === 'unplugin-offline:blocked' &&
        (event.source === current.waiting ||
          event.source === current.installing)
      ) {
        handlers.block(true)
        sync()
      }
    },
    { signal },
  )

  if (!current.installing && !current.waiting && !current.active) {
    handlers.fail(new Error('Service worker installation failed'))
  } else {
    sync()
  }
}

/**
 * @param current - Reads the existing registration so a late result cannot
 *   replace it.
 * @param attach - Starts observing the worker when the client adopts an
 *   automatic registration.
 * @param fail - Records registration failures in the state snapshot.
 */
export function connectAutomatic(
  current: () => ServiceWorkerRegistration | undefined,
  attach: (registration: ServiceWorkerRegistration) => void,
  fail: (err: unknown) => void,
) {
  function connect() {
    const auto = getAutoState()

    if (!auto || auto.controller.signal.aborted) {
      return
    }

    if (current()) {
      auto.controller.abort()

      return
    }

    if (auto.registration) {
      attach(auto.registration)

      return
    }

    auto.pending
      .then(registration => {
        if (!current() && !auto.controller.signal.aborted) {
          attach(registration)
        }

        return registration
      })
      .catch((err: unknown) => {
        if (!current() && !auto.controller.signal.aborted) {
          fail(err)
        }
      })
  }

  // The client may load before the injected script runs or after registration
  // completes.
  window.addEventListener('unplugin-offline:register', connect)
  connect()
}
