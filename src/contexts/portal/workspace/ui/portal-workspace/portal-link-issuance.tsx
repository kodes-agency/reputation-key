// The once-shown public link, held above the workspace's pages.
//
// A newly issued address is displayed exactly once (ADR 0044), and its only
// copy is this state. The workspace is now several routes — the editor and the
// review page — and moving between them unmounts the editor, so the state
// lives in the layout route instead: a manager who issues a link on the Share
// tab and then opens Review & publish still has it when they come back.
// With a keyring (ADR 0064) the address can also be fetched again, and that
// copy is held here in the same way.

import { createContext, useContext, useState, type ReactNode } from 'react'
import type { PortalTokenStatus } from '#/contexts/portal/application/portal-management-contracts'
import {
  currentIssuedLink,
  hasActivePortalCode,
  type HeldPortalLink,
  type PortalCodeStatus,
} from '../../../printing/ui/portal-share/portal-share-state'
import type { IssuedPortalLink } from '../../../printing/ui/portal-share/portal-share-types'

export type PortalLinkIssuance = Readonly<{
  issuedLink: IssuedPortalLink | null
  linksRevoked: boolean
  onLinkIssued: (link: IssuedPortalLink) => void
  /** An address fetched again by "Download again": held, but nothing was made or stopped. */
  onAddressRevealed: (link: IssuedPortalLink) => void
  onLinksRevoked: () => void
}>

function useLinkIssuanceState(tokenStatus?: PortalCodeStatus): PortalLinkIssuance {
  const [held, setIssuedLink] = useState<HeldPortalLink | null>(null)
  const [stoppedVersion, setStoppedVersion] = useState<number | null>(null)
  // A local stop wins over the previous read, but not a subsequent issue
  // by a different manager.
  const linksRevoked =
    stoppedVersion !== null && (tokenStatus?.version ?? 0) <= stoppedVersion
  if (stoppedVersion !== null && !linksRevoked) setStoppedVersion(null)
  // Reconcile above the tabs so a stopped or replaced code cannot reappear
  // after leaving Share and opening it again.
  const issuedLink = tokenStatus
    ? currentIssuedLink(held, tokenStatus, linksRevoked)
    : held
  if (issuedLink !== held) setIssuedLink(issuedLink)
  return {
    issuedLink,
    linksRevoked,
    onLinkIssued: (link) => {
      setIssuedLink(link)
      setStoppedVersion(null)
    },
    onAddressRevealed: (link) => {
      setIssuedLink({ ...link, revealed: true })
    },
    onLinksRevoked: () => {
      setIssuedLink(null)
      setStoppedVersion(issuedLink?.version ?? tokenStatus?.version ?? 0)
    },
  }
}

const PortalLinkIssuanceContext = createContext<PortalLinkIssuance | null>(null)

/** Mount once per portal (key it on the portal id) above the workspace's routes. */
export function PortalLinkIssuanceProvider({
  children,
  tokenStatus,
}: Readonly<{ children: ReactNode; tokenStatus: PortalCodeStatus }>) {
  const value = useLinkIssuanceState(tokenStatus)
  return (
    <PortalLinkIssuanceContext.Provider value={value}>
      {children}
    </PortalLinkIssuanceContext.Provider>
  )
}

/**
 * The shared issuance state, or — outside a provider (stories, isolated
 * renders) — state owned by the calling component, which is what the detail
 * page did before the workspace existed.
 */
export function usePortalLinkIssuance(): PortalLinkIssuance {
  const shared = useContext(PortalLinkIssuanceContext)
  const local = useLinkIssuanceState()
  return shared ?? local
}

/** Both header decisions use the same code as Share, even with cached detail. */
export function useWorkspaceCode(cached: PortalTokenStatus) {
  const { issuedLink, linksRevoked } = usePortalLinkIssuance()
  const hasActiveToken = hasActivePortalCode(cached, linksRevoked, issuedLink !== null)
  return {
    heldLink: issuedLink,
    tokenStatus: {
      ...cached,
      hasActiveToken,
      addressRecoverable:
        hasActiveToken && (issuedLink?.addressRecoverable ?? cached.addressRecoverable),
    },
  }
}
