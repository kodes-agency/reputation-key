// H check-in and live detail journeys over synthetic dated v3 facts, and the owner's
// first and third Guest voice acceptance journeys (#1020, #1025):
//
//   1. A small property's one assessed comment reports a health risk and names no issue.
//      Overview and the concern's detail both count one report and give the same reason,
//      and the manager reaches its Inbox item; a reply and a Low priority keep that link.
//   3. A manager removes a mention that named a person. The review still supports another
//      finding, which keeps counting it, and none of its words reach Guest voice, in what
//      is drawn or in what the server sends the page.
import type { Page } from '@playwright/test'
import { test, expect } from '../../helpers/error-detection'
import { expectPhoneLayout } from '../../helpers/phone-layout'
import { signIn } from '../../helpers/auth'
import { assertNoAxeViolations } from '../../helpers/a11y'
import { clickWhenReady, waitForHydration } from '../../helpers/interaction'
import { requireE2eSeedState } from '../../helpers/seed-state'
import {
  daysAgo,
  expectWordsWithheld,
  LONE_CONCERN,
  mentionOf,
  NAMED_REVIEW,
  NAMED_REVIEW_WORDS,
  OTHER_BREAKFAST_WORDS,
  seedLoneHealthConcern,
  seedNamedPersonPraise,
  seedQuietComments,
  setUpV3Fixture,
  seedSmallCheckIn,
  watchResponseText,
  type V3Fixture,
} from '../../helpers/ai-v3-fixtures'
import { cleanupE2eData } from '../../helpers/fixture-cleanup'
import {
  closeInboxItemBySourceAuthority,
  seedPublishedReply,
} from '../../helpers/fixture-inbox-seeds'
import {
  findOutboxEvents,
  getInboxItemById,
  getNotificationsForUser,
} from '../../helpers/fixture-reads'
import { waitFor } from '../../helpers/wait-for'

const PREFIX = 'e2e-gv3-'
/** Its own prefix: tearing down a fixture clears every row under its prefix. */
const URGENT_PREFIX = 'e2e-gv3u-'
const BASE_ORIGIN = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const seedState = requireE2eSeedState()
/** Where Overview keeps Guest voice: the section under its own heading. */
const OVERVIEW_GUEST_VOICE = 'Customer voice'

const AIR_CONDITIONING = mentionOf({
  topic: 'facilities_equipment',
  polarity: 'negative',
  thing: 'air conditioning',
  issue: 'not working',
  sentences: [1],
})
const BREAKFAST = mentionOf({
  topic: 'food_drink',
  polarity: 'positive',
  thing: 'breakfast',
  issue: 'fresh',
  sentences: [1],
})
const STAFF_PRAISE = mentionOf({
  topic: 'staff_service',
  polarity: 'positive',
  strength: 'strong',
  namesPerson: 'team_member',
  sentences: [1],
})
const RAILING = mentionOf({
  topic: 'safety',
  polarity: 'negative',
  strength: 'strong',
  thing: 'balcony railing',
  issue: 'loose',
  sentences: [1],
})

/** A review the shared fixture holds as a serious complaint; no journey changes it. */
const LATE_URGENT_REVIEW = 12

function allFourReviews(page: Page) {
  return page
    .getByRole('dialog')
    .getByRole('link', { name: 'View 4 reviews in Inbox' })
    .first()
}

async function seedReviews(fixture: V3Fixture): Promise<void> {
  const { seed } = fixture
  for (const index of [1, 2, 3, 4]) {
    await seed.addReview({
      index,
      rating: 2,
      reviewedAt: daysAgo(index),
      sentiment: 'negative',
      attention: index === 1 ? 'urgent' : 'high',
      urgentReason: index === 1 ? 'health' : undefined,
      mentions: [AIR_CONDITIONING],
    })
  }
  for (const index of [5, 6, 7]) {
    await seed.addReview({
      index,
      rating: 5,
      reviewedAt: daysAgo(index),
      sentiment: 'positive',
      mentions: [BREAKFAST],
    })
  }
  await seed.addReview({
    index: 8,
    rating: 5,
    reviewedAt: daysAgo(8),
    sentiment: 'positive',
    mentions: [STAFF_PRAISE],
  })
  for (const index of [9, 10, 11]) {
    await seed.addReview({
      index,
      rating: 4,
      reviewedAt: daysAgo(index * 10),
      sentiment: 'neutral',
      mentions: [],
    })
  }
  await seed.addReview({
    index: LATE_URGENT_REVIEW,
    rating: 1,
    reviewedAt: daysAgo(0),
    sentiment: 'negative',
    attention: 'high',
    mentions: [RAILING],
  })
  await seed.seal()
}

test.describe('Critical workflow: Guest voice 2.0 and the Inbox reading, v3 analyses', () => {
  let fixture: V3Fixture
  let small: V3Fixture
  let lone: V3Fixture
  let named: V3Fixture
  let loneItemId = ''
  let namedItemId = ''

  test.beforeAll(async () => {
    test.setTimeout(120_000)
    await cleanupE2eData({ organizationId: seedState.organizationId, prefix: PREFIX })
    fixture = await setUpV3Fixture({
      organizationId: seedState.organizationId,
      prefix: PREFIX,
      label: 'guest-voice',
    })
    await seedReviews(fixture)
    small = await setUpV3Fixture({
      organizationId: seedState.organizationId,
      prefix: PREFIX,
      label: 'small-check-in',
    })
    await seedSmallCheckIn(small)
    for (const index of [101, 102, 103]) await small.openInboxItem(index)
    // The four air conditioning reviews, three breakfast reviews and the serious complaint are in the Inbox.
    let handled = ''
    for (const index of [1, 2, 3, 4, 5, 6, 7, LATE_URGENT_REVIEW]) {
      const itemId = await fixture.openInboxItem(index)
      if (index === 4) handled = itemId
    }
    await closeInboxItemBySourceAuthority({
      organizationId: fixture.organizationId,
      inboxItemId: handled,
      closeReason: 'external_reply_observed',
    })
    lone = await setUpV3Fixture({
      organizationId: seedState.organizationId,
      prefix: PREFIX,
      label: 'lone-concern',
    })
    await seedLoneHealthConcern(lone)
    loneItemId = await lone.openInboxItem(LONE_CONCERN)
    named = await setUpV3Fixture({
      organizationId: seedState.organizationId,
      prefix: PREFIX,
      label: 'named-person',
    })
    await seedNamedPersonPraise(named)
    namedItemId = await named.openInboxItem(NAMED_REVIEW)
    for (const offset of OTHER_BREAKFAST_WORDS.keys()) {
      await named.openInboxItem(NAMED_REVIEW + 1 + offset)
    }
  })

  test.afterAll(async () => {
    test.setTimeout(180_000)
    // Each fixture puts the shared AI controls back however the others ended.
    const failures: unknown[] = []
    for (const each of [named, lone, small, fixture]) {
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

  test('a manager reads what to fix first and follows it into the Inbox', async ({
    page,
  }) => {
    await signIn(page, fixture.manager.email, fixture.manager.password, BASE_ORIGIN)
    await page.goto(`/properties/${fixture.propertyId}/guests`)

    for (const question of [
      'Anything urgent?',
      'Are customers happier lately?',
      'What should we fix first?',
      'What are we doing well?',
    ]) {
      await expect(page.getByRole('heading', { name: question })).toBeVisible({
        timeout: 20_000,
      })
    }
    const topics = page.getByRole('region', { name: 'Explore topics' })
    await topics.scrollIntoViewIfNeeded()
    const firstPhoto = topics.locator('img').first()
    await expect(firstPhoto).toHaveAttribute('loading', 'lazy')
    await expect(firstPhoto).toHaveAttribute('alt', '')
    await expect
      .poll(() =>
        firstPhoto.evaluate(
          (node) => node instanceof HTMLImageElement && node.naturalWidth > 0,
        ),
      )
      .toBe(true)
    await topics.getByRole('radio', { name: 'Praise' }).click()
    await expect(topics.getByRole('radio', { name: 'Praise' })).toBeChecked()
    await topics.getByRole('radio', { name: 'Complaints' }).click()
    await expect(page.getByRole('link', { name: /Open the goal/u })).toHaveCount(0)
    await expect(
      page.getByRole('heading', { name: 'Customer voice', level: 1 }),
    ).toBeVisible()
    await assertNoAxeViolations(page, 'Customer voice check-in (desktop)')
    await expectPhoneLayout(page)
    const opener = page
      .getByRole('button', { name: /Air conditioning.*4 reviews/u })
      .first()
    await opener.click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByText('With this issue')).toBeVisible()
    await expect(sheet.getByText('Without it')).toBeVisible()
    await expect(sheet.getByText(/4 reviews complain about it/u)).toBeVisible()
    await expect(sheet.getByRole('link', { name: /-star review from/u })).toHaveCount(3)
    await sheet
      .getByRole('button', { name: /Reported health concern.*1 report/u })
      .click()
    await expect(
      sheet.getByRole('heading', { name: /Reported health concern/u }),
    ).toBeVisible()
    await expect(
      sheet.getByText(/A customer report, not a verified finding/u),
    ).toBeVisible()
    await expectPhoneLayout(page)
    await sheet.getByRole('button', { name: /Back to Air conditioning/u }).click()
    await expect(sheet.getByText('With this issue')).toBeVisible()
    const bookmark = page.url()
    await page.keyboard.press('Escape')
    await expect(opener).toBeFocused()
    await page.goto(bookmark)
    await expect(page.getByRole('dialog').getByText('With this issue')).toBeVisible()
    // The full set includes a fourth review beyond the three examples.
    await clickWhenReady(allFourReviews(page))
    await page.waitForURL(/\/inbox\?/, { timeout: 20_000 })
    await expect(page).toHaveURL(/voice=/u)
    await expect(
      page.getByRole('heading', { name: 'Matching reviews · 4' }),
    ).toBeVisible()
    const inbox = page.getByRole('list', { name: 'Inbox items' })
    await expect(inbox.getByText('Synthetic reviewer')).toHaveCount(4)
    await page.reload()
    await expect(inbox.getByText('Synthetic reviewer')).toHaveCount(4)
    await assertNoAxeViolations(page, 'All four counted reviews in the Inbox')
    const matchingUrl = page.url()
    await page.getByRole('button', { name: 'Find a page or property' }).click()
    const find = page
      .getByRole('dialog', { name: 'Find a page or property' })
      .getByRole('combobox')
    await find.fill('Reviews Inbox')
    await find.press('Enter')
    await expect(find).toBeHidden()
    await expect(page).toHaveURL(matchingUrl)
    const primary = page.getByRole('navigation', { name: 'Primary navigation' })
    await primary.getByRole('link', { name: 'Reviews Inbox' }).click()
    await expect(page).toHaveURL(matchingUrl)
    await primary.getByRole('link', { name: 'Settings', exact: true }).click()
    await page.getByRole('link', { name: 'Back to app' }).click()
    await expect(page).toHaveURL(matchingUrl)
    await expect(inbox.getByText('Synthetic reviewer')).toHaveCount(4)
    await page.getByRole('link', { name: 'Back to Customer voice' }).click()
    await expect(page).toHaveURL(/detail=/u)
    await expect(page.getByRole('dialog').getByText('With this issue')).toBeVisible()
  })

  test('Overview opens all four complaints including the one with a reply', async ({
    page,
  }) => {
    await signIn(page, fixture.manager.email, fixture.manager.password, BASE_ORIGIN)
    await page.goto(`/properties/${fixture.propertyId}`)
    await clickWhenReady(
      page.getByRole('link', { name: /Complaints: Air conditioning.*4 reviews/u }),
    )
    const matches = allFourReviews(page)
    await expect(matches).toBeVisible()
    const finding = page.url()
    await clickWhenReady(matches)
    const list = page.getByRole('list', { name: 'Inbox items' })
    await expect(list.getByText('Synthetic reviewer')).toHaveCount(4)
    await page.getByRole('link', { name: 'Back to Customer voice' }).click()
    await expect(page).toHaveURL(finding)
    await expect(matches).toBeVisible()
  })

  test('yesterday’s matching review link reopens the current finding without exposing the queue', async ({
    page,
  }) => {
    await signIn(page, fixture.manager.email, fixture.manager.password, BASE_ORIGIN)
    const propertyPath = `/properties/${fixture.propertyId}/guests`
    await page.goto(`${propertyPath}?range=30d`)
    await waitForHydration(page)
    await clickWhenReady(
      page.getByRole('button', { name: /Air conditioning.*4 reviews/u }).first(),
    )
    const matches = allFourReviews(page)
    await clickWhenReady(matches)
    const list = page.getByRole('list', { name: 'Inbox items' })
    await expect(list.getByText('Synthetic reviewer')).toHaveCount(4)

    await list.getByText('Synthetic reviewer').first().click()
    await expect(page).toHaveURL(/itemId=/u)
    await expect(page.getByRole('region', { name: 'Conversation' })).toBeVisible()

    // Keep even the authorized selection. Only the local calendar has advanced.
    const expired = new URL(page.url())
    const voice = expired.searchParams.get('voice')
    if (!voice) throw new Error('Missing matching review scope')
    expired.searchParams.set(
      'voice',
      voice.replace(/\d{4}-\d{2}-\d{2}/gu, (day) => {
        const date = new Date(`${day}T00:00:00Z`)
        date.setUTCDate(date.getUTCDate() - 1)
        return date.toISOString().slice(0, 10)
      }),
    )
    await page.goto(expired.toString())
    const reopen = page.getByRole('link', { name: 'Reopen Customer voice' })
    await expect(reopen).toBeVisible()
    await expect(page).not.toHaveURL(/itemId=/u)
    await expect(page).toHaveURL(/voice=/u)
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
    await expect(list).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Conversation' })).toHaveCount(0)
    await assertNoAxeViolations(page, 'Unavailable matching reviews')
    await clickWhenReady(reopen)
    await expect(page.getByRole('dialog').getByText('With this issue')).toBeVisible()
    const refreshed = new URL(page.url())
    expect(refreshed.pathname).toBe(propertyPath)
    expect(refreshed.searchParams.get('range')).toBe('30d')
    expect(refreshed.searchParams.has('voice')).toBe(false)
    expect(refreshed.searchParams.has('itemId')).toBe(false)
    await clickWhenReady(matches)
    await expect(list.getByText('Synthetic reviewer')).toHaveCount(4)
  })

  test('the page holds together on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page, fixture.manager.email, fixture.manager.password, BASE_ORIGIN)
    await page.goto(`/properties/${fixture.propertyId}/guests`)

    await expect(
      page.getByRole('heading', { name: 'What should we fix first?' }),
    ).toBeVisible({
      timeout: 20_000,
    })
    await expect(page.getByRole('button', { name: 'See each month' })).toBeVisible()
    await page.getByRole('button', { name: 'See each month' }).click()
    const months = page.getByRole('group', { name: /Monthly ratings/u })
    await months.focus()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('End')
    await page.getByRole('combobox', { name: 'Time range' }).click()
    await page.getByRole('option', { name: '30 days', exact: true }).click()
    await expect(page).toHaveURL(/range=30d/u)
    await expect(
      page.getByRole('heading', { name: 'What should we fix first?' }),
    ).toBeVisible()
    await page
      .getByRole('button', { name: /Air conditioning.*4 reviews/u })
      .first()
      .click()
    await page
      .getByRole('dialog')
      .locator('[data-slot="guest-voice-detail-body"]')
      .evaluate((element) => {
        element.scrollTop = element.scrollHeight
      })
    const footer = page.getByRole('dialog').locator('[data-slot="sheet-footer"]')
    const action = footer.getByRole('link', {
      name: 'View 4 reviews in Inbox',
    })
    await expect(action.locator('svg')).toHaveAttribute('stroke', 'currentColor')
    await clickWhenReady(action)
    await expect(
      page.getByRole('heading', { name: 'Matching reviews · 4' }),
    ).toBeVisible()
    await expectPhoneLayout(page)
    await page.getByRole('link', { name: 'Back to Customer voice' }).click()
    await expect(page).toHaveURL(/range=30d/u)
    await expect(page.getByRole('dialog').getByText('With this issue')).toBeVisible()
    await page.keyboard.press('Escape')
    const reflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(
      reflow.scrollWidth,
      `Guest voice scrolls sideways at 390px: scrollWidth ${reflow.scrollWidth} > clientWidth ${reflow.clientWidth}`,
    ).toBeLessThanOrEqual(reflow.clientWidth + 8)
    await assertNoAxeViolations(page, 'Guest voice 2.0 (phone)')
  })

  test('small properties keep serious concerns above three safe previews', async ({
    page,
  }) => {
    await signIn(page, small.manager.email, small.manager.password, BASE_ORIGIN)
    await page.goto(`/properties/${small.propertyId}/guests`)
    await expect(page.getByRole('heading', { name: 'Anything urgent?' })).toBeVisible({
      timeout: 20_000,
    })
    await expect(page.getByText('Not enough comments to spot patterns yet')).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'What are customers saying?' }),
    ).toBeVisible()
    await expect(
      page.getByRole('link', { name: 'Search this period in the Inbox', exact: true }),
    ).toHaveCount(1)
    await expect(page.getByRole('main')).toContainText('6 of 6 comments assessed')
    await expect(page.getByRole('link', { name: /-star review from/u })).toHaveCount(3)
    await expect(
      page.getByRole('heading', { name: 'What should we fix first?' }),
    ).toHaveCount(0)
    await expect(
      page.getByRole('link', { name: 'Invite customers to review' }),
    ).toBeVisible()
    await assertNoAxeViolations(page, 'Small Guest voice with a concern')
  })

  test('topic sheets and missing targets are honest, and range changes clear detail', async ({
    page,
  }) => {
    await signIn(page, fixture.manager.email, fixture.manager.password, BASE_ORIGIN)
    await page.goto(`/properties/${fixture.propertyId}/guests?detail=topic:food_drink`)
    await expect(page.getByRole('dialog').getByText('What customers liked')).toBeVisible({
      timeout: 20_000,
    })
    await clickWhenReady(
      page
        .getByRole('dialog')
        .getByRole('link', { name: 'View 3 reviews in Inbox' })
        .first(),
    )
    await expect(
      page.getByRole('heading', { name: 'Matching reviews · 3' }),
    ).toBeVisible()
    await page.getByRole('link', { name: 'Back to Customer voice' }).click()
    await expect(page.getByRole('dialog').getByText('What customers liked')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('combobox', { name: 'Time range' }).click()
    await page.getByRole('option', { name: '30 days', exact: true }).click()
    await expect(page).toHaveURL(/range=30d/u)
    await expect(page).not.toHaveURL(/detail=/u)
    await page.goto(
      `/properties/${fixture.propertyId}/guests?detail=issue:00000000-0000-4000-8000-000000000000:praise`,
    )
    await expect(
      page
        .getByRole('dialog')
        .getByText(
          'This result is no longer in the updated figures for this property and period.',
        ),
    ).toBeVisible()
  })

  test('copy summary uses product topics and counts, with no guest words', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await signIn(page, fixture.manager.email, fixture.manager.password, BASE_ORIGIN)
    await page.goto(`/properties/${fixture.propertyId}/guests`)
    await waitForHydration(page)
    await clickWhenReady(page.getByRole('button', { name: 'Copy team summary' }))
    await expect(page.getByRole('button', { name: 'Copied', exact: true })).toBeVisible()
    const note = await page.evaluate(() => navigator.clipboard.readText())
    expect(note).toContain('Customer voice ·')
    expect(note).toContain('What to work on: Facilities and equipment — 4 reviews.')
    expect(note).not.toMatch(/Synthetic reviewer|air conditioning|team_member|https?:/u)
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await assertNoAxeViolations(page, 'Guest voice check-in dark')
  })

  test('an Urgent finding raises one content-free alert and the Inbox says why', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    // Its own Property: finding a review Urgent changes what the check-in shows, so the
    // journeys above never read this one.
    await cleanupE2eData({
      organizationId: seedState.organizationId,
      prefix: URGENT_PREFIX,
    })
    const urgentFixture = await setUpV3Fixture({
      organizationId: seedState.organizationId,
      prefix: URGENT_PREFIX,
      label: 'urgent-finding',
    })
    try {
      const { manager, organizationId, seed } = urgentFixture
      await seed.addReview({
        index: LATE_URGENT_REVIEW,
        rating: 1,
        reviewedAt: daysAgo(0),
        sentiment: 'negative',
        attention: 'high',
        mentions: [RAILING],
      })
      await seed.seal()
      const itemId = await urgentFixture.openInboxItem(LATE_URGENT_REVIEW)
      const reviewId = urgentFixture.reviewIdOf(LATE_URGENT_REVIEW)

      const urgent = {
        index: LATE_URGENT_REVIEW,
        rating: 1,
        reviewedAt: daysAgo(0),
        sentiment: 'negative',
        attention: 'urgent',
        urgentReason: 'safety',
        mentions: [RAILING],
      } as const
      await seed.reanalyze({ ...urgent, sequence: 13 })

      const alert = await waitFor(
        async () =>
          (await getNotificationsForUser(manager.userId)).find(
            (row) =>
              row.type === 'review.ai_urgent_detected' && row.resource_id === itemId,
          ) ?? null,
        {
          timeoutMs: 90_000,
          description: 'the Urgent alert for the Property’s responsible manager',
        },
      )
      expect(String(alert.title)).toMatch(/^An urgent review needs you/)
      // ADR 0046 r.8: the alert says that an urgent review needs the manager and nothing of
      // why. The reason is read in the app.
      expect(
        JSON.stringify([alert.title, alert.body, alert.payload]),
        'the alert must carry no reason, topic or word of the review',
      ).not.toMatch(/safety|health|discriminat|legal|railing|balcony|loose/i)

      // The same revision found Urgent again is the same alert: one fact, however often it is found.
      await seed.reanalyze({ ...urgent, sequence: 14 })
      const facts = await findOutboxEvents({
        eventType: 'ai.review_analysis.urgent_detected',
        organizationId,
        payloadFragment: reviewId,
      })
      expect(facts).toHaveLength(1)

      await signIn(page, manager.email, manager.password, BASE_ORIGIN)
      await page.goto(`/inbox?itemId=${itemId}`)
      await expect(page.getByText(/The customer reports a risk to safety/)).toBeVisible({
        timeout: 20_000,
      })
      await expect(page.getByRole('list', { name: 'Review topics' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Correct topics' })).toBeVisible()
      await assertNoAxeViolations(page, 'Inbox item with a v3 reading')
    } finally {
      await urgentFixture.tearDown()
    }
  })

  test('one health report with no issue reads the same on Overview and in its detail, and keeps its Inbox link', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    await signIn(page, lone.manager.email, lone.manager.password, BASE_ORIGIN)
    await page.goto(`/properties/${lone.propertyId}`)
    const voice = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: OVERVIEW_GUEST_VOICE }) })
      .last()
    await expect(voice).toBeVisible({ timeout: 20_000 })
    // One report, its reason, though no issue holds it and no pattern can be found yet.
    await expect(
      voice.getByText(/\b1\b[^.\n]*\b(serious|urgent)\b/iu).first(),
    ).toBeVisible()
    await expect(voice.getByText(/health/iu).first()).toBeVisible()

    await clickWhenReady(
      voice.getByRole('link', { name: /health|serious|urgent/iu }).first(),
    )
    await page.waitForURL(new RegExp(`/properties/${lone.propertyId}/guests`, 'u'), {
      timeout: 20_000,
    })
    const detail = page.getByRole('dialog')
    await expect(detail.getByText(/health/iu).first()).toBeVisible({ timeout: 20_000 })
    await expect(
      detail.getByText(/\b1\b[^.\n]*\b(report|review|customer)\b/iu).first(),
    ).toBeVisible()
    const direct = detail.locator(`a[href*="${loneItemId}"]`).first()
    await expect(direct).toBeVisible()
    await assertNoAxeViolations(page, 'Guest voice serious report with no issue')
    const concern = page.url()

    // The manager takes it from here: a Low priority, then a reply, then it is handled.
    await page.goto(`/inbox?itemId=${loneItemId}`)
    await clickWhenReady(page.getByRole('button', { name: /^Priority: / }))
    await page.getByRole('menuitemradio', { name: /^Low/u }).click()
    await waitFor(
      async () => {
        const row = await getInboxItemById(loneItemId)
        return row?.manager_priority === 'low' ? row : null
      },
      { timeoutMs: 10_000, description: 'the manager set the serious report to Low' },
    )
    await seedPublishedReply({
      organizationId: lone.organizationId,
      reviewId: lone.reviewIdOf(LONE_CONCERN),
      text: 'Thank you for telling us; we have looked into it.',
    })
    await closeInboxItemBySourceAuthority({
      organizationId: lone.organizationId,
      inboxItemId: loneItemId,
      closeReason: 'external_reply_observed',
    })

    // Neither the reply nor the priority takes the report or its link away.
    await page.goto(concern)
    await expect(detail.getByText(/health/iu).first()).toBeVisible({ timeout: 20_000 })
    await clickWhenReady(
      detail.getByRole('link', { name: 'View 1 review in Inbox' }).first(),
    )
    await expect(
      page.getByRole('heading', { name: 'Matching reviews · 1' }),
    ).toBeVisible()
    await page.getByRole('link', { name: 'Back to Customer voice' }).click()
    await clickWhenReady(detail.locator(`a[href*="${loneItemId}"]`).first())
    await page.waitForURL(new RegExp(`itemId=${loneItemId}`, 'u'), { timeout: 20_000 })
    await expect(page.getByText('Synthetic reviewer').first()).toBeVisible({
      timeout: 20_000,
    })

    await page.goto(`/properties/${lone.propertyId}`)
    await expect(
      voice.getByText(/\b1\b[^.\n]*\b(serious|urgent)\b/iu).first(),
    ).toBeVisible({
      timeout: 20_000,
    })
  })

  test('removing a mention that named a person keeps the review counted and its words off Guest voice', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const traffic = watchResponseText(page)
    await signIn(page, named.manager.email, named.manager.password, BASE_ORIGIN)
    await page.goto(`/properties/${named.propertyId}/guests`)
    const breakfast = page.getByRole('button', { name: /Breakfast.*3 reviews/u }).first()
    await expect(breakfast).toBeVisible({ timeout: 20_000 })
    await waitForHydration(page)
    await breakfast.click()
    const detail = page.getByRole('dialog')
    await expect(detail.locator(`a[href*="${namedItemId}"]`).first()).toBeVisible()
    await waitForHydration(page)
    await expectWordsWithheld(page, traffic, [NAMED_REVIEW_WORDS, 'Quillfeather'])

    // The manager says the staff mention, the one that named someone, is not right.
    traffic.stop()
    await page.goto(`/inbox?itemId=${namedItemId}`)
    const topics = page.getByRole('list', { name: 'Review topics' })
    await expect(topics).toBeVisible({ timeout: 20_000 })
    await clickWhenReady(page.getByRole('button', { name: 'Correct topics' }))
    const correction = page.getByRole('dialog')
    await clickWhenReady(
      correction
        .getByRole('button', { name: /^More actions for .*(staff|team|service)/iu })
        .first(),
    )
    await page.getByRole('menuitem', { name: 'Remove topic' }).click()
    await clickWhenReady(
      correction.getByRole('button', { name: /^(Save|Done|Apply|Confirm)/u }).first(),
    )
    await expect(topics.getByText(/staff|team/iu)).toHaveCount(0, { timeout: 15_000 })

    // Back on Guest voice: still three reviews for fresh breakfast, the corrected review
    // among them with its date, rating and direct link, and none of its words, though the
    // mention that named someone is gone (the original flag still holds).
    const after = watchResponseText(page)
    await page.goto(`/properties/${named.propertyId}/guests`)
    const stillBreakfast = page
      .getByRole('button', { name: /Breakfast.*3 reviews/u })
      .first()
    await expect(stillBreakfast).toBeVisible({ timeout: 20_000 })
    await waitForHydration(page)
    await stillBreakfast.click()
    await expect(detail.locator(`a[href*="${namedItemId}"]`).first()).toBeVisible()
    await expect(detail.getByText(/★|stars?/u).first()).toBeVisible()
    await waitForHydration(page)
    await expectWordsWithheld(page, after, [NAMED_REVIEW_WORDS, 'Quillfeather'])
    await page.keyboard.press('Escape')
    await page.goto(`/properties/${named.propertyId}/guests?detail=topic:staff_service`)
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 20_000 })
    await waitForHydration(page)
    await expectWordsWithheld(page, after, [NAMED_REVIEW_WORDS, 'Quillfeather'])
    after.stop()
  })
})

test.describe('A finding across fresh reads', () => {
  test.use({
    extraErrorAllowlist: [
      {
        id: 'matching-review-access-loss',
        kind: 'console-error',
        pattern: /status of 403/u,
        pagePattern: '/inbox',
        owner: 'reputation',
        reason: 'Opening the row must fail after the manager loses the Property grant.',
        expires: '2027-03-17',
      },
    ],
  })

  test('Comment 60 keeps the dates and a revoked grant hides the rows', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const fixture = await setUpV3Fixture({
      organizationId: seedState.organizationId,
      prefix: 'e2e-gv3w-',
      label: 'review-window',
    })
    try {
      for (const index of [1, 2, 3, 4]) {
        await fixture.seed.addReview({
          index,
          rating: 2,
          reviewedAt: daysAgo(index === 4 ? 40 : index),
          sentiment: 'negative',
          mentions: [AIR_CONDITIONING],
        })
        await fixture.openInboxItem(index)
      }
      const quiet = Array.from({ length: 56 }, (_, i) => i + 5)
      await seedQuietComments(fixture, quiet)
      await fixture.seed.seal()
      await signIn(page, fixture.manager.email, fixture.manager.password, BASE_ORIGIN)
      await page.goto(`/properties/${fixture.propertyId}`)
      const name = /Complaints: Air conditioning.*4 reviews/u
      const chip = page.getByRole('link', { name })
      await expect(chip).toBeVisible()
      const href = await chip.getAttribute('href')
      if (!href) throw new Error('Missing complaint link')
      const dates = new URL(href, BASE_ORIGIN).searchParams.get('dates')
      await seedQuietComments(fixture, [61])
      await fixture.seed.seal()
      await page.goto(href)
      await clickWhenReady(allFourReviews(page))
      const rows = page.getByText('Synthetic reviewer')
      await expect(rows).toHaveCount(4)
      const voice = JSON.parse(new URL(page.url()).searchParams.get('voice') ?? 'null')
      expect(voice.range).toBe('90d')
      const { startLocalDate, endLocalDate } = voice
      expect(JSON.parse(dates ?? 'null')).toEqual({ startLocalDate, endLocalDate })
      const back = page.getByRole('link', { name: 'Back to Customer voice' })
      const url = new URL((await back.getAttribute('href')) ?? '', BASE_ORIGIN)
      expect(url.searchParams.get('dates')).toBe(dates)
      await fixture.revokeManagerAccess()
      await rows.first().click()
      const reopen = page.getByRole('link', { name: 'Reopen Customer voice' })
      await expect(reopen).toBeVisible()
      await expect(page).not.toHaveURL(/itemId=/u)
      await expect(rows).toHaveCount(0)
      await expect(page.getByRole('region', { name: 'Conversation' })).toHaveCount(0)
    } finally {
      await fixture.tearDown()
    }
  })
})
