// Stage a deploy in one tab. Its document names an older release until the
// next load. After deployment every old read gets the recorded refusal.
// Server-side release checks have their own tests.
//
// Returning to a safe tab loads current code before an error appears. Try
// again loads a fresh page. Neither path may lose a draft or a pending
// result. An untagged Guest voice tab must hide private data, stop checking
// and explain how to reload on both return and timer refusals.

import type { Page, Route } from '@playwright/test'
import { serverFnUrl } from '../helpers/server-fn'
import { test, expect } from '../helpers/error-detection'
import { signIn } from '../helpers/auth'
import { waitForHydration } from '../helpers/interaction'
import { requireE2eSeedState } from '../helpers/seed-state'
import {
  comeBack,
  OLD_RELEASE_TAG,
  openOnOlderRelease,
  REFUSAL,
  RELEASE_HEADER,
} from '../helpers/stale-tab'
import {
  seedImportInProgress,
  setUpV3Fixture,
  type V3Fixture,
} from '../helpers/ai-v3-fixtures'
import { dbQuery, e2eRunId } from '../helpers/fixture-db'
import {
  cleanupE2ePrivateFeedback,
  seedPrivateFeedbackInboxItem,
} from '../helpers/fixture-inbox-seeds'
import { cleanupE2eData } from '../helpers/fixture-cleanup'
import { settleGuestConsent } from '../helpers/guest-consent'
import { resetGuestRateLimits } from '../helpers/fixture-reset'

const seed = requireE2eSeedState()

const PORTAL_PAGE = `/properties/${seed.propertyId}/portals/${seed.portalId}`
const PROFILE_PAGE = '/settings/profile?edit=details'
const PREVIEW_FAILURE = 'The preview couldn’t be loaded.'
/** Any "couldn't be loaded" answer Guest voice might draw for a refused read. */
const READ_FAILURE = /(couldn.t|could not|can.t|cannot) (be )?(load|read)/iu
const GUEST_VOICE_PREFIX = 'e2e-gvst-'
const BASE_ORIGIN = process.env.E2E_BASE_URL ?? 'http://localhost:3000'

// The outgoing document can still report network idle when a request starts.
const nextPageLoad = (page: Page) => page.waitForEvent('domcontentloaded')

test.describe('a tab left open across a deploy', () => {
  const actions = 'src/contexts/guest/server/public.ts'
  const submit = serverFnUrl(actions, 'submitPrivateFeedbackFn')
  const rating = serverFnUrl(actions, 'submitGuestResponseFn')
  async function openGuestNote(page: Page) {
    await resetGuestRateLimits()
    const tab = await openOnOlderRelease(page, `/p/${seed.portalToken}`)
    await settleGuestConsent(page, 'immersive')
    await page.locator('label:has(input[aria-label="2 stars, Fair"])').click()
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const receipt = page.getByText('Fair · sent')
    await expect(receipt).toBeVisible()
    await page.getByRole('button', { name: 'Report the issue' }).click()
    const note = page.getByRole('textbox', { name: 'Your note (optional)' })
    await note.fill('The lock stuck twice.')
    return { tab, note, receipt }
  }

  type GuestSend = 'refused' | 'dropped' | 'rate limited'
  async function holdGuestSubmit(page: Page, outcome: GuestSend = 'refused') {
    await page.addInitScript(
      ({ path, outcome }) => {
        const fetchPage = window.fetch.bind(window)
        let sends = 0
        window.fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input)
          if (!url.includes(path)) return fetchPage(input, init)
          document.body.dataset.noteRequests = String(++sends)
          await new Promise<void>((resolve) =>
            window.addEventListener('release-send', () => resolve(), { once: true }),
          )
          if (outcome === 'dropped')
            return new Response('{', { headers: { 'Content-Type': 'application/json' } })
          if (outcome === 'rate limited')
            throw Object.assign(new Error('Too many requests'), {
              _tag: 'GuestResponseError',
              code: 'rate_limited',
              status: 429,
            })
          return new Response('Unknown server function', {
            status: 404,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          })
        }
      },
      { path: submit, outcome },
    )
  }

  async function startOver(page: Page) {
    await page.getByRole('button', { name: /^Your response/ }).click()
    await page.getByRole('button', { name: 'Start over on this device' }).click()
    await expect(page.getByText(/Ready for the next guest/)).toBeVisible()
  }

  const read = serverFnUrl('src/contexts/guest/server/guest-scans.ts', 'getPublicPortal')

  function countRatings(page: Page) {
    let count = 0
    page.on('request', (request) => {
      if (request.url().includes(rating)) count++
    })
    return () => count
  }

  async function rateExcellent(page: Page) {
    await page.locator('label:has(input[aria-label="5 stars, Excellent"])').click()
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(page.getByText('Excellent · sent')).toBeVisible()
  }

  async function holdNextReceipt(page: Page, other: Page, visit: 'rated' | 'empty') {
    // Capture B's visit in the browser, then deliver the read after B leaves.
    await page.evaluate((path) => {
      const fetchPage = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input)
        if (!url.includes(path)) return fetchPage(input, init)
        window.fetch = fetchPage
        document.body.dataset.checking = 'yes'
        await new Promise<void>((resolve) =>
          window.addEventListener('read-receipt', () => resolve(), { once: true }),
        )
        const response = await fetchPage(input, init)
        const body = await response.text()
        document.body.dataset.captured = String(response.status)
        await new Promise<void>((resolve) =>
          window.addEventListener('deliver-receipt', () => resolve(), { once: true }),
        )
        return new Response(body, { headers: response.headers, status: response.status })
      }
    }, read)
    await startOver(other)
    await expect(page.locator('body')).toHaveAttribute('data-checking', 'yes')
    if (visit === 'rated') await rateExcellent(other)
    await page.evaluate(() => window.dispatchEvent(new Event('read-receipt')))
    await expect(page.locator('body')).toHaveAttribute('data-captured', '200')
    return () => page.evaluate(() => window.dispatchEvent(new Event('deliver-receipt')))
  }

  async function sendBeforeRestart(page: Page, outcome: GuestSend) {
    await holdGuestSubmit(page, outcome)
    const { tab, note, receipt } = await openGuestNote(page)
    const other = await page.context().newPage()
    await other.goto(page.url())
    await expect(other.getByText('Fair · sent')).toBeVisible()
    await page.getByRole('button', { name: 'Send note' }).click()
    await expect(page.locator('body')).toHaveAttribute('data-note-requests', '1')

    async function rateNextVisit() {
      const replacement = page.waitForResponse((response) =>
        response.url().includes(read),
      )
      await startOver(other)
      expect((await replacement).ok()).toBe(true)
      await expect(note).toHaveCount(0)
      await expect(receipt).toHaveCount(0)
      await rateExcellent(other)
    }

    return {
      tab,
      note,
      other,
      rateNextVisit,
      release: () => page.evaluate(() => window.dispatchEvent(new Event('release-send'))),
      notice:
        outcome === 'dropped'
          ? 'Your visit ended. We couldn’t confirm whether your note was sent.'
          : 'Your visit ended. Your note was not sent.',
    }
  }

  for (const [restarts, outcome] of [
    ['one restart', 'refused'],
    ['one restart', 'dropped'],
    ['two restarts', 'refused'],
    ['two restarts', 'dropped'],
    ['overlapping restarts', 'refused'],
  ] as const) {
    test(`a restarted guest sees the ${outcome} send result before reload (${restarts})`, async ({
      page,
    }) => {
      const { tab, note, other, rateNextVisit, release, notice } =
        await sendBeforeRestart(page, outcome)
      const deliverReceipt =
        restarts === 'overlapping restarts'
          ? await holdNextReceipt(page, other, 'rated')
          : undefined
      if (restarts === 'two restarts') await rateNextVisit()

      tab.deploy()
      await startOver(other)
      if (deliverReceipt) await deliverReceipt()
      else await expect.poll(tab.refusals).toBeGreaterThanOrEqual(2)
      await expect(note).toHaveCount(0)
      const retry = page.getByRole('button', { name: 'Try again' })
      await expect(retry).toBeHidden()

      await release()
      await expect(page.getByRole('alert')).toHaveText(notice)
      await expect(note).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Show note' })).toHaveCount(0)
      await expect(page.getByText('· sent')).toHaveCount(0)
      await page.getByRole('button', { name: 'Got it' }).click()
      if (deliverReceipt) await expect.poll(tab.refusals).toBeGreaterThanOrEqual(2)
      await expect(retry).toBeVisible()
      await expect(page.getByText('· sent')).toHaveCount(0)
      await expect(note).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Show note' })).toHaveCount(0)
      expect(tab.reloaded()).toBe(false)
      await expect(page.locator('body')).toHaveAttribute('data-note-requests', '1')
      await retry.click()
      await expect.poll(tab.reloaded).toBe(true)
      await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
      await expect(page.getByText('· sent')).toHaveCount(0)
      await expect(note).toHaveCount(0)
      if (deliverReceipt) {
        await page.locator('label:has(input[aria-label="3 stars, Good"])').click()
        await page.getByRole('button', { name: 'Send', exact: true }).click()
        await expect(page.getByText('Good · sent')).toBeVisible()
      }
    })
  }

  test('an empty visit delivered after overlapping restarts lets the next guest rate on the first try', async ({
    page,
  }) => {
    const { other, note, release, notice } = await sendBeforeRestart(page, 'rate limited')
    const deliver = await holdNextReceipt(page, other, 'empty')
    await rateExcellent(other)
    await startOver(other)
    await deliver()
    await release()
    await expect(page.getByRole('alert')).toHaveText(notice)
    await page.getByRole('button', { name: 'Got it' }).click()
    await expect(note).toHaveCount(0)
    await expect(page.getByText('· sent')).toHaveCount(0)

    // B's empty form looks the same as C's. Only C's visit can submit.
    const attempts = countRatings(page)
    await page.locator('label:has(input[aria-label="3 stars, Good"])').click()
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(page.getByText('Good · sent')).toBeVisible()
    expect(attempts()).toBe(1)
    await expect(page.locator('body')).toHaveAttribute('data-note-requests', '1')
  })

  test('a portal switch before a restart retry leaves the new portal ready for the first rating', async ({
    page,
  }) => {
    const { other, release, notice } = await sendBeforeRestart(page, 'rate limited')
    const directGoogle = (state: 'verified' | 'awaiting_refresh') =>
      dbQuery(
        `UPDATE properties SET google_review_destination_state = $1 WHERE id =
       (SELECT property_id FROM portals WHERE id = $2)`,
        [state, seed.directPortalId],
      )
    await page.evaluate((path) => {
      const fetchPage = window.fetch.bind(window)
      const ready = new Promise<void>((resolve) =>
        window.addEventListener('portal-ready', () => resolve(), { once: true }),
      )
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input)
        if (!url.includes(path)) return fetchPage(input, init)
        if (!document.body.dataset.failedRead) {
          document.body.dataset.failedRead = 'yes'
          return Response.json({ result: {} })
        }
        await ready
        return fetchPage(input, init)
      }
    }, read)
    await startOver(other)
    await expect(page.locator('body')).toHaveAttribute('data-failed-read', 'yes')
    await directGoogle('awaiting_refresh')
    try {
      await other.goto(`/p/${seed.directPortalToken}`)
      await waitForHydration(other)
      await expect(other.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
      await page.evaluate(() => window.dispatchEvent(new Event('portal-ready')))
      await release()
      await expect(page.getByRole('alert')).toHaveText(notice)
      await page.getByRole('button', { name: 'Got it' }).click()
      const retry = page.getByRole('button', { name: 'Try again' })
      await expect(retry).toBeVisible()
      const attempts = countRatings(other)
      await rateExcellent(other)
      expect(attempts()).toBe(1)
      await expect(retry).toBeVisible()
      await expect(page.locator('body')).toHaveAttribute('data-note-requests', '1')
    } finally {
      await directGoogle('verified')
    }
  })

  for (const outcome of ['rate limited', 'dropped'] as const) {
    for (const timing of ['before', 'during']) {
      test(`a restarted guest keeps the notice when the send is ${outcome} ${timing} the second restart`, async ({
        page,
      }) => {
        const { other, note, rateNextVisit, release, notice } = await sendBeforeRestart(
          page,
          outcome,
        )
        await rateNextVisit()
        const alert = page.getByRole('alert')
        if (timing === 'before') {
          await release()
          await expect(alert).toHaveText(notice)
        }

        const held = Promise.withResolvers<Route>()
        await page.route(`**${read}*`, (route) => held.resolve(route), { times: 1 })
        await startOver(other)
        const route = await held.promise
        if (timing === 'during') await release()
        await expect(alert).toHaveText(notice)
        const [response] = await Promise.all([
          page.waitForResponse((result) => result.request() === route.request()),
          route.fallback(),
        ])
        expect(response.ok()).toBe(true)
        await response.finished()

        // The alert can predate the read. Wait for the button to be stable
        // across frames after the response, without dismissing the alert.
        const acknowledge = page.getByRole('button', { name: 'Got it' })
        await acknowledge.click({ trial: true, timeout: 5000 })
        await expect(alert).toHaveText(notice)
        await expect(page.getByText('· sent')).toHaveCount(0)
        await acknowledge.click()
        await expect(
          page.getByRole('button', { name: 'Send', exact: true }),
        ).toBeVisible()
        await expect(page.getByText('· sent')).toHaveCount(0)
        await expect(note).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Show note' })).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
        await expect(page.locator('body')).toHaveAttribute('data-note-requests', '1')
      })
    }
  }

  for (const corrected of [false, true]) {
    test(`a guest can copy a message when a missing submit handler is the first sign of an update (rating corrected ${corrected})`, async ({
      page,
      context,
    }) => {
      await holdGuestSubmit(page)
      const { tab, note, receipt } = await openGuestNote(page)
      await page.getByRole('button', { name: 'Send note' }).click()
      await expect(page.locator('body')).toHaveAttribute('data-note-requests', '1')
      if (corrected) {
        const other = await context.newPage()
        await other.goto(page.url())
        await other.getByRole('button', { name: 'Change', exact: true }).click()
        await other.locator('label:has(input[aria-label="5 stars, Excellent"])').click()
        await other.getByRole('button', { name: 'Save new rating' }).click()
        await expect(other.getByText('Your rating was updated.')).toBeVisible()
        await page.clock.setFixedTime(new Date(Date.now() + 6 * 60_000))
        await comeBack(page)
        await expect(page.getByText('Excellent · sent')).toBeVisible()
        await expect(note).toBeHidden()
      }
      tab.deploy()
      await page.evaluate(() => window.dispatchEvent(new Event('release-send')))
      const retry = page.getByRole('button', { name: 'Try again' })
      await expect(retry).toBeVisible()
      await retry.click()
      expect(tab.refusals()).toBe(0)
      expect(tab.reloaded()).toBe(false)
      await expect(note).toHaveValue('The lock stuck twice.')
      await expect(note).not.toBeEditable()
      await expect(page.locator('body')).toHaveAttribute('data-note-requests', '1')
      await page.getByRole('button', { name: 'Reload and discard note' }).click()
      await expect.poll(tab.reloaded).toBe(true)
      await expect(corrected ? page.getByText('Excellent · sent') : receipt).toBeVisible()
    })
  }

  for (const send of ['unsent', 'accepted', 'refused', 'lost', 'dropped'] as const) {
    test(`a guest can copy a draft before reload unless delivery is confirmed (${send})`, async ({
      page,
    }) => {
      const { tab, note, receipt } = await openGuestNote(page)
      const pending = Promise.withResolvers<Route>()
      if (send !== 'unsent') {
        await page.route(`**${submit}*`, (route) => pending.resolve(route), { times: 1 })
        await page.getByRole('button', { name: 'Send note' }).click()
        await pending.promise
      }
      tab.deploy()
      await page.clock.setFixedTime(new Date(Date.now() + 6 * 60_000))
      await comeBack(page)
      await expect(page.getByRole('alert')).toHaveText(/Something went wrong/)
      await expect(receipt).toBeHidden()
      expect(tab.refusals()).toBeGreaterThan(0)
      await expect(note).toBeHidden()
      if (send !== 'unsent') {
        const request = await pending.promise
        try {
          await expect(page.getByRole('button', { name: 'Loading…' })).toBeDisabled()
        } finally {
          if (send === 'accepted') await request.fallback()
          else if (send === 'lost') {
            // Let the server accept the note but lose its receipt on the way back.
            const headers = await request.request().allHeaders()
            delete headers[RELEASE_HEADER]
            const receiptResponse = await request.fetch({ headers })
            expect(receiptResponse.ok()).toBe(true)
            await request.fulfill({
              status: 200,
              contentType: 'application/json',
              body: '{',
            })
          } else if (send === 'dropped') {
            await request.fulfill({
              status: 200,
              contentType: 'application/json',
              body: '{',
            })
          } else
            await request.fulfill({
              status: 200,
              contentType: 'application/json',
              headers: { 'x-tss-serialized': 'true' },
              body: REFUSAL.replace('stale_client', 'unavailable').replace('409', '404'),
            })
        }
      }
      await page.getByRole('button', { name: 'Try again' }).click()
      if (send === 'lost' || send === 'dropped') {
        await expect(page.getByRole('alert')).toContainText('couldn’t confirm')
        await expect(note).toHaveValue('The lock stuck twice.')
        await expect(note).not.toBeEditable()
        expect(tab.reloaded()).toBe(false)
        await page.getByRole('button', { name: 'Reload and discard note' }).click()
        await expect.poll(tab.reloaded).toBe(true)
        if (send === 'dropped') {
          await expect(receipt).toBeVisible()
          await expect(
            page.getByRole('button', { name: 'Report the issue' }),
          ).toBeVisible()
          return
        }
      }
      if (send === 'accepted' || send === 'lost') {
        await expect.poll(tab.reloaded).toBe(true)
        await expect(
          page.getByText('Your note was sent to E2E Guest Portal P1.'),
        ).toBeVisible()
        await expect(note).toBeHidden()
        return
      }
      await expect(page.getByRole('alert')).toContainText('unsent note')
      await expect(note).toHaveValue('The lock stuck twice.')
      await expect(note).not.toBeEditable()
      await expect(receipt).toBeHidden()
      expect(tab.reloaded()).toBe(false)
      await page.getByRole('button', { name: 'Reload and discard note' }).click()
      await expect.poll(tab.reloaded).toBe(true)
      await expect(receipt).toBeVisible()
      await page.getByRole('button', { name: 'Report the issue' }).click()
      await expect(note).toHaveValue('')
    })
  }

  test('coming back to it loads the current code, with no failure on the way', async ({
    page,
  }) => {
    await signIn(page)
    const tab = await openOnOlderRelease(page, PORTAL_PAGE)
    const preview = page.getByRole('region', { name: 'Preview', exact: true })
    await expect(preview).toBeVisible()
    await expect(preview.getByText(PREVIEW_FAILURE)).toHaveCount(0)

    tab.deploy()
    const loaded = nextPageLoad(page)
    await comeBack(page)
    await loaded
    await waitForHydration(page)

    await expect(page.locator(OLD_RELEASE_TAG)).toHaveCount(0)
    await expect(preview).toBeVisible()
    await expect(preview.getByText(PREVIEW_FAILURE)).toHaveCount(0)
  })

  test('Try again on a read the server keeps refusing loads the page afresh', async ({
    page,
  }) => {
    await signIn(page)
    const tab = await openOnOlderRelease(page, PORTAL_PAGE)
    const preview = page.getByRole('region', { name: 'Preview', exact: true })
    await expect(preview).toBeVisible()

    // A read nothing has read yet, with no navigation and no return to the tab to
    // answer for it: the failure is drawn, and only the button is left.
    tab.deploy()
    await preview.getByRole('radio', { name: 'Live' }).click()
    await expect(preview.getByText(PREVIEW_FAILURE)).toBeVisible()

    const loaded = nextPageLoad(page)
    await preview.getByRole('button', { name: 'Try again' }).click()
    await loaded
    await waitForHydration(page)

    await expect(page.locator(OLD_RELEASE_TAG)).toHaveCount(0)
    await expect(preview).toBeVisible()
    await expect(preview.getByText(PREVIEW_FAILURE)).toHaveCount(0)
  })

  for (const draft of ['dialog', 'pane'] as const) {
    test(`Try again in an open feedback decision asks before reloading with a ${draft} draft`, async ({
      page,
    }) => {
      const prefix = `e2e-stale-${draft}-${e2eRunId}`
      const organizationId = seed.organizationId
      await cleanupE2ePrivateFeedback({ organizationId, prefix })
      try {
        const { inboxItemId } = await seedPrivateFeedbackInboxItem({
          organizationId,
          propertyId: seed.propertyId,
          slug: prefix,
          body: 'Missing suitcase',
          rating: 2,
        })
        await signIn(page)
        const tab = await openOnOlderRelease(
          page,
          '/inbox?queue=feedback&itemId=' + inboxItemId,
        )
        const mark = page.getByRole('button', { name: 'Mark as handled', exact: true })
        const pane = page.getByRole('textbox', { name: 'Add a note' })
        if (draft === 'pane') await pane.fill('Check the luggage tag')
        await mark.click()
        const decision = page.getByRole('dialog', { name: 'Mark feedback as handled' })
        const note = decision.getByPlaceholder(
          'Add context that will help other managers',
        )
        if (draft === 'dialog') await note.fill('Called the driver')
        tab.deploy()
        await comeBack(page)
        const retry = decision.getByRole('button', { name: 'Try again' })
        await expect(retry).toBeVisible()
        if (draft === 'dialog') await expect(note).toHaveValue('Called the driver')
        else await expect(page.locator('#inbox-note-text')).toHaveCount(0)
        expect(tab.reloaded()).toBe(false)
        const warning = page
          .waitForEvent('dialog', { timeout: 6000 })
          .then(async (prompt) => {
            if (draft === 'pane') await prompt.dismiss()
            else await prompt.accept()
            return prompt.type()
          })
        const [type] = await Promise.all([warning, retry.click()])
        expect(type).toBe('beforeunload')
        if (draft === 'pane') {
          await expect(decision).toBeVisible()
          await expect(page.locator(OLD_RELEASE_TAG)).toHaveCount(1)
          expect(tab.reloaded()).toBe(false)
          await decision.getByRole('button', { name: 'Cancel' }).click()
          const saved = page.getByRole('textbox', { name: 'Unsaved internal note' })
          await expect(saved).toHaveValue('Check the luggage tag')
          await expect(saved).toHaveAttribute('readonly', '')
          await saved.selectText()
          await expect(page.getByRole('button', { name: 'Add note' })).toHaveCount(0)
          // After cancelling the reload, the same retry becomes available again.
          const again = page.getByRole('button', { name: 'Try again', exact: true })
          await expect(again).toBeEnabled({ timeout: 20000 })
          page.once('dialog', (prompt) => void prompt.accept())
          await again.click()
        }
        await expect(page.locator(OLD_RELEASE_TAG)).toHaveCount(0)
        await expect(mark).toBeVisible()
        expect(tab.reloaded()).toBe(true)
      } finally {
        await cleanupE2ePrivateFeedback({ organizationId, prefix })
      }
    })
  }

  test('what the person typed stays through coming back', async ({ page }) => {
    await signIn(page)
    const tab = await openOnOlderRelease(page, PROFILE_PAGE)
    let pageLoads = 0
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        pageLoads += 1
      }
    })
    const field = page.getByLabel('Name', { exact: true })
    await field.fill('Half-written name')

    tab.deploy()
    await comeBack(page)
    // Refused, and refused again on its automatic retry: had either one been going
    // to reload the page, the load would have started by now.
    await expect.poll(tab.refusals).toBeGreaterThanOrEqual(2)

    expect(pageLoads).toBe(0)
    await expect(field).toHaveValue('Half-written name')
  })
})

test.describe('a Guest voice tab left open across a deploy', () => {
  let fixture: V3Fixture

  test.beforeAll(async () => {
    test.setTimeout(120_000)
    await cleanupE2eData({
      organizationId: seed.organizationId,
      prefix: GUEST_VOICE_PREFIX,
    })
    fixture = await setUpV3Fixture({
      organizationId: seed.organizationId,
      prefix: GUEST_VOICE_PREFIX,
      label: 'stale-tab',
    })
    // Work still pending: the page checks on its own while it is open.
    await seedImportInProgress(fixture)
  })

  test.afterAll(async () => {
    test.setTimeout(120_000)
    await fixture?.tearDown()
  })

  const guestVoice = () => `/properties/${fixture.propertyId}/guests`
  const heading = (page: Page) => page.getByRole('heading', { name: 'Anything urgent?' })

  test('coming back to a tagged older tab loads the current code safely', async ({
    page,
  }) => {
    await signIn(page, fixture.manager.email, fixture.manager.password, BASE_ORIGIN)
    const tab = await openOnOlderRelease(page, guestVoice())
    await expect(heading(page)).toBeVisible()

    tab.deploy()
    const loaded = nextPageLoad(page)
    await comeBack(page)
    await loaded
    await waitForHydration(page)

    expect(tab.reloaded()).toBe(true)
    await expect(page.locator(OLD_RELEASE_TAG)).toHaveCount(0)
    await expect(heading(page)).toBeVisible()
    await expect(page.getByRole('main')).not.toContainText(READ_FAILURE)
  })

  for (const event of ['return', 'timer'] as const) {
    test(`an untagged tab clears refused findings on ${event} and explains how to reload`, async ({
      page,
    }) => {
      await signIn(page, fixture.manager.email, fixture.manager.password, BASE_ORIGIN)
      await page.clock.install()
      const tab = await openOnOlderRelease(page, guestVoice(), 'untagged')
      const main = page.getByRole('main')
      await expect(heading(page)).toBeVisible()
      await expect(main).toContainText(/provisional/iu)

      tab.deploy()
      if (event === 'return') await comeBack(page)
      else await page.clock.fastForward(11_000)
      await expect.poll(tab.guestVoiceRefusals).toBe(1)
      await expect(main).toContainText(/reload the page/iu)
      await expect(heading(page)).toHaveCount(0)
      await expect(main).not.toContainText(/air conditioning|10 of 13 comments/iu)
      await page.clock.fastForward(120_000)
      expect(tab.guestVoiceRefusals()).toBe(1)
      expect(tab.reloaded()).toBe(false)

      await page.reload()
      await waitForHydration(page)
      expect(tab.reloaded()).toBe(true)
      await expect(heading(page)).toBeVisible()
      await expect(main).toContainText('10 of 13 comments assessed')
      await expect(main).not.toContainText(READ_FAILURE)
    })
  }
})
