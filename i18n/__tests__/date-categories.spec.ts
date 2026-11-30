import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { DATE_CATEGORIES } from '../../shared/date-categories'

// The backend owns the category keys. Every key needs a label in every language.
describe('date category labels', () => {
  test.each(['de', 'en', 'nl'])('%s names exactly the categories of the API', (locale) => {
    const file = new URL(`../locales/${locale}.json`, import.meta.url)
    const messages = JSON.parse(readFileSync(file, 'utf8'))

    expect(Object.keys(messages.dates?.category ?? {})).toEqual([...DATE_CATEGORIES])
  })
})
