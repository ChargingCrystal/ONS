import { expect, test } from 'vitest'
import { apiErrorKey } from '../composables/errorKeys'
import de from '../i18n/locales/de.json'
import en from '../i18n/locales/en.json'
import nl from '../i18n/locales/nl.json'

test.each([
  ['upstream_unavailable', 'upstreamUnavailable'],
  ['rate_limited', 'rateLimited'],
] as const)('maps %s to a translated API error', (code, message) => {
  expect(apiErrorKey(code)).toBe(`errors.api.${message}`)
  const translations = [de, en, nl].map(locale => locale.errors.api[message])
  for (const translation of translations) {
    expect(translation).toEqual(expect.stringMatching(/\S/))
  }
  expect(new Set(translations).size).toBe(3)
})
