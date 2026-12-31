import type { Page, Route } from '@playwright/test'
import { waitForHydration } from '../helpers/interaction'
import { dbQuery } from '../helpers/fixture-db'
import { setTabVisibility } from '../helpers/ai-v3-fixtures'
import { expect, test } from '../helpers/error-detection'
import {
  refreshPortalDestinationApproval,
  resetGuestRateLimits,
} from '../helpers/fixture-reset'
import { settleGuestConsent } from '../helpers/guest-consent'
import { requireE2eSeedState } from '../helpers/seed-state'
import {
  guestActions,
  holdPortalRead,
  loseReceipt,
  read,
  refuseFirstNote,
  returnToTab,
  submitNote,
} from '../helpers/guest-receipts'
import { serverFnUrl } from '../helpers/server-fn'

const seed = requireE2eSeedState()

const noteSent = 'Your note was sent to E2E Guest Portal P1.'
const submitRating = serverFnUrl(guestActions, 'submitGuestResponseFn')
test.beforeEach(async ({ page }) => {
  await resetGuestRateLimits()
  await refreshPortalDestinationApproval()
  await page.goto(`/p/${seed.portalToken}`)
  await settleGuestConsent(page, 'immersive')
  await page.locator('label:has(input[aria-label="2 stars, Fair"])').click()
  await expect(page.getByRole('radio', { name: '2 stars, Fair' })).toBeChecked()
})

test('a failed refresh closes the language sheet and one retry restores the rating draft', async ({
  page,
}) => {
  const language = page.getByRole('button', { name: 'EN, Language: English' })
  const sheet = page.getByRole('dialog', { name: 'Language' })
  await language.click()
  await expect(sheet).toBeVisible()

  // Fail both automatic attempts, then hold the manual retry while the guest taps twice.
  const resume = Promise.withResolvers<void>()
  let reads = 0
  await page.route(`**${read}*`, async (route) => {
    reads++
    if (reads <= 2) return route.fulfill({ json: { result: {} } })
    await resume.promise
    await route.continue()
  })
  await returnToTab(page)
  const failure = page.getByRole('alert')
  await expect(failure).toHaveText(/Something went wrong/)
  await expect(sheet).toBeHidden()
  await expect(language).toBeHidden()
  try {
    await page.getByRole('button', { name: 'Try again' }).dblclick()
    const loading = page.getByRole('button', { name: 'Loading…' })
    await expect(loading).toBeDisabled()
    await expect(loading).toHaveAttribute('aria-busy', 'true')
    await expect(failure).toBeVisible()
  } finally {
    resume.resolve()
  }
  await expect(page.getByRole('radio', { name: '2 stars, Fair' })).toBeChecked()
  expect(reads).toBe(3)
  await language.click()
  await expect(sheet).toBeVisible()
})

async function writeDraft(page: Page, text = 'The lock stuck twice.') {
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.getByRole('button', { name: 'Report the issue' }).click()
  const field = page.getByRole('textbox', { name: 'Your note (optional)' })
  await field.fill(text)
  return field
}

const setDirectGoogleAvailable = (available: boolean) =>
  dbQuery(
    `UPDATE properties SET google_review_destination_state = $1 WHERE id =
    (SELECT property_id FROM portals WHERE id = $2)`,
    [available ? 'verified' : 'awaiting_refresh', seed.directPortalId],
  )

test('a confirmed note stays sent when a portal switch ends the visit before delivery is shown', async ({
  page,
  context,
}) => {
  const field = await writeDraft(page)
  const held = Promise.withResolvers<Route>()
  await page.route(`**${submitNote}*`, (route) => held.resolve(route), { times: 1 })
  await page.getByRole('button', { name: 'Send note' }).click()
  const route = await held.promise
  const result = await route.fetch()
  expect(result.ok()).toBe(true)
  const other = await context.newPage()
  await other.goto(`/p/${seed.directPortalToken}`)
  await expect(other.getByRole('button', { name: /^Continue to Google/ })).toBeVisible()
  await returnToTab(page)
  await expect(field).toHaveCount(0)
  await expect(page.getByText('Loading…', { exact: true })).toBeVisible()
  await route.fulfill({ response: result })
  await expect(page.getByRole('status')).toHaveText(noteSent)
  await expect(field).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Show note' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Got it' }).click()
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
})

async function openDirectRating(other: Page) {
  await setDirectGoogleAvailable(false)
  await other.goto(`/p/${seed.directPortalToken}`)
  await waitForHydration(other)
  await expect(other.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
}

async function changeDuringRefresh(page: Page, other: Page, replacement: string) {
  await holdPortalRead(page)
  await returnToTab(page)
  await expect(page.locator('body')).toHaveAttribute('data-held', 'yes')
  if (replacement === 'portal switch during refresh') await openDirectRating(other)
  if (replacement === 'restart during refresh') {
    await other.getByRole('button', { name: /^Your response/ }).click()
    await other.getByRole('button', { name: 'Start over on this device' }).click()
    await expect(other.getByText(/Ready for the next guest/)).toBeVisible()
  }
  await page.evaluate(() => window.dispatchEvent(new Event('release-read')))
}

for (const replacement of [
  'empty',
  'rated',
  'noted',
  'delayed',
  'restart during refresh',
  'portal switch during refresh',
  'portal switch before lost response',
  'portal switch during lost response',
  'portal switch after notice',
  'portal switch during final check',
]) {
  const dropped = replacement.endsWith('lost response')
  test(`a guest sees ${dropped ? 'an unconfirmed' : 'a refused'} note after a different portal replaced the visit (${replacement})`, async ({
    page,
    context,
  }) => {
    const field = await writeDraft(page)
    const other = await context.newPage()
    if (!dropped) {
      await other.goto(`/p/${seed.directPortalToken}`)
      const google = other.getByRole('button', { name: /^Continue to Google/ })
      await expect(google).toBeVisible()
    }
    const empty = replacement === 'empty'
    if (!dropped && !empty) {
      await other.goto(page.url())
      await waitForHydration(other)
      await other.locator('label:has(input[aria-label="2 stars, Fair"])').click()
      if (replacement === 'noted' || replacement === 'delayed') {
        await writeDraft(other, 'My room was cold.')
        await other.getByRole('button', { name: 'Send note' }).click()
        await expect(other.getByText(noteSent)).toBeVisible()
      } else await other.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(other.getByText('Fair · sent')).toBeVisible()
    }
    const send = page.getByRole('button', { name: 'Send note' })
    const restart = replacement === 'restart during refresh'
    const switchPortal = replacement.startsWith('portal switch')
    const sent = page.getByText(noteSent)
    const show = page.getByRole('button', { name: 'Show note' })
    let posts = 0
    let checks = 0
    page.on('request', (request) => {
      if (request.url().includes(read)) checks++
      if (request.url().includes(submitNote)) posts++
    })
    try {
      if (replacement === 'delayed' || restart || switchPortal) {
        const held = Promise.withResolvers<Route>()
        await page.route(`**${submitNote}*`, (route) => held.resolve(route), { times: 1 })
        await send.click()
        const route = await held.promise
        if (dropped) {
          await openDirectRating(other)
          if (replacement === 'portal switch during lost response') {
            await returnToTab(page)
            await expect(field).toHaveCount(0)
            await expect(page.getByText('Loading…', { exact: true })).toBeVisible()
            await expect(page.getByRole('button', { name: 'Try again' })).toBeHidden()
          }
          await route.fulfill({ contentType: 'application/json', body: '{' })
        } else {
          const response = await route.fetch()
          try {
            await changeDuringRefresh(page, other, replacement)
            await expect(field).toHaveCount(0)
            await expect(page.getByText('Loading…', { exact: true })).toBeVisible()
            await expect(sent).toHaveCount(0)
            const change = page.getByRole('button', { name: 'Change', exact: true })
            await expect(change).toHaveCount(0)
          } finally {
            await route.fulfill({ response })
          }
        }
      } else await send.click()
      await expect(page.getByRole('alert')).toHaveText(
        dropped
          ? 'Your visit ended. We couldn’t confirm whether your note was sent.'
          : 'Your visit ended. Your note was not sent.',
      )
      await expect(field).toHaveCount(0)
      await expect(show).toHaveCount(0)
      await expect(sent).toHaveCount(0)
      if (replacement === 'portal switch before lost response') expect(checks).toBe(1)
      const finalCheck = replacement === 'portal switch during final check'
      if (finalCheck) await holdPortalRead(page)
      if (replacement === 'portal switch after notice') await openDirectRating(other)
      if (switchPortal) await expect(page.getByText('· sent')).toHaveCount(0)
      await page.getByRole('button', { name: 'Got it' }).click()
      if (finalCheck) {
        await expect(page.locator('body')).toHaveAttribute('data-held', 'yes')
        await openDirectRating(other)
        await page.evaluate(() => window.dispatchEvent(new Event('release-read')))
      }
      const retry = page.getByRole('button', { name: 'Try again' })
      if (empty || switchPortal) await expect(retry).toBeVisible()
      else await expect(page.getByRole('alert')).toBeHidden()
      const rate = page.getByRole('button', { name: 'Send', exact: true })
      if (empty || restart || switchPortal) {
        if (restart) await expect(rate).toBeVisible()
        await expect(page.getByText('· sent')).toHaveCount(0)
        await expect(field).toHaveCount(0)
        await expect(show).toHaveCount(0)
      } else await expect(page.getByText('Fair · sent')).toBeVisible()
      if (switchPortal) {
        let attempts = 0
        other.on('request', (request) => {
          if (request.url().includes(submitRating)) attempts++
        })
        await other.locator('label:has(input[aria-label="5 stars, Excellent"])').click()
        await other.getByRole('button', { name: 'Send', exact: true }).click()
        await expect(other.getByText('Excellent · sent')).toBeVisible()
        expect(attempts).toBe(1)
        await expect(page.getByText('Fair · sent')).toHaveCount(0)
      }
      if (empty || switchPortal) {
        await retry.click()
        await expect(rate).toBeVisible()
        await expect(page.getByText('· sent')).toHaveCount(0)
      }
      expect(posts).toBe(1)
      if (replacement === 'delayed') await expect(sent).toBeVisible()
    } finally {
      if (switchPortal) await setDirectGoogleAvailable(true)
    }
  })
}

for (const state of ['idle', 'checking', 'failed']) {
  test(`a rate limit keeps the note on an unchanged visit (read ${state})`, async ({
    page,
  }) => {
    const field = await writeDraft(page)
    await refuseFirstNote(page)
    const held = Promise.withResolvers<Route>()
    const checking = Promise.withResolvers<Route>()
    await page.route(`**${submitNote}*`, (route) => held.resolve(route), { times: 1 })
    let reads = 0
    await page.route(`**${read}*`, (route) => {
      reads++
      if (state !== 'idle' && reads === 1) return checking.resolve(route)
      if (state === 'failed' && reads === 2)
        return route.fulfill({ json: { result: {} } })
      return route.continue()
    })
    const send = page.getByRole('button', { name: 'Send note' })
    await send.click()
    const first = await held.promise
    if (state !== 'idle') await returnToTab(page)
    const refresh = state === 'idle' ? undefined : await checking.promise
    // A rate-limited command never reaches the store.
    await first.fulfill({ json: {} })
    if (refresh) {
      await expect(field).toBeHidden()
      if (state === 'failed') {
        await refresh.fulfill({ json: { result: {} } })
        await page.getByRole('button', { name: 'Try again' }).click()
      } else await refresh.continue()
    }
    await expect(
      page.getByText('Your note could not be sent. Please try again.'),
    ).toBeVisible()
    await expect(field).toBeEditable()
    await expect(field).toHaveValue('The lock stuck twice.')
    expect(reads).toBe(state === 'idle' ? 0 : state === 'checking' ? 1 : 3)
    await send.click()
    await expect(page.getByText(noteSent)).toBeVisible()
    await expect(field).toHaveCount(0)
  })
}

for (const interruption of [
  'none',
  'two failed reads',
  'rate limit',
  'retired handler',
]) {
  test(`a late refusal survives a restart check (${interruption})`, async ({
    page,
    context,
  }) => {
    const field = await writeDraft(page)
    if (interruption === 'rate limit' || interruption === 'retired handler') {
      await refuseFirstNote(page, interruption === 'retired handler')
    }
    const other = await context.newPage()
    await other.goto(page.url())
    await expect(other.getByText('Fair · sent')).toBeVisible()
    const held = Promise.withResolvers<Route>()
    const checking = Promise.withResolvers<Route>()
    let posts = 0
    await page.route(`**${submitNote}*`, (route) => {
      posts++
      if (posts === 1) held.resolve(route)
      else return route.continue()
    })
    let reads = 0
    await page.route(`**${read}*`, (route) => {
      reads++
      if (reads === 1) return checking.resolve(route)
      if (interruption === 'two failed reads' && reads === 2)
        return route.fulfill({ json: { result: {} } })
      return route.continue()
    })
    await page.getByRole('button', { name: 'Send note' }).click()
    const send = await held.promise
    await other.getByRole('button', { name: /^Your response/ }).click()
    await other.getByRole('button', { name: 'Start over on this device' }).click()
    await expect(other.getByText(/Ready for the next guest/)).toBeVisible()
    const refresh = await checking.promise
    try {
      await expect(field).toBeHidden()
      await Promise.all([
        page.waitForResponse((response) => response.url().includes(submitNote)),
        send.continue(),
      ])
    } finally {
      if (interruption === 'two failed reads')
        await refresh.fulfill({ json: { result: {} } })
      else await refresh.continue()
    }
    if (interruption === 'two failed reads') {
      const retry = page.getByRole('button', { name: 'Try again' })
      await expect(retry).toBeVisible()
      await expect(field).toHaveCount(0)
      await expect(page.getByText('Fair · sent')).toBeHidden()
      await retry.click()
    }
    await expect(page.getByRole('alert')).toHaveText(
      'Your visit ended. Your note was not sent.',
    )
    await expect(field).toHaveCount(0)
    await page.getByRole('button', { name: 'Got it' }).click()
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
    expect(posts).toBe(1)
  })
}

test('a refused rating removal is reported after a visit change', async ({
  page,
  context,
}) => {
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('Fair · sent')).toBeVisible()
  const other = await context.newPage()
  await other.goto(`/p/${seed.directPortalToken}`)
  await expect(other.getByRole('button', { name: /^Continue to Google/ })).toBeVisible()
  await page.getByRole('button', { name: /^Your response/ }).click()
  await page.getByRole('button', { name: /^Remove…/ }).click()
  await page.getByRole('button', { name: 'Remove it' }).click()
  const notice = 'Your visit ended. We couldn’t confirm removal of your response.'
  await expect(page.getByRole('alert')).toHaveText(notice)
  await expect(page.getByText('Your response was removed')).toBeHidden()
  let failedReads = 0
  await page.route(
    `**${read}*`,
    async (route) => {
      await route.fulfill({ json: { result: {} } })
      failedReads++
    },
    { times: 2 },
  )
  await returnToTab(page)
  await expect.poll(() => failedReads).toBe(2)
  await expect(page.getByRole('alert')).toHaveText(notice)
  await page.getByRole('button', { name: 'Got it' }).click()
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(page.getByText('Fair · sent')).toHaveCount(0)
})

for (const trigger of ['send', 'return']) {
  test(`a draft stays private when direct Google becomes available on ${trigger}`, async ({
    page,
  }) => {
    await setDirectGoogleAvailable(false)
    try {
      await page.goto(`/p/${seed.directPortalToken}`)
      await waitForHydration(page)
      await page.locator('label:has(input[aria-label="2 stars, Fair"])').click()
      const field = await writeDraft(page)
      await setDirectGoogleAvailable(true)
      if (trigger === 'send')
        await page.getByRole('button', { name: 'Send note' }).click()
      else await returnToTab(page)
      await expect(
        page.getByRole('button', { name: /^Continue to Google/ }),
      ).toBeVisible()
      await expect(page.getByRole('alert')).toHaveText(
        'This page stopped accepting notes. Your note was not sent.',
      )
      await expect(field).toBeHidden()
      await setDirectGoogleAvailable(false)
      await returnToTab(page)
      await expect(page.getByRole('button', { name: /^Continue to Google/ })).toBeHidden()
      await expect(field).toBeHidden()
      await page.getByRole('button', { name: 'Show note' }).click()
      await expect(field).toHaveValue('The lock stuck twice.')
      await expect(field).not.toBeEditable()
    } finally {
      await setDirectGoogleAvailable(true)
    }
  })
}

for (const commit of [true, false]) {
  test(`a lost note removal receipt shows the verified result (committed ${commit})`, async ({
    page,
  }) => {
    await writeDraft(page)
    await page.getByRole('button', { name: 'Send note' }).click()
    await expect(page.getByText(noteSent)).toBeVisible()
    const posts = await loseReceipt(page, 'withdrawPrivateFeedbackFn', commit)
    await page.getByRole('button', { name: /^Your response/ }).click()
    const remove = page.getByRole('button', { name: /^Remove\b.*your note/ })
    await remove.click()
    const error = page.getByText('Your note could not be removed. Please try again.')
    if (commit) {
      await expect(
        page.getByText('Your note was removed. Your rating remains saved.'),
      ).toBeVisible()
      await expect(remove).toBeHidden()
      await expect(error).toBeHidden()
    } else {
      await expect(error).toBeVisible()
      await expect(remove).toBeEnabled()
    }
    await expect(page.getByText('Fair · sent')).toBeVisible()
    expect(await posts()).toBe(1)
  })
  test(`a lost first rating receipt is checked before a correction (committed ${commit})`, async ({
    page,
  }) => {
    const posts = await loseReceipt(page, 'submitGuestResponseFn', commit)
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await send.click()
    const error = page.getByText('Your rating could not be saved. Please try again.')
    if (commit) {
      await expect(page.getByText('Fair · sent')).toBeVisible()
      await page.getByRole('button', { name: 'Change', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Save new rating' })).toBeVisible()
      await expect(error).toBeHidden()
    } else {
      await expect(error).toBeVisible()
      await expect(send).toBeEnabled()
      await expect(page.getByRole('radio', { name: '2 stars, Fair' })).toBeChecked()
    }
    expect(await posts()).toBe(1)
  })
  test(`a lost correction receipt is checked before retry (committed ${commit})`, async ({
    page,
  }) => {
    const field = await writeDraft(page)
    const posts = await loseReceipt(page, 'correctGuestResponseFn', commit)
    await page.getByRole('button', { name: 'Change', exact: true }).click()
    await page.locator('label:has(input[aria-label="5 stars, Excellent"])').click()
    const save = page.getByRole('button', { name: 'Save new rating' })
    const check = page.waitForResponse((response) => response.url().includes(read), {
      timeout: 5000,
    })
    await save.click()
    await check
    if (commit) {
      await expect(page.getByText('Excellent · sent')).toBeVisible()
      await expect(save).toBeHidden()
      await page.getByRole('button', { name: 'Show note' }).click()
      await expect(field).not.toBeEditable()
    } else {
      await expect(page.getByText('Fair · sent')).toBeVisible()
      await expect(save).toBeEnabled()
      await expect(field).toBeEditable()
    }
    await expect(field).toHaveValue('The lock stuck twice.')
    expect(await posts()).toBe(1)
  })
  test(`a lost restart receipt is checked in both tabs (committed ${commit})`, async ({
    page,
    context,
  }) => {
    const field = await writeDraft(page)
    const other = await context.newPage()
    await other.goto(page.url())
    await expect(other.getByText('Fair · sent')).toBeVisible()
    const posts = await loseReceipt(page, 'startNewGuestResponseFn', commit)
    await page.getByRole('button', { name: /^Your response/ }).click()
    const restart = page.getByRole('button', { name: 'Start over on this device' })
    const check = page.waitForResponse((response) => response.url().includes(read), {
      timeout: 5000,
    })
    await restart.click()
    await check
    if (commit) {
      await expect(field).toHaveCount(0)
      await expect(other.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
      await page.locator('label:has(input[aria-label="5 stars, Excellent"])').click()
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(page.getByText('Excellent · sent')).toBeVisible()
    } else {
      await expect(restart).toBeEnabled()
      await expect(other.getByText('Fair · sent')).toBeVisible()
      await expect(field).toHaveValue('The lock stuck twice.')
    }
    expect(await posts()).toBe(1)
  })
}

async function removeResponse(other: Page) {
  const toggle = other.getByRole('button', { name: /^Your response/ })
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  await other.getByRole('button', { name: /^Remove…/ }).click()
  await other.getByRole('button', { name: 'Remove it' }).click()
  await expect(other.getByText('Your response was removed')).toBeVisible()
}

for (const change of [
  'withdrawal',
  'correction',
  'withdrawal while offline',
  'correction before the refusal',
] as const) {
  test(`a refused guest note refreshes a recent receipt after a ${change} in another tab`, async ({
    page,
    context,
  }) => {
    const field = await writeDraft(page)
    const other = await context.newPage()
    await other.goto(page.url())
    await expect(other.getByText('Fair · sent')).toBeVisible()
    const corrected = change.startsWith('correction')
    if (!corrected) await removeResponse(other)
    else {
      await other.getByRole('button', { name: 'Change', exact: true }).click()
      await other.locator('label:has(input[aria-label="5 stars, Excellent"])').click()
      await other.getByRole('button', { name: 'Save new rating' }).click()
      await expect(other.getByText('Your rating was updated.')).toBeVisible()
    }
    await expect(field).toHaveValue('The lock stuck twice.')
    const send = page.getByRole('button', { name: 'Send note' })
    let submissions = 0
    const held = Promise.withResolvers<Route>()
    await page.route(`**${submitNote}*`, async (route) => {
      submissions++
      if (change === 'correction before the refusal') return held.resolve(route)
      if (change !== 'withdrawal while offline') return route.continue()
      const response = await route.fetch()
      await context.setOffline(true)
      await route.fulfill({ response })
    })
    await send.click()
    if (change === 'correction before the refusal') {
      const request = await held.promise
      try {
        await returnToTab(page)
        await expect(page.getByText('Excellent · sent')).toBeVisible()
      } finally {
        await request.continue()
      }
    }
    if (change === 'withdrawal while offline') {
      try {
        await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
        await expect(send).toBeHidden()
      } finally {
        await context.setOffline(false)
      }
    }
    const message = corrected ? 'Excellent · sent' : 'Your response was removed'
    await expect(page.getByText(message)).toBeVisible()
    await expect(send).toBeHidden()
    await expect(field).toBeHidden()
    const reveal = page.getByRole('button', { name: 'Show note' })
    if (corrected) {
      await expect(page.getByRole('alert')).toHaveText(
        'Your rating changed. Your note was not sent.',
      )
      await reveal.click()
      await expect(field).toBeFocused()
      await expect(field).toHaveValue('The lock stuck twice.')
      await expect(field).not.toBeEditable()
      if (change === 'correction') {
        // A failed reconnect hides the form. Switching tabs while it is hidden
        // must retire the reveal even though the draft survives the retry.
        await page.route(
          `**${read}*`,
          (route) => route.fulfill({ json: { result: {} } }),
          { times: 2 },
        )
        await page.clock.setFixedTime(new Date(Date.now() + 6 * 60_000))
        await context.setOffline(true)
        await context.setOffline(false)
        await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
      }
      await setTabVisibility(page, 'hidden')
      await setTabVisibility(page, 'visible')
      // Returning to the tab performs the next read automatically.
      await expect(reveal).toBeVisible()
      await expect(field).toBeHidden()
      await reveal.click()
      await expect(field).toHaveValue('The lock stuck twice.')
      await page.getByRole('button', { name: 'Discard note' }).click()
      await expect(field).toBeHidden()
      await expect(page.getByRole('alert')).toBeHidden()
    }
    await expect(reveal).toBeHidden()
    expect(submissions).toBe(1)
  })
}

test('a pre-send retry cannot undo a verified note after a lost response', async ({
  page,
}) => {
  const field = await writeDraft(page)
  const sending = Promise.withResolvers<Route>()
  let posts = 0
  await page.route(`**${submitNote}*`, (route) => {
    posts++
    if (posts === 1) sending.resolve(route)
    else return route.continue()
  })
  await holdPortalRead(page, 2)
  await page.getByRole('button', { name: 'Send note' }).click()
  const send = await sending.promise
  await returnToTab(page)
  await expect(page.getByRole('alert')).toHaveText(/Something went wrong/)
  await returnToTab(page)
  await expect(page.locator('body')).toHaveAttribute('data-held', 'yes')
  expect((await send.fetch()).ok()).toBe(true)
  // Receiving the POST headers does not mean the page has processed the
  // missing receipt. Keep the older read held until verification starts.
  await Promise.all([
    page.waitForRequest((request) => request.url().includes(read)),
    send.fulfill({ json: { result: {} } }),
  ])
  await page.evaluate(() => window.dispatchEvent(new Event('release-read')))
  await expect(page.getByText(noteSent)).toBeVisible()
  await expect(field).toHaveCount(0)
  expect(posts).toBe(1)
})

for (const stage of ['first', 'later']) {
  test(`retry after a failed ${stage} receipt check respects a withdrawal in another tab`, async ({
    page,
    context,
  }) => {
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const receipt = page.getByText('Fair · sent')
    await expect(receipt).toBeVisible()
    const other = await context.newPage()
    await other.goto(page.url())
    await expect(other.getByText('Fair · sent')).toBeVisible()
    await page.route(`**${read}*`, (route) => route.fulfill({ json: { result: {} } }), {
      times: 2,
    })
    if (stage === 'first') await page.reload()
    else await returnToTab(page)
    const retry = page.getByRole('button', { name: 'Try again' })
    await expect(retry).toBeVisible()
    await expect(receipt).toBeHidden()
    await removeResponse(other)
    await retry.click()
    await expect(page.getByText('Your response was removed')).toBeVisible()
    await expect(receipt).toBeHidden()
  })
}

test('a guest keeps their draft when a gateway returns JSON without a note receipt', async ({
  page,
}) => {
  const field = await writeDraft(page)
  await page.evaluate((path) => {
    const fetchPage = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      if (!url.includes(path)) return fetchPage(input, init)
      return Response.json(
        { status: 'error', code: 502, message: 'Bad gateway' },
        { status: 502 },
      )
    }
  }, submitNote)
  let refreshed = false
  page.on('request', (request) => {
    if (request.url().includes(read)) refreshed = true
  })
  const send = page.getByRole('button', { name: 'Send note' })
  await send.click()
  await expect(page.getByRole('alert')).toHaveText(
    'Your note could not be sent. Please try again.',
  )
  expect(refreshed).toBe(true)
  await expect(field).toHaveValue('The lock stuck twice.')
  await expect(send).toBeEnabled()
})

for (const committed of [true, false]) {
  test(`an offline guest waits for receipt verification after a lost response (committed ${committed})`, async ({
    page,
    context,
  }) => {
    const field = await writeDraft(page)
    const send = page.getByRole('button', { name: 'Send note' })
    let submissions = 0
    const pending = Promise.withResolvers<Route>()
    await page.route(`**${submitNote}*`, (route) => {
      submissions++
      if (submissions === 1) pending.resolve(route)
      else return route.continue()
    })
    await send.click()
    const route = await pending.promise
    if (committed) expect((await route.fetch()).ok()).toBe(true)
    await context.setOffline(true)
    try {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{' })
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
      await expect(field).toBeHidden()
      await expect(send).toBeHidden()
    } finally {
      await context.setOffline(false)
    }
    if (committed) {
      await expect(page.getByText(noteSent)).toBeVisible()
      await expect(field).toBeHidden()
    } else {
      await expect(field).toHaveValue('The lock stuck twice.')
      await expect(send).toBeEnabled()
    }
    expect(submissions).toBe(1)
  })
}

test('going offline during the first receipt check hides the receipt until reconnect', async ({
  page,
  context,
}) => {
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const receipt = page.getByText('Fair · sent')
  await expect(receipt).toBeVisible()
  const first = Promise.withResolvers<Route>()
  await page.route(`**${read}*`, (route) => first.resolve(route), { times: 1 })
  await page.reload()
  const route = await first.promise
  await expect(page.getByText('Loading…', { exact: true })).toBeVisible()
  await context.setOffline(true)
  try {
    await route.fulfill({ json: { result: {} } })
    await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled()
    await expect(receipt).toBeHidden()
  } finally {
    await context.setOffline(false)
  }
  await expect(receipt).toBeVisible()
})
