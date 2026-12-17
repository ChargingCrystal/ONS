import { describe, expect, test } from 'vitest'
import { effectScope, ref, shallowRef } from 'vue'
import type { DashboardResponse } from '../../shared/api-contract'
import { useStatistics } from '../useStatistics'
import { aDashboard, meetingMonthsOf2026, monthsOf2026 } from './fake-dashboard-api'

// A composable lives as long as the component that uses it; a scope stands in for that.
// The language is the one of the page, for example "de-DE".
function create(board?: DashboardResponse) {
  const data = shallowRef(board)
  const language = ref('de-DE')
  const statistics = effectScope().run(() => useStatistics(data, language))!
  return { data, language, statistics }
}

const filled = () => aDashboard({
  datesByMonth: monthsOf2026({ '2026-10': 1, '2026-11': 6 }),
  meetingDaysByMonth: meetingMonthsOf2026({ '2026-10': 2, '2026-11': 3 }),
  averageDaysBetweenMeetings: 18.5,
})

describe('the dates over time', () => {
  test('give one monthly and one cumulative value for each of the twelve months', () => {
    const { statistics } = create(filled())

    expect(statistics.monthly.value).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 6, 0])
    expect(statistics.cumulative.value).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 7, 7])
    expect(statistics.total.value).toBe(7)
  })

  test('name the months in the chosen language, short on the axis and long in the table', () => {
    const { language, statistics } = create(filled())

    expect(statistics.months.value[10]).toEqual({ key: '2026-11', axis: 'Nov', full: 'Nov. 2026' })

    language.value = 'en-GB'

    expect(statistics.months.value[11]).toEqual({ key: '2026-12', axis: 'Dec', full: 'Dec 2026' })
  })

  test('know the first and the last month and the busiest one', () => {
    const { statistics } = create(filled())

    expect(statistics.range.value).toEqual({ from: 'Jan. 2026', to: 'Dez. 2026' })
    expect(statistics.peak.value).toEqual({ label: 'Nov. 2026', total: 6 })
  })

  test('have no busiest month in a year without new dates', () => {
    const { statistics } = create(aDashboard())

    expect(statistics.total.value).toBe(0)
    expect(statistics.peak.value).toBeUndefined()
  })
})

describe('the days together', () => {
  test('are rows for a bar chart with the month and its number', () => {
    const { statistics } = create(filled())

    expect(statistics.meetingRows.value).toHaveLength(12)
    expect(statistics.meetingRows.value.slice(9, 11)).toEqual([
      { key: '2026-10', label: 'Okt. 2026', value: 2 },
      { key: '2026-11', label: 'Nov. 2026', value: 3 },
    ])
    expect(statistics.meetingDays.value).toBe(5)
  })
})

describe('the average time between meetings', () => {
  test('is rounded to whole days', () => {
    expect(create(filled()).statistics.averageGap.value).toBe(19)
  })

  test('does not exist with fewer than two meeting days', () => {
    expect(create(aDashboard()).statistics.averageGap.value).toBeUndefined()
  })
})

describe('without an answer', () => {
  test('is empty', () => {
    const { statistics } = create()

    expect(statistics.months.value).toEqual([])
    expect(statistics.monthly.value).toEqual([])
    expect(statistics.total.value).toBe(0)
    expect(statistics.meetingRows.value).toEqual([])
    expect(statistics.averageGap.value).toBeUndefined()
    expect(statistics.range.value).toBeUndefined()
  })

  test('follows the next answer', () => {
    const { data, statistics } = create()

    data.value = filled()

    expect(statistics.total.value).toBe(7)
  })
})
