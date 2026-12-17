import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useSearchInput } from '../useSearchInput'

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
afterEach(() => vi.useRealTimers())

// "applied" is the search the list uses; "apply" changes it.
function create(start = '') {
  const applied = ref(start)
  const apply = vi.fn((term: string) => {
    applied.value = term
  })
  const scope = effectScope()
  const { text, submit } = scope.run(() => useSearchInput(() => applied.value, apply))!
  return { applied, apply, scope, text, submit }
}

// Typing into the field, one change after the other.
async function type(text: { value: string }, value: string) {
  text.value = value
  await nextTick()
}

describe('useSearchInput', () => {
  test('starts with the search that is in use', () => {
    expect(create('Kino').text.value).toBe('Kino')
  })

  test('searches once, a quarter of a second after the last key', async () => {
    const { apply, text } = create()

    await type(text, 'K')
    await vi.advanceTimersByTimeAsync(200)
    await type(text, 'Ki')
    await vi.advanceTimersByTimeAsync(249)
    expect(apply).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(apply.mock.calls).toEqual([['Ki']])
  })

  test('searches without the spaces around the text and keeps them in the field', async () => {
    const { apply, text } = create()

    await type(text, 'Kino ')
    await vi.advanceTimersByTimeAsync(250)

    expect(apply.mock.calls).toEqual([['Kino']])
    expect(text.value).toBe('Kino ')
  })

  test('does not search again for the same words', async () => {
    const { apply, text } = create('Kino')

    await type(text, 'Kino ')
    await vi.advanceTimersByTimeAsync(250)

    expect(apply).not.toHaveBeenCalled()
  })

  test('searches at once on Enter, and only once', async () => {
    const { apply, text, submit } = create()
    await type(text, 'Kino')

    submit()
    await vi.advanceTimersByTimeAsync(250)

    expect(apply.mock.calls).toEqual([['Kino']])
  })

  test('empties the field when the search is reset from outside', async () => {
    const { applied, apply, text } = create('Kino')

    applied.value = ''
    await nextTick()
    await vi.advanceTimersByTimeAsync(250)

    expect(text.value).toBe('')
    expect(apply).not.toHaveBeenCalled()
  })

  test('does not search any more after its component is gone', async () => {
    const { apply, scope, text } = create()
    await type(text, 'Kino')

    scope.stop()
    await vi.advanceTimersByTimeAsync(250)

    expect(apply).not.toHaveBeenCalled()
  })
})
