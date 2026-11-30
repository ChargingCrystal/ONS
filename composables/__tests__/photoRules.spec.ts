import { describe, expect, test } from 'vitest'
import { photoContentTypeSchema, photoUploadMaxBytes } from '../../shared/api-contract'
import { PHOTO_INPUT_MAX_BYTES, PHOTO_MAX_BYTES, PHOTO_TYPES, fitWithin, formatUploadTime, photoFileError } from '../photoRules'
import { aFile } from './fake-image'

const MB = 1024 * 1024

describe('choosing a file', () => {
  test.each(['image/jpeg', 'image/png', 'image/webp'])('accepts %s', (type) => {
    expect(photoFileError(aFile(type))).toBeUndefined()
  })

  test.each([
    ['an iPhone photo', 'image/heic', 'IMG_1.heic'],
    ['an animation', 'image/gif', 'a.gif'],
    ['a vector image', 'image/svg+xml', 'a.svg'],
    ['a video', 'video/mp4', 'a.mp4'],
    ['a document', 'application/pdf', 'a.pdf'],
    ['a file without a known type', '', 'IMG_2.heic'],
  ])('rejects %s', (_name, type, fileName) => {
    expect(photoFileError(aFile(type, 100, fileName))).toBe('errors.photo.type')
  })

  test('rejects an empty file', () => {
    expect(photoFileError(aFile('image/jpeg', 0))).toBe('errors.photo.unreadable')
  })

  // Larger than the upload limit is fine, because the photo is made smaller first.
  test('accepts up to 25 MB', () => {
    expect(PHOTO_INPUT_MAX_BYTES).toBe(25 * MB)
    expect(photoFileError(aFile('image/jpeg', 25 * MB))).toBeUndefined()
    expect(photoFileError(aFile('image/jpeg', 25 * MB + 1))).toBe('errors.photo.tooLarge')
  })

  test('agrees with the contract on types and the upload limit', () => {
    expect([...PHOTO_TYPES]).toEqual(photoContentTypeSchema.options)
    expect(PHOTO_MAX_BYTES).toBe(photoUploadMaxBytes)
  })
})

describe('the size of the stored photo', () => {
  test.each([
    [4000, 3000, 2048, 1536],
    [3000, 4000, 1536, 2048],
    [8000, 2000, 2048, 512],
    [800, 600, 800, 600],
    [2048, 2048, 2048, 2048],
    [10000, 1, 2048, 1],
  ])('turns %i x %i into %i x %i', (width, height, newWidth, newHeight) => {
    expect(fitWithin(width, height, 2048)).toEqual({ width: newWidth, height: newHeight })
  })
})

describe('the upload time', () => {
  test.each([
    ['de-DE', '30. November 2026', '13:05'],
    ['en-GB', '30 November 2026', '13:05'],
    ['nl-NL', '30 november 2026', '13:05'],
  ])('is written in the form of %s', (locale, date, time) => {
    const text = formatUploadTime('2026-11-30T12:05:00+00:00', locale, 'Europe/Berlin')

    expect(text).toContain(date)
    expect(text).toContain(time)
  })
})
