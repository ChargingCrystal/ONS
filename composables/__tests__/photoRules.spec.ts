import { describe, expect, test } from 'vitest'
import { photoContentTypeSchema, photoUploadMaxBytes } from '../../shared/api-contract'
import {
  PHOTO_INPUT_MAX_BYTES,
  PHOTO_MAX_BYTES,
  PHOTO_TYPES,
  PHOTO_URL_KEEP_MS,
  fitWithin,
  formatUploadTime,
  mergePhotos,
  photoFileError,
} from '../photoRules'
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

describe('merging a new list of photos', () => {
  const photo = (name: string, url: string | null) => ({
    name,
    createdAt: '2026-12-01T12:00:00.000Z',
    url,
    mime: 'image/jpeg' as const,
    size: 1000,
    uploadedBy: null,
  })
  const MINUTE = 60 * 1000
  const NOW = Date.parse('2026-12-01T12:10:00.000Z')

  test('keeps the address of a photo that was loaded a short time ago', () => {
    const merged = mergePhotos({
      current: [photo('a', 'https://s.test/a?t=1')],
      incoming: [photo('a', 'https://s.test/a?t=2')],
      issuedAt: new Map([['a', NOW - MINUTE]]),
      now: NOW,
    })

    expect(merged.photos[0]!.url).toBe('https://s.test/a?t=1')
    expect(merged.issuedAt.get('a')).toBe(NOW - MINUTE)
  })

  test('takes the new address when the old one is about to expire', () => {
    const merged = mergePhotos({
      current: [photo('a', 'https://s.test/a?t=1')],
      incoming: [photo('a', 'https://s.test/a?t=2')],
      issuedAt: new Map([['a', NOW - PHOTO_URL_KEEP_MS]]),
      now: NOW,
    })

    expect(merged.photos[0]!.url).toBe('https://s.test/a?t=2')
    expect(merged.issuedAt.get('a')).toBe(NOW)
  })

  test('keeps the old address one moment before the limit, and renews it at the limit', () => {
    const at = (age: number) => mergePhotos({
      current: [photo('a', 'old')],
      incoming: [photo('a', 'new')],
      issuedAt: new Map([['a', NOW - age]]),
      now: NOW,
    }).photos[0]!.url

    expect(at(PHOTO_URL_KEEP_MS - 1)).toBe('old')
    expect(at(PHOTO_URL_KEEP_MS)).toBe('new')
  })

  // The addresses last five minutes, so the limit must leave time to load the image.
  test('renews addresses before the five minutes are over', () => {
    expect(PHOTO_URL_KEEP_MS).toBeLessThan(5 * MINUTE)
    expect(PHOTO_URL_KEEP_MS).toBeGreaterThan(MINUTE)
  })

  test('takes a new photo as it is and notes when its address arrived', () => {
    const merged = mergePhotos({
      current: [photo('a', 'old')],
      incoming: [photo('b', 'new-b'), photo('a', 'new-a')],
      issuedAt: new Map([['a', NOW - MINUTE]]),
      now: NOW,
    })

    expect(merged.photos.map(entry => [entry.name, entry.url])).toEqual([['b', 'new-b'], ['a', 'old']])
    expect(merged.issuedAt.get('b')).toBe(NOW)
  })

  test('drops a photo that is not in the new list, and forgets its time', () => {
    const merged = mergePhotos({
      current: [photo('a', 'old-a'), photo('b', 'old-b')],
      incoming: [photo('b', 'new-b')],
      issuedAt: new Map([['a', NOW], ['b', NOW]]),
      now: NOW,
    })

    expect(merged.photos.map(entry => entry.name)).toEqual(['b'])
    expect(merged.issuedAt.has('a')).toBe(false)
  })

  test('follows the order of the new list', () => {
    const merged = mergePhotos({
      current: [photo('a', 'x'), photo('b', 'y')],
      incoming: [photo('b', 'y2'), photo('a', 'x2')],
      issuedAt: new Map([['a', NOW], ['b', NOW]]),
      now: NOW,
    })

    expect(merged.photos.map(entry => entry.name)).toEqual(['b', 'a'])
  })

  test('takes the other data of the new list, only the address stays', () => {
    const merged = mergePhotos({
      current: [photo('a', 'old')],
      incoming: [{ ...photo('a', 'new'), size: 2000 }],
      issuedAt: new Map([['a', NOW]]),
      now: NOW,
    })

    expect(merged.photos[0]).toMatchObject({ url: 'old', size: 2000 })
  })

  test.each([
    ['has no time on record', new Map<string, number>(), 'new'],
    ['had no address before', new Map([['a', NOW]]), 'new'],
  ])('takes the new address when the old photo %s', (_name, issuedAt, expected) => {
    const merged = mergePhotos({
      current: [photo('a', issuedAt.has('a') ? null : 'old')],
      incoming: [photo('a', 'new')],
      issuedAt,
      now: NOW,
    })

    expect(merged.photos[0]!.url).toBe(expected)
  })

  test('does not change the lists it was given', () => {
    const current = [photo('a', 'old')]
    const incoming = [photo('a', 'new')]
    const issuedAt = new Map([['a', NOW - MINUTE]])

    mergePhotos({ current, incoming, issuedAt, now: NOW })

    expect(current[0]!.url).toBe('old')
    expect(incoming[0]!.url).toBe('new')
    expect(issuedAt.get('a')).toBe(NOW - MINUTE)
  })
})
