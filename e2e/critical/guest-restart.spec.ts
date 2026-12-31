import type { Browser, Page, Route } from '@playwright/test'
import { signIn } from '../helpers/auth'
import { seedPortalLookProperty } from '../helpers/portal-look-fixtures'
import { expect, test } from '../helpers/error-detection'
import {
  refreshPortalDestinationApproval,
  resetGuestRateLimits,
} from '../helpers/fixture-reset'
import { settleGuestConsent } from '../helpers/guest-consent'
import { requireE2eSeedState } from '../helpers/seed-state'
import {
  guestActions,
  holdPortalRead,
  loseReceipt,
  read,
  returnToTab,
} from '../helpers/guest-receipts'
import { callServerFn, serverFnUrl } from '../helpers/server-fn'
const seed = requireE2eSeedState()
const submitRating = serverFnUrl(guestActions, 'submitGuestResponseFn')

// One published fixture per worker. Leave the shared seed's address alone.
let printed: { qr: string; nfc: string } | undefined
async function printedPortal(browser: Browser) {
  if (printed) return printed
  test.setTimeout(120_000)
  const owner = await browser.newPage({
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
  })
  try {
    await signIn(owner)
    const { reception } = await seedPortalLookProperty(
      owner,
      'restart',
      test.info().retry,
      '#38bdf8',
    )
    const { publicUrls } = await callServerFn<{
      publicUrls: { qr: string; nfc: string }
    }>(owner, {
      file: 'src/contexts/portal/server/portals.ts',
      exportName: 'rotatePortalToken',
      data: { portalId: reception.id },
    })
    const qr = new URL(publicUrls.qr).pathname
    const nfc = new URL(publicUrls.nfc).pathname
    expect(qr !== nfc).toBe(true)
    printed = { qr, nfc }
    return printed
  } finally {
    await owner.close()
  }
}

async function openRated(page: Page, address = `/p/${seed.portalToken}`) {
  await resetGuestRateLimits()
  await refreshPortalDestinationApproval()
  await page.goto(address)
  await settleGuestConsent(page, 'immersive')
  await page.locator('label:has(input[aria-label="2 stars, Fair"])').click()
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('Fair · sent')).toBeVisible()
}

async function startOver(page: Page) {
  await page.getByRole('button', { name: /^Your response/ }).click()
  await page.getByRole('button', { name: 'Start over on this device' }).click()
}

async function rateOnce(guest: Page) {
  let attempts = 0
  guest.on('request', (req) => {
    if (req.url().includes(submitRating)) attempts++
  })
  await guest.locator('label:has(input[aria-label="5 stars, Excellent"])').click()
  await guest.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(guest.getByText('Excellent · sent')).toBeVisible()
  expect(attempts).toBe(1)
  await guest.reload()
  await expect(guest.getByText('Excellent · sent')).toBeVisible()
}

test('a QR restart lets the NFC tab rate on the first try', async ({
  browser,
  page,
  context,
}) => {
  const { qr, nfc } = await printedPortal(browser)
  await openRated(page, qr)
  const other = await context.newPage()
  await other.goto(nfc)
  await expect(other.getByText('Fair · sent')).toBeVisible()
  await startOver(page)
  await expect(page.getByText(/Ready for the next guest/)).toBeVisible()
  await expect(other.getByText('Fair · sent')).toBeHidden()
  await rateOnce(other)
})

for (const [timing, delivery] of [
  ['issued first', 'complete'],
  ['issued last', 'complete'],
  ['issued during the peer check', 'complete'],
  ['issued last', 'QR to NFC, body lost'],
  ['issued during the peer check', 'QR to NFC, body lost'],
] as const) {
  const suffix = delivery === 'complete' ? '' : `, ${delivery}`
  test(`two tabs start over and the later visit can rate on the first try (delayed response ${timing}${suffix})`, async ({
    page,
    context,
    playwright,
    browser,
  }) => {
    const addresses = delivery === 'complete' ? undefined : await printedPortal(browser)
    await openRated(page, addresses?.qr)
    const send = page.getByRole('button', { name: 'Send', exact: true })
    const other = await context.newPage()
    await other.goto(addresses?.nfc ?? page.url())
    await expect(other.getByText('Fair · sent')).toBeVisible()
    const restart = serverFnUrl(guestActions, 'startNewGuestResponseFn')
    const held = Promise.withResolvers<Route>()
    await page.route(`**${restart}*`, (route) => held.resolve(route), { times: 1 })
    // The browser applies the restart cookies before the response body is lost.
    const lost = addresses
      ? await loseReceipt(page, 'startNewGuestResponseFn', true)
      : undefined
    await startOver(page)
    const route = await held.promise
    // The browser receives our response last. Vary when the
    // server processes the original request, using the isolated test fixture.
    const isolated = await playwright.request.newContext({
      storageState: await context.storageState(),
    })
    const headers = {
      ...(await route.request().allHeaders()),
      origin: new URL(page.url()).origin,
    }
    const issue = () => isolated.fetch(route.request(), { headers })
    const first = timing === 'issued first'
    try {
      const early = first ? await issue() : undefined
      const delayed = timing === 'issued during the peer check'
      if (delayed) await holdPortalRead(page)
      await startOver(other)
      await expect(other.getByText(/Ready for the next guest/)).toBeVisible()
      if (delayed) await expect(page.locator('body')).toHaveAttribute('data-held', 'yes')
      else await expect(send).toBeVisible()
      const response = early ?? (await issue())
      expect(response.ok()).toBe(true)
      expect(response.headers()['set-cookie']).toBeTruthy()
      const checked = page.waitForResponse((r) => r.url().includes(read), {
        timeout: 5000,
      })
      await route.fulfill({ response })
      expect((await checked).ok()).toBe(true)
      if (lost) expect(await lost()).toBe(1)
      if (delayed)
        await page.evaluate(() => window.dispatchEvent(new Event('release-read')))
    } finally {
      await isolated.dispose()
    }
    const guest = first ? page : other
    if (!first) await expect(other.getByText(/Ready for the next guest/)).toBeHidden()
    await rateOnce(guest)
  })
}

test('an offline restart cannot cancel the replacement check on reconnect', async ({
  page,
  context,
}) => {
  await openRated(page)
  const other = await context.newPage()
  await other.goto(`/p/${seed.directPortalToken}`)
  await expect(other.getByRole('button', { name: /^Continue to Google/ })).toBeVisible()
  await other.goto(page.url())
  await other.locator('label:has(input[aria-label="5 stars, Excellent"])').click()
  await other.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(other.getByText('Excellent · sent')).toBeVisible()
  await holdPortalRead(page)
  await returnToTab(page)
  await expect(page.locator('body')).toHaveAttribute('data-held', 'yes')
  await context.setOffline(true)
  try {
    await startOver(page)
    await page.evaluate(() => window.dispatchEvent(new Event('release-read')))
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  } finally {
    await context.setOffline(false)
  }
  await expect(page.getByText('Excellent · sent')).toBeVisible()
})
