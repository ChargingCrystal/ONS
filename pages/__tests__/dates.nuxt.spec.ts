import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises, type DOMWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { formatMeetingTime } from '../../composables/dateRules'
import { createFakeAuth } from '../../composables/__tests__/fake-auth'
import { aDate, dateId, fakeDatesApi } from '../../composables/__tests__/fake-dates-api'
import { ANN, CODE, fakeSpaceApi, member, spaceOf } from '../../composables/__tests__/fake-space-api'
import { button, description, field } from '../../composables/__tests__/form-helpers'
import { fakeScreen } from '../../composables/__tests__/fake-screen'
import { resetSpace } from '../../composables/__tests__/reset-space'
import { useLiveStore } from '../../stores/live'
import DatesPage from '../dates.vue'

const supabase = vi.hoisted(() => ({ auth: undefined as unknown }))
mockNuxtImport('useSupabaseAuth', () => () => supabase.auth)

// The pages are attached to the document so that focus works.
enableAutoUnmount(afterEach)

let dates: ReturnType<typeof fakeDatesApi>
let space: ReturnType<typeof fakeSpaceApi>

let screen: ReturnType<typeof fakeScreen>

beforeEach(async () => {
  // Most tests look at the cards of a phone; the table has its own tests below.
  screen = fakeScreen('phone')
  supabase.auth = createFakeAuth({ signedInAs: 'ann@example.org' }).auth
  resetSpace()
  space = fakeSpaceApi()
  space.space = spaceOf([member(ANN, 'Ann')], CODE)
  dates = fakeDatesApi()
  await useNuxtApp().$i18n.setLocale('de')
  await useRouter().push('/')
})

afterEach(() => {
  dates.remove()
  space.remove()
  vi.restoreAllMocks()
})

type Page = Awaited<ReturnType<typeof mountSuspended>>

async function open() {
  return await mountSuspended(DatesPage, { route: '/dates', attachTo: document.body })
}

// Waits until the page shows the text, because answers arrive a moment later.
function shows(page: Page, text: string) {
  return vi.waitFor(() => expect(page.text()).toContain(text))
}

async function openWith(text: string) {
  const page = await open()
  await shows(page, text)
  return page
}

const EMPTY = 'Noch keine Dates.'

const titles = (page: Page) => page.findAll('li h3').map(heading => heading.text())

// The card of one date, found by its title.
function card(page: Page, title: string) {
  const found = page.findAll('li').find(item => item.find('h3').exists() && item.get('h3').text() === title)
  if (!found) {
    throw new Error(`There is no date "${title}"`)
  }
  return found
}

function buttonIn(area: Omit<DOMWrapper<Element>, 'exists'>, text: string) {
  const found = area.findAll('button').find(candidate => candidate.text() === text)
  if (!found) {
    throw new Error(`There is no button "${text}"`)
  }
  return found
}

const hasButton = (page: Page, text: string) => page.findAll('button').some(candidate => candidate.text() === text)
const alerts = (page: Page) => page.findAll('[role="alert"]').map(alert => alert.text())
const listHeading = (page: Page) => page.findAll('h2').find(heading => heading.text() === 'Eure Dates')!

describe('loading', () => {
  test('says that it is loading', async () => {
    const release = dates.holdNext('list')
    const page = await open()

    expect(page.get('h1').text()).toBe('Dates')
    expect(page.get('[role="status"]').text()).toBe('Eure Dates werden geladen …')
    release()
    await shows(page, EMPTY)
    expect(page.text()).not.toContain('werden geladen')
  })

  test('offers to try again when loading fails', async () => {
    dates.failListing()
    const page = await openWith('Der Server hat gerade ein Problem')

    expect(alerts(page)).toEqual(['Der Server hat gerade ein Problem. Bitte versuche es später erneut.'])
    expect(page.text()).not.toContain(EMPTY)
    const retry = button(page, 'Erneut versuchen')
    ;(retry.element as HTMLElement).focus()
    await retry.trigger('click')

    await shows(page, EMPTY)
    // The button is gone, so the focus moves to the heading instead of getting lost.
    await vi.waitFor(() => expect(document.activeElement).toBe(page.get('h1').element))
  })
})

describe('without a space', () => {
  test('points to the space page and offers no form', async () => {
    space.space = null
    const page = await openWith('Erstelle zuerst einen Bereich')

    const link = page.findAll('a').find(candidate => candidate.text() === 'Zum Bereich')
    expect(link?.attributes('href')).toBe('/space')
    expect(page.find('form').exists()).toBe(false)
    expect(page.text()).not.toContain(EMPTY)
  })

  test('shows the hint when adding is refused for this reason', async () => {
    const page = await openWith(EMPTY)
    dates.failOnce('create', 403, 'no_space')
    await field(page, 'Titel').setValue('Movie night')

    await page.get('form').trigger('submit')

    await shows(page, 'Erstelle zuerst einen Bereich')
    expect(page.find('form').exists()).toBe(false)
  })
})

describe('the list', () => {
  test('says that there is nothing yet', async () => {
    const page = await openWith(EMPTY)

    expect(page.find('form').exists()).toBe(true)
    expect(hasButton(page, 'Mehr laden')).toBe(false)
  })

  test('shows each date with category, status and meeting time', async () => {
    const meeting_at = '2027-01-15T18:00:00+00:00'
    dates.seed([
      aDate(1, { title: 'Picknick', category: 'walk', status: 'done' }),
      aDate(2, { title: 'Kinoabend', category: 'movie', meeting_at }),
    ])
    const page = await openWith('Kinoabend')

    expect(titles(page)).toEqual(['Kinoabend', 'Picknick'])
    const cinema = card(page, 'Kinoabend')
    expect(cinema.text()).toContain('Film')
    expect(cinema.text()).toContain('Geplant')
    expect(cinema.get('time').attributes('datetime')).toBe(meeting_at)
    expect(cinema.get('time').text()).toBe(formatMeetingTime(meeting_at, 'de-DE'))
    const picnic = card(page, 'Picknick')
    expect(picnic.text()).toContain('Spaziergang')
    expect(picnic.text()).toContain('Erledigt')
    expect(picnic.text()).toContain('Noch kein Termin')
    expect(page.text()).not.toContain(EMPTY)
  })

  test('follows the chosen language', async () => {
    const meeting_at = '2027-01-15T18:00:00+00:00'
    dates.seed([aDate(1, { title: 'Kinoabend', category: 'video_call', meeting_at })])
    const page = await openWith('Videoanruf')

    await useNuxtApp().$i18n.setLocale('en')
    await flushPromises()

    expect(card(page, 'Kinoabend').text()).toContain('Video call')
    expect(card(page, 'Kinoabend').text()).toContain('Planned')
    expect(card(page, 'Kinoabend').get('time').text()).toBe(formatMeetingTime(meeting_at, 'en-GB'))
  })
})

describe('adding a date', () => {
  test('offers every category with a translated name', async () => {
    const page = await openWith(EMPTY)

    const options = field(page, 'Kategorie').findAll('option')

    expect(options.map(option => option.attributes('value')))
      .toEqual(['dinner', 'movie', 'walk', 'trip', 'video_call', 'game', 'other'])
    expect(options.map(option => option.text()))
      .toEqual(['Essen', 'Film', 'Spaziergang', 'Ausflug', 'Videoanruf', 'Spiel', 'Sonstiges'])
    expect((field(page, 'Kategorie').element as HTMLSelectElement).value).toBe('other')
  })

  test('puts the new date on top and empties the form', async () => {
    dates.seed([aDate(1, { title: 'Picknick' })])
    const page = await openWith('Picknick')
    await field(page, 'Titel').setValue('Kinoabend')
    await field(page, 'Kategorie').setValue('movie')
    await field(page, 'Termin (optional)').setValue('2027-01-15T19:00')

    await page.get('form').trigger('submit')

    await shows(page, 'Date hinzugefügt.')
    expect(titles(page)).toEqual(['Kinoabend', 'Picknick'])
    expect(dates.requests.create).toHaveBeenCalledWith({
      title: 'Kinoabend',
      category: 'movie',
      status: 'planned',
      meeting_at: new Date(2027, 0, 15, 19, 0).toISOString(),
    })
    expect((field(page, 'Titel').element as HTMLInputElement).value).toBe('')
    expect((field(page, 'Termin (optional)').element as HTMLInputElement).value).toBe('')
  })

  test('explains how the meeting time is meant', async () => {
    const page = await openWith(EMPTY)

    expect(field(page, 'Termin (optional)').attributes('type')).toBe('datetime-local')
    expect(description(page, 'Termin (optional)')).toContain('Zeitzone')
  })

  test('asks for a title and focuses the field', async () => {
    const page = await openWith(EMPTY)

    await page.get('form').trigger('submit')
    await flushPromises()

    expect(description(page, 'Titel')).toContain('Bitte gib einen Titel ein.')
    expect(field(page, 'Titel').attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(field(page, 'Titel').element)
    expect(dates.requests.create).not.toHaveBeenCalled()
  })

  test('names the limit of a title that is too long', async () => {
    const page = await openWith(EMPTY)
    await field(page, 'Titel').setValue('a'.repeat(161))

    await page.get('form').trigger('submit')
    await flushPromises()

    expect(description(page, 'Titel')).toContain('höchstens 160 Zeichen')
  })

  // A half-filled date and time input has an empty value, which would drop the time unnoticed.
  test('does not drop a half-filled meeting time', async () => {
    const page = await openWith(EMPTY)
    await field(page, 'Titel').setValue('Kinoabend')
    const time = field(page, 'Termin (optional)').element
    Object.defineProperty(time, 'validity', { configurable: true, value: { badInput: true } })

    await page.get('form').trigger('submit')
    await flushPromises()

    expect(description(page, 'Termin (optional)')).toContain('vollständig')
    expect(document.activeElement).toBe(time)
    expect(dates.requests.create).not.toHaveBeenCalled()
  })

  test('shows a failure at the form and keeps what was typed', async () => {
    const page = await openWith(EMPTY)
    dates.failOnce('create', 500, 'internal')
    await field(page, 'Titel').setValue('Kinoabend')

    await page.get('form').trigger('submit')

    await vi.waitFor(() => expect(page.get('form').find('[role="alert"]').exists()).toBe(true))
    expect(page.get('form').get('[role="alert"]').text()).toContain('Der Server hat gerade ein Problem')
    expect((field(page, 'Titel').element as HTMLInputElement).value).toBe('Kinoabend')
    expect(page.text()).not.toContain('Date hinzugefügt.')
  })

  test('sends the form only once while waiting', async () => {
    const page = await openWith(EMPTY)
    const release = dates.holdNext('create')
    await field(page, 'Titel').setValue('Kinoabend')

    await page.get('form').trigger('submit')
    await page.get('form').trigger('submit')

    expect(button(page, 'Date hinzufügen').attributes('aria-disabled')).toBe('true')
    release()
    await shows(page, 'Date hinzugefügt.')
    expect(dates.requests.create).toHaveBeenCalledTimes(1)
  })
})

describe('marking a date', () => {
  test('marks it as done and as planned again', async () => {
    dates.seed([aDate(1, { title: 'Picknick' })])
    const page = await openWith('Picknick')

    await buttonIn(card(page, 'Picknick'), 'Als erledigt markieren').trigger('click')

    await shows(page, 'Erledigt')
    expect(dates.requests.update).toHaveBeenLastCalledWith(dateId(1), { status: 'done' })

    await buttonIn(card(page, 'Picknick'), 'Wieder als geplant markieren').trigger('click')

    await shows(page, 'Geplant')
    expect(dates.requests.update).toHaveBeenLastCalledWith(dateId(1), { status: 'planned' })
  })

  test('tells screen readers which date a button belongs to', async () => {
    dates.seed([aDate(1, { title: 'Picknick' })])
    const page = await openWith('Picknick')

    for (const label of ['Als erledigt markieren', 'Löschen']) {
      const id = buttonIn(card(page, 'Picknick'), label).attributes('aria-describedby')
      expect(page.get(`[id="${id}"]`).text()).toBe('Picknick')
    }
  })

  test('shows a failure on the card', async () => {
    dates.seed([aDate(1, { title: 'Picknick' })])
    const page = await openWith('Picknick')
    dates.failOnce('update', 500, 'internal')

    await buttonIn(card(page, 'Picknick'), 'Als erledigt markieren').trigger('click')

    await vi.waitFor(() => expect(card(page, 'Picknick').find('[role="alert"]').exists()).toBe(true))
    expect(card(page, 'Picknick').text()).toContain('Der Server hat gerade ein Problem')
    expect(card(page, 'Picknick').text()).toContain('Geplant')
  })

  test('removes a date that is already gone, says so and keeps the focus', async () => {
    dates.seed([aDate(1, { title: 'Picknick' })])
    const page = await openWith('Picknick')
    dates.drop(dateId(1))
    const toggle = buttonIn(card(page, 'Picknick'), 'Als erledigt markieren')
    ;(toggle.element as HTMLElement).focus()

    await toggle.trigger('click')

    await shows(page, 'Dieses Date wurde schon gelöscht.')
    expect(titles(page)).toEqual([])
    await vi.waitFor(() => expect(document.activeElement).toBe(listHeading(page).element))
  })
})

describe('deleting a date', () => {
  const dialog = (page: Page) => page.get('dialog')

  async function askToDelete(page: Page, title: string) {
    await buttonIn(card(page, title), 'Löschen').trigger('click')
    await vi.waitFor(() => expect((dialog(page).element as HTMLDialogElement).open).toBe(true))
  }

  async function openPicnic() {
    dates.seed([aDate(1, { title: 'Picknick' })])
    return await openWith('Picknick')
  }

  test('asks first and names the date', async () => {
    const page = await openPicnic()

    await askToDelete(page, 'Picknick')

    expect(dialog(page).text()).toContain('„Picknick“ wird für euch beide gelöscht.')
    // The harmless choice gets the focus.
    expect(buttonIn(dialog(page), 'Abbrechen').attributes('autofocus')).toBeDefined()
    expect(dates.requests.delete).not.toHaveBeenCalled()
  })

  test('keeps the date after "cancel" and returns the focus', async () => {
    const page = await openPicnic()
    await askToDelete(page, 'Picknick')

    await buttonIn(dialog(page), 'Abbrechen').trigger('click')

    await vi.waitFor(() => expect(page.find('dialog').exists()).toBe(false))
    expect(titles(page)).toEqual(['Picknick'])
    expect(document.activeElement).toBe(buttonIn(card(page, 'Picknick'), 'Löschen').element)
    expect(dates.requests.delete).not.toHaveBeenCalled()
  })

  test('deletes after the confirmation and moves the focus to the list', async () => {
    const page = await openPicnic()
    await askToDelete(page, 'Picknick')

    await buttonIn(dialog(page), 'Ja, löschen').trigger('click')

    await shows(page, EMPTY)
    expect(dates.requests.delete).toHaveBeenCalledWith(dateId(1))
    expect(page.find('dialog').exists()).toBe(false)
    await vi.waitFor(() => expect(document.activeElement).toBe(listHeading(page).element))
  })

  test('stays open and says so when deleting fails', async () => {
    const page = await openPicnic()
    dates.failOnce('delete', 500, 'internal')
    await askToDelete(page, 'Picknick')

    await buttonIn(dialog(page), 'Ja, löschen').trigger('click')

    await vi.waitFor(() => expect(dialog(page).find('[role="alert"]').exists()).toBe(true))
    expect(dialog(page).text()).toContain('Der Server hat gerade ein Problem')
    expect((dialog(page).element as HTMLDialogElement).open).toBe(true)
    expect(titles(page)).toEqual(['Picknick'])
  })

  test('offers the next page instead of the empty state when more dates exist', async () => {
    dates.seedMany(51)
    const page = await openWith('Mehr laden')

    for (const title of titles(page)) {
      await askToDelete(page, title)
      await buttonIn(dialog(page), 'Ja, löschen').trigger('click')
      await vi.waitFor(() => expect(titles(page)).not.toContain(title))
    }

    expect(page.text()).not.toContain(EMPTY)
    await button(page, 'Mehr laden').trigger('click')
    await shows(page, 'Date 1')
  })
})

describe('filtering by category', () => {
  const FILTER = 'Nach Kategorie filtern'

  async function openMixed() {
    dates.seed([
      aDate(1, { title: 'Picknick', category: 'walk' }),
      aDate(2, { title: 'Kinoabend', category: 'movie' }),
    ])
    return await openWith('Kinoabend')
  }

  test('offers all categories and each single one', async () => {
    const page = await openMixed()

    const options = field(page, FILTER).findAll('option')

    expect(options.map(option => option.text()))
      .toEqual(['Alle Kategorien', 'Essen', 'Film', 'Spaziergang', 'Ausflug', 'Videoanruf', 'Spiel', 'Sonstiges'])
    expect((field(page, FILTER).element as HTMLSelectElement).value).toBe('')
  })

  test('shows one category and then all of them again', async () => {
    const page = await openMixed()
    const filter = field(page, FILTER)
    ;(filter.element as HTMLSelectElement).focus()

    await filter.setValue('walk')

    await vi.waitFor(() => expect(titles(page)).toEqual(['Picknick']))
    // The person stays at the filter.
    expect(document.activeElement).toBe(filter.element)

    await filter.setValue('')

    await vi.waitFor(() => expect(titles(page)).toEqual(['Kinoabend', 'Picknick']))
    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '0' })
  })

  test('says that a category is empty', async () => {
    const page = await openMixed()

    await field(page, FILTER).setValue('game')

    await shows(page, 'In dieser Kategorie gibt es noch keine Dates.')
    expect(page.text()).not.toContain(EMPTY)
  })

  test('says when the filter hides a new date', async () => {
    const page = await openMixed()
    await field(page, FILTER).setValue('walk')
    await vi.waitFor(() => expect(titles(page)).toEqual(['Picknick']))
    await field(page, 'Titel').setValue('Spieleabend')

    await page.get('form').trigger('submit')

    await shows(page, 'Date hinzugefügt. Der Filter blendet es aus.')
    expect(titles(page)).toEqual(['Picknick'])
  })

  test('offers to try again when it fails', async () => {
    const page = await openMixed()
    dates.failListing()

    await field(page, FILTER).setValue('walk')
    await shows(page, 'Der Server hat gerade ein Problem')
    expect(titles(page)).toEqual([])
    expect(page.text()).not.toContain('In dieser Kategorie')
    await button(page, 'Erneut versuchen').trigger('click')

    await vi.waitFor(() => expect(titles(page)).toEqual(['Picknick']))
  })
})

describe('coming back to the page', () => {
  async function comeBack() {
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
  }

  const blur = () => (document.activeElement as HTMLElement | null)?.blur()

  test('shows what the partner has changed', async () => {
    const page = await openWith(EMPTY)
    dates.add(aDate(1, { title: 'Picknick' }))

    await comeBack()

    await shows(page, 'Picknick')
  })

  test('keeps what is being typed', async () => {
    const page = await openWith(EMPTY)
    await field(page, 'Titel').setValue('Kinoabend')
    dates.add(aDate(1, { title: 'Picknick' }))

    await comeBack()

    await shows(page, 'Picknick')
    expect((field(page, 'Titel').element as HTMLInputElement).value).toBe('Kinoabend')
  })

  test('moves the focus to the list when the focused card has gone', async () => {
    dates.seed([aDate(1, { title: 'Picknick' })])
    const page = await openWith('Picknick')
    ;(buttonIn(card(page, 'Picknick'), 'Löschen').element as HTMLElement).focus()
    // One date goes and another one comes: the number stays the same.
    dates.seed([aDate(2, { title: 'Kinoabend' })])

    await comeBack()

    await shows(page, 'Kinoabend')
    await vi.waitFor(() => expect(document.activeElement).toBe(listHeading(page).element))
  })

  // Otherwise the page would jump to the heading for somebody who is just scrolling.
  test('leaves the focus alone when nothing had it', async () => {
    dates.seed([aDate(1, { title: 'Picknick' })])
    const page = await openWith('Picknick')
    blur()
    dates.seed([aDate(2, { title: 'Kinoabend' })])

    await comeBack()
    await shows(page, 'Kinoabend')
    await flushPromises()

    expect(document.activeElement).toBe(document.body)
  })
})

describe('loading more', () => {
  test('appends the next page and then hides the button', async () => {
    dates.seedMany(51)
    const page = await openWith('Mehr laden')
    expect(titles(page)).toHaveLength(50)

    await button(page, 'Mehr laden').trigger('click')

    await vi.waitFor(() => expect(titles(page)).toHaveLength(51))
    expect(hasButton(page, 'Mehr laden')).toBe(false)
  })

  test('says so when it fails', async () => {
    dates.seedMany(51)
    const page = await openWith('Mehr laden')
    dates.failListing()

    await button(page, 'Mehr laden').trigger('click')

    await shows(page, 'Der Server hat gerade ein Problem')
    expect(titles(page)).toHaveLength(50)
    expect(hasButton(page, 'Mehr laden')).toBe(true)
  })
})

describe('live updates', () => {
  test('show a date that the partner added, without a reload', async () => {
    dates.seed([aDate(1, { title: 'Kino' })])
    const page = await openWith('Kino')

    dates.add(aDate(2, { title: 'Picknick' }))
    await useLiveStore().dispatch('dates.changed')

    await shows(page, 'Picknick')
    expect(titles(page)).toContain('Kino')
  })

  test('are not listened to after the page was left', async () => {
    dates.seed([aDate(1, { title: 'Kino' })])
    const page = await openWith('Kino')
    page.unmount()
    dates.requests.list.mockClear()

    await useLiveStore().dispatch('dates.changed')

    expect(dates.requests.list).not.toHaveBeenCalled()
  })

  test('leave the other signals alone', async () => {
    dates.seed([aDate(1, { title: 'Kino' })])
    await openWith('Kino')
    dates.requests.list.mockClear()

    await useLiveStore().dispatch('photos.changed')

    expect(dates.requests.list).not.toHaveBeenCalled()
  })
})

// From tablet width the dates are a table (F4, F5).
describe('the table view', () => {
  const SEARCH = 'Titel suchen'
  const STATUS = 'Nach Status filtern'
  const CATEGORY = 'Nach Kategorie filtern'
  const NO_HITS = 'Keine Treffer.'

  beforeEach(() => screen.resize('tablet'))

  const rows = (page: Page) => page.findAll('tbody tr')
  const rowTitles = (page: Page) => page.findAll('tbody th').map(cell => cell.text())

  function row(page: Page, title: string) {
    const found = rows(page).find(candidate => candidate.get('th').text() === title)
    if (!found) {
      throw new Error(`There is no row "${title}"`)
    }
    return found
  }

  // The column heading that carries this name. The arrow is not part of the name.
  function heading(page: Page, name: string) {
    const found = page.findAll('thead th').find(cell => cell.text().replace(/[▲▼↕]/g, '').trim() === name)
    if (!found) {
      throw new Error(`There is no column "${name}"`)
    }
    return found
  }

  const sortStates = (page: Page) => page.findAll('thead th').map(cell => cell.attributes('aria-sort'))

  // Past and future far enough away that the clock of the test run does not matter.
  const mixed = () => [
    aDate(1, { title: 'Picknick', category: 'walk', status: 'done', meeting_at: '2020-05-01T10:00:00+00:00' }),
    aDate(2, { title: 'Kinoabend', category: 'movie', meeting_at: '2099-03-01T18:00:00+00:00' }),
    aDate(3, { title: 'Zoo', category: 'trip' }),
    aDate(4, { title: 'Abendessen', category: 'dinner', meeting_at: '2099-01-01T18:00:00+00:00' }),
  ]

  async function openTable(seed = mixed()) {
    dates.seed(seed)
    const page = await open()
    await vi.waitFor(() => expect(rows(page)).toHaveLength(seed.length))
    return page
  }

  const showsRows = (page: Page, expected: string[]) => vi.waitFor(() => expect(rowTitles(page)).toEqual(expected))

  test('replaces the cards with a real table', async () => {
    const page = await openTable()

    expect(page.get('table caption').text()).toBe('Eure Dates')
    expect(page.findAll('thead th').map(cell => cell.attributes('scope'))).toEqual(['col', 'col', 'col', 'col', 'col'])
    expect(page.findAll('thead th').map(cell => cell.text().replace(/[▲▼↕]/g, '').trim()))
      .toEqual(['Titel', 'Kategorie', 'Termin', 'Status', 'Aktionen'])
    expect(page.findAll('tbody th').every(cell => cell.attributes('scope') === 'row')).toBe(true)
    expect(page.findAll('article')).toEqual([])
  })

  test('shows category, meeting time and status of each date', async () => {
    const page = await openTable()

    const cinema = row(page, 'Kinoabend')
    expect(cinema.text()).toContain('Film')
    expect(cinema.text()).toContain('Geplant')
    expect(cinema.get('time').attributes('datetime')).toBe('2099-03-01T18:00:00+00:00')
    expect(cinema.get('time').text()).toBe(formatMeetingTime('2099-03-01T18:00:00+00:00', 'de-DE'))
    expect(row(page, 'Zoo').text()).toContain('Noch kein Termin')
    expect(row(page, 'Picknick').text()).toContain('Erledigt')
  })

  test('turns into cards on a narrow screen and back', async () => {
    const page = await openTable()

    screen.resize('phone')
    await vi.waitFor(() => expect(titles(page)).toHaveLength(4))
    expect(page.find('table').exists()).toBe(false)
    expect(page.text()).not.toContain(SEARCH)
    expect(page.text()).not.toContain(STATUS)

    screen.resize('tablet')
    await vi.waitFor(() => expect(rows(page)).toHaveLength(4))
    expect(page.findAll('article')).toEqual([])
  })

  test('starts with the next meeting first', async () => {
    const page = await openTable()

    expect(rowTitles(page)).toEqual(['Abendessen', 'Kinoabend', 'Picknick', 'Zoo'])
    expect(sortStates(page)).toEqual([undefined, undefined, 'ascending', undefined, undefined])
    expect(heading(page, 'Termin').text()).toContain('▲')
  })

  test('sorts by a column and turns around with the second click', async () => {
    const page = await openTable()

    await heading(page, 'Titel').get('button').trigger('click')

    expect(rowTitles(page)).toEqual(['Abendessen', 'Kinoabend', 'Picknick', 'Zoo'])
    expect(sortStates(page)).toEqual(['ascending', undefined, undefined, undefined, undefined])
    expect(heading(page, 'Titel').text()).toContain('▲')
    expect(heading(page, 'Termin').text()).not.toContain('▲')

    await heading(page, 'Titel').get('button').trigger('click')

    expect(rowTitles(page)).toEqual(['Zoo', 'Picknick', 'Kinoabend', 'Abendessen'])
    expect(sortStates(page)[0]).toBe('descending')
    expect(heading(page, 'Titel').text()).toContain('▼')
  })

  test('has a button in every sortable heading, so the keyboard reaches it', async () => {
    const page = await openTable()

    for (const name of ['Titel', 'Kategorie', 'Termin', 'Status']) {
      expect(heading(page, name).get('button').attributes('type')).toBe('button')
    }
    expect(heading(page, 'Aktionen').find('button').exists()).toBe(false)
  })

  test('loads every date, so there is no "load more" button', async () => {
    dates.seedMany(60)
    const page = await open()

    await vi.waitFor(() => expect(rows(page)).toHaveLength(60))

    expect(hasButton(page, 'Mehr laden')).toBe(false)
    expect(page.text()).toContain('60 Treffer')
  })

  test('filters by status', async () => {
    const page = await openTable()

    expect(field(page, STATUS).findAll('option').map(option => option.text()))
      .toEqual(['Alle', 'Geplant', 'Erledigt'])
    await field(page, STATUS).setValue('done')

    await showsRows(page, ['Picknick'])
    expect(page.text()).toContain('1 Treffer')
  })

  test('searches a moment after the typing stops', async () => {
    const page = await openTable()
    dates.requests.list.mockClear()

    await field(page, SEARCH).setValue('a')
    await field(page, SEARCH).setValue('abend')
    expect(dates.requests.list).not.toHaveBeenCalled()

    await showsRows(page, ['Abendessen', 'Kinoabend'])
    expect(dates.requests.list.mock.calls).toEqual([[{ offset: '0', q: 'abend' }]])
    expect(page.text()).toContain('2 Treffer')
  })

  test('uses search and both filters together', async () => {
    const page = await openTable()

    await field(page, SEARCH).setValue('abend')
    await showsRows(page, ['Abendessen', 'Kinoabend'])
    await field(page, CATEGORY).setValue('movie')
    await field(page, STATUS).setValue('planned')

    await showsRows(page, ['Kinoabend'])
    expect(dates.requests.list).toHaveBeenLastCalledWith({ offset: '0', category: 'movie', status: 'planned', q: 'abend' })
  })

  test('says when nothing matches, and resets everything', async () => {
    const page = await openTable()
    await field(page, STATUS).setValue('done')
    await showsRows(page, ['Picknick'])
    await field(page, SEARCH).setValue('nirgends')
    await shows(page, NO_HITS)

    expect(page.text()).toContain('0 Treffer')
    expect(page.text()).not.toContain(EMPTY)
    const reset = button(page, 'Filter zurücksetzen')
    ;(reset.element as HTMLElement).focus()
    await reset.trigger('click')

    await vi.waitFor(() => expect(rows(page)).toHaveLength(4))
    expect((field(page, SEARCH).element as HTMLInputElement).value).toBe('')
    expect((field(page, STATUS).element as HTMLSelectElement).value).toBe('')
    expect((field(page, CATEGORY).element as HTMLSelectElement).value).toBe('')
    // The button is gone, so the focus moves to the list instead of getting lost.
    await vi.waitFor(() => expect(document.activeElement).toBe(listHeading(page).element))
  })

  test('keeps the chosen sorting when a search finds nothing in between', async () => {
    const page = await openTable()
    await heading(page, 'Titel').get('button').trigger('click')
    await field(page, SEARCH).setValue('nirgends')
    await shows(page, NO_HITS)

    await field(page, SEARCH).setValue('')

    await vi.waitFor(() => expect(rows(page)).toHaveLength(4))
    expect(sortStates(page)[0]).toBe('ascending')
  })

  test('says that there are no dates yet, without a reset button', async () => {
    const page = await openWith(EMPTY)

    expect(page.find('table').exists()).toBe(false)
    expect(page.text()).not.toContain(NO_HITS)
    expect(hasButton(page, 'Filter zurücksetzen')).toBe(false)
  })

  test('says that it is loading while a search is on the way', async () => {
    const page = await openTable()
    const release = dates.holdNext('list')

    await field(page, SEARCH).setValue('zoo')

    await shows(page, 'Eure Dates werden geladen …')
    release()
    await showsRows(page, ['Zoo'])
    expect(page.text()).not.toContain('werden geladen')
  })

  test('shows a failed search in words and offers to try again', async () => {
    const page = await openTable()
    dates.failListing()

    await field(page, SEARCH).setValue('zoo')

    await shows(page, 'Der Server hat gerade ein Problem')
    expect(page.find('table').exists()).toBe(false)
    expect(page.text()).not.toContain('Treffer')
    await button(page, 'Erneut versuchen').trigger('click')
    await showsRows(page, ['Zoo'])
  })

  test('marks a date as done in its row', async () => {
    const page = await openTable()

    await buttonIn(row(page, 'Zoo'), 'Als erledigt markieren').trigger('click')

    await vi.waitFor(() => expect(row(page, 'Zoo').text()).toContain('Erledigt'))
    expect(dates.requests.update).toHaveBeenLastCalledWith(dateId(3), { status: 'done' })
    expect(buttonIn(row(page, 'Zoo'), 'Wieder als geplant markieren').exists()).toBe(true)
  })

  test('keeps the focus on the button when marking moves the row', async () => {
    const page = await openTable()
    await heading(page, 'Status').get('button').trigger('click')
    const toggle = buttonIn(row(page, 'Zoo'), 'Als erledigt markieren')
    ;(toggle.element as HTMLElement).focus()

    await toggle.trigger('click')

    await vi.waitFor(() => expect(row(page, 'Zoo').text()).toContain('Erledigt'))
    await flushPromises()
    expect(document.activeElement).toBe(buttonIn(row(page, 'Zoo'), 'Wieder als geplant markieren').element)
  })

  test('takes a marked date out of a filtered table and says why', async () => {
    const page = await openTable()
    await field(page, STATUS).setValue('done')
    await showsRows(page, ['Picknick'])
    const toggle = buttonIn(row(page, 'Picknick'), 'Wieder als geplant markieren')
    ;(toggle.element as HTMLElement).focus()

    await toggle.trigger('click')

    await shows(page, 'Der Filter blendet dieses Date jetzt aus.')
    expect(rows(page)).toHaveLength(0)
    await vi.waitFor(() => expect(document.activeElement).toBe(listHeading(page).element))
  })

  test('names the date for screen readers on every button of a row', async () => {
    const page = await openTable()

    for (const label of ['Als erledigt markieren', 'Löschen']) {
      const id = buttonIn(row(page, 'Zoo'), label).attributes('aria-describedby')
      expect(page.get(`[id="${id}"]`).text()).toBe('Zoo')
    }
  })

  test('asks before deleting, and returns the focus after "cancel"', async () => {
    const page = await openTable()

    await buttonIn(row(page, 'Zoo'), 'Löschen').trigger('click')
    await vi.waitFor(() => expect((page.get('dialog').element as HTMLDialogElement).open).toBe(true))
    expect(page.get('dialog').text()).toContain('„Zoo“ wird für euch beide gelöscht.')
    await buttonIn(page.get('dialog'), 'Abbrechen').trigger('click')

    await vi.waitFor(() => expect(page.find('dialog').exists()).toBe(false))
    expect(document.activeElement).toBe(buttonIn(row(page, 'Zoo'), 'Löschen').element)
    expect(dates.requests.delete).not.toHaveBeenCalled()
  })

  test('deletes after the confirmation and moves the focus to the list', async () => {
    const page = await openTable()

    await buttonIn(row(page, 'Zoo'), 'Löschen').trigger('click')
    await vi.waitFor(() => expect((page.get('dialog').element as HTMLDialogElement).open).toBe(true))
    await buttonIn(page.get('dialog'), 'Ja, löschen').trigger('click')

    await vi.waitFor(() => expect(rows(page)).toHaveLength(3))
    expect(dates.requests.delete).toHaveBeenCalledWith(dateId(3))
    await vi.waitFor(() => expect(document.activeElement).toBe(listHeading(page).element))
  })

  test('shows a failed action in the row', async () => {
    const page = await openTable()
    dates.failOnce('update', 500, 'internal')

    await buttonIn(row(page, 'Zoo'), 'Als erledigt markieren').trigger('click')

    await vi.waitFor(() => expect(row(page, 'Zoo').find('[role="alert"]').exists()).toBe(true))
    expect(row(page, 'Zoo').text()).toContain('Der Server hat gerade ein Problem')
  })

  test.each([
    ['en', 'Search titles', 'Filter by status', ['Title', 'Category', 'Meeting time', 'Status', 'Actions'], '4 results'],
    ['nl', 'Zoeken op titel', 'Filteren op status', ['Titel', 'Categorie', 'Afspraaktijd', 'Status', 'Acties'], '4 resultaten'],
  ] as const)('is translated (%s)', async (locale, search, status, columns, hits) => {
    const page = await openTable()

    await useNuxtApp().$i18n.setLocale(locale)
    await flushPromises()

    expect(field(page, search).exists()).toBe(true)
    expect(field(page, status).exists()).toBe(true)
    expect(page.findAll('thead th').map(cell => cell.text().replace(/[▲▼↕]/g, '').trim())).toEqual(columns)
    expect(page.text()).toContain(hits)
  })

  // With only two plural forms vue-i18n would take the singular for zero.
  test.each([
    ['en', '0 results'],
    ['nl', '0 resultaten'],
  ] as const)('uses the plural for no hits (%s)', async (locale, hits) => {
    const page = await openTable()
    await useNuxtApp().$i18n.setLocale(locale)
    await flushPromises()

    await page.get('input[type="search"]').setValue('nirgends')

    await shows(page, hits)
  })
})
