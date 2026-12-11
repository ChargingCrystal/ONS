import type { LiveEvent } from './liveRules'

// A page says which live signal reloads which of its data, for example:
//   useLiveRefresh({ 'dates.changed': refresh })
// It listens as long as the page is on screen. The channel itself belongs to app.vue.
export function useLiveRefresh(handlers: Partial<Record<LiveEvent, () => unknown>>) {
  const live = useLiveStore()

  const stops = Object.entries(handlers).map(([event, handler]) => {
    return live.listen(event as LiveEvent, () => handler!())
  })

  onScopeDispose(() => stops.forEach(stop => stop()))
}
