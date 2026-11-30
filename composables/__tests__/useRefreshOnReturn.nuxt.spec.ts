import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { defineComponent } from 'vue'
import { useRefreshOnReturn } from '../useRefreshOnReturn'

enableAutoUnmount(afterEach)

// Stands in for the loading function, so that these tests only look at the timing.
let refresh: ReturnType<typeof vi.fn<() => Promise<void>>>

beforeEach(() => {
  refresh = vi.fn(async () => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function openPage() {
  return mount(defineComponent({
    setup() {
      useRefreshOnReturn(refresh)
      return () => null
    },
  }))
}

function setTabVisibility(visibility: 'visible' | 'hidden') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility)
  document.dispatchEvent(new Event('visibilitychange'))
}

const focusWindow = () => window.dispatchEvent(new Event('focus'))

describe('useRefreshOnReturn', () => {
  // The page loads its data itself when it opens.
  test('does nothing when the page opens', async () => {
    openPage()
    await flushPromises()

    expect(refresh).not.toHaveBeenCalled()
  })

  test('never polls', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] })
    openPage()

    await vi.advanceTimersByTimeAsync(600_000)

    expect(refresh).not.toHaveBeenCalled()
  })

  test('refreshes when the tab becomes visible again', async () => {
    openPage()

    setTabVisibility('hidden')
    await flushPromises()
    expect(refresh).not.toHaveBeenCalled()

    setTabVisibility('visible')
    await flushPromises()
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  test('refreshes when the window gets the focus again', async () => {
    openPage()

    focusWindow()
    await flushPromises()

    expect(refresh).toHaveBeenCalledTimes(1)
  })

  // Coming back to a tab usually fires both events.
  test('refreshes once for both events together', async () => {
    openPage()

    setTabVisibility('visible')
    focusWindow()
    await flushPromises()

    expect(refresh).toHaveBeenCalledTimes(1)
  })

  test('can refresh again after a failed attempt', async () => {
    refresh.mockRejectedValueOnce(new Error('offline'))
    openPage()

    focusWindow()
    await flushPromises()
    focusWindow()
    await flushPromises()

    expect(refresh).toHaveBeenCalledTimes(2)
  })

  test('stops listening when the page is left', async () => {
    const page = openPage()

    page.unmount()
    focusWindow()
    setTabVisibility('visible')
    await flushPromises()

    expect(refresh).not.toHaveBeenCalled()
  })
})
