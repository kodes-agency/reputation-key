import { afterEach, describe, expect, it, vi } from 'vitest'
import { returnCaretTo } from './composer-caret'

const SCROLLED = 500

/** A long text row, scrolled down, with the field at its top. */
function textRow(field: { hidden: boolean }) {
  const scroller = {
    parentElement: null,
    scrollHeight: 2000,
    clientHeight: 200,
    scrollTop: SCROLLED,
    getBoundingClientRect: () => ({ top: 428, bottom: 628 }),
  }
  const focus = vi.fn()
  // A hidden element has no box: every side of it is 0.
  const box = field.hidden ? { top: 0, bottom: 0 } : { top: 400, bottom: 600 }
  const textarea = {
    ...field,
    parentElement: scroller,
    focus,
    getBoundingClientRect: () => box,
  }
  return { scroller, focus, field: textarea as unknown as HTMLElement }
}

describe('returnCaretTo', () => {
  const body = { contains: () => true } as unknown as HTMLElement
  const dock = { contains: () => false, closest: () => null } as unknown as HTMLElement

  function onPage() {
    vi.stubGlobal('document', { body, activeElement: body })
    vi.stubGlobal('getComputedStyle', () => ({ overflowY: 'auto' }))
  }
  afterEach(() => vi.unstubAllGlobals())

  it('leaves a text row where it is while its field is hidden', () => {
    onPage()
    const row = textRow({ hidden: true })
    returnCaretTo(row.field, dock)
    expect(row.scroller.scrollTop).toBe(SCROLLED)
    expect(row.focus).not.toHaveBeenCalled()
  })

  it('brings a field on screen back into view with the caret in it', () => {
    onPage()
    const row = textRow({ hidden: false })
    returnCaretTo(row.field, dock)
    expect(row.scroller.scrollTop).toBe(SCROLLED - 28)
    expect(row.focus).toHaveBeenCalledOnce()
  })
})
