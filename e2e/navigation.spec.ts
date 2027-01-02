// E2E: Navigation between authenticated manager surfaces.
import { test, expect } from './helpers/error-detection'
import { waitForHydration } from './helpers/interaction'
import { signIn } from './helpers/auth'
import { cleanupE2eData } from './helpers/fixture-cleanup'
import { e2eRunId } from './helpers/fixture-db'
import { seedReviewInboxItemWithCycle } from './helpers/fixture-inbox-seeds'
import { seedProperty, seedReview } from './helpers/fixture-seeds'
import { openSeededProperty, SEEDED_PROPERTY_NAME } from './helpers/property'
import { requireE2eSeedState } from './helpers/seed-state'

const PREFIX = 'e2e-nav-'

test.describe('Navigation', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page)
  })

  test.describe('a review waiting for a reply', () => {
    const cleanup = () =>
      cleanupE2eData({
        organizationId: requireE2eSeedState().organizationId,
        prefix: PREFIX,
      })
    test.beforeEach(cleanup)
    test.afterEach(cleanup)

    test('the full review row stays reachable on a narrow phone', async ({ page }) => {
      // The seeded property's reviews have no Inbox items, so none of them waits.
      const { organizationId } = requireE2eSeedState()
      const { propertyId } = await seedProperty({
        organizationId,
        name: `E2E Waiting Hotel ${e2eRunId}`,
        slug: `${PREFIX}prop-${e2eRunId}`,
      })
      const { reviewId } = await seedReview({
        organizationId,
        propertyId,
        externalId: `${PREFIX}review-${e2eRunId}`,
        rating: 2,
        text: 'We waited forty minutes for a second key, and nobody called to say the room was ready.',
        reviewerName: 'E2E Waiting Reviewer With A Long Name',
      })
      await seedReviewInboxItemWithCycle({ organizationId, propertyId, reviewId })

      await page.setViewportSize({ width: 320, height: 700 })
      await page.goto(`/properties/${propertyId}`)
      await waitForHydration(page)
      const waiting = page.getByRole('region', { name: 'Waiting for a reply' })
      const links = waiting.getByRole('link').filter({ hasNotText: 'All reviews' })
      await expect(links).toHaveCount(1)
      await links.first().scrollIntoViewIfNeeded()
      const outside = await links.evaluateAll(
        (rows) =>
          rows.filter((row) => {
            const { left, right, height } = row.getBoundingClientRect()
            return left < 0 || right > window.innerWidth || height < 44
          }).length,
      )
      expect(outside).toBe(0)
    })
  })

  test('the phone bar keeps the property and More reaches Ratings and Portals', async ({
    page,
  }) => {
    const { propertyId } = requireE2eSeedState()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/properties/${propertyId}`)
    await waitForHydration(page)
    const nav = page.getByRole('navigation', { name: 'Quick navigation' })
    const menu = page.getByRole('navigation', { name: 'Primary navigation' })
    await expect(nav.getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await nav.getByRole('link', { name: 'Voice' }).click()
    await expect(page).toHaveURL(new RegExp(`/properties/${propertyId}/guests`))
    await nav.getByRole('link', { name: 'Inbox' }).click()
    await expect(nav.getByRole('link', { name: 'Inbox' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await nav.getByRole('button', { name: 'More' }).click()
    await menu.getByRole('link', { name: 'Ratings' }).click()
    await expect(page).toHaveURL(new RegExp(`/properties/${propertyId}/ratings`))
    await nav.getByRole('button', { name: 'More' }).click()
    await menu.getByRole('link', { name: 'Portals' }).click()
    await expect(page).toHaveURL(new RegExp(`/properties/${propertyId}/portals`))
    await expect(page.getByRole('button', { name: 'New portal' })).toBeVisible()
    await expect(nav).toBeVisible()
  })

  test('on All properties the phone bar stays and asks which property', async ({
    page,
  }) => {
    const { propertyId } = requireE2eSeedState()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/properties')
    await waitForHydration(page)
    const nav = page.getByRole('navigation', { name: 'Quick navigation' })
    await expect(nav.getByRole('link', { name: 'Inbox' })).toHaveAttribute(
      'href',
      '/inbox',
    )
    await nav.getByRole('button', { name: 'Voice' }).click()
    await page
      .getByRole('dialog', { name: 'Which property?' })
      .getByRole('option', { name: SEEDED_PROPERTY_NAME, exact: true })
      .click()
    await expect(page).toHaveURL(new RegExp(`/properties/${propertyId}/guests`))
    await expect(nav.getByRole('link', { name: 'Voice' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  test('the phone bar names the page and holds the one way up', async ({ page }) => {
    const { propertyId } = requireE2eSeedState()
    await page.setViewportSize({ width: 390, height: 844 })
    const bar = page.getByRole('banner')

    await page.goto(`/properties/${propertyId}/ratings`)
    await waitForHydration(page)
    await expect(bar.getByText('Ratings', { exact: true })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'breadcrumb' })).toBeHidden()
    await expect(page.getByRole('link', { name: /^Back to/ })).toHaveCount(0)

    await page.goto(`/properties/${propertyId}/portals/look`)
    await waitForHydration(page)
    await expect(bar.getByRole('button', { name: 'Toggle sidebar' })).toHaveCount(0)
    await bar.getByRole('link', { name: 'Back to portals' }).click()
    await expect(page).toHaveURL(new RegExp(`/properties/${propertyId}/portals$`))
    await expect(page.getByRole('heading', { level: 1, name: 'Portals' })).toBeAttached()
  })

  test('on a phone, Settings is one list that every settings page returns to', async ({
    page,
  }) => {
    const { propertyId } = requireE2eSeedState()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/properties/${propertyId}`)
    await waitForHydration(page)
    await page
      .getByRole('navigation', { name: 'Quick navigation' })
      .getByRole('button', { name: 'More' })
      .click()
    await page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('link', { name: 'Settings', exact: true })
      .click()
    await expect(page).toHaveURL(/\/settings$/)
    const list = page.getByRole('navigation', { name: 'Settings navigation' })
    for (const heading of ['This property', 'Only you', 'All properties']) {
      await expect(list.getByText(heading, { exact: true })).toBeVisible()
    }

    await list.getByRole('link', { name: 'Replies', exact: true }).click()
    await expect(page).toHaveURL(
      new RegExp(`/properties/${propertyId}/settings/replies$`),
    )
    const bar = page.getByRole('banner')
    await expect(bar.getByText('Replies', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Back to app' })).toHaveCount(0)
    await expect(list).toBeHidden()

    await bar.getByRole('link', { name: 'Back to settings' }).click()
    await expect(page).toHaveURL(/\/settings$/)
    await expect(list.getByText('This property', { exact: true })).toBeVisible()
  })

  test('a manager can return to setup, read a guide and keep the selected property on reload', async ({
    page,
  }) => {
    const { propertyId } = requireE2eSeedState()
    await page.goto(`/properties/${propertyId}`)
    await waitForHydration(page)
    const nav = page.getByRole('navigation', { name: 'Primary navigation' })
    const setup = nav.getByRole('link', { name: 'Setup & guides' })
    await setup.click()
    await expect(setup).toHaveAttribute('aria-current', 'page')
    await expect(
      page.getByRole('heading', { level: 1, name: `Set up ${SEEDED_PROPERTY_NAME}` }),
    ).toBeVisible()
    await page.getByText('Working through the Inbox', { exact: true }).click()
    await expect(page.getByText(/Start with overdue reviews/)).toBeVisible()
    await page.reload()
    await waitForHydration(page)
    await expect(page).toHaveURL(new RegExp(`/properties/${propertyId}/setup$`))
    await expect(page.getByRole('heading', { name: 'Guides', exact: true })).toBeVisible()
    await page.setViewportSize({ width: 390, height: 844 })
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390)
  })

  test('a property survives Settings, personal Profile and a return to the original page', async ({
    page,
  }) => {
    const { propertyId } = requireE2eSeedState()
    const primary = page.getByRole('navigation', { name: 'Primary navigation' })
    const menu = page.getByRole('navigation', { name: 'Settings navigation' })
    await openSeededProperty(page)
    await waitForHydration(page)
    const finder = primary.getByRole('button', { name: 'Find a page or property' })
    await finder.click()
    const input = page.getByRole('dialog').getByRole('combobox')
    await input.fill('Team')
    await input.press('Escape')
    await expect(finder).toBeFocused()
    await finder.click()
    await input.fill('Team')
    await input.press('Enter')
    await expect(page.getByRole('region', { name: 'Managers' })).toBeVisible()
    await primary.getByRole('link', { name: 'Settings', exact: true }).click()
    await expect(page).toHaveURL(
      new RegExp(`/properties/${propertyId}/settings/profile$`),
    )
    await menu.getByRole('link', { name: 'Profile', exact: true }).click()
    await expect(page).toHaveURL(/\/settings\/profile$/)
    await expect(menu.getByRole('link', { name: 'Property details' })).toHaveAttribute(
      'href',
      `/properties/${propertyId}/settings/profile`,
    )
    await page.getByRole('link', { name: 'Back to app' }).click()
    await expect(page).toHaveURL(new RegExp(`/properties/${propertyId}/people$`))

    await page.goto('/properties')
    await waitForHydration(page)
    await primary.getByRole('link', { name: 'Settings', exact: true }).click()
    await expect(menu.getByRole('link', { name: 'Profile', exact: true })).toBeVisible()
    await expect(menu.getByRole('link', { name: 'Property details' })).toHaveCount(0)
    await page.getByRole('link', { name: 'Back to app' }).click()
    await expect(page).toHaveURL(/\/properties$/)
  })

  test('My default and returning to My notifications keep distinct workspaces', async ({
    page,
  }) => {
    const { propertyId } = requireE2eSeedState()
    const primary = page.getByRole('navigation', { name: 'Primary navigation' })
    const menu = page.getByRole('navigation', { name: 'Settings navigation' })
    const notifications = menu.getByRole('link', {
      name: 'My notifications',
      exact: true,
    })
    const details = menu.getByRole('link', { name: 'Property details' })
    const picker = page.getByRole('combobox', { name: /^Property:/ })
    const defaultLabel = 'My default, every property'
    async function selectProperty() {
      await picker.click()
      await page.getByRole('option', { name: SEEDED_PROPERTY_NAME, exact: true }).click()
      await expect(details).toHaveAttribute(
        'href',
        `/properties/${propertyId}/settings/profile`,
      )
    }

    await page.goto('/properties')
    await waitForHydration(page)
    await primary.getByRole('link', { name: 'Settings', exact: true }).click()
    await notifications.click()
    await expect(picker).toHaveAccessibleName(`Property: ${defaultLabel}`)
    await selectProperty()
    await picker.click()
    await page.getByRole('option', { name: defaultLabel, exact: true }).click()
    await expect(picker).toHaveAccessibleName(`Property: ${defaultLabel}`)
    await expect(details).toHaveCount(0)

    await selectProperty()
    await menu.getByRole('link', { name: 'Profile', exact: true }).click()
    await expect(page).toHaveURL(/\/settings\/profile$/)
    await notifications.click()
    // The form shows personal defaults again. The shell still names the property.
    await expect(picker).toHaveAccessibleName(`Property: ${defaultLabel}`)
    await expect(details).toHaveAttribute(
      'href',
      `/properties/${propertyId}/settings/profile`,
    )
    await page.getByRole('link', { name: 'Back to app' }).click()
    await expect(page).toHaveURL(/\/properties$/)
  })

  test('Team keeps access and staff separate for a property', async ({ page }) => {
    const seed = requireE2eSeedState()
    await openSeededProperty(page)
    await expect(page.getByText(SEEDED_PROPERTY_NAME).first()).toBeVisible()

    // Manager property nav: Reviews Inbox and Team.
    await page.goto(`/properties/${seed.propertyId}/reviews`)
    await expect(page).toHaveURL(new RegExp(`/properties/${seed.propertyId}/reviews`))

    await page.goto(`/properties/${seed.propertyId}/people`)
    await expect(page).toHaveURL(new RegExp(`/properties/${seed.propertyId}/people`))
    await expect(page.getByRole('heading', { name: 'Team', level: 1 })).toBeVisible()
    await expect(
      page.getByRole('link', { name: 'Team', exact: true }).first(),
    ).toBeVisible()
    await expect(page.getByRole('tab')).toHaveCount(0)
    await expect(page.getByRole('navigation', { name: 'People views' })).toHaveCount(0)
    await expect(page.getByRole('tab', { name: /directory/i })).toHaveCount(0)
  })
})
