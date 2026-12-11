import { vi } from 'vitest'

// A stand-in for the Realtime part of the Supabase client, as useSupabaseRealtime() hands it out.
// A test plays the server: it sends signals and reports connection states.
// It lives in a __tests__ folder, so Nuxt does not auto-import it.

export type RealtimeStatus = 'SUBSCRIBED' | 'TIMED_OUT' | 'CLOSED' | 'CHANNEL_ERROR'
type Message = { type: 'broadcast', event: string, payload: Record<string, unknown> }
type Listener = (message: Message) => void

export class FakeChannel {
  private listeners = new Map<string, Listener[]>()
  private report?: (status: RealtimeStatus) => void
  subscribed = 0

  constructor(readonly topic: string, private readonly log: string[]) {}

  on(_type: 'broadcast', filter: { event: string }, listener: Listener) {
    this.listeners.set(filter.event, [...(this.listeners.get(filter.event) ?? []), listener])
    return this
  }

  subscribe(callback: (status: RealtimeStatus) => void) {
    this.report = callback
    this.subscribed += 1
    this.log.push(`subscribe ${this.topic}`)
    return this
  }

  // The events that the app asked for.
  get events() {
    return [...this.listeners.keys()]
  }

  // The server sends a signal.
  send(event: string, payload: Record<string, unknown> = {}) {
    this.listeners.get(event)?.forEach(listener => listener({ type: 'broadcast', event, payload }))
  }

  // The connection changes. "SUBSCRIBED" also happens again after a reconnect.
  status(status: RealtimeStatus) {
    this.report?.(status)
  }
}

export function fakeRealtime() {
  // The order of the calls, for example "setAuth", "subscribe ons:user:...".
  const log: string[] = []
  const channels: FakeChannel[] = []
  const removed: FakeChannel[] = []

  const adapter = {
    channel: vi.fn((topic: string) => {
      const channel = new FakeChannel(topic, log)
      channels.push(channel)
      return channel
    }),
    // Like the real client, a removed channel reports "CLOSED" once more.
    removeChannel: vi.fn(async (channel: FakeChannel) => {
      removed.push(channel)
      log.push(`remove ${channel.topic}`)
      channel.status('CLOSED')
    }),
    setAuth: vi.fn(async () => {
      log.push('setAuth')
    }),
  }

  return {
    adapter,
    log,
    channels,
    removed,
    // The channel that was opened last.
    current: () => channels.at(-1)!,
    // Opens the connection in one step: the newest channel reports "SUBSCRIBED".
    connect: () => channels.at(-1)!.status('SUBSCRIBED'),
  }
}
