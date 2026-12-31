// BQR-5.1/5.2 critical path — hard CI gate.
// Auth bootstrap + authenticated shell for beta-enabled manager surfaces.
//
// Scope notes:
// - Self-service registration has no route in beta. The positive
//   invitation→registration→sign-in journey lives in e2e/auth.spec.ts.
// - Property Staff covers Staff Participants; quarantined Team has no beta UI.
// - Property/inbox/members use seed-state deep-links (no UI property create).

import { test, expect } from '../helpers/error-detection'
import { expectPhoneLayout } from '../helpers/phone-layout'
import { signIn } from '../helpers/auth'
import { expectOneH1 } from '../helpers/page-structure'
import { openSeededProperty, SEEDED_PROPERTY_NAME } from '../helpers/property'
import { requireE2eSeedState } from '../helpers/seed-state'

/** Inbox workspace chrome when empty or loading complete. */
function inboxChrome(page: import('@playwright/test').Page) {
  return page
    .getByRole('heading', { name: /^needs reply$/i })
    .or(page.getByText(/^choose (?:a review|an item|a private message)$/i))
    .or(page.getByText(/nothing needs a reply/i))
    .or(page.getByText(/no matches/i))
    .or(page.getByRole('button', { name: /try again/i }))
    .first()
}

test.describe('Critical: authentication', () => {
  test('sign in with seeded credentials reaches authenticated area', async ({ page }) => {
    await signIn(page)
    await expect(page).toHaveURL(/\/(dashboard|properties|home|inbox)/)
  })

  test('public registration is not found and /join requires an invitation', async ({
    page,
  }) => {
    const response = await page.goto('/register')
    expect(response?.status()).toBe(404)

    await page.goto('/join')
    await expect(page.getByText(/invitation required/i)).toBeVisible()
    await expect(page.locator('form')).toHaveCount(0)
  })
})

test.describe('Critical: properties shell', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page)
  })

  test('properties list shows seeded property', async ({ page }) => {
    await page.goto('/properties')
    await expect(
      page.getByRole('heading', { name: /^(?:all )?properties$/i }),
    ).toBeVisible()
    await expect(page.getByText(SEEDED_PROPERTY_NAME)).toBeVisible()
    await expectOneH1(page)
    await expectPhoneLayout(page)
  })

  test('open seeded property detail', async ({ page }) => {
    await openSeededProperty(page)
    await expect(page).toHaveURL(/\/properties\/[a-f0-9-]+/i)
    await expect(page.getByText(SEEDED_PROPERTY_NAME).first()).toBeVisible()
  })

  test('property reviews route loads inbox chrome', async ({ page }) => {
    const seed = requireE2eSeedState()
    await page.goto(`/properties/${seed.propertyId}/reviews`)
    await expect(page).toHaveURL(new RegExp(`/properties/${seed.propertyId}/reviews`))
    // Property-scoped reviews reuses InboxPageV2 chrome (not property name text).
    await expect(inboxChrome(page)).toBeVisible({ timeout: 15_000 })
  })
})

test.describe('Critical: inbox and members shell', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page)
  })

  test('inbox triage surface loads for manager', async ({ page }) => {
    await page.goto('/inbox')
    await expect(page).toHaveURL(/\/inbox/)
    await expect(inboxChrome(page)).toBeVisible({ timeout: 15_000 })
    await expectOneH1(page)
    await expectPhoneLayout(page)
  })

  test('settings members page loads', async ({ page }) => {
    await page.goto('/settings/members')
    await expect(page).toHaveURL(/\/settings\/members/)
    // Multi-property admins see Team. Other members keep the legacy heading.
    await expect(
      page.getByRole('heading', { name: /^(members|team, all properties)$/i }).first(),
    ).toBeVisible({
      timeout: 15_000,
    })
    await expectOneH1(page)
    // The page answers who works which properties: the description and the
    // table's Person / Role / Properties columns, not bare name and email.
    await expect(
      page.getByText(
        /Invite people, manage their roles and the properties they can work|Open a property under Staff to see its team and change who gets review alerts/i,
      ),
    ).toBeVisible()
    // At narrow widths the same cells stack and the column headers are hidden.
    const members = page.getByRole('table', { name: 'Members' })
    const self = members.getByRole('row').filter({ hasText: '(you)' })
    await expect(
      self.getByRole('cell', { name: /all properties and any added later/i }),
    ).toBeVisible()
    await expect(self.getByRole('cell', { name: /\(you\)/i })).toBeVisible()
    await expectPhoneLayout(page)
  })
})
