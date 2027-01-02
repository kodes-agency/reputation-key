import { useEffect, useId, useState } from 'react'
import { Clock3 } from 'lucide-react'
import { EXPLAIN_UNDERLINE } from '#/components/ui/explain-trigger'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '#/components/ui/popover'
import { useServedNow } from '#/components/hooks/served-clock'
import { cn } from '#/shared/class-names/utils'
import type { ResponseTargetView } from '#/contexts/reputation/public-api'
import {
  presentResponseTargetChip,
  type ResponseTargetChipTone,
} from '#/contexts/reputation/response-targets/ui/response-target-chip'
import { CASE_FACT_PAD, CaseFactMark } from './inbox-case-phone-layout'

/**
 * The reply-due fact's text colour. Direction colour comes from the text-grade
 * tokens and never carries meaning alone — the fact prints its own words beside
 * the tint. `warning` is `--warn` (`styles.css`), the same ink the internal
 * note's label uses: 4.69:1 on `--background` and 4.97:1 on `--surface` light,
 * 10.59:1 / 9.91:1 dark — over 4.5:1 for this 13 px text. `--warn` is 4.44:1 on
 * `--muted`, so this fact must never move onto a muted fill.
 *
 * The fact is TEXT, not a chip: a `bg-*` tint behind a pill makes a fact wear a
 * control's clothes, so no background is drawn. `muted` has no entry because it is never rendered
 * (see `ReplyDueDetail`), and the narrower key type makes the compiler hold
 * that line rather than a comment.
 */
const TONE_CLASS: Readonly<Record<Exclude<ResponseTargetChipTone, 'muted'>, string>> = {
  neutral: 'text-muted-foreground',
  warning: 'text-warn',
  negative: 'text-negative',
  positive: 'text-positive',
}

/** The countdown rounds to whole minutes, so a finer tick would repaint for
 * nothing and a coarser one would let the fact assert a stale deadline. */
const CLOCK_TICK_MS = 60_000

/**
 * A countdown read from `new Date()` during render is true only for the minute
 * it was computed in, and nothing else re-renders the pane on a clock tick: the
 * detail query polls only while a reply publication is in flight, and
 * `useTargetDeadlineRefresh` schedules exactly one timer, at `dueAt`. Without
 * this the pane shows the mounting minute's number all shift and the `warning`
 * mood is unreachable unless it happens to mount inside the last 12 h.
 *
 * `isLive` is false for a completed, cancelled or excluded target — none of
 * them ever change — and for a caller that supplied its own clock, so neither
 * starts an interval.
 */
export function useMinuteClock(isLive: boolean): Date {
  const first = useServedNow()
  const [now, setNow] = useState(first)

  useEffect(() => {
    if (!isLive) return undefined
    const interval = window.setInterval(() => setNow(new Date()), CLOCK_TICK_MS)
    return () => window.clearInterval(interval)
  }, [isLive])

  return now
}

/**
 * Reply due is a DETAIL — the fact's plain text, underlined dotted, that opens
 * a popover. It is a real `button` (Radix's `PopoverTrigger` without `asChild`,
 * the precedent `features/shared/glossary-term.tsx:23` set), so it stays in the
 * tab order and announces itself as `<label>. Show timing details`.
 *
 * The popover holds the prose: the sentence
 * that explains when the clock started, plus the exact due time and the
 * property timezone. The toolbar itself only carries the mood and the
 * countdown.
 */
export function ReplyDueDetail({
  target,
  now,
  inFacts = false,
}: Readonly<{
  target: ResponseTargetView
  now?: Date
  /** One of the facts under a phone's title, rather than the end of the toolbar's row. */
  inFacts?: boolean
}>) {
  const ticked = useMinuteClock(now === undefined && target.evaluation.state === 'active')
  const titleId = useId()
  const descriptionId = useId()
  const chip = presentResponseTargetChip(target, now ?? ticked)

  // `Not measured` is the ABSENCE of a fact — an excluded, cancelled or
  // undated cycle has no clock to report — so it
  // draws nothing here, and only here: `presentResponseTargetChip` still
  // returns it, because a list can legitimately want to say "not measured"
  // about a row, and the eleven description sentences stay with the presenter.
  // Returning after the hook is deliberate — `useMinuteClock` is not live for
  // an excluded or cancelled target, so no interval runs for a fact that is
  // never drawn.
  if (chip.tone === 'muted') return null

  return (
    <Popover>
      {/* The underline sits on the words, not on the flex box, so the glyph is never
          underlined and no engine has to propagate a decoration into a flex item.
          In the toolbar's row `ml-auto` pushes it to the trailing edge, and `min-h-8`
          matches the group's height, so the whole row is one target tall. In the line
          of facts it is as low as the line, and the pad makes it a target.

          The dotted line is the ONLY thing that tells this text from a fact —
          a detail is a fact plus the underline — so it is held to
          WCAG 1.4.11's 3:1 for a non-text cue, at rest, with no pointer (a
          phone never hovers). It is the text's own colour (the shared
          `EXPLAIN_UNDERLINE`, `ui/explain-trigger.tsx`, which every
          dotted-underline explanation wears): every tone of
          this text clears 4.5:1 on the pane (neutral
          6.19 / 7.53, warning 4.73 / 11.69, negative 5.34 / 6.13, positive
          5.14 / 8.69, light / dark), so the line clears 3:1 by construction.
          Hover and the open state turn it solid, which is still the detail
          answering the pointer the way the controls beside it do.

          `cursor-help` marks it, as on the glossary term, for the same
          click-to-open explanation. */}
      <PopoverTrigger
        aria-label={`${chip.label}. Show timing details`}
        className={cn(
          'group/due inline-flex cursor-help rounded-sm text-[13px] focus-ring',
          inFacts
            ? cn('min-w-0 items-start gap-1 text-left', CASE_FACT_PAD)
            : 'ml-auto min-h-8 shrink-0 items-center gap-1.5',
          TONE_CLASS[chip.tone],
        )}
      >
        {inFacts ? (
          <CaseFactMark>
            <Clock3 className="size-3.5" aria-hidden="true" />
          </CaseFactMark>
        ) : (
          <Clock3 className="size-3.5" aria-hidden="true" />
        )}
        <span
          className={cn(
            EXPLAIN_UNDERLINE,
            'group-hover/due:decoration-solid group-data-[state=open]/due:decoration-solid',
          )}
        >
          {chip.label}
        </span>
      </PopoverTrigger>
      {/* `w-80` is 320 px, the WHOLE of the narrowest viewport the pane is gated at; the
          cap leaves a 320 px phone 16 px of air on either side and never binds on a
          desktop. It opens from the edge the trigger stands on: the trailing one in the
          row, the leading one in the line of facts.

          Radix gives the content `role="dialog"` and moves focus into it, but
          names it nothing: `PopoverTitle` is a plain `div` that no attribute
          points at, so a reader would hear an unnamed "dialog" (axe
          `aria-dialog-name`, serious). The title names it and the sentence
          describes it — the same pairing a Radix `Dialog` wires up itself. */}
      <PopoverContent
        align={inFacts ? 'start' : 'end'}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="w-80 max-w-[calc(100vw-2rem)]"
      >
        <PopoverHeader>
          <PopoverTitle id={titleId}>{chip.label}</PopoverTitle>
          <PopoverDescription id={descriptionId}>{chip.description}</PopoverDescription>
        </PopoverHeader>
        {chip.dueLabel !== null && (
          <p className="mt-3 text-sm">
            <time dateTime={target.dueAt?.toISOString()}>{chip.dueLabel}</time>{' '}
            <span className="text-muted-foreground">({chip.timezone})</span>
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
