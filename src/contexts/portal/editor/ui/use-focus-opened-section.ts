// On a phone the list of sections and an open section take each other's place, and the
// link that was pressed goes with what it was in. The browser then drops the focus, so a
// keyboard or a screen reader would start again at the top of the page. The focus moves
// to what opened instead: the section's heading or, back on the list, the row of the
// section that was open. The page does not scroll for it, because the router decides
// where a view opens.

import { useEffect, useRef, type RefObject } from 'react'
import { editorSectionHeading } from './reveal-editor-section'
import type { PortalEditorSection } from './portal-editor-sections'

/** `section` is the one the address names, so a phone that is only turned moves nothing. */
export function useFocusOpenedSection(
  panel: RefObject<HTMLElement | null>,
  phone: boolean,
  section: PortalEditorSection | undefined,
): void {
  const shown = useRef(section)
  // After every render: a section whose reads are still loading has no heading yet.
  useEffect(() => {
    const previous = shown.current
    if (previous === section) return
    const opened =
      section === undefined ? sectionRow(previous) : editorSectionHeading(panel.current)
    if (phone && opened === null) return
    shown.current = section
    // A control that is still on the page (a part of the preview) keeps the focus.
    if (phone && document.activeElement === document.body) {
      opened?.focus({ preventScroll: true })
    }
  })
}

function sectionRow(section: PortalEditorSection | undefined): HTMLElement | null {
  return document.querySelector(`[data-section-nav-item="${section}"]`)
}
