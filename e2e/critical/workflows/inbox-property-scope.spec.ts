// Multi-property organizations work the Inbox across every property. The property
// select above the queues, in the rail or in the phone's Queues sheet, is where the
// scope lives: "All properties" is the organization-wide Inbox, a property is its
// own Reviews page, and the list follows the choice. From a page with no property
// (the properties list), the app's Reviews entry opens All properties.

import { test, expect } from '../../helpers/error-detection'
import { expectPhoneLayout, PHONE_VIEWPORT } from '../../helpers/phone-layout'
import { signIn } from '../../helpers/auth'
import { requireE2eSeedState } from '../../helpers/seed-state'
import { e2eRunId } from '../../helpers/fixture-db'
import { cleanupE2eData } from '../../helpers/fixture-cleanup'
import { seedProperty, seedReview } from '../../helpers/fixture-seeds'
import { seedReviewInboxItemWithCycle } from '../../helpers/fixture-inbox-seeds'

const PREFIX = 'e2e-scope-'
const seed = requireE2eSeedState()

test.describe('Critical workflow: inbox property scope', () => {
  test.beforeEach(async () => {
    await cleanupE2eData({ organizationId: seed.organizationId, prefix: PREFIX })
  })

  test.afterAll(async () => {
    await cleanupE2eData({ organizationId: seed.organizationId, prefix: PREFIX })
  })

  test('a manager moves the inbox between all properties and one property', async ({
    page,
  }) => {
    const annexName = `E2E Scope Annex ${e2eRunId}`
    const { propertyId: annexId } = await seedProperty({
      organizationId: seed.organizationId,
      name: annexName,
      slug: `${PREFIX}annex-${e2eRunId}`,
    })
    const mainReviewer = `Scope Main Reviewer ${e2eRunId}`
    const annexReviewer = `Scope Annex Reviewer ${e2eRunId}`
    for (const [propertyId, reviewerName, key] of [
      [seed.propertyId, mainReviewer, 'main'],
      [annexId, annexReviewer, 'annex'],
    ] as const) {
      const { reviewId } = await seedReview({
        organizationId: seed.organizationId,
        propertyId,
        externalId: `${PREFIX}${key}-${e2eRunId}`,
        rating: 2,
        text: `Scope review body for the ${key} property.`,
        reviewerName,
      })
      await seedReviewInboxItemWithCycle({
        organizationId: seed.organizationId,
        propertyId,
        reviewId,
      })
    }

    await signIn(page)
    await page.goto('/inbox')

    // The property select sits above the queues in the rail.
    const rail = page.locator('[data-inbox-queue-rail]')
    const propertySelect = (scope: string) =>
      rail.getByRole('combobox', { name: `Property: ${scope}` })
    await expect(propertySelect('All properties')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(mainReviewer).first()).toBeVisible()
    await expectPhoneLayout(page)
    await expect(page.getByText(annexReviewer).first()).toBeVisible()

    const row = page.locator('[data-inbox-list-row]').filter({ hasText: annexReviewer })
    await page.getByRole('radio', { name: 'Compact rows' }).click()
    await expect(row).toHaveAttribute('data-density', 'compact')
    await expect(row).toContainText(annexName)
    await expectPhoneLayout(page)
    // The browser remembers the choice.
    await page.reload()
    await expect(row).toHaveAttribute('data-density', 'compact', { timeout: 15_000 })
    await page.getByRole('radio', { name: 'Roomy rows' }).click()
    await expect(row).toHaveAttribute('data-density', 'roomy')

    // With every property on screen, the open item says which one it is.
    const openRow = () => row.getByRole('button', { name: /^Open review from/ }).click()
    const closeDetail = page.getByRole('button', { name: 'Close detail' })
    const detailHeader = page.locator('header').filter({ has: closeDetail })
    await openRow()
    await expect(detailHeader).toContainText(`Google review· ${annexName}`)
    await closeDetail.click()

    // The seed organization already has eight properties, so with the annex the
    // list is long enough to search. Choosing narrows to the property's own
    // Reviews page and only its work.
    await propertySelect('All properties').click()
    await page.getByPlaceholder('Search properties').fill('Scope Annex')
    await page.getByRole('option', { name: new RegExp(`^${annexName}`) }).click()
    await expect(page).toHaveURL(new RegExp(`/properties/${annexId}/reviews`))
    await expect(propertySelect(annexName)).toBeVisible()
    await expect(page.getByText(annexReviewer).first()).toBeVisible()
    await expect(page.getByText(mainReviewer)).toHaveCount(0)
    await openRow()
    await expect(detailHeader).toContainText('Google review')
    await expect(detailHeader).not.toContainText(annexName)
    await closeDetail.click()

    // And one choice widens it again.
    await propertySelect(annexName).click()
    await page.getByRole('option', { name: /^All properties/ }).click()
    await expect(page).toHaveURL(/\/inbox(?:\?|$)/)
    await expect(propertySelect('All properties')).toBeVisible()
    await expect(page.getByText(mainReviewer).first()).toBeVisible()
    await expect(page.getByText(annexReviewer).first()).toBeVisible()

    // A phone has no rail: the same select stands in the sheet of the queue button,
    // and a choice closes the sheet, so the list it changed is in view.
    await page.setViewportSize(PHONE_VIEWPORT)
    await expect(rail).toHaveCount(0)
    await page.locator('[data-inbox-queue-button]').click()
    const queues = page.getByRole('dialog', { name: 'Queues' })
    await queues.getByRole('combobox', { name: 'Property: All properties' }).click()
    await page.getByPlaceholder('Search properties').fill('Scope Annex')
    await page.getByRole('option', { name: new RegExp(`^${annexName}`) }).click()
    await expect(page).toHaveURL(new RegExp(`/properties/${annexId}/reviews`))
    await expect(queues).toHaveCount(0)
    await expect(page.getByText(annexReviewer).first()).toBeVisible()
    await expect(page.getByText(mainReviewer)).toHaveCount(0)
  })

  test('Reviews opens all properties from a page without a property', async ({
    page,
  }) => {
    await signIn(page)
    await page.goto('/properties')

    const reviews = page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('link', { name: /^Reviews/ })
    await expect(reviews).toHaveAttribute('href', '/inbox', { timeout: 15_000 })
  })
})
