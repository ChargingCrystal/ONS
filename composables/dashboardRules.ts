// Calculations for the dashboard (F7, F8). Nothing here talks to the API.
import type { DashboardResponse } from '../shared/api-contract'
import type { DateCategory } from '../shared/date-categories'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

export type Countdown =
  // No meeting is planned.
  | { state: 'none' }
  // The meeting time has come.
  | { state: 'reached' }
  // Later on the same calendar day. "hours" are whole hours left, possibly 0.
  | { state: 'today', hours: number }
  // Another day. "days" are whole blocks of 24 hours, so tomorrow can be 0.
  | { state: 'upcoming', days: number, hours: number }

// The time of the server, carried on by the time that has passed since its answer.
// "receivedAt" and "elapsedNow" come from performance.now(), which only measures
// durations. So a wrong clock on the device does not matter.
export function serverNow(serverTime: string, receivedAt: number, elapsedNow: number) {
  return Date.parse(serverTime) + (elapsedNow - receivedAt)
}

// How long it is from "now" until the meeting. Both values are moments in time;
// only "today" depends on the calendar, which is the one of this device.
export function countdownTo(meetingAt: string | null | undefined, now: number): Countdown {
  const meeting = meetingAt ? Date.parse(meetingAt) : Number.NaN
  if (Number.isNaN(meeting)) {
    return { state: 'none' }
  }
  const left = meeting - now
  if (left <= 0) {
    return { state: 'reached' }
  }
  // toDateString() gives the local calendar day, for example "Tue Dec 01 2026".
  if (new Date(meeting).toDateString() === new Date(now).toDateString()) {
    return { state: 'today', hours: Math.floor(left / HOUR) }
  }
  return {
    state: 'upcoming',
    days: Math.floor(left / DAY),
    hours: Math.floor((left % DAY) / HOUR),
  }
}

// One total per category over all recorded months, the largest first.
// Categories without a date do not appear.
export function categoryTotals(rows: DashboardResponse['categoriesByMonth']) {
  const totals = new Map<DateCategory, number>()
  for (const row of rows) {
    totals.set(row.category, (totals.get(row.category) ?? 0) + row.total)
  }
  return [...totals]
    .map(([category, total]) => ({ category, total }))
    // Equal totals are ordered by key, so they do not swap places between visits.
    .sort((first, second) => second.total - first.total || first.category.localeCompare(second.category))
}

// "2026-11" as a month name. The API counts months in UTC, so the label is made in
// UTC as well; otherwise a device west of London would show the month before.
export function monthLabel(month: string, locale: string) {
  const format = new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' })
  return format.format(new Date(`${month}-01T00:00:00Z`))
}

// The length of a bar in percent of the longest one.
export function barShare(value: number, largest: number) {
  return largest > 0 ? (value / largest) * 100 : 0
}
