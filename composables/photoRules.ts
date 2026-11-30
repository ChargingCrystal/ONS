// Limits and calculations for photos (F3). The API and the storage bucket check again.
// A test compares types and upload limit with shared/api-contract.ts.

export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
// The largest file that may be uploaded.
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024
// The largest file that may be chosen. It is made smaller before the upload.
export const PHOTO_INPUT_MAX_BYTES = 25 * 1024 * 1024

// Checks a chosen file by what the browser says about it, before opening it.
export function photoFileError(file: File) {
  if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) {
    return 'errors.photo.type'
  }
  if (file.size === 0) {
    return 'errors.photo.unreadable'
  }
  return file.size > PHOTO_INPUT_MAX_BYTES ? 'errors.photo.tooLarge' : undefined
}

// The size of an image whose longer side is at most "edge" pixels. Never enlarges.
export function fitWithin(width: number, height: number, edge: number) {
  const scale = Math.min(1, edge / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

// When a photo was added, in the time zone of the viewer. Tests pass a fixed zone.
export function formatUploadTime(moment: string, locale: string, timeZone?: string) {
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short', timeZone })
  return format.format(new Date(moment))
}
