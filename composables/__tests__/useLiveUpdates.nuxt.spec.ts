import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { effectScope, type EffectScope } from 'vue'
import { useLiveStore } from '../../stores/live'
import { useSessionStore } from '../../stores/session'
import { useSpaceStore } from '../../stores/space'
import { FALLBACK_POLL_MS } from '../liveRules'
import { useLiveRefresh } from '../useLiveRefresh'
import { useLiveUpdates } from '../useLiveUpdates'
import { createFakeAuth } from './fake-auth'
import { fakeRealtime } from './fake-realtime'
import { ANN, BEN, CODE, fakeSpaceApi, member, spaceOf } from './fake-space-api'
import { resetLive } from './reset-live'
import { resetSpace } from './reset-space'

const fakes = vi.hoisted(() => ({
  auth: undefined as unknown,
  realtime: undefined as unknown,
}))
mockNuxtImport('useSupabaseAuth', () => () => fakes.auth)
mockNuxtImport('useSupabaseRealtime', () => () => fakes.realtime)

let auth: ReturnType<typeof createFakeAuth>
let realtime: ReturnType<typeof fakeRealtime>
let space: ReturnType<typeof fakeSpaceApi>
const scopes: EffectScope[] = []

const waiting = () => spaceOf([member(ANN, 'Ann')], CODE)
const paired = () => spaceOf([member(BEN, 'Ben', 1), member(ANN, 'Ann', 2)])

beforeEach(async () => {
  await useNuxtApp().$i18n.setLocale('de')
  auth = createFakeAuth({ signedInAs: 'ann@example.org' })
  fakes.auth = auth.auth
  realtime = fakeRealtime()
  fakes.realtime = realtime.adapter
  resetSpace()
  resetLive()
  space = fakeSpaceApi()
  space.space = paired()
  await useRouter().push('/dates')
})

afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  vi.useRealTimers()
  vi.restoreAllMocks()
  space.remove()
})

// The composable lives as long as app.vue; a scope stands in for that.
function start() {
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(() => useLiveUpdates())!
}

// Opens the channel and waits until it has subscribed.
async function started() {
  const live = start()
  await vi.waitFor(() => expect(realtime.channels).toHaveLength(1))
  await vi.waitFor(() => expect(realtime.current().subscribed).toBe(1))
  return live
}

const TOPIC = `ons:user:${ANN}`

describe('the channel', () => {
  test('is the private topic of the signed-in user', async () => {
    await started()

    expect(realtime.adapter.channel).toHaveBeenCalledWith(TOPIC)
    expect(realtime.current().events.sort()).toEqual(
      ['dates.changed', 'locations.changed', 'photos.changed', 'space.changed'],
    )
  })

  test('opens once the session has been read, although nobody read it before', async () => {
    resetSpace()
    start()

    await vi.waitFor(() => expect(realtime.channels).toHaveLength(1))

    expect(realtime.current().topic).toBe(TOPIC)
  })

  // The token must be current when the private channel joins, or the server refuses it.
  test('sets the token before it subscribes', async () => {
    await started()

    expect(realtime.log).toEqual(['setAuth', `subscribe ${TOPIC}`])
  })

  test('is not opened while nobody is signed in', async () => {
    await useSessionStore().init()
    await useSessionStore().signOut()

    start()
    await flushPromises()

    expect(realtime.channels).toEqual([])
  })

  test('does nothing where the app has no Supabase client', async () => {
    fakes.realtime = undefined

    expect(() => start()).not.toThrow()
    await flushPromises()

    expect(realtime.channels).toEqual([])
  })

  test('is removed when the person signs out', async () => {
    await started()

    await useSessionStore().signOut()

    await vi.waitFor(() => expect(realtime.removed).toEqual(realtime.channels))
    expect(realtime.channels).toHaveLength(1)
  })

  test('is replaced when somebody else signs in on the same device', async () => {
    await started()
    const first = realtime.current()

    auth.endSession()
    await useSessionStore().signIn('ben@example.org', 'secret-12')

    await vi.waitFor(() => expect(realtime.channels).toHaveLength(2))
    expect(realtime.removed).toEqual([first])
    expect(realtime.current().topic).toBe(`ons:user:${BEN}`)
  })

  test('is removed when the composable is stopped', async () => {
    await started()

    scopes.splice(0).forEach(scope => scope.stop())

    await vi.waitFor(() => expect(realtime.removed).toHaveLength(1))
  })

  test('is not left open when the person signs out before it has subscribed', async () => {
    start()
    await useSessionStore().signOut()
    await flushPromises()

    expect(realtime.channels.length).toBe(realtime.removed.length)
  })

  // A removed channel reports "CLOSED" once more. That is no news about the new connection.
  test('ignores what an old channel still reports', async () => {
    await started()
    const live = useLiveStore()
    const first = realtime.current()

    auth.endSession()
    await useSessionStore().signIn('ben@example.org', 'secret-12')
    await vi.waitFor(() => expect(realtime.channels).toHaveLength(2))
    await vi.waitFor(() => expect(realtime.current().subscribed).toBe(1))
    realtime.connect()
    first.status('CHANNEL_ERROR')

    expect(live.connection).toBe('live')
  })
})

describe('the signals', () => {
  test.each([
    ['dates.changed'],
    ['photos.changed'],
    ['locations.changed'],
  ] as const)('%s reaches only the listeners of this event', async (event) => {
    const calls: Record<string, ReturnType<typeof vi.fn>> = {
      'dates.changed': vi.fn(),
      'photos.changed': vi.fn(),
      'locations.changed': vi.fn(),
    }
    const scope = effectScope()
    scopes.push(scope)
    scope.run(() => useLiveRefresh({
      'dates.changed': calls['dates.changed']!,
      'photos.changed': calls['photos.changed']!,
      'locations.changed': calls['locations.changed']!,
    }))
    await started()

    realtime.current().send(event)
    await flushPromises()

    for (const [name, call] of Object.entries(calls)) {
      expect(call).toHaveBeenCalledTimes(name === event ? 1 : 0)
    }
  })

  test('are ignored while nobody listens, without a failure', async () => {
    await started()

    realtime.current().send('dates.changed')
    await flushPromises()
  })
})

describe('fresh data', () => {
  function listener() {
    const refresh = vi.fn(async () => {})
    const scope = effectScope()
    scopes.push(scope)
    scope.run(() => useLiveRefresh({ 'dates.changed': refresh }))
    return refresh
  }

  test('is loaded once the channel has subscribed, because signals before that are lost', async () => {
    const refresh = listener()
    await started()
    expect(refresh).not.toHaveBeenCalled()

    realtime.connect()
    await flushPromises()

    expect(refresh).toHaveBeenCalledTimes(1)
  })

  test('is loaded after every reconnect', async () => {
    const refresh = listener()
    await started()
    realtime.connect()
    await flushPromises()

    realtime.current().status('CHANNEL_ERROR')
    realtime.connect()
    await flushPromises()
    realtime.current().status('TIMED_OUT')
    realtime.connect()
    await flushPromises()

    expect(refresh).toHaveBeenCalledTimes(3)
  })

  test('is not loaded again by a connection that is lost', async () => {
    const refresh = listener()
    await started()
    realtime.connect()
    await flushPromises()

    realtime.current().status('CHANNEL_ERROR')
    await flushPromises()

    expect(refresh).toHaveBeenCalledTimes(1)
  })

  test('is also loaded for the space', async () => {
    space.space = waiting()
    await started()

    realtime.connect()
    await vi.waitFor(() => expect(space.requests['GET /api/space']).toHaveBeenCalled())
  })
})

describe('the state of the connection', () => {
  test.each([
    ['SUBSCRIBED', 'live'],
    ['CHANNEL_ERROR', 'offline'],
    ['TIMED_OUT', 'offline'],
    ['CLOSED', 'offline'],
  ] as const)('is %s -> %s', async (status, connection) => {
    const live = await started()

    realtime.current().status(status)

    expect(live.connection.value).toBe(connection)
    expect(useLiveStore().connection).toBe(connection)
  })

  test('is connecting until the first status arrives', async () => {
    const live = await started()

    expect(live.connection.value).toBe('connecting')
  })

  test('goes back to connecting when the person signs out', async () => {
    const live = await started()
    realtime.connect()

    await useSessionStore().signOut()
    await flushPromises()

    expect(live.connection.value).toBe('connecting')
  })
})

describe('the fallback while the channel is not subscribed', () => {
  function fastTimers() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  }
  const pass = (milliseconds: number) => vi.advanceTimersByTimeAsync(milliseconds)

  function listener() {
    const refresh = vi.fn(async () => {})
    const scope = effectScope()
    scopes.push(scope)
    scope.run(() => useLiveRefresh({ 'dates.changed': refresh }))
    return refresh
  }

  // vi.waitFor would move the fake clock, so this waits with plain promises.
  async function startedOnFakeClock() {
    start()
    for (let round = 0; round < 5; round += 1) {
      await flushPromises()
    }
    expect(realtime.current().subscribed).toBe(1)
  }

  test('loads from time to time while the channel is down', async () => {
    fastTimers()
    const refresh = listener()
    await startedOnFakeClock()
    realtime.current().status('CHANNEL_ERROR')

    await pass(FALLBACK_POLL_MS - 1)
    expect(refresh).not.toHaveBeenCalled()
    await pass(1)
    expect(refresh).toHaveBeenCalledTimes(1)
    await pass(FALLBACK_POLL_MS)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  test('also loads when the channel never gets to subscribe', async () => {
    fastTimers()
    const refresh = listener()
    await startedOnFakeClock()

    await pass(FALLBACK_POLL_MS)

    expect(refresh).toHaveBeenCalledTimes(1)
  })

  test('does not load at all while the channel is live', async () => {
    fastTimers()
    const refresh = listener()
    await startedOnFakeClock()
    realtime.connect()
    await pass(0)
    refresh.mockClear()

    await pass(FALLBACK_POLL_MS * 5)

    expect(refresh).not.toHaveBeenCalled()
  })

  test('stops when the channel is back', async () => {
    fastTimers()
    const refresh = listener()
    await startedOnFakeClock()
    realtime.current().status('CHANNEL_ERROR')
    await pass(FALLBACK_POLL_MS)
    expect(refresh).toHaveBeenCalledTimes(1)

    realtime.connect()
    await pass(0)
    refresh.mockClear()
    await pass(FALLBACK_POLL_MS * 3)

    expect(refresh).not.toHaveBeenCalled()
  })

  test('does not load for a hidden tab', async () => {
    fastTimers()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const refresh = listener()
    await startedOnFakeClock()
    realtime.current().status('CHANNEL_ERROR')

    await pass(FALLBACK_POLL_MS * 3)

    expect(refresh).not.toHaveBeenCalled()
  })

  test('stops for good when the composable is stopped', async () => {
    fastTimers()
    const refresh = listener()
    await startedOnFakeClock()
    realtime.current().status('CHANNEL_ERROR')

    scopes.splice(0).forEach(scope => scope.stop())
    await pass(FALLBACK_POLL_MS * 3)

    expect(refresh).not.toHaveBeenCalled()
  })

  test('stops when the person signs out', async () => {
    fastTimers()
    const refresh = listener()
    await startedOnFakeClock()
    realtime.current().status('CHANNEL_ERROR')

    await useSessionStore().signOut()
    await pass(FALLBACK_POLL_MS * 3)

    expect(refresh).not.toHaveBeenCalled()
  })
})

describe('the space', () => {
  const currentPath = () => useRouter().currentRoute.value.path

  test('is loaded again when it changes, for example when the partner joins', async () => {
    space.space = waiting()
    await started()
    await useSpaceStore().startRequest().loaded(waiting())
    expect(useSpaceStore().state.status).toBe('waiting')
    space.space = paired()

    realtime.current().send('space.changed', { reason: 'joined' })

    await vi.waitFor(() => expect(useSpaceStore().state.status).toBe('paired'))
  })

  test('is cleared when it has been deleted, and the person is taken to the space page', async () => {
    await useRouter().push('/dates')
    await started()
    useSpaceStore().startRequest().loaded(paired())
    space.space = null

    realtime.current().send('space.changed', { reason: 'deleted' })

    await vi.waitFor(() => expect(useSpaceStore().state.status).toBe('none'))
    await vi.waitFor(() => expect(currentPath()).toBe('/space'))
    expect(useSpaceStore().notice).toEqual({ messageKey: 'space.notice.deleted', tone: 'info' })
  })

  test.each(['dashboard', 'map', 'photos'])('is left for the space page from %s as well', async (page) => {
    await useRouter().push(`/${page}`)
    await started()
    useSpaceStore().startRequest().loaded(paired())
    space.space = null

    realtime.current().send('space.changed', { reason: 'deleted' })

    await vi.waitFor(() => expect(currentPath()).toBe('/space'))
  })

  test('keeps the language of the page when it leaves it', async () => {
    await useRouter().push('/en/dates')
    await started()
    useSpaceStore().startRequest().loaded(paired())
    space.space = null

    realtime.current().send('space.changed', { reason: 'deleted' })

    await vi.waitFor(() => expect(currentPath()).toBe('/en/space'))
  })

  test('says that the person is no longer in a space when the reason is another one', async () => {
    await started()
    useSpaceStore().startRequest().loaded(paired())
    space.space = null

    realtime.current().send('space.changed', { reason: 'left' })

    await vi.waitFor(() => expect(useSpaceStore().notice).toEqual({
      messageKey: 'errors.space.noLongerInSpace',
      tone: 'info',
    }))
  })

  test('stays on the space page, which shows the unpaired state itself', async () => {
    await useRouter().push('/space')
    await started()
    useSpaceStore().startRequest().loaded(paired())
    space.space = null

    realtime.current().send('space.changed', { reason: 'deleted' })

    await vi.waitFor(() => expect(useSpaceStore().state.status).toBe('none'))
    expect(currentPath()).toBe('/space')
  })

  test('does not move the person who never had a space', async () => {
    space.space = null
    await started()
    useSpaceStore().startRequest().loaded(null)

    realtime.current().send('space.changed', { reason: 'profile' })
    await flushPromises()
    await vi.waitFor(() => expect(space.requests['GET /api/space']).toHaveBeenCalled())

    expect(currentPath()).toBe('/dates')
    expect(useSpaceStore().notice).toBeUndefined()
  })

  test('does not move the person when the space is still there', async () => {
    await started()
    useSpaceStore().startRequest().loaded(paired())

    realtime.current().send('space.changed', { reason: 'profile' })
    await vi.waitFor(() => expect(space.requests['GET /api/space']).toHaveBeenCalled())
    await flushPromises()

    expect(currentPath()).toBe('/dates')
  })

  test('keeps what is shown when the space cannot be loaded', async () => {
    await started()
    useSpaceStore().startRequest().loaded(paired())
    space.failLoading()

    realtime.current().send('space.changed', { reason: 'profile' })
    await flushPromises()

    expect(useSpaceStore().state.status).toBe('paired')
    expect(currentPath()).toBe('/dates')
  })
})

describe('listening on a page', () => {
  test('stops when the page is left', async () => {
    const refresh = vi.fn(async () => {})
    const scope = effectScope()
    scope.run(() => useLiveRefresh({ 'dates.changed': refresh }))
    await started()

    scope.stop()
    realtime.current().send('dates.changed')
    await flushPromises()

    expect(refresh).not.toHaveBeenCalled()
  })

  test('survives a failing refresh', async () => {
    const scope = effectScope()
    scopes.push(scope)
    scope.run(() => useLiveRefresh({ 'dates.changed': async () => {
      throw new Error('offline')
    } }))
    await started()

    realtime.current().send('dates.changed')
    await flushPromises()
  })
})
