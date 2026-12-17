import { afterEach, describe, expect, test, vi } from 'vitest'
import { effectScope } from 'vue'
import { useMediaQuery } from '../useMediaQuery'
import { fakeScreen } from './fake-screen'

afterEach(() => vi.restoreAllMocks())

function create() {
  const scope = effectScope()
  const matches = scope.run(() => useMediaQuery('(min-width: 48rem)'))!
  return { scope, matches }
}

describe('useMediaQuery', () => {
  test('knows the answer right away', () => {
    const screen = fakeScreen('tablet')

    expect(create().matches.value).toBe(true)
    expect(screen.matchMedia).toHaveBeenCalledWith('(min-width: 48rem)')
  })

  test('follows the screen', () => {
    const screen = fakeScreen('phone')
    const { matches } = create()
    expect(matches.value).toBe(false)

    screen.resize('tablet')

    expect(matches.value).toBe(true)
  })

  test('stops listening with its component', () => {
    const screen = fakeScreen('phone')
    const { scope } = create()

    scope.stop()

    expect(screen.listeners.size).toBe(0)
  })
})
