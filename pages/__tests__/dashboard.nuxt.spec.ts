import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { RouterLink } from 'vue-router'
import { formatMeetingTime } from '../../composables/dateRules'
import { aDashboard, fakeDashboardApi, meetingMonthsOf2026, monthsOf2026, withMeeting } from '../../composables/__tests__/fake-dashboard-api'
import { createFakeAuth } from '../../composables/__tests__/fake-auth'
import { ANN, BEN, CODE, fakeSpaceApi, member, spaceOf } from '../../composables/__tests__/fake-space-api'
import { button } from '../../composables/__tests__/form-helpers'
import { resetSpace } from '../../composables/__tests__/reset-space'
import { useLiveStore } from '../../stores/live'
import DashboardPage from '../dashboard.vue'

const supabase = vi.hoisted(() => ({ auth: undefined as unknown }))
mockNuxtImport('useSupabaseAuth', () => () => supabase.auth)

// The pages are attached to the document so that focus works.
enableAutoUnmount(afterEach)

let backend: ReturnType<typeof fakeSpaceApi>
let dashboard: ReturnType<typeof fakeDashboardApi>

const paired = () => spaceOf([member(ANN, 'Ann'), member(BEN, 'Ben', 2)])

beforeEach(async () => {
  supabase.auth = createFakeAuth({ signedInAs: 'ann@example.org' }).auth
  resetSpace()
  backend = fakeSpaceApi()
  dashboard = fakeDashboardApi()
  await useNuxtApp().$i18n.setLocale('de')
  await useRouter().push('/')
})

afterEach(() => {
  backend.remove()
  dashboard.remove()
  vi.restoreAllMocks()
})

async function open() {
  const page = await mountSuspended(DashboardPage, {
    route: '/dashboard',
    attachTo: document.body,
    // The real link component builds the address.
    global: { stubs: { RouterLink } },
  })
  await vi.waitFor(() => {
    expect(backend.requests['GET /api/space']).toHaveBeenCalled()
    expect(page.text()).not.toContain('wird geladen')
  })
  await flushPromises()
  return page
}

type Page = Awaited<ReturnType<typeof mountSuspended>>

// A couple that sees the given dashboard.
async function openPair(answer = aDashboard()) {
  backend.space = paired()
  dashboard.answer = answer
  return await open()
}

// Everything on the page that leads somewhere or reports a failure.
const links = (page: Page) => page.findAll('a').map(link => link.attributes('href'))
const alerts = (page: Page) => page.findAll('[role="alert"]').map(alert => alert.text())
const headings = (page: Page) => page.findAll('h2').map(heading => heading.text())

function tableOf(page: Page, caption: string) {
  const table = page.findAll('table').find(candidate => candidate.get('caption').text() === caption)
  if (!table) {
    throw new Error(`There is no chart "${caption}"`)
  }
  return table
}

// The rows of the chart with this caption, as "name value".
function chart(page: Page, caption: string) {
  return tableOf(page, caption).findAll('tbody tr').map(row => `${row.get('th').text()} ${row.get('td').text()}`)
}

// The rows of a chart with several value columns, as "name value value".
function seriesRows(page: Page, caption: string) {
  return tableOf(page, caption).findAll('tbody tr').map(row => row.findAll('th, td').map(cell => cell.text()).join(' '))
}

const MONTHS = 'Neu angelegte Dates pro Monat'
const CATEGORIES = 'Dates nach Kategorie'

describe('the space hint', () => {
  test('invites somebody without a space to set one up', async () => {
    const page = await open()

    await vi.waitFor(() => expect(page.text()).toContain('Erstelle einen gemeinsamen Bereich'))
    expect(page.get('a').text()).toBe('Zum Bereich')
    // Nothing else: no countdown, no charts, no way to the dates.
    expect(links(page)).toEqual(['/space'])
    expect(headings(page)).toEqual([])
    expect(page.find('table').exists()).toBe(false)
    expect(alerts(page)).toEqual([])
  })

  test('reminds somebody who is still waiting', async () => {
    backend.space = spaceOf([member(ANN, 'Ann')], CODE)
    const page = await open()

    await vi.waitFor(() => expect(page.text()).toContain('wartet noch auf die zweite Person'))
    // The hint comes first, then the dashboard with its two ways to the dates.
    expect(links(page)).toEqual(['/space', '/dates', '/dates'])
    expect(alerts(page)).toEqual([])
  })

  test('says nothing about the space to a pair', async () => {
    const page = await openPair()

    expect(page.text()).not.toContain('wartet noch')
    expect(page.text()).not.toContain('Erstelle einen gemeinsamen Bereich')
    expect(links(page)).toEqual(['/dates', '/dates'])
    expect(alerts(page)).toEqual([])
  })

  test('stays quiet when the space cannot be loaded', async () => {
    backend.failLoading()
    const page = await open()

    expect(page.text()).not.toContain('Erstelle einen gemeinsamen Bereich')
    expect(links(page)).toEqual(['/dates', '/dates'])
    expect(alerts(page)).toEqual([])
  })

  test('asks for the space only once', async () => {
    await openPair()

    expect(backend.requests['GET /api/space']).toHaveBeenCalledTimes(1)
  })
})

describe('loading', () => {
  test('says that it is loading', async () => {
    backend.space = paired()
    const release = dashboard.holdNext()
    const page = await mountSuspended(DashboardPage, { route: '/dashboard', attachTo: document.body })

    expect(page.get('h1').text()).toBe('Übersicht')
    expect(page.get('[role="status"]').text()).toBe('Eure Übersicht wird geladen …')
    release()
    await vi.waitFor(() => expect(page.text()).not.toContain('wird geladen'))
  })

  test('shows only the failure, and offers to try again', async () => {
    dashboard.failLoading()
    const page = await openPair()

    expect(alerts(page)).toEqual(['Der Server hat gerade ein Problem. Bitte versuche es später erneut.'])
    expect(links(page)).toEqual([])
    expect(headings(page)).toEqual([])
    const retry = button(page, 'Erneut versuchen')
    ;(retry.element as HTMLElement).focus()
    await retry.trigger('click')

    await vi.waitFor(() => expect(page.text()).toContain('Kein Treffen geplant.'))
    expect(alerts(page)).toEqual([])
    // The button is gone, so the focus moves to the heading instead of getting lost.
    await vi.waitFor(() => expect(document.activeElement).toBe(page.get('h1').element))
  })
})

describe('a new couple', () => {
  test('sees that nothing is planned and where to start', async () => {
    const page = await openPair()

    expect(page.text()).toContain('Kein Treffen geplant.')
    expect(page.text()).toContain('Noch keine Dates.')
    expect(page.findAll('a').map(link => link.text())).toEqual(['Treffen planen', 'Erstes Date anlegen'])
    expect(page.find('table').exists()).toBe(false)
  })
})

describe('the countdown', () => {
  test('names the next date, its time and what is left', async () => {
    const meetingAt = '2027-01-15T16:00:00+00:00'
    const page = await openPair(withMeeting(meetingAt))

    expect(headings(page)).toContain('Euer nächstes Date')
    expect(page.text()).toContain('Noch 45 Tage und 8 Stunden')
    expect(page.text()).toContain('Wochenende in Utrecht')
    expect(page.get('time').attributes('datetime')).toBe(meetingAt)
    expect(page.get('time').text()).toBe(formatMeetingTime(meetingAt, 'de-DE'))
    expect(page.text()).not.toContain('Kein Treffen geplant.')
  })

  test.each([
    ['one day and one hour', '2026-12-02T09:00:00+00:00', 'Noch 1 Tag und 1 Stunde'],
    ['full days', '2026-12-04T08:00:00+00:00', 'Noch 3 Tage'],
  ])('words %s correctly', async (_name, meetingAt, text) => {
    const page = await openPair(withMeeting(meetingAt))

    expect(page.text()).toContain(text)
    expect(page.text()).not.toContain('0 Stunde')
  })

  // Noon in UTC is the same calendar day as the server time in every zone from -8 to +11.
  test('says "today" on the day of the meeting', async () => {
    const page = await openPair(withMeeting('2026-12-01T12:00:00+00:00', { serverTime: '2026-12-01T09:00:00+00:00' }))

    expect(page.text()).toContain('Heute!')
    expect(page.text()).toContain('Noch 3 Stunden')
  })

  test('says "less than an hour" shortly before', async () => {
    const page = await openPair(withMeeting('2026-12-01T12:30:00+00:00', { serverTime: '2026-12-01T12:00:00+00:00' }))

    expect(page.text()).toContain('Weniger als eine Stunde')
  })

  test('says when the time has come', async () => {
    const page = await openPair(withMeeting('2026-12-01T08:00:00+00:00'))

    expect(page.text()).toContain('Es ist so weit!')
    expect(page.text()).toContain('Wochenende in Utrecht')
  })

  test('follows the chosen language', async () => {
    const page = await openPair(withMeeting('2026-12-04T10:00:00+00:00'))

    await useNuxtApp().$i18n.setLocale('en')
    await flushPromises()

    expect(page.text()).toContain('3 days and 2 hours to go')
  })
})

describe('the charts', () => {
  const filled = () => aDashboard({
    categoriesByMonth: [
      { month: '2026-10', category: 'movie', total: 1 },
      { month: '2026-11', category: 'movie', total: 2 },
      { month: '2026-11', category: 'video_call', total: 4 },
    ],
    datesByMonth: monthsOf2026({ '2026-10': 1, '2026-11': 6 }),
  })

  test('show all twelve months with their numbers', async () => {
    const page = await openPair(filled())

    const rows = chart(page, MONTHS)
    expect(rows).toHaveLength(12)
    expect(rows[0]).toBe('Jan. 2026 0')
    expect(rows.slice(9)).toEqual(['Okt. 2026 1', 'Nov. 2026 6', 'Dez. 2026 0'])
  })

  test('show each used category with its total, the largest first', async () => {
    const page = await openPair(filled())

    expect(chart(page, CATEGORIES)).toEqual(['Videoanruf 4', 'Film 3'])
    expect(page.text()).not.toContain('Noch keine Dates.')
  })

  test('are tables with column names, so that they can be read aloud', async () => {
    const page = await openPair(filled())

    const columns = [MONTHS, CATEGORIES].map(caption => tableOf(page, caption).findAll('thead th').map(cell => cell.text()))
    expect(columns).toEqual([['Monat', 'Anzahl'], ['Kategorie', 'Anzahl']])
    expect(page.findAll('tbody th').every(cell => cell.attributes('scope') === 'row')).toBe(true)
  })

  test('follow the chosen language', async () => {
    const page = await openPair(filled())

    await useNuxtApp().$i18n.setLocale('nl')
    await flushPromises()

    expect(chart(page, 'Dates per categorie')).toEqual(['Videobellen 4', 'Film 3'])
    expect(chart(page, 'Nieuwe dates per maand')[10]).toBe('nov 2026 6')
  })

  // Dates from more than a year ago count for the categories, but not for any month.
  test('stay when all dates are older than twelve months', async () => {
    const page = await openPair(aDashboard({
      categoriesByMonth: [{ month: '2025-01', category: 'walk', total: 2 }],
    }))

    expect(chart(page, CATEGORIES)).toEqual(['Spaziergang 2'])
    expect(page.text()).not.toContain('Noch keine Dates.')
  })
})

describe('the statistics', () => {
  const TREND = 'Dates im Verlauf'
  const TOGETHER = 'Gemeinsame Tage pro Monat'

  const busy = (changes: Partial<ReturnType<typeof aDashboard>> = {}) => aDashboard({
    categoriesByMonth: [{ month: '2026-11', category: 'movie', total: 7 }],
    datesByMonth: monthsOf2026({ '2026-10': 1, '2026-11': 6 }),
    meetingDaysByMonth: meetingMonthsOf2026({ '2026-10': 2, '2026-11': 3 }),
    averageDaysBetweenMeetings: 18.5,
    ...changes,
  })

  test('show the dates per month and added up over the twelve months', async () => {
    const page = await openPair(busy())

    expect(headings(page)).toContain('Statistik')
    const rows = seriesRows(page, TREND)
    expect(rows).toHaveLength(12)
    expect(rows[0]).toBe('Jan. 2026 0 0')
    expect(rows.slice(9)).toEqual(['Okt. 2026 1 1', 'Nov. 2026 6 7', 'Dez. 2026 0 7'])
    expect(tableOf(page, TREND).findAll('thead th').map(cell => cell.text())).toEqual(['Monat', 'Pro Monat', 'Insgesamt'])
  })

  test('sum them up in a sentence', async () => {
    const page = await openPair(busy())

    expect(page.text()).toContain('Neue Dates von Jan. 2026 bis Dez. 2026: 7. Die meisten wurden im Nov. 2026 angelegt (6).')
  })

  test('draw the line chart as a picture that screen readers skip', async () => {
    const page = await openPair(busy())

    expect(page.findAll('svg[aria-hidden="true"]').length).toBeGreaterThan(0)
    expect(page.findAll('svg path[d^="M"]')).toHaveLength(2)
  })

  test('show the days together per month', async () => {
    const page = await openPair(busy())

    const rows = chart(page, TOGETHER)
    expect(rows).toHaveLength(12)
    expect(rows.slice(9, 11)).toEqual(['Okt. 2026 2', 'Nov. 2026 3'])
    expect(tableOf(page, TOGETHER).findAll('thead th').map(cell => cell.text())).toEqual(['Monat', 'Tage'])
  })

  test('show the average time between meetings in whole days', async () => {
    const page = await openPair(busy())

    expect(page.text()).toContain('Abstand zwischen Treffen')
    expect(page.text()).toContain('Im Schnitt 19 Tage')
  })

  test('say "1 Tag" for a single day', async () => {
    const page = await openPair(busy({ averageDaysBetweenMeetings: 1.2 }))

    expect(page.text()).toContain('Im Schnitt 1 Tag')
    expect(page.text()).not.toContain('1 Tage')
  })

  test('explain friendly why there is no average yet', async () => {
    const page = await openPair(busy({ averageDaysBetweenMeetings: null }))

    expect(page.text()).toContain('Sobald ihr euch an zwei verschiedenen Tagen getroffen habt')
    expect(page.text()).not.toContain('Im Schnitt')
    expect(page.text()).not.toContain('NaN')
  })

  test('say so when no date was added in the twelve months', async () => {
    const page = await openPair(aDashboard({
      categoriesByMonth: [{ month: '2025-01', category: 'walk', total: 2 }],
    }))

    expect(page.text()).toContain('In den letzten zwölf Monaten wurden keine Dates angelegt.')
    expect(page.text()).toContain('In den letzten zwölf Monaten gab es noch keinen gemeinsamen Tag.')
    expect(page.findAll('table').map(table => table.get('caption').text())).not.toContain(TREND)
    expect(page.findAll('table').map(table => table.get('caption').text())).not.toContain(TOGETHER)
  })

  test('are not there without any date, where the empty hint is enough', async () => {
    const page = await openPair()

    expect(headings(page)).not.toContain('Statistik')
    expect(page.text()).not.toContain('Dates im Verlauf')
  })

  test('are not there while loading or after a failure', async () => {
    dashboard.failLoading()
    const page = await openPair(busy())

    expect(page.text()).not.toContain('Statistik')
    expect(page.text()).not.toContain('Im Schnitt')
  })

  test('follow the chosen language', async () => {
    const page = await openPair(busy())

    await useNuxtApp().$i18n.setLocale('en')
    await flushPromises()

    expect(seriesRows(page, 'Dates over time')[10]).toBe('Nov 2026 6 7')
    expect(page.text()).toContain('On average 19 days')

    await useNuxtApp().$i18n.setLocale('nl')
    await flushPromises()

    expect(seriesRows(page, 'Dates in de tijd')[10]).toBe('nov 2026 6 7')
    expect(chart(page, 'Dagen samen per maand')[10]).toBe('nov 2026 3')
    expect(page.text()).toContain('Gemiddeld 19 dagen')
  })

  test('are renewed with the next answer', async () => {
    const page = await openPair(busy())
    dashboard.answer = busy({ averageDaysBetweenMeetings: 4 })

    await useLiveStore().dispatch('dates.changed')

    await vi.waitFor(() => expect(page.text()).toContain('Im Schnitt 4 Tage'))
  })
})

describe('coming back to the page', () => {
  test('shows the new numbers', async () => {
    const page = await openPair()
    dashboard.answer = withMeeting('2026-12-04T08:00:00+00:00')

    window.dispatchEvent(new Event('focus'))

    await vi.waitFor(() => expect(page.text()).toContain('Noch 3 Tage'))
    expect(dashboard.request).toHaveBeenCalledTimes(2)
  })
})

describe('live updates', () => {
  test('show a date that the partner added, without a reload', async () => {
    const page = await openPair(aDashboard())
    expect(page.text()).not.toContain('Tage')
    dashboard.answer = withMeeting('2026-12-04T08:00:00+00:00')

    await useLiveStore().dispatch('dates.changed')

    await vi.waitFor(() => expect(page.text()).toContain('3 Tage'))
  })

  test('are not listened to after the page was left', async () => {
    const page = await openPair()
    page.unmount()
    dashboard.request.mockClear()

    await useLiveStore().dispatch('dates.changed')

    expect(dashboard.request).not.toHaveBeenCalled()
  })

  test('leave the other signals alone', async () => {
    await openPair()
    dashboard.request.mockClear()

    await useLiveStore().dispatch('photos.changed')

    expect(dashboard.request).not.toHaveBeenCalled()
  })
})
