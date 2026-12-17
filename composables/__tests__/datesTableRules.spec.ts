import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { datesQuerySchema, type DateResponse } from '../../shared/api-contract'
import {
  DEFAULT_SORT,
  SEARCH_DEBOUNCE_MS,
  TABLE_QUERY,
  datesQuery,
  hasActiveFilters,
  matchesFilters,
  nextSort,
  normalizeSearch,
  sortDates,
} from '../datesTableRules'

const NOW = Date.parse('2026-12-17T12:00:00Z')

function date(title: string, changes: Partial<DateResponse> = {}): DateResponse {
  return {
    id: title,
    space_id: 'space',
    title,
    category: 'other',
    status: 'planned',
    meeting_at: null,
    created_at: '2026-11-01T00:00:00Z',
    ...changes,
  }
}

const context = {
  now: NOW,
  locale: 'de-DE',
  categoryLabel: (key: string) => ({ movie: 'Film', walk: 'Spaziergang', dinner: 'Essen' })[key] ?? key,
  statusLabel: (key: string) => ({ planned: 'Geplant', done: 'Erledigt' })[key] ?? key,
}

const titles = (dates: DateResponse[]) => dates.map(item => item.title)

describe('the start order', () => {
  test('is the meeting time, the next one first', () => {
    expect(DEFAULT_SORT).toEqual({ column: 'meeting_at', direction: 'ascending' })
  })
})

describe('sorting by meeting time', () => {
  const rows = [
    date('long ago', { meeting_at: '2026-01-10T10:00:00Z' }),
    date('later', { meeting_at: '2027-03-01T10:00:00Z' }),
    date('no time'),
    date('next', { meeting_at: '2026-12-20T10:00:00Z' }),
    date('just passed', { meeting_at: '2026-12-16T10:00:00Z' }),
  ]

  test('ascending: what comes next, then what has passed (newest first), then no time', () => {
    expect(titles(sortDates(rows, DEFAULT_SORT, context)))
      .toEqual(['next', 'later', 'just passed', 'long ago', 'no time'])
  })

  test('descending: the latest moment first, and still no time at the end', () => {
    expect(titles(sortDates(rows, { column: 'meeting_at', direction: 'descending' }, context)))
      .toEqual(['later', 'next', 'just passed', 'long ago', 'no time'])
  })

  test('counts a meeting at this very moment as still to come', () => {
    const now = date('now', { meeting_at: '2026-12-17T12:00:00Z' })

    expect(titles(sortDates([date('past', { meeting_at: '2026-12-17T11:59:59Z' }), now], DEFAULT_SORT, context)))
      .toEqual(['now', 'past'])
  })

  test('compares moments, not texts with different time zones', () => {
    const early = date('early', { meeting_at: '2027-01-01T12:00:00+02:00' })
    const late = date('late', { meeting_at: '2027-01-01T11:00:00+00:00' })

    expect(titles(sortDates([late, early], DEFAULT_SORT, context))).toEqual(['early', 'late'])
  })

  test('does not change the list it gets', () => {
    const copy = [...rows]

    sortDates(rows, DEFAULT_SORT, context)

    expect(rows).toEqual(copy)
  })
})

describe('sorting by the other columns', () => {
  test('orders titles by the alphabet of the language, ignoring upper case', () => {
    const rows = [date('Zoo'), date('Äpfel pflücken'), date('bowling')]

    expect(titles(sortDates(rows, { column: 'title', direction: 'ascending' }, context)))
      .toEqual(['Äpfel pflücken', 'bowling', 'Zoo'])
    expect(titles(sortDates(rows, { column: 'title', direction: 'descending' }, context)))
      .toEqual(['Zoo', 'bowling', 'Äpfel pflücken'])
  })

  test('orders categories by their translated name, not by their key', () => {
    const rows = [
      date('walk', { category: 'walk' }),
      date('movie', { category: 'movie' }),
      date('dinner', { category: 'dinner' }),
    ]

    expect(titles(sortDates(rows, { column: 'category', direction: 'ascending' }, context)))
      .toEqual(['dinner', 'movie', 'walk'])
  })

  test('orders the status by its translated name', () => {
    const rows = [date('open'), date('over', { status: 'done' })]

    expect(titles(sortDates(rows, { column: 'status', direction: 'ascending' }, context))).toEqual(['over', 'open'])
    expect(titles(sortDates(rows, { column: 'status', direction: 'descending' }, context))).toEqual(['open', 'over'])
  })

  test('orders equal values by title, so rows do not swap places between visits', () => {
    const rows = [date('b'), date('a')]

    expect(titles(sortDates(rows, { column: 'status', direction: 'ascending' }, context))).toEqual(['a', 'b'])
    expect(titles(sortDates(rows, { column: 'status', direction: 'descending' }, context))).toEqual(['a', 'b'])
  })
})

describe('a click on a column heading', () => {
  test('sorts a new column ascending', () => {
    expect(nextSort(DEFAULT_SORT, 'title')).toEqual({ column: 'title', direction: 'ascending' })
  })

  test('turns the direction of the sorted column around', () => {
    expect(nextSort(DEFAULT_SORT, 'meeting_at')).toEqual({ column: 'meeting_at', direction: 'descending' })
    expect(nextSort({ column: 'title', direction: 'descending' }, 'title'))
      .toEqual({ column: 'title', direction: 'ascending' })
  })
})

describe('the search text', () => {
  test('loses the spaces around it', () => {
    expect(normalizeSearch('  Kino  ')).toBe('Kino')
    expect(normalizeSearch('   ')).toBe('')
  })

  test('waits a quarter of a second after the last key', () => {
    expect(SEARCH_DEBOUNCE_MS).toBe(250)
  })
})

describe('the request for a filter choice', () => {
  test('leaves out what is not chosen', () => {
    expect(datesQuery({ search: '' })).toEqual({})
  })

  test('names search, category and status as the API expects them', () => {
    const query = datesQuery({ search: 'Kino', category: 'movie', status: 'done' })

    expect(query).toEqual({ q: 'Kino', category: 'movie', status: 'done' })
    expect(datesQuerySchema.safeParse(query).success).toBe(true)
  })
})

describe('whether a date fits the filters', () => {
  const movie = date('Kinoabend', { category: 'movie' })

  test.each([
    [{ search: '' }, true],
    [{ search: 'kino' }, true],
    [{ search: 'ABEND' }, true],
    [{ search: 'zoo' }, false],
    [{ search: '', category: 'movie' as const }, true],
    [{ search: '', category: 'walk' as const }, false],
    [{ search: '', status: 'planned' as const }, true],
    [{ search: '', status: 'done' as const }, false],
    [{ search: 'kino', category: 'movie' as const, status: 'done' as const }, false],
  ])('%j → %s', (filters, fits) => {
    expect(matchesFilters(movie, filters)).toBe(fits)
  })

  test('knows whether anything is chosen at all', () => {
    expect(hasActiveFilters({ search: '' })).toBe(false)
    expect(hasActiveFilters({ search: 'a' })).toBe(true)
    expect(hasActiveFilters({ search: '', category: 'walk' })).toBe(true)
    expect(hasActiveFilters({ search: '', status: 'done' })).toBe(true)
  })
})

// Media queries cannot read CSS variables, so the width is written down twice.
describe('the width from which the table is shown', () => {
  test('is the "md" breakpoint of the stylesheet', () => {
    const css = readFileSync(new URL('../../assets/css/main.css', import.meta.url), 'utf8')
    const breakpoint = css.match(/--breakpoint-md:\s*([^;]+);/)![1]

    expect(TABLE_QUERY).toBe(`(min-width: ${breakpoint})`)
  })
})
