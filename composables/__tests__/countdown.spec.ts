import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { countdownTo, serverNow } from '../dashboardRules'

// The moment in milliseconds, written like a timestamp of the database.
const at = (timestamp: string) => Date.parse(timestamp)

// "Today" depends on the calendar of the viewer, so the tests fix the time zone.
beforeEach(() => vi.stubEnv('TZ', 'Europe/Berlin'))
afterEach(() => vi.unstubAllEnvs())

describe('no meeting', () => {
  test.each([null, undefined])('is planned when there is no time (%j)', (meetingAt) => {
    expect(countdownTo(meetingAt, at('2026-12-01T09:00:00+01:00'))).toEqual({ state: 'none' })
  })

  test('is planned when the time cannot be read', () => {
    expect(countdownTo('soon', at('2026-12-01T09:00:00+01:00'))).toEqual({ state: 'none' })
  })
})

describe('a meeting in the future', () => {
  const now = at('2026-12-01T09:00:00+01:00')

  test('counts whole days and the remaining hours', () => {
    expect(countdownTo('2027-01-15T17:00:00+01:00', now)).toEqual({ state: 'upcoming', days: 45, hours: 8 })
  })

  test('never rounds up', () => {
    expect(countdownTo('2026-12-04T08:59:59+01:00', now)).toEqual({ state: 'upcoming', days: 2, hours: 23 })
  })

  test('shows only hours when it is tomorrow but less than a day away', () => {
    const evening = at('2026-12-01T20:00:00+01:00')

    expect(countdownTo('2026-12-02T08:00:00+01:00', evening)).toEqual({ state: 'upcoming', days: 0, hours: 12 })
  })

  test('is read from the form the database sends', () => {
    expect(countdownTo('2026-12-03T08:00:00.123456+00:00', now)).toEqual({ state: 'upcoming', days: 2, hours: 0 })
  })
})

describe('a meeting on the same day', () => {
  const morning = at('2026-12-01T08:00:00+01:00')

  test('is today, with the remaining whole hours', () => {
    expect(countdownTo('2026-12-01T19:30:00+01:00', morning)).toEqual({ state: 'today', hours: 11 })
  })

  test('is today with no whole hour left shortly before', () => {
    expect(countdownTo('2026-12-01T08:59:00+01:00', morning)).toEqual({ state: 'today', hours: 0 })
  })

  test('is today until midnight', () => {
    const start = at('2026-12-01T00:00:00+01:00')

    expect(countdownTo('2026-12-01T23:59:00+01:00', start)).toEqual({ state: 'today', hours: 23 })
  })

  // 23:00 and 00:30 in Berlin are two days; in New York both are the first of December.
  test('follows the calendar of the viewer', () => {
    const now = at('2026-12-01T22:00:00Z')
    const meeting = '2026-12-01T23:30:00Z'

    expect(countdownTo(meeting, now)).toEqual({ state: 'upcoming', days: 0, hours: 1 })
    vi.stubEnv('TZ', 'America/New_York')
    expect(countdownTo(meeting, now)).toEqual({ state: 'today', hours: 1 })
  })

  test('is not today on the same day of another month', () => {
    expect(countdownTo('2027-01-01T08:00:00+01:00', morning)).toEqual({ state: 'upcoming', days: 31, hours: 0 })
  })
})

describe('a meeting in the past', () => {
  const now = at('2026-12-01T19:00:00+01:00')

  test.each([
    ['this very moment', '2026-12-01T19:00:00+01:00'],
    ['a minute ago', '2026-12-01T18:59:00+01:00'],
    ['last week', '2026-11-24T19:00:00+01:00'],
  ])('counts as reached: %s', (_name, meetingAt) => {
    expect(countdownTo(meetingAt, now)).toEqual({ state: 'reached' })
  })
})

describe('the current time', () => {
  const serverTime = '2026-12-01T09:00:00+00:00'

  test('is the time of the server when the answer arrives', () => {
    expect(serverNow(serverTime, 5000, 5000)).toBe(at(serverTime))
  })

  test('moves on by the time that has passed since then', () => {
    expect(serverNow(serverTime, 5000, 65_000)).toBe(at('2026-12-01T09:01:00+00:00'))
  })

  // The clock of the device may be wrong or set to anything.
  test('does not depend on the clock of the device', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2031-05-05T05:05:00Z'))

    expect(serverNow(serverTime, 0, 0)).toBe(at(serverTime))

    vi.useRealTimers()
  })
})
