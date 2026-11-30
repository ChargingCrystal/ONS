import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { usePhotos } from '../usePhotos'
import { createFakeAuth } from './fake-auth'
import { aPhoto, fakePhotosApi, photoId } from './fake-photos-api'
import { ANN, CODE, fakeSpaceApi, member, spaceOf } from './fake-space-api'
import { resetSpace } from './reset-space'

const supabase = vi.hoisted(() => ({ auth: undefined as unknown }))
mockNuxtImport('useSupabaseAuth', () => () => supabase.auth)

let photos: ReturnType<typeof fakePhotosApi>
let space: ReturnType<typeof fakeSpaceApi>

beforeEach(async () => {
  await useNuxtApp().$i18n.setLocale('de')
  supabase.auth = createFakeAuth({ signedInAs: 'ann@example.org' }).auth
  resetSpace()
  space = fakeSpaceApi()
  space.space = spaceOf([member(ANN, 'Ann')], CODE)
  photos = fakePhotosApi()
  await useRouter().push('/map')
})

afterEach(() => {
  photos.remove()
  space.remove()
})

async function loaded() {
  const gallery = usePhotos()
  await gallery.load()
  return gallery
}

const names = (gallery: ReturnType<typeof usePhotos>) => gallery.photos.value.map(photo => photo.name)

describe('loading the gallery', () => {
  test('is loading before the first answer', () => {
    expect(usePhotos().status.value).toBe('loading')
  })

  test('shows the photos newest first', async () => {
    photos.seed(aPhoto(1), aPhoto(2))

    const gallery = await loaded()

    expect(gallery.status.value).toBe('ready')
    expect(names(gallery)).toEqual([photoId(2), photoId(1)])
    expect(gallery.hasMore.value).toBe(false)
  })

  test('reports a failure and can be tried again', async () => {
    photos.failListing()
    const gallery = await loaded()
    expect(gallery.status.value).toBe('failed')
    expect(gallery.loadError.value).toBe('errors.api.internal')

    await gallery.load()

    expect(gallery.status.value).toBe('ready')
  })

  test('recognizes somebody without a space from the error code', async () => {
    photos.failListing(403, 'no_space')

    const gallery = await loaded()

    expect(gallery.status.value).toBe('noSpace')
  })

  test('recognizes somebody without a space from the space', async () => {
    space.space = null

    const gallery = await loaded()

    expect(gallery.status.value).toBe('noSpace')
  })
})

describe('loading more', () => {
  test('appends the next 30 photos', async () => {
    photos.seedMany(65)
    const gallery = await loaded()
    expect(gallery.photos.value).toHaveLength(30)
    expect(gallery.hasMore.value).toBe(true)

    await gallery.loadMore()

    expect(photos.requests.list).toHaveBeenLastCalledWith({ offset: '30' })
    expect(gallery.photos.value).toHaveLength(60)
    await gallery.loadMore()
    expect(gallery.photos.value).toHaveLength(65)
    expect(gallery.hasMore.value).toBe(false)
  })

  test('shows no photo twice when one was added meanwhile', async () => {
    photos.seedMany(35)
    const gallery = await loaded()
    photos.seed(aPhoto(36), ...photos.stored())

    await gallery.loadMore()

    expect(new Set(names(gallery)).size).toBe(names(gallery).length)
  })

  test('keeps the photos and reports a failure', async () => {
    photos.seedMany(35)
    const gallery = await loaded()
    photos.failListing()

    await gallery.loadMore()

    expect(gallery.photos.value).toHaveLength(30)
    expect(gallery.moreError.value).toBe('errors.api.internal')
  })
})

// The signed addresses expire after five minutes.
describe('refreshing', () => {
  test('fetches new addresses without leaving the screen', async () => {
    photos.seed(aPhoto(1))
    const gallery = await loaded()
    const before = gallery.photos.value[0]!.url

    await expect(gallery.refresh()).resolves.toBe(true)

    expect(gallery.photos.value[0]!.url).not.toBe(before)
    expect(gallery.status.value).toBe('ready')
  })

  test('keeps as many pages as are on screen', async () => {
    photos.seedMany(65)
    const gallery = await loaded()
    await gallery.loadMore()
    photos.requests.list.mockClear()

    await gallery.refresh()

    expect(photos.requests.list.mock.calls).toEqual([[{ offset: '0' }], [{ offset: '30' }]])
    expect(gallery.photos.value).toHaveLength(60)
  })

  test('shows a photo of the partner', async () => {
    const gallery = await loaded()
    photos.seed(aPhoto(1))

    await gallery.refresh()

    expect(names(gallery)).toEqual([photoId(1)])
  })

  test('keeps what is there when it fails', async () => {
    photos.seed(aPhoto(1))
    const gallery = await loaded()
    photos.failListing()

    await expect(gallery.refresh()).resolves.toBe(false)

    expect(names(gallery)).toEqual([photoId(1)])
    expect(gallery.status.value).toBe('ready')
  })

  test('sends one request for several calls at once', async () => {
    photos.seed(aPhoto(1))
    const gallery = await loaded()
    photos.requests.list.mockClear()

    await Promise.all([gallery.refresh(), gallery.refresh()])

    expect(photos.requests.list).toHaveBeenCalledTimes(1)
  })

  test('does not bring back a photo deleted while it was running', async () => {
    photos.seed(aPhoto(1), aPhoto(2))
    const gallery = await loaded()
    const release = photos.holdNext('list')
    const refreshing = gallery.refresh()
    await vi.waitFor(() => expect(photos.requests.list).toHaveBeenCalledTimes(2))
    await gallery.remove(gallery.photos.value[0]!)

    release()
    await refreshing

    expect(names(gallery)).toEqual([photoId(1)])
  })
})

describe('after an upload', () => {
  test('shows the new photo even if an older refresh is still running', async () => {
    const gallery = await loaded()
    // This answer is from before the new photo.
    const release = photos.holdNext('list')
    const older = gallery.refresh()
    await vi.waitFor(() => expect(photos.requests.list).toHaveBeenCalledTimes(2))
    photos.seed(aPhoto(1))

    const shown = gallery.showNewPhoto()
    release()
    await Promise.all([older, shown])

    expect(names(gallery)).toEqual([photoId(1)])
  })

  test('shows the new photo if the first load is still running', async () => {
    const release = photos.holdNext('list')
    const gallery = usePhotos()
    const first = gallery.load()
    await vi.waitFor(() => expect(photos.requests.list).toHaveBeenCalledTimes(1))
    photos.seed(aPhoto(1))

    const shown = gallery.showNewPhoto()
    release()
    await Promise.all([first, shown])

    expect(names(gallery)).toEqual([photoId(1)])
  })
})

describe('an image that does not load', () => {
  async function onePhoto() {
    photos.seed(aPhoto(1))
    const gallery = await loaded()
    photos.requests.list.mockClear()
    return gallery
  }

  test('gets one new address by itself', async () => {
    const gallery = await onePhoto()

    await gallery.imageFailed(photoId(1))

    expect(photos.requests.list).toHaveBeenCalledTimes(1)
    expect(gallery.isBroken(photoId(1))).toBe(false)
  })

  test('is given up after the second failure', async () => {
    const gallery = await onePhoto()
    await gallery.imageFailed(photoId(1))

    await gallery.imageFailed(photoId(1))

    expect(gallery.isBroken(photoId(1))).toBe(true)
    expect(photos.requests.list).toHaveBeenCalledTimes(1)
  })

  test('is given up at once when the address stays the same', async () => {
    photos.renewUrls = false
    const gallery = await onePhoto()

    await gallery.imageFailed(photoId(1))

    expect(gallery.isBroken(photoId(1))).toBe(true)
  })

  test('is given up when no new address can be fetched', async () => {
    const gallery = await onePhoto()
    photos.failListing()

    await gallery.imageFailed(photoId(1))

    expect(gallery.isBroken(photoId(1))).toBe(true)
  })

  // Five minutes later the new address expires as well.
  test('may get a new address again after it has loaded once', async () => {
    const gallery = await onePhoto()
    await gallery.imageFailed(photoId(1))
    gallery.imageLoaded(photoId(1))

    await gallery.imageFailed(photoId(1))

    expect(photos.requests.list).toHaveBeenCalledTimes(2)
    expect(gallery.isBroken(photoId(1))).toBe(false)
  })

  test('can be loaded again by hand', async () => {
    const gallery = await onePhoto()
    await gallery.imageFailed(photoId(1))
    await gallery.imageFailed(photoId(1))

    await gallery.reload(photoId(1))

    expect(gallery.isBroken(photoId(1))).toBe(false)
    expect(photos.requests.list).toHaveBeenCalledTimes(2)
  })
})

describe('deleting', () => {
  test('removes the photo', async () => {
    photos.seed(aPhoto(1), aPhoto(2))
    const gallery = await loaded()

    await expect(gallery.remove(gallery.photos.value[0]!)).resolves.toEqual({ ok: true })

    expect(photos.requests.delete).toHaveBeenCalledWith(photoId(2))
    expect(names(gallery)).toEqual([photoId(1)])
  })

  test('keeps it and reports a failure', async () => {
    photos.seed(aPhoto(1))
    const gallery = await loaded()
    photos.failOnce('delete', 500, 'internal')

    await expect(gallery.remove(gallery.photos.value[0]!))
      .resolves.toEqual({ ok: false, messageKey: 'errors.api.internal' })

    expect(names(gallery)).toEqual([photoId(1)])
  })

  test('counts as done if the partner was faster', async () => {
    photos.seed(aPhoto(1))
    const gallery = await loaded()
    const photo = gallery.photos.value[0]!
    photos.drop(photo.name)

    await expect(gallery.remove(photo)).resolves.toEqual({ ok: true })

    expect(names(gallery)).toEqual([])
    expect(gallery.notice.value).toBe('photos.alreadyDeleted')
  })

  test('sends one request per photo at a time', async () => {
    photos.seed(aPhoto(1))
    const gallery = await loaded()
    const photo = gallery.photos.value[0]!

    await Promise.all([gallery.remove(photo), gallery.remove(photo)])

    expect(photos.requests.delete).toHaveBeenCalledTimes(1)
  })
})
