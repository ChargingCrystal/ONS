import type { SpaceResponse } from '../shared/api-contract'
import type { ApiErrorCode } from '../shared/api-errors'

export interface Outcome {
  ok: boolean
  // Message key to show at the field the person typed into.
  fieldError?: string
}

// What one error code means for one action.
interface Reaction {
  fieldError?: string
  notice?: SpaceNotice
  // The screen is out of date and has to be loaded again.
  reload?: boolean
}

type Reactions = Partial<Record<ApiErrorCode, Reaction>>

const alreadyInSpace: Reaction = {
  notice: { messageKey: 'errors.space.alreadyInSpace', tone: 'error' },
  reload: true,
}

const createReactions: Reactions = {
  already_paired: alreadyInSpace,
}

const joinReactions: Reactions = {
  already_paired: alreadyInSpace,
  invite_invalid: { fieldError: 'errors.space.inviteInvalid' },
  validation_failed: { fieldError: 'errors.form.inviteCodeShape' },
}

const inviteReactions: Reactions = {
  // For this route the code means that the second place is taken.
  already_paired: { notice: { messageKey: 'errors.space.partnerJoined', tone: 'info' }, reload: true },
  no_space: { notice: { messageKey: 'errors.space.noLongerInSpace', tone: 'error' }, reload: true },
  // The space is being deleted: load it again, so that the screen shows the deletion.
  space_deleting: { reload: true },
}

const nameReactions: Reactions = {
  validation_failed: { fieldError: 'errors.form.displayNameInvalid' },
}

function messageKeyOf(error: unknown) {
  return error instanceof ApiError ? error.messageKey : 'errors.unexpected'
}

// Everything a person can do with their space.
//   const { state, notice, join } = useSpace()
export function useSpace() {
  const api = useApi()
  const session = useSessionStore()
  const store = useSpaceStore()

  const state = computed(() => store.state)
  const notice = computed(() => store.notice)
  const spaceId = computed(() => store.spaceId)
  const deletionPending = computed(() => store.deletionPending)
  const retryAt = computed(() => store.retryAt)

  // Loads the space. Returns false if that failed; the state then says why.
  async function load({ discardOld = false } = {}) {
    const request = store.startRequest()
    try {
      // The answer is empty (204) for somebody without a space.
      const answer = await api<SpaceResponse | ''>('/api/space')
      request.loaded(answer || null)
      return true
    }
    catch (error) {
      request.failed(messageKeyOf(error), { discardOld })
      return false
    }
  }

  function refresh() {
    return load()
  }

  // After a change, the old picture must not stay if the new one cannot be loaded.
  function reload() {
    return load({ discardOld: true })
  }

  // Removes the last message and notes who is acting now.
  async function begin() {
    store.notice = undefined
    await session.init()
    return session.user?.id
  }

  // A message is only for the person who started the action. If the session ended
  // on the way, it would be left for whoever signs in next.
  function tell(message: SpaceNotice, person: string | undefined) {
    if (session.user?.id === person) {
      store.notice = message
    }
  }

  // Runs one request that changes something, and turns failures into messages.
  async function act(request: () => Promise<void>, reactions: Reactions = {}): Promise<Outcome> {
    const person = await begin()
    try {
      await request()
      return { ok: true }
    }
    catch (error) {
      const code = error instanceof ApiError ? error.code : undefined
      const reaction = code ? reactions[code] : undefined
      if (reaction?.reload) {
        await reload()
      }
      if (reaction?.fieldError) {
        return { ok: false, fieldError: reaction.fieldError }
      }
      tell(reaction?.notice ?? { messageKey: messageKeyOf(error), tone: 'error' }, person)
      return { ok: false }
    }
  }

  function create() {
    return act(async () => {
      await api('/api/space', { method: 'POST' })
      await reload()
    }, createReactions)
  }

  async function join(code: string): Promise<Outcome> {
    const fieldError = inviteCodeError(code)
    if (fieldError) {
      return { ok: false, fieldError }
    }
    return act(async () => {
      await api('/api/space/join', { method: 'POST', body: { code: normalizeInviteCode(code) } })
      await reload()
    }, joinReactions)
  }

  function renewInvite() {
    return act(async () => {
      await api('/api/space/invite', { method: 'POST' })
      await reload()
    }, inviteReactions)
  }

  async function saveName(name: string): Promise<Outcome> {
    const fieldError = displayNameError(name)
    if (fieldError) {
      return { ok: false, fieldError }
    }
    return act(async () => {
      await api('/api/profile', { method: 'PUT', body: { display_name: name.trim() } })
      await reload()
    }, nameReactions)
  }

  // Handles the answer of a request that removes the space or the last membership.
  //   204: it is done, and the space is gone.
  //   202: existing uploads still protect the space. The deletion is pending and the person stays.
  async function settleRemoval(answer: unknown, done: SpaceNotice) {
    const pending = pendingDeletionOf(answer)
    if (!pending) {
      store.startRequest().loaded(null)
      store.notice = done
      return
    }
    store.markDeletionPending(pending.retryAt)
    store.notice = { messageKey: 'space.notice.deletionScheduled', tone: 'info' }
    // The reload only confirms what the answer said. If it fails, the known state stays.
    await refresh()
  }

  function leave() {
    return act(async () => {
      const answer = await api<unknown>('/api/space/membership', { method: 'DELETE' })
      await settleRemoval(answer, { messageKey: 'space.notice.left', tone: 'info' })
    })
  }

  // The id ties the request to the space that the person confirmed.
  function deleteSpace(id: string) {
    return act(async () => {
      const answer = await api<unknown>('/api/space', { method: 'DELETE', body: { spaceId: id } })
      await settleRemoval(answer, { messageKey: 'space.notice.deleted', tone: 'info' })
    })
  }

  // Tries again after a 202, with the id of the space that is being deleted.
  async function retryDeletion(): Promise<Outcome> {
    const id = store.spaceId
    return id ? deleteSpace(id) : { ok: false }
  }

  // The warning before leaving depends on whether somebody stays behind.
  // Returns true if it can be shown.
  async function checkBeforeLeaving() {
    const person = await begin()
    const request = store.startRequest()
    try {
      const answer = await api<SpaceResponse | ''>('/api/space')
      request.loaded(answer || null)
    }
    catch (error) {
      tell({ messageKey: messageKeyOf(error), tone: 'error' }, person)
      return false
    }
    return store.state.status === 'waiting' || store.state.status === 'paired'
  }

  return {
    state,
    notice,
    spaceId,
    deletionPending,
    retryAt,
    refresh,
    create,
    join,
    renewInvite,
    saveName,
    leave,
    deleteSpace,
    retryDeletion,
    checkBeforeLeaving,
  }
}
