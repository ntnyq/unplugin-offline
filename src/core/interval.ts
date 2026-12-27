import type { Duration } from '../types'

/**
 * Largest delay in milliseconds supported by signed 32-bit browser timers.
 */
const MAX_TIMER_MS = 2 ** 31 - 1

/**
 * Convert a size budget or time interval to an integer and reject invalid values.
 * @param value - Number or string with a unit suffix.
 * @param units - Multiplier for each unit.
 * @param name - Option name used in validation errors.
 * @returns A nonnegative integer in the smallest unit.
 */
export function parseQuantity(
  value: string | number,
  units: Record<string, number>,
  name = 'quantity',
) {
  const match = /^(\d+(?:\.\d+)?)([a-z]+)?$/i.exec(String(value))
  const unit = match?.[2]
  const result =
    Number(match?.[1]) * (unit !== undefined ? (units[unit] ?? NaN) : 1)

  if (!Number.isSafeInteger(result) || result < 0) {
    throw new Error(`Invalid ${name}: ${value}`)
  }

  return result
}

/**
 * @param value - Configured timeout or update interval.
 * @param name - Timer option to identify in validation errors.
 * @returns Milliseconds suitable for a browser timer, or zero if omitted.
 */
export function parseDuration(
  value: Duration | undefined,
  name: 'checkInterval' | 'networkTimeout' | 'retry.delay' | 'retry.maxDelay',
) {
  if (value === undefined) {
    return 0
  }

  const ms = parseQuantity(value, { s: 1000, m: 60_000, h: 3_600_000 }, name)

  if (ms === 0 || ms > MAX_TIMER_MS) {
    throw new Error(`Invalid ${name}: ${value}`)
  }

  return ms
}
