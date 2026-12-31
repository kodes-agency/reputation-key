import type { Page, Route } from '@playwright/test'
import { test, expect } from '../helpers/error-detection'
import { expectPhoneLayout } from '../helpers/phone-layout'
import { waitForHydration } from '../helpers/interaction'
import { setTabVisibility } from '../helpers/ai-v3-fixtures'
import { signIn } from '../helpers/auth'
import { requireE2eSeedState } from '../helpers/seed-state'
import { attachRequestLog } from '../helpers/request-log'
import {
  callServerFn,
  callServerFnExpectError,
  callServerFnGet,
  serverFnUrl,
} from '../helpers/server-fn'
import { dbQuery, e2eRunId } from '../helpers/fixture-db'
import { getFeedbackHandlingOutcomes } from '../helpers/fixture-inbox-seeds'
import {
  refreshPortalDestinationApproval,
  resetGuestRateLimits,
} from '../helpers/fixture-reset'
import { waitFor } from '../helpers/wait-for'
import { waitForQueuesIdle } from '../helpers/fixture-queues'
import { settleGuestConsent } from '../helpers/guest-consent'
import { expectPortalUnavailable } from '../helpers/guest-unavailable'

const seed = requireE2eSeedState()
const guestMutationServerFile = 'src/contexts/guest/server/public.ts'
const guestQueryServerFile = 'src/contexts/guest/server/guest-scans.ts'
/** The English pack's word for each star: a choice is named "2 stars, Fair". */
const RATING_WORDS = ['Poor', 'Fair', 'Good', 'Very good', 'Excellent'] as const

const ratingName = (stars: number): string =>
  `${stars} ${stars === 1 ? 'star' : 'stars'}, ${RATING_WORDS[stars - 1]}`

/**
 * Pick a star the way a guest does — by clicking the label.
 *
 * The radio itself is `sr-only`, so it is a 1x1 clipped target that
 * `check()` cannot reliably hit; the visible control is the surrounding
 * `<label>`. Clicking the label is also the more faithful interaction.
 */
const selectRating = async (page: Page, stars: number): Promise<void> => {
  const name = ratingName(stars)
  await page.locator(`label:has(input[aria-label="${name}"])`).click()
  await expect(page.getByRole('radio', { name })).toBeChecked()
}

/** The Linktree tile the seed publishes for P1: a link from arrival, in every state. */
const seededTile = (page: Page) =>
  page.getByRole('link', { name: 'Visit example review destination' })

/** The receipt that opens the after-rating page: "Fair · sent". */
const receipt = (page: Page, stars: number) =>
  page.getByText(`${RATING_WORDS[stars - 1]} · sent`)

/** Open "Your response", the guest's own controls, which the page keeps collapsed. */
const openYourResponse = async (page: Page): Promise<void> => {
  const toggle = page.getByRole('button', { name: /^Your response/ })
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
}

test.describe('Critical: public Portal basics', () => {
  // Each journey is a different guest arriving fresh. See resetGuestRateLimits.
  test.beforeEach(async () => {
    await resetGuestRateLimits()
    await refreshPortalDestinationApproval()
  })

  // The Immersive Hub (schema v3, ADR 0044 as amended): the rating card is first
  // and dominant, and the Linktree is visible from arrival. A guest who has not
  // rated sees the Portal's content, the rating and the tiles at once; the
  // Google card is the one thing that waits for a rating.
  test('published P1 token renders the Immersive Hub with its Linktree from arrival', async ({
    page,
    context,
  }) => {
    const log = attachRequestLog(page)
    await page.goto(`/p/${seed.portalToken}`)

    await expect(page.getByRole('heading', { name: 'E2E Guest Portal P1' })).toBeVisible()
    await expect(page.getByRole('radio', { name: ratingName(1) })).toBeVisible()
    await expect(page.getByRole('radio', { name: ratingName(5) })).toBeVisible()
    await expect(seededTile(page)).toBeVisible()
    await expectPhoneLayout(page)
    // The seeded portal is a v3 publication, so it wears the self-hosted guest
    // fonts and contacts no font CDN at all. The seed no longer publishes an
    // earlier design, so the legacy guest surface has no browser spec: its fonts
    // are pinned in public-portal.contracts.test.ts ('declares the app fonts for a
    // portal on the legacy guest surface') and its layout by the resolver's
    // legacy tests.
    log.assertNoFontCdnRequests()
    expect(log.requests.some((request) => request.url.includes('/fonts/guest/'))).toBe(
      true,
    )
    const sessionCookies = (await context.cookies()).filter(
      (cookie) => cookie.name === 'rk_guest_session',
    )
    // Three scopes, not two: the guest session is issued for the page (/p/),
    // the server functions it calls (/_serverFn/), and the click-through
    // endpoint (/api/public/p/). The third was added with the public-portal
    // observation hardening and is asserted positionally in
    // guest-session.test.ts; this stays an exact set so a fourth scope — a
    // wider one — cannot appear unnoticed.
    expect(sessionCookies.map((cookie) => cookie.path).sort()).toEqual([
      '/_serverFn/',
      '/api/public/p/',
      '/p/',
    ])
    expect(sessionCookies.every((cookie) => cookie.httpOnly)).toBe(true)
    expect(sessionCookies.every((cookie) => cookie.sameSite === 'Lax')).toBe(true)
    // `Secure` follows NODE_ENV=production (composition.ts) and the stack runs
    // the production build under NODE_ENV=test; guest-session.test.ts covers it.

    // Not yet: Google waits for a rating, and says the same after every one.
    await expect(page.getByRole('button', { name: /^Continue to Google/ })).toHaveCount(0)

    await settleGuestConsent(page, 'immersive')
    await selectRating(page, 5)
    await page.getByRole('button', { name: 'Send', exact: true }).click()

    await expect(receipt(page, 5)).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'Share your experience on Google' }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: /^Continue to Google/ })).toBeVisible()
    // The tiles stay where they were; the rating did not move them.
    await expect(seededTile(page)).toBeVisible()

    await page.reload()
    await expect(page.getByRole('heading', { name: 'E2E Guest Portal P1' })).toBeVisible()
    await expect(receipt(page, 5)).toBeVisible()
    expect(log.requests.some((request) => request.url.includes(seed.portalToken))).toBe(
      true,
    )
  })

  test('a Linktree tap counts before a rating and stays once per session after it', async ({
    page,
  }) => {
    const countTaps = async () =>
      Number(
        (
          await dbQuery<{ n: string }>(
            `SELECT count(*)::text AS n FROM metric_readings
       WHERE portal_id = $1 AND portal_link_id = $2 AND metric_key = 'portal.review_link_click'`,
            [seed.portalId, seed.portalLinkId],
          )
        )[0]?.n ?? '0',
      )
    const countFacts = async () =>
      Number(
        (
          await dbQuery<{ n: string }>(
            `SELECT count(*)::text AS n FROM outbox_events
       WHERE event_type = 'guest.review_link.clicked' AND payload->>'portalId' = $1 AND payload->>'linkId' = $2`,
            [seed.portalId, seed.portalLinkId],
          )
        )[0]?.n ?? '0',
      )
    const beforeReadings = await countTaps()
    const beforeFacts = await countFacts()
    const clickPath = `/api/public/p/${encodeURIComponent(seed.portalToken)}/click/${seed.portalLinkId}`
    // Keep the native document navigation local: the click route's destination
    // validation has its own tests. `holdNavigation` keeps the page alive until the
    // action has answered, for the one tap whose answer the test must see.
    let holdNavigation: Promise<unknown> = Promise.resolve()
    await page.route(`**${clickPath}`, async (route) => {
      await holdNavigation
      await route.fulfill({ contentType: 'text/html', body: '<h1>Destination</h1>' })
    })
    const onTileUrl = new RegExp(`${seed.portalLinkId}$`, 'u')

    // Before a rating, with the page leaving at once: the count still lands.
    await page.goto(`/p/${seed.portalToken}`)
    await waitForHydration(page)
    await seededTile(page).click()
    await expect(page).toHaveURL(onTileUrl)
    await expect.poll(countTaps, { timeout: 20_000 }).toBe(beforeReadings + 1)
    expect(await countFacts()).toBe(beforeFacts + 1)

    await page.goBack()
    await waitForHydration(page)
    await selectRating(page, 5)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(receipt(page, 5)).toBeVisible()

    // After it, the same session and link: the action answers and nothing more counts.
    const counted = page.waitForResponse(
      (response) =>
        response.url().includes('/_serverFn/') &&
        response.request().method() === 'POST' &&
        (response.request().postData() ?? '').includes(seed.portalLinkId),
    )
    holdNavigation = counted
    await seededTile(page).click()
    expect((await counted).ok()).toBe(true)
    await expect(page).toHaveURL(onTileUrl)
    expect(await countFacts()).toBe(beforeFacts + 1)
    expect(await countTaps()).toBe(beforeReadings + 1)
  })

  test('returning to an expired guest session retires its receipt and accepts a new rating', async ({
    page,
  }) => {
    await page.goto(`/p/${seed.portalToken}`)
    await settleGuestConsent(page, 'immersive')
    await waitForHydration(page)
    const refocus = async (afterMinutes: number) => {
      await setTabVisibility(page, 'hidden')
      await page.clock.setFixedTime(new Date(Date.now() + afterMinutes * 60_000))
      const read = page.waitForResponse((response) =>
        response.url().includes(serverFnUrl(guestQueryServerFile, 'getPublicPortal')),
      )
      await setTabVisibility(page, 'visible')
      expect((await read).ok()).toBe(true)
    }
    await selectRating(page, 2)
    await refocus(6)
    await expect(page.getByRole('radio', { name: ratingName(2) })).toBeChecked()
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await send.click()
    await expect(receipt(page, 2)).toBeVisible()
    await page.context().clearCookies({ name: 'rk_guest_session' })
    await refocus(12)
    await expect(receipt(page, 2)).toHaveCount(0)
    await selectRating(page, 4)
    await send.click()
    await expect(receipt(page, 4)).toBeVisible()
  })

  for (const tab of ['same', 'second'] as const) {
    test(`a late portal read in the ${tab} tab cannot restore the last guest after starting over`, async ({
      page,
      request,
      context,
    }) => {
      await page.goto(`/p/${seed.portalToken}`)
      await settleGuestConsent(page, 'immersive')
      await waitForHydration(page)
      const reader = tab === 'same' ? page : await context.newPage()
      const rate = async (stars: number) => {
        await selectRating(page, stars)
        await page.getByRole('button', { name: 'Send', exact: true }).click()
        await expect(receipt(page, stars)).toBeVisible()
      }
      const restart = async () => {
        await openYourResponse(page)
        await page.getByRole('button', { name: 'Start over on this device' }).click()
        await expect(page.getByText(/Ready for the next guest/)).toBeVisible()
      }
      await rate(5)
      if (reader !== page) {
        await reader.goto(page.url())
        await waitForHydration(reader)
        await expect(receipt(reader, 5)).toBeVisible()
      }
      await restart()
      await expect(receipt(reader, 5)).toHaveCount(0)
      await rate(4)

      // Keep the response (including Set-Cookie) out of the browser until the
      // next guest has a new session.
      const read = serverFnUrl(guestQueryServerFile, 'getPublicPortal')
      const held = Promise.withResolvers<Route>()
      await reader.route(`**${read}*`, (route) => held.resolve(route), { times: 1 })
      await setTabVisibility(reader, 'hidden')
      await reader.clock.setFixedTime(new Date(Date.now() + 6 * 60_000))
      await setTabVisibility(reader, 'visible')
      const route = await held.promise
      const response = await request.fetch(route.request(), {
        headers: {
          ...(await route.request().allHeaders()),
          origin: new URL(page.url()).origin,
        },
      })
      expect(response.status()).toBe(200)
      await restart()
      await route.fulfill({ response })
      await rate(3)
      await page.reload()
      await expect(receipt(page, 3)).toBeVisible()
      await expect(receipt(reader, 4)).toHaveCount(0)
    })
  }

  for (const pending of ['private note', 'language document', 'receipt check'] as const) {
    test(`starting over retires a delayed ${pending} in another tab`, async ({
      context,
      page,
      request,
    }) => {
      await page.goto(`/p/${seed.portalToken}`)
      await settleGuestConsent(page, 'immersive')
      await selectRating(page, 2)
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(receipt(page, 2)).toBeVisible()

      const other = await context.newPage()
      const held = Promise.withResolvers<Route>()
      const read = serverFnUrl(guestQueryServerFile, 'getPublicPortal')
      const note = serverFnUrl(guestMutationServerFile, 'submitPrivateFeedbackFn')
      const language = `${page.url()}?locale=en`
      const writing = pending === 'private note'
      await other.route(
        pending === 'language document' ? language : `**${writing ? note : read}*`,
        (route) => held.resolve(route),
        {
          times: 1,
        },
      )
      if (writing) {
        await other.goto(page.url())
        await waitForHydration(other)
        await other.getByRole('button', { name: 'Report the issue' }).click()
        await other
          .getByRole('textbox', { name: 'Your note (optional)' })
          .fill('Late note.')
        await other.getByRole('button', { name: 'Send note' }).click()
      }
      const navigation = writing ? undefined : other.goto(language)
      const route = await held.promise
      const response = await request.fetch(route.request(), {
        headers: {
          ...(await route.request().allHeaders()),
          origin: new URL(page.url()).origin,
        },
      })
      expect(response.status()).toBe(200)
      await openYourResponse(page)
      await page.getByRole('button', { name: 'Start over on this device' }).click()
      await expect(page.getByText(/Ready for the next guest/)).toBeVisible()
      await route.fulfill({ response })
      await navigation
      await waitForHydration(other)
      await page.reload()
      await expect(receipt(page, 2)).toHaveCount(0)
      await expect(receipt(other, 2)).toHaveCount(0)
      await expect(other.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
    })
  }

  test('a second tab receives the next guest’s receipt after a late restart check', async ({
    context,
    page,
  }) => {
    await page.goto(`/p/${seed.portalToken}`)
    await settleGuestConsent(page, 'immersive')
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await selectRating(page, 5)
    await send.click()
    await expect(receipt(page, 5)).toBeVisible()
    const other = await context.newPage()
    await other.goto(page.url())
    await expect(receipt(other, 5)).toBeVisible()
    const read = serverFnUrl(guestQueryServerFile, 'getPublicPortal')
    const held = Promise.withResolvers<Route>()
    await other.route(`**${read}*`, (route) => held.resolve(route), { times: 1 })
    await openYourResponse(page)
    await page.getByRole('button', { name: 'Start over on this device' }).click()
    await selectRating(page, 3)
    await send.click()
    await expect(receipt(page, 3)).toBeVisible()
    await (await held.promise).continue()
    await expect(receipt(other, 3)).toBeVisible()
  })

  for (const visit of ['current', 'reloaded']) {
    test(`a failed receipt refresh hides the ${visit} note draft and retry recovers it`, async ({
      page,
    }) => {
      await page.goto(`/p/${seed.portalToken}`)
      await settleGuestConsent(page, 'immersive')
      await selectRating(page, 2)
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(receipt(page, 2)).toBeVisible()
      if (visit === 'reloaded') await page.reload()
      await page.getByRole('button', { name: 'Report the issue' }).click()
      const note = page.getByRole('textbox', { name: 'Your note (optional)' })
      await note.fill('Unsent words.')

      // Both attempts return an incomplete response. The next one reaches the server.
      const read = serverFnUrl(guestQueryServerFile, 'getPublicPortal')
      await page.route(`**${read}*`, (route) => route.fulfill({ json: { result: {} } }), {
        times: 2,
      })
      await setTabVisibility(page, 'hidden')
      await page.clock.setFixedTime(new Date(Date.now() + 6 * 60_000))
      await setTabVisibility(page, 'visible')
      await expect(page.getByRole('alert')).toHaveText(/Something went wrong/)
      await expect(
        page.getByRole('heading', { name: 'E2E Guest Portal P1' }),
      ).toBeVisible()
      await expect(note).toBeHidden()
      await page.getByRole('button', { name: 'Try again' }).click()
      await expect(note).toHaveValue('Unsent words.')
    })
  }

  test('rating, private note, one correction, and withdrawal survive reload', async ({
    page,
  }) => {
    await page.goto(`/p/${seed.portalToken}`)
    await settleGuestConsent(page, 'immersive')

    const expectedDestination = `/api/public/p/${encodeURIComponent(seed.portalToken)}/click/${seed.portalLinkId}`

    await selectRating(page, 2)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(receipt(page, 2)).toBeVisible()
    // The tile was a plain link before the rating and stays one: a tap on it
    // goes through the navigation-only click route, which keeps the guest's
    // referrer off the target. The bound POST counts the tap in the background.
    await expect(seededTile(page)).toHaveAttribute('href', expectedDestination)

    // A rating at or below the threshold is offered a private note.
    await page.getByRole('button', { name: 'Report the issue' }).click()
    await page
      .getByRole('textbox', { name: 'Your note (optional)' })
      .fill('Initial private guest note.')
    await page.getByRole('button', { name: 'Send note' }).click()
    await expect(
      page.getByText('Your note was sent to E2E Guest Portal P1.'),
    ).toBeVisible()

    // The rating survives a full document load; the note text deliberately
    // does NOT come back, because the page promises it is not shown again on
    // this device. Asserting both directions keeps that promise honest.
    await page.reload()
    await expect(receipt(page, 2)).toBeVisible()
    await expect(page.getByText('Initial private guest note.')).toHaveCount(0)
    await expect(seededTile(page)).toHaveAttribute('href', expectedDestination)

    // The receipt's Change opens "Your response" on the rating form.
    await page.getByRole('button', { name: 'Change', exact: true }).click()
    await selectRating(page, 5)
    await page.getByRole('button', { name: 'Save new rating' }).click()
    await expect(page.getByText('Your rating was updated.')).toBeVisible()
    await expect(receipt(page, 5)).toBeVisible()

    await page.reload()
    await expect(receipt(page, 5)).toBeVisible()

    // Removing everything asks first: the note makes it the "rating and note" row.
    await openYourResponse(page)
    await page.getByRole('button', { name: /^Remove….*rating and note/ }).click()
    await page.getByRole('button', { name: 'Remove both' }).click()
    await expect(page.getByText('Your response was removed')).toBeVisible()
    await page.reload()
    await expect(page.getByText('Your response was removed')).toBeVisible()
    await expect(page.getByText('· sent')).toHaveCount(0)

    // A removed response is not a dead end: its session cannot rate again, so
    // the notice offers "Start over", which issues a fresh session. The fresh
    // page does not claim the removed response remains saved, and a reload
    // keeps the fresh session.
    await page.getByRole('button', { name: 'Start over on this device' }).click()
    await expect(page.getByText('Ready for the next guest.')).toBeVisible()
    await expect(page.getByText('remains saved')).toHaveCount(0)
    await expect(
      page.getByRole('heading', { name: 'How was your experience?' }),
    ).toBeVisible()
    await page.reload()
    await expect(
      page.getByRole('heading', { name: 'How was your experience?' }),
    ).toBeVisible()
    await expect(page.getByText('Your response was removed')).toHaveCount(0)
  })

  test('private feedback reaches the manager Inbox and can be marked handled', async ({
    page,
  }) => {
    const feedbackBody = `Joined guest feedback ${e2eRunId}: the room heater needs attention.`
    const existingResponseIds = new Set(
      (
        await dbQuery<{ response_id: string }>(
          `SELECT response_id::text AS response_id
           FROM guest_response_private_feedback
           WHERE portal_id = $1::uuid AND body = $2`,
          [seed.portalId, feedbackBody],
        )
      ).map((row) => row.response_id),
    )

    await page.goto(`/p/${seed.portalToken}`)
    await settleGuestConsent(page, 'immersive')
    await selectRating(page, 2)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(receipt(page, 2)).toBeVisible()
    await page.getByRole('button', { name: 'Report the issue' }).click()
    await page.getByRole('textbox', { name: 'Your note (optional)' }).fill(feedbackBody)
    await page.getByRole('button', { name: 'Send note' }).click()
    await expect(
      page.getByText('Your note was sent to E2E Guest Portal P1.'),
    ).toBeVisible()

    const responseId = await waitFor(
      async () => {
        const rows = await dbQuery<{ response_id: string }>(
          `SELECT response_id::text AS response_id
           FROM guest_response_private_feedback
           WHERE portal_id = $1::uuid AND body = $2
           ORDER BY submitted_at DESC`,
          [seed.portalId, feedbackBody],
        )
        return rows.find((row) => !existingResponseIds.has(row.response_id))?.response_id
      },
      { timeoutMs: 10_000, description: 'new private feedback response persisted' },
    )
    const inboxItem = await waitFor(
      async () => {
        const rows = await dbQuery<{ id: string }>(
          `SELECT id::text AS id
           FROM inbox_items
           WHERE organization_id = $1 AND property_id = $2
             AND source_type = 'feedback' AND source_id = $3::uuid`,
          [seed.organizationId, seed.p1PropertyId, responseId],
        )
        return rows[0] ?? null
      },
      {
        description: 'manager Inbox item for submitted private feedback',
        diagnose: () =>
          dbQuery(
            `SELECT event_type, published_at, payload
             FROM outbox_events
             WHERE organization_id = $1 AND payload::text LIKE $2
             ORDER BY created_at DESC`,
            [seed.organizationId, `%${responseId}%`],
          ),
      },
    )

    await signIn(page)
    await page.goto(`/inbox?itemId=${inboxItem.id}`)
    // The pane has no `Feedback handling` heading any more (PR 5 deleted the
    // section it titled); the load gate is the control this journey uses.
    await expect(page.getByRole('button', { name: 'Mark as handled' })).toBeVisible({
      timeout: 15_000,
    })
    await page.getByRole('button', { name: 'Mark as handled' }).click()
    const markDialog = page.getByRole('dialog')
    await expect(markDialog.getByText('Mark feedback as handled')).toBeVisible()
    await markDialog.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Follow-up completed' }).click()
    await markDialog
      .getByPlaceholder('Add context that will help other managers')
      .fill('Called the guest and arranged a heater inspection.')
    await markDialog.getByRole('button', { name: 'Mark as handled' }).click()
    const outcomes = await waitFor(
      async () => {
        const rows = await getFeedbackHandlingOutcomes(inboxItem.id)
        return rows.length === 1 ? rows : null
      },
      { timeoutMs: 10_000, description: 'handling outcome recorded' },
    )
    expect(outcomes).toHaveLength(1)
    expect(outcomes[0]).toMatchObject({
      outcome: 'follow_up_completed',
      outcome_revision: 1,
    })
  })

  // Media is gone from the guest gateway -- issueGuestMediaFn and
  // confirmGuestMediaFn no longer exist, and the response carries a rating and
  // an optional private note only. What remains worth pinning is that a
  // replayed submit creates ONE response, and that withdrawal removes its
  // content rather than only hiding it.
  test('guest replay is idempotent and withdrawal removes the content', async ({
    page,
  }) => {
    await page.goto(`/p/${seed.portalToken}`)
    const loaded = await callServerFnGet<{
      guestSession: { csrfNonce: string }
      response: null
    }>(page, {
      file: guestQueryServerFile,
      exportName: 'getPublicPortal',
      data: { token: seed.portalToken },
    })
    const payload = {
      token: seed.portalToken,
      csrfNonce: loaded.guestSession.csrfNonce,
      rating: 4,
      text: null,
      responseConsent: true,
      textConsent: false,
      mediaConsent: true,
    }
    // A DELTA, not an absolute count: this Portal is shared with the other
    // journeys in this file and with earlier runs, so "one row exists" would
    // only ever have been true on a pristine database.
    const countResponses = async (): Promise<number> =>
      Number(
        (
          await dbQuery<{ n: string }>(
            `SELECT count(*)::text AS n FROM guest_responses
             WHERE portal_id = $1 AND deleted_at IS NULL`,
            [seed.portalId],
          )
        )[0]?.n ?? '0',
      )
    const before = await countResponses()

    const first = await callServerFn<{ status: string; submittedAt: string }>(page, {
      file: guestMutationServerFile,
      exportName: 'submitGuestResponseFn',
      data: payload,
    })
    const replay = await callServerFn<{ status: string; submittedAt: string }>(page, {
      file: guestMutationServerFile,
      exportName: 'submitGuestResponseFn',
      data: payload,
    })
    expect(replay).toEqual(first)

    const persisted = await callServerFnGet<{
      response: { status: string; rating: number; submittedAt: string }
    }>(page, {
      file: guestQueryServerFile,
      exportName: 'getPublicPortal',
      data: { token: seed.portalToken },
    })
    // The public view deliberately carries no response id, so identity is
    // asserted where it actually matters: one row, not two.
    expect(persisted.response).toMatchObject({
      status: 'submitted',
      rating: 4,
      submittedAt: first.submittedAt,
    })
    expect(await countResponses()).toBe(before + 1)

    await callServerFn(page, {
      file: guestMutationServerFile,
      exportName: 'withdrawGuestResponseFn',
      data: {
        token: seed.portalToken,
        csrfNonce: loaded.guestSession.csrfNonce,
      },
    })
    const withdrawn = await callServerFnGet<{
      response: { status: string; rating: null }
    }>(page, {
      file: guestQueryServerFile,
      exportName: 'getPublicPortal',
      data: { token: seed.portalToken },
    })
    // Withdrawal must ERASE, not hide: a status flip with the rating still
    // readable would satisfy the UI and break the promise made to the guest.
    expect(withdrawn.response).toMatchObject({ status: 'deleted', rating: null })

    await page.reload()
    await expect(page.getByText('Your response was removed')).toBeVisible()
  })

  // Guest media is gone from the gateway, so the oversize case is now the
  // surviving unbounded input: private feedback. The cross-property case is
  // unchanged and is the security-relevant half -- a session signed for P1
  // must buy nothing at P2, even with a valid CSRF nonce.
  test('oversize and cross-property guest mutations are inert', async ({ page }) => {
    await page.goto(`/p/${seed.portalToken}`)
    const loaded = await callServerFnGet<{ guestSession: { csrfNonce: string } }>(page, {
      file: guestQueryServerFile,
      exportName: 'getPublicPortal',
      data: { token: seed.portalToken },
    })

    // A rating first: private feedback is only offered on a rated response, so
    // without one the oversize case would be rejected for the wrong reason.
    await callServerFn(page, {
      file: guestMutationServerFile,
      exportName: 'submitGuestResponseFn',
      data: {
        token: seed.portalToken,
        csrfNonce: loaded.guestSession.csrfNonce,
        rating: 2,
        text: null,
        responseConsent: true,
        textConsent: false,
        mediaConsent: false,
      },
    })

    const oversize = await callServerFnExpectError(page, {
      file: guestMutationServerFile,
      exportName: 'submitPrivateFeedbackFn',
      data: {
        token: seed.portalToken,
        csrfNonce: loaded.guestSession.csrfNonce,
        // One past MAX_PRIVATE_FEEDBACK_LENGTH: the client caps the textarea at
        // 2000, so only a direct call can prove the server does too.
        text: 'x'.repeat(2001),
      },
    })
    expect(oversize.message ?? '').toMatch(/error|invalid|long|large/i)

    const crossProperty = await callServerFnExpectError(page, {
      file: guestMutationServerFile,
      exportName: 'submitGuestResponseFn',
      data: {
        token: seed.p2PortalToken,
        csrfNonce: loaded.guestSession.csrfNonce,
        rating: 5,
        responseConsent: true,
      },
    })
    expect(crossProperty.status).toBe(404)
    expect(crossProperty.code).toBe('unavailable')

    // Neither refusal may leave a mark: the guest still sees their own rated
    // response, with no private feedback attached.
    await page.reload()
    await expect(receipt(page, 2)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Report the issue' })).toBeVisible()
  })

  // The portal.scan metric had NO producer: recordScanFn was exported and
  // catalogued but never called, so the analytics tab showed Scans 0 on a
  // portal with real traffic. `GuestAnalyticsNotice` is now that producer — it
  // records the visit from a mount effect, once per browser session.
  //
  // Recording is NOT gated on acknowledging the notice. It was, under the
  // Accept/Reject `CookieConsentBanner`; "fix(guest): harden public portal
  // observations" replaced that with an informational notice, so what this
  // asserts is the dedupe, which is the half that can regress silently.
  test('the scan metric has a producer and one session counts once', async ({
    page,
    context,
  }) => {
    const countScans = async () =>
      Number(
        (
          await dbQuery<{ n: string }>(
            `SELECT count(*)::text AS n FROM metric_readings
             WHERE portal_id = $1 AND metric_key = 'portal.scan'`,
            [seed.portalId],
          )
        )[0]?.n ?? '0',
      )

    // Scans reach `metric_readings` through the outbox, so a reading from an
    // earlier test in this file can land after this one has started. A count
    // only means something once every scan fact is relayed and the workers have
    // nothing left to project.
    const settledScanCount = async () => {
      await waitFor(
        async () => {
          const rows = await dbQuery<{ n: string }>(
            `SELECT count(*)::text AS n FROM outbox_events
             WHERE event_type = 'guest.scan.recorded' AND organization_id = $1
               AND published_at IS NULL`,
            [seed.organizationId],
          )
          return Number(rows[0]?.n ?? '0') === 0
        },
        { timeoutMs: 20_000, description: 'portal scan facts relayed' },
      )
      await waitForQueuesIdle(20_000)
      return countScans()
    }
    const before = await settledScanCount()
    await context.clearCookies()

    // One visit records exactly one, and a reload does not add another: the
    // guard is storage-backed plus a use-case dedupe on the signed session, so
    // it survives a full document load rather than only a re-render.
    await page.goto(`/p/${seed.portalToken}`)
    await settleGuestConsent(page, 'immersive')
    await expect(page.getByRole('radio', { name: ratingName(1) })).toBeVisible()
    // Main run 33685556953 exhausted 10s (expected 8, received 7), then passed
    // on retry: the durable path includes the relay tick plus cold BullMQ startup.
    await expect.poll(countScans, { timeout: 20_000 }).toBe(before + 1)

    await page.reload()
    await expect(page.getByRole('radio', { name: ratingName(1) })).toBeVisible()
    expect(await settledScanCount()).toBe(before + 1)

    // A DIFFERENT guest counts again, which is what proves the dedupe is
    // scoped to the session rather than to the portal. The reset has to be a
    // whole device and not just its cookies: both the acknowledgement and the
    // visit marker live in browser storage, so clearing cookies alone leaves a
    // guest the notice never shows again and the visit never re-records for.
    await page.evaluate(() => {
      localStorage.clear()
      sessionStorage.clear()
    })
    await context.clearCookies()
    await page.goto(`/p/${seed.portalToken}`)
    await settleGuestConsent(page, 'immersive')
    await expect.poll(countScans, { timeout: 10_000 }).toBe(before + 2)
  })

  test('P2 and P3 tokens are externally indistinguishable', async ({ page }) => {
    for (const token of [seed.p2PortalToken, seed.p3PortalToken]) {
      await page.goto(`/p/${token}`)
      await expectPortalUnavailable(page)
      await expect(page.getByText(/E2E Guest Portal P[23]/)).toHaveCount(0)
    }
  })
})
