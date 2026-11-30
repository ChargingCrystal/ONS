// Refreshes once when somebody comes back to the tab or window. No polling.
// The same pattern as in useSpaceAutoRefresh. Live updates (F10) will replace it.
export function useRefreshOnReturn(refresh: () => Promise<unknown>) {
  let requestRunning = false

  // Coming back often fires both events. While one refresh runs, no other one starts.
  async function onReturn() {
    if (requestRunning || document.visibilityState !== 'visible') {
      return
    }
    requestRunning = true
    try {
      await refresh()
    }
    catch {
      // What is on screen stays. The next return tries again.
    }
    finally {
      requestRunning = false
    }
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', onReturn)
    window.addEventListener('focus', onReturn)
  })

  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', onReturn)
    window.removeEventListener('focus', onReturn)
  })
}
