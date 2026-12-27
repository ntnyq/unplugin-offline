import { afterEach, expect, it, vi } from 'vitest'
import { fetchWithRetry } from '../../src/sw/retry'
import { fetchEntry, scope } from '../../src/sw/storage'

vi.mock('../../src/sw/storage', () => ({
  fetchEntry: vi.fn<typeof fetchEntry>(),
  scope: { offlineConfig: { options: {} } },
}))

const entry = { url: '/asset', revision: 'test', size: 1 }

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

it.each([
  ['fixed', [100, 200, 300]],
  ['exponential', [100, 300, 550]],
] as const)(
  'uses bounded %s retry delays and preserves the final error',
  async (backoff, times) => {
    vi.useFakeTimers()
    scope.offlineConfig.options.retry = {
      attempts: 4,
      backoff,
      delay: 100,
      maxDelay: 250,
    }
    const error = new TypeError('network')
    const calls: number[] = []
    const start = Date.now()

    vi.mocked(fetchEntry).mockImplementation(() => {
      calls.push(Date.now() - start)

      return Promise.reject(error)
    })
    const result = fetchWithRetry(entry, new AbortController().signal).catch(
      (err: unknown) => err,
    )

    await vi.runAllTimersAsync()
    expect(await result).toBe(error)
    expect(calls).toStrictEqual([0, ...times])
  },
)

it('waits until an HTTP retry date and cancels the timer on abort', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  scope.offlineConfig.options.retry = {
    attempts: 3,
    backoff: 'fixed',
    delay: 50,
    maxDelay: 3000,
  }
  const response = new Response(null, {
    status: 503,
    headers: { 'Retry-After': new Date(2000).toUTCString() },
  })
  const controller = new AbortController()

  vi.mocked(fetchEntry).mockRejectedValue(
    Object.assign(new Error('busy'), { response }),
  )
  const result = fetchWithRetry(entry, controller.signal)

  await vi.advanceTimersByTimeAsync(1999)
  expect(fetchEntry).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(fetchEntry).toHaveBeenCalledTimes(2)
  controller.abort()
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  expect(vi.getTimerCount()).toBe(0)
})
