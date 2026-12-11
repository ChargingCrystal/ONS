import { describe, expect, test } from 'vitest'
import {
  FALLBACK_POLL_MS,
  LIVE_EVENTS,
  connectionOf,
  languageOfRoute,
  liveTopic,
  lostSpaceMessageKey,
  spaceRequired,
} from '../liveRules'

describe('liveTopic', () => {
  test('is the private topic of the signed-in user', () => {
    expect(liveTopic('0d2f6b1e-3c4a-4d5e-8f90-1a2b3c4d5e6f')).toBe('ons:user:0d2f6b1e-3c4a-4d5e-8f90-1a2b3c4d5e6f')
  })
})

describe('LIVE_EVENTS', () => {
  // The events are the ones of the README table, so a new one has to be decided on purpose.
  test('are the four signals of the API', () => {
    expect([...LIVE_EVENTS]).toEqual(['dates.changed', 'photos.changed', 'locations.changed', 'space.changed'])
  })
})

describe('connectionOf', () => {
  test.each([
    ['SUBSCRIBED', 'live'],
    ['CHANNEL_ERROR', 'offline'],
    ['TIMED_OUT', 'offline'],
    ['CLOSED', 'offline'],
  ])('turns the status %s into %s', (status, connection) => {
    expect(connectionOf(status)).toBe(connection)
  })

  test('is still connecting before the first status', () => {
    expect(connectionOf(undefined)).toBe('connecting')
  })

  // A status that a later version of supabase-js adds must not look like a working connection.
  test('does not call an unknown status live', () => {
    expect(connectionOf('SOMETHING_NEW')).toBe('offline')
  })
})

describe('the fallback', () => {
  test('polls rarely', () => {
    expect(FALLBACK_POLL_MS).toBeGreaterThanOrEqual(30_000)
  })
})

describe('spaceRequired', () => {
  test.each(['dashboard', 'dates', 'map', 'photos'])('is true for the page %s in every language', (page) => {
    expect(spaceRequired(`${page}___de`)).toBe(true)
    expect(spaceRequired(`${page}___en`)).toBe(true)
    expect(spaceRequired(`${page}___nl`)).toBe(true)
  })

  test.each(['space___de', 'login___en', 'index___nl', 'auth-callback', undefined, null, Symbol('x')])(
    'is false for %s',
    (name) => {
      expect(spaceRequired(name)).toBe(false)
    },
  )
})

describe('languageOfRoute', () => {
  test.each([
    ['dates___de', 'de'],
    ['dates___en', 'en'],
    ['photos___nl', 'nl'],
  ])('reads the language of %s', (name, language) => {
    expect(languageOfRoute(name)).toBe(language)
  })

  test.each(['dates', 'dates___fr', undefined, null])('does not guess a language for %s', (name) => {
    expect(languageOfRoute(name)).toBeUndefined()
  })
})

describe('lostSpaceMessageKey', () => {
  test('says that the space was deleted', () => {
    expect(lostSpaceMessageKey('deleted')).toBe('space.notice.deleted')
  })

  test.each(['left', 'joined', 'profile', undefined, 5])('says that the person is no longer in a space for %j', (reason) => {
    expect(lostSpaceMessageKey(reason)).toBe('errors.space.noLongerInSpace')
  })
})
