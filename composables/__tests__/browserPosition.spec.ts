import { afterEach, describe, expect, test, vi } from 'vitest'
import { POSITION_GIVE_UP_MS, browserPosition } from '../browserPosition'
import { fakeGeolocation } from './fake-geolocation'

afterEach(() => vi.useRealTimers())

describe('asking the browser for the position', () => {
  test('hands over latitude and longitude', async () => {
    const browser = fakeGeolocation()
    const position = browserPosition(browser.geolocation)

    browser.succeed(52.412345, 12.535)

    await expect(position).resolves.toEqual({ lat: 52.412345, lon: 12.535 })
  })

  // A rough position is enough, so the device need not switch on GPS.
  test('does not ask for high accuracy and limits the waiting time', () => {
    const browser = fakeGeolocation()
    browserPosition(browser.geolocation)

    expect(browser.asked.mock.calls[0]![2]).toMatchObject({ enableHighAccuracy: false, timeout: 10_000 })
  })

  test.each([
    [1, 'errors.position.denied'],
    [2, 'errors.position.unavailable'],
    [3, 'errors.position.timeout'],
  ] as const)('names the failure %i', async (code, messageKey) => {
    const browser = fakeGeolocation()
    const position = browserPosition(browser.geolocation)

    browser.fail(code)

    await expect(position).rejects.toMatchObject({ messageKey })
  })

  test('says so when the browser cannot do it at all', async () => {
    // Node has a navigator without geolocation.
    await expect(browserPosition()).rejects.toMatchObject({ messageKey: 'errors.position.unsupported' })
  })

  // Some browsers never answer when somebody dismisses the permission question.
  test('gives up when the browser stays silent', async () => {
    vi.useFakeTimers()
    const browser = fakeGeolocation()
    const position = browserPosition(browser.geolocation)
    const failed = expect(position).rejects.toMatchObject({ messageKey: 'errors.position.timeout' })

    await vi.advanceTimersByTimeAsync(POSITION_GIVE_UP_MS)

    await failed
    expect(POSITION_GIVE_UP_MS).toBe(20_000)
  })

  test('leaves no timer behind after an answer', async () => {
    vi.useFakeTimers()
    const browser = fakeGeolocation()
    const position = browserPosition(browser.geolocation)

    browser.succeed(1, 2)
    await position

    expect(vi.getTimerCount()).toBe(0)
  })
})
