import { Fragment } from 'react'
import { TONE_FILL, TONE_INK } from '#/components/ui/tone'
import type { ReplyDetailRange } from '#/contexts/reputation/replies/reply-detail.contracts'
import { cn } from '#/shared/class-names/utils'
import { detailSegments } from './reply-detail-repair-model'

export type ReplyDetailHighlightsProps = Readonly<{
  text: string
  /** Half-open, in Unicode code points of `text`. */
  ranges: readonly ReplyDetailRange[]
}>

/**
 * Reply words with the detail ranges marked, as a draft and a published edit
 * show them. A screen reader does not announce `<mark>`, so each one says where
 * it starts and ends. Ranges that do not fit the words mark nothing.
 */
export function ReplyDetailHighlights({ text, ranges }: ReplyDetailHighlightsProps) {
  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
      {detailSegments(text, ranges).map((segment, index) =>
        segment.marked ? (
          <mark
            key={index}
            className={cn(
              'rounded-sm box-decoration-clone',
              TONE_FILL.warn,
              TONE_INK.warn,
            )}
          >
            <span className="sr-only">Highlight start, </span>
            {segment.text}
            <span className="sr-only">, highlight end.</span>
          </mark>
        ) : (
          <Fragment key={index}>{segment.text}</Fragment>
        ),
      )}
    </p>
  )
}
