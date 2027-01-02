import type { Browser } from '@playwright/test'
import { test, expect, attachErrorDetection } from '../../helpers/error-detection'
import { signIn } from '../../helpers/auth'
import { waitForHydration } from '../../helpers/interaction'
import { PHONE_VIEWPORT, expectNoHorizontalOverflow } from '../../helpers/phone-layout'
import { seedPortalLookProperty } from '../../helpers/portal-look-fixtures'
import { dbQuery } from '../../helpers/fixture-db'
import { callServerFn } from '../../helpers/server-fn'
import { reviewedPortalInput } from '../../helpers/portal-review-fixtures'

const BASE_ORIGIN = process.env.E2E_BASE_URL ?? 'http://localhost:3000'

// Each scan starts outside the manager's session, with no cookies from the
// previous scan. The address itself is the one issued before any edit.
async function scan(browser: Browser, token: string, expected: 'original' | 'poster') {
  const guest = await browser.newPage({
    baseURL: BASE_ORIGIN,
    locale: 'en-US',
    viewport: PHONE_VIEWPORT,
  })
  const errors = attachErrorDetection(guest)
  try {
    await guest.goto(`/p/${token}`)
    await waitForHydration(guest)
    const page = guest.getByRole('main')
    await expect(
      page.getByRole('heading', {
        level: 2,
        name:
          expected === 'poster'
            ? 'How was your appointment?'
            : 'How was your experience?',
        exact: true,
      }),
    ).toBeVisible()
    if (expected === 'poster')
      await expect(page).toHaveAttribute('data-ih-layout', 'poster')
    else await expect(page).not.toHaveAttribute('data-ih-layout')
    await expect(page.getByRole('radio', { name: '5 stars, Excellent' })).toBeVisible()
    await expectNoHorizontalOverflow(guest)
    await errors.assertEmpty()
  } finally {
    errors.detach()
    await guest.close()
  }
}

test('a Google relink during a visit offers a rating and refreshes the manager’s review', async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000)
  await signIn(page)
  const { propertyId, spa } = await seedPortalLookProperty(
    page,
    'relink',
    testInfo.retry,
    '#38bdf8',
  )
  await callServerFn(page, {
    file: 'src/contexts/portal/server/portals.ts',
    exportName: 'updatePortalSettings',
    data: { portalId: spa.id, skipPrivateRating: true },
  })
  await callServerFn(page, {
    file: 'src/contexts/portal/server/portal-publish-changes.ts',
    exportName: 'publishPortalChanges',
    data: await reviewedPortalInput(page, spa.id),
  })

  const guest = await browser.newPage({
    baseURL: BASE_ORIGIN,
    locale: 'en-US',
    viewport: PHONE_VIEWPORT,
  })
  try {
    await guest.goto(`/p/${spa.rawToken}`)
    await waitForHydration(guest)
    const google = guest.getByRole('button', { name: /Continue to Google/ })
    await expect(google).toBeVisible()
    // The guest left this tab open past the lifetime of the signed session.
    await guest.context().clearCookies({ name: 'rk_guest_session' })
    // The destination is newly verified, but the live version still pins the old one.
    await dbQuery(
      `UPDATE properties SET source_epoch = source_epoch + 1,
        profile_version = profile_version + 1,
        google_review_destination_source_epoch = source_epoch + 1,
        google_review_destination_profile_version = profile_version + 1 WHERE id = $1`,
      [propertyId],
    )
    await google.click()
    await guest.locator('label:has(input[aria-label="2 stars, Fair"])').click()
    await guest.getByRole('button', { name: 'Send', exact: true }).click()
    await guest.getByRole('button', { name: 'Report the issue' }).click()
    await guest
      .getByRole('textbox', { name: 'Your note (optional)' })
      .fill('Room service was late.')
    await guest.getByRole('button', { name: 'Send note' }).click()
    await expect(guest.getByText(/Your note was sent to/)).toBeVisible()
  } finally {
    await guest.close()
  }

  await page.goto(`/properties/${propertyId}/portals/${spa.id}?tab=page&section=rating`)
  await waitForHydration(page)
  await expect(page.getByText('Changes not live', { exact: true }).first()).toBeVisible()
  // Keep a content change pending even if the new destination disappears.
  await callServerFn(page, {
    file: 'src/contexts/portal/server/portals.ts',
    exportName: 'updatePortalSettings',
    data: { portalId: spa.id, privateFeedbackThreshold: 4 },
  })
  await page.getByRole('link', { name: 'Review & publish' }).click()
  const publish = page.getByRole('button', { name: 'Publish changes' })
  await expect(publish).toBeEnabled()
  const previewGoogle = page.getByRole('button', { name: /Continue to Google/ })
  await expect(previewGoogle).toBeVisible()
  await dbQuery(
    "UPDATE properties SET google_review_destination_state = 'awaiting_refresh' WHERE id = $1",
    [propertyId],
  )
  await publish.click()
  await expect(
    page.getByText('Google can’t be opened from here right now').first(),
  ).toBeVisible()
  await expect(previewGoogle).toHaveCount(0)
})

test('a refused publish reconciles a selected Google review thumbnail with the new draft', async ({
  page,
}, testInfo) => {
  await signIn(page)
  const { propertyId, spa } = await seedPortalLookProperty(
    page,
    'review-choice',
    testInfo.retry,
    '#38bdf8',
  )
  const update = (skipPrivateRating: boolean) =>
    callServerFn(page, {
      file: 'src/contexts/portal/server/portals.ts',
      exportName: 'updatePortalSettings',
      data: { portalId: spa.id, skipPrivateRating },
    })
  await update(true)
  await page.goto(`/properties/${propertyId}/portals/${spa.id}?tab=page&section=rating`)
  await waitForHydration(page)
  await page.getByRole('link', { name: 'Review & publish' }).click()
  await page.getByRole('button', { name: /See every customer view/ }).click()
  await page.getByRole('button', { name: 'Google review', exact: true }).click()
  const preview = page.getByRole('region', { name: 'What customers will see' })
  await expect(preview.getByText('Draft · Google review · English')).toBeVisible()
  await update(false)
  await page.getByRole('button', { name: 'Publish changes' }).click()
  await expect(preview.getByText('Draft · Arrival · English')).toBeVisible()
  await expect(preview.locator('input[aria-label="5 stars, Excellent"]')).toBeVisible()
  await expect(preview.getByText(/Continue to Google/)).toHaveCount(0)
})

test('a new layout and question reach only the reviewed portal and keep its printed code', async ({
  page,
  browser,
}, testInfo) => {
  // The fixture uses the real publish commands and waits for the worker's health projection.
  test.setTimeout(120_000)
  await signIn(page)
  const { propertyId, spa, reception } = await seedPortalLookProperty(
    page,
    'presentation',
    testInfo.retry,
    '#38bdf8',
  )
  await scan(browser, spa.rawToken, 'original')
  await page.goto(`/properties/${propertyId}/portals/${spa.id}?tab=page&section=look`)
  await waitForHydration(page)
  await page.getByRole('radio', { name: 'Own layout' }).click()
  const layouts = page.getByRole('radiogroup', { name: 'Page layout' })
  await layouts.getByText('Poster', { exact: true }).click()
  await expect(layouts.getByRole('radio', { name: 'Poster' })).toBeChecked()
  const saved = page.getByRole('status').filter({ hasText: 'Draft saved' })
  await expect(saved).toBeVisible()

  await page.getByRole('link', { name: /^Rating & Google/ }).click()
  const question = page.getByRole('combobox', { name: 'Question on the page' })
  await question.click()
  await page.getByRole('option', { name: 'How was your appointment?' }).click()
  await expect(question).toHaveText('How was your appointment?')
  await expect(saved).toBeVisible()
  await page.getByRole('link', { name: 'Review & publish' }).click()
  const changes = page.getByRole('region', { name: /^Changes customers will see/ })
  await expect(changes).toContainText('Live · Original design')
  await expect(changes).toContainText('Draft · Poster')
  await expect(changes).toContainText('Live · How was your experience?')
  await expect(changes).toContainText('Draft · How was your appointment?')
  await expect(page.getByText('Printed codes keep working')).toBeVisible()

  // Review is still a draft, even once every edit has been saved.
  await scan(browser, spa.rawToken, 'original')
  await page.getByRole('button', { name: 'Publish changes' }).click()
  await expect(page.getByText('Version 2 is live', { exact: true })).toBeVisible()
  await scan(browser, spa.rawToken, 'poster')
  await scan(browser, reception.rawToken, 'original')

  await page.getByRole('link', { name: 'History', exact: true }).click()
  await expect(page.getByRole('button', { name: /^Version 2, live now/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Version 1, published/ })).toBeVisible()
})
