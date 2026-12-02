import type {
  PortalAnalyticsData,
  PortalCountKPIValue,
} from '#/contexts/reporting/portal-results/contracts'
import type { Tone } from '#/components/ui/tone'
import {
  metricAvailabilityDetail,
  metricEvidenceLine,
} from '#/contexts/reporting/portal-results/ui/metric-availability-presentation'
import { formatNumber } from '#/shared/format/format'
import {
  changeBasis,
  comparisonLabel,
  countDelta,
  starsChange,
  type ChangeBasis,
} from './portal-results-change'
import { quietLine } from './portal-results-empty'
import type { PortalResultsPlace } from './portal-results-place'
import { formatDayRange } from './portal-results-window'

/**
 * How a band's figure moved against the earlier period, while the Compare
 * switch is on: always a number, grey inside ordinary ups and downs, and a
 * plain note where there is no change to give.
 */
export type BandChange =
  | Readonly<{
      kind: 'count'
      diff: number
      percent: number | null
      noise: boolean
      label: string
    }>
  | Readonly<{ kind: 'stars'; diff: number; noise: boolean; label: string }>
  | Readonly<{ kind: 'note'; text: string }>

type Card = Readonly<{
  tone: Tone
  answer: string
  hint: string | null
  lines: readonly string[]
  change: BandChange | null
}>

/**
 * A band tints for one thing only (owner decision 6, 2026-12-02): its change
 * matters. An ordinary move, a status answer ("Mostly. 4.4★") and a band with no
 * comparison stay neutral. `warn` is a problem with the code itself, not a mood.
 */
function changeTone(change: BandChange | null): Tone {
  if (change === null || change.kind === 'note' || change.noise) return 'neutral'
  if (change.diff === 0) return 'neutral'
  return change.diff > 0 ? 'positive' : 'negative'
}
const card = (
  answer: string,
  lines: readonly string[],
  hint: string | null = null,
  tone: Tone = 'neutral',
  change: BandChange | null = null,
): Card => ({
  answer,
  lines,
  hint,
  tone: tone === 'warn' ? tone : changeTone(change),
  change,
})

/** What the earlier period is, worked out once and handed to every band. */
type Earlier = Readonly<{ basis: ChangeBasis; label: string }> | null

function earlierOf(data: PortalAnalyticsData): Earlier {
  const basis = changeBasis(data)
  return basis && { basis, label: comparisonLabel(data) }
}
const guests = (n: number) => `${formatNumber(n)} ${n === 1 ? 'guest' : 'guests'}`

/** The change of a count against the earlier period; null while comparing is off. */
function countChange(
  pick: (kpis: ChangeBasis['kpis']) => PortalCountKPIValue,
  earlier: Earlier,
): BandChange | null {
  if (earlier === null) return null
  const kpi = pick(earlier.basis.kpis)
  if (kpi.value === null) return null
  const delta = countDelta(kpi)
  if (delta === null) {
    return {
      kind: 'note',
      text:
        kpi.priorUnavailableReason === undefined
          ? 'No figures for the earlier period.'
          : 'The earlier period predates this measure.',
    }
  }
  return {
    kind: 'count',
    diff: delta.diff,
    percent: delta.percent,
    noise: delta.noise,
    label: earlier.label,
  }
}
function evidence(
  kpi: PortalAnalyticsData['kpis']['scans'],
  data: PortalAnalyticsData,
  subject: 'qualified_scans' | 'ratings' | 'google_opens',
): string {
  const e = kpi.evidence
  return (
    (e.availabilityReason
      ? metricAvailabilityDetail(e.availabilityReason)
      : metricEvidenceLine(
          {
            subject,
            state: e.state,
            dataThrough: e.verifiedThrough,
            reason: e.availabilityReason,
          },
          'en-US',
          data.period.timezone,
        )) ?? 'The figures will appear once counting is complete.'
  )
}
function using(
  data: PortalAnalyticsData,
  earlier: Earlier,
  place?: PortalResultsPlace,
): Card {
  const scans = data.kpis.scans
  if (place?.scansCounted === false)
    return card(
      'We can’t count scans on this code',
      [
        'This code is older than scan counting. Replace it on Share (it needs reprinting).',
      ],
      null,
      'warn',
    )
  if (
    scans.value === null ||
    scans.evidence.state === 'updating' ||
    scans.evidence.state === 'temporarily_unavailable'
  )
    return card('Scans are updating', [evidence(scans, data, 'qualified_scans')])
  if (scans.value === 0) {
    const quiet = quietLine(data)
    return card(
      'No guests scanned in these days',
      [quiet ?? 'If the code is out already, check it is still in place.'],
      null,
      quiet ? 'warn' : 'neutral',
      countChange((kpis) => kpis.scans, earlier),
    )
  }
  const nfc = data.scanPatterns?.channels
  const action =
    nfc && nfc.qr === 0 && nfc.nfc === scans.value
      ? 'tapped the NFC tag'
      : 'scanned the code'
  return card(
    `${scans.value >= 10 ? 'Yes, ' : ''}${guests(scans.value)} ${action}`,
    [],
    null,
    'neutral',
    countChange((kpis) => kpis.scans, earlier),
  )
}
function ratingWord(average: number): string {
  if (average >= 4.5) return 'Yes'
  if (average >= 4) return 'Mostly'
  return average >= 3 ? 'Mixed' : 'Not really'
}
function countStars(
  data: PortalAnalyticsData,
  counted: (row: PortalAnalyticsData['ratingDistribution'][number]) => boolean,
): number {
  return data.ratingDistribution.filter(counted).reduce((sum, row) => sum + row.count, 0)
}
const ratingsWord = (n: number) => `${formatNumber(n)} ${n === 1 ? 'rating' : 'ratings'}`

/** The change of the average in stars, or the counts where a period has too few ratings. */
function starsBandChange(earlier: Earlier): BandChange | null {
  if (earlier === null) return null
  const result = starsChange(earlier.basis)
  if (result.status === 'change') {
    return {
      kind: 'stars',
      diff: result.change.diff,
      noise: result.change.noise,
      label: earlier.label,
    }
  }
  return {
    kind: 'note',
    text: `${ratingsWord(result.before)} ${earlier.label}: too few to compare averages.`,
  }
}
function happy(data: PortalAnalyticsData, earlier: Earlier): Card {
  const { ratings, avgRating } = data.kpis
  if (
    ratings.value === null ||
    ratings.evidence.state === 'updating' ||
    ratings.evidence.state === 'temporarily_unavailable'
  )
    return card('Ratings are updating', [evidence(ratings, data, 'ratings')])
  if (ratings.value === 0)
    return card(
      'No guest rated in these days',
      ['Guests rate on your page after they scan.'],
      null,
      'neutral',
      countChange((kpis) => kpis.ratings, earlier),
    )
  if (avgRating.value === null) {
    if (avgRating.evidence.availabilityReason === 'below_minimum_sample')
      return card(
        `${guests(ratings.value)} rated their visit`,
        [
          `An average shows from ${data.thresholds.averageMinSample} ratings, so it can’t give one guest’s rating away.`,
        ],
        null,
        'neutral',
        countChange((kpis) => kpis.ratings, earlier),
      )
    return card('Ratings are updating', [
      evidence({ ...ratings, evidence: avgRating.evidence }, data, 'ratings'),
    ])
  }
  const average = avgRating.value
  const word = ratingWord(average)
  const starsAtLeast4 = (row: Readonly<{ stars: number }>) => row.stars >= 4
  const high = countStars(data, starsAtLeast4)
  const low = countStars(data, (row) => !starsAtLeast4(row))
  return card(
    `${word}. ${average.toFixed(1)}★ from ${formatNumber(ratings.value)} ${ratings.value === 1 ? 'rating' : 'ratings'}`,
    [`${guests(high)} gave 4 or 5★.`, `${formatNumber(low)} gave 3★ or less.`],
    null,
    'neutral',
    starsBandChange(earlier),
  )
}
function google(
  data: PortalAnalyticsData,
  earlier: Earlier,
  skipPrivateRating = false,
): Card {
  const opens = data.kpis.googleOpens
  if (
    opens.value === null ||
    opens.evidence.state === 'updating' ||
    opens.evidence.state === 'temporarily_unavailable'
  )
    return card('Google opens are updating', [evidence(opens, data, 'google_opens')])
  if (opens.value === 0)
    return card(
      'No guest went on to Google',
      skipPrivateRating ? [] : ['Every guest sees the Google button after they rate.'],
      null,
      'neutral',
      countChange((kpis) => kpis.googleOpens, earlier),
    )
  const funnel = data.engagementFunnel
  const lines: string[] = []
  if (
    !skipPrivateRating &&
    funnel &&
    funnel.ratings > 0 &&
    opens.value <= funnel.ratings
  ) {
    lines.push(
      funnel.ratings >= 20
        ? `That’s ${Math.round((opens.value / funnel.ratings) * 100)}% of the guests who rated.`
        : `${formatNumber(opens.value)} of the ${formatNumber(funnel.ratings)} ${funnel.ratings === 1 ? 'guest' : 'guests'} who rated.`,
    )
  }
  lines.push('We can’t see whether they posted a review.')
  return card(
    `${guests(opens.value)} went on to Google`,
    lines,
    null,
    'neutral',
    countChange((kpis) => kpis.googleOpens, earlier),
  )
}
/** A link's name in the manager's words: a link with no text yet still has one. */
export function portalLinkName(label: string): string {
  return label.trim() === '' ? 'Untitled link' : label
}
function links(data: PortalAnalyticsData): Card | null {
  const taps = data.linkTaps
  if (!taps) return null
  // Taps are read from the same click readings as Google opens.
  const clicks = data.kpis.googleOpens
  if (
    clicks.evidence.state === 'updating' ||
    clicks.evidence.state === 'temporarily_unavailable'
  ) {
    return card('Link taps are updating', [evidence(clicks, data, 'google_opens')])
  }
  const top = taps.rows[0]
  const answer =
    taps.total === 0
      ? 'No taps yet'
      : taps.total >= 5 && top && top.taps * 2 >= taps.total
        ? `Mostly ${portalLinkName(top.label)}`
        : `${formatNumber(taps.total)} ${taps.total === 1 ? 'tap' : 'taps'} on your links`
  const hint =
    data.localDays.start < taps.countedSince
      ? `Counted from ${formatDayRange(taps.countedSince, taps.countedSince)}`
      : null
  return card(answer, [], hint)
}
/** Answers use server-provided figures and floors; a withheld figure is never zero. */
export function portalResultsCheckIn(
  data: PortalAnalyticsData,
  place?: PortalResultsPlace,
) {
  const notes = data.kpis.feedback.value
  const earlier = earlierOf(data)
  return {
    using: using(data, earlier, place),
    happy:
      place?.skipPrivateRating && data.kpis.ratings.value === 0
        ? card('No guest rated in these days', [])
        : happy(data, earlier),
    google: google(data, earlier, place?.skipPrivateRating),
    links: links(data),
    notes:
      notes !== null && notes > 0 && data.kpis.feedback.evidence.state === 'ready'
        ? `${guests(notes)} left a private note`
        : null,
  }
}
