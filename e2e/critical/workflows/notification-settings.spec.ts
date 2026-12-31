import { test, expect } from '../../helpers/error-detection'
import { signIn } from '../../helpers/auth'
import { cleanupE2eData } from '../../helpers/fixture-cleanup'
import { dbQuery, e2eRunId } from '../../helpers/fixture-db'
import { seedMemberUserWithGrant } from '../../helpers/fixture-seeds'
import { waitForHydration } from '../../helpers/interaction'
import { requireE2eSeedState } from '../../helpers/seed-state'
import { callServerFn } from '../../helpers/server-fn'

const seed = requireE2eSeedState()
const prefix = `e2e-notify-${e2eRunId}-`
const path = '/settings/notifications'
const file = 'src/contexts/feed/server/notifications.ts'

test('personal defaults preserve a bell mute until the manager confirms it, separately from quiet hours', async ({
  page,
}) => {
  const manager = await seedMemberUserWithGrant({
    organizationId: seed.organizationId,
    propertyId: seed.p1PropertyId,
    email: `${prefix}manager@example.com`,
    role: 'admin',
  })
  const scope = [manager.userId, seed.organizationId]
  const choices = () =>
    dbQuery(
      `SELECT property_id, channel, enabled FROM notification_preferences
     WHERE user_id = $1 AND organization_id = $2 AND category = 'workflow_collaboration'
     ORDER BY property_id NULLS FIRST`,
      scope,
    )
  const windows = () =>
    dbQuery(
      'SELECT urgent_bypass_enabled FROM notification_property_delivery_windows WHERE user_id=$1 AND organization_id=$2',
      scope,
    )
  try {
    await signIn(page, manager.email, manager.password)
    await callServerFn(page, {
      file,
      exportName: 'muteNotificationCategoryFn',
      data: {
        propertyId: seed.p1PropertyId,
        category: 'workflow_collaboration',
      },
    })
    await callServerFn(page, {
      file,
      exportName: 'updateNotificationQuietHoursFn',
      data: {
        propertyId: seed.p1PropertyId,
        quietHoursStart: '23:00',
        quietHoursEnd: '07:00',
        urgentBypassEnabled: true,
      },
    })
    await page.goto(path)
    await waitForHydration(page)
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      // A stable scrollbar gutter can leave unused space on Linux.
      await expect
        .poll(() =>
          page.evaluate(() => {
            const root = document.documentElement
            return root.scrollWidth - root.clientWidth
          }),
        )
        .toBeLessThanOrEqual(0)
    }
    await page.setViewportSize({ width: 1440, height: 990 })
    await expect(
      page.getByRole('combobox', { name: 'Property: My default, every property' }),
    ).toBeVisible()
    const control = page.getByRole('switch', {
      name: 'Workflow and collaboration: In-app',
    })
    await expect(control).toBeChecked()
    // A just-selected property must never leave the old default editable.
    const picker = page.getByRole('combobox', { name: /^Property:/ })
    await picker.click()
    await page.getByRole('option', { name: 'E2E Beta Hotel P1', exact: true }).click()
    await expect(control).toBeEnabled()
    expect(await control.isChecked()).toBe(false)
    await picker.click()
    await page.getByRole('option', { name: 'My default, every property' }).click()
    await expect(control).toBeEnabled()
    expect(await control.isChecked()).toBe(true)
    const mute = { property_id: seed.p1PropertyId, channel: 'in_app', enabled: false }
    const personal = { property_id: null, channel: 'in_app', enabled: false }
    await control.click()
    await expect.poll(choices).toEqual([personal, mute])
    await expect(page.getByText('Notification preference updated')).toBeVisible()
    await page.reload()
    await waitForHydration(page)
    await expect(control).not.toBeChecked()
    await control.click()
    await expect.poll(choices).toEqual([{ ...personal, enabled: true }, mute])
    await page.getByRole('button', { name: 'Use these there too' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(
      dialog.getByRole('checkbox', { name: 'In-app from muted to on' }),
    ).toBeChecked()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    expect(await choices()).toEqual([{ ...personal, enabled: true }, mute])
    await page.getByRole('button', { name: 'Use these there too' }).click()
    await dialog.getByRole('button', { name: 'Use my defaults' }).click()
    await expect(dialog).toHaveCount(0)
    expect(await choices()).toEqual([{ ...personal, enabled: true }])
    expect(await windows()).toEqual([{ urgent_bypass_enabled: true }])
    await page.getByRole('button', { name: 'Review quiet hours' }).click()
    await expect(dialog).toContainText('23:00–07:00')
    await expect(dialog).toContainText('Urgent email during quiet hours')
    await dialog.getByRole('button', { name: 'Use my quiet hours' }).click()
    await expect(dialog).toHaveCount(0)
    expect(await windows()).toEqual([])
    await expect(page.getByText('All properties follow your defaults.')).toBeVisible()
    await page.goto(`${path}?propertyId=${seed.p1PropertyId}`)
    await waitForHydration(page)
    await expect(control).toBeChecked()
    await page.getByRole('link', { name: 'View notifications' }).click()
    await expect(
      page.getByRole('heading', { name: 'Notifications', exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('Reading a notification leaves the task open.'),
    ).toBeVisible()
  } finally {
    await dbQuery(
      'DELETE FROM notification_preferences WHERE user_id=$1 AND organization_id=$2',
      scope,
    )
    await dbQuery(
      'DELETE FROM notification_property_delivery_windows WHERE user_id=$1 AND organization_id=$2',
      scope,
    )
    await cleanupE2eData({ organizationId: seed.organizationId, prefix })
  }
})
