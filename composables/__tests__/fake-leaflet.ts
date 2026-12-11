import { vi } from 'vitest'

// A stand-in for the parts of Leaflet that components/LocationMap.vue uses. It records what the
// component asks for, so tests can state what the map shows without a real map.
// It lives in a __tests__ folder, so Nuxt does not auto-import it.

type LatLng = [number, number]

export interface FakeMarker {
  latlng: LatLng
  options: { title?: string, keyboard?: boolean, icon?: { options: { html?: string, className?: string } } }
}

export interface FakeTileLayer {
  url: string
  options: { attribution?: string, maxZoom?: number }
}

export function fakeLeaflet({ mobile = false } = {}) {
  const maps: FakeMap[] = []
  const tileLayers: FakeTileLayer[] = []
  const zoomControls: { zoomInTitle?: string, zoomOutTitle?: string }[] = []

  class FakeMap {
    fitBounds = vi.fn()
    setView = vi.fn()
    remove = vi.fn()
    attributionControl = { setPrefix: vi.fn() }
    constructor(readonly element: HTMLElement, readonly options: Record<string, unknown>) {
      maps.push(this)
    }
  }

  class FakeGroup {
    layers: (FakeMarker | { latlngs: LatLng[] })[] = []
    addTo() {
      return this
    }

    clearLayers() {
      this.layers = []
    }
  }

  const groups: FakeGroup[] = []

  const leaflet = {
    Browser: { mobile },
    map: (element: HTMLElement, options: Record<string, unknown>) => new FakeMap(element, options),
    tileLayer: (url: string, options: FakeTileLayer['options']) => {
      tileLayers.push({ url, options })
      return { addTo: vi.fn() }
    },
    control: {
      zoom: (options: { zoomInTitle?: string, zoomOutTitle?: string }) => {
        zoomControls.push(options)
        return { addTo: vi.fn() }
      },
    },
    layerGroup: () => {
      const group = new FakeGroup()
      groups.push(group)
      return group
    },
    divIcon: (options: { html?: string, className?: string }) => ({ options }),
    marker: (latlng: LatLng, options: FakeMarker['options']) => {
      const marker: FakeMarker & { addTo: (group: FakeGroup) => FakeMarker } = {
        latlng,
        options,
        addTo(group) {
          group.layers.push(marker)
          return marker
        },
      }
      return marker
    },
    polyline: (latlngs: LatLng[]) => {
      const line = { latlngs, addTo: (group: FakeGroup) => group.layers.push(line) }
      return line
    },
  }

  return {
    leaflet,
    maps,
    tileLayers,
    zoomControls,
    // What the map shows right now: the markers and lines of the newest group.
    markers: () => (groups.at(-1)?.layers ?? []).filter((layer): layer is FakeMarker => 'latlng' in layer),
    lines: () => (groups.at(-1)?.layers ?? []).filter(layer => 'latlngs' in layer) as { latlngs: LatLng[] }[],
    // The text of one marker as a screen reader gets it.
    labelOf: (marker: FakeMarker) => (marker.options.icon?.options.html ?? '').replace(/<[^>]*>/g, '').trim(),
  }
}
