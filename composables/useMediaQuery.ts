// Whether a CSS media query matches right now, for example "(min-width: 48rem)".
// For what CSS cannot do: render one of two views instead of hiding one of them.
// Browser only; the pages that use it are not rendered on the server.
export function useMediaQuery(query: string) {
  const matches = ref(false)

  if (import.meta.client) {
    const media = window.matchMedia(query)
    const follow = (event: { matches: boolean }) => {
      matches.value = event.matches
    }
    matches.value = media.matches
    media.addEventListener('change', follow)
    onScopeDispose(() => media.removeEventListener('change', follow))
  }

  return matches
}
