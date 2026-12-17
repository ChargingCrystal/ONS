import { vi } from 'vitest'

// A stand-in for window.matchMedia, so that a test decides how wide the screen is.
// Call vi.restoreAllMocks() after the test.
// It lives in a __tests__ folder, so Nuxt does not auto-import it.

export type ScreenKind = 'phone' | 'tablet'

export function fakeScreen(initial: ScreenKind) {
  let kind = initial
  const listeners = new Set<(event: { matches: boolean }) => void>()

  const media = {
    get matches() {
      return kind === 'tablet'
    },
    addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => listeners.delete(listener),
  }
  const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation(() => media as unknown as MediaQueryList)

  return {
    matchMedia,
    listeners,
    resize(next: ScreenKind) {
      kind = next
      listeners.forEach(listener => listener({ matches: media.matches }))
    },
  }
}
