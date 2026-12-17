import { createApp, createRouter, toWebHandler } from 'h3'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { geocodeResponseSchema, weatherResponseSchema } from '../shared/api-contract'
import { apiErrorResponseSchema } from '../shared/api-errors'

const first = '36ac3324-27c7-4867-91ba-8d73375eacaa'
const second = 'b77a61bb-234e-4858-8ba1-ce08d6919af4'
const lease = '2a25f433-e77c-44ae-a120-b573c60840b0'
const nominatimUrl = 'https://nominatim.openstreetmap.org/search'
const privateMessage = 'private upstream diagnostic'
const provider = vi.fn<(url: URL, init?: RequestInit) => Promise<Response>>()
const cache = new Map<string, unknown>()
const members = [
  { user_id: first, slot: 1, lat: 52.5162, lon: 13.3777 },
  { user_id: second, slot: 2, lat: 52.0907, lon: 5.1214 },
]
let savedLocations: { user_id: string, slot: number, lat: number | null, lon: number | null }[] = members
let permitAvailable = true
let permitReleaseStatus = 204
let handle: ReturnType<typeof toWebHandler>

beforeAll(async () => {
  vi.stubGlobal('useRuntimeConfig', () => ({
    nominatimSearchUrl: nominatimUrl,
    public: { supabaseUrl: 'https://supabase.test', supabaseKey: 'public-key' },
  }))
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input)
    if (url.hostname !== 'supabase.test') return provider(url, init)
    if (new Headers(init?.headers).get('authorization') !== 'Bearer test-token') {
      return Response.json({ code: 'PGRST301', message: privateMessage }, { status: 401 })
    }
    const args = JSON.parse(String(init?.body))
    const key = `${args.provider_name}:${args.cache_key}`
    switch (url.pathname) {
      case '/rest/v1/rpc/read_external_data_cache': return Response.json(cache.get(key) ?? null)
      case '/rest/v1/rpc/write_external_data_cache':
        cache.set(key, args.response_data)
        return new Response(null, { status: 204 })
      case '/rest/v1/rpc/acquire_geocode_permit': return Response.json(permitAvailable ? lease : null)
      case '/rest/v1/rpc/release_geocode_permit': return permitReleaseStatus === 204
        ? new Response(null, { status: 204 })
        : Response.json({ code: 'XX000', message: privateMessage }, { status: permitReleaseStatus })
      case '/rest/v1/rpc/weather_members': return Response.json(savedLocations)
      default: throw new Error(`Unexpected Supabase request to ${url.pathname}`)
    }
  })

  const router = createRouter()
  router.get('/api/geocode', (await import('../server/api/geocode.get')).default)
  router.get('/api/weather', (await import('../server/api/weather.get')).default)
  handle = toWebHandler(createApp().use(router))
})

beforeEach(() => {
  provider.mockReset()
  cache.clear()
  savedLocations = members
  permitAvailable = true
  permitReleaseStatus = 204
})

afterAll(() => vi.unstubAllGlobals())

function request(path: string, token: string | null = 'test-token') {
  const headers = token ? { authorization: `Bearer ${token}` } : undefined
  return handle(new Request(`http://ons.test/api${path}`, { headers }))
}

async function expectError(response: Response, statusCode: number, code: string) {
  expect(response.status).toBe(statusCode)
  const data = await response.json()
  expect(apiErrorResponseSchema.parse(data)).toEqual({ statusCode, data: { code } })
  expect(JSON.stringify(data)).not.toContain(privateMessage)
}

test('geocodes a submitted query with the Nominatim policy settings and rounds results', async () => {
  provider.mockResolvedValueOnce(Response.json([
    { display_name: 'Berlin, Germany', lat: '52.5162', lon: '13.3777', place_id: 1 },
  ]))
  const response = await request('/geocode?q=%20Berlin%20')
  expect(response.status).toBe(200)
  expect(geocodeResponseSchema.parse(await response.json())).toEqual({
    results: [{ label: 'Berlin, Germany', lat: 52.52, lon: 13.38 }],
  })
  expect(provider).toHaveBeenCalledTimes(1)
  const [[url, options]] = provider.mock.calls
  expect(url.origin + url.pathname).toBe(nominatimUrl)
  expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'Berlin', format: 'jsonv2', limit: '5' })
  expect(new Headers(options?.headers).get('user-agent')).toMatch(/Ons/)
})

test('uses cached empty geocoding results even while the global permit is busy', async () => {
  provider.mockResolvedValueOnce(Response.json([]))
  expect(await (await request('/geocode?q=Unknown')).json()).toEqual({ results: [] })
  permitAvailable = false
  expect(await (await request('/geocode?q=unknown')).json()).toEqual({ results: [] })
  expect(provider).toHaveBeenCalledTimes(1)
})

test('logs a failed geocoding permit release safely and preserves the successful response', async () => {
  permitReleaseStatus = 503
  provider.mockResolvedValueOnce(Response.json([]))
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const response = await request('/geocode?q=private-place')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ results: [] })
    expect(log).toHaveBeenCalledTimes(1)
    const [line] = log.mock.calls[0]
    expect(JSON.parse(line)).toMatchObject({ code: 'internal', statusCode: 503, route: '/api/geocode' })
    expect(line).not.toContain(privateMessage)
    expect(line).not.toContain('private-place')
  } finally {
    log.mockRestore()
  }
})

test('returns a retry hint for a geocoding miss when the global permit is busy', async () => {
  permitAvailable = false
  const response = await request('/geocode?q=Berlin')
  await expectError(response, 429, 'rate_limited')
  expect(response.headers.get('retry-after')).toBe('1')
  expect(provider).not.toHaveBeenCalled()
})

test.each(['/geocode', '/geocode?q=%20', '/geocode?q=Berlin&q=Bonn', '/weather?lat=42'])('validates %s', async path => {
  await expectError(await request(path), 400, 'validation_failed')
  expect(provider).not.toHaveBeenCalled()
})

test.each(['/geocode?q=Berlin', '/weather'])('requires a valid Supabase token for %s', async path => {
  await expectError(await request(path, null), 401, 'unauthorized')
  await expectError(await request(path, 'expired-token'), 401, 'unauthorized')
  expect(provider).not.toHaveBeenCalled()
})

test('fetches current Celsius weather for both saved rounded locations and reuses the cached measurements', async () => {
  provider.mockImplementation(async url => Response.json({
    current: { temperature_2m: url.searchParams.get('latitude') === '52.52' ? 12.3 : 15, weather_code: 3 },
  }))
  const expected = { members: [
    { userId: first, weather: { temperatureC: 12.3, weatherCode: 3 } },
    { userId: second, weather: { temperatureC: 15, weatherCode: 3 } },
  ] }
  for (const response of [await request('/weather'), await request('/weather')]) {
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(weatherResponseSchema.parse(await response.json())).toEqual(expected)
  }
  expect(provider).toHaveBeenCalledTimes(2)
  const urls = provider.mock.calls.map(([url]) => url)
  expect(urls.map(url => [url.searchParams.get('latitude'), url.searchParams.get('longitude')])).toEqual([
    ['52.52', '13.38'], ['52.09', '5.12'],
  ])
  for (const url of urls) {
    expect(url.origin + url.pathname).toBe('https://api.open-meteo.com/v1/forecast')
    expect(url.searchParams.get('current')).toBe('temperature_2m,weather_code')
    expect(url.searchParams.get('temperature_unit')).toBe('celsius')
  }
})

test('reports absent locations and unpaired users without contacting Open-Meteo', async () => {
  savedLocations = [{ user_id: first, slot: 1, lat: null, lon: null }]
  expect(await (await request('/weather')).json()).toEqual({ members: [{ userId: first, weather: null }] })
  savedLocations = []
  expect(await (await request('/weather')).json()).toEqual({ members: [] })
  expect(provider).not.toHaveBeenCalled()
})

test.each(['/geocode?q=Berlin', '/weather'])('maps upstream 429, invalid JSON and malformed data to 502 for %s', async path => {
  const scenarios = [
    () => new Response(privateMessage, { status: 429 }),
    () => new Response(privateMessage),
    () => Response.json(path === '/weather'
      ? { current: { temperature_2m: 'wrong', weather_code: 3 } }
      : [{ display_name: 'Broken', lat: '  ', lon: '13.3' }]),
  ]
  for (const scenario of scenarios) {
    provider.mockImplementation(async () => scenario())
    await expectError(await request(path), 502, 'upstream_unavailable')
  }
  expect(cache.size).toBe(0)
})

test.each(['/geocode?q=Berlin', '/weather'])('aborts upstream requests on timeout and returns 502 for %s', async path => {
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort(new DOMException(privateMessage, 'TimeoutError')))
  provider.mockImplementation(async (_url, init) => {
    init?.signal?.throwIfAborted()
    return Response.json([])
  })
  try {
    await expectError(await request(path), 502, 'upstream_unavailable')
    expect(timeout.mock.calls.some(([duration]) => duration > 0 && duration <= 5000)).toBe(true)
    expect(provider.mock.calls.every(([, options]) => options?.signal?.aborted)).toBe(true)
  } finally {
    timeout.mockRestore()
  }
})
