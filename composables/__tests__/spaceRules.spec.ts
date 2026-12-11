import { describe, expect, test } from 'vitest'
import {
  joinSpaceRequestSchema,
  spaceDeletionPendingResponseSchema,
  updateProfileRequestSchema,
} from '../../shared/api-contract'
import {
  DISPLAY_NAME_MAX,
  canRetryDeletion,
  displayNameError,
  formatRetryTime,
  inviteCodeError,
  leaveWarning,
  normalizeInviteCode,
  pendingDeletionOf,
} from '../spaceRules'

const code = 'a1'.repeat(16)

describe('invite codes', () => {
  test.each([
    ['spaces around it', `  ${code}  `],
    ['spaces inside it', `${code.slice(0, 8)} ${code.slice(8)}`],
    ['line breaks', `${code.slice(0, 16)}\n${code.slice(16)}`],
    ['capital letters', code.toUpperCase()],
  ])('are cleaned up after pasting: %s', (_name, pasted) => {
    expect(normalizeInviteCode(pasted)).toBe(code)
    expect(inviteCodeError(pasted)).toBeUndefined()
  })

  test.each(['', '   '])('have to be entered (%j)', (value) => {
    expect(inviteCodeError(value)).toBe('errors.form.inviteCodeRequired')
  })

  test.each([
    ['too short', code.slice(1)],
    ['too long', `${code}a`],
    ['not hexadecimal', `g${code.slice(1)}`],
  ])('are rejected when %s', (_name, value) => {
    expect(inviteCodeError(value)).toBe('errors.form.inviteCodeShape')
  })

  // The browser check must not drift from the API contract.
  test.each(['', code, code.slice(1), `${code}a`, `g${code.slice(1)}`])('agree with the contract (%j)', (value) => {
    const accepted = joinSpaceRequestSchema.safeParse({ code: normalizeInviteCode(value) }).success
    expect(inviteCodeError(value) === undefined).toBe(accepted)
  })
})

describe('display names', () => {
  test.each(['A', 'Ann', '  Ann  ', 'a'.repeat(DISPLAY_NAME_MAX)])('accept %j', (name) => {
    expect(displayNameError(name)).toBeUndefined()
  })

  test.each(['', '   '])('have to be entered (%j)', (name) => {
    expect(displayNameError(name)).toBe('errors.form.displayNameRequired')
  })

  test('are limited in length, ignoring spaces around them', () => {
    expect(displayNameError('a'.repeat(DISPLAY_NAME_MAX + 1))).toBe('errors.form.displayNameTooLong')
    expect(displayNameError(` ${'a'.repeat(DISPLAY_NAME_MAX)} `)).toBeUndefined()
  })

  // "length" counts most emoji twice, but the contract and the database count them once.
  test('count an emoji as one character', () => {
    expect(displayNameError('💜'.repeat(DISPLAY_NAME_MAX))).toBeUndefined()
    expect(displayNameError('💜'.repeat(DISPLAY_NAME_MAX + 1))).toBe('errors.form.displayNameTooLong')
  })

  test.each([
    '',
    '   ',
    'Ann',
    'a'.repeat(60),
    'a'.repeat(61),
    '💜'.repeat(30),
    '💜'.repeat(31),
    '💜'.repeat(60),
    '💜'.repeat(61),
  ])('agree with the contract (%j)', (name) => {
    const accepted = updateProfileRequestSchema.safeParse({ display_name: name }).success
    expect(displayNameError(name) === undefined).toBe(accepted)
  })
})

describe('retrying a pending deletion', () => {
  const retryAt = '2026-12-12T14:30:00.000Z'
  const at = (iso: string) => Date.parse(iso)

  test('is possible at once when there is no waiting time left', () => {
    expect(canRetryDeletion(null, at('2026-12-12T00:00:00.000Z'))).toBe(true)
  })

  test('has to wait until the time given by the API', () => {
    expect(canRetryDeletion(retryAt, at('2026-12-12T14:29:59.999Z'))).toBe(false)
  })

  test.each(['2026-12-12T14:30:00.000Z', '2026-12-12T16:00:00.000Z'])('is possible from %s on', (now) => {
    expect(canRetryDeletion(retryAt, at(now))).toBe(true)
  })

  // A time that cannot be read must not lock the person out for good.
  test('is possible when the time cannot be read', () => {
    expect(canRetryDeletion('not a time', at('2026-12-12T00:00:00.000Z'))).toBe(true)
  })

  test('shows the time in the language and time zone of the viewer', () => {
    expect(formatRetryTime(retryAt, 'de-DE', 'Europe/Berlin')).toContain('15:30')
    expect(formatRetryTime(retryAt, 'de-DE', 'Europe/Berlin')).toContain('Dezember')
    expect(formatRetryTime(retryAt, 'en-GB', 'Europe/London')).toContain('14:30')
    expect(formatRetryTime(retryAt, 'nl-NL', 'Europe/Amsterdam')).toContain('december')
  })
})

describe('the answer of a deletion', () => {
  const pending = { spaceId: '00000000-0000-4000-8000-000000000001', retryAt: '2026-12-12T14:30:00.000Z' }

  test('is recognized as pending, like the contract describes it', () => {
    expect(spaceDeletionPendingResponseSchema.safeParse(pending).success).toBe(true)
    expect(pendingDeletionOf(pending)).toEqual(pending)
  })

  // 204 has no body. Depending on the fetch layer it arrives as one of these.
  test.each([undefined, null, ''])('is done when there is no body (%j)', (answer) => {
    expect(pendingDeletionOf(answer)).toBeUndefined()
  })

  test.each([
    ['without a time', { spaceId: pending.spaceId }],
    ['without a space', { retryAt: pending.retryAt }],
    ['with a number as time', { spaceId: pending.spaceId, retryAt: 5 }],
    ['of another shape', { id: pending.spaceId }],
  ])('is not pending when it is %s', (_name, answer) => {
    expect(pendingDeletionOf(answer)).toBeUndefined()
  })
})

describe('the warning before leaving', () => {
  test('is the normal one while somebody stays behind', () => {
    expect(leaveWarning({ memberCount: 2, deletionPending: false })).toBe('shared')
  })

  test('is the final one for the last person', () => {
    expect(leaveWarning({ memberCount: 1, deletionPending: false })).toBe('final')
  })

  // Leaving a space whose deletion is pending runs the same cleanup.
  test('is the final one during a pending deletion, even with two members', () => {
    expect(leaveWarning({ memberCount: 2, deletionPending: true })).toBe('final')
  })
})
