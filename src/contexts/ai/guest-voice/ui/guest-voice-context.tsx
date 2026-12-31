import type { BusinessFamily } from '#/shared/google-contracts/google-business-family'
import { createContext, use, type ReactNode } from 'react'
import type { GuestVoiceWindow, GuestVoiceDetailTarget } from '../contracts'

/**
 * What every part of the page shares: which property and which days it is about, whether
 * the reader may search the Inbox now, and what pressing an issue does. The sections read
 * it instead of being handed the same props through four levels.
 */
export type GuestVoiceContextValue = Readonly<{
  propertyId: string
  businessFamily?: BusinessFamily | null | undefined
  window: GuestVoiceWindow
  startLocalDate: string
  endLocalDate: string
  /**
   * The current page read's own search decision (`inboxSearch === 'permitted'`), and no
   * newer detail has refused it since. Every Inbox search or link on the page and in a
   * detail needs it. Never inferred from a role, a count, a result or an earlier visit.
   */
  inboxSearchPermitted: boolean
  /** The URL-backed detail host owns opening all three target kinds. */
  onOpenDetail?: (target: GuestVoiceDetailTarget) => void
}>

const GuestVoiceContext = createContext<GuestVoiceContextValue | null>(null)

export function GuestVoiceProvider({
  value,
  children,
}: Readonly<{ value: GuestVoiceContextValue; children: ReactNode }>) {
  return <GuestVoiceContext value={value}>{children}</GuestVoiceContext>
}

export function useGuestVoice(): GuestVoiceContextValue {
  const value = use(GuestVoiceContext)
  if (value === null)
    throw new Error('Guest voice parts are drawn inside GuestVoiceProvider')
  return value
}
