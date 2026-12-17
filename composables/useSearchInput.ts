import { SEARCH_DEBOUNCE_MS, normalizeSearch } from './datesTableRules'

// The text of a search field. It searches a moment after the last key, or at once on Enter.
//   const { text, submit } = useSearchInput(() => props.search, value => emit('search', value))
// "applied" is the search that the list uses; it can be reset from outside.
export function useSearchInput(applied: () => string, apply: (term: string) => void) {
  const text = ref(applied())
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancel() {
    clearTimeout(timer)
    timer = undefined
  }

  function submit() {
    cancel()
    const term = normalizeSearch(text.value)
    if (term !== applied()) {
      apply(term)
    }
  }

  watch(text, () => {
    cancel()
    timer = setTimeout(submit, SEARCH_DEBOUNCE_MS)
  })

  // A reset from outside empties the field. Spaces that were just typed stay.
  watch(applied, (term) => {
    if (term !== normalizeSearch(text.value)) {
      cancel()
      text.value = term
    }
  })

  onScopeDispose(cancel)

  return { text, submit }
}
