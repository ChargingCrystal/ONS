import { getValidatedQuery, setResponseHeader } from 'h3'
import { z } from 'zod'
import { currentWeatherSchema, type CurrentWeather, type WeatherResponse } from '../../shared/api-contract'
import { roundCoordinate } from '../../shared/location-precision'
import { defineApiHandler } from '../utils/api-error'
import { client, result } from '../utils/backend'
import { externalCacheKey, fetchExternalJson, readExternalCache, writeExternalCache } from '../utils/external-data'

const noQuery = z.strictObject({})
const weatherMembersSchema = z.array(z.object({
  user_id: z.uuid(),
  lat: z.number().min(-90).max(90).nullable(),
  lon: z.number().min(-180).max(180).nullable(),
})).max(2)
const openMeteoResponseSchema = z.object({
  current: z.object({ temperature_2m: z.number(), weather_code: z.number().int() }),
}).transform(({ current }) => ({
  temperatureC: current.temperature_2m,
  weatherCode: current.weather_code,
})).pipe(currentWeatherSchema)

async function loadWeather(db: ReturnType<typeof client>, lat: number, lon: number, key: string) {
  const cached = await readExternalCache(db, 'weather', key, currentWeatherSchema)
  if (cached) return cached

  const url = new URL('https://api.open-meteo.com/v1/forecast')
  url.search = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current: 'temperature_2m,weather_code',
    temperature_unit: 'celsius',
  }).toString()
  const weather = await fetchExternalJson(url, openMeteoResponseSchema)
  await writeExternalCache(db, 'weather', key, weather)
  return weather
}

export default defineApiHandler(async (event): Promise<WeatherResponse> => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const db = client(event)
  await getValidatedQuery(event, noQuery.parse)
  const members = weatherMembersSchema.parse(result(await db.rpc('weather_members')) ?? [])
  const forecasts = new Map<string, Promise<CurrentWeather>>()

  return { members: await Promise.all(members.map(async member => {
    if (member.lat === null || member.lon === null) return { userId: member.user_id, weather: null }

    const lat = roundCoordinate(member.lat)
    const lon = roundCoordinate(member.lon)
    const key = externalCacheKey(lat, lon)
    let weather = forecasts.get(key)
    if (!weather) {
      weather = loadWeather(db, lat, lon, key)
      forecasts.set(key, weather)
    }
    return { userId: member.user_id, weather: await weather }
  })) }
})
