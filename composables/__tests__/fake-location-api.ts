import { registerEndpoint } from '@nuxt/test-utils/runtime'
import { createError, readBody, setResponseStatus, type H3Event } from 'h3'
import { vi } from 'vitest'
import type { LocationResponse } from '../../shared/api-contract'
import { ANN, BEN, SPACE_ID } from './fake-space-api'

// An in-memory stand-in for the location routes, seen by Ann.
// It lives in a __tests__ folder, so Nuxt does not auto-import it.

type Action = 'get' | 'put' | 'delete'
type Partner = LocationResponse['partners'][number]

export const ANNS_PLACE: Partner = { user_id: ANN, lat: 52.41, lon: 12.53 }
export const BENS_PLACE: Partner = { user_id: BEN, lat: 52.09, lon: 5.12 }

// Registers the routes. Call remove() after the test.
export function fakeLocationApi() {
  const failures = new Map<Action, { status: number, code: string }[]>()
  const holds = new Map<Action, Promise<void>[]>()
  const removals: (() => void)[] = []
  let rows: Partner[] = []

  const backend = {
    // One spy per action. put receives the request body.
    requests: { get: vi.fn(), put: vi.fn(), delete: vi.fn() },
    // What the API derives once both have a location. The real API calculates it.
    derived: {
      distanceKm: 500.4 as number,
      midpoint: { lat: 52.30123, lon: 8.83456 } as LocationResponse['midpoint'],
    },
    seed(...partners: Partner[]) {
      rows = partners.map(partner => ({ ...partner }))
    },
    stored() {
      return rows
    },
    // The next request of this kind fails the way the API reports errors.
    failOnce(action: Action, status: number, code: string) {
      failures.set(action, [...(failures.get(action) ?? []), { status, code }])
    },
    // $fetch repeats a failed GET once, so loading only fails if both attempts do.
    failLoading(status = 500, code = 'internal') {
      backend.failOnce('get', status, code)
      backend.failOnce('get', status, code)
    },
    // Holds back the next answer of this kind until the returned function is called.
    holdNext(action: Action) {
      let release = () => {}
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      holds.set(action, [...(holds.get(action) ?? []), gate])
      return release
    },
    remove() {
      removals.forEach(remove => remove())
    },
  }

  function on(action: Action, method: 'GET' | 'PUT' | 'DELETE', respond: (event: H3Event, body: any) => unknown) {
    removals.push(registerEndpoint('/api/location', {
      method,
      handler: async (event) => {
        const body = method === 'PUT' ? await readBody(event) : undefined
        backend.requests[action](body)
        const failure = failures.get(action)?.shift()
        if (failure) {
          throw createError({ statusCode: failure.status, data: { code: failure.code } })
        }
        const gate = holds.get(action)?.shift()
        // A held answer shows the state at the time of the request, not of the release.
        const response = structuredClone(respond(event, body))
        await gate
        return response
      },
    }))
  }

  on('get', 'GET', () => {
    const both = rows.length === 2
    return {
      partners: rows,
      distanceKm: both ? backend.derived.distanceKm : null,
      midpoint: both ? backend.derived.midpoint : null,
    }
  })

  on('put', 'PUT', (_event, body) => {
    const mine = { user_id: ANN, lat: body.lat, lon: body.lon }
    rows = [mine, ...rows.filter(row => row.user_id !== ANN)]
    return { ...mine, space_id: SPACE_ID }
  })

  on('delete', 'DELETE', (event) => {
    rows = rows.filter(row => row.user_id !== ANN)
    setResponseStatus(event, 204)
    return null
  })

  return backend
}
