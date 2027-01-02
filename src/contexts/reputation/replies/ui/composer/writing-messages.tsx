// The one line of words between the text and the buttons of a phone's writing view.
import type { ReactNode } from 'react'
import { Button } from '#/components/ui/button'
import { GOOGLE_REPLY_COMMENT_MAX_BYTES } from '#/shared/google-provider-control/reply-comment'
import { cn } from '#/shared/class-names/utils'
import { REPLY_COUNTER_FROM_BYTES } from './composer-dock-rows'

export type WritingMessage = Readonly<{
  key: string
  /** For the button that is described by it. */
  id?: string
  text: string | null
  /** A wait or a hint, not something that stopped the manager. */
  quiet?: boolean
  /** Keeps it for a screen reader only. */
  unseen?: boolean
  /** Answers what was pressed last, so it comes before the reason why Send waits. */
  isAnswer?: boolean
  /** Another live region says it already. */
  silent?: boolean
  action?: ReactNode
}>

/** The one way on that stands with a message. */
export function MessageAction({
  disabled,
  onPress,
  children,
}: Readonly<{ disabled?: boolean; onPress: () => void; children: ReactNode }>) {
  return (
    <Button
      type="button"
      variant="link"
      size="inline"
      textSize="inherit"
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </Button>
  )
}

/**
 * The first message with something to say is the one on screen. The others stay in the
 * document: a button may be described by them, and a live region has to be there before its
 * words are. With nothing to say the line has no height. An action stands beside words that
 * leave it room on their one line; longer words take the whole width, and the action stands
 * under them. In a very low view it follows the words on their last line, which leaves the
 * reply a line more.
 */
export function WritingMessages({
  messages,
  bytes,
}: Readonly<{ messages: readonly WritingMessage[]; bytes: number }>) {
  const shown = messages.find((message) => message.text !== null && !message.unseen)
  const counts = bytes >= REPLY_COUNTER_FROM_BYTES
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-3 px-4 text-[13px] leading-snug in-data-[view-height=very-low]:block in-data-[view-height=very-low]:leading-tight',
        (shown || counts) && 'py-1.5 in-data-[view-height=very-low]:py-1',
      )}
    >
      {messages.map((message) => (
        <p
          key={message.key}
          id={message.id}
          role={message.silent ? undefined : 'status'}
          className={
            message === shown
              ? cn(
                  'line-clamp-4 min-w-0 flex-auto in-data-[view-height=very-low]:me-2 in-data-[view-height=very-low]:inline',
                  message.quiet ? 'text-muted-foreground' : 'text-negative',
                )
              : 'sr-only'
          }
        >
          {message.text}
        </p>
      ))}
      {shown?.action}
      {counts && <ByteCount bytes={bytes} />}
    </div>
  )
}

function ByteCount({ bytes }: Readonly<{ bytes: number }>) {
  return (
    <span
      className={cn(
        'ml-auto text-xs tabular-nums in-data-[view-height=very-low]:float-right',
        bytes > GOOGLE_REPLY_COMMENT_MAX_BYTES
          ? 'text-negative'
          : 'text-muted-foreground',
      )}
    >
      {bytes}/{GOOGLE_REPLY_COMMENT_MAX_BYTES}
    </span>
  )
}
