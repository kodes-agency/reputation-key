import { useState } from 'react'

/**
 * Whether a control that comes and goes with the data is drawn: once it has been on
 * the screen it stays for the visit, so nothing moves under a finger or a cursor.
 */
export function useShownThisVisit(shown: boolean): boolean {
  const [held, setHeld] = useState(shown)
  // Settled during render, as React advises for state derived from a prop.
  if (shown && !held) setHeld(true)
  return shown || held
}
