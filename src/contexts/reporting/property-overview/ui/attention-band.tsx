import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Clock, Globe, Inbox, Target, TrendingDown, TriangleAlert } from 'lucide-react'
import { Badge } from '#/components/ui/badge'
import type { AttentionSignals } from '#/contexts/reporting/public-api'
import { portalCheckMessage, type PortalCheck } from './daily-priority'

export interface AttentionBandProps {
  readonly signals: AttentionSignals
  readonly propertyId: string
  readonly previous?: boolean
  /**
   * How many of the property's portals guests cannot use as they are (no working
   * code, no live version, the property unavailable, no Google link): the one
   * portal exception worth a chip, because the whole product is guests reaching a
   * portal. Left out when it is zero or the reader may not read portals. Counted by
   * the Portals page's own rule (`countBlockedPortals`), so the two agree.
   */
  readonly blockedPortals?: PortalCheck
  readonly reportAction?: ReactNode
  readonly reportStatus?: 'checking' | 'unavailable' | 'none'
}

// The band's chips are links drawn as Badge tones: `negative` for what is late
// or broken, `warn` for what is waiting. They wear the same tint, edge and ink as
// every other status in the product, and a link badge steps its EDGE under the
// pointer, never its fill: the ink's contrast was measured on that fill
// (`token-contrast.test.ts`), where the red chip's old darker hover fill and its
// fill-grade ink had measured 3.85:1 on the light theme, under 4.5:1 for this
// 14 px label.

// min-h-11 = 44 px: these are the page's most-tapped links and they were 30 px
// tall (docs/plan/dashboard-redesign.md row 13). The icon is sized here, as
// `[&>svg]:size-4`, because Badge sizes its own glyph (`[&>svg]:size-3`, a
// different selector from a `size-4` on the icon itself, which loses to it):
// the same arbitrary variant lets tailwind-merge replace Badge's, and the 14 px
// label keeps the 16 px glyph it always had.
const CHIP_BASE = 'min-h-11 gap-1.5 px-4 py-1 text-sm [&>svg]:size-4'

function ChipContent({
  icon: Icon,
  count,
  label,
}: {
  icon: typeof Clock
  count: number | null
  label: string
}): ReactNode {
  return (
    <>
      <Icon className="shrink-0" />
      {count !== null && <span className="font-semibold tabular-nums">{count}</span>}
      <span>{label}</span>
    </>
  )
}

function blockedPortalChip(propertyId: string, count: PortalCheck) {
  if (typeof count !== 'number' || count <= 0) return null
  return (
    <Badge key="blockedPortals" asChild variant="negative" className={CHIP_BASE}>
      <Link
        to="/properties/$propertyId/portals"
        params={{ propertyId }}
        search={{ show: 'attention', sort: 'attention' }}
      >
        <ChipContent
          icon={Globe}
          count={count}
          label={count === 1 ? 'portal guests can’t use' : 'portals guests can’t use'}
        />
      </Link>
    </Badge>
  )
}

function noActionsMessage(status: AttentionBandProps['reportStatus'], previous: boolean) {
  if (status === 'checking') return 'Checking for open reports…'
  if (previous) return 'No other actions were flagged at the last check.'
  if (status === 'unavailable') return 'No other actions right now.'
  return 'Nothing needs your attention.'
}

/**
 * Compact strip of signal chips showing what needs a manager's attention on a
 * property. Only active signals (count > 0, or the rating-drop flag) render;
 * each chip deep-links into a pre-filtered view.
 */
export function AttentionBand({
  signals,
  propertyId,
  previous = false,
  blockedPortals = 0,
  reportAction,
  reportStatus,
}: AttentionBandProps) {
  // Inbox work is source-agnostic: the triage chip must open the current open
  // folder across Review and Private Feedback sources. Source-specific chips
  // use `sourceType` only when the signal itself is source-specific.
  const chips: ReactNode[] = []

  if (reportAction)
    chips.push(
      <Badge key="report" asChild variant="negative" className={CHIP_BASE}>
        {reportAction}
      </Badge>,
    )
  if (signals.overdue > 0) {
    // Only a Review has a reply to be late with, and it can be in any reply stage,
    // so it opens All open narrowed to Reviews: a shared view, where the Source
    // filter is offered. (It opened the default queue before, with the filter
    // dropped on the way in when the default was a section queue.)
    chips.push(
      <Badge key="overdue" asChild variant="negative" className={CHIP_BASE}>
        <Link to="/inbox" search={{ propertyId, queue: 'open', sourceType: 'review' }}>
          <ChipContent icon={Clock} count={signals.overdue} label="Overdue" />
        </Link>
      </Badge>,
    )
  }

  if (signals.privateFeedback) {
    chips.push(
      <Badge key="private" asChild variant="warn" className={CHIP_BASE}>
        <Link to="/inbox" search={{ propertyId, queue: 'feedback' }}>
          <ChipContent
            icon={Inbox}
            count={signals.privateFeedback}
            label="private feedback"
          />
        </Link>
      </Badge>,
    )
  }
  const portalChip = blockedPortalChip(propertyId, blockedPortals)
  if (portalChip) chips.push(portalChip)

  if (signals.goalsBehindPace > 0) {
    chips.push(
      <Badge key="goalsBehindPace" asChild variant="warn" className={CHIP_BASE}>
        <Link
          to="/properties/$propertyId/goals"
          params={{ propertyId }}
          search={{ view: 'active' }}
          hash="portal-goals"
        >
          <ChipContent
            icon={Target}
            count={signals.goalsBehindPace === 1 ? null : signals.goalsBehindPace}
            label={
              signals.goalsBehindPace === 1
                ? 'Portal goal below pace'
                : 'portal goals below pace'
            }
          />
        </Link>
      </Badge>,
    )
  }

  if (signals.escalated > 0) {
    chips.push(
      <Badge key="escalated" asChild variant="negative" className={CHIP_BASE}>
        <Link to="/inbox" search={{ propertyId, queue: 'escalated' }}>
          <ChipContent
            icon={TriangleAlert}
            count={signals.escalated}
            label={signals.escalated === 1 ? 'escalated' : 'escalated'}
          />
        </Link>
      </Badge>,
    )
  }

  if (signals.itemsToTriage > 0) {
    chips.push(
      <Badge key="itemsToTriage" asChild variant="warn" className={CHIP_BASE}>
        <Link to="/inbox" search={{ propertyId, queue: 'open' }}>
          <ChipContent
            icon={Inbox}
            count={signals.itemsToTriage}
            label={signals.itemsToTriage === 1 ? 'item to triage' : 'items to triage'}
          />
        </Link>
      </Badge>,
    )
  }

  if (signals.ratingDrop) {
    chips.push(
      <Badge key="ratingDrop" asChild variant="negative" className={CHIP_BASE}>
        <Link to="/properties/$propertyId/reviews" params={{ propertyId }}>
          <ChipContent icon={TrendingDown} count={null} label="rating dropped" />
        </Link>
      </Badge>,
    )
  }

  // A row that vanishes when calm reads as a rendering failure on the page
  // whose first job is answering "is anything wrong?" — so it says so
  // (redesign rows 4, 12).
  return (
    <section aria-labelledby="overview-attention" className="space-y-3">
      <h2 id="overview-attention" className="text-lg font-semibold tracking-tight">
        Next actions
      </h2>
      {chips.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {portalCheckMessage(blockedPortals) ?? noActionsMessage(reportStatus, previous)}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">{chips}</div>
      )}
    </section>
  )
}
