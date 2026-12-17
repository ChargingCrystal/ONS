import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  axisLabelIndexes,
  linePath,
  monthlySeries,
  monthName,
  niceTicks,
  peakMonth,
  plotPoints,
  roundedGapDays,
} from '../statisticsRules'

afterEach(() => vi.unstubAllEnvs())

const month = (name: string, total: number) => ({ month: name, total })

describe('the monthly series', () => {
  test('adds up the months one after the other', () => {
    expect(monthlySeries([month('2026-10', 1), month('2026-11', 6), month('2026-12', 0)])).toEqual([
      { month: '2026-10', total: 1, cumulative: 1 },
      { month: '2026-11', total: 6, cumulative: 7 },
      { month: '2026-12', total: 0, cumulative: 7 },
    ])
  })

  test('starts at zero and keeps the order of the API', () => {
    expect(monthlySeries([month('2026-01', 0), month('2026-02', 0)]).map(row => row.cumulative)).toEqual([0, 0])
    expect(monthlySeries([])).toEqual([])
  })
})

describe('the busiest month', () => {
  test('is the one with the most dates', () => {
    expect(peakMonth([month('2026-10', 1), month('2026-11', 6), month('2026-12', 2)]))
      .toEqual({ month: '2026-11', total: 6 })
  })

  test('is the first one if several are equal, so it does not change between visits', () => {
    expect(peakMonth([month('2026-10', 3), month('2026-11', 3)])).toEqual({ month: '2026-10', total: 3 })
  })

  test('does not exist without any date', () => {
    expect(peakMonth([month('2026-10', 0)])).toBeUndefined()
    expect(peakMonth([])).toBeUndefined()
  })
})

describe('the average time between meetings', () => {
  test.each([
    [18.5, 19],
    [18.4, 18],
    [1, 1],
    [1.2, 1],
    [30, 30],
  ])('%d days become %d whole days', (average, days) => {
    expect(roundedGapDays(average)).toBe(days)
  })

  test('stays empty if there are not enough meetings', () => {
    expect(roundedGapDays(null)).toBeUndefined()
  })
})

describe('the ticks of the value axis', () => {
  test.each([
    [0, [0, 1]],
    [1, [0, 1]],
    [3, [0, 1, 2, 3]],
    [4, [0, 1, 2, 3, 4]],
    [7, [0, 2, 4, 6, 8]],
    [12, [0, 5, 10, 15]],
    [95, [0, 50, 100]],
  ])('for a largest value of %d are %j', (largest, ticks) => {
    expect(niceTicks(largest)).toEqual(ticks)
  })

  test('are whole numbers that cover the largest value', () => {
    for (const largest of [2, 5, 9, 13, 26, 48, 101, 999]) {
      const ticks = niceTicks(largest)
      expect(ticks.every(Number.isInteger)).toBe(true)
      expect(ticks.at(-1)!).toBeGreaterThanOrEqual(largest)
      expect(ticks.length).toBeLessThanOrEqual(6)
    }
  })
})

describe('the points of a line', () => {
  const plot = { left: 10, right: 110, top: 20, bottom: 120 }

  test('are spread evenly from the left to the right edge', () => {
    expect(plotPoints([0, 5, 10], 10, plot)).toEqual([
      { x: 10, y: 120 },
      { x: 60, y: 70 },
      { x: 110, y: 20 },
    ])
  })

  test('put a single value in the middle', () => {
    expect(plotPoints([4], 8, plot)).toEqual([{ x: 60, y: 70 }])
  })

  test('are rounded to one decimal place', () => {
    const [, second] = plotPoints([0, 1, 2], 3, { left: 0, right: 100, top: 0, bottom: 100 })
    expect(second).toEqual({ x: 50, y: 66.7 })
  })

  test('stay on the bottom edge when the axis has no height', () => {
    expect(plotPoints([0, 0], 0, plot).map(point => point.y)).toEqual([120, 120])
  })

  test('make a path from the first point to the last', () => {
    expect(linePath([{ x: 10, y: 120 }, { x: 60, y: 70.5 }])).toBe('M10 120 L60 70.5')
    expect(linePath([])).toBe('')
  })
})

describe('the months that get a name on the axis', () => {
  // Every second month, counted back from the newest, so that the names fit on a phone.
  test.each([
    [12, [1, 3, 5, 7, 9, 11]],
    [5, [0, 2, 4]],
    [2, [1]],
    [1, [0]],
    [0, []],
  ])('out of %d points are %j', (count, indexes) => {
    expect(axisLabelIndexes(count)).toEqual(indexes)
  })
})

describe('the name of a month on the axis', () => {
  test.each([
    ['de-DE', 'Nov'],
    ['en-GB', 'Nov'],
    ['nl-NL', 'nov'],
  ])('follows the language %s', (locale, expected) => {
    expect(monthName('2026-11', locale)).toBe(expected)
  })

  // The API groups by UTC month; the label must not slip into the month before.
  test.each(['America/Los_Angeles', 'Pacific/Auckland'])('stays the same in %s', (timeZone) => {
    vi.stubEnv('TZ', timeZone)

    expect(monthName('2026-01', 'en-GB')).toBe('Jan')
  })
})
