import { describe, expect, test } from 'vitest'
import { dashboardResponseSchema, dashboardWithMeetingHistoryResponseSchema } from '../shared/api-contract'

const dashboard = {
  serverTime: '2026-12-09T12:00:00Z',
  nextMeeting: null,
  categoriesByMonth: [],
  datesByMonth: Array.from({ length: 12 }, (_, index) => ({
    month: new Date(Date.UTC(2026, index, 1)).toISOString().slice(0, 7),
    total: 0,
  })),
}
const noMeetings = dashboard.datesByMonth.map(({ month }) => ({ month, meetingDays: 0 }))

describe('dashboard meeting history contract', () => {
  test('keeps the production dashboard shape valid and requires the extra fields in the proposal', () => {
    expect(dashboardResponseSchema.parse(dashboard)).toEqual(dashboard)
    expect(dashboardWithMeetingHistoryResponseSchema.safeParse(dashboard).success).toBe(false)
  })

  test('accepts monthly meeting-day counts and one fractional average gap for the entire window', () => {
    const response = {
      ...dashboard,
      meetingDaysByMonth: noMeetings.map(point => point.month === '2026-12' ? { ...point, meetingDays: 3 } : point),
      averageDaysBetweenMeetings: 2.5,
    }
    expect(dashboardWithMeetingHistoryResponseSchema.parse(response)).toEqual(response)
  })

  test('accepts twelve zero counts and a null average when there are no qualifying meetings', () => {
    const response = { ...dashboard, meetingDaysByMonth: noMeetings, averageDaysBetweenMeetings: null }
    expect(dashboardWithMeetingHistoryResponseSchema.parse(response)).toEqual(response)
  })

  test.each([
    { month: '2026-13', meetingDays: 0 },
    { month: '2026-12', meetingDays: -1 },
    { month: '2026-12', meetingDays: 2.5 },
  ])('rejects invalid monthly bucket %j', point => {
    const response = { ...dashboard, meetingDaysByMonth: [...noMeetings.slice(0, 11), point], averageDaysBetweenMeetings: null }
    expect(dashboardWithMeetingHistoryResponseSchema.safeParse(response).success).toBe(false)
  })

  test('requires twelve monthly buckets and a nonzero average when one is present', () => {
    const response = { ...dashboard, meetingDaysByMonth: noMeetings, averageDaysBetweenMeetings: null }
    expect(dashboardWithMeetingHistoryResponseSchema.safeParse({ ...response, meetingDaysByMonth: noMeetings.slice(1) }).success).toBe(false)
    expect(dashboardWithMeetingHistoryResponseSchema.safeParse({ ...response, averageDaysBetweenMeetings: 0 }).success).toBe(false)
  })
})
