import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createFakeAuth } from '../../composables/__tests__/fake-auth'
import { ANN, BEN, CODE, NEW_CODE, SPACE_ID, fakeSpaceApi, member, spaceOf } from '../../composables/__tests__/fake-space-api'
import { button, description, field } from '../../composables/__tests__/form-helpers'
import { resetSpace } from '../../composables/__tests__/reset-space'
import { formatRetryTime } from '../../composables/spaceRules'
import SpacePage from '../space.vue'

const supabase = vi.hoisted(() => ({ auth: undefined as unknown }))
mockNuxtImport('useSupabaseAuth', () => () => supabase.auth)

// The pages are attached to the document so that focus works.
enableAutoUnmount(afterEach)

let backend: ReturnType<typeof fakeSpaceApi>

const alone = (name: string | null = 'Ann', invite: string | null = CODE) => spaceOf([member(ANN, name)], invite)
const paired = (myName: string | null = 'Ann', partnerName: string | null = 'Ben') =>
  spaceOf([member(BEN, partnerName, 1), member(ANN, myName, 2)])

beforeEach(async () => {
  supabase.auth = createFakeAuth({ signedInAs: 'ann@example.org' }).auth
  resetSpace()
  backend = fakeSpaceApi()
  await useNuxtApp().$i18n.setLocale('de')
  await useRouter().push('/')
})

afterEach(() => {
  backend.remove()
  vi.restoreAllMocks()
})

type Page = Awaited<ReturnType<typeof mountSuspended>>

async function open(route = '/space') {
  return await mountSuspended(SpacePage, { route, attachTo: document.body })
}

// Waits until the page shows the text, because answers arrive a moment later.
function shows(page: Page, text: string) {
  return vi.waitFor(() => expect(page.text()).toContain(text))
}

async function openWith(text: string) {
  const page = await open()
  await shows(page, text)
  return page
}

const inOneHour = () => new Date(Date.now() + 60 * 60 * 1000).toISOString()
const alertText = (page: Page) => page.find('[role="alert"]').text()
const LEAVE_TITLE = 'Bereich verlassen?'
const DELETE_TITLE = 'Bereich löschen?'
// There are two dialogs on the page. Each one is found by its title.
const dialogWrapper = (page: Page, title = LEAVE_TITLE) =>
  page.findAll('dialog').find(candidate => candidate.get('h2').text() === title)!
const dialog = (page: Page, title = LEAVE_TITLE) => dialogWrapper(page, title).element as HTMLDialogElement
const hasField = (page: Page, label: string) => page.findAll('label').some(candidate => candidate.text() === label)
const hasButton = (page: Page, text: string) => page.findAll('button').some(candidate => candidate.text() === text)

// The coming back of the person is what makes the page load again.
async function comeBack() {
  window.dispatchEvent(new Event('focus'))
  await flushPromises()
}

describe('loading', () => {
  test('says that it is loading', async () => {
    const release = backend.holdNext('GET /api/space')
    const page = await open()

    expect(page.text()).toContain('Euer Bereich wird geladen')
    release()
    await shows(page, 'Neuen Bereich erstellen')
  })

  test('offers to try again when loading fails', async () => {
    backend.failLoading()
    const page = await openWith('Der Server hat gerade ein Problem')

    await button(page, 'Erneut versuchen').trigger('click')

    await shows(page, 'Neuen Bereich erstellen')
  })
})

describe('without a space', () => {
  test('offers to create a space or to join one', async () => {
    const page = await openWith('Du hast noch keinen gemeinsamen Bereich.')

    expect(page.get('h1').text()).toBe('Unser Bereich')
    expect(hasButton(page, 'Bereich erstellen')).toBe(true)
    expect(hasField(page, 'Einladungscode')).toBe(true)
    expect(hasButton(page, 'Beitreten')).toBe(true)
    expect(hasButton(page, 'Bereich verlassen')).toBe(false)
  })

  test('creates a space and shows the invite code', async () => {
    const page = await openWith('Neuen Bereich erstellen')

    await button(page, 'Bereich erstellen').trigger('click')

    await shows(page, CODE)
    expect(page.text()).toContain('Noch fehlt die zweite Person.')
  })

  test('says so when there already is a space, and shows it', async () => {
    const page = await openWith('Neuen Bereich erstellen')
    backend.space = alone()
    backend.failOnce('POST /api/space', 409, 'already_paired')

    await button(page, 'Bereich erstellen').trigger('click')

    await shows(page, CODE)
    expect(alertText(page)).toBe('Du bist schon in einem Bereich.')
  })

  test('has a code field that leaves the input alone', async () => {
    const page = await openWith('Mit Code beitreten')

    expect(field(page, 'Einladungscode').attributes()).toMatchObject({
      autocomplete: 'off',
      autocapitalize: 'off',
      spellcheck: 'false',
    })
  })

  test('checks the code before sending it', async () => {
    const page = await openWith('Mit Code beitreten')
    await field(page, 'Einladungscode').setValue('abc')

    await page.get('form').trigger('submit')
    await flushPromises()

    expect(description(page, 'Einladungscode')).toContain('Ein Code hat 32 Zeichen')
    expect(field(page, 'Einladungscode').attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(field(page, 'Einladungscode').element)
    expect(backend.requests['POST /api/space/join']).not.toHaveBeenCalled()
  })

  test('explains a code that does not work at the field', async () => {
    const page = await openWith('Mit Code beitreten')
    backend.failOnce('POST /api/space/join', 400, 'invite_invalid')
    await field(page, 'Einladungscode').setValue(CODE)

    await page.get('form').trigger('submit')

    await vi.waitFor(() => expect(description(page, 'Einladungscode')).toContain('Dieser Code funktioniert nicht'))
    expect(document.activeElement).toBe(field(page, 'Einladungscode').element)
  })

  test('joins with a pasted code and shows both names', async () => {
    const page = await openWith('Mit Code beitreten')
    await field(page, 'Einladungscode').setValue(` ${CODE.toUpperCase()} `)

    await page.get('form').trigger('submit')

    await shows(page, 'Ihr seid verbunden.')
    expect(page.text()).toContain('Ben')
    expect(backend.requests['POST /api/space/join']).toHaveBeenCalledWith({ code: CODE })
  })
})

describe('waiting for the second person', () => {
  beforeEach(() => {
    backend.space = alone()
  })

  test('copies the code', async () => {
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const page = await openWith(CODE)

    await button(page, 'Code kopieren').trigger('click')

    await shows(page, 'Code kopiert.')
    expect(copy).toHaveBeenCalledWith(CODE)
  })

  test('explains how to copy by hand when copying does not work', async () => {
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('not allowed'))
    const page = await openWith(CODE)

    await button(page, 'Code kopieren').trigger('click')

    await shows(page, 'Kopieren hat nicht geklappt.')
    expect(page.text()).toContain(CODE)
  })

  test('replaces the code with a new one', async () => {
    const page = await openWith(CODE)

    await button(page, 'Neuen Code erzeugen').trigger('click')

    await shows(page, NEW_CODE)
    expect(page.text()).not.toContain(CODE)
  })

  test('offers a code after the other person has left', async () => {
    backend.space = alone('Ann', null)
    const page = await openWith('Zurzeit gibt es keinen gültigen Einladungscode.')
    expect(hasButton(page, 'Code kopieren')).toBe(false)

    await button(page, 'Code erzeugen').trigger('click')

    await shows(page, NEW_CODE)
  })

  test('tells somebody with their own code to leave this space first', async () => {
    const page = await openWith(CODE)

    expect(page.text()).toContain('Hast du selbst einen Code bekommen? Dann verlasse zuerst diesen Bereich.')
  })

  test('shows the second person joining without a reload', async () => {
    const page = await openWith(CODE)
    backend.space = paired()

    await comeBack()

    await shows(page, 'Ihr seid verbunden.')
    expect(page.text()).toContain('Ben')
    expect(page.text()).not.toContain(CODE)
  })

  test('says that somebody has joined when a new code is no longer possible', async () => {
    const page = await openWith(CODE)
    backend.space = paired()
    backend.failOnce('POST /api/space/invite', 409, 'already_paired')

    await button(page, 'Neuen Code erzeugen').trigger('click')

    await shows(page, 'Inzwischen ist jemand beigetreten.')
    expect(page.text()).toContain('Ben')
  })
})

describe('names', () => {
  test('asks for the own name while it is missing, without blocking the rest', async () => {
    backend.space = alone(null)
    const page = await openWith(CODE)

    expect(hasField(page, 'Dein Anzeigename')).toBe(true)
    expect(hasButton(page, 'Code kopieren')).toBe(true)
    expect(hasButton(page, 'Abbrechen')).toBe(false)
  })

  test('saves the name and closes the form', async () => {
    backend.space = alone(null)
    const page = await openWith(CODE)
    await field(page, 'Dein Anzeigename').setValue(' Ann ')

    await page.get('form').trigger('submit')

    await vi.waitFor(() => expect(hasField(page, 'Dein Anzeigename')).toBe(false))
    expect(page.text()).toContain('Ann')
    expect(backend.requests['PUT /api/profile']).toHaveBeenCalledWith({ display_name: 'Ann' })
    await vi.waitFor(() => expect(document.activeElement).toBe(button(page, 'Name ändern').element))
  })

  test('lets the name be changed later', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')
    expect(hasField(page, 'Dein Anzeigename')).toBe(false)

    await button(page, 'Name ändern').trigger('click')
    await flushPromises()

    const input = field(page, 'Dein Anzeigename').element as HTMLInputElement
    expect(input.value).toBe('Ann')
    expect(document.activeElement).toBe(input)

    await button(page, 'Abbrechen').trigger('click')
    await flushPromises()

    expect(hasField(page, 'Dein Anzeigename')).toBe(false)
    expect(document.activeElement).toBe(button(page, 'Name ändern').element)
  })

  test.each([
    ['  ', 'Bitte gib einen Namen ein.'],
    ['a'.repeat(61), 'Der Name darf höchstens 60 Zeichen lang sein.'],
  ])('shows an error at the field for %j', async (name, message) => {
    backend.space = alone(null)
    const page = await openWith(CODE)
    await field(page, 'Dein Anzeigename').setValue(name)

    await page.get('form').trigger('submit')
    await flushPromises()

    expect(description(page, 'Dein Anzeigename')).toContain(message)
    expect(document.activeElement).toBe(field(page, 'Dein Anzeigename').element)
    expect(backend.requests['PUT /api/profile']).not.toHaveBeenCalled()
  })

  test('shows both names', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')

    const entries = page.findAll('dl > div').map(entry => entry.text())
    expect(entries[0]).toContain('Du')
    expect(entries[0]).toContain('Ann')
    expect(entries[1]).toContain('Partnerperson')
    expect(entries[1]).toContain('Ben')
  })

  test('says when the other person has not set a name yet', async () => {
    backend.space = paired('Ann', null)
    const page = await openWith('Ihr seid verbunden.')

    expect(page.findAll('dl > div')[1]!.text()).toContain('Noch kein Name eingetragen')
  })

  test('keeps what is being typed when the second person joins', async () => {
    backend.space = alone(null)
    const page = await openWith(CODE)
    await field(page, 'Dein Anzeigename').setValue('An')
    ;(field(page, 'Dein Anzeigename').element as HTMLInputElement).focus()
    backend.space = paired(null)

    await comeBack()
    await shows(page, 'Ihr seid verbunden.')

    const input = field(page, 'Dein Anzeigename').element as HTMLInputElement
    expect(input.value).toBe('An')
    expect(document.activeElement).toBe(input)
  })
})

describe('leaving', () => {
  async function askToLeave(page: Page) {
    await button(page, 'Bereich verlassen').trigger('click')
    await vi.waitFor(() => expect(dialog(page).open).toBe(true))
  }

  test('asks first and says that shared things stay', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')

    await askToLeave(page)

    const question = dialogWrapper(page).text()
    expect(question).toContain('Gelöscht werden sie nicht')
    expect(question).toContain('wer ihm später beitritt, kann sie sehen')
    expect(question).toContain('Standort wird entfernt')
    expect(backend.requests['DELETE /api/space/membership']).not.toHaveBeenCalled()
  })

  test('warns the last person that nobody can come back', async () => {
    backend.space = alone()
    const page = await openWith(CODE)

    await askToLeave(page)

    const question = dialogWrapper(page).text()
    expect(question).toContain('Du bist allein in diesem Bereich.')
    expect(question).toContain('endgültig gelöscht')
    expect(question).not.toContain('Gelöscht werden sie nicht')
    expect(question).not.toContain('wer ihm später beitritt')
  })

  test('warns two members that leaving during a pending deletion finishes it', async () => {
    backend.space = spaceOf([member(BEN, 'Ben', 1), member(ANN, 'Ann', 2)], null, { retryAt: inOneHour() })
    const page = await openWith('Löschung vorgemerkt')

    await askToLeave(page)

    const question = dialogWrapper(page).text()
    expect(question).toContain('Dieser Bereich wird gerade gelöscht.')
    expect(question).toContain('endgültig gelöscht')
    expect(question).not.toContain('Gelöscht werden sie nicht')
  })

  // Waiting for uploads means that the person is still in the space.
  test('does not say that the last person has left while the cleanup waits', async () => {
    backend.space = alone()
    backend.pendingRetryAt = inOneHour()
    const page = await openWith(CODE)
    await askToLeave(page)

    await button(page, 'Ja, verlassen').trigger('click')

    await shows(page, 'Löschung vorgemerkt')
    expect(page.text()).not.toContain('Du hast den Bereich verlassen.')
    expect(page.text()).toContain('Noch fehlt die zweite Person.')
    expect(backend.requests['DELETE /api/space/membership']).toHaveBeenCalledTimes(1)
  })

  test('says that the last person has left when nothing has to wait', async () => {
    backend.space = alone()
    const page = await openWith(CODE)
    await askToLeave(page)

    await button(page, 'Ja, verlassen').trigger('click')

    await shows(page, 'Du hast den Bereich verlassen.')
    expect(hasButton(page, 'Bereich erstellen')).toBe(true)
  })

  test('looks again before asking, so that the warning is current', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')
    backend.space = alone('Ann', null)

    await askToLeave(page)

    expect(dialogWrapper(page).text()).toContain('Du bist allein in diesem Bereich.')
  })

  test('does nothing when the person decides to stay', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')
    await askToLeave(page)

    await button(page, 'Bleiben').trigger('click')
    await flushPromises()

    expect(dialog(page).open).toBe(false)
    expect(backend.requests['DELETE /api/space/membership']).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button(page, 'Bereich verlassen').element)
  })

  test('leaves after the confirmation and moves to the heading', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')
    await askToLeave(page)

    await button(page, 'Ja, verlassen').trigger('click')

    await shows(page, 'Du hast den Bereich verlassen.')
    expect(hasButton(page, 'Bereich erstellen')).toBe(true)
    expect(backend.requests['DELETE /api/space/membership']).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(document.activeElement).toBe(page.get('h1').element))
  })

  test('does not repeat an old message when the page is opened again', async () => {
    backend.space = paired()
    const first = await openWith('Ihr seid verbunden.')
    await askToLeave(first)
    await button(first, 'Ja, verlassen').trigger('click')
    await shows(first, 'Du hast den Bereich verlassen.')
    first.unmount()

    const second = await openWith('Neuen Bereich erstellen')

    expect(second.text()).not.toContain('Du hast den Bereich verlassen.')
  })

  test('stays and says why when leaving fails', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')
    await askToLeave(page)
    backend.failOnce('DELETE /api/space/membership', 500, 'internal')

    await button(page, 'Ja, verlassen').trigger('click')

    await shows(page, 'Der Server hat gerade ein Problem')
    expect(dialog(page).open).toBe(false)
    expect(page.text()).toContain('Ihr seid verbunden.')
  })
})

describe('deleting the space', () => {
  const CHECKBOX = 'Ich verstehe, dass alles gelöscht wird und sich nicht wiederherstellen lässt.'

  async function askToDelete(page: Page) {
    await button(page, 'Bereich löschen').trigger('click')
    await vi.waitFor(() => expect(dialog(page, DELETE_TITLE).open).toBe(true))
  }

  async function confirmDeletion(page: Page) {
    await askToDelete(page)
    await field(page, CHECKBOX).setValue(true)
    await button(page, 'Endgültig löschen').trigger('click')
  }

  test.each([
    ['a pair', () => paired(), 'Ihr seid verbunden.'],
    ['a person alone', () => alone(), CODE],
  ])('is offered to %s', async (_who, build, text) => {
    backend.space = build()
    const page = await openWith(text)

    expect(hasButton(page, 'Bereich löschen')).toBe(true)
  })

  test('is not offered without a space', async () => {
    const page = await openWith('Neuen Bereich erstellen')

    expect(hasButton(page, 'Bereich löschen')).toBe(false)
  })

  test('names what is lost before anything is sent', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')

    await askToDelete(page)

    const question = dialogWrapper(page, DELETE_TITLE).text()
    expect(question).toContain('Dates, Fotos und gespeicherten Standorten')
    expect(question).toContain('für euch beide')
    expect(question).toContain('nicht rückgängig')
    expect(question).toContain('zwei Stunden')
    expect(backend.requests['DELETE /api/space']).not.toHaveBeenCalled()
  })

  // aria-disabled instead of disabled, so that the keyboard focus stays on the button.
  test('keeps the red button inactive until the box is ticked', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')
    await askToDelete(page)
    expect(button(page, 'Endgültig löschen').attributes('aria-disabled')).toBe('true')

    await button(page, 'Endgültig löschen').trigger('click')
    await flushPromises()

    expect(backend.requests['DELETE /api/space']).not.toHaveBeenCalled()
    expect(dialog(page, DELETE_TITLE).open).toBe(true)

    await field(page, CHECKBOX).setValue(true)

    expect(button(page, 'Endgültig löschen').attributes('aria-disabled')).not.toBe('true')
  })

  test('puts the focus on the harmless choice first', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')

    await askToDelete(page)

    await vi.waitFor(() => expect(document.activeElement).toBe(button(page, 'Bereich behalten').element))
  })

  test('does nothing when the person cancels, and returns the focus', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')
    await askToDelete(page)
    await field(page, CHECKBOX).setValue(true)

    await button(page, 'Bereich behalten').trigger('click')
    await flushPromises()

    expect(dialog(page, DELETE_TITLE).open).toBe(false)
    expect(backend.requests['DELETE /api/space']).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button(page, 'Bereich löschen').element)
  })

  test('asks again from the start the next time', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')
    await askToDelete(page)
    await field(page, CHECKBOX).setValue(true)
    await button(page, 'Bereich behalten').trigger('click')
    await flushPromises()

    await askToDelete(page)

    expect((field(page, CHECKBOX).element as HTMLInputElement).checked).toBe(false)
    expect(button(page, 'Endgültig löschen').attributes('aria-disabled')).toBe('true')
  })

  test('deletes after the confirmation, says so and moves to the heading', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')

    await confirmDeletion(page)

    await shows(page, 'Der Bereich wurde gelöscht.')
    expect(hasButton(page, 'Bereich erstellen')).toBe(true)
    expect(page.text()).not.toContain('Ben')
    expect(backend.requests['DELETE /api/space']).toHaveBeenCalledWith({ spaceId: SPACE_ID })
    await vi.waitFor(() => expect(document.activeElement).toBe(page.get('h1').element))
  })

  test('stays and says why when deleting fails', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')
    backend.failOnce('DELETE /api/space', 500, 'internal')

    await confirmDeletion(page)

    await shows(page, 'Der Server hat gerade ein Problem')
    expect(dialog(page, DELETE_TITLE).open).toBe(false)
    expect(page.text()).toContain('Ihr seid verbunden.')
    expect(hasButton(page, 'Bereich löschen')).toBe(true)
  })

  test('shows a deletion that has to wait, and does not call it done', async () => {
    backend.space = paired()
    backend.pendingRetryAt = '2026-12-12T14:30:00.000Z'
    const page = await openWith('Ihr seid verbunden.')

    await confirmDeletion(page)

    await shows(page, 'Löschung vorgemerkt')
    expect(page.text()).toContain('Ihr seid verbunden.')
    expect(page.text()).toContain(formatRetryTime('2026-12-12T14:30:00.000Z', 'de-DE'))
    expect(page.text()).not.toContain('Der Bereich wurde gelöscht.')
    expect(hasButton(page, 'Bereich löschen')).toBe(false)
  })

  test('is busy while the request runs and ignores a second press', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')
    await askToDelete(page)
    await field(page, CHECKBOX).setValue(true)
    const release = backend.holdNext('DELETE /api/space')

    await button(page, 'Endgültig löschen').trigger('click')

    expect(button(page, 'Endgültig löschen').attributes('aria-disabled')).toBe('true')
    expect(button(page, 'Endgültig löschen').attributes('disabled')).toBeUndefined()
    await button(page, 'Endgültig löschen').trigger('click')
    release()
    await flushPromises()
    expect(backend.requests['DELETE /api/space']).toHaveBeenCalledTimes(1)
  })
})

describe('a pending deletion', () => {
  const RETRY_AT = '2026-12-12T14:30:00.000Z'
  const waitingToDelete = (retryAt: string | null) => spaceOf([member(ANN, 'Ann')], null, { retryAt })

  test('is shown to a member who did not start it, with the time of the next try', async () => {
    backend.space = spaceOf([member(BEN, 'Ben', 1), member(ANN, 'Ann', 2)], null, { retryAt: RETRY_AT })
    const page = await openWith('Löschung vorgemerkt')

    expect(page.text()).toContain(formatRetryTime(RETRY_AT, 'de-DE'))
    expect(page.text()).toContain('Einladen und Foto-Uploads sind')
    expect(page.text()).toContain('Dates könnt ihr weiter ansehen und bearbeiten')
    expect(hasButton(page, 'Bereich löschen')).toBe(false)
  })

  test('cannot be retried before the time has come', async () => {
    backend.space = waitingToDelete(inOneHour())
    const page = await openWith('Löschung vorgemerkt')

    expect(button(page, 'Erneut versuchen').attributes('aria-disabled')).toBe('true')
    await button(page, 'Erneut versuchen').trigger('click')
    await flushPromises()

    expect(backend.requests['DELETE /api/space']).not.toHaveBeenCalled()
  })

  test('can be retried as soon as the time has come', async () => {
    backend.space = waitingToDelete(new Date(Date.now() + 400).toISOString())
    const page = await openWith('Löschung vorgemerkt')
    expect(button(page, 'Erneut versuchen').attributes('aria-disabled')).toBe('true')

    await vi.waitFor(() => expect(button(page, 'Erneut versuchen').attributes('aria-disabled')).not.toBe('true'))
  })

  test('can be retried at once when there is no waiting time left', async () => {
    backend.space = waitingToDelete(null)
    const page = await openWith('Löschung vorgemerkt')

    expect(button(page, 'Erneut versuchen').attributes('aria-disabled')).not.toBe('true')
    expect(page.text()).toContain('jetzt')
  })

  test('is finished by the retry with the id of the space', async () => {
    backend.space = waitingToDelete(null)
    const page = await openWith('Löschung vorgemerkt')

    await button(page, 'Erneut versuchen').trigger('click')

    await shows(page, 'Der Bereich wurde gelöscht.')
    expect(backend.requests['DELETE /api/space']).toHaveBeenCalledWith({ spaceId: SPACE_ID })
    expect(hasButton(page, 'Bereich erstellen')).toBe(true)
  })

  test('shows the new time when the retry has to wait again', async () => {
    backend.space = waitingToDelete(null)
    backend.pendingRetryAt = '2026-12-12T16:45:00.000Z'
    const page = await openWith('Löschung vorgemerkt')

    await button(page, 'Erneut versuchen').trigger('click')

    await shows(page, formatRetryTime('2026-12-12T16:45:00.000Z', 'de-DE'))
    expect(page.text()).not.toContain('Der Bereich wurde gelöscht.')
  })

  test('turns off the invite and says why', async () => {
    backend.space = waitingToDelete(inOneHour())
    const page = await openWith('Löschung vorgemerkt')

    expect(page.text()).toContain('Einladen ist vorübergehend nicht möglich')
    expect(button(page, 'Code erzeugen').attributes('aria-disabled')).toBe('true')
    await button(page, 'Code erzeugen').trigger('click')
    await flushPromises()

    expect(backend.requests['POST /api/space/invite']).not.toHaveBeenCalled()
  })

  test('is learned from a refused invite, which explains the refusal', async () => {
    backend.space = alone()
    const page = await openWith(CODE)
    backend.space = waitingToDelete(RETRY_AT)
    backend.failOnce('POST /api/space/invite', 409, 'space_deleting')

    await button(page, 'Neuen Code erzeugen').trigger('click')

    await shows(page, 'Löschung vorgemerkt')
    expect(alertText(page)).toContain('wird gerade gelöscht')
  })

  test('keeps the other things on the page working', async () => {
    backend.space = waitingToDelete(inOneHour())
    const page = await openWith('Löschung vorgemerkt')

    expect(hasButton(page, 'Name ändern')).toBe(true)
    expect(button(page, 'Bereich verlassen').attributes('aria-disabled')).not.toBe('true')
  })
})

describe('keyboard focus', () => {
  // On Escape the browser closes the dialog by itself, without any button.
  test('returns to "leave" when the browser closes the dialog', async () => {
    backend.space = paired()
    const page = await openWith('Ihr seid verbunden.')
    await button(page, 'Bereich verlassen').trigger('click')
    await vi.waitFor(() => expect(dialog(page).open).toBe(true))

    dialog(page).close()

    await vi.waitFor(() => expect(document.activeElement).toBe(button(page, 'Bereich verlassen').element))
  })

  // A browser takes the focus away from a disabled button. The buttons therefore only
  // say that they are busy, and ignore further presses.
  test.each([
    { label: 'Bereich erstellen', route: 'POST /api/space', space: null },
    { label: 'Beitreten', route: 'POST /api/space/join', space: null, type: ['Einladungscode', CODE] },
    { label: 'Neuen Code erzeugen', route: 'POST /api/space/invite', space: alone() },
    { label: 'Code erzeugen', route: 'POST /api/space/invite', space: alone('Ann', null) },
    { label: 'Name speichern', route: 'PUT /api/profile', space: alone(null), type: ['Dein Anzeigename', 'Ann'] },
    { label: 'Bereich verlassen', route: 'GET /api/space', space: paired() },
    { label: 'Ja, verlassen', route: 'DELETE /api/space/membership', space: paired(), opens: true },
  ] as const)('stays on $label while the request is running', async ({ label, route, space, ...setup }) => {
    backend.space = structuredClone(space)
    const page = await open()
    await vi.waitFor(() => expect(hasButton(page, label) || hasButton(page, 'Bereich verlassen')).toBe(true))
    if ('opens' in setup) {
      await button(page, 'Bereich verlassen').trigger('click')
      await vi.waitFor(() => expect(dialog(page).open).toBe(true))
    }
    if ('type' in setup) {
      await field(page, setup.type[0]).setValue(setup.type[1])
    }
    // Submit buttons are pressed through their form.
    const press = () => 'type' in setup
      ? page.get('form').trigger('submit')
      : button(page, label).trigger('click')
    const sent = () => backend.requests[route].mock.calls.length
    const before = sent()
    const release = backend.holdNext(route)

    await press()

    expect(button(page, label).attributes('aria-disabled')).toBe('true')
    expect(button(page, label).attributes('disabled')).toBeUndefined()
    await press()
    await vi.waitFor(() => expect(sent()).toBe(before + 1))
    release()
    await flushPromises()
    expect(sent()).toBe(before + 1)
  })
})

describe('the deletion in other languages', () => {
  test.each([
    ['en', 'Delete space', 'Deletion scheduled'],
    ['nl', 'Ruimte verwijderen', 'Verwijdering gepland'],
  ] as const)('is offered and announced in %s', async (locale, offer, pending) => {
    await useNuxtApp().$i18n.setLocale(locale)
    backend.space = paired()
    const page = await open(`/${locale}/space`)
    await vi.waitFor(() => expect(hasButton(page, offer)).toBe(true))
    page.unmount()

    backend.space = spaceOf([member(ANN, 'Ann')], null, { retryAt: inOneHour() })
    const other = await open(`/${locale}/space`)

    await shows(other, pending)
  })
})

describe('other languages', () => {
  test.each([
    ['en', 'Our space', 'Create a new space'],
    ['nl', 'Onze ruimte', 'Een nieuwe ruimte aanmaken'],
  ] as const)('shows the page in %s', async (locale, heading, offer) => {
    await useNuxtApp().$i18n.setLocale(locale)
    const page = await open(`/${locale}/space`)

    await shows(page, offer)
    expect(page.get('h1').text()).toBe(heading)
  })
})

// The page used to ask every five seconds while it waited for a partner. Now the live channel
// (app.vue) and the return to the tab do it. The test records the timers that the page sets.
describe('without polling', () => {
  test('loads once when opened and sets no timer for a later request', async () => {
    const delays: number[] = []
    const realSetTimeout = globalThis.setTimeout
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((handler: () => void, delay?: number, ...args: unknown[]) => {
      delays.push(Number(delay ?? 0))
      return realSetTimeout(handler, delay, ...args)
    }) as typeof setTimeout)
    backend.space = alone()

    const page = await openWith(CODE)
    await flushPromises()

    expect(backend.requests['GET /api/space']).toHaveBeenCalledTimes(1)
    // vi.waitFor uses a timer of one second. Polling used five seconds.
    expect(delays.filter(delay => delay >= 2000)).toEqual([])
    page.unmount()
  })
})
