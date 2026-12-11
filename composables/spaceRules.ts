// Checks that run in the browser before anything is sent. The API checks again.
// Each error function returns a message key, or undefined if the value is fine.
// A test compares both checks with the schemas in shared/api-contract.ts.

export const DISPLAY_NAME_MAX = 60

// An invite code is 32 lowercase hexadecimal characters.
const inviteShape = /^[a-f0-9]{32}$/

// Pasted codes often carry spaces, line breaks or capital letters.
export function normalizeInviteCode(value: string) {
  return value.replace(/\s+/g, '').toLowerCase()
}

export function inviteCodeError(value: string) {
  const code = normalizeInviteCode(value)
  if (!code) {
    return 'errors.form.inviteCodeRequired'
  }
  return inviteShape.test(code) ? undefined : 'errors.form.inviteCodeShape'
}

export function displayNameError(value: string) {
  const name = value.trim()
  if (!name) {
    return 'errors.form.displayNameRequired'
  }
  // Spreading counts characters like the API does. "length" would count most emoji twice.
  const characters = [...name].length
  return characters > DISPLAY_NAME_MAX ? 'errors.form.displayNameTooLong' : undefined
}

// What the API answers with status 202 when a deletion has to wait for existing uploads.
export interface PendingDeletion {
  spaceId: string
  retryAt: string
}

// Tells a 202 answer from a 204 one. The schema in shared/api-contract.ts describes the same
// shape; it is not imported here, so the validation library stays out of the browser bundle.
export function pendingDeletionOf(answer: unknown): PendingDeletion | undefined {
  if (typeof answer !== 'object' || answer === null) {
    return undefined
  }
  const { spaceId, retryAt } = answer as Record<string, unknown>
  if (typeof spaceId === 'string' && typeof retryAt === 'string') {
    return { spaceId, retryAt }
  }
  return undefined
}

// A retry is allowed from the time the API gave. Without a time there is nothing to wait for,
// and a time that cannot be read must not block the person for good.
export function canRetryDeletion(retryAt: string | null, now: number) {
  if (retryAt === null) {
    return true
  }
  const allowedFrom = Date.parse(retryAt)
  return Number.isNaN(allowedFrom) || now >= allowedFrom
}

// When the next try is possible, in the time zone of the viewer. Tests pass a fixed zone.
export function formatRetryTime(moment: string, locale: string, timeZone?: string) {
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short', timeZone })
  return format.format(new Date(moment))
}

// Which warning to show before leaving:
//   shared  somebody stays behind and keeps the dates and photos
//   final   the space is deleted, because nobody stays or a deletion is already pending
export function leaveWarning({ memberCount, deletionPending }: { memberCount: number, deletionPending: boolean }) {
  return memberCount === 1 || deletionPending ? 'final' : 'shared'
}
