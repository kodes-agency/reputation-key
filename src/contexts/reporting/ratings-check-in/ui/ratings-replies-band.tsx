// "Are you keeping up with replies?": the share of reviews with a reply, the
// typical time a reply took, and how many were on time against the
// Organization's reply target. Replies written on Google count. Compare off
// shows the three numbers on their own.
import { Reply } from 'lucide-react'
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

export function RatingsRepliesBand({ report }: Readonly<{ report: RatingsCheckIn }>) {
  const view = replyBandView(report)
  return (
    <CheckInSection
      title="Are you keeping up with replies?"
      icon={<Reply aria-hidden="true" className="size-4" />}
      answer={view.answer}
      hint={view.hint}
      tone={view.status === 'ready' ? view.tone : 'neutral'}
    >
      <div className="flex flex-col gap-3 py-2">
        {view.status === 'hidden' ? (
          <p className="text-sm text-muted-foreground">
            Nothing to show with your access.
          </p>
        ) : (
          <>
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
