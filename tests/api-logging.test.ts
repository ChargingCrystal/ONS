import { createApp, createRouter, getHeader, getQuery, readBody, toWebHandler } from 'h3'
import { afterEach, expect, test, vi } from 'vitest'
import { defineApiHandler, toApiError } from '../server/utils/api-error'
import { result } from '../server/utils/backend'

const route = '/api/dates/:id'
const privatePath = 'private-date-id'
const privateQuery = 'private-search-text'
const privateBody = 'private-date-title'
const privateHeader = 'private-bearer-token'
const forwardedId = 'c41b1b1f-6bcc-47db-8cee-6e15ddc48f84'
const privateProvider = 'private Supabase provider diagnostic'
const privateDetails = 'private upstream response details'

afterEach(() => vi.restoreAllMocks())

function send(router: ReturnType<typeof createRouter>) {
  return toWebHandler(createApp().use(router))(new Request(`http://ons.test/api/dates/${privatePath}?q=${privateQuery}`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${privateHeader}`,
      'x-request-id': forwardedId,
    },
    body: JSON.stringify({ title: privateBody }),
  }))
}

test.each([
  { origin: 'unexpected handler error', statusCode: 500 },
  { origin: 'unexpected Supabase error', statusCode: 503 },
])('logs only safe request context for an $origin', async ({ origin, statusCode }) => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const router = createRouter().patch(route, defineApiHandler(async event => {
    const body = await readBody(event)
    const raw = JSON.stringify({ authorization: getHeader(event, 'authorization'), body, query: getQuery(event) })
    if (origin === 'unexpected handler error') throw new Error(`${privateProvider} ${raw}`)

    const error = { code: 'XX000', message: privateProvider, details: `${privateDetails} ${raw}` }
    return result({ data: null, error, status: 503 })
  }))

  const response = await send(router)
  expect(response.status).toBe(statusCode)
  expect(await response.json()).toMatchObject({ data: { code: 'internal' } })
  expect(log).toHaveBeenCalledTimes(1)
  expect(log.mock.calls[0]).toEqual([expect.stringMatching(/^\{/)])
  const [line] = log.mock.calls[0]
  expect(JSON.parse(line)).toEqual({
    code: 'internal',
    statusCode,
    route,
    timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
    requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
  })
  for (const value of [privatePath, privateQuery, privateBody, privateHeader, forwardedId, privateProvider, privateDetails, 'XX000']) {
    expect(line).not.toContain(value)
  }
})

test('omits the route when the router has no template', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const app = createApp().use(defineApiHandler(() => { throw new Error(privateProvider) }))
  const response = await toWebHandler(app)(new Request(`http://ons.test/${privatePath}?q=${privateQuery}`))

  expect(response.status).toBe(500)
  expect(log).toHaveBeenCalledTimes(1)
  const [line] = log.mock.calls[0]
  expect(JSON.parse(line)).toMatchObject({ code: 'internal', statusCode: 500, route: null })
  expect(line).not.toContain(privatePath)
  expect(line).not.toContain(privateQuery)
})

test.each(['validation_failed', 'upstream_unavailable'] as const)('leaves expected %s responses out of the app log', async code => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const router = createRouter().patch(route, defineApiHandler(() => { throw toApiError(code) }))

  const response = await send(router)
  expect(await response.json()).toMatchObject({ data: { code } })
  expect(log).not.toHaveBeenCalled()
})
