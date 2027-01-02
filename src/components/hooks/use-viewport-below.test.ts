// The server render is the first paint on a hard load, and hydration must
// render the same thing. The server has no window, so these hooks answer from
// the request's viewport hint there. Rendered with react-dom/server, which
// takes the server-snapshot path exactly as SSR does.

import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { useInboxCompactLayout } from '#/contexts/reputation/inbox/ui/page/use-inbox-compact-layout'
import { SidebarProvider } from '#/components/ui/sidebar'
import { useIsMobile } from './use-mobile'
import { useViewportBelow, ViewportHintContext } from './use-viewport-below'
import { UNKNOWN_VIEWPORT, type ViewportHint } from './viewport-hint'

// A server render only ever takes the server snapshot; switched on, this takes
// the browser's instead.
const snapshot = vi.hoisted(() => ({ fromBrowser: false }))
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useSyncExternalStore: ((subscribe, get, getServer) =>
      react.useSyncExternalStore(
        subscribe,
        get,
        snapshot.fromBrowser ? get : getServer,
      )) satisfies typeof react.useSyncExternalStore,
  }
})

function browserQuery(breakpointPx: number): string | undefined {
  const matchMedia = vi.fn((_query: string) => ({ matches: false }))
  vi.stubGlobal('window', { matchMedia })
  snapshot.fromBrowser = true
  function Below(): ReactNode {
    return String(useViewportBelow(breakpointPx))
  }
  try {
    renderToStaticMarkup(createElement(Below))
    return matchMedia.mock.calls[0]?.[0]
  } finally {
    snapshot.fromBrowser = false
    vi.unstubAllGlobals()
  }
}

// In rem, as the CSS breakpoints are, so both move together when a person uses
// larger browser text.
describe('layout hooks in the browser', () => {
  it.each([
    [768, '(width < 48rem)'],
    [1070, '(width < 66.875rem)'],
  ])('ask about %i px as %s', (breakpointPx, query) => {
    expect(browserQuery(breakpointPx)).toBe(query)
  })
})

function Probe(): ReactNode {
  return `mobile=${useIsMobile()} compact=${useInboxCompactLayout()}`
}

function serverRender(hint?: ViewportHint): string {
  const probe = createElement(Probe)
  return renderToStaticMarkup(
    hint ? createElement(ViewportHintContext.Provider, { value: hint }, probe) : probe,
  )
}

// The Inbox's floor is the room beside the app sidebar, so the same window is
// compact or not by whether the sidebar is open.
function serverRenderBesideSidebar(hint: ViewportHint, open: boolean): string {
  return renderToStaticMarkup(
    createElement(
      ViewportHintContext.Provider,
      { value: hint },
      createElement(
        SidebarProvider,
        { open, onOpenChange: () => undefined },
        createElement(Probe),
      ),
    ),
  ).replaceAll(/<[^>]+>/gu, '')
}

describe('layout hooks on the server', () => {
  it('render a phone as a phone when the browser reported its width', () => {
    expect(serverRender({ width: 390, mobile: false })).toBe('mobile=true compact=true')
  })

  it('render a tablet as the compact Inbox but not the phone controls', () => {
    expect(serverRender({ width: 820, mobile: false })).toBe('mobile=false compact=true')
  })

  it('render a desktop as a desktop', () => {
    expect(serverRender({ width: 1440, mobile: false })).toBe(
      'mobile=false compact=false',
    )
  })

  it('render a phone that has not reported a width yet from its user agent', () => {
    expect(serverRender({ width: null, mobile: true })).toBe('mobile=true compact=true')
  })

  it('keep the wide layout when nothing is known', () => {
    expect(serverRender(UNKNOWN_VIEWPORT)).toBe('mobile=false compact=false')
    expect(serverRender()).toBe('mobile=false compact=false')
  })

  it('is compact at 1100 px only once the sidebar is open', () => {
    const hint = { width: 1100, mobile: false }
    expect(serverRenderBesideSidebar(hint, false)).toBe('mobile=false compact=false')
    expect(serverRenderBesideSidebar(hint, true)).toBe('mobile=false compact=true')
  })

  it('gives the open sidebar its three panes from 1248 px', () => {
    expect(serverRenderBesideSidebar({ width: 1248, mobile: false }, true)).toBe(
      'mobile=false compact=false',
    )
    expect(serverRenderBesideSidebar({ width: 1247, mobile: false }, true)).toBe(
      'mobile=false compact=true',
    )
  })
})
