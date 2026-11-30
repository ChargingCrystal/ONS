import type { SupabaseClient } from '@supabase/supabase-js'

// A hanging upload would leave the person with no way out, so it is given up.
export const UPLOAD_GIVE_UP_MS = 120_000

// Sends one file to the private "gallery" bucket. The API issued the path and the
// token, which only work for this one file.
export async function uploadToGallery(
  storage: SupabaseClient['storage'] | undefined,
  reservation: { path: string, token: string },
  file: Blob,
) {
  if (!storage) {
    throw new Error('Storage is not available')
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLong = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('The upload took too long')), UPLOAD_GIVE_UP_MS)
  })
  try {
    const { error } = await Promise.race([
      storage.from('gallery').uploadToSignedUrl(reservation.path, reservation.token, file, { contentType: file.type }),
      tooLong,
    ])
    // The storage client reports most failures this way instead of throwing.
    if (error) {
      throw error
    }
  }
  finally {
    clearTimeout(timer)
  }
}
