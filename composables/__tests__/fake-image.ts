import { vi } from 'vitest'
import type { DecodedImage } from '../preparePhoto'

// Stand-ins for files and for the browser's image decoder.
// It lives in a __tests__ folder, so Nuxt does not auto-import it.

export function aFile(type = 'image/jpeg', bytes = 2000, name = 'photo.jpg') {
  return new File([new Uint8Array(bytes)], name, { type })
}

// A decoder for an image of the given size. Each JPEG it makes is as large as
// "sizes" says, one entry per attempt; the last entry repeats.
export function fakeDecoder({ width = 4000, height = 3000, sizes = [500_000] } = {}) {
  const attempts = [...sizes]
  const image = {
    width,
    height,
    toJpeg: vi.fn(async (_width: number, _height: number, _quality: number): Promise<Blob | null> => {
      const size = attempts.length > 1 ? attempts.shift()! : attempts[0]!
      return new Blob([new Uint8Array(size)], { type: 'image/jpeg' })
    }),
    release: vi.fn(),
  } satisfies DecodedImage
  const decode = vi.fn(async (_file: Blob): Promise<DecodedImage> => image)
  return { decode, image }
}
