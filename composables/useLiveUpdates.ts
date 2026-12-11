import type { RealtimeChannel } from '@supabase/supabase-js'

// Keeps the app current through Supabase Realtime. app.vue calls this once.
//   - one private channel "ons:user:<id>" while somebody is signed in
//   - every signal goes to the pages that listen (useLiveRefresh)
//   - after the first subscription and after every reconnect, everything loads once more,
//     because signals are lost while the connection is down
//   - while the channel is not subscribed, a rare reload stands in for the signals
//   - "space.changed" loads the space; if it is gone, the person is taken to the space page
export function useLiveUpdates() {
  const session = useSessionStore()
  const live = useLiveStore()
  const space = useSpace()
  const spaceStore = useSpaceStore()
  const router = useRouter()
  const localePath = useLocalePath()
  // Nothing on the server and nothing without a Supabase client.
  const realtime = import.meta.client ? useSupabaseRealtime() : undefined

  const connection = computed(() => live.connection)
  if (!realtime) {
    return { connection }
  }

  let channel: RealtimeChannel | undefined
  // Counts opening and closing, so that an opening that is overtaken by a closing stops.
  let generation = 0
  let fallback: ReturnType<typeof setTimeout> | undefined

  function stopFallback() {
    clearTimeout(fallback)
    fallback = undefined
  }

  // Loads everything from time to time as long as the channel is not subscribed.
  function planFallback() {
    if (fallback || !channel) {
      return
    }
    fallback = setTimeout(async () => {
      fallback = undefined
      if (!channel || live.connection === 'live') {
        return
      }
      if (document.visibilityState === 'visible') {
        await live.refreshAll()
      }
      planFallback()
    }, FALLBACK_POLL_MS)
  }

  function onStatus(own: RealtimeChannel, status: string) {
    // A channel that was removed reports "CLOSED" once more. That says nothing about the new one.
    if (channel !== own) {
      return
    }
    const next = connectionOf(status)
    live.setConnection(next)
    if (next === 'live') {
      stopFallback()
      live.refreshAll()
    }
    else {
      planFallback()
    }
  }

  async function open(userId: string) {
    generation += 1
    const mine = generation
    try {
      // The token has to be current when a private channel joins.
      await realtime!.setAuth()
    }
    catch {
      // The channel still tries to join with the token of the client. The status tells if that failed.
    }
    if (mine !== generation) {
      return
    }

    const own = realtime!.channel(liveTopic(userId))
    for (const event of LIVE_EVENTS) {
      own.on('broadcast', { event }, message => live.dispatch(event, message?.payload))
    }
    channel = own
    own.subscribe(status => onStatus(own, status))
    planFallback()
  }

  async function close() {
    generation += 1
    stopFallback()
    live.setConnection('connecting')
    const old = channel
    // Cleared first, so that the "CLOSED" of the old channel is ignored.
    channel = undefined
    if (old) {
      try {
        await realtime!.removeChannel(old)
      }
      catch {
        // The channel is gone for the app either way.
      }
    }
  }

  // A space that has gone away, for example deleted by the partner. The pages that need a space
  // would only show "create a space", so the person is taken to the space page.
  async function onSpaceChanged(payload?: Record<string, unknown>) {
    const before = space.state.value.status
    const hadSpace = before === 'waiting' || before === 'paired'
    await space.refresh()
    if (!hadSpace || space.state.value.status !== 'none') {
      return
    }
    spaceStore.notice = { messageKey: lostSpaceMessageKey(payload?.reason), tone: 'info' }
    const route = router.currentRoute.value
    if (spaceRequired(route.name)) {
      await router.push(localePath('/space', languageOfRoute(route.name)))
    }
  }

  const stopListening = live.listen('space.changed', onSpaceChanged)

  // The session may not have been read yet. Reading it is safe to ask for many times.
  session.init()
  watch(() => session.user?.id, async (userId) => {
    await close()
    if (userId) {
      await open(userId)
    }
  }, { immediate: true })

  onScopeDispose(() => {
    stopListening()
    close()
  })

  return { connection }
}
