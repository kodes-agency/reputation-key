// Guest voice coverage: what the counts say, and why a result is missing.
//
// Manager acceptance examples for #1020 and #1025.
//
//   - The owner's second journey: twelve comments, one assessed and eleven unavailable,
//     beside four ratings with no words. The page, Overview and the copied team summary
//     all say "1 of 12 comments assessed · 11 unavailable", keep the four
//     ratings apart, and offer no all-clear, no progress and no change; the summary
//     praises nothing it was not given.
//   - An empty period, work still pending, unavailable analysis and a failed read each
//     explain themselves differently, and a failed read leaves the page's controls usable.
//   - Every serious report counts once, beyond the first ten groups too: ten groups show,
//     the eleventh is revealed without reading the list again, and each opens with its
//     reason, its own count and its direct Inbox link, handled or not.
//   - With no quotable words at all, counts, dates, ratings and links remain.
//   - A guest's real edit is pending until it is analysed again, and its new words are
//     withheld; a reanalysis of unchanged words moves the count without a new comment.
//
// The fixtures write through the product's AI stores without calling a provider.
import type { Page } from '@playwright/test'
import { test, expect } from '../../helpers/error-detection'
import { signIn } from '../../helpers/auth'
import { assertNoAxeViolations } from '../../helpers/a11y'
import { clickWhenReady, waitForHydration } from '../../helpers/interaction'
import { requireE2eSeedState } from '../../helpers/seed-state'
import {
  AIR_CONDITIONING_COMPLAINT,
  coverageLine,
  daysAgo,
  expectWordsWithheld,
  mentionOf,
  seedMostlyUnavailable,
  seedQuietComments,
  seedSeriousReportGroups,
  SERIOUS_REPORTS,
  setUpV3Fixture,
  watchPropertyReads,
  watchResponseText,
  type V3Fixture,
} from '../../helpers/ai-v3-fixtures'
import { cleanupE2eData } from '../../helpers/fixture-cleanup'
import { closeInboxItemBySourceAuthority } from '../../helpers/fixture-inbox-seeds'

const PREFIX = 'e2e-gvc-'
const BASE_ORIGIN = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const seedState = requireE2eSeedState()

/** The serious report at `position`; a fixture that lost one fails loudly, not as an undefined read. */
function seriousReport(position: number): (typeof SERIOUS_REPORTS)[number] {
  const report = SERIOUS_REPORTS[position]
  if (report === undefined)
    throw new Error(`The fixture has no serious report at ${position}`)
  return report
}

/**
 * What each missing result says. The wording is the product's; these patterns hold the
 * owner's distinctions: an empty period, comments still pending, comments that could not
 * be assessed, and a read that failed are four different answers.
 */
const EXPLANATION = {
  empty: /no (customer )?(reviews|comments)[^.\n]*(this|the|that) (period|range|time)/iu,
  pending: /[1-9]\d* pending/u,
  unavailable: /[1-9]\d* unavailable/u,
  failed: /(couldn.t|could not|can.t|cannot) (be )?(load|read)/iu,
} as const
type Explanation = keyof typeof EXPLANATION

/** An all-clear, a progress claim or a change claim: none may rest on missing comments. */
const ALL_CLEAR =
  /all clear|nothing (urgent|to worry)|no (problems|issues|concerns) (found|reported)/iu
const IN_PROGRESS = /provisional|processing|still (reading|working|analy[sz])/iu
const CHANGE_CLAIM = /(happier|less happy|better|worse) than|[+−]\d+(\.\d+)?\s?★/u
const PRAISE =
  /doing well|what customers (like|liked|love)|customers (like|liked|love|praised)|praise/iu

const NO_EXAMPLE_WORDS = [
  'Rowan Ashdown at the desk said the air conditioning was fine; it was not',
  'Told Priya Vantongeren twice the cooling had stopped',
  'Asked Lorcan Mabbitt to look at the air conditioning, nothing changed',
] as const
const EDITED_WORDS = 'Edited later: the cooling unit rattled all night as well'

const guestVoiceOf = (fixture: V3Fixture, query = '') =>
  `/properties/${fixture.propertyId}/guests${query}`

function sectionUnder(page: Page, heading: string) {
  return page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: heading }) })
    .last()
}

async function expectExplains(page: Page, expected: Explanation): Promise<void> {
  const main = page.getByRole('main')
  await expect(main).toContainText(EXPLANATION[expected], { timeout: 20_000 })
  const text = await main.innerText()
  for (const [other, pattern] of Object.entries(EXPLANATION)) {
    if (other === expected) continue
    expect(text, `the ${expected} answer must not also read as ${other}`).not.toMatch(
      pattern,
    )
  }
}

test.describe('Critical workflow: Guest voice counts and missing results', () => {
  let unavailable: V3Fixture
  let empty: V3Fixture
  let pending: V3Fixture
  let serious: V3Fixture
  let noExamples: V3Fixture
  let edited: V3Fixture
  let reanalysed: V3Fixture
  const seriousItems = new Map<number, string>()
  const noExampleItems: string[] = []

  test.beforeAll(async () => {
    test.setTimeout(240_000)
    await cleanupE2eData({ organizationId: seedState.organizationId, prefix: PREFIX })
    const make = (label: string) =>
      setUpV3Fixture({ organizationId: seedState.organizationId, prefix: PREFIX, label })

    unavailable = await make('mostly-unavailable')
    await seedMostlyUnavailable(unavailable)

    empty = await make('empty-period')
    await empty.seed.seal(0)

    pending = await make('all-pending')
    // A prior assessment establishes the profile's aggregate. Without one the
    // reader can only report that assessment is starting, even with live jobs.
    await pending.seed.addReview({
      index: 900,
      rating: 4,
      reviewedAt: daysAgo(731),
      sentiment: 'positive',
      mentions: [],
    })
    for (const index of [901, 902, 903]) {
      await pending.seed.addPendingReview({
        index,
        rating: 4,
        reviewedAt: daysAgo(index - 900),
        sentiment: 'positive',
        mentions: [],
      })
    }
    await pending.seed.seal()

    serious = await make('serious-groups')
    await seedSeriousReportGroups(serious)
    for (const report of SERIOUS_REPORTS) {
      seriousItems.set(report.index, await serious.openInboxItem(report.index))
    }
    // A handled report is still a report.
    await closeInboxItemBySourceAuthority({
      organizationId: serious.organizationId,
      inboxItemId: seriousItems.get(seriousReport(2).index) ?? '',
      closeReason: 'external_reply_observed',
    })

    noExamples = await make('no-examples')
    for (const [offset, text] of NO_EXAMPLE_WORDS.entries()) {
      const index = 1001 + offset
      await noExamples.seed.addReview({
        index,
        rating: 2,
        reviewedAt: daysAgo(2 + offset),
        sentiment: 'negative',
        attention: 'high',
        text,
        mentions: [{ ...AIR_CONDITIONING_COMPLAINT, namesPerson: 'team_member' }],
      })
      noExampleItems.push(await noExamples.openInboxItem(index))
    }
    await seedQuietComments(
      noExamples,
      [1010, 1011, 1012, 1013, 1014, 1015, 1016, 1017, 1018],
    )
    await noExamples.seed.seal()

    edited = await make('real-edit')
    reanalysed = await make('reanalysis')
    for (const [fixture, first] of [
      [edited, 1101],
      [reanalysed, 1201],
    ] as const) {
      for (const offset of [0, 1, 2, 3]) {
        await fixture.seed.addReview({
          index: first + offset,
          rating: 2,
          reviewedAt: daysAgo(2 + offset),
          sentiment: 'negative',
          attention: 'high',
          mentions: [AIR_CONDITIONING_COMPLAINT],
        })
      }
      await seedQuietComments(
        fixture,
        Array.from({ length: 8 }, (_, offset) => first + 10 + offset),
      )
      await fixture.seed.seal()
    }
  })

  test.afterAll(async () => {
    test.setTimeout(240_000)
    const failures: unknown[] = []
    for (const each of [
      reanalysed,
      edited,
      noExamples,
      serious,
      pending,
      empty,
      unavailable,
    ]) {
      try {
        await each?.tearDown()
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        'A Guest voice fixture did not tear down cleanly',
      )
    }
  })

  test('one of twelve comments assessed reads the same everywhere, with no all-clear and no praise', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const line = coverageLine({ assessed: 1, total: 12, pending: 0, unavailable: 11 })
    await signIn(
      page,
      unavailable.manager.email,
      unavailable.manager.password,
      BASE_ORIGIN,
    )
    await page.goto(guestVoiceOf(unavailable))
    const main = page.getByRole('main')
    await expect(main).toContainText(line, { timeout: 20_000 })
    // The four ratings with no words are their own count, outside the twelve.
    await expect(main).toContainText(
      /\b4\b[^.\n]*(ratings?|stars?)[^.\n]*(without|no|with no) (words|text|comments?)/iu,
    )
    await waitForHydration(page)
    const shown = await main.innerText()
    expect(shown).not.toMatch(ALL_CLEAR)
    expect(shown).not.toMatch(IN_PROGRESS)
    expect(shown).not.toMatch(CHANGE_CLAIM)
    await expect(page.getByRole('progressbar')).toHaveCount(0)
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
    await expectExplains(page, 'unavailable')
    await assertNoAxeViolations(page, 'Guest voice with eleven unavailable comments')

    await page.getByRole('button', { name: 'Copy team summary' }).click()
    await expect(page.getByRole('button', { name: 'Copied', exact: true })).toBeVisible()
    const note = await page.evaluate(() => navigator.clipboard.readText())
    expect(note).toMatch(line)
    expect(note).toMatch(/\b4\b[^.\n]*(ratings?|stars?)/iu)
    expect(note).not.toMatch(ALL_CLEAR)
    expect(note).not.toMatch(IN_PROGRESS)
    expect(note).not.toMatch(CHANGE_CLAIM)
    expect(note, 'no praise was given, so the summary offers none').not.toMatch(PRAISE)
    expect(note).not.toMatch(/Synthetic review|Synthetic reviewer|https?:/u)

    // Overview, for the same Property and days, says the same.
    await page.goto(`/properties/${unavailable.propertyId}`)
    const voice = sectionUnder(page, 'Customer voice')
    await expect(voice).toContainText(line, { timeout: 20_000 })
    expect(await voice.innerText()).not.toMatch(ALL_CLEAR)
  })

  test('an empty period, pending work and unavailable comments each explain themselves', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await signIn(page, empty.manager.email, empty.manager.password, BASE_ORIGIN)
    await page.goto(guestVoiceOf(empty))
    await expectExplains(page, 'empty')
    expect(await page.getByRole('main').innerText()).not.toMatch(ALL_CLEAR)

    await signIn(page, pending.manager.email, pending.manager.password, BASE_ORIGIN)
    await page.goto(guestVoiceOf(pending))
    await expect(page.getByRole('main')).toContainText(
      coverageLine({ assessed: 0, total: 3, pending: 3, unavailable: 0 }),
      { timeout: 20_000 },
    )
    await expectExplains(page, 'pending')
    expect(await page.getByRole('main').innerText()).not.toMatch(ALL_CLEAR)

    await signIn(
      page,
      unavailable.manager.email,
      unavailable.manager.password,
      BASE_ORIGIN,
    )
    await page.goto(guestVoiceOf(unavailable))
    await expectExplains(page, 'unavailable')
  })

  test.describe('a read that fails', () => {
    test.use({
      extraErrorAllowlist: [
        {
          id: 'guest-voice-read-failure-under-test',
          kind: 'console-error',
          pattern: /status of 500/u,
          pagePattern: '/guests',
          owner: 'ai',
          reason:
            'The journey fails Guest voice reads on purpose to prove the failed-read answer; the browser reports each refused read.',
          expires: '2027-03-17',
        },
      ],
    })

    test('says so, keeps the controls, and recovers on the next read', async ({
      page,
    }) => {
      test.setTimeout(90_000)
      await signIn(
        page,
        unavailable.manager.email,
        unavailable.manager.password,
        BASE_ORIGIN,
      )
      await page.goto(guestVoiceOf(unavailable))
      await expect(page.getByRole('main')).toContainText(
        coverageLine({ assessed: 1, total: 12, pending: 0, unavailable: 11 }),
        { timeout: 20_000 },
      )
      await waitForHydration(page)

      let failing = true
      await page.route('**/_server*/**', async (route) => {
        const request = route.request()
        const names =
          request.url().includes(unavailable.propertyId) ||
          (request.postData() ?? '').includes(unavailable.propertyId)
        if (
          !failing ||
          !names ||
          request.method() !== 'GET' ||
          !request.url().includes('coverage-v1')
        )
          return route.fallback()
        return route.fulfill({ status: 500, contentType: 'text/plain', body: 'failed' })
      })
      const range = page.getByRole('combobox', { name: 'Time range' })
      await range.click()
      await page.getByRole('option', { name: '30 days', exact: true }).click()
      await expectExplains(page, 'failed')
      // A failed read is not an empty period, and claims nothing.
      expect(await page.getByRole('main').innerText()).not.toMatch(ALL_CLEAR)
      // The shared controls stay: the range can still be changed, and the next read works.
      await expect(range).toBeEnabled()
      failing = false
      await range.click()
      await page.getByRole('option', { name: '90 days', exact: true }).click()
      await expect(page.getByRole('main')).toContainText(
        coverageLine({ assessed: 1, total: 12, pending: 0, unavailable: 11 }),
        { timeout: 20_000 },
      )
      await expect(page.getByRole('main')).not.toContainText(EXPLANATION.failed)
    })
  })

  test('every serious report counts once, and the eleventh group is a reveal away with its own detail', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await signIn(page, serious.manager.email, serious.manager.password, BASE_ORIGIN)
    await page.goto(guestVoiceOf(serious))
    const urgent = sectionUnder(page, 'Anything urgent?')
    await expect(urgent).toBeVisible({ timeout: 20_000 })
    // Twelve distinct reports, the handled one among them, in eleven groups.
    await expect(urgent).toContainText(/\b12\b/u)
    const groups = urgent.getByRole('button', { name: /safety|health/iu })
    await expect(groups).toHaveCount(10)
    // These made-up phrases are outside the approved display table. The test
    // identifies a report by its position, reason and exact permitted item.
    await expect(urgent).not.toContainText(/balcony railing|gas smell/iu)
    await waitForHydration(page)

    const reads = watchPropertyReads(page, serious.propertyId)
    const reveal = urgent.getByRole('button', {
      name: /^(Show (1|one) more|Show all)/iu,
    })
    await clickWhenReady(reveal)
    await expect(groups).toHaveCount(11)
    expect(
      reads.count(),
      'the remaining group was already read; no list read again',
    ).toBe(0)
    reads.stop()

    // The eleventh: its reason, its one report, and a direct link the manager may open.
    const eleventh = seriousReport(10)
    await expect(urgent).not.toContainText(/gas smell/iu)
    await expect(groups.nth(10)).toHaveAccessibleName(/safety/iu)
    await groups.nth(10).click()
    const detail = page.getByRole('dialog')
    await expect(detail.getByText(new RegExp(eleventh.reason, 'iu')).first()).toBeVisible(
      {
        timeout: 20_000,
      },
    )
    await expect(
      detail.getByText(/\b1\b[^.\n]*\b(report|review|customer)\b/iu).first(),
    ).toBeVisible()
    await expect(
      detail.locator(`a[href*="${seriousItems.get(eleventh.index)}"]`).first(),
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(groups.nth(10)).toBeFocused()

    // The first group holds two reports of one reason and issue, and counts only those.
    const first = seriousReport(0)
    await groups.first().click()
    await expect(
      detail.getByText(/\b2\b[^.\n]*\b(reports|reviews|customers)\b/iu).first(),
    ).toBeVisible({
      timeout: 20_000,
    })
    for (const index of [first.index, 412]) {
      await expect(
        detail.locator(`a[href*="${seriousItems.get(index)}"]`).first(),
      ).toBeVisible()
    }
    await page.keyboard.press('Escape')

    // The handled report keeps its group and its link.
    const handled = seriousReport(2)
    await groups.nth(2).click()
    await expect(
      detail.locator(`a[href*="${seriousItems.get(handled.index)}"]`).first(),
    ).toBeVisible({ timeout: 20_000 })
    await assertNoAxeViolations(page, 'Guest voice serious report detail')
  })

  test('with no quotable words, the counts, dates, ratings and links all remain', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const traffic = watchResponseText(page)
    await signIn(page, noExamples.manager.email, noExamples.manager.password, BASE_ORIGIN)
    await page.goto(guestVoiceOf(noExamples))
    const complaint = page
      .getByRole('button', { name: /Air conditioning.*3 reviews/u })
      .first()
    await expect(complaint).toBeVisible({ timeout: 20_000 })
    await complaint.click()
    const detail = page.getByRole('dialog')
    for (const itemId of noExampleItems) {
      await expect(detail.locator(`a[href*="${itemId}"]`).first()).toBeVisible({
        timeout: 20_000,
      })
    }
    await expect(detail.getByText(/★|stars?/u).first()).toBeVisible()
    await expect(
      detail
        .getByText(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}\b/u)
        .first(),
    ).toBeVisible()
    await expect(detail.locator('blockquote')).toHaveCount(0)
    await waitForHydration(page)
    await expectWordsWithheld(page, traffic, [
      ...NO_EXAMPLE_WORDS,
      'Ashdown',
      'Vantongeren',
      'Mabbitt',
    ])
    traffic.stop()
  })

  test('a guest’s real edit is pending until analysed again, and its new words are withheld', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const edit = {
      index: 1102,
      sequence: 1150,
      sourceRevision: 2,
      rating: 1,
      reviewedAt: daysAgo(3),
      sentiment: 'negative',
      attention: 'high',
      text: EDITED_WORDS,
      mentions: [AIR_CONDITIONING_COMPLAINT],
    } as const
    await signIn(page, edited.manager.email, edited.manager.password, BASE_ORIGIN)
    await page.goto(guestVoiceOf(edited))
    const main = page.getByRole('main')
    await expect(main).toContainText(
      coverageLine({ assessed: 12, total: 12, pending: 0, unavailable: 0 }),
      { timeout: 20_000 },
    )

    await edited.seed.editReview(edit)
    const traffic = watchResponseText(page)
    await page.reload()
    // The edited comment is one comment still, now waiting for its new reading.
    await expect(main).toContainText(
      coverageLine({ assessed: 11, total: 12, pending: 1, unavailable: 0 }),
      { timeout: 20_000 },
    )
    await expect(main).toContainText(/provisional/iu)
    await waitForHydration(page)
    await expectWordsWithheld(page, traffic, [EDITED_WORDS])
    traffic.stop()

    await edited.seed.settle(edit)
    await page.reload()
    await expect(main).toContainText(
      coverageLine({ assessed: 12, total: 12, pending: 0, unavailable: 0 }),
      { timeout: 20_000 },
    )
    await expect(main).not.toContainText(/provisional/iu)
    // Still four complaints: the edit replaced its reading, it did not add one.
    await expect(
      page.getByRole('button', { name: /Air conditioning.*4 reviews/u }).first(),
    ).toBeVisible()
  })

  test('a reanalysis of unchanged words moves the count without a new or pending comment', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await signIn(page, reanalysed.manager.email, reanalysed.manager.password, BASE_ORIGIN)
    await page.goto(guestVoiceOf(reanalysed))
    await expect(
      page.getByRole('button', { name: /Air conditioning.*4 reviews/u }).first(),
    ).toBeVisible({ timeout: 20_000 })

    await reanalysed.seed.reanalyze({
      index: 1204,
      sequence: 1250,
      rating: 2,
      reviewedAt: daysAgo(5),
      sentiment: 'negative',
      attention: 'high',
      mentions: [
        mentionOf({
          topic: 'facilities_equipment',
          polarity: 'negative',
          thing: 'wifi',
          issue: 'slow',
        }),
      ],
    })
    await page.reload()
    await expect(
      page.getByRole('button', { name: /Air conditioning.*3 reviews/u }).first(),
    ).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('main')).toContainText(
      coverageLine({ assessed: 12, total: 12, pending: 0, unavailable: 0 }),
    )
  })
})
