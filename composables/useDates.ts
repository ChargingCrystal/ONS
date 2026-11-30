import type { CreateDateRequest, DateResponse, DatesResponse } from '../shared/api-contract'
import type { DateCategory } from '../shared/date-categories'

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

// The shared date list (F4). Each caller gets its own list.
//   const { status, dates, load, create } = useDates()
export function useDates() {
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

  // The chosen category. Undefined shows all of them.
  const category = ref<DateCategory>()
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
    // An undefined category is left out of the request.
    return api<DatesResponse>('/api/dates', { query: { offset, category: category.value } })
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

  // A first page replaces everything that was there before.
  function show(page: DatesResponse) {
    removed.clear()
    dates.value = page
    hasMore.value = page.length === DATES_PAGE_SIZE
    status.value = 'ready'
  }

  // Loads the first page.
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
      fetchPage(0).then(
        page => ({ page, error: undefined }),
        (error: unknown) => ({ page: undefined, error }),
      ),
    ])
    if (mine !== newest) {
      return
    }

    if (space.state.value.status === 'none') {
      showNoSpace()
      return
    }
    if (!answer.page) {
      const messageKey = messageFor(answer.error)
      if (messageKey) {
        loadError.value = messageKey
        status.value = 'failed'
      }
      return
    }
    show(answer.page)
  }

  // Shows one category, or all of them. The page stays on screen meanwhile.
  async function filterBy(next: DateCategory | undefined) {
    category.value = next
    newest += 1
    const mine = newest
    filtering.value = true
    filterError.value = undefined
    moreError.value = undefined
    try {
      const page = await fetchPage(0)
      if (mine === newest) {
        show(page)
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

  // Reads the list again without leaving the screen, for somebody who comes back.
  // If it fails, what is on screen stays.
  async function refresh() {
    if (status.value === 'loading' || filtering.value) {
      return
    }
    const mine = newest
    const before = changes
    const pageCount = Math.max(1, Math.ceil(dates.value.length / DATES_PAGE_SIZE))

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
      if (category.value && created.category !== category.value) {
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
        dates.value = dates.value.map(known => (known.id === updated.id ? updated : known))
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
    filtering,
    filterError,
    load,
    filterBy,
    loadMore,
    refresh,
    create,
    toggle,
    remove,
    isPending,
  }
}
