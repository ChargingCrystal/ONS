import { useNuxtApp } from '#app'
import { usePhotoUploadStore } from '../../stores/photoUpload'
import { resetSpace } from './reset-space'

// The Nuxt test app lives for a whole test file, so each test needs fresh stores.
// The upload store goes first, because it watches the session store.
export function resetUpload() {
  const store = usePhotoUploadStore()
  store.clear()
  store.$dispose()
  delete (useNuxtApp().$pinia as { state: { value: Record<string, unknown> } }).state.value.photoUpload
  resetSpace()
}
