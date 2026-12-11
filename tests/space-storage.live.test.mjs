import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

const supabaseUrl = 'http://127.0.0.1:54321'
const appUrl = 'http://127.0.0.1:3178'
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE1sAAAAASUVORK5CYII=', 'base64')
const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
const enabled = process.env.ONS_SPACE_STORAGE_TEST === '1'

let server
let publicKey
let adminBucket

function checked({ data, error }) {
  if (error) throw new Error(`Local Supabase request failed (${error.status ?? error.statusCode ?? 'unknown'})`)
  return data
}

async function signUp() {
  const client = createClient(supabaseUrl, publicKey, { auth })
  const { session } = checked(await client.auth.signUp({
    email: `storage-e2e-${randomUUID()}@example.com`,
    password: `Local!${randomUUID()}`,
  }))
  expect(session).toBeTruthy()
  return { client, token: session.access_token }
}

async function call(actor, method, path, status, body) {
  const response = await fetch(`${appUrl}/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${actor.token}`,
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  })
  expect(response.status, `${method} ${path}`).toBe(status)
  if (status !== 204) return response.json()
}

function expireReservations(spaceId) {
  // Shift only the fixtures' hold times to exercise the retry without waiting two hours.
  expect(spaceId).toMatch(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i)
  execFileSync('docker', [
    'exec', 'supabase_db_ons', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c',
    `update public.photo_upload_reservations set sign_before = now() - interval '1 minute', hold_until = now() - interval '1 second' where space_id = '${spaceId}'`,
  ], { stdio: 'pipe' })
}

describe.skipIf(!enabled)('space deletion against local Supabase Storage', () => {
  beforeAll(async () => {
    const { PUBLISHABLE_KEY, ANON_KEY, SECRET_KEY, SERVICE_ROLE_KEY, DB_URL, JWT_SECRET, ...appEnv } = process.env
    publicKey = PUBLISHABLE_KEY || ANON_KEY
    const adminKey = SECRET_KEY || SERVICE_ROLE_KEY
    if (!publicKey || !adminKey) throw new Error('Provide disposable local Supabase credentials from supabase status')
    adminBucket = createClient(supabaseUrl, adminKey, { auth }).storage.from('gallery')
    server = spawn(process.execPath, ['.output/server/index.mjs'], {
      env: {
        ...appEnv,
        NITRO_HOST: '127.0.0.1',
        NITRO_PORT: '3178',
        NUXT_PUBLIC_SUPABASE_URL: supabaseUrl,
        NUXT_PUBLIC_SUPABASE_KEY: publicKey,
      },
      stdio: 'ignore',
    })
    await vi.waitFor(async () => {
      const response = await fetch(`${appUrl}/api/health`, { signal: AbortSignal.timeout(1000) })
      expect(response.status).toBe(200)
    }, { timeout: 15_000, interval: 200 })
  }, 20_000)

  afterAll(() => {
    server?.kill()
  })

  test.each(['explicit deletion', 'last member leaving'])('empties the gallery through real Storage after %s', async mode => {
    expect(checked(await adminBucket.listV2()).objects).toEqual([])
    const owner = await signUp()
    const { id: spaceId } = await call(owner, 'POST', '/space', 200)
    const startsByLeaving = mode === 'last member leaving'
    const partner = startsByLeaving ? owner : await signUp()
    if (!startsByLeaving) {
      const { invite } = await call(owner, 'GET', '/space', 200)
      await call(partner, 'POST', '/space/join', 200, { code: invite })
    }

    const uploadInput = { mime: 'image/png', size: image.length }
    const confirmed = await call(owner, 'POST', '/photos/upload-url', 200, uploadInput)
    const pending = await call(owner, 'POST', '/photos/upload-url', 200, uploadInput)
    const bucket = owner.client.storage.from('gallery')
    checked(await bucket.uploadToSignedUrl(confirmed.path, confirmed.token, image, { contentType: 'image/png' }))
    await call(owner, 'POST', '/photos/confirm', 200, { uploadId: confirmed.uploadId })

    const plan = startsByLeaving
      ? await call(owner, 'DELETE', '/space/membership', 202)
      : await call(partner, 'DELETE', '/space', 202, { spaceId })
    expect(plan.spaceId).toBe(spaceId)
    expect(Date.parse(plan.retryAt)).toBeGreaterThan(Date.now())
    for (const actor of [owner, partner]) {
      expect((await call(actor, 'GET', '/space', 200)).deletion).toEqual({ retryAt: plan.retryAt })
      expect((await call(actor, 'POST', '/space/invite', 409)).data.code).toBe('space_deleting')
      expect((await call(actor, 'POST', '/photos/upload-url', 409, uploadInput)).data.code).toBe('space_deleting')
    }
    checked(await bucket.uploadToSignedUrl(pending.path, pending.token, image, { contentType: 'image/png' }))
    expect(checked(await adminBucket.listV2()).objects.map(object => object.key ?? object.name).sort())
      .toEqual([confirmed.path, pending.path].sort())
    // Both files contain the expected bytes before the deletion starts removing objects.
    for (const { path } of [confirmed, pending]) {
      const stored = checked(await adminBucket.download(path))
      expect(Buffer.from(await stored.arrayBuffer())).toEqual(image)
    }

    expireReservations(spaceId)
    expect((await call(partner, 'GET', '/space', 200)).deletion).toEqual({ retryAt: null })
    const premature = await partner.client.rpc('delete_space', { target_space_id: spaceId })
    expect(premature.error?.code).toBe('PT412')
    await call(partner, 'DELETE', '/space', 204, { spaceId })
    for (const actor of [owner, partner]) await call(actor, 'GET', '/space', 204)
    expect(checked(await adminBucket.listV2()).objects).toEqual([])
    for (const { path } of [confirmed, pending]) {
      const { data, error } = await adminBucket.download(path)
      expect(data).toBeNull()
      expect(error).toBeTruthy()
    }
  }, 60_000)

  test('cancels a late signed upload during pending deletion and preserves confirmed photos', async () => {
    const owner = await signUp()
    const partner = await signUp()
    const { id: spaceId } = await call(owner, 'POST', '/space', 200)
    const { invite } = await call(owner, 'GET', '/space', 200)
    await call(partner, 'POST', '/space/join', 200, { code: invite })

    const input = { mime: 'image/png', size: image.length }
    const confirmed = await call(owner, 'POST', '/photos/upload-url', 200, input)
    const unconfirmed = await call(owner, 'POST', '/photos/upload-url', 200, input)
    const late = await call(owner, 'POST', '/photos/upload-url', 200, input)
    const bucket = owner.client.storage.from('gallery')
    for (const upload of [confirmed, unconfirmed]) {
      checked(await bucket.uploadToSignedUrl(upload.path, upload.token, image, { contentType: 'image/png' }))
    }
    await call(owner, 'POST', '/photos/confirm', 200, { uploadId: confirmed.uploadId })
    await call(partner, 'DELETE', `/photos/uploads/${unconfirmed.uploadId}`, 204)
    expect(checked(await adminBucket.download(unconfirmed.path)).size).toBe(image.length)

    const plan = await call(partner, 'DELETE', '/space', 202, { spaceId })
    const cancelLate = `/photos/uploads/${late.uploadId}`
    await call(owner, 'DELETE', cancelLate, 204)
    await call(owner, 'DELETE', `/photos/uploads/${confirmed.uploadId}`, 204)
    expect((await call(partner, 'GET', '/space', 200)).deletion).toEqual({ retryAt: plan.retryAt })

    checked(await bucket.uploadToSignedUrl(late.path, late.token, image, { contentType: 'image/png' }))
    expect(checked(await adminBucket.download(late.path)).size).toBe(image.length)
    expireReservations(spaceId)
    await call(owner, 'DELETE', cancelLate, 204)
    await call(owner, 'DELETE', cancelLate, 204)
    expect((await adminBucket.download(late.path)).error).toBeTruthy()
    expect(checked(await adminBucket.download(confirmed.path)).size).toBe(image.length)

    await call(partner, 'DELETE', '/space', 204, { spaceId })
    expect(checked(await adminBucket.listV2()).objects).toEqual([])
  }, 60_000)

  test('lists and removes photo reactions through the API on a real Supabase stack', async () => {
    const owner = await signUp()
    const partner = await signUp()
    const { id: spaceId } = await call(owner, 'POST', '/space', 200)
    const { invite } = await call(owner, 'GET', '/space', 200)
    await call(partner, 'POST', '/space/join', 200, { code: invite })

    const input = { mime: 'image/png', size: image.length }
    const upload = await call(owner, 'POST', '/photos/upload-url', 200, input)
    const reactionPath = `/photos/${upload.uploadId}/reaction`
    expect((await call(partner, 'PUT', reactionPath, 404, { reaction: 'sad' })).data.code).toBe('not_found')
    const bucket = owner.client.storage.from('gallery')
    checked(await bucket.uploadToSignedUrl(upload.path, upload.token, image, { contentType: 'image/png' }))
    await call(owner, 'POST', '/photos/confirm', 200, { uploadId: upload.uploadId })

    const reactions = async () => {
      const [photo] = await call(owner, 'GET', '/photos', 200)
      expect(photo.name).toBe(upload.uploadId)
      return photo.reactions.map(({ reaction }) => reaction).sort()
    }
    expect(await reactions()).toEqual([])
    await call(owner, 'PUT', reactionPath, 204, { reaction: 'heart' })
    await call(owner, 'PUT', reactionPath, 204, { reaction: 'laugh' })
    await call(partner, 'PUT', reactionPath, 204, { reaction: 'wow' })
    expect(await reactions()).toEqual(['laugh', 'wow'])
    await call(partner, 'DELETE', reactionPath, 204)
    await call(partner, 'DELETE', reactionPath, 204)
    expect(await reactions()).toEqual(['laugh'])
    await call(partner, 'PUT', reactionPath, 204, { reaction: 'heart' })
    await call(partner, 'DELETE', '/space/membership', 204)
    expect(await reactions()).toEqual(['laugh'])

    await call(owner, 'DELETE', '/space', 202, { spaceId })
    await call(owner, 'PUT', reactionPath, 204, { reaction: 'thumbs_up' })
    expect(await reactions()).toEqual(['thumbs_up'])
    expireReservations(spaceId)
    await call(owner, 'DELETE', '/space', 204, { spaceId })
    expect(checked(await adminBucket.listV2()).objects).toEqual([])
  }, 60_000)
})
