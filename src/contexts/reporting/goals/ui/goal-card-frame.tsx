import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '#/components/ui/collapsible'
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card'
import { StatusBadge, type StatusPresentation } from '#/components/ui/status-badge'
import { cn } from '#/shared/class-names/utils'

type FrameProps = Readonly<{
  /** The card's `data-slot`: how a story, a test and a journey find this card. */
  slot: string
  /** The goal's name; null draws no header, where the page's own title names the card. */
  title: string | null
  /** The title's level: a part of a page under its one h1 is an h2. */
  titleAs?: 'h2' | 'h3'
  /** The title's id: a dialog that closes hands the focus back to the title. */
  titleId?: string
  /** The one pill in the corner; none while the goal has no pace to say. */
  status?: StatusPresentation | null
  /** The card is its own container, so a narrow slot draws its narrow layout at any screen width. */
  container?: boolean
  /** The goal's state as `data-state`, for a story or a journey that waits for one arm. */
  dataState?: string
  summary?: Readonly<{ figures: ReactNode; label: string; action: ReactNode }>
  children: ReactNode
}>

/**
 * The card, its title and its one pill. The pill drops below the title when the
 * card is too narrow for both, rather than squeezing the title onto two lines.
 */
export function GoalCardFrame({
  slot,
  title,
  titleAs = 'h2',
  titleId,
  status = null,
  container = false,
  dataState,
  summary,
  children,
}: FrameProps) {
  if (summary) {
    const Title = titleAs
    return (
      <Collapsible
        data-slot={slot}
        data-state={dataState}
        className="@container flex min-w-0 flex-col gap-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Title id={titleId} tabIndex={-1} className="font-semibold outline-none">
            {title}
          </Title>
          {status ? <StatusBadge {...status} /> : null}
        </div>
        {summary.figures}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CollapsibleTrigger asChild>
            <Button type="button" size="inline" variant="link" touch>
              {summary.label}
              <ChevronDown aria-hidden="true" />
            </Button>
          </CollapsibleTrigger>
          {summary.action}
        </div>
        <CollapsibleContent>{children}</CollapsibleContent>
      </Collapsible>
    )
  }
  return (
    <Card
      data-slot={slot}
      data-state={dataState}
      className={cn(container && '@container', 'gap-4')}
    >
      {title === null ? null : (
        <CardHeader className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <CardTitle
            as={titleAs}
            id={titleId}
            tabIndex={-1}
            className="whitespace-nowrap outline-none"
          >
            {title}
          </CardTitle>
          {status === null ? null : <StatusBadge {...status} />}
        </CardHeader>
      )}
      {children}
    </Card>
  )
}

type ColumnsProps = Readonly<{
  /** What the goal says: its headline, the lines under it and how far along it is. */
  story: ReactNode
  /** How this week or this month stands, and the way on. */
  side: ReactNode
}>

/** The card's body: the story and the side beside it from 48rem, one under the other below it. */
export function GoalCardColumns({ story, side }: ColumnsProps) {
  return (
    <CardContent className="grid gap-5 @3xl:grid-cols-[minmax(0,1fr)_15rem]">
      <div className="flex min-w-0 flex-col gap-1.5">{story}</div>
      <div className="flex min-w-0 flex-col gap-4 @3xl:border-l @3xl:pl-6">{side}</div>
    </CardContent>
  )
}

/** The card's ways on: tap targets on a phone, not links in a sentence. */
export function GoalCardActions({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="flex flex-wrap gap-2">{children}</div>
}
