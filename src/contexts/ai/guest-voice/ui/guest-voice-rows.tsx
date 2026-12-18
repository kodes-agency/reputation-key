import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { GuestVoiceDetailTarget } from '../contracts'
import { useGuestVoice, type GuestVoiceContextValue } from './guest-voice-context'

export type OpenGuestVoiceDetail = GuestVoiceContextValue['onOpenDetail']

// Keep the buttons stable as the URL changes. Always use the latest committed
// navigation when opening a detail and disable the buttons if it goes away.
function useDetailOpener(): OpenGuestVoiceDetail {
  const { onOpenDetail } = useGuestVoice()
  const latest = useRef(onOpenDetail)
  useLayoutEffect(() => {
    latest.current = onOpenDetail
  }, [onOpenDetail])
  const show = useCallback(
    (target: GuestVoiceDetailTarget) => latest.current?.(target),
    [],
  )
  return onOpenDetail && show
}

const ROWS_PER_FRAME = 100

/** A list of rows that is still being filled. */
const FILLING = 'ul[data-guest-voice-rows][aria-busy="true"]'

type Scoped = Pick<Element, 'closest'> & {
  readonly ownerDocument: { readonly body: Pick<Element, 'querySelectorAll'> }
}

/**
 * Lists fill one at a time, in document order within one dialog, or on the page
 * outside every dialog. A list above another that is still filling would push it
 * down each frame, and moving thousands of mounted rows costs the browser far
 * more than adding rows at the end of the last one. A hidden list moves nothing,
 * so it never holds back the lists after it.
 */
export function waitsForEarlierList(list: Scoped): boolean {
  const dialog = list.closest('[role="dialog"]')
  for (const other of (dialog ?? list.ownerDocument.body).querySelectorAll(FILLING)) {
    if (other === list) return false
    if (other.closest('[role="dialog"]') === dialog && other.getClientRects().length > 0)
      return true
  }
  return false
}

// Leave earlier batches in place when appending the next one.
const Batch = memo(function Batch({
  offset,
  render,
}: Readonly<{ offset: number; render: (start: number) => ReactNode }>) {
  return render(offset)
})

/**
 * All items are local. Yield between batches so the first rows, keyboard
 * navigation and Close work even with thousands of groups in a single topic.
 * Keep each mounted row in document order, including those scrolled off screen.
 * A list that reveals the rest of another counts on from it: `start` rows come
 * before it and `total` rows make the whole set, so a screen reader hears one count.
 */
export function GuestVoiceRows<T>({
  items,
  rowKey,
  children,
  spaced = false,
  start = 0,
  total = start + items.length,
}: Readonly<{
  items: readonly T[]
  rowKey: (item: T) => string
  children: (item: T, open: OpenGuestVoiceDetail) => ReactNode
  spaced?: boolean
  start?: number
  total?: number
}>) {
  const open = useDetailOpener()
  const list = useRef<HTMLUListElement>(null)
  const [limit, setLimit] = useState(ROWS_PER_FRAME)
  useEffect(() => {
    if (limit >= items.length) return
    let frame = 0
    const grow = () => {
      if (list.current && waitsForEarlierList(list.current))
        frame = requestAnimationFrame(grow)
      else setLimit(limit + ROWS_PER_FRAME)
    }
    frame = requestAnimationFrame(grow)
    return () => cancelAnimationFrame(frame)
  }, [limit, items.length])
  const render = useCallback(
    (offset: number) =>
      items.slice(offset, offset + ROWS_PER_FRAME).map((item, index) => (
        <li
          key={rowKey(item)}
          aria-posinset={start + offset + index + 1}
          aria-setsize={total}
        >
          {children(item, open)}
        </li>
      )),
    [items, rowKey, children, open, start, total],
  )
  const batches = Math.ceil(Math.min(limit, items.length) / ROWS_PER_FRAME)
  return (
    <ul
      ref={list}
      data-guest-voice-rows=""
      className={spaced ? 'flex flex-col gap-2' : 'divide-y'}
      aria-busy={limit < items.length}
    >
      {Array.from({ length: batches }, (_, batch) => (
        <Batch key={batch} offset={batch * ROWS_PER_FRAME} render={render} />
      ))}
    </ul>
  )
}
