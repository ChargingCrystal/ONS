import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createClient } from '@supabase/supabase-js'
import { expect, test } from 'vitest'

const key = process.env.ONS_REALTIME_TEST_KEY
const url = 'http://127.0.0.1:54321'
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE1sAAAAASUVORK5CYII=', 'base64')

async function checked(request) {
  const { data, error } = await request
  if (error) throw new Error(error.message, { cause: error })
  return data
}

function subscribe(client, topic, onMessage = () => {}) {
  const channel = client.channel(topic, { config: { private: true } })
    .on('broadcast', { event: '*' }, onMessage)
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Realtime subscription timed out')), 6_000)
    channel.subscribe(status => {
      clearTimeout(timer)
      resolve(status)
    })
  })
}

test.skipIf(!key)('local Realtime isolates live events from outsiders and a former partner', async () => {
  const clients = Array.from({ length: 3 }, () => createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }))
  const [owner, partner, outsider] = clients
  const inboxes = clients.map(() => [])

  try {
    const users = await Promise.all(clients.map(async client => {
      const { user, session } = await checked(client.auth.signUp({
        email: `realtime-${randomUUID()}@example.com`,
        password: `Local!${randomUUID()}`,
      }))
      if (!session) throw new Error('The local test stack must allow signup without confirmation')
      await client.realtime.setAuth(session.access_token)
      return user
    }))
    const topics = users.map(user => 'ons:user:' + user.id)

    const statuses = await Promise.all(clients.map((client, index) => subscribe(client, topics[index], message => {
      inboxes[index].push({ event: message.event, payload: message.payload })
    })))
    expect(statuses).toEqual(['SUBSCRIBED', 'SUBSCRIBED', 'SUBSCRIBED'])
    expect(await subscribe(outsider, topics[0])).toBe('CHANNEL_ERROR')

    async function expectRefreshes(change, ...signals) {
      for (const inbox of inboxes) inbox.length = 0
      await change()
      const byEvent = (a, b) => a.event.localeCompare(b.event)
      const expected = inboxes.map((_, index) => signals
        .filter(({ recipients }) => recipients.includes(index))
        .map(({ event, payload = {} }) => ({ event, payload }))
        .sort(byEvent))
      const received = inbox => inbox.map(({ event, payload: { id, ...payload } }) => {
        if (id !== undefined) expect(id).toMatch(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i)
        return { event, payload }
      }).sort(byEvent)
      await Promise.all(expected.map(async (messages, index) => {
        if (messages.length) {
          await expect.poll(() => received(inboxes[index]), { timeout: 6_000 }).toEqual(messages)
        }
      }))
      // Let delivery settle across all three open sockets before checking the outsiders.
      await delay(350)
      for (const [index, inbox] of inboxes.entries()) {
        expect(received(inbox)).toEqual(expected[index])
      }
    }

    async function expectRefresh(event, change, recipients = [0, 1], payload = {}) {
      await expectRefreshes(change, { event, recipients, payload })
    }

    await expectRefresh('space.changed', () => checked(outsider.rpc('create_space')), [2], { reason: 'joined' })
    let space
    await expectRefresh('space.changed', async () => {
      space = await checked(owner.rpc('create_space'))
    }, [0], { reason: 'joined' })
    const { invite } = await checked(owner.from('spaces').select('invite').eq('id', space).single())
    await expectRefresh('space.changed', () => checked(partner.rpc('join_space', { code: invite })), [0, 1], { reason: 'joined' })
    await expectRefresh('space.changed', () => checked(partner.from('profiles').insert({ display_name: 'Local partner' })), [0, 1], { reason: 'profile' })

    const dates = owner.from('dates')
    let dateId
    await expectRefresh('dates.changed', async () => {
      const date = await checked(dates.insert({ title: 'Realtime test', category: 'movie' }).select('id').single())
      dateId = date.id
    })
    await expectRefresh('dates.changed', () => checked(dates.delete().eq('id', dateId)))
    await expectRefresh('locations.changed', () => checked(partner.from('locations').insert({ lat: 52, lon: 12 })))

    const bucket = owner.storage.from('gallery')
    const { uploadId, path } = await checked(owner.rpc('reserve_photo_upload', { upload_mime: 'image/png', upload_size: image.length }))
    const { token } = await checked(bucket.createSignedUploadUrl(path))
    await checked(bucket.uploadToSignedUrl(path, token, image, { contentType: 'image/png' }))
    await expectRefresh('photos.changed', () => checked(owner.rpc('confirm_photo', { photo_upload_id: uploadId })))
    await checked(bucket.remove([path]))
    await expectRefresh('photos.changed', () => checked(owner.rpc('forget_photo', { photo_id: uploadId })))

    await expectRefreshes(() => checked(partner.rpc('leave_space')),
      { event: 'locations.changed', recipients: [0] },
      { event: 'space.changed', recipients: [0, 1], payload: { reason: 'left' } },
    )
    await expectRefresh('dates.changed', () => checked(dates.insert({ title: 'After leaving', category: 'walk' })), [0])
  } finally {
    await Promise.all(clients.map(client => client.removeAllChannels()))
  }
}, 65_000)
