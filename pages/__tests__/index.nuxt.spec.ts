import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { RouterLink } from 'vue-router'
import { createFakeAuth } from '../../composables/__tests__/fake-auth'
import { resetSession } from '../../composables/__tests__/reset-session'
import { useSessionStore } from '../../stores/session'
import LandingPage from '../index.vue'

// The HTML that the server sends is checked in i18n/__tests__/persistence.spec.ts.
// Here: what the browser shows once it knows who is looking.

const supabase = vi.hoisted(() => ({ auth: undefined as unknown }))
mockNuxtImport('useSupabaseAuth', () => () => supabase.auth)

enableAutoUnmount(afterEach)

let fake: ReturnType<typeof createFakeAuth>

function signInAs(email: string | undefined) {
  fake = createFakeAuth({ signedInAs: email })
  supabase.auth = fake.auth
  resetSession()
}

beforeEach(async () => {
  signInAs(undefined)
  await useNuxtApp().$i18n.setLocale('de')
  await useRouter().push('/')
})

async function open() {
  const page = await mountSuspended(LandingPage, {
    route: '/',
    // The real link component builds the address.
    global: { stubs: { RouterLink } },
  })
  await flushPromises()
  return page
}

type Page = Awaited<ReturnType<typeof mountSuspended>>

// Every link of the page as [text, address].
const links = (page: Page) => page.findAll('a').map(link => [link.text(), link.attributes('href')])

const signedOutLinks = [['Registrieren', '/register'], ['Anmelden', '/login']]

describe('what the page says', () => {
  test('has one headline that names what Ons is and for whom', async () => {
    const page = await open()

    expect(page.findAll('h1').map(heading => heading.text())).toEqual(['Euer Planer für die Fernbeziehung'])
    expect(page.text()).toContain('Ons')
    expect(page.text()).toContain('Für Paare, die weit voneinander entfernt leben:')
    expect(page.text()).toContain('Plant eure Dates gemeinsam und behaltet im Blick, wann das nächste ansteht.')
  })

  test('explains how the two get together', async () => {
    const page = await open()

    expect(page.text()).toContain('Eine Person erstellt euren Bereich, die andere tritt mit einem Einladungscode bei.')
  })

  test('shows the three things the app does', async () => {
    const page = await open()

    const blocks = page.findAll('li').map(block => [block.get('h2').text(), block.get('p').text()])

    expect(blocks).toEqual([
      [
        'Dates gemeinsam planen',
        'Sammelt eure Ideen in einer gemeinsamen Liste, ordnet sie Kategorien zu und hakt ab, was ihr erlebt habt.',
      ],
      [
        'Wissen, wie weit es ist',
        'Speichert eure Standorte und seht, wie viele Kilometer zwischen euch liegen und wo die Mitte ist. '
        + 'Den eigenen Standort könnt ihr jederzeit löschen.',
      ],
      [
        'Der Countdown läuft',
        'Die Übersicht zeigt, wie viele Tage und Stunden es noch bis zu eurem nächsten Date mit Termin sind.',
      ],
    ])
  })

  // Photos, a map and live updates are not built, and there are no prices.
  test.each([
    ['de', /foto|\bkarte\b|landkarte|echtzeit|\blive\b|kostenlos|gratis|preis/i],
    ['en', /photo|\bmap\b|real.?time|\blive updates?\b|\bfree\b|price/i],
    ['nl', /foto|\bkaart\b|realtime|\blive\b|gratis|prijs/i],
  ] as const)('claims nothing that is not built (%s)', async (language, unbuilt) => {
    const page = await open()

    await useNuxtApp().$i18n.setLocale(language)
    await flushPromises()

    expect(page.text()).not.toMatch(unbuilt)
    // No numbers either.
    expect(page.text()).not.toMatch(/\d/)
  })

  test.each([
    ['en', 'Your planner for a long-distance relationship', [['Register', '/en/register'], ['Sign in', '/en/login']]],
    ['nl', 'Jullie planner voor een relatie op afstand', [['Registreren', '/nl/register'], ['Inloggen', '/nl/login']]],
  ] as const)('follows the language %s, also in its links', async (language, heading, expected) => {
    const page = await open()

    await useNuxtApp().$i18n.setLocale(language)
    await flushPromises()

    expect(page.get('h1').text()).toBe(heading)
    expect(links(page)).toEqual(expected)
  })
})

describe('what a visitor can do', () => {
  test('register or sign in when signed out', async () => {
    const page = await open()

    expect(links(page)).toEqual(signedOutLinks)
  })

  // The same as in the HTML of the server, so nothing changes for a visitor.
  test('see the same while the session is still unknown', async () => {
    fake.auth.getSession.mockReturnValue(new Promise(() => {}))
    fake.auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: () => true } } })

    const page = await open()

    expect(useSessionStore().status).toBe('unknown')
    expect(links(page)).toEqual(signedOutLinks)
  })

  test('go to the dashboard when signed in', async () => {
    signInAs('ann@example.org')

    const page = await open()

    expect(links(page)).toEqual([['Zur Übersicht', '/dashboard']])
  })

  test('follow the language to the dashboard', async () => {
    signInAs('ann@example.org')
    const page = await open()

    await useNuxtApp().$i18n.setLocale('nl')
    await flushPromises()

    expect(links(page)).toEqual([['Naar het overzicht', '/nl/dashboard']])
  })

  test('register again after signing out on this page', async () => {
    signInAs('ann@example.org')
    const page = await open()

    await useSessionStore().signOut()
    await flushPromises()

    expect(links(page)).toEqual(signedOutLinks)
  })
})
