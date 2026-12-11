import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises, type DOMWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { formatMeetingTime } from '../../composables/dateRules'
import { createFakeAuth } from '../../composables/__tests__/fake-auth'
import { aDate, dateId, fakeDatesApi } from '../../composables/__tests__/fake-dates-api'
import { ANN, CODE, fakeSpaceApi, member, spaceOf } from '../../composables/__tests__/fake-space-api'
import { button, description, field } from '../../composables/__tests__/form-helpers'
import { resetSpace } from '../../composables/__tests__/reset-space'
import { useLiveStore } from '../../stores/live'
import DatesPage from '../dates.vue'

const supabase = vi.hoisted(() => ({ auth: undefined as unknown }))
mockNuxtImport('useSupabaseAuth', () => () => supabase.auth)

// The pages are attached to the document so that focus works.
enableAutoUnmount(afterEach)

let dates: ReturnType<typeof fakeDatesApi>
let space: ReturnType<typeof fakeSpaceApi>

beforeEach(async () => {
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
