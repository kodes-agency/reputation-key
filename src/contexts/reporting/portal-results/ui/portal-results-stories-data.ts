// One Portal's Results as board 07 draws it: Pool & Terrace, 28 days counted
// through 30 Sep, compared with the 28 before, Europe/Sofia. Shared by the
// stories and the presentation tests so the figures they check are the figures
// the board prints. The variants below change one thing each: comparing off,
// counting that began part-way, nothing earlier, and a handful of events.
import type {
  PortalAnalyticsData,
  PortalMetricEvidence,
  PortalSeriesBucket,
} from '#/contexts/reporting/portal-results/contracts'

const RESULTS_COMPUTED_AT = new Date('2026-09-30T11:00:00.000Z')

export function resultsEvidence(
  overrides: Partial<PortalMetricEvidence> = {},
): PortalMetricEvidence {
  return {
    definitionVersionId: 'story-version',
    state: 'ready',
    verifiedThrough: RESULTS_COMPUTED_AT,
    latestActivity: RESULTS_COMPUTED_AT,
    computedAt: RESULTS_COMPUTED_AT,
    completeness: 1,
    availabilityReason: null,
    correctionHead: null,
    sampleCount: 0,
    ...overrides,
  }
}

export function resultsCount(value: number, priorValue: number | null) {
  return {
    value,
    priorValue,
    trend: priorValue === null || priorValue === 0 ? null : value - priorValue,
    evidence: resultsEvidence({ sampleCount: value }),
  }
}

const SCANS = [108, 100, 88, 116] as const
const PRIOR_SCANS = [86, 92, 89, 114] as const
const RATINGS = [27, 30, 28, 33] as const
const AVERAGES = [4.4, 4.4, 4.3, 4.4] as const
const WEEK_DATES = [
  ['2026-09-03', '2026-09-09', 7],
  ['2026-09-10', '2026-09-16', 7],
  ['2026-09-17', '2026-09-23', 7],
  ['2026-09-24', '2026-09-30', 7],
] as const

export const RESULTS_WEEKS: readonly PortalSeriesBucket[] = WEEK_DATES.map(
  ([startLocalDate, endLocalDate, days], index) => ({
    index,
    startLocalDate,
    endLocalDate,
    days,
    scans: SCANS[index] ?? 0,
    priorScans: PRIOR_SCANS[index] ?? 0,
    ratings: RATINGS[index] ?? 0,
    average: AVERAGES[index] ?? null,
    averageWithheld: AVERAGES[index] === null ? 'below_floor' : null,
  }),
)

export const RESULTS_HEALTHY: PortalAnalyticsData = {
  period: {
    startAt: new Date('2026-09-02T21:00:00.000Z'),
    endAt: new Date('2026-09-30T21:00:00.000Z'),
    timezone: 'Europe/Sofia',
  },
  comparePeriod: {
    startAt: new Date('2026-08-05T21:00:00.000Z'),
    endAt: new Date('2026-09-02T21:00:00.000Z'),
  },
  localDays: {
    start: '2026-09-03',
    end: '2026-09-30',
    compareStart: '2026-08-06',
    compareEnd: '2026-09-02',
  },
  periodView: {
    period: '28d',
    compare: 'previous',
    throughLocalDate: '2026-09-30',
    dataStartLocalDate: '2026-02-11',
    earlierState: 'full',
    earlierDates: { start: '2026-08-06', end: '2026-09-02', dayCount: 28 },
    matched: null,
    todaySoFar: { scans: 6, ratings: 1, googleOpens: 1, notes: 0 },
    scanDays: null,
  },
  qualifiedScansSince: new Date('2026-08-01T00:00:00.000Z'),

  kpis: {
    scans: resultsCount(412, 381),
    ratings: resultsCount(118, 103),
    avgRating: {
      value: 4.4,
      priorValue: 4.3,
      comparison: 0.1,
      comparisonWithheld: null,
      sampleCount: 118,
      priorSampleCount: 103,
      evidence: resultsEvidence({ sampleCount: 118 }),
    },
    feedback: resultsCount(9, 7),
    googleOpens: resultsCount(64, 60),
  },
  engagementFunnel: { qualifiedScans: 412, ratings: 118, googleOpens: 64 },
  ratingDistribution: [
    { stars: 1, count: 4 },
    { stars: 2, count: 5 },
    { stars: 3, count: 9 },
    { stars: 4, count: 22 },
    { stars: 5, count: 78 },
  ],
  priorRatingDistribution: [
    { stars: 1, count: 4 },
    { stars: 2, count: 5 },
    { stars: 3, count: 10 },
    { stars: 4, count: 24 },
    { stars: 5, count: 60 },
  ],
  series: { bucketDays: 7, buckets: RESULTS_WEEKS },
  versionMarkers: [
    {
      version: 5,
      kind: 'publish',
      activatedAt: new Date('2026-09-22T06:00:00.000Z'),
      localDate: '2026-09-22',
      bucket: 2,
      dayInBucket: 5,
    },
  ],
  linkTaps: {
    total: 169,
    countedSince: '2026-11-01',
    removedTaps: 3,
    rows: [
      { linkId: 'menu', label: 'Menu', iconKey: null, taps: 96 },
      { linkId: 'book', label: 'Book a table', iconKey: null, taps: 50 },
      { linkId: 'website', label: 'Website', iconKey: null, taps: 20 },
      { linkId: 'instagram', label: 'Instagram', iconKey: null, taps: 0 },
    ],
  },
  scanPatterns: {
    channels: { qr: 380, nfc: 32 },
    busiest: {
      slots: [
        { startHour: 12, endHour: 14 },
        { startHour: 19, endHour: 21 },
      ],
      weekday: 5,
    },
  },
  ratingLanguages: {
    total: 118,
    languages: [
      { locale: 'en', count: 68 },
      { locale: 'bg', count: 28 },
      { locale: 'es', count: 13 },
      { locale: 'de', count: 9 },
    ],
    unrecorded: 0,
  },
  thresholds: { averageMinSample: 5, comparisonMinSample: 10, busiestMinScans: 30 },
  responseIntegrity: {
    accepted: 118,
    filteredAutomatically: 0,
    underReview: 0,
    total: 118,
  },
}

/** The same page with the Compare switch off: one period, no earlier figures. */
export const RESULTS_COMPARE_OFF: PortalAnalyticsData = {
  ...RESULTS_HEALTHY,
  comparePeriod: null,
  localDays: { ...RESULTS_HEALTHY.localDays, compareStart: null, compareEnd: null },
  periodView: {
    ...RESULTS_HEALTHY.periodView,
    compare: 'off',
    earlierState: 'off',
    earlierDates: null,
  },
  kpis: {
    scans: resultsCount(412, null),
    ratings: resultsCount(118, null),
    avgRating: {
      ...RESULTS_HEALTHY.kpis.avgRating,
      priorValue: null,
      comparison: null,
      priorSampleCount: 0,
    },
    feedback: resultsCount(9, null),
    googleOpens: resultsCount(64, null),
  },
  priorRatingDistribution: [],
  series: {
    bucketDays: 7,
    buckets: RESULTS_WEEKS.map((week) => ({ ...week, priorScans: null })),
  },
}

/**
 * Counting began on 20 Aug, 14 days into the earlier period: the headline is the
 * whole 28 days, the change is read over the 14 days both periods have.
 */
export const RESULTS_MATCHED: PortalAnalyticsData = {
  ...RESULTS_HEALTHY,
  series: {
    bucketDays: 7,
    // Counting began on 20 Aug: the first two compared weeks were never counted.
    buckets: RESULTS_WEEKS.map((week, index) => ({
      ...week,
      priorScans: index < 2 ? null : week.priorScans,
    })),
  },
  periodView: {
    ...RESULTS_HEALTHY.periodView,
    dataStartLocalDate: '2026-08-20',
    earlierState: 'matched',
    matched: {
      days: 14,
      shown: { start: '2026-09-17', end: '2026-09-30' },
      compared: { start: '2026-08-20', end: '2026-09-02' },
      kpis: {
        scans: resultsCount(214, 158),
        ratings: resultsCount(61, 47),
        avgRating: {
          ...RESULTS_HEALTHY.kpis.avgRating,
          value: 4.3,
          priorValue: 4.1,
          sampleCount: 61,
          priorSampleCount: 47,
        },
        feedback: resultsCount(5, 3),
        googleOpens: resultsCount(33, 24),
      },
      ratingDistribution: [
        { stars: 1, count: 2 },
        { stars: 2, count: 3 },
        { stars: 3, count: 5 },
        { stars: 4, count: 12 },
        { stars: 5, count: 39 },
      ],
      priorRatingDistribution: [
        { stars: 1, count: 3 },
        { stars: 2, count: 4 },
        { stars: 3, count: 6 },
        { stars: 4, count: 12 },
        { stars: 5, count: 22 },
      ],
    },
  },
}

/**
 * November against July, a month picked with "Pick a month…": counting began on
 * 14 July, so the change is read over days 14 to 30 of each month.
 */
const NOVEMBER_WEEKS: readonly PortalSeriesBucket[] = [
  ['2026-11-01', '2026-11-07', 7, 98, null, 24, 4.4],
  ['2026-11-08', '2026-11-14', 7, 104, 61, 29, 4.3],
  ['2026-11-15', '2026-11-21', 7, 96, 84, 27, 4.4],
  ['2026-11-22', '2026-11-28', 7, 110, 91, 31, 4.5],
  ['2026-11-29', '2026-11-30', 2, 34, 22, 8, 4.4],
].map(
  ([startLocalDate, endLocalDate, days, scans, priorScans, ratings, average], index) => ({
    index,
    startLocalDate: String(startLocalDate),
    endLocalDate: String(endLocalDate),
    days: Number(days),
    scans: Number(scans),
    // July was counted from the 14th: its first week has no scans to put beside.
    priorScans: priorScans === null ? null : Number(priorScans),
    ratings: Number(ratings),
    average: Number(average),
    averageWithheld: null,
  }),
)

export const RESULTS_MATCHED_MONTH: PortalAnalyticsData = {
  ...RESULTS_MATCHED,
  series: { bucketDays: 7, buckets: NOVEMBER_WEEKS },
  versionMarkers: [
    {
      version: 5,
      kind: 'publish',
      activatedAt: new Date('2026-11-18T06:00:00.000Z'),
      localDate: '2026-11-18',
      bucket: 2,
      dayInBucket: 3,
    },
  ],
  localDays: {
    start: '2026-11-01',
    end: '2026-11-30',
    compareStart: '2026-07-01',
    compareEnd: '2026-07-31',
  },
  periodView: {
    ...RESULTS_MATCHED.periodView,
    period: '2026-11',
    compare: '2026-07',
    throughLocalDate: '2026-11-30',
    dataStartLocalDate: '2026-07-14',
    earlierDates: { start: '2026-07-01', end: '2026-07-31', dayCount: 31 },
    matched: RESULTS_MATCHED.periodView.matched && {
      ...RESULTS_MATCHED.periodView.matched,
      days: 17,
      shown: { start: '2026-11-14', end: '2026-11-30' },
      compared: { start: '2026-07-14', end: '2026-07-30' },
    },
  },
}

/**
 * March (31 days) against February (28): the totals rise by 31 scans but a day
 * came to about the same, so the change stays grey and says what a day came to.
 */
export const RESULTS_SHORTER_MONTH: PortalAnalyticsData = {
  ...RESULTS_HEALTHY,
  localDays: {
    start: '2026-03-01',
    end: '2026-03-31',
    compareStart: '2026-02-01',
    compareEnd: '2026-02-28',
  },
  periodView: {
    ...RESULTS_HEALTHY.periodView,
    period: '2026-03',
    compare: 'month_before',
    throughLocalDate: '2026-03-31',
    earlierDates: { start: '2026-02-01', end: '2026-02-28', dayCount: 28 },
  },
}

/** Counting began on 10 Sep, inside the period: nothing earlier exists yet. */
export const RESULTS_NOTHING_EARLIER: PortalAnalyticsData = {
  ...RESULTS_COMPARE_OFF,
  periodView: {
    ...RESULTS_COMPARE_OFF.periodView,
    compare: 'previous',
    dataStartLocalDate: '2026-09-10',
    earlierState: 'none_yet',
    earlierDates: { start: '2026-08-06', end: '2026-09-02', dayCount: 28 },
  },
}

/** A handful of events: scans on three days, two ratings, no average to give. */
export const RESULTS_THIN: PortalAnalyticsData = {
  ...RESULTS_HEALTHY,
  kpis: {
    scans: resultsCount(3, 1),
    ratings: resultsCount(2, 1),
    avgRating: {
      value: null,
      priorValue: null,
      comparison: null,
      comparisonWithheld: 'sample_too_small',
      sampleCount: 2,
      priorSampleCount: 1,
      evidence: resultsEvidence({
        state: 'insufficient_data',
        availabilityReason: 'below_minimum_sample',
        sampleCount: 2,
      }),
    },
    feedback: resultsCount(0, 0),
    googleOpens: resultsCount(1, 0),
  },
  engagementFunnel: { qualifiedScans: 3, ratings: 2, googleOpens: 1 },
  ratingDistribution: [],
  priorRatingDistribution: [],
  periodView: {
    ...RESULTS_HEALTHY.periodView,
    todaySoFar: { scans: 0, ratings: 0, googleOpens: 0, notes: 0 },
    scanDays: ['2026-09-08', '2026-09-19', '2026-09-27'],
  },
  series: {
    bucketDays: 7,
    buckets: RESULTS_WEEKS.map((week, index) => ({
      ...week,
      scans: [1, 1, 0, 1][index] ?? 0,
      priorScans: [0, 1, 0, 0][index] ?? 0,
      ratings: [1, 0, 0, 1][index] ?? 0,
      average: null,
      averageWithheld: 'below_floor',
    })),
  },
  linkTaps: null,
  scanPatterns: null,
  ratingLanguages: { total: 2, languages: [{ locale: 'en', count: 2 }], unrecorded: 0 },
  versionMarkers: [],
}
