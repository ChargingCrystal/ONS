import type { LocationResponse, UpdateLocationRequest } from '../shared/api-contract'

export type LocationStatus = 'loading' | 'failed' | 'noSpace' | 'ready'

// What the form hands over: the raw text of both fields.
export interface TypedLocation {
  lat: string
  lon: string
}

// The result of one change. The keys name texts to show where the person acted.
export interface LocationOutcome {
  ok: boolean
  messageKey?: string
  latError?: string
  lonError?: string
}

// Both locations, their distance and midpoint (F6).
// Coordinates must never be logged or put into an address of the app.
//   const { status, hasMine, distanceKm, load, save } = useLocation()
export function useLocation() {
  const api = useApi()
  const space = useSpace()
  const session = useSessionStore()

  const status = ref<LocationStatus>('loading')
  // Replaced as a whole with every answer.
  const data = shallowRef<LocationResponse>()
  const loadError = ref<string>()
  // True while a change is on the way. There is only one at a time.
  const busy = ref(false)
  // True while the browser is asked for the position.
  const locating = ref(false)
  // Only the answer to the newest load counts.
  let newest = 0
  // True once the page that uses this composable has been left.
  let left = false

  onScopeDispose(() => {
    left = true
  })

  const mine = computed(() => data.value?.partners.find(place => place.user_id === session.user?.id))
  const hasMine = computed(() => Boolean(mine.value))
  const hasPartners = computed(() => Boolean(data.value?.partners.some(place => place !== mine.value)))
  // The places as the API rounded them, without the user ids. For the map.
  const partner = computed(() => data.value?.partners.find(place => place !== mine.value))
  const myPlace = computed(() => (mine.value ? { lat: mine.value.lat, lon: mine.value.lon } : null))
  const partnerPlace = computed(() => (partner.value ? { lat: partner.value.lat, lon: partner.value.lon } : null))
  // The API calculates both. They are null until both locations are there.
  const distanceKm = computed(() => data.value?.distanceKm ?? null)
  const midpoint = computed(() => data.value?.midpoint ?? null)

  // Without a space the location route answers with an empty result, so the space is asked as well.
  async function request() {
    const [, answer] = await Promise.all([
      space.refresh(),
      api<LocationResponse>('/api/location').then(
        locations => ({ locations, error: undefined }),
        (error: unknown) => ({ locations: undefined, error }),
      ),
    ])
    return answer
  }

  function messageKeyOf(error: unknown) {
    return error instanceof ApiError ? error.messageKey : 'errors.unexpected'
  }

  function showNoSpace() {
    data.value = undefined
    status.value = 'noSpace'
  }

  // Puts an answer on screen. Returns false if it holds nothing to show.
  function show({ locations }: Awaited<ReturnType<typeof request>>) {
    if (space.state.value.status === 'none') {
      showNoSpace()
      return true
    }
    if (!locations) {
      return false
    }
    data.value = locations
    loadError.value = undefined
    status.value = 'ready'
    return true
  }

  // Asks again and shows the answer. If there is none, the page says why:
  // used when what is on screen is missing or outdated.
  async function fetchOrFail() {
    newest += 1
    const mine = newest
    const answer = await request()
    if (mine !== newest || show(answer)) {
      return
    }
    data.value = undefined
    loadError.value = messageKeyOf(answer.error)
    status.value = 'failed'
  }

  async function load() {
    status.value = 'loading'
    loadError.value = undefined
    await fetchOrFail()
  }

  // Loads again without leaving the screen, for somebody who comes back.
  // If it fails, what is on screen stays.
  async function refresh() {
    if (status.value === 'loading') {
      return
    }
    const before = newest
    const answer = await request()
    if (before === newest) {
      show(answer)
    }
  }

  // Runs one change. While it runs, further ones are ignored.
  async function change(action: () => Promise<LocationOutcome>): Promise<LocationOutcome> {
    if (busy.value) {
      return { ok: false }
    }
    busy.value = true
    try {
      return await action()
    }
    catch (error) {
      if (error instanceof PositionFailure) {
        return { ok: false, messageKey: error.messageKey }
      }
      if (error instanceof ApiError && error.code === 'no_space') {
        showNoSpace()
        return { ok: false }
      }
      return { ok: false, messageKey: messageKeyOf(error) }
    }
    finally {
      busy.value = false
    }
  }

  async function put(place: { lat: number, lon: number }): Promise<LocationOutcome> {
    const body: UpdateLocationRequest = { lat: roundCoordinate(place.lat), lon: roundCoordinate(place.lon) }
    await api('/api/location', { method: 'PUT', body: { ...body } })
    // Distance and midpoint come from the API, so the new state is loaded.
    await fetchOrFail()
    return { ok: true }
  }

  async function save(typed: TypedLocation): Promise<LocationOutcome> {
    const latError = latitudeError(typed.lat)
    const lonError = longitudeError(typed.lon)
    if (latError || lonError) {
      return { ok: false, latError, lonError }
    }
    return change(() => put({ lat: coordinateFromInput(typed.lat)!, lon: coordinateFromInput(typed.lon)! }))
  }

  // Only call this after somebody asked for it: the browser then asks for permission.
  function saveCurrentPosition() {
    return change(async () => {
      const person = session.user?.id
      locating.value = true
      let place
      try {
        place = await browserPosition()
      }
      finally {
        locating.value = false
      }
      // The answer can take a while. Nothing is saved after the page was left,
      // or under the account of somebody who signed in meanwhile.
      if (left || session.user?.id !== person) {
        return { ok: false }
      }
      return put(place)
    })
  }

  function remove() {
    return change(async () => {
      await api('/api/location', { method: 'DELETE' })
      await fetchOrFail()
      return { ok: true }
    })
  }

  return {
    status,
    loadError,
    busy,
    locating,
    hasMine,
    hasPartners,
    myPlace,
    partnerPlace,
    distanceKm,
    midpoint,
    load,
    refresh,
    save,
    saveCurrentPosition,
    remove,
  }
}
