import { describe, expect, test } from 'vitest'
import {
  MAX_FIT_ZOOM,
  SINGLE_PLACE_ZOOM,
  mapLine,
  mapPoints,
  mapSignature,
  mapView,
  markerLabelKey,
} from '../mapRules'

const ann = { lat: 52.41, lon: 12.53 }
const ben = { lat: 52.09, lon: 5.12 }
const middle = { lat: 52.3, lon: 8.83 }

describe('mapPoints', () => {
  test('lists the own place, the other place and the midpoint in this order', () => {
    expect(mapPoints({ mine: ann, partner: ben, midpoint: middle })).toEqual([
      { kind: 'mine', ...ann },
      { kind: 'partner', ...ben },
      { kind: 'midpoint', ...middle },
    ])
  })

  test.each([
    ['only the own place', { mine: ann, partner: null, midpoint: null }, ['mine']],
    ['only the other place', { mine: null, partner: ben, midpoint: null }, ['partner']],
    ['no place', { mine: null, partner: null, midpoint: null }, []],
    // Two places on opposite sides of the earth have no single midpoint.
    ['both places without a midpoint', { mine: ann, partner: ben, midpoint: null }, ['mine', 'partner']],
  ])('shows what is known: %s', (_name, places, kinds) => {
    expect(mapPoints(places).map(point => point.kind)).toEqual(kinds)
  })

  // A midpoint of one place would be a guess.
  test('never shows a midpoint without both places', () => {
    expect(mapPoints({ mine: ann, partner: null, midpoint: middle }).map(point => point.kind)).toEqual(['mine'])
  })

  test('does not change the values the server sent', () => {
    const [first] = mapPoints({ mine: { lat: 52.41, lon: 12.53 }, partner: null, midpoint: null })

    expect(first).toEqual({ kind: 'mine', lat: 52.41, lon: 12.53 })
  })
})

describe('mapLine', () => {
  test('connects the own place with the other one', () => {
    expect(mapLine(mapPoints({ mine: ann, partner: ben, midpoint: middle }))).toEqual([ann, ben])
  })

  test.each([
    ['only the own place', { mine: ann, partner: null, midpoint: null }],
    ['only the other place', { mine: null, partner: ben, midpoint: null }],
    ['nothing', { mine: null, partner: null, midpoint: null }],
  ])('has no line with %s', (_name, places) => {
    expect(mapLine(mapPoints(places))).toBeUndefined()
  })
})

describe('mapView', () => {
  test('has nothing to show without a place', () => {
    expect(mapView([])).toEqual({ kind: 'none' })
  })

  test('centres on a single place with a fixed zoom, because there is nothing to fit', () => {
    expect(mapView(mapPoints({ mine: ann, partner: null, midpoint: null })))
      .toEqual({ kind: 'point', center: ann, zoom: SINGLE_PLACE_ZOOM })
  })

  test('fits both places, south-west corner first', () => {
    expect(mapView(mapPoints({ mine: ann, partner: ben, midpoint: middle }))).toEqual({
      kind: 'bounds',
      bounds: [[52.09, 5.12], [52.41, 12.53]],
    })
  })

  test('also fits places that lie in the southern or western half', () => {
    const view = mapView(mapPoints({
      mine: { lat: -33.87, lon: 151.21 },
      partner: { lat: -41.29, lon: 174.78 },
      midpoint: null,
    }))

    expect(view).toEqual({ kind: 'bounds', bounds: [[-41.29, 151.21], [-33.87, 174.78]] })
  })

  // Two people in the same town. The map zoom then stops at MAX_FIT_ZOOM, so it never zooms
  // further than the rounded places allow.
  test('gives bounds of zero size for two equal places', () => {
    const view = mapView(mapPoints({ mine: ann, partner: ann, midpoint: ann }))

    expect(view).toEqual({ kind: 'bounds', bounds: [[52.41, 12.53], [52.41, 12.53]] })
  })

  test('has sensible zoom limits', () => {
    expect(SINGLE_PLACE_ZOOM).toBeLessThanOrEqual(MAX_FIT_ZOOM)
    expect(MAX_FIT_ZOOM).toBeLessThan(15)
  })
})

describe('mapSignature', () => {
  test('is the same for the same places, whatever objects carry them', () => {
    const first = mapSignature(mapPoints({ mine: { ...ann }, partner: { ...ben }, midpoint: { ...middle } }))
    const second = mapSignature(mapPoints({ mine: { ...ann }, partner: { ...ben }, midpoint: { ...middle } }))

    expect(first).toBe(second)
  })

  test.each([
    ['moves', { mine: { lat: 52.42, lon: 12.53 }, partner: ben, midpoint: middle }],
    ['disappears', { mine: ann, partner: null, midpoint: null }],
    ['swaps with the other place', { mine: ben, partner: ann, midpoint: middle }],
  ])('differs when a place %s', (_name, places) => {
    const before = mapSignature(mapPoints({ mine: ann, partner: ben, midpoint: middle }))

    expect(mapSignature(mapPoints(places))).not.toBe(before)
  })

  test('is empty for no place', () => {
    expect(mapSignature([])).toBe('')
  })
})

describe('markerLabelKey', () => {
  test.each([
    ['mine', 'location.map.mine'],
    ['partner', 'location.map.partner'],
    ['midpoint', 'location.map.midpoint'],
  ] as const)('names the %s marker with a text', (kind, key) => {
    expect(markerLabelKey(kind)).toBe(key)
  })
})
