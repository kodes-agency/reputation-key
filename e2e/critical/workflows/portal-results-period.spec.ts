// Portal Results and the Portals overview on the shared period control
// (owner decisions 2 to 4 of 2026-12-01, and the Compare switch). The Results
// page carries its period and its comparison in the address, opens on 28 days
// with comparing off, ends on the last whole day and says when counting began
// too late for an earlier period; the Portals overview follows the same four
// presets but keeps its own remembered choice, reading a choice kept before the
// control as the nearest preset.
import { test, expect } from '../../helpers/error-detection'
import { signIn } from '../../helpers/auth'
import { waitForHydration } from '../../helpers/interaction'
import {
  seedPortalGoalProperty,
  seedPortalHistory,
  tearDownPortalGoalProperties,
} from '../../helpers/portal-goal-fixtures'
import { requireE2eSeedState } from '../../helpers/seed-state'

const BASE_ORIGIN = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const seed = requireE2eSeedState()

/** Where the overview remembers its choice, and where a choice from before the control may still sit. */
const OVERVIEW_RANGE_KEY = 'portal-analytics-time-range'

const days = (from: number, to: number) =>
  Array.from({ length: from - to + 1 }, (_, index) => from - index)

test.describe('Critical workflow: Portal Results on the shared period control', () => {
  const seeded: string[] = []

  test.afterAll(async ({ browser }) => {
    const context = await browser.newContext({ baseURL: BASE_ORIGIN })
    const page = await context.newPage()
    await signIn(page, seed.email, seed.password, BASE_ORIGIN)
    await tearDownPortalGoalProperties(page, seeded)
    await context.close()
  })

  // Each test seeds its own Property: the slug carries the test's position, so
  // two tests of this file never share one (properties_org_slug_unique).
  async function seedReception(
    page: Parameters<typeof signIn>[0],
    test: Readonly<{ retry: number; slug: string }>,
  ) {
    await signIn(page, seed.email, seed.password, BASE_ORIGIN)
    const { propertyId, portals } = await seedPortalGoalProperty(
      page,
      `pr${test.slug}`,
      test.retry,
    )
    seeded.push(propertyId)
    const [reception] = portals
    if (!reception) throw new Error('E2E Portals are not seeded')
    // Counting began 19 days ago: inside the last 28 days, after the 28 before them.
    await seedPortalHistory(propertyId, [
      {
        portal: reception,
        liveDaysAgo: 20,
        codeDaysAgo: 21,
        ratingsDaysAgo: days(19, 6),
        scansDaysAgo: [...days(19, 6), ...days(19, 6)],
      },
    ])
    return { propertyId, reception }
  }

  test('opens on 28 days with comparing off, and the address carries what is chosen', async ({
    page,
  }, testInfo) => {
    const { propertyId, reception } = await seedReception(page, {
      retry: testInfo.retry,
      slug: '1',
    })
    // A range kept by the old Results tab is not the page's: the address is.
    await page.addInitScript((key) => localStorage.setItem(key, '7d'), OVERVIEW_RANGE_KEY)

    await page.goto(`/properties/${propertyId}/portals/${reception.id}?tab=results`)
    await waitForHydration(page)
    const region = page.getByRole('main')
    await expect(
      region.getByRole('status').filter({ hasText: 'Loading results' }),
    ).toHaveCount(0)

    await expect(
      region.getByRole('button', { name: 'Time range: 28 days. Change' }),
    ).toBeVisible()
    const compare = region.getByRole('switch', { name: 'Compare' })
    await expect(compare).not.toBeChecked()
    await expect(region.getByText(/^Counted through [A-Z][a-z]{2} \d{1,2}/)).toBeVisible()
    await expect(page).not.toHaveURL(/period=|compare=/)

    // Comparing on: counting began after the 28 days before, and the page says so.
    await compare.click()
    await expect(page).toHaveURL(/compare=previous/)
    await expect(
      region.getByText(
        /^First scan or rating on [A-Z][a-z]{2} \d{1,2}: no counted days to compare with yet\.$/,
      ),
    ).toBeVisible()

    await region.getByRole('button', { name: 'Time range: 28 days. Change' }).click()
    await page
      .getByRole('dialog')
      .getByRole('radio', { name: /^3 months/ })
      .click()
    await expect(page).toHaveURL(/period=91d/)
    const threeMonths = region.getByRole('button', {
      name: 'Time range: 3 months. Change',
    })
    await expect(threeMonths).toBeVisible()

    // A link, a reload or a screenshot carries both.
    await page.reload()
    await waitForHydration(page)
    await expect(threeMonths).toBeVisible()
    await expect(region.getByRole('switch', { name: 'Compare' })).toBeChecked()

    await region.getByRole('switch', { name: 'Compare' }).click()
    await expect(page).not.toHaveURL(/compare=/)
    await expect(region.getByText(/no counted days to compare with yet/)).toHaveCount(0)
  })

  test('opens an old ?compare=previous link with comparing on', async ({
    page,
  }, testInfo) => {
    const { propertyId, reception } = await seedReception(page, {
      retry: testInfo.retry,
      slug: '2',
    })

    await page.goto(
      `/properties/${propertyId}/portals/${reception.id}?tab=results&compare=previous`,
    )
    await waitForHydration(page)

    await expect(
      page.getByRole('main').getByRole('switch', { name: 'Compare' }),
    ).toBeChecked()
  })

  test('the Portals overview offers the same presets and keeps its own remembered choice', async ({
    page,
  }, testInfo) => {
    const { propertyId } = await seedReception(page, { retry: testInfo.retry, slug: '3' })

    await page.goto(`/properties/${propertyId}/portals`)
    await waitForHydration(page)
    const strip = page.getByRole('region', { name: 'Results' })
    const range = strip.getByRole('combobox', { name: 'Time range' })
    await expect(range).toHaveText('28 days')

    await range.click()
    await expect(page.getByRole('option', { name: '30 days' })).toHaveCount(0)
    await page.getByRole('option', { name: '3 months' }).click()
    await expect(range).toHaveText('3 months')
    expect(
      await page.evaluate((key) => localStorage.getItem(key), OVERVIEW_RANGE_KEY),
    ).toBe('91d')

    await page.reload()
    await waitForHydration(page)
    await expect(range).toHaveText('3 months')
  })

  test('the Portals overview reads a choice kept before the control as the nearest preset', async ({
    page,
  }, testInfo) => {
    const { propertyId } = await seedReception(page, { retry: testInfo.retry, slug: '4' })
    await page.addInitScript(
      (key) => localStorage.setItem(key, '90d'),
      OVERVIEW_RANGE_KEY,
    )

    await page.goto(`/properties/${propertyId}/portals`)
    await waitForHydration(page)

    await expect(
      page
        .getByRole('region', { name: 'Results' })
        .getByRole('combobox', { name: 'Time range' }),
    ).toHaveText('3 months')
  })
})
