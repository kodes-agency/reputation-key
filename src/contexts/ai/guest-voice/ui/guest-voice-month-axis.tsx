import { monthLabel } from './guest-voice-words'

/**
 * Keep each label under its own column. On a narrow chart (including a drawer
 * on a large screen), leave room for the first and last labels. Each chart
 * still names every month in its accessible list and its detailed figures.
 */
export function GuestVoiceMonthAxis({
  months,
  gap,
}: Readonly<{
  months: readonly Readonly<{ month: string }>[]
  gap: 'compact' | 'regular'
}>) {
  const last = months.length - 1
  const crossYear = months[0]?.month.slice(0, 4) !== months[last]?.month.slice(0, 4)
  return (
    <div
      aria-hidden="true"
      className={`@container flex text-sm text-muted-foreground ${gap === 'compact' ? 'gap-1' : 'gap-2'}`}
    >
      {months.map(({ month }, index) => {
        const edge = index === 0 || index === last
        const show = months.length <= 6 || edge || (index % 3 === 0 && last - index > 1)
        return (
          <span
            key={month}
            className="flex min-w-0 flex-1 justify-center whitespace-nowrap first:justify-start last:justify-end"
          >
            <span className={show ? undefined : 'hidden @lg:inline'}>
              {monthLabel(month).short}
              {edge && crossYear ? (
                <span className="block text-center tabular-nums">
                  {month.slice(0, 4)}
                </span>
              ) : null}
            </span>
          </span>
        )
      })}
    </div>
  )
}
