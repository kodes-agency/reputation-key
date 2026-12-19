import { useRef } from 'react'
import type { GuestVoiceDetailTarget } from '../contracts'
import {
  detailTargetKey,
  detailTrailFor,
  type DetailStep,
} from './guest-voice-detail-navigation'

const DEFAULT_TITLE = 'Details'

type PageSpot = Readonly<{
  opener: HTMLElement | null
  band: string | null
  scroll: number
}>

/** What the sheet remembers for one reader, Organization, property and range. */
type Memory = {
  readonly scope: string
  readonly snapshots: Map<string, DetailStep>
  readonly parents: Map<string, readonly DetailStep[]>
  title: string
  page: PageSpot | null
  seen: string
}

function freshMemory(scope: string): Memory {
  return {
    scope,
    snapshots: new Map(),
    parents: new Map(),
    title: DEFAULT_TITLE,
    page: null,
    seen: 'closed',
  }
}

/** A saved control comes back only while it is on the page and can be used. */
function usable(element: HTMLElement | null | undefined): element is HTMLElement {
  if (!element?.isConnected) return false
  if (element.closest('[inert], [hidden], [aria-hidden="true"]')) return false
  return !element.matches(':disabled') && element.getAttribute('aria-disabled') !== 'true'
}

export type GuestVoiceDetailNavigationOptions = Readonly<{
  /** Reader, Organization, property and range: another one starts with no history. */
  scope: string
  /** The open detail is being rechecked: no remembered title, saved place or way back. */
  revalidating?: boolean
}>

/**
 * URL targets are authoritative; only transient scroll, focus and the trail of ancestors
 * live here, for the current reader, Organization, property and range only.
 */
export function useGuestVoiceDetailNavigation(
  target: GuestVoiceDetailTarget | null,
  change: (target: GuestVoiceDetailTarget | null, options?: { replace: boolean }) => void,
  { scope, revalidating = false }: GuestVoiceDetailNavigationOptions = { scope: '' },
) {
  const memory = useRef<Memory | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const remembered = (): Memory => {
    if (memory.current?.scope !== scope) memory.current = freshMemory(scope)
    const current = memory.current
    if (revalidating) {
      // What the open detail showed may no longer be permitted or current.
      current.title = DEFAULT_TITLE
      current.snapshots.delete(detailTargetKey(target))
    }
    return current
  }
  const capture = () => {
    if (!target) return null
    const active =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const step = {
      target,
      title: remembered().title,
      scroll: scrollRef.current?.scrollTop ?? 0,
      focus: active?.dataset.detailFocus ?? null,
    }
    remembered().snapshots.set(detailTargetKey(target), step)
    return step
  }
  const open = (next: GuestVoiceDetailTarget | null) => {
    if (!next) {
      change(null, { replace: true })
      return
    }
    const key = detailTargetKey(next)
    const { parents } = remembered()
    if (!target) {
      remembered().page = {
        opener:
          document.activeElement instanceof HTMLElement ? document.activeElement : null,
        band:
          document.activeElement
            ?.closest('section[aria-labelledby]')
            ?.getAttribute('aria-labelledby') ?? null,
        scroll: window.scrollY,
      }
      parents.set(key, [])
    } else if (detailTargetKey(target) !== key) {
      const step = capture()
      const path = parents.get(detailTargetKey(target)) ?? []
      // Following a cause back to an ancestor acts like Back, without a cyclic trail.
      const known = path.some((item) => detailTargetKey(item.target) === key)
      parents.set(
        key,
        known ? detailTrailFor(path, next) : [...path, ...(step ? [step] : [])],
      )
    }
    if (target) change(next, { replace: true })
    else change(next)
  }
  const restorePage = () => {
    const saved = remembered().page
    requestAnimationFrame(() => {
      window.scrollTo({ top: saved?.scroll ?? window.scrollY })
      if (usable(saved?.opener)) saved.opener.focus({ preventScroll: true })
      else
        (saved?.band
          ? document.getElementById(saved.band)
          : document.querySelector<HTMLElement>('[data-slot="section-title"]')
        )?.focus({ preventScroll: true })
    })
    memory.current = freshMemory(scope)
  }
  const ready = (title: string) => {
    const current = remembered()
    current.title = title
    const key = detailTargetKey(target)
    if (current.seen === key) return
    current.seen = key
    const saved = current.snapshots.get(key)
    const body = scrollRef.current
    if (!body) return
    const focus = document.activeElement
    // Wait at the top. Further down, the browser's scroll anchoring moves the view
    // as rows are added above it, which would look like the reader scrolling.
    body.scrollTop = 0
    const restore = () => {
      if (
        memory.current !== current ||
        current.seen !== key ||
        scrollRef.current !== body
      )
        return
      // On Back the saved control may be thousands of rows down. Wait until
      // the lists have their full height. Give way to a recheck or user input.
      if (saved) {
        if (
          body.ariaBusy === 'true' ||
          current.snapshots.get(key) !== saved ||
          document.activeElement !== focus ||
          body.scrollTop !== 0
        )
          return
        if (body.querySelector('ul[aria-busy="true"]')) {
          requestAnimationFrame(restore)
          return
        }
      }
      body.scrollTop = saved?.scroll ?? 0
      if (!saved?.focus) return
      const control = body.querySelector<HTMLElement>(
        `[data-detail-focus="${CSS.escape(saved.focus)}"]`,
      )
      if (usable(control)) control.focus({ preventScroll: true })
    }
    requestAnimationFrame(restore)
  }
  return {
    open,
    scrollRef,
    ready,
    restorePage,
    backLabel: (): string | null =>
      revalidating
        ? null
        : (remembered().parents.get(detailTargetKey(target))?.at(-1)?.title ?? null),
    back: () => {
      if (revalidating) return
      const previous = remembered().parents.get(detailTargetKey(target))?.at(-1)
      capture()
      if (previous) change(previous.target, { replace: true })
    },
  }
}
export type GuestVoiceDetailNavigation = ReturnType<typeof useGuestVoiceDetailNavigation>
