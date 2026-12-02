// How a band's figure moved against the earlier period (or why it has not): the
// shared change line, always a number while the Compare switch is on, grey
// inside ordinary ups and downs. Where only some days line up it names both
// windows first; where the lengths are far apart it adds what a day came to.
import type { ReactNode } from 'react'
import { MetricDelta } from '#/components/ui/metric-delta'
import type { BandChange } from './portal-results-check-in'

function Windows({
  text,
  children,
}: Readonly<{ text: string | null; children: ReactNode }>) {
  if (text === null) return children
  return (
    <span className="text-sm">
      <span className="text-muted-foreground">{text}: </span>
      {children}
    </span>
  )
}

export function BandChangeLine({ change }: Readonly<{ change: BandChange | null }>) {
  if (change === null) return null
  if (change.kind === 'note') {
    return <p className="text-sm text-muted-foreground">{change.text}</p>
  }
  const label = change.windows === null ? change.label : ''
  if (change.kind === 'count') {
    const { perDay } = change
    return (
      <span className="flex flex-col gap-0.5">
        <Windows text={change.windows}>
          <MetricDelta
            unit="count"
            value={change.diff}
            percent={change.percent}
            noise={change.noise}
            noneIn={change.label.replace(/^vs /u, '')}
            comparisonLabel={label}
            className="text-sm"
          />
        </Windows>
        {perDay === null ? null : (
          <span className="text-sm text-muted-foreground">
            {perDay.noun} a day: {perDay.shown} against {perDay.compared} ·{' '}
            {perDay.shownDays} days against {perDay.comparedDays}
          </span>
        )}
      </span>
    )
  }
  return (
    <Windows text={change.windows}>
      <MetricDelta
        unit="stars"
        value={change.diff}
        noise={change.noise}
        comparisonLabel={label}
        className="text-sm"
      />
    </Windows>
  )
}
