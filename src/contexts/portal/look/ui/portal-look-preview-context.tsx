// The way from a look edit in the Look section to the phone beside it. The editor
// holds the edits in flight and hands the phone their sum; the section, which
// knows nothing of the phone, only sets and clears its own slot. Outside an editor
// (a story of one control, a test) the setter does nothing.
import { createContext, use, useCallback, useEffect, useRef, type ReactNode } from 'react'
import type { PresentationDraft } from '#/contexts/portal/application/portal-management-contracts'
import type { BrandPatch, BrandPatchKey } from './portal-look-preview-patch'

export type SetBrandPatch = (key: BrandPatchKey, patch: BrandPatch | null) => void

type SetPresentation = (draft: PresentationDraft | undefined) => void
type SetRatingMode = (skip: boolean | undefined) => void
const RatingModeContext = createContext<SetRatingMode>(() => undefined)
const PresentationContext = createContext<SetPresentation>(() => undefined)

const PortalLookPreviewContext = createContext<SetBrandPatch>(() => undefined)

export function PortalLookPreviewProvider({
  setBrandPatch,
  setPresentation,
  setRatingMode,
  children,
}: Readonly<{
  setBrandPatch: SetBrandPatch
  setPresentation: SetPresentation
  setRatingMode: SetRatingMode
  children: ReactNode
}>) {
  return (
    <PortalLookPreviewContext value={setBrandPatch}>
      <PresentationContext value={setPresentation}>
        <RatingModeContext value={setRatingMode}>{children}</RatingModeContext>
      </PresentationContext>
    </PortalLookPreviewContext>
  )
}

/**
 * One slot of the phone's edits. `set` lays an edit over the phone (null takes it
 * off, for a value the page cannot draw yet); the slot is emptied when the control
 * goes away, so a group given back to the property is shown as the property's.
 */
export function usePortalLookPreviewPatch(key: BrandPatchKey) {
  const setBrandPatch = use(PortalLookPreviewContext)
  useEffect(() => () => setBrandPatch(key, null), [setBrandPatch, key])
  return useCallback(
    (patch: BrandPatch | null) => setBrandPatch(key, patch),
    [setBrandPatch, key],
  )
}

// React can disconnect and reconnect the section's effects while the phone
// loads its copy. Keep the edit across that cycle, but remove it from the
// phone as soon as the manager leaves the section.
function usePreviewChoice<T>(show: (value: T | undefined) => void) {
  const latest = useRef<T | undefined>(undefined)
  useEffect(() => {
    if (latest.current !== undefined) show(latest.current)
    return () => show(undefined)
  }, [show])
  return useCallback(
    (value: T) => {
      latest.current = value
      show(value)
    },
    [show],
  )
}

export function usePresentationPreview() {
  return usePreviewChoice(use(PresentationContext))
}

export function useRatingModePreview() {
  return usePreviewChoice(use(RatingModeContext))
}
