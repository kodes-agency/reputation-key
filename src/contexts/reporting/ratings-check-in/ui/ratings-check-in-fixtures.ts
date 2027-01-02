// Ratings check-in reports for the stories and the tests: a busy Property, a
// typical one with a few reviews, and the states in between. All dates are
// Property-local and Dec 1, 2026 is "yesterday" (today is Dec 2).
import type {
  RatingsBar,
  RatingsCheckIn,
  RatingsPeriodReport,
  RatingsReplyFigures,
} from '../contracts'

const CURRENT = { startLocalDate: '2026-11-04', endLocalDate: '2026-12-01', dayCount: 28 }
const EARLIER = { startLocalDate: '2026-10-07', endLocalDate: '2026-11-03', dayCount: 28 }

const PERIOD_OFF: RatingsPeriodReport = {
  key: '28d',
  kind: 'preset',
  compare: 'off',
  comparisonKind: 'off',
  monthInProgress: false,
  throughLocalDate: '2026-12-01',
  current: CURRENT,
  comparison: null,
}

const PERIOD_PREVIOUS: RatingsPeriodReport = {
  ...PERIOD_OFF,
  compare: 'previous',
  comparisonKind: 'previous',
  comparison: EARLIER,
}

const WEEKS: ReadonlyArray<readonly [string, string]> = [
  ['2026-11-04', '2026-11-10'],
  ['2026-11-11', '2026-11-17'],
  ['2026-11-18', '2026-11-24'],
  ['2026-11-25', '2026-12-01'],
]

const EARLIER_WEEKS: ReadonlyArray<readonly [string, string]> = [
  ['2026-10-07', '2026-10-13'],
  ['2026-10-14', '2026-10-20'],
  ['2026-10-21', '2026-10-27'],
  ['2026-10-28', '2026-11-03'],
]

/** Four weekly bars that add up to the given star mix, as evenly as whole reviews allow. */
function weeklyBars(
  mix: readonly number[],
  weeks: ReadonlyArray<readonly [string, string]> = WEEKS,
): readonly RatingsBar[] {
  const parts = weeks.map(() => [0, 0, 0, 0, 0])
  mix.forEach((count, star) => {
    for (let review = 0; review < count; review += 1) {
      const week = parts[(review + star) % weeks.length]
      if (week) week[star] = (week[star] ?? 0) + 1
    }
  })
  return weeks.map(([startLocalDate, endLocalDate], index) => {
    const stars = parts[index] ?? [0, 0, 0, 0, 0]
    return {
      startLocalDate,
      endLocalDate,
      unit: 'week' as const,
      stars: [stars[0] ?? 0, stars[1] ?? 0, stars[2] ?? 0, stars[3] ?? 0, stars[4] ?? 0],
    }
  })
}

const BUSY_FIGURES: RatingsReplyFigures = {
  reviews: 27,
  replied: 24,
  medianReplyHours: 5.5,
  timedReplies: 24,
  onTime: { status: 'measured', onTime: 17, late: 3 },
}

const EARLIER_FIGURES: RatingsReplyFigures = {
  reviews: 12,
  replied: 6,
  medianReplyHours: 30,
  timedReplies: 6,
  onTime: { status: 'measured', onTime: 4, late: 4 },
}

/** A busy hotel: 27 reviews in 28 days, comparing off. */
export const BUSY: RatingsCheckIn = {
  period: PERIOD_OFF,
  timezone: 'America/New_York',
  weekStartsOn: 0,
  today: { localDate: '2026-12-02', stars: [1] },
  stars: { current: [1, 2, 3, 9, 12], comparison: null },
  bars: weeklyBars([1, 2, 3, 9, 12]),
  comparisonBars: null,
  dataStartLocalDate: '2025-03-10',
  reviewDays: [],
  replies: {
    status: 'ready',
    targetMinutes: 2880,
    current: BUSY_FIGURES,
    comparison: null,
  },
  shown: {
    steps: [
      { atLocalDate: '2026-10-20', rating: 4.3, reviewCount: 205 },
      { atLocalDate: '2026-11-12', rating: 4.4, reviewCount: 212 },
    ],
    recordedSince: null,
    comparison: { status: 'off' },
  },
}

/** The same hotel with the Compare switch on, against the 28 days before. */
export const BUSY_COMPARING: RatingsCheckIn = {
  ...BUSY,
  period: PERIOD_PREVIOUS,
  stars: { current: [1, 2, 3, 9, 12], comparison: [2, 1, 2, 4, 3] },
  comparisonBars: weeklyBars([2, 1, 2, 4, 3], EARLIER_WEEKS),
  replies: {
    status: 'ready',
    targetMinutes: 2880,
    current: BUSY_FIGURES,
    comparison: EARLIER_FIGURES,
  },
  shown: {
    ...BUSY.shown,
    comparison: {
      status: 'ready',
      point: { atLocalDate: '2026-10-20', rating: 4.3, reviewCount: 205 },
    },
  },
}

/** A typical Property: 4 reviews in 28 days, so counts and dates, no averages. */
export const THIN: RatingsCheckIn = {
  ...BUSY,
  today: { localDate: '2026-12-02', stars: [] },
  stars: { current: [0, 0, 0, 1, 3], comparison: null },
  bars: weeklyBars([0, 0, 0, 1, 3]),
  reviewDays: [
    { localDate: '2026-11-06', stars: [5] },
    { localDate: '2026-11-13', stars: [5, 4] },
    { localDate: '2026-11-27', stars: [5] },
  ],
  replies: {
    status: 'ready',
    targetMinutes: 2880,
    current: {
      reviews: 4,
      replied: 3,
      medianReplyHours: 18,
      timedReplies: 3,
      onTime: { status: 'measured', onTime: 2, late: 1 },
    },
    comparison: null,
  },
}

/** The thin Property with the switch on and an earlier period of 2 reviews. */
export const THIN_COMPARING: RatingsCheckIn = {
  ...THIN,
  period: PERIOD_PREVIOUS,
  stars: { current: [0, 0, 0, 1, 3], comparison: [0, 1, 0, 0, 1] },
  comparisonBars: weeklyBars([0, 1, 0, 0, 1], EARLIER_WEEKS),
  replies: {
    status: 'ready',
    targetMinutes: 2880,
    current: THIN.replies.status === 'ready' ? THIN.replies.current : BUSY_FIGURES,
    comparison: {
      reviews: 2,
      replied: 1,
      medianReplyHours: 40,
      timedReplies: 1,
      onTime: { status: 'measured', onTime: 1, late: 0 },
    },
  },
  shown: {
    ...BUSY.shown,
    comparison: { status: 'no_earlier_records' },
    recordedSince: '2026-11-10',
  },
}

/** A quiet month: no new reviews at all. */
export const QUIET: RatingsCheckIn = {
  ...BUSY,
  today: { localDate: '2026-12-02', stars: [] },
  stars: { current: [0, 0, 0, 0, 0], comparison: null },
  bars: weeklyBars([0, 0, 0, 0, 0]),
  reviewDays: [],
  replies: {
    status: 'ready',
    targetMinutes: null,
    current: {
      reviews: 0,
      replied: 0,
      medianReplyHours: null,
      timedReplies: 0,
      onTime: { status: 'not_measured' },
    },
    comparison: null,
  },
  shown: { steps: [], recordedSince: null, comparison: { status: 'off' } },
}

/** The quiet period with the switch on and an earlier period of 2 reviews. */
export const QUIET_COMPARING: RatingsCheckIn = {
  ...QUIET,
  period: PERIOD_PREVIOUS,
  stars: { current: [0, 0, 0, 0, 0], comparison: [0, 1, 0, 0, 1] },
  comparisonBars: weeklyBars([0, 1, 0, 0, 1], EARLIER_WEEKS),
  replies: {
    status: 'ready',
    targetMinutes: null,
    current: QUIET.replies.status === 'ready' ? QUIET.replies.current : BUSY_FIGURES,
    comparison: {
      reviews: 2,
      replied: 1,
      medianReplyHours: 40,
      timedReplies: 1,
      onTime: { status: 'not_measured' },
    },
  },
  shown: { ...QUIET.shown, comparison: { status: 'no_earlier_records' } },
}

/** A reader who may not reply to reviews sees no reply figures. */
export const WITHOUT_REPLIES: RatingsCheckIn = { ...BUSY, replies: { status: 'hidden' } }

/**
 * A Property whose first review is 3 months old, with the switch on: "last
 * year" has no history behind it, so the control disables it with its reason.
 */
export const YOUNG_COMPARING: RatingsCheckIn = {
  ...BUSY_COMPARING,
  dataStartLocalDate: '2026-09-01',
}

const MARCH = { startLocalDate: '2026-03-01', endLocalDate: '2026-03-31', dayCount: 31 }
const FEBRUARY = {
  startLocalDate: '2026-02-01',
  endLocalDate: '2026-02-28',
  dayCount: 28,
}

const MARCH_WEEKS: ReadonlyArray<readonly [string, string]> = [
  ['2026-03-01', '2026-03-07'],
  ['2026-03-08', '2026-03-14'],
  ['2026-03-15', '2026-03-21'],
  ['2026-03-22', '2026-03-28'],
  ['2026-03-29', '2026-03-31'],
]

const FEBRUARY_WEEKS: ReadonlyArray<readonly [string, string]> = [
  ['2026-02-01', '2026-02-07'],
  ['2026-02-08', '2026-02-14'],
  ['2026-02-15', '2026-02-21'],
  ['2026-02-22', '2026-02-28'],
]

/**
 * March against February: 31 days against 28, more than 10% apart, so the per-day
 * rate joins the totals. 60 reviews against 30, so both the total and the rate pass.
 */
export const MONTH_AGAINST_SHORTER: RatingsCheckIn = {
  ...BUSY_COMPARING,
  period: {
    ...PERIOD_PREVIOUS,
    key: '2026-03',
    kind: 'month',
    compare: 'month_before',
    comparisonKind: 'month_before',
    throughLocalDate: '2026-03-31',
    current: MARCH,
    comparison: FEBRUARY,
  },
  stars: { current: [2, 3, 6, 19, 30], comparison: [1, 2, 3, 10, 14] },
  bars: weeklyBars([2, 3, 6, 19, 30], MARCH_WEEKS),
  comparisonBars: weeklyBars([1, 2, 3, 10, 14], FEBRUARY_WEEKS),
  shown: { ...BUSY.shown, comparison: { status: 'off' } },
}
