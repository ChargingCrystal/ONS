import { registerEndpoint } from '@nuxt/test-utils/runtime'
import { createError } from 'h3'
import { vi } from 'vitest'
import type { DashboardResponse } from '../../shared/api-contract'
import { aDate } from './fake-dates-api'

// An in-memory stand-in for GET /api/dashboard.
// It lives in a __tests__ folder, so Nuxt does not auto-import it.

export const SERVER_TIME = '2026-12-01T08:00:00+00:00'

// The twelve months up to December 2026, with the given totals and zeros elsewhere.
export function monthsOf2026(totals: Record<string, number> = {}) {
  return Array.from({ length: 12 }, (_unused, index) => {
    const month = `2026-${String(index + 1).padStart(2, '0')}`
    return { month, total: totals[month] ?? 0 }
  })
}

// The same twelve months with a count of days together instead of a total.
export function meetingMonthsOf2026(meetingDays: Record<string, number> = {}) {
  return monthsOf2026().map(({ month }) => ({ month, meetingDays: meetingDays[month] ?? 0 }))
}

// What the API sends to a couple without any dates.
export function aDashboard(changes: Partial<DashboardResponse> = {}): DashboardResponse {
  return {
    serverTime: SERVER_TIME,
    nextMeeting: null,
    categoriesByMonth: [],
    datesByMonth: monthsOf2026(),
    meetingDaysByMonth: meetingMonthsOf2026(),
    averageDaysBetweenMeetings: null,
    ...changes,
  }
}

// A dashboard with a planned meeting at the given time.
export function withMeeting(meetingAt: string, changes: Partial<DashboardResponse> = {}) {
  return aDashboard({
    nextMeeting: aDate(1, { title: 'Wochenende in Utrecht', category: 'trip', meeting_at: meetingAt }),
    categoriesByMonth: [{ month: '2026-12', category: 'trip', total: 1 }],
    datesByMonth: monthsOf2026({ '2026-12': 1 }),
    ...changes,
  })
}

// Registers the route. Call remove() after the test.
export function fakeDashboardApi() {
  const failures: { status: number, code: string }[] = []
  const holds: Promise<void>[] = []

  const backend = {
    // What the next request gets.
    answer: aDashboard(),
    request: vi.fn(),
    // The next request fails the way the API reports errors.
    failOnce(status: number, code: string) {
      failures.push({ status, code })
    },
    // $fetch repeats a failed GET once, so loading only fails if both attempts do.
    failLoading(status = 500, code = 'internal') {
      backend.failOnce(status, code)
      backend.failOnce(status, code)
    },
    // Holds back the next answer until the returned function is called.
    holdNext() {
      let release = () => {}
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      holds.push(gate)
      return release
    },
    remove: () => {},
  }

  backend.remove = registerEndpoint('/api/dashboard', {
    method: 'GET',
    handler: async () => {
      backend.request()
      const failure = failures.shift()
      if (failure) {
        throw createError({ statusCode: failure.status, data: { code: failure.code } })
      }
      const gate = holds.shift()
      // A held answer shows the state at the time of the request, not of the release.
      const response = structuredClone(backend.answer)
      await gate
      return response
    },
  })

  return backend
}
