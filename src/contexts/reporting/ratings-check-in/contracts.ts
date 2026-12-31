// The Ratings check-in's request and answer: what the browser may import. One
// period (`?period=`) and, when the Compare switch is on, what it is compared
// with (`?compare=`), answered in four bands: the stars guests gave, how many
// reviews came, how replies are going, and the rating Google shows.
import { z } from 'zod/v4'
import { periodCompareChoiceSchema } from '#/shared/dashboard/period-search'
import {
  PERIOD_COMPARE_OFF,
  isPeriod,
  type Period,
  type PeriodCompare,
  type PeriodCompareChoice,
} from '#/shared/domain/period/period-vocabulary'
import type { LocalDateWindow, PeriodPlan } from '#/shared/domain/period/period-plan'
import type { StarMix } from '#/shared/domain/period/period-change'

export const getRatingsCheckInDto = z.object({
  propertyId: z.uuid(),
  period: z.custom<Period>(isPeriod),
  compare: periodCompareChoiceSchema,
})

/** One bar of new reviews: a day or a week, with the stars given in it. */
export type RatingsBar = Readonly<{
  startLocalDate: string
  endLocalDate: string
  unit: 'day' | 'week'
  stars: StarMix
}>

/** One day that had reviews: each one's stars, highest first. */
export type RatingsReviewDay = Readonly<{
  localDate: string
  stars: readonly number[]
}>

/** Whether a reply was on time against the Organization's reply target. */
export type RatingsOnTime =
  | Readonly<{ status: 'measured'; onTime: number; late: number }>
  /** No reply target was measured for these days (measuring began in October 2026). */
  | Readonly<{ status: 'not_measured' }>
  /** The reader may not see reply targets. */
  | Readonly<{ status: 'unavailable' }>

/** What happened to the reviews of one window. */
export type RatingsReplyFigures = Readonly<{
  /** Reviews in the window. */
  reviews: number
  /** Of them, the ones with a reply on Google (written there, or sent from RepKey). */
  replied: number
  /** Half the replies were faster than this; null when no reply has a time. */
  medianReplyHours: number | null
  /** How many replies the typical time is of. */
  timedReplies: number
  onTime: RatingsOnTime
}>

export type RatingsReplies =
  /** Reply figures are for people allowed to reply to reviews. */
  | Readonly<{ status: 'hidden' }>
  | Readonly<{
      status: 'ready'
      /** The Organization's reply target in minutes, as the newest measured cycle holds it. */
      targetMinutes: number | null
      current: RatingsReplyFigures
      comparison: RatingsReplyFigures | null
    }>

/** The rating and review count Google showed at one moment, on a Property-local day. */
export type RatingsShownPoint = Readonly<{
  atLocalDate: string
  rating: number | null
  reviewCount: number
}>

export type RatingsShownComparison =
  | Readonly<{ status: 'off' }>
  /** Records exist at the comparison window's last day. */
  | Readonly<{ status: 'ready'; point: RatingsShownPoint }>
  /** Nothing was recorded that early: "Recorded since {date}". */
  | Readonly<{ status: 'no_earlier_records' }>
  /** The comparison is not offered (before the look-back). */
  | Readonly<{ status: 'unavailable' }>

/** The rating Google shows, as RepKey recorded it. */
export type RatingsShown = Readonly<{
  /**
   * Each time the shown rating changed in the window, oldest first. The first
   * is the number in force when the window opened, when one was recorded.
   */
  steps: readonly RatingsShownPoint[]
  /** The Property-local day RepKey first recorded Google's numbers, when after the window opened. */
  recordedSince: string | null
  comparison: RatingsShownComparison
}>

export type RatingsPeriodReport = Readonly<{
  key: Period
  kind: PeriodPlan['kind']
  compare: PeriodCompareChoice
  /**
   * `month`: a picked whole month, earlier or later than the period's own.
   * `none`: the comparison asked for is not offered; `off`: the switch is off.
   */
  comparisonKind: PeriodCompare | 'month' | 'none' | typeof PERIOD_COMPARE_OFF
  monthInProgress: boolean
  /** The last day the figures cover: yesterday, in the Property's zone. */
  throughLocalDate: string
  current: LocalDateWindow
  comparison: LocalDateWindow | null
}>

export type RatingsCheckIn = Readonly<{
  period: RatingsPeriodReport
  timezone: string
  weekStartsOn: 0 | 1
  /** Today's new reviews, counted from tomorrow: each one's stars, highest first. */
  today: Readonly<{ localDate: string; stars: readonly number[] }>
  stars: Readonly<{ current: StarMix; comparison: StarMix | null }>
  /** New reviews per bar in the current window, oldest first. */
  bars: readonly RatingsBar[]
  /**
   * The same bars cut from the earlier window while the Compare switch is on
   * (null off): the first bar of each is the first of its window, so they pair
   * up by place. A month and the one before may differ by a week.
   */
  comparisonBars: readonly RatingsBar[] | null
  /** The Property-local day of its oldest review; null when it has none. */
  dataStartLocalDate: string | null
  /** The days of the current window that had reviews, for the sentence that names them. */
  reviewDays: readonly RatingsReviewDay[]
  /** Restricted to the Google reviews in the selected window, excluding star-only reviews. */
  written?: number
  /** All portals, from the start of this local month. Omitted when Goals is off or access is denied. */
  privateRatings?: number | null
  replies: RatingsReplies
  shown: RatingsShown
}>

export type RatingsCheckInResult =
  | Readonly<{ status: 'ready'; report: RatingsCheckIn }>
  /**
   * A month that has not started or lies before the look-back. The last day
   * the figures would cover is still given, so the control can name its dates.
   */
  | Readonly<{
      status: 'out_of_range'
      throughLocalDate: string
      dataStartLocalDate: string | null
    }>
