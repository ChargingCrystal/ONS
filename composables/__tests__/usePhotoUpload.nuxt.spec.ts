import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { useSessionStore } from '../../stores/session'
import { usePhotoUpload } from '../usePhotoUpload'
import { useSpace } from '../useSpace'
import { createFakeAuth } from './fake-auth'
import { aFile, fakeDecoder } from './fake-image'
import { fakePhotosApi } from './fake-photos-api'
import { ANN, BEN, CODE, fakeSpaceApi, member, spaceOf } from './fake-space-api'
import { resetUpload } from './reset-upload'

const fakes = vi.hoisted(() => ({
  auth: undefined as unknown,
  send: undefined as unknown as (reservation: { path: string }, file: Blob) => Promise<void>,
  decode: undefined as unknown as (file: Blob) => Promise<unknown>,
}))
mockNuxtImport('useSupabaseAuth', () => () => fakes.auth)
mockNuxtImport('useGalleryStorage', () => () => (reservation: { path: string }, file: Blob) => fakes.send(reservation, file))
mockNuxtImport('decodeInBrowser', () => (file: Blob) => fakes.decode(file))

let fake: ReturnType<typeof createFakeAuth>
let photos: ReturnType<typeof fakePhotosApi>
let space: ReturnType<typeof fakeSpaceApi>
// The upload to storage. By default it arrives.
let send: ReturnType<typeof vi.fn<(reservation: { path: string }, file: Blob) => Promise<void>>>
let decoder: ReturnType<typeof fakeDecoder>

beforeEach(async () => {
  await useNuxtApp().$i18n.setLocale('de')
  fake = createFakeAuth({ signedInAs: 'ann@example.org' })
  fakes.auth = fake.auth
  resetUpload()
  space = fakeSpaceApi()
  space.space = spaceOf([member(ANN, 'Ann'), member(BEN, 'Ben', 2)], CODE)
  photos = fakePhotosApi()
  send = vi.fn(async (reservation, file) => photos.receive(reservation.path, file))
  fakes.send = send
  decoder = fakeDecoder()
  fakes.decode = decoder.decode
  await useRouter().push('/map')
})

afterEach(() => {
  resetUpload()
  photos.remove()
  space.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const loseConnection = () => send.mockRejectedValueOnce(new Error('offline'))
const requestCount = () =>
  photos.requests.reserve.mock.calls.length + photos.requests.confirm.mock.calls.length + send.mock.calls.length

describe('adding a photo', () => {
  test('reserves, uploads and confirms', async () => {
    const upload = usePhotoUpload()

    await upload.select(aFile())

    expect(photos.requests.reserve).toHaveBeenCalledWith({ mime: 'image/jpeg', size: 500_000 })
    expect(send).toHaveBeenCalledTimes(1)
    const [reservation, file] = send.mock.calls[0]!
    expect(file.size).toBe(500_000)
    expect(photos.requests.confirm).toHaveBeenCalledWith({ uploadId: reservation.path.split('/')[1] })
    expect(photos.stored()).toHaveLength(1)
    expect(upload.pending.value).toBe(false)
    expect(upload.failure.value).toBeUndefined()
    expect(upload.completed.value).toBe(1)
  })

  test('names each step while it runs', async () => {
    const upload = usePhotoUpload()
    let finishDecoding = () => {}
    decoder.decode.mockImplementationOnce(() => new Promise((resolve) => {
      finishDecoding = () => resolve(decoder.image)
    }))
    const releaseReserve = photos.holdNext('reserve')
    let finishSending = () => {}
    send.mockImplementationOnce((reservation, file) => new Promise((resolve) => {
      finishSending = () => resolve(photos.receive(reservation.path, file))
    }))
    const releaseConfirm = photos.holdNext('confirm')

    const done = upload.select(aFile())
    expect(upload.step.value).toBe('preparing')
    await vi.waitFor(() => expect(decoder.decode).toHaveBeenCalled())
    finishDecoding()
    await vi.waitFor(() => expect(upload.step.value).toBe('reserving'))
    releaseReserve()
    await vi.waitFor(() => expect(upload.step.value).toBe('uploading'))
    finishSending()
    await vi.waitFor(() => expect(upload.step.value).toBe('confirming'))
    releaseConfirm()
    await done

    expect(upload.step.value).toBeUndefined()
  })

  test.each([
    ['of the wrong type', aFile('image/heic', 100, 'a.heic'), 'errors.photo.type'],
    ['that is too large', aFile('image/jpeg', 25 * 1024 * 1024 + 1), 'errors.photo.tooLarge'],
    ['that is empty', aFile('image/jpeg', 0), 'errors.photo.unreadable'],
  ])('rejects a file %s before any request', async (_name, file, messageKey) => {
    const upload = usePhotoUpload()

    await upload.select(file)

    expect(upload.selectionError.value).toBe(messageKey)
    expect(requestCount()).toBe(0)
    expect(upload.pending.value).toBe(false)
  })

  test('rejects a file that cannot be decoded before any request', async () => {
    decoder.decode.mockRejectedValueOnce(new Error('text from the browser'))
    const upload = usePhotoUpload()

    await upload.select(aFile())

    expect(upload.selectionError.value).toBe('errors.photo.unreadable')
    expect(requestCount()).toBe(0)
  })

  test('forgets the old message with the next file', async () => {
    const upload = usePhotoUpload()
    await upload.select(aFile('image/gif'))

    await upload.select(aFile())

    expect(upload.selectionError.value).toBeUndefined()
  })

  test('takes one photo at a time', async () => {
    const upload = usePhotoUpload()

    await Promise.all([upload.select(aFile()), upload.select(aFile())])

    expect(photos.requests.reserve).toHaveBeenCalledTimes(1)
  })

  test('takes no new photo while one is unfinished', async () => {
    const upload = usePhotoUpload()
    loseConnection()
    await upload.select(aFile())

    await upload.select(aFile())

    expect(photos.requests.reserve).toHaveBeenCalledTimes(1)
  })
})

// Every reservation blocks 5 MiB for two hours, so a retry has to use the same one.
describe('when a step fails', () => {
  test.each([
    [409, 'quota_exceeded', 'errors.api.quotaExceeded'],
    [500, 'internal', 'errors.api.internal'],
  ])('reports a refused reservation (%i %s) and can try again', async (status, code, messageKey) => {
    const upload = usePhotoUpload()
    photos.failOnce('reserve', status, code)

    await upload.select(aFile())

    expect(upload.failure.value).toEqual({ step: 'reserving', messageKey })
    expect(upload.leftover.value).toBe('nothing')
    expect(send).not.toHaveBeenCalled()

    await upload.retry()

    expect(photos.stored()).toHaveLength(1)
  })

  test('reports a failed upload and keeps the reservation', async () => {
    const upload = usePhotoUpload()
    loseConnection()

    await upload.select(aFile())

    expect(upload.failure.value).toEqual({ step: 'uploading', messageKey: 'errors.photo.upload' })
    expect(upload.pending.value).toBe(true)
    // The request was on its way, so the file may be stored.
    expect(upload.leftover.value).toBe('file')
    expect(photos.requests.confirm).not.toHaveBeenCalled()
  })

  test('uploads again with the same reservation, without preparing again', async () => {
    const upload = usePhotoUpload()
    loseConnection()
    await upload.select(aFile())

    await upload.retry()

    expect(photos.requests.reserve).toHaveBeenCalledTimes(1)
    expect(decoder.decode).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1]![0]).toEqual(send.mock.calls[0]![0])
    expect(photos.stored()).toHaveLength(1)
    expect(upload.pending.value).toBe(false)
  })

  // The file arrived, only the answer got lost. Uploading again would be refused.
  test('only confirms when the file has arrived after all', async () => {
    const upload = usePhotoUpload()
    send.mockImplementationOnce(async (reservation, file) => {
      photos.receive(reservation.path, file)
      throw new Error('answer lost')
    })
    await upload.select(aFile())

    await upload.retry()

    expect(send).toHaveBeenCalledTimes(1)
    expect(photos.stored()).toHaveLength(1)
    expect(upload.pending.value).toBe(false)
  })

  test('only confirms again when confirming failed', async () => {
    const upload = usePhotoUpload()
    photos.failOnce('confirm', 500, 'internal')
    await upload.select(aFile())
    expect(upload.failure.value).toEqual({ step: 'confirming', messageKey: 'errors.api.internal' })
    expect(upload.leftover.value).toBe('file')

    await upload.retry()

    expect(photos.requests.reserve).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
    expect(photos.requests.confirm).toHaveBeenCalledTimes(2)
    expect(photos.stored()).toHaveLength(1)
  })

  test('keeps everything when the check before a new upload fails', async () => {
    const upload = usePhotoUpload()
    loseConnection()
    await upload.select(aFile())
    photos.failOnce('confirm', 500, 'internal')

    await upload.retry()

    expect(upload.failure.value).toEqual({ step: 'confirming', messageKey: 'errors.api.internal' })
    expect(send).toHaveBeenCalledTimes(1)
  })

  test('starts over when the stored file does not match', async () => {
    const upload = usePhotoUpload()
    photos.failOnce('confirm', 400, 'validation_failed')
    await upload.select(aFile())
    expect(upload.failure.value).toEqual({ step: 'confirming', messageKey: 'errors.photo.mismatch' })

    await upload.retry()

    expect(photos.requests.reserve).toHaveBeenCalledTimes(2)
    expect(photos.stored()).toHaveLength(1)
  })

  test('starts over when the upload cannot be found right after sending it', async () => {
    const upload = usePhotoUpload()
    photos.failOnce('confirm', 404, 'not_found')
    await upload.select(aFile())
    expect(upload.failure.value).toEqual({ step: 'confirming', messageKey: 'errors.photo.lost' })

    await upload.retry()

    expect(photos.requests.reserve).toHaveBeenCalledTimes(2)
    expect(photos.stored()).toHaveLength(1)
  })

  // The signed address works for two hours.
  test('reserves again when the old address has expired', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'))
    const upload = usePhotoUpload()
    loseConnection()
    await upload.select(aFile())
    vi.setSystemTime(new Date('2026-12-01T12:00:01Z'))

    await upload.retry()

    expect(photos.requests.reserve).toHaveBeenCalledTimes(2)
    expect(photos.stored()).toHaveLength(1)
  })

  test('says that a reservation stays blocked when nothing was sent', async () => {
    const upload = usePhotoUpload()
    // The person has no connection when the upload is about to start.
    send.mockImplementation(async () => {
      throw new Error('offline')
    })
    await upload.select(aFile())

    expect(upload.leftover.value).not.toBe('nothing')
  })

  test('can be discarded', async () => {
    const upload = usePhotoUpload()
    loseConnection()
    await upload.select(aFile())

    upload.discard()

    expect(upload.pending.value).toBe(false)
    expect(upload.failure.value).toBeUndefined()
    await upload.select(aFile())
    expect(photos.requests.reserve).toHaveBeenCalledTimes(2)
  })

  test('explains a missing space and drops the upload', async () => {
    const upload = usePhotoUpload()
    photos.failOnce('reserve', 403, 'no_space')

    await upload.select(aFile())

    expect(upload.selectionError.value).toBe('errors.api.noSpace')
    expect(upload.pending.value).toBe(false)
  })
})

// Cancelling frees the file and closes the reservation. The 5 MiB hold stays until it expires,
// so the person is never made to wait for it.
describe('cancelling an upload', () => {
  const calledBefore = (first: ReturnType<typeof vi.fn>, later: ReturnType<typeof vi.fn>, laterCall: number) =>
    first.mock.invocationCallOrder[0]! < later.mock.invocationCallOrder[laterCall]!

  test('calls nothing when no place was reserved', async () => {
    const upload = usePhotoUpload()
    photos.failOnce('reserve', 500, 'internal')
    await upload.select(aFile())
    expect(upload.leftover.value).toBe('nothing')

    upload.discard()
    await flushPromises()

    expect(upload.pending.value).toBe(false)
    expect(photos.requests.cancel).not.toHaveBeenCalled()
  })

  test('cancels the reservation exactly once when the upload is discarded', async () => {
    const upload = usePhotoUpload()
    loseConnection()
    await upload.select(aFile())
    const [uploadId] = [...photos.reservations.keys()]

    upload.discard()
    await vi.waitFor(() => expect(photos.requests.cancel).toHaveBeenCalledWith(uploadId))
    await flushPromises()

    expect(photos.requests.cancel).toHaveBeenCalledTimes(1)
  })

  test('removes a file that has already been stored', async () => {
    const upload = usePhotoUpload()
    photos.failOnce('confirm', 500, 'internal')
    await upload.select(aFile())
    expect(photos.files.size).toBe(1)

    upload.discard()

    await vi.waitFor(() => expect(photos.files.size).toBe(0))
  })

  test('does not wait for the answer', async () => {
    const upload = usePhotoUpload()
    loseConnection()
    await upload.select(aFile())
    const release = photos.holdNext('cancel')

    upload.discard()

    expect(upload.pending.value).toBe(false)
    expect(upload.failure.value).toBeUndefined()
    release()
    await flushPromises()
  })

  test('goes on as usual when the cancellation fails', async () => {
    const upload = usePhotoUpload()
    loseConnection()
    await upload.select(aFile())
    photos.failOnce('cancel', 500, 'internal')

    upload.discard()
    await vi.waitFor(() => expect(photos.requests.cancel).toHaveBeenCalledTimes(1))
    await flushPromises()

    expect(upload.pending.value).toBe(false)
    expect(upload.failure.value).toBeUndefined()
    expect(upload.selectionError.value).toBeUndefined()
    await upload.select(aFile())
    expect(photos.stored()).toHaveLength(1)
  })

  test('does nothing while a step is running', async () => {
    const upload = usePhotoUpload()
    const release = photos.holdNext('reserve')
    const running = upload.select(aFile())
    await vi.waitFor(() => expect(photos.requests.reserve).toHaveBeenCalled())

    upload.discard()
    release()
    await running

    expect(photos.requests.cancel).not.toHaveBeenCalled()
    expect(photos.stored()).toHaveLength(1)
  })

  test.each([
    ['the stored file does not match', 400, 'validation_failed'],
    ['the upload cannot be found right after sending it', 404, 'not_found'],
  ])('cancels the old reservation before reserving again when %s', async (_name, status, code) => {
    const upload = usePhotoUpload()
    photos.failOnce('confirm', status, code)
    await upload.select(aFile())
    const [oldId] = [...photos.reservations.keys()]

    await upload.retry()

    expect(photos.requests.cancel).toHaveBeenCalledTimes(1)
    expect(photos.requests.cancel).toHaveBeenCalledWith(oldId)
    expect(photos.requests.reserve).toHaveBeenCalledTimes(2)
    expect(calledBefore(photos.requests.cancel, photos.requests.reserve, 1)).toBe(true)
    expect(photos.stored()).toHaveLength(1)
  })

  test('cancels the old reservation before reserving again when its address has expired', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'))
    const upload = usePhotoUpload()
    loseConnection()
    await upload.select(aFile())
    const [oldId] = [...photos.reservations.keys()]
    vi.setSystemTime(new Date('2026-12-01T12:00:01Z'))

    await upload.retry()

    expect(photos.requests.cancel).toHaveBeenCalledWith(oldId)
    expect(calledBefore(photos.requests.cancel, photos.requests.reserve, 1)).toBe(true)
    expect(photos.stored()).toHaveLength(1)
  })

  test('starts over even when cancelling the old reservation fails', async () => {
    const upload = usePhotoUpload()
    photos.failOnce('confirm', 400, 'validation_failed')
    photos.failOnce('cancel', 500, 'internal')
    await upload.select(aFile())

    await upload.retry()

    expect(photos.requests.reserve).toHaveBeenCalledTimes(2)
    expect(photos.stored()).toHaveLength(1)
  })

  test('does not cancel a reservation that was used', async () => {
    const upload = usePhotoUpload()

    await upload.select(aFile())
    upload.discard()
    await flushPromises()

    expect(photos.requests.cancel).not.toHaveBeenCalled()
  })

  // Without a signed-in person there is no token, and nothing may be invented.
  test('does not try to cancel for somebody who has signed out', async () => {
    const upload = usePhotoUpload()
    loseConnection()
    await upload.select(aFile())

    fake.endSession()
    await useSessionStore().signIn('ben@example.org', 'secret-12')
    upload.discard()
    await flushPromises()

    expect(photos.requests.cancel).not.toHaveBeenCalled()
  })
})

describe('an unfinished upload', () => {
  test('is still there after leaving the page', async () => {
    loseConnection()
    await usePhotoUpload().select(aFile())

    const later = usePhotoUpload()
    expect(later.pending.value).toBe(true)
    await later.retry()

    expect(photos.stored()).toHaveLength(1)
  })

  function closingTheTab() {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }

  test('makes the browser warn before the tab is closed', async () => {
    const upload = usePhotoUpload()
    expect(closingTheTab()).toBe(false)
    loseConnection()

    await upload.select(aFile())
    await flushPromises()
    expect(closingTheTab()).toBe(true)

    await upload.retry()
    await flushPromises()
    expect(closingTheTab()).toBe(false)
  })

  test('also warns while the upload is running', async () => {
    const upload = usePhotoUpload()
    const release = photos.holdNext('reserve')

    const done = upload.select(aFile())
    await flushPromises()
    expect(closingTheTab()).toBe(true)
    release()
    await done
  })

  test('is forgotten when somebody else signs in', async () => {
    const upload = usePhotoUpload()
    loseConnection()
    await upload.select(aFile())

    fake.endSession()
    await useSessionStore().signIn('ben@example.org', 'secret-12')

    expect(usePhotoUpload().pending.value).toBe(false)
  })

  // The photo was chosen under one account and must not end up under another.
  test('stops when somebody else signs in on the way', async () => {
    const upload = usePhotoUpload()
    const release = photos.holdNext('reserve')
    const done = upload.select(aFile())
    await vi.waitFor(() => expect(photos.requests.reserve).toHaveBeenCalled())

    fake.endSession()
    await useSessionStore().signIn('ben@example.org', 'secret-12')
    release()
    await done

    expect(send).not.toHaveBeenCalled()
    expect(photos.requests.confirm).not.toHaveBeenCalled()
    expect(upload.pending.value).toBe(false)
  })
})

describe('when the space is being deleted', () => {
  test('explains why no place can be reserved and learns about the deletion', async () => {
    space.space = spaceOf([member(ANN, 'Ann'), member(BEN, 'Ben', 2)], null, { retryAt: '2026-12-12T14:30:00.000Z' })
    const upload = usePhotoUpload()
    const known = useSpace()
    expect(known.deletionPending.value).toBe(false)
    photos.failOnce('reserve', 409, 'space_deleting')

    await upload.select(aFile())
    await flushPromises()

    expect(upload.failure.value).toEqual({ step: 'reserving', messageKey: 'errors.api.spaceDeleting' })
    expect(send).not.toHaveBeenCalled()
    // The space is loaded again in the background.
    await vi.waitFor(() => expect(known.deletionPending.value).toBe(true))
  })
})
