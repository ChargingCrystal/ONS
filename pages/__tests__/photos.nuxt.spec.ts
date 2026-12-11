import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises, type DOMWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { RouterLink } from 'vue-router'
import { formatUploadTime } from '../../composables/photoRules'
import { createFakeAuth } from '../../composables/__tests__/fake-auth'
import { aFile, fakeDecoder } from '../../composables/__tests__/fake-image'
import { aPhoto, fakePhotosApi, photoId } from '../../composables/__tests__/fake-photos-api'
import { ANN, BEN, CODE, fakeSpaceApi, member, spaceOf } from '../../composables/__tests__/fake-space-api'
import { button } from '../../composables/__tests__/form-helpers'
import { resetUpload } from '../../composables/__tests__/reset-upload'
import { useLiveStore } from '../../stores/live'
import PhotosPage from '../photos.vue'

const fakes = vi.hoisted(() => ({
  auth: undefined as unknown,
  send: undefined as unknown as (reservation: { path: string }, file: Blob) => Promise<void>,
  decode: undefined as unknown as (file: Blob) => Promise<unknown>,
}))
mockNuxtImport('useSupabaseAuth', () => () => fakes.auth)
mockNuxtImport('useGalleryStorage', () => () => (reservation: { path: string }, file: Blob) => fakes.send(reservation, file))
mockNuxtImport('decodeInBrowser', () => (file: Blob) => fakes.decode(file))

// The pages are attached to the document so that focus works.
enableAutoUnmount(afterEach)

let space: ReturnType<typeof fakeSpaceApi>
let photos: ReturnType<typeof fakePhotosApi>
let send: ReturnType<typeof vi.fn<(reservation: { path: string }, file: Blob) => Promise<void>>>
let decoder: ReturnType<typeof fakeDecoder>

beforeEach(async () => {
  fakes.auth = createFakeAuth({ signedInAs: 'ann@example.org' }).auth
  resetUpload()
  space = fakeSpaceApi()
  space.space = spaceOf([member(ANN, 'Ann'), member(BEN, 'Ben', 2)])
  photos = fakePhotosApi()
  send = vi.fn(async (reservation, file) => photos.receive(reservation.path, file))
  fakes.send = send
  decoder = fakeDecoder()
  fakes.decode = decoder.decode
  await useNuxtApp().$i18n.setLocale('de')
  await useRouter().push('/')
})

afterEach(() => {
  resetUpload()
  photos.remove()
  space.remove()
  vi.restoreAllMocks()
})

type Page = Awaited<ReturnType<typeof mountSuspended>>

async function open() {
  const page = await mountSuspended(PhotosPage, {
    route: '/photos',
    attachTo: document.body,
    // The real link component builds the address.
    global: { stubs: { RouterLink } },
  })
  await vi.waitFor(() => expect(page.text()).not.toContain('Eure Fotos werden geladen'))
  await flushPromises()
  return page
}

function shows(page: Page, text: string) {
  return vi.waitFor(() => expect(page.text()).toContain(text))
}

const EMPTY = 'Noch keine Fotos.'
const CHOOSE = 'Foto auswählen'

const alerts = (page: Page) => page.findAll('[role="alert"]').map(alert => alert.text())
const images = (page: Page) => page.findAll('img')
const hasButton = (page: Page, text: string) => page.findAll('button').some(candidate => candidate.text() === text)
const tiles = (page: Page) => page.findAll('li')
const galleryHeading = (page: Page) => page.findAll('h2').find(heading => heading.text() === 'Eure Fotos')!
const uploadTime = (number: number) => formatUploadTime(aPhoto(number).createdAt, 'de-DE')

const inputs = (page: Page) => page.findAll('input[type="file"]')

// What happens when somebody picks a file in the dialog of the browser.
async function choose(page: Page, file = aFile(), input = 0) {
  const element = inputs(page)[input]!
  Object.defineProperty(element.element, 'files', { configurable: true, value: [file] })
  await element.trigger('change')
}

describe('loading', () => {
  test('says that it is loading', async () => {
    const release = photos.holdNext('list')
    const page = await mountSuspended(PhotosPage, { route: '/photos', attachTo: document.body })

    expect(page.get('h1').text()).toBe('Fotos')
    expect(page.get('[role="status"]').text()).toBe('Eure Fotos werden geladen …')
    release()
    await shows(page, EMPTY)
  })

  test('shows the failure and offers to try again', async () => {
    photos.failListing()
    const page = await open()

    expect(alerts(page)).toEqual(['Der Server hat gerade ein Problem. Bitte versuche es später erneut.'])
    expect(page.text()).not.toContain(EMPTY)
    const retry = button(page, 'Erneut versuchen')
    ;(retry.element as HTMLElement).focus()
    await retry.trigger('click')

    await shows(page, EMPTY)
    await vi.waitFor(() => expect(document.activeElement).toBe(page.get('h1').element))
  })

  test('points somebody without a space to the space page and offers nothing else', async () => {
    space.space = null
    photos.failListing(403, 'no_space')
    const page = await open()

    await shows(page, 'Erstelle einen gemeinsamen Bereich')
    expect(page.findAll('a').map(link => link.attributes('href'))).toEqual(['/space'])
    expect(inputs(page)).toEqual([])
    expect(alerts(page)).toEqual([])
  })

  test('lets somebody add photos while waiting for the partner', async () => {
    space.space = spaceOf([member(ANN, 'Ann')], CODE)
    const page = await open()

    await shows(page, 'wartet noch auf die zweite Person')
    expect(hasButton(page, CHOOSE)).toBe(true)
  })
})

describe('the gallery', () => {
  test('says that there is nothing yet', async () => {
    const page = await open()

    expect(page.text()).toContain(EMPTY)
    expect(images(page)).toEqual([])
    expect(hasButton(page, 'Mehr laden')).toBe(false)
  })

  test('shows the photos newest first, described by their upload time', async () => {
    photos.seed(aPhoto(1), aPhoto(2))
    photos.renewUrls = false
    const page = await open()

    expect(images(page).map(image => image.attributes())).toMatchObject([
      { src: aPhoto(2).url, alt: `Foto, hochgeladen am ${uploadTime(2)}`, loading: 'lazy' },
      { src: aPhoto(1).url, alt: `Foto, hochgeladen am ${uploadTime(1)}`, loading: 'lazy' },
    ])
    expect(page.text()).not.toContain(EMPTY)
  })

  test('names the photo in each delete button', async () => {
    photos.seed(aPhoto(1))
    const page = await open()

    const remove = button(page, 'Löschen')

    // The visible word comes first, so that voice control finds the button.
    expect(remove.attributes('aria-label')).toBe(`Löschen: Foto vom ${uploadTime(1)}`)
  })

  test('follows the chosen language', async () => {
    photos.seed(aPhoto(1))
    const page = await open()

    await useNuxtApp().$i18n.setLocale('en')
    await flushPromises()

    expect(page.get('h1').text()).toBe('Photos')
    expect(images(page)[0]!.attributes('alt'))
      .toBe(`Photo uploaded on ${formatUploadTime(aPhoto(1).createdAt, 'en-GB')}`)
  })

  // A real link: it works with the keyboard and can be opened like any other.
  test('opens the full photo in a new tab', async () => {
    photos.seed(aPhoto(1))
    photos.renewUrls = false
    const page = await open()

    const link = page.get('li a')

    expect(link.attributes()).toMatchObject({
      'href': aPhoto(1).url,
      'target': '_blank',
      'rel': 'noopener noreferrer',
      'aria-label': `Foto vom ${uploadTime(1)} in voller Größe öffnen (neuer Tab)`,
    })
    expect(link.attributes('tabindex')).toBeUndefined()
    expect(link.find('img').exists()).toBe(true)
  })

  test('names that link in the chosen language', async () => {
    photos.seed(aPhoto(1))
    const page = await open()

    await useNuxtApp().$i18n.setLocale('en')
    await flushPromises()

    expect(page.get('li a').attributes('aria-label'))
      .toBe(`Open the full photo from ${formatUploadTime(aPhoto(1).createdAt, 'en-GB')} (new tab)`)
  })

  // The old address would show an error in the new tab.
  test('keeps the link on the renewed address', async () => {
    photos.seed(aPhoto(1))
    const page = await open()
    const before = page.get('li a').attributes('href')

    window.dispatchEvent(new Event('focus'))

    await vi.waitFor(() => expect(page.get('li a').attributes('href')).not.toBe(before))
    expect(page.get('li a').attributes('href')).toBe(images(page)[0]!.attributes('src'))
  })

  test('offers no link when there is no address', async () => {
    photos.seed(aPhoto(1, { url: null }))

    const page = await open()

    expect(page.find('li a').exists()).toBe(false)
  })

  test('loads more', async () => {
    photos.seedMany(31)
    const page = await open()
    expect(images(page)).toHaveLength(30)

    await button(page, 'Mehr laden').trigger('click')

    await vi.waitFor(() => expect(images(page)).toHaveLength(31))
    expect(hasButton(page, 'Mehr laden')).toBe(false)
  })

  test('says so when loading more fails', async () => {
    photos.seedMany(31)
    const page = await open()
    photos.failListing()

    await button(page, 'Mehr laden').trigger('click')

    await shows(page, 'Der Server hat gerade ein Problem')
    expect(images(page)).toHaveLength(30)
  })

  test('fetches new addresses when somebody comes back', async () => {
    photos.seed(aPhoto(1))
    const page = await open()
    const before = images(page)[0]!.attributes('src')

    window.dispatchEvent(new Event('focus'))

    await vi.waitFor(() => expect(images(page)[0]!.attributes('src')).not.toBe(before))
  })
})

describe('an image that cannot be shown', () => {
  const PLACEHOLDER = 'Das Bild lässt sich gerade nicht laden.'

  test('gets a new address by itself first', async () => {
    photos.seed(aPhoto(1))
    const page = await open()
    const before = images(page)[0]!.attributes('src')

    await images(page)[0]!.trigger('error')

    await vi.waitFor(() => expect(images(page)[0]!.attributes('src')).not.toBe(before))
    expect(page.text()).not.toContain(PLACEHOLDER)
  })

  test('is replaced by a message when that does not help, and can be loaded again', async () => {
    photos.seed(aPhoto(1))
    const page = await open()
    const before = images(page)[0]!.attributes('src')
    await images(page)[0]!.trigger('error')
    await vi.waitFor(() => expect(images(page)[0]!.attributes('src')).not.toBe(before))

    await images(page)[0]!.trigger('error')

    await shows(page, PLACEHOLDER)
    expect(images(page)).toEqual([])
    // It can still be deleted.
    expect(hasButton(page, 'Löschen')).toBe(true)
    await button(page, 'Erneut laden').trigger('click')
    await vi.waitFor(() => expect(images(page)).toHaveLength(1))
  })

  test('shows the message when the API has no address for it', async () => {
    photos.seed(aPhoto(1, { url: null }))

    const page = await open()

    expect(page.text()).toContain(PLACEHOLDER)
    expect(images(page)).toEqual([])
  })
})

describe('adding a photo', () => {
  test('accepts only the supported formats and offers the camera separately', async () => {
    const page = await open()

    expect(inputs(page).map(input => input.attributes('accept')))
      .toEqual(['image/jpeg,image/png,image/webp', 'image/jpeg,image/png,image/webp'])
    expect(inputs(page)[0]!.attributes('capture')).toBeUndefined()
    expect(inputs(page)[1]!.attributes('capture')).toBe('environment')
    expect(hasButton(page, CHOOSE)).toBe(true)
    expect(hasButton(page, 'Foto aufnehmen')).toBe(true)
    expect(page.text()).toContain('bis 25 MB')
  })

  test.each([
    [CHOOSE, 0],
    ['Foto aufnehmen', 1],
  ])('"%s" opens its file dialog', async (label, index) => {
    const page = await open()
    const click = vi.spyOn(inputs(page)[index]!.element as HTMLInputElement, 'click')

    await button(page, label).trigger('click')

    expect(click).toHaveBeenCalled()
  })

  test.each([0, 1])('uploads the chosen file and shows it (input %i)', async (input) => {
    const page = await open()

    await choose(page, aFile(), input)

    await shows(page, 'Foto hinzugefügt.')
    expect(send).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(images(page)).toHaveLength(1))
    expect(page.text()).not.toContain(EMPTY)
  })

  test('shows which step it is on and takes no second photo', async () => {
    const page = await open()
    const release = photos.holdNext('reserve')

    await choose(page)

    await shows(page, 'Schritt 2 von 4: Platz wird reserviert …')
    expect(page.text()).toContain('Bitte lass diesen Tab offen.')
    expect(page.find('progress').exists()).toBe(true)
    expect(button(page, CHOOSE).attributes('aria-disabled')).toBe('true')
    release()
    await shows(page, 'Foto hinzugefügt.')
    expect(page.find('progress').exists()).toBe(false)
  })

  test.each([
    ['the wrong type', aFile('image/heic', 100, 'a.heic'), 'Dieses Format wird nicht unterstützt.'],
    ['a file that is too large', aFile('image/jpeg', 25 * 1024 * 1024 + 1), 'Die Datei ist größer als 25 MB.'],
  ])('rejects %s before any request', async (_name, file, message) => {
    const page = await open()

    await choose(page, file)

    await vi.waitFor(() => expect(alerts(page)).toHaveLength(1))
    expect(alerts(page)[0]).toContain(message)
    expect(photos.requests.reserve).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  test('rejects a file that cannot be read as an image', async () => {
    decoder.decode.mockRejectedValueOnce(new Error('text from the browser'))
    const page = await open()

    await choose(page)

    await vi.waitFor(() => expect(alerts(page)).toHaveLength(1))
    expect(alerts(page)[0]).toContain('Diese Datei lässt sich nicht als Bild lesen.')
    expect(alerts(page)[0]).not.toContain('text from the browser')
    expect(photos.requests.reserve).not.toHaveBeenCalled()
  })
})

describe('an upload that fails', () => {
  const NOT_THERE = 'Das Foto ist noch nicht in der Galerie.'

  async function failing() {
    send.mockRejectedValueOnce(new Error('offline'))
    const page = await open()
    await choose(page)
    await shows(page, NOT_THERE)
    return page
  }

  test('says what happened and what a discarded upload leaves behind', async () => {
    const page = await failing()

    expect(alerts(page)[0]).toContain('Das Hochladen in den Speicher hat nicht geklappt.')
    expect(page.text()).toContain('wird er abgebrochen')
    expect(page.text()).toContain('noch bis zu etwa zwei Stunden belegt')
    expect(page.text()).not.toContain('dauerhaft')
    expect(hasButton(page, 'Upload erneut versuchen')).toBe(true)
    expect(hasButton(page, 'Upload verwerfen')).toBe(true)
    expect(button(page, CHOOSE).attributes('aria-disabled')).toBe('true')
  })

  test('can be tried again', async () => {
    const page = await failing()

    await button(page, 'Upload erneut versuchen').trigger('click')

    await shows(page, 'Foto hinzugefügt.')
    expect(photos.requests.reserve).toHaveBeenCalledTimes(1)
    expect(page.text()).not.toContain(NOT_THERE)
  })

  test('can be discarded', async () => {
    const page = await failing()

    await button(page, 'Upload verwerfen').trigger('click')

    await vi.waitFor(() => expect(photos.requests.cancel).toHaveBeenCalledTimes(1))
    expect(page.text()).not.toContain(NOT_THERE)
    expect(button(page, CHOOSE).attributes('aria-disabled')).toBe('false')
    expect(document.activeElement).toBe(button(page, CHOOSE).element)
  })

  test('is still there after leaving the page', async () => {
    const first = await failing()
    first.unmount()

    const page = await open()

    expect(page.text()).toContain(NOT_THERE)
    expect(hasButton(page, 'Upload erneut versuchen')).toBe(true)
  })

  test('explains a full storage without claiming that something stays blocked', async () => {
    const page = await open()
    photos.failOnce('reserve', 409, 'quota_exceeded')

    await choose(page)

    await shows(page, 'Der Speicher für eure gemeinsamen Fotos ist voll')
    expect(page.text()).not.toContain('belegt bleiben')
    expect(page.text()).not.toContain('bleibt der Platz')
  })
})

describe('deleting a photo', () => {
  const dialog = (page: Page) => page.get('dialog')

  const pressInDialog = (page: Page, text: string) =>
    dialog(page).findAll('button').find(candidate => candidate.text() === text)!.trigger('click')

  async function askToDelete() {
    photos.seed(aPhoto(1))
    const page = await open()
    await button(page, 'Löschen').trigger('click')
    await vi.waitFor(() => expect((dialog(page).element as HTMLDialogElement).open).toBe(true))
    return page
  }

  test('asks first', async () => {
    const page = await askToDelete()

    expect(dialog(page).text()).toContain(`Das Foto vom ${uploadTime(1)} wird für euch beide gelöscht.`)
    // The harmless choice gets the focus.
    expect(dialog(page).get('button').text()).toBe('Abbrechen')
    expect(dialog(page).get('button').attributes('autofocus')).toBeDefined()
    expect(photos.requests.delete).not.toHaveBeenCalled()
  })

  test('keeps it after "cancel" and returns the focus', async () => {
    const page = await askToDelete()

    await pressInDialog(page, 'Abbrechen')

    await vi.waitFor(() => expect(page.find('dialog').exists()).toBe(false))
    expect(images(page)).toHaveLength(1)
    expect(document.activeElement).toBe(button(page, 'Löschen').element)
  })

  test('removes it and moves the focus to the gallery', async () => {
    const page = await askToDelete()

    await pressInDialog(page, 'Ja, löschen')

    await shows(page, EMPTY)
    expect(photos.requests.delete).toHaveBeenCalledWith(photoId(1))
    expect(page.find('dialog').exists()).toBe(false)
    await vi.waitFor(() => expect(document.activeElement).toBe(galleryHeading(page).element))
  })

  test('stays open and says so when it fails', async () => {
    const page = await askToDelete()
    photos.failOnce('delete', 500, 'internal')

    await pressInDialog(page, 'Ja, löschen')

    await vi.waitFor(() => expect(dialog(page).find('[role="alert"]').exists()).toBe(true))
    expect(images(page)).toHaveLength(1)
  })

  // Adds a photo through the page, so that the message about it is on screen.
  async function addPhoto() {
    const page = await open()
    await choose(page)
    await shows(page, 'Foto hinzugefügt.')
    await vi.waitFor(() => expect(images(page)).toHaveLength(1))
    await button(page, 'Löschen').trigger('click')
    await vi.waitFor(() => expect((dialog(page).element as HTMLDialogElement).open).toBe(true))
    return page
  }

  test('no longer says that a photo was added', async () => {
    const page = await addPhoto()

    await pressInDialog(page, 'Ja, löschen')

    await shows(page, EMPTY)
    expect(page.text()).not.toContain('Foto hinzugefügt.')
  })

  test('keeps saying it when deleting fails', async () => {
    const page = await addPhoto()
    photos.failOnce('delete', 500, 'internal')

    await pressInDialog(page, 'Ja, löschen')

    await vi.waitFor(() => expect(dialog(page).find('[role="alert"]').exists()).toBe(true))
    expect(page.text()).toContain('Foto hinzugefügt.')
  })

  test('says it again for the next upload', async () => {
    const page = await addPhoto()
    await pressInDialog(page, 'Ja, löschen')
    await shows(page, EMPTY)

    await choose(page)

    await shows(page, 'Foto hinzugefügt.')
  })

  test('says when the partner was faster', async () => {
    const page = await askToDelete()
    photos.drop(photoId(1))

    await pressInDialog(page, 'Ja, löschen')

    await shows(page, 'Dieses Foto wurde schon gelöscht.')
    expect(tiles(page)).toEqual([] as DOMWrapper<Element>[])
  })
})

describe('while the space is being deleted', () => {
  beforeEach(() => {
    space.space = spaceOf([member(ANN, 'Ann'), member(BEN, 'Ben', 2)], null, { retryAt: '2026-12-12T14:30:00.000Z' })
  })

  test('says so to both members and points to the space page', async () => {
    const page = await open()

    expect(page.text()).toContain('Euer Bereich wird gerade gelöscht.')
    expect(page.findAll('a').map(link => link.attributes('href'))).toEqual(['/space'])
  })

  test('turns off adding photos and says why', async () => {
    const page = await open()

    expect(page.text()).toContain('Foto-Uploads sind vorübergehend nicht möglich')
    expect(button(page, CHOOSE).attributes('aria-disabled')).toBe('true')
    expect(photos.requests.reserve).not.toHaveBeenCalled()
  })

  test('still shows the photos that are there', async () => {
    photos.seed(aPhoto(1))
    const page = await open()

    expect(images(page)).toHaveLength(1)
  })

  test('adds photos as usual in an active space', async () => {
    space.space = spaceOf([member(ANN, 'Ann'), member(BEN, 'Ben', 2)], null, null)
    const page = await open()

    expect(page.text()).not.toContain('wird gerade gelöscht')
    expect(button(page, CHOOSE).attributes('aria-disabled')).not.toBe('true')
  })
})

describe('live updates', () => {
  test('show a photo of the partner without a reload', async () => {
    photos.seed(aPhoto(1))
    const page = await open()
    expect(images(page)).toHaveLength(1)

    photos.seed(aPhoto(2), aPhoto(1))
    await useLiveStore().dispatch('photos.changed')

    await vi.waitFor(() => expect(images(page)).toHaveLength(2))
  })

  // The addresses change with every answer. Images whose address stays the same do not load again.
  test('keep the images that are already shown', async () => {
    photos.seed(aPhoto(1))
    const page = await open()
    const before = images(page)[0]!.attributes('src')

    photos.seed(aPhoto(2), aPhoto(1))
    await useLiveStore().dispatch('photos.changed')
    await vi.waitFor(() => expect(images(page)).toHaveLength(2))

    expect(images(page).map(image => image.attributes('src'))).toContain(before)
  })

  test('drop a photo that the partner deleted', async () => {
    photos.seed(aPhoto(2), aPhoto(1))
    const page = await open()
    expect(images(page)).toHaveLength(2)

    photos.seed(aPhoto(1))
    await useLiveStore().dispatch('photos.changed')

    await vi.waitFor(() => expect(images(page)).toHaveLength(1))
  })

  test('are not listened to after the page was left', async () => {
    const page = await open()
    page.unmount()
    photos.requests.list.mockClear()

    await useLiveStore().dispatch('photos.changed')

    expect(photos.requests.list).not.toHaveBeenCalled()
  })

  test('leave the other signals alone', async () => {
    await open()
    photos.requests.list.mockClear()

    await useLiveStore().dispatch('dates.changed')

    expect(photos.requests.list).not.toHaveBeenCalled()
  })
})
