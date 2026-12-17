import type { Ref } from 'vue'
import type { CreateDateRequest, DateResponse, DatesResponse } from '../shared/api-contract'
import type { DateCategory } from '../shared/date-categories'
import { datesQuery, hasActiveFilters, matchesFilters, type DateFilters } from './datesTableRules'

// How many dates the API returns at most in one answer.
export const DATES_PAGE_SIZE = 50

export type DateListStatus = 'loading' | 'failed' | 'noSpace' | 'ready'

// What the form hands over. meetingTime is the raw value of the date and time input.
export interface NewDate {
  title: string
  category: DateCategory
  meetingTime: string
}

// The result of one action. The keys name texts to show where the person acted.
export interface DateOutcome {
  ok: boolean
  messageKey?: string
  titleError?: string
  timeError?: string
  // True if the new date was saved but does not match the chosen category.
  hidden?: boolean
}

// The shared date list (F4, F5). Each caller gets its own list.
//   const { status, dates, load, create } = useDates({ table: useMediaQuery(TABLE_QUERY) })
// "table" is true while the dates are shown as a table. A table has a search and a status filter,
// and it needs every matching date: the API does not say how many there are, and it cannot sort
// "next first". Cards load one page after the other and are filtered by category only.
export function useDates(options: { table?: Readonly<Ref<boolean>> } = {}) {
  const api = useApi()
  const space = useSpace()

  const status = ref<DateListStatus>('loading')
  const dates = ref<DateResponse[]>([])
  const hasMore = ref(false)
  const loadingMore = ref(false)
  // Message keys.
  const loadError = ref<string>()
  const moreError = ref<string>()
  // About a date that has disappeared from the list.
  const notice = ref<string>()

  // The chosen filters. Undefined shows all categories or statuses.
  const category = ref<DateCategory>()
  const statusFilter = ref<DateResponse['status']>()
  const search = ref('')
  const table = computed(() => options.table?.value ?? false)
  // Cards have no search and no status filter, so these only count for the table.
  const activeFilters = computed<DateFilters>(() => (table.value
    ? { category: category.value, status: statusFilter.value, search: search.value }
    : { category: category.value, search: '' }))
  const filtersActive = computed(() => hasActiveFilters(activeFilters.value))
  // True while the list for a new choice is on the way.
  const filtering = ref(false)
  const filterError = ref<string>()

  // Ids of the dates with a request on the way.
  const pending = ref(new Set<string>())
  // Ids that are gone. An answer that was already on the way must not bring them back.
  const removed = new Set<string>()
  // Only the answer to the newest load or filter choice counts.
  let newest = 0
  // Counts changes to the list. A refresh that started before a change is outdated.
  let changes = 0

  function fetchPage(offset: number) {
    return api<DatesResponse>('/api/dates', { query: { offset, ...datesQuery(activeFilters.value) } })
  }

  function codeOf(error: unknown) {
    return error instanceof ApiError ? error.code : undefined
  }

  function showNoSpace() {
    status.value = 'noSpace'
    dates.value = []
    hasMore.value = false
  }

  // Turns a failed request into a message key. "no_space" changes the whole page instead.
  function messageFor(error: unknown) {
    if (codeOf(error) === 'no_space') {
      showNoSpace()
      return undefined
    }
    return error instanceof ApiError ? error.messageKey : 'errors.unexpected'
  }

  function failure(error: unknown): DateOutcome {
    const messageKey = messageFor(error)
    return messageKey ? { ok: false, messageKey } : { ok: false }
  }

  // The first pages, as many as asked for. The last short page ends the list.
  async function fetchPages(count: number) {
    const found = new Map<string, DateResponse>()
    let hasNext = true
    for (let page = 0; page < count && hasNext; page += 1) {
      const rows = await fetchPage(page * DATES_PAGE_SIZE)
      // A date that moved to the next page between two requests appears only once.
      rows.forEach(date => found.set(date.id, date))
      hasNext = rows.length === DATES_PAGE_SIZE
    }
    return { rows: [...found.values()], hasNext }
  }

  // What a new list starts with.
  function fetchFirst() {
    return fetchPages(table.value ? Number.POSITIVE_INFINITY : 1)
  }

  // A first answer replaces everything that was there before.
  function show({ rows, hasNext }: Awaited<ReturnType<typeof fetchPages>>) {
    removed.clear()
    dates.value = rows
    hasMore.value = hasNext
    status.value = 'ready'
  }

  // Loads the list from the start.
  async function load() {
    newest += 1
    const mine = newest
    status.value = 'loading'
    loadError.value = undefined
    moreError.value = undefined
    filtering.value = false
    filterError.value = undefined

    // Without a space the list is simply empty, so the space is asked as well.
    const [, answer] = await Promise.all([
      space.refresh(),
      fetchFirst().then(
        found => ({ found, error: undefined }),
        (error: unknown) => ({ found: undefined, error }),
      ),
    ])
    if (mine !== newest) {
      return
    }

    if (space.state.value.status === 'none') {
      showNoSpace()
      return
    }
    if (!answer.found) {
      const messageKey = messageFor(answer.error)
      if (messageKey) {
        loadError.value = messageKey
        status.value = 'failed'
      }
      return
    }
    show(answer.found)
  }

  // Loads the list for the filters as they are now. The page stays on screen meanwhile.
  async function applyFilters() {
    newest += 1
    const mine = newest
    filtering.value = true
    filterError.value = undefined
    moreError.value = undefined
    try {
      const found = await fetchFirst()
      if (mine === newest) {
        show(found)
      }
    }
    catch (error) {
      if (mine === newest) {
        // The list on screen belongs to the previous choice.
        dates.value = []
        hasMore.value = false
        filterError.value = messageFor(error)
      }
    }
    finally {
      if (mine === newest) {
        filtering.value = false
      }
    }
  }

  // Shows one category, or all of them.
  function filterBy(next: DateCategory | undefined) {
    category.value = next
    return applyFilters()
  }

  // Shows planned or done dates, or both.
  function filterByStatus(next: DateResponse['status'] | undefined) {
    statusFilter.value = next
    return applyFilters()
  }

  // Shows the dates with this text in their title.
  async function searchFor(term: string) {
    if (term === search.value) {
      return
    }
    search.value = term
    await applyFilters()
  }

  function resetFilters() {
    category.value = undefined
    statusFilter.value = undefined
    search.value = ''
    return applyFilters()
  }

  // The screen got narrower or wider: the other view needs other dates.
  watch(table, () => {
    if (status.value === 'loading') {
      load()
    }
    else if (status.value === 'ready') {
      applyFilters()
    }
  })

  // Reads the list again without leaving the screen, for somebody who comes back.
  // If it fails, what is on screen stays.
  async function refresh() {
    if (status.value === 'loading' || filtering.value) {
      return
    }
    const mine = newest
    const before = changes
    const shownPages = Math.max(1, Math.ceil(dates.value.length / DATES_PAGE_SIZE))
    const pageCount = table.value ? Number.POSITIVE_INFINITY : shownPages

    const [, answer] = await Promise.all([
      space.refresh(),
      fetchPages(pageCount).catch(() => undefined),
    ])
    if (mine !== newest || before !== changes) {
      return
    }

    if (space.state.value.status === 'none') {
      showNoSpace()
      return
    }
    if (!answer) {
      return
    }
    dates.value = answer.rows
    hasMore.value = answer.hasNext
    loadError.value = undefined
    moreError.value = undefined
    filterError.value = undefined
    status.value = 'ready'
  }

  async function loadMore() {
    // While filtering, the list on screen is not the one to continue.
    if (loadingMore.value || filtering.value) {
      return
    }
    loadingMore.value = true
    moreError.value = undefined
    const mine = newest
    try {
      // The next page starts after the dates that are already here.
      const page = await fetchPage(dates.value.length)
      if (mine !== newest) {
        return
      }
      // The partner may have added dates meanwhile, which shifts the pages.
      const known = new Set(dates.value.map(date => date.id))
      const fresh = page.filter(date => !known.has(date.id) && !removed.has(date.id))
      changes += 1
      dates.value = [...dates.value, ...fresh]
      hasMore.value = page.length === DATES_PAGE_SIZE
    }
    catch (error) {
      moreError.value = messageFor(error)
    }
    finally {
      loadingMore.value = false
    }
  }

  function forget(id: string) {
    changes += 1
    removed.add(id)
    dates.value = dates.value.filter(date => date.id !== id)
  }

  // The partner has deleted this date in the meantime.
  function alreadyDeleted(id: string) {
    forget(id)
    notice.value = 'dates.alreadyDeleted'
  }

  async function create(input: NewDate): Promise<DateOutcome> {
    const titleError = dateTitleError(input.title)
    const timeError = meetingTimeError(input.meetingTime)
    if (titleError || timeError) {
      return { ok: false, titleError, timeError }
    }
    notice.value = undefined

    const body: CreateDateRequest = { title: input.title.trim(), category: input.category, status: 'planned' }
    const meetingAt = meetingAtFromInput(input.meetingTime)
    if (meetingAt) {
      body.meeting_at = meetingAt
    }

    try {
      const created = await api<DateResponse>('/api/dates', { method: 'POST', body })
      changes += 1
      if (!matchesFilters(created, activeFilters.value)) {
        return { ok: true, hidden: true }
      }
      // The list shows the newest date first. A refresh may have brought it already.
      dates.value = [created, ...dates.value.filter(date => date.id !== created.id)]
      return { ok: true }
    }
    catch (error) {
      return failure(error)
    }
  }

  function isPending(id: string) {
    return pending.value.has(id)
  }

  // Runs one request for one date. A second one for the same date is ignored meanwhile.
  async function forDate(id: string, request: () => Promise<DateOutcome>): Promise<DateOutcome> {
    if (isPending(id)) {
      return { ok: false }
    }
    pending.value.add(id)
    notice.value = undefined
    try {
      return await request()
    }
    finally {
      pending.value.delete(id)
    }
  }

  // Switches between planned and done.
  function toggle(date: DateResponse) {
    return forDate(date.id, async () => {
      const next = date.status === 'done' ? 'planned' : 'done'
      try {
        const updated = await api<DateResponse>(`/api/dates/${date.id}`, { method: 'PATCH', body: { status: next } })
        changes += 1
        if (matchesFilters(updated, activeFilters.value)) {
          dates.value = dates.value.map(known => (known.id === updated.id ? updated : known))
        }
        else {
          dates.value = dates.value.filter(known => known.id !== updated.id)
          notice.value = 'dates.hiddenByFilter'
        }
        return { ok: true }
      }
      catch (error) {
        if (codeOf(error) === 'not_found') {
          alreadyDeleted(date.id)
          return { ok: false }
        }
        return failure(error)
      }
    })
  }

  function remove(date: DateResponse) {
    return forDate(date.id, async () => {
      try {
        await api(`/api/dates/${date.id}`, { method: 'DELETE' })
        forget(date.id)
        return { ok: true }
      }
      catch (error) {
        // Gone is gone: this is what the person wanted.
        if (codeOf(error) === 'not_found') {
          alreadyDeleted(date.id)
          return { ok: true }
        }
        return failure(error)
      }
    })
  }

  return {
    status,
    dates,
    hasMore,
    loadingMore,
    loadError,
    moreError,
    notice,
    category,
    statusFilter,
    search,
    filtersActive,
    filtering,
    filterError,
    load,
    filterBy,
    filterByStatus,
    searchFor,
    resetFilters,
    loadMore,
    refresh,
    create,
    toggle,
    remove,
    isPending,
  }
}
