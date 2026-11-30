import type { SupabaseClient } from '@supabase/supabase-js'

// The one place that reaches Supabase Storage, and only for uploads with a token
// from the API. Everything else about photos goes through /api/photos.
export function useGalleryStorage() {
  const supabase = useNuxtApp().$supabase as SupabaseClient | undefined

  return function upload(reservation: { path: string, token: string }, file: Blob) {
    return uploadToGallery(supabase?.storage, reservation, file)
  }
}
