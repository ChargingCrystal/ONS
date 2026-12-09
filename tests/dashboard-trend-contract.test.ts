import { describe, expect, test } from 'vitest'
import { dashboardResponseSchema, dashboardWithMeetingTrendResponseSchema } from '../shared/api-contract'

const dashboard = {
  serverTime: '2026-12-09T12:00:00Z',
  nextMeeting: null,
  categoriesByMonth: [],
  datesByMonth: Array.from({ length: 12 }, (_, index) => ({
    month: new Date(Date.UTC(2026, index, 1)).toISOString().slice(0, 7),
    total: 0,
  })),
}

const nextMeeting = {
  id: '36ac3324-27c7-4867-91ba-8d73375eacaa',
  space_id: 'faac19e4-b185-4324-ac74-7f6f43a4cc31',
  title: 'Movie night',
  category: 'movie',
  status: 'planned',
  meeting_at: '2026-12-12T18:00:00Z',
  created_at: '2026-11-30T08:30:00Z',
}

describe('proposed dashboard meeting trend contract', () => {
  test('requires a trend in the proposal while accepting the current dashboard response', () => {
    expect(dashboardResponseSchema.parse(dashboard)).toEqual(dashboard)
    expect(dashboardWithMeetingTrendResponseSchema.safeParse(dashboard).success).toBe(false)
  })

  test('accepts UTC calendar dates and integer days remaining until the meeting', () => {
    const response = {
      ...dashboard,
      nextMeeting,
      nextMeetingTrend: [
        { date: '2026-12-09', daysRemaining: 3 },
        { date: '2026-12-10', daysRemaining: 2 },
        { date: '2026-12-11', daysRemaining: 1 },
        { date: '2026-12-12', daysRemaining: 0 },
      ],
    }
    expect(dashboardWithMeetingTrendResponseSchema.parse(response)).toEqual(response)
  })

  test('accepts an empty trend when the dashboard has no upcoming meeting', () => {
    const response = { ...dashboard, nextMeetingTrend: [] }
    expect(dashboardWithMeetingTrendResponseSchema.parse(response)).toEqual(response)
  })

  test.each([
    { date: '2026-12-09T12:00:00Z', daysRemaining: 3 },
    { date: '2026-02-30', daysRemaining: 3 },
    { date: '2026-12-09', daysRemaining: -1 },
    { date: '2026-12-09', daysRemaining: 2.5 },
  ])('rejects invalid trend point %j', point => {
    const response = { ...dashboard, nextMeeting, nextMeetingTrend: [point] }
    expect(dashboardWithMeetingTrendResponseSchema.safeParse(response).success).toBe(false)
  })

  test('bounds the series to a maximum of 31 points', () => {
    const response = {
      ...dashboard,
      nextMeeting: { ...nextMeeting, meeting_at: '2027-01-09T18:00:00Z' },
      nextMeetingTrend: Array.from({ length: 32 }, (_, index) => ({
        date: new Date(Date.UTC(2026, 11, 9 + index)).toISOString().slice(0, 10),
        daysRemaining: 31 - index,
      })),
    }
    expect(dashboardWithMeetingTrendResponseSchema.safeParse(response).success).toBe(false)
  })
})
