import { fileURLToPath } from 'node:url'
import { fetch, setup } from '@nuxt/test-utils/e2e'
import { Window } from 'happy-dom'
import { describe, expect, test } from 'vitest'

// Builds the app once and sends real HTTP requests to it.
// This covers what happens when somebody comes back: the server reads the cookie.
await setup({
  rootDir: fileURLToPath(new URL('../..', import.meta.url)),
  browser: false,
})

interface Visitor {
  // Language saved by an earlier visit.
  saved?: string
  // Accept-Language header of the browser.
  browser?: string
}

// Requests one path without following redirects, so the redirect itself can be checked.
async function visit(path: string, { saved, browser }: Visitor = {}) {
  const headers: Record<string, string> = {}
  if (saved) {
    headers.cookie = `ons_locale=${saved}`
  }
  if (browser) {
    headers['accept-language'] = browser
  }
  const response = await fetch(path, { headers, redirect: 'manual' })
  return {
    status: response.status,
    location: response.headers.get('location'),
    contentType: response.headers.get('content-type') ?? '',
    cookie: response.headers.get('set-cookie') ?? '',
    body: await response.text(),
  }
}

describe('first visit', () => {
  test('follows the browser language and saves it', async () => {
    const response = await visit('/', { browser: 'nl-NL,nl;q=0.9' })
    expect(response.status).toBe(302)
    expect(response.location).toBe('/nl')
    expect(response.cookie).toContain('ons_locale=nl')
  })

  test('falls back to German for an unsupported browser language', async () => {
    const response = await visit('/', { browser: 'fr-FR' })
    expect(response.status).toBe(200)
    expect(response.body).toContain('lang="de-DE"')
  })
})

describe('returning visit', () => {
  test('the saved language wins over the browser language', async () => {
    const response = await visit('/', { saved: 'en', browser: 'nl-NL' })
    expect(response.location).toBe('/en')
  })

  test('the saved language also applies to a link without a language prefix', async () => {
    const response = await visit('/dates', { saved: 'nl' })
    expect(response.location).toBe('/nl/dates')
  })

  test('a saved German choice stays German in a foreign-language browser', async () => {
    const landing = await visit('/', { saved: 'de', browser: 'en-GB' })
    expect(landing.status).toBe(200)
    expect(landing.body).toContain('lang="de-DE"')

    const appPage = await visit('/dates', { saved: 'de', browser: 'en-GB' })
    expect(appPage.status).toBe(200)
    expect(appPage.location).toBeNull()
  })

  test('a language prefix in the URL wins and becomes the saved language', async () => {
    const response = await visit('/en', { saved: 'nl' })
    expect(response.status).toBe(200)
    expect(response.body).toContain('lang="en-GB"')
    expect(response.cookie).toContain('ons_locale=en')
  })
})

// What the server has to send for each language.
const landingPages = [
  {
    path: '/',
    language: 'de-DE',
    prefix: '',
    title: 'Planer für die Fernbeziehung · Ons',
    description: 'Ons ist die Web-App für Paare in einer Fernbeziehung: Dates gemeinsam planen, '
      + 'Entfernung und Mittelpunkt sehen, Countdown bis zum nächsten Date.',
    heading: 'Euer Planer für die Fernbeziehung',
    actions: ['Registrieren', 'Anmelden'],
    features: ['Dates gemeinsam planen', 'Wissen, wie weit es ist', 'Der Countdown läuft'],
  },
  {
    path: '/en',
    language: 'en-GB',
    prefix: '/en',
    title: 'Planner for long-distance couples · Ons',
    description: 'Ons is the web app for long-distance couples: plan dates together, see the distance '
      + 'and midpoint, and count down to your next date.',
    heading: 'Your planner for a long-distance relationship',
    actions: ['Register', 'Sign in'],
    features: ['Plan dates together', 'Know how far it is', 'The countdown is on'],
  },
  {
    path: '/nl',
    language: 'nl-NL',
    prefix: '/nl',
    title: 'Planner voor een relatie op afstand · Ons',
    description: 'Ons is de webapp voor stellen met een relatie op afstand: samen dates plannen, '
      + 'afstand en middelpunt zien, aftellen tot de volgende date.',
    heading: 'Jullie planner voor een relatie op afstand',
    actions: ['Registreren', 'Inloggen'],
    features: ['Samen dates plannen', 'Weten hoe ver het is', 'Het aftellen is begonnen'],
  },
]

// Reads the HTML the way a search engine would, without running any script.
function parse(html: string) {
  const window = new Window()
  return new window.DOMParser().parseFromString(html, 'text/html')
}

describe('the landing page', () => {
  test.each(landingPages)('$path is rendered on the server in $language', async (expected) => {
    const response = await visit(expected.path, { saved: expected.language.slice(0, 2) })
    const page = parse(response.body)
    const texts = (selector: string) => [...page.querySelectorAll(selector)].map(node => node.textContent.trim())

    expect(response.status).toBe(200)
    expect(page.documentElement.getAttribute('lang')).toBe(expected.language)
    expect(page.title).toBe(expected.title)
    expect(texts('h1')).toEqual([expected.heading])
    expect(texts('main h2')).toEqual(expected.features)

    // The server cannot know the session, so it always offers registering and signing in.
    expect(texts('main a')).toEqual(expected.actions)
    expect([...page.querySelectorAll('main a')].map(link => link.getAttribute('href')))
      .toEqual([`${expected.prefix}/register`, `${expected.prefix}/login`])
  })

  test.each(landingPages)('$path describes itself for search engines', async (expected) => {
    const response = await visit(expected.path, { saved: expected.language.slice(0, 2) })

    const descriptions = parse(response.body).querySelectorAll('meta[name="description"]')

    expect(descriptions).toHaveLength(1)
    expect(descriptions[0]!.getAttribute('content')).toBe(expected.description)
    expect(expected.description.length).toBeLessThanOrEqual(160)
  })

  test('no longer links to the health check', async () => {
    const response = await visit('/', { saved: 'de' })

    expect(response.body).not.toContain('/api/health')
  })

  test('contains no SEO link tags yet, because those need a fixed base URL (F10)', async () => {
    const response = await visit('/', { saved: 'de' })
    expect(response.body).not.toMatch(/<link[^>]+rel="(alternate|canonical)"/)
  })
})

describe('app and sign-in pages', () => {
  // Only the browser knows the session, so the server sends an empty page shell.
  test.each([
    '/dashboard',
    '/dates',
    '/map',
    '/photos',
    '/en/dates',
    '/login',
    '/register',
  ])('%s is rendered in the browser only', async (path) => {
    const response = await visit(path, { saved: path.startsWith('/en/') ? 'en' : 'de' })
    expect(response.status).toBe(200)
    expect(response.body).not.toContain('<h1')
  })
})

describe('the sign-in return page', () => {
  // Supabase only returns to addresses on its allow list, so there is just one.
  test.each([
    ['a saved English choice', { saved: 'en', browser: 'en-GB' }],
    ['a saved Dutch choice', { saved: 'nl' }],
    ['a Dutch browser on the first visit', { browser: 'nl-NL' }],
  ])('is not redirected to a language prefix: %s', async (_visitor, visitor) => {
    const response = await visit('/auth/callback?code=abc', visitor)
    expect(response.status).toBe(200)
    expect(response.location).toBeNull()
  })
})

describe('API routes', () => {
  // The status depends on the database: 200 if it answers, 503 if not.
  // Both come from the API itself, which is all this test needs.
  test('are never redirected to a language prefix', async () => {
    const response = await visit('/api/health', { saved: 'nl', browser: 'nl-NL' })
    expect(response.location).toBeNull()
    expect([200, 503]).toContain(response.status)
    // A page of the app would be HTML, so JSON shows that the API route answered.
    expect(response.contentType).toContain('application/json')
  })
})
