import { afterEach, describe, expect, test, vi } from 'vitest'
import { barShare, categoryTotals, monthLabel } from '../dashboardRules'

afterEach(() => vi.unstubAllEnvs())

describe('category totals', () => {
  test('add up all months of a category', () => {
    expect(categoryTotals([
      { month: '2026-10', category: 'movie', total: 2 },
      { month: '2026-11', category: 'movie', total: 3 },
      { month: '2026-11', category: 'walk', total: 1 },
    ])).toEqual([
      { category: 'movie', total: 5 },
      { category: 'walk', total: 1 },
    ])
  })

  test('put the largest first and keep a steady order for equal ones', () => {
    expect(categoryTotals([
      { month: '2026-11', category: 'walk', total: 1 },
      { month: '2026-11', category: 'trip', total: 4 },
      { month: '2026-11', category: 'game', total: 1 },
    ]).map(row => row.category)).toEqual(['trip', 'game', 'walk'])
  })

  test('are empty without any dates', () => {
    expect(categoryTotals([])).toEqual([])
  })
})

describe('month names', () => {
  test.each([
    ['de-DE', 'Nov. 2026'],
    ['en-GB', 'Nov 2026'],
    ['nl-NL', 'nov 2026'],
  ])('follow the language %s', (locale, expected) => {
    expect(monthLabel('2026-11', locale)).toBe(expected)
  })

  // The API groups by UTC month; the label must not slip into the month before.
  test.each(['America/Los_Angeles', 'Pacific/Auckland'])('stay the same in %s', (timeZone) => {
    vi.stubEnv('TZ', timeZone)

    expect(monthLabel('2026-01', 'en-GB')).toBe('Jan 2026')
  })
})

describe('the length of a bar', () => {
  test.each([
    [4, 4, 100],
    [1, 4, 25],
    [0, 4, 0],
    [0, 0, 0],
  ])('is the share of %i out of %i', (value, largest, share) => {
    expect(barShare(value, largest)).toBe(share)
  })
})
