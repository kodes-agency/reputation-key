// Acceptance for the Ratings check-in on the shared period control: it opens on
// 28 days with Compare off, the switch and the month picker write the address,
// "last year" is disabled for a Property whose first review is recent, an old
// `?range=` link opens the period it stands for, and today's reviews are their
// own "Today so far" line.

import { test, expect } from '../../helpers/error-detection'
import { signIn } from '../../helpers/auth'
import { waitForHydration } from '../../helpers/interaction'
import { requireE2eSeedState } from '../../helpers/seed-state'
import { cleanupE2eData } from '../../helpers/fixture-cleanup'
import { e2eRunId } from '../../helpers/fixture-db'
import { seedProperty, seedReview } from '../../helpers/fixture-seeds'
import {
  seedPublishedReply,
  seedReviewInboxItemWithCycle,
} from '../../helpers/fixture-inbox-seeds'

const PREFIX = 'e2e-ratings-'
const seed = requireE2eSeedState()

const DAY_MS = 24 * 60 * 60 * 1000
const daysAgo = (days: number): Date => new Date(Date.now() - days * DAY_MS)

/** `YYYY-MM` of the last whole month, in the Property's New York calendar. */
function lastWholeMonth(): string {
  // en-CA formats a date as `YYYY-MM-DD`.
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
  }).format(new Date())
  const [year = 0, month = 1] = today.split('-').map(Number)
  const first = new Date(Date.UTC(year, month - 2, 1))
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}`
}

/**
 * A Property whose first review is about 80 days old: a year of history does
 * not exist yet. One review came today, which is its own line, not the period.
 */
async function seedYoungProperty(): Promise<{ propertyId: string }> {
  const { propertyId } = await seedProperty({
    organizationId: seed.organizationId,
    name: `E2E Ratings Hotel ${e2eRunId}`,
    slug: `${PREFIX}${e2eRunId}`,
  })
  const reviews = [
    { age: 80, rating: 4 },
    { age: 40, rating: 5 },
    { age: 12, rating: 3 },
    { age: 0, rating: 5 },
  ]
  for (const [index, { age, rating }] of reviews.entries()) {
    await seedReview({
      organizationId: seed.organizationId,
      propertyId,
      externalId: `${PREFIX}${index}-${e2eRunId}`,
      rating,
      text: `Ratings review ${index}`,
      reviewedAt: daysAgo(age),
    })
  }
  return { propertyId }
}

test.describe('Critical workflow: Ratings check-in', () => {
  test.beforeEach(async () => {
    await cleanupE2eData({ organizationId: seed.organizationId, prefix: PREFIX })
  })

  test('opens on 28 days with Compare off and no comparison text', async ({ page }) => {
    const { propertyId } = await seedYoungProperty()
    await signIn(page)

    await page.goto(`/properties/${propertyId}/ratings`)
    const region = page.getByRole('main')
    await expect(region.getByRole('heading', { name: 'Ratings', level: 1 })).toBeVisible()
    await expect(
      region.getByRole('heading', { name: 'New Google reviews' }),
    ).toBeVisible()
    await expect(region.getByRole('switch', { name: 'Compare' })).not.toBeChecked()
    await expect(region.getByRole('combobox', { name: 'Compare with' })).toHaveCount(0)
    await expect(region.getByText(/the 28 days before/)).toHaveCount(0)
    await expect(region.locator('[data-slot="metric-delta"]')).toHaveCount(0)
    await expect(page).not.toHaveURL(/compare=/)
  })

  test('a fully replied period opens only its reopened reviews', async ({ page }) => {
    const organizationId = seed.organizationId
    const { propertyId } = await seedProperty({
      organizationId,
      name: `E2E Reopened Hotel ${e2eRunId}`,
      slug: `${PREFIX}reopened-${e2eRunId}`,
    })
    for (const days of [3, 35]) {
      const sourceDate = daysAgo(days)
      const { reviewId } = await seedReview({
        organizationId,
        propertyId,
        externalId: `${PREFIX}reopened-${days}-${e2eRunId}`,
        rating: 3,
        text: 'Follow-up needed',
        reviewerName: `Reopened ${days} days ago`,
        reviewedAt: sourceDate,
      })
      await seedPublishedReply({ organizationId, reviewId, text: 'Thank you.' })
      await seedReviewInboxItemWithCycle({
        organizationId,
        propertyId,
        reviewId,
        sourceDate,
      })
    }

    await signIn(page)
    await page.goto(`/properties/${propertyId}/ratings`)
    await expect(page.getByText('1 of 1 replied')).toBeVisible()
    await page.getByRole('link', { name: 'Open reviews from this period' }).click()
    const rows = page.locator('[data-inbox-list-row]')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Reopened 3 days ago')
  })

  test('the Compare switch writes ?compare= to the address and back', async ({
    page,
  }) => {
    const { propertyId } = await seedYoungProperty()
    await signIn(page)

    await page.goto(`/properties/${propertyId}/ratings`)
    const region = page.getByRole('main')
    const compare = region.getByRole('switch', { name: 'Compare' })
    await expect(compare).not.toBeChecked()

    await compare.click()
    await expect(page).toHaveURL(/compare=previous/)
    await expect(compare).toBeChecked()
    await expect(region.getByRole('combobox', { name: 'Compare with' })).toBeVisible()

    await compare.click()
    await expect(page).not.toHaveURL(/compare=/)
  })

  test('picks a month from the control', async ({ page }) => {
    const { propertyId } = await seedYoungProperty()
    await signIn(page)
    const month = lastWholeMonth()

    await page.goto(`/properties/${propertyId}/ratings`)
    await waitForHydration(page)
    const region = page.getByRole('main')
    await region.getByRole('button', { name: /Time range: 28 days/ }).click()
    await page.locator(`[data-month="${month}"]`).click()
    await expect(page).toHaveURL(new RegExp(`period=${month}`))
    await expect(
      region.getByRole('heading', { name: 'New Google reviews' }),
    ).toBeVisible()
  })

  test('disables last year, with its reason, for a Property with a recent first review', async ({
    page,
  }) => {
    const { propertyId } = await seedYoungProperty()
    await signIn(page)

    await page.goto(`/properties/${propertyId}/ratings?compare=previous`)
    await waitForHydration(page)
    const region = page.getByRole('main')
    await region.getByRole('combobox', { name: 'Compare with' }).click()
    const lastYear = page.getByRole('option', { name: /Same weekdays last year/ })
    await expect(lastYear).toHaveAttribute('aria-disabled', 'true')
    await expect(lastYear.getByText('A year of history does not exist yet')).toBeVisible()
  })

  test('opens an old ?range=30d link on the 28 days', async ({ page }) => {
    const { propertyId } = await seedYoungProperty()
    await signIn(page)

    await page.goto(`/properties/${propertyId}/ratings?range=30d`)
    await expect(page).toHaveURL(/period=28d/)
    await expect(page).not.toHaveURL(/range=/)
    await expect(
      page.getByRole('main').getByRole('heading', { name: 'New Google reviews' }),
    ).toBeVisible()
  })

  test('names today’s review on its own "Today so far" line', async ({ page }) => {
    const { propertyId } = await seedYoungProperty()
    await signIn(page)

    await page.goto(`/properties/${propertyId}/ratings`)
    await expect(
      page
        .getByRole('main')
        .getByText('Today so far: 1 new review (5★) · counted from tomorrow'),
    ).toBeVisible()
  })
})
