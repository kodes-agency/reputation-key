// The foot of every reply editor: its buttons, and in a phone's writing view the one
// message above them. The dock keeps its wrapping row with its own lines under it.
import {
  useContext,
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type ReactNode,
} from 'react'
import { Button } from '#/components/ui/button'
import { ControlSize } from '#/components/ui/control-size'
import { cn } from '#/shared/class-names/utils'
import {
  DOCK_FOOT_ROW_CLASS,
  WRITING_BUTTON_ROW_CLASS,
  WRITING_FOOT,
} from './composer-dock-rows'
import { useIsWritingView } from './composer-presentation'
import { WritingMessages, type WritingMessage } from './writing-messages'
import { usePressGuard } from './writing-touch'

/**
 * A quiet button has no box to see, so at either end of the row its words stand on the
 * edge. Zoomed in, the forward button may take a second line.
 */
const WRITING_ROW_CLASS = cn(
  WRITING_BUTTON_ROW_CLASS,
  '*:first:data-[variant=ghost]:-ml-3 *:last:data-[variant=ghost]:-mr-3 @max-[19.5rem]/reply-workspace:flex-wrap',
)

/** The dock draws no box around its row. */
const DOCK_FOOT = { className: 'contents' } as const

/**
 * The pressed button is often gone when its work starts or ends. The focus then goes to
 * the first button of the row instead of to the page: to `Stop` when a draft starts, and
 * back to the draft button after it. A keyboard focus in the dock opens the writing view,
 * which has some buttons in another place: the one with the same words takes it over.
 */
function useFootKeepsFocus(isWriting: boolean, step: string) {
  const row = useRef<HTMLDivElement>(null)
  const held = useRef<HTMLElement | null>(null)
  const last = useRef({ isWriting, step })
  useLayoutEffect(() => {
    const before = last.current
    last.current = { isWriting, step }
    const isMoved = !before.isWriting && held.current?.isConnected === false
    if (!isWriting || (before.step === step && !isMoved)) return
    if (!document.activeElement?.contains(row.current)) return
    const words = held.current?.textContent
    const buttons =
      row.current?.parentElement?.querySelectorAll<HTMLElement>('button:enabled')
    const next =
      [...(buttons ?? [])].find((button) => button.textContent === words) ??
      row.current?.querySelector<HTMLElement>('button:enabled')
    next?.focus({ preventScroll: true })
  }, [isWriting, step])
  return {
    row,
    onFocus: (event: FocusEvent<HTMLElement>) => {
      held.current = event.target
    },
    onBlur: () => {
      held.current = null
    },
  }
}

/** In both views the same elements, so that a menu opened in the dock stays open. */
export function ReplyFoot({
  messages,
  bytes,
  step = '',
  children,
}: Readonly<{
  /** By priority. Only the writing view draws them. */
  messages: readonly WritingMessage[]
  bytes: number
  /** Names what the row shows, where that changes. */
  step?: string
  children: ReactNode
}>) {
  const isWriting = useIsWritingView()
  const size = useContext(ControlSize)
  const guard = usePressGuard(isWriting)
  const { row, onFocus, onBlur } = useFootKeepsFocus(isWriting, step)
  return (
    <ControlSize value={isWriting ? 'touch' : size}>
      <div {...(isWriting ? WRITING_FOOT : DOCK_FOOT)} onFocus={onFocus} onBlur={onBlur}>
        {isWriting && <WritingMessages messages={messages} bytes={bytes} />}
        <div
          ref={row}
          className={isWriting ? WRITING_ROW_CLASS : DOCK_FOOT_ROW_CLASS}
          onClickCapture={isWriting ? guard : undefined}
        >
          {children}
        </div>
      </div>
    </ControlSize>
  )
}

/** What stands in the place of the tools while AI works or its words wait for an answer. */
export type WayOut = Readonly<{
  label: 'Stop' | 'Dismiss'
  run: () => void
  disabled?: boolean
  /** The step AI is at. A live region in the text says it aloud. */
  words?: string
  /** What explains the items of More, which would be gone with the tools. */
  beside?: ReactNode
}>

export function WayOutButton({ wayOut }: Readonly<{ wayOut: WayOut }>) {
  return (
    <>
      {/* Two buttons and not one that changes: nothing that held `Stop` may drop the words. */}
      <Button
        key={wayOut.label}
        type="button"
        size="sm"
        variant={wayOut.label === 'Stop' ? 'outline' : 'ghost'}
        disabled={wayOut.disabled}
        onClick={wayOut.run}
      >
        {wayOut.label}
      </Button>
      {wayOut.beside}
      {/* Also without words: it holds More at its place while the steps change. */}
      {wayOut.label === 'Stop' && (
        <span
          aria-hidden="true"
          className="line-clamp-2 min-w-0 flex-1 px-1 text-[13px] leading-tight text-muted-foreground"
        >
          {wayOut.words}
        </span>
      )}
    </>
  )
}
