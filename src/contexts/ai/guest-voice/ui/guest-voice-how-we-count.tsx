import { useState } from 'react'
import { Button } from '#/components/ui/button'
import { ExplainTrigger } from '#/components/ui/explain-trigger'
import { Popover, PopoverContent } from '#/components/ui/popover'
import { SectionTitle } from '#/components/ui/section-title'
import type { GuestVoicePeriodPageRead } from '../contracts'
import type { GuestVoiceRange } from '#/shared/dashboard/dashboard-range'
import { GuestVoiceBasis } from './guest-voice-basis'

export function GuestVoiceHowWeCount({
  read,
  range,
}: Readonly<{ read: GuestVoicePeriodPageRead; range: GuestVoiceRange }>) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <ExplainTrigger asChild>
        <Button type="button" variant="ghost" size="sm">
          How we count
        </Button>
      </ExplainTrigger>
      <PopoverContent
        align="start"
        aria-label="How we count"
        className="max-h-[min(32rem,80dvh)] w-80 overflow-y-auto"
        onFocusOutside={() => setOpen(false)}
      >
        <div className="flex flex-col gap-3 text-sm text-muted-foreground">
          <SectionTitle>How we count</SectionTitle>
          <GuestVoiceBasis read={read} range={range} />
          <p>
            Every count is of distinct Google reviews, not of people: one guest can leave
            more than one review. A review that mentions something several times counts
            once for it.
          </p>
          <p>
            A review can praise one thing and criticise another, so it can count on both
            sides. Mixed and neutral reviews stay in a topic’s total.
          </p>
          <p>
            Serious reports cover reported safety or health risks, discrimination and
            legal threats, even in a single review. Each report is one review. A group is
            one reported reason and issue, so a group can hold several reports. These are
            reports, not verified findings.
          </p>
          <p>
            Each comment is assessed, pending (still to be assessed) or unavailable (it
            can’t be assessed). Star-only ratings have no comment and are counted apart.
          </p>
          <details>
            <summary className="min-h-11 cursor-pointer py-3 font-medium text-foreground focus-ring">
              More detail
            </summary>
            <div className="flex flex-col gap-3 pt-2">
              <p>
                Findings use assessed comments only. The monthly ratings use every current
                review with a comment; a trend verdict needs every comment in these dates
                assessed. Star-only reviews are left out of that comparison.
              </p>
              <p>
                The header’s Google rating is Google’s own number, with its verification
                date. It differs from the comment averages here.
              </p>
              <p>
                The recent period is the last quarter of this window, bounded to 7–90
                days. We need at least 20 comments in the first part of the period and 10
                in the last part. “Better” or “slipping” needs a likely change in the
                share of 4–5-star comments (95% central threshold, at least five
                percentage points) and an average change of at least 0.20 stars in the
                same direction. This is not a confidence interval for the mean. “About the
                same” means no clear change meeting that rule.
              </p>
              <p>
                Parts stay unjudged below six mentioning reviews. Otherwise, happy means
                praise without a complaint: below 45% needs attention; 45–65% is mixed;
                65–80% is doing well; 80% or more is great. Mixed and neutral comments
                remain in the denominator. A part mentioned only neutrally shows “Neutral
                feedback”.
              </p>
              <p>
                Issue ranking uses stars at stake, an association rather than proof of
                what caused a rating. An issue’s comparison is with the other assessed
                comments in these dates.
              </p>
            </div>
          </details>
        </div>
      </PopoverContent>
    </Popover>
  )
}
