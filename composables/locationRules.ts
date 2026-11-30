// Checks and conversions for locations (F6). The API checks the ranges again.
// A test compares both checks with the schema in shared/api-contract.ts.

// Two decimals are about one kilometre. That is enough for a long distance,
// and less is given away than with the exact position.
const COORDINATE_DECIMALS = 2

// A plain decimal number with a point or a comma, for example "52.41" or "-3,5".
const decimalShape = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/

// Returns undefined if the text is no plain decimal number.
export function coordinateFromInput(text: string) {
  const trimmed = text.trim()
  return decimalShape.test(trimmed) ? Number(trimmed.replace(',', '.')) : undefined
}

function coordinateError(text: string, limit: number, requiredKey: string, invalidKey: string) {
  if (!text.trim()) {
    return requiredKey
  }
  const value = coordinateFromInput(text)
  return value === undefined || Math.abs(value) > limit ? invalidKey : undefined
}

export function latitudeError(text: string) {
  return coordinateError(text, 90, 'errors.form.latitudeRequired', 'errors.form.latitudeInvalid')
}

export function longitudeError(text: string) {
  return coordinateError(text, 180, 'errors.form.longitudeRequired', 'errors.form.longitudeInvalid')
}

export function roundCoordinate(value: number) {
  const factor = 10 ** COORDINATE_DECIMALS
  return Math.round(value * factor) / factor
}

// Whole kilometres. Undefined below one kilometre: the saved places are not exact enough.
export function distanceToShow(km: number) {
  return km < 1 ? undefined : Math.round(km)
}

// A map page with a marker at this place. Opening it sends the place to OpenStreetMap.
export function openStreetMapUrl(place: { lat: number, lon: number }) {
  const lat = roundCoordinate(place.lat)
  const lon = roundCoordinate(place.lon)
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=8/${lat}/${lon}`
}

export function formatDegrees(value: number, locale: string) {
  const format = new Intl.NumberFormat(locale, {
    minimumFractionDigits: COORDINATE_DECIMALS,
    maximumFractionDigits: COORDINATE_DECIMALS,
  })
  return `${format.format(value)}°`
}
