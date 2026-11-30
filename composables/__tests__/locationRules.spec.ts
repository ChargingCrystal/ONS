import { describe, expect, test } from 'vitest'
import { updateLocationRequestSchema } from '../../shared/api-contract'
import {
  coordinateFromInput,
  distanceToShow,
  formatDegrees,
  latitudeError,
  longitudeError,
  openStreetMapUrl,
  roundCoordinate,
} from '../locationRules'

describe('reading typed coordinates', () => {
  test.each([
    ['52.41', 52.41],
    ['52,41', 52.41],
    ['  52.41  ', 52.41],
    ['-33.9', -33.9],
    ['+5', 5],
    ['0', 0],
    ['.5', 0.5],
    ['12.', 12],
  ])('accepts %j', (text, value) => {
    expect(coordinateFromInput(text)).toBe(value)
  })

  test.each(['', '  ', 'north', '52°', '52.41.1', '1,234.5', '1e3', 'NaN', 'Infinity', '0x10', '- 5'])('rejects %j', (text) => {
    expect(coordinateFromInput(text)).toBeUndefined()
  })
})

describe.each([
  ['latitude', latitudeError, 90, 'errors.form.latitudeRequired', 'errors.form.latitudeInvalid'],
  ['longitude', longitudeError, 180, 'errors.form.longitudeRequired', 'errors.form.longitudeInvalid'],
] as const)('the %s', (_name, check, limit, required, invalid) => {
  test.each([`${limit}`, `-${limit}`, '0', '12,5'])('accepts %j', (text) => {
    expect(check(text)).toBeUndefined()
  })

  test.each(['', '   '])('has to be entered (%j)', (text) => {
    expect(check(text)).toBe(required)
  })

  test.each([`${limit}.01`, `-${limit}.01`, '1000', 'abc'])('rejects %j', (text) => {
    expect(check(text)).toBe(invalid)
  })
})

describe('agreement with the contract', () => {
  test.each([
    [90, 180],
    [-90, -180],
    [90.01, 0],
    [0, 180.01],
    [-91, 0],
    [0, -181],
  ])('latitude %f and longitude %f', (lat, lon) => {
    const accepted = updateLocationRequestSchema.safeParse({ lat, lon }).success
    const passes = latitudeError(String(lat)) === undefined && longitudeError(String(lon)) === undefined

    expect(passes).toBe(accepted)
  })
})

// Two decimals are about one kilometre: enough for a long distance, and less to give away.
describe('rounding before saving', () => {
  test.each([
    [52.412345, 52.41],
    [12.535, 12.54],
    [-33.86785, -33.87],
    [179.999, 180],
    [-89.999, -90],
    [5, 5],
  ])('turns %f into %f', (value, rounded) => {
    expect(roundCoordinate(value)).toBe(rounded)
  })
})

describe('the distance on screen', () => {
  test.each([
    [1, 1],
    [1.4, 1],
    [500.5, 501],
    [8123.49, 8123],
  ])('shows %f km as whole kilometres', (km, shown) => {
    expect(distanceToShow(km)).toBe(shown)
  })

  // The saved places are only exact to about a kilometre.
  test.each([0, 0.4, 0.99])('shows no number for %f km', (km) => {
    expect(distanceToShow(km)).toBeUndefined()
  })
})

describe('the midpoint', () => {
  test('opens in OpenStreetMap with a marker, rounded like the saved places', () => {
    expect(openStreetMapUrl({ lat: 52.30123, lon: 8.83456 }))
      .toBe('https://www.openstreetmap.org/?mlat=52.3&mlon=8.83#map=8/52.3/8.83')
  })

  test('keeps the sign south and west of zero', () => {
    expect(openStreetMapUrl({ lat: -33.9, lon: -70.65 }))
      .toBe('https://www.openstreetmap.org/?mlat=-33.9&mlon=-70.65#map=8/-33.9/-70.65')
  })

  test.each([
    ['de-DE', '52,30°'],
    ['en-GB', '52.30°'],
    ['nl-NL', '52,30°'],
  ])('is written in the form of %s', (locale, expected) => {
    expect(formatDegrees(52.30123, locale)).toBe(expected)
  })
})
