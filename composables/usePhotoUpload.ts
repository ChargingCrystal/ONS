import type { PhotoUploadUrlResponse } from '../shared/api-contract'
import type { UploadJob } from '../stores/photoUpload'

// The signed upload address works for two hours.
const TOKEN_LIFETIME_MS = 2 * 60 * 60 * 1000

// What an unfinished upload leaves behind if it is thrown away:
//   nothing      no place was reserved
//   reservation  a place stays blocked for about two hours
//   file         the file may be stored, and would then count for good
export type UploadLeftover = 'nothing' | 'reservation' | 'file'

// Adds a photo: prepare, reserve a place, upload to storage, confirm.
//
// Every reservation blocks 5 MiB of the couple's storage for two hours. So another
// attempt keeps using the same one and only asks for a new one if the old is useless.
//   const { step, failure, select, retry } = usePhotoUpload()
export function usePhotoUpload() {
  const api = useApi()
  const session = useSessionStore()
  const space = useSpace()
  const send = useGalleryStorage()
  const store = usePhotoUploadStore()

  const step = computed(() => store.step)
  const pending = computed(() => Boolean(store.job))
  const failure = computed(() => store.failure)
  const selectionError = computed(() => store.selectionError)
  const completed = computed(() => store.completed)
  const leftover = computed<UploadLeftover>(() => {
    if (!store.job?.reservation) {
      return 'nothing'
    }
    return store.job.sent ? 'file' : 'reservation'
  })

  // False if the upload was thrown away, or somebody else has signed in meanwhile.
  function wanted(job: UploadJob) {
    return store.job === job && session.user?.id === job.owner
  }

  function codeOf(error: unknown) {
    return error instanceof ApiError ? error.code : undefined
  }

  function confirm(job: UploadJob) {
    return api('/api/photos/confirm', { method: 'POST', body: { uploadId: job.reservation!.uploadId } })
  }

  // Before sending again: perhaps the file has arrived and only the answer got lost.
  async function arrived(job: UploadJob) {
    try {
      await confirm(job)
      return true
    }
    catch (error) {
      if (codeOf(error) === 'not_found') {
        return false
      }
      throw error
    }
  }

  // Asks the API to close a reservation that will not be used, and to remove its file if it is stored.
  // This is best effort: the answer does not matter, a failure is swallowed, and nobody waits for it.
  // The hold of 5 MiB stays until it expires, and an address that was already issued can still
  // store a file. Without the person who made the reservation there is no token, so nothing is sent.
  function cancel(job: UploadJob) {
    const reservation = job.reservation
    if (!reservation || session.user?.id !== job.owner) {
      return Promise.resolve()
    }
    const request = api(`/api/photos/uploads/${reservation.uploadId}`, { method: 'DELETE' })
    return request.then(
      () => undefined,
      () => undefined,
    )
  }

  // The old reservation is cancelled first. The returned promise never fails.
  function startOver(job: UploadJob) {
    const cancelled = cancel(job)
    job.reservation = undefined
    job.sent = false
    return cancelled
  }

  function finish(job: UploadJob) {
    if (wanted(job)) {
      store.job = undefined
      store.completed += 1
    }
  }

  function fail(job: UploadJob, error: unknown) {
    if (!wanted(job)) {
      return
    }
    const failedStep = store.step!
    const code = codeOf(error)
    if (code === 'no_space') {
      store.job = undefined
      store.selectionError = 'errors.api.noSpace'
      space.refresh()
      return
    }

    // Uploads are stopped while the space is deleted. Loading it again shows the pending deletion.
    if (code === 'space_deleting') {
      space.refresh()
    }

    let messageKey = failedStep === 'uploading' ? 'errors.photo.upload' : 'errors.unexpected'
    if (error instanceof ApiError) {
      messageKey = error.messageKey
    }
    // The API cannot complete this reservation, so the next attempt needs a new one.
    if (failedStep === 'confirming' && (code === 'validation_failed' || code === 'not_found')) {
      messageKey = code === 'validation_failed' ? 'errors.photo.mismatch' : 'errors.photo.lost'
      // Nobody waits for the cancellation. The next attempt reserves a new place.
      void startOver(job)
    }
    store.failure = { step: failedStep, messageKey }
  }

  // Runs the steps that are still open. Also used for another attempt.
  async function run() {
    const job = store.job!
    store.failure = undefined
    try {
      if (job.reservation && job.sent) {
        store.step = 'confirming'
        if (await arrived(job)) {
          finish(job)
          return
        }
        if (Date.now() - job.reservation.reservedAt > TOKEN_LIFETIME_MS) {
          await startOver(job)
        }
      }
      if (!wanted(job)) {
        return
      }
      if (!job.reservation) {
        store.step = 'reserving'
        const place = await api<PhotoUploadUrlResponse>('/api/photos/upload-url', {
          method: 'POST',
          body: { mime: job.file.type, size: job.file.size },
        })
        if (!wanted(job)) {
          return
        }
        job.reservation = { uploadId: place.uploadId, path: place.path, token: place.token, reservedAt: Date.now() }
      }
      store.step = 'uploading'
      job.sent = true
      await send(job.reservation, job.file)
      if (!wanted(job)) {
        return
      }
      store.step = 'confirming'
      await confirm(job)
      finish(job)
    }
    catch (error) {
      fail(job, error)
    }
    finally {
      // Not if another upload has started meanwhile.
      if (!store.job || store.job === job) {
        store.step = undefined
      }
    }
  }

  // A newly chosen file. Ignored while another upload is unfinished.
  async function select(file: File) {
    if (store.step || store.job) {
      return
    }
    store.selectionError = undefined
    store.step = 'preparing'
    await session.init()
    const owner = session.user?.id

    // Everything that can be wrong with the file shows here, before any request.
    let prepared: Blob
    try {
      prepared = await preparePhoto(file, decodeInBrowser)
    }
    catch (error) {
      store.step = undefined
      store.selectionError = error instanceof PhotoFailure ? error.messageKey : 'errors.photo.unreadable'
      return
    }
    if (!owner || session.user?.id !== owner) {
      store.step = undefined
      return
    }
    store.job = { owner, file: prepared, sent: false }
    await run()
  }

  async function retry() {
    if (!store.step && store.job) {
      await run()
    }
  }

  function discard() {
    if (!store.step) {
      const job = store.job
      store.job = undefined
      store.failure = undefined
      // The upload is gone for the person at once. The cancellation follows in the background.
      if (job) {
        void cancel(job)
      }
    }
  }

  return { step, pending, failure, selectionError, completed, leftover, select, retry, discard }
}
