// On a phone a reply is written over the whole sheet. Two things only a browser can
// show: the words survive the browser's own Back, and the view fits what an open
// keyboard leaves of the screen.

import type { Locator, Page } from '@playwright/test'
import { lineOnScreen, visibleLines } from '../../../.storybook/visible-lines'
import { signIn } from '../../helpers/auth'
import { expect, test } from '../../helpers/error-detection'
import { cleanupE2eData } from '../../helpers/fixture-cleanup'
import { dbQuery, e2eRunId } from '../../helpers/fixture-db'
import { seedReviewInboxItemWithCycle } from '../../helpers/fixture-inbox-seeds'
import { getReplyForReview } from '../../helpers/fixture-reads'
import { seedProperty, seedReview } from '../../helpers/fixture-seeds'
import { waitForHydration } from '../../helpers/interaction'
import { PHONE_VIEWPORT } from '../../helpers/phone-layout'
import { requireE2eSeedState } from '../../helpers/seed-state'
import { waitFor } from '../../helpers/wait-for'

const { organizationId } = requireE2eSeedState()
const prefix = `e2e-writing-view-${e2eRunId}-`

test.afterEach(async () => {
  await cleanupE2eData({ organizationId, prefix })
})

/** A review that says enough for the tools to stand alone in the foot, with no notice. */
async function seedUnansweredReview() {
  const { propertyId } = await seedProperty({
    organizationId,
    name: `Harbor Inn ${e2eRunId}`,
    slug: `${prefix}inn`,
  })
  await dbQuery(
    `UPDATE properties SET default_reply_language = 'en-Latn'
      WHERE organization_id = $1 AND id = $2`,
    [organizationId, propertyId],
  )
  const { reviewId } = await seedReview({
    organizationId,
    propertyId,
    externalId: `${prefix}review`,
    rating: 2,
    reviewerName: 'Alex Parker',
    text: 'The staff were friendly and the breakfast was wonderful, but the room was noisy at night and the air conditioning did not work.',
  })
  const { inboxItemId } = await seedReviewInboxItemWithCycle({
    organizationId,
    propertyId,
    reviewId,
  })
  return { reviewId, inboxItemId }
}

async function startWriting(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Reply…', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Back to review' })).toBeVisible()
}

test('Back keeps the words of a reply', async ({ page }) => {
  const words = 'Kept after Back'
  const { reviewId } = await seedUnansweredReview()
  await page.setViewportSize(PHONE_VIEWPORT)
  await signIn(page)
  await page.goto('/inbox')
  await waitForHydration(page)
  const row = page.getByRole('button', { name: /Open review from Alex Parker/ })
  await row.click()
  await startWriting(page)
  const field = page.getByPlaceholder('Write a reply…')
  await field.fill(words)
  // At once, so the save has not started yet.
  await page.goBack()
  await expect(field).toHaveCount(0)
  await waitFor(
    async () => ((await getReplyForReview(reviewId))?.text === words ? words : null),
    { timeoutMs: 15_000, description: 'the words typed before Back saved as a draft' },
  )

  await row.click()
  await expect(field).toBeVisible()
  await expect(field).toHaveValue(words)
})

/** No browser opens a keyboard here, so this stands in for what one does to the window. */
async function standInForVisualViewport(
  page: Page,
  size: Readonly<{ width: number; height: number }>,
): Promise<void> {
  await page.addInitScript((windowSize) => {
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: Object.assign(new EventTarget(), {
        ...windowSize,
        offsetTop: 0,
        offsetLeft: 0,
        pageTop: 0,
        pageLeft: 0,
        scale: 1,
      }),
    })
  }, size)
}

/** What the stand-in says once a keyboard has opened. */
async function openKeyboard(page: Page, visibleHeight: number): Promise<void> {
  await page.evaluate((visible) => {
    const viewport = window.visualViewport
    if (!viewport) throw new Error('the stand-in viewport is missing')
    Object.assign(viewport, { height: visible })
    viewport.dispatchEvent(new Event('resize'))
  }, visibleHeight)
}

/** A reply of twelve short lines in the writing view, already saved. */
async function writeTwelveLines(
  page: Page,
  size: Readonly<{ width: number; height: number }>,
): Promise<Locator> {
  const { inboxItemId } = await seedUnansweredReview()
  await page.setViewportSize(size)
  await standInForVisualViewport(page, size)
  await signIn(page)
  await page.goto(`/inbox?itemId=${inboxItemId}`)
  await waitForHydration(page)
  await startWriting(page)
  const field = page.getByRole('textbox', { name: 'Public reply' })
  await field.fill(
    Array.from({ length: 12 }, (_, line) => `Line ${line + 1}.`).join('\n'),
  )
  // The head row and the foot are measured as they stand while a manager writes on.
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  return field
}

/** Waits until the whole foot is above the keyboard. */
async function expectSendAbove(page: Page, visibleHeight: number): Promise<void> {
  const send = page.getByRole('button', { name: 'Send for approval', exact: true })
  await expect
    .poll(async () => {
      const box = await send.boundingBox()
      return box !== null && box.y >= 0 && box.y + box.height <= visibleHeight
    })
    .toBe(true)
}

for (const { width, height, visibleHeight, lines } of [
  { width: 390, height: 844, visibleHeight: 508, lines: 6 },
  { width: 320, height: 568, visibleHeight: 308, lines: 3 },
]) {
  test(`the writing view fits above the keyboard at ${width}x${height}`, async ({
    page,
  }) => {
    const field = await writeTwelveLines(page, { width, height })
    await openKeyboard(page, visibleHeight)
    await expectSendAbove(page, visibleHeight)
    expect(await field.evaluate(visibleLines)).toBeGreaterThanOrEqual(lines)
    await expect(page.getByRole('group', { name: 'Customer review' })).toBeInViewport()
  })
}

test('the pressed line stays above the keyboard', async ({ page }) => {
  const size = { width: 320, height: 568 }
  const visibleHeight = 308
  const line = 11
  const field = await writeTwelveLines(page, size)
  const pressed = await field.evaluate(lineOnScreen, line)
  expect(pressed.visible).toBe(true)
  // Without the scroll the keyboard would cover it.
  expect(pressed.y).toBeGreaterThan(visibleHeight)
  await page.mouse.click(size.width / 2, pressed.y)
  await openKeyboard(page, visibleHeight)
  await expectSendAbove(page, visibleHeight)
  await expect
    .poll(async () => (await field.evaluate(lineOnScreen, line)).visible)
    .toBe(true)
})
