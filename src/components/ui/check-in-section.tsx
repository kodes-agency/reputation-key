import { Children, useId, type ReactNode } from 'react'
import { SectionTitle } from '#/components/ui/section-title'
import { TONE_FILL, TONE_INK, type Tone } from '#/components/ui/tone'
import { cn } from '#/shared/class-names/utils'

/** In a report the answer is the strongest line under its heading, never its faintest. */
function ReportAnswer({
  figure,
  answer,
  tone,
}: Readonly<{ figure: string | null; answer: string | undefined; tone: Tone }>) {
  const ink = tone === 'neutral' ? undefined : TONE_INK[tone]
  if (figure !== null)
    return (
      <p className={cn('text-sm tabular-nums', ink)}>
        <b className="text-3xl">{figure}</b> {answer}
      </p>
    )
  if (answer === undefined) return null
  return <p className={cn('text-base font-semibold tabular-nums', ink)}>{answer}</p>
}

/** Answer first in the DOM; evidence stacks below it in a narrow page container. */
export function CheckInSection({
  title,
  icon,
  compact = false,
  layout = 'band',
  hint,
  figure = null,
  answer,
  aside,
  footer,
  tone = 'neutral',
  children,
}: Readonly<{
  title: string
  icon?: ReactNode
  compact?: boolean
  /** One column of a larger report, separated by the parent’s rules. */
  layout?: 'band' | 'report'
  hint?: string
  /** In a report: the one number the section is about, before the answer that explains it. */
  figure?: string | null
  answer?: string
  aside?: ReactNode
  footer?: ReactNode
  tone?: Tone
  children: ReactNode
}>) {
  const headingId = useId()
  if (answer === undefined || layout === 'report')
    return (
      <section aria-labelledby={headingId} className="flex flex-col gap-3">
        <SectionTitle id={headingId} tabIndex={-1}>
          {title}
        </SectionTitle>
        <ReportAnswer figure={figure} answer={answer} tone={tone} />
        {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
        {aside}
        {children}
        {footer}
      </section>
    )
  // With nothing to show beside it, the answer takes the whole card.
  // Several conditions that all came out empty arrive as an array, not as nothing.
  const split = Children.toArray(children).length > 0
  return (
    <section
      style={split ? { gridTemplateColumns: '2fr 5fr' } : undefined}
      aria-labelledby={headingId}
      className={cn(
        'overflow-hidden rounded-xl border bg-card shadow-xs',
        split && '@3xl:grid',
      )}
    >
      <div
        className={cn(
          'flex flex-col items-start min-w-0 gap-3 p-4',
          split && '@3xl:border-r',
          compact && 'gap-2',
          TONE_FILL[tone],
        )}
      >
        <SectionTitle id={headingId} tabIndex={-1} className={TONE_INK[tone]}>
          <span className="flex items-center gap-2">
            <span
              className={cn(
                'flex size-8 shrink-0 items-center justify-center rounded-full border',
                TONE_FILL[tone],
              )}
            >
              {icon}
            </span>
            {title}
          </span>
        </SectionTitle>
        <p
          className={cn(
            'font-display text-xl leading-tight font-bold tracking-tight @3xl:text-2xl',
            tone === 'positive' && 'text-positive',
          )}
        >
          {answer}
        </p>
        {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
        {aside}
        {footer}
      </div>
      {split ? <div className="min-w-0 px-4 py-2">{children}</div> : null}
    </section>
  )
}
