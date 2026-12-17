import { z } from 'zod'

export const apiErrorCodeSchema = z.enum([
  'invite_invalid',
  'already_paired',
  'no_space',
  'space_deleting',
  'not_found',
  'quota_exceeded',
  'validation_failed',
  'unauthorized',
  'rate_limited',
  'upstream_unavailable',
  'internal',
])

export const apiErrorResponseSchema = z.object({
  statusCode: z.number().int(),
  data: z.object({ code: apiErrorCodeSchema }),
})

export const healthUnavailableResponseSchema = apiErrorResponseSchema.extend({
  statusCode: z.literal(503),
  data: z.object({ code: z.literal(apiErrorCodeSchema.enum.internal) }),
})

export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>
export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>
export type HealthUnavailableResponse = z.infer<typeof healthUnavailableResponseSchema>
