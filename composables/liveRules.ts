// Rules for the live updates through Supabase Realtime (README, "Live updates").
// Pure functions: the channel itself is handled in composables/useLiveUpdates.ts.

// The signals of the API. Each one names what changed, not the data itself.
export const LIVE_EVENTS = ['dates.changed', 'photos.changed', 'locations.changed', 'space.changed'] as const

export type LiveEvent = (typeof LIVE_EVENTS)[number]

// While the channel is not subscribed, everything is loaded again this often. Rarely, because
// it is only a fallback: signals that were lost are made up for by the load after a reconnect.
export const FALLBACK_POLL_MS = 60_000

export type Connection = 'connecting' | 'live' | 'offline'

// The private topic of one user. The server only lets that user listen.
export function liveTopic(userId: string) {
  return `ons:user:${userId}`
}

// What the status of the channel means for the app. Only "SUBSCRIBED" counts as live:
// a status that this code does not know must not look like a working connection.
export function connectionOf(status: string | undefined): Connection {
  if (status === undefined) {
    return 'connecting'
  }
  return status === 'SUBSCRIBED' ? 'live' : 'offline'
}

// The pages that make no sense without a space. Route names look like "dates___en".
const SPACE_PAGES = ['dashboard', 'dates', 'map', 'photos']
const LANGUAGES = ['de', 'en', 'nl'] as const

export function spaceRequired(routeName: unknown) {
  return typeof routeName === 'string' && SPACE_PAGES.includes(routeName.split('___')[0]!)
}

export function languageOfRoute(routeName: unknown) {
  if (typeof routeName !== 'string') {
    return undefined
  }
  const language = routeName.split('___')[1]
  return LANGUAGES.find(candidate => candidate === language)
}

// The text for somebody whose space has gone away while they were looking at it.
export function lostSpaceMessageKey(reason: unknown) {
  return reason === 'deleted' ? 'space.notice.deleted' : 'errors.space.noLongerInSpace'
}
