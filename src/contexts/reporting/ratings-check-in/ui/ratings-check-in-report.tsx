// The Ratings check-in: four questions, each a band. How did guests rate you,
// how many new reviews came, are you keeping up with replies, and what does
// Google show. Reading order is the page's order; the answer comes first.
import { AboutNumbers, type AboutLine } from '#/components/ui/about-numbers'
import type { RatingsCheckIn } from '../contracts'
import { RatingsRatingBand } from './ratings-rating-band'
import { RatingsRepliesBand } from './ratings-replies-band'
import { RatingsShownBand } from './ratings-shown-band'
import { RatingsVolumeBand } from './ratings-volume-band'

const ABOUT_LINES: readonly AboutLine[] = [
  {
    term: 'The days',
    text: 'end yesterday, whole days in your property’s time zone, like Google’s. Reviews that come in today are named on their own line and counted from tomorrow.',
  },
  {
    term: 'An average',
    text: 'shows from 5 reviews. With fewer, the page gives the reviews and their stars, never a percentage or an average.',
  },
  {
    term: 'Reviews',
    text: 'are the ones Google still shows for your property that RepKey holds. A review Google stops showing leaves the history, so an old period is what we still hold.',
  },
  {
    term: 'Replied',
    text: 'counts reviews that have a reply on Google, including replies written there. A reply’s time is when it was last edited on Google, so a reply that was edited later looks slower than it was.',
  },
  {
    term: 'On time',
    text: 'is measured against your organization’s reply target for each review, from October 2026. Earlier reviews were not measured and are never counted.',
  },
  {
    term: 'Red and green',
    text: 'mark only moves bigger than ordinary ups and downs. Smaller moves keep their numbers in grey.',
  },
]

export function RatingsCheckInReport({ report }: Readonly<{ report: RatingsCheckIn }>) {
  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <RatingsRatingBand report={report} />
      <RatingsVolumeBand report={report} />
      <RatingsRepliesBand report={report} />
      <RatingsShownBand report={report} />
      <AboutNumbers lines={ABOUT_LINES} />
    </div>
  )
}
