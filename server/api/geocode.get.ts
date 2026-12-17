import { getValidatedQuery, setResponseHeader } from 'h3'
import { z } from 'zod'
import { geocodeQuerySchema, geocodeResponseSchema } from '../../shared/api-contract'
import { roundCoordinate } from '../../shared/location-precision'
import { defineApiHandler, toApiError } from '../utils/api-error'
import { client, result } from '../utils/backend'
import { externalCacheKey, fetchExternalJson, readExternalCache, writeExternalCache } from '../utils/external-data'

const coordinate = z.string().regex(/^-?\d+(?:\.\d+)?$/).transform(Number)
const nominatimResponseSchema = z.array(z.object({
  display_name: z.string().trim().min(1).max(1000),
  lat: coordinate.pipe(z.number().min(-90).max(90)),
  lon: coordinate.pipe(z.number().min(-180).max(180)),
})).max(5)
const userAgent = 'Ons-Couple-Planner/1.0 (+https://ons-theta.vercel.app/)'
const maxPermitWaitMs = 5000

export default defineApiHandler(async event => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const db = client(event)
  const { q } = await getValidatedQuery(event, geocodeQuerySchema.parse)
  const query = q.replace(/\s+/g, ' ')
  const { nominatimSearchUrl } = useRuntimeConfig(event)
  const key = externalCacheKey(nominatimSearchUrl, query.toLowerCase())
  const cached = await readExternalCache(db, 'geocode', key, geocodeResponseSchema)
  if (cached) return cached

  const endpoint = URL.canParse(nominatimSearchUrl) ? new URL(nominatimSearchUrl) : null
  if (!endpoint || endpoint.protocol !== 'https:') throw toApiError('upstream_unavailable')

  endpoint.searchParams.set('q', query)
  endpoint.searchParams.set('format', 'jsonv2')
  endpoint.searchParams.set('limit', '5')

  const started = performance.now()
  const permit = result(await db.rpc('acquire_geocode_permit'))
  if (!permit) {
    setResponseHeader(event, 'Retry-After', '1')
    throw toApiError('rate_limited')
  }

  try {
    // Let a delayed permit expire instead of starting too close to the lease deadline.
    if (performance.now() - started > maxPermitWaitMs) throw toApiError('upstream_unavailable')
    const places = await fetchExternalJson(endpoint, nominatimResponseSchema, { 'User-Agent': userAgent })
    const response = { results: places.map(place => ({
      label: place.display_name,
      lat: roundCoordinate(place.lat),
      lon: roundCoordinate(place.lon),
    })) }
    await writeExternalCache(db, 'geocode', key, response)
    return response
  } finally {
    // A failed release keeps the global gate closed until its lease expires.
    try {
      result(await db.rpc('release_geocode_permit', { token: permit }))
    } catch (error) {
      console.error('Could not release the geocoding permit', error)
    }
  }
})
