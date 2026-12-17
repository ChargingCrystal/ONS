import { randomUUID } from 'node:crypto'
import { createError, defineEventHandler, isError, sanitizeStatusCode, type EventHandler, type EventHandlerRequest, type H3Event } from 'h3'
import { apiErrorCodeSchema, type ApiErrorCode } from '../../shared/api-errors'

const errorDetails = {
  invite_invalid: { statusCode: 400, statusMessage: 'Invalid or used invitation' },
  already_paired: { statusCode: 409, statusMessage: 'Already paired' },
  no_space: { statusCode: 403, statusMessage: 'Join or create a space first' },
  space_deleting: { statusCode: 409, statusMessage: 'Space deletion is pending' },
  not_found: { statusCode: 404, statusMessage: 'Not found' },
  quota_exceeded: { statusCode: 409, statusMessage: 'Photo quota exceeded' },
  validation_failed: { statusCode: 400, statusMessage: 'Validation failed' },
  unauthorized: { statusCode: 401, statusMessage: 'Unauthorized' },
  rate_limited: { statusCode: 429, statusMessage: 'Too many requests' },
  upstream_unavailable: { statusCode: 502, statusMessage: 'External data unavailable' },
  internal: { statusCode: 500, statusMessage: 'Internal server error' },
} satisfies Record<ApiErrorCode, { statusCode: number; statusMessage: string }>

export function toApiError(code: ApiErrorCode, statusCode = errorDetails[code].statusCode) {
  return createError({ ...errorDetails[code], statusCode, data: { code } })
}

function apiFailure(error: unknown) {
  if (!isError(error)) return undefined
  const code = apiErrorCodeSchema.safeParse(error.data?.code)
  if (!code.success) return undefined
  return { code: code.data, statusCode: sanitizeStatusCode(error.statusCode, 500) }
}

export function logApiError(event: H3Event, error: unknown) {
  const failure = apiFailure(error) ?? { code: 'internal', statusCode: 500 }
  const requestId = event.context.onsLogRequestId ??= randomUUID()
  console.error(JSON.stringify({
    code: failure.code,
    statusCode: failure.statusCode,
    route: event.context.matchedRoute?.path ?? null,
    timestamp: new Date().toISOString(),
    requestId,
  }))
}

export function defineApiHandler<Response>(handler: EventHandler<EventHandlerRequest, Response>) {
  return defineEventHandler(async event => {
    try {
      return await handler(event)
    } catch (error) {
      const failure = apiFailure(error)
      if (failure) {
        if (failure.code === 'internal') logApiError(event, error)
        throw error
      }
      if (isError(error) && (error.statusCode === 400 || error.statusCode === 413 || error.statusCode === 415)) {
        throw toApiError('validation_failed', error.statusCode)
      }
      const internalError = toApiError('internal')
      logApiError(event, internalError)
      throw internalError
    }
  })
}
