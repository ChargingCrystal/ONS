import { afterEach, describe, expect, test, vi } from 'vitest'
import { UPLOAD_GIVE_UP_MS, uploadToGallery } from '../galleryUpload'
import { aFile } from './fake-image'

const reservation = { path: 'space/photo', token: 'signed-token' }

// The parts of the Supabase storage client that the upload uses.
function fakeStorage(result: () => Promise<{ error: Error | null }> = async () => ({ error: null })) {
  const uploadToSignedUrl = vi.fn(result)
  const from = vi.fn(() => ({ uploadToSignedUrl }))
  return { client: { from } as unknown as Parameters<typeof uploadToGallery>[0], from, uploadToSignedUrl }
}

afterEach(() => vi.useRealTimers())

describe('sending a file to storage', () => {
  test('uses the signed address of the private gallery', async () => {
    const storage = fakeStorage()
    const file = aFile()

    await uploadToGallery(storage.client, reservation, file)

    expect(storage.from).toHaveBeenCalledWith('gallery')
    expect(storage.uploadToSignedUrl).toHaveBeenCalledWith('space/photo', 'signed-token', file, { contentType: 'image/jpeg' })
  })

  test('fails when storage reports an error', async () => {
    const storage = fakeStorage(async () => ({ error: new Error('text from storage') }))

    await expect(uploadToGallery(storage.client, reservation, aFile())).rejects.toThrow()
  })

  test('fails when the request itself fails', async () => {
    const storage = fakeStorage(async () => {
      throw new TypeError('Failed to fetch')
    })

    await expect(uploadToGallery(storage.client, reservation, aFile())).rejects.toThrow()
  })

  test('fails when there is no storage client', async () => {
    await expect(uploadToGallery(undefined, reservation, aFile())).rejects.toThrow()
  })

  // A hanging upload would leave the person with no way out.
  test('gives up after two minutes', async () => {
    vi.useFakeTimers()
    const storage = fakeStorage(() => new Promise(() => {}))
    const failed = expect(uploadToGallery(storage.client, reservation, aFile())).rejects.toThrow()

    await vi.advanceTimersByTimeAsync(UPLOAD_GIVE_UP_MS)

    await failed
    expect(UPLOAD_GIVE_UP_MS).toBe(120_000)
  })

  test('leaves no timer behind', async () => {
    vi.useFakeTimers()

    await uploadToGallery(fakeStorage().client, reservation, aFile())

    expect(vi.getTimerCount()).toBe(0)
  })
})
