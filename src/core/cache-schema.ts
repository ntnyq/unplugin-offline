import { z } from 'zod'

/**
 * Timer duration in milliseconds or a string with a unit suffix.
 */
export const time = z.union([
  z.int().positive(),
  z.string().regex(/^\d+(?:\.\d+)?[smh]$/),
])

/**
 * File size or cache budget.
 */
export const size = z.union([
  z.int().nonnegative(),
  z.string().regex(/^\d+(?:\.\d+)?(?:B|KB|MB|GB)$/),
])

/**
 * Limits inherited or overridden by a dedicated runtime cache.
 */
export const cacheLimitsSchema = z
  .strictObject({
    maxTotalSize: size,
    maxFileSize: size,
    maxAge: z.union([time, z.string().regex(/^\d+(?:\.\d+)?d$/)]),
    maxEntries: z.int().positive(),
  })
  .partial()

/**
 * Per-file retry settings accepted by both CLI and programmatic builds.
 */
export const retrySchema = z
  .strictObject({
    attempts: z.int().positive(),
    delay: time,
    backoff: z.enum(['fixed', 'exponential']),
    maxDelay: time,
  })
  .partial()

/**
 * Queue policies must explicitly name at least one endpoint.
 */
export const queueSchema = z.strictObject({
  paths: z.array(z.string().min(1)).min(1),
  methods: z
    .array(z.enum(['POST', 'PUT', 'PATCH', 'DELETE']))
    .min(1)
    .optional(),
  maxEntries: z.int().positive().optional(),
  maxBodySize: size.optional(),
  maxAge: z.union([time, z.string().regex(/^\d+(?:\.\d+)?d$/)]).optional(),
})
