// Checks and conversions for the date form and the date cards. The API checks again.
// A test compares the checks with the schema in shared/api-contract.ts.

export const DATE_TITLE_MAX = 160

export function dateTitleError(value: string) {
  const title = value.trim()
  if (!title) {
    return 'errors.form.dateTitleRequired'
  }
  // Spreading counts characters like the API does. "length" would count most emoji twice.
  return [...title].length > DATE_TITLE_MAX ? 'errors.form.dateTitleTooLong' : undefined
}

// The value of <input type="datetime-local">: date and time without a time zone,
// for example "2027-01-15T19:00". Seconds are optional.
const localTimeShape = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/

// The input means the clock of this device. The API wants a moment with a time zone,
// so the value is converted to UTC. Returns null for an empty or unusable value.
export function meetingAtFromInput(value: string) {
  if (!localTimeShape.test(value)) {
    return null
  }
  // Without a zone in the text, Date reads it as local time.
  const time = new Date(value)
  return Number.isNaN(time.getTime()) ? null : time.toISOString()
}

// The meeting time is optional.
export function meetingTimeError(value: string) {
  if (!value || meetingAtFromInput(value)) {
    return undefined
  }
  return 'errors.form.dateTimeInvalid'
}

// Shows a stored moment in the time zone of the viewer and names that zone,
// because the partners may live in different ones. Tests pass a fixed zone.
export function formatMeetingTime(moment: string, locale: string, timeZone?: string) {
  const format = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
    timeZone,
  })
  return format.format(new Date(moment))
}
