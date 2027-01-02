import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHookRoot } from '#/shared/testing/hook-root'
import { useFocusOpenedSection } from './use-focus-opened-section'
import type { PortalEditorSection } from './portal-editor-sections'

const BODY = { nodeName: 'BODY' }
const focusHeading = vi.fn()
const focusRow = vi.fn()
const page = { heading: true }
const panel = {
  current: {
    querySelector: () => (page.heading ? { focus: focusHeading } : null),
  } as unknown as HTMLElement,
}

function Editor({ phone, section }: { phone: boolean; section?: PortalEditorSection }) {
  useFocusOpenedSection(panel, phone, section)
  return null
}

describe('useFocusOpenedSection', () => {
  const root = setupHookRoot()
  const show = (phone: boolean, section?: PortalEditorSection) =>
    root.render(createElement(Editor, { phone, section }))

  beforeEach(() => {
    vi.clearAllMocks()
    page.heading = true
    Object.assign(document, {
      body: BODY,
      activeElement: BODY,
      querySelector: (selector: string) =>
        selector === '[data-section-nav-item="rating"]' ? { focus: focusRow } : null,
    })
  })

  it('moves to the opened section, then to its row on the way back', async () => {
    await show(true)
    await show(true, 'rating')
    expect(focusHeading).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
    expect(focusRow).not.toHaveBeenCalled()
    await show(true)
    expect(focusRow).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
    expect(focusHeading).toHaveBeenCalledTimes(1)
  })

  it('waits for a section that is still loading', async () => {
    await show(true)
    page.heading = false
    await show(true, 'rating')
    expect(focusHeading).not.toHaveBeenCalled()
    page.heading = true
    await show(true, 'rating')
    await show(true, 'rating')
    expect(focusHeading).toHaveBeenCalledTimes(1)
  })

  it('moves nothing when the first address already names a section', async () => {
    await show(true, 'rating')
    expect(focusHeading).not.toHaveBeenCalled()
  })

  it('leaves the focus with a control that is still on the page', async () => {
    await show(true)
    Object.assign(document, { activeElement: { nodeName: 'BUTTON' } })
    await show(true, 'rating')
    Object.assign(document, { activeElement: BODY })
    await show(true, 'rating')
    expect(focusHeading).not.toHaveBeenCalled()
  })

  it('moves nothing on a computer, nor when a phone is turned afterwards', async () => {
    await show(false)
    await show(false, 'rating')
    await show(true, 'rating')
    await show(false, 'rating')
    await show(false)
    await show(true)
    expect(focusHeading).not.toHaveBeenCalled()
    expect(focusRow).not.toHaveBeenCalled()
  })
})
