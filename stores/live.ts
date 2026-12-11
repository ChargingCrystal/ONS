import type { Connection, LiveEvent } from '../composables/liveRules'

type Payload = Record<string, unknown> | undefined
type Listener = (payload?: Payload) => unknown

// What is waiting for live signals: the connection and the pages that reload their data.
// The channel itself is opened by composables/useLiveUpdates.ts.
export const useLiveStore = defineStore('live', () => {
  const connection = ref<Connection>('connecting')

  // Not reactive on purpose: nothing on screen depends on the list.
  const listeners = new Map<LiveEvent, Listener[]>()
  // Listeners that are running. A signal during a run is not lost: one more run follows.
  const running = new Map<Listener, { again: boolean, payload: Payload, done: Promise<void> }>()

  // Returns a function that removes this registration again.
  function listen(event: LiveEvent, listener: Listener) {
    listeners.set(event, [...(listeners.get(event) ?? []), listener])
    return () => {
      const list = [...(listeners.get(event) ?? [])]
      const index = list.indexOf(listener)
      if (index >= 0) {
        list.splice(index, 1)
        listeners.set(event, list)
      }
    }
  }

  // Runs a listener. While it is busy, any number of further signals only cause one more run, because
  // one reload after the last signal shows everything. A failing listener must not stop the others.
  function run(listener: Listener, payload: Payload) {
    const busy = running.get(listener)
    if (busy) {
      busy.again = true
      busy.payload = payload
      return busy.done
    }

    const mine = { again: false, payload, done: Promise.resolve() }
    running.set(listener, mine)
    mine.done = (async () => {
      try {
        let current = payload
        do {
          mine.again = false
          try {
            await listener(current)
          }
          catch {
            // What is on screen stays. The next signal or the next reconnect loads again.
          }
          current = mine.payload
        } while (mine.again)
      }
      finally {
        running.delete(listener)
      }
    })()
    return mine.done
  }

  async function dispatch(event: LiveEvent, payload?: Payload) {
    await Promise.all((listeners.get(event) ?? []).map(listener => run(listener, payload)))
  }

  // Everything loads again, once per listener: after a reconnect and as the fallback.
  async function refreshAll() {
    const all = new Set([...listeners.values()].flat())
    await Promise.all([...all].map(listener => run(listener, undefined)))
  }

  function setConnection(next: Connection) {
    connection.value = next
  }

  return { connection, listen, dispatch, refreshAll, setConnection }
})
