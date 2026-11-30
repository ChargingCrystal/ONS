// Turns a chosen file into the JPEG that gets uploaded.
//
// Every photo is drawn anew, also a small one. The new file contains the picture only,
// so metadata such as the place where a phone photo was taken is not shared.
import { PHOTO_MAX_BYTES, fitWithin, photoFileError } from './photoRules'

// An opened image. decodeInBrowser (browserImage.ts) provides it in the app.
export interface DecodedImage {
  width: number
  height: number
  // Draws the image in the given size and returns it as a JPEG.
  toJpeg: (width: number, height: number, quality: number) => Promise<Blob | null>
  // Frees the memory of the image.
  release: () => void
}

export type ImageDecoder = (file: Blob) => Promise<DecodedImage>

// Show it with t(failure.messageKey).
export class PhotoFailure extends Error {
  constructor(readonly messageKey: string) {
    super(messageKey)
    this.name = 'PhotoFailure'
  }
}

// Longer side in pixels and JPEG quality, from the best result to the smallest file.
const attempts = [
  { edge: 2048, quality: 0.85 },
  { edge: 2048, quality: 0.7 },
  { edge: 1600, quality: 0.7 },
  { edge: 1200, quality: 0.6 },
]

const unreadable = () => new PhotoFailure('errors.photo.unreadable')

export async function preparePhoto(file: File, decode: ImageDecoder) {
  const fileError = photoFileError(file)
  if (fileError) {
    throw new PhotoFailure(fileError)
  }

  // The type only says what the file claims to be. Opening it shows what it is.
  let image: DecodedImage
  try {
    image = await decode(file)
  }
  catch {
    throw unreadable()
  }

  try {
    if (!image.width || !image.height) {
      throw unreadable()
    }
    for (const { edge, quality } of attempts) {
      const { width, height } = fitWithin(image.width, image.height, edge)
      const jpeg = await image.toJpeg(width, height, quality)
      // Never upload an empty or unexpected result.
      if (!jpeg?.size || jpeg.type !== 'image/jpeg') {
        throw unreadable()
      }
      if (jpeg.size <= PHOTO_MAX_BYTES) {
        return jpeg
      }
    }
    throw new PhotoFailure('errors.photo.stillTooLarge')
  }
  catch (error) {
    throw error instanceof PhotoFailure ? error : unreadable()
  }
  finally {
    image.release()
  }
}
