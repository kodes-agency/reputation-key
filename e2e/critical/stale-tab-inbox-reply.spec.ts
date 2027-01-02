import type { Page, Route } from '@playwright/test'
import { signIn } from '../helpers/auth'
import { expect, test } from '../helpers/error-detection'
import { cleanupE2eData } from '../helpers/fixture-cleanup'
import { e2eRunId } from '../helpers/fixture-db'
import { seedReviewInboxItemWithCycle } from '../helpers/fixture-inbox-seeds'
import { seedProperty, seedReview } from '../helpers/fixture-seeds'
import { requireE2eSeedState } from '../helpers/seed-state'
import { serverFnUrl } from '../helpers/server-fn'
import { comeBack, openOnOlderRelease } from '../helpers/stale-tab'

const { organizationId } = requireE2eSeedState()
const prefix = `e2e-stale-reply-${e2eRunId}-`
const words = 'Thank you for letting us know about the late check-in.'
const save = serverFnUrl('src/contexts/reputation/server/reply-draft.ts', 'draftReplyFn')
const detail = serverFnUrl(
  'src/contexts/reputation/server/inbox-item-queries.ts',
  'getInboxItemDetailFn',
)

// Answer in the browser so the server never receives the draft. A later read
// cannot supply the missing words.
const interrupted = (route: Route) =>
  route.fulfill({ contentType: 'application/json', body: '{' })

test.afterEach(async () => {
  await cleanupE2eData({ organizationId, prefix })
})

async function unsavedReply(page: Page) {
  const { propertyId } = await seedProperty({
    organizationId,
    name: 'Evening Inn',
    slug: prefix + 'inn',
  })
  const { reviewId } = await seedReview({
    organizationId,
    propertyId,
    externalId: prefix + 'late',
    rating: 2,
    text: 'It took an hour to check in.',
  })
  const { inboxItemId } = await seedReviewInboxItemWithCycle({
    organizationId,
    propertyId,
    reviewId,
  })

  await signIn(page)
  const tab = await openOnOlderRelease(page, `/inbox?itemId=${inboxItemId}`)
  await page.route(`**${save}*`, interrupted)
  const editor = page.getByRole('textbox', { name: 'Public reply' })
  await editor.fill(words)
  await expect(page.getByText('Not saved', { exact: true })).toBeVisible()
  return { tab, editor }
}

for (const state of ['Back to draft', 'Preview open'] as const) {
  test(`Inbox list retry asks before reloading an unsaved reply after a deploy (${state})`, async ({
    page,
  }) => {
    await page.clock.install()
    const { tab, editor } = await unsavedReply(page)
    await page.getByRole('button', { name: 'More actions for this reply' }).press('Enter')
    await page.getByRole('menuitem', { name: 'Preview', exact: true }).press('Enter')
    const preview = page.getByRole('region', { name: 'Draft preview' })
    await expect(preview).toContainText(words)
    const back = page.getByRole('button', { name: 'Back to draft' })
    if (state === 'Back to draft') {
      await back.click()
      await expect(editor).toHaveValue(words)
    }

    // The automatic list refresh fails while the item stays available.
    // Deploy only once the manager has a visible retry to press.
    const list = serverFnUrl(
      'src/contexts/reputation/server/inbox-queries.ts',
      'getInboxItemsFn',
    )
    await page.route(`**${list}*`, interrupted)
    await page.clock.fastForward(180_000)
    await comeBack(page)
    const retry = page
      .getByRole('alert')
      .filter({ hasText: 'The inbox couldn’t be loaded.' })
      .getByRole('button', { name: 'Try again' })
    await expect(retry).toBeEnabled()
    expect(tab.reloaded()).toBe(false)
    await page.unroute(`**${list}*`, interrupted)
    tab.deploy()
    const stay = page.waitForEvent('dialog', { timeout: 6000 }).then(async (prompt) => {
      await prompt.dismiss()
      return prompt.type()
    })
    const reload = page
      .waitForEvent('domcontentloaded')
      .then(() => 'reloaded without asking')
    const [type] = await Promise.all([Promise.race([stay, reload]), retry.click()])
    expect(type).toBe('beforeunload')
    if (state === 'Preview open') {
      await expect(preview).toBeVisible()
      await expect(preview).toContainText(words)
    } else {
      await expect(preview).toBeHidden()
      await expect(editor).toBeVisible()
      await expect(editor).toHaveValue(words)
    }
    expect(tab.reloaded()).toBe(false)
  })
}

test('Inbox item retry restores the unsaved reply after a failed refresh', async ({
  page,
}) => {
  const { editor } = await unsavedReply(page)
  await page.route(`**${detail}*`, interrupted)
  await comeBack(page)
  const retry = page.getByRole('button', { name: 'Try again', exact: true })
  await expect(retry).toBeEnabled()
  const copy = page.getByRole('textbox', { name: 'Unsaved public reply' })
  await expect(copy).toHaveValue(words)
  await expect(copy).not.toBeEditable()
  await page.unroute(`**${detail}*`, interrupted)
  await retry.click()
  await expect(retry).toBeHidden()
  await expect(editor).toBeEditable()
  await expect(editor).toHaveValue(words)
  await expect(page.getByText('Not saved', { exact: true })).toBeVisible()
})
