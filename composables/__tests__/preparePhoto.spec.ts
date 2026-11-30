import { describe, expect, test, vi } from 'vitest'
import { preparePhoto } from '../preparePhoto'
import { aFile, fakeDecoder } from './fake-image'

const MB = 1024 * 1024

describe('preparing a photo', () => {
  // Re-encoding also removes the metadata, for example where a photo was taken.
  test.each(['image/jpeg', 'image/png', 'image/webp'])('stores %s as a new JPEG', async (type) => {
    const { decode, image } = fakeDecoder({ width: 800, height: 600 })

    const result = await preparePhoto(aFile(type), decode)

    expect(result.type).toBe('image/jpeg')
    expect(image.toJpeg).toHaveBeenCalledWith(800, 600, 0.85)
  })

  test('makes a large photo smaller', async () => {
    const { decode, image } = fakeDecoder({ width: 4032, height: 3024 })

    await preparePhoto(aFile('image/jpeg', 12 * MB), decode)

    expect(image.toJpeg).toHaveBeenCalledWith(2048, 1536, 0.85)
  })

  test('tries harder until the photo fits into the upload limit', async () => {
    const { decode, image } = fakeDecoder({ width: 4000, height: 3000, sizes: [6 * MB, 6 * MB, 4 * MB] })

    const result = await preparePhoto(aFile(), decode)

    expect(result.size).toBe(4 * MB)
    expect(image.toJpeg.mock.calls).toEqual([[2048, 1536, 0.85], [2048, 1536, 0.7], [1600, 1200, 0.7]])
  })

  test('gives up when it stays too large', async () => {
    const { decode } = fakeDecoder({ sizes: [6 * MB] })

    await expect(preparePhoto(aFile(), decode)).rejects.toMatchObject({ messageKey: 'errors.photo.stillTooLarge' })
  })

  test('does not even open a file of the wrong type', async () => {
    const { decode } = fakeDecoder()

    await expect(preparePhoto(aFile('image/heic'), decode)).rejects.toMatchObject({ messageKey: 'errors.photo.type' })
    expect(decode).not.toHaveBeenCalled()
  })

  // For example a HEIC photo that only carries the name of a JPEG.
  test('rejects a file that cannot be decoded', async () => {
    const decode = vi.fn(async () => {
      throw new Error('text from the browser')
    })

    await expect(preparePhoto(aFile(), decode)).rejects.toMatchObject({ messageKey: 'errors.photo.unreadable' })
  })

  test.each([
    [0, 0],
    [0, 600],
    [800, 0],
  ])('rejects an image of %i x %i pixels', async (width, height) => {
    const { decode, image } = fakeDecoder({ width, height })

    await expect(preparePhoto(aFile(), decode)).rejects.toMatchObject({ messageKey: 'errors.photo.unreadable' })
    expect(image.toJpeg).not.toHaveBeenCalled()
  })

  test.each([
    ['nothing', null],
    ['an empty file', new Blob([], { type: 'image/jpeg' })],
    // A browser that cannot write JPEG answers with another type.
    ['another format', new Blob(['png'], { type: 'image/png' })],
  ])('never returns %s', async (_name, output) => {
    const { decode, image } = fakeDecoder()
    image.toJpeg.mockResolvedValue(output)

    await expect(preparePhoto(aFile(), decode)).rejects.toMatchObject({ messageKey: 'errors.photo.unreadable' })
  })

  test('reports a failure while drawing', async () => {
    const { decode, image } = fakeDecoder()
    image.toJpeg.mockRejectedValue(new Error('out of memory'))

    await expect(preparePhoto(aFile(), decode)).rejects.toMatchObject({ messageKey: 'errors.photo.unreadable' })
  })

  test.each([
    ['success', 500_000],
    ['failure', 6 * MB],
  ])('releases the image after %s', async (_name, size) => {
    const { decode, image } = fakeDecoder({ sizes: [size] })

    await preparePhoto(aFile(), decode).catch(() => {})

    expect(image.release).toHaveBeenCalledTimes(1)
  })
})
