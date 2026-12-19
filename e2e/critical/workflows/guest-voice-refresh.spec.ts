// Guest voice while an import is still being analysed: an open view keeps up.
//
// Acceptance examples for #1020 and #1025. The browser clock is held still
// and moved explicitly to place each check.
//
//   - While work for the selected period remains, Guest voice and Overview check again
//     after 10, 10, 20 and 30 seconds from each completion, then every 60 seconds. Each
//     check shows what was settled since, unfinished results read as provisional, and
//     the checks stop once the work is done.
//   - A hidden or offline tab does not check; coming back (shown, or online) checks at
//     once.
//   - The owner's fourth journey: with a detail open during import, the next successful
//     check updates the page and rechecks the detail; when the reader then loses access,
//     the next check clears both, and an earlier answer arriving late cannot put them
//     back.
//
// The fixtures write through the product's AI stores without calling a provider.
import { randomUUID } from 'node:crypto'
import type { Page, Route, APIResponse } from '@playwright/test'
import { test, expect } from '../../helpers/error-detection'
import { signIn } from '../../helpers/auth'
import { waitForHydration } from '../../helpers/interaction'
import { requireE2eSeedState } from '../../helpers/seed-state'
import { callServerFn, callServerFnGet, serverFnUrl } from '../../helpers/server-fn'
import {
  coverageLine,
  holdPageClock,
  IMPORT_PENDING,
  LONE_CONCERN,
  seedImportInProgress,
  seedLoneHealthConcern,
  setTabVisibility,
  setUpV3Fixture,
  watchPropertyReads,
  type HeldClock,
  type PropertyReads,
  type V3Fixture,
} from '../../helpers/ai-v3-fixtures'
import { cleanupE2eData } from '../../helpers/fixture-cleanup'

const PREFIX = 'e2e-gvr-'
const BASE_ORIGIN = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const seedState = requireE2eSeedState()

const PAGE_READ = {
  file: 'src/contexts/ai/server/guest-voice-v2.ts',
  exportName: 'getGuestVoiceV2Fn',
}
const PAGE_PATH = serverFnUrl(PAGE_READ.file, PAGE_READ.exportName)
/** Intervals after each completed page read during processing. */
const CHECK_GAPS_S = [10, 10, 20, 30] as const
const INITIAL_WINDOW_S = CHECK_GAPS_S.reduce<number>((total, gap) => total + gap, 0)
/** After the last of those, one check a minute. */
const STEADY_CHECK_S = 60
/** How far either side of a check the clock is held to prove when it fired. */
const BEFORE_CHECK_S = 3
const AFTER_CHECK_S = 1
/** Longer than any check interval: a view that still checked would have done so. */
const QUIET_FOR_S = 10 * 60

/** The import seeded by `seedImportInProgress`: ten assessed comments, three at work. */
const ASSESSED_AT_START = 10
const TOTAL_COMMENTS = ASSESSED_AT_START + IMPORT_PENDING.length

/** The import-pending review at `position`; a fixture that lost one fails loudly, not as an undefined read. */
function importPending(position: number): (typeof IMPORT_PENDING)[number] {
  const pending = IMPORT_PENDING[position]
  if (pending === undefined)
    throw new Error(`The fixture has no pending import review at ${position}`)
  return pending
}

function coverageAfter(settled: number): RegExp {
  return coverageLine({
    assessed: ASSESSED_AT_START + settled,
    total: TOTAL_COMMENTS,
    pending: IMPORT_PENDING.length - settled,
    unavailable: 0,
  })
}

/** A settled page has no pending timer to correct a stale link or decision. */
async function withSettledConcern(
  page: Page,
  label: string,
  run: (propertyId: string, itemId: string) => Promise<void>,
): Promise<void> {
  const fixture = await setUpV3Fixture({
    organizationId: seedState.organizationId,
    prefix: PREFIX,
    label,
  })
  try {
    await seedLoneHealthConcern(fixture)
    const itemId = await fixture.openInboxItem(LONE_CONCERN)
    await signIn(page, fixture.manager.email, fixture.manager.password, BASE_ORIGIN)
    await page.goto(`/properties/${fixture.propertyId}/guests`)
    await expect(page.locator(`main a[href*="${itemId}"]`).first()).toBeVisible()
    await waitForHydration(page)
    await run(fixture.propertyId, itemId)
  } finally {
    await fixture.tearDown()
  }
}

/** Search is bundled with dashboard access in this beta. Keep the server's real dates,
 * counts and group, changing only the detail's decision about evidence. */
async function refuseConcernEvidence(page: Page, propertyId: string): Promise<void> {
  const data = { propertyId, range: 'auto', contract: 'coverage-v1' }
  const { coverage } = await callServerFnGet<{
    coverage: { selected: { startLocalDate: string; endLocalDate: string } }
  }>(page, {
    ...PAGE_READ,
    data,
  })
  const file = 'src/contexts/ai/server/guest-voice-details.ts'
  const exportName = 'getGuestVoiceDetailFn'
  const detail = await callServerFnGet<{
    status: string
    drawer: { evidence: { access: string } }
  }>(page, {
    file,
    exportName,
    data: {
      ...data,
      startLocalDate: coverage.selected.startLocalDate,
      endLocalDate: coverage.selected.endLocalDate,
      target: { kind: 'concern', issueId: null, reason: 'health' },
    },
  })
  expect(detail.status).toBe('ready')
  expect(detail.drawer.evidence.access).toBe('permitted')
  const result = {
    ...detail,
    drawer: { ...detail.drawer, evidence: { access: 'refused' } },
  }
  await page.route(`**${serverFnUrl(file, exportName)}*`, (route) =>
    route.fulfill({ json: { result, context: {} } }),
  )
}

const SURFACES = [
  { name: 'Guest voice', path: (id: string) => `/properties/${id}/guests` },
  { name: 'Overview', path: (id: string) => `/properties/${id}` },
] as const

async function withImport(
  label: string,
  run: (fixture: V3Fixture) => Promise<void>,
): Promise<void> {
  const fixture = await setUpV3Fixture({
    organizationId: seedState.organizationId,
    prefix: PREFIX,
    label,
  })
  try {
    await seedImportInProgress(fixture)
    await run(fixture)
  } finally {
    await fixture.tearDown()
  }
}

/** Opens a page with the clock installed, waits for its first read, then holds the clock. */
async function openHeld(
  page: Page,
  fixture: V3Fixture,
  path: string,
): Promise<{ clock: HeldClock; reads: PropertyReads }> {
  await signIn(page, fixture.manager.email, fixture.manager.password, BASE_ORIGIN)
  await page.clock.install()
  await page.goto(path)
  await expect(page.getByRole('main')).toContainText(coverageAfter(0), {
    timeout: 20_000,
  })
  await expect(page.getByRole('main')).toContainText(/provisional/iu)
  await waitForHydration(page)
  const reads = watchPropertyReads(page, fixture.propertyId, PAGE_PATH)
  const clock = await holdPageClock(page)
  return { clock, reads }
}

/**
 * The next interval starts when the previous answer arrives. Hold the clock there
 * even if delivery is slow. An Overview request or a detail cannot satisfy this check.
 */
async function expectCheckAfter(
  clock: HeldClock,
  reads: PropertyReads,
  seconds: number,
): Promise<void> {
  const before = reads.count()
  await clock.advanceBy(seconds - BEFORE_CHECK_S)
  await clock.eventually(async () => {
    expect(reads.count(), `no check before ${seconds} s`).toBe(before)
  })
  await clock.advanceBy(BEFORE_CHECK_S + AFTER_CHECK_S)
  await clock.eventually(async () => {
    expect(reads.count(), `one check after ${seconds} s`).toBe(before + 1)
  })
  await expect.poll(reads.finished, { timeout: 15_000 }).toBe(before + 1)
}

test.describe('Critical workflow: Guest voice keeps up with an import', () => {
  test.beforeAll(async () => {
    await cleanupE2eData({ organizationId: seedState.organizationId, prefix: PREFIX })
  })

  for (const surface of SURFACES) {
    test(`${surface.name} checks at 10, 20, 40 and 70 s, then each minute, and stops when the work is done`, async ({
      page,
    }) => {
      test.setTimeout(180_000)
      await withImport(
        `schedule-${surface.name.toLowerCase().replace(/\s/gu, '-')}`,
        async (fixture) => {
          const path = surface.path(fixture.propertyId)
          const { clock, reads } = await openHeld(page, fixture, path)
          const main = page.getByRole('main')

          // One review settles before the first check: the check shows it.
          await fixture.seed.settle(importPending(0))
          await expectCheckAfter(clock, reads, CHECK_GAPS_S[0])
          await clock.eventually(async () => {
            await expect(main).toContainText(coverageAfter(1), { timeout: 200 })
          })
          await expect(main).toContainText(/provisional/iu)

          await expectCheckAfter(clock, reads, CHECK_GAPS_S[1])
          await fixture.seed.settle(importPending(1))
          await expectCheckAfter(clock, reads, CHECK_GAPS_S[2])
          await clock.eventually(async () => {
            await expect(main).toContainText(coverageAfter(2), { timeout: 200 })
          })
          await expectCheckAfter(clock, reads, CHECK_GAPS_S[3])
          await expectCheckAfter(clock, reads, STEADY_CHECK_S)

          // The last review settles; the next minute's check finds the work done.
          await fixture.seed.settle(importPending(2))
          await expectCheckAfter(clock, reads, STEADY_CHECK_S)
          await clock.eventually(async () => {
            await expect(main).toContainText(coverageAfter(3), { timeout: 200 })
          })
          await expect(main).not.toContainText(/provisional/iu)

          // Nothing is left to wait for, so nothing is checked.
          const settled = reads.count()
          await clock.advanceBy(QUIET_FOR_S)
          await clock.eventually(async () => {
            expect(reads.count(), 'checks stop once the work is done').toBe(settled)
          })
          reads.stop()
        },
      )
    })
  }

  test('a first import without an assessment stops after four checks and can be retried', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const fixture = await setUpV3Fixture({
      organizationId: seedState.organizationId,
      prefix: PREFIX,
      label: 'starting',
    })
    try {
      // No earlier result has established an assessment for this property.
      for (const review of IMPORT_PENDING) await fixture.seed.addPendingReview(review)
      await fixture.seed.seal()
      await signIn(page, fixture.manager.email, fixture.manager.password, BASE_ORIGIN)
      await page.clock.install()
      await page.goto(`/properties/${fixture.propertyId}/guests`)
      const main = page.getByRole('main')
      await expect(main).toContainText('Getting these reviews ready', { timeout: 20_000 })
      await expect(main).toContainText('3 comments · assessment progress unknown')
      await waitForHydration(page)
      const clock = await holdPageClock(page)
      const reads = watchPropertyReads(page, fixture.propertyId, PAGE_PATH)
      for (const seconds of CHECK_GAPS_S) {
        await expectCheckAfter(clock, reads, seconds)
      }
      await clock.eventually(async () => {
        await expect(main).toContainText('Assessment can’t be confirmed', {
          timeout: 200,
        })
      })
      expect(reads.count()).toBe(4)
      await clock.advanceBy(QUIET_FOR_S)
      await expect(main).toContainText('3 comments · assessment progress unknown')
      expect(reads.count()).toBe(4)

      for (const review of IMPORT_PENDING) await fixture.seed.settle(review)
      await main.getByRole('button', { name: 'Try again' }).click()
      await clock.eventually(async () => {
        await expect(main).toContainText(
          coverageLine({ assessed: 3, total: 3, pending: 0, unavailable: 0 }),
          { timeout: 200 },
        )
      })
      expect(reads.count()).toBe(5)
      reads.stop()
    } finally {
      await fixture.tearDown()
    }
  })

  test('a hidden or offline tab does not check, and checks at once on return', async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000)
    await withImport('hidden-offline', async (fixture) => {
      const { clock, reads } = await openHeld(
        page,
        fixture,
        `/properties/${fixture.propertyId}/guests`,
      )
      const main = page.getByRole('main')

      await setTabVisibility(page, 'hidden')
      const whileHidden = reads.count()
      await clock.advanceBy(INITIAL_WINDOW_S + 5)
      await clock.eventually(async () => {
        expect(reads.count(), 'a hidden tab does not check').toBe(whileHidden)
      })
      await fixture.seed.settle(importPending(0))
      await setTabVisibility(page, 'visible')
      await clock.eventually(async () => {
        expect(reads.count(), 'coming back checks at once').toBeGreaterThan(whileHidden)
        await expect(main).toContainText(coverageAfter(1), { timeout: 200 })
      })

      await context.setOffline(true)
      const whileOffline = reads.count()
      await clock.advanceBy(4 * STEADY_CHECK_S)
      await clock.eventually(async () => {
        expect(reads.count(), 'an offline tab does not try to check').toBe(whileOffline)
      })
      await fixture.seed.settle(importPending(1))
      await context.setOffline(false)
      await clock.eventually(async () => {
        expect(reads.count(), 'coming back online checks at once').toBeGreaterThan(
          whileOffline,
        )
        await expect(main).toContainText(coverageAfter(2), { timeout: 200 })
      })
      reads.stop()
    })
  })

  test.describe('the reader loses access', () => {
    test.use({
      extraErrorAllowlist: [
        {
          id: 'guest-voice-access-loss-under-test',
          kind: 'console-error',
          pattern: /status of 40[13]/u,
          pagePattern: '/guests',
          owner: 'ai',
          reason:
            'The journey revokes the reader’s Property grant mid-import on purpose; the browser reports the refused reads that prove the page clears.',
          expires: '2027-03-17',
        },
      ],
    })

    test('a refused detail removes Inbox links even after the drawer closes', async ({
      page,
    }) => {
      await withSettledConcern(page, 'link-withdrawal', async (propertyId, itemId) => {
        await refuseConcernEvidence(page, propertyId)
        const open = page.getByRole('button', {
          name: /Reported health concern.*1 review/u,
        })
        await open.click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.getByText('A guest report', { exact: false })).toBeVisible()
        await expect(dialog.locator('a[href*="/inbox"]')).toHaveCount(0)
        const links = page.locator('main a[href*="/inbox"]')
        await expect(links).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
        await expect(open).toBeVisible()
        await expect(links).toHaveCount(0)
        await expect(page.getByRole('main')).toContainText('1 of 1 comment assessed')
        // A new, authorised page decision can restore the link.
        await page.reload()
        await expect(page.locator(`main a[href*="${itemId}"]`).first()).toBeVisible()
      })
    })

    test('switching off analysis before opening a detail also clears the settled page', async ({
      page,
      browser,
    }) => {
      await withSettledConcern(page, 'analysis-off', async (propertyId) => {
        const owner = await browser.newPage({ baseURL: BASE_ORIGIN })
        try {
          await signIn(owner, seedState.email, seedState.password, BASE_ORIGIN)
          const decision = await callServerFn<{ state: string }>(owner, {
            file: 'src/contexts/identity/server/merchant-ai.ts',
            exportName: 'revokeMerchantAiFn',
            data: {
              propertyId,
              expectedStateVersion: 1,
              idempotencyKey: `request-${randomUUID()}`,
            },
          })
          expect(decision.state).toBe('revoked')
        } finally {
          await owner.close()
        }
        await page
          .getByRole('button', { name: /Reported health concern.*1 review/u })
          .click()
        await expect(page.locator('main')).toContainText(
          'AI analysis is off for this property',
        )
        await expect(page.locator('main')).not.toContainText('1 of 1 comment assessed')
        await expect(page.getByText(/Reported health concern/u)).toHaveCount(0)
        await expect(page.locator('main a[href*="/inbox"]')).toHaveCount(0)
        await expect(page.getByRole('dialog')).toHaveCount(0)
      })
    })

    test('an open detail updates with the import, then access loss clears it for good', async ({
      page,
    }) => {
      test.setTimeout(180_000)
      await withImport('access-loss', async (fixture) => {
        await signIn(page, fixture.manager.email, fixture.manager.password, BASE_ORIGIN)
        await page.clock.install()
        await page.goto(`/properties/${fixture.propertyId}/guests`)
        const complaint = page
          .getByRole('button', { name: /Air conditioning.*3 reviews/u })
          .first()
        await expect(complaint).toBeVisible({ timeout: 20_000 })
        await complaint.click()
        const detail = page.getByRole('dialog')
        await expect(
          detail.getByText(/\b3\b[^.\n]*\b(guests|reviews)\b/iu).first(),
        ).toBeVisible()
        await waitForHydration(page)
        const issueId = new URL(page.url()).searchParams
          .get('detail')
          ?.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/u)?.[0]
        expect(issueId, 'the open detail names its issue in the address').toBeTruthy()
        const reads = watchPropertyReads(page, fixture.propertyId, PAGE_PATH)
        const clock = await holdPageClock(page)

        // Another assessment arrives: the next check updates the page and the open detail.
        await fixture.seed.settle(importPending(0))
        await expectCheckAfter(clock, reads, CHECK_GAPS_S[0])
        await clock.eventually(async () => {
          // A modal intentionally removes the page behind it from the
          // accessibility tree. Verify the page and the open dialog separately.
          await expect(
            page
              .locator('main button')
              .filter({ hasText: /Air conditioning/u })
              .first(),
          ).toContainText('4 reviews', { timeout: 200 })
          await expect(
            detail.getByText(/\b4\b[^.\n]*\b(guests|reviews)\b/iu).first(),
          ).toBeVisible({ timeout: 200 })
          await expect(detail.locator(':focus')).toHaveCount(1, { timeout: 200 })
        })

        // The next check of the detail is answered while the reader still has access, but
        // the answer is held back until after access is gone.
        const held: Array<Readonly<{ route: Route; response: APIResponse }>> = []
        let holding = true
        await page.route('**/_server*/**', async (route) => {
          const request = route.request()
          const forDetail =
            request.url().includes(issueId ?? '') ||
            (request.postData() ?? '').includes(issueId ?? '')
          if (!holding || !forDetail) return route.fallback()
          held.push({ route, response: await route.fetch() })
        })
        await clock.advanceBy(CHECK_GAPS_S[1] + AFTER_CHECK_S)
        await clock.eventually(async () => {
          expect(held.length, 'the detail was checked again').toBeGreaterThan(0)
        })

        await fixture.revokeManagerAccess()
        holding = false
        // The next check (or the return to the tab) meets the refusal and clears both.
        await clock.advanceBy(CHECK_GAPS_S[2] + AFTER_CHECK_S)
        await setTabVisibility(page, 'hidden')
        await setTabVisibility(page, 'visible')
        const evidence = page.getByText(/Air conditioning/iu)
        await clock.eventually(async () => {
          await expect(evidence).toHaveCount(0, { timeout: 200 })
          await expect(page.getByRole('main')).not.toContainText(coverageAfter(1), {
            timeout: 200,
          })
        })

        // The earlier answer lands now. It must not put the page or the detail back.
        let landed = 0
        for (const { route, response } of held) {
          try {
            await route.fulfill({ response })
            landed += 1
          } catch (error) {
            // Only a request the page itself abandoned may go unanswered.
            expect(String(error)).toMatch(/already handled|closed|aborted|canceled/iu)
          }
        }
        test.info().annotations.push({
          type: 'late answers delivered',
          description: `${landed} of ${held.length}`,
        })
        await clock.advanceBy(CHECK_GAPS_S[3] + AFTER_CHECK_S)
        for (let settle = 0; settle < 5; settle += 1) {
          await clock.eventually(async () => {
            await expect(evidence).toHaveCount(0, { timeout: 200 })
          })
        }
        await expect(detail.locator('a[href*="/inbox"]')).toHaveCount(0)
        reads.stop()
      })
    })
  })
})
