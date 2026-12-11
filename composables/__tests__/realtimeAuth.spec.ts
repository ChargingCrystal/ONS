import { createClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, test, vi } from 'vitest'

// The private channel is only allowed while the connection has a valid token. supabase-js passes
// every new token on to its Realtime connection. If a later version stopped doing that, a long
// session would silently stop receiving signals, so this pins the behaviour with the public API.

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

function tokenFor(expiresIn: number, marker: string) {
  const now = Math.floor(Date.now() / 1000)
  const payload = { sub: 'user-1', aud: 'authenticated', role: 'authenticated', exp: now + expiresIn, iat: now, marker }
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.c2lnbmF0dXJl`
}

function sessionFor(accessToken: string) {
  return {
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: 'refresh-token',
    user: { id: 'user-1', aud: 'authenticated', email: 'ann@example.org', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
  }
}

// Answers the two requests that the test needs: the user check and the renewal of the token.
function fakeServer(renewedToken: string) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    const body = url.includes('/token') ? sessionFor(renewedToken) : sessionFor('unused').user
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  })
}

const clients: ReturnType<typeof createClient>[] = []

afterEach(async () => {
  for (const client of clients.splice(0)) {
    await client.auth.stopAutoRefresh()
    client.realtime.disconnect()
  }
})

function newClient(fetch: typeof globalThis.fetch) {
  const client = createClient('http://127.0.0.1:54321', 'publishable-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch },
  })
  clients.push(client)
  return client
}

describe('the token of the Realtime connection', () => {
  test('follows a renewed session token', async () => {
    const renewed = tokenFor(3600, 'renewed')
    const client = newClient(fakeServer(renewed))
    const setAuth = vi.spyOn(client.realtime, 'setAuth')
    await client.auth.setSession({ access_token: tokenFor(3600, 'first'), refresh_token: 'refresh-token' })
    setAuth.mockClear()

    await client.auth.refreshSession()

    await vi.waitFor(() => expect(setAuth).toHaveBeenCalledWith(renewed))
  })

  test('is cleared when the session ends', async () => {
    const client = newClient(fakeServer(tokenFor(3600, 'renewed')))
    await client.auth.setSession({ access_token: tokenFor(3600, 'first'), refresh_token: 'refresh-token' })
    const setAuth = vi.spyOn(client.realtime, 'setAuth')

    await client.auth.signOut({ scope: 'local' })

    await vi.waitFor(() => expect(setAuth).toHaveBeenCalledWith())
  })
})
