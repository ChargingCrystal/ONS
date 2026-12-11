import { beforeEach, describe, expect, test, vi } from 'vitest'
import { resetLive } from '../../composables/__tests__/reset-live'
import { useLiveStore } from '../live'

beforeEach(() => {
  resetLive()
})

const gate = () => {
  let open = () => {}
  const closed = new Promise<void>((resolve) => {
    open = resolve
  })
  return { closed, open }
}

describe('listening', () => {
  test('tells only the listeners of the event that arrived', async () => {
    const live = useLiveStore()
    const dates = vi.fn()
    const photos = vi.fn()
    live.listen('dates.changed', dates)
    live.listen('photos.changed', photos)

    await live.dispatch('dates.changed')

    expect(dates).toHaveBeenCalledTimes(1)
    expect(photos).not.toHaveBeenCalled()
  })

  test('hands over what the signal carried', async () => {
    const live = useLiveStore()
    const listener = vi.fn()
    live.listen('space.changed', listener)

    await live.dispatch('space.changed', { reason: 'deleted' })

    expect(listener).toHaveBeenCalledWith({ reason: 'deleted' })
  })

  test('tells every listener of one event', async () => {
    const live = useLiveStore()
    const first = vi.fn()
    const second = vi.fn()
    live.listen('dates.changed', first)
    live.listen('dates.changed', second)

    await live.dispatch('dates.changed')

    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })

  test('stops telling a listener that was removed', async () => {
    const live = useLiveStore()
    const listener = vi.fn()
    const stop = live.listen('dates.changed', listener)

    stop()
    await live.dispatch('dates.changed')

    expect(listener).not.toHaveBeenCalled()
  })

  test('does not stop another listener of the same function when one registration is removed', async () => {
    const live = useLiveStore()
    const listener = vi.fn()
    const stop = live.listen('dates.changed', listener)
    live.listen('dates.changed', listener)

    stop()
    await live.dispatch('dates.changed')

    expect(listener).toHaveBeenCalledTimes(1)
  })

  test('keeps going when a listener fails', async () => {
    const live = useLiveStore()
    const after = vi.fn()
    live.listen('dates.changed', async () => {
      throw new Error('offline')
    })
    live.listen('dates.changed', after)

    await expect(live.dispatch('dates.changed')).resolves.toBeUndefined()

    expect(after).toHaveBeenCalledTimes(1)
  })

  test('also copes with a listener that throws at once', async () => {
    const live = useLiveStore()
    live.listen('dates.changed', () => {
      throw new Error('broken')
    })

    await expect(live.dispatch('dates.changed')).resolves.toBeUndefined()
  })
})

// Several changes arrive in a row, for example when somebody adds many dates.
describe('a burst of signals', () => {
  test('starts one more run after the running one, not one per signal', async () => {
    const live = useLiveStore()
    const first = gate()
    const listener = vi.fn()
      .mockImplementationOnce(() => first.closed)
      .mockImplementation(async () => {})
    live.listen('dates.changed', listener)

    const running = live.dispatch('dates.changed')
    const more = [live.dispatch('dates.changed'), live.dispatch('dates.changed'), live.dispatch('dates.changed')]
    expect(listener).toHaveBeenCalledTimes(1)
    first.open()
    await Promise.all([running, ...more])

    expect(listener).toHaveBeenCalledTimes(2)
  })

  test('runs again for a signal that arrived while the listener was busy', async () => {
    const live = useLiveStore()
    const first = gate()
    const seen: string[] = []
    live.listen('dates.changed', async () => {
      seen.push('run')
      await first.closed
    })

    const running = live.dispatch('dates.changed')
    const late = live.dispatch('dates.changed')
    first.open()
    await Promise.all([running, late])

    expect(seen).toEqual(['run', 'run'])
  })

  test('does not mix up two different listeners', async () => {
    const live = useLiveStore()
    const first = gate()
    const slow = vi.fn(() => first.closed)
    const quick = vi.fn()
    live.listen('dates.changed', slow)
    live.listen('photos.changed', quick)

    const running = live.dispatch('dates.changed')
    await live.dispatch('photos.changed')
    await live.dispatch('photos.changed')
    first.open()
    await running

    expect(quick).toHaveBeenCalledTimes(2)
    expect(slow).toHaveBeenCalledTimes(1)
  })
})

describe('refreshing everything', () => {
  test('runs every listener once, also when it listens to two events', async () => {
    const live = useLiveStore()
    const both = vi.fn()
    const photos = vi.fn()
    live.listen('dates.changed', both)
    live.listen('locations.changed', both)
    live.listen('photos.changed', photos)

    await live.refreshAll()

    expect(both).toHaveBeenCalledTimes(1)
    expect(photos).toHaveBeenCalledTimes(1)
  })

  test('keeps going when a listener fails', async () => {
    const live = useLiveStore()
    const after = vi.fn()
    live.listen('dates.changed', async () => {
      throw new Error('offline')
    })
    live.listen('photos.changed', after)

    await live.refreshAll()

    expect(after).toHaveBeenCalledTimes(1)
  })
})

describe('the connection', () => {
  test('is connecting at first', () => {
    expect(useLiveStore().connection).toBe('connecting')
  })

  test('can change', () => {
    const live = useLiveStore()

    live.setConnection('live')
    expect(live.connection).toBe('live')

    live.setConnection('offline')
    expect(live.connection).toBe('offline')
  })
})
