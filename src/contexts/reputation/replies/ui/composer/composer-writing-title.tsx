// The title of a phone's writing view. The view covers the review's own header, so this is
// what says whose review is being answered and where the words will stand.
import { Globe2 } from 'lucide-react'
import type { ReactNode } from 'react'

function placeOf(editing: boolean, googleReplyAbsent: boolean): string {
  if (!editing) return 'Will be public on Google'
  return googleReplyAbsent ? 'Removed from Google' : 'Live on Google'
}

export function WritingTitle({
  recipient,
  editing,
  googleReplyAbsent,
}: Readonly<{
  /** The customer's name, or our words where there is none. */
  recipient: string
  editing: boolean
  googleReplyAbsent: boolean
}>): ReactNode {
  return (
    <div className="min-w-0 flex-1">
      {/* The name is a box of its own: it is cut alone, and a right-to-left one cannot
          pull the words before it along. */}
      <h2 className="flex text-base leading-5 font-semibold">
        <span className="shrink-0 whitespace-pre">
          {editing ? 'Edit reply to ' : 'Reply to '}
        </span>
        <bdi className="min-w-0 truncate">{recipient}</bdi>
      </h2>
      <p className="flex items-center gap-1 text-xs text-muted-foreground in-data-[view-height=very-low]:hidden">
        <Globe2 aria-hidden="true" className="size-3 shrink-0" />
        {placeOf(editing, googleReplyAbsent)}
      </p>
    </div>
  )
}
