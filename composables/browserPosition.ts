// The current position of the device, asked from the browser.
// Browsers only allow this on HTTPS pages and on localhost.

// How long the browser may search once it is allowed to.
const BROWSER_TIMEOUT_MS = 10_000
// Our own limit. Some browsers never answer when the permission question is dismissed.
export const POSITION_GIVE_UP_MS = 20_000

// Show it with t(failure.messageKey). Text from the browser is never shown.
export class PositionFailure extends Error {
  constructor(readonly messageKey: string) {
    super(messageKey)
    this.name = 'PositionFailure'
  }
}

// The codes of GeolocationPositionError.
const failureKeys: Record<number, string> = {
  1: 'errors.position.denied',
  2: 'errors.position.unavailable',
  3: 'errors.position.timeout',
}

export function browserPosition(source: Geolocation | undefined = globalThis.navigator?.geolocation) {
  return new Promise<{ lat: number, lon: number }>((resolve, reject) => {
    if (!source) {
      reject(new PositionFailure('errors.position.unsupported'))
      return
    }
    const giveUp = setTimeout(() => {
      reject(new PositionFailure('errors.position.timeout'))
    }, POSITION_GIVE_UP_MS)

    source.getCurrentPosition(
      ({ coords }) => {
        clearTimeout(giveUp)
        resolve({ lat: coords.latitude, lon: coords.longitude })
      },
      (error) => {
        clearTimeout(giveUp)
        reject(new PositionFailure(failureKeys[error.code] ?? 'errors.position.unavailable'))
      },
      // A rough position is enough, so GPS does not have to be switched on.
      // maximumAge: a position from the last minute may be used again.
      { enableHighAccuracy: false, timeout: BROWSER_TIMEOUT_MS, maximumAge: 60_000 },
    )
  })
}
