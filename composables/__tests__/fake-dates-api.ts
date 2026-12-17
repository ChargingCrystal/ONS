import { registerEndpoint } from '@nuxt/test-utils/runtime'
import { createError, getQuery, readBody, setResponseStatus, type H3Event } from 'h3'
import { vi } from 'vitest'
import type { DateResponse } from '../../shared/api-contract'
import { SPACE_ID } from './fake-space-api'

// An in-memory stand-in for the date routes.
// It lives in a __tests__ folder, so Nuxt does not auto-import it.

type Action = 'list' | 'create' | 'update' | 'delete'

export function dateId(number: number) {
  return `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
}

// A date as the API returns it. The higher the number, the newer the date.
export function aDate(number: number, changes: Partial<DateResponse> = {}): DateResponse {
  return {
    id: dateId(number),
    space_id: SPACE_ID,
    title: `Date ${number}`,
    category: 'movie',
    status: 'planned',
    meeting_at: null,
    created_at: new Date(Date.UTC(2026, 10, 1, 0, number)).toISOString(),
    ...changes,
  }
}

// Registers the routes. Call remove() after the test.
export function fakeDatesApi() {
  const failures = new Map<Action, { status: number, code: string }[]>()
  const holds = new Map<Action, Promise<void>[]>()
  const removals: (() => void)[] = []
  // Ids that already have their own routes.
  const routed = new Set<string>()
  let rows: DateResponse[] = []
  let created = 1000

  const backend = {
    // One spy per action.
    // list receives the query, create the body, update (id, body), delete the id.
    requests: {
      list: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    // Replaces everything that is stored. The newest date comes first, as in the API.
    seed(dates: DateResponse[]) {
      rows = [...dates].sort((a, b) => b.created_at.localeCompare(a.created_at))
      rows.forEach(date => route(date.id))
    },
    // Stores the given number of dates: "Date 1" is the oldest.
    seedMany(count: number) {
      backend.seed(Array.from({ length: count }, (_unused, index) => aDate(index + 1)))
    },
    // What the partner does in the meantime.
    add(date: DateResponse) {
      backend.seed([date, ...rows])
    },
    drop(id: string) {
      rows = rows.filter(date => date.id !== id)
    },
    stored() {
      return rows
    },
    // The next request of this kind fails the way the API reports errors.
    failOnce(action: Action, status: number, code: string) {
      failures.set(action, [...(failures.get(action) ?? []), { status, code }])
    },
    // $fetch repeats a failed GET once, so loading only fails if both attempts do.
    failListing(status = 500, code = 'internal') {
      backend.failOnce('list', status, code)
      backend.failOnce('list', status, code)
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

  async function answer(action: Action, respond: () => unknown) {
    const failure = failures.get(action)?.shift()
    if (failure) {
      throw createError({ statusCode: failure.status, data: { code: failure.code } })
    }
    const gate = holds.get(action)?.shift()
    // A held answer shows the state at the time of the request, not of the release.
    const response = structuredClone(respond())
    await gate
    return response
  }

  function find(id: string) {
    const found = rows.find(date => date.id === id)
    if (!found) {
      throw createError({ statusCode: 404, data: { code: 'not_found' } })
    }
    return found
  }

  // The test server only matches exact paths, so every date gets its own routes.
  function route(id: string) {
    if (routed.has(id)) {
      return
    }
    routed.add(id)
    removals.push(registerEndpoint(`/api/dates/${id}`, {
      method: 'PATCH',
      handler: async (event) => {
        const body = await readBody(event)
        backend.requests.update(id, body)
        return answer('update', () => Object.assign(find(id), body))
      },
    }))
    removals.push(registerEndpoint(`/api/dates/${id}`, {
      method: 'DELETE',
      handler: async (event: H3Event) => {
        backend.requests.delete(id)
        return answer('delete', () => {
          find(id)
          backend.drop(id)
          setResponseStatus(event, 204)
          return null
        })
      },
    }))
  }

  removals.push(registerEndpoint('/api/dates', {
    method: 'GET',
    handler: async (event) => {
      const query = getQuery(event)
      backend.requests.list(query)
      return answer('list', () => {
        const term = String(query.q ?? '').toLowerCase()
        const matching = rows.filter(date => (!query.category || date.category === query.category)
          && (!query.status || date.status === query.status)
          && date.title.toLowerCase().includes(term))
        const offset = Number(query.offset ?? 0)
        return matching.slice(offset, offset + 50)
      })
    },
  }))

  removals.push(registerEndpoint('/api/dates', {
    method: 'POST',
    handler: async (event) => {
      const body = await readBody(event)
      backend.requests.create(body)
      return answer('create', () => {
        created += 1
        const date = aDate(created, body)
        backend.add(date)
        return date
      })
    },
  }))

  return backend
}
