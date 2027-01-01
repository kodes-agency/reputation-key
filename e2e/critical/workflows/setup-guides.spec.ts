import type { Page } from '@playwright/test'
import { signIn } from '../../helpers/auth'
import { test, expect } from '../../helpers/error-detection'
import { dbQuery } from '../../helpers/fixture-db'
import { waitForHydration } from '../../helpers/interaction'
import {
  expectNoHorizontalOverflow,
  expectPhoneLayout,
  PHONE_VIEWPORT,
} from '../../helpers/phone-layout'
import { requireE2eSeedState } from '../../helpers/seed-state'

const seed = requireE2eSeedState()
const secondProperty = 'E2E Beta Hotel P2'
const otherOrganizationProperty = 'E2E Locked Hotel P3'

function action(page: Page, name: RegExp) {
  return page.getByRole('button', { name }).or(page.getByRole('link', { name }))
}

function savedReplySettings() {
  return dbQuery(
    `SELECT p.id, p.default_reply_language, v.version
       FROM properties p
       LEFT JOIN property_reply_voices v
         ON v.organization_id = p.organization_id AND v.property_id = p.id
      WHERE p.organization_id = $1 AND p.id IN ($2, $3)
      ORDER BY p.id`,
    [seed.organizationId, seed.p1PropertyId, seed.p2PropertyId],
  )
}

test('an admin can select properties for reply style and go back without saving', async ({
  page,
}) => {
  await signIn(page)
  const before = await savedReplySettings()
  expect(before).toHaveLength(2)
  const entry = page
    .getByRole('navigation', { name: 'Primary navigation' })
    .getByRole('link', { name: 'Setup & guides' })
  await entry.click()
  await expect(page).toHaveURL((url) => url.pathname === '/setup')
  const heading = page.getByRole('heading', { level: 1, name: 'Set up your properties' })
  await expect(heading).toBeVisible()
  await expectPhoneLayout(page)

  const replyStyle = action(page, /Set your reply style/i)
  await replyStyle.click()
  const first = page.getByRole('checkbox', { name: seed.propertyName })
  const second = page.getByRole('checkbox', { name: secondProperty })
  await first.check()
  await second.check()
  await expect(first).toBeChecked()
  await expect(second).toBeChecked()
  await expect(page.getByText(otherOrganizationProperty)).toHaveCount(0)
  await expectPhoneLayout(page)

  await action(page, /^Back(?: to setup)?$/i).click()
  await expect(first).toBeHidden()
  await expect(heading).toBeVisible()
  await expect(replyStyle).toBeVisible()
  expect(await savedReplySettings()).toEqual(before)
})

test('setup shows a restricted manager only their assigned property', async ({
  page,
}) => {
  await signIn(page, seed.onePropertyManagerEmail, seed.boundedManagerPassword)
  await page.goto('/setup')
  await waitForHydration(page)
  const workspace = page.getByRole('main')
  await expect(workspace).toContainText(seed.propertyName)
  await expect(workspace).not.toContainText(secondProperty)
  await expect(workspace).not.toContainText(otherOrganizationProperty)
  // A one-property list has no search field to take focus.
  await action(page, /Check Google connection/i).click()
  await action(page, /Back to setup/i).focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Check the Google listing', { exact: true })).toBeVisible()
})

test('on a phone the property keeps its guides and offers two distinct goal choices', async ({
  page,
}) => {
  await signIn(page)
  await page.setViewportSize(PHONE_VIEWPORT)
  await page.goto(`/properties/${seed.propertyId}/setup`)
  await waitForHydration(page)
  await expect(
    page.getByRole('heading', { level: 1, name: `Set up ${seed.propertyName}` }),
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Guides', exact: true })).toBeVisible()
  await expect(action(page, /^Open Inbox$/i)).toBeVisible()
  await expect(action(page, /(?:Create|Set up) a portal/i)).toBeVisible()
  await expect(action(page, /Set up your team/i)).toBeVisible()
  await expectNoHorizontalOverflow(page)

  await action(page, /Set a goal/i).click()
  await expect(page.getByText('Google rating goal', { exact: true })).toBeVisible()
  await expect(page.getByText('Monthly portal goal', { exact: true })).toBeVisible()
  await expectNoHorizontalOverflow(page)
})

test('a manager invitation can be reviewed for this property and closed without sending', async ({
  page,
}) => {
  await signIn(page)
  await page.goto(`/properties/${seed.p1PropertyId}/setup`)
  await waitForHydration(page)
  await action(page, /Set up your team/i).click()
  await action(page, /Choose a role/i).click()
  await action(page, /Add a manager/i).click()

  const dialog = page.getByRole('dialog')
  const email = 'setup-guide-manager@example.com'
  const address = dialog.getByRole('textbox', { name: /email/i })
  const send = dialog.getByRole('button', { name: 'Send invitation' })
  await address.fill(email)
  await expect(send).toBeHidden()
  await dialog.getByRole('button', { name: 'Review invitation' }).click()
  await expect(dialog.getByText(email)).toBeVisible()
  await expect(dialog.getByText(seed.propertyName)).toBeVisible()
  await expect(dialog.getByText(secondProperty)).toHaveCount(0)
  await expect(send).toBeVisible()
  await expect(send).toBeEnabled()

  await dialog.getByRole('button', { name: 'Back to details' }).click()
  await expect(address).toHaveValue(email)
  await expect(send).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('portal setup can be cancelled at the draft form before creating a portal', async ({
  page,
}) => {
  await signIn(page)
  await page.goto(`/properties/${seed.p1PropertyId}/setup`)
  await waitForHydration(page)
  await action(page, /Set up a portal/i).click()
  await action(page, /Create a portal/i).click()

  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Create draft' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /publish/i })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
})

test('a keyboard user can choose a property for a goal from the setup page', async ({
  page,
}) => {
  await signIn(page)
  await page.goto('/setup')
  await waitForHydration(page)
  await action(page, /Set a goal/i).click()
  const back = action(page, /Back to setup/i)
  await back.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Google rating goal', { exact: true })).toBeVisible()
})
