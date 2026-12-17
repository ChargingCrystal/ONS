import { createHash } from 'node:crypto'
import { z } from 'zod'
import { client, result } from './backend'
import { toApiError } from './api-error'

const upstreamTimeoutMs = 4000
type Database = ReturnType<typeof client>
type Provider = 'geocode' | 'weather'

export function externalCacheKey(...parts: (string | number)[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

export async function readExternalCache<T>(db: Database, provider: Provider, key: string, schema: z.ZodType<T>) {
  const cached = result(await db.rpc('read_external_data_cache', { provider_name: provider, cache_key: key }))
  const parsed = schema.safeParse(cached)
  return parsed.success ? parsed.data : undefined
}

export async function writeExternalCache(db: Database, provider: Provider, key: string, data: object) {
  result(await db.rpc('write_external_data_cache', { provider_name: provider, cache_key: key, response_data: data }))
}

export async function fetchExternalJson<T>(url: URL, schema: z.ZodType<T>, headers?: HeadersInit): Promise<T> {
  try {
    const response = await fetch(url, {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(upstreamTimeoutMs),
    })
    if (response.ok) return schema.parse(await response.json())
  } catch {
    throw toApiError('upstream_unavailable')
  }
  throw toApiError('upstream_unavailable')
}
