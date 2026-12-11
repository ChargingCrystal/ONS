import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { fakeLeaflet } from '../../composables/__tests__/fake-leaflet'
import LocationMap from '../LocationMap.vue'

// Leaflet is loaded by loadLeaflet() in the browser only. The tests hand over a stand-in.
const fakes = vi.hoisted(() => ({ load: undefined as unknown as () => Promise<unknown> }))
mockNuxtImport('loadLeaflet', () => () => fakes.load())

enableAutoUnmount(afterEach)

const ann = { lat: 52.41, lon: 12.53 }
const ben = { lat: 52.09, lon: 5.12 }
const middle = { lat: 52.3, lon: 8.83 }

let map: ReturnType<typeof fakeLeaflet>

beforeEach(async () => {
  map = fakeLeaflet()
  fakes.load = async () => map.leaflet
  await useNuxtApp().$i18n.setLocale('de')
})

type Props = { mine: typeof ann | null, partner: typeof ann | null, midpoint: typeof ann | null }

// The route decides the language, like in the app.
async function show(props: Props, route = '/map') {
  const wrapper = await mountSuspended(LocationMap, { props, route, attachTo: document.body })
  await vi.waitFor(() => expect(map.maps).toHaveLength(1))
  await flushPromises()
  return wrapper
}

const both: Props = { mine: ann, partner: ben, midpoint: middle }

describe('the map', () => {
  test('is drawn into its container and loads Leaflet only when it is shown', async () => {
    const load = vi.fn(async () => map.leaflet)
    fakes.load = load
    expect(load).not.toHaveBeenCalled()

    const wrapper = await show(both)

    expect(load).toHaveBeenCalledTimes(1)
    expect(wrapper.element.contains(map.maps[0]!.element)).toBe(true)
    expect(wrapper.get('h2').text()).toBe('Karte')
  })

  test('uses OpenStreetMap tiles and names their source', async () => {
    await show(both)

    expect(map.tileLayers).toHaveLength(1)
    expect(map.tileLayers[0]!.url).toBe('https://tile.openstreetmap.org/{z}/{x}/{y}.png')
    const attribution = map.tileLayers[0]!.options.attribution!
    expect(attribution).toContain('OpenStreetMap')
    expect(attribution).toContain('https://www.openstreetmap.org/copyright')
    expect(attribution).toContain('contributors')
  })

  test('shows both places and the midpoint at the values it was given', async () => {
    await show(both)

    expect(map.markers().map(marker => marker.latlng)).toEqual([[52.41, 12.53], [52.09, 5.12], [52.3, 8.83]])
  })

  test('draws a line between the two places', async () => {
    await show(both)

    expect(map.lines().map(line => line.latlngs)).toEqual([[[52.41, 12.53], [52.09, 5.12]]])
  })

  test('fits both places, with a limit for the zoom', async () => {
    await show(both)

    const [fit] = map.maps
    expect(fit!.fitBounds).toHaveBeenCalledTimes(1)
    expect(fit!.fitBounds.mock.calls[0]![0]).toEqual([[52.09, 5.12], [52.41, 12.53]])
    expect(fit!.fitBounds.mock.calls[0]![1]).toMatchObject({ maxZoom: expect.any(Number) })
    expect(fit!.setView).not.toHaveBeenCalled()
  })

  test.each([
    ['the own place', { mine: ann, partner: null, midpoint: null }, [52.41, 12.53], ['Dein Standort']],
    ['the other place', { mine: null, partner: ben, midpoint: null }, [52.09, 5.12], ['Standort der zweiten Person']],
  ])('shows only %s when the other one is missing', async (_name, props, center, labels) => {
    await show(props)

    expect(map.markers().map(marker => map.labelOf(marker))).toEqual(labels)
    expect(map.lines()).toEqual([])
    const [only] = map.maps
    expect(only!.setView.mock.calls[0]![0]).toEqual(center)
    expect(only!.fitBounds).not.toHaveBeenCalled()
  })

  test('does not pan with one finger on a phone, so that the page can still be scrolled', async () => {
    map = fakeLeaflet({ mobile: true })
    fakes.load = async () => map.leaflet

    await show(both)

    expect(map.maps[0]!.options).toMatchObject({ dragging: false, scrollWheelZoom: false })
  })

  test('can be dragged with a mouse, but does not zoom while the page is scrolled', async () => {
    await show(both)

    expect(map.maps[0]!.options).toMatchObject({ dragging: true, scrollWheelZoom: false })
  })

  test('is removed with the component', async () => {
    const wrapper = await show(both)

    wrapper.unmount()

    expect(map.maps[0]!.remove).toHaveBeenCalledTimes(1)
  })

  test('is not created when the component is gone before Leaflet has arrived', async () => {
    let arrive = () => {}
    fakes.load = () => new Promise((resolve) => {
      arrive = () => resolve(map.leaflet)
    })
    const wrapper = await mountSuspended(LocationMap, { props: both, attachTo: document.body })

    wrapper.unmount()
    arrive()
    await flushPromises()

    expect(map.maps).toHaveLength(0)
  })
})

describe('the markers', () => {
  test('are labelled and reachable by keyboard', async () => {
    await show(both)

    expect(map.markers().map(marker => map.labelOf(marker)))
      .toEqual(['Dein Standort', 'Standort der zweiten Person', 'Mittelpunkt'])
    expect(map.markers().map(marker => marker.options.title))
      .toEqual(['Dein Standort', 'Standort der zweiten Person', 'Mittelpunkt'])
    expect(map.markers().every(marker => marker.options.keyboard !== false)).toBe(true)
  })

  // The default marker images are not found after bundling. Own icons need no image files.
  test('are drawn as own icons, not as the default image', async () => {
    await show(both)

    const icons = map.markers().map(marker => marker.options.icon)
    expect(icons.every(Boolean)).toBe(true)
    expect(new Set(icons.map(icon => icon!.options.className)).size).toBe(3)
    expect(icons.every(icon => !/<img|url\(/.test(icon!.options.html ?? ''))).toBe(true)
  })
})

describe('the text around the map', () => {
  test('lists what the markers mean', async () => {
    const wrapper = await show(both)

    expect(wrapper.findAll('li').map(item => item.text()))
      .toEqual(['Dein Standort', 'Standort der zweiten Person', 'Mittelpunkt'])
  })

  test('lists only what is on the map', async () => {
    const wrapper = await show({ mine: ann, partner: null, midpoint: null })

    expect(wrapper.findAll('li').map(item => item.text())).toEqual(['Dein Standort'])
  })

  test('says that distance and midpoint are also given as text', async () => {
    const wrapper = await show(both)

    expect(wrapper.text()).toContain('Entfernung und Mittelpunkt stehen auch als Text unter der Karte.')
  })

  test('gives the map a name', async () => {
    const wrapper = await show(both)

    expect(wrapper.get('[role="group"]').attributes('aria-label')).toBe('Karte mit euren Standorten')
  })

  test('translates the zoom buttons', async () => {
    await show(both)

    expect(map.zoomControls).toEqual([{ zoomInTitle: 'Vergrößern', zoomOutTitle: 'Verkleinern' }])
  })

  test('follows the language', async () => {
    const wrapper = await show(both, '/en/map')

    expect(wrapper.get('h2').text()).toBe('Map')
    expect(wrapper.findAll('li').map(item => item.text()))
      .toEqual(['Your location', 'Your partner’s location', 'Midpoint'])
    expect(map.zoomControls).toEqual([{ zoomInTitle: 'Zoom in', zoomOutTitle: 'Zoom out' }])
  })

  test('is available in Dutch', async () => {
    const wrapper = await show(both, '/nl/map')

    expect(wrapper.get('h2').text()).toBe('Kaart')
    expect(map.zoomControls[0]!.zoomInTitle).toBeTruthy()
  })
})

describe('loading', () => {
  test('says that the map is loading', async () => {
    fakes.load = () => new Promise(() => {})

    const wrapper = await mountSuspended(LocationMap, { props: both, attachTo: document.body })

    expect(wrapper.get('[role="status"]').text()).toBe('Die Karte wird geladen …')
  })

  test('says so when the map cannot be loaded, and keeps the text alternative', async () => {
    fakes.load = async () => {
      throw new Error('chunk failed')
    }

    const wrapper = await mountSuspended(LocationMap, { props: both, attachTo: document.body })
    await vi.waitFor(() => expect(wrapper.text()).toContain('Die Karte konnte nicht geladen werden.'))

    expect(wrapper.text()).toContain('Entfernung und Mittelpunkt gibt es weiterhin als Text.')
    expect(wrapper.text()).not.toContain('Die Karte wird geladen')
    expect(map.maps).toHaveLength(0)
  })
})

describe('updating', () => {
  test('keeps the view when nothing changed', async () => {
    const wrapper = await show(both)
    const [shown] = map.maps

    await wrapper.setProps({ mine: { ...ann }, partner: { ...ben }, midpoint: { ...middle } })
    await flushPromises()

    expect(shown!.fitBounds).toHaveBeenCalledTimes(1)
    expect(map.markers()).toHaveLength(3)
    expect(map.maps).toHaveLength(1)
  })

  test('moves the markers and fits the new places when a place changes', async () => {
    const wrapper = await show(both)

    await wrapper.setProps({ partner: { lat: 48.14, lon: 11.58 }, midpoint: { lat: 50.3, lon: 12.0 } })
    await flushPromises()

    expect(map.maps).toHaveLength(1)
    expect(map.markers().map(marker => marker.latlng)).toEqual([[52.41, 12.53], [48.14, 11.58], [50.3, 12.0]])
    expect(map.maps[0]!.fitBounds).toHaveBeenCalledTimes(2)
    expect(map.maps[0]!.fitBounds.mock.calls[1]![0]).toEqual([[48.14, 11.58], [52.41, 12.53]])
  })

  test('shows only the remaining place when the other one is deleted', async () => {
    const wrapper = await show(both)

    await wrapper.setProps({ partner: null, midpoint: null })
    await flushPromises()

    expect(map.markers().map(marker => map.labelOf(marker))).toEqual(['Dein Standort'])
    expect(map.lines()).toEqual([])
    expect(map.maps[0]!.setView).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('li')).toHaveLength(1)
  })
})
