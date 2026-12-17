import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ref } from 'vue'
import { useDates, type NewDate } from '../useDates'
import { createFakeAuth } from './fake-auth'
import { aDate, dateId, fakeDatesApi } from './fake-dates-api'
import { ANN, CODE, fakeSpaceApi, member, spaceOf } from './fake-space-api'
import { resetSpace } from './reset-space'

const supabase = vi.hoisted(() => ({ auth: undefined as unknown }))
mockNuxtImport('useSupabaseAuth', () => () => supabase.auth)

let dates: ReturnType<typeof fakeDatesApi>
let space: ReturnType<typeof fakeSpaceApi>

const currentPath = () => useRouter().currentRoute.value.path

const movieNight: NewDate = { title: 'Movie night', category: 'movie', meetingTime: '' }

beforeEach(async () => {
  await useNuxtApp().$i18n.setLocale('de')
  supabase.auth = createFakeAuth({ signedInAs: 'ann@example.org' }).auth
  resetSpace()
  space = fakeSpaceApi()
  space.space = spaceOf([member(ANN, 'Ann')], CODE)
  dates = fakeDatesApi()
  await useRouter().push('/map')
})

afterEach(() => {
  dates.remove()
  space.remove()
})

// A composable that has already loaded the list.
async function loaded() {
  const list = useDates()
  await list.load()
  return list
}

const titles = (list: ReturnType<typeof useDates>) => list.dates.value.map(date => date.title)

describe('loading the list', () => {
  test('is loading before the first answer', () => {
    expect(useDates().status.value).toBe('loading')
  })

  test('shows the dates in the order of the API', async () => {
    dates.seed([aDate(1), aDate(2)])

    const list = await loaded()

    expect(list.status.value).toBe('ready')
    expect(titles(list)).toEqual(['Date 2', 'Date 1'])
    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '0' })
  })

  test('is ready with an empty list', async () => {
    const list = await loaded()

    expect(list.status.value).toBe('ready')
    expect(list.dates.value).toEqual([])
    expect(list.hasMore.value).toBe(false)
  })

  test.each([
    [500, 'internal', 'errors.api.internal'],
    [400, 'validation_failed', 'errors.api.validationFailed'],
  ])('reports a failure (%i %s)', async (status, code, messageKey) => {
    dates.failListing(status, code)

    const list = await loaded()

    expect(list.status.value).toBe('failed')
    expect(list.loadError.value).toBe(messageKey)
  })

  test('can be tried again after a failure', async () => {
    dates.seed([aDate(1)])
    dates.failListing()
    const list = await loaded()

    await list.load()

    expect(list.status.value).toBe('ready')
    expect(list.loadError.value).toBeUndefined()
    expect(titles(list)).toEqual(['Date 1'])
  })

  test('sends somebody with an expired session to the login page', async () => {
    // Twice, because useApi tries once more with a renewed token.
    dates.failOnce('list', 401, 'unauthorized')
    dates.failOnce('list', 401, 'unauthorized')

    await loaded()

    expect(currentPath()).toBe('/login')
  })

  test('ignores an older answer that arrives last', async () => {
    const release = dates.holdNext('list')
    const list = useDates()
    const slow = list.load()
    await vi.waitFor(() => expect(dates.requests.list).toHaveBeenCalledTimes(1))
    dates.seed([aDate(1)])
    await list.load()

    release()
    await slow

    expect(titles(list)).toEqual(['Date 1'])
  })
})

describe('somebody without a space', () => {
  // The list route answers with an empty list then, so the space has to be asked.
  test('is recognized although the list loads', async () => {
    space.space = null

    const list = await loaded()

    expect(list.status.value).toBe('noSpace')
  })

  test('is recognized when the list fails as well', async () => {
    space.space = null
    dates.failListing()

    const list = await loaded()

    expect(list.status.value).toBe('noSpace')
  })

  test('is recognized from the error code', async () => {
    dates.failListing(403, 'no_space')

    const list = await loaded()

    expect(list.status.value).toBe('noSpace')
  })

  test('does not block the list when only the space cannot be loaded', async () => {
    dates.seed([aDate(1)])
    space.failLoading()

    const list = await loaded()

    expect(list.status.value).toBe('ready')
    expect(titles(list)).toEqual(['Date 1'])
  })

  test('is recognized when adding a date', async () => {
    const list = await loaded()
    dates.failOnce('create', 403, 'no_space')

    await expect(list.create(movieNight)).resolves.toEqual({ ok: false })

    expect(list.status.value).toBe('noSpace')
  })

  test('can load the list after joining a space', async () => {
    space.space = null
    const list = await loaded()
    space.space = spaceOf([member(ANN, 'Ann')], CODE)

    await list.load()

    expect(list.status.value).toBe('ready')
  })
})

describe('loading more', () => {
  test('is offered after a full page', async () => {
    dates.seedMany(51)

    const list = await loaded()

    expect(list.dates.value).toHaveLength(50)
    expect(list.hasMore.value).toBe(true)
  })

  test('appends the next page, starting after the loaded dates', async () => {
    dates.seedMany(120)
    const list = await loaded()

    await list.loadMore()

    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '50' })
    expect(list.dates.value).toHaveLength(100)
    expect(list.hasMore.value).toBe(true)

    await list.loadMore()

    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '100' })
    expect(list.dates.value).toHaveLength(120)
    expect(list.hasMore.value).toBe(false)
  })

  test('shows no date twice when the partner has added one', async () => {
    dates.seedMany(60)
    const list = await loaded()
    dates.add(aDate(61))

    await list.loadMore()

    const ids = list.dates.value.map(date => date.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(60)
  })

  test('sends only one request at a time', async () => {
    dates.seedMany(120)
    const list = await loaded()
    const release = dates.holdNext('list')

    const first = list.loadMore()
    const second = list.loadMore()
    expect(list.loadingMore.value).toBe(true)
    release()
    await Promise.all([first, second])

    expect(dates.requests.list).toHaveBeenCalledTimes(2)
    expect(list.loadingMore.value).toBe(false)
  })

  test('keeps the list and reports a failure', async () => {
    dates.seedMany(60)
    const list = await loaded()
    dates.failListing()

    await list.loadMore()

    expect(list.status.value).toBe('ready')
    expect(list.dates.value).toHaveLength(50)
    expect(list.moreError.value).toBe('errors.api.internal')
    expect(list.hasMore.value).toBe(true)

    await list.loadMore()

    expect(list.moreError.value).toBeUndefined()
    expect(list.dates.value).toHaveLength(60)
  })

  test('does not bring back a date that was deleted in the meantime', async () => {
    dates.seedMany(60)
    const list = await loaded()
    // The page that is on its way still contains "Date 10".
    const release = dates.holdNext('list')
    const more = list.loadMore()
    await vi.waitFor(() => expect(dates.requests.list).toHaveBeenCalledTimes(2))
    await list.remove(aDate(10))

    release()
    await more

    expect(titles(list)).not.toContain('Date 10')
    expect(list.dates.value).toHaveLength(59)
  })

  test('starts one earlier after a date was deleted', async () => {
    dates.seedMany(60)
    const list = await loaded()
    await list.remove(aDate(60))

    await list.loadMore()

    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '49' })
    expect(list.dates.value).toHaveLength(59)
  })
})

describe('adding a date', () => {
  test('sends a planned date and puts it on top', async () => {
    dates.seed([aDate(1)])
    const list = await loaded()

    await expect(list.create(movieNight)).resolves.toEqual({ ok: true })

    expect(dates.requests.create).toHaveBeenCalledWith({ title: 'Movie night', category: 'movie', status: 'planned' })
    expect(titles(list)).toEqual(['Movie night', 'Date 1'])
  })

  test('removes spaces around the title', async () => {
    const list = await loaded()

    await list.create({ ...movieNight, title: '  Movie night  ' })

    expect(dates.requests.create.mock.calls[0]![0].title).toBe('Movie night')
  })

  test('sends the meeting time with its zone', async () => {
    const list = await loaded()

    await list.create({ ...movieNight, meetingTime: '2027-01-15T19:00' })

    const sent = dates.requests.create.mock.calls[0]![0].meeting_at
    // The same moment as 19:00 on this device.
    expect(sent).toBe(new Date(2027, 0, 15, 19, 0).toISOString())
  })

  test('checks title and time before sending anything', async () => {
    const list = await loaded()

    await expect(list.create({ title: ' ', category: 'movie', meetingTime: 'soon' })).resolves.toEqual({
      ok: false,
      titleError: 'errors.form.dateTitleRequired',
      timeError: 'errors.form.dateTimeInvalid',
    })
    expect(dates.requests.create).not.toHaveBeenCalled()
  })

  test.each([
    [400, 'validation_failed', 'errors.api.validationFailed'],
    [500, 'internal', 'errors.api.internal'],
  ])('reports a rejected request (%i %s)', async (status, code, messageKey) => {
    const list = await loaded()
    dates.failOnce('create', status, code)

    await expect(list.create(movieNight)).resolves.toEqual({ ok: false, messageKey })

    expect(list.dates.value).toEqual([])
  })
})

describe('marking a date', () => {
  test.each([
    ['planned', 'done'],
    ['done', 'planned'],
  ] as const)('changes %s to %s', async (before, after) => {
    dates.seed([aDate(1, { status: before })])
    const list = await loaded()

    await expect(list.toggle(list.dates.value[0]!)).resolves.toEqual({ ok: true })

    expect(dates.requests.update).toHaveBeenCalledWith(dateId(1), { status: after })
    expect(list.dates.value[0]!.status).toBe(after)
  })

  test('changes nothing before the server has answered', async () => {
    dates.seed([aDate(1)])
    const list = await loaded()
    const release = dates.holdNext('update')

    const toggled = list.toggle(list.dates.value[0]!)

    expect(list.isPending(dateId(1))).toBe(true)
    expect(list.dates.value[0]!.status).toBe('planned')
    release()
    await toggled
    expect(list.isPending(dateId(1))).toBe(false)
  })

  test('sends only one request for a date at a time', async () => {
    dates.seed([aDate(1)])
    const list = await loaded()
    const date = list.dates.value[0]!

    await Promise.all([list.toggle(date), list.toggle(date)])

    expect(dates.requests.update).toHaveBeenCalledTimes(1)
  })

  test('keeps the old status and reports a failure', async () => {
    dates.seed([aDate(1)])
    const list = await loaded()
    dates.failOnce('update', 500, 'internal')

    await expect(list.toggle(list.dates.value[0]!)).resolves.toEqual({ ok: false, messageKey: 'errors.api.internal' })

    expect(list.dates.value[0]!.status).toBe('planned')
    expect(list.isPending(dateId(1))).toBe(false)
  })

  test('removes a date that the partner has deleted, and says so', async () => {
    dates.seed([aDate(1)])
    const list = await loaded()
    dates.drop(dateId(1))

    await expect(list.toggle(list.dates.value[0]!)).resolves.toEqual({ ok: false })

    expect(list.dates.value).toEqual([])
    expect(list.notice.value).toBe('dates.alreadyDeleted')
  })
})

describe('deleting a date', () => {
  test('removes it', async () => {
    dates.seed([aDate(1), aDate(2)])
    const list = await loaded()

    await expect(list.remove(aDate(2))).resolves.toEqual({ ok: true })

    expect(dates.requests.delete).toHaveBeenCalledWith(dateId(2))
    expect(titles(list)).toEqual(['Date 1'])
    expect(list.notice.value).toBeUndefined()
  })

  test('keeps it and reports a failure', async () => {
    dates.seed([aDate(1)])
    const list = await loaded()
    dates.failOnce('delete', 500, 'internal')

    await expect(list.remove(aDate(1))).resolves.toEqual({ ok: false, messageKey: 'errors.api.internal' })

    expect(titles(list)).toEqual(['Date 1'])
  })

  test('counts as done if the partner was faster', async () => {
    dates.seed([aDate(1)])
    const list = await loaded()
    dates.drop(dateId(1))

    await expect(list.remove(aDate(1))).resolves.toEqual({ ok: true })

    expect(list.dates.value).toEqual([])
    expect(list.notice.value).toBe('dates.alreadyDeleted')
  })

  test('forgets the message with the next action', async () => {
    dates.seed([aDate(1)])
    const list = await loaded()
    dates.drop(dateId(1))
    await list.remove(aDate(1))

    await list.create(movieNight)

    expect(list.notice.value).toBeUndefined()
  })
})

// Used when somebody comes back to the tab.
describe('refreshing', () => {
  test('reads the list again without leaving the screen', async () => {
    dates.seed([aDate(1)])
    const list = await loaded()
    dates.add(aDate(2))
    const release = dates.holdNext('list')

    const refreshing = list.refresh()

    expect(list.status.value).toBe('ready')
    expect(titles(list)).toEqual(['Date 1'])
    release()
    await refreshing
    expect(titles(list)).toEqual(['Date 2', 'Date 1'])
  })

  test('keeps as many pages as are on screen', async () => {
    dates.seedMany(120)
    const list = await loaded()
    await list.loadMore()
    dates.drop(dateId(90))
    dates.requests.list.mockClear()

    await list.refresh()

    expect(dates.requests.list.mock.calls).toEqual([[{ offset: '0' }], [{ offset: '50' }]])
    expect(list.dates.value).toHaveLength(100)
    expect(titles(list)).not.toContain('Date 90')
    expect(list.hasMore.value).toBe(true)
  })

  test('keeps the list when it fails', async () => {
    dates.seed([aDate(1)])
    const list = await loaded()
    dates.failListing()

    await list.refresh()

    expect(list.status.value).toBe('ready')
    expect(list.loadError.value).toBeUndefined()
    expect(titles(list)).toEqual(['Date 1'])
  })

  test('recovers from a first load that failed', async () => {
    dates.seed([aDate(1)])
    dates.failListing()
    const list = await loaded()

    await list.refresh()

    expect(list.status.value).toBe('ready')
    expect(list.loadError.value).toBeUndefined()
    expect(titles(list)).toEqual(['Date 1'])
  })

  test('notices that there is no space any more', async () => {
    dates.seed([aDate(1)])
    const list = await loaded()
    space.space = null

    await list.refresh()

    expect(list.status.value).toBe('noSpace')
    expect(list.dates.value).toEqual([])
  })

  test('notices that there is a space now', async () => {
    space.space = null
    const list = await loaded()
    space.space = spaceOf([member(ANN, 'Ann')], CODE)
    dates.seed([aDate(1)])

    await list.refresh()

    expect(list.status.value).toBe('ready')
    expect(titles(list)).toEqual(['Date 1'])
  })

  test('does nothing while the first load is running', async () => {
    const release = dates.holdNext('list')
    const list = useDates()
    const loading = list.load()
    await vi.waitFor(() => expect(dates.requests.list).toHaveBeenCalledTimes(1))

    await list.refresh()

    expect(dates.requests.list).toHaveBeenCalledTimes(1)
    release()
    await loading
  })

  test('does not undo a change made while it was running', async () => {
    const list = await loaded()
    // This answer is from before the new date.
    const release = dates.holdNext('list')
    const refreshing = list.refresh()
    await vi.waitFor(() => expect(dates.requests.list).toHaveBeenCalledTimes(2))
    await list.create(movieNight)

    release()
    await refreshing

    expect(titles(list)).toEqual(['Movie night'])
  })

  test('shows a new date once if the refresh already contains it', async () => {
    const list = await loaded()
    const release = dates.holdNext('create')
    const creating = list.create(movieNight)
    await vi.waitFor(() => expect(dates.requests.create).toHaveBeenCalled())
    await list.refresh()

    release()
    await creating

    expect(titles(list)).toEqual(['Movie night'])
  })
})

describe('filtering by category', () => {
  const mixed = () => [
    aDate(1, { category: 'walk' }),
    aDate(2, { category: 'movie' }),
    aDate(3, { category: 'walk' }),
  ]

  test('asks the API for the category', async () => {
    dates.seed(mixed())
    const list = await loaded()

    await list.filterBy('walk')

    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '0', category: 'walk' })
    expect(titles(list)).toEqual(['Date 3', 'Date 1'])
    expect(list.category.value).toBe('walk')
  })

  test('leaves the category out to show everything again', async () => {
    dates.seed(mixed())
    const list = await loaded()
    await list.filterBy('walk')

    await list.filterBy(undefined)

    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '0' })
    expect(list.dates.value).toHaveLength(3)
  })

  test('stays on screen while the answer is on the way', async () => {
    dates.seed(mixed())
    const list = await loaded()
    const release = dates.holdNext('list')

    const filtering = list.filterBy('walk')

    expect(list.status.value).toBe('ready')
    expect(list.filtering.value).toBe(true)
    release()
    await filtering
    expect(list.filtering.value).toBe(false)
  })

  test('counts only the newest choice', async () => {
    dates.seed(mixed())
    const list = await loaded()
    const release = dates.holdNext('list')
    const slow = list.filterBy('walk')
    await vi.waitFor(() => expect(dates.requests.list).toHaveBeenCalledTimes(2))
    await list.filterBy('movie')

    release()
    await slow

    expect(titles(list)).toEqual(['Date 2'])
    expect(list.filtering.value).toBe(false)
  })

  test('loads more within the category', async () => {
    dates.seedMany(60)
    const list = await loaded()
    await list.filterBy('movie')

    await list.loadMore()

    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '50', category: 'movie' })
    expect(list.dates.value).toHaveLength(60)
  })

  test('does not load more while a new choice is on the way', async () => {
    dates.seedMany(60)
    const list = await loaded()
    const release = dates.holdNext('list')
    const filtering = list.filterBy('movie')

    await list.loadMore()

    release()
    await filtering
    expect(dates.requests.list).toHaveBeenCalledTimes(2)
  })

  test('ignores a next page of the previous choice', async () => {
    dates.seed([...Array.from({ length: 60 }, (_unused, index) => aDate(index + 1)), aDate(61, { category: 'walk' })])
    const list = await loaded()
    const release = dates.holdNext('list')
    const more = list.loadMore()
    await vi.waitFor(() => expect(dates.requests.list).toHaveBeenCalledTimes(2))
    await list.filterBy('walk')

    release()
    await more

    expect(titles(list)).toEqual(['Date 61'])
  })

  test('keeps the category when refreshing', async () => {
    dates.seed(mixed())
    const list = await loaded()
    await list.filterBy('walk')

    await list.refresh()

    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '0', category: 'walk' })
    expect(titles(list)).toEqual(['Date 3', 'Date 1'])
  })

  test('drops the previous list and reports a failure', async () => {
    dates.seed(mixed())
    const list = await loaded()
    dates.failListing()

    await list.filterBy('walk')

    expect(list.status.value).toBe('ready')
    expect(list.dates.value).toEqual([])
    expect(list.hasMore.value).toBe(false)
    expect(list.filterError.value).toBe('errors.api.internal')

    await list.filterBy('walk')

    expect(list.filterError.value).toBeUndefined()
    expect(list.dates.value).toHaveLength(2)
  })

  test('adds a new date that fits the category', async () => {
    const list = await loaded()
    await list.filterBy('movie')

    await expect(list.create(movieNight)).resolves.toEqual({ ok: true })

    expect(titles(list)).toEqual(['Movie night'])
  })

  test('says when the filter hides the new date', async () => {
    const list = await loaded()
    await list.filterBy('walk')

    await expect(list.create(movieNight)).resolves.toEqual({ ok: true, hidden: true })

    expect(list.dates.value).toEqual([])
  })
})

// The table view (F5) searches and filters by status, and needs every matching date:
// the API does not say how many there are, and it cannot sort "next first".
describe('as a table', () => {
  // A new one for each test: lists of earlier tests would follow a shared one.
  let table = ref(true)

  beforeEach(() => {
    table = ref(true)
  })

  async function loadedTable() {
    const list = useDates({ table })
    await list.load()
    return list
  }

  const mixed = () => [
    aDate(1, { title: 'Picknick', category: 'walk' }),
    aDate(2, { title: 'Kinoabend', status: 'done' }),
    aDate(3, { title: 'Kino unter Sternen' }),
  ]

  test('loads every page', async () => {
    dates.seedMany(120)

    const list = await loadedTable()

    expect(list.dates.value).toHaveLength(120)
    expect(list.hasMore.value).toBe(false)
    expect(dates.requests.list.mock.calls.map(([query]) => query.offset)).toEqual(['0', '50', '100'])
  })

  test('filters by status through the API', async () => {
    dates.seed(mixed())
    const list = await loadedTable()

    await list.filterByStatus('done')

    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '0', status: 'done' })
    expect(titles(list)).toEqual(['Kinoabend'])
  })

  test('searches through the API, together with category and status', async () => {
    dates.seed(mixed())
    const list = await loadedTable()

    await list.filterBy('movie')
    await list.filterByStatus('planned')
    await list.searchFor('kino')

    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '0', category: 'movie', status: 'planned', q: 'kino' })
    expect(titles(list)).toEqual(['Kino unter Sternen'])
    expect(list.filtersActive.value).toBe(true)
  })

  test('does not ask again for the same search', async () => {
    const list = await loadedTable()
    await list.searchFor('kino')
    dates.requests.list.mockClear()

    await list.searchFor('kino')

    expect(dates.requests.list).not.toHaveBeenCalled()
  })

  test('resets all filters with one request', async () => {
    dates.seed(mixed())
    const list = await loadedTable()
    await list.filterBy('walk')
    await list.filterByStatus('done')
    await list.searchFor('zoo')
    dates.requests.list.mockClear()

    await list.resetFilters()

    expect(dates.requests.list.mock.calls).toEqual([[{ offset: '0' }]])
    expect(list.dates.value).toHaveLength(3)
    expect(list.filtersActive.value).toBe(false)
    expect([list.category.value, list.statusFilter.value, list.search.value]).toEqual([undefined, undefined, ''])
  })

  test('takes a date out that no longer fits after marking it, and says so', async () => {
    dates.seed([aDate(1)])
    const list = await loadedTable()
    await list.filterByStatus('planned')

    await expect(list.toggle(list.dates.value[0]!)).resolves.toEqual({ ok: true })

    expect(list.dates.value).toEqual([])
    expect(list.notice.value).toBe('dates.hiddenByFilter')
  })

  test('says when the search hides a new date', async () => {
    const list = await loadedTable()
    await list.searchFor('zoo')

    await expect(list.create(movieNight)).resolves.toEqual({ ok: true, hidden: true })

    expect(list.dates.value).toEqual([])
  })

  test('refreshes every page with the same filters', async () => {
    dates.seedMany(60)
    const list = await loadedTable()
    await list.searchFor('date')
    dates.add(aDate(61))
    dates.requests.list.mockClear()

    await list.refresh()

    expect(dates.requests.list.mock.calls).toEqual([[{ offset: '0', q: 'date' }], [{ offset: '50', q: 'date' }]])
    expect(list.dates.value).toHaveLength(61)
  })

  // Phones show cards, which have neither a search nor a status filter.
  test('keeps only the category on a narrow screen and brings the rest back on a wide one', async () => {
    dates.seed(mixed())
    const list = await loadedTable()
    await list.filterByStatus('done')
    await list.searchFor('kino')

    table.value = false
    await vi.waitFor(() => expect(list.dates.value).toHaveLength(3))
    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '0' })
    expect(list.filtersActive.value).toBe(false)

    table.value = true
    await vi.waitFor(() => expect(titles(list)).toEqual(['Kinoabend']))
    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '0', status: 'done', q: 'kino' })
  })

  test('loads the rest when a phone view gets wide', async () => {
    dates.seedMany(60)
    table.value = false
    const list = await loadedTable()
    expect(list.dates.value).toHaveLength(50)

    table.value = true

    await vi.waitFor(() => expect(list.dates.value).toHaveLength(60))
  })

  test('still finishes loading when the screen changes meanwhile', async () => {
    dates.seedMany(60)
    table.value = false
    const release = dates.holdNext('list')
    const list = useDates({ table })
    const loading = list.load()
    await vi.waitFor(() => expect(dates.requests.list).toHaveBeenCalledTimes(1))

    table.value = true
    release()
    await loading

    await vi.waitFor(() => expect(list.status.value).toBe('ready'))
    await vi.waitFor(() => expect(list.dates.value).toHaveLength(60))
  })
})

describe('without a connection to the API', () => {
  test('reports a response without an error code with a general message', async () => {
    const list = await loaded()
    // For example a failure of the hosting platform, which sends no code.
    dates.failOnce('create', 502, 'something_else')

    await expect(list.create(movieNight)).resolves.toEqual({ ok: false, messageKey: 'errors.unexpected' })
  })
})
