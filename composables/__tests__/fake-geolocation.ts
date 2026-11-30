import { vi } from 'vitest'

// A stand-in for navigator.geolocation. The test decides when and how the browser answers.
// It lives in a __tests__ folder, so Nuxt does not auto-import it.

export function fakeGeolocation() {
  let answered: PositionCallback = () => {}
  let refused: PositionErrorCallback = () => {}

  const geolocation = {
    getCurrentPosition: vi.fn((success: PositionCallback, failure?: PositionErrorCallback | null, _options?: PositionOptions) => {
      answered = success
      refused = failure ?? (() => {})
    }),
  }

  return {
    geolocation: geolocation as unknown as Geolocation,
    asked: geolocation.getCurrentPosition,
    // The browser knows where the device is.
    succeed(latitude: number, longitude: number) {
      answered({ coords: { latitude, longitude } } as GeolocationPosition)
    },
    // 1: permission denied, 2: position unavailable, 3: timeout.
    fail(code: 1 | 2 | 3) {
      refused({ code, message: 'text from the browser' } as GeolocationPositionError)
    },
  }
}

// Puts the stand-in into the browser (or removes geolocation with "undefined").
// Call the returned function after the test.
export function installGeolocation(geolocation: Geolocation | undefined) {
  const before = Object.getOwnPropertyDescriptor(navigator, 'geolocation')
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: geolocation })
  return () => {
    if (before) {
      Object.defineProperty(navigator, 'geolocation', before)
    }
    else {
      delete (navigator as { geolocation?: Geolocation }).geolocation
    }
  }
}
