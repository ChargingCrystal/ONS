import { registerEndpoint } from '@nuxt/test-utils/runtime'
import { createError, getQuery, readBody, setResponseStatus } from 'h3'
import { vi } from 'vitest'
import type { PhotosResponse } from '../../shared/api-contract'
import { ANN, SPACE_ID } from './fake-space-api'

// An in-memory stand-in for the photo routes and the private storage bucket.
// It lives in a __tests__ folder, so Nuxt does not auto-import it.

type Action = 'list' | 'reserve' | 'confirm' | 'delete' | 'cancel'
type Photo = PhotosResponse[number]

export function photoId(number: number) {
  return `10000000-0000-4000-8000-${String(number).padStart(12, '0')}`
}

// A photo as the list route returns it. The higher the number, the newer the photo.
export function aPhoto(number: number, changes: Partial<Photo> = {}): Photo {
  return {
    name: photoId(number),
    createdAt: new Date(Date.UTC(2026, 10, 1, 12, number)).toISOString(),
    url: `https://storage.test/${photoId(number)}?token=1`,
    mime: 'image/jpeg',
    size: 1000,
    uploadedBy: ANN,
    ...changes,
  }
}

// Registers the routes. Call remove() after the test.
export function fakePhotosApi() {
  const failures = new Map<Action, { status: number, code: string }[]>()
  const holds = new Map<Action, Promise<void>[]>()
  const removals: (() => void)[] = []
  const routed = new Set<string>()
  let photos: Photo[] = []
  let reserved = 500
  // Every answer of the list route carries new signed addresses.
  let signed = 1

  // Open uploads by id, and the files in the bucket by path.
  const reservations = new Map<string, { path: string, mime: string, size: number }>()
  const files = new Map<string, Blob>()

  const backend = {
    requests: { list: vi.fn(), reserve: vi.fn(), confirm: vi.fn(), delete: vi.fn(), cancel: vi.fn() },
    reservations,
    // The ids of the cancelled uploads, in the order of the requests.
    cancelled: [] as string[],
    files,
    // False: the list keeps handing out the same address.
    renewUrls: true,
    seed(...stored: Photo[]) {
      photos = [...stored].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      photos.forEach(photo => route(photo.name))
    },
    seedMany(count: number) {
      backend.seed(...Array.from({ length: count }, (_unused, index) => aPhoto(index + 1)))
    },
    drop(name: string) {
      photos = photos.filter(photo => photo.name !== name)
    },
    stored() {
      return photos
    },
    // What the storage service does with a signed upload: a path can be written once.
    receive(path: string, file: Blob) {
      if (files.has(path)) {
        throw new Error('The resource already exists')
      }
      files.set(path, file)
    },
    // The next request of this kind fails the way the API reports errors.
    failOnce(action: Action, status: number, code: string) {
      failures.set(action, [...(failures.get(action) ?? []), { status, code }])
    },
    // $fetch repeats a failed GET once, so listing only fails if both attempts do.
    failListing(status = 500, code = 'internal') {
      backend.failOnce('list', status, code)
      backend.failOnce('list', status, code)
    },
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
    const response = structuredClone(respond())
    await gate
    return response
  }

  const notFound = () => createError({ statusCode: 404, data: { code: 'not_found' } })

  // The test server only matches exact paths, so every photo gets its own route.
  function route(name: string) {
    if (routed.has(name)) {
      return
    }
    routed.add(name)
    removals.push(registerEndpoint(`/api/photos/${name}`, {
      method: 'DELETE',
      handler: async (event) => {
        backend.requests.delete(name)
        return answer('delete', () => {
          if (!photos.some(photo => photo.name === name)) {
            throw notFound()
          }
          backend.drop(name)
          setResponseStatus(event, 204)
          return null
        })
      },
    }))
  }

  // DELETE /api/photos/uploads/:uploadId answers 204 for every well-formed id. It also removes
  // a stored file and closes the reservation, if the caller owns it.
  function routeCancel(uploadId: string) {
    removals.push(registerEndpoint(`/api/photos/uploads/${uploadId}`, {
      method: 'DELETE',
      handler: async (event) => {
        backend.requests.cancel(uploadId)
        return answer('cancel', () => {
          const reservation = reservations.get(uploadId)
          if (reservation) {
            files.delete(reservation.path)
            reservations.delete(uploadId)
          }
          backend.cancelled.push(uploadId)
          setResponseStatus(event, 204)
          return null
        })
      },
    }))
  }

  removals.push(registerEndpoint('/api/photos', {
    method: 'GET',
    handler: async (event) => {
      const query = getQuery(event)
      backend.requests.list(query)
      return answer('list', () => {
        const offset = Number(query.offset ?? 0)
        if (backend.renewUrls) {
          signed += 1
          photos = photos.map(photo => ({
            ...photo,
            url: photo.url && photo.url.replace(/token=\d+/, `token=${signed}`),
          }))
        }
        return photos.slice(offset, offset + 30)
      })
    },
  }))

  removals.push(registerEndpoint('/api/photos/upload-url', {
    method: 'POST',
    handler: async (event) => {
      const body = await readBody(event)
      backend.requests.reserve(body)
      return answer('reserve', () => {
        reserved += 1
        const uploadId = photoId(reserved)
        const path = `${SPACE_ID}/${uploadId}`
        reservations.set(uploadId, { path, ...body })
        routeCancel(uploadId)
        return { uploadId, path, signedUrl: `https://storage.test/upload/${uploadId}`, token: `token-${reserved}` }
      })
    },
  }))

  removals.push(registerEndpoint('/api/photos/confirm', {
    method: 'POST',
    handler: async (event) => {
      const body = await readBody(event)
      backend.requests.confirm(body)
      return answer('confirm', () => {
        const reservation = reservations.get(body.uploadId)
        const file = reservation && files.get(reservation.path)
        if (!reservation || !file) {
          throw notFound()
        }
        if (file.size !== reservation.size || file.type !== reservation.mime) {
          throw createError({ statusCode: 400, data: { code: 'validation_failed' } })
        }
        // Confirming twice returns the same photo.
        if (!photos.some(photo => photo.name === body.uploadId)) {
          const number = Number(body.uploadId.slice(-12))
          backend.seed(aPhoto(number, { size: file.size }), ...photos)
        }
        return { id: body.uploadId, path: reservation.path }
      })
    },
  }))

  return backend
}
