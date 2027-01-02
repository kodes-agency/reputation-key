import { useLayoutEffect, useRef } from 'react'
import { ChevronDown } from 'lucide-react'
import { StarRating } from '#/components/ui/star-rating'
import { useReviewChanged } from '#/contexts/reputation/replies/ui/composer/review-change-channel'
import { cn } from '#/shared/class-names/utils'
import { MESSAGE_PROSE_CLASS, resolveReviewerName } from './guest-message'
import { presentGuestReviewBody } from './guest-message-view'
import type { ReactNode } from 'react'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'

const REVIEW_NAME = 'Customer review'
const BLOCK_CLASS = 'shrink-0 border-b bg-muted text-sm'
/** One line stands in the middle of a whole target; two and the rule under them are 59 px. */
const LINE_CLASS =
  'flex min-h-11 flex-wrap content-center items-start gap-2 px-4 py-[9px]'

/** The words are cut by their two lines; this keeps a screen reader from hearing a long review twice. */
const FIRST_WORDS = 24
/** Some scripts have no spaces between words, so a word count alone cuts nothing. */
const FIRST_CHARACTERS = 160

function firstWords(text: string): string {
  const words = text.trim().split(/\s+/)
  const line = words.slice(0, FIRST_WORDS).join(' ')
  // By code point, so that no character is split in half.
  const characters = [...line]
  if (characters.length <= FIRST_CHARACTERS) {
    return words.length > FIRST_WORDS ? `${line}…` : line
  }
  // One more than the limit, so that a word ending right on it is kept.
  const head = characters.slice(0, FIRST_CHARACTERS + 1).join('')
  const space = head.lastIndexOf(' ')
  const cut =
    space > 0 ? head.slice(0, space) : characters.slice(0, FIRST_CHARACTERS).join('')
  return `${cut}…`
}

/**
 * The review under the title of a phone's writing view, where the thread has no room: two
 * lines of it, or one above a tall keyboard. Opened, it has every word that exists, so a
 * manager never leaves the reply to check one.
 */
export function ReplyWritingReview({
  detail,
}: Readonly<{ detail: InboxItemDetailResult | null }>): ReactNode {
  const block = useRef<HTMLDetailsElement>(null)
  const changed = useReviewChanged()
  // The reply box asks the manager to read the new review. Closed again, it stays closed.
  useLayoutEffect(() => {
    if (changed && block.current) block.current.open = true
  }, [changed])
  if (!detail) return null
  const body = presentGuestReviewBody({
    reviewText: detail.reviewText,
    reviewTranslatedText: detail.reviewTranslatedText,
    reviewContentStatus: detail.reviewContentStatus,
    reviewLanguageTag: detail.reviewReplyLanguage,
    reviewLanguageCode: detail.item.reviewLanguageCode,
    propertyDefaultReplyLanguage: detail.propertyDefaultReplyLanguage,
  })
  const rating = detail.reviewRating ?? null
  const stars = rating !== null && (
    <StarRating
      value={rating}
      size="sm"
      tone="rating"
      compact
      className="h-5 shrink-0 text-muted-foreground"
    />
  )

  if (body.kind === 'no_text') {
    return (
      <div
        role="group"
        aria-label={REVIEW_NAME}
        className={cn(BLOCK_CLASS, LINE_CLASS, 'text-muted-foreground')}
      >
        {stars}
        No written review
      </div>
    )
  }

  const { disclosure } = body
  return (
    <details
      ref={block}
      aria-label={REVIEW_NAME}
      className={cn(
        BLOCK_CLASS,
        'group max-h-[calc(var(--view-height,100dvh)*0.4)] overflow-y-auto overscroll-contain',
      )}
    >
      <summary
        className={cn(
          LINE_CLASS,
          'sticky top-0 cursor-pointer bg-muted [&::-webkit-details-marker]:hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
        )}
      >
        {stars}
        <span className="min-w-0 flex-1 text-muted-foreground group-open:hidden">
          {/* The words set the direction, so that right-to-left ones are cut at their end;
              `bdi` keeps our mark out of that. */}
          <span
            dir="auto"
            className="line-clamp-2 wrap-anywhere in-data-view-height:line-clamp-1"
          >
            {body.translationLine && <bdi>Translated: </bdi>}
            <span lang={body.bodyLang ?? undefined}>{firstWords(body.body)}</span>
          </span>
        </span>
        <span
          dir="auto"
          className="hidden min-w-0 flex-1 text-left font-medium wrap-anywhere group-open:block"
        >
          {resolveReviewerName(detail)}
        </span>
        {/* The row draws its own arrow. `flex` alone leaves the native one in Safari
            before 18.4, so that one is hidden too. */}
        <ChevronDown
          aria-hidden="true"
          className="my-0.5 size-4 shrink-0 text-muted-foreground group-open:rotate-180"
        />
      </summary>
      <div className="flex flex-col gap-1 px-4 pb-3 leading-relaxed">
        {body.translationLine && (
          <p className="text-xs text-muted-foreground">{body.translationLine}</p>
        )}
        <p lang={body.bodyLang ?? undefined} dir="auto" className={MESSAGE_PROSE_CLASS}>
          {body.body}
        </p>
        {disclosure && (
          <>
            <p className="pt-2 text-xs text-muted-foreground">{disclosure.label}</p>
            <p
              lang={disclosure.lang ?? undefined}
              dir="auto"
              className={MESSAGE_PROSE_CLASS}
            >
              {disclosure.text}
            </p>
          </>
        )}
      </div>
    </details>
  )
}
