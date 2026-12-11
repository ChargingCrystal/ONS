import { useNuxtApp } from '#app'
import { useLiveStore } from '../../stores/live'

// The Nuxt test app lives for a whole test file, so each test needs a fresh live store.
export function resetLive() {
  useLiveStore().$dispose()
  delete (useNuxtApp().$pinia as { state: { value: Record<string, unknown> } }).state.value.live
}
