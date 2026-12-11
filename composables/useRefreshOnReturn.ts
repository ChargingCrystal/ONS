// Refreshes once when somebody comes back to the tab or window. No polling.
// Live updates (useLiveRefresh) show changes as they happen. This stays for what a signal cannot
// cover: a tab that slept, and photo addresses that expire after five minutes.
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
