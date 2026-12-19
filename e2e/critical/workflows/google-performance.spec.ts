// Local-sandbox acceptance for live property-level Google Business Profile
// Performance. The browser and direct server-function probes use the real
// authorization, provider gateway, parser, lease, and Dashboard composition.

import { test, expect } from '../../helpers/error-detection'
import { expectNoHorizontalOverflow, expectPhoneLayout } from '../../helpers/phone-layout'
import { signIn } from '../../helpers/auth'
import { requireE2eSeedState } from '../../helpers/seed-state'
import {
  gbpStubControl,
  type StubKeywordMonths,
  type StubScope,
} from '../../fixtures/gbp-stub'
import type { PropertyGooglePerformanceResultV2 } from '../../../src/shared/google-contracts/google-performance-report-contract'
import type { PropertyGoogleSearchWordsResultV1 } from '../../../src/shared/google-contracts/google-search-words-contract'
import { callServerFn, callServerFnGet } from '../../helpers/server-fn'
import { cleanupE2eData } from '../../helpers/fixture-cleanup'
import { e2eRunId } from '../../helpers/fixture-db'
import {
  getUserByEmail,
  seedGoogleConnection,
  seedProperty,
} from '../../helpers/fixture-seeds'
import { waitFor } from '../../helpers/wait-for'

const PREFIX = 'e2e-perf-'
const seed = requireE2eSeedState()
const ACCOUNT = `${PREFIX}${e2eRunId}`
const ACCOUNT_NAME = `accounts/${ACCOUNT}`
const LOCATION_ID = `location-${e2eRunId}`
const LOCATION_NAME = `${ACCOUNT_NAME}/locations/${LOCATION_ID}`
const SERVER_FILE = 'src/contexts/integration/server/google-performance.ts'

const METRICS = [
  ['BUSINESS_IMPRESSIONS_DESKTOP_MAPS', 100],
  ['BUSINESS_IMPRESSIONS_DESKTOP_SEARCH', 60],
  ['BUSINESS_IMPRESSIONS_MOBILE_MAPS', 150],
  ['BUSINESS_IMPRESSIONS_MOBILE_SEARCH', 90],
  ['MESSAGING_CLICKS', 3],
  ['BUSINESS_DIRECTION_REQUESTS', 5],
  ['CALL_CLICKS', 7],
  ['WEBSITE_CLICKS', 11],
  ['BUSINESS_BOOKINGS', 2],
  ['BUSINESS_FOOD_MENU_CLICKS', 1],
] as const

type PerformanceFixtureMode =
  | 'complete'
  | 'partial'
  | 'zero'
  | 'quiet_website'
  | 'no_data'

// The stub answers every read with these days, ending yesterday: the last 30
// carry two more of each figure, so a 28-day window against the 28 before reads
// 364 website taps against 312.
const STUB_DAYS = 120
const STEP_FROM_DAY = 90
const PARTIAL_DAY = 115

/** Google adds a month's search words up to this many days into the next month. */
const GOOGLE_LAG_DAYS = 5

function propertyLocalDate(offsetDays: number): Readonly<{
  year: number
  month: number
  day: number
}> {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const parts = Object.fromEntries(
    formatter
      .formatToParts(new Date())
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  )
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + offsetDays))
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  }
}

function performanceResponse(mode: PerformanceFixtureMode): unknown {
  if (mode === 'no_data') return { multiDailyMetricTimeSeries: [] }
  const dates = Array.from({ length: STUB_DAYS }, (_, index) =>
    propertyLocalDate(index - STUB_DAYS),
  )
  return {
    multiDailyMetricTimeSeries: [
      {
        dailyMetricTimeSeries: METRICS.map(([dailyMetric, base], metricIndex) => ({
          dailyMetric,
          timeSeries: {
            datedValues: dates
              .filter((_, dayIndex) =>
                mode === 'partial' && metricIndex === 0 ? dayIndex !== PARTIAL_DAY : true,
              )
              .map((date, dayIndex) => ({
                date,
                ...(mode === 'zero' ||
                (mode === 'quiet_website' && dailyMetric === 'WEBSITE_CLICKS')
                  ? {}
                  : { value: String(base + (dayIndex >= STEP_FROM_DAY ? 2 : 0)) }),
              })),
          },
        })),
      },
    ],
  }
}

/** `YYYY-MM` of the last whole month in the Property's calendar, and the one before. */
function searchWordMonths(): Readonly<{ latest: string; before: string }> {
  const today = propertyLocalDate(0)
  const month = (back: number) => {
    const first = new Date(Date.UTC(today.year, today.month - 1 - back, 1))
    return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}`
  }
  return { latest: month(1), before: month(2) }
}

// Five searches with a count, so the page counts people: one uses the Property's
// name, one names its town, two ask for something specific, one for a kind of
// place; "quiet inn" is under Google's line and has no count. The month before
// lists one search this month does not.
function searchWordsFixture(): StubKeywordMonths {
  const { latest, before } = searchWordMonths()
  return {
    [latest]: [
      { keyword: `e2e performance hotel ${e2eRunId}`, value: 80 },
      { keyword: 'hotels near the harbor', value: 120 },
      { keyword: 'hotels in port ellis', value: 60 },
      { keyword: 'pet friendly hotels', value: 40 },
      { keyword: 'cheap rooms', value: 30 },
      { keyword: 'quiet inn', threshold: 15 },
    ],
    [before]: [
      { keyword: 'hotels near the harbor', value: 60 },
      { keyword: 'cheap rooms', value: 30 },
      { keyword: 'old hotel deals', value: 22 },
    ],
  }
}

function providerScope(
  mode: PerformanceFixtureMode = 'complete',
  keywords: StubKeywordMonths = searchWordsFixture(),
): StubScope {
  return {
    account: {
      name: ACCOUNT_NAME,
      accountName: `E2E Performance account ${e2eRunId}`,
      role: 'OWNER',
    },
    locations: [{ name: LOCATION_NAME, title: `E2E Performance Hotel ${e2eRunId}` }],
    reviews: {},
    performance: {
      [LOCATION_NAME]: { response: performanceResponse(mode) },
    },
    keywords: { [LOCATION_NAME]: keywords },
  }
}

async function seedPerformanceProperty(): Promise<{ propertyId: string }> {
  await gbpStubControl.reset()
  await gbpStubControl.putScope(providerScope())

  const admin = await getUserByEmail(seed.email)
  expect(admin).toBeTruthy()
  const { connectionId } = await seedGoogleConnection({
    organizationId: seed.organizationId,
    connectedBy: admin!.id,
    googleSubject: ACCOUNT,
  })
  const { propertyId } = await seedProperty({
    organizationId: seed.organizationId,
    name: `E2E Performance Hotel ${e2eRunId}`,
    slug: `${PREFIX}${e2eRunId}`,
    address: '1 Pier St, Port Ellis, ME, 04107',
    googlePrimaryCategory: 'Hotel',
    googleBinding: {
      connectionId,
      accountId: ACCOUNT,
      locationId: LOCATION_ID,
    },
  })
  return { propertyId }
}
function assertNoProviderIdentifiers(value: unknown): void {
  const serialized = JSON.stringify(value)
  expect(serialized).not.toContain('accounts/')
  expect(serialized).not.toContain('/locations/')
  expect(serialized).not.toContain(LOCATION_ID)
}

async function getPerformance(
  page: Parameters<typeof callServerFn>[0],
  propertyId: string,
): Promise<PropertyGooglePerformanceResultV2> {
  return callServerFnGet<PropertyGooglePerformanceResultV2>(page, {
    file: SERVER_FILE,
    exportName: 'getPropertyGooglePerformance',
    data: { propertyId, period: '28d', compare: 'previous' },
  })
}

function metricOf(ready: ReadyPerformance, key: string) {
  const metric = ready.data.metrics.find((entry) => entry.key === key)
  expect(metric, `metric ${key}`).toBeTruthy()
  return metric!
}

/** `YYYY-MM` of the last whole month, in the Property's calendar. */
function lastWholeMonth(): Readonly<{ period: string; label: string }> {
  const today = propertyLocalDate(0)
  const first = new Date(Date.UTC(today.year, today.month - 2, 1))
  const period = `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}`
  const label = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(first)
  return { period, label }
}

// The production gateway allows four Performance requests per endpoint-second,
// so a call straight after another may be answered by the limiter instead of the
// provider: ask again until the provider's own answer arrives.
async function expectPerformanceAnswer(
  page: Parameters<typeof callServerFn>[0],
  propertyId: string,
  expected: PropertyGooglePerformanceResultV2,
): Promise<void> {
  await expect
    .poll(() => getPerformance(page, propertyId), {
      timeout: 10_000,
      intervals: [250],
      message: 'the provider answer reaches the Performance read',
    })
    .toEqual(expected)
}

type ReadyPerformance = Extract<PropertyGooglePerformanceResultV2, { status: 'ready' }>

// Waits for a ready answer that shows the scope the journey has just put on the
// provider, so an earlier scope's snapshot or a limiter answer is never read as it.
async function waitForReadyPerformance(
  page: Parameters<typeof callServerFn>[0],
  propertyId: string,
  shows: (ready: ReadyPerformance) => boolean = () => true,
): Promise<ReadyPerformance> {
  return waitFor(
    async () => {
      const result = await getPerformance(page, propertyId)
      return result.status === 'ready' && shows(result) ? result : null
    },
    {
      timeoutMs: 10_000,
      intervalMs: 250,
      description: 'Performance capability snapshot refresh',
    },
  )
}

test.describe('Critical workflow: live Google Performance', () => {
  test.beforeEach(async () => {
    await cleanupE2eData({ organizationId: seed.organizationId, prefix: PREFIX })
  })

  test('renders a live report and retains it when a manual refresh fails', async ({
    page,
  }) => {
    const { propertyId } = await seedPerformanceProperty()
    await signIn(page)

    const initial = await waitForReadyPerformance(page, propertyId)
    expect(initial.data.period).toMatchObject({
      key: '28d',
      kind: 'preset',
      compare: 'previous',
      timezone: 'America/New_York',
    })
    expect(metricOf(initial, 'website').current.total).toBe(364)
    expect(metricOf(initial, 'website').comparison?.total).toBe(312)
    expect(metricOf(initial, 'website').change).toMatchObject({
      basis: 'all_days',
      diff: 52,
    })
    expect(initial.data.comparison).toMatchObject({ kind: 'previous', status: 'ready' })
    expect(initial.data.sourceHealth.state).toBe('ready')
    expect(initial.data.contentTtlSeconds).toBe(900)
    assertNoProviderIdentifiers(initial)

    const callsBeforeRenewal = await gbpStubControl.calls({
      method: 'GET',
      pathPrefix: `v1/locations/${LOCATION_ID}:fetchMultiDailyMetricsTimeSeries`,
    })
    const renewed = await callServerFn<
      | Readonly<{ ok: true; lease: { leaseRef: string; leaseExpiresAt: string } }>
      | Readonly<{ ok: false }>
    >(page, {
      file: SERVER_FILE,
      exportName: 'renewPropertyGooglePerformanceLease',
      data: {
        propertyId,
        leaseRef: initial.data.authorizationLease.leaseRef,
      },
    })
    expect(renewed.ok).toBe(true)
    expect(
      await gbpStubControl.calls({
        method: 'GET',
        pathPrefix: `v1/locations/${LOCATION_ID}:fetchMultiDailyMetricsTimeSeries`,
      }),
    ).toHaveLength(callsBeforeRenewal.length)

    // The report has its own page, with its own period and comparison in the
    // address (`?period=`, `?compare=`); `?range=` is no longer read. Comparing
    // is off unless the address asks for it.
    await page.goto(`/properties/${propertyId}/google`)
    await expect(
      page.getByRole('heading', { name: 'Google Business Profile', level: 1 }),
    ).toBeVisible()
    const performanceRegion = page.getByRole('main')
    await expect(performanceRegion).toBeVisible()
    await expectPhoneLayout(page)
    await expect(performanceRegion.getByText('How many saw your profile?')).toBeVisible()
    await expect(performanceRegion.getByText('What did they do?')).toBeVisible()
    await expect(performanceRegion.getByText('How do they find you?')).toBeVisible()
    await expect(
      performanceRegion.getByText('364', { exact: true }).first(),
    ).toBeVisible()
    await expect(performanceRegion.getByText(/Updated/).first()).toBeVisible()
    await expect(
      performanceRegion.getByText(/Google (data|checked) through/).first(),
    ).toBeVisible()

    await gbpStubControl.setPerformanceBehavior(LOCATION_NAME, {
      mode: 'status',
      status: 503,
    })
    // Refresh is an icon button beside the freshness mark; its accessible name
    // carries what the icon cannot say.
    await performanceRegion
      .getByRole('button', { name: 'Refresh from Google', exact: true })
      .click()
    await expect(performanceRegion.getByText(/still the ones for/)).toBeVisible()
    await expect(
      performanceRegion.getByText('364', { exact: true }).first(),
    ).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'Google Business Profile', level: 1 }),
    ).toBeVisible()
  })

  test('groups last month’s searches by what people were looking for', async ({
    page,
  }) => {
    const { propertyId } = await seedPerformanceProperty()
    await signIn(page)
    const month = lastWholeMonth()

    // The poll's own answer is the one asserted: another read would spend the
    // gateway's per-second allowance and could be answered by the limiter.
    let words: PropertyGoogleSearchWordsResultV1 | null = null
    await expect
      .poll(
        async () => {
          const result = await callServerFnGet<PropertyGoogleSearchWordsResultV1>(page, {
            file: SERVER_FILE,
            exportName: 'getPropertyGoogleSearchWords',
            data: { propertyId },
          })
          const answered =
            result.status === 'ready' && result.data.comparison === 'available'
          words = answered ? result : null
          return answered
        },
        { timeout: 10_000, intervals: [500] },
      )
      .toBe(true)
    expect(words).not.toBeNull()
    const answer = words as unknown as PropertyGoogleSearchWordsResultV1
    expect(answer.status).toBe('ready')
    if (answer.status === 'ready') {
      expect(answer.data.month).toBe(month.period)
      expect(answer.data.comparison).toBe('available')
      expect(answer.data.rows.map((row) => row.keyword)).toEqual([
        'hotels near the harbor',
        `e2e performance hotel ${e2eRunId}`,
        'hotels in port ellis',
        'pet friendly hotels',
        'cheap rooms',
        'quiet inn',
      ])
      // What only the month before listed reaches the page, with no extra read.
      expect(answer.data.comparisonOnlyRows).toEqual([
        { keyword: 'old hotel deals', value: 22, threshold: null },
      ])
    }

    await page.goto(`/properties/${propertyId}/google`)
    const region = page.getByRole('main')
    await expect(region.getByText('What did they search for?')).toBeVisible()
    await expect(region.getByText('Most found you without your name')).toBeVisible()
    await expect(
      region.getByText(
        `${month.label}. Google sends search words once a month, whatever the period.`,
      ),
    ).toBeVisible()
    const groups = region.locator('[data-slot="search-word-group"]')
    await expect(groups).toHaveCount(5)
    await expect(groups.filter({ hasText: 'Your name' })).toContainText('80')
    await expect(groups.filter({ hasText: 'Your area' })).toContainText('60')
    await expect(groups.filter({ hasText: 'Something specific' })).toContainText('70')
    await expect(groups.filter({ hasText: 'Kind of place' })).toContainText('120')
    await expect(
      region.getByText(
        'Google counted people for 5 phrases, 330 in all; someone who typed two is in both. 1 more phrase had fewer than 15 people each.',
      ),
    ).toBeVisible()

    // Every search sits behind a tap, grouped; the small one is not counted.
    await expect(region.locator('[data-slot="search-word-row"]')).toHaveCount(0)
    await region.getByRole('button', { name: 'See every search' }).click()
    await expect(region.locator('[data-slot="search-word-row"]')).toHaveCount(5)
    await expect(
      region.locator('[data-slot="search-word-small"]').getByText('quiet inn'),
    ).toBeVisible()
  })

  test('compares each group over the phrases counted in both months', async ({
    page,
  }) => {
    const { propertyId } = await seedPerformanceProperty()
    await signIn(page)

    await page.goto(`/properties/${propertyId}/google?period=28d&compare=previous`)
    const region = page.getByRole('main')
    await expect(region.getByText('What did they search for?')).toBeVisible()
    await expect(
      region.getByText(
        /On the 2 phrases counted in both months: 150 people now against 90/,
      ),
    ).toBeVisible()
    await region.getByRole('button', { name: "What's new and what moved" }).click()
    await expect(region.getByText(/^New in /)).toBeVisible()
    await expect(region.getByText('Moved most')).toBeVisible()
  })

  test('keeps the list behind "See every search" on a phone', async ({ page }) => {
    const { propertyId } = await seedPerformanceProperty()
    await signIn(page)
    await page.setViewportSize({ width: 320, height: 800 })

    await page.goto(`/properties/${propertyId}/google`)
    const region = page.getByRole('main')
    await expect(region.getByText('What did they search for?')).toBeVisible()
    await expect(region.locator('[data-slot="search-word-group"]')).toHaveCount(5)
    const rows = region.locator('[data-slot="search-word-row"]')
    await expect(rows).toHaveCount(0)
    await region.getByRole('button', { name: 'See every search' }).click()
    await expect(rows.filter({ hasText: 'cheap rooms' })).toBeVisible()
    await expectNoHorizontalOverflow(page)
  })

  test('says search words come monthly without "whatever the period" on that month', async ({
    page,
  }) => {
    const { propertyId } = await seedPerformanceProperty()
    await signIn(page)
    const month = lastWholeMonth()

    await page.goto(`/properties/${propertyId}/google?period=${month.period}`)
    const region = page.getByRole('main')
    await expect(
      region.getByText(`${month.label}. Google sends search words once a month.`, {
        exact: true,
      }),
    ).toBeVisible()
  })

  test('says so when Google lists no search words, or that last month is not in yet', async ({
    page,
  }) => {
    const { propertyId } = await seedPerformanceProperty()
    await gbpStubControl.putScope(providerScope('complete', {}))
    await signIn(page)
    const month = lastWholeMonth()
    const region = page.getByRole('main')

    await page.goto(`/properties/${propertyId}/google?period=${month.period}`)
    if (propertyLocalDate(0).day > GOOGLE_LAG_DAYS) {
      await expect(
        region.getByText(`Google listed no search words for ${month.label}`),
      ).toBeVisible()
      return
    }
    // The first five days of a month are Google's lag: the profile is not at fault.
    await expect(
      region.getByText(/search words aren't in from Google yet \(up to 5 days\)/),
    ).toBeVisible()
    await region.getByRole('button', { name: /^Switch the page to / }).click()
    await expect(page).not.toHaveURL(new RegExp(`period=${month.period}`))
  })

  test('picks a whole month and opens an old month link comparing with the month before', async ({
    page,
  }) => {
    const { propertyId } = await seedPerformanceProperty()
    await signIn(page)
    const month = lastWholeMonth()

    await page.goto(
      `/properties/${propertyId}/google?period=${month.period}&compare=month_before`,
    )
    const region = page.getByRole('main')
    await expect(region.getByText('Is your profile being seen more?')).toBeVisible()
    await expect(region.getByRole('button', { name: month.label })).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`period=${month.period}`))
  })

  test('picks a month to compare with, and opens the same link again', async ({
    page,
  }) => {
    const { propertyId } = await seedPerformanceProperty()
    await signIn(page)
    const month = lastWholeMonth()
    const today = propertyLocalDate(0)
    // Three whole months back: neither the month shown nor the month before it.
    const other = new Date(Date.UTC(today.year, today.month - 4, 1))
    const otherPeriod = `${other.getUTCFullYear()}-${String(other.getUTCMonth() + 1).padStart(2, '0')}`
    const otherLabel = new Intl.DateTimeFormat('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(other)

    await page.goto(
      `/properties/${propertyId}/google?period=${month.period}&compare=month_before`,
    )
    const region = page.getByRole('main')
    await expect(region.getByText('Is your profile being seen more?')).toBeVisible()

    await region.getByRole('combobox', { name: 'Compare with' }).click()
    await page.getByRole('option', { name: 'Pick a month…' }).click()
    const grid = page.getByRole('group', { name: 'Pick a month' })
    // The month being looked at cannot be compared with itself.
    await expect(
      grid.getByRole('button', {
        name: `${month.label}, not available: This is the month you are looking at`,
      }),
    ).toHaveAttribute('aria-disabled', 'true')
    await grid.getByRole('button', { name: otherLabel }).click()

    await expect(page).toHaveURL(new RegExp(`compare=${otherPeriod}`))
    await expect(region.getByText('Is your profile being seen more?')).toBeVisible()
    await expect(region.getByRole('combobox', { name: 'Compare with' })).toContainText(
      otherLabel,
    )

    // The link carries the pair, so it opens the same comparison.
    await page.reload()
    await expect(region.getByText('Is your profile being seen more?')).toBeVisible()
    await expect(region.getByRole('combobox', { name: 'Compare with' })).toContainText(
      otherLabel,
    )

    // A month that cannot be compared with opens the default comparison, still on.
    await page.goto(
      `/properties/${propertyId}/google?period=${month.period}&compare=${month.period}`,
    )
    await expect(region.getByText('Is your profile being seen more?')).toBeVisible()
    await expect(region.getByRole('combobox', { name: 'Compare with' })).toContainText(
      'The month before',
    )
  })

  test('compares with last year, and says so when Google has no figures for those dates', async ({
    page,
  }) => {
    const { propertyId } = await seedPerformanceProperty()
    await signIn(page)

    // The stub's days end a few months back from a year ago: no figures there.
    await page.goto(`/properties/${propertyId}/google?period=28d&compare=last_year`)
    const region = page.getByRole('main')
    // The headline and the sentence under it both say it.
    await expect(region.getByText(/Google has no figures for/).first()).toBeVisible()
    await expect(region.getByText('Is your profile being seen more?')).toBeVisible()

    await region.getByRole('button', { name: 'Previous period' }).click()
    await expect(page).toHaveURL(/compare=previous/)
    await expect(region.getByText(/Google has no figures for/)).toHaveCount(0)
  })

  test('opens with comparing off, and the Compare switch shows the earlier period', async ({
    page,
  }) => {
    const { propertyId } = await seedPerformanceProperty()
    await signIn(page)

    await page.goto(`/properties/${propertyId}/google`)
    const region = page.getByRole('main')
    await expect(region.getByText('How many saw your profile?')).toBeVisible()
    const compare = region.getByRole('switch', { name: 'Compare' })
    await expect(compare).not.toBeChecked()
    await expect(region.getByRole('combobox', { name: 'Compare with' })).toHaveCount(0)
    await expect(region.getByText('Is your profile being seen more?')).toHaveCount(0)
    await expect(page).not.toHaveURL(/compare=/)

    await compare.click()
    await expect(page).toHaveURL(/compare=previous/)
    await expect(region.getByText('Is your profile being seen more?')).toBeVisible()
    await expect(region.getByRole('combobox', { name: 'Compare with' })).toBeVisible()
    await expect(compare).toBeChecked()

    await compare.click()
    await expect(page).not.toHaveURL(/compare=/)
    await expect(region.getByText('How many saw your profile?')).toBeVisible()
  })

  test('opens a ?compare=previous link with comparing on', async ({ page }) => {
    const { propertyId } = await seedPerformanceProperty()
    await signIn(page)

    await page.goto(`/properties/${propertyId}/google?compare=previous`)
    const region = page.getByRole('main')
    await expect(region.getByText('Is your profile being seen more?')).toBeVisible()
    await expect(region.getByRole('switch', { name: 'Compare' })).toBeChecked()
  })

  test('keeps the report on screen, dimmed, while the next period loads', async ({
    page,
  }) => {
    const { propertyId } = await seedPerformanceProperty()
    await signIn(page)

    await page.goto(`/properties/${propertyId}/google`)
    const region = page.getByRole('main')
    await expect(region.getByText('How many saw your profile?')).toBeVisible()

    // Google holds the next answer; the old report must not vanish meanwhile.
    await gbpStubControl.setPerformanceBehavior(LOCATION_NAME, {
      mode: 'delay',
      delayMs: 4_000,
    })
    await region.getByRole('radio', { name: '7 days' }).click()
    await expect(
      region.getByText(/Still showing .* while the last 7 days loads/),
    ).toBeVisible()
    await expect(
      region.getByRole('progressbar', { name: 'Loading from Google' }),
    ).toBeVisible()
    await expect(region.getByText('How many saw your profile?')).toBeVisible()

    await expect(
      region.getByRole('progressbar', { name: 'Loading from Google' }),
    ).toBeHidden({ timeout: 15_000 })
    await expect(page).toHaveURL(/period=7d/)
    await expect(region.getByText(/Loading the last 7 days/)).toBeHidden()
  })

  test('fails provider faults closed and preserves zero/partial semantics', async ({
    page,
  }) => {
    const { propertyId } = await seedPerformanceProperty()
    await signIn(page)

    await gbpStubControl.putScope(providerScope('partial'))
    const partial = await waitForReadyPerformance(
      page,
      propertyId,
      (ready) => ready.data.sourceHealth.state === 'partial',
    )
    expect(partial.data.sourceHealth.state).toBe('partial')
    expect(metricOf(partial, 'views_maps').returned).toBe(true)
    assertNoProviderIdentifiers(partial)

    // A metric Google left out of a day is a true zero; one day of figures in
    // the others keeps the window a report.
    await gbpStubControl.putScope(providerScope('quiet_website'))
    const quiet = await waitForReadyPerformance(
      page,
      propertyId,
      (ready) => metricOf(ready, 'website').current.total === 0,
    )
    expect(metricOf(quiet, 'website').current.total).toBe(0)
    expect(quiet.data.sourceHealth.state).toBe('ready')

    // Every metric zero on every day is Google sending nothing, not a quiet month.
    await gbpStubControl.putScope(providerScope('zero'))
    const allZero = await waitForReadyPerformance(
      page,
      propertyId,
      (ready) => ready.data.sourceHealth.state === 'no_data',
    )
    expect(metricOf(allZero, 'website').current.total).toBeNull()

    await gbpStubControl.putScope(providerScope('no_data'))
    const noData = await waitForReadyPerformance(
      page,
      propertyId,
      (ready) => ready.data.sourceHealth.state === 'no_data',
    )
    expect(metricOf(noData, 'website').current.total).toBeNull()

    await gbpStubControl.putScope(providerScope())
    await gbpStubControl.setPerformanceBehavior(LOCATION_NAME, {
      mode: 'status',
      status: 429,
      retryAfterSeconds: 17,
    })
    await expectPerformanceAnswer(page, propertyId, {
      status: 'error',
      errorCode: 'rate_limited',
      retryable: true,
      retryAfterSeconds: 17,
    })

    await gbpStubControl.setPerformanceBehavior(LOCATION_NAME, { mode: 'malformed' })
    await expectPerformanceAnswer(page, propertyId, {
      status: 'error',
      errorCode: 'malformed_provider_response',
      retryable: false,
      retryAfterSeconds: null,
    })

    await gbpStubControl.setPerformanceBehavior(LOCATION_NAME, {
      mode: 'oversize',
      bytes: 5 * 1024 * 1024 + 1,
    })
    await expectPerformanceAnswer(page, propertyId, {
      status: 'error',
      errorCode: 'malformed_provider_response',
      retryable: false,
      retryAfterSeconds: null,
    })
  })
})
