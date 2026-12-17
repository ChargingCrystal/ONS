// Sorting, filtering and searching of the dates table (F5). Nothing here talks to the API.
import type { DateResponse } from '../shared/api-contract'
import type { DateCategory } from '../shared/date-categories'

// The table is shown from the "md" breakpoint on (assets/css/main.css). Below it: cards.
export const TABLE_QUERY = '(min-width: 48rem)'

// How long the search waits after the last key before it asks the API.
export const SEARCH_DEBOUNCE_MS = 250

export type SortColumn = 'title' | 'category' | 'meeting_at' | 'status'

export interface DateSort {
  column: SortColumn
  direction: 'ascending' | 'descending'
}

// The next meeting first.
export const DEFAULT_SORT: DateSort = { column: 'meeting_at', direction: 'ascending' }

// What the sorting needs to know besides the dates.
export interface SortContext {
  // The moment that separates coming meetings from past ones.
  now: number
  locale: string
  // The translated names, so that the order matches what is on screen.
  categoryLabel: (category: DateCategory) => string
  statusLabel: (status: DateResponse['status']) => string
}

export interface DateFilters {
  category?: DateCategory
  status?: DateResponse['status']
  // Already without spaces around it; empty means no search.
  search: string
}

// A click on a heading: a new column starts ascending, the same column turns around.
export function nextSort(current: DateSort, column: SortColumn): DateSort {
  const turnAround = current.column === column && current.direction === 'ascending'
  return { column, direction: turnAround ? 'descending' : 'ascending' }
}

// Ascending by meeting time means "next first": what is still to come from soonest to latest,
// then what has passed from the most recent back. Descending is the latest moment first.
// Dates without a meeting time come last in both directions.
function compareMeetings(first: DateResponse, second: DateResponse, direction: DateSort['direction'], now: number) {
  if (!first.meeting_at || !second.meeting_at) {
    return Number(!first.meeting_at) - Number(!second.meeting_at)
  }
  const a = Date.parse(first.meeting_at)
  const b = Date.parse(second.meeting_at)
  if (direction === 'descending') {
    return b - a
  }
  const aPassed = a < now
  const bPassed = b < now
  if (aPassed !== bPassed) {
    return Number(aPassed) - Number(bPassed)
  }
  return aPassed ? b - a : a - b
}

// A new, sorted list. Equal values are ordered by title, so rows do not swap between visits.
export function sortDates(dates: DateResponse[], sort: DateSort, context: SortContext) {
  const collator = new Intl.Collator(context.locale, { sensitivity: 'base', numeric: true })
  const turn = sort.direction === 'ascending' ? 1 : -1
  const byTitle = (first: DateResponse, second: DateResponse) => collator.compare(first.title, second.title)

  function compare(first: DateResponse, second: DateResponse) {
    switch (sort.column) {
      case 'title':
        return turn * byTitle(first, second)
      case 'category':
        return turn * collator.compare(context.categoryLabel(first.category), context.categoryLabel(second.category))
      case 'status':
        return turn * collator.compare(context.statusLabel(first.status), context.statusLabel(second.status))
      case 'meeting_at':
        return compareMeetings(first, second, sort.direction, context.now)
    }
  }

  return [...dates].sort((first, second) => compare(first, second) || byTitle(first, second))
}

export function normalizeSearch(text: string) {
  return text.trim()
}

// The query parameters of GET /api/dates for these filters. Empty choices are left out.
export function datesQuery(filters: DateFilters) {
  return {
    ...(filters.search && { q: filters.search }),
    ...(filters.category && { category: filters.category }),
    ...(filters.status && { status: filters.status }),
  }
}

// Whether a date that was just created or changed still belongs in the list.
// The search works like the one of the API: part of the title, ignoring upper and lower case.
export function matchesFilters(date: DateResponse, filters: DateFilters) {
  return (!filters.category || date.category === filters.category)
    && (!filters.status || date.status === filters.status)
    && date.title.toLowerCase().includes(filters.search.toLowerCase())
}

export function hasActiveFilters(filters: DateFilters) {
  return Boolean(filters.search || filters.category || filters.status)
}
