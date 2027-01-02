// "Changes customers will see": every change since the live version, in plain
// words, each with who made it and when, and "Show" to bring it into view in
// the phones. A portal that is not live has no list: nothing is public yet, so
// the heading says what publishing does instead.

import { Eye, FileText, LayoutGrid, Palette, Settings2, Type } from 'lucide-react'
import { lookChanges, presentationChanges } from '../../../look/ui/presentation-summary'
import { Button } from '#/components/ui/button'
import { cn } from '#/shared/class-names/utils'
import type { PortalReview } from '#/contexts/portal/application/portal-management-contracts'
import { formatHistoryTime } from '#/contexts/portal/workspace/ui/portal-history-time'
import { PhraseView } from '#/contexts/portal/workspace/ui/portal-phrase-view'
import { phraseText } from '#/contexts/portal/workspace/ui/portal-history-phrase'
import {
  describeReviewChange,
  type ReviewChangeGlyph,
  type ReviewChangeLine,
} from './portal-review-changes'

const GLYPH = {
  linktree: LayoutGrid,
  text: Type,
  look: Palette,
  settings: Settings2,
  page: FileText,
} as const satisfies Record<ReviewChangeGlyph, unknown>

type Props = Readonly<{
  review: Pick<
    PortalReview,
    'changes' | 'changesMayBeIncomplete' | 'action' | 'live' | 'presentation' | 'look'
  >
  now: Date
  timeZone: string
  /** The change "Show" last brought into view. */
  shownId: string | null
  onShow: (line: ReviewChangeLine) => void
  /** Brings the guest page into view; below `lg` it is under the lists. */
  onSeeGuestPage: () => void
}>

export function ReviewChanges({
  review,
  now,
  timeZone,
  shownId,
  onShow,
  onSeeGuestPage,
}: Props) {
  const { changes, live } = review
  if (live === null) return <NotLive onSeeGuestPage={onSeeGuestPage} />
  const lines = changes.map(describeReviewChange)
  const compared = [
    ...presentationChanges(review.presentation),
    ...lookChanges(review.look),
  ]
  return (
    <section aria-labelledby="review-changes-heading" className="space-y-3">
      <h2
        id="review-changes-heading"
        className="flex items-baseline gap-2 text-lg font-semibold"
      >
        Changes customers will see
        {lines.length === 0 ? null : (
          <span className="text-sm font-normal text-muted-foreground">
            {lines.length}
          </span>
        )}
      </h2>
      {compared.length > 0 ? (
        <dl className="space-y-3">
          {compared.map((line) => (
            <div key={line.field} className="space-y-1">
              <dt className="text-sm font-medium">{line.field}</dt>
              {'change' in line ? (
                <dd className="text-sm">{line.change}</dd>
              ) : (
                <>
                  <ComparedValue
                    side="Live"
                    value={line.live}
                    isColor={'isColor' in line && line.isColor}
                  />
                  <ComparedValue
                    side="Draft"
                    value={line.draft}
                    isColor={'isColor' in line && line.isColor}
                  />
                </>
              )}
            </div>
          ))}
        </dl>
      ) : null}
      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing has changed since version {live.version}.
        </p>
      ) : (
        <ul className="divide-y border-y">
          {lines.map((line) => (
            <ChangeRow
              key={line.id}
              line={line}
              now={now}
              timeZone={timeZone}
              isShown={line.id === shownId}
              onShow={onShow}
            />
          ))}
        </ul>
      )}
      {review.changesMayBeIncomplete ? (
        <p className="text-xs text-muted-foreground">
          Only the newest changes are listed. Older ones are published too.
        </p>
      ) : null}
    </section>
  )
}

function ComparedValue({
  side,
  value,
  isColor,
}: Readonly<{ side: 'Live' | 'Draft'; value: string; isColor: boolean }>) {
  return (
    <dd className="text-sm">
      <span className="text-muted-foreground">{side}</span> ·{' '}
      {isColor ? (
        <>
          <span
            aria-hidden="true"
            className="inline-block size-4 rounded-sm border align-text-bottom"
            style={{ backgroundColor: value }}
          />{' '}
        </>
      ) : null}
      {value}
    </dd>
  )
}

function NotLive({ onSeeGuestPage }: Readonly<{ onSeeGuestPage: () => void }>) {
  return (
    <section aria-labelledby="review-changes-heading" className="space-y-2">
      <h2 id="review-changes-heading" className="text-lg font-semibold">
        What customers will see
      </h2>
      <p className="text-sm text-muted-foreground">
        Nothing is public yet. Publishing opens the customer page in the preview to
        customers who use this portal’s code.
      </p>
      {/* Beside the lists from `lg`; under them on a smaller screen. */}
      <Button
        type="button"
        variant="link"
        size="inline"
        touch
        className="lg:hidden"
        onClick={onSeeGuestPage}
      >
        See the customer page
      </Button>
    </section>
  )
}

function ChangeRow({
  line,
  now,
  timeZone,
  isShown,
  onShow,
}: Readonly<{
  line: ReviewChangeLine
  now: Date
  timeZone: string
  isShown: boolean
  onShow: (line: ReviewChangeLine) => void
}>) {
  const Glyph = GLYPH[line.glyph]
  const time = line.at === null ? null : formatHistoryTime(line.at, now, timeZone)
  return (
    <li className="flex items-start gap-3 py-3">
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-card text-muted-foreground"
      >
        <Glyph className="size-4" />
      </span>
      <div className="min-w-0 flex-1 space-y-0.5 text-sm">
        <p className="text-foreground">
          <PhraseView phrase={line.headline} />
        </p>
        {line.detail === null ? null : (
          <p className="text-muted-foreground">
            <PhraseView phrase={line.detail} />
          </p>
        )}
        {line.actor === null && time === null ? null : (
          <p className="text-xs text-muted-foreground">
            {line.actor}
            {line.actor !== null && time !== null ? ' · ' : null}
            {time === null ? null : (
              <time
                dateTime={time.dateTime}
                title={time.title}
                className="whitespace-nowrap"
              >
                {time.label}
              </time>
            )}
          </p>
        )}
      </div>
      {line.part === null ? null : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={isShown}
          aria-label={`Show on the page: ${phraseText(line.headline)}`}
          className={cn(
            'shrink-0 text-muted-foreground',
            isShown && 'bg-accent text-foreground',
          )}
          onClick={() => onShow(line)}
        >
          <Eye aria-hidden="true" />
          Show
        </Button>
      )}
    </li>
  )
}
