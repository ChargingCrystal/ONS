import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { effectScope, type EffectScope } from 'vue'
import { useDashboard } from '../useDashboard'
import { aDashboard, fakeDashboardApi, withMeeting } from './fake-dashboard-api'
import { createFakeAuth } from './fake-auth'
import { ANN, CODE, fakeSpaceApi, member, spaceOf } from './fake-space-api'
import { resetSpace } from './reset-space'

const supabase = vi.hoisted(() => ({ auth: undefined as unknown }))
mockNuxtImport('useSupabaseAuth', () => () => supabase.auth)

const MINUTE = 60_000

let dashboard: ReturnType<typeof fakeDashboardApi>
let space: ReturnType<typeof fakeSpaceApi>
// Stands in for performance.now(), which measures how much time has passed.
let elapsed: number
const scopes: EffectScope[] = []

beforeEach(async () => {
  await useNuxtApp().$i18n.setLocale('de')
  supabase.auth = createFakeAuth({ signedInAs: 'ann@example.org' }).auth
  resetSpace()
  space = fakeSpaceApi()
  space.space = spaceOf([member(ANN, 'Ann')], CODE)
  dashboard = fakeDashboardApi()
  await useRouter().push('/map')
  elapsed = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => elapsed)
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
})

afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  vi.useRealTimers()
  vi.restoreAllMocks()
  dashboard.remove()
  space.remove()
})

// A composable lives as long as the component that uses it; a scope stands in for that.
function create() {
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(() => useDashboard())!
}

async function loaded() {
  const board = create()
  await board.load()
  return board
}

// Time passes on the device, and the timers that are due run.
async function pass(milliseconds: number) {
  elapsed += milliseconds
  await vi.advanceTimersByTimeAsync(milliseconds)
}

describe('loading', () => {
  test('is loading before the first answer', () => {
    const board = create()

    expect(board.status.value).toBe('loading')
    expect(board.data.value).toBeUndefined()
    expect(board.countdown.value).toEqual({ state: 'none' })
  })

  test('hands over what the API sent', async () => {
    dashboard.answer = withMeeting('2026-12-03T08:00:00+00:00')

    const board = await loaded()

    expect(board.status.value).toBe('ready')
    expect(board.data.value).toEqual(dashboard.answer)
  })

  test('reports a failure and can be tried again', async () => {
    dashboard.failLoading()
    const board = await loaded()

    expect(board.status.value).toBe('failed')
    expect(board.loadError.value).toBe('errors.api.internal')

    await board.load()

    expect(board.status.value).toBe('ready')
    expect(board.loadError.value).toBeUndefined()
  })

  test('ignores an older answer that arrives last', async () => {
    const release = dashboard.holdNext()
    const board = create()
    const slow = board.load()
    await vi.waitFor(() => expect(dashboard.request).toHaveBeenCalledTimes(1))
    dashboard.answer = withMeeting('2026-12-03T08:00:00+00:00')
    await board.load()

    release()
    await slow

    expect(board.data.value?.nextMeeting).not.toBeNull()
  })
})

describe('somebody without a space', () => {
  // The dashboard route answers with zeros then, so the space has to be asked.
  test('is recognized although the dashboard loads', async () => {
    space.space = null

    const board = await loaded()

    expect(board.status.value).toBe('noSpace')
  })

  test('is recognized when the dashboard fails as well', async () => {
    space.space = null
    dashboard.failLoading()

    const board = await loaded()

    expect(board.status.value).toBe('noSpace')
  })

  test('does not block the dashboard when only the space cannot be loaded', async () => {
    space.failLoading()

    const board = await loaded()

    expect(board.status.value).toBe('ready')
  })
})

describe('the countdown', () => {
  test('starts from the time of the server, whatever the device clock says', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2031-05-05T05:05:00Z'))
    dashboard.answer = withMeeting('2026-12-03T10:00:00+00:00')

    const board = await loaded()

    expect(board.countdown.value).toEqual({ state: 'upcoming', days: 2, hours: 2 })
  })

  test('moves on every minute without asking the server', async () => {
    dashboard.answer = withMeeting('2026-12-03T09:00:30+00:00')
    const board = await loaded()
    expect(board.countdown.value).toEqual({ state: 'upcoming', days: 2, hours: 1 })

    await pass(MINUTE)

    expect(board.countdown.value).toEqual({ state: 'upcoming', days: 2, hours: 0 })
    expect(dashboard.request).toHaveBeenCalledTimes(1)
  })

  test('says when the meeting time has come', async () => {
    dashboard.answer = withMeeting('2026-12-01T08:00:30+00:00')
    const board = await loaded()

    await pass(MINUTE)

    expect(board.countdown.value).toEqual({ state: 'reached' })
  })

  test('has no meeting when none is planned', async () => {
    const board = await loaded()

    expect(board.countdown.value).toEqual({ state: 'none' })
  })

  test('stops its clock when the page is left', async () => {
    await loaded()
    expect(vi.getTimerCount()).toBe(1)

    scopes.splice(0).forEach(scope => scope.stop())

    expect(vi.getTimerCount()).toBe(0)
  })
})

// Used when somebody comes back to the tab.
describe('refreshing', () => {
  test('replaces the numbers without leaving the screen', async () => {
    const board = await loaded()
    dashboard.answer = withMeeting('2026-12-03T08:00:00+00:00')
    const release = dashboard.holdNext()

    const refreshing = board.refresh()

    expect(board.status.value).toBe('ready')
    release()
    await refreshing
    expect(board.data.value?.nextMeeting?.title).toBe('Wochenende in Utrecht')
  })

  test('starts the countdown again from the new server time', async () => {
    dashboard.answer = withMeeting('2026-12-03T08:00:00+00:00')
    const board = await loaded()
    await pass(10 * MINUTE)
    dashboard.answer = withMeeting('2026-12-03T08:00:00+00:00', { serverTime: '2026-12-02T06:00:00+00:00' })

    await board.refresh()

    expect(board.countdown.value).toEqual({ state: 'upcoming', days: 1, hours: 2 })
  })

  test('keeps the numbers when it fails', async () => {
    dashboard.answer = withMeeting('2026-12-03T08:00:00+00:00')
    const board = await loaded()
    dashboard.failLoading()

    await board.refresh()

    expect(board.status.value).toBe('ready')
    expect(board.loadError.value).toBeUndefined()
    expect(board.data.value?.nextMeeting).not.toBeNull()
  })

  test('recovers from a first load that failed', async () => {
    dashboard.failLoading()
    const board = await loaded()

    await board.refresh()

    expect(board.status.value).toBe('ready')
    expect(board.loadError.value).toBeUndefined()
  })

  test('notices that there is no space any more', async () => {
    const board = await loaded()
    space.space = null

    await board.refresh()

    expect(board.status.value).toBe('noSpace')
  })

  test('notices that there is a space now', async () => {
    space.space = null
    const board = await loaded()
    space.space = spaceOf([member(ANN, 'Ann')], CODE)
    dashboard.answer = aDashboard()

    await board.refresh()

    expect(board.status.value).toBe('ready')
  })

  test('does nothing while the first load is running', async () => {
    const release = dashboard.holdNext()
    const board = create()
    const loading = board.load()
    await vi.waitFor(() => expect(dashboard.request).toHaveBeenCalledTimes(1))

    await board.refresh()

    expect(dashboard.request).toHaveBeenCalledTimes(1)
    release()
    await loading
  })
})
