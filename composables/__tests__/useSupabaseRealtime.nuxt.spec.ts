import { describe, expect, test, vi } from 'vitest'
import { useSupabaseRealtime } from '../useSupabaseRealtime'

// The adapter is the one place that reaches the Realtime part of the Supabase client.
// Nuxt cannot undo "provide", so the app gets one stand-in that hands every call to the current fake.
const current = { client: undefined as any }
let provided = false

function installClient() {
  const channel = { name: 'channel' }
  const client = {
    channel: vi.fn(() => channel),
    removeChannel: vi.fn(async () => 'ok'),
    realtime: { setAuth: vi.fn(async () => {}) },
  }
  current.client = client
  if (!provided) {
    provided = true
    useNuxtApp().provide('supabase', {
      channel: (...args: unknown[]) => current.client.channel(...args),
      removeChannel: (...args: unknown[]) => current.client.removeChannel(...args),
      realtime: { setAuth: (...args: unknown[]) => current.client.realtime.setAuth(...args) },
    })
  }
  return { client, channel }
}

describe('useSupabaseRealtime', () => {
  // Has to run first: afterwards the app has a client. Without configuration the app has none.
  test('is not there without a client, for example when the app is not configured', () => {
    expect(useSupabaseRealtime()).toBeUndefined()
  })

  test('opens a private channel, because the private topics are protected by the server', () => {
    const { client, channel } = installClient()

    expect(useSupabaseRealtime()!.channel('ons:user:1')).toBe(channel)

    expect(client.channel).toHaveBeenCalledWith('ons:user:1', { config: { private: true } })
  })

  test('removes a channel through the client', async () => {
    const { client, channel } = installClient()

    await useSupabaseRealtime()!.removeChannel(channel as never)

    expect(client.removeChannel).toHaveBeenCalledWith(channel)
  })

  test('hands the current token to the connection', async () => {
    const { client } = installClient()

    await useSupabaseRealtime()!.setAuth()

    expect(client.realtime.setAuth).toHaveBeenCalledWith()
  })

})
