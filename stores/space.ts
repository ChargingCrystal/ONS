import type { SpaceResponse } from '../shared/api-contract'

// A message about the last action, shown above the space screens.
export interface SpaceNotice {
  messageKey: string
  tone: 'info' | 'error'
}

// What the app knows about the space. Requests live in composables/useSpace.ts.
export const useSpaceStore = defineStore('space', () => {
  const session = useSessionStore()

  // undefined: not loaded yet. null: the person has no space.
  const space = ref<SpaceResponse | null>()
  const loadError = ref<string>()
  const notice = ref<SpaceNotice>()

  const state = computed(() => spaceState({
    space: space.value,
    userId: session.user?.id,
    loadError: loadError.value,
  }))

  const spaceId = computed(() => space.value?.id)
  // The API sends "deletion" as null for an active space, and not at all before migration 009.
  const deletionPending = computed(() => Boolean(space.value?.deletion))
  // null: no waiting time is left, so the deletion can be retried at once.
  const retryAt = computed(() => space.value?.deletion?.retryAt ?? null)

  // Only the answer to the newest request counts.
  let newest = 0

  function startRequest() {
    newest += 1
    const mine = newest
    return {
      loaded(answer: SpaceResponse | null) {
        if (mine === newest) {
          space.value = answer
          loadError.value = undefined
        }
      },
      // discardOld: what is on screen is known to be out of date.
      failed(messageKey: string, { discardOld = false } = {}) {
        if (mine === newest) {
          if (discardOld) {
            space.value = undefined
          }
          loadError.value = messageKey
        }
      },
    }
  }

  // A 202 answer says that the deletion is pending. This is true even before the space is loaded again.
  function markDeletionPending(until: string) {
    if (space.value) {
      startRequest().loaded({ ...space.value, deletion: { retryAt: until } })
    }
  }

  function clear() {
    newest += 1
    space.value = undefined
    loadError.value = undefined
    notice.value = undefined
  }

  // The next person on this device must never see the previous space.
  watch(() => session.user?.id, (_id, previous) => {
    // Nothing to forget when the session is read for the first time.
    if (previous !== undefined) {
      clear()
    }
  }, { flush: 'sync' })

  return { state, notice, spaceId, deletionPending, retryAt, startRequest, markDeletionPending, clear }
})
