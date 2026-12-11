import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import * as h3 from 'h3'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { apiErrorResponseSchema, healthUnavailableResponseSchema } from '../shared/api-errors'
import * as contract from '../shared/api-contract'
import * as backend from '../server/utils/backend'

const id = '36ac3324-27c7-4867-91ba-8d73375eacaa'
const invite = '0123456789abcdef0123456789abcdef'
const secret = 'private upstream diagnostic'
const upstream = vi.fn()
let configured = true
const fetchHttp = globalThis.fetch
let server: ReturnType<typeof createServer>
let origin: string

const now = '2026-11-26T10:00:00+00:00'
const coordinates = { lat: 52, lon: 12 }
const partner = { user_id: id, ...coordinates }
const date = { id, space_id: id, title: 'Cinema', category: 'movie', status: 'planned', meeting_at: null, created_at: now }
const space = { id, invite, members: [{ user_id: id, slot: 1, display_name: null }] }
const dashboardMonths = Array.from({ length: 12 }, (_, index) => new Date(Date.UTC(2026, index - 1, 1)).toISOString().slice(0, 7))
const dashboard = {
  serverTime: now,
  nextMeeting: null,
  categoriesByMonth: [{ month: '2026-11', category: 'movie', total: 1 }],
  datesByMonth: dashboardMonths.map((month, index) => ({ month, total: index === 11 ? 1 : 0 })),
  meetingDaysByMonth: dashboardMonths.map((month, index) => ({ month, meetingDays: index === 11 ? 2 : 0 })),
  averageDaysBetweenMeetings: 3,
}
const photo = { id, path: id + '/' + id, fullPath: 'gallery/' + id + '/' + id }

beforeAll(async () => {
  for (const name of ['defineEventHandler', 'createError', 'getHeader', 'getRouterParam', 'getValidatedRouterParams', 'getValidatedQuery', 'readBody', 'readValidatedBody', 'sendNoContent'] as const) {
    vi.stubGlobal(name, h3[name])
  }
  for (const [name, value] of Object.entries(backend)) {
    vi.stubGlobal(name, value)
  }
  vi.stubGlobal('useRuntimeConfig', () => ({
    public: configured ? { supabaseUrl: 'http://supabase.test', supabaseKey: 'public-key' } : {},
  }))
  vi.stubGlobal('fetch', upstream)

  const router = h3.createRouter()
  router.get('/api/health', (await import('../server/api/health.get')).default)
  router.get('/api/space', (await import('../server/api/space/index.get')).default)
  router.post('/api/space', (await import('../server/api/space/index.post')).default)
  router.delete('/api/space', (await import('../server/api/space/index.delete')).default)
  router.post('/api/space/join', (await import('../server/api/space/join.post')).default)
  router.get('/api/dates', (await import('../server/api/dates/index.get')).default)
  router.post('/api/dates', (await import('../server/api/dates/index.post')).default)
  router.patch('/api/dates/:id', (await import('../server/api/dates/[id].patch')).default)
  router.delete('/api/dates/:id', (await import('../server/api/dates/[id].delete')).default)
  router.put('/api/location', (await import('../server/api/location.put')).default)
  router.get('/api/location', (await import('../server/api/location.get')).default)
  router.get('/api/profile', (await import('../server/api/profile/index.get')).default)
  router.put('/api/profile', (await import('../server/api/profile/index.put')).default)
  router.post('/api/space/invite', (await import('../server/api/space/invite.post')).default)
  router.delete('/api/space/membership', (await import('../server/api/space/membership.delete')).default)
  router.delete('/api/location', (await import('../server/api/location.delete')).default)
  router.get('/api/dashboard', (await import('../server/api/dashboard.get')).default)
  router.post('/api/photos/upload-url', (await import('../server/api/photos/upload-url.post')).default)
  router.post('/api/photos/confirm', (await import('../server/api/photos/confirm.post')).default)
  router.use('/api/photos', (await import('../server/api/photos/index')).default)
  router.delete('/api/photos/uploads/:uploadId', (await import('../server/api/photos/uploads/[uploadId].delete')).default)
  router.delete('/api/photos/:name', (await import('../server/api/photos/[name].delete')).default)
  router.put('/api/photos/:name/reaction', (await import('../server/api/photos/[name]/reaction.put')).default)
  router.delete('/api/photos/:name/reaction', (await import('../server/api/photos/[name]/reaction.delete')).default)
  server = createServer(h3.toNodeListener(h3.createApp().use(router))).listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
})

afterAll(async () => {
  vi.unstubAllGlobals()
  if (server?.listening) {
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
    })
  }
})

beforeEach(() => {
  configured = true
  upstream.mockReset().mockRejectedValue(new Error(secret))
})

function postgresError(code: string, status: number) {
  upstream.mockResolvedValueOnce(Response.json({ code, message: secret }, { status }))
}

function request(method: string, path: string, body?: BodyInit, token = true, contentType = 'application/json') {
  const headers = new Headers({ accept: 'application/json', 'content-type': contentType })
  if (token) {
    headers.set('authorization', 'Bearer test-token')
  }
  return fetchHttp(origin + '/api' + path, { method, body, headers })
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status)
  const json = await response.json()
  expect(apiErrorResponseSchema.parse(json)).toEqual({ statusCode: status, data: { code } })
  expect(JSON.stringify(json)).not.toContain(secret)
  return json
}

test('returns invite_invalid for a well-formed, rejected invite', async () => {
  postgresError('22023', 400)
  await expectError(await request('POST', '/space/join', JSON.stringify({ code: invite })), 400, 'invite_invalid')
})

test.each(['/space', '/space/join'])('returns already_paired for membership conflicts on %s', async (path) => {
  postgresError('23505', 409)
  const body = path.endsWith('/join') ? JSON.stringify({ code: invite }) : undefined
  await expectError(await request('POST', path, body), 409, 'already_paired')
})

test.each([
  ['POST', '/dates', { title: 'Cinema', category: 'movie' }],
  ['PUT', '/location', { lat: 52, lon: 12 }],
] as const)('returns no_space for an unpaired %s %s', async (method, path, body) => {
  upstream.mockImplementation(async input => {
    if (String(input).endsWith('/rpc/my_space')) return Response.json(null)
    return Response.json({ code: '42501', message: secret }, { status: 403 })
  })
  await expectError(await request(method, path, JSON.stringify(body)), 403, 'no_space')
  expect(upstream).toHaveBeenCalledTimes(1)
})

test('returns not_found for a missing or inaccessible date', async () => {
  postgresError('PGRST116', 406)
  await expectError(await request('DELETE', '/dates/' + id), 404, 'not_found')
})

test.each([
  ['PATCH', '/dates/not-a-uuid', '{"title":"Cinema"}'],
  ['DELETE', '/dates/not-a-uuid'],
  ['DELETE', '/photos/not-a-uuid'],
  ['GET', '/dates?offset=-1'],
  ['POST', '/space/join', '{"code":"bad"}'],
  ['POST', '/dates', '{'],
])('returns validation_failed for an invalid %s %s', async (method, path, body) => {
  await expectError(await request(method, path, body), 400, 'validation_failed')
  expect(upstream).not.toHaveBeenCalled()
})

test('does not route binary uploads through Nitro', async () => {
  const response = await request('POST', '/photos', 'bytes', true, 'image/png')
  await expectError(response, 405, 'validation_failed')
  expect(response.headers.get('allow')).toBe('GET, HEAD')
  expect(upstream).not.toHaveBeenCalled()
})

test.each([
  [{ mime: 'text/plain', size: 5 }, 415],
  [{ mime: 'image/png', size: 5242881 }, 413],
] as const)('rejects invalid signed-upload metadata %j', async (body, status) => {
  await expectError(await request('POST', '/photos/upload-url', JSON.stringify(body)), status, 'validation_failed')
  expect(upstream).not.toHaveBeenCalled()
})

test('rejects an over-quota reservation before signing', async () => {
  postgresError('PT409', 409)
  const response = await request('POST', '/photos/upload-url', '{"mime":"image/png","size":42}')
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ data: { code: 'quota_exceeded' } })
  expect(upstream).toHaveBeenCalledTimes(1)
})

test('returns the same not_found for an invisible or missing photo', async () => {
  upstream.mockResolvedValueOnce(Response.json(id))
  upstream.mockResolvedValueOnce(Response.json([]))
  await expectError(await request('DELETE', '/photos/' + id), 404, 'not_found')
  expect(upstream).toHaveBeenCalledTimes(2)
})

test('returns unauthorized for missing and rejected bearer tokens', async () => {
  await expectError(await request('GET', '/dashboard', undefined, false), 401, 'unauthorized')
  expect(upstream).not.toHaveBeenCalled()
  postgresError('PGRST301', 401)
  await expectError(await request('GET', '/dashboard'), 401, 'unauthorized')
})

test('returns internal when Supabase configuration is unavailable', async () => {
  configured = false
  await expectError(await request('GET', '/dashboard'), 503, 'internal')
})

test('returns internal for unexpected upstream errors without claiming a pairing conflict', async () => {
  postgresError('23505', 409)
  await expectError(await request('GET', '/dashboard'), 500, 'internal')
})

test('the shared dashboard contract includes date totals, meeting days, and the window average in the HTTP response', async () => {
  upstream.mockResolvedValueOnce(Response.json(dashboard))
  const response = await request('GET', '/dashboard')
  expect(response.status).toBe(200)
  expect(contract.dashboardResponseSchema.parse(await response.json())).toEqual(dashboard)
})

test('public health runs a fresh anonymous database probe on every request', async () => {
  upstream.mockImplementation(async () => Response.json(true))
  for (const token of [false, true]) {
    const response = await request('GET', '/health', undefined, token)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(contract.healthResponseSchema.parse(await response.json())).toEqual({ status: 'ok' })
  }
  expect(upstream).toHaveBeenCalledTimes(2)
  for (const [input, init] of upstream.mock.calls) {
    expect(new URL(String(input)).pathname).toBe('/rest/v1/rpc/database_health')
    const headers = new Headers(init.headers)
    expect(headers.get('apikey')).toBe('public-key')
    expect(headers.get('authorization')).not.toBe('Bearer test-token')
  }
})

test('returns unavailable for health when Supabase configuration is missing', async () => {
  configured = false
  const body = await expectError(await request('GET', '/health', undefined, false), 503, 'internal')
  expect(healthUnavailableResponseSchema.parse(body)).toEqual({ statusCode: 503, data: { code: 'internal' } })
  expect(upstream).not.toHaveBeenCalled()
})

test.each([401, 404, 500])('returns unavailable for health when Supabase returns %s', async (status) => {
  postgresError('PGRST001', status)
  const response = await request('GET', '/health', undefined, false)
  expect(response.headers.get('cache-control')).toBe('no-store')
  await expectError(response, 503, 'internal')
})

test.each([false, null, 'true'])('returns unavailable for health when the probe returns %j', async (value) => {
  upstream.mockResolvedValueOnce(Response.json(value))
  await expectError(await request('GET', '/health', undefined, false), 503, 'internal')
})

test('returns unavailable for health when Supabase is unreachable', async () => {
  await expectError(await request('GET', '/health', undefined, false), 503, 'internal')
})

test('returns unavailable for health when the database probe times out', async () => {
  const abort = vi.fn()
  upstream.mockImplementationOnce((_input, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      abort()
      reject(signal.reason)
    }, { once: true })
  }))
  await expectError(await request('GET', '/health', undefined, false), 503, 'internal')
  expect(abort).toHaveBeenCalledOnce()
}, 8_000)

test.each([
  ['POST', '/dates', { title: 'Cinema', category: 'Kino' }],
  ['PATCH', '/dates/' + id, { category: 'cinema' }],
  ['GET', '/dates?category=film'],
  ['GET', '/dates?category='],
  ['GET', '/dates?category=%20movie%20'],
] as const)('rejects a non-key category on %s %s before reaching Supabase', async (method, path, body) => {
  if (method === 'POST') {
    upstream.mockResolvedValueOnce(Response.json(id))
  }
  upstream.mockResolvedValueOnce(Response.json(method === 'GET' ? [] : date))
  await expectError(await request(method, path, body ? JSON.stringify(body) : undefined), 400, 'validation_failed')
  expect(upstream).not.toHaveBeenCalled()
})

test.each([
  { method: 'GET', path: '/space', schema: contract.spaceResponseSchema, upstreamData: [space] },
  { method: 'POST', path: '/space', schema: contract.spaceIdResponseSchema, upstreamData: [id] },
  { method: 'POST', path: '/space/join', schema: contract.spaceIdResponseSchema, upstreamData: [id], body: { code: invite } },
  { method: 'GET', path: '/dates', schema: contract.datesResponseSchema, upstreamData: [[date]] },
  { method: 'POST', path: '/dates', schema: contract.dateResponseSchema, upstreamData: [id, date], body: { title: 'Cinema', category: 'movie' } },
  { method: 'PATCH', path: '/dates/' + id, schema: contract.dateResponseSchema, upstreamData: [date], body: { title: 'Cinema' } },
  { method: 'GET', path: '/location', schema: contract.locationResponseSchema, upstreamData: [[partner]] },
  { method: 'PUT', path: '/location', schema: contract.savedLocationResponseSchema, upstreamData: [id, { ...partner, space_id: id }], body: coordinates },
  { method: 'GET', path: '/dashboard', schema: contract.dashboardResponseSchema, upstreamData: [dashboard] },
  {
    method: 'GET',
    path: '/photos',
    schema: contract.photosResponseSchema,
    upstreamData: [
      id,
      [{ id, path: photo.path, mime: 'image/png', size: 10, uploaded_by: id, created_at: now, photo_reactions: [] }],
      [{ path: photo.path, error: null, signedURL: '/object/sign/' + photo.fullPath + '?token=test' }],
    ],
  },
])('$method $path matches its shared response schema', async ({ method, path, schema, upstreamData, body }) => {
  for (const data of upstreamData) {
    upstream.mockResolvedValueOnce(Response.json(data))
  }
  const response = await request(method, path, body === undefined ? undefined : JSON.stringify(body))
  expect(response.status).toBe(200)
  schema.parse(await response.json())
})

test('maps each gallery photo to its reactions and keeps an empty array for an unreacted photo', async () => {
  const secondId = 'cee745e4-92ae-4cab-bbec-c71ee223a23a'
  const secondPath = `${id}/${secondId}`
  const stored = { mime: 'image/png', size: 10, uploaded_by: id, created_at: now }
  upstream.mockResolvedValueOnce(Response.json(id))
  upstream.mockResolvedValueOnce(Response.json([
    { ...stored, id, path: photo.path, photo_reactions: [{ user_id: id, reaction: 'heart' }] },
    { ...stored, id: secondId, path: secondPath, photo_reactions: [] },
  ]))
  upstream.mockResolvedValueOnce(Response.json([
    { path: photo.path, error: null, signedURL: '/object/sign/' + photo.fullPath + '?token=test' },
  ]))
  const response = await request('GET', '/photos')
  expect(response.status).toBe(200)
  const photos = contract.photosWithReactionsResponseSchema.parse(await response.json())
  expect(photos.map(({ name, reactions }) => ({ name, reactions }))).toEqual([
    { name: id, reactions: [{ userId: id, reaction: 'heart' }] },
    { name: secondId, reactions: [] },
  ])
  expect(photos[1]?.url).toBeNull()
})

test.each([
  ['PUT', { reaction: 'heart' }, 'heart'],
  ['DELETE', undefined, null],
] as const)('uses the caller JWT for %s /photos/:name/reaction and returns 204', async (method, body, reaction) => {
  upstream.mockResolvedValueOnce(Response.json(null))
  const response = await request(method, `/photos/${id}/reaction`, body && JSON.stringify(body))
  expect(response.status).toBe(204)
  expect(upstreamPaths()).toEqual(['/rest/v1/rpc/set_photo_reaction'])
  const options = upstream.mock.calls[0][1]
  expect(new Headers(options.headers).get('authorization')).toBe('Bearer test-token')
  expect(JSON.parse(String(options.body))).toEqual({ target_photo_id: id, reaction_key: reaction })
})

test.each([
  ['PUT', 'missing', { reaction: 'heart' }],
  ['PUT', id, { reaction: '❤️' }],
  ['PUT', id, { reaction: 'heart', userId: id }],
  ['DELETE', 'missing', undefined],
] as const)('rejects invalid photo reaction requests on %s', async (method, photoId, body) => {
  await expectError(await request(method, `/photos/${photoId}/reaction`, body && JSON.stringify(body)), 400, 'validation_failed')
  expect(upstream).not.toHaveBeenCalled()
})

test.each([
  ['PT403', 403, 'no_space'],
  ['PT404', 404, 'not_found'],
] as const)('maps rejected photo reactions from Postgres %s to %s', async (pgCode, status, code) => {
  postgresError(pgCode, status)
  await expectError(await request('PUT', `/photos/${id}/reaction`, JSON.stringify({ reaction: 'laugh' })), status, code)
})

test('signs the reserved path and confirms stored photo metadata', async () => {
  upstream.mockResolvedValueOnce(Response.json({ uploadId: id, path: photo.path }))
  upstream.mockResolvedValueOnce(Response.json({ url: '/object/upload/sign/' + photo.fullPath + '?token=test-token' }))
  const requestBody = contract.photoUploadUrlRequestSchema.parse({ mime: 'image/png', size: 5242880 })
  const signed = await request('POST', '/photos/upload-url', JSON.stringify(requestBody))
  expect(signed.status).toBe(200)
  expect(contract.photoUploadUrlResponseSchema.parse(await signed.json())).toMatchObject({
    uploadId: id, path: photo.path, token: 'test-token',
  })
  expect(String(upstream.mock.calls[1][0])).toContain('/object/upload/sign/' + photo.fullPath)

  const stored = { id, space_id: id, path: photo.path, mime: 'image/png', size: 5242880, uploaded_by: id, created_at: now }
  upstream.mockResolvedValueOnce(Response.json(stored))
  const confirmed = await request('POST', '/photos/confirm', JSON.stringify({ uploadId: id }))
  expect(confirmed.status).toBe(200)
  expect(contract.photoResponseSchema.parse(await confirmed.json())).toEqual(stored)
})

test('rejects invalid photo upload cancellation IDs before contacting Supabase', async () => {
  await expectError(await request('DELETE', '/photos/uploads/not-a-uuid'), 400, 'validation_failed')
  expect(upstream).not.toHaveBeenCalled()
})

test('removes an unconfirmed file with the caller JWT and retries failed photo upload cancellation safely', async () => {
  const path = `/photos/uploads/${id}`
  for (const storageResponse of [Response.json({ message: secret }, { status: 500 }), Response.json([]), Response.json([])]) {
    upstream.mockClear()
    upstream.mockResolvedValueOnce(Response.json(id))
    upstream.mockResolvedValueOnce(Response.json(photo.path))
    upstream.mockResolvedValueOnce(storageResponse)
    const response = await request('DELETE', path)
    if (storageResponse.ok) {
      expect(response.status).toBe(204)
    } else {
      await expectError(response, 500, 'internal')
    }
    expect(upstreamPaths()).toEqual([
      '/rest/v1/rpc/my_space', '/rest/v1/rpc/cancel_photo_upload', '/storage/v1/object/gallery',
    ])
    expect(JSON.parse(String(upstream.mock.calls[1][1].body))).toEqual({ photo_upload_id: id })
    const storageRequest = upstream.mock.calls[2][1]
    expect(new Headers(storageRequest.headers).get('authorization')).toBe('Bearer test-token')
    expect(JSON.parse(String(storageRequest.body)).prefixes).toEqual([photo.path])
  }
})

test('returns 204 for an unavailable photo upload cancellation without deleting storage', async () => {
  upstream.mockResolvedValueOnce(Response.json(null))
  expect((await request('DELETE', `/photos/uploads/${id}`)).status).toBe(204)
  expect(upstreamPaths()).toEqual(['/rest/v1/rpc/my_space'])

  upstream.mockClear()
  upstream.mockResolvedValueOnce(Response.json(id))
  upstream.mockResolvedValueOnce(Response.json(null))
  expect((await request('DELETE', `/photos/uploads/${id}`)).status).toBe(204)
  expect(upstreamPaths()).toEqual(['/rest/v1/rpc/my_space', '/rest/v1/rpc/cancel_photo_upload'])
})

test('filters dates by a category key and returns the shared date shape', async () => {
  upstream.mockResolvedValueOnce(Response.json([date]))
  const response = await request('GET', '/dates?category=movie')
  expect(response.status).toBe(200)
  expect(contract.datesResponseSchema.parse(await response.json())).toEqual([date])
  const upstreamUrl = new URL(String(upstream.mock.calls[0][0]))
  expect(upstreamUrl.searchParams.get('category')).toBe('eq.movie')
})

test('returns a profile even before a name is set', async () => {
  upstream.mockResolvedValueOnce(Response.json({ display_name: null }))
  const response = await request('GET', '/profile')
  expect(response.status).toBe(200)
  expect(contract.profileResponseSchema.parse(await response.json())).toEqual({ display_name: null })
})

test('trims and saves a profile name', async () => {
  upstream.mockResolvedValueOnce(Response.json({ display_name: 'Alex' }))
  const response = await request('PUT', '/profile', '{"display_name":" Alex "}')
  expect(response.status).toBe(200)
  expect(contract.profileResponseSchema.parse(await response.json())).toEqual({ display_name: 'Alex' })
  expect(JSON.parse(String(upstream.mock.calls[0][1].body))).toEqual({ display_name: 'Alex' })
})

test.each([
  [{ lat: 52.51234, lon: 13.40567 }, { lat: 52.51, lon: 13.41 }],
  [{ lat: 1.005, lon: -12.345 }, { lat: 1.01, lon: -12.35 }],
  [{ lat: -89.999, lon: 179.999 }, { lat: -90, lon: 180 }],
])('rounds location coordinates from %j to %j before saving', async (input, rounded) => {
  const saved = { user_id: id, space_id: id, ...rounded }
  upstream.mockResolvedValueOnce(Response.json(id))
  upstream.mockResolvedValueOnce(Response.json(saved))

  const response = await request('PUT', '/location', JSON.stringify(input))
  expect(response.status).toBe(200)
  expect(contract.savedLocationResponseSchema.parse(await response.json())).toEqual(saved)
  expect(JSON.parse(String(upstream.mock.calls[1][1].body))).toEqual(rounded)
})

test.each([{ lat: 90.0001, lon: 0 }, { lat: 0, lon: -180.0001 }])(
  'validates the original location ranges before rounding %j', async input => {
    await expectError(await request('PUT', '/location', JSON.stringify(input)), 400, 'validation_failed')
    expect(upstream).not.toHaveBeenCalled()
  },
)

test('rejects blank profile names without querying Supabase', async () => {
  await expectError(await request('PUT', '/profile', '{"display_name":" "}'), 400, 'validation_failed')
  expect(upstream).not.toHaveBeenCalled()
})

test('returns partner display names on the space response', async () => {
  upstream.mockImplementationOnce(async input => {
    const useRpc = String(input).endsWith('/rpc/space_details')
    return Response.json(useRpc ? { ...space, members: [{ ...space.members[0], display_name: 'Alex' }] } : space)
  })
  const response = await request('GET', '/space')
  expect(response.status).toBe(200)
  expect(contract.spaceResponseSchema.parse(await response.json()).members[0].display_name).toBe('Alex')
})

test.each(['2026-12-09T15:00:00+00:00', null])('keeps pending deletion visible on GET /space with retry time %s', async retryAt => {
  upstream.mockResolvedValueOnce(Response.json({ ...space, invite: null, deletion: { retryAt } }))
  const response = await request('GET', '/space')
  expect(response.status).toBe(200)
  expect(contract.spaceResponseSchema.parse(await response.json()).deletion).toEqual({ retryAt })
})

test.each([
  { path: '/space/invite', body: undefined },
  { path: '/photos/upload-url', body: JSON.stringify({ mime: 'image/png', size: 10 }) },
])('returns space_deleting for POST $path in a pending space', async ({ path, body }) => {
  postgresError('PT423', 423)
  await expectError(await request('POST', path, body), 409, 'space_deleting')
})

test('returns space_deleting when the space is fenced after reserving but before signing an upload', async () => {
  upstream.mockResolvedValueOnce(Response.json({ uploadId: id, path: photo.path }))
  upstream.mockResolvedValueOnce(Response.json({ message: secret }, { status: 403 }))
  upstream.mockResolvedValueOnce(Response.json({ ...space, deletion: { retryAt: now } }))
  await expectError(await request('POST', '/photos/upload-url', '{"mime":"image/png","size":10}'), 409, 'space_deleting')
})

test('regenerates invites and returns the new code', async () => {
  upstream.mockResolvedValueOnce(Response.json(invite))
  const response = await request('POST', '/space/invite')
  expect(response.status).toBe(200)
  expect(contract.inviteResponseSchema.parse(await response.json())).toEqual({ invite })
})

test.each([
  ['PT403', 403, 'no_space'],
  ['PT409', 409, 'already_paired'],
] as const)('maps invite rotation failure %s', async (state, status, code) => {
  postgresError(state, status)
  await expectError(await request('POST', '/space/invite'), status, code)
})

test.each(['/space/membership', '/location'])('returns an empty 204 for DELETE %s', async path => {
  upstream.mockResolvedValueOnce(new Response(null, { status: 204 }))
  const response = await request('DELETE', path)
  expect(response.status).toBe(204)
  contract.noContentResponseSchema.parse(await response.text())
})

const deletionPlan = { spaceId: id, retryAt: null }
const deletionRequest = JSON.stringify({ spaceId: id })
const nestedPhotoPath = `${id}/legacy/photo.png`

function galleryPage(paths: string[], nextCursor?: string) {
  return Response.json({
    objects: paths.map(key => ({ key })),
    folders: [],
    hasNext: Boolean(nextCursor),
    nextCursor,
  })
}

function upstreamPaths() {
  return upstream.mock.calls.map(([url]) => new URL(String(url)).pathname)
}

test('rejects invalid IDs before requesting space deletion', async () => {
  await expectError(await request('DELETE', '/space', '{"spaceId":"invalid"}'), 400, 'validation_failed')
  expect(upstream).not.toHaveBeenCalled()
})

test('returns 204 without touching storage if the requested space is no longer the active space', async () => {
  upstream.mockResolvedValueOnce(Response.json(null))
  expect((await request('DELETE', '/space', deletionRequest)).status).toBe(204)
  expect(upstreamPaths()).toEqual(['/rest/v1/rpc/prepare_space_deletion'])
})

test.each([
  { path: '/space', body: deletionRequest, leaveOnly: false },
  { path: '/space/membership', body: undefined, leaveOnly: true },
])('DELETE $path reports when gallery cleanup can be retried', async ({ path, body, leaveOnly }) => {
  const retryAt = '2026-12-09T15:00:00+00:00'
  upstream.mockResolvedValueOnce(Response.json({ spaceId: id, retryAt }))
  const response = await request('DELETE', path, body)
  expect(response.status).toBe(202)
  expect(await response.json()).toEqual({ spaceId: id, retryAt })
  expect(upstreamPaths()).toEqual(['/rest/v1/rpc/prepare_space_deletion'])
  expect(JSON.parse(String(upstream.mock.calls[0][1].body))).toEqual({
    target_space_id: leaveOnly ? null : id,
    leave_only: leaveOnly,
  })
})

test('last membership deletion removes each gallery page with the user JWT before deleting the space', async () => {
  for (const response of [
    Response.json(deletionPlan), Response.json(id), galleryPage([photo.path], 'next-page'),
    Response.json([]), galleryPage([nestedPhotoPath]), Response.json([]), Response.json(null),
  ]) {
    upstream.mockResolvedValueOnce(response)
  }
  expect((await request('DELETE', '/space/membership')).status).toBe(204)
  expect(upstreamPaths()).toEqual([
    '/rest/v1/rpc/prepare_space_deletion', '/rest/v1/rpc/my_space',
    '/storage/v1/object/list-v2/gallery', '/storage/v1/object/gallery',
    '/storage/v1/object/list-v2/gallery', '/storage/v1/object/gallery',
    '/rest/v1/rpc/delete_space',
  ])
  for (const index of [2, 3, 4, 5]) {
    expect(new Headers(upstream.mock.calls[index][1].headers).get('authorization')).toBe('Bearer test-token')
  }
  expect(JSON.parse(String(upstream.mock.calls[2][1].body)).prefix).toBe(`${id}/`)
  expect(JSON.parse(String(upstream.mock.calls[3][1].body)).prefixes).toEqual([photo.path])
  expect(JSON.parse(String(upstream.mock.calls[4][1].body)).cursor).toBe('next-page')
  expect(JSON.parse(String(upstream.mock.calls[5][1].body)).prefixes).toEqual([nestedPhotoPath])
  expect(JSON.parse(String(upstream.mock.calls[6][1].body))).toEqual({ target_space_id: id })
})

test('retries space deletion after a partial gallery failure and then a database failure', async () => {
  for (const response of [
    Response.json(deletionPlan), Response.json(id), galleryPage([photo.path], 'next-page'),
    Response.json([]), galleryPage([nestedPhotoPath]), Response.json({ message: secret }, { status: 500 }),
  ]) {
    upstream.mockResolvedValueOnce(response)
  }
  await expectError(await request('DELETE', '/space', deletionRequest), 500, 'internal')
  expect(upstreamPaths()).not.toContain('/rest/v1/rpc/delete_space')

  upstream.mockClear()
  for (const response of [
    Response.json(deletionPlan), Response.json(id), galleryPage([nestedPhotoPath]), Response.json([]),
    Response.json({ code: 'XX000', message: secret }, { status: 500 }),
  ]) {
    upstream.mockResolvedValueOnce(response)
  }
  await expectError(await request('DELETE', '/space', deletionRequest), 500, 'internal')
  expect(upstreamPaths().at(-1)).toBe('/rest/v1/rpc/delete_space')

  upstream.mockClear()
  for (const response of [Response.json(deletionPlan), Response.json(id), galleryPage([]), Response.json(null)]) {
    upstream.mockResolvedValueOnce(response)
  }
  expect((await request('DELETE', '/space', deletionRequest)).status).toBe(204)
  expect(upstreamPaths().at(-1)).toBe('/rest/v1/rpc/delete_space')
  expect(upstreamPaths()).not.toContain('/storage/v1/object/gallery')
})

test.each([
  { method: 'GET', path: '/space', upstreamData: [null] },
  { method: 'DELETE', path: '/dates/' + id, upstreamData: [{ id }] },
  { method: 'DELETE', path: '/photos/' + id, upstreamData: [id, [{ path: photo.path }], [], null] },
])('$method $path returns the shared empty response', async ({ method, path, upstreamData }) => {
  for (const data of upstreamData) {
    upstream.mockResolvedValueOnce(Response.json(data))
  }
  const response = await request(method, path)
  expect(response.status).toBe(204)
  contract.noContentResponseSchema.parse(await response.text())
})
