import { reviewsPhrase } from './guest-voice-words'

/** The average stars of assessed reviews with the issue and without it; null when there are none. */
export type GuestVoiceCommentComparison = Readonly<{
  mentionedCount: number
  otherCount: number
  mentionedAverage: number | null
  othersAverage: number | null
}>

/**
 * Two averages side by side, of assessed reviews that raise the issue and of those that
 * don't. It says how they rated, not what fixing the issue would change, and it counts
 * reviews, not people. A side with no average is left out rather than drawn as zero.
 */
export function GuestVoiceRatingComparison({
  comparison,
}: Readonly<{ comparison: GuestVoiceCommentComparison }>) {
  const rows = (
    [
      ['With this issue', comparison.mentionedAverage, comparison.mentionedCount],
      ['Without it', comparison.othersAverage, comparison.otherCount],
    ] as const
  ).flatMap(([label, average, count], index) =>
    average === null ? [] : [{ label, average, count, index }],
  )
  if (!rows.length) return null
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="text-sm text-muted-foreground">
        Average stars of assessed reviews
      </figcaption>
      <div
        aria-hidden="true"
        className="flex justify-between text-sm text-muted-foreground"
        style={{ marginInlineStart: '6.5rem' }}
      >
        <span>1★</span>
        <span>5★</span>
      </div>
      {rows.map(({ label, average, count, index }) => (
        <div key={label} className="flex items-center gap-2 text-sm">
          <span className="w-24 shrink-0">
            {label}
            <span className="sr-only">
              : {average.toFixed(1)} stars · {reviewsPhrase(count)}
            </span>
          </span>
          <span
            aria-hidden="true"
            className="h-2 flex-1 overflow-hidden rounded-full bg-muted"
          >
            <span
              className={
                index === 0
                  ? 'block h-full rounded-full bg-warn'
                  : 'block h-full rounded-full bg-muted-foreground'
              }
              style={{ width: `${((average - 1) / 4) * 100}%` }}
            />
          </span>
          <strong aria-hidden="true" className="w-12 text-right font-semibold">
            {`${average.toFixed(1)}★`}
          </strong>
        </div>
      ))}
    </figure>
  )
}
