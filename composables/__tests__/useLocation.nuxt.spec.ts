import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { effectScope, type EffectScope } from 'vue'
import { useSessionStore } from '../../stores/session'
import { useLocation } from '../useLocation'
import { createFakeAuth } from './fake-auth'
import { fakeGeolocation, installGeolocation } from './fake-geolocation'
import { ANNS_PLACE, BENS_PLACE, fakeLocationApi } from './fake-location-api'
import { ANN, BEN, CODE, fakeSpaceApi, member, spaceOf } from './fake-space-api'
import { resetSpace } from './reset-space'

const supabase = vi.hoisted(() => ({ auth: undefined as unknown }))
mockNuxtImport('useSupabaseAuth', () => () => supabase.auth)

let fake: ReturnType<typeof createFakeAuth>
let space: ReturnType<typeof fakeSpaceApi>
let places: ReturnType<typeof fakeLocationApi>
let browser: ReturnType<typeof fakeGeolocation>
let removeGeolocation: () => void
const scopes: EffectScope[] = []

const typed = { lat: '52,412345', lon: '12.535' }

beforeEach(async () => {
  await useNuxtApp().$i18n.setLocale('de')
  fake = createFakeAuth({ signedInAs: 'ann@example.org' })
  supabase.auth = fake.auth
  resetSpace()
  space = fakeSpaceApi()
  space.space = spaceOf([member(ANN, 'Ann'), member(BEN, 'Ben', 2)])
  places = fakeLocationApi()
  browser = fakeGeolocation()
  removeGeolocation = installGeolocation(browser.geolocation)
  await useRouter().push('/dates')
})

afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  removeGeolocation()
  vi.useRealTimers()
  vi.restoreAllMocks()
  places.remove()
  space.remove()
})

// A composable lives as long as the component that uses it; a scope stands in for that.
function create() {
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(() => useLocation())!
}

async function loaded() {
  const location = create()
  await location.load()
  return location
}

describe('loading', () => {
  test('is loading before the first answer', () => {
    expect(create().status.value).toBe('loading')
  })

  test('knows that nobody has saved a location', async () => {
    const location = await loaded()

    expect(location.status.value).toBe('ready')
    expect(location.hasMine.value).toBe(false)
    expect(location.hasPartners.value).toBe(false)
    expect(location.distanceKm.value).toBeNull()
    expect(location.midpoint.value).toBeNull()
  })

  test.each([
    ['only mine', [ANNS_PLACE], true, false],
    ['only the other one', [BENS_PLACE], false, true],
  ])('tells whose location is there: %s', async (_name, rows, mine, partners) => {
    places.seed(...rows)

    const location = await loaded()

    expect(location.hasMine.value).toBe(mine)
    expect(location.hasPartners.value).toBe(partners)
    expect(location.distanceKm.value).toBeNull()
  })

  test('hands over distance and midpoint of the API', async () => {
    places.seed(ANNS_PLACE, BENS_PLACE)

    const location = await loaded()

    expect(location.hasMine.value).toBe(true)
    expect(location.hasPartners.value).toBe(true)
    expect(location.distanceKm.value).toBe(500.4)
    expect(location.midpoint.value).toEqual({ lat: 52.30123, lon: 8.83456 })
  })

  test('never asks the browser for the position by itself', async () => {
    const location = await loaded()
    await location.refresh()

    expect(browser.asked).not.toHaveBeenCalled()
  })

  test('reports a failure and can be tried again', async () => {
    places.failLoading()
    const location = await loaded()

    expect(location.status.value).toBe('failed')
    expect(location.loadError.value).toBe('errors.api.internal')

    await location.load()

    expect(location.status.value).toBe('ready')
    expect(location.loadError.value).toBeUndefined()
  })

  test('ignores an older answer that arrives last', async () => {
    const release = places.holdNext('get')
    const location = create()
    const slow = location.load()
    await vi.waitFor(() => expect(places.requests.get).toHaveBeenCalledTimes(1))
    places.seed(ANNS_PLACE)
    await location.load()

    release()
    await slow

    expect(location.hasMine.value).toBe(true)
  })
})

describe('somebody without a space', () => {
  // The route answers with an empty result then, so the space has to be asked.
  test('is recognized although the locations load', async () => {
    space.space = null

    const location = await loaded()

    expect(location.status.value).toBe('noSpace')
  })

  test('is recognized when loading fails as well', async () => {
    space.space = null
    places.failLoading()

    const location = await loaded()

    expect(location.status.value).toBe('noSpace')
  })

  test('is recognized when saving', async () => {
    const location = await loaded()
    places.failOnce('put', 403, 'no_space')

    await expect(location.save(typed)).resolves.toEqual({ ok: false })

    expect(location.status.value).toBe('noSpace')
  })

  test('does not block the page when only the space cannot be loaded', async () => {
    space.failLoading()

    const location = await loaded()

    expect(location.status.value).toBe('ready')
  })
})

describe('saving typed coordinates', () => {
  test('sends them rounded to two decimals', async () => {
    const location = await loaded()

    await expect(location.save(typed)).resolves.toEqual({ ok: true })

    expect(places.requests.put).toHaveBeenCalledWith({ lat: 52.41, lon: 12.54 })
  })

  test('shows the new state, with distance and midpoint', async () => {
    places.seed(BENS_PLACE)
    const location = await loaded()

    await location.save(typed)

    expect(location.hasMine.value).toBe(true)
    expect(location.distanceKm.value).toBe(500.4)
  })

  test('checks both fields before sending anything', async () => {
    const location = await loaded()

    await expect(location.save({ lat: '', lon: '181' })).resolves.toEqual({
      ok: false,
      latError: 'errors.form.latitudeRequired',
      lonError: 'errors.form.longitudeInvalid',
    })
    expect(places.requests.put).not.toHaveBeenCalled()
  })

  test.each([
    [400, 'validation_failed', 'errors.api.validationFailed'],
    [500, 'internal', 'errors.api.internal'],
  ])('reports a rejected request (%i %s)', async (status, code, messageKey) => {
    const location = await loaded()
    places.failOnce('put', status, code)

    await expect(location.save(typed)).resolves.toEqual({ ok: false, messageKey })

    expect(location.hasMine.value).toBe(false)
  })

  // What is on screen is outdated then, so it must not stay.
  test('counts as saved even if the new state cannot be loaded', async () => {
    const location = await loaded()
    places.failLoading()

    await expect(location.save(typed)).resolves.toEqual({ ok: true })

    expect(location.status.value).toBe('failed')
    expect(location.loadError.value).toBe('errors.api.internal')
  })

  test('does one change at a time', async () => {
    const location = await loaded()
    const release = places.holdNext('put')

    const first = location.save(typed)
    expect(location.busy.value).toBe(true)
    await expect(location.save(typed)).resolves.toEqual({ ok: false })
    await expect(location.remove()).resolves.toEqual({ ok: false })
    release()
    await first

    expect(places.requests.put).toHaveBeenCalledTimes(1)
    expect(places.requests.delete).not.toHaveBeenCalled()
    expect(location.busy.value).toBe(false)
  })
})

describe('saving the current position', () => {
  test('asks the browser and saves the rounded position', async () => {
    const location = await loaded()

    const saving = location.saveCurrentPosition()
    expect(location.locating.value).toBe(true)
    await vi.waitFor(() => expect(browser.asked).toHaveBeenCalled())
    browser.succeed(52.412345, 12.535)

    await expect(saving).resolves.toEqual({ ok: true })
    expect(places.requests.put).toHaveBeenCalledWith({ lat: 52.41, lon: 12.54 })
    expect(location.locating.value).toBe(false)
    expect(location.hasMine.value).toBe(true)
  })

  test.each([
    [1, 'errors.position.denied'],
    [2, 'errors.position.unavailable'],
    [3, 'errors.position.timeout'],
  ] as const)('explains the browser failure %i and saves nothing', async (code, messageKey) => {
    const location = await loaded()

    const saving = location.saveCurrentPosition()
    await vi.waitFor(() => expect(browser.asked).toHaveBeenCalled())
    browser.fail(code)

    await expect(saving).resolves.toEqual({ ok: false, messageKey })
    expect(places.requests.put).not.toHaveBeenCalled()
    expect(location.busy.value).toBe(false)
  })

  test('explains that the browser cannot do it', async () => {
    removeGeolocation()
    removeGeolocation = installGeolocation(undefined)
    const location = await loaded()

    await expect(location.saveCurrentPosition())
      .resolves.toEqual({ ok: false, messageKey: 'errors.position.unsupported' })
  })

  test('saves nothing after the page has been left', async () => {
    const location = await loaded()
    const saving = location.saveCurrentPosition()
    await vi.waitFor(() => expect(browser.asked).toHaveBeenCalled())

    scopes.splice(0).forEach(scope => scope.stop())
    browser.succeed(52.4, 12.5)

    await expect(saving).resolves.toEqual({ ok: false })
    expect(places.requests.put).not.toHaveBeenCalled()
  })

  // The position was meant for the account that asked for it.
  test('saves nothing for somebody else who has signed in meanwhile', async () => {
    const location = await loaded()
    const saving = location.saveCurrentPosition()
    await vi.waitFor(() => expect(browser.asked).toHaveBeenCalled())

    fake.endSession()
    await useSessionStore().signIn('ben@example.org', 'secret-12')
    browser.succeed(52.4, 12.5)

    await expect(saving).resolves.toEqual({ ok: false })
    expect(places.requests.put).not.toHaveBeenCalled()
  })
})

describe('deleting', () => {
  test('removes the own location and keeps the other one', async () => {
    places.seed(ANNS_PLACE, BENS_PLACE)
    const location = await loaded()

    await expect(location.remove()).resolves.toEqual({ ok: true })

    expect(places.requests.delete).toHaveBeenCalledTimes(1)
    expect(location.hasMine.value).toBe(false)
    expect(location.hasPartners.value).toBe(true)
    expect(location.distanceKm.value).toBeNull()
    expect(location.midpoint.value).toBeNull()
  })

  test('keeps everything and reports a failure', async () => {
    places.seed(ANNS_PLACE)
    const location = await loaded()
    places.failOnce('delete', 500, 'internal')

    await expect(location.remove()).resolves.toEqual({ ok: false, messageKey: 'errors.api.internal' })

    expect(location.hasMine.value).toBe(true)
  })
})

// Used when somebody comes back to the tab.
describe('refreshing', () => {
  test('shows the partner\'s new location without leaving the screen', async () => {
    places.seed(ANNS_PLACE)
    const location = await loaded()
    places.seed(ANNS_PLACE, BENS_PLACE)
    const release = places.holdNext('get')

    const refreshing = location.refresh()

    expect(location.status.value).toBe('ready')
    release()
    await refreshing
    expect(location.distanceKm.value).toBe(500.4)
  })

  test('keeps what is there when it fails', async () => {
    places.seed(ANNS_PLACE)
    const location = await loaded()
    places.failLoading()

    await location.refresh()

    expect(location.status.value).toBe('ready')
    expect(location.hasMine.value).toBe(true)
  })

  test('recovers from a first load that failed', async () => {
    places.failLoading()
    const location = await loaded()

    await location.refresh()

    expect(location.status.value).toBe('ready')
  })

  test('notices that there is no space any more', async () => {
    const location = await loaded()
    space.space = null

    await location.refresh()

    expect(location.status.value).toBe('noSpace')
  })

  test('does nothing while the first load is running', async () => {
    const release = places.holdNext('get')
    const location = create()
    const loading = location.load()
    await vi.waitFor(() => expect(places.requests.get).toHaveBeenCalledTimes(1))

    await location.refresh()

    expect(places.requests.get).toHaveBeenCalledTimes(1)
    release()
    await loading
  })

  test('does not undo a change made while it was running', async () => {
    const location = await loaded()
    // This answer is from before the new location.
    const release = places.holdNext('get')
    const refreshing = location.refresh()
    await vi.waitFor(() => expect(places.requests.get).toHaveBeenCalledTimes(2))
    await location.save(typed)

    release()
    await refreshing
    await flushPromises()

    expect(location.hasMine.value).toBe(true)
  })
})

describe('privacy', () => {
  test('writes no coordinates to the console, also when something fails', async () => {
    const outputs = (['log', 'info', 'warn', 'error', 'debug'] as const)
      .map(level => vi.spyOn(console, level))
    const location = await loaded()
    places.failOnce('put', 500, 'internal')
    await location.save(typed)
    await location.save(typed)
    await location.remove()

    const written = outputs.flatMap(spy => spy.mock.calls).map(call => String(call)).join(' ')

    expect(written).not.toMatch(/52[.,]4|12[.,]5/)
  })

  test('puts no coordinates into the address of the app', async () => {
    const location = await loaded()

    await location.save(typed)

    expect(useRouter().currentRoute.value.fullPath).toBe('/dates')
  })
})

// The map needs the places themselves, as the API rounded them.
describe('the places', () => {
  test('are not there before anybody has saved one', async () => {
    const location = await loaded()

    expect(location.myPlace.value).toBeNull()
    expect(location.partnerPlace.value).toBeNull()
  })

  test('tell mine from the other one by the user, not by the order', async () => {
    places.seed(BENS_PLACE, ANNS_PLACE)

    const location = await loaded()

    expect(location.myPlace.value).toEqual({ lat: ANNS_PLACE.lat, lon: ANNS_PLACE.lon })
    expect(location.partnerPlace.value).toEqual({ lat: BENS_PLACE.lat, lon: BENS_PLACE.lon })
  })

  test.each([
    ['only mine', [ANNS_PLACE], true, false],
    ['only the other one', [BENS_PLACE], false, true],
  ])('are there one by one: %s', async (_name, rows, mine, partner) => {
    places.seed(...rows)

    const location = await loaded()

    expect(location.myPlace.value !== null).toBe(mine)
    expect(location.partnerPlace.value !== null).toBe(partner)
  })

  test('hand over nothing but the coordinates', async () => {
    places.seed(ANNS_PLACE, BENS_PLACE)

    const location = await loaded()

    expect(Object.keys(location.myPlace.value!).sort()).toEqual(['lat', 'lon'])
  })

  test('follow the own location when it is deleted', async () => {
    places.seed(ANNS_PLACE, BENS_PLACE)
    const location = await loaded()

    await location.remove()

    expect(location.myPlace.value).toBeNull()
    expect(location.partnerPlace.value).toEqual({ lat: BENS_PLACE.lat, lon: BENS_PLACE.lon })
  })
})
