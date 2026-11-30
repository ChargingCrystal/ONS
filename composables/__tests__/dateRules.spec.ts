import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createDateRequestSchema } from '../../shared/api-contract'
import { DATE_TITLE_MAX, dateTitleError, formatMeetingTime, meetingAtFromInput, meetingTimeError } from '../dateRules'

describe('titles', () => {
  test.each(['A', 'Movie night', '  Movie night  ', 'a'.repeat(DATE_TITLE_MAX)])('accept %j', (title) => {
    expect(dateTitleError(title)).toBeUndefined()
  })

  test.each(['', '   '])('have to be entered (%j)', (title) => {
    expect(dateTitleError(title)).toBe('errors.form.dateTitleRequired')
  })

  test('are limited in length, ignoring spaces around them', () => {
    expect(dateTitleError('a'.repeat(DATE_TITLE_MAX + 1))).toBe('errors.form.dateTitleTooLong')
    expect(dateTitleError(` ${'a'.repeat(DATE_TITLE_MAX)} `)).toBeUndefined()
  })

  // The browser check must not drift from the API contract.
  test.each([
    '',
    '   ',
    'Movie night',
    'a'.repeat(160),
    'a'.repeat(161),
    '💜'.repeat(80),
    '💜'.repeat(81),
    '💜'.repeat(160),
    '💜'.repeat(161),
  ])('agree with the contract (%j)', (title) => {
    const accepted = createDateRequestSchema.safeParse({ title, category: 'movie' }).success
    expect(dateTitleError(title) === undefined).toBe(accepted)
  })
})

describe('meeting times', () => {
  // The input knows no time zone: it means the clock of the device.
  beforeEach(() => vi.stubEnv('TZ', 'Europe/Berlin'))
  afterEach(() => vi.unstubAllEnvs())

  test.each([
    ['in winter', '2027-01-15T19:00', '2027-01-15T18:00:00.000Z'],
    ['in summer', '2027-07-15T19:00', '2027-07-15T17:00:00.000Z'],
    ['with seconds', '2027-01-15T19:00:30', '2027-01-15T18:00:30.000Z'],
  ])('are read in the zone of the device %s', (_name, input, expected) => {
    expect(meetingAtFromInput(input)).toBe(expected)
    expect(meetingTimeError(input)).toBeUndefined()
  })

  test('may be left empty', () => {
    expect(meetingAtFromInput('')).toBeNull()
    expect(meetingTimeError('')).toBeUndefined()
  })

  test.each([
    'tomorrow',
    '2027-01-15',
    '2027-13-45T19:00',
    '20270-01-15T19:00',
  ])('are rejected when they are no date and time (%j)', (input) => {
    expect(meetingAtFromInput(input)).toBeNull()
    expect(meetingTimeError(input)).toBe('errors.form.dateTimeInvalid')
  })

  test('are sent in a form the contract accepts', () => {
    const meeting_at = meetingAtFromInput('2027-01-15T19:00')
    expect(createDateRequestSchema.safeParse({ title: 'A', category: 'movie', meeting_at }).success).toBe(true)
  })
})

describe('showing a meeting time', () => {
  // The way the database sends it.
  const stored = '2027-01-15T18:00:00+00:00'

  test('uses the time of the viewer and names the zone', () => {
    const inBerlin = formatMeetingTime(stored, 'de-DE', 'Europe/Berlin')
    const inNewYork = formatMeetingTime(stored, 'de-DE', 'America/New_York')

    expect(inBerlin).toContain('19:00')
    expect(inBerlin).toContain('MEZ')
    expect(inNewYork).toContain('13:00')
    expect(inNewYork).toContain('GMT-5')
  })

  test.each([
    ['de-DE', 'Jan'],
    ['en-GB', 'Jan'],
    ['nl-NL', 'jan'],
  ])('follows the language %s', (locale, month) => {
    const text = formatMeetingTime(stored, locale, 'Europe/Berlin')

    expect(text).toContain(month)
    expect(text).toContain('2027')
    expect(text).toContain('15')
  })

  test('uses the zone of the device unless told otherwise', () => {
    vi.stubEnv('TZ', 'America/New_York')

    expect(formatMeetingTime(stored, 'de-DE')).toContain('13:00')

    vi.unstubAllEnvs()
  })
})
