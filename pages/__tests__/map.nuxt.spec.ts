import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { RouterLink } from 'vue-router'
import { createFakeAuth } from '../../composables/__tests__/fake-auth'
import { fakeLeaflet } from '../../composables/__tests__/fake-leaflet'
import { fakeGeolocation, installGeolocation } from '../../composables/__tests__/fake-geolocation'
import { ANNS_PLACE, BENS_PLACE, fakeLocationApi } from '../../composables/__tests__/fake-location-api'
import { ANN, BEN, CODE, fakeSpaceApi, member, spaceOf } from '../../composables/__tests__/fake-space-api'
import { button, description, field } from '../../composables/__tests__/form-helpers'
import { resetSpace } from '../../composables/__tests__/reset-space'
import { useLiveStore } from '../../stores/live'
import MapPage from '../map.vue'

const supabase = vi.hoisted(() => ({ auth: undefined as unknown }))
mockNuxtImport('useSupabaseAuth', () => () => supabase.auth)

// Leaflet is loaded in the browser only. The tests hand over a stand-in.
const leafletFake = vi.hoisted(() => ({ load: undefined as unknown as () => Promise<unknown> }))
mockNuxtImport('loadLeaflet', () => () => leafletFake.load())

// The pages are attached to the document so that focus works.
enableAutoUnmount(afterEach)

let space: ReturnType<typeof fakeSpaceApi>
let places: ReturnType<typeof fakeLocationApi>
let browser: ReturnType<typeof fakeGeolocation>
let leaflet: ReturnType<typeof fakeLeaflet>
let removeGeolocation: () => void

beforeEach(async () => {
  supabase.auth = createFakeAuth({ signedInAs: 'ann@example.org' }).auth
  resetSpace()
  space = fakeSpaceApi()
  space.space = spaceOf([member(ANN, 'Ann'), member(BEN, 'Ben', 2)])
  places = fakeLocationApi()
  leaflet = fakeLeaflet()
  leafletFake.load = vi.fn(async () => leaflet.leaflet)
  browser = fakeGeolocation()
  removeGeolocation = installGeolocation(browser.geolocation)
  await useNuxtApp().$i18n.setLocale('de')
  await useRouter().push('/')
})

afterEach(() => {
  removeGeolocation()
  places.remove()
  space.remove()
  vi.restoreAllMocks()
})

type Page = Awaited<ReturnType<typeof mountSuspended>>

async function open() {
  const page = await mountSuspended(MapPage, {
    route: '/map',
    attachTo: document.body,
    // The real link component builds the address.
    global: { stubs: { RouterLink } },
  })
  await vi.waitFor(() => expect(page.text()).not.toContain('werden geladen'))
  await flushPromises()
  return page
}

// Waits until the page shows the text, because answers arrive a moment later.
function shows(page: Page, text: string) {
  return vi.waitFor(() => expect(page.text()).toContain(text))
}

const alerts = (page: Page) => page.findAll('[role="alert"]').map(alert => alert.text())
const hasButton = (page: Page, text: string) => page.findAll('button').some(candidate => candidate.text() === text)

// The part of the page under this heading.
function section(page: Page, heading: string) {
  const found = page.findAll('section section').find(candidate => candidate.find('h2').exists() && candidate.get('h2').text() === heading)
  if (!found) {
    throw new Error(`There is no section "${heading}"`)
  }
  return found
}

// What the form announces. Looked up in the form only: the sentence for "nothing saved"
// ends with the same words.
const formStatus = (page: Page) => section(page, FORM).get('[role="status"]').text()
const announcesSaved = (page: Page) => vi.waitFor(() => expect(formStatus(page)).toBe('Standort gespeichert.'))

const DISTANCE = 'Entfernung'
const FORM = 'Standort festlegen'
const NOTHING_SAVED = 'Du hast noch keinen Standort gespeichert.'
const SAVED = 'Dein Standort ist gespeichert, auf etwa 1 km gerundet.'

describe('loading', () => {
  test('says that it is loading', async () => {
    const release = places.holdNext('get')
    const page = await mountSuspended(MapPage, { route: '/map', attachTo: document.body })

    expect(page.get('h1').text()).toBe('Standort')
    expect(page.get('[role="status"]').text()).toBe('Die Standorte werden geladen …')
    release()
    await shows(page, NOTHING_SAVED)
  })

  test('shows the failure and offers to try again', async () => {
    places.failLoading()
    const page = await open()

    expect(alerts(page)).toEqual(['Der Server hat gerade ein Problem. Bitte versuche es später erneut.'])
    expect(page.find('form').exists()).toBe(false)
    const retry = button(page, 'Erneut versuchen')
    ;(retry.element as HTMLElement).focus()
    await retry.trigger('click')

    await shows(page, NOTHING_SAVED)
    // The button is gone, so the focus moves to the heading instead of getting lost.
    await vi.waitFor(() => expect(document.activeElement).toBe(page.get('h1').element))
  })
})

describe('without a space', () => {
  test('points to the space page and offers nothing else', async () => {
    space.space = null
    const page = await open()

    await shows(page, 'Erstelle einen gemeinsamen Bereich')
    expect(page.findAll('a').map(link => link.attributes('href'))).toEqual(['/space'])
    expect(page.findAll('button')).toEqual([])
    expect(page.find('form').exists()).toBe(false)
  })
})

describe('privacy', () => {
  test('says who can see the location, that it can be deleted, and what the map link sends', async () => {
    const page = await open()

    expect(page.text()).toContain('Nur die zweite Person in deinem Bereich kann deinen Standort sehen.')
    expect(page.text()).toContain('Du kannst ihn jederzeit löschen.')
    expect(page.text()).toContain('Die Karte lädt Kacheln von OpenStreetMap.')
    expect(page.text()).toContain('sieht OpenStreetMap deine IP-Adresse und den ungefähr angezeigten Ausschnitt')
    expect(page.text()).toContain('Der Link zu OpenStreetMap übergibt außerdem den Mittelpunkt.')
  })

  test('says next to the form that the location is rounded', async () => {
    const page = await open()

    expect(section(page, FORM).text()).toContain('auf etwa 1 km genau')
  })

  test('keeps saying so once the location is saved', async () => {
    places.seed(ANNS_PLACE)
    const page = await open()

    expect(section(page, DISTANCE).text()).toContain(SAVED)
    expect(section(page, FORM).text()).toContain('auf etwa 1 km genau')
  })

  test('does not ask the browser for the position when the page opens', async () => {
    await open()

    expect(browser.asked).not.toHaveBeenCalled()
  })
})

describe('what is saved', () => {
  test.each([
    ['nothing', [], NOTHING_SAVED, 'Noch fehlen beide Standorte.', false],
    ['only the own location', [ANNS_PLACE], SAVED, 'Der Standort der zweiten Person fehlt noch.', true],
    ['only the other location', [BENS_PLACE], NOTHING_SAVED, 'Es fehlt noch dein Standort.', false],
  ])('explains what is missing: %s', async (_name, rows, own, missing, canDelete) => {
    places.seed(...rows)
    const page = await open()

    expect(section(page, DISTANCE).text()).toContain(own)
    expect(section(page, DISTANCE).text()).toContain(missing)
    expect(page.text()).not.toContain('voneinander entfernt')
    expect(page.findAll('a')).toEqual([])
    expect(hasButton(page, 'Standort löschen')).toBe(canDelete)
  })

  test('lets somebody save a location while still waiting for the partner', async () => {
    space.space = spaceOf([member(ANN, 'Ann')], CODE)
    const page = await open()

    await shows(page, 'wartet noch auf die zweite Person')
    expect(page.find('form').exists()).toBe(true)
  })
})

describe('both locations', () => {
  beforeEach(() => places.seed(ANNS_PLACE, BENS_PLACE))

  test('show the distance in whole kilometres and the midpoint', async () => {
    const page = await open()

    const text = section(page, DISTANCE).text()
    expect(text).toContain('500 km voneinander entfernt')
    expect(text).toContain('Mittelpunkt')
    expect(text).toContain('52,30°')
    expect(text).toContain('8,83°')
    expect(text).not.toContain('fehlt')
  })

  test('link to the midpoint on OpenStreetMap in a new tab', async () => {
    const page = await open()

    const link = page.get('a')

    expect(link.text()).toBe('In OpenStreetMap öffnen (neuer Tab)')
    expect(link.attributes()).toMatchObject({
      href: 'https://www.openstreetmap.org/?mlat=52.3&mlon=8.83#map=8/52.3/8.83',
      target: '_blank',
      rel: 'noopener noreferrer',
    })
  })

  test('group the thousands of a long distance', async () => {
    places.derived.distanceKm = 8123.4

    const page = await open()

    expect(page.text()).toContain('8.123 km voneinander entfernt')
  })

  test('give no number below one kilometre', async () => {
    places.derived.distanceKm = 0.2

    const page = await open()

    expect(page.text()).toContain('Weniger als 1 km voneinander entfernt')
  })

  // For places on opposite sides of the earth.
  test('say that there is no single midpoint', async () => {
    places.derived.midpoint = null

    const page = await open()

    expect(page.text()).toContain('Für diese beiden Orte gibt es keinen eindeutigen Mittelpunkt.')
    expect(page.find('a').exists()).toBe(false)
  })

  test('follow the chosen language', async () => {
    const page = await open()

    await useNuxtApp().$i18n.setLocale('en')
    await flushPromises()

    expect(page.get('h1').text()).toBe('Location')
    expect(page.text()).toContain('500 km apart')
    expect(page.text()).toContain('52.30°')
    expect(page.get('a').text()).toBe('Open in OpenStreetMap (new tab)')
  })
})

describe('the map', () => {
  const MAP = 'Karte'
  const shownMap = (page: Page) => page.findAll('h2').find(heading => heading.text() === MAP)

  test('shows both places and the midpoint above the text', async () => {
    places.seed(ANNS_PLACE, BENS_PLACE)

    const page = await open()
    await vi.waitFor(() => expect(leaflet.markers()).toHaveLength(3))

    expect(leaflet.markers().map(marker => marker.latlng))
      .toEqual([[52.41, 12.53], [52.09, 5.12], [52.30123, 8.83456]])
    expect(leaflet.lines()).toHaveLength(1)
    const headings = page.findAll('h2').map(heading => heading.text())
    expect(headings.indexOf(MAP)).toBeLessThan(headings.indexOf(DISTANCE))
  })

  test('keeps the distance and the midpoint as text', async () => {
    places.seed(ANNS_PLACE, BENS_PLACE)

    const page = await open()
    await vi.waitFor(() => expect(leaflet.markers()).toHaveLength(3))

    expect(section(page, DISTANCE).text()).toContain('500 km voneinander entfernt')
    expect(section(page, DISTANCE).text()).toContain('52,30°')
  })

  test('shows only the own place while the other one is missing', async () => {
    places.seed(ANNS_PLACE)

    await open()
    await vi.waitFor(() => expect(leaflet.markers()).toHaveLength(1))

    expect(leaflet.markers().map(marker => leaflet.labelOf(marker))).toEqual(['Dein Standort'])
    expect(leaflet.lines()).toEqual([])
  })

  test('shows only the other place while the own one is missing', async () => {
    places.seed(BENS_PLACE)

    await open()
    await vi.waitFor(() => expect(leaflet.markers()).toHaveLength(1))

    expect(leaflet.markers().map(marker => leaflet.labelOf(marker))).toEqual(['Standort der zweiten Person'])
  })

  test('is not shown, and Leaflet is not loaded, while nobody has saved a place', async () => {
    const page = await open()

    expect(shownMap(page)).toBeUndefined()
    expect(leafletFake.load).not.toHaveBeenCalled()
  })

  test('appears when the first place is saved', async () => {
    const page = await open()
    expect(shownMap(page)).toBeUndefined()

    await field(page, 'Breitengrad').setValue('52,41')
    await field(page, 'Längengrad').setValue('12,53')
    await page.get('form').trigger('submit')

    await vi.waitFor(() => expect(leaflet.markers()).toHaveLength(1))
    expect(leaflet.markers()[0]!.latlng).toEqual([52.41, 12.53])
  })

  test('disappears when the last place is deleted', async () => {
    places.seed(ANNS_PLACE)
    const page = await open()
    await vi.waitFor(() => expect(leaflet.markers()).toHaveLength(1))

    await button(page, 'Standort löschen').trigger('click')
    await button(page, 'Ja, löschen').trigger('click')

    await vi.waitFor(() => expect(shownMap(page)).toBeUndefined())
    expect(leaflet.maps[0]!.remove).toHaveBeenCalled()
  })

  test('still lets the person use the page when the map cannot be loaded', async () => {
    places.seed(ANNS_PLACE, BENS_PLACE)
    leafletFake.load = async () => {
      throw new Error('offline')
    }

    const page = await open()

    await shows(page, 'Die Karte konnte nicht geladen werden.')
    expect(section(page, DISTANCE).text()).toContain('500 km voneinander entfernt')
    expect(page.find('form').exists()).toBe(true)
  })
})

describe('using the current location', () => {
  const USE = 'Aktuellen Standort verwenden'

  async function press(page: Page) {
    await button(page, USE).trigger('click')
    await vi.waitFor(() => expect(browser.asked).toHaveBeenCalled())
  }

  test('says that it is searching, then saves', async () => {
    const page = await open()

    await press(page)

    expect(page.text()).toContain('Standort wird ermittelt …')
    expect(button(page, USE).attributes('aria-disabled')).toBe('true')
    browser.succeed(52.412345, 12.535)
    await announcesSaved(page)
    expect(places.requests.put).toHaveBeenCalledWith({ lat: 52.41, lon: 12.54 })
    expect(section(page, DISTANCE).text()).toContain(SAVED)
    expect(page.text()).not.toContain('Standort wird ermittelt')
    expect(button(page, USE).attributes('aria-disabled')).toBe('false')
  })

  test.each([
    [1, 'Der Zugriff auf deinen Standort wurde nicht erlaubt.'],
    [2, 'Dein Standort ist gerade nicht verfügbar.'],
    [3, 'Die Standortsuche hat zu lange gedauert.'],
  ] as const)('explains the failure %i', async (code, message) => {
    const page = await open()
    await press(page)

    browser.fail(code)

    await vi.waitFor(() => expect(alerts(page)).toHaveLength(1))
    expect(alerts(page)[0]).toContain(message)
    expect(alerts(page)[0]).not.toContain('text from the browser')
    expect(places.requests.put).not.toHaveBeenCalled()
  })

  test('explains that the browser cannot do it', async () => {
    removeGeolocation()
    removeGeolocation = installGeolocation(undefined)
    const page = await open()

    await button(page, USE).trigger('click')

    await vi.waitFor(() => expect(alerts(page)).toHaveLength(1))
    expect(alerts(page)[0]).toContain('Dieser Browser kann keinen Standort ermitteln.')
  })
})

describe('typing coordinates', () => {
  async function submit(page: Page, lat: string, lon: string) {
    await field(page, 'Breitengrad').setValue(lat)
    await field(page, 'Längengrad').setValue(lon)
    await page.get('form').trigger('submit')
    await flushPromises()
  }

  test('explains the allowed range of both fields', async () => {
    const page = await open()

    expect(description(page, 'Breitengrad')).toContain('Zwischen -90 und 90')
    expect(description(page, 'Längengrad')).toContain('Zwischen -180 und 180')
  })

  test('names both mistakes and focuses the first field', async () => {
    const page = await open()

    await submit(page, '', '200')

    expect(description(page, 'Breitengrad')).toContain('Bitte gib den Breitengrad ein.')
    expect(description(page, 'Längengrad')).toContain('Der Längengrad ist eine Zahl zwischen -180 und 180.')
    expect(field(page, 'Breitengrad').attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(field(page, 'Breitengrad').element)
    expect(places.requests.put).not.toHaveBeenCalled()
  })

  test('focuses the second field when only that one is wrong', async () => {
    const page = await open()

    await submit(page, '52', 'east')

    expect(document.activeElement).toBe(field(page, 'Längengrad').element)
  })

  test('saves them, empties the fields and says so', async () => {
    const page = await open()

    await submit(page, '52,41', '12,53')

    await announcesSaved(page)
    expect(places.requests.put).toHaveBeenCalledWith({ lat: 52.41, lon: 12.53 })
    expect((field(page, 'Breitengrad').element as HTMLInputElement).value).toBe('')
    expect((field(page, 'Längengrad').element as HTMLInputElement).value).toBe('')
    expect(section(page, DISTANCE).text()).toContain(SAVED)
  })

  test('shows a failure at the form and keeps what was typed', async () => {
    const page = await open()
    places.failOnce('put', 500, 'internal')

    await submit(page, '52,41', '12,53')

    await vi.waitFor(() => expect(alerts(page)).toHaveLength(1))
    expect(section(page, FORM).get('[role="alert"]').text()).toContain('Der Server hat gerade ein Problem')
    expect((field(page, 'Breitengrad').element as HTMLInputElement).value).toBe('52,41')
    expect(formStatus(page)).toBe('')
  })
})

describe('deleting the location', () => {
  const dialog = (page: Page) => page.get('dialog')

  async function askToDelete() {
    places.seed(ANNS_PLACE, BENS_PLACE)
    const page = await open()
    await button(page, 'Standort löschen').trigger('click')
    await vi.waitFor(() => expect((dialog(page).element as HTMLDialogElement).open).toBe(true))
    return page
  }

  const pressInDialog = (page: Page, text: string) =>
    dialog(page).findAll('button').find(candidate => candidate.text() === text)!.trigger('click')

  test('asks first', async () => {
    const page = await askToDelete()

    expect(dialog(page).text()).toContain('Dein gespeicherter Standort wird entfernt.')
    // The harmless choice gets the focus.
    expect(dialog(page).get('button').text()).toBe('Abbrechen')
    expect(dialog(page).get('button').attributes('autofocus')).toBeDefined()
    expect(places.requests.delete).not.toHaveBeenCalled()
  })

  test('keeps it after "cancel" and returns the focus', async () => {
    const page = await askToDelete()

    await pressInDialog(page, 'Abbrechen')

    await vi.waitFor(() => expect(page.find('dialog').exists()).toBe(false))
    expect(document.activeElement).toBe(button(page, 'Standort löschen').element)
    expect(places.requests.delete).not.toHaveBeenCalled()
  })

  test('returns to the waiting state and moves the focus there', async () => {
    const page = await askToDelete()

    await pressInDialog(page, 'Ja, löschen')

    await shows(page, 'Es fehlt noch dein Standort.')
    expect(section(page, DISTANCE).text()).toContain(NOTHING_SAVED)
    expect(section(page, DISTANCE).text()).toContain('Standort gelöscht.')
    expect(page.text()).not.toContain('voneinander entfernt')
    expect(page.find('dialog').exists()).toBe(false)
    await vi.waitFor(() => expect(document.activeElement).toBe(section(page, DISTANCE).get('h2').element))
  })

  test('no longer says at the form that a location was saved', async () => {
    places.seed(BENS_PLACE)
    const page = await open()
    await field(page, 'Breitengrad').setValue('52,41')
    await field(page, 'Längengrad').setValue('12,53')
    await page.get('form').trigger('submit')
    await announcesSaved(page)

    await button(page, 'Standort löschen').trigger('click')
    await vi.waitFor(() => expect((dialog(page).element as HTMLDialogElement).open).toBe(true))
    await pressInDialog(page, 'Ja, löschen')

    await shows(page, 'Standort gelöscht.')
    expect(formStatus(page)).toBe('')
  })

  test('stays open and says so when it fails', async () => {
    const page = await askToDelete()
    places.failOnce('delete', 500, 'internal')

    await pressInDialog(page, 'Ja, löschen')

    await vi.waitFor(() => expect(dialog(page).find('[role="alert"]').exists()).toBe(true))
    expect((dialog(page).element as HTMLDialogElement).open).toBe(true)
    expect(page.text()).toContain('500 km voneinander entfernt')
  })
})

describe('coming back to the page', () => {
  test('shows the partner\'s location and keeps what is being typed', async () => {
    places.seed(ANNS_PLACE)
    const page = await open()
    await field(page, 'Breitengrad').setValue('51')
    places.seed(ANNS_PLACE, BENS_PLACE)

    window.dispatchEvent(new Event('focus'))

    await shows(page, '500 km voneinander entfernt')
    expect((field(page, 'Breitengrad').element as HTMLInputElement).value).toBe('51')
  })
})

describe('live updates', () => {
  test('show the location of the partner as soon as it is saved', async () => {
    places.seed(ANNS_PLACE)
    const page = await open()
    expect(page.text()).not.toContain('voneinander entfernt')

    places.seed(ANNS_PLACE, BENS_PLACE)
    await useLiveStore().dispatch('locations.changed')

    await shows(page, '500 km voneinander entfernt')
    await vi.waitFor(() => expect(leaflet.markers()).toHaveLength(3))
  })

  test('are not listened to after the page was left', async () => {
    const page = await open()
    page.unmount()
    places.requests.get.mockClear()

    await useLiveStore().dispatch('locations.changed')

    expect(places.requests.get).not.toHaveBeenCalled()
  })

  test('leave the other signals alone', async () => {
    await open()
    places.requests.get.mockClear()

    await useLiveStore().dispatch('dates.changed')

    expect(places.requests.get).not.toHaveBeenCalled()
  })
})
