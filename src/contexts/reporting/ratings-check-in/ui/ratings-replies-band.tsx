import { Button } from '#/components/ui/button'
// "Are you keeping up with replies?": the share of reviews with a reply, the
// typical time a reply took, and how many were on time against the
// Organization's reply target. Replies written on Google count. Compare off
// shows the three numbers on their own.
import { Link } from '@tanstack/react-router'
import { ProgressBar } from '#/components/ui/progress-bar'
import { CheckInSection } from '#/components/ui/check-in-section'
import { READOUT_GRID, ReadoutCell } from '#/components/ui/check-in-parts'
import type { RatingsCheckIn } from '../contracts'
import { RatingsChange } from './ratings-band-parts'
import { replyBandView, type ReplyCellView } from './ratings-replies-view'

function Cell({ cell }: Readonly<{ cell: ReplyCellView }>) {
  return (
    <ReadoutCell term={cell.label} dim={cell.dim}>
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span>{cell.value}</span>
        {cell.change === null ? null : <RatingsChange view={cell.change} />}
      </span>
      {cell.note === '' ? null : (
        <small className="block text-xs font-normal text-muted-foreground">
          {cell.note}
        </small>
      )}
    </ReadoutCell>
  )
}

export function RatingsRepliesBand({
  report,
  propertyId,
}: Readonly<{ report: RatingsCheckIn; propertyId: string }>) {
  const figures = report.replies.status === 'ready' ? report.replies.current : null
  const view = replyBandView(report)
  return (
    <CheckInSection
      title="Replies on Google"
      layout="report"
      answer={view.answer === '' ? undefined : view.answer}
      hint={view.hint}
    >
      <div className="flex flex-col gap-3 py-2">
        {view.status === 'hidden' ? (
          <p className="text-sm text-muted-foreground">
            Nothing to show with your access.
          </p>
        ) : (
          <>
            {figures && figures.reviews > 0 && (
              <>
                <ProgressBar
                  value={figures.replied}
                  max={figures.reviews}
                  label="Reviews with a reply"
                />
                <div>
                  <Button variant="link" size="inline" touch asChild>
                    <Link
                      to="/inbox"
                      search={{
                        propertyId,
                        queue: 'open',
                        sourceType: 'review',
                        since: report.period.current.startLocalDate,
                        until: report.period.current.endLocalDate,
                      }}
                    >
                      Open reviews from this period
                    </Link>
                  </Button>
                </div>
              </>
            )}
            <dl className={READOUT_GRID}>
              {view.cells.map((cell) => (
                <Cell key={cell.label} cell={cell} />
              ))}
            </dl>
            <p className="text-xs text-muted-foreground">
              Replies written on Google count too.
            </p>
          </>
        )}
      </div>
    </CheckInSection>
  )
}
