import type { DashboardResponse } from '../shared/api-contract'
import type { Countdown } from './dashboardRules'

export type DashboardStatus = 'loading' | 'failed' | 'noSpace' | 'ready'

// How often the countdown moves on while the page is open. It needs no request.
const CLOCK_INTERVAL_MS = 60_000

// The numbers of the dashboard (F7, F8) and the countdown to the next date.
//   const { status, data, countdown, load } = useDashboard()
export function useDashboard() {
  const api = useApi()
  const space = useSpace()

  const status = ref<DashboardStatus>('loading')
  // Replaced as a whole with every answer.
  const data = shallowRef<DashboardResponse>()
  const loadError = ref<string>()
  // Readings of performance.now(): when the data arrived, and the latest one.
  const receivedAt = ref(0)
  const elapsedNow = ref(0)
  // Only the answer to the newest load counts.
  let newest = 0

  const countdown = computed<Countdown>(() => {
    const board = data.value
    if (!board) {
      return { state: 'none' }
    }
    const now = serverNow(board.serverTime, receivedAt.value, elapsedNow.value)
    return countdownTo(board.nextMeeting?.meeting_at, now)
  })

  const clock = setInterval(() => {
    elapsedNow.value = performance.now()
  }, CLOCK_INTERVAL_MS)
  onScopeDispose(() => clearInterval(clock))

  // Without a space the dashboard only contains zeros, so the space is asked as well.
  async function request() {
    const [, answer] = await Promise.all([
      space.refresh(),
      api<DashboardResponse>('/api/dashboard').then(
        board => ({ board, arrivedAt: performance.now(), error: undefined }),
        (error: unknown) => ({ board: undefined, arrivedAt: 0, error }),
      ),
    ])
    return answer
  }

  // Puts an answer on screen. Returns false if it holds nothing to show.
  function show({ board, arrivedAt }: Awaited<ReturnType<typeof request>>) {
    if (space.state.value.status === 'none') {
      data.value = undefined
      status.value = 'noSpace'
      return true
    }
    if (!board) {
      return false
    }
    data.value = board
    receivedAt.value = arrivedAt
    elapsedNow.value = arrivedAt
    loadError.value = undefined
    status.value = 'ready'
    return true
  }

  async function load() {
    newest += 1
    const mine = newest
    status.value = 'loading'
    loadError.value = undefined

    const answer = await request()
    if (mine !== newest || show(answer)) {
      return
    }
    loadError.value = answer.error instanceof ApiError ? answer.error.messageKey : 'errors.unexpected'
    status.value = 'failed'
  }

  // Loads again without leaving the screen, for somebody who comes back.
  // If it fails, what is on screen stays.
  async function refresh() {
    if (status.value === 'loading') {
      return
    }
    const mine = newest
    const answer = await request()
    if (mine === newest) {
      show(answer)
    }
  }

  return { status, data, loadError, countdown, load, refresh }
}
