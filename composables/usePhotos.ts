import type { PhotosResponse } from '../shared/api-contract'

// How many photos the API returns at most in one answer.
export const PHOTOS_PAGE_SIZE = 30

export type Photo = PhotosResponse[number]
export type GalleryStatus = 'loading' | 'failed' | 'noSpace' | 'ready'

// The result of deleting a photo.
export interface PhotoOutcome {
  ok: boolean
  messageKey?: string
}

// The shared photos (F3). Their addresses expire after five minutes.
//   const { status, photos, load, remove } = usePhotos()
export function usePhotos() {
  const api = useApi()
  const space = useSpace()

  const status = ref<GalleryStatus>('loading')
  const photos = ref<Photo[]>([])
  const hasMore = ref(false)
  const loadingMore = ref(false)
  // Message keys.
  const loadError = ref<string>()
  const moreError = ref<string>()
  // About a photo that has disappeared from the gallery.
  const notice = ref<string>()

  // Names of images that are given up until somebody asks again.
  const broken = ref(new Set<string>())
  // Names that already got a new address because they did not load.
  const retried = new Set<string>()
  // Names of photos being deleted.
  const deleting = ref(new Set<string>())
  // Deleted names. An answer that was already on the way must not bring them back.
  const removed = new Set<string>()
  // When the address of each photo arrived, to keep it until it is about to expire.
  const issuedAt = new Map<string, number>()
  // Only the answer to the newest load counts.
  let newest = 0
  // Counts changes to the list. A refresh that started before a change is outdated.
  let changes = 0
  let refreshing: Promise<boolean> | undefined
  let updating: Promise<boolean> | undefined

  function fetchPage(offset: number) {
    return api<PhotosResponse>('/api/photos', { query: { offset } })
  }

  // The first pages, as many as asked for. The last short page ends the list.
  async function fetchPages(count: number) {
    const found = new Map<string, Photo>()
    let hasNext = true
    for (let page = 0; page < count && hasNext; page += 1) {
      const rows = await fetchPage(page * PHOTOS_PAGE_SIZE)
      rows.forEach(photo => found.set(photo.name, photo))
      hasNext = rows.length === PHOTOS_PAGE_SIZE
    }
    return { rows: [...found.values()], hasNext }
  }

  function codeOf(error: unknown) {
    return error instanceof ApiError ? error.code : undefined
  }

  function showNoSpace() {
    status.value = 'noSpace'
    photos.value = []
    hasMore.value = false
  }

  // Turns a failed request into a message key. "no_space" changes the whole page instead.
  function messageFor(error: unknown) {
    if (codeOf(error) === 'no_space') {
      showNoSpace()
      return undefined
    }
    return error instanceof ApiError ? error.messageKey : 'errors.unexpected'
  }

  // Notes that these addresses have just arrived.
  function stamp(rows: Photo[], replaceAll = false) {
    if (replaceAll) {
      issuedAt.clear()
    }
    const now = Date.now()
    rows.forEach(photo => issuedAt.set(photo.name, now))
  }

  function show(rows: Photo[], hasNext: boolean) {
    photos.value = rows
    hasMore.value = hasNext
    broken.value.clear()
    loadError.value = undefined
    moreError.value = undefined
    status.value = 'ready'
  }

  // Loads the first page.
  async function load() {
    newest += 1
    const mine = newest
    status.value = 'loading'
    loadError.value = undefined

    // The space is asked as well, for the hint to somebody without one.
    const [, answer] = await Promise.all([
      space.refresh(),
      fetchPage(0).then(
        rows => ({ rows, error: undefined }),
        (error: unknown) => ({ rows: undefined, error }),
      ),
    ])
    if (mine !== newest) {
      return
    }
    if (space.state.value.status === 'none') {
      showNoSpace()
      return
    }
    if (!answer.rows) {
      const messageKey = messageFor(answer.error)
      if (messageKey) {
        loadError.value = messageKey
        status.value = 'failed'
      }
      return
    }
    removed.clear()
    stamp(answer.rows, true)
    show(answer.rows, answer.rows.length === PHOTOS_PAGE_SIZE)
  }

  async function loadMore() {
    if (loadingMore.value) {
      return
    }
    loadingMore.value = true
    moreError.value = undefined
    const mine = newest
    try {
      const rows = await fetchPage(photos.value.length)
      if (mine !== newest) {
        return
      }
      // Somebody may have added photos meanwhile, which shifts the pages.
      const known = new Set(photos.value.map(photo => photo.name))
      const fresh = rows.filter(photo => !known.has(photo.name) && !removed.has(photo.name))
      changes += 1
      stamp(fresh)
      photos.value = [...photos.value, ...fresh]
      hasMore.value = rows.length === PHOTOS_PAGE_SIZE
    }
    catch (error) {
      moreError.value = messageFor(error)
    }
    finally {
      loadingMore.value = false
    }
  }

  // "renew": every photo gets a new address. "merge": photos that are shown keep theirs until it is about
  // to expire, so that their images are not loaded again.
  async function readAgain(mode: 'renew' | 'merge') {
    const mine = newest
    const before = changes
    const pageCount = Math.max(1, Math.ceil(photos.value.length / PHOTOS_PAGE_SIZE))
    const [, answer] = await Promise.all([
      space.refresh(),
      fetchPages(pageCount).then(
        pages => ({ pages, error: undefined }),
        (error: unknown) => ({ pages: undefined, error }),
      ),
    ])
    if (mine !== newest || before !== changes) {
      return false
    }
    if (space.state.value.status === 'none' || codeOf(answer.error) === 'no_space') {
      showNoSpace()
      return false
    }
    if (!answer.pages) {
      return false
    }
    if (mode === 'renew') {
      stamp(answer.pages.rows, true)
      show(answer.pages.rows, answer.pages.hasNext)
      return true
    }

    const merged = mergePhotos({
      current: photos.value,
      incoming: answer.pages.rows,
      issuedAt,
      now: Date.now(),
    })
    // An image that was given up stays given up as long as its address is the same.
    const sameAddress = new Map(photos.value.map(photo => [photo.name, photo.url]))
    const stillBroken = merged.photos
      .filter(photo => broken.value.has(photo.name) && sameAddress.get(photo.name) === photo.url)
      .map(photo => photo.name)
    issuedAt.clear()
    merged.issuedAt.forEach((time, name) => issuedAt.set(name, time))
    show(merged.photos, answer.pages.hasNext)
    stillBroken.forEach(name => broken.value.add(name))
    return true
  }

  // Reads the list again, with new addresses, without leaving the screen. Returns true
  // if the new list is shown. Calls that arrive while one is running share it.
  function refresh() {
    if (status.value === 'loading') {
      return Promise.resolve(false)
    }
    refreshing ??= readAgain('renew').finally(() => {
      refreshing = undefined
    })
    return refreshing
  }

  // For live signals: reads the list again and keeps the addresses of the photos that are shown.
  // Returns true if the new list is shown. Calls that arrive while one is running share it.
  function update() {
    if (status.value === 'loading') {
      return Promise.resolve(false)
    }
    updating ??= readAgain('merge').finally(() => {
      updating = undefined
    })
    return updating
  }

  // After an upload. A request that is already on the way may be too old to contain
  // the new photo, so another one is sent afterwards.
  async function showNewPhoto() {
    if (status.value === 'loading') {
      await load()
      return
    }
    await refreshing
    await refresh()
  }

  const urlOf = (name: string) => photos.value.find(photo => photo.name === name)?.url

  // The address has probably expired. One new one is fetched; if that does not help
  // either, the image is given up.
  async function imageFailed(name: string) {
    if (retried.has(name)) {
      broken.value.add(name)
      return
    }
    retried.add(name)
    const before = urlOf(name)
    const renewed = await refresh()
    if (!renewed || urlOf(name) === before) {
      broken.value.add(name)
    }
  }

  // It worked, so the next expiry may be answered with a new address again.
  function imageLoaded(name: string) {
    retried.delete(name)
  }

  function isBroken(name: string) {
    return broken.value.has(name)
  }

  // "Load again", pressed by a person.
  async function reload(name: string) {
    broken.value.delete(name)
    retried.delete(name)
    await refresh()
  }

  function forget(name: string) {
    changes += 1
    removed.add(name)
    photos.value = photos.value.filter(photo => photo.name !== name)
  }

  function isDeleting(name: string) {
    return deleting.value.has(name)
  }

  async function remove(photo: Photo): Promise<PhotoOutcome> {
    if (isDeleting(photo.name)) {
      return { ok: false }
    }
    deleting.value.add(photo.name)
    notice.value = undefined
    try {
      await api(`/api/photos/${photo.name}`, { method: 'DELETE' })
      forget(photo.name)
      return { ok: true }
    }
    catch (error) {
      // Gone is gone: this is what the person wanted.
      if (codeOf(error) === 'not_found') {
        forget(photo.name)
        notice.value = 'photos.alreadyDeleted'
        return { ok: true }
      }
      const messageKey = messageFor(error)
      return messageKey ? { ok: false, messageKey } : { ok: false }
    }
    finally {
      deleting.value.delete(photo.name)
    }
  }

  return {
    status,
    photos,
    hasMore,
    loadingMore,
    loadError,
    moreError,
    notice,
    load,
    loadMore,
    refresh,
    update,
    showNewPhoto,
    imageFailed,
    imageLoaded,
    isBroken,
    reload,
    remove,
    isDeleting,
  }
}
