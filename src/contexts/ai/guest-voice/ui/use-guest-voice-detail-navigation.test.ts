// The detail sheet's transient memory: Back and focus within one reader, Organization,
// property and range; nothing carried to another; a removed, hidden or disabled control
// is never focused; and an open detail being rechecked offers no stale way back.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GuestVoiceDetailTarget } from '../contracts'

const refs = vi.hoisted(() => ({ items: [] as { current: unknown }[], cursor: 0 }))
vi.mock('react', () => ({
  useRef: (initial: unknown) => {
    const index = refs.cursor++
    return refs.items[index] ?? (refs.items[index] = { current: initial })
  },
}))

import {
  useGuestVoiceDetailNavigation,
  type GuestVoiceDetailNavigationOptions,
} from './use-guest-voice-detail-navigation'

class Element {
  dataset = { detailFocus: 'linked-health' }
  isConnected = true
  /** Inside an inert, hidden or aria-hidden ancestor. */
  concealed = false
  disabled = false
  ariaDisabled = false
  focus = vi.fn()
  closest = (selector: string) => {
    if (selector.startsWith('section')) return { getAttribute: () => 'fix-band' }
    return this.concealed ? {} : null
  }
  matches = (selector: string) => selector === ':disabled' && this.disabled
  getAttribute = (name: string) =>
    name === 'aria-disabled' && this.ariaDisabled ? 'true' : null
  querySelector = () => null
}

const issue = { kind: 'issue', issueId: 'a', sense: 'complaint' } as const
const concern = { kind: 'concern', issueId: 'a', reason: 'health' } as const
const HERE = { scope: '["reader","organization","property-1","auto"]' }
const ELSEWHERE = { scope: '["reader","organization","property-2","auto"]' }

let active: Element
let band: Element
const scrollTo = vi.fn()

function NavigationHarness(
  target: GuestVoiceDetailTarget | null,
  change = vi.fn(),
  options: GuestVoiceDetailNavigationOptions = HERE,
) {
  refs.cursor = 0
  return useGuestVoiceDetailNavigation(target, change, options)
}

/** Open `issue` from the page, then its linked concern, with `control` saved in `issue`. */
function openIssueThenConcern(change = vi.fn(), control = new Element()) {
  NavigationHarness(null, change).open(issue)
  let nav = NavigationHarness(issue, change)
  const body = {
    scrollTop: 0,
    ariaBusy: 'false',
    rendering: false,
    querySelector: vi.fn((selector: string): Element | null => {
      if (selector === 'ul[aria-busy="true"]')
        return body.rendering ? new Element() : null
      return control
    }),
  }
  Object.assign(nav.scrollRef, { current: body })
  nav.ready('Room')
  body.scrollTop = 380
  nav.open(concern)
  nav = NavigationHarness(concern, change)
  nav.ready('Health')
  return { body, control, nav }
}

beforeEach(() => {
  refs.items = []
  refs.cursor = 0
  active = new Element()
  band = new Element()
  scrollTo.mockClear()
  vi.stubGlobal('HTMLElement', Element)
  vi.stubGlobal('document', {
    activeElement: active,
    getElementById: () => band,
    querySelector: () => band,
  })
  vi.stubGlobal('window', { scrollY: 520, scrollTo })
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => callback())
  vi.stubGlobal('CSS', { escape: (s: string) => s })
})

afterEach(() => vi.unstubAllGlobals())

describe('detail navigation snapshots', () => {
  it('opens, restores the ancestor scroll and focus on Back, then replaces on Close', () => {
    const change = vi.fn()
    const { body, control, nav: concernNav } = openIssueThenConcern(change)
    expect(change).toHaveBeenNthCalledWith(1, issue)
    expect(change).toHaveBeenLastCalledWith(concern, { replace: true })
    expect(concernNav.backLabel()).toBe('Room')
    body.scrollTop = 200
    concernNav.back()
    expect(change).toHaveBeenLastCalledWith(issue, { replace: true })

    const nav = NavigationHarness(issue, change)
    nav.ready('Room')
    expect(body.scrollTop).toBe(380)
    expect(control.focus).toHaveBeenCalledWith({ preventScroll: true })
    nav.open(null)
    expect(change).toHaveBeenLastCalledWith(null, { replace: true })
    nav.restorePage()
    expect(scrollTo).toHaveBeenCalledWith({ top: 520 })
    expect(active.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('restores the original band when the opener disappears, and clears its trail', () => {
    NavigationHarness(null).open(issue)
    active.isConnected = false
    const nav = NavigationHarness(issue)
    nav.restorePage()
    expect(active.focus).not.toHaveBeenCalled()
    expect(band.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(NavigationHarness(concern).backLabel()).toBeNull()
  })

  it('restores a deep link only when the previous lists reach full height', () => {
    const { nav, body, control } = openIssueThenConcern()
    nav.back()
    body.rendering = true
    const frames: (() => void)[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) =>
      frames.push(callback),
    )
    NavigationHarness(issue).ready('Room')
    frames.shift()?.()
    expect(body.scrollTop).toBe(0)
    expect(control.focus).not.toHaveBeenCalled()
    body.rendering = false
    frames.shift()?.()
    expect(body.scrollTop).toBe(380)
    expect(control.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(frames).toHaveLength(0)
  })

  it('waits at the top, not where the detail left behind was scrolled to', () => {
    // Further down, the browser would move the view as rows are added above it.
    const { nav, body, control } = openIssueThenConcern()
    nav.back()
    body.rendering = true
    body.scrollTop = 5_000
    const frames: (() => void)[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) =>
      frames.push(callback),
    )
    NavigationHarness(issue).ready('Room')
    expect(body.scrollTop).toBe(0)
    frames.shift()?.()
    expect(control.focus).not.toHaveBeenCalled()
    body.rendering = false
    frames.shift()?.()
    expect(body.scrollTop).toBe(380)
    expect(control.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it.each(['focus', 'scroll', 'recheck', 'scope'])(
    'abandons a delayed Back restoration after a change of %s',
    (change) => {
      const { nav, body, control } = openIssueThenConcern()
      nav.back()
      body.rendering = true
      const frames: (() => void)[] = []
      vi.stubGlobal('requestAnimationFrame', (callback: () => void) =>
        frames.push(callback),
      )
      NavigationHarness(issue).ready('Room')
      frames.shift()?.()
      if (change === 'focus') Object.assign(document, { activeElement: new Element() })
      if (change === 'scroll') body.scrollTop = 42
      if (change === 'scope') NavigationHarness(issue, vi.fn(), ELSEWHERE).backLabel()
      if (change === 'recheck') body.ariaBusy = 'true'
      body.rendering = false
      frames.shift()?.()
      expect(body.scrollTop).toBe(change === 'scroll' ? 42 : 0)
      expect(control.focus).not.toHaveBeenCalled()
      expect(frames).toHaveLength(0)
    },
  )

  it('does not invent a Back step for a direct URL or a cycle to an ancestor', () => {
    expect(NavigationHarness(issue).backLabel()).toBeNull()
    let nav = NavigationHarness(issue)
    nav.ready('Room')
    nav.open(concern)
    nav = NavigationHarness(concern)
    nav.ready('Health')
    nav.open(issue)
    expect(NavigationHarness(issue).backLabel()).toBeNull()
  })
})

describe('an unchanged target after its link was removed', () => {
  it.each([
    ['gone from the page', (control: Element) => (control.isConnected = false)],
    ['inside a hidden or inert part', (control: Element) => (control.concealed = true)],
    ['disabled', (control: Element) => (control.disabled = true)],
    ['marked unavailable', (control: Element) => (control.ariaDisabled = true)],
  ])('does not focus a saved control that is %s', (_name, conceal) => {
    const change = vi.fn()
    const { body, control, nav } = openIssueThenConcern(change)
    nav.back()
    conceal(control)
    NavigationHarness(issue, change).ready('Room')
    expect(body.scrollTop).toBe(380)
    expect(control.focus).not.toHaveBeenCalled()
  })

  it('focuses nothing when the saved control is no longer in the detail', () => {
    const change = vi.fn()
    const { body, control, nav } = openIssueThenConcern(change)
    nav.back()
    body.querySelector.mockReturnValue(null)
    NavigationHarness(issue, change).ready('Room')
    expect(control.focus).not.toHaveBeenCalled()
  })

  it('offers no remembered title or way back while the open detail is rechecked', () => {
    const change = vi.fn()
    openIssueThenConcern(change)
    const rechecking = NavigationHarness(concern, change, { ...HERE, revalidating: true })
    expect(rechecking.backLabel()).toBeNull()
    change.mockClear()
    rechecking.back()
    expect(change).not.toHaveBeenCalled()
    // Leaving for another detail while rechecking names this one by no stale title.
    const topic = { kind: 'topic', topic: 'cleanliness' } as const
    rechecking.open(topic)
    expect(NavigationHarness(topic, change).backLabel()).toBe('Details')
  })
})

describe('another property', () => {
  it('starts the same issue with no history, saved place or opener', () => {
    const change = vi.fn()
    openIssueThenConcern(change)
    const nav = NavigationHarness(concern, change, ELSEWHERE)
    expect(nav.backLabel()).toBeNull()
    change.mockClear()
    nav.back()
    expect(change).not.toHaveBeenCalled()
    nav.restorePage()
    expect(active.focus).not.toHaveBeenCalled()
    expect(scrollTo).toHaveBeenCalledWith({ top: 520 })
    expect(band.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('keeps the first property’s trail out of a return to it', () => {
    const change = vi.fn()
    openIssueThenConcern(change)
    NavigationHarness(concern, change, ELSEWHERE).backLabel()
    expect(NavigationHarness(concern, change, HERE).backLabel()).toBeNull()
  })
})
