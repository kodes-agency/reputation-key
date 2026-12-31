import { useEffect, useRef, useState } from 'react'
import { advanceServedAt } from './guest-clock'

type GuestClockStart = Readonly<{ servedAt: string; at: number }>

export function guestTimeAt(start: GuestClockStart, at: number) {
  return Date.parse(advanceServedAt(start.servedAt, at - start.at))
}

/**
 * The instant the page reads its deadlines against. It is `servedAt` for the
 * server render and the first browser render, then follows the time the page
 * has been open, re-read whenever `refreshOn` changes (a response the server
 * just returned), so a deadline that passed while the guest read the page is
 * shown as ended.
 */
export function useGuestClock(servedAt: string, refreshOn: unknown) {
  const [now, setNow] = useState(servedAt)
  const openedAt = useRef<GuestClockStart | null>(null)

  useEffect(() => {
    if (openedAt.current === null || openedAt.current.servedAt !== servedAt) {
      openedAt.current = { servedAt, at: Date.now() }
    }
    setNow(advanceServedAt(servedAt, Date.now() - openedAt.current.at))
  }, [servedAt, refreshOn])

  // A retry can come long after the last render. Read elapsed time again
  // on the click, using the same server instant as the receipt.
  const readNow = () => {
    const start = openedAt.current
    return start ? guestTimeAt(start, Date.now()) : Number.NaN
  }
  return { now, readNow }
}
