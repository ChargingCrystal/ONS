// Calculations for the map of both locations (F6). Pure functions, so the map component only draws.
// The coordinates are exactly what the API sent: it has already rounded them to about 1 km.

export interface Place {
  lat: number
  lon: number
}

export type PointKind = 'mine' | 'partner' | 'midpoint'

export interface MapPoint extends Place {
  kind: PointKind
}

export interface KnownPlaces {
  mine: Place | null
  partner: Place | null
  midpoint: Place | null
}

// South-west and north-east corner, as Leaflet expects them.
export type Bounds = [[number, number], [number, number]]

export type MapView =
  | { kind: 'none' }
  | { kind: 'point', center: Place, zoom: number }
  | { kind: 'bounds', bounds: Bounds }

// A single place has nothing to fit, so the map centres on it. Zoom 10 shows a city and its surroundings.
export const SINGLE_PLACE_ZOOM = 10
// Never zoom closer than this when fitting. The places are only accurate to about a kilometre.
export const MAX_FIT_ZOOM = 12

// What gets a marker. The midpoint needs both places: with one place it would be a guess.
export function mapPoints({ mine, partner, midpoint }: KnownPlaces): MapPoint[] {
  const points: MapPoint[] = []
  if (mine) {
    points.push({ kind: 'mine', lat: mine.lat, lon: mine.lon })
  }
  if (partner) {
    points.push({ kind: 'partner', lat: partner.lat, lon: partner.lon })
  }
  if (mine && partner && midpoint) {
    points.push({ kind: 'midpoint', lat: midpoint.lat, lon: midpoint.lon })
  }
  return points
}

// The line between both people, if both are on the map.
export function mapLine(points: MapPoint[]): [Place, Place] | undefined {
  const mine = points.find(point => point.kind === 'mine')
  const partner = points.find(point => point.kind === 'partner')
  if (!mine || !partner) {
    return undefined
  }
  return [{ lat: mine.lat, lon: mine.lon }, { lat: partner.lat, lon: partner.lon }]
}

// How the map should look: where to centre it, or which area to fit.
// The corners are plain minimums and maximums, also for places on both sides of the date line.
export function mapView(points: MapPoint[]): MapView {
  const [first, ...others] = points
  if (!first) {
    return { kind: 'none' }
  }
  if (others.length === 0) {
    return { kind: 'point', center: { lat: first.lat, lon: first.lon }, zoom: SINGLE_PLACE_ZOOM }
  }
  const lats = points.map(point => point.lat)
  const lons = points.map(point => point.lon)
  return {
    kind: 'bounds',
    bounds: [[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]],
  }
}

// Describes the places on the map. It only changes when a place moves, appears or disappears,
// so a refresh with the same places leaves the view where the person put it.
export function mapSignature(points: MapPoint[]) {
  return points.map(point => `${point.kind}:${point.lat},${point.lon}`).join(';')
}

// The text of a marker. It is also what screen readers read.
export function markerLabelKey(kind: PointKind) {
  return `location.map.${kind}`
}
