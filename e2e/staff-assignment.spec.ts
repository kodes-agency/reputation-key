// E2E: the Team page on P1 is one list of people with a login (ADR 0076, R11).
// The beta-local seed holds a durable Staff participation with no login. Reporting
// still attributes to it, but it is not a person a manager can manage here.

import { test, expect } from './helpers/error-detection'
import { signIn } from './helpers/auth'
import { waitForHydration } from './helpers/interaction'
import { requireE2eSeedState } from './helpers/seed-state'

test.describe('Team page', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page)
  })

  test('P1 lists managers and staff separately and leaves out profiles with no login', async ({
    page,
  }) => {
    const seed = requireE2eSeedState()
    await page.goto(`/properties/${seed.p1PropertyId}/people`)
    await waitForHydration(page)

    await expect(page.getByRole('heading', { name: 'Team', level: 1 })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Managers', level: 2 })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Staff', level: 2 })).toBeVisible()
    await expect(page.getByRole('tab')).toHaveCount(0)
    await expect(page.getByRole('navigation', { name: 'People views' })).toHaveCount(0)

    await expect(page.getByText(seed.staffName, { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Add person' }).click()
    await expect(page.getByRole('button', { name: 'Add a manager' })).toBeEnabled()
    await page.getByRole('button', { name: 'Add an Account Admin' }).click()
    // The dialog is titled with the words of the choice that opened it.
    const invite = page.getByRole('dialog', { name: 'Add an Account Admin' })
    await expect(invite).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(invite).toBeHidden()

    await page.getByRole('button', { name: 'Add person' }).click()
    await page.getByRole('button', { name: 'Add staff' }).click()
    await expect(page.getByRole('dialog', { name: 'Add staff' })).toBeVisible()
  })
})
