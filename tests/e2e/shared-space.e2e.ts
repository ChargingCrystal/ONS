import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

async function register(page: Page) {
  await page.goto('/en/register')
  await page.getByLabel('Email address').fill(`e2e-${randomUUID()}@example.com`)
  await page.getByLabel('Password').fill(`Local!${randomUUID()}`)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/en\/dashboard$/)
}

async function pair(owner: Page, partner: Page) {
  await register(owner)
  await owner.goto('/en/space')
  await owner.getByRole('button', { name: 'Create space' }).click()
  await expect(owner.getByText('Waiting for your partner.', { exact: true })).toBeVisible()
  const invite = await owner.getByText(/^[0-9a-f]{32}$/).innerText()

  await register(partner)
  await partner.goto('/en/space')
  await partner.getByLabel('Invite code', { exact: true }).fill(invite)
  await partner.getByRole('button', { name: 'Join', exact: true }).click()
  await expect(partner.getByText('You are connected.', { exact: true })).toBeVisible()
}

test('registers two people and persists their space membership', async ({ page, browser, baseURL }) => {
  const partner = await browser.newPage({ baseURL, locale: 'en-GB' })
  try {
    await pair(page, partner)
    await page.reload()
    await expect(page.getByText('You are connected.', { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Members' })).toBeVisible()
  } finally {
    await partner.close()
  }
})

test('shares a created date and an uploaded photo with the partner', async ({ page, browser, baseURL }) => {
  const partner = await browser.newPage({ baseURL, locale: 'en-GB' })
  try {
    await pair(page, partner)
    await page.goto('/en/dates')
    const form = page.getByRole('form', { name: 'New date' })
    const title = 'Picnic in the park'
    await form.getByLabel('Title').fill(title)
    await form.getByLabel('Category').selectOption('walk')
    await form.getByRole('button', { name: 'Add date' }).click()
    await expect(page.getByText(title, { exact: true })).toBeVisible()
    await partner.goto('/en/dates')
    await expect(partner.getByText(title, { exact: true })).toBeVisible()

    await page.goto('/en/photos')
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 24
      return canvas.toDataURL('image/png').split(',')[1]!
    })
    const fileChooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Choose a photo' }).click()
    await (await fileChooser).setFiles({ name: 'picnic.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
    await expect(page.getByText('Photo added.', { exact: true })).toBeVisible()

    await partner.goto('/en/photos')
    const gallery = partner.getByRole('region', { name: 'Your photos' })
    const photo = gallery.getByRole('img', { name: /Photo uploaded on/ })
    await expect(photo).toBeVisible()
    await expect.poll(() => photo.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  } finally {
    await partner.close()
  }
})
